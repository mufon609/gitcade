<script lang="ts">
  import { onMount } from 'svelte';
  import { navigating } from '$app/state';
  import '#lib/base.css';
  import Header from '#lib/Header.svelte';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();
  let ready = $state(false);
  let busy = $derived(!ready || !!navigating.to);
  onMount(() => { ready = true; });
</script>

<a class="skip button primary" href="#main">Skip to content</a>
<Header login={data.login} accountError={data.accountError} />
{#if busy}
  <div role="status" class="progress"><span class="sr">Loading…</span></div>
{/if}
<main id="main" aria-busy={busy}>
  {@render children()}
</main>

<style>
  .skip { position: fixed; left: 12px; top: -90px; z-index: 10; }
  .skip:focus { top: 12px; }
  .progress {
    position: fixed; inset: 0 0 auto; height: 3px; background: var(--green);
    transform-origin: left; z-index: 10; animation: load 3s .15s ease-out both;
  }
  @keyframes load { from { transform: scaleX(0); } to { transform: scaleX(.94); } }
</style>
