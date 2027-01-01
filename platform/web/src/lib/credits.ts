// WHO MADE A GAME — read from the manifest's `authors`, falling back to the owner of its repo, so a
// game always has a name on it even when its manifest lists nobody. Pure.
import { parseRepoUrl } from "./github";

export interface Credit {
  name: string;
  /** Link to the author, when they gave one that is safe to link to. */
  href?: string;
}

/** Manifest data is written by whoever published the game: only ever link to http(s). */
function safeHref(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const githubHref = (login: unknown): string | undefined =>
  typeof login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(login) ? `https://github.com/${login}` : undefined;

/** The people to credit for a game, in the order its manifest lists them. */
export function creditsOf(manifest: unknown, repoUrl: string): Credit[] {
  const authors = (manifest as { authors?: unknown } | null)?.authors;
  const credits: Credit[] = [];
  for (const a of Array.isArray(authors) ? authors : []) {
    if (typeof a === "string") {
      if (a.trim()) credits.push({ name: a.trim() });
    } else if (a && typeof a === "object" && typeof (a as { name?: unknown }).name === "string") {
      const { name, url, github } = a as { name: string; url?: unknown; github?: unknown };
      if (name.trim()) credits.push({ name: name.trim(), href: safeHref(url) ?? githubHref(github) });
    }
  }
  if (credits.length > 0) return credits;
  const owner = parseRepoUrl(repoUrl)?.owner;
  return owner ? [{ name: owner, href: githubHref(owner) }] : [];
}

/**
 * The `authors` of a fork: the person forking, then everyone the original credits. Keeping the
 * original's authors here is what makes credit automatic — it travels in the fork's own manifest,
 * so it survives outside this site too.
 */
export function forkAuthors(parentManifest: unknown, parentRepoUrl: string, username: string): unknown[] {
  const listed = (parentManifest as { authors?: unknown } | null)?.authors;
  const original =
    Array.isArray(listed) && listed.length > 0
      ? listed
      : creditsOf(null, parentRepoUrl).map((c) => ({ name: c.name, github: c.name }));
  const isForker = (a: unknown): boolean => {
    const { name, github } = (typeof a === "string" ? { name: a } : (a ?? {})) as { name?: string; github?: string };
    return (github ?? name)?.toLowerCase() === username.toLowerCase();
  };
  return [{ name: username, github: username }, ...original.filter((a) => !isForker(a))];
}
