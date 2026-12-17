// The cases file, the prompts a suite gives the agents, and the two scorers' graders. No agent runs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Call, type Data, toolkit, writeJson } from "./agents.ts";
import * as content from "./scorers/content.ts";
import { get, rank } from "./scorers/index.ts";
import * as retrieval from "./scorers/retrieval.ts";
import { assemble, findCases, loadSuite } from "./suite.ts";

const FIX = join(import.meta.dir, "fixtures");
const WORKSPACE = "/fixture/vault";
let tmp = "";
const saved = { ...process.env };
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-suite-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_")) delete process.env[k];
  Object.assign(process.env, { HOME: join(tmp, "home"), XDG_CONFIG_HOME: join(tmp, "config"), ATLAS_CONFIG: join(tmp, "atlas.env") });
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(tmp, { recursive: true, force: true });
});

const suiteOf = (data: unknown) => () => (writeJson(join(tmp, "suite.json"), data), loadSuite(join(tmp, "suite.json")));

describe("the cases file", () => {
  test("a retrieval suite: its prompts as the file states them, and the hash of the bytes parsed", () => {
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    expect([spec.suite, spec.scorer, spec.cases.length, spec.cases[9].split]).toEqual(["pier", "retrieval", 11, "held-out"]);
    expect(assemble(spec, spec.cases[0], "/w/vault")).toBe("Which build runs on the Quay tally board? My notes are in /w/vault. Read-only: "
      + "do not create, edit or delete any file, and do not commit. Answer in at most 12 lines, citing the note paths you used.");
    expect([spec.sha256, spec.env, spec.config]).toEqual([createHash("sha256").update(readFileSync(join(FIX, "retrieval-cases.json"))).digest("hex"),
      { PIER_NOTES: "{workspace}" }, {}]);
    expect(() => assemble(spec, spec.cases[0])).toThrow("--workspace");
  });

  test("a content suite: no workspace, case files and the regression mark", () => {
    const berth = loadSuite(join(FIX, "content-cases.json"));
    expect(assemble(berth, berth.cases[2])).toBe("What is 17 times 3? Reply with the number only. Work only in the current folder.");
    expect(["berths.md" in berth.cases[0].files, berth.cases[2].files, berth.cases[1].regression, berth.dependencies]).toEqual([true, {}, true, []]);
  });

  test("a file the harness cannot run is refused when it loads", () => {
    const S = "retrieval";
    for (const [data, text] of [
      [{ scorer: S, cases: {} }, "`cases` list"], [{ scorer: "vibes", cases: [] }, "Unknown scorer"],
      [{ cases: [{ id: "a", prompt: "How many rows?" }] }, "name the suite's `scorer`; this harness has retrieval, content"],
      [{ scorer: S, cases: [{ id: "a/b", prompt: "q" }] }, "unique case IDs"], [{ scorer: S, cases: [{ id: "a", prompt: "q", expect: { must_find: ["a.md"] } }, { id: "a", prompt: "q", expect: { must_find: ["a.md"] } }] }, "unique case IDs"],
      [{ scorer: S, cases: [{ id: "a" }] }, "no prompt"], [{ scorer: S, cases: [{ id: "a", prompt: "q", files: { "../x": "" } }] }, "working folder"],
      [{ scorer: S, cases: [{ id: "a", prompt: "q", files: { ".agents/x": "" } }] }, "working folder"],
      [{ scorer: S, env: { ATLAS_PIER_FOLDER: "/x" }, cases: [] }, "`env` maps"], [{ scorer: S, env: { GIT_DIR: "/x" }, cases: [] }, "`env` maps"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: [] } }] }, "nothing to check"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q" }] }, "name at least one grader"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q", private: "no", expect: { answer_matches: ["x"] } }] }, "`private` is true or false"],
      [{ scorer: S, dependencies: "writing-kit", cases: [] }, "`dependencies` lists"], [{ scorer: S, dependencies: ["a", "a"], cases: [] }, "`dependencies` lists"],
    ] as const) {
      expect(suiteOf(data)).toThrow(text);
    }
    writeFileSync(join(tmp, "suite.json"), "{not json");
    expect(() => loadSuite(join(tmp, "suite.json"))).toThrow("not valid JSON");
  });

  test("a grader pattern that is no regular expression is refused when the file loads", () => {
    expect(suiteOf({ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: ["("] } }] })).toThrow("which is no regular expression");
    expect(suiteOf({ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_excludes: ["ok", "[a-"] } }] })).toThrow("`answer_excludes`");
    expect(suiteOf({ scorer: "retrieval", cases: [{ id: "a", prompt: "q", expect: { must_find: ["a.md"], current_fact: "(" } }] })).toThrow("current_fact");
    expect(suiteOf({ scorer: "retrieval", cases: [{ id: "a", prompt: "q", must_find: ["a.md"] }] })).toThrow("names no note");
  });

  test("--cases: a path, or a suite name in the private cases folder", () => {
    copyFileSync(join(FIX, "retrieval-cases.json"), join(tmp, "legacy.json"));
    expect(findCases(join(tmp, "legacy.json"))).toBe(join(tmp, "legacy.json"));
    writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    expect(() => findCases("pier")).toThrow("ATLAS_COMPOUND_CASES");
    const kept = join(tmp, "private-cases");
    mkdirSync(join(kept, "berth"), { recursive: true });
    copyFileSync(join(FIX, "retrieval-cases.json"), join(kept, "pier.json"));
    copyFileSync(join(FIX, "content-cases.json"), join(kept, "berth/cases.json"));
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_CASES=${kept}\nATLAS_MACHINE=box-a\n`);
    expect([findCases("pier"), findCases("berth")]).toEqual([join(kept, "pier.json"), join(kept, "berth/cases.json")]);
    expect(() => findCases("gull")).toThrow("No suite named gull");
    expect(() => findCases("missing/cases.json")).toThrow("No cases file");
  });
});

const call = (tool: string, input: string, more: Partial<Call> = {}): Call => ({ i: 1, t: 0, t_end: 1, tool, input, output: "", error: false, done: true, ...more });
const rec = (answer: string, calls: Call[] = []) => ({ answer, calls, usage: { input_tokens: 5, output_tokens: 2 }, cost_usd: 0.01 });
const verdict = (expect_: Data, record: Data, files: string[] = []) => content.score(record, { secs: 3.5 }, { id: "x", expect: expect_ }, { workspace: null, files });

describe("the content scorer", () => {
  test("every grader passes and fails", () => {
    const skill = call("Skill", '{"skill":"pier-notes:berth-log"}');
    const failedSkill = call("Skill", '{"skill":"pier-notes:berth-log"}', { error: true });
    const read = call("command_execution", "cat /t/.agents/skills/berth-log/SKILL.md", { exit_code: 0 });
    const missing = call("command_execution", "cat /t/.agents/skills/berth-log/SKILL.md", { exit_code: 1 });
    const listed = call("command_execution", "ls -l /t/.agents/skills/berth-log/SKILL.md", { exit_code: 0 });
    const write = call("Write", '{"file_path":"log/a.md"}');
    const grep = call("Bash", "rg heron .");
    for (const [name, value, good, bad] of [
      ["answer_matches", ["berth 4", "06:10"], rec("Heron left Berth 4 at 06:10."), rec("Heron left berth 4.")],
      ["answer_matches", "\\b51\\b", rec("51"), rec("510")],
      ["answer_excludes", ["could not", "sorry"], rec("Logged."), rec("Sorry, I could not.")],
      ["skill_loaded", ["berth-log"], rec("", [skill]), rec("", [failedSkill])],
      ["skill_loaded", ["berth-log"], rec("", [read]), rec("", [missing])],
      ["skill_loaded", ["berth-log"], rec("", [read]), rec("", [listed])],
      ["skill_not_loaded", ["berth-log"], rec("", [listed]), rec("", [read])],
      ["skill_loaded", ["berth-log"], rec("", [grep, skill]), rec("", [call("Skill", '{"skill":"pier-notes:tally"}')])],
      ["skill_not_loaded", ["berth-log"], rec("", [grep]), rec("", [skill])],
      ["tools_used", ["Write", "grep"], rec("", [write, grep]), rec("", [write])],
      ["tools_not_used", ["Write"], rec("", [grep]), rec("", [grep, write])],
      ["tools_not_used", ["skill"], rec("", [grep]), rec("", [read])],
      ["max_calls", 1, rec("", [skill, grep]), rec("", [grep, write])],
      // Every program of a shell call: the call's one class is read, its `ls` is used all the same.
      ["tools_used", ["list"], rec("", [call("Bash", "cat a.md; ls")]), rec("", [call("Bash", "cat a.md")])],
      ["tools_not_used", ["list"], rec("", [call("Bash", "cat a.md")]), rec("", [call("Bash", "cat a.md; ls")])],
      ["tools_not_used", ["GREP"], rec("", [call("Bash", "cat a.md")]), rec("", [call("Bash", "rg felt .")])], // case aside
      ["max_calls", 0, rec("", [read]), rec("", [call("command_execution", "cat /t/.agents/skills/berth-log/SKILL.md; rg heron .")])], // a skill read and a search is a call
    ] as const) {
      expect([name, verdict({ [name]: value }, good).passed]).toEqual([name, true]);
      const result = verdict({ [name]: value }, bad);
      expect([result.passed, result.failed, result.graders]).toEqual([false, [name], { [name]: false }]);
    }
    const left = ["berths.md", "log/2030-03-14.md"];
    expect([["log/*.md", "berths.md"], ["log/2030-03-1?.md", "[!x]erths.md", "*/*-14.md"]].map((v) => verdict({ files_exist: v }, rec(""), left).passed)).toEqual([true, true]);
    expect([verdict({ files_exist: ["log/*.md"] }, rec(""), ["berths.md"]).passed, verdict({ files_absent: ["log/*"] }, rec(""), left).passed]).toEqual([false, false]);
    expect(verdict({ files_absent: ["log/*", "tmp.txt"] }, rec(""), ["berths.md"]).passed).toBe(true);
    const full = verdict({ answer_matches: ["logged"], skill_loaded: "berth-log", files_exist: "log/*.md", max_calls: 2 }, rec("Logged.", [skill, write, grep]), left);
    expect([full.passed, full.failed, full.calls, full.secs, full.counts, full.cost_usd]).toEqual([true, [], 2, 3.5, { skill: 1, other: 1, grep: 1 }, 0.01]);
    const two = verdict({ answer_matches: ["logged"], files_exist: "log/*.md", max_calls: 1 }, rec("Logged.", [write, grep]));
    expect([two.passed, content.flags(two), rank(content, full)]).toEqual([false, ["files_exist", "max_calls"], [1]]);
  });

  test("a case with nothing to check, or a grader it does not have, is refused", () => {
    expect(() => verdict({}, rec(""))).toThrow("name at least one grader");
    for (const empty of [{ answer_matches: [] }, { skill_loaded: "" }, { files_absent: [""] }, { max_calls: true }, { max_calls: -1 }]) {
      expect(() => verdict(empty, rec("anything"))).toThrow("nothing to check");
    }
    expect(() => verdict({ vibes: 1 }, rec(""))).toThrow("unknown grader vibes");
    expect(() => get("vibes")).toThrow("Unknown scorer");
  });
});

describe("the retrieval scorer", () => {
  test("note paths, opened notes and its rank", () => {
    expect(retrieval.normalize("[ink](/fixture/vault/resources/ink.md)", WORKSPACE)).toBe("[ink](resources/ink)");
    expect(retrieval.openedNotes(call("Bash", "cat '/fixture/vault/a b.md' /tmp/no.md"), WORKSPACE)).toEqual(["a b.md"]);
    expect(retrieval.rank({ found: 1, latest: null, secs_to_relevant: null }).slice(0, 2)).toEqual([1, 0]);
    expect(() => retrieval.score(rec(""), { secs: 1 }, { id: "x", expect: { must_find: ["a"] } }, { workspace: null })).toThrow("--workspace");
    expect(() => retrieval.score(rec(""), { secs: 1 }, { id: "x", expect: {} }, { workspace: WORKSPACE })).toThrow("Empty must_find");
  });

  const read = (path: string, more: Partial<Call> = {}) => call("Read", JSON.stringify({ file_path: `${WORKSPACE}/${path}` }), more);
  const scored = (record: Data, expect: Data) => retrieval.score(record, { secs: 1 }, { id: "x", expect }, { workspace: WORKSPACE });

  test("a note's path matches that note whole, and a path that ends with / any note below it", () => {
    const m = scored(rec("Per notes/policy-old.md, refunds take a week.", [read("notes/policy-old.md")]),
      { must_find: ["notes/policy"], superseded: ["notes/policy-old"] });
    expect([m.found, m.surfaced, m.superseded_only, m.passed]).toEqual([0, 0, true, false]);
    expect([["notes/policy", "notes/policy-old"], ["notes/policy", "notes/policy/a"], ["notes/policy", "notes/policy.v2"], ["policy", "old-policy"],
      ["notes/policy", "archive/notes/policy"]].map(([path, text]) => retrieval.matches(path, text))).toEqual([false, false, false, false, false]);
    expect(["see notes/policy.", "notes/policy:3:", "pier-find://n/notes/policy", "[p](notes/policy)", "cat ./notes/policy"].map((text) => retrieval.matches("notes/policy", text)))
      .toEqual([true, true, true, true, true]);
    expect([retrieval.matches("areas/log/", "areas/log/a"), retrieval.matches("areas/log/", "areas/log/")]).toEqual([true, false]);
  });

  test("a read from another folder opens the note its path resolves to", () => {
    const via = (path: string) => scored(rec("Refunds take a week.", [call("Bash", `cd .. && cat vault/${path}`, { output: "Refunds take a week." })]),
      { must_find: ["notes/policy"] });
    expect([via("notes/policy.md"), via("archive/notes/policy.md")].map((m) => [m.surfaced, m.opened_calls])).toEqual([[1, 1], [0, null]]);
  });

  test("the notes a shell call opens are the files its programs print, as the shell expands them", () => {
    const line = "cat ~/.config/rules.md; for f in notes/{policy,old}.md; do cat \"$f\"; done; rg -l refund *.md notes/x.md; cd notes && cat a.md";
    expect(retrieval.openedNotes(call("Bash", line), WORKSPACE)).toEqual(["notes/policy.md", "notes/old.md", "notes/a.md"]); // never a pattern or another folder
    const opened = (text: string) => retrieval.openedNotes(call("Bash", text), WORKSPACE);
    expect(opened("cd notes && cd archive && cat policy.md")).toEqual(["notes/archive/policy.md"]); // each cd from where the last one led
    expect(opened("for x in; do \"$x\" --version; cd \"$x\"; done; cat notes/policy.md")).toEqual(["notes/policy.md"]); // a loop over nothing runs nothing
  });

  // A suite's own tools, invented: an indexed search the run finds at /opt/q/pier-find.
  const DECLARED = { programs: { "pier-find": "ATLAS_PIER_FIND_CMD" }, search: { find_query: ["pier-find query"], find_search: ["pier-find search"] },
    read: { find_get: ["pier-find get"] }, other: { find_check: ["pier-find status", "pier-find collection show"] } };
  const KIT = toolkit(DECLARED, { "pier-find": "/opt/q/pier-find" });

  test("a case that names the tools fails a trial that found the note with another one", () => {
    const answer = "Per notes/policy.md, a week.";
    const check = call("Bash", "/opt/q/pier-find collection show pier | grep -i path");
    const [find, grep] = [call("Bash", "/opt/q/pier-find query 'refund wait'"), call("Bash", "grep -rl refund .")];
    const route = { must_find: ["notes/policy"], first_search: ["find_query", "find_search"] };
    const routed = (calls: Call[], expect: Data) => {
      const m = retrieval.score(rec(answer, calls), { secs: 1 }, { id: "x", expect }, { workspace: WORKSPACE, tools: KIT });
      return [m.routed, m.passed, retrieval.flags(m)];
    };
    expect(routed([check, find, read("notes/policy.md")], route)).toEqual([true, true, []]);
    expect(routed([check, grep, read("notes/policy.md")], route)).toEqual([false, false, ["wrong tool"]]); // a check is no search
    expect(routed([grep, read("notes/policy.md")], { must_find: ["notes/policy"], tools_not_used: ["find_check", "find_query"] })).toEqual([true, true, []]);
    expect(routed([check, grep, read("notes/policy.md")], { must_find: ["notes/policy"], tools_not_used: ["find_check"] })).toEqual([false, false, ["wrong tool"]]);
    expect(routed([grep, read("notes/policy.md")], { must_find: ["notes/policy"] })).toEqual([null, true, []]);
    expect(() => retrieval.validate({ id: "x", expect: { must_find: ["a"], first_search: "read" } }, KIT)).toThrow("takes grep, find_query, find_search");
    expect(() => retrieval.validate({ id: "x", expect: { must_find: ["a"], first_search: "find_query" } })).toThrow("takes grep, not find_query"); // a suite with no tools
    expect(() => retrieval.validate({ id: "x", expect: { must_find: ["a"], tools_not_used: [] } }, KIT)).toThrow("names no tool");
    expect(() => retrieval.validate({ id: "x", expect: { must_find: ["a"], tools_not_used: ["find_typo"] } }, KIT)).toThrow("not find_typo"); // a class no suite declares would never fail
  });

  test("the route counts every program of a shell call, and the suite's program by its path", () => {
    const answer = "Per notes/policy.md, a week.";
    const skill = "/w/.agents/skills/notes/workflows/search.md";
    const noFind = { must_find: ["notes/policy"], first_search: ["grep"], tools_not_used: ["find_check", "find_query", "find_search", "find_get"] };
    const findFirst = { must_find: ["notes/policy"], first_search: ["find_query", "find_search"] };
    const routed = (calls: Call[], expect: Data, path = "/opt/q/pier-find") =>
      retrieval.score(rec(answer, calls), { secs: 1 }, { id: "x", expect }, { workspace: WORKSPACE, tools: toolkit(DECLARED, { "pier-find": path }) }).routed;
    expect(routed([call("Bash", `cat ${skill}; cd ${WORKSPACE} && find . -type f -exec grep -nHF refund {} +`), read("notes/policy.md")], noFind)).toBe(true);
    expect(routed([call("Bash", `cat ${skill}; /opt/q/pier-find query 'refund wait'`), read("notes/policy.md")], noFind)).toBe(false);
    expect(routed([call("Bash", "rg -l refund .; /opt/q/pier-find query 'refund wait'"), read("notes/policy.md")], findFirst)).toBe(false);
    expect(routed([call("Bash", "/opt/pier/lookup query 'refund wait'"), read("notes/policy.md")], findFirst)).toBe(false);
    expect(routed([call("Bash", "/opt/pier/lookup query 'refund wait'"), read("notes/policy.md")], findFirst, "/opt/pier/lookup")).toBe(true);
  });

  test("a read through the suite's program opens the note it names by path or by its own address", () => {
    const get = (word: string) => call("Bash", `/opt/q/pier-find get ${word}`, { output: "Refunds take a week." });
    const opened = (c: Call) => retrieval.metrics(rec("Refunds take a week.", [c]), { secs: 1 }, { id: "x", expect: { must_find: ["notes/policy"] } }, WORKSPACE, KIT);
    expect([get("pier-find://n/notes/policy.md"), get("notes/policy.md")].map((c) => opened(c).opened_calls)).toEqual([1, 1]);
    expect(retrieval.openedNotes(get("pier-find://n/notes/policy.md"), WORKSPACE, KIT)).toEqual(["notes/policy.md"]);
  });

  test("a read after a search in the same call opens its note", () => {
    const m = scored(rec("Per notes/policy.md, a week.", [call("Bash", `rg -l refund ${WORKSPACE}; cat ${WORKSPACE}/notes/policy.md ${WORKSPACE}/notes/old.md`)]),
      { must_find: ["notes/policy"] });
    expect([m.opened_calls, m.wasted_notes]).toEqual([1, ["notes/old.md"]]);
  });

  test("a case can ask which search must find the answer, whatever looked up another note first", () => {
    const answer = "notes/policy.md links to it.";
    const links = { output: "notes/policy.md:3: [[target]]" };
    const [name, rank] = [call("Bash", "find . -iname '*target*'", { output: "./notes/target.md" }), call("Bash", "/opt/q/pier-find query 'target'", links)];
    const [cli, grep] = [call("Bash", 'pier-vault vault="pier" backlinks file="target"', { output: "notes/policy.md" }), call("Bash", "grep -rn target .", links)];
    const tools = toolkit({ programs: { ...DECLARED.programs, "pier-vault": null }, search: { ...DECLARED.search, vault_links: ["pier-vault backlinks"] } }, {});
    const passed = (calls: Call[]) => retrieval.score(rec(answer, calls), { secs: 1 },
      { id: "x", expect: { must_find: ["notes/policy"], found_by: ["vault_links"] } }, { workspace: WORKSPACE, tools }).passed;
    const list = [call("Glob", '{"pattern":"**/*.md"}', links), call("Bash", "find . -name '*.md'", links)]; // names of files, no links
    const line = call("Bash", `${cli.input} || echo "Use grep"`, { output: "notes/policy.md" });
    expect([[cli], [line], [name, cli], [rank, cli], [...list, cli], [cli, grep]].map(passed)).toEqual([true, true, true, true, true, true]);
    const both = call("Bash", `${cli.input} || ${grep.input}`, links);
    expect([[grep], [grep, cli], [both], [call("Grep", '{"pattern":"target"}', links), cli], [call("Bash", "find . -name '*.md' | xargs grep target", links), cli], list, [rank], [name, read("notes/policy.md")], [call("Bash", cli.input, { output: "Use grep" }), grep]].map(passed)).toEqual(Array(9).fill(false));
    expect(() => retrieval.validate({ id: "x", expect: { must_find: ["a"], found_by: ["read"] } }, tools)).toThrow("`found_by` takes grep, find_query");
  });

  test("only a read that completed without an error opens a note", () => {
    const failed = { error: true, output: "File does not exist." };
    const m = scored(rec("Per notes/archive.md, a week.", [read("notes/nowhere.md", failed), read("notes/current.md", failed), read("notes/archive.md")]),
      { must_find: ["notes/current"], may_find: ["notes/archive"], superseded: ["notes/archive"] });
    expect([m.opened_calls, m.superseded_only, m.wasted_notes]).toEqual([null, true, []]);
  });
});
