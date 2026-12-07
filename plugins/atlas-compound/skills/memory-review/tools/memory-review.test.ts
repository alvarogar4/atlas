// Checks for inventory.ts and backup.ts: `bun test skills/memory-review` from the plugin's folder. All
// runs in a throwaway home of invented files. A spy on node:fs records what the inventory reads and
// lists. GIT_DIR, GIT_INDEX_FILE and GIT_WORK_TREE point at a decoy: no git call may reach it.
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
const KEY_BODY = `MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${"BKcwggSjAgEAAoIBAQC7"}`;
const CANARY = `canary-${"7f3a91"}-outside-the-scope`;
const PAIR = `Kq9${"zLmW4rT"}x1`;
const hex = (algo: string, text: string) => createHash(algo).update(text).digest("hex");
// Every form of credential: [the lines, the value that must never be printed].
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
  [`{"name": "DB_PASSWORD", "value": "${PAIR}"}`, PAIR],
  [`{"name": "Authorization", "value": "Basic ${btoa(`deploy:${PAIR}`)}"}`, btoa(`deploy:${PAIR}`)],
  [`name: DB_PASSWORD\n  value: ${PAIR}`, PAIR],
  [`${KEY_LINE}\n${KEY_BODY}\n${KEY_END}`, KEY_BODY],
];
// Lines that hold no secret, a commit hash and a checksum among them: printed as they are, not flagged.
const PLAIN = ["the token is read from ATLAS_SHOP_TOKEN", "Token usage: keep it low", "mysql -h db -P3306 shopdb", `Fixed in commit ${hex("sha1", "fixture")}.`, `The archive's sha256 is ${hex("sha256", "fixture")}`];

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

const TMP = realpath(mkdtempSync(join(tmpdir(), "memory-review-")));
const HOME = `${TMP}/home`;
const CLAUDE = `${HOME}/.claude`;
const SHOP = `${HOME}/work/shop`;
const PROJECT = `${CLAUDE}/projects/${encode(SHOP)}`;
const MEMORY = `${PROJECT}/memory`;
const LEDGER = `${CLAUDE}/projects/-srv-ledger`;
const DECOY = `${TMP}/decoy`;
const SCRATCH_ENV: Record<string, string> = { HOME, XDG_STATE_HOME: `${TMP}/state`, XDG_CACHE_HOME: `${TMP}/cache`, XDG_CONFIG_HOME: `${TMP}/config` };
Object.assign(SCRATCH_ENV, { ATLAS_CONFIG: `${TMP}/atlas.env`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: TMP });
Object.assign(SCRATCH_ENV, { GIT_DIR: `${DECOY}/repo.git`, GIT_INDEX_FILE: `${DECOY}/index`, GIT_WORK_TREE: `${DECOY}/tree` });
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
  write(`${HOME}/rulesrc/outside.md`, "- A rule kept in a dotfiles folder.\n");
  symlinkSync(`${HOME}/rulesrc/outside.md`, `${CLAUDE}/rules/outside.md`);
  write(`${CLAUDE}/rules/notes.txt`, CANARY);
  write(`${CLAUDE}/rules/.hidden.md`, CANARY);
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
    `---\nname: Run the checks\ndescription: Run the checks first (the old password was password=${PASSWORD})\ntype: feedback\n---\nRun \`make check\` before calling a change done.\n`,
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

// Every path under a folder with its mode, change time, link target or content hash.
const snapshot = (root: string) => readdirSync(root, { recursive: true }).map((p) => {
  const [path, info] = [`${root}/${p}`, lstatSync(`${root}/${p}`, { bigint: true })];
  return [path, info.mode, info.mtimeNs, info.isSymbolicLink() ? readlinkSync(path) : info.isFile() && info.mode & 0o400n ? sha(path) : null];
});

describe("inventory", () => {
  let first: Seen;
  let firstIds: string[];

  test("the default scope: every file once, in order, by kind", () => {
    first = watched({ cwd: `${SHOP}/src` });
    const { result } = first;
    expect(Object.keys(byShow(result))).toEqual([
      "~/.claude/CLAUDE.md", "~/.claude/rules/outside.md", "~/.claude/rules/shared/shared.md", "~/.claude/rules/style.md",
      "~/.claude/rules/web/forms.md", "~/.grok/AGENTS.md", "~/work/shop/CLAUDE.md", "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md",
      `${MEM}/MEMORY.md`, `${MEM}/feedback_checks.md`, `${MEM}/feedback_linter.md`, `${MEM}/orphan.md`, `${MEM}/project_staging.md`,
    ]);
    expect(files(result).map((f) => f.kind)).toEqual(["instructions", "rules", "rules", "rules", "rules", "instructions", "instructions",
      "instructions", "rules", "memory-index", "memory", "memory", "memory", "memory"]);
    const scope = result.scope as Record<string, unknown>;
    expect([scope.repository, scope.current_project, result.other_projects, result.not_found]).toEqual([SHOP, encode(SHOP), ["-srv-ledger"], []]);
  });

  test("a file reached by links is listed once, under the first path, with its real file", () => {
    const f = byShow(first.result);
    expect(f["~/.claude/CLAUDE.md"].also.map((a: any) => a.show)).toEqual(["~/.codex/AGENTS.md"]);
    expect(f["~/.grok/AGENTS.md"].also.map((a: any) => a.show)).toEqual(["~/.gemini/GEMINI.md"]); // a hard link
    expect(f["~/work/shop/CLAUDE.md"].also.map((a: any) => a.show)).toEqual(["~/work/shop/AGENTS.md"]);
    expect(f["~/.claude/rules/outside.md"].real).toBe(`${HOME}/rulesrc/outside.md`);
    expect("real" in f["~/.claude/CLAUDE.md"]).toBe(false);
    // A link to a file that is not .md is reported and not followed.
    expect(findings(first.result, "skipped-link").map(([p]) => p).sort()).toEqual(["~/.claude/rules/alias.md", "~/.claude/rules/config.md", "~/.claude/rules/prefs.md"]);
  });

  test("what loads, and when", () => {
    const f = byShow(first.result);
    expect(f["~/.claude/rules/web/forms.md"].loads).toBe("when a file that matches its `paths` is read");
    expect(f["~/.claude/rules/web/forms.md"].frontmatter).toEqual({ paths: "" });
    const size = Buffer.byteLength(INDEX);
    expect(f[`${MEM}/MEMORY.md`].loaded).toEqual({ lines: 6, bytes: size, of_lines: 6, of_bytes: size, cut: null, edge: null });
    const every = ["~/.claude/CLAUDE.md", "~/.claude/rules/outside.md", "~/.claude/rules/shared/shared.md",
      "~/.claude/rules/style.md", "~/work/shop/CLAUDE.md", "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md", `${MEM}/MEMORY.md`];
    expect(first.result.every_session).toEqual({ files: every.length, lines: every.reduce((n, p) => n + f[p].lines, 0), bytes: every.reduce((n, p) => n + f[p].bytes, 0) });
    const own = f["~/.claude/CLAUDE.md"];
    expect([own.lines, own.sha256, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(own.modified)]).toEqual([GLOBAL.split("\n").length - 1, hex("sha256", GLOBAL), true]);
  });

  test("only the scope is read and listed: no transcript, settings file or config, no dot folder", () => {
    const { result, opened, listed } = first;
    expect(inTmp(opened)).toEqual(new Set(files(result).map((f) => realpath(f.path))));
    expect([...opened].filter((p) => NEVER.test(p))).toEqual([]);
    expect(inTmp(listed)).toEqual(new Set([`${CLAUDE}/projects`, `${CLAUDE}/rules`, `${CLAUDE}/rules/web`, `${CLAUDE}/rules/shared`, `${SHOP}/.claude/rules`,
      MEMORY, `${HOME}/.gemini/config/rules`, `${SHOP}/.agents/rules`, `${SHOP}/.agent/rules`].map(realpath)));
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
    // Ids: a letter for the kind and six hex digits, unique.
    firstIds = files(first.result).flatMap(idsOf);
    expect([firstIds.every((i) => /^[mir]-[0-9a-f]{6}(-\d+)?$/.test(i)), new Set(firstIds).size, idsOf(record)[0][0]]).toEqual([true, firstIds.length, "i"]);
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
    expect([f["~/.claude/CLAUDE.md"].entries.filter((e: any) => e.secret).length, f[`${MEM}/feedback_checks.md`].frontmatter.description.includes(MASK)]).toEqual([1, true]);
  });

  test.each(SHAPES)("a credential is flagged and never printed by the inventory or diff: %s", (lines, value) => {
    const name = hex("sha1", lines).slice(0, 8);
    const path = write(`${TMP}/shapes/${name}.md`, `- Keep answers short.\n- ${lines}\n`);
    const n = lines.split("\n").length;
    const data = collect({ files: [path], only: true });
    const out = ["--json", "--entries"].map((flag) => cli("inventory.ts", ["--only", "--file", path, flag]).out).join("");
    expect([findings(data, "secret").map(([, line]) => line), (JSON.stringify(data) + table(data, true) + out).includes(value)]).toEqual([
      Array.from({ length: n }, (_, i) => i + 2), false]);
    const run = bk.start();
    bk.save(run, path);
    write(path, `- Keep answers brief.\n- ${lines}\n- One more rule.\n`);
    const shown = cli("backup.ts", ["diff", run, path]);
    expect([shown.code, shown.out.includes(value), shown.out.includes("content not shown")]).toEqual([0, false, true]);
  });

  test("plain lines, a commit hash and a checksum are printed as they are and not flagged", () => {
    for (const line of PLAIN) expect([mask(line), [...secretLines([line])]]).toEqual([line, []]);
    const data = collect({ files: [write(`${TMP}/plain/rules.md`, PLAIN.map((l) => `- ${l}\n`).join(""))], only: true });
    expect([files(data)[0].entries.map((e: any) => e.quote), findings(data, "secret")]).toEqual([PLAIN, []]);
  });

  test("a credential in a file's name, a section or the frontmatter is masked", () => {
    const named = TOKEN.replaceAll("a1B2", "e5F6");
    const folder = `${TMP}/names`;
    write(`${folder}/${named}.md`, `---\ndescription: token=${"frontMatter"}Value1\n---\n## Staging, password=${PASSWORD}x\n\n- See \`~/keys/${named}\`.\n`);
    const data = collect({ files: [folder], only: true });
    const text = JSON.stringify(data) + table(data, true);
    expect([named, `${PASSWORD}x`, `${"frontMatter"}Value1`].filter((v) => text.includes(v))).toEqual([]);
    expect(files(data)[0].show.endsWith(`/${MASK}.md`)).toBe(true);
  });

  test("the inventory changes nothing: no file, mode, time or link", () => {
    const before = snapshot(HOME);
    collect({ cwd: `${SHOP}/src`, projects: ["all"], repos: [SHOP], memories: [MEMORY], files: [`${CLAUDE}/rules`] });
    for (const args of [[], ["--entries"], ["--project", "all", "--json"]]) expect(cli("inventory.ts", args).code).toBe(0);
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
  });

  test("one project by name, an unknown one, and a name that starts with a dash on the command line", () => {
    const one = collect({ cwd: `${SHOP}/src`, projects: ["-srv-ledger"] });
    const read = (one.scope as Record<string, unknown>).projects_read;
    expect([read, one.other_projects]).toEqual([[encode(SHOP), "-srv-ledger"], []]);
    expect(collect({ cwd: `${SHOP}/src`, projects: ["-srv-nothing"] }).not_found).toEqual([`${CLAUDE}/projects/-srv-nothing/memory`]);
    for (const args of [["--project", "-srv-ledger"], ["--project=-srv-ledger"]]) {
      const out = cli("inventory.ts", [...args, "--json"]);
      expect([out.code, JSON.parse(out.out).scope.projects_read]).toEqual([0, read]);
    }
    expect([cli("inventory.ts", ["--project"]).code, cli("inventory.ts", ["--project", "--json"]).code]).toEqual([2, 2]);
  });

  test("many copies of one line: each entry names 20 of the others and counts the rest", () => {
    const many = write(`${TMP}/many/notes.md`, "- Keep diffs small.\n".repeat(300));
    const data = collect({ files: [many], only: true });
    const { entries } = files(data)[0];
    expect([new Set(entries.map((e: any) => e.same.length)), new Set(entries.map((e: any) => e.same_more))]).toEqual([new Set([MAX_PEERS]), new Set([299 - MAX_PEERS])]);
    expect(table(data, true)).toContain(`and ${299 - MAX_PEERS} more]`);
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
    expect([cli("inventory.ts", ["--only"]).code, cli("inventory.ts", ["--bogus"]).code]).toEqual([2, 2]);
  });

  test("--file refuses a transcript, a settings file and a .env file, also through a link, and does not open it", () => {
    for (const path of [`${PROJECT}/1111.jsonl`, `${CLAUDE}/settings.json`, `${TMP}/atlas.env`, `${CLAUDE}/rules/alias.md`, `${CLAUDE}/rules/prefs.md`, write(`${TMP}/never/.env.local`, CANARY)]) {
      const { result, opened } = watched({ files: [path], only: true });
      expect([result.files, findings(result, "refused"), [...inTmp(opened)]]).toEqual([[], [[show(path), null]], []]);
    }
    expect(collect({ files: [write(`${TMP}/never/settings.md`, "- A rule.\n")], only: true }).files.length).toBe(1);
  });

  test("an id changes when its entry changes, and only then", () => {
    write(`${MEMORY}/MEMORY.md`, INDEX.replace("the staging host is `stage-2`", "the staging host is `stage-3`"));
    const now = files(collect({ cwd: `${SHOP}/src` })).flatMap(idsOf);
    expect([firstIds.filter((i) => !now.includes(i)).length, now.filter((i) => !firstIds.includes(i)).length, now.length]).toEqual([1, 1, firstIds.length]);
    write(`${MEMORY}/MEMORY.md`, INDEX);
    expect(files(collect({ cwd: `${SHOP}/src` })).flatMap(idsOf)).toEqual(firstIds);
  });

  const one = (path: string, text: string) => {
    const record = files(collect({ files: [write(path, text)], only: true }))[0];
    return [record.entries, record.sha256] as [any[], string];
  };

  test("quotes, ids and repeats: the marker and case aside the same words, a numbered second copy, the hash tells the runs apart", () => {
    const [marks] = one(`${TMP}/ids/steps.md`, "Release: 1. tag, 2. build.\n\n- Keep `vendor/` as it is.\n\n3) Keep `vendor/` AS IT IS\n");
    expect([marks.map((e) => e.quote), marks[1].same, "same" in marks[0]]).toEqual([["Release: 1. tag, 2. build.", "Keep `vendor/` as it is.", "Keep `vendor/` AS IT IS"], [marks[2].id], false]);
    const [[commits, releases]] = one(`${TMP}/ids/headings.md`, "## Commits\n\n- Run the checks first.\n\n## Releases ##\n\n- Run the checks first.\n");
    expect([commits.id !== releases.id, releases.id.slice(2).includes("-"), commits.same, releases.section]).toEqual([true, false, [releases.id], "Releases"]);
    const path = `${TMP}/ids/notes.md`;
    const [entries, before] = one(path, "- Keep diffs small.\n- Another rule.\n- Keep diffs small.\n");
    expect([entries[2].id, entries[0].same, entries[0].repeats]).toEqual([`${entries[0].id}-2`, [entries[2].id], 2]);
    const [left, after] = one(path, "- Another rule.\n- Keep diffs small.\n");
    expect([left[1].id, after !== before]).toEqual([entries[0].id, true]);
  });

  test.each([
    ["a line that ends on the byte limit fits", Buffer.from(`${"y".repeat(999)}\n`.repeat(50)), { lines: 25, bytes: 25000, cut: "bytes", edge: null }],
    ["the limit counts bytes, not characters", Buffer.from(`${"é".repeat(500)}\n`.repeat(30)), { lines: 24, bytes: 24 * 1001, cut: "bytes", edge: 25 }],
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

  test("an empty home is an empty result", () => {
    const empty = `${TMP}/empty`;
    mkdirSync(empty, { recursive: true });
    const data = JSON.parse(cli("inventory.ts", ["--json"], { cwd: empty, env: { HOME: empty } }).out);
    expect([data.files, data.findings, data.scope.current_project]).toEqual([[], [], null]);
    expect(cli("inventory.ts", [], { cwd: empty, env: { HOME: empty } }).out).toContain("No memory or instruction file found");
  });

  test("files not read: a folder, a dangling link, a file over 4 MiB, an unreadable file, a memory folder with no index", () => {
    const odd = `${TMP}/odd`;
    const claude = `${odd}/.claude`;
    write(`${claude}/rules/ok.md`, "- A rule that can be read.\n");
    const locked = write(`${claude}/rules/locked.md`, "- A rule nobody can read.\n", 0);
    truncateSync(write(`${claude}/rules/huge.md`, ""), SKIP_BYTES + 1);
    mkdirSync(`${odd}/.grok`);
    symlinkSync(`${odd}/nowhere.md`, `${odd}/.grok/AGENTS.md`);
    mkdirSync(`${odd}/repo/CLAUDE.md`, { recursive: true });
    process.env.HOME = odd;
    const { result, opened } = watched({ cwd: `${odd}/repo` });
    process.env.HOME = HOME;
    chmodSync(locked, 0o600);
    const f = byShow(result);
    expect([findings(result, "not-a-file"), findings(result, "dangling-link"), findings(result, "too-large"), findings(result, "unreadable")]).toEqual([
      [["~/repo/CLAUDE.md", null]], [["~/.grok/AGENTS.md", null]], [["~/.claude/rules/huge.md", null]], [["~/.claude/rules/locked.md", null]]]);
    expect([f["~/.claude/rules/huge.md"].error, opened.has(`${claude}/rules/huge.md`), f["~/.claude/rules/ok.md"].entries.length]).toEqual(["over 4 MiB: not read", false, 1]);
    expect(findings(collect({ memories: [`${claude}/rules`], only: true }), "no-index")).toEqual([[`${claude}/rules`, null]]);
  });

  test("Antigravity's global and workspace files and rules folders, top level only", () => {
    const home = `${TMP}/agy-home`;
    const repo = `${home}/work/dock`;
    const tree: Record<string, string> = {
      ".gemini/GEMINI.md": "- Reply in English.\n", ".gemini/AGENTS.md": "- Keep answers short.\n",
      ".gemini/config/GEMINI.md": "- Prefer the standard library.\n", ".gemini/config/rules/tests.md": "---\ntrigger: always_on\n---\n- Run the tests.\n",
      ".gemini/config/rules/deep/nested.md": `- ${CANARY}: a rule in a subfolder, which Antigravity does not read.\n`,
      "work/dock/AGENTS.md": "- Build with `make`.\n", "work/dock/GEMINI.md": "- The dock service listens on port 4020.\n",
      "work/dock/.agents/AGENTS.md": "- Name branches after the ticket.\n", "work/dock/.agents/GEMINI.md": "- Log in JSON.\n",
      "work/dock/.agents/rules/style.md": "---\ntrigger: glob\n---\n- Two-space indents in YAML.\n", "work/dock/.agent/rules/release.md": "- Tag releases as vX.Y.Z.\n",
    };
    for (const [path, text] of Object.entries(tree)) write(`${home}/${path}`, text);
    symlinkSync("../AGENTS.md", `${home}/.gemini/config/AGENTS.md`);
    git(repo, "init", "-q", "-b", "main");
    process.env.HOME = home;
    const { result, opened } = watched({ cwd: repo });
    process.env.HOME = HOME;
    const [every, workspace] = ["every Antigravity session", "every Antigravity session in this repository"];
    expect(files(result).map((f) => [f.show, f.kind, f.loads])).toEqual([
      ["~/.gemini/GEMINI.md", "instructions", "the global instruction file of Gemini"], ["~/.gemini/AGENTS.md", "instructions", every],
      ["~/.gemini/config/GEMINI.md", "instructions", every], ["~/.gemini/config/rules/tests.md", "rules", ANTIGRAVITY_RULE],
      ["~/work/dock/AGENTS.md", "instructions", "other agents, and Claude Code because the repository has no CLAUDE.md"], ["~/work/dock/GEMINI.md", "instructions", workspace],
      ["~/work/dock/.agents/AGENTS.md", "instructions", workspace], ["~/work/dock/.agents/GEMINI.md", "instructions", workspace],
      ["~/work/dock/.agents/rules/style.md", "rules", ANTIGRAVITY_RULE], ["~/work/dock/.agent/rules/release.md", "rules", ANTIGRAVITY_RULE],
    ]);
    const f = byShow(result);
    expect(f["~/.gemini/AGENTS.md"].also.map((a: any) => a.show)).toEqual(["~/.gemini/config/AGENTS.md"]);
    expect([f["~/.gemini/config/rules/tests.md"].frontmatter, f["~/work/dock/.agents/rules/style.md"].frontmatter]).toEqual([{ trigger: "always_on" }, { trigger: "glob" }]);
    expect([...opened].filter((p) => p.endsWith("nested.md"))).toEqual([]);
  });

  test("CLAUDE_CONFIG_DIR moves ~/.claude, and names the project folder only with it", () => {
    const alt = `${TMP}/alt-config`;
    write(`${alt}/CLAUDE.md`, "- A rule in a moved config folder.\n");
    write(`${alt}/projects/work/memory/MEMORY.md`, "- [Port](port.md) - the local port\n");
    const project = (env: Record<string, string>) => {
      Object.assign(process.env, env);
      const result = collect({ cwd: `${TMP}/empty` });
      for (const name of Object.keys(env)) delete process.env[name];
      return [files(result)[0]?.path, (result.scope as Record<string, unknown>).current_project, result.other_projects];
    };
    expect(project({ CLAUDE_CONFIG_DIR: alt })).toEqual([`${alt}/CLAUDE.md`, null, ["work"]]);
    expect(project({ CLAUDE_CONFIG_DIR: alt, CLAUDE_CODE_PROJECT_DIR_NAME: "work" })[1]).toBe("work");
    expect(project({ CLAUDE_CODE_PROJECT_DIR_NAME: "-srv-ledger" })[1]).toBe(null);
  });

  test("a linked worktree reads its own instruction files and its repository's memory", () => {
    const tree = `${HOME}/work/shop-side`;
    git(SHOP, "worktree", "add", "-q", "-b", "side", tree);
    const scope = collect({ cwd: tree }).scope as Record<string, unknown>;
    expect([scope.repository, scope.current_project, table(collect({ cwd: HOME }))]).toEqual([tree, encode(SHOP), expect.stringContaining(`none found (tried ${encode(HOME)})`)]);
  });
});

const manifest = (run: string, all = false) => bk.records(run).filter((r) => all || r.status !== "seen");
const copyOf = (run: string, path: string) => `${run}/files${path}`;

describe("backup", () => {
  let run: string;
  const base = () => `${TMP}/state/atlas/compound/memory-review/box-a`;

  test("a run folder per run, machine and UTC time in the path, private", () => {
    const at = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
    run = bk.start(at);
    expect([run, bk.start(at)]).toEqual([`${base()}/20260102T030405Z`, `${base()}/20260102T030405Z-2`]);
    expect([base(), run, `${run}/files`, `${run}/last`].map((p) => statSync(p).mode & 0o777)).toEqual([0o700, 0o700, 0o700, 0o700]);
  });

  test("save copies the real file: the same bytes, private, the source untouched, one manifest line", () => {
    const source = `${CLAUDE}/CLAUDE.md`;
    chmodSync(source, 0o640);
    const [bytes, time] = [readFileSync(source), statSync(source, { bigint: true }).mtimeNs];
    expect(bk.save(run, source)).toBe(`saved: ${source} → ${copyOf(run, source)}`);
    expect([readFileSync(copyOf(run, source)).equals(bytes), statSync(copyOf(run, source)).mode & 0o777, statSync(`${run}/manifest.jsonl`).mode & 0o777]).toEqual([true, 0o600, 0o600]);
    expect([readFileSync(source).equals(bytes), statSync(source, { bigint: true }).mtimeNs, statSync(source).mode & 0o777]).toEqual([true, time, 0o640]);
    const [record] = manifest(run);
    expect([record.machine, record.status, record.real, record.backup, record.sha256, record.mode]).toEqual(["box-a", "saved", source, copyOf(run, source), sha(source), "0640"]);
  });

  test("a transcript, a settings file or a .env file is never copied or compared, by name or through a link", () => {
    const canary = `envPw${"Canary11"}`;
    const env = write(`${HOME}/shop-secrets/.env`, `DB_PASSWORD=${canary}\n`);
    symlinkSync(env, `${CLAUDE}/rules/linked-env.md`);
    for (const target of [env, `${CLAUDE}/rules/linked-env.md`, `${CLAUDE}/settings.json`, write(`${HOME}/shop-secrets/a.jsonl`, "{}\n")]) {
      for (const command of ["save", "diff"]) {
        const out = cli("backup.ts", [command, run, target]);
        expect([command, target, out.code, out.err.includes("never copied or compared"), (out.out + out.err).includes(canary)]).toEqual([command, target, 1, true, false]);
      }
    }
    expect(readdirSync(`${run}/files`, { recursive: true }).filter((p) => statSync(`${run}/files/${p}`).isFile()).map((p) => String(p).split("/").at(-1))).toEqual(["CLAUDE.md"]);
    unlinkSync(`${CLAUDE}/rules/linked-env.md`);
  });

  test("the first copy is the state before the run: a second save never replaces it", () => {
    const source = `${CLAUDE}/CLAUDE.md`;
    const bytes = readFileSync(copyOf(run, source));
    write(source, "- Changed during the run.\n");
    expect(bk.save(run, source)).toStartWith("kept: ");
    unlinkSync(source);
    expect(bk.save(run, source)).toStartWith("kept: "); // also when the run has removed the file since
    expect([readFileSync(copyOf(run, source)).equals(bytes), manifest(run).map((r) => r.status)]).toEqual([true, ["saved"]]);
    write(source, bytes, 0o644);
  });

  test("a link is followed, and two files with one name do not collide", () => {
    expect(bk.save(run, `${SHOP}/AGENTS.md`)).toBe(`saved: ${SHOP}/CLAUDE.md (reached through ${SHOP}/AGENTS.md) → ${copyOf(run, `${SHOP}/CLAUDE.md`)}`);
    expect(bk.save(run, `${SHOP}/CLAUDE.md`)).toStartWith("kept: ");
    for (const path of [`${MEMORY}/MEMORY.md`, `${LEDGER}/memory/MEMORY.md`]) bk.save(run, path);
    expect(readdirSync(`${run}/files`, { recursive: true }).filter((p) => String(p).endsWith("MEMORY.md")).length).toBe(2);
  });

  test("a path with no file is recorded as new, once; a folder is not saved", () => {
    const fresh = `${HOME}/new-rule.md`;
    expect(bk.save(run, fresh)).toStartWith("new: ");
    write(fresh, "- Written by the run.\n");
    expect([bk.save(run, fresh).startsWith("new: "), manifest(run).filter((r) => r.real === fresh).map((r) => r.status), fs.existsSync(copyOf(run, fresh))]).toEqual([true, ["new"], false]);
    const out = cli("backup.ts", ["save", run, `${HOME}/notes`, `${HOME}/notes/deploy.md`]);
    expect([out.code, out.err.includes("NOT SAVED: "), out.out.startsWith("saved: ")]).toEqual([1, true, true]);
  });

  test("--expect copies only the file the user approved", () => {
    const approved = write(`${HOME}/expect/rule.md`, "- As the user saw it.\n");
    const seenSha = sha(approved);
    const save = (...args: string[]) => cli("backup.ts", ["save", run, ...args]);
    write(approved, "- Edited after the OK, with a line above.\n- As the user saw it.\n");
    let out = save("--expect", seenSha, approved);
    expect([out.code, out.out, out.err.includes("is not the file that was approved"), fs.existsSync(copyOf(run, approved)), manifest(run, true).filter((r) => r.real === approved)]).toEqual([1, "", true, false, []]);
    expect(save("--expect", sha(approved), approved).out).toStartWith("saved: ");
    write(approved, "- Edited again.\n");
    expect(save("--expect", seenSha, approved).err).toContain("is not the file that was approved"); // a file saved earlier is checked too
    const dest = `${HOME}/expect/promoted.md`;
    out = save("--expect", "absent", dest);
    expect([out.code, out.out.startsWith(`new: ${dest} was created empty`), readFileSync(dest, "utf8"), statSync(dest).mode & 0o777, manifest(run).at(-1)?.status]).toEqual([0, true, "", 0o600, "new"]);
    expect(save("--expect", "absent", dest).err).toContain("it exists now");
    expect([["--expect", "absent"], ["--expect", "12ab", dest], ["--expect", seenSha, dest, approved]].map((args) => save(...args).code)).toEqual([2, 2, 2]);
  });

  test("a refused save leaves the last copy, so the next diff shows the change since the last save", () => {
    const file = write(`${HOME}/expect/kept-last.md`, "- One.\n");
    bk.save(run, file);
    write(file, "- One.\n- Two.\n");
    expect(() => bk.save(run, file, "0".repeat(64))).toThrow(bk.BackupError);
    expect(bk.diff(run, file).split("\n").slice(0, 3)).toEqual([`changed: ${file}`, "@@ -1,0 +2 @@", "+- Two."]);
  });

  test("what counts as a run folder", () => {
    const out = cli("backup.ts", ["start"]);
    const made = out.out.trim();
    expect([out.code, dirname(made), readdirSync(made).sort()]).toEqual([0, base(), ["files", "last"]]);
    expect([cli("backup.ts", []).code, cli("backup.ts", ["save", run]).code, cli("backup.ts", ["diff", run]).code]).toEqual([2, 2, 2]);
    for (const [folder, env] of [[`${HOME}/notes`, {}], [base(), {}], [made, { ATLAS_MACHINE: "box-b" }]] as const) {
      const refused = cli("backup.ts", ["save", folder, `${HOME}/notes/deploy.md`], { env });
      expect([folder, refused.code, refused.out, refused.err.includes("not a run folder of this machine")]).toEqual([folder, 1, "", true]);
    }
    mkdirSync(`${TMP}/blocked.env`);
    const blocked = cli("backup.ts", ["start"], { env: { ATLAS_CONFIG: `${TMP}/blocked.env` } });
    expect([blocked.code, blocked.err.includes("CONFIG NOT READABLE")]).toEqual([1, true]);
  });
});

describe("diff", () => {
  let current: string;
  const shown = (path: string, edit: () => void) => {
    expect(["saved", "kept:", "new: "]).toContain(bk.save(current, path).slice(0, 5));
    edit();
    return bk.diff(current, path);
  };

  test("the changed lines, no line around them, and the file's new hash; the next diff shows the next change only", () => {
    current = bk.start();
    const plain = write(`${HOME}/diff/plain.md`, "- Deploy on Tuesdys.\n- Keep diffs small.\n- Ask before a force push.\n");
    const edit = (from: string, to: string) => () => write(plain, readFileSync(plain, "utf8").replace(from, to));
    expect(shown(plain, edit("Tuesdys", "Tuesdays")).split("\n")).toEqual([`changed: ${plain}`, "@@ -1 +1 @@", "-- Deploy on Tuesdys.", "+- Deploy on Tuesdays.", `sha256 now: ${sha(plain)}`]);
    expect(shown(plain, edit("small", "short")).split("\n").slice(1, 4)).toEqual(["@@ -2 +2 @@", "-- Keep diffs small.", "+- Keep diffs short."]);
    expect(shown(plain, () => {}).split("\n")).toEqual([`no change: ${plain}`, `sha256 now: ${sha(plain)}`]);
  });

  test("a file with a secret: line numbers only, whatever line the change is on", () => {
    const risky = write(`${HOME}/diff/risky.md`, `- Deploy on Tuesdys.\n- The staging password is password=${PASSWORD}\n- Keep diffs small.\n- The old key is ${TOKEN} for now.\n`);
    const out = shown(risky, () => write(risky, "- Deploy on Tuesdays.\n- Keep diffs small.\n"));
    expect(out.split("\n")).toEqual([`changed: ${risky} (content not shown: the file holds, or held before this change, what looks like a secret)`, "@@ -1,2 +1 @@", "@@ -4 +2,0 @@", `sha256 now: ${sha(risky)}`]);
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
    const out = cli("backup.ts", ["diff", current, `${HOME}/notes/deploy.md`, `${HOME}/diff/plain.md`]);
    expect([out.code, out.err.includes("NOT COMPARED: "), out.out.startsWith(`no change: ${HOME}/diff/plain.md`)]).toEqual([1, true, true]);
  });

  test("a file that is not UTF-8 text: line numbers only, whatever it holds", () => {
    const wide = write(`${HOME}/diff/wide.md`, Buffer.from("- Deploy on Tuesdays.\n", "utf16le"));
    const out = shown(wide, () => write(wide, Buffer.from(`- Deploy on Tuesdays.\npassword=${"wideValue"}Seven7\n`, "utf16le")));
    expect([out.includes("content not shown: the file is not UTF-8 text"), out.replaceAll("\0", "").includes("wideValue"), out.includes("@@")]).toEqual([true, false, true]);
  });

  test.each([
    ["two edits apart", "a\nb\nc\nd\ne\n", "a\nB\nc\nD\ne\n", ["@@ -2 +2 @@", "-b", "+B", "@@ -4 +4 @@", "-d", "+D"]],
    ["only the line endings", "a\r\nb\r\n", "a\nb\n", []],
  ])("diff hunks: %s", (label, before, after, expected) => {
    const path = write(`${HOME}/diff/hunks-${encode(label)}.md`, before);
    expect(shown(path, () => write(path, after)).split("\n").slice(1, -1)).toEqual(expected);
  });
});

test("undo prints the restore commands, every path quoted, chmod after the copy, and the shell puts the files back byte for byte", () => {
  const run = bk.start();
  const folder = `${HOME}/undo`;
  const odd = write(`${folder}/it's a "rule" $rate.md`, Buffer.from([0x2d, 0x20, 0xff, 0xfe, 0x00, 0xe9, 0x0d, 0x0a, 0x0d]), 0o640);
  const sibling = write(`${folder}/it's a "rule" .md`, "- A sibling that the shell would reach without quotes.\n", 0o644);
  const made = `${folder}/made by the run $x.md`;
  bk.save(run, write(`${folder}/where the password is stored.md`, "- Kept.\n", 0o644));
  const before = [readFileSync(odd), readFileSync(sibling)];
  bk.save(run, odd);
  bk.save(run, made, "absent");
  write(odd, "- Changed by the run.\n", 0o600);
  write(made, "- Written by the run.\n");
  const out = cli("backup.ts", ["undo", run]);
  const lines = out.out.trim().split("\n");
  const commands = lines.filter((l) => !l.startsWith("#"));
  expect([out.code, lines.filter((l) => l.startsWith("# NO COMMAND: ")).length, out.out.includes(MASK), commands.length, commands.some((l) => l.startsWith("cp ") && l.includes(" && chmod 0640 "))]).toEqual([0, 1, false, 2, true]);
  const done = Bun.spawnSync(["sh", "-c", out.out], { env: { PATH: process.env.PATH ?? "" } });
  expect([done.exitCode, readFileSync(odd).equals(before[0]), statSync(odd).mode & 0o777, fs.existsSync(made), readFileSync(sibling).equals(before[1])]).toEqual([0, true, 0o640, false, true]);
});

test("no git call reached the repository, index or work tree that the environment names", () => {
  expect(readdirSync(DECOY)).toEqual([]);
});
