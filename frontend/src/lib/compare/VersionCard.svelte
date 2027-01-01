<script lang="ts">
  import { resolve } from '$app/paths';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Search from '@lucide/svelte/icons/search';
  import { gamePath } from '#lib/site.ts';
  import type { Version } from './choices';

  let { version, label, change, branches }: {
    version: Version;
    label: string;
    change: () => void;
    branches: () => void;
  } = $props();
  let game = $derived(version.game);
</script>

<div class="version">
  <span>{label}</span>
  <button class="branch" aria-label={'Change ' + label + ' branch, ' + version.branch} onclick={branches}>
    <GitBranch size={15} />{version.branch}<ChevronDown size={14} />
  </button>
  <h2>
    <a href={resolve(gamePath(game.slug, version.playable && version.branch !== game.branch ? version.branch : undefined))}>
      {game.name}
    </a>
  </h2>
  <button class="button" aria-label={'Change ' + label + ' game'} onclick={change}><Search size={15} />Change</button>
</div>

<style>
  .version {
    display: grid; align-items: center; grid-template-columns: max-content 1fr auto;
    gap: 5px 12px; padding: 0 2px;
  }
  span { color: var(--tone); font-size: 13px; font-weight: 660; }
  h2 { grid-column: 1 / 3; font-size: clamp(17px, 1.65vw, 24px); line-height: 1.32; }
  a:hover, .branch:hover { color: var(--green); }
  .button { grid-row: 1 / 3; grid-column: 3; min-height: 36px; padding-inline: 12px; font-size: 13px; }
  .branch {
    color: #c7c6d8; display: inline-flex; justify-self: start;
    min-height: 32px; gap: 6px; font-size: 13px; align-items: center;
    padding-inline: 9px; border-radius: 8px; background: var(--plate); text-align: left;
  }
  @media (max-width: 920px) {
    .version { gap: 4px 9px; }
    .button { grid-row: 1; padding-inline: 9px; min-height: 32px; font-size: 12px; }
    h2 { grid-column: 1 / -1; }
  }
</style>
