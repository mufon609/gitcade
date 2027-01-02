<script lang="ts">
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { product } from '#lib/site.ts';

  let missing = $derived(page.status === 404);
  let game = $derived(page.route.id === '/games/[slug]');
  let title = $derived(missing ? game ? 'Game not found' : 'Page not found' : 'Unable to load this page');
</script>

<svelte:head><title>{title} · {product}</title></svelte:head>
<div class="wrap">
  <img src="/sprite.svg" width="68" height="62" alt="" />
  <span>{page.status}</span>
  <h1>{title}</h1>
  <p class="muted">{missing && !game ? 'This address doesn’t lead to a page. Check the link or pick a game.' : page.error?.message}</p>
  <div>
    {#if !missing}<button class="button" onclick={() => location.reload()}>Try again</button>{/if}
    <a class="button primary" href={resolve('/')}>Browse games</a>
  </div>
</div>

<style>
  .wrap { text-align: center; padding: 12vh 0; }
  img { margin: 0 auto 20px; }
  span { color: var(--green); font-weight: 700; letter-spacing: .2em; }
  h1 { margin: 10px 0; }
  p { margin-bottom: 26px; }
</style>
