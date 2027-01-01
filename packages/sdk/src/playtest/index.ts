/**
 * `@gitcade/sdk/playtest` — play a game headless, many times, and report what is broken. Node-only;
 * the `gitcade playtest` command is a thin shell over this.
 */
export { definePlaytest } from "./types.js";
export type {
  BotDef,
  BotFn,
  BotSummary,
  Finding,
  Outcome,
  Player,
  PlaytestReport,
  PlaytestSpec,
  RunResult,
  TracedRun,
  TraceEntry,
} from "./types.js";
export { playtest, traceRun, withConfig, type Engine, type PlaytestOptions, type PlaytestSource } from "./run.js";
export { loadGame, type LoadedGame } from "./load.js";
