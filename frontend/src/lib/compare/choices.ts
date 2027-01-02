import type { GameDetail } from '$contracts/api';

export type Choice = { slug: string; branch?: string };
export type Version = { game: GameDetail; branch: string; playable: boolean };

export function parameters(a: Choice, b?: Choice) {
  const params = new URLSearchParams({ a: a.slug });
  if (a.branch) params.set('aBranch', a.branch);
  if (b) {
    params.set('b', b.slug);
    if (b.branch) params.set('bBranch', b.branch);
  }
  return params;
}

export function comparePath(a: Choice, b?: Choice) {
  return `/compare?${parameters(a, b)}` as const;
}
