<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Search from '@lucide/svelte/icons/search';
  import type { Branch, GameDetail } from '$contracts/api';
  import { request, message } from '#lib/api.ts';
  import { gameApi } from '#lib/site.ts';
  import GameImage from '#lib/GameImage.svelte';
  import type { Choice } from './choices';

  let { game, choose }: { game: GameDetail; choose: (choice: Choice) => void } = $props();
  let input: HTMLInputElement;
  let query = $state('');
  let all = $state<Branch[]>();
  let loading = $state(false);
  let failure = $state('');
  let matches = $derived((all ?? game.branches).filter(branch =>
    branch.name.toLowerCase().includes(query.trim().toLowerCase())));
  const controller = new AbortController();
  onMount(() => input.focus());
  onDestroy(() => controller.abort());

  async function loadRepo() {
    loading = true;
    failure = '';
    try {
      const data = await request<{ branches: Branch[] }>(gameApi(game.slug) + '/branches?repo=1',
        { signal: controller.signal });
      all = data.branches;
    } catch (reason) {
      if (!controller.signal.aborted) failure = message(reason);
    } finally {
      loading = false;
    }
  }
</script>

<h3><span class="thumbnail"><GameImage {game} kind="thumbnail" /></span>{game.name}</h3>
<label class="field">
  <Search size={19} />
  <input bind:this={input} bind:value={query} type="search" aria-label="Find a branch" placeholder="Search branches" />
</label>
<ul>
  {#each matches as branch (branch.name)}
    <li>
      <button onclick={() => choose({ slug: game.slug, branch: branch.name })}>
        <GitBranch size={17} />{branch.name}
        <small>
          {branch.primary ? 'Published · ' : ''}{branch.playable ? 'Playable' : 'Not playable'}
        </small>
      </button>
    </li>
  {:else}
    <li class="muted"><span role="status">No matching branches.</span></li>
  {/each}
</ul>
{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if !all}
  <button class="button" disabled={loading} onclick={loadRepo}>
    {loading ? 'Checking GitHub…' : 'Find more branches on GitHub'}
  </button>
  <p class="muted">You can compare code on branches without a playable build.</p>
{/if}

<style>
  h3 { display: flex; align-items: center; gap: 11px; margin-bottom: 14px; }
  .thumbnail { flex: 0 0 61px; border-radius: 7px; }
  ul { list-style: none; padding: 5px; margin: 12px -5px; max-height: 38dvh; overflow: auto; }
  li button { width: 100%; padding: 12px 0; display: flex; gap: 9px; align-items: center; text-align: left; font-size: 14px; }
  li button:hover { color: var(--green); }
  small { color: var(--muted); margin-left: auto; text-align: right; }
  p { margin: 10px 0; font-size: 13px; }
</style>
