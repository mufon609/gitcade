<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import GitCompare from '@lucide/svelte/icons/git-compare';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import CornerDownRight from '@lucide/svelte/icons/corner-down-right';
  import type { Family, FamilyMember } from '$contracts/api';
  import { request, message } from '#lib/api.ts';
  import { comparePath } from '#lib/compare/choices.ts';
  import { gameApi, gamePath, count } from '#lib/site.ts';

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

{#snippet member(item: FamilyMember, parent?: FamilyMember)}
  <li>
    <div class="name">
      {#if parent}<CornerDownRight size={16} />{/if}
      {#if item.slug === slug}
        <strong>{item.name}</strong>
        <small>This game</small>
      {:else}
        <a href={resolve(gamePath(item.slug))}>{item.name}</a>
      {/if}
      {#if item.state !== 'LIVE'}
        <small>{item.state === 'BUILDING' ? 'Building' : 'Build failed'}</small>
      {/if}
    </div>
    {#if parent}
      <div class="diff">
        <span>
          {#if item.changes}
            {count(item.changes.files, 'file')} · {count(item.changes.values.length, 'balance value')} changed
          {:else}
            Changes unknown
          {/if}
        </span>
        <a href={resolve(comparePath(item, parent))} aria-label={'Compare ' + item.name + ' with ' + parent.name}>
          <GitCompare size={15} />Compare
        </a>
      </div>
    {/if}
  </li>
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
        {@render member(ancestor, tree.ancestors[index - 1])}
      {/each}
      {@render member(tree.current, tree.ancestors.at(-1))}
    </ol>
    {#if tree.remixes.length}
      <h3>Remixes</h3>
      <ul>
        {#each tree.remixes as child (child.slug)}
          {@render member(child, tree.current)}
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
  li { list-style: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; padding: 5px 0; }
  .name, .diff, .diff a { display: flex; align-items: center; gap: 8px; }
  .diff { font-size: 12px; gap: 12px; }
  .diff a { min-height: 30px; gap: 5px; }
  strong { color: var(--ink); }
  small { flex-shrink: 0; }
  a { color: var(--green); }
  a:hover { text-decoration: underline; }
  @media (max-width: 760px) { .diff { margin-left: 24px; } }
</style>
