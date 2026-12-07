// Checks for the analytics tools: what query.ts makes of the files before DuckDB starts, then, with
// DuckDB on PATH, the tables and views on an empty data folder and on a generated log, every query of
// ../reference/queries.md, the lock on DuckDB, the view files, newer.ts, pull.ts, and the end of every
// DuckDB a query starts. Run: `bun test skills/analytics` from the plugin's folder, `duckdb` on PATH.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extraKind, feedbackRows, fits, lit, PARTIAL } from "./query.ts";
import {
  changed, claude, codex, cookbook, DAY, duckdbLeft, entry, errors, evalRun, fresh, generate, generateEvals, generateFeedback,
  grok, HAS_DUCKDB, HAS_RSYNC, Log, NOTE, now, S0, S1, S2, S3, S3_CHILD, S4, tree, values, World,
} from "./test-world.ts";
import { type Lookup, missedNewer, noteDate, Qmd } from "./newer.ts";
import { plan, Refused } from "./pull.ts";

const LONG = 120_000;
const queries = cookbook();
const asked = new Map(queries);

describe("before DuckDB starts", () => {
  test("a value its column cannot hold is left empty; an extra column takes the type its values share", () => {
    const cases: [unknown, string][] = [[1, "BIGINT"], [1.5, "BIGINT"], ["1", "BIGINT"], [1.5, "DOUBLE"], [true, "BOOLEAN"], ["yes", "BOOLEAN"],
      ["2030-01-02", "DATE"], ["2030-02-30", "DATE"], ["2030-01-02T03:04:05.123Z", "TIMESTAMPTZ"], ["not a time", "TIMESTAMPTZ"], [5, "VARCHAR"], [[1], "JSON"]];
    expect(cases.map(([v, k]) => fits(v, k))).toEqual([1, null, null, 1.5, true, null, "2030-01-02", null, "2030-01-02T03:04:05.123Z", null, null, [1]]);
    const kinds = [[], ["a"], [true], [0, 1], [1, 2.5], [1, "a"], [[1]]];
    expect(kinds.map(extraKind)).toEqual(["VARCHAR", "VARCHAR", "BOOLEAN", "BIGINT", "DOUBLE", "JSON", "JSON"]);
  });

  test("feedback: front matter, the title from the file name less the id, the machine from the folder, agent and session from the private part", () => {
    const entries = join(fresh("units"), "feedback", "box-a");
    entry(entries, "s-abcdef", { id: "0123abcd", status: "draft", created: "2030-01-08T10:00:00Z", machine: "elsewhere", title: "Words: of a title", issue_number: 4 }, "s-issue-part", "Codex");
    writeFileSync(join(entries, "2030-01-09-no-title-deadbeef.md"), "---\nstatus: 'open'\nnot a field\n---\n\n- Agent: Claude Code, Codex\n- Session id: not known\n");
    const rows = feedbackRows([{ plugin: null, folder: join(entries, "..") }]);
    expect(rows.map((r) => [r.title, r.machine, r.date, r.status, r.agent, r.session, r.issue])).toEqual([
      ["Words: of a title", "box-a", "2030-01-08", "draft", "codex", "s-abcdef", 4], ["2030-01-09-no-title-deadbeef", "box-a", "2030-01-09", "open", null, null, null]]);
  });

  test("newer: a newer note the session read, before the search or after, is not flagged; a note's date is its front matter's", () => {
    const root = fresh("newer");
    const brain = join(root, "brain");
    mkdirSync(join(brain, "inbox"), { recursive: true });
    writeFileSync(join(brain, "inbox", "old.md"), `---\ndescription: ${"x".repeat(300 * 1024)}\nupdated: 2030-01-01\n---\nold\n`);
    writeFileSync(join(brain, "inbox", "new.md"), "---\nupdated: 2030-06-01\n---\nnew\n");
    const qmd = join(root, "qmd"); // ranks the newer note above the older one
    writeFileSync(qmd, `#!/bin/sh\ncase "$1" in\n  collection) echo "  Path: ${brain}" ;;\n  query|search) echo "qmd://notes/inbox/new.md"; echo "qmd://notes/inbox/old.md" ;;\nesac\n`, { mode: 0o755 });
    const row = (minute: number, kind: string, query: string | null, paths: string[] | null) => ({ agent: "claude", session: "s", ts: `2030-07-01 10:0${minute}:00`, kind, query, paths });
    const search = row(1, "qmd_query", "acme price", null), readOld = row(2, "read", null, ["inbox/old.md"]);
    const flagged = (rows: Lookup[]) => missedNewer(new Map([["s", rows]]), new Qmd(qmd, brain, 0), brain, 20)[0].map((flag) => flag[5]);
    expect(flagged([search, readOld])).toEqual(["inbox/new.md"]);
    expect(flagged([row(0, "read", null, ["inbox/new.md"]), search, readOld])).toEqual([]);
    expect(flagged([search, readOld, row(3, "read", null, ["inbox/new.md"])])).toEqual([]);
    expect([noteDate(brain, "inbox/old.md"), noteDate(brain, "missing.md")]).toEqual(["2030-01-01", ""]);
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
      ["a folder analytics does not read", ["host:evals/server", join(root, "evals")]], ["one argument", ["host:logs/server"]]];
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

describe("refusals", () => {
  test("refused before DuckDB: a shell command on any line, no SQL, a bad month, timeout or option; DuckDB missing", () => {
    const world = new World(fresh("refusals"), "refusals");
    const none = world.run(["SELECT 1"], { env: { PATH: join(world.root, "bin") } });
    expect([none.status, none.stdout, none.stderr.includes("brew install duckdb"), JSON.parse(world.run(["--paths"], { env: { PATH: "" } }).stdout).duckdb]).toEqual([3, "", true, null]);
    const marker = join(world.root, "ran");
    for (const args of [[`.sh touch ${marker}`], [`SELECT 1;\n  .output ${marker}`], ["   "], ["--since", "2030-13", "SELECT 1"], ["--timeout", "0", "SELECT 1"], ["--console"]]) {
      const done = world.run(args);
      expect([args, done.status, done.stdout, existsSync(marker)]).toEqual([args, 2, "", false]);
    }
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
    for (let i = 0; i < 20 && duckdbLeft(folder).length; i++) await Bun.sleep(100);
    const left = duckdbLeft(folder);
    for (const line of left) process.kill(Number(line.split(/\s+/)[0]), "SIGKILL");
    expect(left).toEqual([]);
  }
  scratch = [];
});

describe.skipIf(!HAS_DUCKDB)("with DuckDB", () => {
  test("views of plugins and your own run after the lock, each in its schema; a broken one is set aside", () => {
    const world = new World(watched("views"), "views");
    const demo = join(world.marketplace(["demo"], "demo-views"), ".compound", "views");
    mkdirSync(demo, { recursive: true });
    writeFileSync(join(demo, "10-demo.sql"), "-- a `;` in a comment splits nothing.\ncreate view greeting as select 'it''s; fine' as t -- no `;` at the end\n");
    writeFileSync(join(demo, "20-more.sql"), "CREATE VIEW after AS SELECT 1 AS one;\nCREATE VIEW per_agent AS SELECT agent, count(*) AS n FROM sessions GROUP BY ALL;\n");
    const personal = join(world.root, "compound", "views"); // beside the config file
    mkdirSync(personal, { recursive: true });
    writeFileSync(join(personal, "mine.sql"), "CREATE VIEW mine AS SELECT count(*) AS n FROM demo_views.after;\n");
    expect(world.rows("SELECT t, (SELECT n FROM personal.mine) AS n, (SELECT count(*) FROM demo_views.per_agent) AS agents, current_schema() AS s FROM demo_views.greeting"))
      .toEqual([{ t: "it's; fine", n: 1, agents: 0, s: "main" }]);
    expect(JSON.parse(world.run(["--paths"]).stdout).views.map((v: { files: string[] }) => v.files.length)).toEqual([2, 1]);

    const secret = join(world.root, "secret.csv"), made = ["out.csv", "ran"].map((n) => join(world.root, n));
    writeFileSync(secret, "a\nSECRET-ROW-TEXT\n");
    writeFileSync(join(demo, "30-dot.sql"), `CREATE VIEW dotty AS SELECT 1;\n.shell touch ${made[1]}\n`);
    for (const text of [`CREATE VIEW peek AS SELECT * FROM read_csv('${secret}');`, `COPY events TO '${made[0]}';`]) {
      writeFileSync(join(demo, "40-hostile.sql"), text + "\n");
      const done = world.run(["--json", "SELECT count(*) AS n FROM events"]);
      const lines = done.stderr.split("\n").filter((line) => line.startsWith("query.ts: views: "));
      expect([done.status, JSON.parse(done.stdout || "null"), (done.stdout + done.stderr).includes("SECRET-ROW-TEXT")]).toEqual([0, [{ n: 0 }], false]);
      expect([lines.length, lines[0].includes("30-dot.sql: skipped"), lines[1].includes("this query ran without the view files")]).toEqual([2, true, true]);
    }
    expect(made.map(existsSync)).toEqual([false, false]);
    const none = world.run(["--json", "--no-views", "SELECT * FROM demo_views.greeting"]);
    expect([none.status !== 0, none.stderr.includes("query.ts: views")]).toEqual([true, false]);
  }, LONG);

  test("a configuration the lock leaves open is closed; a lock check with no answer stops the query", () => {
    const world = new World(watched("lock"), "open-lock");
    const tool = JSON.stringify(join(import.meta.dir, "query.ts"));
    const code = `import { run } from ${tool}; process.exit(await run("SELECT current_setting('lock_configuration') AS locked", "json", undefined, { lock: "SET enable_external_access=false;\\n" }));`;
    expect(JSON.parse(world.script(code).stdout)).toEqual([{ locked: true }]);
    const bin = join(world.root, "slow-bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "duckdb"), `#!/bin/sh\ncase "$*" in *lock.sql*) exec sleep 30 ;; esac\nexec ${Bun.which("duckdb")} "$@"\n`, { mode: 0o755 });
    const slow = `import { run, cli } from ${tool}; await cli(run("SELECT 1", "json", undefined, { checkSeconds: 1 }));`;
    const done = world.script(slow, [], { PATH: `${bin}:${process.env.PATH}` });
    expect([done.status, done.stdout, done.stderr.trim()]).toEqual([2, "", "DuckDB could not be checked before the query, so nothing was queried: the check took over 1 seconds"]);
  }, LONG);

  test("a fresh install: every table and view is there, empty, and every cookbook query runs", () => {
    const world = new World(watched("empty"), "empty");
    rmSync(world.data, { recursive: true }); // not even the data folder exists yet
    const tables = world.rows("SHOW TABLES").map((r) => r.name).sort();
    expect(tables).toEqual(["agent_runs", "eval_pairs", "eval_pairs_all", "eval_runs", "eval_trials", "eval_trials_all", "events", "events_rooted", "feedback",
      "instruction_files", "lookups", "plugin_skills", "prompts", "sessions", "skill_loads", "tool_calls"]);
    expect(world.rows(tables.map((t) => `SELECT '${t}' AS t, count(*) AS n FROM ${t}`).join(" UNION ALL ")).filter((r) => r.n !== 0)).toEqual([]);
    expect(queries.length).toBe(22);
    for (const [title, sql] of queries) expect([title, world.run([sql]).stderr]).toEqual([title, ""]);
    expect([existsSync(world.data), readdirSync(world.temp)]).toEqual([false, []]); // a query creates no data folder and leaves no work folder
  }, LONG);

  describe("a generated log, eval runs and feedback entries", () => {
    const tmp = watched("generated");
    const world = new World(tmp, "generated");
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
      const sessions = Object.fromEntries(world.rows("SELECT * FROM sessions").map((r) => [r.session, r]));
      expect(Object.keys(sessions).sort()).toEqual([S0, S1, S2, S3]);
      const pick = (row: Record<string, unknown>, ...keys: string[]) => keys.map((k) => row[k]);
      const counts = ["agent", "prompts", "tool_calls", "failed_calls", "subagent_calls", "skill_calls", "subagents", "closed"];
      expect(pick(sessions[S1], ...counts)).toEqual(["claude", 2, 9, 2, 2, 1, 1, true]);
      expect(pick(sessions[S1], "repo", "model", "source", "reason", "tokens_in", "tokens_cached", "tokens_out", "cost_usd", "seconds"))
        .toEqual(["tool-shed", "claude-test-9", "startup", "other", 1000, 800, 50, 0.5, 60]);
      expect(pick(sessions[S2], ...counts, "model", "tokens_in")).toEqual(["codex", 1, 5, 1, 0, 0, 0, true, "gpt-test-1", 2000]);
      expect(pick(sessions[S3], ...counts, "reason")).toEqual(["grok", 1, 5, 1, 1, 0, 1, true, "shutdown"]);
      expect(values(world.rows("SELECT agent, tool_class, count(*) AS n, count(*) FILTER (WHERE ok = false) AS failed, count(*) FILTER (WHERE ok IS NULL) AS unknown FROM tool_calls GROUP BY ALL ORDER BY ALL")))
        .toEqual([["claude", "agent", 1, 0, 0], ["claude", "read", 2, 1, 0], ["claude", "shell", 5, 1, 0], ["claude", "skill", 2, 0, 0],
          ["codex", "edit", 2, 1, 0], ["codex", "shell", 3, 0, 3], ["grok", "agent", 1, 0, 1], ["grok", "read", 1, 0, 1], ["grok", "shell", 3, 1, 0]]);
      expect(world.rows("SELECT session, in_subagent, agent_id FROM tool_calls WHERE tool_use_id = 't3-4'")).toEqual([{ session: S3, in_subagent: true, agent_id: S3_CHILD }]);
    }, LONG);

    test("skill loads, subagent runs, prompts, lookups, instruction files and plugin skills", () => {
      expect(values(world.rows("SELECT session, skill, plugin, name, how FROM skill_loads ORDER BY ts, how"))).toEqual([
        [S0, "demo-plugin:old-skill", "demo-plugin", "old-skill", "tool"], [S1, "demo-plugin:demo", "demo-plugin", "demo", "command"],
        [S1, "demo-plugin:demo", "demo-plugin", "demo", "tool"], [S2, "typed", null, "typed", "command"], [S2, "demo", null, "demo", "read"], [S3, "demo", null, "demo", "read"]]);
      expect(values(world.rows("SELECT agent, session, agent_id, subagent_type, description, prompt_chars, launched, model, tokens, reported_ms, tool_calls, failed_calls FROM agent_runs ORDER BY ts")))
        .toEqual([["claude", S1, "sub1", "Explore", "Look around", 40, true, "claude-test-1", 1000, 3000, 2, 1], ["grok", S3, S3_CHILD, "general-purpose", "Look around", 30, true, null, null, 4008, 1, 0]]);
      expect(values(world.rows("SELECT session, prompt, command, in_subagent FROM prompts ORDER BY ts"))).toEqual([
        [S1, "/demo-plugin:demo run it", "demo-plugin:demo", false], [S1, "thanks", null, false], [S2, "/typed now", "typed", false], [S3, "do the thing", null, false], [S3, "look around", null, true]]);
      expect(values(world.rows('SELECT agent, kind, tool, query, paths, hits, "exit" FROM lookups ORDER BY ts, n'))).toEqual([
        ["claude", "grep", "grep", "acme", null, 0, 1], ["claude", "qmd_query", "qmd", "acme price", null, 2, null], ["claude", "read", "Read", null, ["inbox/a.md"], null, null],
        ["codex", "grep", "rg", "acme", null, null, null], ["codex", "read", "sed", null, ["inbox/a.md"], null, null]]);
      const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
      expect(values(world.rows(`SELECT agent, kind, path, bytes, sha FROM instruction_files WHERE session IN ('${S1}', '${S2}') ORDER BY ts, n`))).toEqual([
        ["claude", "project", "CLAUDE.md", 10, sha("Be brief.\n")], ["claude", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")],
        ["codex", "project", join(tmp, "brain", "AGENTS.md"), 12, sha("Notes only.\n")]]);
      expect(world.rows("SELECT skill FROM plugin_skills ORDER BY ALL").map((r) => r.skill)).toEqual(["demo", "old-skill", "typed", "unused"]);
    }, LONG);

    test("eval runs in both places, typed, partial runs apart", () => {
      expect(values(world.rows("SELECT run_id, plugin, place, complete, typeof(started) AS t, ended IS NULL AS open, versions->>'$.pr.kind' AS pr, \"primary\" FROM eval_runs ORDER BY run_id"))).toEqual([
        ["2030-01-02-0900-demo", "demo-plugin", "plugin", true, "TIMESTAMP WITH TIME ZONE", false, "worktree", "claude"],
        ["2030-01-03-0900-demo", "demo-plugin", "plugin", false, "TIMESTAMP WITH TIME ZONE", true, null, null],
        ["2030-01-04-0900-loose", "loose-plugin", "data", true, "TIMESTAMP WITH TIME ZONE", true, null, null]]);
      expect(world.rows("SELECT (SELECT count(*) FROM eval_trials) AS trials, (SELECT count(*) FROM eval_trials_all) AS every, (SELECT count(*) FROM eval_pairs) AS pairs, (SELECT count(*) FROM eval_pairs_all) AS every_pair"))
        .toEqual([{ trials: 4, every: 7, pairs: 2, every_pair: 4 }]);
      const trials = values(world.rows("SELECT run_id, plugin, case_id, rep, secs, passed, score, model, typeof(found) AS f, typeof(counts_grep) AS g, typeof(score) AS s FROM eval_trials_all ORDER BY run_id, version, case_id"));
      expect(trials[0]).toEqual(["2030-01-02-0900-demo", "demo-plugin", "c1", 1, 10.5, true, null, "claude-test-9", "JSON", "BIGINT", "DOUBLE"]);
      expect(trials.at(-1)!.slice(0, 7)).toEqual(["2030-01-04-0900-loose", "loose-plugin", "k2", null, null, null, 1]);
    }, LONG);

    test("feedback entries, one per status, and two no tool wrote", () => {
      const url = "https://github.com/example/tool-shed/";
      expect(values(world.rows("SELECT id, CAST(date AS VARCHAR) AS date, machine, agent, plugin, category, status, title, issue, issue_url, pr, session, "
        + "epoch(COALESCE(applied, dismissed) - created) AS later FROM feedback ORDER BY date"))).toEqual([
        ["0a1b2c3d", "2030-01-01", "laptop", "codex", null, "missing-context", "draft", "About the checkout", null, null, null, null, null],
        ["ef56ab12", "2030-01-02", "laptop", "claude", "demo-plugin", "other", "dismissed", "Not a problem", null, null, null, null, 3600],
        ["cd34ef56", "2030-01-03", "laptop", "claude", "demo-plugin", "missing-check", "applied", "Sorting drops nested items", 10, url + "issues/10", url + "pull/11", null, 86400],
        ["ab12cd34", "2030-01-05", "laptop", "claude", "demo-plugin", "missing-check", "pending", "The skill missed a step: twice", 12, url + "issues/12", null, S1, null],
        [null, "2030-01-06", "server", null, null, null, "fixed", "2030-01-06-odd-entry", 7, null, null, null, null],
        [null, "2030-01-07", "server", null, null, null, null, "2030-01-07-no-front-matter", null, null, null, null, null]]);
    }, LONG);

    test("--paths: the log, the plugins, both places eval runs live in, feedback, and the files left out, said on every query", () => {
      const found = JSON.parse(world.run(["--paths"]).stdout);
      expect([found.machine, found.log.files, Object.keys(found.log.machines), found.plugins]).toEqual(["laptop", 5, ["laptop"], { "demo-plugin": source }]);
      expect(found.evals.map((e: Record<string, unknown>) => [e.plugin, e.place, e.folder, e.runs, e.complete, e.not_loaded, e.unreadable]))
        .toEqual([["demo-plugin", "plugin", world.private_("demo-plugin", "evals"), 2, 1, 0, 1], [null, "data", join(world.data, "evals"), 1, 1, 1, 0]]);
      expect(found.feedback.map((f: Record<string, unknown>) => [f.plugin, f.folder, f.entries]))
        .toEqual([[null, world.private_(null, "feedback"), 3], ["demo-plugin", world.private_("demo-plugin", "feedback"), 3]]);
      const loose = join(world.data, "evals", "loose-plugin", "laptop", "2030-01-04-0900-loose", "derived", "trials.jsonl");
      const broken = join(world.private_("demo-plugin", "evals"), "laptop", "2030-01-05-0900-demo", "manifest.json");
      const done = world.run(["--json", "SELECT 8 AS n"]);
      expect([JSON.parse(done.stdout), done.stderr.split("\n").filter(Boolean)]).toEqual([[{ n: 8 }], [
        `${NOTE}1 file(s), derived file of an eval run: a line that is not a JSON object, so ${PARTIAL}. One of them: ${loose}`,
        `${NOTE}1 file(s), eval manifest: not a JSON object. One of them: ${broken}`]]);
    }, LONG);

    test("every cookbook query runs, and the ones the skill leans on give the right answer; so do the queries of the other pages", () => {
      const answers = new Map<string, Record<string, unknown>[]>();
      for (const [title, sql] of queries) {
        const done = world.run(["--json", sql]);
        expect([title, done.status, errors(done)]).toEqual([title, 0, ""]);
        answers.set(title, done.stdout.trim() ? JSON.parse(done.stdout) : []);
      }
      const of = (title: string) => answers.get(title)!;
      expect(of("How many sessions per agent, machine and repository?").map((r) => [r.agent, r.repo, r.sessions]))
        .toEqual([["claude", "tool-shed", 2], ["codex", "(no repository)", 1], ["grok", "tool-shed", 1]]);
      expect(of("Which tools fail most, by tool and agent?").filter((r) => r.agent === "codex").map((r) => [r.tool, r.failed_pct])).toEqual([["apply_patch", 50], ["Bash", null]]);
      expect(of("Which skills were loaded each day?").map((r) => [r.skill, r.loads, r.agents, r.how]))
        .toEqual([["demo", 1, "grok", "read"], ["demo", 1, "codex", "read"], ["typed", 1, "codex", "command"], ["demo", 2, "claude", "command, tool"]]);
      expect(of("Which subagent types do I use, and what do they cost?").map((r) => [r.agent, r.subagent_type, r.runs, Number(r.tokens ?? -1), r.median_seconds]))
        .toEqual([["claude", "Explore", 1, 1000, 3], ["grok", "general-purpose", 1, -1, 4]]);
      expect(of("How do agents find notes, per day and agent?").map((r) => [r.agent, r.sessions, r.searches_per_session, r.usual_first_search, r.searches_to_first_read, r.re_search_pct]))
        .toEqual([["codex", 1, 1, "grep", 1, 0], ["claude", 1, 2, "grep", 2, 50]]);
      expect(of("How did each version do, per run and agent?").map((r) => [r.version, r.trials, r.scored, r.not_ok, r.passed_pct])).toEqual([["main", 2, 2, 0, 50], ["pr", 2, 1, 1, 100]]);
      expect(of("What happened in the sessions that led to feedback?").map((r) => [r.title, r.agent, r.tool_calls, r.skills])).toEqual([["The skill missed a step: twice", "claude", 9, "demo"]]);
      expect(of("What happened in the latest session, call by call?").length).toBe(12);
      const shown = ["SKILL.md", "reference/machines.md", "reference/schema.md"].flatMap((page) =>
        [...readFileSync(join(import.meta.dir, "..", page), "utf8").matchAll(/\{QUERY\} "(SELECT[^"]+)"/g)].map((m) => m[1]));
      expect([shown.length, ...shown.map((sql) => errors(world.run([sql])))]).toEqual([2, "", ""]);
    }, LONG);

    test("output shapes, SQL from stdin or after a comment, --since, a SQL error", () => {
      expect(world.run(["SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL"]).stdout.split("\n").slice(0, 3)).toEqual(["| agent  | n |", "|--------|--:|", "| claude | 2 |"]);
      expect(world.run(["--csv", "SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL"]).stdout.split("\n").slice(0, 2)).toEqual(["agent,n", "claude,2"]);
      expect(JSON.parse(world.run(["--json", "-"], { stdin: "SELECT 7 AS n" }).stdout)).toEqual([{ n: 7 }]);
      expect(JSON.parse(world.run(["--json", "-- the count\nSELECT 6 AS n"]).stdout)).toEqual([{ n: 6 }]);
      const big = world.run(["--csv", "SELECT repeat('x', 100) AS t FROM range(5000)"]);
      expect([big.status, big.stdout.length]).toEqual([0, 2 + 5000 * 101]); // all of a long result arrives
      const recent = new Date((at - 3 * DAY) * 1000).toISOString().slice(0, 7);
      expect(world.rows(`SELECT count(*) AS n FROM sessions WHERE session = '${S0}'`)).toEqual([{ n: 1 }]);
      expect(JSON.parse(world.run(["--json", "--since", recent, `SELECT count(*) AS n FROM sessions WHERE session = '${S0}'`]).stdout)).toEqual([{ n: 0 }]);
      const done = world.run(["SELECT nope FROM sessions"]);
      expect([done.status, done.stderr.includes("nope"), done.stderr.includes("Loading resources"), done.stderr.includes("\x1b")]).toEqual([1, true, false, false]);
    }, LONG);

    test("locked: the SQL cannot read or write a file, load an extension, read the environment or undo the lock; reading changes nothing", () => {
      const out = join(world.root, "out.csv");
      for (const sql of [`COPY (SELECT 1) TO ${lit(out)}`, `SELECT * FROM read_text(${lit(world.cfg)})`, "SELECT * FROM glob('/etc/*')",
        `ATTACH ${lit(join(world.root, "x.db"))}`, "INSTALL httpfs", "LOAD httpfs", "SELECT getenv('ATLAS_SECRET_PROBE')", "SET enable_external_access=true", "SET lock_configuration=false"]) {
        const done = world.run([sql]);
        expect([sql, done.status !== 0, (done.stdout + done.stderr).includes("ENV-VALUE-TEXT")]).toEqual([sql, true, false]);
      }
      expect([out, join(world.root, "x.db")].map(existsSync)).toEqual([false, false]);
      expect(changed(before, tree(world.root)).filter((path) => !path.startsWith("cache/bun/"))).toEqual([]); // Bun's own transpiler cache
      expect([readdirSync(world.temp), readdirSync(join(world.root, "home"))]).toEqual([[], []]);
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
      expect([done.status, done.stdout.split("\n")[0], [...new Set(rows.map((r) => r.split(" | ")[1]))].sort(), rows.every((r) => r.includes("| inbox/b.md | 2999-01-01 |"))])
        .toEqual([0, "## Missed newer notes (3 in 3 queries rechecked)", ["claude", "codex"], true]);
      const lines = readFileSync(calls, "utf8").trim().split("\n");
      expect([...new Set(lines.map((line) => line.split(" ")[0]))].sort()).toEqual(["collection", "query", "search"]); // QMD's read-only commands only
      expect(newer("--max-queries", "1").stdout.split("\n")[0]).toBe("## Missed newer notes (1 in 1 queries rechecked)");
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
      const copy = join(logs, "server", basename(month), `${S4}.jsonl`), kept = readFileSync(copy, "utf8") + '{"v":1}\n';
      writeFileSync(copy, kept); // this side went on with a file: a newer copy here is kept
      utimesSync(copy, now() + 3600, now() + 3600);
      new Log(other, "server").add(now() - DAY + 3605, claude(S1, "UserPromptSubmit", "/srv/work", { prompt: "more" })); // the other machine went on
      expect([pull(join(other, "logs", "server"), logs).stdout.trim().split("\n").at(-1), readFileSync(copy, "utf8")]).toEqual([`1 file(s) arrived in ${join(logs, "server")}`, kept]);

      expect(values(world.rows("SELECT machine, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY ALL"))).toEqual([["laptop", 4], ["server", 3]]);
      expect(values(world.rows(`SELECT machine, prompts, tool_calls FROM sessions WHERE session = '${S1}' ORDER BY machine`))).toEqual([["laptop", 2, 9], ["server", 3, 2]]);
      expect(values(world.rows(`SELECT machine, count(*) AS n FROM events WHERE session = '${S4}' GROUP BY ALL`))).toEqual([["server", 5]]); // the folder's machine, whatever the record says
      const answers = new Map(queries.map(([title, sql]) => [title, world.rows(sql)]));
      expect(answers.get("What happened in the sessions that led to feedback?")!.map((r) => [r.title, r.tool_calls])).toEqual([["The skill missed a step: twice", 9]]);
      expect(answers.get("What happened in the latest session, call by call?")!.length).toBe(1); // the other machine's, not the laptop's session with that id
      expect(answers.get("Which commands do I type?")!.filter((r) => r.command === "demo-plugin:demo").map((r) => [r.times, r.sessions])).toEqual([[2, 2]]);
      expect(answers.get("Which notes are read most?")!.filter((r) => r.note === "inbox/a.md").map((r) => [r.reads, r.sessions])).toEqual([[3, 3]]);
    }, LONG);
  });

  test("Antigravity: turns, not sessions, end; its token totals are the session's so far", () => {
    const world = new World(watched("agy"), "agy");
    const source = world.marketplace(["demo"]);
    const log = new Log(world.data, "laptop"), at = now() - DAY, root = "0ccccccc-1111-4222-8333-77777777aaaa";
    const transcript = join(world.root, "agy-transcript.jsonl");
    const turn = JSON.stringify({ model: "gemini-test-high", input_tokens: 100, cache_read_tokens: 50, output_tokens: 10 }) + "\n";
    const base = { conversationId: root, rootConversationId: root, cwd: world.repo, workspacePaths: [world.repo], modelName: "gemini-test-high", transcriptPath: transcript, lastUserInput: "/demo-plugin:demo go" };
    const agy = (t: number, event: object) => log.add(at + t, { ...base, ...event });
    writeFileSync(transcript, turn);
    agy(0, { hookEventName: "SessionStart" });
    agy(1, { hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 1 });
    agy(2, { hookEventName: "PostToolUse", stepIdx: 2, error: "", result: "text", toolCall: { args: { Path: join(source, "skills", "demo", "SKILL.md") }, id: "a-1", name: "read_file" } });
    agy(3, { hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", error: "" });
    writeFileSync(transcript, turn + turn);
    agy(4, { hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 5 });
    agy(5, { hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", error: "" });
    expect(values(world.rows("SELECT closed, turns, prompts, tool_calls, tokens_in, tokens_cached, tokens_out, model FROM sessions"))).toEqual([[false, 2, 2, 1, 300, 100, 20, "gemini-test-high"]]);
    expect(values(world.rows("SELECT how, name FROM skill_loads ORDER BY how"))).toEqual([["command", "demo"], ["command", "demo"], ["read", "demo"]]);
  }, LONG);

  test("nested subagents, and a SKILL.md that is only named", () => {
    const world = new World(watched("edges"), "edges");
    const brain = join(world.root, "brain");
    mkdirSync(join(brain, "inbox"), { recursive: true });
    writeFileSync(join(brain, "inbox", "b.md"), "note\n");
    const log = new Log(world.data, "laptop", brain), at = now() - DAY;
    const top = "55555555-aaaa-7bbb-8ccc-000000000005", child = "55555555-aaaa-7bbb-8ccc-0000000000c1", grand = "55555555-aaaa-7bbb-8ccc-0000000000c2";
    const kid = { subagentType: "general-purpose" };
    log.add(at, grok(top, "session_start", "/w", { source: "new" }));
    log.add(at + 1, grok(top, "subagent_start", "/w", { subagentId: child, ...kid }));
    log.add(at + 2, grok(child, "subagent_start", "/w", { subagentId: grand, ...kid }));
    log.add(at + 3, grok(grand, "post_tool_use", "/w", { toolName: "run_terminal_command", toolUseId: "e-1", durationMs: 5, toolInput: { command: "echo deep" },
      toolResult: { type: "Bash", exit_code: 0, output: [104], timed_out: false }, ...kid }));
    expect(values(world.rows("SELECT session, subagents, tool_calls FROM sessions"))).toEqual([[top, 2, 1]]);

    const s5 = "66666666-aaaa-4bbb-8ccc-000000000006", s6 = "66666666-aaaa-4bbb-8ccc-000000000007";
    const commands = ["ls /x/skills/listed/SKILL.md", "echo /x/skills/echoed/SKILL.md", "sed -n 1,200p '/x/skills/printed/SKILL.md'", "cd /x && cat skills/after-cd/SKILL.md",
      "cat /x/other.txt > /x/skills/written/SKILL.md", "bash -lc 'cat skills/wrapped/SKILL.md'", "cat skills/backup/SKILL.md.bak", "true || cat skills/after-or/SKILL.md"];
    for (const [n, command] of commands.entries()) {
      log.add(at + 10 + n, codex(s5, "PostToolUse", "/w", { tool_name: "Bash", tool_use_id: `k-${n}`, tool_input: { command }, tool_response: "" }));
      log.add(at + 10 + n, claude(s6, "PostToolUse", "/w", { tool_name: "Bash", tool_use_id: `c-${n}`, duration_ms: 1, tool_input: { command }, tool_response: { stdout: "" } }));
    }
    log.add(at + 20, codex(s5, "PostToolUseFailure", "/w", { tool_name: "Bash", tool_use_id: "k-x", tool_input: { command: "cat /x/skills/cat-failed/SKILL.md" }, error: "Exit code 1" }));
    expect(world.rows(`SELECT name FROM skill_loads WHERE how = 'read' AND session = '${s5}' ORDER BY name`).map((r) => r.name)).toEqual(["after-cd", "printed", "wrapped"]);
    expect(world.rows(`SELECT name FROM skill_loads WHERE session = '${s6}'`)).toEqual([]);
  }, LONG);

  test("no DuckDB outlives a query: past its deadline (status 124) or on a signal (128 + its number), with the work folder removed", async () => {
    const world = new World(watched("work"), "work");
    const slowSql = "SELECT sum(hash(i)) FROM range(1000000000000) t(i)";
    const late = world.run(["--timeout", "1", "--json", slowSql]);
    expect([late.status, late.stdout, late.stderr.includes("ran past 1 seconds"), readdirSync(world.temp), duckdbLeft(world.temp)]).toEqual([124, "", true, [], []]);
    const slow = Bun.spawn([process.execPath, "--no-env-file", "--config=/dev/null", join(import.meta.dir, "query.ts"), slowSql],
      { env: world.env(), cwd: world.root, stdout: "ignore", stderr: "ignore" });
    for (let i = 0; i < 600 && !duckdbLeft(world.temp).length; i++) await Bun.sleep(50);
    await Bun.sleep(500);
    slow.kill("SIGTERM");
    expect([await slow.exited, readdirSync(world.temp)]).toEqual([143, []]);
  }, LONG);

  test("--since is a month of this computer's time zone over month folders named in UTC", () => {
    const world = new World(watched("since"), "since-local");
    const log = new Log(world.data, "laptop");
    for (const [sid, when] of [["a1", "2030-11-30T22:30:00Z"], ["a2", "2030-11-30T23:30:00Z"], ["a3", "2030-12-01T04:00:00Z"], ["a4", "2030-12-01T09:00:00Z"]]) {
      log.add(Date.parse(when) / 1000, claude(sid, "UserPromptSubmit", "/w", { prompt: "x" }));
    }
    const seen = (tz: string) => JSON.parse(world.run(["--json", "--since", "2030-12", "SELECT list(session ORDER BY session) AS s FROM events"], { env: { TZ: tz } }).stdout)[0].s;
    expect([seen("Europe/Madrid"), seen("America/Los_Angeles"), seen("UTC")]).toEqual([["a2", "a3", "a4"], ["a4"], ["a3", "a4"]]);
  }, LONG);
});
