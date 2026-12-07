// Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.
//
//   query.ts "SELECT agent, count(*) FROM sessions GROUP BY ALL"   a table (the default)
//   query.ts --json "SELECT ..."        the rows as JSON             --csv: as CSV
//   query.ts -                          the SQL comes from stdin
//   query.ts --since 2030-01 "..."      read the log from that month on (a large log loads faster)
//   query.ts --paths                    what is read: folders, files, machines, view files (JSON)
//   query.ts --no-views "..."           load no view file of a plugin or of your own
//   query.ts --timeout 600 "..."        stop DuckDB after that many seconds (default 300)
//
// Run it as `bun --no-env-file --config=/dev/null query.ts ...`. Every call starts DuckDB in memory,
// loads the files that are there at that moment and throws the database away: there is no database
// file to keep, so nothing to lock and nothing to rebuild when another machine's files are copied in.
// Once the tables are loaded DuckDB is locked: the SQL cannot read or write a file, load an
// extension, run a shell command or reach the network. The SQL goes to DuckDB on its standard input,
// never as an argument. What a query writes is a private work folder in the temp folder (the tables'
// rows, DuckDB's own home and temp files), removed when it ends. DuckDB is stopped when the query
// ends, after --timeout seconds, and on SIGINT, SIGTERM or SIGHUP. Nothing leaves this computer. The
// tables and views are described in ../reference/schema.md, and so are the views a plugin or you can
// add, loaded after the lock.
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Subprocess } from "bun";
import { SECRET_KEY } from "../../evals/harness/agents.ts";
import {
  catalog, ConfigError, configPath, dataDir, evalRoots, logRoot, MACHINE, machine, plugins, privateDirs, repos,
} from "../../setup/tools/config.ts";
import { parsePy } from "../../setup/tools/pyjson.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";

const PROG = "query.ts";
const MONTH = /^[0-9]{4}-[0-9]{2}$/;
const STAMP = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,9})?)?(Z|[+-]([0-9]{2})(?::?([0-9]{2}))?)?)?$/;
const INSTALL = "DuckDB is not installed. Install it: `brew install duckdb` on macOS, the installer from https://duckdb.org elsewhere.";
export const QUERY_SECONDS = 300; // the query's own DuckDB run: past it, DuckDB is stopped (--timeout changes it)
export const CHECK_SECONDS = 20; // the run that reads the lock
export const PARTIAL = "the run is left out of eval_trials and eval_pairs";

// Input files left out of this query (reason → [count, one of them]) and what was not loaded of the
// view files: both said on stderr at the end.
export const SKIPPED = new Map<string, [number, string]>();
export const NOTES: string[] = [];

export const lit = (text: unknown) => `'${String(text).replaceAll("'", "''")}'`; // a SQL string literal
export const name = (text: unknown) => `"${String(text).replaceAll('"', '""')}"`; // a SQL identifier

type Columns = readonly (readonly [string, string])[];
type Row = Record<string, unknown>;

// One log record, field by field (../reference/schema.md). The same list makes the empty table and
// tells DuckDB how to read the files, so a query never depends on which fields a log has.
export const EVENTS: Columns = [
  ["v", "INTEGER"], ["ts", "TIMESTAMPTZ"], ["machine", "VARCHAR"], ["agent", "VARCHAR"], ["session", "VARCHAR"],
  ["event", "VARCHAR"], ["cwd", "VARCHAR"], ["repo", "VARCHAR"], ["model", "VARCHAR"],
  ["source", "VARCHAR"], ["reason", "VARCHAR"], ["tokens_in", "BIGINT"], ["tokens_cached", "BIGINT"],
  ["tokens_out", "BIGINT"], ["cost_usd", "DOUBLE"], ["prompt", "VARCHAR"], ["prompt_chars", "BIGINT"],
  ["command", "VARCHAR"], ["tool", "VARCHAR"], ["tool_class", "VARCHAR"], ["tool_use_id", "VARCHAR"], ["ok", "BOOLEAN"],
  ["exit", "BIGINT"], ["error", "VARCHAR"], ["error_chars", "BIGINT"], ["interrupted", "BOOLEAN"], ["duration_ms", "BIGINT"], ["skill", "VARCHAR"],
  ["subagent_type", "VARCHAR"], ["sub_id", "VARCHAR"], ["sub_model", "VARCHAR"], ["sub_tokens", "BIGINT"],
  ["sub_tool_calls", "BIGINT"], ["sub_duration_ms", "BIGINT"], ["in_subagent", "BOOLEAN"], ["agent_id", "VARCHAR"],
  ["agent_type", "VARCHAR"], ["args", "JSON"],
  ["lookup", 'STRUCT(kind VARCHAR, tool VARCHAR, query VARCHAR, paths VARCHAR[], hits BIGINT, "exit" BIGINT)[]'],
  ["cut", "BOOLEAN"], ["instructions", "STRUCT(kind VARCHAR, path VARCHAR, bytes BIGINT, sha VARCHAR)[]"],
];

// The other tables: the columns each one always has. A file may carry more (a scorer's metrics, a new
// manifest field): each extra key becomes a column of its own, so it never breaks a query.
const RUNS: Columns = [["run_id", "VARCHAR"], ["machine", "VARCHAR"], ["plugin", "VARCHAR"], ["suite", "VARCHAR"], ["scorer", "VARCHAR"],
  ["status", "VARCHAR"], ["complete", "BOOLEAN"], ["started", "TIMESTAMPTZ"], ["ended", "TIMESTAMPTZ"],
  ["loaded", "BOOLEAN"], ["versions", "JSON"], ["agents", "JSON"], ["place", "VARCHAR"], ["folder", "VARCHAR"]];
const TRIALS: Columns = [["run_id", "VARCHAR"], ["machine", "VARCHAR"], ["plugin", "VARCHAR"], ["suite", "VARCHAR"], ["agent", "VARCHAR"],
  ["model", "VARCHAR"], ["version", "VARCHAR"], ["case_id", "VARCHAR"], ["kind", "VARCHAR"], ["split", "VARCHAR"],
  ["rep", "BIGINT"], ["status", "VARCHAR"], ["secs", "DOUBLE"], ["passed", "BOOLEAN"], ["complete", "BOOLEAN"],
  ["loaded", "BOOLEAN"], ["folder", "VARCHAR"]];
const PAIRS: Columns = [["run_id", "VARCHAR"], ["machine", "VARCHAR"], ["plugin", "VARCHAR"], ["suite", "VARCHAR"], ["level", "VARCHAR"],
  ["agent", "VARCHAR"], ["case_id", "VARCHAR"], ["rep", "BIGINT"], ["a", "VARCHAR"], ["b", "VARCHAR"],
  ["winner", "VARCHAR"], ["complete", "BOOLEAN"], ["loaded", "BOOLEAN"], ["folder", "VARCHAR"]];
export const FEEDBACK: Columns = [["id", "VARCHAR"], ["date", "DATE"], ["created", "TIMESTAMPTZ"], ["machine", "VARCHAR"], ["agent", "VARCHAR"],
  ["plugin", "VARCHAR"], ["repo", "VARCHAR"], ["category", "VARCHAR"], ["status", "VARCHAR"], ["title", "VARCHAR"], ["issue", "BIGINT"],
  ["issue_url", "VARCHAR"], ["pr", "VARCHAR"], ["applied", "TIMESTAMPTZ"], ["dismissed", "TIMESTAMPTZ"],
  ["reason", "VARCHAR"], ["session", "VARCHAR"], ["filename", "VARCHAR"]];
const SKILLS: Columns = [["plugin", "VARCHAR"], ["skill", "VARCHAR"]];

// A shell command that prints a skill's SKILL.md, the skill's name its group (the skill_loads view).
const SHELL_READ = String.raw`^\s*(?:(?:\S*/)?(?:bash|sh|zsh)\s+-\w*c\s+['"])?(?:cd\s+\S+\s*&&\s*)?(?:cat|bat|head|tail|nl|less|more|sed)\s`
  + String.raw`(?:[^;&|<>#]*\s)?['"]?(?:[^\s'";&|<>=]*/)?skills/([A-Za-z0-9][\w.-]*)/SKILL\.md(?:['"]|\s|[|;&<>]|$)`;

export const VIEWS = readFileSync(new URL("./views.sql", import.meta.url), "utf8")
  .replaceAll("$$SHELL_READ$$", () => lit(SHELL_READ));

// The session line of an entry's private part, as the feedback tool reads it; the issue text that
// follows the marker is not the entry's own record.
const SESSION = /^[\s\x1c-\x1f\x85>*-]*session id[*\s\x1c-\x1f\x85]*:[*\s\x1c-\x1f\x85]*`?([A-Za-z0-9][\p{L}\p{N}_.:-]{5,127})`?[\s\x1c-\x1f\x85]*$/imuy;
const AGENT = /^[\s\x1c-\x1f\x85>*-]*agent[*\s\x1c-\x1f\x85]*:[*\s\x1c-\x1f\x85]*(.+?)[\s\x1c-\x1f\x85]*$/imuy; // `- Agent: Claude Code`
const ISSUE_PART = "<!-- issue-body:begin -->";
const RENAMED = new Map([["wrong-approach", "wrong-pattern"], ["skipped-step", "missing-check"]]); // older category names

// What DuckDB runs to lock itself. DuckDB 2.0's .safe_mode locks the configuration; an older one
// (1.3.2) leaves it open, and a `SET lock_configuration` after a lock that holds is an error. So every
// query first reads the lock after LOCK in a throwaway run (probeLock), and unless it reads `true`, a
// line that closes it is added for the runs after.
export const LOCK = "SET enable_external_access=false;\n.safe_mode\n";
const CLOSE = "SET lock_configuration=true;\n";

export class Stop extends Error {
  constructor(message: string, readonly status = 2) {
    super(message);
  }
}

class Late extends Error {}


const isObject = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const own = (row: Row, key: string) => (Object.hasOwn(row, key) ? row[key] : undefined);
const setDefault = (row: Row, key: string, value: unknown) => {
  if (!Object.hasOwn(row, key)) row[key] = value;
};
const byCodePoint = (a: string, b: string) => {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
};

// --- what there is to read -------------------------------------------------------------------

// Leave one input file out of this query, and say so at the end (one bad file never stops a query).
export function skip(path: string, reason: string): void {
  const seen = SKIPPED.get(reason);
  if (seen) seen[0] += 1;
  else SKIPPED.set(reason, [1, path]);
}

function kind(path: string): "dir" | "other" | undefined {
  try {
    return statSync(path).isDirectory() ? "dir" : "other";
  } catch {
    return undefined;
  }
}

// The names in a folder, sorted; [] when it cannot be listed.
function names(folder: string): string[] {
  try {
    return readdirSync(folder).sort(byCodePoint);
  } catch {
    return [];
  }
}

// Python's Path.glob() for `*/.../*<suffix>` or `*/.../<name>`: `depth` folders of any name, then a
// last part (any kind of file, a folder too). Sorted by folder, then name.
function glob(folder: string, depth: number, last: (name: string) => boolean): string[] {
  if (depth === 0) return names(folder).filter(last).map((n) => join(folder, n));
  return names(folder).filter((n) => kind(join(folder, n)) === "dir").flatMap((n) => glob(join(folder, n), depth - 1, last));
}

// [machine, month, file name, bytes] for every session file of the log, in machine and month folders
// named the way the hook names them.
export function logFiles(logs: string, since?: string): [string, string, string, number][] {
  const found: [string, string, string, number][] = [];
  for (const path of glob(logs, 2, (n) => n.endsWith(".jsonl"))) {
    const month = basename(dirname(path)), tag = basename(dirname(dirname(path)));
    if (!MACHINE.test(tag) || !MONTH.test(month) || (since !== undefined && month < since)) continue;
    try {
      const stat = statSync(path);
      if (!stat.isDirectory()) found.push([tag, month, basename(path), stat.size]);
    } catch {
      // gone, or a link to nothing: not a file of the log
    }
  }
  return found;
}

export type EvalPlace = { plugin: string | null; place: string; folder: string; depth: number; runs?: number; complete?: number; unreadable?: number; not_loaded?: number };
export type FeedbackPlace = { plugin: string | null; folder: string; entries?: number };
export type Found = {
  config: string; machine: string; data: string; logRoot: string; logs: string;
  evals: EvalPlace[]; feedback: FeedbackPlace[]; plugins: Map<string, string>;
};

// Every folder the tables are built from, whether it exists yet or not.
export function sources(): Found {
  try {
    const data = dataDir(false, undefined, false);
    const logs = logRoot(false); // where the log hook writes: it reads the file only, and never a checkout's folder
    const sourcesOf = plugins();
    const roots = repos();
    const tag = machine(false); // as the log hook reads it: an ATLAS_MACHINE exported in a shell is not this machine's tag
    // Runs sit in the private folder of the checkout they measured: every checkout that lists a plugin
    // is read, with the folder from before it was configured, the state folder's runs of a --repo no
    // line names, and the data folder's runs of a plugin with no configured source (one folder
    // deeper): the list the eval writer and its resume use too (an exported value counts).
    const evals = evalRoots().map(([plugin, folder]) => ({ plugin, place: plugin ? "plugin" : "data", folder, depth: plugin ? 2 : 3 }));
    // Entries sit in the private folders of each checkout: about the checkout as a whole in its own
    // folder, about a plugin in the plugin's, for every checkout that lists it (the feedback tool may
    // write to any of them). Two checkouts with one folder name share it: listed once.
    const owners = new Map<string, string | null>();
    for (const root of roots) for (const folder of privateDirs(root, null, ["feedback"])) owners.set(folder, null);
    for (const root of roots) {
      for (const plugin of [...catalog(root).keys()].sort(byCodePoint)) {
        for (const folder of privateDirs(root, plugin, ["feedback"])) owners.set(folder, plugin);
      }
    }
    return {
      config: configPath(), machine: tag, data, logRoot: logs, logs: join(logs, "logs"), evals,
      feedback: [...owners].map(([folder, plugin]) => ({ plugin, folder })),
      plugins: new Map([...sourcesOf].sort(([a], [b]) => byCodePoint(a, b)).map(([plugin, [source]]) => [plugin, source])),
    };
  } catch (error) {
    if (error instanceof ConfigError) throw new Stop(`The Atlas config cannot be used: ${error.message}`);
    throw error;
  }
}

// The text of an input file as Python's read_text() gives it (bad bytes replaced, every line end a
// \n), or undefined when it cannot be read: left out, and said so.
export function readText(path: string, what: string, strict = false): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: strict, ignoreBOM: true }).decode(readFileSync(path));
    return text.replace(/\r\n?/g, "\n");
  } catch {
    if (!strict) skip(path, `${what}: cannot be read`);
    return undefined;
  }
}

// JSON with Python's numbers: a whole number written without a point or an exponent is an integer (a
// bigint here, exact at any size), any other number a float, NaN and Infinity included.
export function parseJson(text: string): unknown {
  return parsePy(text, (_key, value, context?: { source?: string }) =>
    typeof value === "number" && context?.source !== undefined && /^-?[0-9]+$/.test(context.source) ? BigInt(context.source) : value);
}

// [the objects of a JSON Lines file, whether all of it was read]. A file that is missing (said only
// when `needed`: a run still going has none yet), cannot be read or has a line that is not a JSON
// object is not whole, and said so. A blank line is no row.
function jsonLines(path: string, needed: boolean): [Row[], boolean] {
  if (kind(path) === undefined) {
    if (needed) skip(path, `derived file of an eval run marked complete: missing, so ${PARTIAL}`);
    return [[], false];
  }
  const text = readText(path, "derived file of an eval run");
  if (text === undefined) return [[], false];
  const rows: Row[] = [];
  let bad = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let row: unknown;
    try {
      row = parseJson(line);
    } catch {
      row = undefined;
    }
    if (isObject(row)) rows.push(row);
    else bad += 1;
  }
  if (bad) skip(path, `derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}`);
  return [rows, !bad];
}

// Every text of a value, at any depth, keys too, with credentials redacted as the feedback rows are,
// and a string or number under a key named like a credential (`password`, `api_key`) masked whole,
// as the eval harness masks it when it writes. A key that is written like another one (redacted, a
// lone surrogate as `?`) gets ` (2)`, ` (3)`…, given in the order of what the keys are written as,
// then of the keys as they were: each keeps its value, and the same keys get the same names in every
// row, whatever their order there. The row keeps its order.
function redacted(value: unknown): unknown {
  if (typeof value === "string") return redact(value, false);
  if (Array.isArray(value)) return value.map(redacted);
  if (!isObject(value)) return value;
  const used = new Set<string>();
  const names = new Map<string, string>();
  const keys = Object.keys(value).map((k) => [k, redact(lone(k), false)]).sort(([a, x], [b, y]) => byCodePoint(x, y) || byCodePoint(a, b));
  for (const [k, key] of keys) {
    let free = key;
    for (let n = 2; used.has(free); n++) free = `${key} (${n})`;
    used.add(free);
    names.set(k, free);
  }
  const masked = (k: string, v: unknown) => SECRET_KEY.test(k) && ((typeof v === "string" && v !== "") || typeof v === "number" || typeof v === "bigint");
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [names.get(k), masked(k, v) ? MARK : redacted(v)]));
}

// [runs, trials, pairs] as rows, and per place what was found. A run is a folder with a manifest.json
// that parses; its trials and pairs carry the run's `complete` flag, and `loaded`: whether both
// derived files were there and read whole. Whose run it is (its machine and run id) comes from its
// folder, whatever a file says. Every text is read with credentials redacted.
export function evalRows(places: EvalPlace[]): [Row[], Row[], Row[]] {
  const runs: Row[] = [], trials: Row[] = [], pairs: Row[] = [];
  for (const place of places) {
    Object.assign(place, { runs: 0, complete: 0, unreadable: 0, not_loaded: 0 });
    if (kind(place.folder) !== "dir") continue;
    for (const path of glob(place.folder, place.depth, (n) => n === "manifest.json")) {
      const text = readText(path, "eval manifest");
      let manifest: unknown = null;
      try {
        if (text !== undefined) manifest = parseJson(text);
      } catch {
        manifest = [];
      }
      if (!isObject(manifest)) {
        if (manifest !== null) skip(path, "eval manifest: not a JSON object");
        place.unreadable! += 1;
        continue;
      }
      const folder = dirname(path);
      const complete = manifest.complete === true;
      const derived = {
        trials: jsonLines(join(folder, "derived", "trials.jsonl"), complete),
        pairs: jsonLines(join(folder, "derived", "pairs.jsonl"), complete),
      };
      const loaded = derived.trials[1] && derived.pairs[1];
      const owner = { run_id: basename(folder), machine: basename(dirname(folder)) };
      Object.assign(manifest, owner, { complete, loaded, place: place.place, folder });
      setDefault(manifest, "plugin", place.plugin || basename(dirname(dirname(folder))));
      runs.push(redacted(manifest) as Row);
      place.runs! += 1;
      place.complete! += Number(complete);
      place.not_loaded! += Number(!loaded);
      const models = isObject(manifest.agents) ? manifest.agents : {};
      for (const [rows, file] of [[trials, "trials"], [pairs, "pairs"]] as const) {
        for (const row of derived[file][0]) {
          for (const key of ["plugin", "suite"]) setDefault(row, key, own(manifest, key));
          Object.assign(row, owner, { complete, loaded, folder });
          setDefault(row, "case_id", own(row, "case")); // `case` is a word of SQL: the same value under a name that needs no quotes
          if (file === "trials" && (own(row, "model") ?? null) === null) { // the model the agent's CLI reported for the run
            const named = own(row, "agent");
            const agent = typeof named === "string" ? own(models, named) : undefined;
            row.model = isObject(agent) ? (own(agent, "model_id") || own(agent, "model")) ?? null : null;
          }
          rows.push(redacted(row) as Row);
        }
      }
    }
  }
  return [runs, trials, pairs];
}

// Python's str.splitlines(): every character it takes for a line end.
const splitLines = (text: string) => text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);

// The `key: value` lines between the first two `---` lines of an entry. Tolerant: a line that is not
// one is skipped, a quoted value loses its quotes.
export function frontMatter(text: string): Map<string, string> {
  const meta = new Map<string, string>();
  const lines = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n");
  if (!/^---[ \t]*$/.test(lines[0])) return meta;
  const end = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
  if (end < 0) return meta;
  for (const line of splitLines(lines.slice(1, end).join("\n"))) {
    const colon = line.indexOf(":");
    const key = line.slice(0, colon).trim();
    if (colon < 0 || !/^[A-Za-z_][\p{L}\p{N}_-]*$/u.test(key)) continue;
    let value = line.slice(colon + 1).trim();
    if (value.startsWith('"')) {
      try {
        value = String(JSON.parse(value));
      } catch {
        value = value.replace(/^"+|"+$/g, "");
      }
    } else if (value.length > 1 && value[0] === "'" && value.at(-1) === "'") value = value.slice(1, -1);
    meta.set(key, value);
  }
  return meta;
}

// The first match of a sticky pattern that starts a line, tried line by line: each try is short.
function lineMatch(pattern: RegExp, text: string): RegExpExecArray | null {
  for (let at = 0; at <= text.length;) {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found) return found;
    const next = text.indexOf("\n", at);
    if (next < 0) return null;
    at = next + 1;
  }
  return null;
}

// claude, codex, grok or antigravity from an entry's `Agent:` line, when it names one of them only.
export function harness(line: string | null | undefined): string | null {
  const named = ["claude", "codex", "grok", "antigravity"].filter((agent) => line && line.toLowerCase().includes(agent));
  return named.length === 1 ? named[0] : null;
}

// The issue's number: `issue_number`, else the `/issues/<n>` part of an older entry's `issue`
// address, or an `issue` that is a number.
export function issueNumber(meta: Map<string, string>): bigint | null {
  const issue = meta.get("issue") || "";
  let found: RegExpExecArray | null;
  if (meta.get("issue_number")) found = /[0-9]{1,18}/.exec(meta.get("issue_number")!);
  else if (issue.includes("://")) found = /\/issues\/([0-9]{1,18})(?![0-9])/.exec(issue);
  else found = /^\s*#?([0-9]{1,18})\s*$/.exec(issue);
  return found ? BigInt(found[1] ?? found[0]) : null;
}

// One row per feedback entry: <private folder>/feedback/<machine>/<file>.md, read from its front
// matter, every text of it with credentials redacted. The fields this depends on are listed in
// ../reference/schema.md.
export function feedbackRows(places: FeedbackPlace[]): Row[] {
  const rows: Row[] = [];
  for (const place of places) {
    place.entries = 0;
    if (kind(place.folder) !== "dir") continue;
    for (const path of glob(place.folder, 1, (n) => n.endsWith(".md"))) {
      const text = readText(path, "feedback entry");
      if (text === undefined) continue;
      const meta = frontMatter(text);
      const get = (key: string) => meta.get(key) || null;
      const ident = meta.get("id") || "";
      // <date>-<words of the title>-<id>: the id is not part of the title, when it is this entry's id
      const full = basename(path).replace(/\.md$/, "");
      const stem = ident && full.endsWith(`-${ident}`) ? full.slice(0, full.length - ident.length - 1) : full;
      const day = [meta.get("date"), meta.get("created"), basename(path)].map((v) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.exec(v || "")?.[0]).find(Boolean) ?? null;
      const mine = text.split(ISSUE_PART)[0];
      const session = lineMatch(SESSION, mine)?.[1];
      const issue = meta.get("issue") || "";
      const row: Row = {
        id: ident || null, date: day, created: get("created"), machine: basename(dirname(path)),
        agent: harness(lineMatch(AGENT, mine)?.[1]), plugin: get("plugin") || place.plugin,
        repo: get("repo"), category: RENAMED.get(meta.get("category") ?? "") ?? get("category"), status: get("status"),
        title: get("title") || stem, issue: issueNumber(meta),
        issue_url: get("issue_url") || (issue.includes("://") ? issue : null),
        pr: get("pr"), applied: get("applied"), dismissed: get("dismissed"),
        reason: get("reason"), session: session && !["not known", "unknown"].includes(session.toLowerCase()) ? session : null,
        filename: path,
      };
      // every text, as a person typed or pasted it: credentials redacted as the feedback tool redacts them
      for (const [key, value] of Object.entries(row)) if (typeof value === "string") row[key] = redact(value, false);
      rows.push(row);
      place.entries += 1;
    }
  }
  return rows;
}

function skillRows(sources: Map<string, string>): Row[] {
  return [...sources].flatMap(([plugin, source]) =>
    glob(join(source, "skills"), 1, (n) => n === "SKILL.md").map((path) => ({ plugin, skill: basename(dirname(path)) })));
}

// --- rows to tables --------------------------------------------------------------------------

// A finite number that fits a double (a bool is not one; a 400-digit integer is not either).
const number = (value: unknown) =>
  (typeof value === "number" && Number.isFinite(value)) || (typeof value === "bigint" && Number.isFinite(Number(value)));
const integer = (value: unknown) => typeof value === "bigint" && value > -(2n ** 63n) && value < 2n ** 63n;

// A date, or a date and a time, that exists on the calendar: DuckDB stops the whole load at a 30
// February.
export function moment(value: unknown): boolean {
  const m = typeof value === "string" ? STAMP.exec(value) : null;
  if (!m) return false;
  const [year, month, day] = [m[1], m[2], m[3]].map(Number);
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return false;
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6] ?? 0) > 59)) return false;
  return m[8] === undefined || (Number(m[8]) < 24 && Number(m[9] ?? 0) < 60);
}

// `value` when DuckDB can read it as `kind`, else null (one odd value must not stop a load).
export function fits(value: unknown, kind: string): unknown {
  if (kind === "JSON") return value ?? null;
  if (kind === "BOOLEAN") return typeof value === "boolean" ? value : null;
  if (kind === "BIGINT") return integer(value) ? value : null;
  if (kind === "DOUBLE") return number(value) ? value : null;
  if (kind === "TIMESTAMPTZ" || kind === "DATE") return moment(value) ? value : null;
  return typeof value === "string" ? value : null;
}

// The column type for a key that is not in a table's fixed columns, from the values it has.
export function extraKind(values: unknown[]): string {
  if (values.every((v) => typeof v === "string")) return "VARCHAR";
  if (values.every((v) => typeof v === "boolean")) return "BOOLEAN";
  if (values.every(integer)) return "BIGINT";
  if (values.every(number)) return "DOUBLE";
  return "JSON"; // lists, maps, and values that disagree
}

// A lone half of a surrogate pair, which no UTF-8 file can hold: written as `?`.
const lone = (text: string) => text.replace(/\p{Surrogate}/gu, "?");

// A value as JSON writes it, numbers as Python wrote them: no NaN or Infinity (null instead), a float
// with its point, an integer of any size exact.
function clean(value: unknown): unknown {
  if (typeof value === "number") return !Number.isFinite(value) ? null : Number.isInteger(value) && Math.abs(value) < 1e16 ? JSON.rawJSON(`${value}.0`) : value;
  if (typeof value === "bigint") return JSON.rawJSON(value.toString());
  if (typeof value === "string") return lone(value);
  if (Array.isArray(value)) return value.map(clean);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [lone(k), clean(v)]));
  return value;
}

// Python's str.isprintable(): no control, format, private, unassigned or separator character but a space.
const printable = (key: string) => /^(?:[^\p{C}\p{Z}]| )*$/u.test(key);
const fold = (key: string) => key.toUpperCase().toLowerCase();

// The SQL that makes table `title` from `rows`: the fixed columns, typed, then one column per other
// key. No rows, or `shape`: the same columns, empty.
export function table(title: string, fixed: Columns, rows: Row[], work: string, extras = true, shape = false): string {
  const columns = new Map(fixed);
  if (extras) {
    // DuckDB folds the case of a column's name: a key whose folded name is taken is skipped, and so is
    // an empty or unprintable one. One odd key in a result file would break every query.
    const taken = new Set([...columns.keys()].map(fold));
    const keys = new Set(rows.flatMap((row) => Object.keys(row)));
    for (const key of [...keys].sort(byCodePoint)) {
      const size = [...key].length;
      if (size === 0 || size > 64 || !printable(key) || taken.has(fold(key))) continue;
      taken.add(fold(key));
      columns.set(key, extraKind(rows.map((row) => own(row, key)).filter((v) => v !== undefined && v !== null)));
    }
  }
  if (!rows.length || shape) return `CREATE TABLE ${title} (${[...columns].map(([c, k]) => `${name(c)} ${k}`).join(", ")});\n`;
  const path = join(work, `${title}.jsonl`);
  const lines = rows.map((row) => JSON.stringify(Object.fromEntries([...columns].map(([c, k]) => [c, clean(fits(own(row, c), k))]))) + "\n");
  writeFileSync(path, lines.join(""));
  const spec = [...columns].map(([c, k]) => `${lit(c)}: ${lit(k)}`).join(", ");
  return `CREATE TABLE ${title} AS SELECT * FROM read_json(${lit(path)}, format='newline_delimited', columns={${spec}});\n`;
}

// An ISO 8601 time with this computer's offset, as Python's isoformat() writes one.
export function isoLocal(when: Date): string {
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  const offset = -when.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  return `${pad(when.getFullYear(), 4)}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}:`
    + `${pad(when.getSeconds())}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

// [the first month folder of the log to read, the moment `since` starts here]. The hook names a month
// folder after the record's time in UTC, and `since` is a month of this computer's time zone: east of
// UTC its first hours are in the folder of the month before, so that folder is read too, and the rows
// before the start are left out.
export function sinceBounds(since: string): [string, string] {
  const start = new Date(Number(since.slice(0, 4)), Number(since.slice(5, 7)) - 1, 1);
  return [start.toISOString().slice(0, 7), isoLocal(start)];
}

// The SQL that loads the log. DuckDB reads the files itself, each one named. A record's machine is
// the folder it sits in, whatever its `machine` field says. `shape`: the empty table only.
function eventsTable(found: Found, since: string | undefined, shape = false): string {
  const sql = `CREATE TABLE events (${EVENTS.map(([c, k]) => `${name(c)} ${k}`).join(", ")}, filename VARCHAR);\n`;
  const [first, start] = since ? sinceBounds(since) : [undefined, undefined];
  const files = shape ? [] : logFiles(found.logs, first);
  if (!files.length) return sql;
  const listed = files.map(([tag, month, file]) => lit(join(found.logs, tag, month, file))).join(", ");
  const spec = EVENTS.map(([c, k]) => `${lit(c)}: ${lit(k)}`).join(", ");
  return sql + "INSERT INTO events BY NAME SELECT * EXCLUDE (machine), split_part(filename, '/', -3) AS machine "
    + `FROM read_json([${listed}], format='newline_delimited', columns={${spec}}, ignore_errors=true, filename=true) `
    + "WHERE v IS NOT NULL AND ts IS NOT NULL AND event IS NOT NULL"
    + (start ? ` AND ts >= CAST(${lit(start)} AS TIMESTAMPTZ)` : "") + ";\n";
}

type Gathered = { runs: Row[]; trials: Row[]; pairs: Row[]; feedback: Row[]; skills: Row[] };

// The rows of every table but the log, read once for a query.
function gather(found: Found): Gathered {
  const [runs, trials, pairs] = evalRows(found.evals);
  return { runs, trials, pairs, feedback: feedbackRows(found.feedback), skills: skillRows(found.plugins) };
}

// Everything DuckDB runs before the user's SQL: load the tables, define the views, then close the
// doors (no file, no extension, no network, no shell command, and no way to change that back). The
// plugins' and personal views come after the lock, so they read only what is loaded.
function initSql(found: Found, rows: Gathered, since: string | undefined, work: string, lock: string, views: ViewPlace[] = []): string {
  return [
    "SET autoinstall_known_extensions=false;\nSET autoload_known_extensions=false;\n",
    `SET temp_directory=${lit(join(work, "tmp"))};\n`,
    eventsTable(found, since),
    table("eval_runs", RUNS, rows.runs, work),
    table("eval_trials_all", TRIALS, rows.trials, work),
    table("eval_pairs_all", PAIRS, rows.pairs, work),
    table("feedback", FEEDBACK, rows.feedback, work, false),
    table("plugin_skills", SKILLS, rows.skills, work, false),
    VIEWS,
    lock,
    viewsSql(views),
  ].join("");
}

// --- the views of plugins and your own -------------------------------------------------------
//
// A plugin may ship views in <its source>/.compound/views/*.sql, and you may keep your own in
// compound/views/*.sql beside the Atlas config file. Each folder's files run in a schema of the
// plugin's own (`personal` for yours), after DuckDB is locked, so they read only what is loaded.

type ViewPlace = { plugin: string | null; schema: string; folder: string; files: string[] };

const note = (text: string) => NOTES.push(`${PROG}: views: ${text}`);

// Whether a line of `text` starts with a dot (a command of the DuckDB shell), after any space. Read
// character by character, every line end of either language counted.
export function dotLine(text: string): boolean {
  let start = true;
  for (const ch of text) {
    if (ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029") start = true;
    else if (start && ch === ".") return true;
    else if (!/^[\s\x1c-\x1f\x85]$/u.test(ch)) start = false;
  }
  return false;
}

// Where view files are read from: each configured plugin's .compound/views/, in a schema named after
// the plugin (`-` becomes `_`), and yours, beside the config file, in `personal`.
export function viewPlaces(found: Found): ViewPlace[] {
  const places = [...found.plugins].map(([plugin, source]) => ({ plugin, schema: plugin.replaceAll("-", "_"), folder: join(source, ".compound", "views") }) as ViewPlace);
  places.push({ plugin: null, schema: "personal", folder: join(dirname(found.config), "compound", "views"), files: [] });
  for (const place of places) place.files = kind(place.folder) === "dir" ? glob(place.folder, 0, (n) => n.endsWith(".sql")) : [];
  return places;
}

// The view files, each folder's in its own schema. A file with a line that starts with a dot (a
// command of the DuckDB shell) is skipped, with a line on stderr.
function viewsSql(places: ViewPlace[]): string {
  const out: string[] = [];
  for (const place of places) {
    const texts: string[] = [];
    for (const path of place.files) {
      const text = readText(path, "view file", true);
      if (text === undefined) note(`${path}: skipped, it cannot be read as UTF-8 text`);
      else if (dotLine(text) || text.includes("\0")) note(`${path}: skipped, a line starts with a dot (a command of the DuckDB shell)`);
      else texts.push(text.trimEnd() + "\n;\n"); // the file may end in a `--` comment
    }
    if (texts.length) out.push(`CREATE SCHEMA IF NOT EXISTS ${name(place.schema)};\nUSE ${name(place.schema)};\n` + texts.join(""));
  }
  return out.join("") + (out.length ? "USE memory.main;\n" : "");
}

// --- running DuckDB --------------------------------------------------------------------------

function duckdbPath(): string {
  const found = Bun.which("duckdb");
  if (!found) throw new Stop(INSTALL, 3);
  return found;
}

// What DuckDB gets of the environment: enough to find its way and to show times in the user's zone.
// Its home and its temp folder are the query's own work folder, so whatever DuckDB keeps for itself
// goes where the query cleans up.
export function childEnv(work: string): Record<string, string> {
  const kept = ["PATH", "TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM"].filter((key) => process.env[key] !== undefined);
  return { ...Object.fromEntries(kept.map((key) => [key, process.env[key]!])), HOME: work, TMPDIR: join(work, "tmp") };
}

// The DuckDB running now, the signal that is ending the query, and what to do then.
let running: Subprocess | undefined;
let ending = 0;
let onEnd: (() => void) | undefined;

// [exit status, stdout, stderr] of DuckDB run as `argv`, with `sql` on its input. Past `seconds` it
// is killed and Late is thrown; a signal that ends the query kills it, and its handler ends the rest.
async function duckdb(argv: string[], sql: string, work: string, seconds: number): Promise<[number, string, string]> {
  const child = Bun.spawn(argv, { cwd: work, env: childEnv(work), stdin: new TextEncoder().encode(sql), stdout: "pipe", stderr: "pipe" });
  running = child;
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    child.kill("SIGKILL");
  }, Math.min(seconds * 1000, 2 ** 31 - 1));
  const text = (stream: ReadableStream<Uint8Array>) => new Response(stream).arrayBuffer().then((b) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b));
  try {
    const [out, err] = await Promise.all([text(child.stdout), text(child.stderr)]);
    await child.exited;
    if (ending) await new Promise(() => {}); // the signal's handler exits
    if (late) throw new Late();
    const signal = child.signalCode ? constants.signals[child.signalCode] : 0;
    return [child.exitCode ?? 128 + signal, out, err];
  } finally {
    clearTimeout(timer);
    running = undefined;
  }
}

// A signal that ends the query: DuckDB is killed and waited for, then the cleanup runs, then the
// tool ends with 128 + the signal's number.
function ended(signal: NodeJS.Signals, number: number): void {
  if (ending) return;
  ending = number;
  const child = running;
  child?.kill("SIGKILL");
  void (async () => {
    await child?.exited;
    onEnd?.();
    process.exit(128 + number);
  })();
}

const SIGNALS: [NodeJS.Signals, number][] = [["SIGINT", 2], ["SIGTERM", 15], ["SIGHUP", 1]];
const handlers = SIGNALS.map(([signal, number]) => [signal, () => ended(signal, number)] as const);

// DuckDB's messages without the lines it adds about itself (the init file it loaded, a hint about its
// own options) and without color codes.
function quiet(stderr: string): string {
  return splitLines(stderr).map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""))
    .filter((line) => line.trim() && !line.startsWith("-- Loading resources from") && !line.startsWith("hint: ")).join("\n");
}

const firstLine = (stderr: string) => [...(splitLines(quiet(stderr).trim())[0] || "no reason given")].slice(0, 300).join("");

// Whether `lock` alone locks the configuration of this DuckDB, asked once per query, views or none:
// the line that closes it when it reads `false`. No answer stops the query: nothing runs unlocked.
async function probeLock(binary: string, work: string, lock: string, seconds: number): Promise<string> {
  const token = `atlas-lock-${randomBytes(8).toString("hex")}`;
  const path = join(work, "lock.sql");
  writeFileSync(path, lock);
  let out = "", err = "";
  try {
    [, out, err] = await duckdb([binary, "-init", path, "-list", ":memory:"],
      `SELECT ${lit(token + " ")} || CAST(current_setting('lock_configuration') AS VARCHAR);\n`, work, seconds);
  } catch (error) {
    if (!(error instanceof Late)) throw error;
    err = `the check took over ${g(seconds)} seconds`;
  }
  const lines = splitLines(out);
  if (lines.includes(`${token} false`)) return CLOSE;
  if (!lines.includes(`${token} true`)) throw new Stop(`DuckDB could not be checked before the query, so nothing was queried: ${firstLine(err)}`);
  return "";
}

// A number of seconds as Python's `{:g}` writes it.
export function g(x: number): string {
  if (x === 0) return "0";
  const [mantissa, exponent] = x.toExponential(5).split("e");
  const e = Number(exponent);
  if (e < -4 || e >= 6) return `${mantissa.replace(/\.?0+$/, "")}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  return String(Number(x.toPrecision(6)));
}

export type Io = { out: (text: string) => void; err: (text: string) => void };

// Text to a file descriptor, all of it, also through a pipe that is full for a moment.
export function writeAll(fd: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  for (let at = 0; at < bytes.length;) {
    try {
      at += writeSync(fd, bytes, at);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EAGAIN") throw error;
      Bun.sleepSync(1);
    }
  }
}

export const STDIO: Io = { out: (text) => writeAll(1, text), err: (text) => writeAll(2, text) };

export type Options = { views?: boolean; seconds?: number; lock?: string; checkSeconds?: number; io?: Io };

// One line on stderr per kind of input file this query left out, with one of them.
function reportSkipped(io: Io): void {
  for (const [reason, [count, example]] of [...SKIPPED].sort(([a], [b]) => byCodePoint(a, b))) {
    io.err(`${PROG}: left out ${count} file(s), ${reason}. One of them: ${example}\n`);
  }
  for (const line of NOTES) io.err(line + "\n");
}

// Run `sql` over every table and view, the rows to io.out in `output` (markdown, json or csv).
export async function run(sql: string, output: string, since?: string, options: Options = {}): Promise<number> {
  const { views = true, seconds = QUERY_SECONDS, lock = LOCK, checkSeconds = CHECK_SECONDS, io = STDIO } = options;
  const found = sources();
  const binary = duckdbPath();
  const work = mkdtempSync(join(tmpdir(), "atlas-analytics-"));
  const cleanup = () => {
    rmSync(work, { recursive: true, force: true });
    reportSkipped(io);
  };
  onEnd = cleanup;
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    for (const [folder, fix] of [[work, "set TMPDIR to another folder"], [found.logs, "move the data folder (ATLAS_COMPOUND_DATA)"]]) {
      if (/[*?[]/.test(folder)) throw new Stop(`The folder ${folder} has a \`*\`, a \`?\` or a \`[\` in its path: ${fix}.`); // DuckDB reads such a path as a pattern
    }
    mkdirSync(join(work, "tmp"), { mode: 0o700 });
    const init = join(work, "init.sql");
    const rows = gather(found);
    const locked = lock + (await probeLock(binary, work, lock, checkSeconds));
    const loaded = views ? viewPlaces(found).filter((place) => place.files.length) : [];
    writeFileSync(init, initSql(found, rows, since, work, locked, loaded));
    // The SQL goes on stdin: as an argument, SQL that looks like an option would be read as one.
    const argv = [binary, "-init", init, `-${output}`, "-bail", ":memory:"];
    let status: number, out: string, err: string;
    try {
      [status, out, err] = await duckdb(argv, sql, work, seconds);
      // DuckDB stops at an error in its init file. When the query failed, the init is run alone: if it
      // fails too, a view file could not run over the loaded rows, and the query runs again without
      // the views rather than fail every time.
      if (status && loaded.length && (await duckdb(argv, "", work, seconds))[0]) {
        note(`a view file could not run over the loaded rows, so this query ran without the view files: ${firstLine(err)}`);
        writeFileSync(init, initSql(found, rows, since, work, locked));
        [status, out, err] = await duckdb(argv, sql, work, seconds);
      }
    } catch (error) {
      if (!(error instanceof Late)) throw error;
      throw new Stop(`The query ran past ${g(seconds)} seconds and DuckDB was stopped. Read less of the log (--since), `
        + "or give it more time (--timeout).", 124);
    }
    io.out(out);
    const errors = quiet(err);
    if (errors) io.err(errors + "\n");
    return status;
  } finally {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    onEnd = undefined;
    cleanup();
  }
}

// What a query would read, for the user to check: nothing is loaded.
export function paths(): Record<string, unknown> {
  const found = sources();
  const files = logFiles(found.logs);
  evalRows(found.evals);
  feedbackRows(found.feedback);
  const machines: Record<string, { months: string[]; files: number; bytes: number }> = {};
  for (const [tag, month, , size] of files) {
    const entry = (machines[tag] ??= { months: [], files: 0, bytes: 0 });
    if (!entry.months.includes(month)) entry.months.push(month);
    entry.files += 1;
    entry.bytes += size;
  }
  const all = Object.values(machines);
  return {
    config: found.config, machine: found.machine, duckdb: Bun.which("duckdb") ?? null, data_dir: found.data,
    log: { folder: found.logs, files: all.reduce((n, m) => n + m.files, 0), bytes: all.reduce((n, m) => n + m.bytes, 0), machines },
    evals: found.evals.map((p) => ({ plugin: p.plugin, place: p.place, folder: p.folder, runs: p.runs, complete: p.complete,
      not_loaded: p.not_loaded, unreadable: p.unreadable })),
    feedback: found.feedback.map((p) => ({ plugin: p.plugin, folder: p.folder, entries: p.entries })),
    plugins: Object.fromEntries(found.plugins),
    views: viewPlaces(found).map((p) => ({ plugin: p.plugin, schema: p.schema, folder: p.folder, files: p.files })),
    skipped: [...SKIPPED].sort(([a], [b]) => byCodePoint(a, b)).map(([reason, [count, example]]) => ({ reason, count, example })),
  };
}

// JSON as Python's json.dumps(indent=2) writes it: every character past ASCII escaped.
const asciiJson = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const USAGE = `usage: ${PROG} [-h] [--table | --json | --csv] [--since YYYY-MM] [--paths] [--no-views] [--timeout SECONDS] [sql]`;
const HELP = `${USAGE}

Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.

positional arguments:
  sql                the SQL to run; - reads it from stdin

options:
  -h, --help         show this help message and exit
  --table            a Markdown table (the default)
  --json             the rows as JSON
  --csv              the rows as CSV
  --since YYYY-MM    read the log from this month on
  --paths            print what is read, as JSON, and stop
  --no-views         load no view file, of a plugin or your own
  --timeout SECONDS  stop DuckDB when the query runs longer (default ${QUERY_SECONDS})
`;

type Spec = { flags: string[]; value?: string; help?: string };

// Arguments read the way Python's argparse reads them: options anywhere, `--name=value`, a long
// option by a prefix that names one only, `--` before arguments that start with `-`. A word that
// starts with `-` and holds a space is an argument.
export function parseArgs(argv: string[], prog: string, usage: string, help: string, specs: Spec[], positional: number): { options: Map<string, string | true>; rest: string[] } {
  const fail = (message: string): never => {
    throw new Stop(`${usage}\n${prog}: error: ${message}`, 2);
  };
  const options = new Map<string, string | true>(), rest: string[] = [];
  const longs = specs.flatMap((s) => s.flags.filter((f) => f.startsWith("--")));
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      rest.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-" || /^-[0-9]+$|^-[0-9]*\.[0-9]+$/.test(arg)) {
      rest.push(arg);
      continue;
    }
    const [word, attached] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    let flag = specs.flatMap((s) => s.flags).find((f) => f === word);
    if (!flag && word.startsWith("--")) {
      const matches = longs.filter((f) => f.startsWith(word));
      if (matches.length > 1) fail(`ambiguous option: ${word} could match ${matches.join(", ")}`);
      flag = matches[0];
    }
    if (!flag) {
      if (arg.includes(" ")) {
        rest.push(arg);
        continue;
      }
      fail(`unrecognized arguments: ${arg}`);
    }
    const spec = specs.find((s) => s.flags.includes(flag!))!;
    if (spec.flags.includes("-h")) throw new Stop(help, 0);
    const key = spec.flags.at(-1)!;
    if (spec.value === undefined) {
      if (attached !== undefined) fail(`argument ${spec.flags.join("/")}: ignored explicit argument '${attached}'`);
      options.set(key, true);
    } else {
      const value = attached ?? argv[++i];
      if (value === undefined || (attached === undefined && value.startsWith("-") && !value.includes(" ") && value !== "-" && !/^-[0-9.]/.test(value))) {
        fail(`argument ${spec.flags.join("/")}: expected one argument`);
      }
      options.set(key, value);
    }
  }
  if (rest.length > positional) fail(`unrecognized arguments: ${rest.slice(positional).join(" ")}`);
  return { options, rest };
}

const FLOAT = /^\s*[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\s*$|^\s*[+-]?(?:inf|infinity|nan)\s*$/i;

// The command line: the status it ends with. A problem to tell the user about is thrown as Stop.
export async function main(argv: string[], io: Io = STDIO): Promise<number> {
  const specs: Spec[] = [{ flags: ["-h", "--help"] }, { flags: ["--table"] }, { flags: ["--json"] }, { flags: ["--csv"] },
    { flags: ["--since"], value: "YYYY-MM" }, { flags: ["--paths"] }, { flags: ["--no-views"] }, { flags: ["--timeout"], value: "SECONDS" }];
  const { options, rest } = parseArgs(argv, PROG, USAGE, HELP, specs, 1);
  const shapes = ["--table", "--json", "--csv"].filter((flag) => options.has(flag));
  if (shapes.length > 1) throw new Stop(`${USAGE}\n${PROG}: error: argument ${shapes[1]}: not allowed with argument ${shapes[0]}`);
  const output = { "--table": "markdown", "--json": "json", "--csv": "csv" }[shapes[0] ?? "--table"]!;
  const since = options.get("--since") as string | undefined;
  const timeout = options.has("--timeout") ? String(options.get("--timeout")) : String(QUERY_SECONDS);
  if (!FLOAT.test(timeout)) throw new Stop(`${USAGE}\n${PROG}: error: argument --timeout: invalid float value: '${timeout}'`);
  const seconds = /inf/i.test(timeout) ? Infinity : /nan/i.test(timeout) ? NaN : Number(timeout);
  if (since !== undefined && !(MONTH.test(since) && Number(since.slice(0, 4)) >= 1970 && Number(since.slice(0, 4)) <= 9998
    && Number(since.slice(5)) >= 1 && Number(since.slice(5)) <= 12)) throw new Stop("--since takes a month: YYYY-MM");
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new Stop("--timeout takes a number of seconds above 0");
  if (options.has("--paths")) {
    io.out(asciiJson(paths()) + "\n");
    return 0;
  }
  const sql = rest[0] === "-" ? (await Bun.stdin.text()).replace(/\r\n?/g, "\n") : rest[0];
  if (!sql || !sql.trim()) throw new Stop(`No SQL given. Example: ${PROG} "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL"`);
  // A line that starts with a dot is a command of the DuckDB shell, not SQL: `.sh` runs a program,
  // `.output` writes a file. Only SQL goes through. (DuckDB is in safe mode as well.)
  if (dotLine(sql) || sql.includes("\0")) throw new Stop("A line of the SQL starts with a dot: DuckDB shell commands are not run here, only SQL.");
  return run(sql, output, since, { views: !options.has("--no-views"), seconds, io });
}

// The tool's end: the status, or a Stop's message and status.
export async function cli(work: Promise<number>): Promise<never> {
  try {
    process.exit(await work);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    if (error.status === 0) writeAll(1, error.message);
    else if (error.message) writeAll(2, error.message + "\n");
    process.exit(error.status);
  }
}

if (import.meta.main) await cli(main(process.argv.slice(2)));
