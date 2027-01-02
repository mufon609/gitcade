# CLAUDE.md — GitCade Operating Contract

You are working on **GitCade**: a showcase for open-source, AI-made browser games from
any engine, where every game can be remixed and every remix credits its original.
This file tells you *how to operate* on the codebase. Read it, read
[README.md](./README.md) for what the system is and [ROADMAP.md](./ROADMAP.md) for what
comes next, then act.

**Rules the product rests on** (why: [DESIGN.md](./DESIGN.md)):

- **Opt-in only.** Never host, copy or rebuild a game its owner has not put here. A public repo
  without a license is not permission.
- **Credit is never dropped** from a fork, a remix or an import.
- **Any engine.** A change that only helps `@gitcade/sdk` games must not cost `open` games anything.
- **GitHub's rules apply to us.** Star a repo only when a signed-in user presses the button, never
  reward stars, and never use GitHub data to contact people who have not asked.
- **The name is not settled.** Ship nothing that puts it in other people's repos (a join topic, a
  badge) until ROADMAP.md says it is.

> The original phase-by-phase build plan, the full decision log, the machine
> contract, and the blocker log are archived under
> [`setup/archive/`](./setup/archive/) (`MASTER-PLAN.md`, `DECISIONS.md`,
> `ENVIRONMENT.md`, `BLOCKED.md`). They are history, not active instructions —
> consult them to understand *why* something is the way it is, but the codebase
> is the source of truth now.

---

## Two models, two lanes

ChatGPT owns the front end and works in a separate folder (`../gitcade-frontend`, branch `frontend`) under
[AGENTS.md](./AGENTS.md). Claude owns everything else. The user decides.

They talk through two files in that folder, both git-ignored and overwritten every task so nothing piles up:
`handoff/prompt.md` (Claude writes) and `handoff/report.md` (ChatGPT writes). One round:

1. Agree the task with the user and get the backend ready for it.
2. `npm run frontend -- send <file>` puts the prompt in place and clears the last report. The user starts
   a fresh Codex session on it with `npm run frontend -- codex` (add `ultra` for a deep audit).
3. `npm run frontend -- wait` in the background: it ends when the report is complete.
4. Audit, report to the user, and merge what they accept. Anything else goes into the next prompt.

- **Do not write front-end code.** `frontend/` is ChatGPT's. The pages and components in `platform/web` are
  the old front end: fix nothing there but a security hole, because it is being replaced.
- **The front end sees only `contracts/`.** Anything it needs must be an HTTP route described there, with the
  exact fields. Changing a described route is a breaking change: say so in the next prompt.
- **Prompts say what visitors must be able to do,** never how it should look.
- **What the user has approved is finished.** Never put a change to it in a prompt without asking about that one
  change first. Every audit compares each approved screen before and after, and reports every difference.
- **Audit before merging.** `npm run frontend -- check`, then the code, then the running site. Merge only what
  the user has accepted. Commit ChatGPT's work on the `frontend` branch; it does not use git itself.
- **Start a new design from a clean folder:** `npm run frontend -- stage build` removes the old pages from it.

---

## Who runs which session

Fable 5.1 directs: it writes every brief, audits every result line by line before anything merges, and sends
work back when the scope has widened or the problem was not understood. Large implementations run in their
own session, never as a subagent of the director: a fresh Fable 5.2 or Opus 5.6 session started on a brief in
`handoff/task.md`, committing on the branch the brief names and reporting in `handoff/task-report.md`.
Independent audits run on the max setting, by Fable 5.2 or by Codex on Astra, and change nothing. Subagents a
worker spawns are Opus 5.6 on high; the director's own subagents use its judgment. The commands, the brief
template and the report format are in [setup/SESSIONS.md](./setup/SESSIONS.md).

---

## The machine (read before running anything)

This is a single-user Kali Linux dev box, **no GPU**. The full machine contract
lives in [`setup/archive/ENVIRONMENT.md`](./setup/archive/ENVIRONMENT.md); the
rules that still bite:

1. **Never run `sudo` or `apt`.** Everything system-level is pre-installed
   (Node 22 via nvm, Docker, `gh` already authenticated, build toolchain). If
   something system-level is genuinely missing, stop and say so — do not try to
   install it.
2. **Postgres and MinIO are always-on Docker containers**, loopback-bound:
   `postgresql://gitcade:gitcade@localhost:5432/gitcade` and
   `http://localhost:9000` (keys `gitcade` / `gitcade-secret`). Use them freely.
3. **No GPU.** Headless browser work uses the Playwright-managed
   Chrome-for-Testing exposed as `chromium` on PATH (the shim forces software
   GL). The Kali `chromium` apt package is uninstallable here — don't try.
4. **Ports:** 3000 web, 3001 artifact server, 5432 Postgres, 9000/9001 MinIO.
   Bind new dev services to loopback on 3002+; check before binding.
5. **S3 client must honor `S3_FORCE_PATH_STYLE`** — `true` for MinIO, `false`
   for real S3. Hardcoding either breaks the other.
6. **The build worker runs builds as SIBLING containers** (mounts the host
   Docker socket), never Docker-in-Docker. Two traps inside containers:
   `localhost` is not the host (address infra by service name on the compose
   network, or `--network host`), and `-v` paths resolve on the *host* (share
   build workspaces via named volumes). See `setup/archive/ENVIRONMENT.md` before touching the
   worker's container plumbing.
7. **`.env`, `*.pem`, and `setup/secrets/` are secret and gitignored.** Never
   commit them; never invent values for external services — if an env key is
   missing, surface it rather than guessing.

---

## Frozen contracts — improve them deliberately, never silently

`@gitcade/sdk` and `@gitcade/library` are **published packages**. The SDK schema
(the `game.json` / `config.json` / scene / entity / behavior / system shapes), the
published exported API, the storage-bridge postMessage protocol, the validator's
rules, and the artifact-server's URL convention + headers are **load-bearing**:
seven standalone game repos, every user fork, and the build worker pin specific
versions of them. "Frozen" means *consumers depend on these, so a change to them
is a versioned, visible event* — **not** that they are unimprovable. A cleaner,
faster, or simpler contract is a real improvement worth making; the discipline is
to do it **deliberately and in the open**, never to drift behavior silently under
a bug-fix.

**The release protocol — pick the smallest tier that fits, and surface the cost:**
- A change that keeps the **same observable behavior** — no change to a schema
  shape, exported type, signature, param shape, message protocol, header, return
  shape, or result ordering; whether a bug fix OR an internal rewrite that makes a
  primitive faster or cleaner behind the identical surface — is a **PATCH**. No
  hesitation: fix it, bump the patch version, run `npm pack --dry-run`, and note a
  republish + consumer repin is needed. (Exactly how `sdk@0.1.1` / `library@0.1.1`
  shipped.)
- An **additive** change — a NEW *optional* schema field, a new optional SDK
  method, a new behavior/system part, or new *optional* params on an existing
  part — is sanctioned as a **MINOR** bump. Old games stay byte-valid (they never
  set the new field / never pass the new param), so there is no silent break. A
  part that gains optional params bumps its **own** semver (e.g. `wave-spawner`
  `1.0.0 → 1.1.0`) and consumers repin to the new part version. This is how
  `sdk@0.6.0` / `library@0.6.0` shipped scene `extends`, the manifest `levels`
  sequence, and the level-aware `wave-spawner` density ramp.
- A change that **reshapes or removes** a frozen shape (renames/retypes a field,
  changes a signature, alters the message protocol or header convention, changes
  **result ordering**, or changes the **tick order**) is a legitimate improvement
  when it is the cleanest long-term answer — **do not contort the internals to
  avoid it.** But it breaks anything pinned to the old version, and forks /
  already-published games cannot be migrated from this repo, so treat it as the
  breaking change it is: prefer an additive or internal path when one is *equally*
  clean; otherwise design it as a **MAJOR** bump, migrate every in-repo consumer
  (`games/`, `packages/library/proofs/`, `examples/`, the worker), and **flag the
  break + migration + version bump prominently** in your summary. You do not need
  permission to design and build it — a reshape in the working tree is reversible,
  and the outward-facing step, **publish, is already human-gated** (that is where
  the fork / published-game impact is weighed). The one thing forbidden is shipping
  changed behavior **silently** under a patch, where pinned consumers break
  invisibly. **Determinism is the hard line:** result ordering and tick order feed
  byte-replay, so changing them breaks replays/ghosts for *everyone*, not just
  version-pinned consumers — they may change, but only as a surfaced, deliberate
  MAJOR, never slipped in. **All simulation non-determinism flows through sanctioned
  seams:** entropy through `world.rng`, transcendentals through `world.math` (the
  engine-independent `sin`/`cos`/`atan2`/`pow`/`hypot`/… seam — raw `Math.sin` etc. and
  the `**` operator are implementation-approximated and differ in the last ULP across JS
  engines, so a value feeding the snapshot would desync cross-engine ghosts/speedruns; the
  validator flags them as a non-failing advisory). Prefer squared-distance, or
  `world.math.hypot`, for lengths. The determinism *fingerprint* re-based to `world.math`
  at sdk/library `1.12.0` (a committed cross-engine golden anchors it); pre-`1.12.0`
  fingerprints are not comparable across that boundary.
- The worker queue schema (`BuildJob` / `Build` in `platform/worker`) is
  likewise frozen — `platform/web` extends the database **additively** and never
  reshapes those tables.

**Authored layout is scene data, not config.** A multi-level game shares its
stage via scene **`extends`** (the common shell — entities, systems, HUD, flow —
authored ONCE; each level is a thin override of its own layout + a `$cfg`
difficulty slice). Do NOT express levels as duplicated full scenes (the old
Brickpeck L1/L2/L3), and do NOT push per-level *layout* into `config.json` —
`config.json` stays **balance-only** (the numbers the validator forces off
`$cfg`). To tweak a SINGLE field of an inherited entity (a level's paddle width, a
repainted HUD label, a behavior pointed at a different `$cfg` slice), use a
`scene.overrides` patch — a `{ id, …partial }` that deep-merges onto the inherited
entity — NOT a re-declared full entity. Difficulty that scales with the stage rides
`world.state.level`, which the runtime sets to the 1-based index of the active
`manifest.levels` entry, so `scale-by-state` / `wave-spawner` density ramps track the
stage for free (prefer this over a per-level behavior override).

When in doubt about whether something is a contract: treat it as one.

---

## How to run and verify

- **Build everything:** `npm run build` (runs `build` in every workspace).
- **Test everything:** `npm test` (every workspace's Vitest suite). Run the
  suite for the package you touched, not just the root, and paste real output —
  don't claim green you didn't see.
- **Validate a game:** `gitcade validate <dir>` (or `npm run validate:paddlok`,
  `npm run validate:proofs`). Exit 0 = publishable. This is the same gate the
  platform enforces; if a game change passes locally it'll pass on publish.
- **Playtest a game:** `gitcade playtest <dir>` plays it headless with bots over many
  seeds and fails on what `validate` cannot see (dead controls, games that never end or
  win themselves, NaNs, runs that don't replay). Every failure prints the command that
  replays it. A game's own bots live in its `playtest.ts` (see `examples/paddlok`).
- **Run the platform:** see README.md → Quick start. Web on :3000, artifact
  server on :3001, worker consuming the Postgres queue. `platform/web` has demo
  scripts (`npm run fork-demo`, `remix-demo`, `part-upload-demo`) that exercise
  the major flows end-to-end without the UI.
- **See a change in the real browser:** use the `chromium` shim (headless, or
  headed to watch — an X11 session is present). For UI/play verification this
  beats asserting from code.

A change is done when its tests pass, the relevant `gitcade validate` /
Lighthouse / header checks pass, and you've verified the behavior — not assumed
it. If something is incomplete, say so plainly and list what remains.

---

## Working style

- **Keep changes scoped.** This is a layered system; don't refactor a
  neighboring service while fixing one. A platform bug is fixed in `platform/`;
  an SDK bug follows the patch-release protocol.
- **Games are data.** Balance numbers belong in `config.json` (referenced as
  `$cfg.key`), never hardcoded — the validator enforces this, and it's what makes
  a rebalance a one-line diff. Parts are referenced as `partId@version`.
- **Comment the non-obvious**, especially anything touching a frozen contract,
  the storage bridge, or the build worker's container plumbing.
- **Match the surrounding code** — its naming, structure, and comment density.
- **Tests belong to a subject, not a release.** Change the file that already covers the
  behavior (`scene-flow.test.ts`); don't add a new one per version. A test earns its place by
  catching a bug no other test catches: delete it when it repeats another, only proves an old
  release's behavior is unchanged, pins a count, or asserts that a known flaw exists.
- **On a wall:** core-path blockers (database, build/validation pipeline,
  artifact storage/serving, auth, a frozen SDK/queue contract) halt loudly with
  the exact failure and the precise human action needed — never mock the
  foundation. Peripheral blockers are routed around behind a marked interface.
  Halting is cheap; a fake foundation is never worth it.
- **Confirm anything hard to reverse or outward-facing** (publishing a package,
  pushing to a game repo, a takedown, a destructive migration) before doing it;
  approval in one context doesn't carry to the next.
