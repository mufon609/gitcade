<script lang="ts">
  import { resolve } from '$app/paths';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { OwnGame } from '$contracts/api';
  import { gamePath, count } from '#lib/site.ts';
  import GameImage from '#lib/GameImage.svelte';
  import Update from './Update.svelte';
  import { describeStage } from './build';
  import { watchBuild } from './watchBuild.svelte';

  let { game }: { game: OwnGame } = $props();
  const build = watchBuild(() => game);
  let live = $derived(game.state === 'LIVE');
  let failed = $derived(build.state === 'FAILED');
  let building = $derived(build.state === 'BUILDING');
  let stage = $derived(describeStage(build.status.details?.stage ?? null));
</script>

<article class={{ failed }} aria-label={game.name}>
  <a href={resolve(gamePath(game.slug))}>
    <div class="thumbnail"><GameImage {game} kind="thumbnail" /></div>
    <div>
      <h2>{game.name}<ChevronRight size={17} /></h2>
      <p class="muted">{game.remixOf ? 'Remix' : 'Original'} · {count(game.plays, 'play')}</p>
    </div>
  </a>
  <div class="status">
    <div role="status">
      {#if failed}
        <strong><CircleAlert size={18} />{live ? 'Update failed' : 'First build failed'}</strong>
        <p>{live ? 'Last working version is playable.' : 'Open the game to see build output.'}</p>
      {:else if building}
        <strong class="building"><LoaderCircle size={18} />{live ? 'Building update' : 'Building first version'}</strong>
        {#if live}<p>Last working version is playable.</p>{/if}
        {#if stage}<p>{stage}</p>{/if}
      {:else}
        <strong><CircleCheck size={18} />Playable</strong>
      {/if}
    </div>
    {#if build.status.failure}
      <p class="error" role="alert">{build.status.failure} <button class="link" onclick={build.poll}>Retry status</button></p>
    {/if}
  </div>
  <div class="action">
    <Update {game} disabled={building || build.status.checking} onbuild={build.start} />
  </div>
</article>

<style>
  article {
    display: grid; align-items: center; gap: 24px;
    grid-template-columns: minmax(0, 1.6fr) minmax(190px, 1fr) 224px;
    background: var(--plate); border-radius: 16px; border: 1px solid var(--edge);
    padding: 17px 24px 17px 17px;
  }
  .failed { border-color: #6a4147; background: linear-gradient(105deg, #281d26, var(--plate) 68%); }
  a { display: flex; gap: 20px; align-items: center; }
  .thumbnail { flex: 0 0 clamp(104px, 10vw, 146px); border-radius: 10px; }
  h2 { font-size: clamp(16px, 1.45vw, 20px); line-height: 1.35; }
  h2 :global(svg) { margin-left: 3px; color: var(--muted); }
  a:hover h2 { color: var(--green); }
  p { color: var(--muted); font-size: 13px; margin-top: 5px; }
  strong { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 620; color: var(--green); }
  .building { color: #ceb7ff; }
  .failed strong, .error { color: var(--error); }
  .action :global(button) { background: #24242f; border-color: #434352; }
  .action :global(button:active:enabled) { transform: none; }
  @media (max-width: 980px) {
    article { padding: 15px; gap: 16px; grid-template-columns: minmax(0,1fr) 216px; }
    a { gap: 14px; }
    .action { grid-column: 2; grid-row: 1 / 3; }
    .status p { margin: 4px 0 0; }
  }
  @media (max-width: 660px) {
    article { grid-template-columns: minmax(0,1fr); gap: 14px; }
    .thumbnail { flex-basis: 88px; }
    .action { grid-column: 1; grid-row: auto; }
    .status p { font-size: 12px; }
  }
</style>
