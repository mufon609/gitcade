<script lang="ts">
  import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
  import type { GameDetail } from '$contracts/api';
  import Modal from '#lib/Modal.svelte';

  let { controls, active }: Pick<GameDetail, 'controls'> & { active: boolean } = $props();
  let modal: Modal;
</script>

<button class="button plain" aria-label="Controls" title="Controls" onclick={() => modal.open()}>
  <Gamepad2 size={21} /><span class={{ active }}>Controls</span>
</button>
<Modal title="Controls" bind:this={modal}>
  {#if controls.length}
    <dl>
      {#each controls as control, i (i)}
        <div><dt><kbd>{control.input}</kbd></dt><dd>{control.action}</dd></div>
      {/each}
    </dl>
  {:else}
    <p class="muted">The creator hasn’t listed any controls. Look for instructions inside the game.</p>
  {/if}
</Modal>

<style>
  button.button { font-size: 13px; padding: 0 10px; color: #dedee9; font-weight: 500; }
  dl { display: grid; gap: 18px; font-size: 14px; }
  dl div { display: flex; justify-content: space-between; gap: 18px; align-items: baseline; }
  dt { max-width: 58%; }
  dd { color: #d4d3df; text-align: right; }
  kbd {
    font: inherit; display: inline-block; color: var(--green); padding: 5px 10px;
    border: 1px solid #474852; border-bottom-width: 3px; border-radius: 8px; background: #25252e;
  }
  @container (max-width: 475px) {
    button.button:has(.active) { width: 42px; padding: 0; }
    .active { display: none; }
  }
  @container (max-width: 286px) {
    span { display: none; }
  }
  @media (orientation: landscape) and (max-height: 500px) {
    span { display: none; }
  }
</style>
