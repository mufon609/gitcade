import { describe, it, expect } from "vitest";
import { World, createDefaultRegistry, type EntityDefInput } from "../src/index.js";

/**
 * 1.14.0 — the two-argument `world.spawn(prototype, overrides)` memoizes the schema parse, and the
 * MEMO must stay pristine: neither the per-spawn overrides nor anything the spawned entity does at
 * runtime may leak back into it. `buildEntity` shares `sprite` with its def by reference and parts
 * mutate sprites at runtime (`hud-bar` writes `sprite.color`), so a cache that hands out — or IS —
 * an aliased object turns "spawn N identical creeps" into "spawn one creep and N drifting copies".
 *
 * Every test here spawns at least twice from ONE prototype object, because the hazard is the
 * miss-then-hit sequence: the in-repo spawners mask it by always passing the same override keys.
 */
function makeWorld(): World {
  return new World({ bounds: { width: 800, height: 600 }, config: {}, registry: createDefaultRegistry() });
}

/** A stable prototype, as a spawner would hold: authored position, state, and a colored sprite. */
function proto(): EntityDefInput {
  return {
    id: "creep",
    sprite: { kind: "shape", shape: "rect", color: "#00ff00" },
    size: { w: 12, h: 12 },
    position: { x: 100, y: 200 },
    tags: ["creep"],
    state: { hp: 3 },
    behaviors: [],
  };
}

describe("world.spawn(prototype, overrides) — the memoized parse stays pristine", () => {
  it("an earlier spawn's position override does not leak into a spawn that omits one", () => {
    const w = makeWorld();
    const p = proto();
    const first = w.spawn(p, { id: "c1", position: { x: 640, y: 8 } });
    expect(first.x).toBe(640);
    // No position override ⇒ the AUTHORED position — not wherever the first spawn happened to land.
    const second = w.spawn(p, { id: "c2" });
    expect(second.x).toBe(100);
    expect(second.y).toBe(200);
  });

  it("an earlier spawn's state override does not leak into later spawns", () => {
    const w = makeWorld();
    const p = proto();
    w.spawn(p, { id: "c1", state: { boosted: true } });
    const second = w.spawn(p, { id: "c2" });
    expect(second.state.boosted).toBeUndefined();
    expect(second.state.hp).toBe(3); // the authored state, untouched
  });

  it("an earlier spawn's id does not become the default for a spawn that omits one", () => {
    const w = makeWorld();
    const p = proto();
    w.spawn(p, { id: "c1", position: { x: 1, y: 2 } });
    const second = w.spawn(p, {});
    expect(second.id).toBe("creep"); // the prototype's own id, not "c1"
  });

  it("runtime sprite mutation on a spawned entity does not bleed into later spawns", () => {
    const w = makeWorld();
    const p = proto();
    const first = w.spawn(p, { id: "c1" });
    // What `hud-bar` does every tick: write the live entity's sprite. Must touch ONLY this entity.
    (first.sprite as { color?: string }).color = "#ff0000";
    const second = w.spawn(p, { id: "c2" });
    expect((second.sprite as { color?: string }).color).toBe("#00ff00");
    expect(second.sprite).not.toBe(first.sprite); // distinct objects, not views of one memo
  });

  it("produces the same entity as the one-argument form", () => {
    const w = makeWorld();
    const p = proto();
    const viaProto = w.spawn(p, { id: "a", position: { x: 5, y: 6 }, state: { hp: 9 } });
    const handBuilt = w.spawn({ ...proto(), id: "a2", position: { x: 5, y: 6 }, state: { hp: 9 } });
    expect(viaProto.x).toBe(handBuilt.x);
    expect(viaProto.y).toBe(handBuilt.y);
    expect(viaProto.w).toBe(handBuilt.w);
    expect(viaProto.sprite).toEqual(handBuilt.sprite);
    expect(viaProto.state).toEqual(handBuilt.state);
  });
});
