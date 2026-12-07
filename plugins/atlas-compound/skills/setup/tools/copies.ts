// The copies of atlas-compound an agent has installed and enabled, for setup's `copies` report (the
// hook never looks: every copy an agent runs writes the event). Claude Code runs the hooks of one copy
// per plugin name, by load order, not by version (code.claude.com/docs/en/plugins/loading, checked
// 2026-12-06); Codex one copy per marketplace; Antigravity every enabled copy.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const NAME = "atlas-compound";
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;
const MANIFESTS = [".claude-plugin/plugin.json", ".antigravity-plugin/plugin.json", "plugin.json"]; // the last: what `agy plugin import` writes

type Json = Record<string, unknown>;
export type Copy = [version: string, path: string];

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const attempt = <T>(body: () => T, fallback: T): T => {
  try {
    return body();
  } catch {
    return fallback;
  }
};
const isDir = (path: string) => attempt(() => statSync(path).isDirectory(), false);
const real = (path: string) => attempt(() => realpathSync.native(path), path);
const home = () => process.env.HOME || homedir();
// A record file's JSON object, else undefined.
const objectAt = (path: string): Json | undefined => attempt(() => [JSON.parse(readFileSync(path, "utf8")) as unknown].filter(isObject)[0], undefined);
// $env when it is an absolute path, else ~/<fallback>.
const folder = (env: string, fallback: string) => (process.env[env]?.startsWith("/") ? (process.env[env] as string) : join(home(), fallback));

// A copy's version, from the first manifest it has.
function manifestVersion(plugin: string): string | undefined {
  const data = MANIFESTS.map((name) => objectAt(join(plugin, name))).find(Boolean);
  return typeof data?.version === "string" && VERSION.test(data.version) ? data.version : undefined;
}

// The copies Claude Code lists in plugins/installed_plugins.json and enables in the user's and the
// project's settings (CLAUDE_PROJECT_DIR, else the event's folder; a later file wins).
export function claudeCopies(event: Json): Copy[] {
  const cwd = typeof event.cwd === "string" && event.cwd.startsWith("/") ? event.cwd : undefined;
  const project = process.env.CLAUDE_PROJECT_DIR?.startsWith("/") ? process.env.CLAUDE_PROJECT_DIR : cwd;
  const base = folder("CLAUDE_CONFIG_DIR", ".claude");
  const plugins = objectAt(join(base, "plugins", "installed_plugins.json"))?.plugins;
  const found = Object.entries(isObject(plugins) ? plugins : {}).flatMap(([key, items]) => (key.split("@")[0] === NAME && Array.isArray(items) ? items : [])
    .filter((entry): entry is Json => isObject(entry) && typeof entry.installPath === "string" && entry.installPath.startsWith("/"))
    .map((entry) => [key, entry, real(entry.installPath as string)] as const));
  const files = [join(base, "settings.json"), ...(project ? [join(project, ".claude", "settings.json"), join(project, ".claude", "settings.local.json")] : [])];
  const enabled = new Map<string, boolean>();
  for (const path of files) { // later files win, key by key
    const switches = objectAt(path)?.enabledPlugins;
    for (const [key, on] of Object.entries(isObject(switches) ? switches : {})) if (typeof on === "boolean") enabled.set(key, on);
  }
  const copies: Copy[] = [];
  for (const [key, entry, path] of found) {
    const elsewhere = (entry.scope === "project" || entry.scope === "local") && !(project && typeof entry.projectPath === "string" && real(entry.projectPath) === real(project));
    const version = enabled.get(key) === true && !elsewhere && isDir(path) ? manifestVersion(path) : undefined; // what is there, not what the record says
    if (version !== undefined) copies.push([version, path]);
  }
  return copies;
}

// For the list only: the marketplaces config.toml enables the plugin from, each with the newest
// version folder of its cache (Codex runs one version of a marketplace's plugin; its config does not
// say which).
export function codexCopies(_event: Json): Copy[] {
  const base = folder("CODEX_HOME", ".codex");
  const config = attempt(() => Bun.TOML.parse(readFileSync(join(base, "config.toml"), "utf8")) as unknown, undefined);
  const plugins = isObject(config) && isObject(config.plugins) ? config.plugins : {};
  const copies: Copy[] = [];
  for (const [key, table] of Object.entries(plugins)) {
    const [name, market = ""] = key.split(/@(.*)/);
    if (name !== NAME || !isObject(table) || table.enabled !== true || ["", ".", ".."].includes(market) || market.includes("/")) continue;
    const cache = join(base, "plugins", "cache", market, NAME);
    const versions = attempt(() => readdirSync(cache), []).filter((v) => VERSION.test(v) && isDir(join(cache, v)));
    const newest = versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
    if (newest) copies.push([newest, real(join(cache, newest))]);
  }
  return copies;
}

// For the list only: the copies in ~/.gemini/config/plugins/ and in .agents/plugins/ of each workspace
// folder of the event (the first eight), switched on or not.
export function agyCopies(event: Json): Copy[] {
  const workspaces = (Array.isArray(event.workspacePaths) ? event.workspacePaths : [event.cwd]).slice(0, 8);
  const places = [join(home(), ".gemini", "config", "plugins"),
    ...workspaces.filter((w): w is string => typeof w === "string" && w.startsWith("/")).map((w) => join(w, ".agents", "plugins"))];
  return places.flatMap((place) => {
    const path = join(place, NAME);
    const version = isDir(path) ? manifestVersion(path) : undefined;
    return version === undefined ? [] : [[version, real(path)] as Copy];
  });
}

export const READERS: Record<"claude" | "codex" | "antigravity", (event: Json) => Copy[]> = {
  claude: claudeCopies, codex: codexCopies, antigravity: agyCopies,
};

// real path → on or off, for the plugins `agy plugin list --json` lists (objects with `name`,
// `enabled`, `version`, `source` and `path`: antigravity.google/docs/plugins, checked 2026-12-06), or
// undefined when agy is not installed or gives no such list.
export function agyEnabled(): Map<string, boolean> | undefined {
  const done = spawnSync("agy", ["plugin", "list", "--json"], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] });
  const listed = done.error || done.status !== 0 ? undefined : attempt(() => JSON.parse(done.stdout) as unknown, undefined);
  if (!Array.isArray(listed)) return undefined;
  const states = new Map<string, boolean>();
  for (const item of listed) if (isObject(item) && typeof item.path === "string" && typeof item.enabled === "boolean") states.set(real(item.path), item.enabled);
  return states;
}
