// Credentials out of a text, by the rules of redact-rules.txt beside this file: one module for the
// log hook and every tool. The rules are read once per process; a file that cannot be read or a rule
// that does not compile throws, and the caller then writes nothing.
//
// A regex search in JavaScriptCore has a budget, and a search past it ends as if nothing matched (one
// match some tens of thousands of characters long is enough). So no rule ever sees more than WINDOW
// characters at once. A text longer than SCAN goes through each rule in turn, as one pass over it
// would, in windows that overlap by SCAN: a match is taken from a window that holds it whole, and a
// window starts no later than a word (a run without spaces) the window before it cut. A match that
// fills a whole window is looked at again over a window twice, then four times as long, and taken as
// it ends inside one, or left when no match starts there in the longer window. One that still fills
// them goes on past its window: the rest of its line goes too, or, for a rule with `until` (a private
// key block), the text through `until`.
import { readFileSync } from "node:fs";

export const MARK = "[redacted]";
export const SCAN = 4096; // a text this long goes through each rule at once
const WINDOW = 2 * SCAN; // characters of a longer text one rule looks at at once
const BACK = 16; // characters before a window that a rule's lookbehind may read
const LINE = /\n/g;
const SPACES = ["\t", "\n", "\v", "\f", "\r", " "]; // \s as the rules mean it: ASCII only
const RULES_FILE = new URL("./redact-rules.txt", import.meta.url);
const SPACE = "\\t\\n\\v\\f\\r "; // the same, inside a pattern

// One rule over a text that arrives in pieces: `push` takes the next piece and returns what is final
// now, `end` returns the rest. The output does not depend on where the pieces were cut.
export type Pass = { push(text: string): string; end(): string };
export type Rule = { name: string; net: boolean; apply: (text: string) => string; pass: () => Pass };

let loaded: readonly Rule[] | undefined;

export function rules(): readonly Rule[] {
  loaded ??= load(readFileSync(RULES_FILE, "utf8"));
  return loaded;
}

// Every credential in `text` replaced by [redacted]. With net = false the net (the last rules: token
// shapes nobody listed, which also catch commit hashes and checksums) is left out.
export function redact(text: string, net = true): string {
  const active = net ? rules() : rules().filter((rule) => !rule.net);
  if (text.length <= SCAN) return active.reduce((done, rule) => rule.apply(done), text);
  return active.reduce((done, rule) => {
    const pass = rule.pass();
    return pass.push(done) + pass.end();
  }, text);
}

// The first `n` characters (code points) of a string, read no further than that.
export function head(text: string, n: number): string {
  let i = 0;
  for (let count = 0; i < text.length && count < n; count++) {
    const c = text.charCodeAt(i);
    const low = text.charCodeAt(i + 1);
    i += c >= 0xd800 && c < 0xdc00 && low >= 0xdc00 && low < 0xe000 ? 2 : 1;
  }
  return text.slice(0, i);
}

// `text` as the log may hold it: only its first SCAN characters, cut back to the last space when it
// was longer, credentials replaced, then cut to `limit` characters, a final … included.
export function keep(text: unknown, limit: number): string | undefined {
  if (typeof text !== "string") return undefined;
  const start = head(text, SCAN);
  const cut = start.length < text.length;
  if (cut) text = start.slice(0, Math.max(start.lastIndexOf(" "), start.lastIndexOf("\n"), start.lastIndexOf("\t")) + 1);
  const chars = Array.from(redact(text));
  return cut || chars.length > limit ? chars.slice(0, Math.max(limit - 1, 0)).join("") + "…" : chars.join("");
}

// Letters and digits together: an id or a token, not a word.
export function mixed(text: string): boolean {
  return /\p{N}/u.test(text) && /\p{L}/u.test(text);
}

// A run that reads as encoded data, not as words or a path: a stretch of 20 or more characters
// without a slash that mixes digits and both cases. In Claude Code's `projects/`, a folder name that
// starts with `-` is a path with its slashes made `-`, so there `-` counts as a slash.
export function opaque(text: string): boolean {
  const parts = text.split("/");
  const pieces = parts.flatMap((part, i) => (i > 0 && parts[i - 1] === "projects" && part.startsWith("-") ? part.split("-") : [part]));
  return pieces.some((p) => [...p].length >= 20 && /\p{N}/u.test(p) && /\p{Ll}/u.test(p) && /\p{Lu}/u.test(p));
}

// \s and \S in the rules are ASCII; JavaScript's also match Unicode spaces. Spell them out.
function asciiSpace(pattern: string): string {
  let out = "";
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      const next = pattern[++i];
      if (next === "s") out += inClass ? SPACE : `[${SPACE}]`;
      else if (next === "S" && !inClass) out += `[^${SPACE}]`;
      else if (next === "S") throw new Error("\\S inside a character class");
      else out += c + next;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    out += c;
  }
  return out;
}

function blocks(text: string): Map<string, string>[] {
  const found: Map<string, string>[] = [];
  let block = new Map<string, string>();
  for (const line of [...text.split("\n"), ""]) {
    if (line.startsWith("#")) continue;
    if (line.trim()) {
      const at = line.indexOf(": ");
      block.set(at < 0 ? line : line.slice(0, at), at < 0 ? "" : line.slice(at + 2));
    } else if (block.size) {
      found.push(block);
      block = new Map();
    }
  }
  return found;
}

function load(text: string): Rule[] {
  const parts = new Map<string, string>();
  const found: Rule[] = [];
  for (const block of blocks(text)) {
    const pattern = (block.get("pattern") ?? "").replace(/\{([A-Z]+)\}/g, (_, name: string) => {
      const part = parts.get(name);
      if (part === undefined) throw new Error(`no part ${name}`);
      return part;
    });
    const part = block.get("part");
    if (part !== undefined) parts.set(part, pattern);
    else {
      if (found.at(-1)?.net && block.get("net") !== "yes") throw new Error(`rule ${block.get("rule")} comes after the net`);
      found.push(compile(block, pattern));
    }
  }
  if (!found.length) throw new Error("no rules");
  return found;
}

function compile(block: Map<string, string>, pattern: string): Rule {
  const flags = block.get("flags") === "i" ? "gisu" : "gsu"; // u: a character is a code point
  const regex = new RegExp(asciiSpace(pattern), flags);
  const groups = (new RegExp(`${regex.source}|`, "u").exec("") ?? []).length - 1;
  const replacement = block.get("replace") ?? MARK;
  const check = block.get("check");
  const after = check?.startsWith("after ") ? new RegExp(asciiSpace(check.slice(6)), "gu") : undefined;
  const value = check === "mixed" ? mixed : check === "opaque" ? opaque : undefined;
  if (check && !after && !value) throw new Error(`unknown check ${check}`);
  const until = block.has("until") ? new RegExp(asciiSpace(block.get("until") ?? ""), "gu") : undefined;

  // What a match at `at` becomes, or undefined when it stays: it starts before `from` (where the
  // first `after` ends) or its value fails the check.
  const swap = (match: unknown[], at: number, from: number): string | undefined => {
    const found = match.slice(0, groups + 1).map((g) => (typeof g === "string" ? g : ""));
    if (at < from || (value && !value(found[groups]))) return undefined;
    return replacement.replace(/\\(\d)/g, (_, n: string) => found[Number(n)] ?? "");
  };

  const apply = (text: string): string => {
    let from = 0;
    if (after) {
      after.lastIndex = 0;
      const first = after.exec(text);
      if (!first) return text;
      from = first.index + first[0].length;
    }
    return text.replace(regex, (...args: unknown[]) => swap(args, Number(args[groups + 1]), from) ?? String(args[0]));
  };

  const pass = (): Pass => {
    let buf = ""; // the rule's input from BACK characters before `p` on
    let p = 0; // where the input not yet passed on starts in buf
    let seen = 0; // no `after` starts before this index of buf
    let from: number | undefined = after ? undefined : 0; // where the first `after` ends (Infinity: nowhere)
    let open: RegExp | undefined; // a match that filled its window goes on up to this
    let need = 0; // nothing more is looked at until buf is longer than this

    // `at`, moved back off the second half of a character.
    const edge = (at: number) => {
      const c = buf.charCodeAt(at - 1);
      const d = buf.charCodeAt(at);
      return c >= 0xd800 && c < 0xdc00 && d >= 0xdc00 && d < 0xe000 ? at - 1 : at;
    };
    // The window that starts at `start`, the BACK characters before it included. It never ends after
    // an odd run of backslashes, so an escape inside a quoted value is never cut in two.
    const frame = (start: number, last: boolean, size = WINDOW) => {
      let hi = edge(Math.min(buf.length, start + size));
      let slashes = 0;
      while (slashes < BACK && buf.charCodeAt(hi - slashes - 1) === 0x5c) slashes++;
      if (hi < buf.length && slashes % 2) hi--;
      return { lo: edge(Math.max(0, start - BACK)), hi, end: last && hi === buf.length };
    };
    // Where the window after the one [start, hi) starts: SCAN before its end, or earlier, where a
    // word (a run without spaces) that goes on past its end starts.
    const resume = (start: number, hi: number) => {
      const window = buf.slice(start, hi);
      const word = hi < buf.length && !SPACES.includes(buf[hi]) ? start + Math.max(...SPACES.map((c) => window.lastIndexOf(c))) + 1 : hi;
      return edge(word > start && word < hi ? Math.min(word, hi - SCAN) : hi - SCAN);
    };
    // The first match of `re` from `start` in the window that starts there.
    const first = (re: RegExp, start: number, last: boolean) => {
      const { lo, hi, end } = frame(start, last);
      re.lastIndex = start - lo;
      const m = re.exec(buf.slice(lo, hi));
      return { at: m ? lo + m.index : -1, to: m ? lo + m.index + m[0].length : -1, hi, end };
    };
    // A match of `re` at `at` that filled its window, looked at again over a window twice as long,
    // then four times, until it ends inside one or the text ends: the match one pass over the whole
    // text finds there. Null when no match starts at `at` once `re` sees what follows; undefined while
    // that text has not come yet. A match that fills the longest window comes back with `fills` set
    // (some rules give up on a match that long, so no window is longer).
    const whole = (re: RegExp, at: number, last: boolean) => {
      let m: RegExpExecArray | null = null;
      for (let size = 2 * WINDOW; size <= 4 * WINDOW; size *= 2) {
        if (!last && at + size >= buf.length) {
          need = at + size;
          return undefined;
        }
        const { lo, hi, end } = frame(at, last, size);
        re.lastIndex = at - lo;
        m = re.exec(buf.slice(lo, hi));
        if (!m || lo + m.index !== at) return null;
        if (at + m[0].length < hi || end) return { m, fills: false };
      }
      return { m: m as RegExpExecArray, fills: true };
    };
    // The index after the character at `at`.
    const next = (at: number) => at + (edge(at + 1) === at ? 2 : 1);

    // One window further in the search for `after`. A match that reaches the end of its window is
    // looked at again from a window that holds it, or over longer windows when it fills its own.
    const look = (last: boolean) => {
      const { at, to, hi, end } = first(after as RegExp, seen, last);
      if (at >= 0 && at === seen && to === hi && !end) {
        const longer = whole(after as RegExp, at, last);
        if (longer) from = at + longer.m[0].length;
        else if (longer === null) seen = next(at);
      } else if (at >= 0 && (to < hi || end)) from = to;
      else if (at < 0 && end) from = Infinity;
      else seen = Math.min(at < 0 ? Infinity : at, edge(hi - SCAN));
    };

    // The rest of a match that filled its window: gone up to the end of its line, or through `until`.
    const drop = (last: boolean) => {
      const stop = open as RegExp;
      const { at, to, hi, end } = first(stop, p, last);
      if (at >= 0 && (to < hi || end || at === p)) {
        p = stop === LINE ? at : to;
        open = undefined;
      } else if (at >= 0) p = at;
      else if (end) [p, open] = [hi, undefined];
      else p = edge(hi - SCAN);
    };

    // One window: what it passes on.
    const step = (last: boolean): string => {
      if (open) {
        drop(last);
        return "";
      }
      const { lo, hi, end } = frame(p, last);
      if (after) while (from === undefined && seen < hi && (last || buf.length > need)) look(last);
      if (from === undefined && seen < hi) return ""; // the search for `after` waits for more text
      const window = buf.slice(lo, hi);
      let out = "";
      let done = p;
      regex.lastIndex = p - lo;
      for (let m: RegExpExecArray | null = regex.exec(window); m; m = regex.exec(window)) {
        const at = lo + m.index;
        let to = at + m[0].length;
        if (to === hi && !end && at > p) {
          // It reaches the end of the window: the next window starts with it, or before it.
          p = Math.max(done, Math.min(at, resume(p, hi)));
          return out + buf.slice(done, p);
        }
        const fills = to === hi && !end && !until;
        const longer = fills ? whole(regex, at, last) : null;
        if (longer === undefined) {
          // It fills the window, and the text that says where it ends has not come yet.
          p = at;
          return out + buf.slice(done, at);
        }
        if (fills && longer === null) {
          // No match starts here once the rule sees what follows: the search goes on after it.
          regex.lastIndex = next(at) - lo;
          continue;
        }
        const ends = longer && !longer.fills;
        if (ends) [m, to] = [longer.m, at + longer.m[0].length];
        const swapped = swap(m, at, from ?? Infinity);
        out += buf.slice(done, at) + (swapped ?? m[0]);
        done = to;
        if (ends) {
          p = to;
          return out;
        }
        if (to === hi && !end) {
          // It fills the window, so it may go on past it.
          if (swapped !== undefined) open = until ? (m[0].search(until) < 0 ? until : undefined) : LINE;
          p = to;
          return out;
        }
        if (to === at) regex.lastIndex = to - lo + (edge(to + 1) === to ? 2 : 1);
      }
      p = end ? hi : Math.max(done, resume(p, hi));
      return out + buf.slice(done, p);
    };

    // A window is final once the text goes on past it, and past the windows the search for `after`
    // may read before it.
    const ahead = after ? 2 * WINDOW : WINDOW + 1;
    const run = (last: boolean) => {
      let out = "";
      while (last ? p < buf.length : buf.length - p >= ahead && buf.length > need) out += step(last);
      return out;
    };
    return {
      push(text: string) {
        const lo = edge(Math.max(0, p - BACK));
        buf = buf.slice(lo) + text;
        p -= lo;
        seen -= lo;
        need -= lo;
        if (from !== undefined) from -= lo;
        return run(false);
      },
      end: () => run(true),
    };
  };

  return { name: block.get("rule") ?? "", net: block.get("net") === "yes", apply, pass };
}
