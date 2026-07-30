import { describe, it, expect } from "vitest";
import { createGame } from "@gitcade/sdk";
import { createLibraryRegistry } from "@gitcade/library";
import manifest from "../game.json";
import config from "../config.json";
import main from "../src/scenes/main.json";
import { registerCustomBehaviors } from "../src/custom-behaviors/index.js";

/**
 * The headless smoke test every game ships: boot from the JSON definitions and
 * run 60 simulated fixed frames with no canvas and no errors. This is what
 * `gitcade validate` runs (or defers to) as the publishability gate.
 *
 * It MUST build the same registry `src/main.ts` does. `gitcade validate` defers to this test
 * for any game using library or custom parts, so a registry that is narrower than the real
 * one turns the publish gate into a test of a game nobody plays: the first library part you
 * add would fail here with `unknown behavior type` while the browser ran it fine.
 */
const boot = () => {
  const registry = createLibraryRegistry();
  registerCustomBehaviors(registry);
  return createGame({ manifest, config, scenes: [main] }, { canvas: null, registry });
};

describe("game scaffold smoke", () => {
  it("boots and runs 60 frames headless without throwing", () => {
    const game = boot();
    expect(() => game.stepFrames(60)).not.toThrow();
    expect(game.world.frame).toBe(60);
  });
});
