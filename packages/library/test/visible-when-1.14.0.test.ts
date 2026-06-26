import { describe, it, expect } from "vitest";
import { createGame, type Game } from "@gitcade/sdk";
import { createLibraryRegistry } from "../src/index.js";

/**
 * 1.14.0 — `visible-when`: a DATA gate that shows AND enables an entity while a `world.state` flag is
 * truthy. It sets `entity.visible` from the key and ZEROES the pick box while hidden, because
 * `World.entityAt` (which `tap-emit` uses) hit-tests by AABB and ignores `visible` — so an invisible
 * full-size tap zone would still be clicked and would shadow an overlapping sibling. These tests pin both
 * halves (visibility + pickability), the `invert` option, and the OVERLAP swap that motivates it.
 */

const manifest = {
  name: "visible-when fixture",
  slug: "visible-when",
  description: "Fixture for the visible-when gate.",
  version: "1.0.0",
  engine: "gitcade-sdk",
  sdkVersion: "1.13.0",
  entryPoint: "src/scenes/s.json",
  tier: "open",
};

function boot(entities: unknown[]): Game {
  return createGame(
    { manifest, config: {}, scenes: [{ id: "s", size: { width: 200, height: 200 }, entities, systems: [] }] },
    { canvas: null, registry: createLibraryRegistry(), entrySceneId: "s" },
  );
}

describe("visible-when — visibility + pickability gate", () => {
  it("toggles entity.visible and the pick box (w/h) from the flag, and restores the authored size", () => {
    const g = boot([
      {
        id: "btn",
        sprite: { kind: "shape", shape: "rect", color: "#fff" },
        size: { w: 80, h: 40 },
        position: { x: 10, y: 10 },
        tags: ["ui"],
        behaviors: [{ type: "visible-when", params: { key: "show" } }],
      },
    ]);
    const btn = g.world.query("ui")[0];

    g.world.state.show = false;
    g.stepFrames(1);
    expect(btn.visible).toBe(false);
    expect(btn.w).toBe(0); // hidden ⇒ un-pickable
    expect(btn.h).toBe(0);
    expect(g.world.entityAt(30, 20)).toBeUndefined(); // a tap inside the AUTHORED box hits nothing

    g.world.state.show = true;
    g.stepFrames(1);
    expect(btn.visible).toBe(true);
    expect(btn.w).toBe(80); // authored size restored
    expect(btn.h).toBe(40);
    expect(g.world.entityAt(30, 20)?.id).toBe("btn");
  });

  it("invert: visible when the flag is FALSY", () => {
    const g = boot([
      {
        id: "btn",
        sprite: { kind: "none" },
        size: { w: 50, h: 50 },
        position: { x: 0, y: 0 },
        tags: ["ui"],
        behaviors: [{ type: "visible-when", params: { key: "hide", invert: true } }],
      },
    ]);
    const btn = g.world.query("ui")[0];
    g.world.state.hide = true;
    g.stepFrames(1);
    expect(btn.visible).toBe(false);
    g.world.state.hide = false;
    g.stepFrames(1);
    expect(btn.visible).toBe(true);
  });

  it("an absent/empty key is a no-op gate — always visible", () => {
    const g = boot([
      {
        id: "btn",
        sprite: { kind: "none" },
        size: { w: 20, h: 20 },
        position: { x: 0, y: 0 },
        tags: ["ui"],
        behaviors: [{ type: "visible-when", params: {} }],
      },
    ]);
    g.stepFrames(1);
    expect(g.world.query("ui")[0].visible).toBe(true);
    expect(g.world.query("ui")[0].w).toBe(20);
  });

  it("OVERLAP swap: two tap zones share one spot — only the gated-on one is picked and emits", () => {
    // The level-select PLAY-vs-modes case in miniature: a "play" tap (gated on `open`) and a "mode" tap
    // (gated on `sel`) occupy the SAME rect at the same layer. visible-when parks whichever is off, so the
    // live one wins entityAt and tap-emit fires for it alone — no shadowing.
    const tap = (id: string, emit: string, key: string): unknown => ({
      id,
      sprite: { kind: "none" },
      size: { w: 100, h: 40 },
      position: { x: 0, y: 0 },
      tags: ["ui"],
      layer: 999,
      behaviors: [
        { type: "visible-when", params: { key } },
        { type: "tap-emit", params: { emitOnTap: emit, requireKey: key } },
      ],
    });
    const g = boot([tap("play", "go-play", "open"), tap("mode", "go-mode", "sel")]);
    let played = 0;
    let moded = 0;
    g.world.events.on("go-play", () => (played += 1));
    g.world.events.on("go-mode", () => (moded += 1));

    // UNLOCKED: open=true, sel=false. The mode tap is parked ⇒ tapping the shared rect plays.
    g.world.state.open = true;
    g.world.state.sel = false;
    g.stepFrames(1); // settle the parking
    g.world.input.tap(50, 20);
    g.stepFrames(1);
    expect(played).toBe(1);
    expect(moded).toBe(0);

    // CLEARED: open=false, sel=true. Now the play tap is parked ⇒ the same tap hits the mode.
    g.world.state.open = false;
    g.world.state.sel = true;
    g.stepFrames(1); // settle the parking
    g.world.input.tap(50, 20);
    g.stepFrames(1);
    expect(played).toBe(1); // unchanged
    expect(moded).toBe(1);
  });
});
