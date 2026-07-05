# ENGINE-ROADMAP.md — Live Engine-Core Bandaid Log

This file carries only **concrete workarounds that exist in shipped game source
today** — the live evidence of an engine gap, where a game patches in host JS or a
custom part what the engine should provide.

> Only **open** bandaids are listed here. Shipped engine capabilities live in git history
> and the SDK/library package history — not re-listed once done.

---

## The pattern we're hunting

GitCade's contract is **"a game is data, not code"**: a game should be `game.json` +
`config.json` + JSON scenes composing library/SDK parts, with a *thin* host `main.ts`
doing only what has no data primitive. So the audit rule is:

> **Any real game logic in `main.ts`, and any custom behavior/system, is a candidate
> bandaid.** If the same bandaid appears in several games, it's an engine gap — log it here
> with the source location and the *fix direction*.

---

## Contract-safety legend

| | Meaning | Release |
|---|---|---|
| 🟢 **Additive** | New library part, new *optional* SDK method, or the renderer/runtime honoring an **already-declared** schema slot. No frozen shape changes. | PATCH or MINOR; no human decision. |
| 🟡 **Schema addition** | A **new optional field** on a frozen schema object. | MINOR + a human decision. Often has a 🟢 part-based alternative. |
| 🔴 **Semantics change** | Reshapes a frozen contract or the **frozen tick order**. | STOP → human decision. |

---

## Open bandaids

| # | Bandaid | Where (live evidence) | Fix direction |
|---|---|---|---|
| 1 | 🟢 **Storage-adapter selection copy-pasted per game.** Every host carries the same iframe-detect + `__GITCADE_BRANCH` + BridgeStorage-vs-MemoryStorage block; the `__GITCADE_BRANCH` global is a de-facto platform contract specified only by convention in seven copies. | `games/*/src/host/storage.ts` (7/7 games, byte-identical in 6) | SDK `storage/` export, e.g. `autoStorage(gameSlug): StorageAdapter` (additive MINOR); games' storage.ts becomes a one-line re-export; the scaffold gains storage for free. |
| 2 | 🟢 **Audio/pause host chrome duplicated per game.** `userMuted` + `renderMute` + `syncAudio` (`muted \|\| paused \|\| hidden` gate) + KeyM + `#mute-btn`/`#pause-btn`/`#pause-overlay` wiring + `visibilitychange` re-gate — ~60 lines each, already drifting (TD re-arms `game.scene.music`, others hardcode a track). | all 7 `games/*/src/main.ts` (e.g. breakout 87-127) | Library host helper in the `attachScreenEffects` family, e.g. `attachAudioChrome(game, audio, { muteButton?, pauseButton?, pauseOverlay?, muteKey? })` owning the gate + glyph + listeners. |
| 3 | 🟢 **Five games hand-roll music start that `scene.music` already covers.** The `musicStarted`/`resumeAudio` gesture block hardcodes the track the scene should declare; tower-defense proves the data path works (scenes declare `"music"`, host block absent). | breakout/helicopter/snake/survival-arena/idle-clicker `main.ts` + their scenes (no `music` field) | Data migration: add `scene.music` to the five games' scenes, delete the host block (adopt the TD shape for `syncAudio`'s re-arm). |
| 4 | 🟢 **`lives-respawn` forces authoring the watched entity twice.** The part takes only a full inline `prototype`, so breakout's ball and lumen's player are declared verbatim twice per scene; lumen carries a test suite solely to police the two copies against drift. | `games/breakout/src/scenes/play-base.json`, `games/lumen/src/scenes/play-base.json` (+ `games/lumen/tests/smoke.test.ts` guard) | Additive part param `prototypeEntityId: "<id>"` — clone the watched entity's built def at scene load; inline `prototype` stays for spawn-something-else cases. Part MINOR. |
| 5 | 🟢 **Static repeated layouts are hand-unrolled.** Breakout's 96 bricks are 96 stamped entity blocks (one shared behavior block ×96); lumen's menu duplicates a 20-entity card per level. | `games/breakout/src/scenes/level-*.json`, `games/lumen/src/scenes/menu.json` | A scene-load stamping system (e.g. `entity-grid`: `{ prototype, grid/positions }`) — the static sibling of `wave-spawner`'s prototype idiom. |
| 6 | 🟢 **Shop/upgrade DOM bars re-implement `upgrade-tree`'s private cost curve.** Both hosts mirror `round(cost · growth^owned)` character-for-character; a curve change desyncs the displayed prices silently. | `games/tower-defense/src/main.ts` 46-84, `games/idle-clicker/src/main.ts` 64-96 | Library export `upgradeNextCost(cost, growth, owned)` (the part's own `costFor`), plus optionally a small `bindUpgradeBar` host helper. |
| 7 | 🟢 **rAF polling for scene changes** (partially closed): hosts poll `game.scene.id` per frame to swap DOM chrome. The SDK now emits the `scene-changed` channel (1.14.0) — the polls can migrate to listeners. | `games/tower-defense/src/main.ts` 87-107, `games/idle-clicker/src/main.ts` 140-160 | Replace the three rAF polls with `SCENE_CHANGED.on(...)` listeners. |
| 8 | 🟢 **Snake's DOM touch d-pad.** ~45 host lines build four buttons feeding `setActionVector("move", …)` because `touch-dpad` outputs analog *velocity*, which can't drive `move-grid-step`'s digital `moveAction`. | `games/snake/src/main.ts` 115-156 | `touch-dpad` additive param (e.g. `mode: "action", action: "move"`) writing the logical-action channel; the pad becomes scene data. |
| 9 | 🟢 **Full-screen flow-button trio hand-rolled in 12 scenes.** The same invisible full-field `tap-emit` + `key-emit` pair ends every title/over/win scene. | 12 scenes across 6 games | Fold `keys` into `tap-emit` as an optional param (one part = one flow button), or ship a `flow-button` entity part. |

---

## Cross-references

- Frozen-contract patch protocol: [`CLAUDE.md`](../CLAUDE.md) → "Frozen contracts".
