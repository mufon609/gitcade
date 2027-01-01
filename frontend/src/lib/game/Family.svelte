<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import CornerDownRight from '@lucide/svelte/icons/corner-down-right';
  import type { Family, FamilyMember } from '$contracts/api';
  import { request, message } from '#lib/api.ts';
  import { gameApi, gamePath } from '#lib/site.ts';

  let { slug }: { slug: string } = $props();
  let tree = $state<Family>();
  let failure = $state('');
  const controller = new AbortController();

  async function load() {
    failure = '';
    try {
      const data = await request<{ family: Family }>(gameApi(slug) + '/family', {
        signal: controller.signal
      });
      tree = data.family;
    } catch (reason) {
      if (!controller.signal.aborted) failure = message(reason);
    }
  }

  onMount(() => {
    load();
    return () => controller.abort();
  });
</script>

{#snippet member(item: FamilyMember)}
  <a href={resolve(gamePath(item.slug))}>{item.name}</a>
  {#if item.state !== 'LIVE'}
    <small>{item.state === 'BUILDING' ? 'Building' : 'Build failed'}</small>
  {/if}
{/snippet}

<section aria-labelledby="family">
  <h2 id="family"><GitFork size={19} /> Game family</h2>
  {#if failure}
    <p role="alert">{failure} <button class="link" onclick={load}>Try again</button></p>
  {:else if !tree}
    <p role="status">Loading game family…</p>
  {:else if !tree.ancestors.length && !tree.remixes.length}
    <p>This is an original. No remixes yet.</p>
  {:else}
    <ol>
      {#each tree.ancestors as ancestor, index (ancestor.slug)}
        <li>{#if index}<CornerDownRight size={16} />{/if}{@render member(ancestor)}</li>
      {/each}
      <li class="current">
        {#if tree.ancestors.length}<CornerDownRight size={16} />{/if}{tree.current.name}
        <small>This game</small>
      </li>
    </ol>
    {#if tree.remixes.length}
      <h3>Remixes</h3>
      <ul>
        {#each tree.remixes as child (child.slug)}
          <li><CornerDownRight size={16} />{@render member(child)}</li>
        {/each}
      </ul>
    {:else}
      <p>No remixes yet.</p>
    {/if}
  {/if}
</section>

<style>
  section { font-size: 14px; color: var(--muted); margin-top: 30px; }
  h2 { color: var(--ink); display: flex; align-items: center; gap: 9px; font-size: 19px; margin-bottom: 13px; }
  h2 :global(svg) { color: var(--green); }
  h3 { margin-top: 14px; font-size: 14px; font-weight: 550; }
  ul, ol { padding: 0; }
  li { display: flex; align-items: center; gap: 9px; min-height: 33px; }
  li.current { color: var(--ink); font-weight: 650; }
  small { color: var(--muted); font-weight: 450; flex-shrink: 0; }
  a { color: var(--green); }
  a:hover { text-decoration: underline; }
</style>
