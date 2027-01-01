<script lang="ts">
  import { getAbortSignal } from 'svelte';
  import type { Branch, GameDetail } from '$contracts/api';
  import { request, message } from '#lib/api.ts';
  import { gameApi } from '#lib/site.ts';

  let { game, branch, choose }: {
    game: GameDetail;
    branch: string;
    choose: (name: string, replace?: boolean) => void;
  } = $props();
  let branches = $derived(game.branches);
  let versions = $derived(branches.filter(item => item.playable));
  let failure = $state('');

  // Build status handles the published version. Other branches can finish independently.
  $effect(() => {
    if (failure || !branches.some(item => !item.primary && item.state === 'BUILDING')) return;
    const signal = getAbortSignal();
    const timer = setTimeout(async () => {
      try {
        const result = await request<{ branches: Branch[] }>(gameApi(game.slug) + '/branches', { signal });
        if (!signal.aborted) branches = result.branches;
      } catch (reason) {
        if (!signal.aborted) failure = message(reason);
      }
    }, 3000);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (branch !== game.branch && !versions.some(item => item.name === branch)) choose(game.branch, true);
  });
</script>

{#if versions.length > 1}
  <label>
    Playable version
    <select value={branch} onchange={event => choose(event.currentTarget.value)}>
      {#each versions as version (version.name)}
        <option value={version.name}>{version.name}{version.primary ? ' (published)' : ''}</option>
      {/each}
    </select>
    <small>Changing versions restarts the game.</small>
  </label>
{/if}
{#if failure}
  <p class="error" role="alert">{failure} <button class="link" onclick={() => failure = ''}>Retry versions</button></p>
{/if}

<style>
  label { display: flex; flex-wrap: wrap; gap: 8px 15px; align-items: center; font-size: 14px; margin-top: 16px; }
  small { color: var(--muted); font-size: 13px; }
  select {
    background: var(--plate); border: 1px solid var(--edge); font-size: 14px;
    border-radius: 9px; padding: 8px; max-width: 100%;
  }
</style>
