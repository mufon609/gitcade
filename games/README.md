# games/

The seven seed games — **Snake, Helicopter, Breakout, Tower Defense, Idle Clicker,
Survival Arena, Lumen** — that prove the standard composes.

Each game is `@gitcade/library` parts (referenced as `partId@version`) plus its own
`config.json` and JSON scene definitions, with a thin host `main.ts`. Four of the seven
also ship **custom parts** — game-specific behaviors/systems registered locally, which is
the sanctioned path when the catalog has no equivalent: helicopter (1), snake (2),
tower-defense (3), idle-clicker (4). Breakout, survival-arena and lumen have none — lumen
being a full scrolling platformer with zero custom parts is the strongest evidence the
standard composes. Which of those custom parts are really *engine gaps* rather than
game-unique mechanics is tracked in [ENGINE-ROADMAP.md](./ENGINE-ROADMAP.md).
Each pins exact `sdkVersion` + `libraryVersion` from public npm — **not** workspace
links — because each game also lives as a standalone `gitcade-games/<slug>` repo that
the build worker resolves from the public registry. All seven pin the same pair; the
authoritative values are each game's `game.json`, kept in lockstep by
`npm run release:sync` (and checked by `release:doctor`). They are deliberately not
repeated here — a version copied into prose is one that drifts.

## Tracking docs

- **[ENGINE-ROADMAP.md](./ENGINE-ROADMAP.md)** — the live engine-core bandaid log:
  concrete engine-gap workarounds that exist in shipped game source today. When a game
  patches in host JS or a custom part what the engine should provide, it's logged there
  with its source location and a fix direction.
- **[PUBLISHED.md](./PUBLISHED.md)** — the published seed-repo registry (its repo-URL table
  is parsed by `platform/web/scripts/seed.ts`).
