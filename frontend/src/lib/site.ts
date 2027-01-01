export const product = 'GitCade';

export function webLink(value?: string): string | undefined {
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
}

export function gamePath(slug: string) {
  return `games/${encodeURIComponent(slug)}` as const;
}

export function gameApi(slug: string) {
  return '/api/' + gamePath(slug);
}

export function coverArt(slug: string) {
  const variant = [...slug].reduce((n, char) => n + char.charCodeAt(0), 0) % 3;
  return '/cover-' + variant + '.png';
}

export function authorNames(authors: { name: string }[]) {
  return authors.map(author => author.name).join(', ') || 'Unknown creator';
}

export function count(n: number, noun: string, plural = noun + 's') {
  return n.toLocaleString('en') + ' ' + (n === 1 ? noun : plural);
}
