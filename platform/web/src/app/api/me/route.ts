import { NextResponse } from "next/server";
import type { Me } from "../../../../../../contracts/api";
import { prisma } from "@/lib/prisma";
import { gamesOwnedBy } from "@/lib/game-view";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET() {
  const id = await viewerId();
  const user = id ? await prisma.user.findUnique({ where: { id }, select: { name: true, githubLogin: true, image: true } }) : null;
  const me: Me = {
    user:
      id && user
        ? { name: user.name ?? user.githubLogin ?? "", login: user.githubLogin ?? "", avatarUrl: user.image, games: await gamesOwnedBy(id) }
        : null,
  };
  return NextResponse.json({ ok: true, ...me });
}
