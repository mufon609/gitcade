import { onMount } from 'svelte';
import { refreshAll } from '$app/navigation';
import type { OwnGame, BuildStatus } from '$contracts/api';
import { message } from '#lib/api.ts';
import { buildStatus } from './build';

// One watcher per game. Only the owner's detail page needs logs for a past failure.
export function watchBuild(game: () => OwnGame, loadFailure?: () => boolean) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const latest = $derived(game().update ?? game().state);
  const status = $state<{
    details?: BuildStatus;
    checking: boolean;
    failure: string;
    success: boolean;
  }>({ checking: false, failure: '', success: false });

  onMount(() => {
    if (latest === 'BUILDING' || (loadFailure?.() && latest === 'FAILED')) poll();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  async function poll() {
    if (controller.signal.aborted || status.checking) return;
    status.checking = true;
    status.failure = '';
    try {
      const result = await buildStatus(game().slug, controller.signal);
      if (controller.signal.aborted) return;
      const previous = status.details?.state ?? latest;
      status.details = result;
      if (result.state === 'BUILDING') {
        timer = setTimeout(poll, 3000);
      } else if (result.state !== previous) {
        status.success = result.state === 'LIVE';
        await refreshAll();
      }
    } catch (reason) {
      if (!controller.signal.aborted) status.failure = message(reason);
    } finally {
      status.checking = false;
    }
  }

  function start() {
    status.success = false;
    status.details = { state: 'BUILDING', stage: null, logs: null };
    poll();
  }

  return {
    status, start, poll,
    get state() { return status.details?.state ?? latest; }
  };
}
