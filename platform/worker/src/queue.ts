// The build queue is a Postgres table (Locked Decision: no external queue
// service). This module owns enqueue (with per-(game,branch) dedup), atomic
// claiming (FOR UPDATE SKIP LOCKED) so N workers can process concurrently
// without double-claiming, and stale-claim recovery so a worker crash can never
// wedge a (game,branch) forever. The web app enqueues through `enqueueBuild`
// too — it never builds, only enqueues + reads Build rows.
import os from "node:os";
import { prisma } from "./db.js";
import { env } from "./env.js";

const WORKER_ID = `${os.hostname()}:${process.pid}`;

/**
 * A RUNNING job older than this many BUILD_TIMEOUT_MS is a stale claim from a dead worker. The
 * two docker stages are each hard-killed at BUILD_TIMEOUT_MS, so a LIVE build cannot legitimately
 * exceed ~2× plus export/upload time — 3× is comfortably past any run still in flight.
 */
const STALE_TIMEOUT_MULTIPLIER = 3;
/** Claims (= attempts) after which a repeatedly-dying job is abandoned as FAILED instead of requeued. */
const MAX_ATTEMPTS = 3;

/** Canonical game slug from a repo URL: basename minus ".git". */
export function slugFromRepoUrl(repoUrl: string): string {
  const cleaned = repoUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  const base = cleaned.split("/").pop() || cleaned;
  return base.toLowerCase();
}

export interface EnqueueInput {
  repoUrl: string;
  branch?: string;
  commit?: string | null;
  gameSlug?: string;
}

/** Enqueue a build. Per-(game,branch) DEDUP: if an active (PENDING/RUNNING) job
 *  already exists for the same game+branch, return it instead of stacking a
 *  redundant build — so rapid pushes coalesce. */
export async function enqueueBuild(input: EnqueueInput): Promise<{ id: string; deduped: boolean }> {
  const branch = input.branch || "main";
  const gameSlug = input.gameSlug || slugFromRepoUrl(input.repoUrl);

  const existing = await prisma.buildJob.findFirst({
    where: { gameSlug, branch, status: { in: ["PENDING", "RUNNING"] } },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return { id: existing.id, deduped: true };

  const job = await prisma.buildJob.create({
    data: { gameSlug, repoUrl: input.repoUrl, branch, commit: input.commit ?? null },
  });
  return { id: job.id, deduped: false };
}

/** Atomically claim up to `limit` PENDING jobs for this worker. Uses row locks
 *  with SKIP LOCKED so concurrent workers never grab the same job. */
export async function claimJobs(limit: number): Promise<string[]> {
  if (limit <= 0) return [];
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "BuildJob"
      WHERE status = 'PENDING'
      ORDER BY "createdAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await tx.buildJob.updateMany({
        where: { id: { in: ids } },
        data: { status: "RUNNING", claimedBy: WORKER_ID, startedAt: new Date(), attempts: { increment: 1 } },
      });
    }
    return ids;
  });
}

export async function getJob(id: string) {
  return prisma.buildJob.findUnique({ where: { id } });
}

/**
 * Recover jobs stranded RUNNING by a dead worker (crash/OOM/reboot between claim and finalize).
 * Without this the zombie job blocks the per-(game,branch) dedup FOREVER — every future push for
 * that game coalesces onto it and the game reports BUILDING indefinitely, with no code path that
 * ever clears it. A stale claim (RUNNING since before the 3× build-timeout horizon):
 *  - with attempts left → back to PENDING (claim released), so the next poll rebuilds it — the
 *    Build row is reset by processJob's upsert on the re-run;
 *  - at the attempt cap → DONE, and its Build row is finalized FAILED at a `stale` stage, so the
 *    outcome is readable and the dedup frees (a fresh push enqueues a new job).
 * Set-based + conditional on the same WHERE, so concurrent workers reaping at once are safe: each
 * row transitions exactly once (updateMany is atomic per statement). Returns how many were touched.
 */
export async function recoverStaleJobs(): Promise<{ requeued: number; abandoned: number }> {
  const staleBefore = new Date(Date.now() - env.buildTimeoutMs * STALE_TIMEOUT_MULTIPLIER);
  const staleWhere = { status: "RUNNING" as const, startedAt: { lt: staleBefore } };

  // Abandon first (attempts already at the cap), so a job never bounces PENDING→abandoned in one pass.
  const abandoned = await prisma.buildJob.findMany({
    where: { ...staleWhere, attempts: { gte: MAX_ATTEMPTS } },
    select: { id: true },
  });
  if (abandoned.length) {
    const ids = abandoned.map((j) => j.id);
    await prisma.buildJob.updateMany({
      where: { id: { in: ids }, ...staleWhere },
      data: { status: "DONE", claimedBy: null },
    });
    // Finalize the (claim-created) Build rows readably; logs keep whatever the dead run wrote.
    await prisma.build.updateMany({
      where: { jobId: { in: ids } },
      data: { status: "FAILED", stage: "stale", finishedAt: new Date() },
    });
  }

  const requeued = await prisma.buildJob.updateMany({
    where: { ...staleWhere, attempts: { lt: MAX_ATTEMPTS } },
    data: { status: "PENDING", claimedBy: null },
  });

  return { requeued: requeued.count, abandoned: abandoned.length };
}
