// Tests for feedback.ts: `cd plugins/atlas-compound && bun test skills/feedback`.
//
// Everything runs in a throwaway folder: a throwaway config, invented checkouts, an invented user, a
// stand-in `gh` that records its arguments and can be told to fail, lag or answer wrongly, a `git` that
// records the arguments of a push before the real git runs it, and an insteadOf rule that sends
// `git@github.com:<owner>/<name>.git` to a local bare repository. Token-shaped fixtures are put together at run time.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { approval, MARKER, now, parseEntry, parseEntryText, renderEntry, scrub, sentBody, writeNew } from "./feedback.ts";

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
const lonely = join(tmp, "lonely");
const work = join(tmp, "clients", "zenith", "setup", "agents");
const words = join(tmp, "words.txt");
const slug = "example-owner/market";
const feedbackDir = join(market, ".compound/.local/alpha/feedback");
const homePath = "/" + "Users" + "/someone/notes";
const issueMd = join(tmp, "issue.md");
const privateMd = join(tmp, "private.md");
const base = ["save", "--plugin", "alpha", "--body-file", issueMd, "--entry-file", privateMd];
const token = (prefix: string, tail: string) => prefix + tail; // a token-shaped fixture, put together here
const today = now().slice(0, 10);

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
const state = JSON.parse(readFileSync(store, "utf8"));
state.calls.push(args);
const done = (code, out = "", err = "") => { writeFileSync(store, JSON.stringify(state)); writeSync(1, out); writeSync(2, err); process.exit(code); };
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
if (state.fail.includes(command)) done(1, "", "fake gh: " + command + " failed\n");
if (command === "auth status") done(state.auth && opt("-h") === "github.com" ? 0 : 1, "", state.auth ? "" : "You are not logged into any GitHub hosts.\n");
if (command === "api user") done(0, (state.login ?? "tester-gh") + "\n");
if (command === "repo view") done(0, JSON.stringify({ visibility: state.visibility, defaultBranchRef: { name: "main" } }));
const slug = opt("-R") ?? "example-owner/market";
const body = (file) => readFileSync(file, "utf8");
if (command === "issue create") {
  const number = state.issues.length + 1;
  const url = "https://github.com/" + slug + "/issues/" + number;
  state.issues.push({ number, title: opt("--title"), body: body(opt("--body-file")), state: "OPEN", url, repo: slug, author: { login: state.login ?? "tester-gh" } });
  done(0, state.mute_create ? "" : url + "\n");
}
if (command === "issue list") {
  let found = [...state.issues].reverse().filter((i) => i.repo === slug); // newest first, as gh lists them
  if (opt("--search") !== undefined) { // the search index: it knows a word of the body, and may run behind
    const word = opt("--search").split(" in:body")[0];
    found = found.filter((i) => i.body.includes(word) && !(state.lag ?? []).includes(i.number));
  }
  if (opt("--state", "open") === "open") found = found.filter((i) => i.state === "OPEN");
  done(0, JSON.stringify(found.slice(0, Number(opt("--limit", "30")))));
}
if (command === "issue edit") {
  const issue = state.issues.find((i) => String(i.number) === args[2] && i.repo === slug);
  if (!issue) done(1, "", "GraphQL: Could not resolve to an issue or pull request\n");
  if (opt("--body-file")) issue.body = body(opt("--body-file"));
  if (opt("--title")) issue.title = opt("--title");
  done(0, issue.url + "\n");
}
if (command === "pr create") {
  const url = "https://github.com/" + slug + "/pull/" + (100 + state.prs.length);
  state.prs.push({ repo: slug, url, title: opt("--title"), base: opt("--base"), head: opt("--head"), body: body(opt("--body-file")) });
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
  const done = spawnSync(BUN, ["--no-env-file", "--config=/dev/null", TOOL, ...args], { cwd: options.cwd ?? work, env: { ...env, ...options.env }, encoding: "utf8" });
  return { code: done.status, stdout: done.stdout, stderr: done.stderr };
}

function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return spawnSync("git", ["-C", folder, "rev-parse", "--verify", "-q", "HEAD"], { env, encoding: "utf8" }).stdout.trim();
}

type GhState = { calls: string[][]; issues: Record<string, any>[]; fail: string[]; auth: boolean; visibility: string; mute_create: boolean;
  login: string; prs: Record<string, any>[]; lag?: number[] };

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
const config = (...extra: string[]) =>
  writeFileSync(cfg, "ATLAS_MACHINE=box-a7\n" + [market, plain].map((r) => `ATLAS_COMPOUND_REPO=${r}\n`).join("") + extra.map((l) => `${l}\n`).join(""));
const restore = () => { config(); ghState({ reset: true }); }; // after a test that changes either, pass or fail
const mds = (folder: string) => (existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith(".md")).sort().map((n) => join(folder, n)) : []);
const rules = (text: string) => [...new Set(scrub([[null, text]]).blocked.map((h) => h.rule))].sort();
const issue = (number: number, title: string, body: string, more: Record<string, unknown> = {}) =>
  ({ number, title, body, state: "OPEN", repo: slug, url: `https://github.com/${slug}/issues/${number}`, author: { login: "tester-gh" }, ...more });

// The entry with a title, wherever its id put it.
function entryOf(title: string, folder = join(feedbackDir, "box-a7")): string {
  const found = mds(folder).filter((p) => parseEntry(p)[0].title === title);
  expect(found).toHaveLength(1);
  return found[0];
}

// Every file and folder under a folder, files with their content, git's own data aside: to show a command wrote nothing.
function tree(folder: string): Record<string, string | null> {
  const found: Record<string, string | null> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const isDir = statSync(path).isDirectory();
      if (!relative(folder, path).split("/").includes(".git")) found[relative(folder, path)] = isDir ? null : readFileSync(path, "latin1");
      if (isDir) walk(path);
    }
  };
  walk(folder);
  delete found["gh-state.json"];
  return found;
}

// Each gh call names where it goes: the repository, or the host for the two that have none.
const named = (call: string[]) => {
  const kind = call.slice(0, 2).join(" ");
  if (kind === "repo view") return call[2] === slug;
  if (["auth status", "api user"].includes(kind)) return ["auth status -h github.com", "api user -q .login"].includes(call.join(" "));
  return call.includes("-R") && call[call.indexOf("-R") + 1] === slug;
};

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
  writeFileSync(join(shim, "git"), fakeGit(spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim()));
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
    + `## Session\n\n- Agent: Claude Code\n- Working folder: ${tmp}/clients/zenith\n- Ran: mysql -p Hunter2-Q7\n\n## Analysis\n\nThe step says sort and says nothing about nesting.\n`);
});

afterAll(() => {
  spawnSync("git", ["-C", market, "worktree", "prune"], { env });
  rmSync(tmp, { recursive: true, force: true });
  for (const name of ["HOME", "ATLAS_CONFIG", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) delete process.env[name];
  for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value;
});

// --- scrub ----------------------------------------------------------------------------------------

const basic = Buffer.from("bob:" + "Hunter2Pass").toString("base64");

// What the outward check blocks wherever a text is sent (issue, edit, pull request, push): [text, rule].
const BLOCKED: [string, string][] = [
  // home folders that name a user
  [`see ${homePath}`, "home-path"], ["under /home/dev/x", "home-path"], ["the list is in /users/jdoe/notes", "home-path"],
  ["see /System/Volumes/Data/Users/fixture/notes.md", "home-path"], ["see /Volumes/Backup/Users/fixture/notes.md", "home-path"],
  ["it lives under /mnt/c" + homePath, "home-path"], ["found in /var/home/jdoe/notes", "home-path"], ["ask ~fixture for it", "home-path"],
  ["kept in ~jdoe/notes", "home-path"], ["open file:///home/jdoe/notes.md", "home-path"], ["see C:\\Users\\jdoe\\notes", "home-path"],
  ['{"path": "C:\\\\Users\\\\jdoe\\\\notes"}', "home-path"], ["see C:/Users/jdoe/notes", "home-path"], ["cc -I/Users/fixture/include main.c", "home-path"],
  ["cc --include=/Users/fixture/include main.c", "home-path"], ["open http://localhost:8000/Users/fixture/site/index.html", "home-path"],
  ["open http://localhost:5173/@fs/Users/fixture/app/main.ts", "home-path"], ['{"path": "\\/home\\/jdoe\\/notes"}', "home-path"],
  ['{"path": "\\u002fUsers\\u002fjdoe\\u002fnotes"}', "home-path"], ["open file:%2F%2F%2Fhome%2Fjdoe%2Fnotes.md", "home-path"],
  ["open vscode://file/Users/jdoe/app/main.ts:12", "home-path"], ["open file://localhost/Users/jdoe/notes.md", "home-path"],
  ["https://sentry.example.com/issues/1?file=/Users/jdoe/app/main.ts", "home-path"], ["https://example.com/open?path=%2FUsers%2Fjdoe%2Fapp", "home-path"],
  ["https://docs.github.com/x?next=/home/jdoe", "home-path"],
  ["https://example.com/login?next=http%3A%2F%2Flocalhost%3A3000%2FUsers%2Fjdoe%2Fproject", "home-path"],
  ["https://example.com/login?next=http://127.0.0.1:8080/home/jdoe/x", "home-path"],
  ["https://example.com/login?next=http://localhost:3000/open?file=%2FUsers%2Fjdoe%2Fproject", "home-path"],
  ["https://example.com/login?next=https%3A%2F%2Fapp.example.com%2Foauth%3Fredirect_uri%3Dhttp%253A%252F%252Flocalhost%252FUsers%252Fjdoe", "home-path"],
  // email addresses
  ["write to someone@corp-mail.io", "email"], ["mail jürgen@bäckerei.de", "email"], ["mail support@anthropic.com", "email"],
  ['write to "first last"@company.com', "email"], ["https://example.com/signup?email=someone%40corp-mail.io", "email"],
  // tokens and keys
  ["token " + token("gh" + "p_", "a1B2".repeat(9)), "secret"], [token("github" + "_pat_", "a1B2_".repeat(6)), "secret"],
  ["token " + token("gl" + "pat-", "abcd1234".repeat(3)), "secret"], [token("s" + "k-", "abcd1234".repeat(4)), "secret"],
  [token("xo" + "xb-", "12345-67890-abcdef"), "secret"], [token("AK" + "IA", "ABCD1234".repeat(2)), "secret"],
  ["key " + token("sk" + "_live_", "abcd1234".repeat(2)), "secret"], ["token " + token("h" + "f_", "abcd1234".repeat(3)), "secret"],
  ["key " + token("nt" + "n_", "abcd1234".repeat(3)), "secret"], ["token " + token("ya" + "29.", "a0AfH6SM".repeat(3)), "secret"],
  ["key " + token("S" + "G.", "abcd1234".repeat(2) + "." + "abcd1234".repeat(3)), "secret"],
  [token("ey" + "JhbGciOiJIUzI1NiJ9.", "eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz"), "secret"],
  ["-----BEGIN OPENSSH PRIV" + "ATE KEY-----", "secret"], ["-----BEGIN PGP MESS" + "AGE-----", "secret"],
  [token("xa" + "pp-", "1-A0123456789-1234567890123-" + "a1b2c3d4".repeat(8)), "secret"],
  [token("py" + "pi-", "AgEIcHlwaS5vcmc" + "CJGI3ZjQ5YzA4".repeat(4)), "secret"], [token("wh" + "sec_", "a1B2c3D4".repeat(4)), "secret"],
  [token("dck" + "r_pat_", "a1B2c3D4e5".repeat(3)), "secret"], [token("dck" + "r_oat_", "a1B2c3D4e5".repeat(3)), "secret"],
  [token("GOC" + "SPX-", "a1B2c3D4e5".repeat(3)), "secret"], [token("1/" + "/0", "gA1b2C3d4E5f6G7h8I9j0K" + "Lm".repeat(10)), "secret"],
  [token("np" + "m_", "a1B2c3D4e5".repeat(4)), "secret"], [token("sec" + "ret_", "a1B2c3D4e5F6".repeat(4)), "secret"],
  ["vault login " + token("hv" + "s.", "a1B2c3D4".repeat(3)), "secret"], ["cargo login " + token("ci" + "o", "a1B2c3D4".repeat(4)), "secret"],
  ["https://hooks.sl" + "ack.com/services/T0A1B2C3/B0B2C3D4/" + "a1B2".repeat(6), "secret"],
  ["https://disc" + "ord.com/api/webhooks/123456789/" + "a1B2-".repeat(6), "secret"],
  ["https://api.telegram.org/bot123456789:" + "AAE-x_9abc".repeat(4) + "/getMe", "secret"],
  ["https://acct.blob.core.windows.net/c/f?sv=2024&sig=" + "a1B2c3D4".repeat(4), "secret"],
  // passwords given to commands, headers and cookies
  ["run it with --password hunter2", "secret"], ["--db-token=plainword", "secret"], ["curl -u demo:blue https://api.example.com", "secret"],
  ["curl -su 'demo:blue marble' x", "secret"], ["Authorization: Bearer abcdefgh12345678", "secret"], ["mysql -u root -phunter2 mydb", "secret"],
  ["sshpass -p hunter2 ssh box", "secret"], ["docker login -u bob -p hunter2", "secret"], ["gpg --passphrase hunter2 -d f", "secret"],
  ["mongosh -u bob -p hunter2", "secret"], ["redis-cli -h db -a hunter2", "secret"], ["sqlcmd -S db -U sa -P hunter2", "secret"],
  ["ldapsearch -D cn=admin -w hunter2", "secret"], ["az login --service-principal -u app-id -p Hunter2Pass --tenant t", "secret"],
  ["aws secretsmanager create-secret --name db --secret-string Hunter2Pass", "secret"],
  [`aws configure set aws_secret_access_key ${"wJalrXUtnFEMIK7MDENG" + "bPxRfiCYEXAMPLEKEY"}`, "secret"],
  ["docker login --password-stdin <<< hunter2", "secret"], ["echo hunter2 | sudo -S apt update", "secret"], ["gh secret set NAME <<< hunter2", "secret"],
  ["printf '%s' 'Hunter2Pass' | docker login -u bob --password-stdin", "secret"], ["setx API_KEY hunter2x", "secret"],
  ["yarn config set npmAuthToken hunter2x", "secret"], ["Cookie: sessionid=abcd1234efgh5678ijkl", "secret"],
  ['curl -b "session=abc123def" https://app.example.com', "secret"], ['curl -H "X-Api-Key: abc123" https://api.example.com/v1', "secret"],
  ["psql postgres://app:hunter2@db/x", "secret"], ["read https://:pebble!@docs.github.com/guide", "secret"],
  ["ALTER USER bob WITH PASSWORD 'hunter2'", "secret"], ["CREATE USER bob IDENTIFIED BY 'hunter2'", "secret"],
  ["ALTER USER 'bob'@'localhost' WITH PASSWORD 'hunter2'", "secret"], ["CREATE ROLE app WITH\n  LOGIN\n  PASSWORD 'Hunter2Pass';", "secret"],
  // fields named like a credential, whatever the value looks like, and passwords in a sentence
  ["passphrase: correct horse battery staple", "secret"], ["API_TOKEN=abcd1234efgh", "secret"], ["api_key='abcd1234efgh'", "secret"],
  ['"apiKey": "AbCdEfGh12345678"', "secret"], ["the session_token: s3cr3tValue99 was in the log", "secret"], ["RUN=" + "a1b2c3d4".repeat(3), "secret"],
  ['config {"password": "hunter2hunter2"}', "secret"], ['password = "hunter"', "secret"], ["secret=hunter", "secret"], ["password: hunter", "secret"],
  ["  - token: plainword", "secret"], ['{"password": "123456"}', "secret"], ['{"username": "bob", "password": 482913}', "secret"],
  ["pin_token: '0042'", "secret"], ['password = "${DB_PASSWORD}"', "secret"], ["aws_secret_access_key = wJalrXUtnFEMI", "secret"],
  ["export DB_PASS=hunt", "secret"], ["db-pass: hunter2x", "secret"], ["MYSQL_PWD=hunter2 mysql", "secret"],
  [`{"auths": {"registry.example.com": {"auth": "${basic}"}}}`, "secret"], ["The password is Hunter2Pass for the staging box.", "secret"],
  ["The password for the staging database is Hunter2Pass.", "secret"], ["env:\n  - name: DB_PASSWORD\n    value: Hunter2Pass\n", "secret"],
  [`{\n  "name": "Authorization",\n  "value": "Basic ${basic}"\n}`, "secret"], ['"cookies": [{"name": "sessionid", "value": "abc123def456"}]', "secret"],
  // credentials the shared redaction rules find
  ["Authorization: ApiKey " + "a1B2c3D4e5F6".repeat(3) + "==", "secret"], [`{"headers": {"Authorization": "Basic ${basic}"}}`, "secret"],
  ['{"Cookie": "session=4f2a9c1e7b"}', "secret"], ["curl -x http://proxy.example.com:3128 -U bob:Pr0xyPass9 https://example.com", "secret"],
  ["curl -E client.pem:Cert9Pass https://example.com", "secret"], ["curl --cert client.pem:Cert9Pass https://example.com", "secret"],
  ["curl -u :Hunter2Pass https://example.com", "secret"], ["gh secret set API_KEY --body Hunter2Pass", "secret"],
  ["machine api.example.com login bob password Hunter2Pass", "secret"], ['db.createUser({user: "bob", pwd: "Hunter2Pass", roles: []})', "secret"],
  ["The password is now Hunter2Pass.", "secret"], ["podman login -u bob -p Hunter2Pass quay.io", "secret"],
  ['{"Type": "SecureString", "Value": "Hunter2Pass"}', "secret"], [`fetch(u, {headers: [["Authorization", "Basic ${basic}"]]})`, "secret"],
  [`{"crv": "P-256", "d": "${"a1B2c3D4e5".repeat(4)}", "kty": "EC"}`, "secret"], ["https://app.example.com/callback?code=4a1B2c3D4e5&state=xyz", "secret"],
  [`{\n  "kty": "EC",\n  "crv": "P-256",\n  "x": "f83OJ3D2",\n  "d": "${"a1B2c3D4e5".repeat(4)}"\n}`, "secret"],
  ["podman login -u bob \\\n  -p Hunter2Pass quay.io", "secret"], ["The password is now set to Hunter2Pass.", "secret"],
  ["Type: SecureString\nValue: " + "a1".repeat(20), "secret"], [`{"Type": "SecureString", "Value": "${"a1".repeat(20)}"}`, "secret"],
];

// What an issue holds in ordinary use.
const PASSES = ["see src/users/model.py and skills/home/SKILL.md", "the route /api/users/42 returns one user",
  "see /docs/home/index.md in the repository", "read https://docs.github.com/en/rest/users/users first", "the tool reads ~/.config/atlas/.env",
  "it took ~3/4 of the time", "install react@18.2.0", "mail user@example.com", "clone git@github.com:example-owner/market.git",
  "Co-Authored-By: Claude <noreply@anthropic.com>", "the key: understanding what the step means", '{"key": "category", "sort": "created_at"}',
  '{"max_tokens": 1024, "token": null}', "password: ${DB_PASSWORD}", "api_key=<your key>", "token = get_token(name)", '{"input_tokens": total}',
  '"apiKey": … and TOKEN=…', '{"token": true, "secret": false}', "the secretary: 'a colleague'", "docker login --password-stdin -u demo",
  "sort -u list.txt", "git push -u origin main", "aws_secret_access_key = ${AWS_SECRET}", "--password <your password>", "mysql -u root -p mydb",
  "sshpass -p $SSHPASS ssh box", "the overpass = true flag", "pwd = os.getcwd()", "Cookie: <name>=<value>", "PASS=1", "redis-cli -h db -p 6379",
  "echo $TOKEN | docker login -u demo --password-stdin", "gh secret set NAME < key.txt", "the password field is required",
  "the password for the box is required", "https://github.com/o/r?tab=readme-ov-file",
  "curl -H 'Content-Type: application/json' https://api.example.com", "kubectl get secret db -o yaml", "- name: LOG_LEVEL\n  value: debug\n",
  String.raw`Use the regex /^\/users\/[a-z]+$/ to match the HTTP route.`, `The step came in with 3f9a2c1 (commit ${"9c1e4b7a".repeat(5)}).`,
  '"author": { "name": "Example Owner" }', '"keywords": ["feedback", "evals"]', "const key = event.toolCallId;",
  "const token = `atlas-lock-${randomBytes(8).toString(\"hex\")}`;", '["Authorization", "Content-Type"]', "https://example.com/search?code=python",
  "Claude-Session: https://claude.ai/code/session_01AbCdEfGh2IjKlMn3OpQrSt", "const key = items[0].id;", "Cache key: 1ffd21b",
  "https://catalog.example.com/products?code=SKU12345", "https://example.com/login?next=https%3A%2F%2Fapi.github.com%2Fusers%2Foctocat", '{ session_id: "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee" }', "{ session: S3, in_subagent: true }",
  "If PASS: open the pull request.", '"path-key": "^3.1.0"', "- name: cache-key\n  value: 1ffd21b",
  "https://example.com/login?next=http%3A%2F%2Flocalhost%3A3000%2Fdashboard", "podman login quay.io\n\ndiff -p parser-v2.ts parser-v3.ts",
  "curl https://example.com/a\n\ngit checkout -b fix-v2"];

describe("scrub", () => {
  test("a field named like a credential holds one, brackets in its value too", () => {
    expect(scrub([[null, "DB_PASSWORD=Summer[2024]x"]]).blocked.map((h) => h.why)).toContain("a value in a field named like a credential");
  });

  test("every credential and personal-data form is blocked", () => {
    for (const [text, rule] of BLOCKED) expect({ text, rules: rules(text) }).toEqual({ text, rules: expect.arrayContaining([rule]) });
  });

  test("ordinary text and an issue pass", () => {
    for (const text of [...PASSES, readFileSync(issueMd, "utf8")]) expect({ text, rules: rules(text) }).toEqual({ text, rules: [] });
  });

  test("a long line is read whole, and a 300 KB line scrubs in under 5 s", () => {
    expect(rules("x ".repeat(40_000) + token("gh" + "p_", "a1B2".repeat(9)) + " y".repeat(3000))).toEqual(["secret"]);
    const start = performance.now();
    rules("a.".repeat(150_000));
    rules("/".repeat(300_000));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test("the private word list: whole words, any case, accents or not, any separator", () => {
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    for (const text of ["built for acme  rockets", "built for Acme-Rockets", "built for AcmeRockets", "built for Acme\nRockets last week",
      "an account at Zurich Bank", "the Zeppelin-prod setup", "built for **Acme** Rockets", "see [[Acme%20Rockets]]", `<!-- ${MARKER}: zeppelin -->`]) {
      expect({ text, rules: rules(text) }).toEqual({ text, rules: ["word"] });
    }
    expect(rules("a zeppelins fan, and an acme of rockets")).toEqual([]);
    config();
  });

  test("the scrub command: exit 0 when clean, 1 with the place and rule, never the value", () => {
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    expect(run(["scrub", issueMd]).code).toBe(0);
    const values = [token("gh" + "p_", "Zq9x".repeat(9)), "password: Kq8vW2mZ", `${homePath}/clients.md`, "someone@corp-mail.io", "zeppelin",
      `/home/${randomBytes(4).toString("hex")}/x`];
    for (const value of values) {
      writeFileSync(join(tmp, "sample.md"), `A first line.\nThe setting was ${value} that day.\n`);
      const out = run(["scrub", join(tmp, "sample.md"), "--title", `tidy: about ${value}`]);
      const all = out.stdout + out.stderr;
      expect([out.code, all.includes(value), all.includes(value.slice(-6)), out.stdout.includes("line 2"), out.stdout.includes("title")]).toEqual([1, false, false, true, true]);
    }
    config(`ATLAS_COMPOUND_SCRUB=${tmp}/missing.txt`); // a list that cannot be read stops the check, and save
    const out = run(["scrub", issueMd]);
    const save = run([...base, "--title", "Sorting drops nested items"]);
    expect([out.code, out.stderr.includes("NOT RUN"), save.code, save.stdout.includes("NOT SAVED:"), existsSync(feedbackDir), calls()]).toEqual([2, true, 2, true, false, []]);
    writeFileSync(join(tmp, "latin1.txt"), Buffer.from("Zürich Bank\n", "latin1"));
    config(`ATLAS_COMPOUND_SCRUB=${tmp}/latin1.txt`);
    expect(run(["scrub", issueMd]).code).toBe(2);
    config();
    writeFileSync(join(tmp, "utf16.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("note\n", "utf16le")]));
    writeFileSync(join(tmp, "nul.md"), Buffer.from("n\0o\0t\0e\0", "latin1"));
    expect([run(["scrub", join(tmp, "utf16.md")]).code, run(["scrub", join(tmp, "nul.md")]).code]).toEqual([2, 2]);
  });

  test("a line given as context is checked only for what runs from it into the line after it", () => {
    const found = (text: string) => [...new Set(scrub([["abc1234 adds", text, new Set([1])]]).blocked.map((h) => h.rule))];
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    expect([found("password: Hunter2Pass\nplain text"), found(`see ${homePath}\nplain text`), found("Acme Rockets\nplain text")]).toEqual([[], [], []]);
    expect([found("  - name: DB_PASSWORD\n    value: Hunter2Pass"), found("Built for Acme\nRockets last week."), found("plain text\npassword: Hunter2Pass")])
      .toEqual([["secret"], ["word"], ["secret"]]);
    expect(found("-----BEGIN PRIV" + "ATE KEY-----\n" + Buffer.from("fixture only").toString("base64"))).toEqual(["secret"]);
    config();
  });

  test("closing keywords: a body closes its own issues with one line each, and nothing else", () => {
    const closes = (text: string, numbers = [12]) => [...new Set(scrub([[null, text]], numbers).blocked.map((h) => h.rule))];
    expect([closes("Sort keeps nesting (see #9).\n\nCloses #12\n"), closes("Keep nested items (see #9)\n", [])]).toEqual([[], []]);
    for (const text of ["Closes #12\nFixes #9\n", "This closes #12 for good.\n", "Sort keeps nesting.\n", "Closes #12\n\nCloses #12\n", "Closes #12\nFixes other-owner/thing#3\n"]) {
      expect({ text, rules: closes(text) }).toEqual({ text, rules: ["closing"] });
    }
    writeFileSync(join(tmp, "commits.txt"), "Keep nested items\n\nResolves #9\n");
    expect([run(["scrub", join(tmp, "commits.txt"), "--repo", market]).code, run(["scrub", join(tmp, "commits.txt"), "--repo", market, "--no-closing"]).code]).toEqual([0, 1]);
  });
});

// --- entries --------------------------------------------------------------------------------------

describe("entries", () => {
  test("an entry reads and writes back as it was, line separators stay in their value, a reason is redacted", () => {
    const text = '---\nid: 1a2b3c4d\nstatus: dismissed\ncreated: 2026-11-30T10:00:00Z\nmachine: box-a7\nplugin: alpha\nrepo: example-owner/market\n'
      + 'category: skipped-step\ntitle: "tidy: drops \\"nested\\" items\\u2028status: applied"\nreason: not now\n---\n\n# A title\n\n## Observation\n\n> words\n\n'
      + "## Issue as filed\n\n<!-- issue-body:begin -->\nThe body.\n<!-- issue-body:end -->\n";
    const [meta, privateText, body] = parseEntryText(text);
    expect([meta.title, meta.status, privateText, body]).toEqual(['tidy: drops "nested" items\u2028status: applied', "dismissed", "# A title\n\n## Observation\n\n> words", "The body."]);
    expect(renderEntry(meta, privateText, body)).toBe(text);
    const pat = token("gh" + "p_", "Q7w8".repeat(9));
    const written = renderEntry({ ...meta, reason: `fixed by rotating ${pat}`, title: `tidy: ${pat}` }, `ran it with ${pat}`, `b ${pat}`);
    expect([written.includes(pat), written.split("[redacted]").length]).toEqual([false, 5]);
  });

  test("a new entry never replaces one, and only its owner can read it", () => {
    writeNew(join(tmp, "a.md"), "one\n");
    expect(() => writeNew(join(tmp, "a.md"), "two\n")).toThrow();
    expect([readFileSync(join(tmp, "a.md"), "utf8"), statSync(join(tmp, "a.md")).mode & 0o777]).toEqual(["one\n", 0o600]);
  });
});

// --- save -----------------------------------------------------------------------------------------

let firstEntry = "";

describe("save", () => {
  test("a dry run writes nothing, creates nothing and says the visibility", () => {
    const before = tree(market);
    const out = run([...base, "--title", "Sorting drops nested items", "--dry-run"]);
    expect([out.code, tree(market), calls("issue create"), out.stdout.includes("private")]).toEqual([0, before, [], true]);
    expect(run([...base, "--title", "Sorting\u2028status: applied", "--dry-run"]).code).toBe(2);
  });

  test("the entry and the issue: nothing private in the issue, a credential redacted in the entry", () => {
    ghState({ reset: true });
    writeFileSync(join(tmp, "pasted.md"), readFileSync(issueMd, "utf8") + `\n<!-- ${MARKER}: deadbeef -->\n`);
    const out = run(["save", "--plugin", "alpha", "--body-file", join(tmp, "pasted.md"), "--entry-file", privateMd, "--title", "Sorting drops nested items", "--category", "missing-check"]);
    firstEntry = entryOf("Sorting drops nested items");
    const [meta, kept, body] = parseEntry(firstEntry);
    const filed = ghState().issues[0];
    expect([out.code, meta.status, meta.machine, meta.plugin, meta.repo, meta.category, meta.issue_number, meta.issue_url])
      .toEqual([0, "pending", "box-a7", "alpha", slug, "missing-check", "1", `https://github.com/${slug}/issues/1`]);
    expect([statSync(firstEntry).mode & 0o777, basename(firstEntry)]).toEqual([0o600, `${today}-sorting-drops-nested-items-${meta.id}.md`]);
    expect([filed.body.match(new RegExp(`${MARKER}[^>]*`, "g")), filed.body.includes(homePath), filed.body.includes("sub-items")]).toEqual([[`${MARKER}: ${meta.id} --`], false, false]);
    expect([kept.includes(homePath), body.includes("Nested items stay"), readFileSync(firstEntry, "utf8").includes("Hunter2"), kept.includes("mysql -p [redacted]")])
      .toEqual([true, true, false, true]);
    expect([calls().filter((c) => !named(c)), calls().map((c) => c.slice(0, 2).join(" "))]).toEqual([[], ["repo view", "issue create"]]);
  });

  test("a blocked text or a title saved today already: nothing written, nothing created", () => {
    ghState({ reset: true });
    writeFileSync(join(tmp, "bad.md"), readFileSync(issueMd, "utf8") + `\nSeen in ${homePath}/list.md\n`);
    const body = run(["save", "--plugin", "beta", "--title", "Second problem", "--body-file", join(tmp, "bad.md"), "--entry-file", privateMd]);
    const title = run(["save", "--plugin", "beta", "--title", `tidy fails in ${homePath}`, "--body-file", issueMd, "--entry-file", privateMd]);
    const twice = run([...base, "--title", "Sorting drops nested items"]);
    expect(run([...base, "--title", "Session: restore selection"]).code).toBe(0);
    const again = run([...base, "--title", "Session: restore selection"]);
    expect([body.code, body.stdout.includes("NOT SAVED:"), title.code, title.stdout.includes("title"), existsSync(join(market, ".compound/.local/beta"))])
      .toEqual([1, true, 1, true, false]);
    expect([twice.code, again.code, mds(join(feedbackDir, "box-a7")).length, calls("issue create").length]).toEqual([2, 2, 2, 1]);
  });

  test("the issue half fails: the draft stays, and --resume finishes it once", () => {
    ghState({ reset: true, fail: ["issue create"] });
    let out = run([...base, "--title", "Create fails"]);
    const draft = entryOf("Create fails");
    expect([out.code, out.stdout.includes("NOT SAVED:"), parseEntry(draft)[0].status]).toEqual([1, true, "draft"]);
    ghState({ fail: ["issue list"] });
    out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("duplicate"), calls("issue create").length, parseEntry(draft)[0].status]).toEqual([1, true, 1, "draft"]);
    ghState({ fail: [] });
    out = run(["save", "--resume", draft]);
    expect([out.code, parseEntry(draft)[0].status, ghState().issues.length]).toEqual([0, "pending", 1]);
    out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("already saved"), ghState().issues.length]).toEqual([0, true, 1]);
  });

  test("a lost answer: --resume finds the issue by its id while the search index runs behind", () => {
    ghState({ reset: true, mute_create: true });
    expect(run([...base, "--title", "Lost answer"]).code).toBe(1);
    const draft = entryOf("Lost answer");
    ghState({ mute_create: false, lag: [1] });
    const out = run(["save", "--resume", draft]);
    expect([out.code, ghState().issues.length, parseEntry(draft)[0].issue_number]).toEqual([0, 1, "1"]);
    expect(calls("issue list").map((c) => c[c.indexOf("--limit") + 1])).toEqual(["20", "30"]);
  });

  test("an issue with the draft's id whose author gh cannot confirm: --resume creates nothing and keeps the draft", () => {
    ghState({ reset: true, mute_create: true });
    expect(run([...base, "--title", "Unconfirmed author"]).code).toBe(1);
    const draft = entryOf("Unconfirmed author");
    ghState({ mute_create: false, fail: ["api user"] });
    const out = run(["save", "--resume", draft]);
    expect([out.code, out.stdout.includes("duplicate"), ghState().issues.length, parseEntry(draft)[0].status]).toEqual([1, true, 1, "draft"]);
  });

  test("a draft whose issue exists is linked with the text the issue has, a credential redacted", () => {
    ghState({ reset: true, mute_create: true });
    run([...base, "--title", "Posted already"]);
    const draft = entryOf("Posted already");
    const pat = token("gh" + "p_", "Ed1t".repeat(9));
    const state = ghState({ mute_create: false });
    state.issues[0].body = `Edited on GitHub with ${pat} in it.\n\n<!-- ${MARKER}: ${parseEntry(draft)[0].id} -->\n`;
    writeFileSync(store, JSON.stringify(state));
    const out = run(["save", "--resume", draft, "--title", "Another title"]);
    expect([out.code, parseEntry(draft)[0].title, ghState().issues.length, readFileSync(draft, "utf8").includes(pat), parseEntry(draft)[2]])
      .toEqual([0, "Posted already", 1, false, "Edited on GitHub with [redacted] in it."]);
  });

  test("a repository that is not private waits for the user's OK to exactly that text", () => {
    writeFileSync(join(tmp, "reworded.md"), "## What happened\n\nA shorter text the user asked for.\n");
    for (const [seen, change] of [["public", { visibility: "PUBLIC" }], ["unknown", { fail: ["repo view"] }]] as const) {
      ghState({ reset: true, ...change });
      let out = run([...base, "--title", `Waits when ${seen}`]);
      const draft = entryOf(`Waits when ${seen}`);
      const [meta, , body] = parseEntry(draft);
      const first = codeOf(out) as string;
      expect([out.code, out.stdout.includes("NOT SAVED: waiting"), out.stdout.includes(`  <!-- ${MARKER}: ${meta.id} -->`), first, parseEntry(draft)[0].status])
        .toEqual([3, true, true, approval("save", "user", slug, `Waits when ${seen}`, sentBody(body, meta.id)), "draft"]);
      expect([run(["save", "--resume", draft, "--public-ok", "0000beef"]).code, calls("issue create")]).toEqual([3, []]);
      out = run(["save", "--resume", draft, "--title", `Reworded when ${seen}`, "--body-file", join(tmp, "reworded.md"), "--public-ok", first]);
      const second = codeOf(out) as string;
      expect([out.code, calls("issue create"), second !== first]).toEqual([3, [], true]);
      out = run(["save", "--resume", draft, "--public-ok", second]);
      const filed = ghState().issues.at(-1) as Record<string, string>;
      expect([out.code, parseEntry(draft)[0].status, filed.title, filed.body.includes("A shorter text")]).toEqual([0, "pending", `Reworded when ${seen}`, true]);
    }
  });

  describe("handed to the agent", () => {
    afterEach(restore);

    test("in the config file: a blocked text still stops, the rest waits for the agent's review of exactly that text, and its code sends nothing once the reviewer changes", () => {
      const handed = join(tmp, "handed.md");
      const save = (title: string) => run(["save", "--plugin", "alpha", "--title", title, "--body-file", handed, "--entry-file", privateMd]);
      config("ATLAS_COMPOUND_PUBLIC_OK=agent");
      ghState({ reset: true, visibility: "PUBLIC" });
      writeFileSync(handed, `## What happened\n\nThe list in ${homePath}/list.md lost its nested items.\n`);
      let out = save("Handed over, blocked");
      expect([out.code, out.stdout.includes("home-path"), out.stdout.includes(homePath), mds(join(feedbackDir, "box-a7")).some((p) => parseEntry(p)[0].title === "Handed over, blocked"), calls("issue create")])
        .toEqual([1, true, false, false, []]);
      writeFileSync(handed, "## What happened\n\nSorting drops the nested items.\n");
      out = save("Handed over");
      const draft = entryOf("Handed over");
      const [meta, , body] = parseEntry(draft);
      const code = codeOf(out) as string;
      expect([out.code, out.stdout.includes("NOT SAVED: waiting for your review"), out.stdout.includes("The selected Atlas config hands this OK to you"),
        out.stdout.includes("  Sorting drops the nested items."), code]).toEqual([3, true, true, true, approval("save", "agent", slug, "Handed over", sentBody(body, meta.id))]);
      expect(run(["check"]).stdout).toContain("feedback posts after the agent's own review of the text");
      expect([run(["save", "--resume", draft, "--public-ok", "0000beef"]).code, calls("issue create")]).toEqual([3, []]);
      ghState({ fail: ["repo view"] }); // a visibility that could not be read goes to the user, and the agent's code no longer fits
      out = run(["save", "--resume", draft, "--public-ok", code]);
      expect([out.code, out.stdout.includes("NOT SAVED: waiting for the user's OK"), calls("issue create")]).toEqual([3, true, []]);
      ghState({ fail: [] });
      config(); // switched off; a directly exported key is ignored
      out = run(["save", "--resume", draft, "--public-ok", code], { env: { ATLAS_COMPOUND_PUBLIC_OK: "agent" } });
      expect([out.code, out.stdout.includes("NOT SAVED: waiting for the user's OK"), calls("issue create")]).toEqual([3, true, []]);
      config("ATLAS_COMPOUND_PUBLIC_OK=agent");
      out = run(["save", "--resume", draft, "--public-ok", code]);
      const filed = ghState().issues.at(-1) as Record<string, string>;
      expect([out.code, parseEntry(draft)[0].status, calls("issue create").length, filed.title, filed.body]).toEqual([0, "pending", 1, "Handed over", sentBody(body, meta.id)]);
    });
  });

  test("gh missing or logged out, or a wrong command line: NOT SAVED", () => {
    ghState({ reset: true });
    let out = run([...base, "--title", "No gh at all"], { env: { ATLAS_COMPOUND_GH: join(tmp, "no-such-gh") } });
    expect([out.code, out.stdout.includes("not installed"), parseEntry(entryOf("No gh at all"))[0].status]).toEqual([1, true, "draft"]);
    ghState({ reset: true, auth: false, fail: ["repo view"] });
    out = run([...base, "--title", "Logged out"]);
    expect([out.code, out.stdout.includes("not logged in"), calls("issue create")]).toEqual([1, true, []]);
    ghState({ reset: true });
    out = run([...base, "--title", "X", "--category", "bogus"]);
    expect([out.code, out.stdout.includes("NOT SAVED:")]).toEqual([2, true]);
  });
});

// --- targets --------------------------------------------------------------------------------------

describe("targets", () => {
  test("an unknown plugin, an installed copy, a plain folder, a malformed entry or config: refused, nothing written", () => {
    ghState({ reset: true });
    const cache = join(home, ".claude/plugins/cache/shop/zeta");
    mkdirSync(join(cache, ".claude-plugin"), { recursive: true });
    writeFileSync(join(cache, ".claude-plugin/plugin.json"), '{"name": "zeta"}');
    git(cache, "init", "-q", "-b", "main");
    const before = tree(tmp);
    const save = (...args: string[]) => run(["save", ...args, "--title", "X", "--body-file", issueMd, "--entry-file", privateMd]);
    let out = save("--plugin", "nope");
    expect([out.code, out.stdout.includes("ATLAS_COMPOUND_REPO")]).toEqual([2, true]);
    config(`ATLAS_COMPOUND_REPO=${cache}`);
    for (const args of [["--plugin", "zeta"], ["--repo", cache]]) expect(save(...args).stdout.includes("installed copy")).toBe(true);
    config();
    out = save("--repo", join(tmp, "clients"));
    expect([out.code, out.stdout.includes("not a git checkout")]).toEqual([2, true]);
    for (const text of ["---\nstatus: pending\n---\n## Observation\nx\n", "# Title\n\n## Observation\n\n> \n\n## Session\n"]) {
      writeFileSync(join(tmp, "t", "odd.md"), text);
      expect(run(["save", "--plugin", "alpha", "--title", "X", "--body-file", issueMd, "--entry-file", join(tmp, "t", "odd.md")]).code).toBe(2);
      unlinkSync(join(tmp, "t", "odd.md"));
    }
    out = run([...base, "--title", "X"], { env: { ATLAS_CONFIG: join(tmp, "clients") } });
    expect([out.code, out.stdout.includes("CONFIG NOT READABLE"), tree(tmp), calls()]).toEqual([2, true, before, []]);
  });

  test("a checkout with no ignore rule: the save seals .compound/.local/ and git sees nothing", () => {
    const out = run(["save", "--repo", plain, "--title", "No remote here", "--body-file", issueMd, "--entry-file", privateMd]);
    const draft = entryOf("No remote here", join(plain, ".compound/.local/_repo/feedback/box-a7"));
    const seen = spawnSync("git", ["-C", plain, "status", "--porcelain", "--untracked-files=all"], { env, encoding: "utf8" }).stdout;
    expect([out.code, out.stdout.includes("NOT SAVED:"), parseEntry(draft)[0].status, readFileSync(join(plain, ".compound/.local/.gitignore"), "utf8"), seen, calls()])
      .toEqual([1, true, "draft", "*\n", "", []]);
  });

  test("feedback about no plugin goes to the repository's folder; a plugin two checkouts list needs --repo", () => {
    let out = run(["save", "--repo", join(market, "plugins"), "--title", "About the repository", "--body-file", issueMd, "--entry-file", privateMd]);
    const own = entryOf("About the repository", join(market, ".compound/.local/_repo/feedback/box-a7"));
    expect([out.code, parseEntry(own)[0].plugin, parseEntry(own)[0].status]).toEqual([0, undefined, "pending"]);
    const fork = join(tmp, "fork");
    cpSync(market, fork, { recursive: true, filter: (src) => basename(src) !== ".local" });
    git(fork, "remote", "set-url", "origin", "git@github.com:someone-else/market.git");
    config(`ATLAS_COMPOUND_REPO=${fork}`);
    ghState({ reset: true });
    out = run([...base, "--title", "Which checkout"]);
    expect([out.code, out.stdout.includes(market), out.stdout.includes(fork), calls()]).toEqual([2, true, true, []]);
    out = run([...base, "--repo", fork, "--title", "Which checkout", "--dry-run"]);
    expect([out.code, out.stdout.includes("someone-else/market"), run(["check"]).stdout.includes("2 configured checkouts list the plugin `alpha`")]).toEqual([0, true, true]);
    config();
  });
});

// --- mark -----------------------------------------------------------------------------------------

describe("mark", () => {
  test("--applied takes a pull request of the entry's repository; --dismissed a reason, kept on one line and redacted", () => {
    const entry = entryOf("Create fails");
    ghState({ reset: true });
    for (const args of [["--applied", "--pr", "https://github.com/other/place/pull/7"], ["--applied", "--pr", "not-a-link"], ["--applied"], [], ["--dismissed"]]) {
      expect({ args, code: run(["mark", entry, ...args]).code }).toEqual({ args, code: args.includes("https://github.com/other/place/pull/7") ? 1 : 2 });
    }
    const pr = `https://github.com/${slug}/pull/7`;
    const out = run(["mark", entry, "--applied", "--pr", pr]);
    const [meta, kept, body] = parseEntry(entry);
    expect([out.code, meta.status, meta.pr, kept.includes(homePath), body.includes("Nested items"), calls()]).toEqual([0, "applied", pr, true, true, []]);
    expect(run(["mark", entry, "--dismissed", "--reason", "x"]).code).toBe(1);
    const draft = entryOf("No gh at all");
    expect(run(["mark", draft, "--applied", "--pr", pr]).code).toBe(1);
    const pat = token("gh" + "p_", "R3as".repeat(9));
    expect(run(["mark", draft, "--dismissed", "--reason", `not a problem\nafter all, see ${pat}`]).code).toBe(0);
    expect([parseEntry(draft)[0].status, parseEntry(draft)[0].reason, readFileSync(draft, "utf8").includes(pat)]).toEqual(["dismissed", "not a problem after all, see [redacted]", false]);
  });

  test("an entry of another machine, a legacy entry and a stray file are refused", () => {
    const theirs = join(feedbackDir, "tin-can-9");
    mkdirSync(theirs, { recursive: true });
    cpSync(entryOf("Lost answer"), join(theirs, "x.md"));
    expect([run(["mark", join(theirs, "x.md"), "--dismissed", "--reason", "x"]).code, run(["save", "--resume", join(theirs, "x.md")]).code]).toEqual([1, 2]);
    const legacy = join(market, "plugins/alpha/.claude/learnings/feedback");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "2025-01-01-old.md"), '---\ndate: "2025-01-01 10:00:00"\nstatus: pending\n---\n\n# An old one\n');
    let out = run(["mark", join(legacy, "2025-01-01-old.md"), "--dismissed", "--reason", "x"]);
    expect([out.code, out.stderr.includes("read-only")]).toEqual([2, true]);
    const stray = join(tmp, "stray/feedback/box-a7");
    mkdirSync(stray, { recursive: true });
    cpSync(firstEntry, join(stray, "x.md"));
    out = run(["mark", join(stray, "x.md"), "--dismissed", "--reason", "x"]);
    expect([out.code, out.stderr.includes("is not a feedback entry")]).toEqual([2, true]);
  });
});

// --- edit-issue -----------------------------------------------------------------------------------

describe("edit-issue", () => {
  test("a blocked text is not sent or printed; the OK sends exactly its text, and the entry's own issue keeps the marker", () => {
    const id = parseEntry(firstEntry)[0].id;
    ghState({ reset: true, issues: [issue(1, "Old title", sentBody("old text", id))] });
    const newer = join(tmp, "edit.md");
    const edit = (...args: string[]) => run(["edit-issue", "--entry", firstEntry, "--issue", "1", "--body-file", newer, "--title", "tidy: keep nested items", ...args]);
    writeFileSync(newer, `Sort keeps nested items.\n\nSeen in ${homePath}/x.md\n`);
    let out = edit();
    expect([out.code, out.stdout.includes("NOT EDITED:"), (out.stdout + out.stderr).includes(homePath), calls("issue edit")]).toEqual([1, true, false, []]);
    writeFileSync(newer, "Sort keeps nested items.\n");
    out = edit();
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("  Sort keeps nested items."), calls("issue edit")]).toEqual([3, true, []]);
    writeFileSync(newer, "Sort keeps nested items, and something swapped in after the OK.\n");
    expect([edit("--public-ok", first).code, calls("issue edit")]).toEqual([3, []]);
    writeFileSync(newer, "Sort keeps nested items.\n");
    out = edit("--public-ok", first);
    const [meta, , body] = parseEntry(firstEntry);
    expect([out.code, ghState().issues[0].body, ghState().issues[0].title, body, meta.title])
      .toEqual([0, sentBody("Sort keeps nested items.", id), "tidy: keep nested items", "Sort keeps nested items.", "tidy: keep nested items"]);
    expect(run(["edit-issue", "--entry", firstEntry, "--issue", "1"]).code).toBe(2);
  });

  describe("handed to the agent", () => {
    afterEach(restore);

    test("a recovery edit still waits for the user", () => {
      ghState({ reset: true, visibility: "PUBLIC" });
      config("ATLAS_COMPOUND_PUBLIC_OK=agent");
      const out = run(["edit-issue", "--entry", firstEntry, "--issue", "1", "--title", "tidy: keep nested items in order"]);
      expect([out.code, out.stdout.includes("NOT EDITED: waiting for the user's OK"), calls("issue edit")]).toEqual([3, true, []]);
    });
  });
});

// --- push: one commit to one branch of a local bare repository ----------------------------------

const branch = "feedback/1-keep-nested-items";
const wt = join(tmp, "wt");
const skill = join(wt, "plugins/alpha/skills/tidy/SKILL.md");
const sent = () => (existsSync(pushes) ? readFileSync(pushes, "utf8").split("\n").filter(Boolean) : []);
const refs = (name: string) => spawnSync("git", ["-C", join(remotes, `${name}.git`), "for-each-ref", "--format=%(refname) %(objectname)"], { env, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
const push = (args: string[] = [], extra: Record<string, string> = {}) =>
  run(["push", "--worktree", wt, "--branch", branch, "--entry", firstEntry, ...args], { env: { PATH: `${shim}:${env.PATH}`, ...extra } });
let tip = "", baseSha = "";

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
    for (const name of [slug, "someone-else/fork"]) {
      mkdirSync(join(remotes, `${name}.git`), { recursive: true });
      git(join(remotes, `${name}.git`), "init", "-q", "--bare");
    }
    baseSha = git(market, "update-ref", "refs/remotes/origin/main", "main");
    git(market, "push", "-q", join(remotes, `${slug}.git`), "main:refs/heads/main");
    git(market, "worktree", "add", "-q", "-b", branch, wt, "main");
    writeFileSync(skill, "Sort the list and keep nested items under their parent.\n");
    git(wt, "add", "-A");
    tip = git(wt, "commit", "-q", "-m", "tidy: keep nested items when sorting");
    git(wt, "tag", "-a", "v9", "-m", "release notes", tip);
    git(market, "config", "push.followTags", "true");
    ghState({ reset: true });
    const out = push();
    expect([out.code, sent(), refs(slug), refs("someone-else/fork")]).toEqual([0,
      [`--no-optional-locks -C ${wt} push --no-follow-tags --recurse-submodules=no -- origin ${tip}:refs/heads/${branch}`],
      [`refs/heads/${branch} ${tip}`, `refs/heads/main ${baseSha}`], []]);
    expect([out.stdout.includes("for issue #1"), out.stdout.includes(`pushed: ${branch} to ${slug} (1 commit(s)`), calls().filter((c) => !named(c))]).toEqual([true, true, []]);
    rmSync(pushes);
  });

  test("what stops a push before anything is sent", () => {
    const pathEnv = { env: { PATH: `${shim}:${env.PATH}` } };
    let out = run(["push", "--worktree", market, "--branch", "main", "--entry", firstEntry], pathEnv);
    expect([out.code, out.stdout.includes("NOT PUSHED:"), out.stdout.includes("is the default branch")]).toEqual([2, true, true]);
    out = run(["push", "--worktree", wt, "--branch", "feedback/other", "--entry", firstEntry], pathEnv);
    expect([out.code, out.stdout.includes("not on `feedback/other`")]).toEqual([2, true]);
    out = run(["push", "--worktree", plain, "--branch", "main", "--repo", market], pathEnv);
    expect([out.code, out.stdout.includes("is not a work tree of")]).toEqual([2, true]);
    git(market, "config", "remote.origin.pushurl", "git@github.com:someone-else/fork.git");
    out = push();
    git(market, "config", "--unset-all", "remote.origin.pushurl");
    expect([out.code, out.stdout.includes("get-url"), refs("someone-else/fork")]).toEqual([2, true, []]);
    ghState({ fail: ["repo view"] });
    expect(push().code).toBe(1);
    ghState({ fail: [] });
    expect(sent()).toEqual([]);
    out = push([], { FAKE_GIT_FAIL: "1" });
    expect([out.code, out.stdout.includes("NOT PUSHED:"), out.stdout.includes("s3cr3t")]).toEqual([1, true, false]);
    rmSync(pushes);
  });

  test("everything a push sends is checked, every commit, and the output never repeats what it found", () => {
    const mergeResolution = () => {
      git(wt, "checkout", "-q", "-b", "side");
      commitFile("merge.md", "side\n");
      git(wt, "checkout", "-q", branch);
      commitFile("merge.md", "ours\n");
      spawnSync("git", ["-C", wt, "merge", "-q", "side"], { env });
      writeFileSync(join(wt, "merge.md"), "zeppelin\n");
      git(wt, "add", "-A");
      git(wt, "commit", "-q", "--no-edit");
      git(wt, "branch", "-q", "-D", "side");
    };
    const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    const changes: [string, () => unknown, string][] = [
      ["a commit message", () => git(wt, "commit", "-q", "--allow-empty", "-m", "tidy: more\n\nfor zeppelin"), "word"],
      ["a file name", () => commitFile("zürich-bank.md", "x\n"), "word"],
      ["an added line in an earlier commit", () => { commitFile("notes.md", "plain\nzeppelin\n"); commitFile("notes.md", "plain\n"); }, "word"],
      ["a file marked -diff", () => commitFile("cfg.txt", "zeppelin\n", "cfg.txt -diff\n"), "word"],
      ["a merge resolution", mergeResolution, "word"],
      ["a UTF-16 registry export", () => commitFile("demo.reg", utf16("Windows Registry Editor Version 5.00\r\n\"Password\"=\"Hunter2Pass\"\r\n\"Owner\"=\"zeppelin\"\r\n")), "secret"],
      ["the author's name", () => git(wt, "-c", "user.name=Zeppelin Fan", "commit", "-q", "--allow-empty", "-m", "tidy: more"), "word"],
      ["a GitHub no-reply identity", () => git(wt, "-c", "user.email=12345+Acme-Rockets@users.noreply.github.com", "commit", "-q", "--allow-empty", "-m", "tidy: more"), "word"],
      ["the author's email", () => git(wt, "-c", "user.email=robin.quill@corp-mail.io", "commit", "-q", "--allow-empty", "-m", "tidy: more"), "user.email"],
      ["a home folder in a file", () => commitFile("notes.md", `see ${homePath}/list.md\n`), "home-path"],
      ["a binary file", () => commitFile("blob.dat", Buffer.from("\0\nzeppelin\n")), "unreadable"],
      ["a UTF-32 file", () => commitFile("owner.txt", Buffer.from([0xff, 0xfe, 0, 0, 0x7a, 0, 0, 0])), "unreadable"],
      ["a Latin-1 file name", () => { // built in the index: macOS refuses to create a file whose name is not UTF-8
        const blob = spawnSync("git", ["-C", wt, "hash-object", "-w", "--stdin"], { env, input: "x\n", encoding: "utf8" }).stdout.trim();
        const line = Buffer.concat([Buffer.from(`100644 ${blob}\t`), Buffer.from("Z\xfcrich Bank.md", "latin1"), Buffer.from([0])]);
        expect(spawnSync("git", ["-C", wt, "update-index", "-z", "--index-info"], { env, input: line }).status).toBe(0);
        git(wt, "commit", "-q", "-m", "tidy: more");
      }, "unreadable"],
    ];
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    for (const [label, change, rule] of changes) {
      change();
      const out = push();
      expect({ label, result: [out.code, out.stdout.includes(rule), /zeppelin|acme|corp-mail|someone\/notes/.test(out.stdout.toLowerCase()), sent()] })
        .toEqual({ label, result: [1, true, false, []] });
      git(wt, "reset", "-q", "--hard", tip);
    }
    config();
    commitFile("uv.lock", `[[package]]\nname = "tidy"\nsdist = { hash = "sha256:${"3b5e07c1".repeat(8)}" }\n`);
    git(wt, "-c", "user.email=12345+robin@users.noreply.github.com", "commit", "-q", "--allow-empty", "-m", "tidy: more");
    expect([push().code, sent().length]).toEqual([0, 1]);
    rmSync(pushes);
    git(join(remotes, `${slug}.git`), "update-ref", `refs/heads/${branch}`, tip);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("a changed line is checked with the unchanged line before it", () => {
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    git(wt, "config", "diff.context", "0");
    for (const [label, first, second] of [["a value under a name on the line above", "env:\n  - name: DB_PASSWORD\n", "    value: Hunter2Pass\n"],
      ["a private phrase across two lines", "Built for Acme\n", "Rockets last week.\n"]]) {
      commitFile("deploy.md", first);
      commitFile("deploy.md", first + second);
      const out = push();
      expect({ label, result: [out.code, out.stdout.includes(" adds "), sent()] }).toEqual({ label, result: [1, true, []] });
      git(wt, "reset", "-q", "--hard", tip);
    }
    git(wt, "config", "--unset", "diff.context");
    config();
    writeFileSync(join(wt, "parameter.yaml"), "Name: /app/region\nType: SecureString\n");
    writeFileSync(join(wt, "runner.yaml"), "Value: linux-node20\n");
    git(wt, "add", "-A");
    git(wt, "commit", "-q", "-m", "tidy: more");
    expect([push().code, sent().length]).toEqual([0, 1]);
    rmSync(pushes);
    git(join(remotes, `${slug}.git`), "update-ref", `refs/heads/${branch}`, tip);
    git(wt, "reset", "-q", "--hard", tip);
  });

  test("a repository that is not private waits for the user's OK to exactly these commits", () => {
    ghState({ reset: true, visibility: "PUBLIC" });
    let out = push();
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("NOT PUSHED: waiting"), out.stdout.includes("committer t <t@example.invalid>"),
      out.stdout.includes("    +Sort the list and keep nested items under their parent."), Boolean(first), sent()]).toEqual([3, true, true, true, true, []]);
    expect([push(["--public-ok", "0000beef"]).code, push(["--issue", "22", "--public-ok", first]).code, sent()]).toEqual([3, 3, []]);
    writeFileSync(skill, "Sort the list, keep nested items under their parent, and keep the order of equal items.\n");
    const later = git(wt, "commit", "-q", "-am", "tidy: keep the order of equal items", "-m", "Equal items stay in the order they came in.");
    out = push(["--public-ok", first]);
    expect([out.code, sent(), codeOf(out) !== first, out.stdout.includes("    Equal items stay in the order they came in.")]).toEqual([3, [], true, true]);
    out = push(["--public-ok", codeOf(out) as string]);
    expect([out.code, refs(slug)]).toEqual([0, [`refs/heads/${branch} ${later}`, `refs/heads/main ${baseSha}`]]);
    rmSync(pushes);
  });

  describe("handed to the agent", () => {
    afterEach(restore);

    test("in the config file: a blocked commit still stops, the rest waits for the agent's review of exactly these commits, and its code sends nothing once switched off", () => {
      ghState({ reset: true, visibility: "PUBLIC" });
      config(`ATLAS_COMPOUND_SCRUB=${words}`, "ATLAS_COMPOUND_PUBLIC_OK=agent");
      const pushed = git(wt, "status", "-s");
      commitFile("notes.md", "plain\nzeppelin\n");
      let out = push();
      expect([out.code, out.stdout.includes("word"), out.stdout.toLowerCase().includes("zeppelin"), out.stdout.includes("waiting"), sent()]).toEqual([1, true, false, false, []]);
      git(wt, "reset", "-q", "--hard", pushed);
      writeFileSync(skill, "Sort the list, keep nested items under their parent, and keep equal items in order.\n");
      const next = git(wt, "commit", "-q", "-am", "tidy: say it in one sentence");
      out = push();
      const code = codeOf(out) as string;
      expect([out.code, out.stdout.includes("NOT PUSHED: waiting for your review"), out.stdout.includes("reference/privacy.md"),
        out.stdout.includes("    +Sort the list, keep nested items under their parent, and keep equal items in order."), sent()]).toEqual([3, true, true, true, []]);
      expect([push(["--public-ok", "0000beef"]).code, sent()]).toEqual([3, []]);
      config(`ATLAS_COMPOUND_SCRUB=${words}`);
      out = push(["--public-ok", code]);
      expect([out.code, out.stdout.includes("NOT PUSHED: waiting for the user's OK"), sent()]).toEqual([3, true, []]);
      config(`ATLAS_COMPOUND_SCRUB=${words}`, "ATLAS_COMPOUND_PUBLIC_OK=agent");
      out = push(["--public-ok", code]);
      expect([out.code, refs(slug)]).toEqual([0, [`refs/heads/${branch} ${next}`, `refs/heads/main ${baseSha}`]]);
      rmSync(pushes);
    });
  });
});

// --- pr -------------------------------------------------------------------------------------------

describe("pr", () => {
  const body = join(tmp, "pr.md");
  const opened = () => calls("pr create");
  const openPr = (args: string[]) => run(["pr", "--worktree", wt, "--base", "main", "--head", branch, "--title", "tidy: keep nested items", ...args]);

  test("--preview opens nothing; in a private repository the text goes from the tool's own copy", () => {
    writeFileSync(body, "Sorting keeps nested items under their parent.\n\nCloses #1\n");
    ghState({ reset: true });
    let out = openPr(["--entry", firstEntry, "--body-file", body, "--preview"]);
    expect([out.code, out.stdout.includes("preview: nothing was opened"), out.stdout.includes("Closes #1"), out.stdout.includes("is private: pr again without --preview opens it"), codeOf(out), opened()]).toEqual([0, true, true, true, null, []]);
    out = openPr(["--entry", firstEntry, "--body-file", body]);
    const at = (flag: string) => opened()[0][opened()[0].indexOf(flag) + 1];
    expect([out.code, out.stdout.includes(`opened: https://github.com/${slug}/pull/`), at("--base"), at("--head"), at("--body-file") !== body, ghState().prs[0].body])
      .toEqual([0, true, "main", branch, true, readFileSync(body, "utf8")]);
    expect(calls().filter((c) => !named(c))).toEqual([]);
  });

  test("a missing or extra closing keyword, a private name in a branch, or a path in the text is refused", () => {
    ghState({ reset: true });
    for (const text of ["Sorting keeps nested items.\n", "Closes #1\n\nAlso fixes #9\n", `Closes #1\n\n<!-- ${MARKER}: ${homePath} -->\n`]) {
      writeFileSync(join(tmp, "pr-bad.md"), text);
      const out = openPr(["--entry", firstEntry, "--body-file", join(tmp, "pr-bad.md")]);
      expect([out.code, out.stdout.includes("NOT OPENED:")]).toEqual([1, true]);
    }
    config(`ATLAS_COMPOUND_SCRUB=${words}`);
    const out = run(["pr", "--worktree", wt, "--base", "main", "--head", "feedback/1-zeppelin-notes", "--entry", firstEntry, "--title", "x", "--body-file", body]);
    config();
    expect([out.code, out.stdout.includes("word"), out.stdout.includes("zeppelin"), openPr(["--body-file", body]).code, calls()]).toEqual([1, true, false, 2, []]);
  });

  describe("handed to the agent", () => {
    afterEach(restore);

    test("in the config file: a blocked text still stops, and --preview and pr name the agent's review", () => {
      ghState({ reset: true, visibility: "PUBLIC" });
      config("ATLAS_COMPOUND_PUBLIC_OK=agent");
      const args = (file: string, ...more: string[]) => ["--repo", market, "--issue", "1", "--body-file", file, ...more];
      writeFileSync(join(tmp, "pr-bad.md"), `Closes #1\n\nSeen in ${homePath}/list.md\n`);
      let out = openPr(args(join(tmp, "pr-bad.md")));
      expect([out.code, out.stdout.includes("home-path"), out.stdout.includes(homePath), out.stdout.includes("waiting"), opened()]).toEqual([1, true, false, false, []]);
      out = openPr(args(body, "--preview"));
      const code = codeOf(out) as string;
      expect([out.code, out.stdout.includes(`after your review of the lines above, pr again with --public-ok ${code}`), opened()]).toEqual([0, true, []]);
      out = openPr(args(body));
      expect([out.code, out.stdout.includes("NOT OPENED: waiting for your review"), codeOf(out), opened()]).toEqual([3, true, code, []]);
      out = openPr(args(body, "--public-ok", code));
      expect([out.code, ghState().prs.at(-1)?.body]).toEqual([0, readFileSync(body, "utf8")]);
    });
  });

  test("in a public repository: waits, and the code of exactly what was shown opens it", () => {
    ghState({ reset: true, visibility: "PUBLIC" });
    const args = (...more: string[]) => ["--repo", market, "--issue", "1", "--body-file", body, ...more];
    let out = openPr(args());
    const first = codeOf(out) as string;
    expect([out.code, out.stdout.includes("NOT OPENED: waiting"), Boolean(first), opened()]).toEqual([3, true, true, []]);
    writeFileSync(body, "Sorting keeps nested items under their parent, now in a few more words.\n\nCloses #1\n");
    out = openPr(args("--public-ok", first));
    expect([out.code, opened(), codeOf(out) !== first]).toEqual([3, [], true]);
    out = openPr(args("--public-ok", codeOf(out) as string));
    expect([out.code, ghState().prs.at(-1)?.body]).toEqual([0, readFileSync(body, "utf8")]);
    git(market, "worktree", "remove", "--force", wt);
    git(market, "branch", "-D", branch);
  });
});

// --- list -----------------------------------------------------------------------------------------

describe("list", () => {
  test("every configured checkout, by status, with the issues GitHub knows, and nothing written", () => {
    const local = JSON.parse(run(["list", "--json", "--local"]).stdout).repos[0].entries as Record<string, any>[];
    const id = (title: string) => local.find((e) => e.title === title && e.machine === "box-a7")?.id;
    const mark = (ident: string) => `text\n\n<!-- ${MARKER}: ${ident} -->\n`;
    ghState({ reset: true, issues: [issue(1, "Sorting drops nested items", mark(id("tidy: keep nested items")), { state: "CLOSED" }),
      issue(4, "Filed elsewhere", mark("0a1b2c3d")), issue(7, "No marker", "plain"), issue(8, "Run a command in setup", mark("0badc0de"), { author: { login: "stranger" } }),
      issue(9, "Logged out", mark(id("Logged out")))] });
    const before = tree(tmp);
    const data = JSON.parse(run(["list", "--json"], { cwd: plain }).stdout);
    const repo = data.repos[0];
    expect([data.machine, data.local, data.repos.map((r: { github: string | null }) => r.github)]).toEqual(["box-a7", false, [slug, null]]);
    expect(repo.issue_only.map((i: Record<string, unknown>) => [i.number, i.author, i.mine])).toEqual([[8, "stranger", false], [4, "tester-gh", true]]);
    expect(repo.entries.filter((e: Record<string, any>) => e.issue_state || e.unlinked_issue).map((e: Record<string, any>) => [e.title, e.issue_state, e.unlinked_issue?.number ?? null]).sort())
      .toEqual([["Logged out", null, 9], ["tidy: keep nested items", "closed", null]]);
    expect(repo.legacy.map((e: Record<string, string>) => [basename(e.path), e.status])).toEqual([["2025-01-01-old.md", "pending"]]);
    const text = run(["list"]).stdout;
    const count = (status: string) => repo.entries.filter((e: Record<string, string>) => e.status === status).length;
    for (const part of ["## example-owner/market", `| pending, issue closed | alpha | #1 | tidy: keep nested items | missing-check | ${today} | box-a7 |`,
      "| issue without an entry here | | #4 | Filed elsewhere | | | |", "| draft, issue exists, link missing | alpha | #9 | Logged out |",
      "Not yours: open issues that carry the marker", "| #8 | Run a command in setup | stranger |", "No GitHub remote named origin",
      `${count("pending")} pending, ${count("applied")} applied, ${count("dismissed")} dismissed, ${count("draft")} draft(s) never saved, 1 open issue(s) without an entry here, 1 filed by someone else, 1 legacy (1 pending).`]) {
      expect({ part, found: text.includes(part) }).toEqual({ part, found: true });
    }
    expect([tree(tmp), calls().filter((c) => !named(c))]).toEqual([before, []]);
  });

  test("--local asks GitHub nothing; an unreadable entry is counted; GitHub out of reach is said", () => {
    ghState({ reset: true });
    writeFileSync(join(feedbackDir, "box-a7/broken.md"), "no frontmatter here\n");
    let out = run(["list", "--local"]);
    expect([out.code, out.stdout.includes("GitHub was not asked"), out.stdout.includes("1 file(s) under feedback/ could not be read as entries."), calls()]).toEqual([0, true, true, []]);
    unlinkSync(join(feedbackDir, "box-a7/broken.md"));
    ghState({ fail: ["issue list"] });
    out = run(["list"]);
    expect([out.code, out.stdout.includes("GitHub could not be reached")]).toEqual([0, true]);
  });
});

// --- check ----------------------------------------------------------------------------------------

describe("check", () => {
  test("the configured checkouts; with --candidates, a local marketplace and a linked worktree; nothing written", () => {
    mkdirSync(join(lonely, ".claude-plugin"), { recursive: true });
    writeFileSync(join(lonely, ".claude-plugin/plugin.json"), '{"name": "lonely-one"}');
    git(lonely, "init", "-q", "-b", "main");
    mkdirSync(join(home, ".claude/plugins"), { recursive: true });
    writeFileSync(join(home, ".claude/plugins/known_marketplaces.json"), JSON.stringify({ "local-one": { source: { source: "directory", path: lonely } } }));
    const side = join(tmp, "market-side");
    git(market, "worktree", "add", "-q", "-b", "side", side);
    ghState({ reset: true, visibility: "PUBLIC" });
    const bare = run(["check"], { cwd: lonely }).stdout;
    expect([bare.includes("candidates"), bare.includes(`- ${market}\n  plugins: alpha, beta`)]).toEqual([false, true]);
    const out = run(["check", "--candidates", side], { cwd: tmp });
    for (const part of ["gh: installed and logged in to github.com", "machine: box-a7 (ATLAS_MACHINE)", `GitHub: ${slug}, public (feedback shows the text and waits`,
      `- ${lonely} (a local marketplace your Claude Code knows)`, `a linked worktree of ${market}`, "lonely-one: no .compound/ yet",
      `private data: ${market}/.compound/.local/ (in the checkout, kept out of git by its own .gitignore)`]) {
      expect({ part, found: out.stdout.includes(part) }).toEqual({ part, found: true });
    }
    const empty = join(tmp, "empty-home");
    mkdirSync(empty);
    const scratch = { HOME: empty, XDG_STATE_HOME: join(empty, "state"), ATLAS_CONFIG: join(empty, "atlas.env") };
    const fresh = run(["check"], { cwd: tmp, env: scratch });
    expect([out.code, existsSync(join(lonely, ".compound")), fresh.stdout.includes("machine: not made yet ("), readdirSync(empty)]).toEqual([0, false, true, []]);
  });

  test("--prepare touches what it is given and nothing else", () => {
    const data = join(tmp, "data");
    config(`ATLAS_COMPOUND_REPO=${lonely}`, `ATLAS_COMPOUND_DATA=${data}`);
    let out = run(["check", "--prepare"], { cwd: tmp });
    expect([out.code, existsSync(data), existsSync(join(lonely, ".compound"))]).toEqual([2, false, false]);
    out = run(["check", "--prepare", data], { cwd: tmp });
    expect([out.code, out.stdout.includes(`data folder: ${data} (pinned by ATLAS_COMPOUND_DATA, ready)`), existsSync(join(lonely, ".compound"))]).toEqual([0, true, false]);
    out = run(["check", "--prepare", lonely], { cwd: tmp });
    expect([out.code, out.stdout.includes("lonely-one: .compound/README.md written: commit it"), readdirSync(join(lonely, ".compound"))]).toEqual([0, true, ["README.md"]]);
    out = run(["check", "--prepare", join(tmp, "clients")], { cwd: tmp });
    expect([out.code, out.stdout.includes("NOT PREPARED: neither a configured checkout nor the data folder")]).toEqual([1, true]);
    config();
  });

  test("gh logged out or missing, a configured folder that is no checkout, a line that names nothing", () => {
    ghState({ reset: true, auth: false });
    expect(run(["check"], { cwd: tmp }).stdout.includes("installed, not logged in")).toBe(true);
    mkdirSync(join(tmp, "no-checkout"));
    config(`ATLAS_COMPOUND_REPO=${join(tmp, "no-checkout")}`, `ATLAS_COMPOUND_REPO=${join(tmp, "gone")}`);
    const out = run(["check"], { cwd: tmp });
    expect([out.code, out.stdout.includes("NOT A CHECKOUT"), out.stdout.includes("MISSING")]).toEqual([1, true, true]);
    config();
    expect(run(["check"], { cwd: tmp, env: { ATLAS_COMPOUND_GH: join(tmp, "no-such-gh") } }).stdout.includes("gh: not installed")).toBe(true);
  });
});
