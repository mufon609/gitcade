// Games with no build script: which of a repo's files become the game.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectPlainGame } from "../builder/plain-game.mjs";

let workspace: string;
let repo: string;
const write = (file: string, text = file) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const dist = () => (fs.readdirSync(path.join(repo, "dist"), { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(repo, "dist", f)).isFile()).sort();

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "plain-game-"));
  repo = path.join(workspace, "repo");
  fs.mkdirSync(repo);
});
afterEach(() => fs.rmSync(workspace, { recursive: true }));

describe("a game with no build script", () => {
  it("is its own files, including any it keeps in dist/, without hidden files, packages or links", () => {
    for (const f of ["index.html", "art/hero.png", "dist/engine.js", ".git/config", ".env", "art/.cache", "node_modules/x/index.js"]) write(f);
    fs.writeFileSync(path.join(workspace, "secret"), "outside the repo");
    fs.symlinkSync(path.join(workspace, "secret"), path.join(repo, "art", "link.txt"));
    fs.symlinkSync(workspace, path.join(repo, "up"));
    collectPlainGame(repo);
    expect(dist()).toEqual(["art/hero.png", "dist/engine.js", "index.html"]);
    expect(fs.readdirSync(workspace).sort()).toEqual(["repo", "secret"]);
  });

  it("can be a finished dist/ folder, and has to have a page somewhere", () => {
    write("README.md");
    expect(() => collectPlainGame(repo)).toThrow(/index\.html/);
    write("dist/index.html");
    collectPlainGame(repo);
    expect(dist()).toEqual(["index.html"]);
  });
});
