// What every scorer shares: the shape of a scorer and the numbers each one reports.
//
//     score(record, meta, case, context) → { passed: boolean, ...metrics }
//
//     record   the parsed trial (answer, calls, usage, cost_usd), as agents.ts parse() returns it
//     meta     the trial's meta (agent, version, case, rep, secs, status)
//     case     the case as the cases file states it
//     context  { workspace: the folder the agents worked on or null, files: the paths left in the trial's working folder }
//
// Only `passed` decides. Everything else is reported. To add a scorer: write scorers/<name>.ts with
// that function and add it to SCORERS in scorers/index.ts. A module may also export:
//
//     rank(metrics)     the list a trial-level pair is compared on (default: [passed])
//     COLUMNS           extra columns of the report's tables: [title, function of a list of metrics]
//     flags(metrics)    what the report's Flags table says about a trial (default: nothing)
//     validate(case)    throw for a case this scorer cannot grade (checked when the suite loads)
//     needs(context)    throw when the run lacks what this scorer needs (checked before the first trial)
import { type Data } from "../agents.ts";
import { general, percent } from "../format.ts";

export type Metrics = Data & { passed: boolean };
export type Context = { workspace: string | null; files?: string[] };
export type Column = [title: string, value: (group: Data[]) => unknown];
export type Scorer = {
  score: (record: Data, meta: Data, testCase: Data, context: Context) => Metrics;
  rank?: (metrics: Data) => number[];
  COLUMNS: readonly Column[];
  flags?: (metrics: Data) => string[];
  validate?: (testCase: Data) => void;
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
