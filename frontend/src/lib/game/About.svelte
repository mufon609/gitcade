<script lang="ts">
  import { resolve } from '$app/paths';
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import type { GameDetail } from '$contracts/api';
  import { webLink } from '#lib/site.ts';
  import { catalogPath } from '#lib/catalog.ts';
  import Github from '#lib/Github.svelte';

  let { game }: { game: GameDetail } = $props();
  let repo = $derived(webLink(game.repoUrl));
</script>

{#if game.description}<p>{game.description}</p>{/if}
{#if game.tags.length}
  <div class="tags">
    {#each game.tags as tag (tag)}
      <a href={resolve(catalogPath({ tag }))}>{tag}</a>
    {/each}
  </div>
{/if}
<div class="details">
  {#if repo}
    <a class="source" href={repo} target="_blank" rel="external noreferrer">
      <Github />Source code<ArrowUpRight size={16} />
    </a>
  {:else}
    <strong>Source code</strong> <span>{game.repoUrl || 'No link provided'}</span>
  {/if}
  <dl>
    {#if game.version}<div><dt>Version</dt><dd>{game.version}</dd></div>{/if}
    <div><dt>Code license</dt><dd>{game.license.code || 'Unspecified'}</dd></div>
    <div><dt>Asset license</dt><dd>{game.license.assets || 'Unspecified'}</dd></div>
  </dl>
</div>

<style>
  p { font-size: 14px; color: #cdccda; line-height: 1.75; white-space: pre-line; }
  .tags { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; margin-top: 15px; }
  .tags a { padding: 4px 10px; font-size: 12px; border-radius: 8px; color: #ceccdf; background: #21212d; }
  a:hover { color: var(--green); }
  .details { border-top: 1px solid var(--edge); margin-top: 24px; padding-top: 22px; font-size: 14px; }
  .source { display: inline-flex; align-items: center; gap: 9px; font-weight: 600; }
  span, dt { color: var(--muted); }
  dl { margin-top: 12px; font-size: 13px; }
  dl div { display: flex; gap: 15px; justify-content: space-between; margin-top: 7px; }
  dt { flex-shrink: 0; }
  dd { text-align: right; }
</style>
