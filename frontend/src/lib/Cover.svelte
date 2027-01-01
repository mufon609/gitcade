<script lang="ts">
  import ImageOff from '@lucide/svelte/icons/image-off';
  import type { GameCard } from '$contracts/api';
  import { webLink } from './site';

  let { game, eager = false, poster = false }: {
    game: GameCard;
    eager?: boolean;
    poster?: boolean;
  } = $props();
  let image = $derived(webLink(game.media.cover?.url));
  let broken = $state('');
</script>

{#if image && image !== broken}
  <img src={image} alt="" loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : 'auto'}
    onerror={() => broken = image ?? ''} />
{:else}
  <span class={['missing', { poster }]} role="img" aria-label="No gameplay preview available">
    <span><ImageOff strokeWidth={1.6} /><span>No preview</span></span>
  </span>
{/if}

<style>
  img, .missing { width: 100%; height: 100%; object-fit: inherit; }
  .missing {
    container-type: size;
    display: grid; place-items: center;
    background:
      radial-gradient(#a895ed21 1px, transparent 1px) center / 16px 16px,
      radial-gradient(ellipse at center, #302a47, #1b192c);
    color: #d3cce7;
  }
  .missing > span {
    font-size: clamp(12px, 5cqw, 16px); font-weight: 550;
    display: flex; flex-direction: column; align-items: center; gap: 10px;
  }
  .missing :global(svg) { width: clamp(20px, 11cqw, 45px); height: auto; color: #b9a7ef; }
  .poster > span { transform: translateY(-82px); color: white; }
  @container (height < 330px) {
    .poster > span { transform: translateY(-54px); flex-direction: row; font-size: 13px; }
    .poster :global(svg) { width: 19px; }
  }
  @container (width < 210px) {
    .missing:not(.poster) > span { flex-direction: row; gap: 6px; }
  }
  @container (width < 124px) {
    .missing:not(.poster) span span { display: none; }
  }
</style>
