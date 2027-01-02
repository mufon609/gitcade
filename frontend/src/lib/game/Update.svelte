<script lang="ts">
  import { onDestroy } from 'svelte';
  import CloudDownload from '@lucide/svelte/icons/cloud-download';
  import type { OwnGame, GameDetail } from '$contracts/api';
  import { post, request } from '#lib/api.ts';
  import { gameApi } from '#lib/site.ts';
  import Problems from '#lib/publish/Problems.svelte';

  let { game, disabled, onbuild }: {
    game: OwnGame | GameDetail;
    disabled: boolean;
    onbuild: () => void;
  } = $props();

  let busy = $state(false);
  let failure = $state<unknown>();
  const controller = new AbortController();
  onDestroy(() => controller.abort());

  async function update() {
    busy = true;
    failure = undefined;
    try {
      const { repoUrl, branch } = 'repoUrl' in game ? game :
        (await request<{ game: GameDetail }>(gameApi(game.slug), { signal: controller.signal })).game;
      if (controller.signal.aborted) return;
      await post<{ slug: string }>('/api/publish', { repoUrl, branch });
      if (!controller.signal.aborted) onbuild();
    } catch (reason) {
      if (!controller.signal.aborted) failure = reason;
    } finally {
      busy = false;
    }
  }
</script>

<button class="button" disabled={disabled || busy} onclick={update}>
  <CloudDownload size={18} />{busy ? 'Requesting build…' : 'Bring in latest code'}
</button>
{#if failure}
  <div><Problems reason={failure} /></div>
{/if}

<style>
  button { width: 100%; }
  div { margin-top: 12px; }
</style>
