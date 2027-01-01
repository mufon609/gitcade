import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as engine from "../src/index.js";
import type { SystemFn, World } from "../src/index.js";
import { playtest, traceRun, withConfig, type PlaytestSource } from "../src/playtest/run.js";
import type { PlaytestSpec } from "../src/playtest/types.js";

/**
 * The playtest: does it fail games that are broken, pass games that are not, and give a seed that
 * replays what it found? Each case is a tiny game written as one system.
 */

const manifest = {
  name: "T",
  slug: "t",
  description: "t",
  version: "0.1.0",
  engine: "gitcade-sdk",
  sdkVersion: "1.0.0",
  entryPoint: "src/scenes/main.json",
  license: { code: "MIT", assets: "CC-BY-4.0" },
  authors: [{ name: "t" }],
  tier: "open",
};

function game(fn: SystemFn, config: Record<string, unknown> = {}): PlaytestSource {
  return {
    engine,
    manifest,
    config,
    scenes: [{ id: "main", size: { width: 200, height: 100 }, entities: [], systems: [{ type: "t", params: {} }] }],
    makeRegistry: () => engine.createDefaultRegistry().registerSystem("t", fn),
  };
}

const over = (w: World, outcome: "win" | "lose"): void => w.events.emit("gameover", { outcome });

/** Walk right to the goal; a pit in the way kills anyone who does not jump it with Space. */
const runner: SystemFn = (w, _p, dt) => {
  const s = w.state as { x?: number };
  s.x = (s.x ?? 0) + w.input.axis(["ArrowLeft"], ["ArrowRight"]) * (w.cfg("speed") as number) * dt;
  if (s.x > 50 && s.x < 60 && !w.input.isDown("Space")) over(w, "lose");
  if (s.x >= 100) over(w, "win");
};
const good: PlaytestSpec = { seconds: 20, bots: { hero: { expect: "win", play: (p) => p.hold("ArrowRight", "Space") } } };
const fast = { seeds: 4 };
const codes = (r: { findings: Array<{ level: string; code: string }> }, level = "fail"): string[] =>
  r.findings.filter((f) => f.level === level).map((f) => f.code);

describe("playtest verdicts", () => {
  it("passes a working game and reports what it reads", async () => {
    const r = await playtest(game(runner, { speed: 50 }), good, fast);
    expect(codes(r)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.input.keys).toEqual(["ArrowLeft", "ArrowRight", "Space"]);
    expect(r.bots.find((b) => b.bot === "hero")).toMatchObject({ runs: 4, outcomes: { win: 4 } });
  });

  it("fails controls that are read but change nothing", async () => {
    const r = await playtest(game(runner, { speed: 0 }), good, fast);
    expect(codes(r)).toEqual(expect.arrayContaining(["input-no-effect", "never-ends", "expectation"]));
  });

  it("fails a game that reads no input at all", async () => {
    expect(codes(await playtest(game((w) => void (w.time > 2 && over(w, "lose"))), {}, fast))).toContain("no-input");
  });

  it("fails a key name no keyboard sends, and suggests the real one", async () => {
    const r = await playtest(game((w) => void (w.input.isDown("w") && over(w, "win"))), {}, fast);
    expect(r.findings.find((f) => f.code === "unknown-key")?.message).toMatch(/"KeyW"/);
  });

  it("fails a game that wins itself, unless that is declared fine", async () => {
    const waits: SystemFn = (w) => {
      w.state.held = w.input.isDown("Space");
      if (w.time > 2) over(w, "win");
    };
    expect(codes(await playtest(game(waits), {}, fast))).toEqual(["wins-without-playing"]);
    expect(codes(await playtest(game(waits), { idleCanWin: true }, fast))).toEqual([]);
  });

  it("fails a game nobody can finish only when a bot was really trying", async () => {
    const endless: SystemFn = (w) => void (w.state.held = w.input.isDown("Space"));
    const tries: PlaytestSpec = { seconds: 2, bots: { hero: (p) => p.hold("Space") } };
    expect(codes(await playtest(game(endless), { seconds: 2 }, fast))).toEqual([]);
    expect(codes(await playtest(game(endless), { seconds: 2 }, fast), "warn")).toEqual(["never-ends"]);
    expect(codes(await playtest(game(endless), tries, fast))).toEqual(["never-ends"]);
    expect(codes(await playtest(game(endless), { ...tries, endless: true }, fast))).toEqual([]);
  });

  it("fails crashes and NaN with the bot and seed that show them", async () => {
    const crash: SystemFn = (w) => {
      if (w.input.isDown("Space") && w.time > 1) throw new Error("boom");
    };
    const r = await playtest(game(crash), { seconds: 3, bots: { hero: (p) => p.hold("Space") } }, fast);
    const f = r.findings.find((x) => x.code === "crash")!;
    expect(f.message).toMatch(/boom/);
    const again = await traceRun(game(crash), { seconds: 3, bots: { hero: (p) => p.hold("Space") } }, f.repro!.bot, f.repro!.seed);
    expect(again.result).toMatchObject({ outcome: "crash", error: "boom" });

    const nan: SystemFn = (w) => void (w.state.score = w.input.isDown("Space") ? 0 / 0 : 1);
    expect(codes(await playtest(game(nan), { seconds: 2 }, fast))).toContain("bad-number");
  });

  it("fails a game whose runs do not replay", async () => {
    const leaky: SystemFn = (w) => void (w.state.x = Math.random() + Number(w.input.isDown("Space")));
    expect(codes(await playtest(game(leaky), { seconds: 2 }, fast))).toEqual(["not-reproducible"]);
  });

  it("fails a game that is over before it starts", async () => {
    const instant: SystemFn = (w) => void over(w, w.input.isDown("Space") ? "win" : "lose");
    expect(codes(await playtest(game(instant), {}, fast))).toContain("ends-immediately");
  });

  it("stops a runaway spawner instead of hanging", async () => {
    const flood: SystemFn = (w) => {
      for (let i = 0; i < 500; i++) {
        w.spawn({ id: `e${w.frame}-${i}`, sprite: { kind: "none" }, size: { w: 1, h: 1 }, position: { x: 0, y: 0 } } as never);
      }
    };
    const r = await playtest(game(flood), {}, { seeds: 1 });
    expect(r.findings[0]).toMatchObject({ code: "crash" });
    expect(r.findings[0]!.message).toMatch(/spawns without limit/);
  });

  it("says a game does not start once, as an error", async () => {
    const broken = { ...game(runner), manifest: { ...manifest, tier: "ecosystem" } };
    await expect(playtest(broken, {}, fast)).rejects.toThrow(/does not start — libraryVersion/);
  });
});

describe("playtest goals and warnings", () => {
  const hold = (key: string, expectation: "win" | "survive" | "lose", extra: PlaytestSpec = {}): PlaytestSpec => ({
    seconds: 3,
    ...extra,
    bots: { hero: { expect: expectation, play: (p) => p.hold(key) } },
  });
  /** Safe while Space is held; otherwise lost after a second. */
  const guard: SystemFn = (w) => void (!w.input.isDown("Space") && w.time > 1 && over(w, "lose"));

  it("holds a bot to surviving or losing, and to its own pass rate", async () => {
    expect(codes(await playtest(game(guard), hold("Space", "survive"), fast))).toEqual([]);
    expect(codes(await playtest(game(guard), hold("Enter", "survive"), fast))).toEqual(["expectation"]);
    expect(codes(await playtest(game(guard), hold("Enter", "lose"), fast))).toEqual([]);
    const half: SystemFn = (w) => {
      w.state.roll ??= w.rng();
      if (w.input.isDown("Space") && w.time > 1) over(w, (w.state.roll as number) < 0.5 ? "win" : "lose");
    };
    const strict: PlaytestSpec = { seconds: 3, bots: { hero: { expect: "win", minRate: 1, play: (p) => p.hold("Space") } } };
    expect(codes(await playtest(game(half), strict, { seeds: 12 }))).toEqual(["expectation"]);
  });

  it("warns when a playing bot often stalls, or mashing keys is enough to win", async () => {
    const sticky: SystemFn = (w) => {
      w.state.roll ??= w.rng();
      if (w.input.isDown("Space") && w.time > 1 && (w.state.roll as number) < 0.5) over(w, "win");
    };
    const r = await playtest(game(sticky), { seconds: 3, bots: { hero: (p) => p.hold("Space") } }, { seeds: 12 });
    expect(codes(r, "warn")).toEqual(expect.arrayContaining(["stalls", "unproven"]));
    const easy: SystemFn = (w) => void (w.input.isDown("Space") && over(w, "win"));
    expect(codes(await playtest(game(easy), {}, fast), "warn")).toContain("too-easy");
  });

  it("warns about a pile-up of entities, and about controls it cannot drive", async () => {
    const litter: SystemFn = (w) => {
      w.state.held = w.input.isDown("Space");
      for (let i = 0; i < 30 && w.time < 2; i++) {
        w.spawn({ id: `e${w.frame}-${i}`, sprite: { kind: "none" }, size: { w: 1, h: 1 }, position: { x: 0, y: 0 } } as never);
      }
    };
    expect(codes(await playtest(game(litter), { seconds: 3, endless: true }, { seeds: 1 }), "warn")).toContain("many-entities");
    const drag: SystemFn = (w) => void (w.state.n = w.input.activePointers().length);
    expect(codes(await playtest(game(drag), { seconds: 1, endless: true }, fast), "warn")).toContain("drag-only");
  });

  it("clicks on things in a game played with the pointer", async () => {
    const clicker: SystemFn = (w) => {
      if (!w.byId("coin")) w.spawn({ id: "coin", sprite: { kind: "shape", shape: "rect" }, size: { w: 10, h: 10 }, position: { x: 30, y: 30 } } as never);
      for (const t of w.input.taps()) if (w.entityAt(t.x, t.y)) w.state.coins = ((w.state.coins as number) ?? 0) + 1;
      if ((w.state.coins as number) >= 5) over(w, "win");
    };
    const r = await playtest(game(clicker), {}, fast);
    expect(r.input).toEqual({ keys: [], pointer: true });
    expect(r.bots.find((b) => b.bot === "random")).toMatchObject({ outcomes: { win: 4 } });
  });

  it("lets the playtest file start the game and judge the result", async () => {
    const source = game((w) => {
      if (w.input.isDown("KeyG")) w.state.on = true;
      if (w.state.on && w.input.isDown("Space")) w.state.points = 10;
      if (w.time > 2) w.events.emit("gameover", { outcome: "win" }); // announces a win whoever won
    });
    const spec: PlaytestSpec = {
      start: (p) => (p.press("KeyG"), p.world.state.on === true),
      outcome: (w) => ((w.state.points as number) >= 10 ? "win" : null),
      bots: { hero: { expect: "win", play: (p) => p.press("Space") } },
    };
    const r = await playtest(source, spec, fast);
    expect(codes(r)).toEqual([]);
    expect(r.bots.find((b) => b.bot === "idle")).toMatchObject({ outcomes: { end: 4, win: 0 } });
  });

  it("reads a result the game leaves in world.state", async () => {
    const quiet: SystemFn = (w) => {
      if (w.input.isDown("Space")) w.state.outcome = "win";
      else if (w.time > 1) w.state.gameOver = true;
    };
    const r = await playtest(game(quiet), {}, { ...fast, bot: "idle" });
    expect(r.bots).toMatchObject([{ bot: "idle", outcomes: { end: 4 } }]);
  });

  it("rejects a scene or bot that does not exist, listing the ones that do", async () => {
    await expect(playtest(game(runner), { scene: "lvl" }, fast)).rejects.toThrow(/scene "lvl" does not exist \(scenes: main\)/);
    await expect(playtest(game(runner), {}, { bot: "hero" })).rejects.toThrow(/no bot named "hero" \(bots: idle, random\)/);
  });
});

describe("playtest runs", () => {
  it("gets past a title screen and recognizes the game-over scene", async () => {
    const source: PlaytestSource = {
      ...game(runner, { speed: 50 }),
      scenes: [
        {
          id: "main",
          size: { width: 200, height: 100 },
          entities: [
            {
              id: "go",
              sprite: { kind: "none" },
              size: { w: 200, h: 100 },
              position: { x: 0, y: 0 },
              behaviors: [{ type: "tap-emit", params: { emitOnTap: "begin" } }],
            },
          ],
          systems: [],
          flow: { on: { begin: "play" } },
        },
        { id: "play", entities: [], systems: [{ type: "t", params: {} }], flow: { on: { died: "over" } } },
        { id: "over", entities: [], systems: [], flow: { on: { retry: "play" } } },
      ],
      makeRegistry: () =>
        engine
          .createDefaultRegistry()
          .registerSystem("t", (w) => void ((w.input.isDown("Space") || w.time > 3) && w.events.emit("died")))
          .registerBehavior("tap-emit", (_e, w, p) => void (w.input.clicked() && w.events.emit(p.emitOnTap as string))),
    };
    const r = await playtest(source, {}, fast);
    expect(r.bots.find((b) => b.bot === "idle")).toMatchObject({ outcomes: { end: 4 } });
    expect(r.runs.every((x) => x.scene === "over")).toBe(true);
  });

  it("lets saved data load, which a loop that never yields would block", async () => {
    const loads: SystemFn = (w, _p, _dt, scratch = {}) => {
      if (!scratch.asked) {
        scratch.asked = true;
        void w.storage.get("best").then(() => void (w.state.loaded = true));
      }
      if (w.state.loaded && (w.input.isDown("Space") || w.time > 2)) over(w, "lose");
    };
    expect((await playtest(game(loads), {}, fast)).bots[0]).toMatchObject({ bot: "idle", outcomes: { lose: 4 } });
  });

  it("gives the same results every time, and a recording that replays the run", async () => {
    const noisy: SystemFn = (w) => {
      w.state.x = ((w.state.x as number) ?? 0) + w.rng() + w.input.axis(["ArrowLeft"], ["ArrowRight"]);
      if ((w.state.x as number) > 100) over(w, "win");
    };
    const a = await playtest(game(noisy), {}, fast);
    const b = await playtest(game(noisy), {}, fast);
    expect(b.runs).toEqual(a.runs);

    const traced = await traceRun(game(noisy), {}, "random", 3);
    expect(traced.result).toEqual(a.runs.find((r) => r.bot === "random" && r.seed === 3));
    const replay = engine.createReplay(
      engine.createGame(game(noisy) as never, { seed: 3, registry: game(noisy).makeRegistry!() }),
      JSON.parse(JSON.stringify(traced.recording)),
    );
    while (!replay.done) replay.step();
    expect(replay.game.world.state.x).toBe(traced.result.state.x);
    expect(traced.trace.at(-1)).toMatchObject({ kind: "end", text: "win" });
  });

  it("reports honestly when the time budget runs out", async () => {
    const r = await playtest(game(runner, { speed: 1 }), {}, { seeds: 500, budgetMs: 30 });
    expect(r.truncated).toBe(true);
    expect(r.runs.length).toBeLessThan(1000);
  });
});

describe("withConfig", () => {
  it("replaces a dotted key without touching the original, and rejects unknown keys", () => {
    const config = { enemy: { speed: 1 } };
    expect(withConfig(config, "enemy.speed", 9)).toEqual({ enemy: { speed: 9 } });
    expect(config.enemy.speed).toBe(1);
    expect(() => withConfig(config, "enemy.sped", 9)).toThrow(/no "enemy.sped"/);
    expect(() => withConfig(config, "foe.speed", 9)).toThrow(/no "foe.speed"/);
  });
});

/**
 * The command end to end, as its own process: it loads a game's TypeScript through Node module hooks,
 * which cannot be exercised inside vitest's own module loader. Needs the built package.
 */
const bin = path.resolve(__dirname, "..", "bin", "gitcade.mjs");
const built = fs.existsSync(path.resolve(__dirname, "..", "dist", "playtest", "index.js"));

describe.skipIf(!built)("gitcade playtest", () => {
  let dir: string;
  const cli = (...args: string[]) => spawnSync(process.execPath, [bin, "playtest", ...args], { encoding: "utf8" });

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-playtest-"));
    fs.mkdirSync(path.join(dir, "src", "scenes"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "custom-behaviors"), { recursive: true });
    const write = (f: string, s: string): void => fs.writeFileSync(path.join(dir, f), s);
    write("game.json", JSON.stringify(manifest));
    write("config.json", JSON.stringify({ speed: 50 }));
    write("src/scenes/main.json", JSON.stringify({ id: "main", entities: [], systems: [{ type: "run", params: {} }] }));
    write("src/custom-behaviors/keys.ts", 'export enum Keys { Go = "ArrowRight" }');
    // Written the way a bundler accepts and plain Node does not: a type imported without `type`, a
    // `.js` import of a `.ts` file, an enum, and a JSON import.
    write(
      "src/custom-behaviors/index.ts",
      `import { World, Registry } from "@gitcade/sdk";
       import { Keys } from "./keys.js";
       import config from "../../config.json";
       export function registerCustomBehaviors(r: Registry): void {
         r.registerSystem("run", (w: World, _p, dt) => {
           w.state.x = ((w.state.x as number) ?? 0) + (w.input.isDown(Keys.Go) ? (w.cfg("speed") as number) * dt : 0);
           if ((w.state.x as number) > config.speed) w.events.emit("gameover", { outcome: "win" });
         });
       }`,
    );
    write(
      "playtest.ts",
      `import { definePlaytest } from "@gitcade/sdk/playtest";
       export default definePlaytest({ seconds: 10, seeds: 3, bots: { go: { expect: "win", play: (p) => p.hold("ArrowRight") } } });`,
    );
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("plays a TypeScript game that has nothing installed", () => {
    const r = cli(dir);
    expect(r.stderr).toBe("");
    expect(r.stdout).toMatch(/go\s+3 win/);
    expect(r.status).toBe(0);
  });

  it("sweeps a setting, traces a run, and saves its recording", () => {
    const sweep = cli(dir, "--sweep", "speed=50,1", "--bot", "go", "--json");
    const rows = JSON.parse(sweep.stdout) as Array<{ speed: number; bots: Array<{ outcomes: { win: number } }> }>;
    expect(rows.map((x) => [x.speed, x.bots[0]!.outcomes.win])).toEqual([[50, 3], [1, 0]]);

    const file = path.join(dir, "run.json");
    const trace = cli(dir, "--bot", "go", "--seed", "2", "--record", file);
    expect(trace.stdout).toMatch(/go, seed 2: win after/);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ seed: 2, sceneId: "main" });
  });

  it("exits 2 on a mistyped option or a game with missing code, and says which", () => {
    expect(cli(dir, "--seedz", "3")).toMatchObject({ status: 2, stderr: expect.stringMatching(/unknown option --seedz/) });
    const scene = path.join(dir, "src", "scenes", "main.json");
    const before = fs.readFileSync(scene, "utf8");
    fs.writeFileSync(scene, before.replace('"run"', '"rnu"'));
    expect(cli(dir)).toMatchObject({ status: 2, stderr: expect.stringMatching(/no code is registered for system "rnu"/) });
    fs.writeFileSync(scene, before);
  });
});
