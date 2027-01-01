<script lang="ts">
  import Share2 from '@lucide/svelte/icons/share-2';
  import Copy from '@lucide/svelte/icons/copy';
  import Modal from '#lib/Modal.svelte';

  let { name, subject = 'game' }: { name: string; subject?: 'game' | 'comparison' } = $props();
  let modal: Modal;
  let field: HTMLInputElement;
  let url = $state('');
  let note = $state('');

  async function share() {
    url = location.href;
    note = '';
    if (navigator.share) {
      try {
        await navigator.share({ title: name, url });
        return;
      } catch (reason) {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
      }
    }
    modal.open();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      note = 'Link copied';
    } catch {
      field.select();
      note = 'Copy the selected link to share this ' + subject + '.';
    }
  }
</script>

<button class="icon" aria-label={'Share ' + subject} title={'Share ' + subject} onclick={share}>
  <Share2 size={19} />
</button>
<Modal bind:this={modal} title={'Share ' + subject}>
  <p>{name}</p>
  <input bind:this={field} aria-label={'Link to ' + subject} readonly value={url} onfocus={() => field.select()} />
  <button class="button primary" onclick={copy}><Copy size={17} />Copy link</button>
  <p role="status">{note}</p>
</Modal>

<style>
  .icon { width: 49px; color: inherit; }
  input { width: 100%; padding: 12px; border-radius: 9px; background: var(--bg); margin: 16px 0; }
  p[role] { margin-top: 9px; color: var(--green); font-size: 13px; }
</style>
