#!/usr/bin/env node
// A worker or auditor session gets a folder of its own, so the director's folder never changes branch under it.
// See setup/SESSIONS.md.
//
//   npm run task -- open <name> [model] [--audit] [--no-install]
//       make ../gitcade-task-<name> on branch task/<name> from main, with handoff/task.md (or audit.md),
//       a link to .env, and installed packages; then print the command that starts the session there
//   npm run task -- close <name>      remove that folder once its branch is merged; deletes a merged branch
//   npm run task -- list              the task folders that exist
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trimEnd();
const main = path.dirname(git(here, "rev-parse", "--path-format=absolute", "--git-common-dir"));
const folderOf = (name) => path.join(path.dirname(main), `gitcade-task-${name}`);
const MODELS = { fable: "claude-fable-5-2", opus: "claude-opus-5-6" };

const [cmd, name, ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const model = MODELS[rest.find((a) => MODELS[a])] ?? rest.find((a) => a.startsWith("claude-")) ?? MODELS.fable;
if (name && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(name)) fail(`name must be lowercase letters, digits and dashes: ${name}`);

if (cmd === "open") open();
else if (cmd === "close") close();
else if (cmd === "list") console.log(git(main, "worktree", "list"));
else fail("usage: task open <name> [fable|opus] [--audit] [--no-install] | close <name> | list");

function open() {
  if (!name) fail("open needs a name");
  const folder = folderOf(name);
  const branch = `task/${name}`;
  const audit = flag("--audit");
  const brief = path.join(main, "handoff", audit ? "audit.md" : "task.md");
  if (!fs.existsSync(brief)) fail(`write the brief first: ${path.relative(main, brief)}`);
  if (fs.existsSync(folder)) fail(`${folder} exists; close it first`);
  // An audit reads main as it is; a worker gets its own branch from main.
  const exists = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: main }).status === 0;
  if (audit) git(main, "worktree", "add", "--detach", folder, "main");
  else if (exists) git(main, "worktree", "add", folder, branch);
  else git(main, "worktree", "add", "-b", branch, folder, "main");
  fs.mkdirSync(path.join(folder, "handoff"));
  fs.copyFileSync(brief, path.join(folder, "handoff", path.basename(brief)));
  // One .env, never a copy: a worker that needs the database or storage reads the same keys as the director.
  if (fs.existsSync(path.join(main, ".env"))) fs.symlinkSync(path.join(main, ".env"), path.join(folder, ".env"));
  if (!flag("--no-install")) {
    console.log("installing packages…");
    const r = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: folder, stdio: "inherit" });
    if (r.status !== 0) fail("npm ci failed in the new folder");
  }
  const start = audit
    ? `claude --model ${model} --effort max --permission-mode auto "Read setup/SESSIONS.md, then do the audit in handoff/audit.md. Change nothing; write your findings to handoff/audit-report.md."`
    : `claude --model ${model} --effort high --permission-mode auto "Read setup/SESSIONS.md, then do exactly the task in handoff/task.md."`;
  console.log(`\nReady: ${folder}${audit ? " (audit, detached at main)" : ` on ${branch}`}\n\nStart the session in a fresh terminal:\n\n  cd ${folder} && ${start}\n`);
}

function close() {
  if (!name) fail("close needs a name");
  const folder = folderOf(name);
  const branch = `task/${name}`;
  if (!fs.existsSync(folder)) fail(`${folder} does not exist`);
  // Refuses a folder with uncommitted work, which is the point.
  git(main, "worktree", "remove", folder);
  const merged = git(main, "branch", "--merged", "main").split("\n").map((s) => s.replace("*", "").trim());
  if (merged.includes(branch)) {
    git(main, "branch", "-d", branch);
    console.log(`removed ${folder} and the merged branch ${branch}`);
  } else if (spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: main }).status === 0) {
    console.log(`removed ${folder}; ${branch} is not merged into main and was kept`);
  } else {
    console.log(`removed ${folder}`);
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
