import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listGames } from "@/lib/game-view";

export const dynamic = "force-dynamic";

const Query = z.object({
  sort: z.enum(["new", "played", "remixed"]).default("new"),
  kind: z.enum(["all", "originals", "remixes"]).default("all"),
  q: z.string().trim().max(80).optional(),
  tag: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(24),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function GET(req: NextRequest) {
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0];
    return NextResponse.json({ ok: false, error: `${path.join(".")}: ${message}` }, { status: 400 });
  }
  const { q: search, ...rest } = parsed.data;
  return NextResponse.json({ ok: true, ...(await listGames({ ...rest, search: search || undefined })) });
}
