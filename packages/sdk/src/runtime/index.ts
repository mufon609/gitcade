/**
 * The GitCade runtime: the entity-component game loop and its built-in primitives.
 * Behaviors and systems implement the FROZEN {@link BehaviorFn}/{@link SystemFn}
 * contracts; the {@link Game} host runs them both in-browser (rAF) and headless
 * (`stepFrames`).
 */
export { Game, DEFAULT_FIXED_DT, type GameOptions } from "./game.js";
export { World, type WorldOptions, type Camera } from "./world.js";
// The engine-independent transcendental seam exposed as `world.math` (additive). Behaviors and
// systems reach it via the World; the named exports let tests + the runtime internals use it
// directly, and `CanonicalMath` is the shared frozen singleton every World references.
export {
  CanonicalMath,
  type MathOps,
  sin,
  cos,
  tan,
  atan,
  atan2,
  asin,
  acos,
  exp,
  log,
  pow,
  powInt,
  hypot,
} from "./fdmath.js";
export { Entity, type BehaviorInstance, type AnimationState, type BodyComponent } from "./entity.js";
export { Registry, type BehaviorRegistration, type SystemRegistration } from "./registry.js";
export { EventBus, type GameEvent } from "./eventbus.js";
// Typed event channels: an additive, opt-in facade over the string-keyed EventBus (the namespace
// stays open; a raw `world.events.emit(name)` still works). `defineChannel` binds a name to a payload
// type; the engine channels (GAME_OVER, …) are the canonical declarations the SDK runtime emits.
export {
  defineChannel,
  type Channel,
  GAME_OVER,
  PAUSE_CHANGED,
  SCENE_CHANGED,
  LEVELS_COMPLETE,
  PERSIST_RESTORED,
  SCORE,
  ENGINE_CHANNEL_NAMES,
  type GameOverPayload,
  type PauseChangedPayload,
  type SceneChangedPayload,
  type LevelsCompletePayload,
  type PersistRestoredPayload,
  type ScorePayload,
} from "./channels.js";
export { Input, type Pointer, type Tap, type ActionBinding } from "./input.js";
export { AudioPlayer, supportsMusic, type MusicChannel } from "./audio.js";
export { Renderer, type OverlayOptions } from "./renderer.js";
export { buildEntity } from "./entity-factory.js";
export { resolveParams, num, str, bool, strArray, cooldown } from "./params.js";
export {
  aabbOverlap,
  entitiesOverlap,
  overlapAxis,
  resolveSolids,
  resolveSlopes,
  applyContacts,
  type AABB,
  type SolidRect,
  type MovingBody,
  type SolidContacts,
  type SlopeCell,
  type SlopeContact,
} from "./collision.js";
export { advanceAnim } from "./anim.js";
export { createDefaultRegistry } from "./defaults.js";
export type { BehaviorFn, SystemFn, ResolvedParams, ParamSpec } from "./types.js";

// Determinism conformance: the seedable RNG, a byte-stable state snapshot, and the
// twice-run check that proves a game reproduces under a fixed seed + input (additive).
export {
  seededRng,
  snapshotWorld,
  runDeterminismCheck,
  assertDeterministic,
  scriptedConformanceInput,
  type DeterminismOptions,
  type DeterminismReport,
} from "./determinism.js";

// Run recorder + replay driver (additive, browser-safe). A Game built with `{ seed, record: true }`
// captures its per-tick input — delta-encoded held keys + tap edges — read via `getRecording()` /
// re-armed via `resetRecording()`; `createReplay` re-drives a fresh seeded Game through a recording
// byte-for-byte. The substrate for ghost replays / verifiable speedruns. `applyRecordingEntry` is the
// shared isolation-boot restore (carried `world.state` + RNG phase) createReplay uses internally and the
// library's live `restoreRecordingEntry` wraps — one source of truth on the determinism line.
export {
  createReplay,
  applyRecordingEntry,
  type RecordedFrame,
  type RunRecording,
  type ReplayController,
  type ReplayOptions,
} from "./replay.js";

// HOT RELOAD by deterministic RE-SIMULATION (additive, browser-safe). Rather than patching a live
// world — unsound, because the live state is whatever arbitrary code left behind — a reload rebuilds
// the game from the new data at the same seed and replays the session's recorded input into it, so
// it lands on the same frame. The result is the session you WOULD have had if the new data had been
// there all along. Only this engine's purity (`run = f(seed, entry state, input)`) makes it sound.
export {
  resimulate,
  attachHotReload,
  type ResimulateReport,
  type ResimulateOptions,
  type HotReloadOptions,
  type HotReloadHandle,
} from "./hot-reload.js";

export {
  BUILTIN_BEHAVIOR_TYPES,
  registerBuiltinBehaviors,
  velocity,
  keyboardAxis,
  clampToWorld,
  bounceWorldEdges,
  reflectOnHit,
  followEntityAxis,
  scoreZone,
  spriteAnimate,
} from "./behaviors/index.js";
export {
  BUILTIN_SYSTEM_TYPES,
  registerBuiltinSystems,
  aabbCollision,
  winCondition,
} from "./systems/index.js";
