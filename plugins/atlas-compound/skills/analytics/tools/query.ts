// Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB (--help).
// Every call loads the files there into an in-memory DuckDB, then locks it: the SQL cannot read or
// write a file, load an extension, run a command or reach the network. A query works in a private temp
// folder; it and DuckDB end with the query, its --timeout or a signal. Tables: ../reference/schema.md.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import type { Subprocess } from "bun";
import { catalog, ConfigError, configPath, dataDir, evalRoots, expandUser, home, logRoot, MACHINE, machine, plugins, privateDirs, readKey, repos } from "../../setup/tools/config.ts";
import { steps, textSearch } from "../../../scripts/log/shell.ts";

const PROG = "query.ts";
const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const INSTALL = "DuckDB is not installed. Install it: `brew install duckdb` on macOS, the installer from https://duckdb.org elsewhere.";
export const QUERY_SECONDS = 300; // the query's own DuckDB run (--timeout changes it)
export const CHECK_SECONDS = 20; // the run that reads the lock
export const PARTIAL = "the run is left out of eval_trials and eval_pairs";

// Input files left out of this query (reason → [count, one of them]) and notes about the view files:
// both said on stderr at the end.
export const SKIPPED = new Map<string, [number, string]>();
export const NOTES: string[] = [];

export const lit = (text: unknown) => `'${String(text).replaceAll("'", "''")}'`; // a SQL string literal
export const name = (text: unknown) => `"${String(text).replaceAll('"', '""')}"`; // a SQL identifier

type Columns = readonly (readonly [string, string])[];
type Row = Record<string, unknown>;
const typed = (spec: string): Columns => spec.split(", ").map((pair) => pair.split(" ", 2) as [string, string]);
const V = "VARCHAR", B = "BIGINT", T = "TIMESTAMPTZ", BOOL = "BOOLEAN";

// One log record, field by field: the same list makes the empty table and tells DuckDB how to read
// the files, so a query never depends on which fields a log has.
export const EVENTS: Columns = [
  ...typed(`v INTEGER, ts ${T}, machine ${V}, agent ${V}, session ${V}, event ${V}, cwd ${V}, repo ${V}, model ${V}, source ${V}, reason ${V}`),
  ...typed(`tokens_in ${B}, tokens_cached ${B}, tokens_out ${B}, cost_usd DOUBLE, prompt ${V}, prompt_chars ${B}, command ${V}, tool ${V}`),
  ...typed(`tool_class ${V}, tool_use_id ${V}, ok ${BOOL}, exit ${B}, error ${V}, error_chars ${B}, interrupted ${BOOL}, duration_ms ${B}`),
  ...typed(`skill ${V}, subagent_type ${V}, sub_id ${V}, sub_model ${V}, sub_tokens ${B}, sub_tool_calls ${B}, sub_duration_ms ${B}`),
  ...typed(`in_subagent ${BOOL}, agent_id ${V}, agent_type ${V}, args JSON`),
  ["cut", BOOL], ["instructions", "STRUCT(kind VARCHAR, path VARCHAR, bytes BIGINT, sha VARCHAR)[]"],
];

// The other tables: the columns each one always has. Each extra key of a file (a scorer's metric, a
// new manifest field) becomes a column of its own, so it never breaks a query.
const OWNER = `run_id ${V}, machine ${V}, plugin ${V}, suite ${V}`;
const RUNS = typed(`${OWNER}, scorer ${V}, status ${V}, complete ${BOOL}, started ${T}, ended ${T}, loaded ${BOOL}, versions JSON, agents JSON, place ${V}, folder ${V}`);
const TRIALS = typed(`${OWNER}, agent ${V}, model ${V}, version ${V}, case_id ${V}, kind ${V}, split ${V}, rep ${B}, status ${V}, secs DOUBLE, `
  + `passed ${BOOL}, complete ${BOOL}, loaded ${BOOL}, folder ${V}`);
const PAIRS = typed(`${OWNER}, level ${V}, agent ${V}, case_id ${V}, rep ${B}, a ${V}, b ${V}, winner ${V}, complete ${BOOL}, loaded ${BOOL}, folder ${V}`);
export const FEEDBACK = typed(`id ${V}, date DATE, created ${T}, machine ${V}, agent ${V}, plugin ${V}, repo ${V}, category ${V}, status ${V}, `
  + `title ${V}, issue ${B}, issue_url ${V}, pr ${V}, applied ${T}, dismissed ${T}, reason ${V}, session ${V}, filename ${V}`);
const SKILLS = typed(`plugin ${V}, skill ${V}`);
// One program a shell call starts (see commandRows). The table is filled only when the query or a view
// file names it.
const COMMANDS_NAMED = /\b(?:commands|shell_steps)\b/i;
const COMMANDS = typed(`ts ${T}, machine ${V}, agent ${V}, session ${V}, repo ${V}, tool ${V}, tool_use_id ${V}, in_subagent ${BOOL}, agent_type ${V}, `
  + `n ${B}, program ${V}, name ${V}, args ${V}[], piped ${BOOL}, via ${V}, dir ${V}, input ${V}, pattern ${V}, targets ${V}[], from_pipe ${BOOL}, `
  + `exit ${B}, out_lines ${B}`);

// A shell command that prints a skill's SKILL.md, the skill's name its group (the skill_loads view).
const SHELL_READ = String.raw`^\s*(?:(?:\S*/)?(?:bash|sh|zsh)\s+-\w*c\s+['"])?(?:cd\s+\S+\s*&&\s*)?(?:cat|bat|head|tail|nl|less|more|sed)\s`
  + String.raw`(?:[^;&|<>#]*\s)?['"]?(?:[^\s'";&|<>=]*/)?skills/([A-Za-z0-9][\w.-]*)/SKILL\.md(?:['"]|\s|[|;&<>]|$)`;
export const VIEWS = readFileSync(new URL("./views.sql", import.meta.url), "utf8").replaceAll("$$SHELL_READ$$", () => lit(SHELL_READ));

// The session and agent lines of an entry's private part (the issue text after the marker is not).
const SESSION = /^[\s>*-]*session id[\s*]*:[\s*]*`?([A-Za-z0-9][\w.:-]{5,127})`?\s*$/im;
const AGENT = /^[\s>*-]*agent[\s*]*:[\s*]*(.+?)\s*$/im; // `- Agent: Claude Code`
const ISSUE_PART = "<!-- issue-body:begin -->";

// What DuckDB runs to lock itself. DuckDB 2.0's .safe_mode locks the configuration; an older one
// (1.3.2) leaves it open, and a `SET lock_configuration` after a lock that holds is an error. So every
// query first reads the lock after LOCK in a throwaway run (probeLock), and unless it reads `true`,
// CLOSE is added for the runs after.
export const LOCK = "SET enable_external_access=false;\n.safe_mode\n";
const CLOSE = "SET lock_configuration=true;\n";

export class Stop extends Error {
  constructor(message: string, readonly status = 2) {
    super(message);
  }
}
class Late extends Error {}

const isObject = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);

// Leave one input file out of this query, and say so at the end (one bad file never stops a query).
export const skip = (path: string, reason: string) => SKIPPED.set(reason, [(SKIPPED.get(reason)?.[0] ?? 0) + 1, SKIPPED.get(reason)?.[1] ?? path]);

// The paths `<folder>/*/.../<last>`: `depth` folders of any name, then a name `last` accepts. Sorted.
function glob(folder: string, depth: number, last: (name: string) => boolean): string[] {
  let found: string[] = [];
  try {
    found = readdirSync(folder).sort().map((n) => join(folder, n));
  } catch {}
  if (depth === 0) return found.filter((path) => last(basename(path)));
  return found.filter((path) => statSync(path, { throwIfNoEntry: false })?.isDirectory()).flatMap((path) => glob(path, depth - 1, last));
}

// [machine, month, file name, bytes] for every session file of the log, in machine and month folders
// named the way the hook names them.
export function logFiles(logs: string, since?: string): [string, string, string, number][] {
  const found: [string, string, string, number][] = [];
  for (const path of glob(logs, 2, (n) => n.endsWith(".jsonl"))) {
    const month = basename(dirname(path)), tag = basename(dirname(dirname(path)));
    const stat = statSync(path, { throwIfNoEntry: false });
    if (MACHINE.test(tag) && MONTH.test(month) && !(since && month < since) && stat?.isFile()) found.push([tag, month, basename(path), stat.size]);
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
    const logs = logRoot(false); // where the log hook writes: it reads the config file only
    // Runs sit in the private folder of each checkout that lists a plugin, and in the data folder for
    // a plugin with no configured source (one folder deeper): the list the eval writer uses too.
    const evals = evalRoots().map(([plugin, folder]) => ({ plugin, place: plugin ? "plugin" : "data", folder, depth: plugin ? 2 : 3 }));
    // Entries sit in the private folders of each checkout: about the checkout as a whole, or about a
    // plugin, for every checkout that lists it. Two checkouts with one folder name share it.
    const owners = new Map<string, string | null>();
    const roots = repos();
    for (const root of roots) for (const folder of privateDirs(root, null, ["feedback"])) owners.set(folder, null);
    for (const root of roots) {
      for (const plugin of [...catalog(root).keys()].sort()) for (const folder of privateDirs(root, plugin, ["feedback"])) owners.set(folder, plugin);
    }
    return {
      config: configPath(), machine: machine(false), data: dataDir(false, undefined, false), logRoot: logs, logs: join(logs, "logs"), evals,
      feedback: [...owners].map(([folder, plugin]) => ({ plugin, folder })),
      plugins: new Map([...plugins()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([plugin, [source]]) => [plugin, source])),
    };
  } catch (error) {
    if (error instanceof ConfigError) throw new Stop(`The Atlas config cannot be used: ${error.message}`);
    throw error;
  }
}

// The text of an input file, or undefined when it cannot be read: left out, and said so.
function readText(path: string, what: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    skip(path, `${what}: cannot be read`);
  }
}

// [the objects of a JSON Lines file, whether all of it was read]. A file that is missing (said only
// when `needed`: a run still going has none yet), cannot be read or has a line that is not a JSON
// object is not whole, and said so.
function jsonLines(path: string, needed: boolean): [Row[], boolean] {
  if (!existsSync(path)) {
    if (needed) skip(path, `derived file of an eval run marked complete: missing, so ${PARTIAL}`);
    return [[], false];
  }
  const text = readText(path, "derived file of an eval run");
  if (text === undefined) return [[], false];
  const rows: Row[] = [];
  let bad = 0;
  for (const line of text.split("\n").filter((line) => line.trim())) {
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {}
    if (isObject(row)) rows.push(row);
    else bad += 1;
  }
  if (bad) skip(path, `derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}`);
  return [rows, !bad];
}

// [runs, trials, pairs] as rows, and per place what was found. A run is a folder with a manifest.json
// that parses; its trials and pairs carry the run's `complete` flag, and `loaded`: whether both
// derived files were there and read whole. Its machine and run id come from its folder.
export function evalRows(places: EvalPlace[]): [Row[], Row[], Row[]] {
  const runs: Row[] = [], trials: Row[] = [], pairs: Row[] = [];
  for (const place of places) {
    Object.assign(place, { runs: 0, complete: 0, unreadable: 0, not_loaded: 0 });
    for (const path of glob(place.folder, place.depth, (n) => n === "manifest.json")) {
      const text = readText(path, "eval manifest");
      let manifest: unknown;
      try {
        if (text !== undefined) manifest = JSON.parse(text);
      } catch {}
      if (!isObject(manifest)) {
        if (text !== undefined) skip(path, "eval manifest: not a JSON object");
        place.unreadable! += 1;
        continue;
      }
      const folder = dirname(path);
      const complete = manifest.complete === true;
      const [trialRows, trialsWhole] = jsonLines(join(folder, "derived", "trials.jsonl"), complete);
      const [pairRows, pairsWhole] = jsonLines(join(folder, "derived", "pairs.jsonl"), complete);
      const loaded = trialsWhole && pairsWhole;
      const owner = { run_id: basename(folder), machine: basename(dirname(folder)) };
      Object.assign(manifest, owner, { complete, loaded, place: place.place, folder });
      manifest.plugin ??= place.plugin || basename(dirname(dirname(folder)));
      runs.push(manifest);
      place.runs! += 1;
      place.complete! += Number(complete);
      place.not_loaded! += Number(!loaded);
      const models = isObject(manifest.agents) ? manifest.agents : {};
      for (const [rows, found, isTrial] of [[trials, trialRows, true], [pairs, pairRows, false]] as const) {
        for (const row of found) {
          row.plugin ??= manifest.plugin;
          row.suite ??= manifest.suite;
          Object.assign(row, owner, { complete, loaded, folder });
          row.case_id ??= row.case; // `case` is a word of SQL: the same value under a name that needs no quotes
          if (isTrial && row.model == null) { // the model the agent's CLI reported for the run
            const agent = typeof row.agent === "string" ? models[row.agent] : undefined;
            row.model = isObject(agent) ? (agent.model_id || agent.model) ?? null : null;
          }
          rows.push(row);
        }
      }
    }
  }
  return [runs, trials, pairs];
}

// The `key: value` lines between the first two `---` lines of an entry. A line that is not one is
// skipped, a quoted value loses its quotes.
export function frontMatter(text: string): Map<string, string> {
  const meta = new Map<string, string>();
  for (const line of /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(text)?.[1].split("\n") ?? []) {
    const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (value.startsWith('"')) {
      try {
        value = String(JSON.parse(value));
      } catch {
        value = value.replace(/^"+|"+$/g, "");
      }
    } else if (value.length > 1 && value[0] === "'" && value.at(-1) === "'") value = value.slice(1, -1);
    meta.set(m[1], value);
  }
  return meta;
}

// claude, codex, grok or antigravity from an entry's `Agent:` line, when it names one of them only.
export function harness(line: string | null | undefined): string | null {
  const named = ["claude", "codex", "grok", "antigravity"].filter((agent) => line?.toLowerCase().includes(agent));
  return named.length === 1 ? named[0] : null;
}

// One row per feedback entry: <private folder>/feedback/<machine>/<file>.md, read from its front
// matter, its file name and its private part (../reference/schema.md).
export function feedbackRows(places: FeedbackPlace[]): Row[] {
  const rows: Row[] = [];
  for (const place of places) {
    place.entries = 0;
    for (const path of glob(place.folder, 1, (n) => n.endsWith(".md"))) {
      const text = readText(path, "feedback entry");
      if (text === undefined) continue;
      const meta = frontMatter(text);
      const get = (key: string) => meta.get(key) || null;
      const ident = meta.get("id") || "";
      // <date>-<words of the title>-<id>: the id is not part of the title, when it is this entry's id
      const full = basename(path).replace(/\.md$/, "");
      const stem = ident && full.endsWith(`-${ident}`) ? full.slice(0, -ident.length - 1) : full;
      const day = [meta.get("date"), meta.get("created"), full].map((v) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.exec(v || "")?.[0]).find(Boolean) ?? null;
      const mine = text.split(ISSUE_PART)[0];
      const session = SESSION.exec(mine)?.[1];
      const issue = /[0-9]{1,15}/.exec(meta.get("issue_number") || "");
      rows.push({
        id: ident || null, date: day, created: get("created"), machine: basename(dirname(path)),
        agent: harness(AGENT.exec(mine)?.[1]), plugin: get("plugin") || place.plugin, repo: get("repo"),
        category: get("category"), status: get("status"), title: get("title") || stem, issue: issue ? Number(issue[0]) : null,
        issue_url: get("issue_url"), pr: get("pr"), applied: get("applied"), dismissed: get("dismissed"), reason: get("reason"),
        session: session && !["not known", "unknown"].includes(session.toLowerCase()) ? session : null, filename: path,
      });
      place.entries += 1;
    }
  }
  return rows;
}

const skillRows = (sources: Map<string, string>): Row[] => [...sources].flatMap(([plugin, source]) =>
  glob(join(source, "skills"), 1, (n) => n === "SKILL.md").map((path) => ({ plugin, skill: basename(dirname(path)) })));

const number = (value: unknown) => typeof value === "number" && Number.isFinite(value);
// A date that exists on the calendar (DuckDB stops the whole load at a 30 February), with a time or not.
const moment = (value: unknown) => typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(value) && !Number.isNaN(Date.parse(value))
  && new Date(Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10))).getUTCDate() === +value.slice(8, 10);

// `value` when DuckDB can read it as `kind`, else null (one odd value must not stop a load).
export function fits(value: unknown, kind: string): unknown {
  if (kind === "JSON") return value ?? null;
  if (kind === "BOOLEAN") return typeof value === "boolean" ? value : null;
  if (kind.endsWith("[]")) return Array.isArray(value) && value.every((v) => typeof v === "string") ? value : null;
  if (kind === "BIGINT") return Number.isSafeInteger(value) ? value : null;
  if (kind === "DOUBLE") return number(value) ? value : null;
  if (kind === "TIMESTAMPTZ" || kind === "DATE") return moment(value) ? value : null;
  return typeof value === "string" ? value : null;
}

// The column type for a key that is not in a table's fixed columns, from the values it has.
export function extraKind(values: unknown[]): string {
  if (values.every((v) => typeof v === "string")) return "VARCHAR";
  if (values.every((v) => typeof v === "boolean")) return "BOOLEAN";
  if (values.every(Number.isSafeInteger)) return "BIGINT";
  if (values.every(number)) return "DOUBLE";
  return "JSON"; // lists, maps, and values that disagree
}

// The SQL that makes table `title` from `rows`: the fixed columns, typed, then one column per other
// key (DuckDB folds the case of a column's name: a key whose folded name is taken is skipped).
export function table(title: string, fixed: Columns, rows: Row[], work: string, extras = true): string {
  const columns = new Map(fixed);
  if (extras) {
    const taken = new Set(columns.keys());
    for (const key of [...new Set(rows.flatMap((row) => Object.keys(row)))].sort()) {
      if (!key || taken.has(key.toLowerCase())) continue;
      taken.add(key.toLowerCase());
      columns.set(key, extraKind(rows.map((row) => row[key]).filter((v) => v != null)));
    }
  }
  if (!rows.length) return `CREATE TABLE ${title} (${[...columns].map(([c, k]) => `${name(c)} ${k}`).join(", ")});\n`;
  const path = join(work, `${title}.jsonl`), whole = (_: string, v: unknown) => (typeof v === "string" ? v.toWellFormed() : v); // DuckDB stops at a lone surrogate
  writeFileSync(path, rows.map((row) => JSON.stringify(Object.fromEntries([...columns].map(([c, k]) => [c, fits(row[c], k)])), whole) + "\n").join(""));
  const spec = [...columns].map(([c, k]) => `${lit(c)}: ${lit(k)}`).join(", ");
  return `CREATE TABLE ${title} AS SELECT * FROM read_json(${lit(path)}, format='newline_delimited', columns={${spec}});\n`;
}

// An ISO 8601 time with this computer's offset.
export function isoLocal(when: Date): string {
  const offset = -when.getTimezoneOffset(), pad = (n: number) => String(n).padStart(2, "0");
  return new Date(when.getTime() + offset * 60_000).toISOString().slice(0, 19)
    + `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

// [the first month folder of the log to read, the moment `since` starts here]: month folders are UTC
// months, `since` a month of this computer's time zone.
export function sinceBounds(since: string): [string, string] {
  const start = new Date(Number(since.slice(0, 4)), Number(since.slice(5, 7)) - 1, 1);
  return [start.toISOString().slice(0, 7), isoLocal(start)];
}

// The SQL that loads the log; DuckDB reads each file named. A record's machine is its folder's.
function eventsTable(found: Found, since: string | undefined): string {
  const sql = `CREATE TABLE events (${EVENTS.map(([c, k]) => `${name(c)} ${k}`).join(", ")}, filename VARCHAR);\n`;
  const [first, start] = since ? sinceBounds(since) : [];
  const files = logFiles(found.logs, first);
  if (!files.length) return sql;
  const listed = files.map(([tag, month, file]) => lit(join(found.logs, tag, month, file))).join(", ");
  const spec = EVENTS.map(([c, k]) => `${lit(c)}: ${lit(k)}`).join(", ");
  return sql + "INSERT INTO events BY NAME SELECT * EXCLUDE (machine), split_part(filename, '/', -3) AS machine "
    + `FROM read_json([${listed}], format='newline_delimited', columns={${spec}}, ignore_errors=true, filename=true) `
    + "WHERE v IS NOT NULL AND ts IS NOT NULL AND event IS NOT NULL" + (start ? ` AND ts >= CAST(${lit(start)} AS TIMESTAMPTZ)` : "") + ";\n";
}

type Gathered = { runs: Row[]; trials: Row[]; pairs: Row[]; feedback: Row[]; skills: Row[]; commands: Row[] };

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

// One row per program a shell call of the log starts, in order (`n`), read with the session log's
// shell parser (scripts/log/shell.ts): its words, whether it reads a pipe, what started it, the folder
// it runs in (as the log writes folders, `~` for the home folder), and for a text search its pattern,
// the files it searches and whether it searches the pipe instead. A call whose output is that one
// program's (nothing else runs, nothing captures it) gives it the call's exit code and line count.
export function commandRows(found: Found, since?: string): Row[] {
  const [first, start] = since ? sinceBounds(since) : [];
  const from = start ? Date.parse(start) : -Infinity;
  const rows: Row[] = [];
  for (const [tag, month, file] of logFiles(found.logs, first)) {
    const log = readText(join(found.logs, tag, month, file), "log file");
    for (const line of log?.split("\n") ?? []) {
      if (!line.includes('"tool_class":"shell"')) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {}
      if (!isObject(record) || record.event !== "tool" || !isObject(record.args) || typeof record.args.command !== "string") continue;
      if (!(Date.parse(String(record.ts)) >= from)) continue;
      const found = steps(record.args.command, text(record.args.dir) ?? text(record.cwd));
      const alone = found.length === 1 && !found[0].piped && found[0].via === null;
      found.forEach((step, i) => {
        const search = textSearch(step);
        rows.push({
        ts: record.ts, machine: tag, agent: record.agent, session: record.session, repo: record.repo, tool: record.tool, tool_use_id: record.tool_use_id,
        in_subagent: record.in_subagent ?? false, agent_type: record.agent_type, n: i + 1, program: step.argv[0], name: basename(step.argv[0]),
        args: step.argv.slice(1), piped: step.piped, via: step.via, dir: step.dir, input: step.input,
        pattern: search?.pattern ?? null, targets: search?.targets ?? null, from_pipe: search?.fromPipe ?? null,
        exit: alone ? record.exit : null, out_lines: alone ? record.args?.out_lines : null,
        });
      });
    }
  }
  return rows;
}

// The DuckDB variables the view files read: each Atlas config key a file names as
// getvariable('ATLAS_...'), read as a skill reads it (exported first, then the file; `~/` expanded),
// and HOME. Only a path reaches a view: a key whose value is no absolute path is NULL, so a view
// never sees a token or any other value.
function variables(places: ViewPlace[]): string {
  const named = new Set<string>();
  for (const place of places) for (const path of place.files) for (const m of readFileSync(path, "utf8").matchAll(/getvariable\(\s*'(ATLAS_[A-Z0-9_]+)'\s*\)/g)) named.add(m[1]);
  if (!places.length) return "";
  const value = (key: string) => {
    const found = expandUser(readKey(key) ?? "");
    return found.startsWith("/") ? lit(found) : "NULL";
  };
  return [`SET VARIABLE HOME = ${lit(home())};\n`, ...[...named].sort().map((key) => `SET VARIABLE ${key} = ${value(key)};\n`)].join("");
}

// Everything DuckDB runs before the user's SQL: load the tables, define the views, then lock. The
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
    table("shell_steps", COMMANDS, rows.commands, work, false),
    VIEWS, variables(views), lock, viewsSql(views),
  ].join("");
}

// The views of plugins (<source>/.compound/views/*.sql, in a schema named after the plugin, `-` as
// `_`) and your own (compound/views/*.sql beside the Atlas config, in `personal`).
type ViewPlace = { plugin: string | null; schema: string; folder: string; files: string[] };

// Whether a query can read the `commands` table: it names it, or a schema whose view files read it,
// themselves or through another schema's views.
export function readsCommands(sql: string, places: ViewPlace[]): boolean {
  const text = new Map(places.map((place) => [place.schema, place.files.map((path) => readFileSync(path, "utf8")).join("\n")]));
  const names = (body: string, schema: string) => new RegExp(`\\b${schema.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\.`, "i").test(body);
  const reading = new Set([...text].filter(([, body]) => COMMANDS_NAMED.test(body)).map(([schema]) => schema));
  for (let grew = true; grew;) {
    grew = false;
    for (const [schema, body] of text) {
      if (reading.has(schema) || ![...reading].some((other) => names(body, other))) continue;
      reading.add(schema);
      grew = true;
    }
  }
  return COMMANDS_NAMED.test(sql) || [...reading].some((schema) => names(sql, schema));
}

const note = (text: string) => NOTES.push(`${PROG}: views: ${text}`);

// Whether a line of `text` starts with a dot (a command of the DuckDB shell), after any space.
export const dotLine = (text: string) => /^\s*\./m.test(text);

export function viewPlaces(found: Found): ViewPlace[] {
  const places = [...found.plugins].map(([plugin, source]) => ({ plugin: plugin as string | null, schema: plugin.replaceAll("-", "_"), folder: join(source, ".compound", "views") }));
  places.push({ plugin: null, schema: "personal", folder: join(dirname(found.config), "compound", "views") });
  return places.map((place) => ({ ...place, files: glob(place.folder, 0, (n) => n.endsWith(".sql")) }));
}

// The view files, each folder's in its own schema; a file with a dot command is skipped and said so.
function viewsSql(places: ViewPlace[]): string {
  const out: string[] = [];
  for (const place of places) {
    const texts: string[] = [];
    for (const path of place.files) {
      const text = readFileSync(path, "utf8");
      if (dotLine(text)) note(`${path}: skipped, a line starts with a dot (a command of the DuckDB shell)`);
      else texts.push(text.trimEnd() + "\n;\n"); // the file may end in a `--` comment
    }
    if (texts.length) out.push(`CREATE SCHEMA IF NOT EXISTS ${name(place.schema)};\nUSE ${name(place.schema)};\n` + texts.join(""));
  }
  return out.join("") + (out.length ? "USE memory.main;\n" : "");
}

// What DuckDB gets of the environment: enough to find its way and to show times in the user's zone.
// Its home and temp folder are the query's work folder, which the query removes.
export function childEnv(work: string): Record<string, string> {
  const kept = ["PATH", "TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM"].filter((key) => process.env[key] !== undefined);
  return { ...Object.fromEntries(kept.map((key) => [key, process.env[key]!])), HOME: work, TMPDIR: join(work, "tmp") };
}

// The DuckDB running now, whether a signal is ending the query, and what to do then.
let running: Subprocess | undefined, ending = false, onEnd: (() => void) | undefined;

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
  try {
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    await child.exited;
    if (ending) await new Promise(() => {}); // the signal's handler exits
    if (late) throw new Late();
    return [child.exitCode ?? 128 + (child.signalCode ? constants.signals[child.signalCode] : 0), out, err];
  } finally {
    clearTimeout(timer);
    running = undefined;
  }
}

// A signal that ends the query: DuckDB is killed and waited for, the cleanup runs, and the tool ends
// with 128 + the signal's number.
const handlers = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map((signal) => [signal, () => {
  if (ending) return;
  ending = true;
  const child = running;
  child?.kill("SIGKILL");
  void (async () => {
    await child?.exited;
    onEnd?.();
    process.exit(128 + constants.signals[signal]);
  })();
}] as const);

// DuckDB's messages without the lines it adds about itself (the init file it loaded, a hint about its
// own options) and without color codes.
const quiet = (stderr: string) => stderr.split("\n").map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""))
  .filter((line) => line.trim() && !line.startsWith("-- Loading resources from") && !line.startsWith("hint: ")).join("\n");
const firstLine = (stderr: string) => (quiet(stderr).split("\n")[0] || "no reason given").slice(0, 300);

// Whether `lock` alone locks the configuration of this DuckDB: CLOSE when it reads `false`. No answer
// stops the query: nothing runs unlocked.
async function probeLock(binary: string, work: string, lock: string, seconds: number): Promise<string> {
  const token = `atlas-lock-${randomBytes(8).toString("hex")}`;
  writeFileSync(join(work, "lock.sql"), lock);
  let out = "", err = "";
  try {
    [, out, err] = await duckdb([binary, "-init", join(work, "lock.sql"), "-list", ":memory:"],
      `SELECT ${lit(token + " ")} || CAST(current_setting('lock_configuration') AS VARCHAR);\n`, work, seconds);
  } catch (error) {
    if (!(error instanceof Late)) throw error;
    err = `the check took over ${seconds} seconds`;
  }
  const lines = out.split("\n");
  if (lines.includes(`${token} false`)) return CLOSE;
  if (!lines.includes(`${token} true`)) throw new Stop(`DuckDB could not be checked before the query, so nothing was queried: ${firstLine(err)}`);
  return "";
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

// Run `sql` over every table and view, the rows to io.out in `output` (markdown, json or csv).
export async function run(sql: string, output: string, since?: string, options: Options = {}): Promise<number> {
  const { views = true, seconds = QUERY_SECONDS, lock = LOCK, checkSeconds = CHECK_SECONDS, io = STDIO } = options;
  const found = sources();
  const binary = Bun.which("duckdb");
  if (!binary) throw new Stop(INSTALL, 3);
  const work = mkdtempSync(join(tmpdir(), "atlas-analytics-"));
  onEnd = () => {
    rmSync(work, { recursive: true, force: true });
    for (const [reason, [count, example]] of [...SKIPPED].sort()) io.err(`${PROG}: left out ${count} file(s), ${reason}. One of them: ${example}\n`);
    for (const line of NOTES) io.err(line + "\n");
  };
  const cleanup = onEnd;
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    mkdirSync(join(work, "tmp"), { mode: 0o700 });
    const init = join(work, "init.sql");
    const [runs, trials, pairs] = evalRows(found.evals);
    const locked = lock + (await probeLock(binary, work, lock, checkSeconds));
    const loaded = views ? viewPlaces(found).filter((place) => place.files.length) : [];
    // The shell parse takes a second or more over a long log: done only for a query that can read it.
    const commands = readsCommands(sql, loaded) ? commandRows(found, since) : [];
    const rows: Gathered = { runs, trials, pairs, feedback: feedbackRows(found.feedback), skills: skillRows(found.plugins), commands };
    writeFileSync(init, initSql(found, rows, since, work, locked, loaded));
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
      throw new Stop(`The query ran past ${seconds} seconds and DuckDB was stopped. Read less of the log (--since), or give it more time (--timeout).`, 124);
    }
    io.out(out);
    if (quiet(err)) io.err(quiet(err) + "\n");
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
  evalRows(found.evals);
  feedbackRows(found.feedback);
  const files = logFiles(found.logs), machines: Record<string, { months: string[]; files: number; bytes: number }> = {};
  for (const [tag, month, , size] of files) {
    const entry = (machines[tag] ??= { months: [], files: 0, bytes: 0 });
    if (!entry.months.includes(month)) entry.months.push(month);
    entry.files += 1;
    entry.bytes += size;
  }
  return {
    config: found.config, machine: found.machine, duckdb: Bun.which("duckdb") ?? null, data_dir: found.data,
    log: { folder: found.logs, files: files.length, bytes: files.reduce((n, file) => n + file[3], 0), machines },
    evals: found.evals.map(({ depth: _, ...place }) => place), feedback: found.feedback, plugins: Object.fromEntries(found.plugins),
    views: viewPlaces(found), skipped: [...SKIPPED].sort().map(([reason, [count, example]]) => ({ reason, count, example })),
  };
}

// The options in `argv` (node:util parseArgs), with -h/--help and a usage error as Stop. A word that
// starts with `-` and holds a space is an argument (SQL that starts with a `--` comment).
export function flags<T extends ParseArgsConfig["options"]>(argv: string[], options: T, usage: string, help: string, positionals: number) {
  const loose = argv.includes("--") ? [] : argv.filter((word) => /^-.*\s/s.test(word));
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv.filter((word) => !loose.includes(word)), ...(loose.length ? ["--", ...loose] : [])], options: { help: { type: "boolean", short: "h" }, ...options }, allowPositionals: true, strict: true });
  } catch (error) {
    throw new Stop(`${usage}\n${(error as Error).message}`);
  }
  if (parsed.values.help) throw new Stop(help, 0);
  if (parsed.positionals.length > positionals) throw new Stop(`${usage}\nunrecognized arguments: ${parsed.positionals.slice(positionals).join(" ")}`);
  return parsed;
}

const USAGE = `usage: ${PROG} [-h] [--table | --json | --csv] [--since YYYY-MM] [--paths] [--no-views] [--timeout SECONDS] [sql]`;
const HELP = `${USAGE}

Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.

  sql                the SQL to run; - reads it from stdin
  --table            a Markdown table (the default); --json, --csv: the rows as JSON or CSV
  --since YYYY-MM    read the log from this month on
  --paths            print what is read, as JSON, and stop
  --no-views         load no view file, of a plugin or your own
  --timeout SECONDS  stop DuckDB when the query runs longer (default ${QUERY_SECONDS})
`;

// The command line: the status it ends with. A problem to tell the user about is thrown as Stop.
export async function main(argv: string[], io: Io = STDIO): Promise<number> {
  const { values, positionals } = flags(argv, {
    table: { type: "boolean" }, json: { type: "boolean" }, csv: { type: "boolean" }, since: { type: "string" },
    paths: { type: "boolean" }, "no-views": { type: "boolean" }, timeout: { type: "string" },
  }, USAGE, HELP, 1);
  const shapes = (["table", "json", "csv"] as const).filter((flag) => values[flag]);
  if (shapes.length > 1) throw new Stop(`${USAGE}\n--${shapes[1]} is not allowed with --${shapes[0]}`);
  const since = values.since as string | undefined, seconds = Number(values.timeout ?? QUERY_SECONDS);
  if (since !== undefined && !(MONTH.test(since) && since >= "1970")) throw new Stop("--since takes a month: YYYY-MM");
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new Stop("--timeout takes a number of seconds above 0");
  if (values.paths) {
    io.out(JSON.stringify(paths(), null, 2) + "\n");
    return 0;
  }
  const sql = positionals[0] === "-" ? await Bun.stdin.text() : positionals[0];
  if (!sql?.trim()) throw new Stop(`No SQL given. Example: ${PROG} "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL"`);
  // A line that starts with a dot is a command of the DuckDB shell (`.sh` runs a program, `.output`
  // writes a file), not SQL. DuckDB is in safe mode as well.
  if (dotLine(sql)) throw new Stop("A line of the SQL starts with a dot: DuckDB shell commands are not run here, only SQL.");
  const output = { table: "markdown", json: "json", csv: "csv" }[shapes[0] ?? "table"];
  return run(sql, output, since, { views: !values["no-views"], seconds, io });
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
