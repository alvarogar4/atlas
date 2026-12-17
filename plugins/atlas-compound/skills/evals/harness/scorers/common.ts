// What every scorer shares: the shape of a scorer (reference/cases.md, "Add a scorer", says what each
// part does) and the numbers each one reports. Only `passed` decides. Everything else is reported.
import { type Data, type Toolkit } from "../agents.ts";

// Numbers and values as the reports print them: at most `precision` significant digits, "-" for no value.
export const percent = (value: number, decimals: number): string => `${(value * 100).toFixed(decimals)}%`;
export const general = (value: number, precision = 6): string => String(Number(value.toPrecision(precision)));
export const cell = (value: unknown): string => (value === null || value === undefined ? "-" : String(value));

// A grader's pattern as it runs: a JavaScript regular expression, case ignored. One that does not
// compile names its case and key.
export function regex(testCase: Data, key: string, text: unknown): RegExp {
  try {
    return new RegExp(String(text), "iu");
  } catch (error) {
    throw new Error(`Case ${testCase.id}: \`${key}\` holds ${JSON.stringify(text)}, which is no regular expression (${error instanceof Error ? error.message : error})`);
  }
}

export type Metrics = Data & { passed: boolean };
export type Context = { workspace: string | null; files?: string[]; tools?: Toolkit }; // tools: the suite's, with the run's program paths
export type Column = [title: string, value: (group: Data[]) => unknown];
export type Scorer = {
  score: (record: Data, meta: Data, testCase: Data, context: Context) => Metrics;
  rank?: (metrics: Data) => number[];
  COLUMNS: readonly Column[];
  flags?: (metrics: Data) => string[];
  validate?: (testCase: Data, tools: Toolkit) => void;
  needs?: (context: Context) => void;
};

// What a trial cost: reported by every scorer, never part of pass or fail. Loading a skill is not
// counted as a call.
export function steps(record: Data, meta: Data, kinds: string[]): Data {
  const counts: Record<string, number> = {};
  for (const kind of kinds) counts[kind] = (counts[kind] ?? 0) + 1;
  return { calls: kinds.filter((k) => k !== "skill").length, secs: meta.secs, counts, cost_usd: record.cost_usd, usage: record.usage };
}

const present = (values: Iterable<unknown>): number[] => Array.from(values).filter((v) => v !== null && v !== undefined).map(Number);

// The mean as a percentage with one decimal, "-" when there is no value.
export function pct(values: Iterable<unknown>): string {
  const found = present(values);
  return found.length ? percent(found.reduce((sum, x) => sum + x, 0) / found.length, 1) : "-";
}

// The median, "-" when there is no value.
export function med(values: Iterable<unknown>): string {
  const found = present(values).sort((a, b) => a - b);
  if (!found.length) return "-";
  const middle = Math.floor(found.length / 2);
  return general(found.length % 2 ? found[middle] : (found[middle - 1] + found[middle]) / 2);
}
