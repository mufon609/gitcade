import type { GameKind, GameSort } from '$contracts/api';

export const kinds = {
  all: 'All games',
  originals: 'Originals',
  remixes: 'Remixes'
} satisfies Record<GameKind, string>;

export const sorts = {
  new: 'Newest',
  played: 'Most played',
  remixed: 'Most remixed'
} satisfies Record<GameSort, string>;

export const pageSize = 24;

function option<T extends string>(value: string | null, options: Record<T, string>, fallback: T): T {
  return value && Object.hasOwn(options, value) ? value as T : fallback;
}

export function filters(params: Pick<URLSearchParams, 'get'>) {
  const page = Number(params.get('page'));
  return {
    q: (params.get('q') ?? '').trim().slice(0, 80),
    tag: params.get('tag') ?? '',
    kind: option<GameKind>(params.get('kind'), kinds, 'all'),
    sort: option<GameSort>(params.get('sort'), sorts, 'new'),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1
  };
}

export type Filters = ReturnType<typeof filters>;

export function catalogPath(values: Partial<Filters>) {
  const params = new URLSearchParams();
  if (values.q) params.set('q', values.q);
  if (values.tag) params.set('tag', values.tag);
  if (values.kind && values.kind !== 'all') params.set('kind', values.kind);
  if (values.sort && values.sort !== 'new') params.set('sort', values.sort);
  if (values.page && values.page > 1) params.set('page', String(values.page));
  return params.size ? `/?${params}` as const : '/';
}

export function listUrl({ q, tag, sort, kind, page }: Filters, offset = (page - 1) * pageSize, limit = pageSize) {
  const params = new URLSearchParams({ sort, kind, limit: String(limit), offset: String(offset) });
  if (q) params.set('q', q);
  if (tag) params.set('tag', tag);
  return '/api/games?' + params;
}
