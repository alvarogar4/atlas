// Run the same cases on several versions of a plugin, in several agents, and unwind every change to
// the user's folders on exit. Usage: `run.ts --help`; results go to the plugin's private folder or --out.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { dataDir, expandUser, gitEnv, home, machine, mainCheckout, pluginSource, privateDir, readKey, realpathLoose, safeName } from "../../setup/tools/config.ts";
import { flock, LOCK_EX, LOCK_NB } from "../../setup/tools/lock.ts";
import { streamRedactor } from "../../setup/tools/redact-stream.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";
import {
  AGENTS, type Call, agentEnv, artifact, canonical, claudeSettings, clean, type Data as Dict, DEFAULT_MODEL, evidence, event, gotSkill,
  HARNESS, isObject, isolation, loadJson, now, parseLines, SKILLS_ONLY, TERMINAL, toolkit, wholeMessages, writeJson,
} from "./agents.ts";
import { cli, file, piece, pluginDirs, removeJob, start, stopJobs, waitFor } from "./atlas-agents.ts";
import { exited, Stop, supervised } from "./child.ts";
import { type Flag, parseOrExit, Usage } from "./flags.ts";
import { finish } from "./score.ts";
import { assemble, fill, findCases, loadSuite, ready } from "./suite.ts";
import * as vs from "./versions.ts";

export { exited, Stop, supervised };

// The agent repeats the marker written into the version's copy of the skill (markSmoke).
export const SMOKE =
  'Load the skill named "{skill}" (with your skill tool if you have one, otherwise by reading its ' +
  "SKILL.md from your skill folders) and do nothing else: no searches, no other files. Its SKILL.md has " +
  'a line that starts with "Eval marker:". Reply with the value on that line and nothing else. If you ' +
  "have no skill with that name, reply with the single word NONE.";
// A plugin with no skill: the session ends, and Claude Code's plugin list is the evidence.
export const READY = "Reply with the single word READY and do nothing else: no tools, no files.";

let progress: number | undefined;

function say(text: string): void {
  process.stderr.write(`${text}\n`);
  if (progress !== undefined) writeSync(progress, `${text}\n`);
}

// What the run says, on stderr and, once the results folder is known, in its progress.log.
export const LOG = { info: say, warning: say, error: say };

function logTo(path: string | undefined): void {
  if (progress !== undefined) closeSync(progress);
  progress = path === undefined ? undefined : openSync(path, "a");
}

const { isFile, isDir, inside } = vs;
const lexists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const skillsOf = (folder: string | null | undefined): [string, string][] => (folder ? [...vs.skills(folder)] : []);
const metaPath = (out: string, [agent, name, c, rep]: unknown[]) => join(out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`);

export function erase(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

// Move a file or folder, across file systems too.
function move(src: string, dst: string): void {
  try {
    renameSync(src, dst);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(src, dst, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    erase(src);
  }
}

const KEY = (k: string) => `(?:${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|"${k}"|'${k}')`;

// Where the body of the table with this header path starts and where it ends.
function tableSpan(text: string, ...path: string[]): [number, number] | undefined {
  const header = new RegExp(`^[ \\t]*\\[[ \\t]*${path.map(KEY).join("[ \\t]*\\.[ \\t]*")}[ \\t]*\\][ \\t]*(?:#.*)?\\n`, "m").exec(text);
  if (!header) return undefined;
  const start = header.index + header[0].length;
  const next = /^[ \t]*\[[^\n]*\][ \t]*(?:#[^\n]*)?$/m.exec(text.slice(start));
  return [start, next ? start + next.index : text.length];
}

const parsedToml = (text: string, what: string): Dict => vs.toml(text, `${what} cannot be edited for the run`);

// The config with `key = false` in the table of each of these names under `table`, the table added when missing.
function switchOff(text: string, table: string, names: string[], key = "enabled"): string {
  if (text && !text.endsWith("\n")) text += "\n";
  for (const name of names) {
    const span = tableSpan(text, table, name);
    if (!span) {
      text += `[${table}.${JSON.stringify(name)}]\n${key} = false\n`;
      continue;
    }
    const [start, end] = span;
    let body = text.slice(start, end);
    const line = new RegExp(`^([ \\t]*["']?${key}["']?[ \\t]*=[ \\t]*)\\S+`, "m");
    body = line.test(body) ? body.replace(line, "$1false") : `${key} = false\n${body}`;
    text = text.slice(0, start) + body + text.slice(end);
  }
  return text;
}

// The user's MCP servers in a Codex or Grok config, which a trial runs without.
const mcpServers = (text: string, what: string): string[] => Object.keys(parsedToml(text, what).mcp_servers ?? {});

// The Codex config with every one of these plugin ids and every MCP server switched off, the rest as it was.
export function codexConfig(text: string, ids: string[]): string {
  const mcp = mcpServers(text, "The Codex config");
  text = switchOff(switchOff(text, "plugins", ids), "mcp_servers", mcp);
  const parsed = parsedToml(text, "The Codex config");
  for (const id of ids) if (parsed.plugins?.[id]?.enabled !== false) throw new Error(`The Codex config cannot be edited for the run: ${id} stays on`);
  for (const name of mcp) if (parsed.mcp_servers[name].enabled !== false) throw new Error(`The Codex config cannot be edited for the run: MCP server ${name} stays on`);
  return text;
}

// The Codex config with the run's variables (ATLAS_CONFIG and the suite's `env`) set for the commands Codex
// runs, which `shell_environment_policy` filters: in its `set` table, and in a non-empty `include_only`, which
// Codex applies after `set`. A `filters` table that includes some variables is refused: its spelling is not
// this harness's to write.
export function codexEnv(text: string, vars: Record<string, string>): string {
  if (text && !text.endsWith("\n")) text += "\n";
  const entry = (k: string) => `${k} = ${JSON.stringify(vars[k])}\n`;
  const names = Object.keys(vars);
  const policy = parsedToml(text, "The Codex config").shell_environment_policy;
  const set = tableSpan(text, "shell_environment_policy", "set");
  const policyTable = tableSpan(text, "shell_environment_policy");
  if (set) {
    const [start, end] = set;
    let body = text.slice(start, end);
    for (const k of names) {
      const line = new RegExp(`^[ \\t]*["']?${k}["']?[ \\t]*=.*\\n`, "m");
      body = line.test(body) ? body.replace(line, () => entry(k)) : entry(k) + body;
    }
    text = text.slice(0, start) + body + text.slice(end);
  } else if (policyTable) {
    const [start, end] = policyTable;
    let body = text.slice(start, end);
    const inline = /^[ \t]*set[ \t]*=.*$/m;
    const values = { ...(isObject(policy?.set) ? policy.set : {}), ...vars };
    const line = `set = { ${Object.entries(values).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`).join(", ")} }`;
    body = inline.test(body) ? body.replace(inline, () => line) : `${line}\n${body}`;
    text = text.slice(0, start) + body + text.slice(end);
  } else if (policy?.set === undefined) text += `${text ? "\n" : ""}[shell_environment_policy.set]\n${names.map(entry).join("")}`;
  const only = policy?.include_only;
  const table = tableSpan(text, "shell_environment_policy");
  const missing = Array.isArray(only) && only.length ? names.filter((k) => !only.includes(k)) : [];
  if (table && missing.length) {
    const [start, end] = table;
    const body = text.slice(start, end).replace(/^[ \t]*include_only[ \t]*=.*$/m, () => `include_only = ${JSON.stringify([...only, ...missing])}`);
    text = text.slice(0, start) + body + text.slice(end);
  }
  const edited = parsedToml(text, "The Codex config").shell_environment_policy;
  const kept = edited?.include_only;
  const filters = isObject(edited?.filters) ? Object.values(edited.filters) : [];
  const dropped = names.filter((k) => edited?.set?.[k] !== vars[k] || (Array.isArray(kept) && kept.length && !kept.includes(k)));
  if (dropped.length || filters.some((v) => /include/i.test(String(v))))
    throw new Error(`The Codex config cannot be edited for the run: its shell_environment_policy would drop ${dropped.join(", ") || "the run's variables"}`);
  return text;
}

const userConfig = (home: string) => (isFile(join(home, "config.toml")) ? readFileSync(join(home, "config.toml"), "utf8") : "");

// A Codex home for one version: the user's config with the plugins off and ATLAS_CONFIG (pointing at
// `config`) and the suite's `env` let through, copies of the sign-in file and the instructions. With no
// `config` it is the judge's home: the sign-in file and nothing else.
export function prepareCodex(source: string, dest: string, ids: string[], config: string | null, env: Record<string, string> = {}): void {
  const bare = config === null;
  mkdirSync(dest, { mode: 0o700 });
  writeFileSync(join(dest, "config.toml"), bare ? "" : codexEnv(codexConfig(userConfig(source), ids), { ...env, ATLAS_CONFIG: config }));
  copyHome(source, dest, bare ? ["auth.json"] : ["auth.json", "AGENTS.md"]);
}

// Copies (mode 0600), never links: a write through a copy never reaches yours.
function copyHome(source: string, dest: string, names: string[]): void {
  for (const name of names.filter((n) => isFile(join(source, n)))) {
    copyFileSync(join(source, name), join(dest, name));
    chmodSync(join(dest, name), 0o600);
  }
}

// The user's Grok config with these plugin names added to `[plugins] disabled` and every MCP server switched off,
// also the ones Grok reads from Claude Code's and Cursor's files, the rest as it was.
export function grokConfig(text: string, names: string[]): string {
  const mcp = mcpServers(text, "The Grok config");
  text = switchOff(switchOff(text, "mcp_servers", mcp), "compat", ["claude", "cursor"], "mcps");
  if (text && !text.endsWith("\n")) text += "\n";
  const span = tableSpan(text, "plugins");
  if (!span) text += `${text ? "\n" : ""}[plugins]\ndisabled = ${JSON.stringify([...names].sort())}\n`;
  else {
    const [start, end] = span;
    const body = parsedToml(text.slice(start, end), "The Grok config");
    body.disabled = [...new Set([...[body.disabled ?? []].flat(), ...names])].sort();
    text = text.slice(0, start) + Object.entries(body).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}\n`).join("") + text.slice(end);
  }
  const parsed = parsedToml(text, "The Grok config");
  const off = parsed.plugins?.disabled;
  const quiet = mcp.every((name) => parsed.mcp_servers[name].enabled === false) && ["claude", "cursor"].every((v) => parsed.compat?.[v]?.mcps === false);
  if (!quiet || !names.every((name) => Array.isArray(off) && off.includes(name))) throw new Error("The Grok config cannot be edited for the run");
  return text;
}

// A Grok home for one version: copies of the sign-in file and instructions, the run's Grok config, and
// a trust file for the version's test folder alone.
function prepareGrok(source: string, dest: string, folder: string, config: string): void {
  mkdirSync(dest, { mode: 0o700 });
  writeFileSync(join(dest, "config.toml"), config);
  writeFileSync(join(dest, "trusted_folders.toml"), `[folders.${JSON.stringify(folder)}]\ntrusted = true\ndecided_at = ${Math.floor(Date.now() / 1000)}\n`);
  copyHome(source, dest, ["auth.json", "AGENTS.md"]);
}

// A writable home for one trial, copied from the version's one: no trial sees another's sessions.
function freshHome(template: string): string {
  const fresh = mkdtempSync(join(dirname(template), `${basename(template)}.`));
  cpSync(template, fresh, { recursive: true, dereference: true, force: true });
  return fresh;
}

// The private work area of one results folder, outside every checkout and the results.
export function workDir(out: string): string {
  return join(workRoot(), `${basename(out)}-${createHash("sha256").update(out).digest("hex").slice(0, 8)}`);
}

function workRoot(): string {
  const cache = process.env.XDG_CACHE_HOME;
  return join(cache?.startsWith("/") ? cache : join(home(), ".cache"), "atlas", "compound", "eval-work");
}

// Make the work area of `out` empty and hold it: `.lock` stays locked while the run lasts, and `out`
// names the results folder, so the next start can undo a killed run (sweep).
export function claim(work: string, out: string): { close(): void } {
  erase(work);
  mkdirSync(work, { mode: 0o700, recursive: true });
  const fd = openSync(join(work, ".lock"), "w");
  flock(fd, LOCK_EX);
  writeFileSync(join(work, "out"), out);
  let open = true;
  return {
    close() {
      if (open) closeSync(fd);
      open = false;
    },
  };
}

// Undo what a killed run or scorer left in every work area whose lock is free: sign-in copies first,
// then the hidden paths, then the run is marked interrupted. A run that still holds hidden paths is
// kept for the next start and returned with them.
export async function sweep(lockedOut?: string): Promise<{ out: string; paths: string[] }[]> {
  const root = workRoot();
  const unresolved: { out: string; paths: string[] }[] = [];
  for (const name of isDir(root) ? readdirSync(root).sort() : []) {
    const work = join(root, name);
    if (!isFile(join(work, "out"))) continue;
    let fd: number;
    try { fd = openSync(join(work, ".lock"), "r+"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; // another cleanup finished first
      throw error;
    }
    let resultLock: number | undefined;
    try {
      if (flock(fd, LOCK_EX | LOCK_NB) !== 0) continue; // its run is still on
      if (!isFile(join(work, "out"))) continue;
      const out = readFileSync(join(work, "out"), "utf8");
      // A resume must not reclaim this folder while we wait for its orphaned workers.
      if (isDir(out) && realpathLoose(out) !== lockedOut) {
        resultLock = openSync(join(out, ".lock"), "a");
        if (flock(resultLock, LOCK_EX | LOCK_NB) !== 0) continue;
      }
      await stopJobs(work);
      for (const item of readdirSync(work)) if (item !== ".lock" && item !== "out") erase(join(work, item));
      let kept: Dict[] = [];
      if (isDir(out)) {
        LOG.warning(`Cleaning up an interrupted run in ${out}`);
        kept = restoreHidden(out);
        markStopped(out, "interrupted");
      }
      if (kept.length) unresolved.push({ out, paths: kept.map((e) => e.path) });
      else erase(work);
    } finally {
      if (resultLock !== undefined) closeSync(resultLock);
      closeSync(fd);
    }
  }
  return unresolved;
}

// Move workspace paths into <out>/hidden/, each recorded in hidden.json first; tracked files get git's
// skip-worktree bit meanwhile, so the repository shows no deletion.
export function hidePaths(workspace: string, out: string, paths: string[]): void {
  const names = [...new Set(paths.map((name) => name.split("/").filter((p) => p && p !== ".").join("/")))].sort();
  const record = join(out, "hidden.json");
  const kept: Dict[] = existsSync(record) ? loadJson(record) : [];
  const repo = spawnSync("git", ["-C", workspace, "rev-parse", "--is-inside-work-tree"], { env: gitEnv(), stdio: "ignore" }).status === 0;
  for (const rel of names) {
    if (rel.startsWith("/") || !rel || rel.split("/").some((p) => p === ".." || p === ".git")) throw new Error(`Expected a path below the workspace: ${rel}`);
    if (!lexists(join(workspace, rel))) throw new Error(`Missing path: ${join(workspace, rel)}`);
  }
  for (const rel of names) {
    if (names.some((other) => rel.startsWith(`${other}/`))) continue; // inside another hidden path
    const [src, saved] = [join(workspace, rel), join(out, "hidden", rel)];
    if (lexists(saved)) throw new Error(`Hidden copy already exists: ${saved}`);
    const listing = repo ? vs.git(workspace, "--literal-pathspecs", "ls-files", "-v", "-z", "--", rel).split("\0") : [];
    const files = listing.filter((s) => s && s[0].toUpperCase() !== "S").map((s) => s.slice(2));
    kept.push({ path: src, saved, workspace, files });
    writeJson(record, kept);
    if (files.length) vs.git(workspace, "update-index", "--skip-worktree", "--", ...files);
    mkdirSync(dirname(saved), { recursive: true });
    move(src, saved);
  }
}

// Remove the empty folders below `folder`, deepest first, and the folder itself when it ends empty.
function pruneEmpty(folder: string): void {
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const name of readdirSync(folder)) pruneEmpty(join(folder, name));
  try {
    rmdirSync(folder);
  } catch {}
}

// Put back what hidePaths moved and undo the skip-worktree bits. A path whose place was taken stays in
// both places, the user is told, and its entry waits in hidden.json. Returns those entries.
export function restoreHidden(out: string): Dict[] {
  const record = join(out, "hidden.json");
  if (!existsSync(record)) return [];
  const kept: Dict[] = [];
  for (const entry of (loadJson(record) as Dict[]).reverse()) {
    const [src, saved] = [entry.path as string, entry.saved as string];
    try {
      if (lexists(saved)) {
        if (lexists(src)) {
          LOG.error(`RESTORE CONFLICT: ${src} exists again; kept both, the hidden one in ${saved}. Move the one you do not want away, then run --cleanup again`);
          kept.push(entry);
          continue;
        }
        mkdirSync(dirname(src), { recursive: true });
        move(saved, src);
      }
      if (entry.files.length) vs.git(entry.workspace, "update-index", "--no-skip-worktree", "--", ...entry.files);
    } catch (error) {
      LOG.error(`CLEANUP REQUIRED: ${src} in ${saved}: ${(error as Error).message}`);
      kept.push(entry);
    }
  }
  if (kept.length) {
    writeJson(record, kept.reverse());
    return kept;
  }
  unlinkSync(record);
  pruneEmpty(join(out, "hidden"));
  return [];
}

// The agents' Atlas config: the suite's keys; a `config_inherit` key is copied from yours only from a place
// that agrees with every `config` value: your exported variables, else your config file (a tool's index
// belongs to one folder, so an exported folder never takes the file's other keys with it). A key no place
// gives is named in a warning: the cases run without that tool. Returns the keys it wrote.
export function runConfig(spec: Dict, workspace: string | null | undefined, dest: string, path?: string): Record<string, string> {
  const wanted = Object.entries((spec.config ?? {}) as Dict).map(([key, value]) => [key, fill(String(value), workspace ?? null)] as [string, string]);
  const norm = (v: string | undefined) => (v && /^[/~]/.test(v) ? realpathLoose(expandUser(v)) : v);
  const written = Object.fromEntries(wanted);
  const exported = (key: string) => (process.env[key] ? readKey(key, true, path) : undefined);
  const filed = (key: string) => readKey(key, false, path);
  const source = [exported, filed].find((read) => wanted.length && wanted.every(([key, value]) => norm(read(key)) === norm(value)));
  const inherit = ((spec.config_inherit ?? []) as string[]).filter((k) => !Object.hasOwn(written, k));
  for (const key of inherit) {
    const value = source?.(key);
    if (value !== undefined) written[key] = value;
  }
  const missing = inherit.filter((key) => !Object.hasOwn(written, key));
  if (missing.length) LOG.warning(`The agents run without ${missing.join(", ")}. To pass a tool on, export its key together with ${wanted.map(([key, value]) => `${key}=${value}`).join(" ") || "a `config` key of the suite"}.`);
  writeFileSync(dest, Object.entries(written).map(([key, value]) => `${key}='${value}'\n`).join(""));
  return written;
}

// One test folder per version: a git repository, the skills of the version and of the suite's
// dependencies (the same copies for every version) linked for Codex and Grok, and their homes.
export function prepareVersion(work: string, name: string, version: Dict, agents: string[], codexSource: string, grokSource: string, off: string[], grokText: string, deps: string[] = [], env: Record<string, string> = {}): string {
  const folder = join(work, `home-${name}`);
  mkdirSync(folder);
  vs.git(folder, "init", "-q");
  for (const skills of [join(folder, ".agents/skills"), join(folder, ".grok/skills")]) {
    mkdirSync(skills, { recursive: true });
    for (const [skill, path] of [version.folder, ...deps].flatMap(skillsOf)) symlinkSync(path, join(skills, skill));
  }
  if (agents.includes("codex")) prepareCodex(codexSource, join(work, `codexhome-${name}`), off, join(work, "atlas.env"), env);
  if (agents.includes("grok")) prepareGrok(grokSource, join(work, `grokhome-${name}`), folder, grokText);
  return folder;
}

// Antigravity works in its own folder: copies of the skills of the version and of each dependency go to
// `.agents/skills`, and of each plugin to `.agents/plugins/<name>` (agy skips links). Returns them, relative to `cwd`.
export function workspaceCopies(cwd: string, folder: string | null | undefined, plugin: string, deps: Map<string, string> = new Map()): string[] {
  mkdirSync(join(cwd, ".agents/skills"), { recursive: true });
  mkdirSync(join(cwd, ".agents/plugins"));
  const plugins = [...(folder ? [[plugin, folder]] : []), ...deps];
  const copied = plugins.flatMap(([name, from]) => [...skillsOf(from).map(([skill, path]) => [path, `.agents/skills/${skill}`]), [from, `.agents/plugins/${name}`]]);
  for (const [from, to] of copied) cpSync(from, join(cwd, to), { recursive: true, verbatimSymlinks: true });
  return copied.map(([, to]) => to);
}

// Grok switches plugins off by name: the plugin's own, its dependencies' (a copy installed only in Grok is off too),
// the names of the other ids to switch off, and the names the manifests of the run's copies in `folders` give.
export function grokNames(plugin: string, off: string[], deps: string[] = [], folders: (string | null)[] = []): string[] {
  return [...new Set([plugin, ...deps, ...off.map((i) => i.split("@")[0]), ...folders.flatMap(vs.grokManifestNames)])].sort();
}

// The answer repeats the marker; for the no-plugin arm (mark null), an answer and no load of the skill.
export function smokeOk(answer: string, calls: Dict[], skill: string, mark: string | null | undefined): boolean {
  if (mark == null) return Boolean(answer.trim()) && !calls.some((c) => gotSkill(c as Call, skill));
  return answer.includes(mark);
}

export type Marked = { digests: Dict; skillDigests: Dict; files: Map<string, string> };

// Write `Eval marker: <random hex>` after the front matter of the smoke skill in each version's copy.
export function markSmoke(run: Dict): Marked {
  const saved: Marked = { digests: run.digests, skillDigests: run.skillDigests, files: new Map() };
  run.markers = {};
  if (!run.smokeSkill) return saved;
  run.digests = { ...run.digests };
  run.skillDigests = Object.fromEntries(Object.entries(run.skillDigests as Dict).map(([k, v]) => [k, { ...v }]));
  for (const [name, version] of run.versions as Map<string, Dict>) {
    if (!version.folder) continue;
    const folder = vs.skills(version.folder).get(run.smokeSkill) as string;
    const file = join(folder, "SKILL.md");
    const text = readFileSync(file, "utf8");
    saved.files.set(file, text);
    const at = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/.exec(text)?.[0].length ?? 0;
    run.markers[name] = randomBytes(8).toString("hex");
    writeFileSync(file, `${text.slice(0, at)}\nEval marker: ${run.markers[name]}\n\n${text.slice(at)}`);
    run.digests[name] = vs.treeDigest(version.folder);
    run.skillDigests[name][run.smokeSkill] = vs.treeDigest(folder);
  }
  return saved;
}

// Put each marked SKILL.md back as it was, and the clean hashes with it.
export function unmarkSmoke(run: Dict, saved: Marked): void {
  run.digests = saved.digests;
  run.skillDigests = saved.skillDigests;
  for (const [path, text] of saved.files) writeFileSync(path, text);
}

// The files a trial left in its working folder, without .git, linked folders and the folders in `skip`.
export function snapshot(cwd: string, limit = 5000, skip: string[] = []): string[] {
  const found: string[] = [];
  const walk = (rel: string) => {
    const items = readdirSync(join(cwd, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    const path = (name: string) => (rel ? `${rel}/${name}` : name);
    const folders = items.filter((item) => item.isDirectory() || (item.isSymbolicLink() && isDir(join(cwd, path(item.name)))));
    found.push(...items.filter((item) => !folders.includes(item)).map((item) => path(item.name)));
    for (const item of folders) {
      if (found.length < limit && item.isDirectory() && item.name !== ".git" && !skip.includes(path(item.name))) walk(path(item.name));
    }
  };
  walk("");
  return found.slice(0, limit);
}

// A list of bytes (how Grok prints output) whose text holds a credential is kept as the redacted text.
function byteText(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (!value.length || !value.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) return value.map(byteText);
    const text = Buffer.from(value as number[]).toString("utf8");
    const kept = redact(text, false);
    return kept === text ? value : kept;
  }
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, byteText(v)]));
  return value;
}

const breaks = (text: string) => text.split("\n").length - 1;

// A job's stream as it is kept in the results folder. An event keeps its structure, credentials
// redacted; plain lines are redacted together when the next event comes and keep their line ends; a
// message sent in pieces is held and written whole in its first piece, redacted as one.
const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

export function streamWriter(agent: string) {
  const name = canonical(agent);
  const root = { id: null as unknown }; // the main conversation so far
  let before = { id: null as unknown }; // the same, before the first held line
  const open = new Set<string>();
  let held: string[] = [];
  let plain = "";
  let block = false; // plain text flushed so far ended inside a private key block
  const flush = (): string => {
    const end = plain.endsWith("\n") ? "\n" : "";
    let [rest, out] = [plain, ""];
    if (block) {
      // The rest of a block an event cut: masked through its last line.
      const close = [...plain.matchAll(KEY_END)][0];
      [rest, out, block] = [close ? plain.slice(close.index + close[0].length) : "", MARK, !close];
    }
    const [opened, closed] = [[...rest.matchAll(KEY_BEGIN)].at(-1), [...rest.matchAll(KEY_END)].at(-1)];
    if (opened) block = !closed || closed.index < opened.index;
    out += redact(rest, false);
    if (end && out.endsWith("\n")) out = out.slice(0, -1);
    out += "\n".repeat(Math.max(0, breaks(plain) - end.length - breaks(out))) + end;
    plain = "";
    return out;
  };
  const write = (line: string): string => {
    const e = event(line);
    if (!e) {
      plain += line;
      return "";
    }
    return (plain ? flush() : "") + JSON.stringify(clean(byteText(e))) + (line.endsWith("\n") ? "\n" : "");
  };
  const release = (): string => {
    const whole = wholeMessages(name, held.map((line) => line.replace(/\n$/, "")), before);
    const out = whole.map((line, n) => write(held[n].endsWith("\n") ? `${line}\n` : line)).join("");
    held = [];
    return out;
  };
  return {
    push(line: string): string {
      if (!held.length) before = { id: root.id };
      const e = event(line);
      const found = e ? piece(cli(name), e, root) : null;
      if (found?.tool) open.delete(found.message);
      else if (found) open.add(found.message);
      if (!held.length && !open.size) return write(line);
      held.push(line);
      return open.size ? "" : release();
    },
    end: () => release() + (plain ? flush() : ""),
  };
}

// A finished job's record. Its stream, times and stderr go redacted into the results folder, its outcome into meta.
function saveTrial(jobs: string, job: Dict, base: string, agent: string, meta: Dict): Dict {
  const read = (ext: string) => existsSync(file(jobs, job.id, ext)) ? readFileSync(file(jobs, job.id, ext), "utf8") : "";
  const rows = (text: string) => text.split("\n").filter((line, n, all) => line || n < all.length - 1);
  const writer = streamWriter(agent);
  const fd = openSync(base + ".jsonl", "w");
  try {
    for (const [line] of read("jsonl").matchAll(/[^\n]*\n|[^\n]+$/g)) writeSync(fd, writer.push(line));
    writeSync(fd, writer.end());
  } finally { closeSync(fd); }
  const redactor = streamRedactor(false);
  const log = read("log") || (job.error?.kind === "missing" ? `${cli(agent)}: command not found\n` : "");
  const stderr = redactor.push(log) + redactor.end();
  writeFileSync(base + ".times", read("times"));
  writeFileSync(base + ".stderr", stderr);
  const rc = job.result?.exitCode ?? (job.error?.kind === "missing" ? 127 : -1);
  const expired = job.status === "cancelled" || ["timeout", "stopped"].includes(job.error?.kind);
  const quota = /\b(?:http\S*\s*(?:error\s*|:\s*)?402|402\s+payment|insufficient|usage limit|rate limit|quota exceeded)\b/i;
  const secs = ((job.ended ? Date.parse(job.ended) : Date.now()) - Date.parse(job.started ?? job.created)) / 1000;
  const status = expired ? "timeout" : rc === 0 ? "ok" : quota.test(stderr) || quota.test(readFileSync(base + ".jsonl", "utf8")) ? "quota" : "error";
  Object.assign(meta, { rc, secs: Math.round(secs * 100) / 100, status });
  return parseLines(agent, rows(read("jsonl")), rows(read("times")));
}

// One agent run in a fresh working folder of its own, below the version's test folder.
export async function trial(run: Dict, base: string, agent: string, name: string, caseId: string | null, rep: number, prompt: string, stop: Stop,
  files?: Record<string, string>, skill?: string | null): Promise<[Dict, Dict]> {
  const version = run.versions.get(name);
  const cwd = join(run.work, `home-${name}`, caseId ? basename(base) : `smoke-${agent}`);
  erase(cwd);
  mkdirSync(cwd);
  let fresh: string | undefined;
  let meta: Dict = {};
  let record: Dict = {};
  try {
    for (const [rel, text] of Object.entries(files ?? {})) {
      mkdirSync(dirname(join(cwd, rel)), { recursive: true });
      writeFileSync(join(cwd, rel), text);
    }
    const env = agentEnv(join(run.work, "atlas.env"), run.env);
    if (agent === "codex" || agent === "grok") {
      fresh = freshHome(join(run.work, `${agent}home-${name}`));
      env[agent === "codex" ? "CODEX_HOME" : "GROK_HOME"] = fresh;
    }
    const deps: Map<string, Dict> = run.deps ?? new Map();
    const copied = agent === "antigravity" ? workspaceCopies(cwd, version.folder, run.plugin, new Map([...deps].map(([dep, d]) => [dep, d.folder]))) : [];
    // What this trial is handed, and the hashes it must still have when it ends.
    const digestOf = (rel: string) => rel.startsWith(".agents/plugins/")
      ? (basename(rel) === run.plugin ? run.digests[name] : deps.get(basename(rel))?.tree_sha256)
      : (run.skillDigests[name][basename(rel)] ?? [...deps.values()].find((d) => basename(rel) in d.skills)?.skills[basename(rel)]);
    const used: [string, string][] = agent === "antigravity"
      ? copied.map((rel) => [join(cwd, rel), digestOf(rel)])
      : [...(version.folder ? [[version.folder, run.digests[name]]] : []), ...[...deps.values()].map((d): [string, string] => [d.folder, d.tree_sha256])];
    // Claude Code takes the version and each dependency as a --plugin-dir; one folder goes as it always has.
    const dirs = [version.folder, ...[...deps.values()].map((d) => d.folder)].filter(Boolean);
    LOG.info(`Starting ${basename(base)}`);
    meta = { agent, version: name, case: caseId, rep, started: now(), machine: run.machine };
    if (stop.isSet) return [{ ...meta, rc: -1, secs: 0, status: "stopped" }, parseLines(agent, [], [])];
    const jobs = join(run.work, "jobs");
    const { id } = start({ agent: cli(agent), mode: "full", prompt, cwd, env, jobs, model: run.models[agent] || DEFAULT_MODEL[agent],
      pluginDir: dirs.length > 1 ? dirs : (dirs[0] ?? null), addDir: run.workspace, settings: run.settings, timeout: run.timeout / 60 });
    try {
      const job = await waitFor(jobs, id, stop);
      record = saveTrial(jobs, job, base, agent, meta);
      meta.model = record.model || run.effective[agent];
      if (job.status === "cancelled" || job.error?.kind === "stopped") {
        // Cut by the run's own stop, not by its time limit: this trial has no result.
        LOG.info(`STOPPED ${basename(base)}`);
        return [{ ...meta, status: "stopped" }, record];
      }
      writeJson(artifact(base, ".record.json"), record);
    } finally { await removeJob(jobs, id); }
    writeJson(artifact(base, ".files.json"), clean(snapshot(cwd, 5000, copied)));
    meta.isolated = isolation(agent, record, run.plugin, version.folder, run.off, Object.fromEntries([...deps].map(([dep, d]) => [dep, d.folder])));
    // Checked before the marker is written: a result stands only with the version it was run on.
    meta.tree_ok = used.every(([folder, digest]) => vs.treeDigest(folder) === digest);
    const smokeFailed = caseId === null &&
      !(skill ? smokeOk(record.answer, record.calls, skill, run.markers?.[name]) : meta.isolated === true && Boolean(String(record.answer).trim()));
    // Exit code 0 is no result: the stream must show that the session reached its end.
    const reason = !meta.tree_ok ? "changed" : !record.session_ok ? "session" : meta.isolated === false ? "isolation" : smokeFailed ? "smoke" : null;
    if (meta.status === "ok" && reason) Object.assign(meta, { status: "error", reason });
  } finally {
    erase(cwd);
    if (fresh) erase(fresh);
  }
  writeJson(artifact(base, ".meta.json"), meta);
  LOG.info(`${String(meta.status).toUpperCase()} ${basename(base)} (${Number(meta.secs).toFixed(2)}s)`);
  return [meta, record];
}

export function planned(run: Dict): [string, string, string, number][] {
  const plan: [string, string, string, number][] = [];
  for (const agent of run.agents) for (const c of run.cases) for (let rep = 1; rep <= run.reps; rep++) for (const name of run.versions.keys()) plan.push([agent, name, c.id, rep]);
  return plan;
}

// The terminal status a trial's marker records, else null: the trial is pending and runs again.
export function marker(path: string): string | null {
  try {
    const status = loadJson(path)?.status;
    return TERMINAL.includes(status) ? status : null;
  } catch {
    return null;
  }
}

export function counts(out: string, plan: [string, string, string, number][]): Dict {
  const done: Dict = {};
  for (const key of plan) {
    const status = marker(metaPath(out, key));
    if (status) done[status] = (done[status] ?? 0) + 1;
  }
  return done;
}

// Set by SIGINT, SIGTERM or SIGHUP: the run stops at its next step and undoes what it changed.
let interrupted = false;
// The hidden paths the last run held and could not put back: they wait for --cleanup.
let waiting = 0;

export class Interrupted extends Error {}

function checkInterrupt(): void {
  if (interrupted) throw new Interrupted("interrupted");
}

// A signal is handled between two steps: give it a turn before going on.
async function checkpoint(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  checkInterrupt();
}

async function jobs(run: Dict, stop: Stop): Promise<Set<string>> {
  const failedSmoke = new Set<string>(); // "<agent>/<version>"
  const smoke: Dict = {};
  if (!run.skipSmoke) {
    const saved = markSmoke(run);
    try {
      for (const agent of run.agents) {
        for (const name of run.versions.keys()) {
          await checkpoint();
          const base = join(run.out, "raw", "smoke", `${agent}-${name}`);
          const prompt = run.smokeSkill ? SMOKE.replace("{skill}", run.smokeSkill) : READY;
          const [meta, record] = await trial(run, base, agent, name, null, 0, prompt, stop, undefined, run.smokeSkill);
          checkInterrupt();
          smoke[`${agent}/${name}`] = meta.status;
          if (meta.status !== "ok") {
            failedSmoke.add(`${agent}/${name}`);
            LOG.error(`SMOKE FAILED ${basename(base)}: ${redact(String(record.answer ?? "")) || "(empty answer)"}`);
          }
        }
      }
    } finally {
      unmarkSmoke(run, saved);
    }
    for (const [name, version] of run.versions as Map<string, Dict>) {
      if (vs.treeDigest(version.folder) !== run.digests[name]) throw new Error(`The copy of version ${name} changed during the smoke checks: start again`);
    }
  }
  const earlier: Dict = loadJson(join(run.out, "manifest.json")).smoke ?? {};
  if (run.skipSmoke) {
    // No check this time: the arms of this start keep no evidence from an earlier one.
    const arms = new Set(run.agents.flatMap((agent: string) => [...run.versions.keys()].map((name: string) => `${agent}/${name}`)));
    const kept = Object.fromEntries(Object.entries(earlier).filter(([k]) => !arms.has(k)));
    update(run.out, { smoke: Object.keys(kept).length ? kept : null });
  } else update(run.out, { smoke: { ...earlier, ...smoke } });

  const paired = async (agent: string, c: Dict, rep: number) => {
    for (const name of run.versions.keys()) {
      if (stop.isSet) continue;
      const base = join(run.out, "raw", "runs", `${agent}-${name}-${c.id}-r${rep}`);
      const path = artifact(base, ".meta.json");
      if (existsSync(path)) {
        const previous = marker(path);
        // A result stands when its evidence does: an `ok` marker without its stream record and its
        // file listing, or without the check that its version was unchanged, runs again.
        const stands = previous === "ok" ? evidence(base) != null && loadJson(path).tree_ok === true : previous !== null && previous !== "skipped" && !run.retryFailed;
        if (stands) continue;
        unlinkSync(path);
      }
      if (failedSmoke.has(`${agent}/${name}`)) {
        // A planned trial always gets a result: this one says why it never ran.
        writeJson(path, { agent, version: name, case: c.id, rep, started: now(), machine: run.machine, rc: null, secs: 0, status: "skipped", reason: "smoke" });
        continue;
      }
      await trial(run, base, agent, name, c.id, rep, assemble(run.spec, c, run.workspace ?? null), stop, c.files);
    }
  };

  const tasks: (() => Promise<void>)[] = [];
  for (const agent of run.agents) for (const c of run.cases) for (let rep = 1; rep <= run.reps; rep++) tasks.push(() => paired(agent, c, rep));
  let next = 0;
  let failure: { error: unknown } | undefined;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      try {
        await task();
        update(run.out, { counts: counts(run.out, run.plan) });
      } catch (error) {
        failure ??= { error };
        stop.set(); // the trials still running are stopped; the others never start
      }
    }
  };
  try {
    await checkpoint();
    await Promise.all(Array.from({ length: Math.min(run.parallel, tasks.length) }, worker));
  } finally {
    stop.set();
  }
  if (failure) throw failure.error;
  checkInterrupt();
  return failedSmoke;
}

const REASONS: Dict = {
  session: "the stream never showed the end of the session",
  changed: "the copy of the version the trial was handed changed during the trial",
  isolation: "the CLI loaded another copy of the plugin, or a switched-off one",
  smoke: "the smoke check found no load of the skill from the version under test (see SMOKE FAILED above)",
};

function summary(run: Dict, smoke: Set<string>): number {
  const runs = join(run.out, "raw", "runs");
  const rows: [Dict, string][] = readdirSync(runs).filter((n) => n.endsWith(".meta.json")).sort().map((n) => [loadJson(join(runs, n)), join(runs, n)]);
  LOG.info("Agent / version | ok | timeout | error | quota | skipped | smoke failed");
  for (const agent of run.agents) {
    for (const name of run.versions.keys()) {
      const n = (s: string) => rows.filter(([m]) => m.agent === agent && m.version === name && m.status === s).length;
      LOG.info(`${agent} / ${name} | ${n("ok")} | ${n("timeout")} | ${n("error")} | ${n("quota")} | ${n("skipped")} | ${smoke.has(`${agent}/${name}`) ? "YES" : "-"}`);
    }
  }
  for (const key of [...smoke].sort()) {
    const path = join(run.out, "raw", "smoke", `${key.replace("/", "-")}.meta.json`);
    rows.push([loadJson(path), path]);
  }
  for (const [meta, path] of rows) {
    if (meta.status === "ok" || meta.status === "skipped") continue;
    // The agent ended well and a check of its result failed: its stderr (a CLI's warnings) is not why.
    const stderr = path.replace(/\.meta\.json$/, ".stderr");
    const why = Object.hasOwn(REASONS, String(meta.reason)) ? REASONS[meta.reason] : (existsSync(stderr) ? readFileSync(stderr, "utf8").trim().split("\n").at(-1) : "") || "(no stderr)";
    LOG.error(`FAILED ${basename(path)} ${meta.status}: ${why}`);
  }
  return Number(rows.some(([meta]) => meta.status !== "ok"));
}

// Rewrite the manifest whole, renamed into place: a reader never sees half of it.
export function update(out: string, fields: Dict): Dict {
  const path = join(out, "manifest.json");
  const manifest = { ...(existsSync(path) ? loadJson(path) : {}), ...fields };
  writeJson(path, manifest);
  return manifest;
}

// A run that did not reach its end: `interrupted` or `failed`, and never complete.
export function markStopped(out: string, status: string, fields: Dict = {}): void {
  const path = join(out, "manifest.json");
  if (existsSync(path) && loadJson(path).status === "running") update(out, { status, complete: false, ended: now(), ...fields });
}

// The CLI's version line, or null after 30 seconds. It runs in `scratch`, which is also Codex's home: never yours.
export async function cliVersion(agent: string, scratch: string, stop: Stop): Promise<string | null> {
  const env = { ...(process.env as Record<string, string>), ...(agent === "codex" ? { CODEX_HOME: scratch } : {}) };
  if (stop.isSet) return null;
  return supervised([cli(agent), "--version"], { cwd: scratch, env, stdio: ["ignore", "pipe", "ignore"] }, async (proc) => {
    let out = "";
    proc.stdout?.setEncoding("utf8").on("data", (chunk) => { out += chunk; });
    const closed = new Promise((resolve) => proc.once("close", resolve));
    let timer: ReturnType<typeof setTimeout>;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, 30_000); });
    try {
      const code = await Promise.race([Promise.all([exited(proc), closed]).then(([rc]) => rc), stop.signal, limit]);
      return code === 0 ? out.split("\n").find((line) => line.trim())?.trim() ?? null : null;
    } finally { clearTimeout(timer!); }
  });
}

// The checkout a run measures: --repo, else the first configured one that lists the plugin, else null.
export function measuredCheckout(plugin: string, repo?: string | null): string | null {
  if (repo) return mainCheckout(vs.checkout(expandUser(repo)));
  return pluginSource(plugin)?.[1] ?? null;
}

// <checkout>/.compound/.local/<plugin>/evals/<machine>, or compound's data folder with no checkout.
export function resultsRoot(plugin: string, create: boolean, checkout?: string | null): string {
  if (checkout) return privateDir(checkout, plugin, ["evals", machine()], create);
  const root = join(dataDir(true, undefined, create), "evals", safeName(plugin), machine());
  if (create) mkdirSync(root, { mode: 0o700, recursive: true });
  return root;
}

// The results folder of a run: a new one (start time, suite, random suffix), or the one of a given run id.
export function defaultOut(plugin: string, suite?: string | null, runId?: string | null, checkout?: string | null): string {
  checkout = checkout || measuredCheckout(plugin);
  if (runId) {
    const folder = join(resultsRoot(plugin, false, checkout), runId);
    if (!isDir(folder)) throw new Error(`No run ${runId} at ${folder}`);
    return folder;
  }
  const root = resultsRoot(plugin, true, checkout);
  const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");
  const folder = join(root, `${stamp}-${suite}-${randomBytes(2).toString("hex")}`);
  mkdirSync(folder, { mode: 0o700 });
  return folder;
}

const DESCRIPTION = "Run the same cases on several versions of a plugin, in several agents, and unwind every change to the user's folders on exit.";

const FLAGS: Flag[] = [
  { names: ["--plugin"], help: "the plugin under test" },
  { names: ["--versions", "--refs"], many: "extend", metavar: "NAME=SPEC", help: "ref:<git ref>, path:<plugin folder>, installed[:<id>] or none; space- or comma-separated" },
  { names: ["--cases"], help: "a cases file, or a suite name in the ATLAS_COMPOUND_CASES folder" },
  { names: ["--workspace"], help: "the folder the agents work on (optional)" },
  { names: ["--repo"], help: "the plugin's source checkout (default: the configured one)" },
  { names: ["--agents"], help: 'comma-separated (default: the agents an earlier start named; for a new run whose cases are all "private": false, claude,codex,grok)' },
  { names: ["--reps"], kind: "int", default: 2 },
  { names: ["--parallel"], kind: "int", default: 4 },
  { names: ["--out"], help: "results folder (default: the plugin's private evals/<machine>/<run-id>)" },
  { names: ["--resume"], metavar: "RUN_ID", help: "continue the run with this id in the default results folder" },
  { names: ["--only-cases"], help: "comma-separated case IDs" },
  { names: ["--split"], help: "run only the cases of this split" },
  { names: ["--skip-smoke"], kind: "bool" },
  { names: ["--smoke-skill"], help: "the skill the smoke check loads (default: the first one of the plugin)" },
  { names: ["--hide"], many: "extend", metavar: "WORKSPACE_PATH" },
  { names: ["--also-disable"], many: "append", metavar: "ID[,ID]", help: "other installed plugins to switch off for the run (name@marketplace)" },
  { names: ["--model"], many: "append", metavar: "AGENT=MODEL" },
  { names: ["--timeout"], kind: "float", default: 900 },
  { names: ["--retry-failed"], kind: "bool" },
  { names: ["--baseline"], help: "the version the others are compared with (default: the first)" },
  { names: ["--primary"], help: "the agent the verdict is for (default: the first)" },
  { names: ["--cleanup"], kind: "bool", help: "undo what an interrupted run left, then stop" },
];

export function argumentsOf(argv: string[]): Dict {
  const a = parseOrExit("run.ts", DESCRIPTION, argv, FLAGS, (p) => {
    if (!p.cleanup && !(p.plugin && (p.versions as string[]).length && p.cases)) throw new Usage("--plugin, --versions and --cases are required for a run");
    if (p.resume && (p.out || !p.plugin)) throw new Usage("--resume takes a run id of the default results folder: give --plugin, and no --out");
    if (!((p.reps as number) > 0 && (p.parallel as number) > 0 && (p.timeout as number) > 0)) throw new Usage("expected positive reps, parallel and timeout");
    if (p.agents !== null) {
      p.agents = [...new Set(String(p.agents).split(",").map(canonical))];
      if ((p.agents as string[]).some((agent) => !AGENTS.includes(agent))) throw new Usage("unknown agent");
    }
    p.models = Object.fromEntries((p.model as string[]).map((pair) => {
      const [agent, model] = [canonical(pair.split("=")[0]), pair.slice(pair.indexOf("=") + 1)];
      if (!pair.includes("=") || !AGENTS.includes(agent) || !model) throw new Usage("--model takes AGENT=MODEL");
      return [agent, model];
    }));
  });
  return {
    plugin: a.plugin, versionSpecs: a.versions, casesArg: a.cases, workspace: a.workspace, repo: a.repo, agents: a.agents, reps: a.reps,
    parallel: a.parallel, out: a.out, resume: a.resume, onlyCases: a.only_cases, split: a.split, skipSmoke: a.skip_smoke, smokeSkill: a.smoke_skill,
    hide: a.hide, alsoDisable: [...new Set((a.also_disable as string[]).flatMap((v) => v.split(",")).filter(Boolean))].sort(), models: a.models,
    timeout: a.timeout, retryFailed: a.retry_failed, baseline: a.baseline, primary: a.primary ? canonical(a.primary as string) : null, cleanup: a.cleanup,
  };
}

// What can be said about --workspace and the results folder before anything is made.
function checkFolders(run: Dict, out: string | null, unresolved: { out: string; paths: string[] }[]): void {
  run.givenWorkspace = run.workspace ? resolve(expandUser(run.workspace)) : null;
  run.workspace = run.givenWorkspace ? realpathLoose(run.givenWorkspace) : null;
  if (!run.workspace) return;
  if (!isDir(run.workspace)) throw new Error(`No workspace folder at ${run.givenWorkspace}`);
  if (inside(out ?? resultsRoot(run.plugin, false, measuredCheckout(run.plugin, run.repo)), run.workspace))
    throw new Error("Keep the results folder outside the workspace: pass --out (the agents must not find earlier results)");
  if (unresolved.some((item) => item.paths.some((path) => inside(path, run.workspace) || inside(run.workspace, path))))
    throw new Error("An interrupted run still holds files of this workspace in its hidden folder: run --cleanup and resolve what it reports, then start again");
}

// Read the cases file once and settle what the run is, creating nothing: a refused command leaves nothing.
function planRun(run: Dict, out: string | null): void {
  run.spec = loadSuite(run.casesGiven);
  ready(run.spec, run.workspace ?? null); // a suite its scorer cannot score stops before any trial
  run.casesPath = realpathLoose(run.casesGiven);
  run.specs = vs.parseSpecs(run.versionSpecs);
  if (run.baseline && !run.specs.has(run.baseline)) throw new Error(`--baseline names no version: ${run.baseline}`);
  let cases: Dict[] = run.spec.cases;
  const ids = cases.map((c) => c.id as string);
  if (new Set([...run.specs.keys()].flatMap((v) => ids.map((i) => `${v}-${i}`))).size !== run.specs.size * ids.length) throw new Error("Version and case names produce duplicate run filenames");
  if (run.onlyCases) {
    const wanted = String(run.onlyCases).split(",");
    const unknown = wanted.filter((id) => !ids.includes(id));
    if (unknown.length) throw new Error(`Unknown cases: ${unknown.join(", ")}`);
    cases = cases.filter((c) => wanted.includes(c.id));
  }
  if (run.split) cases = cases.filter((c) => c.split === run.split);
  if (!cases.length) throw new Error("No case left to run");
  run.cases = cases;
  if (!run.agents) {
    // Each agent gets every case's prompt: the providers a private case goes to are named by the
    // user (--agents) or were named by an earlier start of this very run.
    const recorded = out ? join(out, "manifest.json") : null;
    const earlier = recorded && isFile(recorded) ? Object.keys(loadJson(recorded).agents ?? {}) : [];
    const secret = cases.filter((c) => c.private !== false).length;
    if (earlier.length) run.agents = earlier;
    else if (secret)
      throw new Error(`${secret} of the cases to run ${secret === 1 ? "is" : "are"} not marked "private": false, and each agent sends every prompt to its provider: name the agents with --agents (for example --agents claude)`);
    else run.agents = ["claude", "codex", "grok"];
  }
  for (const c of cases) assemble(run.spec, c, run.workspace ?? null); // a suite that names {workspace} needs one
  run.env = Object.fromEntries(Object.entries(run.spec.env as Dict).map(([key, value]) => [key, fill(value, run.workspace ?? null)]));
  run.sourceRepo = run.repo ? vs.checkout(expandUser(run.repo)) : (pluginSource(run.plugin)?.[1] ?? null);
  run.checkout = measuredCheckout(run.plugin, run.repo);
  if (run.workspace) {
    // A cases file inside the workspace: its folder is hidden too.
    for (const [file, root] of [[resolve(run.casesGiven), run.givenWorkspace], [run.casesPath, run.workspace]] as [string, string][]) {
      if (!inside(file, root)) continue;
      const folder = relative(root, dirname(file));
      if (!folder) throw new Error("Keep the cases file in a subfolder; hiding its parent would hide the whole workspace");
      run.hide.push(folder);
    }
  } else if (run.hide.length) throw new Error("--hide names paths inside --workspace: give one");
  run.hide = [...new Set(run.hide as string[])].sort();
  run.codexSource = realpathLoose(expandUser(process.env.CODEX_HOME || join(home(), ".codex")));
  run.codexText = isFile(join(run.codexSource, "config.toml")) ? readFileSync(join(run.codexSource, "config.toml"), "utf8") : "";
  const deps: string[] = run.spec.dependencies;
  if (deps.includes(run.plugin)) throw new Error(`\`dependencies\` names the plugin under test, ${run.plugin}`);
  if (deps.length && run.agents.includes("claude") && !pluginDirs) throw new Error("Claude Code gets the dependencies from atlas-agents 1.1.2 or later: update atlas-agents");
  if (deps.length && run.sourceRepo === null) throw new Error(`No source checkout for the dependencies ${deps.join(", ")}: they are exported from HEAD of --repo or, by default, from HEAD of the first ATLAS_COMPOUND_REPO checkout that lists ${run.plugin}. Pass --repo, or add a checkout that lists ${run.plugin} to ATLAS_COMPOUND_REPO`);
  // The installed copies of a dependency are off too: every arm gets the run's own copy and no other.
  run.off = vs.disabledIds(run.plugin, run.codexText, [...run.alsoDisable, ...deps.flatMap((dep) => vs.disabledIds(dep, run.codexText))]);
  if (run.agents.includes("codex")) codexEnv(codexConfig(run.codexText, run.off), { ...run.env, ATLAS_CONFIG: "/atlas.env" }); // a config this harness cannot edit stops the run here
  run.grokSource = realpathLoose(expandUser(process.env.GROK_HOME || join(home(), ".grok")));
  const grok = join(run.grokSource, "config.toml");
  run.grokText = run.agents.includes("grok") && isFile(grok) ? readFileSync(grok, "utf8") : "";
  if (run.agents.includes("grok")) grokConfig(run.grokText, grokNames(run.plugin, run.off, deps)); // a config this harness cannot edit stops the run here
  run.settings = claudeSettings(run.off);
  run.machine = machine();
  run.effective = Object.fromEntries(run.agents.map((a: string) => [a, run.models[a] || DEFAULT_MODEL[a] || (a === "codex" ? Bun.TOML.parse(run.codexText).model : null) || "default"]));
}

const FIXED: [string, string][] = [
  ["harness", "the harness version"], ["plugin", "the plugin"], ["suite", "the suite"], ["machine", "the machine"], ["workspace", "the workspace"],
  ["cases_sha256", "the cases file"], ["case_ids", "the selected cases"], ["split", "the split"], ["reps", "the repeats"],
  ["hide", "the hidden paths"], ["also_disable", "the plugins switched off"], ["dependencies", "the dependencies"], ["programs", "the paths of the suite's tools"],
];

// Where the agents find each program of the suite's tools: the path its config key holds in the
// agents' config, for the scorer to know the program by its path, whatever it is named. Only a value
// that is an absolute path, with no space in it, is kept: any other value of a key stays out of the manifest.
export function programPaths(spec: Dict, written: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(toolkit(spec.tools ?? {}).programs).flatMap(([name, key]) => {
    const path = key && written[key] ? expandUser(written[key]) : "";
    return /^\/\S+$/.test(path) ? [[name, path]] : [];
  }));
}

// A results folder holds one experiment: a later start may add an agent, and change nothing else.
function sameSetup(old: Dict, fixed: Dict, recorded: Dict, described: Dict): void {
  const refuse = (what: string) => {
    throw new Error(`This results folder holds a run with another setup (${what} changed): use a fresh results folder`);
  };
  for (const [key, what] of FIXED) if (!same(old[key], fixed[key])) refuse(what);
  const shape = (versions: Dict) => Object.entries(versions).map(([n, v]) => [n, v.kind ?? null, v.commit ?? null, v.tree_sha256 ?? null]);
  if (!same(shape(old.versions ?? {}), shape(recorded))) refuse("the versions");
  for (const [agent, now_] of Object.entries(described)) {
    const before = old.agents?.[agent];
    if (before && !same(before.model, now_.model)) refuse(`the model of ${agent}`);
    if (before && !same(before.cli, now_.cli)) refuse(`the CLI version of ${agent}`);
  }
}

async function execute(run: Dict, work: string, stop: Stop): Promise<number> {
  run.work = work;
  const kept = [run.out, run.casesPath, ...(run.workspace ? run.hide.map((h: string) => join(run.workspace, h)) : [])];
  // In the order given: a JavaScript object would put a version named like a number first.
  const versions = new Map<string, Dict>([...(run.specs as Map<string, Dict>)].map(([name, spec]) => [name, vs.resolve(spec, run.plugin, run.sourceRepo, join(work, "versions", name), kept)]));
  run.versions = versions;
  const digests: Dict = (run.digests = Object.fromEntries([...versions].map(([name, v]) => [name, vs.treeDigest(v.folder)])));
  run.skillDigests = Object.fromEntries([...versions].map(([name, v]) => [name, Object.fromEntries(skillsOf(v.folder).map(([skill, path]) => [skill, vs.treeDigest(path)]))]));
  const recorded = Object.fromEntries([...versions].map(([name, v]) => [name, { ...vs.recorded(v), tree_sha256: digests[name] }]));
  // Each dependency once, from the source checkout's HEAD, for every version: only the plugin under test differs.
  run.deps = new Map((run.spec.dependencies as string[]).map((dep) => {
    const d = vs.resolve({ kind: "ref", ref: "HEAD" }, dep, run.sourceRepo, join(work, "dependencies", dep));
    return [dep, { folder: d.folder, commit: d.commit, tree_sha256: vs.treeDigest(d.folder), skills: Object.fromEntries(skillsOf(d.folder).map(([skill, path]) => [skill, vs.treeDigest(path)])) }];
  }));
  const depSkills = [...run.deps.values()].flatMap((d: Dict) => Object.keys(d.skills));
  const clash = [...versions.values()].flatMap((v) => skillsOf(v.folder).map(([skill]) => skill)).filter((skill) => depSkills.includes(skill));
  if (new Set(depSkills).size !== depSkills.length || clash.length) throw new Error(`Two plugins of the run have a skill of the same name: ${[...new Set(clash)].join(", ") || "between the dependencies"}`);
  const found = new Map<string, string[]>([...versions].filter(([, v]) => v.folder).map(([name, v]) => [name, skillsOf(v.folder).map(([skill]) => skill)]));
  const bare = [...found].filter(([, skills]) => !skills.length).map(([name]) => name).sort();
  const skillsOnly = run.agents.some((a: string) => SKILLS_ONLY.includes(a));
  if (bare.length && skillsOnly)
    throw new Error(`${run.plugin} has no skill in version ${bare.join(", ")}. Codex, Grok and Antigravity load a plugin's skills and nothing else of it, so they cannot measure this plugin: run it with --agents claude`);
  if (!run.skipSmoke) {
    run.smokeSkill ||= [...found.values()].find((skills) => skills.length)?.[0] ?? null;
    for (const [name, skills] of found) if (run.smokeSkill && !skills.includes(run.smokeSkill)) throw new Error(`Version ${name} has no skill named ${run.smokeSkill}: pass --smoke-skill`);
    if (!run.smokeSkill && skillsOnly) throw new Error("No version has a skill to check: pass --smoke-skill, or --skip-smoke");
  }
  // A copy of one of the plugin's skills in a user-scope skill folder loads in every arm, whatever
  // this run switches off.
  const copies: Dict[] = vs.userCopies(new Set([...found.values()].flat().concat(depSkills)), [
    ...(run.agents.includes("grok") ? vs.grokRoots(run.grokText) : []),
    ...(run.agents.includes("antigravity") ? vs.antigravityRoots() : []),
  ]);
  for (const copy of copies) LOG.warning(`${copy.folder} holds a copy of ${copy.skills.join(", ")}: it loads in every arm, so the isolation gate will fail. Move it away for the run.`);

  const path = join(run.out, "manifest.json");
  const old: Dict = existsSync(path) ? loadJson(path) : {};
  const scratch = mkdtempSync(join(work, "probe-"));
  const described: Dict = {};
  for (const a of run.agents) described[a] = { cli: await cliVersion(a, scratch, stop), model: run.effective[a] };
  erase(scratch);
  checkInterrupt(); // a version line cut short by a stop is never recorded
  const fixed = {
    harness: HARNESS, plugin: run.plugin, suite: run.spec.suite, machine: run.machine, workspace: run.workspace ?? null, cases_sha256: run.spec.sha256,
    case_ids: run.cases.map((c: Dict) => c.id), split: run.split ?? null, reps: run.reps, hide: run.hide, also_disable: run.alsoDisable,
    dependencies: run.deps.size ? Object.fromEntries([...run.deps].map(([dep, d]: [string, Dict]) => [dep, { commit: d.commit, tree_sha256: d.tree_sha256 }])) : null,
    programs: programPaths(run.spec, runConfig(run.spec, run.workspace, join(work, "atlas.env"))),
  };
  let checkout: string | null = run.checkout ?? null;
  if (Object.keys(old).length) {
    // A run belongs to the checkout it first measured: its results stay there and nowhere else.
    const before = old.checkout ?? null;
    if ("checkout" in old && (before && realpathLoose(before)) !== (run.checkout && realpathLoose(run.checkout)))
      throw new Error(`This results folder holds a run of another checkout (${before || "none"}): resume it with ${before ? `--repo ${before}` : "no --repo and no configured checkout that lists the plugin"}, or use a fresh results folder`);
    checkout = before;
    sameSetup(old, fixed, recorded, described);
  }
  run.baseline = run.baseline || old.baseline || [...run.specs.keys()][0];
  const agents: Dict = { ...(old.agents ?? {}), ...described };
  run.primary = run.primary || old.primary || run.agents[0];
  if (!(run.primary in agents)) throw new Error("--primary names an agent that is not in this run");
  // The plan: the exact trials of this experiment, fixed before the first one starts.
  run.plan = planned(run);
  // A version whose copy changed during an earlier start has no trial that counts: they all run
  // again, those of agents this start does not resume too. The markers go first, so a kill from here
  // on leaves them pending.
  for (const [agent, name, c, rep] of [...(old.plan ?? []), ...run.plan]) {
    if ((old.versions_changed ?? []).includes(name)) rmSync(metaPath(run.out, [agent, name, c, rep]), { force: true });
  }
  const plan = [...(old.plan ?? []).filter((key: Dict) => !run.agents.includes(key[0])), ...run.plan];
  for (const folder of ["raw/smoke", "raw/runs", "derived"]) mkdirSync(join(run.out, folder), { recursive: true });
  const started = old.started || now();
  const before: Dict[] = old.user_skill_copies ?? [];
  update(run.out, {
    run_id: basename(run.out), scorer: run.spec.scorer, status: "running", complete: false, started,
    ended: null, error: null, versions: recorded, baseline: run.baseline, primary: run.primary, agents, cases: run.cases.length, plan,
    planned: plan.length, cases_path: run.casesPath, disabled: run.off, work, counts: counts(run.out, plan), checkout,
    user_skill_copies: [...before, ...copies.filter((c) => !before.some((b) => same(b, c)))], versions_changed: null, cases_sha256_end: null, ...fixed,
  });

  // One Grok config for every version, from the text the copy scan read; the names the copies' manifests give are off too.
  const folders = [...versions.values(), ...run.deps.values()].map((v: Dict) => v.folder);
  const grokText = run.agents.includes("grok") ? grokConfig(run.grokText, grokNames(run.plugin, run.off, [...run.deps.keys()], folders)) : "";
  for (const [name, version] of versions) prepareVersion(work, name, version, run.agents, run.codexSource, run.grokSource, run.off, grokText, [...run.deps.values()].map((d: Dict) => d.folder), run.env);
  if (run.hide.length) {
    LOG.info(`Holding ${run.hide.join(", ")} of the workspace in ${join(run.out, "hidden")} until the run ends. If the run is killed, \`--cleanup\` puts them back.`);
    hidePaths(run.workspace, run.out, run.hide);
  }
  const smoke = await jobs(run, stop);
  const changed = [...versions].filter(([name, v]) => vs.treeDigest(v.folder) !== digests[name]).map(([name]) => name).sort();
  // Put everything back before scoring: the cases file may be among the hidden paths.
  if (restoreHidden(run.out).length) throw new Error("Cleanup incomplete; resolve the reported conflict and run --cleanup");
  const seen: Record<string, Set<string>> = {};
  for (const key of plan) {
    const meta = metaPath(run.out, key);
    const model = existsSync(meta) ? loadJson(meta).model : null;
    if (model) (seen[key[0]] ??= new Set()).add(model);
  }
  for (const [agent, models] of Object.entries(seen)) agents[agent].model_id = [...models].sort().join(", "); // what the CLI's own stream names
  // The end-of-run verification: without these two fields the run is never complete.
  update(run.out, { counts: counts(run.out, plan), versions_changed: changed, agents, cases_sha256_end: createHash("sha256").update(readFileSync(run.casesPath)).digest("hex") });
  await finish(run.out, { final: true });
  LOG.info(`Report: ${join(run.out, "report.md")}`);
  for (const line of loadJson(path).verdicts ?? []) LOG.info(`Verdict: ${line.label} for ${line.version} against ${line.baseline} (${line.agent})`);
  return summary(run, smoke);
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

// Hold the results folder `out` for one run: its lock and the signals that stop it. However it ends,
// the sign-in copies go, then the hidden paths come back, then the work area goes; a path whose place
// was taken keeps the work area's marker, so a later --cleanup finds the run. A claimed run that did
// not end is marked so.
export async function holdRun(out: string, body: (stop: Stop, claimWork: () => string) => Promise<number>): Promise<number> {
  const lock = openSync(join(out, ".lock"), "a");
  if (flock(lock, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(lock);
    throw new Error(`another run is using ${out}`);
  }
  const stop = new Stop();
  const onSignal = () => {
    interrupted = true;
    stop.set();
  };
  let work: string | undefined;
  let claimed: Held | undefined;
  try {
    for (const sig of SIGNALS) process.on(sig, onSignal);
    await stopJobs(workDir(out)); // the previous owner may have died between sweep and locking the results
    return await body(stop, () => {
      work = workDir(out);
      claimed = claim(work, out);
      return work;
    });
  } catch (error) {
    if (work && (error instanceof Interrupted || interrupted)) {
      markStopped(out, "interrupted");
      throw new Interrupted("interrupted");
    }
    if (work) markStopped(out, "failed", { error: redact(`${(error as Error).name}: ${(error as Error).message}`, false) });
    throw error;
  } finally {
    for (const sig of SIGNALS) process.off(sig, onSignal).on(sig, () => {});
    // As sweep does: the sign-in copies go first, and the marker `out` stays until every hidden path is back.
    if (work && isDir(work)) await stopJobs(work);
    if (work && isDir(work)) for (const item of readdirSync(work)) if (item !== ".lock" && item !== "out") erase(join(work, item));
    waiting = restoreHidden(out).length;
    if (work && !waiting) erase(work);
    claimed?.close();
    closeSync(lock);
  }
}

export async function main(argv: string[]): Promise<number> {
  const args = argumentsOf(argv);
  process.umask(0o077); // transcripts hold what the agents read
  // First, before any path of this run is looked up: a killed run may hold the very cases file.
  const unresolved = await sweep();
  if (args.cleanup && !(args.out || args.resume)) {
    if (unresolved.length) LOG.error(`${unresolved.length} interrupted run${unresolved.length === 1 ? "" : "s"} could not be cleaned up: see above`);
    return unresolved.length ? 1 : 0;
  }
  let out: string | null = args.out ? realpathLoose(expandUser(args.out)) : args.resume ? defaultOut(args.plugin, null, args.resume, measuredCheckout(args.plugin, args.repo)) : null;
  let plannedBefore = false;
  if (args.cleanup) {
    if (!out || !isFile(join(out, "manifest.json"))) throw new Error(`${out} is not a results folder of this harness: nothing to clean up`);
  } else {
    checkFolders(args, out, unresolved);
    if (out === null || !existsSync(out)) {
      // A new folder has nothing to recover: check the whole command before making it.
      args.casesGiven = findCases(args.casesArg);
      planRun(args, out);
      plannedBefore = true;
      out = out ?? defaultOut(args.plugin, args.spec.suite, null, args.checkout);
      mkdirSync(out, { mode: 0o700, recursive: true });
    }
  }
  args.out = out;
  chmodSync(out, 0o700);
  logTo(join(out, "progress.log"));
  try {
    return await holdRun(out, async (stop, claimWork) => {
      if (restoreHidden(args.out).length) return 1; // this folder's own earlier run, if it was killed
      markStopped(args.out, "interrupted");
      if (args.cleanup) return 0;
      const work = claimWork();
      if (!plannedBefore) {
        args.casesGiven = findCases(args.casesArg);
        planRun(args, args.out);
      }
      return execute(args, work, stop);
    });
  } finally {
    logTo(undefined);
  }
}

export function runMain(entry: (argv: string[]) => Promise<number>): void {
  entry(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    const why = !(error instanceof Interrupted)
      ? (error as Error).message
      : waiting
        ? `interrupted; ${waiting} hidden path${waiting === 1 ? "" : "s"} could not be put back (see above): move away what took their place, then run --cleanup`
        : "interrupted; changes outside the results folder were undone";
    process.stderr.write(`Run stopped: ${why}\n`);
    process.exit(1);
  });
}

if (import.meta.main) runMain(main);
