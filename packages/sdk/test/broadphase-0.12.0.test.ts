import { describe, it, expect } from "vitest";
import { World, Entity, createDefaultRegistry, entitiesOverlap, type Sprite } from "../src/index.js";
import { aabbCollision } from "../src/runtime/systems/aabb-collision.js";

/**
 * 0.12.0 — the uniform-grid broadphase in `aabb-collision`. At scale it replaces the O(n·m)
 * nested loop, but must produce BYTE-IDENTICAL `entity.collisions` (contents AND order) so
 * determinism (replays/validator) is preserved. These tests pin that against an independent
 * naive computation at a pair size well above the grid threshold (256).
 */
const NONE: Sprite = { kind: "none" };

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeWorld(): World {
  return new World({ bounds: { width: 1200, height: 800 }, config: {}, registry: createDefaultRegistry() });
}

function add(world: World, id: string, x: number, y: number, w: number, h: number, tags: string[]): Entity {
  const e = new Entity({ id, x, y, w, h, layer: 0, sprite: NONE, tags });
  world.add(e);
  return e;
}

describe("aabb-collision — uniform-grid broadphase", () => {
  it("is byte-identical to the naive loop for a large DISJOINT-tag pair (a×b)", () => {
    const world = makeWorld();
    const rng = mulberry32(42);
    const N = 200; // 200×200 = 40000 ≫ threshold → grid path
    for (let i = 0; i < N; i++) add(world, `a${i}`, rng() * 1180, rng() * 780, 16 + rng() * 24, 16 + rng() * 24, ["a"]);
    for (let i = 0; i < N; i++) add(world, `b${i}`, rng() * 1180, rng() * 780, 16 + rng() * 24, 16 + rng() * 24, ["b"]);
    const as = world.query("a");
    const bs = world.query("b");
    expect(as.length * bs.length).toBeGreaterThan(256); // grid engaged

    // Independent naive reference — the EXACT order the nested loop yields (a→bs in bs-order; b→as in as-order).
    const expA = as.map((ea) => bs.filter((eb) => entitiesOverlap(ea, eb)).map((eb) => eb.id));
    const expB = bs.map((eb) => as.filter((ea) => entitiesOverlap(ea, eb)).map((ea) => ea.id));
    expect(expA.some((arr) => arr.length > 0)).toBe(true); // the scenario actually has overlaps

    aabbCollision(world, { pairs: [["a", "b"]] }, 1 / 60);
    as.forEach((ea, i) => expect(ea.collisions.map((e) => e.id)).toEqual(expA[i]));
    bs.forEach((eb, i) => expect(eb.collisions.map((e) => e.id)).toEqual(expB[i]));
  });

  it("is byte-identical for a large SELF-pair (same tag, ascending-index order)", () => {
    const world = makeWorld();
    const rng = mulberry32(7);
    const balls: Entity[] = [];
    for (let i = 0; i < 200; i++) balls.push(add(world, `x${i}`, rng() * 1180, rng() * 780, 16 + rng() * 16, 16 + rng() * 16, ["x"]));
    const expected = balls.map((e) => balls.filter((o) => o !== e && entitiesOverlap(e, o)).map((o) => o.id));
    expect(expected.some((arr) => arr.length > 0)).toBe(true);
    aabbCollision(world, { pairs: [["x", "x"]] }, 1 / 60);
    balls.forEach((e, i) => expect(e.collisions.map((c) => c.id)).toEqual(expected[i]));
  });

  it("is byte-identical across NEGATIVE coordinates (the packed cell key's bias)", () => {
    // The grid key packs (cx, cy) into one number as `cx * 2^22 + (cy + 2^21)`; the bias is what
    // keeps that injective once a cell row is negative. Entities are spread across all four
    // quadrants of the origin so both cx and cy go negative, which the other cases never do.
    const world = makeWorld();
    const rng = mulberry32(99);
    const es: Entity[] = [];
    for (let i = 0; i < 220; i++) {
      es.push(add(world, `n${i}`, rng() * 1600 - 800, rng() * 1200 - 600, 20 + rng() * 30, 20 + rng() * 30, ["n"]));
    }
    expect(es.some((e) => e.x < 0 && e.y < 0)).toBe(true); // genuinely negative on both axes
    expect(es.length * es.length).toBeGreaterThan(256); // grid engaged
    const expected = es.map((e) => es.filter((o) => o !== e && entitiesOverlap(e, o)).map((o) => o.id));
    expect(expected.some((arr) => arr.length > 0)).toBe(true);
    aabbCollision(world, { pairs: [["n", "n"]] }, 1 / 60);
    es.forEach((e, i) => expect(e.collisions.map((c) => c.id)).toEqual(expected[i]));
  });

  it("is byte-identical across REPEATED ticks (reused scratch buffers stay clean)", () => {
    // The grid, its buckets, the candidate array and the dedupe stamps all persist in the system
    // instance's scratch now. A stale entry leaking between ticks would show up as a wrong or
    // reordered collision list on tick 2+, so run several ticks against the same reference.
    const world = makeWorld();
    const rng = mulberry32(3);
    const es: Entity[] = [];
    for (let i = 0; i < 200; i++) es.push(add(world, `r${i}`, rng() * 1180, rng() * 780, 18 + rng() * 20, 18 + rng() * 20, ["r"]));
    const expected = es.map((e) => es.filter((o) => o !== e && entitiesOverlap(e, o)).map((o) => o.id));
    expect(expected.some((arr) => arr.length > 0)).toBe(true);
    const scratch: Record<string, unknown> = {};
    for (let tick = 0; tick < 5; tick++) {
      es.forEach((e) => (e.collisions.length = 0)); // the world clears these each tick
      aabbCollision(world, { pairs: [["r", "r"]] }, 1 / 60, scratch);
      es.forEach((e, i) => expect(e.collisions.map((c) => c.id), `tick ${tick}`).toEqual(expected[i]));
    }
  });

  it("takes the naive path unchanged below the threshold", () => {
    const world = makeWorld();
    const a1 = add(world, "a1", 0, 0, 20, 20, ["a"]);
    const a2 = add(world, "a2", 10, 10, 20, 20, ["a"]); // overlaps a1
    const a3 = add(world, "a3", 500, 500, 20, 20, ["a"]); // separate
    aabbCollision(world, { pairs: [["a", "a"]] }, 1 / 60);
    expect(a1.collisions.map((e) => e.id)).toEqual(["a2"]);
    expect(a2.collisions.map((e) => e.id)).toEqual(["a1"]);
    expect(a3.collisions).toEqual([]);
  });

  it("completes a 1000-collider self-pair without throwing (grid broadphase at scale)", () => {
    const world = makeWorld();
    const rng = mulberry32(99);
    for (let i = 0; i < 1000; i++) add(world, `p${i}`, rng() * 1180, rng() * 780, 12, 12, ["p"]);
    expect(() => aabbCollision(world, { pairs: [["p", "p"]] }, 1 / 60)).not.toThrow();
  });
});
