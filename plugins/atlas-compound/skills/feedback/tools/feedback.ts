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
// save    Both halves or nothing counts as saved: the private entry in the target's feedback/<machine>/
//         folder (<checkout>/.compound/.local/<plugin>/, ignored by git; see privateBase) and the issue in
//         its GitHub repository. Anything else ends in a line that starts `NOT SAVED:` and a non-zero exit
//         code (1 failed or blocked, 2 could not run, 3 waiting for the user's OK because the repository
//         is not private). The OK is the code that exit 3 prints: it stands for one repository, one title
//         and one body.
// scrub   The pattern check on text that is about to leave the computer. Exit 0 clean, 1 blocked, 2 could
//         not run. A blocked finding is printed by its place and rule, never by the text it found.
// push    The gate for the commits of an improvement: every commit (its message, its author and committer,
//         the names of the files it touches and the lines it adds) passes the scrub, and a repository that
//         is not private waits for the user's OK (exit 3, with a code). Then it pushes that one commit to
//         that one branch of origin, which must push where it fetches from: no force, no tag, no
//         submodule. Anything else ends in `NOT PUSHED:`.
// pr      The gate for the pull request: the title and the body pass the scrub and close each issue once,
//         and a repository that is not private waits for the user's OK to that repository, base, head,
//         title and body (exit 3, with a code). Then it opens the pull request with exactly that text.
//         Anything else ends in `NOT OPENED:`. --preview runs every check, prints the text and its code,
//         and opens nothing, whatever the visibility.
// edit-issue  A recovery edit of an issue: the title and the body pass the scrub, are shown with a code,
//         and only after the user's OK to that code (asked whatever the visibility) does exactly that
//         text go to the issue. Anything else ends in `NOT EDITED:`.
// list    Entries by status for every configured checkout and the current repository, open issues that
//         carry the marker and have no entry here (with who filed them), and legacy entries. Read-only.
//         --local asks GitHub nothing.
// mark    Record what `improve` did with an entry.
// check   The state of gh, the configured checkouts and the data folder, and a report on each PATH.
//         --candidates adds the checkouts that could be configured. Read-only unless --prepare is given:
//         then the PATHs are what to prepare, and nothing else is touched.
//
// The GitHub CLI is `gh` unless ATLAS_COMPOUND_GH names another binary. No dependencies.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  catalog, ConfigError, configPath, dataDir, dataSource, ensureIgnored, expandUser, git, gitEnv, githubRepo, home, machine,
  machineIfMade, mainCheckout, pluginMatches, prepareCompound, prepareLocal, privateBase, privateBases, privateDir, privateDirs,
  readKey, readKeys, realpathLoose, repos, WHOLE_CHECKOUT,
} from "../../setup/tools/config.ts";
import { redact, SCAN } from "../../setup/tools/redact.ts";

export const MARKER = "atlas-compound-feedback";
export const BODY_BEGIN = "<!-- issue-body:begin -->";
export const BODY_END = "<!-- issue-body:end -->";
export const CATEGORIES = ["missing-context", "wrong-pattern", "missing-check", "unclear-instruction", "tool-misuse", "other"] as const;
const RENAMED: Record<string, string> = { "wrong-approach": "wrong-pattern", "skipped-step": "missing-check" }; // names an entry may hold from before
export const STATUSES = ["draft", "pending", "applied", "dismissed"] as const;
const FIELDS = ["id", "status", "created", "machine", "plugin", "repo", "category", "title", "issue_url", "issue_number",
  "pr", "applied", "dismissed", "reason"];
// What the tool writes itself, and the issue's title and category, kept as they were sent: every other
// value of an entry's frontmatter (a reason) is free text, kept redacted.
const FIXED = new Set(["id", "status", "created", "machine", "plugin", "repo", "category", "title", "issue_url", "issue_number", "pr",
  "applied", "dismissed"]);
const LEGACY = [".claude", "learnings", "feedback"];
const ISSUE_URL = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)\b/;
const PR_URL = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\/?$/;
export const LIMIT = 500; // how many marked issues one `list` reads
const ISSUE_FIELDS = "number,title,url,state,body,author";

export type Meta = Record<string, string>;

// The command cannot go on. The message is what the user reads; code is the exit code.
export class Stop extends Error {
  constructor(message: string, readonly code = 1) {
    super(message);
  }
}

// The user pressed Ctrl-C while a command ran: the running child is stopped, and nothing more is sent.
class Interrupted extends Error {}

const say = (text = "") => process.stdout.write(`${text}\n`);
const warn = (text: string) => process.stderr.write(`${text}\n`);

export function now(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z");
}

// --- text as Python read it ------------------------------------------------------------------

// Python's whitespace (str.isspace): what strip() and split() take away.
const PY_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const EDGES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "gu");
const BREAK = "\\r\\n|[\\n\\r\\v\\f\\x1c\\x1d\\x1e\\x85\\u2028\\u2029]";
const BREAKS = new RegExp(BREAK, "u");
const LAST_BREAK = new RegExp(`(?:${BREAK})$`, "u");

export const strip = (text: string) => text.replace(EDGES, "");
const rstrip = (text: string) => text.replace(new RegExp(`[${PY_SPACE}]+$`, "u"), "");
const words = (text: string) => strip(text).split(new RegExp(`[${PY_SPACE}]+`, "u")).filter(Boolean);

// str.splitlines(): every line break Python knows, and no empty line after the last one.
export function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split(BREAKS);
  if (LAST_BREAK.test(text)) lines.pop();
  return lines;
}

// Whether a text is one line, for every character Python or an editor takes for a line break.
export const oneLine = (text: string) => splitLines(text).length <= 1 && !/[\r\n]/.test(text);

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const loose = new TextDecoder("utf-8", { ignoreBOM: true });

// A file as Python's read_text() gives it: strict UTF-8, \r\n and \r read as \n.
function readText(path: string): string {
  return utf8.decode(readFileSync(path)).replace(/\r\n?/g, "\n");
}

// The system's words for a failed file operation ("No such file or directory").
function strerror(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : "";
  const said = /^[A-Z]+: ([^,]+)/.exec(text)?.[1];
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : undefined;
}

const isOsError = (error: unknown) => error instanceof Error && typeof (error as { code?: unknown }).code === "string";

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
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

// Path parts as Python lists them: the root first.
const parts = (path: string) => ["/", ...path.split("/").filter(Boolean)];
// Paths in Python's order: part by part.
function byParts(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x.length - y.length;
}

// --- children: git and gh ---------------------------------------------------------------------

type Done = { code: number | null; stdout: Buffer; stderr: Buffer; timedOut: boolean };
let interrupted = false;
const running = new Set<() => void>();

function checkpoint(): void {
  if (interrupted) throw new Interrupted();
}

function onInterrupt(): void {
  interrupted = true;
  for (const stop of running) stop();
}

// Run a program and wait for it, stopped after `timeout` ms; null when it cannot be started. A Ctrl-C
// stops it and the command with it, before anything else is sent.
async function child(command: string[], env: Record<string, string | undefined>, timeout: number): Promise<Done | null> {
  checkpoint();
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(command, { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch {
    return null;
  }
  let timedOut = false;
  const stop = () => proc.kill("SIGKILL");
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeout);
  running.add(stop);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout as ReadableStream).arrayBuffer(), new Response(proc.stderr as ReadableStream).arrayBuffer(), proc.exited]);
    return { code, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr), timedOut };
  } finally {
    clearTimeout(timer);
    running.delete(stop);
    checkpoint();
  }
}

// One git command about a folder, with the core's environment (no variable that points git at another
// repository); null when git cannot be started or does not answer in time.
async function gitRun(folder: string, args: string[], timeout = 20_000): Promise<Done | null> {
  const done = await child(["git", "--no-optional-locks", "-C", folder, ...args], gitEnv(), timeout);
  return done && !done.timedOut ? done : null;
}

// The raw output of one git command, or null when it fails: file content is not always text.
async function gitBytes(folder: string, ...args: string[]): Promise<Buffer | null> {
  const done = await gitRun(folder, args, 60_000);
  return done && done.code === 0 ? done.stdout : null;
}

// --- GitHub, through one function -----------------------------------------------------------

// gh could not be started (`missing`), did not answer in time (`timeout`), or a command failed.
export class GhError extends Error {
  constructor(message: string, readonly kind: "missing" | "timeout" | "failed" = "failed") {
    super(message);
  }
}

// Run the GitHub CLI and return its output. Every call names its repository, so the folder the tool
// runs in never decides where something goes.
async function gh(...args: string[]): Promise<string> {
  const binary = process.env.ATLAS_COMPOUND_GH || "gh";
  const env: Record<string, string | undefined> = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
  for (const name of ["GH_REPO", "CLICOLOR_FORCE", "GH_FORCE_TTY"]) delete env[name]; // these color JSON despite NO_COLOR
  const done = await child([binary, ...args], env, 90_000);
  if (!done) throw new GhError(`the GitHub CLI (${binary}) is not installed or cannot be started`, "missing");
  if (done.timedOut) throw new GhError(`the GitHub CLI (${binary}) did not answer within 90 seconds`, "timeout");
  const stdout = loose.decode(done.stdout);
  if (done.code !== 0) {
    const stderr = loose.decode(done.stderr);
    const lines = splitLines(strip(stderr || stdout));
    throw new GhError(lines.length ? [...lines[0]].slice(0, 300).join("") : `gh exited with ${done.code}`);
  }
  return stdout;
}

// `ok`, `not logged in`, `not installed` or `not answering`, for github.com.
async function ghState(): Promise<string> {
  try {
    await gh("auth", "status", "-h", "github.com");
    return "ok";
  } catch (error) {
    const kind = error instanceof GhError ? error.kind : "failed";
    return kind === "missing" ? "not installed" : kind === "timeout" ? "not answering" : "not logged in";
  }
}

let login: Promise<string | null> | undefined;

// The login gh works as, asked once per run. null when gh does not say.
function ghLogin(): Promise<string | null> {
  login ??= gh("api", "user", "-q", ".login").then((out) => strip(out) || null, () => null);
  return login;
}

// [visibility, default branch]. The visibility is `private`, `public`, `internal` or `unknown: <why>`,
// and only `private` goes out without a wait. The branch is null when GitHub did not name it.
async function repoInfo(slug: string): Promise<[string, string | null]> {
  let value: unknown, branch: unknown;
  try {
    const data = JSON.parse(await gh("repo", "view", slug, "--json", "visibility,defaultBranchRef"));
    if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("'list' object has no attribute 'get'");
    value = data.visibility;
    const ref = data.defaultBranchRef || {};
    if (typeof ref !== "object" || Array.isArray(ref)) throw new Error("no attribute 'get'");
    branch = ref.name;
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    return [`unknown: ${error instanceof Error ? error.message : error}`, null];
  }
  const seen = typeof value === "string" && ["private", "public", "internal"].includes(value.toLowerCase()) ? value.toLowerCase() : "unknown: no answer";
  return [seen, typeof branch === "string" && branch ? branch : null];
}

const visibility = async (slug: string) => (await repoInfo(slug))[0];

// The ids of every marker in an issue's body, read with string operations whatever its length.
export function issueIds(body: unknown): string[] {
  const text = typeof body === "string" ? body : "";
  const found: string[] = [];
  const marker = new RegExp(`^<!--\\s*${MARKER}:\\s*([0-9a-f]{8})\\s*-->`, "u");
  for (let at = text.indexOf("<!--"); at >= 0; at = text.indexOf("<!--", at + 4)) {
    const m = marker.exec(text.slice(at, at + SCAN));
    if (m) found.push(m[1]);
  }
  return found;
}

const issueId = (body: unknown) => issueIds(body)[0] ?? "";

type Issue = { number: number; title: string; url: string; state?: string; body?: string; id: string; author: string; mine: boolean };

// Issues of one repository as gh lists them, each with `id` (its marker), `author` (a login) and `mine`
// (filed by the login gh works as). An answer that is not a list is a failure.
async function readIssues(slug: string, ...args: string[]): Promise<Issue[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await gh("issue", "list", "-R", slug, "--state", "all", ...args, "--json", ISSUE_FIELDS));
  } catch (error) {
    if (error instanceof SyntaxError) throw new GhError("gh did not answer with a list of issues");
    throw error;
  }
  if (!Array.isArray(raw)) throw new GhError("gh did not answer with a list of issues");
  const me = ((await ghLogin()) || "").toLowerCase();
  const found: Issue[] = [];
  for (const issue of raw) {
    if (issue && typeof issue === "object" && !Array.isArray(issue)) {
      const author = (issue.author || {}).login || "";
      found.push({ ...issue, id: issueId(issue.body), author, mine: Boolean(me) && String(author).toLowerCase() === me });
    }
  }
  return found;
}

// [issues, complete]: every issue of a repository that carries the marker, open or closed, and whether
// that is all of them (false when the answer hit the limit of one query).
async function markedIssues(slug: string): Promise<[Issue[], boolean]> {
  const found = await readIssues(slug, "--search", `${MARKER} in:body`, "--limit", String(LIMIT));
  return [found.filter((i) => i.id), found.length < LIMIT];
}

// The issue the login gh works as filed with an entry's id, or null. The search index runs a few seconds
// behind a new issue, so the newest issues are read too. GhError when GitHub did not answer.
async function findIssue(slug: string, ident: string): Promise<Issue | null> {
  for (const args of [["--search", `${ident} in:body`, "--limit", "20"], ["--limit", "30"]]) {
    for (const issue of await readIssues(slug, ...args)) if (issue.mine && issueIds(issue.body).includes(ident)) return issue;
  }
  return null;
}

// --- the target: where an entry and its issue go -------------------------------------------

export type Target = { source: string; root: string; plugin: string | null; slug: string | undefined; label: string };

function target(source: string, root: string, plugin: string | null): Target {
  return { source, root, plugin, slug: githubRepo(root), label: plugin ? `plugin ${plugin}` : "repository" };
}

// True for a folder inside an agent's own plugin store, a dot-folder's `plugins/`: those copies are
// replaced on every update, so nothing is ever kept there.
export function installedCopy(path: string): boolean {
  const p = parts(path);
  return p.some((a, i) => i + 1 < p.length && a.startsWith(".") && a.length > 1 && p[i + 1] === "plugins");
}

function refuseInstalled(folder: string): void {
  if (installedCopy(folder)) {
    throw new Stop(`${folder} is an installed copy of a plugin, replaced on every update: point `
      + "ATLAS_COMPOUND_REPO at the checkout of its source instead", 2);
  }
}

const resolved = (path: string) => realpathLoose(expandUser(path));

export function resolveTarget(plugin?: string, repo?: string): Target {
  let root: string | undefined;
  if (repo) {
    const folder = resolved(repo);
    if (!isDir(folder)) throw new Stop(`${folder} is not a folder`, 2);
    if (git(folder, "rev-parse", "--show-toplevel") === undefined) {
      throw new Stop(`${folder} is not a git checkout: feedback needs a repository that can hold an issue`, 2);
    }
    root = mainCheckout(folder);
  }
  let source: string;
  if (plugin) {
    let matches = pluginMatches(plugin);
    if (!matches.length) {
      throw new Stop(`no configured checkout lists the plugin \`${plugin}\`. Add the checkout of its source to the `
        + "Atlas config as an ATLAS_COMPOUND_REPO line (/atlas-compound:setup does it). An installed "
        + "copy of a plugin is replaced on every update and is never used.", 2);
    }
    if (root !== undefined) {
      matches = matches.filter((m) => m[1] === root);
      if (!matches.length) throw new Stop(`${root} is not a configured checkout that lists the plugin \`${plugin}\``, 2);
    } else if (matches.length > 1) {
      const listed = matches.map(([, r]) => r).join("; ");
      throw new Stop(`${matches.length} configured checkouts list the plugin \`${plugin}\`: ${listed}. Say which one this `
        + `is for: --plugin ${plugin} --repo <one of them>`, 2);
    }
    [source, root] = matches[0];
  } else {
    source = root as string;
  }
  refuseInstalled(source);
  return target(source, root as string, plugin || null);
}

// (root, configured) for every configured checkout, then the repository the tool runs in.
function scope(): [string, boolean][] {
  const found: [string, boolean][] = repos().map((root) => [root, true]);
  const cwd = process.cwd();
  if (git(cwd, "rev-parse", "--show-toplevel")) {
    const here = mainCheckout(realpathLoose(cwd));
    if (!found.some(([root]) => root === here) && !installedCopy(here)) found.push([here, false]);
  }
  return found;
}

// The target an existing entry belongs to, from where it sits: <private folder>/<plugin>/feedback/
// <machine>/<file>, the private folder being <checkout>/.compound/.local/, or the state folder's for a
// checkout whose root is a plugin or that no config line names (privateBase). The checkout is the
// configured one, or the one the tool runs in, whose private folder holds it.
export function entryTarget(entry: string): Target {
  const p = parts(entry);
  if (p.length < 5 || p.at(-3) !== "feedback") {
    const legacy = p.slice(-4, -1).join("/") === LEGACY.join("/") ? " (a legacy entry is read-only: it has no issue)" : "";
    throw new Stop(`${entry} is not a feedback entry${legacy}: entries live in <checkout>/.compound/.local/<plugin>/feedback/<machine>/`, 2);
  }
  const owner = realpathLoose(dirname(dirname(dirname(dirname(entry)))));
  const name = p.at(-4) as string;
  const plugin = name === WHOLE_CHECKOUT ? null : name;
  const found: Target[] = [];
  for (const [root] of scope()) {
    const listed = catalog(root);
    const bases = new Set(privateBases(root).map(realpathLoose)); // saved before setup named it, too
    if ((plugin === null || listed.has(plugin)) && bases.has(owner)) found.push(target(plugin ? listed.get(plugin) as string : root, root, plugin));
  }
  if (!found.length) {
    throw new Stop(`${entry} is not a feedback entry of a checkout here: neither a configured checkout nor the one you are in `
      + `keeps its private data in ${owner}. Entries live in <checkout>/.compound/.local/<plugin>/feedback/<machine>/; `
      + "for another checkout, add it to the Atlas config as an ATLAS_COMPOUND_REPO line. An entry saved while its "
      + "checkout had no config line sits in the state folder: move its plugin folder into <checkout>/.compound/.local/", 2);
  }
  refuseInstalled(found[0].source);
  return found[0];
}

// Each machine writes only in its own folder, so trees of several machines never overwrite each other.
function ownEntry(entry: string, verb: string): void {
  const folder = basename(dirname(entry));
  if (folder !== machine()) {
    throw new Stop(`${entry} belongs to the machine \`${folder}\`: ${verb} it there. This machine writes only `
      + `under feedback/${machine()}/`, verb === "finish" ? 2 : 1);
  }
}

// --- entries -------------------------------------------------------------------------------

// A frontmatter value on one line: plain, or a JSON string with every character that could start a new
// line escaped (JSON already escapes \n and \r; Python's splitlines() also splits at these).
export function encode(value: unknown): string {
  const text = String(value);
  if (/^[A-Za-z0-9][A-Za-z0-9 _./:#@+-]*$/.test(text) && !text.endsWith(" ") && !text.includes(": ")) return text;
  return JSON.stringify(text).replaceAll("\x85", "\\u0085").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

// An entry's text. The private text and the free-text fields (a reason) are written with credentials as
// [redacted]; the issue's title and body as they were sent.
export function renderEntry(meta: Meta, privateText: string, issueBody: string): string {
  const keys = [...FIELDS.filter((k) => meta[k] !== undefined && meta[k] !== null && meta[k] !== ""),
    ...Object.keys(meta).filter((k) => !FIELDS.includes(k)).sort()];
  const head = keys.map((k) => `${k}: ${encode(FIXED.has(k) ? meta[k] : redact(String(meta[k]), false))}`).join("\n");
  return `---\n${head}\n---\n\n${redact(strip(privateText), false)}\n\n## Issue as filed\n\n${BODY_BEGIN}\n`
    + `${strip(issueBody)}\n${BODY_END}\n`;
}

// [meta, private text, issue body] of an entry; Stop when the file is not one.
export function parseEntry(path: string): [Meta, string, string] {
  let text: string;
  try {
    text = readText(path);
  } catch (error) {
    if (isOsError(error)) throw new Stop(`${path} cannot be read: ${strerror(error) ?? error}`, 2);
    throw new Stop(`${path} is not UTF-8 text: not a feedback entry`, 2);
  }
  return parseEntryText(text, path);
}

// parseEntry() on an entry's text, with string operations whatever its length.
export function parseEntryText(text: string, path = "the entry"): [Meta, string, string] {
  const close = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  if (close < 0) throw new Stop(`${path} has no frontmatter: not a feedback entry`, 2);
  const meta: Meta = {};
  for (const line of text.slice(4, close).split("\n")) { // only a newline ends a field: never a U+2028 inside a value
    const sep = line.indexOf(":");
    if (sep < 0 || !strip(line.slice(0, sep))) continue;
    let value = strip(line.slice(sep + 1));
    if (value.startsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.replace(/^"+|"+$/g, "");
      }
    }
    meta[strip(line.slice(0, sep))] = String(value);
  }
  let rest = text.slice(close + 4);
  if (rest.startsWith("\n")) rest = rest.slice(1);
  const begin = rest.lastIndexOf(BODY_BEGIN), end = rest.lastIndexOf(BODY_END);
  if (begin >= 0 && begin < end) {
    let before = rstrip(rest.slice(0, begin));
    if (before.endsWith("\n## Issue as filed")) before = before.slice(0, -"\n## Issue as filed".length);
    return [meta, strip(before), strip(rest.slice(begin + BODY_BEGIN.length, end))];
  }
  return [meta, strip(rest), ""];
}

// Create an entry, readable by its owner alone, never over one that is there (EEXIST).
export function writeNew(path: string, text: string): void {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

export function rewrite(path: string, text: string): void {
  writeFileSync(path, text, "utf8");
}

function slugify(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug.slice(0, 40).replace(/^-+|-+$/g, "") || "feedback";
}

// <date>-<words of the title>-<id>.md: the id keeps two titles with the same words apart, and the
// entries of two machines that share a tag.
const entryName = (meta: Meta, title: string) => `${meta.created.slice(0, 10)}-${slugify(title)}-${meta.id}.md`;

// An entry of this machine written on `day` with this very title, or null. Read-only.
function sameTitle(folder: string, title: string, day: string): string | null {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return null;
  }
  for (const name of names.filter((n) => n.startsWith(`${day}-`) && n.endsWith(".md")).sort()) {
    const path = join(folder, name);
    try {
      if (parseEntry(path)[0].title === title) return path;
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
    }
  }
  return null;
}

// --- scrub: what may never leave -------------------------------------------------------------
//
// The patterns read as Python's `re` read them: \w, \d, \s and \b of any script. JavaScript's are ASCII,
// so each place says which it means. Where a class takes characters into a match, it takes the wider
// set (W, WS, \p{Nd}); where it only guards the start of a match or exempts a value (a lookbehind, \b,
// NOT_LITERAL), the ASCII class is kept, which lets the rule match in more places. Every difference
// blocks more, never less.

const W = "\\p{L}\\p{N}_"; // \w of any script
const WS = "\\s\\x1c-\\x1f\\x85"; // whitespace of either language, for a class that takes it
const NWS = "\\t\\n\\v\\f\\r \\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000"; // whitespace of both, for [^...]
const BT = "\\x60"; // a backtick
const NOPH = "(?![-$<{%]|\\.\\.\\.|…)"; // not a variable, a placeholder or an elision

// A pattern with the u flag (so \p{...} works), its leading (?i) or (?im) read as flags.
function rx(source: string, flags = ""): RegExp {
  const lead = /^\(\?([im]+)\)/.exec(source);
  if (lead) {
    source = source.slice(lead[0].length);
    flags += lead[1];
  }
  return new RegExp(source, [...new Set(`${flags}gu`)].join(""));
}

const END = `[^${NWS}${BT}'"<>)\\]]`; // a character a path goes on with
// Where an absolute path can begin: not inside a word or another path, or right after `file://` or a
// short flag (`-I/home/x`).
const ROOTED = "(?:(?<![\\w.~/$-])|(?<=file://)|(?<=(?<![\\w-])-[A-Za-z]{1,12}))";
const HOME_DIR = `/(?:System/Volumes/Data/|Volumes/[^/${NWS}${BT}'"<>]+/|mnt/[a-z]/|var/)?(?:users|home)/`;
const HOME = [ // a home folder path that holds a user's name
  rx(ROOTED + HOME_DIR + END + "+", "i"), // also on a mounted drive, a macOS volume, /var/home
  rx(`(?<![\\w/.~$-])~[a-z][${W}.-]*(?![${W}~-])(?:/${END}*)?`, "i"), // ~name, ~name/x
  rx(`\\b[a-z]:(?:\\\\{1,2}|/)users(?:\\\\{1,2}|/)[^${NWS}${BT}'"<>]+`, "i"), // C:\Users\name, C:\\Users\\name in JSON, C:/Users/name
];
// The same, read where JSON's escapes are undone: there the folder after users/ or home/ starts with a
// letter, a digit or _, so a pattern such as /^\/users\/[a-z]+$/ in a doc is no home path.
const HOME_UNESCAPED = [rx(ROOTED + HOME_DIR + `[${W}]` + END + "*", "i"), ...HOME.slice(1)];
// A path inside a web address is part of that address, not a folder on this computer; on this
// computer's own server (localhost) it is one.
const WEB_LINK = rx(`\\bhttps?://[^${NWS}<>)\\]'"${BT}]+`, "i");
const LOCAL_HOST = /^https?:\/\/(?:[^/@]*@)?(?:localhost|[^/:]*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])(?::\d*)?(?=[/?#]|$)/i;
const HOME_IN_LINK = rx(`${HOME_DIR}[^/?#${NWS}${BT}'"<>]+`, "i");
const TLD = "[\\p{L}\\p{Nl}\\p{No}]{2,}"; // letters of any script
const EMAIL = rx(`(?<![\\w.+-])(?:[${W}.%+-]+|"[^"\\n]{1,64}")@[${W}-]+(?:\\.[${W}-]+)*\\.${TLD}(?![${W}])`);
// Addresses that name nobody: the one an agent signs its commits with, git's own user at a code host,
// and the reserved example domains.
const PUBLIC_MAIL = new Set(["noreply@anthropic.com", ...["github.com", "gist.github.com", "raw.githubusercontent.com", "gitlab.com",
  "bitbucket.org", "codeberg.org"].map((host) => `git@${host}`)]);
const EXAMPLE_HOST = /(?:^|\.)example\.(?:com|org|net)$|\.(?:example|invalid|test)$/;
const OPAQUE = `(?:(?=[^${NWS}'"${BT}]*\\p{Nd})(?=[^${NWS}'"${BT}]*[A-Za-z])[^${NWS}'"${BT},}]{8,}|[^${NWS}'"${BT},}]{20,})`; // letters with digits, or long
const SECRET_NAME = `[${W}]*(?:password|passwd|secret|token|api[_-]?key|credential)[${W}]*`;
const VAL = `[^${NWS}'"${BT}]`; // a character of an unquoted value

// Rules that always block, as data: [rule, pattern, what it is]. A new shape is a new line.
const HARD_SOURCE: [string, string, string][] = [
  ["secret", "\\bgh[pousr]_[A-Za-z0-9]{20,}|\\bgithub_pat_[A-Za-z0-9_]{20,}|\\bglpat-[A-Za-z0-9_-]{20,}", "a token"],
  ["secret", "\\bsk-[A-Za-z0-9_-]{20,}|\\bxox[abeprs]-[A-Za-z0-9-]{10,}|\\bA[KS]IA[0-9A-Z]{16}\\b|\\bAIza[0-9A-Za-z_-]{30,}", "a token"],
  ["secret", "\\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|\\bhf_[A-Za-z0-9]{20,}|\\bnpm_[A-Za-z0-9]{20,}|\\bntn_[A-Za-z0-9]{20,}", "a token"],
  ["secret", "\\bya29\\.[A-Za-z0-9._-]{20,}|\\bSG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}", "a token"],
  ["secret", "\\bxapp-\\d-[A-Za-z0-9-]{10,}|\\bpypi-AgE[A-Za-z0-9_-]{16,}|\\bwhsec_[A-Za-z0-9+/=]{16,}|\\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{16,}"
    + "|\\bGOCSPX-[A-Za-z0-9_-]{16,}|(?<![\\w/])1//0[A-Za-z0-9_-]{20,}|\\bsecret_[A-Za-z0-9]{32,}", "a token"],
  ["secret", "\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}", "a signed token"],
  ["secret", "-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----", "a private key"],
  ["secret", "-----BEGIN PGP [A-Z ]+-----", "a PGP block (a key, a message or a signature names its owner)"],
  // A password given to a flag (`--password x`, `--db-token=x`, `--secret-string x`) or to curl's -u
  // (`-u user:pass`, `-su user:pass`, `--user user:pass`): the value is the credential, whatever it looks like.
  ["secret", `(?i)(?<![\\w-])--[${W}-]*(?:password|passwd|passphrase|secret|token|api-?key|credential)(?:[_-](?:string|value|text|data))?`
    + `(?:=|[ \\t]+)${NOPH}['"]?${VAL}+`, "a value given to a password or token flag"],
  ["secret", `(?<![\\w-])(?:-[A-Za-z]*u|--(?:proxy-)?user)[ \\t]*['"]?[^${NWS}:'"@/]+:(?!//)[^${NWS}'"]+`, "a user and password given to -u or --user"],
  ["secret", `(?i)\\bbearer[${WS}]+[A-Za-z0-9._~+/=-]{12,}|\\bauthorization[${WS}]*:[${WS}]*(?:basic|token|digest)[${WS}]+[^${NWS}]{8,}`, "a credential"],
  // A password a command takes as a short flag: `mysql -p<pw>` (attached), `sshpass -p <pw>`, `docker login -p <pw>`, `az login -p <pw>`.
  ["secret", `(?<![\\w-])(?:mysql|mysqldump|mysqladmin|mariadb)\\b[^\\n|;&]*?[ \\t]-p(?![ \\t])['"]?${NOPH}${VAL}+`, "a password given to mysql's -p"],
  ["secret", `(?<![\\w-])(?:sshpass\\b|(?:docker|podman|az)[ \\t]+login\\b)[^\\n|;&]*?[ \\t]-p[ \\t]*['"]?${NOPH}${VAL}+`, "a password given to -p"],
  ["secret", "(?<![\\w-])(?:mongo(?:sh|dump|restore|export|import)?\\b[^\\n|;&]*?[ \\t]-p|redis-cli\\b[^\\n|;&]*?[ \\t]-a"
    + `|(?:sqlcmd|zip)\\b[^\\n|;&]*?[ \\t]-P|ldap[${W}]{3,8}\\b[^\\n|;&]*?[ \\t]-w)[ \\t]*['"]?${NOPH}${VAL}+`, "a password given to a short flag"],
  ["secret", `(?i)\\b(?:(?:create|alter)[ \\t]+(?:user|role)\\b[^;]{0,200}?\\bpassword[ \\t]+|(?:role|user)\\b[^'"\\n;]{0,80}\\bpassword[ \\t]+`
    + `|identified[ \\t]+by[ \\t]+|password[ \\t]*\\([ \\t]*)['"]${NOPH}[^'"\\n]{4,}['"]`, "a password in SQL"],
  // A secret on standard input, also after a printf format (`printf '%s' pw | docker login --password-stdin`).
  ["secret", `(?i)(?:--password-stdin|--with-token|\\bgh[ \\t]+secret[ \\t]+set\\b[^<\\n]*|\\bchpasswd\\b[^<\\n]*)[ \\t]*<<<[ \\t]*['"]?${NOPH}${VAL}+`
    + `|\\b(?:echo|printf)(?:[ \\t]+-[A-Za-z]+)*(?:[ \\t]+(?:'[^'\\n]*%[^'\\n]*'|"[^"\\n]*%[^"\\n]*"))?[ \\t]+['"]?${NOPH}[^${NWS}'"${BT}|]+['"]?[ \\t]*\\|[^|\\n]*`
    + "(?:--password-stdin|--with-token|\\bsudo\\b[^|\\n]*[ \\t]-S\\b|\\bchpasswd\\b)", "a secret given on standard input"],
  ["secret", `(?i)\\b(?:setx|set[ \\t]+-[A-Za-z]{1,3}|config(?:ure)?[ \\t]+set)[ \\t]+[${W}./:@-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|credential)`
    + `[${W}.-]*[ \\t]+['"]?${NOPH}${VAL}{4,}`, "a value set under a secret-looking name"],
  ["secret", `(?i)\\b(?:set-)?cookie[ \\t]*:[ \\t]*[^${NWS}=;:]+=${NOPH}[^${NWS};'"${BT}]+`, "a cookie value"],
  ["secret", `(?i)\\bcurl\\b[^\\n|;&]*?[ \\t](?:-[A-Za-z]*b|--cookie)(?:[ \\t]+|=)['"]?[^${NWS}=;'"${BT}]+=${NOPH}[^${NWS};'"${BT}]+`, "a cookie value"],
  // A header whose name says it holds a credential (`-H "X-Api-Key: …"`), after an optional scheme word.
  ["secret", `(?i)(?:(?<![\\w-])(?:-H|--header)(?:[ \\t]*|=)['"]?[${W}-]*(?:key|token|secret|auth|password|passwd|session|cookie|credential)[${W}-]*`
    + `|(?<![\\w-])x-[${W}-]*(?:key|token|secret|auth|password|passwd|session|credential)[${W}-]*)[ \\t]*:[ \\t]*`
    + `(?:(?:bearer|basic|token|digest)[ \\t]+)?(?!(?:bearer|basic|token|digest)[ \\t])${NOPH}${VAL}+`, "a credential in a header"],
  ["secret", `(?i)["']auth["'][${WS}]*:[${WS}]*["'][A-Za-z0-9+/=_-]{8,}["']`, "a credential in a registry config"],
  ["secret", `(?im)^[ \\t>*-]*passphrase[ \\t]*[:=][ \\t]*${NOPH}[^${NWS}].*$`, "a passphrase"],
  ["secret", `\\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)[A-Z0-9_]*[${WS}]*[=:][${WS}]*['"]?${VAL}{8,}`,
    "a value after a secret-looking name"],
  ["secret", `(?i)\\b[${W}]*(?:key|token|secret|password|passwd)[${W}]*=['"]?${VAL}{8,}`, "a value after a secret-looking name"],
  ["secret", `(?i)["']${SECRET_NAME}["'][${WS}]*[:=][${WS}]*["']?${OPAQUE}`, "a value after a secret-looking name"],
  ["secret", `(?i)\\b${SECRET_NAME}[${WS}]*:[${WS}]*["']?${OPAQUE}`, "a value after a secret-looking name"],
  ["secret", "\\b[A-Z][A-Z0-9_]{2,}=['\"]?[A-Za-z0-9+=_-]{20,}", "a long value after KEY="],
  ["secret", "\\bhv[sbr]\\.[A-Za-z0-9_-]{24,}|\\bcio[A-Za-z0-9]{32}\\b", "a token"],
  ["secret", "(?i)\\bhooks\\.slack(?:-gov)?\\.com/services/[A-Za-z0-9/_-]{16,}|\\bdiscord(?:app)?\\.com/api/webhooks/\\p{Nd}+/[\\w-]{16,}",
    "a webhook address"],
  ["secret", "(?:/bot|(?<![\\w:/-]))\\p{Nd}{6,12}:[A-Za-z0-9_-]{30,}", "a bot token"],
  ["secret", "(?i)[?&](?:sig|signature|x-amz-signature|x-goog-signature|access_token|token|key|api_?key|secret|password|auth)="
    + `${NOPH}[^${NWS}&#'"${BT}<>]{8,}`, "a credential in a link"],
  // A password in a link (`https://user:password@host`). The scheme is at most 64 characters, so a long
  // run of word characters costs one pass, not one per start.
  ["secret", `\\b[A-Za-z][A-Za-z0-9+.-]{0,63}://[^${NWS}/?#@:'"${BT}<>]*:[^${NWS}/?#@'"${BT}<>]+@`, "a password in a link"],
];
const HARD = HARD_SOURCE.map(([rule, pattern, why]) => [rule, rx(pattern), why] as const);

// A password stated in a sentence ("the password for the box is …", "password: …"), told apart from
// prose such as "the password is required".
const PROSE = rx(`(?i)\\b(?:password|passphrase|passwd|pwd)(?:(?:[${WS}]+(?:for|of|to|on)\\b[^\\n.:;=]{0,60}?)?[${WS}]+(?:is|was)[${WS}]+(?:set[${WS}]+to[${WS}]+|now[${WS}]+)?|[ \\t]*:[ \\t]*)`
  + `['"]?(${NOPH}${VAL}{4,})`);
const looksSecret = (value: string) => {
  const v = value.replace(/[.,;:!?)\]]+$/, "");
  return v.length >= 4 && (/\p{Nd}/u.test(v) || /[^\p{L}\p{N}-]/u.test(v) || /.\p{Lu}/u.test(v));
};

// A field named like a credential holds a credential, whatever it looks like: a quoted key, an
// assignment, a key that starts a line (YAML, an env file), or a key followed by a quoted value.
const QUOTED = `("[^"\\n]*"|'[^'\\n]*')`;
const VALUE = `("[^"\\n]*"|'[^'\\n]*'|[^${NWS},;}\\]'"${BT}]+)`;
// The field's name ends with the credential word (`access_token`, `secret_key`), never with a plural or
// a longer word (`output_tokens`, `secretary`). `pass` stands alone or after a separator (`DB_PASS`,
// `db-pass`, never `overpass`), `pwd` only after one (`MYSQL_PWD`).
const FIELD_NAME = `((?:[${W}]*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)`
  + `|(?:[${W}]*[_-])?pass|[${W}]*[_-]pwd)(?:[_-]?(?:key|value|id))?)(?![A-Za-z0-9])`;
const FIELD = [
  rx(`\\b${FIELD_NAME}["']?[${WS}]*[:=][${WS}]*${QUOTED}`, "i"), // "password": "…", password = "…", token: '…'
  rx(`\\b${FIELD_NAME}[ \\t]*=[ \\t]*${VALUE}`, "i"), // password=…, aws_secret_access_key = … (shell, env, INI, TOML)
  rx(`^[ \\t>*-]*${FIELD_NAME}[${WS}]*:[ \\t]*${VALUE}[ \\t]*$`, "i"), // password: … alone on its line, as YAML writes it
  rx(`["']${FIELD_NAME}["'][${WS}]*:[${WS}]*(-?\\p{Nd}+(?:\\.\\p{Nd}+)?)`, "i"), // "password": 123456, a number in JSON
];
// Unquoted, a number, a reference, a placeholder: not a credential (`max_tokens: 1024`, `${TOKEN}`, `<your
// key>`, `…`), but a number in JSON or YAML under a password's name is one. A quoted value is a string someone typed.
const NOT_LITERAL = /^(?:-?\d+(?:\.\d+)?|true|false|null|none|nil|[$<{%].*|\.\.\.|…|\*+|[A-Za-z_][\w.]*\(.*)$/i; // also a call
const NUMBER = /^-?\d+(?:\.\d+)?$/;

// Credentials whose name and value sit on lines of their own: read over the whole text.
const STATEMENTS: [string, RegExp, string][] = [
  ["secret", rx(`(?i)\\b(?:create|alter)[${WS}]+(?:user|role)\\b[^;]{0,300}?\\bpassword[${WS}]+['"]${NOPH}[^'"\\n]{4,}['"]`), "a password in SQL"],
  ["secret", rx(`(?i)\\bname['"]?[ \\t]*:[ \\t]*['"]?[${W}.-]*(?:password|passwd|passphrase|secret|token|api[_-]?key|credential|pass|pwd)[${W}.-]*['"]?`
    + `[ \\t]*,?[ \\t]*(?:\\r?\\n[ \\t>*-]*)?['"]?value['"]?[ \\t]*:[ \\t]*['"]?${NOPH}[^${NWS}'"${BT},}]+`), "a value under a credential-like name"],
  ["secret", rx(`(?i)["']name["'][${WS}]*:[${WS}]*["'][${W}.-]*(?:authorization|cookie|password|passwd|secret|token|api[_-]?key|credential|session|auth)`
    + `[${W}.-]*["'][${WS}]*,[${WS}]*["']value["'][${WS}]*:[${WS}]*["']${NOPH}[^"'\\n]{3,}["']`), "a credential in a name and value pair"],
  ["secret", rx(`(?i)["']cookies["'][${WS}]*:[${WS}]*\\[[${WS}]*\\{[^\\]]{0,300}?["']value["'][${WS}]*:[${WS}]*["']${NOPH}[^"'\\n]{3,}["']`), "a cookie value"],
];

const CLOSING = rx(`(?i)\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?[ \\t]+((?:[${W}.-]+/[${W}.-]+)?#\\p{Nd}+`
  + `|https://github\\.com/[${W}.-]+/[${W}.-]+/(?:issues|pull)/\\p{Nd}+)`);

// One finding of the scrub: where it is (`line` is a line number, or a label such as `title` or
// `abc1234 message, line 3`), the rule, and why. `text` is what the rule found. A finding is printed by
// its place and rule alone, never with its text or anything around it: that text is what must not
// leave, and whatever reads this output (an agent, a log) would carry it on.
export type Hit = { line: number | string; rule: string; why: string; text: string; where: string };

function hit(line: number | string, rule: string, text: string, why: string): Hit {
  return { line, rule, why, text, where: typeof line === "string" ? line : `line ${line}` };
}

export const showHit = (h: Hit) => `  ${h.where.padEnd(9)} ${h.rule.padEnd(10)} (${h.why})`;

// Where a finding is: the line number of an unlabeled text, the label of a one-line text, else the
// label and the line.
function place(label: string | null, number: number, lines: number): number | string {
  if (label === null) return number;
  return lines > 1 ? `${label}, line ${number}` : label;
}

// [start, end] of the windows a long text is read in: SCAN characters each, overlapping by half, cut
// after a space where one is near, never between the halves of a character. A match shorter than the
// overlap lies whole in one window.
function windows(text: string): [number, number][] {
  if (text.length <= SCAN) return [[0, text.length]];
  const found: [number, number][] = [];
  const half = SCAN / 2;
  for (let start = 0; ;) {
    let end = Math.min(start + SCAN, text.length);
    if (end < text.length) {
      const space = text.slice(start + half, end).search(/\s[^\s]*$/);
      if (space >= 0) end = start + half + space + 1;
      if (/[\ud800-\udbff]/.test(text[end - 1])) end -= 1;
    }
    found.push([start, end]);
    if (end >= text.length) return found;
    let next = Math.max(end - half, start + 1);
    const space = text.slice(next, next + half / 2).search(/\s/);
    if (space >= 0) next += space + 1;
    if (/[\udc00-\udfff]/.test(text[next])) next += 1;
    start = next;
  }
}

const EDGE = 64; // a match this close to a cut is left to the window that holds it with what surrounds it

// Every match of a pattern in a text of any length, by its place in the text. In a window after the
// first, a match that starts at the cut is the previous window's; one that ends at the next cut and lies
// in the next window's first part is the next window's. Everything else is kept, so a long match that
// no window holds whole is still seen.
export function find(pattern: RegExp, text: string): { index: number; match: RegExpMatchArray }[] {
  const spans = windows(text);
  const found = new Map<string, { index: number; match: RegExpMatchArray }>();
  spans.forEach(([start, end], i) => {
    const nextStart = i + 1 < spans.length ? spans[i + 1][0] : Infinity;
    for (const match of text.slice(start, end).matchAll(pattern)) {
      const index = start + (match.index ?? 0), stop = index + match[0].length;
      if (i > 0 && index < start + EDGE) continue;
      if (stop > end - EDGE && end < text.length && index >= nextStart + EDGE) continue;
      const key = `${index}\0${match[0]}`;
      if (!found.has(key)) found.set(key, { index, match });
    }
  });
  return [...found.values()].sort((a, b) => a.index - b.index);
}

const CONTROL = /[\x00-\x1f\x7f\x85\u2028\u2029]/g;

// The other spellings of a text that are read too: without a leading byte order mark, with its
// %-escapes decoded (`+` as a space), and with JSON's string escapes undone (`\/`, `\u002f`). A control
// character an escape stands for is read as a space.
function spellings(text: string): string[] {
  const found = [text];
  if (text.startsWith("\ufeff")) found.push(text.slice(1));
  if (/%[0-9A-Fa-f]{2}/.test(text)) {
    found.push(text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => loose.decode(Buffer.from(run.replaceAll("%", ""), "hex"))
      .replace(CONTROL, " ")).replaceAll("+", " "));
  }
  const plain = unescaped(text);
  if (plain !== text) found.push(plain);
  return found;
}

// The text with JSON's string escapes undone, or the text itself when it holds none.
function unescaped(text: string): string {
  if (!text.includes("\\")) return text;
  return text.replace(/\\(?:u([0-9A-Fa-f]{4})|(["\\/bfnrt]))/g, (_, hex: string | undefined, c: string) =>
    (hex ? String.fromCharCode(parseInt(hex, 16)) : "\"\\/".includes(c) ? c : " ").replace(CONTROL, " "));
}

function lineHits(where: number | string, line: string, blocked: Hit[]): void {
  const plain = unescaped(line);
  for (const text of spellings(line)) {
    const links = find(WEB_LINK, text).map(({ index, match }) => ({ index, end: index + match[0].length, local: LOCAL_HOST.test(match[0]) }));
    for (const pattern of text !== line && text === plain ? HOME_UNESCAPED : HOME) {
      for (const { index, match } of find(pattern, text)) {
        if (!links.some((l) => !l.local && l.index <= index && index < l.end)) blocked.push(hit(where, "home-path", match[0], "a home folder path that names a user"));
      }
    }
    for (const link of links.filter((l) => l.local)) {
      const path = text.slice(link.index, link.end).replace(LOCAL_HOST, "");
      for (const { match } of find(HOME_IN_LINK, path)) blocked.push(hit(where, "home-path", match[0], "a home folder path that names a user"));
    }
    for (const { match } of find(EMAIL, text)) {
      const address = match[0];
      const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
      if (!(PUBLIC_MAIL.has(address.toLowerCase()) || EXAMPLE_HOST.test(domain))) blocked.push(hit(where, "email", address, "an email address"));
    }
    for (const [rule, pattern, why] of HARD) for (const { match } of find(pattern, text)) blocked.push(hit(where, rule, match[0], why));
    for (const { match } of find(PROSE, text)) {
      if (looksSecret(match[1])) blocked.push(hit(where, "secret", match[0], "a password in a sentence"));
    }
    for (const [n, pattern] of FIELD.entries()) {
      for (const { match } of find(pattern, text)) {
        let value = match[2];
        const quoted = `"'`.includes(value[0]) && value.length > 1;
        value = strip(quoted ? value.slice(1, -1) : value);
        const numeric = NUMBER.test(value) && (n === 3 ? /pass|pwd/i : /passw|passphrase/i).test(match[1]) && (n === 3 || /\d{4}/.test(value));
        if (value && (quoted || numeric || !NOT_LITERAL.test(value))) {
          blocked.push(hit(where, "secret", strip(match[0]), "a value in a field named like a credential"));
        }
      }
    }
  }
}

// [lower, cased, lines]: a text as the word list is compared with it. Compatibility forms are spelled
// out, accents are dropped, a line break (with the quote mark of the next line) is one space. `lower`
// and `cased` have the same length, and lines[i] is the line number of the code unit at i.
function fold(text: string): [string, string, number[]] {
  let lower = "", cased = "";
  const lines: number[] = [];
  let number = 1;
  for (let ch of text.replace(/[ \t]*\n[ \t>]*/g, "\n")) {
    if (ch === "\n") {
      number += 1;
      ch = " ";
    }
    for (const c of ch.normalize("NFKD")) {
      if (/\p{M}/u.test(c)) continue;
      const low = c.toLowerCase();
      lower += [...low].length === 1 && low.length === c.length ? low : c;
      cased += c;
      for (let i = 0; i < c.length; i++) lines.push(number);
    }
  }
  return [lower, cased, lines];
}

const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

// A name on folded text: whole words, the parts of a phrase joined by spaces, `-`, `_` or nothing at all
// (`Acme Rockets` is also `acme-rockets` and `AcmeRockets`).
function namePattern(phrase: string): RegExp | null {
  const pieces = fold(phrase)[0].split(new RegExp(`[${WS}_-]+`, "u")).filter(Boolean).map(escape);
  if (!pieces.length) return null;
  return new RegExp(`(?<![a-z0-9])${pieces.join(`[${WS}_-]*`)}(?![a-z0-9])`, "gu");
}

// The lines of the private word list. A list that is configured and cannot be read stops everything:
// nobody knows what it would have caught.
function scrubWords(): string[] {
  const configured = readKey("ATLAS_COMPOUND_SCRUB");
  if (!configured) return [];
  let text: string;
  try {
    text = readText(expandUser(configured));
  } catch (error) {
    throw new Stop(`ATLAS_COMPOUND_SCRUB names ${configured}, which cannot be read (${strerror(error) ?? "not UTF-8 text"}): `
      + "nothing is checked without it", 2);
  }
  return splitLines(text).map(strip).filter((line) => line && !line.startsWith("#"));
}

// The private word list, on the whole text folded: a phrase split over two lines, written without its
// accents, inside Markdown emphasis or %-escaped is still found.
function wordHits(label: string | null, text: string, names: RegExp[], blocked: Hit[]): void {
  if (!names.length) return;
  const count = splitLines(text).length;
  const forms = new Set<string>();
  for (const form of spellings(text)) {
    forms.add(form);
    forms.add(form.replace(/[*_~\x60]/g, "")); // **Acme** Rockets
  }
  for (const form of forms) {
    const [lower, cased, lines] = fold(form);
    for (const pattern of names) {
      for (const { index, match } of find(pattern, lower)) {
        blocked.push(hit(place(label, lines[index] ?? 1, count), "word", cased.slice(index, index + match[0].length), "on the private word list"));
      }
    }
  }
}

// The line number of a place in a text, as splitLines() counts lines.
function lineAt(text: string, index: number): number {
  return splitLines(text.slice(0, index) + "x").length;
}

function statementHits(label: string | null, text: string, blocked: Hit[]): void {
  const count = splitLines(text).length;
  for (const form of spellings(text)) {
    for (const [rule, pattern, why] of STATEMENTS) {
      for (const { index, match } of find(pattern, form)) blocked.push(hit(place(label, lineAt(form, index), count), rule, match[0], why));
    }
  }
}

function unique(hits: Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${typeof h.line}:${h.line}\0${h.rule}\0${h.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Check text that is about to leave the computer. `parts` is [label, text]: a text with label null is
// reported by line number. `closes` is the list of issues the body may close (an empty list: none at
// all); null or undefined leaves closing keywords alone. Returns { blocked, review }: every rule blocks,
// so `review` is empty. Throws Stop when a configured word list cannot be read.
export function scrub(parts: [label: string | null, text: string][], closes?: number[] | null): { blocked: Hit[]; review: Hit[] } {
  const blocked: Hit[] = [];
  const names = scrubWords().map(namePattern).filter((p): p is RegExp => p !== null);
  for (const [label, text] of parts) {
    const lines = splitLines(text);
    lines.forEach((line, i) => lineHits(place(label, i + 1, lines.length), line, blocked));
    statementHits(label, text, blocked);
    wordHits(label, text, names, blocked);
  }
  if (closes !== null && closes !== undefined) { // the body closes each of its issues with one line, and nothing else
    const body = parts.filter(([label]) => label !== "title").map(([, text]) => text).join("\n");
    const found = find(CLOSING, body).map(({ match }) => match[1]);
    const lines = new Set(splitLines(body).map(strip));
    const wanted = new Set(closes.map((n) => `#${n}`));
    for (const ref of found) {
      if (!wanted.has(ref)) {
        const what = /^#\p{Nd}+$/u.test(ref) ? ref : "an issue or a pull request of another repository";
        blocked.push(hit("closing", "closing", ref, `a closing keyword on ${what}, which this text may not close: write \`(see #n)\``));
      }
    }
    for (const ref of [...wanted].sort()) {
      if (!lines.has(`Closes ${ref}`) || found.filter((f) => f === ref).length !== 1) {
        blocked.push(hit("closing", "closing", ref, `needs exactly one line \`Closes ${ref}\``));
      }
    }
  }
  return { blocked: unique(blocked), review: [] };
}

// The blocked findings, by place, rule and why, never by the text found: read that line of the text,
// find what the rule names, and rewrite it.
function printHits(blocked: Hit[]): void {
  if (!blocked.length) return;
  say(`blocked (${blocked.length}): at each place below, find what the rule names and rewrite it as the `
    + "generic pattern, then run again. The text found is not repeated here");
  for (const h of blocked) say(showHit(h));
}

// --- save ----------------------------------------------------------------------------------

function readFile(path: string, what: string): string {
  let text: string;
  try {
    text = readText(expandUser(path));
  } catch (error) {
    throw new Stop(`the ${what} ${path} cannot be read: ${strerror(error) ?? "not UTF-8 text"}`, 2);
  }
  if (!strip(text)) throw new Stop(`the ${what} ${path} is empty`, 2);
  return text;
}

// The code that stands for one OK of the user: a short hash of exactly what was shown.
export function approval(...shown: string[]): string {
  return createHash("sha256").update(shown.join("\0"), "utf8").digest("hex").slice(0, 8);
}

// The body of an issue exactly as it is sent: the text, then the entry's marker.
export const sentBody = (body: string, ident: string) => `${body}\n\n<!-- ${MARKER}: ${ident} -->\n`;

// A text without any form of the marker (a pasted one): `<!--`, spaces, the marker word, then up to the
// first `-->`. Read with string operations whatever its length.
export function withoutMarkers(text: string): string {
  const space = new RegExp(`[${PY_SPACE}]`, "u");
  let out = "", at = 0;
  for (let open = text.indexOf("<!--"); open >= 0; open = text.indexOf("<!--", open + 1)) {
    if (open < at) continue;
    let i = open + 4;
    while (i < text.length && space.test(text[i])) i++;
    const after = text[i + MARKER.length] ?? "";
    if (!text.startsWith(MARKER, i) || /[\p{L}\p{N}_]/u.test(after)) continue;
    const close = text.indexOf("-->", i + MARKER.length);
    if (close < 0) continue;
    out += text.slice(at, open);
    at = close + 3;
    open = at - 1;
  }
  return out + text.slice(at);
}

function issueText(title: unknown, body: unknown): [string, string] {
  const t = strip(typeof title === "string" ? title : ""), b = strip(withoutMarkers(typeof body === "string" ? body : ""));
  if (!t || !oneLine(t) || !b) throw new Stop("the issue needs a title on one line and a body", 2);
  return [t, b];
}

// Stop when something in an issue text must not leave.
function scrubbed(title: string, body: string, ident: string): void {
  const { blocked } = scrub([["title", title], [null, sentBody(body, ident)]]);
  if (blocked.length) {
    printHits(blocked);
    throw new Stop(`the issue text holds ${blocked.length} thing(s) that must not leave this computer (listed above). `
      + "Nothing was written and no issue was created. Rewrite them, then run save again.", 1);
  }
}

// Whether the private text holds an `## Observation` section with the user's words in it.
export function observed(privateText: string): boolean {
  const lines = privateText.split("\n");
  const at = lines.findIndex((line) => /^## Observation[ \t]*$/.test(line));
  if (at < 0 || at === lines.length - 1) return false;
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  const said = lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
  return new RegExp(`[^${PY_SPACE}>*_\\x60-]`, "u").test(said);
}

type Args = Record<string, any>;

async function cmdSave(a: Args): Promise<number> {
  if (a.resume) {
    if (a.plugin || a.repo || a.entryFile || a.dryRun) throw new Stop("--resume takes the entry and, at most, --title, --body-file and --public-ok", 2);
    return resume(a);
  }
  if (!(a.title && a.bodyFile && a.entryFile) || !(a.plugin || a.repo)) {
    throw new Stop("save needs --plugin NAME or --repo PATH (both, to pick one of several checkouts), --title, "
      + "--body-file and --entry-file", 2);
  }
  const t = resolveTarget(a.plugin, a.repo);
  const privateText = readFile(a.entryFile, "private entry");
  const [title, body] = issueText(a.title, readFile(a.bodyFile, "issue text"));
  if (privateText.trimStart().startsWith("---") || !observed(privateText)) {
    throw new Stop("the private entry is the body only, with an `## Observation` section that holds the user's "
      + "words: the tool writes the frontmatter", 2);
  }
  const meta: Meta = { id: randomBytes(4).toString("hex"), status: "draft", created: now(), machine: machine() };
  if (t.plugin) meta.plugin = t.plugin;
  if (t.slug) meta.repo = t.slug;
  Object.assign(meta, { category: a.category, title });
  scrubbed(title, body, meta.id);
  let folder = privateDir(t.root, t.plugin, ["feedback", meta.machine], false);
  const entry = join(folder, entryName(meta, title));

  if (a.dryRun) {
    say("dry run: nothing written, nothing created");
    say(`target: ${t.label} (${t.source})`);
    say(t.slug ? `repository: ${t.slug} (${await visibility(t.slug)})` : "repository: none");
    say(`entry: ${entry}`);
    say(`issue title: ${title}`);
    const twin = sameTitle(folder, title, meta.created.slice(0, 10));
    if (twin) throw new Stop(`dry run: an entry with this title was already written today: ${twin}`, 2);
    if (!t.slug) throw new Stop(`dry run: ${t.root} has no GitHub remote named origin, so no issue can be created there`, 1);
    return 0;
  }

  // 1. The private half first: after this the context is on disk whatever GitHub does.
  try {
    folder = privateDir(t.root, t.plugin, ["feedback", meta.machine]);
    const twin = sameTitle(folder, title, meta.created.slice(0, 10));
    if (twin) {
      throw new Stop(`an entry with this title was already written today: ${twin}. If it is a draft, finish it `
        + `with save --resume ${twin}; a different problem needs a different title. No issue was created.`, 2);
    }
    writeNew(entry, renderEntry(meta, privateText, body));
  } catch (error) {
    if (error instanceof Stop || !(isOsError(error) || error instanceof ConfigError)) throw error;
    const left = existsSync(entry) ? `Left behind: ${entry}.` : "Nothing is left behind.";
    throw new Stop(`the private entry could not be written (${(error as Error).message}). No issue was created. ${left}`, 1);
  }
  return create(a, meta, title, body, privateText, entry, t);
}

async function resume(a: Args): Promise<number> {
  const entry = resolved(a.resume);
  const t = entryTarget(entry);
  ownEntry(entry, "finish");
  const [meta, privateText, stored] = parseEntry(entry);
  if (meta.status === "pending") return saved(meta, entry, t, "already saved");
  if (meta.status !== "draft" || !/^[0-9a-f]{8}$/.test(meta.id ?? "")) {
    throw new Stop(`${entry} is ${meta.status || "not a draft"}: only a draft can be finished`, 2);
  }
  const kept = `Left behind: the draft ${entry}, unchanged.`;
  if (!t.slug) {
    throw new Stop(`${t.root} has no GitHub remote named origin, so no issue can be created. ${kept} Add the remote, `
      + `then: save --resume ${entry}`, 1);
  }
  if (!observed(privateText)) {
    throw new Stop(`${entry} holds no \`## Observation\` with the user's words, so it is not a whole entry. Nothing was `
      + `created on GitHub. ${kept} Write the observation into the entry, then run save --resume ${entry} again.`, 1);
  }
  const [title, body] = issueText(a.title || meta.title, a.bodyFile ? readFile(a.bodyFile, "issue text") : stored);
  scrubbed(title, body, meta.id);
  let issue: Issue | null;
  try {
    issue = await findIssue(t.slug, meta.id);
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`GitHub did not say whether an issue with this entry's id exists (${error.message}), so none was created: `
      + `a second one would be a duplicate. ${kept} Try again: save --resume ${entry}`, 1);
  }
  if (issue !== null) { // created before: linked with the text it was posted with, as GitHub has it now, redacted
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
async function create(a: Args, meta: Meta, title: string, body: string, privateText: string, entry: string, t: Target): Promise<number> {
  const kept = `Left behind: the draft ${entry} (status: draft), which holds the private context and the issue text.`;
  const again = `save --resume ${entry}`;
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin, so no issue can be created. ${kept} Add the remote, then: ${again}`, 1);
  const seen = await visibility(t.slug);
  if (seen.startsWith("unknown")) {
    const state = await ghState();
    if (state !== "ok") throw new Stop(`the GitHub CLI is ${state}, so no issue can be created. ${kept} Once gh works: ${again}`, 1);
  }
  const sent = sentBody(body, meta.id); // built once: what is shown, what the code stands for, and what is sent
  const code = approval(t.slug.toLowerCase(), title, sent);
  if (seen !== "private" && a.publicOk !== code) {
    const what = seen.startsWith("unknown") ? `its visibility could not be read (${seen.slice(9)})` : `it is ${seen}`;
    const stale = a.publicOk ? " The code given is not the code of this repository and this text." : "";
    say(`repository: ${t.slug}\ntitle: ${title}\nbody:\n${splitLines(sent).map((line) => `  ${line}`).join("\n")}`);
    throw new Stop(`waiting for the user's OK. The issue would go to ${t.slug} and ${what}, so people other `
      + `than the user may read it.${stale} Show the user the repository, the title and the body above, `
      + `exactly as they are printed. ${kept} After the user's OK to exactly that: ${again} --public-ok ${code}`, 3);
  }
  let out: string;
  try {
    out = await withFile("issue.md", sent, (file) => gh("issue", "create", "-R", t.slug as string, "--title", title, "--body-file", file));
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`the issue could not be created in ${t.slug} (${error.message}). ${kept} To link or create it: ${again} `
      + `(it looks for the id ${meta.id} first)`, 1);
  }
  const m = ISSUE_URL.exec(out);
  if (!m || m[1].toLowerCase() !== t.slug.toLowerCase()) {
    throw new Stop(`gh did not answer with the address of a new issue of ${t.slug}, so it may or may not exist. `
      + `${kept} To link or create it: ${again} (it looks for the id ${meta.id} first)`, 1);
  }
  return link(meta, title, body, privateText, entry, t, Number(m[2]), m[0]);
}

// A text in a file of a temporary folder of the tool's own, for as long as `use` runs: what gh sends is
// the text that was checked, never the caller's file read again.
async function withFile<T>(name: string, text: string, use: (file: string) => Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const file = join(folder, name);
    writeFileSync(file, text, "utf8");
    return await use(file);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Write the issue's link into the entry: from here it is `pending`.
function link(meta: Meta, title: string, body: string, privateText: string, entry: string, t: Target, number: number, url: string): number {
  Object.assign(meta, { status: "pending", title, repo: t.slug, issue_url: url, issue_number: String(number) });
  try {
    rewrite(entry, renderEntry(meta, privateText, body));
  } catch (error) {
    if (!isOsError(error)) throw error;
    throw new Stop(`the issue ${url} exists but its link could not be written to the entry (${(error as Error).message}). Left `
      + `behind: the issue, and the draft ${entry} without the link. To link them: save --resume ${entry}`, 1);
  }
  return saved(meta, entry, t, "saved");
}

function saved(meta: Meta, entry: string, t: Target, word: string): number {
  say(`${word}: ${meta.title}`);
  say(`issue: ${meta.issue_url} (#${meta.issue_number} in ${t.slug})`);
  say(`entry: ${entry}`);
  say(`id: ${meta.id}`);
  return 0;
}

// The number of the issue an entry links.
function entryIssue(meta: Meta, entry: string): number {
  const number = meta.issue_number ?? "";
  if (!/^\d+$/.test(number)) throw new Stop(`${entry} links no issue: nothing was sent. Run save --resume ${entry} first.`, 1);
  return Number(number);
}

// [target, [entry, meta, private]] for the entries named on a command line: every one is an entry of the
// same repository, and that repository is the one each was written for.
function loadEntries(values: string[]): [Target, [string, Meta, string][]] {
  let t: Target | null = null;
  const found: [string, Meta, string][] = [];
  for (const value of values) {
    const entry = resolved(value);
    const here = entryTarget(entry);
    const [meta, privateText] = parseEntry(entry);
    if (t !== null && here.root !== t.root) {
      throw new Stop(`${entry} belongs to ${here.slug ?? "None"} (${here.root}), and ${found[0][0]} to ${t.slug ?? "None"} (${t.root}): `
        + "one text goes to one repository", 2);
    }
    t ??= here;
    found.push([entry, meta, privateText]);
  }
  return [t as Target, found];
}

// --- scrub, mark ---------------------------------------------------------------------------

function cmdScrub(a: Args): number {
  let blocked: Hit[];
  try {
    if (a.closes?.length && a.noClosing) throw new Stop("--closes and --no-closing do not go together", 2);
    const textParts: [string | null, string][] = [[null, readFile(a.file, "text")]];
    if (a.title) textParts.unshift(["title", a.title]);
    let t = a.entry?.length ? loadEntries(a.entry)[0] : null;
    if (a.plugin || a.repo) {
      const named = resolveTarget(a.plugin, a.repo);
      if (t !== null && named.root !== t.root) throw new Stop(`the entries belong to ${t.root}, not to ${named.root}`, 2);
      t = named;
    }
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
  const entry = resolved(a.entry);
  const t = entryTarget(entry);
  ownEntry(entry, "mark");
  const [meta, privateText, body] = parseEntry(entry);
  if (!(STATUSES as readonly string[]).includes(meta.status)) throw new Stop(`${entry} has no known status`, 1);
  if (a.applied) {
    const m = PR_URL.exec(a.pr ?? "");
    if (!m) throw new Stop("--applied needs --pr with the address of the pull request (https://github.com/<owner>/<name>/pull/<n>)", 2);
    if (!["pending", "applied"].includes(meta.status)) {
      throw new Stop(`${entry} is a ${meta.status} entry: only a pending one, with its issue, can be applied`, 1);
    }
    if (m[1].toLowerCase() !== (t.slug ?? "").toLowerCase()) throw new Stop(`that pull request is in ${m[1]}, and this entry belongs to ${t.slug ?? "None"}`, 1);
    Object.assign(meta, { status: "applied", pr: m[0].replace(/\/+$/, ""), applied: now() });
  } else {
    if (!strip(a.reason ?? "")) throw new Stop("--dismissed needs --reason", 2);
    if (!["draft", "pending", "dismissed"].includes(meta.status)) throw new Stop(`${entry} is already applied`, 1);
    Object.assign(meta, { status: "dismissed", reason: words(a.reason).join(" "), dismissed: now() });
  }
  rewrite(entry, renderEntry(meta, privateText, body));
  say(`${meta.status}: ${entry}`);
  return 0;
}

// --- push and pr: the gates for an improvement ----------------------------------------------

// git's own words, without a credential an address may hold.
const masked = (text: string) => text.replace(/:\/\/[^/@\s]*@/g, "://");

// UTF-32 text without its byte order mark: four bytes a character, a value that is no character and
// bytes left over read as U+FFFD.
function utf32(data: Uint8Array, little: boolean): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: string[] = [];
  for (let i = 0; i + 4 <= data.length; i += 4) {
    const c = view.getUint32(i, little);
    out.push(c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff) ? "\ufffd" : String.fromCodePoint(c));
  }
  if (data.length % 4) out.push("\ufffd");
  return out.join("");
}

// Text from a file's bytes: UTF-32, UTF-16 or UTF-8 by its byte order mark (or, without one, UTF-16 by
// where its zero bytes sit), else UTF-8 with the bytes that are not replaced.
export function decodeBlob(data: Uint8Array): string {
  const [a, b, c, d] = data;
  if (a === 0xff && b === 0xfe && c === 0 && d === 0) return utf32(data.subarray(4), true);
  if (a === 0 && b === 0 && c === 0xfe && d === 0xff) return utf32(data.subarray(4), false);
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(data);
  if (a === 0xef && b === 0xbb && c === 0xbf) return new TextDecoder("utf-8").decode(data);
  const zeros = (odd: number) => data.filter((byte, i) => i % 2 === odd && byte === 0).length;
  const half = data.length / 2;
  if (data.length >= 4 && zeros(1) > half * 0.4 && zeros(0) < half * 0.1) return new TextDecoder("utf-16le").decode(data);
  if (data.length >= 4 && zeros(0) > half * 0.4 && zeros(1) < half * 0.1) return new TextDecoder("utf-16be").decode(data);
  return loose.decode(data);
}

type Commit = { sha: string; author: string; committer: string; message: string; names: string[]; added: string[] };

// Every commit from origin/<base> to `head`, oldest first, from one `git log -p`, or null when git
// cannot list them. The added lines are the `+` lines of each file's diff, every file read as text; of a
// merge, the lines its combined diff adds to every parent (`++`), which is what the merge itself wrote,
// and the whole of a file that diff shows as binary. A file whose added lines hold zero bytes or a byte
// order mark (UTF-16 text) is read whole from its new blob instead. The fields are split at a random mark,
// since file content may hold any byte.
export async function outgoingText(work: string, base: string, head: string): Promise<Commit[] | null> {
  const mark = randomBytes(16).toString("hex");
  const raw = await gitBytes(work, "-c", "core.quotePath=false", "log", "--root", "--reverse", "--no-color", "--no-ext-diff", "--no-textconv",
    "--text", "--cc", "--full-index", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "-p",
    `--format=${mark}%H${mark}%an <%ae>${mark}%cn <%ce>${mark}%B${mark}`, `origin/${base}..${head}`);
  if (raw === null) return null;
  const fields = loose.decode(raw).split(mark).slice(1);
  const commits: Commit[] = [];
  for (let c = 0; c + 4 < fields.length; c += 5) {
    const [sha, author, committer, message, patch] = fields.slice(c, c + 5);
    const names: string[] = [], added: string[] = [];
    let header = false, plus = "+", blob = "", mine: string[] = [];
    const files: { blob: string; lines: string[] }[] = [];
    for (const line of patch.split("\n")) {
      if (line.startsWith("diff --git ")) {
        const pair = line.slice("diff --git ".length);
        const name = pair.slice(Math.floor((pair.length + 1) / 2)).replace(/^"+|"+$/g, "").slice(2); // `a/<name> b/<name>`: no renames, so both halves name it
        if (!names.includes(name)) names.push(name);
        [header, plus, blob, mine] = [true, "+", "", []];
        files.push({ blob: "", lines: mine });
      } else if (line.startsWith("diff --cc ")) {
        const name = line.slice("diff --cc ".length).replace(/^"+|"+$/g, "");
        if (!names.includes(name)) names.push(name);
        [header, plus, blob, mine] = [true, "++", "", []];
        files.push({ blob: "", lines: mine });
      } else if (header && line.startsWith("index ")) {
        blob = line.slice(line.lastIndexOf("..") + 2).split(" ")[0]; // the new copy of the file
        files[files.length - 1].blob = blob;
      } else if (header && plus === "++" && line === "Binary files differ" && blob.replace(/0/g, "")) {
        const data = await gitBytes(work, "cat-file", "blob", blob);
        if (data === null) return null;
        added.push(...decodeBlob(data).split("\n"));
      } else if (line.startsWith("@@")) {
        header = false;
      } else if (!header && line.startsWith(plus)) {
        added.push(line.slice(plus.length));
        mine.push(line.slice(plus.length));
      }
    }
    for (const file of files) { // UTF-16 text (zero bytes in its lines) or a byte order mark: read the new blob whole
      const odd = file.lines.some((l) => l.includes("\0")) || /^(?:\ufeff|\ufffd\ufffd)/.test(file.lines[0] ?? "");
      if (!odd || !file.blob.replace(/0/g, "")) continue;
      const data = await gitBytes(work, "cat-file", "blob", file.blob);
      if (data === null) return null;
      added.push(...decodeBlob(data).replace(/^\ufeff/, "").split(/\r?\n/));
    }
    commits.push({ sha, author, committer, message: message.replace(/\n+$/, ""), names, added });
  }
  return commits;
}

// [target, issue numbers] for push and pr: the entries' repository and issues, plus the issues given
// with --issue (items without an entry on this machine); or a repository and the issues given with it.
function outgoing(a: Args): [Target, number[]] {
  if (Boolean(a.entry?.length) === Boolean(a.repo)) throw new Stop(`${a.command} needs --entry ENTRY (once per entry) or --repo PATH, one of them`, 2);
  if (a.entry?.length) {
    const [t, found] = loadEntries(a.entry);
    const issues = found.map(([entry, meta]) => entryIssue(meta, entry));
    for (const n of a.issue ?? []) if (!issues.includes(n)) issues.push(n);
    return [t, issues];
  }
  const t = resolveTarget(undefined, a.repo);
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin: there is nowhere to send this`, 2);
  return [t, [...(a.issue ?? [])]];
}

function workTree(value: string, t: Target): string {
  const top = git(resolved(value), "rev-parse", "--show-toplevel");
  if (top === undefined) throw new Stop(`${resolved(value)} is not a git work tree`, 2);
  if (mainCheckout(top) !== t.root) throw new Stop(`${top} is not a work tree of ${t.root}, the checkout this change is for`, 2);
  return top; // the top of the work tree: every path git is asked about is relative to it
}

function branchName(work: string, name: string): string {
  if (git(work, "check-ref-format", "--branch", name || "-") === undefined || name.startsWith("-") || name.includes(":")) {
    throw new Stop(`\`${name}\` is not a branch name`, 2);
  }
  return name;
}

// GitHub's own no-reply address names the account the push and the pull request show anyway: no email
// address to hide. The login in it is read like any other text.
const NOREPLY = /(<(?:\d+\+)?[A-Za-z0-9-]+)@users\.noreply\.github\.com>$/i;

// origin pushes to the one address it fetches from, as git resolves both (its url rewrites applied):
// the repository shown is the one origin fetches from, so a push URL of its own, a second URL or a
// pushInsteadOf rule stops the push. The addresses are not printed: one may hold a credential.
function onePlace(work: string): void {
  const urls = (...push: string[]) => git(work, "remote", "get-url", ...push, "--all", "origin")?.split("\n") ?? [];
  const [fetch, push] = [urls(), urls("--push")];
  if (fetch.length === 1 && push.length === 1 && fetch[0] && fetch[0] === push[0]) return;
  throw new Stop("origin does not push to exactly the one address it fetches from (a pushurl, a second url or a pushInsteadOf "
    + "rule changes where a push goes). Make `git remote get-url --push --all origin` print the one line "
    + "`git remote get-url --all origin` prints, then run push again.", 2);
}

async function cmdPush(a: Args): Promise<number> {
  const [t, issues] = outgoing(a);
  const work = workTree(a.worktree, t);
  const branch = branchName(work, a.branch);
  const current = git(work, "branch", "--show-current") ?? "";
  if (current !== branch && current !== "") throw new Stop(`the work tree is on \`${current}\`, not on \`${branch}\``, 2);
  onePlace(work);

  const slug = t.slug as string;
  const [seen, base] = await repoInfo(slug);
  if (!base) throw new Stop(`GitHub did not name the default branch of ${slug} (${seen}): nothing was pushed. Once gh answers, run push again.`, 1);
  if (branch === base) throw new Stop(`\`${branch}\` is the default branch of ${slug}: an improvement goes to a branch of its own`, 2);
  const head = git(work, "rev-parse", "--verify", "HEAD^{commit}");
  const commits = head ? await outgoingText(work, base, head) : null;
  if (!commits?.length) throw new Stop(`nothing to push: the work tree has no commit after origin/${base} (fetch first when origin/${base} is missing)`, 2);
  const shas = commits.map((c) => c.sha);

  // 1. Every commit that would be sent: its message, its author and committer, the names of the files it
  // touches and the lines it adds. A place is a commit and what was read (`abc1234 adds, line 7`).
  const textParts: [string, string][] = [["branch", branch]];
  const subjects: string[] = [], files: string[] = [], people: string[] = [], shown: string[] = [];
  for (const { sha, author, committer, message, names, added } of commits) {
    const short = sha.slice(0, 7);
    textParts.push([`${short} message`, message], [`${short} files`, names.join("\n")], [`${short} adds`, added.join("\n")],
      [`${short} author`, author.replace(NOREPLY, "$1>")], [`${short} committer`, committer.replace(NOREPLY, "$1>")]);
    subjects.push(`${short} ${message ? splitLines(message)[0] ?? "" : ""}`);
    for (const n of names) if (!files.includes(n)) files.push(n);
    for (const p of [`author ${author}`, `committer ${committer}`]) if (!people.includes(p)) people.push(p);
    shown.push(`  ${short} message:`, ...splitLines(message).map((line) => `    ${line}`), `  ${short} adds:`, ...added.map((line) => `    +${line}`));
  }
  const { blocked } = scrub(textParts);
  printHits(blocked);
  if (blocked.length) {
    const identity = blocked.some((h) => / (?:author|committer)(?:,|$)/.test(String(h.line)))
      ? " The author or committer a commit carries is git's user.name and user.email: set them to what may be public (GitHub's "
        + "no-reply address, <id>+<login>@users.noreply.github.com, names no one else), then rewrite the commits."
      : "";
    throw new Stop(`the commits hold ${blocked.length} thing(s) that must not leave this computer (listed above, by `
      + "commit). Nothing was pushed. Every commit is sent, so a later commit that takes the text out again "
      + `does not help: rewrite the commits, then run push again.${identity}`, 1);
  }

  // 2. What the user is shown, and the code that stands for their OK to exactly that.
  say(`repository: ${slug} (${seen})`);
  say(`branch: ${branch} (new commits after ${base})` + (issues.length ? `, for ${issues.map((n) => `issue #${n}`).join(", ")}` : ""));
  say(`commits:\n${subjects.map((s) => `  ${s}`).join("\n")}`);
  say(`files:\n${files.map((f) => `  ${f}`).join("\n")}`);
  say(`identity the commits carry, as git is configured (sent with them, like any commit you push):\n${people.map((p) => `  ${p}`).join("\n")}`);
  if (seen !== "private") say(`each commit's full message and every line it adds:\n${shown.join("\n")}`); // every word that leaves
  const code = approval(slug.toLowerCase(), branch, issues.map((n) => `#${n}`).join(" "), head as string, ...shas);
  if (seen !== "private" && a.publicOk !== code) {
    const what = seen.startsWith("unknown") ? `its visibility could not be read (${seen.slice(9)})` : `it is ${seen}`;
    const stale = a.publicOk ? " The code given is not the code of these commits." : "";
    throw new Stop(`waiting for the user's OK. The branch would go to ${slug} and ${what}, so people other than `
      + `the user may read it.${stale} Show the user the lines above. After the user's OK to exactly that: `
      + `push again with --public-ok ${code}`, 3);
  }

  // 3. That commit, to that branch of origin: no force, no tag, no submodule.
  const out = await gitRun(work, ["push", "--no-follow-tags", "--recurse-submodules=no", "--", "origin", `${head}:refs/heads/${branch}`], 300_000);
  if (out === null || out.code !== 0) {
    const said = out ? strip(loose.decode(out.stderr) || loose.decode(out.stdout)) : "";
    const why = said ? masked(splitLines(said).at(-1) ?? "") : "git did not answer";
    throw new Stop(`git push to ${slug} failed (${[...why].slice(0, 300).join("")}). Nothing was forced.`, 1);
  }
  say(`pushed: ${branch} to ${slug} (${shas.length} commit(s), head ${(head as string).slice(0, 7)})`);
  return 0;
}

async function cmdPr(a: Args): Promise<number> {
  const [t, issues] = outgoing(a);
  if (!issues.length) throw new Stop("pr needs the issue it closes: --entry ENTRY, or --repo PATH with --issue NUMBER", 2);
  const work = workTree(a.worktree, t);
  const base = branchName(work, a.base), head = branchName(work, a.head);
  const title = strip(a.title ?? "");
  if (!title || !oneLine(title)) throw new Stop("the pull request needs a title on one line", 2);
  const body = readFile(a.bodyFile, "pull request text");
  if (head === base) throw new Stop(`the pull request would merge \`${head}\` into itself`, 2);
  const slug = t.slug as string;

  // The title and the body exactly as they are sent: each issue closed once, nothing else closed.
  const blocked = [...scrub([["title", title], [null, body]], issues).blocked, ...scrub([["head", head], ["base", base]]).blocked]; // both are sent to gh too
  printHits(blocked);
  if (blocked.length) {
    throw new Stop(`the pull request text holds ${blocked.length} thing(s) that must not leave this computer or `
      + "must change (listed above). Nothing was opened: rewrite them, then run pr again.", 1);
  }
  const [seen, main] = await repoInfo(slug);
  if (!main) throw new Stop(`GitHub did not name the default branch of ${slug} (${seen}): nothing was opened`, 1);
  if (head === main) throw new Stop(`\`${head}\` is the default branch of ${slug}: a pull request comes from a branch of its own`, 2);
  say(`repository: ${slug} (${seen})`);
  say(`pull request: ${head} into ${base}, closing ${issues.map((n) => `#${n}`).join(", ")}`);
  say(`title: ${title}`);
  say(`body:\n${splitLines(body).map((line) => `  ${line}`).join("\n")}`);
  const code = approval(slug.toLowerCase(), base, head, title, body);
  if (a.preview) {
    say(`preview: nothing was opened. The code of exactly this text is ${code}: after the user's OK to the lines `
      + `above, pr again with --public-ok ${code}`);
    return 0;
  }
  if (seen !== "private" && a.publicOk !== code) {
    const what = seen.startsWith("unknown") ? `its visibility could not be read (${seen.slice(9)})` : `it is ${seen}`;
    const stale = a.publicOk ? " The code given is not the code of this text." : "";
    throw new Stop(`waiting for the user's OK. The pull request would open in ${slug} and ${what}, so people `
      + `other than the user may read it.${stale} Show the user the lines above. After the user's OK to `
      + `exactly that: pr again with --public-ok ${code}`, 3);
  }
  let out: string;
  try {
    out = await withFile("pr.md", body, (file) => gh("pr", "create", "-R", slug, "--base", base, "--head", head, "--title", title, "--body-file", file));
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`the pull request could not be opened in ${slug} (${error.message}): it may exist all the same. Look `
      + `with gh pr list -R ${slug} --head ${head} before running pr again`, 1);
  }
  const m = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(out);
  if (!m || m[1].toLowerCase() !== slug.toLowerCase()) {
    throw new Stop(`gh did not answer with a pull request of ${slug}: look with gh pr list -R ${slug} --head ${head}`, 1);
  }
  say(`opened: ${m[0]}`);
  return 0;
}

// A recovery edit of an issue's title or body, the one change on GitHub a recovery may make: the text is
// read once, checked, shown with a code, and only the bytes that the code stands for are sent. The
// user's OK is always asked, whatever the repository's visibility, and a file that changed after the OK
// has another code and sends nothing.
async function cmdEditIssue(a: Args): Promise<number> {
  const [t, found] = loadEntries([a.entry]);
  const title = strip(a.title ?? "") || null;
  if (title !== null && !oneLine(title)) throw new Stop("the issue needs a title on one line", 2);
  let body = a.bodyFile ? readFile(a.bodyFile, "issue text") : null;
  if (title === null && body === null) throw new Stop("edit-issue needs --title, --body-file or both: what the issue should say", 2);
  if (!t.slug) throw new Stop(`${t.root} has no GitHub remote named origin: there is no issue to edit`, 2);
  // The entry's own issue (the one it links) keeps the entry's marker, which the tool adds itself: without
  // it, the next save --resume would not find the issue and would file a second one.
  const [entry, meta] = found[0];
  const home = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)$/.exec(meta.issue_url ?? "");
  const own = Boolean(home && home[1].toLowerCase() === t.slug.toLowerCase() && home[2] === String(a.issue)
    && (meta.issue_number ?? "") === String(a.issue) && /^[0-9a-f]{8}$/.test(meta.id ?? ""));
  let kept: string | null = null;
  if (own && body !== null) {
    kept = strip(withoutMarkers(body));
    if (!kept) throw new Stop("the issue needs a body", 2);
    body = sentBody(kept, meta.id);
  }
  const textParts: [string | null, string][] = [...(title !== null ? [["title", title] as [string, string]] : []), ...(body !== null ? [[null, body] as [null, string]] : [])];
  const { blocked } = scrub(textParts);
  printHits(blocked);
  if (blocked.length) {
    throw new Stop(`the new text holds ${blocked.length} thing(s) that must not leave this computer (listed above). Nothing `
      + "was sent: rewrite them, then run edit-issue again.", 1);
  }
  say(`repository: ${t.slug}\nissue: #${a.issue}`);
  if (title !== null) say(`title: ${title}`);
  if (body !== null) say(`body:\n${splitLines(body).map((line) => `  ${line}`).join("\n")}`);
  const code = approval(t.slug.toLowerCase(), "edit", String(a.issue), title ?? "", body ?? "");
  if (a.publicOk !== code) {
    const stale = a.publicOk ? " The code given is not the code of this text." : "";
    throw new Stop(`waiting for the user's OK: a recovery changes the issue on GitHub.${stale} Show the user the lines `
      + `above. After the user's OK to exactly that: edit-issue again with --public-ok ${code}`, 3);
  }
  const args = ["issue", "edit", String(a.issue), "-R", t.slug];
  try {
    await withFile("issue.md", body ?? "", (file) => gh(...args, ...(body !== null ? ["--body-file", file] : []), ...(title !== null ? ["--title", title] : [])));
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    throw new Stop(`issue #${a.issue} of ${t.slug} could not be edited (${error.message})`, 1);
  }
  say(`edited: https://github.com/${t.slug}/issues/${a.issue}`);
  if (own) { // the entry's copy of the issue follows what was sent
    try {
      const [now, privateText, old] = parseEntry(entry);
      if (title !== null) now.title = title;
      rewrite(entry, renderEntry(now, privateText, kept ?? old));
    } catch (error) {
      if (!(isOsError(error) || error instanceof Stop)) throw error;
      throw new Stop(`the issue was edited, with the entry's marker, and the entry ${entry} still holds the text from before `
        + `(${(error as Error).message}). Its link and the issue are right: only the entry's copy of the text is old.`, 1);
    }
    say(`the entry ${entry} now holds the text as it was sent`);
  }
  return 0;
}

// --- list ----------------------------------------------------------------------------------

type ListedEntry = {
  path: string; plugin: string | null; machine: string; status: string; id: string | null; title: string; category: string | null;
  created: string | null; issue_number: number | null; issue_url: string | null; issue_state: string | null; pr: string | null;
  unlinked_issue: Record<string, unknown> | null;
};
type Repo = {
  path: string; configured: boolean; github: string | null; github_error: string | null; incomplete: boolean;
  entries: ListedEntry[]; issue_only: Record<string, any>[]; legacy: Record<string, unknown>[];
};

// The files of a folder whose names match: hidden ones too, as Python's pathlib globs them.
function filesIn(folder: string, test: (name: string) => boolean): string[] {
  try {
    return readdirSync(folder).filter(test).map((name) => join(folder, name));
  } catch {
    return [];
  }
}

async function readRepo(root: string, configured: boolean, local: boolean): Promise<Repo> {
  const listed = catalog(root);
  const targets: [string | null, string][] = [[null, root], ...[...listed.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))];
  const info: Repo = { path: root, configured, github: githubRepo(root) ?? null, github_error: null, incomplete: false, entries: [], issue_only: [], legacy: [] };
  for (const [plugin] of targets) {
    const paths = privateDirs(root, plugin, ["feedback"])
      .flatMap((folder) => filesIn(folder, () => true).flatMap((sub) => filesIn(sub, (name) => name.endsWith(".md"))))
      .sort(byParts);
    for (const path of paths) {
      let meta: Meta;
      try {
        meta = parseEntry(path)[0];
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
        meta = {};
      }
      const status = (STATUSES as readonly string[]).includes(meta.status) ? meta.status : "unreadable";
      const number = meta.issue_number;
      info.entries.push({
        path, plugin: plugin ?? meta.plugin ?? null, machine: basename(dirname(path)), status, id: meta.id ?? null,
        title: meta.title || basename(path).replace(/\.[^.]*$/, ""), category: RENAMED[meta.category] ?? meta.category ?? null,
        created: meta.created ?? null, issue_number: /^\d+$/.test(number ?? "") ? Number(number) : null, issue_url: meta.issue_url ?? null,
        issue_state: null, pr: meta.pr ?? null, unlinked_issue: null,
      });
    }
  }
  const sources = new Map<string, string | null>();
  for (const [plugin, folder] of targets) sources.set(folder, plugin); // a plugin at the root names the root's legacy entries
  for (const [source, plugin] of sources) {
    for (const path of filesIn(join(source, ...LEGACY), (name) => name.endsWith(".md")).sort(byParts)) {
      let text = "";
      try {
        text = loose.decode(readFileSync(path)).replace(/\r\n?/g, "\n");
      } catch {
        text = "";
      }
      const status = new RegExp(`^status:[${WS}]*"?([${W}-]+)`, "mu").exec(text);
      const title = /^# (.+)$/m.exec(text);
      info.legacy.push({ path, plugin, status: status ? status[1] : null, title: title ? strip(title[1]) : basename(path).replace(/\.[^.]*$/, "") });
    }
  }
  if (info.github && !local) {
    let issues: Issue[], complete: boolean;
    try {
      [issues, complete] = await markedIssues(info.github);
    } catch (error) {
      if (!(error instanceof GhError)) throw error;
      info.github_error = error.message;
      return info;
    }
    info.incomplete = !complete;
    const linked = new Map(info.entries.filter((e) => e.issue_number).map((e) => [`${e.issue_number}\0${e.id}`, e]));
    const drafts = new Map(info.entries.filter((e) => e.status === "draft" && e.id).map((e) => [e.id, e]));
    const twins = new Map<string, number>();
    for (const i of issues) twins.set(i.id, (twins.get(i.id) ?? 0) + 1);
    for (const issue of issues) {
      const brief = { number: issue.number, title: issue.title, url: issue.url, id: issue.id, author: issue.author, mine: issue.mine };
      const entry = linked.get(`${issue.number}\0${issue.id}`);
      if (entry) entry.issue_state = String(issue.state || "").toLowerCase();
      else if (String(issue.state || "").toUpperCase() !== "OPEN") continue;
      else if (drafts.has(issue.id) && issue.mine && twins.get(issue.id) === 1) (drafts.get(issue.id) as ListedEntry).unlinked_issue = brief; // created, and the link never reached the entry
      else info.issue_only.push(brief);
    }
  }
  return info;
}

const cell = (text: unknown) => String(text ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");

// JSON as Python's json.dumps(indent=2) writes it: every character past ASCII escaped.
const asciiJson = (value: unknown) => JSON.stringify(value, null, 2).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function cmdList(a: Args): Promise<number> {
  const found: Repo[] = [];
  for (const [root, configured] of scope()) found.push(await readRepo(root, configured, Boolean(a.local)));
  if (a.json) {
    say(asciiJson({ machine: machineIfMade(), local: Boolean(a.local), repos: found }));
    return 0;
  }
  if (!found.length) {
    say("No checkout is configured and this folder is not a repository: run /atlas-compound:setup.");
    return 0;
  }
  const rank = (status: string) => ((STATUSES as readonly string[]).includes(status) ? STATUSES.indexOf(status as never) : 9);
  for (const info of found) {
    say(`## ${info.github || basename(info.path)}\n`);
    say(`Checkout: \`${info.path}\`` + (info.configured ? "" : " (the current repository, not configured)"));
    const entries = [...info.entries].sort((x, y) => rank(x.status) - rank(y.status) || ((x.created ?? "") < (y.created ?? "") ? -1 : (x.created ?? "") > (y.created ?? "") ? 1 : 0));
    const mine = info.issue_only.filter((i) => i.mine);
    const others = info.issue_only.filter((i) => !i.mine);
    const unlinked = entries.filter((e) => e.unlinked_issue);
    if (entries.length || mine.length) {
      say("\n| Status | Plugin | Issue | Title | Category | Date | Machine | Entry |\n| --- | --- | --- | --- | --- | --- | --- | --- |");
      for (const e of entries) {
        let status = e.status + (e.status === "pending" && e.issue_state === "closed" ? ", issue closed" : "");
        let issue = e.issue_number ? `#${e.issue_number}` : "";
        if (e.unlinked_issue) [status, issue] = ["draft, issue exists, link missing", `#${e.unlinked_issue.number}`];
        say(`| ${status} | ${cell(e.plugin)} | ${issue} | ${cell(e.title)} | ${cell(e.category)} | `
          + `${cell((e.created ?? "").slice(0, 10))} | ${cell(e.machine)} | \`${e.path}\` |`);
      }
      for (const i of mine) say(`| issue without an entry here | | #${i.number} | ${cell(i.title)} | | | | ${i.url} |`);
    }
    if (others.length) {
      say("\nNot yours: open issues that carry the marker and were filed by someone else. Anyone can file one "
        + "in a public repository, so `improve` takes one of these only when you name it.\n");
      say("| Issue | Title | Filed by | Link |\n| --- | --- | --- | --- |");
      for (const i of others) say(`| #${i.number} | ${cell(i.title)} | ${cell(i.author || "unknown")} | ${i.url} |`);
      if (!(await ghLogin())) say("\ngh did not say which login it works as, so every issue without an entry here is listed as not yours.");
    }
    const count = (status: string) => info.entries.filter((e) => e.status === status).length;
    const legacy = info.legacy;
    const waiting = legacy.filter((e) => e.status === "pending").length;
    say(`\n${count("pending")} pending, ${count("applied")} applied, ${count("dismissed")} dismissed, `
      + `${count("draft")} draft(s) never saved, ${mine.length} open issue(s) without an entry here, `
      + `${others.length} filed by someone else, ${legacy.length} legacy` + (legacy.length ? ` (${waiting} pending)` : "") + ".");
    for (const e of unlinked) {
      say(`The issue of a draft exists and its link is missing (${(e.unlinked_issue as Record<string, unknown>).url}). To link them: `
        + `\`save --resume ${e.path}\``);
    }
    if (count("unreadable")) say(`${count("unreadable")} file(s) under feedback/ could not be read as entries.`);
    if (legacy.length) {
      const folders = [...new Set(legacy.map((e) => dirname(String(e.path))))].sort();
      say("Legacy entries (older format, no issue, read-only): " + folders.map((f) => `\`${f}\``).join(", "));
    }
    if (!info.github) say("No GitHub remote named origin: feedback cannot open issues for this checkout.");
    else if (a.local) say("GitHub was not asked (--local): issues without an entry here and closed issues are not shown.");
    else if (info.github_error) {
      say(`GitHub could not be reached (${info.github_error}): issues without an entry here and closed issues are not shown.`);
    } else if (info.incomplete) say(`GitHub answered with ${LIMIT} marked issues, the most one query reads: older ones may be missing from this list.`);
    say();
  }
  return 0;
}

// --- check: what setup needs to know -------------------------------------------------------

// Folders the user's Claude Code already knows as local marketplaces. Read-only.
function knownMarketplaces(): string[] {
  const claude = process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude");
  let data: unknown;
  try {
    data = JSON.parse(readText(join(claude, "plugins", "known_marketplaces.json")));
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const value of data && typeof data === "object" && !Array.isArray(data) ? Object.values(data) : []) {
    const source = value && typeof value === "object" ? (value as Record<string, any>).source : null;
    if (source && typeof source === "object" && source.source === "directory" && typeof source.path === "string") found.push(expandUser(source.path));
  }
  return found;
}

// [lines about one checkout, whether what was asked of it worked].
async function describe(folder: string, prepare: boolean): Promise<[string[], boolean]> {
  const lines: string[] = [];
  let fine = true;
  const root = mainCheckout(folder);
  if (root !== folder && git(folder, "rev-parse", "--show-toplevel") === folder) lines.push(`  a linked worktree of ${root}: add the main checkout, never the worktree`);
  if (installedCopy(root)) lines.push("  an installed copy inside an agent's plugin store: never a source, do not add it");
  const listed = catalog(root);
  const names = [...listed.keys()].sort();
  lines.push(`  plugins: ${names.length ? names.join(", ") : "none listed (feedback for it goes to the repository itself)"}`);
  const slug = githubRepo(root);
  if (!slug) lines.push("  GitHub: no remote named origin on GitHub, so feedback cannot open issues here");
  else {
    const seen = await visibility(slug);
    const note = seen === "private" ? "feedback posts without waiting" : "feedback shows the text and waits for your OK before it posts";
    lines.push(`  GitHub: ${slug}, ${seen} (${note})`);
  }
  if (git(root, "rev-parse", "--show-toplevel") === undefined) {
    lines.push("  NOT A CHECKOUT: git sees no repository here, so feedback can neither be saved nor checked for it");
    return [lines, false];
  }
  const privateFolder = privateBase(root);
  const inCheckout = dirname(privateFolder) === join(root, ".compound");
  const where = inCheckout ? "in the checkout, kept out of git by its own .gitignore"
    : "the state folder: " + ([...listed.values()].some((f) => f === realpathLoose(root)) ? "the checkout's root is a plugin folder"
      : "no ATLAS_COMPOUND_REPO line names the checkout");
  if (prepare) { // the private folder must be one git never offers
    try {
      if (inCheckout && prepareLocal(root) === "created") lines.push("  .compound/.local/.gitignore written (one line, `*`): nothing to commit");
      ensureIgnored(privateFolder);
      lines.push(`  private data: ${privateFolder}/ (${where})`);
    } catch (error) {
      if (!(error instanceof ConfigError || isOsError(error))) throw error;
      lines.push(`  private data: NOT PREPARED: ${(error as Error).message}`);
      fine = false;
    }
  } else {
    lines.push(`  private data: ${privateFolder}/ (${where})`);
  }
  for (const name of names) {
    const source = listed.get(name) as string;
    if (prepare && fine && !installedCopy(root)) { // nothing is written for a checkout that already failed
      try {
        const done = prepareCompound(source);
        lines.push(`  ${name}: .compound/README.md ` + (done === "present" ? "there" : "written: commit it (setup never commits)"));
      } catch (error) {
        if (!(error instanceof ConfigError || isOsError(error))) throw error;
        lines.push(`  ${name}: .compound/: NOT PREPARED: ${(error as Error).message}`);
        fine = false;
      }
    } else if (isFile(join(source, ".compound", "README.md"))) lines.push(`  ${name}: .compound/README.md there`);
    else lines.push(`  ${name}: no .compound/ yet (with your OK, setup writes .compound/README.md for you to commit)`);
  }
  return [lines, fine];
}

async function cmdCheck(a: Args): Promise<number> {
  let chosen: string[] = a.prepare ? a.paths.map(resolved) : [];
  if (a.prepare && !chosen.length) throw new Stop("--prepare needs the paths the user confirmed: a configured checkout, the data folder, or both", 2);
  let fine = true;
  const state = await ghState();
  say("gh: " + ({
    ok: "installed and logged in to github.com", "not logged in": "installed, not logged in to github.com (run `gh auth login`)",
    "not installed": "not installed (feedback cannot open issues without it)", "not answering": "installed, and it did not answer in time",
  } as Record<string, string>)[state]);
  say(`config: ${configPath()}` + (isFile(configPath()) ? "" : " (no file yet)"));
  const tag = machineIfMade(); // read only: the first save makes the tag
  const set = readKey("ATLAS_MACHINE");
  say(`machine: ${tag ?? "not made yet"} (${set ? "ATLAS_MACHINE" : tag ? "not set: the random tag kept in the state folder"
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
    say(a.prepare ? `data folder: NOT PREPARED: ${(error as Error).message}` : `data folder: ${(error as Error).message}`);
    fine = !a.prepare;
  }
  const configured = repos();
  say("\nconfigured checkouts:" + (configured.length ? "" : " none"));
  for (const root of configured) {
    const mine = chosen.filter((p) => isDir(p) && mainCheckout(p) === root);
    chosen = chosen.filter((p) => !mine.includes(p));
    const [lines, worked] = await describe(root, mine.length > 0);
    if (mine.length || !a.prepare) fine = fine && worked; // --prepare answers for the paths it was given
    say(`- ${root}\n${lines.join("\n")}`);
  }
  for (const value of readKeys("ATLAS_COMPOUND_REPO")) {
    if (!isDir(expandUser(value))) {
      say(`- ${value}\n  MISSING: this ATLAS_COMPOUND_REPO line names a folder that does not exist`);
      fine = fine && Boolean(a.prepare);
    }
  }
  const listed = new Map<string, number>();
  for (const root of configured) for (const name of catalog(root).keys()) listed.set(name, (listed.get(name) ?? 0) + 1);
  for (const name of [...listed.keys()].filter((n) => (listed.get(n) as number) > 1).sort()) {
    say(`warning: ${listed.get(name)} configured checkouts list the plugin \`${name}\` `
      + `(${pluginMatches(name).map(([, r]) => r).join("; ")}): feedback for it must say which one, with `
      + `--plugin ${name} --repo <checkout>`);
  }
  if (a.prepare) {
    for (const path of chosen) say(`- ${path}\n  NOT PREPARED: neither a configured checkout nor the data folder`);
    return fine && !chosen.length ? 0 : 1;
  }

  if (!fine) say("\nA configured checkout cannot be used (marked above): fix or remove its ATLAS_COMPOUND_REPO line.");
  const candidates = new Map<string, string>();
  if (a.candidates) { // only when asked: `setup` wants them, a feedback run has no use for other checkouts
    for (const folder of knownMarketplaces()) if (!candidates.has(folder)) candidates.set(folder, "a local marketplace your Claude Code knows");
    const top = git(process.cwd(), "rev-parse", "--show-toplevel");
    if (top && !candidates.has(top)) candidates.set(top, "the repository you are in");
  }
  for (const value of a.paths) candidates.set(resolved(value), "named");
  let shown = false;
  for (let [folder, why] of candidates) {
    if (!isDir(folder)) {
      if (why === "named") say(`\n- ${folder}\n  not a folder`);
      continue;
    }
    folder = realpathLoose(folder);
    if (configured.includes(mainCheckout(folder)) && why !== "named") continue;
    if (!shown) {
      say("\ncandidates (not configured):");
      shown = true;
    }
    say(`- ${folder} (${why})\n${(await describe(folder, false))[0].join("\n")}`);
  }
  return fine ? 0 : 1;
}

// --- command line --------------------------------------------------------------------------

type Option = { name: string; key: string; kind: "value" | "flag" | "append" | "int" | "int-append"; required?: boolean; choices?: readonly string[] };
type Command = { options: Option[]; positionals: { key: string; many?: boolean }[] };

const opt = (name: string, kind: Option["kind"] = "value", more: Partial<Option> = {}): Option =>
  ({ name, key: name.slice(2).replace(/-(\w)/g, (_, c: string) => c.toUpperCase()), kind, ...more });

const COMMANDS: Record<string, Command> = {
  save: { options: [opt("--plugin"), opt("--repo"), opt("--title"), opt("--body-file"), opt("--entry-file"),
    opt("--category", "value", { choices: CATEGORIES }), opt("--dry-run", "flag"), opt("--public-ok"), opt("--resume")], positionals: [] },
  scrub: { options: [opt("--title"), opt("--entry", "append"), opt("--plugin"), opt("--repo"), opt("--closes", "int-append"), opt("--no-closing", "flag")],
    positionals: [{ key: "file" }] },
  push: { options: [opt("--worktree", "value", { required: true }), opt("--branch", "value", { required: true }), opt("--entry", "append"),
    opt("--repo"), opt("--issue", "int-append"), opt("--public-ok")], positionals: [] },
  pr: { options: [opt("--worktree", "value", { required: true }), opt("--entry", "append"), opt("--repo"), opt("--issue", "int-append"),
    opt("--title", "value", { required: true }), opt("--body-file", "value", { required: true }), opt("--base", "value", { required: true }),
    opt("--head", "value", { required: true }), opt("--public-ok"), opt("--preview", "flag")], positionals: [] },
  "edit-issue": { options: [opt("--entry", "value", { required: true }), opt("--issue", "int", { required: true }), opt("--title"),
    opt("--body-file"), opt("--public-ok")], positionals: [] },
  list: { options: [opt("--json", "flag"), opt("--local", "flag")], positionals: [] },
  mark: { options: [opt("--applied", "flag"), opt("--dismissed", "flag"), opt("--pr"), opt("--reason")], positionals: [{ key: "entry" }] },
  check: { options: [opt("--candidates", "flag"), opt("--prepare", "flag")], positionals: [{ key: "paths", many: true }] },
};

const usage = (command?: string) => command
  ? `usage: feedback.ts ${command} ${COMMANDS[command].options.map((o) => (o.kind === "flag" ? `[${o.name}]` : o.required ? `${o.name} ${o.key.toUpperCase()}` : `[${o.name} ${o.key.toUpperCase()}]`)).join(" ")}`
    + COMMANDS[command].positionals.map((p) => (p.many ? ` [${p.key} ...]` : ` ${p.key}`)).join("")
  : `usage: feedback.ts {${Object.keys(COMMANDS).join(",")}} ...`;

// The command line as argparse read it: options in any order, `--name=value`, a unique prefix of a
// name, `--` before positionals. A wrong line prints the usage and the error and returns 2.
export function parseArgs(argv: string[]): Args | number {
  const fail = (message: string, command?: string) => {
    warn(`${usage(command)}\nfeedback.ts${command ? ` ${command}` : ""}: error: ${message}`);
    return 2;
  };
  const [command, ...rest] = argv;
  if (command === "-h" || command === "--help") {
    say(usage());
    return 0;
  }
  if (!command) return fail("the following arguments are required: command");
  const spec = COMMANDS[command];
  if (!spec) return fail(`argument command: invalid choice: '${command}' (choose from ${Object.keys(COMMANDS).map((c) => `'${c}'`).join(", ")})`);
  const a: Args = { command };
  for (const o of spec.options) a[o.key] = o.kind === "flag" ? false : o.kind.endsWith("append") ? null : null;
  if (command === "save") a.category = "other";
  const positional: string[] = [];
  const isOption = (word: string) => word.startsWith("-") && word !== "-" && !/^-\d+$|^-\d*\.\d+$/.test(word);
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i];
    if (word === "--") {
      positional.push(...rest.slice(i + 1));
      break;
    }
    if (word === "-h" || word === "--help") {
      say(usage(command));
      return 0;
    }
    if (!isOption(word)) {
      positional.push(word);
      continue;
    }
    const [name, inline] = word.includes("=") ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)] : [word, undefined];
    const matches = spec.options.filter((o) => o.name === name);
    const prefixed = name.startsWith("--") ? spec.options.filter((o) => o.name.startsWith(name)) : [];
    const o = matches[0] ?? (prefixed.length === 1 ? prefixed[0] : undefined);
    if (!o) {
      if (prefixed.length > 1) return fail(`ambiguous option: ${name} could match ${prefixed.map((p) => p.name).join(", ")}`, command);
      return fail(`unrecognized arguments: ${word}`, command);
    }
    if (o.kind === "flag") {
      if (inline !== undefined) return fail(`argument ${o.name}: ignored explicit argument '${inline}'`, command);
      a[o.key] = true;
      continue;
    }
    let value = inline;
    if (value === undefined) {
      if (i + 1 >= rest.length || isOption(rest[i + 1])) return fail(`argument ${o.name}: expected one argument`, command);
      value = rest[++i];
    }
    if (o.choices && !o.choices.includes(value)) {
      return fail(`argument ${o.name}: invalid choice: '${value}' (choose from ${o.choices.map((c) => `'${c}'`).join(", ")})`, command);
    }
    let parsed: string | number = value;
    if (o.kind.startsWith("int")) {
      if (!/^[ \t]*[+-]?\d+(?:_\d+)*[ \t]*$/.test(value)) return fail(`argument ${o.name}: invalid int value: '${value}'`, command);
      parsed = Number(value.replace(/_/g, "").trim());
    }
    if (o.kind.endsWith("append")) (a[o.key] ??= []).push(parsed);
    else a[o.key] = parsed;
  }
  const missing = spec.options.filter((o) => o.required && a[o.key] === null).map((o) => o.name);
  const needed = spec.positionals.filter((p) => !p.many);
  if (positional.length < needed.length) missing.push(...needed.slice(positional.length).map((p) => p.key));
  if (missing.length) return fail(`the following arguments are required: ${missing.join(", ")}`, command);
  const many = spec.positionals.find((p) => p.many);
  if (many) a[many.key] = positional;
  else if (positional.length > needed.length) return fail(`unrecognized arguments: ${positional.slice(needed.length).join(" ")}`, command);
  else needed.forEach((p, i) => (a[p.key] = positional[i]));
  return a;
}

const SAID: Record<string, string> = { save: "NOT SAVED: ", push: "NOT PUSHED: ", pr: "NOT OPENED: ", "edit-issue": "NOT EDITED: " };

export async function main(argv: string[]): Promise<number> {
  // `save`, `push`, `pr` and `edit-issue` answer on stdout and always say when nothing went out, whatever stopped them.
  const said = SAID[argv[0] ?? ""] ?? "";
  const a = parseArgs(argv);
  if (typeof a === "number") {
    if (said && a !== 0) say(`${said}the command line is wrong (the reason is above). Nothing was written and nothing was sent.`);
    return a;
  }
  interrupted = false;
  login = undefined;
  process.on("SIGINT", onInterrupt);
  try {
    if (a.command === "scrub") return cmdScrub(a);
    if (a.command === "mark" && a.applied === a.dismissed) throw new Stop("mark needs --applied or --dismissed (one of them)", 2);
    const run: Record<string, (a: Args) => number | Promise<number>> = {
      save: cmdSave, push: cmdPush, pr: cmdPr, "edit-issue": cmdEditIssue, list: cmdList, mark: cmdMark, check: cmdCheck,
    };
    return await run[a.command](a);
  } catch (error) {
    if (error instanceof Stop || error instanceof ConfigError) {
      (said ? say : warn)(said + error.message);
      return error instanceof Stop ? error.code : 2;
    }
    if (error instanceof Interrupted) {
      if (said) say(`${said}interrupted. Look for a draft with \`list --local\`, and on GitHub, before running it again.`);
      return 130;
    }
    if (!said) throw error;
    const e = error instanceof Error ? error : new Error(String(error));
    say(`${said}the tool failed (${e.name}: ${e.message}). Look for a draft with \`list --local\` before running it again.`);
    return 1;
  } finally {
    process.off("SIGINT", onInterrupt);
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
