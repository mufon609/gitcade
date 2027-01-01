<script lang="ts">
  import Metadata from '#lib/Metadata.svelte';
  import Game from '#lib/game/Game.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let game = $derived(data.game);
</script>

<Metadata title={game.name} description={game.description} cover={game.media.cover} />

{#key game.slug}
  <Game {game} />
{/key}
