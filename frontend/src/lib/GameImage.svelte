<script lang="ts">
  import type { GameCard } from '$contracts/api';
  import { webLink } from './site';

  let { game, kind }: {
    game: GameCard;
    kind: 'thumbnail' | 'cover';
  } = $props();
  let image = $derived(webLink(game.media[kind]?.url));
  let broken = $state<string>();
  let cover = $derived(kind === 'cover');

  function artwork(slug: string) {
    let sum = 0;
    for (const char of slug) sum += char.charCodeAt(0);
    return `/cover-${sum % 3}.png`;
  }
</script>

{#if image && image !== broken}
  <img src={image} alt="" loading={cover ? 'eager' : 'lazy'} fetchpriority={cover ? 'high' : 'auto'}
    onerror={() => broken = image} />
{:else}
  <img class="artwork" src={artwork(game.slug)} alt={cover ? 'No gameplay preview available' : ''}
    loading={cover ? 'eager' : 'lazy'} />
{/if}

<style>
  img { width: 100%; height: 100%; object-fit: inherit; }
  .artwork { object-fit: cover; image-rendering: pixelated; }
</style>
