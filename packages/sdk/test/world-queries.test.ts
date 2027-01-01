import { describe, it, expect } from "vitest";
import { Game, World, Entity, createDefaultRegistry, type Scene, type Config } from "../src/index.js";

function makeWorld(config: Config = {}): World {
  return new World({ bounds: { width: 800, height: 600 }, config, registry: createDefaultRegistry() });
}


describe("World.entityAt / pick", () => {
  it("returns the topmost entity (by layer then zIndex) under a point, honoring a tag filter", () => {
    const world = makeWorld();
    const lo = new Entity({ id: "lo", x: 100, y: 100, w: 50, h: 50, layer: 0, tags: ["pickable"], sprite: { kind: "none" } });
    const hi = new Entity({ id: "hi", x: 120, y: 120, w: 50, h: 50, layer: 5, tags: ["pickable"], sprite: { kind: "none" } });
    const other = new Entity({ id: "ot", x: 120, y: 120, w: 50, h: 50, layer: 9, tags: ["ui"], sprite: { kind: "none" } });
    world.add(lo);
    world.add(hi);
    world.add(other);
    // Overlap region (130,130): topmost overall is "ot" (layer 9)...
    expect(world.entityAt(130, 130)?.id).toBe("ot");
    // ...but with a tag filter only "pickable" qualify → "hi" (layer 5 > 0).
    expect(world.entityAt(130, 130, "pickable")?.id).toBe("hi");
    expect(world.pick(130, 130, "pickable")?.id).toBe("hi");
    // Outside any box.
    expect(world.entityAt(0, 0)).toBeUndefined();
    // Dead entities are skipped.
    hi.alive = false;
    expect(world.entityAt(130, 130, "pickable")?.id).toBe("lo");
  });
});


// ---------------------------------------------------------------------------
// runtime tilemap query
// ---------------------------------------------------------------------------
describe("tilemap query", () => {
  const tileScene: Scene = {
    id: "main",
    size: { width: 200, height: 150 },
    tilemap: {
      tileSize: 50,
      cols: 4,
      rows: 3,
      tiles: [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0],
      properties: { "0": { buildable: true }, "1": { lane: true, walkable: true, buildable: false } },
    },
    entities: [],
    systems: [],
  } as unknown as Scene;

  it("stores the tilemap on the world and answers tileAt/isBuildable/cellRect", () => {
    const game = new Game({ scenes: [tileScene], config: {}, canvas: null });
    const w = game.world;
    expect(w.tilemap).toBeDefined();
    expect(w.tileAt(75, 75)).toBe(1); // middle row = road
    expect(w.isBuildable(75, 75)).toBe(false); // road not buildable (fixes towers-on-road)
    expect(w.isBuildable(25, 25)).toBe(true); // top row buildable
    expect(w.tileAt(-1, 0)).toBe(-1); // out of bounds
    expect(w.isBuildable(-1, 0)).toBe(false);
    expect(w.cellRect(1, 1)).toEqual({ x: 50, y: 50, w: 50, h: 50 });
  });

  it("is permissive with no tilemap (additivity)", () => {
    const w = makeWorld();
    expect(w.tilemap).toBeUndefined();
    expect(w.tileAt(10, 10)).toBe(-1);
    expect(w.isBuildable(10, 10)).toBe(true); // undecorated scenes stay permissive
  });
});


// ---------------------------------------------------------------------------
// economy assist on World
// ---------------------------------------------------------------------------
describe("world.canAfford / spend", () => {
  it("checks and deducts a numeric balance, no-op when unaffordable", () => {
    const w = makeWorld();
    w.state.gold = 50;
    expect(w.canAfford("gold", 30)).toBe(true);
    expect(w.spend("gold", 30)).toBe(true);
    expect(w.state.gold).toBe(20);
    expect(w.spend("gold", 999)).toBe(false);
    expect(w.state.gold).toBe(20); // unchanged
    expect(w.canAfford("gold", 999)).toBe(false);
  });
});
