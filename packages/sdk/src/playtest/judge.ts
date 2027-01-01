import {
  BAD_NUMBER,
  type BotDef,
  type BotSummary,
  type Finding,
  type InputProfile,
  type Outcome,
  type PlaytestSpec,
  type RunResult,
} from "./types.js";

/** Everything the checks look at. */
export interface Evidence {
  spec: PlaytestSpec;
  runs: RunResult[];
  summaries: BotSummary[];
  profile: InputProfile;
  ownBots: Record<string, BotDef>;
  /** Runs whose recording did not reproduce them. */
  diverged: Array<{ bot: string; seed: number }>;
  inputMatters: boolean;
  limitSeconds: number;
  /** Only one bot was asked for, so claims about the whole game cannot be made. */
  singleBot: boolean;
}

/** `KeyboardEvent.code` values a keyboard can send. */
const KEY_CODE =
  /^(Key[A-Z]|Digit\d|Numpad\w+|Arrow(Up|Down|Left|Right)|F\d{1,2}|(Shift|Control|Alt|Meta)(Left|Right)|Space|Enter|Escape|Tab|Backspace|CapsLock|Minus|Equal|Bracket(Left|Right)|Semicolon|Quote|Backquote|Backslash|Intl\w+|Comma|Period|Slash|Insert|Delete|Home|End|Page(Up|Down)|ContextMenu|PrintScreen|ScrollLock|Pause|NumLock)$/;

/** What the author probably meant by a code no keyboard sends (usually an `event.key` value). */
function suggestCode(code: string): string | undefined {
  if (/^[a-z]$/i.test(code)) return `Key${code.toUpperCase()}`;
  if (/^\d$/.test(code)) return `Digit${code}`;
  const known: Record<string, string> = { " ": "Space", spacebar: "Space", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", esc: "Escape", return: "Enter", shift: "ShiftLeft", control: "ControlLeft", ctrl: "ControlLeft", alt: "AltLeft" };
  return known[code.toLowerCase()];
}

/**
 * Turn the evidence into findings. A `fail` is something a player would call broken. Where the bots
 * cannot tell broken from merely hard (nobody finished, but nobody was really trying), it is a `warn`
 * that says which bot would settle it.
 */
export function judge(ev: Evidence): Finding[] {
  const out: Finding[] = [];
  const { spec, runs, summaries, profile, ownBots } = ev;
  const hasOwnBots = Object.keys(ownBots).length > 0;
  const first = (pred: (r: RunResult) => boolean): { bot: string; seed: number } | undefined => {
    const r = runs.find(pred);
    return r && { bot: r.bot, seed: r.seed };
  };

  // Crashes and NaNs, one finding per distinct message.
  const errors = new Map<string, RunResult[]>();
  for (const r of runs) {
    if (r.outcome !== "crash") continue;
    const list = errors.get(r.error ?? "");
    if (list) list.push(r);
    else errors.set(r.error ?? "", [r]);
  }
  for (const [msg, rs] of errors) {
    const bad = msg.startsWith(BAD_NUMBER);
    const r = rs[0]!;
    out.push({
      level: "fail",
      code: bad ? "bad-number" : "crash",
      message: `${rs.length} of ${runs.length} runs ${bad ? "produced a broken number" : "crashed"}: ${bad ? msg.slice(BAD_NUMBER.length) : msg} (first at ${r.seconds.toFixed(1)}s in scene "${r.scene}")`,
      repro: { bot: r.bot, seed: r.seed },
    });
  }

  if (runs.length > 0 && runs.every((r) => r.outcome === "crash")) return out; // nothing else can be judged

  for (const code of profile.keys.filter((k) => !KEY_CODE.test(k))) {
    const hint = suggestCode(code);
    out.push({
      level: "fail",
      code: "unknown-key",
      message: `the game listens for key "${code}", which no keyboard sends — use KeyboardEvent.code names${hint ? `, here "${hint}"` : ""}`,
    });
  }

  if (profile.keys.length === 0 && !profile.taps) {
    out.push(
      profile.heldPointer
        ? { level: "warn", code: "drag-only", message: "the game only reads a held or hovering pointer, which bots cannot simulate, so nothing here tested its controls" }
        : { level: "fail", code: "no-input", message: "the game never reads the keyboard or pointer, so the player cannot do anything" },
    );
  } else if (!ev.inputMatters) {
    out.push({
      level: "fail",
      code: "input-no-effect",
      message: `playing and doing nothing give identical games: input is read (${describeInput(profile)}) but changes nothing`,
    });
  }

  if (ev.diverged.length > 0) {
    out.push({
      level: "fail",
      code: "not-reproducible",
      message: `replaying a run did not give the same game (${ev.diverged.map((d) => d.bot).join(", ")}) — something other than the seed and input affects it. Use world.rng instead of Math.random, world.time instead of Date.now, and keep state in world.state or scratch instead of module variables`,
      repro: ev.diverged[0],
    });
  }

  const finished = runs.filter((r) => r.outcome !== "crash");
  const timeouts = finished.filter((r) => r.outcome === "timeout");
  const nobodyFinished = finished.length > 0 && timeouts.length === finished.length;
  if (nobodyFinished && !spec.endless && !ev.singleBot) {
    const scenes = [...new Set(finished.map((r) => r.scene))].join(", ");
    out.push({
      level: hasOwnBots ? "fail" : "warn",
      code: "never-ends",
      message: hasOwnBots
        ? `no run ever finished: all ${finished.length} were still going after ${ev.limitSeconds}s (in scene ${scenes})`
        : `no run finished within ${ev.limitSeconds}s (in scene ${scenes}), but no bot here plays to win. Add one to playtest.ts to find out whether the game can be finished, or set endless: true if it is not meant to end`,
      repro: first((r) => r.outcome === "timeout"),
    });
  }

  const over = finished.filter((r) => r.outcome !== "timeout");
  if (over.length > 0 && over.length === finished.length && !ev.singleBot && over.every((r) => r.seconds < 1)) {
    out.push({
      level: "fail",
      code: "ends-immediately",
      message: `every run was over in under a second (longest ${Math.max(...over.map((r) => r.seconds)).toFixed(2)}s)`,
      repro: first((r) => r.outcome !== "crash"),
    });
  }

  const rate = (s: BotSummary, o: Outcome): number => s.outcomes[o] / s.runs;
  const idle = summaries.find((s) => s.bot === "idle");
  if (idle && !spec.idleCanWin && rate(idle, "win") >= 0.5) {
    out.push({
      level: "fail",
      code: "wins-without-playing",
      message: `doing nothing wins ${idle.outcomes.win} of ${idle.runs} runs`,
      repro: first((r) => r.bot === "idle" && r.outcome === "win"),
    });
  }

  let anyExpectation = false;
  for (const s of summaries) {
    const def = ownBots[s.bot];
    if (!def) continue;
    if (def.expect) {
      anyExpectation = true;
      const met = (o: Outcome): boolean =>
        def.expect === "win" ? o === "win" : def.expect === "lose" ? o === "lose" : o === "win" || o === "timeout";
      const ok = runs.filter((r) => r.bot === s.bot && met(r.outcome)).length;
      const need = def.minRate ?? 0.5;
      if (ok / s.runs < need) {
        out.push({
          level: "fail",
          code: "expectation",
          message: `bot "${s.bot}" should ${def.expect} at least ${Math.round(need * 100)}% of the time but did in ${ok} of ${s.runs} runs (${describeOutcomes(s)})`,
          repro: first((r) => r.bot === s.bot && !met(r.outcome)),
        });
        continue;
      }
    }
    const stuck = rate(s, "timeout");
    if (stuck >= 0.25 && !nobodyFinished && !spec.endless && def.expect !== "survive") {
      out.push({
        level: "warn",
        code: "stalls",
        message: `${s.outcomes.timeout} of ${s.runs} of ${s.bot}'s runs were still going after ${ev.limitSeconds}s`,
        repro: first((r) => r.bot === s.bot && r.outcome === "timeout"),
      });
    }
  }

  const random = summaries.find((s) => s.bot === "random");
  if (random && rate(random, "win") >= 0.9 && !(idle && rate(idle, "win") >= 0.5)) {
    out.push({
      level: "warn",
      code: "too-easy",
      message: `mashing random keys wins ${random.outcomes.win} of ${random.runs} runs`,
      repro: first((r) => r.bot === "random" && r.outcome === "win"),
    });
  }

  const peak = runs.reduce((a, r) => (r.peakEntities > a.peakEntities ? r : a), runs[0] ?? ({ peakEntities: 0 } as RunResult));
  if (peak.peakEntities > 2000) {
    out.push({
      level: "warn",
      code: "many-entities",
      message: `${peak.peakEntities} entities were alive at once — check that spawned things are removed`,
      repro: { bot: peak.bot, seed: peak.seed },
    });
  }

  if (!ev.singleBot && !anyExpectation && !spec.endless && !(nobodyFinished && !hasOwnBots)) {
    out.push({
      level: "warn",
      code: "unproven",
      message: hasOwnBots
        ? 'no bot says what it should achieve, so this cannot show the game is winnable. Give one expect: "win" (or "survive")'
        : "only idle and random play was tested, which says nothing about playing the game well. Add a bot that does to playtest.ts",
    });
  }

  const order = { fail: 0, warn: 1, note: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export function describeInput(p: { keys: string[]; taps: boolean }): string {
  return [p.keys.join(" "), p.taps ? "clicks" : ""].filter(Boolean).join(", ") || "nothing";
}

/** "9 win, 31 timeout" — only the outcomes that happened. */
export function describeOutcomes(s: BotSummary): string {
  return (Object.entries(s.outcomes) as Array<[Outcome, number]>)
    .filter(([, n]) => n > 0)
    .map(([o, n]) => `${n} ${o}`)
    .join(", ");
}
