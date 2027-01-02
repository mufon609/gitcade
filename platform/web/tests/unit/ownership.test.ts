import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The ownership rule that keeps one user's work out of another's: **fork** must not seize an
 * existing Game row. `--` is a legal slug character, so the derived fork slug
 * `{parent}--{username}` can collide with a game somebody already published. The write reassigns
 * ownerId/repoUrl/manifest/parentGameId, so without a guard the collision hands that row (and its
 * `{slug}/{branch}` artifact prefix on the next build) to the forker.
 */

type GameRow = Record<string, unknown> & { id: string; slug: string; ownerId: string };

const h = vi.hoisted(() => ({
  games: new Map<string, GameRow>(),
  enqueueBuild: vi.fn(async () => ({ id: "job-1", deduped: false })),
  forkRepo: vi.fn(),
  waitForRepoReady: vi.fn(),
  getFileWithSha: vi.fn(),
  putFile: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/queue", () => ({ enqueueBuild: h.enqueueBuild }));

vi.mock("@/lib/github", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/github")>();
  return {
    ...actual,
    forkRepo: h.forkRepo,
    waitForRepoReady: h.waitForRepoReady,
    getFileWithSha: h.getFileWithSha,
    putFile: h.putFile,
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    game: {
      findUnique: vi.fn(async ({ where }: { where: { slug?: string; id?: string } }) => {
        if (where.slug) return h.games.get(where.slug) ?? null;
        return [...h.games.values()].find((g) => g.id === where.id) ?? null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = [...h.games.values()].find((g) => g.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      create: vi.fn(async ({ data }: { data: GameRow }) => {
        h.games.set(data.slug, { ...data, id: data.id ?? `g-${h.games.size + 1}` });
        return h.games.get(data.slug)!;
      }),
    },
    build: { count: vi.fn(async () => 0) },
  },
}));

const MANIFEST = {
  name: "Snake",
  slug: "snake",
  version: "1.0.0",
  engine: "gitcade-sdk",
  sdkVersion: "1.14.0",
  libraryVersion: "1.14.0",
  entryPoint: "src/scenes/title.json",
  tier: "open",
};

beforeEach(() => {
  h.games.clear();
  vi.clearAllMocks();
  h.forkRepo.mockResolvedValue({
    ok: true,
    ref: { owner: "bob", repo: "snake" },
    cloneUrl: "https://github.com/bob/snake.git",
  });
  h.waitForRepoReady.mockResolvedValue({ ready: true, defaultBranch: "main" });
  h.getFileWithSha.mockResolvedValue({ ok: true, content: JSON.stringify(MANIFEST), sha: "abc" });
  h.putFile.mockResolvedValue({ ok: true });
});

const seedGame = (slug: string, ownerId: string) =>
  h.games.set(slug, { id: `id-${slug}`, slug, ownerId, name: slug, branch: "main", repoUrl: `https://github.com/x/${slug}.git` });

describe("forkGame — slug ownership", () => {
  it("refuses to take over a colliding game another user owns", async () => {
    const { forkGame } = await import("@/lib/fork");
    seedGame("snake", "alice"); // the parent
    seedGame("snake--bob", "carol"); // already published by a third party

    const res = await forkGame({ parentSlug: "snake", userId: "bob-user", token: "t", username: "bob" });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.stage).toBe("slug-conflict");
    expect(h.forkRepo).not.toHaveBeenCalled(); // and Bob's GitHub account is left alone
    // Carol keeps her row, and no build is enqueued against her artifact prefix.
    expect(h.games.get("snake--bob")!.ownerId).toBe("carol");
    expect(h.enqueueBuild).not.toHaveBeenCalled();
  });

  it("still re-forks in place when the colliding row is the caller's own", async () => {
    const { forkGame } = await import("@/lib/fork");
    seedGame("snake", "alice");
    seedGame("snake--bob", "bob-user");

    const res = await forkGame({ parentSlug: "snake", userId: "bob-user", token: "t", username: "bob" });

    expect(res.ok).toBe(true);
    expect(h.games.get("snake--bob")!.ownerId).toBe("bob-user");
    expect(h.enqueueBuild).toHaveBeenCalledOnce();
  });

  it("leaves a fork that is already set up as its owner made it", async () => {
    const { forkGame } = await import("@/lib/fork");
    seedGame("snake", "alice");
    seedGame("snake--bob", "bob-user");
    const mine = { ...MANIFEST, slug: "snake--bob", name: "Neon Coil", authors: ["Bob"] };
    h.getFileWithSha.mockResolvedValue({ ok: true, content: JSON.stringify(mine, null, 2) + "\n", sha: "abc" });

    const res = await forkGame({ parentSlug: "snake", userId: "bob-user", token: "t", username: "bob" });

    expect(res.ok).toBe(true);
    expect(h.putFile).not.toHaveBeenCalled();
    expect(h.games.get("snake--bob")).toMatchObject({ name: "Neon Coil" });
  });

  it("remixes the published branch, not whatever the repo defaults to", async () => {
    const { forkGame } = await import("@/lib/fork");
    seedGame("snake", "alice");
    h.games.get("snake")!.branch = "release";
    await forkGame({ parentSlug: "snake", userId: "bob-user", token: "t", username: "bob" });
    expect(h.putFile.mock.calls[0]).toContain("release");
    expect(h.enqueueBuild).toHaveBeenCalledWith(expect.objectContaining({ branch: "release" }));
  });

  it("creates the fork row when the slug is free", async () => {
    const { forkGame } = await import("@/lib/fork");
    seedGame("snake", "alice");

    const res = await forkGame({ parentSlug: "snake", userId: "bob-user", token: "t", username: "bob" });

    expect(res.ok).toBe(true);
    expect(h.games.get("snake--bob")!.ownerId).toBe("bob-user");
    // The manifest written to the fork names the forker and still credits the original's owner.
    const written = JSON.parse((h.putFile.mock.calls as unknown[][])[0]![3] as string);
    expect(written.authors).toEqual([{ name: "bob", github: "bob" }, { name: "x", github: "x" }]);
  });
});
