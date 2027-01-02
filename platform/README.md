# platform/

The GitCade platform services.

| Service | Path | Role |
|---|---|---|
| Build worker | `platform/worker/` | Long-running Node service; consumes the Postgres job queue, builds `(repo, branch, commit)` into validated artifacts in sibling containers, uploads to S3/MinIO. |
| Artifact server | `platform/artifact-server/` | Streams `/artifacts/{game}/{branch}/{path}` from the bucket with correct content-types, the strict game CSP, and immutable cache headers. Port 3001. **Never** presigned URLs or raw bucket exposure. |
| Web app | `platform/web/` | Next.js (App Router) + TypeScript + Tailwind + Prisma/Postgres + GitHub OAuth. Publish, play, fork, remix, marketplace. Enqueues build jobs and reads Build rows — it **never** builds anything itself. |

Deployment topology (app vs. worker vs. storage) is documented in
[`../infra/README.md`](../infra/README.md).

> `worker/`, `artifact-server/`, and `web/` each have their own README.

## Publishing a game made with something else

The `open` tier takes any game that builds to static files: Phaser, Three.js, plain JavaScript, or
whatever an AI wrote. It needs a public repo with a `game.json` at the root. If its `package.json` has a
`build` script, that must produce `dist/`; without one, the repo's own files are the game, starting at
`index.html`:

```json
{
  "name": "Abyss Drift",
  "slug": "abyss-drift",
  "version": "1.0.0",
  "engine": "three.js",
  "entryPoint": "index.html",
  "license": { "code": "Apache-2.0", "assets": "Apache-2.0" },
  "authors": [{ "name": "You", "github": "you" }, { "name": "OpenGame", "url": "https://github.com/nexu-io/opengame" }],
  "tier": "open"
}
```

- **Thumbnail:** `media/thumbnail.png` (or `.webp`, `.jpg`), 16:9 and at least 1280×720, stands for your game
  wherever it is listed. A wrong shape or size fails the build with a message saying what to change.
- **Picture and clip:** the build plays your game for a few seconds and films it. To use your own,
  add `media/cover.png`, `media/clip.mp4` and `media/icon.png` to the repo (also `.webp`, `.jpg` and `.webm`;
  up to 2 MB, 8 MB and 500 KB).
- **Size:** fill the window you are given at your own shape. A game with a fixed pixel size looks small in
  full screen.
- **Saves:** `localStorage` works. The build adds a small script that keeps saves with the platform,
  separately for each game and branch. `indexedDB` and cookies do not.
- **Network:** a game can load its own files and run WebAssembly, and can reach no other host.
- **Addresses:** a game lives in a folder, so its files are `./game.js`, never `/game.js`.
- **License:** state one that lets people remix the game, and keep the matching `LICENSE` file in the
  repo. A missing `license` is read as MIT today, so leaving it out gives your game away.
- **Credit:** list everyone in `authors`, the original's makers included when the game is a remix of
  something from outside. A fork made here does that by itself and links back to its original.
