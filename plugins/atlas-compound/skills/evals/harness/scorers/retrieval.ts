// Score a lookup in a folder of notes: which notes the answer cites, whether it states the current
// fact, and the steps to the first relevant note. No judge.
import { isAbsolute, relative, resolve, sep } from "node:path";
import { expandUser } from "../../../setup/tools/config.ts";
import { actions, BUILT_IN, type Call, classify, type Data, grepsText, isObject, NO_TOOLS, READ_TOOLS, shellReads, succeeded, type Toolkit } from "../agents.ts";
import { SHELL, unwrap } from "../atlas-agents.ts";
import { type Column, type Context, med, type Metrics, pct, regex, steps } from "./common.ts";

const FACTS = ["current_fact", "stale_facts"]; // expectations that are regular expressions
const TOOLS = ["first_search", "found_by", "tools_not_used"]; // expectations on the tools: call classes
const list = (value: unknown): unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

export function normalize(text: string, workspace: string): string {
  return text.replaceAll(workspace.replace(/\/+$/, "") + "/", "").replace(/\.md(?![\p{L}\p{N}_])/gu, "");
}

// A path that ends with `/` takes any note below that folder; any other path takes that note whole
// (`notes/policy` is not in `notes/policy-old` or `archive/notes/policy`).
export function matches(path: string, text: string): boolean {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (path.endsWith("/")) return new RegExp(escaped + String.raw`[^\s/)"'\]}]`).test(text);
  return new RegExp(String.raw`(?<![\p{L}\p{N}_.-]|(?<!://[^\s/]*)[\p{L}\p{N}_-]/)` + escaped + String.raw`(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}_])`, "u").test(text);
}

// The notes a call opens: a read tool's file, or the files a shell call's programs print and the words
// a suite's read command is given. A suite's own program
// may name a note `<program>://<collection>/<path>`: the path from the folder searched.
export function openedNotes(call: Call, workspace: string, kit: Toolkit = NO_TOOLS): string[] {
  let paths: string[] = [];
  if (READ_TOOLS.includes(call.tool.toLowerCase())) {
    try {
      const args = JSON.parse(call.input);
      // Claude Code, Grok and Antigravity name the file in these arguments.
      paths = [isObject(args) ? String(args.file_path || args.target_file || args.Path || "") : ""];
    } catch {
      return [];
    }
  } else if (SHELL.includes(call.tool.toLowerCase())) paths = shellReads(unwrap(call.input.trim()), kit, workspace);
  const found: string[] = [];
  for (let path of paths) {
    const scheme = /^([\w.+-]+):\/\/([^/]*)(?:\/(.*))?$/.exec(path);
    if (scheme && Object.hasOwn(kit.programs, scheme[1])) path = scheme[3] ?? "";
    if (!path.endsWith(".md") || /[*?[]/.test(path)) continue; // a pattern the shell expands is no note
    const rel = relative(workspace, resolve(workspace, expandUser(path)));
    const parts = rel.split(sep);
    if (rel && !isAbsolute(rel) && parts[0] !== ".." && parts.at(-1) !== "SKILL.md" && !parts.includes("skills")) found.push(rel);
  }
  return found;
}

// A case this scorer can grade: its facts are patterns that compile, `first_search` and `found_by` name
// search classes (grep, or one the suite's tools declare), and every class it names is one the suite knows.
export function validate(testCase: Data, kit: Toolkit = NO_TOOLS): void {
  const expect = testCase.expect ?? {};
  if (!Array.isArray(expect.must_find) || !expect.must_find.length) throw new Error(`Case ${testCase.id}: \`expect.must_find\` names no note`);
  for (const key of FACTS) {
    for (const text of key === "current_fact" ? [expect[key]].filter(Boolean) : (expect[key] ?? [])) regex(testCase, key, text);
  }
  for (const key of TOOLS.filter((k) => k in expect)) {
    const value = list(expect[key]);
    if (!value.length || !value.every((v) => typeof v === "string" && v !== "")) throw new Error(`Case ${testCase.id}: \`${key}\` names no tool`);
    const known = key !== "tools_not_used" ? kit.search : [...BUILT_IN, ...kit.search, ...kit.read, ...kit.other];
    const odd = value.filter((v) => !known.includes(String(v)));
    if (odd.length) throw new Error(`Case ${testCase.id}: \`${key}\` takes ${[...new Set(known)].join(", ")}, not ${odd.join(", ")}`);
  }
}

// What the run must give this scorer: the folder the agents searched.
export function needs(context: Context): void {
  if (context.workspace === null || context.workspace === undefined) {
    throw new Error("The retrieval scorer needs the folder the agents searched: pass --workspace");
  }
}

export function metrics(record: Data, meta: Data, testCase: Data, workspace: string, kit: Toolkit = NO_TOOLS): Data {
  const expect = testCase.expect ?? {};
  const must: string[] = (expect.must_find ?? []).map((p: string) => normalize(p, workspace));
  if (!must.length) throw new Error(`Empty must_find in ${testCase.id}`);
  const allowed = [...must, ...(expect.may_find ?? []).map((p: string) => normalize(p, workspace))];
  const old: string[] = (expect.superseded ?? []).map((p: string) => normalize(p, workspace));
  const answer: string = record.answer;
  const citations = normalize(answer, workspace);
  const seen = new Set<string>();
  const waste = new Set<string>();
  let first: [number | null, number | null] = [null, null];
  let opened: [number | null, number | null] = [null, null];
  let n = 0;
  let openedOld = false;
  const calls: Call[] = record.calls;
  const kinds = calls.map((call) => classify(call, kit));
  const done = calls.map((call) => actions(call, kit));
  // Every search in order, a command chained after a skill read included.
  const searches = done.flat().filter((kind) => kit.search.includes(kind));
  for (const [i, call] of calls.entries()) {
    const kind = kinds[i];
    const read = done[i].some((k) => kit.read.includes(k)); // a read anywhere in the call, after a search too
    // A read's own text and the notes it opens, as their paths resolve (`cd .. && cat vault/notes/a.md` opens `notes/a.md`).
    const notes = read ? openedNotes(call, workspace, kit) : [];
    const input = [call.input, ...notes].map((text) => normalize(text, workspace)).join("\n");
    const text = input + "\n" + normalize(call.output, workspace);
    const hits = must.filter((p) => matches(p, text));
    for (const hit of hits) seen.add(hit);
    if (kind === "skill") continue;
    n += 1;
    if (hits.length) {
      // A path only in the output counts from when the result arrived, not when the call began;
      // calls can overlap, so keep the earliest time and the first call.
      const inInput = hits.some((p) => matches(p, input));
      const t = inInput ? call.t : ("t_end" in call ? call.t_end : call.t);
      if (first[0] === null) first = [n, t];
      else if (t !== null && (first[1] === null || t < first[1])) first = [first[0], t];
    }
    if (read && succeeded(call)) { // a read that failed opened nothing
      const files = notes.map((note) => normalize(note, workspace)).join("\n"); // not a note the call only searched
      if (opened[0] === null && must.some((p) => matches(p, files))) opened = [n, call.t];
      openedOld ||= old.some((p) => matches(p, files));
      for (const note of notes) {
        if (!allowed.some((p) => matches(p, normalize(note, workspace)))) waste.add(note);
      }
    }
  }
  const current = expect.current_fact;
  const latest = current ? Number(regex(testCase, "current_fact", current).test(answer)) : null;
  const stale = (expect.stale_facts ?? []).some((p: string) => regex(testCase, "stale_facts", p).test(answer));
  return {
    found: must.filter((p) => matches(p, citations)).length / must.length, surfaced: seen.size / must.length,
    latest, stale_only: Boolean(stale && !latest), superseded_only: openedOld && opened[0] === null,
    calls_to_relevant: first[0], secs_to_relevant: first[1], opened_calls: opened[0], opened_secs: opened[1],
    waste: waste.size, wasted_notes: [...waste].sort(), first_search: searches[0] ?? null, research: Math.max(0, searches.length - 1),
    ...steps(record, meta, kinds),
  };
}

// Whether a call of one of these classes showed an expected note before any search of text did. A call
// that also greps is a grep.
function foundBy(kinds: unknown[], calls: Call[], must: string[], workspace: string, kit: Toolkit): boolean {
  const first = calls.find((call) => (grepsText(call) || actions(call, kit).some((kind) => kinds.includes(kind)))
    && must.some((p) => matches(normalize(p, workspace), normalize(call.output, workspace))));
  return first !== undefined && (!grepsText(first) || kinds.includes("grep"));
}

// A trial passes when every expected note is cited and the current fact, if the case has one, is in
// the answer.
export function score(record: Data, meta: Data, testCase: Data, context: Context): Metrics {
  needs(context);
  const kit = context.tools ?? NO_TOOLS;
  const m = metrics(record, meta, testCase, String(context.workspace), kit);
  // The tools, when the case names them: the first search is one of `first_search`, a class in `found_by` shows
  // an expected note before any grep does, and no command is of a class in `tools_not_used`.
  const used = new Set((record.calls as Call[]).flatMap((call) => actions(call, kit)));
  const expect = testCase.expect ?? {};
  const routed = TOOLS.some((k) => k in expect)
    ? (!("first_search" in expect) || list(expect.first_search).includes(m.first_search))
      && (!("found_by" in expect) || foundBy(list(expect.found_by), record.calls, expect.must_find, String(context.workspace), kit))
      && !list(expect.tools_not_used).some((k) => used.has(String(k)))
    : null;
  return { passed: m.found === 1 && (m.latest === null || m.latest === 1) && routed !== false, routed, ...m };
}

export function rank(m: Data): number[] {
  return [m.found, m.latest || 0, Number(m.routed !== false), typeof m.secs_to_relevant === "number" ? -m.secs_to_relevant : -Infinity];
}

export function flags(m: Data): string[] {
  return [...["stale_only", "superseded_only"].filter((k) => m[k]), ...(m.found < 1 ? ["found < 1"] : []), ...(m.routed === false ? ["wrong tool"] : [])];
}

const values = (group: Data[], key: string) => group.map((m) => m[key]);

function latestColumn(group: Data[]): string {
  const latest = values(group, "latest");
  return `${pct(latest)} (${latest.filter((v) => v !== null && v !== undefined).length})`;
}

// How often each class was the first search, most often first; "none" for a trial with no search.
function mix(group: Data[]): string {
  const counts = new Map<string, number>();
  for (const tool of values(group, "first_search")) counts.set(tool ?? "none", (counts.get(tool ?? "none") ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([tool, n]) => `${tool} ${pct([n / group.length])}`).join(", ") || "-";
}

export const COLUMNS: readonly Column[] = [
  ["Found", (g) => pct(values(g, "found"))],
  ["Surfaced", (g) => pct(values(g, "surfaced"))],
  ["Latest (n)", latestColumn],
  ["Stale only", (g) => values(g, "stale_only").filter(Boolean).length],
  ["Superseded only", (g) => values(g, "superseded_only").filter(Boolean).length],
  ["Calls to relevant", (g) => med(values(g, "calls_to_relevant"))],
  ["Seconds to relevant", (g) => med(values(g, "secs_to_relevant"))],
  ["Waste", (g) => med(values(g, "waste"))],
  ["First search", mix],
  ["Right tool", (g) => pct(values(g, "routed"))],
];
