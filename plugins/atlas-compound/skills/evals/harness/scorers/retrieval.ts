// Score a lookup in a folder of notes: which notes the answer cites, whether it states the current
// fact, and the steps to the first relevant note. No judge.
import { parsePy } from "../../../setup/tools/pyjson.ts";
import { type Call, classify, type Data, isObject, READ_TOOLS } from "../agents.ts";
import { joinPure, normpath, pure, pureParts, relativeTo } from "../paths.ts";
import { shlexSplit } from "../shlex.ts";
import { type Column, type Context, med, type Metrics, pct } from "./common.ts";
import { pyRegExp } from "./pyre.ts";

const SEARCH = ["qmd_query", "qmd_search", "grep", "obsidian"];
const EXPECT = ["must_find", "may_find", "current_fact", "stale_facts", "superseded"];
const FACTS = ["current_fact", "stale_facts"]; // expectations that are regular expressions

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

export function normalize(text: string, workspace: string): string {
  return text.replaceAll(workspace.replace(/\/+$/, "") + "/", "").replace(/\.md(?![\p{L}\p{N}_])/gu, "");
}

export function matches(path: string, text: string): boolean {
  if (path.endsWith("/")) return new RegExp(escape(path) + String.raw`[^\s/)"'\]}]`).test(text);
  return text.includes(path);
}

// The notes a read opens, from its arguments: quoted paths, and a shell's explicit cd.
export function openedNotes(call: Call, workspace: string): string[] {
  let cwd = workspace;
  let words: unknown[];
  if (READ_TOOLS.includes(call.tool.toLowerCase())) {
    let args: unknown;
    try {
      args = parsePy(call.input);
    } catch {
      return [];
    }
    // Claude Code, Grok and Antigravity name the file in these arguments.
    words = [isObject(args) ? args.file_path || args.target_file || args.Path || "" : ""];
  } else {
    try {
      words = shlexSplit(call.input);
    } catch {
      return [];
    }
  }
  const found: string[] = [];
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    if (typeof word !== "string") continue;
    const next = words[i + 1];
    if (word === "cd" && typeof next === "string") cwd = joinPure(cwd, next);
    let root = cwd;
    if (word.startsWith("qmd://")) {
      const rest = word.slice(6);
      word = rest.includes("/") ? rest.slice(rest.indexOf("/") + 1) : "";
      root = workspace;
    }
    if (word.endsWith(".md")) {
      const rel = relativeTo(normpath(joinPure(root, word)), pure(workspace));
      if (rel !== undefined) {
        const parts = pureParts(rel);
        if (parts.at(-1) !== "SKILL.md" && !parts.includes("skills")) found.push(rel);
      }
    }
  }
  return found;
}

// `expect`, or the same keys at the top of the case as the first harness wrote them.
export function expectation(testCase: Data): Data {
  if (isObject(testCase.expect)) return testCase.expect;
  return Object.fromEntries(EXPECT.filter((key) => key in testCase).map((key) => [key, testCase[key]]));
}

const fact = (text: unknown) => pyRegExp(String(text)); // Python's `re` meaning, case ignored (pyre.ts)

// A case this scorer can grade: its facts are patterns that compile.
export function validate(testCase: Data): void {
  const expect = expectation(testCase);
  for (const key of FACTS) {
    for (const text of key === "current_fact" ? [expect[key]].filter(Boolean) : (expect[key] ?? [])) {
      try {
        fact(text);
      } catch (error) {
        throw new Error(`Case ${testCase.id}: \`${key}\` holds ${JSON.stringify(text)}, which is no regular expression (${error instanceof Error ? error.message : error})`);
      }
    }
  }
}

// What the run must give this scorer: the folder the agents searched.
export function needs(context: Context): void {
  if (context.workspace === null || context.workspace === undefined) {
    throw new Error("The retrieval scorer needs the folder the agents searched: pass --workspace");
  }
}

export function metrics(record: Data, meta: Data, testCase: Data, workspace: string): Data {
  const expect = expectation(testCase);
  const must: string[] = (expect.must_find ?? []).map((p: string) => normalize(p, workspace));
  if (!must.length) throw new Error(`Empty must_find in ${testCase.id}`);
  const allowed = [...must, ...(expect.may_find ?? []).map((p: string) => normalize(p, workspace))];
  const old: string[] = (expect.superseded ?? []).map((p: string) => normalize(p, workspace));
  const answer: string = record.answer;
  const citations = normalize(answer, workspace);
  const seen = new Set<string>();
  const waste = new Set<string>();
  const kinds: Record<string, number> = {};
  const searches: string[] = [];
  let first: [number | null, number | null] = [null, null];
  let opened: [number | null, number | null] = [null, null];
  let n = 0;
  let openedOld = false;
  const calls: Call[] = record.calls;
  for (const call of calls) {
    const kind = classify(call);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    const input = normalize(call.input, workspace);
    const text = input + "\n" + normalize(call.output, workspace);
    const hits = must.filter((p) => matches(p, text));
    for (const hit of hits) seen.add(hit);
    if (kind === "skill") continue;
    n += 1;
    if (SEARCH.includes(kind)) searches.push(kind);
    if (hits.length) {
      // A path only in the output counts from when the result arrived, not when the call began;
      // calls can overlap, so keep the earliest time and the first call.
      const inInput = hits.some((p) => matches(p, input));
      const t = inInput ? call.t : ("t_end" in call ? call.t_end : call.t);
      if (first[0] === null) first = [n, t];
      else if (t !== null && (first[1] === null || t < first[1])) first = [first[0], t];
    }
    if (kind === "read" || kind === "qmd_get") {
      if (opened[0] === null && must.some((p) => matches(p, input))) opened = [n, call.t];
      openedOld ||= old.some((p) => matches(p, input));
      for (const note of openedNotes(call, workspace)) {
        if (!allowed.some((p) => matches(p, normalize(note, workspace)))) waste.add(note);
      }
    }
  }
  const current = expect.current_fact;
  const latest = current ? Number(fact(current).test(answer)) : null;
  const stale = (expect.stale_facts ?? []).some((p: string) => fact(p).test(answer));
  return {
    found: must.filter((p) => matches(p, citations)).length / must.length, surfaced: seen.size / must.length,
    latest, stale_only: Boolean(stale && !latest), superseded_only: openedOld && opened[0] === null,
    calls: n, secs: meta.secs, calls_to_relevant: first[0], secs_to_relevant: first[1],
    opened_calls: opened[0], opened_secs: opened[1], waste: waste.size, wasted_notes: [...waste].sort(),
    first_search: searches[0] ?? null, counts: kinds, research: Math.max(0, searches.length - 1),
    cost_usd: record.cost_usd, usage: record.usage,
  };
}

// A trial passes when every expected note is cited and the current fact, if the case has one, is in
// the answer.
export function score(record: Data, meta: Data, testCase: Data, context: Context): Metrics {
  needs(context);
  const m = metrics(record, meta, testCase, String(context.workspace));
  return { passed: m.found === 1 && (m.latest === null || m.latest === 1), ...m };
}

export function rank(m: Data): number[] {
  const secs = m.secs_to_relevant;
  return [m.found, m.latest || 0, secs !== null && secs !== undefined ? -secs : -Infinity];
}

export function flags(m: Data): string[] {
  return [...["stale_only", "superseded_only"].filter((k) => m[k]), ...(m.found < 1 ? ["found < 1"] : [])];
}

const values = (group: Data[], key: string) => group.map((m) => m[key]);

function latestColumn(group: Data[]): string {
  const latest = values(group, "latest");
  return `${pct(latest)} (${latest.filter((v) => v !== null && v !== undefined).length})`;
}

function mix(group: Data[]): string {
  const tools = values(group, "first_search");
  return [["qmd_query", "qmd_search"], ["grep"], ["obsidian"]].map((types) => pct(tools.map((t) => types.includes(t)))).join(" / ");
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
  ["First QMD / grep / Obsidian", mix],
];
