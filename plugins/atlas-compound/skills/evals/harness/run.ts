// Run the same cases on several versions of a plugin, in several agents, and unwind every change to
// the user's folders on exit.
//
//   bun --no-env-file --config=/dev/null run.ts --plugin NAME --versions base=ref:origin/main new=path:FOLDER \
//       --cases CASES.json [--workspace FOLDER] [--agents claude,codex,grok,antigravity]
//
// Results go to the plugin's private folder, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`
// (git ignores it; see privateBase in ../../setup/tools/config.ts for when it is the state folder
// instead), or --out. The agents work in a private work area outside every checkout, removed when the
// run ends. A summary with no personal data goes to `<plugin folder>/.compound/evals/results/<run-id>.json`,
// for the user to commit with the change.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  dataDir,
  evalRoots,
  expandUser,
  gitEnv,
  home,
  machine,
  mainCheckout,
  pluginSource,
  privateDir,
  readKey,
  realpathLoose,
  safeName,
} from "../../setup/tools/config.ts";
import { flock, LOCK_EX, LOCK_NB } from "../../setup/tools/lock.ts";
import { parsePy } from "../../setup/tools/pyjson.ts";
import { redact } from "../../setup/tools/redact.ts";
import {
  AGENTS,
  type Call,
  agentEnv,
  artifact,
  canonical,
  claudeSettings,
  clean,
  command,
  DEFAULT_MODEL,
  evidence,
  HARNESS,
  isObject,
  isolation,
  loadJson,
  loadsSkill,
  now,
  parseLines,
  piece,
  publicId,
  SKILLS_ONLY,
  succeeded,
  TERMINAL,
  wholeMessages,
  writeJson,
} from "./agents.ts";
import { capture, exited, Stop, supervised, which, type Writer } from "./child.ts";
import { type Flag, parseOrExit, Usage } from "./flags.ts";
import { finish } from "./score.ts";
import { assemble, fill, findCases, loadSuite, ready } from "./suite.ts";
import * as vs from "./versions.ts";

export { capture, exited, startGroup, Stop, stopGroup, supervised } from "./child.ts";

// biome-ignore lint: manifests, specs and records are free-form JSON
type Dict = Record<string, any>;

// Ask the agent to load the skill and repeat the marker written into the version's copy of it
// (markSmoke): it can only have that value from the file it loaded.
export const SMOKE =
  'Load the skill named "{skill}" (with your skill tool if you have one, otherwise by reading its ' +
  "SKILL.md from your skill folders) and do nothing else: no searches, no other files. Its SKILL.md has " +
  'a line that starts with "Eval marker:". Reply with the value on that line and nothing else. If you ' +
  "have no skill with that name, reply with the single word NONE.";
// A plugin with no skill (commands, hooks, agents): nothing to load by name, so the check is that
// the session ends, and the evidence is the plugin list Claude Code prints.
export const READY = "Reply with the single word READY and do nothing else: no tools, no files.";

// --- messages ---------------------------------------------------------------------------------

let progress: number | undefined;

function say(text: string): void {
  process.stderr.write(`${text}\n`);
  if (progress !== undefined) writeSync(progress, `${text}\n`);
}

// What the run says, on stderr and, once the results folder is known, in its progress.log.
export const LOG = {
  info: (text: string) => say(text),
  warning: (text: string) => say(text),
  error: (text: string) => say(text),
};

export function logTo(path: string | undefined): void {
  if (progress !== undefined) closeSync(progress);
  progress = path === undefined ? undefined : openSync(path, "a");
}

// --- small helpers ----------------------------------------------------------------------------

function lexists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Python's Path(name).parts for a relative name: empty parts and `.` dropped, `..` kept.
function parts(name: string): string[] {
  return name.split("/").filter((p) => p && p !== ".");
}

// Path order as Python sorts paths: part by part.
function byParts(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x.length - y.length;
}

export function isRelativeTo(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);
}

function overlaps(a: string, b: string): boolean {
  return isRelativeTo(a, b) || isRelativeTo(b, a);
}

// Python's str.splitlines().
function splitlines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

// Python's shlex.quote().
function shellQuote(value: string): string {
  if (!value) return "''";
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'"'"'`)}'`;
}

// json.dumps with Python's default separators and ASCII escapes, for a value written into TOML.
function pyJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pyJson).join(", ")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).map(([k, v]) => `${pyJson(k)}: ${pyJson(v)}`).join(", ")}}`;
  return JSON.stringify(value ?? null).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// Python's == on JSON values: dicts compare without regard to key order, a missing key is None.
function same(a: unknown, b: unknown): boolean {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const [x, y] = [a as Dict, b as Dict];
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    return [...keys].every((k) => k in x && k in y && same(x[k], y[k]));
  }
  return a === b;
}

function entries<T>(map: Map<string, T> | Record<string, T> | null | undefined): [string, T][] {
  if (!map) return [];
  return map instanceof Map ? [...map] : Object.entries(map);
}

// The skills of a version's folder (none for the no-plugin arm), in name order.
function skillsOf(folder: string | null | undefined): [string, string][] {
  return folder ? entries(vs.skills(folder) as Map<string, string> | Record<string, string>) : [];
}

// Move a file or folder, across file systems too (shutil.move).
function move(src: string, dst: string): void {
  try {
    renameSync(src, dst);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(src, dst, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    rmSync(src, { recursive: true, force: true });
  }
}

export type Held = { close(): void };

function held(fd: number): Held {
  let open = true;
  return {
    close() {
      if (open) closeSync(fd);
      open = false;
    },
  };
}

// --- the agents' homes and configs ------------------------------------------------------------

// Where the table with this header path starts, where its body starts and where it ends. Headers
// are read as TOML, so quoted keys survive a CLI rewrite.
export function tableSpan(text: string, ...path: string[]): [number, number, number] | undefined {
  let want: Dict = {};
  for (const key of [...path].reverse()) want = { [key]: want };
  const headers: [number, number][] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    const end = Math.min(at + line.length + 1, text.length);
    if (/^[ \t]*\[[^\n]*?\][ \t]*(?:#[^\n]*)?\r?$/.test(line)) headers.push([at, end]);
    at = end;
  }
  for (const [i, [start, end]] of headers.entries()) {
    let parsed: unknown;
    try {
      parsed = Bun.TOML.parse(text.slice(start, end));
    } catch {
      continue;
    }
    if (same(parsed, want)) return [start, end, i + 1 < headers.length ? headers[i + 1][0] : text.length];
  }
  return undefined;
}

// The Codex config with every one of these plugin ids switched off, the rest as it was.
export function codexConfig(text: string, ids: string[]): string {
  for (const plugin of ids) {
    const header = `[plugins.${JSON.stringify(plugin)}]\n`;
    const span = tableSpan(text, "plugins", plugin);
    if (!span) {
      text = `${text.trim() ? `${text.replace(/\n+$/, "")}\n` : ""}${header}enabled = false\n`;
      continue;
    }
    const [, start, end] = span;
    let switched = 0;
    let body = text.slice(start, end).replace(/^([ \t]*(?:enabled|"enabled"|'enabled')[ \t]*=[ \t]*)(?:true|false)\b/gm, (_, lead: string) => {
      switched++;
      return `${lead}false`;
    });
    if (!switched) body = `enabled = false\n${body}`;
    text = `${text.slice(0, start).replace(/\n+$/, "")}\n${body}${text.slice(end)}`;
  }
  return text;
}

// A Codex home for one version: the user's config with the plugins switched off, a copy of the
// credentials (deleted first on every cleanup) and the user's instructions. `bare` is the judge's
// home: the credentials and nothing else, so no plugin, MCP server or instruction loads.
export function prepareCodex(source: string, dest: string, ids: string[], bare = false): void {
  mkdirSync(dest, { mode: 0o700 });
  const config = join(source, "config.toml");
  const text = bare ? "" : codexConfig(existsSync(config) ? readFileSync(config, "utf8") : "", ids);
  writeFileSync(join(dest, "config.toml"), text);
  if (isFile(join(source, "auth.json"))) {
    copyFileSync(join(source, "auth.json"), join(dest, "auth.json"));
    chmodSync(join(dest, "auth.json"), 0o600);
  }
  // A copy: a write through it never reaches yours.
  if (isFile(join(source, "AGENTS.md")) && !bare) copyFileSync(join(source, "AGENTS.md"), join(dest, "AGENTS.md"));
}

// The user's Grok config with these plugin names added to `[plugins] disabled`, the rest as it was.
export function grokConfig(text: string, names: string[]): string {
  const span = tableSpan(text, "plugins");
  if (!span) return `${text.trim() ? `${text.replace(/\n+$/, "")}\n\n` : ""}[plugins]\ndisabled = ${pyJson([...names].sort())}\n`;
  const [, start, end] = span;
  const body = Bun.TOML.parse(text.slice(start, end)) as Dict;
  body.disabled = [...new Set([...((body.disabled as string[]) ?? []), ...names])].sort();
  return text.slice(0, start) + Object.entries(body).map(([k, v]) => `${pyJson(k)} = ${pyJson(v)}\n`).join("") + text.slice(end);
}

// A Grok home for one version: a copy of the sign-in file (deleted first on every cleanup), the
// user's config with the plugin names switched off, a trust file that trusts the version's test
// folder and nothing else, and a copy of the user's instructions. The user's own Grok home is never
// written. Each trial runs on a fresh copy of this one (freshHome).
export function prepareGrok(source: string, dest: string, folder: string, names: string[]): void {
  mkdirSync(dest, { mode: 0o700 });
  const config = join(source, "config.toml");
  writeFileSync(join(dest, "config.toml"), grokConfig(isFile(config) ? readFileSync(config, "utf8") : "", names));
  writeFileSync(join(dest, "trusted_folders.toml"), `[folders.${JSON.stringify(folder)}]\ntrusted = true\ndecided_at = ${Math.floor(Date.now() / 1000)}\n`);
  if (isFile(join(source, "auth.json"))) {
    copyFileSync(join(source, "auth.json"), join(dest, "auth.json"));
    chmodSync(join(dest, "auth.json"), 0o600);
  }
  if (isFile(join(source, "AGENTS.md"))) copyFileSync(join(source, "AGENTS.md"), join(dest, "AGENTS.md"));
}

// A writable home for one trial, copied from the version's prepared one (sign-in copy included),
// next to it in the work area: no trial sees another's sessions or settings. Its name matches the
// template's pattern, so every cleanup deletes it with the other copied credentials.
export function freshHome(template: string): string {
  const fresh = mkdtempSync(join(dirname(template), `${basename(template)}.`));
  cpSync(template, fresh, { recursive: true, dereference: true, force: true });
  return fresh;
}

export function erase(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

// --- the work area and its cleanup ------------------------------------------------------------

// The private work area of one results folder: outside every checkout and outside the results, so
// an agent that looks around its own folder finds no earlier run. The hash keeps two runs with the
// same id (two plugins started in the same minute) apart.
export function workDir(out: string): string {
  return join(workRoot(), `${basename(out)}-${createHash("sha256").update(out).digest("hex").slice(0, 8)}`);
}

// A relative XDG_CACHE_HOME is ignored, as the XDG spec says: it would follow the folder the run starts in.
export function workRoot(): string {
  const cache = process.env.XDG_CACHE_HOME;
  return join(cache?.startsWith("/") ? cache : join(home(), ".cache"), "atlas", "compound", "eval-work");
}

// Make the work area `work` of the results folder `out`, empty, and hold it: its `.lock` stays locked
// while the run lasts, and `out` names the results folder, so the next start can undo a run that was
// killed (sweep). Closing what it returns, or the end of the process, lets go.
export function claim(work: string, out: string): Held {
  erase(work);
  mkdirSync(work, { mode: 0o700, recursive: true });
  const fd = openSync(join(work, ".lock"), "w");
  flock(fd, LOCK_EX);
  writeFileSync(join(work, "out"), out);
  return held(fd);
}

// Undo what a killed run or scorer left: every work area whose lock is free (its process is gone)
// and that names its results folder. The sign-in copies go first, with everything else in the work
// area but its lock and `out` file; then the results folder's hidden paths are put back, its run is
// marked interrupted and the work area goes. A run that still holds hidden paths (restoreHidden
// kept both copies) keeps its lock and `out` file, for the next start to try again; it is returned
// with those paths.
export function sweep(): { out: string; paths: string[] }[] {
  const root = workRoot();
  const unresolved: { out: string; paths: string[] }[] = [];
  for (const name of isDir(root) ? readdirSync(root).sort() : []) {
    const work = join(root, name);
    if (!isFile(join(work, "out"))) continue;
    const fd = openSync(join(work, ".lock"), "a");
    try {
      if (flock(fd, LOCK_EX | LOCK_NB) !== 0) continue; // its run is still on
      for (const item of readdirSync(work)) if (item !== ".lock" && item !== "out") erase(join(work, item));
      const out = readFileSync(join(work, "out"), "utf8");
      let kept: Dict[] = [];
      if (isDir(out)) {
        LOG.warning(`Cleaning up an interrupted run in ${out}`);
        kept = restoreHidden(out);
        markStopped(out, "interrupted");
      }
      if (kept.length) unresolved.push({ out, paths: kept.map((e) => e.path) });
      else erase(work);
    } finally {
      closeSync(fd);
    }
  }
  return unresolved;
}

// Move paths of the workspace out of sight, into <out>/hidden/, each written down in
// <out>/hidden.json before it moves. Tracked files get git's skip-worktree bit meanwhile, so the
// workspace's repository shows no deletion. restoreHidden puts everything back.
export function hidePaths(workspace: string, out: string, paths: string[]): void {
  const unique = new Set<string>();
  for (const name of paths) {
    const rel = parts(name);
    if (name.startsWith("/") || rel.includes("..") || rel.includes(".git") || !rel.length) throw new Error(`Expected a path below the workspace: ${name}`);
    if (!lexists(join(workspace, ...rel))) throw new Error(`Missing path: ${join(workspace, ...rel)}`);
    unique.add(rel.join("/"));
  }
  const record = join(out, "hidden.json");
  const kept: Dict[] = existsSync(record) ? loadJson(record) : [];
  const inside = spawnSync("git", ["--no-optional-locks", "-C", workspace, "rev-parse", "--is-inside-work-tree"], { env: gitEnv(), stdio: "ignore" });
  for (const rel of [...unique].sort(byParts)) {
    const up = parts(rel);
    if (up.slice(0, -1).some((_, i) => unique.has(up.slice(0, i + 1).join("/")))) continue;
    const [src, saved] = [join(workspace, rel), join(out, "hidden", rel)];
    if (lexists(saved)) throw new Error(`Hidden copy already exists: ${saved}`);
    let files: string[] = [];
    if (inside.status === 0) {
      const listing = vs.git(workspace, "--literal-pathspecs", "ls-files", "-v", "-z", "--", rel);
      files = listing
        .split("\0")
        .filter((s: string) => s && s[0].toUpperCase() !== "S")
        .map((s: string) => s.slice(2));
    }
    kept.push({ path: src, saved, workspace, files });
    writeJson(record, kept);
    if (files.length) vs.git(workspace, "update-index", "--skip-worktree", "--", ...files);
    mkdirSync(dirname(saved), { recursive: true });
    move(src, saved);
  }
}

// Remove the empty folders below `folder`, deepest first, and the folder itself when it ends empty.
function pruneEmpty(folder: string): void {
  let names: string[];
  try {
    if (!lstatSync(folder).isDirectory()) return;
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) pruneEmpty(join(folder, name));
  try {
    rmdirSync(folder);
  } catch {}
}

// Put back what hidePaths moved out of sight for the results folder `out`, and undo the
// skip-worktree bits. A path whose place was taken meanwhile is not moved: both copies are kept, the
// user is told, and the entry waits in hidden.json for the next cleanup. Returns those entries.
export function restoreHidden(out: string): Dict[] {
  const record = join(out, "hidden.json");
  if (!existsSync(record)) return [];
  const kept: Dict[] = [];
  for (const entry of [...(loadJson(record) as Dict[])].reverse()) {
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

// --- the agents' config and each version's test folder ----------------------------------------

// Config values compared as folders when they look like paths.
function sameValue(a: string | undefined, b: string | undefined): boolean {
  const norm = (v: string) => (v.startsWith("/") || v.startsWith("~") ? realpathLoose(expandUser(v)) : v);
  return a !== undefined && b !== undefined && norm(a) === norm(b);
}

// The agents' own Atlas config file: the keys the suite asks for, with {workspace} filled in. A key
// in `config_inherit` is copied from the user's config only when that config already agrees with
// every `config` value (the user's own setup points at the same workspace): a search index belongs
// to one folder. One key at a time, never the whole file.
export function runConfig(spec: Dict, workspace: string | null | undefined, dest: string, path?: string): void {
  const wanted = Object.entries((spec.config ?? {}) as Dict).map(([key, value]) => [key, fill(String(value), workspace ?? null)] as [string, string]);
  const lines = wanted.map(([key, value]) => `${key}=${shellQuote(value)}`);
  if (wanted.length && wanted.every(([key, value]) => sameValue(readKey(key, true, path), value))) {
    for (const key of (spec.config_inherit ?? []) as string[]) {
      const value = readKey(key, true, path);
      if (value !== undefined) lines.push(`${key}=${shellQuote(value)}`);
    }
  }
  writeFileSync(dest, lines.map((line) => `${line}\n`).join(""));
}

// One test folder per version: a git repository of its own, the version's skills linked for Codex
// and Grok, and a home of its own for each of them: Codex with the installed ids switched off, Grok
// with the plugin's own name and the installed ids switched off and the test folder trusted. Each
// trial then works in a fresh subfolder of the test folder.
export function prepareVersion(work: string, name: string, version: Dict, agents: string[], codexSource: string, grokSource: string, off: string[], plugin: string): string {
  const folder = join(work, `home-${name}`);
  mkdirSync(folder);
  vs.git(folder, "init", "-q");
  for (const skills of [join(folder, ".agents/skills"), join(folder, ".grok/skills")]) {
    mkdirSync(skills, { recursive: true });
    for (const [skill, path] of skillsOf(version.folder)) symlinkSync(path, join(skills, skill));
  }
  if (agents.includes("codex")) prepareCodex(codexSource, join(work, `codexhome-${name}`), off);
  if (agents.includes("grok")) prepareGrok(grokSource, join(work, `grokhome-${name}`), folder, grokNames(plugin, off));
  return folder;
}

// Antigravity's workspace is its working folder, and the only thing the harness can point at the
// version under test: no home of its own (it signs in from your home), no plugin switch. The
// version's skills are copied into `.agents/skills` and the version itself into
// `.agents/plugins/<plugin>`: `agy` skips a skill that is a link to a folder outside the workspace.
// The copies sit in the trial's working folder, inside the run's work area, so they go with it.
// Returns the copied folders, relative to `cwd`, which the trial's file listing leaves out.
export function workspaceCopies(cwd: string, folder: string | null | undefined, plugin: string): string[] {
  const [skills, plugins] = [join(cwd, ".agents/skills"), join(cwd, ".agents/plugins")];
  mkdirSync(skills, { recursive: true });
  mkdirSync(plugins);
  const copied: string[] = [];
  if (folder) {
    for (const [skill, path] of skillsOf(folder)) {
      cpSync(path, join(skills, skill), { recursive: true, verbatimSymlinks: true });
      copied.push(`.agents/skills/${skill}`);
    }
    cpSync(folder, join(plugins, plugin), { recursive: true, verbatimSymlinks: true });
    copied.push(`.agents/plugins/${plugin}`);
  }
  return copied;
}

// Grok switches plugins off by name: the plugin's own, whatever is installed elsewhere, and the
// names of the other ids to switch off.
export function grokNames(plugin: string, off: string[]): string[] {
  return [...new Set([plugin, ...off.map((i) => i.split("@")[0])])].sort();
}

// --- smoke checks and trials ------------------------------------------------------------------

// The answer repeats the marker written into the version's copy of the skill. For the no-plugin arm
// (mark null) the check is the opposite: there is an answer, and no successful load of the skill.
export function smokeOk(answer: string, calls: Dict[], skill: string, mark: string | null | undefined): boolean {
  if (mark == null) return Boolean(answer.trim()) && !calls.some((c) => loadsSkill(c as Call, skill) && succeeded(c as Call));
  return answer.includes(mark);
}

export type Marked = { digests: Dict; skillDigests: Dict; files: Map<string, Buffer> };

// Write `Eval marker: <random hex>` after the front matter of the smoke skill's SKILL.md in each
// version's copy. The smoke trials are held to the marked hashes. Returns what unmarkSmoke needs.
export function markSmoke(run: Dict): Marked {
  const saved: Marked = { digests: run.digests, skillDigests: run.skillDigests, files: new Map() };
  run.markers = {};
  if (!run.smokeSkill) return saved;
  run.digests = { ...run.digests };
  run.skillDigests = Object.fromEntries(Object.entries(run.skillDigests as Dict).map(([k, v]) => [k, { ...v }]));
  for (const [name, version] of run.versions as Map<string, Dict>) {
    if (!version.folder) continue;
    const folder = new Map(skillsOf(version.folder)).get(run.smokeSkill) as string;
    const file = join(folder, "SKILL.md");
    const data = readFileSync(file);
    saved.files.set(file, data);
    const front = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(data.toString("latin1"));
    const at = front ? front[0].length : 0;
    run.markers[name] = randomBytes(8).toString("hex");
    writeFileSync(file, Buffer.concat([data.subarray(0, at), Buffer.from(`\nEval marker: ${run.markers[name]}\n\n`), data.subarray(at)]));
    run.digests[name] = vs.treeDigest(version.folder);
    run.skillDigests[name][run.smokeSkill] = vs.treeDigest(folder);
  }
  return saved;
}

// Put each marked SKILL.md back as it was, and the clean hashes with it.
export function unmarkSmoke(run: Dict, saved: Marked): void {
  run.digests = saved.digests;
  run.skillDigests = saved.skillDigests;
  for (const [path, data] of saved.files) writeFileSync(path, data);
}

// The files a trial left in its working folder, as paths relative to it, without the folders in
// `skip` (relative to it too).
export function snapshot(cwd: string, limit = 5000, skip: string[] = []): string[] {
  const found: string[] = [];
  const walk = (rel: string): boolean => {
    const folders: string[] = [];
    const files: string[] = [];
    for (const item of readdirSync(join(cwd, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${item.name}` : item.name;
      if (item.isDirectory()) folders.push(item.name);
      else if (item.isSymbolicLink() && isDir(join(cwd, path))) continue; // a linked folder is neither walked nor listed
      else files.push(item.name);
    }
    found.push(...files.sort().map((name) => (rel ? `${rel}/${name}` : name)));
    if (found.length >= limit) return false;
    for (const name of folders.sort()) {
      const path = rel ? `${rel}/${name}` : name;
      if (name === ".git" || skip.includes(path)) continue;
      if (!walk(path)) return false;
    }
    return true;
  };
  walk("");
  return found.slice(0, limit);
}

// A list of byte values (how Grok prints a command's output) is read as the text it encodes: when
// that text holds a credential, the list is kept as the redacted text instead.
function byteText(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (!value.length || !value.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) return value.map(byteText);
    const text = Buffer.from(value as number[]).toString("utf8");
    const kept = redact(text, false);
    return kept === text ? value : kept;
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, byteText(v)]));
  return value;
}

// One JSON line of a CLI's stream as it is kept: credentials redacted in every string and under every
// key named like one, back on one line. Null for a line that is not JSON.
export function jsonLine(line: string): string | null {
  if (!line.trim()) return null;
  try {
    return JSON.stringify(clean(byteText(JSON.parse(line))));
  } catch {
    return null;
  }
}

const breaks = (text: string) => text.split("\n").length - 1;
// The first and last lines of a private key block, as the rule of redact-rules.txt reads them.
const KEY = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;
const CONTEXT = 1024; // characters of the plain lines before a plain line that it is redacted with
// Whether a private key block is open after `text`, given whether one was open before it.
const keyOpen = (text: string, open: boolean): boolean => {
  for (const m of text.matchAll(KEY)) open = m[1] === "BEGIN";
  return open;
};

// A CLI's stream as it is kept, line by line (the stdout writer of capture). A JSON line goes through
// jsonLine. Any other line is redacted with the plain lines just before it and written as it comes,
// one line end per line, except a private key block printed over several lines: its lines are held
// from the first to the last (or to a JSON object, an event) and redacted as one text, so it goes
// whole, and it keeps as many line ends as it came with. So each line keeps its own time.
// A message the agent sends in pieces (Grok's text events, Antigravity's text deltas) is held from its
// first piece until it ends (the tool event that closes it, or the end of the stream) and then written
// whole in its first piece, the other pieces empty (wholeMessages): what reaches the file is the
// joined text, redacted as one.
export function streamWriter(agent: string): Writer {
  const root = { id: null as unknown }; // what piece() keeps of the stream so far
  let before = { id: null as unknown }; // the same, before the first held line
  const open = new Set<string>();
  let held: string[] = [];
  let block: string | null = null; // the lines of a private key block that is still open
  let inKey = false; // a private key block is open
  let earlier = ""; // the plain lines just before this one, as they came, up to CONTEXT characters
  // A plain line redacted with the lines before it, so a credential whose name is on an earlier line
  // goes too: the last line of the result, with the line's own end.
  const plain = (line: string): string => {
    const end = line.endsWith("\n") ? "\n" : "";
    const redacted = redact(earlier + line, false);
    const out = end && redacted.endsWith("\n") ? redacted.slice(0, -1) : redacted;
    earlier += line;
    if (earlier.length > CONTEXT) earlier = earlier.slice(earlier.indexOf("\n", earlier.length - CONTEXT) + 1);
    return out.slice(out.lastIndexOf("\n") + 1) + end;
  };
  // The block redacted, its lost line ends put back before the last line of the result, so that line
  // keeps the time of the block's last line. The block's own last line end stays at its end.
  const endBlock = (): string => {
    if (block === null) return "";
    const end = block.endsWith("\n") ? "\n" : "";
    const redacted = redact(block, false);
    const out = end && redacted.endsWith("\n") ? redacted.slice(0, -1) : redacted;
    const lost = "\n".repeat(Math.max(0, breaks(block) - end.length - breaks(out)));
    const at = out.lastIndexOf("\n") + 1;
    [block, inKey] = [null, false];
    return out.slice(0, at) + lost + out.slice(at) + end;
  };
  const write = (line: string): string => {
    // While a private key block is open, every line belongs to it but a JSON object (an event), which
    // ends it.
    const json = jsonLine(line.endsWith("\n") ? line.slice(0, -1) : line);
    if (json !== null && (block === null || json.startsWith("{"))) {
      earlier = "";
      return endBlock() + json + (line.endsWith("\n") ? "\n" : "");
    }
    inKey = keyOpen(line, inKey);
    if (block === null && !inKey) return plain(line);
    block = (block ?? "") + line;
    earlier = "";
    return inKey ? "" : endBlock();
  };
  const release = (): string => {
    const lines = held.map((line) => (line.endsWith("\n") ? line.slice(0, -1) : line));
    const whole = wholeMessages(agent, lines, before) ?? lines;
    const out = whole.map((line, n) => write(held[n].endsWith("\n") ? `${line}\n` : line)).join("");
    held = [];
    return out;
  };
  return {
    push(line: string): string {
      if (!held.length) before = { id: root.id };
      let event: unknown = null;
      try {
        event = parsePy(line);
      } catch {
        // Not JSON: no piece.
      }
      const found = isObject(event) ? piece(canonical(agent), event, root) : null;
      if (found?.tool) open.delete(found.message);
      else if (found) open.add(found.message);
      if (!held.length && !open.size) return write(line);
      held.push(line);
      return open.size ? "" : release();
    },
    end: () => release() + endBlock(),
  };
}

// One agent run in a fresh working folder of its own, below the version's test folder.
export async function trial(
  run: Dict,
  base: string,
  agent: string,
  name: string,
  caseId: string | null,
  rep: number,
  prompt: string,
  stop: Stop,
  files?: Record<string, string>,
  skill?: string | null,
): Promise<[Dict, Dict]> {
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
    if (agent === "codex") {
      fresh = freshHome(join(run.work, `codexhome-${name}`));
      env.CODEX_HOME = fresh;
    }
    if (agent === "grok") {
      fresh = freshHome(join(run.work, `grokhome-${name}`));
      env.GROK_HOME = fresh;
    }
    const copied = agent === "antigravity" ? workspaceCopies(cwd, version.folder, run.plugin) : [];
    // What this trial is handed, and the hashes it must still have when it ends: the version's
    // copy, or for Antigravity the copies in its own working folder.
    const used = new Map<string, string>(
      agent === "antigravity"
        ? copied.map((rel) => [join(cwd, rel), rel.startsWith(".agents/plugins/") ? run.digests[name] : run.skillDigests[name][basename(rel)]])
        : version.folder
          ? [[version.folder, run.digests[name]]]
          : [],
    );
    const argv = command(agent, prompt, cwd, version.folder, run.workspace, run.models[agent], run.settings);
    LOG.info(`Starting ${basename(base)}`);
    meta = { agent, version: name, case: caseId, rep, started: now(), machine: run.machine };
    const { lines, offsets, ...captured } = await capture(argv, cwd, env, base, run.timeout, stop, streamWriter(agent));
    Object.assign(meta, captured);
    // The record is parsed from the lines as they came, with each message sent in pieces joined
    // before it is redacted, as the stream file keeps it.
    record = parseLines(agent, lines, offsets);
    meta.model = record.model || run.effective[agent];
    if (stop.isSet && meta.status === "timeout" && meta.secs < run.timeout) {
      // Cut by the run's own stop, not by its time limit: this trial has no result.
      LOG.info(`STOPPED ${basename(base)}`);
      return [{ ...meta, status: "stopped" }, record];
    }
    writeJson(artifact(base, ".record.json"), record);
    writeJson(artifact(base, ".files.json"), clean(snapshot(cwd, 5000, copied)));
    meta.isolated = isolation(agent, record, run.plugin, version.folder, run.off);
    // Checked before the marker is written: a result stands only with the version it was run on.
    meta.tree_ok = [...used].every(([folder, digest]) => vs.treeDigest(folder) === digest);
    if (meta.status === "ok" && !meta.tree_ok) Object.assign(meta, { status: "error", reason: "changed" });
    else if (meta.status === "ok" && !record.session_ok) {
      // Exit code 0 is no result: the stream must show that the session reached its end.
      Object.assign(meta, { status: "error", reason: "session" });
    } else if (meta.status === "ok" && meta.isolated === false) Object.assign(meta, { status: "error", reason: "isolation" });
    else if (
      caseId === null &&
      meta.status === "ok" &&
      !(skill ? smokeOk(record.answer, record.calls, skill, run.markers?.[name]) : meta.isolated === true && Boolean(String(record.answer).trim()))
    )
      Object.assign(meta, { status: "error", reason: "smoke" });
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

// The status a trial's marker records; null when there is none, it cannot be read or it is not a
// terminal status (the trial is then pending, and runs again).
export function marker(path: string): string | null {
  try {
    const status = loadJson(path)?.status;
    return (TERMINAL as readonly unknown[]).includes(status) ? status : null;
  } catch {
    return null;
  }
}

export function counts(out: string, plan: [string, string, string, number][]): Dict {
  const done: Dict = {};
  for (const [agent, name, c, rep] of plan) {
    const status = marker(join(out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`));
    if (status) done[status] = (done[status] ?? 0) + 1;
  }
  return done;
}

// Set by SIGINT, SIGTERM or SIGHUP: the run stops at its next step and undoes what it changed.
let interrupted = false;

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
  const earlier = (loadJson(join(run.out, "manifest.json")).smoke as Dict) ?? {};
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
        // file listing, or without the check that its version was unchanged at its end, is run
        // again, like a trial that never ran.
        if (
          (previous === "ok" && evidence(base) != null && loadJson(path).tree_ok === true) ||
          (previous !== null && previous !== "ok" && previous !== "skipped" && !run.retryFailed)
        )
          continue;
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

const REASONS: Record<string, string> = {
  session: "the stream never showed the end of the session",
  changed: "the copy of the version the trial was handed changed during the trial",
  isolation: "the CLI loaded another copy of the plugin, or a switched-off one",
  smoke: "the smoke check found no load of the skill from the version under test (see SMOKE FAILED above)",
};

function summary(run: Dict, smoke: Set<string>): number {
  const runs = join(run.out, "raw", "runs");
  const rows: [Dict, string][] = readdirSync(runs)
    .filter((n) => n.endsWith(".meta.json"))
    .sort()
    .map((n) => [loadJson(join(runs, n)), join(runs, n)]);
  LOG.info("Agent / version | ok | timeout | error | quota | skipped | smoke failed");
  for (const agent of run.agents) {
    for (const name of run.versions.keys()) {
      const tally: Dict = {};
      for (const [m] of rows) if (m.agent === agent && m.version === name) tally[m.status] = (tally[m.status] ?? 0) + 1;
      const n = (s: string) => tally[s] ?? 0;
      LOG.info(`${agent} / ${name} | ${n("ok")} | ${n("timeout")} | ${n("error")} | ${n("quota")} | ${n("skipped")} | ${smoke.has(`${agent}/${name}`) ? "YES" : "-"}`);
    }
  }
  const order = (key: string) => key.split("/") as [string, string];
  for (const key of [...smoke].sort((a, b) => (order(a)[0] === order(b)[0] ? (order(a)[1] < order(b)[1] ? -1 : 1) : order(a)[0] < order(b)[0] ? -1 : 1))) {
    const [agent, name] = order(key);
    const path = join(run.out, "raw", "smoke", `${agent}-${name}.meta.json`);
    rows.push([loadJson(path), path]);
  }
  let failed = false;
  for (const [meta, path] of rows) {
    if (meta.status === "ok") continue;
    failed = true;
    if (meta.status === "skipped") continue;
    let why: string;
    if (Object.hasOwn(REASONS, String(meta.reason))) {
      // The agent ended well and a check of its result failed: its stderr (a CLI's warnings) is not why.
      why = REASONS[meta.reason];
    } else {
      const stderr = path.replace(/\.meta\.json$/, ".stderr");
      const lines = existsSync(stderr) ? splitlines(readFileSync(stderr, "utf8")) : [];
      why = lines.at(-1) ?? "(no stderr)";
    }
    LOG.error(`FAILED ${basename(path)} ${meta.status}: ${why}`);
  }
  return Number(failed);
}

// Rewrite the manifest whole, renamed into place: a reader never sees half of it.
export function update(out: string, fields: Dict): Dict {
  const path = join(out, "manifest.json");
  const manifest = existsSync(path) ? loadJson(path) : {};
  Object.assign(manifest, fields);
  writeJson(path, manifest);
  return manifest;
}

// Whether a folder is a run of this harness: its manifest names the harness, or it holds hidden paths.
export function isRun(out: string): boolean {
  let manifest: unknown = {};
  try {
    if (isFile(join(out, "manifest.json"))) manifest = loadJson(join(out, "manifest.json"));
  } catch {
    return false;
  }
  const named = Boolean(manifest) && typeof manifest === "object" && !Array.isArray(manifest) && String((manifest as Dict).harness ?? "").split("/")[0] === HARNESS.split("/")[0];
  return named || isFile(join(out, "hidden.json"));
}

// A run that did not reach its end: `interrupted` or `failed`, and never complete.
export function markStopped(out: string, status: string, fields: Dict = {}): void {
  const path = join(out, "manifest.json");
  if (existsSync(path) && loadJson(path).status === "running") update(out, { status, complete: false, ended: now(), ...fields });
}

// The CLI's version line, null when it prints none within 30 seconds. Codex writes into its home even
// for `--version`: it gets `scratch` (an empty folder of the work area) as its home, never yours. The
// CLI runs in a group of its own that the run's stop ends with it.
export async function cliVersion(agent: string, scratch?: string, stop = new Stop()): Promise<string | null> {
  const binary = ({ claude: "claude", codex: "codex", grok: "grok", antigravity: "agy" } as Dict)[agent];
  const env = agent === "codex" && scratch ? { ...process.env, CODEX_HOME: scratch } : process.env;
  const program = which(binary, env.PATH ?? "/bin:/usr/bin");
  if (!program || stop.isSet) return null;
  return supervised([program, "--version"], { env, stdio: ["ignore", "pipe", "ignore"] }, async (proc) => {
    let text = "";
    proc.stdout?.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
    const closed = new Promise<void>((resolve) => proc.stdout?.once("close", resolve));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<"limit">((resolve) => (timer = setTimeout(() => resolve("limit"), 30_000)));
    const how = await Promise.race([Promise.all([closed, exited(proc)]).then(() => "done" as const), limit, stop.signal.then(() => "stop" as const)]);
    clearTimeout(timer);
    text = text.trim();
    return how === "done" && text ? splitlines(text)[0] : null;
  });
}

// --- where results go -------------------------------------------------------------------------

// The main checkout a run measures: the one --repo names, else the first configured checkout that
// lists the plugin; null when there is neither. Two checkouts may list the same plugin (a repository
// and its fork): the results and the summary go to the one measured, never to the first one the
// config names.
export function measuredCheckout(plugin: string, repo?: string | null): string | null {
  if (repo) return mainCheckout(vs.checkout(expandUser(repo)));
  return pluginSource(plugin)?.[1] ?? null;
}

// <checkout>/.compound/.local/<plugin>/evals/<machine> for the measured checkout (its main
// checkout's, so a worktree shares it; the state folder for a checkout whose root is the plugin or
// that no ATLAS_COMPOUND_REPO line names: privateBase); with no checkout, compound's own data folder.
// The machine tag is in the path, so results from several machines merge without one overwriting
// another.
export function resultsRoot(plugin: string, create: boolean, checkout?: string | null): string {
  if (checkout) return privateDir(checkout, plugin, ["evals", machine()], create);
  const root = join(dataDir(true, undefined, create), "evals", safeName(plugin), machine());
  if (create) mkdirSync(root, { mode: 0o700, recursive: true });
  return root;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// The results folder of a run in the measured checkout (measuredCheckout). A new run gets a folder
// no other run has: the second it starts, its suite and a random suffix, made here and never
// shared. A run id that is given must exist.
export function defaultOut(plugin: string, suite?: string | null, runId?: string | null, checkout?: string | null): string {
  checkout = checkout || measuredCheckout(plugin);
  if (runId) {
    if (basename(runId) !== runId || runId === "." || runId === ".." || runId.includes("/")) throw new Error(`Not a run id: ${runId}`);
    const folder = join(resultsRoot(plugin, false, checkout), runId);
    if (isDir(folder)) return folder;
    // Not in the measured checkout's folder: any folder that holds eval runs (evalRoots), such as the
    // state folder's runs of a --repo that was not configured then, under this machine's tag.
    const found = new Map<string, string>();
    for (const [name, root] of evalRoots()) {
      if (name !== plugin && name !== null) continue;
      const place = join(root, ...(name ? [] : [safeName(plugin)]), machine(), runId);
      if (isDir(place)) found.set(realpathLoose(place), place);
    }
    if (found.size > 1) throw new Error(`Run ${runId} is in more than one folder: ${[...found.values()].join(", ")}. Pass --repo`);
    if (!found.size) throw new Error(`No run ${runId} at ${folder}`);
    return [...found.values()][0];
  }
  const root = resultsRoot(plugin, true, checkout);
  for (let i = 0; i < 50; i++) {
    const folder = join(root, `${stamp()}-${suite}-${randomBytes(2).toString("hex")}`);
    try {
      mkdirSync(folder, { mode: 0o700 });
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(`Could not make a new results folder in ${root}`);
}

// --- the command ------------------------------------------------------------------------------

const DESCRIPTION = "Run the same cases on several versions of a plugin, in several agents, and unwind every change to the user's folders on exit.";

const FLAGS: Flag[] = [
  { names: ["--plugin"], help: "the plugin under test" },
  { names: ["--versions", "--refs"], many: "extend", metavar: "NAME=SPEC", help: "ref:<git ref>, path:<plugin folder>, installed[:<id>] or none; space- or comma-separated" },
  { names: ["--cases"], help: "a cases file, or a suite name in the ATLAS_COMPOUND_CASES folder" },
  { names: ["--workspace"], help: "the folder the agents work on (optional)" },
  { names: ["--repo"], help: "the plugin's source checkout (default: the configured one)" },
  {
    names: ["--agents"],
    help: 'comma-separated (default: the agents an earlier start of the run named; for a new run whose cases are all marked "private": false, claude,codex,grok; any other run names them)',
  },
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
    const [reps, parallel, timeout] = [p.reps as number, p.parallel as number, p.timeout as number];
    if (!(reps > 0 && parallel > 0 && timeout > 0)) throw new Usage("expected positive reps, parallel and timeout");
    if (p.agents !== null) {
      p.agents = [...new Set(String(p.agents).split(",").map(canonical))];
      if ((p.agents as string[]).some((agent) => !(AGENTS as readonly string[]).includes(agent))) throw new Usage("unknown agent");
    }
    const models: Dict = {};
    for (const pair of p.model as string[]) {
      const at = pair.indexOf("=");
      const [agent, model] = at < 0 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)];
      if (at < 0 || !(AGENTS as readonly string[]).includes(canonical(agent)) || !model) throw new Usage("--model takes AGENT=MODEL");
      models[canonical(agent)] = model;
    }
    p.models = models;
  });
  return {
    plugin: a.plugin,
    versionSpecs: a.versions,
    casesArg: a.cases,
    workspace: a.workspace,
    repo: a.repo,
    agents: a.agents,
    reps: a.reps,
    parallel: a.parallel,
    out: a.out,
    resume: a.resume,
    onlyCases: a.only_cases,
    split: a.split,
    skipSmoke: a.skip_smoke,
    smokeSkill: a.smoke_skill,
    hide: a.hide,
    alsoDisable: [...new Set((a.also_disable as string[]).flatMap((v) => v.split(",")).filter(Boolean))].sort(),
    models: a.models,
    timeout: a.timeout,
    retryFailed: a.retry_failed,
    baseline: a.baseline,
    primary: a.primary ? canonical(a.primary as string) : null,
    cleanup: a.cleanup,
  };
}

// What can be said about --workspace and the results folder before anything is made.
function checkFolders(run: Dict, out: string | null, unresolved: { out: string; paths: string[] }[]): void {
  run.givenWorkspace = run.workspace ? resolve(expandUser(run.workspace)) : null;
  run.workspace = run.givenWorkspace ? realpathLoose(run.givenWorkspace) : null;
  if (!run.workspace) return;
  if (!isDir(run.workspace)) throw new Error(`No workspace folder at ${run.givenWorkspace}`);
  if (isRelativeTo(out ?? resultsRoot(run.plugin, false, measuredCheckout(run.plugin, run.repo)), run.workspace))
    throw new Error("Keep the results folder outside the workspace: pass --out (the agents must not find earlier results)");
  for (const item of unresolved) {
    if (item.paths.some((path) => overlaps(path, run.workspace)))
      throw new Error(`An interrupted run still holds files of this workspace in ${item.out}/hidden: run --cleanup and resolve what it reports, then start again`);
  }
}

// Read the cases file (once) and settle what the run is, without creating anything: a command that
// is refused leaves nothing behind.
function planRun(run: Dict, out: string | null): void {
  run.spec = loadSuite(run.casesGiven);
  ready(run.spec, run.workspace ?? null); // a suite its scorer cannot score stops before any trial
  run.casesPath = realpathLoose(run.casesGiven);
  run.specs = vs.parseSpecs(run.versionSpecs);
  if (run.baseline && !run.specs.has(run.baseline)) throw new Error(`--baseline names no version: ${run.baseline}`);
  let cases: Dict[] = run.spec.cases;
  const ids = cases.map((c) => c.id as string);
  const stems = new Set([...run.specs.keys()].flatMap((v) => ids.map((i) => `${v}-${i}`)));
  if (stems.size !== run.specs.size * ids.length) throw new Error("Version and case names produce duplicate run filenames");
  if (run.onlyCases) {
    const wanted = new Set(String(run.onlyCases).split(","));
    const unknown = [...wanted].filter((id) => !ids.includes(id));
    if (unknown.length) throw new Error(`Unknown cases: {${unknown.map((id) => `'${id}'`).join(", ")}}`);
    cases = cases.filter((c) => wanted.has(c.id));
  }
  if (run.split) cases = cases.filter((c) => c.split === run.split);
  if (!cases.length) throw new Error("No case left to run");
  run.cases = cases;
  if (run.agents === null || run.agents === undefined) {
    // Each agent gets every case's prompt: the providers a private case goes to are named by the
    // user (--agents) or were named by an earlier start of this very run.
    const recorded = out ? join(out, "manifest.json") : null;
    const earlier = recorded && isFile(recorded) ? Object.keys(loadJson(recorded).agents ?? {}) : [];
    const secret = cases.filter((c) => c.private !== false).length;
    if (earlier.length) run.agents = earlier;
    else if (secret)
      throw new Error(
        `${secret} of the cases to run ${secret === 1 ? "is" : "are"} not marked "private": false, and each agent sends every prompt to its provider: name the agents with --agents (for example --agents claude)`,
      );
    else run.agents = ["claude", "codex", "grok"];
  }
  for (const c of cases) assemble(run.spec, c, run.workspace ?? null); // a suite that names {workspace} needs one
  run.env = Object.fromEntries(Object.entries(run.spec.env as Dict).map(([key, value]) => [key, fill(value, run.workspace ?? null)]));
  const source = pluginSource(run.plugin);
  run.sourceRepo = run.repo ? vs.checkout(expandUser(run.repo)) : (source?.[1] ?? null);
  run.checkout = measuredCheckout(run.plugin, run.repo);
  if (run.workspace) {
    for (const [key, root] of [
      [resolve(run.casesGiven), run.givenWorkspace],
      [run.casesPath, run.workspace],
    ] as [string, string][]) {
      if (isRelativeTo(key, root)) {
        const folder = relative(root, dirname(key));
        if (!folder) throw new Error("Keep the cases file in a subfolder; hiding its parent would hide the whole workspace");
        run.hide.push(folder);
      }
    }
  } else if (run.hide.length) throw new Error("--hide names paths inside --workspace: give one");
  run.hide = [...new Set(run.hide as string[])].sort();
  run.codexSource = realpathLoose(expandUser(process.env.CODEX_HOME || join(home(), ".codex")));
  run.codexText = isFile(join(run.codexSource, "config.toml")) ? readFileSync(join(run.codexSource, "config.toml"), "utf8") : "";
  run.off = vs.disabledIds(run.plugin, run.codexText, run.alsoDisable);
  if (run.agents.includes("codex")) codexConfig(run.codexText, run.off); // a config this harness cannot edit stops the run here
  run.grokSource = realpathLoose(expandUser(process.env.GROK_HOME || join(home(), ".grok")));
  const config = join(run.grokSource, "config.toml");
  run.grokText = run.agents.includes("grok") && isFile(config) ? readFileSync(config, "utf8") : "";
  if (run.agents.includes("grok")) grokConfig(run.grokText, grokNames(run.plugin, run.off));
  run.settings = claudeSettings(run.off);
  run.machine = machine();
  const codexModel = () => (Bun.TOML.parse(run.codexText) as Dict).model;
  run.effective = Object.fromEntries(
    run.agents.map((a: string) => [a, run.models[a] || (DEFAULT_MODEL as Dict)[a] || (a === "codex" ? codexModel() : null) || "default"]),
  );
}

const FIXED: [string, string][] = [
  ["harness", "the harness version"],
  ["plugin", "the plugin"],
  ["suite", "the suite"],
  ["machine", "the machine"],
  ["workspace", "the workspace"],
  ["cases_sha256", "the cases file"],
  ["case_ids", "the selected cases"],
  ["split", "the split"],
  ["reps", "the repeats"],
  ["hide", "the hidden paths"],
  ["also_disable", "the plugins switched off"],
];

// A results folder holds one experiment. A later start may add an agent; anything else that differs
// from the plan the folder records is another experiment.
function sameSetup(old: Dict, fixed: Dict, recorded: Dict, described: Dict): void {
  const refuse = (what: string) => {
    throw new Error(`This results folder holds a run with another setup (${what} changed): use a fresh results folder`);
  };
  for (const [key, what] of FIXED) if (!same(old[key], fixed[key])) refuse(what);
  const shape = (versions: Dict) => Object.fromEntries(Object.entries(versions).map(([n, v]) => [n, [v.kind ?? null, v.commit ?? null, v.tree_sha256 ?? null]]));
  if (!same(shape(old.versions ?? {}), shape(recorded))) refuse("the versions");
  for (const [agent, now_] of Object.entries(described)) {
    const before = (old.agents ?? {})[agent];
    if (before && !same(before.model, now_.model)) refuse(`the model of ${agent}`);
    if (before && !same(before.cli, now_.cli)) refuse(`the CLI version of ${agent}`);
  }
}

async function execute(run: Dict, work: string, stop: Stop): Promise<number> {
  run.work = work;
  const kept = [run.out, run.casesPath, ...(run.workspace ? run.hide.map((h: string) => join(run.workspace, h)) : [])];
  // In the order given: a JavaScript object would put a version named like a number first.
  const versions = new Map<string, Dict>(
    [...(run.specs as Map<string, Dict>)].map(([name, spec]) => [name, vs.resolve(spec, run.plugin, run.sourceRepo, join(run.work, "versions", name), kept)]),
  );
  run.versions = versions;
  const digests: Dict = (run.digests = Object.fromEntries([...versions].map(([name, v]) => [name, vs.treeDigest(v.folder)])));
  run.skillDigests = Object.fromEntries(
    [...versions].map(([name, v]) => [name, Object.fromEntries(skillsOf(v.folder).map(([skill, path]) => [skill, vs.treeDigest(path)]))]),
  );
  const recorded = Object.fromEntries([...versions].map(([name, v]) => [name, { ...vs.recorded(v), tree_sha256: digests[name] }]));
  const found = new Map<string, string[]>(
    [...versions].filter(([, v]) => v.folder).map(([name, v]) => [name, skillsOf(v.folder).map(([skill]) => skill)]),
  );
  const bare = [...found]
    .filter(([, skills]) => !skills.length)
    .map(([name]) => name)
    .sort();
  const skillsOnly = run.agents.some((a: string) => (SKILLS_ONLY as readonly string[]).includes(a));
  if (bare.length && skillsOnly)
    throw new Error(
      `${run.plugin} has no skill in version ${bare.join(", ")}. Codex, Grok and Antigravity load a plugin's skills and nothing else of it, so they cannot measure this plugin: run it with --agents claude`,
    );
  if (!run.skipSmoke) {
    if (!run.smokeSkill) run.smokeSkill = [...found.values()].find((skills) => skills.length)?.[0] ?? null;
    for (const [name, skills] of found) {
      if (run.smokeSkill && !skills.includes(run.smokeSkill)) throw new Error(`Version ${name} has no skill named ${run.smokeSkill}: pass --smoke-skill`);
    }
    if (!run.smokeSkill && skillsOnly) throw new Error("No version has a skill to check: pass --smoke-skill, or --skip-smoke");
  }
  // A copy of one of the plugin's skills in a user-scope skill folder loads in every arm, whatever
  // this run switches off.
  const copies: Dict[] = vs.userCopies(new Set([...found.values()].flat()), [
    ...(run.agents.includes("grok") ? vs.grokRoots(run.grokText) : []),
    ...(run.agents.includes("antigravity") ? vs.antigravityRoots() : []),
  ]);
  for (const copy of copies)
    LOG.warning(`${copy.folder} holds a copy of ${copy.skills.join(", ")}: it loads in every arm, so the isolation gate will fail. Move it away for the run.`);

  const path = join(run.out, "manifest.json");
  const old: Dict = existsSync(path) ? loadJson(path) : {};
  const scratch = mkdtempSync(join(run.work, "probe-"));
  const described: Dict = {};
  for (const a of run.agents) described[a] = { cli: await cliVersion(a, scratch, stop), model: run.effective[a] };
  erase(scratch);
  checkInterrupt(); // a version line cut short by a stop is never recorded
  const fixed = {
    harness: HARNESS,
    plugin: run.plugin,
    suite: run.spec.suite,
    machine: run.machine,
    workspace: run.workspace ?? null,
    cases_sha256: run.spec.sha256,
    case_ids: run.cases.map((c: Dict) => c.id),
    split: run.split ?? null,
    reps: run.reps,
    hide: run.hide,
    also_disable: run.alsoDisable,
  };
  let checkout: string | null = run.checkout ?? null;
  if (Object.keys(old).length) {
    // A run belongs to the checkout it first measured: its summary goes there and nowhere else. A
    // run that recorded none (made before the field existed) keeps none, and writes no summary.
    const before = old.checkout;
    if ("checkout" in old && (before ? realpathLoose(before) : before ?? null) !== (run.checkout ? realpathLoose(run.checkout) : run.checkout ?? null))
      throw new Error(
        `This results folder holds a run of another checkout (${before || "none"}): resume it with ${before ? `--repo ${before}` : "no --repo and no configured checkout that lists the plugin"}, or use a fresh results folder`,
      );
    checkout = before;
    sameSetup(old, fixed, recorded, described);
  }
  run.baseline = run.baseline || old.baseline || [...run.specs.keys()][0];
  const agents: Dict = { ...(old.agents ?? {}), ...described };
  run.primary = run.primary || old.primary || run.agents[0];
  if (!(run.primary in agents)) throw new Error("--primary names an agent that is not in this run");
  // The plan: the exact trials of this experiment, fixed before the first one starts. Scoring reads
  // these and nothing else.
  run.plan = planned(run);
  // A version whose copy changed during an earlier start has no trial that counts: they all run
  // again, those of agents this start does not resume too (the whole old plan). The markers go
  // before anything else, so a kill from here on leaves them pending.
  for (const [agent, name, c, rep] of [...(old.plan ?? []), ...run.plan]) {
    if ((old.versions_changed ?? []).includes(name)) rmSync(join(run.out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`), { force: true });
  }
  const plan = [...(old.plan ?? []).filter((key: Dict) => !run.agents.includes(key[0])), ...run.plan];
  for (const folder of ["raw/smoke", "raw/runs", "derived"]) mkdirSync(join(run.out, folder), { recursive: true });
  const started = old.started || now();
  const before: Dict[] = old.user_skill_copies ?? [];
  update(run.out, {
    run_id: basename(run.out),
    public_id: old.public_id || publicId(started),
    scorer: run.spec.scorer,
    status: "running",
    complete: false,
    started,
    ended: null,
    error: null,
    versions: recorded,
    baseline: run.baseline,
    primary: run.primary,
    agents,
    cases: run.cases.length,
    plan,
    planned: plan.length,
    cases_path: run.casesPath,
    disabled: run.off,
    work: run.work,
    counts: counts(run.out, plan),
    checkout,
    user_skill_copies: [...before, ...copies.filter((c) => !before.some((b) => same(b, c)))],
    versions_changed: null,
    cases_sha256_end: null,
    ...fixed,
  });

  runConfig(run.spec, run.workspace, join(run.work, "atlas.env"));
  for (const [name, version] of run.versions as Map<string, Dict>)
    prepareVersion(run.work, name, version, run.agents, run.codexSource, run.grokSource, run.off, run.plugin);
  if (run.hide.length) {
    LOG.info(`Holding ${run.hide.join(", ")} of the workspace in ${join(run.out, "hidden")} until the run ends. If the run is killed, \`--cleanup\` puts them back.`);
    hidePaths(run.workspace, run.out, run.hide);
  }
  const smoke = await jobs(run, stop);
  const changed = [...(run.versions as Map<string, Dict>)]
    .filter(([name, v]) => vs.treeDigest(v.folder) !== digests[name])
    .map(([name]) => name)
    .sort();
  // Put everything back before scoring: the cases file may be among the hidden paths, and the
  // machine stays changed no longer than the trials need.
  if (restoreHidden(run.out).length) throw new Error("Cleanup incomplete; resolve the reported conflict and run --cleanup");
  const seen: Record<string, Set<string>> = {};
  for (const [agent, name, c, rep] of plan) {
    const meta = join(run.out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`);
    const model = existsSync(meta) ? loadJson(meta).model : null;
    if (model) (seen[agent] ??= new Set()).add(model);
  }
  for (const [agent, models] of Object.entries(seen)) agents[agent].model_id = [...models].sort().join(", "); // what the CLI's own stream names
  // The end-of-run verification: without these two fields the run is never complete.
  update(run.out, {
    counts: counts(run.out, plan),
    versions_changed: changed,
    agents,
    cases_sha256_end: createHash("sha256").update(readFileSync(run.casesPath)).digest("hex"),
  });
  await finish(run.out, { final: true });
  const manifest = loadJson(path);
  LOG.info(`Report: ${join(run.out, "report.md")}`);
  for (const line of manifest.verdicts ?? []) LOG.info(`Verdict: ${line.label} for ${line.version} against ${line.baseline} (${line.agent})`);
  return summary(run, smoke);
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const ignore = () => {};

export async function main(argv: string[]): Promise<number> {
  const args = argumentsOf(argv);
  process.umask(0o077); // transcripts hold what the agents read
  // First, before any path of this run is looked up: a killed run may hold the very cases file.
  const unresolved = sweep();
  if (args.cleanup && !(args.out || args.resume)) {
    if (unresolved.length) LOG.error(`${unresolved.length} interrupted run${unresolved.length === 1 ? "" : "s"} could not be cleaned up: see above`);
    return unresolved.length ? 1 : 0;
  }
  let out: string | null = args.out
    ? realpathLoose(expandUser(args.out))
    : args.resume
      ? defaultOut(args.plugin, null, args.resume, measuredCheckout(args.plugin, args.repo))
      : null;
  let plannedBefore = false;
  if (args.cleanup) {
    if (!out || !isDir(out)) throw new Error(`No results folder at ${out}`);
    if (!isRun(out)) throw new Error(`${out} is not a results folder of this harness (no run manifest): nothing to clean up`);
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
  const lock = openSync(join(out, ".lock"), "a");
  try {
    if (flock(lock, LOCK_EX | LOCK_NB) !== 0) throw new Error(`another run is using ${out}`);
    const stop = new Stop();
    const onSignal = () => {
      interrupted = true;
      stop.set();
    };
    for (const sig of SIGNALS) process.on(sig, onSignal);
    let work: string | undefined;
    let claimed: Held | undefined;
    try {
      if (restoreHidden(out).length) return 1; // this folder's own earlier run, if it was killed
      markStopped(out, "interrupted");
      if (args.cleanup) return 0;
      work = workDir(out);
      claimed = claim(work, out);
      try {
        if (!plannedBefore) {
          args.casesGiven = findCases(args.casesArg);
          planRun(args, out);
        }
        return await execute(args, work, stop);
      } catch (error) {
        if (error instanceof Interrupted || interrupted) {
          markStopped(out, "interrupted");
          throw new Interrupted("interrupted");
        }
        markStopped(out, "failed", { error: `${(error as Error).name}: ${(error as Error).message}` });
        throw error;
      }
    } finally {
      // From here a signal changes nothing: the cleanup runs to its end.
      for (const sig of SIGNALS) {
        process.off(sig, onSignal);
        process.on(sig, ignore);
      }
      // The sign-in copies go first, with the work area; then the hidden paths come back.
      if (work) {
        erase(work);
        claimed?.close();
      }
      restoreHidden(out);
    }
  } finally {
    closeSync(lock);
    logTo(undefined);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      const why = error instanceof Interrupted ? "interrupted; changes outside the results folder were undone" : (error as Error).message;
      process.stderr.write(`Run stopped: ${why}\n`);
      process.exit(1);
    },
  );
}
