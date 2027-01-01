import type { Game } from "@gitcade/sdk";
import { PAUSE_CHANGED, supportsMusic, type AudioPlayer } from "@gitcade/sdk";

/**
 * The audio/pause HOST CHROME — the one `muted || paused || hidden` audio gate plus the mute
 * button, mute key, pause button, and pause overlay every game's bootstrap wired by hand (~60
 * near-identical lines per game, already drifting between copies). Host-side CODE like
 * {@link attachScreenEffects} / {@link attachReplayIntro}: it orchestrates the DOM + a Game's
 * pause lifecycle, registers no runtime type, and adds no CATALOG entry.
 *
 * What it owns (one source of truth, so the concerns can't fight over the gain):
 *  - **The gate.** Audio is OFF while the player muted, the sim is paused (manual OR the SDK's
 *    tab-hide auto-pause), or the tab is hidden. `setMuted(true)` stops the music loop, so every
 *    un-gate re-arms the ACTIVE scene's declared `scene.music` (or {@link AudioChromeOptions.fallbackMusic}
 *    for a host that routes music itself) — a music-capable player only; the base SDK player skips it.
 *  - **The gesture unlock.** Browsers start the AudioContext suspended; the first pointer/key
 *    gesture resumes it and runs the gate once, so a scene-declared track becomes audible.
 *  - **The chrome.** Mute button glyph (🔇/🔊) + click, the mute key (default `KeyM`), the pause
 *    button → `togglePause`, the pause overlay shown/hidden on the SDK's `pause-changed`, and the
 *    `visibilitychange` re-gate.
 *
 * The pausable game is a `Game` — or, for a MULTI-Game orchestrator (duskwisp's campaign / menu /
 * practice-mode loop), an ACCESSOR returning whichever game is currently live (`null` while none
 * is, e.g. during an Echo replay). A static game is pause-wired at attach; an orchestrator calls
 * {@link AudioChrome.wirePause} on each live game it boots instead.
 */
export interface AudioChromeOptions {
  /** The shared player to gate (the library's music-capable player, or the base SDK one). */
  audio: AudioPlayer;
  /** The pausable game, or an accessor returning the CURRENTLY live one (`null` = none). */
  game: Game | (() => Game | null);
  /** Mute-toggle button (glyph + click), e.g. `#mute-btn`. Null/omitted ⇒ no button. */
  muteButton?: ChromeButton | null;
  /** Pause-toggle button, e.g. `#pause-btn`. Null/omitted ⇒ no button. */
  pauseButton?: ChromeButton | null;
  /** Overlay shown while paused, e.g. `#pause-overlay`. Null/omitted ⇒ none. */
  pauseOverlay?: ChromeOverlay | null;
  /** `KeyboardEvent.code` that toggles mute (default `"KeyM"`; `""` disables). */
  muteKey?: string;
  /** CSS `display` value the overlay shows with (default `"grid"`). */
  overlayDisplay?: string;
  /**
   * Track to (re)arm when the gate opens and the active scene declares no `scene.music` — for a
   * host that starts music itself instead of declaring it per scene (duskwisp's multi-Game routing).
   * Omit for the normal data path: scenes declare `music`, the runtime starts it, and the gate
   * only ever re-arms the declared track.
   */
  fallbackMusic?: string;
}

/** The minimal button surface the chrome touches — an `HTMLElement` satisfies it structurally. */
export interface ChromeButton {
  textContent: string | null;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** The minimal overlay surface the chrome touches — an `HTMLElement` satisfies it structurally. */
export interface ChromeOverlay {
  style: { display: string };
}

/** The attached chrome: the shared gate + teardown (see {@link attachAudioChrome}). */
export interface AudioChrome {
  /** Re-evaluate the gate now (mute/pause/hidden → `setMuted`; open → re-arm the music track). */
  syncAudio(): void;
  /** Flip the player mute, update the glyph, re-gate. (What the button and the mute key call.) */
  toggleMute(): void;
  /** Is the player-muted flag set (the button state, not the derived gate)? */
  readonly muted: boolean;
  /**
   * Wire one game's `pause-changed` → overlay + re-gate. Called automatically for a static
   * `game`; a multi-Game orchestrator calls it on each live game it boots (the subscription dies
   * with that game's world, so there is nothing to unwind between runs).
   */
  wirePause(game: Game): void;
  /** Detach every listener this attach installed. Idempotent. */
  stop(): void;
}

/**
 * Attach the audio/pause chrome. Safe headless (no `window`/`document` ⇒ the DOM listeners are
 * skipped; the returned gate still works, so a unit test can drive `syncAudio`/`toggleMute`
 * against fake buttons). Returns the chrome handle; call {@link AudioChrome.stop} to detach.
 */
export function attachAudioChrome(opts: AudioChromeOptions): AudioChrome {
  const audio = opts.audio;
  const resolve: () => Game | null = typeof opts.game === "function" ? opts.game : () => opts.game as Game;
  const muteKey = opts.muteKey ?? "KeyM";
  const overlayDisplay = opts.overlayDisplay ?? "grid";

  let userMuted = false;
  const teardowns: Array<() => void> = [];

  const renderGlyph = (): void => {
    if (opts.muteButton) opts.muteButton.textContent = userMuted ? "🔇" : "🔊";
  };

  const syncAudio = (): void => {
    const hidden = typeof document !== "undefined" && document.hidden;
    const off = userMuted || (resolve()?.isPaused() ?? false) || hidden;
    audio.setMuted(off);
    // setMuted(true) tears the music loop down; on un-gate, re-arm the ACTIVE scene's declared
    // track (the runtime starts it on scene load — this restores it after a mute/pause/tab-hide),
    // or the host's fallback track when the scene declares none. Same-track re-entry is a no-op.
    if (!off && supportsMusic(audio)) {
      const track = resolve()?.scene.music ?? opts.fallbackMusic;
      if (track) audio.startMusic(track);
    }
  };

  const toggleMute = (): void => {
    userMuted = !userMuted;
    renderGlyph();
    syncAudio();
  };

  renderGlyph();

  if (opts.muteButton) {
    const btn = opts.muteButton;
    btn.addEventListener("click", toggleMute);
    teardowns.push(() => btn.removeEventListener("click", toggleMute));
  }
  if (opts.pauseButton) {
    const btn = opts.pauseButton;
    const onPause = (): void => resolve()?.togglePause();
    btn.addEventListener("click", onPause);
    teardowns.push(() => btn.removeEventListener("click", onPause));
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    // The gesture unlock: resume the suspended AudioContext on the first interaction and run the
    // gate once, so the scene-declared track becomes audible. resume() is idempotent, and the
    // same-track re-arm is a no-op, so firing on every gesture is harmless.
    const onGesture = (): void => {
      audio.resume();
      syncAudio();
    };
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);
    teardowns.push(() => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    });

    if (muteKey) {
      const onKey = (e: KeyboardEvent): void => {
        if (e.code === muteKey) {
          e.preventDefault();
          toggleMute();
        }
      };
      window.addEventListener("keydown", onKey);
      teardowns.push(() => window.removeEventListener("keydown", onKey));
    }
  }

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    // The SDK auto-pauses the sim on tab-hide; re-gate so the music loop doesn't play to an
    // empty room (and comes back on return, unless muted/paused).
    const onVis = (): void => syncAudio();
    document.addEventListener("visibilitychange", onVis);
    teardowns.push(() => document.removeEventListener("visibilitychange", onVis));
  }

  const wirePause = (game: Game): void => {
    // The SDK owns the freeze + the pause keys; it emits `pause-changed` and the chrome reacts:
    // overlay + re-gate. The listener lives on that game's world (dies with it).
    PAUSE_CHANGED.on(game.world, (p) => {
      if (opts.pauseOverlay) opts.pauseOverlay.style.display = p.paused ? overlayDisplay : "none";
      syncAudio();
    });
  };

  // A static game is pause-wired here; an orchestrator (accessor form) wires each live game.
  if (typeof opts.game !== "function") wirePause(opts.game);

  let stopped = false;
  return {
    syncAudio,
    toggleMute,
    get muted(): boolean {
      return userMuted;
    },
    wirePause,
    stop(): void {
      if (stopped) return;
      stopped = true;
      for (const t of teardowns) t();
    },
  };
}
