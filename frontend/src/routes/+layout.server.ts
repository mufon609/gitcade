import type { Me } from '$contracts/api';
import { message, request } from '#lib/api.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ fetch, setHeaders, request: incoming }) => {
  setHeaders({ 'cache-control': 'private, no-store' });
  const saveData = incoming.headers.get('save-data') === 'on';
  try {
    const { user } = await request<Me>('/api/me', {}, fetch);
    return { saveData, login: user?.login ?? null };
  } catch (reason) {
    return { saveData, accountError: message(reason) };
  }
};
