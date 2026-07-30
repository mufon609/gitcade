import type { BehaviorFn, Entity } from "@gitcade/sdk";
import { num, str } from "@gitcade/sdk";
import { COLLECT } from "../channels.js";

/**
 * A pickup: when an entity tagged `collectorTag` touches this one, award value
 * and consume it. Optionally credits a score key and/or an inventory/currency key
 * on `world.state`, emits a `"collect"` event (carrying the item kind), and plays
 * a sound. Coins, gems, power-ups, and keys are all this part with different
 * params + sprites. Requires the SDK `aabb-collision` system to pair the tags.
 *
 * EDGE-TRIGGERED, per collector: a collector is paid the tick it goes from not-overlapping to
 * overlapping, and not again while it stays on the pickup — it must move OFF and back ON to
 * collect again. This only shows with `consume: false` (the trigger/key mode); a consumed pickup
 * is destroyed on the first award and can never be touched twice. Without the edge, a persistent
 * pickup pays out EVERY overlapping tick — ~60 awards, events and sounds per second of contact.
 *
 * The latch lives in the behavior instance's per-entity `scratch`, deliberately NOT in the
 * snapshotted `entity.state`: adding a key there would change the determinism fingerprint of
 * every game using this part. Same call `level-progression` makes for its own re-fire latch.
 *
 * Params:
 *  - `collectorTag`: tag of the entity that can collect (e.g. `"player"`)
 *  - `value`: amount awarded (balance → `$cfg`; default 0)
 *  - `scoreKey`: optional `world.state` key to add `value` to (e.g. `"score"`)
 *  - `grantKey`: optional second `world.state` key to add `value` to (e.g. `"coins"`)
 *  - `kind`: label included in the emitted event (default `"item"`)
 *  - `sound`: sound key on pickup (default `"collect"`)
 *  - `consume`: destroy the pickup on collection (default true)
 */
export const collectOnTouch: BehaviorFn = (entity, world, params, _dt, scratch = {}) => {
  const collectorTag = str(params, "collectorTag", "player");
  const value = num(params, "value", 0);
  const scoreKey = str(params, "scoreKey", "");
  const grantKey = str(params, "grantKey", "");
  const kind = str(params, "kind", "item");

  // Collectors occupying this pickup right now — already paid, suppressed until they leave. The
  // host always supplies the instance's persistent scratch; a bare call without one (a direct unit
  // invocation) gets a throwaway store, i.e. no latch and the original single-shot behavior.
  const inside = (scratch.__collectInside ??= {}) as Record<string, boolean>;
  const present = new Set<string>();
  let collector: Entity | undefined;
  for (const other of entity.collisions) {
    if (!other.alive || !other.hasTag(collectorTag)) continue;
    present.add(other.id);
    if (!collector && !inside[other.id]) collector = other; // a fresh not-overlapping → overlapping edge
  }
  // A collector that LEFT clears its mark, so a genuine return collects again.
  for (const id of Object.keys(inside)) if (!present.has(id)) delete inside[id];
  if (!collector) return;
  inside[collector.id] = true;

  if (scoreKey) world.state[scoreKey] = ((world.state[scoreKey] as number) ?? 0) + value;
  if (grantKey) world.state[grantKey] = ((world.state[grantKey] as number) ?? 0) + value;

  COLLECT.emit(world, { id: entity.id, kind, value, by: collector.id });
  world.audio.play(str(params, "sound", "collect"));

  if (params.consume !== false) world.destroy(entity);
};
