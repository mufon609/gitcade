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
| 1 | 🟢 **Lumen's menu duplicates a 20-entity card per level.** `entity-grid` (shipped) stamps ONE prototype per cell — a menu CARD is a composite of ~20 entities + 5 flow edges, so a third level still means hand-copying the block. | `games/lumen/src/scenes/menu.json` (card-2-* = card-1-* with `level-1→level-2`, y+166) | A multi-entity TEMPLATE stamp (a `level-cards` companion to `level-select`: template entities + per-level id-suffix/offset/flow-key substitution), or a documented generator script like lumen's `gen-level*.mjs`. |

---

## Cross-references

- Frozen-contract patch protocol: [`CLAUDE.md`](../CLAUDE.md) → "Frozen contracts".
