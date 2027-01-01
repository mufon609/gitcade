<script lang="ts">
  import type { GameCard } from '$contracts/api';
  import { coverArt, webLink } from './site';

  let { game, eager = false }: { game: GameCard; eager?: boolean } = $props();
  let image = $derived(webLink(game.media.cover?.url));
  let broken = $state('');
</script>

{#if image && image !== broken}
  <img src={image} alt="" loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : 'auto'}
    onerror={() => broken = image ?? ''} />
{:else}
  <img class="art" src={coverArt(game.slug)} loading={eager ? 'eager' : 'lazy'} alt="No gameplay preview available" />
{/if}

<style>
  img { width: 100%; height: 100%; object-fit: inherit; }
  .art { object-fit: cover; image-rendering: pixelated; }
</style>
