/**
 * PART MIGRATIONS — planning and applying, over a game directory on disk.
 *
 * The step vocabulary and the pure transform live in `./steps.js` (browser-safe). This module is
 * the Node half: it reads a game's manifest + scenes, resolves each `partId@version` pin against
 * the INSTALLED catalog — the same catalog `gitcade validate` resolves against, so the two agree by
 * construction — and produces a {@link MigrationPlan} describing every edit before any of them
 * happens.
 *
 * PLAN AND APPLY ARE SEPARATE, and the CLI plans by default. A codemod over someone's committed
 * game is exactly the kind of thing that should print what it intends and wait to be told twice.
 *
 * Two files it will not write, both for the same reason — the file on disk is not the source:
 *  - a GENERATED scene (`scene.generated`): the source is the generator script, so migrating the
 *    output would be undone by the next re-run AND would invalidate the provenance stamp, at which
 *    point the generator refuses to run at all. The plan says so and points at the generator.
 *  - a scene whose formatting is not the canonical 2-space JSON this writer emits: writing it would
 *    reformat the whole file, burying a one-line migration in a thousand-line diff.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  applyMigrationSteps,
  resolveMigrationPath,
  type ParamOp,
  type PartMigration,
  type MigrationStep,
} from "./steps.js";
import { JsonEditor, memberOf, parseWithSpans, type JsonNode } from "./json-edit.js";

export * from "./steps.js";

/** The catalog fields the migrator needs. A superset of the validator's view, read from the same file. */
export interface MigrationCatalog {
  version: string;
  parts: Array<{ id: string; version: string; migrations?: PartMigration[] }>;
}

/** One part instance the plan intends to migrate. */
export interface PlannedEdit {
  /** Authored location, e.g. `play.systems[2]` — the same address style the validator reports. */
  where: string;
  partId: string;
  from: string;
  to: string;
  /** The hops' summaries, in order. */
  summaries: string[];
  /** Human-readable param edits; empty means the pin moved and nothing else did. */
  changes: string[];
  warnings: string[];
  /** Present when a `manual` step means this instance must be migrated by a human. */
  blocked?: string;
}

/** Why a file that HAS edits still will not be written. */
export interface SkipReason {
  kind: "generated" | "blocked";
  detail: string;
}

/** One scene file's share of the plan. */
export interface PlannedFile {
  /** Path relative to the game directory. */
  file: string;
  edits: PlannedEdit[];
  /** Advisory: unpinned `type` usages of a part that has migrations — invisible to a pin-based codemod. */
  advisories: string[];
  skip?: SkipReason;
  /** The migrated file content, when it is writable. */
  nextText?: string;
}

/** Everything `gitcade migrate` intends to do to a game directory. */
export interface MigrationPlan {
  dir: string;
  /** `libraryVersion` currently pinned in game.json. */
  pinnedLibraryVersion?: string;
  /** Catalog version installed — what the pins are being migrated TO. */
  catalogVersion?: string;
  files: PlannedFile[];
  /** Set when game.json's `libraryVersion` needs to move to the installed catalog's. */
  manifestBump?: { from: string; to: string };
  /** Fatal reasons no plan could be produced (no catalog installed, unreadable manifest, …). */
  errors: string[];
  /** True when there is at least one writable edit and nothing fatal. */
  hasWork: boolean;
}

/**
 * A part instance found in a scene: the authored object carrying `type` and, optionally, a `part`
 * pin and `params`.
 *
 * BOTH pinned and unpinned instances are collected, and that is the whole trick. `part` is optional
 * PROVENANCE — `type` is what the runtime resolves — so a scene can use a part with no pin at all,
 * and those instances are invisible to the validator's `part-not-in-catalog` rule. They are also
 * where the danger is: the only edit in this repo's entire history that a consumer needed to
 * preserve behavior across a bump (the `score@2.0.0` proofs) was on an UNPINNED instance. A
 * repin-only codemod would have rewritten the five pinned games that needed nothing semantic and
 * missed the two consumers that did.
 */
interface PartSite {
  where: string;
  /** The instance's parsed form, for running the step engine against. */
  host: Record<string, unknown>;
  /** The same instance in the SOURCE TEXT, so edits are spliced rather than re-serialized. */
  node: Extract<JsonNode, { kind: "object" }>;
  partId: string;
  /** The pinned version, or `undefined` for a `type`-only instance. */
  version?: string;
}

/**
 * Every part instance anywhere in a scene tree, at any depth.
 *
 * Generic rather than walking the known shapes: an instance appears on an entity behavior, a
 * system, an `overrides` patch, AND inside a spawner's `prototype` (a whole entity def nested in
 * params, built at spawn time). Matching by key means a part taking a prototype nobody has written
 * yet is covered the day it exists — the same reasoning the validator's type-existence rule uses.
 */
function collectPartSites(
  value: unknown,
  node: JsonNode,
  where: string,
  known: Set<string>,
  out: PartSite[],
): void {
  if (Array.isArray(value) && node.kind === "array") {
    value.forEach((v, i) => collectPartSites(v, node.items[i], `${where}[${i}]`, known, out));
    return;
  }
  if (!value || typeof value !== "object" || node.kind !== "object") return;
  const obj = value as Record<string, unknown>;
  if (typeof obj.part === "string") {
    const at = obj.part.lastIndexOf("@");
    if (at > 0) {
      out.push({ where, host: obj, node, partId: obj.part.slice(0, at), version: obj.part.slice(at + 1) });
    }
  } else if (typeof obj.type === "string" && known.has(obj.type)) {
    out.push({ where, host: obj, node, partId: obj.type });
  }
  for (const m of node.members) collectPartSites(obj[m.key], m.value, `${where}.${m.key}`, known, out);
}

/**
 * Replay one instance's param edits onto the source text.
 *
 * The `params` bag may be absent (a part relying entirely on defaults), in which case a `set` has
 * nowhere to go — so the bag is created on the instance itself, inline, matching the surrounding
 * style. That case is not hypothetical: it is exactly the `score@2.0.0` proofs, whose params bag
 * exists but could equally not have.
 */
function applyParamOps(editor: JsonEditor, site: PartSite, ops: readonly ParamOp[]): void {
  if (ops.length === 0) return;
  let paramsMember = memberOf(site.node, "params");
  for (const op of ops) {
    if (!paramsMember || paramsMember.value.kind !== "object") {
      if (op.kind !== "set") continue; // nothing to delete or rename in an absent bag
      editor.addMember(site.node, "params", { [op.key]: op.value });
      // Only one synthesized bag per instance; a second `set` would need the node re-parsed, and
      // no real migration writes two params into an instance that had none.
      paramsMember = undefined;
      continue;
    }
    const bag = paramsMember.value;
    const member = bag.members.find((m) => m.key === op.key);
    if (op.kind === "set") {
      if (member) editor.replaceValue(member.value, op.value);
      else editor.addMember(bag, op.key, op.value);
    } else if (op.kind === "delete") {
      if (member) editor.deleteMember(bag, member);
    } else if (member) {
      editor.renameKey(member, op.to);
    }
  }
}

/**
 * Read the installed `@gitcade/library` catalog the way Node resolves a dependency: the game's own
 * `node_modules` first, then up through each parent's (npm HOISTS the library to the workspace root
 * and leaves the game-local folder empty). Identical resolution to the validator's, deliberately —
 * a plan built against a different catalog than the one `validate` checks would be worse than none.
 */
export function loadMigrationCatalog(gameDir: string): MigrationCatalog | null {
  let dir = path.resolve(gameDir);
  for (;;) {
    const candidate = path.join(dir, "node_modules", "@gitcade", "library", "CATALOG.json");
    try {
      if (fs.existsSync(candidate)) return JSON.parse(fs.readFileSync(candidate, "utf8")) as MigrationCatalog;
    } catch {
      /* unreadable — try the next parent */
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Compute — without writing anything — every edit needed to bring `dir`'s part pins up to the
 * installed catalog. `catalog` is injectable so tests can drive a synthetic one.
 */
export function planMigration(dir: string, catalog?: MigrationCatalog | null): MigrationPlan {
  const absDir = path.resolve(dir);
  const plan: MigrationPlan = { dir: absDir, files: [], errors: [], hasWork: false };

  const cat = catalog !== undefined ? catalog : loadMigrationCatalog(absDir);
  if (!cat) {
    plan.errors.push(
      "no @gitcade/library catalog is installed for this game — run `npm install` in the game directory first",
    );
    return plan;
  }
  plan.catalogVersion = cat.version;

  const manifestPath = path.join(absDir, "game.json");
  let manifest: Record<string, unknown> | undefined;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  } catch {
    plan.errors.push("game.json is missing or unparseable");
    return plan;
  }
  if (typeof manifest.libraryVersion === "string") {
    plan.pinnedLibraryVersion = manifest.libraryVersion;
    if (manifest.libraryVersion !== cat.version) {
      plan.manifestBump = { from: manifest.libraryVersion, to: cat.version };
    }
  }

  const latest = new Map(cat.parts.map((p) => [p.id, p]));
  const migratable = new Set(cat.parts.filter((p) => (p.migrations?.length ?? 0) > 0).map((p) => p.id));

  const sceneDir = path.join(absDir, "src", "scenes");
  const sceneFiles = fs.existsSync(sceneDir)
    ? fs.readdirSync(sceneDir).filter((f) => f.endsWith(".json")).sort()
    : [];

  for (const file of sceneFiles) {
    const rel = path.join("src", "scenes", file);
    const full = path.join(sceneDir, file);
    let text: string;
    let scene: Record<string, unknown>;
    try {
      text = fs.readFileSync(full, "utf8");
      scene = JSON.parse(text) as Record<string, unknown>;
    } catch {
      plan.errors.push(`${rel} is unparseable JSON`);
      continue;
    }

    const sceneId = typeof scene.id === "string" ? scene.id : file.replace(/\.json$/, "");
    const root = parseWithSpans(text);
    const editor = new JsonEditor(text);
    const sites: PartSite[] = [];
    collectPartSites(scene, root, sceneId, migratable, sites);
    const advisories: string[] = [];

    const edits: PlannedEdit[] = [];
    for (const site of sites) {
      const target = latest.get(site.partId);
      if (!target || target.version === site.version) continue; // unknown part, or already current
      const history = target.migrations ?? [];

      // An UNPINNED instance carries no version, so its starting point has to be inferred. The
      // manifest's `libraryVersion` is the anchor: it is behind the installed catalog (or there
      // would be nothing to do), so this instance was authored before the bump. That is only
      // UNAMBIGUOUS when the part has a single hop — with several, the instance could have been
      // authored at any of them, and guessing could apply a step twice.
      let from = site.version;
      let inferred = false;
      if (from === undefined) {
        if (!plan.manifestBump) continue; // the game is already on the installed catalog
        if (history.length !== 1) {
          if (history.length > 1) {
            advisories.push(
              `${site.where} uses "${site.partId}" by type with no part pin, and the part has ${history.length} ` +
                `migration hops — which one applies cannot be inferred. Pin it (\`"part": "${site.partId}@<version>"\`) and re-run, or migrate it by hand.`,
            );
          }
          continue;
        }
        from = history[0].from;
        inferred = true;
      }

      const chain = resolveMigrationPath(history, from, target.version);
      if (chain === null) {
        edits.push({
          where: site.where,
          partId: site.partId,
          from,
          to: target.version,
          summaries: [],
          changes: [],
          warnings: [],
          blocked:
            `"${site.partId}" ships no migration path from ${from} to ${target.version}. ` +
            `Repinning blind could change behavior, so this one needs a human (or the part needs a migration).`,
        });
        continue;
      }
      const params = { ...((site.host.params ?? {}) as Record<string, unknown>) };
      const outcome = applyMigrationSteps(params, chain);
      // An unpinned instance with nothing to change is a genuine no-op: there is no pin to move, so
      // reporting it would be noise in a plan whose whole job is to be reviewable.
      if (inferred && outcome.changes.length === 0 && !outcome.blocked) continue;
      // Replay the param edits as SPLICES over the original bytes, so the file's hand-formatting —
      // the inlined one-line behavior instances the whole house style rests on — survives.
      if (!outcome.blocked) {
        applyParamOps(editor, site, outcome.paramOps);
        // An instance that was never pinned STAYS unpinned: adding provenance it never claimed is a
        // separate editorial decision, not part of preserving behavior across a bump.
        if (site.version !== undefined) {
          const pin = memberOf(site.node, "part");
          if (pin) editor.replaceValue(pin.value, `${site.partId}@${target.version}`);
        }
      }
      if (inferred) {
        outcome.changes.push(
          `(this instance has no part pin — the starting version was inferred from game.json's libraryVersion ${plan.manifestBump?.from})`,
        );
      }
      edits.push({
        where: site.where,
        partId: site.partId,
        from,
        to: target.version,
        summaries: chain.map((h) => h.summary),
        changes: outcome.changes,
        warnings: outcome.warnings,
        blocked: outcome.blocked,
      });
    }

    if (edits.length === 0 && advisories.length === 0) continue;

    const planned: PlannedFile = { file: rel, edits, advisories };
    if (edits.length > 0) {
      if (edits.some((e) => e.blocked)) {
        planned.skip = {
          kind: "blocked",
          detail: "at least one instance in this file needs a human — nothing here is written automatically",
        };
      } else if (scene.generated) {
        const by = (scene.generated as { by?: string }).by ?? "a generator script";
        planned.skip = {
          kind: "generated",
          detail: `this scene is GENERATED by ${by} — migrate that generator and re-run it, or the next run reverts this (and the stale provenance stamp will make it refuse)`,
        };
      } else if (editor.dirty) {
        planned.nextText = editor.result();
      }
    }
    plan.files.push(planned);
  }

  plan.hasWork =
    plan.errors.length === 0 &&
    (plan.files.some((f) => f.nextText !== undefined) || plan.manifestBump !== undefined);
  return plan;
}

/** What {@link applyMigration} actually wrote. */
export interface ApplyReport {
  written: string[];
  skipped: string[];
}

/**
 * Write a plan's edits to disk. Only files the plan marked writable are touched; a skipped or
 * blocked file is reported, never partially applied. The manifest's `libraryVersion` is bumped
 * with a targeted text replacement rather than a re-serialization, so a manifest with its own
 * formatting or key order survives intact.
 */
export function applyMigration(plan: MigrationPlan): ApplyReport {
  const report: ApplyReport = { written: [], skipped: [] };
  for (const f of plan.files) {
    if (f.nextText === undefined) {
      if (f.edits.length > 0) report.skipped.push(f.file);
      continue;
    }
    fs.writeFileSync(path.join(plan.dir, f.file), f.nextText, "utf8");
    report.written.push(f.file);
  }
  if (plan.manifestBump) {
    const manifestPath = path.join(plan.dir, "game.json");
    const text = fs.readFileSync(manifestPath, "utf8");
    const next = text.replace(
      /("libraryVersion"\s*:\s*)"[^"]*"/,
      `$1${JSON.stringify(plan.manifestBump.to)}`,
    );
    if (next !== text) {
      fs.writeFileSync(manifestPath, next, "utf8");
      report.written.push("game.json");
    }
  }
  return report;
}
