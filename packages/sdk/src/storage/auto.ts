import { BridgeStorage } from "./bridge.js";
import { MemoryStorage, type StorageAdapter } from "./adapters.js";

/**
 * The host-page global a parent MAY set (before the game script runs) to tell an embedded game
 * which BRANCH of itself it is, so the game can self-report `gameSlug + branch` in the storage
 * handshake. OPTIONAL and advisory: the GitCade platform's own parent bridge namespaces saves by
 * the slug+branch IT is embedding (a sandboxed game could misreport, so the parent never trusts
 * the handshake identity) and therefore doesn't set it; absent ⇒ `"main"`. This constant makes the
 * convention a real, importable contract — it previously lived only as a magic string copied into
 * every game's host bootstrap.
 */
export const BRANCH_GLOBAL = "__GITCADE_BRANCH" as const;

/**
 * Storage-adapter selection — the ONE persistence bootstrap every ecosystem game runs (the raw
 * browser key-value stores fail validation by design, and in the production sandbox they throw).
 *
 * EMBEDDED (there is a `window` with a parent that isn't itself — the platform's opaque-origin
 * iframe, or any host page implementing the parent side of the wire protocol): returns a
 * {@link BridgeStorage} that posts saves to the parent, which persists them namespaced by
 * `gameSlug + branch`. The self-reported branch is read from the optional {@link BRANCH_GLOBAL}
 * host global (absent ⇒ `"main"`).
 *
 * STANDALONE (`npm run dev`, headless tests, any non-embedded context): returns the in-memory
 * {@link MemoryStorage} dev-shim. Either way the game only ever talks to `world.storage` (or to
 * the returned adapter directly, e.g. a run-store), so no game code changes between the two.
 *
 * Pass the result as `createGame`'s `storage` option:
 *
 *   const storage = autoStorage(manifest.slug);
 *   const game = createGame(raw, { canvas, storage });
 */
export function autoStorage(gameSlug: string): StorageAdapter {
  if (typeof window !== "undefined" && window.parent && window.parent !== window) {
    try {
      const branch = (window as unknown as Record<string, string | undefined>)[BRANCH_GLOBAL] ?? "main";
      return new BridgeStorage({ parent: window.parent, host: window, gameSlug, branch });
    } catch {
      /* fall through to the dev shim */
    }
  }
  return new MemoryStorage();
}
