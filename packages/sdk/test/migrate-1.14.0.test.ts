import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  planMigration,
  applyMigration,
  resolveMigrationPath,
  applyMigrationSteps,
  type MigrationCatalog,
  type PartMigration,
} from "../src/migrate/index.js";
import { JsonEditor, parseWithSpans } from "../src/migrate/json-edit.js";

/**
 * 1.14.0 — `gitcade migrate`, the codemod that lets the catalog evolve.
 *
 * The anchor of this suite is the REAL `score@2.0.0` migration, reproduced from git: the two
 * fixtures below are the literal before/after of commit d97c903, which a human did by hand across
 * five games and two proofs. If the codemod reproduces both halves exactly, the format is right;
 * if it reproduces only the repin, the format is a version-string rewriter wearing a migration's
 * name — which is the failure mode worth guarding against, because that version is silently WRONG
 * for the unpinned consumers.
 */
let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-migrate-"));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Write a throwaway game: `game.json` + one scene, in the canonical 2-space format. */
function game(libraryVersion: string, scene: unknown, sceneFile = "play.json"): string {
  fs.mkdirSync(path.join(tmp, "src", "scenes"), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, "game.json"),
    JSON.stringify({ slug: "t", name: "T", sdkVersion: "1.14.0", libraryVersion }, null, 2) + "\n",
  );
  fs.writeFileSync(path.join(tmp, "src", "scenes", sceneFile), JSON.stringify(scene, null, 2) + "\n");
  return path.join("src", "scenes", sceneFile);
}

function readScene(file = "play.json"): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(tmp, "src", "scenes", file), "utf8")) as Record<string, unknown>;
}

/** The real `score` history, exactly as the library ships it. */
const SCORE_MIGRATION: PartMigration = {
  from: "1.0.0",
  to: "2.0.0",
  summary: "`persist` now defaults to false.",
  steps: [{ op: "default-changed", param: "persist", was: true, now: false }],
};
const CATALOG: MigrationCatalog = {
  version: "2.0.0",
  parts: [{ id: "score", version: "2.0.0", migrations: [SCORE_MIGRATION] }],
};

describe("gitcade migrate — the real score@2.0.0 migration, reproduced", () => {
  it("PINNED consumer: repins and drops the now-redundant explicit value (breakout's exact diff)", () => {
    // Verbatim from `git show d97c903~1:games/breakout/src/scenes/play-base.json`.
    game("1.13.0", {
      id: "play",
      systems: [{ type: "score", part: "score@1.0.0", params: { scoreKey: "score", highKey: "best", persist: false } }],
    });

    const plan = planMigration(tmp, CATALOG);
    applyMigration(plan);

    // Verbatim from the same file AFTER d97c903.
    expect(readScene().systems).toEqual([
      { type: "score", part: "score@2.0.0", params: { scoreKey: "score", highKey: "best" } },
    ]);
  });

  it("UNPINNED consumer: materializes the old default and adds NO pin (arena-mobs' exact diff)", () => {
    // Verbatim from `git show d97c903~1:packages/library/proofs/arena-mobs/src/scenes/main.json`.
    // This instance has no `part` field at all, so the validator never forced anything — and it is
    // the ONLY consumer in this repo's history whose behavior would have silently changed.
    game("1.13.0", {
      id: "main",
      systems: [{ type: "score", params: { scoreKey: "kills", highKey: "best", storageKey: "arena.best" } }],
    });

    const plan = planMigration(tmp, CATALOG);
    applyMigration(plan);

    expect(readScene().systems).toEqual([
      { type: "score", params: { scoreKey: "kills", highKey: "best", storageKey: "arena.best", persist: true } },
    ]);
  });

  it("leaves an explicit non-default value alone — a default move is not a value rewrite", () => {
    game("1.13.0", {
      id: "play",
      systems: [{ type: "score", part: "score@1.0.0", params: { scoreKey: "s", persist: true } }],
    });
    applyMigration(planMigration(tmp, CATALOG));
    expect(readScene().systems).toEqual([
      { type: "score", part: "score@2.0.0", params: { scoreKey: "s", persist: true } },
    ]);
  });

  it("bumps game.json's libraryVersion without reformatting the manifest", () => {
    game("1.13.0", { id: "play", systems: [] });
    const before = fs.readFileSync(path.join(tmp, "game.json"), "utf8");
    applyMigration(planMigration(tmp, CATALOG));
    const after = fs.readFileSync(path.join(tmp, "game.json"), "utf8");
    expect(after).toBe(before.replace('"libraryVersion": "1.13.0"', '"libraryVersion": "2.0.0"'));
  });

  it("a part with NO migration data blocks instead of repinning blind", () => {
    // The teeth: strip the migration and the codemod must refuse, not silently move the pin.
    game("1.13.0", {
      id: "play",
      systems: [{ type: "score", part: "score@1.0.0", params: { scoreKey: "s" } }],
    });
    const bare: MigrationCatalog = { version: "2.0.0", parts: [{ id: "score", version: "2.0.0" }] };
    const plan = planMigration(tmp, bare);
    expect(plan.files[0].edits[0].blocked).toMatch(/no migration path/);
    expect(plan.files[0].skip?.kind).toBe("blocked");
    applyMigration(plan);
    expect((readScene().systems as Array<{ part: string }>)[0].part).toBe("score@1.0.0"); // untouched
  });
});

describe("gitcade migrate — files it refuses to write", () => {
  const stale = { type: "score", part: "score@1.0.0", params: { scoreKey: "s" } };

  it("will not write a GENERATED scene — the generator is the source", () => {
    game("1.13.0", {
      id: "play",
      systems: [stale],
      generated: { by: "scripts/gen-level.mjs", contentHash: "abc" },
    });
    const plan = planMigration(tmp, CATALOG);
    expect(plan.files[0].skip?.kind).toBe("generated");
    expect(plan.files[0].skip?.detail).toMatch(/gen-level\.mjs/);
    applyMigration(plan);
    expect((readScene().systems as Array<{ part: string }>)[0].part).toBe("score@1.0.0");
  });

  it("PRESERVES hand formatting — only the bytes that change are rewritten", () => {
    // The house style inlines a whole behavior instance on one line while expanding the containers
    // around it. Re-serializing would reformat every line (measured: 21 of the 25 shipped scenes
    // differ from their own canonical re-serialization), burying a one-line migration in a
    // whole-file diff. So the writer splices, and everything it did not touch must survive.
    fs.mkdirSync(path.join(tmp, "src", "scenes"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "game.json"),
      JSON.stringify({ slug: "t", name: "T", sdkVersion: "1.14.0", libraryVersion: "1.13.0" }, null, 2) + "\n",
    );
    const before = [
      "{",
      '  "id": "play",',
      '  "size": { "width": 800, "height": 600 },',
      '  "systems": [',
      '    { "type": "score", "part": "score@1.0.0", "params": { "scoreKey": "score", "highKey": "best", "persist": false } },',
      '    { "type": "aabb-collision", "params": { "pairs": [["ball", "paddle"]] } }',
      "  ]",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(tmp, "src", "scenes", "play.json"), before);

    applyMigration(planMigration(tmp, CATALOG));
    const after = fs.readFileSync(path.join(tmp, "src", "scenes", "play.json"), "utf8");

    // Exactly the pin and the redundant param moved; every other byte is identical.
    expect(after).toBe(
      before
        .replace('"score@1.0.0"', '"score@2.0.0"')
        .replace('"highKey": "best", "persist": false', '"highKey": "best"'),
    );
    expect(after.split("\n")).toHaveLength(before.split("\n").length); // no reflow
  });

  it("adds a param to an instance that has NO params bag at all", () => {
    game("1.13.0", { id: "play", systems: [{ type: "score" }] });
    applyMigration(planMigration(tmp, CATALOG));
    expect(readScene().systems).toEqual([{ type: "score", params: { persist: true } }]);
  });

  it("a `manual` step blocks its whole file rather than half-migrating it", () => {
    const cat: MigrationCatalog = {
      version: "2.0.0",
      parts: [
        { id: "score", version: "2.0.0", migrations: [SCORE_MIGRATION] },
        {
          id: "camera-follow",
          version: "2.0.0",
          migrations: [{ from: "1.0.0", to: "2.0.0", summary: "different thing, same name", steps: [{ op: "manual", note: "add it to systems by hand" }] }],
        },
      ],
    };
    game("1.13.0", {
      id: "play",
      systems: [stale, { type: "camera-follow", part: "camera-follow@1.0.0" }],
    });
    const plan = planMigration(tmp, cat);
    expect(plan.files[0].edits.find((e) => e.partId === "camera-follow")?.blocked).toMatch(/by hand/);
    expect(plan.files[0].skip?.kind).toBe("blocked");
    applyMigration(plan);
    // Neither instance moved — a file needing a human is never partly rewritten.
    const systems = readScene().systems as Array<{ part: string }>;
    expect(systems[0].part).toBe("score@1.0.0");
    expect(systems[1].part).toBe("camera-follow@1.0.0");
  });

  it("an UNPINNED instance of a multi-hop part is reported, never guessed at", () => {
    const cat: MigrationCatalog = {
      version: "2.0.0",
      parts: [
        {
          id: "wave-spawner",
          version: "1.1.1",
          migrations: [
            { from: "1.0.0", to: "1.1.0", summary: "additive", steps: [] },
            { from: "1.1.0", to: "1.1.1", summary: "clamp fix", steps: [] },
          ],
        },
      ],
    };
    game("1.13.0", { id: "play", systems: [{ type: "wave-spawner", params: { interval: 1 } }] });
    const plan = planMigration(tmp, cat);
    expect(plan.files[0].advisories[0]).toMatch(/no part pin.*2 migration hops/s);
    expect(plan.files[0].edits).toHaveLength(0);
  });
});

describe("gitcade migrate — coverage of the authored surface", () => {
  it("migrates a pin nested in a spawner PROTOTYPE, not just top-level declarations", () => {
    // A prototype is a whole entity def inside params, built at spawn time — the position the
    // part-pin scan historically missed.
    game("1.13.0", {
      id: "play",
      systems: [
        {
          type: "wave-spawner",
          params: { prototype: { id: "mob", behaviors: [{ type: "score", part: "score@1.0.0", params: { scoreKey: "s" } }] } },
        },
      ],
    });
    applyMigration(planMigration(tmp, CATALOG));
    const proto = (readScene().systems as Array<{ params: { prototype: { behaviors: Array<{ part: string }> } } }>)[0]
      .params.prototype;
    expect(proto.behaviors[0].part).toBe("score@2.0.0");
  });

  it("migrates every scene file in the game, not just the entry scene", () => {
    game("1.13.0", { id: "play", systems: [{ type: "score", part: "score@1.0.0" }] }, "play.json");
    fs.writeFileSync(
      path.join(tmp, "src", "scenes", "over.json"),
      JSON.stringify({ id: "over", systems: [{ type: "score", part: "score@1.0.0" }] }, null, 2) + "\n",
    );
    applyMigration(planMigration(tmp, CATALOG));
    for (const f of ["play.json", "over.json"]) {
      expect((readScene(f).systems as Array<{ part: string }>)[0].part, f).toBe("score@2.0.0");
    }
  });

  it("reports nothing when every pin already resolves", () => {
    game("2.0.0", { id: "play", systems: [{ type: "score", part: "score@2.0.0" }] });
    const plan = planMigration(tmp, CATALOG);
    expect(plan.hasWork).toBe(false);
    expect(plan.files).toHaveLength(0);
  });

  it("errors instead of guessing when no catalog is installed", () => {
    game("1.13.0", { id: "play", systems: [] });
    const plan = planMigration(tmp, null);
    expect(plan.errors[0]).toMatch(/no @gitcade\/library catalog/);
    expect(plan.hasWork).toBe(false);
  });
});

describe("migration steps — the pure transform", () => {
  it("resolveMigrationPath chains hops in order, and refuses a gap or a cycle", () => {
    const hops: PartMigration[] = [
      { from: "1.0.0", to: "1.1.0", summary: "a", steps: [] },
      { from: "1.1.0", to: "2.0.0", summary: "b", steps: [] },
    ];
    expect(resolveMigrationPath(hops, "1.0.0", "2.0.0")?.map((h) => h.to)).toEqual(["1.1.0", "2.0.0"]);
    expect(resolveMigrationPath(hops, "1.1.0", "2.0.0")?.map((h) => h.to)).toEqual(["2.0.0"]);
    expect(resolveMigrationPath(hops, "2.0.0", "2.0.0")).toEqual([]); // already there
    expect(resolveMigrationPath(hops, "0.9.0", "2.0.0")).toBeNull(); // gap: nothing starts at 0.9.0
    expect(resolveMigrationPath([{ from: "1.0.0", to: "1.0.0", summary: "x", steps: [] }], "1.0.0", "2.0.0")).toBeNull();
  });

  it("rename-param keeps the key's POSITION so the diff stays one line", () => {
    const params: Record<string, unknown> = { a: 1, old: 2, z: 3 };
    const out = applyMigrationSteps(params, [
      { from: "1.0.0", to: "2.0.0", summary: "renamed", steps: [{ op: "rename-param", from: "old", to: "fresh" }] },
    ]);
    expect(Object.keys(params)).toEqual(["a", "fresh", "z"]);
    expect(params.fresh).toBe(2);
    expect(out.changes).toEqual(["params.old → params.fresh"]);
  });

  it("remove-param always warns — it is the one step that cannot preserve behavior", () => {
    const params: Record<string, unknown> = { cooldown: 0.8, to: "b" };
    const out = applyMigrationSteps(params, [
      {
        from: "1.0.0",
        to: "2.0.0",
        summary: "edge-triggered now",
        steps: [{ op: "remove-param", param: "cooldown", note: "the timer is gone" }],
      },
    ]);
    expect(params).toEqual({ to: "b" });
    expect(out.warnings[0]).toMatch(/could not be carried over — the timer is gone/);
  });

  it("a manual step blocks and stops, leaving later steps unapplied", () => {
    const params: Record<string, unknown> = { keep: 1 };
    const out = applyMigrationSteps(params, [
      {
        from: "1.0.0",
        to: "2.0.0",
        summary: "s",
        steps: [{ op: "manual", note: "do it yourself" }, { op: "remove-param", param: "keep" }],
      },
    ]);
    expect(out.blocked).toBe("do it yourself");
    expect(params).toEqual({ keep: 1 }); // the step after the block never ran
  });

  it("default-changed compares STRUCTURALLY, so key order never decides an outcome", () => {
    const params: Record<string, unknown> = { opts: { b: 2, a: 1 } };
    applyMigrationSteps(params, [
      {
        from: "1.0.0",
        to: "2.0.0",
        summary: "s",
        steps: [{ op: "default-changed", param: "opts", was: null, now: { a: 1, b: 2 } }],
      },
    ]);
    expect(params.opts).toBeUndefined(); // equals the new default despite the differing key order
  });
});

/**
 * The safety net under the format-preserving writer: the span parser must reproduce a file it did
 * not edit, byte for byte, and its spans must land exactly on the values they describe. Run against
 * every REAL authored scene in the monorepo rather than fixtures — those are the files the tool will
 * be pointed at, and they carry the whole range of hand-formatting (inlined leaf objects, nested
 * spawner prototypes, lumen's row-per-line tilemaps). Skipped outside the monorepo.
 */
describe("the span parser round-trips real authored scenes", () => {
  const repo = path.resolve(__dirname, "..", "..", "..");
  const roots = [
    path.join(repo, "games"),
    path.join(repo, "packages", "library", "proofs"),
    path.join(repo, "examples"),
  ];

  function sceneFiles(): string[] {
    const out: string[] = [];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      for (const g of fs.readdirSync(root)) {
        const dir = path.join(root, g, "src", "scenes");
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) out.push(path.join(dir, f));
      }
    }
    return out;
  }

  it("re-emits every shipped scene unchanged when nothing is spliced", () => {
    const files = sceneFiles();
    if (files.length === 0) return; // not in the monorepo
    expect(files.length).toBeGreaterThan(20); // guard against silently testing nothing
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      expect(new JsonEditor(text).result(), f).toBe(text);
      const node = parseWithSpans(text);
      expect(node.kind, f).toBe("object");
      const keys = (node as Extract<typeof node, { kind: "object" }>).members.map((m) => m.key);
      expect(keys, f).toEqual(Object.keys(JSON.parse(text) as object));
    }
  });

  it("spans locate values exactly — every member's own text re-parses to its value", () => {
    const files = sceneFiles();
    if (files.length === 0) return;
    let checked = 0;
    const walk = (node: ReturnType<typeof parseWithSpans>, text: string, value: unknown): void => {
      if (node.kind === "object") {
        for (const m of node.members) {
          expect(JSON.parse(text.slice(m.value.span.start, m.value.span.end))).toEqual(
            (value as Record<string, unknown>)[m.key],
          );
          checked++;
          walk(m.value, text, (value as Record<string, unknown>)[m.key]);
        }
      } else if (node.kind === "array") {
        node.items.forEach((it, i) => walk(it, text, (value as unknown[])[i]));
      }
    };
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      walk(parseWithSpans(text), text, JSON.parse(text));
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
