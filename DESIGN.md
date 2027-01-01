# DESIGN.md — Why GitCade Is Built This Way

This document owns the **rationale**. The [README](./README.md) says what the system is,
[ROADMAP.md](./ROADMAP.md) says what comes next, and [CLAUDE.md](./CLAUDE.md) is the operating
contract for changing it. The first half is about the product, the second about the engine.

---

## The bet

**AI makes it easy to build a game. It does not make it easy to find a good one, build on it, and
credit the person who made it.**

An agent can write solid game mechanics from scratch on any engine, and can test its own work. So
neither an engine nor a library of parts is a reason to come here. What stays scarce is a game that
already feels right, permission to build on it, and a record of who made what. That is the product:
a place where tuned games are found, forked, given a new look, and passed on with credit.

---

## Product decisions

| Decision | Why |
|---|---|
| **Any engine is welcome** | The people worth attracting already use something. Requiring our engine would trade nearly all of them for a guarantee most do not need. |
| **Git is the source of truth** | A game is a repo its author owns. We store builds and links, never the only copy. Authors keep their code, history and stars if they leave. |
| **Only owners put games here** | Publishing needs push access to the repo. A public repo with no license can be viewed and forked on GitHub, but not copied or modified elsewhere, so finding a game is not permission to host it. |
| **Credit lives in the game** | `authors` travels in the fork's own `game.json`, so it survives outside this site. The family tree is the same fact, drawn. |
| **Games are untrusted** | Anyone can publish code nobody has read. It runs in an opaque-origin frame, from its own server, under a CSP that reaches no other host. |
| **A gallery first, a social network second** | A gallery is worth visiting when nobody else is around. A feed is not. Profiles, follows and comments wait until people return on their own. |
| **Rank by momentum, not total stars** | Most browser-game repos have no stars, and stars can be bought. Totals would show the same few games for ever and leave everyone else tied at zero. |

---

## Two tiers, two strengths of promise

| | `open`: any engine | `ecosystem`: the GitCade engine |
|---|---|---|
| Builds, starts without errors, sandboxed | Yes | Yes |
| Fork, family tree, credit, saves | Yes | Yes |
| Every change readable as data | No, it is code | Yes |
| Remix on the site by swapping parts | No | Yes |
| Exact replays, ghosts, provable scores | No | Yes |

We say which one a game has, and never imply the stronger promise for the weaker tier. The rest of
this document is about the `ecosystem` tier.

---

## The engine: a game as data

An `ecosystem` game is a `game.json` manifest, a flat `config.json` of every tunable number, and JSON
scenes that reference parts by `partId@version` and balance values by `$cfg.key`. Two things follow:

- **Forks are structured diffs.** Rebalancing a game is a one-line JSON change, and a fork's whole
  delta is legible: changed files and, for `config.json`, the values before and after.
- **Remixes compose.** Swapping a part is a reference change the runtime resolves and the validator
  checks, which is what makes a no-code remix on the site possible.

| Decision | What we chose | What it rules out |
|---|---|---|
| **Game logic** | Versioned catalog parts, with custom parts where none fits | Logic no other game or tool can reason about |
| **Balance** | Numbers in `config.json`; a literal is a publish error | A rebalance that is a code change |
| **Runtime** | Fixed timestep with a seeded RNG | Variable-step simulation, which cannot be replayed |
| **Contract changes** | Frozen shapes; additive changes ship as MINOR | Reshaping in place, which breaks every pinned game and fork |

---

## Determinism is a capability, not a detail

The fixed-timestep loop (60 Hz accumulator, spiral-of-death clamp, render
interpolation, tab-hidden auto-pause) plus a seeded `world.rng` means a recorded
input stream reproduces a run byte-identically, and the same `Game` runs in the
browser (`start()`) and headless (`stepFrames(n)`). That single property is the
root of a family of things that are hard to offer without it:

- **Replays and ghost races** — record inputs, replay anywhere, including against
  a friend's ghost.
- **Seeded daily challenges** — everyone gets the same board from the same seed.
- **Verifiable speedruns** — a submitted input stream either reproduces the
  claimed result or it doesn't; the validator can adjudicate it headless.
- **Hot reload that keeps your place** — rebuild from the edited data at the same
  seed and replay the session's recorded input into it. The result is the session you
  would have had if the new data had been there all along, which an engine whose
  state is arbitrary live objects cannot honestly produce: it can only patch what is
  already running and hope the result is reachable.
- **A headless publish gate** — the validator boots every game with no canvas and
  proves it runs before it ever reaches a player.

We treat these not as a roadmap of features to build but as *consequences to
harvest*. The architecture already paid for them.

**Proven, not just intended.** Determinism is only a foundation you can build on if
it actually holds, so the SDK ships a conformance harness that turns the property
into a checkable fact: `snapshotWorld` serializes the full simulation state
byte-stably, and `runDeterminismCheck` boots a game twice on the same seed and the
same scripted input, steps N frames, and asserts the two runs never diverge (down
to the first offending frame). A single parameterized suite runs it over every seed
game and every library proof, and `gitcade validate` runs it as a non-failing
**advisory** — it flags a game whose two runs drift (the fingerprint of stray
`Math.random` or a wall-clock read in a behavior) without rejecting it, because
hardening this into a hard publish gate is a deliberate, separate decision, not a
silent contract change. Reproducible play needs no new knob: pass the canonical
seedable RNG as the existing option — `createGame(sources, { rng: seededRng(seed) })`
— and that run replays byte-for-byte.

**Cross-engine, not just same-engine.** The conformance harness runs both passes in *one*
engine, so by construction it cannot see a *cross-engine* divergence — the same blind-spot shape
as the render path. The hazard is the transcendental `Math.*` functions (`sin`/`cos`/`atan2`/`pow`/
`hypot`/…): ECMAScript mandates correctly-rounded `+ - * /` and `Math.sqrt` (bit-identical
everywhere) but leaves the transcendentals *implementation-approximated*, so their last ULP differs
across V8 / SpiderMonkey / JavaScriptCore. The simulation therefore routes every transcendental
through a *second* sanctioned seam — **`world.math`**, the entropy seam's analogue — a pure-JS,
fdlibm-derived implementation built only on the correctly-rounded primitives, so it is bit-identical
on every conformant engine. A committed **golden fingerprint** (the full snapshot stream hashed,
generated under `world.math`) anchors this: any engine that reproduces it is byte-identical to the
one that produced it. With that, "replay anywhere, in any JS engine" is *proven*, not just intended.

The check is sound only because of one invariant it cannot itself see: **rendering is
pure.** `render()` may read world state but must never advance `world.rng` or mutate
the world — all entropy and all state change live in the `update` phase. An
update-only conformance check is blind to a render-path violation by construction, so
this rule is what keeps the guarantee true as the engine grows (camera shake, for
instance, draws its RNG inside its update-phase system and only *writes* a
render-applied offset — never the reverse).

---

## The validator is the keystone

`gitcade validate` is where intent becomes guarantee. It is the publish gate, and
it performs, in order: manifest + config + scene schema validation; the storage
rule (no raw `localStorage` for ecosystem games); the no-magic-numbers rule with
`$cfg` resolution; cross-scene reference integrity (`flow.on` targets, `extends`,
`levels`, `entryPoint`, and `overrides` patch targets); `partId@version` catalog resolution against the pinned
`libraryVersion`; behavior/system **`type` existence**; and a headless smoke boot.

Its job is not to nag — it is to make the `ecosystem` tier's promises *true*:

- No magic numbers ⇒ every fork is diffable and every rebalance/remix is a
  concrete, one-line `$cfg` diff.
- Resolved part references ⇒ every remix actually composes from real catalog parts.
- The smoke boot ⇒ a published game is known to run, not hoped to.
- Schema + reference integrity ⇒ a fork can never silently fail to load.

**Why `type` existence is its own check.** The smoke boot builds only the ENTRY scene,
and a `part` pin is optional provenance — `type` is the name the runtime actually looks
up in the registry. So the boot alone cannot see an unregistered type in scene four, or
inside a spawner's `prototype` (built at spawn time, not scene load); either would pass
the gate and then throw `unknown behavior type` in a player's face. The rule resolves
every authored type against the union of the SDK built-ins, the pinned library's real
registry, and the game's own `registerBehavior`/`registerSystem` calls — the same three
sources the game's boot draws on. Where that union cannot be proven complete (the pinned
library isn't installed, or a custom type is registered under a computed name) it reports
a warning instead of an error: a rule that defends the publish gate must never become a
new way to reject a valid game.

**Therefore the validator is the highest-value surface in the codebase, and the
most adversarially tested.** If the validator can be fooled, the guarantees are
fiction. Hardening it — fuzzing that no literal escapes the magic-number rule,
that every catalog part round-trips, that every published game stays byte-valid
across a library bump — is not maintenance; it is what the tier rests on.

---

## The parts library

`@gitcade/library` holds game-agnostic, versioned parts with machine-readable metadata, so a game's
bill of materials is browsable and a part is swappable. A mechanic no part provides lives in the game
as a param-driven custom part, and is promoted once a second game needs it. The catalog grows from
proven demand, never speculation.

---

## The invariants we protect

When a proposed change would weaken one of these, that is not a trade-off to weigh. It is a
stop-and-reconsider.

**For every game**

1. **Untrusted code never escapes the sandbox.**
2. **Nobody's game is hosted without them.** Publishing needs push access to the repo.
3. **Credit is never dropped.** A fork keeps everyone its original credits.
4. **A published game keeps working.** Frozen contracts, additive-only evolution.

**For `ecosystem` games**

5. **Every fork loads and runs,** because the validator proves it first.
6. **Balance is always data.** No magic numbers.
7. **Determinism is preserved.** All entropy flows through `world.rng` and all transcendental math
   through `world.math`, no part reads a wall clock, and rendering is pure. The conformance harness
   re-runs every game and proof on a fixed seed, and checks each against a committed cross-engine
   golden. Reproducibility is never traded away for a feature.

---

## What the engine is good for, and what it isn't

**Good for:** 2D arcade, casual, puzzle, idle, strategy, top-down and platform games where replays,
ghosts or provable scores matter, or where people should be able to rebalance and re-part a game
without code.

**Not built for:** 3D, heavy shader or particle work, and games whose fun lives in bespoke logic.
Publish those in the `open` tier, with an engine made for them.
