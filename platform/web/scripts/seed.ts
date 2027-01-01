// SEED SCRIPT — registers the seven seed repos from games/PUBLISHED.md through the
// REAL publish code path (the SAME `publishGame` service the API route calls). A
// script can't do browser OAuth, so we share the implementation rather than mock
// the flow. The games are owned by a designated
// seed/admin User from env.
//
// Usage:
//   tsx scripts/seed.ts            # enqueue all seven (returns once enqueued)
//   tsx scripts/seed.ts --wait     # also poll until each build is LIVE/FAILED
//
// Publishing needs push access to each repo, so this acts as your `gh` login, which must be able to
// push to the gitcade-games org.
//
// The build worker MUST be running for builds to progress (see setup/archive/DECISIONS.md).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { publishGame, refreshGameStatus } from "../src/lib/publish";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");

// Tags per seed slug — purely for the home-grid filter demo (manifest has no tags).
const SEED_TAGS: Record<string, string[]> = {
  snake: ["arcade", "grid"],
  helicopter: ["arcade", "endless"],
  breakout: ["arcade", "physics"],
  "tower-defense": ["strategy"],
  "idle-clicker": ["idle"],
  "survival-arena": ["action", "shooter"],
  // Staged (see PUBLISHED.md → "Pending publication"); inert until lumen is promoted to a seed game.
  lumen: ["arcade", "platformer"],
};

/** Pull the seed game repo URLs out of games/PUBLISHED.md (excludes the scaffold + any pending drafts). */
function readSeedRepoUrls(): string[] {
  // Parse ONLY the published sections: everything below a "## Pending publication" marker is a
  // staged-but-unpublished draft (a game pinning an as-yet-unpublished sdk/library) and must NOT be
  // enqueued until it's promoted up into the Seed games table.
  const md = readFileSync(path.join(repoRoot, "games", "PUBLISHED.md"), "utf8").split(/^##\s+Pending\b/m)[0];
  const urls = new Set<string>();
  const re = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+/g;
  for (const m of md.matchAll(re)) {
    const url = m[0].replace(/\.git$/, "");
    if (/\/game-scaffold$/.test(url)) continue; // template repo is not a game
    urls.add(url);
  }
  return [...urls];
}

async function ensureSeedUser() {
  const existing = await prisma.user.findFirst({ where: { isSeed: true } });
  if (existing) return existing;
  return prisma.user.create({
    data: {
      name: "GitCade Seed Admin",
      email: env.seedUserEmail,
      githubLogin: env.seedUserLogin,
      isSeed: true,
    },
  });
}

async function main() {
  const wait = process.argv.includes("--wait");
  const repoUrls = readSeedRepoUrls();
  if (repoUrls.length === 0) throw new Error("No seed repo URLs found in games/PUBLISHED.md");

  const owner = await ensureSeedUser();
  const token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  console.log(`Seed owner: ${owner.name} (${owner.id})`);
  console.log(`Publishing ${repoUrls.length} repos through the real publish service:\n`);

  const slugs: string[] = [];
  for (const repoUrl of repoUrls) {
    const result = await publishGame({ repoUrl, ownerUserId: owner.id, token });
    if (!result.ok) {
      console.log(`  ✕ ${repoUrl}\n      ${result.errors.join("\n      ")}`);
      process.exitCode = 1; // a failed publish must not read as a green seed run
      continue;
    }
    slugs.push(result.slug);
    // Decorate with demo tags (the publish service itself stays manifest-driven).
    const tags = SEED_TAGS[result.slug] ?? [];
    await prisma.game.update({ where: { slug: result.slug }, data: { tags } });
    console.log(
      `  ✓ ${result.slug} [${result.tier}] enqueued job ${result.jobId}` +
        (result.deduped ? " (deduped)" : "") +
        (result.reused ? " (re-published)" : ""),
    );
  }

  if (!wait) {
    console.log(`\nEnqueued ${slugs.length} games. Run the worker to build them, or pass --wait.`);
    return;
  }

  console.log(`\nWaiting for builds (worker must be running)…`);
  const deadlineMs = Date.now() + 20 * 60 * 1000; // 20 min cap for seven container builds
  const pending = new Set(slugs);
  while (pending.size > 0 && Date.now() < deadlineMs) {
    await new Promise((r) => setTimeout(r, 5000));
    for (const slug of [...pending]) {
      const game = await prisma.game.findUnique({ where: { slug } });
      if (!game) {
        pending.delete(slug);
        continue;
      }
      const st = await refreshGameStatus(game.id);
      if (st.state === "LIVE") {
        console.log(`  ● LIVE   ${slug}`);
        pending.delete(slug);
      } else if (st.state === "FAILED") {
        console.log(`  ✕ FAILED ${slug} (stage: ${st.stage}) — see logs in the Build row`);
        process.exitCode = 1; // a failed build must not read as a green seed run
        pending.delete(slug);
      }
    }
  }
  if (pending.size > 0) {
    console.log(`\n⏳ Still building after timeout: ${[...pending].join(", ")}`);
    process.exitCode = 1; // --wait promised LIVE-or-FAILED; a timeout is not success
  } else {
    console.log(`\nDone.`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
