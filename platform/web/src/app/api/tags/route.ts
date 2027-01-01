import { NextResponse } from "next/server";
import { listTags } from "@/lib/game-view";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ ok: true, tags: await listTags() });
}
