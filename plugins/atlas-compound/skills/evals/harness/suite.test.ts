// The cases file, the prompts a suite gives the agents, and the two scorers' graders. No agent runs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Call, type Data, writeJson } from "./agents.ts";
import * as content from "./scorers/content.ts";
import { get, rank } from "./scorers/index.ts";
import { pyRegExp } from "./scorers/pyre.ts";
import * as retrieval from "./scorers/retrieval.ts";
import { assemble, findCases, loadSuite, ready } from "./suite.ts";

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

const suiteOf = (data: unknown) => {
  writeJson(join(tmp, "suite.json"), data);
  return () => loadSuite(join(tmp, "suite.json"));
};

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
    expect(["berths.md" in berth.cases[0].files, berth.cases[2].files, berth.cases[1].regression]).toEqual([true, {}, true]);
  });

  test("a suite gets what its file states and nothing more", () => {
    const raw = JSON.parse(readFileSync(join(FIX, "retrieval-cases.json"), "utf8"));
    const old = suiteOf({ suite: "legacy", scorer: "retrieval", cases: raw.cases.map((c: Data) => ({ id: c.id, kind: c.kind, question: c.prompt, ...c.expect })) })();
    expect([old.scorer, old.suite, old.cases[0].split, old.env, old.config]).toEqual(["retrieval", "legacy", "dev", {}, {}]);
    expect(assemble(old, old.cases[0])).toBe("Which build runs on the Quay tally board?");
    expect(retrieval.expectation(old.cases[0])).toEqual(retrieval.expectation(loadSuite(join(FIX, "retrieval-cases.json")).cases[0]));
  });

  test("a file the harness cannot run is refused when it loads", () => {
    const S = "retrieval";
    for (const [data, text] of [
      [{ scorer: S, cases: {} }, "`cases` list"], [{ scorer: "vibes", cases: [] }, "Unknown scorer"],
      [{ cases: [{ id: "a", prompt: "How many rows?" }] }, "name the suite's `scorer`; this harness has retrieval, content"],
      [{ scorer: S, cases: [{ id: "a/b", prompt: "q" }] }, "unique case IDs"], [{ scorer: S, cases: [{ id: "a", prompt: "q" }, { id: "a", prompt: "q" }] }, "unique case IDs"],
      [{ scorer: S, cases: [{ id: "a" }] }, "no prompt"], [{ scorer: S, cases: [{ id: "a", prompt: "q", files: { "../x": "" } }] }, "working folder"],
      [{ scorer: S, cases: [{ id: "a", prompt: "q", files: { ".agents/x": "" } }] }, "working folder"],
      [{ scorer: S, env: { ATLAS_BRAIN_PATH: "/x" }, cases: [] }, "`env` maps"], [{ scorer: S, env: { GIT_DIR: "/x" }, cases: [] }, "`env` maps"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: [] } }] }, "nothing to check"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q" }] }, "name at least one grader"],
      [{ scorer: "content", cases: [{ id: "a", prompt: "q", private: "no", expect: { answer_matches: ["x"] } }] }, "`private` is true or false"],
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
  });

  test("a cases file in UTF-16 or UTF-32, with a BOM or without, loads as Python read it, and its hash is of its bytes", () => {
    const text = JSON.stringify({ scorer: "content", cases: [{ id: "é-1", prompt: "Say héllo 🌊.", expect: { answer_matches: "hello" } }] });
    const units = (t: string, size: 2 | 4, little: boolean) => {
      const codes = size === 2 ? Array.from({ length: t.length }, (_, k) => t.charCodeAt(k)) : Array.from(t, (c) => c.codePointAt(0) ?? 0);
      const bytes = Buffer.alloc(codes.length * size);
      codes.forEach((code, k) => (size === 2 ? (little ? bytes.writeUInt16LE(code, 2 * k) : bytes.writeUInt16BE(code, 2 * k))
        : little ? bytes.writeUInt32LE(code, 4 * k) : bytes.writeUInt32BE(code, 4 * k)));
      return bytes;
    };
    for (const size of [2, 4] as const) {
      for (const little of [true, false]) {
        for (const bom of ["", "\ufeff"]) {
          const bytes = units(bom + text, size, little);
          writeFileSync(join(tmp, "encoded.json"), bytes);
          const spec = loadSuite(join(tmp, "encoded.json"));
          expect([size, little, bom, spec.cases[0].id, spec.cases[0].prompt, spec.sha256])
            .toEqual([size, little, bom, "é-1", "Say héllo 🌊.", createHash("sha256").update(bytes).digest("hex")]);
        }
      }
    }
  });

  test("grader patterns load with the meaning Python's re gave them, and one it refused is refused", () => {
    for (const text of ["a\\-b", "\\\"x\\\"", "a\\ b", "{\"k\"", "x}", "]", "\\w{,2}", "(?m)(?s)^x", "(?s-m:x)", "(?P<a>x)"]) {
      expect(suiteOf({ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: [text] } }] })).not.toThrow();
    }
    for (const [text, why] of [["\\p{L}", "bad escape \\p"], ["[\\w-z]", "bad character range"], ["[z-a]", "bad character range"], ["\\e", "bad escape"],
      ["a(?m)b", "global flags not at the start"], ["x|(?s)y", "global flags not at the start"], ["(?i-i:x)", "flag turned on and off"], ["(?-:x)", "missing flag"],
      ["(?P<a$>x)", "bad character in group name"], ["(?P<a>x)|(?P<a>y)", "redefinition of group name"]]) {
      expect(suiteOf({ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: [text] } }] })).toThrow(why);
    }
    expect(suiteOf({ scorer: "retrieval", cases: [{ id: "a", prompt: "q", expect: { must_find: ["a.md"], stale_facts: ["\\q"] } }] })).toThrow("stale_facts");
  });

  test("a grader pattern with a reference to a named group, (?P=name), is refused when it loads", () => {
    for (const text of ["^(?P<n>a)?b(?P=n)$", "(?<=(?P<x>a)(?P=x))b", "(?P<a>x)(?P=a)", "(?P=a)(?P<a>x)"]) {
      expect(suiteOf({ scorer: "content", cases: [{ id: "a", prompt: "q", expect: { answer_matches: [text] } }] })).toThrow("(?P=name)");
    }
  });

  test("a suite its scorer cannot score without a workspace is stopped before any trial", () => {
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    expect(() => ready(spec, null)).toThrow("pass --workspace");
    expect(() => ready(spec, WORKSPACE)).not.toThrow();
    expect(() => ready(loadSuite(join(FIX, "content-cases.json")), null)).not.toThrow();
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
    ] as const) {
      expect([name, verdict({ [name]: value }, good).passed]).toEqual([name, true]);
      const result = verdict({ [name]: value }, bad);
      expect([result.passed, result.failed, result.graders]).toEqual([false, [name], { [name]: false }]);
    }
    const left = ["berths.md", "log/2030-03-14.md"];
    expect(verdict({ files_exist: ["log/*.md", "berths.md"] }, rec(""), left).passed).toBe(true);
    expect(verdict({ files_exist: ["log/*.md"] }, rec(""), ["berths.md"]).failed).toEqual(["files_exist"]);
    expect(verdict({ files_absent: ["log/*", "tmp.txt"] }, rec(""), ["berths.md"]).passed).toBe(true);
    expect(verdict({ files_absent: ["log/*"] }, rec(""), left).failed).toEqual(["files_absent"]);
    const full = verdict({ answer_matches: ["logged"], skill_loaded: "berth-log", files_exist: "log/*.md", max_calls: 2 }, rec("Logged.", [skill, write, grep]), left);
    expect([full.passed, full.failed, full.calls, full.secs, full.counts, full.cost_usd]).toEqual([true, [], 2, 3.5, { skill: 1, other: 1, grep: 1 }, 0.01]);
    const two = verdict({ answer_matches: ["logged"], files_exist: "log/*.md", max_calls: 1 }, rec("Logged.", [write, grep]));
    expect([two.passed, two.failed, content.flags(two)]).toEqual([false, ["files_exist", "max_calls"], ["files_exist", "max_calls"]]);
    expect(rank(content, full)).toEqual([1]);
  });

  test("a pattern finds what Python's re.search found, case ignored: Unicode words, digits, spaces, word edges and inline flags", () => {
    // [pattern, text, the span Python 3.13 found or null], from re.search(pattern, text, re.I).
    for (const [pattern, text, span] of [
      ["^\\w+$", "café", [0, 4]], ["^\\w+$", "a-b", null], ["^note\\.md \\d+$", "note.md ９", [0, 9]], ["\\D", "x٣", [0, 1]],
      ["\\s", "a\u0085b", [1, 2]], ["\\s", "a\u001cb", [1, 2]], ["\\s", "a\ufeffb", null], ["\\S+", " \u00a0x\u3000", [2, 3]],
      ["\\bcafé\\b", "un café noir", [3, 7]], ["\\bcaf\\b", "café", null], ["\\Bfé", "café", [2, 4]], ["\\B", "", null], ["\\B", " ", [0, 0]],
      ["[\\w.]+", " é.x ", [1, 4]], ["[^\\W\\d]+", "123abc", [3, 6]], ["[^\\S\\n]+", "a \t\nb", [1, 3]], ["[\\W\\d]+", "ab 12 c", [2, 6]],
      ["[\\b]", "a\bb", [1, 2]], ["[]a]+", "x]a]", [1, 4]], ["[^]a]+", "]a]bc", [3, 5]], ["[a-c-e]+", "x-eab", [1, 5]],
      ["a{,2}b", "aab", [0, 3]], ["a{}", "a{}", [0, 3]], ["a{,}", "aaa", [0, 3]], ["a.c", "a\rc", [0, 3]], ["a.c", "a\nc", null],
      ["yes$", "yes\n", [0, 3]], ["yes$", "yes\n\n", null], ["\\Ayes\\Z", "yes\n", null], ["^YES$", "yes", [0, 3]],
      ["\\101", "a", [0, 1]], ["\\018", "\u00018", [0, 2]], ["(a)\\1", "aa", [0, 2]], ["(a)\\1+", "aaaa", [0, 4]], ["(\\w)\\1{2}", "aab", null],
      ["\\U0001F30A+", "🌊🌊", [0, 2]], ["\\#\\&\\~\\%", "#&~%", [0, 4]],
      ["(?s:begin.*end)", "begin\nend", [0, 9]], ["(?m:^Done$)", "header\nDone\nfooter", [7, 11]], ["(?m)^Done$", "header\nDone\nfooter", [7, 11]],
      ["(?ms)^a.b$", "x\na\nb\ny", [2, 5]], ["(?s)(?-s:.)", "\n", null], ["(?s:a.b)|a.c", "a\nc", null], ["(?m:^a$)$", "a\nb", null],
      ["(?s:[)].)", ")\n", [0, 2]], ["(?s:(x.)+(?-s:.))", "x\nx\nz", [0, 5]], ["(?m:(?-m:a$))", "a\nb", null], ["(?m:^b)", "a\rb", null],
      ["(?m:a$)", "a b", null], ["(?m:^$)", "a\n", [2, 2]], ["(?m:^\\w+$)", "a b\ncafé", [4, 8]], ["(?-i:(?i:a)B)", "AB", [0, 2]],
      ["(?-i:(?i:a)B)", "Ab", null], ["(?P<item>blue) red", "blue red", [0, 8]], ["(?P<item>blue) red", "blue blue", null],
    ] as const) {
      const found = pyRegExp(pattern).exec(text);
      const at = (n: number) => Array.from(text.slice(0, n)).length;
      expect([pattern, text, found && [at(found.index), at(found.index + found[0].length)]]).toEqual([pattern, text, span as never]);
    }
    expect(verdict({ answer_matches: "^\\w+$" }, rec("café")).passed).toBe(true);
    expect(verdict({ answer_excludes: "(?s:begin.*end)" }, rec("begin\nend")).failed).toEqual(["answer_excludes"]);
    expect(verdict({ answer_matches: "(?m:^Done$)" }, rec("header\nDone\nfooter")).passed).toBe(true);
    const latest = retrieval.score(rec("note.md ９"), { secs: 1 }, { id: "x", expect: { must_find: ["note.md"], current_fact: "^note\\.md \\d+$" } }, { workspace: WORKSPACE });
    expect(latest.latest).toBe(1);
  });

  test("files_exist and files_absent match names as Python's fnmatch did, one character to each ?", () => {
    // [glob, name, whether fnmatch.fnmatchcase(name, glob) is true]
    for (const [glob, name, found] of [
      ["?.md", "🌊.md", true], ["my-*.md", "my-note.md", true], ["[a-c]?.md", "b🌊.md", true], ["[!a]*", "z", true], ["*.md", "a/b.md", true],
      ["[z-a].md", "a.md", false], ["[]].md", "].md", true], ["[!]]", "x", true], ["[a-]", "-", true], ["[🌊-🌍]", "🌋", true],
      ["x[--/]y", "x.y", true], ["[^a]", "^", true], ["[^a]", "b", false], ["[", "[", true], ["(x)+", "(x)+", true], ["[c-a-z]", "-", true], ["[c-a-z]", "b", false],
    ] as const) {
      expect([glob, name, verdict({ files_exist: glob }, rec(""), [name]).passed]).toEqual([glob, name, found]);
    }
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
    expect([retrieval.matches("areas/log/", "areas/log/a"), retrieval.matches("areas/log/", "areas/log/")]).toEqual([true, false]);
    expect(retrieval.openedNotes(call("Bash", "cat '/fixture/vault/a b.md' /tmp/no.md"), WORKSPACE)).toEqual(["a b.md"]);
    expect(retrieval.rank({ found: 1, latest: null, secs_to_relevant: null }).slice(0, 2)).toEqual([1, 0]);
    expect(() => retrieval.score(rec(""), { secs: 1 }, { id: "x", expect: { must_find: ["a"] } }, { workspace: null })).toThrow("--workspace");
    expect(() => retrieval.score(rec(""), { secs: 1 }, { id: "x", expect: {} }, { workspace: WORKSPACE })).toThrow("Empty must_find");
  });
});
