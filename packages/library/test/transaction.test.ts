import { describe, it, expect } from "vitest";
import { transaction } from "../src/systems/index.js";
import { makeWorld } from "./helpers.js";



// ---------------------------------------------------------------------------
// transaction system (afford → deduct → emit)
// ---------------------------------------------------------------------------
describe("transaction system", () => {
  it("deducts and emits purchased on an affordable request; denies otherwise", () => {
    const world = makeWorld();
    world.state.gold = 50;
    const events: Array<{ type: string; data: any }> = [];
    world.events.on("purchased", (d) => events.push({ type: "purchased", data: d }));
    world.events.on("purchase-denied", (d) => events.push({ type: "purchase-denied", data: d }));
    const params = { currencyKey: "gold", requestKey: "purchaseRequest", onOk: "purchased", onDenied: "purchase-denied" };

    world.state.purchaseRequest = { id: "thing", cost: 30 };
    transaction(world, params, 1 / 60);
    expect(world.state.gold).toBe(20);
    expect(world.state.purchaseRequest).toBe(""); // consumed
    expect(events.at(-1)).toEqual({ type: "purchased", data: { id: "thing", cost: 30 } });

    world.state.purchaseRequest = { id: "big", cost: 999 };
    transaction(world, params, 1 / 60);
    expect(world.state.gold).toBe(20); // unchanged
    expect(events.at(-1)).toEqual({ type: "purchase-denied", data: { id: "big", cost: 999, reason: "insufficient-funds" } });
  });

  it("resolves a bare-id request against a costs map", () => {
    const world = makeWorld();
    world.state.coins = 100;
    let ok = false;
    world.events.on("bought", () => (ok = true));
    world.state.buy = "sword";
    transaction(world, { currencyKey: "coins", requestKey: "buy", onOk: "bought", onDenied: "no", costs: { sword: 40 } }, 1 / 60);
    expect(world.state.coins).toBe(60);
    expect(ok).toBe(true);
  });
});
