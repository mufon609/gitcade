import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { GameManifestSchema, type GameManifest } from "../schema/manifest.js";
import { ConfigSchema, type Config } from "../schema/config.js";
import { SceneSchema, type Scene } from "../schema/scene.js";
import { createGame } from "../load.js";
import {
  runDeterminismCheck,
  scriptedConformanceInput,
  seededRng,
  type DeterminismReport,
} from "../runtime/determinism.js";
import { createDefaultRegistry } from "../runtime/defaults.js";
import {
  type Issue,
  checkParams,
  checkUniqueIds,
  checkSceneRefs,
  checkFlowEvents,
  collectPartRefs,
  checkPartRefs,
  collectTypeRefs,
  checkRegisteredTypes,
  collectParamRefs,
  checkUnknownParams,
  BUILTIN_PARAM_KEYS,
  type KnownParams,
  checkAdvisories,
  type LibraryCatalog,
} from "./rules.js";

export type { Issue } from "./rules.js";

/** The outcome of validating a game directory. */
export interface ValidationResult {
  ok: boolean;
  dir: string;
  /** `true` once the manifest parsed; some checks are skipped if it didn't. */
  manifestOk: boolean;
  tier?: "ecosystem" | "open";
  issues: Issue[];
  /** Number of fixed frames the smoke boot ran (0 if it didn't run). */
  framesRun: number;
  /**
   * Determinism-conformance ADVISORY outcome (additive). Present only when the check ran — i.e. the
   * game booted on the SDK DEFAULT registry (built-ins only). A game using ANY `@gitcade/library`
   * OR custom part skips this IN-VALIDATOR check, because this Node validator can't construct its
   * registry; byte-replay for those games is owned instead by `@gitcade/library`'s cross-game
   * determinism-conformance suite (twice-run + committed cross-engine golden over every seed game +
   * proof). When present, `checked` is true; `deterministic` is the verdict and `divergedAtFrame`
   * the first mismatching frame. A non-deterministic verdict is a WARNING only — it never affects
   * {@link ValidationResult.ok}.
   */
  determinism?: { checked: boolean; deterministic?: boolean; divergedAtFrame?: number };
}

const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SMOKE_FRAMES = 60;
/**
 * Hard cap on the custom-behavior smoke fallback (`npm test`). The validator is the publish
 * gate, so a game whose test suite HANGS (a stray `game.start()`, an unresolved await) must fail
 * loudly here rather than wedge the gate forever. Generous: every in-repo suite finishes in
 * seconds; only a genuinely hung run hits it.
 */
const SMOKE_TEST_TIMEOUT_MS = 300_000;
/** Determinism advisory: fixed seed + frame budget for the twice-run conformance check. */
const DETERMINISM_SEED = 0x5eed;
const DETERMINISM_FRAMES = 120;

/**
 * Validate a GitCade game directory. Performs, in order:
 *  1. manifest (`game.json`) schema validation
 *  2. `config.json` schema validation
 *  3. scene schema validation (every `src/scenes/*.json`)
 *  4. the storage rule — ecosystem games must not touch raw localStorage/indexedDB
 *  5. the mechanical no-magic-numbers rule + `$cfg` resolution
 *  5b. cross-scene reference integrity — flow.on targets, `extends`, `levels`,
 *     `levelsComplete`, and `entryPoint` must resolve to a real scene id
 *  6. `partId@version` catalog resolution against the pinned libraryVersion
 *  6c. behavior/system `type` existence — every authored type (in EVERY scene, and in
 *     spawn prototypes) must resolve to a type the game's registry will hold. The smoke
 *     boot covers only the entry scene, so this is what makes the gate whole-graph
 *  6d. unknown settings — every authored param must be one its behavior/system reads, so a
 *     misspelled param is an error instead of a silent fallback to the part's default
 *  7. the smoke boot — build the entry scene and run {@link SMOKE_FRAMES} fixed
 *     frames headless (falls back to the game's own `npm test` when the game
 *     uses custom behaviors the default registry can't supply)
 *
 * `result.ok` is true iff there are zero error-level issues. Exit 0 = publishable.
 */
export async function validateGame(dir: string): Promise<ValidationResult> {
  const issues: Issue[] = [];
  const absDir = path.resolve(dir);
  let manifestOk = false;
  let tier: "ecosystem" | "open" | undefined;
  let framesRun = 0;

  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    return {
      ok: false,
      dir: absDir,
      manifestOk: false,
      issues: [{ level: "error", code: "no-dir", message: `not a directory: ${absDir}` }],
      framesRun: 0,
    };
  }

  // 1. Manifest
  let manifest: GameManifest | null = null;
  const manifestRaw = readJson(absDir, "game.json", issues, "manifest");
  if (manifestRaw !== undefined) {
    const parsed = GameManifestSchema.safeParse(manifestRaw);
    if (parsed.success) {
      manifest = parsed.data;
      manifestOk = true;
      tier = manifest.tier;
    } else {
      pushZod(issues, parsed.error, "game.json");
    }
  }

  // 2. Config
  let config: Config = {};
  const configRaw = readJson(absDir, "config.json", issues, "config");
  if (configRaw !== undefined) {
    const parsed = ConfigSchema.safeParse(configRaw);
    if (parsed.success) config = parsed.data;
    else pushZod(issues, parsed.error, "config.json");
  }

  // 3. Scenes
  const sceneDir = path.join(absDir, "src", "scenes");
  const scenes: Scene[] = [];
  const sceneFiles = fs.existsSync(sceneDir)
    ? fs.readdirSync(sceneDir).filter((f) => f.endsWith(".json"))
    : [];
  if (sceneFiles.length === 0) {
    issues.push({
      level: "error",
      code: "no-scenes",
      message: "no scene files found in src/scenes/*.json",
    });
  }
  for (const file of sceneFiles) {
    const raw = readJsonAt(path.join(sceneDir, file), issues, `scene ${file}`);
    if (raw === undefined) continue;
    const parsed = SceneSchema.safeParse(raw);
    if (parsed.success) scenes.push(parsed.data);
    else pushZod(issues, parsed.error, `src/scenes/${file}`);
  }

  // 4. Storage rule (ecosystem tier only)
  if (tier === "ecosystem") {
    issues.push(...scanRawStorage(absDir));
  }

  // 4b. Determinism source scan (warning-only, all tiers): wall-clock / Math.random in a
  //     game's simulation source desyncs replays/ghosts. The twice-run advisory below catches
  //     this for default-registry games, but a CUSTOM-part game skips that advisory — so scan
  //     the source directly, the root-cause companion to the runtime check. `main.ts` host glue
  //     is exempt (it legitimately reads the wall clock for non-sim concerns like offline credit).
  issues.push(...scanNonDeterministicSource(absDir));

  // 4c. Cross-engine transcendental scan (warning-only, all tiers): raw transcendental `Math.*`
  //     (sin/cos/atan2/pow/hypot/…) and the `**` operator are implementation-approximated, so they
  //     differ in the last ULP across JS engines — a value feeding the snapshot then drifts
  //     cross-engine and breaks ghosts / speedrun verification. Authors route them through
  //     `world.math`. Advisory only (promotion to a hard gate is a separate, deliberate decision).
  issues.push(...scanRawTranscendentals(absDir));

  // 5. No-magic-numbers + $cfg resolution
  if (scenes.length > 0) {
    issues.push(...checkParams(scenes, config));
  }

  // 5b. Cross-scene reference integrity: flow.on targets, scene `extends`,
  //     manifest `levels`/`levelsComplete`, and `entryPoint` must all resolve to a
  //     real scene id — a broken link would otherwise slip through to runtime.
  if (scenes.length > 0) {
    issues.push(...checkSceneRefs(scenes, manifest));
  }

  // 5d. Flow-edge event reconciliation (advisory, warning-only): a flow.on KEY naming an event that
  //     no part emits is a silently-dead transition (checkSceneRefs validates only the target). Collect
  //     the game's emitted-event vocabulary (engine channels + authored emit-param values + literal
  //     emits in the game's own source) and warn on any orphan key.
  if (scenes.length > 0) {
    issues.push(...checkFlowEvents(scenes, scanEmittedEventNames(absDir)));
  }

  // 5c. Identifier uniqueness: duplicate scene ids (a whole scene silently dropped)
  //     and duplicate entity ids within a scene (byId/parent/tag resolution collapses)
  //     — runtime-corrupting states the per-file schema structurally cannot see.
  if (scenes.length > 0) {
    issues.push(...checkUniqueIds(scenes));
  }

  // 6. Part catalog resolution
  const catalog = manifest?.libraryVersion ? loadLibraryCatalog(absDir) : null;
  if (scenes.length > 0) {
    const refs = collectPartRefs(scenes);
    issues.push(...checkPartRefs(refs, manifest?.libraryVersion, catalog));
  }

  // 6c. Registered-type existence: every behavior/system `type` must resolve to a type the
  //     game's runtime registry will actually hold. The smoke boot (step 7) builds only the
  //     ENTRY scene, so this is the only check that covers the whole scene graph — without it a
  //     typo'd type in a later scene or a spawn prototype ships green and throws in the player's
  //     face. Sources of truth, unioned: the SDK built-ins, the pinned library catalog, and the
  //     game's own `registerBehavior`/`registerSystem` calls.
  if (scenes.length > 0) {
    issues.push(...(await checkTypes(absDir, manifest, scenes, catalog)));
  }

  // 6d. Unknown settings: every authored param must be one its behavior/system reads. A misspelled
  //     param never throws — the part falls back to its default — so no other check can see it.
  if (scenes.length > 0) {
    issues.push(...checkUnknownParams(collectParamRefs(scenes), paramLookup(absDir, catalog)));
  }

  // 6b. Non-failing presentation advisories: HUD-under-corner-button and
  //     full-field-rect-at-center-coords. Warnings only — never affect `ok`.
  if (scenes.length > 0) {
    issues.push(...checkAdvisories(scenes));
  }

  // 7. Smoke boot — only attempt if the structural checks passed (errors so far
  //    would otherwise mask a confusing runtime failure).
  const hasErrors = issues.some((i) => i.level === "error");
  let determinism: ValidationResult["determinism"];
  if (!hasErrors && manifest && scenes.length > 0) {
    const smoke = await runSmoke(absDir, manifest, config, scenes);
    framesRun = smoke.framesRun;
    issues.push(...smoke.issues);

    // 7b. Determinism-conformance ADVISORY (warning-only; never affects `ok`). Only on the
    //     default-registry fast path (built-ins only). A game using library OR custom parts can't be
    //     booted by this Node validator (no registry to construct), so its byte-replay is owned by
    //     `@gitcade/library`'s cross-game determinism-conformance suite (twice-run + cross-engine
    //     golden); here it falls back to the static source scan (4b) as the in-validator signal.
    if (smoke.usedDefaultRegistry && !smoke.issues.some((i) => i.level === "error")) {
      const adv = runDeterminismAdvisory(manifest, config, scenes);
      issues.push(...adv.issues);
      determinism = {
        checked: true,
        deterministic: adv.report?.deterministic,
        divergedAtFrame: adv.report?.divergedAtFrame,
      };
    }
  }

  return {
    ok: !issues.some((i) => i.level === "error"),
    dir: absDir,
    manifestOk,
    tier,
    issues,
    framesRun,
    determinism,
  };
}

// ---------------------------------------------------------------------------
// Smoke boot
// ---------------------------------------------------------------------------

interface SmokeOutcome {
  framesRun: number;
  issues: Issue[];
  /**
   * True iff the game booted on the DEFAULT registry (the fast path) — i.e. it uses only
   * built-in/SDK parts. The in-validator determinism advisory runs only in this case; a game using
   * library OR custom parts (the `npm test` fallback) has its byte-replay owned by
   * `@gitcade/library`'s cross-game determinism-conformance suite (twice-run + cross-engine golden),
   * not from here — the Node validator can't construct its registry.
   */
  usedDefaultRegistry: boolean;
}

async function runSmoke(
  dir: string,
  manifest: GameManifest,
  config: Config,
  scenes: Scene[],
): Promise<SmokeOutcome> {
  // Fast path: boot with the default registry (works for any game using only
  // built-in/SDK behaviors — e.g. pure-JSON games like Paddlok). Seed the boot so the
  // smoke run is itself reproducible (it only asserts no-throw, so this changes no outcome).
  try {
    const game = createGame(
      { manifest, config, scenes },
      { canvas: null, rng: seededRng(DETERMINISM_SEED) },
    );
    game.stepFrames(SMOKE_FRAMES);
    return { framesRun: SMOKE_FRAMES, issues: [], usedDefaultRegistry: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const usesCustom = /unknown (behavior|system) type/.test(msg);
    if (!usesCustom) {
      return {
        framesRun: 0,
        issues: [{ level: "error", code: "smoke-failed", message: `smoke boot threw: ${msg}` }],
        usedDefaultRegistry: false,
      };
    }
    // Custom-behavior path: the default registry can't supply the game's custom
    // types. Defer to the game's own smoke test, which imports them via its
    // bundler/test runner.
    return runNpmSmoke(dir);
  }
}

function runNpmSmoke(dir: string): SmokeOutcome {
  const pkgPath = path.join(dir, "package.json");
  let hasTest = false;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
    hasTest = Boolean(pkg.scripts?.test);
  } catch {
    /* no package.json */
  }
  if (!hasTest) {
    return {
      framesRun: 0,
      issues: [
        {
          level: "error",
          code: "smoke-custom-no-test",
          message:
            "game uses custom behaviors but has no `test` script for the validator to run as its smoke test",
        },
      ],
      usedDefaultRegistry: false,
    };
  }
  // Deferred to the game's own runner, which imports the custom behaviors. Time-capped: a hung
  // suite (spawnSync would otherwise block indefinitely) is killed and reported as its own error.
  const res = spawnSync("npm", ["test", "--silent"], {
    cwd: dir,
    encoding: "utf8",
    stdio: "pipe",
    timeout: SMOKE_TEST_TIMEOUT_MS,
  });
  if (res.error && (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
    return {
      framesRun: 0,
      issues: [
        {
          level: "error",
          code: "smoke-test-timeout",
          message: `game smoke test (npm test) did not finish within ${SMOKE_TEST_TIMEOUT_MS / 1000}s and was killed — a hanging suite cannot gate publish; make the test run terminate (no game.start()/open handles in tests)`,
        },
      ],
      usedDefaultRegistry: false,
    };
  }
  if (res.status === 0) return { framesRun: SMOKE_FRAMES, issues: [], usedDefaultRegistry: false };
  return {
    framesRun: 0,
    issues: [
      {
        level: "error",
        code: "smoke-test-failed",
        message: `game smoke test (npm test) failed:\n${(res.stdout ?? "") + (res.stderr ?? "")}`.trim(),
      },
    ],
    usedDefaultRegistry: false,
  };
}

/**
 * The determinism-conformance ADVISORY (warning-only). Boots the game twice on the same seed +
 * the same scripted input, steps {@link DETERMINISM_FRAMES} fixed frames, and confirms the two
 * runs are byte-identical at every frame. A divergence is the reproducibility track's enemy
 * (replays, ghosts, seeded challenges all need a run to re-play identically), so it is surfaced —
 * but only as a WARNING, never an error: this check must not reject a previously-publishable game.
 *
 * Runs only on the default-registry fast path (the caller gates on `usedDefaultRegistry`); a
 * custom-part game is proven deterministic by its own suite instead. Any unexpected throw is
 * swallowed to a "no advisory" result — a non-authoritative check must never fail a validation.
 */
function runDeterminismAdvisory(
  manifest: GameManifest,
  config: Config,
  scenes: Scene[],
): { issues: Issue[]; report?: DeterminismReport } {
  try {
    const report = runDeterminismCheck(
      (rng) => createGame({ manifest, config, scenes }, { canvas: null, rng }),
      { seed: DETERMINISM_SEED, frames: DETERMINISM_FRAMES, script: scriptedConformanceInput() },
    );
    if (report.deterministic) return { issues: [], report };
    return {
      report,
      issues: [
        {
          level: "warning",
          code: "nondeterministic",
          message:
            `determinism advisory: two headless runs on the same seed + input diverged at frame ` +
            `${report.divergedAtFrame}/${report.frames}. Replays, ghosts, and seeded challenges need a ` +
            `run to reproduce byte-for-byte — route all simulation randomness through world.rng and keep ` +
            `wall-clock reads (Date.now/performance.now) out of behaviors/systems. (Advisory only — does ` +
            `not affect publishability.)`,
        },
      ],
    };
  } catch {
    return { issues: [] };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function scanRawStorage(dir: string): Issue[] {
  const issues: Issue[] = [];
  const banned = /\b(localStorage|sessionStorage|indexedDB)\b/;
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);

  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name))) {
        let text: string;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        if (banned.test(text)) {
          issues.push({
            level: "error",
            code: "raw-storage",
            message:
              "ecosystem games must persist via the SDK storage bridge (world.storage), not raw localStorage/sessionStorage/indexedDB — branch/fork switching would corrupt saves",
            where: path.relative(dir, full),
          });
        }
      }
    }
  };
  walk(dir);
  return issues;
}

/**
 * Scan a game's `src/` simulation source for entropy that desyncs a replay: `Math.random`
 * (route randomness through `world.rng`), and wall-clock reads `Date.now`/`performance.now`/
 * `new Date` (a fixed-timestep sim must derive time from `world.time`/`world.frame`). WARNING
 * only — never fails a publish — and exempts `main.ts` (host glue, allowed non-sim timing).
 * Mirrors {@link scanRawStorage}: the determinism advisory is a runtime check, this is its
 * static root-cause companion (and the in-validator determinism signal for any non-default-registry
 * game — library OR custom parts — whose byte-replay the twice-run advisory skips here and whose
 * authoritative check lives in `@gitcade/library`'s cross-game determinism-conformance suite).
 */
function scanNonDeterministicSource(dir: string): Issue[] {
  const issues: Issue[] = [];
  const banned = /\b(Math\.random|Date\.now|performance\.now|new Date)\b/;
  const srcDir = path.join(dir, "src");
  if (!fs.existsSync(srcDir)) return issues;
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);

  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name)) && ent.name !== "main.ts") {
        let text: string;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        if (banned.test(text)) {
          issues.push({
            level: "warning",
            code: "nondeterministic-source",
            message:
              "simulation source reads the wall clock or Math.random — these desync replays, ghosts, and seeded challenges. Route randomness through world.rng and derive time from world.time/world.frame (main.ts host glue is exempt)",
            where: path.relative(dir, full),
          });
        }
      }
    }
  };
  walk(srcDir);
  return issues;
}

/**
 * Scan a game's `src/` simulation source for RAW transcendental `Math.*` calls (sin/cos/tan/atan/
 * atan2/exp/log/pow/hypot/…) and the `**` exponentiation operator. ECMAScript leaves these
 * "implementation-approximated", so their LAST ULP differs across JS engines (V8/SpiderMonkey ship
 * fdlibm; JavaScriptCore binds the system libm) — a value computed from them that feeds the
 * simulation snapshot (rotation, velocity, camera shake, a gated branch) then drifts cross-engine
 * and breaks cross-browser ghosts and server-side speedrun verification. Authors route simulation
 * transcendentals through the engine-independent `world.math` seam (and prefer squared-distance, or
 * `world.math.hypot`, for lengths). Correctly-rounded ops (`Math.sqrt`/`abs`/`floor`/`round`/`min`/
 * `max`/`trunc`/`sign`) and the spec-fixed constants (`Math.PI`, `Math.LN2`, …) are bit-identical
 * everywhere and are NOT flagged.
 *
 * WARNING only — never fails a publish (promoting it to a hard gate is a separate, deliberate
 * decision, not a silent contract change) — and exempts `main.ts` host glue (render/audio/DOM math
 * there never reaches the snapshot). Mirrors {@link scanNonDeterministicSource}: the committed
 * cross-engine golden is the runtime anchor, this is its static, author-facing companion.
 */
function scanRawTranscendentals(dir: string): Issue[] {
  const issues: Issue[] = [];
  // Match the FUNCTION CALL form (trailing `(`), so the spec-fixed `Math.PI`/`Math.LN2` constants
  // and correctly-rounded `Math.sqrt`/`abs`/… are left alone. Longest names first so the alternation
  // is unambiguous. The `**` heuristic requires an operand char on the left so JSDoc `/**` and
  // markdown `**bold**` in comments don't trip it.
  const transcendental =
    /\bMath\.(sinh|cosh|tanh|asin|acos|atan2|atan|sin|cos|tan|expm1|exp|log10|log1p|log2|log|pow|cbrt|hypot)\s*\(/;
  const expOperator = /[\w$)\]]\s*\*\*\s*[\w$(.]/;
  const srcDir = path.join(dir, "src");
  if (!fs.existsSync(srcDir)) return issues;
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);

  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name)) && ent.name !== "main.ts") {
        let text: string;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        if (transcendental.test(text) || expOperator.test(text)) {
          issues.push({
            level: "warning",
            code: "raw-transcendental",
            message:
              "simulation source calls a raw transcendental Math.* (sin/cos/atan2/pow/hypot/…) or the ** operator — these are implementation-approximated and differ in the last ULP across JS engines, so a value feeding the snapshot drifts cross-engine and breaks ghosts/speedrun verification. Route simulation transcendentals through the engine-independent world.math seam (prefer squared-distance, or world.math.hypot, for lengths; main.ts host glue is exempt)",
            where: path.relative(dir, full),
          });
        }
      }
    }
  };
  walk(srcDir);
  return issues;
}

/**
 * Scan a game's `src/` for LITERAL event names it emits or declares (`emit("x")`, `defineChannel("x")`)
 * — the game-source half of {@link checkFlowEvents}'s emitted-event vocabulary (the engine channel
 * names and the authored emit-param VALUES are the other two halves). Best-effort + lenient: a
 * param-driven emit (`emit(name)`) carries no literal and isn't collected here (its name surfaces as a
 * scene-JSON param value instead), and the advisory it feeds is warning-only — so a miss never fails a
 * publish. Mirrors {@link scanNonDeterministicSource}'s walk.
 */
function scanEmittedEventNames(dir: string): Set<string> {
  const names = new Set<string>();
  const re = /\b(?:emit|defineChannel)\s*\(\s*["'`]([^"'`]+)["'`]/g;
  const srcDir = path.join(dir, "src");
  if (!fs.existsSync(srcDir)) return names;
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);

  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name))) {
        let text: string;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        for (const m of text.matchAll(re)) names.add(m[1]);
      }
    }
  };
  walk(srcDir);
  return names;
}

/**
 * Assemble the complete set of behavior/system types this game's registry will hold, then check
 * every authored `type` against it (see {@link checkRegisteredTypes}).
 *
 * The three sources mirror exactly what the game's own boot does: the SDK built-ins, the pinned
 * `@gitcade/library`'s registry, and the game's `registerBehavior`/`registerSystem` calls.
 *
 * The rule reports at ERROR level only when that set is provably complete. Two situations make it
 * incomplete, and each degrades to a warning rather than risk rejecting a valid game:
 *  - the game pins a `libraryVersion` whose registry could not be enumerated (not installed, or an
 *    import failure). The catalog is then used as a coarse fallback: catalog `kind` is a
 *    MARKETPLACE category, not the runtime registration kind (a `ui`/`fx` part registers a behavior
 *    or a system too), so every catalogued type joins BOTH pools — enough to catch a name that
 *    exists nowhere, not enough to prove a name is in the right slot;
 *  - the game registers a custom type under a COMPUTED name, which no static scan can enumerate.
 */
async function checkTypes(
  dir: string,
  manifest: GameManifest | null,
  scenes: Scene[],
  catalog: LibraryCatalog | null,
): Promise<Issue[]> {
  const registry = createDefaultRegistry();
  const behaviors = new Set<string>(registry.behaviorTypes());
  const systems = new Set<string>(registry.systemTypes());

  const custom = scanRegisteredCustomTypes(dir);
  for (const t of custom.behaviors) behaviors.add(t);
  for (const t of custom.systems) systems.add(t);

  let incomplete = "";
  if (manifest?.libraryVersion) {
    const lib = await loadLibraryRegistryTypes(dir);
    if (lib) {
      for (const t of lib.behaviors) behaviors.add(t);
      for (const t of lib.systems) systems.add(t);
    } else {
      incomplete =
        ` (advisory: @gitcade/library@${manifest.libraryVersion}'s registry could not be enumerated here, so this ` +
        `check fell back to the catalog and cannot confirm the type is in the right slot)`;
      for (const p of catalog?.parts ?? []) {
        const t = p.definition?.type ?? p.id;
        behaviors.add(t);
        systems.add(t);
      }
    }
  }
  if (!incomplete && custom.dynamic) {
    incomplete =
      " (advisory: this game registers a custom type under a computed name, so the registered set" +
      " cannot be enumerated statically)";
  }

  return checkRegisteredTypes(
    collectTypeRefs(scenes),
    { behaviors, systems },
    incomplete ? "warning" : "error",
    incomplete,
  );
}

/**
 * Enumerate the behavior/system types the INSTALLED `@gitcade/library` registers, by building its
 * real registry — the same call the game makes at boot, so the answer is exact rather than
 * inferred. Resolved from the game directory so a game pinning its own copy is read, not the
 * repo's. Any failure (not installed, version skew, an import that throws) returns null and the
 * caller degrades to the catalog fallback; a check defending the publish gate must never itself
 * become a new way to fail.
 */
async function loadLibraryRegistryTypes(
  gameDir: string,
): Promise<{ behaviors: Set<string>; systems: Set<string> } | null> {
  try {
    const req = createRequire(path.join(path.resolve(gameDir), "noop.js"));
    const mod = (await import(pathToFileURL(req.resolve("@gitcade/library")).href)) as {
      createLibraryRegistry?: () => { behaviorTypes(): string[]; systemTypes(): string[] };
    };
    if (typeof mod.createLibraryRegistry !== "function") return null;
    const reg = mod.createLibraryRegistry();
    return { behaviors: new Set(reg.behaviorTypes()), systems: new Set(reg.systemTypes()) };
  } catch {
    return null;
  }
}

/**
 * The custom behavior/system TYPE names a game registers in its own source, plus whether any
 * registration is DYNAMIC (a non-literal first argument, e.g. a loop over a map). Custom types
 * are invisible to both the SDK registry and the library catalog — the game supplies them at
 * boot via `registerBehavior`/`registerSystem` — so the type-existence rule must know them or
 * it would reject every custom-part game.
 *
 * `dynamic` is the honesty valve: when a registration's name is computed we cannot enumerate the
 * set, so the caller downgrades the rule to a warning instead of guessing.
 */
function scanRegisteredCustomTypes(dir: string): { behaviors: Set<string>; systems: Set<string>; dynamic: boolean } {
  const behaviors = new Set<string>();
  const systems = new Set<string>();
  let dynamic = false;
  // Any `registerBehavior(` / `registerSystem(` call, whether reached through the registry
  // (`r.registerBehavior(…)`) or destructured; group 3 is the name when it is a literal. A call
  // whose name is NOT a literal leaves group 3 undefined and trips `dynamic` — the safe direction,
  // since it downgrades the rule to a warning rather than inventing an error.
  const re = /\bregister(Behavior|System)\s*\(\s*(?:(["'`])([^"'`]*)\2)?/g;
  const srcDir = path.join(dir, "src");
  if (!fs.existsSync(srcDir)) return { behaviors, systems, dynamic };
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);

  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name))) {
        let text: string;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        for (const m of text.matchAll(re)) {
          if (m[3] === undefined) dynamic = true; // computed name — set is not enumerable
          else if (m[1] === "Behavior") behaviors.add(m[3]);
          else systems.add(m[3]);
        }
      }
    }
  };
  walk(srcDir);
  return { behaviors, systems, dynamic };
}

/**
 * What each behavior/system type reads, for {@link checkUnknownParams}. Looked up in the order the
 * game's registry would resolve the type: the game's own registration wins, then the SDK built-ins,
 * then the library catalog.
 *
 * A custom part declares no param list, so its settings are judged against the game's SOURCE: a name
 * that appears nowhere in `src/` cannot be read by it. That is a deliberately loose test (it can miss
 * a typo that collides with some other word, never invent one), and it drops to a warning when the
 * source handles params generically (`Object.entries(params)`, a spread), where a name can be read
 * without being written down.
 */
function paramLookup(
  dir: string,
  catalog: LibraryCatalog | null,
): (kind: "behavior" | "system", type: string) => KnownParams | undefined {
  const custom = scanRegisteredCustomTypes(dir);
  const source = readGameSource(dir);
  const words = new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? []);
  const generic = /Object\.(?:keys|entries|values)\(\s*params\b|\.\.\.\s*params\b|\bin\s+params\b/.test(source);
  // The names the source demonstrably reads off a params block: what a hint and the list may cite.
  const read = new Set<string>();
  for (const m of source.matchAll(
    /\b(?:num|str|bool|strArray)\(\s*params\s*,\s*["'`]([\w$]+)["'`]|\bparams\.([\w$]+)|\bparams\[\s*["'`]([\w$]+)["'`]/g,
  )) {
    read.add((m[1] ?? m[2] ?? m[3])!);
  }

  const fromCatalog = new Map<string, KnownParams>();
  for (const p of catalog?.parts ?? []) {
    if (!p.params) continue; // an older catalog without param lists cannot be checked against
    fromCatalog.set(p.definition?.type ?? p.id, { keys: new Set(Object.keys(p.params)), level: "error" });
  }

  return (kind, type) => {
    if ((kind === "behavior" ? custom.behaviors : custom.systems).has(type)) {
      return { keys: new SourceKeys(read, words), level: generic ? "warning" : "error" };
    }
    const builtin = BUILTIN_PARAM_KEYS[type];
    if (builtin) return { keys: new Set(builtin), level: "error" };
    return fromCatalog.get(type);
  };
}

/** Membership is "appears anywhere in the source"; iteration lists only names read off `params`. */
class SourceKeys extends Set<string> {
  constructor(
    read: Iterable<string>,
    private readonly words: ReadonlySet<string>,
  ) {
    super(read);
  }
  override has(key: string): boolean {
    return super.has(key) || (this.words?.has(key) ?? false);
  }
}

/** Every source file under the game's `src/`, concatenated. */
function readGameSource(dir: string): string {
  const skip = new Set(["node_modules", "dist", ".git", ".next"]);
  const parts: string[] = [];
  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (!skip.has(ent.name)) walk(full);
      } else if (SOURCE_EXTS.has(path.extname(ent.name))) {
        try {
          parts.push(fs.readFileSync(full, "utf8"));
        } catch {
          /* unreadable file — skip */
        }
      }
    }
  };
  walk(path.join(dir, "src"));
  return parts.join("\n");
}

function loadLibraryCatalog(gameDir: string): LibraryCatalog | null {
  // The pinned library ships CATALOG.json in its package root. Resolve it the way
  // Node resolves a dependency: check the game's own node_modules first (the build
  // worker installs the pin there), then walk UP each parent's node_modules. The
  // walk-up matters in a workspace, where npm HOISTS @gitcade/library to the repo
  // root node_modules and leaves the game-local folder empty — without it, a
  // freshly-installed monorepo would report every part as `catalog-unavailable`.
  let dir = path.resolve(gameDir);
  for (;;) {
    const candidate = path.join(dir, "node_modules", "@gitcade", "library", "CATALOG.json");
    try {
      if (fs.existsSync(candidate)) return JSON.parse(fs.readFileSync(candidate, "utf8")) as LibraryCatalog;
    } catch {
      /* fall through to the next parent */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break; // reached the filesystem root
    dir = parent;
  }
  return null;
}

function readJson(dir: string, file: string, issues: Issue[], label: string): unknown | undefined {
  return readJsonAt(path.join(dir, file), issues, label, file);
}

function readJsonAt(
  filePath: string,
  issues: Issue[],
  label: string,
  displayName?: string,
): unknown | undefined {
  const name = displayName ?? path.basename(filePath);
  if (!fs.existsSync(filePath)) {
    issues.push({ level: "error", code: "missing-file", message: `missing ${label} file: ${name}` });
    return undefined;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    issues.push({
      level: "error",
      code: "invalid-json",
      message: `${name} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    });
    return undefined;
  }
}

function pushZod(issues: Issue[], error: z.ZodError, file: string): void {
  for (const e of error.errors) {
    const loc = e.path.length ? `${file}:${e.path.join(".")}` : file;
    issues.push({ level: "error", code: "schema", message: e.message, where: loc });
  }
}
