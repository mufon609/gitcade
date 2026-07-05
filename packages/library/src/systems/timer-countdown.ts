import type { SystemFn } from "@gitcade/sdk";
import { num, str } from "@gitcade/sdk";
import { GAME_OVER } from "../channels.js";

/**
 * A countdown clock. Seeds `world.state[timeKey]` to `duration` on the first tick,
 * subtracts real elapsed time each tick, clamps at zero, and on expiry emits an
 * event once and (optionally) ends the game with a win or a lose outcome — the
 * survive-the-clock or beat-the-clock primitive. Pauses while
 * `world.state[pauseKey]` is truthy.
 *
 * Params:
 *  - `duration`: starting time in seconds (balance → `$cfg`)
 *  - `timeKey`: `world.state` key holding the remaining time (default `"timeLeft"`)
 *  - `event`: event emitted at zero (default `"time-up"`)
 *  - `onExpire`: `"lose"` | `"win"` | `"none"` — game outcome at zero (default `"lose"`)
 *  - `pauseKey`: `world.state` key that pauses the timer while truthy (default `"paused"`)
 */
export const timerCountdown: SystemFn = (world, params, dt, scratch) => {
  const s = scratch!; // per-instance store: this timer's own expiry latch
  const timeKey = str(params, "timeKey", "timeLeft");
  const pauseKey = str(params, "pauseKey", "paused");

  if (typeof world.state[timeKey] !== "number") {
    world.state[timeKey] = num(params, "duration", 0);
  }
  // The expiry latch is PER INSTANCE (scratch): with the old shared `world.state.__timerExpired`
  // guard, the first of two timers in a scene to expire froze the other forever. The legacy
  // world.state flag is still WRITTEN on expiry (below) — it stays a readable "some timer expired"
  // signal and keeps the snapshot byte-identical for every single-timer scene — it just no longer
  // gates other instances.
  if (s.__expired || world.state[pauseKey]) return;

  let t = (world.state[timeKey] as number) - dt;
  if (t <= 0) {
    t = 0;
    s.__expired = true;
    world.state.__timerExpired = true;
    world.events.emit(str(params, "event", "time-up"), {});
    const onExpire = str(params, "onExpire", "lose");
    if (onExpire !== "none" && !world.state.gameOver) {
      world.state.gameOver = true;
      world.state.outcome = onExpire;
      world.state.winner = onExpire === "win" ? "player" : "time";
      world.audio.play(onExpire === "win" ? "win" : "lose");
      GAME_OVER.emit(world, { outcome: onExpire as "win" | "lose" });
    }
  }
  world.state[timeKey] = t;
};
