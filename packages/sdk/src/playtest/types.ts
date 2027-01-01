import type { Game } from "../runtime/game.js";
import type { World } from "../runtime/world.js";
import type { RunRecording } from "../runtime/replay.js";

/**
 * How one run ended.
 *  - `win` / `lose` — the game said so (the `gameover` event, `world.state.outcome`, or the
 *    playtest file's own `outcome`).
 *  - `end` — the run is over but the game drew no win/lose line (a score-attack game reaching its
 *    "over" scene).
 *  - `timeout` — still going at the time limit.
 *  - `crash` — the game threw.
 */
export type Outcome = "win" | "lose" | "end" | "timeout" | "crash";

/**
 * What a bot sees and can do each tick. Input goes only through `hold` / `press` / `tap`, which are
 * exactly what a run recording captures, so every bot run replays byte-for-byte from its recording.
 */
export interface Player {
  readonly world: World;
  readonly game: Game;
  /** Ticks since play began (60 per second). */
  readonly frame: number;
  /** Scratch space for this run. Keep a bot's state here, not in module variables, so runs stay repeatable. */
  readonly memory: Record<string, unknown>;
  /** The bot's own random stream in `[0, 1)`. Never touches `world.rng`, so a bot cannot perturb the game. */
  random(): number;
  /** Hold exactly these keys (`KeyboardEvent.code`) until the next `hold`. `hold()` releases everything. */
  hold(...codes: string[]): void;
  /** Press a key for this tick only. */
  press(code: string): void;
  /** Click at a canvas position. */
  tap(x: number, y: number): void;
}

/** Called once per tick before the game updates. */
export type BotFn = (p: Player) => void;

export interface BotDef {
  play: BotFn;
  /**
   * What this bot should achieve; the playtest FAILS when it does not in at least `minRate` of runs.
   * `win` — wins. `survive` — is not beaten before the time limit. `lose` — is beaten.
   */
  expect?: "win" | "survive" | "lose";
  /** Share of runs that must meet `expect`. Default 0.5. */
  minRate?: number;
}

/** A game's `playtest.ts` (or `.js`) default export. Every field is optional. */
export interface PlaytestSpec {
  /** Scene to boot directly. Default: the game's own entry scene. */
  scene?: string;
  /**
   * Gets past a title screen: called once per tick until it returns true, then bots take over.
   * Default: when the entry scene waits on a tap/key part, taps the middle and presses Enter.
   */
  start?: (p: Player) => boolean;
  /**
   * Reports the run's result, or null while it is still going. Checked every tick, before the
   * built-in detection (the `gameover` event, `world.state.outcome`, reaching a game-over scene).
   */
  outcome?: (world: World) => "win" | "lose" | "end" | null | undefined;
  /** Bots that play this game. Added to the built-in `idle` and `random`. */
  bots?: Record<string, BotFn | BotDef>;
  /** Time limit per run, in game seconds. Default 120. */
  seconds?: number;
  /** Runs per bot. Default 20. */
  seeds?: number;
  /** The game is meant to go on forever (an idle game, a sandbox): skip the "never ends" check. */
  endless?: boolean;
  /** Doing nothing is a legitimate way to win: skip the "wins without playing" check. */
  idleCanWin?: boolean;
}

/** Identity helper that types a `playtest.ts` default export. */
export function definePlaytest(spec: PlaytestSpec): PlaytestSpec {
  return spec;
}

export interface RunResult {
  bot: string;
  seed: number;
  outcome: Outcome;
  /** Game seconds from the start of play to the end of the run. */
  seconds: number;
  /** Scene the run finished in. */
  scene: string;
  /** Top-level numbers, strings and booleans in `world.state` at the end of the run. */
  state: Record<string, unknown>;
  /** What went wrong, for a crash or a NaN. */
  error?: string;
  /** Most entities alive at once. */
  peakEntities: number;
}

export interface BotSummary {
  bot: string;
  runs: number;
  outcomes: Record<Outcome, number>;
  /** Median game seconds to the end of a run. */
  medianSeconds: number;
}

export interface Finding {
  /** `fail` breaks the playtest; `warn` is a likely problem or an unproven claim; `note` is context. */
  level: "fail" | "warn" | "note";
  code: string;
  message: string;
  /** The run that shows it: `gitcade playtest <dir> --bot <bot> --seed <seed>` reproduces it exactly. */
  repro?: { bot: string; seed: number };
}

export interface PlaytestReport {
  ok: boolean;
  findings: Finding[];
  bots: BotSummary[];
  runs: RunResult[];
  /** Keys the game was seen reading, and whether it reads clicks or touches. */
  input: { keys: string[]; pointer: boolean };
  /** True when the wall-clock budget ran out before every planned run finished. */
  truncated: boolean;
}

/** One moment in a traced run. */
export interface TraceEntry {
  seconds: number;
  kind: "scene" | "event" | "state" | "end";
  text: string;
}

export interface TracedRun {
  result: RunResult;
  trace: TraceEntry[];
  /** Replays through `createReplay` to the same final state. */
  recording: RunRecording;
  /** Entities alive at the end: id, tags, position. */
  entities: Array<{ id: string; tags: string[]; x: number; y: number }>;
}

/** What the game was seen reading, gathered once up front and then the same for every run. */
export interface InputProfile {
  keys: string[];
  taps: boolean;
  /** Reads a held or hovering pointer, which a recording does not capture, so bots cannot drive it. */
  heldPointer: boolean;
}

/** Prefix on the error that ends a run when a NaN turns up, so it is reported as its own check. */
export const BAD_NUMBER = "bad number: ";
