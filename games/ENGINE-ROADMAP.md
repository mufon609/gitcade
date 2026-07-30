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

Ten custom parts ship across four games (756 lines of TS). Most are legitimate under the
doctrine — a game-unique mechanic living as a param-driven custom part is the *sanctioned*
path, not a bandaid. The rows below are the ones that fail that test: a custom part doing
what the ENGINE should provide, or a genre primitive that only looks game-unique because its
genre has exactly one seed game (the "promote on a second consumer" rule structurally
guarantees such a genre never gets parts).

| Bandaid | Source | Why it qualifies | Fix direction |
|---|---|---|---|
| 🔴 `snake-guard` | `games/snake/src/custom-behaviors/index.ts` (~35 ln) | **The clearest case — its own docstring says so.** It exists ONLY because the frozen tick order is systems → behaviors, so `snake-body` (a system) necessarily reads a one-step-stale head and would fire a death a tick late. Pure engine-shape workaround. | Needs a way for a system to observe post-behavior state — an end-of-tick phase, or a late-system slot. Touches the frozen tick order ⇒ human decision. |
| 🟢 `thrust-lift` | `games/helicopter/…` (50 ln) | One-axis hold-to-thrust is the flappy/jetpack primitive, not a helicopter mechanic. Single consumer only because helicopter is the only game of its genre here. | Promote to a library behavior (`hold-thrust`), params for accel / max-speed / gravity interaction. |
| 🟢 `tower-build` + `build-preview` | `games/tower-defense/…` (~125 ln) | **The central verb of a claimed-good genre is custom code**, plus a generic placement-preview (hover ghost, range ring, valid/invalid tint) with nothing tower-specific in it. | `place-on-click` (grid-snapped, cost-gated, validity-predicated) + a `placement-preview` UI part. |
| 🟢 idle economy ×4 | `games/idle-clicker/…` (159 ln) | `click-to-earn`, `auto-income`, `interval-bonus`, `prestige` **are the idle genre**, not one game's twist — the file header says as much. | An idle/economy part set. Blocked on the expression gap below as much as on parts. |
| 🟡 `creep-accounting` | `games/tower-defense/…` (~45 ln) | Two-thirds generic: "bump a state key on an event" and "latch a one-shot event into a readable flag". The latter is a pure engine gap — `win-lose-conditions` predicates can read state but **cannot see events**. | A `state-on-event` system; and let predicates observe latched events. |
| 🟡 result-text mirrors | `games/tower-defense/src/main.ts:91`, `games/idle-clicker/src/main.ts:158` | Host JS re-deriving strings because `format-binding` is single-value — it cannot compose two numbers into one label. | Multi-value / template `format-binding`. |

Borderline, listed for honesty but NOT counted above: `snake-body` (~140 ln) is the generic
"follower chain" primitive framed as game-unique; it would be a reasonable promotion candidate
if a second consumer appeared.

**The gap under several of these:** `$cfg` is literal substitution, so params support no
arithmetic, no conditionals, and no references to `world.state`. Any derived number beyond the
three fixed formulas (`scale-by-state`, `stat-modifier`, `format-binding`'s `mult`) must become
a new part or custom code — which is why the idle economy could not be data no matter how many
parts existed.

---

## Cross-references

- Frozen-contract patch protocol: [`CLAUDE.md`](../CLAUDE.md) → "Frozen contracts".
