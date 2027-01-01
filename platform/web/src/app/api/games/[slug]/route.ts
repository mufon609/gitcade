import { NextResponse } from "next/server";
import { gameDetail } from "@/lib/game-view";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { slug: string } }) {
  const game = await gameDetail(params.slug, await viewerId());
  if (!game) return NextResponse.json({ ok: false, error: "There is no game here." }, { status: 404 });
  return NextResponse.json({ ok: true, game });
}
