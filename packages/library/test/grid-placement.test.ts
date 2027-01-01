import { describe, it, expect } from "vitest";
import { Game, type Scene } from "@gitcade/sdk";
import { createLibraryRegistry } from "../src/registry.js";
import { randomFreeCell, snapToGrid } from "../src/util.js";
import { makeWorld, makeEntity } from "./helpers.js";

/** Local mulberry32 (the helper's is not exported by name to tests that need a seed). */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// ---------------------------------------------------------------------------
// free-cell placement helpers (deterministic via world.rng)
// ---------------------------------------------------------------------------
describe("randomFreeCell / snapToGrid", () => {
  it("snaps a point to its cell center", () => {
    expect(snapToGrid(75, 75, 50)).toEqual({ x: 75, y: 75 });
    expect(snapToGrid(10, 10, 50)).toEqual({ x: 25, y: 25 });
  });

  it("never returns an occupied cell and is deterministic for a fixed seed", () => {
    const world = makeWorld({ bounds: { width: 100, height: 100 }, seed: 7 });
    // Occupy the cell whose center is (10,10) with a tagged entity.
    makeEntity(world, { id: "occ", x: 4, y: 4, w: 12, h: 12, tags: ["body"] }); // center 10,10
    const a = randomFreeCell(world, { tileSize: 20, occupiedTag: "body" });
    expect(a).not.toBeNull();
    expect(a).not.toEqual({ x: 10, y: 10 }); // excluded — occupied

    // Same seed ⇒ same sequence (deterministic replay).
    const world2 = makeWorld({ bounds: { width: 100, height: 100 }, seed: 7 });
    makeEntity(world2, { id: "occ", x: 4, y: 4, w: 12, h: 12, tags: ["body"] });
    const b = randomFreeCell(world2, { tileSize: 20, occupiedTag: "body" });
    expect(b).toEqual(a);
  });

  it("excludes cells of extra excludeTags entities and explicit excludeCells", () => {
    // 4x4 grid @ ts20 on a 80x80 world = 16 cells; occupy almost all, leave one free,
    // then exclude that one via a marker tag → null (proves the marker blocked it).
    const world = makeWorld({ bounds: { width: 80, height: 80 }, seed: 3 });
    let free: { x: number; y: number } | null = null;
    // Fill 15 of 16 cells with "body"; track the single free cell center.
    const centers: Array<[number, number]> = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) centers.push([c * 20 + 10, r * 20 + 10]);
    const freeCenter = centers[5]!; // arbitrary free cell
    for (const [cx, cy] of centers) {
      if (cx === freeCenter[0] && cy === freeCenter[1]) continue;
      makeEntity(world, { id: `b${cx}-${cy}`, x: cx - 6, y: cy - 6, w: 12, h: 12, tags: ["body"] });
    }
    free = randomFreeCell(world, { tileSize: 20, occupiedTag: "body" });
    expect(free).toEqual({ x: freeCenter[0], y: freeCenter[1] }); // the one open cell

    // Now mark the free cell with a "marker"-tagged entity and exclude it.
    makeEntity(world, { id: "marker", x: freeCenter[0] - 4, y: freeCenter[1] - 4, w: 8, h: 8, tags: ["marker"] });
    expect(randomFreeCell(world, { tileSize: 20, occupiedTag: "body", excludeTags: ["marker"] })).toBeNull();
    // Same via explicit excludeCells.
    expect(
      randomFreeCell(world, { tileSize: 20, occupiedTag: "body", excludeCells: [{ x: freeCenter[0], y: freeCenter[1] }] }),
    ).toBeNull();
  });

  it("returns null when every cell is occupied", () => {
    const world = makeWorld({ bounds: { width: 40, height: 40 }, seed: 1 }); // 2x2 grid @ ts20
    for (const [i, c] of [[10, 10], [30, 10], [10, 30], [30, 30]].entries()) {
      makeEntity(world, { id: `o${i}`, x: c[0] - 6, y: c[1] - 6, w: 12, h: 12, tags: ["body"] });
    }
    expect(randomFreeCell(world, { tileSize: 20, occupiedTag: "body" })).toBeNull();
  });
});


// ---------------------------------------------------------------------------
// wave-spawner placement:"free-cell" scatters across distinct cells
// ---------------------------------------------------------------------------
describe("wave-spawner placement:free-cell", () => {
  it("scatters spawns across distinct, non-overlapping cells", () => {
    const proto = {
      id: "e",
      sprite: { kind: "shape", shape: "rect", color: "#bb9af7" },
      size: { w: 12, h: 12 },
      position: { x: 100, y: 75 },
      behaviors: [],
      tags: ["spawned"],
    };
    const scene: Scene = {
      id: "main",
      size: { width: 200, height: 150 },
      entities: [],
      systems: [
        {
          type: "wave-spawner",
          params: {
            prototype: proto,
            interval: 0.1,
            waveSize: 5,
            waveDelay: 0.1,
            maxWaves: 0,
            advanceOnClear: false,
            countTag: "spawned",
            placement: "free-cell",
            tileSize: 20,
            occupiedTag: "spawned",
          },
        },
      ],
    } as unknown as Scene;
    const game = new Game({ scenes: [scene], config: {}, canvas: null, registry: createLibraryRegistry(), rng: mulberry(99) });
    game.stepFrames(90);
    const centers = game.world.query("spawned").map((e) => `${e.cx},${e.cy}`);
    expect(centers.length).toBeGreaterThan(3);
    expect(new Set(centers).size).toBe(centers.length); // all distinct cells
    // All in bounds.
    for (const e of game.world.query("spawned")) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.y).toBeGreaterThanOrEqual(0);
      expect(e.x + e.w).toBeLessThanOrEqual(200);
      expect(e.y + e.h).toBeLessThanOrEqual(150);
    }
  });
});
