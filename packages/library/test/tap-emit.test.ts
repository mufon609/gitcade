import { describe, it, expect } from "vitest";
import { tapEmit } from "../src/ui/index.js";
import { makeWorld, makeEntity } from "./helpers.js";



// ---------------------------------------------------------------------------
// tap-emit — clicking the entity emits its flow event
// ---------------------------------------------------------------------------
describe("tap-emit behavior", () => {
  it("emits emitOnTap when the click edge lands on this entity", () => {
    const world = makeWorld({ bounds: { width: 300, height: 200 } });
    const btn = makeEntity(world, { id: "start", x: 100, y: 80, w: 80, h: 40, tags: ["ui"] });
    let fired = 0;
    world.events.on("start-pressed", () => (fired += 1));

    // No tap → nothing.
    tapEmit(btn, world, { emitOnTap: "start-pressed" }, 1 / 60);
    expect(fired).toBe(0);

    // Inject a release edge on the button via a real attach.
    const listeners: Record<string, (e: any) => void> = {};
    world.input.attach({
      pointerTarget: {
        addEventListener: (t: string, fn: (e: any) => void) => (listeners[t] = fn),
        removeEventListener: () => {},
      } as never,
    });
    listeners.pointerdown({ pointerId: 1, clientX: 140, clientY: 100 });
    listeners.pointerup({ pointerId: 1, clientX: 140, clientY: 100 });
    tapEmit(btn, world, { emitOnTap: "start-pressed" }, 1 / 60);
    expect(fired).toBe(1);
  });

  it("keys param: one behavior is the whole flow button — fresh press emits, held-at-spawn doesn't", () => {
    const world = makeWorld();
    const btn = makeEntity(world, { id: "start", x: 0, y: 0, w: 800, h: 600 });
    let fired = 0;
    world.events.on("start-pressed", () => fired++);
    const params = { emitOnTap: "start-pressed", keys: ["Enter", "Space"] };

    // A key HELD across the scene change that spawned the button: adopted as baseline, never fires.
    world.input.setKey("Enter", true);
    tapEmit(btn, world, params, 1 / 60);
    expect(fired).toBe(0);
    tapEmit(btn, world, params, 1 / 60);
    expect(fired).toBe(0);

    // Release, then a FRESH press → one emit.
    world.input.setKey("Enter", false);
    tapEmit(btn, world, params, 1 / 60);
    world.input.setKey("Enter", true);
    tapEmit(btn, world, params, 1 / 60);
    expect(fired).toBe(1);
    tapEmit(btn, world, params, 1 / 60); // still held — no repeat
    expect(fired).toBe(1);
  });

  it("keys respect requireKey gating, and a press during the locked state never fires retroactively", () => {
    const world = makeWorld();
    const btn = makeEntity(world, { id: "buy", x: 0, y: 0, w: 100, h: 40 });
    let fired = 0;
    world.events.on("buy", () => fired++);
    const params = { emitOnTap: "buy", keys: ["Space"], requireKey: "canBuy" };

    tapEmit(btn, world, params, 1 / 60); // locked (flag absent), no key held — baseline adopted
    world.input.setKey("Space", true);
    tapEmit(btn, world, params, 1 / 60); // pressed while LOCKED → no emit
    expect(fired).toBe(0);

    world.state.canBuy = true;
    tapEmit(btn, world, params, 1 / 60); // gate opens with the key still held → no retroactive fire
    expect(fired).toBe(0);
    world.input.setKey("Space", false);
    tapEmit(btn, world, params, 1 / 60);
    world.input.setKey("Space", true);
    tapEmit(btn, world, params, 1 / 60); // fresh press while unlocked → emits
    expect(fired).toBe(1);
  });
});
