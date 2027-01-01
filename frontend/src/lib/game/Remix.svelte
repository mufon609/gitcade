<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import type { GameDetail } from '$contracts/api';
  import { message, post, RequestError } from '#lib/api.ts';
  import { authenticate, pendingRemix } from '#lib/auth.ts';
  import { gamePath } from '#lib/site.ts';
  import Modal from '#lib/Modal.svelte';
  import Github from '#lib/Github.svelte';

  let { game }: { game: GameDetail } = $props();
  let modal: Modal;
  let signingIn = $derived(!game.viewer.signedIn);
  let busy = $state(false);
  let failure = $state('');

  onMount(() => {
    const url = new URL(location.href);
    if (url.searchParams.has('signin', 'failed')) return;
    if (url.searchParams.get('remix') !== 'continue') return;
    url.searchParams.delete('remix');
    goto(resolve(`${gamePath(game.slug)}${url.search}${url.hash}`), { shallow: true, replace: true });
    // A shared URL alone must never create a copy.
    try {
      if (sessionStorage.getItem(pendingRemix) !== game.slug) return;
      sessionStorage.removeItem(pendingRemix);
      if (!game.viewer.signedIn) return;
    } catch {
      failure = 'Site storage is unavailable. Confirm this remix again to continue.';
      modal.open();
      return;
    }
    modal.open();
    makeCopy();
  });

  async function signIn() {
    failure = '';
    busy = true;
    try {
      const callback = new URL(location.href);
      callback.searchParams.set('remix', 'continue');
      sessionStorage.setItem(pendingRemix, game.slug);
      await authenticate('signin', callback.href);
    } catch (reason) {
      failure = reason instanceof DOMException
        ? 'Allow site storage so we can continue after sign-in, or sign in from the top of the page.'
        : message(reason);
      busy = false;
    }
  }

  async function makeCopy() {
    busy = true;
    signingIn = false;
    failure = '';
    try {
      const copy = await post<{ slug: string }>('/api/fork', { slug: game.slug });
      modal.close();
      await goto(resolve(gamePath(copy.slug)), { refreshAll: true });
    } catch (reason) {
      failure = message(reason);
      signingIn = reason instanceof RequestError && [401, 403].includes(reason.status);
    } finally {
      busy = false;
    }
  }
</script>

<button class="button primary remix" onclick={() => modal.open()}>
  <GitFork size={20} strokeWidth={2.4} />{busy ? 'Remixing…' : 'Remix game'}
</button>
<Modal bind:this={modal} title="Make your own version">
  <p>You’ll get a copy of <strong>{game.name}</strong> in your own GitHub account.</p>
  <p class="muted">We’ll commit a new name and add your credit on the published branch of your copy.
    Edit your copy with your own AI and push your changes to GitHub. The original stays separate.</p>
  <p class="muted">If you’ve already remixed this game, we’ll open your existing copy.</p>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  {#if busy}
    <p class="waiting" role="status"><LoaderCircle class="spin" size={21} />
      {signingIn ? 'Opening sign-in…' : 'Copying your game. This can take 30 seconds.'}
    </p>
  {:else if signingIn}
    <button class="button primary" onclick={signIn}><Github />Sign in &amp; remix</button>
  {:else}
    <button class="button primary" onclick={makeCopy}><GitFork size={19} />
      {failure ? 'Try again' : 'Create my copy'}
    </button>
  {/if}
</Modal>

<style>
  button { min-height: 48px; font-size: 15px; width: 100%; }
  .remix { flex: 1; }
  p { margin-bottom: 17px; }
  .muted { font-size: 14px; color: #c8c7d7; }
  .waiting { display: flex; align-items: center; gap: 12px; color: var(--green); font-size: 14px; }
</style>
