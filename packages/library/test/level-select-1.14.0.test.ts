import { describe, it, expect } from "vitest";
import { createGame, type Game } from "@gitcade/sdk";
import { createLibraryRegistry } from "../src/index.js";

/**
 * 1.14.0 — `level-select` gains PROGRESSION-UNLOCK (additive). Alongside the existing `<id>:sel` (CLEARED,
 * the practice-mode gate) it now projects `<id>:open` — a level is UNLOCKED-but-not-yet-cleared when it is
 * the FIRST level or its predecessor is cleared (`reached && !won`). A new optional `reachedText` gives
 * that state its own status label (empty ⇒ the old binary cleared/locked, byte-unchanged). This is the
 * data behind a "▶ PLAY the next beacon" affordance: a gated tap-emit / visible-when reads `<id>:open`.
 * These tests boot a REAL menu Game so the system runs in tick order over a simulated run-store index.
 */

const manifest = {
  name: "Level Select Progression Fixture",
  slug: "level-select-progression",
  description: "Menu fixture for the level-select :open progression-unlock projection.",
  version: "1.0.0",
  engine: "gitcade-sdk",
  sdkVersion: "1.13.0",
  entryPoint: "src/scenes/menu.json",
  tier: "open",
  levels: ["level-1", "level-2", "level-3"],
};

/** A three-level menu fixture projecting the run-store index, with a `reachedText` third state. */
function menuScene(reachedText = "● UNLOCKED"): unknown {
  return {
    id: "menu",
    size: { width: 200, height: 200 },
    entities: [{ id: "probe", sprite: { kind: "none" }, size: { w: 1, h: 1 }, position: { x: 0, y: 0 }, tags: ["ui"] }],
    systems: [
      {
        type: "level-select",
        params: {
          levels: ["level-1", "level-2", "level-3"],
          clearedText: "✓ CLEARED",
          reachedText,
          lockedText: "🔒 LOCKED",
        },
      },
    ],
  };
}

function bootMenu(reachedText?: string): Game {
  return createGame({ manifest, config: {}, scenes: [menuScene(reachedText)] }, { canvas: null, registry: createLibraryRegistry(), entrySceneId: "menu" });
}

describe("level-select 1.14.0 — :open progression unlock", () => {
  it("an empty index: the FIRST level is open (playable), the rest locked", () => {
    const g = bootMenu();
    g.stepFrames(1); // no runWon set
    // level-1 is the first level ⇒ reached, and not cleared ⇒ open + UNLOCKED label.
    expect(g.world.state["level-1:sel"]).toBe(false);
    expect(g.world.state["level-1:open"]).toBe(true);
    expect(g.world.state["level-1:status"]).toBe("● UNLOCKED");
    // level-2 / level-3 have an unbeaten predecessor ⇒ fully locked (neither sel nor open).
    expect(g.world.state["level-2:open"]).toBe(false);
    expect(g.world.state["level-2:status"]).toBe("🔒 LOCKED");
    expect(g.world.state["level-3:open"]).toBe(false);
  });

  it("clearing level-1 unlocks level-2 (open), keeps level-1 cleared (sel, not open), leaves level-3 locked", () => {
    const g = bootMenu();
    g.world.state.runWon = { "level-1": true };
    g.world.state.runBest = { "level-1": { score: 9, ticks: 120, seconds: 2 } };
    g.stepFrames(1);

    // level-1: CLEARED ⇒ selectable for its practice modes, and NOT open (you don't fresh-play a cleared level).
    expect(g.world.state["level-1:sel"]).toBe(true);
    expect(g.world.state["level-1:open"]).toBe(false);
    expect(g.world.state["level-1:status"]).toBe("✓ CLEARED");
    // level-2: predecessor cleared ⇒ UNLOCKED — open, not yet selectable.
    expect(g.world.state["level-2:sel"]).toBe(false);
    expect(g.world.state["level-2:open"]).toBe(true);
    expect(g.world.state["level-2:status"]).toBe("● UNLOCKED");
    // level-3: its predecessor (level-2) is unbeaten ⇒ still fully locked.
    expect(g.world.state["level-3:open"]).toBe(false);
    expect(g.world.state["level-3:status"]).toBe("🔒 LOCKED");
  });

  it("re-projects each tick: clearing level-2 unlocks level-3", () => {
    const g = bootMenu();
    g.world.state.runWon = { "level-1": true };
    g.stepFrames(1);
    expect(g.world.state["level-3:open"]).toBe(false);
    g.world.state.runWon = { "level-1": true, "level-2": true };
    g.stepFrames(1);
    expect(g.world.state["level-2:open"]).toBe(false); // now cleared
    expect(g.world.state["level-2:sel"]).toBe(true);
    expect(g.world.state["level-3:open"]).toBe(true); // freshly unlocked
  });

  it("reachedText default '' is byte-compatible: :open still projects, but the status stays the locked label", () => {
    const g = bootMenu(""); // no third state configured
    g.world.state.runWon = { "level-1": true };
    g.stepFrames(1);
    // The new gate is always available…
    expect(g.world.state["level-2:open"]).toBe(true);
    // …but with no reachedText the status is the old binary cleared/locked (additive, no surprise relabel).
    expect(g.world.state["level-2:status"]).toBe("🔒 LOCKED");
    expect(g.world.state["level-1:status"]).toBe("✓ CLEARED");
  });
});
