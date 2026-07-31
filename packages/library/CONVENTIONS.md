# CONVENTIONS.md — composing games with `@gitcade/library` + SDK

Authoring conventions distilled from auditing the seed games end-to-end. These are not
new contract — they record the patterns that read well and the footguns that bit multiple
games, so the next author (human or AI) starts from the answer. The validator emits
**non-failing advisories** (`gitcade validate` warnings) for the two most common
mistakes; the rest is judgment.

> Everything here is **data** — scene JSON, `config.json` (`$cfg`), and `partId@version`
> refs. Balance lives in `config.json`; presentation (sprites, tilemap, background)
> does not. None of these conventions changes a frozen contract.

---

## 1. FX proportionality — screen effects are for big, rare beats

The single most common audit finding (it hit tower-defense, snake, idle-clicker, and
breakout): a **full-screen `ScreenEffects.shake`/`flash` bound to a routine,
high-frequency action** — a flash on every tower placement, a shake on every brick
break / kill / pickup. Per hit it looks fine; at speed it degrades into a constant
rumble or strobe that flattens the genuinely big moments and hurts readability.

**The rule:**
- **Routine, frequent actions** (a pickup, a kill, a brick break, a placement) → a
  **LOCAL particle burst** at the point of action. Use the data FX systems —
  `explosion` (shatter/destruction) or `sparkle` (gentle pickup/level-up) — bound to
  the action's event. The event carries `{x,y}` or `{id}`, so `eventPos` resolves the
  burst to where it happened. Declare it as **scene data**, not host code:
  ```json
  { "type": "explosion", "params": { "event": "block-broken", "colors": ["#b13e53", "#ef7d57"] } }
  ```
  Omit numeric tuning (`count`/`speed`/`ttl`) to inherit the library's tuned defaults —
  those are non-whitelisted literals the validator rejects in params anyway. `colors[]`
  and `size` are allowed.
- **Big, rare beats** (death, level-clear, game-over, prestige) → a screen
  `shake`/`flash` is right and proportionate. Bind these in host glue.
- **Frequent-but-meaningful** (the player *taking* damage in a swarm) → a screen effect
  can earn its place, but **rate-limit it** with the `throttle` helper so a pile-up
  can't strobe, and prefer shake over flash (a full-screen flash on a frequent event is
  the very anti-pattern above):
  ```ts
  import { throttle } from "@gitcade/library";
  fx.bindToEvents(world, {
    damage: throttle(220, (f, data) => {
      if ((data as { target?: string } | null)?.target !== "player") return;
      f.shake(7, 0.2, 40);
    }),
  });
  ```

## 2. HUD safe-area — keep canvas HUD out of the corners

Every game's `index.html` pins a **mute button (top-left)** and a **pause button
(top-right)** as DOM elements over the canvas, each ~40px at an 8px offset. Canvas HUD
text/bars authored in those corners get covered (this bit helicopter, survival-arena,
breakout, snake, idle-clicker, tower-defense).

**The rule:** keep canvas HUD **≥ ~56px** from the top corners. Left-anchored HUD at
`x:60` clears the mute button; right-anchored HUD should end before `width − 56`; or
center it. `gitcade validate` warns (`hud-corner-button`) when a `hud`-tagged entity
sits in a corner button zone.

## 3. Background depth — prefer declarative `background.layers`

For background depth/parallax, use the **declarative `background.layers`** descriptor
(honored by the renderer) rather than a hand-rolled full-field image entity
+ `auto-scroll` + `velocity` + a `$cfg` scroll key:

```json
"background": {
  "color": "#0b0b16",
  "layers": [
    { "src": "assets/backgrounds/starfield.png", "scrollX": -70 }
  ]
}
```

Each layer is an image **tiled** to cover the viewport and drifted by `scrollX`/`scrollY`
(px per second, against sim time — frame-rate independent). A fixed-camera scene uses
`scrollX: 0` (a static backdrop). Because `background` is **presentational**, the scroll
speed is a plain literal in the descriptor — no `$cfg` key needed. (Pre-0.3.1 games that
faked this with a full-field image entity at `layer:0` still work; migrate them when
convenient.)

## 4. Full-field rects anchor at the top-left {0,0}

A full-field tap target / UI overlay covers the field with **`position {0,0}`,
`size` = the field (e.g. `800×600`)**, and a high `layer` (e.g. `999`) so it's the
topmost pick. Authoring it at **center** coords (`{400,300}`) is a recurring bug: the
renderer/AABB use **top-left** semantics, so a centered anchor only covers the top-left
quadrant. It can still pass validation because the headless smoke boot taps dead-center
— inside the broken box. `gitcade validate` warns (`fullfield-rect-offset`) when a
near-full-field entity is anchored at center coords.

## 5. Cross-run persistence — await the restore, don't poll

`manifest.persist` + the `persistence` system round-trip `world.state` keys through the
storage bridge. The restore is **async**; host code that reads a persisted value on boot
must wait for it. Use the deterministic signal rather than polling
`isPersistPending` and racing it:

```ts
await world.whenRestored(["best", "coins"]); // resolves once the saved values have landed
// ...now read world.state.best / world.state.coins authoritatively
```

or listen for the `"persist-restored"` event (`{ keys }`). This removes the restore race
that caused idle-clicker's offline-credit bug.

**A restore is IO-timed, so it must not land mid-run in a RECORDED scene.** `world.state` is
serialized whole by `snapshotWorld`, and a run is only replayable because it is a pure function
of `(seed, per-frame input, entry state)`. A value written into `world.state` when a storage read
happens to resolve is a fourth input: the same seed and inputs can then produce a different
snapshot, which is exactly what breaks byte-replay, ghost races and verified speedruns. Note the
determinism conformance harness **cannot** catch this — its `stepFrames` loop is synchronous and
never drains the storage promise — so there is no automated safety net here.

So, for any scene you record (`createGame({ record: true })`, a ghost race, a time trial):

- Restore **before** the run starts — `await world.whenRestored([...])` in the host, then boot the
  recorded scene. The restored values are then part of the run's entry state, which the recording
  captures and the replay restores.
- Keep `persistence` off the recorded play scene; run it on the menu/title scene instead (this is
  what Lumen does — `persist` lives on `menu.json`, never on `play-base.json`).
- Leave `score`'s `persist` at its default (**false**) and persist the high score through
  `manifest.persist` + `persistence` like every seed game does. `score`'s own `persist: true` is a
  no-manifest-wiring escape hatch that writes the loaded value straight into the snapshot with no
  claim gating; it is fine for a non-recorded arcade scene and wrong for a recorded one.

## 6. Don't reskin sprites without a reason

Several games deliberately use flat colored shapes (breakout's per-row brick tiers,
snake's segments) where the per-color coding *is* the readability. A bundled 16px sprite
stretched to a large cell looks worse and erases that coding. Reskin only when the art
genuinely improves the game — not for its own sake.

## 7. FX bound to a scene-routing event renders on the DESTINATION scene

A local FX burst (`explosion`/`sparkle`) bound to the **same event** that also routes a
scene change (`flow.on`) never draws: the event spawns the particles AND queues the
transition; `loadScene` wipes the freshly-spawned particles before a single frame
renders. Bind the burst on the **destination** scene instead (or on an event that does
*not* route), and keep the screen `shake`/`flash` (host glue) for the transition itself.
This bit helicopter's crash explosion. The rule: *a burst bound to a death/clear event
that also changes scene belongs on the scene you're routing TO.*

## 8. Entity facing — `entity.rotation` + the `face-angle` behavior

The renderer now rotates/scales a sprite around its center by `entity.rotation` (RADIANS,
clockwise) and `scale` (a slot that was in the frozen entity schema but ignored until
0.3.2 — the same fill-the-declared-slot move as `background.layers`). It is **visual
only** — collision/picking stay axis-aligned. Drive it as DATA with the library
`face-angle` behavior:

```json
{ "type": "face-angle", "params": { "mode": "tilt", "axis": "vy", "tiltPerVel": "$cfg.heliTiltPerVel", "maxTilt": "$cfg.heliMaxTilt" } }
```

Modes: `velocity` (point along travel — projectiles, top-down movers), `target` (track
the nearest tagged entity — turrets), `pointer` (twin-stick aim), `tilt` (bank by a
velocity axis — a flyer pitching with vertical speed). Order it AFTER the mover +
`velocity` integrator so it reads the committed velocity. Reskin caveat from §6 applies:
rotation is near-invisible on a symmetric circle/blob — adopt it where the sprite has a
clear "front" (helicopter ship, a barreled turret, a directional bullet).

## 9. Movement ordering — set velocity, THEN integrate; ramps go BEFORE the integrator

Movement parts SET `vx/vy`; the SDK `velocity` behavior (ordered AFTER them) integrates it
into position. Two ordering footguns `gitcade validate` now warns on (non-failing):

- **`mover-without-integrator`** — a velocity-setting behavior (`ai-chase`, `move-4dir`,
  `auto-scroll`, `follow-path`, …) with **no** `velocity` integrator after it: the entity
  sets a velocity nothing moves, so it silently never moves.
- **`scale-ramp-after-integrator`** — a `scale-by-state` that rescales velocity ordered
  **after** `velocity`: the integrator consumes the un-scaled velocity first and the next
  tick's mover overwrites the scaled value, so the ramp is a visual-only no-op. The correct
  order is `ai-chase → scale-by-state(multiply, velocity) → velocity`. (This was
  survival-arena's dead speed-ramp.) Both checks reach into spawn `prototype`s, where
  creeps/enemies/bullets actually live.

## 10. Big-number HUD + offline gain — library helpers, not host math

The renderer's text `bind` draws `String(value)`, so a climbing balance becomes an
unreadable digit wall. Compute a `*Display` string host-side with the library
`formatCompact(n)` (→ `1.23K`/`4.5M`/`7.89B`) and bind the text sprite to it. For
incremental games, the capped offline-accrual formula is the library
`cappedOfflineGain(rate, lastSeenMs, nowMs, capSeconds)` — `Date.now()` stays in host glue
(never the deterministic sim), paired with `world.whenRestored` (§5) so the saved
`lastSeen` is credited exactly once.

## 11. Bump a part, author its migration in the same commit

The catalog carries exactly ONE version per part, so a bump removes the old version and
every consumer pinned to it fails `validate` until its JSON is edited. That edit is the
part author's job to describe, not each consumer's job to reverse-engineer — so a bump
that changes an authored surface ships a `migrations` hop alongside it:

```json
"migrations": [
  {
    "from": "1.0.0",
    "to": "2.0.0",
    "summary": "`persist` now defaults to false. A repin alone would silently switch off …",
    "steps": [{ "op": "default-changed", "param": "persist", "was": true, "now": false }]
  }
]
```

`gitcade migrate <dir>` chains the hops from a consumer's pinned version to the current
one and replays the steps. Four steps, and the choice between them is a real decision:

- **`default-changed`** — a param's default moved. Behavior-preserving: a consumer that
  never wrote the param gets the OLD default written in, and one that had already written
  the new default's value simply loses a now-redundant line. This is the only kind of bump
  in this library's history that a consumer *had* to react to, and it is invisible without
  a migration — a hand repin looks correct and silently changes the game.
- **`rename-param`** — same value, new name. Lossless.
- **`remove-param`** — the param is gone; behavior CANNOT be preserved, so it always warns.
  Include a `note` saying what to do instead. If the removed param was the only reader of a
  `$cfg` key, say so — nothing flags an orphaned config key.
- **`manual`** — this bump can't be mechanized (it needs entities added, or a sibling part
  folded in). Blocks auto-apply and prints instructions. Reach for it honestly; a migration
  that quietly does something plausible is worse than one that stops.

A purely ADDITIVE bump — new optional params, each defaulting to the prior behavior — still
gets a hop, with **no steps**. That is not an empty gesture: it is the statement "moving
forward is a repin and nothing else", and it is what lets `migrate` clear a stale-pin
backlog without a human reading every diff. Bumps that went unrepinned for weeks and were
fixed in one bulk commit are exactly the work this removes.

One trap: the hop's `from` must be a version that really existed as a published state. A
part that skipped a version, or was born above `1.0.0`, has no consumers at the version in
between — don't invent hops for versions nobody could have pinned.
