import { expect, test, type Locator } from '@playwright/test';
import type { GameDetail } from '$contracts/api';
import { publishing, problems } from '../mocks/publishing';
import { accessible, ready } from './checks';

async function expectThumbnail(card: Locator, source: string | RegExp) {
  const image = card.locator('img');
  await expect(image).toHaveAttribute('src', source);
  await expect(image).toHaveAttribute('alt', '');
  await expect(image).toBeVisible();
  const ratio = await image.evaluate(node => {
    const { width, height } = node.getBoundingClientRect();
    return width / height;
  });
  expect(ratio).toBeCloseTo(16 / 9, 2);
}

test('listings use static thumbnails while players and shared links use gameplay covers', async ({ page, request }) => {
  const { game }: { game: GameDetail } = await (await request.get('/api/games/thumb-ok')).json();
  const { thumbnail, cover } = game.media;
  if (!thumbnail || !cover) throw new Error('Expected both a thumbnail and a gameplay cover.');
  const media = new Set<string>();
  page.on('request', req => {
    if (req.resourceType() === 'image' || req.resourceType() === 'media') media.add(req.url());
  });
  const sample = page.getByRole('article').filter({ hasText: game.name });
  const fallback = page.getByRole('article').filter({ hasText: 'Model Demo' });
  for (const path of ['/', '/your-games']) {
    await page.goto(path);
    await ready(page);
    await expectThumbnail(sample, thumbnail.url);
    await expectThumbnail(fallback, /^\/cover-\d+\.png$/);
    await expect(page.locator('video')).toHaveCount(0);
  }
  expect(media.has(thumbnail.url)).toBe(true);
  expect(media.has(cover.url)).toBe(false);
  if (game.media.clip) expect(media.has(game.media.clip.url)).toBe(false);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/compare?a=thumb-ok&b=glb-demo');
  await ready(page);
  await expectThumbnail(page.locator('.version').filter({ hasText: game.name }), thumbnail.url);
  await expectThumbnail(page.locator('.version').filter({ hasText: 'Model Demo' }), /^\/cover-\d+\.png$/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', cover.url);
  await page.getByRole('button', { name: 'Change Before game' }).click();
  const dialog = page.getByRole('dialog');
  await expectThumbnail(dialog.getByRole('listitem').filter({ hasText: game.slug }), thumbnail.url);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Change After branch/ }).click();
  await expectThumbnail(dialog, thumbnail.url);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: game.name, exact: true }).click();
  await expect(page.getByRole('region', { name: 'Game player' }).locator('img')).toHaveAttribute('src', cover.url);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', cover.url);
});

test('a failed update identifies where it stopped and keeps the last build playable', async ({ page }) => {
  await page.goto('/games/climb-phaser');
  await ready(page);
  await expect(page.getByRole('region', { name: 'Game build' })).toContainText(
    'Stopped while building the game and checking that it loads.'
  );
  await expect(page.getByRole('button', { name: 'Play now' })).toBeVisible();
});

test('owner sees build failures, fixes a refused publish and follows the accepted build', async ({ page, request }) => {
  await page.goto('/your-games');
  await ready(page);
  await expect(page.getByText('First build failed')).toBeVisible();
  await expect(page.getByText('Update failed')).toBeVisible();
  await accessible(page);
  const source: { game: GameDetail } = await (await request.get('/api/games/glb-demo')).json();
  const { game, submissions } = await publishing(page, source.game);
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  const repo = page.getByLabel('GitHub repository');
  const branch = page.getByLabel('Branch');
  await repo.fill('owner/game');
  await branch.fill('demo/v2');
  await page.getByRole('button', { name: 'Publish game' }).click();
  await expect(page.getByRole('alert').getByRole('listitem')).toHaveText(problems);
  await expect(repo).toHaveValue('owner/game');
  await expect(branch).toHaveValue('demo/v2');
  await accessible(page);
  await branch.clear();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL('/games/' + game.slug);
  expect(submissions).toEqual([{ repoUrl: 'owner/game', branch: 'demo/v2' }, { repoUrl: 'owner/game' }]);
  await expect(page.getByText('Building the game and checking that it loads')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play now' })).toBeVisible({ timeout: 8500 });
});
