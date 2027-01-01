// The headers the artifact server applies to every game asset: correct
// content-type, the STRICT game CSP, and immutable caching. This is load-bearing
// security (Locked Decision: Artifact serving) — games run in an opaque-origin
// iframe and must never reach the network or escape the sandbox.
import path from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

export function contentTypeFor(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
}

/** Build the strict game Content-Security-Policy. `default-src 'none'` plus an
 *  explicit allow-list; `connect-src` admits only this read-only artifact server (a game
 *  loading its own models and levels) and in-memory URLs, so nothing can be sent out; the
 *  storage bridge is postMessage (not CSP-governed). `frame-ancestors` limits
 *  who can embed the game to the platform's own pages (one origin, or several with spaces). */
export function gameCsp(platformOrigin: string): string {
  return [
    "default-src 'none'",
    // Vite emits external module scripts ('self') + a small inline modulepreload
    // polyfill; 'unsafe-inline' is acceptable INSIDE an already opaque-origin,
    // network-denied sandbox (the real isolation is the sandbox + separate origin).
    // 'wasm-unsafe-eval' permits WebAssembly (engine exports, physics) and nothing else:
    // JavaScript `eval` stays blocked.
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    // blob:/data: because model loaders read embedded textures back through fetch.
    "connect-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors 'self' ${platformOrigin}`,
  ].join("; ");
}

/** A Vite content-hashed emitted name: `name-<hash≥8>.ext`. Only these are truly immutable. */
const HASHED_NAME = /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

/** Cache policy: content-HASHED assets are immutable (Locked Decision: immutable cache
 *  headers); HTML entry points must revalidate so a rebuild surfaces. Everything else —
 *  Vite copies `public/` files VERBATIM under stable names (sprites, audio, tilesets) —
 *  gets a short max-age + the relayed ETag, so a rebuild that changes such a file reaches
 *  returning players within minutes instead of being pinned for a year under the same URL. */
export function cacheControlFor(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".html") return "no-cache";
  if (HASHED_NAME.test(path.basename(file))) return "public, max-age=31536000, immutable";
  return "public, max-age=300";
}

/** All response headers for a served artifact file. */
export function artifactHeaders(file: string, platformOrigin: string): Record<string, string> {
  return {
    "Content-Type": contentTypeFor(file),
    "Content-Security-Policy": gameCsp(platformOrigin),
    "Cache-Control": cacheControlFor(file),
    // Defense in depth alongside the CSP.
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
    // Games play in sandbox="allow-scripts" iframes (opaque origin → "null").
    // ES `<script type="module">` is ALWAYS fetched in CORS mode, so a null-origin
    // document loading its own Vite entry/chunks cross-origin from this artifact
    // server is blocked without ACAO. Safe: artifacts are public, credential-free
    // static bundles, and each game's own CSP (`connect-src 'self'`) still blocks
    // exfiltration. CORP governs embedding, not module-script CORS — both are needed.
    "Access-Control-Allow-Origin": "*",
  };
}
