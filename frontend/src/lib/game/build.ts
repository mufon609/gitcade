import type { BuildStatus } from '$contracts/api';
import { request } from '#lib/api.ts';
import { gameApi } from '#lib/site.ts';

export function describeStage(stage: string | null, failed = false) {
  function activity(text: string) {
    return failed ? `Stopped while ${text.toLowerCase()}.` : text;
  }

  switch (stage) {
    case null: return '';
    case 'queued': return activity('Waiting for a turn');
    case 'clone+install': return activity('Fetching the code and installing packages');
    case 'manifest': return activity('Reading game.json');
    case 'validate+build':
    case 'build+headless': return activity('Building the game and checking that it loads');
    case 'upload': return activity('Putting the game online');
    case 'done': return failed ? 'Stopped at the end of the build.' : 'Build complete';
    default: return 'Something went wrong on our end. Trying again may help.';
  }
}

export function buildStatus(slug: string, signal: AbortSignal) {
  return request<BuildStatus>(gameApi(slug) + '/build-status', { signal });
}
