import type { SystemFn } from "@gitcade/sdk";
import { str, strArray } from "@gitcade/sdk";

/** A level's best scalars, as the run-store writes them into the progress index (loaded by `persistence`). */
interface LevelBestLike {
  score?: number;
  seconds?: number | null;
}

/**
 * `level-select` — the projection that makes a DATA-authored level-select menu work. It is the scene-side
 * companion to the library `createRunStore` (the between-runs writer) + the SDK `@level:<id>` flow token
 * (the router): the run-store persists a per-game progress INDEX — a won-set map + a per-level bests map —
 * which the `persistence` system loads into `world.state` (the `runWon` / `runBest` keys), and THIS system
 * fans that nested index out into the FLAT, per-level keys a menu scene actually consumes:
 *  - `<id>:sel`    — boolean "is this level selectable" (it has been CLEARED). A gated `tap-emit`
 *                    (`requireKey: "<id>:sel"`) reads it, so only won levels are pickable — won-gating as
 *                    pure DATA, no custom behavior and no host bandaid.
 *  - `<id>:open`   — boolean "is this level UNLOCKED but not yet cleared" (the FIRST level, or the one
 *                    after a cleared level — `reached && !cleared`). A gated `tap-emit` / `visible-when`
 *                    reads it to surface a "play this level fresh" affordance: progression-unlock as pure
 *                    DATA (clear level N ⇒ level N+1 becomes playable), the companion to `:sel`'s
 *                    practice-mode gate. A CLEARED level has `:open` false (it shows its practice modes
 *                    instead); a still-locked level (its predecessor not cleared) has both false.
 *  - `<id>:status` — the status label a text sprite `bind`s to: `clearedText` when cleared, else
 *                    `reachedText` when unlocked-but-not-cleared (only if a non-empty `reachedText` is
 *                    given — otherwise the `lockedText` fallback keeps the old two-state behavior), else
 *                    `lockedText`.
 *  - `<id>:score`  — the best SCORE, via `scoreTemplate` (`{v}` = the number) — only when cleared.
 *  - `<id>:time`   — the best TIME in seconds (1 dp), via `timeTemplate` — only when cleared.
 *
 * Why a projection and not a direct `bind`: the run-store index is NESTED (`runBest["level-1"].seconds`),
 * and a text sprite's `bind` / `format-binding` read a FLAT `world.state` key. This drills the per-level
 * slice out once per tick so the rest of the menu is plain binds + a gated tap. It is pure (reads
 * `world.state` maps, writes `world.state` strings/booleans — no rng, no clock, no transcendentals), so it
 * never perturbs determinism, and idle/safe headless (an empty index ⇒ every level locked). Runs as a
 * SYSTEM (before the behavior phase) so the `sel` flag is current when `tap-emit` reads it the same tick.
 *
 * Params:
 *  - `levels`: ordered level (scene) ids to project — typically the game's `manifest.levels`.
 *  - `wonKey` / `bestKey`: the index map keys (default `"runWon"` / `"runBest"` — the run-store defaults).
 *  - `prefix`: namespacing prefix for the written keys (default `""` ⇒ `"<id>:sel"` etc.).
 *  - `clearedText` / `lockedText`: the status labels (default `"CLEARED"` / `"LOCKED"`).
 *  - `reachedText`: the status label for an UNLOCKED-but-not-cleared level (default `""` ⇒ no third
 *    state, the projection stays the old binary cleared/locked — additive, byte-compatible).
 *  - `scoreTemplate` / `timeTemplate`: `{v}`-templates for the stats (default `"{v}"` / `"{v}s"`).
 *  All params are strings / string-arrays — no numeric balance, so the block is magic-number-clean.
 */
export const levelSelect: SystemFn = (world, params) => {
  const levels = strArray(params, "levels");
  if (levels.length === 0) return;
  const wonKey = str(params, "wonKey", "runWon");
  const bestKey = str(params, "bestKey", "runBest");
  const prefix = str(params, "prefix", "");
  const clearedText = str(params, "clearedText", "CLEARED");
  const lockedText = str(params, "lockedText", "LOCKED");
  const reachedText = str(params, "reachedText", "");
  const scoreTemplate = str(params, "scoreTemplate", "{v}");
  const timeTemplate = str(params, "timeTemplate", "{v}s");

  const wonMap = asMap(world.state[wonKey]);
  const bestMap = asMap(world.state[bestKey]);

  for (let i = 0; i < levels.length; i++) {
    const id = levels[i];
    const won = wonMap[id] === true;
    // Progression: a level is REACHED if it is the first one or its predecessor has been cleared. The
    // `:open` ("unlocked, play it fresh") gate is reached-but-not-yet-cleared — a cleared level offers its
    // practice modes (`:sel`) instead, and a level whose predecessor is unbeaten stays fully locked.
    const reached = i === 0 || wonMap[levels[i - 1]] === true;
    const best = (bestMap[id] ?? undefined) as LevelBestLike | undefined;
    world.state[`${prefix}${id}:sel`] = won; // the practice-mode gate a `tap-emit` requireKey reads
    world.state[`${prefix}${id}:open`] = reached && !won; // the "play this level fresh" gate
    // Status: cleared label, else the unlocked label when a `reachedText` is configured (empty ⇒ the old
    // binary cleared/locked, so a consumer that never sets it is byte-unchanged), else the locked label.
    world.state[`${prefix}${id}:status`] = won ? clearedText : reached && reachedText ? reachedText : lockedText;
    // Stats show for CLEARED levels (the selectable ones); a locked card stays clean.
    world.state[`${prefix}${id}:score`] = won ? scoreTemplate.replace("{v}", String(best?.score ?? 0)) : "";
    const seconds = best?.seconds;
    world.state[`${prefix}${id}:time`] =
      won && typeof seconds === "number" ? timeTemplate.replace("{v}", seconds.toFixed(1)) : "";
  }
};

/** Read a `world.state` value as a string-keyed map (the run-store index shape), or `{}` if absent/not an object. */
function asMap(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
