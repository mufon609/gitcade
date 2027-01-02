<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Play from '@lucide/svelte/icons/play';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Square from '@lucide/svelte/icons/square';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Maximize from '@lucide/svelte/icons/maximize';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import type { GameDetail } from '$contracts/api';
  import type { GamePlayerElement } from '$contracts/player';
  import GameImage from '#lib/GameImage.svelte';
  import { isolateView, loadPlayer } from './player';
  import Controls from './Controls.svelte';

  let { game, branch, side }: { game: GameDetail; branch: string; side?: string } = $props();
  let view: HTMLElement;
  let playButton = $state<HTMLButtonElement>();
  let player = $state<GamePlayerElement>();
  let status = $state<'cover' | 'loading' | 'running' | 'failed'>('cover');
  let failure = $state('');
  let fullscreenError = $state(false);
  let expanded = $state(false);
  let full = $state(false);
  let loaded = $state(false);
  let active = $derived(status === 'running' || status === 'loading');
  let sizeLabel = $derived(expanded ? 'Return to page' : 'Larger view');

  onMount(() => {
    if (!side && page.state.play === game.slug) {
      goto('', { shallow: true, replace: true, state: {} });
      start();
    }
  });

  $effect(() => expanded ? isolateView(view) : undefined);

  async function start() {
    status = 'loading';
    fullscreenError = false;
    try {
      await loadPlayer();
      loaded = true;
    } catch {
      fail('The player couldn’t load. Check your connection and try again.');
    }
  }

  function stop() {
    full = false;
    status = 'cover';
    fullscreenError = false;
    tick().then(() => playButton?.focus());
  }

  function fail(reason: string) {
    if (!active) return;
    full = false;
    status = 'failed';
    failure = reason;
    tick().then(() => playButton?.focus());
  }

  async function fullscreen() {
    fullscreenError = false;
    try {
      await player?.toggleFullscreen();
    } catch {
      fullscreenError = true;
    }
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape' && !player?.isFullscreen && !view.querySelector('dialog[open]')) {
      expanded = false;
    }
  }
</script>

<svelte:window onkeydown={escape} />
<section class={['station', { expanded, active, full, paired: !!side, unknown: !game.shape, flexible: game.shape === 'any' }]} bind:this={view} aria-label={side ? side + ' player, ' + game.name : 'Game player'}>
  <div class="frame">
    {#if status === 'cover' || (status === 'loading' && game.media.cover)}
      <div class="poster">
        <GameImage {game} kind="cover" />
      </div>
    {/if}
    {#if loaded && active}
      <game-player bind:this={player} slug={game.slug} {branch}
        onfullscreen={event => full = event.detail.on}
        onready={() => status = 'running'} onfailed={event => fail(event.detail.message)}></game-player>
    {/if}
    {#if status !== 'running'}
      <div class={['overlay', status]}>
        {#if status === 'loading'}
          <div class="loading-label" role="status"><LoaderCircle class="spin" size={23} /> Loading game…</div>
        {:else}
          {#if status === 'failed'}<p role="alert">{failure}</p>{/if}
          <button class="button primary start" bind:this={playButton} onclick={start}>
            {#if status === 'failed'}
              <RotateCcw size={21} />Try again
            {:else}
              <Play size={22} fill="currentColor" />Play now
            {/if}
          </button>
        {/if}
      </div>
    {/if}
  </div>
  <div class="toolbar">
    <Controls {active} controls={game.controls} />
    {#if side && status === 'running'}
      <div class="keys" role="status">
        <Keyboard size={17} />
        <span class="focused"><span class="sr">{side} has the </span>Keyboard</span>
        <span class="idle">Focus to play</span>
      </div>
    {/if}
    <div class="spacer"></div>
    {#if status === 'running'}
      <button class="button plain" title="Restart" aria-label="Restart" onclick={() => player?.restart()}>
        <RotateCcw size={18} /><span>Restart</span>
      </button>
    {/if}
    {#if active}
      <button class="button plain" title="Stop" aria-label="Stop" onclick={stop}>
        <Square size={16} fill="currentColor" /><span>Stop</span>
      </button>
      <div class="divider"></div>
    {/if}
    <button class="button plain" aria-label={sizeLabel} title={sizeLabel} onclick={() => expanded = !expanded}>
      {#if expanded}<Minimize2 size={19} />{:else}<Maximize2 size={19} />{/if}
      {#if !active}<span>{sizeLabel}</span>{/if}
    </button>
    {#if status === 'running'}
      <button class="button plain" aria-label="Full screen" title="Full screen" onclick={fullscreen}>
        <Maximize size={19} />
      </button>
    {/if}
  </div>
  {#if fullscreenError}
    <p class="error" role="alert">Full screen isn’t available. Try the larger view.</p>
  {/if}
</section>

<style>
  .station {
    --height: var(--available);
    background: var(--plate);
    border-radius: 17px;
    box-shadow: 0 0 0 1px #ffffff1a;
    overflow: hidden;
    min-width: 0;
    container-type: inline-size;
  }
  .paired:not(.expanded) {
    display: grid; grid-template-rows: var(--height) var(--bar); align-items: center;
    background: #090911;
  }
  .paired .toolbar { background: var(--plate); }
  .paired .toolbar button { padding-inline: 7px; }
  .paired.active .toolbar button span, .paired .divider { display: none; }
  .paired:has(game-player:focus-within) { box-shadow: 0 0 0 2px var(--tone); }
  .keys { font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 6px; }
  .keys .focused, .paired:has(game-player:focus-within) .idle { display: none; }
  .paired:has(game-player:focus-within) .focused { display: inline; }
  .paired:has(game-player:focus-within) .keys { color: var(--tone); }
  .frame {
    position: relative;
    background: #080810;
    width: min(100%, var(--height) * var(--ratio));
    aspect-ratio: var(--ratio);
    container-type: size;
    margin: auto;
  }
  .flexible.active .frame { width: 100%; height: var(--height); aspect-ratio: auto; }
  .poster, game-player, .overlay { position: absolute; inset: 0; width: 100%; height: 100%; }
  .poster { object-fit: contain; }
  game-player { display: block; }

  /* Small boxes can clip HTML start menus even when the game canvas fits. */
  @container (height < 300px) {
    game-player { --scale: 1.8; }
  }
  @container (width < 490px) {
    .unknown game-player { --scale: 1.8; }
  }
  @container (height < 210px) or (width < 280px) {
    game-player { --scale: 2.2; }
  }
  .station:not(.full) game-player:not(:fullscreen) {
    width: calc(100% * var(--scale, 1));
    height: calc(100% * var(--scale, 1));
    transform-origin: top left;
    transform: scale(calc(1 / var(--scale, 1)));
  }
  .overlay {
    background: linear-gradient(#09081925,#09081955);
    display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 14px;
  }
  .overlay.failed, .overlay.loading { background: #090918b0; }
  .overlay p { text-align: center; padding-inline: 20px; overflow: auto; }
  .button.start {
    font-size: 18px; min-height: 58px; padding: 0 29px; border-radius: 15px;
    box-shadow: 0 4px 0 #71a82b, 0 8px 26px #0e0a2355;
  }
  .button.start:hover { transform: translateY(-2px); }
  .button.start:focus-visible { outline-color: #fff; }
  .loading-label {
    background: #11111be6; border: 1px solid #ffffff30; border-radius: 14px;
    display: flex; align-items: center; gap: 12px; padding: 14px 20px; font-weight: 600;
  }
  .loading-label :global(svg) { color: var(--green); }
  .toolbar {
    height: var(--bar); padding: 0 9px;
    display: flex; gap: 3px; align-items: center;
  }
  .spacer { flex: 1; }
  .divider { margin: 0 6px; height: 20px; border-left: 1px solid #ffffff26; }
  .toolbar button { color: #dedee9; font-weight: 500; font-size: 13px; padding: 0 11px; min-width: 42px; }
  .error { padding: 0 16px 14px; text-align: center; }
  .expanded {
    --height: calc(100dvh - var(--bar));
    position: fixed; inset: 0; z-index: 5;
    display: flex; flex-direction: column; align-items: center;
    background: #060609; border-radius: 0;
  }
  .expanded .toolbar { width: 100%; background: var(--plate); }
  :global(body:has(.station.expanded)) { overflow: hidden; }
  @container (max-width: 475px) {
    .toolbar { gap: 1px; padding: 0 5px; }
    .toolbar button { padding: 0; }
    .button.start { font-size: 16px; min-height: 48px; padding: 0 21px; border-radius: 12px; }
    .active .toolbar span, .divider { display: none; }
  }
  @container (max-width: 350px) {
    .keys { font-size: 11px; }
    .keys :global(svg), .idle { display: none; }
  }
  @container (max-width: 286px) {
    .toolbar span { display: none; }
    .button.start { font-size: 14px; min-height: 42px; padding: 0 12px; }
  }
  @media (orientation: landscape) and (max-height: 500px) {
    .expanded { flex-direction: row; --height: 100dvh; }
    .expanded .toolbar { height: 100%; width: var(--bar); flex-direction: column; padding: 6px 0; }
    .toolbar span, .divider { display: none; }
    .toolbar button { padding-inline: 0; }
    .expanded .keys { display: none; }
    .expanded .frame { max-width: calc(100% - var(--bar)); }
  }
</style>
