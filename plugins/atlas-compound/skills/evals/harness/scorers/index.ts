// The scorers, picked by the suite's `scorer` name (scorers/common.ts says what one is).
import * as content from "./content.ts";
import { type Data } from "../agents.ts";
import { type Scorer } from "./common.ts";
import * as retrieval from "./retrieval.ts";

const SCORERS: Record<string, Scorer> = { retrieval, content };
export const NAMES = Object.keys(SCORERS);

export function get(name: unknown): Scorer {
  const found = typeof name === "string" && Object.hasOwn(SCORERS, name) ? SCORERS[name] : undefined;
  if (!found) throw new Error(`Unknown scorer ${typeof name === "string" ? `'${name}'` : String(name)}: this harness has ${NAMES.join(", ")}`);
  return found;
}

export function rank(module: Scorer, metrics: Data): number[] {
  return module.rank ? module.rank(metrics) : [Number(Boolean(metrics.passed))];
}
