// Version specs, the copy a run gives the agents and its hash, the skills a plugin holds, and the
// installed copies a run switches off. Throwaway folders only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { claudeSettings, isolation } from "./agents.ts";
import { codexIds, disabledIds, installed, parseSpecs, skills, stage, treeDigest } from "./versions.ts";

let tmp = "";
const saved = { ...process.env };
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-versions-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
  mkdirSync(join(tmp, "home"));
  Object.assign(process.env, { HOME: join(tmp, "home"), XDG_CONFIG_HOME: join(tmp, "config"), ATLAS_CONFIG: join(tmp, "atlas.env") });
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
