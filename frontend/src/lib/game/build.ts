import type { BuildStatus } from '$contracts/api';
import { request } from '#lib/api.ts';
import { gameApi } from '#lib/site.ts';

export function describeStage(stage: string | null) {
  switch (stage) {
    case null: return '';
    case 'queued': return 'Waiting for a turn';
    case 'clone+install': return 'Fetching the code and installing packages';
    case 'manifest': return 'Reading game.json';
    case 'validate+build':
    case 'build+headless': return 'Building the game and checking that it loads';
    case 'upload': return 'Putting the game online';
    case 'done': return 'Build complete';
    default: return 'Something went wrong on our end. Trying again may help.';
  }
}

export function buildStatus(slug: string, signal: AbortSignal) {
  return request<BuildStatus>(gameApi(slug) + '/build-status', { signal });
}
