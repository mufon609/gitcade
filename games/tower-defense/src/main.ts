/**
 * Tower Defense bootstrap (host glue). The GAME is data — game.json + config.json +
 * src/scenes/{title,play,over}.json composing @gitcade/library + SDK parts and two
 * custom systems (`tower-build`, `creep-accounting`). 100% of the balance is in
 * config.json (no value is hardcoded in host glue).
 *
 * What stays host (no data primitive covers it):
 *   • the HTML upgrade bar (rich cost labels + affordability dimming the canvas
 *     renderer can't do) — it only SETS the data `upgradeRequest` flag;
 *   • a residual mirror for the two-value outcome summary (the single-value HUD
 *     readouts — Gold/Wave/Leaked/best/outcome title — are DATA, via the library
 *     `format-binding` system in each scene);
 *   • a screen-FX juice bind + the audio gesture.
 */
import { createGame, SCENE_CHANGED } from "@gitcade/sdk";
import type { World } from "@gitcade/sdk";
import { createLibraryRegistry, LibraryAudioPlayer, ScreenEffects, attachScreenEffects } from "@gitcade/library";
import manifest from "../game.json";
import config from "../config.json";
import title from "./scenes/title.json";
import play from "./scenes/play.json";
import over from "./scenes/over.json";
import { registerCustomBehaviors } from "./custom-behaviors/index.js";
import { autoStorage } from "@gitcade/sdk";
import { attachAudioChrome, upgradeNextCost } from "@gitcade/library";

const cfg = config as Record<string, number>;

const registry = createLibraryRegistry();
registerCustomBehaviors(registry);

const audio = new LibraryAudioPlayer();
// Audio level is data: $cfg.volume (default 0.6), so it's tunable like any balance value.
audio.setVolume(typeof cfg.volume === "number" ? cfg.volume : 0.6);
const canvas = document.getElementById("game") as HTMLCanvasElement;
const game = createGame(
  { manifest, config, scenes: [title, play, over] },
  { canvas, registry, audio, storage: autoStorage(manifest.slug), pauseKeys: ["Escape", "KeyP"], pauseScenes: ["play"] },
);
const world = game.world;
const playing = () => game.scene.id === "play";

// --- upgrade bar → data request flag (HTML chrome; the economy is data) --------
// The bottom bar stays HTML host UI (rich cost labels + affordability dimming),
// but it only SETS the `upgradeRequest` flag the data `upgrade-tree` consumes — no
// economy logic lives here.
const upgradeDefs = [
  { up: "range", label: "Range", cost: cfg.upgradeRangeCost, growth: cfg.upgradeRangeGrowth, max: cfg.upgradeRangeMax },
  { up: "firerate", label: "Fire rate", cost: cfg.upgradeFirerateCost, growth: cfg.upgradeFirerateGrowth, max: cfg.upgradeFirerateMax },
  { up: "bounty", label: "Bounty", cost: cfg.upgradeBountyCost, growth: cfg.upgradeBountyGrowth, max: cfg.upgradeBountyMax },
];
const upgradeButtons = new Map<string, HTMLButtonElement>();
document.querySelectorAll<HTMLButtonElement>("#tdbar button[data-up]").forEach((b) => {
  upgradeButtons.set(b.dataset.up!, b);
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (playing()) world.state.upgradeRequest = b.dataset.up!;
  });
});

const labelCache = new Map<string, string>();
function updateBar(w: World): void {
  const gold = (w.state.gold as number) ?? 0;
  const levels = (w.state.upgrades as Record<string, number>) ?? {};
  for (const def of upgradeDefs) {
    const btn = upgradeButtons.get(def.up);
    if (!btn) continue;
    const owned = levels[def.up] ?? 0;
    const maxed = def.max > 0 && owned >= def.max;
    // The library exports the upgrade-tree curve, so the shown price IS the charged price.
    const c = upgradeNextCost(def.cost, def.growth, owned);
    const lvl = owned > 0 ? ` ·L${owned}` : "";
    const html = `<b>${def.label} +${lvl}</b>${maxed ? "MAX" : `${c}g`}`;
    if (labelCache.get(def.up) !== html) {
      btn.innerHTML = html;
      labelCache.set(def.up, html);
    }
    const op = maxed || gold < c ? "0.5" : "1";
    if (btn.style.opacity !== op) btn.style.opacity = op;
  }
}

// --- per-scene chrome (event-driven, no polling) --------------------------------
// The engine announces every loadScene on the `scene-changed` channel — the bar shows with the
// play scene, and the two-value outcome summary is written ONCE on entering "over" (one
// format-binding writes one value; this line interpolates wave AND leaked).
const bar = document.getElementById("tdbar");
function onScene(sceneId: string): void {
  if (bar) bar.style.display = sceneId === "play" ? "flex" : "none";
  if (sceneId === "over") {
    world.state.outcomeSummary = `Reached wave ${Math.max(1, (world.state.wave as number) ?? 0)} · leaked ${(world.state.leaked as number) ?? 0}`;
  }
}
SCENE_CHANGED.on(world, (p) => onScene(p.sceneId));
onScene(game.scene.id); // the boot scene loaded before this listener attached

// --- HTML upgrade-bar VALUE mirror (per-frame by design) -------------------------
// Prices/affordability track gold + purchases every frame (the labelCache/opacity guards make
// an unchanged frame a no-op) — a live value binding, not a scene poll.
function mirror(): void {
  if (playing()) updateBar(world);
  requestAnimationFrame(mirror);
}
requestAnimationFrame(mirror);

// --- screen-FX juice (presentation only) ---------------------------------------
// Screen-level FX is reserved for SCREEN-WIDE, low-frequency events: a life lost to
// a leak (a brief red vignette) and game-over (a hard shake). Routine, high-frequency
// actions — placing a turret, a denied mis-tap — get LOCAL feedback instead, emitted
// at the cell by the data `sparkle`/`explosion` systems in play.json, so they never
// flash the whole screen. A creep kill keeps a tiny 3px shake to punch the local death
// burst (the `explosion` system) without flashing.
const fx = new ScreenEffects();
fx.bindToEvents(world, {
  "creep-killed": (f) => f.shake(3, 0.1, 50),
  "creep-leaked": (f) => f.flash("#b13e53", 0.18),
  gameover: (f) => f.shake(12, 0.45, 36),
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

game.start();
