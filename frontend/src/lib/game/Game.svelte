<script lang="ts">
  import type { GameDetail } from '$contracts/api';
  import Versions from './Versions.svelte';
  import About from './About.svelte';
  import Build from './Build.svelte';
  import Credits from './Credits.svelte';
  import Family from './Family.svelte';
  import Remix from './Remix.svelte';
  import Share from './Share.svelte';
  import Stage from './Stage.svelte';

  let { game }: { game: GameDetail } = $props();
  let live = $derived(game.state === 'LIVE');
  let selected = $state('');
  let branch = $derived(selected || game.branch);
  let canRemix = $derived(live && !game.viewer.isOwner);
  let dimensions = $derived(game.shape && game.shape !== 'any' ? game.shape : game.media.cover);
  let ratio = $derived(dimensions ? dimensions.width / dimensions.height : 4 / 3);
</script>

<div class={['game', { fixed: live && game.shape !== 'any' }]} style:--ratio={ratio}>
  <div class="play-area">
    {#if live}
      <Stage {game} {branch} />
      <Versions {game} {branch} choose={name => selected = name} />
    {:else}
      <Build {game} />
    {/if}
  </div>
  <div class="notes">
    <div class={{ summary: !canRemix }}>
      <div><Credits {game} /></div>
      <div class="actions">
        {#if canRemix}<Remix {game} />{/if}
        <Share name={game.name} />
      </div>
    </div>
    {#if live && game.viewer.isOwner}<Build {game} />{/if}
    <About {game} />
  </div>
  <Family slug={game.slug} />
</div>

<style>
  .game {
    --bar: 56px;
    --space: clamp(21px, 2vw, 34px);
    --gap: clamp(28px, 3vw, 50px);
    --sidebar: clamp(304px, 25vw, 435px);
    --available: max(194px, 100dvh - var(--bar) - var(--header) - var(--space) * 2);
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--sidebar);
    grid-template-rows: max-content auto;
    column-gap: var(--gap);
    width: calc(100% - 2 * var(--gutter));
    margin: var(--space) auto 64px;
    align-items: start;
  }
  .fixed { max-width: calc(max(250px, var(--available) * var(--ratio)) + var(--gap) + var(--sidebar)); }
  .notes { grid-row: 1 / 3; grid-column: 2; }
  .notes > .summary { margin-bottom: 20px; }
  .summary { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .summary .actions { margin: 0; }
  .actions { display: flex; gap: 11px; margin: 22px 0; min-height: 48px; }
  @media (min-width: 1600px) {
    .notes { padding-top: 8px; }
  }
  @media (max-width: 1024px) {
    .game { --sidebar: 272px; --gap: 24px; --bar: 50px; width: calc(100% - 44px); }
  }
  @media (max-height: 500px) {
    .game { --space: 12px; --bar: 46px; }
  }
  @media (max-width: 760px), (max-width: 930px) and (orientation: portrait) {
    .game {
      --bar: 48px; --space: 16px;
      --available: max(190px, 100dvh - var(--bar) - var(--header) - var(--space) * 2);
      width: calc(100% - var(--gutter) * 2); display: block;
    }
    .notes { margin-top: 23px; }
    .actions { margin-block: 17px; }
  }
</style>
