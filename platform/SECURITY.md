# GitCade — Security Checklist

*Hardening only — no new features, no frozen-contract changes. Every item below is
marked with the **PROBE** that verified it (real output, not assertion). Dated
2026-06-14. Re-run any probe with the services up (infra + artifact-server + web).*

**The security model in one line:** untrusted game code runs in an **opaque-origin
iframe** (`sandbox="allow-scripts"` only) served from a **separate artifact origin**
under a **strict CSP**; builds run in **network-isolated sibling containers**; the
storage bridge authenticates by **source identity + nonce** (never origin);
every state-changing endpoint is **rate-limited**. None of these may be weakened to
"make something work."

---

## 1. Iframe sandbox + Content-Security-Policy

- [x] **Games run in `sandbox="allow-scripts"` ONLY (opaque origin, no
  `allow-same-origin`).** `platform/web/src/components/PlayPane.tsx:136`. Both the
  single-game player and `/compare` use this one component.
  **PROBE (Chrome-for-Testing):** `/games/coilmunch` iframe attribute is exactly
  `sandbox="allow-scripts"`; `allow-same-origin` absent. ✓
- [x] **Artifacts are served ONLY from the artifact origin (`:3001`), never the
  platform origin (`:3000`).** `indexUrl` is built from `ARTIFACT_BASE_URL`
  (`src/lib/artifact-url.ts`).
  **PROBE (browser):** iframe `src = http://localhost:3001/artifacts/coilmunch/main/index.html`;
  all 3 artifact requests came from `:3001`, none from `:3000`. ✓
- [x] **The strict game CSP is intact and applied by the browser.**
  `platform/artifact-server/src/headers.ts#gameCsp`:
  `default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:;
  connect-src 'self' blob: data:; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none';
  form-action 'none'; frame-ancestors 'self' <PLATFORM_ORIGIN>`.
  **PROBE (curl + browser):** index.html and a JS chunk both return the full CSP;
  `connect-src 'self' blob: data:` (a game can read public files from the
  read-only artifact server, such as its own models, and reach no other host) and `frame-ancestors` (embedder
  restricted) present. ✓
- [x] **One player for every front end.** `platform/web/src/player/game-player.ts` creates the game frame
  (`allow-scripts` only), runs the saves bridge and counts plays. Front ends place `<game-player>` and never
  write a game `<iframe>` themselves. Games may be embedded by the platform and by `FRONTEND_ORIGIN`, which is
  also the only other address sign-in may return to.
- [x] **Pictures and clips are data.** The worker describes them in `_media/media.json`; the platform accepts bare
  file names only, so a game cannot point a card at another address. Author-supplied files must be regular
  files of an image or video type under a size limit; SVG is not accepted.
- [x] **Saves handed over at load.** The page sets the game iframe's `name` to that game+branch's own
  saves (`bridge.ts#frameSavesName`), so a game written against `localStorage` can read them
  synchronously. It never includes another game's saves or the platform's own keys.
- [x] **The ACAO `"*"` patch exposes nothing beyond static artifact
  reads.** `Access-Control-Allow-Origin: *` is set ONLY in
  `headers.ts#artifactHeaders`, which is applied ONLY to `GET /artifacts/...` static
  bundle responses. Artifacts are public, credential-free static files; the artifact
  server has no cookies/auth, no write routes, and `connect-src 'self'` in each game's
  own CSP blocks any callback. ACAO governs read access to already-public files — it
  grants no new capability.
  **PROBE:** only `GET`/`HEAD` are accepted (`405` otherwise, `server.ts:23`); the
  only non-artifact routes are `/healthz` and `/favicon.ico` (204); path traversal is
  rejected (see §6). ✓
- [x] **Defense-in-depth headers:** `X-Content-Type-Options: nosniff`,
  `Cross-Origin-Resource-Policy: cross-origin`, correct per-type `Content-Type`,
  `immutable` cache on hashed assets / `no-cache` on HTML.
  **PROBE (curl):** all present on index.html + JS asset. ✓

## 2. Build pipeline sandbox

- [x] **Stage 2 (validate + build) runs `--network none`.** `platform/worker/src/build.ts:178`.
  **PROBE (docker, builder image + Stage-2 flags):** a network call
  (`fetch registry.npmjs.org`) **FAILS** under `--network none` (exit 1,
  `NETWORK-BLOCKED`), and **succeeds** under Stage-1's networked config (exit 0,
  status 200) — proving isolation is real and specific to Stage 2. ✓
- [x] **Stage 1 (clone + install) is the only networked stage**, on the default/
  configured bridge. `build.ts:120-125`, `builder/stage1.sh`. ✓
- [x] **CPU / memory / time limits come from env and are enforced.**
  `build.ts:baseRunArgs` passes `--cpus $BUILD_CPU_LIMIT --memory $BUILD_MEMORY_LIMIT`;
  `dockerStream` kills the container at `BUILD_TIMEOUT_MS` (`docker.ts:28-37`).
  Defaults 2 CPU / 2g / 600s (`worker/src/env.ts:51-53`).
  **PROBE:** probe containers ran with `--cpus 2 --memory 2g`; timeout path is the
  `docker kill <name>` in `docker.ts`. ✓
- [x] **The named-volume workspace is destroyed post-build.** `build.ts#finalize`
  calls `removeVolume(volume)` and asserts no labeled containers leak
  (`listBuildContainers`). Containers are `--rm`. ✓
- [x] **The mounted Docker socket is NOT reachable from inside build containers.**
  Only the worker mounts `/var/run/docker.sock`; `baseRunArgs` mounts only the
  workspace volume — never the socket — into stage containers.
  **PROBE (docker):** inside a builder container `/var/run/docker.sock` is absent and
  no `docker` CLI is present. ✓

## 3. Rate limiting (per-user / per-IP)

- [x] **Every state-changing endpoint is rate-limited.** Central limiter
  `platform/web/src/lib/ratelimit.ts` (Postgres-backed fixed-window counter on the
  additive `RateLimit` table; atomic `INSERT ... ON CONFLICT DO UPDATE`). Identity is
  `user:<id>` (authenticated) **and** `ip:<addr>` (always) — neither axis can be
  evaded by rotating the other. Returns `429` + `Retry-After` + `X-RateLimit-*`.
  The check runs **before** the auth/401 check so anonymous floods are throttled too.
  Instrumented routes (7): publish, fork, remix-commit, remix-start, part-upload,
  branch-build, play-heartbeat.
  **PROBE (live HTTP):** `POST /api/games/coilmunch/fork` ×13 → req 1–10 = `401`
  (limit allowed, auth gates), req 11–13 = **`429`** with `Retry-After: 58`,
  `X-RateLimit-Limit: 10`, `X-RateLimit-Remaining: 0`. A `publish` request stayed `401`
  (separate counter) — buckets are independent. ✓
- [x] **The counter is durable (survives restart / multi-instance), not in-memory.**
  **PROBE (psql):** `RateLimit` rows present — `fork ip:::1 count=14`,
  `publish ip:::1 count=1`. ✓
- [x] **Webhook / OAuth-callback endpoints are deliberately NOT rate-limited** — the
  app-level GitHub webhook is HMAC-verified (`verifyGithubSignature`, fails closed)
  and throttling GitHub's delivery would drop legitimate push events; the NextAuth
  callbacks are GitHub-driven redirects. Documented, not an omission.

## 4. Storage bridge (cross-game isolation)

- [x] **The parent validates by `event.source === iframe.contentWindow` + the nonce —
  NEVER the origin string.** `platform/web/src/lib/bridge.ts:95` (identity check),
  `:97-117` (handshake mints sessionId + parentNonce; every later request must match).
  Opaque iframes report `origin === "null"`; replies post with `targetOrigin "*"`.
- [x] **One game cannot read another game's saves (namespacing holds).** Keys are
  prefixed `gc\0{gameSlug}\0{branch}\0` (NUL separator, `bridge.ts:58-64`); `keys`/
  `clear` filter by that prefix.
  **PROBE (unit, `tests/unit/bridge.test.ts`, 5/5 green):** "isolates saves across
  branches and games (no cross-talk)", "persists under a gameSlug+branch namespace",
  "drops messages whose source identity is not the expected iframe window",
  "remove/clear scoped to the game". ✓
- [x] **The frozen SDK protocol is unchanged** (`packages/sdk/src/storage/protocol.ts`,
  `v:1`) — the bridge re-audit touched no contract.

## 5. Marketplace part ownership (user-published code)

Part upload is the platform's only surface that stores user CODE and later ships it into
someone else's repo — `remix` vendors a swapped part's `sourceCode` verbatim into the
remixer's fork, committed under their GitHub token and built into their published game.
So who may write a part row is a security boundary, not bookkeeping.

- [x] **A part id belongs to whoever published it first.** The row is keyed
  `{partId, version, source}` with `version`/`source` fixed, so `partId` ALONE identifies
  it — an owner-blind write would let any signed-in user replace another user's
  `sourceCode` while the row kept crediting the victim.
  `platform/web/src/lib/partupload.ts` → `checkIdClaim` (rejects before the sandbox runs,
  so a rejected upload costs no container) plus an owner-scoped `updateMany` + `create`
  instead of `upsert`, so the rule is settled by the unique constraint rather than a
  check-then-write. Route returns **409**.
- [x] **Frozen catalog ids cannot be claimed by a user part.** A user row sharing a
  `@gitcade/library` id shadowed it in the remix engine while the marketplace page still
  rendered the real part. Blocked on write (`checkIdClaim`) and on read: `getRemixCatalog`
  (`remix.ts`) orders catalog rows ahead of user rows, takes each id once, and within one
  (source, id) prefers the NEWEST version, so precedence is deterministic instead of heap
  order — this also covers rows predating the write rule.
  The write check resolves ids against **`CATALOG.json` itself**, not the DB Part mirror:
  the mirror lazily self-heals and can lag the catalog (it once ran 18 parts short), and an
  id resolved against a stale mirror was claimable — attacker code rendering under a
  trusted catalog name. The mirror's self-heal (`ensureCatalogIngested`) now also re-ingests
  whenever its count-at-version differs from the catalog, not only when it is empty.
  **PROBE (unit, `tests/unit/partupload.test.ts`, `tests/unit/ownership.test.ts`,
  `tests/unit/catalog-ingest.test.ts`):** "refuses to overwrite a part another user owns —
  before spending a sandbox run", "refuses to claim a frozen @gitcade/library catalog id",
  "refuses a catalog id even when the DB MIRROR has no row for it", "lets the owner
  republish their own part", "loses the create race as a conflict, not an overwrite",
  "resolves a colliding id to the catalog row regardless of row order", "two catalog rows
  for one id resolve to the NEWEST version", "re-ingests a SHORT mirror". Each guard was
  mutation-tested: reverting it fails its probe. ✓
- [x] **A fork cannot seize an existing game row.** `--` is a legal slug character, so the
  derived fork slug can collide with a game somebody already published; the write
  reassigns `ownerId`/`repoUrl`/`manifest`, handing over the row and its
  `{slug}/{branch}` artifact prefix. `fork.ts` now enforces the same ownership guard
  `publish.ts` always had. Route returns **409**.
  **PROBE (unit, `tests/unit/ownership.test.ts`):** "refuses to take over a colliding game
  another user owns", "still re-forks in place when the colliding row is the caller's own". ✓
- [x] **Publishing requires PUSH rights on the repo — visibility is not ownership.**
  `publishGame` verified the repo was public and the slug unclaimed, but never that the
  caller had any relationship to the repo: any signed-in user could publish any public
  repo, become the Game row's owner, lock the real author out via the slug guard, make the
  platform build arbitrary branches of the victim's repo on demand, and later re-point the
  slug — and its artifact prefix — at a repo they control. The gate is GitHub's own
  `permissions` for the caller's token (`push`/`maintain`/`admin`); no token or no push
  refuses at a `repo-ownership` stage. Route returns **403** (and `slug-conflict` now
  returns **409**, matching `/api/fork`).
  **PROBE (unit, `tests/unit/publish.test.ts`):** "refuses a repo the caller cannot PUSH —
  visibility is not ownership" (mutation-tested: disabling the gate fails it). ✓
- [ ] **User part source still executes in the build container and the player's browser.**
  The sandbox proves a part's own test passes — NOT that the code is benign. Isolation is
  what contains it (§1, §2); provenance and takedown are the answer to malicious content.

## 6. Dependency audit

- [x] **`npm audit` run across web / worker / artifact-server; SDK + library noted.**
- [x] **worker + artifact-server: 0 production vulnerabilities** (`npm audit --omit=dev`).
  Their reported criticals/highs (`vitest` UI RCE, `esbuild` dev-server, `tsup`) are
  **dev/test tooling only** — never shipped. The `vitest --ui` server is never run.
- [x] **Every non-breaking fix is APPLIED.** `npm audit fix` (no `--force`) is run and
  committed as a lockfile-only change — no declared range moves, so nothing to review
  beyond the lock. It currently carries `next-auth 4.24.14→4.24.15` (the CRITICAL
  Auth.js advisory: OAuth `state`/`nonce`/PKCE check cookies not bound to the provider
  that created them), plus `postcss`, `fast-uri`, `nanoid`, `uuid`. Re-run it whenever
  the audit reports one — advisories land continuously, so "no fix exists" is a claim
  with a short shelf life and must be re-checked, never inherited from this file.
- [x] **web: 2 production vulns remain (`next` HIGH + its nested `postcss` HIGH), both
  SemVer-MAJOR-only.** Logged, not forced: the single remediation is `next` 14→16, a
  framework major that would risk the App Router app, so it belongs in a dedicated
  upgrade rather than a hardening pass. Triage:
  - `next@14.2.33` (HIGH): a batch of RSC/cache-poisoning/DoS/SSRF advisories. The app
    uses **no `next/image` and no i18n** (grep-confirmed), which removes the Image-
    Optimizer / disk-cache / i18n-middleware advisories. The remainder are largely
    mitigated behind a CDN/proxy.
  - nested `postcss` (HIGH): reachable only through `next`'s own bundled copy; a
    build-time CSS-stringify XSS / sourceMappingURL file read over CSS we author, not
    user input. Resolves with the same `next` major.
  **PROBE:** `npm audit --omit=dev` per service (worker + artifact-server: 0; web: 2 high);
  `npm audit fix --dry-run` re-confirms nothing further applies without `--force`. ✓
- [x] **The remaining CRITICAL is `vitest` (dev/test only, never shipped)** — it does not
  appear under `--omit=dev` for any service, and the `vitest --ui` server is never run.
- [x] **SDK / library (`@gitcade/sdk`, `@gitcade/library`): runtime dep is only `zod`;
  no audit findings of note.** (Frozen packages — not modified.)

## 7. Secrets hygiene

- [x] **No `.env` / `.pem` / `.key` / secret / `.npmrc` / `.git` in any served
  artifact.**
  **PROBE (mc over the full bucket):** "No .env/.pem/.key/secret/.npmrc/.git files in
  any served artifact." ✓
- [x] **No secret files tracked in game repos / templates, and no `.pem`/`.env`/
  private-key tracked anywhere in the monorepo.**
  **PROBE (`git ls-files`):** both scans clean. ✓
- [x] **Path traversal on the artifact server is blocked.** `server.ts` rejects any
  `..` segment (`:51`) and the URL parser normalizes the rest.
  **PROBE (curl):** `%2e%2e` encoded traversal → `400`; literal `..` → `404` (never
  serves outside `{game}/{branch}/`). ✓

---

## How to re-run the probes

```
# infra (always up): Postgres :5432, MinIO :9000  (docker compose in setup/)
# 1. artifact server
cd platform/artifact-server && npx tsx src/server.ts            # :3001
# 2. web (build first so routes include the limiter)
cd platform/web && npm run build && npm run start               # :3000
# 3. build-sandbox isolation (needs gitcade-builder:local)
docker run --rm --network none gitcade-builder:local sh -c 'node -e "fetch(\"https://registry.npmjs.org/\").then(()=>process.exit(0)).catch(()=>process.exit(1))"'   # exit 1 = isolated
# 4. rate limit
for i in $(seq 1 13); do curl -s -o /dev/null -w "%{http_code}\n" -X POST -d '{}' localhost:3000/api/games/coilmunch/fork; done   # 401x10 then 429
# 5. CSP/sandbox in a real browser
node /tmp/csp-sandbox-probe.mjs snake     # (probe script; see setup/archive/DECISIONS.md)
# 6. dependency audit
(cd platform/web && npm audit --omit=dev)
# 7. unit tests (bridge isolation, rate-limit helpers, part/fork ownership)
cd platform/web && npm test
```
