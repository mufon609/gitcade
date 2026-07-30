import { describe, it, expect } from "vitest";
import { createGame } from "../src/index.js";
import type { Scene } from "../src/schema/scene.js";

/**
 * RENDERER draw-stream tests — the renderer's first behavioural coverage.
 *
 * The suite could previously assert nothing about drawing: the mock contexts stub the path API as
 * empty functions, so only `fillRect` was ever observed and layer ordering, the circle/triangle/line
 * branches, opacity, and the screen-space pass were unverified. That is the gap this closes.
 *
 * The recorder below logs the EFFECTIVE state at each drawing primitive — the resolved transform and
 * the styles actually in force — rather than the ctx calls that produced it. That distinction is the
 * point: `save`/`restore` are bookkeeping, and a renderer is free to change how it manages state as
 * long as every primitive still lands with the same transform and styles. Asserting the call log
 * instead would fail on any such optimization while proving nothing about the pixels.
 */

interface Rec {
  op: string;
  args: number[];
  t: [number, number, number, number, number, number];
  fill: string;
  stroke: string;
  lineWidth: number;
  alpha: number;
  font: string;
  align: string;
}

function makeRecorder() {
  const log: Rec[] = [];
  let m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const mul = (n: typeof m) => ({
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  });
  const st = {
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    globalAlpha: 1,
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
  };
  const stack: Array<{ m: typeof m; st: typeof st }> = [];
  let path: string[] = [];
  const rec = (op: string, ...args: number[]) =>
    log.push({
      op,
      args,
      t: [m.a, m.b, m.c, m.d, m.e, m.f],
      fill: String(st.fillStyle),
      stroke: String(st.strokeStyle),
      lineWidth: st.lineWidth,
      alpha: st.globalAlpha,
      font: st.font,
      align: st.textAlign,
    });

  const ctx: Record<string, unknown> = {
    canvas: { width: 400, height: 300 },
    save: () => void stack.push({ m: { ...m }, st: { ...st } }),
    restore: () => {
      const p = stack.pop();
      if (p) {
        m = p.m;
        Object.assign(st, p.st);
      }
    },
    translate: (x: number, y: number) => void (m = mul({ a: 1, b: 0, c: 0, d: 1, e: x, f: y })),
    scale: (x: number, y: number) => void (m = mul({ a: x, b: 0, c: 0, d: y, e: 0, f: 0 })),
    rotate: (r: number) => void (m = mul({ a: Math.cos(r), b: Math.sin(r), c: -Math.sin(r), d: Math.cos(r), e: 0, f: 0 })),
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => void (m = { a, b, c, d, e, f }),
    resetTransform: () => void (m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    clearRect: (...a: number[]) => rec("clearRect", ...a),
    fillRect: (...a: number[]) => rec("fillRect", ...a),
    strokeRect: (...a: number[]) => rec("strokeRect", ...a),
    beginPath: () => void (path = []),
    moveTo: () => void path.push("M"),
    lineTo: () => void path.push("L"),
    closePath: () => void path.push("Z"),
    ellipse: () => void path.push("E"),
    arc: () => void path.push("A"),
    rect: () => void path.push("R"),
    roundRect: () => void path.push("RR"),
    fill: () => rec(`fill:${path.join("")}`),
    stroke: () => rec(`stroke:${path.join("")}`),
    fillText: (t: string, x: number, y: number) => rec(`fillText:${t}`, x, y),
    drawImage: () => rec("drawImage"),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    setLineDash: () => {},
    clip: () => {},
  };
  for (const k of Object.keys(st)) {
    Object.defineProperty(ctx, k, {
      get: () => (st as Record<string, unknown>)[k],
      set: (v) => void ((st as Record<string, unknown>)[k] = v),
    });
  }
  return { ctx, log };
}

const MANIFEST = {
  name: "R",
  slug: "r",
  version: "1.0.0",
  engine: "gitcade-sdk",
  sdkVersion: "1.14.0",
  entryPoint: "x",
  tier: "open" as const,
};

function render(scene: Scene, alpha = 1) {
  const { ctx, log } = makeRecorder();
  const canvas = {
    width: 400,
    height: 300,
    getContext: () => ctx,
    style: {},
    getBoundingClientRect: () => ({ width: 400, height: 300, left: 0, top: 0 }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const game = createGame({ manifest: MANIFEST, config: {}, scenes: [scene] }, { canvas: canvas as never, seed: 1 });
  game.render(alpha);
  // Drop the scene background fill so assertions read as "what the content drew". It covers the
  // full SCENE rect — which is not necessarily the canvas size, so match on the scene's own size.
  const { width, height } = (scene as unknown as { size: { width: number; height: number } }).size;
  return log.filter(
    (r) => !(r.op === "fillRect" && r.args[0] === 0 && r.args[1] === 0 && r.args[2] === width && r.args[3] === height),
  );
}

const ent = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  sprite: { kind: "shape", shape: "rect", color: "#fff" },
  size: { w: 10, h: 10 },
  position: { x: 20, y: 20 },
  ...extra,
});

const scene = (entities: unknown[]): Scene =>
  ({ id: "main", size: { width: 400, height: 300 }, entities, systems: [] }) as unknown as Scene;

describe("renderer draw stream", () => {
  it("draws entities in layer, then zIndex order", () => {
    const log = render(
      scene([
        ent("c", { layer: 2, sprite: { kind: "shape", shape: "rect", color: "#c" } }),
        ent("a", { layer: 1, zIndex: 1, sprite: { kind: "shape", shape: "rect", color: "#a" } }),
        ent("b", { layer: 1, zIndex: 2, sprite: { kind: "shape", shape: "rect", color: "#b" } }),
      ]),
    );
    // Source order is c, a, b — draw order must be layer 1 (zIndex 1 then 2), then layer 2.
    expect(log.map((r) => r.fill)).toEqual(["#a", "#b", "#c"]);
  });

  it("emits the right primitive for every shape branch", () => {
    const shapes = ["rect", "circle", "ellipse", "triangle", "line"];
    const log = render(
      scene(shapes.map((s, i) => ent(`s${i}`, { layer: i, sprite: { kind: "shape", shape: s, color: "#abc" } }))),
    );
    expect(log.map((r) => r.op)).toEqual([
      "fillRect", // rect
      "fill:E", // circle  → ellipse path
      "fill:E", // ellipse
      "fill:MLLZ", // triangle
      "stroke:ML", // line is stroked, never filled
    ]);
  });

  it("strokes with the authored stroke color and width", () => {
    const log = render(
      scene([ent("s", { sprite: { kind: "shape", shape: "rect", color: "#111", stroke: "#f0f", strokeWidth: 3 } })]),
    );
    const stroked = log.find((r) => r.op === "strokeRect");
    expect(stroked).toBeDefined();
    expect(stroked!.stroke).toBe("#f0f");
    expect(stroked!.lineWidth).toBe(3);
    // …and the fill still uses the fill color, not the stroke.
    expect(log.find((r) => r.op === "fillRect")!.fill).toBe("#111");
  });

  it("applies entity opacity as globalAlpha and leaves opaque entities untouched", () => {
    const log = render(
      scene([
        ent("faded", { layer: 0, opacity: 0.25, sprite: { kind: "shape", shape: "rect", color: "#1" } }),
        ent("solid", { layer: 1, sprite: { kind: "shape", shape: "rect", color: "#2" } }),
      ]),
    );
    expect(log[0].alpha).toBe(0.25);
    expect(log[1].alpha).toBe(1); // restored — a faded entity must not bleed onto the next
  });

  it("rotation and scale reach the primitive as a transform", () => {
    const plain = render(scene([ent("p")]));
    const spun = render(scene([ent("p", { rotation: Math.PI / 2 })]));
    expect(plain[0].t).toEqual([1, 0, 0, 1, 0, 0]);
    expect(spun[0].t[0]).toBeCloseTo(0, 6); // cos(90°)
    expect(spun[0].t[1]).toBeCloseTo(1, 6); // sin(90°)
    const scaled = render(scene([ent("p", { scale: 2 })]));
    expect(scaled[0].t[0]).toBe(2);
    expect(scaled[0].t[3]).toBe(2);
  });

  it("renders bound text with its font and alignment", () => {
    const log = render(
      scene([ent("t", { sprite: { kind: "text", text: "hi", font: "20px monospace", color: "#eee", align: "center" } })]),
    );
    const t = log.find((r) => r.op.startsWith("fillText"));
    expect(t).toBeDefined();
    expect(t!.op).toBe("fillText:hi");
    expect(t!.font).toBe("20px monospace");
    expect(t!.align).toBe("center");
    expect(t!.fill).toBe("#eee");
  });

  it("skips invisible entities and `kind: none` sprites", () => {
    const log = render(
      scene([
        ent("hidden", { visible: false }),
        ent("nosprite", { sprite: { kind: "none" } }),
        ent("shown", { sprite: { kind: "shape", shape: "rect", color: "#ok" } }),
      ]),
    );
    expect(log.map((r) => r.fill)).toEqual(["#ok"]);
  });

  it("falls back to per-cell tile drawing when no offscreen canvas is constructible", () => {
    // The chunk prerender needs a document to allocate offscreens. Headless — the validator's
    // smoke boot, every unit test — has none, so the per-cell path must still emit the same
    // fill+grid pair per cell. This is the fallback that keeps chunking a pure optimization.
    const s = {
      id: "main",
      size: { width: 96, height: 64 },
      entities: [],
      systems: [],
      tilemap: { tileSize: 32, cols: 3, rows: 2, tiles: [0, -1, 1, -1, 2, -1], properties: { "0": { color: "#abc" } } },
    } as unknown as Scene;
    const log = render(s);
    // Three non-empty cells → three fills, each followed by its gridline stroke.
    expect(log.filter((r) => r.op === "fillRect")).toHaveLength(3);
    expect(log.filter((r) => r.op === "strokeRect")).toHaveLength(3);
    expect(log[0].fill).toBe("#abc"); // authored properties.color wins over the fallback palette
    expect(log[0].args).toEqual([0, 0, 32, 32]);
    expect(log[1].op).toBe("strokeRect"); // half-pixel inset for a crisp 1px line
    expect(log[1].args).toEqual([0.5, 0.5, 31, 31]);
  });

  it("interpolation offsets the transform and is exactly undone for the next entity", () => {
    // Two entities, only the first moving: after it draws, the second must be back at identity —
    // the property that lets the interp offset be applied without a full save/restore.
    const s = scene([
      ent("mover", { layer: 0, position: { x: 100, y: 100 }, behaviors: [{ type: "velocity", params: { vx: 60, vy: 0 } }] }),
      ent("static", { layer: 1, sprite: { kind: "shape", shape: "rect", color: "#s" } }),
    ]);
    const { ctx, log } = makeRecorder();
    const canvas = {
      width: 400,
      height: 300,
      getContext: () => ctx,
      style: {},
      getBoundingClientRect: () => ({ width: 400, height: 300, left: 0, top: 0 }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const game = createGame({ manifest: MANIFEST, config: {}, scenes: [s] }, { canvas: canvas as never, seed: 1 });
    game.stepFrames(2);
    game.render(0.5); // mid-interpolation
    const drawn = log.filter((r) => !(r.op === "fillRect" && r.args[2] === 400));
    expect(drawn[0].t[4]).not.toBe(0); // the mover is offset
    expect(drawn[1].t).toEqual([1, 0, 0, 1, 0, 0]); // the next entity is back at identity
  });
});
