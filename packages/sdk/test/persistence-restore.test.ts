import { describe, it, expect } from "vitest";
import { World, createDefaultRegistry } from "../src/index.js";

function makeWorld(): World {
  return new World({ bounds: { width: 800, height: 600 }, config: {}, registry: createDefaultRegistry() });
}

// ── WS①: renderer background.layers + tilemap fallback tint ──────────────────

// ── WS③: validator advisories ───────────────────


// ── WS②: persistence restore signal ──────────────────────────────────
describe("persistence restore signal", () => {
  it("whenRestored resolves when resolvePersistKeys releases the keys", async () => {
    const w = makeWorld();
    let done = false;
    const p = w.whenRestored(["best"]).then(() => (done = true));
    w.claimPersistKeys(["best"]);
    expect(done).toBe(false); // still pending while the load is 'in flight'
    w.resolvePersistKeys(["best"]);
    await p;
    expect(done).toBe(true);
  });

  it("emits a persist-restored event carrying the released keys", () => {
    const w = makeWorld();
    const seen: unknown[] = [];
    w.events.on("persist-restored", (d) => seen.push(d));
    w.resolvePersistKeys(["coins", "best"]);
    expect(seen).toEqual([{ keys: ["coins", "best"] }]);
  });

  it("whenRestored resolves immediately if the keys are already restored", async () => {
    const w = makeWorld();
    w.resolvePersistKeys(["best"]);
    let done = false;
    await w.whenRestored(["best"]).then(() => (done = true));
    expect(done).toBe(true);
  });

  it("only resolves once ALL awaited keys are restored", async () => {
    const w = makeWorld();
    let done = false;
    const p = w.whenRestored(["a", "b"]).then(() => (done = true));
    w.resolvePersistKeys(["a"]);
    await Promise.resolve();
    expect(done).toBe(false); // 'b' still outstanding
    w.resolvePersistKeys(["b"]);
    await p;
    expect(done).toBe(true);
  });

  it("resetPersistTracking resolves a leftover waiter (no hang) and clears the restored set", async () => {
    const w = makeWorld();
    let done = false;
    const p = w.whenRestored(["best"]).then(() => (done = true));
    w.resetPersistTracking(); // scene change with the load still pending
    await p;
    expect(done).toBe(true);
    // restored set cleared → a fresh wait does NOT resolve from the old scene
    let again = false;
    void w.whenRestored(["best"]).then(() => (again = true));
    await Promise.resolve();
    expect(again).toBe(false);
  });
});
