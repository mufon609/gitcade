// ensureCatalogIngested — the mirror self-heal must track the CURRENT catalog, not merely
// non-emptiness. The vulnerability this pins: a mirror ingested once and never again silently
// dropped every part the catalog gained since (18 real ids went unmirrored), and anything
// resolving "is this a catalog id?" against the mirror got the wrong answer for all of them.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  count: vi.fn(),
  upsert: vi.fn(async () => ({})),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { part: { count: h.count, upsert: h.upsert } } }));

import { ensureCatalogIngested, readCatalog } from "@/lib/catalog-ingest";

const catalog = readCatalog(); // the real CATALOG.json — the source of truth the mirror tracks

beforeEach(() => {
  h.count.mockReset();
  h.upsert.mockReset();
  h.upsert.mockResolvedValue({});
});

describe("ensureCatalogIngested", () => {
  it("no-ops when the mirror carries every part at the catalog's version", async () => {
    h.count.mockResolvedValue(catalog.parts.length);
    const n = await ensureCatalogIngested();
    expect(n).toBe(catalog.parts.length);
    expect(h.upsert).not.toHaveBeenCalled();
    // The staleness probe is count-at-version — rows from an older library don't count.
    expect(h.count).toHaveBeenCalledWith({
      where: { source: "catalog", libraryVersion: catalog.version },
    });
  });

  it("re-ingests a SHORT mirror (the grown-catalog case, not just the empty one)", async () => {
    h.count.mockResolvedValue(catalog.parts.length - 18); // the real gap this fixes
    const n = await ensureCatalogIngested();
    expect(n).toBe(catalog.parts.length);
    expect(h.upsert).toHaveBeenCalledTimes(catalog.parts.length);
  });

  it("re-ingests after a library version bump (old-version rows count as zero)", async () => {
    // Same row COUNT as the catalog, but none at the current version — the count-at-version
    // where clause is what makes this case visible.
    h.count.mockResolvedValue(0);
    await ensureCatalogIngested();
    expect(h.upsert).toHaveBeenCalledTimes(catalog.parts.length);
  });
});
