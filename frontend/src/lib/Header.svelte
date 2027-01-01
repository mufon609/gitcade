<script lang="ts">
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import { afterNavigate, refreshAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Search from '@lucide/svelte/icons/search';
  import LogOut from '@lucide/svelte/icons/log-out';
  import X from '@lucide/svelte/icons/x';
  import Github from './Github.svelte';
  import { product } from './site';
  import { authenticate } from './auth';
  import { filters } from './catalog';
  import { message } from './api';

  let { login, accountError }: { login?: string | null; accountError?: string } = $props();
  let busy = $state(false);
  let failure = $state('');
  let searching = $state(false);
  let search = $state<HTMLInputElement>();
  let toggle: HTMLButtonElement;
  let choices = $derived(filters(page.url.searchParams));

  afterNavigate(() => {
    searching = false;
    failure = '';
  });

  async function account() {
    busy = true;
    failure = '';
    try {
      if (accountError) await refreshAll();
      else await authenticate(login ? 'signout' : 'signin');
    } catch (reason) {
      failure = message(reason);
    } finally {
      busy = false;
    }
  }

  async function showSearch(open: boolean) {
    searching = open;
    await tick();
    if (open) search?.focus();
    else toggle.focus();
  }
</script>

<header>
  <div class={['wrap', { searching }]}>
    <a class="brand" aria-label={product + ' home'} href={resolve('/')}>
      <img width="36" height="33" src="/sprite.svg" alt="" />{product}
    </a>
    <form role="search" action={resolve('/')} method="GET">
      <button aria-label="Search games"><Search size={19} /></button>
      {#key page.url.href}
        <input type="search" name="q" value={choices.q} bind:this={search}
          aria-label="Search games" placeholder="Search games" maxlength="80" />
      {/key}
      {#if choices.tag}<input type="hidden" name="tag" value={choices.tag} />{/if}
      {#if choices.sort !== 'new'}<input type="hidden" name="sort" value={choices.sort} />{/if}
      {#if choices.kind !== 'all'}<input type="hidden" name="kind" value={choices.kind} />{/if}
    </form>
    <button class="icon plain search-toggle" bind:this={toggle}
      aria-label={searching ? 'Close search' : 'Open search'} aria-expanded={searching}
      onclick={() => showSearch(!searching)}>
      {#if searching}<X size={22} />{:else}<Search size={21} />{/if}
    </button>
    <div class="account">
      {#if login}<span title={login}>{login}</span>{/if}
      <button class="button" onclick={account} disabled={busy}>
        {#if accountError}
          Retry account
        {:else if login}
          <LogOut size={17} /> Sign out
        {:else}
          <Github /> Sign in<span class="sr"> with GitHub</span>
        {/if}
      </button>
    </div>
  </div>
  {#if failure || accountError}
    <p class="error" role="alert">{failure || accountError}</p>
  {/if}
</header>

<style>
  header { border-bottom: 1px solid #ffffff14; }
  .wrap { height: calc(var(--header) - 1px); display: flex; align-items: center; gap: 20px; }
  .brand { display: inline-flex; gap: 11px; align-items: center; font-weight: 800; font-size: 26px; letter-spacing: -.06em; }
  .brand img { transform: translateY(2px); }
  form {
    display: flex;
    width: min(420px, 40vw);
    align-items: center;
    border: 1px solid #ffffff17;
    border-radius: 12px;
    margin: 0 auto;
    background: #191920;
    color: var(--muted);
  }
  form:focus-within { border-color: var(--green); }
  form button { width: 44px; min-height: 40px; }
  input[type=search] { flex: 1; min-width: 0; font-size: 14px; height: 40px; outline: none; padding-right: 12px; color: var(--ink); }
  input::placeholder { color: #a09faf; }
  .account { display: flex; align-items: center; gap: 14px; justify-content: flex-end; min-width: 142px; }
  .account span:not(.sr) { max-width: 10vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--muted); font-size: 13px; }
  .account button { border-color: #ffffff30; background: transparent; }
  .search-toggle { display: none; }
  .error { text-align: center; padding: 8px; }
  @media (max-width: 680px) {
    .wrap { gap: 6px; }
    .brand { font-size: 22px; gap: 8px; margin-right: auto; }
    .brand img { width: 30px; height: auto; }
    .search-toggle { display: inline-flex; }
    .account { min-width: auto; }
    .account span:not(.sr), form, .searching .brand, .searching .account { display: none; }
    .account button { min-height: 38px; font-size: 13px; padding: 0 11px; }
    .searching form { display: flex; flex: 1; }
    input[type=search] { font-size: 16px; }
  }
</style>
