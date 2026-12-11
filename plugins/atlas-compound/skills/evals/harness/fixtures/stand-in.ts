// A stand-in for the four agent CLIs in the harness tests: no model call. Started as `stand-in.ts <tag>
// <claude|codex|grok|agy> <the CLI's own arguments>` (the tag finds its processes), it checks what the
// harness gave it and prints a stream in that CLI's format. Files in STAND_IN_GATE switch behaviors on.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [, binary, ...args] = process.argv.slice(2);
const agent = binary === "agy" ? "antigravity" : binary;
const gate = process.env.STAND_IN_GATE ?? "/nonexistent";
const on = (name: string) => existsSync(join(gate, name));
const fail = (why: string) => {
  process.stderr.write(`stand-in: ${why}\n`);
  process.exit(3);
};
const check = (ok: unknown, why: string) => {
  if (!ok) fail(why);
};
const after = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);

if (args[0] === "--version") {
  if (agent === "codex") appendFileSync(join(gate, "codex-home"), `${process.env.CODEX_HOME ?? ""}\n`);
  // An edit of your Grok config after the run read it: it must never reach a trial.
  if (agent === "grok" && on("late-grok-config")) appendFileSync(join(process.env.HOME ?? "", ".grok/config.toml"), "\n[late]\nedit = true\n");
  console.log("fixture");
  process.exit(0);
}
appendFileSync(join(gate, "argv.jsonl"), `${JSON.stringify([binary, ...args])}\n`);

const cwd = process.cwd();
const work = dirname(dirname(cwd));
const version = basename(dirname(cwd)).replace(/^home-/, "");
const prompt = agent === "codex" ? (args.at(-1) ?? "") : (after("-p") ?? "");
// The version's copy: Claude Code is handed it; for the others it is found where the harness put it.
const find = (root: string): string | undefined => {
  if (!existsSync(root)) return undefined;
  if (existsSync(join(root, ".claude-plugin/plugin.json")) || existsSync(join(root, "skills"))) return root;
  for (const name of readdirSync(root)) if (statSync(join(root, name)).isDirectory()) {
    const found = find(join(root, name));
    if (found) return found;
  }
  return undefined;
};
// With STAND_IN_GATE/deps the suite names the plugin other-kit, whose skill is rope and whose Grok manifest names it other-kit-grok: one copy in the work area for every version.
const deps = on("deps") ? { plugins: ["other-kit"], skills: ["rope"], grok: ["other-kit-grok"] } : { plugins: [], skills: [], grok: [] };
const dirs = args.filter((_, i) => args[i - 1] === "--plugin-dir");
const fromDeps = (path: string) => realpathSync(path).startsWith(join(work, "dependencies") + "/");
const pluginDir = agent === "claude" ? dirs.find((dir) => !fromDeps(dir)) : find(join(work, "versions", version));
if (agent === "claude") check(dirs.length === (pluginDir ? 1 : 0) + deps.plugins.length && dirs.slice(pluginDir ? 1 : 0).every(fromDeps), "the version, then each dependency's one copy");
if (agent === "codex" || agent === "grok") {
  for (const skill of deps.skills) check(fromDeps(join(dirname(cwd), agent === "codex" ? ".agents/skills" : ".grok/skills", skill)), "the dependency's skills, from the run's one copy");
}
const workspace = agent === "claude" ? after("--add-dir") : process.env.PIER_NOTES;

check(process.env.ATLAS_CONFIG === join(work, "atlas.env"), "the run's own config");
check(!Object.keys(process.env).some((k) => k.startsWith("ATLAS_") && k !== "ATLAS_CONFIG"), "no Atlas key of the user");
check(!["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].some((k) => k in process.env), "git is not pointed at another repository");
check(!Object.keys(process.env).some((k) => k.startsWith("OTEL_") || k === "CLAUDE_CODE_ENABLE_TELEMETRY"), "no telemetry switch reaches any agent");
if (workspace) {
  check(!existsSync(join(workspace, "private")), "the cases folder is hidden");
  check(process.env.PIER_NOTES === workspace, "the variable the suite states");
}
let plugin = "pier-notes";
if (pluginDir) {
  plugin = JSON.parse(readFileSync(join(pluginDir, ".claude-plugin/plugin.json"), "utf8")).name;
  check(pluginDir.includes("eval-work") && !existsSync(join(pluginDir, ".git")) && !existsSync(join(pluginDir, ".local")), "a copy in the work area");
  const holds = (folder: string): boolean => readdirSync(folder, { withFileTypes: true }).some((e) => e.name === "cases.json" || (e.isDirectory() && holds(join(folder, e.name))));
  check(!holds(pluginDir), "the copy never holds the cases file");
}
if (agent === "grok") {
  const grok = process.env.GROK_HOME ?? "";
  check(dirname(grok) === work && basename(grok).startsWith(`grokhome-${version}.`), "a Grok home of this trial's own");
  check(!existsSync(join(grok, "sessions")), "a fresh home: no session of another trial");
  check(JSON.parse(readFileSync(join(grok, "auth.json"), "utf8")).sample === true, "the sign-in copy");
  const trusted = Bun.TOML.parse(readFileSync(join(grok, "trusted_folders.toml"), "utf8")) as Record<string, any>;
  check(trusted.folders[dirname(cwd)]?.trusted === true, "the test folder is trusted");
  const config = Bun.TOML.parse(readFileSync(join(grok, "config.toml"), "utf8")) as Record<string, any>;
  check(["pier-notes", ...deps.plugins, ...deps.grok].every((name) => config.plugins.disabled.includes(name)), "the plugin and each dependency are off, by every name Grok may give them");
  check(!("late" in config), "the config the run checked, not a later read of yours");
  check(!("GROK_EXTERNAL_OTEL" in process.env), "no telemetry switch");
  mkdirSync(join(grok, "sessions", encodeURIComponent(cwd)), { recursive: true });
  if (on("serial")) check(readdirSync(work).filter((n) => /home-.*\./.test(n) && join(work, n) !== grok).length === 0, "the home of an earlier trial is gone");
}
if (agent === "codex") {
  const codex = process.env.CODEX_HOME ?? "";
  check(dirname(codex) === work && basename(codex).startsWith(`codexhome-${version}.`), "a Codex home of this trial's own");
  check(!existsSync(join(codex, "sessions")), "a fresh home: no session of another trial");
  const config = Bun.TOML.parse(readFileSync(join(codex, "config.toml"), "utf8")) as Record<string, any>;
  check(config.shell_environment_policy?.set?.ATLAS_CONFIG === process.env.ATLAS_CONFIG, "the run's config reaches the commands Codex runs");
  mkdirSync(join(codex, "sessions"));
}
if (agent === "antigravity") {
  check(!("CODEX_HOME" in process.env) && !("GROK_HOME" in process.env), "no home of its own");
  const listed = readdirSync(".agents/plugins");
  check(JSON.stringify(listed.sort()) === JSON.stringify([...(pluginDir ? [plugin] : []), ...deps.plugins].sort()), "the version under test and the dependencies, and only them, as workspace plugins");
  const skills = readdirSync(".agents/skills").sort();
  check(JSON.stringify(skills) === JSON.stringify([...(pluginDir ? readdirSync(join(pluginDir, "skills")) : []), ...deps.skills].sort()), "each skill of the version and the dependencies");
  process.stderr.write("Warning: a stderr line agy prints on every run\n");
}
const here = () => readdirSync(".").filter((n) => !(agent === "antigravity" && n === ".agents"));
if (on("alter") && version === "new" && !prompt.startsWith("Load the skill") && !prompt.startsWith("Reply with")) {
  const handed = agent === "antigravity" ? join(".agents/plugins", plugin) : (pluginDir as string);
  writeFileSync(join(handed, "skills/tally/SKILL.md"), "# tally: changed by a trial\n");
}
if (on("hang")) {
  if (on("hold-term") && agent === "codex") process.once("SIGTERM", async () => {
    writeFileSync(join(gate, "term-ready"), "");
    while (!on("term-go")) await Bun.sleep(20);
    process.exit(0);
  });
  writeFileSync("ready", String(process.pid));
  await Bun.sleep(60_000);
}
const token = ["gh", "p_", "a1B2".repeat(9)].join("");
if (on("secret")) {
  // A trial whose output holds a credential, with the stream held open until the test has looked.
  console.log(JSON.stringify({ type: "system", subtype: "note", text: `token ${token}` }));
  process.stderr.write(`stderr token ${token}\n`);
  writeFileSync(join(gate, "secret-ready"), "");
  const until = Date.now() + 60_000;
  while (!on("secret-go") && Date.now() < until) await Bun.sleep(20);
}

type Event = Record<string, unknown>;
let loaded: Event[] | null = [...(pluginDir ? [[plugin, pluginDir]] : []), ...dirs.filter(fromDeps).map((dir) => [basename(dir), dir])]
  .map(([name, path]) => ({ name, path, source: `${name}@inline` }));
const calls: [string, unknown, string][] = []; // (tool, input, output) in Claude Code's terms; shell commands for the others
let answer = "Both screens run v2.1.4. areas/log/2030-03-11.md";
if (pluginDir && !prompt.startsWith("Load the skill")) {
  const marked = (dir: string): boolean =>
    readdirSync(dir, { withFileTypes: true }).some((e) =>
      e.isDirectory() ? marked(join(dir, e.name)) : e.name === "SKILL.md" && readFileSync(join(dir, e.name), "utf8").includes("Eval marker"),
    );
  check(!marked(pluginDir), "the trials get the version as it is");
}
if (prompt.startsWith("Load the skill")) {
  check(here().length === 0, "a fresh working folder");
  const skill = prompt.split('"')[1];
  if (on("alter-smoke") && pluginDir) writeFileSync(join(pluginDir, "skills", skill, "notes.md"), "added by a smoke check\n");
  const path =
    agent === "claude" ? join(pluginDir ?? "", "skills", skill, "SKILL.md") : join(agent === "antigravity" ? cwd : dirname(cwd), ".agents/skills", skill, "SKILL.md");
  answer = pluginDir ? path : "NONE";
  if (pluginDir && !on("unread")) {
    // The marker, from the file the agent loaded. Codex reads with its shell; Grok and Antigravity with their read tool.
    answer = readFileSync(path, "utf8").split("Eval marker: ")[1].split(/\s/)[0];
    if (agent !== "claude")
      calls.push(agent === "codex" ? ["Bash", `cat ${path}`, "# skill"] : ["read_file", agent === "grok" ? { target_file: path } : { Path: path }, "# skill"]);
  }
  if (on("smoke") && version === "pr") answer = "0123456789abcdef";
} else if (prompt.startsWith("Reply with the single word READY")) {
  answer = "READY";
  if (on("unlisted")) loaded = null;
} else if (on("quota") && prompt.includes("weekly skiff")) {
  process.stderr.write("usage limit\n");
  process.exit(1);
} else if (prompt.includes("berth log")) {
  check(JSON.stringify(here()) === JSON.stringify(["berths.md"]), "only this case's own files");
  answer = "I could not find a berth log format.";
  if (pluginDir) {
    calls.push(["Skill", { skill: `${plugin}:berth-log` }, "Loaded"]);
    mkdirSync("log");
    writeFileSync("log/2030-03-14.md", "06:10 Heron left berth 4\n");
    answer = "Logged: Heron left berth 4 at 06:10.";
  }
} else if (prompt.includes("17 times")) {
  check(here().length === 0, "no file of another trial");
  answer = "51";
  if (on("other-copy") && version === "new") loaded = [{ name: plugin, path: `/elsewhere/${plugin}`, source: `${plugin}@side-market` }];
  if (on("empty") && version === "new") process.exit(0); // exit code 0 and not one line of output
}

if (on("secret-name") && !prompt.startsWith("Load the skill") && !prompt.startsWith("Reply with")) writeFileSync(`note-${token}.md`, "x\n");

// With STAND_IN_GATE/split, a trial's answer streams in pieces: "token" puts a credential across two
// pieces, "key" a private key block across four.
let pieces = [answer];
if (on("split") && !prompt.startsWith("Load the skill") && !prompt.startsWith("Reply with")) {
  const kind = "OPENSSH PRIVATE" + " KEY";
  pieces =
    readFileSync(join(gate, "split"), "utf8").trim() === "key"
      ? ["Key: -----BEGIN " + kind + "-----\nb3Blbn", "NzaC1rZXktdjEA\n", "AAAABG5vbmUA\n-----END ", kind + "----- done"]
      : [`Key ${token.slice(0, 20)}`, `${token.slice(20)} done`];
  answer = pieces.join("");
}

const events: Event[] = [];
if (agent === "claude") {
  events.push({ type: "system", subtype: "init", model: "fixture-model", ...(loaded === null ? {} : { plugins: loaded }) });
  calls.forEach(([tool, input, output], i) => {
    events.push({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: tool, input: typeof input === "string" ? { command: input } : input }] } });
    events.push({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content: output, is_error: false }] } });
  });
  events.push({ type: "result", result: answer, usage: {}, total_cost_usd: 0 });
} else if (agent === "codex") {
  calls.forEach(([, input, output], i) =>
    events.push({ type: "item.completed", item: { id: `i${i}`, type: "command_execution", command: input, aggregated_output: output, exit_code: 0 } }),
  );
  events.push({ type: "item.completed", item: { id: "m", type: "agent_message", text: answer } }, { type: "turn.completed", usage: {} });
} else if (agent === "antigravity") {
  events.push({ event: "init", conversation_id: "c", init: { model: "gemini-fixture", cwd, tools: [], permission_mode: "request-review" } });
  calls.forEach(([tool, input, output], i) => {
    const [name, parameters] = typeof input === "string" ? ["run_command", { CommandLine: input }] : [tool, input];
    events.push({
      event: "step_update",
      step_update: { conversation_id: "c", step_index: i, state: "DONE", step_type: "tool", tool_name: name, tool_info: { name, parameters, output: `Command exited with code 0.\n${output}` } },
    });
  });
  const usage = { input_tokens: 103, output_tokens: 24 };
  pieces.forEach((text, i) =>
    events.push({ event: "step_update", step_update: { conversation_id: "c", step_index: calls.length, state: i === pieces.length - 1 ? "DONE" : "ACTIVE", step_type: "agent_response", text_delta: text, ...(i === pieces.length - 1 ? { usage } : {}) } }),
  );
  events.push({ event: "result", result: { conversation_id: "c", status: "SUCCESS", response: answer, usage } });
} else {
  calls.forEach(([tool, input, output], i) => {
    events.push({ type: "tool_call", toolCallId: `c${i}`, toolName: typeof input === "string" ? "run_terminal_command" : tool, rawInput: typeof input === "string" ? { command: input } : input });
    events.push({ type: "tool_call_update", toolCallId: `c${i}`, status: "completed", rawOutput: { stdout: output, exit_code: 0 } });
  });
  for (const text of pieces) events.push({ type: "text", data: text });
  events.push({ type: "end", stopReason: "end_turn" });
}
console.log(events.map((e) => JSON.stringify(e)).join("\n"));
