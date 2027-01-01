/**
 * Copy the procedurally-generated art that ships inside the pinned
 * @gitcade/library into this game's public/assets, so library entities resolve
 * their sprite `src` (e.g. "assets/sprites/coin.png") when served.
 *
 * The assets are the library's, not this repo's — they are gitignored here and
 * recreated from node_modules at dev/build/test time. The GitCade build worker
 * runs this on `prebuild` from a clean clone after installing the pinned library.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
// Resolved the way Node does, so it is found in this repo's own node_modules and, inside the
// monorepo, in the root one npm hoists it to.
const src = resolve(dirname(createRequire(import.meta.url).resolve("@gitcade/library/package.json")), "assets");
const dest = resolve(root, "public/assets");

if (!existsSync(src)) {
  console.error(`[sync-assets] @gitcade/library assets not found at ${src} — run npm install first.`);
  process.exit(1); // building on would ship a game with its art missing
}

rmSync(dest, { recursive: true, force: true });
mkdirSync(dirname(dest), { recursive: true });
cpSync(src, dest, { recursive: true });
console.log(`[sync-assets] copied library assets -> ${dest}`);
