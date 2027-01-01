import type { Game } from "../runtime/game.js";
import type { World } from "../runtime/world.js";
import type { Registry } from "../runtime/registry.js";
import type { RunRecording } from "../runtime/replay.js";
import type * as Runtime from "../index.js";
import {
  BAD_NUMBER,
  type BotDef,
  type BotFn,
  type BotSummary,
  type InputProfile,
  type Outcome,
  type Player,
  type PlaytestReport,
  type PlaytestSpec,
  type RunResult,
  type TracedRun,
  type TraceEntry,
} from "./types.js";
import { judge } from "./judge.js";

/**
 * The playtest harness: many seeds × several bots, headless, each run a pure function of
 * `(game, bot, seed)`. Browser-safe — everything Node-specific (reading a game directory, importing
 * its TypeScript) lives in `load.ts`.
 *
 * The engine is passed IN rather than imported: the CLI hands over the game's own installed
 * `@gitcade/sdk`, so what is tested is the engine the game ships with, and the game's custom parts
 * and the harness share one copy of it.
 */
export type Engine = Pick<typeof Runtime, "createGame" | "createReplay" | "seededRng" | "snapshotWorld">;

export interface PlaytestSource {
  engine: Engine;
  manifest: unknown;
  config: unknown;
  scenes: unknown[];
  /** A fresh registry holding every type the game uses. Omit for SDK built-ins only. */
  makeRegistry?: () => Registry;
}

export interface PlaytestOptions {
  seeds?: number;
  seconds?: number;
  /** Run only this bot. */
  bot?: string;
  /** Wall-clock budget in milliseconds; when it runs out the report covers the runs that finished. */
  budgetMs?: number;
}

const TICKS_PER_SECOND = 60;
const DEFAULT_SECONDS = 120;
const DEFAULT_SEEDS = 20;
const DEFAULT_BUDGET_MS = 60_000;
/** Ticks the start phase may take before bots take over regardless. */
const START_TICKS = 60;
/** Past this many live entities a run is a runaway spawner; stop it before it stalls the process. */
const ENTITY_LIMIT = 20_000;
/** How often (ticks) a run is scanned for NaN. */
const NAN_EVERY = 15;
/** Ticks after a scene load during which pending storage reads are allowed to land (see `settle`). */
const SETTLE_TICKS = 3;

/** Everything one run needs besides its seed. */
interface RunPlan {
  source: PlaytestSource;
  spec: PlaytestSpec;
  maxTicks: number;
}

/**
 * Let pending storage reads resolve. Save data loads through an async adapter, and parts such as the
 * library's `currency` wait for it; a tight synchronous loop would never yield, so those parts would
 * wait forever. Done on the same ticks in every run, so it cannot make two runs differ.
 */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

/** Derive a bot's private stream from the run seed, decorrelated per bot name. */
function botSeed(seed: number, bot: string): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < bot.length; i++) h = Math.imul(h ^ bot.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The input side of a {@link Player}: turns hold/press/tap into per-tick key state. */
class Hands {
  private held = new Set<string>();
  private pulse = new Set<string>();
  private applied = new Set<string>();

  constructor(private readonly game: Game) {}

  hold(codes: string[]): void {
    this.held = new Set(codes);
  }
  press(code: string): void {
    this.pulse.add(code);
  }
  tap(x: number, y: number): void {
    this.game.world.input.tap(x, y);
  }
  /** Push this tick's keys into the game. A pressed key is up again next tick. */
  apply(): void {
    const next = new Set([...this.held, ...this.pulse]);
    const input = this.game.world.input;
    for (const k of this.applied) if (!next.has(k)) input.setKey(k, false);
    for (const k of next) if (!this.applied.has(k)) input.setKey(k, true);
    this.applied = next;
    this.pulse.clear();
  }
}

/** One booted game with a bot at the controls, advanced a tick at a time. */
class Session {
  readonly game: Game;
  private readonly hands: Hands;
  private readonly rand: () => number;
  private readonly visited = new Set<string>();
  private readonly memory: Record<string, unknown> = {};
  private sinceLoad = 0;
  private announced: Outcome | null = null;
  private playing = false;
  private startTicks = 0;
  /** Ticks since play began. */
  frame = 0;
  peakEntities = 0;

  constructor(
    private readonly plan: RunPlan,
    private readonly bot: BotFn,
    seed: number,
    botName: string,
    record = false,
  ) {
    const { engine, manifest, config, scenes, makeRegistry } = plan.source;
    this.game = engine.createGame(
      { manifest, config, scenes },
      { seed, record, canvas: null, attachInput: false, registry: makeRegistry?.(), entrySceneId: plan.spec.scene },
    );
    this.hands = new Hands(this.game);
    this.rand = engine.seededRng(botSeed(seed, botName));
    this.visited.add(this.game.scene.id);
    this.game.world.events.on("gameover", (data) => {
      const o = (data as { outcome?: unknown } | undefined)?.outcome;
      this.announced ??= o === "win" || o === "lose" ? o : "end";
    });
    this.game.world.events.on("levels-complete", () => {
      this.announced ??= "win";
    });
  }

  private player(): Player {
    const self = this;
    return {
      world: this.game.world,
      game: this.game,
      get frame() {
        return self.frame;
      },
      memory: this.memory,
      random: this.rand,
      hold: (...codes) => this.hands.hold(codes),
      press: (code) => this.hands.press(code),
      tap: (x, y) => this.hands.tap(x, y),
    };
  }

  /** Advance one tick. Returns the outcome once the run is over, else null. */
  async tick(): Promise<Outcome | null> {
    const p = this.player();
    if (!this.playing) this.playing = this.runStart(p);
    if (this.playing) this.bot(p);
    this.hands.apply();

    const before = this.game.scene.id;
    this.game.stepFrames(1);
    if (this.playing) this.frame++;
    if (this.sinceLoad++ < SETTLE_TICKS) await settle();

    const alive = this.game.world.entities.length;
    if (alive > this.peakEntities) this.peakEntities = alive;
    if (alive > ENTITY_LIMIT) throw new Error(`${alive} entities alive at once — something spawns without limit`);

    const entered = this.game.scene.id !== before;
    const outcome = this.outcome(entered);
    if (entered) {
      this.sinceLoad = 0;
      this.visited.add(this.game.scene.id);
    }
    return outcome;
  }

  /** Get past a title screen. Returns true once the bot should take over. */
  private runStart(p: Player): boolean {
    if (this.startTicks++ >= START_TICKS) return true;
    if (this.plan.spec.start) return this.plan.spec.start(p);
    if (!this.waitsForStart()) return true;
    const size = this.game.scene.size;
    if (this.startTicks % 4 === 1) {
      this.hands.press("Enter");
      this.hands.tap(size.width / 2, size.height / 2);
    }
    return false;
  }

  /**
   * Is the current scene a title screen? True when it leaves by an event that one of its own
   * tap/key parts emits. Scenes that are levels never count.
   */
  private waitsForStart(): boolean {
    const scene = this.game.scene;
    const levels = (this.plan.source.manifest as { levels?: string[] }).levels ?? [];
    if (levels.includes(scene.id)) return false;
    const exits = new Set(Object.keys(scene.flow?.on ?? {}));
    return scene.entities.some((e) =>
      e.behaviors.some(
        (b) =>
          (b.type === "tap-emit" || b.type === "key-emit") &&
          Object.values(b.params ?? {}).some((v) => typeof v === "string" && exits.has(v)),
      ),
    );
  }

  private outcome(entered: boolean): Outcome | null {
    if (!this.playing && !entered) return null;
    const world = this.game.world;
    const own = this.plan.spec.outcome?.(world);
    if (own) return own;
    // The SDK's two-sided `win-condition` announces "win" whichever side won (Paddlok), so when the
    // playtest file judges results itself and did not call this one a win, it is not one.
    if (this.announced) return this.plan.spec.outcome && this.announced === "win" ? "end" : this.announced;
    const flagged = world.state.outcome;
    if (flagged === "win" || flagged === "lose") return flagged;
    if (world.state.gameOver === true) return "end";
    if (entered && this.isEndScene()) {
      const done = (this.plan.source.manifest as { levelsComplete?: string }).levelsComplete;
      return done === this.game.scene.id ? "win" : "end";
    }
    return null;
  }

  /** A non-level scene whose only way on is back to somewhere already played: a game-over screen. */
  private isEndScene(): boolean {
    const scene = this.game.scene;
    const levels = (this.plan.source.manifest as { levels?: string[] }).levels ?? [];
    if (levels.includes(scene.id) || this.visited.has(scene.id)) return false;
    return Object.values(scene.flow?.on ?? {}).some((to) => {
      const target = to === "@first" ? levels[0] : to.startsWith("@level:") ? to.slice(7) : to;
      return target !== undefined && this.visited.has(target);
    });
  }
}

/** First NaN (or infinite entity field) in the world, described; null when all numbers are sane. */
function findBadNumber(world: World): string | null {
  for (const e of world.entities) {
    for (const k of ["x", "y", "w", "h", "vx", "vy", "rotation"] as const) {
      if (!Number.isFinite(e[k])) return `entity "${e.id}" has ${k} = ${e[k]}`;
    }
  }
  for (const [k, v] of Object.entries(world.state)) {
    if (typeof v === "number" && Number.isNaN(v)) return `world.state.${k} is NaN`;
  }
  return null;
}

/** The readable slice of `world.state`: top-level scalars, without parts' private `__` keys. */
function scalarState(world: World): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(world.state)) {
    if (k.startsWith("_")) continue;
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

async function playOut(session: Session, plan: RunPlan, bot: string, seed: number, onTick?: () => void): Promise<RunResult> {
  let outcome: Outcome = "timeout";
  let error: string | undefined;
  try {
    while (session.frame < plan.maxTicks) {
      const ended = await session.tick();
      onTick?.();
      if (session.frame % NAN_EVERY === 0 || ended) {
        const bad = findBadNumber(session.game.world);
        if (bad) throw new Error(BAD_NUMBER + bad);
      }
      if (ended) {
        outcome = ended;
        break;
      }
    }
  } catch (err) {
    outcome = "crash";
    error = err instanceof Error ? err.message : String(err);
  }
  return {
    bot,
    seed,
    outcome,
    seconds: session.frame / TICKS_PER_SECOND,
    scene: session.game.scene.id,
    state: scalarState(session.game.world),
    peakEntities: session.peakEntities,
    ...(error !== undefined ? { error } : {}),
  };
}

/** The built-in bots. `random` mashes only what the game was seen reading. */
function builtinBots(profile: InputProfile): Record<string, BotDef> {
  return {
    idle: { play: () => {} },
    random: { play: randomBot(() => profile) },
  };
}

function randomBot(profile: () => InputProfile): BotFn {
  return (p) => {
    const { keys, taps } = profile();
    if (keys.length > 0 && p.frame % 12 === 0) {
      const pick = (): string => keys[Math.floor(p.random() * keys.length)]!;
      const r = p.random();
      if (r < 0.15) p.hold();
      else if (r < 0.75) p.hold(pick());
      else p.hold(pick(), pick());
    }
    if (taps && p.frame % 10 === 0) {
      const seen = p.world.entities.filter((e) => e.visible && e.w > 0 && e.h > 0);
      const target = seen.length > 0 && p.random() < 0.6 ? seen[Math.floor(p.random() * seen.length)] : undefined;
      const view = p.game.scene.size;
      if (target) p.tap(target.cx, target.cy);
      else p.tap(p.random() * view.width, p.random() * view.height);
    }
  };
}

/**
 * Find out which keys and pointer calls the game reads, by watching its `Input` while a bot explores
 * with whatever has been seen so far. Runs without a recorder, which reads the same methods.
 */
async function probeInput(plan: RunPlan): Promise<InputProfile> {
  const keys = new Set<string>();
  const found = { taps: false, heldPointer: false };
  const live = (): InputProfile => ({ keys: [...keys].sort(), ...found });
  for (const seed of [1, 2, 3]) {
    try {
      const session = new Session(plan, randomBot(live), seed, "probe");
      const input = session.game.world.input as unknown as Record<string, (...a: never[]) => unknown>;
      const watch = (name: string, note: (...a: never[]) => void): void => {
        const original = input[name]!.bind(input);
        input[name] = (...args: never[]) => {
          note(...args);
          return original(...args);
        };
      };
      watch("isDown", (code: string) => void keys.add(code));
      watch("anyDown", (codes: string[]) => codes.forEach((c) => keys.add(c)));
      for (const m of ["justPressed", "justReleased", "taps", "clicked"]) watch(m, () => void (found.taps = true));
      for (const m of ["activePointers", "cursor"]) watch(m, () => void (found.heldPointer = true));
      for (let i = 0; i < 10 * TICKS_PER_SECOND && i < plan.maxTicks; i++) if (await session.tick()) break;
    } catch {
      /* a crash here recurs in the real runs, which report it with a repro */
    }
  }
  return live();
}

/** Does input change anything? Plays idle and random side by side on the same seed and compares worlds. */
async function inputMatters(plan: RunPlan, profile: InputProfile): Promise<boolean> {
  // A dead control still writes `-1 * 0`, and the byte-exact snapshot tells -0 from 0. A player can't.
  const look = (s: Session): string => plan.source.engine.snapshotWorld(s.game.world).replaceAll('"-0"', "0");
  for (const seed of [1, 2, 3]) {
    try {
      const a = new Session(plan, () => {}, seed, "idle");
      const b = new Session(plan, randomBot(() => profile), seed, "random");
      for (let i = 0; i < 10 * TICKS_PER_SECOND; i++) {
        const endedA = await a.tick();
        const endedB = await b.tick();
        if (endedA !== endedB) return true;
        if (i % 5 === 0 && look(a) !== look(b)) return true;
        if (endedA) break;
      }
    } catch {
      return true; // can't tell; the crash itself is reported by the real runs
    }
  }
  return false;
}

/** Does the run's own recording reproduce it? False means something outside the seed and input leaks in. */
async function replaysIdentically(plan: RunPlan, recording: RunRecording, final: string): Promise<boolean> {
  const { engine, manifest, config, scenes, makeRegistry } = plan.source;
  const game = engine.createGame(
    { manifest, config, scenes },
    { seed: recording.seed, canvas: null, attachInput: false, registry: makeRegistry?.(), entrySceneId: recording.sceneId },
  );
  const replay = engine.createReplay(game, recording);
  let sinceLoad = 0;
  let scene = game.scene.id;
  while (!replay.done) {
    replay.step();
    if (sinceLoad++ < SETTLE_TICKS) await settle();
    if (game.scene.id !== scene) {
      scene = game.scene.id;
      sinceLoad = 0;
    }
  }
  return engine.snapshotWorld(game.world) === final;
}

function normalizeBots(spec: PlaytestSpec): Record<string, BotDef> {
  const out: Record<string, BotDef> = {};
  for (const [name, b] of Object.entries(spec.bots ?? {})) out[name] = typeof b === "function" ? { play: b } : b;
  return out;
}

function makePlan(source: PlaytestSource, spec: PlaytestSpec, opts: PlaytestOptions): RunPlan {
  const ids = source.scenes.map((s) => (s as { id?: string }).id);
  if (spec.scene && !ids.includes(spec.scene)) {
    throw new Error(`playtest: scene "${spec.scene}" does not exist (scenes: ${ids.join(", ")})`);
  }
  const seconds = opts.seconds ?? spec.seconds ?? DEFAULT_SECONDS;
  return { source, spec, maxTicks: Math.max(1, Math.round(seconds * TICKS_PER_SECOND)) };
}

/** Build the game once up front, so one that cannot start is one clear error and not a failure per run. */
function checkBoots(plan: RunPlan): void {
  try {
    new Session(plan, () => {}, 1, "boot");
  } catch (err) {
    const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> }).issues;
    const why = Array.isArray(issues)
      ? issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(`the game does not start — ${why}`);
  }
}

function pickBots(all: Record<string, BotDef>, only?: string): Array<[string, BotDef]> {
  if (!only) return Object.entries(all);
  const def = all[only];
  if (!def) throw new Error(`playtest: no bot named "${only}" (bots: ${Object.keys(all).join(", ")})`);
  return [[only, def]];
}

/** Play the game many times and report what is broken. */
export async function playtest(
  source: PlaytestSource,
  spec: PlaytestSpec = {},
  opts: PlaytestOptions = {},
): Promise<PlaytestReport> {
  const plan = makePlan(source, spec, opts);
  checkBoots(plan);
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const profile = await probeInput(plan);
  const own = normalizeBots(spec);
  const bots = pickBots({ ...builtinBots(profile), ...own }, opts.bot);

  const runs: RunResult[] = [];
  let truncated = false;
  const seeds = opts.seeds ?? spec.seeds ?? DEFAULT_SEEDS;
  // Seed by seed across all bots, so running out of budget leaves every bot equally covered.
  outer: for (let seed = 1; seed <= seeds; seed++) {
    for (const [name, def] of bots) {
      if (Date.now() > deadline) {
        truncated = true;
        break outer;
      }
      runs.push(await playOut(new Session(plan, def.play, seed, name), plan, name, seed));
    }
  }

  // Each bot's first run is replayed from its own recording.
  const diverged: Array<{ bot: string; seed: number }> = [];
  for (const [name, def] of bots) {
    const first = runs.find((r) => r.bot === name);
    if (!first || first.outcome === "crash") continue;
    const session = new Session(plan, def.play, first.seed, name, true);
    const again = await playOut(session, plan, name, first.seed);
    const final = source.engine.snapshotWorld(session.game.world);
    const sameRun = again.outcome === first.outcome && again.seconds === first.seconds;
    if (!sameRun || !(await replaysIdentically(plan, session.game.getRecording()!, final))) {
      diverged.push({ bot: name, seed: first.seed });
    }
  }

  const summaries = bots.map(([name]) => summarize(name, runs)).filter((s) => s.runs > 0);
  const findings = judge({
    spec,
    runs,
    summaries,
    profile,
    ownBots: own,
    diverged,
    inputMatters: await inputMatters(plan, profile),
    limitSeconds: plan.maxTicks / TICKS_PER_SECOND,
    singleBot: opts.bot !== undefined,
  });
  return {
    ok: !findings.some((f) => f.level === "fail"),
    findings,
    bots: summaries,
    runs,
    input: { keys: profile.keys, pointer: profile.taps },
    truncated,
  };
}

function summarize(bot: string, all: RunResult[]): BotSummary {
  const runs = all.filter((r) => r.bot === bot);
  const outcomes: Record<Outcome, number> = { win: 0, lose: 0, end: 0, timeout: 0, crash: 0 };
  for (const r of runs) outcomes[r.outcome]++;
  const times = runs.map((r) => r.seconds).sort((a, b) => a - b);
  return { bot, runs: runs.length, outcomes, medianSeconds: times.length ? times[Math.floor((times.length - 1) / 2)]! : 0 };
}

/** Replay one bot and seed in detail: what happened, when, and the recording that reproduces it. */
export async function traceRun(
  source: PlaytestSource,
  spec: PlaytestSpec,
  bot: string,
  seed: number,
  opts: PlaytestOptions = {},
): Promise<TracedRun> {
  const plan = makePlan(source, spec, opts);
  checkBoots(plan);
  const profile = await probeInput(plan);
  const [[name, def]] = pickBots({ ...builtinBots(profile), ...normalizeBots(spec) }, bot) as [[string, BotDef]];
  const session = new Session(plan, def.play, seed, name, true);
  const world = session.game.world;
  const trace: TraceEntry[] = [];
  const at = (): number => session.frame / TICKS_PER_SECOND;

  const emit = world.events.emit.bind(world.events);
  world.events.emit = (type: string, data?: unknown) => {
    trace.push({ seconds: at(), kind: "event", text: data === undefined ? type : `${type} ${brief(data)}` });
    emit(type, data);
  };
  let scene = session.game.scene.id;
  let state = scalarState(world);
  const lastLogged = new Map<string, number>();
  trace.push({ seconds: 0, kind: "scene", text: scene });

  const result = await playOut(session, plan, name, seed, () => {
    if (session.game.scene.id !== scene) {
      scene = session.game.scene.id;
      trace.push({ seconds: at(), kind: "scene", text: scene });
    }
    const next = scalarState(world);
    for (const [k, v] of Object.entries(next)) {
      if (state[k] === v) continue;
      // A key that changes every tick (a timer, a distance) would drown the log: once a second each.
      if (at() - (lastLogged.get(k) ?? -Infinity) < 1) continue;
      lastLogged.set(k, at());
      trace.push({ seconds: at(), kind: "state", text: `${k}: ${brief(state[k])} → ${brief(v)}` });
      state = { ...state, [k]: v };
    }
  });
  trace.push({ seconds: result.seconds, kind: "end", text: result.error ? `${result.outcome}: ${result.error}` : result.outcome });
  return {
    result,
    trace,
    recording: session.game.getRecording()!,
    entities: world.entities.map((e) => ({ id: e.id, tags: [...e.tags], x: round(e.x), y: round(e.y) })),
  };
}

const round = (n: number): number => Math.round(n * 10) / 10;

function brief(v: unknown): string {
  if (v === undefined) return "unset";
  if (typeof v === "number") return String(round(v));
  let s: string;
  try {
    s = JSON.stringify(v, (k, x) => (k === "entity" || k === "world" ? undefined : typeof x === "number" ? round(x) : x)) ?? String(v);
  } catch {
    s = "{…}"; // a payload holding a live entity graph
  }
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
}

/** Return `config` with a dotted key replaced. Throws on a key the config does not have. */
export function withConfig(config: unknown, key: string, value: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
  const path = key.split(".");
  let node: Record<string, unknown> = copy;
  for (const part of path.slice(0, -1)) {
    const next = node[part];
    if (!next || typeof next !== "object") throw new Error(`playtest: config.json has no "${key}"`);
    node = next as Record<string, unknown>;
  }
  const leaf = path[path.length - 1]!;
  if (!(leaf in node)) throw new Error(`playtest: config.json has no "${key}"`);
  node[leaf] = value;
  return copy;
}
