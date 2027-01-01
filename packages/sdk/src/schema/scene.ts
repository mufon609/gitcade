import { z } from "zod";
import { EntityDefSchema, EntityOverrideSchema } from "./entity.js";
import { SystemDefSchema } from "./system.js";

/**
 * Per-tile-INDEX property flags. Open-ended: the NAMED flags are conveniences the engine/library
 * actually consume; `catchall` keeps the map usable for game-specific markers the engine ignores
 * (e.g. `lane` in `{ "1": { lane: true, walkable: true, buildable: false } }` — a routing hint a
 * game reads itself). Presentational/structural data, so exempt from the magic-number rule like the
 * rest of the tilemap.
 */
export const TilePropsSchema = z
  .object({
    buildable: z.boolean().optional(),
    walkable: z.boolean().optional(),
    /** Solid terrain: the collision-resolution phase resolves a `collider` against any cell
     *  flagged this (the platformer floor/wall/ceiling). A named convenience over the catchall
     *  — purely additive. */
    solid: z.boolean().optional(),
    /** One-way (pass-through) platform: the resolution phase lands a FALLING body on a cell
     *  flagged this but lets the body jump up THROUGH it and (with the mover's drop-through)
     *  fall down through it — solid on its top face only. A named convenience over the
     *  catchall — purely additive. */
    oneWay: z.boolean().optional(),
    /** Floor-SLOPE surface heights: the walkable surface height in px UP FROM THE CELL BOTTOM
     *  at the cell's LEFT (`slopeL`) / RIGHT (`slopeR`) edge (0 = bottom, tileSize = top). A cell
     *  with either set is a slope (NOT also `solid`): the resolution phase rests an entity's
     *  bottom on the line between them — `0`→`tileSize` is a 45° ramp, gentler pairs are
     *  shallower, and adjacent cells sharing an edge height tile into one ramp. Purely additive. */
    slopeL: z.number().optional(),
    slopeR: z.number().optional(),
    /** Ladder: a cell flagged this is climbable — `move-platformer` (with `climbSpeed` set)
     *  suspends gravity and climbs vertically by `up`/`down` input while the entity's center
     *  is over it. Not solid. A named convenience over the catchall — purely additive. */
    ladder: z.boolean().optional(),
  })
  .catchall(z.union([z.boolean(), z.number(), z.string()]));

/** Optional tilemap for grid-based scenes. */
export const TilemapSchema = z.strictObject({
  tileSize: z.number().positive(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  /** Row-major tile indices into `tileset`; -1 (or omitted) = empty. */
  tiles: z.array(z.number().int()),
  /** Asset path of the tileset image/sheet. */
  tileset: z.string().optional(),
  /**
   * Map of tile INDEX (stringified) → property flags. An index that is absent /
   * -1 (empty) has no props. Powers `world.isBuildable` etc. without re-encoding
   * the map as entities.
   */
  properties: z.record(z.string(), TilePropsSchema).optional(),
});

/**
 * Per-scene flow contract (additive optional). Lets a scene own its outgoing
 * transitions AS DATA: when this scene emits an event named in `on`, the host
 * transitions to the mapped scene id; `persist` names the `world.state` keys
 * carried across that transition (the in-session hand-off set). Absent ⇒ the
 * full-wipe `loadScene` behavior, so a flow-less scene is byte-identical.
 */
export const SceneFlowSchema = z.strictObject({
  /** Event → target scene id. When this scene emits the event, the host transitions. */
  on: z.record(z.string(), z.string()).default({}),
  /** `world.state` keys preserved when LEAVING this scene. */
  persist: z.array(z.string()).default([]),
});

/**
 * Reserved `flow.on` targets. A flow edge may name one of these tokens instead of
 * a literal scene id; the runtime resolves it against the manifest's `levels`
 * sequence at emit time:
 *  - `"@next"` — advance to the level after the active one (or `levelsComplete` past
 *    the last; or the first level when emitted from a non-level scene like a title).
 *  - `"@first"` — (re)start at the first level (e.g. a game-over "retry" edge).
 *  - `"@level:<sceneId>"` — jump to a SPECIFIC level by id, resolved against `levels`
 *    (the parameterized companion to `@next`/`@first`). A data-authored level-select
 *    targets ANY level INTROSPECTIVELY — the engine resolves the id to the level (and
 *    sets `world.state.level` to its stage index) and the validator proves it names a
 *    real level — instead of an opaque literal scene id the validator can't relate to
 *    the campaign. Resolves to `<sceneId>` WHEN it is in `levels`, else a no-op (null),
 *    which the validator surfaces (see `level-target-missing`).
 * Using a token means a level (or a menu) never hard-wires a literal successor, so
 * reordering or inserting levels is a `manifest.levels` edit, not a per-scene rewire.
 */
export const RESERVED_FLOW_TARGETS = ["@next", "@first"] as const;
/** Prefix of the parameterized level-jump token `@level:<sceneId>`. */
export const LEVEL_TARGET_PREFIX = "@level:";
export type ReservedFlowTarget = (typeof RESERVED_FLOW_TARGETS)[number] | `${typeof LEVEL_TARGET_PREFIX}${string}`;

/** True if a `flow.on` target is a reserved level-sequence token (`@next`/`@first`/`@level:<id>`) rather than a literal scene id. */
export function isReservedFlowTarget(target: string): target is ReservedFlowTarget {
  return (RESERVED_FLOW_TARGETS as readonly string[]).includes(target) || target.startsWith(LEVEL_TARGET_PREFIX);
}

/**
 * The level id named by an `@level:<id>` token, or `null` for any other target
 * (`@next`/`@first`/a literal scene id). The single parse point the runtime
 * ({@link isReservedFlowTarget} → resolveLevelTarget) and the validator share, so
 * the token's grammar lives in one place.
 */
export function levelTargetId(target: string): string | null {
  return target.startsWith(LEVEL_TARGET_PREFIX) ? target.slice(LEVEL_TARGET_PREFIX.length) : null;
}

/** Scene background: a solid CSS color or a layered (parallax) descriptor. */
export const BackgroundSchema = z.union([
  z.string(),
  z.strictObject({
    color: z.string().optional(),
    layers: z
      .array(
        z.strictObject({
          src: z.string(),
          /** Autonomous time-DRIFT in px/sec (camera-independent): the layer slides on its own against
           *  `world.time`, so it renders identically at any frame rate. 0 = no drift. */
          scrollX: z.number().default(0),
          scrollY: z.number().default(0),
          /**
           * Camera-COUPLING factor (additive optional, render-only): the layer ALSO offsets by
           * `-camera.x * parallaxX` / `-camera.y * parallaxY`, so it tracks the camera — stopping when the
           * view stops and reversing when it pans back (the genre-standard depth scroll). 0 = locked to the
           * viewport (no follow, e.g. a static sky); ~0..1 = depth (smaller ⇒ farther/slower); ~1 ⇒ pinned to
           * the world. Composes WITH `scrollX`/`scrollY` drift (both add). Defaults 0 ⇒ a layer that sets
           * neither is camera-independent, byte-identical to before this field. */
          parallaxX: z.number().default(0),
          parallaxY: z.number().default(0),
        }),
      )
      .optional(),
  }),
]);

/**
 * A scene: a playable composition of entities and systems within a fixed world
 * size. `{ id, entities[], systems[], tilemap?, background, music? }` is the
 * FROZEN core shape; `size` (the world/canvas bounds) is additive and defaults
 * to 800x600.
 *
 * `extends` (scene inheritance): a scene may name a BASE scene id whose shell
 * (entities, systems, size, background, music, tilemap, flow) it inherits, so
 * a multi-level game authors the shared stage ONCE and each level is a thin override
 * that only declares its own content (the layout) + a `$cfg` difficulty slice. The
 * runtime resolves the chain at boot (see `resolveSceneInheritance`); the merge is
 * additive — base entities/systems come first, then the child's, overriding by `id`.
 * Absent ⇒ a standalone scene, so the field is purely additive.
 *
 * `overrides` (entity field-level patches): the `entities` id-merge replaces an inherited
 * entity WHOLESALE, so to change one field of an inherited entity you would otherwise re-declare
 * the whole entity. An `overrides` entry is instead a `{ id, …partial }` PATCH that the resolver
 * DEEP-MERGES onto the resolved entity of that id (nested objects recurse → per-leaf override;
 * `behaviors`/`tags` arrays replace when present; absent keys inherit). It is the granular companion
 * to the wholesale `entities` merge — a level can nudge the inherited paddle's width or point a
 * behavior at a different `$cfg` slice without copying the entity. Additive optional; absent ⇒ the
 * scene resolves byte-identically. See {@link EntityOverrideSchema}.
 */
export const SceneSchema = z.strictObject({
  id: z.string().min(1),
  /** Base scene id to inherit the shared stage from (additive optional). */
  extends: z.string().min(1).optional(),
  entities: z.array(EntityDefSchema).default([]),
  systems: z.array(SystemDefSchema).default([]),
  tilemap: TilemapSchema.optional(),
  background: BackgroundSchema.optional(),
  /**
   * Background music track key for this scene. On scene load the runtime plays it via a music-capable
   * audio player (the library's; the SDK's primitive player no-ops music) — seamlessly switching when a
   * scene names a different track, stopping when a scene names none. Absent ⇒ this scene drives no music
   * change. See `applySceneMusic` / `MusicChannel`.
   */
  music: z.string().optional(),
  /** VIEWPORT (canvas) bounds in px — what the camera shows. Defaults to 800x600. */
  size: z.strictObject({ width: z.number().positive(), height: z.number().positive() }).default({
    width: 800,
    height: 600,
  }),
  /**
   * Optional WORLD/simulation bounds in px (additive optional). The playable area the
   * runtime clamps/floors/bounces against (`world.bounds`), DECOUPLED from `size`,
   * which becomes strictly the viewport the camera shows. Absent ⇒ `world` equals
   * `size`: the camera sees the whole world and rendering is byte-identical. Set this
   * LARGER than `size` for a scrolling level — a side-
   * scroller widens it, a vertical climber heightens it — and add a `camera-follow`
   * system to move the viewport across it. The viewport (`size`) should stay constant
   * across a game's scenes (the canvas is sized once from the entry scene).
   */
  world: z.strictObject({ width: z.number().positive(), height: z.number().positive() }).optional(),
  /** Data-driven scene transitions + in-session state hand-off (additive optional). */
  flow: SceneFlowSchema.optional(),
  /**
   * Field-level patches onto entities inherited via `extends`, addressed by `id` (additive optional).
   * Each entry deep-merges onto the resolved entity of that id; absent ⇒ no patching. Resolved away
   * at boot — the runtime/renderer never see it. See {@link EntityOverrideSchema}.
   */
  overrides: z.array(EntityOverrideSchema).optional(),
  /**
   * GENERATED-ARTIFACT provenance (additive optional; inert to the runtime and the validator).
   * Some scenes are the committed OUTPUT of a generator script that ships with the game (duskwisp's
   * levels and menu) — but a scene file carries no marker of that, so the two writers that both
   * legitimately edit scene JSON cannot see each other: the platform's remix flow rewrites the
   * file directly, and a later `npm run gen:*` in the fork silently clobbers the remix. This field
   * makes the relationship data. `by` names the generator (repo-relative path); `contentHash` is
   * the generator's hash of the scene's CANONICAL content with this `generated` block excluded —
   * so a regenerating tool can detect "this file changed since I last wrote it" (a hand edit, a
   * remix) and refuse to overwrite instead of destroying the edit. The hash's exact serialization
   * is the GENERATOR's contract with itself, not the SDK's: the SDK only reserves the field's
   * shape, and nothing here validates the hash.
   */
  generated: z
    .strictObject({
      /** Repo-relative path of the generator that wrote this file (e.g. `scripts/gen-level.mjs`). */
      by: z.string().min(1),
      /** Generator-computed hash of the canonical scene content, `generated` block excluded. */
      contentHash: z.string().min(1).optional(),
    })
    .optional(),
});

/** The schema default for `scene.size` — used by inheritance to detect an unset size. */
export const DEFAULT_SCENE_SIZE = { width: 800, height: 600 } as const;

export type Scene = z.infer<typeof SceneSchema>;
export type Tilemap = z.infer<typeof TilemapSchema>;
export type TileProps = z.infer<typeof TilePropsSchema>;
export type SceneFlow = z.infer<typeof SceneFlowSchema>;
export type Background = z.infer<typeof BackgroundSchema>;
