import { describe, it, expect } from "vitest";
import { EventBus } from "../src/index.js";

// --- button-less cursor channel ----------------------------------------------



/**
 * Two additive SDK surfaces:
 *   • `world.events.onScene(evt, fn)` — a SCENE-SCOPED listener auto-removed on the
 *     next scene transition. Generalizes the per-part "attach once per World" WeakMap
 *     dedup; `Game.loadScene` clears them next to its flow-edge teardown.
 *   • `world.input.cursor()` — the button-less hover position in WORLD coords, the
 *     channel a desktop build-preview needs (replacing a host `pointermove` listener +
 *     manual screen→world transform). Both are inert until a game uses them; `on` and the
 *     existing pointer channels are byte-identical.
 */

// --- scene-scoped event listeners --------------------------------------------

describe("onScene / clearSceneListeners", () => {
  it("onScene fires like on, but clearSceneListeners removes ONLY the scene-scoped one", () => {
    const bus = new EventBus();
    let sceneHits = 0;
    let lifeHits = 0;
    bus.onScene("evt", () => sceneHits++);
    bus.on("evt", () => lifeHits++);
    bus.emit("evt");
    expect([sceneHits, lifeHits]).toEqual([1, 1]);

    bus.clearSceneListeners();
    bus.emit("evt");
    expect([sceneHits, lifeHits]).toEqual([1, 2]); // scene listener gone; the on() listener stays
  });

  it("clearSceneListeners leaves the event QUEUE untouched (that's clear()'s job)", () => {
    const bus = new EventBus();
    bus.emit("a", 1);
    bus.clearSceneListeners();
    expect(bus.drain().map((e) => e.type)).toEqual(["a"]); // queue intact
  });

  it("the onScene unsubscribe works manually and a later clearSceneListeners is a safe no-op", () => {
    const bus = new EventBus();
    let hits = 0;
    const off = bus.onScene("evt", () => hits++);
    off(); // manual early removal
    bus.emit("evt");
    expect(hits).toBe(0);
    expect(() => bus.clearSceneListeners()).not.toThrow(); // double-remove of an already-gone listener
  });
});
