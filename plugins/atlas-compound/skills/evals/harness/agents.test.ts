// The agents' streams as records, what each call was, the command lines, and the record's
// credentials redacted before anything writes it. Invented streams only: no CLI runs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Call, canonical, artifact, classify, claudeSettings, clean, command, evidence, loadsSkill, parse, parseLines, succeeded, unwrap,
  writeJson,
} from "./agents.ts";
import * as content from "./scorers/content.ts";

let tmp = "";
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-agents-")));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const token = () => ["gh", "p_", "a1B2".repeat(9)].join("");
const lines = (...events: unknown[]) => events.map((e) => (typeof e === "string" ? e : JSON.stringify(e)));
const record = (agent: string, ...events: unknown[]) => parseLines(agent, lines(...events), []);
const call = (tool: string, input: string, more: Partial<Call> = {}): Call =>
  ({ i: 1, t: 0, t_end: 1, tool, input, output: "", error: false, done: true, ...more });
const SKILL_MD = "/w/.agents/skills/tally/SKILL.md";

describe("streams", () => {
  test("each CLI's sign that the session ended", () => {
    for (const [agent, stream, ok] of [
      ["claude", '{"type":"result","result":"51","usage":{}}', true], ["claude", '{"type":"assistant","message":{"content":[]}}', false],
      ["codex", '{"type":"item.completed","item":{"id":"m","type":"agent_message","text":"51"}}\n{"type":"turn.completed","usage":{}}', true],
      ["codex", '{"type":"item.completed","item":{"id":"m","type":"agent_message","text":"51"}}', false],
      ["grok", '{"type":"text","data":"51"}\n{"type":"end","stopReason":"end_turn"}', true], ["grok", '{"type":"text","data":"51"}', false],
      ["grok", '{"type":"text","data":"51"}\n{"type":"end","stopReason":"cancelled"}', false], ["claude", "", false], ["codex", "not json", false],
      ["antigravity", '{"event":"result","result":{"status":"SUCCESS","response":"51"}}', true],
      ["antigravity", '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"51"}}', false],
      ["antigravity", '{"event":"result","result":{"status":"ERROR","response":""}}', false],
    ] as const) {
      writeFileSync(join(tmp, "stream.jsonl"), stream);
      expect([agent, stream, parse(agent, join(tmp, "stream.jsonl"), join(tmp, "none.times")).session_ok]).toEqual([agent, stream, ok]);
    }
  });

  test("Codex's other tools are calls, and its talk is not", () => {
    const changes = [{ path: "/t/log/a.md", kind: "add" }];
    const rec = record("codex",
      { type: "item.started", item: { id: "i1", type: "file_change", changes, status: "in_progress" } },
      { type: "item.completed", item: { id: "i1", type: "file_change", changes, status: "completed" } },
      { type: "item.completed", item: { id: "i2", type: "mcp_tool_call", server: "s", tool: "t", status: "failed" } },
      { type: "item.completed", item: { id: "i3", type: "reasoning", text: "hm" } },
      { type: "item.completed", item: { id: "i4", type: "agent_message", text: "Logged." } }, { type: "turn.completed", usage: {} });
    expect(rec.calls.map((c) => [c.tool, c.error, c.input.includes("log/a.md")])).toEqual([["file_change", false, true], ["mcp_tool_call", true, false]]);
    const graded = content.score(rec, { secs: 1 }, { id: "x", expect: { tools_used: ["file_change"], max_calls: 1 } }, { workspace: null, files: [] });
    expect([graded.graders, graded.calls]).toEqual([{ tools_used: true, max_calls: false }, 2]);
  });

  test("a call with no final result read nothing", () => {
    const codex = record("codex",
      { type: "item.started", item: { id: "i1", type: "command_execution", command: `/bin/zsh -lc 'cat ${SKILL_MD}'`, status: "in_progress" } },
      { type: "item.completed", item: { id: "m", type: "agent_message", text: SKILL_MD } }, { type: "turn.completed", usage: {} });
    expect([codex.calls.map((c) => c.done), succeeded(codex.calls[0])]).toEqual([[false], false]);
    const graded = content.score(codex, { secs: 1 }, { id: "x", expect: { skill_loaded: "tally" } }, { workspace: null, files: [] });
    expect(graded.graders).toEqual({ skill_loaded: false });
    const started = [{ type: "tool_call", toolCallId: "c1", toolName: "read_file", rawInput: { target_file: SKILL_MD } },
      { type: "tool_call_update", toolCallId: "c1", status: "in_progress", rawOutput: "# tally" }, { type: "text", data: SKILL_MD }, { type: "end", stopReason: "end_turn" }];
    const grok = record("grok", ...started);
    expect([grok.calls[0].output, succeeded(grok.calls[0])]).toEqual(["# tally", false]);
    expect(succeeded(record("grok", ...started, { type: "tool_call_update", toolCallId: "c1", status: "completed" }).calls[0])).toBe(true);
  });

  test("a Grok shell read keeps the exit code of its final update", () => {
    for (const [final, expected] of [[{ exit_code: 1 }, [1, false, false]], [{ exit_code: 0 }, [0, false, true]], [{}, [null, true, false]],
      [{ exit_code: 2 }, [2, true, false]]] as const) {
      const events = [{ type: "tool_call", toolCallId: "c1", toolName: "run_terminal_command", rawInput: { command: `cat ${SKILL_MD}` } },
        { type: "tool_call_update", toolCallId: "c1", status: "in_progress", rawOutput: { type: "Bash", output: [35], exit_code: 0 } },
        { type: "tool_call_update", toolCallId: "c1", status: "completed", rawOutput: { type: "Bash", output: [35], ...final } },
        { type: "end", stopReason: "end_turn" }];
      const shell = record("grok", ...events).calls[0];
      expect([shell.exit_code, shell.error, succeeded(shell)]).toEqual([...expected]);
      const late = record("grok", ...events, { type: "tool_call_update", toolCallId: "c1", status: "in_progress",
        rawOutput: { type: "Bash", output: [35], exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: "late" } }] }).calls[0];
      expect([late.exit_code, late.error]).toEqual(expected.slice(0, 2));
      const graded = content.score({ answer: "", calls: [shell], cost_usd: null, usage: {} }, { secs: 1 }, { id: "x", expect: { skill_loaded: "tally" } }, { workspace: null, files: [] });
      expect(graded.graders).toEqual({ skill_loaded: expected[2] });
    }
  });

  test("the record and the file listing together are the evidence", () => {
    const base = join(tmp, "proof");
    expect(evidence(base)).toBeNull();
    writeJson(artifact(base, ".record.json"), { answer: "51", calls: [], session_ok: true });
    expect(evidence(base)).toBeNull();
    writeJson(artifact(base, ".files.json"), []);
    expect(evidence(base)).toEqual([{ answer: "51", calls: [], session_ok: true }, []] as never);
    writeJson(artifact(base, ".record.json"), { answer: "", calls: [], session_ok: false });
    expect(evidence(base)).toBeNull();
    writeFileSync(artifact(base, ".record.json"), "{half");
    expect(evidence(base)).toBeNull();
  });
});

describe("credentials in a record", () => {
  const secret = token();
  const half = Math.floor(secret.length / 2);

  test("Grok output sent as a byte list is redacted once decoded", () => {
    const rec = record("grok", { type: "tool_call", toolCallId: "1", toolName: "bash", rawInput: { command: "env" } },
      { type: "tool_call_update", toolCallId: "1", status: "completed", rawOutput: { stdout: [...Buffer.from(`GITHUB_TOKEN=${secret}\n`)], exit_code: 0 } },
      { type: "end", stopReason: "end_turn" });
    expect([rec.calls[0].output.includes(secret), rec.calls[0].output.includes("[redacted]")]).toEqual([false, true]);
  });

  test("an answer sent in pieces is redacted once joined: Grok and Antigravity", () => {
    const grok = record("grok", { type: "text", data: `key ${secret.slice(0, half)}` }, { type: "text", data: secret.slice(half) },
      { type: "end", stopReason: "end_turn" });
    const step = (text: string) => ({ event: "step_update", step_update: { conversation_id: "c", step_type: "agent_response", text_delta: text } });
    const antigravity = record("antigravity", { event: "init", conversation_id: "c" }, step(`key ${secret.slice(0, half)}`), step(secret.slice(half)),
      { event: "result", result: { status: "SUCCESS" } });
    for (const answer of [grok.answer, antigravity.answer]) expect([answer.includes(secret), answer]).toEqual([false, "key [redacted]"]);
  });

  test("a private key block sent over several pieces is redacted whole", () => {
    const body = "MIIEow" + "Q".repeat(60);
    const pieces = ["-----BEGIN RSA PRIVATE " + "KEY-----\n", `${body}\n`, "-----END RSA PRIVATE " + "KEY-----\n"];
    const rec = record("grok", ...pieces.map((data) => ({ type: "text", data })), { type: "end", stopReason: "end_turn" });
    expect([rec.answer.includes(body), rec.answer.includes("[redacted]")]).toEqual([false, true]);
  });

  test("clean() redacts keys as well as values, and masks a value under a credential's name", () => {
    const cleaned = clean({ [`x ${secret}`]: 1, nested: [{ api_key: "sample-value", max_tokens: 5, note: `use ${secret}` }] });
    expect(JSON.stringify(cleaned).includes(secret)).toBe(false);
    expect(cleaned.nested).toEqual([{ api_key: "[redacted]", max_tokens: 5, note: "use [redacted]" }]);
  });
});

describe("what a call was", () => {
  test("shell commands by the program they run", () => {
    const examples: Record<string, string[]> = {
      qmd_query: ["pier-qmd query wool", '"/opt/pier-qmd" vsearch lamp', '"$QMD" query bell'],
      qmd_search: ["$Q search 'blue card'"], qmd_get: ["qmd get resources/pin.md"],
      grep: ["grep -rl fee .", "rg -F QY-4821", "ag bell", "git grep felt", "find . -name '*.md'"],
      obsidian: ['Obsidian vault="Pier loft" backlinks path=pin.md', "obsidian search blue", "obsidian links", "obsidian tags", "obsidian tag",
        "obsidian read", "obsidian files"],
      read: ["cat areas/a.md", "sed -n '2p' x.md", "head a.md", "tail b.md", "less a.md", "bat b.md", "nl a.md", ' /bin/bash -lc "cat a.md" '],
      list: ["ls -al", "tree areas", "ls skills/slack-water/SKILL.md", "ls -l /w/.agents/skills/tally/SKILL.md"],
      skill: ["cat /tmp/skills/recall/SKILL.md", "head skills/lookup/reference/notes.md"],
      other: ["pwd", "echo 'cat'"],
    };
    for (const [kind, commands] of Object.entries(examples)) for (const cmd of commands) expect([cmd, classify(call("Bash", cmd))]).toEqual([cmd, kind]);
  });

  test("native tools, and the shell under each CLI's wrapper", () => {
    for (const [tool, kind] of [["Skill", "skill"], ["Read", "read"], ["Glob", "grep"], ["Grep", "grep"], ["read_file", "read"], ["list_dir", "list"],
      ["grep", "grep"], ["Task", "other"], ["view_file", "read"], ["grep_search", "grep"], ["find_by_name", "grep"], ["invoke_subagent", "other"]]) {
      expect([tool, classify(call(tool, "{}"))]).toEqual([tool, kind]);
    }
    expect(classify(call("run_command", "rg -n quay /notes"))).toBe("grep");
    expect(unwrap('/bin/bash -lc "cat a.md"')).toBe("cat a.md");
    for (const shell of ["/bin/zsh", "/bin/bash", "sh"]) {
      expect(unwrap(`${shell} -c 'cat a.md'`)).toBe("cat a.md");
      expect(classify(call("command_execution", `${shell} -c 'rg -n quay /notes'`))).toBe("grep");
      expect(loadsSkill(call("command_execution", `${shell} -c 'cat /w/.agents/skills/tally/SKILL.md'`), "tally")).toBe(true);
    }
  });

  test("a skill load is the skill tool or a read of the skill's file, never a listing or a search", () => {
    for (const [tool, text, loaded] of [
      ["Skill", '{"skill":"pier-notes:tally"}', true], ["Skill", '{"skill":"tally"}', true], ["Skill", '{"skill":"pier-notes:tally-old"}', false],
      ["Skill", '{"skill":"other:rope"}', false], ["Skill", "not json", false], ["Bash", `cat ${SKILL_MD}`, true],
      ["Read", '{"file_path":"/p/skills/tally/SKILL.md"}', true], ["Bash", "cat /w/.agents/skills/big-tally/SKILL.md", false], ["Bash", "ls tally", false],
      ["Bash", `ls -l ${SKILL_MD}`, false], ["Bash", "test -f tally/SKILL.md && echo yes", false],
      ["command_execution", "/bin/zsh -lc 'cd /w && sed -n 1,80p .agents/skills/tally/SKILL.md'", true],
      ["read_file", '{"target_file":"/w/.grok/skills/tally/SKILL.md"}', true], ["read_file", `{"Path":"${SKILL_MD}"}`, true],
      ["view_file", `{"Path":"${SKILL_MD}"}`, true], ["run_command", `cat ${SKILL_MD}`, true],
      ["grep_search", `{"SearchPath":"${SKILL_MD}"}`, false], ["Grep", '{"pattern":"x","path":"/p/skills/tally/SKILL.md"}', false],
    ] as const) {
      expect([tool, text, loadsSkill(call(tool, text), "tally")]).toEqual([tool, text, loaded]);
    }
  });

  test("listing a skill's file is a call: max_calls counts it and tools_used skill does not see it", () => {
    const listed = call("Bash", "ls skills/slack-water/SKILL.md", { output: "skills/slack-water/SKILL.md", exit_code: 0 });
    const graded = content.score({ answer: "", calls: [listed], usage: {}, cost_usd: null }, { secs: 1 },
      { id: "x", expect: { max_calls: 0, tools_used: ["skill"] } }, { workspace: null, files: [] });
    expect([graded.calls, graded.counts, graded.failed]).toEqual([1, { list: 1 }, ["max_calls", "tools_used"]]);
    const failedRead = call("Bash", "cat skills/slack-water/SKILL.md", { exit_code: 1 });
    expect([classify(failedRead), loadsSkill(failedRead, "slack-water") && succeeded(failedRead)]).toEqual(["skill", false]);
  });
});

describe("command lines", () => {
  test("each agent's command", () => {
    const off = claudeSettings(["pier-notes@harbor-market"]);
    let argv = command("claude", "q", "/t", "/v/plugin", "/w", null, off);
    expect([argv[argv.indexOf("--plugin-dir") + 1], argv[argv.indexOf("--add-dir") + 1], argv[argv.indexOf("--model") + 1]]).toEqual(["/v/plugin", "/w", "opus"]);
    expect(JSON.parse(argv[argv.indexOf("--settings") + 1]).enabledPlugins).toEqual({ "pier-notes@harbor-market": false });
    argv = command("opus", "q", "/t", null, null, "sonnet", "{}");
    expect([argv.includes("--plugin-dir"), argv.includes("--add-dir"), argv[argv.indexOf("--model") + 1], argv.includes("--no-session-persistence")])
      .toEqual([false, false, "sonnet", true]);
    expect(command("codex", "q", "/t", "/v", "/w", "m1").slice(-3)).toEqual(["-m", "m1", "q"]);
    argv = command("grok", "q", "/t", "/v", "/w");
    expect([argv.slice(-2), argv.includes("--no-memory"), argv.includes("-m")]).toEqual([["--cwd", "/t"], true, false]);
    expect(command("agy", "q", "/t", "/v", "/w", "gemini-4-hydrogen-low")).toEqual(["agy", "-p", "q", "--output-format", "stream-json", "--model", "gemini-4-hydrogen-low"]);
    expect(command("antigravity", "q", "/t").includes("--model")).toBe(false);
    expect(() => command("other", "q", "/t")).toThrow();
    expect([canonical("opus"), canonical("codex")]).toEqual(["claude", "codex"]);
  });
});
