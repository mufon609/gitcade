/**
 * Hoverdip bootstrap (host glue). The GAME is data — game.json + config.json +
 * the three JSON scenes (title → play → over) wired by `flow.on` edges, composing
 * @gitcade/library + SDK parts plus the custom `thrust-lift` one-button behavior.
 *
 * The screen flow is DATA (scene `flow`, `tap-emit`, declarative `persist`). This
 * file keeps ONLY host concerns that have no data primitive: the library audio,
 * screen juice (flash/shake on crash), and a pause toggle (freezing the sim is a
 * host-loop concern). No balance or game logic lives here.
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
// Bind the crash event → shake/flash; it is the same `crash` the play scene's
// `flow.on` edge routes to the game-over scene.
const fx = new ScreenEffects();
fx.bindToEvents(game.world, {
  crash: (f) => {
    f.shake(16, 0.55, 34);
    f.flash("#b13e53", 0.4);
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

// --- mobile touch: no host glue needed --------------------------------------
// Touch-to-fly is pure DATA: the `input-actions` system in play.json binds the
// `thrust` action to a full-canvas `rect`, so HOLDING ANYWHERE on the canvas lifts
// (the classic one-button control) and `thrust-lift` reads it via `thrustAction` — the
// same logical action the keyboard feeds. (The window `pointerdown` listener above
// still unlocks audio on the first touch.)

game.start();
