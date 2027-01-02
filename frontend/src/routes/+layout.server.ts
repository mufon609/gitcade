import type { Me } from '$contracts/api';
import { message, request } from '#lib/api.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ url, fetch, setHeaders }) => {
  setHeaders({ 'cache-control': 'private, no-store' });
  try {
    const { user } = await request<Me>('/api/me', {}, fetch);
    const games = user && url.pathname === '/your-games' ? user.games : undefined;
    return { login: user?.login ?? null, ownGames: games };
  } catch (reason) {
    return { accountError: message(reason) };
  }
};
