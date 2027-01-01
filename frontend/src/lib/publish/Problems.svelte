<script lang="ts">
  import { RequestError, message } from '#lib/api.ts';

  let { reason }: { reason: unknown } = $props();
  let problems = $derived(reason instanceof RequestError
    ? reason.errors.filter(problem => problem !== reason.message) : []);
</script>

<div class="error" role="alert">
  <p>{message(reason)}</p>
  {#if problems.length}
    <ul>
      {#each problems as problem, i (i)}
        <li>{problem}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .error {
    padding: 14px 16px; font-size: 14px; line-height: 1.6;
    background: #ff80690d; border: 1px solid #ff94843b; border-radius: 11px;
  }
  ul { padding-left: 18px; color: #ffd3cc; }
  li { margin-top: 6px; }
</style>
