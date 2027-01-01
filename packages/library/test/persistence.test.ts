import { describe, it, expect } from "vitest";
import { Game, type Scene } from "@gitcade/sdk";
import { createLibraryRegistry } from "../src/registry.js";
import { currency } from "../src/systems/index.js";
import { makeWorld } from "./helpers.js";



// ---------------------------------------------------------------------------
// persistence round-trip through the storage bridge
// ---------------------------------------------------------------------------
describe("persistence system", () => {
  it("saves declared keys on change and restores them on a fresh world (live value wins)", async () => {
    const scene: Scene = {
      id: "main",
      size: { width: 100, height: 100 },
      entities: [],
      systems: [{ type: "persistence", params: {} }],
    } as unknown as Scene;
    const persist = { keys: ["best"], slot: "save", everySeconds: 0 };

    // Run 1 — set the persisted key, let the system flush it to storage.
    const g1 = new Game({ scenes: [scene], config: {}, canvas: null, persist, registry: createLibraryRegistry() });
    g1.world.state.best = 4242;
    g1.world.state.scratch = 7; // not declared → never persisted
    g1.stepFrames(3);
    // The save is fire-and-forget; flush the microtask queue.
    await Promise.resolve();
    expect(await g1.world.storage.get("save")).toEqual({ best: 4242 });

    // Run 2 — a NEW game sharing the same storage adapter restores "best".
    const g2 = new Game({ scenes: [scene], config: {}, canvas: null, persist, storage: g1.world.storage, registry: createLibraryRegistry() });
    expect(g2.world.state.best).toBeUndefined();
    g2.stepFrames(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(g2.world.state.best).toBe(4242); // restored
    expect("scratch" in g2.world.state).toBe(false); // never persisted
  });
});


// ---------------------------------------------------------------------------
// a persisted, system-SEEDED key restores authoritatively
//   even when `currency` would seed it synchronously on the SAME scene.
//   `persistence` claims the key, `currency` defers its seed while the load
//   is in flight, the restore wins. No title-scene workaround needed.
// ---------------------------------------------------------------------------
describe("persistence vs currency seeding race", () => {
  // Flush the .then→.catch→.finally microtask chain the load promise schedules.
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  // persistence is ORDERED FIRST so it claims the key before currency runs.
  const raceScene: Scene = {
    id: "play",
    size: { width: 100, height: 100 },
    entities: [],
    systems: [
      { type: "persistence", params: {} },
      { type: "currency", params: { currencyKey: "coins", startAmount: 0 } },
    ],
  } as unknown as Scene;
  const persist = { keys: ["coins"], slot: "save", everySeconds: 0 };

  it("a saved balance survives a reboot of the SAME (seeding) scene", async () => {
    // Run 1 — earn coins, let persistence flush.
    const g1 = new Game({ scenes: [raceScene], config: {}, canvas: null, persist, registry: createLibraryRegistry() });
    g1.stepFrames(1);
    await flush();
    g1.world.state.coins = 12345; // simulate gameplay earnings
    g1.stepFrames(1);
    await Promise.resolve();
    expect(await g1.world.storage.get("save")).toEqual({ coins: 12345 });

    // Run 2 — fresh world, SAME scene (currency present), SAME storage.
    const g2 = new Game({ scenes: [raceScene], config: {}, canvas: null, persist, storage: g1.world.storage, registry: createLibraryRegistry() });
    // Tick 1: persistence claims `coins`; currency sees it pending and DEFERS its
    // seed (no `coins: 0` clobber).
    g2.stepFrames(1);
    expect(g2.world.isPersistPending("coins")).toBe(true); // claimed, load not yet resolved
    expect("coins" in g2.world.state).toBe(false); // seed deferred — NOT 0
    // Load resolves → restore writes the saved balance, claim releases.
    await flush();
    expect(g2.world.state.coins).toBe(12345); // restored, authoritative
    expect(g2.world.isPersistPending("coins")).toBe(false);
    // Subsequent ticks: currency no longer seeds (key present), value stands.
    g2.stepFrames(2);
    expect(g2.world.state.coins).toBe(12345);
  });

  it("with NO saved value, the seed still fires after the load resolves (additivity)", async () => {
    const g = new Game({ scenes: [raceScene], config: {}, canvas: null, persist, registry: createLibraryRegistry() });
    g.stepFrames(1);
    expect("coins" in g.world.state).toBe(false); // deferred while claimed
    await flush(); // empty load resolves, claim releases
    g.stepFrames(1);
    expect(g.world.state.coins).toBe(0); // currency now seeds startAmount normally
  });

  it("currency alone (no persistence claiming) seeds on tick 1", () => {
    const w = makeWorld();
    currency(w, { currencyKey: "gold", startAmount: 50 }, 1 / 60);
    expect(w.state.gold).toBe(50); // no claim ⇒ immediate seed (additive no-op of the check)
  });
});


// ---------------------------------------------------------------------------
// Idle Clicker offline-credit ordering: a HOST-SIDE writer that
// adds earnings-while-away must defer on the SAME persist claim the seed systems
// use, so it lands AFTER the async restore — never racing a fixed timer that the
// restore can overwrite (a naive `setTimeout(credit, 60)` silently lost coins
// whenever the bridge round-trip took longer than 60ms).
// ---------------------------------------------------------------------------
describe("offline-credit ordering vs the persistence restore", () => {
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const scene: Scene = {
    id: "play",
    size: { width: 100, height: 100 },
    entities: [],
    systems: [
      { type: "persistence", params: {} },
      { type: "currency", params: { currencyKey: "coins", startAmount: 0 } },
    ],
  } as unknown as Scene;
  const persist = { keys: ["coins", "autoRate", "lastSeen"], slot: "save", everySeconds: 0 };

  const NOW = 1_000_000_000_000;
  const SAVED_COINS = 500;
  const RATE = 10;
  const CAP = 7200;
  const lastSeen = NOW - 3_600_000; // 1h ago
  const gain = Math.floor(RATE * Math.min((NOW - lastSeen) / 1000, CAP)); // 10 * 3600 = 36000

  // Seed a storage that already holds a save with autoRate + an away timestamp.
  async function savedStorage() {
    const seed = new Game({ scenes: [scene], config: {}, canvas: null, persist, registry: createLibraryRegistry() });
    seed.stepFrames(1);
    await flush();
    seed.world.state.coins = SAVED_COINS;
    seed.world.state.autoRate = RATE;
    seed.world.state.lastSeen = lastSeen;
    seed.stepFrames(1);
    await Promise.resolve();
    return seed.world.storage;
  }

  // The exact host poll from idle-clicker main.ts (tryApplyOfflineCredit).
  function makePoll(world: import("@gitcade/sdk").World) {
    let applied = false, sawClaim = false;
    return () => {
      if (applied) return;
      if (world.isPersistPending("coins")) { sawClaim = true; return; }
      if (!sawClaim) return;
      applied = true;
      const rate = (world.state.autoRate as number) ?? 0;
      const ls = world.state.lastSeen;
      if (typeof ls === "number" && rate > 0) {
        const g = Math.floor(rate * Math.min((NOW - ls) / 1000, CAP));
        if (g > 0) world.state.coins = ((world.state.coins as number) ?? 0) + g;
      }
    };
  }

  it("credits on TOP of the restored balance, even when the restore lands late", async () => {
    const storage = await savedStorage();
    const g = new Game({ scenes: [scene], config: {}, canvas: null, persist, storage, registry: createLibraryRegistry() });
    const poll = makePoll(g.world);

    // Frame 1: persistence claims `coins`; the poll sees it pending and DEFERS.
    g.stepFrames(1);
    poll();
    expect(g.world.isPersistPending("coins")).toBe(true);
    expect("coins" in g.world.state).toBe(false); // not credited pre-restore

    // The restore lands (late).
    await flush();
    expect(g.world.state.coins).toBe(SAVED_COINS); // authoritative restore
    expect(g.world.isPersistPending("coins")).toBe(false);

    // Next frame: poll now applies the away-gain ON TOP of the restored balance.
    g.stepFrames(1);
    poll();
    expect(g.world.state.coins).toBe(SAVED_COINS + gain); // 500 + 36000, nothing lost
  });
});
