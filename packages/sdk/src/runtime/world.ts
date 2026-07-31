import type { Config, ConfigLeaf } from "../schema/config.js";
import { isCfgRef, cfgRefPath, resolveConfigPath } from "../schema/config.js";
import { EntityDefSchema, type EntityDef, type EntityDefInput } from "../schema/entity.js";
import type { Tilemap } from "../schema/scene.js";
import type { PersistConfig } from "../schema/manifest.js";
import { Entity } from "./entity.js";
import type { SolidRect, SlopeCell, MovingBody } from "./collision.js";
import { resolveSolids, resolveSlopes, applyContacts } from "./collision.js";
import { Registry } from "./registry.js";
import { EventBus } from "./eventbus.js";
import { Input } from "./input.js";
import { AudioPlayer } from "./audio.js";
import { MemoryStorage, type StorageAdapter } from "../storage/adapters.js";
import { buildEntity } from "./entity-factory.js";
import { CanonicalMath, type MathOps, sin, cos } from "./fdmath.js";
import { PERSIST_RESTORED } from "./channels.js";

export interface WorldOptions {
  bounds: { width: number; height: number };
  config: Config;
  registry: Registry;
  input?: Input;
  audio?: AudioPlayer;
  storage?: StorageAdapter;
  /** Deterministic RNG hook (defaults to `Math.random`). */
  rng?: () => number;
  /** Cross-run persistence binding (from `manifest.persist`); consumed by the `persistence` system. */
  persist?: PersistConfig;
}

/**
 * The render VIEWPORT onto the world. `x`/`y` is the top-left of the
 * viewport in WORLD coordinates; `width`/`height` is its size in world px (the
 * canvas/logical size). The renderer translates by `-x`/`-y` before drawing the
 * world, so the viewport is a window that can pan across a `world.bounds` larger
 * than itself. A `camera-follow` system moves `x`/`y`; the default (full bounds at
 * the origin) means a scene with no camera renders byte-identically.
 */
/**
 * The per-spawn differences when spawning repeatedly from one prototype — see {@link World.spawn}.
 * Deliberately narrow: these are the only fields the shipped spawners vary, and keeping the set
 * small is what lets the prototype's parsed form be shared safely.
 */
export interface SpawnOverrides {
  /** Unique id for this instance (spawners derive one from a prefix + a counter). */
  id?: string;
  /** Spawn position, replacing the prototype's. */
  position?: { x: number; y: number };
  /** Merged OVER the prototype's `state`, exactly as a hand-built def would be. */
  state?: Record<string, unknown>;
}

export interface Camera {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Transient render-only OFFSET added to `x`/`y` by the renderer (camera juice) —
   * the home for screenshake and the like. Kept SEPARATE from `x`/`y` so a `camera-shake`
   * system can jitter the view without corrupting a `camera-follow` base or the
   * pointer→world mapping; both default to 0 (absent ⇒ no offset, byte-identical).
   */
  shakeX?: number;
  shakeY?: number;
  /**
   * Camera position at the START of the current tick (render interpolation) — the camera's
   * `body.prevX`/`prevY` analogue, snapshotted by the host loop before systems run so the renderer can
   * lerp the scroll base between the last two ticks (smooth scrolling when rAF ≠ the fixed sim rate).
   * Render-only and DECOUPLED from `x`/`y`: the simulation never reads it, so headless play is
   * byte-identical. Absent ⇒ the renderer falls back to `x`/`y` (no interpolation, e.g. tick 1).
   */
  prevX?: number;
  prevY?: number;
}

/**
 * A QUEUED scene transition requested from inside a behavior/system via
 * {@link World.requestScene}. Applied by the host loop BETWEEN ticks (never
 * mid-tick), so the frozen in-tick order is preserved.
 */
export interface SceneChangeRequest {
  /** Target scene id (must exist). */
  to: string;
  /** Extra `world.state` keys to carry across this hop (on top of the leaving scene's `flow.persist`). */
  keep?: string[];
}

/**
 * The shared world: the second argument of every {@link BehaviorFn}/{@link SystemFn}
 * and the runtime's single source of truth. Holds the entity set, resolved
 * config, game-wide `state`, and the input/audio/storage/event services. Its
 * public surface is the API behaviors compose against — stable across the SDK's
 * life (extended only additively).
 */
export class World {
  /**
   * WORLD/simulation bounds in px (the playable area). Behaviors clamp/floor/bounce
   * against this. DECOUPLED from the {@link camera} viewport: a scrolling level sets
   * `bounds` LARGER than the viewport. The host (`Game`) updates these per
   * scene from `scene.world ?? scene.size`; parts read them, don't reassign them.
   */
  readonly bounds: { width: number; height: number };
  /**
   * The render viewport onto the world. Defaults to the full bounds at the
   * origin (so a camera-less scene renders byte-identically); a `camera-follow`
   * system pans it and the renderer reads it. The host sizes `width`/`height` to the
   * viewport (`scene.size`).
   */
  camera: Camera;
  readonly config: Config;
  readonly registry: Registry;
  readonly input: Input;
  readonly audio: AudioPlayer;
  readonly storage: StorageAdapter;
  readonly events = new EventBus();
  readonly rng: () => number;
  /**
   * The sanctioned seam for simulation TRANSCENDENTALS (sin/cos/tan/atan/atan2/exp/log/pow/…),
   * the engine-independent analogue of {@link rng} for entropy. Reach `world.math.sin(…)` from
   * behaviors/systems instead of raw `Math.sin` etc.: the native `Math.*` transcendentals are
   * "implementation-approximated" and differ in the last ULP across JS engines, so a value that
   * feeds {@link snapshotWorld} (rotation, velocity, camera shake, …) would drift cross-engine
   * and break replays/ghosts. These are pure JS over correctly-rounded primitives, so they are
   * bit-identical on every conformant engine. A shared frozen singleton (pure + stateless).
   */
  readonly math: MathOps = CanonicalMath;

  /**
   * The parsed tilemap of the ACTIVE scene, or undefined when the scene has none.
   * Set by `Game.loadScene`; READ-ONLY to parts — query it via
   * {@link tileAt}/{@link isBuildable}/{@link cellRect}, don't reassign it.
   */
  tilemap?: Tilemap;

  /** Cross-run persistence binding from `manifest.persist`, read by the `persistence` system. */
  readonly persist?: PersistConfig;

  /**
   * Game-wide mutable state (scores, flags, level index). Distinct from per-entity {@link Entity.state}.
   * SNAPSHOTTED by `snapshotWorld` (byte-replay identity), so renaming or relocating a key here is a
   * determinism MAJOR, not a free cleanup — the same rule (and the same `__`-prefix = library-reserved,
   * not private) as {@link Entity.state}.
   */
  readonly state: Record<string, unknown> = {};

  /** Live entities. */
  entities: Entity[] = [];

  /** Pending scene change, drained by the host loop AFTER the current tick. null = none. */
  private _pendingScene: SceneChangeRequest | null = null;

  /**
   * Keys CLAIMED by a persistence load that is still in flight. While a key is
   * claimed, a seed-once system (e.g. `currency`) defers
   * seeding it, so the async `storage.get` restore lands as the authoritative
   * boot value instead of being clobbered by a synchronous tick-1 seed. The set
   * is scene-scoped: `loadScene` clears it, since the active scene owns its
   * persistence/seed systems. See {@link claimPersistKeys}.
   */
  private _persistPending = new Set<string>();

  /**
   * Keys whose persistence load has COMPLETED this scene — i.e. the restore wrote
   * any saved value and released the claim. Distinct from the pending
   * set: a key moves pending → restored when {@link resolvePersistKeys} runs. Scene-
   * scoped (reset by {@link resetPersistTracking} on every transition). Lets a host
   * await the restore deterministically via {@link whenRestored} instead of polling
   * {@link isPersistPending} and racing it.
   */
  private _persistRestored = new Set<string>();

  /** Hosts awaiting a restore via {@link whenRestored}; each resolves when all its keys are restored. */
  private _restoreWaiters: Array<{ keys: string[]; resolve: () => void }> = [];

  /** Elapsed simulated time (s) and last fixed delta (s). */
  time = 0;
  dt = 0;
  /** Fixed-update frame counter. */
  frame = 0;

  /**
   * Monotonic count of {@link rng} draws since boot — the seeded stream's POSITION. Incremented by the
   * counting wrapper in the constructor, NOT snapshotted (it is engine bookkeeping, not simulation
   * state, so it never enters {@link snapshotWorld} and never affects byte-replay identity). A recording
   * stamps it at its first tick so a level booted IN ISOLATION can fast-forward the seeded stream to the
   * same phase ({@link advanceRngTo}) — the entropy analogue of the snapshotted carry in {@link state}.
   */
  private _rngCalls = 0;

  private byIdIndex = new Map<string, Entity>();
  /**
   * Tag → the entities carrying it, in entity-array order — the index behind {@link query}/
   * {@link nearest}/{@link entityAt} so a tag lookup costs O(matches) instead of an O(all-entities)
   * scan (a populous FX/swarm scene no longer goes quadratic, and a query is immune to how many
   * untagged-by-it particles are alive). Maintained incrementally on {@link add} and rebuilt wholesale
   * by {@link prune}/{@link resetEntities} alongside {@link byIdIndex}, so the two indexes always
   * describe the SAME entity set. Live-entity tags are immutable (set once at construction), which is
   * what lets the bucket stay correct without per-tick re-tagging.
   *
   * A bucket may transiently hold an entity destroyed earlier THIS tick (it is pruned at tick end), so
   * every reader filters `alive` — exactly as the old full scan did. Each bucket is a SUBSEQUENCE of
   * {@link entities} in the same order, so iterating it yields matches in the identical order the old
   * `entities.filter(...)` produced: same results, same order, same distance/topmost tie-breaks —
   * byte-identical, so replays/ghosts/determinism are preserved.
   */
  private byTagIndex = new Map<string, Entity[]>();
  private spawnedThisTick = false;

  /**
   * Schema-parse memo for {@link spawn}'s prototype form, keyed on the definition OBJECT.
   * Weak so a prototype belonging to an unloaded scene is collected with it. Populated only by
   * the two-argument `spawn`, whose contract is that the def is a stable prototype — the
   * one-argument form never reads or writes it, so no existing caller's behaviour depends on it.
   * Holds no simulation state: it is a pure function of the def, so it cannot affect determinism.
   */
  private protoCache = new WeakMap<object, EntityDef>();

  /**
   * One-shot timers scheduled via {@link after}, fired by the host loop ({@link runScheduled})
   * when simulated `time` reaches each `at`. `seq` is the monotonic insertion order — the
   * deterministic tie-break when several timers come due on the same tick. Scene-scoped: cleared
   * by {@link clearScheduled} on every transition, so a pending timer can never fire into the
   * next scene (the same cross-scene-leak class the persistence claim/restore tracking fixed).
   */
  private _scheduled: Array<{ at: number; fn: () => void; seq: number }> = [];
  private _scheduleSeq = 0;

  constructor(opts: WorldOptions) {
    this.bounds = opts.bounds;
    // Default the viewport to the whole world at the origin — the host overrides
    // width/height with the actual viewport (`scene.size`) when it differs.
    this.camera = { x: 0, y: 0, width: opts.bounds.width, height: opts.bounds.height };
    this.config = opts.config;
    this.registry = opts.registry;
    this.input = opts.input ?? new Input();
    this.audio = opts.audio ?? new AudioPlayer();
    this.storage = opts.storage ?? new MemoryStorage();
    // Wrap the RNG in a COUNTING closure: the underlying stream is unchanged (same values, same order
    // — the cross-engine determinism fingerprint is untouched), but every draw advances `_rngCalls`, so
    // the seeded stream's POSITION is observable. A recording stamps that position (RunRecording.
    // entryRngCalls) and createReplay restores it via advanceRngTo — the entropy analogue of restoring
    // `state`, so a mid-campaign level replays at the right RNG phase even booted in isolation.
    const baseRng = opts.rng ?? Math.random;
    this.rng = () => {
      this._rngCalls += 1;
      return baseRng();
    };
    this.persist = opts.persist;
    this.input.setWorldSize(opts.bounds.width, opts.bounds.height);
  }

  /** The seeded RNG stream's current POSITION — how many times {@link rng} has been drawn since boot. */
  get rngCalls(): number {
    return this._rngCalls;
  }

  /**
   * Fast-forward the seeded RNG to the absolute draw position `target`, advancing the stream (never
   * rewinding). {@link createReplay} uses it to restore the RNG PHASE a recording was made at, so a
   * level booted IN ISOLATION (a fresh seeded Game at the recorded scene) resumes the exact stream
   * position the recorded run had on entry — the entropy analogue of restoring {@link state}. It is a
   * NO-OP when already at or past `target`, so a replay that reached the level by re-playing the prior
   * levels (already in phase) is never double-advanced.
   */
  advanceRngTo(target: number): void {
    while (this._rngCalls < target) this.rng();
  }

  /** Add an already-built entity to the world. */
  add(entity: Entity): Entity {
    this.entities.push(entity);
    this.byIdIndex.set(entity.id, entity);
    // Maintain the tag index incrementally. Appending here (entity is now last in `entities`) keeps
    // each bucket in entity-array order, so a mid-tick spawn is visible to a later query this tick.
    for (const tag of entity.tags) {
      const bucket = this.byTagIndex.get(tag);
      if (bucket) bucket.push(entity);
      else this.byTagIndex.set(tag, [entity]);
    }
    this.spawnedThisTick = true;
    return entity;
  }

  /**
   * Drop every entity and reset the id + tag indexes together — the bulk clear `Game.loadScene`
   * runs between scenes (replaces a raw `world.entities = []`, which would desync both indexes).
   * Brings the "rebuild both indexes" that {@link prune} does on tick end forward to load time; the
   * follow-up `add` calls then repopulate them in lockstep, so the new scene starts with all three
   * structures describing exactly its entity set.
   */
  resetEntities(): void {
    this.entities = [];
    this.byIdIndex.clear();
    this.byTagIndex.clear();
    this.spawnedThisTick = false;
  }

  /**
   * Spawn a new entity from a (possibly PARTIAL) definition at runtime (bullets, enemies, particles).
   * The def is parsed through {@link EntityDefSchema} FIRST — the same path scene-load entities take —
   * so schema defaults are applied (a spawner may omit `size`/`layer`/`behaviors`/… and pass just the
   * fields it sets) and unknown keys are rejected, exactly as for an authored entity. This is the single
   * source of entity defaults: spawners no longer hand-roll the `sprite ??= {kind:"none"}` backfill that
   * duplicated the schema. A malformed def throws here (like {@link buildEntity}'s unknown-type throw);
   * the validator's smoke boot exercises the spawn paths, so it surfaces at publish.
   *
   * Pass {@link SpawnOverrides} when `def` is a reused PROTOTYPE (a spawner's `params.prototype`,
   * a particle template) and the per-spawn differences are just id / position / state. The schema
   * parse then happens ONCE per prototype instead of once per spawn — it measures ~5x the cost of
   * cloning its own result, and was ~2/3 of the price of a spawn. The entity produced is identical
   * either way; only the work to get there differs.
   */
  spawn(def: EntityDefInput, overrides?: SpawnOverrides): Entity {
    // One-arg form: the ORIGINAL path, byte-for-byte. Parsed every call, nothing cached — a
    // caller that builds a fresh def each time (or mutates one between spawns) is unaffected.
    if (!overrides) return this.add(buildEntity(EntityDefSchema.parse(def), this.registry, this.config));

    // Two-arg form: the caller is stating that `def` is a STABLE prototype it does not mutate,
    // which lets the schema parse — ~5x the cost of cloning its result — be done once per
    // prototype instead of once per spawn. The hot path for bullets, particles and waves.
    let cached = this.protoCache.get(def as object);
    if (cached === undefined) {
      cached = EntityDefSchema.parse(def);
      this.protoCache.set(def as object, cached);
    }
    // EVERY spawn — miss or hit — gets a deep copy; the memo itself is never built from or handed
    // to anything. Both halves matter: the overrides below mutate id/position/state, and
    // `buildEntity` shares `sprite` with its def by reference while parts mutate sprites at
    // runtime (`hud-bar` writes `sprite.color`). Aliasing the memo either way leaks one spawn's
    // values — or a live entity's drift — into every later clone of the prototype.
    const parsed = structuredClone(cached);
    if (overrides.id !== undefined) parsed.id = overrides.id;
    if (overrides.position) parsed.position = { x: overrides.position.x, y: overrides.position.y };
    if (overrides.state) parsed.state = { ...parsed.state, ...overrides.state };
    return this.add(buildEntity(parsed, this.registry, this.config));
  }

  /** Mark an entity destroyed; it is pruned at the end of the current tick. */
  destroy(entity: Entity): void {
    entity.alive = false;
  }

  /** Entity by id (only live entities). */
  byId(id: string): Entity | undefined {
    const e = this.byIdIndex.get(id);
    return e && e.alive ? e : undefined;
  }

  /**
   * All live entities carrying `tag`, in entity-array order. Reads the {@link byTagIndex} bucket
   * (O(matches)) instead of scanning every entity, then filters `alive` to drop any destroyed this
   * tick — the same set, in the same order, the old full scan returned.
   */
  query(tag: string): Entity[] {
    const bucket = this.byTagIndex.get(tag);
    return bucket ? bucket.filter((e) => e.alive) : [];
  }

  /**
   * The live entity with `tag` nearest to `from` (by center distance), if any. Scans only the
   * {@link byTagIndex} bucket for `tag` (so a chaser hunting a one-of-a-kind `player` is O(1), not
   * O(all-entities)); first-encountered wins a distance tie, in entity-array order — identical to the
   * old full scan.
   */
  nearest(from: Entity, tag: string): Entity | undefined {
    const bucket = this.byTagIndex.get(tag);
    if (!bucket) return undefined;
    let best: Entity | undefined;
    let bestD = Infinity;
    for (const e of bucket) {
      if (!e.alive || e === from) continue;
      const dx = e.cx - from.cx;
      const dy = e.cy - from.cy;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /**
   * Topmost LIVE entity whose AABB contains world point `(x, y)`; optional `tag`
   * filter. Highest `layer` wins, then highest `zIndex` (matching the renderer's
   * draw order, so "what you click is what's on top"). The pick primitive used by
   * menus, tower placement, and the `tap-emit` part instead of hand-rolled hit loops.
   */
  entityAt(x: number, y: number, tag?: string): Entity | undefined {
    // A truthy tag narrows the scan to that bucket (entity-array order, so the topmost tie-break is
    // unchanged); no tag — or the falsy "" non-filter, matching the old `tag && !hasTag` — walks
    // every entity. A truthy tag with no bucket ⇒ that tag has no entities ⇒ no candidates.
    const candidates = tag ? this.byTagIndex.get(tag) : this.entities;
    if (!candidates) return undefined;
    let best: Entity | undefined;
    for (const e of candidates) {
      if (!e.alive) continue;
      if (x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h) {
        if (!best || e.layer > best.layer || (e.layer === best.layer && e.zIndex >= best.zIndex)) best = e;
      }
    }
    return best;
  }

  /** Alias of {@link entityAt} (same topmost-pick semantics). Prefer `entityAt`. */
  pick(x: number, y: number, tag?: string): Entity | undefined {
    return this.entityAt(x, y, tag);
  }

  /** Tile index at world `(x, y)`, or `-1` if out of bounds / no tilemap. */
  tileAt(x: number, y: number): number {
    const t = this.tilemap;
    if (!t) return -1;
    const col = Math.floor(x / t.tileSize);
    const row = Math.floor(y / t.tileSize);
    if (col < 0 || row < 0 || col >= t.cols || row >= t.rows) return -1;
    return t.tiles[row * t.cols + col] ?? -1;
  }

  /**
   * Is the tile at world `(x, y)` flagged buildable? No tilemap ⇒ `true`
   * (undecorated scenes stay permissive). Out of bounds / empty tile ⇒ `false`.
   * A decorated tile with no explicit `buildable` flag defaults to `true`.
   */
  isBuildable(x: number, y: number): boolean {
    const t = this.tilemap;
    if (!t) return true;
    const idx = this.tileAt(x, y);
    if (idx < 0) return false;
    return t.properties?.[String(idx)]?.buildable ?? true;
  }

  /** World-space rect `{ x, y, w, h }` of grid cell `(col, row)`. */
  cellRect(col: number, row: number): { x: number; y: number; w: number; h: number } {
    const s = this.tilemap?.tileSize ?? 0;
    return { x: col * s, y: row * s, w: s, h: s };
  }

  /**
   * Request a scene transition from inside a behavior/system. The change is QUEUED
   * and applied by the host loop BETWEEN ticks (never mid-tick), so the frozen
   * in-tick order is preserved. Last request in a tick wins.
   * @param to        target scene id (must exist)
   * @param opts.keep extra `world.state` keys to preserve for this hop
   */
  requestScene(to: string, opts?: { keep?: string[] }): void {
    this._pendingScene = { to, keep: opts?.keep };
  }

  /** Host-only: read & clear the pending scene request. Not part of the part-facing surface. */
  takePendingScene(): SceneChangeRequest | null {
    const r = this._pendingScene;
    this._pendingScene = null;
    return r;
  }

  /**
   * Run `fn` ONCE after `seconds` of SIMULATED time — the deterministic, tick-based scheduling
   * primitive a behavior/system composes against instead of hand-rolling a `world.time`-vs-stored-
   * timestamp countdown. The callback fires from the host loop ({@link runScheduled}) on the first
   * tick whose `time` has reached the due instant, in (due-time, schedule-order) order, so two runs
   * on the same seed + input fire identically — replay-safe. A non-positive `seconds` is clamped to
   * 0 (fires next drain). Scene-scoped: a pending timer is dropped on a scene change, never firing
   * into the next scene. Re-scheduling from inside a callback is fine (the new timer is due later).
   */
  after(seconds: number, fn: () => void): void {
    this._scheduled.push({ at: this.time + Math.max(0, seconds), fn, seq: this._scheduleSeq++ });
  }

  /**
   * Host-only: fire every timer whose due time has been reached this tick, in deterministic
   * (due-time, then schedule-order) order. Timers scheduled BY a firing callback (due strictly
   * later, since `after` adds `this.time + seconds ≥ this.time`) are retained for a later tick.
   * No-op fast path when nothing is scheduled, so a timer-free game is byte-identical. The host
   * drains this in the fixed-update tick (after behaviors, before prune) so a timer that spawns or
   * destroys is pruned and resolved in the SAME tick as an entity moved by a behavior.
   */
  runScheduled(): void {
    if (this._scheduled.length === 0) return;
    const now = this.time;
    const due = this._scheduled.filter((t) => t.at <= now);
    if (due.length === 0) return;
    this._scheduled = this._scheduled.filter((t) => t.at > now);
    due.sort((a, b) => a.at - b.at || a.seq - b.seq);
    for (const t of due) t.fn();
  }

  /** Host-only: drop all pending timers (scene-scoped reset, called by `Game.loadScene`). */
  clearScheduled(): void {
    this._scheduled = [];
  }

  /** True if `world.state[key]` (a numeric balance) is at least `cost`. */
  canAfford(key: string, cost: number): boolean {
    return ((this.state[key] as number) ?? 0) >= cost;
  }

  /**
   * Deduct `cost` from the numeric balance at `world.state[key]` if affordable.
   * Returns `true` and writes the new balance on success, `false` (no change)
   * otherwise. The thin SDK assist the library `transaction` system wraps.
   */
  spend(key: string, cost: number): boolean {
    const bal = (this.state[key] as number) ?? 0;
    if (bal < cost) return false;
    this.state[key] = bal - cost;
    return true;
  }

  /**
   * Claim `keys` as pending-restore for an in-flight persistence load.
   * Idempotent. A persistence system calls this SYNCHRONOUSLY on
   * its first tick — before any seed-once system runs that frame — so a
   * seed-once system can ask {@link isPersistPending} and DEFER seeding the key.
   * When the async `storage.get` resolves, the persistence system restores the
   * saved values and calls {@link resolvePersistKeys} to release the claim
   * (keys with no saved value are simply released, so the seed system seeds them
   * on the next tick). Purely additive: a system that does not consult the claim
   * keeps its prior behavior exactly. The claim set is reset by `loadScene`.
   */
  claimPersistKeys(keys: Iterable<string>): void {
    for (const k of keys) this._persistPending.add(k);
  }

  /** True if `key` is claimed by an unresolved persistence load. */
  isPersistPending(key: string): boolean {
    return this._persistPending.has(key);
  }

  /** Snapshot of the currently-claimed keys — host uses it to reset on scene change. */
  persistPendingKeys(): string[] {
    return [...this._persistPending];
  }

  /**
   * Release the persistence claim on `keys` — called by the
   * persistence system once its async load resolves (after writing any restored
   * values). Released keys are eligible for normal seeding again.
   *
   * Restore-complete signal: each released key is also recorded as
   * restored, a `"persist-restored"` event fires with `{ keys }`, and any
   * {@link whenRestored} waiter whose keys are now all restored resolves. This is
   * the deterministic "the saved state has landed" signal — purely additive (a
   * caller that ignores the event/promise sees the plain release behavior),
   * and it does NOT touch the frozen storage-bridge wire protocol: the persistence
   * system already calls this in its load `.finally`.
   */
  resolvePersistKeys(keys: Iterable<string>): void {
    const released: string[] = [];
    for (const k of keys) {
      this._persistPending.delete(k);
      this._persistRestored.add(k);
      released.push(k);
    }
    if (released.length === 0) return;
    PERSIST_RESTORED.emit(this, { keys: released });
    this._restoreWaiters = this._restoreWaiters.filter((w) => {
      if (w.keys.every((k) => this._persistRestored.has(k))) {
        w.resolve();
        return false;
      }
      return true;
    });
  }

  /**
   * Resolve once every key in `keys` has been restored this scene —
   * the race-free alternative to polling {@link isPersistPending}. Resolves
   * immediately if the restore already completed; otherwise resolves when
   * {@link resolvePersistKeys} releases the last awaited key. A host reads the
   * authoritative persisted value AFTER this resolves, instead of guessing when
   * the async `storage.get` has landed (the root enabler of idle-clicker's
   * offline-credit race). Scene-scoped: a pending wait is resolved by
   * {@link resetPersistTracking} on a scene change so it can never hang.
   */
  whenRestored(keys: Iterable<string>): Promise<void> {
    const arr = [...keys];
    if (arr.every((k) => this._persistRestored.has(k))) return Promise.resolve();
    return new Promise<void>((resolve) => this._restoreWaiters.push({ keys: arr, resolve }));
  }

  /**
   * Reset all persistence-restore tracking — the pending claims, the restored set,
   * and any outstanding {@link whenRestored} waiters. Called by
   * `Game.loadScene` on every transition: the restore set is scene-scoped (the new
   * scene owns its own persistence/seed systems), and resolving leftover waiters
   * keeps a stale promise from the old scene from hanging forever. Replaces the
   * old `resolvePersistKeys(persistPendingKeys())` cleanup so a scene change does
   * NOT masquerade as a restore-complete signal.
   */
  resetPersistTracking(): void {
    this._persistPending.clear();
    this._persistRestored.clear();
    for (const w of this._restoreWaiters) w.resolve();
    this._restoreWaiters = [];
  }

  /**
   * Resolve a config value by `$cfg.<path>` reference OR a bare dotted path.
   * Returns `undefined` if unresolved.
   */
  cfg(pathOrRef: string): ConfigLeaf | undefined {
    const path = isCfgRef(pathOrRef) ? cfgRefPath(pathOrRef) : pathOrRef;
    return resolveConfigPath(this.config, path);
  }

  /** Prune destroyed entities and refresh the id + tag indexes. Called at tick end. */
  prune(): void {
    if (!this.spawnedThisTick && this.entities.every((e) => e.alive)) return;
    this.entities = this.entities.filter((e) => e.alive);
    this.byIdIndex.clear();
    this.byTagIndex.clear();
    // Rebuild both indexes from the surviving entities in array order, so each tag bucket stays a
    // same-order subsequence of `entities` (what keeps query/nearest/entityAt byte-identical).
    for (const e of this.entities) {
      this.byIdIndex.set(e.id, e);
      for (const tag of e.tags) {
        const bucket = this.byTagIndex.get(tag);
        if (bucket) bucket.push(e);
        else this.byTagIndex.set(tag, [e]);
      }
    }
    this.spawnedThisTick = false;
  }

  /**
   * Resolve the entity HIERARCHY (the scene graph): for every entity with a
   * {@link Entity.parentId}, derive its WORLD transform from the parent's world transform
   * composed with its {@link Entity.local} offset (carried items, riders, multi-part bodies,
   * attached HUD/FX). The host runs this as a tick PHASE AFTER behaviors + prune, so a child
   * reads its parent's settled position this tick. Resolution is parent-FIRST (a turret on a
   * platform on a lift resolves the lift, then the platform, then the turret), deterministic
   * (entities walked in array order, parents pulled in on demand via {@link byId}), and
   * cycle-safe (a cycle member is treated as a root — its world transform left as-is); a
   * missing/dead parent leaves the child at its last world transform (orphan in place).
   *
   * FAST PATH: with no parented entity this returns before any allocation, so a scene with no
   * parenting is byte-identical to a flat world — the whole frozen-safety guarantee. NOTE the
   * child's world `x`/`y` are written here, AFTER this tick's collision detection ran, so a
   * parented child's collision/pick box is ONE TICK stale — the same idiom `solid-collide`
   * tolerates when riding a lift. Parenting controls the TRANSFORM, not draw order (z is still
   * `layer`/`zIndex`).
   */
  resolveHierarchy(): void {
    let hasParent = false;
    for (const e of this.entities) {
      if (e.parentId !== undefined) {
        hasParent = true;
        break;
      }
    }
    if (!hasParent) return;

    const resolved = new Set<Entity>();
    const visiting = new Set<Entity>();
    const resolve = (e: Entity): void => {
      if (resolved.has(e)) return;
      const pid = e.parentId;
      if (pid === undefined) {
        resolved.add(e); // root: its world transform is authoritative
        return;
      }
      if (visiting.has(e)) {
        resolved.add(e); // cycle (incl. self-parent): treat as a root, leave world as-is
        return;
      }
      const parent = this.byId(pid);
      if (!parent) {
        resolved.add(e); // missing/dead parent: orphan in place at its last world transform
        return;
      }
      visiting.add(e);
      resolve(parent); // ensure the parent's world transform is final BEFORE composing
      visiting.delete(e);
      // If resolving the parent walked a cycle back through this entity, it was already marked
      // a root (its world transform left as-is) — don't then compose it against the cycle.
      if (resolved.has(e)) return;
      // world = parentTranslate · parentRotate · parentScale · local (standard 2D TRS), about
      // the parent's top-left origin. Per-axis parent scale FIRST (so a flipped parent, scaleX<0,
      // mirrors the child's offset + facing), then rotate by the parent's rotation, then translate.
      const l = e.local;
      const lx = l.x * parent.scaleX;
      const ly = l.y * parent.scaleY;
      // Cross-engine-deterministic trig (see fdmath / `world.math`): the world transform feeds
      // `snapshotWorld`, so a last-ULP `Math.cos/sin` engine difference would desync replays.
      // Unrotated parents (the common case) skip the transcendental entirely — byte-identical,
      // since `cos(0)=1`, `sin(0)=0` exactly.
      if (parent.rotation === 0) {
        e.x = parent.x + lx;
        e.y = parent.y + ly;
      } else {
        const cosP = cos(parent.rotation);
        const sinP = sin(parent.rotation);
        e.x = parent.x + (lx * cosP - ly * sinP);
        e.y = parent.y + (lx * sinP + ly * cosP);
      }
      e.rotation = parent.rotation + l.rotation;
      e.scaleX = parent.scaleX * l.scale;
      e.scaleY = parent.scaleY * l.scale;
      resolved.add(e);
    };
    for (const e of this.entities) resolve(e);
  }

  /**
   * The unified collision-resolution PHASE: resolve every DYNAMIC collider against the solid
   * world — solid tiles AND solid-role entity colliders — in one owned pass. The single, typed
   * model for solidity: it is declared once (the `collider` component, see {@link ColliderComponent})
   * and resolved in exactly one place.
   *
   * The host runs this as a tick phase AFTER behaviors + prune, BEFORE {@link resolveHierarchy} —
   * appended alongside the hierarchy phase, NOT a reorder of the frozen systems→behaviors→prune
   * sequence. Resolving after the whole behavior pass means every body is at its settled intended
   * position (a moving solid has already moved this tick), so a dynamic resolves against final
   * geometry with no author-ordering rule. A mover reading `entity.body.contacts` reads last tick's
   * contacts — the documented, coyote-covered one-tick-stale read, unchanged.
   *
   * FAST PATH: with no collider anywhere this returns before any allocation, so an arcade scene is
   * byte-identical to a flat world — the frozen-safety guarantee, exactly like `resolveHierarchy`.
   *
   * Per dynamic body (resolved in entity-array order — the deterministic tie-break; the coupled
   * dynamic-on-dynamic ordering for push arrives with a later increment):
   *  1. Carry: if the body rested on a `carriable` solid at tick start and isn't rising, inherit that
   *     carrier's this-tick displacement (horizontal always; descending too — vertical-UP carry comes
   *     free from the push-out's re-grounding below) BEFORE the push-out. Applying it first (not after,
   *     then re-resolving) avoids a double-count, since the push-out already follows a moving platform
   *     vertically. A carrier is a solid already moved by its own behaviors this tick, so its
   *     displacement is final — no author-ordering rule, no one-tick lag (what the retired
   *     `ride-platform` needed manually).
   *  2. Broadphase the body's SWEPT box this tick into the solids it could touch — solid tiles in
   *     the bounded cell range, plus solid-role entities whose AABB overlaps the swept box. The
   *     entity set is CANDIDATE-KEYED (a far solid is excluded), so a body's sub-stepping depends
   *     only on nearby geometry, not the global solid set — a far decorative solid can no longer
   *     perturb its physics (a deliberate determinism improvement over the per-behavior resolvers,
   *     which fed the whole tagged set; gated by the proofs + the candidate-keyed fuzz harness).
   *  3. Push-out in two passes: the shared {@link resolveSolids} primitive against the solid boxes
   *     (swept, so a fast body can't tunnel a thin solid), then {@link resolveSlopes} against any
   *     floor-slope tiles under the body (resting its bottom on the per-column ramp surface). Both
   *     write `entity.body.contacts` via {@link applyContacts}, merged within the tick by frame stamp.
   *     Running after the carry settles a carried rider precisely AND corrects it against walls the
   *     same tick — the re-resolution a naive post-behavior carry phase lacks.
   *
   * Then, once every dynamic has settled against the static world, a final PUSH pass ({@link resolvePush})
   * resolves dynamic-vs-`pushable`-dynamic SIDE contacts (a pusher shoves a crate; crates chain and stop
   * against walls). It is skipped entirely — byte-identical — when no entity is `pushable`.
   *
   * `oneWay` solids (top-face-only tiles via the `oneWay` tile prop, or `oneWay` colliders) are
   * dropped while the mover's drop-through window is open (`body.dropThrough > 0`). A non-zero
   * collider `inset` resolves a box shrunk in from the sprite AABB, mapped back onto the entity.
   */
  resolveBodies(): void {
    // Fast path: no collider anywhere ⇒ no-op (byte-identical arcade scene).
    let hasCollider = false;
    for (const e of this.entities) {
      if (e.alive && e.body.collider) {
        hasCollider = true;
        break;
      }
    }
    if (!hasCollider) return;

    // The immovable blockers this tick: every solid-role collider (solids move via their own
    // behaviors, never resolved here) — plus the CARRIABLE subset (moving platforms that carry
    // riders). DYNAMIC bodies (resolved + pushed) are gathered too, for the push pass, and the
    // PUSHABLE subset (crates) for the stacking phase.
    const solids: Entity[] = [];
    const carriables: Entity[] = [];
    const dynamics: Entity[] = [];
    const pushables: Entity[] = [];
    for (const e of this.entities) {
      const c = e.body.collider;
      if (!e.alive || !c) continue;
      if (c.role === "solid") {
        solids.push(e);
        if (c.carriable) carriables.push(e);
      } else {
        dynamics.push(e);
        if (c.pushable) pushables.push(e);
      }
    }
    const anyPushable = pushables.length > 0;

    // STACKING: a `pushable` crate is SOLID-TO-DYNAMICS — a body lands and stands on its
    // top (the crate joins each body's push-out as a top-only/`oneWay` solid, so it's stood-on but not
    // blocked sideways — push still owns horizontal crate interaction) AND a rider RIDES it when it
    // moves (the crate joins the carrier set). For this to be correct in one pass, dynamics resolve in
    // DEPENDENCY order — a rider resolves AFTER the crate it rests on, so it lands on / rides the crate's
    // SETTLED position — a topological order over the tick-start "rests-on" graph, exactly like
    // resolveHierarchy's parent-first walk (ties in array order; cycle-safe). BOTH the carrier set and
    // the order collapse to today's behavior when no entity is pushable, so a crate-less platformer (and
    // every arcade scene) is byte-identical. The crates are passed to the push-out via `pushables`
    // (empty ⇒ the loop adds nothing).
    const carriers = anyPushable ? [...carriables, ...pushables] : carriables;
    const order = anyPushable ? topoOrderByRestsOn(dynamics, pushables) : dynamics;

    for (const e of order) {
      const c = e.body.collider!;

      // The collider box = the sprite AABB shrunk by the optional inset, carrying this tick's
      // velocity. With no inset the entity IS the MovingBody (zero-alloc).
      const ix = c.inset.x;
      const iy = c.inset.y;
      const hasInset = ix !== 0 || iy !== 0;
      const body: MovingBody = hasInset
        ? { x: e.x + ix, y: e.y + iy, w: e.w - 2 * ix, h: e.h - 2 * iy, vx: e.vx, vy: e.vy }
        : e;
      const dropping = e.body.dropThrough > 0;

      // Step 1 — CARRY: a rider that rested on a carrier (carriable solid OR pushable crate) at tick
      // start (and isn't rising) inherits the carrier's this-tick displacement FIRST. Applying it BEFORE
      // the push-out (rather than after, then re-resolving) is what avoids a double-count: the push-out's
      // own re-grounding already follows a moving carrier vertically, so adding the descent again after
      // it would sink the rider by one tick's displacement. A carriable SOLID is final (moved by its own
      // behaviors); a crate carrier already resolved THIS tick (dependency order) so ITS settled
      // displacement is read — vertical/transitive ride (a crate falling, or riding a crate on a moving
      // platform) is lag-free. (Horizontal crate PUSH is applied after this loop, so a rider follows a
      // horizontally-pushed crate via the post-push ride step below, not this carry.)
      if (carriers.length > 0 && body.vy >= 0) {
        const carrier = findCarrier(e, ix, iy, carriers);
        if (carrier) {
          // Horizontal carry, CLAMPED to solids: a rider can't be carried THROUGH a wall. The
          // push-out below is MOTION-derived (it won't eject a passive `vx=0` rider — see
          // {@link clampShoveBySolids}), so the carry itself must stop the rider flush — the same
          // velocity-independent clamp the crate push uses. `carrier` is excluded (you don't collide
          // horizontally with the support you stand on). With no wall in the path the clamp returns the
          // full delta, so an open-ground carry is byte-identical to an unclamped raw shift.
          const dxCarry = carrier.x - carrier.body.prevX;
          if (dxCarry !== 0) {
            const dir = dxCarry > 0 ? 1 : -1;
            body.x += dir * clampShoveBySolids(body, dir, Math.abs(dxCarry), this.tilemap, solids, carrier);
          }
          const dy = carrier.y - carrier.body.prevY;
          if (dy > 0) body.y += dy; // descending carry only — ascending is the push-out's job
        }
      }

      // Step 2 — push the body out of the solid world (solids + slopes + crates as top-standable solids),
      // writing contacts. Running it AFTER the carry settles a carried rider precisely on the (already-
      // moved) carrier and corrects it against walls/floor the SAME tick — the same-tick re-resolution a
      // naive carry phase lacks.
      this.resolveColliderAgainstWorld(e, body, solids, dropping, pushables);

      // Map the resolved collider box back onto the entity (no-op without an inset; every pass ran
      // on `body`, so this captures the solid push-out, the slope snap, AND the carry.)
      if (hasInset) {
        e.x = body.x - ix;
        e.y = body.y - iy;
        e.vx = body.vx;
        e.vy = body.vy;
      }
    }

    // Step 4 — PUSH: resolve dynamic-vs-`pushable`-dynamic side contacts (a pusher shoves a crate),
    // after every body has settled against the static world. Skipped entirely (byte-identical) when
    // no entity is pushable. See {@link resolvePush}. A rider standing on a crate that gets pushed
    // horizontally follows it THIS tick via the post-push ride step (the per-body carry ran before
    // push, so it saw only the crate's pre-push x).
    if (anyPushable) {
      const prePushX = new Map<Entity, number>();
      for (const cr of pushables) prePushX.set(cr, cr.x);
      this.resolvePush(dynamics, solids);
      this.rideHorizontalPush(order, pushables, prePushX, solids);
    }
  }

  /**
   * Step 5 of {@link resolveBodies} (stacking): a rider standing on a `pushable` crate follows it
   * when the crate is shoved HORIZONTALLY in the push pass, THIS tick. The per-body carry runs before
   * push (it must, to settle riders against the static world first), so it captured only the crate's
   * pre-push x; this shifts each rider by its crate's NET push displacement (`crate.x − prePushX`).
   * Riders resolve in dependency order so a rider on a crate on a crate follows the whole stack. Only
   * the horizontal delta is applied (the vertical ride already happened in carry).
   *
   * The ride is CLAMPED to solids, the exact rule the carry step and the crate push use
   * ({@link clampShoveBySolids}): a rider can't be ridden THROUGH a wall. A raw shift would drive a
   * rider into a wall-corner and leave it embedded, because the
   * "next tick's push-out corrects it" assumption is false: {@link resolveSolids} is motion-derived and
   * never ejects a passive `vx=0` rider, so the penetration persisted indefinitely, not one tick. The
   * crate (the rider's support) is a dynamic, not in `solids`, so it's naturally excluded from the clamp.
   */
  private rideHorizontalPush(order: Entity[], pushables: Entity[], prePushX: Map<Entity, number>, solids: Entity[]): void {
    if (pushables.length === 0) return;
    const crateSet = new Set(pushables);
    for (const e of order) {
      const c = e.body.collider!;
      const carrier = findCarrier(e, c.inset.x, c.inset.y, pushables);
      if (!carrier || !crateSet.has(carrier)) continue;
      const dx = carrier.x - (prePushX.get(carrier) ?? carrier.x);
      if (dx === 0) continue;
      // Ride the crate's net push, clamped flush at the first solid in the path; e's own crate-rider
      // (a stack) then rides next in order off e's clamped position.
      const dir = dx > 0 ? 1 : -1;
      e.x += dir * clampShoveBySolids(colliderBox(e), dir, Math.abs(dx), this.tilemap, solids);
    }
  }

  /**
   * Step 4 of {@link resolveBodies}: horizontal two-body PUSH. A dynamic that drives into the SIDE of
   * a `pushable` dynamic shoves it along; the crate is limited by the solid world and by other crates
   * (chains), and a pusher stops against a crate it can't move (e.g. one wedged against a wall).
   *
   * Three phases (replay-safe, deterministic; pairs scanned in entity-array order):
   *  - PHASE 1 — each pusher drives each crate it reached this tick flush ahead of it, ONCE, by the
   *    SWEPT shove ({@link sweptShove}): the pusher's leading-edge overshoot past the crate's near
   *    face, NOT the settled-frame overlap — so a pusher faster than the crate's width per tick transfers
   *    its whole displacement instead of tunnelling (settled overlap ≈ 0) or being yanked backward by
   *    phase 3 (settled overlap under-reads the penetration).
   *  - PHASE 2 — a bounded `PUSH_ITERATIONS` relaxation that settles the crates: (a) separate every
   *    overlapping crate↔crate pair, mass-split by inverse mass (the lighter pushable moves more); (b)
   *    eject each pushable positionally from any solid it was shoved into (the velocity-gated push-out
   *    can't — a shoved crate has no velocity of its own) and mark it BLOCKED; (c) propagate blocked-ness
   *    up a flush chain. A BLOCKED crate is immovable in (a), so a wall constraint climbs the chain — the
   *    crate behind yields fully rather than sinking in, and a pusher driving a chain into a wall stops
   *    flush behind it. If the relaxation runs out of budget with motion pending it warns once ({@link
   *    warnPushNonConvergence}).
   *  - PHASE 3 — hard-clamp any non-pushable pusher still overlapping a crate out of it, so it stops
   *    flush behind a crate it couldn't move.
   *
   * VERTICAL stacking (standing on a crate) is intentionally NOT handled here — a pushable is not
   * solid-to-dynamics.
   */
  private resolvePush(dynamics: Entity[], solids: Entity[]): void {
    // Crates wedged against a solid this tick — immovable for the rest of the push pass, so the wall
    // constraint propagates up a chain instead of the relaxation letting crates sink into each other.
    const blocked = new Set<Entity>();
    const invMass = (e: Entity): number => {
      const c = e.body.collider!;
      return c.pushable && !blocked.has(e) ? 1 / c.mass : 0;
    };

    // A horizontal SIDE contact between two dynamics: the overlap depth `ox` and the direction `dir`
    // (B on A's +dir side, from TICK-START centers — overshoot-safe: a fast pusher can overshoot past
    // a crate's center within a tick, and a current-position test would flip and shove it backward).
    // null ⇒ no overlap, or a shallow vertical/stacking overlap (a rider standing on a crate — a
    // pushable is not solid-to-dynamics, so stacking is left for a later increment).
    const side = (A: Entity, B: Entity): { ox: number; dir: 1 | -1 } | null => {
      const boxA = colliderBox(A);
      const boxB = colliderBox(B);
      const ox = overlapAmt(boxA.x, boxA.w, boxB.x, boxB.w);
      const oy = overlapAmt(boxA.y, boxA.h, boxB.y, boxB.h);
      if (ox <= 0 || oy <= 0 || oy * 2 < Math.min(boxA.h, boxB.h)) return null;
      return { ox, dir: A.body.prevX + A.w / 2 <= B.body.prevX + B.w / 2 ? 1 : -1 };
    };

    // Phase 1 — each pusher (non-pushable dynamic) drives each crate it reached this tick ahead of it,
    // ONCE, by the SWEPT shove. The shove is the pusher's leading-edge OVERSHOOT past the crate's
    // near face — not the settled-frame overlap — so a pusher faster than the crate's width per tick still
    // transfers its WHOLE displacement to the crate instead of tunnelling through it (settled overlap ≈ 0,
    // old code did nothing) or being yanked backward by the phase-3 clamp while the crate barely moved
    // (settled overlap under-read the real penetration). The crate ends flush ahead of the pusher; phase 2
    // then settles it against the world + other crates, and phase 3 clamps the pusher behind a blocked one.
    // (Applied ONCE — re-applying it every iteration would bury a crate in its neighbour.)
    for (let a = 0; a < dynamics.length; a++) {
      for (let b = a + 1; b < dynamics.length; b++) {
        const A = dynamics[a];
        const B = dynamics[b];
        if (A.body.collider!.pushable === B.body.collider!.pushable) continue; // need a pusher + a crate
        const crate = A.body.collider!.pushable ? A : B;
        const pusher = crate === A ? B : A;
        const shove = sweptShove(pusher, crate);
        if (!shove) continue;
        // Clamp the shove so the crate stops FLUSH at the first solid in its path — a pusher can't drive
        // a crate THROUGH a wall. Without this, a deep swept shove could overshoot a crate past a thin
        // solid (one narrower than the crate), where phase-2's min-translation eject would then push it
        // the wrong way (further through) instead of back. Clamped, phase 2 only trims sub-px residue.
        const dist = clampShoveBySolids(colliderBox(crate), shove.dir, shove.dist, this.tilemap, solids);
        if (dist > 0) crate.x += shove.dir * dist; // drive the crate flush ahead of the pusher
      }
    }

    // Phase 2 — settle the crates among themselves + the solid world (bounded relaxation, replay-safe).
    // `pushConverged` flips true the iteration nothing moves; if the fixed budget runs out with motion
    // still pending, the chain under-separated this tick and we warn ONCE (the cap is no longer silent).
    let pushConverged = false;
    for (let iter = 0; iter < PUSH_ITERATIONS; iter++) {
      let moved = false;

      // Separate overlapping crate↔crate side contacts, mass-split (a blocked crate is immovable).
      for (let a = 0; a < dynamics.length; a++) {
        for (let b = a + 1; b < dynamics.length; b++) {
          const A = dynamics[a];
          const B = dynamics[b];
          if (!A.body.collider!.pushable || !B.body.collider!.pushable) continue; // crate↔crate only
          const c = side(A, B);
          if (!c) continue;
          const invA = invMass(A);
          const invB = invMass(B);
          const s = invA + invB;
          if (s <= 0) continue; // both blocked
          A.x -= c.dir * c.ox * (invA / s);
          B.x += c.dir * c.ox * (invB / s);
          moved = true;
        }
      }

      // Eject each pushable from any solid it was shoved into; a crate the eject moved is wedged
      // against that solid ⇒ blocked (immovable) for the rest of the pass.
      for (const C of dynamics) {
        if (C.body.collider!.pushable && ejectFromSolids(C, this.tilemap, solids)) {
          blocked.add(C);
          moved = true;
        }
      }

      // Propagate blocked-ness: a crate now FLUSH against a blocked crate (not still mid-penetration)
      // is itself immovable — so the "can't move" of a wall-wedged crate climbs the chain.
      for (let grew = true; grew; ) {
        grew = false;
        const front = [...blocked];
        for (const C of dynamics) {
          if (!C.body.collider!.pushable || blocked.has(C)) continue;
          const cBox = colliderBox(C);
          for (const K of front) {
            const kBox = colliderBox(K);
            const ox = overlapAmt(cBox.x, cBox.w, kBox.x, kBox.w);
            const oy = overlapAmt(cBox.y, cBox.h, kBox.y, kBox.h);
            if (ox > -0.5 && ox < 0.5 && oy * 2 >= Math.min(cBox.h, kBox.h)) {
              blocked.add(C);
              grew = true;
              break;
            }
          }
        }
      }

      if (!moved) {
        pushConverged = true;
        break;
      }
    }
    if (!pushConverged) warnPushNonConvergence();

    // Phase 3 — clamp each pusher out of any crate it still overlaps, so it stops flush behind the
    // settled crate (the crate is solid to the pusher once it can't move — e.g. wedged against a wall).
    for (let iter = 0; iter < PUSH_ITERATIONS; iter++) {
      let moved = false;
      for (let a = 0; a < dynamics.length; a++) {
        for (let b = a + 1; b < dynamics.length; b++) {
          const A = dynamics[a];
          const B = dynamics[b];
          if (A.body.collider!.pushable === B.body.collider!.pushable) continue; // a pusher + a crate
          const pusher = A.body.collider!.pushable ? B : A;
          const crate = A.body.collider!.pushable ? A : B;
          const c = side(pusher, crate); // dir: crate sits on pusher's +dir side
          if (!c) continue;
          pusher.x -= c.dir * c.ox; // move the pusher away from the crate
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  /**
   * Step 2 of {@link resolveBodies} for one dynamic `body` (the collider box of entity `e`): broadphase
   * its swept box into the solid candidates, push it out via {@link resolveSolids}, rest it on any
   * floor slope via {@link resolveSlopes}, and write `e.body.contacts`. Factored out because the carry
   * step re-runs it after applying a carrier's displacement (re-broadphased from the carried position).
   *
   * `crates` are the `pushable` dynamics (stacking): each is added as a TOP-ONLY (`oneWay`) solid
   * — a body LANDS and stands on a crate, jumps up THROUGH it, and is never blocked SIDEWAYS by it (push
   * owns horizontal crate interaction; making a crate fully solid here would stop a walker dead instead
   * of letting it shove the crate). Empty ⇒ no crates added (byte-identical to the pre-stacking phase).
   */
  private resolveColliderAgainstWorld(e: Entity, body: MovingBody, solids: Entity[], dropping: boolean, crates: Entity[]): void {
    const t = this.tilemap;
    const dt = this.dt;
    const rects: SolidRect[] = [];
    const slopeCells: SlopeCell[] = [];

    // Broadphase: the body's swept box (pre-move → post-move), padded so a flush-resting solid
    // stays a candidate. resolveSolids itself is precise, so over-inclusion only costs a scan.
    const px = body.x - body.vx * dt;
    const py = body.y - body.vy * dt;
    const loX = Math.min(px, body.x) - BROAD_PAD;
    const hiX = Math.max(px, body.x) + body.w + BROAD_PAD;
    const loY = Math.min(py, body.y) - BROAD_PAD;
    const hiY = Math.max(py, body.y) + body.h + BROAD_PAD;

    if (t) gatherTiles(t, loX, hiX, loY, hiY, dropping, rects, slopeCells);

    for (const s of solids) {
      if (s === e) continue;
      const sc = s.body.collider!;
      if (sc.oneWay && dropping) continue; // dropping through a one-way solid
      // Broadphase + resolve against the solid's COLLIDER box (its `inset` honored), NOT the raw
      // sprite AABB — consistent with {@link ejectFromSolids}/{@link findCarrier}, which both read
      // colliderBox(s). Reading the sprite box here would block a dynamic at a different face than
      // the same solid ejects a pushed crate at / carries a rider on (an inset solid would be
      // bigger to the push-out than to the eject). No-op for the common inset-free solid.
      const sb = colliderBox(s);
      if (sb.x < hiX && sb.x + sb.w > loX && sb.y < hiY && sb.y + sb.h > loY) {
        rects.push(sc.oneWay ? { ...sb, oneWay: true } : sb);
      }
    }

    // Crates (stacking) join as TOP-ONLY (`oneWay`) solids — the body stands on a crate but isn't
    // blocked sideways by it (push owns horizontal). Dropped while the drop-through window is open, like
    // any one-way solid, so down+jump drops off a crate. Uses the crate's already-settled position (the
    // dependency order resolved a supporting crate before this body).
    if (!dropping) {
      for (const cr of crates) {
        if (cr === e) continue;
        const cb = colliderBox(cr);
        if (cb.x < hiX && cb.x + cb.w > loX && cb.y < hiY && cb.y + cb.h > loY) {
          rects.push({ ...cb, oneWay: true });
        }
      }
    }

    // Pass 1 — solid AABB push-out (tiles + solid entities + crates), writing the contact flags.
    // The body's collider.stepHeight (0 unless authored) lets it climb a small lip instead of being
    // walled — threaded here so the seam where a ramp tops out flush with a same-row solid is smooth.
    const stepHeight = e.body.collider!.stepHeight ?? 0;
    const contacts = resolveSolids(body, rects, dt, { stepHeight });
    applyContacts(e.body, this.frame, contacts);
    // Pass 2 — floor SLOPES: rest the body's bottom on the per-column ramp surface, AFTER the solid
    // pass settled X (a wall at a ramp's base has clamped the sample x). Merges into the same-tick
    // contacts via the frame stamp. Skipped (and so byte-identical) when no slope cell is under it.
    if (slopeCells.length > 0) {
      const slope = resolveSlopes(body, slopeCells, dt);
      if (slope.onGround) {
        applyContacts(e.body, this.frame, { onGround: true, onCeiling: false, onWallL: false, onWallR: false, onOneWay: false });
      }
    }
  }
}

/** Padding (px) on the broadphase swept box, so a solid the body rests flush against stays a candidate. */
const BROAD_PAD = 1;
/** Feet-probe tolerance (px) around a carrier's top for the carry rest-check (matches the retired ride-platform default). */
const CARRY_STICK = 2;

/**
 * The carriable solid that dynamic `e` (collider inset `ix`/`iy`) rested on at TICK START, or null —
 * the carry feet-probe. Uses tick-start collider boxes (`body.prevX`/`prevY`) so it detects "was
 * riding at the start of this tick" regardless of how step 2 has since moved the rider, and so a
 * fast-descending carrier (which step 2 may have left the rider floating above) still keeps its rider.
 * First match wins (entity-array order). The `vy >= 0` not-rising gate is applied by the caller.
 */
function findCarrier(e: Entity, ix: number, iy: number, carriables: Entity[]): Entity | null {
  const riderBottom = e.body.prevY + e.h - iy; // rider collider bottom at tick start
  const riderLeft = e.body.prevX + ix;
  const riderRight = e.body.prevX + e.w - ix;
  for (const carrier of carriables) {
    if (carrier === e) continue;
    const sc = carrier.body.collider!;
    const top = carrier.body.prevY + sc.inset.y; // carrier collider top at tick start
    const left = carrier.body.prevX + sc.inset.x;
    const right = carrier.body.prevX + carrier.w - sc.inset.x;
    if (Math.abs(riderBottom - top) <= CARRY_STICK && riderRight > left && riderLeft < right) return carrier;
  }
  return null;
}

/**
 * The stacking-phase resolution ORDER: the dynamics topologically sorted so a body that RESTS
 * ON a `pushable` crate at tick start resolves AFTER that crate — so the rider lands on / rides the
 * crate's SETTLED position, not its naive post-integration one. A topological order over the tick-start
 * "rests-on" graph (each body's support found by the same feet-probe as carry, {@link findCarrier} over
 * the crates), exactly like {@link World.resolveHierarchy}'s parent-first walk: DFS post-order, ties in
 * entity-array order (deterministic), cycle-safe (a degenerate mutual-rest member is treated as a root).
 * With nothing resting on a crate the result is the plain entity-array order.
 */
function topoOrderByRestsOn(dynamics: Entity[], pushables: Entity[]): Entity[] {
  const support = new Map<Entity, Entity | null>();
  for (const e of dynamics) {
    const c = e.body.collider!;
    support.set(e, findCarrier(e, c.inset.x, c.inset.y, pushables));
  }
  const order: Entity[] = [];
  const done = new Set<Entity>();
  const onStack = new Set<Entity>();
  const visit = (e: Entity): void => {
    if (done.has(e)) return;
    if (onStack.has(e)) return; // cycle (degenerate mutual rest) — break it, treat as a root
    onStack.add(e);
    const s = support.get(e);
    if (s && s !== e) visit(s); // its support resolves first
    onStack.delete(e);
    done.add(e);
    order.push(e);
  };
  for (const e of dynamics) visit(e);
  return order;
}

/** Fixed push-relaxation iteration count — replay-safe (deterministic), enough for short crate chains. */
const PUSH_ITERATIONS = 8;

/** Has the push-non-convergence notice already fired this process? (warn-once, so it never spams a loop). */
let pushConvergenceWarned = false;
/**
 * Surface a push relaxation that did NOT settle within {@link PUSH_ITERATIONS} this tick — a long or
 * deeply-overlapping crate chain that under-separated by (typically sub-pixel) amounts. The bounded,
 * fixed-iteration relaxation is replay-deterministic by design, but the cap was SILENT: a chain past
 * the budget would under-resolve with no signal. This makes it loud (once per process, so a per-tick
 * loop can't spam), the developer-facing half of the "no silent cap" fix. Gradual play converges well
 * within 8 iterations; this fires only on pathological simultaneous overlap (e.g. crates spawned
 * interpenetrating, or a single fast pusher driving a long chain in one tick).
 */
function warnPushNonConvergence(): void {
  if (pushConvergenceWarned) return;
  pushConvergenceWarned = true;
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(
      `[gitcade] resolvePush did not converge within ${PUSH_ITERATIONS} relaxation iterations — a long ` +
        `or deeply-overlapping crate chain under-separated this tick (typically sub-pixel). Reduce ` +
        `simultaneous crate overlap or shorten the chain. (Shown once per process.)`,
    );
  }
}

/** The collider AABB of `e` (sprite box minus its inset). */
function colliderBox(e: Entity): { x: number; y: number; w: number; h: number } {
  const c = e.body.collider!;
  return { x: e.x + c.inset.x, y: e.y + c.inset.y, w: e.w - 2 * c.inset.x, h: e.h - 2 * c.inset.y };
}

/** Overlap depth of two 1-D spans `[aMin,aMin+aLen]` / `[bMin,bMin+bLen]` (>0 ⇒ overlapping). */
function overlapAmt(aMin: number, aLen: number, bMin: number, bLen: number): number {
  return Math.min(aMin + aLen, bMin + bLen) - Math.max(aMin, bMin);
}

/**
 * The SWEPT pusher→crate shove (phase 1 of {@link World.resolvePush}): how far, and which way,
 * a pusher must drive a `pushable` crate so the pusher ends FLUSH behind it — measured from the pusher's
 * leading edge's full sweep this tick, NOT the settled-frame AABB overlap. This is what makes push
 * non-tunnelling at speed: the swept penetration `pusherLeadingEdge − crateNearFace` stays correct (and
 * positive) even when the pusher's trailing edge ends PAST the crate (a static overlap test reads 0 and
 * a non-swept shove does nothing) or when a deep overshoot makes the settled overlap UNDER-read the real
 * penetration (a non-swept shove moves the crate by only that small overlap, and phase 3 then yanks the
 * pusher backward).
 *
 * Resolves on COLLIDER boxes (insets honored, like the rest of the phase). Returns `null` when this isn't
 * a side push:
 *  - the two aren't at the same height — no vertical overlap, or only a shallow top/bottom (stand-on)
 *    contact (`oy*2 < minH`), which the push pass leaves alone (a pushable isn't solid-to-dynamics here);
 *  - the pusher hasn't reached the crate (`dist <= 0`).
 * Direction is taken from TICK-START centers (`body.prevX`), overshoot-safe: a fast pusher can end past
 * the crate's center, where a current-position test would flip the sign and shove the crate backward.
 */
function sweptShove(pusher: Entity, crate: Entity): { dir: 1 | -1; dist: number } | null {
  const P = colliderBox(pusher);
  const C = colliderBox(crate);
  const oy = overlapAmt(P.y, P.h, C.y, C.h);
  if (oy <= 0 || oy * 2 < Math.min(P.h, C.h)) return null; // not a same-height side contact
  const dir: 1 | -1 = pusher.body.prevX + pusher.w / 2 <= crate.body.prevX + crate.w / 2 ? 1 : -1;
  // Swept penetration: how far the pusher's LEADING edge is past the crate's NEAR face NOW. >0 ⇒ the
  // pusher reached/overran the crate this tick; the crate moves that far so the pusher ends flush behind it.
  const dist = dir === 1 ? P.x + P.w - C.x : C.x + C.w - P.x;
  return dist > 0 ? { dir, dist } : null;
}

/**
 * The largest prefix of a `dir` horizontal shift of `dist` px that keeps `box`'s LEADING face at/before
 * the nearest solid in its path — i.e. how far a body can actually be driven before a wall stops it. The
 * ONE velocity-independent "clamp a horizontal displacement to the solid world" rule, shared by all three
 * places the phase moves a body sideways positionally: the swept crate PUSH, and the carrier-driven
 * CARRY and RIDE. It is load-bearing because {@link resolveSolids} is
 * MOTION-derived — it only ejects a body on an axis it has VELOCITY into a solid — so a passively
 * carried/ridden/shoved body (its own `vx` zero) would otherwise be driven straight THROUGH a wall and
 * never corrected (the velocity push-out no-ops on it). Scans solid tiles in the box's Y-span + swept
 * X-range and solid entities overlapping its Y-span; one-way solids never block sideways; `exclude` skips
 * the body's own support (you never collide horizontally with the carrier you stand on). A pusher must
 * also not drive a crate THROUGH a thin solid (one narrower than the crate), where the positional eject's
 * min-translation would resolve it the wrong way — this clamp keeps it flush against the wall instead.
 */
function clampShoveBySolids(box: { x: number; y: number; w: number; h: number }, dir: 1 | -1, dist: number, tilemap: Tilemap | undefined, solids: Entity[], exclude?: Entity): number {
  const lead = dir === 1 ? box.x + box.w : box.x; // the body's leading face now
  const loX = Math.min(lead, lead + dir * dist) - BROAD_PAD;
  const hiX = Math.max(lead, lead + dir * dist) + BROAD_PAD;
  let limit = dist;
  const block = (sLeft: number, sRight: number): void => {
    // A solid clamps the shove only if its NEAR face lies ahead of the leading face in `dir`.
    if (dir === 1) {
      if (sLeft >= lead - 0.001) limit = Math.min(limit, Math.max(0, sLeft - lead));
    } else if (sRight <= lead + 0.001) {
      limit = Math.min(limit, Math.max(0, lead - sRight));
    }
  };
  if (tilemap) {
    const rects: SolidRect[] = [];
    const throwaway: SlopeCell[] = [];
    gatherTiles(tilemap, loX, hiX, box.y - BROAD_PAD, box.y + box.h + BROAD_PAD, false, rects, throwaway);
    for (const r of rects) {
      if (r.oneWay) continue; // a pass-through ledge never blocks a crate from the side
      if (r.y < box.y + box.h && r.y + r.h > box.y) block(r.x, r.x + r.w);
    }
  }
  for (const s of solids) {
    if (s === exclude) continue; // never clamp a body against the very support it rides
    if (s.body.collider!.oneWay) continue;
    const sb = colliderBox(s);
    if (sb.y < box.y + box.h && sb.y + sb.h > box.y && sb.x < hiX && sb.x + sb.w > loX) block(sb.x, sb.x + sb.w);
  }
  return limit;
}

/** Tile property flagging a fully-solid cell — the conventional name the phase reads (frozen tile-prop convention). */
const SOLID_TILE_PROP = "solid";
/** Tile property flagging a one-way (top-face-only) platform cell. */
const ONE_WAY_TILE_PROP = "oneWay";
/** Tile properties (px up from the cell bottom) marking a floor-SLOPE cell at its left/right edge. */
const SLOPE_L_PROP = "slopeL";
const SLOPE_R_PROP = "slopeR";

/**
 * Gather the tile cells overlapping `[loX,hiX]×[loY,hiY]` into `rects` (SOLID/one-way push-out boxes)
 * and `slopeCells` (floor-slope surfaces) — the static-terrain broadphase the resolution phase feeds
 * to `resolveSolids`/`resolveSlopes` (performing the tile cell scan directly). A cell is a
 * SLOPE via the `slopeL`/`slopeR` props (NOT a solid rect — the slope pass owns it), else solid via
 * `solid`, else one-way via `oneWay` (top-face-only, dropped while `dropping`).
 *
 * The cell range is padded ±1 CELL (not just the swept box's px pad): a body walking DOWNHILL floats
 * up to its downhill-stick band above the next ramp cell, so that cell sits just outside the px-padded
 * box and must still be gathered. Harmless to the candidate-keyed determinism story — tiles are
 * uniform `tileSize`, so widening the tile set never changes `resolveSolids`'s min-dim sub-step count.
 */
function gatherTiles(
  t: Tilemap,
  loX: number,
  hiX: number,
  loY: number,
  hiY: number,
  dropping: boolean,
  rects: SolidRect[],
  slopeCells: SlopeCell[],
): void {
  const ts = t.tileSize;
  const c0 = Math.max(0, Math.floor(loX / ts) - 1);
  const c1 = Math.min(t.cols - 1, Math.floor(hiX / ts) + 1);
  const r0 = Math.max(0, Math.floor(loY / ts) - 1);
  const r1 = Math.min(t.rows - 1, Math.floor(hiY / ts) + 1);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const idx = t.tiles[r * t.cols + c] ?? -1;
      if (idx < 0) continue;
      const props = t.properties?.[String(idx)];
      if (!props) continue;
      const hasL = typeof props[SLOPE_L_PROP] === "number";
      const hasR = typeof props[SLOPE_R_PROP] === "number";
      if (hasL || hasR) {
        // A floor slope: surface heights up from the cell bottom at its left/right edge (an absent
        // edge defaults to 0 = cell bottom, so a single set edge is a valid wedge). Not a solid box.
        slopeCells.push({
          x: c * ts,
          y: r * ts,
          w: ts,
          h: ts,
          slopeL: hasL ? (props[SLOPE_L_PROP] as number) : 0,
          slopeR: hasR ? (props[SLOPE_R_PROP] as number) : 0,
        });
        continue;
      }
      if (props[SOLID_TILE_PROP] === true) rects.push({ x: c * ts, y: r * ts, w: ts, h: ts });
      else if (!dropping && props[ONE_WAY_TILE_PROP] === true) rects.push({ x: c * ts, y: r * ts, w: ts, h: ts, oneWay: true });
    }
  }
}

/**
 * POSITIONALLY eject pushable crate `C` from any solid (tile or solid entity) it overlaps, along the
 * minimum-translation axis — the velocity-independent push-out the PUSH pass needs (a crate shoved
 * into a wall has no velocity of its own, so the swept `resolveSolids` won't move it). Mutates `C.x`/
 * `C.y`; returns whether it moved. One-way solids are skipped (a crate isn't blocked by a pass-through
 * ledge from the side). Slope cells are ignored here.
 */
function ejectFromSolids(C: Entity, tilemap: Tilemap | undefined, solids: Entity[]): boolean {
  const box = colliderBox(C);
  const rects: SolidRect[] = [];
  const throwaway: SlopeCell[] = [];
  if (tilemap) {
    gatherTiles(tilemap, box.x - BROAD_PAD, box.x + box.w + BROAD_PAD, box.y - BROAD_PAD, box.y + box.h + BROAD_PAD, false, rects, throwaway);
  }
  for (const s of solids) {
    const sb = colliderBox(s);
    if (box.x < sb.x + sb.w && box.x + box.w > sb.x && box.y < sb.y + sb.h && box.y + box.h > sb.y) {
      rects.push(sb);
    }
  }
  let moved = false;
  for (const r of rects) {
    if (r.oneWay) continue; // a pass-through ledge never blocks a crate from the side
    const ox = overlapAmt(box.x, box.w, r.x, r.w);
    const oy = overlapAmt(box.y, box.h, r.y, r.h);
    if (ox <= 0 || oy <= 0) continue;
    if (ox <= oy) {
      const dir = box.x + box.w / 2 < r.x + r.w / 2 ? -1 : 1;
      C.x += dir * ox;
      box.x += dir * ox;
    } else {
      const dir = box.y + box.h / 2 < r.y + r.h / 2 ? -1 : 1;
      C.y += dir * oy;
      box.y += dir * oy;
    }
    moved = true;
  }
  return moved;
}
