import { describe, it, expect } from "vitest";
import { createLibraryRegistry } from "../src/registry.js";
import { LIBRARY_BEHAVIOR_TYPES } from "../src/behaviors/index.js";
import { LIBRARY_SYSTEM_TYPES } from "../src/systems/index.js";

describe("library registration", () => {
  it("registers every behavior and system it lists, alongside the SDK built-ins", () => {
    const registry = createLibraryRegistry();
    for (const type of [...LIBRARY_BEHAVIOR_TYPES, "velocity"]) expect(registry.hasBehavior(type), type).toBe(true);
    for (const type of [...LIBRARY_SYSTEM_TYPES, "aabb-collision"]) expect(registry.hasSystem(type), type).toBe(true);
  });
});
