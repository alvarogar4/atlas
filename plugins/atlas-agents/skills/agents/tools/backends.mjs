// One adapter per agent: how to run its CLI headless, read-only or with full access, and how to read what it prints.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const run = (bin, args) => spawnSync(bin, args, { encoding: "utf8", timeout: 30000 });
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };
const firstKey = (o) => (o && Object.keys(o)[0]) || null;
const lines = (r) => (r.error ? null : `${r.stdout}${r.stderr}`.trim());
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

// A top-level key of Codex's config.toml (before the first [section]), so a result can name the model that ran.
function codexConfig(key) {
  try {
    const top = fs.readFileSync(path.join(codexHome(), "config.toml"), "utf8").split(/^\[/m)[0];
    return top.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"))?.[1] ?? null;
  } catch { return null; }
}

// r: { prompt, promptFile, outFile, schema, schemaFile, write, model, effort, resume, native, target }
export const AGENTS = {
  codex: {
    command(r) {
      const common = ["--json", "--skip-git-repo-check", "-o", r.outFile];
      if (r.model) common.push("-m", r.model);
      if (r.effort) common.push("-c", `model_reasoning_effort="${r.effort}"`);
      const access = r.write
        ? ["--dangerously-bypass-approvals-and-sandbox"]
        : ["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"'];
      if (r.native) {
        const target = r.target.mode === "branch" ? ["--base", r.target.base] : ["--uncommitted"];
        return { args: ["exec", "review", ...target, ...common, ...access] };
      }
      const head = r.resume ? ["exec", "resume", r.resume] : ["exec"];
      const schema = r.schemaFile ? ["--output-schema", r.schemaFile] : [];
      return { args: [...head, ...common, ...schema, ...access, "-"], stdin: r.prompt };
    },
    parse(out, r) {
      let sessionId = null, text = "", error = null, lastError = null;
      for (const line of out.split("\n")) {
        const e = json(line);
        if (e?.type === "thread.started") sessionId = e.thread_id;
        else if (e?.type === "item.completed" && e.item?.type === "agent_message") text = e.item.text;
        else if (e?.type === "turn.failed") error = e.error?.message || "turn failed";
        else if (e?.type === "error") lastError = e.message;
      }
      try { text = fs.readFileSync(r.outFile, "utf8").trim() || text; } catch {}
      return { text, sessionId, model: r.model || codexConfig("model"), effort: r.effort || codexConfig("model_reasoning_effort"), error, detail: lastError };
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
    command(r) {
      const a = ["-p", "--output-format", "json"];
      if (r.model) a.push("--model", r.model);
      if (r.effort) a.push("--effort", r.effort);
      if (r.schema) a.push("--json-schema", r.schema);
      if (r.resume) a.push("--resume", r.resume);
      a.push(...(r.write ? ["--dangerously-skip-permissions"] : ["--tools", "Read,Grep,Glob", "--strict-mcp-config"]));
      return { args: a, stdin: r.prompt };
    },
    parse(out, r) {
      const j = json(out) ?? {};
      const failed = j.is_error || (j.subtype && j.subtype !== "success");
      const text = j.structured_output ? JSON.stringify(j.structured_output) : (j.result ?? "");
      return { text, sessionId: j.session_id, model: firstKey(j.modelUsage) || r.model, effort: r.effort, error: failed ? (j.result || j.subtype) : null };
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
    command(r) {
      const a = ["--prompt-file", r.promptFile, "--output-format", "json", "--no-subagents", "--always-approve"];
      if (r.model) a.push("-m", r.model);
      if (r.effort) a.push("--reasoning-effort", r.effort);
      if (r.schema) a.push("--json-schema", r.schema);
      if (r.resume) a.push("--resume", r.resume);
      // Grok imports allow rules from Claude settings, so read-only cuts the toolset itself and denies the rest.
      if (!r.write) a.push("--tools", "read_file,grep,list_dir", "--disallowed-tools", "search_tool,use_tool,CallMcpTool,GetMcpTools",
        "--deny", "Bash", "--deny", "Edit", "--deny", "Write", "--deny", "MCPTool", "--disable-web-search");
      return { args: a };
    },
    parse(out, r) {
      const j = json(out) ?? {};
      const error = j.stopReason && j.stopReason !== "end_turn" ? `stopped: ${j.stopReason}` : (j.error ?? null);
      const text = j.structured ? JSON.stringify(j.structured) : (j.text ?? "");
      return { text, sessionId: j.sessionId, model: firstKey(j.modelUsage) || r.model, effort: r.effort, error };
    },
    resume: (id) => `grok --resume ${id}`,
    login: () => null,
    usage: () => null,
    models: () => lines(run("grok", ["models"]))?.replace(/^You are not authenticated\.\n*/, "") ?? null,
  },

  agy: {
    command(r) {
      const a = ["--output-format", "json"];
      if (r.model) a.push("--model", r.model);
      if (r.effort) a.push("--effort", r.effort);
      if (r.schemaFile) a.push("--json-schema", r.schemaFile);
      if (r.resume) a.push("--conversation", r.resume);
      // Plan mode answers and reads but does not change the workspace.
      a.push(...(r.write ? ["--dangerously-skip-permissions"] : ["--mode", "plan"]), `-p=${r.prompt}`);
      return { args: a };
    },
    parse(out, r) {
      const j = json(out) ?? {};
      const error = j.status && j.status !== "SUCCESS" ? (j.error || j.status) : null;
      return { text: (j.response ?? "").trim(), sessionId: j.conversation_id || null, model: r.model, effort: r.effort, error };
    },
    resume: (id) => `agy --conversation ${id}`,
    login() { const r = run("agy", ["usage"]); return r.error ? null : r.status === 0 ? "logged in" : lines(r); },
    usage: () => lines(run("agy", ["usage"])),
    models: () => lines(run("agy", ["models"]))?.replace(/^Fetching available models\.\.\.\n*/, "") ?? null,
  },
};
