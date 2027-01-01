<script lang="ts">
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import type { GameDetail } from '$contracts/api';
  import { webLink } from '#lib/site.ts';
  import { describeStage } from './build';
  import { watchBuild } from './watchBuild.svelte';
  import Update from './Update.svelte';

  let { game }: { game: GameDetail } = $props();
  const build = watchBuild(() => game, () => game.viewer.isOwner);
  let live = $derived(game.state === 'LIVE');
  let building = $derived(build.state === 'BUILDING');
  let failed = $derived(build.state === 'FAILED');
  let details = $derived(build.status.details);
  let repo = $derived(webLink(game.repoUrl));
</script>

<section class={{ first: !live, building, failed }} aria-label="Game build">
  <div role="status">
    {#if building}
      <h2><LoaderCircle class="spin" size={22} />{live ? 'Building your update' : 'Building the first version'}</h2>
      {#if details?.stage}<p class="stage">{describeStage(details.stage)}</p>{/if}
      <p>Usually takes one to three minutes. You can come back to this page anytime.</p>
    {:else if failed}
      <h2 class="error"><CircleAlert size={21} />{live ? 'Update failed' : 'First build failed'}</h2>
      {#if !live}<p>There’s no playable version yet.</p>{/if}
      {#if details?.stage}<p class="stage">{describeStage(details.stage)}</p>{/if}
    {:else if build.status.success}
      <p class="stage">Your new build is live. Start a new session to play it.</p>
    {/if}
    {#if live && (building || failed)}<p>Players still get the last working version.</p>{/if}
  </div>
  {#if failed && game.viewer.isOwner && details}
    <details>
      <summary>Build output</summary>
      <textarea readonly aria-label="Build output" value={details.logs || 'No output was recorded.'}></textarea>
    </details>
  {/if}
  {#if build.status.failure}
    <p class="error" role="alert">{build.status.failure}
      {#if building || (failed && !details)}
        <button class="link" onclick={build.poll}>Retry status</button>
      {/if}
    </p>
  {/if}
  {#if game.viewer.isOwner && !building}
    {#if game.remixOf}
      <h2>{failed ? 'Fix your copy' : 'Make it yours'}</h2>
      <p>Open {#if repo}<a href={repo} rel="external noreferrer" class="link" target="_blank">{game.repoUrl}</a>{:else}{game.repoUrl}{/if}
        with your AI. Push your changes to <strong>{game.branch}</strong> on GitHub, then bring in the latest code here.</p>
    {/if}
    <div class="update"><Update {game} disabled={build.status.checking} onbuild={build.start} /></div>
  {/if}
</section>

<style>
  section { margin-block: 22px; font-size: 14px; }
  .first {
    display: grid; align-content: center; min-height: min(440px, 58vh);
    background: var(--plate); border: 1px solid var(--edge); border-radius: 17px;
    margin: 0; padding: clamp(20px, 4vw, 56px);
    grid-template-columns: minmax(0,1fr);
  }
  .first.building {
    --scene: clamp(175px, 23vw, 320px);
    position: relative; overflow: hidden; isolation: isolate;
    align-content: end; background: #19162e;
    padding-top: calc(var(--scene) * .69);
  }
  .first.building::before {
    content: ''; position: absolute; inset: 0 0 auto; z-index: -1; height: var(--scene);
    background: url('/valley.webp') 78% 30% / cover;
    mask-image: linear-gradient(black 35%, transparent);
    image-rendering: pixelated;
  }
  @media (max-width: 760px), (max-height: 470px) {
    .first.building { min-height: 0; }
    .first.building h2 { font-size: 20px; }
  }
  .first.building :global(svg) { color: var(--green); }
  section:not(.first) { padding: 20px 0; border-block: 1px solid var(--edge); }
  section:not(.first) h2:first-child { margin-top: 0; }
  h2 { display: flex; align-items: center; gap: 10px; font-size: 18px; margin-top: 12px; }
  .first h2 { font-size: 24px; }
  p { margin: 10px 0; color: #cdccda; }
  p.stage { color: var(--green); }
  .failed p.stage { color: #e5e3ef; }
  p.error { color: var(--error); }
  details { margin-bottom: 16px; }
  summary { cursor: pointer; color: var(--green); padding-block: 5px; }
  textarea { display: block; width: 100%; height: 15em; color: var(--ink); border: 0; white-space: pre-wrap; background: #09090c; padding: 16px; font-size: 13px; max-height: 300px; overflow: auto; }
  .update { margin-top: 10px; justify-self: start; }
  section:not(.first) .update { width: 100%; margin-top: 0; }
</style>
