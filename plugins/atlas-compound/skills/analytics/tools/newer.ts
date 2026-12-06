// Missed newer notes: rerun the brain searches the log holds through QMD, and flag a newer note on the
// same topic that the session never read.
//
//   bun --no-env-file --config=/dev/null newer.ts [--days 7] [--max-queries 20] [--delay 1]
//
// It reads this machine's rows of the `lookups` view (through query.ts, so with DuckDB), newest period
// only. For each search, at most --max-queries of them and --delay seconds apart, it runs QMD's
// read-only `query` (a QMD query) or `search` (a grep or Obsidian search of plain words), top 10, from
// the brain folder. A flag means: the session read a note from those results after the search, and a
// newer note on the same topic (ranked above a note the session read, or in the same folder as one)
// was not read anywhere in that session. A note's date is its front matter's `updated`, `modified` or
// `created`, else the file's modification time.
//
// It needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config. It writes
// nothing itself; QMD answers the searches as it does for the agent, with its own config.
import { accessSync, closeSync, constants, openSync, readSync, statSync } from "node:fs";
import { relative } from "node:path";
import { ConfigError, expandUser, machine, readKey, realpathLoose } from "../../setup/tools/config.ts";
import { cli, isoLocal, main as query, parseArgs, Stop, writeAll } from "./query.ts";

const PROG = "newer.ts";
const SEARCH = new Set(["qmd_query", "qmd_search", "grep", "obsidian"]);

export type Lookup = { agent: string; session: string; ts: string; kind: string; query: string | null; paths: string[] | null };
type Flag = [string, string, string, string, string, string, string];

// Python's os.path.dirname: "" for a bare name.
function folderOf(path: string): string {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}

const chars = (text: string, n: number) => [...text].slice(0, n).join("");

// Read-only QMD calls, run from the brain folder.
export class Qmd {
  readonly brain: string;
  private roots = new Map<string, string | null>();

  constructor(readonly cmd: string, brain: string, readonly delay: number) {
    this.brain = realpathLoose(brain);
  }

  out(args: string[]): string {
    const done = Bun.spawnSync([this.cmd, ...args], { cwd: this.brain, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 120_000 });
    return done.exitCode === 0 ? done.stdout.toString() : "";
  }

  // qmd://<collection>/<path> → a path relative to the brain, or null outside it.
  toRel(uri: string): string | null {
    const m = /^qmd:\/\/([^/\n]+)\/(.+)/.exec(uri);
    if (!m) return uri;
    const [, name, rest] = m;
    if (!this.roots.has(name)) {
      const found = /^\s*Path:\s*(.+)$/m.exec(this.out(["collection", "show", name]));
      this.roots.set(name, found ? realpathLoose(found[1].trim()) : null);
    }
    const root = this.roots.get(name);
    const full = root ? (rest.startsWith("/") ? rest : `${root}/${rest}`) : "";
    return full.startsWith(this.brain + "/") ? relative(this.brain, full) : null;
  }

  top(kind: string, query: string): string[] {
    Bun.sleepSync(this.delay * 1000);
    const sub = kind === "qmd_query" ? "query" : "search";
    const args = [sub, "-n", "10", "--format", "files", ...(sub === "query" ? ["--no-rerank"] : []), "--", query]; // a query that starts with `-` is no option
    return this.out(args).split("\n").map((line) => /(qmd:\/\/[^,\s]+)/.exec(line)?.[1]).filter((uri) => uri !== undefined)
      .map((uri) => this.toRel(uri)).filter((rel): rel is string => Boolean(rel));
  }
}

// The first `count` lines of a file, each whole however long it is (a line ends at \n, \r\n or \r).
function firstLines(path: string, count: number): string[] {
  const fd = openSync(path, "r");
  const chunks: Buffer[] = [];
  try {
    for (let ends = 0; ends < 2 * count;) { // 2 * count line-end bytes hold at least count line ends
      const chunk = Buffer.alloc(64 * 1024);
      const size = readSync(fd, chunk, 0, chunk.length, null);
      if (!size) break;
      chunks.push(chunk.subarray(0, size));
      for (let i = 0; i < size; i++) if (chunk[i] === 10 || chunk[i] === 13) ends += 1;
    }
  } finally {
    closeSync(fd);
  }
  return Buffer.concat(chunks).toString("utf8").replace(/\r\n?/g, "\n").split("\n").slice(0, count);
}

// A note's date: its front matter's `updated`, `modified` or `created`, else its modification time.
export function noteDate(brain: string, rel: string): string {
  const path = rel.startsWith("/") ? rel : `${brain}/${rel}`;
  try {
    const head = firstLines(path, 40);
    if (head[0].trim() === "---") {
      for (const key of ["updated", "modified", "created"]) {
        for (const line of head.slice(1)) {
          if (line.trim() === "---") break;
          const m = new RegExp(`^${key}:\\s*['"]?([0-9]{4}-[0-9]{2}-[0-9]{2}(?:[ T][0-9]{2}:[0-9]{2})?)`).exec(line);
          if (m) return m[1].replace("T", " ");
        }
      }
    }
    const when = statSync(path).mtime;
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
  } catch {
    return "";
  }
}

// A grep pattern QMD's keyword search can stand in for: words, no regex syntax.
export const plainWords = (pattern: string) => /^[\p{L}\p{N}_\s.'-]+$/u.test(pattern) && !/\.\*/.test(pattern);

// The notes a session's rows read, as paths relative to the brain ending in .md.
function reads(rows: Lookup[], qmd: Qmd): Set<string> {
  const found = rows.filter((row) => row.kind === "read").flatMap((row) => row.paths ?? []).map((p) => qmd.toRel(p) || p);
  return new Set(found.filter(Boolean).map((p) => (p.endsWith(".md") ? p : `${p}.md`)));
}

// Each search rerun, at most `maxQueries`: [the flags, how many were rerun]. A search counts as
// found when the session read one of its results after it; a newer note beside that one is flagged
// when the session read it nowhere, before the search or after.
export function missedNewer(sessions: Map<string, Lookup[]>, qmd: Qmd, brain: string, maxQueries: number): [Flag[], number] {
  const flags: Flag[] = [];
  let checked = 0;
  for (const rows of sessions.values()) {
    const readAnywhere = reads(rows, qmd);
    for (const [i, row] of rows.entries()) {
      const query = row.query || "";
      if (!SEARCH.has(row.kind) || !query || (row.kind !== "qmd_query" && !plainWords(query))) continue;
      if (checked >= maxQueries) return [flags, checked];
      const readAfter = reads(rows.slice(i + 1), qmd);
      checked += 1;
      const top = qmd.top(row.kind, query);
      const hit = top.filter((p) => readAfter.has(p));
      if (!hit.length) continue;
      const dates = new Map(top.map((p) => [p, noteDate(brain, p)]));
      const newestRead = hit.map((p) => dates.get(p)!).reduce((a, b) => (b > a ? b : a));
      const lastHit = Math.max(...hit.map((p) => top.indexOf(p)));
      const folders = new Set(hit.map(folderOf));
      for (const [rank, p] of top.entries()) {
        const near = rank < lastHit || folders.has(folderOf(p)); // same topic
        if (near && !readAnywhere.has(p) && dates.get(p)! > newestRead) {
          flags.push([row.ts.slice(0, 16), row.agent, chars(query.replaceAll("\n", " / "), 80), hit.join(", "), newestRead, p, dates.get(p)!]);
        }
      }
    }
  }
  return [flags, checked];
}

// This machine's lookups of the last `days` days, in order, through query.ts. The days are this
// computer's: the start is its local midnight, and query.ts reads the log folders that moment falls
// in (they are named in UTC).
async function lookups(days: number, machines: string[]): Promise<Lookup[]> {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (days - 1));
  const tags = machines.map((m) => `'${m}'`).join(", "); // tags are letters, digits, - and _ only (MACHINE)
  const sql = "SELECT agent, session, CAST(ts AS VARCHAR) AS ts, kind, query, paths FROM lookups "
    + `WHERE machine IN (${tags}) AND ts >= CAST('${isoLocal(since)}' AS TIMESTAMPTZ) `
    + "ORDER BY agent, session, ts, tool_use_id, n";
  let out = "", err = "";
  const status = await query(["--json", "--since", isoLocal(since).slice(0, 7), sql], { out: (t) => (out += t), err: (t) => (err += t) });
  if (status) {
    writeAll(2, err);
    throw new Stop("", status);
  }
  return out.trim() ? JSON.parse(out) : [];
}

const USAGE = `usage: ${PROG} [-h] [--days DAYS] [--max-queries MAX_QUERIES] [--delay DELAY]`;
const HELP = `${USAGE}

Missed newer notes: rerun the brain searches the log holds through QMD, and flag a newer note on the
same topic that the session never read.

options:
  -h, --help            show this help message and exit
  --days DAYS           days back, today included (default 7)
  --max-queries MAX_QUERIES
  --delay DELAY         seconds between QMD calls
`;

function numberOf(option: string, value: string | true | undefined, fallback: number, whole: boolean): number {
  if (value === undefined) return fallback;
  const text = String(value).trim();
  const ok = whole ? /^[+-]?[0-9]+$/.test(text) : /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(text);
  if (!ok) throw new Stop(`${USAGE}\n${PROG}: error: argument ${option}: invalid ${whole ? "int" : "float"} value: '${value}'`);
  return Number(text);
}

export async function main(argv: string[]): Promise<number> {
  const { options } = parseArgs(argv, PROG, USAGE, HELP,
    [{ flags: ["-h", "--help"] }, { flags: ["--days"], value: "DAYS" }, { flags: ["--max-queries"], value: "MAX_QUERIES" }, { flags: ["--delay"], value: "DELAY" }], 0);
  const days = numberOf("--days", options.get("--days"), 7, true);
  const maxQueries = numberOf("--max-queries", options.get("--max-queries"), 20, true);
  const delay = numberOf("--delay", options.get("--delay"), 1, false);
  let cmd: string, brain: string, machines: string[];
  try {
    [cmd, brain, machines] = [readKey("ATLAS_QMD_CMD") || "", readKey("ATLAS_BRAIN_PATH") || "", [machine()]];
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    writeAll(2, error.message + "\n");
    return 1;
  }
  brain = expandUser(brain);
  let usable = cmd.startsWith("/");
  try {
    accessSync(cmd, constants.X_OK);
    usable &&= statSync(brain).isDirectory();
  } catch {
    usable = false;
  }
  if (!usable) {
    writeAll(2, "This needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config\n");
    return 1;
  }
  const sessions = new Map<string, Lookup[]>();
  for (const row of await lookups(Math.max(days, 1), machines)) {
    const key = JSON.stringify([row.agent, row.session]);
    sessions.set(key, [...(sessions.get(key) ?? []), row]);
  }
  const [flags, checked] = missedNewer(sessions, new Qmd(cmd, brain, delay), realpathLoose(brain), maxQueries);
  let text = `## Missed newer notes (${flags.length} in ${checked} queries rechecked)\n\n`;
  if (flags.length) {
    text += "| When | Agent | Query | Read | Read date | Newer note not read | Its date |\n| --- | --- | --- | --- | --- | --- | --- |\n";
    for (const flag of flags) text += "| " + flag.map((x) => String(x).replaceAll("|", "/")).join(" | ") + " |\n";
  }
  writeAll(1, text);
  return 0;
}

if (import.meta.main) await cli(main(process.argv.slice(2)));
