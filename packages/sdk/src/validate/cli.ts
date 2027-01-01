import { validateGame, type ValidationResult } from "./index.js";
import { planMigration, applyMigration, type MigrationPlan } from "../migrate/index.js";
import { SDK_VERSION } from "../version.js";
import { runPlaytestCommand } from "../playtest/cli.js";

const USAGE = `gitcade — GitCade SDK CLI (v${SDK_VERSION})

Usage:
  gitcade validate <dir>     Validate a game directory; exit 0 = publishable
  gitcade playtest <dir>     Play a game headless with bots and report what is
                             broken; \`gitcade playtest --help\` for options
  gitcade migrate <dir>      Show how to bring stale partId@version pins up to
                             the installed catalog (add --write to apply)
  gitcade --version          Print the SDK CLI version
  gitcade --help             Show this help

\`validate\` checks: game.json + config.json + scene schemas, the storage rule
(ecosystem tier), the no-magic-numbers rule (balance numbers must be \$cfg
references), unknown settings, partId@version catalog resolution, and a headless
smoke boot.

\`playtest\` runs many seeded games per bot and fails on crashes, controls that do
nothing, games that never end or win themselves, and bots that miss their goal.
Every failure names a bot and seed that replay it exactly.

\`migrate\` replays each stale part's own migration steps over your scene JSON so
the bump PRESERVES BEHAVIOR — a param whose default moved is written in
explicitly rather than silently changing under you. It plans by default and
prints every edit; \`--write\` applies them. It never writes a generated scene
(migrate its generator instead) or a bump the part marks as needing a human.`;

/**
 * CLI entry point. Returns nothing but sets `process.exitCode`. Invoked by the
 * `bin/gitcade.mjs` shim. Kept as an exported `run(args)` so it is unit-testable.
 */
export async function run(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(USAGE);
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    console.log(SDK_VERSION);
    return;
  }
  if (cmd === "validate") {
    const dir = rest.find((a) => !a.startsWith("-"));
    if (!dir) {
      console.error("error: `gitcade validate` requires a <dir> argument\n");
      console.error(USAGE);
      process.exitCode = 2;
      return;
    }
    const result = await validateGame(dir);
    printResult(result);
    process.exitCode = result.ok ? 0 : 1;
    return;
  }

  if (cmd === "playtest") {
    process.exitCode = await runPlaytestCommand(rest);
    return;
  }

  if (cmd === "migrate") {
    const dir = rest.find((a) => !a.startsWith("-"));
    if (!dir) {
      console.error("error: `gitcade migrate` requires a <dir> argument\n");
      console.error(USAGE);
      process.exitCode = 2;
      return;
    }
    const plan = planMigration(dir);
    // PLAN unless told twice. This rewrites someone's committed game, so the default is to show
    // the diff-in-words and stop — the same safe-by-default shape the release tooling uses.
    const write = rest.includes("--write");
    printPlan(plan, write);
    if (plan.errors.length > 0) {
      process.exitCode = 1;
      return;
    }
    if (write && plan.hasWork) {
      const report = applyMigration(plan);
      for (const f of report.written) console.log(`  wrote ${f}`);
      if (report.skipped.length > 0) console.log(`  skipped ${report.skipped.length} file(s) — see above`);
      console.log("\nRe-run `gitcade validate` to confirm, and review the diff before committing.");
    }
    return;
  }

  console.error(`error: unknown command "${cmd}"\n`);
  console.error(USAGE);
  process.exitCode = 2;
}

/** Print a migration plan: every intended edit, and every file that will NOT be touched. */
function printPlan(plan: MigrationPlan, write: boolean): void {
  console.log(`\nMigrating ${plan.dir}`);
  for (const e of plan.errors) console.log(`  [ERROR] ${e}`);
  if (plan.errors.length > 0) {
    console.log("\n✗ cannot plan a migration");
    return;
  }
  if (plan.catalogVersion) {
    const pinned = plan.pinnedLibraryVersion ?? "(unpinned)";
    console.log(`  library: pinned ${pinned} → installed ${plan.catalogVersion}`);
  }

  let edits = 0;
  let blocked = 0;
  for (const f of plan.files) {
    console.log(`\n  ${f.file}`);
    for (const e of f.edits) {
      edits++;
      console.log(`    ${e.partId} ${e.from} → ${e.to}  (${e.where})`);
      for (const s of e.summaries) console.log(`      why: ${s}`);
      for (const c of e.changes) console.log(`      • ${c}`);
      for (const w of e.warnings) console.log(`      ⚠ ${w}`);
      if (e.blocked) {
        blocked++;
        console.log(`      ✗ NEEDS A HUMAN: ${e.blocked}`);
      }
    }
    for (const a of f.advisories) console.log(`    ⚠ ${a}`);
    if (f.skip) console.log(`    → not written: ${f.skip.detail}`);
  }
  if (plan.manifestBump) {
    console.log(`\n  game.json`);
    console.log(`    libraryVersion ${plan.manifestBump.from} → ${plan.manifestBump.to}`);
  }

  console.log("");
  if (!plan.hasWork && edits === 0) {
    console.log("✓ nothing to migrate — every part pin already resolves in the installed catalog");
    return;
  }
  const writable = plan.files.filter((f) => f.nextText !== undefined).length;
  console.log(
    `${edits} instance(s) across ${plan.files.length} file(s); ${writable} file(s) writable${blocked ? `, ${blocked} needing a human` : ""}.`,
  );
  if (!write) console.log("This was a PLAN — nothing was written. Re-run with --write to apply.");
}

function printResult(r: ValidationResult): void {
  const errors = r.issues.filter((i) => i.level === "error");
  const warnings = r.issues.filter((i) => i.level === "warning");

  console.log(`\nValidating ${r.dir}`);
  if (r.tier) console.log(`  tier: ${r.tier}`);

  for (const issue of r.issues) {
    const tag = issue.level === "error" ? "ERROR" : "warn ";
    const loc = issue.where ? `  (${issue.where})` : "";
    console.log(`  [${tag}] ${issue.code}: ${issue.message}${loc}`);
  }

  // Determinism conformance advisory (when it ran — the default-registry path).
  if (r.determinism?.checked) {
    console.log(
      r.determinism.deterministic
        ? `  determinism: ✓ re-runs byte-identically on a fixed seed + input`
        : `  determinism: ⚠ diverged at frame ${r.determinism.divergedAtFrame} (advisory only)`,
    );
  }

  console.log("");
  if (r.ok) {
    const smoke = r.framesRun > 0 ? `, smoke boot ran ${r.framesRun} frames` : "";
    const warn = warnings.length ? ` (${warnings.length} warning(s))` : "";
    console.log(`✓ PASS — publishable${smoke}${warn}`);
  } else {
    console.log(`✗ FAIL — ${errors.length} error(s)${warnings.length ? `, ${warnings.length} warning(s)` : ""}`);
  }
}
