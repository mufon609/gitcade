import { describe, it, expect } from "vitest";
import { SceneSchema } from "../src/index.js";
import { checkAdvisories } from "../src/validate/rules.js";





describe("validator behavior-ordering advisories", () => {
  it("warns when a mover sets velocity with no integrator", () => {
    const scene = SceneSchema.parse({
      id: "s",
      entities: [{ id: "e", behaviors: [{ type: "ai-chase", params: { targetTag: "p", speed: 1 } }] }],
    });
    const issues = checkAdvisories([scene]);
    expect(issues.some((i) => i.code === "mover-without-integrator")).toBe(true);
  });

  it("does NOT warn when a velocity integrator follows the mover", () => {
    const scene = SceneSchema.parse({
      id: "s",
      entities: [
        { id: "e", behaviors: [{ type: "ai-chase", params: { targetTag: "p", speed: 1 } }, { type: "velocity", params: {} }] },
      ],
    });
    const issues = checkAdvisories([scene]);
    expect(issues.some((i) => i.code === "mover-without-integrator")).toBe(false);
  });

  it("warns on scale-by-state(velocity) ordered AFTER velocity — even inside a spawn prototype", () => {
    const scene = SceneSchema.parse({
      id: "s",
      entities: [],
      systems: [
        {
          type: "wave-spawner",
          params: {
            prototype: {
              id: "enemy",
              behaviors: [
                { type: "ai-chase", params: { targetTag: "p", speed: 1 } },
                { type: "velocity", params: {} },
                { type: "scale-by-state", params: { target: "velocity", mode: "multiply" } },
              ],
            },
          },
        },
      ],
    });
    const issues = checkAdvisories([scene]);
    const adv = issues.find((i) => i.code === "scale-ramp-after-integrator");
    expect(adv).toBeDefined();
    expect(adv?.where).toContain("prototype (enemy)");
  });

  it("does NOT warn when scale-by-state(velocity) precedes velocity (correct order)", () => {
    const scene = SceneSchema.parse({
      id: "s",
      entities: [
        {
          id: "e",
          behaviors: [
            { type: "ai-chase", params: { targetTag: "p", speed: 1 } },
            { type: "scale-by-state", params: { target: "velocity", mode: "multiply" } },
            { type: "velocity", params: {} },
          ],
        },
      ],
    });
    const issues = checkAdvisories([scene]);
    expect(issues.some((i) => i.code === "scale-ramp-after-integrator")).toBe(false);
  });

});
