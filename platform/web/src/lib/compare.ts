// Two versions of a game, side by side: what can be played, and which balance numbers differ.
import type { Comparison, CompareSide, ConfigChange } from "../../../../contracts/api";
import { prisma } from "./prisma";
import { listGameBranches } from "./branches";
import { diffConfigs, meaningfulChanges, type ConfigChange as Diffed } from "./configdiff";
import { getRepoFile, parseRepoUrl } from "./github";

export const toConfigChange = ({ path, before, after }: Diffed): ConfigChange => ({ key: path, before: before ?? null, after: after ?? null });

interface Wanted {
  slug: string;
  branch?: string;
}

async function side({ slug, branch }: Wanted): Promise<(CompareSide & { repoUrl: string }) | null> {
  const game = await prisma.game.findUnique({ where: { slug }, select: { slug: true, name: true, branch: true, repoUrl: true } });
  if (!game) return null;
  const wanted = branch || game.branch;
  const playable = (await listGameBranches(game)).some((b) => b.name === wanted && b.playable);
  return { slug, name: game.name, branch: wanted, playable, repoUrl: game.repoUrl };
}

async function configOf(s: { repoUrl: string; branch: string }, token?: string): Promise<unknown> {
  const ref = parseRepoUrl(s.repoUrl);
  const file = ref && (await getRepoFile(ref, "config.json", s.branch, token));
  if (!file?.ok || !file.content) throw new Error("no config");
  return JSON.parse(file.content);
}

/** Compare `a` with `b`, or with the game `a` was forked from when `b` is not given. A string says why it cannot. */
export async function compare(a: Wanted, b: Wanted | undefined, token?: string): Promise<Comparison | string> {
  const left = await side(a);
  if (!left) return `There is no game called "${a.slug}".`;
  const other = b ?? (await prisma.game.findUnique({ where: { slug: a.slug }, select: { parent: { select: { slug: true } } } }))?.parent;
  if (!other) return `${left.name} is an original, so choose another game to compare it with.`;
  const right = await side(other);
  if (!right) return `There is no game called "${other.slug}".`;
  const changes = await Promise.all([configOf(right, token), configOf(left, token)])
    .then(([before, after]) => meaningfulChanges(diffConfigs(before, after)).map(toConfigChange))
    .catch(() => null);
  const shown = ({ slug, name, branch, playable }: CompareSide): CompareSide => ({ slug, name, branch, playable });
  return { a: shown(left), b: shown(right), changes };
}
