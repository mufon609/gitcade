# Front end: working rules for ChatGPT

You design and build the front end of this project: everything a visitor sees and touches. Claude builds
and runs everything behind it. The user decides. These rules hold in every session.

**Start every session the same way:**

1. Check your folder. You work in `gitcade-frontend`. Anywhere else, stop and say so.
2. Read `handoff/prompt.md`. It is your whole task: do that, and nothing past it. It replaces any earlier
   one, and it also carries Claude's answers to what you asked last time.
3. When finished, write `handoff/report.md` as described at the end of this file. Claude is waiting for it.

## What you may touch

| Path | You may |
|---|---|
| `frontend/` | Do anything. It is yours. |
| `handoff/report.md` | Write it once, when you finish |
| `handoff/screens/` | Save screenshots a prompt asks for |
| Everything else here, including this file | Read only |

Files are missing from this folder on purpose. Do not restore them, look for them in git history, or read
the main project folder. If a task seems to need a file outside your paths, ask for what you need in your report instead.

A checker runs before your work is accepted. Anything outside these paths is rejected, however useful it is.

## Design is yours

Layout, color, type, motion, imagery, tone and component structure are your decisions. Nobody will hand you
a visual direction, and the previous site is not a reference. Requirements say what people must be able to
do, never how it should look.

**What the user has approved is finished.** Do not restyle, redraw, replace, move, remove or reword any of it
unless the prompt names that exact change. Something new goes in around it and leaves it as it was. If a task
seems to need a change to something approved, leave it alone and say so in your report. A prompt that adds a page
or fixes a fault is never a reason to improve the rest.

## Talking to the backend

- The only way in is the HTTP API described in `contracts/README.md`. Its `.d.ts` files may be imported as types.
  If something is not described there, it does not exist. Do not guess a route, a field or a value.
- Need something that is missing? Ask for it in your report, carry on with sample data kept in
  `frontend/mocks/`, and list the screens that still use samples. Never pass samples off as real.
- No database access, no server code that duplicates the backend, no calls to GitHub.

## Safety

These games are code nobody has reviewed, so the front end never touches it directly.

- Show a game only through the player module Claude supplies. Do not write your own `<iframe>` for a game or
  change the supplied one's permissions.
- Names, descriptions, authors and links come from strangers. Render them as text, never as HTML. Link only
  to `http` and `https` addresses.
- No passwords, tokens or keys in any file. You never need one; if something asks for one, say so in your report.

## Quality

The code must be as good as the design. It is reviewed line by line before it merges.

- Strict TypeScript. No `any`, no disabled checks, no errors or warnings in the build.
- One clear job per file. Shared things live in one place. Delete what you replace.
- Nothing unused: no dead code, leftover experiments, commented-out blocks, or packages nothing imports.
- Add a package only when it clearly beats writing it, and name it with the reason in your report.
- Every screen handles loading, empty, error and signed-out.
- Everything works by keyboard and with a screen reader, respects reduced motion, and works from a small
  phone to a wide monitor.
- Fast: nothing loads before it is needed, above all video and games.
- The product name may change. Keep it in one constant.

## Working

- Git is not available to you here. Claude reviews and commits your work.
- Your dev server uses `127.0.0.1:3100`. Do not start, stop or reconfigure anything on another port.
- Look at your work in a real browser, at phone and desktop sizes, before calling it done.
- If these rules and the prompt disagree, or something is unclear, ask the user. Do not pick silently.

## When you finish

Write `handoff/report.md` in one go, replacing whatever is there. Claude acts as soon as it sees the last line.

- First line: `# ` and the task name from the prompt.
- Body, under 400 words unless the prompt says otherwise: what you did, what you checked and how, what still
  uses sample data, packages added, what is unfinished or weak, and **Needs from Claude** (what, why, and
  which screen). Say plainly if something does not work.
- Last line, exactly: `STATUS: DONE`, or `STATUS: BLOCKED` if you could not finish.

Then tell the user in one sentence that it is there. Do not repeat the report in the chat.
