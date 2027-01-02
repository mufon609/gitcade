<script lang="ts">
  import { onMount } from 'svelte';
  import { goto, refreshAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Upload from '@lucide/svelte/icons/upload';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Github from '#lib/Github.svelte';
  import { gamePath, product } from '#lib/site.ts';
  import { authenticate } from '#lib/auth.ts';
  import { post, RequestError } from '#lib/api.ts';
  import Checklist from '#lib/publish/Checklist.svelte';
  import Problems from '#lib/publish/Problems.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let repoUrl = $state('');
  let branch = $state('');
  let busy = $state(false);
  let failure = $state<unknown>();
  let expired = $derived(failure instanceof RequestError && failure.status === 401);
  let signIn = $derived(!data.login || expired);
  let storageError = $state(false);
  const draft = 'publish-draft';

  onMount(() => {
    try {
      const saved = new URLSearchParams(sessionStorage.getItem(draft) ?? '');
      repoUrl = saved.get('repo') ?? '';
      branch = saved.get('branch') ?? '';
    } catch {
      storageError = true;
    }
  });

  // Preserve the form even when visitors use the sign-in link in the header.
  function save() {
    try {
      if (repoUrl || branch) sessionStorage.setItem(draft, new URLSearchParams({ repo: repoUrl, branch }).toString());
      else sessionStorage.removeItem(draft);
    } catch {
      storageError = true;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const needsAccount = signIn;
    failure = undefined;
    try {
      if (data.accountError) {
        await refreshAll();
        return;
      }
      if (needsAccount) {
        save();
        await authenticate('signin');
        return;
      }
      const result = await post<{ slug: string }>('/api/publish', {
        repoUrl: repoUrl.trim(),
        ...(branch.trim() && { branch: branch.trim() })
      });
      repoUrl = branch = '';
      save();
      await goto(resolve(gamePath(result.slug)), { refreshAll: true });
    } catch (reason) {
      failure = reason;
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Publish a game · {product}</title></svelte:head>

<div class="wrap workspace">
  <h1>Publish a game</h1>
  <p class="lede">Turn a public GitHub repo into a game anyone can play and remix.</p>
  <div class="columns">
    <form onsubmit={submit} oninput={save}>
      <h2>Connect your repo</h2>
      <p class="muted">Use a repository you can push to on GitHub.</p>
      <label>
        GitHub repository or URL
        <span class="field"><Github />
          <input name="repoUrl" placeholder="owner/repository" bind:value={repoUrl}
            required={!signIn} pattern=".*\S.*" spellcheck="false" autocapitalize="none" autocomplete="off" readonly={busy} />
        </span>
      </label>
      <label>
        Branch <span class="muted">Optional</span>
        <span class="field"><GitBranch size={19} />
          <input name="branch" placeholder="Default branch" bind:value={branch}
            spellcheck="false" autocapitalize="none" autocomplete="off" readonly={busy} />
        </span>
      </label>
      {#if repoUrl.includes('/tree/')}
        <p class="hint">We ignore /tree/ in the URL. Enter the branch name separately above.</p>
      {/if}
      {#if storageError && signIn}
        <p class="hint" role="alert">Browser storage is off. Copy your entries before signing in.</p>
      {/if}
      {#if failure}
        <div class="problem"><Problems reason={failure} /></div>
      {/if}
      <button class="button primary" disabled={busy}>
        {#if busy}
          <LoaderCircle class="spin" size={19} />{data.accountError ? 'Checking account…' : signIn ? 'Opening sign-in…' : 'Checking repository…'}
        {:else if data.accountError}
          Retry account
        {:else if signIn}
          <Github />Sign in to publish
        {:else}
          <Upload size={18} />{failure ? 'Try again' : 'Publish game'}
        {/if}
      </button>
      <p class="muted foot">
        {#if signIn}
          {storageError ? 'Sign in with GitHub to continue.' : 'Your entries will be here after GitHub sign-in.'}
        {:else}
          Publishing as <strong>{data.login}</strong>. Builds usually take one to three minutes.
        {/if}
      </p>
    </form>
    <Checklist />
  </div>
</div>

<style>
  .workspace { max-width: 1100px; }
  .columns {
    display: grid; grid-template-columns: minmax(0, .94fr) minmax(0, 1.06fr);
    gap: clamp(40px, 5.5vw, 84px); margin-top: clamp(27px, 3vw, 44px); align-items: start;
  }
  form {
    padding: clamp(24px, 2.6vw, 38px); border: 1px solid #373447; border-radius: 20px;
    background: radial-gradient(ellipse 85% 60% at top right, #39265e77, transparent), var(--plate);
  }
  .muted { font-size: 14px; margin-top: 8px; }
  label { display: block; margin-top: 24px; font-size: 14px; font-weight: 600; }
  label .muted { font-weight: 430; margin-left: 5px; font-size: 12px; }
  .field { margin-top: 8px; }
  .hint { margin-top: 12px; color: #ffce96; font-size: 13px; }
  .problem { margin-top: 20px; }
  .primary { width: 100%; min-height: 49px; margin-top: 26px; font-size: 15px; }
  .foot { text-align: center; font-size: 13px; margin-top: 13px; text-wrap: pretty; }
  @media (max-width: 850px) {
    .columns { grid-template-columns: minmax(0, 1fr); gap: 32px; }
    .workspace { max-width: 570px; }
  }
  @media (max-width: 600px) {
    form { padding: 20px; border-radius: 16px; }
    label { margin-top: 18px; }
    .primary { margin-top: 21px; }
    .foot { font-size: 12px; }
  }
</style>
