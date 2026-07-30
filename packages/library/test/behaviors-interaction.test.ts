import { describe, it, expect } from "vitest";
import { makeWorld, makeEntity, collide, runBehavior } from "./helpers.js";
import { collectOnTouch } from "../src/behaviors/collect-on-touch.js";
import { triggerZone } from "../src/behaviors/trigger-zone.js";

const DT = 1 / 60;

describe("collect-on-touch", () => {
  it("credits score and is consumed on pickup", () => {
    const world = makeWorld();
    const coin = makeEntity(world, { id: "coin", tags: ["coin"] });
    const player = makeEntity(world, { id: "p", tags: ["player"] });
    collide(coin, player);
    collectOnTouch(coin, world, { collectorTag: "player", value: 10, scoreKey: "score", kind: "coin" }, DT);
    expect(world.state.score).toBe(10);
    expect(coin.alive).toBe(false);
  });

  it("can persist (consume: false) for triggers/keys", () => {
    const world = makeWorld();
    const key = makeEntity(world, { id: "key", tags: ["key"] });
    const player = makeEntity(world, { id: "p", tags: ["player"] });
    collide(key, player);
    collectOnTouch(key, world, { collectorTag: "player", value: 1, grantKey: "keys", consume: false }, DT);
    expect(world.state.keys).toBe(1);
    expect(key.alive).toBe(true);
  });

  /**
   * A NON-consuming pickup is edge-triggered per collector. `runBehavior` is what makes this
   * meaningful: it carries the per-entity scratch across ticks the way the runtime does, where a
   * bare `collectOnTouch(...)` call gets a fresh store each time and so no latch.
   */
  describe("consume: false — one award per contact edge", () => {
    const PARAMS = { collectorTag: "player", value: 1, grantKey: "keys", consume: false };
    const setup = () => {
      const world = makeWorld();
      const key = makeEntity(world, { id: "key", tags: ["key"] });
      const player = makeEntity(world, { id: "p", tags: ["player"] });
      return { world, key, player };
    };

    it("pays once across a sustained overlap, not once per tick", () => {
      const { world, key, player } = setup();
      collide(key, player);
      for (let i = 0; i < 10; i++) runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(1); // was 10 — one award per overlapping tick
    });

    it("re-arms when the collector leaves and returns", () => {
      const { world, key, player } = setup();
      collide(key, player);
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      key.collisions.length = 0; // stepped off
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(1);
      collide(key, player); // and back on
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(2);
    });

    it("tracks each collector independently", () => {
      const { world, key, player } = setup();
      const other = makeEntity(world, { id: "p2", tags: ["player"] });
      collide(key, player);
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(1);
      // A second collector arriving is its own fresh edge, even while the first is still on it.
      collide(key, other);
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(2);
      runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(world.state.keys).toBe(2); // both now latched
    });

    it("emits one collect event per edge", () => {
      const { world, key, player } = setup();
      let events = 0;
      world.events.on("collect", () => void events++);
      collide(key, player);
      for (let i = 0; i < 5; i++) runBehavior(collectOnTouch, key, world, PARAMS, DT);
      expect(events).toBe(1);
    });
  });

  it("the default consuming path is unchanged — one award, then the entity is gone", () => {
    // Not a bug reproduction: `consume: true` was never affected, because the update loop skips a
    // dead entity's behaviors (`if (!e.alive) continue`). Mirrored here so the guard is honest
    // rather than asserting a re-entry the runtime cannot produce.
    const world = makeWorld();
    const coin = makeEntity(world, { id: "coin", tags: ["coin"] });
    const player = makeEntity(world, { id: "p", tags: ["player"] });
    collide(coin, player);
    for (let i = 0; i < 3; i++) {
      if (!coin.alive) break;
      runBehavior(collectOnTouch, coin, world, { collectorTag: "player", value: 10, scoreKey: "score" }, DT);
    }
    expect(world.state.score).toBe(10);
    expect(coin.alive).toBe(false);
  });
});

describe("trigger-zone", () => {
  it("emits an enter event once and can kill the entrant (hazard)", () => {
    const world = makeWorld();
    const zone = makeEntity(world, { id: "z", tags: ["zone"] });
    const player = makeEntity(world, { id: "p", tags: ["player"] });
    let entered = 0;
    world.events.on("hazard", () => (entered += 1));
    collide(zone, player);
    runBehavior(triggerZone, zone, world, { tag: "player", enterEvent: "hazard", kill: true }, DT);
    expect(entered).toBe(1);
    expect(player.alive).toBe(false);
  });

  it("sets a world.state flag while occupied", () => {
    const world = makeWorld();
    const zone = makeEntity(world, { id: "z", tags: ["zone"] });
    const player = makeEntity(world, { id: "p", tags: ["player"] });
    collide(zone, player);
    runBehavior(triggerZone, zone, world, { tag: "player", setStateKey: "inZone" }, DT);
    expect(world.state.inZone).toBe(true);
  });
});
