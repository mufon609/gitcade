# What the backend offers the front end

The whole interface. If it is not here, it does not exist: ask for it. Types are in [api.d.ts](./api.d.ts) and
[player.d.ts](./player.d.ts), and may be imported as types. Claude owns this folder.

## Setup

The backend runs at `BACKEND_URL` (in development `http://localhost:3010`). The front end runs at
`http://localhost:3100` and must pass `/api/*` and `/player.js` through to it, so that the browser sees one
site. Sign-in and saves depend on that. Use relative addresses in the code.

Every response is JSON with `ok`. When `ok` is `false`, `error` is a sentence written for the visitor.
`POST /api/publish` is the one exception: it returns a list, `errors`.

## Reading

| Route | Returns | Notes |
|---|---|---|
| `GET /api/games` | `GameList` | Playable games. Query: `sort` = `new` (default), `played`, `remixed`; `kind` = `all` (default), `originals`, `remixes`; `q` searches names and descriptions; `tag`; `limit` 1 to 60, default 24; `offset` |
| `GET /api/tags` | `TagList` | Commonest first |
| `GET /api/games/:slug` | `{ game: GameDetail }` | 404 when there is none. Includes games still building or failed |
| `GET /api/games/:slug/family` | `{ family: Family }` | Asks GitHub what changed, so it can take seconds. Load it on its own, after the page |
| `GET /api/compare` | `Comparison` | Query: `a`, `aBranch`, `b`, `bBranch`. Without `b`, compares with the game `a` was remixed from; 404 if it is an original. In `changes`, `before` is `b` and `after` is `a` |
| `GET /api/me` | `Me` | `user` is `null` when signed out |
| `GET /api/games/:slug/build-status` | `BuildStatus` | Poll every 3 seconds while `BUILDING`. Usually done in one to three minutes |

`media.cover` and `media.clip` come from real play, in each game's own shape: landscape, square or portrait.
The address changes with every build, so cache freely. Clips are silent MP4s made to loop. A new game has
none yet, and a very heavy one may have a picture but no clip.

## Playing

Load the player once, as a module: `<script type="module" src="/player.js"></script>`. Then place the element:

```html
<game-player slug="brickpeck"></game-player>
```

It starts when it enters the page and stops when it leaves, so add it only when the visitor wants to play. It
fills the box you give it, at any size or shape. It handles safety, saves, keyboard focus and play counts;
there is nothing to wire up. Methods and events are in `player.d.ts`.

- **Full screen:** call `toggleFullscreen()` from a click. It works on iPhones too. When full screen, only the
  game is visible, so put your own controls outside it.
- **Keys:** the game has the keyboard while it is focused, including Space and the arrows. Page shortcuts do
  not reach you then.
- **Switching game or branch:** change the attributes.

## Signing in

With GitHub, for publishing, forking and remixing. Playing never needs it.

To sign in: `GET /api/auth/csrf` returns `{ csrfToken }`. Submit a real form (not `fetch`) by `POST` to
`/api/auth/signin/github` with fields `csrfToken` and `callbackUrl`, the full address to return to. To sign
out, do the same to `/api/auth/signout`.

GitHub sign-in cannot be completed from a sandbox. Build it, and Claude tests it with a real account.

Routes below answer 401 when signed out, and 429 when used too fast.

## Doing

| Route | Send | On success | Can fail with |
|---|---|---|---|
| `POST /api/publish` | `{ repoUrl }` | `{ slug }`, then poll its build status | 403 not their repo, 409 name taken, 422 `errors` about the repo or its `game.json` |
| `POST /api/fork` | `{ slug }` | `{ slug }` of the new game, then poll | 403 GitHub access missing, 409, 503 GitHub is slow: try again |
| `GET /api/games/:slug/branches?repo=1` | | `{ branches }`, including ones never built | |
| `POST /api/games/:slug/branches/build` | `{ branch }` | Builds that branch | 403 not the owner |

Forking copies the game's GitHub repo into the visitor's own account. Say so before they do it.

## Not ready yet

Removing or reporting a game, creator profiles, following, comments, and the no-code remix editor.
