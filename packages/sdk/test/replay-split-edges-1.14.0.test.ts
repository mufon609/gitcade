import { describe, it, expect } from "vitest";
import {
  Game,
  SceneSchema,
  createDefaultRegistry,
  snapshotWorld,
  createReplay,
  type Registry,
  type BehaviorFn,
  type RunRecording,
} from "../src/index.js";

/**
 * 1.14.0 — SPLIT-EDGE tap recording. A real click is TWO sim-visible edges on DIFFERENT ticks: the
 * press (`justPressed`) and, some ticks later, the release (`justReleased`/`taps` — what the library
 * `tap-emit` fires on). The recorder previously captured only the press, and replay's `tap()`
 * re-injected press+release on one tick — so a run whose sim read the release edge replayed EARLY
 * and broke byte-identity. Now the recorder captures `taps` (presses) and `rels` (releases)
 * separately, stamps `splitEdges: true`, and the replay driver re-injects each edge on its own tick
 * via `Input.tap(x, y, "press" | "release")`. A legacy recording (no `splitEdges`) replays exactly
 * as before (each tap as the one-tick press+release pair).
 */

// --- A toy behavior that reads BOTH edges, so each edge's TICK reaches the snapshot. -------------
/** presses/releases → distinct snapshotted state counters + a per-edge position nudge. */
const edgeCounter: BehaviorFn = (e, world) => {
  const p = world.input.justPressed().length;
  const r = world.input.justReleased().length;
  if (p > 0) {
    world.state.presses = ((world.state.presses as number) ?? 0) + p;
    e.x += 3;
  }
  if (r > 0) {
    world.state.releases = ((world.state.releases as number) ?? 0) + r;
    e.y += 7;
  }
};

function toyRegistry(): Registry {
  const r = createDefaultRegistry();
  r.registerBehavior("toy-edge-counter", edgeCounter);
  return r;
}

function edgeScene() {
  return {
    id: "s",
    size: { width: 300, height: 300 },
    entities: [
      {
        id: "p",
        sprite: { kind: "none" },
        size: { w: 8, h: 8 },
        position: { x: 100, y: 100 },
        behaviors: [{ type: "toy-edge-counter", params: {} }],
      },
    ],
    systems: [],
  };
}

function makeGame(opts: { seed?: number; record?: boolean } = {}): Game {
  const scene = SceneSchema.parse(edgeScene());
  return new Game({ scenes: [scene], config: {}, registry: toyRegistry(), canvas: null, ...opts });
}

/**
 * Drive `g` for `n` ticks, injecting a REAL-click-shaped pointer interaction: a press edge on tick
 * `pressAt` and its release edge on tick `releaseAt` (what the DOM listeners produce for an actual
 * click held across ticks — the single-edge `tap(x, y, edge)` form scripts it headless).
 */
function driveClick(g: Game, n: number, pressAt: number, releaseAt: number): string[] {
  const snaps: string[] = [];
  for (let f = 0; f < n; f++) {
    if (f === pressAt) g.world.input.tap(40, 60, "press");
    if (f === releaseAt) g.world.input.tap(42, 58, "release");
    g.stepFrames(1);
    snaps.push(snapshotWorld(g.world));
  }
  return snaps;
}

describe("split-edge recording — a real click's release replays on its OWN tick", () => {
  it("records presses and releases on their captured ticks and replays byte-for-byte", () => {
    const SEED = 0xed6e;
    const N = 20;

    const recGame = makeGame({ seed: SEED, record: true });
    const origSnaps = driveClick(recGame, N, 3, 9); // press tick 3, release tick 9 — a held click
    const rec = recGame.getRecording();

    // Encoding: the press and the release are captured on DIFFERENT sparse frames.
    expect(rec.splitEdges).toBe(true);
    const pressFrame = rec.frames.find((fr) => fr.taps && fr.taps.length > 0);
    const relFrame = rec.frames.find((fr) => fr.rels && fr.rels.length > 0);
    expect(pressFrame?.f).toBe(3);
    expect(pressFrame?.rels).toBeUndefined(); // no release that tick
    expect(relFrame?.f).toBe(9);
    expect(relFrame?.taps).toBeUndefined(); // no press that tick

    // Replay: byte-for-byte per-tick identity — the release-driven state flips at tick 9, not 3.
    const replay = createReplay(makeGame({ seed: SEED }), rec);
    const replaySnaps: string[] = [];
    while (!replay.done) {
      replay.step();
      replaySnaps.push(snapshotWorld(replay.game.world));
    }
    expect(replaySnaps).toEqual(origSnaps);
    expect(replay.game.world.state.presses).toBe(1);
    expect(replay.game.world.state.releases).toBe(1);
  });

  it("a scripted one-tick tap (both edges) still records and replays identically", () => {
    const SEED = 0xed6f;
    const N = 12;

    const recGame = makeGame({ seed: SEED, record: true });
    const origSnaps: string[] = [];
    for (let f = 0; f < N; f++) {
      if (f === 4) recGame.world.input.tap(40, 60); // legacy discrete tap — both edges, one tick
      recGame.stepFrames(1);
      origSnaps.push(snapshotWorld(recGame.world));
    }
    const rec = recGame.getRecording();
    const frame = rec.frames.find((fr) => fr.taps || fr.rels);
    expect(frame?.f).toBe(4);
    expect(frame?.taps).toEqual([{ x: 40, y: 60 }]); // press…
    expect(frame?.rels).toEqual([{ x: 40, y: 60 }]); // …and release, same tick — as injected

    const replay = createReplay(makeGame({ seed: SEED }), rec);
    const replaySnaps: string[] = [];
    while (!replay.done) {
      replay.step();
      replaySnaps.push(snapshotWorld(replay.game.world));
    }
    expect(replaySnaps).toEqual(origSnaps);
  });

  it("a LEGACY recording (no splitEdges) replays each tap as the one-tick press+release pair", () => {
    const SEED = 0xed70;
    // Hand-build a legacy-shaped recording: one tap frame, no splitEdges marker.
    const legacy: RunRecording = {
      schemaVersion: 1,
      sceneId: "s",
      seed: SEED,
      fixedDt: 1 / 60,
      frameCount: 8,
      frames: [{ f: 0, keys: [] }, { f: 5, taps: [{ x: 40, y: 60 }] }],
    };
    const replay = createReplay(makeGame({ seed: SEED }), legacy);
    while (!replay.done) replay.step();
    // Legacy semantics: the single tap delivered BOTH edges on tick 5.
    expect(replay.game.world.state.presses).toBe(1);
    expect(replay.game.world.state.releases).toBe(1);
  });
});
