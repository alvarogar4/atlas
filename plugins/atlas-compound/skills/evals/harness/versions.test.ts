// Version specs, the copy a run gives the agents and its hash, the skills a plugin holds, and the
// installed copies a run switches off. Throwaway folders only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { utimesSync } from "node:fs";
import { claudeSettings, isolation } from "./agents.ts";
import {
  antigravityRoots, checkout, codexIds, disabledIds, grokRoots, installed, parseSpecs, recorded, resolve, skills, stage, treeDigest, userCopies,
} from "./versions.ts";

let tmp = "";
const saved = { ...process.env };
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-versions-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
  mkdirSync(join(tmp, "home"));
  Object.assign(process.env, { HOME: join(tmp, "home"), XDG_CONFIG_HOME: join(tmp, "config"), ATLAS_CONFIG: join(tmp, "atlas.env"),
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(tmp, { recursive: true, force: true });
});

function file(root: string, rel: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
  chmodSync(join(root, rel), mode);
}

// A plugin folder with modes, links, names outside the Basic Multilingual Plane, and the folders a copy leaves out.
function tree(root: string): string {
  file(root, "plugin.json", '{"name": "pier-notes"}\n');
  file(root, "skills/tally/SKILL.md", "# tally\n");
  file(root, "skills/tally/run.sh", "#!/bin/sh\necho hi\n", 0o755);
  file(root, "skills/é.md", "accent\n", 0o600);
  file(root, "skills/\u{ff5a}.md", "wide z\n");
  file(root, "skills/\u{1f600}.md", "emoji\n");
  file(root, "skills/z.md", "z\n");
  file(root, ".git/HEAD", "ref\n");
  file(root, ".local/keep.md", "private\n");
  file(root, "docs/a/b.md", "deep\n", 0o640);
  symlinkSync("skills/tally/SKILL.md", join(root, "link.md"));
  symlinkSync("skills/tally", join(root, "linked-dir"));
  return root;
}

describe("version specs", () => {
  test("every form, in the order given", () => {
    const specs = parseSpecs(["base=ref:origin/main,new=path:/p/plugin", "live=installed", "pinned=installed:a@b", "none", "old=v1.2", "2=none", "1=none"]);
    expect([...specs]).toEqual([["base", { kind: "ref", ref: "origin/main" }], ["new", { kind: "path", path: "/p/plugin" }],
      ["live", { kind: "installed", id: null }], ["pinned", { kind: "installed", id: "a@b" }], ["none", { kind: "none" }],
      ["old", { kind: "ref", ref: "v1.2" }], ["2", { kind: "none" }], ["1", { kind: "none" }]]);
    expect([...parseSpecs(["zero=none", "installed"])]).toEqual([["zero", { kind: "none" }], ["installed", { kind: "installed", id: null }]]);
    for (const bad of [["a=ref:x", "a=none"], ["a b=none"], ["a="], ["a=path:"], ["a=ref:"], ["a=zip:x"], ["main"]]) expect(() => parseSpecs(bad)).toThrow();
  });
});

describe("the copy and its hash", () => {
  test("the hash covers paths, modes, contents and link targets, as the earlier harness computed it", () => {
    const root = tree(join(tmp, "tree"));
    expect(treeDigest(root)).toBe("e4651cab3771c3c3adb0d2cd8f83c403859cb63c06e4fff4f7f4f1623b6c11f9");
    expect(treeDigest(null)).toBeNull();
  });

  test("the copy leaves out git and local data, keeps modes, and holds what a link points at", () => {
    const copy = stage(join(tmp, "tree"), join(tmp, "staged"));
    expect(treeDigest(copy)).toBe("2a6b0c01ca01deadabe34425ff7baeea8ff863db84c132d80a5556a559b05476");
    expect(readdirSync(copy).sort()).toEqual(["docs", "link.md", "linked-dir", "plugin.json", "skills"]);
    expect([lstatSync(join(copy, "link.md")).isSymbolicLink(), readFileSync(join(copy, "linked-dir/SKILL.md"), "utf8")]).toEqual([false, "# tally\n"]);
    expect(lstatSync(join(copy, "skills/tally/run.sh")).mode & 0o777).toBe(0o755);
    expect(() => stage(join(tmp, "tree"), join(tmp, "staged"))).toThrow();
  });

  test("a broken link or a link loop stops the copy", () => {
    for (const [name, target] of [["gone", "no-such-target"], ["loop", "."]]) {
      const root = join(tmp, `bad-${name}`);
      file(root, "skills/tally/SKILL.md", "# tally\n");
      symlinkSync(target, join(root, "skills", name));
      expect(() => stage(root, join(tmp, `bad-${name}-copy`))).toThrow("Could not copy the plugin folder");
    }
  });

  test("nothing under the plugin's local data or the results folder is copied, whatever link leads there", () => {
    const root = join(tmp, "linked-private");
    file(root, "skills/tally/SKILL.md", "# tally\n");
    file(root, ".local/evals/run/cases.json", "{}");
    file(root, ".compound/evals/results/run.json", "{}");
    file(root, ".compound/evals/hi/prompt.md", "hi\n");
    symlinkSync("../.local/evals", join(root, "skills/evals"));
    const copy = stage(root, join(tmp, "linked-private-copy"));
    expect([existsSync(join(copy, "skills/evals")), existsSync(join(copy, ".compound/evals/results")), readFileSync(join(copy, ".compound/evals/hi/prompt.md"), "utf8")])
      .toEqual([false, false, "hi\n"]);
  });
});

describe("skills", () => {
  test("in name order, from the default folder and the ones plugin.json adds", () => {
    const root = join(tmp, "loose");
    for (const name of ["tally", "knot", "\u{1f600}-emoji", "\u{ff5a}-wide"]) file(root, `skills/${name}/SKILL.md`, `# ${name}\n`);
    file(root, "extra/rope/SKILL.md", "# rope\n");
    file(root, ".claude-plugin/plugin.json", JSON.stringify({ name: "loose-kit", skills: ["./extra/", "./../outside"] }));
    expect([...skills(root)].map(([name, folder]) => [name, folder.slice(root.length + 1)])).toEqual([["knot", "skills/knot"], ["rope", "extra/rope"],
      ["tally", "skills/tally"], ["\u{ff5a}-wide", "skills/\u{ff5a}-wide"], ["\u{1f600}-emoji", "skills/\u{1f600}-emoji"]]);
    const single = join(tmp, "single");
    file(single, ".claude-plugin/plugin.json", JSON.stringify({ name: "one-knot" }));
    file(single, "SKILL.md", "# one\n");
    expect([...skills(single)]).toEqual([["one-knot", single]]);
  });
});

describe("installed copies", () => {
  test("every id of the plugin in Claude Code's list and the Codex config is switched off", () => {
    const listing = join(tmp, "home/.claude/plugins/installed_plugins.json");
    expect(installed("pier-notes")).toEqual({});
    file(join(tmp, "home"), ".claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: {
      "pier-notes@harbor-market": [{ scope: "user", installPath: "/cache/a" }], "pier-notes@side-market": [{ scope: "user", installPath: "/cache/b" }],
      "other-kit@harbor-market": [{ scope: "user", installPath: "/cache/c" }] } }));
    const codex = '[plugins."pier-notes@dock-market"]\nenabled = true\n[plugins."other-kit@harbor-market"]\nenabled = true\n';
    const off = disabledIds("pier-notes", codex, ["send-out@harbor-market"]);
    expect(off).toEqual(["pier-notes@dock-market", "pier-notes@harbor-market", "pier-notes@side-market", "send-out@harbor-market"]);
    expect(disabledIds("gull-kit", "", [])).toEqual([]);
    const kept = readFileSync(listing, "utf8");
    for (const broken of ["{not json", '{"plugins": []}', "[]"]) {
      writeFileSync(listing, broken);
      expect(() => disabledIds("pier-notes", "", [])).toThrow("cannot be read");
    }
    writeFileSync(listing, kept);
    expect(() => codexIds("pier-notes", "[plugins")).toThrow("not valid TOML");
    const settings = JSON.parse(claudeSettings(off));
    expect([settings.enabledPlugins, settings.autoMemoryEnabled]).toEqual([Object.fromEntries(off.map((i) => [i, false])), false]);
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
});

function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}

// A one-plugin repository at its first commit and a marketplace of two plugins at its second, made
// without reading Git identity, hooks or network config.
function seedRepo(folder: string): [string, string] {
  mkdirSync(folder);
  git(folder, "init", "-q");
  const commit = (message: string, parent?: string) => {
    git(folder, "add", "-A");
    const author = "Fixture <fixture@example.invalid> 1000000000 +0000";
    const object = `tree ${git(folder, "write-tree")}\n${parent ? `parent ${parent}\n` : ""}author ${author}\ncommitter ${author}\n\n${message}\n`;
    const done = spawnSync("git", ["-C", folder, "hash-object", "-t", "commit", "-w", "--stdin"], { input: object, encoding: "utf8" });
    git(folder, "update-ref", "HEAD", done.stdout.trim());
    return done.stdout.trim();
  };
  const plugin = (root: string, text: string) => {
    file(root, ".claude-plugin/plugin.json", JSON.stringify({ name: "pier-notes", version: "0.0.1" }));
    for (const skill of ["tally", "berth-log"]) file(root, `skills/${skill}/SKILL.md`, `# ${skill}: ${text}\n`);
  };
  plugin(folder, "flat");
  const flat = commit("One plugin at the root");
  rmSync(join(folder, ".claude-plugin"), { recursive: true });
  file(folder, ".claude-plugin/marketplace.json", JSON.stringify({ name: "harbor-market", plugins: [
    { name: "pier-notes", source: "./plugins/pier-notes" }, { name: "other-kit", source: "./plugins/other-kit" }] }));
  plugin(join(folder, "plugins/pier-notes"), "nested");
  file(folder, "plugins/other-kit/skills/rope/SKILL.md", "# rope\n");
  return [flat, commit("A marketplace of two plugins", flat)];
}

// Everything in a repository's .git: any write would change it.
function gitState(repo: string): string {
  const out: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const s = lstatSync(path);
      if (s.isDirectory()) walk(path);
      else out.push(`${path} ${s.mtimeMs} ${s.size}`);
    }
  };
  walk(join(repo, ".git"));
  return out.join("\n");
}

describe("resolving a version", () => {
  let repo = "";
  let flat = "";
  let nested = "";
  const work = () => join(tmp, "exports");
  beforeAll(() => {
    repo = join(tmp, "repo");
    [flat, nested] = seedRepo(repo);
  });

  test("a ref: the catalog of that commit places the plugin, and the export writes nothing to the repository", () => {
    const before = gitState(repo);
    const next = resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", repo, join(work(), "new"));
    const old = resolve({ kind: "ref", ref: flat }, "pier-notes", repo, join(work(), "old"));
    expect([next.commit, next.folder, old.commit, old.folder]).toEqual([nested, join(work(), "new/plugins/pier-notes"), flat, join(work(), "old")]);
    expect([readFileSync(join(next.folder, "skills/tally/SKILL.md"), "utf8"), readFileSync(join(old.folder, "skills/tally/SKILL.md"), "utf8")])
      .toEqual(["# tally: nested\n", "# tally: flat\n"]);
    expect([readdirSync(join(work(), "new")), readdirSync(join(work(), "new/plugins"))]).toEqual([["plugins"], ["pier-notes"]]);
    expect(() => resolve({ kind: "ref", ref: "HEAD" }, "gull-kit", repo, join(work(), "x1"))).toThrow("it lists: other-kit, pier-notes");
    expect(() => resolve({ kind: "ref", ref: "no-such-ref" }, "pier-notes", repo, join(work(), "x2"))).toThrow("No commit");
    expect(() => resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", null, join(work(), "x3"))).toThrow("ATLAS_COMPOUND_REPO");
    expect(git(repo, "worktree", "list", "--porcelain").split("worktree ").length - 1).toBe(1);
    expect(gitState(repo)).toBe(before);
    expect(recorded(next)).toEqual({ kind: "ref", ref: "HEAD", commit: nested });
    expect(resolve({ kind: "none" }, "pier-notes", null, work()).folder).toBeNull();
  });

  test("a folder: a copy, with the commit it stands on and whether it has uncommitted changes", () => {
    const folder = join(repo, "plugins/pier-notes");
    const here = resolve({ kind: "path", path: folder }, "pier-notes", null, join(work(), "p1"));
    expect([here.folder, here.path, here.commit, here.dirty]).toEqual([join(work(), "p1"), folder, nested, false]);
    utimesSync(join(folder, "skills/tally/SKILL.md"), 1, 1);
    const before = gitState(repo);
    expect(resolve({ kind: "path", path: folder }, "pier-notes", null, join(work(), "p2")).dirty).toBe(false);
    writeFileSync(join(folder, "skills/tally/SKILL.md"), "# tally: edited\n");
    expect(resolve({ kind: "path", path: folder }, "pier-notes", null, join(work(), "p3")).dirty).toBe(true);
    expect(gitState(repo)).toBe(before);
    expect(() => resolve({ kind: "path", path: folder }, "pier-notes", null, join(work(), "p3"))).toThrow("Could not copy");
    expect(() => resolve({ kind: "path", path: join(tmp, "nowhere") }, "pier-notes", null, work())).toThrow("No plugin folder");
    const single = join(tmp, "single-kit");
    file(single, ".claude-plugin/plugin.json", JSON.stringify({ name: "one-knot" }));
    expect(() => resolve({ kind: "path", path: single }, "pier-notes", null, join(work(), "named"))).toThrow("holds the plugin one-knot");
    const loose = join(tmp, "loose-plugin");
    file(loose, "skills/tally/SKILL.md", "# tally\n");
    const plain = resolve({ kind: "path", path: loose }, "pier-notes", null, join(work(), "l1"));
    expect([plain.commit, plain.dirty]).toEqual([null, null]);
  });

  test("a bare repository works as the checkout", () => {
    const bare = join(tmp, "bare.git");
    spawnSync("git", ["clone", "-q", "--bare", repo, bare]);
    expect([checkout(repo), checkout(bare)]).toEqual([repo, bare]);
    expect(resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", checkout(bare), join(work(), "from-bare")).commit).toBe(nested);
    expect(() => checkout(join(tmp, "home"))).toThrow("not a git repository");
  });

  test("a ref whose plugin holds a link inside its own folder", () => {
    const linked = join(tmp, "linked-repo");
    file(linked, ".claude-plugin/plugin.json", JSON.stringify({ name: "pier-notes" }));
    file(linked, "skills/tally/SKILL.md", "# tally\n");
    symlinkSync("tally/SKILL.md", join(linked, "skills/inner.md"));
    git(linked, "init", "-q");
    git(linked, "add", "-A");
    const object = `tree ${git(linked, "write-tree")}\nauthor F <f@example.invalid> 2 +0000\ncommitter F <f@example.invalid> 2 +0000\n\ninner\n`;
    git(linked, "update-ref", "HEAD", spawnSync("git", ["-C", linked, "hash-object", "-t", "commit", "-w", "--stdin"], { input: object, encoding: "utf8" }).stdout.trim());
    const found = resolve({ kind: "ref", ref: "HEAD" }, "pier-notes", linked, join(work(), "linked"));
    expect(readFileSync(join(found.folder, "skills/inner.md"), "utf8")).toBe("# tally\n");
  });

  test("the installed copy: the user scope wins, one id needs no name, and a list with no usable path is an error", () => {
    const cache = join(tmp, "home/.claude/plugins/cache/harbor-market/pier-notes");
    for (const version of ["1.0.0", "1.1.0"]) file(join(cache, version), "skills/tally/SKILL.md", "# tally\n");
    const listed = { version: 2, plugins: {
      "pier-notes@harbor-market": [{ scope: "project", installPath: join(cache, "1.0.0"), version: "1.0.0", lastUpdated: "2030-01-02" },
        { scope: "user", installPath: join(cache, "1.1.0"), version: "1.1.0", gitCommitSha: "c".repeat(40), lastUpdated: "2030-01-01" }],
      "pier-notes@side-market": [{ scope: "project", installPath: join(cache, "1.0.0"), version: "1.0.0" }],
      "pier-notes-extra@harbor-market": [{ scope: "user", installPath: join(cache, "1.0.0") }],
      "other-kit@harbor-market": [{ scope: "user", installPath: join(tmp, "gone") }] } };
    const listing = join(tmp, "home/.claude/plugins/installed_plugins.json");
    writeFileSync(listing, JSON.stringify(listed));
    try {
      expect(Object.keys(installed("pier-notes")).sort()).toEqual(["pier-notes@harbor-market", "pier-notes@side-market"]);
      expect(() => resolve({ kind: "installed", id: null }, "pier-notes", null, work())).toThrow("installed:<name>@<marketplace>");
      const live = resolve({ kind: "installed", id: "pier-notes@harbor-market" }, "pier-notes", null, join(work(), "i1"));
      expect([live.folder, live.path, live.commit, live.plugin_version]).toEqual([join(work(), "i1"), join(cache, "1.1.0"), "c".repeat(40), "1.1.0"]);
      expect(resolve({ kind: "installed", id: null }, "pier-notes-extra", null, join(work(), "i2")).id).toBe("pier-notes-extra@harbor-market");
      expect(() => resolve({ kind: "installed", id: null }, "other-kit", null, work())).toThrow("not at");
      for (const bad of ["", "relative/1.1.0", null]) {
        const entry = bad === null ? { scope: "user" } : { scope: "user", installPath: bad };
        writeFileSync(listing, JSON.stringify({ ...listed, plugins: { ...listed.plugins, "gull-kit@harbor-market": [entry] } }));
        expect(() => resolve({ kind: "installed", id: null }, "gull-kit", null, join(work(), "never"))).toThrow("no absolute install path");
      }
      writeFileSync(listing, JSON.stringify(listed));
      expect(() => resolve({ kind: "installed", id: null }, "gull-kit", null, work())).toThrow("found none");
    } finally {
      rmSync(listing);
    }
  });

  test("links into local data, the results, a hidden path or the cases file are never followed into the copy", () => {
    const loose = join(tmp, "loose-plugin");
    file(loose, "lib/shared/SKILL.md", "# shared\n");
    file(loose, ".local/evals/run/cases.json", "{}");
    symlinkSync(join(loose, ".local/evals"), join(loose, "examples"));
    file(loose, "results/run/answer.md", "gold");
    symlinkSync(join(loose, "results"), join(loose, "notes"));
    const hidden = join(tmp, "hidden-keys");
    mkdirSync(hidden);
    symlinkSync(hidden, join(loose, "keys"));
    file(loose, "sub/.local/answers/gold.md", "gold");
    symlinkSync(join(loose, "sub/.local/answers"), join(loose, "alias"));
    file(loose, "cases.json", "{}");
    const staged = stage(loose, join(work(), "l6"), [join(loose, "results"), hidden, join(loose, "cases.json")]);
    expect([readdirSync(staged).sort(), readdirSync(join(staged, "sub"))]).toEqual([["lib", "skills", "sub"], []]);
    const below = join(tmp, "box/.local/plugins/pier-notes");
    file(below, "skills/tally/SKILL.md", "# tally\n");
    expect(readdirSync(stage(below, join(work(), "l6b"))).sort()).toEqual(["skills"]);
  });
});

describe("copies of a skill outside the version", () => {
  test("user-scope folders, the folders Grok walks and the ones Antigravity reads", () => {
    const home = join(tmp, "home");
    expect(userCopies(["tally", "knot"])).toEqual([]);
    for (const rel of [".agents/skills/tally", ".claude/skills/knot"]) mkdirSync(join(home, rel), { recursive: true });
    expect(userCopies(["tally", "knot"])).toEqual([{ folder: "~/.claude/skills", skills: ["knot"] }, { folder: "~/.agents/skills", skills: ["tally"] }]);
    rmSync(join(home, ".agents"), { recursive: true });
    rmSync(join(home, ".claude/skills"), { recursive: true });
    for (const rel of [".cursor/skills/tally", "team/group/knot", "one/berth-log"]) file(home, `${rel}/SKILL.md`, "# a copy\n");
    const roots = grokRoots('[skills]\npaths = ["~/team", "~/one/berth-log/SKILL.md", "~/none"]\n');
    expect(userCopies(["tally", "knot", "berth-log"], roots)).toEqual([{ folder: "~/.cursor/skills", skills: ["tally"] },
      { folder: "~/team", skills: ["knot"] }, { folder: "~/one/berth-log/SKILL.md", skills: ["berth-log"] }]);
    expect(userCopies(["tally", "knot", "berth-log"])).toEqual([]);
    for (const rel of [".gemini/config/skills/tally", ".gemini/antigravity-cli/skills/knot", ".gemini/config/plugins/pier-notes/skills/berth-log"]) {
      file(home, `${rel}/SKILL.md`, "# a copy\n");
    }
    expect(userCopies(["tally", "knot", "berth-log"], antigravityRoots())).toEqual([{ folder: "~/.gemini/config/skills", skills: ["tally"] },
      { folder: "~/.gemini/antigravity-cli/skills", skills: ["knot"] }, { folder: "~/.gemini/config/plugins", skills: ["berth-log"] }]);
  });
});
