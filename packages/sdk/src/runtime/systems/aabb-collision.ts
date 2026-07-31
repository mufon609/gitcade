import type { SystemFn } from "../types.js";
import type { Entity } from "../entity.js";
import { entitiesOverlap } from "../collision.js";

/**
 * Pair size (`|tagA| * |tagB|`) above which the uniform-grid broadphase replaces the naive
 * O(n·m) nested loop. Below it, the naive path runs verbatim — so small scenes (every shipped
 * game) take the exact pre-broadphase code path and are byte-identical; the grid only engages
 * once a pair is large enough for its O(n+m) build to pay off.
 */
const BROADPHASE_THRESHOLD = 256;

/**
 * AABB collision detection + events primitive. For each configured tag pair, finds overlapping
 * entities and records each in the other's `entity.collisions` list for behaviors (e.g.
 * `reflect-on-hit`, `contact-damage`) to react to this tick. Run this BEFORE entity behaviors
 * (it is registered/ordered first) so collision data is fresh when behaviors read it.
 *
 * Scales via a uniform-grid broadphase: for a large tag pair, the `b` entities are
 * bucketed into a spatial hash by cell (≈ the largest collider dimension), and each `a` tests
 * only the candidates in the cells its AABB overlaps — O(n+m) typical instead of O(n·m). The
 * result is BYTE-IDENTICAL to the naive nested loop: candidates are tested in ascending `b`-index
 * order (the same order `world.query(b)` yields), so each entity's `collisions` array — contents
 * AND order — is exactly what the naive loop produced. Determinism (replays/validator) is
 * preserved. Below {@link BROADPHASE_THRESHOLD} the naive loop runs unchanged.
 *
 * Params:
 *  - `pairs`: array of `[tagA, tagB]` tuples to test (e.g. `[["ball","paddle"]]`)
 */
export const aabbCollision: SystemFn = (world, params, _dt, scratch) => {
  const pairs = (Array.isArray(params.pairs) ? params.pairs : []) as Array<[string, string]>;
  for (const pair of pairs) {
    const [a, b] = pair;
    if (!a || !b) continue;
    const as = world.query(a);
    const bs = world.query(b);

    if (as.length * bs.length <= BROADPHASE_THRESHOLD) {
      // Naive O(n·m) — the exact pre-broadphase path, byte-identical for small pairs.
      for (const ea of as) {
        for (const eb of bs) {
          if (ea === eb) continue;
          if (entitiesOverlap(ea, eb)) record(ea, eb);
        }
      }
      continue;
    }

    // Uniform-grid broadphase. Cell ≈ the largest `b` collider so an entity spans only a few
    // cells. Bucket each `b`'s INDEX into every cell its AABB touches; then for each `a`, gather
    // the candidate `b`-indices from the cells its AABB touches, sort ascending (= `bs` order),
    // and test only those. Two overlapping AABBs always share a cell, so no overlap is missed.
    //
    // Everything reusable is held in the system instance's `scratch` and cleared rather than
    // reallocated: this runs per pair per tick at exactly the entity counts where GC pauses show
    // up as stutter, and the previous version allocated a string key per cell PER ENTITY, a Set
    // per `a`, plus a spread array and a comparator closure per `a`.
    let cell = 1;
    for (const eb of bs) cell = Math.max(cell, eb.w, eb.h);
    const buf = (scratch ?? {}) as BroadphaseScratch;
    const grid = (buf.grid ??= new Map<number, number[]>());
    const pool = (buf.pool ??= []);
    // Buckets are recycled across ticks: emptied and handed back out, so a steady-state scene
    // settles into allocating none at all.
    for (const bucket of grid.values()) {
      bucket.length = 0;
      pool.push(bucket);
    }
    grid.clear();
    let poolAt = 0;
    for (let j = 0; j < bs.length; j++) {
      forEachCell(bs[j], cell, (key) => {
        let bucket = grid.get(key);
        if (bucket === undefined) {
          bucket = poolAt < pool.length ? pool[poolAt++] : [];
          grid.set(key, bucket);
        }
        bucket.push(j);
      });
    }
    if (poolAt > 0) pool.splice(0, poolAt);

    // Dedupe with a STAMP array instead of a Set: `mark` increments per `a`, so a stale entry
    // from a previous `a` (or a previous tick) can never read as seen, and nothing is cleared.
    let stamp = buf.stamp;
    if (stamp === undefined || stamp.length < bs.length) {
      stamp = buf.stamp = new Int32Array(Math.max(bs.length, 64));
      buf.mark = 0;
    }
    const cand = (buf.cand ??= []);
    let mark = buf.mark ?? 0;
    for (const ea of as) {
      mark++;
      cand.length = 0;
      forEachCell(ea, cell, (key) => {
        const bucket = grid.get(key);
        if (bucket === undefined) return;
        for (const j of bucket) {
          if (stamp![j] === mark) continue;
          stamp![j] = mark;
          cand.push(j);
        }
      });
      cand.sort(ASCENDING); // ascending bs-index = naive iteration order (hoisted comparator)
      for (const j of cand) {
        const eb = bs[j];
        if (ea === eb) continue;
        if (entitiesOverlap(ea, eb)) record(ea, eb);
      }
    }
    buf.mark = mark;
  }
};

/** Reusable per-instance buffers for the grid broadphase — see the system body. */
interface BroadphaseScratch extends Record<string, unknown> {
  grid?: Map<number, number[]>;
  /** Emptied bucket arrays waiting to be handed out again. */
  pool?: number[][];
  /** `stamp[j] === mark` ⇒ index `j` is already a candidate for the current `a`. */
  stamp?: Int32Array;
  mark?: number;
  cand?: number[];
}

/** Hoisted so the candidate sort doesn't allocate a comparator per `a` per tick. */
const ASCENDING = (x: number, y: number): number => x - y;

/** Record a mutual collision (deduped), exactly as the naive loop does. */
function record(ea: Entity, eb: Entity): void {
  if (!ea.collisions.includes(eb)) ea.collisions.push(eb);
  if (!eb.collisions.includes(ea)) eb.collisions.push(ea);
}

/** Half the cell-key's Y range — biases `cy` non-negative so the packing stays injective. */
const KEY_BIAS = 2097152; // 2^21
/** Y-slot count in the packed key; `cx` is multiplied by it. */
const KEY_STRIDE = 4194304; // 2^22

/**
 * Invoke `fn` once per grid cell that `e`'s AABB touches (negatives are fine).
 *
 * The key is a packed NUMBER, not `"cx,cy"`: the string version allocated one key per cell per
 * entity per tick — by far the heaviest allocation in the broadphase — and every one of them was
 * immediately discarded after a Map lookup.
 *
 * `cx * 2^22 + (cy + 2^21)` is injective while `|cy| < 2^21` and `|cx| < 2^30` (≈2M cells and
 * ≈1B cells respectively — orders of magnitude past any real world at any cell size), and the
 * product stays inside the 2^53 exact-integer range. Beyond that the packing can alias two
 * cells onto one key, which is SAFE rather than wrong: aliasing MERGES buckets, so it can only
 * ever add candidates, never drop one. Extra candidates are rejected by the `entitiesOverlap`
 * test that follows and the survivors are still visited in ascending `bs` order — the recorded
 * `collisions` contents and order are unchanged, and only a little work is wasted.
 */
function forEachCell(e: Entity, cell: number, fn: (key: number) => void): void {
  const x0 = Math.floor(e.x / cell);
  const x1 = Math.floor((e.x + e.w) / cell);
  const y0 = Math.floor(e.y / cell);
  const y1 = Math.floor((e.y + e.h) / cell);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) fn(cx * KEY_STRIDE + (cy + KEY_BIAS));
}
