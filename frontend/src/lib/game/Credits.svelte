<script lang="ts">
  import { resolve } from '$app/paths';
  import type { GameDetail } from '$contracts/api';
  import { gamePath, webLink, count } from '#lib/site.ts';

  let { game }: { game: GameDetail } = $props();
  let authors = $derived(game.authors.map(({ name, href }) => ({ name, href: webLink(href) })));
</script>

<h1>{game.name}</h1>
<p class="muted">
  By
  {#each authors as author, i (i)}
    {#if author.href}
      <a href={author.href} rel="external noreferrer" target="_blank">{author.name}</a>
    {:else}
      <span>{author.name}</span>
    {/if}{i < authors.length - 1 ? ', ' : ''}
  {:else}
    Unknown creator
  {/each}
  <span class="plays">{count(game.plays, 'play')}</span>
</p>
{#if game.remixOf}
  <p class="muted">Remixed from <a href={resolve(gamePath(game.remixOf.slug))}>{game.remixOf.name}</a></p>
{/if}

<style>
  h1 { font-size: clamp(28px, 2.6vw, 44px); letter-spacing: -.05em; }
  p { margin-top: 7px; font-size: 14px; }
  a, span:not(.plays) { color: #e0dfef; font-weight: 550; }
  a:hover { text-decoration: underline; color: var(--green); }
  .plays { white-space: nowrap; }
  .plays::before { content: '·'; margin-inline: 6px; }
</style>
