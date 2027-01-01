import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import type { GameList, GameDetail } from '$contracts/api';
import { mockCopy } from '../mocks/copy';

async function original(request: APIRequestContext) {
  const list: GameList = await (await request.get('/api/games?kind=originals')).json();
  const card = list.games.find(game => game.media.cover);
  if (!card) throw new Error('Expected a playable original with a cover.');
  const { game }: { game: GameDetail } = await (await request.get('/api/games/' + card.slug)).json();
  return game;
}

async function ready(page: Page) {
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'false');
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(item => ['critical', 'serious'].includes(item.impact ?? ''))).toEqual([]);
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
});

test('filters survive sharing and Back', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.getByRole('link', { name: 'Originals', exact: true }).click();
  await expect(page).toHaveURL(/kind=originals/);
  const tag = page.getByRole('combobox', { name: 'Filter by tag' });
  if (await tag.count()) {
    await tag.selectOption({ index: 1 });
    await expect(page).toHaveURL(/tag=/);
  }
  const filtered = page.url();
  await page.getByRole('combobox', { name: 'Sort games' }).selectOption('played');
  await expect(page).toHaveURL(/sort=played/);
  const shared = page.url();
  await page.reload();
  await ready(page);
  await expect(page.getByRole('combobox', { name: 'Sort games' })).toHaveValue('played');
  await page.getByRole('link', { name: 'Remixes', exact: true }).click();
  await expect(page).toHaveURL(/kind=remixes/);
  await page.goBack();
  await expect(page).toHaveURL(shared);
  await page.goBack();
  await expect(page).toHaveURL(filtered);
});

test('signed-out remix continues once after sign-in and follows the first build', async ({ page, request }) => {
  const game = await original(request);
  const copy = await mockCopy(page, game);
  let copies = 0;

  await page.route('/api/auth/signin/github', route => {
    expect(route.request().method()).toBe('POST');
    const form = new URLSearchParams(route.request().postData() ?? '');
    expect(form.has('csrfToken')).toBe(true);
    const callback = new URL(form.get('callbackUrl') ?? '');
    expect(callback.origin).toBe(new URL(page.url()).origin);
    expect(callback.pathname).toBe('/games/' + game.slug);
    return route.fulfill({ status: 303, headers: { location: callback.href } });
  });
  await page.route('/api/fork', route => {
    expect(route.request().postDataJSON()).toEqual({ slug: game.slug });
    copies++;
    return route.fulfill({ json: { ok: true, slug: copy.slug } });
  });

  await page.goto('/games/' + game.slug);
  await ready(page);
  await page.getByRole('button', { name: 'Remix game' }).click();
  await expect(page.getByRole('dialog')).toContainText('your own GitHub account');
  expect(copies).toBe(0);
  await page.getByRole('button', { name: 'Sign in & remix' }).click();
  await expect(page).toHaveURL('/games/' + copy.slug);
  await expect(page.getByText('Preparing files')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play now' })).toBeVisible({ timeout: 8500 });
  await expect(page.getByRole('link', { name: copy.repoUrl })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bring in latest code' })).toBeVisible();
  expect(copies).toBe(1);
});
