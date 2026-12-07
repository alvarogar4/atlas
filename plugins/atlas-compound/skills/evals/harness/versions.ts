// The versions of the plugin under test: where each one comes from, and which installed copies have
// to be switched off so that only the version under test is loaded. Nothing here writes to a
// plugin's repository or to an installed plugin.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { catalog, expandUser, gitEnv, home, realpathLoose } from "../../setup/tools/config.ts";
import { type Data, isObject } from "./agents.ts";

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;

export type VersionSpec = Data & { kind: "none" | "ref" | "path" | "installed" };

// Git about one folder: without optional locks, and in an environment that cannot point it at
// another repository. Its output without the last line break; a failed command throws.
export function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["--no-optional-locks", "-C", folder, ...args], { env: gitEnv(), encoding: "utf8", maxBuffer: 1 << 30 });
  if (done.error) throw done.error;
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.trim()}`);
  return done.stdout.replace(/\n+$/, "");
}

const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const inside = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

// The repository a --repo names: the top of its work tree, or the git folder of a bare one.
export function checkout(folder: string): string {
  for (const question of ["--show-toplevel", "--absolute-git-dir"]) {
    try {
      return realpathLoose(git(folder, "rev-parse", question));
    } catch {
      // Not this kind of repository: try the next question.
    }
  }
  throw new Error(`--repo ${folder} is not a git repository`);
}

// NAME=ref:<git ref> | NAME=path:<plugin folder> | NAME=installed[:<id>] | NAME=none. A bare
// NAME=<git ref> is a ref; a bare `none` or `installed` names itself. The versions keep their order.
export function parseSpecs(values: string[]): Map<string, VersionSpec> {
  const versions = new Map<string, VersionSpec>();
  for (const pair of values.join(",").split(",")) {
    const at = pair.indexOf("=");
    const name = at < 0 ? pair : pair.slice(0, at);
    const spec = at < 0 ? (name === "none" || name === "installed" ? name : "") : pair.slice(at + 1);
    if (!NAME.test(name) || versions.has(name)) throw new Error(`Invalid or duplicate version name: ${name}`);
    const [kind, value] = spec.includes(":") ? [spec.slice(0, spec.indexOf(":")), spec.slice(spec.indexOf(":") + 1)] : [spec, ""];
    if (spec === "none") versions.set(name, { kind: "none" });
    else if (kind === "installed") versions.set(name, { kind: "installed", id: value || null });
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

// {id: [install records]} for every plugin Claude Code has installed. No list is no plugin; a list
// that cannot be read is an error, never an empty list: the run would leave a copy on.
export function inventory(): Record<string, Data[]> {
  const path = join(claudeDir(), "plugins", "installed_plugins.json");
  if (!existsSync(path)) return {};
  let listed: unknown;
  try {
    listed = JSON.parse(readFileSync(path, "utf8")).plugins;
    if (!isObject(listed)) throw new Error("no `plugins` map");
  } catch (error) {
    throw new Error(`Claude Code's list of installed plugins (${path}) cannot be read: ${(error as Error).message}`);
  }
  return Object.fromEntries(Object.entries(listed).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter(isObject)]));
}

// {id: [install records]} for every `<plugin>@<marketplace>` id of this plugin.
export function installed(plugin: string): Record<string, Data[]> {
  return Object.fromEntries(Object.entries(inventory()).filter(([key]) => key.split("@")[0] === plugin));
}

function toml(text: string, what: string): Data {
  try {
    return Bun.TOML.parse(text);
  } catch (error) {
    throw new Error(`${what}: ${(error as Error).message}`);
  }
}

// Every id to switch off for a run: the plugin under test wherever Claude Code or Codex has it, and
// the other plugins the user named.
export function disabledIds(plugin: string, codexText: string, also: Iterable<string> = []): string[] {
  const tables = toml(codexText, "The Codex config is not valid TOML").plugins;
  const codex = isObject(tables) ? Object.keys(tables).filter((key) => key.split("@")[0] === plugin) : [];
  return [...new Set([...Object.keys(installed(plugin)), ...codex, ...also])].sort();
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
// folders its plugin.json names under `skills`. A folder holds one `<name>/SKILL.md` per skill, or is
// itself one skill.
export function skills(folder: string): Map<string, string> {
  const declared = manifest(folder).skills;
  let roots = [join(folder, "skills"), ...[declared].flat().filter(Boolean).map((p) => join(folder, String(p)))];
  if (!declared && !isDir(roots[0])) roots = [folder]; // a plugin that is one skill: SKILL.md at its root
  const found = new Map<string, string>();
  const top = realpathLoose(folder);
  for (const root of roots) {
    if (!isDir(root) || !inside(realpathLoose(root), top)) continue;
    if (isFile(join(root, "SKILL.md"))) {
      const name = realpathLoose(root) !== top ? basename(root) : String(manifest(folder).name || basename(folder));
      if (!found.has(name)) found.set(name, root);
    } else if (root !== folder) {
      for (const entry of readdirSync(root)) if (isFile(join(root, entry, "SKILL.md")) && !found.has(entry)) found.set(entry, join(root, entry));
    }
  }
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
}

// Private data by convention: a checkout's .compound/.local/ holds this plugin's.
export const LOCAL = ".local";
export const SKIP = [".git", LOCAL];
export const RESULTS = ".compound/evals/results"; // the summaries eval runs leave in a plugin folder: output, never what a version is

// A copy of a plugin folder for the run, every link replaced by what it points at: the agents get the
// copy, so a trial cannot write into the folder it came from, and the copy's hash covers what a link
// leads to. Nothing named .git or .local, and nothing that resolves into the plugin's .local, its
// RESULTS or an `exclude` path (the results folder, the cases file, the hidden paths), is copied.
export function stage(source: string, dest: string, exclude: string[] = []): string {
  const roots = [join(source, LOCAL), join(source, RESULTS), ...exclude].map(realpathLoose);
  mkdirSync(dirname(dest), { recursive: true });
  try {
    cpSync(source, dest, {
      recursive: true, dereference: true, preserveTimestamps: true, errorOnExist: true, force: false,
      filter: (path) => !SKIP.includes(basename(path)) && !roots.some((root) => inside(realpathLoose(path), root)),
    });
  } catch (error) {
    throw new Error(`Could not copy the plugin folder ${source}: ${(error as Error).message}`);
  }
  return dest;
}

// Grok runs on a home of its own for the run, so ~/.grok/skills never loads there; it reads the
// other two, and the folders of grokRoots().
export const USER_SKILLS = [".claude/skills", ".agents/skills", ".codex/skills"];

// [label, folder] of the other skill folders Grok walks: ~/.cursor/skills, and each `[skills] paths`
// entry of its config.
export function grokRoots(configText: string): [string, string][] {
  const table = toml(configText, "The Grok config cannot be read").skills;
  const paths = isObject(table) ? table.paths || [] : [];
  return [["~/.cursor/skills", join(home(), ".cursor/skills")], ...[paths].flat().map((p): [string, string] => [String(p), expandUser(String(p))])];
}

// [label, folder] of the user-level skill folders Antigravity reads (~/.agents/skills is in
// USER_SKILLS). It runs on your own home, so they are checked, never hidden.
export function antigravityRoots(): [string, string][] {
  return [".gemini/config/skills", ".gemini/skills", ".gemini/antigravity-cli/skills", ".gemini/config/plugins"].map((rel) => ["~/" + rel, join(home(), rel)]);
}

// The names among these that a folder holds as a skill (a folder of that name with a SKILL.md), at any depth.
function heldBelow(root: string, names: Set<string>): string[] {
  if (basename(root) === "SKILL.md") return isFile(root) && names.has(basename(dirname(root))) ? [basename(dirname(root))] : [];
  const found = new Set<string>();
  const walk = (folder: string) => {
    if (names.has(basename(folder)) && isFile(join(folder, "SKILL.md"))) found.add(basename(folder));
    if (isLink(folder) && folder !== root) return; // a linked skill folder is listed, never walked
    for (const name of isDir(folder) ? readdirSync(folder) : []) if (name !== ".git" && isDir(join(folder, name))) walk(join(folder, name));
  };
  walk(root);
  return [...found].sort();
}

// The user-scope skill folders that hold a skill with one of these names: such a copy loads next to,
// or instead of, the version under test. `roots` are the other folders an agent of the run walks.
export function userCopies(names: Iterable<string>, roots: [string, string][] = []): { folder: string; skills: string[] }[] {
  const wanted = new Set(names);
  const found: { folder: string; skills: string[] }[] = [];
  for (const rel of USER_SKILLS) {
    const held = [...wanted].filter((name) => existsSync(join(home(), rel, name)) || isLink(join(home(), rel, name))).sort();
    if (held.length) found.push({ folder: "~/" + rel, skills: held });
  }
  for (const [label, root] of roots) {
    const held = heldBelow(root, wanted);
    if (held.length) found.push({ folder: label, skills: held });
  }
  return found;
}

// One hash over every file below a folder (paths, modes, contents, link targets).
export function treeDigest(folder: string | null, skip: string[] = SKIP): string | null {
  if (folder === null) return null;
  const digest = createHash("sha256");
  const walk = (path: string, rel: string) => {
    const names = isDir(path) ? readdirSync(path).sort() : [];
    const folders = names.filter((name) => isDir(join(path, name)) && !isLink(join(path, name)));
    for (const name of names.filter((n) => !folders.includes(n) && !skip.includes(n))) {
      const file = join(path, name);
      digest.update(`${rel}${name}\0`);
      if (isLink(file)) digest.update(`link ${readlinkSync(file)}`);
      else digest.update(`${(statSync(file).mode & 0o777).toString(8)} `).update(createHash("sha256").update(readFileSync(file)).digest());
      digest.update("\0");
    }
    for (const name of folders) if (!skip.includes(name)) walk(join(path, name), `${rel}${name}/`);
  };
  walk(folder, "");
  return digest.digest("hex");
}

// Unpack one folder of one commit below dest. `git archive` only reads the repository.
function archive(repo: string, sha: string, path: string | null, dest: string): string | null {
  const tarball = join(dest, ".export.tar");
  try {
    const made = spawnSync("git", ["--no-optional-locks", "-C", repo, "archive", "--format=tar", "-o", tarball, sha, ...(path ? [path] : [])], { env: gitEnv(), encoding: "utf8" });
    if (made.status !== 0) return made.stderr?.trim() || "git archive failed";
    const opened = spawnSync("tar", ["-xf", tarball, "-C", dest], { encoding: "utf8" });
    return opened.status !== 0 ? opened.stderr?.trim() || "tar failed" : null;
  } finally {
    rmSync(tarball, { force: true });
  }
}

// Write the plugin's folder at one commit below dest and return it. Where the plugin lives is read
// from the catalog of that same commit: its catalog files and its folder names, then dropped.
export function exportPlugin(repo: string, sha: string, plugin: string, dest: string): string {
  if (existsSync(dest)) throw new Error(`File exists: '${dest}'`);
  mkdirSync(join(dest, ".catalog"), { recursive: true });
  const top = realpathLoose(dest);
  const probe = join(top, ".catalog");
  let found = new Map<string, string>();
  try {
    if (!archive(repo, sha, ".claude-plugin", probe)) {
      for (const folder of git(repo, "ls-tree", "-r", "-d", "--name-only", "-z", sha).split("\0")) if (folder) mkdirSync(join(probe, folder), { recursive: true });
      found = catalog(probe);
    }
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
  const source = found.get(plugin);
  if (source === undefined) throw new Error(`${plugin} is not in the catalog of ${repo} at ${sha.slice(0, 12)} (it lists: ${[...found.keys()].sort().join(", ") || "nothing"})`);
  const rel = relative(probe, source);
  const error = archive(repo, sha, rel || null, top);
  const folder = join(top, rel);
  if (error || !isDir(folder)) throw new Error(`Could not export ${plugin} at ${sha.slice(0, 12)}: ${error || "its folder is not in that commit"}`);
  return folder;
}

// [id, install record, folder] of the installed copy an `installed` version names: the user scope
// first, else the latest one.
export function installPath(spec: Data, plugin: string): [string, Data, string] {
  const found = installed(plugin);
  const ids = spec.id ? [spec.id] : Object.keys(found).sort();
  if (ids.length !== 1 || !found[ids[0]]?.length) {
    throw new Error(`${plugin}: expected one installed id, found ${Object.keys(found).sort().join(", ") || "none"}; write installed:<name>@<marketplace>`);
  }
  const entries = found[ids[0]];
  const entry = entries.find((e) => e.scope === "user") ?? entries.reduce((best, e) => (String(e.lastUpdated || "") > String(best.lastUpdated || "") ? e : best));
  const folder = typeof entry.installPath === "string" ? expandUser(entry.installPath) : "";
  if (!folder.startsWith("/") || !isDir(folder)) throw new Error(`${ids[0]}: the installed copy is not at '${folder}'`);
  return [ids[0], entry, realpathLoose(folder)];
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
  if (spec.kind === "none") return { ...spec, folder: null, commit: null };
  if (spec.kind === "ref") {
    if (repo === null) throw new Error(`No source checkout for ${plugin}: add its repository to ATLAS_COMPOUND_REPO or pass --repo`);
    let sha: string;
    try {
      sha = git(repo, "rev-parse", "--verify", "--end-of-options", `${spec.ref}^{commit}`);
    } catch {
      throw new Error(`No commit '${spec.ref}' in ${repo}`);
    }
    return { ...spec, commit: sha, folder: exportPlugin(repo, sha, plugin, dest) };
  }
  if (spec.kind === "path") {
    const folder = realpathLoose(expandUser(spec.path));
    if (!isDir(folder)) throw new Error(`No plugin folder at ${spec.path}`);
    let [commit, dirty]: [string | null, boolean | null] = [null, null];
    try {
      commit = git(folder, "rev-parse", "HEAD");
      dirty = Boolean(git(folder, "status", "--porcelain", "--", ".", `:(exclude)${RESULTS}`));
    } catch {
      [commit, dirty] = [null, null];
    }
    return { ...spec, path: folder, folder: named(stage(folder, dest, exclude), plugin), commit, dirty };
  }
  if (spec.kind === "installed") {
    const [id, entry, folder] = installPath(spec, plugin);
    return { ...spec, id, path: folder, folder: named(stage(folder, dest, exclude), plugin), commit: entry.gitCommitSha ?? null, plugin_version: entry.version ?? null };
  }
  throw new Error(`Unknown version kind ${spec.kind}`);
}

// What the manifest keeps of a version: everything but the run-time folder.
export function recorded(version: Data): Data {
  const { folder, ...rest } = version;
  return rest;
}
