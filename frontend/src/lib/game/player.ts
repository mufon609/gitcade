import type { GamePlayerAttributes, GamePlayerElement, GamePlayerEvents } from '$contracts/player';

declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'game-player': HTMLAttributes<GamePlayerElement> & GamePlayerAttributes & {
      onready: (event: GamePlayerEvents['ready']) => void;
      onfailed: (event: GamePlayerEvents['failed']) => void;
      onfullscreen: (event: GamePlayerEvents['fullscreen']) => void;
    };
  }
}

let loading: Promise<void> | undefined;
let failures = 0;

export function loadPlayer() {
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    // Failed modules are cached per document. A fragment gives the retry a new
    // module identity without changing the HTTP request to the player host.
    script.src = failures ? '/player.js#retry-' + failures : '/player.js';
    function fail() {
      failures++;
      script.remove();
      loading = undefined;
      reject(new Error('Unable to load the player.'));
    }
    script.onload = () => customElements.get('game-player') ? resolve() : fail();
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

// Keep the mounted player in its original DOM position, including in the larger view.
export function isolateView(view: HTMLElement) {
  const hidden: HTMLElement[] = [];
  for (let node: HTMLElement | null = view; node?.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
        hidden.push(sibling);
        sibling.inert = true;
      }
    }
  }
  return () => hidden.forEach(node => node.inert = false);
}
