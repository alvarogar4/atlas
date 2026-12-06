// The versions of the plugin under test: where each one comes from, and which installed copies have
// to be switched off so that only the version under test is loaded. Nothing here writes to a
// plugin's repository or to an installed plugin.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { catalog, expandUser, gitEnv, home } from "../../setup/tools/config.ts";
import { type Data, isObject } from "./agents.ts";
import { byCodePoint, joinPure, pure, pureParts, realpath, relativeTo } from "./paths.ts";

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;

export type VersionSpec = Data & { kind: "none" | "ref" | "path" | "installed" };

// A git command that ended with an error: its exit status and what it wrote on stderr.
export class GitError extends Error {
  status: number | null;
  stderr: string;

  constructor(args: string[], status: number | null, stderr: string) {
    super(`Command 'git ${args.join(" ")}' returned non-zero exit status ${status}.`);
    this.name = "GitError";
    this.status = status;
    this.stderr = stderr;
  }
}

type GitInput = { input: string | Uint8Array };

// Git about one folder: without optional locks (a read never rewrites the index), and in an
// environment that cannot point it at another repository or make it fetch a missing object. Its
// output without the last line break; a failed command throws GitError. A last argument
// `{ input }` is its standard input.
export function git(folder: string, ...args: [...string[]] | [...string[], GitInput]): string {
  const last = args.at(-1);
  const input = typeof last === "object" ? last.input : undefined;
  const words = args.filter((arg): arg is string => typeof arg === "string");
  const done = spawnSync("git", ["--no-optional-locks", "-C", folder, ...words], { env: gitEnv(), input, maxBuffer: 1 << 30 });
  if (done.error) throw done.error;
  if (done.status !== 0) throw new GitError(words, done.status, new TextDecoder().decode(done.stderr));
  return new TextDecoder().decode(done.stdout).replace(/\n+$/, "");
}

// The repository a --repo names: the top of its work tree, or the git folder of a bare one.
export function checkout(folder: string): string {
  for (const question of ["--show-toplevel", "--absolute-git-dir"]) {
    try {
      return realpath(git(folder, "rev-parse", question));
    } catch {
      // Not this kind of repository: try the next question.
    }
  }
  throw new Error(`--repo ${folder} is not a git repository`);
}

// NAME=ref:<git ref> | NAME=path:<plugin folder> | NAME=installed[:<id>] | NAME=none. A bare
// NAME=<git ref> is a ref, as the first harness wrote it; a bare `none` or `installed` names itself.
// The versions keep the order they are given in.
export function parseSpecs(values: string[]): Map<string, VersionSpec> {
  const versions = new Map<string, VersionSpec>();
  for (const pair of values.join(",").split(",")) {
    const at = pair.indexOf("=");
    const name = at < 0 ? pair : pair.slice(0, at);
    let spec = at < 0 ? "" : pair.slice(at + 1);
    if (at < 0 && (name === "none" || name === "installed")) spec = name;
    if (!NAME.test(name) || versions.has(name)) throw new Error(`Invalid or duplicate version name: ${name}`);
    const colon = spec.indexOf(":");
    const kind = colon < 0 ? spec : spec.slice(0, colon);
    const value = colon < 0 ? "" : spec.slice(colon + 1);
    if (spec === "none") versions.set(name, { kind: "none" });
    else if (kind === "installed" && (value || spec === "installed")) versions.set(name, { kind: "installed", id: value || null });
    else if (kind === "path" && value) versions.set(name, { kind: "path", path: value });
    else if (kind === "ref" && value) versions.set(name, { kind: "ref", ref: value });
    else if (spec && !spec.includes(":")) versions.set(name, { kind: "ref", ref: spec });
    else throw new Error(`Version ${name}: expected ref:<git ref>, path:<folder>, installed or none, got '${spec}'`);
  }
  return versions;
}

export function claudeDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude");
}

const lexists = (path: string) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

// {id: [install records]} for every `<plugin>@<marketplace>` id Claude Code has installed.
export function installed(plugin: string): Record<string, Data[]> {
  return Object.fromEntries(Object.entries(inventory()).filter(([key]) => key.split("@")[0] === plugin));
}

// {id: [install records]} for every plugin Claude Code has installed. No list is no plugin; a list
// that cannot be read is an error, never an empty list: the run would leave a copy on.
export function inventory(): Record<string, Data[]> {
  const path = join(claudeDir(), "plugins", "installed_plugins.json");
  if (!lexists(path)) return {};
  let listed: unknown;
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    listed = isObject(data) ? data.plugins : undefined;
    if (!isObject(listed)) throw new Error("no `plugins` map");
  } catch (error) {
    throw new Error(`Claude Code's list of installed plugins (${path}) cannot be read: ${error instanceof Error ? error.message : error}`);
  }
  const found: Record<string, Data[]> = {};
  for (const [key, entries] of Object.entries(listed)) {
    if (Array.isArray(entries)) found[key] = entries.filter(isObject);
  }
  return found;
}

function toml(text: string, what: string): Data {
  try {
    return Bun.TOML.parse(text);
  } catch (error) {
    throw new Error(`${what}: ${error instanceof Error ? error.message : error}`);
  }
}

// The ids of this plugin name in a Codex config.
export function codexIds(plugin: string, text: string): string[] {
  const tables = toml(text, "The Codex config is not valid TOML").plugins ?? {};
  return isObject(tables) ? Object.keys(tables).filter((key) => key.split("@")[0] === plugin) : [];
}

// Every id to switch off for a run: the plugin under test wherever an agent has it installed, and
// the other plugins the user named.
export function disabledIds(plugin: string, codexText: string, also: Iterable<string> = []): string[] {
  return [...new Set([...Object.keys(installed(plugin)), ...codexIds(plugin, codexText), ...also])].sort(byCodePoint);
}

export function manifest(folder: string): Data {
  try {
    const data = JSON.parse(readFileSync(join(folder, ".claude-plugin", "plugin.json"), "utf8"));
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
}

// {name: folder} for the skills of a plugin folder, in name order: the `skills/` folder, plus the
// folders its plugin.json names under `skills` (they add to the default). A folder holds one
// `<name>/SKILL.md` per skill, or is itself one skill.
export function skills(folder: string): Map<string, string> {
  const top = pure(folder);
  const declared = manifest(top).skills;
  let roots = [joinPure(top, "skills"), ...(Array.isArray(declared) ? declared : [declared]).filter(Boolean).map((p) => joinPure(top, String(p)))];
  if (!declared && !isDir(roots[0])) roots = [top]; // a plugin that is one skill: SKILL.md at its root
  const found = new Map<string, string>();
  const real = realpath(top);
  for (const root of roots) {
    if (!isDir(root) || relativeTo(realpath(root), real) === undefined) continue;
    if (isFile(join(root, "SKILL.md"))) {
      const name = realpath(root) !== real ? basename(root) : String(manifest(top).name || basename(top));
      if (!found.has(name)) found.set(name, root);
    } else if (root !== top) {
      for (const entry of readdirSync(root).sort(byCodePoint)) {
        if (isFile(join(root, entry, "SKILL.md")) && !found.has(entry)) found.set(entry, joinPure(root, entry));
      }
    }
  }
  return new Map([...found].sort(([a], [b]) => byCodePoint(a, b)));
}

// Private data by convention: a checkout's .compound/.local/ holds this plugin's, other tools may keep some in a plugin folder.
export const LOCAL = ".local";
export const SKIP = [".git", LOCAL];
export const RESULTS = ".compound/evals/results"; // the summaries eval runs leave in a plugin folder: output, never what a version is

// A copy of a plugin folder for the run: without its git folder, its `.local` data and the summaries
// of earlier runs (RESULTS: output, never what a version is), and with every link replaced by what
// it points at. The agents get the copy, so a trial cannot write into the folder it came from, and
// the copy's hash covers what a link leads to. Nothing that resolves into the plugin's `.local`, its
// RESULTS or an `exclude` folder (the results folder, the cases file, the hidden paths) is copied,
// whatever link or name leads there, and nothing in a `.local` folder at any depth below the part of
// its path it shares with the source (a plugin may itself live in one).
export function stage(source: string, dest: string, exclude: string[] = []): string {
  const roots = [join(source, LOCAL), join(source, RESULTS), ...exclude].map((root) => realpath(root));
  const base = pureParts(realpath(source));
  const hidden = (real: string) => {
    const parts = pureParts(real);
    let shared = 0;
    while (shared < Math.min(parts.length, base.length) && parts[shared] === base[shared]) shared++;
    return parts.slice(shared).includes(LOCAL) || roots.some((root) => relativeTo(real, root) !== undefined);
  };
  const errors: string[] = [];
  copyTree(source, dest, (folder, name) => SKIP.includes(name) || hidden(realpath(join(folder, name))), errors, new Set());
  if (errors.length) {
    throw new Error(`Could not copy the plugin folder ${source} (a broken link or a link loop?): ${errors.join("; ").slice(0, 300)}`);
  }
  return dest;
}

// Python's shutil.copytree(symlinks=False): links followed, modes and times kept, every error
// collected and the copy carried on. `chain` holds the real folders above, so a link back up stops.
function copyTree(source: string, dest: string, ignore: (folder: string, name: string) => boolean, errors: string[], chain: Set<string>): void {
  const real = realpath(source);
  if (chain.has(real)) {
    errors.push(`${source}: a link back to a folder above it`);
    return;
  }
  let names: string[];
  try {
    names = readdirSync(source);
    if (existsSync(dest) || isLink(dest)) throw new Error(`File exists: '${dest}'`);
    mkdirSync(dest, { recursive: true });
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return;
  }
  const below = new Set([...chain, real]);
  for (const name of names) {
    if (ignore(source, name)) continue;
    const from = join(source, name);
    const to = join(dest, name);
    try {
      const stat = statSync(from);
      if (stat.isDirectory()) copyTree(from, to, ignore, errors, below);
      else if (stat.isFile()) {
        copyFileSync(from, to);
        chmodSync(to, stat.mode & 0o7777);
        utimesSync(to, stat.atime, stat.mtime);
      } else errors.push(`${from}: not a regular file`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  try {
    const stat = statSync(source);
    chmodSync(dest, stat.mode & 0o7777);
    utimesSync(dest, stat.atime, stat.mtime);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
}

// Grok runs on a home of its own for the run, so ~/.grok/skills never loads there; it reads the
// other two, and the folders of grokRoots().
export const USER_SKILLS = [".claude/skills", ".agents/skills", ".codex/skills"];

// [label, folder] of the other skill folders Grok walks, at any depth: ~/.cursor/skills, and each
// `[skills] paths` entry of its config (a folder, or one SKILL.md).
export function grokRoots(configText: string): [string, string][] {
  const what = "The Grok config's [skills] table cannot be read";
  let table: unknown = toml(configText, what).skills;
  if (!table || (Array.isArray(table) && !table.length)) table = {};
  if (!isObject(table)) throw new Error(`${what}: [skills] is no table`);
  const paths = table.paths || [];
  return [["~/.cursor/skills", join(home(), ".cursor/skills")],
    ...(Array.isArray(paths) ? paths : [paths]).map((p): [string, string] => [String(p), expandUser(String(p))])];
}

// [label, folder] of the user-level skill folders Antigravity reads (~/.agents/skills is in
// USER_SKILLS). It runs on your own home, so they are checked, never hidden; ~/.gemini/config/plugins
// is walked whole, for each installed plugin's skills.
export function antigravityRoots(): [string, string][] {
  return [".gemini/config/skills", ".gemini/skills", ".gemini/antigravity-cli/skills", ".gemini/config/plugins"]
    .map((rel) => ["~/" + rel, join(home(), rel)]);
}

// The names among these that a folder holds as a skill (a folder of that name with a SKILL.md), at any depth.
export function heldBelow(root: string, names: Set<string>): Set<string> {
  if (basename(root) === "SKILL.md") return isFile(root) && names.has(basename(dirname(root))) ? new Set([basename(dirname(root))]) : new Set();
  const found = new Set<string>();
  if (isFile(join(root, "SKILL.md")) && names.has(basename(root))) found.add(basename(root));
  const walk = (folder: string) => {
    let entries: string[];
    try {
      entries = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of entries) {
      const path = join(folder, name);
      if (name === ".git" || !isDir(path)) continue;
      if (names.has(name) && isFile(join(path, "SKILL.md"))) found.add(name);
      if (!isLink(path)) walk(path); // a linked skill folder is listed here, never walked
    }
  };
  walk(root);
  return found;
}

// The user-scope skill folders that hold a skill with one of these names: the copy a skills
// installer puts there loads next to, or instead of, the version under test. `roots` are the other
// folders an agent of the run walks (grokRoots).
export function userCopies(names: Iterable<string>, roots: [string, string][] = []): { folder: string; skills: string[] }[] {
  const wanted = new Set(names);
  const found: { folder: string; skills: string[] }[] = [];
  for (const rel of USER_SKILLS) {
    const held = [...wanted].filter((name) => lexists(join(home(), rel, name))).sort(byCodePoint);
    if (held.length) found.push({ folder: "~/" + rel, skills: held });
  }
  for (const [label, root] of roots) {
    const held = [...heldBelow(root, wanted)].sort(byCodePoint);
    if (held.length) found.push({ folder: label, skills: held });
  }
  return found;
}

// One hash over every file below a folder (paths, modes, contents, link targets): the same bytes as
// the Python harness hashed, so a resume compares it with the value a run stored.
export function treeDigest(folder: string | null, skip: string[] = SKIP): string | null {
  if (folder === null) return null;
  const digest = createHash("sha256");
  const walk = (path: string, rel: string) => {
    let entries: string[];
    try {
      entries = readdirSync(path);
    } catch {
      return;
    }
    const dirs: string[] = [];
    const files: string[] = [];
    for (const name of entries) (isDir(join(path, name)) ? dirs : files).push(name);
    const kept = dirs.filter((name) => !skip.includes(name)).sort(byCodePoint);
    const linked = kept.filter((name) => isLink(join(path, name)));
    for (const name of [...files, ...linked].sort(byCodePoint)) {
      const file = join(path, name);
      digest.update(Buffer.from((rel ? `${rel}/${name}` : name) + "\0"));
      if (isLink(file)) digest.update(Buffer.concat([Buffer.from("link "), readlinkSync(file, { encoding: "buffer" })]));
      else {
        digest.update(`${(statSync(file).mode & 0o777).toString(8)} `);
        digest.update(createHash("sha256").update(readFileSync(file)).digest());
      }
      digest.update("\0");
    }
    for (const name of kept) if (!linked.includes(name)) walk(join(path, name), rel ? `${rel}/${name}` : name);
  };
  walk(folder, "");
  return digest.digest("hex");
}

// Unpack one folder of one commit below dest. `git archive` only reads the repository.
function archive(repo: string, sha: string, path: string | null, dest: string): string | null {
  const tarball = join(dest, ".export.tar");
  try {
    const made = spawnSync("git", ["--no-optional-locks", "-C", repo, "archive", "--format=tar", "-o", tarball, sha, ...(path ? [path] : [])],
      { env: gitEnv(), encoding: "utf8" });
    if (made.error) throw made.error;
    if (made.status !== 0) return made.stderr.trim() || "git archive failed";
    const opened = spawnSync("tar", ["-xf", tarball, "-C", dest], { encoding: "utf8" });
    if (opened.error) throw opened.error;
    return opened.status !== 0 ? opened.stderr.trim() || "tar failed" : null;
  } finally {
    rmSync(tarball, { force: true });
  }
}

const makeNew = (folder: string) => {
  if (lexists(folder)) throw new Error(`File exists: '${folder}'`);
  mkdirSync(folder, { recursive: true });
};

// Write the plugin's folder at one commit below dest and return it. Where the plugin lives is read
// from the catalog of that same commit, never from a fixed path.
export function exportPlugin(repo: string, sha: string, plugin: string, dest: string): string {
  makeNew(dest);
  const top = realpath(dest);
  // The catalog only counts a source that is a folder of the checkout. Give it that commit's catalog
  // files and its folder names (empty folders, no file contents) to read, then drop them.
  const probe = join(top, ".catalog");
  mkdirSync(probe);
  let found = new Map<string, string>();
  let rel: string | undefined;
  try {
    const error = archive(repo, sha, ".claude-plugin", probe);
    if (!error) {
      for (const folder of git(repo, "ls-tree", "-r", "-d", "--name-only", "-z", sha).split("\0")) {
        if (folder) mkdirSync(join(probe, folder), { recursive: true });
      }
      found = catalog(probe);
    }
    const source = found.get(plugin);
    rel = source === undefined ? undefined : relativeTo(source, probe);
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
  if (rel === undefined) {
    throw new Error(`${plugin} is not in the catalog of ${repo} at ${sha.slice(0, 12)} (it lists: ${[...found.keys()].sort(byCodePoint).join(", ") || "nothing"})`);
  }
  const error = archive(repo, sha, rel === "." ? null : rel, top);
  const folder = rel === "." ? top : join(top, rel);
  if (error || !isDir(folder)) throw new Error(`Could not export ${plugin} at ${sha.slice(0, 12)}: ${error || "its folder is not in that commit"}`);
  return folder;
}

// [id, install record, folder] of the installed copy an `installed` version names. The folder must
// be an absolute path that exists: an empty one would stage the current folder instead.
export function installPath(spec: Data, plugin: string): [string, Data, string] {
  const found = installed(plugin);
  const ids = spec.id ? [spec.id] : Object.keys(found).sort(byCodePoint);
  if (ids.length !== 1 || !Object.hasOwn(found, ids[0]) || !found[ids[0]].length) {
    throw new Error(`${plugin}: expected one installed id, found ${Object.keys(found).sort(byCodePoint).join(", ") || "none"}; `
      + "write installed:<name>@<marketplace>");
  }
  const entries = found[ids[0]];
  const entry = entries.find((e) => e.scope === "user")
    ?? entries.reduce((best, e) => (String(e.lastUpdated || "") > String(best.lastUpdated || "") ? e : best));
  const raw = entry.installPath;
  if (typeof raw !== "string" || !raw || !expandUser(raw).startsWith("/")) {
    throw new Error(`${ids[0]}: Claude Code's list gives no absolute install path (${typeof raw === "string" ? `'${raw}'` : "None"})`);
  }
  const folder = expandUser(raw);
  if (!isDir(folder)) throw new Error(`${ids[0]}: the installed copy is not at ${folder}`);
  return [ids[0], entry, realpath(folder)];
}

// The staged copy, when its plugin.json names this plugin or no plugin at all.
function named(folder: string, plugin: string): string {
  const name = manifest(folder).name;
  if (name && name !== plugin) throw new Error(`The folder given for ${plugin} holds the plugin ${name}`);
  return folder;
}

// Fill in one version: `folder` (its plugin folder, null for the no-plugin arm) and the commit it
// stands for. Every version is a copy below dest: a ref is exported there, a folder and an installed
// copy are copied there. Nothing is run from where it lives.
export function resolve(spec: Data, plugin: string, repo: string | null, dest: string, exclude: string[] = []): Data {
  const kind = spec.kind;
  if (kind === "none") return { ...spec, folder: null, commit: null };
  if (kind === "ref") {
    if (repo === null) throw new Error(`No source checkout for ${plugin}: add its repository to ATLAS_COMPOUND_REPO or pass --repo`);
    let sha: string;
    try {
      sha = git(repo, "rev-parse", "--verify", "--end-of-options", spec.ref + "^{commit}");
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      throw new Error(`No commit '${spec.ref}' in ${repo}`);
    }
    return { ...spec, commit: sha, folder: exportPlugin(repo, sha, plugin, dest) };
  }
  if (kind === "path") {
    const folder = realpath(expandUser(spec.path));
    if (!isDir(folder)) throw new Error(`No plugin folder at ${spec.path}`);
    let commit: string | null = null;
    let dirty: boolean | null = null;
    try {
      commit = git(folder, "rev-parse", "HEAD");
      dirty = Boolean(git(folder, "status", "--porcelain", "--", ".", `:(exclude)${RESULTS}`));
    } catch {
      [commit, dirty] = [null, null];
    }
    return { ...spec, path: folder, folder: named(stage(folder, dest, exclude), plugin), commit, dirty };
  }
  if (kind === "installed") {
    const [id, entry, folder] = installPath(spec, plugin);
    return { ...spec, id, path: folder, folder: named(stage(folder, dest, exclude), plugin), commit: entry.gitCommitSha ?? null,
      plugin_version: entry.version ?? null };
  }
  throw new Error(`Unknown version kind ${kind}`);
}

// What the manifest keeps of a version: everything but the run-time folder.
export function recorded(version: Data): Data {
  return Object.fromEntries(Object.entries(version).filter(([key]) => key !== "folder"));
}
