import { describe, it, expect } from "vitest";
import { Input } from "../src/index.js";

// --- button-less cursor channel ----------------------------------------------

/** Attach a fresh Input to fake pointer/key targets; optional rect ⇒ a screen→world scale. */
function makeCursorInput(rect?: { left: number; top: number; width: number; height: number }) {
  const keyL: Record<string, (e: any) => void> = {};
  const ptrL: Record<string, (e: any) => void> = {};
  const input = new Input();
  input.setWorldSize(800, 600);
  const pointerTarget: any = {
    addEventListener: (t: string, f: (e: any) => void) => (ptrL[t] = f),
    removeEventListener: () => {},
  };
  if (rect) pointerTarget.getBoundingClientRect = () => rect; // absent ⇒ Input maps 1:1
  input.attach({
    keyTarget: { addEventListener: (t: string, f: (e: any) => void) => (keyL[t] = f), removeEventListener: () => {} } as never,
    pointerTarget,
  });
  return {
    input,
    move: (x: number, y: number, id = 1) => ptrL.pointermove({ pointerId: id, clientX: x, clientY: y }),
    down: (x: number, y: number, id = 1) => ptrL.pointerdown({ pointerId: id, clientX: x, clientY: y }),
    up: (x: number, y: number, id = 1) => ptrL.pointerup({ pointerId: id, clientX: x, clientY: y }),
    leave: () => ptrL.pointerleave({}),
    blur: () => keyL.blur({}),
  };
}


describe("input.cursor()", () => {
  it("is null until the first pointer event, then tracks a bare (button-less) hover move", () => {
    const { input, move } = makeCursorInput();
    expect(input.cursor()).toBeNull();
    move(120, 80); // a hover with NO button down — the case a button-only held-pointer set ignores
    expect(input.cursor()).toEqual({ x: 120, y: 80 });
  });

  it("maps client coords into WORLD space (reuses the pointer transform)", () => {
    // Canvas displayed at half the world size ⇒ display (100,50) is world (200,100).
    const { input, move } = makeCursorInput({ left: 0, top: 0, width: 400, height: 300 });
    move(100, 50); // sx = 800/400 = 2, sy = 600/300 = 2
    expect(input.cursor()).toEqual({ x: 200, y: 100 });
  });

  it("a drag (button held) keeps the cursor fresh; pointerleave clears it", () => {
    const { input, down, move, up, leave } = makeCursorInput();
    down(10, 10);
    expect(input.cursor()).toEqual({ x: 10, y: 10 });
    move(40, 40); // dragging
    expect(input.cursor()).toEqual({ x: 40, y: 40 });
    up(40, 40);
    expect(input.cursor()).toEqual({ x: 40, y: 40 }); // release leaves the cursor at the last spot
    leave(); // cursor left the canvas (or a touch ended) → no hover
    expect(input.cursor()).toBeNull();
  });

  it("focus loss and detach both drop the cursor", () => {
    const { input, move, blur } = makeCursorInput();
    move(5, 5);
    expect(input.cursor()).not.toBeNull();
    blur();
    expect(input.cursor()).toBeNull();
    move(7, 7); // recovers after focus returns
    expect(input.cursor()).toEqual({ x: 7, y: 7 });
    input.detach();
    expect(input.cursor()).toBeNull();
  });
});
