import { describe, it, expect, afterAll } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SceneSchema } from "../src/schema/scene.js";
import { collectTypeRefs, checkRegisteredTypes } from "../src/validate/rules.js";
import { validateGame } from "../src/validate/index.js";

/**
 * TYPE EXISTENCE — the rule that makes "exit 0 = publishable" true for a game's whole scene
 * graph, not just its entry scene.
 *
 * The gap this closes: the smoke boot builds ONLY the entry scene, so a behavior/system `type`
 * that no registry supplies used to pass `gitcade validate` and then throw
 * `unknown behavior type` the moment a player reached that scene — a published game that
 * cannot run. `part` pins could not catch it either: they are OPTIONAL provenance, while
 * `type` is what the runtime actually looks up.
 */

const scene = (raw: unknown) => SceneSchema.parse(raw);

const known = {
  behaviors: new Set(["velocity", "sprite-animate"]),
  systems: new Set(["aabb-collision"]),
};

describe("collectTypeRefs", () => {
  it("finds types in all four authored positions, including nested spawn prototypes", () => {
    const refs = collectTypeRefs([
      scene({
        id: "main",
        entities: [
          {
            id: "ball",
            sprite: { kind: "shape", shape: "circle", color: "#fff" },
            size: { w: 4, h: 4 },
            position: { x: 0, y: 0 },
            behaviors: [{ type: "velocity", params: {} }],
          },
        ],
        // A spawner carries a whole entity def in its params; those behaviors are built at
        // SPAWN time, so a bad type there throws mid-run rather than at scene load.
        systems: [
          {
            type: "aabb-collision",
            params: {
              prototype: {
                id: "bullet",
                behaviors: [{ type: "sprite-animate", params: {} }],
              },
            },
          },
        ],
        overrides: [{ id: "ball", behaviors: [{ type: "velocity", params: {} }] }],
      }),
    ]);

    expect(refs).toEqual([
      { kind: "behavior", type: "velocity", where: "main.entities[0:ball].behaviors[0].type" },
      { kind: "system", type: "aabb-collision", where: "main.systems[0].type" },
      {
        kind: "behavior",
        type: "sprite-animate",
        where: "main.systems[0].params.prototype.behaviors[0].type",
      },
      { kind: "behavior", type: "velocity", where: "main.overrides[0:ball].behaviors[0].type" },
    ]);
  });

  it("does not double-report a top-level behavior when walking its params", () => {
    const refs = collectTypeRefs([
      scene({
        id: "main",
        entities: [
          {
            id: "e",
            sprite: { kind: "shape", shape: "rect", color: "#fff" },
            size: { w: 1, h: 1 },
            position: { x: 0, y: 0 },
            behaviors: [{ type: "velocity", params: { nested: { deep: true } } }],
          },
        ],
        systems: [],
      }),
    ]);
    expect(refs).toHaveLength(1);
  });
});

describe("checkRegisteredTypes", () => {
  const refs = (type: string, kind: "behavior" | "system" = "behavior") => [
    { kind, type, where: "main.x" },
  ];

  it("accepts every registered type", () => {
    expect(checkRegisteredTypes(collectTypeRefs([]), known, "error")).toEqual([]);
    expect(checkRegisteredTypes(refs("velocity"), known, "error")).toEqual([]);
    expect(checkRegisteredTypes(refs("aabb-collision", "system"), known, "error")).toEqual([]);
  });

  it("errors on an unregistered type and suggests the near miss", () => {
    const [issue] = checkRegisteredTypes(refs("velocty"), known, "error");
    expect(issue.level).toBe("error");
    expect(issue.code).toBe("unknown-behavior-type");
    expect(issue.message).toContain('Did you mean "velocity"?');
    expect(issue.where).toBe("main.x");
  });

  it("separates the behavior and system pools", () => {
    // A real system name in a behavior slot is still unregistered AS a behavior.
    expect(checkRegisteredTypes(refs("aabb-collision"), known, "error")).toHaveLength(1);
  });

  it("omits a suggestion when nothing is close", () => {
    const [issue] = checkRegisteredTypes(refs("totally-unrelated-name"), known, "error");
    expect(issue.message).not.toContain("Did you mean");
  });

  it("reports at the caller's level and appends its caveat", () => {
    const [issue] = checkRegisteredTypes(refs("velocty"), known, "warning", " (advisory: reason)");
    expect(issue.level).toBe("warning");
    expect(issue.message).toContain("(advisory: reason)");
  });
});

describe("validateGame — type existence end to end", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  /** A throwaway game dir. `os.tmpdir()` is outside the workspace on purpose — see the
   *  library-unresolvable case below, which depends on `@gitcade/library` NOT resolving. */
  function writeGame(files: Record<string, unknown | string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-types-"));
    dirs.push(dir);
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content, null, 2));
    }
    return dir;
  }

  /** `open` tier needs no libraryVersion, so the known-type set (SDK built-ins + this game's
   *  own registrations) is provably COMPLETE and the rule reports at error level. */
  const OPEN_MANIFEST = {
    name: "Mini",
    slug: "mini",
    version: "0.1.0",
    engine: "gitcade-sdk",
    sdkVersion: "0.1.0",
    entryPoint: "src/scenes/main.json",
    tier: "open",
  };

  const entryScene = {
    id: "main",
    entities: [
      {
        id: "ball",
        sprite: { kind: "shape", shape: "circle", color: "#fff" },
        size: { w: 10, h: 10 },
        position: { x: 10, y: 10 },
        behaviors: [{ type: "velocity", params: { vx: 5 } }],
      },
    ],
    systems: [],
    flow: { on: { "go-other": "other" } },
  };

  const badScene = (type: string) => ({
    id: "other",
    entities: [
      {
        id: "ghost",
        sprite: { kind: "shape", shape: "rect", color: "#fff" },
        size: { w: 10, h: 10 },
        position: { x: 10, y: 10 },
        behaviors: [{ type, params: {} }],
      },
    ],
    systems: [],
  });

  it("REGRESSION: rejects an unregistered type in a NON-ENTRY scene the smoke boot never builds", async () => {
    const res = await validateGame(
      writeGame({
        "game.json": OPEN_MANIFEST,
        "config.json": {},
        "src/scenes/main.json": entryScene,
        "src/scenes/other.json": badScene("velocty"),
      }),
    );
    const issue = res.issues.find((i) => i.code === "unknown-behavior-type");
    expect(issue?.level).toBe("error");
    expect(issue?.where).toBe("other.entities[0:ghost].behaviors[0].type");
    expect(res.ok).toBe(false);
  });

  it("accepts a type the game registers itself as a custom behavior", async () => {
    const res = await validateGame(
      writeGame({
        "game.json": OPEN_MANIFEST,
        "config.json": {},
        "src/scenes/main.json": entryScene,
        "src/scenes/other.json": badScene("my-custom-thing"),
        "src/custom-behaviors/index.ts":
          `export function register(r) { r.registerBehavior("my-custom-thing", () => {}); }`,
      }),
    );
    expect(res.issues.filter((i) => i.code === "unknown-behavior-type")).toEqual([]);
  });

  it("degrades to a warning when a custom type is registered under a computed name", async () => {
    const res = await validateGame(
      writeGame({
        "game.json": OPEN_MANIFEST,
        "config.json": {},
        "src/scenes/main.json": entryScene,
        "src/scenes/other.json": badScene("velocty"),
        // A computed name defeats static enumeration, so the set is not provably complete.
        "src/custom-behaviors/index.ts":
          `export function register(r) { for (const [k, fn] of Object.entries(M)) r.registerBehavior(k, fn); }`,
      }),
    );
    const issue = res.issues.find((i) => i.code === "unknown-behavior-type");
    expect(issue?.level).toBe("warning");
    expect(issue?.message).toContain("computed name");
  });

  it("degrades to a warning when the pinned library's registry cannot be enumerated", async () => {
    // An ecosystem game pins a library that is not installed beside this temp dir. The rule must
    // not invent errors for library types it cannot see — that would reject valid games.
    const res = await validateGame(
      writeGame({
        "game.json": { ...OPEN_MANIFEST, tier: "ecosystem", libraryVersion: "1.14.0" },
        "config.json": {},
        "src/scenes/main.json": entryScene,
        "src/scenes/other.json": badScene("velocty"),
      }),
    );
    const issue = res.issues.find((i) => i.code === "unknown-behavior-type");
    expect(issue?.level).toBe("warning");
    expect(issue?.message).toContain("could not be enumerated");
  });
});
