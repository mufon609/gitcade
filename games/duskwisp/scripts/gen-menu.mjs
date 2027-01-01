#!/usr/bin/env node
/**
 * Author games/duskwisp/src/scenes/menu.json from the manifest's level list.
 *
 * The level-select menu is one CARD per level — ~20 entities (frame, label, status/score/time
 * binds, and five gated action buttons of three entities each) plus five `flow.on` `@level` edges —
 * which is infeasible to keep hand-copied per level without drifting (card-2 was card-1 with
 * `level-1→level-2` and y+166, byte-policed by eye). Exactly like `gen-level.mjs` is the
 * deterministic source for the committed level JSON, THIS is the deterministic source for the
 * committed menu: re-run `npm run gen:menu` and the output is byte-identical. Edit the CARD
 * TEMPLATE here, never the generated JSON. Adding a level to `game.json`'s `levels` and re-running
 * is the whole menu change.
 *
 * A generator (not a runtime part) on purpose: the per-level `flow.on` edges are part of the
 * scene — consumed by `Game.loadScene` BEFORE any system runs — so only a build-time source can
 * emit the complete, validator-checked contract (`@level:<id>` edges proven against `levels`,
 * `tap-emit`/`visible-when` gates over the `level-select` projection) as plain static data.
 *
 * What the DATA does at runtime (unchanged): the `level-select` system projects the run-store's
 * progress into flat `<id>:sel` / `<id>:open` / `<id>:status` / `<id>:score` / `<id>:time` keys;
 * `visible-when` swaps the "▶ PLAY" button (unlocked, `:open`) against the four practice buttons
 * (cleared, `:sel`) on the same row; each button is a gated `tap-emit` whose `<action>-<id>` event
 * IS the scene's `@level:<id>` flow key — the host intercepts it to launch the matching mode (the
 * in-engine jump no-ops under `levels: []`, see main.ts `openMenu`).
 *
 * The test suite pins the committed file against this builder (`buildMenuScene`), so the two can
 * never drift — the same committed-vs-generator guard CATALOG.json uses.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { writeSceneGuarded } from "./lib/scene-io.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// --- layout beats (structural geometry; balance never lives in a menu) --------
const SCENE_W = 800;
const CARD_X = 56; // card frame left
const CARD_W = 688;
const CARD_H = 154;
const CARD_TOP = 96; // first card's frame y
const CARD_PITCH = 166; // vertical distance between cards (154 frame + 12 gap)
const PAD_X = 84; // inner content left (and the action row's left edge)
const BTN_W = 152; // one action button
const BTN_H = 44;
const BTN_PITCH = 160; // button left-edge spacing (152 + 8 gap)
const BTN_ROW = 90; // action row's y offset from the card top
const PLAY_W = 632; // the full-row PLAY button spans all four action slots

/** The five actions on a card: PLAY shows while UNLOCKED (`:open`); the practice four while CLEARED (`:sel`). */
const ACTIONS = [
  { key: "play", gate: "open", fill: "#10331f", stroke: "#3ddc84", ink: "#bfffd9" },
  { key: "replay", gate: "sel", fill: "#10331f", stroke: "#3ddc84", ink: "#bfffd9" },
  { key: "echo", gate: "sel", fill: "#1a1340", stroke: "#9a5cff", ink: "#cfb8ff" },
  { key: "race", gate: "sel", fill: "#112a33", stroke: "#28d0ff", ink: "#aef0ff" },
  { key: "trial", gate: "sel", fill: "#33291a", stroke: "#ffd24a", ink: "#ffe9a8" },
];
/** Practice buttons occupy slots 0..3 of the row; PLAY overlays the whole row (visible-when swaps the sets). */
const SLOT = { replay: 0, echo: 1, race: 2, trial: 3 };
const LABEL = { replay: "↻ REPLAY", echo: "▶ ECHO", race: "👻 RACE", trial: "⏱ TRIAL" };

const ui = (id, rest) => ({ id, ...rest, tags: ["ui"] });
const visibleWhen = (key) => ({ type: "visible-when", part: "visible-when@1.0.0", params: { key } });
const tapEmit = (emitOnTap, requireKey) => ({ type: "tap-emit", part: "tap-emit@1.2.0", params: { emitOnTap, requireKey } });

/** One level's card: frame + label + the three projection binds + the five gated action buttons. */
function card(n, levelId) {
  const top = CARD_TOP + (n - 1) * CARD_PITCH;
  const rowY = top + BTN_ROW;
  const out = [
    ui(`card-${n}-frame`, {
      sprite: { kind: "shape", shape: "rect", color: "#150f33", stroke: "#9a5cff", strokeWidth: 2 },
      size: { w: CARD_W, h: CARD_H }, position: { x: CARD_X, y: top }, layer: 2,
    }),
    ui(`card-${n}-label`, {
      sprite: { kind: "text", text: `LEVEL ${n}`, font: "24px monospace", color: "#ffe0a8", align: "left" },
      size: { w: 280, h: 30 }, position: { x: PAD_X, y: top + 14 }, layer: 10,
    }),
    ui(`card-${n}-status`, {
      sprite: { kind: "text", bind: `${levelId}:status`, text: "🔒 LOCKED", font: "16px monospace", color: "#34c2b3", align: "left" },
      size: { w: 320, h: 22 }, position: { x: PAD_X, y: top + 50 }, layer: 10,
    }),
    ui(`card-${n}-score`, {
      sprite: { kind: "text", bind: `${levelId}:score`, text: "", font: "18px monospace", color: "#ffd24a", align: "right" },
      size: { w: 240, h: 24 }, position: { x: CARD_X + CARD_W - 28, y: top + 16 }, layer: 10,
    }),
    ui(`card-${n}-time`, {
      sprite: { kind: "text", bind: `${levelId}:time`, text: "", font: "15px monospace", color: "#9aa0c0", align: "right" },
      size: { w: 240, h: 22 }, position: { x: CARD_X + CARD_W - 28, y: top + 50 }, layer: 10,
    }),
  ];
  for (const a of ACTIONS) {
    const play = a.key === "play";
    const x = play ? PAD_X : PAD_X + SLOT[a.key] * BTN_PITCH;
    const w = play ? PLAY_W : BTN_W;
    const gateKey = `${levelId}:${a.gate}`;
    const text = play ? `▶  PLAY  LEVEL ${n}` : LABEL[a.key];
    const font = play ? "16px monospace" : "15px monospace";
    out.push(
      ui(`card-${n}-${a.key}-frame`, {
        sprite: { kind: "shape", shape: "rect", color: a.fill, stroke: a.stroke, strokeWidth: 2 },
        size: { w, h: BTN_H }, position: { x, y: rowY }, layer: 3,
        behaviors: [visibleWhen(gateKey)],
      }),
      ui(`card-${n}-${a.key}-label`, {
        sprite: { kind: "text", text, font, color: a.ink, align: "center" },
        size: { w, h: 22 }, position: { x: x + w / 2, y: rowY + 13 }, layer: 10,
        behaviors: [visibleWhen(gateKey)],
      }),
      ui(`card-${n}-${a.key}-tap`, {
        sprite: { kind: "none" },
        size: { w, h: BTN_H }, position: { x, y: rowY }, layer: 999,
        behaviors: [visibleWhen(gateKey), tapEmit(`${a.key}-${levelId}`, gateKey)],
      }),
    );
  }
  return out;
}

/** The whole menu scene as a pure function of the ordered level list. */
export function buildMenuScene(levels) {
  const cardsEnd = CARD_TOP + levels.length * CARD_PITCH;
  const sceneH = cardsEnd + 52; // room for the back row (480 at two levels)
  const entities = [
    ui("menu-title", {
      sprite: { kind: "text", text: "LEVEL SELECT", font: "36px monospace", color: "#ff9a3c", align: "center" },
      size: { w: 600, h: 44 }, position: { x: SCENE_W / 2, y: 18 }, layer: 10,
    }),
    ui("menu-hint", {
      sprite: { kind: "text", text: "▶ Play any unlocked beacon — ↻ replay a cleared one, or race its ghost / beat your time", font: "13px monospace", color: "#9aa0c0", align: "center" },
      size: { w: 760, h: 20 }, position: { x: SCENE_W / 2, y: 70 }, layer: 10,
    }),
    ...levels.flatMap((levelId, i) => card(i + 1, levelId)),
    ui("back-label", {
      sprite: { kind: "text", text: "↩ BACK  (Esc)", font: "16px monospace", color: "#cfd2e6", align: "center" },
      size: { w: 240, h: 24 }, position: { x: SCENE_W / 2, y: cardsEnd + 4 }, layer: 10,
    }),
    ui("back-tap", {
      sprite: { kind: "none" },
      size: { w: 200, h: 44 }, position: { x: SCENE_W / 2 - 100, y: cardsEnd - 4 }, layer: 999,
      behaviors: [{ type: "tap-emit", part: "tap-emit@1.2.0", params: { emitOnTap: "menu-back" } }],
    }),
  ];
  // Five flow edges per level: the `<action>-<id>` events the gated taps emit ARE the scene's
  // validator-checked `@level:<id>` keys (a no-op jump under `levels: []`; the host adds the mode).
  const on = {};
  for (const levelId of levels) for (const a of ACTIONS) on[`${a.key}-${levelId}`] = `@level:${levelId}`;
  return {
    id: "menu",
    size: { width: SCENE_W, height: sceneH },
    background: { color: "#0b0820", layers: [{ src: "assets/duskwisp/sky.png", scrollX: 0, parallaxX: 0 }] },
    entities,
    systems: [
      { type: "persistence", part: "persistence@1.0.0", params: {} },
      {
        type: "level-select",
        part: "level-select@1.1.0",
        params: {
          levels,
          wonKey: "runWon",
          bestKey: "runBest",
          clearedText: "✓ CLEARED",
          reachedText: "● UNLOCKED",
          lockedText: "🔒 LOCKED",
          scoreTemplate: "◆ {v}",
          timeTemplate: "⧗ {v}s",
        },
      },
    ],
    flow: { on, persist: [] },
  };
}

// Entry point (skipped when imported by the drift test).
if (process.argv[1] && process.argv[1].endsWith("gen-menu.mjs")) {
  const manifest = JSON.parse(readFileSync(join(here, "..", "game.json"), "utf8"));
  const scene = buildMenuScene(manifest.levels ?? []);
  // Canonical write with the overwrite guard: refuses if menu.json was edited since it was last
  // generated (a hand tweak, a platform remix) instead of silently destroying the edit. See lib/scene-io.
  writeSceneGuarded(join(here, "..", "src", "scenes", "menu.json"), scene, { by: "scripts/gen-menu.mjs", force: process.argv.includes("--force") });
  console.log(`wrote src/scenes/menu.json — ${scene.entities.length} entities, ${Object.keys(scene.flow.on).length} flow edges, ${(manifest.levels ?? []).length} levels`);
}
