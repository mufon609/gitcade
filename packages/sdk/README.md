# @gitcade/sdk

The **GitCade SDK** — the engine standard for AI-built, open-source browser
games. A lightweight TypeScript entity-component runtime for 2D Canvas
games, plus the schema, the storage bridge, and the publish-time validator.

This package is the **frozen contract** every GitCade game, the component library,
the build worker, and the marketplace depend on.

## Install

```bash
npm install @gitcade/sdk
```

Zero runtime dependencies beyond [`zod`](https://zod.dev). Games pin an **exact**
`sdkVersion` in `game.json`.

## What's inside

- **Schema** — Zod validators + inferred TS types for `game.json`, `config.json`,
  scenes, entities, behaviors, and systems. Every export is both a runtime
  validator and a static type.
- **Runtime** — a fixed-timestep entity-component game loop on HTML5 Canvas with
  built-in primitives (transform/velocity, AABB collision + events, keyboard +
  touch input, sprite/sheet/text rendering, audio that no-ops headlessly) and a
  registration API for adding new behavior/system **types**.
- **Storage bridge** — the `postMessage` protocol + adapters that are the only
  sanctioned persistence path for ecosystem games (no raw `localStorage`).
- **Validator** — `gitcade validate <dir>`, the publish gate.

## Scene flow, input & economy

Capabilities for expressing more of a game *as data*. Each is an **optional**
schema field or additive API, so a game that uses none of them runs on the bare
runtime unchanged.

- **Data-driven scene flow.** A scene may declare `flow: { on: { <event>:
  <sceneId> }, persist: [<stateKey>] }` — emitting the event transitions the
  scene, carrying the named `world.state` keys. Parts request a change from data
  via `world.requestScene(to, { keep? })`; the host drains the queue **between
  ticks**, so the frozen in-tick order is untouched.
- **Pointer click edge + pick.** `input.justPressed()` / `justReleased()` /
  `clicked()` expose a one-tick click edge (cleared by the loop each tick);
  `world.entityAt(x, y, tag?)` / `pick(...)` return the topmost entity under a point.
- **Runtime tilemap.** `TilemapSchema.properties` adds per-index flags;
  `world.tileAt(x, y)` / `isBuildable(x, y)` / `cellRect(col, row)` query the active
  scene's tilemap (stored on `world.tilemap`), and the renderer draws it.
- **Screen-space HUD.** An entity with `screen: true` renders in screen space —
  fixed on the canvas, *not* panned by the follow-camera — with its `position` read
  as canvas coordinates. So a data-authored HUD (a bound `text` score, a `hud-bar`)
  stays put while the world scrolls instead of scrolling off the level. It is drawn
  after the world, un-culled, and `layer`/`zIndex` sorted; render-only (not a
  snapshot field, so determinism is unaffected), and a game that omits it renders
  byte-identically.
- **Economy assist.** `world.canAfford(key, cost)` / `world.spend(key, cost)`
  — thin, non-contractual helpers over a `world.state` balance.

## Cross-run persistence

`manifest.persist: { keys, slot, everySeconds }` is surfaced on `world.persist`;
the `@gitcade/library` `persistence` system round-trips those keys through the
frozen `world.storage` bridge (no wire-protocol change).

`world.claimPersistKeys(keys)` / `isPersistPending(key)` / `resolvePersistKeys(keys)`
let a `persistence` system claim its declared keys synchronously on boot; a
seed-once system (e.g. the library `currency`) consults `isPersistPending` and
**defers** seeding while the async `storage.get` is in flight, so a saved value
restores authoritatively. The claim set is scene-scoped (reset on `loadScene`).

## Multi-level games

First-class support for games with multiple levels. Each piece is an **optional**
schema field or additive runtime/validator behavior; a game that sets neither
`scene.extends` nor `manifest.levels` runs without it.

- **Scene inheritance.** A scene may declare `extends: "<baseSceneId>"` to inherit
  a base scene's shell (entities, systems, size, background, music, tilemap, flow)
  and overlay only its own content — so a multi-level game authors the shared stage
  ONCE and each level is a thin override. The merge is id-keyed (base first, then
  the child, overriding by `id`); chains resolve bottom-up, cycle-guarded. Resolved
  in the `Game` constructor (`resolveSceneInheritance`), so the renderer/runtime
  never see `extends`.
- **Entity overrides (field-level).** Where the `entities` id-merge replaces an
  inherited entity WHOLE, `scene.overrides: [{ id, …partial }, …]` patches a single
  field of one. Each entry deep-merges onto the resolved entity of that id — nested
  objects recurse (`{ id:"paddle", position:{ x:200 } }` keeps the base `y`), arrays
  (`behaviors`/`tags`) replace when present, absent keys inherit — and the merged
  entity is re-parsed through the strict entity schema (a typo'd key or bad value
  fails loudly). So a level nudges the inherited paddle's width, repaints a HUD label,
  or points a behavior at a different `$cfg` slice without copying the entity.
  Resolved away with `extends`.
- **Level sequence.** `manifest.levels: [<sceneId>, …]` (+ optional
  `levelsComplete`) makes "a campaign of N levels" first-class. The reserved
  `flow.on` targets **`@next`** / **`@first`** resolve against it at emit time (a
  level never hard-wires its successor), and the runtime sets `world.state.level` to
  the active level's 1-based index — so `scale-by-state` / `wave-spawner` difficulty
  ramps track the stage with no per-scene config. `game.requestNextLevel()` is the
  programmatic companion to `@next`.
- **Validator cross-checks.** `gitcade validate` resolves every scene reference
  — `flow.on` targets, `extends`, `manifest.levels`/`levelsComplete`, and
  `entryPoint` — against the actual scene-id set, so a broken link fails the publish
  gate instead of surfacing at runtime. An `overrides` patch is held to the same bar:
  one whose `id` hits no entity (a dead patch) fails as `override-target-missing`.
- **Hot reload by deterministic re-simulation.** `attachHotReload({ build })` gives a
  dev session that survives a data edit without restarting. It does not patch the
  live world — that would be unsound, since the live state is whatever ran before.
  Instead: the session records its input (`{ seed, record: true }`), a reload builds
  a completely fresh `Game` from the new data at the same seed, `resimulate()`
  replays the recorded input into it at full speed with no rendering, and it lands
  on the same frame. What you get is not the old session patched, it is the session
  you *would* have had if the new data had been there from the start — proven in the
  suite against a from-scratch run of the same inputs. The rebuilt game re-records
  the identical stream, so a session stays reloadable indefinitely.
- **Part migrations.** A catalog part may carry `migrations: [{ from, to, summary,
  steps }]` — data describing how to carry a consumer across each version bump.
  `gitcade migrate <dir>` resolves the chain from a game's pinned `partId@version`
  to the installed catalog's and replays the steps over the scene JSON, so the move
  PRESERVES BEHAVIOR rather than just moving a version string: `default-changed`
  writes the old default in explicitly for a consumer that relied on it (and drops
  the value that just became redundant), `rename-param` carries a value across,
  `remove-param` deletes with a warning because it cannot preserve behavior, and
  `manual` blocks auto-apply and tells a human what to do. It plans by default and
  writes only with `--write`; edits are spliced into the source bytes so hand
  formatting survives; a generated scene is never written (its generator is the
  source). Instances with no `part` pin are migrated too — `type` is what the
  runtime resolves, and an unpinned instance is exactly the one the validator
  cannot see.
- **Generated-artifact provenance.** A scene that is the committed OUTPUT of a
  generator script may carry `generated: { by, contentHash }` — `by` names the
  generator, `contentHash` is the generator's hash of the file's canonical content
  (this block excluded). It exists because two writers legitimately edit scene JSON
  — a regenerating script, and the platform's remix flow rewriting the file directly
  — and without a marker each silently clobbers the other. The SDK reserves only the
  shape: the runtime and validator ignore it, inheritance never propagates it (a
  merged scene is not the file the stamp describes), and the hash's serialization is
  the generator's own contract (see duskwisp's `scripts/lib/scene-io.mjs`, whose writer
  refuses to overwrite a file whose hash no longer verifies unless forced).

## Run recording & replay

A fixed-timestep run is a pure function of its seed and its per-frame input, so a run is fully
captured by `(seed, fixedDt, the per-tick input stream)` and reproduces **byte-for-byte** when
re-driven through a fresh seeded engine. That is the substrate for ghost replays, verifiable
speedruns, and seeded daily challenges. Opt-in and default-off — a game that records nothing is
byte-identical to one built without these options.

- **Seeded, recordable Game.** `createGame(raw, { seed })` builds the RNG as `seededRng(seed)` and
  remembers the seed (mutually exclusive with a custom `rng`). Add `record: true` (which **requires**
  `seed`) and the engine accumulates a `RunRecording` as it ticks — read it with
  `game.getRecording()`, or `game.resetRecording()` to re-arm at a level boundary. Recording only
  **reads** input at the top of each tick, so it never perturbs the simulation.
- **Compact recording.** `RunRecording` is plain JSON (persist it through the storage bridge). Input
  is delta-encoded and sparse: held `KeyboardEvent.code` keys are emitted only on the tick they
  change (frame 0 always), and discrete pointer **taps** on the tick they occur. Set the optional
  `finalSnapshot` (a `snapshotWorld` string) for an integrity check.
- **Replay driver.** `createReplay(game, recording)` returns a `ReplayController` — `step()` applies
  one tick's recorded input then advances one fixed `update`, exposing `frame` / `total` / `done` /
  `progress`. The consumer builds the replay Game from the same sources, seeded identically, and owns
  the loop (render between steps on its own rAF for a watchable, skippable intro; a headless test
  just loops `while (!done) step()`):

```ts
const rec = game.getRecording();
const replay = createReplay(
  createGame(raw, { seed: rec.seed, entrySceneId: rec.sceneId, attachInput: false }),
  rec,
);
while (!replay.done) { replay.step(); replay.game.render(); } // render is browser-only
```

Scope (v1): keyboard held-state + discrete taps — fully covering a platformer. Held-pointer / drag
streams are out of scope.

## Quick start (composing a game from JSON)

```ts
import { createGame } from "@gitcade/sdk";
import manifest from "../game.json";
import config from "../config.json";
import main from "../src/scenes/main.json";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const game = createGame({ manifest, config, scenes: [main] }, { canvas });
game.start();          // browser: requestAnimationFrame loop
// game.stepFrames(60); // headless: pure simulation (tests, validator)
```

## The behavior contract (frozen)

A behavior is a pure-ish function run once per entity per fixed update:

```ts
import type { BehaviorFn } from "@gitcade/sdk";

const drift: BehaviorFn = (entity, world, params, dt) => {
  entity.x += (params.speed as number) * dt; // params are $cfg-resolved
};
```

Register new **types** (never new schema shapes) onto a cloned default registry:

```ts
import { createDefaultRegistry } from "@gitcade/sdk";
const registry = createDefaultRegistry();
registry.registerBehavior("drift", drift);
```

## The two rules that make a game publishable

1. **No magic numbers.** Balance values live in `config.json` and are referenced
   as `"$cfg.<key>"`. Numeric literals in params are allowed only for structural
   keys (position, size, layer, frame indices, …).
2. **No raw storage.** Persist via `world.storage` (the bridge), never
   `localStorage`/`indexedDB`.

## CLI

```bash
gitcade validate path/to/game   # exit 0 = publishable
```

Validation: manifest + config + scene schemas, the storage rule (ecosystem tier),
the mechanical no-magic-numbers rule, `partId@version` catalog resolution against
the pinned `libraryVersion`, behavior/system `type` existence and unknown settings
across every scene (and every spawn prototype), and a headless 60-frame smoke boot.

A setting no part reads (`"sped": "$cfg.paddleSpeed"`) is an error: at runtime it would
silently fall back to the part's default. Start a key with `_` to leave a note instead.

```bash
gitcade playtest path/to/game   # exit 0 = nothing broken
```

`validate` proves a game is well-formed; `playtest` plays it. It runs every bot over many
seeds headless (thousands of times faster than real time) and fails on crashes and NaNs,
controls that do nothing, key names no keyboard sends, games that never end or that win
themselves, runs that do not replay, and bots that miss their goal. Every failure names a bot
and a seed, and `--bot NAME --seed N` replays that exact run and prints what happened.

Two bots are built in: `idle` does nothing, `random` mashes the keys the game reads. Neither
can show that a game is winnable, so add one that plays well in a `playtest.ts` next to
`game.json`:

```ts
import { definePlaytest } from "@gitcade/sdk/playtest";

export default definePlaytest({
  seconds: 60,
  bots: {
    player: {
      expect: "win",
      play: (p) => {
        const me = p.world.byId("player");
        const goal = p.world.byId("goal");
        if (me && goal) p.hold(goal.cx > me.cx ? "ArrowRight" : "ArrowLeft");
      },
    },
  },
});
```

`--sweep key=a,b,c` plays the game at several values of one `config.json` number and compares
the results, which is how to tune it. Limits: bots press keys and click but cannot drag;
logic in `src/main.ts` is host code and is not run; a part that loops forever hangs the command.

## Node-only validator API

```ts
import { validateGame } from "@gitcade/sdk/validate"; // uses fs/child_process
const result = await validateGame("path/to/game");
```

## License

MIT (code) · CC-BY-4.0 (assets).
