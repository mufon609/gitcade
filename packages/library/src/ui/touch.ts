import type { BehaviorFn } from "@gitcade/sdk";
import { num, str, strArray, hypot } from "@gitcade/sdk";

/** A pointer in world coordinates (matches the SDK Input `Pointer`). */
export interface PointerLike {
  x: number;
  y: number;
  down: boolean;
}
export interface Zone {
  x: number;
  y: number;
  r: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Pure helper: the analog d-pad vector for a set of pointers and a circular zone.
 * The first DOWN pointer inside the zone yields a direction from the zone center,
 * normalized, with a small deadzone; otherwise `{x:0,y:0}`. Pure and unit-tested —
 * the behaviors below are thin wrappers that read the live SDK Input.
 */
export function dpadVector(pointers: PointerLike[], zone: Zone, deadzone = 0.25): { x: number; y: number } {
  for (const p of pointers) {
    if (!p.down) continue;
    const dx = p.x - zone.x;
    const dy = p.y - zone.y;
    // touchDpad turns this into velocity (→ snapshot); canonical hypot keeps it cross-engine-stable.
    const dist = hypot(dx, dy);
    if (dist > zone.r * 1.6) continue; // pointer is elsewhere on screen
    if (dist < zone.r * deadzone) return { x: 0, y: 0 };
    const n = Math.max(dist, 0.0001);
    const mag = Math.min(1, dist / zone.r);
    return { x: (dx / n) * mag, y: (dy / n) * mag };
  }
  return { x: 0, y: 0 };
}

/** Pure helper: is any DOWN pointer inside the rect? (a touch button press). */
export function buttonPressed(pointers: PointerLike[], rect: Rect): boolean {
  return pointers.some((p) => p.down && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h);
}

/**
 * `touch-dpad` — per-entity BEHAVIOR turning an on-screen virtual d-pad (a circular
 * zone, usually bottom-left) into velocity, so touch players move without a keyboard.
 * Reads the SDK Input's active pointers; idle (no pointers) headless, so smoke tests
 * are unaffected. Pair with the SDK `velocity` integrator after it, like any mover.
 *
 * Params: `speed` (balance → `$cfg`), `zone: { x, y, radius }` (structural screen geometry).
 */
export const touchDpad: BehaviorFn = (entity, world, params) => {
  const z = (params.zone ?? {}) as { x?: number; y?: number; radius?: number };
  const zone: Zone = { x: z.x ?? 90, y: z.y ?? 510, r: z.radius ?? 60 };
  const v = dpadVector(world.input.activePointers(), zone);
  const speed = num(params, "speed", 0);
  entity.vx = v.x * speed;
  entity.vy = v.y * speed;
};

/**
 * `touch-button` — per-entity BEHAVIOR exposing a rectangular on-screen button. While
 * pressed it sets a `world.state` flag (default `"fire"`) to true — game logic
 * (shoot, jump) reads that flag the same way it reads a key. Edge-detects a `pressEvent`
 * emit on the down-transition.
 *
 * Params: `actionKey`, `rect: { x, y, w, h }` (structural), `pressEvent` (optional).
 */
export const touchButton: BehaviorFn = (entity, world, params) => {
  const r = (params.rect ?? {}) as { x?: number; y?: number; w?: number; h?: number };
  const rect: Rect = { x: r.x ?? 640, y: r.y ?? 480, w: r.w ?? 110, h: r.h ?? 110 };
  const pressed = buttonPressed(world.input.activePointers(), rect);
  const key = str(params, "actionKey", "fire");
  world.state[key] = pressed;
  const wasDown = entity.state.__btnDown === true;
  if (pressed && !wasDown) {
    const ev = str(params, "pressEvent", "");
    if (ev) world.events.emit(ev, { action: key });
  }
  entity.state.__btnDown = pressed;
};

/**
 * `tap-emit` — a per-entity BEHAVIOR that emits a game event when the entity is
 * CLICKED/tapped, turning a button into a pure-data flow edge. It reads the SDK's
 * one-frame click edge (`input.justReleased`) and fires only when the release lands
 * on THIS entity as the topmost pick
 * (`world.entityAt`), so stacked UI never double-fires. Wire the emitted event to a
 * `scene.flow.on` edge and title→play→over becomes data, no host JS:
 * `{ "type": "tap-emit", "params": { "emitOnTap": "start-pressed" } }`.
 *
 * Idle headless (no pointers) so smoke tests are unaffected. Params:
 *  - `emitOnTap`: event name to emit on tap (default `"tapped"`)
 *  - `keys` (additive, optional): `KeyboardEvent.code` values that ALSO emit `emitOnTap` on a fresh
 *    press — one behavior IS the whole flow button (pointer + keyboard), instead of pairing a
 *    separate `key-emit` re-declaring the same event name on every title/over/win screen. Same
 *    edge semantics as `key-emit`: the first tick ADOPTS the held-state as baseline, so a key still
 *    held across the scene change that spawned this entity never instantly re-fires. Absent ⇒ the
 *    pointer-only behavior, byte-identical to before this param.
 *  - `requireKey` (additive, optional): a `world.state` key that must be TRUTHY for the button to emit
 *    (tap AND key paths) — a data-driven GATE turning the button into LOCKED content. Absent ⇒ always
 *    emits (byte-identical to before this param). A level-select gates each level card on a per-level
 *    `selectable` flag a `level-select` system projects from the won-set, so only CLEARED levels are
 *    pickable; any "enabled-only-when-X" button (a buy button needing funds, a locked door needing a
 *    key) uses it the same way. The flag is a flat key (project a nested value to a flat one first,
 *    e.g. via `level-select`).
 */
export const tapEmit: BehaviorFn = (entity, world, params) => {
  const event = str(params, "emitOnTap", "tapped");
  const requireKey = str(params, "requireKey", "");
  const gated = requireKey !== "" && !world.state[requireKey]; // a falsy/absent flag ⇒ the button is locked

  // Keyboard path (optional `keys`): edge-detected per entity with the adopt-held-baseline rule.
  // The baseline is tracked even while GATED, so a key pressed during the locked state doesn't fire
  // retroactively the moment the gate opens. No `keys` ⇒ no state write — byte-identical.
  const keys = strArray(params, "keys");
  if (keys.length > 0) {
    const down = world.input.anyDown(keys);
    const prev = entity.state.__tapEmitKeyDown;
    entity.state.__tapEmitKeyDown = down;
    if (prev !== undefined && down && prev === false && !gated) {
      world.events.emit(event, { id: entity.id });
      return; // one emit per entity per frame
    }
  }

  if (gated) return;
  for (const tap of world.input.justReleased()) {
    if (world.entityAt(tap.x, tap.y) === entity) {
      world.events.emit(event, { id: entity.id, x: tap.x, y: tap.y });
      return; // one emit per entity per frame
    }
  }
};

/**
 * `key-emit` — the KEYBOARD companion to `tap-emit`: emit a flow event on the
 * down-EDGE of any of `keys`, so a title/over screen stays keyboard-accessible as
 * pure DATA, with no host `keydown` bridge. Put it on the SAME flow-button entity as
 * `tap-emit`, emitting the SAME event, and both pointer and keyboard drive the scene's
 * `flow.on` edge.
 *
 * Edge-detected per-entity: on its FIRST tick the entity ADOPTS the current held-state
 * as the baseline and never emits — so a key still HELD across the scene change that
 * spawned this entity (e.g. a thrust key down at game-over) does not instantly re-fire;
 * only a fresh press emits. Idle headless (no keys down), so the smoke boot is
 * unaffected.
 *
 * Params:
 *  - `keys`: `KeyboardEvent.code` values that fire (e.g. `["Enter","Space"]`)
 *  - `emitOnKey`: event name emitted on a fresh press (default `"key-pressed"`)
 */
export const keyEmit: BehaviorFn = (entity, world, params) => {
  const keys = strArray(params, "keys");
  if (keys.length === 0) return;
  const down = world.input.anyDown(keys);
  const prev = entity.state.__keyEmitDown;
  if (prev === undefined) {
    entity.state.__keyEmitDown = down; // first tick: adopt, never emit (ignore a held key)
    return;
  }
  if (down && prev === false) {
    world.events.emit(str(params, "emitOnKey", "key-pressed"), { id: entity.id });
  }
  entity.state.__keyEmitDown = down;
};
