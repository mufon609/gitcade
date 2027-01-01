# GitCade

**A showcase for open-source, AI-made browser games, where every game can be
remixed and every remix credits its original.**

- **Any engine.** Phaser, Three.js, plain JavaScript, or whatever an AI wrote. If it
  builds to static files and says so in a small `game.json`, it can be published.
- **Every game is a git repo.** Fork one, make it yours, and play both versions side by
  side. The family tree and the original's authors come along by themselves.
- **Safe to play.** Games run in a locked-down frame that can reach no other host, and
  their saves are kept per game and per branch.
- **An engine for games that need proof.** `@gitcade/sdk` replays a run exactly, which
  allows ghost races and checkable scores. Using it is optional.

Scope: single-player browser games.

> **Status:** everything above works and runs locally; the site is not online yet.
> [ROADMAP.md](./ROADMAP.md) lists what comes next. Seven seed games and two npm packages
> are published.

---

## How it fits together

GitCade is one npm-workspaces monorepo (Node 22) split into three layers:

```
 packages/   the contract + the parts
   sdk/       @gitcade/sdk      — schema, entity-component runtime, storage
                                  bridge, and the `gitcade validate` CLI
   library/   @gitcade/library  — versioned, game-agnostic parts
                                  (behaviors, systems, entities, world, audio,
                                  UI, FX) + a machine-readable CATALOG.json

 games/      seven seed games (Coilmunch, Hoverdip, Brickpeck, Creepgate,
             Hoardtap, Swarmlast, Duskwisp) — built from catalog parts,
             a few custom ones and a per-game config.json, published to
             standalone GitHub repos

 platform/   the running system, three services sharing one Postgres + one
             S3/MinIO bucket:
   worker/           consumes a Postgres job queue, builds each game in an
                     ephemeral sibling Docker container, uploads the artifact
   artifact-server/  the ONLY path games reach the browser: streams artifacts
                     with a strict per-game CSP and immutable cache headers
   web/              the Next.js App Router site: publish, play, fork, remix,
                     marketplace

 examples/   paddlok — the proof that a real game is buildable as pure JSON
 templates/  game-scaffold — the compliant starting point for a new game
 infra/      deployment topology (app vs. worker vs. storage trust zones)
 setup/      one-time machine setup, the human checklist, .env.example, and
             the archived build-plan docs
```

### How a game gets here

A game is a public GitHub repo with a `game.json`. Publishing it queues a build: the worker
clones the repo and installs its packages, then builds it in a throwaway container with no
network, checks it, and stores the result. The artifact server serves it to a
`sandbox="allow-scripts"` iframe (opaque origin, strongest isolation) under a strict CSP.
Sandboxed games cannot touch browser storage, so saves travel over a **postMessage bridge**
the platform page answers, keyed by `gameSlug + branch`. Forking copies the repo on GitHub,
adds the forker to its `authors`, and links it to its parent.

There are two tiers:

| Tier | For | Checked before it goes live |
|---|---|---|
| `open` | Any engine | Valid `game.json`, builds, loads in a browser without errors |
| `ecosystem` | Games on `@gitcade/sdk` | Valid `game.json`, builds, passes the full `gitcade validate`, which also boots it |

An `ecosystem` game is data, not code: JSON scenes that reference parts by `partId@version`
and take every tunable number from `config.json`. That is what lets the site remix it by
swapping parts, show a rebalance as a one-line diff, and replay a run exactly.

> Why it is built this way, and the promises it protects: [`DESIGN.md`](./DESIGN.md).

---

## Quick start (local development)

One-time machine prep (Docker, Node 22 via nvm, local Postgres + MinIO,
Playwright Chromium, `gh` auth) is handled by
[`setup/setup-kali.sh`](./setup/setup-kali.sh). See
[`setup/CHECKLIST.md`](./setup/CHECKLIST.md) for the external accounts you must
create yourself (GitHub org + OAuth App + GitHub App, smee.io channel, npm
`@gitcade` scope). Then:

```bash
# 1. Install workspace deps
npm install

# 2. Configure — copy the template and fill the external-account blanks
cp setup/.env.example .env   # then edit .env

# 3. Build the packages and validate the proof game
npm run build
npm run validate:paddlok        # gitcade validate examples/paddlok
npm test                     # runs every workspace's test suite

# 4. Bring up the platform (each in its own terminal, all from platform/*)
cd platform/web            && npm run prisma:push && npm run dev   # :3000
cd platform/artifact-server && npm start                          # :3001
cd platform/worker          && npm run build:image && npm start    # queue consumer
```

Then open <http://localhost:3000>, sign in with GitHub, and use
`npm run seed` (in `platform/web`) to register the seven seed games through the
real publish flow.

**Ports:** 3000 = web app, 3001 = artifact server, 5432 = Postgres,
9000/9001 = MinIO. All dev services bind to loopback.

---

## Configuration

All configuration is environment variables, documented key-by-key in
[`setup/.env.example`](./setup/.env.example). The groups:

| Group | Keys |
|---|---|
| GitHub | `GITHUB_ORG`, `GITHUB_OAUTH_ID`, `GITHUB_OAUTH_SECRET`, `GITHUB_WEBHOOK_SECRET`, `WEBHOOK_PROXY_URL` |
| Database & storage | `DATABASE_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` |
| Artifact serving | `ARTIFACT_SERVER_PORT`, `ARTIFACT_BASE_URL` |
| Build worker | `BUILDER_IMAGE`, `QUEUE_POLL_INTERVAL_MS` |
| Platform auth | `NEXTAUTH_URL`, `NEXTAUTH_SECRET` |

`.env`, `*.pem`, and `setup/secrets/` are gitignored — never commit credentials.
`S3_FORCE_PATH_STYLE` is `true` for MinIO and `false` for real S3/R2; the S3
client honors it so the same code works against both.

---

## Documentation map

| Doc | What it owns |
|---|---|
| **[ROADMAP.md](./ROADMAP.md)** | What comes next, and in what order. |
| **[DESIGN.md](./DESIGN.md)** | Why the product and the engine are built this way, and the promises that must stay true. |
| **[CLAUDE.md](./CLAUDE.md)** | The operating contract for working on this codebase — machine rules, frozen contracts, how to run and verify. |
| **[infra/README.md](./infra/README.md)** | Deployment topology: the app / worker / storage trust zones and the boundaries between them. |
| **[platform/README.md](./platform/README.md)** | The three platform services and how they share the queue, database, and bucket. |
| **[platform/SECURITY.md](./platform/SECURITY.md)** · **[platform/PERFORMANCE.md](./platform/PERFORMANCE.md)** | The hardening and performance audits. |
| **[packages/sdk/README.md](./packages/sdk/README.md)** · **[packages/library/README.md](./packages/library/README.md)** | Package-level API and authoring docs. |
| **[games/PUBLISHED.md](./games/PUBLISHED.md)** | The published seed-game repos. |
| **[setup/archive/](./setup/archive/)** | Historical: `MASTER-PLAN.md` (the original build plan + locked decisions), `DECISIONS.md`, `ENVIRONMENT.md`, `BLOCKED.md`. |

---

## License

Code MIT, assets CC-BY-4.0. Each published game states its own in its `game.json`.
