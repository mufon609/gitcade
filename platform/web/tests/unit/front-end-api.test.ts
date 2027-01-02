// What the separate front end relies on the backend to get right (contracts/).
import { afterEach, describe, expect, it, vi } from "vitest";
import { authOptions, signInFailedUrl } from "@/lib/auth";
import { env } from "@/lib/env";
import { toCard } from "@/lib/game-view";
import { mediaOf, newMedia, rigidSizeOf, shapeOf } from "@/lib/media";

const GAME = { slug: "racer", branch: "main", media: null as unknown };
const answer = (status: number, body?: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body ?? ""), { status })));
afterEach(() => vi.unstubAllGlobals());

describe("pictures and clips", () => {
  const cover = { file: "cover.webp", width: 960, height: 720 };
  const thumbnail = { file: "thumbnail.png", width: 1280, height: 720 };

  it("records what the worker collected, once per build, with an address that changes with it", async () => {
    answer(200, { thumbnail, cover, shape: "any" });
    const media = await newMedia(GAME, { id: "b1" });
    expect(await newMedia({ ...GAME, media }, { id: "b1" })).toBeUndefined();
    expect(shapeOf({ media })).toBe("any");
    expect(mediaOf({ ...GAME, media })).toEqual({
      thumbnail: { url: `${env.artifactBaseUrl}/artifacts/racer/main/_media/thumbnail.png?b=b1`, width: 1280, height: 720 },
      cover: { url: `${env.artifactBaseUrl}/artifacts/racer/main/_media/cover.webp?b=b1`, width: 960, height: 720 },
      clip: null,
      icon: null,
    });
  });

  it("tells the player the size of a game that cannot adapt, and only of such a game", async () => {
    const shape = { width: 800, height: 600 };
    answer(200, { cover, shape, rigid: true });
    expect(rigidSizeOf({ media: await newMedia(GAME, { id: "b1" }) })).toEqual(shape);
    answer(200, { cover, shape });
    expect(rigidSizeOf({ media: await newMedia(GAME, { id: "b1" }) })).toBeNull();
  });

  it("remembers that a game has none, but asks again when it could not find out", async () => {
    answer(404);
    const media = await newMedia(GAME, { id: "b1" });
    expect(mediaOf({ ...GAME, media }).cover).toBeNull();
    expect(await newMedia({ ...GAME, media }, { id: "b1" })).toBeUndefined();
    answer(500);
    expect(await newMedia(GAME, { id: "b2" })).toBeUndefined();
  });

  it("refuses a description that points anywhere but at its own files", async () => {
    for (const file of ["../../other/main/index.html", "https://evil.test/x.png", "a/b.png"]) {
      answer(200, { cover: { ...cover, file } });
      expect(await newMedia(GAME, { id: "b1" })).toBeUndefined();
    }
  });
});

describe("cards", () => {
  it("fills in what an older game never recorded, and credits the original of a remix", () => {
    const row = {
      ...GAME, name: "Racer", description: null, tags: [], manifest: { name: "Racer" }, repoUrl: "https://github.com/ann/racer.git",
      tier: "ecosystem" as const, status: "LIVE" as const, ownerId: "u1", createdAt: new Date(0), _count: { playSessions: 3, forks: 1 },
      parent: { slug: "first", name: "First", manifest: { authors: ["Bo"] }, repoUrl: "https://github.com/bo/first.git" },
    } as unknown as Parameters<typeof toCard>[0];
    expect(toCard(row)).toMatchObject({
      description: "", engine: "gitcade-sdk", plays: 3, remixCount: 1,
      authors: [{ name: "ann" }], remixOf: { slug: "first", authors: [{ name: "Bo" }] },
    });
  });
});

describe("after signing in", () => {
  const back = (url: string) => authOptions.callbacks!.redirect!({ url, baseUrl: "http://localhost:3000" });

  it("returns to the site or the front end, and nowhere else", async () => {
    const before = env.frontendOrigin;
    env.frontendOrigin = "http://localhost:3100";
    try {
      expect(await back("/games/x")).toBe("http://localhost:3000/games/x");
      expect(await back("http://localhost:3100/me")).toBe("http://localhost:3100/me");
      for (const url of ["https://evil.test/", "//evil.test", "http://localhost:3100.evil.test/", "http://localhost:3100@evil.test/"])
        expect(await back(url)).toBe("http://localhost:3000");
      expect(signInFailedUrl("http://localhost:3100/games/x?a=1")).toBe("http://localhost:3100/games/x?a=1&signin=failed");
      expect(signInFailedUrl(undefined)).toBe("http://localhost:3100/?signin=failed");
      expect(new URL(signInFailedUrl("https://evil.test/")).origin).toBe(new URL(env.nextAuthUrl).origin);
      env.frontendOrigin = "";
      expect(await back("data:text/html,x")).toBe("http://localhost:3000");
    } finally {
      env.frontendOrigin = before;
    }
  });
});
