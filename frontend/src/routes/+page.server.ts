import { error } from '@sveltejs/kit';
import type { GameList, TagList } from '$contracts/api';
import { filters, listUrl } from '#lib/catalog.ts';
import { message, request } from '#lib/api.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, fetch }) => {
  const choices = filters(url.searchParams);
  const [list, tags] = await Promise.all([
    request<GameList>(listUrl(choices), {}, fetch).catch(reason => error(502, message(reason))),
    request<TagList>('/api/tags?kind=' + choices.kind, {}, fetch)
      .catch(reason => ({ tags: [], tagError: message(reason) }))
  ]);
  return { choices, ...list, ...tags };
};
