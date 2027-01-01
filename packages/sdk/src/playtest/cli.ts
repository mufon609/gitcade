import * as fs from "node:fs";
import { loadGame } from "./load.js";
import { playtest, traceRun, withConfig, type PlaytestOptions } from "./run.js";
import { describeInput, describeOutcomes } from "./judge.js";
import type { BotSummary, PlaytestReport, TracedRun } from "./types.js";

export const PLAYTEST_USAGE = `gitcade playtest <dir> — play the game headless with bots and report what is broken

  --seeds N          runs per bot (default 20)
  --seconds S        time limit per run, in game seconds (default 120)
  --bot NAME         only this bot: idle, random, or one from playtest.ts
  --seed N           play one run (with --bot) and print what happened, moment by moment
  --record FILE      with --seed: save the run's recording as JSON
  --sweep KEY=A,B,C  try several values of a config.json key and compare the results
  --budget S         stop after this many real seconds (default 60)
  --json             machine-readable output

Exit 0 = nothing broken, 1 = something is, 2 = could not run.
Bots, the win rule and the time limit go in a playtest.ts next to game.json:

  import { definePlaytest } from "@gitcade/sdk/playtest";
  export default definePlaytest({
    bots: {
      player: {
        expect: "win",
        play: (p) => {
          const me = p.world.byId("player"), goal = p.world.byId("goal");
          if (me && goal) p.hold(goal.x > me.x ? "ArrowRight" : "ArrowLeft");
        },
      },
    },
  });`;

interface Args {
  dir?: string;
  json: boolean;
  seed?: number;
  record?: string;
  sweep?: { key: string; values: unknown[] };
  opts: PlaytestOptions;
}

/** Parse argv, throwing a usage message on anything unrecognized: a typo'd flag must not be ignored. */
function parse(argv: string[]): Args {
  const args: Args = { json: false, opts: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    const positive = (): number => {
      const n = Number(value());
      if (!(n > 0)) throw new Error(`${a} needs a number above 0`);
      return n;
    };
    if (a === "--json") args.json = true;
    else if (a === "--seeds") args.opts.seeds = Math.ceil(positive());
    else if (a === "--seconds") args.opts.seconds = positive();
    else if (a === "--budget") args.opts.budgetMs = positive() * 1000;
    else if (a === "--bot") args.opts.bot = value();
    else if (a === "--seed") args.seed = positive();
    else if (a === "--record") args.record = value();
    else if (a === "--sweep") {
      const [key, list] = value().split("=");
      if (!key || !list) throw new Error("--sweep needs KEY=A,B,C");
      args.sweep = { key, values: list.split(",").map(parseValue) };
    } else if (a.startsWith("-")) throw new Error(`unknown option ${a}`);
    else if (args.dir) throw new Error(`unexpected argument ${a}`);
    else args.dir = a;
  }
  if (!args.dir) throw new Error("`gitcade playtest` requires a <dir> argument");
  if (args.record && args.seed === undefined) throw new Error("--record needs --seed");
  return args;
}

function parseValue(s: string): unknown {
  if (s === "true") return true;
  if (s === "false") return false;
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) ? n : s;
}

/** Run the command; returns the exit code. */
export async function runPlaytestCommand(argv: string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(PLAYTEST_USAGE);
    return 0;
  }
  let args: Args;
  try {
    args = parse(argv);
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    console.error(PLAYTEST_USAGE);
    return 2;
  }
  try {
    const game = await loadGame(args.dir!);

    if (args.seed !== undefined) {
      const bot = args.opts.bot ?? Object.keys(game.spec.bots ?? {})[0] ?? "random";
      const run = await traceRun(game.source, game.spec, bot, args.seed, args.opts);
      if (args.record) fs.writeFileSync(args.record, JSON.stringify(run.recording));
      if (args.json) console.log(JSON.stringify(run, null, 2));
      else printTrace(run, args.record);
      return run.result.outcome === "crash" ? 1 : 0;
    }

    if (args.sweep) {
      const { key, values } = args.sweep;
      const rows: Array<{ value: unknown; report: PlaytestReport }> = [];
      // Split the budget so a slow first value cannot starve the rest.
      const budgetMs = (args.opts.budgetMs ?? 60_000) / values.length;
      for (const value of values) {
        const source = { ...game.source, config: withConfig(game.source.config, key, value) };
        rows.push({ value, report: await playtest(source, game.spec, { ...args.opts, budgetMs }) });
      }
      if (args.json) console.log(JSON.stringify(rows.map((r) => ({ [key]: r.value, ok: r.report.ok, bots: r.report.bots, findings: r.report.findings, truncated: r.report.truncated })), null, 2));
      else printSweep(key, rows);
      return rows.some((r) => r.report.bots.some((b) => b.outcomes.crash > 0)) ? 1 : 0;
    }

    const started = Date.now();
    const report = await playtest(game.source, game.spec, args.opts);
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else printReport(args.dir!, report, Date.now() - started, game.specFile !== null);
    return report.ok ? 0 : 1;
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}

const botLine = (b: BotSummary, width: number): string =>
  `${b.bot.padEnd(width)}  ${describeOutcomes(b)}  (median ${b.medianSeconds.toFixed(1)}s)`;

function printReport(dir: string, r: PlaytestReport, ms: number, hasSpec: boolean): void {
  console.log(`\nPlaytesting ${dir}`);
  console.log(`  ${r.runs.length} runs in ${(ms / 1000).toFixed(1)}s, input: ${describeInput({ keys: r.input.keys, taps: r.input.pointer })}`);
  if (r.truncated) console.log("  stopped early: the time budget ran out (raise --budget, or lower --seeds / --seconds)");
  const width = Math.max(...r.bots.map((b) => b.bot.length), 0);
  for (const b of r.bots) console.log(`  ${botLine(b, width)}`);
  console.log("");
  for (const f of r.findings) {
    console.log(`  [${f.level.toUpperCase()}] ${f.code}: ${f.message}`);
    if (f.repro) console.log(`         replay: gitcade playtest ${dir} --bot ${f.repro.bot} --seed ${f.repro.seed}`);
  }
  if (r.findings.length > 0) console.log("");
  const warns = r.findings.filter((f) => f.level === "warn").length;
  if (r.ok) console.log(`✓ nothing broken${warns ? ` (${warns} warning(s))` : ""}`);
  else console.log(`✗ ${r.findings.filter((f) => f.level === "fail").length} problem(s)`);
  if (!hasSpec) console.log("  no playtest.ts — see `gitcade playtest --help` for how to add a bot that plays this game");
}

function printSweep(key: string, rows: Array<{ value: unknown; report: PlaytestReport }>): void {
  console.log("");
  for (const { value, report } of rows) {
    console.log(`${key} = ${String(value)}${report.truncated ? "  (stopped early: time budget)" : ""}`);
    const width = Math.max(...report.bots.map((b) => b.bot.length), 0);
    for (const b of report.bots) console.log(`  ${botLine(b, width)}`);
    const fails = report.findings.filter((f) => f.level === "fail");
    for (const f of fails) console.log(`  [FAIL] ${f.code}: ${f.message}`);
  }
}

function printTrace(t: TracedRun, saved?: string): void {
  const r = t.result;
  console.log(`\n${r.bot}, seed ${r.seed}: ${r.outcome} after ${r.seconds.toFixed(1)}s in scene "${r.scene}"\n`);
  const LIMIT = 120;
  // A long run is cut in the middle: how it started and how it ended are what explain it.
  const shown = t.trace.length <= LIMIT ? t.trace : [...t.trace.slice(0, LIMIT / 2), null, ...t.trace.slice(-LIMIT / 2)];
  for (const e of shown) {
    if (!e) console.log(`          … ${t.trace.length - LIMIT} more (use --json for all)`);
    else console.log(`  ${e.seconds.toFixed(2).padStart(7)}s  ${e.kind.padEnd(5)}  ${e.text}`);
  }
  console.log(`\n  state at the end: ${JSON.stringify(r.state)}`);
  const list = t.entities.slice(0, 25).map((e) => `${e.id} (${e.x}, ${e.y})`);
  console.log(`  entities at the end: ${list.join(", ")}${t.entities.length > 25 ? `, … ${t.entities.length - 25} more` : ""}`);
  if (saved) console.log(`  recording saved to ${saved}`);
}
