import { error } from '@sveltejs/kit';
import type { GameDetail } from '$contracts/api';
import { gameApi } from '#lib/site.ts';
import { message, request, RequestError } from '#lib/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, fetch }) => {
  try {
    const { game } = await request<{ game: GameDetail }>(gameApi(params.slug), {}, fetch);
    return { game };
  } catch (reason) {
    const missing = reason instanceof RequestError && reason.status === 404;
    error(missing ? 404 : 502, message(reason));
  }
};
