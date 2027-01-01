#!/usr/bin/env node
// The wall between the front end (ChatGPT) and everything else (Claude). See CLAUDE.md, "Two models, two lanes".
//
//   npm run frontend -- setup          make the separate folder, on branch `frontend`
//   npm run frontend -- stage audit    show it the current front end, read-only
//   npm run frontend -- stage build    show it only what a new front end needs
//   npm run frontend -- sync           bring main's rules and contracts into it
//   npm run frontend -- send <file>    make <file> the current prompt and clear the last report
//   npm run frontend -- codex [effort]   start a fresh Codex session on the current prompt (default xhigh)
//   npm run frontend -- wait           block until the report is complete
//   npm run frontend -- check          fail if its work strays outside its paths
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BRANCH = "frontend";
const here = path.dirname(fileURLToPath(import.meta.url));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trimEnd();
const main = path.dirname(git(here, "rev-parse", "--path-format=absolute", "--git-common-dir"));
const folder = path.join(path.dirname(main), "gitcade-frontend");

/** What each stage can see. Everything else is left out of the folder, so it cannot be read or edited. */
const SHARED = ["/AGENTS.md", "/ROADMAP.md", "/contracts/", "/frontend/"];
const STAGES = {
  audit: [...SHARED, "/platform/web/src/", "/platform/web/tailwind.config.ts", "/platform/web/package.json"],
  build: SHARED,
};

/** The only paths the front end's work may change. AGENTS.md says the same in words. */
const ALLOWED = [/^frontend\//];

/** Problems with one changed file, or none. */
function problems(file, root) {
  if (!ALLOWED.some((re) => re.test(file))) return ["outside the front end's paths"];
  const found = [];
  if (/(^|\/)\.env(?!\.example$)/.test(file) || /\.(pem|key)$/.test(file)) found.push("looks like a secret");
  const full = path.join(root, file);
  if (!fs.existsSync(full) || !/\.(m?[jt]sx?|css)$/.test(file)) return found;
  for (const [, spec] of fs.readFileSync(full, "utf8").matchAll(/(?:from|import|require\(|import\()\s*["']([^"']+)["']/g)) {
    const escapes = spec.startsWith(".") && !/^(frontend|contracts)\//.test(path.posix.join(path.posix.dirname(file), spec));
    if (escapes || /^(@gitcade\/|@prisma\/|pg$)/.test(spec)) found.push(`imports "${spec}" from the backend`);
  }
  return found;
}

function report(files, root) {
  const bad = files.flatMap((f) => problems(f, root).map((p) => `  ${f}: ${p}`));
  if (bad.length) {
    console.error(`Front end work strays outside its lane:\n${bad.join("\n")}`);
    process.exit(1);
  }
  console.log(`In its lane: ${files.length} changed file(s).`);
}

const PROMPT = path.join(folder, "handoff", "prompt.md");
const REPORT = path.join(folder, "handoff", "report.md");
const taskOf = (text) => /^# (.+)/.exec(text)?.[1].trim();
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : "");

const MODEL = "gpt-6.3-astra";
/** The most this model takes. Codex starts at 272,000 and, at nine tenths full, replaces the session with a summary. */
const CONTEXT_TOKENS = 872_000;

/**
 * Codex may write only in its folder, and cannot read the main project (its .env, its old pages, its git
 * history) or the user's keys. Commands that need more go to its automatic reviewer, not to the user.
 */
function codexArgs(effort) {
  const deny = [main, "~/.ssh", "~/.npmrc", "~/.config/gh", "~/.claude"].map((p) => `"${p}"="deny"`).join(",");
  const config = [
    `model_reasoning_effort="${effort}"`,
    `model_context_window=${CONTEXT_TOKENS}`,
    `approvals_reviewer="auto_review"`,
    `default_permissions="frontend"`,
    `permissions.frontend.extends=":workspace"`,
    `permissions.frontend.filesystem={${deny}}`,
    `permissions.frontend.network.enabled=true`,
  ];
  return ["-C", folder, "-m", MODEL, "-a", "on-request", ...config.flatMap((c) => ["-c", c]), START];
}
const START = "Read AGENTS.md, then do the task in handoff/prompt.md.";

const lines = (s) => s.split("\n").filter(Boolean);
const need = () => fs.existsSync(folder) || (console.error("No front end folder yet. Run: npm run frontend -- setup"), process.exit(1));

/** Make everything outside ALLOWED read-only on disk too, so a stray edit fails at once. */
function lock() {
  for (const f of lines(git(folder, "ls-files", "-t")).filter((l) => l.startsWith("H ")).map((l) => l.slice(2))) {
    if (ALLOWED.some((re) => re.test(f))) continue;
    const full = path.join(folder, f);
    fs.chmodSync(full, fs.statSync(full).mode & ~0o222);
  }
  // Changing permissions makes git think the files may have changed; have it look again.
  git(folder, "update-index", "-q", "--refresh");
}

const commands = {
  setup() {
    if (fs.existsSync(folder)) return console.log(`Already there: ${folder}`);
    const exists = git(main, "branch", "--list", BRANCH) !== "";
    git(main, "worktree", "add", "--no-checkout", ...(exists ? [folder, BRANCH] : ["-b", BRANCH, folder, "main"]));
    // Hooks live in the main folder, out of the front end's reach.
    git(main, "config", "extensions.worktreeConfig", "true");
    git(folder, "config", "--worktree", "core.hooksPath", path.join(here, "hooks"));
    commands.stage("audit");
  },
  stage(name) {
    need();
    if (!STAGES[name]) return console.error(`Stages: ${Object.keys(STAGES).join(", ")}`), process.exit(1);
    git(folder, "sparse-checkout", "set", "--no-cone", ...STAGES[name]);
    git(folder, "checkout", "-q", BRANCH);
    lock();
    console.log(`${folder} is set up for: ${name}`);
  },
  sync() {
    need();
    git(folder, "merge", "-q", "--no-edit", "main");
    lock();
    console.log("Front end folder has the latest from main.");
  },
  send(file) {
    need();
    const prompt = fs.readFileSync(file, "utf8");
    if (!taskOf(prompt)) return console.error("A prompt starts with its task name: # 02: Build"), process.exit(1);
    fs.mkdirSync(path.dirname(PROMPT), { recursive: true });
    fs.rmSync(PROMPT, { force: true });
    fs.rmSync(REPORT, { force: true });
    fs.rmSync(path.join(folder, "handoff", "screens"), { recursive: true, force: true });
    fs.writeFileSync(PROMPT, prompt, { mode: 0o444 });
    console.log(`Current task: ${taskOf(prompt)}`);
  },
  codex(effort = "xhigh") {
    need();
    const task = taskOf(read(PROMPT));
    if (!task) return console.error("No task yet: npm run frontend -- send <file>"), process.exit(1);
    console.log(`Codex: ${task} (${effort})`);
    const run = spawnSync(process.env.CODEX ?? "/usr/lib/chatgpt/resources/codex", codexArgs(effort), {
      stdio: "inherit",
      // Its own npm settings and cache: the user's hold the publishing token and are out of its reach.
      env: {
        ...process.env,
        NPM_CONFIG_USERCONFIG: path.join(folder, "frontend", ".npmrc"),
        NPM_CONFIG_CACHE: path.join(os.tmpdir(), "gitcade-frontend-npm"),
      },
    });
    process.exit(run.status ?? 1);
  },
  async wait() {
    need();
    const task = taskOf(read(PROMPT));
    for (;;) {
      const text = read(REPORT);
      const status = /\nSTATUS: (DONE|BLOCKED)$/.exec(text)?.[1];
      // The name has to match, so a report left over from another task cannot pass for this one.
      if (status && taskOf(text) === task) return console.log(`${status}: ${task} (${text.split(/\s+/).length} words)`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  },
  check() {
    need();
    const committed = lines(git(folder, "diff", "--name-only", `main...${BRANCH}`));
    const loose = lines(git(folder, "status", "--porcelain", "-uall", "--no-renames")).map((l) => l.slice(3).replace(/^"|"$/g, ""));
    report([...new Set([...committed, ...loose])], folder);
  },
  /** Called by the commit hook in the front end folder. */
  staged() {
    const root = git(process.cwd(), "rev-parse", "--show-toplevel");
    report(lines(git(root, "diff", "--cached", "--name-only", "--no-renames")), root);
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!Object.hasOwn(commands, cmd ?? "")) {
  console.error(`Commands: setup, stage <${Object.keys(STAGES).join("|")}>, sync, send <file>, codex [effort], wait, check`);
  process.exit(1);
}
await commands[cmd](...args);
