// Checks for inventory.ts and backup.ts: `bun test skills/memory-review` from the plugin's folder.
//
// Everything runs in a throwaway home folder that holds invented memories, rules and instruction
// files; the real home folder, the real config and the network are never touched. A spy on node:fs
// records every file the inventory reads and every folder it lists, so "reads only its scope" is
// checked on what the tool did and not only on what it printed. GIT_DIR, GIT_INDEX_FILE and
// GIT_WORK_TREE point at a decoy, as inside a git hook: no git call may reach it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitEnv } from "../../setup/tools/config.ts";
import * as bk from "./backup.ts";
import { ANTIGRAVITY_RULE, collect, encode, loadedPart, MASK, mask, MAX_PEERS, NEVER, type Result, realpath, secretLines, show, SKIP_BYTES, table } from "./inventory.ts";

setDefaultTimeout(60_000);
const HERE = import.meta.dir;

// Values shaped like secrets are put together at run time, so that no file of this repository holds
// one. They are invented.
const TOKEN = `gh${"p_"}${"a1B2".repeat(9)}`;
const PASSWORD = "Zx9".repeat(6);
const KEY_LINE = `-----BEGIN ${"RSA PRIVATE KEY-----"}`;
const KEY_END = `-----END ${"RSA PRIVATE KEY-----"}`;
const KEY_BODY = [`MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${"BKcwggSjAgEAAoIBAQC7"}`, `Zm9yLXRoZS1zZWxmdGVzdC1vbmx5${"LW5vdC1hLXJlYWwta2V5"}`];
const CANARY = `canary-${"7f3a91"}-outside-the-scope`;
const hex = (algo: string, text: string) => createHash(algo).update(text).digest("hex");
// One line per shape of secret: [the line, the value that must never be printed].
const SHAPES: [string, string][] = [
  [`SECRET_KEY=${"kd83jd"}HH29sk`, `${"kd83jd"}HH29sk`],
  [`export DB_PASSWORD=${"hunter"}TwoTwo2`, `${"hunter"}TwoTwo2`],
  [`password: ${"correcthorse"}batterystaple`, `${"correcthorse"}batterystaple`],
  [`{"apiKey": "${"kq7 pl2"} zz", "user": "shop"}`, `${"kq7 pl2"} zz`],
  [`postgres://shop:${"urlPass"}Word1@db.example.invalid/shop`, `${"urlPass"}Word1`],
  [`curl -H "Authorization: Bearer ${"abcDEFghi"}jklMNO" https://api.example.invalid`, `${"abcDEFghi"}jklMNO`],
  [`sk${"_live_"}4eC39HqLyjWDarjtT1zdp7dc`, "4eC39HqLyjWDarjtT1zdp7dc"],
  [`mysql -u shop -p${"myPw"}Value7 shopdb`, `${"myPw"}Value7`],
  [`deploy --password ${"flagPw"}Value9 --verbose`, `${"flagPw"}Value9`],
];
// A commit hash and a checksum: the log's net takes them, memory-review leaves them as they are.
const NET_ONLY = [`Fixed in commit ${hex("sha1", "fixture")}.`, `The archive's sha256 is ${hex("sha256", "fixture")}`];
// Lines that hold no secret: they must be printed as they are, and not flagged.
const PLAIN = ["the token is read from ATLAS_SHOP_TOKEN", "Token usage: keep it low", "see https://example.invalid:8080/docs@v2", "mysql -h db -P3306 shopdb", "sshpass reads it with -f", ...NET_ONLY];

const GLOBAL = `# How to work

Keep answers short.

## Editing

- Show the plan before you edit more than three files.
  - A one-line plan is enough for a rename.

  The plan names the files.
- Run \`make check\` before you say a change is done.
- Deploy notes live in \`~/notes/deploy.md\`, old ones in \`~/notes/gone.md\`.
- The staging key is ${TOKEN} for now.

## Commands

\`\`\`
# not a heading
- not an item
\`\`\`

1. First numbered rule.
2. Second numbered rule,
wrapped onto a second line.

Closing text after the list.
`;

const INDEX = `# Memory index

- [Run the checks](feedback_checks.md) - run \`make check\` before calling a change done
- [Staging host](project_staging.md) - the staging host is \`stage-2\`
- [Old linter](feedback_linter.md) - the linter script moved to \`tools/\`
- [Gone](reference_gone.md) - a note that was deleted
`;
const STAGING = "The staging host is `stage-2`. Nothing else may be deployed there on a Friday.\n";

// --- the scratch home --------------------------------------------------------------------------

const TMP = realpath(mkdtempSync(join(tmpdir(), "memory-review-")));
const HOME = `${TMP}/home`;
const CLAUDE = `${HOME}/.claude`;
const SHOP = `${HOME}/work/shop`;
const PROJECT = `${CLAUDE}/projects/${encode(SHOP)}`;
const MEMORY = `${PROJECT}/memory`;
const LEDGER = `${CLAUDE}/projects/-srv-ledger`;
const DECOY = `${TMP}/decoy`;
const SCRATCH_ENV: Record<string, string> = {
  HOME,
  XDG_STATE_HOME: `${TMP}/state`,
  XDG_CACHE_HOME: `${TMP}/cache`,
  XDG_CONFIG_HOME: `${TMP}/config`,
  ATLAS_CONFIG: `${TMP}/atlas.env`,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: TMP,
  GIT_DIR: `${DECOY}/repo.git`,
  GIT_INDEX_FILE: `${DECOY}/index`,
  GIT_WORK_TREE: `${DECOY}/tree`,
};
const DROPPED = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PROJECT_DIR_NAME", "ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "CODEX_HOME"];
const saved = { ...process.env };

function write(path: string, text: string | Uint8Array, mode?: number): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (mode !== undefined) chmodSync(path, mode);
  return path;
}

function git(folder: string, ...args: string[]): void {
  const done = Bun.spawnSync(["git", "-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: gitEnv() });
  expect(done.exitCode).toBe(0);
}

function buildHome(): void {
  write(`${CLAUDE}/CLAUDE.md`, GLOBAL);
  write(`${HOME}/notes/deploy.md`, "How the shop is deployed.\n");
  write(`${CLAUDE}/rules/style.md`, "- Use two-space indents in Markdown lists.\n- Headings in sentence case.\n");
  write(`${CLAUDE}/rules/web/forms.md`, '---\npaths:\n  - "src/web/**/*.tsx"\n---\n- Every form field has a label.\n');
  write(`${CLAUDE}/shared/linked.md`, "- A rule kept in another folder of the Claude folder.\n");
  symlinkSync(`${CLAUDE}/shared/linked.md`, `${CLAUDE}/rules/linked.md`);
  write(`${HOME}/rulesrc/outside.md`, "- A rule kept in a dotfiles folder.\n");
  symlinkSync(`${HOME}/rulesrc/outside.md`, `${CLAUDE}/rules/outside.md`);
  write(`${CLAUDE}/rules/notes.txt`, CANARY);
  write(`${CLAUDE}/rules/.hidden.md`, CANARY);
  write(`${CLAUDE}/rules/.cache/kept.md`, CANARY);
  write(`${HOME}/elsewhere/shared.md`, "- A rule in a folder the rules folder links to.\n");
  symlinkSync(`${HOME}/elsewhere`, `${CLAUDE}/rules/shared`);
  mkdirSync(`${HOME}/.codex`);
  symlinkSync("../.claude/CLAUDE.md", `${HOME}/.codex/AGENTS.md`);
  write(`${HOME}/.grok/AGENTS.md`, "- Answer in one paragraph.\n");
  mkdirSync(`${HOME}/.gemini`);
  linkSync(`${HOME}/.grok/AGENTS.md`, `${HOME}/.gemini/GEMINI.md`);

  write(`${SHOP}/CLAUDE.md`, "# Shop\n\n- Tests run with `make test`.\n- Never edit files under `vendor/`.\n");
  symlinkSync("CLAUDE.md", `${SHOP}/AGENTS.md`);
  write(`${SHOP}/CLAUDE.local.md`, "- My local port is 4010.\n");
  write(`${SHOP}/.claude/rules/api.md`, "- Handlers return typed errors.\n");
  write(`${SHOP}/docs/notes.md`, CANARY);
  mkdirSync(`${SHOP}/src`);
  git(SHOP, "init", "-q", "-b", "main");
  git(SHOP, "add", "-A");
  git(SHOP, "commit", "-q", "-m", "init");

  write(`${MEMORY}/MEMORY.md`, INDEX);
  write(
    `${MEMORY}/feedback_checks.md`,
    `---\nname: Run the checks\ndescription: Run the checks first (the old password was password=${PASSWORD})\ntype: feedback\nmodified: 2026-11-20T09:00:00Z\n---\nRun \`make check\` before calling a change done.\n\n**Why:** a change was reported done while the checks were failing.\n`,
  );
  write(`${MEMORY}/project_staging.md`, STAGING);
  write(`${MEMORY}/feedback_linter.md`, "Run the linter with `./scripts/lint.sh` from the root of the shop repository before every commit.\n");
  write(`${MEMORY}/orphan.md`, "A note that the index does not link.\n");
  write(`${PROJECT}/1111.jsonl`, `${JSON.stringify({ type: "user", text: CANARY })}\n`);
  write(`${LEDGER}/memory/MEMORY.md`, "- [Linter](feedback_linter.md) - lint first\n- [Staging](project_staging.md) - where staging is\n");
  write(`${LEDGER}/memory/feedback_linter.md`, "Before every commit, run the linter with `./scripts/lint.sh` from the root of the shop repository.\n");
  write(`${LEDGER}/memory/project_staging.md`, STAGING);
  write(`${LEDGER}/2222.jsonl`, CANARY);
  write(`${CLAUDE}/projects/-srv-empty/3333.jsonl`, CANARY);
  write(`${CLAUDE}/settings.json`, JSON.stringify({ env: { NOTE: CANARY } }));
  write(`${HOME}/secrets.txt`, CANARY);
  // Links named like rules that lead to a transcript, a settings file and the config file.
  symlinkSync(`${PROJECT}/1111.jsonl`, `${CLAUDE}/rules/alias.md`);
  symlinkSync(`${CLAUDE}/settings.json`, `${CLAUDE}/rules/prefs.md`);
  symlinkSync(`${TMP}/atlas.env`, `${CLAUDE}/rules/config.md`);
}

beforeAll(() => {
  for (const name of DROPPED) delete process.env[name];
  Object.assign(process.env, SCRATCH_ENV);
  mkdirSync(DECOY);
  write(`${TMP}/atlas.env`, "ATLAS_MACHINE=box-a\n");
  buildHome();
});

afterAll(() => {
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
  rmSync(TMP, { recursive: true, force: true });
});

// --- helpers -----------------------------------------------------------------------------------

type Seen = { result: Result; opened: Set<string>; listed: Set<string> };

// Run the inventory in this process, with the real paths of the files it read and the folders it listed.
function watched(options: Parameters<typeof collect>[0]): Seen {
  const reads = spyOn(fs, "readFileSync");
  const lists = spyOn(fs, "readdirSync");
  try {
    const result = collect(options);
    const real = (calls: unknown[][]) => new Set(calls.map((c) => String(c[0])).filter((p) => p.startsWith("/")).map(realpath));
    return { result, opened: real(reads.mock.calls), listed: real(lists.mock.calls) };
  } finally {
    reads.mockRestore();
    lists.mockRestore();
  }
}

function cli(tool: string, args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  const done = Bun.spawnSync([process.execPath, "--no-env-file", "--config=/dev/null", `${HERE}/${tool}`, ...args], {
    cwd: options.cwd ?? `${SHOP}/src`,
    env: { ...process.env, ...options.env },
  });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

const files = (result: Result) => result.files as unknown as Record<string, any>[];
const byShow = (result: Result) => Object.fromEntries(files(result).map((f) => [f.show, f]));
const idsOf = (record: { entries: { id: string }[] }) => record.entries.map((e) => e.id);
const findings = (result: Result, kind: string) => result.findings.filter((x) => x.kind === kind).map((x) => [x.show, x.line ?? null]);
const inTmp = (paths: Set<string>) => new Set([...paths].filter((p) => p.startsWith(TMP)));
const sha = (path: string) => hex("sha256", readFileSync(path) as unknown as string);
const MEM = `~/.claude/projects/${encode(SHOP)}/memory`;

// Every path under a folder with its type, mode, size, change time, link target and content hash.
function snapshot(root: string, found: Record<string, unknown[]> = {}): Record<string, unknown[]> {
  for (const name of readdirSync(root)) {
    const path = `${root}/${name}`;
    const info = lstatSync(path, { bigint: true });
    const entry: unknown[] = [info.mode, info.mtimeNs];
    if (info.isSymbolicLink()) entry.push(readlinkSync(path));
    else if (info.isFile()) {
      entry.push(info.size);
      if (info.mode & 0o400n && info.size < 1n << 20n) entry.push(sha(path));
    } else if (info.isDirectory()) snapshot(path, found);
    found[path] = entry;
  }
  return found;
}

// --- the inventory -------------------------------------------------------------------------------

describe("inventory", () => {
  let first: Seen;
  let firstIds: string[];

  test("the default scope: every file once, in order, by kind", () => {
    first = watched({ cwd: `${SHOP}/src` });
    const { result } = first;
    expect(Object.keys(byShow(result))).toEqual([
      "~/.claude/CLAUDE.md", "~/.claude/rules/linked.md", "~/.claude/rules/outside.md", "~/.claude/rules/shared/shared.md", "~/.claude/rules/style.md",
      "~/.claude/rules/web/forms.md", "~/.grok/AGENTS.md", "~/work/shop/CLAUDE.md", "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md",
      `${MEM}/MEMORY.md`, `${MEM}/feedback_checks.md`, `${MEM}/feedback_linter.md`, `${MEM}/orphan.md`, `${MEM}/project_staging.md`,
    ]);
    expect(files(result).map((f) => f.kind)).toEqual(["instructions", "rules", "rules", "rules", "rules", "rules", "instructions", "instructions",
      "instructions", "rules", "memory-index", "memory", "memory", "memory", "memory"]);
    const scope = result.scope as Record<string, unknown>;
    expect(scope.repository).toBe(SHOP); // found from a subfolder, whatever GIT_DIR says
    expect(scope.current_project).toBe(encode(SHOP));
    expect(result.other_projects).toEqual(["-srv-ledger"]); // only projects with memory
    expect(result.not_found).toEqual([]); // a default path with no file is not an error
  });

  test("a file reached by links is listed once, under the first path, with its real file", () => {
    const f = byShow(first.result);
    expect(f["~/.claude/CLAUDE.md"].also.map((a: any) => a.show)).toEqual(["~/.codex/AGENTS.md"]);
    expect(f["~/.grok/AGENTS.md"].also.map((a: any) => a.show)).toEqual(["~/.gemini/GEMINI.md"]); // a hard link
    expect(f["~/work/shop/CLAUDE.md"].also.map((a: any) => a.show)).toEqual(["~/work/shop/AGENTS.md"]);
    expect(f["~/.claude/rules/linked.md"].real).toBe(`${CLAUDE}/shared/linked.md`);
    expect(f["~/.claude/rules/outside.md"].real).toBe(`${HOME}/rulesrc/outside.md`);
    expect("real" in f["~/.claude/CLAUDE.md"]).toBe(false);
  });

  test("a link to a file that is not .md is reported and not followed", () => {
    const skipped = Object.fromEntries(first.result.findings.filter((x) => x.kind === "skipped-link").map((x) => [x.show, x.text]));
    expect(Object.keys(skipped).sort()).toEqual(["~/.claude/rules/alias.md", "~/.claude/rules/config.md", "~/.claude/rules/prefs.md"]);
    expect(skipped["~/.claude/rules/alias.md"]).toEndWith("which is not a .md file: not read");
  });

  test("what loads, and when", () => {
    const f = byShow(first.result);
    expect(f["~/.claude/rules/web/forms.md"].loads).toBe("when a file that matches its `paths` is read");
    expect(f["~/.claude/rules/web/forms.md"].frontmatter).toEqual({ paths: "" });
    const size = Buffer.byteLength(INDEX);
    expect(f[`${MEM}/MEMORY.md`].loaded).toEqual({ lines: 6, bytes: size, of_lines: 6, of_bytes: size, cut: null, edge: null });
    const every = ["~/.claude/CLAUDE.md", "~/.claude/rules/linked.md", "~/.claude/rules/outside.md", "~/.claude/rules/shared/shared.md",
      "~/.claude/rules/style.md", "~/work/shop/CLAUDE.md", "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md", `${MEM}/MEMORY.md`];
    expect(first.result.every_session).toEqual({ files: every.length, lines: every.reduce((n, p) => n + f[p].lines, 0), bytes: every.reduce((n, p) => n + f[p].bytes, 0) });
    expect(f["~/work/shop/CLAUDE.md"].bytes).toBe(statSync(`${SHOP}/CLAUDE.md`).size);
    expect(f["~/.claude/CLAUDE.md"].lines).toBe(GLOBAL.split("\n").length - 1);
    expect(f["~/.claude/CLAUDE.md"].sha256).toBe(hex("sha256", GLOBAL));
    expect(f["~/.claude/CLAUDE.md"].modified).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  test("only the scope is read and listed: no transcript, settings file or config, no dot folder", () => {
    const { result, opened, listed } = first;
    expect(inTmp(opened)).toEqual(new Set(files(result).map((f) => realpath(f.path))));
    expect([...opened].filter((p) => NEVER.test(p))).toEqual([]);
    expect(inTmp(listed)).toEqual(new Set([`${CLAUDE}/projects`, `${CLAUDE}/rules`, `${CLAUDE}/rules/web`, `${HOME}/elsewhere`, `${SHOP}/.claude/rules`,
      MEMORY, `${HOME}/.gemini/config/rules`, `${SHOP}/.agents/rules`, `${SHOP}/.agent/rules`]));
    const text = JSON.stringify(result) + table(result, true);
    expect([text.includes(CANARY), text.includes("ATLAS_MACHINE")]).toEqual([false, false]);
  });

  test("entries: nested lines stay with their item, fenced code is not split, headings name the section", () => {
    const record = byShow(first.result)["~/.claude/CLAUDE.md"];
    const lines = GLOBAL.split("\n");
    const at = (start: string) => lines.findIndex((l) => l.startsWith(start)) + 1;
    expect(record.entries.map((e: any) => [e.quote, e.kind, e.line, e.end, e.section])).toEqual([
      ["Keep answers short.", "text", 3, 3, "How to work"],
      ["Show the plan before you edit more than three files.", "item", at("- Show"), at("  The plan"), "How to work > Editing"],
      ["Run `make check` before you say a change is done.", "item", at("- Run"), at("- Run"), "How to work > Editing"],
      ["Deploy notes live in `~/notes/deploy.md`, old ones in `~/notes/gone.md`.", "item", at("- Deploy"), at("- Deploy"), "How to work > Editing"],
      [MASK, "item", at("- The staging"), at("- The staging"), "How to work > Editing"],
      ["# not a heading", "text", at("```"), at("```") + 3, "How to work > Commands"],
      ["First numbered rule.", "item", at("1. "), at("1. "), "How to work > Commands"],
      ["Second numbered rule,", "item", at("2. "), at("wrapped"), "How to work > Commands"],
      ["Closing text after the list.", "text", at("Closing"), at("Closing"), "How to work > Commands"],
    ]);
  });

  test("ids: a letter for the kind and six hex digits, unique", () => {
    firstIds = files(first.result).flatMap(idsOf);
    expect(firstIds.every((i) => /^[mir]-[0-9a-f]{6}(-\d+)?$/.test(i))).toBe(true);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    const f = byShow(first.result);
    expect([idsOf(f["~/.claude/rules/style.md"])[0][0], idsOf(f["~/.claude/CLAUDE.md"])[0][0], idsOf(f[`${MEM}/MEMORY.md`])[0][0]]).toEqual(["r", "i", "m"]);
  });

  test("a path an entry names is looked up, never opened, and a missing one is a finding", () => {
    const record = byShow(first.result)["~/.claude/CLAUDE.md"];
    expect(record.entries.find((e: any) => e.quote.startsWith("Deploy")).refs).toEqual([{ path: "~/notes/deploy.md", exists: true }, { path: "~/notes/gone.md", exists: false }]);
    expect(first.result.findings.filter((x) => x.kind === "dead-path").map((x) => x.text.split("`")[1]).sort()).toEqual(["reference_gone.md", "~/notes/gone.md"]);
    expect(findings(first.result, "not-indexed")).toEqual([[`${MEM}/orphan.md`, null]]);
  });

  test("the same content gives the same inventory, in this process and from the command line", () => {
    expect(collect({ cwd: `${SHOP}/src` })).toEqual(first.result);
    const out = cli("inventory.ts", ["--json"]);
    expect([out.code, JSON.parse(out.out)]).toEqual([0, first.result]);
  });

  test("a secret is never printed, and is named by file and line", () => {
    const { result } = first;
    const f = byShow(result);
    const text = JSON.stringify(result) + table(result, true) + cli("inventory.ts", ["--entries"]).out;
    expect([text.includes(TOKEN), text.includes(PASSWORD)]).toEqual([false, false]);
    expect(findings(result, "secret")).toEqual([
      ["~/.claude/CLAUDE.md", GLOBAL.split("\n").indexOf(`- The staging key is ${TOKEN} for now.`) + 1],
      [`${MEM}/feedback_checks.md`, 3],
    ]);
    expect(f["~/.claude/CLAUDE.md"].entries.filter((e: any) => e.secret).length).toBe(1);
    const described = f[`${MEM}/feedback_checks.md`].frontmatter.description;
    expect([described.includes(PASSWORD), described.includes(MASK)]).toEqual([false, true]);
  });

  test("a commit hash, a checksum and plain lines are not secrets", () => {
    for (const line of PLAIN) expect([mask(line), [...secretLines([line])[0]]]).toEqual([line, []]);
  });

  test("every shape of secret is masked in every field and every form of the output", () => {
    const folder = `${TMP}/shapes`;
    const named = TOKEN.replaceAll("a1B2", "e5F6");
    let body = SHAPES.map(([line], n) => `- Shape ${n}: ${line}\n`).join("") + PLAIN.map((l) => `- ${l}\n`).join("");
    body += `- ${"A long line that reaches the place where a quote is cut, ".repeat(2).slice(0, 100)}${TOKEN.replaceAll("a1B2", "g7H8")}\n`; // the cut falls inside the token
    body += `- The deploy key: ${KEY_LINE}\n${KEY_BODY[0]}\n\n${KEY_BODY[1]}\n${KEY_END}\n`;
    body += `\n## Staging, password=${PASSWORD}x\n\n- See [the note](notes/${named}.md) and \`~/keys/${named}\`.\n`;
    write(`${folder}/shapes.md`, `---\nname: Shapes\ndescription: token=${"frontMatter"}Value1\n---\n${body}`);
    write(`${folder}/${named}.md`, "- A file whose name is a token.\n");
    write(`${folder}/real-${named}/target.md`, "- Reached through a link.\n");
    symlinkSync(`${folder}/real-${named}/target.md`, `${folder}/alias.md`);
    const values = [...SHAPES.map(([, v]) => v), ...KEY_BODY, named, `${PASSWORD}x`, `${"frontMatter"}Value1`, "g7H8g7H8"];
    const data = collect({ files: [folder], only: true });
    const args = ["--only", "--file", folder];
    const forms = { JSON: JSON.stringify(data), table: table(data), "table with entries": table(data, true), "--json": cli("inventory.ts", [...args, "--json"]).out, "plain command": cli("inventory.ts", args).out, "--entries": cli("inventory.ts", [...args, "--entries"]).out };
    for (const [form, text] of Object.entries(forms)) expect([form, text.length > 200, values.filter((v) => text.includes(v))]).toEqual([form, true, []]);

    const shapes = files(data).find((f) => f.show.endsWith("shapes.md")) as Record<string, any>;
    const lines = readFileSync(`${folder}/shapes.md`, "utf8").split("\n");
    const flagged = new Set(data.findings.filter((x) => x.kind === "secret" && x.show.endsWith("shapes.md")).map((x) => x.line));
    expect(lines.flatMap((line, i) => (SHAPES.some(([s]) => line.endsWith(s)) && !flagged.has(i + 1) ? [i + 1] : []))).toEqual([]);
    expect(lines.flatMap((line, i) => (PLAIN.includes(line.slice(2)) && flagged.has(i + 1) ? [i + 1] : []))).toEqual([]);
    for (const line of [KEY_BODY[0], KEY_BODY[1], KEY_END]) expect(flagged.has(lines.indexOf(line) + 1)).toBe(true); // every line of a key block
    const quotes: string[] = shapes.entries.map((e: any) => e.quote);
    expect(quotes.filter((q) => PLAIN.includes(q))).toEqual(PLAIN);
    expect(quotes.slice(quotes.indexOf(PLAIN.at(-1) as string) + 2, quotes.indexOf(PLAIN.at(-1) as string) + 4)).toEqual([MASK, MASK]);
    expect(shapes.frontmatter.description).toBe(`token=${MASK}`);
    expect(shapes.entries.at(-1).section).toBe(`Staging, password=${MASK}`);
    const paths = files(data).map((f) => f.show).sort();
    expect([paths[0].endsWith(`/${MASK}.md`), files(data).filter((f) => f.real?.endsWith(`real-${MASK}/target.md`)).length]).toEqual([true, 1]);
    for (const [line] of SHAPES) expect(mask(mask(line))).toBe(mask(line));
  });

  test("a key header in a sentence flags its own line, not the lines after it", () => {
    const prose = [`Such a file starts with ${KEY_LINE} and nothing closes it here.`, "- A plain rule after it.", "- And another one."];
    const [found, body] = secretLines(prose);
    expect([[...found], [...body]]).toEqual([[1], []]);
  });

  // Name and value pairs that hold a credential, as a Kubernetes manifest and a HAR file write them.
  test.each([
    ["a Kubernetes env entry", (v: string) => `{"name": "DB_PASSWORD", "value": "${v}"}`],
    ["a Kubernetes env entry in flow style", (v: string) => `env: [{name: DB_PASSWORD, value: ${v}}]`],
    ["a HAR Basic Authorization header", (v: string) => `{"name": "Authorization", "value": "Basic ${btoa(`deploy:${v}`)}"}`],
  ])("%s in a quote is masked and flagged", (label, form) => {
    const value = `Kq9${"zLmW4rT"}x1`;
    const line = form(value);
    const secret = line.includes("Basic") ? btoa(`deploy:${value}`) : value;
    const path = write(`${TMP}/pairs/${encode(label)}.md`, `- ${line}\n`);
    const data = collect({ files: [path], only: true });
    const out = cli("inventory.ts", ["--only", "--file", path, "--json"]).out + cli("inventory.ts", ["--only", "--file", path, "--entries"]).out;
    expect([files(data)[0].entries[0].quote, findings(data, "secret").length, (JSON.stringify(data) + out).includes(secret)]).toEqual([MASK, 1, false]);
  });

  test("the inventory changes nothing: no file, mode, time or link", () => {
    const before = snapshot(HOME);
    collect({ cwd: `${SHOP}/src` });
    collect({ cwd: `${SHOP}/src`, projects: ["all"], repos: [SHOP], memories: [MEMORY], files: [`${CLAUDE}/rules`] });
    for (const args of [[], ["--entries"], ["--json"], ["--project", "all", "--json"], ["--only", "--memory", MEMORY]]) expect(cli("inventory.ts", args).code).toBe(0);
    expect(snapshot(HOME)).toEqual(before);
  });

  test("--project all reads every project's memory and never a project's own folder", () => {
    const { result, opened, listed } = watched({ cwd: `${SHOP}/src`, projects: ["all"] });
    const f = byShow(result);
    expect("~/.claude/projects/-srv-ledger/memory/MEMORY.md" in f).toBe(true);
    expect(result.other_projects).toEqual([]);
    expect([...opened].filter((p) => NEVER.test(p))).toEqual([]);
    expect([PROJECT, LEDGER, `${CLAUDE}/projects/-srv-empty`].filter((p) => listed.has(p))).toEqual([]);
    expect(JSON.stringify(result).includes(CANARY)).toBe(false);

    // The same text in two files is a duplicate; the same words in another order a near-duplicate.
    const [a] = f[`${MEM}/project_staging.md`].entries;
    const [b] = f["~/.claude/projects/-srv-ledger/memory/project_staging.md"].entries;
    expect([a.same, b.same, a.id !== b.id]).toEqual([[b.id], [a.id], true]);
    const [c] = f[`${MEM}/feedback_linter.md`].entries;
    const [d] = f["~/.claude/projects/-srv-ledger/memory/feedback_linter.md"].entries;
    expect([c.similar, d.similar]).toEqual([[d.id], [c.id]]);
    expect("similar" in f["~/.claude/rules/style.md"].entries[0]).toBe(false);
    expect(result.findings.some((x) => x.kind === "duplicate") && result.findings.some((x) => x.kind === "similar")).toBe(true);
  });

  test("one project by name, an unknown one, and a name that starts with a dash on the command line", () => {
    const one = collect({ cwd: `${SHOP}/src`, projects: ["-srv-ledger"] });
    const scope = one.scope as Record<string, unknown>;
    expect([scope.projects_read, one.other_projects]).toEqual([[encode(SHOP), "-srv-ledger"], []]);
    expect(collect({ cwd: `${SHOP}/src`, projects: ["-srv-nothing"] }).not_found).toEqual([`${CLAUDE}/projects/-srv-nothing/memory`]);
    for (const args of [["--project", "-srv-ledger"], ["--project=-srv-ledger"], ["--json", "--project", "-srv-ledger"]]) {
      const out = cli("inventory.ts", [...args, "--json"]);
      expect([out.code, JSON.parse(out.out).scope.projects_read]).toEqual([0, scope.projects_read]);
    }
    expect([cli("inventory.ts", ["--project"]).code, cli("inventory.ts", ["--project", "--json"]).code]).toEqual([2, 2]);
  });

  test("many copies of one line: each entry names 20 of the others and counts the rest", () => {
    const many = write(`${TMP}/many/notes.md`, "- Keep diffs small.\n".repeat(300));
    const data = collect({ files: [many], only: true });
    const { entries } = files(data)[0];
    expect([new Set(entries.map((e: any) => e.same.length)), new Set(entries.map((e: any) => e.same_more))]).toEqual([new Set([MAX_PEERS]), new Set([299 - MAX_PEERS])]);
    const dup = data.findings.find((x) => x.kind === "duplicate");
    expect([dup?.ids?.length, dup?.text.endsWith(`and ${300 - MAX_PEERS - 1} more`)]).toEqual([MAX_PEERS + 1, true]);
    expect(table(data, true)).toContain(`and ${299 - MAX_PEERS} more]`);
    for (let n = 0; n < 30; n++) write(`${TMP}/alike/${n}.md`, `- Before every commit run the linter script from the shop repository root, variant ${n}.\n`);
    const alike = collect({ files: [`${TMP}/alike`], only: true });
    expect(files(alike).every((f) => f.entries[0].similar.length >= 1 && f.entries[0].similar.length <= MAX_PEERS)).toBe(true);
  });

  test("--only reads the named paths and nothing of the home folder", () => {
    const outside = `${TMP}/outside`;
    write(`${outside}/mem/MEMORY.md`, "- [Port](port.md) - the local port\n");
    write(`${outside}/mem/port.md`, "The local port is 4010.\n");
    write(`${outside}/agent/rules.md`, "- Keep diffs small.\n");
    const { result, opened, listed } = watched({ cwd: outside, memories: [`${outside}/mem`], files: [`${outside}/agent/rules.md`, `${outside}/nope.md`], only: true });
    expect(files(result).map((f) => f.path)).toEqual([`${outside}/mem/MEMORY.md`, `${outside}/mem/port.md`, `${outside}/agent/rules.md`]);
    expect(result.not_found).toEqual([`${outside}/nope.md`]);
    expect([result.scope, result.every_session, result.other_projects]).toEqual([{ only: true, projects_read: [] }, null, []]);
    expect([...opened, ...listed].filter((p) => p === HOME || p.startsWith(`${HOME}/`))).toEqual([]);
    expect(JSON.stringify(result).includes(HOME)).toBe(false);
    expect([cli("inventory.ts", ["--only"]).code, cli("inventory.ts", ["--bogus"]).code]).toEqual([2, 2]);
    const folder = collect({ files: [`${CLAUDE}/rules`], only: true });
    expect(files(folder).map((f) => f.show)).toEqual(["~/.claude/rules/linked.md", "~/.claude/rules/outside.md", "~/.claude/rules/shared/shared.md", "~/.claude/rules/style.md", "~/.claude/rules/web/forms.md"]);
  });

  test("--file refuses a transcript, a settings file and a .env file, and does not open it", () => {
    for (const path of [`${PROJECT}/1111.jsonl`, `${CLAUDE}/settings.json`, `${TMP}/atlas.env`, `${CLAUDE}/rules/alias.md`, `${CLAUDE}/rules/prefs.md`]) {
      const { result, opened } = watched({ files: [path], only: true });
      expect([result.files, findings(result, "refused"), [...inTmp(opened)]]).toEqual([[], [[show(path), null]], []]);
    }
    for (const name of ["settings.local.json", ".claude.json", ".env", ".env.local", "shop.env", "Session.JSONL"]) {
      const { result, opened } = watched({ files: [write(`${TMP}/never/${name}`, CANARY)], only: true });
      expect([name, result.files, findings(result, "refused").length, [...inTmp(opened)]]).toEqual([name, [], 1, []]);
    }
    for (const name of ["settings.md", "environment.md", "AGENTS.md"]) {
      const result = collect({ files: [write(`${TMP}/never/${name}`, "- A rule.\n")], only: true });
      expect([name, result.files.length, findings(result, "refused")]).toEqual([name, 1, []]);
    }
  });

  test("a fixed path that is a link is followed to a .md file, never to a settings file", () => {
    const repo = `${HOME}/work/linked`;
    mkdirSync(repo, { recursive: true });
    symlinkSync(`${HOME}/rulesrc/outside.md`, `${repo}/CLAUDE.md`);
    symlinkSync(`${CLAUDE}/settings.json`, `${repo}/CLAUDE.local.md`);
    const { result, opened } = watched({ repos: [repo], only: true });
    for (const name of ["CLAUDE.md", "CLAUDE.local.md"]) unlinkSync(`${repo}/${name}`);
    const f = byShow(result);
    expect([f["~/work/linked/CLAUDE.md"].real, f["~/work/linked/CLAUDE.md"].also]).toEqual([`${HOME}/rulesrc/outside.md`, []]);
    expect(["~/work/linked/CLAUDE.local.md" in f, findings(result, "skipped-link")]).toEqual([false, [["~/work/linked/CLAUDE.local.md", null]]]);
    expect([...opened].filter((p) => NEVER.test(p))).toEqual([]);
  });

  test("an id changes when its entry changes, and only then", () => {
    write(`${MEMORY}/MEMORY.md`, INDEX.replace("the staging host is `stage-2`", "the staging host is `stage-3`"));
    const now = files(collect({ cwd: `${SHOP}/src` })).flatMap(idsOf);
    expect([firstIds.filter((i) => !now.includes(i)).length, now.filter((i) => !firstIds.includes(i)).length, now.length]).toEqual([1, 1, firstIds.length]);
    write(`${MEMORY}/MEMORY.md`, INDEX);
    expect(files(collect({ cwd: `${SHOP}/src` })).flatMap(idsOf)).toEqual(firstIds);

    // The file is part of the id: changing one copy leaves the other's id alone.
    const theirs = "~/.claude/projects/-srv-ledger/memory/project_staging.md";
    const before = byShow(collect({ cwd: `${SHOP}/src`, projects: ["all"] }))[theirs].entries[0].id;
    write(`${MEMORY}/project_staging.md`, "The staging host is `stage-9`.\n");
    expect(byShow(collect({ cwd: `${SHOP}/src`, projects: ["all"] }))[theirs].entries[0].id).toBe(before);
    write(`${MEMORY}/project_staging.md`, STAGING);
  });

  const one = (path: string, text: string) => {
    const record = files(collect({ files: [write(path, text)], only: true }))[0];
    return [record.entries, record.sha256] as [any[], string];
  };

  test("a quote is the entry's first line without its list marker; the same words whatever the marker or case", () => {
    const [entries] = one(`${TMP}/ids/steps.md`, "Release: 1. tag, 2. build.\n\n- Keep `vendor/` as it is.\n\n3) Keep `vendor/` AS IT IS\n");
    expect(entries.map((e) => e.quote)).toEqual(["Release: 1. tag, 2. build.", "Keep `vendor/` as it is.", "Keep `vendor/` AS IT IS"]);
    expect([entries[1].same, "same" in entries[0]]).toEqual([[entries[2].id], false]);
  });

  test("the same line under two headings: two ids, no number, still a duplicate", () => {
    const path = `${TMP}/ids/headings.md`;
    const [[commits, releases]] = one(path, "## Commits\n\n- Run the checks first.\n\n## Releases\n\n- Run the checks first.\n");
    expect([commits.id !== releases.id, commits.id.slice(2).includes("-") || releases.id.slice(2).includes("-"), commits.same]).toEqual([true, false, [releases.id]]);
    const [[left]] = one(path, "## Commits\n\n## Releases\n\n- Run the checks first.\n");
    expect([left.id, left.section]).toEqual([releases.id, "Releases"]); // the other keeps its own id
  });

  test("the same line twice under one heading: the second is numbered, and the hash tells a run from the next", () => {
    const path = `${TMP}/ids/notes.md`;
    const [entries, before] = one(path, "- Keep diffs small.\n- Another rule.\n- Keep diffs small.\n");
    expect([entries[2].id, entries[0].same, entries[2].same]).toEqual([`${entries[0].id}-2`, [entries[2].id], [entries[0].id]]);
    const [left, after] = one(path, "- Another rule.\n- Keep diffs small.\n");
    expect([left[1].id, left[1].quote, left[1].section]).toEqual([entries[0].id, entries[0].quote, entries[0].section]);
    expect(after).not.toBe(before); // only the file's sha256 shows the change
    const trio = `${TMP}/ids/trio.md`;
    const [three] = one(trio, `${"- Keep diffs small.\n".repeat(3)}- Another rule.\n`);
    const x = three[0].id;
    expect(three.map((e) => [e.id, e.repeats ?? null])).toEqual([[x, 3], [`${x}-2`, 3], [`${x}-3`, 3], [three[3].id, null]]);
    expect(table(collect({ files: [trio], only: true }), true).split("[one of 3 numbered copies]").length - 1).toBe(3);
  });

  test.each([
    ["cut by lines", Buffer.from("x\n".repeat(300)), { lines: 200, bytes: 400, of_lines: 300, of_bytes: 600, cut: "lines", edge: null }],
    ["a line that ends on the byte limit fits", Buffer.from(`${"y".repeat(999)}\n`.repeat(50)), { lines: 25, bytes: 25000, cut: "bytes", edge: null }],
    ["the limit counts bytes, not characters", Buffer.from(`${"é".repeat(500)}\n`.repeat(30)), { lines: 24, bytes: 24 * 1001, cut: "bytes", edge: 25 }],
    ["bytes first when lines are long", Buffer.from(`${"z".repeat(149)}\n`.repeat(250)), { lines: 166, bytes: 24900, cut: "bytes", edge: 167 }],
    ["lines first when lines are short", Buffer.from(`${"z".repeat(99)}\n`.repeat(300)), { lines: 200, bytes: 20000, cut: "lines", edge: null }],
    ["no newline at the end", Buffer.from("a\nb"), { lines: 2, bytes: 3, of_lines: 2, of_bytes: 3, cut: null, edge: null }],
    ["an empty file", Buffer.from(""), { lines: 0, bytes: 0, of_lines: 0, of_bytes: 0, cut: null, edge: null }],
    ["a carriage return ends a line", Buffer.from("a\rb\r\nc"), { lines: 3, bytes: 6, of_lines: 3, cut: null }],
  ])("MEMORY.md loads 200 lines or 25,000 bytes: %s", (_, data, expected) => {
    expect(loadedPart(data)).toMatchObject(expected);
  });

  test("an entry before the limit, one that crosses it, one past it, and files linked only from past it", () => {
    const long = `${TMP}/long/mem`;
    const lines = Array.from({ length: 198 }, (_, n) => `- Invented memory line ${n + 1}.\n`);
    lines.push("- [Early](early.md) - on line 199\n", "- [Crossing](crossing.md) - starts on line 200\n", "  and [goes on](tail.md) to line 201.\n", "- [Late](late.md) - on line 202\n");
    for (let n = 203; n <= 230; n++) lines.push(`- Invented memory line ${n}.\n`);
    write(`${long}/MEMORY.md`, lines.join(""));
    for (const name of ["early", "crossing", "tail", "late"]) write(`${long}/${name}.md`, `The memory called ${name}.\n`);
    const result = collect({ memories: [long], only: true });
    const record = files(result)[0];
    expect([record.loaded.lines, record.loaded.cut, record.loads]).toEqual([200, "lines", "the first 200 of 230 lines, every session in its project"]);
    expect(record.entries.slice(197, 201).map((e: any) => [e.line, e.loaded])).toEqual([[198, "yes"], [199, "yes"], [200, "partly"], [202, "no"]]);
    expect(findings(result, "past-load")).toEqual([[`${long}/MEMORY.md`, 201]]);
    expect(findings(result, "not-reachable")).toEqual([[`${long}/late.md`, null], [`${long}/tail.md`, null]]);
    expect(findings(result, "not-indexed")).toEqual([]);
    const text = table(result, true);
    expect([text.split("[partly loaded]").length - 1, text.split("[not loaded]").length - 1]).toEqual([1, 29]);

    const wide = `${TMP}/wide/mem`;
    write(`${wide}/MEMORY.md`, `- First line.\n- ${"w".repeat(24990)} crosses the byte limit\n- Third line.\n- Fourth line.\n`);
    const cut = collect({ memories: [wide], only: true });
    const index = files(cut)[0];
    expect(index.entries.map((e: any) => e.loaded)).toEqual(["yes", "partly", "no", "no"]);
    expect([cut.findings.filter((x) => x.kind === "past-load").map((x) => x.text), index.loads]).toEqual([
      ["line 2 crosses the 25KB limit (read as 25,000 bytes) and loads in part at most; lines 3 to 4 never load"],
      "the first 1 of 4 lines and part of line 2, every session in its project",
    ]);
  });

  test("an empty or missing home is an empty result", () => {
    const empty = `${TMP}/empty`;
    mkdirSync(empty, { recursive: true });
    for (const home of [empty, `${TMP}/no-such-home`]) {
      const out = cli("inventory.ts", ["--json"], { cwd: empty, env: { HOME: home } });
      const data = JSON.parse(out.out);
      expect([out.code, data.files, data.findings, data.scope.current_project]).toEqual([0, [], [], null]);
    }
    expect(cli("inventory.ts", [], { cwd: empty, env: { HOME: empty } }).out).toContain("No memory or instruction file found");
  });

  test("odd files: a folder, a dangling link, a file over 4 MiB, broken bytes, an unreadable file", () => {
    const odd = `${TMP}/odd`;
    const claude = `${odd}/.claude`;
    write(`${claude}/rules/ok.md`, "- A rule that can be read.\n");
    const locked = write(`${claude}/rules/locked.md`, "- A rule nobody can read.\n");
    write(`${claude}/rules/bytes.md`, Buffer.from([0xff, 0xfe, ...Buffer.from("- A rule in a broken encoding.\n- A second one.\n")]));
    truncateSync(write(`${claude}/rules/huge.md`, ""), SKIP_BYTES + 1);
    mkdirSync(`${odd}/.grok`);
    symlinkSync(`${odd}/nowhere.md`, `${odd}/.grok/AGENTS.md`);
    mkdirSync(`${odd}/repo/CLAUDE.md`, { recursive: true });
    chmodSync(locked, 0);
    process.env.HOME = odd;
    const code = cli("inventory.ts", ["--json"], { cwd: `${odd}/repo` }).code;
    const { result, opened } = watched({ cwd: `${odd}/repo` });
    process.env.HOME = HOME;
    chmodSync(locked, 0o600);
    const f = byShow(result);
    expect(code).toBe(0);
    expect(findings(result, "not-a-file")).toEqual([["~/repo/CLAUDE.md", null]]);
    expect(findings(result, "dangling-link")).toEqual([["~/.grok/AGENTS.md", null]]);
    expect([f["~/.claude/rules/huge.md"].error, opened.has(`${claude}/rules/huge.md`), f["~/.claude/rules/huge.md"].entries]).toEqual(["over 4 MiB: not read", false, []]);
    expect(findings(result, "too-large")).toEqual([["~/.claude/rules/huge.md", null]]);
    expect([f["~/.claude/rules/bytes.md"].entries.length, f["~/.claude/rules/ok.md"].entries.length]).toEqual([2, 1]);
    expect([f["~/.claude/rules/locked.md"].error, f["~/.claude/rules/locked.md"].entries]).toEqual(["not readable: Permission denied", []]);
    expect(findings(result, "unreadable")).toContainEqual(["~/.claude/rules/locked.md", null]);
    expect(findings(collect({ memories: [`${claude}/rules`], only: true }), "no-index")).toEqual([[`${claude}/rules`, null]]);
  });

  test("a line of a megabyte is read in time, its heading and its link found", () => {
    const big = `${TMP}/big/rules.md`;
    write(big, `# Big${" ".repeat(1_000_000)}x\n\n- see ${"word ".repeat(200_000)}[n](n.md)\n`);
    const started = performance.now();
    const [entry] = files(collect({ files: [big], only: true }))[0].entries;
    expect([entry.section.length, entry.refs, performance.now() - started < 20_000]).toEqual([1_000_004, [{ path: "n.md", exists: false }], true]);
  });

  test("Antigravity's global and workspace files and rules folders, top level only", () => {
    const home = `${TMP}/agy-home`;
    const gemini = `${home}/.gemini`;
    write(`${gemini}/GEMINI.md`, "- Reply in English.\n");
    write(`${gemini}/AGENTS.md`, "- Keep answers short.\n");
    write(`${gemini}/config/GEMINI.md`, "- Prefer the standard library.\n");
    symlinkSync("../AGENTS.md", `${gemini}/config/AGENTS.md`);
    write(`${gemini}/config/rules/tests.md`, "---\ntrigger: always_on\n---\n- Run the tests before a commit.\n");
    write(`${gemini}/config/rules/deep/nested.md`, `- ${CANARY}: a rule in a subfolder, which Antigravity does not read.\n`);
    const repo = `${home}/work/dock`;
    write(`${repo}/AGENTS.md`, "- Build with `make`.\n");
    write(`${repo}/GEMINI.md`, "- The dock service listens on port 4020.\n");
    write(`${repo}/.agents/AGENTS.md`, "- Name branches after the ticket.\n");
    write(`${repo}/.agents/GEMINI.md`, "- Log in JSON.\n");
    write(`${repo}/.agents/rules/style.md`, "---\ntrigger: glob\n---\n- Two-space indents in YAML.\n");
    write(`${repo}/.agents/rules/old/legacy.md`, `- ${CANARY}: nested again.\n`);
    write(`${repo}/.agent/rules/release.md`, "- Tag releases as vX.Y.Z.\n");
    git(repo, "init", "-q", "-b", "main");
    process.env.HOME = home;
    const { result, opened } = watched({ cwd: repo });
    process.env.HOME = HOME;
    const workspace = "every Antigravity session in this repository";
    expect(files(result).map((f) => [f.show, f.kind, f.loads])).toEqual([
      ["~/.gemini/GEMINI.md", "instructions", "the global instruction file of Gemini"],
      ["~/.gemini/AGENTS.md", "instructions", "every Antigravity session"],
      ["~/.gemini/config/GEMINI.md", "instructions", "every Antigravity session"],
      ["~/.gemini/config/rules/tests.md", "rules", ANTIGRAVITY_RULE],
      ["~/work/dock/AGENTS.md", "instructions", "other agents, and Claude Code because the repository has no CLAUDE.md"],
      ["~/work/dock/GEMINI.md", "instructions", workspace],
      ["~/work/dock/.agents/AGENTS.md", "instructions", workspace],
      ["~/work/dock/.agents/GEMINI.md", "instructions", workspace],
      ["~/work/dock/.agents/rules/style.md", "rules", ANTIGRAVITY_RULE],
      ["~/work/dock/.agent/rules/release.md", "rules", ANTIGRAVITY_RULE],
    ]);
    const f = byShow(result);
    expect(f["~/.gemini/AGENTS.md"].also.map((a: any) => a.show)).toEqual(["~/.gemini/config/AGENTS.md"]);
    expect([f["~/.gemini/config/rules/tests.md"].frontmatter, f["~/work/dock/.agents/rules/style.md"].frontmatter]).toEqual([{ trigger: "always_on" }, { trigger: "glob" }]);
    expect([...opened].filter((p) => p.endsWith("nested.md") || p.endsWith("legacy.md"))).toEqual([]);
  });

  test("CLAUDE_CONFIG_DIR moves ~/.claude, and names the project folder only with it", () => {
    const alt = `${TMP}/alt-config`;
    write(`${alt}/CLAUDE.md`, "- A rule in a moved config folder.\n");
    write(`${alt}/projects/work/memory/MEMORY.md`, "- [Port](port.md) - the local port\n");
    const cwd = `${TMP}/empty`;
    process.env.CLAUDE_CONFIG_DIR = alt;
    const moved = collect({ cwd });
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = "work";
    const named = collect({ cwd });
    delete process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = "-srv-ledger";
    const ignored = collect({ cwd });
    delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    const scope = (r: Result) => r.scope as Record<string, unknown>;
    expect([files(moved)[0].path, scope(moved).current_project, moved.other_projects]).toEqual([`${alt}/CLAUDE.md`, null, ["work"]]);
    expect([scope(named).current_project, scope(ignored).current_project]).toEqual(["work", null]);
  });

  test("a linked worktree reads its own instruction files and its repository's memory", () => {
    const tree = `${HOME}/work/shop-side`;
    git(SHOP, "worktree", "add", "-q", "-b", "side", tree);
    const result = collect({ cwd: tree });
    const scope = result.scope as Record<string, unknown>;
    expect([scope.repository, scope.current_project]).toEqual([tree, encode(SHOP)]);
    const nowhere = collect({ cwd: HOME });
    expect([(nowhere.scope as Record<string, unknown>).current_project, (nowhere.scope as Record<string, unknown>).current_project_tried]).toEqual([null, [encode(HOME)]]);
    expect(table(nowhere)).toContain("none found (tried");
  });

  test("the output is UTF-8 in a locale that is not", () => {
    const accent = write(`${HOME}/accent/rules.md`, "- Répondre en une phrase → pas plus.\n");
    const out = cli("inventory.ts", ["--only", "--file", accent, "--entries"], { env: { LC_ALL: "en_US.ISO8859-1", LANG: "en_US.ISO8859-1" } });
    expect([out.code, out.out.includes("Répondre en une phrase → pas plus.")]).toEqual([0, true]);
  });
});

// --- the backup ----------------------------------------------------------------------------------

const manifest = (run: string, all = false) => bk.records(run).filter((r) => all || r.status !== "seen");
const copyOf = (run: string, path: string) => `${run}/files${path}`;

describe("backup", () => {
  let run: string;
  const base = () => `${TMP}/state/atlas/compound/memory-review/box-a`;

  test("a run folder per run, machine and UTC time in the path, private", () => {
    const at = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
    run = bk.start(at);
    const second = bk.start(at);
    expect([run, second]).toEqual([`${base()}/20260102T030405Z`, `${base()}/20260102T030405Z-2`]);
    expect([base(), run, `${run}/files`, `${run}/last`].map((p) => statSync(p).mode & 0o777)).toEqual([0o700, 0o700, 0o700, 0o700]);
  });

  test("save copies the real file: same bytes and time to the microsecond, private, the source untouched, one manifest line", () => {
    const source = `${CLAUDE}/CLAUDE.md`;
    chmodSync(source, 0o640);
    fs.utimesSync(source, 1_700_000_000.123456, 1_700_000_000.123456);
    const bytes = readFileSync(source);
    const time = statSync(source, { bigint: true }).mtimeNs;
    expect(bk.save(run, source)).toBe(`saved: ${source} → ${copyOf(run, source)}`);
    const copy = statSync(copyOf(run, source), { bigint: true });
    const off = time - copy.mtimeNs;
    expect([readFileSync(copyOf(run, source)).equals(bytes), Number(copy.mode & 0o777n), (off < 0n ? -off : off) < 1_000n]).toEqual([true, 0o600, true]);
    expect([readFileSync(source).equals(bytes), statSync(source, { bigint: true }).mtimeNs, statSync(source).mode & 0o777]).toEqual([true, time, 0o640]);
    const [record] = manifest(run);
    expect([record.machine, record.status, record.real, record.backup, record.sha256, record.mode, record.at.at(-1)]).toEqual(["box-a", "saved", source, copyOf(run, source), hex("sha256", bytes as unknown as string), "0640", "Z"]);
    expect(statSync(`${run}/manifest.jsonl`).mode & 0o777).toBe(0o600);
  });

  test("a transcript, a settings file or a .env file is never copied or compared, by name or through a link", () => {
    const canary = `envPw${"Canary11"}`;
    const env = write(`${HOME}/shop-secrets/.env`, `DB_PASSWORD=${canary}\n`);
    const linked = `${CLAUDE}/rules/linked-env.md`;
    symlinkSync(env, linked);
    for (const target of [env, linked, write(`${CLAUDE}/settings.json`, "{}\n"), write(`${HOME}/shop-secrets/a.jsonl`, "{}\n")]) {
      for (const command of ["save", "diff"]) {
        const out = cli("backup.ts", [command, run, target]);
        expect([command, target, out.code, out.err.includes("never copied or compared"), (out.out + out.err).includes(canary)]).toEqual([command, target, 1, true, false]);
      }
    }
    expect(readdirSync(`${run}/files`, { recursive: true }).filter((p) => statSync(`${run}/files/${p}`).isFile()).map((p) => String(p).split("/").at(-1))).toEqual(["CLAUDE.md"]);
    unlinkSync(linked);
  });

  test("the first copy is the state before the run: a second save never replaces it", () => {
    const source = `${CLAUDE}/CLAUDE.md`;
    const bytes = readFileSync(copyOf(run, source));
    write(source, "- Changed during the run.\n");
    expect(bk.save(run, source)).toStartWith("kept: ");
    expect([readFileSync(copyOf(run, source)).equals(bytes), manifest(run).length]).toEqual([true, 1]);
    unlinkSync(source);
    expect(bk.save(run, source)).toStartWith("kept: "); // also when the run has removed the file since
    expect(manifest(run).map((r) => r.status)).toEqual(["saved"]);
    write(source, bytes, 0o644);
  });

  test("a link is followed, and two files with one name do not collide", () => {
    expect(bk.save(run, `${SHOP}/AGENTS.md`)).toBe(`saved: ${SHOP}/CLAUDE.md (reached through ${SHOP}/AGENTS.md) → ${copyOf(run, `${SHOP}/CLAUDE.md`)}`);
    expect(bk.save(run, `${SHOP}/CLAUDE.md`)).toStartWith("kept: ");
    bk.save(run, `${MEMORY}/MEMORY.md`);
    bk.save(run, `${LEDGER}/memory/MEMORY.md`);
    expect(readdirSync(`${run}/files`, { recursive: true }).filter((p) => String(p).endsWith("MEMORY.md")).length).toBe(2);
  });

  test("a path with no file is recorded as new, once; a folder is not saved", () => {
    const fresh = `${HOME}/new-rule.md`;
    expect(bk.save(run, fresh)).toStartWith("new: ");
    expect(manifest(run).at(-1)?.status).toBe("new");
    write(fresh, "- Written by the run.\n");
    expect([bk.save(run, fresh).startsWith("new: "), manifest(run).filter((r) => r.real === fresh).map((r) => r.status), fs.existsSync(copyOf(run, fresh))]).toEqual([true, ["new"], false]);
    const out = cli("backup.ts", ["save", run, `${HOME}/notes`, `${HOME}/notes/deploy.md`]);
    expect([out.code, out.err.includes("NOT SAVED: "), out.out.startsWith("saved: ")]).toEqual([1, true, true]);
  });

  test("--expect copies only the file the user approved", () => {
    const approved = write(`${HOME}/expect/rule.md`, "- As the user saw it.\n");
    const seenSha = sha(approved);
    write(approved, "- Edited after the OK, with a line above.\n- As the user saw it.\n");
    let out = cli("backup.ts", ["save", run, "--expect", seenSha, approved]);
    expect([out.code, out.out, out.err.includes("NOT SAVED: ") && out.err.includes("is not the file that was approved"), fs.existsSync(copyOf(run, approved)), manifest(run, true).filter((r) => r.real === approved)]).toEqual([1, "", true, false, []]);
    out = cli("backup.ts", ["save", run, "--expect", sha(approved), approved]);
    expect([out.code, out.out.startsWith("saved: ")]).toEqual([0, true]);
    write(approved, "- Edited again.\n");
    out = cli("backup.ts", ["save", run, "--expect", seenSha, approved]);
    expect([out.code, out.err.includes("is not the file that was approved")]).toEqual([1, true]); // a file saved earlier is checked too
    const dest = `${HOME}/expect/promoted.md`;
    out = cli("backup.ts", ["save", run, "--expect", "absent", dest]);
    expect([out.code, out.out.startsWith(`new: ${dest} was created empty`), readFileSync(dest, "utf8"), statSync(dest).mode & 0o777, manifest(run).at(-1)?.status]).toEqual([0, true, "", 0o600, "new"]);
    out = cli("backup.ts", ["save", run, "--expect", "absent", dest]);
    expect([out.code, out.err.includes("it exists now")]).toEqual([1, true]);
    for (const args of [["--expect", "absent"], ["--expect", "12ab", dest], ["--expect", seenSha, dest, approved]]) {
      expect([args.slice(0, 2), cli("backup.ts", ["save", run, ...args]).code]).toEqual([args.slice(0, 2), 2]);
    }
  });

  test("a refused save leaves the last copy, so the next diff shows the change since the last save", () => {
    const file = write(`${HOME}/expect/kept-last.md`, "- One.\n");
    bk.save(run, file);
    write(file, "- One.\n- Two.\n");
    expect(() => bk.save(run, file, "0".repeat(64))).toThrow(bk.BackupError);
    expect(bk.diff(run, file).split("\n").slice(0, 3)).toEqual([`changed: ${file}`, "@@ -1,0 +2 @@", "+- Two."]);
  });

  test("the backup prints UTF-8 in a latin-1 locale", () => {
    const accent = write(`${HOME}/accent/rules.md`, "- Répondre en une phrase → pas plus.\n");
    const out = cli("backup.ts", ["save", run, accent], { env: { LC_ALL: "en_US.ISO8859-1", LANG: "en_US.ISO8859-1" } });
    expect([out.code, out.out.startsWith(`saved: ${accent} → `)]).toEqual([0, true]);
  });

  test("what counts as a run folder", () => {
    const source = `${HOME}/notes/deploy.md`;
    const out = cli("backup.ts", ["start"]);
    const made = out.out.trim();
    expect([out.code, dirname(made), readdirSync(made).sort()]).toEqual([0, base(), ["files", "last"]]);
    expect([cli("backup.ts", []).code, cli("backup.ts", ["save", run]).code, cli("backup.ts", ["diff", run]).code]).toEqual([2, 2, 2]);
    for (const [folder, env, label] of [[`${HOME}/notes`, {}, "a folder start did not make"], [base(), {}, "the machine's folder"], [made, { ATLAS_MACHINE: "box-b" }, "another machine's run"]] as const) {
      const refused = cli("backup.ts", ["save", folder, source], { env });
      expect([label, refused.code, refused.out, refused.err.includes("not a run folder of this machine")]).toEqual([label, 1, "", true]);
    }
    symlinkSync(made, `${TMP}/run-alias`);
    const alias = cli("backup.ts", ["save", `${TMP}/run-alias`, source]);
    expect([alias.code, alias.out.startsWith(`saved: ${source} → ${made}/files/`)]).toEqual([0, true]);
    process.env.ATLAS_MACHINE = "box-b"; // a record carries its run folder's tag, whatever the config says by then
    bk.save(made, `${HOME}/accent/rules.md`);
    delete process.env.ATLAS_MACHINE;
    expect(manifest(made).at(-1)?.machine).toBe("box-a");
    mkdirSync(`${TMP}/blocked.env`);
    const blocked = cli("backup.ts", ["start"], { env: { ATLAS_CONFIG: `${TMP}/blocked.env` } });
    expect([blocked.code, blocked.err.includes("CONFIG NOT READABLE")]).toEqual([1, true]);
  });
});

describe("diff", () => {
  const run = () => bk.start();
  let current: string;
  const shown = (path: string, edit: () => void) => {
    expect(["saved", "kept:", "new: "]).toContain(bk.save(current, path).slice(0, 5));
    edit();
    return bk.diff(current, path);
  };

  test("the changed lines, no line around them, and the file's new hash; the next diff shows the next change only", () => {
    current = run();
    const plain = write(`${HOME}/diff/plain.md`, "- Deploy on Tuesdys.\n- Keep diffs small.\n- Ask before a force push.\n");
    const edit = (from: string, to: string) => () => write(plain, readFileSync(plain, "utf8").replace(from, to));
    expect(shown(plain, edit("Tuesdys", "Tuesdays")).split("\n")).toEqual([`changed: ${plain}`, "@@ -1 +1 @@", "-- Deploy on Tuesdys.", "+- Deploy on Tuesdays.", `sha256 now: ${sha(plain)}`]);
    expect(shown(plain, edit("small", "short")).split("\n").slice(1, 4)).toEqual(["@@ -2 +2 @@", "-- Keep diffs small.", "+- Keep diffs short."]);
    expect(shown(plain, () => {}).split("\n")).toEqual([`no change: ${plain}`, `sha256 now: ${sha(plain)}`]);
  });

  test("a file with a secret: line numbers only, whatever line the change is on", () => {
    const risky = write(`${HOME}/diff/risky.md`, `- Deploy on Tuesdys.\n- The staging password is password=${PASSWORD}\n- Keep diffs small.\n- The old key is ${TOKEN} for now.\n`);
    let out = shown(risky, () => write(risky, readFileSync(risky, "utf8").replace("Tuesdys", "Tuesdays")));
    expect(out.split("\n")).toEqual([`changed: ${risky} (content not shown: the file holds, or held before this change, what looks like a secret)`, "@@ -1 +1 @@", `sha256 now: ${sha(risky)}`]);
    const kept = readFileSync(risky, "utf8").split("\n").filter((l) => !l.includes("password=") && !l.includes(TOKEN));
    out = shown(risky, () => write(risky, kept.join("\n")));
    expect([out.split("\n").slice(1, 3), out.includes(PASSWORD), out.includes(TOKEN)]).toEqual([["@@ -2 +1,0 @@", "@@ -4 +2,0 @@"], false, false]);
    const block = write(`${HOME}/diff/key.md`, `- Deploy key below.\n\n${KEY_LINE}\n${KEY_BODY[0]}\n${KEY_END}\n`);
    out = shown(block, () => write(block, "- Deploy key below.\n"));
    expect([out.split("\n").length - 1, out.includes(KEY_BODY[0]), out.includes("content not shown")]).toEqual([2, false, true]);
  });

  test("a path that looks like a secret is masked in what the tool prints", () => {
    const odd = write(`${HOME}/diff/${TOKEN.replaceAll("a1B2", "i9J0")}.md`, "- One.\n");
    const saved = cli("backup.ts", ["save", current, odd]);
    write(odd, "- One.\n- Two.\n");
    for (const out of [saved, cli("backup.ts", ["diff", current, odd])]) expect([out.code, (out.out + out.err).includes(odd), out.out.includes(MASK)]).toEqual([0, false, true]);
  });

  test("a new file, a removed file, and a file never saved", () => {
    const made = `${HOME}/diff/made.md`;
    expect(shown(made, () => write(made, "- First.\n- Second.\n")).split("\n")).toEqual([`created: ${made}`, "@@ -0,0 +1,2 @@", "+- First.", "+- Second.", `sha256 now: ${sha(made)}`]);
    const gone = write(`${HOME}/diff/gone.md`, "- A memory to delete.\n- Its second line.\n");
    expect(shown(gone, () => unlinkSync(gone))).toBe(`removed: ${gone} (2 lines); its copy from before this run: ${copyOf(current, gone)}`);
    const plain = `${HOME}/diff/plain.md`;
    const out = cli("backup.ts", ["diff", current, `${HOME}/notes/deploy.md`, plain]);
    expect([out.code, out.err.includes("NOT COMPARED: "), out.out.startsWith(`no change: ${plain}`)]).toEqual([1, true, true]);
  });

  test("a file that is not UTF-8 text: line numbers only, whatever it holds", () => {
    const wide = write(`${HOME}/diff/wide.md`, Buffer.from("- Deploy on Tuesdays.\n", "utf16le"));
    const out = shown(wide, () => write(wide, Buffer.from(`- Deploy on Tuesdays.\npassword=${"wideValue"}Seven7\n`, "utf16le")));
    expect([out.includes("content not shown: the file is not UTF-8 text"), out.replaceAll("\0", "").includes("wideValue"), out.includes("@@")]).toEqual([true, false, true]);
  });

  test.each([
    ["changes at both ends of 200 repeated lines", `- First.\n${"- Same.\n".repeat(200)}`, `- Changed.\n${"- Same.\n".repeat(200)}- Last.\n`, ["@@ -1 +1 @@", "-- First.", "+- Changed.", "@@ -201,0 +202 @@", "+- Last."]],
    ["a line moved past repeated ones", "a\nb\nb\nc\n", "b\nb\na\nc\n", ["@@ -1 +0,0 @@", "-a", "@@ -3,0 +3 @@", "+a"]],
    ["only the line endings", "a\r\nb\r\n", "a\nb\n", []],
  ])("diff hunks as Python's difflib makes them: %s", (label, before, after, expected) => {
    const path = write(`${HOME}/diff/hunks-${encode(label)}.md`, before);
    const out = shown(path, () => write(path, after)).split("\n").slice(1, -1);
    expect(out).toEqual(expected);
  });

  test("a name and its value on two lines are flagged together, and a change to the value is not shown", () => {
    const [value, next] = [`Kq9${"zLmW4rT"}x1`, `Kq9${"zLmW4rT"}x2`];
    expect([...secretLines(["- name: LOG_LEVEL", "  value: debug"])[0]]).toEqual([]);
    const path = write(`${HOME}/diff/pair.md`, `- Keep answers short.\n- name: DB_PASSWORD\n  value: ${value}\n`);
    expect([...secretLines(readFileSync(path, "utf8").split("\n"))[0]]).toEqual([2, 3]);
    const out = shown(path, () => write(path, readFileSync(path, "utf8").replace(value, next)));
    expect([out.includes("content not shown"), out.includes(value), out.includes(next)]).toEqual([true, false, false]);
  });

  test("fuzzed credentials in the common forms: no output of the inventory or of diff carries one", () => {
    let seed = 20261205;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const word = (n: number) => Array.from({ length: n }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
    const secrets: string[] = [];
    const lines: string[] = [];
    for (let n = 0; n < 40; n++) {
      const [a, b] = [word(8), word(9)];
      const forms = [`"password": "${a} ${b}"`, `api_key = '${a} ${b}'`, `DB_PASSWORD=${a}${b}`, `Authorization: Bearer ${a}${b}`, `https://deploy:${a}${b}@example.invalid/x`,
        `gh${"p_"}${a}${b}${word(19)}`, `PGPASSWORD='${a} ${b}'`, `mysql -u shop -p${a}${b} shopdb`, `sshpass -p ${a}${b} ssh box`];
      secrets.push(a, b);
      lines.push(`- Note ${n}: ${forms[n % 9]} for the staging box.`);
    }
    const noted = write(`${CLAUDE}/rules/noted.md`, `# Noted\n\n${lines.join("\n")}\n`);
    for (const args of [["--json"], [], ["--entries"]]) {
      const out = cli("inventory.ts", ["--only", "--file", noted, ...args]);
      expect([args, out.out.length > 200, secrets.filter((s) => (out.out + out.err).includes(s))]).toEqual([args, true, []]);
    }
    const target = write(`${HOME}/noted-diff/memory.md`, "- Keep answers short.\n");
    bk.save(current, target);
    write(target, `- Keep answers short.\n${lines.slice(0, 10).join("\n")}\n`);
    const out = cli("backup.ts", ["diff", current, target]);
    expect([out.code, secrets.slice(0, 20).filter((s) => (out.out + out.err).includes(s)), out.out.includes("content not shown")]).toEqual([0, [], true]);
  });
});

describe("undo", () => {
  test("the restore commands: every path quoted, chmod after the copy, and the shell puts the files back", () => {
    const run = bk.start();
    const folder = `${HOME}/undo`;
    const odd = write(`${folder}/it's a "rule" $rate.md`, Buffer.from([0x2d, 0x20, 0xff, 0xfe, 0x00, 0xe9, 0x0d, 0x0a, 0x0d]), 0o640); // not UTF-8: the restore is byte for byte
    const sibling = write(`${folder}/it's a "rule" .md`, "- A sibling that the shell would reach without quotes.\n", 0o644);
    const made = `${folder}/made by the run $x.md`;
    const named = write(`${folder}/where the password is stored.md`, "- Kept.\n", 0o644);
    bk.save(run, named);
    const before = [readFileSync(odd), readFileSync(sibling)];
    bk.save(run, odd);
    bk.save(run, made, "absent");
    write(odd, "- Changed by the run.\n", 0o600);
    write(made, "- Written by the run.\n");
    const out = cli("backup.ts", ["undo", run]);
    const lines = out.out.trim().split("\n");
    expect([lines.filter((l) => l.startsWith("# NO COMMAND: ")).length, out.out.includes(MASK)]).toEqual([1, false]);
    const commands = lines.filter((l) => !l.startsWith("#"));
    expect([out.code, commands.length, commands.filter((l) => l.startsWith("cp ")).every((l) => l.includes(" && chmod 0640 "))]).toEqual([0, 2, true]);
    const done = Bun.spawnSync(["sh", "-c", out.out], { env: { PATH: process.env.PATH ?? "" } });
    expect([done.exitCode, readFileSync(odd).equals(before[0]), statSync(odd).mode & 0o777, fs.existsSync(made), readFileSync(sibling).equals(before[1]), readdirSync(folder).sort()]).toEqual([
      0, true, 0o640, false, true, ["it's a \"rule\" $rate.md", "it's a \"rule\" .md", "where the password is stored.md"].sort(),
    ]);
  });

  test("a manifest whose lines end in \\r\\n or \\r reads as one whose lines end in \\n", () => {
    const run = bk.start();
    const file = write(`${HOME}/line-ends/rule.md`, "- Before the run.\n", 0o644);
    bk.save(run, file);
    write(file, "- Changed by the run.\n");
    const lines = readFileSync(`${run}/manifest.jsonl`, "utf8");
    const last = readFileSync(`${run}/last${file}`);
    const read = (end: string) => {
      writeFileSync(`${run}/manifest.jsonl`, lines.replaceAll("\n", end));
      writeFileSync(`${run}/last${file}`, last);
      return [bk.records(run), cli("backup.ts", ["undo", run]).out, bk.diff(run, file)];
    };
    const want = read("\n");
    expect(want[2]).toContain("+- Changed by the run.");
    for (const end of ["\r\n", "\r"]) expect(read(end)).toEqual(want);
  });

  test("a run written by the earlier Python tool still diffs and undoes", () => {
    // The manifest as backup.py wrote it: json.dumps spacing, first states, `seen` lines.
    const run = bk.start();
    const file = write(`${HOME}/old-run/rule.md`, "- Changed by the run.\n", 0o600);
    const original = "- Before the run.\n";
    write(copyOf(run, file), original, 0o600);
    write(`${run}/last${file}`, original, 0o600);
    const made = `${HOME}/old-run/made.md`;
    write(made, "- Written by the run.\n");
    const at = "2026-11-30T10:00:00Z";
    const line = (record: Record<string, unknown>) => `{${Object.entries(record).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")}}`;
    writeFileSync(`${run}/manifest.jsonl`, [
      line({ v: 1, at, machine: "box-a", path: file, real: file, status: "saved", sha256: hex("sha256", original), mode: "0644", backup: copyOf(run, file), bytes: original.length }),
      line({ v: 1, at, machine: "box-a", status: "seen", real: file, sha256: hex("sha256", original) }),
      line({ status: "new", v: 1, at, machine: "box-a", path: made, real: made }),
      line({ v: 1, at, machine: "box-a", status: "seen", real: made, sha256: hex("sha256", "") }),
    ].map((l) => `${l}\n`).join(""));
    expect(bk.diff(run, file).split("\n").slice(0, 4)).toEqual([`changed: ${file}`, "@@ -1 +1 @@", "-- Before the run.", "+- Changed by the run."]);
    const out = cli("backup.ts", ["undo", run]);
    expect(out.out.trim().split("\n")).toEqual([`cp ${copyOf(run, file)} ${file} && chmod 0644 ${file}`, `rm -f ${made}`]);
    expect(Bun.spawnSync(["sh", "-c", out.out], { env: { PATH: process.env.PATH ?? "" } }).exitCode).toBe(0);
    expect([readFileSync(file, "utf8"), statSync(file).mode & 0o777, fs.existsSync(made)]).toEqual([original, 0o644, false]);
  });
});

test("no git call reached the repository, index or work tree that the environment names", () => {
  expect(readdirSync(DECOY)).toEqual([]);
});
