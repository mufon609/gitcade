import type { Entity, SystemFn } from "@gitcade/sdk";
import { num, str } from "@gitcade/sdk";
import { GAME_OVER, RESPAWN } from "../channels.js";
import { vec2, asVec2, spawnFrom, systemState } from "../util.js";

interface LivesState extends Record<string, unknown> {
  respawnTimer: number;
  awaitingRespawn: boolean;
  gameOver: boolean;
}

/**
 * Lives + respawn loop. Seeds `world.state[livesKey]` from `startLives`, watches
 * for the player entity (tag `watchTag`) being destroyed, and on its death spends
 * a life and respawns a fresh clone of the prototype at `respawnPosition` after
 * `respawnDelay`. When lives run out it ends the game (lose). The arcade
 * three-lives loop, kept generic via the same prototype-spawn model as
 * `wave-spawner`.
 *
 * The prototype comes from ONE of two params:
 *  - `prototype` — an inline entity-definition (the original model), for respawning something
 *    other than an authored entity, or a copy that differs structurally.
 *  - `prototypeEntityId` — the id of a SCENE entity to respawn clones of. The system captures
 *    that entity's built definition on its own FIRST tick (systems run before behaviors, so the
 *    capture sees the entity exactly as authored), which ends the author-it-twice pattern: the
 *    watched player no longer needs a full duplicate `prototype` block that can silently drift
 *    from the live entity. A missing id THROWS on that first tick — loudly, at the validator's
 *    smoke boot — rather than respawning nothing at the first death.
 *    `prototypeOverrides` (optional) then patches the CAPTURED copy where a fresh life must
 *    deliberately differ from the live entity: `[{ type, params }]` entries deep-set params on the
 *    first captured behavior of that `type`, and a `null` value DELETES the param — e.g. duskwisp's
 *    respawn drops `health-and-death.hpStateKey`, so a fresh life seeds full `$cfg` hp instead of
 *    the (possibly-low) carried hp a level transition hands the live player.
 *  When both are given, the inline `prototype` wins (explicit data beats the reference).
 *
 * Params:
 *  - `startLives`: starting life count (balance → `$cfg`)
 *  - `prototype`: inline entity-definition respawned on death
 *  - `prototypeEntityId`: id of the scene entity to capture as the respawn prototype
 *  - `prototypeOverrides`: `[{ type, params }]` behavior-param patches on the captured prototype
 *    (`null` deletes a param); only meaningful with `prototypeEntityId`
 *  - `livesKey`: `world.state` key holding remaining lives (default `"lives"`)
 *  - `watchTag`: tag of the entity whose death costs a life (default `"player"`)
 *  - `respawnPosition`: `{ x, y }` respawn point (structural; default prototype position)
 *  - `respawnStateKey`: optional `world.state` key holding a live `{ x, y }` respawn point
 *    (a checkpoint, set by `trigger-zone.setRespawnKey`) — overrides `respawnPosition` when present
 *  - `respawnDelay`: seconds before respawning (balance → `$cfg`; default 0)
 *  - `stateKey`: `world.state` scratch key for this system (default `"__livesRespawn"`)
 */
export const livesRespawn: SystemFn = (world, params, dt, scratch) => {
  const livesKey = str(params, "livesKey", "lives");
  const watchTag = str(params, "watchTag", "player");
  const respawnDelay = num(params, "respawnDelay", 0);
  const stateKey = str(params, "stateKey", "__livesRespawn");
  const respawnStateKey = str(params, "respawnStateKey", "");

  // Resolve the respawn prototype ONCE per scene (scratch is rebuilt each load): the inline
  // `prototype` verbatim, or the def captured from the pristine `prototypeEntityId` scene entity.
  const sc = scratch!;
  if (sc.__proto === undefined) {
    const protoId = str(params, "prototypeEntityId", "");
    if (params.prototype !== undefined && params.prototype !== null) {
      sc.__proto = params.prototype;
    } else if (protoId) {
      const source = world.byId(protoId);
      if (!source) {
        throw new Error(
          `lives-respawn: prototypeEntityId "${protoId}" names no live entity in this scene — ` +
            `the first death would respawn nothing. Fix the id (or author an inline prototype).`,
        );
      }
      sc.__proto = applyPrototypeOverrides(captureEntityDef(source), params.prototypeOverrides);
    } else {
      sc.__proto = null; // neither given — spawnFrom(null) below is the existing no-op path
    }
  }

  if (typeof world.state[livesKey] !== "number") {
    world.state[livesKey] = num(params, "startLives", 0);
  }

  const s = systemState<LivesState>(world, stateKey, {
    respawnTimer: 0,
    awaitingRespawn: false,
    gameOver: false,
  });
  if (s.gameOver) return;

  // Respawn countdown in progress.
  if (s.awaitingRespawn) {
    s.respawnTimer -= dt;
    if (s.respawnTimer <= 0) {
      s.awaitingRespawn = false;
      // A live respawn point (the last checkpoint, written by `trigger-zone.setRespawnKey`)
      // wins over the static `respawnPosition`; fall back to it when unset/malformed.
      const dynamic = respawnStateKey ? asVec2(world.state[respawnStateKey]) : null;
      const position = dynamic ?? (params.respawnPosition ? vec2(params, "respawnPosition") : undefined);
      spawnFrom(world, sc.__proto, {
        idPrefix: watchTag,
        position,
      });
      RESPAWN.emit(world, { livesLeft: world.state[livesKey] as number });
    }
    return;
  }

  // Player present → nothing to do.
  if (world.query(watchTag).length > 0) return;

  // Player gone: spend a life, or end the game.
  const lives = (world.state[livesKey] as number) - 1;
  world.state[livesKey] = lives;
  if (lives > 0) {
    s.awaitingRespawn = true;
    s.respawnTimer = respawnDelay;
  } else {
    s.gameOver = true;
    if (!world.state.gameOver) {
      world.state.gameOver = true;
      world.state.outcome = "lose";
      world.state.winner = "none";
      world.audio.play("lose");
      GAME_OVER.emit(world, { outcome: "lose" });
    }
  }
};

/**
 * Capture a live scene entity's BUILT definition as a spawn prototype — the def `world.spawn`
 * re-parses on each respawn. Runs on the system's first tick (systems run before behaviors), so
 * every field is exactly the authored value post schema defaults + `$cfg` resolution: the same
 * shape an inline prototype has after scene load, so a respawned clone is byte-identical to one
 * spawned from a hand-copied prototype block. Behavior instance params are already `$cfg`-resolved
 * (like an inline prototype's); the `part` pins don't survive the build and aren't needed at spawn.
 */
function captureEntityDef(e: Entity): Record<string, unknown> {
  const collider = e.body.collider;
  return {
    id: e.id,
    sprite: structuredClone(e.sprite),
    size: { w: e.w, h: e.h },
    position: { x: e.x, y: e.y },
    tags: [...e.tags],
    layer: e.layer,
    zIndex: e.zIndex,
    rotation: e.rotation,
    scale: e.scaleX, // pristine ⇒ still the authored uniform scale
    opacity: e.opacity,
    visible: e.visible,
    screen: e.screen,
    state: structuredClone(e.state),
    behaviors: e.behaviors.map((b) => ({ type: b.type, params: structuredClone(b.params) })),
    ...(e.parentId !== undefined ? { parent: e.parentId, local: { ...e.local } } : {}),
    ...(collider
      ? {
          collider: {
            role: collider.role,
            oneWay: collider.oneWay,
            carriable: collider.carriable,
            pushable: collider.pushable,
            mass: collider.mass,
            inset: { x: collider.inset.x, y: collider.inset.y },
            ...(collider.stepHeight && collider.stepHeight > 0 ? { stepHeight: collider.stepHeight } : {}),
          },
        }
      : {}),
  };
}

/**
 * Apply `prototypeOverrides` — `[{ type, params }]` — onto a captured prototype: each entry
 * deep-sets its params onto the FIRST captured behavior of that `type`, and a `null` value
 * DELETES the param (the JSON-expressible "the respawned copy omits this"). Unknown types are
 * ignored (the guard is the game's own tests; the shape is host-authored data, not user input).
 */
function applyPrototypeOverrides(proto: Record<string, unknown>, overrides: unknown): Record<string, unknown> {
  if (!Array.isArray(overrides)) return proto;
  const behaviors = proto.behaviors as Array<{ type: string; params: Record<string, unknown> }>;
  for (const ov of overrides) {
    if (!ov || typeof ov !== "object") continue;
    const { type, params } = ov as { type?: unknown; params?: unknown };
    if (typeof type !== "string" || !params || typeof params !== "object") continue;
    const target = behaviors.find((b) => b.type === type);
    if (!target) continue;
    for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
      if (v === null) delete target.params[k];
      else target.params[k] = v;
    }
  }
  return proto;
}
