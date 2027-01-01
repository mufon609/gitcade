import { describe, it, expect } from "vitest";
import { formatCompact, cappedOfflineGain } from "../src/util.js";



describe("formatCompact", () => {
  it("compacts big numbers and keeps small ones plain", () => {
    expect(formatCompact(0)).toBe("0");
    expect(formatCompact(999)).toBe("999");
    expect(formatCompact(1234)).toBe("1.23K");
    expect(formatCompact(4_500_000)).toBe("4.5M");
    expect(formatCompact(7_890_000_000)).toBe("7.89B");
    expect(formatCompact(5_000_000)).toBe("5M"); // trailing zeros trimmed
    expect(formatCompact(-2500)).toBe("-2.5K");
  });

  it("decimals: 0 keeps integer zeros, and toFixed rounding rolls into the next tier", () => {
    expect(formatCompact(120000, 0)).toBe("120K"); // old regex stripped integer zeros → "12K"
    expect(formatCompact(100000, 0)).toBe("100K"); // old → "1K"
    expect(formatCompact(999995)).toBe("1M"); // toFixed rounds 999.995 → 1000.00 → next tier
  });
});


describe("cappedOfflineGain", () => {
  it("credits rate*elapsed, clamped to the cap, floored", () => {
    const now = 1_000_000;
    expect(cappedOfflineGain(2, now - 10_000, now, 3600)).toBe(20); // 10s * 2/s
    expect(cappedOfflineGain(2, now - 10_000_000, now, 3600)).toBe(7200); // capped at 3600s * 2/s
    expect(cappedOfflineGain(2, now, now, 3600)).toBe(0); // no gap
    expect(cappedOfflineGain(2, now + 5000, now, 3600)).toBe(0); // backwards gap
    expect(cappedOfflineGain(0, now - 10_000, now, 3600)).toBe(0); // zero rate
  });
});
