import { describe, it, expect } from "vitest";
import { SceneSchema } from "../src/index.js";
import { checkAdvisories } from "../src/validate/rules.js";


// ── WS①: renderer background.layers + tilemap fallback tint ──────────────────

// ── WS③: validator advisories ───────────────────
function scene(entities: unknown[]) {
  return SceneSchema.parse({ id: "play", entities });
}


describe("validator advisories", () => {
  it("warns on a HUD entity in the top-left corner button zone", () => {
    const issues = checkAdvisories([scene([{ id: "hud-score", tags: ["hud"], position: { x: 12, y: 10 }, size: { w: 160, h: 24 } }])]);
    expect(issues.some((i) => i.code === "hud-corner-button" && i.level === "warning")).toBe(true);
  });

  it("does NOT warn on HUD cleared to x:60", () => {
    const issues = checkAdvisories([scene([{ id: "hud-score", tags: ["hud"], position: { x: 60, y: 10 }, size: { w: 160, h: 24 } }])]);
    expect(issues.some((i) => i.code === "hud-corner-button")).toBe(false);
  });

  it("warns on a near-full-field rect anchored at center coords", () => {
    const issues = checkAdvisories([scene([{ id: "tap", tags: ["ui"], position: { x: 400, y: 300 }, size: { w: 800, h: 600 } }])]);
    expect(issues.some((i) => i.code === "fullfield-rect-offset" && i.level === "warning")).toBe(true);
  });

  it("does NOT warn on a full-field rect anchored at {0,0}", () => {
    const issues = checkAdvisories([scene([{ id: "tap", tags: ["ui"], position: { x: 0, y: 0 }, size: { w: 800, h: 600 } }])]);
    expect(issues.some((i) => i.code === "fullfield-rect-offset")).toBe(false);
  });

  it("does NOT warn on an edge-anchored scrolling decor tile (no false positive)", () => {
    const issues = checkAdvisories([scene([{ id: "bg-b", tags: ["decor"], position: { x: 800, y: 0 }, size: { w: 800, h: 600 } }])]);
    expect(issues.some((i) => i.code === "fullfield-rect-offset")).toBe(false);
  });
});
