// The instruction files an agent loads by itself when a session starts, for the session_start record:
// kind, path, size and the first 16 hex digits of the SHA-256 of its bytes, never a word of it. A path
// is written from the checkout's root, as ~/... from home, or as it is. Links are followed, only a
// regular file is read, one file reached by two paths is listed once.
//
// What each agent loads, from its docs:
// - Claude Code: the managed CLAUDE.md, ~/.claude/CLAUDE.md and ~/.claude/rules/, then CLAUDE.md,
//   .claude/CLAUDE.md and CLAUDE.local.md in every folder from / down to the session's (AGENTS.md and
//   .claude/AGENTS.md when there is none), the project's .claude/rules/ (a rule with `paths:` loads
//   later, so it is not listed), and the auto memory of the main checkout.
// - Codex: AGENTS.override.md, else AGENTS.md, in ${CODEX_HOME:-~/.codex}, then one per folder from
//   the checkout's root down (outside a checkout, the session's folder alone; so for Grok and
//   Antigravity).
// - Grok: AGENTS.md, Agents.md, AGENT.md, CLAUDE.md, Claude.md, CLAUDE.local.md and .grok/rules/ in
//   every folder from the root down, and the root's .claude/rules/ and .cursor/rules/.
// - Antigravity: AGENTS.md and GEMINI.md in ~/.gemini/ and ~/.gemini/config/, ~/.gemini/config/rules/,
//   then AGENTS.md, GEMINI.md, .agents/AGENTS.md, .agents/GEMINI.md, .agents/rules/ and .agent/rules/
//   in every folder from the session's up to the root.
import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { statOf } from "./lookup";
import { keep } from "../../skills/setup/tools/redact";

const FILES = 16; // files listed for one session
const READ_MAX = 1 << 20; // bytes hashed of one file
const LEVELS = 64; // folders walked from the session's folder
const DEPTH = 3; // folders below a Claude Code rules folder
const PATH_MAX = 300;
const MANAGED = ["/etc/claude-code/CLAUDE.md", "/Library/Application Support/ClaudeCode/CLAUDE.md"];
const POINTER = /^gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]/;

export type Instruction = { kind: string; path: string | undefined; bytes: number; sha?: string };
type Listed = [kind: string, path: string];

const isFile = (path: string) => statOf(path)?.isFile() ?? false;
const isDir = (path: string) => statOf(path)?.isDirectory() ?? false;

function readHead(path: string, size: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const data = Buffer.alloc(size);
    return data.subarray(0, readSync(fd, data, 0, size, 0));
  } finally {
    closeSync(fd);
  }
}

// [the root of the checkout `cwd` is in, the main checkout's root], by walking up for `.git`.
export function checkout(cwd: string): [string | undefined, string | undefined] {
  let folder = normalize(cwd);
  for (let level = 0; level < LEVELS; level++) {
    const marker = join(folder, ".git");
    const info = statOf(marker, true);
    if (info) {
      let main: string | undefined;
      if (info.isFile()) {
        try {
          main = POINTER.exec(readHead(marker, 4096).toString("utf8"))?.[1]?.replace(/[/\\]+$/, "");
        } catch {
          main = undefined;
        }
      }
      return [folder, main || folder];
    }
    const parent = dirname(folder);
    if (parent === folder) return [undefined, undefined];
    folder = parent;
  }
  return [undefined, undefined];
}

// The folders from `cwd` up to `stop` (up to / when undefined), the session's folder first.
function walk(cwd: string, stop: string | undefined): string[] {
  const folders: string[] = [];
  let folder = normalize(cwd);
  for (let level = 0; level < LEVELS; level++) {
    folders.push(folder);
    const parent = dirname(folder);
    if (folder === stop || parent === folder) break;
    folder = parent;
  }
  return folders;
}

// The .md files of a rules folder, by name, with the folders below it to `depth` levels.
function rules(folder: string, depth = 0): string[] {
  let names: string[];
  try {
    names = readdirSync(folder).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(folder, name);
    if (name.endsWith(".md") && isFile(path)) return [path];
    return depth > 0 && isDir(path) ? rules(path, depth - 1) : [];
  });
}

const tag = (kind: string, paths: string[]): Listed[] => paths.map((path) => [kind, path]);

function claude(cwd: string, home: string): Listed[] {
  const [root, main] = checkout(cwd);
  const user = join(home, ".claude", "CLAUDE.md"); // the walk may pass it: it does not count
  const found: Listed[] = [...tag("managed", MANAGED), ["user", user], ...tag("user-rule", rules(join(home, ".claude", "rules"), DEPTH))];
  const folders = walk(cwd, undefined).reverse();
  let tree: Listed[] = folders.flatMap((f): Listed[] => [
    ["project", join(f, "CLAUDE.md")],
    ["project", join(f, ".claude", "CLAUDE.md")],
    ["project-local", join(f, "CLAUDE.local.md")],
  ]);
  if (!tree.some(([, path]) => path !== user && isFile(path))) {
    tree = folders.flatMap((f): Listed[] => [
      ["project", join(f, "AGENTS.md")],
      ["project", join(f, ".claude", "AGENTS.md")],
    ]);
  }
  found.push(...tree, ...tag("rule", rules(join(root ?? normalize(cwd), ".claude", "rules"), DEPTH)));
  found.push(["memory", join(home, ".claude", "projects", (main ?? normalize(cwd)).replace(/[^A-Za-z0-9]/g, "-"), "memory", "MEMORY.md")]);
  return found;
}

function codex(cwd: string, home: string): Listed[] {
  const [root] = checkout(cwd);
  const configured = process.env.CODEX_HOME;
  const codexHome = configured?.startsWith("/") ? configured : join(home, ".codex");
  const first = (folder: string) => [join(folder, "AGENTS.override.md"), join(folder, "AGENTS.md")].find(isFile);
  const found: [string, string | undefined][] = [["user", first(codexHome)], ...walk(cwd, root ?? normalize(cwd)).reverse().map((f): [string, string | undefined] => ["project", first(f)])];
  return found.flatMap(([kind, path]): Listed[] => (path ? [[kind, path]] : []));
}

function grok(cwd: string, _home: string): Listed[] {
  const [root] = checkout(cwd);
  const top = root ?? normalize(cwd);
  const found = walk(cwd, top).reverse().flatMap((f): Listed[] => [
    ...tag("project", ["AGENTS.md", "Agents.md", "AGENT.md", "CLAUDE.md", "Claude.md"].map((name) => join(f, name))),
    ["project-local", join(f, "CLAUDE.local.md")],
    ...tag("rule", rules(join(f, ".grok", "rules"))),
  ]);
  return [...found, ...tag("rule", [...rules(join(top, ".claude", "rules")), ...rules(join(top, ".cursor", "rules"))])];
}

function antigravity(cwd: string, home: string): Listed[] {
  const [root] = checkout(cwd);
  const gemini = join(home, ".gemini");
  const found: Listed[] = [gemini, join(gemini, "config")].flatMap((f) => tag("user", [join(f, "AGENTS.md"), join(f, "GEMINI.md")]));
  found.push(...tag("user-rule", rules(join(gemini, "config", "rules"))));
  for (const f of walk(cwd, root ?? normalize(cwd))) {
    found.push(...tag("project", [join(f, "AGENTS.md"), join(f, "GEMINI.md"), join(f, ".agents", "AGENTS.md"), join(f, ".agents", "GEMINI.md")]));
    found.push(...tag("rule", [...rules(join(f, ".agents", "rules")), ...rules(join(f, ".agent", "rules"))]));
  }
  return found;
}

const AGENTS: Record<string, (cwd: string, home: string) => Listed[]> = { claude, codex, grok, antigravity };

// Whether a rule's front matter has `paths:`: Claude Code loads it only when a matching file is read.
function conditional(head: Buffer): boolean {
  const lines = head.toString("latin1").split("\n");
  if (lines[0].trim() !== "---") return false;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") return false;
    if (line.includes(":") && line.slice(0, line.indexOf(":")).trim() === "paths") return true;
  }
  return false;
}

function shown(path: string, root: string | undefined, home: string): string {
  for (const [base, mark] of [
    [root, ""],
    [home, "~/"],
  ]) {
    const trimmed = base?.replace(/\/+$/, "");
    if (base && base !== "/" && path.startsWith(`${trimmed}/`)) return mark + path.slice((trimmed ?? "").length + 1);
  }
  return path;
}

export function instructions(agent: string, folder: unknown, home: string): Instruction[] {
  const lister = AGENTS[agent];
  if (!lister || typeof folder !== "string" || !folder.startsWith("/") || folder.includes("\0")) return [];
  const cwd = normalize(folder).replace(/(.)\/+$/, "$1"); // os.path.normpath: no final slash
  const [root] = checkout(cwd);
  const files: Instruction[] = [];
  const seen = new Set<string>();
  for (const [kind, path] of lister(cwd, home)) {
    if (files.length >= FILES) break;
    if (!isFile(path)) continue; // a regular file, links followed: a named pipe would wait
    let data: Buffer;
    let size: number;
    let id: string;
    try {
      const fd = openSync(path, "r");
      try {
        const info = fstatSync(fd);
        size = info.size;
        id = `${info.dev}:${info.ino}`;
        if (seen.has(id)) continue;
        const want = size <= READ_MAX ? READ_MAX : 4096;
        const buffer = Buffer.alloc(Math.min(want, size));
        data = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
      } finally {
        closeSync(fd);
      }
    } catch {
      continue;
    }
    if ((kind === "rule" || kind === "user-rule") && agent === "claude" && conditional(data.subarray(0, 4096))) continue;
    seen.add(id);
    const entry: Instruction = { kind, path: keep(shown(normalize(path), root, home), PATH_MAX), bytes: size };
    if (size <= READ_MAX && data.length === size) entry.sha = createHash("sha256").update(data).digest("hex").slice(0, 16);
    files.push(entry);
  }
  return files;
}
