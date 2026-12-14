// The agents' streams as records, what each call was, the command lines, and the record's
// credentials redacted before anything writes it. Invented streams only: no CLI runs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  actions, type Call, artifact, braces, classify, clean, type Data, evidence, loadJson, loadsSkill, parse, parseLines, succeeded,
  writeJson,
} from "./agents.ts";
import { recordLines, unwrap } from "./atlas-agents.ts";
import * as content from "./scorers/content.ts";
import { openedNotes } from "./scorers/retrieval.ts";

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
  test("the adapter keeps whole outputs and the harness redacts a credential across its cut", () => {
    const output = "x ".repeat(9996) + token() + " after".repeat(5000);
    const lines = [JSON.stringify({ type: "item.completed", item: { id: "call", type: "command_execution", command: "cat log", aggregated_output: output, exit_code: 0 } })];
    expect(recordLines("codex", lines, ["0.01"]).calls[0].output).toBe(output);
    const kept = parseLines("codex", lines, ["0.01"]).calls[0].output;
    expect([...kept].length).toBeLessThanOrEqual(20000);
    expect(kept.includes(token().slice(0, 8))).toBe(false);
  });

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

  test("a Codex MCP call keeps its result, or its error, as its output", () => {
    const mcp = (id: string, status: string, more: Data = {}) =>
      ({ id, type: "mcp_tool_call", server: "qmd", tool: "query", arguments: { query: "policy" }, result: null, error: null, status, ...more });
    const rec = record("codex",
      { type: "item.started", item: mcp("i1", "in_progress") },
      { type: "item.completed", item: mcp("i1", "completed", { result: { content: [{ type: "text", text: `notes/policy.md ${token()}` }], structured_content: null } }) },
      { type: "item.started", item: mcp("i2", "in_progress") },
      { type: "item.completed", item: mcp("i2", "failed", { error: { message: "qmd is not running" } }) },
      { type: "item.started", item: mcp("i3", "in_progress") },
      { type: "item.completed", item: mcp("i3", "completed", { result: { content: [], structured_content: { path: "notes/policy.md" } } }) },
      { type: "item.started", item: mcp("i4", "in_progress") },
      { type: "item.completed", item: mcp("i4", "completed", { result: { content: [{ type: "resource", resource: { uri: "qmd://n/notes/policy.md", text: "notes/policy.md" } }] } }) },
      { type: "turn.completed", usage: {} });
    expect(rec.calls.map((c) => [c.output, c.error, c.input.includes("notes/policy")])).toEqual([["notes/policy.md [redacted]", false, false], ["qmd is not running", true, false],
      ['{"path":"notes/policy.md"}', false, false], ["notes/policy.md", false, false]]);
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

  test("an Antigravity session: the main conversation's answer, every done step's usage, one call per conversation and step", () => {
    const step = (index: number, state: string, type: string, conversation = "conv-main", more: Data = {}) =>
      ({ event: "step_update", step_update: { conversation_id: conversation, step_index: index, state, step_type: type, ...more } });
    const tool = (index: number, state: string, name: string, parameters: Data, conversation = "conv-main", info: Data = {}) =>
      step(index, state, "tool", conversation, { tool_name: name, tool_info: { name, parameters, ...info } });
    const usage = (i: number, o: number) => ({ input_tokens: i, output_tokens: o, thinking_tokens: 1, cache_read_tokens: 10, total_tokens: i + o });
    const events = [
      { event: "init", conversation_id: "conv-main", init: { model: "gemini-4-hydrogen-low", cwd: "/t", tools: ["run_command"], permission_mode: "request-review" } },
      step(0, "DONE", "user_input"), step(1, "DONE", "agent_response", "conv-main", { duration_seconds: 1.5, usage: usage(100, 5) }),
      tool(2, "ACTIVE", "run_command", { CommandLine: `cat ${SKILL_MD}` }),
      tool(2, "DONE", "run_command", { CommandLine: `cat ${SKILL_MD}` }, "conv-main", { output: "Command exited with code 0.\n\nCommand output:\n# tally\r\n" }),
      step(3, "ACTIVE", "agent_response", "conv-main", { text_delta: "Thinking out loud" }),
      tool(4, "ACTIVE", "run_command", { CommandLine: "ls /gone" }),
      tool(4, "ERROR", "run_command", { CommandLine: "ls /gone" }, "conv-main", { error: { type: "TOOL_ERROR", message: "tool call denied by pre-tool hook:" } }),
      tool(5, "DONE", "run_command", { CommandLine: "grep -r quay /notes" }, "conv-main", { output: "Command exited with code 1.\n" }),
      tool(6, "DONE", "run_command", { CommandLine: "make" }, "conv-main", { output: "Command exited with code 2.\n\nCommand output:\nno rule\r\n" }),
      tool(2, "ACTIVE", "read_file", { Path: "/notes/quay.md" }, "conv-sub"),
      tool(2, "DONE", "read_file", { Path: "/notes/quay.md" }, "conv-sub", { output: "8 lines, 239 bytes" }),
      step(3, "DONE", "agent_response", "conv-sub", { text_delta: "the subagent's own words", usage: usage(20, 2) }),
      tool(6, "DONE", "run_command", { CommandLine: "make" }, "conv-main", { output: "Command exited with code 0.\n" }),
      step(7, "ACTIVE", "agent_response", "conv-main", { text_delta: "Both screens " }),
      step(7, "DONE", "agent_response", "conv-main", { text_delta: "run v2.1.4.", duration_seconds: 2.0, usage: usage(200, 9) }),
    ];
    const rec = record("antigravity", ...events);
    expect([rec.model, rec.answer, rec.session_ok]).toEqual(["gemini-4-hydrogen-low", "Both screens run v2.1.4.", false]);
    expect(rec.usage).toEqual({ input_tokens: 320, output_tokens: 16, thinking_tokens: 3, cache_read_tokens: 30, total_tokens: 336 });
    expect(rec.calls.map((c) => [c.tool, c.input, c.error, c.exit_code, c.done, succeeded(c)])).toEqual([
      ["run_command", `cat ${SKILL_MD}`, false, 0, true, true], ["run_command", "ls /gone", true, null, true, false],
      ["run_command", "grep -r quay /notes", false, 1, true, false], ["run_command", "make", true, 2, true, false],
      ["read_file", '{"Path":"/notes/quay.md"}', false, undefined, true, true]]);
    expect([rec.calls[1].output, rec.calls.map((c) => loadsSkill(c, "tally"))]).toEqual(["tool call denied by pre-tool hook:", [true, false, false, false, false]]);
    expect(openedNotes(rec.calls[4], "/notes")).toEqual(["quay.md"]);
    const ended = record("agy", ...events, { event: "result", result: { conversation_id: "conv-main", status: "SUCCESS",
      response: "Both screens run v2.1.4.", num_turns: 1, usage: { input_tokens: 320, output_tokens: 16 } } });
    expect([ended.agent, ended.answer, ended.session_ok, ended.usage]).toEqual(["antigravity", "Both screens run v2.1.4.", true, { input_tokens: 320, output_tokens: 16 }]);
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

  test("clean() redacts keys and values; a pair that names a credential keeps its name and loses its value", () => {
    const value = ["sample", "opaque", "4417"].join("-");
    const cleaned = clean({ type: "tool_call", [`x ${secret}`]: 1, nested: [{ api_key: "sample-value", max_tokens: 5, note: `use ${secret}` }], rawInput: {
      headers: [{ name: "Authorization", value: `Basic ${value}` }, { Name: "Accept", Value: "text/html" }, { VALUE: value, NAME: "Set-Cookie" }],
      env: [{ name: "DB_PASSWORD", value }, { name: "DB_HOST", value: "db.internal" }, { key: "api_key", value }, { name: "SESSION_TOKEN", value: "" }],
      cookies: [{ name: "sid", value }],
    } });
    expect([JSON.stringify(cleaned).includes(value), JSON.stringify(cleaned).includes(secret)]).toEqual([false, false]);
    expect(cleaned.nested).toEqual([{ api_key: "[redacted]", max_tokens: 5, note: "use [redacted]" }]);
    expect(cleaned.rawInput).toEqual({
      headers: [{ name: "Authorization", value: "[redacted]" }, { Name: "Accept", Value: "text/html" }, { VALUE: "[redacted]", NAME: "Set-Cookie" }],
      env: [{ name: "DB_PASSWORD", value: "[redacted]" }, { name: "DB_HOST", value: "db.internal" }, { key: "api_key", value: "[redacted]" }, { name: "SESSION_TOKEN", value: "" }],
      cookies: "[redacted]",
    });
  });

  test("clean() masks a header given as a name and value pair, a JSON web key's private members and a SecureString value", () => {
    const value = ["sample", "opaque", "4417"].join("-");
    const cleaned = clean({ headers: [["Authorization", `Basic ${value}`], ["Accept", "text/html"]],
      key: { crv: "P-256", d: value, kty: "EC", x: "f83OJ3D2" }, oct: { kty: "oct", k: value },
      Parameter: { Name: "/prod/db/pw", Type: "SecureString", Value: value }, plain: { Type: "String", Value: "eu-west-1", d: "2026-12-07" } });
    expect(JSON.stringify(cleaned).includes(value)).toBe(false);
    expect([cleaned.headers[1], cleaned.key.x, cleaned.plain]).toEqual([["Accept", "text/html"], "f83OJ3D2", { Type: "String", Value: "eu-west-1", d: "2026-12-07" }]);
  });

});

describe("what a call was", () => {
  test("shell commands by the program they run", () => {
    const examples: Record<string, string[]> = {
      qmd_query: ["pier-qmd query wool", '"/opt/pier-qmd" vsearch lamp', '"$QMD" query bell'],
      qmd_search: ["$Q search 'blue card'"], qmd_get: ["qmd get resources/pin.md"],
      qmd_check: ["qmd status", "cd /n && /opt/q/qmd collection show pier | grep -i path", "Q=/opt/q/qmd; $Q status; $Q collection list", "qmd status | head -20", "qmd status | /usr/bin/grep Path", "qmd status | command grep Path"],
      grep: ["grep -rl fee .", "qmd status; grep -rl fee .", "qmd status || grep -rn fee .", "qmd status | grep Path\nrg fee .", "git -C \"$d\" status && grep -rl fee .", "rg -F QY-4821", "ag bell", "git grep felt", "find . -name '*.md'"],
      obsidian: ['Obsidian vault="Pier loft" backlinks path=pin.md', "obsidian search blue", "obsidian links", "obsidian tags", "obsidian tag",
        "obsidian read", "obsidian files"],
      read: ["cat areas/a.md", "qmd status; cat a.md", "qmd collection show pier | grep -i Path; cat a.md", "sed -n '2p' x.md", "head a.md", "tail b.md", "less a.md", "bat b.md", "nl a.md", ' /bin/bash -lc "cat a.md" '],
      list: ["ls -al", "qmd status | grep Path; ls resources", "qmd status | grep Path; tree areas", "tree areas", "ls skills/slack-water/SKILL.md", "ls -l /w/.agents/skills/tally/SKILL.md"],
      skill: ["cat /tmp/skills/recall/SKILL.md", "head skills/lookup/reference/notes.md"],
      other: ["pwd", "echo 'cat'", "git -C \"$d\" status | grep qmd"], // a grep on a pipe filters git's lines, it searches no notes
    };
    for (const [kind, commands] of Object.entries(examples)) for (const cmd of commands) expect([cmd, classify(call("Bash", cmd))]).toEqual([cmd, kind]);
  });

  test("every command of a shell call, in order: a search chained after a skill read or before QMD is kept", () => {
    const skill = "/w/.agents/skills/notes/workflows/search.md";
    for (const [cmd, found, one] of [
      [`cat ${skill}; cd /vault && find . -type f -exec grep -nHF 'QY-4821' {} +`, ["skill", "grep"], "skill"],
      [`sed '/^## Recall/,$d' ${skill}\ncd /vault && find . -type f -name '*.md' -exec grep -inHF 'a plaited cord' {} +`, ["skill", "grep"], "skill"],
      ["rg felt .; qmd query 'lex: vial'", ["grep", "qmd_query"], "qmd_query"],
      ["qmd status | grep -r felt .", ["qmd_check", "grep"], "grep"], // a grep with its own folder searches it
      ["qmd status |& grep Path", ["qmd_check"], "qmd_check"],
      ["qmd status | ( head -5 )", ["qmd_check"], "qmd_check"],
      ["cd /w/.agents/skills/notes && grep -n QMD reference/qmd.md", ["skill"], "skill"],
      ["rg -l felt /vault | xargs cat", ["grep", "read"], "grep"],
      ["cat a.md > /tmp/b.md 2>/dev/null; ls", ["read", "list"], "read"],
      ["cat <<'EOF' > note.md\ngrep felt\nEOF", ["other"], "other"],
      ["sed -i 's/a/b/' a.md", ["other"], "other"],
      ["/opt/pier/lookup query 'lex: bell'", ["other"], "other"],
    ] as const) {
      expect([cmd, actions(call("Bash", cmd)), classify(call("Bash", cmd))]).toEqual([cmd, [...found], one]);
    }
    // The run's QMD command is QMD whatever its name.
    expect(actions(call("Bash", "/opt/pier/lookup query 'lex: bell'; /opt/pier/lookup status"), "/opt/pier/lookup")).toEqual(["qmd_query", "qmd_check"]);
  });

  test("native tools, and the shell under each CLI's wrapper", () => {
    for (const [tool, kind] of [["Skill", "skill"], ["Read", "read"], ["Glob", "grep"], ["Grep", "grep"], ["read_file", "read"], ["list_dir", "list"],
      ["grep", "grep"], ["Task", "other"], ["view_file", "read"], ["grep_search", "grep"], ["hashline_grep", "grep"], ["find_by_name", "grep"], ["invoke_subagent", "other"]]) {
      expect([tool, classify(call(tool, "{}"))]).toEqual([tool, kind]);
    }
    expect(classify(call("run_command", "rg -n quay /notes"))).toBe("grep");
    expect(classify(call("grep", '{"pattern":"QMD","path":"/h/.grok/skills/notes/reference/qmd.md"}'))).toBe("skill"); // the skill's own files, not the notes
    expect(classify(call("Grep", '{"pattern":"query","path":"/h/.claude/skills/notes"}'))).toBe("skill");
    expect(classify(call("Grep", '{"pattern":"felt","path":"/notes/resources"}'))).toBe("grep");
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

  test("a read through a shell brace expansion loads each skill it names", () => {
    const read = call("command_execution", "/bin/zsh -lc 'cat /w/.agents/skills/{content,tally}/SKILL.md'");
    expect(["content", "tally", "tal"].map((skill) => loadsSkill(read, skill))).toEqual([true, true, false]);
    expect(loadsSkill(call("Bash", "sed -n 1,40p /p/skills/{rope,ta{lly,ck}}/SKILL.md"), "tally")).toBe(true);
    expect(loadsSkill(call("Bash", "ls /p/skills/{content,tally}/SKILL.md"), "tally")).toBe(false);
    expect(braces("${HOME}/{a,b}/x{y}")).toEqual(["${HOME}/a/x{y}", "${HOME}/b/x{y}"]);
    const quoted = call("Bash", "cat '/p/skills/{content,tally}/SKILL.md'", { exit_code: 1 });
    expect(loadsSkill(quoted, "tally") && succeeded(quoted)).toBe(false);
  });

  test("a read through a shell loop or variable loads the skill it names", () => {
    const loop = call("command_execution", `/bin/zsh -lc 'for f in .agents/skills/{content,tally}/SKILL.md; do cat "$f"; done'`);
    expect(["content", "tally", "rope"].map((skill) => loadsSkill(loop, skill))).toEqual([true, true, false]);
    expect(loadsSkill(call("Bash", `skill_dir=/w/.agents/skills/tally ; cat "$skill_dir/SKILL.md"`), "tally")).toBe(true);
    expect(loadsSkill(call("Bash", "S=/w/skills; cd $S/tally && cat ${S}/rope/SKILL.md SKILL.md"), "tally")).toBe(true);
    expect(loadsSkill(call("Bash", `cat "$skill_dir/SKILL.md"`), "tally")).toBe(false);
    expect(loadsSkill(call("Bash", "for f in /w/skills/tally/SKILL.md; do ls $f; done"), "tally")).toBe(false);
    expect(loadsSkill(call("command_execution", `cat /w/notes.md ${SKILL_MD}; date -u +"%H:[redacted]`), "tally")).toBe(true);
    expect(loadsSkill(call("command_execution", `echo 'cat ${SKILL_MD}`), "tally")).toBe(false);
    expect(loadsSkill(call("command_execution", `/usr/bin/zsh -lc 'cat ${SKILL_MD}; date -u +"%H:[redacted]`), "tally")).toBe(true);
  });

  test("a read through the shell's own $(<file) loads the skill it names", () => {
    expect(loadsSkill(call("command_execution", `/bin/zsh -lc 'print -rl -- *(DN)\nprint -r -- "$(<${SKILL_MD})"'`), "tally")).toBe(true);
    expect(loadsSkill(call("Bash", `d=/w/.agents/skills/tally; s=$(< "$d/SKILL.md"); echo "$s"`), "tally")).toBe(true);
    expect(loadsSkill(call("Bash", `wc -l < ${SKILL_MD}`), "tally")).toBe(false);
  });

  test("a skill read that a later command's failure follows loads the skill when the output shows the skill's name line", () => {
    const fatal = "fatal: your current branch 'master' does not have any commits yet";
    const grade = (shell: Call) => content.score({ answer: "", calls: [shell], cost_usd: null, usage: {} }, { secs: 1 },
      { id: "x", expect: { skill_loaded: "tally" } }, { workspace: null, files: [] }).graders.skill_loaded;
    expect([
      call("command_execution", `pwd; cat ${SKILL_MD}; git log -3`, { output: `/w\n---\nname: tally\n---\n${fatal}`, error: true, exit_code: 128 }),
      call("command_execution", `cat ${SKILL_MD}; git log`, { output: `cat: ${SKILL_MD}: No such file or directory\n${fatal}`, error: true, exit_code: 128 }),
      call("command_execution", `test -f x && cat ${SKILL_MD}; git log`, { output: fatal, error: true, exit_code: 128 }),
      call("command_execution", `if false; then cat ${SKILL_MD}; fi; git log`, { output: fatal, error: true, exit_code: 128 }),
      call("Bash", `cat ${SKILL_MD}; git log`, { output: "Permission to use Bash was denied", error: true }),
      call("command_execution", `cat ${SKILL_MD}; git log`, { output: "---\nname: tally", error: true, done: false }),
    ].map(grade)).toEqual([true, false, false, false, false, false]);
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
