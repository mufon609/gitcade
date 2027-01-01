import { NextResponse } from "next/server";
import type { Family, FamilyMember } from "../../../../../../../../contracts/api";
import { getUserGitHubToken } from "@/lib/auth";
import { getLineage, type LineageNode } from "@/lib/lineage";
import { toConfigChange } from "@/lib/compare";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";

const member = ({ slug, name, status, diffVsParent: diff }: LineageNode): FamilyMember => ({
  slug,
  name,
  state: status as FamilyMember["state"],
  changes: diff && !diff.error ? { files: diff.changedFiles, values: (diff.configChanges ?? []).map(toConfigChange) } : null,
});

export async function GET(_req: Request, { params }: { params: { slug: string } }) {
  const viewer = await viewerId();
  const lineage = await getLineage(params.slug, (viewer && (await getUserGitHubToken(viewer))) || undefined);
  if (!lineage) return NextResponse.json({ ok: false, error: "There is no game here." }, { status: 404 });
  const family: Family = {
    ancestors: lineage.ancestors.map(member),
    current: member(lineage.current),
    remixes: lineage.forks.map(member),
  };
  return NextResponse.json({ ok: true, family });
}
