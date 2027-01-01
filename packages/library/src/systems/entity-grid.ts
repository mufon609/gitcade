import type { SystemFn } from "@gitcade/sdk";
import { str } from "@gitcade/sdk";
import { spawnFrom, type Vec2 } from "../util.js";

/**
 * `entity-grid` — stamp clones of one `prototype` across a STATIC layout at scene start: the
 * scene-load sibling of `wave-spawner`'s prototype idiom, for layouts that are data-shaped but were
 * being hand-unrolled (brickpeck's brick field was 96 stamped entity blocks across three levels —
 * one shared behavior block copied 96 times, a 96-site edit per rebalance). A level's layout
 * collapses to a prototype + a grid (or an explicit positions list).
 *
 * Two placement forms (use either or both):
 *  - `grid`: `{ cols, rows, origin: {x,y}, pitch: {x,y}, skip: [{col,row}, …] }` — a col×row
 *    lattice from `origin`, stepping `pitch` per cell, row-major (row 0 left→right, then row 1 …),
 *    omitting the `skip` cells. The compact form for brick fields / invader formations.
 *  - `positions`: `[{x,y}, …]` — explicit points, stamped in list order (prototype verbatim;
 *    `rowPatches` applies only to the grid form, where "row" is meaningful).
 *
 * `rowPatches` (optional, grid form): an array of DEEP-MERGE patches applied to the prototype per
 * ROW, cycling when shorter than `rows` (`patches[row % patches.length]`) — nested objects recurse,
 * arrays/primitives replace, exactly the `scene.overrides` merge semantics. The classic use is a
 * per-row sprite color (`[{ "sprite": { "color": "#b13e53" } }, …]`).
 *
 * Stamps ONCE per scene load (the per-instance scratch is rebuilt each load), on the system's first
 * tick, in deterministic order — so a replay stamps the identical field. Spawned ids are
 * `<idPrefix>#<seq>` (`idPrefix` defaults to the prototype's id); target them by TAG, as with any
 * spawned entity. Pure (no rng, clock, or transcendentals).
 *
 * Params:
 *  - `prototype`: entity-definition to stamp (required; its `position` is overridden per cell)
 *  - `grid`: the lattice form (structural geometry — cols/rows/origin/pitch/skip)
 *  - `positions`: explicit `[{x,y}]` points (structural)
 *  - `rowPatches`: per-row deep-merge patches onto the prototype (grid form; cycles)
 *  - `idPrefix`: spawned-id prefix (default: the prototype's id)
 */
export const entityGrid: SystemFn = (world, params, _dt, scratch) => {
  const sc = scratch!;
  if (sc.__stamped) return;
  sc.__stamped = true;

  const proto = params.prototype;
  if (!proto || typeof proto !== "object") return;
  const idPrefix = str(params, "idPrefix", "") || ((proto as { id?: string }).id ?? "grid");
  const patches = Array.isArray(params.rowPatches) ? (params.rowPatches as unknown[]) : [];

  const stamp = (x: number, y: number, row: number | null): void => {
    const def =
      row !== null && patches.length > 0
        ? deepMerge(structuredClone(proto), patches[row % patches.length])
        : proto;
    spawnFrom(world, def, { idPrefix, position: { x, y } });
  };

  const grid = params.grid as
    | { cols?: number; rows?: number; origin?: Vec2; pitch?: Vec2; skip?: Array<{ col?: number; row?: number }> }
    | undefined;
  if (grid && typeof grid === "object") {
    const cols = typeof grid.cols === "number" ? grid.cols : 0;
    const rows = typeof grid.rows === "number" ? grid.rows : 0;
    const origin = grid.origin ?? { x: 0, y: 0 };
    const pitch = grid.pitch ?? { x: 0, y: 0 };
    const skips = new Set(
      (Array.isArray(grid.skip) ? grid.skip : []).map((s) => `${s?.col ?? -1},${s?.row ?? -1}`),
    );
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (skips.has(`${c},${r}`)) continue;
        stamp(origin.x + c * pitch.x, origin.y + r * pitch.y, r);
      }
    }
  }

  const positions = Array.isArray(params.positions) ? (params.positions as Vec2[]) : [];
  for (const p of positions) {
    if (p && typeof p.x === "number" && typeof p.y === "number") stamp(p.x, p.y, null);
  }
};

/** Deep-merge `patch` onto `base` in place-ish (returns the merged value): plain objects recurse,
 *  arrays/primitives replace — the `scene.overrides` semantics, so a `rowPatches` entry reads like
 *  a scene override. `base` is always a fresh `structuredClone`, so the prototype never mutates. */
function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch;
  const out = base as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    out[k] = k in out ? deepMerge(out[k], v) : v;
  }
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
