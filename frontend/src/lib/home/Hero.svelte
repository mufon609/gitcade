<script lang="ts">
  import Dices from '@lucide/svelte/icons/dices';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import type { GameList } from '$contracts/api';
  import { request, message } from '#lib/api.ts';
  import { listUrl, type Filters } from '#lib/catalog.ts';
  import Modal from '#lib/Modal.svelte';

  let { games, total, choices, play }: GameList & {
    choices: Filters;
    play: (slug: string) => Promise<void>;
  } = $props();

  let help: Modal;
  let busy = $state(false);
  let failure = $state('');

  async function randomGame() {
    busy = true;
    failure = '';
    try {
      const index = Math.floor(Math.random() * total);
      const game = games[index] ??
        (await request<GameList>(listUrl(choices, index, 1))).games[0];
      if (game) await play(game.slug);
      else failure = 'That game just left the arcade. Try again.';
    } catch (reason) {
      failure = message(reason);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <link rel="preload" href="/valley.webp" as="image" fetchpriority="high" />
</svelte:head>

<section aria-labelledby="intro">
  <div class="scene"></div>
  <div class="intro">
    <h1 id="intro">Play it. <span>Remix it.</span></h1>
    <p>Open-source games made with AI. Play for free or make your own version.</p>
    <div class="actions">
      {#if total}
        <button class="button primary" disabled={busy} onclick={randomGame}>
          <Dices size={20} strokeWidth={2.3} />{busy ? 'Picking…' : 'Play random'}
        </button>
      {/if}
      <button class="button secondary" onclick={() => help.open()}>
        <GitFork size={18} />How to remix
      </button>
    </div>
    {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  </div>
</section>

<Modal bind:this={help} title="How to remix">
  <ol>
    <li>Open a game you like and choose <strong>Remix game</strong>.</li>
    <li>Sign in with GitHub to get your own copy. You’ll be credited alongside the original creators.</li>
    <li>Open your copy with your AI, change the game, then push to GitHub. Choose <strong>Bring in latest code</strong> on your game page to make it playable here.</li>
  </ol>
  <button class="button primary" onclick={() => help.close()}>Got it</button>
</Modal>

<style>
  section {
    position: relative;
    isolation: isolate;
    background: #1a1730;
    border-radius: 21px;
    overflow: hidden;
  }
  section::after {
    content: ''; position: absolute; inset: 0;
    pointer-events: none; border-radius: inherit;
    box-shadow: inset 0 0 0 1px #ffffff14;
  }
  .scene {
    position: absolute;
    inset: 0 0 0 auto;
    width: 79%;
    z-index: -1;
    background: url('/valley.webp') center right / 100% 100% no-repeat;
    image-rendering: pixelated;
    mask-image: linear-gradient(90deg, transparent 0%, #0005 18%, #000 42%);
  }
  .intro { padding: clamp(30px, 3vw, 48px) clamp(30px, 3.6vw, 60px); }
  h1 { font-size: clamp(40px, 4.65vw, 77px); font-weight: 800; letter-spacing: -.06em; word-spacing: .05em; line-height: 1.1; }
  h1 span, li::marker { color: var(--green); }
  p:not(.error) {
    color: #dfdeeb; margin-top: 14px; font-size: clamp(15px, 1.2vw, 19px);
    max-width: 26em; line-height: 1.55; text-wrap: pretty; letter-spacing: -.01em;
  }
  .actions { display: flex; gap: 12px; margin-top: 24px; }
  .button { min-height: 46px; padding: 0 21px; font-size: 15px; }
  .secondary { background: #1a172e9c; border-color: #ffffff45; }
  .error { margin-top: 10px; }
  ol { padding-left: 22px; color: #d5d4e3; }
  li { padding-left: 6px; margin-bottom: 17px; }
  li::marker { font-weight: bold; }
  @media (max-width: 1050px) {
    .scene { width: 80%; background-size: auto 100%; background-position: 82% center; mask-image: linear-gradient(90deg, transparent, #0004 30%, #000 56%); }
    p:not(.error) { max-width: 23em; }
    .actions { margin-top: 20px; }
    .button { min-height: 42px; padding: 0 14px; font-size: 14px; }
  }
  @media (max-width: 700px) {
    section { border-radius: 16px; }
    .intro { padding: clamp(119px, 35vw, 172px) 18px 23px; }
    .scene {
      width: 100%; height: clamp(146px, 43vw, 206px);
      background-position: right center;
      mask-image: linear-gradient(0deg, transparent, #000 42%);
    }
    h1 { font-size: clamp(29px, 9.1vw, 46px); }
    p:not(.error) { font-size: 14px; margin-top: 9px; max-width: 31em; }
    .actions { gap: 8px; margin-top: 16px; }
    .button { flex: 1; font-size: clamp(12px, 3.45vw, 15px); padding: 0 5px; gap: 6px; }
  }
  @media (max-height: 470px) and (orientation: landscape) {
    .intro { padding: 17px 28px; }
    h1 { font-size: 37px; }
    p:not(.error) { font-size: 14px; margin-top: 8px; }
    .actions { margin-top: 12px; }
  }
  @media (max-height: 470px) and (max-width: 700px) and (orientation: landscape) {
    .intro { padding-inline: 18px; }
    .scene {
      width: 66%; height: 100%; background-position: 82% center;
      mask-image: linear-gradient(90deg, transparent 6%, #000 62%);
    }
    h1 { font-size: 32px; }
    p:not(.error) { font-size: 13px; max-width: 23em; }
    .actions { max-width: 290px; }
    .button { font-size: 12px; }
  }
</style>
