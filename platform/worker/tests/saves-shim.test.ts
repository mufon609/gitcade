// The localStorage stand-in added to open-tier games, run as the browser would run it: a script in a
// page whose own localStorage throws. Every message it sends is checked against the SDK's real schema.
import { describe, it, expect } from "vitest";
import vm from "node:vm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GameToParentSchema, FRAME_SAVES_PREFIX, type GameToParentMessage } from "@gitcade/sdk";
import { SAVES_SHIM, SAVES_SHIM_FILE, addSavesShim, withSavesScript } from "../src/saves-shim.js";

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A sandboxed page: run the script in it, then the game's own code. */
function page(name = "", storage?: unknown) {
  const sent: GameToParentMessage[] = [];
  const listeners: Array<(e: unknown) => void> = [];
  const parent = { postMessage: (m: unknown) => void sent.push(GameToParentSchema.parse(m)) };
  const window: Record<string, unknown> = { name, parent, addEventListener: (_: string, l: (e: unknown) => void) => listeners.push(l) };
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get: () => {
      if (storage) return storage;
      throw new Error("SecurityError");
    },
  });
  const context = vm.createContext({ window, setTimeout });
  vm.runInContext(SAVES_SHIM, context);
  return {
    sent,
    window,
    run: (code: string) => vm.runInContext(`(() => { const localStorage = window.localStorage; return ${code}; })()`, context),
    accept: () => {
      const hello = sent.find((m) => m.type === "handshake-init") as { nonce: string };
      const ack = { __gitcade: "gitcade.storage", v: 1, type: "handshake-ack", nonce: hello.nonce, sessionId: "s", parentNonce: "p" };
      for (const l of listeners) l({ source: parent, data: ack });
    },
  };
}

describe("localStorage in the sandbox", () => {
  it("has earlier saves on the first line, and sends changes once the platform answers", async () => {
    const p = page(FRAME_SAVES_PREFIX + JSON.stringify({ best: '"120"' }));
    expect(p.run('localStorage.getItem("best")')).toBe("120");

    p.run('localStorage.setItem("best", 300)'); // before the platform has answered
    expect(p.sent.map((m) => m.type)).toEqual(["handshake-init"]);
    p.accept();
    p.run('localStorage.removeItem("best")');
    expect(p.sent.slice(1)).toMatchObject([
      { type: "set", key: "best", value: '"300"', sessionId: "s", parentNonce: "p" },
      { type: "remove", key: "best" },
    ]);
    // The hand-off follows, so a game that reloads its own page finds what it just saved.
    p.run('localStorage.setItem("level", "2")');
    await tick();
    expect(p.window.name).toBe(FRAME_SAVES_PREFIX + JSON.stringify({ level: '"2"' }));
  });

  it("behaves like the real thing for the ways games use it", () => {
    const p = page();
    expect(p.run('(localStorage.coins = 5, localStorage["skin"] = "red", [localStorage.coins, localStorage.length, localStorage.key(1), localStorage.nope, localStorage.getItem("nope"), "skin" in localStorage])')).toEqual(
      ["5", 2, "skin", undefined, null, true],
    );
    expect(p.run("(delete localStorage.coins, Object.keys(localStorage))")).toEqual(["skin"]);
    expect(p.run("(localStorage.clear(), window.sessionStorage.setItem('a', 1), [localStorage.length, window.sessionStorage.a])")).toEqual([0, "1"]);
  });

  it("leaves a localStorage that already works alone", () => {
    const real = { length: 0 };
    const p = page("", real);
    expect(p.window.localStorage).toBe(real);
    expect(p.sent).toEqual([]);
  });
});

describe("adding it to a build", () => {
  it("goes ahead of the game's own scripts, whatever the page looks like", () => {
    const tag = '<script src="./x.js"></script>';
    expect(withSavesScript('<html><HEAD lang="en"><script src="game.js">', "./x.js")).toBe(`<html><HEAD lang="en">${tag}<script src="game.js">`);
    expect(withSavesScript("<!doctype html><body>", "./x.js")).toBe(`<!doctype html>${tag}<body>`);
    expect(withSavesScript("<canvas>", "./x.js")).toBe(`${tag}<canvas>`);
  });

  it("covers every page, pointing nested ones back to the root", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitcade-shim-"));
    try {
      fs.mkdirSync(path.join(dir, "levels"));
      fs.writeFileSync(path.join(dir, "index.html"), "<head></head>");
      fs.writeFileSync(path.join(dir, "levels", "one.html"), "<head></head>");
      expect(addSavesShim(dir)).toBe(2);
      expect(fs.readFileSync(path.join(dir, "index.html"), "utf8")).toContain(`src="./${SAVES_SHIM_FILE}"`);
      expect(fs.readFileSync(path.join(dir, "levels", "one.html"), "utf8")).toContain(`src="../${SAVES_SHIM_FILE}"`);
      expect(fs.existsSync(path.join(dir, SAVES_SHIM_FILE))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
