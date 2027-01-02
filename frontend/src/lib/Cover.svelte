<script lang="ts">
  import type { GameCard } from '$contracts/api';
  import { webLink } from './site';

  let { game, eager = false }: {
    game: GameCard;
    eager?: boolean;
  } = $props();
  let image = $derived(webLink(game.media.cover?.url));
  let broken = $state('');

  function artwork(slug: string) {
    let sum = 0;
    for (const char of slug) sum += char.charCodeAt(0);
    return `/cover-${sum % 3}.png`;
  }
</script>

{#if image && image !== broken}
  <img src={image} alt="" loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : 'auto'}
    onerror={() => broken = image ?? ''} />
{:else}
  <img class="artwork" src={artwork(game.slug)} alt="No gameplay preview available"
    loading={eager ? 'eager' : 'lazy'} />
{/if}

<style>
  img { width: 100%; height: 100%; object-fit: inherit; }
  .artwork { object-fit: cover; image-rendering: pixelated; }
</style>
