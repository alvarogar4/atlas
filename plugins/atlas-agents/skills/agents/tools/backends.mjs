// One adapter per agent: how to run its CLI headless, read-only or with full access, and how to read what it prints.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const option = (flag, value) => value ? [flag, value] : [];

export function checkOptions(agent, r) {
  if (r.mode === "bare" && agent !== "codex" && agent !== "claude") throw new Error(`${agent} does not support bare mode`);
  if (r.mode !== "full" && (r.pluginDir != null || r.addDir != null)) throw new Error("pluginDir and addDir require full mode");
  if (r.mode !== "full" && r.mode !== "bare" && r.settings != null) throw new Error("settings require full or bare mode");
}

const run = (bin, args) => spawnSync(bin, args, { encoding: "utf8", timeout: 30000 });
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };
const firstKey = (o) => (o && Object.keys(o)[0]) || null;
const lines = (r) => (r.error ? null : `${r.stdout}${r.stderr}`.trim());
const folder = (env, name) => (process.env[env] || path.join(os.homedir(), name)).replace(/(.)\/+$/, "$1");
const grokHome = () => folder("GROK_HOME", ".grok");
const claudeHome = () => folder("CLAUDE_CONFIG_DIR", ".claude");
const real = (p) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
const pattern = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A plugin folder with MCP servers of its own. A trial keeps the user's MCP servers out with --strict-mcp-config,
// which would drop these too, so a trial of such a plugin keeps them all.
const bringsMcp = (dir) => fs.existsSync(path.join(dir, ".mcp.json"))
  || json(fs.existsSync(path.join(dir, ".claude-plugin/plugin.json")) ? fs.readFileSync(path.join(dir, ".claude-plugin/plugin.json"), "utf8") : "")?.mcpServers != null;
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

// A top-level key of Codex's config.toml (before the first [section]), so a result can name the model that ran.
function codexConfig(key) {
  try {
    const top = fs.readFileSync(path.join(codexHome(), "config.toml"), "utf8").split(/^\[/m)[0];
    return top.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"))?.[1] ?? null;
  } catch { return null; }
}

// The MCP servers your Codex config turns on (plugins and apps are switched off as a whole).
function codexServers(cwd) {
  const r = spawnSync("codex", ["--disable", "plugins", "--disable", "apps", "mcp", "list", "--json"], { cwd, encoding: "utf8", timeout: 30000 });
  let names;
  try { names = JSON.parse(r.stdout).filter((s) => s.enabled).map((s) => s.name); } catch { throw new Error("could not list Codex's MCP servers to turn them off"); }
  const odd = names.find((n) => !/^[\w-]+$/.test(n)); // -c takes bare keys only
  if (odd) throw new Error(`cannot turn off Codex MCP server ${JSON.stringify(odd)} for a read-only run`);
  return names;
}

// state: the folders (ending in /), files and patterns a read-only run may write on macOS: transcripts, logs and
// login, never settings, hooks or code. shut: patterns inside them it may not write.
// r: { prompt, promptFile, outFile, schema, schemaFile, write, webSearch, model, effort, resume, native, target, repo }
export const AGENTS = {
  codex: {
    command(r) {
      checkOptions("codex", r);
      if (r.mode === "bare") return { args: ["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "--skip-git-repo-check", "-o", r.outFile, r.prompt] };
      if (r.mode === "full") return { args: ["exec", "--json", "-s", "danger-full-access", "--skip-git-repo-check", ...option("-m", r.model), r.prompt] };
      const common = ["--json", "--skip-git-repo-check", "-o", r.outFile];
      if (r.model) common.push("-m", r.model, ...(r.native ? ["-c", `review_model="${r.model}"`] : []));
      if (r.effort) common.push("-c", `model_reasoning_effort="${r.effort}"`);
      // Read-only uses the --sandbox flag, which outranks a permission profile set in config, and also turns off
      // exec-policy rules, hooks, plugins, apps and MCP servers. These go before review or resume, which refuse them.
      const access = r.write
        ? ["--dangerously-bypass-approvals-and-sandbox"]
        : ["--sandbox", "read-only", "--ignore-rules", "--disable", "hooks", "--disable", "plugins", "--disable", "apps", "-c", 'approval_policy="never"',
          ...codexServers(r.cwd).flatMap((n) => ["-c", `mcp_servers.${n}.enabled=false`])];
      if (r.native) {
        const target = r.target.mode === "branch" ? ["--base", r.target.base] : ["--uncommitted"];
        return { args: ["exec", ...access, "review", ...target, ...common] };
      }
      const schema = r.schemaFile ? ["--output-schema", r.schemaFile] : [];
      return { args: ["exec", ...access, ...(r.resume ? ["resume", r.resume] : []), ...common, ...schema, "-"], stdin: r.prompt };
    },
    parse(out, r) {
      if (r.mode === "bare") {
        try { return { text: fs.readFileSync(r.outFile, "utf8") }; } catch { return { text: "" }; }
      }
      let sessionId = null, text = "", error = null, lastError = null, completed = false;
      for (const line of out.split("\n")) {
        const e = json(line);
        if (e?.type === "thread.started") sessionId = e.thread_id;
        else if (e?.type === "item.completed" && e.item?.type === "agent_message") text = e.item.text;
        else if (e?.type === "turn.completed") completed = true;
        else if (e?.type === "turn.failed") error = e.error?.message || "turn failed";
        else if (e?.type === "error") lastError = e.message;
      }
      try { text = fs.readFileSync(r.outFile, "utf8").trim() || text; } catch {}
      if (!error && !completed) error = "the turn did not complete";
      const configModel = (r.native && codexConfig("review_model")) || codexConfig("model");
      return { text, sessionId, configModel, configEffort: codexConfig("model_reasoning_effort"), error, detail: lastError };
    },
    resume: (id) => `codex resume ${id}`,
    login: () => lines(run("codex", ["login", "status"])),
    usage: () => null,
    models() {
      try {
        const cache = JSON.parse(fs.readFileSync(path.join(codexHome(), "models_cache.json"), "utf8"));
        return cache.models.filter((m) => m.visibility !== "hide")
          .map((m) => `${m.slug}  efforts: ${(m.supported_reasoning_levels ?? []).map((l) => l.effort ?? l).join(", ")}`).join("\n");
      } catch { return null; }
    },
  },

  claude: {
    state: () => [`${claudeHome()}/projects/`, path.join(os.homedir(), ".local/state/claude/")],
    shut: () => [new RegExp(`^${pattern(real(claudeHome()))}/projects/[^/]+/memory(/|$)`)], // memory every later session loads
    command(r) {
      checkOptions("claude", r);
      if (r.mode === "bare") return { args: ["-p", r.prompt, ...option("--model", r.model), "--safe-mode", "--output-format", "json", "--tools", "",
        "--strict-mcp-config", "--settings", r.settings ?? "{}", "--no-session-persistence"] };
      if (r.mode === "full") return { args: ["-p", r.prompt, ...option("--model", r.model), ...[r.pluginDir ?? []].flat().flatMap((dir) => option("--plugin-dir", dir)),
        ...([r.pluginDir ?? []].flat().some(bringsMcp) ? [] : ["--strict-mcp-config"]), "--settings", r.settings ?? "{}", ...option("--add-dir", r.addDir), "--output-format", "stream-json", "--verbose",
        "--permission-mode", "bypassPermissions", "--no-session-persistence"] };
      const a = ["-p", "--output-format", "json"];
      if (r.model) a.push("--model", r.model);
      if (r.effort) a.push("--effort", r.effort);
      if (r.schema) a.push("--json-schema", r.schema);
      if (r.resume) a.push("--resume", r.resume);
      // Read-only: read tools only, no MCP servers, and no hooks (print mode runs the project's hooks otherwise).
      // A task keeps WebSearch, read-only included, unless --no-web-search; print mode denies a tool that needs approval,
      // so it also gets an allow rule. WebFetch stays out, as in Grok's read-only set. A review runs without web search.
      a.push(...(r.write ? ["--dangerously-skip-permissions"] : ["--tools", `Read,Grep,Glob${r.webSearch ? ",WebSearch" : ""}`, "--strict-mcp-config", "--settings", '{"disableAllHooks":true}']));
      a.push(r.webSearch ? "--allowedTools" : "--disallowedTools", "WebSearch");
      return { args: a, stdin: r.prompt };
    },
    parse(out) {
      const j = json(out) ?? {};
      const failed = j.is_error || (j.subtype && j.subtype !== "success");
      const text = j.structured_output ? JSON.stringify(j.structured_output) : (j.result ?? "");
      return { text, sessionId: j.session_id, model: firstKey(j.modelUsage), error: failed ? (j.result || j.subtype) : null };
    },
    resume: (id) => `claude --resume ${id}`,
    login() {
      const j = json(run("claude", ["auth", "status"]).stdout);
      return j ? (j.loggedIn ? `logged in (${j.authMethod})` : "not logged in: run claude auth login") : null;
    },
    usage: () => null,
    models: () => "No list command: use an alias (opus, sonnet, haiku) or a full model id.",
  },

  grok: {
    // Grok saves a refreshed login through a temporary .<pid>.<n>.tmp file beside auth.json.
    state: () => [`${grokHome()}/sessions/`, `${grokHome()}/logs/`, `${grokHome()}/auth.json`, new RegExp(`^${pattern(real(grokHome()))}/\\.[0-9]+\\.[0-9]+\\.tmp$`)],
    command(r) {
      checkOptions("grok", r);
      if (r.mode === "full") return { args: ["-p", r.prompt, "--output-format", "streaming-json", "--always-approve", "--no-memory",
        ...option("-m", r.model), "--cwd", r.cwd] };
      // Off macOS, Grok's read-only sandbox lets it write temp folders and its own folder, so the repository must be elsewhere.
      const open = ["/tmp", "/var/tmp", grokHome()].map(real);
      if (!r.write && !r.boxed && (r.repo ?? []).some((p) => open.some((d) => p === d || p.startsWith(`${d}/`))))
        throw new Error("Grok's read-only sandbox can write /tmp, /var/tmp and its own folder: run a read-only Grok job on a repository elsewhere");
      const a = ["--prompt-file", r.promptFile, "--verbatim", "--output-format", "json", "--no-subagents", "--always-approve"];
      if (r.model) a.push("-m", r.model);
      if (r.effort) a.push("--reasoning-effort", r.effort);
      if (r.schema) a.push("--json-schema", r.schema);
      if (r.resume) a.push("--resume", r.resume);
      // Grok's own sandbox cannot start inside the macOS one, so there it is off; elsewhere read-only uses it.
      // Grok imports allow rules from Claude settings, so read-only also cuts the toolset itself and denies the rest.
      // A task keeps web search, read-only included, unless --no-web-search. A review runs without it.
      a.push("--sandbox", r.write || r.boxed ? "off" : "read-only");
      if (!r.write) a.push("--tools", `read_file,grep,list_dir${r.webSearch ? ",web_search" : ""}`, "--disallowed-tools", "search_tool,use_tool,CallMcpTool,GetMcpTools",
        "--deny", "Bash", "--deny", "Edit", "--deny", "Write", "--deny", "MCPTool");
      if (!r.webSearch) a.push("--disable-web-search");
      return { args: a };
    },
    parse(out) {
      const j = json(out) ?? {};
      const error = j.type === "error" ? (j.message || "error") : j.stopReason && j.stopReason !== "end_turn" ? `stopped: ${j.stopReason}` : (j.error ?? null);
      const text = j.structured ? JSON.stringify(j.structured) : (j.text ?? "");
      return { text, sessionId: j.sessionId, model: firstKey(j.modelUsage), error };
    },
    resume: (id) => `grok --resume ${id}`,
    // Checks only that an API key is set or the credentials file exists; it never reads them.
    login: () => (process.env.XAI_API_KEY ? "API key set"
      : fs.existsSync(path.join(grokHome(), "auth.json")) ? "credentials found" : "no credentials: run grok login"),
    usage() { const r = run("grok", ["usage"]); return r.status === 0 ? lines(r) : "run /usage inside grok"; },
    models: () => lines(run("grok", ["models"]))?.replace(/^You are not authenticated\.\n*/, "") ?? null,
  },

  agy: {
    state: () => ["brain/", "conversations/", "log/", "antigravity-oauth-token"].map((p) => path.join(os.homedir(), ".gemini/antigravity-cli", p)),
    command(r) {
      checkOptions("agy", r);
      if (r.mode === "full") return { args: ["-p", r.prompt, "--output-format", "stream-json", ...option("--model", r.model)] };
      const a = ["--output-format", "json"];
      if (r.model) a.push("--model", r.model);
      if (r.effort) a.push("--effort", r.effort);
      if (r.schemaFile) a.push("--json-schema", r.schemaFile);
      if (r.resume) a.push("--conversation", r.resume);
      // Read-only is plan mode in the sandbox: it answers and reads, and does not change the workspace. Plan
      // mode needs slash expansion on, so a prompt never starts with "/" (the launcher sees to it).
      // Inside the macOS read-only box, agy's own terminal sandbox cannot start, so the box takes its place.
      a.push(...(r.write ? ["--dangerously-skip-permissions", "--disable-slash-commands"] : ["--mode", "plan", ...(r.boxed ? [] : ["--sandbox"])]));
      if (Buffer.byteLength(r.prompt) > 120 * 1024) throw new Error("the prompt is over 120 KiB, more than agy takes in one argument");
      a.push(`-p=${r.prompt}`);
      return { args: a };
    },
    parse(out) {
      const j = json(out) ?? {};
      const error = j.status !== "SUCCESS" ? (j.error || j.status || "no result") : null;
      return { text: (j.response ?? "").trim(), sessionId: j.conversation_id || null, error };
    },
    resume: (id) => `agy --conversation ${id}`,
    login() { const r = run("agy", ["usage"]); return r.error ? null : r.status === 0 ? "logged in" : lines(r); },
    usage: () => lines(run("agy", ["usage"])),
    models: () => lines(run("agy", ["models"]))?.replace(/^Fetching available models\.\.\.\n*/, "") ?? null,
  },
};
