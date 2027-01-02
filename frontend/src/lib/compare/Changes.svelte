<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import Equal from '@lucide/svelte/icons/equal';
  import type { ConfigChange } from '$contracts/api';
  import { count } from '#lib/site.ts';

  let { changes }: { changes: ConfigChange[] | null } = $props();
  let query = $state('');
  let rows = $derived(changes?.filter(item => item.key.toLowerCase().includes(query.trim().toLowerCase())) ?? []);

  function value(input: ConfigChange['before']) {
    return typeof input === 'string' ? JSON.stringify(input) : String(input);
  }
</script>

<section aria-labelledby="changes">
  <div class="heading">
    <div>
      <h2 id="changes">Balance changes {#if changes}<span>{changes.length.toLocaleString('en')}</span>{/if}</h2>
      <p>These values come from the latest code, which may be newer than the playable builds.</p>
    </div>
    {#if changes && changes.length > 10}
      <label class="field">
        <Search size={18} />
        <input type="search" aria-label="Filter settings" placeholder="Filter settings" bind:value={query} />
      </label>
    {/if}
  </div>
  {#if changes === null}
    <div class="empty">
      <CircleHelp size={23} />
      <div><h3>Can’t tell what changed</h3>
        <p>At least one version has no readable balance settings.</p>
      </div>
    </div>
  {:else if changes.length === 0}
    <div class="empty">
      <Equal size={23} />
      <div><h3>All balance values match</h3>
        <p>Other parts of the games might still differ.</p>
      </div>
    </div>
  {:else}
    <span class="sr" role="status">{count(rows.length, 'setting')} shown</span>
    <table>
      <caption class="sr">Balance settings that differ between the before and after versions</caption>
      <thead><tr><th scope="col">Setting</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>
        {#each rows as item (item.key)}
          <tr>
            <th scope="row">{item.key}</th>
            <td>{#if item.before === null}<span>Added</span>{:else}{value(item.before)}{/if}</td>
            <td>{#if item.after === null}<span>Removed</span>{:else}{value(item.after)}{/if}</td>
          </tr>
        {:else}
          <tr><td colspan="3">No matching settings. <button class="link" onclick={() => query = ''}>Clear filter</button></td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>

<style>
  section { margin-top: 32px; }
  .heading, .empty { display: flex; gap: 14px; }
  .heading { margin-bottom: 16px; justify-content: space-between; align-items: center; flex-wrap: wrap; }
  h2 { display: flex; align-items: center; gap: 10px; }
  h2 span { color: var(--green); font-size: 14px; background: #baff5414; padding: 3px 8px; border-radius: 7px; }
  h3 { font-size: 16px; }
  p { font-size: 13px; color: var(--muted); margin-top: 6px; }
  .field { flex-basis: 240px; }
  .empty { align-items: flex-start; padding: 23px; background: var(--plate); border-radius: 14px; border: 1px solid var(--edge); }
  .empty :global(svg) { color: #cab2ff; }
  table { width: 100%; table-layout: fixed; text-align: left; border-spacing: 0; font-size: 14px; }
  th, td { padding: 13px 20px; }
  thead th { font-size: 13px; position: sticky; top: 0; background: #252430; }
  thead th:first-child { border-radius: 11px 0 0 11px; width: 42%; }
  thead th:nth-child(2) { color: var(--before); }
  thead th:last-child { border-radius: 0 11px 11px 0; color: var(--green); }
  tbody :is(th, td) { border-bottom: 1px solid var(--edge); font-weight: 480; }
  tbody tr:hover { background: #ffffff06; }
  td { font: 15px/1.55 ui-monospace, monospace; color: #e6dcff; white-space: pre-wrap; }
  td:last-child { color: var(--green); }
  td span { font: 500 12px/1.5 'Sora Variable', sans-serif; color: var(--muted); }
  @media (max-width: 650px) {
    section { margin-top: 24px; }
    .field { flex-basis: 100%; }
    table, td { font-size: 13px; }
    th, td { padding: 12px 7px; }
    .empty { padding: 16px; }
  }
</style>
