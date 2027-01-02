<script lang="ts">
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import type { PathnameWithSearchOrHash } from '$app/types';
  import { afterNavigate, goto, refreshAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Search from '@lucide/svelte/icons/search';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Library from '@lucide/svelte/icons/library';
  import Plus from '@lucide/svelte/icons/plus';
  import Menu from '@lucide/svelte/icons/menu';
  import X from '@lucide/svelte/icons/x';
  import Github from './Github.svelte';
  import { product } from './site';
  import { authenticate, pendingRemix } from './auth';
  import { filters } from './catalog';
  import { message } from './api';

  let { login, accountError }: { login?: string | null; accountError?: string } = $props();
  let busy = $state(false);
  let failure = $state('');
  let cancelled = $state(false);
  let searching = $state(false);
  let menu = $state(false);
  let search = $state<HTMLInputElement>();
  let toggle: HTMLButtonElement;
  let menuButton: HTMLButtonElement;
  let choices = $derived(filters(page.url.searchParams));

  afterNavigate(({ shallow }) => {
    if (shallow) return;
    searching = menu = false;
    failure = '';
    const url = new URL(location.href);
    cancelled = url.searchParams.has('signin', 'failed');
    if (!cancelled) return;
    try {
      sessionStorage.removeItem(pendingRemix);
    } catch {
      // Storage is unavailable, so a remix cannot resume either.
    }
    url.searchParams.delete('signin');
    url.searchParams.delete('remix');
    goto(resolve((url.pathname + url.search + url.hash) as PathnameWithSearchOrHash), { shallow: true, replace: true });
  });

  async function account(retry = false) {
    busy = true;
    failure = '';
    try {
      if (accountError) await refreshAll();
      else await authenticate(login && !retry ? 'signout' : 'signin');
    } catch (reason) {
      failure = message(reason);
    } finally {
      busy = false;
    }
  }

  async function showSearch(open: boolean) {
    searching = open;
    menu = false;
    await tick();
    if (open) search?.focus();
    else toggle.focus();
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (searching) showSearch(false);
    if (menu) {
      menu = false;
      menuButton.focus();
    }
  }
</script>

<svelte:window onkeydown={escape} />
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
    <button class="icon plain mobile" bind:this={toggle}
      aria-label={searching ? 'Close search' : 'Open search'} aria-expanded={searching}
      onclick={() => showSearch(!searching)}>
      {#if searching}<X size={22} />{:else}<Search size={21} />{/if}
    </button>
    <button class="icon plain mobile menu" bind:this={menuButton}
      aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} aria-controls="sections"
      onclick={() => menu = !menu}>
      {#if menu}<X size={22} />{:else}<Menu size={22} />{/if}
    </button>
    <nav aria-label="Main" id="sections" class={{ menu }}>
      <a href={resolve('/your-games')} aria-current={page.route.id === '/your-games' ? 'page' : undefined}>
        <Library size={18} />Your games
      </a>
      <a href={resolve('/publish')} aria-current={page.route.id === '/publish' ? 'page' : undefined}>
        <Plus size={19} />Publish
      </a>
    </nav>
    <div class="account">
      {#if login}<bdi class="muted" title={login}>{login}</bdi>{/if}
      <button class="button" onclick={() => account()} disabled={busy} title={login ? 'Sign out of ' + login : undefined}>
        {#if accountError}
          Retry account
        {:else if login}
          <LogOut size={17} />Sign out
        {:else}
          <Github /> Sign in<span class="sr"> with GitHub</span>
        {/if}
      </button>
    </div>
  </div>
  {#if cancelled}
    <div class="notice" role="alert">
      <span>Sign-in didn’t finish. No changes were made.</span>
      <button class="link" disabled={busy} onclick={() => account(true)}>Try signing in again</button>
      <button class="icon plain" aria-label="Dismiss" onclick={() => cancelled = false}><X size={18} /></button>
    </div>
  {/if}
  {#if failure || (accountError && page.route.id !== '/your-games')}
    <p class="error" role="alert">{failure || accountError}</p>
  {/if}
</header>

<style>
  header { border-bottom: 1px solid #ffffff14; }
  .wrap { min-height: calc(var(--header) - 1px); display: flex; align-items: center; gap: clamp(14px, 2.25vw, 34px); }
  .brand { display: inline-flex; gap: 11px; align-items: center; font-weight: 800; font-size: 26px; letter-spacing: -.06em; }
  .brand img { position: relative; top: 2px; }
  form {
    display: flex; flex: 1; min-width: 0; max-width: 420px;
    align-items: center; border: 1px solid #ffffff17; border-radius: 12px;
    margin: 0 auto; background: #191920; color: var(--muted);
  }
  form:focus-within { border-color: var(--green); }
  form button { width: 44px; min-height: 40px; }
  input[type=search] { flex: 1; min-width: 0; font-size: 14px; height: 40px; outline: none; padding-right: 12px; color: var(--ink); }
  input::placeholder { color: #a09faf; }
  nav, nav a, .notice { display: flex; align-items: center; }
  nav { gap: clamp(14px, 2vw, 32px); }
  nav a { gap: 7px; color: #dfdeea; min-height: 42px; font-size: 14px; font-weight: 550; }
  nav a:hover, nav a[aria-current] { color: var(--green); }
  .account { display: flex; align-items: center; gap: 14px; }
  .account bdi {
    font-size: 13px; max-width: clamp(4em, 70vw - 550px, 12em);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .account button { border-color: #ffffff30; background: transparent; }
  .mobile { display: none; }
  .error { text-align: center; padding: 8px; }
  .notice { justify-content: center; flex-wrap: wrap; gap: 4px 12px; padding: 6px 14px; background: #292440; font-size: 14px; text-align: center; }
  @media (max-width: 860px) {
    .wrap { gap: 4px; flex-wrap: wrap; }
    .brand { font-size: 22px; gap: 8px; margin-right: auto; }
    .brand img { width: 30px; height: auto; }
    .mobile { display: inline-flex; min-width: 38px; }
    button.menu { order: 2; }
    nav, form, .account bdi, .searching .brand, .searching .account, .searching .menu { display: none; }
    nav.menu { display: flex; order: 3; width: 100%; justify-content: space-evenly; border-top: 1px solid var(--edge); }
    .wrap:has(nav.menu) { padding-top: 8px; }
    .account button { min-height: 38px; font-size: 13px; padding: 0 10px; }
    .searching form { display: flex; }
    input[type=search] { font-size: 16px; }
  }
  @media (max-width: 360px) {
    .account button { padding: 0 7px; }
    .account :global(svg) { display: none; }
    .brand { font-size: 19px; }
  }
</style>
