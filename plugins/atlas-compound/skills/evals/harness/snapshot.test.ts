// Pin the eval commands, parsed records and saved streams using the harness's invented trials.
import { describe, expect, test } from "bun:test";
import { canonical, DEFAULT_MODEL, type Data, parseLines } from "./agents.ts";
import { adapters, BIN } from "./atlas-agents.ts";
import { trials } from "./fixtures/selftest-trials.json";
import { streamWriter } from "./run.ts";

describe("command", () => {
  const settings = '{"disableAllHooks":true}';
  for (const agent of ["claude", "codex", "grok", "antigravity", "opus", "agy"]) {
    for (const pluginDir of [null, "/fixture/plugin"]) {
      for (const workspace of [null, "/fixture/vault"]) {
        for (const model of [null, "fixture-model"]) {
          const options = [pluginDir && "pluginDir", workspace && "workspace", model && "model"].filter(Boolean);
          test(`${agent} ${options.join("+") || "defaults"}`, () => {
            const name = canonical(agent);
            const request = { mode: "full", prompt: "Count the pier lamps.", cwd: "/fixture/work", pluginDir, addDir: workspace, model: model || DEFAULT_MODEL[name], settings };
            expect([BIN[name], ...adapters[name].command(request).args]).toMatchSnapshot();
          });
        }
      }
    }
  }
});

function streamSnapshots(name: string, agent: string, lines: string[], times: string[]) {
  describe(name, () => {
    test("parseLines", () => {
      expect(parseLines(agent, lines, times)).toMatchSnapshot();
    });
    test("streamWriter", () => {
      const writer = streamWriter(agent);
      let text = "";
      for (const line of lines) text += writer.push(line + "\n");
      expect(text + writer.end()).toMatchSnapshot();
    });
  });
}

for (const [name, [times, stream]] of Object.entries(trials)) {
  streamSnapshots(name, name.split("-")[0], stream.replace(/\n$/, "").split("\n"), times.split(" "));
}

// The Antigravity streams from agents.test.ts have no arrival times.
const step = (index: number, state: string, type: string, conversation = "conv-main", more: Data = {}) =>
  ({ event: "step_update", step_update: { conversation_id: conversation, step_index: index, state, step_type: type, ...more } });
const tool = (index: number, state: string, name: string, parameters: Data, conversation = "conv-main", info: Data = {}) =>
  step(index, state, "tool", conversation, { tool_name: name, tool_info: { name, parameters, ...info } });
const usage = (i: number, o: number) => ({ input_tokens: i, output_tokens: o, thinking_tokens: 1, cache_read_tokens: 10, total_tokens: i + o });
const read = { CommandLine: "cat /w/.agents/skills/tally/SKILL.md" };
const session = [
  { event: "init", conversation_id: "conv-main", init: { model: "gemini-4-hydrogen-low", cwd: "/t", tools: ["run_command"], permission_mode: "request-review" } },
  step(0, "DONE", "user_input"), step(1, "DONE", "agent_response", "conv-main", { duration_seconds: 1.5, usage: usage(100, 5) }),
  tool(2, "ACTIVE", "run_command", read),
  tool(2, "DONE", "run_command", read, "conv-main", { output: "Command exited with code 0.\n\nCommand output:\n# tally\r\n" }),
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
const result = { event: "result", result: { conversation_id: "conv-main", status: "SUCCESS",
  response: "Both screens run v2.1.4.", num_turns: 1, usage: { input_tokens: 320, output_tokens: 16 } } };
const secret = ["gh", "p_", "a1B2".repeat(9)].join("");
const half = Math.floor(secret.length / 2);
const delta = (text: string) => ({ event: "step_update", step_update: { conversation_id: "c", step_type: "agent_response", text_delta: text } });
const antigravity = {
  "result only": [{ event: "result", result: { status: "SUCCESS", response: "51" } }],
  "step only": [{ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "51" } }],
  "error result": [{ event: "result", result: { status: "ERROR", response: "" } }],
  "unfinished session": session,
  "completed session": [...session, result],
  "split credential": [{ event: "init", conversation_id: "c" }, delta(`key ${secret.slice(0, half)}`), delta(secret.slice(half)),
    { event: "result", result: { status: "SUCCESS" } }],
};
for (const [name, events] of Object.entries(antigravity)) {
  streamSnapshots(`antigravity ${name}`, "antigravity", events.map((e) => JSON.stringify(e)), []);
}
