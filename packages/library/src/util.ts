import type { Entity, World, ResolvedParams } from "@gitcade/sdk";
import { hypot } from "@gitcade/sdk";

/**
 * Shared helpers for library behaviors/systems. These are internal — they are not
 * part of any frozen contract and never reach into the SDK schema. They exist so
 * the parts stay small, consistent, and free of copy-pasted vector/clone code.
 */

/** A 2D vector / point as authored in params (structural `x`/`y` literals allowed). */
export interface Vec2 {
  x: number;
  y: number;
}

/** Read a `{ x, y }` param with per-axis fallbacks. */
export function vec2(params: ResolvedParams, key: string, fallback: Vec2 = { x: 0, y: 0 }): Vec2 {
  const v = params[key] as Partial<Vec2> | undefined;
  if (v && typeof v === "object") {
    return { x: typeof v.x === "number" ? v.x : fallback.x, y: typeof v.y === "number" ? v.y : fallback.y };
  }
  return { ...fallback };
}

/** Narrow an unknown (e.g. a live `world.state` value) to a `{ x, y }`, or `null`. */
export function asVec2(v: unknown): Vec2 | null {
  return v !== null && typeof v === "object" && typeof (v as Vec2).x === "number" && typeof (v as Vec2).y === "number"
    ? { x: (v as Vec2).x, y: (v as Vec2).y }
    : null;
}

/** Read an array-of-points param (`[{x,y}, ...]`), filtering malformed entries. */
export function points(params: ResolvedParams, key: string): Vec2[] {
  const v = params[key];
  if (!Array.isArray(v)) return [];
  return v
    .filter((p): p is Vec2 => !!p && typeof p === "object" && typeof (p as Vec2).x === "number" && typeof (p as Vec2).y === "number")
    .map((p) => ({ x: p.x, y: p.y }));
}

/** Center-to-center vector from `a` to `b`. */
export function toward(a: Entity, b: Entity): Vec2 {
  return { x: b.cx - a.cx, y: b.cy - a.cy };
}

/** Euclidean length of a vector — canonical (cross-engine-deterministic) hypot. */
export function length(v: Vec2): number {
  return hypot(v.x, v.y);
}

/** Unit vector (returns `{0,0}` for a zero vector). */
export function normalize(v: Vec2): Vec2 {
  const len = length(v);
  return len === 0 ? { x: 0, y: 0 } : { x: v.x / len, y: v.y / len };
}

/**
 * Drive an entity toward a desired velocity, snapping instantly when no
 * acceleration is given, or easing toward it at `accel` px/sec² when one is.
 * Movement parts SET velocity and rely on the SDK `velocity` behavior (ordered
 * AFTER them) to integrate position — the same composition Paddlok uses.
 */
export function applyVelocity(entity: Entity, desiredVx: number, desiredVy: number, accel: number, dt: number): void {
  if (accel <= 0) {
    entity.vx = desiredVx;
    entity.vy = desiredVy;
    return;
  }
  const step = accel * dt;
  entity.vx += clampMag(desiredVx - entity.vx, step);
  entity.vy += clampMag(desiredVy - entity.vy, step);
}

function clampMag(delta: number, max: number): number {
  if (delta > max) return max;
  if (delta < -max) return -max;
  return delta;
}

/** Resolve a `lockAxis` param to a constrained-movement mode. */
export function lockAxis(value: unknown): "x" | "y" | "none" {
  return value === "x" || value === "y" ? value : "none";
}

/**
 * Spawn a fresh entity from a prototype entity-definition embedded in a part's
 * params. The prototype's `$cfg` references were already resolved when the
 * owning scene loaded, so this deep-clones the resolved def, assigns a unique id,
 * and optionally overrides its spawn position. Used by `shoot`, `melee-swing`,
 * `ai-aim-and-fire`, `wave-spawner`, and `lives-respawn`.
 */
export function spawnFrom(
  world: World,
  prototype: unknown,
  opts: { idPrefix?: string; position?: Vec2; state?: Record<string, unknown> } = {},
): Entity | null {
  if (!prototype || typeof prototype !== "object") return null;
  const proto = prototype as Record<string, unknown>;
  const base = (proto.id as string) || opts.idPrefix || "spawn";
  // Hand the PROTOTYPE itself to `world.spawn` with the per-spawn differences as overrides,
  // rather than deep-cloning it here and mutating the copy. Same entity either way, but the
  // prototype object is now stable across spawns, so the schema parse is done once for it
  // instead of on every bullet/particle/creep. This function never mutates `prototype`, which
  // is precisely the contract the two-argument `spawn` requires.
  //
  // `world.spawn` still parses through EntityDefSchema, applying the SAME defaults as scene
  // load — a partial prototype (missing size/layer/behaviors/…) is completed there.
  return world.spawn(proto as never, {
    id: `${opts.idPrefix ?? base}#${nextSpawnSeq(world)}`,
    position: opts.position,
    state: opts.state,
  });
}

/** Per-world monotonically increasing spawn counter (kept off the public state bag). */
function nextSpawnSeq(world: World): number {
  const key = "__spawnSeq";
  const n = ((world.state[key] as number) ?? 0) + 1;
  world.state[key] = n;
  return n;
}

/** Snap a world point to the CENTER of the grid cell that contains it. */
export function snapToGrid(x: number, y: number, tileSize: number): Vec2 {
  const col = Math.floor(x / tileSize);
  const row = Math.floor(y / tileSize);
  return { x: col * tileSize + tileSize / 2, y: row * tileSize + tileSize / 2 };
}

/** Rectangle in world space (placement bounds). */
export interface CellBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RandomFreeCellOpts {
  /** Grid cell size in px. */
  tileSize: number;
  /** Tag whose live entities mark a cell occupied (by their CENTER). */
  occupiedTag: string;
  /** Placement region (defaults to the whole world). */
  bounds?: CellBounds;
  /** Optional tilemap gate — only cells whose tile is buildable/walkable qualify. */
  require?: "walkable" | "buildable";
  /**
   * Extra tags whose live entities ALSO mark their cell occupied, beyond
   * `occupiedTag`. Lets a caller exclude a "soon-to-be-occupied" cell by tagging a
   * marker entity there — e.g. Snake placing an invisible marker at the head's
   * imminent next cell so a coin never spawns on it (prevents an instant re-eat).
   */
  excludeTags?: string[];
  /** Extra explicit world points to exclude (each maps to its grid cell). */
  excludeCells?: Vec2[];
}

/**
 * A uniformly-random FREE grid cell center within `bounds` (default: the whole
 * world), excluding every cell already occupied by a live `occupiedTag` entity and
 * — when `require` is set and the scene has a tilemap — every cell failing the
 * tilemap gate. Uses `world.rng` for deterministic replay, never `Math.random`.
 * Returns the cell's center point, or `null` if no cell is free.
 *
 * This is the one-line replacement for the ~60 lines of occupancy-set + retry +
 * fallback that games hand-rolled (e.g. Snake food); "first food on the wall" and
 * stacked spawns are impossible by construction (out-of-bounds and occupied cells
 * are excluded up front).
 */
export function randomFreeCell(world: World, opts: RandomFreeCellOpts): Vec2 | null {
  const ts = opts.tileSize;
  const b = opts.bounds ?? { x: 0, y: 0, w: world.bounds.width, h: world.bounds.height };
  const cols = Math.floor(b.w / ts);
  const rows = Math.floor(b.h / ts);
  if (cols <= 0 || rows <= 0) return null;

  // Mark cells occupied by any live entity carrying occupiedTag (or one of the
  // optional excludeTags), keyed on the entity's center cell. Plus any explicit
  // excludeCells the caller passed.
  const occupied = new Set<number>();
  const markCell = (cx: number, cy: number): void => {
    const col = Math.floor((cx - b.x) / ts);
    const row = Math.floor((cy - b.y) / ts);
    if (col >= 0 && row >= 0 && col < cols && row < rows) occupied.add(row * cols + col);
  };
  const tags = opts.excludeTags && opts.excludeTags.length ? [opts.occupiedTag, ...opts.excludeTags] : [opts.occupiedTag];
  for (const tag of tags) {
    if (!tag) continue;
    for (const e of world.query(tag)) markCell(e.cx, e.cy);
  }
  if (opts.excludeCells) for (const c of opts.excludeCells) markCell(c.x, c.y);

  // Collect free + gate-passing cells, then pick one uniformly with world.rng.
  const free: number[] = [];
  for (let i = 0; i < cols * rows; i++) {
    if (occupied.has(i)) continue;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = b.x + col * ts + ts / 2;
    const cy = b.y + row * ts + ts / 2;
    if (opts.require && !passesRequire(world, cx, cy, opts.require)) continue;
    free.push(i);
  }
  if (free.length === 0) return null;

  const pick = free[Math.floor(world.rng() * free.length)] ?? free[0];
  const col = pick % cols;
  const row = Math.floor(pick / cols);
  return { x: b.x + col * ts + ts / 2, y: b.y + row * ts + ts / 2 };
}

/** Tilemap gate for {@link randomFreeCell}; permissive when the scene has no tilemap. */
function passesRequire(world: World, cx: number, cy: number, require: "walkable" | "buildable"): boolean {
  if (!world.tilemap) return true;
  if (require === "buildable") return world.isBuildable(cx, cy);
  // walkable: empty/out-of-bounds fails; a decorated tile defaults permissive.
  const idx = world.tileAt(cx, cy);
  if (idx < 0) return false;
  return world.tilemap.properties?.[String(idx)]?.walkable ?? true;
}

/** Compact-notation suffixes (short scale): 1e3, 1e6, 1e9, 1e12, ... */
const COMPACT_SUFFIXES = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "Dc"];

/**
 * Format a number in compact HUD notation: `1234 → "1.23K"`, `4.5e6 → "4.5M"`,
 * `7.89e9 → "7.89B"`. Values below 1000 render as a plain integer; values past the
 * suffix table fall back to exponential. The idle/incremental affordance every
 * big-number game needs — the SDK renderer's text `bind` draws `String(value)` raw
 * (so an uncapped balance becomes a digit wall that overruns the HUD) and the frozen
 * text-sprite contract has no formatting hook. Host code computes a `*Display` string
 * with this and binds the text sprite to it. Pure + deterministic.
 */
export function formatCompact(n: number, decimals = 2): string {
  if (!Number.isFinite(n)) return String(n);
  const sign = n < 0 ? "-" : "";
  let v = Math.abs(n);
  if (v < 1000) return sign + String(Math.floor(v));
  let tier = 0;
  while (v >= 1000 && tier < COMPACT_SUFFIXES.length - 1) {
    v /= 1000;
    tier++;
  }
  if (v >= 1000) return sign + v.toExponential(decimals); // beyond the suffix table
  let mantissa = v.toFixed(decimals);
  // toFixed ROUNDS, which can push the mantissa back to 1000 (999995 → "1000.00K"): bump the tier
  // so it renders as the next suffix ("1M"), falling back to exponential past the table.
  if (Number(mantissa) >= 1000) {
    if (tier >= COMPACT_SUFFIXES.length - 1) return sign + v.toExponential(decimals);
    tier++;
    mantissa = (Number(mantissa) / 1000).toFixed(decimals);
  }
  // Trim a trailing FRACTIONAL zero run: 1.20K → 1.2K, 5.00M → 5M. The dot must anchor the match —
  // an optional dot (`\.?0+$`) also strips INTEGER zeros ("120" → "12") when decimals = 0.
  mantissa = mantissa.replace(/\.(\d*?)0+$/, ".$1").replace(/\.$/, "");
  return sign + mantissa + COMPACT_SUFFIXES[tier];
}

/**
 * Capped offline accrual for incremental/idle games: the integer amount earned at
 * `rate` per second over the wall-clock gap `nowMs - lastSeenMs`, clamped to at most
 * `capSeconds` of accrual (so closing the tab for a week doesn't pay out a week).
 * Returns a FLOORED integer; a non-positive or backwards gap yields 0; `capSeconds <= 0`
 * means uncapped. `Date.now()` is the caller's to pass — it must stay OUT of the
 * deterministic sim, which is exactly why this is a host-glue util and not a system.
 * Pairs with `world.whenRestored`: await the restore, read the saved `lastSeen`, credit
 * `cappedOfflineGain(...)`, then heartbeat `lastSeen = Date.now()`.
 */
export function cappedOfflineGain(rate: number, lastSeenMs: number, nowMs: number, capSeconds: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const elapsedSec = (nowMs - lastSeenMs) / 1000;
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return 0;
  const capped = capSeconds > 0 ? Math.min(elapsedSec, capSeconds) : elapsedSec;
  return Math.floor(rate * capped);
}

/** A string-array param, or `fallback` when unset/empty — the shared key-binding default reader. */
export function orDefault(value: string[], fallback: string[]): string[] {
  return value.length ? value : fallback;
}

/** Read/create a namespaced scratch object on `world.state` for stateful systems. */
export function systemState<T extends Record<string, unknown>>(world: World, key: string, init: T): T {
  const existing = world.state[key];
  if (existing && typeof existing === "object") return existing as T;
  const fresh = { ...init };
  world.state[key] = fresh;
  return fresh;
}
