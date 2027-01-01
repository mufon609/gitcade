<script lang="ts">
  import { tick } from 'svelte';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';
  import { manifest, requirements, instructions } from './requirements';

  let copied = $state(false);
  let manual = $state(false);
  let field = $state<HTMLTextAreaElement>();

  async function copy() {
    try {
      await navigator.clipboard.writeText(instructions);
      copied = true;
      manual = false;
    } catch {
      manual = true;
      await tick();
      field?.focus();
      field?.select();
    }
  }
</script>

<section aria-labelledby="checklist">
  <div class="heading">
    <h2 id="checklist">Repo checklist</h2>
    <button class="button" onclick={copy}>
      {#if copied}<Check size={16} />Copied{:else}<Copy size={16} />Copy for AI{/if}
    </button>
  </div>
  <span role="status" class="sr">{copied ? 'Requirements and game.json copied' : ''}</span>
  {#if manual}
    <label>Copy these instructions into your AI chat
      <textarea readonly bind:this={field} value={instructions}></textarea>
    </label>
  {/if}
  <ul>
    {#each requirements as item, i (item.title)}
      <li>
        <span class="symbol"><item.icon size={20} /></span>
        <div>
          <h3>{item.title}{#if item.optional} <span class="muted">Optional</span>{/if}</h3>
          <p>{item.text}</p>
          {#if i === 0}
            <details>
              <summary class="link">Example game.json</summary>
              <pre><code>{manifest}</code></pre>
            </details>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
</section>

<style>
  .heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
  .button { color: var(--green); font-size: 13px; min-height: 38px; }
  ul { padding: 0; }
  li { display: flex; gap: 15px; padding: 18px 0; }
  li + li { border-top: 1px solid var(--edge); }
  .symbol {
    background: #242036; color: #cab1ff; display: grid; place-items: center;
    flex: 0 0 38px; height: 38px; border-radius: 11px;
  }
  li > div { min-width: 0; }
  h3 { font-size: 16px; font-weight: 640; letter-spacing: -.02em; }
  .muted { font-size: 12px; margin-left: 6px; font-weight: 500; }
  p, label { font-size: 14px; color: #c0bfcf; line-height: 1.62; margin-top: 6px; }
  summary { cursor: pointer; font-size: 13px; padding: 8px 0 2px; }
  pre, textarea {
    margin: 10px 0 0; padding: 14px; border-radius: 12px;
    background: var(--plate); color: var(--ink); font-size: 13px;
  }
  pre { white-space: pre-wrap; }
  textarea { width: 100%; height: 150px; }
  @media (max-width: 600px) {
    h2 { font-size: 19px; }
    li { gap: 12px; }
    .button { padding-inline: 10px; }
    .symbol { flex-basis: 32px; height: 32px; }
  }
</style>
