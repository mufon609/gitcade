import type { SystemFn, World } from "@gitcade/sdk";
import { str, powInt } from "@gitcade/sdk";
import { UPGRADE_DENIED, UPGRADE_PURCHASED } from "../channels.js";

interface Upgrade {
  /** Stable id used in the purchase request and the levels record. */
  id: string;
  /** Cost of the NEXT level (balance → `$cfg`). */
  cost: number;
  /** `world.state` key the upgrade modifies (e.g. `"towerDamage"`). */
  effectKey?: string;
  /** Amount added to `effectKey` per level (balance → `$cfg`). */
  effectAmount?: number;
  /** Max purchasable levels, 0 = unlimited (balance → `$cfg`). */
  maxLevel?: number;
  /** Cost multiplier applied per already-owned level (balance → `$cfg`; default 1). */
  costGrowth?: number;
  /** Optional prerequisite upgrade id that must have ≥1 level. */
  requires?: string;
}

/**
 * A purchasable upgrade tree driven by a request flag. UI/game code requests a
 * buy by setting `world.state[requestKey]` to an upgrade id; each tick this
 * system fulfils a pending request if the player can afford it
 * (`world.state[currencyKey]`), is below the upgrade's `maxLevel`, and meets its
 * prerequisite — deducting the (growth-scaled) cost, bumping the level in
 * `world.state[levelsKey]`, applying the effect to `effectKey`, emitting
 * `"upgrade-purchased"`, and clearing the request. Rejected requests emit
 * `"upgrade-denied"`. Idle multipliers, tower upgrades, skill trees.
 *
 * Costs and effects are all `$cfg`-driven, so an upgrade tree is a pure data
 * description — exactly the shape a rebalance or a remix edits as a one-line `$cfg` diff.
 *
 * Params:
 *  - `upgrades`: array of upgrade descriptors (see {@link Upgrade})
 *  - `currencyKey`: balance key to spend from (default `"currency"`)
 *  - `levelsKey`: `world.state` record of `upgradeId → owned levels` (default `"upgrades"`)
 *  - `requestKey`: `world.state` key holding a pending buy request (default `"upgradeRequest"`)
 */
export const upgradeTree: SystemFn = (world, params) => {
  const upgrades = (Array.isArray(params.upgrades) ? params.upgrades : []) as Upgrade[];
  const currencyKey = str(params, "currencyKey", "currency");
  const levelsKey = str(params, "levelsKey", "upgrades");
  const requestKey = str(params, "requestKey", "upgradeRequest");

  const levels = (world.state[levelsKey] ??= {}) as Record<string, number>;
  const requested = world.state[requestKey];
  if (typeof requested !== "string" || requested === "") return;

  // Consume the request regardless of outcome (UI sets it once per click).
  world.state[requestKey] = "";

  const up = upgrades.find((u) => u && u.id === requested);
  if (!up) {
    UPGRADE_DENIED.emit(world, { id: requested, reason: "unknown" });
    return;
  }

  const owned = levels[up.id] ?? 0;
  if (up.maxLevel && up.maxLevel > 0 && owned >= up.maxLevel) {
    UPGRADE_DENIED.emit(world, { id: up.id, reason: "max-level" });
    return;
  }
  if (up.requires && (levels[up.requires] ?? 0) < 1) {
    UPGRADE_DENIED.emit(world, { id: up.id, reason: "requires", requires: up.requires });
    return;
  }

  const cost = costFor(up, owned);
  // The SDK spend assist owns the read-check-deduct (same arithmetic the old inline copy did).
  if (!world.spend(currencyKey, cost)) {
    UPGRADE_DENIED.emit(world, { id: up.id, reason: "insufficient-funds", cost });
    return;
  }

  // Apply.
  levels[up.id] = owned + 1;
  if (up.effectKey && typeof up.effectAmount === "number") {
    world.state[up.effectKey] = ((world.state[up.effectKey] as number) ?? 0) + up.effectAmount;
  }
  world.audio.play("collect");
  emitPurchase(world, up, levels[up.id], cost);
};

/**
 * The upgrade cost curve — `round(cost · growth^owned)` — as a PUBLIC export, so a host UI
 * (a DOM shop/upgrade bar showing the next price) computes the SAME number the system charges
 * instead of mirroring the formula by hand (two games carried character-for-character copies; a
 * curve change would have desynced their displayed prices silently). A non-positive `growth`
 * means a flat curve (1), exactly as the system treats it. `owned` is a level COUNT (integer),
 * so the exact integer-power path keeps the cost — which gates a purchase that mutates
 * world.state — cross-engine-deterministic (no engine-variable pow).
 */
export function upgradeNextCost(cost: number, growth: number, owned: number): number {
  return Math.round(cost * powInt(growth > 0 ? growth : 1, owned));
}

function costFor(up: Upgrade, owned: number): number {
  return upgradeNextCost(up.cost ?? 0, typeof up.costGrowth === "number" ? up.costGrowth : 1, owned);
}

function emitPurchase(world: World, up: Upgrade, level: number, cost: number): void {
  UPGRADE_PURCHASED.emit(world, { id: up.id, level, cost, effectKey: up.effectKey });
}
