import { describe, it, expect } from "vitest";
import { Game, type Scene } from "../src/index.js";

function makeScene(id: string): Scene {
  return { id, size: { width: 200, height: 200 }, entities: [], systems: [] } as unknown as Scene;
}



/**
 * The data-ish pause primitive: `togglePause()` flips the sim freeze and
 * emits `pause-changed` so the host reacts (overlay/audio) without owning the logic; a
 * `pauseScenes` guard blocks pausing menus but never strands a pause. (The `pauseKeys`
 * rAF-loop handler that calls togglePause is browser-only and not exercised headless.)
 */
describe("pause primitive", () => {
  it("togglePause flips the freeze and emits pause-changed with the new state", () => {
    const game = new Game({ scenes: [makeScene("play")], config: {}, canvas: null });
    const events: boolean[] = [];
    game.world.events.on("pause-changed", (d) => events.push((d as { paused: boolean }).paused));
    expect(game.isPaused()).toBe(false);
    game.togglePause();
    expect(game.isPaused()).toBe(true);
    game.togglePause();
    expect(game.isPaused()).toBe(false);
    expect(events).toEqual([true, false]); // one event per toggle, carrying the new state
  });

  it("pauseScenes blocks pausing a disallowed scene; toggling works on an allowed one", () => {
    const game = new Game({
      scenes: [makeScene("title"), makeScene("play")],
      config: {},
      entrySceneId: "title",
      pauseScenes: ["play"],
      canvas: null,
    });
    const events: boolean[] = [];
    game.world.events.on("pause-changed", (d) => events.push((d as { paused: boolean }).paused));

    game.togglePause(); // on "title" — not a pause scene → no-op, no event
    expect(game.isPaused()).toBe(false);
    expect(events).toEqual([]);

    game.world.requestScene("play");
    game.stepFrames(1); // drain the transition
    expect(game.scene.id).toBe("play");

    game.togglePause(); // allowed scene → pauses
    expect(game.isPaused()).toBe(true);
    game.togglePause(); // unpauses
    expect(game.isPaused()).toBe(false);
    expect(events).toEqual([true, false]);
  });
});
