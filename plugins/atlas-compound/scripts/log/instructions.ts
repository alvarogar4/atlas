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

const FILES = 16; // files listed for one session
const READ_MAX = 1 << 20; // bytes hashed of one file
const DEPTH = 3; // folders below a Claude Code rules folder
const MANAGED = ["/etc/claude-code/CLAUDE.md", "/Library/Application Support/ClaudeCode/CLAUDE.md"];
const POINTER = /^gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]/;

export type Instruction = { kind: string; path: string; bytes: number; sha?: string };
type Listed = [kind: string, path: string];

const isFile = (path: string) => statOf(path)?.isFile() ?? false;

// The first `size` bytes of a file.
function readHead(path: string, size: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const data = Buffer.alloc(size);
    return data.subarray(0, readSync(fd, data, 0, size, 0));
  } finally {
    closeSync(fd);
  }
}

// [the root of the checkout `cwd` is in, the main checkout's root], by walking up for `.git`; a
// linked worktree's `.git` file names its main checkout.
export function checkout(cwd: string): [string | undefined, string | undefined] {
  for (let folder = normalize(cwd); ; folder = dirname(folder)) {
    const marker = join(folder, ".git");
    const info = statOf(marker, true);
    if (info) {
      const main = info.isFile() ? POINTER.exec(readHead(marker, 4096).toString("utf8"))?.[1] : undefined;
      return [folder, main || folder];
    }
    if (dirname(folder) === folder) return [undefined, undefined];
  }
}

// The folders from `cwd` up to `stop` (up to / when undefined), the session's folder first.
function walk(cwd: string, stop: string | undefined): string[] {
  const folders = [cwd];
  for (let f = cwd; f !== stop && dirname(f) !== f; f = dirname(f)) folders.push(dirname(f));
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
    return depth > 0 && statOf(path)?.isDirectory() ? rules(path, depth - 1) : [];
  });
}

const tag = (kind: string, paths: string[]): Listed[] => paths.map((path) => [kind, path]);

function claude(cwd: string, home: string, root: string | undefined, main: string | undefined): Listed[] {
  const user = join(home, ".claude", "CLAUDE.md"); // the walk may pass it: it does not count
  const found: Listed[] = [...tag("managed", MANAGED), ["user", user], ...tag("user-rule", rules(join(home, ".claude", "rules"), DEPTH))];
  const folders = walk(cwd, undefined).reverse();
  let tree = folders.flatMap((f): Listed[] => [["project", join(f, "CLAUDE.md")], ["project", join(f, ".claude", "CLAUDE.md")], ["project-local", join(f, "CLAUDE.local.md")]]);
  if (!tree.some(([, path]) => path !== user && isFile(path))) tree = folders.flatMap((f) => tag("project", [join(f, "AGENTS.md"), join(f, ".claude", "AGENTS.md")]));
  found.push(...tree, ...tag("rule", rules(join(root ?? cwd, ".claude", "rules"), DEPTH)));
  found.push(["memory", join(home, ".claude", "projects", (main ?? cwd).replace(/[^A-Za-z0-9]/g, "-"), "memory", "MEMORY.md")]);
  return found;
}

function codex(cwd: string, home: string, root: string | undefined): Listed[] {
  const configured = process.env.CODEX_HOME;
  const first = (folder: string) => [join(folder, "AGENTS.override.md"), join(folder, "AGENTS.md")].find(isFile);
  const found: [string, string | undefined][] = [["user", first(configured?.startsWith("/") ? configured : join(home, ".codex"))]];
  for (const f of walk(cwd, root ?? cwd).reverse()) found.push(["project", first(f)]);
  return found.filter((entry): entry is Listed => entry[1] !== undefined);
}

function grok(cwd: string, _home: string, root: string | undefined): Listed[] {
  const top = root ?? cwd;
  const found = walk(cwd, top).reverse().flatMap((f): Listed[] => [
    ...tag("project", ["AGENTS.md", "Agents.md", "AGENT.md", "CLAUDE.md", "Claude.md"].map((name) => join(f, name))),
    ["project-local", join(f, "CLAUDE.local.md")],
    ...tag("rule", rules(join(f, ".grok", "rules"))),
  ]);
  return [...found, ...tag("rule", [...rules(join(top, ".claude", "rules")), ...rules(join(top, ".cursor", "rules"))])];
}

function antigravity(cwd: string, home: string, root: string | undefined): Listed[] {
  const gemini = join(home, ".gemini");
  const found: Listed[] = [gemini, join(gemini, "config")].flatMap((f) => tag("user", [join(f, "AGENTS.md"), join(f, "GEMINI.md")]));
  found.push(...tag("user-rule", rules(join(gemini, "config", "rules"))));
  for (const f of walk(cwd, root ?? cwd)) {
    found.push(...tag("project", [join(f, "AGENTS.md"), join(f, "GEMINI.md"), join(f, ".agents", "AGENTS.md"), join(f, ".agents", "GEMINI.md")]));
    found.push(...tag("rule", [...rules(join(f, ".agents", "rules")), ...rules(join(f, ".agent", "rules"))]));
  }
  return found;
}

const AGENTS: Record<string, (cwd: string, home: string, root: string | undefined, main: string | undefined) => Listed[]> = { claude, codex, grok, antigravity };

// Whether a rule's front matter has `paths:`: Claude Code loads it only when a matching file is read.
function conditional(head: Buffer): boolean {
  const lines = head.toString("utf8").split("\n");
  if (lines[0].trim() !== "---") return false;
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  return lines.slice(1, end < 0 ? undefined : end).some((line) => /^\s*paths\s*:/.test(line));
}

function shown(path: string, root: string | undefined, home: string): string {
  if (root && root !== "/" && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  const mine = home.replace(/\/+$/, "");
  return mine && path.startsWith(`${mine}/`) ? `~/${path.slice(mine.length + 1)}` : path;
}

// The instruction files `agent` loads in `folder`, paths as written for the log (not yet redacted).
export function instructions(agent: string, folder: unknown, home: string): Instruction[] {
  const lister = Object.hasOwn(AGENTS, agent) ? AGENTS[agent] : undefined;
  if (!lister || typeof folder !== "string" || !folder.startsWith("/")) return [];
  const cwd = normalize(folder).replace(/(.)\/+$/, "$1");
  const [root, main] = checkout(cwd);
  const files: Instruction[] = [];
  const seen = new Set<string>();
  for (const [kind, path] of lister(cwd, home, root, main)) {
    if (files.length >= FILES) break;
    if (!isFile(path)) continue; // a regular file, links followed: a named pipe would wait
    let data: Buffer;
    let size: number;
    let id: string;
    try {
      const fd = openSync(path, "r");
      try {
        const info = fstatSync(fd);
        [size, id] = [info.size, `${info.dev}:${info.ino}`];
        const buffer = Buffer.alloc(Math.min(size, READ_MAX));
        data = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
      } finally {
        closeSync(fd);
      }
    } catch {
      continue;
    }
    if (seen.has(id) || ((kind === "rule" || kind === "user-rule") && agent === "claude" && conditional(data.subarray(0, 4096)))) continue;
    seen.add(id);
    const entry: Instruction = { kind, path: shown(normalize(path), root, home), bytes: size };
    if (data.length === size) entry.sha = createHash("sha256").update(data).digest("hex").slice(0, 16);
    files.push(entry);
  }
  return files;
}
