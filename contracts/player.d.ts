// <game-player>: runs one game safely. Loaded from /player.js, a module script. See README.md.

export interface GamePlayerElement extends HTMLElement {
  /** Fill the screen, or come back. Call it from a click or key press. */
  toggleFullscreen(): Promise<void>;
  readonly isFullscreen: boolean;
  /** Start the game again from scratch. Saves are kept. */
  restart(): void;
}

export interface GamePlayerEvents {
  /** The game's page has loaded and has the keyboard. */
  ready: CustomEvent<void>;
  /** The game stored something. */
  saved: CustomEvent<void>;
  /** It cannot be played. `message` is written for the visitor. */
  failed: CustomEvent<{ message: string }>;
  /** Full screen was entered or left, by any means. */
  fullscreen: CustomEvent<{ on: boolean }>;
}

export interface GamePlayerAttributes {
  slug: string;
  /** Defaults to the branch the game is published from. */
  branch?: string;
}
