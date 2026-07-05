import { describe, it, expect } from "vitest";
import { Game, SceneSchema, SCENE_CHANGED, type SceneChangedPayload } from "../src/index.js";

/**
 * 1.14.0 — the `scene-changed` engine channel: `Game.loadScene` announces every loaded scene, so a
 * host reacts to per-scene chrome (show/hide a DOM bar, swap a banner) through a typed listener
 * instead of polling `game.scene.id` from a rAF loop (the only option before this channel).
 */

function twoScenes() {
  return [
    SceneSchema.parse({
      id: "title",
      entities: [],
      systems: [],
      flow: { on: { go: "play" } },
    }),
    SceneSchema.parse({ id: "play", entities: [], systems: [] }),
  ];
}

describe("scene-changed channel", () => {
  it("fires on every scene transition with the loaded scene id", () => {
    const game = new Game({ scenes: twoScenes(), config: {}, canvas: null });
    const seen: string[] = [];
    SCENE_CHANGED.on(game.world, (p: SceneChangedPayload) => seen.push(p.sceneId));

    game.world.events.emit("go"); // flow edge → queued transition
    game.stepFrames(1); // drained after the tick → loadScene("play") → emit
    expect(seen).toEqual(["play"]);
    expect(game.scene.id).toBe("play");

    game.loadScene("title"); // a direct host load announces too
    expect(seen).toEqual(["play", "title"]);
  });

  it("is listed in ENGINE_CHANNEL_NAMES (so a flow edge keyed on it is never flagged dead)", async () => {
    const { ENGINE_CHANNEL_NAMES } = await import("../src/index.js");
    expect(ENGINE_CHANNEL_NAMES).toContain("scene-changed");
  });
});
