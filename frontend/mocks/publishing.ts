import type { Page } from '@playwright/test';
import type { BuildStatus, GameDetail } from '$contracts/api';

export const problems = ['Missing game.json', 'Missing index.html'];

// The signed-in fixture refuses all publishes. Supply two validation problems,
// then a successful first build without ever writing to a real repository.
export async function publishing(page: Page, original: GameDetail) {
  const game: GameDetail = {
    ...original, name: 'Test build', slug: 'test-build',
    repoUrl: 'https://example.org/test-build', state: 'BUILDING', update: null,
    remixOf: null, media: { thumbnail: null, cover: null, clip: null, icon: null }
  };
  const url = '/api/games/' + game.slug;
  const submissions: unknown[] = [];
  await page.route('/api/publish', route => {
    submissions.push(route.request().postDataJSON());
    if (submissions.length === 1) {
      return route.fulfill({ status: 422, json: { ok: false, error: 'Check your repo.', errors: problems } });
    }
    return route.fulfill({ json: { ok: true, slug: game.slug } });
  });
  await page.route(url, route => route.fulfill({ json: { ok: true, game } }));
  await page.route(url + '/family', route => route.fulfill({
    json: { ok: true, family: { ancestors: [], current: { ...game, changes: null }, remixes: [] } }
  }));
  let polls = 0;
  await page.route(url + '/build-status', route => {
    if (++polls > 1) game.state = 'LIVE';
    const build: BuildStatus = { state: game.state, stage: polls === 1 ? 'build+headless' : 'done', logs: null };
    return route.fulfill({ json: { ok: true, ...build } });
  });
  return { game, submissions };
}
