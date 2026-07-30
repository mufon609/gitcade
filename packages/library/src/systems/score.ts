import type { SystemFn, World } from "@gitcade/sdk";
import { str } from "@gitcade/sdk";

/**
 * Track the score. Other parts increment `world.state[scoreKey]` (e.g. `collect-on-touch`,
 * `health-and-death` tallies); this system keeps `world.state[highKey]` at the running maximum.
 *
 * **Cross-run persistence is OFF by default — use the `persistence` system for it.** Declare the
 * high-score key in `manifest.persist` (`{ keys: ["best"], slot: "<game>" }`) and add a
 * `persistence` instance; that is the canonical path, and it is the one every seed game uses.
 * `persistence` claims its keys synchronously on boot (`world.claimPersistKeys`), so a restore
 * cannot race a seed-once system — this part's own restore never had that gating.
 *
 * The `persist: true` escape hatch remains for a game that wants a single-key high score with no
 * manifest wiring, but it carries a real cost, which is why it is not the default:
 *
 * > **`persist: true` makes the run IO-dependent.** `world.state` is serialized whole by
 * > `snapshotWorld`, and the stored value is written into `world.state[highKey]` whenever the
 * > async read resolves — a tick boundary decided by IO, not by the simulation. A run is supposed
 * > to be a pure function of `(seed, per-frame input, entry state)`, so this adds a fourth input:
 * > the same seed and inputs can produce a different snapshot, breaking byte-replay, ghost races,
 * > and verified speedruns. The determinism conformance harness cannot see it (its `stepFrames`
 * > loop is synchronous and never drains the promise), so nothing will warn you.
 * > Never combine `persist: true` with a recorded scene.
 *
 * Writes go through `world.storage` — never raw localStorage, so a fork or a branch switch can't
 * corrupt another build's saves (Locked Decision).
 *
 * Params:
 *  - `scoreKey`: live score key on `world.state` (default `"score"`)
 *  - `highKey`: high-score key on `world.state` (default `"highScore"`)
 *  - `storageKey`: persistence key under the game's storage namespace (default `"highScore"`)
 *  - `persist`: round-trip the high score through storage (default **false**; see the warning)
 */
export const score: SystemFn = (world, params) => {
  const scoreKey = str(params, "scoreKey", "score");
  const highKey = str(params, "highKey", "highScore");
  const storageKey = str(params, "storageKey", "highScore");
  const persist = params.persist === true;

  // One-time async load of the persisted high score. The flag is set even when persistence is
  // off: it is part of the serialized `world.state`, so making it conditional would change the
  // determinism fingerprint of every game using this part — a snapshot change, not a fix.
  if (!world.state.__scoreLoaded) {
    world.state.__scoreLoaded = true;
    if (persist) {
      void world.storage.get<number>(storageKey).then((stored) => {
        if (typeof stored === "number") {
          const cur = (world.state[highKey] as number) ?? 0;
          if (stored > cur) world.state[highKey] = stored;
        }
      });
    }
  }

  const current = (world.state[scoreKey] as number) ?? 0;
  const high = (world.state[highKey] as number) ?? 0;
  if (current > high) {
    world.state[highKey] = current;
    if (persist) saveHigh(world, storageKey, current);
  }
};

function saveHigh(world: World, storageKey: string, value: number): void {
  if ((world.state.__scoreSaved as number) === value) return;
  world.state.__scoreSaved = value;
  void world.storage.set(storageKey, value);
}
