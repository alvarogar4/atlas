// Credentials out of a text, by the rules of ../../skills/setup/tools/redact-rules.txt (redact.py reads
// the same file). The rules are read once per process; a file that cannot be read or a rule that
// does not compile throws, and the hook then writes nothing.
import { readFileSync } from "node:fs";

export const MARK = "[redacted]";
export const SCAN = 4096; // characters of a text the rules look at; nothing kept is longer than a fraction of this
const RULES_FILE = new URL("../../skills/setup/tools/redact-rules.txt", import.meta.url);
const SPACE = "\\t\\n\\v\\f\\r "; // \s as Python's `re` reads it with re.ASCII

export type Rule = { name: string; net: boolean; apply: (text: string) => string };

let loaded: readonly Rule[] | undefined;

export function rules(): readonly Rule[] {
  loaded ??= load(readFileSync(RULES_FILE, "utf8"));
  return loaded;
}

export function redact(text: string): string {
  return rules().reduce((done, rule) => rule.apply(done), text);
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

// Python's \s and \S are ASCII; JavaScript's also match Unicode spaces. Spell them out.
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
    else found.push(compile(block, pattern));
  }
  if (!found.length) throw new Error("no rules");
  return found;
}

function compile(block: Map<string, string>, pattern: string): Rule {
  const regex = new RegExp(asciiSpace(pattern), block.get("flags") === "i" ? "gisu" : "gsu"); // u: a character is a code point, as in Python
  const groups = (new RegExp(`${regex.source}|`, "u").exec("") ?? []).length - 1;
  const replacement = block.get("replace") ?? MARK;
  const check = block.get("check");
  const after = check?.startsWith("after ") ? new RegExp(asciiSpace(check.slice(6)), "u") : undefined;
  const value = check === "mixed" ? mixed : check === "opaque" ? opaque : undefined;
  if (check && !after && !value) throw new Error(`unknown check ${check}`);
  const apply = (text: string): string => {
    const first = after?.exec(text);
    if (after && !first) return text;
    const from = first ? first.index + first[0].length : 0;
    return text.replace(regex, (...args: unknown[]) => {
      const match = String(args[0]);
      const found = args.slice(0, groups + 1).map((g) => (typeof g === "string" ? g : ""));
      if (Number(args[groups + 1]) < from || (value && !value(groups ? found[groups] : match))) return match;
      return replacement.replace(/\\(\d)/g, (_, n: string) => found[Number(n)] ?? "");
    });
  };
  return { name: block.get("rule") ?? "", net: block.get("net") === "yes", apply };
}
