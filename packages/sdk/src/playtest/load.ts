import * as fs from "node:fs";
import * as path from "node:path";
import * as nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Registry } from "../runtime/registry.js";
import type { Engine, PlaytestSource } from "./run.js";
import type { PlaytestSpec } from "./types.js";

/**
 * Load a game directory for playtesting: its JSON, its installed engine, its custom TypeScript, and
 * its `playtest.ts` if there is one. Node-only.
 *
 * Game source is written for a bundler (extensionless or `.js` imports of `.ts` files, JSON imports,
 * type imports without `type`), none of which Node runs as-is. A module hook bridges that: it finds
 * the real file and compiles it with the game's own esbuild — the compiler Vite ships the game with —
 * falling back to Node's TypeScript support. Nothing is written to disk.
 */
export interface LoadedGame {
  source: PlaytestSource;
  spec: PlaytestSpec;
  /** Path of the playtest file, or null when the game has none. */
  specFile: string | null;
}

const TS_FILE = /\.[cm]?tsx?$/;
const FROM_GAME = "gitcade-game:";

type ResolveResult = { url: string; format?: string | null; shortCircuit?: boolean };
type ResolveContext = { parentURL?: string; conditions?: string[] };
type LoadResult = { format: string; source?: string | ArrayBuffer | Uint8Array; shortCircuit?: boolean };
type Hooks = {
  resolve(spec: string, ctx: ResolveContext, next: (s: string, c?: ResolveContext) => ResolveResult): ResolveResult;
  load(url: string, ctx: unknown, next: (u: string, c?: unknown) => LoadResult): LoadResult;
};
/** The Node APIs used here that `@types/node@22.7` does not know yet. */
type ModuleWithHooks = typeof nodeModule & {
  registerHooks?: (h: Hooks) => { deregister(): void };
  stripTypeScriptTypes?: (code: string, opts: { mode: "transform"; sourceUrl?: string }) => string;
};

/** This package's own module URL: the fallback engine for a game with nothing installed. */
function ownUrl(): string {
  return typeof __filename === "string" ? pathToFileURL(__filename).href : import.meta.url;
}

function compiler(gameDir: string): (code: string, file: string) => string {
  for (const from of [gameDir, path.dirname(fileURLToPath(ownUrl()))]) {
    try {
      const req = nodeModule.createRequire(path.join(from, "noop.js"));
      const esbuild = req("esbuild") as {
        transformSync(c: string, o: Record<string, unknown>): { code: string };
      };
      return (code, file) =>
        esbuild.transformSync(code, {
          loader: file.endsWith("x") ? "tsx" : "ts",
          format: "esm",
          target: "es2022",
          sourcefile: file,
          sourcemap: "inline",
        }).code;
    } catch {
      /* not installed there */
    }
  }
  const strip = (nodeModule as ModuleWithHooks).stripTypeScriptTypes;
  if (strip) return (code, file) => strip(code, { mode: "transform", sourceUrl: file });
  throw new Error("playtest: cannot compile TypeScript — install esbuild in the game, or use Node 22.15 or newer");
}

/** The file an import written for a bundler means, or null when Node's own answer should stand. */
function bundlerPath(target: string): string | null {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (stat?.isFile()) return null;
  const base = target.replace(/\.[cm]?jsx?$/, "");
  const tries = [`${base}.ts`, `${base}.tsx`, `${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.json`];
  if (stat?.isDirectory()) tries.push(path.join(target, "index.ts"), path.join(target, "index.js"));
  return tries.find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile()) ?? null;
}

/** Run `fn` with bundler-style imports working for files under `gameDir`. */
async function withGameImports<T>(gameDir: string, fn: () => Promise<T>): Promise<T> {
  const register = (nodeModule as ModuleWithHooks).registerHooks;
  if (!register) throw new Error(`playtest needs Node 22.15 or newer (this is ${process.version})`);
  const gameUrl = pathToFileURL(path.join(gameDir, "noop.js")).href;
  let compile: ((code: string, file: string) => string) | undefined;
  const ours = (file: string): boolean =>
    file.startsWith(gameDir + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`);

  const hooks = register({
    resolve(spec, ctx, next) {
      const asked = spec.startsWith(FROM_GAME);
      const name = asked ? spec.slice(FROM_GAME.length) : spec;
      const context = asked ? { ...ctx, parentURL: gameUrl } : ctx;
      if (/^\.{0,2}\//.test(name) && context.parentURL?.startsWith("file:")) {
        const found = bundlerPath(fileURLToPath(new URL(name, context.parentURL)));
        if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
      }
      try {
        return next(name, context);
      } catch (err) {
        // A game with no node_modules still gets an engine: this one.
        if (/^@gitcade\/sdk(\/|$)/.test(name)) return next(name, { ...context, parentURL: ownUrl() });
        throw err;
      }
    },
    load(url, ctx, next) {
      if (url.startsWith("file:")) {
        const file = fileURLToPath(url);
        if (ours(file) && TS_FILE.test(file)) {
          compile ??= compiler(gameDir);
          return { format: "module", source: compile(fs.readFileSync(file, "utf8"), file), shortCircuit: true };
        }
        if (ours(file) && file.endsWith(".json")) {
          return { format: "module", source: `export default ${fs.readFileSync(file, "utf8")};`, shortCircuit: true };
        }
      }
      return next(url, ctx);
    },
  });
  try {
    return await fn();
  } finally {
    hooks.deregister();
  }
}

function readJson(dir: string, rel: string): unknown {
  const file = path.join(dir, rel);
  if (!fs.existsSync(file)) throw new Error(`playtest: ${rel} not found in ${dir}`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`playtest: ${rel} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Behavior/system types the scenes use (spawn prototypes included) that the registry cannot supply. */
function unregisteredTypes(scenes: unknown, registry: Registry): string[] {
  const missing = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if ((key === "behaviors" || key === "systems") && Array.isArray(value)) {
        for (const inst of value) {
          const type = (inst as { type?: unknown } | null)?.type;
          if (typeof type !== "string") continue;
          const known = key === "behaviors" ? registry.hasBehavior(type) : registry.hasSystem(type);
          if (!known) missing.add(`${key.slice(0, -1)} "${type}"`);
        }
      }
      walk(value);
    }
  };
  walk(scenes);
  return [...missing];
}

const firstExisting = (dir: string, names: string[]): string | null =>
  names.map((n) => path.join(dir, n)).find((f) => fs.existsSync(f)) ?? null;

export async function loadGame(dir: string): Promise<LoadedGame> {
  const gameDir = fs.realpathSync(path.resolve(dir));
  const manifest = readJson(gameDir, "game.json");
  const config = readJson(gameDir, "config.json");
  const sceneDir = path.join(gameDir, "src", "scenes");
  const sceneFiles = fs.existsSync(sceneDir) ? fs.readdirSync(sceneDir).filter((f) => f.endsWith(".json")).sort() : [];
  if (sceneFiles.length === 0) throw new Error("playtest: no scene files found in src/scenes/*.json");
  const scenes = sceneFiles.map((f) => readJson(gameDir, path.join("src", "scenes", f)));
  const specFile = firstExisting(gameDir, ["playtest.ts", "playtest.js", "playtest.mjs"]);
  const customFile = firstExisting(path.join(gameDir, "src", "custom-behaviors"), ["index.ts", "index.js"]);

  return withGameImports(gameDir, async () => {
    // Specifiers are held in variables so the bundler leaves them for Node (and the hook) to resolve.
    const from = async <T>(name: string): Promise<T> => (await import(/* @vite-ignore */ FROM_GAME + name)) as T;
    const file = async <T>(f: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(f).href)) as T;

    const engine = await from<Engine & { createDefaultRegistry: () => Registry }>("@gitcade/sdk");
    let base = engine.createDefaultRegistry;
    let libraryProblem = "";
    if ((manifest as { libraryVersion?: string }).libraryVersion) {
      try {
        base = (await from<{ createLibraryRegistry: () => Registry }>("@gitcade/library")).createLibraryRegistry;
      } catch (err) {
        // Not fatal by itself: plenty of games pin the library and use only built-ins.
        libraryProblem = `. @gitcade/library could not be loaded from ${gameDir}, run npm install there (${err instanceof Error ? err.message : String(err)})`;
      }
    }
    let registerCustom: ((r: Registry) => void) | undefined;
    if (customFile) {
      const mod = await file<{ registerCustomBehaviors?: (r: Registry) => void }>(customFile);
      registerCustom = mod.registerCustomBehaviors;
      if (typeof registerCustom !== "function") {
        throw new Error(`playtest: ${path.relative(gameDir, customFile)} must export registerCustomBehaviors(registry)`);
      }
    }
    const makeRegistry = (): Registry => {
      const r = base();
      registerCustom?.(r);
      return r;
    };
    const missing = unregisteredTypes(scenes, makeRegistry());
    if (missing.length > 0) throw new Error(`playtest: no code is registered for ${missing.join(", ")}${libraryProblem}`);
    const spec = specFile ? ((await file<{ default?: PlaytestSpec }>(specFile)).default ?? {}) : {};
    return {
      source: {
        engine,
        manifest,
        config,
        scenes,
        makeRegistry,
      },
      spec,
      specFile,
    };
  });
}
