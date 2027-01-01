// A plain HTML game has nothing to build: its files are the game. This puts them in `dist/`, where every
// other game's build leaves its result, so the rest of the pipeline treats them alike.
//
// Usage: node plain-game.mjs <repoDir>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Left out: git's own files and other hidden ones, packages, and links, which could point anywhere. */
function belongs(repo, file) {
  const [top] = path.relative(repo, file).split(path.sep);
  return !path.basename(file).startsWith(".") && top !== "node_modules" && !fs.lstatSync(file).isSymbolicLink();
}

/** Returns what it did, or throws a message written for the game's author. */
export function collectPlainGame(repo) {
  const dist = path.join(repo, "dist");
  if (!fs.existsSync(path.join(repo, "index.html"))) {
    if (fs.existsSync(path.join(dist, "index.html"))) return "no build script, so using the dist/ folder as it is";
    throw new Error("nothing to play: add an index.html at the top of the repo, or a package.json whose build script makes dist/index.html");
  }
  // Gathered next to the repo first, because a game may keep files of its own in a folder called dist.
  const gathered = fs.mkdtempSync(path.join(path.dirname(repo), "plain-"));
  for (const name of fs.readdirSync(repo)) {
    const from = path.join(repo, name);
    if (belongs(repo, from)) fs.cpSync(from, path.join(gathered, name), { recursive: true, filter: (file) => belongs(repo, file) });
  }
  fs.rmSync(dist, { recursive: true, force: true });
  fs.renameSync(gathered, dist);
  return "no build script, so the repo's own files are the game";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    console.log(`[plain-game] ${collectPlainGame(path.resolve(process.argv[2]))}`);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}
