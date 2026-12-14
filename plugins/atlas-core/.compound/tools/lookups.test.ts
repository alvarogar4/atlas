// Checks for views/lookups.sql: the view and the README's queries over invented log rows, in DuckDB as
// the analytics skill loads them. Run: `bun test` in this folder.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const VIEW = readFileSync(join(import.meta.dir, "..", "views", "lookups.sql"), "utf8");
const README = readFileSync(join(import.meta.dir, "..", "README.md"), "utf8");
const DUCKDB = Bun.which("duckdb");
const HOME = "/home/me";

// A program of a shell call as the analytics `commands` table has it, with the lookup the view should
// make of it (`[kind, tool, query, paths]`), or null for none. `dir` is written from `~`.
type Shell = { program: string; args: string[]; dir?: string; input?: string; pattern?: string; targets?: string[]; from_pipe?: boolean; exit?: number; out_lines?: number };
const SHELL: [Shell, unknown][] = [
  [{ program: "cat", args: ["inbox/a.md"], dir: "~/notes" }, ["read", "cat", null, ["inbox/a.md"]]],
  [{ program: "cat", args: ["/home/me/notes/x/y/z/k/../../../../../other/a.md"] }, null], // `..` out of the brain
  [{ program: "cat", args: [`/home/me/notes/${"d/".repeat(7)}${"../".repeat(8)}other/a.md`] }, null], // deeper than tidy() resolves
  [{ program: "cat", args: ["~/notes2/a.md"] }, null], // a folder named like the brain, not in it
  [{ program: "/opt/qmd/bin/qmd", args: ["get", "qmd://notes/../other/a.md"] }, null],
  [{ program: "/opt/qmd/bin/qmd", args: ["get", "qmd://other/nothere/zz.md"] }, null], // another collection
  [{ program: "/opt/qmd/bin/qmd", args: ["get", "qmd://notes/inbox/b.md:12"] }, ["read", "qmd", null, ["inbox/b.md"]]],
  [{ program: "qmd", args: ["query", "-c", "notes", "acme price"], dir: "~" }, ["qmd_query", "qmd", "acme price", null]], // qmd by name, from anywhere
  [{ program: "qmd", args: ["search", "-c", "other", "acme"] }, null],
  [{ program: "$Q", args: ["search", "-c", "notes", "felt"], dir: "~/notes" }, ["qmd_search", "qmd", "felt", null]],
  [{ program: "$Q", args: ["search", "-c", "notes", "felt"], dir: "~" }, null], // a variable is QMD only from the brain
  [{ program: "obsidian", args: ["read", "vault=notes", "file=../../other/inbox/a"] }, ["read", "obsidian read", null, []]],
  [{ program: "/Applications/Obsidian.app/Contents/MacOS/Obsidian", args: ["search", "vault=notes", "query=felt"] }, ["obsidian", "obsidian search", "felt", null]],
  [{ program: "obsidian", args: ["search", "vault=other", "query=felt"] }, null],
  [{ program: "grep", args: ["-rn", "acme", "/home/me/notes"], pattern: "acme", targets: ["/home/me/notes"], from_pipe: false }, ["grep", "grep", "acme", null]],
  [{ program: "grep", args: ["-e", "-r"], dir: "~/notes", pattern: "-r", targets: [], from_pipe: true }, null], // searches a pipe
  [{ program: "git", args: ["grep", "acme"], dir: "~/notes", pattern: "acme", targets: [], from_pipe: false }, ["grep", "git grep", "acme", null]],
  [{ program: "grep", args: ["acme"], dir: "~/notes", input: "/other/a.md", pattern: "acme", targets: ["/other/a.md"], from_pipe: false }, null], // reads another file
  [{ program: "rg", args: ["-il", "felt", "."], dir: "~/notes", pattern: "felt", targets: ["."], from_pipe: false, exit: 1, out_lines: 0 }, ["grep", "rg", "felt", null]],
  [{ program: "find", args: [".", "-name", "*felt*"], dir: "~/notes" }, ["grep", "find", "*felt*", null]],
  [{ program: "sed", args: ["-i", "s/a/b/", "inbox/a.md"], dir: "~/notes" }, null], // an edit
];
// A read or search tool's call as the `tool_calls` view has it: [tool, class, path, pattern].
const TOOLS: [string[], unknown][] = [
  [["Read", "read", "/home/me/notes/inbox/c.md", ""], ["read", "Read", null, ["inbox/c.md"]]],
  [["Grep", "search", "/home/me/notes", "felt"], ["grep", "Grep", "felt", null]],
  [["Read", "read", "/home/me/other/c.md", ""], null],
];

const lit = (v: unknown): string => (v === undefined || v === null ? "NULL" : Array.isArray(v) ? `[${v.map(lit).join(", ")}]::VARCHAR[]`
  : typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : String(v));
const at = (i: number) => lit(`2030-01-01 10:${String(i).padStart(2, "0")}:00+00`);

function world(brain: string | null): string {
  const shell = SHELL.map(([s], i) => `(${at(i)}, 'box', 'claude', 's${i}', 'Bash', 'c${i}', 1, ${lit(s.program)}, ${lit(s.program.split("/").at(-1))}, `
    + `${lit(s.args)}, ${lit(s.dir ?? "~")}, ${lit(s.input)}, ${lit(s.pattern)}, ${lit(s.targets)}, ${lit(s.from_pipe)}, ${lit(s.exit)}, ${lit(s.out_lines)})`);
  const tools = TOOLS.map(([[tool, kind, path, pattern]], i) => `(${at(40 + i)}, 'box', 'claude', 't${i}', ${lit(tool)}, 'u${i}', ${lit(kind)}, ${lit(path)}, '~', `
    + `${lit(JSON.stringify(pattern ? { pattern } : {}))})`);
  return `CREATE TABLE commands AS SELECT ts::TIMESTAMPTZ AS ts, machine, agent, session, NULL::VARCHAR AS repo, tool, tool_use_id, false AS in_subagent,
      NULL::VARCHAR AS agent_type, n::BIGINT AS n, program, name, args, false AS piped, NULL::VARCHAR AS via, dir, input, pattern, targets, from_pipe,
      "exit"::BIGINT AS "exit", out_lines::BIGINT AS out_lines
    FROM (VALUES ${shell.join(",\n")}) v(ts, machine, agent, session, tool, tool_use_id, n, program, name, args, dir, input, pattern, targets, from_pipe, "exit", out_lines);
  CREATE TABLE tool_calls AS SELECT ts::TIMESTAMPTZ AS ts, machine, agent, session, NULL::VARCHAR AS repo, tool, tool_use_id, false AS in_subagent,
      NULL::VARCHAR AS agent_type, tool_class, path, cwd, args::JSON AS args
    FROM (VALUES ${tools.join(",\n")}) v(ts, machine, agent, session, tool, tool_use_id, tool_class, path, cwd, args);
  SET VARIABLE HOME = ${lit(HOME)}; SET VARIABLE ATLAS_BRAIN_PATH = ${lit(brain)};
  SET VARIABLE ATLAS_QMD_CMD = '/opt/qmd/bin/qmd'; SET VARIABLE ATLAS_OBSIDIAN_CMD = NULL;
  CREATE SCHEMA atlas_core; USE atlas_core;
  ${VIEW.trimEnd()}
  ;
  USE memory.main;
  `;
}

function query(brain: string | null, sql: string): Record<string, unknown>[] {
  const env = { ...process.env, AI_AGENT: "" };
  const done = Bun.spawnSync([DUCKDB!, "-json", "-bail", ":memory:"], { stdin: new TextEncoder().encode(world(brain) + sql), env });
  if (done.exitCode) throw new Error(done.stderr.toString());
  const out = done.stdout.toString().trim();
  return out ? JSON.parse(out) : [];
}

test.skipIf(!DUCKDB)("each search or read of the brain, and nothing outside it", () => {
  const rows = query(`${HOME}/notes/`, `SELECT session, kind, tool, query, paths, hits, "exit" FROM atlas_core.lookups ORDER BY session;`);
  const got = new Map(rows.map((r) => [r.session, [r.kind, r.tool, r.query, r.paths]]));
  for (const [i, [shell, want]] of SHELL.entries()) expect([shell.program, shell.args, got.get(`s${i}`) ?? null]).toEqual([shell.program, shell.args, want]);
  for (const [i, [tool, want]] of TOOLS.entries()) expect([tool, got.get(`t${i}`) ?? null]).toEqual([tool, want]);
  expect(rows.filter((r) => r.tool === "rg").map((r) => [r.hits, r.exit])).toEqual([[0, 1]]);
  expect(query(null, "SELECT count(*) AS n FROM atlas_core.lookups;")).toEqual([{ n: 0 }]); // no brain: no lookups
});

test.skipIf(!DUCKDB)("the README's queries run over the view", () => {
  const queries = [...README.matchAll(/^#### (.+)\n(?:.*\n)*?```sql\n([\s\S]*?)```/gm)].map((m) => [m[1], m[2]]);
  expect(queries.length).toBe(3);
  for (const [title, sql] of queries) expect([title, Array.isArray(query(`${HOME}/notes`, sql))]).toEqual([title, true]);
  const [, nothing] = queries.find(([title]) => title.includes("found nothing"))!;
  expect(query(`${HOME}/notes`, nothing).map((r) => [r.kind, r.tool, r.query])).toEqual([["grep", "rg", "felt"]]);
});
