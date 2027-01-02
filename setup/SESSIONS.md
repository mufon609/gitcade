# Sessions: who does what

Every piece of work on this project runs in a session with one role. The roles, the models that fill
them, and the exact way to start one are here, so any session can be started by anyone later.

## The roles

- **Director and auditor: Fable 5.1.** One session at a time. It agrees the task with the user, writes
  every brief, starts nothing itself, and audits every result line by line before anything merges.
  It sends work back when the scope has widened or the problem was not understood. It may do a small,
  well-bounded change itself; anything larger goes to a worker.
- **Workers: a fresh Fable 5.2 or Opus 5.6 session,** never Fable 5.1, so more than one perspective
  touches the code. One brief, one task, one branch. A worker may use subagents where a task benefits;
  its subagents are Opus 5.6 on high.
- **Independent auditors: Fable 5.2 on max, or Codex on Astra 6.3 on max.** They read, run checks and
  write a report. They change nothing.
- **The front end: ChatGPT through Codex,** under [AGENTS.md](../AGENTS.md). Unchanged.
- **The director's own subagents** use the director's judgment for the size of the task.

The user starts every session in their own terminal. The director only places the files.

## Starting a session

Every worker and auditor gets a folder of its own, a sibling of this one, so the director's folder never
changes branch under it. The director makes the folder; the user starts the session in it. Sessions start in
auto permission mode. Workers run on high, auditors on max; the brief may say otherwise.

The director, after writing `handoff/task.md`:

```
npm run -s task -- open <name> fable      # or: opus
```

This makes `../gitcade-task-<name>` on the branch `task/<name>` from `main`, puts the brief in its
`handoff/`, links the one `.env`, installs packages, and prints the command to start the session, which is:

```
cd ../gitcade-task-<name> && claude --model claude-fable-5-2 --effort high --permission-mode auto "Read setup/SESSIONS.md, then do exactly the task in handoff/task.md."
```

An auditor, after `handoff/audit.md` is written, gets a detached copy of `main` the same way:

```
npm run -s task -- open <name> fable --audit
cd ../gitcade-task-<name> && claude --model claude-fable-5-2 --effort max --permission-mode auto "Read setup/SESSIONS.md, then do the audit in handoff/audit.md. Change nothing; write your findings to handoff/audit-report.md."
```

Codex on Astra audits from a read-only sandbox, and its report is captured from its output. The
`< /dev/null` matters: without it Codex waits for more input and never starts. `project_doc_max_bytes=0`
stops Codex loading AGENTS.md, which is the front-end rulebook and tells it to stop outside that folder.

```
/usr/lib/chatgpt/resources/codex exec -C ~/Desktop/gitcade -s read-only -m gpt-6.3-astra --effort max -c model_context_window=872000 -c project_doc_max_bytes=0 "$(cat handoff/audit.md)" < /dev/null > handoff/audit-report.md
```

After the merge, `npm run -s task -- close <name>` removes the folder and the merged branch. It refuses a
folder with uncommitted work.

Front end: `npm run -s frontend -- codex max`, as before.

## Rules for a worker session

1. Read CLAUDE.md, this file, then `handoff/task.md`. The task is the whole scope. Nothing past it,
   however useful. A fix you notice outside the scope goes in the report, not in the code.
2. If the brief is unclear, or the code disagrees with it, stop and put the question in the report.
   Do not guess.
3. Work only in the folder you were started in, on the branch the brief names. Commit there. Never push,
   publish, or touch the game repos, `.env` or `setup/secrets/`. The director merges after the audit and
   removes the folder and the branch.
4. Never change CLAUDE.md, AGENTS.md, `contracts/` or a frozen contract unless the brief names that
   exact change.
5. Run every check the brief names and paste the real output in the report. Do not claim green you
   did not see.
6. Write `handoff/task-report.md` once, when finished, replacing whatever is there, under 300 words:
   what changed, by file; what you verified, with commands and results; what you left out and why;
   questions. Last line: `STATUS: DONE` or `STATUS: BLOCKED`.

## Rules for an auditor session

1. Read CLAUDE.md, this file, then `handoff/audit.md`. Read the brief the work was built to before the
   work itself.
2. Change nothing. Run checks in a scratch copy if a check would write.
3. Report findings ranked by weight, each with `file:line` and the evidence. Say plainly what is sound.
   Name scope creep, misread context, missing tests and silent contract drift above style.
4. Write `handoff/audit-report.md` once, under 600 words. Last line: `STATUS: PASS`, `STATUS: FIX`
   or `STATUS: BLOCKED`.

## The brief the director writes: `handoff/task.md`

```
# <task, in one line>

## Scope
What changes, and what must not be touched. Name the files or folders.

## Context
Why. What the code does today, with file:line. Decisions the user has already made.

## Done when
Each item verifiable: a command and its expected result, or a behavior to show.

## Branch
task/<short-name>, in the folder ../gitcade-task-<short-name>

## Report
handoff/task-report.md, as setup/SESSIONS.md says.
```

## The audit brief the director writes: `handoff/audit.md`

```
# Audit: <what, in one line>

## What to audit
Branch or commits, and the paths they touch.

## Against
The brief it was built to, quoted. The rules in CLAUDE.md that apply. contracts/ where it is near.

## Look for
Scope creep. Misunderstood context. Missing or weak tests. Silent changes to frozen contracts.
Anything the brief asked for that is not there.

## Report
handoff/audit-report.md, as setup/SESSIONS.md says.
```

## The director's checklist before a merge

- The diff read in full. Every changed file is named in the brief. Nothing outside it.
- Every check re-run by the director, not taken from the report.
- The independent audit read, and each finding either fixed or answered.
- Scope widened, or context misread: back to the worker with the one question, not a patch.
- Merge, delete the branch, and push only with the user's word.
