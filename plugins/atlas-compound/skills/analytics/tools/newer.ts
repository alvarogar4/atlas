// Missed newer notes: `bun --no-env-file --config=/dev/null newer.ts [--days 7] [--max-queries 20]
// [--delay 1]` reruns this machine's searches of the `lookups` view through QMD's read-only `query`
// or `search` (top 10, from the brain folder) and flags a newer note on the same topic (ranked above
// a note the session read after the search, or in its folder) that the session never read. It needs
// ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config, and writes nothing.
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { dirname, relative } from "node:path";
import { ConfigError, expandUser, machine, readKey, realpathLoose } from "../../setup/tools/config.ts";
import { cli, flags, isoLocal, main as query, Stop, writeAll } from "./query.ts";

const SEARCH = new Set(["qmd_query", "qmd_search", "grep", "obsidian"]);

export type Lookup = { agent: string; session: string; ts: string; kind: string; query: string | null; paths: string[] | null };
type Flag = [string, string, string, string, string, string, string];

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

// A note's date: its front matter's `updated`, `modified` or `created`, else its modification time.
export function noteDate(brain: string, rel: string): string {
  const path = rel.startsWith("/") ? rel : `${brain}/${rel}`;
  try {
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, "utf8"))?.[1] ?? "";
    for (const key of ["updated", "modified", "created"]) {
      const m = new RegExp(`^${key}:\\s*['"]?([0-9]{4}-[0-9]{2}-[0-9]{2}(?:[ T][0-9]{2}:[0-9]{2})?)`, "m").exec(head);
      if (m) return m[1].replace("T", " ");
    }
    return isoLocal(statSync(path).mtime).slice(0, 16).replace("T", " ");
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
      const folders = new Set(hit.map((p) => dirname(p)));
      for (const [rank, p] of top.entries()) {
        const near = rank < lastHit || folders.has(dirname(p)); // same topic
        if (near && !readAnywhere.has(p) && dates.get(p)! > newestRead) {
          flags.push([row.ts.slice(0, 16), row.agent, query.replaceAll("\n", " / ").slice(0, 80), hit.join(", "), newestRead, p, dates.get(p)!]);
        }
      }
    }
  }
  return [flags, checked];
}

// This machine's lookups of the last `days` days, in order, through query.ts. The days are this
// computer's: the start is its local midnight.
async function lookups(days: number, tag: string): Promise<Lookup[]> {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (days - 1));
  const sql = "SELECT agent, session, CAST(ts AS VARCHAR) AS ts, kind, query, paths FROM lookups "
    + `WHERE machine = '${tag}' AND ts >= CAST('${isoLocal(since)}' AS TIMESTAMPTZ) ` // a tag is letters, digits, - and _ only
    + "ORDER BY agent, session, ts, tool_use_id, n";
  let out = "", err = "";
  const status = await query(["--json", "--since", isoLocal(since).slice(0, 7), sql], { out: (t) => (out += t), err: (t) => (err += t) });
  if (status) {
    writeAll(2, err);
    throw new Stop("", status);
  }
  return out.trim() ? JSON.parse(out) : [];
}

const USAGE = "usage: newer.ts [-h] [--days DAYS] [--max-queries MAX_QUERIES] [--delay DELAY]";
const HELP = `${USAGE}

Flag newer notes on the topic of a logged brain search that the session never read.
--days: days back, today included (default 7); --max-queries (default 20); --delay: seconds between QMD calls (default 1)
`;

export async function main(argv: string[]): Promise<number> {
  const { values } = flags(argv, { days: { type: "string" }, "max-queries": { type: "string" }, delay: { type: "string" } }, USAGE, HELP, 0);
  const [days, maxQueries, delay] = [values.days ?? "7", values["max-queries"] ?? "20", values.delay ?? "1"].map(Number);
  if (![days, maxQueries, delay].every(Number.isFinite)) throw new Stop(`${USAGE}\n--days, --max-queries and --delay take numbers`);
  let cmd = "", brain = "", tag = "";
  try {
    [cmd, brain, tag] = [readKey("ATLAS_QMD_CMD") || "", expandUser(readKey("ATLAS_BRAIN_PATH") || ""), machine()];
    if (!cmd.startsWith("/") || !statSync(brain).isDirectory()) throw new Error();
    accessSync(cmd, constants.X_OK);
  } catch (error) {
    writeAll(2, (error instanceof ConfigError ? error.message : "This needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config") + "\n");
    return 1;
  }
  const sessions = new Map<string, Lookup[]>();
  for (const row of await lookups(Math.max(days, 1), tag)) {
    const key = JSON.stringify([row.agent, row.session]);
    sessions.set(key, [...(sessions.get(key) ?? []), row]);
  }
  const [found, checked] = missedNewer(sessions, new Qmd(cmd, brain, delay), realpathLoose(brain), maxQueries);
  let text = `## Missed newer notes (${found.length} in ${checked} queries rechecked)\n\n`;
  if (found.length) {
    text += "| When | Agent | Query | Read | Read date | Newer note not read | Its date |\n| --- | --- | --- | --- | --- | --- | --- |\n";
    for (const flag of found) text += "| " + flag.map((x) => String(x).replaceAll("|", "/")).join(" | ") + " |\n";
  }
  writeAll(1, text);
  return 0;
}

if (import.meta.main) await cli(main(process.argv.slice(2)));
