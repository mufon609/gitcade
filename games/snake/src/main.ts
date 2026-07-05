/**
 * Snake bootstrap (host glue). The GAME is data — game.json + config.json + the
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
import { createGame } from "@gitcade/sdk";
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
const game = createGame(
  { manifest, config, scenes: [title, play, over] },
  { canvas, registry, audio, storage: autoStorage(manifest.slug), pauseKeys: ["Escape", "KeyP"], pauseScenes: ["play"] },
);

// --- screen juice (presentation only) ---------------------------------------
// SCREEN effects are reserved for big, infrequent moments. Death is one: the same
// `snake-dead` the play scene's `flow.on` edge routes to game-over gets a shake +
// red flash — proportionate to losing the run. Eating a coin is the single most
// frequent action, so it does NOT get a full-screen flash (that reads as a strobe);
// its feedback is LOCAL — the `sparkle` FX system in play.json bursts particles at
// the eaten cell, plus the existing `collect` sound.
const fx = new ScreenEffects();
fx.bindToEvents(game.world, {
  "snake-dead": (f) => {
    f.shake(12, 0.45, 36);
    f.flash("#b13e53", 0.3);
  },
});
const fxOverlay = document.getElementById("fx-overlay");
attachScreenEffects(fx, canvas, fxOverlay);

// --- audio/pause chrome (library-owned) ---------------------------------------
// One shared gate (muted || paused || hidden), the mute button + KeyM, the pause
// button/overlay on the SDK's pause-changed, the visibilitychange re-gate, and the
// gesture unlock. Scenes declare their `music`; the runtime starts it and the
// chrome re-arms it whenever the gate re-opens.
attachAudioChrome({
  audio,
  game,
  muteButton: document.getElementById("mute-btn"),
  pauseButton: document.getElementById("pause-btn"),
  pauseOverlay: document.getElementById("pause-overlay"),
});

// --- mobile touch: DATA, not host code ----------------------------------------
// The `move` action's binding (input-actions, play.json) carries an analog `zone` — the SDK's
// virtual-stick source, unified with the keyboard axis in one logical action — so touch steering
// needs no DOM pad and no synthesized events. The #touch element is pure decoration (a stick
// outline shown on coarse pointers; pointer-events: none, so touches land on the canvas zone).

game.start();
