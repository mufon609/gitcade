// A game's thumbnail, picture, clip and icon. The build worker collects them and stores them next to the game at
// `{slug}/{branch}/_media/`, described by `media.json` (platform/worker/builder/capture-media.mjs).
// We keep that description on the Game row, so listing games never has to ask the artifact server.
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { GameMedia, GameShape, Picture } from "../../../../contracts/api";
import { env } from "./env";

const File = z.object({
  // A bare file name: this becomes part of a URL.
  file: z.string().regex(/^[a-z]+\.[a-z0-9]+$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const Shape = z.union([z.literal("any"), z.object({ width: z.number().int().positive(), height: z.number().int().positive() })]);
const Described = z.object({
  thumbnail: File.optional(),
  cover: File.optional(),
  clip: File.optional(),
  icon: File.optional(),
  shape: Shape.optional(),
  rigid: z.boolean().optional(),
});
const Stored = Described.extend({ build: z.string() });

const mediaBase = (slug: string, branch: string): string =>
  `${env.artifactBaseUrl.replace(/\/+$/, "")}/artifacts/${encodeURIComponent(slug)}/${encodeURIComponent(branch)}/_media`;

/** What to store for a live build we have not recorded yet. Undefined when there is nothing new. */
export async function newMedia(
  game: { slug: string; branch: string; media: unknown },
  build: { id: string },
): Promise<Prisma.InputJsonValue | undefined> {
  if (Stored.safeParse(game.media).data?.build === build.id) return undefined;
  try {
    const res = await fetch(`${mediaBase(game.slug, game.branch)}/media.json`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    // No file means the game could not be filmed: remember that, so we do not ask again.
    if (res.status === 404) return { build: build.id };
    return res.ok ? { ...Described.parse(await res.json()), build: build.id } : undefined;
  } catch {
    return undefined; // artifact server unreachable: try again next time
  }
}

/** The shape the game is drawn at, as the worker saw it. */
export const shapeOf = (game: { media: unknown }): GameShape => Stored.safeParse(game.media).data?.shape ?? null;

/** The size in pixels of a game that draws at that size whatever its window. Null for one that adapts. */
export function rigidSizeOf(game: { media: unknown }): { width: number; height: number } | null {
  const stored = Stored.safeParse(game.media).data;
  return stored?.rigid && typeof stored.shape === "object" ? stored.shape : null;
}

/** The stored description as the addresses a page can show. */
export function mediaOf(game: { slug: string; branch: string; media: unknown }): GameMedia {
  const stored = Stored.safeParse(game.media).data;
  const picture = (f?: z.infer<typeof File>): Picture | null =>
    // The build id changes the address with every build, so browsers never show a stale picture.
    f && stored ? { url: `${mediaBase(game.slug, game.branch)}/${f.file}?b=${stored.build}`, width: f.width, height: f.height } : null;
  return { thumbnail: picture(stored?.thumbnail), cover: picture(stored?.cover), clip: picture(stored?.clip), icon: picture(stored?.icon) };
}
