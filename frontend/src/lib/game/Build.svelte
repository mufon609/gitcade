<script lang="ts">
  import { onMount } from 'svelte';
  import { refreshAll } from '$app/navigation';
  import CloudDownload from '@lucide/svelte/icons/cloud-download';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import type { GameDetail, BuildStatus } from '$contracts/api';
  import { gameApi, webLink } from '#lib/site.ts';
  import { message, request, post } from '#lib/api.ts';

  let { game }: { game: GameDetail } = $props();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let live = $derived(game.state === 'LIVE');
  let latest = $derived(live ? game.update : game.state);
  let details = $state<BuildStatus>();
  let building = $derived((details?.state ?? latest) === 'BUILDING');
  let failed = $derived((details?.state ?? latest) === 'FAILED');
  let failure = $state('');
  let publishing = $state(false);
  let checking = $state(false);
  let repo = $derived(webLink(game.repoUrl));
  let success = $state(false);

  onMount(() => {
    if (building || (failed && game.viewer.isOwner)) poll();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  async function poll() {
    checking = true;
    failure = '';
    try {
      const status = await request<BuildStatus>(gameApi(game.slug) + '/build-status', {
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      details = status;
      if (status.state === 'BUILDING') {
        timer = setTimeout(poll, 3000);
      } else if (status.state !== latest) {
        success = status.state === 'LIVE';
        await refreshAll();
      }
    } catch (reason) {
      if (!controller.signal.aborted) failure = message(reason);
    } finally {
      checking = false;
    }
  }

  async function update() {
    publishing = true;
    success = false;
    failure = '';
    try {
      await post<{ slug: string }>('/api/publish', { repoUrl: game.repoUrl, branch: game.branch });
      if (controller.signal.aborted) return;
      details = { state: 'BUILDING', stage: null, logs: null };
      await poll();
    } catch (reason) {
      failure = message(reason);
    } finally {
      publishing = false;
    }
  }
</script>

<section class={{ first: !live, building, failed }} aria-label="Game build">
  <div role="status">
    {#if building}
      <h2><LoaderCircle class="spin" size={22} />{live ? 'Building your update' : 'Building the first version'}</h2>
      {#if details?.stage}<p class="stage">{details.stage}</p>{/if}
      <p>Usually takes one to three minutes. You can come back to this page anytime.</p>
    {:else if failed}
      <h2 class="error"><CircleAlert size={21} />{live ? 'Update failed' : 'First build failed'}</h2>
      {#if !live}<p>There’s no playable version yet.</p>{/if}
      {#if details?.stage}<p class="stage">{details.stage}</p>{/if}
    {:else if success}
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
  {#if failure}
    <p class="error" role="alert">{failure}
      {#if building || (failed && !details)}
        <button class="link" onclick={poll}>Retry status</button>
      {/if}
    </p>
  {/if}
  {#if game.viewer.isOwner && !building}
    {#if game.remixOf}
      <h2>{failed ? 'Fix your copy' : 'Make it yours'}</h2>
      <p>Open {#if repo}<a href={repo} rel="external noreferrer" class="link" target="_blank">{game.repoUrl}</a>{:else}{game.repoUrl}{/if}
        with your AI. Push your changes to <strong>{game.branch}</strong> on GitHub, then bring in the latest code here.</p>
    {/if}
    <button class="button" disabled={publishing || checking} onclick={update}>
      <CloudDownload size={18} />{publishing ? 'Requesting build…' : 'Bring in latest code'}
    </button>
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
    background:
      linear-gradient(100deg, #17152cf7 10%, #17152cd1 50%, #25154499),
      url('/valley.png') right center / cover;
    image-rendering: pixelated;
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
  .button { margin-top: 10px; justify-self: start; }
  section:not(.first) .button { width: 100%; margin-top: 0; }
</style>
