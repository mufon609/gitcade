import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SceneSchema } from "../src/schema/scene.js";
import { BUILTIN_PARAM_KEYS, checkUnknownParams, collectParamRefs } from "../src/validate/rules.js";
import { BUILTIN_BEHAVIOR_TYPES, BUILTIN_SYSTEM_TYPES } from "../src/index.js";
import { validateGame } from "../src/validate/index.js";

/**
 * UNKNOWN SETTINGS — a misspelled param throws nothing: the part falls back to its default and the
 * game ships quietly broken (`"sped"` left Paddlok's player unable to move and still validated).
 */

const box = { sprite: { kind: "shape", shape: "rect", color: "#fff" }, size: { w: 4, h: 4 }, position: { x: 0, y: 0 } };
const scene = (raw: unknown) => SceneSchema.parse(raw);
const builtin = (_k: string, type: string) =>
  BUILTIN_PARAM_KEYS[type] && { keys: new Set(BUILTIN_PARAM_KEYS[type]), level: "error" as const };

describe("the built-in settings table", () => {
  const root = path.resolve(__dirname, "..", "src", "runtime");
  const READ = /\b(?:num|str|bool|strArray)\(\s*params\s*,\s*"(\w+)"|\bparams\.(\w+)/g;

  it("lists exactly the settings each built-in's source reads", () => {
    for (const [dir, types] of [["behaviors", BUILTIN_BEHAVIOR_TYPES], ["systems", BUILTIN_SYSTEM_TYPES]] as const) {
      for (const type of types) {
        const src = fs.readFileSync(path.join(root, dir, `${type}.ts`), "utf8").replace(/^import.*$/gm, "");
        const reads = new Set([...src.matchAll(READ)].map((m) => m[1] ?? m[2]));
        expect([...reads].sort(), type).toEqual([...BUILTIN_PARAM_KEYS[type]!].sort());
      }
    }
  });
});

describe("checkUnknownParams", () => {
  it("names the misspelled setting, where it is, and what was probably meant", () => {
    const issues = checkUnknownParams(
      collectParamRefs([
        scene({ id: "main", entities: [{ id: "p", ...box, behaviors: [{ type: "keyboard-axis", params: { axis: "y", sped: 1 } }] }], systems: [] }),
      ]),
      builtin,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ level: "error", code: "unknown-param", where: "main.entities[0:p].behaviors[0].params.sped" });
    expect(issues[0]!.message).toMatch(/Did you mean "speed"\?/);
  });

  it("looks inside spawn prototypes, override patches and prototypeOverrides", () => {
    const refs = collectParamRefs([
      scene({
        id: "main",
        entities: [],
        systems: [
          {
            type: "spawner",
            params: {
              prototype: { id: "b", behaviors: [{ type: "velocity", params: { vxx: 1 } }] },
              prototypeOverrides: [{ type: "velocity", params: { vyy: 1 } }],
            },
          },
        ],
        overrides: [{ id: "x", behaviors: [{ type: "velocity", params: { vzz: 1 } }] }],
      }),
    ]);
    expect(checkUnknownParams(refs, builtin).map((i) => i.where)).toEqual([
      "main.systems[0:spawner].params.prototype.behaviors[0].params.vxx",
      "main.systems[0:spawner].params.prototypeOverrides[0].params.vyy",
      "main.overrides[0:x].behaviors[0].params.vzz",
    ]);
  });

  it("leaves annotation keys and uncatalogued types alone", () => {
    const refs = collectParamRefs([
      scene({
        id: "main",
        entities: [],
        systems: [
          { type: "aabb-collision", params: { _note: "player vs enemy", pairs: [] } },
          { type: "someone-elses-part", params: { anything: true } },
        ],
      }),
    ]);
    expect(checkUnknownParams(refs, builtin)).toEqual([]);
  });
});

describe("validateGame on a game with its own parts", () => {
  /** A game whose one custom system is `source`, given `params`. */
  async function issuesFor(source: string, params: Record<string, unknown>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-params-"));
    try {
      fs.mkdirSync(path.join(dir, "src", "scenes"), { recursive: true });
      fs.writeFileSync(path.join(dir, "game.json"), "{}");
      fs.writeFileSync(path.join(dir, "config.json"), "{}");
      fs.writeFileSync(path.join(dir, "src", "parts.ts"), source);
      fs.writeFileSync(
        path.join(dir, "src", "scenes", "main.json"),
        JSON.stringify({ id: "main", entities: [], systems: [{ type: "mine", params }] }),
      );
      return (await validateGame(dir)).issues.filter((i) => i.code === "unknown-param");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const reads = 'r.registerSystem("mine", (w, params) => { num(params, "growBy", 1); });';

  it("rejects a setting whose name appears nowhere in the game's source", async () => {
    const [issue, ...rest] = await issuesFor(reads, { growBuy: true });
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ level: "error" });
    expect(issue!.message).toMatch(/Did you mean "growBy"\?/);
  });

  it("accepts a setting the source mentions in any form", async () => {
    expect(await issuesFor(`const KEY = "rate"; ${reads}`, { growBy: true, rate: true })).toEqual([]);
  });

  it("only warns when the source reads settings generically", async () => {
    const generic = 'r.registerSystem("mine", (w, params) => { for (const [k, v] of Object.entries(params)) w.state[k] = v; });';
    expect(await issuesFor(generic, { whatever: true })).toMatchObject([{ level: "warning" }]);
  });
});
