import { describe, it, expect } from "vitest";
import { Game, type Scene } from "../src/index.js";



// ---------------------------------------------------------------------------
// data-driven scene flow + state hand-off
// ---------------------------------------------------------------------------
describe("scene flow + persist hand-off", () => {
  const flowScenes: Scene[] = [
    {
      id: "one",
      size: { width: 300, height: 200 },
      entities: [],
      systems: [],
      flow: { on: { "go-two": "two" }, persist: ["gold"] },
    },
    { id: "two", size: { width: 300, height: 200 }, entities: [], systems: [] },
  ] as unknown as Scene[];

  it("requestScene is queued and drained AFTER the tick, preserving persist + keep keys", () => {
    const game = new Game({ scenes: flowScenes, config: {}, canvas: null });
    game.world.state.gold = 100;
    game.world.state.dropme = 7;
    game.world.requestScene("two", { keep: ["dropme"] });
    expect(game.scene.id).toBe("one"); // not switched mid-call (queued)
    game.update(1 / 60); // drains at tick end
    expect(game.scene.id).toBe("two");
    expect(game.world.state.gold).toBe(100); // flow.persist
    expect(game.world.state.dropme).toBe(7); // per-hop keep
  });

  it("a flow.on event edge transitions with no host JS", () => {
    const game = new Game({ scenes: flowScenes, config: {}, canvas: null });
    game.world.state.gold = 42;
    game.world.events.emit("go-two");
    game.update(1 / 60);
    expect(game.scene.id).toBe("two");
    expect(game.world.state.gold).toBe(42);
  });

  it("re-entering a scene does not accumulate duplicate flow listeners", () => {
    const scenes: Scene[] = [
      { id: "a", size: { width: 100, height: 100 }, entities: [], systems: [], flow: { on: { next: "b" }, persist: [] } },
      { id: "b", size: { width: 100, height: 100 }, entities: [], systems: [], flow: { on: { next: "a" }, persist: [] } },
    ] as unknown as Scene[];
    const game = new Game({ scenes, config: {}, canvas: null });
    // a→b→a→b, three transitions; the bus must not fan one emit into many requests.
    game.world.events.emit("next");
    game.update(1 / 60);
    expect(game.scene.id).toBe("b");
    game.world.events.emit("next");
    game.update(1 / 60);
    expect(game.scene.id).toBe("a");
    game.world.events.emit("next");
    game.update(1 / 60);
    expect(game.scene.id).toBe("b"); // still deterministic — no double-fire skipping a scene
  });
});


// ---------------------------------------------------------------------------
// Additivity — a 0.1.x scene (no flow) keeps the full-wipe loadScene behavior
// ---------------------------------------------------------------------------
describe("Additivity — loadScene full-wipe unchanged without flow", () => {
  it("wipes all world.state on a host loadScene when the leaving scene declares no persist", () => {
    const scenes: Scene[] = [
      { id: "one", size: { width: 100, height: 100 }, entities: [], systems: [] },
      { id: "two", size: { width: 100, height: 100 }, entities: [], systems: [] },
    ] as unknown as Scene[];
    const game = new Game({ scenes, config: {}, canvas: null });
    game.world.state.score = 99;
    game.loadScene("two"); // host call, no keepExtra
    expect(game.scene.id).toBe("two");
    expect("score" in game.world.state).toBe(false); // byte-identical 0.1.x full wipe
  });
});
