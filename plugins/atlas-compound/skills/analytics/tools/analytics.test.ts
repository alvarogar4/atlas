// Checks for query.ts: what it makes of the files before DuckDB starts, then, with DuckDB on PATH, the
// tables and views on an empty data folder and on a generated log, every query of
// ../reference/queries.md, the lock on DuckDB, the view files, and the end of every DuckDB it starts.
// Run: `bun test skills/analytics` from the plugin's folder, with `duckdb` on PATH.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import {
  childEnv, dotLine, evalRows, extraKind, FEEDBACK, feedbackRows, fits, frontMatter, g, harness, issueNumber, lit, moment, name, PARTIAL,
  parseJson, SKIPPED, table,
} from "./query.ts";
import {
  changed, claude, codex, cookbook, DAY, duckdbLeft, entry, errors, evalRun, fresh, generate, generateEvals, generateFeedback, gitInit,
  goneWithin, grok, HAS_DUCKDB, HAS_RSYNC, Log, NOTE, now, S0, S1, S2, S3, S3_CHILD, S4, stateBase, tree, values, World,
} from "./test-world.ts";
import { type Lookup, missedNewer, noteDate, Qmd } from "./newer.ts";
import { plan, Refused } from "./pull.ts";

const LONG = 120_000;
const queries = cookbook();
const asked = new Map(queries);
const token = () => "gh" + "p_" + "a1B2".repeat(9); // a GitHub token shape, made at run time

describe("before DuckDB starts", () => {
  test("SQL literals and identifiers are escaped", () => {
    expect([lit("it's"), name('a"b')]).toEqual(["'it''s'", '"a""b"']);
  });

  test("DuckDB gets its own home and temp folder and PATH, never AI_AGENT or the config", () => {
    process.env.AI_AGENT = "claude-code";
    const env = childEnv("/w");
    delete process.env.AI_AGENT;
    expect(Object.keys(env).filter((k) => !["TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM"].includes(k)).sort()).toEqual(["HOME", "PATH", "TMPDIR"]);
  });

  test("numbers keep Python's kinds: a whole number is an integer, any other a float", () => {
    const row = parseJson('{"a": 1, "b": 1.0, "c": 12345678901234567890, "d": 1e400}') as Record<string, unknown>;
    expect([typeof row.a, typeof row.b, row.c, row.d]).toEqual(["bigint", "number", 12345678901234567890n, Infinity]);
  });

  test("the type of an extra column", () => {
    const kinds = [[], ["a"], [true, false], [1n, 2n], [1n, 2.5], [1n, "a"], [[1n]], [{ a: 1n }], [2n ** 70n], [1.0, 2.0]];
    expect(kinds.map(extraKind)).toEqual(["VARCHAR", "VARCHAR", "BOOLEAN", "BIGINT", "DOUBLE", "JSON", "JSON", "JSON", "DOUBLE", "DOUBLE"]);
  });

  test("an extra key that is empty, unprintable or a case variant of a column taken is no column", () => {
    const work = fresh("units");
    const sql = table("t", [["status", "VARCHAR"]], [{ status: "a", Status: 1n, "": 2n, "a\nb": 3n, Extra: 4n, extra: 5n, ok: 6n }], work);
    expect(sql.slice(sql.indexOf("columns="))).toBe("columns={'status': 'VARCHAR', 'Extra': 'BIGINT', 'ok': 'BIGINT'});\n");
  });

  test("a value that does not fit its column is left empty", () => {
    const cases: [unknown, string][] = [[1n, "BIGINT"], [true, "BIGINT"], ["1", "BIGINT"], [1.0, "BIGINT"], [1.5, "DOUBLE"], [NaN, "DOUBLE"],
      ["yes", "BOOLEAN"], [false, "BOOLEAN"], ["2030-01-02", "DATE"], ["soon", "DATE"], ["2030-01-02T03:04:05.123Z", "TIMESTAMPTZ"],
      ["not a time", "TIMESTAMPTZ"], [5n, "VARCHAR"], [[1n], "JSON"], [10n ** 400n, "DOUBLE"]];
    expect(cases.map(([v, k]) => fits(v, k))).toEqual([1n, null, null, null, 1.5, null, null, false, "2030-01-02", null,
      "2030-01-02T03:04:05.123Z", null, null, [1n], null]);
  });

  test("a time stamp that exists on the calendar", () => {
    const stamps = ["2030-01-02", "2030-02-30", "2028-02-29", "2030-01-02T03:04:05.123Z", "2030-01-02T25:00:00Z", "2030-01-02 03:04+01:00", "soon"];
    expect(stamps.map(moment)).toEqual([true, false, true, true, false, true, false]);
  });

  test("front matter, read tolerantly", () => {
    const meta = frontMatter("---\nid: a1\ntitle: \"With: a colon\"\nstatus: 'open'\nnot a field\n bad key!: x\nempty:\n---\nbody: no\n");
    expect(Object.fromEntries(meta)).toEqual({ id: "a1", title: "With: a colon", status: "open", empty: "" });
    expect([frontMatter("# No frontmatter\n").size, Object.fromEntries(frontMatter("---\r\nid: crlf\r\n---\r\n"))]).toEqual([0, { id: "crlf" }]);
  });

  test("an issue number: issue_number, else the /issues/<n> part of the address, never another number in it", () => {
    const metas = [{ issue: "https://github.com/team2/demo/issues/17" }, { issue: "#12" }, { issue: "see 3" },
      { issue_number: "40", issue: "https://github.com/team2/demo/issues/17" }, { issue: "https://github.com/team2/demo/pull/5" }];
    expect(metas.map((m) => issueNumber(new Map(Object.entries(m))))).toEqual([17n, 12n, null, 40n, null]);
  });

  test("an entry's agent: the one harness its Agent line names", () => {
    const lines = ["Claude Code", "codex", "Grok 4", "{Claude Code, Codex, Grok or another}", "another", null];
    expect(lines.map(harness)).toEqual(["claude", "codex", "grok", null, null, null]);
  });

  test("a line that starts with a dot, after any space, on any line", () => {
    const texts = ["SELECT 1", ".sh x", "SELECT 1;\n  .output f", "SELECT 1;\r.shell x", "SELECT 1;\u2028.shell x", "SELECT 1;\n\x1c.shell x", "SELECT '.5'"];
    expect(texts.map(dotLine)).toEqual([false, true, true, true, true, true, false]);
  });

  test("seconds written as Python writes them", () => {
    expect([300, 2, 0.5, 1e-5, 1234567, 999999.5].map(g)).toEqual(["300", "2", "0.5", "1e-05", "1.23457e+06", "1e+06"]);
  });

  test("feedback: the title from the file name less the entry's own id; the machine is the folder's", () => {
    const entries = join(fresh("units"), "feedback", "box-a");
    mkdirSync(entries, { recursive: true });
    writeFileSync(join(entries, "2030-01-08-the-words-of-a-title-0123abcd.md"), "---\nid: 0123abcd\nstatus: draft\nmachine: elsewhere\n---\n");
    writeFileSync(join(entries, "2030-01-09-ends-like-an-id-deadbeef.md"), "---\nstatus: draft\n---\n");
    const rows = feedbackRows([{ plugin: null, folder: join(entries, "..") }]);
    expect(rows.map((r) => [r.title, r.machine])).toEqual([["2030-01-08-the-words-of-a-title", "box-a"], ["2030-01-09-ends-like-an-id-deadbeef", "box-a"]]);
  });

  test("feedback: a credential anywhere in an entry, the session line included, is read as [redacted]", () => {
    const entries = join(fresh("units"), "feedback", "laptop");
    const secret = token();
    entry(entries, secret, { id: "0000aaaa", status: "dismissed", created: "2030-01-02T08:00:00Z", plugin: "demo-plugin",
      title: `Login fails with ${secret}`, reason: `pasted the token ${secret} by mistake`, dismissed: "2030-01-02T09:00:00Z",
      pr: `https://x-access-token:${secret}@github.com/example/tool-shed/pull/3` });
    const [row] = feedbackRows([{ plugin: null, folder: join(entries, "..") }]);
    expect(JSON.stringify(row)).not.toContain(secret);
    expect([row.reason, row.title, row.session]).toEqual(["pasted the token [redacted] by mistake", "Login fails with [redacted]", "[redacted]"]);
  });
});

describe("loaders", () => {
  test("eval runs: loaded only with both derived files whole; machine and run id from the folder", () => {
    const place = join(fresh("loaders"), "evals");
    const claimed = { run_id: "claimed", machine: "claimed", complete: true }; // what a copied manifest may say
    evalRun(join(place, "laptop", "sound"), claimed, [{ agent: "claude", case: "a", machine: "box-z", run_id: "other" }], [{ level: "case", case: "a" }]);
    writeFileSync(join(place, "laptop", "sound", "derived", "trials.jsonl"), readFileSync(join(place, "laptop", "sound", "derived", "trials.jsonl"), "utf8") + "\n  \n");
    evalRun(join(place, "laptop", "no-pairs"), claimed, [{ agent: "claude", case: "a" }]);
    rmSync(join(place, "laptop", "no-pairs", "derived", "pairs.jsonl"));
    evalRun(join(place, "laptop", "cut-short"), claimed, [{ agent: "claude", case: "a" }, '{"agent": "claude", "ca']);
    mkdirSync(join(place, "laptop", "running"), { recursive: true });
    writeFileSync(join(place, "laptop", "running", "manifest.json"), JSON.stringify({ ...claimed, complete: false, status: "running" }));
    mkdirSync(join(place, "laptop", "folder-named", "manifest.json"), { recursive: true });
    mkdirSync(join(place, "laptop", "broken"), { recursive: true });
    writeFileSync(join(place, "laptop", "broken", "manifest.json"), '{"complete": tru');
    SKIPPED.clear();
    const where = { plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 };
    const [runs, trials, pairs] = evalRows([where]);
    expect(runs.map((r) => [r.run_id, r.machine, r.complete, r.loaded])).toEqual([
      ["cut-short", "laptop", true, false], ["no-pairs", "laptop", true, false], ["running", "laptop", false, false], ["sound", "laptop", true, true]]);
    expect([...trials, ...pairs].filter((r) => String(r.folder).endsWith("sound")).map((r) => [r.run_id, r.machine, r.loaded]))
      .toEqual([["sound", "laptop", true], ["sound", "laptop", true]]);
    expect([where.runs, where.complete, where.not_loaded, where.unreadable]).toEqual([4, 3, 3, 2]);
    expect([...SKIPPED].map(([reason, [count]]) => [reason, count]).sort()).toEqual([
      [`derived file of an eval run marked complete: missing, so ${PARTIAL}`, 1],
      [`derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}`, 1],
      ["eval manifest: cannot be read", 1], ["eval manifest: not a JSON object", 1]].sort());
  });

  test("eval runs: a credential in any text of a manifest, a trial or a pair is read as [redacted]", () => {
    const place = join(fresh("loaders"), "evals");
    const secret = token();
    evalRun(join(place, "laptop", "run"), { complete: true, error: `auth failed with ${secret}`, agents: { claude: { model: `m-${secret}` } } },
      [{ agent: "claude", case: "a", model: `m ${secret}`, checks: [{ [secret]: secret }] }, { agent: "claude", case: "b", model: null }],
      [{ level: "case", case: "a", note: `seen ${secret}` }]);
    const [runs, trials, pairs] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect(JSON.stringify([runs, trials, pairs])).not.toContain(secret);
    expect([runs[0].error, trials.map((t) => t.model), trials[0].checks, pairs[0].note]).toEqual(["auth failed with [redacted]",
      ["m [redacted]", "m-[redacted]"], [{ "[redacted]": "[redacted]" }], "seen [redacted]"]);
  });

  test("eval runs: NaN and Infinity, as Python wrote them, are numbers and the run loads whole", () => {
    const place = join(fresh("loaders"), "evals");
    evalRun(join(place, "laptop", "run"), { complete: true }, ['{"agent": "claude", "case": "a", "cost_usd": NaN, "score": Infinity, "low": -Infinity, "n": 3}'],
      ['{"level": "case", "case": "a", "delta": NaN}']);
    writeFileSync(join(place, "laptop", "run", "manifest.json"), '{"complete": true, "mean": NaN}');
    SKIPPED.clear();
    const [runs, trials, pairs] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect([runs[0].loaded, runs[0].mean, trials[0].cost_usd, trials[0].score, trials[0].low, trials[0].n, pairs[0].delta, SKIPPED.size])
      .toEqual([true, NaN, NaN, Infinity, -Infinity, 3n, NaN, 0]);
  });

  test("eval runs: a bare NaN or Infinity as a property name is no JSON object, so the run is not loaded whole", () => {
    const place = join(fresh("loaders"), "evals");
    evalRun(join(place, "laptop", "run"), { complete: true }, ['{"case": "broken", NaN: 1}', '{"case": "nested", "x": {Infinity: 2}}']);
    SKIPPED.clear();
    const [runs, trials] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect([runs[0].loaded, trials.length, [...SKIPPED].map(([reason, [count]]) => [reason, count])])
      .toEqual([false, 0, [[`derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}`, 1]]]);
  });

  test("eval runs: each check keeps its own result when two labels redact alike", () => {
    const place = join(fresh("loaders"), "evals");
    const checks = { "ssh://lint@ci.example/job": false, "ssh://test@ci.example/job": true, "ssh://[redacted]@ci.example/job (2)": true };
    evalRun(join(place, "laptop", "run"), { complete: true }, [{ agent: "claude", case: "a", checks }]);
    const [, trials] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect(trials[0].checks).toEqual({ "ssh://[redacted]@ci.example/job": false, "ssh://[redacted]@ci.example/job (2)": true,
      "ssh://[redacted]@ci.example/job (2) (2)": true });
  });

  test("eval runs: two labels that redact alike get the same names in every row, whatever the order of their keys", () => {
    const place = join(fresh("loaders"), "evals");
    const [lint, test] = ["ssh://lint@ci.example/job", "ssh://test@ci.example/job"];
    evalRun(join(place, "laptop", "run"), { complete: true },
      [{ agent: "claude", case: "a", checks: { [lint]: false, [test]: true } }, { agent: "claude", case: "b", checks: { [test]: true, [lint]: false } }]);
    const [, trials] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    const both = { "ssh://[redacted]@ci.example/job": false, "ssh://[redacted]@ci.example/job (2)": true };
    expect([trials[0].checks, trials[1].checks, Object.keys(trials[1].checks as object)]).toEqual([both, both,
      ["ssh://[redacted]@ci.example/job (2)", "ssh://[redacted]@ci.example/job"]]);
  });

  test("eval runs: a label with a lone surrogate keeps its own result beside a `?` label", () => {
    const place = join(fresh("loaders"), "evals");
    evalRun(join(place, "laptop", "run"), { complete: true }, ['{"agent": "claude", "case": "a", "checks": {"\\ud800": true, "?": false}}']);
    const [, trials] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect(trials[0].checks).toEqual({ "?": false, "? (2)": true });
  });

  test("eval runs: a string or number under a key named like a credential is read as [redacted]", () => {
    const place = join(fresh("loaders"), "evals");
    const details = { password: "sample-value", api_key: 12345, token: "", pass: true, note: "kept", nested: { client_secret: "plain words" } };
    evalRun(join(place, "laptop", "run"), { complete: true, auth: "sample-value" }, [{ agent: "claude", case: "a", details }]);
    const [runs, trials] = evalRows([{ plugin: "demo-plugin", place: "plugin", folder: place, depth: 2 }]);
    expect([runs[0].auth, trials[0].details]).toEqual(["[redacted]",
      { password: "[redacted]", api_key: "[redacted]", token: "", pass: true, note: "kept", nested: { client_secret: "[redacted]" } }]);
  });

  test("feedback: a folder named like an entry is left out and said so; agent and old category names", () => {
    const entries = join(fresh("loaders"), "feedback", "laptop");
    mkdirSync(join(entries, "2030-01-01-a-folder.md"), { recursive: true });
    writeFileSync(join(entries, "2030-01-02-odd-0000cccc.md"), '---\nid: 0000cccc\ntitle: "\\ud800"\n---\n');
    writeFileSync(join(entries, "2030-01-03-sound-0000dddd.md"), "---\nid: 0000dddd\ncategory: wrong-approach\n---\n\n- Agent: Codex\n");
    writeFileSync(join(entries, "2030-01-04-agy-0000eeee.md"), "---\nid: 0000eeee\n---\n\n- Agent: Antigravity\n");
    SKIPPED.clear();
    const rows = feedbackRows([{ plugin: null, folder: join(entries, "..") }]);
    expect(rows.map((r) => [r.id, r.agent, r.category])).toEqual([["0000cccc", null, null], ["0000dddd", "codex", "wrong-pattern"], ["0000eeee", "antigravity", null]]);
    expect([...SKIPPED.keys()]).toEqual(["feedback entry: cannot be read"]);
    const work = fresh("loaders");
    table("feedback", FEEDBACK, rows, work, false);
    expect(readFileSync(join(work, "feedback.jsonl"), "utf8").split('"title":"?"').length - 1).toBe(1);
    SKIPPED.clear();
  });

  test("feedback and runs are read in every checkout that lists a plugin; the log where the hook writes", () => {
    const world = new World(fresh("loaders"), "two-checkouts");
    world.marketplace(["demo"]);
    const second = join(world.root, "fork");
    cpSync(world.repo, second, { recursive: true, filter: (src) => !src.includes("/.git") });
    gitInit(second);
    world.lines.push(`ATLAS_COMPOUND_REPO=${second}`);
    world.write();
    const code = `import { sources } from ${JSON.stringify(join(import.meta.dir, "query.ts"))}; const f = sources(); console.log(JSON.stringify({ ...f, plugins: [...f.plugins] }));`;
    const found = JSON.parse(world.script(code).stdout);
    const exported = JSON.parse(world.script(code, [], { ATLAS_COMPOUND_DATA: join(second, "exported") }).stdout);
    expect(exported.logs).toBe(found.logs); // an exported ATLAS_COMPOUND_DATA does not move the log
    expect(exported.evals.filter((f: { place: string }) => f.place === "data").map((f: { folder: string }) => f.folder)).toEqual([join(second, "exported", "evals")]);
    const local = (repo: string, plugin: string | null, kind: string) => join(repo, ".compound", ".local", plugin ?? "_repo", kind);
    expect(found.feedback.map((f: { plugin: string | null; folder: string }) => [f.plugin, f.folder])).toEqual([
      [null, local(world.repo, null, "feedback")], [null, local(second, null, "feedback")],
      ["demo-plugin", local(world.repo, "demo-plugin", "feedback")], ["demo-plugin", local(second, "demo-plugin", "feedback")]]);
    expect(found.evals.filter((f: { place: string }) => f.place === "plugin").map((f: { plugin: string; folder: string; depth: number }) => [f.plugin, f.folder, f.depth]))
      .toEqual([["demo-plugin", local(world.repo, "demo-plugin", "evals"), 2], ["demo-plugin", local(second, "demo-plugin", "evals"), 2]]);
  });
});

describe("newer.ts and pull.ts, before DuckDB starts", () => {
  test("newer: a newer note the session read, before the search or after, is not flagged", () => {
    const root = fresh("newer");
    const brain = join(root, "brain");
    mkdirSync(join(brain, "inbox"), { recursive: true });
    writeFileSync(join(brain, "inbox", "old.md"), "---\nupdated: 2030-01-01\n---\nold\n");
    writeFileSync(join(brain, "inbox", "new.md"), "---\nupdated: 2030-06-01\n---\nnew\n");
    const qmd = join(root, "qmd"); // ranks the newer note above the older one
    writeFileSync(qmd, `#!/bin/sh\ncase "$1" in\n  collection) echo "  Path: ${brain}" ;;\n  query|search) echo "qmd://notes/inbox/new.md"; echo "qmd://notes/inbox/old.md" ;;\nesac\n`, { mode: 0o755 });
    const row = (minute: number, kind: string, query: string | null, paths: string[] | null) => ({ agent: "claude", session: "s", ts: `2030-07-01 10:0${minute}:00`, kind, query, paths });
    const search = row(1, "qmd_query", "acme price", null), readOld = row(2, "read", null, ["inbox/old.md"]);
    const flagged = (rows: Lookup[]) => missedNewer(new Map([["s", rows]]), new Qmd(qmd, brain, 0), brain, 20)[0].map((flag) => flag[5]);
    expect(flagged([search, readOld])).toEqual(["inbox/new.md"]);
    expect(flagged([row(0, "read", null, ["inbox/new.md"]), search, readOld])).toEqual([]);
    expect(flagged([search, readOld, row(3, "read", null, ["inbox/new.md"])])).toEqual([]);
  });

  test("newer: a note's date is its front matter's, after a description of any length", () => {
    const brain = join(fresh("newer"), "brain");
    mkdirSync(brain, { recursive: true });
    writeFileSync(join(brain, "long.md"), `---\ndescription: ${"x".repeat(300 * 1024)}\r\nupdated: 2025-01-01\n---\nbody\n`);
    utimesSync(join(brain, "long.md"), 1e9, 1e9);
    expect([noteDate(brain, "long.md"), noteDate(brain, "missing.md")]).toEqual(["2025-01-01", ""]);
  });

  test("pull: what it accepts and what it refuses, before any rsync runs", () => {
    const root = fresh("pull");
    const logs = join(root, "logs");
    mkdirSync(join(logs, "laptop"), { recursive: true });
    mkdirSync(join(root, "evals"));
    symlinkSync(logs, join(root, "via-link"));
    const allowed = new Set([logs]), own = ["laptop"];
    expect(plan(["host:state/logs/server/", logs], own, allowed)).toEqual(["host:state/logs/server/", join(logs, "server"), false]);
    expect(plan(["-n", "host:state/logs/server", logs], own, allowed)[2]).toBe(true);
    expect(plan(["host:state/logs/server", join(root, "via-link")], own, allowed)[1]).toBe(join(logs, "server")); // rsync gets the real path
    const refused: [string, string[]][] = [["an rsync option", ["--delete", "host:logs/server", logs]], ["another option", ["-avz", "host:logs/server", logs]],
      ["this machine's own tag", ["host:logs/laptop", logs]], ["a source that is not a machine's folder", ["host:logs/Not A Tag", logs]],
      ["the folder that holds the machines, as the source", ["host:state/logs", root]], ["a machine's folder as the local folder", ["host:logs/server", join(logs, "laptop")]],
      ["two different kinds of folder", ["host:evals/server", logs]], ["a local folder that is not there", ["host:logs/server", join(logs, "missing")]],
      ["a folder analytics does not read", ["host:evals/server", join(root, "evals")]], ["one argument", ["host:logs/server"]],
      ["three arguments", ["a:logs/server", logs, "x"]]];
    const accepted = refused.filter(([, argv]) => { // each must end in Refused, never pass or fail otherwise
      try {
        plan(argv, own, allowed);
        return true;
      } catch (error) {
        return !(error instanceof Refused);
      }
    });
    expect(accepted.map(([label]) => label)).toEqual([]);
  });
});

describe.skipIf(!HAS_RSYNC)("pull.ts with rsync", () => {
  test("another machine's entry arrives; a copy newer here is kept; this machine's own tag is refused", () => {
    const tmp = fresh("pull-run");
    const world = new World(tmp, "pull-run");
    world.marketplace(["demo"]);
    const far = join(tmp, "pull-run-server", "feedback", "server"), name = "2030-01-01-from-the-server-0000eeee.md";
    mkdirSync(far, { recursive: true });
    writeFileSync(join(far, name), "---\nid: 0000eeee\nstatus: draft\n---\n");
    const mine = world.private_("demo-plugin", "feedback");
    mkdirSync(mine, { recursive: true });
    const pulled = () => world.run([far, mine], { tool: "pull.ts" });
    const done = pulled();
    expect([done.status, readFileSync(join(mine, "server", name), "utf8"), done.stdout.split("\n").at(-2)])
      .toEqual([0, readFileSync(join(far, name), "utf8"), `1 file(s) arrived in ${join(mine, "server")}`]);
    writeFileSync(join(mine, "server", name), "---\nid: 0000eeee\nstatus: pending\n---\n");
    const later = Date.now() / 1000 + 3600;
    utimesSync(join(mine, "server", name), later, later);
    expect([pulled().status, readFileSync(join(mine, "server", name), "utf8").includes("status: pending")]).toEqual([0, true]);
    const own = world.run([join(tmp, "pull-run-server", "feedback", "laptop"), mine], { tool: "pull.ts" });
    expect([own.status, own.stderr.includes("this machine's own tag")]).toEqual([2, true]);
  });
});

describe("refusals", () => {
  test("duckdb missing: a clear line with the install hint, status 3; --paths still works", () => {
    const world = new World(fresh("refusals"), "no-duckdb");
    const empty = join(world.root, "bin");
    mkdirSync(empty);
    const done = world.run(["SELECT 1"], { path: empty });
    expect([done.status, done.stdout, done.stderr.includes("brew install duckdb") && done.stderr.includes("duckdb.org")]).toEqual([3, "", true]);
    const paths = world.run(["--paths"], { path: empty });
    expect([paths.status, JSON.parse(paths.stdout).duckdb]).toEqual([0, null]);
  });

  test("refused before DuckDB: a shell command, a dot command on a later line, no SQL, a NUL byte", () => {
    const world = new World(fresh("refusals"), "refusals");
    const marker = join(world.root, "ran");
    for (const sql of [`.sh touch ${marker}`, `SELECT 1;\n  .output ${marker}`, "   "]) {
      const done = world.run([sql]);
      expect([done.status, done.stdout, existsSync(marker)]).toEqual([2, "", false]);
    }
    expect(world.run(["--json", "-"], { stdin: "SELECT 1;\0" }).status).toBe(2);
    expect(world.run(["--since", "last-month", "SELECT 1"]).status).toBe(2);
    expect(world.run(["--console"]).status).toBe(2); // there is no interactive console
    expect([world.run(["--since", "2030-13", "SELECT 1"]).status, world.run(["--since", "2030-00", "SELECT 1"]).status, world.run(["--since", "0000-01", "SELECT 1"]).status]).toEqual([2, 2, 2]);
    expect(world.run(["--timeout", "0", "SELECT 1"]).status).toBe(2);
    world.lines.push("ATLAS_MACHINE=Not A Tag");
    world.write();
    const done = world.run(["SELECT 1"]);
    expect([done.status, done.stderr.includes("ATLAS_MACHINE"), done.stderr.trim().split("\n").length]).toEqual([2, true, 1]);
  });
});

// No test may leave a DuckDB running: each one that starts DuckDB is checked after, passed or failed.
let scratch: string[] = [];
const watched = (name: string) => {
  const folder = fresh(name);
  scratch.push(folder);
  return folder;
};
afterEach(async () => {
  for (const folder of scratch) {
    await goneWithin(() => duckdbLeft(folder), 2);
    const left = duckdbLeft(folder);
    for (const line of left) process.kill(Number(line.split(/\s+/)[0]), "SIGKILL");
    expect(left).toEqual([]);
  }
  scratch = [];
});

describe.skipIf(!HAS_DUCKDB)("with DuckDB", () => {
  test("SQL that looks like an option is SQL; safe mode stops a shell command; a path DuckDB reads as a pattern is refused", () => {
    const world = new World(watched("locked"), "refusals-duckdb");
    const marker = join(world.root, "ran");
    const help = world.run(["--json", "-"], { stdin: "-help" });
    expect([help.status, (help.stdout + help.stderr).includes("-init")]).toEqual([1, false]);
    const code = `import { run } from ${JSON.stringify(join(import.meta.dir, "query.ts"))}; process.exit(await run(".shell touch ${marker}\\nSELECT 1;\\n", "json"));`;
    const safe = world.script(code);
    expect([existsSync(marker), safe.stderr.includes("safe")]).toEqual([false, true]);
    const patterned = new World(watched("locked"), "refusals-pattern", "da[ta");
    const done = patterned.run(["SELECT 1"]);
    expect([done.status, done.stderr.includes("has a `*`, a `?` or a `[` in its path")]).toEqual([2, true]);
  }, LONG);

  test("views of plugins and your own run after the lock, each in its schema", () => {
    const world = viewWorld(watched("views"), "views", { "demo-views": {
      "10-demo.sql": "-- Sessions per agent; a `;` in a comment splits nothing.\nCREATE VIEW per_agent AS\nSELECT agent, count(*) AS n FROM sessions GROUP BY ALL;\n"
        + "create or replace view greeting as with w as (select 'it''s; fine' as t, $$a;b$$ as d)\n  select * from w -- a comment at the end, and no `;`\n",
      "20-more.sql": "CREATE VIEW after AS SELECT 1 AS one;\nCREATE VIEW sibling AS SELECT one FROM after;\n" } });
    const demo = join(world.repo, "plugins", "demo-views", ".compound", "views");
    // The config sits outside ~/.config/atlas: personal views are beside it, and --paths names that folder.
    const personal = join(world.root, "compound", "views");
    mkdirSync(personal, { recursive: true });
    writeFileSync(join(personal, "mine.sql"), "CREATE VIEW mine AS SELECT count(*) AS n FROM demo_views.after;\n");
    expect(world.rows("SELECT * FROM demo_views.greeting")).toEqual([{ t: "it's; fine", d: "a;b" }]);
    expect(world.rows("SELECT n FROM personal.mine")).toEqual([{ n: 1 }]);
    expect(world.rows("SELECT one FROM demo_views.sibling")).toEqual([{ one: 1 }]);
    expect(world.rows("SELECT count(*) AS n FROM demo_views.per_agent")).toEqual([{ n: 0 }]);
    expect(world.rows("SELECT current_schema() AS s")).toEqual([{ s: "main" }]);
    const found = Object.fromEntries(JSON.parse(world.run(["--paths"]).stdout).views.map((v: { schema: string }) => [v.schema, v]));
    expect([found.demo_views.files, found.personal.plugin, found.personal.folder, found.personal.files])
      .toEqual([[join(demo, "10-demo.sql"), join(demo, "20-more.sql")], null, personal, [join(personal, "mine.sql")]]);

    const secret = join(world.root, "secret.csv"), made = ["out.csv", "x.db", "ran"].map((n) => join(world.root, n));
    writeFileSync(secret, "a\nSECRET-ROW-TEXT\n");
    writeFileSync(join(demo, "30-dot.sql"), `CREATE VIEW dotty AS SELECT 1;\n.shell touch ${made[2]}\n`);
    for (const text of [`CREATE VIEW peek AS SELECT * FROM read_csv('${secret}');`, `COPY events TO '${made[0]}';`, `ATTACH '${made[1]}' AS x;`]) {
      writeFileSync(join(demo, "40-hostile.sql"), text + "\n");
      const done = world.run(["--json", "SELECT count(*) AS n FROM events"]);
      const lines = done.stderr.split("\n").filter((line) => line.startsWith("query.ts: views: "));
      expect([done.status, JSON.parse(done.stdout || "null"), (done.stdout + done.stderr).includes("SECRET-ROW-TEXT")]).toEqual([0, [{ n: 0 }], false]);
      expect([lines.length, lines[0].startsWith(`query.ts: views: ${join(demo, "30-dot.sql")}: skipped, a line starts with a dot`),
        lines[1].startsWith("query.ts: views: a view file could not run over the loaded rows, so this query ran without the view files")]).toEqual([2, true, true]);
    }
    expect(made.map(existsSync)).toEqual([false, false, false]);
    const wrong = world.run(["--json", "SELECT no_such_column FROM events"]);
    expect([wrong.status, wrong.stdout]).toEqual([1, ""]);
    const none = world.run(["--json", "SELECT * FROM demo_views.greeting", "--no-views"]);
    expect([none.status !== 0, none.stderr.includes("query.ts: views")]).toEqual([true, false]);
  }, LONG);

  test("a configuration the lock leaves open is closed; a lock check with no answer stops the query", () => {
    const world = viewWorld(watched("lock"), "view-open-lock", { demo: { "a.sql": "CREATE VIEW fine AS SELECT 1 AS one;\n" } });
    expect(world.rows("SELECT one, current_setting('lock_configuration') AS locked FROM demo.fine")).toEqual([{ one: 1, locked: true }]);
    const tool = JSON.stringify(join(import.meta.dir, "query.ts"));
    for (const [views, sql] of [[true, "SELECT one, current_setting('lock_configuration') AS locked FROM demo.fine"],
      [false, "SELECT 1 AS one, current_setting('lock_configuration') AS locked"]] as const) {
      const code = `import { run } from ${tool}; process.exit(await run(process.argv[1], "json", undefined, { views: ${views}, lock: "SET enable_external_access=false;\\n" }));`;
      const done = world.script(code, [sql]);
      expect([done.status, JSON.parse(done.stdout || "null")]).toEqual([0, [{ one: 1, locked: true }]]);
    }
    const bin = join(world.root, "slow-bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "duckdb"), `#!/bin/sh\ncase "$*" in *lock.sql*) exec sleep 30 ;; esac\nexec ${Bun.which("duckdb")} "$@"\n`, { mode: 0o755 });
    const code = `import { run, cli } from ${tool}; await cli(run("SELECT count(*) AS n FROM events", "json", undefined, { checkSeconds: 1 }));`;
    const done = world.script(code, [], { PATH: `${bin}:${process.env.PATH}` });
    expect([done.status, done.stdout, done.stderr.trim()]).toEqual([2, "", "DuckDB could not be checked before the query, so nothing was queried: the check took over 1 seconds"]);
  }, LONG);

  test("a fresh install: every table and view is there, empty, and every cookbook query runs", () => {
    const world = new World(watched("empty"), "empty");
    rmSync(world.data, { recursive: true }); // not even the data folder exists yet
    const tables = world.rows("SHOW TABLES").map((r) => r.name).sort();
    expect(tables).toEqual(["agent_runs", "eval_pairs", "eval_pairs_all", "eval_runs", "eval_trials", "eval_trials_all", "events", "events_rooted", "feedback",
      "instruction_files", "lookups", "plugin_skills", "prompts", "sessions", "skill_loads", "tool_calls"]);
    const counts = world.rows(tables.map((t) => `SELECT '${t}' AS t, count(*) AS n FROM ${t}`).join(" UNION ALL "));
    expect(counts.filter((r) => r.n !== 0)).toEqual([]);
    expect(world.rows("DESCRIBE events").map((r) => r.column_name).at(-1)).toBe("filename");
    for (const [title, sql] of queries) expect([title, world.run([sql]).stderr]).toEqual([title, ""]);
    expect(existsSync(world.data)).toBe(false); // a query does not create the data folder
    const found = JSON.parse(world.run(["--paths"]).stdout);
    expect([found.machine, found.log.files, found.data_dir, found.evals.map((e: { place: string }) => e.place), found.feedback]).toEqual(["laptop", 0, world.data, ["data"], []]);
    expect(readdirSync(world.temp)).toEqual([]);
  }, LONG);

  describe("a generated log, eval runs and feedback entries", () => {
    const tmp = watched("generated");
    const world = new World(tmp, "generated", "da'ta x"); // a quote in the data folder's path
    const source = world.marketplace();
    const at = now();
    const other = generate(world, tmp, at);
    generateEvals(world);
    generateFeedback(world);
    const before = tree(world.root);
    beforeEach(() => {
      scratch.push(tmp);
    });

    test("events, sessions and tool calls", () => {
      expect(world.rows("SELECT count(*) AS n, count(DISTINCT session) AS sessions, count(DISTINCT machine) AS machines FROM events")).toEqual([{ n: 38, sessions: 5, machines: 1 }]);
      const one = world.rows(`SELECT typeof(ts) AS ts, typeof(args) AS args, typeof(lookup) AS lookup, filename FROM events WHERE session = '${S1}' AND tool_use_id = 't1-4'`)[0];
      const month = new Date((at - 3 * DAY) * 1000).toISOString().slice(0, 7);
      expect([one.ts, one.args, String(one.lookup).startsWith("STRUCT("), one.filename]).toEqual(["TIMESTAMP WITH TIME ZONE", "JSON", true, join(world.data, "logs", "laptop", month, `${S1}.jsonl`)]);
      const sessions = Object.fromEntries(world.rows("SELECT * FROM sessions").map((r) => [r.session, r]));
      expect(Object.keys(sessions).sort()).toEqual([S0, S1, S2, S3]);
      const pick = (row: Record<string, unknown>, ...keys: string[]) => keys.map((k) => row[k]);
      const counts = ["agent", "prompts", "tool_calls", "failed_calls", "subagent_calls", "skill_calls", "subagents", "closed"];
      expect(pick(sessions[S1], ...counts)).toEqual(["claude", 2, 9, 2, 2, 1, 1, true]);
      expect(pick(sessions[S1], "repo", "model", "source", "reason", "tokens_in", "tokens_cached", "tokens_out", "cost_usd", "seconds"))
        .toEqual(["tool-shed", "claude-test-9", "startup", "other", 1000, 800, 50, 0.5, 60]);
      expect(pick(sessions[S2], ...counts)).toEqual(["codex", 1, 5, 1, 0, 0, 0, true]);
      expect(pick(sessions[S2], "model", "tokens_in", "tokens_out", "cost_usd")).toEqual(["gpt-test-1", 2000, 40, null]);
      expect(pick(sessions[S3], ...counts)).toEqual(["grok", 1, 5, 1, 1, 0, 1, true]);
      expect(pick(sessions[S3], "model", "reason", "seconds")).toEqual([null, "shutdown", 10]);
      expect(values(world.rows("SELECT agent, tool_class, count(*) AS n, count(*) FILTER (WHERE ok = false) AS failed, count(*) FILTER (WHERE ok IS NULL) AS unknown FROM tool_calls GROUP BY ALL ORDER BY ALL")))
        .toEqual([["claude", "agent", 1, 0, 0], ["claude", "read", 2, 1, 0], ["claude", "shell", 5, 1, 0], ["claude", "skill", 2, 0, 0],
          ["codex", "edit", 2, 1, 0], ["codex", "shell", 3, 0, 3], ["grok", "agent", 1, 0, 1], ["grok", "read", 1, 0, 1], ["grok", "shell", 3, 1, 0]]);
      expect(world.rows("SELECT session, in_subagent, agent_id FROM tool_calls WHERE tool_use_id = 't3-4'")).toEqual([{ session: S3, in_subagent: true, agent_id: S3_CHILD }]);
    }, LONG);

    test("skill loads, subagent runs, prompts, lookups, instruction files and plugin skills", () => {
      expect(values(world.rows("SELECT session, skill, plugin, name, how FROM skill_loads ORDER BY ts, how"))).toEqual([
        [S0, "demo-plugin:old-skill", "demo-plugin", "old-skill", "tool"], [S1, "demo-plugin:demo", "demo-plugin", "demo", "command"],
        [S1, "demo-plugin:demo", "demo-plugin", "demo", "tool"], [S2, "typed", null, "typed", "command"], [S2, "demo", null, "demo", "read"], [S3, "demo", null, "demo", "read"]]);
      expect(values(world.rows("SELECT agent, session, agent_id, subagent_type, description, prompt_chars, launched, started IS NOT NULL AS started, "
        + "stopped IS NOT NULL AS stopped, model, tokens, reported_tool_calls, reported_ms, tool_calls, failed_calls FROM agent_runs ORDER BY ts"))).toEqual([
        ["claude", S1, "sub1", "Explore", "Look around", 40, true, true, true, "claude-test-1", 1000, 2, 3000, 2, 1],
        ["grok", S3, S3_CHILD, "general-purpose", "Look around", 30, true, true, true, null, null, 1, 4008, 1, 0]]);
      expect(values(world.rows("SELECT session, prompt, prompt_chars, command, in_subagent FROM prompts ORDER BY ts"))).toEqual([
        [S1, "/demo-plugin:demo run it", 24, "demo-plugin:demo", false], [S1, "thanks", 6, null, false], [S2, "/typed now", 10, "typed", false],
        [S3, "do the thing", 12, null, false], [S3, "look around", 11, null, true]]);
      expect(values(world.rows('SELECT agent, kind, tool, via, query, paths, hits, "exit" FROM lookups ORDER BY ts, n'))).toEqual([
        ["claude", "grep", "grep", "Bash", "acme", null, 0, 1], ["claude", "qmd_query", "qmd", "Bash", "acme price", null, 2, null],
        ["claude", "read", "Read", "Read", null, ["inbox/a.md"], null, null], ["codex", "grep", "rg", "Bash", "acme", null, null, null],
        ["codex", "read", "sed", "Bash", null, ["inbox/a.md"], null, null]]);
      const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
      expect(values(world.rows("SELECT session, agent, kind, path, bytes, sha FROM instruction_files ORDER BY ts, n"))).toEqual([
        [S0, "claude", "project", "CLAUDE.md", 10, sha("Be brief.\n")], [S0, "claude", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")],
        [S1, "claude", "project", "CLAUDE.md", 10, sha("Be brief.\n")], [S1, "claude", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")],
        [S2, "codex", "project", join(tmp, "brain", "AGENTS.md"), 12, sha("Notes only.\n")],
        [S3, "grok", "project", "CLAUDE.md", 10, sha("Be brief.\n")], [S3, "grok", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")],
        [S3, "grok", "rule", ".claude/rules/b.md", 29, sha("---\npaths: src/**\n---\nLater.\n")]]);
      expect(world.rows("SELECT plugin, skill FROM plugin_skills ORDER BY ALL")).toEqual(["demo", "old-skill", "typed", "unused"].map((skill) => ({ plugin: "demo-plugin", skill })));
    }, LONG);

    test("eval runs written before the port: both places, typed, partial runs apart", () => {
      expect(values(world.rows("SELECT run_id, plugin, place, complete, status, typeof(started) AS t, ended IS NULL AS open, versions->>'$.pr.kind' AS pr, \"primary\" FROM eval_runs ORDER BY run_id"))).toEqual([
        ["2030-01-02-0900-demo", "demo-plugin", "plugin", true, "complete", "TIMESTAMP WITH TIME ZONE", false, "worktree", "claude"],
        ["2030-01-03-0900-demo", "demo-plugin", "plugin", false, "running", "TIMESTAMP WITH TIME ZONE", true, null, null],
        ["2030-01-04-0900-loose", "loose-plugin", "data", true, "complete", "TIMESTAMP WITH TIME ZONE", true, null, null]]);
      expect(world.rows("SELECT (SELECT count(*) FROM eval_trials) AS complete, (SELECT count(*) FROM eval_trials_all) AS every, (SELECT count(*) FROM eval_pairs) AS pairs, (SELECT count(*) FROM eval_pairs_all) AS every_pair"))
        .toEqual([{ complete: 4, every: 7, pairs: 2, every_pair: 4 }]);
      const trials = values(world.rows('SELECT run_id, plugin, machine, case_id, "case", rep, secs, passed, score, found, counts_grep, typeof(found) AS t, typeof(counts_grep) AS g, typeof(secs) AS s '
        + "FROM eval_trials_all ORDER BY run_id, version, case_id"));
      expect(trials[0]).toEqual(["2030-01-02-0900-demo", "demo-plugin", "laptop", "c1", "c1", 1, 10.5, true, null, 1, 2, "JSON", "BIGINT", "DOUBLE"]);
      expect(trials.at(-1)!.slice(0, 9)).toEqual(["2030-01-04-0900-loose", "loose-plugin", "laptop", "k2", "k2", null, null, null, 1]);
      expect(world.rows("SELECT a_share, b_share, winner, typeof(a_share) AS t FROM eval_pairs WHERE level = 'case'")).toEqual([{ a_share: 0, b_share: 1, winner: "pr", t: "DOUBLE" }]);
    }, LONG);

    test("feedback entries written before the port, one per status, and two no tool wrote", () => {
      const url = "https://github.com/example/tool-shed/";
      expect(values(world.rows("SELECT id, CAST(date AS VARCHAR) AS date, machine, plugin, repo, category, status, title, issue, issue_url, pr, session, reason, "
        + "typeof(created) AS t, epoch(COALESCE(applied, dismissed) - created) AS later FROM feedback ORDER BY date"))).toEqual([
        ["0a1b2c3d", "2030-01-01", "laptop", null, "example/tool-shed", "missing-context", "draft", "About the checkout", null, null, null, null, null, "TIMESTAMP WITH TIME ZONE", null],
        ["ef56ab12", "2030-01-02", "laptop", "demo-plugin", "example/tool-shed", "other", "dismissed", "Not a problem", null, null, null, null, "not a problem after all", "TIMESTAMP WITH TIME ZONE", 3600],
        ["cd34ef56", "2030-01-03", "laptop", "demo-plugin", "example/tool-shed", "missing-check", "applied", "Sorting drops nested items", 10, url + "issues/10", url + "pull/11", null, null, "TIMESTAMP WITH TIME ZONE", 86400],
        ["ab12cd34", "2030-01-05", "laptop", "demo-plugin", "example/tool-shed", "missing-check", "pending", "The skill missed a step: twice", 12, url + "issues/12", null, S1, null, "TIMESTAMP WITH TIME ZONE", null],
        [null, "2030-01-06", "server", null, null, null, "fixed", "2030-01-06-odd-entry", 7, url + "issues/7", "9", null, null, "TIMESTAMP WITH TIME ZONE", null],
        [null, "2030-01-07", "server", null, null, null, null, "2030-01-07-no-front-matter", null, null, null, null, null, "TIMESTAMP WITH TIME ZONE", null]]);
    }, LONG);

    test("--paths: the log, the plugins, both places eval runs live in, feedback, and the files left out", () => {
      const found = JSON.parse(world.run(["--paths"]).stdout);
      expect([found.log.files, Object.keys(found.log.machines), found.plugins]).toEqual([5, ["laptop"], { "demo-plugin": source }]);
      expect(found.evals.map((e: Record<string, unknown>) => [e.plugin, e.place, e.folder, e.runs, e.complete, e.not_loaded, e.unreadable]))
        .toEqual([["demo-plugin", "plugin", world.private_("demo-plugin", "evals"), 2, 1, 0, 1], [null, "data", join(world.data, "evals"), 1, 1, 1, 0]]);
      expect(found.feedback.map((f: Record<string, unknown>) => [f.plugin, f.folder, f.entries]))
        .toEqual([[null, world.private_(null, "feedback"), 3], ["demo-plugin", world.private_("demo-plugin", "feedback"), 3]]);
      const loose = join(world.data, "evals", "loose-plugin", "laptop", "2030-01-04-0900-loose", "derived", "trials.jsonl");
      const broken = join(world.private_("demo-plugin", "evals"), "laptop", "2030-01-05-0900-demo", "manifest.json");
      expect(found.skipped.map((e: Record<string, unknown>) => [e.reason, e.count, e.example])).toEqual([
        [`derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}`, 1, loose], ["eval manifest: not a JSON object", 1, broken]]);
      const done = world.run(["--json", "SELECT 8 AS n"]);
      expect([JSON.parse(done.stdout), done.stderr.split("\n").filter(Boolean)]).toEqual([[{ n: 8 }], [
        `${NOTE}1 file(s), derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}. One of them: ${loose}`,
        `${NOTE}1 file(s), eval manifest: not a JSON object. One of them: ${broken}`]]);
    }, LONG);

    test("every cookbook query runs, and the ones the skill leans on give the right answer", () => {
      const answers = new Map<string, Record<string, unknown>[]>();
      for (const [title, sql] of queries) {
        const done = world.run(["--json", sql]);
        expect([title, done.status, errors(done)]).toEqual([title, 0, ""]);
        answers.set(title, done.stdout.trim() ? JSON.parse(done.stdout) : []);
      }
      const of = (title: string) => answers.get(title)!;
      const whole = (v: unknown) => (v === null ? null : Number(v)); // DuckDB writes a sum of whole numbers as text in JSON
      expect(of("How many sessions per agent, machine and repository?").map((r) => [r.agent, r.repo, r.sessions]))
        .toEqual([["claude", "tool-shed", 2], ["codex", "(no repository)", 1], ["grok", "tool-shed", 1]]);
      expect(of("Which tools fail most, by tool and agent?").filter((r) => r.agent === "codex").map((r) => [r.tool, r.calls, r.failed, r.unknown, r.failed_pct]))
        .toEqual([["apply_patch", 2, 1, 0, 50], ["Bash", 3, 0, 3, null]]);
      expect(of("Which tools are slowest?").filter((r) => r.agent === "codex")).toEqual([]);
      expect(of("Which skills were loaded each day?").map((r) => [r.skill, r.loads, r.agents, r.how]))
        .toEqual([["demo", 1, "grok", "read"], ["demo", 1, "codex", "read"], ["typed", 1, "codex", "command"], ["demo", 2, "claude", "command, tool"]]);
      expect(of("Which skills of my plugins were not loaded in the last 30 days?").map((r) => [r.skill, r.last_loaded === null])).toEqual([["unused", true], ["old-skill", false]]);
      expect(of("Which skills of a list I give were not loaded in the last 30 days?").map((r) => r.skill)).toEqual(["analytics", "humanizer", "translator"]);
      expect(of("Which commands do I type?").map((r) => [r.command, r.times])).toEqual([["demo-plugin:demo", 1], ["typed", 1]]);
      expect(of("Which subagent types do I use, and what do they cost?").map((r) => [r.agent, r.subagent_type, r.runs, whole(r.tokens), whole(r.tool_calls), whole(r.failed_calls), r.median_seconds]))
        .toEqual([["claude", "Explore", 1, 1000, 2, 1, 3], ["grok", "general-purpose", 1, null, 1, 0, 4]]);
      expect(of("How do agents find notes, per day and agent?").map((r) => [r.agent, r.sessions, r.searches_per_session, r.usual_first_search, r.searches_to_first_read,
        r.seconds_to_first_read, r.re_search_pct, r.sessions_with_no_read])).toEqual([["codex", 1, 1, "grep", 1, 2, 0, 0], ["claude", 1, 2, "grep", 2, 4, 50, 0]]);
      expect(of("Which searches found nothing?").map((r) => [r.query, r.times])).toEqual([["acme", 1]]);
      expect(of("How did each version do, per run and agent?").map((r) => [r.version, r.trials, r.scored, r.not_ok, r.passed_pct]))
        .toEqual([["main", 2, 2, 0, 50], ["pr", 2, 1, 1, 100]]);
      expect(of("What happened in the sessions that led to feedback?").map((r) => [r.title, r.agent, r.tool_calls, r.skills])).toEqual([["The skill missed a step: twice", "claude", 9, "demo"]]);
      expect(of("What happened in the latest session, call by call?").length).toBe(12);
    }, LONG);

    test("the queries the skill's other pages show run too", () => {
      const shown = ["SKILL.md", "reference/machines.md", "reference/schema.md"].flatMap((page) =>
        [...readFileSync(join(import.meta.dir, "..", page), "utf8").matchAll(/\{QUERY\} "(SELECT[^"]+)"/g)].map((m) => m[1]));
      expect(shown.length).toBe(2);
      for (const sql of shown) {
        const done = world.run([sql]);
        expect([done.status, errors(done)]).toEqual([0, ""]);
      }
    }, LONG);

    test("output shapes, SQL from stdin, UTF-8 under any locale, --since, another folder, a SQL error", () => {
      expect(world.run(["SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL"]).stdout.split("\n").slice(0, 3)).toEqual(["| agent  | n |", "|--------|--:|", "| claude | 2 |"]);
      expect(world.run(["--csv", "SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL"]).stdout.split("\n").slice(0, 2)).toEqual(["agent,n", "claude,2"]);
      expect(JSON.parse(world.run(["--json", "-"], { stdin: "SELECT 7 AS n" }).stdout)).toEqual([{ n: 7 }]);
      const odd = "\u2026 \u2192 \u00e9";
      const latin = world.run(["--json", "-"], { stdin: `SELECT '${odd}' AS x`, env: { LC_ALL: "en_US.ISO8859-1", LANG: "en_US.ISO8859-1" } });
      expect([latin.status, JSON.parse(latin.stdout || "null")]).toEqual([0, [{ x: odd }]]);
      const big = world.run(["--csv", "SELECT repeat('x', 100) AS t FROM range(5000)"]);
      expect([big.status, big.stdout.length]).toEqual([0, 2 + 5000 * 101]); // all of a long result arrives
      const recent = new Date((at - 3 * DAY) * 1000).toISOString().slice(0, 7);
      expect(world.rows(`SELECT count(*) AS n FROM sessions WHERE session = '${S0}'`)).toEqual([{ n: 1 }]);
      expect(JSON.parse(world.run(["--json", "--since", recent, `SELECT count(*) AS n FROM sessions WHERE session = '${S0}'`]).stdout)).toEqual([{ n: 0 }]);
      expect(JSON.parse(world.run(["--json", "SELECT count(*) AS n FROM sessions"], { cwd: "/" }).stdout)).toEqual([{ n: 4 }]);
      const done = world.run(["SELECT nope FROM sessions"]);
      expect([done.status, done.stderr.includes("nope"), done.stderr.includes("Loading resources"), done.stderr.includes("\x1b")]).toEqual([1, true, false, false]);
    }, LONG);

    test("locked: the SQL cannot read or write a file, load an extension, read the environment or undo the lock", () => {
      const out = join(world.root, "out.csv");
      const month = new Date((at - 3 * DAY) * 1000).toISOString().slice(0, 7);
      for (const sql of [`COPY (SELECT 1) TO ${lit(out)}`, `SELECT * FROM read_text(${lit(world.cfg)})`,
        `SELECT * FROM read_json(${lit(join(world.data, "logs", "laptop", month, `${S1}.jsonl`))})`, "SELECT * FROM glob('/etc/*')",
        `EXPORT DATABASE ${lit(join(world.root, "export"))}`, `ATTACH ${lit(join(world.root, "x.db"))}`, "INSTALL httpfs", "LOAD httpfs",
        "SELECT getenv('ATLAS_SECRET_PROBE')", "SET enable_external_access=true", "SET lock_configuration=false"]) {
        const done = world.run([sql]);
        expect([sql, done.status !== 0, (done.stdout + done.stderr).includes("ENV-VALUE-TEXT")]).toEqual([sql, true, false]);
      }
      expect([out, join(world.root, "export"), join(world.root, "x.db")].map(existsSync)).toEqual([false, false, false]);
      expect(world.rows("SELECT current_setting('enable_external_access') AS access, current_setting('lock_configuration') AS locked")).toEqual([{ access: false, locked: true }]);
    }, LONG);

    test("reading changes nothing: not the data, not the home folder; every work folder is removed", () => {
      world.rows("SELECT 1");
      // Bun keeps its own transpiler cache in the cache folder: that is the runtime, not the tool.
      expect(changed(before, tree(world.root)).filter((path) => !path.startsWith("cache/bun/"))).toEqual([]);
      expect(readdirSync(world.temp)).toEqual([]);
      expect(readdirSync(join(world.root, "home"))).toEqual([]);
    }, LONG);

    test("newer.ts: each search followed by a read of the older note flags the newer one beside it", () => {
      const brain = join(tmp, "brain");
      writeFileSync(join(brain, "inbox", "b.md"), "---\nupdated: 2999-01-01\n---\nnewer\n");
      utimesSync(join(brain, "inbox", "a.md"), 946684800, 946684800); // 2000-01-01
      const calls = join(world.root, "qmd-calls.txt"), qmd = join(world.root, "qmd");
      writeFileSync(qmd, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\ncase "$1" in\n  collection) echo "  Path: ${brain}" ;;\n`
        + `  query|search) echo "qmd://notes/inbox/b.md"; echo "qmd://notes/inbox/a.md"; echo "qmd://other/x.md" ;;\nesac\n`, { mode: 0o755 });
      const newer = (...args: string[]) => world.run(["--days", "60", "--delay", "0", ...args], { tool: "newer.ts" });
      const missing = newer();
      expect([missing.status, missing.stderr.includes("ATLAS_QMD_CMD")]).toEqual([1, true]);
      world.lines.push(`ATLAS_QMD_CMD=${qmd}`, `ATLAS_BRAIN_PATH=${brain}`);
      world.write();
      const done = newer();
      const rows = done.stdout.split("\n").filter((line) => line.startsWith("| 2"));
      expect([done.status, done.stdout.split("\n")[0], rows.length, [...new Set(rows.map((r) => r.split(" | ")[1]))].sort(), rows.every((r) => r.includes("| inbox/b.md | 2999-01-01 |"))])
        .toEqual([0, "## Missed newer notes (3 in 3 queries rechecked)", 3, ["claude", "codex"], true]);
      const lines = readFileSync(calls, "utf8").trim().split("\n");
      expect([...new Set(lines.map((line) => line.split(" ")[0]))].sort()).toEqual(["collection", "query", "search"]); // QMD's read-only commands only
      expect(lines.filter((line) => ["query", "search"].includes(line.split(" ")[0])).every((line) => line.includes(" -- "))).toBe(true);
      expect(newer("--max-queries", "1").stdout.split("\n")[0]).toBe("## Missed newer notes (1 in 1 queries rechecked)");
      world.lines.splice(-2);
      world.write();
      rmSync(join(brain, "inbox", "b.md"));
    }, LONG);

    test.skipIf(!HAS_RSYNC)("a second machine's log, pulled in: nothing of this machine is touched, and every view keeps the two apart", () => {
      const logs = join(world.data, "logs"), mine = tree(join(logs, "laptop"));
      const month = join(other, "logs", "server", readdirSync(join(other, "logs", "server"))[0]);
      Bun.spawnSync(["mkfifo", join(month, "pipe.jsonl")]); // what rsync must not bring over: a named pipe and a link
      symlinkSync(world.cfg, join(month, "link.jsonl"));
      const pull = (...args: string[]) => world.run(args, { tool: "pull.ts" });
      const dry = pull("--dry-run", join(other, "logs", "server"), logs);
      expect([dry.status, existsSync(join(logs, "server")), dry.stdout.includes("would arrive")]).toEqual([0, false, true]);
      const own = pull(join(other, "logs", "laptop"), logs);
      expect([own.status, own.stderr.includes("own tag")]).toEqual([2, true]);
      mkdirSync(join(logs, "server"));
      writeFileSync(join(logs, "server", "only-here.txt"), "a file the other machine does not have\n");
      const done = pull(join(other, "logs", "server"), logs);
      expect([done.status, done.stdout.trim().split("\n").at(-1)]).toEqual([0, `3 file(s) arrived in ${join(logs, "server")}`]);
      expect(readdirSync(join(logs, "server", basename(month))).sort()).toEqual([S1, S3, S4].map((s) => `${s}.jsonl`).sort());
      rmSync(join(month, "pipe.jsonl"));
      rmSync(join(month, "link.jsonl"));
      expect([changed(mine, tree(join(logs, "laptop"))), existsSync(join(logs, "server", "only-here.txt"))]).toEqual([[], true]); // a pull never deletes
      rmSync(join(logs, "server", "only-here.txt"));
      expect(changed(tree(join(other, "logs", "server")), tree(join(logs, "server")))).toEqual([]);
      expect(pull(join(other, "logs", "server"), logs).stdout.trim().split("\n").at(-1)).toBe(`0 file(s) arrived in ${join(logs, "server")}`);
      new Log(other, "server").add(now() - DAY + 3605, claude(S4, "UserPromptSubmit", "/srv/work", { prompt: "more" })); // the other machine went on
      expect(pull(join(other, "logs", "server"), logs).stdout.trim().split("\n").at(-1)).toBe(`1 file(s) arrived in ${join(logs, "server")}`);
      expect(pull(join(other, "logs", "server"), join(logs, "laptop")).status).toBe(2);

      expect(values(world.rows("SELECT machine, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY ALL"))).toEqual([["laptop", 4], ["server", 3]]);
      expect(values(world.rows(`SELECT machine, prompts, tool_calls FROM sessions WHERE session = '${S1}' ORDER BY machine`))).toEqual([["laptop", 2, 9], ["server", 2, 2]]);
      expect(values(world.rows(`SELECT machine, count(*) AS n FROM events WHERE session = '${S4}' GROUP BY ALL`))).toEqual([["server", 6]]); // the folder's machine, whatever the record says
      expect(world.rows("SELECT command FROM prompts WHERE machine = 'server' AND command IS NOT NULL ORDER BY command").map((r) => r.command)).toEqual(["clear", "demo-plugin:demo"]);
      expect(world.rows("SELECT count(*) AS n FROM skill_loads WHERE name = 'clear'")).toEqual([{ n: 0 }]);
      expect(Object.keys(JSON.parse(world.run(["--paths"]).stdout).log.machines).sort()).toEqual(["laptop", "server"]);
      const answers = new Map<string, Record<string, unknown>[]>();
      for (const [title, sql] of queries) {
        const run = world.run(["--json", sql]);
        expect([title, run.status, errors(run)]).toEqual([title, 0, ""]);
        answers.set(title, run.stdout.trim() ? JSON.parse(run.stdout) : []);
      }
      const of = (title: string) => answers.get(title)!;
      expect(of("What happened in the sessions that led to feedback?").map((r) => [r.title, r.agent, r.tool_calls])).toEqual([["The skill missed a step: twice", "claude", 9]]);
      expect(of("What happened in the latest session, call by call?").length).toBe(1); // the other machine's, not the laptop's session with that id
      expect(of("Which commands do I type?").filter((r) => r.command === "demo-plugin:demo").map((r) => [r.times, r.sessions])).toEqual([[2, 2]]);
      expect(of("Which skills were loaded each day?").filter((r) => r.skill === "demo" && r.agents === "claude").reduce((n, r) => n + Number(r.sessions), 0)).toBe(2);
      expect(of("Which notes are read most?").filter((r) => r.note === "inbox/a.md").map((r) => [r.reads, r.sessions])).toEqual([[3, 3]]);
    }, LONG);
  });

  test("views over the record the hook writes: text kept, credentials redacted, Antigravity turns", () => {
    const world = new World(watched("record"), "new-record");
    const source = world.marketplace(["demo"]);
    const log = new Log(world.data, "laptop"), at = now() - DAY, work = world.repo;
    const marks = ["COMMIT-TEXT-Q7", "PATTERN-Q7", "GLOB-Q7", "URL-PATH-Q7", "WEB-QUERY-Q7", "DESCRIPTION-Q7", "PROMPT-Q7", "SKILL-ERROR-Q7"];
    const gh = token(), key = "sk-" + "b2".repeat(12), password = "Hunter2-Secret-Q7";
    const s = "77777777-aaaa-4bbb-8ccc-000000000007";
    const call = (t: number, event: string, n: number, tool: string, args: object, more: object) =>
      log.add(at + t, claude(s, event, work, { tool_name: tool, tool_use_id: `n-${n}`, duration_ms: 1, tool_input: args, ...more }));
    log.add(at, claude(s, "SessionStart", work, { source: "startup" }));
    log.add(at + 0.5, claude(s, "UserPromptSubmit", work, { prompt: `connect with password: ${password} please` }));
    call(1, "PostToolUse", 1, "Bash", { command: "git commit -m 'COMMIT-TEXT-Q7 more words'" }, { tool_response: { stdout: "" } });
    call(2, "PostToolUseFailure", 2, "Bash", { command: `GITHUB_TOKEN=${gh} gh api user | grep -c login` }, { error: `Exit code 1\ntoken ${gh} rejected` });
    call(3, "PostToolUseFailure", 3, "Skill", { skill: "demo-plugin:demo" }, { error: "SKILL-ERROR-Q7 unknown skill" });
    call(4, "PostToolUse", 4, "Read", { file_path: join(source, "skills", "demo", "SKILL.md") }, { tool_response: { file: { numLines: 3 } } });
    call(5, "PostToolUse", 5, "Grep", { pattern: "PATTERN-Q7", glob: "*.GLOB-Q7", path: work }, { tool_response: { numFiles: 0 } });
    call(6, "PostToolUse", 6, "WebFetch", { url: `https://docs.example.test/URL-PATH-Q7?key=${key}`, prompt: "x" }, { tool_response: { code: 200 } });
    call(7, "PostToolUse", 7, "WebSearch", { query: "WEB-QUERY-Q7 now" }, { tool_response: { results: [] } });
    call(8, "PostToolUse", 8, "Agent", { description: "DESCRIPTION-Q7", prompt: "p".repeat(12), subagent_type: "Explore" }, { tool_response: { agentId: "sub7", totalTokens: 5 } });
    log.add(at + 9, claude(s, "SessionEnd", work, { reason: "other" }));
    const root = "0ccccccc-1111-4222-8333-77777777aaaa", child = "0ccccccc-5555-4666-8777-77777777bbbb";
    const transcript = join(world.root, "agy-transcript.jsonl");
    const turn = { model: "gemini-test-high", input_tokens: 100, cache_read_tokens: 50, output_tokens: 10 };
    writeFileSync(transcript, JSON.stringify(turn) + "\n");
    const base = { conversationId: root, rootConversationId: root, cwd: work, workspacePaths: [work], modelName: "gemini-test-high", transcriptPath: transcript, lastUserInput: "/demo-plugin:demo PROMPT-Q7" };
    const agy = (t: number, event: object) => log.add(at + t, { ...base, ...event });
    agy(20, { hookEventName: "SessionStart" });
    agy(21, { hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 1 });
    agy(22, { hookEventName: "PreInvocation", invocationNum: 1, initialNumSteps: 3 });
    agy(23, { hookEventName: "PostToolUse", stepIdx: 2, error: "", result: "text", toolCall: { args: { Path: join(source, "skills", "demo", "SKILL.md") }, id: "a-1", name: "read_file" } });
    agy(24, { conversationId: child, hookEventName: "PostToolUse", error: "", result: "Command exited with code 0.\n\nCommand output:\nsub\n", toolCall: { args: { CommandLine: "echo sub" }, id: "a-2", name: "run_command" } });
    agy(25, { hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", error: "" });
    writeFileSync(transcript, JSON.stringify(turn) + "\n" + JSON.stringify(turn) + "\n");
    agy(30, { hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 5 });
    agy(31, { hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", error: "" });

    expect(values(world.rows(`SELECT tool_use_id, program, command, error, ok, "exit" FROM tool_calls WHERE session = '${s}' AND tool_class = 'shell' ORDER BY ts`))).toEqual([
      ["n-1", "git", "git commit -m 'COMMIT-TEXT-Q7 more words'", null, true, null],
      ["n-2", "gh", "GITHUB_TOKEN=[redacted] gh api user | grep -c login", "Exit code 1\ntoken [redacted] rejected", false, 1]]);
    const args = Object.fromEntries(world.rows(`SELECT tool, CAST(args AS VARCHAR) AS a FROM tool_calls WHERE session = '${s}' AND tool IN ('Grep', 'WebFetch', 'WebSearch')`)
      .map((r) => [r.tool, JSON.parse(String(r.a))]));
    expect([args.Grep.pattern, args.Grep.glob, args.WebFetch.url, args.WebSearch.query]).toEqual(["PATTERN-Q7", "*.GLOB-Q7", "https://docs.example.test/URL-PATH-Q7?key=[redacted]", "WEB-QUERY-Q7 now"]);
    expect(world.rows(`SELECT description, prompt_chars FROM agent_runs WHERE session = '${s}'`)).toEqual([{ description: "DESCRIPTION-Q7", prompt_chars: 12 }]);
    expect(world.rows(`SELECT prompt FROM prompts WHERE session = '${s}'`)).toEqual([{ prompt: "connect with password: [redacted] please" }]);
    expect(world.rows(`SELECT how, name FROM skill_loads WHERE session = '${s}'`)).toEqual([]);
    expect(values(world.rows("SELECT session, agent, closed, turns, prompts, tool_calls, subagent_calls, tokens_in, tokens_cached, tokens_out, model FROM sessions WHERE agent = 'antigravity'")))
      .toEqual([[root, "antigravity", false, 2, 2, 2, 1, 300, 100, 20, "gemini-test-high"]]);
    expect(world.rows(`SELECT how, name FROM skill_loads WHERE session = '${root}' ORDER BY how`)).toEqual([{ how: "command", name: "demo" }, { how: "command", name: "demo" }, { how: "read", name: "demo" }]);
    const text = ["events", "tool_calls", "sessions", "skill_loads", "agent_runs", "prompts", "lookups"]
      .map((view) => world.run(["--csv", `SELECT CAST(to_json(t) AS VARCHAR) AS row FROM ${view} t`]).stdout).join("");
    expect([gh, key, password].filter((secret) => text.includes(secret))).toEqual([]);
    expect(marks.filter((mark) => !text.includes(mark))).toEqual([]);
  }, LONG);

  test("a credential in a feedback entry's reason never reaches the feedback table", () => {
    const world = new World(watched("dismissed"), "dismissed");
    world.marketplace(["demo"]);
    const secret = token();
    entry(world.private_("demo-plugin", "feedback", "laptop"), "not known", { id: "0000abab", status: "dismissed", created: "2030-01-02T08:00:00Z",
      plugin: "demo-plugin", title: "Not a problem", reason: `the key ${secret} was a test one`, dismissed: "2030-01-02T09:00:00Z" });
    const done = world.run(["--csv", "SELECT * FROM feedback"]);
    expect([done.status, done.stdout.includes(secret), world.rows("SELECT reason FROM feedback")]).toEqual([0, false, [{ reason: "the key [redacted] was a test one" }]]);
  }, LONG);

  test("nested subagents, a SKILL.md that is only named, and two agents with one session id", () => {
    const world = new World(watched("edges"), "edges");
    const brain = join(world.root, "brain");
    mkdirSync(join(brain, "inbox"), { recursive: true });
    writeFileSync(join(brain, "inbox", "b.md"), "note\n");
    const log = new Log(world.data, "laptop", brain), at = now() - DAY;
    const top = "55555555-aaaa-7bbb-8ccc-000000000005", child = "55555555-aaaa-7bbb-8ccc-0000000000c1", grand = "55555555-aaaa-7bbb-8ccc-0000000000c2";
    const kid = { subagentType: "general-purpose" };
    log.add(at, grok(top, "session_start", "/w", { source: "new" }));
    log.add(at + 1, grok(top, "subagent_start", "/w", { subagentId: child, subagentType: "general-purpose" }));
    log.add(at + 2, grok(child, "subagent_start", "/w", { subagentId: grand, ...kid }));
    log.add(at + 3, grok(grand, "post_tool_use", "/w", { toolName: "run_terminal_command", toolUseId: "e-1", durationMs: 5, toolInput: { command: "echo deep" },
      toolResult: { type: "Bash", exit_code: 0, output: [104], timed_out: false }, ...kid }));
    log.add(at + 4, grok(top, "session_end", "/w", { reason: "shutdown" }));
    expect(values(world.rows("SELECT session, subagents, tool_calls FROM sessions"))).toEqual([[top, 2, 1]]);
    expect(world.rows("SELECT session FROM tool_calls WHERE tool_use_id = 'e-1'")).toEqual([{ session: top }]);

    const s5 = "66666666-aaaa-4bbb-8ccc-000000000006", s6 = "66666666-aaaa-4bbb-8ccc-000000000007";
    const calls: [string, string, object, object | null][] = [
      ["PostToolUse", "Read", { file_path: "/x/skills/read-ok/SKILL.md" }, { file: { numLines: 3 } }],
      ["PostToolUseFailure", "Read", { file_path: "/x/skills/read-failed/SKILL.md" }, null],
      ...["ls /x/skills/listed/SKILL.md", "grep -n step /x/skills/grepped/SKILL.md", "echo /x/skills/echoed/SKILL.md", "sed -n 1,200p '/x/skills/printed/SKILL.md'"]
        .map((command): [string, string, object, object] => ["PostToolUse", "Bash", { command }, { stdout: "" }]),
      ["PostToolUseFailure", "Bash", { command: "cat /x/skills/cat-failed/SKILL.md" }, null],
      ...["cd /x && cat skills/after-cd/SKILL.md", "cat /x/notes.txt /x/skills/second-file/SKILL.md | head -5", "cat /x/other.txt; echo /x/skills/later-word/SKILL.md",
        "cat /x/other.txt > /x/skills/written/SKILL.md", "cat ~/.codex/skills/home-dir/SKILL.md", "head -40 skills/headed/SKILL.md | tail -3",
        "bash -lc 'cat skills/wrapped/SKILL.md'", "cat skills/backup/SKILL.md.bak", "cat skills/readme/README.md", "true || cat skills/after-or/SKILL.md",
        "echo hi | cat skills/piped-into/SKILL.md"].map((command): [string, string, object, object] => ["PostToolUse", "Bash", { command }, { stdout: "" }])];
    for (const [n, [event, tool, args, response]] of calls.entries()) {
      const more = response ? { tool_response: response } : { error: "Exit code 1" };
      log.add(at + 10 + n, codex(s5, event, "/w", { tool_name: tool, tool_use_id: `k-${n}`, tool_input: args, ...more }));
      log.add(at + 10 + n, claude(s6, event, "/w", { tool_name: tool, tool_use_id: `c-${n}`, duration_ms: 1, tool_input: args, ...more }));
    }
    expect(world.rows(`SELECT name FROM skill_loads WHERE how = 'read' AND session = '${s5}' ORDER BY name`).map((r) => r.name))
      .toEqual(["after-cd", "headed", "home-dir", "printed", "read-ok", "second-file", "wrapped"]);
    expect(world.rows(`SELECT name FROM skill_loads WHERE session = '${s6}'`)).toEqual([]);

    // Claude Code and Codex logged the same session id on this machine: two sessions.
    const twin = "99999999-aaaa-4bbb-8ccc-000000000009";
    const skill = join(world.marketplace(["demo"]), "skills", "demo", "SKILL.md");
    const pairs: [typeof claude, object, object][] = [
      [claude, { tool_name: "Read", tool_input: { file_path: join(brain, "inbox", "b.md") }, tool_response: { file: { numLines: 1 } } },
        { tool_name: "Skill", tool_input: { skill: "demo-plugin:demo" }, tool_response: { success: true } }],
      [codex, { tool_name: "Bash", tool_input: { command: `cat ${join(brain, "inbox", "b.md")}` }, tool_response: "note\n" },
        { tool_name: "Bash", tool_input: { command: `cat ${skill}` }, tool_response: "text\n" }]];
    for (const [n, [make, read, load]] of pairs.entries()) {
      log.add(at + 30 + n, make(twin, "UserPromptSubmit", "/w", { prompt: "/twin-check go" }));
      log.add(at + 32 + n, make(twin, "PostToolUse", "/w", { tool_use_id: `tw-${n}`, ...read }));
      log.add(at + 34 + n, make(twin, "PostToolUse", "/w", { tool_use_id: `tl-${n}`, ...load }));
    }
    entry(world.private_("demo-plugin", "feedback", "laptop"), twin, { id: "0000ffff", status: "draft", created: "2030-01-05T10:00:00Z", plugin: "demo-plugin", title: "Seen in the Codex session" }, undefined, "Codex");
    expect(world.rows(asked.get("Which skills were loaded each day?")!).filter((r) => r.skill === "demo").map((r) => [r.sessions, r.agents])).toEqual([[2, "claude, codex"]]);
    expect(world.rows(asked.get("What happened in the sessions that led to feedback?")!).map((r) => [r.title, r.agent])).toEqual([["Seen in the Codex session", "codex"]]);
    expect(world.rows(asked.get("Which commands do I type?")!).filter((r) => r.command === "twin-check").map((r) => [r.times, r.sessions])).toEqual([[2, 2]]);
    expect(world.rows(asked.get("Which notes are read most?")!).filter((r) => r.note === "inbox/b.md").map((r) => [r.reads, r.sessions])).toEqual([[2, 2]]);
  }, LONG);

  test("an entry saved and a run made before the checkout was configured still show", () => {
    const world = new World(watched("early"), "before-configured");
    world.marketplace(["demo"]);
    const early = stateBase(join(world.root, "state"), world.repo);
    entry(join(early, "demo-plugin", "feedback", "laptop"), "s-early", { id: "0000aaaa", status: "pending", created: "2030-02-01T10:00:00Z", plugin: "demo-plugin", title: "Saved before setup" });
    evalRun(join(early, "demo-plugin", "evals", "laptop", "2030-02-01-0900-early"), { complete: false, status: "running" });
    entry(world.private_("demo-plugin", "feedback", "laptop"), "s-late", { id: "0000bbbb", status: "pending", created: "2030-02-02T10:00:00Z", plugin: "demo-plugin", title: "Saved after setup" });
    expect(values(world.rows("SELECT title, plugin FROM feedback ORDER BY title"))).toEqual([["Saved after setup", "demo-plugin"], ["Saved before setup", "demo-plugin"]]);
    expect(world.rows("SELECT run_id, plugin FROM eval_runs")).toEqual([{ run_id: "2030-02-01-0900-early", plugin: "demo-plugin" }]);
  }, LONG);

  test("input files no tool writes are left out and said so, and the query runs over what is sound", () => {
    const world = new World(watched("broken"), "broken");
    world.marketplace();
    new Log(world.data, "laptop").add(now() - DAY, claude("77777777-aaaa-4bbb-8ccc-000000000007", "UserPromptSubmit", "/w", { prompt: "still here" }));
    const month = readdirSync(join(world.data, "logs", "laptop"))[0];
    const file = join(world.data, "logs", "laptop", month, readdirSync(join(world.data, "logs", "laptop", month))[0]);
    writeFileSync(file, readFileSync(file, "utf8") + 'not a record\n{"v": 1, "ts": "cut sh\n');
    const runs = world.private_("demo-plugin", "evals", "laptop");
    for (const id of ["deep", "odd-values", "surrogate"]) mkdirSync(join(runs, id, "derived"), { recursive: true });
    mkdirSync(join(runs, "folder", "manifest.json"), { recursive: true });
    writeFileSync(join(runs, "surrogate", "manifest.json"), '{"run_id": "surrogate", "complete": false, "suite": "\\ud800"}');
    writeFileSync(join(runs, "deep", "manifest.json"), "[".repeat(100000));
    writeFileSync(join(runs, "odd-values", "manifest.json"), JSON.stringify({ run_id: "odd-values", complete: true, started: "2030-02-30T00:00:00Z", ended: "2030-03-01T25:00:00Z" }));
    writeFileSync(join(runs, "odd-values", "derived", "trials.jsonl"),
      `{"agent": "claude", "case": "a", "secs": 1${"0".repeat(400)}, "big": 1${"0".repeat(400)}}\n{"agent": "claude", "case": "b", "secs": 2.5, "big": 1.5}\n`);
    writeFileSync(join(runs, "odd-values", "derived", "pairs.jsonl"), "");
    mkdirSync(join(world.private_("demo-plugin", "feedback", "laptop"), "2030-01-02-folder-0000cccc.md"), { recursive: true });
    const done = world.run(["--json", "SELECT (SELECT count(*) FROM events) AS events, (SELECT string_agg(run_id, ',' ORDER BY run_id) FROM eval_runs) AS runs, "
      + "(SELECT count(*) FROM eval_trials) AS trials, (SELECT count(*) FROM feedback) AS entries"]);
    expect([done.status, JSON.parse(done.stdout || "null")]).toEqual([0, [{ events: 1, runs: "odd-values,surrogate", trials: 2, entries: 0 }]]);
    expect(values(world.rows("SELECT started IS NULL AS a, ended IS NULL AS b FROM eval_runs WHERE run_id = 'odd-values'"))).toEqual([[true, true]]);
    expect(values(world.rows("SELECT case_id, secs FROM eval_trials ORDER BY case_id"))).toEqual([["a", null], ["b", 2.5]]);
    expect(world.rows("SELECT suite FROM eval_runs WHERE run_id = 'surrogate'")).toEqual([{ suite: "?" }]);
    const reasons = done.stderr.split("\n").filter(Boolean).map((line) => [line.split(", ").slice(1).join(", ").split(". One of them: ")[0], line.split("left out ")[1].split(" ")[0]]);
    expect(reasons.sort()).toEqual([["eval manifest: cannot be read", "1"], ["eval manifest: not a JSON object", "1"], ["feedback entry: cannot be read", "1"]]);
    expect(JSON.parse(world.run(["--paths"]).stdout).skipped.reduce((n: number, e: { count: number }) => n + e.count, 0)).toBe(3);
  }, LONG);

  test("two machines' runs with the same run id are two runs in every per-run answer", () => {
    const world = new World(watched("machines"), "eval-machines");
    for (const [machine, passed] of [["laptop", true], ["server", false]] as const) {
      const head = { run_id: "2030-02-01-0900-pier", machine: "laptop", plugin: "pier-notes", suite: "pier" }; // what a copied file may say
      evalRun(join(world.data, "evals", "pier-notes", machine, "2030-02-01-0900-pier"), { ...head, complete: true, status: "complete" },
        [{ ...head, agent: "claude", version: "v", case: "c1", rep: 1, status: "ok", passed }],
        [{ ...head, level: "case", agent: "claude", case: "c1", a: "v", b: "w", winner: passed ? "v" : "w" }]);
    }
    expect(world.rows(asked.get("How did each version do, per run and agent?")!).map((r) => [r.machine, r.passed_pct])).toEqual([["laptop", 100], ["server", 0]]);
    expect(world.rows(asked.get("Which version won the matched comparisons?")!).map((r) => [r.machine, r.a_wins, r.b_wins])).toEqual([["laptop", 1, 0], ["server", 0, 1]]);
  }, LONG);

  test("a query's work folder: DuckDB's temp files go there, and it is removed at the end and on a signal, with its DuckDB", async () => {
    const world = new World(watched("work"), "work");
    const where = String(world.rows("SELECT current_setting('temp_directory') AS t")[0].t);
    expect([where.startsWith(join(world.temp, "atlas-analytics-")), where.endsWith("/tmp"), existsSync(where)]).toEqual([true, true, false]);
    expect(readdirSync(world.temp)).toEqual([]);
    for (const [signal, number] of [["SIGTERM", 15], ["SIGINT", 2], ["SIGHUP", 1]] as const) {
      const slow = Bun.spawn([process.execPath, "--no-env-file", "--config=/dev/null", join(import.meta.dir, "query.ts"), "SELECT sum(hash(i)) FROM range(1000000000000) t(i)"],
        { env: world.env(), cwd: world.root, stdout: "ignore", stderr: "ignore" });
      const until = Date.now() + 60_000;
      while (!duckdbLeft(world.temp).length && Date.now() < until) await Bun.sleep(50);
      await Bun.sleep(500);
      slow.kill(signal);
      expect([signal, await slow.exited, readdirSync(world.temp)]).toEqual([signal, 128 + number, []]);
      expect(await goneWithin(() => duckdbLeft(world.temp), 10)).toBe(true);
    }
  }, LONG);

  test("a query past its deadline: DuckDB is stopped, one line says so, status 124, nothing left", () => {
    const world = new World(watched("timeout"), "timeout");
    const started = Date.now();
    const done = world.run(["--timeout", "1", "--json", "SELECT sum(hash(i)) FROM range(1000000000000) t(i)"]);
    expect([done.status, done.stdout, done.stderr.includes("ran past 1 seconds"), Date.now() - started < 30_000]).toEqual([124, "", true, true]);
    expect([readdirSync(world.temp), duckdbLeft(world.temp)]).toEqual([[], []]);
    expect(world.rows("SELECT 1 AS one")).toEqual([{ one: 1 }]);
  }, LONG);

  test("--since is a month of this computer's time zone over month folders named in UTC", () => {
    const world = new World(watched("since"), "since-local");
    const log = new Log(world.data, "laptop");
    for (const [sid, when] of [["a1", "2030-11-30T22:30:00Z"], ["a2", "2030-11-30T23:30:00Z"], ["a3", "2030-12-01T04:00:00Z"], ["a4", "2030-12-01T09:00:00Z"]]) {
      log.add(Date.parse(when) / 1000, claude(sid, "UserPromptSubmit", "/w", { prompt: "x" }));
    }
    const seen = (tz: string) => JSON.parse(world.run(["--json", "--since", "2030-12", "SELECT list(session ORDER BY session) AS s FROM events"], { env: { TZ: tz } }).stdout)[0].s;
    expect(seen("Europe/Madrid")).toEqual(["a2", "a3", "a4"]); // 00:30 on the 1st, in the folder of the month before, is read
    expect(seen("America/Los_Angeles")).toEqual(["a4"]);
    expect(seen("UTC")).toEqual(["a3", "a4"]);
  }, LONG);
});

// A world whose checkout has a plugin per key of `files`, each with the view files {name: text}.
function viewWorld(parent: string, title: string, files: Record<string, Record<string, string>>): World {
  const world = new World(parent, title);
  mkdirSync(join(world.repo, ".claude-plugin"), { recursive: true });
  writeFileSync(join(world.repo, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "tool-shed", plugins: Object.keys(files).map((p) => ({ name: p, source: `./plugins/${p}` })) }));
  gitInit(world.repo);
  world.lines.push(`ATLAS_COMPOUND_REPO=${world.repo}`);
  world.write();
  for (const [plugin, texts] of Object.entries(files)) {
    const folder = join(world.repo, "plugins", plugin, ".compound", "views");
    mkdirSync(folder, { recursive: true });
    for (const [file, text] of Object.entries(texts)) writeFileSync(join(folder, file), text);
  }
  return world;
}

