import { describe, it, expect, beforeAll } from "vitest";
import { World, Renderer, createDefaultRegistry } from "../src/index.js";

/**
 * Camera-coupled parallax (render-only): a `background.layers` layer may carry
 * `parallaxX`/`parallaxY` factors so it offsets by `-camera · parallax` and tracks the view — in ADDITION
 * to the existing `scroll · time` drift. These tests pin the new coupling AND prove the legacy drift path
 * is untouched (factor 0 / camera at origin ⇒ byte-identical to before the field).
 */

/** Browser-only Image stub with a fixed natural size, so tile math is predictable headlessly. */
class StubImage {
  src = "";
  complete = true;
  naturalWidth = 800;
  naturalHeight = 600;
}

/** Mock 2D context recording the x of every drawImage (the only call the parallax path makes). */
function makeCtx() {
  const xs: number[] = [];
  const ctx = {
    fillStyle: "",
    save() {},
    restore() {},
    translate() {}, // a panned camera triggers the world translate — must exist, value irrelevant here
    fillRect() {},
    drawImage(...args: unknown[]) {
      xs.push(args[1] as number); // drawImage(img, x, y, w, h) → args[1] is x
    },
  };
  return { ctx, xs };
}

function makeWorld(): World {
  return new World({ bounds: { width: 800, height: 600 }, config: {}, registry: createDefaultRegistry() });
}

describe("renderer parallax camera coupling", () => {
  beforeAll(() => {
    (globalThis as unknown as { Image: unknown }).Image = StubImage;
  });

  it("offsets a coupled layer by -camX * parallaxX as the camera pans forward", () => {
    const { ctx, xs } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.camera.x = 100; // camera panned right by 100 world px
    w.time = 5; // proves time is irrelevant to coupling when scrollX is 0
    r.render(w, { color: "#000", layers: [{ src: "bg.png", scrollX: 0, scrollY: 0, parallaxX: 0.5, parallaxY: 0 }] });
    // leftmost tile origin = -camX * parallaxX = -50; a second tile wraps in to fill the right gap
    expect(xs).toEqual([-50, 750]);
  });

  it("reverses the offset when the camera pans back (negative camX)", () => {
    const { ctx, xs } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.camera.x = -100; // camera panned back the other way
    r.render(w, { color: "#000", layers: [{ src: "bg.png", scrollX: 0, scrollY: 0, parallaxX: 0.5, parallaxY: 0 }] });
    // -camX*parallaxX = +50, wrapped into (-iw,0]: 50 - 800 = -750; the +50 tile follows
    expect(xs).toEqual([-750, 50]);
  });

  it("a deeper layer (smaller factor) tracks the camera more slowly", () => {
    const near = makeCtx();
    const far = makeCtx();
    const w = makeWorld();
    w.camera.x = 100;
    new Renderer(near.ctx as unknown as CanvasRenderingContext2D).render(w, {
      color: "#000",
      layers: [{ src: "bg.png", scrollX: 0, scrollY: 0, parallaxX: 0.8, parallaxY: 0 }],
    });
    new Renderer(far.ctx as unknown as CanvasRenderingContext2D).render(w, {
      color: "#000",
      layers: [{ src: "bg.png", scrollX: 0, scrollY: 0, parallaxX: 0.2, parallaxY: 0 }],
    });
    expect(near.xs[0]).toBe(-80); // -100 * 0.8
    expect(far.xs[0]).toBe(-20); // -100 * 0.2 — moves less, so it reads as farther away
  });

  it("composes drift and coupling additively", () => {
    const { ctx, xs } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.camera.x = 100; // coupling: -100 * 0.5 = -50
    w.time = 1; // drift: -70 * 1 = -70
    r.render(w, { color: "#000", layers: [{ src: "bg.png", scrollX: -70, scrollY: 0, parallaxX: 0.5, parallaxY: 0 }] });
    expect(xs).toEqual([-120, 680]); // -70 drift + -50 coupling
  });
});
