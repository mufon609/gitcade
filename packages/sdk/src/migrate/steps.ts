/**
 * PART MIGRATIONS — the codemod that lets the catalog evolve.
 *
 * Parts are pinned exactly (`"part": "score@1.0.0"`) and the validator requires that exact pin to
 * exist in the pinned `libraryVersion`'s catalog. That is what makes a bill of materials real, and
 * it is also a trap: when a part bumps MAJOR the old version leaves the catalog, so every consumer
 * fails `validate` until someone edits its JSON — and a *blind* repin is worse than the failure,
 * because a MAJOR usually means a param moved, vanished, or changed its default. Done by hand, that
 * is a silent behavior change wearing a version bump's clothes.
 *
 * It is also the place the project's own bet pays off and was not being cashed. Migrating a CODE
 * consumer across a breaking API needs a human. Migrating a *data* consumer is a tree transform
 * against a schema — mechanical, reviewable as a diff, and provable. So a part carries its own
 * migrations as data, and this module applies them.
 *
 * The steps are deliberately few, and each earned its place from a bump that actually happened
 * (see the `migrations` blocks on the library's own part definitions):
 *
 *  - `default-changed` — a param's DEFAULT moved. The migration preserves OBSERVABLE BEHAVIOR: a
 *    consumer that relied on the old default (never wrote the param) has it written in explicitly,
 *    while one that had already written the new default's value keeps that value and simply loses a
 *    now-redundant line. This one op produced both halves of the real `score@2.0.0` migration.
 *  - `rename-param` — the same value under a new name. Lossless.
 *  - `remove-param` — the param is gone. NOT behavior-preserving by definition, so it always
 *    reports a warning alongside the edit.
 *  - `manual` — this bump cannot be mechanized. It BLOCKS auto-apply for that instance and prints
 *    what a human must do. A migration tool that quietly did something plausible here would be far
 *    worse than one that stops.
 *
 * Nothing in this module touches the runtime: it rewrites authored JSON only, so it cannot move the
 * determinism fingerprint on its own. Preserving behavior across a bump is the STEPS' job, which is
 * why `default-changed` exists at all rather than a bare repin.
 */

/** Any JSON value — what an authored param can hold. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

/** One mechanical edit applied to a part instance's authored `params`. */
export type MigrationStep =
  | {
      /** A param's default moved; rewrite consumers so their observable behavior is unchanged. */
      op: "default-changed";
      param: string;
      /** The default BEFORE this bump — written in explicitly for a consumer that relied on it. */
      was: JsonValue;
      /** The default AFTER this bump — an authored value equal to it becomes redundant. */
      now: JsonValue;
    }
  | { op: "rename-param"; from: string; to: string }
  | { op: "remove-param"; param: string; note?: string }
  | { op: "manual"; note: string };

/** One hop in a part's version history: how to carry a consumer from `from` to `to`. */
export interface PartMigration {
  /** Exact version this hop starts at. */
  from: string;
  /** Exact version this hop lands on. */
  to: string;
  /** One human sentence: what changed and why. Printed in the plan. */
  summary: string;
  steps: MigrationStep[];
}

/**
 * A param edit to replay against the SOURCE TEXT. The step engine works on a plain object (easy to
 * reason about and to test), while the writer needs to splice bytes so hand-formatting survives —
 * so the engine also records what it did, in order, and the writer replays exactly that.
 */
export type ParamOp =
  | { kind: "set"; key: string; value: JsonValue }
  | { kind: "delete"; key: string }
  | { kind: "rename"; key: string; to: string };

/** What applying a chain of migrations did to one part instance. */
export interface ApplyOutcome {
  /** Human-readable edits made, in order. Empty means "repin only — nothing else changed". */
  changes: string[];
  /** Warnings: applied, but behavior may differ (a removed param). */
  warnings: string[];
  /** The same edits as replayable operations, for the format-preserving writer. */
  paramOps: ParamOp[];
  /** Set when a `manual` step means this instance must NOT be auto-written. */
  blocked?: string;
}

/** Deep structural equality over JSON values (key ORDER is irrelevant). */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => jsonEqual(v, b[i]));
  }
  if (typeof a !== "object") return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every(
    (k) =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

/**
 * Rename a key IN PLACE — the renamed key keeps its position rather than moving to the end, so the
 * migrated file diffs as one changed line instead of a delete plus an append somewhere else. A
 * codemod nobody wants to review is a codemod nobody runs.
 */
function renameKeyInPlace(obj: Record<string, unknown>, from: string, to: string): void {
  const rebuilt: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === from) rebuilt[to] = v;
    else rebuilt[k] = v;
  }
  for (const k of Object.keys(obj)) delete obj[k];
  Object.assign(obj, rebuilt);
}

/**
 * The ordered chain of hops carrying `from` to `to`, or `null` when the history does not connect
 * them. Each hop's `to` must be the next hop's `from` — a part's migrations are a path, not a set,
 * so a consumer three versions behind replays every intermediate step in order rather than jumping
 * and silently skipping one. Cycles and dead ends return `null` instead of looping.
 */
export function resolveMigrationPath(
  migrations: readonly PartMigration[],
  from: string,
  to: string,
): PartMigration[] | null {
  if (from === to) return [];
  const chain: PartMigration[] = [];
  const seen = new Set<string>([from]);
  let at = from;
  while (at !== to) {
    const hop = migrations.find((m) => m.from === at);
    if (!hop || seen.has(hop.to)) return null; // dead end, or a cycle
    chain.push(hop);
    seen.add(hop.to);
    at = hop.to;
  }
  return chain;
}

/**
 * Apply a migration chain to ONE part instance's authored params, mutating `params` in place.
 * Returns what changed; a `manual` step sets `blocked` and stops, leaving `params` untouched from
 * that step on so a blocked instance is never half-migrated.
 */
export function applyMigrationSteps(
  params: Record<string, unknown>,
  chain: readonly PartMigration[],
): ApplyOutcome {
  const out: ApplyOutcome = { changes: [], warnings: [], paramOps: [] };
  for (const hop of chain) {
    for (const step of hop.steps) {
      if (step.op === "manual") {
        out.blocked = step.note;
        return out;
      }
      if (step.op === "default-changed") {
        const present = Object.prototype.hasOwnProperty.call(params, step.param);
        if (!present) {
          // The consumer relied on the OLD default. Write it in, so the bump changes nothing it
          // can observe — this is the whole reason a repin alone is not a migration.
          params[step.param] = step.was as unknown;
          out.paramOps.push({ kind: "set", key: step.param, value: step.was });
          out.changes.push(
            `params.${step.param}: added ${JSON.stringify(step.was)} — it was the default before ${hop.to}, so behavior is preserved`,
          );
        } else if (jsonEqual(params[step.param], step.now)) {
          // Already the NEW default: identical behavior either way, and now just noise.
          delete params[step.param];
          out.paramOps.push({ kind: "delete", key: step.param });
          out.changes.push(
            `params.${step.param}: removed — ${JSON.stringify(step.now)} is the default from ${hop.to}`,
          );
        }
        // Any other explicit value is unaffected by a default move; leave it exactly as authored.
        continue;
      }
      if (step.op === "rename-param") {
        if (Object.prototype.hasOwnProperty.call(params, step.from)) {
          renameKeyInPlace(params, step.from, step.to);
          out.paramOps.push({ kind: "rename", key: step.from, to: step.to });
          out.changes.push(`params.${step.from} → params.${step.to}`);
        }
        continue;
      }
      // remove-param: the value has nowhere to go, so this is the one mechanical step that cannot
      // promise identical behavior. Applied, but always surfaced.
      if (Object.prototype.hasOwnProperty.call(params, step.param)) {
        delete params[step.param];
        out.paramOps.push({ kind: "delete", key: step.param });
        out.changes.push(`params.${step.param}: removed (no longer exists in ${hop.to})`);
        out.warnings.push(
          `"${step.param}" was dropped at ${hop.to} and its value could not be carried over${step.note ? ` — ${step.note}` : ""}`,
        );
      }
    }
  }
  return out;
}
