// Settings shared by every atlas-compound tool: the Atlas config file (read one key at a time, never
// whole), the machine tag, the plugin source checkouts and what they hold, and the folders the loop
// writes to. Nothing here talks to the network.
//
//   bun config.ts show                      what this machine resolves to (writes nothing)
//   bun config.ts get KEY                   one key (every line of a repeated key)
//   bun config.ts set KEY VALUE [--add]
//   bun config.ts unset KEY [VALUE]
//   bun config.ts statusline on|off [antigravity]   Claude Code's status line, or Antigravity's
//   bun config.ts copies                    the enabled copies of this plugin, per agent, when one has two
//
// Keys (in ${ATLAS_CONFIG:-~/.config/atlas/.env}, plain `KEY=value` lines): ATLAS_COMPOUND_REPO (a
// plugin source checkout, one line each), ATLAS_MACHINE, ATLAS_COMPOUND_LOG, ATLAS_COMPOUND_DATA,
// ATLAS_COMPOUND_CASES, ATLAS_COMPOUND_SCRUB.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  accessSync, chmodSync, closeSync, constants, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync,
  readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { agyEnabled, READERS } from "./copies.ts";

export class ConfigError extends Error {}

export const MACHINE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const PLUGIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/; // a plugin name is used as a folder name
export const MACHINE_ID = "machine-id"; // <state folder>/machine-id: the tag when the config sets no ATLAS_MACHINE
export const WHOLE_CHECKOUT = "_repo"; // the plugin folder of data about a whole checkout
// The one line of <checkout root>/.compound/.local/.gitignore: inside the private folder itself, so
// it needs no commit, and it keeps every file beside it, itself included, out of `git add -A`.
export const LOCAL_IGNORE = "*\n";
export const GIT_PLACE = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX"] as const;
const KEY = /^[A-Z][A-Z0-9_]*$/;
const SPACE = "[\\t\\n\\v\\f\\r ]";
const REPEATED = ["ATLAS_COMPOUND_REPO"]; // one line per value: `set ... --add` adds one, `unset KEY VALUE` removes one
const HERE = import.meta.dir;
const PLUGIN_DIR = resolve(HERE, "..", "..", "..");

export function home(): string {
  return process.env.HOME || homedir();
}

export function expandUser(path: string): string {
  return path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path;
}

// The message of a system error as the system words it ("Permission denied").
function why(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const said = /^[A-Z]+: ([^,]+)/.exec(text)?.[1] ?? text;
  return said.charAt(0).toUpperCase() + said.slice(1);
}

const code = (error: unknown) => (error instanceof Error && "code" in error ? String(error.code) : "");

// --- the config file ------------------------------------------------------------------------

// ATLAS_CONFIG, an absolute path as the log hook reads it, else ~/.config/atlas/.env.
export function configPath(): string {
  const raw = process.env.ATLAS_CONFIG;
  if (raw && !raw.startsWith("/")) throw new ConfigError(`ATLAS_CONFIG=${JSON.stringify(raw)}: use an absolute path`);
  return raw || join(home(), ".config", "atlas", ".env");
}

// The file's lines, one byte per character (latin1), so bytes that are not UTF-8 come back as they
// were when the file is written again; [] when there is no file. A file that cannot be read is an
// error, so nothing falls back to a default or to an exported variable.
function lines(path: string): string[] {
  let text: string;
  try {
    text = readFileSync(path).toString("latin1");
  } catch (error) {
    if (code(error) === "ENOENT") return [];
    throw new ConfigError(`CONFIG NOT READABLE: ${path}: ${why(error)}`);
  }
  if (!text) return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

const utf8 = (latin1: string) => Buffer.from(latin1, "latin1").toString("utf8");
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const ESCAPED = /([\udc80-\udcff])/u; // a byte that is not UTF-8, as escaped() writes it

// Bytes (one per character) read as Python's surrogateescape reads them: UTF-8, and each byte that is
// not part of a character as U+DC80 plus the byte. Two texts are equal exactly when their bytes are.
function escaped(latin1: string): string {
  const b = Buffer.from(latin1, "latin1");
  try {
    return strictUtf8.decode(b);
  } catch {}
  let out = "";
  for (let i = 0; i < b.length;) {
    const n = b[i] < 0x80 ? 1 : b[i] >= 0xc2 && b[i] <= 0xdf ? 2 : b[i] >= 0xe0 && b[i] <= 0xef ? 3 : b[i] >= 0xf0 && b[i] <= 0xf4 ? 4 : 0;
    try {
      if (!n || i + n > b.length) throw new Error("not a character");
      out += strictUtf8.decode(b.subarray(i, i + n));
      i += n;
    } catch {
      out += String.fromCharCode(0xdc00 + b[i++]);
    }
  }
  return out;
}

// Text as bytes (one per character): UTF-8, and an escaped byte as the byte itself.
const bytes = (text: string) => text.split(ESCAPED)
  .map((part, i) => (i % 2 ? String.fromCharCode(part.charCodeAt(0) - 0xdc00) : Buffer.from(part, "utf8").toString("latin1"))).join("");

function pattern(name: string): RegExp {
  if (!KEY.test(name)) throw new Error(`not a config key: ${JSON.stringify(name)}`);
  return new RegExp(`^${SPACE}*(?:export${SPACE}+)?${name}${SPACE}*=([^\\n]*)`);
}

// Python's str.strip() takes off both ends what str.isspace() is true for: not U+FEFF, which trim() takes.
const PY_SPACE = /[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

function strip(text: string): string {
  let start = 0, end = text.length;
  while (start < end && PY_SPACE.test(text[start])) start++;
  while (end > start && PY_SPACE.test(text[end - 1])) end--;
  return text.slice(start, end);
}

// A value as written, without the quotes around it; a leading ~/ is the home folder.
function value(raw: string): string {
  let v = strip(raw).replaceAll("\r", "");
  if (v.length >= 2 && v[0] === v.at(-1) && `"'`.includes(v[0])) v = v.slice(1, -1);
  return expandUser(v);
}

// Whether a line's value (one byte per character) is `text`: its bytes are exactly the bytes of text,
// once both are read as value() reads them. A byte that is not UTF-8 is named by its escape (escaped()).
function holds(raw: string, text: string): boolean {
  return value(escaped(raw)) === value(text);
}

// Every value the file assigns to one key, in file order, empty ones included.
function assigned(name: string, path?: string): string[] {
  const find = pattern(name);
  return lines(path ?? configPath()).flatMap((line) => {
    const found = find.exec(line);
    return found ? [value(utf8(found[1]))] : [];
  });
}

// Every value of one key, in file order. An exported variable of the same name replaces every line
// of the file (env = false reads the file only), once the file is known to be readable.
export function readKeys(name: string, env = true, path?: string): string[] {
  pattern(name);
  const exported = process.env[name];
  if (env && exported) {
    lines(path ?? configPath());
    return [value(exported)];
  }
  return assigned(name, path).filter(Boolean);
}

// The value of one key, or undefined. The last line wins, so a later empty line switches the key off.
export function readKey(name: string, env = true, path?: string): string | undefined {
  pattern(name);
  const exported = process.env[name];
  if (env && exported) {
    lines(path ?? configPath());
    return value(exported);
  }
  return assigned(name, path).at(-1) || undefined;
}

// Python's Path.resolve(): the system resolves the part that exists, the rest is added as written.
export function realpathLoose(path: string): string {
  const full = resolve(path);
  try {
    return realpathSync.native(full);
  } catch {
    const parent = dirname(full);
    return parent === full ? full : join(realpathLoose(parent), basename(full));
  }
}

// Where a write to a path lands: the end of its links, also a target that does not exist yet. The
// path is read one name at a time, as the system reads it: a link is followed where it is met, so a
// `..` after a linked folder goes up from that folder's real place.
function linkEnd(path: string): string {
  const todo = (isAbsolute(path) ? path : `${process.cwd()}/${path}`).split("/").reverse();
  let at = "/";
  let hops = 0;
  while (todo.length) {
    const name = todo.pop()!;
    if (!name || name === ".") continue;
    if (name === "..") {
      // The system goes up only from a folder that is there: a name made later cannot be gone through.
      let folder = false;
      try {
        folder = statSync(at).isDirectory();
      } catch {}
      if (!folder) throw new ConfigError(`${path}: ${at}: no such folder to go up from`);
      at = dirname(at);
      continue;
    }
    const next = join(at, name);
    let raw: Buffer;
    try {
      raw = readlinkSync(next, "buffer");
    } catch {
      at = next; // not a link, or not there yet
      continue;
    }
    let link: string;
    try {
      link = strictUtf8.decode(raw);
    } catch {
      throw new ConfigError(`${path}: ${next} points to a name that is not UTF-8`);
    }
    if (++hops > 40) throw new ConfigError(`${path}: too many levels of symbolic links`);
    if (link.startsWith("/")) at = "/";
    todo.push(...link.split("/").reverse());
  }
  return at;
}

// Write a file in one rename, keeping its mode (0600 for a new one): a kill never leaves half a file.
// A file that is a link keeps being one: its target is rewritten, or made when it is not there yet.
export function replaceFile(path: string, text: string | Uint8Array): void {
  const target = linkEnd(path);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  let mode = 0o600;
  try {
    mode = statSync(target).mode & 0o777;
  } catch {}
  const tmp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    chmodSync(tmp, mode);
    renameSync(tmp, target);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

function rewrite<T>(path: string | undefined, change: (lines: string[]) => [string[] | undefined, T]): T {
  const file = path ?? configPath();
  const old = lines(file);
  const [fresh, result] = change(old);
  if (fresh && fresh.join("\n") !== old.join("\n")) replaceFile(file, Buffer.from(fresh.map((l) => `${l}\n`).join(""), "latin1"));
  return result;
}

// Set one key and leave every other line as it is. With add the line is appended unless the same
// value is already there (repeated keys); otherwise the key's lines are replaced by one.
export function writeKey(name: string, text: string, add = false, path?: string): string {
  const find = pattern(name);
  if (/[\n\r\0]/.test(text)) throw new Error("a config value sits on one line");
  const file = path ?? configPath();
  return rewrite(file, (old) => {
    let line = bytes(`${name}=${text}`);
    const hits = old.flatMap((l, i) => (find.test(l) ? [i] : []));
    if (add) {
      if (hits.some((i) => holds(find.exec(old[i])?.[1] ?? "", text))) return [undefined, file];
      return [[...old, line], file];
    }
    if (!hits.length) return [[...old, line], file];
    if (new RegExp(`^${SPACE}*export${SPACE}`).test(old[hits[0]])) line = `export ${line}`; // a file a shell sources keeps its export
    return [old.flatMap((l, i) => (i === hits[0] ? [line] : hits.includes(i) ? [] : [l])), file];
  });
}

// Drop a key's lines (only the ones holding `text` when given). Returns how many went.
export function removeKey(name: string, text?: string, path?: string): number {
  const find = pattern(name);
  return rewrite(path, (old) => {
    const goes = (line: string) => {
      const found = find.exec(line);
      return Boolean(found) && (text === undefined || holds(found?.[1] ?? "", text));
    };
    const kept = old.filter((line) => !goes(line));
    return [kept, old.length - kept.length];
  });
}

// --- machine tag ----------------------------------------------------------------------------

// ${XDG_STATE_HOME:-~/.local/state}/atlas/compound; a relative XDG_STATE_HOME is ignored, as the XDG
// spec says.
export function stateDir(): string {
  const state = process.env.XDG_STATE_HOME;
  return join(state?.startsWith("/") ? state : join(home(), ".local", "state"), "atlas", "compound");
}

function readTag(path: string): string {
  const tag = readFileSync(path, "latin1").trim();
  if (!MACHINE.test(tag)) throw new ConfigError(`${path} holds no machine tag: remove it (a new tag is made), or set ATLAS_MACHINE`);
  return tag;
}

// This machine's tag when the config sets no ATLAS_MACHINE: `machine-` and 8 random hex digits, made
// the first time it is needed and kept in <state folder>/machine-id. Random, so it says nothing about
// the machine; in the state folder, so a data folder several machines share never shares it. Two
// processes that make it at once agree: each links a file of its own in place, the first wins.
function machineId(): string {
  const path = join(stateDir(), MACHINE_ID);
  try {
    if (!existsSync(path)) {
      mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
      const mine = join(stateDir(), `.${MACHINE_ID}.${process.pid}.${randomBytes(4).toString("hex")}`);
      const fd = openSync(mine, "wx", 0o600);
      try {
        try {
          const tag = Buffer.from(`machine-${randomBytes(4).toString("hex")}\n`);
          if (writeSync(fd, tag) !== tag.length) throw new Error("machine-id not written whole");
        } finally {
          closeSync(fd);
        }
        linkSync(mine, path);
      } catch (error) {
        if (code(error) !== "EEXIST") throw error;
      } finally {
        unlinkSync(mine);
      }
    }
    return readTag(path);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${path}: ${why(error)}. Set ATLAS_MACHINE, or make the folder writable`);
  }
}

function configured(env: boolean, path?: string): string | undefined {
  const tag = readKey("ATLAS_MACHINE", env, path);
  if (tag !== undefined && !MACHINE.test(tag)) {
    throw new ConfigError(`ATLAS_MACHINE=${JSON.stringify(tag)}: use lower-case letters, digits, - or _, at most 32, starting with a letter or a digit`);
  }
  return tag;
}

// The tag every record and path of this machine carries: ATLAS_MACHINE, or the random one kept in the
// state folder, made when missing.
export function machine(env = true, path?: string): string {
  return configured(env, path) ?? machineId();
}

// The same tag, read only: null when the config sets none and no machine-id is made yet.
export function machineIfMade(env = true, path?: string): string | null {
  const tag = configured(env, path);
  if (tag !== undefined) return tag;
  const file = join(stateDir(), MACHINE_ID);
  try {
    return existsSync(file) ? readTag(file) : null;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${file}: ${why(error)}`);
  }
}

// --- plugin sources -------------------------------------------------------------------------

// The environment for a git call about a folder: without the variables that point git at another
// repository (a git hook sets them), and with replacement refs off, so git reads the objects it sends.
export function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !(GIT_PLACE as readonly string[]).includes(k)) env[k] = v;
  env.GIT_NO_REPLACE_OBJECTS = "1";
  return env;
}

// `git -C folder ...` and its output, trimmed; undefined when it fails. A question never rewrites
// the checkout's index.
export function git(folder: string, ...args: string[]): string | undefined {
  const done = spawnSync("git", ["--no-optional-locks", "-C", folder, ...args], { env: gitEnv(), timeout: 20_000, encoding: "utf8" });
  return done.status === 0 ? done.stdout.trim() : undefined;
}

// The main checkout a folder belongs to: a linked worktree is replaced by the checkout that owns it,
// because loop data never lives in a worktree. A folder outside git is itself.
export function mainCheckout(folder: string): string {
  const top = git(folder, "rev-parse", "--show-toplevel");
  if (!top) return folder;
  const common = git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return common && basename(common) === ".git" ? dirname(common) : top;
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

// The configured source checkouts that exist, each as its main checkout, in config order.
export function repos(env = true, path?: string): string[] {
  const found: string[] = [];
  for (const raw of readKeys("ATLAS_COMPOUND_REPO", env, path)) {
    const folder = expandUser(raw);
    if (!isDir(folder)) continue;
    const root = mainCheckout(realpathLoose(folder));
    if (!found.includes(root)) found.push(root);
  }
  return found;
}

// [data, state] of a JSON file: state is "ok", "missing" or "invalid".
function json(path: string): [Record<string, unknown> | undefined, "ok" | "missing" | "invalid"] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return [undefined, code(error) === "ENOENT" ? "missing" : "invalid"];
  }
  return typeof data === "object" && data !== null && !Array.isArray(data) ? [data as Record<string, unknown>, "ok"] : [undefined, "invalid"];
}

const within = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

// The plugins a checkout holds: name → source folder. A marketplace lists them in
// .claude-plugin/marketplace.json (only sources that are folders of this checkout count); a
// repository that is one plugin has .claude-plugin/plugin.json at its root.
export function catalog(repo: string): Map<string, string> {
  const found = new Map<string, string>();
  const root = realpathLoose(repo);
  const [market] = json(join(root, ".claude-plugin", "marketplace.json"));
  if (market) {
    const meta = market.metadata;
    const base = typeof meta === "object" && meta !== null && typeof (meta as Record<string, unknown>).pluginRoot === "string"
      ? String((meta as Record<string, unknown>).pluginRoot) : "";
    const entries = Array.isArray(market.plugins) ? market.plugins : [];
    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null) continue;
      const { name, source } = entry as Record<string, unknown>;
      if (typeof name !== "string" || typeof source !== "string" || !PLUGIN.test(name) || found.has(name)) continue;
      const folder = realpathLoose(resolve(root, base, source));
      if (within(folder, root) && isDir(folder)) found.set(name, folder);
    }
  }
  const [manifest] = json(join(root, ".claude-plugin", "plugin.json"));
  if (manifest && typeof manifest.name === "string" && PLUGIN.test(manifest.name) && !found.has(manifest.name)) found.set(manifest.name, root);
  return found;
}

// Whether the checkout has a catalog that can be read.
export function catalogState(repo: string): "ok" | "missing" | "invalid" {
  const states = ["marketplace.json", "plugin.json"].map((name) => json(join(repo, ".claude-plugin", name))[1]);
  return states.includes("invalid") ? "invalid" : states.includes("ok") ? "ok" : "missing";
}

// Every plugin of every configured checkout: name → [source folder, repo root]. The first wins.
export function plugins(env = true, path?: string): Map<string, [string, string]> {
  const found = new Map<string, [string, string]>();
  for (const repo of repos(env, path)) for (const [name, folder] of catalog(repo)) if (!found.has(name)) found.set(name, [folder, repo]);
  return found;
}

export function pluginSource(name: string, env = true, path?: string): [string, string] | undefined {
  return plugins(env, path).get(name);
}

// Every [source folder, repo root] that lists a plugin name, in config order. More than one means the
// name is ambiguous (a repository and its fork): a tool that sends something out asks which one.
export function pluginMatches(name: string, env = true, path?: string): [string, string][] {
  return repos(env, path).flatMap((repo) => {
    const folder = catalog(repo).get(name);
    return folder ? [[folder, repo] as [string, string]] : [];
  });
}

const GITHUB_HOST = /^(?:ssh\.)?github\.com$/i;
const GITHUB_ALIAS = /^github\.com-[A-Za-z0-9_-]+$/i; // github.com-work: an ssh alias, as GitHub's docs name them
const SLUG = "([A-Za-z0-9][A-Za-z0-9._-]*)/([A-Za-z0-9._-]+?)(?:\\.git)?/?";

// owner/name from a github.com remote URL, or undefined. Only the two names: never a credential, a
// port or a query. Another host, GitHub Enterprise included, is not GitHub here. An ssh alias
// (`github.com-work`) names the repository; the feedback tool's push asks `ssh -G` where it leads.
export function githubSlug(url: string): string | undefined {
  const text = url.trim();
  let scheme: string;
  let host: string;
  let owner: string;
  let name: string;
  const full = new RegExp(`^([a-z][a-z0-9+.-]*)://(?:[^/@\\s]*@)?([^/:@\\s]+)(?::\\d+)?/${SLUG}$`, "u").exec(text);
  if (full) [, scheme, host, owner, name] = full;
  else {
    const short = new RegExp(`^(?:[^/@:\\s]+@)?([^/:@\\s]+):${SLUG}$`, "u").exec(text);
    if (!short) return undefined;
    scheme = "ssh";
    [, host, owner, name] = short;
  }
  return GITHUB_HOST.test(host) || (scheme === "ssh" && GITHUB_ALIAS.test(host)) ? `${owner}/${name}` : undefined;
}

// owner/name of a checkout's GitHub remote, from the url its configuration names, as written.
export function githubRepo(repo: string, remote = "origin"): string | undefined {
  return githubSlug(git(repo, "config", "--get", `remote.${remote}.url`) ?? "");
}

// --- folders the loop writes to ---------------------------------------------------------------

// Whether a folder, or a parent of it, holds a .git entry: the answer does not depend on git.
export function insideCheckout(folder: string): boolean {
  for (let at = resolve(folder); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}

// Refuse a folder inside a git checkout that git does not ignore: what is written there could be
// committed. git is asked once, about a file name with an extension and one without.
export function ensureIgnored(folder: string): void {
  const real = realpathLoose(folder);
  if (!insideCheckout(real)) return;
  let start = real;
  while (!isDir(start) && dirname(start) !== start) start = dirname(start);
  const probe = spawnSync("git", ["--no-optional-locks", "-C", start, "check-ignore", "--", join(real, "x"), join(real, "x.jsonl")],
    { env: gitEnv(), timeout: 20_000, encoding: "utf8" });
  if (probe.status !== 0 || probe.stdout.split("\n").filter(Boolean).length !== 2) {
    throw new ConfigError(`${real} is inside a git checkout and git does not ignore it; add a rule for it to that checkout's .gitignore or `
      + ".git/info/exclude, or use a folder outside the checkout");
  }
}

function segment(part: string): string {
  if (typeof part !== "string" || ["", ".", ".."].includes(part) || /[/\\\0]/.test(part)) {
    throw new Error(`not one folder name: ${JSON.stringify(part)}`);
  }
  return part;
}

const tagOf = (root: string) => createHash("sha256").update(Buffer.from(realpathLoose(root), "utf8")).digest("hex").slice(0, 8);

// The folder of a checkout's private data (feedback entries, eval runs): <checkout>/.compound/.local/,
// which its own .gitignore keeps out of git; or <state folder>/repos/<folder>-<8 hex of its path>/ when
// the checkout root is itself a plugin folder (an install would copy .local with it) or no
// ATLAS_COMPOUND_REPO line names it. `repo` is the main checkout.
export function privateBase(repo: string, env = true, path?: string): string {
  const root = resolve(repo);
  const real = realpathLoose(root);
  const configured = repos(env, path).some((r) => realpathLoose(r) === real);
  if (configured && ![...catalog(root).values()].some((f) => realpathLoose(f) === real)) return join(root, ".compound", ".local");
  return join(stateDir(), "repos", `${basename(root)}-${tagOf(root)}`);
}

// Every folder that may hold a checkout's private data, privateBase() first: a reader also looks in
// the other one when it exists, for what was saved before setup configured the checkout.
export function privateBases(repo: string, env = true, path?: string): string[] {
  const root = resolve(repo);
  const first = privateBase(repo, env, path);
  const others = [join(stateDir(), "repos", `${basename(root)}-${tagOf(root)}`)];
  if (![...catalog(root).values()].some((f) => realpathLoose(f) === realpathLoose(root))) others.push(join(root, ".compound", ".local"));
  return [first, ...others.filter((b) => b !== first && isDir(b))];
}

function steps(plugin: string | null, parts: string[]): string[] {
  if (plugin !== null && !(typeof plugin === "string" && PLUGIN.test(plugin))) throw new Error(`not a plugin name: ${JSON.stringify(plugin)}`);
  return [plugin ?? WHOLE_CHECKOUT, ...parts.map(segment)];
}

// The folders a reader looks in: <base>/<plugin>/<parts> in each of privateBases().
export function privateDirs(repo: string, plugin: string | null, parts: string[], env = true, path?: string): string[] {
  const rest = steps(plugin, parts);
  return privateBases(repo, env, path).map((base) => join(base, ...rest));
}

// <private base>/<plugin>/<parts>: the one folder that holds what the loop produces for a plugin.
// `plugin` null is data about the whole checkout. Private (mode 700), .local sealed first.
export function privateDir(repo: string, plugin: string | null, parts: string[], create = true): string {
  const base = privateBase(repo);
  const folder = join(base, ...steps(plugin, parts));
  if (create) {
    if (basename(base) === ".local" && basename(dirname(base)) === ".compound") sealLocal(base); // git ignores the folder first
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  }
  return folder;
}

// Every folder that holds eval runs, as [plugin or null, folder]: each configured checkout's plugins
// (both private bases), <state folder>/repos/<checkout>/<plugin>/evals for any checkout, and
// <data folder>/evals, whose runs sit one folder deeper, under the plugin's name (plugin null).
export function evalRoots(env = true, path?: string): [string | null, string][] {
  const found = new Map<string, string | null>();
  for (const root of repos(env, path)) {
    for (const plugin of [...catalog(root).keys()].sort()) {
      for (const folder of privateDirs(root, plugin, ["evals"], env, path)) if (!found.has(folder)) found.set(folder, plugin);
    }
  }
  const stored = join(stateDir(), "repos");
  const listed: string[] = [];
  for (const checkout of isDir(stored) ? readdirSync(stored) : []) {
    const place = join(stored, checkout);
    if (!isDir(place)) continue;
    for (const plugin of readdirSync(place)) listed.push(join(place, plugin, "evals"));
  }
  for (const folder of listed.sort()) {
    const plugin = basename(dirname(folder));
    if (isDir(folder) && PLUGIN.test(plugin) && !found.has(folder)) found.set(folder, plugin);
  }
  const data = join(dataDir(env, path, false), "evals");
  if (!found.has(data)) found.set(data, null);
  return [...found].map(([folder, plugin]) => [plugin, folder]);
}

// <checkout>/.compound/.local/ (mode 700) with its own one-line .gitignore; an existing one is kept.
export function sealLocal(base: string): "created" | "present" {
  mkdirSync(base, { recursive: true, mode: 0o700 });
  let fd: number;
  try {
    fd = openSync(join(base, ".gitignore"), "wx", 0o600);
  } catch (error) {
    if (code(error) === "EEXIST") return "present";
    throw error;
  }
  try {
    writeSync(fd, LOCAL_IGNORE);
  } finally {
    closeSync(fd);
  }
  return "created";
}

export function prepareLocal(repo: string): "created" | "present" {
  return sealLocal(join(repo, ".compound", ".local"));
}

// <plugin source>/.compound/README.md, the committed part of a plugin in the loop, for the user to
// commit. An existing README is kept.
export function prepareCompound(source: string): "created" | "present" {
  const folder = join(source, ".compound");
  const readme = join(folder, "README.md");
  if (existsSync(readme)) return "present";
  if (!existsSync(folder)) mkdirSync(folder);
  writeFileSync(readme, readFileSync(join(HERE, "..", "templates", "compound-readme.md")), { flag: "wx" });
  return "created";
}

// Where the log hook writes: ATLAS_COMPOUND_DATA when set, else the state folder.
export function logRoot(env = true, path?: string): string {
  const set = readKey("ATLAS_COMPOUND_DATA", env, path);
  if (!set) return stateDir();
  const folder = expandUser(set);
  if (!isAbsolute(folder)) throw new ConfigError(`ATLAS_COMPOUND_DATA=${JSON.stringify(set)}: use an absolute path`);
  return folder;
}

// [folder, where it comes from] for the data that belongs to no single plugin.
export function dataSource(env = true, path?: string): [string, string] {
  return readKey("ATLAS_COMPOUND_DATA", env, path) ? [logRoot(env, path), "ATLAS_COMPOUND_DATA"] : [stateDir(), "state folder"];
}

// The data of no single plugin (the session log, eval runs of a plugin no checkout lists).
export function dataDir(env = true, path?: string, create = true): string {
  const [folder] = dataSource(env, path);
  if (create) mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

// A string made safe as one file name.
export function safeName(text: string, limit = 64): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, limit) || "x";
}

// The Bun the log hook runs, found as scripts/log-hook.sh finds it: an executable file `bun` in the
// first absolute PATH folder that has one, else where the installer and Homebrew put it.
export function bunPath(): string | undefined {
  const folders = (process.env.PATH ?? "").split(":").filter((d) => d.startsWith("/"));
  const places = [...folders.map((d) => join(d, "bun")), join(home(), ".bun", "bin", "bun"), "/opt/homebrew/bin/bun", "/usr/local/bin/bun"];
  return places.find((place) => {
    try {
      accessSync(place, constants.X_OK);
      return statSync(place).isFile();
    } catch {
      return false;
    }
  });
}

// --- status line and copies -------------------------------------------------------------------

const OUR_STATUS_LINE = /^"[^"]*\/atlas-compound\/(?:[^"/]+\/)?scripts\/statusline\.sh"$/;

// Set or remove `statusLine` in Claude Code's user settings (${CLAUDE_CONFIG_DIR:-~/.claude}/settings.json)
// or Antigravity's (~/.gemini/antigravity-cli/settings.json, where it also carries `enabled`), and
// nothing else. Another status line is never replaced or removed: only one of this plugin's copies'.
export function statusLine(on: boolean, agent = "claude"): string {
  const settings = agent === "antigravity"
    ? join(home(), ".gemini", "antigravity-cli", "settings.json")
    : join(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude"), "settings.json");
  let data: unknown = {};
  if (existsSync(settings)) {
    try {
      data = JSON.parse(readFileSync(settings, "utf8"));
    } catch (error) {
      throw new ConfigError(`${settings} cannot be read as JSON (${why(error)}); not changing it`);
    }
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new ConfigError(`${settings} does not hold a JSON object; not changing it`);
  const all = data as Record<string, unknown>;
  const current = all.statusLine;
  const command = typeof current === "object" && current !== null ? (current as Record<string, unknown>).command : undefined;
  const ours = typeof command === "string" && OUR_STATUS_LINE.test(command);
  if (current !== undefined && current !== null && !ours) {
    throw new ConfigError(`${settings} already has another status line; not replacing it. Remove it there first if you want this one`);
  }
  const script = join(PLUGIN_DIR, "scripts", "statusline.sh");
  const wanted: Record<string, unknown> | undefined = on ? { type: "command", command: `"${script}"` } : undefined;
  if (wanted && agent === "antigravity") wanted.enabled = true;
  if (wanted && !(existsSync(script) && statSync(script).isFile() && OUR_STATUS_LINE.test(String(wanted.command)))) {
    throw new ConfigError(`No status line script at ${script}: it comes with the atlas-compound plugin, not with its skills alone`);
  }
  const same = wanted && typeof current === "object" && current !== null && !Array.isArray(current) &&
    Object.keys(current).length === Object.keys(wanted).length && Object.entries(wanted).every(([k, v]) => (current as Record<string, unknown>)[k] === v);
  if (same || (!on && (current === undefined || current === null))) return `unchanged: ${settings}`;
  if (wanted) all.statusLine = wanted;
  else delete all.statusLine;
  replaceFile(settings, `${JSON.stringify(all, null, 2)}\n`);
  return `${on ? "set" : "removed"}: ${settings}`;
}

// The agents that run two or more enabled copies of atlas-compound, each copy with its version and
// folder (copies.ts). Skills installed alone have no hook, and nothing to compare.
export function copies(): { copies: Record<string, { version: string; path: string }[]>; warning: string | null } {
  if (!existsSync(join(PLUGIN_DIR, "scripts", "log-hook.sh"))) return { copies: {}, warning: null };
  const found: Record<string, { version: string; path: string }[]> = {};
  let unsure = false;
  for (const agent of ["claude", "codex", "antigravity"] as const) {
    let listed: [string, string][];
    try {
      listed = [...new Map(READERS[agent]({ cwd: process.cwd() }).map((c) => [JSON.stringify(c), c])).values()];
    } catch {
      listed = []; // a record that cannot be read: no copy listed
    }
    if (agent === "antigravity" && listed.length >= 2) {
      const states = agyEnabled();
      if (states === undefined) unsure = true; // every copy on disk is listed
      else listed = listed.filter(([, path]) => states.get(path) ?? true); // a copy agy does not list counts as on
    }
    if (listed.length >= 2) found[agent] = listed.map(([version, path]) => ({ version, path }));
  }
  const agents = Object.keys(found).sort();
  if (!agents.length) return { copies: found, warning: null };
  const twice = agents.filter((a) => a !== "claude");
  const warning = `${agents.join(" and ")} ${agents.length === 1 ? "has" : "have"} more than one enabled copy of atlas-compound: `
    + (found.claude ? "Claude Code runs the hooks of one of them, picked by load order and not by version, so each event is logged once, "
      + "by a copy that may be the older one. " : "")
    + (twice.length ? `In ${twice.join(" and ")} every copy logs, so each event is logged twice. ` : "")
    + (unsure && found.antigravity ? "`agy plugin list --json` did not answer, so the Antigravity copies listed may include one that is switched off. " : "")
    + "Switch off or uninstall the copies you do not use";
  return { copies: found, warning };
}

// --- command line -----------------------------------------------------------------------------

// What the config file says, never what a shell exports. It writes nothing: a machine tag not made yet
// shows as null.
export function show(): Record<string, unknown> {
  const cfg = configPath();
  const [data, dataFrom] = dataSource(false);
  const set = readKey("ATLAS_MACHINE", false);
  const tag = machineIfMade(false);
  return {
    config: cfg, config_exists: existsSync(cfg) && statSync(cfg).isFile(), machine: tag,
    machine_from: set ? "ATLAS_MACHINE" : tag ? MACHINE_ID : `${MACHINE_ID} (made on the first write)`,
    log: readKey("ATLAS_COMPOUND_LOG", false) === "1", data, data_from: dataFrom,
    cases: readKey("ATLAS_COMPOUND_CASES", false) ?? null, scrub: readKey("ATLAS_COMPOUND_SCRUB", false) ?? null,
    repos: repos(false).map((repo) => ({
      path: repo, github: githubRepo(repo) ?? null, catalog: catalogState(repo),
      plugins: Object.fromEntries([...catalog(repo)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    })),
    missing_repos: readKeys("ATLAS_COMPOUND_REPO", false).filter((v) => !isDir(expandUser(v))),
  };
}

const USAGE = `bun config.ts show                      what this machine resolves to
bun config.ts get KEY                   one key (every line of a repeated key)
bun config.ts set KEY VALUE [--add]
bun config.ts unset KEY [VALUE]
bun config.ts statusline on|off [antigravity]
bun config.ts copies                    the enabled copies of this plugin, per agent, when one has two`;

export function main(argv: string[]): number {
  const [command, ...rest] = argv;
  try {
    if (command === "show" && !rest.length) console.log(JSON.stringify(show(), null, 2));
    else if (command === "get" && rest.length === 1) console.log(readKeys(rest[0]).join("\n"));
    else if (command === "set" && (rest.length === 2 || (rest.length === 3 && rest[2] === "--add"))) {
      const [name, text] = rest;
      const add = rest.length === 3;
      if (REPEATED.includes(name) && !add) {
        throw new ConfigError(`${name} holds one line per checkout, and \`set\` would replace them all: add one with `
          + `\`set ${name} <path> --add\`, remove one with \`unset ${name} <path>\``);
      }
      if (name === "ATLAS_MACHINE" && !MACHINE.test(text)) throw new ConfigError("ATLAS_MACHINE: use lower-case letters, digits, - or _, at most 32");
      if (name === "ATLAS_COMPOUND_DATA") {
        if (!isAbsolute(expandUser(text))) throw new ConfigError("ATLAS_COMPOUND_DATA: use an absolute path");
        ensureIgnored(expandUser(text));
      }
      if (name === "ATLAS_COMPOUND_LOG" && value(text) === "1" && !bunPath()) {
        throw new ConfigError("ATLAS_COMPOUND_LOG: the log hook runs on Bun, and there is none on PATH, in ~/.bun/bin or in Homebrew's folders: "
          + "install it from https://bun.sh, then run this again");
      }
      console.log(writeKey(name, text, add));
    } else if (command === "statusline" && ["on", "off"].includes(rest[0]) && (rest.length === 1 || (rest.length === 2 && rest[1] === "antigravity"))) {
      console.log(statusLine(rest[0] === "on", rest[1] ?? "claude"));
    } else if (command === "copies" && !rest.length) console.log(JSON.stringify(copies(), null, 2));
    else if (command === "unset" && (rest.length === 1 || rest.length === 2)) console.log(removeKey(rest[0], rest[1]));
    else {
      console.error(USAGE);
      return 2;
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    return 1;
  }
  return 0;
}

// The arguments as the system passed them. Bun reads a byte that is not UTF-8 as U+FFFD; on Linux
// /proc/self/cmdline still holds the bytes, read here with escaped(). Without /proc (macOS), or when the
// two lists do not line up, Bun's reading stands.
function args(): string[] {
  const given = process.argv.slice(2);
  let all: string[];
  try {
    all = readFileSync("/proc/self/cmdline").toString("latin1").split("\0").slice(0, -1);
  } catch {
    return given;
  }
  const raw = all.slice(all.length - given.length).map(escaped);
  const same = (a: string, i: number) => (ESCAPED.test(a) ? given[i].includes("\ufffd") : a === given[i]);
  return all.length >= given.length && raw.every(same) ? raw : given;
}

if (import.meta.main) process.exit(main(args()));
