import type { GameCard } from '$contracts/api';

export const product = 'GitCade';

export function webLink(value?: string): string | undefined {
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
}

export function gamePath(slug: string, branch?: string) {
  const suffix = branch ? '?' + new URLSearchParams({ branch }) : '';
  return `games/${encodeURIComponent(slug)}${suffix}` as const;
}

export function gameApi(slug: string) {
  return '/api/' + gamePath(slug);
}

export function authorNames(authors: { name: string }[]) {
  return authors.map(author => author.name).join(', ') || 'Unknown creator';
}

export function count(n: number, noun: string, plural = noun + 's') {
  return n.toLocaleString('en') + ' ' + (n === 1 ? noun : plural);
}

export function gameRatio(game: GameCard) {
  const size = game.shape && game.shape !== 'any' ? game.shape : game.media.cover;
  return size ? size.width / size.height : 4 / 3;
}
