// A working `localStorage` for games that were not written for GitCade.
//
// Games play in an opaque-origin sandbox, where touching `localStorage` throws. SDK games save
// through the postMessage bridge instead; any other game would crash or quietly forget progress.
// This adds one script to an open-tier build that stands in for `localStorage`, keeps saves in
// memory for the game's synchronous reads, and sends every write over the SAME frozen bridge
// protocol. Saves from earlier visits arrive in `window.name`, set by the platform page, because a
// game reads them on its first line, before a message could come back.
//
// Where `localStorage` already works (the game opened outside the sandbox) the script does nothing.
import fs from "node:fs";
import path from "node:path";
import { BRIDGE_TAG, STORAGE_PROTOCOL_VERSION, FRAME_SAVES_PREFIX } from "@gitcade/sdk";

export const SAVES_SHIM_FILE = "gitcade-saves.js";

/** Runs in the game's page, so it is plain ES2015 with no imports. */
export const SAVES_SHIM = `// Added by GitCade: lets this game save inside the platform's sandbox.
(function () {
  try { window.localStorage.length; return; } catch (e) {}
  var PREFIX = ${JSON.stringify(FRAME_SAVES_PREFIX)};
  var nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var session = null, queue = [], seq = 0, tries = 0;

  function post(message) {
    message.__gitcade = ${JSON.stringify(BRIDGE_TAG)};
    message.v = ${STORAGE_PROTOCOL_VERSION};
    window.parent.postMessage(message, "*");
  }
  function greet() {
    if (session || tries++ > 20) return;
    post({ type: "handshake-init", nonce: nonce });
    setTimeout(greet, 500);
  }
  function flush() {
    while (session && queue.length) {
      var op = queue.shift();
      op.requestId = "ls" + ++seq;
      op.sessionId = session.sessionId;
      op.parentNonce = session.parentNonce;
      post(op);
    }
  }
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.__gitcade !== ${JSON.stringify(BRIDGE_TAG)}) return;
    if (d.type !== "handshake-ack" || d.nonce !== nonce || session) return;
    session = d;
    flush();
  });

  function makeStorage(saves, persist) {
    var renaming = false;
    function send(op) {
      if (!persist) return;
      queue.push(op);
      flush();
      // Keep the hand-off current, so a game that reloads its own page still finds its saves.
      if (renaming) return;
      renaming = true;
      setTimeout(function () {
        renaming = false;
        var out = {};
        saves.forEach(function (v, k) { out[k] = JSON.stringify(v); });
        window.name = PREFIX + JSON.stringify(out);
      });
    }
    var api = {
      getItem: function (k) { k = String(k); return saves.has(k) ? saves.get(k) : null; },
      setItem: function (k, v) {
        k = String(k); v = String(v);
        if (saves.get(k) === v) return;
        saves.set(k, v);
        send({ type: "set", key: k, value: JSON.stringify(v) });
      },
      removeItem: function (k) { k = String(k); if (saves.delete(k)) send({ type: "remove", key: k }); },
      clear: function () { if (saves.size) { saves.clear(); send({ type: "clear" }); } },
      key: function (i) { var ks = Array.from(saves.keys()); return i < ks.length ? ks[i] : null; }
    };
    // A Proxy, because games also write localStorage.best = 5 and loop over its keys.
    return new Proxy(api, {
      get: function (t, k) { return k === "length" ? saves.size : k in t ? t[k] : typeof k === "string" && saves.has(k) ? saves.get(k) : undefined; },
      set: function (t, k, v) { api.setItem(k, v); return true; },
      deleteProperty: function (t, k) { api.removeItem(k); return true; },
      has: function (t, k) { return k in t || saves.has(k); },
      ownKeys: function () { return Array.from(saves.keys()); },
      getOwnPropertyDescriptor: function (t, k) {
        return saves.has(k) ? { value: saves.get(k), writable: true, enumerable: true, configurable: true } : undefined;
      }
    });
  }

  var saves = new Map();
  try {
    if (window.name.indexOf(PREFIX) === 0) {
      var given = JSON.parse(window.name.slice(PREFIX.length));
      Object.keys(given).forEach(function (k) {
        var v = given[k];
        try { var parsed = JSON.parse(v); if (typeof parsed === "string") v = parsed; } catch (e) {}
        saves.set(k, v);
      });
    }
  } catch (e) {}
  Object.defineProperty(window, "localStorage", { value: makeStorage(saves, true), configurable: true });
  Object.defineProperty(window, "sessionStorage", { value: makeStorage(new Map(), false), configurable: true });
  greet();
})();
`;

/** Put the script first in `<head>`, ahead of every script the game has. */
export function withSavesScript(html: string, src: string): string {
  const tag = `<script src="${src}"></script>`;
  for (const opening of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const m = opening.exec(html);
    if (m) return html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length);
  }
  return tag + html;
}

/** Add the script to every page of a built game. Returns how many pages got it. */
export function addSavesShim(distDir: string): number {
  const pages = (fs.readdirSync(distDir, { recursive: true }) as string[]).filter((f) => /\.html?$/i.test(f));
  for (const page of pages) {
    const file = path.join(distDir, page);
    const up = "../".repeat(page.split(path.sep).length - 1) || "./";
    fs.writeFileSync(file, withSavesScript(fs.readFileSync(file, "utf8"), up + SAVES_SHIM_FILE));
  }
  if (pages.length > 0) fs.writeFileSync(path.join(distDir, SAVES_SHIM_FILE), SAVES_SHIM);
  return pages.length;
}
