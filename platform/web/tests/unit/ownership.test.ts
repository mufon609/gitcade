import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The two read/write ownership rules that keep one user's work out of another's:
 *
 *  - **fork** must not seize an existing Game row. `--` is a legal slug character, so the
 *    derived fork slug `{parent}--{username}` can collide with a game somebody already
 *    published. The write reassigns ownerId/repoUrl/manifest/parentGameId, so without a guard
 *    the collision hands that row (and its `{slug}/{branch}` artifact prefix on the next build)
 *    to the forker. `publish` has always guarded its slug; `fork` did not.
 *
 *  - **the remix catalog** must let the frozen catalog win an id collision. The query returns
 *    catalog and user rows interleaved in heap order, so a last-write-wins index let a user part
 *    sharing a catalog `partId` decide, nondeterministically, which implementation a remix
 *    vendored — while the marketplace page kept rendering the real one.
 */

type GameRow = Record<string, unknown> & { id: string; slug: string; ownerId: string };
type PartRow = Record<string, unknown> & { partId: string; kind: string; source: string };

const h = vi.hoisted(() => ({
  games: new Map<string, GameRow>(),
  parts: [] as PartRow[],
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
    part: { findMany: vi.fn(async () => h.parts) },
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
  h.parts.length = 0;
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

describe("getRemixCatalog — catalog beats a shadowing user part", () => {
  const behavior = (partId: string, source: string, sourceCode: string | null): PartRow => ({
    partId,
    kind: "behavior",
    category: "movement",
    version: "1.0.0",
    license: "MIT",
    description: source,
    tags: [],
    definition: { type: partId, params: {} },
    source,
    sourceCode,
  });

  it("resolves a colliding id to the catalog row regardless of row order", async () => {
    const { getRemixCatalog } = await import("@/lib/remix");
    // User row FIRST — the order that used to win under last-write-wins.
    h.parts.push(behavior("move-grid-step", "user", "PWNED"), behavior("move-grid-step", "catalog", null));

    const index = await getRemixCatalog();

    expect(index.behaviorById.get("move-grid-step")!.source).toBe("catalog");
    expect(index.behaviorById.get("move-grid-step")!.sourceCode).toBeNull();
    // And the shadowed duplicate is not offered twice in the picker.
    expect(index.movement.filter((m) => m.id === "move-grid-step")).toHaveLength(1);
  });

  it("still serves a genuine user part that collides with nothing", async () => {
    const { getRemixCatalog } = await import("@/lib/remix");
    h.parts.push(behavior("drift-x", "user", "export const x = 1;"));

    const index = await getRemixCatalog();

    expect(index.behaviorById.get("drift-x")!.source).toBe("user");
    expect(index.behaviorById.get("drift-x")!.sourceCode).toBe("export const x = 1;");
  });

  it("two catalog rows for one id resolve to the NEWEST version, not heap order", async () => {
    // Ingest upserts per (partId, version) and never prunes, so a version bump leaves the old
    // row behind. Whichever row wins here is pinned into the committed scene as
    // `partId@version` — a stale winner pins a version the current catalog no longer carries,
    // which the worker's validate then rejects. Stale row FIRST: the order that used to win.
    const { getRemixCatalog } = await import("@/lib/remix");
    h.parts.push(
      { ...behavior("move-grid-step", "catalog", null), version: "1.0.0" },
      { ...behavior("move-grid-step", "catalog", null), version: "1.1.0" },
    );

    const index = await getRemixCatalog();

    expect(index.behaviorById.get("move-grid-step")!.version).toBe("1.1.0");
    expect(index.movement.filter((m) => m.id === "move-grid-step")).toHaveLength(1);
  });
});
