// The copies of atlas-compound an agent has installed and enabled, for setup's `copies` report. The
// hook itself never looks: every copy an agent runs writes the event.
//
// - Claude Code runs the hooks of one copy per plugin name, chosen by load order, not by version
//   (code.claude.com/docs/en/plugins/loading, checked 2026-12-06): each event is logged once. Read from
//   plugins/installed_plugins.json in ${CLAUDE_CONFIG_DIR:-~/.claude}, then `enabledPlugins` in that
//   folder's settings.json and the project's .claude/settings.json and settings.local.json.
// - Codex runs one copy per marketplace, each with its own hooks once trusted: two marketplaces that
//   list the plugin log each event twice.
// - Antigravity runs every enabled copy.
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const NAME = "atlas-compound";
const CAP = 4 * 1024 * 1024; // bytes read of one record file
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;
const WORKSPACES = 8; // workspace folders of an Antigravity event that are looked at
const MANIFESTS = [".claude-plugin/plugin.json", ".antigravity-plugin/plugin.json", "plugin.json"]; // the last: what `agy plugin import` writes

type Json = Record<string, unknown>;
export type Copy = [version: string, path: string];

const home = () => process.env.HOME || homedir();
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

// A record file's bytes: a regular file of at most CAP bytes, opened without waiting.
function read(path: string): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > CAP) return undefined;
    const buffer = Buffer.alloc(info.size);
    let done = 0;
    while (done < info.size) {
      const n = readSync(fd, buffer, done, info.size - done, null);
      if (!n) break;
      done += n;
    }
    return buffer.subarray(0, done);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function load(path: string): Json | undefined {
  const raw = read(path);
  try {
    const data: unknown = raw === undefined ? undefined : JSON.parse(raw.toString("utf8"));
    return isObject(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

// A version as it compares: its parts between `.`, `+` and `-`, a number by its value and before any word.
export function versionCompare(a: string, b: string): number {
  const parts = (v: string) => v.split(/[.+-]/).map((p) => (/^[0-9]+$/.test(p) ? [0, Number(p)] as const : [1, p] as const));
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i][0] !== y[i][0]) return x[i][0] - y[i][0];
    if (x[i][1] !== y[i][1]) return x[i][1] < y[i][1] ? -1 : 1;
  }
  return x.length - y.length;
}

function folder(env: string, fallback: string): string {
  const value = process.env[env];
  return value?.startsWith("/") ? value : join(home(), fallback);
}

// A copy's version, from the first manifest it has.
function manifestVersion(plugin: string): string | undefined {
  for (const name of MANIFESTS) {
    const data = load(join(plugin, name));
    if (data) return typeof data.version === "string" && VERSION.test(data.version) ? data.version : undefined;
  }
  return undefined;
}

// The copies Claude Code's records show as installed and enabled for the project (CLAUDE_PROJECT_DIR,
// else the event's folder).
export function claudeCopies(event: Json): Copy[] {
  let project = process.env.CLAUDE_PROJECT_DIR;
  if (!project?.startsWith("/")) project = typeof event.cwd === "string" && event.cwd.startsWith("/") ? event.cwd : undefined;
  const base = folder("CLAUDE_CONFIG_DIR", ".claude");
  const plugins = load(join(base, "plugins", "installed_plugins.json"))?.plugins;
  if (!isObject(plugins)) return [];
  const found: [string, Json, string][] = [];
  for (const [key, items] of Object.entries(plugins)) {
    if (key.split("@")[0] !== NAME || !Array.isArray(items)) continue;
    for (const entry of items) {
      const path = isObject(entry) ? entry.installPath : undefined;
      if (typeof path === "string" && path.startsWith("/")) found.push([key, entry as Json, real(path)]);
    }
  }
  if (!found.length) return [];
  const files = [join(base, "settings.json")];
  if (project) files.push(join(project, ".claude", "settings.json"), join(project, ".claude", "settings.local.json"));
  const enabled = new Map<string, boolean>();
  for (const path of files) { // later files win, key by key
    const switches = load(path)?.enabledPlugins;
    if (isObject(switches)) for (const [key, on] of Object.entries(switches)) if (typeof on === "boolean") enabled.set(key, on);
  }
  const copies: Copy[] = [];
  for (const [key, entry, path] of found) {
    if (enabled.get(key) !== true) continue;
    if (entry.scope === "project" || entry.scope === "local") {
      const where = entry.projectPath;
      if (!(project && typeof where === "string" && real(where) === real(project))) continue;
    }
    const version = isDir(path) ? manifestVersion(path) : undefined; // what is there, not what the record says
    if (version !== undefined) copies.push([version, path]);
  }
  return copies;
}

// For the list only: the marketplaces config.toml enables the plugin from, each with the newest
// version folder of its cache (Codex runs one version of a marketplace's plugin; its config does not
// say which).
export function codexCopies(_event: Json): Copy[] {
  const base = folder("CODEX_HOME", ".codex");
  const raw = read(join(base, "config.toml"));
  let config: unknown = {};
  try {
    config = raw === undefined ? {} : Bun.TOML.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return [];
  }
  const plugins = isObject(config) ? config.plugins : undefined;
  const copies: Copy[] = [];
  for (const [key, table] of isObject(plugins) ? Object.entries(plugins) : []) {
    const at = key.indexOf("@");
    const [name, market] = at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
    if (name !== NAME || !isObject(table) || table.enabled !== true) continue;
    if (["", ".", ".."].includes(market) || market.includes("/") || market.includes("\0")) continue;
    const cache = join(base, "plugins", "cache", market, NAME);
    let versions: string[];
    try {
      versions = readdirSync(cache).sort();
    } catch {
      continue;
    }
    let newest: Copy | undefined;
    for (const version of versions) {
      const path = join(cache, version);
      if (VERSION.test(version) && isDir(path) && (!newest || versionCompare(version, newest[0]) > 0)) newest = [version, path];
    }
    if (newest) copies.push([newest[0], real(newest[1])]);
  }
  return copies;
}

// For the list only: the copies in ~/.gemini/config/plugins/ and in .agents/plugins/ of each workspace
// folder of the event, switched on or not.
export function agyCopies(event: Json): Copy[] {
  const places = [join(home(), ".gemini", "config", "plugins")];
  const workspaces = Array.isArray(event.workspacePaths) ? event.workspacePaths : [event.cwd];
  for (const w of workspaces.slice(0, WORKSPACES)) if (typeof w === "string" && w.startsWith("/")) places.push(join(w, ".agents", "plugins"));
  const copies: Copy[] = [];
  for (const place of places) {
    const path = join(place, NAME);
    if (!isDir(path)) continue;
    const version = manifestVersion(path);
    if (version !== undefined) copies.push([version, real(path)]);
  }
  return copies;
}

export const READERS: Record<"claude" | "codex" | "antigravity", (event: Json) => Copy[]> = {
  claude: claudeCopies, codex: codexCopies, antigravity: agyCopies,
};

// real path → on or off, for the plugins `agy plugin list --json` lists (objects with `name`,
// `enabled`, `version`, `source` and `path`: antigravity.google/docs/plugins, checked 2026-12-06), or
// undefined when agy is not installed or gives no such list.
export function agyEnabled(): Map<string, boolean> | undefined {
  const done = spawnSync("agy", ["plugin", "list", "--json"], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] });
  if (done.error || done.status !== 0) return undefined;
  let listed: unknown;
  try {
    listed = JSON.parse(done.stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(listed)) return undefined;
  const states = new Map<string, boolean>();
  for (const item of listed) if (isObject(item) && typeof item.path === "string" && typeof item.enabled === "boolean") states.set(real(item.path), item.enabled);
  return states;
}
