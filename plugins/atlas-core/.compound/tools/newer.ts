// Missed newer notes: `<rows> | bun --no-env-file --config=/dev/null newer.ts [--max-queries 20]
// [--delay 1]` reruns the searches of the rows it reads on stdin (the JSON of atlas-compound's
// analytics query over atlas_core.lookups, ../README.md) through QMD's read-only `query` or `search`
// (top 10, from the brain folder), and flags a newer note on the same topic (ranked above a note the
// session read after the search, or in its folder) that the session never read. It needs
// ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH, exported or in the Atlas config, and writes
// nothing.
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";

const SEARCH = new Set(["qmd_query", "qmd_search", "grep", "obsidian"]);

export type Lookup = { agent: string; session: string; ts: string; kind: string; query: string | null; paths: string[] | null };
type Flag = [string, string, string, string, string, string, string];

// An absolute path with its links resolved as far as it exists; the rest is kept as written.
function realpathLoose(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(realpathLoose(up), basename(path));
  }
}

const home = () => process.env.HOME || homedir();
const expandUser = (path: string) => (path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path);

// One Atlas config key: exported, else the file's last line for it (an empty line turns it off).
export function readKey(name: string): string {
  if (process.env[name]) return process.env[name] ?? "";
  const file = process.env.ATLAS_CONFIG || join(home(), ".config", "atlas", ".env");
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  const lines = text.split(/\r?\n/).map((line) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`).exec(line)?.[1]).filter((v) => v !== undefined);
  return (lines.at(-1) ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
}

// A date and time of this computer's zone, `YYYY-MM-DDTHH:MM`.
function localTime(when: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`;
}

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
    return localTime(statSync(path).mtime).replace("T", " ");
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

const USAGE = "usage: newer.ts [-h] [--max-queries MAX_QUERIES] [--delay DELAY] < rows.json";
const HELP = `${USAGE}

Flag newer notes on the topic of a logged brain search that the session never read. Stdin: the JSON
rows of atlas_core.lookups (agent, session, ts, kind, query, paths), in order.
--max-queries: searches rerun at most (default 20); --delay: seconds between QMD calls (default 1)
`;

export async function main(argv: string[], input: string): Promise<[number, string]> {
  const { values } = parseArgs({ args: argv, options: { "max-queries": { type: "string" }, delay: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) return [0, HELP];
  const [maxQueries, delay] = [values["max-queries"] ?? "20", values.delay ?? "1"].map(Number);
  if (![maxQueries, delay].every(Number.isFinite)) return [2, `${USAGE}\n--max-queries and --delay take numbers\n`];
  const [cmd, brain] = [readKey("ATLAS_QMD_CMD"), expandUser(readKey("ATLAS_BRAIN_PATH"))];
  try {
    if (!cmd.startsWith("/") || !statSync(brain).isDirectory()) throw new Error();
    accessSync(cmd, constants.X_OK);
  } catch {
    return [1, "This needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config\n"];
  }
  let rows: Lookup[];
  try {
    rows = input.trim() ? JSON.parse(input) : [];
    if (!Array.isArray(rows) || !rows.every((row) => typeof row === "object" && row !== null && !Array.isArray(row))) throw new Error();
  } catch {
    return [2, `${USAGE}\nstdin is not a JSON list of rows\n`];
  }
  // The query tool prints nothing for no rows: say so, so a pipe that gave nothing never reads as a check.
  if (!rows.length) return [0, "## Missed newer notes: no lookups on stdin, nothing rechecked\n"];
  const sessions = new Map<string, Lookup[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.agent, row.session]);
    sessions.set(key, [...(sessions.get(key) ?? []), row]);
  }
  const [found, checked] = missedNewer(sessions, new Qmd(cmd, brain, delay), realpathLoose(brain), maxQueries);
  let text = `## Missed newer notes (${found.length} in ${checked} queries rechecked)\n\n`;
  if (found.length) {
    text += "| When | Agent | Query | Read | Read date | Newer note not read | Its date |\n| --- | --- | --- | --- | --- | --- | --- |\n";
    for (const flag of found) text += "| " + flag.map((x) => String(x).replaceAll("|", "/")).join(" | ") + " |\n";
  }
  return [0, text];
}

if (import.meta.main) {
  const [status, text] = await main(process.argv.slice(2), await Bun.stdin.text());
  (status ? process.stderr : process.stdout).write(text);
  process.exit(status);
}
