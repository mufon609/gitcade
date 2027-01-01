<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import ArrowDownWideNarrow from '@lucide/svelte/icons/arrow-down-wide-narrow';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Tag from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import type { GameKind, GameSort } from '$contracts/api';
  import { catalogPath, kinds, pageSize, sorts } from '#lib/catalog.ts';
  import { count, gamePath, product } from '#lib/site.ts';
  import { watchPreferences } from '#lib/home/preview.ts';
  import Hero from '#lib/home/Hero.svelte';
  import Card from '#lib/home/Card.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let choices = $derived(data.choices);
  let pages = $derived(Math.ceil(data.total / pageSize));
  let autoplay = $state(false);
  let allowed = $derived(autoplay && !data.saveData);
  let paused = $state(false);
  let previewLabel = $derived(paused ? 'Play previews' : 'Pause previews');
  const categories = Object.keys(kinds) as GameKind[];
  onMount(() => watchPreferences(value => autoplay = value));

  function play(slug: string) {
    return goto(resolve(gamePath(slug)), { state: { play: slug } });
  }

  function filter(change: { sort: GameSort } | { tag: string }) {
    return goto(resolve(catalogPath({ ...choices, ...change, page: 1 })), {
      reset: false
    });
  }
</script>

<svelte:head>
  <title>{choices.q || 'Play and remix games'} · {product}</title>
  <meta name="description" content="Play free open-source browser games made with AI. Remix a game and make your own version." />
</svelte:head>

<div class="wrap catalog">
  {#if choices.q}
    <div class="results">
      <h1>Results for <bdi>{choices.q}</bdi></h1>
      <a class="icon" href={resolve(catalogPath({ ...choices, q: '', page: 1 }))} aria-label="Clear search"><X size={20} /></a>
    </div>
  {:else if choices.page === 1}
    <Hero games={data.games} total={data.total} {choices} {play} />
  {:else}
    <h1>{kinds[choices.kind]} · Page {choices.page}</h1>
  {/if}

  <div class="bar" data-sveltekit-reset={false}>
    <nav aria-label="Game type">
      {#each categories as kind (kind)}
        <a href={resolve(catalogPath({ ...choices, kind, page: 1 }))}
          aria-current={kind === choices.kind ? 'page' : undefined}>
          {kinds[kind]}
        </a>
      {/each}
    </nav>
    <div class="tools">
      {#if data.tags.length || choices.tag}
        <label class={['button', { selected: choices.tag }]}>
          <Tag size={16} /><span>{choices.tag || 'All tags'}</span><ChevronDown size={15} />
          <select aria-label="Filter by tag" value={choices.tag} onchange={e => filter({ tag: e.currentTarget.value })}>
            <option value="">All tags</option>
            {#if choices.tag && !data.tags.some(item => item.tag === choices.tag)}
              <option value={choices.tag}>{choices.tag}</option>
            {/if}
            {#each data.tags as item (item.tag)}
              <option value={item.tag}>{item.tag} ({item.count})</option>
            {/each}
          </select>
        </label>
      {/if}
      <label class="button">
        <ArrowDownWideNarrow size={17} /><span>{sorts[choices.sort]}</span><ChevronDown size={15} />
        <select aria-label="Sort games" value={choices.sort} onchange={e => filter({ sort: e.currentTarget.value as GameSort })}>
          {#each Object.entries(sorts) as [value, name] (value)}
            <option {value}>{name}</option>
          {/each}
        </select>
      </label>
      {#if allowed && data.games.some(game => game.media.clip)}
        <button class="icon" aria-label={previewLabel} title={previewLabel} onclick={() => paused = !paused}>
          {#if paused}<Play size={16} />{:else}<Pause size={16} fill="currentColor" />{/if}
        </button>
      {/if}
    </div>
  </div>

  {#if data.tagError}
    <div class="error" role="alert">{data.tagError} <button class="link" onclick={() => location.reload()}>Retry tags</button></div>
  {/if}
  <p class="sr" role="status">{count(data.total, 'game')} found</p>
  {#if data.games.length}
    <div class="games">
      {#each data.games as game, index (game.slug)}
        <Card {game} initial={index < 2} animate={allowed && !paused} {play} />
      {/each}
    </div>
  {:else}
    <div class="empty">
      <img src="/sprite.svg" width="52" height="47" alt="" />
      {#if catalogPath(choices) === '/'}
        <h2>No games yet</h2>
        <p class="muted">Games will appear here as soon as they’re playable.</p>
      {:else}
        <h2>No games found</h2>
        <p class="muted">Try a different search or change the filters.</p>
        <a href={resolve('/')} class="button">Show all games</a>
      {/if}
    </div>
  {/if}
  {#if pages > 1 && choices.page <= pages}
    <nav class="pages" aria-label="Game pages">
      {#if choices.page > 1}
        <a href={resolve(catalogPath({ ...choices, page: choices.page - 1 }))} class="button">
          <ChevronLeft size={16} /> Previous
        </a>
      {/if}
      <span>Page {choices.page} of {pages}</span>
      {#if choices.page < pages}
        <a href={resolve(catalogPath({ ...choices, page: choices.page + 1 }))} class="button">
          Next <ChevronRight size={16} />
        </a>
      {/if}
    </nav>
  {/if}
</div>

<style>
  .catalog { padding: 28px 0 70px; }
  .results, .bar, .tools, nav { display: flex; align-items: center; }
  .results { gap: 18px; margin-top: 18px; }
  .results bdi { color: var(--green); }
  .results h1 { min-width: 0; font-size: clamp(24px, 3vw, 40px); }
  .bar { justify-content: space-between; flex-wrap: wrap; gap: 16px; margin: 29px 0 22px; }
  nav { gap: clamp(20px, 2.3vw, 38px); }
  .bar a {
    display: inline-flex; align-items: center; position: relative; height: 44px;
    color: var(--muted); font-size: 16px; font-weight: 570; letter-spacing: -.02em;
  }
  .bar a:hover { color: var(--ink); }
  .bar a[aria-current] { color: var(--green); font-weight: 660; }
  .bar a[aria-current]::after {
    content: ''; position: absolute; inset: auto 0 -1px; height: 3px; border-radius: 3px;
    background: var(--green);
  }
  .tools { gap: 10px; }
  .tools .icon, label.button { min-height: 38px; border-radius: 10px; color: #dfdee9; }
  .tools .icon { min-width: 38px; }
  label.button {
    position: relative; gap: 9px; font-size: 13px; font-weight: 500; cursor: pointer;
    padding-inline: 13px 11px;
  }
  label.button:hover { border-color: #515165; }
  label.button.selected { color: var(--green); border-color: #9fd45999; }
  label.button:focus-within { outline: 2px solid var(--green); outline-offset: 3px; }
  label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 12em; }
  label :global(svg:last-of-type) { margin-left: 3px; color: var(--muted); }
  select { position: absolute; inset: 0; width: 100%; opacity: 0; background: var(--plate); }
  .games { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 31px clamp(16px, 1.6vw, 26px); }
  .empty { text-align: center; padding: 56px 0; }
  .empty p { margin: 10px 0 22px; }
  .empty img { margin: 0 auto 18px; }
  .error { margin-bottom: 16px; }
  .pages { justify-content: center; margin-top: 42px; font-size: 14px; }
  @media (max-width: 1050px) {
    .games { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .bar a { font-size: 15px; }
  }
  @media (max-width: 760px) {
    .games { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 23px 14px; }
    .catalog { padding-top: 16px; }
    .bar { margin: 17px 0; gap: 14px; }
    .tools { gap: 7px; max-width: 100%; }
    label.button { gap: 6px; padding-inline: 10px; min-width: 0; }
    label span { max-width: 25vw; }
    .pages { gap: 10px; font-size: 12px; }
    .pages a { padding-inline: 9px; font-size: 12px; }
  }
  @media (max-width: 640px) {
    .bar nav { justify-content: space-between; width: 100%; gap: 6px; border-bottom: 1px solid var(--edge); }
    .bar a { font-size: 14px; }
    .tools { width: 100%; }
    .tools .icon { margin-left: auto; }
    label.button { font-size: 12px; }
  }
  @media (max-height: 470px) {
    .catalog { padding-top: 12px; }
    .bar { margin: 12px 0; }
  }
</style>
