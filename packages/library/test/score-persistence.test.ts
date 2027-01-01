import { describe, it, expect } from "vitest";
import { snapshotWorld, type StorageAdapter } from "@gitcade/sdk";
import { score } from "../src/systems/score.js";
import { makeWorld } from "./helpers.js";

/**
 * `score` must not make the SNAPSHOT depend on IO timing.
 *
 * The engine's load-bearing property is that a run is a pure function of its seed, its per-frame
 * input, and its starting state (see the SDK's `replay.ts`). `world.state` is serialized whole by
 * `snapshotWorld`, so writing a value that arrived from `world.storage` into it mid-run adds a
 * FOURTH input — when the read happened to resolve. Two runs on the same seed and input then
 * diverge, which is exactly what breaks a byte-replay, a ghost race, and a verified speedrun.
 *
 * The conformance harness cannot catch this: its `stepFrames` loop is synchronous and never
 * drains the microtask queue, so the storage promise never lands during a conformance run. These
 * tests drain it deliberately, at two different tick boundaries, and compare snapshots.
 */

const DT = 1 / 60;

/** A storage adapter whose read resolves only when the test says so. */
function deferredStorage(value: unknown): StorageAdapter & { resolveRead: () => Promise<void> } {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((r) => (release = r));
  return {
    async get<T>() {
      await gate;
      return value as T;
    },
    async set() {},
    async remove() {},
    async keys() {
      return [];
    },
    async clear() {},
    async resolveRead() {
      release?.();
      // Two turns: one for the gate, one for the `.then` that writes world.state.
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

/** Step `score` for `ticks`, releasing the storage read after `releaseAfter` ticks. */
async function runWithReadAt(releaseAfter: number, ticks: number, params: Record<string, unknown>) {
  const world = makeWorld();
  const storage = deferredStorage(999);
  (world as unknown as { storage: StorageAdapter }).storage = storage;
  world.state.score = 0;
  for (let t = 0; t < ticks; t++) {
    world.state.score = t * 10;
    score(world, params, DT);
    if (t === releaseAfter) await storage.resolveRead();
  }
  return snapshotWorld(world);
}

describe("score — persistence and the snapshot", () => {
  it("is byte-identical whether the persisted read lands early or late (default: persist off)", async () => {
    const params = { scoreKey: "score", highKey: "highScore", storageKey: "hs" };
    const early = await runWithReadAt(0, 6, params);
    const late = await runWithReadAt(4, 6, params);
    expect(early).toBe(late);
  });

  it("still tracks the running high score with persistence off", async () => {
    const world = makeWorld();
    const params = { scoreKey: "score", highKey: "highScore" };
    world.state.score = 0;
    score(world, params, DT);
    world.state.score = 120;
    score(world, params, DT);
    expect(world.state.highScore).toBe(120);
  });

  it("with persistence on, loads a better stored score and saves each new best once", async () => {
    const world = makeWorld();
    const params = { scoreKey: "score", highKey: "highScore", storageKey: "hs", persist: true };
    await world.storage.set("hs", 100);
    score(world, params, DT);
    await new Promise((r) => setTimeout(r));
    expect(world.state.highScore).toBe(100); // the stored best beats this run's 0

    const saved: unknown[] = [];
    const set = world.storage.set.bind(world.storage);
    world.storage.set = async (key, value) => (saved.push(value), set(key, value));
    for (const now of [50, 120, 120]) {
      world.state.score = now;
      score(world, params, DT);
    }
    expect(world.state.highScore).toBe(120);
    expect(saved).toEqual([120]);
  });

  it("keeps this run's score when the stored best is lower", async () => {
    const world = makeWorld();
    await world.storage.set("hs", 10);
    world.state.score = 30;
    score(world, { scoreKey: "score", highKey: "highScore", storageKey: "hs", persist: true }, DT);
    await new Promise((r) => setTimeout(r));
    expect(world.state.highScore).toBe(30);
  });

  it("never touches storage when persistence is off", async () => {
    const world = makeWorld();
    let reads = 0;
    let writes = 0;
    (world as unknown as { storage: StorageAdapter }).storage = {
      async get<T>() {
        reads++;
        return undefined as T;
      },
      async set() {
        writes++;
      },
      async remove() {},
      async keys() {
        return [];
      },
      async clear() {},
    };
    const params = { scoreKey: "score", highKey: "highScore", storageKey: "hs" };
    world.state.score = 50;
    score(world, params, DT);
    score(world, params, DT);
    await Promise.resolve();
    expect(reads).toBe(0);
    expect(writes).toBe(0);
  });
});
