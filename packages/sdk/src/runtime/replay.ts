import type { Game } from "./game.js";
import type { Input } from "./input.js";

/**
 * Run recorder + replay driver — the substrate for ghost replays, seeded-challenge proofs, and
 * verifiable speedruns. It rests on the engine's one load-bearing property (see
 * {@link runDeterminismCheck}): a fixed-timestep run is a pure function of its seed, its per-frame
 * input, and its STARTING world state. So a run is fully captured by `(seed, fixedDt, the per-tick
 * input stream)` plus — for a level entered MID-CAMPAIGN, not from a fresh boot — the carried
 * `world.state` it started from ({@link RunRecording.entryState}) AND the seeded-RNG PHASE it started at
 * ({@link RunRecording.entryRngCalls}, the stream position the prior levels left it at). Re-driving a
 * FRESH `seededRng(seed)` Game, with that entry state restored and the RNG fast-forwarded to that phase,
 * through that same input reproduces the original world state BYTE-FOR-BYTE at every tick. Those two are
 * what let a level be replayed IN ISOLATION (booted directly at its own scene) rather than only by
 * re-playing every level before it.
 *
 * Two halves, both browser-safe (no `node:` built-ins, exactly like {@link snapshotWorld}):
 *  - {@link RunRecorder} — sampled once per tick at the TOP of {@link Game.update} (guarded so a
 *    non-recording game is byte-identical). It READS input only — never mutates the world — so
 *    turning recording on cannot perturb the simulation. The {@link Game} owns one when built with
 *    `{ seed, record: true }`, surfaced via `getRecording()` / `resetRecording()`.
 *  - {@link createReplay} — drives a consumer-built seeded Game through a {@link RunRecording}, one
 *    tick per {@link ReplayController.step}, re-feeding the recorded input via
 *    {@link Input.setKey}/{@link Input.tap} BEFORE each `update`.
 *
 * SCOPE (v1): keyboard held-state + pointer tap EDGES — the press edge AND the release edge, each
 * on its own tick (a real click's release lands ticks after its press, and sim code reads both:
 * `justPressed` and `justReleased`/`taps`). Full held-pointer / drag reproduction (pointer-follow,
 * build-drag, hold-zone actions) is intentionally OUT OF SCOPE — a platformer is keyboard + tap
 * edges, fully covered. See the note on {@link RunRecorder.capture}.
 */

import { SDK_VERSION } from "../version.js";

/** Recording-format schema version. Replay rejects a mismatch loudly rather than mis-replaying. */
const SCHEMA_VERSION = 1 as const;

/**
 * One recorded tick of input, DELTA-encoded and SPARSE — an entry exists only on ticks that carry
 * a change (held-key set differs from the prior recorded frame) or a tap edge, plus frame 0 always.
 * `f` is the tick index BECAUSE the array is sparse (a dense array would key on the index).
 */
export interface RecordedFrame {
  /** 0-based tick index within the recording (the recorder's own monotonic counter). */
  f: number;
  /** Held `KeyboardEvent.code` values (sorted), present ONLY when changed from the prior recorded frame. */
  keys?: string[];
  /** Pointer tap-down (PRESS) edges (world coords) on this tick. Present only on ticks with a press. */
  taps?: { x: number; y: number }[];
  /**
   * Pointer tap-up (RELEASE) edges (world coords) on this tick (additive optional). A real click's
   * release lands ticks AFTER its press, and release edges are sim-visible input in their own right
   * (`justReleased`/`taps` — what `tap-emit` fires on), so a faithful replay must re-inject them on
   * their own tick. Present only on ticks with a release, and only in a {@link RunRecording.splitEdges}
   * recording; absent in an older recording, whose `taps` then replay as press+release on one tick.
   */
  rels?: { x: number; y: number }[];
}

/**
 * A complete captured run: everything a fresh Game needs to reproduce it. Plain JSON (no class
 * instances, no `node:crypto`), so a game persists it through the storage bridge and reloads it
 * verbatim — `JSON.parse(JSON.stringify(rec))` replays identically.
 */
export interface RunRecording {
  /** Format version; {@link createReplay} throws on a mismatch. */
  schemaVersion: 1;
  /** Provenance: the SDK version that produced the run (advisory). */
  sdkVersion?: string;
  /** Entry scene the run started in — the consumer boots the replay Game with this. */
  sceneId: string;
  /** Seed the run used; replay rebuilds `seededRng(seed)` from it. */
  seed: number;
  /** Fixed timestep (s) the run advanced at; replay drives `update(fixedDt)`. */
  fixedDt: number;
  /** Total ticks recorded — {@link ReplayController.total}. */
  frameCount: number;
  /** Sparse, delta-encoded per-tick input. Frame 0 is always present (the initial held set, possibly `[]`). */
  frames: RecordedFrame[];
  /**
   * OPTIONAL entry state: a snapshot of `world.state` at the recording's FIRST captured tick (pre-tick,
   * before any system/behavior runs) — the carried slice a level was ENTERED with: the leaving level's
   * `flow.persist` hand-off (carriedHp / motes / lives / …) plus the `level` index `loadScene` stamped.
   * It makes a level SELF-CONTAINED: boot a fresh Game directly at {@link sceneId} (createGame's
   * `entrySceneId`) and {@link createReplay} restores this onto `world.state` BEFORE tick 0, so the run
   * reproduces byte-for-byte without re-playing the levels before it. Plain JSON (every value already
   * round-trips the storage bridge). BACKWARD-COMPATIBLE and NON-versioned: a recording without it
   * (older, or a from-scratch entry-level run that carried nothing) replays exactly as before —
   * {@link createReplay} simply skips the restore, and an old reader ignores the unknown key — so the
   * `schemaVersion` is unchanged.
   */
  entryState?: Record<string, unknown>;
  /**
   * OPTIONAL entry RNG phase: the seeded stream's POSITION (`world.rngCalls`) at the recording's FIRST
   * captured tick — how many times the RNG had been drawn before this segment began. A level entered
   * mid-campaign starts at a NON-ZERO phase (prior levels consumed entropy), and the RNG is ONE
   * continuous stream across scenes, so an isolation boot (a fresh seeded Game whose RNG is at position
   * 0) must fast-forward to this phase before tick 0 or it draws different values and diverges. {@link
   * createReplay} restores it via {@link World.advanceRngTo}; together with {@link entryState} it makes a
   * level fully self-contained. BACKWARD-COMPATIBLE and NON-versioned: a recording without it (older, or
   * a from-scratch entry-level run whose phase is 0) skips the fast-forward and replays exactly as
   * before, so `schemaVersion` is unchanged. (`advanceRngTo` no-ops when a replay already reached the
   * phase by re-playing the prior levels, so a campaign-path replay is never double-advanced.)
   */
  entryRngCalls?: number;
  /**
   * OPTIONAL integrity check: {@link snapshotWorld} of the world after the last tick (a STRING, not
   * a hash — browser-safe). The recorder does not stamp it (it samples at tick TOP, pre-tick); a
   * consumer sets it post-run and a replay confirms its final snapshot matches.
   */
  finalSnapshot?: string;
  /**
   * OPTIONAL edge-encoding marker: when true, `frames[].taps` are PRESS edges only and
   * `frames[].rels` carry the RELEASE edges, each replayed on its own tick — the faithful encoding
   * of a real click whose release lands after its press. The recorder always stamps it; a recording
   * WITHOUT it (older) replays each tap as the legacy one-tick press+release pair, exactly as
   * before. BACKWARD-COMPATIBLE and NON-versioned like `entryState`: an old reader ignores the
   * unknown keys and degrades to the legacy pairing (never worse than what it recorded itself), so
   * `schemaVersion` is unchanged.
   */
  splitEdges?: true;
}

/**
 * Drives a {@link Game} through a {@link RunRecording}. The consumer owns the render/skip loop:
 * call {@link step} once per tick (re-applies that tick's input, then advances one fixed update),
 * and in the browser `game.render(alpha)` after each step on its own rAF; a headless test just
 * loops `while (!done) step()`.
 */
export interface ReplayController {
  /** The Game being driven (built by the consumer; see {@link createReplay}). */
  readonly game: Game;
  /** Apply this tick's recorded input (delta-applied held keys + injected taps), then `game.update(fixedDt)`. */
  step(): void;
  /** Ticks stepped so far. */
  readonly frame: number;
  /** Total ticks in the recording (`recording.frameCount`). */
  readonly total: number;
  /** True once every tick has been stepped (`frame >= total`). */
  readonly done: boolean;
  /** Playback fraction in `[0, 1]` (`frame / total`; `1` for an empty recording). */
  readonly progress: number;
}

/** Sorted-string-array equality — the held-key-set delta test. */
function sameKeys(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Deep-copy a `world.state` slice to plain JSON — the recording must be JSON (it persists through the
 * storage bridge), and the LIVE state keeps mutating after the snapshot, so a reference copy would
 * drift. A JSON round-trip is the right clone here precisely because anything a recording can carry
 * must already be JSON-serializable; a value that wouldn't survive it could never be in a recording.
 */
function cloneState(state: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
}

/**
 * Accumulates a {@link RunRecording} as a {@link Game} ticks. The Game constructs one when built
 * with `{ seed, record: true }` and calls {@link capture} at the TOP of every {@link Game.update}.
 * Internal — the public surface is `Game.getRecording()` / `Game.resetRecording()` + the recording
 * format types.
 */
export class RunRecorder {
  private frames: RecordedFrame[] = [];
  /**
   * The recorder's OWN monotonic tick counter — NOT `world.frame`, which resets to 0 on every
   * `loadScene`. A recording therefore spans scene changes with a continuous frame index (a replay
   * follows the same flow, so it re-enters scenes on the same ticks).
   */
  private tick = 0;
  /** Last EMITTED held-key set, for the delta. `null` until frame 0 forces the first emit. */
  private lastHeld: string[] | null = null;
  /** Scene active when this buffer's frame 0 was captured; `null` until then (then a fallback is used). */
  private startSceneId: string | null = null;
  /**
   * Snapshot of `world.state` at this buffer's frame 0 — the carried slice the level was entered with,
   * stamped into {@link RunRecording.entryState} so the level can be replayed in isolation. `null`
   * until frame 0 captures it (and again after {@link reset}, so a re-arm re-captures the NEW level's).
   */
  private entryState: Record<string, unknown> | null = null;
  /**
   * The seeded RNG's POSITION (`world.rngCalls`) at this buffer's frame 0 — the stream phase the level
   * was entered at, stamped into {@link RunRecording.entryRngCalls}. `null` until frame 0 captures it
   * (and again after {@link reset}). `null` (NOT 0) is the unset sentinel because 0 is a VALID phase
   * (a from-scratch entry-level run whose stream is untouched).
   */
  private entryRngCalls: number | null = null;

  constructor(
    private readonly seed: number,
    private readonly fixedDt: number,
  ) {}

  /**
   * Sample one tick of input. Called at the TOP of {@link Game.update} (before any system/behavior
   * reads input, and before {@link Input.endFrame} clears the edge buffers), so it captures the
   * input as the tick BEGINS — exactly what the tick will act on. Pure-read: it copies the held set
   * and the tap-down edges and mutates nothing, so the simulation is byte-identical whether or not
   * a recorder is attached.
   *
   * Delta-encoding: `keys` is emitted only when the held set changed since the last recorded frame
   * (always on frame 0, with the initial set — possibly `[]`); `taps` (the PRESS/`justPressed`
   * edges) and `rels` (the RELEASE/`justReleased` edges) only on ticks that carry one. The two are
   * captured SEPARATELY because a real click's release lands ticks after its press and both edges
   * are sim-visible input (`tap-emit` fires on the release) — replay re-injects each on its own
   * tick via {@link Input.tap}'s single-edge form. A scripted `input.tap(x,y)` (both edges on one
   * tick) simply records a press and a release on the same tick and replays identically.
   * Held-pointer / drag streams are out of scope.
   *
   * Frame 0 ALSO deep-copies `world.state` into {@link entryState} and stamps the RNG phase
   * (`rngCalls`) into {@link entryRngCalls} — the carried slice + seeded-stream position this level was
   * entered with — so an isolation replay can restore both before tick 0. Still pure-read: it copies the
   * state + reads a counter and mutates nothing, so the simulation is byte-identical whether or not a
   * recorder is attached.
   */
  capture(sceneId: string, input: Input, state: Record<string, unknown>, rngCalls: number): void {
    if (this.tick === 0) {
      this.startSceneId = sceneId;
      this.entryState = cloneState(state);
      this.entryRngCalls = rngCalls;
    }
    const held = input.heldKeys(); // already a sorted copy
    const presses = input.justPressed();
    const releases = input.justReleased();
    const keysChanged = this.lastHeld === null || !sameKeys(held, this.lastHeld);
    const hasTaps = presses.length > 0;
    const hasRels = releases.length > 0;
    if (keysChanged || hasTaps || hasRels) {
      const frame: RecordedFrame = { f: this.tick };
      if (keysChanged) {
        frame.keys = held;
        this.lastHeld = held;
      }
      if (hasTaps) frame.taps = presses.map((p) => ({ x: p.x, y: p.y }));
      if (hasRels) frame.rels = releases.map((p) => ({ x: p.x, y: p.y }));
      this.frames.push(frame);
    }
    this.tick += 1;
  }

  /** Clear the buffer + tick counter, staying armed — re-arms recording at a level boundary. */
  reset(): void {
    this.frames = [];
    this.tick = 0;
    this.lastHeld = null;
    this.startSceneId = null;
    this.entryState = null; // re-captured at the next frame 0 (the NEW level's entry state)
    this.entryRngCalls = null; // re-captured at the next frame 0 (the NEW level's RNG phase)
  }

  /**
   * A snapshot copy of the run captured so far. Copied deep enough (the frames array + each frame +
   * its `keys`/`taps` arrays) that the returned recording never mutates as the Game keeps ticking,
   * and a consumer can freely add `finalSnapshot` to it. `fallbackSceneId` is used only for an empty
   * buffer (no tick captured yet), where {@link startSceneId} has not been set. {@link entryState} is
   * re-cloned so the returned recording's copy never aliases the recorder's (or another caller's), and
   * is omitted entirely when nothing has been captured yet — keeping an empty/never-armed buffer's
   * recording free of the optional key.
   */
  toRecording(fallbackSceneId: string): RunRecording {
    return {
      schemaVersion: SCHEMA_VERSION,
      sdkVersion: SDK_VERSION,
      // Press and release edges are captured on their OWN ticks (see capture) — mark the encoding
      // so the replay driver injects each singly instead of the legacy one-tick press+release pair.
      splitEdges: true,
      sceneId: this.startSceneId ?? fallbackSceneId,
      seed: this.seed,
      fixedDt: this.fixedDt,
      frameCount: this.tick,
      frames: this.frames.map((fr) => ({
        f: fr.f,
        ...(fr.keys ? { keys: fr.keys.slice() } : {}),
        ...(fr.taps ? { taps: fr.taps.map((t) => ({ x: t.x, y: t.y })) } : {}),
        ...(fr.rels ? { rels: fr.rels.map((t) => ({ x: t.x, y: t.y })) } : {}),
      })),
      ...(this.entryState ? { entryState: cloneState(this.entryState) } : {}),
      ...(this.entryRngCalls !== null ? { entryRngCalls: this.entryRngCalls } : {}),
    };
  }
}

/**
 * Build a {@link ReplayController} that re-drives `game` through `recording` byte-for-byte. The
 * consumer constructs `game` from the SAME sources, seeded identically, and does NOT call
 * `game.start()` — the controller drives `update`/render:
 *
 * ```ts
 * const game = createGame(raw, { seed: rec.seed, entrySceneId: rec.sceneId, attachInput: false });
 * const replay = createReplay(game, rec);
 * // browser: step on your own rAF and render between steps for a watchable, skippable intro
 * while (!replay.done) { replay.step(); game.render(); }
 * ```
 *
 * Booting at `rec.sceneId` makes the game start in the recorded level; when the recording carries an
 * {@link RunRecording.entryState} / {@link RunRecording.entryRngCalls} (a mid-campaign level),
 * createReplay restores that carried `world.state` AND fast-forwards the seeded RNG to the recorded
 * phase BEFORE the first {@link ReplayController.step}, so a level booted IN ISOLATION resumes from the
 * same carried state AND the same RNG stream position — no need to re-play the levels before it. A
 * recording without those (older, or a from-scratch entry level) skips both and replays exactly as before.
 *
 * Validates `recording.schemaVersion` and throws on a mismatch — a recording from an incompatible
 * format must fail loudly, never silently mis-replay.
 */
export function createReplay(
  game: Game,
  recording: RunRecording,
  opts: ReplayOptions = {},
): ReplayController {
  if (recording.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `createReplay: unsupported recording schemaVersion ${recording.schemaVersion} (this SDK reads ${SCHEMA_VERSION})`,
    );
  }
  return new ReplayDriver(game, recording, opts);
}

/** Options for {@link createReplay} (additive; the defaults are the original behavior). */
export interface ReplayOptions {
  /**
   * Restore the recording's captured entry (`entryState` + `entryRngCalls`) before tick 0.
   * Default **true** — a replay reproduces a PAST run, so it must start from the state that run
   * started from.
   *
   * Set false to replay the INPUT STREAM ONLY, over whatever start state the game just booted with.
   * That is what hot reload needs (see `resimulate`): the data has changed, so the point is to get
   * the NEW data's starting state and carry across only the keystrokes. Restoring the old entry
   * there would reinstate exactly the values the edit was meant to change.
   */
  restoreEntry?: boolean;
}

/**
 * Apply a recording's captured ENTRY onto a game's world — the SINGLE source of truth for the
 * isolation-boot restore that sits ON the determinism line. {@link createReplay} calls it internally to
 * prime its REPLAY game, and the library's `restoreRecordingEntry` wraps it to prime a LIVE
 * (host-`start()`ed) game; both therefore establish byte-identical start state from the SAME code, so a
 * live re-entry of a level and the replay of that run cannot drift apart (the equivalence the
 * restore-entry conformance test guards).
 *
 * Two restores, exactly as captured at the recording's frame 0 (see {@link RunRecorder.capture}):
 *  - {@link RunRecording.entryState}: clear-then-assign `world.state` to EXACTLY the captured slice (the
 *    carriedHp / motes / lives a level was entered with) — `loadScene`'s own carry pattern, so an
 *    isolation boot at {@link RunRecording.sceneId} resumes from the carry instead of from scene
 *    defaults. The deep clone keeps the live state from aliasing the recording as either mutates.
 *  - {@link RunRecording.entryRngCalls}: fast-forward the seeded stream to the phase the run entered at
 *    (via {@link World.advanceRngTo}) — an isolation boot starts at position 0, so the prior levels'
 *    entropy is replayed as one advance; a path already at/past the phase no-ops (never double-advances).
 *
 * Additive + back-compatible: a recording WITHOUT entry data (an older one, or a from-scratch entry-level
 * run that carried nothing) restores nothing — both guards fall through — so it is a safe no-op. Call it
 * AFTER `createGame` (so `loadScene` has run) and BEFORE the first `update()` / `game.start()`.
 */
export function applyRecordingEntry(game: Game, recording: RunRecording): void {
  // Clear-then-assign makes `world.state` EXACTLY the captured slice (not a merge over the fresh boot's
  // seed); the JSON-clone keeps the live state from aliasing the recording as it mutates.
  if (recording.entryState) {
    const state = game.world.state;
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, cloneState(recording.entryState));
  }
  // Fast-forward the fresh seeded stream to the recorded entry phase (no-op once at/past it).
  if (recording.entryRngCalls !== undefined) {
    game.world.advanceRngTo(recording.entryRngCalls);
  }
}

/** The {@link ReplayController} implementation (private; consumers get the interface from {@link createReplay}). */
class ReplayDriver implements ReplayController {
  readonly game: Game;
  private readonly recording: RunRecording;
  private readonly input: Input;
  private _frame = 0;
  /** Cursor into the SPARSE `recording.frames` (ascending by `f`, the recorder's push order). */
  private cursor = 0;
  /** Keys currently held on the input — the delta base for {@link applyHeldKeys}. */
  private applied = new Set<string>();

  constructor(game: Game, recording: RunRecording, opts: ReplayOptions = {}) {
    this.game = game;
    this.recording = recording;
    this.input = game.world.input;
    // Hot reload opts out: it wants the freshly-booted data's own start state, not the recorded
    // run's. Everything else keeps the original behavior.
    if (opts.restoreEntry === false) return;
    // Restore the captured entry (carried `world.state` slice + seeded-RNG phase) onto this fresh,
    // isolation-booted game BEFORE tick 0, via the shared primitive {@link applyRecordingEntry} — the
    // SAME restore the library's live `restoreRecordingEntry` applies, so a live re-entry and this replay
    // start byte-identical. A level booted at `recording.sceneId` thus resumes from the carriedHp / motes
    // / lives + RNG phase it entered with; a recording with no entry data is a safe no-op (older, or a
    // from-scratch entry level) and replays exactly as before.
    applyRecordingEntry(game, recording);
  }

  get frame(): number {
    return this._frame;
  }
  get total(): number {
    return this.recording.frameCount;
  }
  get done(): boolean {
    return this._frame >= this.recording.frameCount;
  }
  get progress(): number {
    const t = this.recording.frameCount;
    return t > 0 ? this._frame / t : 1;
  }

  step(): void {
    if (this.done) return; // past the end — idempotent no-op tail
    const frames = this.recording.frames;
    // Apply this tick's recorded input (when this sparse tick has an entry) BEFORE advancing the
    // sim — the same input-before-update order the live loop and the conformance harness use.
    if (this.cursor < frames.length && frames[this.cursor].f === this._frame) {
      const rec = frames[this.cursor++];
      if (rec.keys) this.applyHeldKeys(rec.keys);
      // Split-edge recording: `taps` are press edges and `rels` release edges, each re-injected on
      // its own tick (a real click's release lands after its press). A legacy recording (no
      // `splitEdges`) replays each tap as the one-tick press+release pair it was recorded as.
      const pressEdge = this.recording.splitEdges ? "press" : "both";
      if (rec.taps) for (const t of rec.taps) this.input.tap(t.x, t.y, pressEdge);
      if (rec.rels) for (const t of rec.rels) this.input.tap(t.x, t.y, "release");
    }
    this.game.update(this.recording.fixedDt);
    this._frame += 1;
  }

  /**
   * Reconstruct the held-key set from a delta frame: release every key we hold that's no longer in
   * the new set, press every newly-held key. A tick with no `keys` entry simply leaves the held set
   * as-is — the runtime's held set persists across ticks ({@link Input.endFrame} clears only the
   * one-tick edge buffers), so a carried set needs no re-application.
   */
  private applyHeldKeys(next: string[]): void {
    const nextSet = new Set(next);
    for (const code of this.applied) if (!nextSet.has(code)) this.input.setKey(code, false);
    for (const code of next) if (!this.applied.has(code)) this.input.setKey(code, true);
    this.applied = nextSet;
  }
}
