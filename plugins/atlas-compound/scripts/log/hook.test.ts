// Checks for the session and tool-call log hook: `bun test scripts/log` from the plugin's folder.
//
// Feeds events in the shapes Claude Code, Codex, Grok and Antigravity send to the real hook
// (log-hook.sh, then hook.ts) and checks what lands in the log, and above all that no credential
// does. Every test runs in a folder of its own with a scratch config, home and state folder: the
// real config, the real home and the network are never touched. Every id, path and name is invented.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { readKey } from "./hook";
import { instructions } from "./instructions";
import { headerExit, makeBrain, realpath, shellEvents, toolEvents } from "./lookup";
import { agentOf, build, chars, COMMAND_MAX, encode, ID_MAX, ident, LINE_MAX, LOOKUPS, number, PATH_MAX, place, stem, TEXT_MAX, toolClass } from "./record";
import { keep, MARK, redact, rules, SCAN } from "./redact";

type Json = Record<string, any>;

const HERE = import.meta.dir;
const PLUGIN = resolve(HERE, "..", "..");
const LAUNCHER = join(PLUGIN, "scripts", "log-hook.sh");
const HOOK = join(HERE, "hook.ts");
const BUN = process.execPath;
const BUN_PATH = `${dirname(BUN)}:/usr/bin:/bin`;
// Values hook.ts, record.ts and instructions.ts keep to themselves.
const DEADLINE = 2000;
const FILES = 16;
const STEM_MAX = 64;
const TAIL = 256 * 1024;
const AGY_TRANSCRIPT = 8 * 1024 * 1024;

// Who runs the checks, read before anything else: none of it may reach the log.
const REAL = { user: userInfo().username, home: userInfo().homedir.replace(/\/+$/, ""), host: hostname().split(".")[0] };
const REAL_NAMES = [REAL.home, `/${REAL.user}/`, REAL.host].filter((name) => name.replaceAll("/", "").length >= 3);

const made: string[] = [];
// A scratch folder named in lower case and digits: a name with both cases could read as a token.
function fresh(name = "t"): string {
  const folder = join(realpathSync(tmpdir()), `log-hook-${name}-${randomBytes(4).toString("hex")}`);
  mkdirSync(folder, { mode: 0o700 });
  made.push(folder);
  return folder;
}
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

// This process too gets a scratch home and state folder: build() and place() read HOME.
const SELF = fresh("self");
process.env.HOME = join(SELF, "home");
process.env.XDG_STATE_HOME = join(SELF, "state");
mkdirSync(process.env.HOME);
for (const name of Object.keys(process.env)) if (name.startsWith("ATLAS_") || name === "CODEX_HOME") delete process.env[name];

const month = () => new Date().toISOString().slice(0, 7);
const sorted = (items: unknown[]) => items.map((i) => JSON.stringify(i)).sort();

// Every file under a folder (links included, folders not), as paths relative to it.
function files(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true }).map(String).filter((p) => !lstatSync(join(folder, p)).isDirectory()).sort();
}

function logText(folder: string): string {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return files(folder).filter((p) => p.endsWith(".jsonl")).map((p) => decoder.decode(readFileSync(join(folder, p)))).join("");
}

// Every record under a data folder, in file then line order; throws on a line that is not JSON.
function records(folder: string): Json[] {
  return logText(folder).split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function write(path: string, text: string | Buffer): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const input = (event: unknown) => (typeof event === "string" || event instanceof Uint8Array ? event : JSON.stringify(event));

// A scratch home, state folder, cache, config and data folder, and the ways to run the hook in them.
class Box {
  readonly root = fresh("box");
  readonly data = join(this.root, "data");
  readonly home = join(this.root, "home");
  readonly state = join(this.root, "state");
  readonly cfg = join(this.root, "atlas.env");

  constructor({ log = "1" as string | null, machine = "box-a" as string | null, extra = "" } = {}) {
    for (const part of ["home", "state", "cache"]) mkdirSync(join(this.root, part));
    const lines = [`ATLAS_COMPOUND_DATA=${this.data}`];
    if (machine) lines.push(`ATLAS_MACHINE=${machine}`);
    if (log !== null) lines.push(`ATLAS_COMPOUND_LOG=${log}`);
    this.config(`${lines.join("\n")}\n${extra}`);
  }

  config(text: string): void {
    writeFileSync(this.cfg, text);
  }

  env(more: Record<string, string | undefined> = {}): Record<string, string> {
    const all = { PATH: BUN_PATH, HOME: this.home, XDG_STATE_HOME: this.state, XDG_CACHE_HOME: join(this.root, "cache"), ATLAS_CONFIG: this.cfg, ...more };
    return Object.fromEntries(Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined));
  }

  // The hook as a harness runs it: log-hook.sh, the event on stdin. It exits 0, prints nothing
  // (`{}` for Antigravity) and writes nothing to the home folder.
  run(event: unknown, { args = [] as string[], cwd = this.root, env = {} as Record<string, string | undefined>, launcher = LAUNCHER } = {}): void {
    const before = files(this.home);
    const done = spawnSync("/bin/sh", [launcher, ...args], { input: input(event), env: this.env(env), cwd, timeout: 30_000 });
    expect([done.status, done.stdout.toString(), done.stderr.toString()]).toEqual([0, args[0] === "antigravity" ? "{}\n" : "", ""]);
    expect(files(this.home)).toEqual(before);
  }

  // hook.ts alone, as the launcher starts it once the log is on.
  direct(event: unknown, env: Record<string, string> = {}): void {
    const before = files(this.home);
    const done = spawnSync(BUN, ["--no-env-file", "--no-install", HOOK, this.cfg], {
      input: input(event), env: { ...this.env(env), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, cwd: "/", timeout: 30_000,
    });
    expect([done.status, done.stdout.toString(), done.stderr.toString()]).toEqual([0, "", ""]);
    expect(files(this.home)).toEqual(before);
  }

  spawn(event: unknown): Bun.Subprocess<Blob, "pipe", "pipe"> {
    return Bun.spawn({ cmd: ["/bin/sh", LAUNCHER], stdin: new Blob([input(event)]), stdout: "pipe", stderr: "pipe", env: this.env(), cwd: this.root });
  }
}

async function quiet(procs: Bun.Subprocess<Blob, "pipe", "pipe">[]): Promise<void> {
  const outputs = await Promise.all(procs.map(async (p) => [await p.exited, await new Response(p.stdout).text(), await new Response(p.stderr).text()]));
  expect(new Set(outputs.map((o) => JSON.stringify(o)))).toEqual(new Set([JSON.stringify([0, "", ""])]));
}

// --- the credential corpus (byte for byte the one of the Python selftest) --------------------

// One positive and one negative case per redaction rule, by rule name: (text, what must be gone)
// and a text the rule must leave alone, which the other rules leave alone too.
const REDACTION: Record<string, [[string, string], string]> = {
  "private key block": [["echo '-----BEGIN RSA PRIVATE KEY-----\nMIIEow1\nabc2\n-----END RSA PRIVATE KEY-----' > k", "MIIEow1"], "cat key.pem && echo '-----BEGIN CERTIFICATE-----'"],
  "user part of a URL": [["git remote set-url origin https://tok@example.com/o/r.git", "tok@"], "git clone https://example.com/o/r.git"],
  "secret key in a code literal": [["node -e \"login({user: 'bob', password: 'a b'})\"", "a b"], "jq '{name: .user, id: .id}' f.json"],
  "-p password": [["mysql -uroot -phunter2 db", "hunter2"], "psql -p 5432 db && mkdir -p a/b"],
  "-a, -P or -w password": [["redis-cli -h db -a hunter2", "hunter2"], "ls -a && redis-cli -p 6379"],
  "SQL password": [["psql -c \"ALTER USER bob WITH PASSWORD 'hunter2'\"", "hunter2"], "grep -rn \"password\" src/ && echo password-reset"],
  "secret on standard input": [["docker login -u bob --password-stdin <<< hunter2", "hunter2"], "cat <<< hello && gh secret list"],
  "secret piped to a login": [["echo hunter2 | sudo -S apt update", "hunter2"], "echo \"$PW\" | sudo -S true && echo hi | sudo tee f"],
  "set with a secret name": [["setx API_KEY hunter2", "hunter2"], "set -x PATH /usr/bin && git config set core.editor vim"],
  "password in a sentence": [["say my password is hunter2 ok", "hunter2"], "the password field is required"],
  "aws configure set": [["aws configure set region_key plainword --profile x", "plainword"], "aws configure list; aws configure get region"],
  "gh secret set body": [["gh secret set DEPLOY_KEY --body plainword", "plainword"], "gh pr create -b notes --body text"],
  "machine login password": [["echo 'machine example.com login bob password hunter2' >> ~/.netrc", "hunter2"], "Fix the login form password validation"],
  "authorization or cookie header": [["printf 'Authorization: Basic YWxhZGRpbg' > h.txt", "YWxhZGRpbg"], "grep -rn Authorization src/"],
  "bearer value": [["say bearer abcdef123456 now", "abcdef123456"], "the bearer of news"],
  "-u user:password": [["curl -u alice:s3cret https://example.com", "s3cret"], "sort -u names.txt && curl -u alice https://example.com"],
  "proxy user or certificate of curl": [["curl -E client.pem:s3cret https://example.com", "s3cret"], "grep -E 'a:b' f.txt && sed -E 's/a:b/c/' f"],
  "flag with a secret name": [["db --password hunter2 --host db1", "hunter2"], "db --verbose value --host db1"],
  "value with a secret name": [["echo API_KEY: abc123", "abc123"], "grep -rn API_KEY src/ && echo password-reset"],
  "GitHub token": [["echo ghp_abcdefghijklmnopqrstuvwxyz0123456789", "ghp_abcdefghij"], "echo ghp_short"],
  "GitHub fine-grained token": [["echo github_pat_11ABCDEFG0abcdefghij_klmnopqrstuv", "github_pat_11"], "echo github_pat_x"],
  "sk- key": [["echo sk-test-abcdefghijklmnop", "sk-test-abc"], "echo sk-learn"],
  "Slack token": [["echo xoxb-1234567890-abcdefghij", "xoxb-1234"], "echo xoxo-hugs"],
  "Slack webhook": [["curl -d @m.json 'https://hooks.slack.com/services/T0A1/B0B2/zz9ab'", "B0B2/zz9ab"], "open https://hooks.slack.com/ && echo api.slack.com/services"],
  "Discord webhook": [["curl -d @m.json https://discord.com/api/webhooks/123/zz9ab-cd", "zz9ab"], "open https://discord.com/api/"],
  "Telegram bot token": [["curl https://api.telegram.org/bot123456:AAE-x_9abcdefghijklmnopqrstuvwxyz01/getMe", "AAE-x_9abc"], "curl https://api.telegram.org/bot/help"],
  "AWS access key id": [["echo AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGH"], "echo AKIA123"],
  "GitLab token": [["echo glpat-abcdefghij0123456789", "glpat-abcdefghij"], "echo glpat-short"],
  "Google API key": [["echo AIzaAbCdEfGhIjKlMnOpQrStUvWxYz012345678", "AIzaAbCdEfGh"], "echo AIzaShort"],
  "Hugging Face token": [["echo hf_abcdefghijklmnopqrstuvwxyz01234", "hf_abcdefghij"], "echo hf_short && cat hf_config.json"],
  "Stripe key": [["echo sk_live_abcdefghij0123456789", "sk_live_abcdef"], "echo sk_live_ && pk_test_x"],
  "Vault token": [["vault login hvs.CAESIabcdefghijklmnopqrstuv", "CAESIabc"], "echo hvs.short"],
  "crates.io token": [["cargo login cio" + "AbCdEfGhIjKlMnOpQrStUvWxYz012345", "cioAbCdEf"], "cargo login && echo cio"],
  "credential in a query string": [["curl 'https://acct.blob.core.windows.net/c/f?sv=2024&sig=Zm9vYmFy'", "Zm9vYmFy"], "open https://example.com/docs/signature-keys"],
  "JSON web token": [["echo eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123", "eyJhbGciOiJIUzI1NiJ9"], "echo eyJhbGci"],
  "query-string value": [["curl 'https://example.com/cb?ticket=abc123&x=1#top'", "abc123"], "curl 'https://example.com/a?x' -X GET"],
  "assignment with a long opaque value": [["RELEASE=a1b2c3d4e5f6g7h8i9j0k1l2m3 ./run.sh", "a1b2c3d4e5f6"], "echo a1b2c3d4e5f6g7h8i9j0k1l2m3"],
  "long hex run": [["git show 0123456789abcdef0123456789abcdef01234567", "0123456789abcdef0123"], "git show 0123456789abcdef0123456789abcde 11111111-2222-4333-8444-555555555555"],
  "long base64 run": [["echo QWxhZGRpbjpvcGVuIHNlc2FtZQ/abc123XYZabc123XYZabc123XYZ== | base64 -d", "QWxhZGRpbjpv"], "cat /private/tmp/demo/s/123456789012/scratch/notes/work/note.txt /var/folders/ab/c1d2e3f4g5h6i7j8k9l0m1n2o3p4q5/T/tmp.AbCd1234 /home/someone/code/toolShed2/plugins/demoPlugin3/skills/x.md ~/.claude/projects/-Users-sam-Code-tide-desk-v2-Workspace-Repo/memory/MEMORY.md"],
};
// Command lines with a credential in each common place and in awkward spellings, and what must be gone
// from each. The values are plain words on purpose: only the place says they are secrets.
const COMMAND_SECRETS: [string, string][] = [
  ["export API_TOKEN=plainword", "plainword"], ["export GITHUB_TOKEN='two words' && ./run.sh", "two words"],
  ["export DB_PASSWORD=\"two words\"", "two words"], ["API_KEY=plainword ./run.sh", "plainword"],
  ["docker run -e DB_PASSWORD=plainword img", "plainword"], ["docker run --env API_SECRET=plainword img", "plainword"],
  ["bash -lc 'API_TOKEN=plainword cmd'", "plainword"], ["curl -H 'Authorization: Basic plainword' https://example.com", "plainword"],
  ["curl -H \"Authorization: Bearer plain.word-1\" https://example.com", "plain.word-1"],
  ["curl -H 'X-Api-Key: plainword' https://example.com", "plainword"], ["curl -H \"X-Api-Key: plainword\" https://example.com", "plainword"],
  ["curl --header 'Cookie: sid=plainword' https://example.com", "plainword"], ["curl -u alice:plainword https://example.com", "plainword"],
  ["curl --user alice:plainword https://example.com", "plainword"], ["mysql -uroot -pplainword db", "plainword"],
  ["mysql -u root -p plainword db", "plainword"], ["mariadb -pplainword", "plainword"], ["mysqldump -p plainword db", "plainword"],
  ["sshpass -p plainword ssh host", "plainword"], ["psql postgres://bob:plainword@db.example.com/app", "plainword"],
  ["git clone https://bob:plainword@example.com/o/r.git", "plainword"],
  ["git remote set-url origin https://plainword@example.com/o/r.git", "plainword"],
  ["docker login -u bob -p plainword registry.example.com", "plainword"], ["gh secret set NAME --body plainword", "plainword"],
  ["gh secret set NAME -b plainword", "plainword"], ["gh secret set NAME --body=plainword", "plainword"],
  ["gh secret set NAME --body 'two words'", "two words"], ["aws configure set aws_secret_access_key plainword", "plainword"],
  ["curl -d '{\"password\": \"plainword\", \"user\": \"bob\"}' https://example.com", "plainword"],
  ["curl -d \"{\\\"password\\\": \\\"two words\\\"}\" https://example.com", "two words"],
  ["curl --data 'password=plainword&user=bob' https://example.com", "plainword"], ["curl -dtoken=plainword https://example.com", "plainword"],
  ["curl -F token=plainword https://example.com", "plainword"], ["curl --json '{\"token\": \"plainword\"}' https://example.com", "plainword"],
  ["echo 'machine example.com login bob password plainword' >> ~/.netrc", "plainword"],
  ["cat > key.pem <<'EOF'\n-----BEGIN OPENSSH PRIVATE KEY-----\nplainword\n-----END OPENSSH PRIVATE KEY-----\nEOF", "plainword"],
  ["curl 'https://example.com/a?ticket=plainword'", "plainword"], ["curl https://example.com/a?x=1&pin=plainword", "plainword"],
  ["tool --password=ab,cd", ",cd"], ["tool --password=ab,cd --verbose", "ab,cd"], ["tool --password 'two words'", "two words"],
  ["tool --password \"two words\"", "two words"], ["tool --password plainword", "plainword"], ["tool --password=plainword", "plainword"],
  ["{\"password\":\"plainword\",\"user\":\"bob\"}", "plainword"], ["export PASSWORD=plainword", "plainword"],
  ["tool --token=a,b}c]d --verbose", "b}c]d"], ["echo {token: plainword}", "plainword"],
  ["curl -su alice:plainword https://example.com", "plainword"], ["curl -fsSLu me:plainword https://example.com", "plainword"],
  ["curl -u :plainword https://example.com", "plainword"], ["curl -u 'demo:blue marble' https://example.com", "marble"],
  ["curl -u \"demo:blue marble\" https://example.com", "blue"],
  ["doctl auth init -t dop_v1_0123456789abcdef0123456789abcdef", "0123456789abcdef0123"],
  ["python -c \"import requests; requests.get(u, headers={'X-Api-Key': 'plainword'})\"", "plainword"],
  ["node -e \"const o={password: 'plainword'}; login(o)\"", "plainword"], ["python -c 'd=[{\"token\": \"plainword\"}]'", "plainword"],
  ["python -c 'h={\"Authorization\": \"Basic plainword\"}'", "plainword"], ["tool --db-pw plainword", "plainword"],
  ["node -e \"connect({pwd: 'plain word'})\"", "plain word"], ["echo PW: plainword", "plainword"],
  ["curl -U bob:plainword https://example.com", "plainword"], ["curl --proxy-user bob:plainword https://example.com", "plainword"],
  ["curl --cert client.pem:plainword https://example.com", "plainword"], ["curl -sE client.pem:plainword https://example.com", "plainword"],
  ["node -e \"const auth={password:'plainword'}\"", "plainword"], ["python -c \"f({'password': r'plain word'})\"", "plain word"],
  ["node -e \"f({dbPwd: 'plain word'})\"", "plain word"], ["node -e \"f({token: `plain word`})\"", "plain word"],
  ["curl -U bob:amber -E client.pem:plainword https://example.com", "plainword"],
  ["curl -E client.pem:amber -U bob:plainword https://example.com", "plainword"],
  ["curl 'https://example.com/?a=1&b=2' -E client.pem:plainword", "plainword"],
  ["curl --cert 'Team Files/client.pem:plain word' https://example.com", "plain word"], ["curl -U 'amy:plain word' https://e.com", "plain word"],
  ["curl https://hooks.slack-gov.com/services/T0/B0/plainword", "plainword"], ["curl HTTPS://HOOKS.SLACK.COM/services/T/B/plainword", "plainword"],
  ["echo 123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11", "ABC-DEF1234"], ["curl -nE client.pem:plainword https://example.com", "plainword"],
  ["curl -pU sam:plainword https://example.com", "plainword"], ["curl --proxy-user \\\n  sam:plainword https://example.com", "plainword"],
  ["curl -U \\\n sam:plainword https://e.com", "plainword"], ["python -c 'send({\"password\": \"\"\"plain word\"\"\"})'", "plain word"],
  ["python -c \"f({'token': '''plain word'''})\"", "plain word"],
  ["python -c \"send({'password': \\\"\\\"\\\"plain word\\\"\\\"\\\"})\"", "plain word"],
  ["curl https://example.com/123456789:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789ab", "ABCdefGHI"], ["export PASSWORD=\"plain word\nls", "plain word"],
  ["export TOKEN='plain word", "plain word"],
  ["echo '-----BEGIN PGP PRIVATE KEY BLOCK-----\nplainword\n-----END PGP PRIVATE KEY BLOCK-----'", "plainword"],
  ["mongosh -u bob -p plainword", "plainword"], ["sqlcmd -S db -U sa -P plainword", "plainword"], ["az login -u app -p plainword", "plainword"],
  ["ldapsearch -D cn=admin -w plainword -b dc=x", "plainword"], ["zip -P plainword out.zip f", "plainword"],
  ["mysql -e \"CREATE USER bob IDENTIFIED BY 'plain word'\"", "plain word"], ["gh secret set NAME <<< plainword", "plainword"],
  ["printf plainword | gh auth login --with-token", "plainword"], ["set -x PASSWORD plainword", "plainword"],
  ["yarn config set npmAuthToken plainword", "plainword"], ["echo 'the password was plainword'", "plainword"],
  ["CREATE USER \"alice\" WITH PASSWORD 'plain word';", "plain word"], ["ALTER USER 'bob'@'localhost' WITH PASSWORD 'plainword'", "plainword"],
  ["CREATE ROLE app\n  WITH LOGIN PASSWORD 'plainword';", "plainword"],
];
// What the rules must leave alone, byte for byte.
const COMMAND_PLAIN = [
  "psql -p 5432 -h db1 db", "mkdir -p a/b", "docker ps -p", "docker run -d img", "cut -d , -f 1 file.csv", "FOO=bar make",
  "export PATH=/usr/local/bin:$PATH", "docker run -e MODE=fast img", "curl -H 'Accept: application/json' u",
  "curl -d '{\"name\": \"bob\"}' https://example.com", "grep -H needle file.txt", "git clone https://example.com/o/r.git", "git log --format=%H",
  "ls -la src", "echo \"$TOKEN\" | docker login -u bob --password-stdin", "echo 'Click Reset password \"Confirm new\" to finish'",
  "grep -rn \"user's password 'reset'\" docs", "aws configure list", "test \"$a\" == \"$b\"", "pytest --stepwise tests", "tool --upward 3",
  "cd \"$(pwd)/sub\"", "grep -rnE 'id:[0-9]+' src", "psql -U postgres db", "docker run -v \"$PWD:/work\" image",
  "kubectl cp default/bot1:logs/output .", "curl -XDELETE https://example.com/items/1", "curl -XPUT https://example.com/x",
  "echo plainword | tool login",
];
// Text the log keeps, through the redaction rules.
const KEPT = {
  prompt: "PROMPT-TEXT fix the flaky test in the billing module", skill_args: "SKILL-ARGS-TEXT", error: "ERROR-TEXT of a failed call",
};
// Text that stands for what the log must never hold, each in a place the hook is given and must not copy.
const NEVER = {
  output: "OUTPUT-TEXT of a command", file: "FILE-CONTENT line one", old: "OLD-CONTENT to replace",
  agent_prompt: "AGENT-PROMPT-TEXT look at the parser", agent_reply: "AGENT-REPLY-TEXT all done", last: "LAST-MESSAGE-TEXT of the turn",
  description: "SHELL-DESCRIPTION-TEXT", mcp: "MCP-VALUE-TEXT", heredoc: "HEREDOC-BODY-TEXT", herestring: "HERE-STRING-TEXT",
  patch: "PATCH-BODY-TEXT", query_string: "QUERY-STRING-TEXT", fetch_prompt: "FETCH-PROMPT-TEXT", env: "ENV-VALUE-TEXT",
  transcript: "TRANSCRIPT-TEXT of an answer", secret: "hunter2-SECRET-VALUE",
};
// Keys whose value says what the event is, names a file the hook reads, or is an id or a name a harness
// makes: the privacy test leaves them as the fixtures have them.
const UNPLANTED = new Set([
  "hook_event_name", "hookEventName", "tool_name", "toolName", "name", "cwd", "transcript_path", "transcriptPath", "agent_transcript_path",
  "session_id", "sessionId", "conversationId", "rootConversationId", "tool_use_id", "toolUseId", "id", "agent_id", "agentId", "subagentId",
  "subagent_id", "model", "modelName", "resolvedModel", "skill", "subagent_type", "agentType", "agent_type", "subagentType", "source", "reason",
  "terminationReason",
]);

// --- events in the shapes the four harnesses send (every value invented) ----------------------

function claudeEvents(work: string, transcript: string, agentTranscript: string): Json[] {
  const base = { session_id: "11111111-2222-4333-8444-555555555555", transcript_path: transcript, cwd: work };
  const turn = { ...base, prompt_id: "aaaaaaaa-1111-4222-8333-444444444444", permission_mode: "default", effort: { level: "medium" } };
  const sub = { ...turn, agent_id: "a1b2c3d4e5f6a7b8c", agent_type: "general-purpose" };
  const agentInput = { description: "Check the parser", prompt: NEVER.agent_prompt, subagent_type: "general-purpose", run_in_background: false };
  return [
    { ...base, hook_event_name: "SessionStart", source: "startup" },
    { ...turn, hook_event_name: "UserPromptSubmit", prompt: KEPT.prompt },
    { ...turn, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "toolu_01" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_01", duration_ms: 697,
      tool_input: { command: "echo hi", description: NEVER.description },
      tool_response: { stdout: NEVER.output, stderr: "", interrupted: false, isImage: false } },
    { ...turn, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_use_id: "toolu_02", duration_ms: 17,
      tool_input: { command: "ls /nowhere-zzz" }, is_interrupt: false, error: `Exit code 1\nls: /nowhere-zzz: ${KEPT.error}` },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "toolu_03", duration_ms: 4, tool_input: { file_path: `${work}/note.txt` },
      tool_response: { type: "text", file: { filePath: `${work}/note.txt`, content: NEVER.file, numLines: 2, startLine: 1, totalLines: 2 } } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Write", tool_use_id: "toolu_04", duration_ms: 9,
      tool_input: { file_path: `${work}/new.txt`, content: `${NEVER.file}\nline two\n` },
      tool_response: { type: "create", filePath: `${work}/new.txt`, content: NEVER.file } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Edit", tool_use_id: "toolu_05", duration_ms: 6,
      tool_input: { file_path: `${work}/new.txt`, old_string: NEVER.old, new_string: NEVER.file, replace_all: true },
      tool_response: { filePath: `${work}/new.txt`, oldString: NEVER.old, newString: NEVER.file } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Skill", tool_use_id: "toolu_06", duration_ms: 7,
      tool_input: { skill: "demo-plugin:demo", args: KEPT.skill_args }, tool_response: { success: true, commandName: "demo-plugin:demo" } },
    { ...base, prompt_id: turn.prompt_id, hook_event_name: "SubagentStart", agent_id: sub.agent_id, agent_type: "general-purpose" },
    { ...sub, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_07", duration_ms: 13,
      tool_input: { command: "echo sub" }, tool_response: { stdout: NEVER.output, stderr: "" } },
    { ...sub, hook_event_name: "SubagentStop", stop_hook_active: false, agent_transcript_path: agentTranscript,
      last_assistant_message: NEVER.last, background_tasks: [], session_crons: [] },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Agent", tool_use_id: "toolu_08", duration_ms: 1570, tool_input: agentInput,
      tool_response: { status: "completed", prompt: NEVER.agent_prompt, agentId: sub.agent_id, agentType: "general-purpose",
        content: [{ type: "text", text: NEVER.agent_reply }], resolvedModel: "claude-test-1", totalDurationMs: 1568, totalTokens: 34694,
        totalToolUseCount: 1, usage: { input_tokens: 2, output_tokens: 4 } } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Grep", tool_use_id: "toolu_09", duration_ms: 21,
      tool_input: { pattern: "def main", path: `${work}/src`, glob: "*.txt", output_mode: "content" },
      tool_response: { mode: "content", content: NEVER.output, numLines: 3 } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Glob", tool_use_id: "toolu_10", duration_ms: 5,
      tool_input: { pattern: "**/*.md" }, tool_response: { filenames: [`${work}/a.md`], numFiles: 1 } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "WebFetch", tool_use_id: "toolu_11", duration_ms: 800,
      tool_input: { url: `https://bob:${NEVER.secret}@docs.example.com:8443/guide/start?q=${NEVER.query_string}#top`, prompt: NEVER.fetch_prompt },
      tool_response: { bytes: 1200, code: 200, result: NEVER.output } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "WebSearch", tool_use_id: "toolu_12", duration_ms: 900,
      tool_input: { query: "posix append atomic" }, tool_response: { results: [NEVER.output] } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "mcp__notes__create_page", tool_use_id: "toolu_13", duration_ms: 40,
      tool_input: { title: NEVER.mcp, body: NEVER.mcp.repeat(3), tags: ["a", "b"], draft: true }, tool_response: [{ type: "text", text: NEVER.output }] },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "NoteBoard", tool_use_id: "toolu_14", duration_ms: 1,
      tool_input: { items: [{ content: NEVER.mcp }] }, tool_response: { ok: true } },
    { ...turn, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: NEVER.last },
    { ...base, prompt_id: turn.prompt_id, hook_event_name: "SessionEnd", reason: "other" },
  ];
}

function codexEvents(work: string, transcript: string): Json[] {
  const base = { session_id: "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", transcript_path: transcript, cwd: work };
  const turn = { ...base, turn_id: "0aaaaaaa-0000-7111-8222-333333333333", model: "gpt-test-1", permission_mode: "bypassPermissions" };
  const patch = `*** Begin Patch\n*** Add File: made.txt\n+${NEVER.patch}\n*** Update File: src/app.txt\n@@\n-${NEVER.old}\n+${NEVER.patch}\n`
    + " *** Add File: not-a-header.txt\n*** Move to: src/main.txt\n*** Delete File: old.txt\n*** End Patch";
  return [
    { ...base, hook_event_name: "SessionStart", model: "gpt-test-1", permission_mode: "bypassPermissions", source: "startup" },
    { ...turn, hook_event_name: "UserPromptSubmit", prompt: KEPT.prompt },
    { ...turn, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "exec-01" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "exec-01", tool_response: `${NEVER.output}\n` },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat build.log" }, tool_use_id: "exec-02",
      tool_response: "a log that says Exit code: 7 in its own text\n" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: patch }, tool_use_id: "exec-03",
      tool_response: "Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess. Updated the following files:\nA made.txt\n" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat build.log" }, tool_use_id: "exec-04",
      tool_response: "Exit code: 7\nWall time: 0 seconds\nOutput:\n" },
    { ...turn, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: NEVER.last },
    { ...base, hook_event_name: "SessionEnd", reason: "other" },
  ];
}

// A Grok event: camelCase keys, plus the snake_case copies Grok adds for the keys Claude Code uses.
function grok(event: string, pascal: string, fields: Json): Json {
  const mirror: Record<string, string> = { sessionId: "session_id", transcriptPath: "transcript_path", permissionMode: "permission_mode",
    toolName: "tool_name", toolInput: "tool_input", toolResult: "tool_response", toolUseId: "tool_use_id", durationMs: "duration_ms",
    lastAssistantMessage: "last_assistant_message" };
  const full: Json = { hookEventName: event, hook_event_name: pascal, timestamp: "2030-01-02T03:04:05.000000+00:00", permissionMode: "default", ...fields };
  for (const [camel, snake] of Object.entries(mirror)) if (camel in full) full[snake] = full[camel];
  return full;
}

function grokEvents(work: string): Json[] {
  const [parent, child] = ["0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888"];
  const main = { sessionId: parent, cwd: work, workspaceRoot: work, transcriptPath: `${work}/.grok-session/updates.jsonl` };
  const kid = { sessionId: child, cwd: work, workspaceRoot: work, subagentType: "general-purpose" };
  const shell = (command: string, code: number) => ({ type: "Bash", output: [104, 105, 10], output_for_prompt: `exit: ${code}\n${NEVER.output}`,
    exit_code: code, command, timed_out: false, current_dir: work });
  const spawn = { description: "Check the parser", prompt: NEVER.agent_prompt, background: false };
  return [
    grok("session_start", "SessionStart", { source: "new", sessionId: parent, cwd: work, workspaceRoot: work }),
    grok("user_prompt_submit", "UserPromptSubmit", { prompt: KEPT.prompt, promptId: "p-1", sessionId: parent, cwd: work }),
    grok("pre_tool_use", "PreToolUse", { toolName: "run_terminal_command", toolUseId: "call-01", toolInput: { command: "echo hi" }, ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-01", durationMs: 135,
      toolInput: { command: "echo hi", description: NEVER.description }, toolResult: shell("echo hi", 0), ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-02", durationMs: 128,
      toolInput: { command: "ls /nowhere-zzz" }, toolResult: shell("ls /nowhere-zzz", 1), ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "read_file", toolUseId: "call-03", durationMs: 4, toolInput: { target_file: "./note.txt" },
      toolResult: { type: "ReadFile", FileContent: { content: NEVER.file, raw_output: NEVER.file, total_lines: 1, absolute_path: `${work}/note.txt` } }, ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "notes__create_page", toolUseId: "call-04", durationMs: 30,
      toolInput: { title: NEVER.mcp }, toolResult: NEVER.output, ...main }),
    grok("post_tool_use_failure", "PostToolUseFailure", { toolName: "grep", toolUseId: "call-05", toolInput: { pattern: "x(" },
      error: `Tool \`grep\` failed to start\n${KEPT.error}`, ...main }),
    grok("subagent_start", "SubagentStart", { subagentId: child, subagentType: "general-purpose", description: "Check the parser", ...main }),
    grok("user_prompt_submit", "UserPromptSubmit", { prompt: KEPT.prompt, promptId: "p-2", ...kid }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-06", durationMs: 126,
      toolInput: { command: "echo sub" }, toolResult: shell("echo sub", 0), ...kid }),
    grok("subagent_stop", "SubagentStop", { subagentId: child, phase: "gate", stopHookActive: false, lastAssistantMessage: NEVER.last, ...kid }),
    grok("session_end", "SessionEnd", { reason: "shutdown", ...kid }),
    grok("post_tool_use", "PostToolUse", { toolName: "spawn_subagent", toolUseId: "call-07", durationMs: 4473, toolInput: spawn,
      toolResult: { type: "SubagentCompleted", output: NEVER.agent_reply, subagent_id: child, subagent_type: "general-purpose", tool_calls: 1, turns: 1, duration_ms: 4008 },
      ...main }),
    grok("stop", "Stop", { reason: "end_turn", lastAssistantMessage: NEVER.last, ...main }),
    grok("session_end", "SessionEnd", { reason: "shutdown", ...main }),
  ];
}

const [AGY_PARENT, AGY_CHILD] = ["0ccccccc-1111-4222-8333-444444444444", "0ccccccc-5555-4666-8777-888888888888"];

// An Antigravity session in the shape agy 1.5.25 sends (synthetic: names and texts made up).
function agyEvents(work: string, transcript: string): Json[] {
  const base = { conversationId: AGY_PARENT, rootConversationId: AGY_PARENT, cwd: work, workspacePaths: [work], modelName: "gemini-test-high",
    transcriptPath: transcript, artifactDirectoryPath: `${work}/.artifacts`, lastUserInput: KEPT.prompt };
  const kid = { ...base, conversationId: AGY_CHILD };
  const call = (name: string, args: Json, id: string, more: Json) => ({ ...base, hookEventName: "PostToolUse", stepIdx: 2, toolCall: { args, id, name }, ...more });
  return [
    { ...base, hookEventName: "SessionStart" },
    { ...base, hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 1 },
    { ...base, hookEventName: "PreToolUse", stepIdx: 2, toolCall: { args: { CommandLine: "echo hi" }, id: "call_01", name: "run_command" } },
    call("run_command", { CommandLine: "echo hi", WaitMsBeforeAsync: 5000, toolSummary: NEVER.description }, "call_01",
      { error: "", result: `Command exited with code 0.\n\nCommand output:\n${NEVER.output}\r\n` }),
    { ...base, hookEventName: "PostInvocation", invocationNum: 0, initialNumSteps: 1 },
    { ...base, hookEventName: "PreInvocation", invocationNum: 1, initialNumSteps: 3 },
    call("run_command", { CommandLine: "ls /nowhere-zzz" }, "call_02", { error: "", result: `Command exited with code 2.\n\nCommand output:\n${NEVER.output}` }),
    call("read_file", { Path: `${work}/note.txt` }, "call_03", { error: "", result: NEVER.file }),
    call("replace_file_content", { TargetFile: `${work}/note.txt`, Instruction: NEVER.description,
      ReplacementChunks: [{ TargetContent: NEVER.old, ReplacementContent: NEVER.file }] }, "call_04", { error: "", result: NEVER.output }),
    call("grep_search", { SearchPath: work, Query: "def main" }, "call_05", { error: `grep failed\n${KEPT.error}`, result: "" }),
    call("call_mcp_tool", { ServerName: "notes", ToolName: "create_page", Arguments: { title: NEVER.mcp } }, "call_06", { error: "", result: NEVER.output }),
    { ...kid, hookEventName: "PostToolUse", toolCall: { args: { CommandLine: "echo sub" }, id: "call_07", name: "run_command" },
      error: "", result: "Command exited with code 0.\n\nCommand output:\nsub\n" },
    { ...base, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", fullyIdle: true, continuationActive: false, error: "", executionNum: 0 },
  ];
}

// transcript_full.jsonl as agy writes it: one step a line, a model call's tokens on its step.
function agyTranscript(path: string, pad = ""): void {
  const step = (i: number, type: string, more: Json) => JSON.stringify({ step_index: i, source: "MODEL", type, status: "DONE", created_at: "2030-01-02T03:04:05Z", ...more });
  write(path, [
    JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: KEPT.prompt }),
    step(1, "PLANNER_RESPONSE", { model: "gemini-test-low", input_tokens: 14000, cache_read_tokens: 0, output_tokens: 200,
      thinking: NEVER.transcript, tool_calls: [{ name: "run_command", args: { CommandLine: "echo hi" } }] }),
    step(2, "GENERIC", { status: "ERROR", error: NEVER.output, ...(pad ? { pad } : {}) }),
    step(3, "PLANNER_RESPONSE", { model: "gemini-test-high", input_tokens: 2300, cache_read_tokens: 11900, output_tokens: 40, thinking: NEVER.transcript }),
  ].join("\n") + "\n");
}

// The fields the expectations below compare.
const brief = (r: Json) => ["agent", "event", "tool", "tool_class", "ok", "exit", "duration_ms"].map((k) => r[k] ?? null);
const _ = null;

const CLAUDE_WANT = [
  ["claude", "session_start", _, _, _, _, _], ["claude", "prompt", _, _, _, _, _], ["claude", "tool", "Bash", "shell", true, _, 697],
  ["claude", "tool", "Bash", "shell", false, 1, 17], ["claude", "tool", "Read", "read", true, _, 4], ["claude", "tool", "Write", "write", true, _, 9],
  ["claude", "tool", "Edit", "edit", true, _, 6], ["claude", "tool", "Skill", "skill", true, _, 7], ["claude", "subagent_start", _, _, _, _, _],
  ["claude", "tool", "Bash", "shell", true, _, 13], ["claude", "subagent_stop", _, _, _, _, _], ["claude", "tool", "Agent", "agent", true, _, 1570],
  ["claude", "tool", "Grep", "search", true, _, 21], ["claude", "tool", "Glob", "search", true, _, 5], ["claude", "tool", "WebFetch", "web", true, _, 800],
  ["claude", "tool", "WebSearch", "web", true, _, 900], ["claude", "tool", "mcp__notes__create_page", "mcp", true, _, 40],
  ["claude", "tool", "NoteBoard", "other", true, _, 1], ["claude", "session_end", _, _, _, _, _],
];
const CODEX_WANT = [
  ["codex", "session_start", _, _, _, _, _], ["codex", "prompt", _, _, _, _, _],
  ["codex", "tool", "Bash", "shell", _, _, _], // Codex does not say how a command ended
  ["codex", "tool", "Bash", "shell", _, _, _], // "Exit code: 7" in the command's own output is not a status
  ["codex", "tool", "apply_patch", "edit", true, 0, _], // the header Codex writes is
  ["codex", "tool", "Bash", "shell", _, _, _], // nor is a file that starts like that header
  ["codex", "session_end", _, _, _, _, _],
];
const GROK_WANT = [
  ["grok", "session_start", _, _, _, _, _], ["grok", "prompt", _, _, _, _, _], ["grok", "tool", "run_terminal_command", "shell", true, 0, 135],
  ["grok", "tool", "run_terminal_command", "shell", false, 1, 128],
  ["grok", "tool", "read_file", "read", _, _, 4], // Grok does not say whether a read worked
  ["grok", "tool", "notes__create_page", "mcp", _, _, 30], ["grok", "tool", "grep", "search", false, _, _], ["grok", "subagent_start", _, _, _, _, _],
  ["grok", "prompt", _, _, _, _, _], ["grok", "tool", "run_terminal_command", "shell", true, 0, 126], ["grok", "subagent_stop", _, _, _, _, _],
  ["grok", "session_end", _, _, _, _, _], ["grok", "tool", "spawn_subagent", "agent", _, _, 4473], ["grok", "session_end", _, _, _, _, _],
];
const AGY_WANT = [
  ["antigravity", "session_start", _, _, _, _, _],
  ["antigravity", "prompt", _, _, _, _, _], // the first model call of the turn only
  ["antigravity", "tool", "run_command", "shell", true, 0, _], ["antigravity", "tool", "run_command", "shell", false, 2, _],
  ["antigravity", "tool", "read_file", "read", true, _, _], // an empty error: it worked
  ["antigravity", "tool", "replace_file_content", "edit", true, _, _], ["antigravity", "tool", "grep_search", "search", false, _, _],
  ["antigravity", "tool", "call_mcp_tool", "mcp", true, _, _], ["antigravity", "tool", "run_command", "shell", true, 0, _],
  ["antigravity", "turn_end", _, _, _, _, _],
];

const tool = (more: Json) => build({ hook_event_name: "PostToolUse", session_id: "s", cwd: "/w", ...more }, "box-a", undefined, 0) as Json;
const bash = (command: unknown, more: Json = {}) => tool({ tool_name: "Bash", tool_input: { command }, ...more });
const noNet = (text: string) => rules().filter((r) => !r.net).reduce((done, r) => r.apply(done), text);

// The best of five runs, in ms, so a busy machine does not fail a time check.
function best(work: () => void): number {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    work();
    times.push(performance.now() - started);
  }
  return Math.min(...times);
}

// --- redaction -------------------------------------------------------------------------------

describe("redaction", () => {
  test("every rule has a positive and a negative case, alone and with all rules", () => {
    expect(Object.keys(REDACTION).sort()).toEqual(rules().map((r) => r.name).sort());
    for (const rule of rules()) {
      const [[text, secret], plain] = REDACTION[rule.name];
      const alone = rule.apply(text);
      expect([rule.name, alone.includes(secret), alone.includes(MARK)]).toEqual([rule.name, false, true]);
      expect(rule.apply(plain)).toBe(plain);
      expect([rule.name, redact(text).includes(secret)]).toEqual([rule.name, false]);
      expect(redact(plain)).toBe(plain);
    }
  });

  test("every planted credential goes, every plain command stays byte for byte", () => {
    for (const [text, secret] of COMMAND_SECRETS) expect([text, redact(text).includes(secret)]).toEqual([text, false]);
    for (const text of COMMAND_PLAIN) expect(redact(text)).toBe(text);
  });

  test("a Claude Code project folder is path segments, a token elsewhere stays a token", () => {
    const slug = "~/.claude/projects/-private-var-folders-q1-a2b3c4d5e6f7g8h9i0j1k2l3m4-T-tmpXy9-repo/memory/MEMORY.md";
    expect(keep(slug, 300)).toBe(slug);
    const token = "AbCdEf0123456789-GhIjKlMnOpQrStUvWxYz98765";
    for (const text of [`~/.claude/projects/${token}/memory/MEMORY.md`, `~/.claude/notes/-${token}/x.md`, `cat /tmp/-${token}`]) {
      expect(redact(text).includes(token.slice(-20))).toBe(false);
    }
  });

  test("what a redaction keeps: names, the rest of a line, query names", () => {
    expect(redact("curl -H 'X-Api-Key: plainword' https://example.com")).toBe("curl -H 'X-Api-Key: [redacted]' https://example.com");
    expect(redact("tool --password=ab,cd --verbose")).toBe("tool --password=[redacted] --verbose");
    expect(redact("curl 'https://example.com/a?ticket=x1&page=2'")).toBe("curl 'https://example.com/a?ticket=[redacted]&page=[redacted]'");
  });

  test("without the net a hash, a checksum and a query string stay, a credential still goes", () => {
    const plain = `git show 0123456789abcdef0123456789abcdef01234567 && curl 'https://example.com/a?page=2' sha256:${"ab".repeat(32)}`;
    expect(noNet(plain)).toBe(plain);
    expect(redact(plain)).not.toBe(plain);
    for (const [text, secret] of COMMAND_SECRETS.slice(0, 30)) expect([text, noNet(text).includes(secret)]).toEqual([text, false]);
  });

  test("redacting twice changes nothing, no rule eats another rule's mark", () => {
    const once = redact("curl -H 'Authorization: Bearer abc.def-123' -u bob:pw https://bob:pw@example.com TOKEN=abc 'https://e.com/?a=b'");
    expect(redact(once)).toBe(once);
    expect(once.split("[redacted]]").length + once.split("[[redacted]").length).toBe(2);
  });

  test("keep(): redact, then cut within the cap, the mark included", () => {
    expect(keep(`TOKEN=${"a".repeat(600)}`, 20)).toBe("TOKEN=[redacted]");
    expect(keep("word ".repeat(200), 23)).toBe("word word word word wo…");
    expect(chars(keep("x ".repeat(2500), 300) ?? "")).toBe(300);
    const text = "x ".repeat(2040) + "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    expect([text.length > SCAN, keep(text, 5000)?.includes("ghp_")]).toEqual([true, false]);
    expect([keep(null, 5), keep(7, 5), keep(["a"], 5)]).toEqual([undefined, undefined, undefined]);
  });

  test("the rules stay fast on hostile input", () => {
    const nasty = ["a.".repeat(2048), "a-".repeat(2048), `--${"a".repeat(4000)}`, "x".repeat(4096), "=".repeat(4096), "a=b ".repeat(1000),
      "://".repeat(1300), "-----BEGIN PRIVATE KEY-----".repeat(150), '"'.repeat(4096), "key".repeat(1300), "curl ".repeat(820),
      "curl -E".repeat(586), "/bot1".repeat(820), `{${"a".repeat(4095)}`, "{token:".repeat(585), ",pw".repeat(1365), "123456:".repeat(585)];
    const started = performance.now();
    for (const text of nasty) keep(text, 500);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test("a crafted 4,096-character command goes through keep() and the lookup parser in under 100 ms", () => {
    const brain = makeBrain(tmpdir(), "", "");
    const crafted = ["A=1 ".repeat(1024), `curl ${"-d a ".repeat(818)}`, `mysql ${"-p a ".repeat(818)}`, "a=$(".repeat(1024), `x=${"(".repeat(4094)}`,
      "&a=".repeat(1365), "-H 'a:".repeat(682), "curl ".repeat(819), "curl -E a".repeat(455), `cat ${"a.md ".repeat(818)}`,
      `qmd query '${"a ".repeat(2040)}'`, "cd a; ".repeat(682), `cat ${"'a' ".repeat(1023)}`, `sed ${"skills/".repeat(584)}`,
      `cd ${"a".repeat(990)} && cat x`, `bash -lc '${"git status; ".repeat(340)}`, `sed -e ${"x ".repeat(2044)}`];
    for (const long of crafted) {
      const command = long.slice(0, 4096);
      expect([command.slice(0, 12), best(() => (keep(command, COMMAND_MAX), shellEvents(command, "/", brain))) < 100]).toEqual([command.slice(0, 12), true]);
    }
    expect(best(() => shellEvents(`${"A=1 ".repeat(100_000)}cat x.md`, "/", brain))).toBeLessThan(100);
  });
});

// --- one record, built in this process -------------------------------------------------------

describe("record", () => {
  test("a shell command keeps its text, redacted and capped, and its length", () => {
    expect(bash("ls -la").args).toEqual({ command: "ls -la", command_chars: 6 });
    for (const [text, secret] of COMMAND_SECRETS) {
      const args = bash(text).args;
      expect([text, args.command.includes(secret), args.command_chars]).toEqual([text, false, chars(text)]);
    }
    for (const text of COMMAND_PLAIN) expect(bash(text).args.command).toBe(text);
    expect(bash(["bash", "-lc", "git log --oneline | head -3"]).args).toEqual({ command: "bash -lc 'git log --oneline | head -3'", command_chars: 38 });
    expect(tool({ tool_name: "Bash", tool_input: { command: "sleep 9", run_in_background: true } }).args.background).toBe(true);
    const long = bash(`echo ${"word ".repeat(1000)}`).args;
    expect([chars(long.command), long.command.at(-1), long.command_chars]).toEqual([COMMAND_MAX, "…", 5005]);
  });

  test("codex: apply_patch under a shell tool is an edit, by its headers", () => {
    const patch = `*** Begin Patch\n*** Update File: a.py\n@@\n-x\n+${NEVER.patch}\n*** End Patch`;
    const r = tool({ turn_id: "t", tool_name: "shell", tool_input: { command: ["apply_patch", patch] }, tool_response: "Exit code: 0\nWall time: 1\nOutput:\nok" });
    expect([r.tool_class, r.args, r.exit, JSON.stringify(r).includes(NEVER.patch)]).toEqual(["edit", { paths: ["a.py"], files: 1, bytes: patch.length }, 0, false]);
  });

  test("a path is written from ~ when it is in the home folder, then redacted", () => {
    const home = String(process.env.HOME);
    const cases = [[`${home}/x/y.md`, "~/x/y.md"], [home, "~"], [`${home}x/y`, `${home}x/y`], ["/home/someone/a/b", "/home/someone/a/b"], ["~/a", "~/a"],
      ["/tmp/x", "/tmp/x"], ["rel/a", "rel/a"], [`/tmp/ghp_${"a1".repeat(18)}/x`, "/tmp/[redacted]/x"]];
    for (const [path, want] of cases) expect(place(path)).toBe(want);
    expect(place(null)).toBeUndefined();
    mkdirSync(join(home, ".git"));
    try {
      expect(tool({ cwd: `${home}/a/b`, tool_name: "LS" }).repo).toBe("~");
    } finally {
      rmSync(join(home, ".git"), { recursive: true });
    }
    expect([ident("x".repeat(500)), ident(""), ident(7), ident("session-tools:recap")]).toEqual(["x".repeat(ID_MAX), undefined, undefined, "session-tools:recap"]);
  });

  test("antigravity: a Stop ends a turn, a child conversation is in the root's session, a prompt only at invocationNum 0", () => {
    const agy = (name: string, more: Json = {}) => build({ conversationId: "child", hookEventName: name, cwd: "/w", ...more }, "box-a", undefined, 0) as Json;
    const stop = agy("Stop", { rootConversationId: "root" });
    expect([stop.event, stop.session, stop.in_subagent, stop.agent_id]).toEqual(["turn_end", "root", true, "child"]);
    const root = agy("Stop", { conversationId: "root", rootConversationId: "root" });
    expect([root.event, root.session, root.in_subagent]).toEqual(["turn_end", "root", undefined]);
    const call = agy("PostToolUse", { rootConversationId: "root", toolCall: { name: "view_file", id: "c1", args: { AbsolutePath: "/w/a" } } });
    expect([call.session, call.agent_id, call.in_subagent]).toEqual(["root", "child", true]);
    expect([{}, { invocationNum: null }, { invocationNum: "0" }].map((more) => agy("PreInvocation", { lastUserInput: "x", ...more }))).toEqual([undefined, undefined, undefined]);
  });

  test("every event of each fixture set is told as its harness", () => {
    const work = join(SELF, "work");
    const sets: [string, Json[]][] = [["claude", claudeEvents(work, "/t/sessions/demo/1.jsonl", "/t/a.jsonl")],
      ["codex", codexEvents(work, "/t/sessions/2030/01/02/rollout-2030-01-02T03-04-05-0aaa.jsonl")], ["grok", grokEvents(work)],
      ["antigravity", agyEvents(work, "/t/transcript_full.jsonl")]];
    for (const [name, events] of sets) expect([...new Set(events.map(agentOf))]).toEqual([name]);
    expect(agentOf({ hookEventName: "PostToolUse", sessionId: "s" })).toBe("grok");
    expect(agentOf({ hook_event_name: "SessionEnd", session_id: "s", transcript_path: null })).toBe("claude");
  });

  test("antigravity: its own event names, a prompt at the first model call, tokens from its transcript", () => {
    const folder = fresh("agy");
    const agy = (name: string, more: Json = {}) => build({ conversationId: "c1", hookEventName: name, cwd: "/w", lastUserInput: KEPT.prompt, ...more }, "box-a", undefined, 0);
    expect(["PreToolUse", "PostInvocation", "UserPromptSubmit", "SessionEnd", "SubagentStop"].map((n) => agy(n))).toEqual(Array(5).fill(undefined));
    expect([0, 0.0, null, 1, "0", false].map((n) => agy("PreInvocation", { invocationNum: n })?.prompt_chars)).toEqual([KEPT.prompt.length, KEPT.prompt.length, ...Array(4).fill(undefined)]);
    expect(["SessionStart", "Stop", "post_tool_use", "STOP"].map((n) => agy(n)?.event)).toEqual(["session_start", "turn_end", "tool", "turn_end"]);
    const tokens = (path: string) => Object.fromEntries(Object.entries(agy("Stop", { transcriptPath: path }) ?? {}).filter(([k]) => k.startsWith("tokens") || k === "model"));
    const big = join(folder, "big.jsonl");
    agyTranscript(big, "x".repeat(AGY_TRANSCRIPT));
    expect(statSync(big).size).toBeGreaterThan(AGY_TRANSCRIPT);
    expect(Object.keys(tokens(big)).filter((k) => k.startsWith("tokens"))).toEqual([]); // a part would undercount the totals
    const small = join(folder, "small.jsonl");
    agyTranscript(small);
    expect(tokens(small)).toEqual({ model: "gemini-test-high", tokens_in: 14000 + 2300 + 11900, tokens_cached: 11900, tokens_out: 240 });
    const odd = write(join(folder, "odd.jsonl"), `${JSON.stringify({ input_tokens: 5, output_tokens: -1 })}\n${JSON.stringify({ input_tokens: 2, cache_read_tokens: 1.5 })}\n`);
    expect(tokens(odd)).toEqual({}); // an invalid count makes its total unknown
    const cached = write(join(folder, "cached.jsonl"), `${JSON.stringify({ cache_read_tokens: 7 })}\n${JSON.stringify({ input_tokens: 3 })}\n`);
    expect(tokens(cached)).toEqual({ tokens_in: 10, tokens_cached: 7, tokens_out: 0 });
    const read = agy("PostToolUse", { toolCall: { name: "view_file", id: "r1", args: { AbsolutePath: "/w/a.txt" } }, result: "Command exited with code 7.\n\nCommand output:\nnot a command" });
    expect([read?.exit, read?.ok]).toEqual([undefined, true]); // only run_command's result starts with an exit status
  });

  test("one vocabulary of tool classes", () => {
    const table = [["Bash", "claude", "shell"], ["run_terminal_command", "grok", "shell"], ["Read", "claude", "read"], ["read_file", "grok", "read"],
      ["Write", "claude", "write"], ["write", "grok", "write"], ["write_file", "grok", "write"], ["hashline_grep", "grok", "search"],
      ["hashline_edit", "grok", "edit"], ["Edit", "claude", "edit"], ["MultiEdit", "claude", "edit"], ["NotebookEdit", "claude", "edit"],
      ["search_replace", "grok", "edit"], ["apply_patch", "codex", "edit"], ["Grep", "claude", "search"], ["grep", "grok", "search"],
      ["Glob", "claude", "search"], ["list_dir", "grok", "list"], ["LS", "claude", "list"], ["Skill", "claude", "skill"], ["Agent", "claude", "agent"],
      ["Task", "claude", "agent"], ["spawn_subagent", "grok", "agent"], ["WebFetch", "claude", "web"], ["web_search", "grok", "web"],
      ["mcp__notes__create_page", "claude", "mcp"], ["mcp__fs__read", "codex", "mcp"], ["notes__create_page", "grok", "mcp"],
      ["notes__create_page", "claude", "other"], ["TaskCreate", "claude", "other"], ["update_plan", "codex", "other"]];
    for (const [name, agent, want] of table) expect([name, agent, toolClass(name, agent)]).toEqual([name, agent, want]);
  });

  test("the repository: found without git, a worktree named after its main checkout", () => {
    const folder = fresh("repos");
    const main = join(folder, "repos", "tool-shed");
    mkdirSync(join(main, ".git", "worktrees", "side"), { recursive: true });
    mkdirSync(join(main, "src", "deep"), { recursive: true });
    const side = join(folder, "repos", "tool-shed-side");
    mkdirSync(join(side, "pkg"), { recursive: true });
    write(join(side, ".git"), `gitdir: ${main}/.git/worktrees/side\n`);
    const sub = join(main, "vendor", "lib");
    write(join(sub, ".git"), "gitdir: ../../.git/modules/lib\n");
    const repo = (cwd: unknown) => tool({ cwd, tool_name: "LS" }).repo;
    expect([main, `${main}/`, join(main, "src", "deep"), join(side, "pkg"), sub, folder, "relative/path", null].map(repo))
      .toEqual(["tool-shed", "tool-shed", "tool-shed", "tool-shed", "lib", null, null, null]);
    const built = build({ hook_event_name: "SessionStart", session_id: "s", cwd: main }, "box-a", undefined, 0) as Json;
    expect(Object.keys(built).slice(0, 8)).toEqual(["v", "ts", "machine", "agent", "session", "event", "cwd", "repo"]);
    expect([built.v, built.ts, built.machine]).toEqual([1, "1970-01-01T00:00:00.000Z", "box-a"]);
  });

  test("a prompt: its text redacted and capped, its length, the command it starts with", () => {
    const prompt = (text: string) => build({ hook_event_name: "UserPromptSubmit", session_id: "s", prompt: text }, "box-a") as Json;
    expect([prompt("/atlas-compound:status now").command, prompt("/clear").command, prompt("/work/x is broken").command, prompt("hello /status").command,
      prompt("/atlas-compound:status now").prompt_chars]).toEqual(["atlas-compound:status", "clear", undefined, undefined, 26]);
    expect(["hotkeys:list", "session-tools:recap", "auth-check"].map((t) => prompt(`/${t} x`).command)).toEqual(["hotkeys:list", "session-tools:recap", "auth-check"]);
    expect(prompt("/demo:token:plainword x").command).toBeUndefined();
    const said = prompt(`deploy with password=plainword and ghp_${"a1".repeat(18)} please ${"x".repeat(600)}`);
    expect([said.prompt.slice(0, 46), chars(said.prompt), said.prompt_chars]).toEqual(["deploy with password=[redacted] and [redacted]", TEXT_MAX, 683]);
  });

  test("a fetched address and a search are kept, the user part and query values redacted", () => {
    expect(tool({ tool_name: "WebFetch", tool_input: { url: "https://bob:pw@example.com:8443/a?b=c#d", query: "posix append" } }).args)
      .toEqual({ query: "posix append", url: "https://[redacted]@example.com:8443/a?b=[redacted]#d" });
    const long = [`https://${"plainword".repeat(456)}@example.invalid/x`, `https://plainword:${"a1".repeat(2100)}@example.invalid/x`,
      `https://${"u".repeat(4000)}@example.invalid/x`, `https://example.com/${"p".repeat(5000)}`, `https://example.com?${"q".repeat(5000)}`];
    for (const url of long) expect(JSON.stringify(tool({ tool_name: "WebFetch", tool_input: { url } })).includes("plainword")).toBe(false);
  });

  test("events the log does not keep give no record; a missing session id is unknown", () => {
    for (const name of ["PreToolUse", "Stop", "Notification", "PreCompact", null, 5]) expect(build({ hook_event_name: name, session_id: "s" }, "box-a")).toBeUndefined();
    expect(build({ hook_event_name: "SessionStart" }, "box-a")?.session).toBe("unknown");
  });

  test("errors: their start, redacted, their length, and an exit status from a first line that is only that", () => {
    const fail = (name: string, error: string) => build({ hook_event_name: "PostToolUseFailure", session_id: "s", tool_name: name, error }, "box-a") as Json;
    const r = fail("Bash", "token=abc123 was refused\nmore");
    expect([r.error, r.error_chars]).toEqual(["token=[redacted] was refused\nmore", 29]);
    expect(fail("Bash", "").error_chars).toBeUndefined();
    expect(fail("Bash", "Exit code 2\nout").exit).toBe(2);
    expect(fail("Bash", "Exit code 2 PROMPT\nout").exit).toBeUndefined();
    for (const name of ["mcp__notes__get", "update_plan", "Bash"]) {
      const framed = tool({ turn_id: "t", tool_name: name, tool_input: {}, tool_response: "Exit code: 3\nWall time: 0 seconds\nOutput:\n" });
      expect([name, framed.exit, framed.ok]).toEqual([name, undefined, undefined]); // codex: a text result gives no exit status
    }
    for (const name of ["Edit", "Read", "Write", "Grep", "WebFetch", "Agent", "mcp__notes__create_page", "NoteBoard"]) expect([name, fail(name, "Could not find: x\nmore").ok]).toEqual([name, false]);
  });

  test("numbers: finite and below 2^53, or nothing", () => {
    for (const value of [Infinity, -Infinity, NaN, 2 ** 53, 2 ** 53 + 2, true, "5", null]) expect(number(value)).toBeUndefined();
    expect([number(2 ** 53 - 1), number(-7), number(0.5)]).toEqual([2 ** 53 - 1, -7, 0.5]);
  });

  test("transcript counts: an invalid one is unknown, an absent one counts 0, a cost of 1e400 is not kept", () => {
    const folder = fresh("counts");
    const end = (agent: string, text: string) => {
      const path = write(join(folder, agent === "codex" ? "rollout-1.jsonl" : "t.jsonl"), text);
      return build({ hook_event_name: "SessionEnd", session_id: "s", transcript_path: path }, "box-a") as Json;
    };
    const facts = end("claude", '{"type": "cost-state", "totalCostUSD": 1e400, "modelUsage": {"m": {"inputTokens": 1e400, "outputTokens": 3}}}\n');
    expect([facts.cost_usd, facts.tokens_out, facts.tokens_in, facts.tokens_cached]).toEqual([undefined, 3, undefined, 0]);
    expect(JSON.parse(String(encode(facts))).cost_usd).toBeUndefined(); // and the session end is still a valid record
    for (const bad of ["-5", "2.5", '"7"']) {
      expect([bad, end("claude", `{"type": "cost-state", "modelUsage": {"m": {"inputTokens": 4, "outputTokens": ${bad}}}}\n`).tokens_out]).toEqual([bad, undefined]);
      const codex = `{"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 9, "cached_input_tokens": ${bad}, "output_tokens": 2}}}}\n`;
      expect([bad, end("codex", codex).tokens_cached]).toEqual([bad, undefined]);
    }
  });

  test("a transcript whose read part starts with a line break ends the session", () => {
    const line = '{"type": "assistant", "message": {"model": "claude-x"}}\n';
    const long = `${"x".repeat(100)}\n${line.repeat(Math.ceil(TAIL / line.length)).slice(-(TAIL - 1))}`; // byte size - TAIL is the break
    for (const [session, text] of [["short", `\n${line}`], ["long", long]]) {
      const box = new Box();
      box.direct({ hook_event_name: "SessionEnd", session_id: session, transcript_path: write(join(box.root, "t.jsonl"), text) });
      expect(records(box.data).map((r) => [r.session, r.model])).toEqual([[session, "claude-x"]]);
    }
  });

  test("a part that cannot be read leaves the event logged without it", () => {
    const folder = fresh("unread");
    const file = write(join(folder, "plain.txt"), "x");
    const end = build({ hook_event_name: "SessionEnd", session_id: "s", transcript_path: join(file, "t.jsonl") }, "box-a") as Json;
    const start = build({ hook_event_name: "SessionStart", session_id: "s", cwd: join(file, "w") }, "box-a") as Json;
    const long = build({ hook_event_name: "UserPromptSubmit", session_id: "s", cwd: join(folder, "a".repeat(256)), prompt: "hello" }, "box-a") as Json;
    expect([end.event, start.event, long.prompt]).toEqual(["session_end", "session_start", "hello"]);
    mkdirSync(join(folder, ".git"));
    const nul = build({ hook_event_name: "UserPromptSubmit", session_id: "s", cwd: `${folder}/a\u0000b`, prompt: "hello" }, "box-a") as Json;
    expect([nul.prompt, nul.repo]).toEqual(["hello", null]); // a folder no system call takes has no repository
  });

  test("a name an event sends is never one of Object's own", () => {
    expect(build({ hook_event_name: "constructor", session_id: "s" }, "box-a")).toBeUndefined();
    expect([tool({ tool_name: "constructor", tool_input: { item: "abc" } })].map((r) => [r.tool_class, r.args])).toEqual([["other", { keys: { item: 3 } }]]);
    const args = JSON.parse('{"constructor": "abc", "__proto__": "four"}');
    const agy = build({ conversationId: "c", hookEventName: "PostToolUse", toolCall: { name: "x", args } }, "box-a") as Json;
    expect(JSON.stringify(agy.args)).toBe('{"keys":{"constructor":3,"__proto__":4}}');
  });

  test("grok: an empty value counts as absent, as Python reads it", () => {
    const said = build({ hookEventName: "UserPromptSubmit", sessionId: "s", prompt: "x", subagentType: [] }, "box-a") as Json;
    expect([said.agent, said.in_subagent]).toEqual(["grok", undefined]);
  });

  test("lengths and windows count characters, not UTF-16 units", () => {
    const smiles = "😀".repeat(2049);
    expect([keep(smiles, 500), tool({ hook_event_name: "UserPromptSubmit", prompt: smiles }).prompt_chars]).toEqual([`${"😀".repeat(499)}…`, 2049]);
    expect(headerExit(`Exit code: 7\n${"😀".repeat(192)}\nOutput:\n`)).toBe(7);
    expect(stem("a😀b").startsWith("a-b-")).toBe(true);
    expect([chars("A\udc00B"), chars("A😀B")]).toEqual([3, 3]);
    const brain = fresh("window");
    write(join(brain, "note.md"), "x");
    expect(shellEvents(`echo ${smiles}; cat note.md`, brain, makeBrain(brain, "", ""))).toEqual([{ kind: "read", tool: "cat", paths: ["note.md"] }]);
  });

  test("the repository's name is read from the folder as the log holds it", () => {
    const checkout = join(fresh("masked"), "AbCdEfGh12345678ijklMNOP", "work");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    const r = tool({ cwd: checkout, tool_name: "LS" });
    expect([String(r.cwd).includes(MARK), r.repo]).toEqual([true, basename(String(r.cwd))]);
  });

  test("file names: an id that is no plain file name gets its start and a hash", () => {
    const [a, b] = [`${"z".repeat(64)}-one`, `${"z".repeat(64)}-two`];
    expect([ident(a), stem(a) !== stem(b), stem(a).length <= STEM_MAX]).toEqual([a, true, true]);
    expect([stem("ns:run.1") !== stem("ns-run.1"), stem("ns:run.1").includes(":"), stem("plain-id")]).toEqual([true, false, "plain-id"]);
    const odd = stem("where/../odd id");
    expect([odd.startsWith("where-..-odd-id-"), odd.includes("/")]).toEqual([true, false]);
  });

  test("encode(): a line of the cap is kept whole, a longer record loses parts in order and says so", () => {
    const edge: Json = { v: 1, session: "s", pad: "" };
    edge.pad = "p".repeat(LINE_MAX - JSON.stringify(edge).length - 1);
    const line = encode({ ...edge });
    expect([line?.length, line?.at(-1)]).toEqual([LINE_MAX, 10]);
    edge.pad += "p";
    expect(JSON.parse(String(encode({ ...edge })))).toEqual({ v: 1, session: "s", cut: true });
    const fat: Json = { v: 1, ts: "2030-01-02T03:04:05.000Z", machine: "box-a", agent: "claude", session: "s", event: "tool", cwd: "c".repeat(100),
      error_chars: 100, args: { path: "a".repeat(LINE_MAX / 2) }, lookup: [{ query: "q".repeat(LINE_MAX / 2) }] };
    const first = JSON.parse(String(encode({ ...fat })));
    expect([Object.keys(first).sort(), first.cut]).toEqual([["agent", "args", "cut", "cwd", "error_chars", "event", "machine", "session", "ts", "v"], true]);
    fat.args = { path: "a".repeat(LINE_MAX) };
    expect("args" in JSON.parse(String(encode({ ...fat })))).toBe(false);
    fat.tool = "x".repeat(LINE_MAX);
    expect(JSON.parse(String(encode({ ...fat })))).toEqual({ v: 1, ts: fat.ts, machine: "box-a", agent: "claude", session: "s", event: "tool", cut: true });
    expect(encode({ session: "s".repeat(LINE_MAX) })).toBeUndefined();
    expect(String(encode({ x: "\ud83d" }))).toBe('{"x":"�"}\n'); // Python wrote `?`
  });
});

// --- the hook, through log-hook.sh --------------------------------------------------------------

test("each event of each harness gives the expected record", () => {
  const folder = fresh("records");
  const work = join(folder, "work");
  mkdirSync(work);
  const filler = JSON.stringify({ type: "user", message: { role: "user", content: NEVER.transcript.repeat(40) } });
  const transcript = write(join(folder, "claude-transcript.jsonl"), [...Array(400).fill(filler),
    JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-test-9", id: "msg_1", content: [{ type: "text", text: NEVER.transcript }], usage: { input_tokens: 3, output_tokens: 9 } } }),
    JSON.stringify({ type: "assistant", message: { role: "assistant", model: "<synthetic>", content: [] } }),
    JSON.stringify({ type: "last-prompt", lastPrompt: KEPT.prompt }),
    JSON.stringify({ type: "cost-state", totalCostUSD: 0.2809205, totalDuration: 10491, modelUsage: {
      "claude-test-9": { inputTokens: 18, outputTokens: 564, cacheReadInputTokens: 232405, cacheCreationInputTokens: 76009 },
      "claude-test-small": { inputTokens: 2, outputTokens: 36, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }),
  ].join("\n") + "\n");
  expect(statSync(transcript).size).toBeGreaterThan(TAIL); // longer than the part that is read
  const agentTranscript = write(join(folder, "agent-transcript.jsonl"), `${JSON.stringify({ type: "assistant", isSidechain: true,
    message: { role: "assistant", model: "claude-test-small", content: [{ type: "text", text: NEVER.transcript }] } })}\n`);
  const count = (total: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: {
    input_tokens: total, cached_input_tokens: total - 100, output_tokens: Math.floor(total / 100), total_tokens: total } } } });
  const rollout = write(join(folder, "sessions", "2030", "01", "02", "rollout-2030-01-02T03-04-05-0aaaaaaa.jsonl"), [
    JSON.stringify({ type: "turn_context", payload: { model: "gpt-test-1", cwd: work, summary: NEVER.transcript } }), count(19370),
    JSON.stringify({ type: "response_item", payload: { type: "message", content: NEVER.transcript } }), count(117564),
    JSON.stringify({ type: "event_msg", payload: { type: "task_complete", last_agent_message: NEVER.last } }),
  ].join("\n") + "\n");
  const agyFile = join(folder, "agy", "transcript_full.jsonl");
  agyTranscript(agyFile);

  const box = new Box();
  // What a harness leaves in a hook's environment: none of it may reach the log.
  const env = { CLAUDE_CODE_MESSAGING_TOKEN: NEVER.env, ATLAS_SECRET_PROBE: NEVER.env };
  const sets: [Json[], unknown[][]][] = [[claudeEvents(work, transcript, agentTranscript), CLAUDE_WANT], [codexEvents(work, rollout), CODEX_WANT],
    [grokEvents(work), GROK_WANT], [agyEvents(work, agyFile), AGY_WANT]];
  for (const [events, want] of sets) {
    const before = new Set(records(box.data).map((r) => JSON.stringify(r)));
    for (const event of events) box.run(event, { env });
    expect(sorted(records(box.data).filter((r) => !before.has(JSON.stringify(r))).map(brief))).toEqual(sorted(want));
  }
  const logged = records(box.data);
  expect([new Set(logged.map((r) => r.machine)), new Set(logged.map((r) => r.v))]).toEqual([new Set(["box-a"]), new Set([1])]);
  expect(files(box.data)).toEqual(["11111111-2222-4333-8444-555555555555", "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", "0bbbbbbb-1111-7222-8333-444444444444",
    "0bbbbbbb-5555-7666-8777-888888888888", AGY_PARENT].map((s) => `logs/box-a/${month()}/${s}.jsonl`).sort()); // an Antigravity subagent's calls in its root's file
  for (const path of [box.data, ...files(box.data).map((p) => join(box.data, p))]) {
    for (let at = path; at.startsWith(box.data); at = dirname(at)) expect([at, statSync(at).mode & 0o777]).toEqual([at, statSync(at).isDirectory() ? 0o700 : 0o600]);
  }
  const text = logText(box.data);
  for (const [what, marker] of Object.entries(NEVER)) expect([what, text.includes(marker)]).toEqual([what, false]);
  for (const banned of ["OUTPUT", "CONTENT", "last_assistant_message", "tool_response", "toolResult", "output_for_prompt"]) expect([banned, text.includes(banned)]).toEqual([banned, false]);
  for (const [what, marker] of Object.entries(KEPT)) expect([what, text.includes(marker)]).toEqual([what, true]);
  for (const real of [...REAL_NAMES, box.home]) expect(text.includes(real)).toBe(false);

  const by = (agent: string, match: Json = {}) => logged.filter((r) => r.agent === agent && Object.entries(match).every(([k, v]) => r[k] === v));
  const only = (agent: string, match: Json) => {
    const found = by(agent, match);
    expect([match, found.length]).toEqual([match, 1]);
    return found[0];
  };
  // Claude Code
  expect(only("claude", { event: "session_start" }).source).toBe("startup");
  const said = only("claude", { event: "prompt" });
  expect([said.prompt, said.prompt_chars]).toEqual([KEPT.prompt, KEPT.prompt.length]);
  expect(only("claude", { tool_use_id: "toolu_01" }).args).toEqual({ command: "echo hi", command_chars: 7 });
  const error = `Exit code 1\nls: /nowhere-zzz: ${KEPT.error}`;
  const failed = only("claude", { tool_use_id: "toolu_02" });
  expect([failed.error, failed.error_chars, failed.exit]).toEqual([error, error.length, 1]);
  expect(only("claude", { tool_use_id: "toolu_03" }).args).toEqual({ path: `${work}/note.txt`, lines: 2 });
  expect(only("claude", { tool_use_id: "toolu_04" }).args).toEqual({ path: `${work}/new.txt`, bytes: NEVER.file.length + 10, lines: 2 });
  expect(only("claude", { tool_use_id: "toolu_05" }).args).toEqual({ path: `${work}/new.txt`, old_bytes: NEVER.old.length, new_bytes: NEVER.file.length, replace_all: true });
  const skill = only("claude", { tool_use_id: "toolu_06" });
  expect([skill.skill, skill.args]).toEqual(["demo-plugin:demo", { args: KEPT.skill_args }]);
  const inside = only("claude", { tool_use_id: "toolu_07" });
  expect([inside.in_subagent, inside.agent_id, inside.agent_type]).toEqual([true, "a1b2c3d4e5f6a7b8c", "general-purpose"]);
  expect(only("claude", { tool_use_id: "toolu_01" }).in_subagent).toBeUndefined();
  const stop = only("claude", { event: "subagent_stop" });
  expect([stop.agent_id, stop.agent_type, stop.model, stop.in_subagent]).toEqual(["a1b2c3d4e5f6a7b8c", "general-purpose", "claude-test-small", undefined]);
  const launch = only("claude", { tool_use_id: "toolu_08" });
  expect([launch.subagent_type, launch.sub_id, launch.sub_model, launch.sub_tokens, launch.sub_tool_calls, launch.sub_duration_ms, launch.args])
    .toEqual(["general-purpose", "a1b2c3d4e5f6a7b8c", "claude-test-1", 34694, 1, 1568, { description: "Check the parser", prompt_chars: NEVER.agent_prompt.length }]);
  expect(only("claude", { tool_use_id: "toolu_09" }).args).toEqual({ pattern: "def main", path: `${work}/src`, glob: "*.txt" });
  expect(only("claude", { tool_use_id: "toolu_11" }).args).toEqual({ url: "https://[redacted]@docs.example.com:8443/guide/start?q=[redacted]#top" });
  expect(only("claude", { tool_use_id: "toolu_12" }).args).toEqual({ query: "posix append atomic" });
  expect(only("claude", { tool_use_id: "toolu_13" }).args).toEqual({ keys: { title: NEVER.mcp.length, body: 3 * NEVER.mcp.length, tags: null, draft: null } });
  expect(Object.keys(only("claude", { tool_use_id: "toolu_14" }).args.keys)).toEqual(["items"]);
  const end = only("claude", { event: "session_end" });
  expect([end.reason, end.model, end.tokens_in, end.tokens_cached, end.tokens_out, end.cost_usd])
    .toEqual(["other", "claude-test-9", 18 + 232405 + 76009 + 2, 232405, 600, 0.280921]);
  // Codex
  expect(new Set(by("codex").filter((r) => r.event !== "session_end").map((r) => r.model))).toEqual(new Set(["gpt-test-1"]));
  const patch = only("codex", { tool_use_id: "exec-03" }).args;
  expect([patch.paths, patch.files]).toEqual([["made.txt", "src/app.txt", "src/main.txt", "old.txt"], 4]); // a header inside a file's content is not one
  const cend = only("codex", { event: "session_end" });
  expect([cend.reason, cend.model, cend.tokens_in, cend.tokens_cached, cend.tokens_out]).toEqual(["other", "gpt-test-1", 117564, 117464, 1175]);
  // Grok
  expect(only("grok", { event: "session_start" }).source).toBe("new");
  expect(only("grok", { tool_use_id: "call-03" }).args).toEqual({ path: "./note.txt", lines: 1 });
  expect(only("grok", { tool_use_id: "call-04" }).args).toEqual({ keys: { title: NEVER.mcp.length } });
  const gerror = `Tool \`grep\` failed to start\n${KEPT.error}`;
  expect([only("grok", { tool_use_id: "call-05" }).error, only("grok", { tool_use_id: "call-05" }).error_chars]).toEqual([gerror, gerror.length]);
  const child = by("grok", { session: "0bbbbbbb-5555-7666-8777-888888888888" });
  expect([child.map((r) => r.event), new Set(child.map((r) => r.in_subagent)), new Set(child.map((r) => r.agent_id)), new Set(child.map((r) => r.agent_type))])
    .toEqual([["prompt", "tool", "subagent_stop", "session_end"], new Set([true]), new Set(["0bbbbbbb-5555-7666-8777-888888888888"]), new Set(["general-purpose"])]);
  const start = only("grok", { event: "subagent_start" });
  expect([start.session, start.agent_id, start.in_subagent]).toEqual(["0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888", undefined]);
  const glaunch = only("grok", { tool_use_id: "call-07" });
  expect([glaunch.subagent_type, glaunch.sub_id, glaunch.sub_tool_calls, glaunch.sub_duration_ms, glaunch.sub_model])
    .toEqual(["general-purpose", "0bbbbbbb-5555-7666-8777-888888888888", 1, 4008, undefined]);
  expect(new Set(by("grok").map((r) => r.model))).toEqual(new Set([undefined]));
  // Antigravity
  expect([new Set(by("antigravity").map((r) => r.model)), by("antigravity", { event: "prompt" }).length, only("antigravity", { event: "prompt" }).prompt_chars])
    .toEqual([new Set(["gemini-test-high"]), 1, KEPT.prompt.length]);
  expect(only("antigravity", { tool_use_id: "call_01" }).args).toEqual({ command: "echo hi", command_chars: 7 });
  expect(only("antigravity", { tool_use_id: "call_03" }).args).toEqual({ path: `${work}/note.txt` });
  expect(only("antigravity", { tool_use_id: "call_04" }).args).toEqual({ path: `${work}/note.txt`, old_bytes: NEVER.old.length, new_bytes: NEVER.file.length, edits: 1 });
  const afailed = only("antigravity", { tool_use_id: "call_05" });
  expect([afailed.args, afailed.error]).toEqual([{ pattern: "def main", path: work }, `grep failed\n${KEPT.error}`]);
  expect(only("antigravity", { tool_use_id: "call_06" }).args).toEqual({ keys: { ServerName: 5, ToolName: 11, Arguments: null } });
  const ainside = only("antigravity", { tool_use_id: "call_07" });
  expect([ainside.session, ainside.in_subagent, ainside.agent_id]).toEqual([AGY_PARENT, true, AGY_CHILD]);
  const aend = only("antigravity", { event: "turn_end" });
  expect([aend.reason, aend.model, aend.tokens_in, aend.tokens_cached, aend.tokens_out]).toEqual(["NO_TOOL_CALL", "gemini-test-high", 28200, 11900, 240]);
}, 120_000);

describe("the gate", () => {
  const event = { hook_event_name: "PostToolUse", session_id: "off", cwd: "/w", tool_name: "Bash", tool_input: { command: "echo hi" } };

  test("off unless the config file says ATLAS_COMPOUND_LOG=1: nothing written anywhere", () => {
    for (const log of [null, "0", ""]) {
      const box = new Box({ log });
      const before = files(box.root);
      box.run(event, { env: { ATLAS_COMPOUND_LOG: "1" } }); // the environment does not turn it on: the file only
      box.direct(event, { ATLAS_COMPOUND_LOG: "1" }); // hook.ts asks the file again
      expect([log, files(box.root)]).toEqual([log, before]);
    }
    const missing = new Box();
    unlinkSync(missing.cfg);
    missing.run(event);
    const relative = new Box();
    relative.run(event, { env: { ATLAS_CONFIG: "atlas.env" } });
    expect([files(missing.root), files(relative.data)]).toEqual([[], []]);
  }, 60_000);

  test("the launcher and readKey read the line the same way", () => {
    const forms: [string, boolean][] = [["ATLAS_COMPOUND_LOG=1", true], ["export ATLAS_COMPOUND_LOG=1", true], ['ATLAS_COMPOUND_LOG="1"', true],
      ["ATLAS_COMPOUND_LOG='1'", true], ["  ATLAS_COMPOUND_LOG = 1 ", true],
      ["ATLAS_COMPOUND_LOG=0\nATLAS_COMPOUND_LOG=1", true], // the last line wins
      ["ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=", false], // and a later empty value switches it off
      ["ATLAS_COMPOUND_LOG=yes", false]];
    for (const [form, want] of forms) {
      const box = new Box({ log: null });
      const text = `ATLAS_COMPOUND_DATA=${box.data}\nATLAS_MACHINE=box-a\n${form}\n`;
      box.config(text);
      box.run(event);
      expect([form, records(box.data).length, readKey(text, "ATLAS_COMPOUND_LOG") === "1"]).toEqual([form, want ? 1 : 0, want]);
    }
  }, 60_000);

  test("no Bun on PATH: Bun from $HOME/.bun/bin, else nothing", () => {
    const empty = fresh("path");
    const box = new Box();
    const before = files(box.root);
    box.run(event, { env: { PATH: empty } });
    expect(files(box.root)).toEqual(before);
    mkdirSync(join(box.home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(box.home, ".bun", "bin", "bun"));
    box.run(event, { env: { PATH: empty } });
    expect(records(box.data).length).toBe(1);
  }, 60_000);

  test("Bun takes its flags from the launcher alone: a BUN_OPTIONS preload never runs", () => {
    const box = new Box();
    const marker = join(box.root, "preloaded");
    const preload = write(join(box.root, "preload.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`);
    box.run(event, { env: { BUN_OPTIONS: `--preload ${preload}` } });
    expect([existsSync(marker), records(box.data).length]).toEqual([false, 1]);
  }, 30_000);

  test("Bun is looked for in PATH's absolute folders only", () => {
    const box = new Box();
    const fake = join(box.root, "fake");
    write(join(fake, "bun"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(fake, "bun"), 0o755);
    box.run(event, { env: { PATH: `${fake.slice(1)}:${BUN_PATH}` } }); // relative to /, where the launcher looks from
    expect(records(box.data).length).toBe(1);
  }, 30_000);

  test("run by its own path, by a bare name (nothing), by a path from the plugin's folder (Antigravity)", () => {
    const box = new Box();
    const done = spawnSync(LAUNCHER, [], { input: JSON.stringify(event), env: box.env(), cwd: "/", timeout: 30_000 });
    expect([done.status, done.stdout.toString(), done.stderr.toString(), records(box.data).length]).toEqual([0, "", "", 1]);
    box.run(event, { launcher: "log-hook.sh", cwd: dirname(LAUNCHER) });
    expect(records(box.data).length).toBe(1);
    box.run(event, { launcher: "./scripts/log-hook.sh", cwd: PLUGIN });
    expect(records(box.data).length).toBe(2);
  }, 60_000);

  test("antigravity gets {} on stdout, log on or off", () => {
    const event = { conversationId: "c-deliver", hookEventName: "PostToolUse", cwd: "/w", toolCall: { name: "run_command", args: { CommandLine: "ls" } } };
    for (const log of ["1", "0"]) {
      const box = new Box({ log });
      box.run(event, { args: ["antigravity"], cwd: "/" });
      expect([log, records(box.data).length]).toEqual([log, log === "1" ? 1 : 0]);
    }
  }, 60_000);

  test("the hooks files run log-hook.sh on the logged events, never on PreToolUse", () => {
    const read = (path: string) => JSON.parse(readFileSync(join(PLUGIN, path), "utf8"));
    const agy: Record<string, Json[]> = read("hooks.json")["atlas-compound"];
    const commands = Object.values(agy).flatMap((entries) => entries.flatMap((e) => e.hooks ?? [e]).map((h: Json) => h.command));
    expect([Object.keys(agy).sort(), [...new Set(commands)]]).toEqual([["PostToolUse", "PreInvocation", "SessionStart", "Stop"], ['"./scripts/log-hook.sh" antigravity']]);
    expect(read(".claude-plugin/plugin.json").version).toBe(read(".antigravity-plugin/plugin.json").version);
    const named = read(".claude-plugin/plugin.json").hooks;
    const claude: Record<string, Json[]> = read(named).hooks;
    expect([named, existsSync(join(PLUGIN, "hooks", "hooks.json")), Object.keys(claude).sort()]).toEqual(["./hooks/claude-code.json", false,
      ["PostToolUse", "PostToolUseFailure", "SessionEnd", "SessionStart", "SubagentStart", "SubagentStop", "UserPromptSubmit"]]);
    // Every hook in the background but the session end's, which could be cut short when the session closes.
    for (const [name, groups] of Object.entries(claude)) expect([name, groups.flatMap((g) => g.hooks.map((h: Json) => h.async === true))]).toEqual([name, groups.flatMap((g) => g.hooks.map(() => name !== "SessionEnd"))]);
  });
});

test("where the log goes: the pinned folder, else the state folder, never a configured checkout", () => {
  const event = { hook_event_name: "SessionStart", session_id: "where/../odd id", cwd: "/w" };
  const odd = stem("where/../odd id");
  const pinned = new Box({ machine: "box-b" });
  pinned.direct(event);
  expect(files(pinned.data)).toEqual([`logs/box-b/${month()}/${odd}.jsonl`]);
  expect(records(pinned.data)[0].session).toBe("where/../odd id");
  const market = fresh("market");
  write(join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "m", plugins: [{ name: "atlas-compound", source: "./plugins/atlas-compound" }] }));
  const box = new Box({ machine: null });
  box.config(`ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_REPO=${market}\n`);
  box.run(event);
  const tag = readFileSync(join(box.state, "atlas", "compound", "machine-id"), "utf8").trim();
  expect(files(box.state)).toEqual([`atlas/compound/logs/${tag}/${month()}/${odd}.jsonl`, "atlas/compound/machine-id"]);
  expect([files(market), files(box.home)]).toEqual([[".claude-plugin/marketplace.json"], []]);
  expect(REAL.host.length >= 3 && tag.includes(REAL.host.toLowerCase())).toBe(false);
}, 60_000);

describe("lookups", () => {
  const folder = fresh("lookups");
  const brain = join(folder, "brain");
  write(join(brain, "inbox", "a.md"), "note\n");
  const foreign = join(folder, "other-project");
  write(join(foreign, "inbox", "a.md"), "other\n");
  const away = join(folder, "elsewhere");
  mkdirSync(away);
  const extra = `ATLAS_BRAIN_PATH=${brain}\nATLAS_QMD_CMD=/opt/q/qmd\n`;
  const shell = (command: string, cwd = away, more: Json = {}) => ({ hook_event_name: "PostToolUse", session_id: "look", cwd, tool_name: "Bash", tool_input: { command }, ...more });
  const grokRead = (name: string, input: Json) => ({ hookEventName: "post_tool_use", hook_event_name: "PostToolUse", sessionId: "look-h", cwd: away, toolName: name, toolInput: input });

  test("what counts as a lookup, and no note text and no other vault gets in", () => {
    const events = [
      shell(`cd ${brain} && /opt/q/qmd query $'lex: acme price\\nvec: what acme pays' -c brain -n 5; sed -n 1,9p inbox/a.md`),
      shell(`grep -rn 'ACME-4821' ${brain}`, away, { tool_response: { stdout: "x\ny\n", returnCodeInterpretation: "No matches found" } }),
      shell(`cat > ${brain}/inbox/new.md <<'NOTE-END'\n${NEVER.heredoc}\ncd ${brain} && qmd query 'heredoc phrase'\nNOTE-END`),
      shell("obsidian vault=other search query='other vault'"),
      shell(`cd ${away} && qmd search 'other index'`),
      shell("ls; grep foo /etc/hosts; cat README.md"),
      shell("sed -n 1,5p inbox/a.md; rg -n acme topics/missing"), // after a `cd` into the brain
      shell("cat inbox/a.md", foreign), // its own inbox/a.md, not the brain's
      shell(`cat > ${brain}/inbox/n.md <<EOF \nqmd search 'heredoc one'\nEOF \ngrep -rn found ${brain}`),
      { hook_event_name: "PostToolUse", session_id: "look", cwd: brain, tool_name: "Read", tool_input: { file_path: join(brain, "inbox/a.md") },
        agent_id: "x", agent_type: "general-purpose", duration_ms: 4 },
      { hookEventName: "post_tool_use", hook_event_name: "PostToolUse", sessionId: "look-g", cwd: away, toolName: "read_file", toolInput: { target_file: join(brain, "inbox/a.md") } },
      { hook_event_name: "PostToolUse", session_id: "look-c", turn_id: "t1", cwd: brain, tool_name: "Bash", tool_input: { command: "rg -il acme ." },
        tool_response: "Exit code: 7\nWall time: 0 seconds\nOutput:\nx.md\n" },
    ];
    const box = new Box({ extra });
    for (const event of events) box.direct(event);
    const logged = records(box.data);
    expect(logged.length).toBe(events.length);
    const got = logged.flatMap((r) => (r.lookup ?? []).map((i: Json) => [r.agent, i.kind, i.query ?? null, i.paths ?? null]));
    expect(sorted(got)).toEqual(sorted([["claude", "qmd_query", "lex: acme price\nvec: what acme pays", null], ["claude", "read", null, ["inbox/a.md"]],
      ["claude", "grep", "ACME-4821", null], ["claude", "read", null, ["inbox/a.md"]], ["claude", "read", null, ["inbox/a.md"]],
      ["codex", "grep", "acme", null], ["grok", "read", null, ["inbox/a.md"]]]));
    const claude = logged.filter((r) => r.agent === "claude");
    expect([claude[1].lookup[0].exit, claude[1].lookup[0].hits]).toEqual([1, 2]); // one lookup gets the exit code and hit count
    expect(claude[0].lookup.map((i: Json) => ["exit" in i, "hits" in i])).toEqual([[false, false], [false, false]]); // two get neither
    const codex = logged.find((r) => r.agent === "codex") as Json;
    expect(["exit" in codex.lookup[0], "exit" in codex]).toEqual([false, false]);
    const sub = logged.filter((r) => r.in_subagent);
    expect([sub.length, sub[0].agent_type, sub[0].duration_ms, sub[0].lookup[0].tool]).toEqual([1, "general-purpose", 4, "Read"]);
    const lookups = JSON.stringify(logged.map((r) => r.lookup ?? null));
    for (const text of [NEVER.heredoc, "heredoc phrase", "heredoc one", "other vault", "other index"]) expect([text, lookups.includes(text)]).toEqual([text, false]);
    expect(claude.slice(2, 6).map((r) => r.lookup)).toEqual(Array(4).fill(undefined));
  }, 60_000);

  test("a lookup keeps only paths inside the brain; hashline tools count", () => {
    const vault = basename(brain);
    const cases: [Json, unknown[]][] = [
      [shell("/opt/q/qmd get /etc/hosts"), []],
      [shell(`/opt/q/qmd get ${foreign}/inbox/a.md`), []],
      [shell("/opt/q/qmd get ../other-project/inbox/a.md", brain), []],
      [shell("/opt/q/qmd get qmd://other/missing.md"), []],
      [shell("/opt/q/qmd get qmd://notes/inbox/a.md:3"), [["read", null, ["inbox/a.md"]]]],
      [shell("/opt/q/qmd get '#abc123'"), []],
      // The hook does not ask QMD where a collection lives: a qmd:// name whose path is a file of the brain is the brain's.
      [shell("/opt/q/qmd get qmd://other/inbox/a.md"), [["read", null, ["inbox/a.md"]]]],
      [shell(`obsidian vault=${vault} read file=../../other-project/inbox/a`), [["read", null, null]]],
      [shell(`obsidian vault=${vault} read file=inbox/a`), [["read", null, ["inbox/a.md"]]]],
      [shell(`obsidian vault=${vault} read path=/etc/hosts`), [["read", null, null]]],
      [grokRead("hashline_read", { path: join(brain, "inbox/a.md") }), [["read", null, ["inbox/a.md"]]]],
      [grokRead("hashline_grep", { pattern: "acme", path: brain }), [["grep", "acme", null]]],
    ];
    const box = new Box({ extra });
    for (const [event] of cases) box.direct(event);
    const got = records(box.data).map((r) => (r.lookup ?? []).map((i: Json) => [i.kind, i.query ?? null, i.paths ?? null]));
    expect(sorted(got)).toEqual(sorted(cases.map(([, want]) => want)));
  }, 60_000);

  test("grok: hits from output sent as byte values; a call with no lookup never reads its output", () => {
    const found = () => makeBrain(brain, "", "");
    const grokked = grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-g1", sessionId: "look-b", cwd: away,
      toolInput: { command: `grep -rn acme ${brain}` }, toolResult: { output: [...Buffer.from("a\nb\nc\n")], exit_code: 0 } });
    const item = (build(grokked, "box-a", found) as Json).lookup[0];
    expect([item.hits, item.exit]).toEqual([3, 0]);
    let reads = 0;
    const response = { get stdout() { reads++; return "x\n".repeat(10); } };
    expect([(build(shell("ls -la", away, { tool_response: response }), "box-a", found) as Json).tool, reads]).toEqual(["Bash", 0]);
  });

  test("no brain configured: no lookup", () => {
    const box = new Box();
    box.direct(shell(`grep -rn 'ACME-4821' ${brain}`));
    expect(records(box.data)[0].lookup).toBeUndefined();
  }, 30_000);

  test("a notes folder no system call takes gives no lookup, and the event is logged", () => {
    const box = new Box({ extra: `ATLAS_BRAIN_PATH=${brain}\u0000x\n` });
    box.direct(shell(`grep -rn acme ${brain}`));
    expect(records(box.data).map((r) => [r.tool, r.lookup])).toEqual([["Bash", undefined]]);
  }, 30_000);

  test("an empty tool_input falls back to toolInput, as Python reads it", () => {
    const event = { tool_name: "hashline_grep", tool_input: {}, toolInput: { pattern: "acme", path: brain }, cwd: away };
    expect(toolEvents(event, makeBrain(brain, "", ""), "search")).toEqual([{ kind: "grep", tool: "hashline_grep", query: "acme" }]);
  });

  test("a read through a link, then `..`, is the note the link leads to", () => {
    const notes = join(fresh("linked"), "brain");
    write(join(notes, "archive", "note.md"), "a");
    write(join(notes, "note.md"), "b");
    mkdirSync(join(notes, "archive", "inner"));
    symlinkSync(join(notes, "archive", "inner"), join(notes, "alias"));
    const read = { tool_name: "Read", tool_input: { file_path: `${notes}/alias/../note.md` }, cwd: away };
    expect(toolEvents(read, makeBrain(notes, "", ""), "read")).toEqual([{ kind: "read", tool: "Read", paths: ["archive/note.md"] }]);
    // A shell's cd is logical: `cd alias/..` stays where it was; bash goes the physical way when that folder is missing.
    write(join(notes, "archive", "sibling", "note.md"), "c");
    expect(shellEvents("cd alias/..; cat note.md", notes, makeBrain(notes, "", ""))).toEqual([{ kind: "read", tool: "cat", paths: ["note.md"] }]);
    expect(shellEvents("cd alias/../sibling; cat note.md", notes, makeBrain(notes, "", ""))).toEqual([{ kind: "read", tool: "cat", paths: ["archive/sibling/note.md"] }]);
  });

  test("a path is resolved as Python resolves it, past the part that exists", () => {
    const root = fresh("real");
    mkdirSync(join(root, "physical", "inner"), { recursive: true });
    symlinkSync(join(root, "physical", "inner"), join(root, "alias"));
    symlinkSync("alias/../new-dir", join(root, "data"));
    for (let i = 0; i <= 40; i++) symlinkSync(join(root, i === 40 ? "target" : `chain-${i + 1}`), join(root, `chain-${i}`));
    symlinkSync(join(root, "two"), join(root, "one"));
    symlinkSync(join(root, "three"), join(root, "two"));
    symlinkSync(join(root, "one"), join(root, "three"));
    mkdirSync(join(root, "archive"));
    symlinkSync(join(root, "archive"), Buffer.from(`${root}/caf\xe9`, "latin1")); // a name that is not UTF-8
    symlinkSync(Buffer.from(`${root}/caf\xe9`, "latin1"), join(root, "legacy"));
    expect(["data", "chain-0", "one/x", "legacy/new"].map((p) => realpath(join(root, p))))
      .toEqual([join(root, "physical", "new-dir"), join(root, "target"), join(root, "one", "x"), join(root, "archive", "new")]);
    expect(realpath("")).toBe(realpathSync(process.cwd()));
    expect(() => realpath(`${root}/bad\u0000/../x`)).toThrow(); // as Python's ValueError: no `..` makes it a path
  });
});

test("caps hold and no line is over the cap, whatever the event carries", () => {
  const folder = fresh("caps");
  write(join(folder, "brain", "inbox", "a.md"), "note\n");
  const box = new Box({ extra: `ATLAS_BRAIN_PATH=${join(folder, "brain")}\n` });
  const big = "x".repeat(200_000);
  const emoji = `echo ${"🙂🙂🙂 ".repeat(1500)}`;
  const base = { hook_event_name: "PostToolUse", session_id: "caps", cwd: "/w" };
  const events = [
    { ...base, cwd: `/w/${"x".repeat(2000)}`, tool_name: "Bash", tool_use_id: "t".repeat(5000),
      tool_input: { command: `echo ${Array.from({ length: 50_000 }, (_, i) => `word${i}`).join(" ")}` }, tool_response: { stdout: big } },
    { ...base, tool_name: "Bash", tool_input: { command: emoji } },
    { ...base, tool_name: "Write", tool_input: { file_path: `/w/${"p".repeat(3000)}`, content: big } },
    { ...base, cwd: join(folder, "brain"), tool_name: "Bash",
      tool_input: { command: Array.from({ length: 60 }, (_, i) => `cat inbox/${"n".repeat(150)}${i}.md inbox/a.md`).join("; ") } },
    { ...base, hook_event_name: "PostToolUseFailure", tool_name: "M".repeat(900), error: "error ".repeat(1500),
      tool_input: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`key${i}-${"k".repeat(90)}`, big])) },
    { ...base, tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n${Array.from({ length: 80 }, (_, i) => `*** Add File: ${"f".repeat(400)}${i}.txt\n+${big.slice(0, 50)}\n`).join("")}` } },
    { ...base, tool_name: "Agent", tool_input: { description: "word ".repeat(1000), prompt: big, subagent_type: "S".repeat(3000) } },
    { hook_event_name: "UserPromptSubmit", session_id: "s".repeat(5000), cwd: "/w", prompt: `/${"c".repeat(5000)}` },
  ];
  for (const event of events) box.direct(event);
  const lines = logText(box.data).split("\n").slice(0, -1);
  expect(lines.length).toBe(events.length);
  expect(Math.max(...lines.map((l) => Buffer.byteLength(l) + 1))).toBeLessThanOrEqual(LINE_MAX);
  const logged = lines.map((l) => JSON.parse(l));
  const byTool = Object.fromEntries(logged.map((r) => [String(r.tool ?? r.event).slice(0, 5), r]));
  const shell = logged.filter((r) => r.tool === "Bash");
  expect([chars(shell[0].args.command), shell[0].args.command_chars > 300_000, chars(shell[0].cwd), shell[0].tool_use_id]).toEqual([COMMAND_MAX, true, PATH_MAX, "t".repeat(ID_MAX)]);
  expect([chars(shell[1].args.command) <= COMMAND_MAX, shell[1].args.command_chars]).toEqual([true, chars(emoji)]);
  expect([chars(byTool.Write.args.path), byTool.Write.args.bytes]).toEqual([PATH_MAX, 200_000]);
  expect([shell[2].lookup.length <= LOOKUPS, Math.max(...shell[2].lookup.map((i: Json) => i.paths.length)) <= LOOKUPS]).toEqual([true, true]);
  const failure = logged.find((r) => r.event === "tool" && r.ok === false) as Json;
  expect([failure.tool, chars(failure.error), failure.error_chars, Object.keys(failure.args.keys).length]).toEqual(["M".repeat(ID_MAX), TEXT_MAX, 9000, 20]);
  expect([byTool.apply.args.paths.length, byTool.apply.args.files]).toEqual([LOOKUPS, 80]);
  expect([chars(byTool.Agent.args.description), byTool.Agent.subagent_type]).toEqual([TEXT_MAX, "S".repeat(ID_MAX)]);
  expect([byTool.promp.session, "command" in byTool.promp, byTool.promp.prompt_chars]).toEqual(["s".repeat(ID_MAX), false, 5001]);
}, 60_000);

describe("input", () => {
  test("malformed input logs nothing", () => {
    const box = new Box();
    const before = files(box.root);
    const bad = [Buffer.from("this is not json"), Buffer.from(""), Buffer.from("[1, 2]"), Buffer.from('"PostToolUse"'), Buffer.from("null"),
      Buffer.concat([Buffer.from('{"hook_event_name": "PostToolUse", "session_id": "'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]),
      Buffer.from("[".repeat(100_000)), Buffer.from('{"session_id": "s"}'), Buffer.from(JSON.stringify({ hook_event_name: ["PostToolUse"], session_id: { a: 1 } }))];
    for (const data of bad) {
      box.direct(data);
      box.run(data);
      expect([data.subarray(0, 20).toString("latin1"), files(box.root)]).toEqual([data.subarray(0, 20).toString("latin1"), before]);
    }
  }, 60_000);

  test("fields of the wrong types give a record with what can be trusted", () => {
    const box = new Box();
    box.direct({ hook_event_name: "PostToolUse", session_id: 7, cwd: ["x"], tool_name: { a: 1 }, tool_input: "text", tool_response: 5, tool_use_id: null, duration_ms: "fast", agent_id: 3 });
    const [r] = records(box.data);
    expect(r).toEqual({ v: 1, ts: r.ts, machine: "box-a", agent: "claude", session: "unknown", event: "tool", cwd: null, repo: null, tool: "unknown", tool_class: "other", ok: true, args: { keys: {} } });
  }, 30_000);

  test("numbers past what JSON can hold in a double are dropped, and the record kept", () => {
    const box = new Box();
    box.direct(`{"hook_event_name": "PostToolUse", "session_id": "big", "tool_name": "Bash", "tool_input": {"command": "ls"}, "duration_ms": 1${"0".repeat(3200)}}`);
    expect(records(box.data).map((r) => [r.session, "duration_ms" in r])).toEqual([["big", false]]);
  }, 30_000);

  // JSON.parse reads 2^53 + 1 as 2^53: a number that may have been rounded is not logged.
  test("a duration of 2^53 + 1 is dropped", () => {
    const box = new Box();
    box.direct('{"hook_event_name": "PostToolUse", "session_id": "edge", "tool_name": "Bash", "tool_input": {"command": "ls"}, "duration_ms": 9007199254740993}');
    expect(records(box.data).map((r) => [r.session, "duration_ms" in r])).toEqual([["edge", false]]);
  }, 30_000);

  // An event must be strict JSON in UTF-8: anything else is dropped whole, silently.
  test("an event that is not strict JSON in UTF-8 writes nothing", () => {
    const prompt = (text: string) => `{"hook_event_name": "UserPromptSubmit", "session_id": "s", "prompt": ${text}}`;
    const box = new Box();
    for (const data of [Buffer.from(prompt('"x", "duration_ms": NaN')), Buffer.from(prompt('"x", "duration_ms": -Infinity')),
      Buffer.concat([Buffer.from(prompt('"a')).subarray(0, -1), Buffer.from([0xed, 0xa0, 0xbd]), Buffer.from('b"}')]),
      Buffer.from(prompt('"x"'), "utf16le")]) box.direct(data);
    expect(records(box.data)).toEqual([]);
  }, 30_000);

  test("a huge event (8 MB) gives one small record and none of its content", () => {
    const box = new Box();
    box.run({ hook_event_name: "PostToolUse", session_id: "huge", cwd: "/w", tool_name: "Write", tool_input: { file_path: "/w/big.bin", content: NEVER.file.repeat(400_000) } });
    const [last] = records(box.data);
    expect([last.session, last.args.bytes, JSON.stringify(last).length < 400]).toEqual(["huge", NEVER.file.length * 400_000, true]);
    expect(logText(box.data).includes(NEVER.file)).toBe(false);
  }, 30_000);

  test("a fake secret in a multi-MB prompt or command is redacted or cut, never kept", () => {
    const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const word = "fakepass739";
    const filler = "lorem ".repeat(500_000); // 3 MB
    const texts = [`deploy --password ${word} and ${secret} ${filler}`, `${"x ".repeat(2045)}${secret} --password ${word} ${filler}`,
      `${filler}${secret} --password ${word} ${filler}`, `${"y".repeat(4090)}${secret} ${filler}`];
    const box = new Box();
    for (const [i, text] of texts.entries()) {
      box.run({ hook_event_name: "UserPromptSubmit", session_id: `p${i}`, cwd: "/w", prompt: text });
      box.run({ hook_event_name: "PostToolUse", session_id: `c${i}`, cwd: "/w", tool_name: "Bash", tool_input: { command: `echo ${text}` } });
    }
    const logged = logText(box.data);
    expect(records(box.data).length).toBe(2 * texts.length);
    for (const part of [word, secret.slice(0, 8), secret.slice(-8)]) expect([part, logged.includes(part)]).toEqual([part, false]);
  }, 60_000);
});

describe("files", () => {
  test("three ids that share a start: three files, each id kept as sent", () => {
    const [a, b] = [`${"z".repeat(64)}-one`, `${"z".repeat(64)}-two`];
    const box = new Box();
    for (const session of [a, b, "ns:run.1"]) box.direct({ hook_event_name: "SessionStart", session_id: session, cwd: "/w" });
    expect(records(box.data).map((r) => r.session).sort()).toEqual([a, b, "ns:run.1"].sort());
    expect(files(box.data).length).toBe(3);
  }, 30_000);

  test("a linked data folder: logged where it leads", () => {
    const folder = fresh("linked");
    const [target, link] = [join(folder, "target"), join(folder, "link")];
    mkdirSync(target);
    symlinkSync(target, link);
    const box = new Box();
    box.config(`ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_DATA=${link}\n`);
    box.direct({ hook_event_name: "UserPromptSubmit", session_id: "files", cwd: "/w", prompt: "hi" });
    expect(files(target).filter((p) => p.endsWith(".jsonl")).length).toBe(1);
  }, 30_000);

  test("stdin held open: the hook ends at its deadline, quietly", async () => {
    const box = new Box();
    const started = performance.now();
    const held = Bun.spawn({ cmd: [BUN, "--no-env-file", "--no-install", HOOK, box.cfg], stdin: "pipe", stdout: "pipe", stderr: "pipe",
      env: { ...box.env(), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, cwd: "/" });
    held.stdin.write('{"hook_event_name": "UserPromptSubmit"');
    held.stdin.flush();
    const code = await held.exited; // stdin stays open: only the deadline can end it
    const took = performance.now() - started;
    held.stdin.end();
    expect([code, await new Response(held.stdout).text(), await new Response(held.stderr).text(), took > DEADLINE - 500 && took < DEADLINE + 1500, files(box.data)]).toEqual([0, "", "", true, []]);
  }, 30_000);

  test("many hooks into one session file at once: every line whole JSON, the count exact", async () => {
    const box = new Box();
    const event = (i: number) => ({ hook_event_name: "PostToolUse", session_id: "burst", cwd: "/w", tool_name: "Bash", tool_use_id: `t${i}`,
      tool_input: { command: `echo ${i} ${"y".repeat(1900)}` } });
    await quiet(Array.from({ length: 32 }, (_, i) => box.spawn(event(i))));
    const [path] = files(box.data);
    const lines = readFileSync(join(box.data, path), "utf8").split("\n");
    expect([lines.at(-1), lines.slice(0, -1).filter((l) => !l).length]).toEqual(["", 0]);
    const burst = lines.slice(0, -1).map((l) => JSON.parse(l));
    expect(burst.map((r) => Number(r.tool_use_id.slice(1))).sort((x, y) => x - y)).toEqual(Array.from({ length: 32 }, (_, i) => i));
    expect(new Set(burst.map((r) => r.args.command_chars))).toEqual(new Set(burst.map((r) => `echo ${r.tool_use_id.slice(1)} `.length + 1900)));
  }, 120_000);
});

describe("machine", () => {
  const event = { hook_event_name: "UserPromptSubmit", session_id: "m", cwd: "/w", prompt: "hi" };
  const idFile = (box: Box) => join(box.state, "atlas", "compound", "machine-id");

  test("made when missing, then kept", () => {
    const box = new Box({ machine: null });
    box.direct(event);
    const tag = readFileSync(idFile(box), "utf8").trim();
    expect(tag).toMatch(/^machine-[0-9a-f]{8}$/);
    box.direct(event);
    expect([records(box.data).map((r) => r.machine), files(join(box.state, "atlas", "compound"))]).toEqual([[tag, tag], ["machine-id"]]);
  }, 30_000);

  test("hooks that make it at once agree", async () => {
    const box = new Box({ machine: null });
    await quiet(Array.from({ length: 8 }, () => box.spawn(event)));
    const tag = readFileSync(idFile(box), "utf8").trim();
    expect([records(box.data).map((r) => r.machine), files(join(box.state, "atlas", "compound"))]).toEqual([Array(8).fill(tag), ["machine-id"]]);
  }, 60_000);

  test("a bad machine-id file or a bad ATLAS_MACHINE logs nothing", () => {
    const bad = new Box({ machine: null });
    write(idFile(bad), "Not A Tag!\n");
    bad.direct(event);
    const named = new Box({ machine: "Bad Tag" });
    named.direct(event);
    expect([files(bad.data), readFileSync(idFile(bad), "utf8"), files(named.data)]).toEqual([[], "Not A Tag!\n", []]);
  }, 30_000);

  test("a machine-id that cannot be written whole is not kept, nor its temporary file", () => {
    const box = new Box({ machine: null });
    const done = spawnSync("/bin/sh", ["-c", 'trap "" XFSZ; ulimit -f 0; exec "$0" --no-env-file --no-install "$1" "$2"', BUN, HOOK, box.cfg], {
      input: JSON.stringify(event), env: { ...box.env(), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, cwd: "/", timeout: 30_000,
    });
    expect([done.status, files(join(box.state, "atlas", "compound")), files(box.data)]).toEqual([0, [], []]);
  }, 30_000);

  test("the tag is in every record and every path, so two machines' trees never collide", () => {
    const trees: string[][] = [];
    for (const machine of ["laptop", "server"]) {
      const box = new Box({ machine });
      for (const event of claudeEvents("/w", "/nowhere/t.jsonl", "/nowhere/a.jsonl").slice(0, 6)) box.direct(event);
      expect([new Set(records(box.data).map((r) => r.machine)), new Set(files(box.data).map((p) => p.split("/").slice(0, 2).join("/")))])
        .toEqual([new Set([machine]), new Set([`logs/${machine}`])]);
      trees.push(files(box.data));
    }
    expect(trees[0].filter((p) => trees[1].includes(p))).toEqual([]);
  }, 60_000);
});

test("a data folder that is a link to a folder not made yet gets the folder made", () => {
  const box = new Box();
  const target = join(box.root, "target");
  symlinkSync(target, join(box.root, "link"));
  box.config(`ATLAS_COMPOUND_DATA=${join(box.root, "link")}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_LOG=1\n`);
  box.direct({ hook_event_name: "UserPromptSubmit", session_id: "d", cwd: "/w", prompt: "hi" });
  expect(records(target).map((r) => r.prompt)).toEqual(["hi"]);
}, 30_000);

test("instruction files: kind, path, size and hash, never a word of them", () => {
  const tmp = fresh("instr");
  const [home, repo] = [join(tmp, "home"), join(tmp, "instr", "repo")];
  const sub = join(repo, "sub");
  const texts: [string, string][] = [[join(home, ".claude", "CLAUDE.md"), `user rules ${NEVER.file}`], [join(home, ".claude", "rules", "a.md"), "rule a"],
    [join(home, ".claude", "rules", "deep", "b.md"), "rule b"], [join(home, ".claude", "rules", "later.md"), "---\npaths: src/**\n---\nlater"],
    [join(repo, "CLAUDE.md"), `project ${NEVER.file}`], [join(sub, "CLAUDE.local.md"), "local"], [join(repo, ".claude", "rules", "r.md"), "---\nname: r\n---\nr"],
    [join(repo, "AGENTS.md"), "agents root"], [join(sub, "AGENTS.md"), "agents sub"], [join(sub, "AGENTS.override.md"), "override sub"],
    [join(home, ".codex", "AGENTS.override.md"), "codex user override"], [join(home, ".codex", "AGENTS.md"), "codex user"],
    [join(home, ".gemini", "config", "rules", "g.md"), "gemini rule"], [join(repo, ".agents", "rules", "y.md"), "agy rule"],
    [join(repo, ".grok", "rules", "k.md"), "grok rule"], [join(repo, ".cursor", "rules", "c.md"), "cursor rule"]];
  for (const [path, text] of texts) write(path, text);
  mkdirSync(join(repo, ".git"));
  symlinkSync(join(home, ".claude", "CLAUDE.md"), join(home, ".gemini", "GEMINI.md"));
  const project = repo.replace(/[^A-Za-z0-9]/g, "-");
  write(join(home, ".claude", "projects", project, "memory", "MEMORY.md"), "- [x](x.md) one memory");
  const side = join(tmp, "instr", "side");
  write(join(side, ".git"), `gitdir: ${repo}/.git/worktrees/side\n`);
  const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
  const found = (agent: string, cwd: unknown) => instructions(agent, cwd, home);
  const listed = (agent: string, cwd: string) => found(agent, cwd).filter((e) => e.kind !== "managed").map((e) => [e.kind, e.path]);
  const memory = ["memory", `~/.claude/projects/${project}/memory/MEMORY.md`];

  // Claude Code: a rule with paths: is not loaded at start; a linked worktree shares its main checkout's auto memory.
  expect(listed("claude", sub)).toEqual([["user", "~/.claude/CLAUDE.md"], ["user-rule", "~/.claude/rules/a.md"], ["user-rule", "~/.claude/rules/deep/b.md"],
    ["project", "CLAUDE.md"], ["project-local", "sub/CLAUDE.local.md"], ["rule", ".claude/rules/r.md"], memory]);
  expect(listed("claude", side).slice(-1)).toEqual([memory]);
  expect(found("claude", sub).find((e) => e.path === "CLAUDE.md")).toEqual({ kind: "project", path: "CLAUDE.md", bytes: statSync(join(repo, "CLAUDE.md")).size, sha: sha(join(repo, "CLAUDE.md")) });
  expect(listed("codex", sub)).toEqual([["user", "~/.codex/AGENTS.override.md"], ["project", "AGENTS.md"], ["project", "sub/AGENTS.override.md"]]);
  expect(listed("grok", sub)).toEqual([["project", "AGENTS.md"], ["project", "CLAUDE.md"], ["rule", ".grok/rules/k.md"], ["project", "sub/AGENTS.md"],
    ["project-local", "sub/CLAUDE.local.md"], ["rule", ".claude/rules/r.md"], ["rule", ".cursor/rules/c.md"]]);
  const gemini = found("antigravity", sub);
  expect(gemini.map((e) => [e.kind, e.path])).toEqual([["user", "~/.gemini/GEMINI.md"], ["user-rule", "~/.gemini/config/rules/g.md"], ["project", "sub/AGENTS.md"],
    ["project", "AGENTS.md"], ["rule", ".agents/rules/y.md"]]);
  expect(gemini[0].sha).toBe(sha(join(home, ".claude", "CLAUDE.md"))); // a link is followed
  unlinkSync(join(repo, "CLAUDE.md"));
  unlinkSync(join(sub, "CLAUDE.local.md"));
  expect(listed("claude", sub).filter(([k]) => k === "project").map(([, p]) => p)).toEqual(["AGENTS.md", "sub/AGENTS.md"]); // AGENTS.md when no CLAUDE.md is there
  const inner = join(home, "proj"); // a checkout in the home folder: the walk passes ~/.claude/CLAUDE.md, which does not count
  mkdirSync(join(inner, ".git"), { recursive: true });
  write(join(inner, "AGENTS.md"), "inner agents");
  write(join(inner, ".claude", "AGENTS.md"), "inner claude agents");
  expect(listed("claude", inner).filter(([k]) => k === "user" || k === "project")).toEqual([["user", "~/.claude/CLAUDE.md"], ["project", "AGENTS.md"], ["project", ".claude/AGENTS.md"]]);
  expect(spawnSync("mkfifo", [join(repo, "CLAUDE.md")], { env: { PATH: "/usr/bin:/bin" }, timeout: 10_000 }).status).toBe(0);
  const started = performance.now();
  expect([listed("claude", sub).some(([, p]) => p === "CLAUDE.md"), performance.now() - started < 2000]).toEqual([false, true]); // a named pipe is skipped, without a wait
  for (let i = 0; i < 30; i++) write(join(repo, ".claude", "rules", `n${String(i).padStart(2, "0")}.md`), String(i));
  expect(found("claude", sub).length).toBe(FILES);
  expect([found("claude", "relative"), found("nobody", sub), found("claude", null)]).toEqual([[], [], []]);

  const box = new Box();
  box.run({ hook_event_name: "SessionStart", session_id: "instr", cwd: sub, source: "startup" }, { env: { HOME: home } });
  const text = JSON.stringify(records(box.data)[0]);
  expect([records(box.data)[0].instructions?.length, text.includes(NEVER.file), text.includes("user rules")]).toEqual([FILES, false, false]);
  // A list too long for one line is dropped, the folder kept, and the record says it was cut.
  const saved = process.env.HOME;
  process.env.HOME = home;
  try {
    const record = build({ hook_event_name: "SessionStart", session_id: "s", cwd: sub }, "box-a", undefined, 0) as Json;
    record.instructions = Array(40).fill(record.instructions).flat();
    const line = encode(record) as Buffer;
    const back = JSON.parse(line.toString());
    expect([line.length <= LINE_MAX, "instructions" in back, back.cut, back.cwd]).toEqual([true, false, true, record.cwd]);
  } finally {
    process.env.HOME = saved;
  }
}, 60_000);

// --- privacy -----------------------------------------------------------------------------------

// `value` with the canary in every string but the UNPLANTED keys, as a patch where a patch stands
// and as a shell's script where Codex sends a command as words.
function planted(value: unknown, key: string, canary: string): unknown {
  if (Array.isArray(value)) {
    if ((key === "command" || key === "cmd") && value.length && value.every((v) => typeof v === "string")) {
      return value[0] === "apply_patch" ? ["apply_patch", `*** Begin Patch\n*** Add File: ${canary}\n+${canary}\n*** End Patch`] : ["bash", "-lc", canary];
    }
    return value.map((v) => planted(v, key, canary));
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, UNPLANTED.has(k) ? v : planted(v, k, canary)]));
  return typeof value === "string" ? canary : value;
}

test("privacy: a credential in every string of every event never reaches the log", () => {
  let seed = 20261205;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = (from: string, n: number) => Array.from({ length: n }, () => from[Math.floor(random() * from.length)]).join("");
  const alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const tokens = [`ghp_${pick(alnum, 36)}`, `github_pat_${pick(alnum, 30)}`, `sk-${pick(alnum, 30)}`, `AKIA${pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16)}`,
    `xoxb-${pick("0123456789", 12)}-${pick(alnum, 20)}`, `glpat-${pick(alnum, 24)}`, `hf_${pick(alnum, 34)}`,
    `eyJ${pick(alnum, 20)}.${pick(alnum, 20)}.${pick(alnum, 20)}`];
  const words = [`plainpass${pick("0123456789", 6)}`, `userpart${pick("0123456789", 6)}`];
  const canary = `run ${tokens[0]} --password ${words[0]} https://${words[1]}@example.com/x ${tokens.slice(1).join(" ")}`;
  const box = new Box();
  const work = join(box.home, "proj"); // written from ~ in the log
  const events = [...claudeEvents(work, `${work}/t.jsonl`, `${work}/a.jsonl`), ...codexEvents(work, `${work}/rollout-1.jsonl`), ...grokEvents(work),
    ...agyEvents(work, `${work}/t.jsonl`),
    { hook_event_name: "PostToolUse", session_id: "s", turn_id: "t", tool_name: "shell", cwd: work, tool_input: { command: ["apply_patch", "*** Begin Patch\n*** End Patch"] } },
    { hook_event_name: "PostToolUse", session_id: "s", tool_name: "LS", tool_input: { path: "x" } },
    { hook_event_name: "PostToolUseFailure", session_id: "s", tool_name: "Skill", tool_input: { skill: "x" }, error: "e" }];
  for (const event of events) box.run(planted(event, "", canary));
  const folder = fresh("privacy-brain");
  const brain = join(folder, "notes");
  mkdirSync(join(brain, "inbox"), { recursive: true });
  const looked = new Box({ extra: `ATLAS_BRAIN_PATH=${brain}\n` });
  looked.run({ hook_event_name: "PostToolUse", session_id: "b", cwd: brain, tool_name: "Bash", tool_input: { command: `grep -rn '${canary}' ${brain}` }, tool_response: { stdout: canary } });
  const text = logText(box.data);
  expect(text.split("\n").length - 1).toBe(events.filter((e) => build(e, "box-a") !== undefined).length); // a planted event is logged as the plain one is
  expect(text.split("run [redacted] --password [redacted]").length - 1).toBeGreaterThan(10); // the text around a credential is kept
  expect(records(looked.data)[0].lookup?.length).toBe(1);
  for (const logged of [text, logText(looked.data)]) {
    for (const secret of [...tokens, ...words]) expect([secret.slice(0, 6), logged.includes(secret)]).toEqual([secret.slice(0, 6), false]);
    for (const real of [...REAL_NAMES, box.home, looked.home]) expect(logged.includes(real)).toBe(false);
  }
}, 120_000);
