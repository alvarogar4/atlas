// Checks for ../views/lookups.sql over invented calls, and for the queries of ../README.md. Needs the
// DuckDB CLI, skipped without it. Run: `bun test` in this folder.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dir;
const CALLS: [string, string | null, string | null, string[]][] = [ // class, command, path, its kinds
  ["shell", "cd ~/my-notes && /opt/bin/qmd query 'lex: felt' -c my-notes | head -5", null, ["qmd_query"]],
  ["shell", "\"$QMD\" query felt; qmd search lamp; qmd get inbox/a.md", null, ["qmd_query", "qmd_search", "read"]],
  ["shell", "Obsidian vault=\"my-notes\" backlinks path=a.md", null, ["obsidian"]],
  ["shell", "for f in a b; do grep -n felt ~/my-notes/$f.md; done\nfind ~/my-notes -name '*.md'", null, ["grep"]],
  ["shell", "ls ~/my-notes && sed -n 1,9p ~/my-notes/a.md", null, ["read"]],
  ["shell", "qmd status; echo grep; cat setup.py; git commit -m 'read cat.md'", null, []],
  ["read", null, "~/my-notes/a.md", ["read"]], ["search", null, "~/my-notes", ["grep"]], ["write", null, "~/my-notes/a.md", []],
  ["shell", "pgrep -x Obsidian && V=my-notes && \"$O\" vault=\"$V\" backlinks file=a || echo none", null, ["obsidian"]],
];

test.skipIf(!Bun.which("duckdb"))("each call's kinds, and the README's queries run", () => {
  const lit = (v: string | null) => (v === null ? "NULL" : `'${v.replaceAll("'", "''")}'`);
  const rows = CALLS.map(([kind, command, path], i) => `(TIMESTAMPTZ '2030-01-02 03:04:0${i}+00', 'box', 'claude', 's', 'r', '/w', 'T', '${i}', false, NULL, '${kind}', ${lit(command)}, ${lit(path)}, '{}'::JSON, true, ${i === 3 ? 1 : 0})`);
  const setup = `CREATE TABLE tool_calls AS FROM (VALUES ${rows.join(", ")}) t(ts, machine, agent, session, repo, cwd, tool, tool_use_id, in_subagent, agent_type, tool_class, command, path, args, ok, "exit");\n`
    + `CREATE SCHEMA atlas_core; USE atlas_core;\n${readFileSync(join(here, "../views/lookups.sql"), "utf8")}\nUSE main;\n`;
  const query = (sql: string) => {
    const done = Bun.spawnSync(["duckdb", "-json", "-bail", ":memory:"], { stdin: Buffer.from(setup + sql), env: { ...process.env, AI_AGENT: "" } });
    expect(done.stderr.toString()).toBe("");
    return JSON.parse(done.stdout.toString().trim() || "[]");
  };
  const found = query("SELECT tool_use_id AS id, list(kind ORDER BY kind) AS kinds FROM atlas_core.lookups GROUP BY ALL;");
  const kinds = new Map(found.map((r: { id: string; kinds: string[] }) => [r.id, r.kinds]));
  expect(CALLS.map((c, i) => [c[1], kinds.get(String(i)) ?? []])).toEqual(CALLS.map((c) => [c[1], c[3]]));
  const queries = [...readFileSync(join(here, "../README.md"), "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => query(m[1]));
  expect(queries.map((r) => r.length > 0)).toEqual([true, true]);
});
