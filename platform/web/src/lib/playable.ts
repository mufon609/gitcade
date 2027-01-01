// A version stays playable once it has built. The worker replaces it only when a newer build succeeds, so a
// failed or running update takes nothing away from players.
import { prisma } from "./prisma";

export async function hasPlayableBuild(gameSlug: string, branch: string): Promise<boolean> {
  return (await prisma.build.count({ where: { gameSlug, branch, status: "SUCCESS" } })) > 0;
}

/** The status to store when a build has just been queued. */
export async function statusWhileBuilding(gameSlug: string, branch: string): Promise<"LIVE" | "BUILDING"> {
  return (await hasPlayableBuild(gameSlug, branch)) ? "LIVE" : "BUILDING";
}
