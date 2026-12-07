// Tests for feedback.ts: `cd plugins/atlas-compound && bun test skills/feedback`.
//
// Everything runs in a throwaway folder: a throwaway config, invented checkouts, an invented user, a
// stand-in `gh` that records its arguments and can be told to fail, lag or answer wrongly, a `git` that
// records the arguments of a push before the real git runs it, and an insteadOf rule that sends
// `git@github.com:<owner>/<name>.git` to a local bare repository. The real config, the real checkouts and
// the network are never touched. Token-shaped fixtures are put together at run time.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import {
  approval, decodeBlob, LIMIT, MARKER, now, outgoingText, parseEntry, parseEntryText, renderEntry, rewrite, scrub, sentBody, writeNew,
} from "./feedback.ts";

setDefaultTimeout(120_000);

const TOOL = join(import.meta.dir, "feedback.ts");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "feedback-test-")));
const home = join(tmp, "home");
const cfg = join(tmp, "atlas.env");
const store = join(tmp, "gh-state.json");
const fake = join(tmp, "gh");
const shim = join(tmp, "bin");
const pushes = join(tmp, "git-push.log");
const remotes = join(tmp, "remotes");
const gitconfig = join(tmp, "gitconfig");
const market = join(tmp, "market");
const plain = join(tmp, "plain");
const work = join(tmp, "clients", "zenith", "setup", "agents");
const words = join(tmp, "words.txt");
const slug = "example-owner/market";
const feedbackDir = join(market, ".compound/.local/alpha/feedback");
const homePath = "/" + "Users" + "/someone/notes";
const issueMd = join(tmp, "issue.md");
const privateMd = join(tmp, "private.md");
const base = ["save", "--plugin", "alpha", "--body-file", issueMd, "--entry-file", privateMd];
const token = (prefix: string, tail: string) => prefix + tail; // a token-shaped fixture, put together here

const env: Record<string, string> = {
  PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, USER: "tester", LOGNAME: "tester", ATLAS_CONFIG: cfg, ATLAS_COMPOUND_GH: fake,
  FAKE_GH_STATE: store, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1", XDG_STATE_HOME: join(tmp, "state"),
  XDG_CONFIG_HOME: join(tmp, "config"), XDG_CACHE_HOME: join(tmp, "cache"), FAKE_GIT_LOG: pushes, TMPDIR: join(tmp, "t"),
  CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"),
};
const saved: Record<string, string | undefined> = {};

// The stand-in `gh`: state in a JSON file, every call recorded.
const FAKE_GH = String.raw`
import { readFileSync, writeFileSync, writeSync } from "node:fs";
const store = process.env.FAKE_GH_STATE;
const args = process.argv.slice(2);
const command = args.slice(0, 2).join(" ");
if (["issue create", "pr create"].includes(command) && process.env.FAKE_GH_SLOW) Bun.sleepSync(Number(process.env.FAKE_GH_SLOW) * 1000);
const state = JSON.parse(readFileSync(store, "utf8"));
state.calls.push(args);
const done = (code, out = "", err = "") => { writeFileSync(store, JSON.stringify(state)); writeSync(1, out); writeSync(2, err); process.exit(code); };
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
if (state.fail.includes(command)) done(1, "", "fake gh: " + command + " failed\n");
if (command === "auth status") done(state.auth && opt("-h") === "github.com" ? 0 : 1, "", state.auth ? "" : "You are not logged into any GitHub hosts.\n");
if (command === "api user") done(0, (state.login ?? "tester-gh") + "\n");
if (command === "repo view") {
  let answer = JSON.stringify({ visibility: state.visibility, defaultBranchRef: { name: "main" } });
  if (process.env.CLICOLOR_FORCE || process.env.GH_FORCE_TTY) answer = "\x1b[1;38m" + answer + "\x1b[m";
  done(0, answer);
}
const slug = opt("-R") ?? "example-owner/market";
const body = (file) => readFileSync(file, "utf8");
if (command === "issue create") {
  const number = state.issues.length + 1;
  const url = "https://github.com/" + slug + "/issues/" + number;
  state.issues.push({ number, title: opt("--title"), body: body(opt("--body-file")), state: "OPEN", url, repo: slug, author: { login: state.login ?? "tester-gh" } });
  done(0, state.mute_create ? "" : (state.answer || url) + "\n");
}
if (command === "issue list") {
  let found = [...state.issues].reverse().filter((i) => i.repo === slug); // newest first, as gh lists them
  if (opt("--search") !== undefined) { // the search index: it knows a word of the body, and may run behind
    const word = opt("--search").split(" in:body")[0];
    found = found.filter((i) => i.body.includes(word) && !(state.lag ?? []).includes(i.number));
  }
  if (opt("--state", "open") === "open") found = found.filter((i) => i.state === "OPEN");
  const limit = Number(opt("--limit", "30"));
  if (state.flood && found.length) found = Array.from({ length: limit }, (_, n) => ({ ...found[0], number: 1000 + n }));
  done(0, JSON.stringify(found.slice(0, limit)));
}
if (command === "issue edit") {
  const issue = state.issues.find((i) => String(i.number) === args[2] && i.repo === slug);
  if (!issue) done(1, "", "GraphQL: Could not resolve to an issue or pull request\n");
  if (opt("--body-file")) issue.body = body(opt("--body-file"));
  if (opt("--title")) issue.title = opt("--title");
  done(0, issue.url + "\n");
}
if (command === "pr create") {
  const number = 100 + state.prs.length;
  const url = "https://github.com/" + slug + "/pull/" + number;
  state.prs.push({ number, repo: slug, url, title: opt("--title"), base: opt("--base"), head: opt("--head"), body: body(opt("--body-file")) });
  done(0, url + "\n");
}
done(2, "", "fake gh: unknown command\n");
`;

// A `git` that records the arguments of a push, then lets the real git run it (or fails it).
const fakeGit = (real: string) => `#!/bin/sh
for word in "$@"; do
  if [ "$word" = "push" ]; then
    printf '%s\\n' "$*" >> "$FAKE_GIT_LOG"
    if [ -n "$FAKE_GIT_FAIL" ]; then echo "fatal: unable to access 'https://someone:s3cr3t@github.com/x/y.git/'" >&2; exit 1; fi
    break
  fi
done
exec "${real}" "$@"
`;

type Run = { code: number | null; stdout: string; stderr: string };

function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): Run {
  const done = spawnSync(BUN, ["--no-env-file", "--config=/dev/null", TOOL, ...args],
    { cwd: options.cwd ?? work, env: { ...env, ...options.env }, encoding: "utf8" });
  return { code: done.status, stdout: done.stdout, stderr: done.stderr };
}

function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return spawnSync("git", ["-C", folder, "rev-parse", "--verify", "-q", "HEAD"], { env, encoding: "utf8" }).stdout.trim();
}

type GhState = { calls: string[][]; issues: Record<string, any>[]; fail: string[]; auth: boolean; visibility: string; mute_create: boolean;
  login: string; prs: Record<string, any>[]; lag?: number[]; flood?: boolean; answer?: string };

function ghState(changes: Partial<GhState> & { reset?: boolean } = {}): GhState {
  const { reset, ...rest } = changes;
  let state: GhState = { calls: [], issues: [], fail: [], auth: true, visibility: "PRIVATE", mute_create: false, login: "tester-gh", prs: [] };
  if (existsSync(store) && !reset) state = JSON.parse(readFileSync(store, "utf8"));
  Object.assign(state, rest);
  writeFileSync(store, JSON.stringify(state));
  return state;
}

const calls = (kind?: string) => ghState().calls.filter((c) => !kind || c.slice(0, 2).join(" ") === kind);
const codeOf = (out: Run) => [...out.stdout.matchAll(/--public-ok ([0-9a-f]{8})/g)].at(-1)?.[1] ?? null;

function config(machine = "box-a7", ...extra: string[]): void {
  writeFileSync(cfg, `ATLAS_MACHINE=${machine}\n` + [market, plain].map((r) => `ATLAS_COMPOUND_REPO=${r}\n`).join("") + extra.map((l) => `${l}\n`).join(""));
}

const mds = (folder: string) => (existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith(".md")).sort().map((n) => join(folder, n)) : []);

// The entry with a title, wherever its id put it.
function entryOf(title: string, folder = join(feedbackDir, "box-a7")): string {
  const found = mds(folder).filter((p) => parseEntry(p)[0].title === title);
  expect(found).toHaveLength(1);
  return found[0];
}

// Every file and folder under a folder, files with their content, git's own data aside but for its exclude
// file: to show a command wrote nothing, made no folder and added no rule.
function tree(folder: string): Record<string, string | null> {
  const found: Record<string, string | null> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative(folder, path);
      const isDir = statSync(path).isDirectory();
      const parts = rel.split("/");
      if (!parts.includes(".git") || parts.slice(-2).join("/") === "info/exclude") found[rel] = isDir ? null : readFileSync(path, "latin1");
      if (isDir) walk(path);
    }
  };
  walk(folder);
  return found;
}

const fallback = (root: string) => join(tmp, "state/atlas/compound/repos",
  `${basename(root)}-${createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 8)}`);

const rules = (text: string) => [...new Set(scrub([[null, text]]).blocked.map((h) => h.rule))].sort();

beforeAll(() => {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("ATLAS_") || name.startsWith("GIT_") || ["HOME", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"].includes(name)) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  }
  Object.assign(process.env, { HOME: home, ATLAS_CONFIG: cfg, XDG_STATE_HOME: env.XDG_STATE_HOME, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME, CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, CODEX_HOME: env.CODEX_HOME, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1" });
  for (const folder of [home, shim, env.TMPDIR, work, join(market, "plugins/alpha/skills/tidy"), join(market, "plugins/beta/skills/tidy"),
    join(market, ".claude-plugin"), plain]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(tmp, "fake_gh.mjs"), FAKE_GH);
  writeFileSync(fake, `#!/bin/sh\nexec "${BUN}" --no-env-file --config=/dev/null "${tmp}/fake_gh.mjs" "$@"\n`);
  chmodSync(fake, 0o755);
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(shim, "git"), fakeGit(realGit));
  chmodSync(join(shim, "git"), 0o755);
  writeFileSync(gitconfig, "[user]\n\tname = Robin Quill\n\temail = robin@example.invalid\n");
  writeFileSync(join(market, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "m", plugins: [
    { name: "alpha", source: "./plugins/alpha" }, { name: "beta", source: "./plugins/beta" }] }));
  writeFileSync(join(market, ".gitignore"), ".local/\n");
  writeFileSync(join(market, "plugins/alpha/skills/tidy/SKILL.md"), "Sort the list.\n");
  git(market, "init", "-q", "-b", "main");
  git(market, "remote", "add", "origin", "git@github.com:example-owner/market.git");
  git(market, "add", "-A");
  git(market, "commit", "-q", "-m", "init");
  git(plain, "init", "-q", "-b", "main");
  config();
  ghState({ reset: true });
  writeFileSync(words, "# clients\nAcme Rockets\nzeppelin\nZürich Bank\n");
  writeFileSync(issueMd, "## What happened\n\nThe skill sorted the list and dropped the nested items.\n\n"
    + "## What I expected\n\nNested items stay under their parent.\n\n## Where\n\nPlugin `alpha`, skill `tidy`. Category: missing-check.\n");
  writeFileSync(privateMd, `# Sorting drops nested items\n\n## Observation\n\n> it ate my sub-items in ${homePath}/list.md\n\n`
    + `## Session\n\n- Agent: Claude Code\n- Working folder: ${tmp}/clients/zenith\n- Git SHA: abc1234\n- Ran: mysql -p Hunter2-Q7\n`
    + "- Session id: not known\n\n## Analysis\n\nThe step says sort and says nothing about nesting.\n");
});

afterAll(() => {
  spawnSync("git", ["-C", market, "worktree", "prune"], { env });
  rmSync(tmp, { recursive: true, force: true });
  for (const name of ["HOME", "ATLAS_CONFIG", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) delete process.env[name];
  for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value;
});

// --- scrub: every rule that blocks, and a clean text -------------------------------------------

const BLOCKS: [string, string][] = [
  [`see ${homePath}`, "home-path"], ["under /home/dev/x", "home-path"], ["the list is in /users/jdoe/notes", "home-path"],
  ["it lives under /mnt/c" + homePath, "home-path"], ["found in /var/home/jdoe/notes", "home-path"],
  ["kept in ~jdoe/notes", "home-path"], ["open file:///home/jdoe/notes.md", "home-path"],
  ["see C:\\Users\\jdoe\\notes", "home-path"], ['{"path": "C:\\\\Users\\\\jdoe\\\\notes"}', "home-path"], ["see C:/Users/jdoe/notes", "home-path"],
  ["write to someone@corp-mail.io", "email"], ["mail jürgen@bäckerei.de", "email"], ["mail support@anthropic.com", "email"],
  ["token " + token("gh" + "p_", "a1B2".repeat(9)), "secret"], [token("github" + "_pat_", "a1B2_".repeat(6)), "secret"],
  ["token " + token("gl" + "pat-", "abcd1234".repeat(3)), "secret"], [token("s" + "k-", "abcd1234".repeat(4)), "secret"],
  [token("xo" + "xb-", "12345-67890-abcdef"), "secret"], [token("AK" + "IA", "ABCD1234".repeat(2)), "secret"],
  ["key " + token("sk" + "_live_", "abcd1234".repeat(2)), "secret"], ["token " + token("h" + "f_", "abcd1234".repeat(3)), "secret"],
  ["key " + token("nt" + "n_", "abcd1234".repeat(3)), "secret"], ["token " + token("ya" + "29.", "a0AfH6SM".repeat(3)), "secret"],
  ["key " + token("S" + "G.", "abcd1234".repeat(2) + "." + "abcd1234".repeat(3)), "secret"],
  [token("ey" + "JhbGciOiJIUzI1NiJ9.", "eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz"), "secret"],
  ["-----BEGIN OPENSSH PRIV" + "ATE KEY-----", "secret"], ["-----BEGIN PGP MESS" + "AGE-----", "secret"],
  ["run it with --password hunter2", "secret"], ["--db-token=plainword", "secret"],
  ["curl -u demo:blue https://api.example.com", "secret"], ["curl -su 'demo:blue marble' x", "secret"],
  ["Authorization: Bearer abcdefgh12345678", "secret"], ["mysql -u root -phunter2 mydb", "secret"],
  ["sshpass -p hunter2 ssh box", "secret"], ["docker login -u bob -p hunter2", "secret"],
  ["Cookie: sessionid=abcd1234efgh5678ijkl", "secret"], ["passphrase: correct horse battery staple", "secret"],
  ["API_TOKEN=abcd1234efgh", "secret"], ["api_key='abcd1234efgh'", "secret"], ['"apiKey": "AbCdEfGh12345678"', "secret"],
  ["the session_token: s3cr3tValue99 was in the log", "secret"], ["RUN=" + "a1b2c3d4".repeat(3), "secret"],
  ["psql postgres://app:hunter2@db/x", "secret"], ["read https://:pebble!@docs.github.com/guide", "secret"],
  // a field named like a credential, whatever its value looks like
  ['config {"password": "hunter2hunter2"}', "secret"], ['password = "hunter"', "secret"], ["secret=hunter", "secret"],
  ["password: hunter", "secret"], ["  - token: plainword", "secret"], ['{"password": "123456"}', "secret"],
  ["pin_token: '0042'", "secret"], ['password = "${DB_PASSWORD}"', "secret"], ["aws_secret_access_key = wJalrXUtnFEMI", "secret"],
  ["export DB_PASS=hunt", "secret"], ["db-pass: hunter2x", "secret"], ["MYSQL_PWD=hunter2 mysql", "secret"],
  ["gpg --passphrase hunter2 -d f", "secret"], ["mongosh -u bob -p hunter2", "secret"], ["redis-cli -h db -a hunter2", "secret"],
  ["sqlcmd -S db -U sa -P hunter2", "secret"], ["ldapsearch -D cn=admin -w hunter2", "secret"],
  ["ALTER USER bob WITH PASSWORD 'hunter2'", "secret"], ["CREATE USER bob IDENTIFIED BY 'hunter2'", "secret"],
  ["ALTER USER 'bob'@'localhost' WITH PASSWORD 'hunter2'", "secret"], ["CREATE USER \"alice\" WITH PASSWORD 'hunter2';", "secret"],
  ["docker login --password-stdin <<< hunter2", "secret"], ["echo hunter2 | sudo -S apt update", "secret"],
  ["gh secret set NAME <<< hunter2", "secret"], ["setx API_KEY hunter2x", "secret"], ["yarn config set npmAuthToken hunter2x", "secret"],
  ["vault login " + token("hv" + "s.", "a1B2c3D4".repeat(3)), "secret"], ["cargo login " + token("ci" + "o", "a1B2c3D4".repeat(4)), "secret"],
  ["https://hooks.sl" + "ack.com/services/T0A1B2C3/B0B2C3D4/" + "a1B2".repeat(6), "secret"],
  ["https://disc" + "ord.com/api/webhooks/123456789/" + "a1B2-".repeat(6), "secret"],
  ["https://api.telegram.org/bot123456789:" + "AAE-x_9abc".repeat(4) + "/getMe", "secret"],
  ["https://acct.blob.core.windows.net/c/f?sv=2024&sig=" + "a1B2c3D4".repeat(4), "secret"],
];

// What an issue and an eval summary hold in ordinary use.
const PASSES = ["see src/users/model.py and skills/home/SKILL.md", "the route /api/users/42 returns one user",
  "see /docs/home/index.md in the repository", "read https://docs.github.com/en/rest/users/users first",
  "the tool reads ~/.config/atlas/.env", "it took ~3/4 of the time", "install react@18.2.0", "mail user@example.com",
  "clone git@github.com:example-owner/market.git", "Co-Authored-By: Claude <noreply@anthropic.com>",
  "clone ssh://git@github.com/example-owner/market.git", "the key: understanding what the step means",
  "set ATLAS_COMPOUND_LOG=1 to log", '{"key": "category", "sort": "created_at"}', "the token: a short word that names a thing",
  '{"max_tokens": 1024, "token": null}', "password: ${DB_PASSWORD}", "api_key=<your key>", "token = get_token(name)",
  '{"input_tokens": total}', "- Token: the id of the run", '"apiKey": … and TOKEN=…', '{"tokenizer": "bpe"}',
  '{"token": true, "secret": false}', "the secretary: 'a colleague'",
  "docker login --password-stdin -u demo", "sort -u list.txt", "git push -u origin main", "pass --token-file to it",
  "aws_secret_access_key = ${AWS_SECRET}", "--password <your password>", "curl -u https://e.example.com",
  "mysql -u root -p mydb", "mysql -P 3306 -h db", "sshpass -p $SSHPASS ssh box", "docker login -u demo -p $TOKEN",
  "the overpass = true flag", "compass = north", "pwd = os.getcwd()", "self.pwd = path", "Cookie: <name>=<value>",
  "the passphrase: a phrase you pick", "passphrase: ${PASSPHRASE}", "PASS=1",
  "redis-cli -h db -p 6379", "mongosh --port 27017", 'Click Reset password "Confirm new" to finish', "echo $TOKEN | docker login -u demo --password-stdin",
  "gh secret set NAME < key.txt", "git config set core.editor vim", "set -x PATH /usr/bin", "the password field is required",
  "see https://api.example.com/search?q=sorting&page=2", "https://github.com/o/r?tab=readme-ov-file",
  "https://example.com/#/users/42", "https://docs.github.com/x?next=/home/y", "the password is required", "the password is case-sensitive", "the password for the box is required",
  "curl -H 'Content-Type: application/json' https://api.example.com", "az login --use-device-code",
  "printf '%s\\n' \"$PW\" | docker login --password-stdin", "kubectl get secret db -o yaml", "- name: LOG_LEVEL\n  value: debug\n"];

const basic = Buffer.from("bob:" + "Hunter2Pass").toString("base64");

// Credential forms, each blocked wherever it is sent (issue, edit, pull request, push all run scrub).
const CREDENTIALS: [string, string][] = [
  ["a Slack app token", token("xa" + "pp-", "1-A0123456789-1234567890123-" + "a1b2c3d4".repeat(8))],
  ["a PyPI token", token("py" + "pi-", "AgEIcHlwaS5vcmc" + "CJGI3ZjQ5YzA4".repeat(4))],
  ["a Stripe webhook secret", token("wh" + "sec_", "a1B2c3D4".repeat(4))],
  ["a Docker access token", token("dck" + "r_pat_", "a1B2c3D4e5".repeat(3))],
  ["a Docker organization access token", token("dck" + "r_oat_", "a1B2c3D4e5".repeat(3))],
  ["an AWS --secret-string value", "aws secretsmanager create-secret --name db --secret-string Hunter2Pass"],
  ["an AWS CLI secret access key", `aws configure set aws_secret_access_key ${"wJalrXUtnFEMIK7MDENG" + "bPxRfiCYEXAMPLEKEY"}`],
  ["an az login password", "az login --service-principal -u app-id -p Hunter2Pass --tenant t"],
  ["a short X-Api-Key header", 'curl -H "X-Api-Key: abc123" https://api.example.com/v1'],
  ["a curl session cookie", 'curl -b "session=abc123def" https://app.example.com'],
  ["a printf password piped to docker login", "printf '%s' 'Hunter2Pass' | docker login -u bob --password-stdin"],
  ["a numeric JSON password", '{"username": "bob", "password": 482913}'],
  ["a Docker registry auth", `{"auths": {"registry.example.com": {"auth": "${basic}"}}}`],
  ["a password in a sentence", "The password is Hunter2Pass for the staging box."],
  ["a password for a named thing in a sentence", "The password for the staging database is Hunter2Pass."],
  ["a multiline SQL role password", "CREATE ROLE app WITH\n  LOGIN\n  PASSWORD 'Hunter2Pass';"],
  ["a Kubernetes env password", "env:\n  - name: DB_PASSWORD\n    value: Hunter2Pass\n"],
  ["a HAR Authorization header", `{\n  "name": "Authorization",\n  "value": "Basic ${basic}"\n}`],
  ["a HAR cookie", '"cookies": [{"name": "sessionid", "value": "abc123def456"}]'],
  ["a Google access token", token("ya" + "29.", "a0AfB_byC" + "x1Y2z3".repeat(5))],
  ["a Google client secret", token("GOC" + "SPX-", "a1B2c3D4e5".repeat(3))],
  ["a Google refresh token", token("1/" + "/0", "gA1b2C3d4E5f6G7h8I9j0K" + "Lm".repeat(10))],
  ["a package registry token", token("np" + "m_", "a1B2c3D4e5".repeat(4))],
  ["a Notion token", token("nt" + "n_", "1234567890ab".repeat(4))],
  ["a Notion integration secret", token("sec" + "ret_", "a1B2c3D4e5F6".repeat(4))],
  ["a SendGrid key", token("S" + "G.", "a1B2c3D4e5F6g7H8i9J0k1" + "." + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V")],
];

// Personal data in the forms a text carries it.
const PERSONAL: [string, string, string][] = [
  ["a macOS data-volume home path", "see /System/Volumes/Data/Users/fixture/notes.md", "home-path"],
  ["a home path on another volume", "see /Volumes/Backup/Users/fixture/notes.md", "home-path"],
  ["a bare ~name", "ask ~fixture for it", "home-path"],
  ["a home path in a short flag", "cc -I/Users/fixture/include main.c", "home-path"],
  ["a home path in a long flag", "cc --include=/Users/fixture/include main.c", "home-path"],
  ["a home path in a localhost address", "open http://localhost:8000/Users/fixture/site/index.html", "home-path"],
  ["a home path in a dev server address", "open http://localhost:5173/@fs/Users/fixture/app/main.ts", "home-path"],
  ["a %-escaped home path", "%2FUsers%2Ffixture%2Fnotes.md", "home-path"],
  ["a home path in JSON with escaped slashes", '{"file": "\\/Users\\/fixture\\/notes.md"}', "home-path"],
  ["a home path in JSON with \\u escapes", '{"file": "\\u002fhome\\u002ffixture\\u002fnotes.md"}', "home-path"],
  ["a home path with escaped slashes in a pattern", String.raw`match /^\/home\/fixture\// in the log`, "home-path"],
  ["a home path in a JSON file address", '{"url": "file:\\/\\/\\/Users\\/fixture\\/notes.md"}', "home-path"],
  ["a quoted-local-part email", 'write to "first last"@company.com', "email"],
];

describe("scrub", () => {
  test("a clean issue text passes", () => {
    expect(rules(readFileSync(issueMd, "utf8"))).toEqual([]);
  });

  test("each row of the block list blocks", () => {
    for (const [text, rule] of BLOCKS) expect({ text, rules: rules(text) }).toEqual({ text, rules: expect.arrayContaining([rule]) });
  });

  test("ordinary text passes", () => {
    for (const text of PASSES) expect({ text, rules: rules(text) }).toEqual({ text, rules: [] });
  });

  test.each(CREDENTIALS)("%s is blocked", (_, text) => {
    expect(rules(text)).toContain("secret");
  });

  test.each(PERSONAL)("%s is blocked", (_, text, rule) => {
    expect(rules(text)).toContain(rule);
  });

  test("a route pattern with escaped slashes in a doc passes", () => {
    for (const text of [String.raw`Use the regex /^\/users\/[a-z]+$/ to match the HTTP route.`, String.raw`route /^\/home\/\d+$/ and /^\/users\/(\w+)$/`]) {
      expect({ text, rules: rules(text) }).toEqual({ text, rules: [] });
    }
  });

  test("an issue body with a commit hash and links that end in ?tab=readme passes", () => {
    const sha = "9c1e4b7a".repeat(5);
    expect(rules(`The step came in with 3f9a2c1 (commit ${sha}).\n\nSee https://github.com/${slug}?tab=readme and `
      + "https://github.com/other-owner/thing?tab=readme-ov-file for the setup.\n")).toEqual([]);
  });

  test("an eval summary passes", () => {
    const summary = { format: 1, run_id: "2030-03-14-090000-private-ab12", date: "2030-03-14T09:00:00Z", plugin: "alpha", suite: "private",
      harness: "atlas-compound-evals/2", status: "done", complete: true, reps: 1, baseline: "old", primary: "claude",
      versions: { old: { kind: "ref", ref: "origin/main" }, new: { kind: "path", dirty: true } },
      agents: { claude: { cli: "2.1.0", model: "claude-opus-5-5" } },
      cases: { "#1": { claude: { new: { trials: 1, passed: 1, pass_rate: 1.0, scores: {} } } } },
      totals: { claude: { old: { trials: 2, passed: 2, pass_rate: 1.0, errors: 0, cost_usd: 0.02, input_tokens: 20, output_tokens: 4 } } },
      verdicts: [{ agent: "claude", baseline: "old", version: "new", label: "same", wins: 0, losses: 0, ties: 2, p: 1.0, flips: ["#1"],
        gates: { "no errors": true } }], gates: { new: { "no errors": true } } };
    expect(rules(JSON.stringify(summary, null, 2) + "\n")).toEqual([]);
  });

  test("a long line is read whole: a token far into it is blocked, and a 300 KB line scrubs in under 5 s", () => {
    const far = "x ".repeat(40_000) + token("gh" + "p_", "a1B2".repeat(9)) + " y".repeat(3000);
    expect(rules(far)).toEqual(["secret"]);
    expect(rules("x".repeat(9000) + "  password: Kq8vW2mZ")).toEqual(["secret"]);
    const start = performance.now();
    rules("a.".repeat(150_000));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test("the private word list: whole words, any case, any separator, Markdown emphasis or %-escapes", () => {
    config("box-a7", `ATLAS_COMPOUND_SCRUB=${words}`);
    for (const text of ["built for acme  rockets", "built for Acme-Rockets", "built for AcmeRockets", "built for Acme\nRockets last week",
      "> a quote about Acme\n> Rockets", "an account at Zurich Bank", "the Zeppelin-prod setup", "built for **Acme** Rockets",
      "built for _Acme_ *Rockets*", "see [[Acme%20Rockets]]", "https://wiki.example.com/Acme%20Rockets"]) {
      expect({ text, rules: rules(text) }).toEqual({ text, rules: ["word"] });
    }
    expect(rules("a zeppelins fan, and an acme of rockets")).toEqual([]);
    expect(rules(`<!-- ${MARKER}: zeppelin -->\nfine`)).toEqual(["word"]);
    config();
  });

  test("cli scrub: exit 0 when clean, 1 with the line and rule, never the value", () => {
    config("box-a7", `ATLAS_COMPOUND_SCRUB=${words}`);
    expect(run(["scrub", issueMd]).code).toBe(0);
    const dirty = join(tmp, "dirty.md");
    writeFileSync(dirty, `first line\nit lives in ${homePath}\nfor zeppelin\n`);
    const out = run(["scrub", dirty]);
    expect([out.code, out.stdout.includes("line 2"), out.stdout.includes("line 3"), out.stdout.includes("home-path")]).toEqual([1, true, true, true]);
    const values = ["https://demo:blue-marble@example.invalid/item", token("gh" + "p_", "Zq9x".repeat(9)), "password: Kq8vW2mZ",
      `${homePath}/clients.md`, "someone@corp-mail.io", token("AK" + "IA", "QWER1234".repeat(2)), "-----BEGIN RSA PRIV" + "ATE KEY-----",
      "aws_secret_access_key = Tq7Lp2Xn", "zeppelin", "Acme Rockets", `/home/${randomBytes(4).toString("hex")}/x`];
    values.forEach((value, n) => {
      const sample = join(tmp, `sample-${n}.md`);
      writeFileSync(sample, `A first line.\nThe setting was ${value} that day.\n`);
      const res = run(["scrub", sample, "--title", `tidy: about ${value}`]);
      const core = value.replace(/[^A-Za-z0-9]/g, "").slice(-6);
      const all = res.stdout + res.stderr;
      expect([res.code, all.includes(value), all.includes(core), res.stdout.includes("line 2"), res.stdout.includes("title")])
        .toEqual([1, false, false, true, true]);
    });
    config();
  });

  test("a private list that cannot be read stops the check, and save", () => {
    config("box-a7", `ATLAS_COMPOUND_SCRUB=${tmp}/missing.txt`);
    const out = run(["scrub", issueMd]);
    expect([out.code, out.stderr.includes("NOT RUN")]).toEqual([2, true]);
    const saved = run([...base, "--title", "Sorting drops nested items"]);
    expect([saved.code, saved.stdout.includes("NOT SAVED:"), existsSync(feedbackDir), calls()]).toEqual([2, true, false, []]);
    config();
  });

  test("closing keywords: a pull request body closes its own issue with one line, and nothing else", () => {
    const closes = (text: string, numbers = [12]) => [...new Set(scrub([[null, text]], numbers).blocked.map((h) => h.rule))];
    expect(closes("Sort keeps nesting.\n\nCloses #12\n")).toEqual([]);
    expect(closes("Sort keeps nesting (see #9).\n\nCloses #12\n")).toEqual([]);
    expect(closes("Closes #12\nFixes #9\n")).toEqual(["closing"]);
    expect(closes("This closes #12 for good.\n")).toEqual(["closing"]);
    expect(closes("Sort keeps nesting.\n")).toEqual(["closing"]);
    expect(closes("Closes #12\n\nCloses #12\n")).toEqual(["closing"]);
    expect(closes("Closes #12\nFixes other-owner/thing#3\n")).toEqual(["closing"]);
    expect(scrub([["title", "Closes #12"], [null, "Sort keeps nesting.\n"]], [12]).blocked.some((h) => h.why.includes("needs exactly one line"))).toBe(true);
    expect(closes("Keep nested items\n\nFixes #9\n", [])).toEqual(["closing"]);
    expect(closes("Keep nested items (see #9)\n", [])).toEqual([]);
    const commits = join(tmp, "commits.txt");
    writeFileSync(commits, "Keep nested items\n\nResolves #9\n");
    expect([run(["scrub", commits, "--repo", market]).code, run(["scrub", commits, "--repo", market, "--no-closing"]).code]).toEqual([0, 1]);
  });
});

// --- entries -------------------------------------------------------------------------------------

describe("entries", () => {
  test("a line separator in a value stays in that value", () => {
    const meta = { id: "0badc0de", status: "pending", title: "x\u2028status: applied\u2029pr: https://github.com/a/b/pull/1\x85reason: y" };
    expect(parseEntryText(renderEntry(meta, "p", "b"))[0]).toEqual(meta);
  });

  test("an entry the earlier tool wrote reads as it did", () => {
    const text = '---\nid: 1a2b3c4d\nstatus: dismissed\ncreated: 2026-11-30T10:00:00Z\nmachine: box-a7\nplugin: alpha\nrepo: example-owner/market\n'
      + 'category: skipped-step\ntitle: "tidy: drops \\"nested\\" items\\u2028"\nreason: not now\n---\n\n# A title\n\n## Observation\n\n> words\n\n'
      + "## Issue as filed\n\n<!-- issue-body:begin -->\nThe body.\n<!-- issue-body:end -->\n";
    const [meta, privateText, body] = parseEntryText(text);
    expect(meta).toEqual({ id: "1a2b3c4d", status: "dismissed", created: "2026-11-30T10:00:00Z", machine: "box-a7", plugin: "alpha",
      repo: slug, category: "skipped-step", title: 'tidy: drops "nested" items\u2028', reason: "not now" });
    expect([privateText, body]).toEqual(["# A title\n\n## Observation\n\n> words", "The body."]);
    expect(renderEntry(meta, privateText, body)).toBe(text);
  });

  test("a reason is written with a credential redacted", () => {
    const pat = token("gh" + "p_", "Q7w8".repeat(9));
    const text = renderEntry({ id: "0badc0de", status: "dismissed", reason: `fixed by rotating ${pat}` }, "p", "b");
    expect([text.includes(pat), text.includes("[redacted]")]).toEqual([false, true]);
  });

  test("writeNew never writes over an entry, and the file is its owner's alone", () => {
    const spot = join(tmp, "spot");
    mkdirSync(spot);
    writeNew(join(spot, "a.md"), "one\n");
    expect(() => writeNew(join(spot, "a.md"), "two\n")).toThrow();
    expect([readFileSync(join(spot, "a.md"), "utf8"), statSync(join(spot, "a.md")).mode & 0o777]).toEqual(["one\n", 0o600]);
  });

  test("UTF-16 and UTF-8 text with a byte order mark decodes", () => {
    const text = "Windows Registry Editor Version 5.00\r\n\"Password\"=\"Hunter2Pass\"\r\n";
    expect(decodeBlob(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]))).toBe(text);
    const be = Buffer.from(text, "utf16le").swap16();
    expect(decodeBlob(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).toBe(text);
    expect(decodeBlob(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]))).toBe(text);
  });

  test("UTF-32 text with a byte order mark decodes, either byte order", () => {
    const text = "Owner: Zürich 🌊\r\n";
    const le = Buffer.alloc(4 * [...text].length);
    [...text].forEach((c, i) => le.writeUInt32LE(c.codePointAt(0) as number, 4 * i));
    const be = Buffer.from(le).swap32();
    expect([decodeBlob(Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), le])), decodeBlob(Buffer.concat([Buffer.from([0, 0, 0xfe, 0xff]), be]))])
      .toEqual([text, text]);
  });
});

// --- save: both halves -------------------------------------------------------------------------------

const named = (call: string[]) => { // a gh call says where it goes: the repository, or the host for the two that have none
  const kind = call.slice(0, 2).join(" ");
  if (["issue create", "issue view", "issue list", "issue edit", "pr view", "pr create"].includes(kind)) return call.includes("-R") && call[call.indexOf("-R") + 1] === slug;
  if (kind === "repo view") return call[2] === slug;
  return ["auth status -h github.com", "api user -q .login"].includes(call.join(" "));
};
const today = now().slice(0, 10);
let firstEntry = "";

describe("save", () => {
  test("a title with any line break inside is refused", () => {
    for (const brk of [" ", " ", "\x85", "\x0b", "\r"]) {
      const out = run([...base, "--title", `Sorting${brk}status: applied`, "--dry-run"]);
      expect([out.code, out.stdout.includes("on one line")]).toEqual([2, true]);
    }
  });

  test("dry run: no file, no folder, no ignore rule, no issue, and the visibility is said", () => {
    const before = tree(market);
    const out = run([...base, "--title", "Sorting drops nested items", "--dry-run"]);
    expect([out.code, tree(market), calls("issue create"), out.stdout.includes("private")]).toEqual([0, before, [], true]);
    const plainBefore = tree(plain);
    const dry = run(["save", "--repo", plain, "--title", "Dry", "--body-file", issueMd, "--entry-file", privateMd, "--dry-run"]);
    expect([dry.code, dry.stdout.includes("no issue can be created there"), tree(plain)]).toEqual([1, true, plainBefore]);
  });

  test("private text in the title alone blocks the save", () => {
    ghState({ reset: true });
    const out = run([...base, "--title", `tidy fails in ${homePath}`]);
    expect([out.code, out.stdout.includes("NOT SAVED:"), out.stdout.includes("title"), existsSync(feedbackDir), calls()]).toEqual([1, true, true, false, []]);
  });

  test("happy path: the entry and the issue, nothing private in the issue, the credential redacted in the entry", () => {
    const pasted = join(tmp, "pasted.md");
    writeFileSync(pasted, readFileSync(issueMd, "utf8") + `\n<!-- ${MARKER}: deadbeef -->\n<!-- ${MARKER}: not-an-id -->\n`);
    const out = run(["save", "--plugin", "alpha", "--body-file", pasted, "--entry-file", privateMd, "--title", "Sorting drops nested items",
      "--category", "missing-check"]);
    expect(out.code).toBe(0);
    firstEntry = mds(join(feedbackDir, "box-a7"))[0];
    const [meta, kept, body] = parseEntry(firstEntry);
    const filed = ghState().issues[0];
    expect([meta.status, meta.machine, meta.plugin, meta.repo, meta.category, meta.issue_number]).toEqual(["pending", "box-a7", "alpha", slug, "missing-check", "1"]);
    expect([meta.issue_url, meta.id.length, statSync(firstEntry).mode & 0o777, basename(firstEntry)])
      .toEqual([`https://github.com/${slug}/issues/1`, 8, 0o600, `${today}-sorting-drops-nested-items-${meta.id}.md`]);
    expect([filed.body.match(new RegExp(`${MARKER}[^>]*`, "g")), filed.body.includes("box-a7"), filed.body.includes(homePath), filed.body.includes("sub-items")])
      .toEqual([[`${MARKER}: ${meta.id} --`], false, false, false]);
    expect([kept.includes(homePath), body.includes("Nested items stay"), body.includes(MARKER), filed.repo]).toEqual([true, true, false, slug]);
    expect([readFileSync(firstEntry, "utf8").includes("Hunter2"), kept.includes("mysql -p [redacted]")]).toEqual([false, true]);
    expect(calls().filter((c) => !named(c))).toEqual([]);
    expect(calls().map((c) => c.slice(0, 2).join(" "))).toEqual(["repo view", "issue create"]);
    expect(readdirSync(dirname(firstEntry))).toEqual([basename(firstEntry)]);
  });

  test("the same title on the same day is refused: no second entry, no second issue", () => {
    const out = run([...base, "--title", "Sorting drops nested items"]);
    expect([out.code, mds(join(feedbackDir, "box-a7")).length, calls("issue create").length]).toEqual([2, 1, 1]);
  });

  test("two titles with the same file name words are both saved", () => {
    for (const [first, second] of [["タイディが入れ子を落とす", "ソートが日付を壊す"],
      ["tidy drops nested bullets when it sorts a long list", "tidy drops nested bullets when it sorts a long table"]]) {
      expect([run([...base, "--title", first]).code, run([...base, "--title", second]).code]).toEqual([0, 0]);
    }
    expect(mds(join(feedbackDir, "box-a7"))).toHaveLength(5);
  });

  test("a blocked save: no entry, no issue, gh never called", () => {
    ghState({ reset: true });
    const bad = join(tmp, "bad.md");
    writeFileSync(bad, readFileSync(issueMd, "utf8") + `\nSeen in ${homePath}/list.md\n`);
    const out = run(["save", "--plugin", "beta", "--title", "Second problem", "--body-file", bad, "--entry-file", privateMd]);
    expect([out.code, out.stdout.includes("NOT SAVED:"), existsSync(join(market, ".compound/.local/beta")), calls()]).toEqual([1, true, false, []]);
  });

  test("the issue half fails: the draft stays, and --resume finishes it, never twice", () => {
    ghState({ reset: true, fail: ["issue create"] });
    let out = run([...base, "--title", "Create fails"]);
    const draft = entryOf("Create fails");
    expect([out.code, out.stdout.includes("NOT SAVED:"), parseEntry(draft)[0].status, "issue_url" in parseEntry(draft)[0]]).toEqual([1, true, "draft", false]);
    ghState({ fail: ["issue list"] });
    out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("NOT SAVED:"), out.stdout.includes("duplicate"), calls("issue create").slice(1), parseEntry(draft)[0].status])
      .toEqual([1, true, true, [], "draft"]);
    ghState({ fail: [] });
    out = run(["save", "--resume", draft]);
    expect([out.code, parseEntry(draft)[0].status, parseEntry(draft)[0].issue_number, ghState().issues.length]).toEqual([0, "pending", "1", 1]);
    out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("already saved"), ghState().issues.length]).toEqual([0, true, 1]);
  });

  test("--resume on a draft without its observation is refused before any lookup or create", () => {
    ghState({ reset: true, fail: ["issue create"] });
    run([...base, "--title", "No observation"]);
    const draft = entryOf("No observation");
    const [meta, kept, body] = parseEntry(draft);
    rewrite(draft, renderEntry(meta, kept.replace("## Observation", "## Notes"), body));
    ghState({ reset: true });
    const out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("no `## Observation`"), calls("issue list"), calls("issue create"), parseEntry(draft)[0].status])
      .toEqual([1, true, [], [], "draft"]);
    unlinkSync(draft);
  });

  test("a lost answer: --resume finds the issue by its id, also while the search index runs behind", () => {
    ghState({ reset: true, mute_create: true });
    let out = run([...base, "--title", "Lost answer"]);
    const draft = entryOf("Lost answer");
    expect([out.code, out.stdout.includes("NOT SAVED:"), parseEntry(draft)[0].status]).toEqual([1, true, "draft"]);
    ghState({ mute_create: false, lag: [1] });
    out = run(["save", "--resume", draft]);
    expect([out.code, ghState().issues.length, parseEntry(draft)[0].issue_number]).toEqual([0, 1, "1"]);
    expect(calls("issue list").map((c) => c[c.indexOf("--limit") + 1]).slice(-2)).toEqual(["20", "30"]);
    expect(calls("api user")).toHaveLength(1);
  });

  test("a draft whose issue exists is linked with the text the issue has, a credential in it redacted", () => {
    ghState({ reset: true, mute_create: true });
    run([...base, "--title", "Posted already"]);
    const draft = entryOf("Posted already");
    const pat = token("gh" + "p_", "Ed1t".repeat(9));
    const state = ghState({ mute_create: false });
    state.issues[0].body = `Edited on GitHub with ${pat} in it.\n\n<!-- ${MARKER}: ${parseEntry(draft)[0].id} -->\n`;
    writeFileSync(store, JSON.stringify(state));
    const reworded = join(tmp, "reworded.md");
    writeFileSync(reworded, "## What happened\n\nA shorter text the user asked for.\n");
    const out = run(["save", "--resume", draft, "--title", "Another title", "--body-file", reworded]);
    expect([out.code, parseEntry(draft)[0].title, ghState().issues.length]).toEqual([0, "Posted already", 1]);
    expect([readFileSync(draft, "utf8").includes(pat), parseEntry(draft)[2]]).toEqual([false, "Edited on GitHub with [redacted] in it."]);
  });

  test("a repository that is not private waits for the user's OK to exactly that text", () => {
    const reworded = join(tmp, "reworded.md");
    for (const [seen, change] of [["public", { visibility: "PUBLIC" }], ["internal", { visibility: "INTERNAL" }], ["unknown", { fail: ["repo view"] }]] as const) {
      ghState({ reset: true, ...change });
      let out = run([...base, "--title", `Waits when ${seen}`]);
      const draft = entryOf(`Waits when ${seen}`);
      const first = codeOf(out);
      expect([out.code, out.stdout.includes("NOT SAVED: waiting"), Boolean(first), calls("issue create"), parseEntry(draft)[0].status]).toEqual([3, true, true, [], "draft"]);
      let [meta, kept, body] = parseEntry(draft);
      const sent = sentBody(body, meta.id);
      expect([first, splitIn(out.stdout, sent), out.stdout.includes(`<!-- ${MARKER}: ${meta.id} -->`)]).toEqual([approval(slug, `Waits when ${seen}`, sent), true, true]);
      expect([run(["save", "--resume", draft]).code, run(["save", "--resume", draft, "--public-ok", "0000beef"]).code, calls("issue create")]).toEqual([3, 3, []]);
      out = run(["save", "--resume", draft, "--title", `Reworded when ${seen}`, "--body-file", reworded, "--public-ok", first as string]);
      const second = codeOf(out);
      expect([out.code, calls("issue create"), second !== null && second !== first, parseEntry(draft)[0].title]).toEqual([3, [], true, `Reworded when ${seen}`]);
      ghState({ fail: seen === "unknown" ? ["repo view"] : [] });
      out = run(["save", "--resume", draft, "--public-ok", second as string]);
      [meta, kept, body] = parseEntry(draft);
      const filed = ghState().issues.at(-1) as Record<string, string>;
      expect([out.code, calls("issue create").length, meta.status, filed.title]).toEqual([0, 1, "pending", `Reworded when ${seen}`]);
      expect([filed.body.includes("A shorter text"), body.includes("A shorter text"), filed.body.includes("Nested items stay"), kept.includes(homePath)])
        .toEqual([true, true, false, true]);
    }
  });

  test("gh missing, logged out, or a wrong command line: NOT SAVED", () => {
    ghState({ reset: true });
    let out = run([...base, "--title", "No gh at all"], { env: { ATLAS_COMPOUND_GH: join(tmp, "no-such-gh") } });
    expect([out.code, out.stdout.includes("NOT SAVED:"), out.stdout.includes("not installed"), parseEntry(entryOf("No gh at all"))[0].status])
      .toEqual([1, true, true, "draft"]);
    ghState({ reset: true, auth: false, fail: ["repo view"] });
    out = run([...base, "--title", "Logged out"]);
    expect([out.code, out.stdout.includes("not logged in"), calls("issue create")]).toEqual([1, true, []]);
    out = run([...base, "--title", "X", "--category", "bogus"]);
    expect([out.code, out.stdout.includes("NOT SAVED:")]).toEqual([2, true]);
  });
});

function splitIn(stdout: string, sent: string): boolean {
  return sent.split("\n").filter((l, i, all) => i < all.length - 1 || l).every((line) => stdout.includes(`  ${line}`));
}

// --- targets -------------------------------------------------------------------------------------

describe("targets", () => {
  test("unknown plugin, installed copies, a plain folder, a broken config: refused, nothing written, gh never called", () => {
    ghState({ reset: true });
    const cache = join(home, ".claude/plugins/cache/shop/zeta");
    const storeCopy = join(tmp, "agentstore/shop/zeta");
    for (const copy of [cache, storeCopy]) {
      mkdirSync(join(copy, ".claude-plugin"), { recursive: true });
      writeFileSync(join(copy, ".claude-plugin/plugin.json"), '{"name": "zeta"}');
      git(copy, "init", "-q", "-b", "main");
    }
    const files = () => Object.fromEntries(Object.entries(tree(tmp)).filter(([k]) => !["gh-state.json", "atlas.env", "odd.md"].includes(k)));
    const before = files();
    let out = run(["save", "--plugin", "nope", "--title", "X", "--body-file", issueMd, "--entry-file", privateMd]);
    expect([out.code, out.stdout.includes("ATLAS_COMPOUND_REPO"), out.stdout.includes("/atlas-compound:setup")]).toEqual([2, true, true]);
    config("box-a7", `ATLAS_COMPOUND_REPO=${cache}`);
    for (const args of [["--plugin", "zeta"], ["--repo", cache]]) {
      out = run(["save", ...args, "--title", "X", "--body-file", issueMd, "--entry-file", privateMd]);
      expect([out.code, out.stdout.includes("installed copy")]).toEqual([2, true]);
    }
    config("box-a7", `ATLAS_COMPOUND_REPO=${storeCopy}`);
    out = run(["save", "--plugin", "zeta", "--title", "X", "--body-file", issueMd, "--entry-file", privateMd, "--dry-run"]);
    expect(out.code).toBe(1);
    out = run(["save", "--repo", join(tmp, "clients"), "--title", "X", "--body-file", issueMd, "--entry-file", privateMd]);
    expect([out.code, out.stdout.includes("not a git checkout")]).toEqual([2, true]);
    config();
    for (const text of ["---\nstatus: pending\n---\n## Observation\nx\n", "# Title\n\nno sections\n", "# Title\n\n## Observation\n\n> \n\n## Session\n\n- Agent: x\n"]) {
      writeFileSync(join(tmp, "odd.md"), text);
      expect(run(["save", "--plugin", "alpha", "--title", "X", "--body-file", issueMd, "--entry-file", join(tmp, "odd.md")]).code).toBe(2);
    }
    out = run([...base, "--title", "X"], { env: { ATLAS_CONFIG: join(tmp, "clients") } });
    expect([out.code, out.stdout.includes("CONFIG NOT READABLE")]).toEqual([2, true]);
    expect([files(), calls()]).toEqual([before, []]);
  });

  test("a checkout with no ignore rule: the save seals .compound/.local/ and git sees nothing", () => {
    const out = run(["save", "--repo", plain, "--title", "No remote here", "--body-file", issueMd, "--entry-file", privateMd]);
    const draft = entryOf("No remote here", join(plain, ".compound/.local/_repo/feedback/box-a7"));
    const seen = spawnSync("git", ["-C", plain, "status", "--porcelain", "--untracked-files=all"], { env, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    expect([out.code, out.stdout.includes("NOT SAVED:"), parseEntry(draft)[0].status, readFileSync(join(plain, ".compound/.local/.gitignore"), "utf8"), seen, calls()])
      .toEqual([1, true, "draft", "*\n", [], []]);
    writeFileSync(join(plain, ".compound/.local/.gitignore"), "# emptied\n");
    expect(run(["check", "--prepare", plain]).code).toBe(1);
    writeFileSync(join(plain, ".compound/.local/.gitignore"), "*\n");
  });

  test("an entry saved before its checkout was configured: listed, and marked as that checkout's", () => {
    const later = join(tmp, "later");
    mkdirSync(later);
    git(later, "init", "-q", "-b", "main");
    run(["save", "--repo", later, "--title", "Saved before setup", "--body-file", issueMd, "--entry-file", privateMd]);
    const early = entryOf("Saved before setup", join(fallback(later), "_repo/feedback/box-a7"));
    config("box-a7", `ATLAS_COMPOUND_REPO=${later}`);
    const listed = JSON.parse(run(["list", "--json", "--local"]).stdout);
    const paths = listed.repos.filter((r: { path: string }) => r.path === later).flatMap((r: { entries: { path: string }[] }) => r.entries.map((e) => e.path));
    const out = run(["mark", early, "--dismissed", "--reason", "seen"]);
    expect([paths, out.code, parseEntry(early)[0].status]).toEqual([[early], 0, "dismissed"]);
    config();
  });

  test("feedback about no plugin goes to the repository's own folder; an entry's target comes from where it sits", () => {
    const out = run(["save", "--repo", join(market, "plugins"), "--title", "About the repository", "--body-file", issueMd, "--entry-file", privateMd]);
    const own = entryOf("About the repository", join(market, ".compound/.local/_repo/feedback/box-a7"));
    expect([out.code, parseEntry(own)[0].plugin, parseEntry(own)[0].status]).toEqual([0, undefined, "pending"]);
  });

  test("a plugin that two configured checkouts list: the tool asks which one", () => {
    const fork = join(tmp, "fork");
    cpSync(market, fork, { recursive: true, filter: (src) => basename(src) !== ".local" });
    git(fork, "remote", "set-url", "origin", "git@github.com:someone-else/market.git");
    config("box-a7", `ATLAS_COMPOUND_REPO=${fork}`);
    ghState({ reset: true });
    let out = run([...base, "--title", "Which checkout"]);
    expect([out.code, out.stdout.includes(market), out.stdout.includes(fork), out.stdout.includes("--repo"), calls()]).toEqual([2, true, true, true, []]);
    out = run([...base, "--repo", fork, "--title", "Which checkout", "--dry-run"]);
    expect([out.code, out.stdout.includes(`(${fork}/plugins/alpha)`), out.stdout.includes("someone-else/market")]).toEqual([0, true, true]);
    expect(run([...base, "--repo", plain, "--title", "Which checkout"]).code).toBe(2);
    expect(run(["check"]).stdout.includes("2 configured checkouts list the plugin `alpha`")).toBe(true);
    config();
  });
});

// --- mark ----------------------------------------------------------------------------------------

describe("mark", () => {
  test("--applied needs a pull request of the entry's repository; the text is untouched; GitHub is not asked", () => {
    const applied = entryOf("Sorting drops nested items");
    const pr = `https://github.com/${slug}/pull/7`;
    ghState({ reset: true });
    expect(run(["mark", applied, "--applied", "--pr", "https://github.com/other/place/pull/7"]).code).toBe(1);
    expect(run(["mark", applied, "--applied", "--pr", "not-a-link"]).code).toBe(2);
    expect(run(["mark", applied, "--applied"]).code).toBe(2);
    expect(run(["mark", applied]).code).toBe(2);
    const out = run(["mark", applied, "--applied", "--pr", pr]);
    const [meta, kept, body] = parseEntry(applied);
    expect([out.code, meta.status, meta.pr, meta.applied.at(-1), kept.includes(homePath), body.includes("Nested items"), calls()])
      .toEqual([0, "applied", pr, "Z", true, true, []]);
    expect(run(["mark", applied, "--dismissed", "--reason", "x"]).code).toBe(1);
  });

  test("--dismissed needs a reason, and the reason is kept on one line with a credential redacted", () => {
    const waiting = entryOf("No gh at all");
    expect(run(["mark", waiting, "--applied", "--pr", `https://github.com/${slug}/pull/7`]).code).toBe(1);
    expect(run(["mark", waiting, "--dismissed"]).code).toBe(2);
    const pat = token("gh" + "p_", "R3as".repeat(9));
    const out = run(["mark", waiting, "--dismissed", "--reason", `not a problem\nafter all, see ${pat}`]);
    expect([out.code, parseEntry(waiting)[0].status, parseEntry(waiting)[0].reason, readFileSync(waiting, "utf8").includes(pat)])
      .toEqual([0, "dismissed", "not a problem after all, see [redacted]", false]);
  });

  test("a legacy entry, an entry of a checkout that is not configured, and a stray file are refused", () => {
    const legacy = join(market, "plugins/alpha/.claude/learnings/feedback");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "2025-01-01-old.md"), '---\ndate: "2025-01-01 10:00:00"\nstatus: pending\n---\n\n# An old one\n');
    writeFileSync(join(legacy, "2025-01-02-done.md"), "---\nstatus: applied\n---\n\n# A done one\n");
    const old = readFileSync(join(legacy, "2025-01-01-old.md"), "utf8");
    let out = run(["mark", join(legacy, "2025-01-01-old.md"), "--dismissed", "--reason", "x"]);
    expect([out.code, out.stderr.includes("read-only"), readFileSync(join(legacy, "2025-01-01-old.md"), "utf8")]).toEqual([2, true, old]);
    const applied = entryOf("Sorting drops nested items");
    const storeCopy = join(tmp, "agentstore/shop/zeta");
    const inside = join(fallback(storeCopy), "zeta/feedback/box-a7");
    mkdirSync(inside, { recursive: true });
    copyFileSync(applied, join(inside, basename(applied)));
    for (const args of [["save", "--resume", join(inside, basename(applied))], ["mark", join(inside, basename(applied)), "--dismissed", "--reason", "x"]]) {
      out = run(args);
      expect([out.code, /no configured checkout|neither a configured checkout/.test(out.stdout + out.stderr)]).toEqual([2, true]);
    }
    rmSync(fallback(storeCopy), { recursive: true });
    const stray = join(tmp, "stray/feedback/box-a7");
    mkdirSync(stray, { recursive: true });
    copyFileSync(applied, join(stray, basename(applied)));
    out = run(["mark", join(stray, basename(applied)), "--dismissed", "--reason", "x"]);
    expect([out.code, out.stderr.includes("is not a feedback entry")]).toEqual([2, true]);
    rmSync(join(tmp, "stray"), { recursive: true });
  });
});

// --- two machines: one tree copied over the other ------------------------------------------------

const other = join(tmp, "elsewhere/market");
let foreign = "";

describe("two machines", () => {
  test("no entry of another machine collides, same tag or not, and none is changed here", () => {
    cpSync(market, other, { recursive: true, filter: (src) => basename(src) !== ".local" });
    ghState({ reset: true });
    for (const tag of ["tin-can-9", "box-a7"]) { // another machine, and one that picked the same tag as this one
      writeFileSync(cfg, `ATLAS_MACHINE=${tag}\nATLAS_COMPOUND_REPO=${other}\n`);
      expect(run([...base, "--title", "Sorting drops nested items"], { env: { XDG_STATE_HOME: join(tmp, "elsewhere/state") } }).code).toBe(0);
    }
    config();
    const theirs = join(other, ".compound/.local/alpha"), mine = join(market, ".compound/.local/alpha");
    const arriving = Object.keys(tree(theirs)).filter((k) => k.endsWith(".md"));
    expect([arriving.length, arriving.filter((p) => existsSync(join(mine, p)))]).toEqual([2, []]);
    const before = tree(mine);
    cpSync(theirs, mine, { recursive: true });
    const after = tree(mine);
    expect(Object.fromEntries(Object.entries(after).filter(([k]) => k in before))).toEqual(before);
    foreign = mds(join(mine, "feedback/tin-can-9"))[0];
    expect(run(["mark", foreign, "--dismissed", "--reason", "x"]).code).toBe(1);
    expect(run(["save", "--resume", foreign]).code).toBe(2);
  });

  test("an entry with an older file name is read like any other", () => {
    const older = join(feedbackDir, "box-a7", `${today}-an-older-name.md`);
    copyFileSync(entryOf("Create fails"), older);
    expect([parseEntry(older)[0].status, run(["list", "--local"]).stdout.includes(basename(older))]).toEqual(["pending", true]);
    unlinkSync(older);
  });
});

// --- edit-issue: a recovery edit sends the text the user's OK stands for -----------------------

describe("edit-issue", () => {
  test("a blocked text is not sent and not printed; the OK sends exactly the text it stands for", () => {
    const applied = firstEntry;
    ghState({ reset: true, issues: [{ number: 1, title: "Old title", body: "old text", state: "OPEN", repo: slug,
      url: `https://github.com/${slug}/issues/1`, author: { login: "tester-gh" } }] });
    const edit = (...args: string[]) => run(["edit-issue", "--entry", applied, "--issue", "1", ...args]);
    const newer = join(tmp, "edit.md");
    writeFileSync(newer, `Sort keeps nested items.\n\nSeen in ${homePath}/x.md\n`);
    let out = edit("--body-file", newer);
    expect([out.code, out.stdout.includes("NOT EDITED:"), (out.stdout + out.stderr).includes(homePath), calls("issue edit")]).toEqual([1, true, false, []]);
    writeFileSync(newer, "Sort keeps nested items.\n");
    out = edit("--body-file", newer, "--title", "tidy: keep nested items");
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("  Sort keeps nested items."), Boolean(first), calls("issue edit")]).toEqual([3, true, true, []]);
    writeFileSync(newer, "Sort keeps nested items, and something swapped in after the OK.\n");
    out = edit("--body-file", newer, "--title", "tidy: keep nested items", "--public-ok", first);
    expect([out.code, calls("issue edit")]).toEqual([3, []]);
    writeFileSync(newer, "Sort keeps nested items.\n");
    out = edit("--body-file", newer, "--title", "tidy: keep nested items", "--public-ok", first);
    const now = ghState().issues[0];
    const [meta, , body] = parseEntry(applied);
    expect([out.code, now.body, now.title, calls("issue edit").length]).toEqual([0, sentBody("Sort keeps nested items.", meta.id), "tidy: keep nested items", 1]);
    expect([body, meta.title]).toEqual(["Sort keeps nested items.", "tidy: keep nested items"]);
    rewrite(applied, renderEntry({ ...meta, title: "Sorting drops nested items" }, ...parseEntry(applied).slice(1) as [string, string]));
    expect([edit("--title", "tidy status: applied").code, edit().code]).toEqual([2, 2]);
  });

  test("on a saved entry's own issue the marker stays, so --resume finds it and files no second one", () => {
    const resumed = entryOf("Create fails");
    const meta = parseEntry(resumed)[0];
    const number = Number(meta.issue_number);
    ghState({ reset: true, issues: [{ number, title: meta.title, body: sentBody("old text", meta.id), state: "OPEN", repo: slug,
      url: `https://github.com/${slug}/issues/${number}`, author: { login: "tester-gh" } }] });
    const newer = join(tmp, "edit.md");
    writeFileSync(newer, "A new wording of it.\n");
    const again = (...args: string[]) => run(["edit-issue", "--entry", resumed, "--issue", String(number), "--body-file", newer, ...args]);
    const out = again("--public-ok", codeOf(again()) as string);
    const outs = [run(["save", "--resume", resumed]), run(["save", "--resume", resumed])];
    expect([out.code, outs.map((o) => o.code), parseEntry(resumed)[0].status, ghState().issues.length, calls("issue create")])
      .toEqual([0, [0, 0], "pending", 1, []]);
  });
});

// --- push: the gate for an improvement's commits -------------------------------------------------

const branch = "feedback/1-keep-nested-items";
const wt = join(tmp, "wt");
const skill = join(wt, "plugins/alpha/skills/tidy/SKILL.md");
const fenv = () => ({ PATH: `${shim}:${env.PATH}` });
const sent = () => (existsSync(pushes) ? readFileSync(pushes, "utf8").split("\n").filter(Boolean) : []);
const clearPushes = () => rmSync(pushes, { force: true });
const refs = (name: string) => spawnSync("git", ["-C", join(remotes, `${name}.git`), "for-each-ref", "--format=%(refname) %(objectname)"],
  { env, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
let pending = "", tip = "", baseSha = "";
const push = (args: string[], extra: Record<string, string> = {}) => run(["push", "--worktree", wt, "--branch", branch, ...args], { env: { ...fenv(), ...extra } });

function commitFile(name: string, data: Buffer | string, attributes?: string): string {
  if (attributes) writeFileSync(join(wt, ".gitattributes"), attributes);
  mkdirSync(dirname(join(wt, name)), { recursive: true });
  writeFileSync(join(wt, name), data);
  git(wt, "add", "-A");
  return git(wt, "commit", "-q", "-m", "tidy: add a file");
}

describe("push", () => {
  test("to a private repository: that commit, to that branch, at that address, no force, no tag", () => {
    appendFileSync(gitconfig, `[url "${remotes}/"]\n\tinsteadOf = git@github.com:\n`);
    pending = entryOf("Create fails");
    for (const name of ["example-owner/market", "someone-else/fork", "elsewhere/mirror"]) {
      mkdirSync(join(remotes, `${name}.git`), { recursive: true });
      git(join(remotes, `${name}.git`), "init", "-q", "--bare");
    }
    baseSha = git(market, "update-ref", "refs/remotes/origin/main", "main");
    git(market, "worktree", "add", "-q", "-b", branch, wt, "main");
    writeFileSync(skill, "Sort the list and keep nested items under their parent.\n");
    git(wt, "add", "-A");
    tip = git(wt, "commit", "-q", "-m", "tidy: keep nested items when sorting");
    git(wt, "tag", "-a", "v9", "-m", "release notes", tip); // an annotated tag push.followTags would send along
    git(market, "config", "push.followTags", "true");
    git(market, "config", "push.recurseSubmodules", "on-demand");
    ghState({ reset: true });
    git(market, "push", "-q", "--no-follow-tags", join(remotes, "example-owner/market.git"), "main:refs/heads/main");
    const out = push(["--entry", pending]);
    expect([out.code, sent(), refs("example-owner/market").map((r) => r.split(" ")[0]).sort()]).toEqual([0,
      [`--no-optional-locks -C ${wt} push --no-follow-tags --recurse-submodules=no -- origin ${tip}:refs/heads/${branch}`],
      [`refs/heads/${branch}`, "refs/heads/main"]]);
    expect([refs("example-owner/market"), refs("someone-else/fork"), refs("elsewhere/mirror")])
      .toEqual([[`refs/heads/${branch} ${tip}`, `refs/heads/main ${baseSha}`], [], []]);
    expect([out.stdout.includes("for issue #1"), out.stdout.includes(`pushed: ${branch} to ${slug} (1 commit(s)`)]).toEqual([true, true]);
    expect(calls().filter((c) => !named(c))).toEqual([]);
  });

  test("--repo --issue without an entry, and a GIT_DIR of the caller's shell changes nothing", () => {
    clearPushes();
    let out = push(["--repo", market, "--issue", "44"]);
    expect([out.code, out.stdout.includes("for issue #44"), sent().length]).toEqual([0, true, 1]);
    clearPushes();
    out = push(["--entry", pending], { GIT_DIR: join(plain, ".git"), GIT_WORK_TREE: plain });
    expect([out.code, sent().length]).toEqual([0, 1]);
    clearPushes();
  });

  test("what stops a push before anything is sent", () => {
    let out = run(["push", "--worktree", market, "--branch", "main", "--entry", pending], { env: fenv() });
    expect([out.code, out.stdout.includes("NOT PUSHED:"), out.stdout.includes("is the default branch"), sent()]).toEqual([2, true, true, []]);
    out = run(["push", "--worktree", wt, "--branch", "feedback/other", "--entry", pending], { env: fenv() });
    expect([out.code, out.stdout.includes("not on `feedback/other`"), sent()]).toEqual([2, true, []]);
    out = run(["push", "--worktree", plain, "--branch", "main", "--repo", market], { env: fenv() });
    expect([out.code, out.stdout.includes("is not a work tree of"), sent()]).toEqual([2, true, []]);
    expect([push([]).code, push(["--entry", pending, "--repo", market]).code, sent()]).toEqual([2, 2, []]);
    ghState({ fail: ["repo view"] });
    expect([push(["--entry", pending]).code, sent()]).toEqual([1, []]);
    ghState({ fail: [] });
    out = push(["--entry", pending], { FAKE_GIT_FAIL: "1" });
    expect([out.code, out.stdout.includes("NOT PUSHED:"), out.stdout.includes("s3cr3t")]).toEqual([1, true, false]);
    clearPushes();
  });

  test("a push goes only to the address origin fetches from", () => {
    const rules = join(tmp, "push-rules");
    const cases: [string, () => void][] = [
      ["a pushurl of its own", () => git(market, "config", "remote.origin.pushurl", "git@github.com:someone-else/fork.git")],
      ["a second url", () => git(market, "config", "--add", "remote.origin.url", "git@github.com:elsewhere/mirror.git")],
      ["a pushInsteadOf rule", () => writeFileSync(rules, readFileSync(gitconfig, "utf8") + `[url "${remotes}/elsewhere/mirror.git"]\n\tpushInsteadOf = git@github.com:example-owner/market.git\n`)],
    ];
    try {
      for (const [label, change] of cases) {
        change();
        const out = push(["--entry", pending], { GIT_CONFIG_GLOBAL: existsSync(rules) ? rules : gitconfig });
        expect({ label, result: [out.code, out.stdout.includes("NOT PUSHED:"), out.stdout.includes("get-url"), sent(), refs("someone-else/fork"), refs("elsewhere/mirror")] })
          .toEqual({ label, result: [2, true, true, [], [], []] });
        spawnSync("git", ["-C", market, "config", "--unset-all", "remote.origin.pushurl"], { env });
        git(market, "config", "--replace-all", "remote.origin.url", "git@github.com:example-owner/market.git");
        rmSync(rules, { force: true });
      }
      git(market, "config", "remote.origin.pushurl", "git@github.com:example-owner/market.git");
      expect([push(["--entry", pending]).code, sent().length]).toEqual([0, 1]);
    } finally {
      spawnSync("git", ["-C", market, "config", "--unset-all", "remote.origin.pushurl"], { env });
      git(market, "config", "--replace-all", "remote.origin.url", "git@github.com:example-owner/market.git");
      rmSync(rules, { force: true });
      clearPushes();
    }
  });

  test("several entries go to one repository", () => {
    const twin = join(tmp, "elsewhere/twin"); // a second checkout of the same repository, configured too
    cpSync(other, twin, { recursive: true });
    const theirs = mds(join(other, ".compound/.local/alpha/feedback/box-a7"))[0];
    const elsewhere = join(twin, ".compound/.local/alpha/feedback/box-a7", basename(theirs));
    config("box-a7", `ATLAS_COMPOUND_REPO=${twin}`);
    const out = push(["--entry", pending, "--entry", elsewhere]);
    expect([out.code, out.stdout.includes("one text goes to one repository"), sent()]).toEqual([2, true, []]);
    const sample = join(tmp, "sample.md");
    writeFileSync(sample, "Seen on tin-can-9 once.\n");
    expect([run(["scrub", sample, "--entry", foreign, "--entry", pending]).code, run(["scrub", sample, "--entry", pending, "--entry", elsewhere]).code]).toEqual([0, 2]);
    config();
  });

  test("every commit to be sent is checked, each on its own", () => {
    writeFileSync(skill, `Sort the list.\n\nExample: ${homePath}/list.md\n`);
    git(wt, "commit", "-q", "-am", "tidy: add an example");
    writeFileSync(skill, "Sort the list and keep nested items under their parent.\n\nExample: a shopping list.\n");
    git(wt, "commit", "-q", "-am", "tidy: a neutral example");
    let out = push(["--entry", pending]);
    expect([out.code, out.stdout.includes("home-path"), out.stdout.includes("NOT PUSHED:"), sent()]).toEqual([1, true, true, []]);
    out = run(["push", "--worktree", join(wt, "plugins"), "--branch", branch, "--entry", pending], { env: fenv() });
    expect([out.code, out.stdout.includes("home-path"), sent()]).toEqual([1, true, []]);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("a private word anywhere a push sends stops it, and the output never repeats it", () => {
    const mergeResolution = (name = "merge.md", lead = Buffer.alloc(0)) => () => {
      git(wt, "checkout", "-q", "-b", "side");
      commitFile(name, Buffer.concat([lead, Buffer.from("side\n")]));
      git(wt, "checkout", "-q", branch);
      commitFile(name, Buffer.concat([lead, Buffer.from("ours\n")]));
      spawnSync("git", ["-C", wt, "merge", "-q", "side"], { env });
      writeFileSync(join(wt, name), Buffer.concat([lead, Buffer.from("zeppelin\n")]));
      git(wt, "add", "-A");
      git(wt, "commit", "-q", "--no-edit");
      git(wt, "branch", "-q", "-D", "side");
    };
    const utf16 = (text: string, bom: number[]) => Buffer.concat([Buffer.from(bom), Buffer.from(text, "utf16le")]);
    const utf32 = (text: string, little: boolean) => {
      const data = Buffer.alloc(4 * (text.length + 1));
      [0xfeff, ...[...text].map((c) => c.codePointAt(0) as number)].forEach((c, i) => (little ? data.writeUInt32LE(c, 4 * i) : data.writeUInt32BE(c, 4 * i)));
      return data;
    };
    const changes: [string, () => unknown][] = [
      ["a commit message", () => git(wt, "commit", "-q", "--allow-empty", "-m", "tidy: more\n\nfor zeppelin")],
      ["a file name", () => commitFile("zeppelin-notes.md", "x\n")],
      ["a file name git would quote", () => commitFile("zürich-bank.md", "x\n")],
      ["an added line", () => commitFile("notes.md", "plain\nzeppelin\n")],
      ["a file git reads as binary", () => commitFile("blob.dat", Buffer.from("\0\nzeppelin\n"))],
      ["a file marked -diff", () => commitFile("cfg.txt", "zeppelin\n", "cfg.txt -diff\n")],
      ["a merge resolution", mergeResolution()],
      ["a merge resolution of a binary file", mergeResolution("merge.dat", Buffer.from("\0"))],
      ["a UTF-16 registry export", () => commitFile("settings.reg", utf16("Windows Registry Editor Version 5.00\r\n\r\n\"Owner\"=\"zeppelin\"\r\n", [0xff, 0xfe]))],
      ["a UTF-8 file with a byte order mark", () => commitFile("notes.txt", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("zeppelin: yes\n")]))],
      ["a UTF-32 file", () => commitFile("owner.txt", utf32("Owner: zeppelin\r\n", true))],
      ["a UTF-32 big-endian file", () => commitFile("owner.txt", utf32("Owner: zeppelin\r\n", false))],
      ["the author's name", () => git(wt, "-c", "user.name=Zeppelin Fan", "commit", "-q", "--allow-empty", "-m", "tidy: more")],
      ["a GitHub no-reply identity", () => git(wt, "-c", "user.email=12345+Acme-Rockets@users.noreply.github.com", "commit", "-q", "--allow-empty", "-m", "tidy: more")],
    ];
    for (const [label, change] of changes) {
      config("box-a7", `ATLAS_COMPOUND_SCRUB=${words}`);
      change();
      const out = push(["--entry", pending]);
      expect({ label, result: [out.code, out.stdout.includes("word"), /zeppelin|acme/.test(out.stdout.toLowerCase()), sent()] })
        .toEqual({ label, result: [1, true, false, []] });
      git(wt, "reset", "-q", "--hard", tip);
    }
    config();
  });

  test("a UTF-16 registry export with a password and an email is blocked", () => {
    const text = "Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\Demo]\r\n\"Password\"=\"Hunter2Pass\"\r\n\"Mail\"=\"someone@corp-mail.io\"\r\n";
    commitFile("demo.reg", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));
    const out = push(["--entry", pending]);
    expect([out.code, out.stdout.includes("secret"), out.stdout.includes("email"), sent()]).toEqual([1, true, true, []]);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("the author's and committer's email are checked, and the message names the identity to change", () => {
    git(wt, "-c", "user.email=robin.quill@corp-mail.io", "commit", "-q", "--allow-empty", "-m", "tidy: more");
    let out = push(["--entry", pending]);
    expect([out.code, /author +email/.test(out.stdout), /committer +email/.test(out.stdout), out.stdout.includes("user.email"),
      out.stdout.includes("corp-mail"), sent()]).toEqual([1, true, true, true, false, []]);
    git(wt, "reset", "-q", "--hard", tip);
    git(wt, "-c", "user.email=12345+robin@users.noreply.github.com", "commit", "-q", "--allow-empty", "-m", "tidy: more");
    clearPushes();
    out = push(["--entry", pending]);
    expect([out.code, sent().length]).toEqual([0, 1]);
    clearPushes();
    git(join(remotes, "example-owner/market.git"), "update-ref", `refs/heads/${branch}`, tip);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("a merge of the base adds nothing to check; added lines keep one that starts with ++", async () => {
    const based = spawnSync("git", ["-C", wt, "rev-parse", "refs/remotes/origin/main"], { env, encoding: "utf8" }).stdout.trim();
    git(wt, "checkout", "-q", "-b", "upstream");
    const upstream = commitFile("fixture.md", "zeppelin\n");
    git(wt, "update-ref", "refs/remotes/origin/main", upstream);
    git(wt, "checkout", "-q", branch);
    commitFile("notes.md", "plain\n");
    git(wt, "merge", "-q", "--no-edit", "upstream");
    const merged = await outgoingText(wt, "main", git(wt, "rev-parse", "HEAD"));
    expect(merged?.map((c) => [c.names, c.added])).toEqual([[[], []], [["notes.md"], ["plain"]], [[], []]].slice(-2) as never);
    git(wt, "update-ref", "refs/remotes/origin/main", based);
    git(wt, "branch", "-q", "-D", "upstream");
    git(wt, "reset", "-q", "--hard", tip);
    const plus = commitFile("counter.c", "int n;\n++counter;\n+++ b/x\n--- a/x\n");
    const last = (await outgoingText(wt, "main", plus))?.at(-1);
    expect([last?.names, last?.added]).toEqual([["counter.c"], ["int n;", "++counter;", "+++ b/x", "--- a/x"]]);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("a lockfile checksum and a `max_tokens: 1024` line pass; a private name in the branch name stops it", () => {
    commitFile("uv.lock", `[[package]]\nname = "tidy"\nsdist = { hash = "sha256:${"3b5e07c1".repeat(8)}" }\n`);
    commitFile("settings.yaml", "model: claude-opus-5-5\nmax_tokens: 1024\n");
    let out = push(["--entry", pending]);
    expect([out.code, sent().length]).toEqual([0, 1]);
    clearPushes();
    git(join(remotes, "example-owner/market.git"), "update-ref", `refs/heads/${branch}`, tip);
    git(wt, "reset", "-q", "--hard", tip);
    config("box-a7", `ATLAS_COMPOUND_SCRUB=${words}`);
    git(wt, "branch", "-m", "feedback/2-zeppelin-list");
    out = run(["push", "--worktree", wt, "--branch", "feedback/2-zeppelin-list", "--entry", pending], { env: fenv() });
    git(wt, "branch", "-m", branch);
    expect([out.code, /branch\s+word\s+\(/.test(out.stdout), sent()]).toEqual([1, true, []]);
    config();
  });

  test("a token, a password and a home folder are blocked in a commit message, a file, an issue title and body, and never printed", () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const pat = token("gh" + "p_", Array.from(randomBytes(36), (b) => alphabet[b % alphabet.length]).join(""));
    const password = "Kq8" + randomBytes(6).toString("hex");
    const folder = `/Users/${randomBytes(5).toString("hex")}`; // an invented home folder, whatever HOME is here
    const echoes = (out: Run, value: string) => (out.stdout + out.stderr).toLowerCase().includes(value.toLowerCase());
    for (const [value, phrase] of [[pat, `token ${pat} here`], [password, `password: ${password}`], [folder, `read ${folder}/notes.md first`]]) {
      git(wt, "reset", "-q", "--hard", tip);
      git(wt, "commit", "-q", "--allow-empty", "-m", "tidy: a note", "-m", phrase);
      let out = push(["--entry", pending]);
      expect([out.code, sent(), echoes(out, value)]).toEqual([1, [], false]);
      git(wt, "reset", "-q", "--hard", tip);
      commitFile("notes.md", `db:\n  ${phrase}\n`);
      out = push(["--entry", pending]);
      expect({ phrase, result: [out.code, sent(), echoes(out, value)], out: out.code === 1 ? "" : out.stdout }).toEqual({ phrase, result: [1, [], false], out: "" });
      const titleOut = run([...base, "--title", `tidy: ${phrase}`, "--dry-run"]);
      const body = join(tmp, "fuzz-issue.md");
      writeFileSync(body, readFileSync(issueMd, "utf8") + "\n" + phrase + "\n");
      const bodyOut = run(["save", "--plugin", "alpha", "--body-file", body, "--entry-file", privateMd, "--title", "Fuzz body", "--dry-run"]);
      expect([titleOut.code, echoes(titleOut, value), bodyOut.code, echoes(bodyOut, value), calls("issue create")]).toEqual([1, false, 1, false, []]);
    }
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("the OK to a push stands for the issues it names", () => {
    ghState({ reset: true, visibility: "PUBLIC" });
    try {
      const first = codeOf(push(["--repo", market, "--issue", "11"])) as string;
      const out = push(["--repo", market, "--issue", "22", "--public-ok", first]);
      expect([Boolean(first), out.code, out.stdout.includes("for issue #22"), ![null, first].includes(codeOf(out)), sent()]).toEqual([true, 3, true, true, []]);
    } finally {
      clearPushes();
      ghState({ reset: true });
    }
  });

  test("a repository that is not private waits for the user's OK to exactly these commits", () => {
    ghState({ reset: true, visibility: "PUBLIC" });
    let out = push(["--entry", pending]);
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("NOT PUSHED: waiting"), out.stdout.includes("committer t <t@example.invalid>"),
      out.stdout.includes("plugins/alpha/skills/tidy/SKILL.md"), Boolean(first), sent()]).toEqual([3, true, true, true, true, []]);
    expect(out.stdout.includes("    +Sort the list and keep nested items under their parent.")).toBe(true);
    expect([push(["--entry", pending, "--public-ok", "0000beef"]).code, sent()]).toEqual([3, []]);
    writeFileSync(skill, "Sort the list, keep nested items under their parent, and keep the order of equal items.\n");
    const later = git(wt, "commit", "-q", "-am", "tidy: keep the order of equal items", "-m", "Equal items stay in the order they came in.");
    out = push(["--entry", pending, "--public-ok", first]);
    expect([out.code, sent(), ![null, first].includes(codeOf(out))]).toEqual([3, [], true]);
    expect(out.stdout.includes("    Equal items stay in the order they came in.")).toBe(true);
    out = push(["--entry", pending, "--public-ok", codeOf(out) as string]);
    expect([out.code, sent().map((line) => line.split(" ").at(-1)), refs("example-owner/market")])
      .toEqual([0, [`${later}:refs/heads/${branch}`], [`refs/heads/${branch} ${later}`, `refs/heads/main ${baseSha}`]]);
    clearPushes();
  });
});

// --- pr: the gate for the pull request ------------------------------------------------------------

describe("pr", () => {
  const body = join(tmp, "pr.md");
  const opened = () => calls("pr create");
  const openPr = (args: string[], extra: Record<string, string> = {}) =>
    run(["pr", "--worktree", wt, "--base", "main", "--head", branch, ...args], { env: extra });

  test("--preview prints the text and the code pr waits for, and opens nothing", () => {
    writeFileSync(body, "Sorting keeps nested items under their parent.\n\nCloses #1\n");
    ghState({ reset: true });
    let out = openPr(["--entry", pending, "--title", "tidy: keep nested items", "--body-file", body, "--preview"]);
    const shown = codeOf(out);
    expect([out.code, out.stdout.includes("preview: nothing was opened"), out.stdout.includes("Closes #1"), Boolean(shown), opened()]).toEqual([0, true, true, true, []]);
    ghState({ reset: true, visibility: "PUBLIC" });
    out = openPr(["--entry", pending, "--title", "tidy: keep nested items", "--body-file", body]);
    expect([codeOf(out), opened()]).toEqual([shown, []]);
  });

  test("in a private repository: that base, head, title and body, sent from the tool's own copy", () => {
    ghState({ reset: true });
    const out = openPr(["--entry", pending, "--title", "tidy: keep nested items", "--body-file", body]);
    const made = opened();
    expect([out.code, out.stdout.includes(`opened: https://github.com/${slug}/pull/`), made.length]).toEqual([0, true, 1]);
    const at = (flag: string) => made[0][made[0].indexOf(flag) + 1];
    expect([at("--base"), at("--head"), at("--title"), ghState().prs.at(-1)?.body, at("--body-file") !== body])
      .toEqual(["main", branch, "tidy: keep nested items", readFileSync(body, "utf8"), true]);
    expect(calls().filter((c) => !named(c))).toEqual([]);
  });

  test("a private name in --head or --base is refused before gh is called", () => {
    ghState({ reset: true });
    config("box-a7", `ATLAS_COMPOUND_SCRUB=${words}`);
    for (const ref of ["--head", "--base"]) {
      const out = run(["pr", "--worktree", wt, "--base", "main", "--head", branch, ref, "feedback/1-zeppelin-notes", "--entry", pending,
        "--title", "tidy: keep nested items", "--body-file", body]);
      expect([out.code, out.stdout.includes("NOT OPENED:"), out.stdout.includes("word"), out.stdout.includes("zeppelin"), calls()]).toEqual([1, true, true, false, []]);
    }
    config();
  });

  test("an entry and an issue without an entry here, in one pull request, and the body closes both", () => {
    ghState({ reset: true });
    writeFileSync(join(tmp, "pr-two.md"), "Sorting keeps nested items.\n\nCloses #1\nCloses #44\n");
    let out = openPr(["--entry", pending, "--issue", "44", "--title", "tidy: keep nested items", "--body-file", join(tmp, "pr-two.md")]);
    expect([out.code, out.stdout.includes("closing #1, #44"), opened().length]).toEqual([0, true, 1]);
    out = openPr(["--entry", pending, "--issue", "44", "--title", "tidy: keep nested items", "--body-file", body]);
    expect([out.code, opened().length]).toEqual([1, 1]);
  });

  test("a missing or extra closing keyword and a path inside a marker-shaped comment are refused", () => {
    ghState({ reset: true });
    for (const [text, title] of [["Sorting keeps nested items.\n", "tidy: keep nested items"], ["Closes #1\n\nAlso fixes #9\n", "tidy: keep nested items"],
      [readFileSync(body, "utf8"), `tidy <!-- ${MARKER}: ${homePath} -->`], [`Closes #1\n\n<!-- ${MARKER}: ${homePath} -->\n`, "tidy: keep nested items"]]) {
      writeFileSync(join(tmp, "pr-bad.md"), text);
      const out = openPr(["--entry", pending, "--title", title, "--body-file", join(tmp, "pr-bad.md")]);
      expect([out.code, out.stdout.includes("NOT OPENED:"), opened()]).toEqual([1, true, []]);
    }
    expect([openPr(["--title", "x", "--body-file", body]).code, openPr(["--repo", market, "--title", "x", "--body-file", body]).code, opened()]).toEqual([2, 2, []]);
  });

  test("in a public repository: waits, and the code of what was shown opens it", () => {
    ghState({ reset: true, visibility: "PUBLIC" });
    const args = (title: string, ...more: string[]) => ["--repo", market, "--issue", "1", "--title", title, "--body-file", body, ...more];
    let out = openPr(args("tidy: keep nested items"));
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("NOT OPENED: waiting"), out.stdout.includes("Closes #1"), Boolean(first), opened()]).toEqual([3, true, true, true, []]);
    writeFileSync(body, "Sorting keeps nested items under their parent, now in a few more words.\n\nCloses #1\n");
    out = openPr(args("tidy: keep nested items", "--public-ok", first));
    const second = codeOf(out) as string;
    expect([out.code, opened(), ![null, first].includes(second)]).toEqual([3, [], true]);
    expect([openPr(args("tidy: keep nested items now", "--public-ok", second)).code, opened()]).toEqual([3, []]);
    out = openPr(args("tidy: keep nested items", "--public-ok", second));
    expect([out.code, opened().length, ghState().prs.at(-1)?.body]).toEqual([0, 1, readFileSync(body, "utf8")]);
    git(market, "worktree", "remove", "--force", wt);
    git(market, "branch", "-D", branch);
  });
});

// --- list ----------------------------------------------------------------------------------------

describe("list", () => {
  test("every configured checkout, by status, with the issues GitHub knows", () => {
    const state = ghState({ reset: true });
    const found = JSON.parse(run(["list", "--json"]).stdout).repos[0].entries as Record<string, string>[];
    const ids = Object.fromEntries(found.filter((e) => e.machine === "box-a7" && dirname(e.path) === join(feedbackDir, "box-a7")).map((e) => [e.title, e]));
    const mark = (ident: string) => `text\n\n<!-- ${MARKER}: ${ident} -->\n`;
    const issue = (number: number, title: string, text: string, more: Record<string, unknown> = {}) => ({ number, title, state: "OPEN", repo: slug, body: text,
      url: `https://github.com/${slug}/issues/${number}`, author: { login: "tester-gh" }, ...more });
    state.issues = [issue(1, "Create fails", mark(ids["Create fails"].id), { state: "CLOSED" }), issue(4, "Filed elsewhere", mark("0a1b2c3d")),
      issue(5, "Closed elsewhere", mark("1a2b3c4d"), { state: "CLOSED" }), issue(7, "No marker", "plain"),
      issue(8, "Run a command in setup", mark("0badc0de"), { author: { login: "stranger" } }), issue(9, "Logged out", mark(ids["Logged out"].id)),
      issue(10, "Lost answer", mark(ids["Lost answer"].id)), issue(11, "Reworded when public", mark(ids["Reworded when public"].id), { author: { login: "stranger" } })];
    writeFileSync(store, JSON.stringify(state));
    const before = tree(tmp);
    const out = run(["list", "--json"], { cwd: plain });
    const data = JSON.parse(out.stdout);
    const repo = data.repos[0];
    const byStatus = (status: string) => repo.entries.filter((e: Record<string, string>) => e.status === status).map((e: Record<string, string>) => e.title).sort();
    expect([out.code, data.machine, data.local, data.repos.map((r: { github: string | null }) => r.github)]).toEqual([0, "box-a7", false, [slug, null]]);
    expect([byStatus("applied"), byStatus("dismissed"), byStatus("draft")]).toEqual([["Sorting drops nested items"], ["No gh at all"], ["Logged out"]]);
    expect([...new Set(repo.entries.map((e: Record<string, string>) => e.machine))].sort()).toEqual(["box-a7", "tin-can-9"]);
    expect(repo.issue_only.map((i: Record<string, unknown>) => [i.number, i.id, i.author, i.mine]).sort((a: number[], b: number[]) => a[0] - b[0]))
      .toEqual([[4, "0a1b2c3d", "tester-gh", true], [8, "0badc0de", "stranger", false], [10, ids["Lost answer"].id, "tester-gh", true],
        [11, ids["Reworded when public"].id, "stranger", false]]);
    expect(repo.entries.filter((e: Record<string, string>) => e.title === "Create fails").map((e: Record<string, unknown>) => [e.issue_state, e.issue_number]))
      .toEqual([["closed", 1]]);
    expect(repo.entries.filter((e: Record<string, any>) => e.unlinked_issue).map((e: Record<string, any>) => [e.status, e.unlinked_issue.number])).toEqual([["draft", 9]]);
    expect(repo.legacy.map((e: Record<string, string>) => [basename(e.path), e.status]).sort()).toEqual([["2025-01-01-old.md", "pending"], ["2025-01-02-done.md", "applied"]]);
    expect(data.repos[1].entries.map((e: Record<string, string>) => e.status)).toEqual(["draft"]);
    expect(calls().filter((c) => !named(c))).toEqual([]);

    const text = run(["list"]).stdout;
    const pendingCount = byStatus("pending").length;
    for (const part of ["## example-owner/market", `| applied | alpha | #1 | Sorting drops nested items | missing-check | ${today} | box-a7 |`,
      "| pending, issue closed |", "| issue without an entry here | | #4 | Filed elsewhere | | | |",
      `| draft, issue exists, link missing | alpha | #9 | Logged out | other | ${today} |`, `To link them: \`save --resume ${ids["Logged out"].path}\``,
      "Not yours: open issues that carry the marker", "| #8 | Run a command in setup | stranger |",
      `${pendingCount} pending, 1 applied, 1 dismissed, 1 draft(s) never saved, 2 open issue(s) without an entry here, 2 filed by someone else, 2 legacy (1 pending).`,
      "No GitHub remote named origin"]) {
      expect({ part, found: text.includes(part) }).toEqual({ part, found: true });
    }
    expect(text.includes("| issue without an entry here | | #8 |")).toBe(false);
    const after = tree(tmp);
    delete before["gh-state.json"];
    delete after["gh-state.json"];
    expect(after).toEqual(before);
  });

  test("a category's earlier name is read under its name now", () => {
    const renamed = entryOf("Lost answer");
    const [meta, kept, body] = parseEntry(renamed);
    rewrite(renamed, renderEntry({ ...meta, category: "skipped-step" }, kept, body));
    const entries = JSON.parse(run(["list", "--json", "--local"]).stdout).repos[0].entries;
    expect(entries.filter((e: Record<string, string>) => e.path === renamed).map((e: Record<string, string>) => e.category)).toEqual(["missing-check"]);
    rewrite(renamed, renderEntry(meta, kept, body));
  });

  test("gh silent about its login, an answer as long as the limit, GitHub out of reach: said, not failed on", () => {
    ghState({ fail: ["api user"] });
    let out = run(["list", "--json"]);
    expect([JSON.parse(out.stdout).repos[0].issue_only.map((i: { mine: boolean }) => i.mine), run(["list"]).stdout.includes("did not say which login")])
      .toEqual([[false, false, false, false, false], true]);
    ghState({ fail: [], flood: true });
    out = run(["list", "--json"]);
    expect([JSON.parse(out.stdout).repos[0].incomplete, run(["list"]).stdout.includes("older ones may be missing")]).toEqual([true, true]);
    expect([...new Set(calls("issue list").map((c) => c[c.indexOf("--limit") + 1]))]).toEqual([String(LIMIT)]);
    ghState({ flood: false, fail: ["issue list"] });
    out = run(["list"]);
    expect([out.code, out.stdout.includes("GitHub could not be reached")]).toEqual([0, true]);
  });

  test("--local asks GitHub nothing; a file that is not UTF-8 is counted; the current repository is listed and nothing is written there", () => {
    ghState({ reset: true });
    let out = run(["list", "--json", "--local"]);
    const data = JSON.parse(out.stdout);
    expect([out.code, data.local, data.repos[0].entries.length > 10, data.repos[0].issue_only, run(["list", "--local"]).stdout.includes("GitHub was not asked"), calls()])
      .toEqual([0, true, true, [], true, []]);
    writeFileSync(join(feedbackDir, "box-a7/broken.md"), Buffer.from("---\nstatus: pending\n---\n\xff\xfe not text\n", "latin1"));
    out = run(["list", "--local"]);
    expect([out.code, out.stdout.includes("1 file(s) under feedback/ could not be read as entries.")]).toEqual([0, true]);
    unlinkSync(join(feedbackDir, "box-a7/broken.md"));
    const lonely = join(tmp, "lonely");
    mkdirSync(lonely);
    git(lonely, "init", "-q", "-b", "main");
    out = run(["list", "--json"], { cwd: lonely });
    const last = JSON.parse(out.stdout).repos.at(-1);
    expect([last.path, last.configured, readdirSync(lonely)]).toEqual([lonely, false, [".git"]]);
  });
});

// --- check: what setup reads -----------------------------------------------------------------------

describe("check", () => {
  const lonely = join(tmp, "lonely");

  test("without --candidates: the configured checkouts; with them, a local marketplace and a linked worktree", () => {
    mkdirSync(join(lonely, ".claude-plugin"));
    writeFileSync(join(lonely, ".claude-plugin/plugin.json"), '{"name": "lonely-one"}');
    mkdirSync(join(home, ".claude/plugins"), { recursive: true });
    writeFileSync(join(home, ".claude/plugins/known_marketplaces.json"), JSON.stringify({
      "local-one": { source: { source: "directory", path: lonely }, installLocation: join(home, "x") },
      "remote-one": { source: { source: "github", repo: "o/r" }, installLocation: join(home, "y") } }));
    const side = join(tmp, "market-side");
    git(market, "worktree", "add", "-q", "-b", "side", side);
    ghState({ reset: true, visibility: "PUBLIC" });
    const bare = run(["check"], { cwd: lonely }).stdout;
    expect([bare.includes("candidates"), bare.includes(lonely), bare.includes(`- ${market}\n  plugins: alpha, beta`)]).toEqual([false, false, true]);
    expect(calls("auth status")).toEqual([["auth", "status", "-h", "github.com"]]);
    ghState({ visibility: "PRIVATE" });
    for (const name of ["CLICOLOR_FORCE", "GH_FORCE_TTY"]) expect(run(["check"], { cwd: lonely, env: { [name]: "1" } }).stdout.includes(`GitHub: ${slug}, private`)).toBe(true);
    ghState({ visibility: "PUBLIC" });
    const out = run(["check", "--candidates", side], { cwd: tmp });
    for (const part of ["gh: installed and logged in to github.com", "machine: box-a7 (ATLAS_MACHINE)", `- ${market}\n  plugins: alpha, beta`,
      `GitHub: ${slug}, public (feedback shows the text and waits`, `- ${lonely} (a local marketplace your Claude Code knows)`,
      `a linked worktree of ${market}`, "lonely-one: no .compound/ yet", "not pinned: the state folder",
      `private data: ${market}/.compound/.local/ (in the checkout, kept out of git by its own .gitignore)`]) {
      expect({ part, found: out.stdout.includes(part) }).toEqual({ part, found: true });
    }
    expect([out.code, out.stdout.includes(join(home, "y")), existsSync(join(lonely, ".compound"))]).toEqual([0, false, false]);
  });

  test("without --prepare nothing is written, the machine tag included", () => {
    const empty = join(tmp, "empty-home");
    mkdirSync(empty);
    const scratch = { HOME: empty, XDG_STATE_HOME: join(empty, "state"), ATLAS_CONFIG: join(empty, "atlas.env") };
    const out = run(["check"], { cwd: tmp, env: scratch });
    const list = run(["list", "--json", "--local"], { cwd: tmp, env: scratch });
    expect([out.code, out.stdout.includes("machine: not made yet ("), JSON.parse(list.stdout).machine, readdirSync(empty)]).toEqual([0, true, null, []]);
  });

  test("--prepare touches what it is given and nothing else", () => {
    const data = join(tmp, "data");
    config("box-a7", `ATLAS_COMPOUND_REPO=${lonely}`, `ATLAS_COMPOUND_DATA=${data}`);
    let out = run(["check", "--prepare"], { cwd: tmp });
    expect([out.code, existsSync(data), existsSync(join(lonely, ".compound"))]).toEqual([2, false, false]);
    out = run(["check", "--prepare", data], { cwd: tmp });
    expect([out.code, out.stdout.includes(`data folder: ${data} (pinned by ATLAS_COMPOUND_DATA, ready)`), statSync(data).isDirectory(), existsSync(join(lonely, ".compound"))])
      .toEqual([0, true, true, false]);
    out = run(["check", "--prepare", lonely], { cwd: lonely, env: { XDG_STATE_HOME: join(lonely, "state") } });
    expect([out.code, out.stdout.includes("private data: NOT PREPARED"), existsSync(join(lonely, "state")), existsSync(join(lonely, ".compound"))])
      .toEqual([1, true, false, false]);
    out = run(["check", "--prepare", lonely], { cwd: tmp });
    const status = spawnSync("git", ["-C", lonely, "status", "--porcelain"], { env, encoding: "utf8" }).stdout;
    expect([out.code, out.stdout.includes("lonely-one: .compound/README.md written: commit it"), readdirSync(join(lonely, ".compound")), status.includes("?? .compound/")])
      .toEqual([0, true, ["README.md"], true]);
    out = run(["check", "--prepare", lonely], { cwd: tmp });
    expect([out.code, out.stdout.includes("lonely-one: .compound/README.md there")]).toEqual([0, true]);
    expect(run(["check"], { cwd: tmp }).stdout.includes("lonely-one: .compound/README.md there")).toBe(true);
    out = run(["check", "--prepare", join(tmp, "clients")], { cwd: tmp });
    expect([out.code, out.stdout.includes("NOT PREPARED: neither a configured checkout nor the data folder")]).toEqual([1, true]);
    config();
  });

  test("gh logged out or missing, a configured folder that is no checkout, a line that names nothing", () => {
    ghState({ reset: true, auth: false });
    expect(run(["check"], { cwd: tmp }).stdout.includes("installed, not logged in")).toBe(true);
    mkdirSync(join(tmp, "no-checkout"));
    config("box-a7", `ATLAS_COMPOUND_REPO=${join(tmp, "no-checkout")}`);
    let out = run(["check"], { cwd: tmp });
    expect([out.code, out.stdout.includes("NOT A CHECKOUT")]).toEqual([1, true]);
    config("box-a7", `ATLAS_COMPOUND_REPO=${join(tmp, "no-checkout")}`, `ATLAS_COMPOUND_REPO=${lonely}`, `ATLAS_COMPOUND_REPO=${join(tmp, "gone")}`);
    out = run(["check", "--prepare", lonely], { cwd: tmp });
    expect([out.code, out.stdout.includes("NOT A CHECKOUT"), out.stdout.includes("MISSING")]).toEqual([0, true, true]);
    config();
    expect(run(["check"], { cwd: tmp, env: { ATLAS_COMPOUND_GH: join(tmp, "no-such-gh") } }).stdout.includes("gh: not installed")).toBe(true);
  });
});
