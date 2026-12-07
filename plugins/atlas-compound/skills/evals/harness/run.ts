// Run the same cases on several versions of a plugin, in several agents, and unwind every change to
// the user's folders on exit.
//
//   bun --no-env-file --config=/dev/null run.ts --plugin NAME --versions base=ref:origin/main new=path:FOLDER \
//       --cases CASES.json [--workspace FOLDER] [--agents claude,codex,grok,antigravity]
//
// Results go to the plugin's private folder, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`
// (see privateBase in ../../setup/tools/config.ts), or --out. The agents work in a private work area
// outside every checkout, removed when the run ends. A summary with no personal data goes to
// `<plugin folder>/.compound/evals/results/<run-id>.json`, for the user to commit with the change.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  dataDir, evalRoots, expandUser, gitEnv, home, machine, mainCheckout, pluginSource, privateDir, readKey, realpathLoose, safeName,
} from "../../setup/tools/config.ts";
import { flock, LOCK_EX, LOCK_NB } from "../../setup/tools/lock.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";
import {
  AGENTS, type Call, agentEnv, artifact, canonical, claudeSettings, clean, command, DEFAULT_MODEL, evidence, event, HARNESS, isObject,
  isolation, loadJson, loadsSkill, now, parseLines, piece, publicId, SKILLS_ONLY, succeeded, TERMINAL, wholeMessages, writeJson,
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
// A plugin with no skill (commands, hooks, agents): the check is that the session ends, and the
// evidence is the plugin list Claude Code prints.
export const READY = "Reply with the single word READY and do nothing else: no tools, no files.";

// --- messages and small helpers -----------------------------------------------------------------

let progress: number | undefined;

function say(text: string): void {
  process.stderr.write(`${text}\n`);
  if (progress !== undefined) writeSync(progress, `${text}\n`);
}

// What the run says, on stderr and, once the results folder is known, in its progress.log.
export const LOG = { info: say, warning: say, error: say };

export function logTo(path: string | undefined): void {
  if (progress !== undefined) closeSync(progress);
  progress = path === undefined ? undefined : openSync(path, "a");
}

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const lexists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const skillsOf = (folder: string | null | undefined): [string, string][] => (folder ? [...vs.skills(folder)] : []);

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

export type Held = { close(): void };

// --- the agents' homes and configs ------------------------------------------------------------

const KEY = (k: string) => `(?:${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|"${k}"|'${k}')`;

// Where the body of the table with this header path starts and where it ends.
export function tableSpan(text: string, ...path: string[]): [number, number] | undefined {
  const header = new RegExp(`^[ \\t]*\\[[ \\t]*${path.map(KEY).join("[ \\t]*\\.[ \\t]*")}[ \\t]*\\][ \\t]*(?:#.*)?\\n`, "m").exec(text);
  if (!header) return undefined;
  const start = header.index + header[0].length;
  const next = /^[ \t]*\[[^\n]*\][ \t]*(?:#[^\n]*)?$/m.exec(text.slice(start));
  return [start, next ? start + next.index : text.length];
}

function parsedToml(text: string, what: string): Dict {
  try {
    return Bun.TOML.parse(text) as Dict;
  } catch (error) {
    throw new Error(`${what} cannot be edited for the run: ${(error as Error).message}`);
  }
}

// The Codex config with every one of these plugin ids switched off, the rest as it was. A config this
// harness cannot edit stops the run.
export function codexConfig(text: string, ids: string[]): string {
  if (text && !text.endsWith("\n")) text += "\n";
  for (const id of ids) {
    const span = tableSpan(text, "plugins", id);
    if (!span) {
      text += `[plugins.${JSON.stringify(id)}]\nenabled = false\n`;
      continue;
    }
    const [start, end] = span;
    let body = text.slice(start, end);
    const line = /^([ \t]*["']?enabled["']?[ \t]*=[ \t]*)\S+/m;
    body = line.test(body) ? body.replace(line, "$1false") : `enabled = false\n${body}`;
    text = text.slice(0, start) + body + text.slice(end);
  }
  const parsed = parsedToml(text, "The Codex config");
  for (const id of ids) if (parsed.plugins?.[id]?.enabled !== false) throw new Error(`The Codex config cannot be edited for the run: ${id} stays on`);
  return text;
}

// A Codex home for one version: the user's config with the plugins switched off, a copy of the
// credentials (deleted first on every cleanup) and the user's instructions. `bare` is the judge's
// home: the credentials and nothing else, so no plugin, MCP server or instruction loads.
export function prepareCodex(source: string, dest: string, ids: string[], bare = false): void {
  mkdirSync(dest, { mode: 0o700 });
  const config = join(source, "config.toml");
  writeFileSync(join(dest, "config.toml"), bare ? "" : codexConfig(isFile(config) ? readFileSync(config, "utf8") : "", ids));
  copyHome(source, dest, bare ? ["auth.json"] : ["auth.json", "AGENTS.md"]);
}

// Copies of the sign-in file (mode 0600) and the instructions, never links: a write through a copy
// never reaches yours.
function copyHome(source: string, dest: string, names: string[]): void {
  for (const name of names.filter((n) => isFile(join(source, n)))) {
    copyFileSync(join(source, name), join(dest, name));
    chmodSync(join(dest, name), 0o600);
  }
}

// The user's Grok config with these plugin names added to `[plugins] disabled`, the rest as it was.
export function grokConfig(text: string, names: string[]): string {
  if (text && !text.endsWith("\n")) text += "\n";
  const span = tableSpan(text, "plugins");
  if (!span) text += `${text ? "\n" : ""}[plugins]\ndisabled = ${JSON.stringify([...names].sort())}\n`;
  else {
    const [start, end] = span;
    const body = parsedToml(text.slice(start, end), "The Grok config");
    body.disabled = [...new Set([...[body.disabled ?? []].flat(), ...names])].sort();
    text = text.slice(0, start) + Object.entries(body).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}\n`).join("") + text.slice(end);
  }
  const off = parsedToml(text, "The Grok config").plugins?.disabled;
  if (!names.every((name) => Array.isArray(off) && off.includes(name))) throw new Error("The Grok config cannot be edited for the run");
  return text;
}

// A Grok home for one version: a copy of the sign-in file (deleted first on every cleanup), the
// user's config with the plugin names switched off, a trust file that trusts the version's test
// folder and nothing else, and a copy of the user's instructions. Each trial runs on a fresh copy.
export function prepareGrok(source: string, dest: string, folder: string, names: string[]): void {
  mkdirSync(dest, { mode: 0o700 });
  const config = join(source, "config.toml");
  writeFileSync(join(dest, "config.toml"), grokConfig(isFile(config) ? readFileSync(config, "utf8") : "", names));
  writeFileSync(join(dest, "trusted_folders.toml"), `[folders.${JSON.stringify(folder)}]\ntrusted = true\ndecided_at = ${Math.floor(Date.now() / 1000)}\n`);
  copyHome(source, dest, ["auth.json", "AGENTS.md"]);
}

// A writable home for one trial, copied from the version's prepared one, next to it in the work
// area: no trial sees another's sessions or settings.
export function freshHome(template: string): string {
  const fresh = mkdtempSync(join(dirname(template), `${basename(template)}.`));
  cpSync(template, fresh, { recursive: true, dereference: true, force: true });
  return fresh;
}

// --- the work area and its cleanup ------------------------------------------------------------

// The private work area of one results folder: outside every checkout and outside the results, so
// an agent that looks around finds no earlier run. The hash keeps two runs with the same id apart.
export function workDir(out: string): string {
  return join(workRoot(), `${basename(out)}-${createHash("sha256").update(out).digest("hex").slice(0, 8)}`);
}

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
  let open = true;
  return {
    close() {
      if (open) closeSync(fd);
      open = false;
    },
  };
}

// Undo what a killed run or scorer left: every work area whose lock is free and that names its
// results folder. The sign-in copies go first; then the results folder's hidden paths are put back,
// its run is marked interrupted and the work area goes. A run that still holds hidden paths keeps its
// lock and `out` file, for the next start to try again; it is returned with those paths.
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

// Put back what hidePaths moved out of sight for the results folder `out`, and undo the
// skip-worktree bits. A path whose place was taken meanwhile is not moved: both copies are kept, the
// user is told, and the entry waits in hidden.json for the next cleanup. Returns those entries.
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

// --- the agents' config and each version's test folder ----------------------------------------

// The agents' own Atlas config file: the keys the suite asks for, with {workspace} filled in. A key
// in `config_inherit` is copied from the user's config only when that config already agrees with
// every `config` value (the user's own setup points at the same workspace): a search index belongs
// to one folder. One key at a time, never the whole file.
export function runConfig(spec: Dict, workspace: string | null | undefined, dest: string, path?: string): void {
  const wanted = Object.entries((spec.config ?? {}) as Dict).map(([key, value]) => [key, fill(String(value), workspace ?? null)] as [string, string]);
  const norm = (v: string | undefined) => (v && /^[/~]/.test(v) ? realpathLoose(expandUser(v)) : v);
  const lines = wanted.map(([key, value]) => `${key}='${value}'`);
  if (wanted.length && wanted.every(([key, value]) => norm(readKey(key, true, path)) === norm(value))) {
    for (const key of (spec.config_inherit ?? []) as string[]) {
      const value = readKey(key, true, path);
      if (value !== undefined) lines.push(`${key}='${value}'`);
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
// version under test: no home of its own, no plugin switch. The version's skills are copied into
// `.agents/skills` and the version itself into `.agents/plugins/<plugin>` (`agy` skips a skill that
// links outside the workspace). Returns the copied folders, relative to `cwd`, which the trial's file
// listing leaves out.
export function workspaceCopies(cwd: string, folder: string | null | undefined, plugin: string): string[] {
  mkdirSync(join(cwd, ".agents/skills"), { recursive: true });
  mkdirSync(join(cwd, ".agents/plugins"));
  if (!folder) return [];
  const copied = [...skillsOf(folder).map(([skill, path]) => [path, `.agents/skills/${skill}`]), [folder, `.agents/plugins/${plugin}`]];
  for (const [from, to] of copied) cpSync(from, join(cwd, to), { recursive: true, verbatimSymlinks: true });
  return copied.map(([, to]) => to);
}

// Grok switches plugins off by name: the plugin's own, and the names of the other ids to switch off.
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

export type Marked = { digests: Dict; skillDigests: Dict; files: Map<string, string> };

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

// The files a trial left in its working folder, as paths relative to it, without .git, linked
// folders and the folders in `skip`.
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

// A list of byte values (how Grok prints a command's output) is read as the text it encodes: when
// that text holds a credential, the list is kept as the redacted text instead.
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

// A CLI's stream as it is kept, line by line (the stdout writer of capture). A JSON object line (an
// event) keeps its structure, credentials redacted in every string and under every key named like
// one. The other lines between two events are redacted together when the next event comes, and keep
// as many line ends as they came with, so each line keeps its arrival time. A message the agent
// sends in pieces (Grok's text events, Antigravity's text deltas) is held until it ends and then
// written whole in its first piece (wholeMessages): what reaches the file is the joined text,
// redacted as one.
const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

export function streamWriter(agent: string): Writer {
  const name = canonical(agent);
  const root = { id: null as unknown }; // what piece() keeps of the stream so far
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
      const found = e ? piece(name, e, root) : null;
      if (found?.tool) open.delete(found.message);
      else if (found) open.add(found.message);
      if (!held.length && !open.size) return write(line);
      held.push(line);
      return open.size ? "" : release();
    },
    end: () => release() + (plain ? flush() : ""),
  };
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
    const copied = agent === "antigravity" ? workspaceCopies(cwd, version.folder, run.plugin) : [];
    // What this trial is handed, and the hashes it must still have when it ends.
    const used: [string, string][] = agent === "antigravity"
      ? copied.map((rel) => [join(cwd, rel), rel.startsWith(".agents/plugins/") ? run.digests[name] : run.skillDigests[name][basename(rel)]])
      : version.folder ? [[version.folder, run.digests[name]]] : [];
    const argv = command(agent, prompt, cwd, version.folder, run.workspace, run.models[agent], run.settings);
    LOG.info(`Starting ${basename(base)}`);
    meta = { agent, version: name, case: caseId, rep, started: now(), machine: run.machine };
    const { lines, offsets, ...captured } = await capture(argv, cwd, env, base, run.timeout, stop, streamWriter(agent));
    Object.assign(meta, captured);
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

// The status a trial's marker records; null when there is none, it cannot be read or it is not a
// terminal status (the trial is then pending, and runs again).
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

// Whether a folder is a run of this harness: its manifest names the harness, or it holds hidden paths.
export function isRun(out: string): boolean {
  try {
    const manifest = isFile(join(out, "manifest.json")) ? loadJson(join(out, "manifest.json")) : {};
    return String(manifest?.harness ?? "").split("/")[0] === HARNESS.split("/")[0] || isFile(join(out, "hidden.json"));
  } catch {
    return false;
  }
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
    return how === "done" && text.trim() ? text.trim().split("\n")[0] : null;
  });
}

// --- where results go -------------------------------------------------------------------------

// The main checkout a run measures: the one --repo names, else the first configured checkout that
// lists the plugin; null when there is neither. The results and the summary go to the one measured.
export function measuredCheckout(plugin: string, repo?: string | null): string | null {
  if (repo) return mainCheckout(vs.checkout(expandUser(repo)));
  return pluginSource(plugin)?.[1] ?? null;
}

// <checkout>/.compound/.local/<plugin>/evals/<machine> for the measured checkout (privateDir); with no
// checkout, compound's own data folder. The machine tag is in the path, so results from several
// machines merge without one overwriting another.
export function resultsRoot(plugin: string, create: boolean, checkout?: string | null): string {
  if (checkout) return privateDir(checkout, plugin, ["evals", machine()], create);
  const root = join(dataDir(true, undefined, create), "evals", safeName(plugin), machine());
  if (create) mkdirSync(root, { mode: 0o700, recursive: true });
  return root;
}

// The results folder of a run in the measured checkout. A new run gets a folder no other run has:
// the second it starts, its suite and a random suffix. A run id that is given must exist, here or in
// any folder that holds eval runs (evalRoots) under this machine's tag.
export function defaultOut(plugin: string, suite?: string | null, runId?: string | null, checkout?: string | null): string {
  checkout = checkout || measuredCheckout(plugin);
  if (runId) {
    if (basename(runId) !== runId || runId === "." || runId === "..") throw new Error(`Not a run id: ${runId}`);
    const folder = join(resultsRoot(plugin, false, checkout), runId);
    if (isDir(folder)) return folder;
    const found = new Map<string, string>();
    for (const [name, root] of evalRoots()) {
      const place = join(root, ...(name ? [] : [safeName(plugin)]), machine(), runId);
      if ((name === plugin || name === null) && isDir(place)) found.set(realpathLoose(place), place);
    }
    if (found.size > 1) throw new Error(`Run ${runId} is in more than one folder: ${[...found.values()].join(", ")}. Pass --repo`);
    if (!found.size) throw new Error(`No run ${runId} at ${folder}`);
    return [...found.values()][0];
  }
  const root = resultsRoot(plugin, true, checkout);
  const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");
  const folder = join(root, `${stamp}-${suite}-${randomBytes(2).toString("hex")}`);
  mkdirSync(folder, { mode: 0o700 });
  return folder;
}

// --- the command ------------------------------------------------------------------------------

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
  run.off = vs.disabledIds(run.plugin, run.codexText, run.alsoDisable);
  if (run.agents.includes("codex")) codexConfig(run.codexText, run.off); // a config this harness cannot edit stops the run here
  run.grokSource = realpathLoose(expandUser(process.env.GROK_HOME || join(home(), ".grok")));
  const grok = join(run.grokSource, "config.toml");
  run.grokText = run.agents.includes("grok") && isFile(grok) ? readFileSync(grok, "utf8") : "";
  if (run.agents.includes("grok")) grokConfig(run.grokText, grokNames(run.plugin, run.off));
  run.settings = claudeSettings(run.off);
  run.machine = machine();
  run.effective = Object.fromEntries(run.agents.map((a: string) => [a, run.models[a] || DEFAULT_MODEL[a] || (a === "codex" ? Bun.TOML.parse(run.codexText).model : null) || "default"]));
}

const FIXED: [string, string][] = [
  ["harness", "the harness version"], ["plugin", "the plugin"], ["suite", "the suite"], ["machine", "the machine"], ["workspace", "the workspace"],
  ["cases_sha256", "the cases file"], ["case_ids", "the selected cases"], ["split", "the split"], ["reps", "the repeats"],
  ["hide", "the hidden paths"], ["also_disable", "the plugins switched off"],
];

// A results folder holds one experiment. A later start may add an agent; anything else that differs
// from the plan the folder records is another experiment.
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
  const copies: Dict[] = vs.userCopies(new Set([...found.values()].flat()), [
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
  };
  let checkout: string | null = run.checkout ?? null;
  if (Object.keys(old).length) {
    // A run belongs to the checkout it first measured: its summary goes there and nowhere else.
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
    if ((old.versions_changed ?? []).includes(name)) rmSync(join(run.out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`), { force: true });
  }
  const plan = [...(old.plan ?? []).filter((key: Dict) => !run.agents.includes(key[0])), ...run.plan];
  for (const folder of ["raw/smoke", "raw/runs", "derived"]) mkdirSync(join(run.out, folder), { recursive: true });
  const started = old.started || now();
  const before: Dict[] = old.user_skill_copies ?? [];
  update(run.out, {
    run_id: basename(run.out), public_id: old.public_id || publicId(started), scorer: run.spec.scorer, status: "running", complete: false, started,
    ended: null, error: null, versions: recorded, baseline: run.baseline, primary: run.primary, agents, cases: run.cases.length, plan,
    planned: plan.length, cases_path: run.casesPath, disabled: run.off, work, counts: counts(run.out, plan), checkout,
    user_skill_copies: [...before, ...copies.filter((c) => !before.some((b) => same(b, c)))], versions_changed: null, cases_sha256_end: null, ...fixed,
  });

  runConfig(run.spec, run.workspace, join(work, "atlas.env"));
  for (const [name, version] of versions) prepareVersion(work, name, version, run.agents, run.codexSource, run.grokSource, run.off, run.plugin);
  if (run.hide.length) {
    LOG.info(`Holding ${run.hide.join(", ")} of the workspace in ${join(run.out, "hidden")} until the run ends. If the run is killed, \`--cleanup\` puts them back.`);
    hidePaths(run.workspace, run.out, run.hide);
  }
  const smoke = await jobs(run, stop);
  const changed = [...versions].filter(([name, v]) => vs.treeDigest(v.folder) !== digests[name]).map(([name]) => name).sort();
  // Put everything back before scoring: the cases file may be among the hidden paths.
  if (restoreHidden(run.out).length) throw new Error("Cleanup incomplete; resolve the reported conflict and run --cleanup");
  const seen: Record<string, Set<string>> = {};
  for (const [agent, name, c, rep] of plan) {
    const meta = join(run.out, "raw", "runs", `${agent}-${name}-${c}-r${rep}.meta.json`);
    const model = existsSync(meta) ? loadJson(meta).model : null;
    if (model) (seen[agent] ??= new Set()).add(model);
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

// Hold the results folder `out` for one run: its lock, and the signals that stop the run. `body`
// gets the stop and claims the work area when it is ready to. However it ends, the work area goes
// first (the sign-in copies with it), then the hidden paths come back; a run that claimed its work
// area and did not reach its end is marked interrupted or failed. From the cleanup on, a signal
// changes nothing.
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
    if (work) markStopped(out, "failed", { error: `${(error as Error).name}: ${(error as Error).message}` });
    throw error;
  } finally {
    for (const sig of SIGNALS) process.off(sig, onSignal).on(sig, () => {});
    if (work) erase(work);
    claimed?.close();
    restoreHidden(out);
    closeSync(lock);
  }
}

export async function main(argv: string[]): Promise<number> {
  const args = argumentsOf(argv);
  process.umask(0o077); // transcripts hold what the agents read
  // First, before any path of this run is looked up: a killed run may hold the very cases file.
  const unresolved = sweep();
  if (args.cleanup && !(args.out || args.resume)) {
    if (unresolved.length) LOG.error(`${unresolved.length} interrupted run${unresolved.length === 1 ? "" : "s"} could not be cleaned up: see above`);
    return unresolved.length ? 1 : 0;
  }
  let out: string | null = args.out ? realpathLoose(expandUser(args.out)) : args.resume ? defaultOut(args.plugin, null, args.resume, measuredCheckout(args.plugin, args.repo)) : null;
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
