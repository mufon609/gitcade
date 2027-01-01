<script lang="ts">
  import { getAbortSignal, onMount } from 'svelte';
  import Search from '@lucide/svelte/icons/search';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { GameList, GameDetail } from '$contracts/api';
  import { authorNames } from '#lib/site.ts';
  import { request, message } from '#lib/api.ts';
  import Cover from '#lib/Cover.svelte';
  import type { Choice } from './choices';

  let { other, branches, choose }: {
    other?: GameDetail;
    branches: (game: GameDetail) => void;
    choose: (choice: Choice) => void;
  } = $props();
  let input: HTMLInputElement;
  let query = $state('');
  let offset = $state(0);
  let result = $state<GameList>();
  let failure = $state('');
  let retry = $state(0);
  const limit = 10;

  onMount(() => input.focus());

  $effect(() => {
    const signal = getAbortSignal();
    const params = new URLSearchParams({ q: query.trim(), limit: String(limit), offset: String(offset) });
    result = undefined;
    failure = '';
    const timer = setTimeout(async () => {
      try {
        const list = await request<GameList>('/api/games?' + params, { signal });
        if (!signal.aborted) result = list;
      } catch (reason) {
        if (!signal.aborted) failure = message(reason);
      }
    }, !retry && query ? 200 : 0);
    return () => clearTimeout(timer);
  });
</script>

<label class="field">
  <Search size={19} />
  <input type="search" aria-label="Find a game" placeholder="Search games" maxlength="80"
    bind:this={input} bind:value={query} oninput={() => { offset = 0; retry = 0; }} />
</label>
{#if other}
  <button class="branch" onclick={() => branches(other)}>
    <GitBranch size={17} />Another branch of {other.name}
  </button>
{/if}
{#if failure}
  <p class="error" role="alert">{failure} <button class="link" onclick={() => retry++}>Try again</button></p>
{:else if !result}
  <p class="muted" role="status">Finding games…</p>
{:else if !result.games.length}
  <p class="muted" role="status">No games found. Try a different name or tag.</p>
{:else}
  <ul>
    {#each result.games as game (game.slug)}
      <li>
        <button class="result" onclick={() => choose({ slug: game.slug })}>
          <span class="thumb"><Cover {game} /></span>
          <span>{game.name}<small>{authorNames(game.authors)} · {game.slug}</small></span>
          <ChevronRight size={16} />
        </button>
      </li>
    {/each}
  </ul>
  {#if result.total > limit}
    <div class="more">
      <button class="button" disabled={!offset} onclick={() => offset -= limit}>Previous</button>
      <button class="button" disabled={offset + limit >= result.total} onclick={() => offset += limit}>Next</button>
    </div>
  {/if}
{/if}

<style>
  .branch, .result { display: flex; align-items: center; gap: 11px; width: 100%; text-align: left; font-size: 14px; font-weight: 600; }
  .branch { color: var(--green); padding: 14px 0 4px; }
  .branch:hover { text-decoration: underline; }
  p { padding-top: 18px; }
  ul { list-style: none; padding: 5px; margin: 12px -5px 0; max-height: 45dvh; overflow: auto; }
  li + li { border-top: 1px solid var(--edge); }
  .result { padding: 11px 3px; }
  .result:hover { color: var(--green); }
  .result :global(svg:last-child) { margin-left: auto; }
  .thumb { overflow: hidden; border-radius: 7px; height: 42px; flex: 0 0 61px; object-fit: cover; }
  small { display: block; font-size: 12px; color: var(--muted); font-weight: 430; }
  .more { display: flex; justify-content: space-between; margin-top: 12px; }
</style>
