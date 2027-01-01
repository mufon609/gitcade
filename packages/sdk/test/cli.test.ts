import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { run } from "../src/validate/cli.js";

/**
 * The CLI itself — previously untested, and it carries real decisions, not just printing: `migrate`
 * PLANS unless told `--write`, a missing `<dir>` is a usage error rather than a crash, and an
 * unknown command exits non-zero. The plan/apply split is the safety property worth pinning: this
 * tool rewrites someone's committed game, so "ran it and it did nothing to my files" must be the
 * default outcome.
 */
let tmp: string;
let out: string[];
let err: string[];
let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-cli-"));
  out = [];
  err = [];
  logSpy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  errSpy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  process.exitCode = undefined;
});
afterEach(() => {
  logSpy.mockRestore();
  errSpy.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exitCode = undefined;
});

const stdout = (): string => out.join("\n");

/** A game with one stale `score` pin, plus a symlink to the repo's node_modules for the catalog. */
function staleGame(): void {
  fs.mkdirSync(path.join(tmp, "src", "scenes"), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, "game.json"),
    JSON.stringify({ slug: "t", name: "T", sdkVersion: "1.14.0", libraryVersion: "1.13.0" }, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(tmp, "src", "scenes", "play.json"),
    '{\n  "id": "play",\n  "systems": [\n    { "type": "score", "part": "score@1.0.0", "params": { "scoreKey": "s", "persist": false } }\n  ]\n}\n',
  );
  fs.symlinkSync(path.resolve(__dirname, "..", "..", "..", "node_modules"), path.join(tmp, "node_modules"));
}

/** The real catalog has to be resolvable for these to mean anything. */
const catalogPresent = fs.existsSync(
  path.resolve(__dirname, "..", "..", "..", "node_modules", "@gitcade", "library", "CATALOG.json"),
);

describe("gitcade CLI", () => {
  it("prints usage for --help, and lists both commands", async () => {
    await run(["--help"]);
    expect(stdout()).toMatch(/gitcade validate <dir>/);
    expect(stdout()).toMatch(/gitcade migrate <dir>/);
    expect(process.exitCode).toBeUndefined();
  });

  it("prints the version for --version", async () => {
    await run(["--version"]);
    expect(stdout()).toMatch(/^\d+\.\d+\.\d+$/m);
  });

  it("exits 2 on an unknown command", async () => {
    await run(["frobnicate"]);
    expect(err.join("\n")).toMatch(/unknown command "frobnicate"/);
    expect(process.exitCode).toBe(2);
  });

  it("exits 2 when migrate gets no directory", async () => {
    await run(["migrate"]);
    expect(err.join("\n")).toMatch(/requires a <dir>/);
    expect(process.exitCode).toBe(2);
  });

  it("exits 2 when validate gets no directory", async () => {
    await run(["validate"]);
    expect(err.join("\n")).toMatch(/requires a <dir>/);
    expect(process.exitCode).toBe(2);
  });

  it.skipIf(!catalogPresent)("migrate PLANS by default and writes nothing", async () => {
    staleGame();
    const before = fs.readFileSync(path.join(tmp, "src", "scenes", "play.json"), "utf8");
    await run(["migrate", tmp]);
    expect(stdout()).toMatch(/score 1\.0\.0 → 2\.0\.0/);
    expect(stdout()).toMatch(/This was a PLAN — nothing was written/);
    // The safety property: the default invocation is inert.
    expect(fs.readFileSync(path.join(tmp, "src", "scenes", "play.json"), "utf8")).toBe(before);
    expect(fs.readFileSync(path.join(tmp, "game.json"), "utf8")).toMatch(/"libraryVersion": "1\.13\.0"/);
  });

  it.skipIf(!catalogPresent)("migrate --write applies the plan and says what it wrote", async () => {
    staleGame();
    await run(["migrate", tmp, "--write"]);
    expect(stdout()).toMatch(/wrote src\/scenes\/play\.json/);
    expect(stdout()).not.toMatch(/This was a PLAN/);
    const after = fs.readFileSync(path.join(tmp, "src", "scenes", "play.json"), "utf8");
    expect(after).toMatch(/"score@2\.0\.0"/);
    expect(after).not.toMatch(/persist/); // false was the new default → redundant
    const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../library/package.json"), "utf8"));
    expect(JSON.parse(fs.readFileSync(path.join(tmp, "game.json"), "utf8")).libraryVersion).toBe(version);
  });

  it.skipIf(!catalogPresent)("migrate reports a nothing-to-do game as clean", async () => {
    staleGame();
    await run(["migrate", tmp, "--write"]);
    out = [];
    await run(["migrate", tmp]); // second pass: already current
    expect(stdout()).toMatch(/nothing to migrate/);
  });

  it("migrate exits 1 when it cannot plan at all", async () => {
    fs.mkdirSync(path.join(tmp, "src", "scenes"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "game.json"), "{}");
    await run(["migrate", tmp]); // no catalog resolvable from a bare temp dir
    expect(stdout()).toMatch(/cannot plan a migration/);
    expect(process.exitCode).toBe(1);
  });
});
