<script lang="ts">
  import type { Snippet } from 'svelte';
  import X from '@lucide/svelte/icons/x';

  let { title, children, onclose }: { title: string; children: Snippet; onclose?: () => void } = $props();
  let dialog: HTMLDialogElement;

  export function open() {
    if (!dialog.open) dialog.showModal();
  }

  export function close() {
    dialog.close();
  }
</script>

<dialog bind:this={dialog} {onclose} aria-label={title} closedby="any">
  <div class="heading">
    <h2>{title}</h2>
    <button class="icon plain" aria-label="Close" onclick={close}><X size={20} /></button>
  </div>
  {@render children()}
</dialog>

<style>
  dialog {
    background: var(--plate);
    border: 1px solid #383747;
    color: var(--ink);
    width: min(450px, 100% - 28px);
    max-height: 92dvh;
    padding: clamp(22px, 4vw, 32px);
    border-radius: 20px;
    box-shadow: 0 24px 80px #06060b88;
    overflow-wrap: anywhere;
  }
  dialog::backdrop { background: #04040ac9; backdrop-filter: blur(5px); }
  .heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
  .heading h2 { font-size: 24px; }
  .icon { margin: -9px -9px -9px 4px; }
  @media (max-height: 470px) {
    dialog { width: min(540px, 100% - 28px); padding: 20px; }
    .heading { margin-bottom: 12px; }
    .heading h2 { font-size: 21px; }
  }
</style>
