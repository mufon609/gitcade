/**
 * FORMAT-PRESERVING JSON EDITING — a minimal parser that remembers where everything was.
 *
 * Authored scenes in this ecosystem are hand-formatted in a deliberate house style: structural
 * containers (`entities`, `behaviors`) are expanded one element per line, while leaf objects
 * (`size`, `position`, a whole behavior instance) are INLINED so a scene reads as one line per
 * thing. `JSON.stringify(x, null, 2)` does not reproduce that — measured across the seed games, 21
 * of 25 scene files differ from their own canonical re-serialization, and re-serializing
 * `play-base.json` alone would rewrite 4.5 KB into 6.6 KB.
 *
 * A codemod that reformats every line it touches is a codemod nobody can review, and reviewability
 * is the entire argument for migrating data instead of code. So edits are applied as SPLICES over
 * the original text: only the bytes that genuinely change are rewritten, and every other byte —
 * indentation, inlining, key order, trailing newline — survives untouched.
 *
 * The parser is intentionally tiny (JSON has no comments or trailing commas, and these files are
 * schema-validated elsewhere), and it is not a validator: it assumes it was handed JSON that
 * `JSON.parse` already accepted.
 */

/** A half-open `[start, end)` byte range in the source text. */
export interface Span {
  start: number;
  end: number;
}

/** One `"key": value` member of an object, with the spans needed to edit it precisely. */
export interface Member {
  key: string;
  /** The quoted key token, e.g. `"persist"`. */
  keySpan: Span;
  value: JsonNode;
  /** The whole member, from the opening quote of the key to the end of its value. */
  span: Span;
}

/** A parsed JSON value that remembers its position in the source. */
export type JsonNode =
  | { kind: "object"; span: Span; members: Member[] }
  | { kind: "array"; span: Span; items: JsonNode[] }
  | { kind: "scalar"; span: Span; value: string | number | boolean | null };

const WS = new Set([" ", "\t", "\n", "\r"]);

/** Parse `text`, recording a span for every node. Throws on malformed input. */
export function parseWithSpans(text: string): JsonNode {
  let i = 0;
  const skip = (): void => {
    while (i < text.length && WS.has(text[i])) i++;
  };
  const parseString = (): string => {
    const start = i;
    i++; // opening quote
    while (i < text.length) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === '"') {
        i++;
        return JSON.parse(text.slice(start, i)) as string;
      }
      i++;
    }
    throw new Error(`unterminated string at ${start}`);
  };
  const parseValue = (): JsonNode => {
    skip();
    const start = i;
    const c = text[i];
    if (c === "{") {
      i++;
      const members: Member[] = [];
      skip();
      if (text[i] === "}") {
        i++;
        return { kind: "object", span: { start, end: i }, members };
      }
      for (;;) {
        skip();
        const keyStart = i;
        const key = parseString();
        const keySpan = { start: keyStart, end: i };
        skip();
        i++; // ':'
        const value = parseValue();
        members.push({ key, keySpan, value, span: { start: keyStart, end: value.span.end } });
        skip();
        if (text[i] === ",") {
          i++;
          continue;
        }
        i++; // '}'
        return { kind: "object", span: { start, end: i }, members };
      }
    }
    if (c === "[") {
      i++;
      const items: JsonNode[] = [];
      skip();
      if (text[i] === "]") {
        i++;
        return { kind: "array", span: { start, end: i }, items };
      }
      for (;;) {
        items.push(parseValue());
        skip();
        if (text[i] === ",") {
          i++;
          continue;
        }
        i++; // ']'
        return { kind: "array", span: { start, end: i }, items };
      }
    }
    if (c === '"') {
      const value = parseString();
      return { kind: "scalar", span: { start, end: i }, value };
    }
    while (i < text.length && !WS.has(text[i]) && text[i] !== "," && text[i] !== "}" && text[i] !== "]") i++;
    const raw = text.slice(start, i);
    return { kind: "scalar", span: { start, end: i }, value: JSON.parse(raw) as number | boolean | null };
  };
  const root = parseValue();
  return root;
}

/** Look up a member by key. */
export function memberOf(node: JsonNode, key: string): Member | undefined {
  return node.kind === "object" ? node.members.find((m) => m.key === key) : undefined;
}

/** One byte-range replacement. */
interface Splice {
  span: Span;
  text: string;
}

/**
 * Accumulates splices and applies them in one pass. Edits are collected in any order and applied
 * right-to-left so earlier offsets stay valid.
 */
export class JsonEditor {
  private splices: Splice[] = [];

  constructor(private readonly source: string) {}

  /** Replace a node's text with a new serialization (used for the `part` version string). */
  replaceValue(node: JsonNode, value: unknown): void {
    this.splices.push({ span: node.span, text: JSON.stringify(value) });
  }

  /** Rename a member's key, leaving its value and position untouched. */
  renameKey(member: Member, to: string): void {
    this.splices.push({ span: member.keySpan, text: JSON.stringify(to) });
  }

  /**
   * Delete a member, taking the separator with it so the result stays valid JSON and picks up no
   * stray blank line: a non-final member absorbs the comma+whitespace that FOLLOWS it, a final one
   * absorbs what PRECEDES it.
   */
  deleteMember(obj: Extract<JsonNode, { kind: "object" }>, member: Member): void {
    const at = obj.members.indexOf(member);
    if (at < 0) return;
    if (obj.members.length === 1) {
      // Sole member: collapse to the empty object, keeping whatever `{`/`}` styling exists.
      this.splices.push({ span: { start: obj.span.start + 1, end: obj.span.end - 1 }, text: "" });
      return;
    }
    if (at < obj.members.length - 1) {
      this.splices.push({ span: { start: member.span.start, end: obj.members[at + 1].span.start }, text: "" });
    } else {
      this.splices.push({ span: { start: obj.members[at - 1].span.end, end: member.span.end }, text: "" });
    }
  }

  /**
   * Append a member, matching the object's existing layout: an INLINE object gets `, "k": v`, an
   * expanded one gets a comma, a newline and the same indentation its last member sits at. This is
   * what keeps a one-line behavior instance a one-line behavior instance.
   */
  addMember(obj: Extract<JsonNode, { kind: "object" }>, key: string, value: unknown): void {
    const text = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
    if (obj.members.length === 0) {
      // `{}` → `{ "k": v }`. An empty object is always written inline in practice, and a param bag
      // that had no members has no layout to preserve.
      this.splices.push({ span: { start: obj.span.start + 1, end: obj.span.end - 1 }, text: ` ${text} ` });
      return;
    }
    const last = obj.members[obj.members.length - 1];
    const inline = !this.source.slice(obj.span.start, last.span.start).includes("\n");
    // Expanded: align the new member with the indentation of the last one, so it lands as its own
    // line in the same column. Inline: stay on the line.
    const lineStart = this.source.lastIndexOf("\n", last.span.start) + 1;
    const indent = this.source.slice(lineStart, last.span.start).match(/^[ \t]*/)?.[0] ?? "";
    const sep = inline ? ", " : `,\n${indent}`;
    this.splices.push({ span: { start: last.span.end, end: last.span.end }, text: `${sep}${text}` });
  }

  /** True when this editor has anything to write. */
  get dirty(): boolean {
    return this.splices.length > 0;
  }

  /** The edited text. */
  result(): string {
    const ordered = [...this.splices].sort((a, b) => b.span.start - a.span.start);
    let out = this.source;
    for (const s of ordered) out = out.slice(0, s.span.start) + s.text + out.slice(s.span.end);
    return out;
  }
}
