import type { BehaviorFn } from "@gitcade/sdk";
import { bool, str } from "@gitcade/sdk";

/**
 * `visible-when` — a DATA gate that shows/enables an entity only while a `world.state` flag is truthy.
 * Each tick it sets `entity.visible` from `world.state[key]` (optionally inverted) AND zeroes the
 * entity's pick box (`w`/`h`) while hidden — because {@link World.entityAt} hit-tests by AABB and
 * IGNORES `visible`, so an invisible-but-full-size tap zone would still be clicked and would SHADOW an
 * overlapping sibling that should receive the tap. Pairing visibility with pickability lets two buttons
 * occupy the SAME spot and swap by state (e.g. a level-select card showing a "▶ PLAY" button while a
 * level is unlocked-but-uncleared, and its Echo/Race/Time-Trial buttons once it is cleared — exactly one
 * set live at a time). The companion to `tap-emit`'s `requireKey` (which gates the EMIT) and the
 * `level-select` projection (which writes the `<id>:sel` / `<id>:open` flags this reads).
 *
 * The authored size is captured on the first tick (before any zeroing) and restored whenever the gate is
 * on, so the toggle round-trips. Intended for UI / menu entities: the size write means an entity whose
 * `w`/`h` also feeds collision or layout is NOT a fit for this part.
 *
 * Params:
 *  - `key`: the `world.state` key to read (absent/empty ⇒ always visible — a no-op gate).
 *  - `invert`: visible when the flag is FALSY instead (default false).
 *
 * Pure (reads one `world.state` flag, writes `visible`/`w`/`h` — no rng, clock, or transcendentals), so
 * it never perturbs determinism, and runs in normal behavior order.
 */
export const visibleWhen: BehaviorFn = (entity, world, params) => {
  const key = str(params, "key", "");
  const invert = bool(params, "invert", false);
  const flag = key ? !!world.state[key] : true;
  const on = invert ? !flag : flag;

  // Capture the authored pick box once (the first tick runs before any zeroing, so `w`/`h` are still
  // the scene values), then restore it whenever shown and collapse it whenever hidden.
  const st = entity.state as Record<string, unknown>;
  if (st.__vwW === undefined) {
    st.__vwW = entity.w;
    st.__vwH = entity.h;
  }
  entity.visible = on;
  entity.w = on ? (st.__vwW as number) : 0;
  entity.h = on ? (st.__vwH as number) : 0;
};
