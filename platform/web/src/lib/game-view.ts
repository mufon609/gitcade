// Games as the front end sees them: the shapes in contracts/api.d.ts, built from database rows.
import type { Prisma } from "@prisma/client";
import type { BuildState, GameCard, GameDetail, GameKind, GameList, GameSort, GameUpdate, OwnGame } from "../../../../contracts/api";
import { prisma } from "./prisma";
import { creditsOf } from "./credits";
import { mediaOf, shapeOf } from "./media";
import { listGameBranches } from "./branches";
import { refreshGameStatus } from "./publish";

const CARD = {
  slug: true,
  name: true,
  description: true,
  tags: true,
  manifest: true,
  media: true,
  repoUrl: true,
  branch: true,
  status: true,
  ownerId: true,
  createdAt: true,
  parent: { select: { slug: true, name: true, manifest: true, repoUrl: true } },
  _count: { select: { playSessions: true, forks: { where: { status: "LIVE" } } } },
} satisfies Prisma.GameSelect;

type CardRow = Prisma.GameGetPayload<{ select: typeof CARD }>;
type Manifest = { engine?: string; version?: string; license?: { code: string; assets: string }; controls?: GameDetail["controls"] | null };

/** Older snapshots predate some manifest fields, so nothing here is assumed present. */
const manifestOf = (row: { manifest: unknown }): Manifest => (row.manifest ?? {}) as Manifest;

export function toCard(row: CardRow): GameCard {
  return {
    slug: row.slug,
    name: row.name,
    description: row.description ?? "",
    tags: row.tags,
    engine: manifestOf(row).engine ?? "gitcade-sdk",
    authors: creditsOf(row.manifest, row.repoUrl),
    media: mediaOf(row),
    shape: shapeOf(row),
    remixOf: row.parent && { slug: row.parent.slug, name: row.parent.name, authors: creditsOf(row.parent.manifest, row.parent.repoUrl) },
    remixCount: row._count.forks,
    plays: row._count.playSessions,
    publishedAt: row.createdAt.toISOString(),
  };
}

const ORDER: Record<GameSort, Prisma.GameOrderByWithRelationInput[]> = {
  new: [{ createdAt: "desc" }],
  played: [{ playSessions: { _count: "desc" } }, { createdAt: "desc" }],
  remixed: [{ forks: { _count: "desc" } }, { createdAt: "desc" }],
};

export interface GameQuery {
  sort: GameSort;
  kind: GameKind;
  search?: string;
  tag?: string;
  limit: number;
  offset: number;
}

const playable = (kind: GameKind): Prisma.GameWhereInput => ({
  status: "LIVE",
  ...(kind !== "all" && { parentGameId: kind === "remixes" ? { not: null } : null }),
});

/**
 * Record builds that finished while nobody was watching. A game's state is settled when someone asks for
 * it, so without this a game whose author closed the page would never appear in a list.
 */
async function settleBuilds(): Promise<void> {
  const waiting = await prisma.game.findMany({ where: { status: "BUILDING" }, select: { id: true }, orderBy: { updatedAt: "asc" }, take: 10 });
  await Promise.all(waiting.map(({ id }) => refreshGameStatus(id)));
}

/** Playable games only. */
export async function listGames(q: GameQuery): Promise<GameList> {
  await settleBuilds();
  const contains = { contains: q.search, mode: "insensitive" as const };
  const where: Prisma.GameWhereInput = {
    ...playable(q.kind),
    ...(q.tag && { tags: { has: q.tag } }),
    ...(q.search && { OR: [{ name: contains }, { slug: contains }, { description: contains }, { tags: { has: q.search.toLowerCase() } }] }),
  };
  const [rows, total] = await Promise.all([
    prisma.game.findMany({ where, orderBy: ORDER[q.sort], take: q.limit, skip: q.offset, select: CARD }),
    prisma.game.count({ where }),
  ]);
  return { games: rows.map(toCard), total };
}

/** What became of the latest build, when players are still being served an earlier one. */
const updateOf = (playing: BuildState, latest: BuildState): GameUpdate => (playing === "LIVE" && latest !== "LIVE" ? latest : null);

export async function gamesOwnedBy(userId: string): Promise<OwnGame[]> {
  const owned = await prisma.game.findMany({ where: { ownerId: userId }, orderBy: { createdAt: "desc" }, select: { id: true } });
  return Promise.all(
    owned.map(async ({ id }) => {
      const { state: latest } = await refreshGameStatus(id);
      const row = await prisma.game.findUniqueOrThrow({ where: { id }, select: CARD });
      return { ...toCard(row), state: row.status, update: updateOf(row.status, latest) };
    }),
  );
}

export async function gameDetail(slug: string, viewerId: string | undefined): Promise<GameDetail | null> {
  const found = await prisma.game.findUnique({ where: { slug }, select: { id: true } });
  if (!found) return null;
  // Settles the state and records new pictures first, so what we read next is current.
  const { state: latest } = await refreshGameStatus(found.id);
  const row = await prisma.game.findUniqueOrThrow({ where: { slug }, select: CARD });
  const manifest = manifestOf(row);
  const branches = await listGameBranches(row);
  return {
    ...toCard(row),
    state: row.status,
    update: viewerId === row.ownerId ? updateOf(row.status, latest) : null,
    version: manifest.version ?? "",
    license: manifest.license ?? { code: "", assets: "" },
    repoUrl: row.repoUrl.replace(/\.git$/, ""),
    branch: row.branch,
    branches: branches.map(({ name, state: branchState, playable, primary }) => ({ name, state: branchState, playable, primary })),
    controls: manifest.controls ?? [],
    viewer: { signedIn: viewerId !== undefined, isOwner: viewerId === row.ownerId },
  };
}

/** Tags on playable games, commonest first. */
export async function listTags(kind: GameKind): Promise<{ tag: string; count: number }[]> {
  const rows = await prisma.game.findMany({ where: playable(kind), select: { tags: true } });
  const counts = new Map<string, number>();
  for (const tag of rows.flatMap((r) => r.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
