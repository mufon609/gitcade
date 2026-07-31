import { describe, it, expect } from "vitest";
import {
  createGame,
  createReplay,
  resimulate,
  attachHotReload,
  snapshotWorld,
  type Game,
  type Scene,
} from "../src/index.js";

/**
 * 1.14.0 — hot reload as deterministic RE-SIMULATION.
 *
 * The claim under test is strong, so it is tested as a claim rather than as a feature: reloading
 * changed data mid-session lands on the SAME FRAME with the NEW data applied from tick zero, and the
 * result is byte-identical to having booted the new data and played the same inputs from the start.
 * That equivalence — "the session you would have had" — is the whole proposition, and it is only
 * available because a run here is a pure function of `(seed, entry state, input)`.
 *
 * The other load-bearing property is that a reload is REPEATABLE: the rebuilt game re-records the
 * identical input stream, so the tenth reload of a session is as sound as the first.
 */
const MANIFEST = {
  slug: "hr",
  name: "HR",
  description: "hot reload fixture",
  version: "1.0.0",
  tier: "open" as const,
  engine: "gitcade-sdk" as const,
  entryPoint: "src/scenes/main.json",
  sdkVersion: "1.14.0",
};

/** A scene whose motion is driven entirely by `$cfg.speed`, so a config edit is observable. */
function scene(): Scene {
  return {
    id: "main",
    entities: [
      {
        id: "hero",
        sprite: { kind: "shape", shape: "rect", color: "#fff" },
        size: { w: 10, h: 10 },
        position: { x: 0, y: 0 },
        behaviors: [
          { type: "keyboard-axis", params: { axis: "x", neg: ["ArrowLeft"], pos: ["ArrowRight"], speed: "$cfg.speed" } },
          { type: "velocity", params: {} },
        ],
      },
    ],
    systems: [],
  } as unknown as Scene;
}

const build = (speed: number): Game =>
  createGame({ manifest: MANIFEST, config: { speed }, scenes: [scene()] }, { seed: 7, record: true });

/** Drive a scripted session: hold right, release, hold left — the same script every time. */
function play(game: Game, frames: number, from = 0): void {
  for (let f = from; f < from + frames; f++) {
    if (f === 5) game.world.input.setKey("ArrowRight", true);
    if (f === 20) game.world.input.setKey("ArrowRight", false);
    if (f === 25) game.world.input.setKey("ArrowLeft", true);
    game.update(1 / 60);
  }
}

const heroX = (g: Game): number => g.world.entities[0].x;

describe("hot reload — re-simulation lands the session on the new data", () => {
  it("is EQUIVALENT to having booted the new data and played the same inputs from the start", () => {
    // Live session on the old data.
    const live = build(100);
    play(live, 40);

    // Edit `speed`, rebuild, replay the recorded input into it.
    const reloaded = build(250);
    const report = resimulate(live, reloaded);
    expect(report.frames).toBe(40);
    expect(report.complete).toBe(true);

    // The ground truth: a game that had the new data from tick 0 and took the same inputs.
    const fromScratch = build(250);
    play(fromScratch, 40);

    expect(snapshotWorld(reloaded.world)).toBe(snapshotWorld(fromScratch.world));
    expect(heroX(reloaded)).toBe(heroX(fromScratch));
    // And the edit really did take — this is not equivalence by doing nothing.
    expect(heroX(reloaded)).not.toBe(heroX(live));
    expect(report.identical).toBe(false);
  });

  it("keeps your place: the reloaded session is on the same frame, not restarted", () => {
    const live = build(100);
    play(live, 40);
    const reloaded = build(250);
    resimulate(live, reloaded);
    expect(reloaded.world.frame).toBe(live.world.frame);
    expect(reloaded.getRecording().frameCount).toBe(40);
  });

  it("REPEATS without drift — reload after reload after reload", () => {
    // The property that makes this usable rather than a party trick: each rebuilt game re-records
    // the same stream, so it is itself reloadable. Ten reloads, then compare against from-scratch.
    let game = build(100);
    play(game, 40);
    for (let i = 0; i < 10; i++) {
      const next = build(250);
      resimulate(game, next);
      game = next;
    }
    const fromScratch = build(250);
    play(fromScratch, 40);
    expect(snapshotWorld(game.world)).toBe(snapshotWorld(fromScratch.world));
  });

  it("play CONTINUES after a reload, and the continued session reloads correctly too", () => {
    const live = build(100);
    play(live, 40);
    const reloaded = build(250);
    resimulate(live, reloaded);

    // Keep playing on the reloaded game — the recording must append, not restart.
    play(reloaded, 20, 40);
    expect(reloaded.getRecording().frameCount).toBe(60);

    // Reload again mid-session; still equivalent to a from-scratch run of the whole 60 frames.
    const again = build(250);
    resimulate(reloaded, again);
    const fromScratch = build(250);
    play(fromScratch, 60);
    expect(snapshotWorld(again.world)).toBe(snapshotWorld(fromScratch.world));
  });

  it("reports `identical` when an edit changed nothing the simulation can see", () => {
    const live = build(100);
    play(live, 30);
    const cosmetic = createGame(
      // Same numbers, different sprite colour — render-only, so the sim must be untouched.
      { manifest: MANIFEST, config: { speed: 100 }, scenes: [{ ...scene(), entities: [{ ...scene().entities[0], sprite: { kind: "shape", shape: "rect", color: "#ff0000" } }] } as unknown as Scene] },
      { seed: 7, record: true },
    );
    expect(resimulate(live, cosmetic).identical).toBe(true);
  });

  it("does NOT restore the recorded entry state — the new data's start state wins", () => {
    // The teeth for `restoreEntry: false`. A replay reinstates the old run's starting `world.state`;
    // a reload must not, or an edit to the starting state is silently undone by the reload itself.
    const live = build(100);
    live.world.state.tuning = "old";
    play(live, 10);
    const rec = live.getRecording();
    expect(rec.entryState?.tuning).toBe("old"); // frame 0 captures at the TOP of the first update

    // Replay semantics: reproduce the past run, so its starting state is reinstated.
    const withRestore = build(100);
    withRestore.world.state.tuning = "new";
    const r1 = createReplay(withRestore, rec);
    while (!r1.done) r1.step();
    expect(withRestore.world.state.tuning).toBe("old");

    // Reload semantics: keep the NEW data's starting state. Without this, editing a starting value
    // and reloading would silently reinstate the old one — the reload undoing the very edit.
    const reload = build(100);
    reload.world.state.tuning = "new";
    const r2 = createReplay(reload, rec, { restoreEntry: false });
    while (!r2.done) r2.step();
    expect(reload.world.state.tuning).toBe("new");
  });

  it("honors a frame cap instead of appearing to hang on a long session", () => {
    const live = build(100);
    play(live, 40);
    const next = build(100);
    const report = resimulate(live, next, { maxFrames: 12 });
    expect(report.frames).toBe(12);
    expect(report.recorded).toBe(40);
    expect(report.complete).toBe(false);
  });

  it("a session that never ticked reloads to a fresh boot rather than throwing", () => {
    const live = build(100);
    const next = build(250);
    const report = resimulate(live, next);
    expect(report.frames).toBe(0);
    expect(report.complete).toBe(true);
    expect(next.world.frame).toBe(0);
  });
});

describe("attachHotReload — the session handle", () => {
  /** Headless: `start()` throws with no rAF, so drive the handle's games directly. */
  function headlessHandle(speedRef: { value: number }, disposed: Game[]) {
    let built = 0;
    // `start()` needs requestAnimationFrame; stub it so the handle is exercisable in Node.
    const g = globalThis as unknown as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
    g.requestAnimationFrame = () => 0;
    g.cancelAnimationFrame = () => undefined;
    const handle = attachHotReload({
      build: () => {
        built++;
        return build(speedRef.value);
      },
      dispose: (game) => disposed.push(game),
    });
    return { handle, builds: () => built };
  }

  it("swaps the game, disposes the old host wiring, and keeps the frame", () => {
    const speed = { value: 100 };
    const disposed: Game[] = [];
    const { handle, builds } = headlessHandle(speed, disposed);
    const first = handle.current();
    play(first, 40);

    speed.value = 250; // the "edit"
    const report = handle.reload();

    expect(report.frames).toBe(40);
    expect(builds()).toBe(2);
    expect(handle.current()).not.toBe(first);
    expect(handle.current().world.frame).toBe(40);
    expect(disposed).toEqual([first]); // the outgoing game's wiring was torn down exactly once
  });

  it("reports each reload through onReload", () => {
    const g = globalThis as unknown as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
    g.requestAnimationFrame = () => 0;
    g.cancelAnimationFrame = () => undefined;
    const seen: number[] = [];
    const handle = attachHotReload({ build: () => build(100), onReload: (r) => seen.push(r.frames) });
    play(handle.current(), 15);
    handle.reload();
    handle.reload();
    expect(seen).toEqual([15, 15]);
    handle.stop();
  });
});
