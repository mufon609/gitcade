<script lang="ts">
  import { resolve } from '$app/paths';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import Play from '@lucide/svelte/icons/play';
  import type { GameCard } from '$contracts/api';
  import Cover from '#lib/Cover.svelte';
  import { authorNames, count, gamePath, webLink } from '#lib/site.ts';
  import { preview } from './preview';

  let { game, initial, animate, play }: {
    game: GameCard;
    initial: boolean;
    animate: boolean;
    play: (slug: string) => void;
  } = $props();
  let near = $state(false);
  let clip = $derived(webLink(game.media.clip?.url));
  let picture = $derived(game.media.cover ?? game.media.clip);
  let portrait = $derived(picture && picture.width < picture.height);

  // Render the first mobile row on the server, then fetch stills just before they scroll in.
  function reveal(node: HTMLElement) {
    if (initial || near) return;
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
  <div class={['preview', { portrait }]} {@attach reveal}>
    {#if initial || near || !game.media.cover}<Cover {game} />{/if}
    {#if animate && (initial || near) && clip}
      {#key clip}
        <video {@attach preview(clip)} preload="none" muted loop playsinline aria-hidden="true"
          onplaying={event => event.currentTarget.classList.add('playing')}
          onerror={event => event.currentTarget.classList.remove('playing')}></video>
      {/key}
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
  article { position: relative; container-type: inline-size; min-width: 0; }
  .preview {
    aspect-ratio: 1.6;
    position: relative;
    border-radius: 15px;
    overflow: hidden;
    object-fit: cover;
    background: #1d1c2c;
  }
  .portrait { object-fit: contain; background: radial-gradient(ellipse at center, #58343d, #1c1524); }
  .preview::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit;
    box-shadow: inset 0 0 0 1px #ffffff1a;
    background: linear-gradient(0deg,#06061540,transparent 34%);
  }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: inherit; opacity: 0; transition: opacity .32s; }
  video:global(.playing) { opacity: 1; }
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
  h2 a { transition: color .15s; }
  button {
    position: absolute; right: 12px; top: calc(62.5cqw - 54px);
    background: #10101ac9; backdrop-filter: blur(10px);
    border: 1px solid #ffffff45;
    width: 42px; height: 42px;
    display: grid; place-items: center;
    padding-left: 2px; color: white; border-radius: 50%;
    transition: background .18s, color .18s, transform .18s;
  }
  article:has(h2 a:hover) h2 { color: var(--green); }
  button:hover, button:focus-visible { background: var(--green); color: #101019; transform: scale(1.08); }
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
    .preview { border-radius: 11px; }
    button { right: 6px; width: 36px; height: 36px; top: calc(62.5cqw - 42px); }
    .badge { font-size: 10px; padding: 4px 6px; top: 6px; left: 6px; }
    .info, .parent { font-size: 12px; }
    h2 { margin-top: 9px; font-size: 15px; }
  }
</style>
