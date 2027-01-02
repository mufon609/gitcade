import { expect, test } from '@playwright/test';
import type { GameDetail } from '$contracts/api';
import { publishing, problems } from '../mocks/publishing';
import { accessible, ready } from './checks';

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
