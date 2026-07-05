import { describe, it, expect } from "vitest";
import { Game, SceneSchema, type AudioPlayer } from "@gitcade/sdk";
import { attachAudioChrome, type ChromeButton, type ChromeOverlay } from "../src/audio/audio-chrome.js";

/**
 * 1.14.0 — `attachAudioChrome`: the audio/pause host chrome every game bootstrap duplicated
 * (~60 near-identical lines ×7, already drifting) as ONE library helper. Headless-driveable:
 * with no window/document the DOM listeners are skipped, and the gate + buttons are exercised
 * directly against fakes (an HTMLElement satisfies the same structural surfaces in a browser).
 */

/** A fake music-capable player that records the gate + track calls. */
function fakeAudio() {
  const calls: string[] = [];
  const audio = {
    setMuted: (m: boolean) => calls.push(`muted:${m}`),
    resume: () => calls.push("resume"),
    play: () => {},
    startMusic: (t: string) => calls.push(`music:${t}`),
    stopMusic: () => calls.push("music:stop"),
  } as unknown as AudioPlayer;
  return { audio, calls };
}

function fakeButton(): ChromeButton & { click(): void } {
  const listeners: Array<() => void> = [];
  return {
    textContent: null,
    addEventListener: (_t, l) => listeners.push(l),
    removeEventListener: (_t, l) => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    },
    click: () => {
      for (const l of [...listeners]) l();
    },
  };
}

function makeGame(music?: string): Game {
  const scene = SceneSchema.parse({ id: "play", ...(music ? { music } : {}), entities: [], systems: [] });
  return new Game({ scenes: [scene], config: {}, canvas: null });
}

describe("attachAudioChrome — the shared muted||paused||hidden gate", () => {
  it("wires a static game's pause: overlay + gate + scene-track re-arm", () => {
    const { audio, calls } = fakeAudio();
    const overlay: ChromeOverlay = { style: { display: "none" } };
    const game = makeGame("action");
    attachAudioChrome({ audio, game, pauseOverlay: overlay });

    game.togglePause();
    expect(overlay.style.display).toBe("grid");
    expect(calls).toContain("muted:true");

    calls.length = 0;
    game.togglePause();
    expect(overlay.style.display).toBe("none");
    expect(calls).toContain("muted:false");
    expect(calls).toContain("music:action"); // the ACTIVE scene's declared track re-armed
  });

  it("toggleMute flips the glyph and holds the gate closed across an unpause", () => {
    const { audio, calls } = fakeAudio();
    const btn = fakeButton();
    const game = makeGame("action");
    const chrome = attachAudioChrome({ audio, game, muteButton: btn });
    expect(btn.textContent).toBe("🔊"); // initial glyph

    btn.click(); // player mutes
    expect(chrome.muted).toBe(true);
    expect(btn.textContent).toBe("🔇");
    expect(calls).toContain("muted:true");

    calls.length = 0;
    game.togglePause();
    game.togglePause(); // unpaused, but still player-muted → the gate stays closed, no re-arm
    expect(calls).toContain("muted:true");
    expect(calls.filter((c) => c.startsWith("music:action"))).toEqual([]);

    calls.length = 0;
    chrome.toggleMute(); // unmute → gate opens, track re-arms
    expect(chrome.muted).toBe(false);
    expect(calls).toContain("muted:false");
    expect(calls).toContain("music:action");
  });

  it("accessor form: a multi-Game host resolves the live game per check, with a fallback track", () => {
    const { audio, calls } = fakeAudio();
    let live: Game | null = null;
    const overlay: ChromeOverlay = { style: { display: "none" } };
    const chrome = attachAudioChrome({
      audio,
      game: () => live,
      pauseOverlay: overlay,
      fallbackMusic: "action", // the host routes music itself; scenes declare none
    });

    chrome.syncAudio(); // no live game: not paused → gate open → the FALLBACK track arms
    expect(calls).toContain("muted:false");
    expect(calls).toContain("music:action");

    live = makeGame(); // a live game boots (its scene declares no music) — orchestrator wires it
    chrome.wirePause(live);
    calls.length = 0;
    live.togglePause();
    expect(overlay.style.display).toBe("grid");
    expect(calls).toContain("muted:true");

    const pauseBtn = fakeButton();
    const chrome2 = attachAudioChrome({ audio, game: () => live, pauseButton: pauseBtn });
    pauseBtn.click(); // pause button forwards to the CURRENT live game's toggle
    expect(live.isPaused()).toBe(false); // was paused → toggled back
    chrome2.stop();
    chrome.stop();
  });
});
