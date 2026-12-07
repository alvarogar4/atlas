// Credentials out of a text, by the rules of redact-rules.txt beside this file, for the log hook and
// every tool. A rules file that cannot be read or compiled throws, and the caller writes nothing.
//
// A JavaScriptCore regex search past its budget ends as if nothing matched (one match some tens of
// thousands of characters long is enough), so no rule sees more than WINDOW characters at once. A text
// longer than SCAN goes through each rule a window at a time, and a window passes on its text only up
// to SCAN before its end: a match up to SCAN long is seen whole in some window. A match that reaches
// its window's end is looked at again from a window that starts with it. One that fills a whole window
// is replaced, and the next window starts after it with no context, so a long run goes piece by piece;
// outside the net, the rest of its line goes too, or the text through `until` (a private key block).
import { readFileSync } from "node:fs";

export const MARK = "[redacted]";
export const SCAN = 4096; // a text this long goes through each rule at once
const WINDOW = 2 * SCAN; // characters of a longer text one rule looks at at once
const BACK = 16; // characters before a window that a rule's lookbehind may read
const LINE = /\n/g;
const RULES_FILE = new URL("./redact-rules.txt", import.meta.url);

// One rule over a text that arrives in pieces: `push` takes the next piece and returns what is final
// now, `end` returns the rest.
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
  for (let count = 0; i < text.length && count < n; count++) i += pair(text, i) ? 2 : 1;
  return text.slice(0, i);
}

// Whether the code units at i and i + 1 are one character (a surrogate pair).
const pair = (text: string, i: number) => /^[\ud800-\udbff][\udc00-\udfff]$/.test(text.slice(i, i + 2));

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

// The rules file's blocks of `key: value` lines, comments left out.
function load(text: string): Rule[] {
  const parts = new Map<string, string>();
  const found: Rule[] = [];
  const blocks = text.split(/\n\s*\n/).map((block) => new Map(block.split("\n").filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => (line.includes(": ") ? [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)] : [line, ""]))));
  for (const block of blocks.filter((b) => b.size)) {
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
  const regex = new RegExp(pattern, block.get("flags") === "i" ? "gisu" : "gsu"); // u: a character is a code point
  const groups = (new RegExp(`${regex.source}|`, "u").exec("") ?? []).length - 1;
  const replacement = block.get("replace") ?? MARK;
  const net = block.get("net") === "yes";
  const check = block.get("check");
  const after = check?.startsWith("after ") ? new RegExp(check.slice(6), "gu") : undefined;
  const value = check === "mixed" ? mixed : check === "opaque" ? opaque : undefined;
  if (check && !after && !value) throw new Error(`unknown check ${check}`);
  const until = block.has("until") ? new RegExp(block.get("until") ?? "", "gu") : undefined;

  // Where the first `after` in `text` ends: 0 without one, Infinity when it is not there.
  const start = (text: string) => {
    if (!after) return 0;
    after.lastIndex = 0;
    const first = after.exec(text);
    return first ? first.index + first[0].length : Infinity;
  };
  // What a match at `at` becomes, or undefined when it stays: it starts before `from` (where the
  // first `after` ends) or its value fails the check.
  const swap = (match: unknown[], at: number, from: number): string | undefined => {
    const found = match.slice(0, groups + 1).map((g) => (typeof g === "string" ? g : ""));
    if (at < from || (value && !value(found[groups]))) return undefined;
    return replacement.replace(/\\(\d)/g, (_, n: string) => found[Number(n)] ?? "");
  };

  const apply = (text: string): string => {
    const from = start(text);
    if (from === Infinity) return text;
    return text.replace(regex, (...args: unknown[]) => swap(args, Number(args[groups + 1]), from) ?? String(args[0]));
  };

  const pass = (): Pass => {
    let buf = ""; // the input not passed on yet
    let back = ""; // the last characters passed on, for a lookbehind at the start of buf
    let seen = !after; // the program `after` names has come
    let drop: RegExp | undefined; // the rest of a match that filled its window goes, up to this

    // One window from the start of buf: what it passes on.
    const step = (last: boolean): string => {
      const end = last && buf.length <= WINDOW;
      if (drop) {
        drop.lastIndex = 0;
        const stop = drop.exec(buf.slice(0, WINDOW));
        const cut = stop ? stop.index + (drop === LINE ? 0 : stop[0].length) : end ? buf.length : WINDOW - SCAN;
        if (stop) drop = undefined;
        buf = buf.slice(cut);
        return "";
      }
      const text = back + buf.slice(0, WINDOW);
      const lo = back.length;
      let from = seen ? 0 : start(text);
      seen ||= from !== Infinity;
      let out = "";
      let done = lo;
      let commit = end ? text.length : text.length - SCAN;
      let fresh = false;
      regex.lastIndex = lo;
      for (let m = regex.exec(text); m && m.index < commit; m = regex.exec(text)) {
        const at = m.index;
        const to = at + m[0].length;
        if (to === text.length && !end && at > lo) {
          commit = at; // it may go on past the window: the next window starts with it
          break;
        }
        const swapped = swap(m, at, from);
        out += text.slice(done, at) + (swapped ?? m[0]);
        done = to;
        if (to === text.length && !end) {
          // It fills the window.
          if (swapped !== undefined && !net) drop = until ? (m[0].search(until) < 0 ? until : undefined) : LINE;
          fresh = true;
          break;
        }
        if (to === at) regex.lastIndex++;
      }
      commit = Math.max(commit, done);
      if (commit > done && pair(text, commit - 1)) commit--;
      back = fresh ? "" : text.slice(Math.max(0, commit - BACK), commit);
      buf = buf.slice(commit - lo);
      return out + text.slice(done, commit);
    };

    return {
      push(text: string) {
        buf += text;
        let out = "";
        while (buf.length > WINDOW) out += step(false);
        return out;
      },
      end() {
        let out = "";
        while (buf.length) out += step(true);
        return out;
      },
    };
  };

  return { name: block.get("rule") ?? "", net, apply, pass };
}
