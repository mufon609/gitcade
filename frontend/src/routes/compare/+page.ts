import type { Comparison, CompareSide, GameDetail } from '$contracts/api';
import { message, request } from '#lib/api.ts';
import { gameApi } from '#lib/site.ts';
import { parameters, type Choice, type Version } from '#lib/compare/choices.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url, fetch }) => {
  const { searchParams } = url;
  function choice(side: 'a' | 'b'): Choice | undefined {
    const slug = searchParams.get(side);
    if (slug) return { slug, branch: searchParams.get(side + 'Branch') || undefined };
  }

  function detail(slug: string) {
    return request<{ game: GameDetail }>(gameApi(slug), {}, fetch).then(data => data.game);
  }

  function version(game: GameDetail, choice: Choice, side?: CompareSide): Version {
    const branch = side?.branch ?? choice.branch ?? game.branch;
    return {
      game, branch,
      playable: side?.playable ?? game.branches.some(item => item.name === branch && item.playable)
    };
  }

  const a = choice('a');
  if (!a) return {};
  let b = choice('b');
  try {
    const after = detail(a.slug);
    // A remix link can omit the parent. Originals start with an empty second slot.
    if (!b) b = (await after).remixOf ?? undefined;
    if (!b) return { after: version(await after, a) };

    const [gameA, gameB, comparison] = await Promise.all([
      after,
      a.slug === b.slug ? after : detail(b.slug),
      request<Comparison>('/api/compare?' + parameters(a, b), {}, fetch)
    ]);
    return {
      after: version(gameA, a, comparison.a),
      before: version(gameB, b, comparison.b),
      changes: comparison.changes
    };
  } catch (reason) {
    return { compareError: message(reason) };
  }
};
