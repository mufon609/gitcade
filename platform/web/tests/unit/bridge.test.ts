// End-to-end protocol round-trip: the REAL SDK game-side BridgeStorage talking to
// our parent-side ParentBridge over a fake postMessage channel. This proves the
// two halves of the FROZEN bridge protocol interoperate — identity + nonce
// handshake, namespacing, and isolation — without a browser.
import { describe, it, expect } from "vitest";
import { BridgeStorage } from "@gitcade/sdk";
import { ParentBridge, memoryBridgeStore, bridgeKeyPrefix, frameSavesName } from "@/lib/bridge";

interface Listener {
  (ev: { data: unknown; source: unknown }): void;
}

/** Wire one game BridgeStorage to one ParentBridge sharing a parent store. */
function wireGame(opts: {
  slug: string;
  branch: string;
  store: ReturnType<typeof memoryBridgeStore>;
  // Optional: a different identity object to simulate a spoofed source.
}) {
  const gameListeners = new Set<Listener>();
  const gameSource = { id: `game:${opts.slug}` }; // stands in for iframe.contentWindow
  const parentSource = { id: "parent" };

  let parent: ParentBridge;
  const gameHost = {
    addEventListener: (_t: "message", l: Listener) => gameListeners.add(l),
    removeEventListener: (_t: "message", l: Listener) => gameListeners.delete(l),
  };
  const parentTarget = {
    // game → parent
    postMessage: (msg: unknown, _origin: string) => {
      void parent.handle(msg, gameSource);
    },
  };
  parent = new ParentBridge({
    gameSlug: opts.slug,
    branch: opts.branch,
    expectedSource: gameSource,
    store: opts.store,
    // parent → game
    reply: (msg) => {
      for (const l of gameListeners) l({ data: msg, source: parentSource });
    },
    randomId: (() => {
      let n = 0;
      return () => `${opts.slug}-id-${++n}`;
    })(),
  });

  const storage = new BridgeStorage({
    parent: parentTarget,
    host: gameHost as unknown as {
      addEventListener: (t: "message", l: (ev: MessageEvent) => void) => void;
      removeEventListener: (t: "message", l: (ev: MessageEvent) => void) => void;
    },
    gameSlug: opts.slug,
    branch: opts.branch,
    timeoutMs: 2000,
  });

  return { storage, parent, gameSource };
}

describe("storage bridge round-trip (game ↔ parent)", () => {
  it("performs the handshake and round-trips set/get with JSON values", async () => {
    const store = memoryBridgeStore();
    const { storage } = wireGame({ slug: "snake", branch: "main", store });

    await storage.set("highscore", { score: 4096, level: 7 });
    const got = await storage.get<{ score: number; level: number }>("highscore");
    expect(got).toEqual({ score: 4096, level: 7 });
  });

  it("persists under a gameSlug+branch namespace in the parent store", async () => {
    const store = memoryBridgeStore();
    const { storage } = wireGame({ slug: "snake", branch: "main", store });
    await storage.set("k", "v");
    const keys = await storage.keys();
    expect(keys).toContain("k");
    // The parent stored it namespaced, not as the bare key.
    const raw = await store.get(bridgeKeyPrefix("snake", "main") + "k");
    expect(raw).toBe(JSON.stringify("v"));
    expect(await store.get("k")).toBeNull();
  });

  it("isolates saves across branches and games (no cross-talk)", async () => {
    const store = memoryBridgeStore();
    const a = wireGame({ slug: "snake", branch: "main", store });
    const b = wireGame({ slug: "snake", branch: "feature", store });
    const c = wireGame({ slug: "brickpeck", branch: "main", store });

    await a.storage.set("save", "A");
    await b.storage.set("save", "B");
    await c.storage.set("save", "C");

    expect(await a.storage.get("save")).toBe("A");
    expect(await b.storage.get("save")).toBe("B");
    expect(await c.storage.get("save")).toBe("C");
    expect(await a.storage.keys()).toEqual(["save"]); // only its own namespace
  });

  it("supports remove and clear scoped to the game", async () => {
    const store = memoryBridgeStore();
    const a = wireGame({ slug: "snake", branch: "main", store });
    const other = wireGame({ slug: "brickpeck", branch: "main", store });
    await a.storage.set("x", 1);
    await a.storage.set("y", 2);
    await other.storage.set("z", 3);

    await a.storage.remove("x");
    expect(await a.storage.keys()).toEqual(["y"]);

    await a.storage.clear();
    expect(await a.storage.keys()).toEqual([]);
    // clear() must NOT touch another game's data.
    expect(await other.storage.get("z")).toBe(3);
  });

  it("drops messages whose source identity is not the expected iframe window", async () => {
    const store = memoryBridgeStore();
    const { parent } = wireGame({ slug: "snake", branch: "main", store });
    // A spoofed handshake from a different window object must be ignored.
    await parent.handle(
      { __gitcade: "gitcade.storage", v: 1, type: "handshake-init", nonce: "evil" },
      { id: "attacker" },
    );
    // No session established → a subsequent (also spoofed) set is dropped silently.
    await parent.handle(
      {
        __gitcade: "gitcade.storage",
        v: 1,
        type: "set",
        key: "k",
        value: '"x"',
        requestId: "r1",
        sessionId: "whatever",
        parentNonce: "whatever",
      },
      { id: "attacker" },
    );
    expect(await store.get("gc snake main k")).toBeNull();
  });

  it("serves two clients in one frame: the localStorage shim and a game's own SDK storage", async () => {
    const source = {};
    const replies: Array<{ type: string; sessionId: string; parentNonce?: string; ok?: boolean }> = [];
    const bridge = new ParentBridge({ gameSlug: "g", branch: "main", expectedSource: source, store: memoryBridgeStore(), reply: (m) => replies.push(m) });
    const base = { __gitcade: "gitcade.storage", v: 1 };
    await bridge.handle({ ...base, type: "handshake-init", nonce: "one" }, source);
    await bridge.handle({ ...base, type: "handshake-init", nonce: "two" }, source);
    const [first, second] = replies.splice(0);
    const set = (sessionId: string, parentNonce: string) => bridge.handle({ ...base, type: "set", requestId: "r", sessionId, parentNonce, key: "k", value: "1" }, source);
    await set(first!.sessionId, first!.parentNonce!);
    await set(second!.sessionId, second!.parentNonce!);
    expect(replies.map((r) => r.ok)).toEqual([true, true]);
    await set(first!.sessionId, second!.parentNonce!); // a nonce belongs to one session only
    expect(replies).toHaveLength(2);
  });

  it("hands a frame its own game's saves and nobody else's", () => {
    const saved = [[bridgeKeyPrefix("racer", "main") + "best", '"9"'], [bridgeKeyPrefix("racer", "dev") + "best", '"1"'], [bridgeKeyPrefix("other", "main") + "x", '"2"'], ["theme", "dark"]];
    const ls = { length: saved.length, key: (i: number) => saved[i]![0], getItem: (k: string) => saved.find((s) => s[0] === k)![1] } as unknown as Storage;
    expect(frameSavesName(ls, "racer", "main")).toBe('gitcade.saves:{"best":"\\"9\\""}');
  });
});
