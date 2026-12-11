// Feedback for agent plugins: one observation becomes a GitHub issue plus a private entry.
//
//   bun feedback.ts save (--plugin NAME | --repo PATH | both) --title TEXT --body-file ISSUE.md --entry-file PRIVATE.md
//       [--category NAME] [--dry-run] [--public-ok CODE]
//   bun feedback.ts save --resume ENTRY [--title TEXT] [--body-file ISSUE.md] [--public-ok CODE]
//   bun feedback.ts scrub FILE [--title TEXT] [--entry ENTRY]... [--plugin NAME] [--repo PATH] [--closes NUMBER]... [--no-closing]
//   bun feedback.ts push --worktree DIR --branch NAME (--entry ENTRY... | --repo PATH) [--issue NUMBER]... [--public-ok CODE]
//   bun feedback.ts pr --worktree DIR --base BRANCH --head BRANCH --title TEXT --body-file PR.md
//       (--entry ENTRY... | --repo PATH) [--issue NUMBER]... [--public-ok CODE | --preview]
//   bun feedback.ts edit-issue --entry ENTRY --issue NUMBER [--title TEXT] [--body-file ISSUE.md] [--public-ok CODE]
//   bun feedback.ts list [--json] [--local]
//   bun feedback.ts mark ENTRY (--applied --pr URL | --dismissed --reason TEXT)
//   bun feedback.ts check [PATH]... [--candidates] [--prepare]
//
// Every command that sends something (save, push, pr, edit-issue) runs the scrub on exactly what it
// sends, waits for the user's OK (exit 3 and a code for --public-ok) when the repository is not private
// (edit-issue always), or for the agent's own review of that text when the selected Atlas config hands
// that OK to the agent (ATLAS_COMPOUND_PUBLIC_OK=agent, save, push and pr to a repository of known visibility),
// and ends in a line that starts NOT SAVED, NOT PUSHED, NOT OPENED or NOT EDITED
// when nothing went out. Exit codes: 0 done, 1 failed or blocked, 2 could not run, 3 waiting for the OK.
// save writes the private entry first (<checkout>/.compound/.local/<plugin>/feedback/<machine>/), then
// the issue. push sends one commit to one branch of origin: no force, no tag, no submodule. list and
// check are read-only (check --prepare prepares the paths it is given). The GitHub CLI is `gh` unless
// ATLAS_COMPOUND_GH names another binary.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs as parseLine } from "node:util";
import {
  catalog, ConfigError, configPath, dataDir, dataSource, ensureIgnored, expandUser, git, gitEnv, githubRepo, home, machine,
  machineIfMade, mainCheckout, pluginMatches, prepareCompound, prepareLocal, privateBase, privateBases, privateDir, privateDirs,
  publicOk, readKey, readKeys, realpathLoose, repos, type Reviewer, WHOLE_CHECKOUT,
} from "../../setup/tools/config.ts";
import { MARK, mixed, redact } from "../../setup/tools/redact.ts";

export const MARKER = "atlas-compound-feedback";
export const BODY_BEGIN = "<!-- issue-body:begin -->";
export const BODY_END = "<!-- issue-body:end -->";
export const CATEGORIES = ["missing-context", "wrong-pattern", "missing-check", "unclear-instruction", "tool-misuse", "other"];
const RENAMED: Record<string, string> = { "wrong-approach": "wrong-pattern", "skipped-step": "missing-check" }; // names an entry may hold from before
export const STATUSES = ["draft", "pending", "applied", "dismissed"];
const FIELDS = ["id", "status", "created", "machine", "plugin", "repo", "category", "title", "issue_url", "issue_number",
  "pr", "applied", "dismissed", "reason"];
const LEGACY = [".claude", "learnings", "feedback"];
const ISSUE_URL = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)\b/;
const PR_URL = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\/?$/;
export const LIMIT = 500; // how many marked issues one `list` reads

export type Meta = Record<string, string>;
type Args = Record<string, any>;

// The command cannot go on. The message is what the user reads; code is the exit code.
export class Stop extends Error {
  constructor(message: string, readonly code = 1) {
    super(message);
  }
}

const say = (text = "") => process.stdout.write(`${text}\n`);
const warn = (text: string) => process.stderr.write(`${text}\n`);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isOsError = (error: unknown) => error instanceof Error && typeof (error as { code?: unknown }).code === "string";
export const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
// A text file as UTF-8 with no NUL byte; anything else throws, since the checks could not read it.
function readText(path: string): string {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
  if (text.includes("\0")) throw new Error("not UTF-8 text");
  return text.replace(/\r\n?/g, "\n");
}
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const segments = (path: string) => path.split("/").filter(Boolean);
const resolved = (path: string) => realpathLoose(expandUser(path));
const indent = (text: string) => splitLines(text).map((line) => `  ${line}`).join("\n");

export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

// Whether a text is one line, for every character an editor takes for a line break.
export const oneLine = (text: string) => !/[\n\r\v\f\x85\u2028\u2029]/.test(text);

// --- git and gh --------------------------------------------------------------------------------

type Done = { status: number | null; stdout: Buffer; stderr: Buffer; error?: Error };

// Run a program and wait for it, killed after `timeout` ms. `error` is set when it could not start or was killed.
const child = (command: string, args: string[], env: Record<string, string | undefined>, timeout: number): Done =>
  spawnSync(command, args, { env, timeout, killSignal: "SIGKILL", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });

// One git command with the core's environment (no variable that points git at another repository);
// null when it could not run or did not answer in time.
function gitOut(folder: string, args: string[], timeout = 60_000): Done | null {
  const done = child("git", ["--no-optional-locks", "-C", folder, ...args], gitEnv(), timeout);
  return done.error ? null : done;
}

// gh could not be started (`missing`), did not answer in time (`timeout`), or a command failed.
export class GhError extends Error {
  constructor(message: string, readonly kind: "missing" | "timeout" | "failed" = "failed") {
    super(message);
  }
}

// Run the GitHub CLI and return its output. Every call names its repository.
function gh(...args: string[]): string {
  const binary = process.env.ATLAS_COMPOUND_GH || "gh";
  const env: Record<string, string | undefined> = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
  for (const name of ["GH_REPO", "CLICOLOR_FORCE", "GH_FORCE_TTY"]) delete env[name]; // these color JSON despite NO_COLOR
  const done = child(binary, args, env, 90_000);
  if ((done.error as { code?: string } | undefined)?.code === "ETIMEDOUT") throw new GhError(`the GitHub CLI (${binary}) did not answer within 90 seconds`, "timeout");
  if (done.error) throw new GhError(`the GitHub CLI (${binary}) is not installed or cannot be started`, "missing");
  const stdout = done.stdout.toString();
  if (done.status !== 0) throw new GhError((done.stderr.toString() || stdout).trim().split("\n")[0].slice(0, 300) || `gh exited with ${done.status}`);
  return stdout;
}

// `ok`, `not logged in`, `not installed` or `not answering`, for github.com.
function ghState(): string {
  try {
    gh("auth", "status", "-h", "github.com");
    return "ok";
  } catch (error) {
    const kind = error instanceof GhError ? error.kind : "failed";
    return kind === "missing" ? "not installed" : kind === "timeout" ? "not answering" : "not logged in";
  }
}

let login: string | null | undefined;

// The login gh works as, asked once per run. null when gh does not say.
function ghLogin(): string | null {
  if (login === undefined) {
    try {
      login = gh("api", "user", "-q", ".login").trim() || null;
    } catch {
      login = null;
    }
  }
  return login;
}

// [visibility, default branch]. The visibility is `private`, `public`, `internal` or `unknown: <why>`,
// and only `private` goes out without a wait. The branch is null when GitHub did not name it.
function repoInfo(slug: string): [string, string | null] {
  try {
    const data = JSON.parse(gh("repo", "view", slug, "--json", "visibility,defaultBranchRef"));
    const seen = String(data?.visibility ?? "").toLowerCase();
    const branch = data?.defaultBranchRef?.name;
    return [["private", "public", "internal"].includes(seen) ? seen : "unknown: no answer", typeof branch === "string" && branch ? branch : null];
  } catch (error) {
    return [`unknown: ${message(error)}`, null];
  }
}

const visibility = (slug: string) => repoInfo(slug)[0];
const waiting = (seen: string) => (seen.startsWith("unknown") ? `its visibility could not be read (${seen.slice(9)})` : `it is ${seen}`);

// Who gives the OK to text for a repository that is not private: the config's choice when the
// repository's visibility is known, else the user.
const reviewer = (seen: string): Reviewer => (seen.startsWith("unknown") ? "user" : publicOk());

// The ids of every marker in an issue's body.
export function issueIds(body: unknown): string[] {
  const marker = new RegExp(`<!--\\s*${MARKER}:\\s*([0-9a-f]{8})\\s*-->`, "g");
  return typeof body === "string" ? [...body.matchAll(marker)].map((m) => m[1]) : [];
}

type Issue = { number: number; title: string; url: string; state?: string; body?: string; id: string; author: string; mine: boolean };

// Issues as gh lists them, each with `id` (its marker), `author` and `mine` (filed by the login gh works as).
function readIssues(slug: string, ...args: string[]): Issue[] {
  const out = gh("issue", "list", "-R", slug, "--state", "all", ...args, "--json", "number,title,url,state,body,author");
  const raw = (() => { try { return JSON.parse(out); } catch { return null; } })();
  if (!Array.isArray(raw)) throw new GhError("gh did not answer with a list of issues");
  const me = (ghLogin() || "").toLowerCase();
  return raw.filter((issue) => issue && typeof issue === "object").map((issue) => {
    const author = String(issue.author?.login || "");
    return { ...issue, id: issueIds(issue.body)[0] ?? "", author, mine: Boolean(me) && author.toLowerCase() === me };
  });
}

// The issue the login gh works as filed with an entry's id, or null. The search index runs a few seconds
// behind a new issue, so the newest issues are read too. GhError when GitHub did not answer, or when
// an issue carries the id and gh did not say which login it works as.
function findIssue(slug: string, ident: string): Issue | null {
  for (const args of [["--search", `${ident} in:body`, "--limit", "20"], ["--limit", "30"]]) {
    for (const issue of readIssues(slug, ...args)) {
      if (!issueIds(issue.body).includes(ident)) continue;
      if (issue.mine) return issue;
      if (!ghLogin()) throw new GhError(`issue #${issue.number} carries it, and gh did not say which login it works as`);
    }
  }
  return null;
}

// A text in a file of the tool's own temporary folder while `use` runs: gh sends the text that was checked.
function withFile<T>(text: string, use: (file: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    writeFileSync(join(folder, "text.md"), text, "utf8");
    return use(join(folder, "text.md"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// gh's answer to a create, or a Stop that says what is left behind.
function send(why: (error: GhError) => string, ...args: string[]): string {
  try {
    return withFile(args.pop() as string, (file) => gh(...args, "--body-file", file));
  } catch (error) {
    if (error instanceof GhError) throw new Stop(why(error), 1);
    throw error;
  }
}

// --- the target: where an entry and its issue go -------------------------------------------

export type Target = { source: string; root: string; plugin: string | null; slug: string | undefined; label: string };

const target = (source: string, root: string, plugin: string | null): Target =>
  ({ source, root, plugin, slug: githubRepo(root), label: plugin ? `plugin ${plugin}` : "repository" });

// True for a folder inside an agent's own plugin store, a dot-folder's `plugins/`: replaced on every update.
export function installedCopy(path: string): boolean {
  const p = segments(path);
  return p.some((a, i) => a.startsWith(".") && a.length > 1 && p[i + 1] === "plugins");
}

function refuseInstalled(folder: string): void {
  if (installedCopy(folder)) {
    throw new Stop(`${folder} is an installed copy of a plugin, replaced on every update: point ATLAS_COMPOUND_REPO at the checkout of its source instead`, 2);
  }
}

export function resolveTarget(plugin?: string, repo?: string): Target {
  let root: string | undefined;
  if (repo) {
    const folder = resolved(repo);
    if (!isDir(folder)) throw new Stop(`${folder} is not a folder`, 2);
    if (git(folder, "rev-parse", "--show-toplevel") === undefined) throw new Stop(`${folder} is not a git checkout: feedback needs a repository that can hold an issue`, 2);
    root = mainCheckout(folder);
  }
  let source = root as string;
  if (plugin) {
    let matches = pluginMatches(plugin);
    if (!matches.length) {
      throw new Stop(`no configured checkout lists the plugin \`${plugin}\`. Add the checkout of its source to the Atlas config as an `
        + "ATLAS_COMPOUND_REPO line (/atlas-compound:setup does it). An installed copy of a plugin is never used.", 2);
    }
    if (root !== undefined) {
      matches = matches.filter((m) => m[1] === root);
      if (!matches.length) throw new Stop(`${root} is not a configured checkout that lists the plugin \`${plugin}\``, 2);
    } else if (matches.length > 1) {
      throw new Stop(`${matches.length} configured checkouts list the plugin \`${plugin}\`: ${matches.map(([, r]) => r).join("; ")}. `
        + `Say which one this is for: --plugin ${plugin} --repo <one of them>`, 2);
    }
    [source, root] = matches[0];
  }
  refuseInstalled(source);
  return target(source, root as string, plugin || null);
}

// (root, configured) for every configured checkout, then the repository the tool runs in.
function scope(): [string, boolean][] {
  const found: [string, boolean][] = repos().map((root) => [root, true]);
  if (git(process.cwd(), "rev-parse", "--show-toplevel")) {
    const here = mainCheckout(realpathLoose(process.cwd()));
    if (!found.some(([root]) => root === here) && !installedCopy(here)) found.push([here, false]);
  }
  return found;
}

// The target of an entry, from where it sits: <private folder>/<plugin>/feedback/<machine>/<file>, the
// private folder being one that a configured checkout, or the one the tool runs in, keeps (privateBases).
export function entryTarget(entry: string): Target {
  const p = segments(entry);
  if (p.length < 4 || p.at(-3) !== "feedback") {
    const legacy = p.slice(-4, -1).join("/") === LEGACY.join("/") ? " (a legacy entry is read-only: it has no issue)" : "";
    throw new Stop(`${entry} is not a feedback entry${legacy}: entries live in <checkout>/.compound/.local/<plugin>/feedback/<machine>/`, 2);
  }
  const owner = realpathLoose(dirname(dirname(dirname(dirname(entry)))));
  const plugin = p.at(-4) === WHOLE_CHECKOUT ? null : p.at(-4) as string;
  const found: Target[] = [];
  for (const [root] of scope()) {
    const listed = catalog(root);
    const bases = new Set(privateBases(root).map(realpathLoose)); // saved before setup named it, too
    if ((plugin === null || listed.has(plugin)) && bases.has(owner)) found.push(target(plugin ? listed.get(plugin) as string : root, root, plugin));
  }
  if (!found.length) {
    throw new Stop(`${entry} is not a feedback entry of a checkout here: neither a configured checkout nor the one you are in keeps its `
      + `private data in ${owner}. For another checkout, add an ATLAS_COMPOUND_REPO line; an entry saved before its checkout had one `
      + "sits in the state folder: move its plugin folder into <checkout>/.compound/.local/", 2);
  }
  refuseInstalled(found[0].source);
  return found[0];
}

// Each machine writes only in its own folder, so trees of several machines never overwrite each other.
function ownEntry(entry: string, verb: string): void {
  const folder = basename(dirname(entry));
  if (folder !== machine()) {
    throw new Stop(`${entry} belongs to the machine \`${folder}\`: ${verb} it there. This machine writes only under feedback/${machine()}/`, verb === "finish" ? 2 : 1);
  }
}

// --- entries -------------------------------------------------------------------------------

// A frontmatter value on one line: plain, or a JSON string with every character that could start a line escaped.
export function encode(value: unknown): string {
  const text = String(value);
  if (/^[A-Za-z0-9][A-Za-z0-9 _./:#@+-]*$/.test(text) && !text.endsWith(" ") && !text.includes(": ")) return text;
  return JSON.stringify(text).replaceAll("\x85", "\\u0085").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

// An entry's text, with credentials as [redacted] in the private text, the reason, and the issue's title
// and copy once the issue is sent. A draft keeps the issue text as the check passed it: that is what is sent.
export function renderEntry(meta: Meta, privateText: string, issueBody: string): string {
  const sent = meta.status !== "draft";
  const keys = [...FIELDS.filter((k) => meta[k] !== undefined && meta[k] !== null && meta[k] !== ""),
    ...Object.keys(meta).filter((k) => !FIELDS.includes(k)).sort()];
  const plain = (k: string) => FIELDS.includes(k) && k !== "reason" && !(sent && k === "title");
  const head = keys.map((k) => `${k}: ${encode(plain(k) ? meta[k] : redact(String(meta[k]), false))}`).join("\n");
  const issue = sent ? redact(issueBody.trim(), false) : issueBody.trim();
  return `---\n${head}\n---\n\n${redact(privateText.trim(), false)}\n\n## Issue as filed\n\n${BODY_BEGIN}\n${issue}\n${BODY_END}\n`;
}

// [meta, private text, issue body] of an entry; Stop when the file is not one.
export function parseEntry(path: string): [Meta, string, string] {
  let text: string;
  try {
    text = readText(path);
  } catch (error) {
    throw new Stop(`${path} cannot be read: ${message(error)}`, 2);
  }
  return parseEntryText(text, path);
}

export function parseEntryText(text: string, path = "the entry"): [Meta, string, string] {
  const close = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  if (close < 0) throw new Stop(`${path} has no frontmatter: not a feedback entry`, 2);
  const meta: Meta = {};
  for (const line of text.slice(4, close).split("\n")) { // only a newline ends a field
    const sep = line.indexOf(":");
    const key = line.slice(0, sep).trim();
    if (sep < 0 || !key) continue;
    const value = line.slice(sep + 1).trim();
    try {
      meta[key] = value.startsWith('"') ? String(JSON.parse(value)) : value;
    } catch {
      meta[key] = value.replace(/^"+|"+$/g, "");
    }
  }
  const rest = text.slice(close + 4).replace(/^\n/, "");
  const begin = rest.lastIndexOf(BODY_BEGIN), end = rest.lastIndexOf(BODY_END);
  if (begin < 0 || begin > end) return [meta, rest.trim(), ""];
  return [meta, rest.slice(0, begin).trimEnd().replace(/\n## Issue as filed$/, "").trim(), rest.slice(begin + BODY_BEGIN.length, end).trim()];
}

// Create an entry, readable by its owner alone, never over one that is there (EEXIST).
export const writeNew = (path: string, text: string) => writeFileSync(path, text, { flag: "wx", mode: 0o600 });
export const rewrite = (path: string, text: string) => writeFileSync(path, text, "utf8");

// <date>-<words of the title>-<id>.md: the id keeps apart two titles with the same words, and two machines with one tag.
const entryName = (meta: Meta, title: string) =>
  `${meta.created.slice(0, 10)}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "feedback"}-${meta.id}.md`;

function filesIn(folder: string, test: (name: string) => boolean): string[] {
  try {
    return readdirSync(folder).filter(test).sort().map((name) => join(folder, name));
  } catch {
    return [];
  }
}

// An entry of this machine written on `day` with this very title, or null.
function sameTitle(folder: string, title: string, day: string): string | null {
  for (const path of filesIn(folder, (n) => n.startsWith(`${day}-`) && n.endsWith(".md"))) {
    try {
      if ([title, redact(title, false)].includes(parseEntry(path)[0].title)) return path;
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
    }
  }
  return null;
}

// [target, [entry, meta, private]] for entries named on a command line, all of one repository.
function loadEntries(values: string[]): [Target, [string, Meta, string][]] {
  let t: Target | null = null;
  const found: [string, Meta, string][] = [];
  for (const value of values) {
    const entry = resolved(value);
    const here = entryTarget(entry);
    const [meta, privateText] = parseEntry(entry);
    if (t !== null && here.root !== t.root) throw new Stop(`${entry} belongs to ${here.root}, and ${found[0][0]} to ${t.root}: one text goes to one repository`, 2);
    t ??= here;
    found.push([entry, meta, privateText]);
  }
  return [t as Target, found];
}

// --- scrub: what may never leave -------------------------------------------------------------

const W = "\\p{L}\\p{N}_"; // a word character of any script
const BT = "\\x60"; // a backtick
const NOPH = "(?![-$<{%]|\\.\\.\\.|…)"; // not a variable, a placeholder or an elision
const rx = (source: string, flags = "") => new RegExp(source, `${flags}gu`);

const END = `[^\\s${BT}'"<>)\\]]`; // a character a path goes on with
// Where an absolute path can begin: not inside a word or another path, right after a scheme and a host
// (`file://`, `file://localhost`, `vscode://file`), or after a short flag (`-I/home/x`).
const ROOTED = "(?:(?<![\\w.~/$-])|(?<=://[^\\s/]{0,63})|(?<=(?<![\\w-])-[A-Za-z]{1,12}))";
const HOME_DIR = `/(?:System/Volumes/Data/|Volumes/[^/\\s${BT}'"<>]+/|mnt/[a-z]/|var/)?(?:users|home)/`;
const HOME = [ // a home folder path that holds a user's name
  rx(ROOTED + HOME_DIR + END + "+", "i"), // also on a mounted drive, a macOS volume, /var/home
  rx(`(?<![\\w/.~$-])~[a-z][${W}.-]*(?![${W}~-])(?:/${END}*)?`, "i"), // ~name, ~name/x
  rx(`\\b[a-z]:(?:\\\\{1,2}|/)users(?:\\\\{1,2}|/)[^\\s${BT}'"<>]+`, "i"), // C:\Users\name, C:/Users/name
];
const HOME_UNESCAPED = [rx(ROOTED + HOME_DIR + `[${W}]` + END + "*", "i"), ...HOME.slice(1)]; // a name starts with a letter or digit
// A path inside a web address is part of that address; on this computer's own server (localhost) it is a folder here.
const WEB_LINK = rx(`\\bhttps?://[^\\s<>)\\]'"${BT}]+`, "i");
const LOCAL_HOST = /^https?:\/\/(?:[^/@]*@)?(?:localhost|[^/:]*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])(?::\d*)?(?=[/?#]|$)/i;
const HOME_IN_LINK = rx(`${HOME_DIR}[^/?#\\s${BT}'"<>]+`, "i");
const EMAIL = rx(`(?<![\\w.+-])(?:[${W}.%+-]+|"[^"\\n]{1,64}")@[${W}-]+(?:\\.[${W}-]+)*\\.[\\p{L}\\p{Nl}\\p{No}]{2,}(?![${W}])`);
// Addresses that name nobody: an agent's commit address, git's own user at a code host, the reserved example domains.
const PUBLIC_MAIL = new Set(["noreply@anthropic.com", ...["github.com", "gist.github.com", "raw.githubusercontent.com", "gitlab.com",
  "bitbucket.org", "codeberg.org"].map((host) => `git@${host}`)]);
const EXAMPLE_HOST = /(?:^|\.)example\.(?:com|org|net)$|\.(?:example|invalid|test)$/;
const OPAQUE = `(?:(?=[^\\s'"${BT}]*\\p{Nd})(?=[^\\s'"${BT}]*[A-Za-z])[^\\s'"${BT},}]{8,}|[^\\s'"${BT},}]{20,})`; // letters with digits, or long
const SECRET_NAME = `[${W}]*(?:password|passwd|secret|token|api[_-]?key|credential)[${W}]*`;
const VAL = `[^\\s'"${BT}]`; // a character of an unquoted value

// Credentials, each [what it is, pattern]: always blocked. A new shape is a new line.
const HARD: [string, RegExp][] = [
  ["a token", rx("\\bgh[pousr]_[A-Za-z0-9]{20,}|\\bgithub_pat_[A-Za-z0-9_]{20,}|\\bglpat-[A-Za-z0-9_-]{20,}")],
  ["a token", rx("\\bsk-[A-Za-z0-9_-]{20,}|\\bxox[abeprs]-[A-Za-z0-9-]{10,}|\\bA[KS]IA[0-9A-Z]{16}\\b|\\bAIza[0-9A-Za-z_-]{30,}")],
  ["a token", rx("\\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|\\bhf_[A-Za-z0-9]{20,}|\\bnpm_[A-Za-z0-9]{20,}|\\bntn_[A-Za-z0-9]{20,}")],
  ["a token", rx("\\bya29\\.[A-Za-z0-9._-]{20,}|\\bSG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}")],
  ["a token", rx("\\bxapp-\\d-[A-Za-z0-9-]{10,}|\\bpypi-AgE[A-Za-z0-9_-]{16,}|\\bwhsec_[A-Za-z0-9+/=]{16,}|\\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{16,}"
    + "|\\bGOCSPX-[A-Za-z0-9_-]{16,}|(?<![\\w/])1//0[A-Za-z0-9_-]{20,}|\\bsecret_[A-Za-z0-9]{32,}")],
  ["a token", rx("\\bhv[sbr]\\.[A-Za-z0-9_-]{24,}|\\bcio[A-Za-z0-9]{32}\\b")],
  ["a signed token", rx("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}")],
  ["a private key", rx("-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")],
  ["a PGP block (a key, a message or a signature names its owner)", rx("-----BEGIN PGP [A-Z ]+-----")],
  // A password given to a flag (`--password x`, `--db-token=x`, `--secret-string x`) or to curl's -u
  // (`-u user:pass`, `--user user:pass`): the value is the credential, whatever it looks like.
  ["a value given to a password or token flag", rx(`(?<![\\w-])--[${W}-]*(?:password|passwd|passphrase|secret|token|api-?key|credential)`
    + `(?:[_-](?:string|value|text|data))?(?:=|[ \\t]+)${NOPH}['"]?${VAL}+`, "i")],
  ["a user and password given to -u or --user", rx(`(?<![\\w-])(?:-[A-Za-z]*u|--(?:proxy-)?user)[ \\t]*['"]?[^\\s:'"@/]+:(?!//)[^\\s'"]+`)],
  ["a credential", rx(`\\bbearer\\s+[A-Za-z0-9._~+/=-]{12,}|\\bauthorization\\s*:\\s*(?:basic|token|digest)\\s+[^\\s]{8,}`, "i")],
  // A password a command takes as a short flag: `mysql -p<pw>` (attached), `sshpass -p <pw>`, `docker login -p <pw>`, `az login -p <pw>`.
  ["a password given to mysql's -p", rx(`(?<![\\w-])(?:mysql|mysqldump|mysqladmin|mariadb)\\b[^\\n|;&]*?[ \\t]-p(?![ \\t])['"]?${NOPH}${VAL}+`)],
  ["a password given to -p", rx(`(?<![\\w-])(?:sshpass\\b|(?:docker|podman|az)[ \\t]+login\\b)[^\\n|;&]*?[ \\t]-p[ \\t]*['"]?${NOPH}${VAL}+`)],
  ["a password given to a short flag", rx("(?<![\\w-])(?:mongo(?:sh|dump|restore|export|import)?\\b[^\\n|;&]*?[ \\t]-p|redis-cli\\b[^\\n|;&]*?[ \\t]-a"
    + `|(?:sqlcmd|zip)\\b[^\\n|;&]*?[ \\t]-P|ldap[${W}]{3,8}\\b[^\\n|;&]*?[ \\t]-w)[ \\t]*['"]?${NOPH}${VAL}+`)],
  ["a password in SQL", rx(`\\b(?:(?:create|alter)[ \\t]+(?:user|role)\\b[^;]{0,200}?\\bpassword[ \\t]+|(?:role|user)\\b[^'"\\n;]{0,80}\\bpassword[ \\t]+`
    + `|identified[ \\t]+by[ \\t]+|password[ \\t]*\\([ \\t]*)['"]${NOPH}[^'"\\n]{4,}['"]`, "i")],
  // A secret on standard input, also after a printf format (`printf '%s' pw | docker login --password-stdin`).
  ["a secret given on standard input", rx(`(?:--password-stdin|--with-token|\\bgh[ \\t]+secret[ \\t]+set\\b[^<\\n]*|\\bchpasswd\\b[^<\\n]*)[ \\t]*<<<[ \\t]*['"]?${NOPH}${VAL}+`
    + `|\\b(?:echo|printf)(?:[ \\t]+-[A-Za-z]+)*(?:[ \\t]+(?:'[^'\\n]*%[^'\\n]*'|"[^"\\n]*%[^"\\n]*"))?[ \\t]+['"]?${NOPH}[^\\s'"${BT}|]+['"]?[ \\t]*\\|[^|\\n]*`
    + "(?:--password-stdin|--with-token|\\bsudo\\b[^|\\n]*[ \\t]-S\\b|\\bchpasswd\\b)", "i")],
  ["a value set under a secret-looking name", rx(`\\b(?:setx|set[ \\t]+-[A-Za-z]{1,3}|config(?:ure)?[ \\t]+set)[ \\t]+[${W}./:@-]*`
    + `(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|credential)[${W}.-]*[ \\t]+['"]?${NOPH}${VAL}{4,}`, "i")],
  ["a cookie value", rx(`\\b(?:set-)?cookie[ \\t]*:[ \\t]*[^\\s=;:]+=${NOPH}[^\\s;'"${BT}]+`, "i")],
  ["a cookie value", rx(`\\bcurl\\b[^\\n|;&]*?[ \\t](?:-[A-Za-z]*b|--cookie)(?:[ \\t]+|=)['"]?[^\\s=;'"${BT}]+=${NOPH}[^\\s;'"${BT}]+`, "i")],
  // A header whose name says it holds a credential (`-H "X-Api-Key: …"`), after an optional scheme word.
  ["a credential in a header", rx(`(?:(?<![\\w-])(?:-H|--header)(?:[ \\t]*|=)['"]?[${W}-]*(?:key|token|secret|auth|password|passwd|session|cookie|credential)[${W}-]*`
    + `|(?<![\\w-])x-[${W}-]*(?:key|token|secret|auth|password|passwd|session|credential)[${W}-]*)[ \\t]*:[ \\t]*`
    + `(?:(?:bearer|basic|token|digest)[ \\t]+)?(?!(?:bearer|basic|token|digest)[ \\t])${NOPH}${VAL}+`, "i")],
  ["a credential in a registry config", rx(`["']auth["']\\s*:\\s*["'][A-Za-z0-9+/=_-]{8,}["']`, "i")],
  ["a passphrase", rx(`^[ \\t>*-]*passphrase[ \\t]*[:=][ \\t]*${NOPH}[^\\s].*$`, "im")],
  ["a value after a secret-looking name", rx(`\\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)[A-Z0-9_]*\\s*[=:]\\s*['"]?${VAL}{8,}`)],
  ["a value after a secret-looking name", rx(`\\b[${W}]*(?:key|token|secret|password|passwd)[${W}]*=['"]?${VAL}{8,}`, "i")],
  ["a value after a secret-looking name", rx(`["']${SECRET_NAME}["']\\s*[:=]\\s*["']?${OPAQUE}`, "i")],
  ["a value after a secret-looking name", rx(`\\b${SECRET_NAME}\\s*:\\s*["']?${OPAQUE}`, "i")],
  ["a long value after KEY=", rx("\\b[A-Z][A-Z0-9_]{2,}=['\"]?[A-Za-z0-9+=_-]{20,}")],
  ["a webhook address", rx("\\bhooks\\.slack(?:-gov)?\\.com/services/[A-Za-z0-9/_-]{16,}|\\bdiscord(?:app)?\\.com/api/webhooks/\\d+/[\\w-]{16,}", "i")],
  ["a bot token", rx("(?:/bot|(?<![\\w:/-]))\\d{6,12}:[A-Za-z0-9_-]{30,}")],
  ["a credential in a link", rx("[?&](?:sig|signature|x-amz-signature|x-goog-signature|access_token|token|key|api_?key|secret|password|auth)="
    + `${NOPH}[^\\s&#'"${BT}<>]{8,}`, "i")],
  ["a password in a link", rx(`\\b[A-Za-z][A-Za-z0-9+.-]{0,63}://[^\\s/?#@:'"${BT}<>]*:[^\\s/?#@'"${BT}<>]+@`)], // https://user:password@host
];

// A password stated in a sentence ("the password for the box is …", "password: …"), told apart from
// prose such as "the password is required".
const PROSE = rx(`\\b(?:password|passphrase|passwd|pwd)(?:(?:\\s+(?:for|of|to|on)\\b[^\\n.:;=]{0,60}?)?\\s+(?:is|was)\\s+(?:set\\s+to\\s+|now\\s+)?|[ \\t]*:[ \\t]*)`
  + `['"]?(${NOPH}${VAL}{4,})`, "i");
const looksSecret = (value: string) => {
  const v = value.replace(/[.,;:!?)\]]+$/, "");
  return v.length >= 4 && (/\p{Nd}/u.test(v) || /[^\p{L}\p{N}-]/u.test(v) || /.\p{Lu}/u.test(v));
};

// A field named like a credential holds a credential, whatever it looks like: a quoted key, an
// assignment, a key that starts a line (YAML, an env file), or a key followed by a quoted value. The
// name ends with the credential word (`access_token`, `api_key`, `DB_PASS`, `MYSQL_PWD`).
const QUOTED = `("[^"\\n]*"|'[^'\\n]*')`;
const VALUE = `("[^"\\n]*"|'[^'\\n]*'|[^\\s,;}\\]'"${BT}]+)`;
const FIELD_NAME = `((?:[${W}]*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)`
  + `|(?:[${W}]*[_-])?pass|[${W}]*[_-]pwd)(?:[_-]?(?:key|value|id))?)(?![A-Za-z0-9])`;
const FIELD = [
  rx(`\\b${FIELD_NAME}["']?\\s*[:=]\\s*${QUOTED}`, "i"), // "password": "…", password = "…", token: '…'
  rx(`\\b${FIELD_NAME}[ \\t]*=[ \\t]*${VALUE}`, "i"), // password=…, aws_secret_access_key = … (shell, env, INI, TOML)
  rx(`^[ \\t>*-]*${FIELD_NAME}\\s*:[ \\t]*${VALUE}[ \\t]*$`, "i"), // password: … alone on its line, as YAML writes it
  rx(`["']${FIELD_NAME}["']\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`, "i"), // "password": 123456, a number in JSON
];
// Unquoted, a number, a reference, a placeholder or a call is not a credential (`max_tokens: 1024`,
// `${TOKEN}`, `<your key>`), but a number under a password's name is one. A quoted value is a string someone typed.
const NOT_LITERAL = /^(?:-?\d+(?:\.\d+)?|true|false|null|none|nil|[$<{%].*|\.\.\.|…|\*+|[A-Za-z_][\w.]*\(.*)$/i;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

// Credentials whose name and value sit on lines of their own: read over the whole text.
const STATEMENTS: [string, RegExp][] = [
  ["a password in SQL", rx(`\\b(?:create|alter)\\s+(?:user|role)\\b[^;]{0,300}?\\bpassword\\s+['"]${NOPH}[^'"\\n]{4,}['"]`, "i")],
  ["a value under a credential-like name", rx(`\\bname['"]?[ \\t]*:[ \\t]*['"]?[${W}.-]*(?:password|passwd|passphrase|secret|token|api[_-]?key|credential|pass|pwd)[${W}.-]*['"]?`
    + `[ \\t]*,?[ \\t]*(?:\\r?\\n[ \\t>*-]*)?['"]?value['"]?[ \\t]*:[ \\t]*['"]?${NOPH}[^\\s'"${BT},}]+`, "i")],
  ["a credential in a name and value pair", rx(`["']name["']\\s*:\\s*["'][${W}.-]*(?:authorization|cookie|password|passwd|secret|token|api[_-]?key|credential|session|auth)`
    + `[${W}.-]*["']\\s*,\\s*["']value["']\\s*:\\s*["']${NOPH}[^"'\\n]{3,}["']`, "i")],
  ["a cookie value", rx(`["']cookies["']\\s*:\\s*\\[\\s*\\{[^\\]]{0,300}?["']value["']\\s*:\\s*["']${NOPH}[^"'\\n]{3,}["']`, "i")],
];

const CLOSING = rx(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?[ \\t]+((?:[${W}.-]+/[${W}.-]+)?#\\d+`
  + `|https://github\\.com/[${W}.-]+/[${W}.-]+/(?:issues|pull)/\\d+)`, "i");

// One finding: where it is (a line number, or a label such as `title` or `abc1234 message, line 3`), the
// rule and why. `text` is what the rule found: it is never printed, since whatever reads the output
// (an agent, a log) would carry it on.
export type Hit = { line: number | string; rule: string; why: string; text: string; where: string };

const hit = (line: number | string, rule: string, text: string, why: string): Hit =>
  ({ line, rule, why, text, where: typeof line === "string" ? line : `line ${line}` });
export const showHit = (h: Hit) => `  ${h.where.padEnd(9)} ${h.rule.padEnd(10)} (${h.why})`;
// The line number of an unlabeled text, the label of a one-line text, else the label and the line.
const place = (label: string | null, number: number, lines: number) => (label === null ? number : lines > 1 ? `${label}, line ${number}` : label);
const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

const percent = (text: string) => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));

// A line as written, %-decoded and with JSON's escapes undone: each spelling is checked, each finding once.
function lineHits(where: number | string, line: string, blocked: Hit[]): void {
  const decoded = percent(line);
  const unescaped = line.replace(/\\u([0-9A-Fa-f]{4})|\\([\\/"])/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : c));
  const mine: Hit[] = [];
  for (const text of new Set([line, decoded, unescaped])) spellingHits(where, text, mine, text === unescaped && text !== line ? HOME_UNESCAPED : HOME);
  blocked.push(...mine.filter((h, i) => mine.findIndex((o) => JSON.stringify(o) === JSON.stringify(h)) === i));
}

// A web address: on this computer's own server, its path is a folder here; elsewhere, each value of its query,
// %-decoded, is read as a path, or as a web address of its own when it is one.
function linkHits(url: string, home: RegExp[], found: (rule: string, text: string, why: string) => void): void {
  if (LOCAL_HOST.test(url)) {
    for (const m of url.replace(LOCAL_HOST, "").matchAll(HOME_IN_LINK)) found("home-path", m[0], "a home folder path that names a user");
    return;
  }
  const address = url.split("#")[0];
  for (const pair of (address.includes("?") ? address.slice(address.indexOf("?") + 1) : "").split("&")) { // the query: all after the first `?`
    const value = percent(pair.slice(pair.indexOf("=") + 1));
    if (/^https?:\/\//i.test(value)) linkHits(value, home, found);
    else for (const pattern of home) for (const m of value.matchAll(pattern)) found("home-path", m[0], "a home folder path that names a user");
  }
}

function spellingHits(where: number | string, line: string, blocked: Hit[], home: RegExp[]): void {
  const found = (rule: string, text: string, why: string) => blocked.push(hit(where, rule, text, why));
  const links = [...line.matchAll(WEB_LINK)].map((m) => ({ start: m.index, end: m.index + m[0].length, url: m[0], local: LOCAL_HOST.test(m[0]) }));
  for (const pattern of home) {
    for (const m of line.matchAll(pattern)) {
      if (!links.some((l) => !l.local && l.start <= m.index && m.index < l.end)) found("home-path", m[0], "a home folder path that names a user");
    }
  }
  for (const link of links) linkHits(link.url, home, found);
  for (const [address] of line.matchAll(EMAIL)) {
    if (!(PUBLIC_MAIL.has(address.toLowerCase()) || EXAMPLE_HOST.test(address.slice(address.lastIndexOf("@") + 1).toLowerCase()))) found("email", address, "an email address");
  }
  for (const [why, pattern] of HARD) for (const m of line.matchAll(pattern)) found("secret", m[0], why);
  for (const m of line.matchAll(PROSE)) if (looksSecret(m[1])) found("secret", m[0], "a password in a sentence");
  FIELD.forEach((pattern, n) => {
    for (const m of line.matchAll(pattern)) {
      const quoted = `"'`.includes(m[2][0]) && m[2].length > 1;
      const value = (quoted ? m[2].slice(1, -1) : m[2]).trim();
      const numeric = NUMBER.test(value) && (n === 3 ? /pass|pwd/i : /passw|passphrase/i).test(m[1]) && (n === 3 || /\d{4}/.test(value));
      if (value && (quoted || numeric || !NOT_LITERAL.test(value))) found("secret", m[0].trim(), "a value in a field named like a credential");
    }
  });
}

// What stands before a value under a credential's own name: a field named like one, or the `Value` of a SecureString
// parameter. There a value shaped like a commit is a credential all the same.
const UNDER_SECRET = new RegExp(`(?:\\bSecureString\\b[^{}]{0,300}?(?<![\\w-])\\\\?["']?Value|${FIELD_NAME})\\\\?["']?\\s*[:=]\\s*\\\\?["']?$`, "iu");

// Each value the shared redaction rules (net off) take out of a run of lines, wholly or in part on a line that is not
// context, that mixes letters and digits as a key or a password does and is not a reference to one (`${NAME}`, `<key>`).
function redactorHits(lines: string[], first: number, context: Set<number> | undefined, where: (line: number) => number | string, blocked: Hit[]): void {
  const text = lines.join("\n");
  const pieces = redact(text, false).split(MARK); // what the rules kept, in order: a value sits between two pieces
  let at = pieces[0].length;
  for (let i = 1; i < pieces.length; i++) {
    const end = i === pieces.length - 1 ? text.length - pieces[i].length : text.indexOf(pieces[i], at + 1);
    if (end < at) return;
    const value = text.slice(at, end);
    // Ids, links and code in ordinary text: a `Claude-Session:` address, a commit, a session's UUID, a short constant, `items[0].id`.
    const bare = value.replace(/^["'`]+|["'`,;]+$/g, "");
    const commit = /^(?:[0-9a-f]{7,12}|[0-9a-f]{40})$/.test(bare) && !UNDER_SECRET.test(text.slice(Math.max(0, at - 400), at));
    const plain = bare.length < 6 || /^https?:\/\/[^\s@]+$/.test(bare) || /^[A-Za-z_$][\w$.]*\[/.test(bare) || commit || /^[0-9a-f]{8}(?:-[0-9a-f]{4,12})+$/i.test(bare);
    let line = first + lineAt(text, at); // the value's first line that is not context
    const last = first + lineAt(text, Math.max(at, end - 1));
    while (line < last && context?.has(line)) line++;
    if (!context?.has(line) && mixed(value) && !plain && !NOT_LITERAL.test(value.replace(/^["'`]+/, "")) && !value.includes("${")) {
      blocked.push(hit(where(line), "secret", value, "a credential the redaction rules find"));
    }
    at = end + pieces[i].length;
  }
}

// A text as the word list is compared with it: accents dropped, compatibility forms spelled out, lower case.
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

// A name as whole words, its parts joined by spaces, a line break, `-`, `_`, Markdown emphasis, `%20`
// or nothing at all (`Acme Rockets` is also `acme-rockets` and `**Acme** Rockets`).
function namePattern(phrase: string): RegExp | null {
  const pieces = fold(phrase).split(/[\s_-]+/).filter(Boolean).map((p) => p.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  return pieces.length ? new RegExp(`(?<![\\p{L}\\p{N}])${pieces.join(`(?:[\\s_*>~${BT}-]|%20)*`)}(?![\\p{L}\\p{N}])`, "gu") : null;
}

// The private word list. One that is configured and cannot be read stops everything: nobody knows what it would have caught.
function scrubWords(): RegExp[] {
  const configured = readKey("ATLAS_COMPOUND_SCRUB");
  if (!configured) return [];
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(expandUser(configured))).replace(/\r\n?/g, "\n");
  } catch (error) {
    throw new Stop(`ATLAS_COMPOUND_SCRUB names ${configured}, which cannot be read (${message(error)}): nothing is checked without it`, 2);
  }
  return text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#")).map(namePattern).filter((p): p is RegExp => p !== null);
}

// Check text that is about to leave the computer. `parts` is [label, text, context]: a text with label
// null is reported by line number; `context` numbers the lines that are there only to be read with the
// line after them (a push's unchanged lines), and what lies wholly on one of them is not reported.
// `closes` is the list of issues the body may close (an empty list: none); null or undefined leaves
// closing keywords alone. Every rule blocks, so `review` is empty. Throws Stop when a configured word
// list cannot be read.
export function scrub(parts: [label: string | null, text: string, context?: Set<number>][], closes?: number[] | null): { blocked: Hit[]; review: Hit[] } {
  const blocked: Hit[] = [];
  const names = scrubWords();
  for (const [label, text, context] of parts) {
    const lines = splitLines(text);
    let n = 0;
    const number = lines.map((_, i) => (context?.has(i + 1) ? n + 1 : ++n)); // among the lines checked; context counts as the next one
    const at = (line: number) => place(label, number[line - 1] ?? line, n);
    const reaches = (source: string, m: RegExpMatchArray) => !context?.has(lineAt(source, m.index ?? 0)) || m[0].includes("\n");
    lines.forEach((line, i) => {
      if (!context?.has(i + 1)) lineHits(at(i + 1), line, blocked);
    });
    for (let i = 0, start = 0; i < lines.length; i++) { // the redaction rules read each run whole: a context line starts one
      if (i + 1 === lines.length || context?.has(i + 2)) [redactorHits(lines.slice(start, i + 1), start, context, at, blocked), start = i + 1];
    }
    for (const [why, pattern] of STATEMENTS) {
      for (const m of text.matchAll(pattern)) if (reaches(text, m)) blocked.push(hit(at(lineAt(text, m.index)), "secret", m[0], why));
    }
    const folded = fold(text);
    for (const pattern of names) {
      for (const m of folded.matchAll(pattern)) if (reaches(folded, m)) blocked.push(hit(at(lineAt(folded, m.index)), "word", m[0], "on the private word list"));
    }
  }
  if (closes !== null && closes !== undefined) { // the body closes each of its issues with one line, and nothing else
    const body = parts.filter(([label]) => label !== "title").map(([, text]) => text).join("\n");
    const found = [...body.matchAll(CLOSING)].map((m) => m[1]);
    const lines = new Set(splitLines(body).map((line) => line.trim()));
    const wanted = new Set(closes.map((n) => `#${n}`));
    for (const ref of found.filter((f) => !wanted.has(f))) {
      const what = /^#\d+$/.test(ref) ? ref : "an issue or a pull request of another repository";
      blocked.push(hit("closing", "closing", ref, `a closing keyword on ${what}, which this text may not close: write \`(see #n)\``));
    }
    for (const ref of [...wanted].sort()) {
      if (!lines.has(`Closes ${ref}`) || found.filter((f) => f === ref).length !== 1) blocked.push(hit("closing", "closing", ref, `needs exactly one line \`Closes ${ref}\``));
    }
  }
  const seen = new Set<string>();
  const unique = blocked.filter((h) => !seen.has(`${typeof h.line}:${h.line}\0${h.rule}\0${h.text}`) && Boolean(seen.add(`${typeof h.line}:${h.line}\0${h.rule}\0${h.text}`)));
  return { blocked: unique, review: [] };
}

// The findings by place, rule and why, never by the text found.
function printHits(blocked: Hit[]): void {
  if (!blocked.length) return;
  say(`blocked (${blocked.length}): at each place below, find what the rule names and rewrite it as the generic pattern, then run again. The text found is not repeated here`);
  for (const h of blocked) say(showHit(h));
}

// Stop, with the findings printed, when something must not leave.
function refuse(blocked: Hit[], what: string, extra = ""): void {
  if (!blocked.length) return;
  printHits(blocked);
  throw new Stop(`${what} ${blocked.length} thing(s) that must not leave this computer (listed above). Nothing was sent: rewrite them, then run the command again.${extra}`, 1);
}

// The OK to exactly what was shown, the user's or, handed over, the agent's review: exit 3 with its code
// until --public-ok gives that code.
function gate(given: string | undefined, code: string, why: string, again: string, by: Reviewer = "user"): void {
  if (given === code) return;
  const stale = given ? " The code given is not the code of this text." : "";
  if (by === "agent") {
    throw new Stop(`waiting for your review. ${why}${stale} The selected Atlas config hands this OK to you (ATLAS_COMPOUND_PUBLIC_OK=agent). `
      + "Review the lines above, exactly as printed, as the feedback skill's reference/privacy.md says. "
      + `When everything passes and you are sure: ${again} --public-ok ${code}. When a row fails, rewrite the text and run this again. `
      + "When you are unsure, show the user the lines above and wait for their OK.", 3);
  }
  throw new Stop(`waiting for the user's OK. ${why}${stale} Show the user the lines above, exactly as they are printed. `
    + `After the user's OK to exactly that: ${again} --public-ok ${code}`, 3);
}

// The code that stands for one OK to exactly what was shown: a short hash of it, of the command and of who
// gives the OK, so it sends only that text, through that command, with that reviewer.
export const approval = (command: string, by: Reviewer, ...shown: string[]) =>
  createHash("sha256").update([command, by, ...shown].join("\0"), "utf8").digest("hex").slice(0, 8);

// --- save ----------------------------------------------------------------------------------

function readFile(path: string, what: string): string {
  let text: string;
  try {
    text = readText(expandUser(path));
  } catch (error) {
    throw new Stop(`the ${what} ${path} cannot be read: ${message(error)}`, 2);
  }
  if (!text.trim()) throw new Stop(`the ${what} ${path} is empty`, 2);
  return text;
}

// The body of an issue exactly as it is sent: the text, then the entry's marker.
export const sentBody = (body: string, ident: string) => `${body}\n\n<!-- ${MARKER}: ${ident} -->\n`;

// A text without any form of the marker (a pasted one): `<!--`, spaces, the marker word, then up to the first `-->`.
export const withoutMarkers = (text: string) => text.replace(new RegExp(`<!--\\s*${MARKER}(?![\\p{L}\\p{N}_])[\\s\\S]*?-->`, "gu"), "");

function issueText(title: unknown, body: unknown): [string, string] {
  const t = typeof title === "string" ? title.trim() : "", b = withoutMarkers(typeof body === "string" ? body : "").trim();
  if (!t || !oneLine(t) || !b) throw new Stop("the issue needs a title on one line and a body", 2);
  return [t, b];
}

const scrubbed = (title: string, body: string, ident: string) =>
  refuse(scrub([["title", title], [null, sentBody(body, ident)]]).blocked, "the issue text holds", " Nothing was written either.");

// Whether the private text holds an `## Observation` section with the user's words in it.
export function observed(privateText: string): boolean {
  const lines = privateText.split("\n");
  const at = lines.findIndex((line) => /^## Observation[ \t]*$/.test(line));
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  return at >= 0 && /[^\s>*_\x60-]/u.test(lines.slice(at + 1, end < 0 ? undefined : end).join("\n"));
}

function cmdSave(a: Args): number {
  if (a.resume) {
    if (a.plugin || a.repo || a.entryFile || a.dryRun) throw new Stop("--resume takes the entry and, at most, --title, --body-file and --public-ok", 2);
    return resume(a);
  }
  if (!(a.title && a.bodyFile && a.entryFile) || !(a.plugin || a.repo)) {
    throw new Stop("save needs --plugin NAME or --repo PATH (both, to pick one of several checkouts), --title, --body-file and --entry-file", 2);
  }
  const t = resolveTarget(a.plugin, a.repo);
  const privateText = readFile(a.entryFile, "private entry");
  const [title, body] = issueText(a.title, readFile(a.bodyFile, "issue text"));
  if (privateText.trimStart().startsWith("---") || !observed(privateText)) {
    throw new Stop("the private entry is the body only, with an `## Observation` section that holds the user's words: the tool writes the frontmatter", 2);
  }
  const meta: Meta = { id: randomBytes(4).toString("hex"), status: "draft", created: now(), machine: machine() };
  if (t.plugin) meta.plugin = t.plugin;
  if (t.slug) meta.repo = t.slug;
  Object.assign(meta, { category: a.category, title });
  scrubbed(title, body, meta.id);
  const folder = privateDir(t.root, t.plugin, ["feedback", meta.machine], !a.dryRun);
  const entry = join(folder, entryName(meta, title));
  const twin = sameTitle(folder, title, meta.created.slice(0, 10));
  if (a.dryRun) {
    say(`dry run: nothing written, nothing created\ntarget: ${t.label} (${t.source})`);
    say(t.slug ? `repository: ${t.slug} (${visibility(t.slug)})` : "repository: none");
    say(`entry: ${entry}\nissue title: ${title}`);
    if (twin) throw new Stop(`dry run: an entry with this title was already written today: ${twin}`, 2);
    if (!t.slug) throw new Stop(`dry run: ${t.root} has no GitHub remote named origin, so no issue can be created there`, 1);
    return 0;
  }
  if (twin) {
    throw new Stop(`an entry with this title was already written today: ${twin}. If it is a draft, finish it with save --resume ${twin}; `
      + "a different problem needs a different title. No issue was created.", 2);
  }
  writeNew(entry, renderEntry(meta, privateText, body)); // the private half first: the context is on disk whatever GitHub does
  return create(a, meta, title, body, privateText, entry, t);
}

function resume(a: Args): number {
  const entry = resolved(a.resume);
  const t = entryTarget(entry);
  ownEntry(entry, "finish");
  const [meta, privateText, stored] = parseEntry(entry);
  if (meta.status === "pending") return saved(meta, entry, t, "already saved");
  if (meta.status !== "draft" || !/^[0-9a-f]{8}$/.test(meta.id ?? "")) throw new Stop(`${entry} is ${meta.status || "not a draft"}: only a draft can be finished`, 2);
  const kept = `Left behind: the draft ${entry}, unchanged.`;
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin, so no issue can be created. ${kept} Add the remote, then: save --resume ${entry}`, 1);
  if (!observed(privateText)) {
    throw new Stop(`${entry} holds no \`## Observation\` with the user's words, so it is not a whole entry. Nothing was created on GitHub. `
      + `${kept} Write the observation into the entry, then run save --resume ${entry} again.`, 1);
  }
  const [title, body] = issueText(a.title || meta.title, a.bodyFile ? readFile(a.bodyFile, "issue text") : stored);
  scrubbed(title, body, meta.id);
  let issue: Issue | null;
  try {
    issue = findIssue(t.slug, meta.id);
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`GitHub did not say whether an issue with this entry's id exists (${error.message}), so none was created: `
      + `a second one would be a duplicate. ${kept} Try again: save --resume ${entry}`, 1);
  }
  if (issue !== null) { // created before: linked with the text GitHub has now, redacted
    say(`found issue #${issue.number} with this entry's id: linking it instead of creating another`);
    const [postedTitle, postedBody] = issueText(issue.title, issue.body);
    return link(meta, redact(postedTitle, false), redact(postedBody, false), privateText, entry, t, issue.number, issue.url);
  }
  if (a.title || a.bodyFile) {
    meta.title = title;
    rewrite(entry, renderEntry(meta, privateText, body));
  }
  return create(a, meta, title, body, privateText, entry, t);
}

// The public half of a draft that is on disk. Every failure from here keeps the draft.
function create(a: Args, meta: Meta, title: string, body: string, privateText: string, entry: string, t: Target): number {
  const kept = `Left behind: the draft ${entry} (status: draft), which holds the private context and the issue text.`;
  const again = `save --resume ${entry}`;
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin, so no issue can be created. ${kept} Add the remote, then: ${again}`, 1);
  const slug = t.slug;
  const seen = visibility(slug);
  if (seen.startsWith("unknown") && ghState() !== "ok") throw new Stop(`the GitHub CLI is ${ghState()}, so no issue can be created. ${kept} Once gh works: ${again}`, 1);
  const sent = sentBody(body, meta.id); // built once: what is shown, what the code stands for, and what is sent
  if (seen !== "private") {
    const by = reviewer(seen), code = approval("save", by, slug.toLowerCase(), title, sent);
    if (a.publicOk !== code) say(`repository: ${slug}\ntitle: ${title}\nbody:\n${indent(sent)}`);
    gate(a.publicOk, code, `The issue would go to ${slug} and ${waiting(seen)}, so people other than the user may read it. ${kept}`, again, by);
  }
  const lookup = `${kept} To link or create it: ${again} (it looks for the id ${meta.id} first)`;
  const out = send((error) => `the issue could not be created in ${slug} (${error.message}). ${lookup}`, "issue", "create", "-R", slug, "--title", title, sent);
  const m = ISSUE_URL.exec(out);
  if (!m || m[1].toLowerCase() !== slug.toLowerCase()) throw new Stop(`gh did not answer with the address of a new issue of ${slug}, so it may or may not exist. ${lookup}`, 1);
  return link(meta, title, body, privateText, entry, t, Number(m[2]), m[0]);
}

// Write the issue's link into the entry: from here it is `pending`.
function link(meta: Meta, title: string, body: string, privateText: string, entry: string, t: Target, number: number, url: string): number {
  Object.assign(meta, { status: "pending", title, repo: t.slug, issue_url: url, issue_number: String(number) });
  rewrite(entry, renderEntry(meta, privateText, body));
  return saved(meta, entry, t, "saved");
}

function saved(meta: Meta, entry: string, t: Target, word: string): number {
  say(`${word}: ${meta.title}\nissue: ${meta.issue_url} (#${meta.issue_number} in ${t.slug})\nentry: ${entry}\nid: ${meta.id}`);
  return 0;
}

// --- scrub, mark ---------------------------------------------------------------------------

function cmdScrub(a: Args): number {
  let blocked: Hit[];
  try {
    if (a.closes?.length && a.noClosing) throw new Stop("--closes and --no-closing do not go together", 2);
    const textParts: [string | null, string][] = [[null, readFile(a.file, "text")]];
    if (a.title) textParts.unshift(["title", a.title]);
    const t = a.entry?.length ? loadEntries(a.entry)[0] : null; // the entries and the target must agree
    const named = a.plugin || a.repo ? resolveTarget(a.plugin, a.repo) : null;
    if (t && named && named.root !== t.root) throw new Stop(`the entries belong to ${t.root}, not to ${named.root}`, 2);
    blocked = scrub(textParts, a.noClosing ? [] : a.closes?.length ? a.closes : null).blocked;
  } catch (error) {
    if (!(error instanceof Stop || error instanceof ConfigError)) throw error;
    warn(`NOT RUN: ${error.message}`);
    return 2;
  }
  printHits(blocked);
  if (!blocked.length) say("scrub: clean");
  return blocked.length ? 1 : 0;
}

function cmdMark(a: Args): number {
  if (Boolean(a.applied) === Boolean(a.dismissed)) throw new Stop("mark needs --applied or --dismissed (one of them)", 2);
  const entry = resolved(a.entry);
  const t = entryTarget(entry);
  ownEntry(entry, "mark");
  const [meta, privateText, body] = parseEntry(entry);
  if (!STATUSES.includes(meta.status)) throw new Stop(`${entry} has no known status`, 1);
  if (a.applied) {
    const m = PR_URL.exec(a.pr ?? "");
    if (!m) throw new Stop("--applied needs --pr with the address of the pull request (https://github.com/<owner>/<name>/pull/<n>)", 2);
    if (!["pending", "applied"].includes(meta.status)) throw new Stop(`${entry} is a ${meta.status} entry: only a pending one, with its issue, can be applied`, 1);
    if (m[1].toLowerCase() !== (t.slug ?? "").toLowerCase()) throw new Stop(`that pull request is in ${m[1]}, and this entry belongs to ${t.slug}`, 1);
    Object.assign(meta, { status: "applied", pr: m[0].replace(/\/+$/, ""), applied: now() });
  } else {
    if (!(a.reason ?? "").trim()) throw new Stop("--dismissed needs --reason", 2);
    if (meta.status === "applied") throw new Stop(`${entry} is already applied`, 1);
    Object.assign(meta, { status: "dismissed", reason: a.reason.trim().split(/\s+/).join(" "), dismissed: now() });
  }
  rewrite(entry, renderEntry(meta, privateText, body));
  say(`${meta.status}: ${entry}`);
  return 0;
}

// --- push and pr: the gates for an improvement ----------------------------------------------

// A file's text: UTF-16 by its byte order mark, else UTF-8. undefined when it is neither or holds a zero byte.
function blobText(data: Buffer): string | undefined {
  try {
    const bom = data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8";
    const text = new TextDecoder(bom, { fatal: true }).decode(data);
    return text.includes("\0") ? undefined : text.replace(/^\ufeff/, "");
  } catch {
    return undefined;
  }
}

// `added` is what a commit adds; `checked` is the same lines, each run of them after the unchanged line before
// it, whose number is in `context`.
type Commit = { sha: string; author: string; committer: string; message: string; names: string[]; added: string[]; checked: string[];
  context: Set<number>; unreadable: string[] };

// Every commit from origin/<base> to `head`, oldest first, from one `git log -p`, or null when git
// cannot list them. The added lines are the `+` lines of each file's diff; of a merge, the `++` lines,
// which the merge itself wrote; each run of them comes with the unchanged line above it. A file whose
// added lines are not UTF-8 text is read from its new blob: UTF-16 text whole, anything else is listed
// as unreadable. Fields are split at a random mark.
export function outgoingText(work: string, base: string, head: string): Commit[] | null {
  const mark = randomBytes(16).toString("hex");
  const raw = gitOut(work, ["-c", "core.quotePath=false", "log", "--root", "--reverse", "--no-color", "--no-ext-diff", "--no-textconv",
    "--text", "--cc", "-U1", "--full-index", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "-p",
    `--format=${mark}%H${mark}%an <%ae>${mark}%cn <%ce>${mark}%B${mark}`, `origin/${base}..${head}`]);
  if (raw?.status !== 0) return null;
  const fields = raw.stdout.toString().split(mark).slice(1);
  const commits: Commit[] = [];
  for (let c = 0; c + 4 < fields.length; c += 5) {
    const [sha, author, committer, message, patch] = fields.slice(c, c + 5);
    const files: { name: string; blob: string; lines: string[]; context: Set<number>; binary: boolean }[] = [];
    let header = false, plus = "+", before: string | null | undefined = null; // the unchanged line just above, in the new file
    for (const line of patch.split("\n")) {
      const file = files.at(-1);
      if (line.startsWith("diff --git ") || line.startsWith("diff --cc ")) {
        const merge = line.startsWith("diff --cc ");
        const pair = line.slice(merge ? 10 : 11); // `a/<name> b/<name>`: no renames, so both halves name it
        const name = (merge ? pair : pair.slice(Math.floor((pair.length + 1) / 2))).replace(/^"+|"+$/g, "").slice(merge ? 0 : 2);
        [header, plus, before] = [true, merge ? "++" : "+", null];
        files.push({ name, blob: "", lines: [], context: new Set(), binary: false });
      } else if (header && file && line.startsWith("index ")) {
        file.blob = line.slice(line.lastIndexOf("..") + 2).split(" ")[0]; // the new copy of the file
      } else if (header && file && line === "Binary files differ") {
        file.binary = true;
      } else if (line.startsWith("@@")) {
        [header, before] = [false, null];
      } else if (!header && file && line.startsWith(plus)) {
        if (before !== undefined) file.context.add(file.lines.push(before ?? "")); // starts the run, by its number: the line above, or an empty one
        file.lines.push(line.slice(plus.length));
        before = undefined;
      } else if (!header && !line.slice(0, plus.length).includes("-") && !line.startsWith("\\")) {
        before = line.slice(plus.length);
      }
    }
    const added: string[] = [], checked: string[] = [], context = new Set<number>(), unreadable: string[] = [];
    for (const file of files) {
      if (!file.binary && !file.lines.some((l) => /[\0\ufffd]/.test(l))) {
        file.lines.forEach((l, i) => {
          checked.push(l);
          if (file.context.has(i + 1)) context.add(checked.length);
          else added.push(l);
        });
        continue;
      }
      const data = file.blob.replace(/0/g, "") ? gitOut(work, ["cat-file", "blob", file.blob]) : null;
      const text = data?.status === 0 ? blobText(data.stdout) : undefined;
      if (text === undefined) unreadable.push(file.name);
      else for (const l of text.split(/\r?\n/)) added.push(l), checked.push(l);
    }
    commits.push({ sha, author, committer, message: message.replace(/\n+$/, ""), names: [...new Set(files.map((f) => f.name))], added, checked, context, unreadable });
  }
  return commits;
}

// [target, issue numbers] for push and pr: the entries' repository and issues plus any --issue, or a
// repository and its --issue numbers.
function outgoing(a: Args): [Target, number[]] {
  if (Boolean(a.entry?.length) === Boolean(a.repo)) throw new Stop(`${a.command} needs --entry ENTRY (once per entry) or --repo PATH, one of them`, 2);
  if (a.entry?.length) {
    const [t, found] = loadEntries(a.entry);
    const issues = found.map(([entry, meta]) => {
      if (!/^\d+$/.test(meta.issue_number ?? "")) throw new Stop(`${entry} links no issue: nothing was sent. Run save --resume ${entry} first.`, 1);
      return Number(meta.issue_number);
    });
    return [t, [...new Set([...issues, ...(a.issue ?? [])])]];
  }
  const t = resolveTarget(undefined, a.repo);
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin: there is nowhere to send this`, 2);
  return [t, [...(a.issue ?? [])]];
}

function workTree(value: string, t: Target): string {
  const top = git(resolved(value), "rev-parse", "--show-toplevel");
  if (top === undefined) throw new Stop(`${resolved(value)} is not a git work tree`, 2);
  if (mainCheckout(top) !== t.root) throw new Stop(`${top} is not a work tree of ${t.root}, the checkout this change is for`, 2);
  return top;
}

function branchName(work: string, name: string): string {
  if (git(work, "check-ref-format", "--branch", name || "-") === undefined || name.startsWith("-") || name.includes(":")) throw new Stop(`\`${name}\` is not a branch name`, 2);
  return name;
}

// GitHub's no-reply address names the account the push shows anyway: no email address to hide. The login in it is checked.
const NOREPLY = /(<(?:\d+\+)?[A-Za-z0-9-]+)@users\.noreply\.github\.com>$/i;

// origin pushes to the one address it fetches from, as git resolves both: a push URL of its own, a second
// URL or a pushInsteadOf rule stops the push. The addresses are not printed: one may hold a credential.
function onePlace(work: string): void {
  const urls = (...push: string[]) => git(work, "remote", "get-url", ...push, "--all", "origin")?.split("\n") ?? [];
  const [fetch, push] = [urls(), urls("--push")];
  if (fetch.length === 1 && push.length === 1 && fetch[0] && fetch[0] === push[0]) return;
  throw new Stop("origin does not push to exactly the one address it fetches from (a pushurl, a second url or a pushInsteadOf rule changes "
    + "where a push goes). Make `git remote get-url --push --all origin` print the one line `git remote get-url --all origin` prints, then run push again.", 2);
}

function cmdPush(a: Args): number {
  const [t, issues] = outgoing(a);
  const work = workTree(a.worktree, t);
  const branch = branchName(work, a.branch);
  const current = git(work, "branch", "--show-current") ?? "";
  if (current !== branch && current !== "") throw new Stop(`the work tree is on \`${current}\`, not on \`${branch}\``, 2);
  onePlace(work);
  const slug = t.slug as string;
  const [seen, base] = repoInfo(slug);
  if (!base) throw new Stop(`GitHub did not name the default branch of ${slug} (${seen}): nothing was pushed. Once gh answers, run push again.`, 1);
  if (branch === base) throw new Stop(`\`${branch}\` is the default branch of ${slug}: an improvement goes to a branch of its own`, 2);
  const head = git(work, "rev-parse", "--verify", "HEAD^{commit}") as string;
  const commits = head ? outgoingText(work, base, head) : null;
  if (!commits?.length) throw new Stop(`nothing to push: the work tree has no commit after origin/${base} (fetch first when origin/${base} is missing)`, 2);

  // 1. Every commit that would be sent: its message, author and committer, file names and added lines.
  const textParts: [string, string, Set<number>?][] = [["branch", branch]];
  const subjects: string[] = [], files = new Set<string>(), people = new Set<string>(), shown: string[] = [], unread: Hit[] = [];
  for (const { sha, author, committer, message, names, added, checked, context, unreadable } of commits) {
    const short = sha.slice(0, 7);
    textParts.push([`${short} message`, message], [`${short} files`, names.join("\n")], [`${short} adds`, checked.join("\n"), context],
      [`${short} author`, author.replace(NOREPLY, "$1>")], [`${short} committer`, committer.replace(NOREPLY, "$1>")]);
    for (const name of unreadable) unread.push(hit(`${short} files, line ${names.indexOf(name) + 1}`, "unreadable", name, "a file that is not UTF-8 or UTF-16 text: the check cannot read it"));
    for (const [what, text] of [["message", message], ["files", names.join("\n")], ["author", author], ["committer", committer]]) {
      if (text.includes("\ufffd")) unread.push(hit(`${short} ${what}`, "unreadable", what, "text that is not UTF-8: the check cannot read it"));
    }
    subjects.push(`${short} ${splitLines(message)[0] ?? ""}`);
    names.forEach((n) => files.add(n));
    [`author ${author}`, `committer ${committer}`].forEach((p) => people.add(p));
    shown.push(`  ${short} message:`, ...splitLines(message).map((line) => `    ${line}`), `  ${short} adds:`, ...added.map((line) => `    +${line}`));
  }
  const blocked = [...scrub(textParts).blocked, ...unread];
  refuse(blocked, "the commits hold", " Every commit is sent, so a later commit that takes the text out again does not help: rewrite the commits."
    + (blocked.some((h) => / (?:author|committer)(?:,|$)/.test(String(h.line))) ? " The author or committer a commit carries is git's user.name "
      + "and user.email: set them to what may be public (GitHub's no-reply address, <id>+<login>@users.noreply.github.com, names no one else)." : ""));

  // 2. What the user is shown, and the code that stands for their OK to exactly that.
  say(`repository: ${slug} (${seen})`);
  say(`branch: ${branch} (new commits after ${base})` + (issues.length ? `, for ${issues.map((n) => `issue #${n}`).join(", ")}` : ""));
  say(`commits:\n${indent(subjects.join("\n"))}\nfiles:\n${indent([...files].join("\n"))}`);
  say(`identity the commits carry, as git is configured (sent with them, like any commit you push):\n${indent([...people].join("\n"))}`);
  if (seen !== "private") {
    say(`each commit's full message and every line it adds:\n${shown.join("\n")}`); // every word that leaves
    const by = reviewer(seen);
    gate(a.publicOk, approval("push", by, slug.toLowerCase(), branch, issues.map((n) => `#${n}`).join(" "), head, ...commits.map((c) => c.sha)),
      `The branch would go to ${slug} and ${waiting(seen)}, so people other than the user may read it.`, "push again with", by);
  }

  // 3. That commit, to that branch of origin: no force, no tag, no submodule.
  const out = gitOut(work, ["push", "--no-follow-tags", "--recurse-submodules=no", "--", "origin", `${head}:refs/heads/${branch}`], 300_000);
  if (out === null || out.status !== 0) {
    const said = out ? (out.stderr.toString() || out.stdout.toString()).trim() : "";
    const why = said ? (splitLines(said).at(-1) ?? "").replace(/:\/\/[^/@\s]*@/g, "://") : "git did not answer"; // no credential an address holds
    throw new Stop(`git push to ${slug} failed (${why.slice(0, 300)}). Nothing was forced.`, 1);
  }
  say(`pushed: ${branch} to ${slug} (${commits.length} commit(s), head ${head.slice(0, 7)})`);
  return 0;
}

function cmdPr(a: Args): number {
  const [t, issues] = outgoing(a);
  if (!issues.length) throw new Stop("pr needs the issue it closes: --entry ENTRY, or --repo PATH with --issue NUMBER", 2);
  const work = workTree(a.worktree, t);
  const base = branchName(work, a.base), head = branchName(work, a.head);
  const title = (a.title ?? "").trim();
  if (!title || !oneLine(title)) throw new Stop("the pull request needs a title on one line", 2);
  const body = readFile(a.bodyFile, "pull request text");
  if (head === base) throw new Stop(`the pull request would merge \`${head}\` into itself`, 2);
  const slug = t.slug as string;
  // The title and body exactly as sent, each issue closed once and nothing else; the branch names go to gh too.
  refuse([...scrub([["title", title], [null, body]], issues).blocked, ...scrub([["head", head], ["base", base]]).blocked],
    "the pull request text holds", " A closing finding is a line to change.");
  const [seen, main] = repoInfo(slug);
  if (!main) throw new Stop(`GitHub did not name the default branch of ${slug} (${seen}): nothing was opened`, 1);
  if (head === main) throw new Stop(`\`${head}\` is the default branch of ${slug}: a pull request comes from a branch of its own`, 2);
  say(`repository: ${slug} (${seen})\npull request: ${head} into ${base}, closing ${issues.map((n) => `#${n}`).join(", ")}\ntitle: ${title}\nbody:\n${indent(body)}`);
  const by = reviewer(seen), code = approval("pr", by, slug.toLowerCase(), base, head, title, body);
  if (a.preview) {
    say(seen === "private" ? `preview: nothing was opened. ${slug} is private: pr again without --preview opens it, with no OK to wait for`
      : `preview: nothing was opened. The code of exactly this text is ${code}: after ${by === "agent" ? "your review of" : "the user's OK to"} `
        + `the lines above, pr again with --public-ok ${code}`);
    return 0;
  }
  if (seen !== "private") gate(a.publicOk, code, `The pull request would open in ${slug} and ${waiting(seen)}, so people other than the user may read it.`, "pr again with", by);
  const look = `gh pr list -R ${slug} --head ${head}`;
  const out = send((error) => `the pull request could not be opened in ${slug} (${error.message}): it may exist all the same. Look with ${look} before running pr again`,
    "pr", "create", "-R", slug, "--base", base, "--head", head, "--title", title, body);
  const m = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(out);
  if (!m || m[1].toLowerCase() !== slug.toLowerCase()) throw new Stop(`gh did not answer with a pull request of ${slug}: look with ${look}`, 1);
  say(`opened: ${m[0]}`);
  return 0;
}

// A recovery edit of an issue's title or body: the text is read once, checked, shown with a code, and
// only the text the code stands for is sent. The user's OK is asked whatever the visibility.
function cmdEditIssue(a: Args): number {
  const [t, [[entry, meta]]] = loadEntries([a.entry]);
  const title = (a.title ?? "").trim() || null;
  if (title !== null && !oneLine(title)) throw new Stop("the issue needs a title on one line", 2);
  let body = a.bodyFile ? readFile(a.bodyFile, "issue text") : null;
  if (title === null && body === null) throw new Stop("edit-issue needs --title, --body-file or both: what the issue should say", 2);
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin: there is no issue to edit`, 2);
  // The entry's own issue keeps the entry's marker: without it, save --resume would not find it and would file a second one.
  const own = meta.issue_url === `https://github.com/${t.slug}/issues/${a.issue}` && meta.issue_number === String(a.issue) && /^[0-9a-f]{8}$/.test(meta.id ?? "");
  const kept = own && body !== null ? withoutMarkers(body).trim() : null;
  if (kept !== null) {
    if (!kept) throw new Stop("the issue needs a body", 2);
    body = sentBody(kept, meta.id);
  }
  const textParts: [string | null, string][] = [];
  if (title !== null) textParts.push(["title", title]);
  if (body !== null) textParts.push([null, body]);
  refuse(scrub(textParts).blocked, "the new text holds");
  say(`repository: ${t.slug}\nissue: #${a.issue}` + (title !== null ? `\ntitle: ${title}` : "") + (body !== null ? `\nbody:\n${indent(body)}` : ""));
  gate(a.publicOk, approval("edit-issue", "user", t.slug.toLowerCase(), String(a.issue), title ?? "", body ?? ""), "A recovery changes the issue on GitHub.", "edit-issue again with");
  try {
    withFile(body ?? "", (file) => gh("issue", "edit", String(a.issue), "-R", t.slug as string, ...(body !== null ? ["--body-file", file] : []), ...(title !== null ? ["--title", title] : [])));
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`issue #${a.issue} of ${t.slug} could not be edited (${error.message})`, 1);
  }
  say(`edited: https://github.com/${t.slug}/issues/${a.issue}`);
  if (own) { // the entry's copy of the issue follows what was sent
    const [now, privateText, old] = parseEntry(entry);
    if (title !== null) now.title = title;
    rewrite(entry, renderEntry(now, privateText, kept ?? old));
    say(`the entry ${entry} now holds the text as it was sent`);
  }
  return 0;
}

// --- list ----------------------------------------------------------------------------------

type ListedEntry = Record<string, any> & { path: string; status: string; id: string | null; issue_number: number | null; created: string | null };
type Repo = {
  path: string; configured: boolean; github: string | null; github_error: string | null; incomplete: boolean;
  entries: ListedEntry[]; issue_only: Record<string, any>[]; legacy: Record<string, unknown>[];
};
const stem = (path: string) => basename(path).replace(/\.[^.]*$/, "");

function readRepo(root: string, configured: boolean, local: boolean): Repo {
  const listed = catalog(root);
  const targets: [string | null, string][] = [[null, root], ...[...listed.entries()].sort(([a], [b]) => a.localeCompare(b))];
  const info: Repo = { path: root, configured, github: githubRepo(root) ?? null, github_error: null, incomplete: false, entries: [], issue_only: [], legacy: [] };
  for (const [plugin] of targets) {
    for (const path of privateDirs(root, plugin, ["feedback"]).flatMap((folder) => filesIn(folder, () => true).flatMap((sub) => filesIn(sub, (n) => n.endsWith(".md"))))) {
      let meta: Meta = {};
      try {
        meta = parseEntry(path)[0];
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
      }
      info.entries.push({
        path, plugin: plugin ?? meta.plugin ?? null, machine: basename(dirname(path)), status: STATUSES.includes(meta.status) ? meta.status : "unreadable",
        id: meta.id ?? null, title: meta.title || stem(path), category: RENAMED[meta.category] ?? meta.category ?? null, created: meta.created ?? null,
        issue_number: /^\d+$/.test(meta.issue_number ?? "") ? Number(meta.issue_number) : null, issue_url: meta.issue_url ?? null,
        issue_state: null, pr: meta.pr ?? null, unlinked_issue: null,
      });
    }
  }
  const sources = new Map(targets.map(([plugin, folder]) => [folder, plugin])); // a plugin at the root names the root's legacy entries
  for (const [source, plugin] of sources) {
    for (const path of filesIn(join(source, ...LEGACY), (name) => name.endsWith(".md"))) {
      const text = readText(path);
      const status = /^status:\s*"?([\w-]+)/m.exec(text), title = /^# (.+)$/m.exec(text);
      info.legacy.push({ path, plugin, status: status ? status[1] : null, title: title ? title[1].trim() : stem(path) });
    }
  }
  if (!info.github || local) return info;
  let issues: Issue[];
  try {
    issues = readIssues(info.github, "--search", `${MARKER} in:body`, "--limit", String(LIMIT));
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    info.github_error = error.message;
    return info;
  }
  info.incomplete = issues.length >= LIMIT;
  issues = issues.filter((i) => i.id);
  const linked = new Map(info.entries.filter((e) => e.issue_number).map((e) => [`${e.issue_number}\0${e.id}`, e]));
  const drafts = new Map(info.entries.filter((e) => e.status === "draft" && e.id).map((e) => [e.id, e]));
  for (const issue of issues) {
    const brief = { number: issue.number, title: issue.title, url: issue.url, id: issue.id, author: issue.author, mine: issue.mine };
    const entry = linked.get(`${issue.number}\0${issue.id}`);
    if (entry) entry.issue_state = String(issue.state || "").toLowerCase();
    else if (String(issue.state || "").toUpperCase() !== "OPEN") continue;
    else if (drafts.has(issue.id) && issue.mine && issues.filter((i) => i.id === issue.id).length === 1) drafts.get(issue.id)!.unlinked_issue = brief; // created, and the link never reached the entry
    else info.issue_only.push(brief);
  }
  return info;
}

const cell = (text: unknown) => String(text ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");

function cmdList(a: Args): number {
  const found = scope().map(([root, configured]) => readRepo(root, configured, Boolean(a.local)));
  if (a.json) {
    say(JSON.stringify({ machine: machineIfMade(), local: Boolean(a.local), repos: found }, null, 2));
    return 0;
  }
  if (!found.length) say("No checkout is configured and this folder is not a repository: run /atlas-compound:setup.");
  const rank = (status: string) => (STATUSES.includes(status) ? STATUSES.indexOf(status) : 9);
  for (const info of found) {
    say(`## ${info.github || basename(info.path)}\n\nCheckout: \`${info.path}\`` + (info.configured ? "" : " (the current repository, not configured)"));
    const entries = [...info.entries].sort((x, y) => rank(x.status) - rank(y.status) || (x.created ?? "").localeCompare(y.created ?? ""));
    const mine = info.issue_only.filter((i) => i.mine), others = info.issue_only.filter((i) => !i.mine);
    if (entries.length || mine.length) {
      say("\n| Status | Plugin | Issue | Title | Category | Date | Machine | Entry |\n| --- | --- | --- | --- | --- | --- | --- | --- |");
      for (const e of entries) {
        let status = e.status + (e.status === "pending" && e.issue_state === "closed" ? ", issue closed" : "");
        let issue = e.issue_number ? `#${e.issue_number}` : "";
        if (e.unlinked_issue) [status, issue] = ["draft, issue exists, link missing", `#${e.unlinked_issue.number}`];
        say(`| ${status} | ${cell(e.plugin)} | ${issue} | ${cell(e.title)} | ${cell(e.category)} | ${cell((e.created ?? "").slice(0, 10))} | ${cell(e.machine)} | \`${e.path}\` |`);
      }
      for (const i of mine) say(`| issue without an entry here | | #${i.number} | ${cell(i.title)} | | | | ${i.url} |`);
    }
    if (others.length) {
      say("\nNot yours: open issues that carry the marker and were filed by someone else. Anyone can file one in a public repository, "
        + "so `improve` takes one of these only when you name it.\n\n| Issue | Title | Filed by | Link |\n| --- | --- | --- | --- |");
      for (const i of others) say(`| #${i.number} | ${cell(i.title)} | ${cell(i.author || "unknown")} | ${i.url} |`);
      if (!ghLogin()) say("\ngh did not say which login it works as, so every issue without an entry here is listed as not yours.");
    }
    const count = (status: string) => info.entries.filter((e) => e.status === status).length;
    const legacy = info.legacy;
    say(`\n${count("pending")} pending, ${count("applied")} applied, ${count("dismissed")} dismissed, ${count("draft")} draft(s) never saved, `
      + `${mine.length} open issue(s) without an entry here, ${others.length} filed by someone else, ${legacy.length} legacy`
      + (legacy.length ? ` (${legacy.filter((e) => e.status === "pending").length} pending)` : "") + ".");
    for (const e of entries.filter((e) => e.unlinked_issue)) say(`The issue of a draft exists and its link is missing (${e.unlinked_issue.url}). To link them: \`save --resume ${e.path}\``);
    if (count("unreadable")) say(`${count("unreadable")} file(s) under feedback/ could not be read as entries.`);
    if (legacy.length) say("Legacy entries (older format, no issue, read-only): " + [...new Set(legacy.map((e) => `\`${dirname(String(e.path))}\``))].sort().join(", "));
    if (!info.github) say("No GitHub remote named origin: feedback cannot open issues for this checkout.");
    else if (a.local) say("GitHub was not asked (--local): issues without an entry here and closed issues are not shown.");
    else if (info.github_error) say(`GitHub could not be reached (${info.github_error}): issues without an entry here and closed issues are not shown.`);
    else if (info.incomplete) say(`GitHub answered with ${LIMIT} marked issues, the most one query reads: older ones may be missing from this list.`);
    say();
  }
  return 0;
}

// --- check: what setup needs to know -------------------------------------------------------

// Folders the user's Claude Code already knows as local marketplaces. Read-only.
function knownMarketplaces(): string[] {
  try {
    const data = JSON.parse(readText(join(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude"), "plugins", "known_marketplaces.json")));
    return Object.values(data ?? {}).map((value: any) => value?.source)
      .filter((s: any) => s?.source === "directory" && typeof s.path === "string").map((s: any) => expandUser(s.path));
  } catch {
    return [];
  }
}

// A step of --prepare: its line, or `NOT PREPARED` with why. False when it failed.
function prepared(lines: string[], label: string, step: () => string | null): boolean {
  try {
    const line = step();
    if (line) lines.push(line);
    return true;
  } catch (error) {
    if (!(error instanceof ConfigError || isOsError(error))) throw error;
    lines.push(`  ${label}: NOT PREPARED: ${message(error)}`);
    return false;
  }
}

// [lines about one checkout, whether what was asked of it worked].
function describe(folder: string, prepare: boolean): [string[], boolean] {
  const lines: string[] = [];
  const root = mainCheckout(folder);
  if (root !== folder && git(folder, "rev-parse", "--show-toplevel") === folder) lines.push(`  a linked worktree of ${root}: add the main checkout, never the worktree`);
  if (installedCopy(root)) lines.push("  an installed copy inside an agent's plugin store: never a source, do not add it");
  const listed = catalog(root);
  const names = [...listed.keys()].sort();
  lines.push(`  plugins: ${names.length ? names.join(", ") : "none listed (feedback for it goes to the repository itself)"}`);
  const slug = githubRepo(root), seen = slug ? visibility(slug) : "";
  lines.push(!slug ? "  GitHub: no remote named origin on GitHub, so feedback cannot open issues here"
    : `  GitHub: ${slug}, ${seen} (${seen === "private" ? "feedback posts without waiting" : reviewer(seen) === "agent"
      ? "feedback posts after the agent's own review of the text, as ATLAS_COMPOUND_PUBLIC_OK=agent in the selected Atlas config asks" : "feedback shows the text and waits for your OK before it posts"})`);
  if (git(root, "rev-parse", "--show-toplevel") === undefined) {
    lines.push("  NOT A CHECKOUT: git sees no repository here, so feedback can neither be saved nor checked for it");
    return [lines, false];
  }
  const privateFolder = privateBase(root);
  const inCheckout = dirname(privateFolder) === join(root, ".compound");
  const where = inCheckout ? "in the checkout, kept out of git by its own .gitignore" : "the state folder: "
    + ([...listed.values()].includes(realpathLoose(root)) ? "the checkout's root is a plugin folder" : "no ATLAS_COMPOUND_REPO line names the checkout");
  const fine = !prepare || prepared(lines, "private data", () => { // the private folder must be one git never offers
    if (inCheckout && prepareLocal(root) === "created") lines.push("  .compound/.local/.gitignore written (one line, `*`): nothing to commit");
    ensureIgnored(privateFolder);
    return null;
  });
  if (fine) lines.push(`  private data: ${privateFolder}/ (${where})`);
  let worked = fine;
  for (const name of names) {
    const source = listed.get(name) as string;
    if (prepare && fine && !installedCopy(root)) { // nothing is written for a checkout that already failed
      worked = prepared(lines, `${name}: .compound/`, () => `  ${name}: .compound/README.md ${prepareCompound(source) === "present" ? "there" : "written: commit it (setup never commits)"}`) && worked;
    } else lines.push(`  ${name}: ` + (isFile(join(source, ".compound", "README.md")) ? ".compound/README.md there" : "no .compound/ yet (with your OK, setup writes .compound/README.md for you to commit)"));
  }
  return [lines, worked];
}

function cmdCheck(a: Args): number {
  let chosen: string[] = a.prepare ? a.paths.map(resolved) : [];
  if (a.prepare && !chosen.length) throw new Stop("--prepare needs the paths the user confirmed: a configured checkout, the data folder, or both", 2);
  let fine = true;
  say("gh: " + ({
    ok: "installed and logged in to github.com", "not logged in": "installed, not logged in to github.com (run `gh auth login`)",
    "not installed": "not installed (feedback cannot open issues without it)", "not answering": "installed, and it did not answer in time",
  } as Record<string, string>)[ghState()]);
  say(`config: ${configPath()}` + (isFile(configPath()) ? "" : " (no file yet)"));
  const tag = machineIfMade(); // read only: the first save makes the tag
  say(`machine: ${tag ?? "not made yet"} (${readKey("ATLAS_MACHINE") ? "ATLAS_MACHINE" : tag ? "not set: the random tag kept in the state folder"
    : "not set: a random tag, made in the state folder by the first save or log line"})`);
  try {
    const [data, origin] = dataSource();
    let note = origin === "ATLAS_COMPOUND_DATA" ? "pinned by ATLAS_COMPOUND_DATA" : "not pinned: the state folder";
    if (chosen.includes(realpathLoose(data))) {
      chosen = chosen.filter((p) => p !== realpathLoose(data));
      dataDir();
      note += ", ready";
    }
    say(`data folder: ${data} (${note})`);
  } catch (error) {
    if (!(error instanceof ConfigError || isOsError(error))) throw error;
    say(`data folder: ${a.prepare ? "NOT PREPARED: " : ""}${message(error)}`);
    fine = !a.prepare;
  }
  const configured = repos();
  say("\nconfigured checkouts:" + (configured.length ? "" : " none"));
  for (const root of configured) {
    const mine = chosen.filter((p) => isDir(p) && mainCheckout(p) === root);
    chosen = chosen.filter((p) => !mine.includes(p));
    const [lines, worked] = describe(root, mine.length > 0);
    if (mine.length || !a.prepare) fine &&= worked; // --prepare answers for the paths it was given
    say(`- ${root}\n${lines.join("\n")}`);
  }
  for (const value of readKeys("ATLAS_COMPOUND_REPO").filter((v) => !isDir(expandUser(v)))) {
    say(`- ${value}\n  MISSING: this ATLAS_COMPOUND_REPO line names a folder that does not exist`);
    fine &&= Boolean(a.prepare);
  }
  const names = configured.flatMap((root) => [...catalog(root).keys()]);
  for (const name of [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].sort()) {
    const roots = pluginMatches(name).map(([, r]) => r);
    say(`warning: ${roots.length} configured checkouts list the plugin \`${name}\` (${roots.join("; ")}): feedback for it must say which one, with --plugin ${name} --repo <checkout>`);
  }
  if (a.prepare) {
    for (const path of chosen) say(`- ${path}\n  NOT PREPARED: neither a configured checkout nor the data folder`);
    return fine && !chosen.length ? 0 : 1;
  }
  if (!fine) say("\nA configured checkout cannot be used (marked above): fix or remove its ATLAS_COMPOUND_REPO line.");
  const candidates = new Map<string, string>();
  if (a.candidates) { // only when asked: `setup` wants them
    for (const folder of knownMarketplaces()) if (!candidates.has(folder)) candidates.set(folder, "a local marketplace your Claude Code knows");
    const top = git(process.cwd(), "rev-parse", "--show-toplevel");
    if (top && !candidates.has(top)) candidates.set(top, "the repository you are in");
  }
  for (const value of a.paths) candidates.set(resolved(value), "named");
  let shown = false;
  for (const [folder, why] of candidates) {
    if (!isDir(folder)) {
      if (why === "named") say(`\n- ${folder}\n  not a folder`);
      continue;
    }
    const real = realpathLoose(folder);
    if (configured.includes(mainCheckout(real)) && why !== "named") continue;
    if (!shown) say("\ncandidates (not configured):");
    shown = true;
    say(`- ${real} (${why})\n${describe(real, false)[0].join("\n")}`);
  }
  return fine ? 0 : 1;
}

// --- command line --------------------------------------------------------------------------

type Flag = { type: "string" | "boolean"; multiple?: boolean };
type Command = { options: Record<string, Flag>; required?: string[]; ints?: string[]; positionals: string[] };
const S: Flag = { type: "string" }, B: Flag = { type: "boolean" }, M: Flag = { type: "string", multiple: true };

const COMMANDS: Record<string, Command> = {
  save: { options: { plugin: S, repo: S, title: S, "body-file": S, "entry-file": S, category: S, "dry-run": B, "public-ok": S, resume: S }, positionals: [] },
  scrub: { options: { title: S, entry: M, plugin: S, repo: S, closes: M, "no-closing": B }, ints: ["closes"], positionals: ["file"] },
  push: { options: { worktree: S, branch: S, entry: M, repo: S, issue: M, "public-ok": S }, required: ["worktree", "branch"], ints: ["issue"], positionals: [] },
  pr: { options: { worktree: S, entry: M, repo: S, issue: M, title: S, "body-file": S, base: S, head: S, "public-ok": S, preview: B },
    required: ["worktree", "title", "body-file", "base", "head"], ints: ["issue"], positionals: [] },
  "edit-issue": { options: { entry: S, issue: S, title: S, "body-file": S, "public-ok": S }, required: ["entry", "issue"], ints: ["issue"], positionals: [] },
  list: { options: { json: B, local: B }, positionals: [] },
  mark: { options: { applied: B, dismissed: B, pr: S, reason: S }, positionals: ["entry"] },
  check: { options: { candidates: B, prepare: B }, positionals: ["paths..."] },
};

const usage = (command?: string) => (command
  ? `usage: feedback.ts ${command} ${Object.entries(COMMANDS[command].options).map(([n, o]) => (o.type === "boolean" ? `[--${n}]` : `--${n} ${n.toUpperCase()}`)).join(" ")} ${COMMANDS[command].positionals.join(" ")}`
  : `usage: feedback.ts {${Object.keys(COMMANDS).join(",")}} ...`).trimEnd();

// The command line read into Args (flag names in camelCase), or the exit code when it is wrong or asks for help.
export function parseArgs(argv: string[]): Args | number {
  const [command, ...rest] = argv;
  const spec = COMMANDS[command ?? ""];
  if (command === "-h" || command === "--help" || (spec && (rest.includes("-h") || rest.includes("--help")))) {
    say(usage(spec ? command : undefined));
    return 0;
  }
  const fail = (why: string) => {
    warn(`${usage(spec ? command : undefined)}\nfeedback.ts: error: ${why}`);
    return 2;
  };
  if (!spec) return fail(command ? `unknown command '${command}'` : "a command is required");
  let parsed: ReturnType<typeof parseLine>;
  try {
    parsed = parseLine({ args: rest, options: spec.options, allowPositionals: true, strict: true });
  } catch (error) {
    return fail(message(error));
  }
  const a: Args = { command };
  for (const [name, value] of Object.entries(parsed.values)) {
    if (spec.ints?.includes(name)) {
      const values = [value].flat() as string[];
      if (values.some((v) => !/^\d+$/.test(v))) return fail(`--${name} takes a number`);
      a[name] = Array.isArray(value) ? values.map(Number) : Number(value);
    } else a[name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())] = value;
  }
  const many = spec.positionals[0]?.endsWith("...");
  if (!many && parsed.positionals.length > spec.positionals.length) return fail(`unexpected arguments: ${parsed.positionals.slice(spec.positionals.length).join(" ")}`);
  const missing = [...(spec.required ?? []).filter((name) => parsed.values[name] === undefined).map((n) => `--${n}`),
    ...(many ? [] : spec.positionals.slice(parsed.positionals.length))];
  if (missing.length) return fail(`required: ${missing.join(", ")}`);
  if (many) a[spec.positionals[0].slice(0, -3)] = parsed.positionals;
  else spec.positionals.forEach((name, i) => (a[name] = parsed.positionals[i]));
  if (command === "save" && !CATEGORIES.includes(a.category ??= "other")) return fail(`--category is one of ${CATEGORIES.join(", ")}`);
  return a;
}

const SAID: Record<string, string> = { save: "NOT SAVED: ", push: "NOT PUSHED: ", pr: "NOT OPENED: ", "edit-issue": "NOT EDITED: " };
const RUN: Record<string, (a: Args) => number> = { save: cmdSave, scrub: cmdScrub, push: cmdPush, pr: cmdPr, "edit-issue": cmdEditIssue, list: cmdList, mark: cmdMark, check: cmdCheck };

export function main(argv: string[]): number {
  // `save`, `push`, `pr` and `edit-issue` answer on stdout and say when nothing went out.
  const said = SAID[argv[0] ?? ""] ?? "";
  const a = parseArgs(argv);
  if (typeof a === "number") {
    if (said && a !== 0) say(`${said}the command line is wrong (the reason is above). Nothing was written and nothing was sent.`);
    return a;
  }
  login = undefined;
  try {
    return RUN[a.command](a);
  } catch (error) {
    if (error instanceof Stop || error instanceof ConfigError) {
      (said ? say : warn)(said + error.message);
      return error instanceof Stop ? error.code : 2;
    }
    if (!said) throw error;
    say(`${said}the tool failed (${message(error)}). Look for a draft with \`list --local\` before running it again.`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
