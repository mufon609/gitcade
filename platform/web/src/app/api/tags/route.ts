import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listTags } from "@/lib/game-view";

export const dynamic = "force-dynamic";

const Kind = z.enum(["all", "originals", "remixes"]).catch("all");

export async function GET(req: NextRequest) {
  return NextResponse.json({ ok: true, tags: await listTags(Kind.parse(new URL(req.url).searchParams.get("kind"))) });
}
