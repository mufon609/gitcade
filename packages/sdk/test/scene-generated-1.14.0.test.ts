import { describe, it, expect } from "vitest";
import { SceneSchema, resolveSceneInheritance } from "../src/index.js";

/**
 * 1.14.0 — `scene.generated`, the generated-artifact provenance field. A scene that is the
 * committed OUTPUT of a generator script carries `{ by, contentHash }` so the two writers that both
 * legitimately edit scene JSON (a regenerating script; the platform's remix flow) can detect each
 * other instead of silently clobbering. The SDK's whole involvement is reserving the shape: the
 * field must parse, must stay optional, and must be inert — the runtime and validator ignore it,
 * and inheritance never propagates it (provenance describes a FILE, not a resolved scene).
 */
describe("scene.generated — provenance is accepted, optional, and inert", () => {
  it("parses with and without the stamp, and rejects a malformed one", () => {
    expect(SceneSchema.safeParse({ id: "s" }).success).toBe(true);
    expect(
      SceneSchema.safeParse({ id: "s", generated: { by: "scripts/gen-level.mjs", contentHash: "abc123" } }).success,
    ).toBe(true);
    expect(SceneSchema.safeParse({ id: "s", generated: { by: "scripts/gen-level.mjs" } }).success).toBe(true); // hash optional
    expect(SceneSchema.safeParse({ id: "s", generated: { by: "" } }).success).toBe(false); // empty generator name
    expect(SceneSchema.safeParse({ id: "s", generated: { by: "x", extra: 1 } }).success).toBe(false); // strict shape
  });

  it("is never inherited: a merged child carries no stamp, not even its base's", () => {
    const base = SceneSchema.parse({ id: "base", generated: { by: "scripts/gen-base.mjs", contentHash: "b" } });
    const child = SceneSchema.parse({ id: "child", extends: "base" });
    const stamped = SceneSchema.parse({ id: "stamped", extends: "base", generated: { by: "scripts/gen-child.mjs", contentHash: "c" } });
    const resolved = resolveSceneInheritance([base, child, stamped]);
    const byId = new Map(resolved.map((s) => [s.id, s]));
    // A MERGED scene is a runtime construct, not the committed file a stamp describes — so the
    // merge blanks it: the base's stamp must not masquerade as the child's provenance, and the
    // child's own is gone with `extends`/`overrides`. A scene that goes through no merge is
    // returned as-is and keeps its own (accurate) stamp.
    expect(byId.get("child")!.generated).toBeUndefined();
    expect(byId.get("stamped")!.generated).toBeUndefined();
    expect(byId.get("base")!.generated?.by).toBe("scripts/gen-base.mjs");
  });
});
