<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { goto, refreshAll } from '$app/navigation';
  import Search from '@lucide/svelte/icons/search';
  import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import type { GameDetail } from '$contracts/api';
  import { gameRatio, product } from '#lib/site.ts';
  import Metadata from '#lib/Metadata.svelte';
  import Modal from '#lib/Modal.svelte';
  import Stage from '#lib/game/Stage.svelte';
  import Share from '#lib/game/Share.svelte';
  import FindGame from '#lib/compare/FindGame.svelte';
  import FindBranch from '#lib/compare/FindBranch.svelte';
  import Changes from '#lib/compare/Changes.svelte';
  import VersionCard from '#lib/compare/VersionCard.svelte';
  import { comparePath, type Choice, type Version } from '#lib/compare/choices.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  type Side = 'before' | 'after';
  const narrow = new MediaQuery('(max-width: 760px)');
  const sides = ['before', 'after'] as const;
  const labels = { before: 'Before', after: 'After' };
  let modal: Modal;
  let editing = $state<Side>();
  let repo = $state<GameDetail>();
  let shown = $state<Side>('after');
  let pair = $derived(data.before && data.after && {
    before: versionName(data.before),
    after: versionName(data.after),
    preview: data.after.game.media.cover ? data.after.game : data.before.game
  });
  let before = $derived(choice(data.before));
  let after = $derived(choice(data.after));

  function versionName(version: Version) {
    return `${version.game.name} (${version.branch})`;
  }

  function choice(version?: Version) {
    if (version) return { slug: version.game.slug, branch: version.branch };
  }

  function find(side: Side, game?: GameDetail) {
    editing = side;
    repo = game;
    modal.open();
  }

  function choose(next: Choice) {
    const side = editing;
    if (!side) return;
    modal.close();
    shown = side;
    const a = side === 'after' ? next : after;
    const b = side === 'before' ? next : before;
    if (a) goto(resolve(comparePath(a, b)));
  }
</script>

<svelte:head>{#if !pair}<title>Compare versions · {product}</title>{/if}</svelte:head>
{#if pair}
  <Metadata title={`${pair.before} vs ${pair.after}`}
    description={`Compare ${pair.before} with ${pair.after} and see what changed.`}
    cover={pair.preview.media.cover} coverTitle={pair.preview.name} path={page.url.pathname + page.url.search} />
{/if}

<div class="wrap comparison">
  <div class="top">
    <h1>Compare versions</h1>
    {#if before && after}
      <div class="actions">
        <a href={resolve(comparePath(before, after))} class="button" aria-label="Swap versions" title="Swap versions">
          <ArrowLeftRight size={17} /><span>Swap</span>
        </a>
        <Share name="Compare versions" subject="comparison" />
      </div>
    {/if}
  </div>
  {#if !data.after}
    <div class="empty">
      {#if data.compareError}
        <p role="alert" class="error">{data.compareError}</p>
        <button class="button" onclick={() => refreshAll()}>Try again</button>
      {:else}
        <p>Choose a game to compare it with its original, another game or another branch.</p>
      {/if}
      <button class="button primary" onclick={() => find('after')}><Search size={18} />Find a game</button>
    </div>
  {:else}
    <div class="duo">
      <div class="versions">
        {#each sides as side (side)}
          {#if data[side]}
            <div class={side}>
              <VersionCard version={data[side]} label={labels[side]} change={() => find(side)}
                branches={() => find(side, data[side]?.game)} />
            </div>
          {:else}
            <div class="choose">
              <h2>Compare with</h2>
              <button class="button primary" onclick={() => find(side)}><Search size={17} />Find a game</button>
              <button class="button" onclick={() => find(side, data.after?.game)}><GitBranch size={17} />Another branch</button>
            </div>
          {/if}
        {/each}
      </div>

      {#if pair && narrow.current}
        <div class="switch" role="group" aria-label="Which version to play">
          {#each sides as side (side)}
            <button class={side} aria-pressed={shown === side} onclick={() => shown = side}>{labels[side]}</button>
          {/each}
        </div>
      {/if}
      <div class="players">
        {#each sides as side (side)}
          {#if data[side] && (!narrow.current || !pair || shown === side)}
            <div class={side} style:--ratio={gameRatio(data[side].game)}>
              {#if data[side].playable}
                {#key JSON.stringify(choice(data[side]))}
                  <Stage game={data[side].game} branch={data[side].branch} side={labels[side]} />
                {/key}
              {:else}
                <p class="unavailable">No playable build for this branch.</p>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
    </div>
    {#if pair && data.changes !== undefined}
      {#key data.changes}
        <Changes changes={data.changes} />
      {/key}
    {/if}
  {/if}
</div>

<Modal bind:this={modal} title={repo ? 'Choose a branch' : 'Choose a game'} onclose={() => editing = undefined}>
  {#if editing}
    {#if repo}
      <FindBranch game={repo} {choose} />
    {:else}
      <FindGame other={editing === 'before' ? data.after?.game : data.before?.game}
        branches={game => repo = game} {choose} />
    {/if}
  {/if}
</Modal>

<style>
  .comparison {
    --before: #c7afff;
    --bar: 48px;
    --available: clamp(260px, 35dvh, 455px);
    max-width: 1290px; padding: clamp(24px, 2.35vw, 42px) 0 72px;
  }
  .top, .actions, .choose, .switch { display: flex; align-items: center; gap: 10px; }
  .top { justify-content: space-between; margin-bottom: 25px; }
  h1 { font-size: clamp(23px, 2.9vw, 42px); }
  .duo { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 24px; }
  .versions, .players { display: contents; }
  .before { --tone: var(--before); }
  .after { --tone: var(--green); }
  .players .after { grid-column: 2; }
  .unavailable, .empty, .choose {
    background: var(--plate); border-radius: 16px; color: #c4c1d4; padding: 20px;
    border: 1px dashed #494657;
  }
  .empty { text-align: center; padding: 65px 18px; }
  .empty p { margin-bottom: 20px; }
  .empty button { margin: 4px; vertical-align: middle; }
  .choose {
    flex-wrap: wrap; justify-content: center; align-content: center; grid-row: span 2;
    padding: 12px; background: radial-gradient(ellipse at top, #282239, #15141f);
  }
  .choose h2 { width: 100%; text-align: center; margin-bottom: 10px; color: var(--ink); }
  .unavailable { min-height: calc(var(--available) + var(--bar)); display: grid; place-items: center; }
  .switch { background: var(--plate); padding: 4px; border-radius: 12px; margin-top: 5px; }
  .switch button { flex: 1; min-height: 38px; border-radius: 9px; font-size: 14px; font-weight: 600; }
  .switch button[aria-pressed=true] { background: var(--tone); color: var(--bg); }
  @media (max-width: 760px) {
    .comparison { --available: clamp(205px, 32dvh, 360px); }
    .duo { grid-template-columns: minmax(0, 1fr); gap: 14px; }
    .players .after { grid-column: 1; }
    .versions .after { border-top: 1px solid var(--edge); padding-top: 14px; }
    .actions { gap: 6px; }
    .actions span { display: none; }
    .actions a { width: 42px; }
    .top { gap: 4px; margin-bottom: 20px; }
    .choose { padding: 16px 8px; }
    .choose h2 { font-size: 16px; margin-bottom: 0; }
    .choose button { padding-inline: 10px; font-size: 13px; }
  }
  @media (max-height: 480px) {
    .comparison { --available: 225px; padding-top: 12px; }
    .top { margin-bottom: 12px; }
  }
</style>
