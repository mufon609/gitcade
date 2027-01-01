// Bundles the game player element into public/player.js, which any front end loads as a module.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({
  entryPoints: [path.join(web, "src/player/game-player.ts")],
  outfile: path.join(web, "public/player.js"),
  tsconfig: path.join(web, "tsconfig.json"),
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  logLevel: "warning",
});
