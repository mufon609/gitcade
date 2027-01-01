// Where the player element loads a game from. Separate from the detail route so a page that only
// embeds a game needs nothing else.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { artifactIndexUrl } from "@/lib/artifact";
import { listGameBranches } from "@/lib/branches";
import { rigidSizeOf } from "@/lib/media";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { slug: string } }) {
  const game = await prisma.game.findUnique({ where: { slug: params.slug }, select: { slug: true, repoUrl: true, branch: true, media: true } });
  if (!game) return NextResponse.json({ ok: false, error: "There is no game here." }, { status: 404 });
  const wanted = new URL(req.url).searchParams.get("branch") || game.branch;
  const branch = (await listGameBranches(game)).find((b) => b.name === wanted);
  if (!branch?.playable) {
    const error = branch?.state === "BUILDING" ? "This version is still being built." : "This version cannot be played.";
    return NextResponse.json({ ok: false, error }, { status: 409 });
  }
  return NextResponse.json({ ok: true, url: artifactIndexUrl(game.slug, wanted), branch: wanted, size: rigidSizeOf(game) });
}
