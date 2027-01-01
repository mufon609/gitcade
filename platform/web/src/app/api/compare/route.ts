import { NextRequest, NextResponse } from "next/server";
import { getUserGitHubToken } from "@/lib/auth";
import { compare } from "@/lib/compare";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = new URL(req.url).searchParams;
  const [a, b] = [q.get("a"), q.get("b")];
  if (!a) return NextResponse.json({ ok: false, error: "Choose a game to compare." }, { status: 400 });
  const viewer = await viewerId();
  const result = await compare(
    { slug: a, branch: q.get("aBranch") ?? undefined },
    b ? { slug: b, branch: q.get("bBranch") ?? undefined } : undefined,
    (viewer && (await getUserGitHubToken(viewer))) || undefined,
  );
  if (!result) return NextResponse.json({ ok: false, error: "There is nothing to compare this with." }, { status: 404 });
  return NextResponse.json({ ok: true, ...result });
}
