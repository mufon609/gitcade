# What the backend offers the front end

The whole interface. If it is not here, it does not exist: ask for it. Types are in [api.d.ts](./api.d.ts) and
[player.d.ts](./player.d.ts), and may be imported as types. Claude owns this folder.

## Setup

The backend runs at `BACKEND_URL`. The front end runs at
`http://localhost:3100` and must pass `/api/*` and `/player.js` through to it, so that the browser sees one
site. Sign-in and saves depend on that. Use relative addresses in the code.

Every response is JSON with `ok`, except the sign-in routes. When `ok` is `false`, `error` is a sentence
written for the visitor: show it. A 429 also carries `retryAfterSec`.

## Reading

| Route | Returns | Notes |
|---|---|---|
| `GET /api/games` | `GameList` | Playable games. Query: `sort` = `new` (default), `played`, `remixed`; `kind` = `all` (default), `originals`, `remixes`; `q` (up to 80 characters) searches names, addresses, descriptions and whole tags; `tag` is exact; `limit` 1 to 60, default 24; `offset` |
| `GET /api/tags` | `TagList` | Commonest first. Pass the same `kind` as the list beside it |
| `GET /api/games/:slug` | `{ game: GameDetail }` | 404 when there is none. Includes games still building or failed |
| `GET /api/games/:slug/branches` | `{ branches: Branch[] }` | Cheap: poll it while one is `BUILDING`. `?repo=1` adds branches never built, and asks GitHub |
| `GET /api/games/:slug/family` | `{ family: Family }` | Asks GitHub what changed, so it can take seconds. Load it on its own, after the page. `changes: null` means *unknown*, never "the same" |
| `GET /api/compare` | `Comparison` | Query: `a`, `aBranch`, `b`, `bBranch`. Without `b`, compares with the game `a` was remixed from. 404 says which game is missing, or that `a` is an original. `changes` reads from `b` to `a`, so for a remix it is what the remix changed. `null` means it cannot be told, `[]` means no balance number differs. It compares the latest code, which may be newer than the playable build |
| `GET /api/me` | `Me` | `user` is `null` when signed out |
| `GET /api/games/:slug/build-status` | `BuildStatus` | The latest build of the published branch. Poll every 3 seconds while `BUILDING`, one request at a time, and stop when the visitor leaves. Usually one to three minutes. It finishes without anyone watching, so a page opened later can pick it up. `logs` is for the owner only |

`media.thumbnail` is the picture the publisher supplied to stand for the game wherever it is listed: always
16:9 and at least 1280 wide, so a list of them lines up. `media.cover` and `media.clip` come from real play, in
each game's own shape: landscape, square or portrait. The address changes with every build, so cache freely.
Clips are silent MP4s made to loop. A new game has none yet, and a very heavy one may have a picture but no
clip. Not every game has a thumbnail yet.

## Playing

Load the player once, as a module: `<script type="module" src="/player.js"></script>`. Then place the element:

```html
<game-player slug="brickpeck"></game-player>
```

It starts when it enters the page and stops when it leaves, so add it only when the visitor wants to play. It
fills the box you give it, at any size or shape. It handles safety, saves, keyboard focus and play counts;
there is nothing to wire up. Methods and events are in `player.d.ts`.

- **Size and shape:** the box is entirely yours, up to the whole window, and games stay sharp at any size. Use
  `shape` to choose it: give a fixed-shape game the largest box of that shape that fits, and an `"any"` game as
  much as you like, widescreen included. Resize or restyle the box while a game runs and it carries on. Moving the element to
  another place in the page restarts it: that is how browsers treat frames. Make a larger view by restyling.
- **Engines:** the player fits every game to the box, even one that always draws at the same size in pixels. You
  never need to treat an engine differently.
- **Full screen:** call `toggleFullscreen()` from a click. It works on iPhones too. When full screen, only the
  game is visible, so put your own controls outside it.
- **Keys:** the game has the keyboard while it is focused, including Space and the arrows. Page shortcuts do
  not reach you then.
- **Switching game or branch:** change the attributes. Anything that changes them restarts the game, so do not
  tie them to a field someone is typing in.
- **Saves** live in this browser, per game and branch. The same version twice on one page shares them. Where the
  visitor blocks storage, games still play, nothing is kept, and `saved` never fires.

## Signing in

With GitHub, for publishing, forking and remixing. Playing never needs it.

To sign in: `GET /api/auth/csrf` returns `{ csrfToken }`. Submit a real form (not `fetch`) by `POST` to
`/api/auth/signin/github` with fields `csrfToken` and `callbackUrl`, the full address to return to. To sign
out, do the same to `/api/auth/signout`.

When sign-in fails, or the visitor changes their mind at GitHub, they come back to the same `callbackUrl` with
`signin=failed` added to it.

GitHub sign-in cannot be completed from a sandbox. Build it, and Claude tests it with a real account.

Routes below answer 401 when signed out, and 429 when used too fast.

## Doing

| Route | Send | On success | Can fail with |
|---|---|---|---|
| `POST /api/publish` | `{ repoUrl, branch? }` | `{ slug }`, then poll its build status | 403 they cannot push to it, 409 address taken, 422 something about the repo or its `game.json`: also `errors`, one per problem |
| `POST /api/fork` | `{ slug }` | `{ slug }` of the new game, then poll | 403 GitHub access missing: sign in again, 409 address taken, 422, 503 GitHub is slow: the same request again picks up where it stopped |
| `POST /api/games/:slug/branches/build` | `{ branch }` | Builds that branch: watch it in `branches` | 403 not the owner |

**Publishing** takes a GitHub address or `owner/name`; `/tree/…` at the end is ignored, so offer `branch` instead,
which defaults to the repo's own. The repo must be public, with a `game.json` at its root.

The repo needs, and a publisher should know this before they start:

- **`game.json`** at its root. For a game made with anything but our own engine:

  ```json
  {
    "name": "Climb",
    "slug": "climb",
    "description": "A one-screen platformer.",
    "version": "1.0.0",
    "engine": "phaser",
    "entryPoint": "index.html",
    "tier": "open",
    "license": { "code": "MIT", "assets": "CC-BY-4.0" },
    "authors": [{ "name": "Ann", "github": "ann" }],
    "controls": [{ "input": "Arrows", "action": "Move" }]
  }
  ```

  `slug` becomes the game's address: lowercase letters, numbers and dashes, and not taken. `authors` and
  `controls` may be left out. Any other field is refused.
- **The game itself**, in one of two ways. Plain HTML: an `index.html` at the root, with the files it uses, and
  nothing else to set up. Or, if it has to be built: a `package.json` whose `build` script puts the finished game
  in `dist/`.
- **Everything the game uses inside it.** A game here cannot load scripts, fonts, pictures or data from other
  sites, and its first screen must load without errors. Its files are `./game.js`, never `/game.js`. When a build
  fails on either, its output says which file and what to write instead.
- **`media/thumbnail.png`** (or `webp`, `jpg`): the picture that stands for the game wherever it is listed.
  16:9, at least 1280×720, under 2 MB. Not required yet, but ask for it: every game is expected to have one. A
  thumbnail of another shape or size fails the build, and the output says what to change.
- Optional: its own `media/cover.png` (or `webp`, `jpg`) and `media/clip.mp4`, used instead of what we film.

**Build stages:** `stage` is the worker's own word, so show what it means: `queued` waiting its turn;
`clone+install` fetching the code and its packages; `manifest` reading `game.json`; `validate+build` and
`build+headless` building it and checking that it loads; `upload` putting it online; `done`. A failed build
carries the stage it failed at, and any other word means the fault was ours and trying again may help.

**Updating:** after the owner pushes changes to GitHub, publish again with the same `repoUrl` and `branch`. Players
keep the last version that worked until the new one has built.

**Forking** copies the game's GitHub repo into the visitor's own account, then commits a new name and their
credit to the published branch of their copy. Say so before they do it. Forking twice returns the same copy and
changes nothing in it. Waiting for an answer can take half a minute.

## Not ready yet

Removing or reporting a game, creator profiles, following, comments, and the no-code remix editor.
