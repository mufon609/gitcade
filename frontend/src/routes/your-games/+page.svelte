<script lang="ts">
  import { resolve } from '$app/paths';
  import { refreshAll } from '$app/navigation';
  import Plus from '@lucide/svelte/icons/plus';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import { product, count } from '#lib/site.ts';
  import { authenticate } from '#lib/auth.ts';
  import { message } from '#lib/api.ts';
  import Github from '#lib/Github.svelte';
  import OwnedGame from '#lib/game/OwnedGame.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let games = $derived(data.ownGames ?? []);
  let failures = $derived(games.filter(game => game.state === 'FAILED' || game.update === 'FAILED').length);
  let failure = $state('');
  let busy = $state(false);

  async function signIn() {
    failure = '';
    busy = true;
    try {
      await authenticate('signin');
    } catch (reason) {
      failure = message(reason);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Your games · {product}</title></svelte:head>

{#snippet publish()}
  <a href={resolve('/publish')} class="button primary"><Plus size={19} />Publish a game</a>
{/snippet}

<div class="wrap workspace">
  <div class="heading">
    <div>
      <h1>Your games</h1>
      {#if games.length}
        <p class="lede">
          {count(games.length, 'game')}
          {#if failures}<span> · {failures} need{failures === 1 ? 's' : ''} attention</span>{/if}
        </p>
      {/if}
    </div>
    {#if games.length}{@render publish()}{/if}
  </div>
  {#if games.length}
    <div class="list">
      {#each games as game (game.slug)}
        <OwnedGame {game} />
      {/each}
    </div>
  {:else}
    <div class="empty">
      <img src="/sprite.svg" width="78" height="69" alt="" />
      {#if data.accountError}
        <h2>We couldn’t load your games</h2>
        <p role="alert">{data.accountError}</p>
        <button class="button" onclick={() => refreshAll()}>Try again</button>
      {:else if data.login}
        <h2>No games yet</h2>
        <p>Publish a game from GitHub or find one you like and choose Remix game to make your own copy.</p>
        <div class="actions">
          {@render publish()}
          <a href={resolve('/')} class="button"><GitFork size={17} />Find a game to remix</a>
        </div>
      {:else}
        <h2>Keep track of your games</h2>
        <p>See everything you’ve published or remixed, check builds and bring in your latest code from GitHub.</p>
        {#if failure}<p class="error" role="alert">{failure}</p>{/if}
        <button class="button primary" disabled={busy} onclick={signIn}><Github />Sign in with GitHub</button>
        <a class="link" href={resolve('/publish')}>See publishing requirements</a>
      {/if}
    </div>
  {/if}
</div>

<style>
  .workspace { max-width: 1140px; }
  .heading, .actions { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; justify-content: space-between; }
  .lede span { color: var(--error); }
  .list { display: grid; margin-top: 30px; gap: 13px; }
  .empty {
    margin-top: 30px; text-align: center; padding: clamp(40px, 9vh, 96px) 19px;
    border-radius: 20px; border: 1px solid #39344a;
    background: radial-gradient(ellipse at top, #342851, transparent 68%), var(--plate);
  }
  .empty img { margin: 0 auto 24px; }
  .empty p { max-width: 475px; margin: 14px auto 24px; color: #d1cede; line-height: 1.7; text-wrap: pretty; }
  .empty p.error { color: var(--error); }
  .actions { justify-content: center; }
  .link { display: block; margin-top: 20px; font-size: 14px; }
  @media (max-width: 600px) {
    .list { margin-top: 19px; }
    .lede { margin-top: 5px; font-size: 12px; }
    .heading { gap: 10px; }
    .heading a { font-size: 12px; padding-inline: 10px; gap: 5px; }
  }
</style>
