import { describe, it, expect, beforeAll } from "vitest";
import { World, Renderer, createDefaultRegistry } from "../src/index.js";

function makeWorld(): World {
  return new World({ bounds: { width: 800, height: 600 }, config: {}, registry: createDefaultRegistry() });
}

// ── WS①: renderer background.layers + tilemap fallback tint ──────────────────
class StubImage {
  src = "";
  complete = true;
  naturalWidth = 800;
  naturalHeight = 600;
}
function makeCtx() {
  const calls: Array<Record<string, unknown>> = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    font: "",
    textAlign: "",
    textBaseline: "",
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    ellipse() {},
    fillText() {},
    fillRect(x: number, y: number, w: number, h: number) {
      calls.push({ op: "fillRect", x, y, w, h, fillStyle: ctx.fillStyle });
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      calls.push({ op: "strokeRect", x, y, w, h, strokeStyle: ctx.strokeStyle });
    },
    drawImage(...args: unknown[]) {
      calls.push({ op: "drawImage", x: args[1], y: args[2] });
    },
  };
  return { ctx, calls };
}

// ── WS③: validator advisories ───────────────────


describe("renderer background.layers parallax", () => {
  beforeAll(() => {
    (globalThis as unknown as { Image: unknown }).Image = StubImage;
  });

  it("tiles a full-field layer once at rest (time=0)", () => {
    const { ctx, calls } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.time = 0;
    r.render(w, { color: "#000", layers: [{ src: "stars.png", scrollX: -70, scrollY: 0, parallaxX: 0, parallaxY: 0 }] });
    // `+ 0` normalizes JS negative-zero (`-70 * 0 === -0`) — identical pixel, toEqual is strict.
    const draws = calls.filter((c) => c.op === "drawImage").map((c) => ({ op: c.op, x: (c.x as number) + 0, y: (c.y as number) + 0 }));
    expect(draws).toEqual([{ op: "drawImage", x: 0, y: 0 }]);
  });

  it("wraps the layer seamlessly (two tiles) once it has scrolled", () => {
    const { ctx, calls } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.time = 1; // scrollX -70 → offset -70 (camera at origin, so coupling adds 0 — pure drift)
    r.render(w, { color: "#000", layers: [{ src: "stars.png", scrollX: -70, scrollY: 0, parallaxX: 0, parallaxY: 0 }] });
    const xs = calls.filter((c) => c.op === "drawImage").map((c) => c.x);
    expect(xs).toEqual([-70, 730]); // first tile drifted left, second wraps in to cover the gap
  });

  it("a plain color background draws no layers", () => {
    const { ctx, calls } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    r.render(makeWorld(), "#0b0b16");
    expect(calls.some((c) => c.op === "drawImage")).toBe(false);
  });
});


describe("tilemap fallback tint + gridline", () => {
  it("tints from properties[idx].color and outlines each cell", () => {
    const { ctx, calls } = makeCtx();
    const r = new Renderer(ctx as unknown as CanvasRenderingContext2D);
    const w = makeWorld();
    w.tilemap = {
      tileSize: 40,
      cols: 2,
      rows: 1,
      tiles: [0, 1],
      properties: { "0": { color: "#ff0000" } },
    } as unknown as NonNullable<World["tilemap"]>;
    r.render(w); // no tileset → fallback path
    const fills = calls.filter((c) => c.op === "fillRect");
    expect(fills.some((c) => c.fillStyle === "#ff0000" && c.x === 0)).toBe(true); // authored tint
    expect(calls.filter((c) => c.op === "strokeRect").length).toBe(2); // a gridline per non-empty cell
  });
});
