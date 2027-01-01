import type { Page } from '@playwright/test';
import type { BuildStatus, GameDetail } from '$contracts/api';

// Only used by the signed-out Playwright journey. No repository or build is created.
export async function mockCopy(page: Page, original: GameDetail) {
  const copy: GameDetail = {
    ...original,
    name: 'Test copy',
    slug: 'test-copy',
    authors: [{ name: 'Test creator' }, ...original.authors],
    remixOf: { name: original.name, slug: original.slug, authors: original.authors },
    media: { cover: null, clip: null, icon: null },
    repoUrl: 'https://example.org/test-copy',
    state: 'BUILDING',
    viewer: { signedIn: true, isOwner: true }
  };
  const url = '/api/games/' + copy.slug;
  let polls = 0;

  await page.route(url, route => route.fulfill({ json: { ok: true, game: copy } }));
  await page.route(url + '/family', route => route.fulfill({
    json: { ok: true, family: { ancestors: [original], current: copy, remixes: [] } }
  }));
  await page.route(url + '/build-status', route => {
    if (++polls > 1) copy.state = 'LIVE';
    const build: BuildStatus = { state: copy.state, stage: 'Preparing files', logs: null };
    return route.fulfill({ json: { ok: true, ...build } });
  });
  return copy;
}
