<script lang="ts">
  import { page } from '$app/state';
  import Game from '#lib/game/Game.svelte';
  import { product, webLink, coverArt } from '#lib/site.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let game = $derived(data.game);
  let picture = $derived(webLink(game.media.cover?.url) || webLink(game.media.icon?.url));
</script>

<svelte:head>
  <title>{game.name} · {product}</title>
  <meta name="description" content={game.description} />
  <meta property="og:title" content={game.name} />
  <meta property="og:description" content={game.description} />
  <meta property="og:site_name" content={product} />
  <meta property="og:type" content="website" />
  <meta property="og:url" content={page.url.origin + page.url.pathname} />
  <meta property="og:image" content={picture || page.url.origin + coverArt(game.slug)} />
  <meta name="twitter:card" content="summary_large_image" />
</svelte:head>

{#key game.slug}
  <Game {game} />
{/key}
