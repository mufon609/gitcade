<script lang="ts">
  import { resolve } from '$app/paths';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import Play from '@lucide/svelte/icons/play';
  import type { GameCard } from '$contracts/api';
  import GameImage from '#lib/GameImage.svelte';
  import { authorNames, count, gamePath } from '#lib/site.ts';

  let { game, initial, play }: {
    game: GameCard;
    initial: boolean;
    play: (slug: string) => void;
  } = $props();
  let near = $state(false);

  // Render the first mobile row on the server. Defer larger uploads until they are near the viewport.
  function reveal(node: HTMLElement) {
    if (initial || near || !game.media.thumbnail) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      near = true;
      observer.disconnect();
    }, { rootMargin: '96px' });
    observer.observe(node);
    return () => observer.disconnect();
  }
</script>

<article>
  <div class="thumbnail" {@attach reveal}>
    {#if initial || near || !game.media.thumbnail}
      <GameImage {game} kind="thumbnail" />
    {/if}
    {#if game.remixOf}
      <span class="badge"><GitFork size={14} strokeWidth={2.4} /> Remix</span>
    {/if}
  </div>
  <h2><a href={resolve(gamePath(game.slug))}>{game.name}</a></h2>
  <button aria-label={'Play ' + game.name} onclick={() => play(game.slug)}>
    <Play size={18} fill="currentColor" />
  </button>
  <div class="info">
    {authorNames(game.authors)} <span>{count(game.plays, 'play')}</span>
  </div>
  {#if game.remixOf}
    <div class="parent">From <a href={resolve(gamePath(game.remixOf.slug))}>{game.remixOf.name}</a></div>
  {/if}
</article>

<style>
  article {
    position: relative; container-type: inline-size; min-width: 0;
    display: grid; grid-template-columns: minmax(0, 1fr); align-content: start;
  }
  .thumbnail, button { grid-area: 1 / 1; }
  .thumbnail {
    position: relative;
    border-radius: 15px;
    background: #1d1c2c;
  }
  .thumbnail::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit;
    box-shadow: inset 0 0 0 1px #ffffff1a;
    background: linear-gradient(0deg,#06061540,transparent 34%);
  }
  .badge {
    position: absolute; top: 10px; left: 10px; border-radius: 7px;
    background: #100e1bef; font-size: 11px; line-height: 1; font-weight: 620;
    display: flex; align-items: center; gap: 5px; padding: 6px 8px;
  }
  .badge :global(svg) { color: var(--green); }
  h2 { margin-top: 13px; font-size: clamp(16px, 6cqw, 20px); line-height: 1.32; letter-spacing: -.032em; }
  h2 a::after { content: ''; position: absolute; inset: 0; border-radius: 15px; }
  h2 a:focus-visible { outline: none; }
  h2 a:focus-visible::after { outline: 3px solid var(--green); outline-offset: 5px; }
  button {
    position: relative; place-self: end; margin: 0 12px 12px 0;
    background: #10101ac9; backdrop-filter: blur(10px);
    border: 1px solid #ffffff45;
    width: 42px; height: 42px;
    display: grid; place-items: center;
    padding-left: 2px; color: white; border-radius: 50%;
  }
  article:has(h2 a:hover) h2 { color: var(--green); }
  button:hover, button:focus-visible { background: var(--green); color: #101019; }
  .info, .parent { font-size: 13px; color: var(--muted); margin-top: 5px; }
  /* A wrapped count puts the separator outside the visible line. */
  .info { display: flex; flex-wrap: wrap; column-gap: 16px; overflow: hidden; }
  .info span { white-space: nowrap; position: relative; }
  .info span::before {
    content: ''; position: absolute; left: -10px; top: calc(50% - 1px);
    width: 3px; height: 3px; background: currentColor; border-radius: 50%;
  }
  .parent { margin-top: 2px; }
  .parent a { position: relative; color: #d4cfe4; }
  .parent a:hover { text-decoration: underline; }
  @container (max-width: 200px) {
    .thumbnail { border-radius: 11px; }
    button { margin: 0 6px 6px 0; width: 36px; height: 36px; }
    .badge { font-size: 10px; padding: 4px 6px; top: 6px; left: 6px; }
    .info, .parent { font-size: 12px; }
    h2 { margin-top: 9px; font-size: 15px; }
  }
</style>
