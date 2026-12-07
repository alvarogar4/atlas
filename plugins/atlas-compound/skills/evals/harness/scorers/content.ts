// Score what a skill or other plugin content made the agent do, with code graders only. Each grader
// is binary and a trial passes when every grader its case names passes.
import { type Call, classify, type Data, loadsSkill, succeeded } from "../agents.ts";
import { type Column, type Context, type Metrics, steps } from "./common.ts";

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
const PATTERNS = ["answer_matches", "answer_excludes"]; // graders whose operands are regular expressions

// A grader's pattern as it runs on the answer: a JavaScript regular expression, case ignored.
function pattern(testCase: Data, grader: string, text: string): RegExp {
  try {
    return new RegExp(text, "iu");
  } catch (error) {
    throw new Error(`Case ${testCase.id}: \`${grader}\` holds ${JSON.stringify(text)}, which is no regular expression (${error instanceof Error ? error.message : error})`);
  }
}

// A shell-style pattern: `*` matches any run of characters, a slash included, `?` one character, and
// `[...]` (or `[!...]`) a class.
function glob(text: string): RegExp {
  const out = text.replace(/\[!?[^\]]*\]|[*?]|[^*?[]+|\[/gu, (part) => {
    if (part === "*") return "[\\s\\S]*";
    if (part === "?") return "[\\s\\S]";
    if (part.length > 1 && part.startsWith("[")) return part.startsWith("[!") ? `[^${part.slice(2)}` : part;
    return part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  });
  return new RegExp(`^(?:${out})$`, "u");
}

type Grader = (value: unknown) => boolean;

function graders(record: Data, files: string[], testCase: Data): [string[], Record<string, Grader>] {
  const answer: string = record.answer;
  const calls: Call[] = record.calls;
  const kinds = calls.map(classify);
  const names = new Set(calls.map((c) => c.tool.toLowerCase()));
  const used = (tool: unknown) => kinds.includes(String(tool).toLowerCase()) || names.has(String(tool).toLowerCase());
  // The skill tool, or a read of the skill's SKILL.md that succeeded. Naming the path is no load.
  const loaded = (skill: unknown) => calls.some((c) => loadsSkill(c, String(skill)) && succeeded(c));
  const exists = (text: unknown) => files.some((f) => glob(String(text)).test(f));
  const found = (grader: string, text: unknown) => pattern(testCase, grader, String(text)).test(answer);
  return [kinds, {
    answer_matches: (v) => list(v).every((p) => found("answer_matches", p)),
    answer_excludes: (v) => !list(v).some((p) => found("answer_excludes", p)),
    skill_loaded: (v) => list(v).every(loaded),
    skill_not_loaded: (v) => !list(v).some(loaded),
    tools_used: (v) => list(v).every(used),
    tools_not_used: (v) => !list(v).some(used),
    files_exist: (v) => list(v).every(exists),
    files_absent: (v) => !list(v).some(exists),
    max_calls: (v) => kinds.filter((k) => k !== "skill").length <= Number(v),
  }];
}

export const GRADERS = Object.keys(graders({ answer: "", calls: [] }, [], {})[1]);

// A case this scorer can grade: at least one known grader, something for each to check (an empty
// list would pass every answer), and patterns that compile.
export function validate(testCase: Data): void {
  const expect = testCase.expect;
  if (typeof expect !== "object" || expect === null || Array.isArray(expect) || !Object.keys(expect).length) {
    throw new Error(`Case ${testCase.id} has no \`expect\`: name at least one grader`);
  }
  const unknown = Object.keys(expect).filter((name) => !GRADERS.includes(name)).sort();
  if (unknown.length) throw new Error(`Case ${testCase.id}: unknown grader ${unknown.join(", ")}; this scorer has ${GRADERS.join(", ")}`);
  for (const [name, value] of Object.entries(expect)) {
    const sound = name === "max_calls"
      ? Number.isInteger(value) && Number(value) >= 0
      : list(value).length > 0 && list(value).every((v) => typeof v === "string" && v !== "");
    if (!sound) {
      throw new Error(`Case ${testCase.id}: \`${name}\` has nothing to check: give it `
        + (name === "max_calls" ? "a number of calls" : "at least one non-empty string"));
    }
    if (PATTERNS.includes(name)) for (const text of list(value)) pattern(testCase, name, String(text));
  }
}

export function score(record: Data, meta: Data, testCase: Data, context: Context): Metrics {
  validate(testCase);
  const [kinds, graded] = graders(record, context.files ?? [], testCase);
  const verdicts = Object.fromEntries(Object.entries(testCase.expect).map(([name, value]) => [name, Boolean(graded[name](value))]));
  const failed = Object.keys(verdicts).filter((name) => !verdicts[name]).sort();
  return { passed: !failed.length, graders: verdicts, failed, ...steps(record, meta, kinds) };
}

export function flags(metrics: Data): string[] {
  return metrics.failed;
}

export const COLUMNS: readonly Column[] = [];
