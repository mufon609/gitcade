import { describe, it, expect } from "vitest";
import { scaleByState } from "../src/behaviors/index.js";
import { makeWorld, makeEntity } from "./helpers.js";



// ---------------------------------------------------------------------------
// #8 — scale-by-state: ramp a live field by a world.state level counter.
//   Generalizes Helicopter `scroll-ramp` (set velocity) and Survival Arena
//   `swarm-scale` (multiply velocity + one-time hp bump).
// ---------------------------------------------------------------------------
describe("scale-by-state behavior", () => {
  it("'set' velocity ramps scroll speed from baseX/baseY by the level (Helicopter scroll-ramp)", () => {
    const world = makeWorld();
    world.state.level = 3;
    const e = makeEntity(world, { id: "scroller", x: 0, y: 0, w: 10, h: 10 });
    const params = { levelKey: "level", perLevel: 0.5, target: "velocity", mode: "set", baseX: -100, baseY: 0 };
    scaleByState(e, world, params as any, 1 / 60);
    // factor = 1 + 0.5*(3-1) = 2 ⇒ vx = -100 * 2
    expect(e.vx).toBe(-200);
    expect(e.vy).toBe(0);
    // 'set' forces base*factor each tick — it does NOT compound.
    scaleByState(e, world, params as any, 1 / 60);
    expect(e.vx).toBe(-200);
  });

  it("'multiply' rescales the live velocity another behavior set this frame (Survival speed)", () => {
    const world = makeWorld();
    world.state.level = 4; // factor = 1 + 0.25*3 = 1.75
    const e = makeEntity(world, { id: "enemy", x: 0, y: 0, w: 10, h: 10 });
    e.vx = 100; e.vy = 0; // imagine ai-chase set this just before
    scaleByState(e, world, { levelKey: "level", perLevel: 0.25, target: "velocity", mode: "multiply" } as any, 1 / 60);
    expect(e.vx).toBeCloseTo(175);
    // Level 1 ⇒ factor 1 ⇒ no-op.
    const world1 = makeWorld();
    world1.state.level = 1;
    const e1 = makeEntity(world1, { id: "e1", x: 0, y: 0, w: 10, h: 10 });
    e1.vx = 80;
    scaleByState(e1, world1, { perLevel: 0.25, target: "velocity", mode: "multiply" } as any, 1 / 60);
    expect(e1.vx).toBe(80);
  });

  it("'once' bumps a seeded state value exactly once (Survival hp)", () => {
    const world = makeWorld();
    world.state.level = 5; // factor = 1 + 0.2*4 = 1.8
    const e = makeEntity(world, { id: "enemy", x: 0, y: 0, w: 10, h: 10 });
    e.state.hp = 80; // health-and-death seeded it first
    const params = { levelKey: "level", perLevel: 0.2, target: "state:hp", mode: "once", base: 80 };
    scaleByState(e, world, params as any, 1 / 60);
    expect(e.state.hp).toBeCloseTo(144); // 80 * 1.8
    // Running again does NOT bump again (one-time guard).
    e.state.hp = 50; // simulate damage
    scaleByState(e, world, params as any, 1 / 60);
    expect(e.state.hp).toBe(50);
  });
});
