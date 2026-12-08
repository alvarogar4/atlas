// Version specs, the copy a run gives the agents and its hash, the skills a plugin holds, and the
// installed copies a run switches off. Throwaway folders only.
import { beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeSettings, isolation } from "./agents.ts";
import { loadRuntime } from "./atlas-agents.ts";
import { world } from "./fixtures/world.ts";
import { agyRoots, checkout, disabledIds, grokRoots, parseSpecs, recorded, resolve, skills, stage, treeDigest, userCopies } from "./versions.ts";

const dir = world("evals-versions");
let tmp = "";
beforeAll(() => {
  tmp = dir();
});

function file(root: string, rel: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
  chmodSync(join(root, rel), mode);
}

function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["-C", folder, "-c", "user.name=F", "-c", "user.email=f@example.invalid", ...args], { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}

test("version specs: every form, in the order given", () => {
  const specs = parseSpecs(["base=ref:origin/main,new=path:/p/plugin", "live=installed", "pinned=installed:a@b", "none", "old=v1.2", "2=none", "1=none"]);
  expect([...specs]).toEqual([["base", { kind: "ref", ref: "origin/main" }], ["new", { kind: "path", path: "/p/plugin" }],
    ["live", { kind: "installed", id: null }], ["pinned", { kind: "installed", id: "a@b" }], ["none", { kind: "none" }],
    ["old", { kind: "ref", ref: "v1.2" }], ["2", { kind: "none" }], ["1", { kind: "none" }]]);
  for (const bad of [["a=ref:x", "a=none"], ["a b=none"], ["a="], ["a=path:"], ["a=ref:"], ["a=zip:x"], ["main"]]) expect(() => parseSpecs(bad)).toThrow();
});

test("the copy: no git, local data, results, cases file or hidden path, links replaced by what they point at; its hash sees every change", () => {
  const root = join(tmp, "tree");
  file(root, ".claude-plugin/plugin.json", '{"name": "pier-notes"}\n');
  file(root, "skills/tally/SKILL.md", "# tally\n");
  file(root, "skills/tally/run.sh", "#!/bin/sh\n", 0o755);
  file(root, ".git/HEAD", "ref\n");
  file(root, ".local/evals/cases.json", "{}");
  file(root, ".compound/evals/results/run.json", "{}");
  file(root, "private/cases.json", "{}");
  symlinkSync("skills/tally", join(root, "linked-dir"));
  symlinkSync(".local/evals", join(root, "examples"));
  const copy = stage(root, join(tmp, "staged"), [join(root, "private")]);
  expect(readdirSync(copy).sort()).toEqual([".claude-plugin", ".compound", "linked-dir", "skills"]);
  expect([lstatSync(join(copy, "linked-dir")).isSymbolicLink(), existsSync(join(copy, ".compound/evals/results")), lstatSync(join(copy, "skills/tally/run.sh")).mode & 0o777])
    .toEqual([false, false, 0o755]);
  const digest = treeDigest(copy);
  expect([digest === treeDigest(stage(root, join(tmp, "again"), [join(root, "private")])), treeDigest(null)]).toEqual([true, null]);
  chmodSync(join(copy, "skills/tally/run.sh"), 0o644);
  const mode = treeDigest(copy);
  writeFileSync(join(copy, "skills/tally/SKILL.md"), "# changed\n");
  expect(new Set([digest, mode, treeDigest(copy)]).size).toBe(3);
});

test("skills: in name order, from the default folder and the ones plugin.json adds, or the plugin itself", () => {
  const root = join(tmp, "loose");
  for (const name of ["tally", "knot"]) file(root, `skills/${name}/SKILL.md`, `# ${name}\n`);
  file(root, "extra/rope/SKILL.md", "# rope\n");
  file(root, ".claude-plugin/plugin.json", JSON.stringify({ name: "loose-kit", skills: ["./extra/", "./../outside"] }));
  expect([...skills(root)].map(([name, folder]) => [name, folder.slice(root.length + 1)])).toEqual([["knot", "skills/knot"], ["rope", "extra/rope"], ["tally", "skills/tally"]]);
  const single = join(tmp, "single");
  file(single, ".claude-plugin/plugin.json", JSON.stringify({ name: "one-knot" }));
  file(single, "SKILL.md", "# one\n");
  expect([...skills(single)]).toEqual([["one-knot", single]]);
});

describe("installed copies", () => {
  test("a plugin cache supplies the newest compatible atlas-agents in the same marketplace", async () => {
    const market = join(tmp, "cache/dock-market");
    const harness = join(market, "atlas-compound/1.0.0/skills/evals/harness");
    const config = join(tmp, "cache-registry");
    file(config, "plugins/installed_plugins.json", '{"plugins":{}}');
    for (const [version, api] of [["1.9.0", 1], ["1.10.0", 1], ["2.0.0", 2]] as const) {
      const tools = join(market, "atlas-agents", version, "skills/agents/tools");
      file(tools, "agents.mjs", `export const API = ${api};`);
      file(tools, "backends.mjs", `export const version = "${version}";`);
    }
    expect((await loadRuntime(harness, config)).backends.version).toBe("1.10.0");
  });

  test("evals find the runtime in the checkout or by installPath and explain a missing or old API", async () => {
    const harness = join(tmp, "source/plugins/atlas-compound/skills/evals/harness");
    const config = join(tmp, "registry");
    const old = join(tmp, "cache/old"), live = join(tmp, "cache/installed");
    const tools = "skills/agents/tools/";
    const load = () => loadRuntime(harness, config);
    const message = "claude plugin install atlas-agents@atlas-marketplace";
    await expect(load()).rejects.toThrow(message);
    file(config, "plugins/installed_plugins.json", JSON.stringify({ plugins: { "atlas-agents@dock-market": [{ installPath: old }, { installPath: live }] } }));
    file(old, tools + "agents.mjs", "export const API = 0;");
    file(old, tools + "backends.mjs", "export const AGENTS = {};");
    await expect(load()).rejects.toThrow(message);
    file(live, tools + "agents.mjs", "export const API = 1;");
    file(live, tools + "backends.mjs", 'export const source = "installed";');
    expect((await load()).backends.source).toBe("installed");
    const sibling = join(tmp, "source/plugins/atlas-agents");
    file(sibling, tools + "agents.mjs", "export const API = 1;");
    file(sibling, tools + "backends.mjs", 'export const source = "checkout";');
    expect((await load()).backends.source).toBe("checkout");
  });

  test("every id of the plugin in Claude Code's list and the Codex config is switched off", () => {
    const listing = join(tmp, "home/.claude/plugins/installed_plugins.json");
    file(join(tmp, "home"), ".claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: {
      "pier-notes@harbor-market": [{ scope: "user", installPath: "/cache/a" }], "other-kit@harbor-market": [{ scope: "user", installPath: "/cache/c" }] } }));
    const codex = '[plugins."pier-notes@dock-market"]\nenabled = true\n[plugins."other-kit@harbor-market"]\nenabled = true\n';
    const off = disabledIds("pier-notes", codex, ["send-out@harbor-market"]);
    expect(off).toEqual(["pier-notes@dock-market", "pier-notes@harbor-market", "send-out@harbor-market"]);
    expect(JSON.parse(claudeSettings(off)).enabledPlugins).toEqual(Object.fromEntries(off.map((i) => [i, false])));
    expect(() => disabledIds("pier-notes", "[plugins", [])).toThrow("not valid TOML");
    writeFileSync(listing, "{not json");
    expect(() => disabledIds("pier-notes", "", [])).toThrow();
    rmSync(listing);
  });

  test("what Claude Code says it loaded decides whether a trial was isolated", () => {
    const off = new Set(["pier-notes@harbor-market", "send-out@harbor-market"]);
    const own = { name: "pier-notes", path: "/v/new", source: "pier-notes@inline" };
    for (const [listed, folder, expected] of [
      [[own, { name: "other-kit", path: "/x", source: "other-kit@harbor-market" }], "/v/new", true],
      [[{ name: "pier-notes", path: "/cache/pier-notes", source: "pier-notes@harbor-market" }], "/v/new", false],
      [[own, { name: "pier-notes", path: "/cache/pier-notes", source: "pier-notes@x" }], "/v/new", false],
      [[], "/v/new", false], [[], null, true], [[own], null, false],
      [[own, { name: "send-out", path: "/s", source: "send-out@harbor-market" }], "/v/new", false], [null, "/v/new", null],
    ] as const) {
      expect(isolation("claude", { plugins: listed }, "pier-notes", folder, off)).toBe(expected);
    }
    expect(isolation("codex", { plugins: [own] }, "pier-notes", null, off)).toBeNull();
  });

  test("copies of a skill in user-scope folders, the folders Grok walks and the ones Antigravity reads", () => {
    const home = join(tmp, "home");
    for (const rel of [".agents/skills/tally", ".claude/skills/knot"]) mkdirSync(join(home, rel), { recursive: true });
    expect(userCopies(["tally", "knot"])).toEqual([{ folder: "~/.claude/skills", skills: ["knot"] }, { folder: "~/.agents/skills", skills: ["tally"] }]);
    rmSync(join(home, ".agents"), { recursive: true });
    rmSync(join(home, ".claude/skills"), { recursive: true });
    for (const rel of [".cursor/skills/tally", "team/group/knot", ".gemini/config/plugins/pier-notes/skills/berth-log"]) file(home, `${rel}/SKILL.md`, "# a copy\n");
    expect(userCopies(["tally", "knot"], grokRoots('[skills]\npaths = ["~/team", "~/none"]\n'))).toEqual([{ folder: "~/.cursor/skills", skills: ["tally"] },
      { folder: "~/team", skills: ["knot"] }]);
    expect(userCopies(["berth-log"], agyRoots())).toEqual([{ folder: "~/.gemini/config/plugins", skills: ["berth-log"] }]);
  });
});

describe("resolving a version", () => {
  let repo = "";
  let flat = "";
  let nested = "";
  const work = (name: string) => join(tmp, "exports", name);
  beforeAll(() => {
    repo = join(tmp, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q");
    const plugin = (root: string, text: string) => {
      file(root, ".claude-plugin/plugin.json", JSON.stringify({ name: "pier-notes" }));
      file(root, "skills/tally/SKILL.md", `# tally: ${text}\n`);
    };
    plugin(repo, "flat");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "flat");
    flat = git(repo, "rev-parse", "HEAD");
    rmSync(join(repo, ".claude-plugin"), { recursive: true });
    file(repo, ".claude-plugin/marketplace.json", JSON.stringify({ name: "harbor-market", plugins: [{ name: "pier-notes", source: "./plugins/pier-notes" }, { name: "other-kit", source: "./plugins/other-kit" }] }));
    plugin(join(repo, "plugins/pier-notes"), "nested");
    file(repo, "plugins/other-kit/skills/rope/SKILL.md", "# rope\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "nested");
    nested = git(repo, "rev-parse", "HEAD");
  });

  test("a ref: the catalog of that commit places the plugin, and the export writes nothing to the repository", () => {
    const status = git(repo, "status", "--porcelain");
    const next = resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", repo, work("new"));
    const old = resolve({ kind: "ref", ref: flat }, "pier-notes", repo, work("old"));
    expect([next.commit, next.folder, old.commit, old.folder]).toEqual([nested, work("new/plugins/pier-notes"), flat, work("old")]);
    expect([readFileSync(join(next.folder, "skills/tally/SKILL.md"), "utf8"), readdirSync(work("new/plugins"))]).toEqual(["# tally: nested\n", ["pier-notes"]]);
    expect(() => resolve({ kind: "ref", ref: "HEAD" }, "gull-kit", repo, work("x1"))).toThrow("it lists: other-kit, pier-notes");
    expect(() => resolve({ kind: "ref", ref: "no-such-ref" }, "pier-notes", repo, work("x2"))).toThrow("no-such-ref");
    expect(() => resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", null, work("x3"))).toThrow("ATLAS_COMPOUND_REPO");
    expect([git(repo, "status", "--porcelain"), recorded(next), resolve({ kind: "none" }, "pier-notes", null, work("n")).folder]).toEqual([status, { kind: "ref", ref: "HEAD", commit: nested }, null]);
    const bare = join(tmp, "bare.git");
    spawnSync("git", ["clone", "-q", "--bare", repo, bare]);
    expect([checkout(repo), checkout(bare), resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", bare, work("bare")).commit]).toEqual([repo, bare, nested]);
  });

  test("a folder: a copy, with the commit it stands on and whether it has uncommitted changes", () => {
    const folder = join(repo, "plugins/pier-notes");
    const here = resolve({ kind: "path", path: folder }, "pier-notes", null, work("p1"));
    expect([here.folder, here.path, here.commit, here.dirty]).toEqual([work("p1"), folder, nested, false]);
    writeFileSync(join(folder, "skills/tally/SKILL.md"), "# tally: edited\n");
    expect(resolve({ kind: "path", path: folder }, "pier-notes", null, work("p2")).dirty).toBe(true);
    git(repo, "checkout", "-q", "--", ".");
    expect(() => resolve({ kind: "path", path: join(tmp, "nowhere") }, "pier-notes", null, work("p3"))).toThrow("No plugin folder");
    expect(() => resolve({ kind: "path", path: join(tmp, "single") }, "pier-notes", null, work("p4"))).toThrow("holds the plugin one-knot");
  });

  test("the installed copy: the user scope wins, one id needs no name, and a list with no usable path is an error", () => {
    const cache = join(tmp, "home/.claude/plugins/cache/harbor-market/pier-notes");
    for (const version of ["1.0.0", "1.1.0"]) file(join(cache, version), "skills/tally/SKILL.md", "# tally\n");
    const listing = join(tmp, "home/.claude/plugins/installed_plugins.json");
    writeFileSync(listing, JSON.stringify({ version: 2, plugins: {
      "pier-notes@harbor-market": [{ scope: "project", installPath: join(cache, "1.0.0"), lastUpdated: "2030-01-02" },
        { scope: "user", installPath: join(cache, "1.1.0"), version: "1.1.0", gitCommitSha: "c".repeat(40), lastUpdated: "2030-01-01" }],
      "pier-notes@side-market": [{ scope: "project", installPath: join(cache, "1.0.0") }],
      "other-kit@harbor-market": [{ scope: "user", installPath: "relative/1.1.0" }] } }));
    expect(() => resolve({ kind: "installed", id: null }, "pier-notes", null, work("i0"))).toThrow("installed:<name>@<marketplace>");
    const live = resolve({ kind: "installed", id: "pier-notes@harbor-market" }, "pier-notes", null, work("i1"));
    expect([live.folder, live.path, live.commit, live.plugin_version]).toEqual([work("i1"), join(cache, "1.1.0"), "c".repeat(40), "1.1.0"]);
    expect(() => resolve({ kind: "installed", id: null }, "other-kit", null, work("i2"))).toThrow("not at");
    rmSync(listing);
  });
});
