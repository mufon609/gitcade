<script lang="ts">
  import { page } from '$app/state';
  import type { Picture } from '$contracts/api';
  import { product, webLink } from './site';

  let { title, description, cover, coverTitle, path }: {
    title: string;
    description: string;
    cover?: Picture | null;
    coverTitle?: string;
    path?: string;
  } = $props();
  let image = $derived(cover && webLink(cover.url) ? cover : {
    url: page.url.origin + '/share.png', width: 1200, height: 630
  });
</script>

<svelte:head>
  <title>{title} · {product}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:site_name" content={product} />
  <meta property="og:type" content="website" />
  <meta property="og:url" content={page.url.origin + (path ?? page.url.pathname)} />
  <meta property="og:image" content={image.url} />
  <meta property="og:image:width" content={String(image.width)} />
  <meta property="og:image:height" content={String(image.height)} />
  <meta property="og:image:alt" content={image === cover ? (coverTitle ?? title) + ' gameplay' : product + ' logo'} />
  <meta name="twitter:card" content="summary_large_image" />
</svelte:head>
