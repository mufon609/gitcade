import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  precheckPartUpload,
  buildPartJson,
  type PartUploadInput,
  type SandboxResult,
} from "@/lib/partupload";

// vi.mock factories are hoisted above imports, so the prisma fake's state must live in
// vi.hoisted to be initialized in time. The Part store is keyed the way the real unique
// constraint is — partId|version|source — so `create` can reject a duplicate with a genuine
// P2002, which is what makes the ownership rule atomic rather than check-then-write.
type PartRow = Record<string, unknown> & {
  partId: string;
  version: string;
  source: string;
  ownerId?: string | null;
};
const h = vi.hoisted(() => {
  const parts = new Map<string, PartRow>();
  return { parts, key: (p: string, v: string, s: string) => `${p}|${v}|${s}` };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    part: {
      findUnique: vi.fn(
        async ({ where }: { where: { partId_version_source: { partId: string; version: string; source: string } } }) => {
          const k = where.partId_version_source;
          return h.parts.get(h.key(k.partId, k.version, k.source)) ?? null;
        },
      ),
      findFirst: vi.fn(
        async ({ where }: { where: { partId: string; source?: string } }) =>
          [...h.parts.values()].find((p) => p.partId === where.partId && (!where.source || p.source === where.source)) ??
          null,
      ),
      updateMany: vi.fn(async ({ where, data }: { where: PartRow; data: Record<string, unknown> }) => {
        const row = h.parts.get(h.key(where.partId, where.version, where.source));
        if (!row || row.ownerId !== where.ownerId) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      create: vi.fn(async ({ data }: { data: PartRow }) => {
        const k = h.key(data.partId, data.version, data.source);
        if (h.parts.has(k)) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        h.parts.set(k, { ...data });
        return data;
      }),
    },
  },
}));

const base: PartUploadInput = {
  id: "drift-x",
  kind: "behavior",
  category: "movement",
  tags: ["custom"],
  description: "drifts",
  license: "MIT",
  source: "export const x = () => {};",
  test: "import { it } from 'vitest';",
  ownerId: "u1",
};

const okSandbox = () => vi.fn().mockResolvedValue({ ok: true, stage: "test", log: "ok" });

const seed = (partId: string, source: string, ownerId: string | null) =>
  h.parts.set(h.key(partId, "1.0.0", source), {
    partId,
    version: "1.0.0",
    source,
    ownerId,
    sourceCode: "ORIGINAL",
  });

beforeEach(() => h.parts.clear());

describe("partupload — precheck", () => {
  it("accepts a well-formed submission", () => {
    expect(precheckPartUpload(base)).toEqual([]);
  });

  it("requires a kebab-case id", () => {
    expect(precheckPartUpload({ ...base, id: "Drift X" }).length).toBeGreaterThan(0);
  });

  it("requires a license selection (mandatory)", () => {
    expect(precheckPartUpload({ ...base, license: "" as unknown as "MIT" }).some((e) => /license/i.test(e))).toBe(true);
  });

  it("requires a unit test (the gate)", () => {
    expect(precheckPartUpload({ ...base, test: "" }).some((e) => /unit test/i.test(e))).toBe(true);
  });
});

describe("partupload — part.json shape feeds the catalog schema", () => {
  it("builds a schema-shaped part object", () => {
    const p = buildPartJson(base);
    expect(p).toMatchObject({
      id: "drift-x",
      kind: "behavior",
      version: "1.0.0",
      license: "MIT",
      definition: { type: "drift-x", params: {} },
    });
    expect(Array.isArray(p.dependencies)).toBe(true);
  });
});

describe("partupload — sandbox gate (injected runner)", () => {
  it("rejects when the sandbox test stage fails, surfacing the verbatim log", async () => {
    // Use the injectable runner so this stays infra-free (no docker in unit tests).
    const { publishUserPart } = await import("@/lib/partupload");
    const runSandbox = vi.fn().mockResolvedValue({ ok: false, stage: "test", log: "FAIL: expected 5" });
    const result = await publishUserPart({ ...base, runSandbox });
    expect(runSandbox).toHaveBeenCalledOnce();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("test");
      expect(result.log).toContain("FAIL: expected 5");
    }
  });
});

/**
 * ID OWNERSHIP — a part id belongs to whoever published it first, and catalog ids belong to
 * the frozen library.
 *
 * The write keys on {partId, version, source} with version/source fixed, so partId ALONE
 * identifies the row. Without an owner in the write path, any signed-in user could overwrite
 * any other user's published part — `sourceCode` included — while the row kept crediting the
 * victim, and `remix` then vendored that code into a THIRD user's fork under their token.
 */
describe("partupload — id ownership", () => {
  it("refuses to overwrite a part another user owns — before spending a sandbox run", async () => {
    const { publishUserPart } = await import("@/lib/partupload");
    seed("drift-x", "user", "victim");
    const runSandbox = okSandbox();

    const result = await publishUserPart({ ...base, ownerId: "attacker", source: "PWNED", runSandbox });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.stage).toBe("conflict");
    expect(runSandbox).not.toHaveBeenCalled();
    const row = h.parts.get(h.key("drift-x", "1.0.0", "user"))!;
    expect(row.ownerId).toBe("victim");
    expect(row.sourceCode).toBe("ORIGINAL");
  });

  it("refuses to claim a frozen @gitcade/library catalog id", async () => {
    const { publishUserPart } = await import("@/lib/partupload");
    seed("move-grid-step", "catalog", null);
    const runSandbox = okSandbox();

    const result = await publishUserPart({ ...base, id: "move-grid-step", runSandbox });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.stage).toBe("conflict");
    expect(runSandbox).not.toHaveBeenCalled();
  });

  it("refuses a catalog id even when the DB MIRROR has no row for it", async () => {
    // The vulnerability this pins: the mirror lazily self-heals only when it is EMPTY, so a
    // catalog that grew after first ingest left its newest ids unmirrored — 18 of them at the
    // time — and a claim check against the mirror accepted them, rendering attacker code under
    // a trusted catalog name. The check must read CATALOG.json itself; nothing is seeded here,
    // so a mirror-based check would pass this claim.
    const { publishUserPart } = await import("@/lib/partupload");
    const runSandbox = okSandbox();

    const result = await publishUserPart({ ...base, id: "tap-emit", runSandbox });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.stage).toBe("conflict");
    expect(runSandbox).not.toHaveBeenCalled();
    expect(h.parts.has(h.key("tap-emit", "1.0.0", "user"))).toBe(false);
  });

  it("lets the owner republish their own part", async () => {
    const { publishUserPart } = await import("@/lib/partupload");
    seed("drift-x", "user", "u1");

    const result = await publishUserPart({ ...base, source: "UPDATED", runSandbox: okSandbox() });

    expect(result.ok).toBe(true);
    const row = h.parts.get(h.key("drift-x", "1.0.0", "user"))!;
    expect(row.sourceCode).toBe("UPDATED");
    expect(row.ownerId).toBe("u1");
  });

  it("creates the row when the id is unclaimed", async () => {
    const { publishUserPart } = await import("@/lib/partupload");
    const result = await publishUserPart({ ...base, runSandbox: okSandbox() });
    expect(result.ok).toBe(true);
    expect(h.parts.get(h.key("drift-x", "1.0.0", "user"))!.ownerId).toBe("u1");
  });

  it("loses the create race as a conflict, not an overwrite", async () => {
    // The real race window is the sandbox run: both uploads clear the pre-check while no row
    // exists, then the rival commits during that minutes-long gap. Simulating it there is what
    // exercises the ATOMIC path — the owner-scoped updateMany finds nothing to update and the
    // unique constraint rejects the create — rather than the pre-check, which by then is stale.
    const { publishUserPart } = await import("@/lib/partupload");
    const rivalCommitsDuringSandbox = vi.fn(async (): Promise<SandboxResult> => {
      seed("drift-x", "user", "first");
      return { ok: true, stage: "test", log: "ok" };
    });

    const second = await publishUserPart({
      ...base,
      ownerId: "second",
      source: "PWNED",
      runSandbox: rivalCommitsDuringSandbox,
    });

    expect(rivalCommitsDuringSandbox).toHaveBeenCalledOnce(); // pre-check passed; the race is real
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.stage).toBe("conflict");
    const row = h.parts.get(h.key("drift-x", "1.0.0", "user"))!;
    expect(row.ownerId).toBe("first");
    expect(row.sourceCode).toBe("ORIGINAL");
  });
});
