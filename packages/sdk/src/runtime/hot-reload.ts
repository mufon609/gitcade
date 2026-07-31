/**
 * HOT RELOAD BY DETERMINISTIC RE-SIMULATION.
 *
 * The usual hot reload patches a running world in place: swap the changed asset, poke the live
 * objects, hope the result is a state the game could actually have reached. It is unsound by
 * construction — the live state is whatever arbitrary code left behind, so "the same session with
 * the new data" is not something the engine can honestly produce.
 *
 * This engine can, because a run is a pure function of `(seed, entry state, per-tick input)`. So
 * reloading does not patch anything:
 *
 *   1. the session has been RECORDING its input all along (`createGame({ seed, record: true })`);
 *   2. on a change, a completely fresh `Game` is built from the NEW data at the same seed;
 *   3. the recorded input is replayed into it at full speed, with no rendering;
 *   4. it lands on the same frame number, and play continues.
 *
 * What you get is not the old session patched — it is the session you would have had if the new
 * data had been there from the start. Fifty seconds into a level, you edit a jump height, and you
 * are fifty seconds in again with the new jump height, having taken the same inputs. Nothing is
 * carried over except your keystrokes.
 *
 * The property that makes step 3 work is the same one the conformance suite already proves, and it
 * composes: a rebuilt game is ALSO recording, and driving it through a replay re-records the
 * identical stream — verified, not assumed — so a reloaded session can be reloaded again, and
 * again, without drift.
 *
 * The entry state is deliberately NOT restored from the recording (see
 * {@link ReplayOptions.restoreEntry}): the whole point is to boot the NEW data's starting state.
 * Only the input stream carries across.
 */
import type { Game } from "./game.js";
import { createReplay } from "./replay.js";
import { snapshotWorld } from "./determinism.js";

/** What a re-simulation did, and whether the edit changed anything observable. */
export interface ResimulateReport {
  /** Ticks replayed into the new game. */
  frames: number;
  /** Ticks the recording held — equal to {@link frames} unless a cap stopped it early. */
  recorded: number;
  /** Scene the rebuilt run landed in; a data edit can legitimately change this. */
  sceneId: string;
  /** False when {@link ResimulateOptions.maxFrames} cut the replay short. */
  complete: boolean;
  /**
   * True when the rebuilt run's final snapshot matches the previous one byte-for-byte — i.e. the
   * edit changed nothing the simulation can see (a comment, a colour, a render-only field). Useful
   * feedback: an edit you expected to matter that reports `identical` did not take.
   */
  identical: boolean;
}

export interface ResimulateOptions {
  /**
   * Safety cap on replayed ticks. A dev session that has been running for an hour holds ~216,000
   * ticks; replaying those is fast but not free, and a cap keeps a reload from appearing to hang.
   * Reaching it is reported (`complete: false`) rather than thrown — a shortened catch-up is still
   * far more useful than starting over.
   */
  maxFrames?: number;
}

/**
 * Re-simulate `next` — a FRESH game built from the new data, at the same seed, with recording on —
 * through the input `previous` recorded, so it lands on the same frame.
 *
 * `next` must not have been started or stepped: it is driven from tick 0 here. `previous` must have
 * been built with `{ seed, record: true }`.
 */
export function resimulate(previous: Game, next: Game, opts: ResimulateOptions = {}): ResimulateReport {
  const recording = previous.getRecording();
  const before = snapshotWorld(previous.world);
  const cap = opts.maxFrames ?? Infinity;

  // `restoreEntry: false` is the whole difference between a replay and a reload. A replay
  // reproduces a PAST run, so it restores the state that run started from; a reload wants the new
  // data's OWN starting state, with only the keystrokes carried over.
  const replay = createReplay(next, recording, { restoreEntry: false });
  while (!replay.done && replay.frame < cap) replay.step();

  return {
    frames: replay.frame,
    recorded: recording.frameCount,
    sceneId: next.scene.id,
    complete: replay.done,
    identical: snapshotWorld(next.world) === before,
  };
}

export interface HotReloadOptions {
  /**
   * Build a fresh, fully-wired game from the CURRENT sources. Called once per reload, and it must
   * use the SAME seed every time and `record: true` — the seed is what makes the replay reproduce
   * the session rather than a different one.
   *
   * Do the host wiring here too (screen effects, audio chrome, input bindings): a reload replaces
   * the `Game` and its `World` outright, so anything bound to the old one is bound to a corpse.
   */
  build: () => Game;
  /** Tear down the host wiring of the outgoing game (DOM listeners a new `build()` will re-add). */
  dispose?: (game: Game) => void;
  /** Called after each reload with what happened — wire it to a dev overlay or a console line. */
  onReload?: (report: ResimulateReport) => void;
  /** Passed through to {@link resimulate}. */
  maxFrames?: number;
}

/** A live hot-reload session. */
export interface HotReloadHandle {
  /** The game running RIGHT NOW — a different object after every reload, so never cache it. */
  current(): Game;
  /** Rebuild from current sources and fast-forward to the same frame. */
  reload(): ResimulateReport;
  /** Stop the running game and dispose its host wiring. */
  stop(): void;
}

/**
 * Start a hot-reloadable session: build the game, start it, and return a handle whose `reload()`
 * swaps in the new data without losing your place. Call `reload()` from whatever tells you the
 * files changed (`import.meta.hot.accept(…)` under Vite, a watcher, a dev button).
 *
 * The rebuilt game is replayed BEFORE it is started, so no input listeners are attached while the
 * recorded stream is being injected and nothing the player does mid-reload can leak into the
 * catch-up. (A key held down across the reload re-asserts itself on its next real event.)
 */
export function attachHotReload(opts: HotReloadOptions): HotReloadHandle {
  let game = opts.build();
  game.start();

  return {
    current: () => game,
    reload(): ResimulateReport {
      const previous = game;
      previous.stop(); // detaches input + lifecycle listeners before anything is replaced
      const next = opts.build();
      const report = resimulate(previous, next, { maxFrames: opts.maxFrames });
      opts.dispose?.(previous);
      game = next;
      game.start();
      opts.onReload?.(report);
      return report;
    },
    stop(): void {
      game.stop();
      opts.dispose?.(game);
    },
  };
}
