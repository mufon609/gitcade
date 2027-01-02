import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { accessible, ready } from './checks';
import type { GameList, GameDetail } from '$contracts/api';

async function original(request: APIRequestContext) {
  const list: GameList = await (await request.get('/api/games?kind=originals')).json();
  const card = list.games.find(game => game.media.cover);
  if (!card) throw new Error('Expected a playable original with a cover.');
  const { game }: { game: GameDetail } = await (await request.get('/api/games/' + card.slug)).json();
  return game;
}

test('find a game, play on demand and resize without starting over', async ({ page, request }) => {
  const game = await original(request);
  let playerRequests = 0;
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/player.js') playerRequests++;
  });

  await page.goto('/');
  await ready(page);
  await accessible(page);
  await page.getByRole('link', { name: 'Originals', exact: true }).click();
  await expect(page).toHaveURL(/kind=originals/);
  await page.getByRole('combobox', { name: 'Sort games' }).selectOption('played');
  await expect(page).toHaveURL(/sort=played/);
  const search = page.getByRole('searchbox');
  await search.fill(game.name);
  await search.press('Enter');
  await expect(page).toHaveURL(url => url.searchParams.get('q') === game.name);
  await page.getByRole('link', { name: game.name, exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(game.name);
  await accessible(page);
  expect(playerRequests).toBe(0);

  await page.route('/player.js', route => route.abort(), { times: 1 });
  await page.getByRole('button', { name: 'Play now' }).click();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restart' })).toBeVisible();
  const player = await page.locator('game-player').elementHandle();
  if (!player) throw new Error('Player did not start.');
  const width = await player.evaluate(node => node.getBoundingClientRect().width);
  await page.getByRole('button', { name: 'Larger view' }).click();
  expect(await player.evaluate(node => node.isConnected)).toBe(true);
  expect(await player.evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(width);
  await page.getByRole('button', { name: 'Return to page' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('game-player')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play now' })).toBeVisible();
  expect(playerRequests).toBe(2);
  await page.goBack();
  await expect(page.getByRole('combobox', { name: 'Sort games' })).toHaveValue('played');
  await expect(search).toHaveValue(game.name);
});

// Exercise the production CSRF check and the real form. Stop only the external navigation.
async function cancelSignIn(page: Page, button: string) {
  const current = new URL(page.url());
  const response = page.waitForResponse('/api/auth/signin/github');
  const blocked = page.waitForEvent('requestfailed', req => new URL(req.url()).hostname === 'github.com');
  await page.getByRole('button', { name: button }).click();
  const redirect = await response;
  expect(redirect.request().method()).toBe('POST');
  expect([302, 303]).toContain(redirect.status());
  expect(new URL(redirect.headers().location ?? '').hostname).toBe('github.com');
  await blocked;
  const form = new URLSearchParams(redirect.request().postData() ?? '');
  expect(form.has('csrfToken')).toBe(true);
  const callback = new URL(form.get('callbackUrl') ?? '');
  expect(callback.origin + callback.pathname).toBe(current.origin + current.pathname);
  callback.searchParams.set('signin', 'failed');
  await page.goto(callback.href);
  await expect(page.getByRole('alert')).toContainText('Sign-in didn’t finish');
  await expect(page).toHaveURL(current.href);
}

test('Copy for AI includes the thumbnail checklist', async ({ page, context }) => {
  await page.goto('/publish');
  await ready(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  const description = page.getByRole('listitem').filter({ hasText: 'media/thumbnail.png' }).locator('p');
  await expect(description).toContainText('16:9');
  await expect(description).toContainText('1280×720');
  await expect(description).toContainText('under 2 MB');
  await page.getByRole('button', { name: 'Copy for AI' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(await description.innerText());
});

test('cancelled GitHub sign-in preserves the publishing draft and never forks', async ({ page, request }) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  await client.send('Network.setBlockedURLs', { urls: ['*://github.com/*'] });
  const game = await original(request);
  let posts = 0;
  page.on('request', req => {
    if (['/api/fork', '/api/publish'].includes(new URL(req.url()).pathname)) posts++;
  });
  await page.goto('/publish');
  await ready(page);
  await accessible(page);
  await expect(page.getByText(/Plain HTML games/)).toBeVisible();
  const repo = page.getByLabel('GitHub repository');
  const branch = page.getByLabel('Branch');
  await repo.fill('owner/project');
  await branch.fill('demo/v2');
  await cancelSignIn(page, 'Sign in to publish');
  await expect(repo).toHaveValue('owner/project');
  await expect(branch).toHaveValue('demo/v2');
  await page.goto('/games/' + game.slug);
  await ready(page);
  await page.getByRole('button', { name: 'Remix game' }).click();
  await expect(page.getByRole('dialog')).toContainText('your own GitHub account');
  await cancelSignIn(page, 'Sign in & remix');
  expect(await page.evaluate(() => sessionStorage.getItem('pending-remix'))).toBeNull();
  expect(posts).toBe(0);
});

test('compare a remix, switch keyboard focus and share a new pair', async ({ page, request }) => {
  const list: GameList = await (await request.get('/api/games?kind=remixes')).json();
  const remix = list.games[0];
  if (!remix?.remixOf) throw new Error('Expected a remix.');
  await page.goto('/games/' + remix.slug);
  await ready(page);
  await page.getByRole('link', { name: 'Compare with original' }).click();
  await expect(page.getByRole('heading', { name: 'Balance changes' })).toBeVisible();
  const description = await page.locator('meta[property="og:description"]').getAttribute('content');
  expect(description).toContain(remix.remixOf.name);
  expect(description).toContain(remix.name);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', page.url());
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /^https?:\/\//);
  await accessible(page);
  const players = page.locator('game-player');
  await expect(players).toHaveCount(0);
  for (const side of ['Before', 'After']) {
    const panel = page.getByRole('region', { name: new RegExp(side + ' player') });
    await panel.getByRole('button', { name: 'Play now' }).click();
    await expect(panel.locator('game-player:focus-within')).toBeVisible();
    await expect(panel.getByRole('status')).toContainText('Keyboard', { useInnerText: true });
  }
  await expect(players).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(players).toHaveCount(1);
  await page.getByRole('button', { name: 'Change Before game' }).click();
  await page.getByRole('searchbox', { name: 'Find a game' }).fill(remix.name);
  await page.getByRole('dialog').getByRole('button').filter({ hasText: remix.slug }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('b') === remix.slug);
  await page.reload();
  await ready(page);
  await expect(page.getByRole('heading', { name: 'All balance values match' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(url => url.searchParams.get('b') === remix.remixOf?.slug);
});
