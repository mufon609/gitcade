/**
 * Coilmunch bootstrap (host glue). The GAME is data — game.json + config.json + the
 * three JSON scenes (title → play → over) wired by `flow.on` edges, composing
 * @gitcade/library + SDK parts plus two custom parts (`snake-body`, `snake-guard`).
 *
 * The screen flow is data (scene `flow`, `tap-emit`, declarative `persist`), so this
 * file keeps ONLY host concerns that have no data primitive: the library audio,
 * screen juice (flash/shake), the mobile touch d-pad (which drives the data-defined
 * `move` ACTION via `input.setActionVector` — the keyboard half is the `input-actions`
 * system), and a pause toggle (freezing the sim is a host-loop concern). No balance
 * or game logic lives here.
 */
import { createGame, attachHotReload } from "@gitcade/sdk";
import { createLibraryRegistry, LibraryAudioPlayer, ScreenEffects, attachScreenEffects } from "@gitcade/library";
import manifest from "../game.json";
import config from "../config.json";
import title from "./scenes/title.json";
import play from "./scenes/play.json";
import over from "./scenes/over.json";
import { registerCustomBehaviors } from "./custom-behaviors/index.js";
import { autoStorage } from "@gitcade/sdk";
import { attachAudioChrome } from "@gitcade/library";

const registry = createLibraryRegistry();
registerCustomBehaviors(registry);

const audio = new LibraryAudioPlayer();
// Audio level is data: $cfg.volume (default 0.6), so it's tunable like any balance value.
audio.setVolume(typeof (config as Record<string, number>).volume === "number" ? (config as Record<string, number>).volume : 0.6);
const canvas = document.getElementById("game") as HTMLCanvasElement;

// --- screen juice (presentation only) ---------------------------------------
// SCREEN effects are reserved for big, infrequent moments. Death is one: the same
// `snake-dead` the play scene's `flow.on` edge routes to game-over gets a shake +
// red flash — proportionate to losing the run. Eating a coin is the single most
// frequent action, so it does NOT get a full-screen flash (that reads as a strobe);
// its feedback is LOCAL — the `sparkle` FX system in play.json bursts particles at
// the eaten cell, plus the existing `collect` sound.
const fx = new ScreenEffects();
const fxOverlay = document.getElementById("fx-overlay");
attachScreenEffects(fx, canvas, fxOverlay);

/**
 * The game's sources. A mutable binding ONLY so dev hot reload can swap in edited JSON; the
 * production bundle never reassigns it (the `import.meta.hot` block is stripped from the build).
 */
let sources = { manifest, config, scenes: [title, play, over] };

/** One seed per dev session: each reload replays THIS session, and a fresh page is a fresh run. */
const DEV_SEED = Math.floor(Math.random() * 0x7fffffff);

/**
 * Build a fully-wired game. Everything that binds to a WORLD is wired here, because a hot reload
 * replaces the Game and its World outright — anything bound to the previous one is bound to a
 * corpse. Everything canvas- or document-level (the FX overlay, the audio chrome) is attached once
 * outside and survives across reloads.
 */
function build() {
  const built = createGame(sources, {
    canvas,
    registry,
    audio,
    storage: autoStorage(manifest.slug),
    pauseKeys: ["Escape", "KeyP"],
    pauseScenes: ["play"],
    // Recording is what makes a reload able to replay the session back to where you were, so it is
    // on only in dev. A per-session seed keeps that session internally reproducible while leaving
    // the shipped build on its normal unseeded RNG.
    ...(import.meta.env.DEV ? { seed: DEV_SEED, record: true as const } : {}),
  });
  fx.bindToEvents(built.world, {
    "snake-dead": (f) => {
      f.shake(12, 0.45, 36);
      f.flash("#b13e53", 0.3);
    },
  });
  return built;
}

const handle = attachHotReload({ build });

// --- audio/pause chrome (library-owned) ---------------------------------------
// One shared gate (muted || paused || hidden), the mute button + KeyM, the pause
// button/overlay on the SDK's pause-changed, the visibilitychange re-gate, and the
// gesture unlock. Scenes declare their `music`; the runtime starts it and the
// chrome re-arms it whenever the gate re-opens. `game` is the ACCESSOR form, so the
// chrome follows a hot reload onto the new game instead of gating a discarded one.
const chrome = attachAudioChrome({
  audio,
  game: () => handle.current(),
  muteButton: document.getElementById("mute-btn"),
  pauseButton: document.getElementById("pause-btn"),
  pauseOverlay: document.getElementById("pause-overlay"),
});
chrome.wirePause(handle.current());

// --- mobile touch: DATA, not host code ----------------------------------------
// The `move` action's binding (input-actions, play.json) carries an analog `zone` — the SDK's
// virtual-stick source, unified with the keyboard axis in one logical action — so touch steering
// needs no DOM pad and no synthesized events. The #touch element is pure decoration (a stick
// outline shown on coarse pointers; pointer-events: none, so touches land on the canvas zone).

// --- DEV: hot reload by deterministic re-simulation ---------------------------
// Edit a scene or a balance number and the session does NOT restart: the game is rebuilt from the
// new data at the same seed and the session's recorded input is replayed into it, landing on the
// same frame. You get the run you WOULD have had if the new numbers had been there all along.
// Stripped entirely from a production build.
if (import.meta.hot) {
  import.meta.hot.accept(
    ["../config.json", "./scenes/title.json", "./scenes/play.json", "./scenes/over.json"],
    ([nextConfig, nextTitle, nextPlay, nextOver]) => {
      sources = {
        manifest,
        config: nextConfig?.default ?? sources.config,
        scenes: [
          nextTitle?.default ?? sources.scenes[0],
          nextPlay?.default ?? sources.scenes[1],
          nextOver?.default ?? sources.scenes[2],
        ],
      };
      const report = handle.reload();
      chrome.wirePause(handle.current());
      console.info(
        `[hot reload] replayed ${report.frames} frames onto the new data → ${report.sceneId}` +
          (report.identical ? " (simulation unchanged)" : ""),
      );
    },
  );
}
