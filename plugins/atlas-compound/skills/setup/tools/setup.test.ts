// Checks for config.ts and copies.ts, in a scratch folder with a scratch config, home and state folder:
// the real config, the real checkouts and the network are never touched. Every name and id is invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync,
  unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import * as cc from "./config.ts";

type Json = Record<string, any>;

const HERE = import.meta.dir;
const PLUGIN = resolve(HERE, "..", "..", "..");
const TOOL = join(HERE, "config.ts");
const BUN = process.execPath;
const PATH = `${dirname(BUN)}:/usr/bin:/bin`;
const NO_BUN_PATH = "/usr/bin:/bin";
// Where config.ts looks for Bun besides PATH and ~/.bun/bin: with Bun there, no machine is without it.
const SYSTEM_BUN = ["/usr/bin", "/bin", "/opt/homebrew/bin", "/usr/local/bin"].some((d) => existsSync(join(d, "bun")));
const TIMEOUT = 30_000;

const TMP = realpathSync(mkdtempSync(join(tmpdir(), "setup-test-")));
const CFG = join(TMP, "atlas.env");
const HOME = join(TMP, "home");
const STATE = join(TMP, "state");
const REPOS_ROOT = join(STATE, "atlas", "compound", "repos");
// The scratch environment of this process and of every tool it starts.
const BASE: Record<string, string> = {
  HOME, XDG_STATE_HOME: STATE, XDG_CACHE_HOME: join(TMP, "cache"), XDG_CONFIG_HOME: join(TMP, "xdg"), ATLAS_CONFIG: CFG,
};
const OUTSIDE = (name: string) => name.startsWith("ATLAS_") || ["CLAUDE_CONFIG_DIR", "CLAUDE_PROJECT_DIR", "CODEX_HOME"].includes(name)
  || (cc.GIT_PLACE as readonly string[]).includes(name);
const saved = { ...process.env };

beforeAll(() => {
  for (const name of Object.keys(process.env)) if (OUTSIDE(name)) delete process.env[name];
  Object.assign(process.env, BASE);
  mkdirSync(HOME);
});
afterAll(() => {
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
  rmSync(TMP, { recursive: true, force: true });
});

// Run body with some variables of this process set (undefined: removed), then put them back.
function withEnv<T>(vars: Record<string, string | undefined>, body: () => T): T {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (values: Record<string, string | undefined>) => Object.entries(values).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  put(vars);
  try {
    return body();
  } finally {
    put(before);
  }
}

function childEnv(more: Record<string, string | undefined> = {}): Record<string, string> {
  const all: Record<string, string | undefined> = { PATH, ...BASE, ...more };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined));
}

// A tool as the skills run it.
function tool(script: string, args: string[], { env = {} as Record<string, string | undefined>, cwd = TMP } = {}) {
  const done = spawnSync(BUN, ["--no-env-file", "--config=/dev/null", script, ...args], { env: childEnv(env), cwd, encoding: "utf8", timeout: TIMEOUT });
  return { code: done.status, out: done.stdout, err: done.stderr };
}
const run = (...args: string[]) => tool(TOOL, args);
const runWith = (env: Record<string, string | undefined>, ...args: string[]) => tool(TOOL, args, { env });
const shown = (env: Record<string, string | undefined> = {}): Json => JSON.parse(runWith(env, "show").out);

// git in a scratch checkout, never the caller's repository (a git hook sets GIT_DIR).
function git(folder: string, ...args: string[]): string {
  const done = spawnSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
    { env: cc.gitEnv(), encoding: "utf8", timeout: TIMEOUT });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout;
}

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const mode = (path: string) => statSync(path).mode & 0o777;
const read = (path: string) => readFileSync(path, "utf8");
const readJson = (path: string): Json => JSON.parse(read(path));

// The checkouts most sections use: a marketplace with a linked worktree, a repository that is one
// plugin, a twin of it with the same folder name, and a marketplace no config line names.
const market = join(TMP, "market");
const worktree = join(TMP, "market-wt");
const single = join(TMP, "single");
const twin = join(TMP, "twin", "single");
const loose = join(TMP, "loose");
const local = join(market, ".compound", ".local");
const CHECKOUTS = `ATLAS_COMPOUND_REPO=${worktree}\nATLAS_COMPOUND_REPO=${single}\nATLAS_COMPOUND_REPO=${TMP}/missing\nATLAS_COMPOUND_REPO=${market}\n`;

beforeAll(() => {
  write(join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "m", plugins: [
    { name: "alpha", source: "./plugins/alpha" }, { name: "beta", source: "./beta-plugin" },
    { name: "atlas-compound", source: "./plugins/atlas-compound" },
    { name: "remote", source: { source: "github", repo: "o/r" } }, { name: "outside", source: "../elsewhere" },
    { name: "gone", source: "./plugins/gone" }, { name: "../odd", source: "./beta-plugin" }, "not an entry"] }));
  write(join(market, ".gitignore"), ".local/\n");
  for (const empty of ["plugins/alpha/.claude-plugin", "beta-plugin", "plugins/atlas-compound"]) write(join(market, empty, ".keep"), "");
  git(market, "init", "-q", "-b", "main");
  git(market, "remote", "add", "origin", "git@github.com:example-owner/market.git");
  git(market, "add", "-A");
  git(market, "commit", "-q", "-m", "init");
  git(market, "worktree", "add", "-q", "-b", "side", worktree);
  write(join(single, ".claude-plugin", "plugin.json"), '{"name": "gamma", "version": "0.0.1"}');
  git(single, "init", "-q", "-b", "main");
  git(single, "remote", "add", "origin", "https://github.com/example-owner/gamma");
  write(join(twin, ".claude-plugin", "plugin.json"), '{"name": "gamma"}');
  git(twin, "init", "-q", "-b", "main");
  write(join(loose, ".claude-plugin", "marketplace.json"), '{"plugins": [{"name": "delta", "source": "./delta"}]}');
  mkdirSync(join(loose, "delta"));
  git(loose, "init", "-q", "-b", "main");
}, 60_000);

describe("the config file", () => {
  test("reading: loose forms, the last line wins, repeated keys, quotes, ~/; an exported variable wins for a reader of the environment", () => {
    expect([cc.readKey("ATLAS_MACHINE"), cc.readKeys("ATLAS_COMPOUND_REPO")]).toEqual([undefined, []]);
    writeFileSync(CFG, "# comment\nATLAS_BRAIN_PATH=/b\n  export ATLAS_MACHINE = 'box-a'\nATLAS_MACHINE=\"box-b\"\n"
      + "ATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/two\nATLAS_COMPOUND_REPOSITORY=/no\nATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=\n");
    expect([cc.readKey("ATLAS_MACHINE"), cc.readKeys("ATLAS_MACHINE"), cc.readKeys("ATLAS_COMPOUND_REPO"), cc.readKey("ATLAS_COMPOUND_LOG")])
      .toEqual(["box-b", ["box-a", "box-b"], [join(HOME, "one"), "/two"], undefined]);
    withEnv({ ATLAS_MACHINE: "from-env" }, () => expect([cc.readKey("ATLAS_MACHINE"), cc.readKey("ATLAS_MACHINE", false)]).toEqual(["from-env", "box-b"]));
  });

  test("refused: a bad key name, a folder as the file, even with an exported value, a relative ATLAS_CONFIG", () => {
    expect(() => cc.readKey("bad key")).toThrow("not a config key");
    const blocked = join(TMP, "blocked");
    mkdirSync(blocked);
    withEnv({ ATLAS_MACHINE: "from-env" }, () => expect(() => cc.readKey("ATLAS_MACHINE", true, blocked)).toThrow(cc.ConfigError));
    withEnv({ ATLAS_CONFIG: "atlas.env" }, () => expect(() => cc.readKey("ATLAS_MACHINE")).toThrow(cc.ConfigError));
  });

  test("set replaces a key's lines by one and keeps its export, add appends once, remove takes one value; the mode stays", () => {
    writeFileSync(CFG, "# comment\nexport ATLAS_MACHINE=box-a\nATLAS_MACHINE=box-b\nATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/two\n");
    chmodSync(CFG, 0o640);
    cc.writeKey("ATLAS_MACHINE", "box-c");
    cc.writeKey("ATLAS_COMPOUND_REPO", "/three", true);
    cc.writeKey("ATLAS_COMPOUND_REPO", "/three", true);
    expect(cc.removeKey("ATLAS_COMPOUND_REPO", "/two")).toBe(1);
    expect([read(CFG), mode(CFG), readdirSync(TMP).filter((n) => n.startsWith(".atlas.env"))])
      .toEqual(["# comment\nexport ATLAS_MACHINE=box-c\nATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/three\n", 0o640, []]);
    expect(() => cc.writeKey("ATLAS_MACHINE", "a\nb")).toThrow();
    chmodSync(CFG, 0o600);
  });

  test("set and unset write through a link to the config; a new config file is private", () => {
    const target = write(join(TMP, "synced", "atlas.env"), "ATLAS_MACHINE=box-l\n");
    const link = join(TMP, "link.env");
    symlinkSync(target, link);
    cc.writeKey("ATLAS_MACHINE", "box-k", false, link);
    cc.writeKey("ATLAS_COMPOUND_REPO", "/x", true, link);
    cc.removeKey("ATLAS_COMPOUND_REPO", undefined, link);
    expect([lstatSync(link).isSymbolicLink(), read(target)]).toEqual([true, "ATLAS_MACHINE=box-k\n"]);
    const fresh = join(TMP, "new", "atlas.env");
    cc.writeKey("ATLAS_MACHINE", "box-d", false, fresh);
    expect([read(fresh), mode(fresh)]).toEqual(["ATLAS_MACHINE=box-d\n", 0o600]);
  });
});

describe("the machine tag", () => {
  const kept = join(STATE, "atlas", "compound", cc.MACHINE_ID);

  test("configured, or refused when it is not a path segment; else a random tag, made when first needed, kept private", () => {
    writeFileSync(CFG, "ATLAS_MACHINE=Bad/Name\n");
    expect(() => cc.machine()).toThrow(cc.ConfigError);
    writeFileSync(CFG, "");
    expect([existsSync(kept), cc.machineIfMade()]).toEqual([false, null]);
    const tag = cc.machine();
    expect([/^machine-[0-9a-f]{8}$/.test(tag), read(kept), mode(kept), cc.machine(), cc.machineIfMade()]).toEqual([true, `${tag}\n`, 0o600, tag, tag]);
    expect(readdirSync(dirname(kept)).filter((n) => n.startsWith(`.${cc.MACHINE_ID}`))).toEqual([]);
    unlinkSync(kept);
  });

  test("eight processes making the tag at once agree on one", async () => {
    const crowd = join(TMP, "crowd");
    const script = `import { machine } from ${JSON.stringify(TOOL)}; console.log(machine())`;
    const env = childEnv({ XDG_STATE_HOME: crowd, ATLAS_CONFIG: join(TMP, "none.env") });
    const procs = Array.from({ length: 8 }, () => Bun.spawn([BUN, "--no-env-file", "--config=/dev/null", "-e", script],
      { env, cwd: TMP, stdout: "pipe", stderr: "pipe" }));
    try {
      const tags = new Set(await Promise.all(procs.map(async (p) => (await new Response(p.stdout).text()).trim())));
      expect([...tags]).toEqual([read(join(crowd, "atlas", "compound", cc.MACHINE_ID)).trim()]);
    } finally {
      for (const p of procs) p.kill();
    }
  }, 60_000);

  test("show writes nothing in an empty home: the tag shows as not made yet", () => {
    const home = join(TMP, "empty-home");
    mkdirSync(home);
    const done = runWith({ HOME: home, XDG_STATE_HOME: undefined, XDG_CONFIG_HOME: undefined, ATLAS_CONFIG: undefined, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, "show");
    const data = JSON.parse(done.out);
    expect([done.code, data.machine, data.machine_from, data.config_exists, readdirSync(home)])
      .toEqual([0, null, "machine-id (made on the first write)", false, []]);
  });
});

describe("plugin sources", () => {
  test("a worktree resolves to its main checkout; missing folders and repeats drop; local sources that exist, nothing else", () => {
    writeFileSync(CFG, CHECKOUTS);
    expect(cc.repos()).toEqual([market, single]);
    const found = cc.plugins();
    expect([[...found.keys()].sort(), found.get("alpha"), found.get("gamma"), cc.pluginSource("nope")])
      .toEqual([["alpha", "atlas-compound", "beta", "gamma"], [join(market, "plugins", "alpha"), market], [single, single], undefined]);
    const alias = join(TMP, "market-alias");
    symlinkSync(market, alias);
    expect([...cc.catalog(alias).keys()].sort()).toEqual(["alpha", "atlas-compound", "beta"]);
    const broken = write(join(TMP, "broken", ".claude-plugin", "marketplace.json"), "{ not json");
    expect([cc.catalog(dirname(dirname(broken))).size, cc.catalogState(dirname(dirname(broken))), cc.catalogState(market), cc.catalogState(TMP)])
      .toEqual([0, "invalid", "ok", "missing"]);
  });

  test("a name two checkouts list is ambiguous, and both are returned", () => {
    writeFileSync(CFG, CHECKOUTS);
    const fork = join(TMP, "fork");
    write(join(fork, ".claude-plugin", "plugin.json"), '{"name": "gamma"}');
    cc.writeKey("ATLAS_COMPOUND_REPO", fork, true);
    expect([cc.pluginMatches("gamma"), cc.pluginMatches("nope")]).toEqual([[[single, single], [fork, fork]], []]);
  });

  test("the GitHub remote is the url origin names, never where an insteadOf rule or a hook's GIT_DIR sends it", () => {
    expect([cc.githubRepo(market), cc.githubRepo(single), cc.githubRepo(TMP)]).toEqual(["example-owner/market", "example-owner/gamma", undefined]);
    git(market, "config", "url.git@github.com:someone-else/fork.git.insteadOf", "git@github.com:example-owner/market.git");
    withEnv({ GIT_DIR: join(single, ".git"), GIT_INDEX_FILE: join(TMP, "other-index") }, () => {
      expect([cc.mainCheckout(worktree), cc.githubRepo(market), "GIT_DIR" in cc.gitEnv()]).toEqual([market, "example-owner/market", false]);
    });
    git(market, "config", "--remove-section", "url.git@github.com:someone-else/fork.git");
  });

  test.each([
    ["git@github.com:o/r.git", "o/r"], ["https://github.com/o/r.git/", "o/r"], ["ssh://git@ssh.github.com:443/o/r", "o/r"],
    ["https://user:invented-pass@github.com/o/r.git", "o/r"], ["git@github.com-work:o/r.git", "o/r"],
    ["https://github.com-work/o/r", undefined], ["https://github.com/o/r?token=invented", undefined],
    ["https://github.example.org/o/r", undefined], ["git@github.com:o/r/extra", undefined], ["", undefined],
  ])("the slug of remote %p is %p", (url, want) => {
    expect(cc.githubSlug(url)).toBe(want);
  });
});

describe("private folders", () => {
  test("a configured checkout's private folder is .compound/.local/, sealed with a one-line .gitignore, and git sees nothing of it", () => {
    writeFileSync(CFG, CHECKOUTS);
    writeFileSync(join(market, ".gitignore"), ""); // no rule of the checkout's own keeps .local out of git here
    const entries = cc.privateDir(market, "alpha", ["feedback", "box-a"]);
    write(join(entries, "2030-01-01-entry-ab12.md"), "private words\n");
    git(market, "add", "-A");
    expect([entries, read(join(local, ".gitignore")), cc.prepareLocal(market), mode(local), git(market, "diff", "--cached", "--name-only", "--", ".compound")])
      .toEqual([join(local, "alpha", "feedback", "box-a"), cc.LOCAL_IGNORE, "present", 0o700, ""]);
    expect(cc.privateDir(market, null, ["feedback"], false)).toBe(join(local, cc.WHOLE_CHECKOUT, "feedback"));
    for (const bad of ["../up", "a/b", ""]) expect(() => cc.privateDir(single, "gamma", ["evals", bad])).toThrow();
    for (const bad of ["../up", "_repo"]) expect(() => cc.privateDir(single, bad, ["evals"])).toThrow();
    git(market, "reset", "-q");
    writeFileSync(join(market, ".gitignore"), ".local/\n");
  }, 30_000);

  test("the state folder instead for a checkout whose root is a plugin or that no config line names; an earlier entry is still found", () => {
    writeFileSync(CFG, CHECKOUTS);
    const base = dirname(dirname(cc.privateDir(single, "gamma", ["evals"])));
    expect([dirname(base), /^single-[0-9a-f]{8}$/.test(basename(base)), existsSync(join(single, ".compound")), mode(base)]).toEqual([REPOS_ROOT, true, false, 0o700]);
    expect(dirname(cc.privateDir(twin, "gamma", [], false))).not.toBe(base);
    const early = cc.privateDir(loose, "delta", ["feedback", "box-e"]);
    expect(early.startsWith(REPOS_ROOT)).toBe(true);
    cc.writeKey("ATLAS_COMPOUND_REPO", loose, true);
    const later = cc.privateDir(loose, "delta", ["feedback", "box-e"]);
    expect([later, cc.privateDirs(loose, "delta", ["feedback", "box-e"])]).toEqual([join(loose, ".compound", ".local", "delta", "feedback", "box-e"), [later, early]]);
    expect(cc.evalRoots().some(([plugin, folder]) => plugin === "gamma" && folder === join(base, "gamma", "evals"))).toBe(true);
  });

  test("the committed .compound/ holds the setup template's README, made once and never overwritten", () => {
    const readme = join(market, "plugins", "alpha", ".compound", "README.md");
    expect([cc.prepareCompound(dirname(dirname(readme))), read(readme)]).toEqual(["created", read(join(HERE, "..", "templates", "compound-readme.md"))]);
    writeFileSync(readme, "# Ours\n");
    expect([cc.prepareCompound(dirname(dirname(readme))), read(readme)]).toEqual(["present", "# Ours\n"]);
    rmSync(dirname(readme), { recursive: true });
  });

  test("the data folder: the state folder, else an absolute override that git ignores", () => {
    writeFileSync(CFG, "");
    expect([cc.dataDir(true, undefined, false), cc.dataSource()[1]]).toEqual([join(STATE, "atlas", "compound"), "state folder"]);
    cc.writeKey("ATLAS_COMPOUND_DATA", join(TMP, "elsewhere"));
    expect([cc.dataDir(), cc.logRoot()]).toEqual([join(TMP, "elsewhere"), join(TMP, "elsewhere")]);
    cc.writeKey("ATLAS_COMPOUND_DATA", "relative/path");
    expect(() => cc.dataDir()).toThrow(cc.ConfigError);
    expect(() => cc.ensureIgnored(join(single, ".local"))).toThrow(cc.ConfigError);
    cc.ensureIgnored(join(market, ".local", "data"));
    cc.ensureIgnored(join(TMP, "outside"));
    expect(cc.safeName("a b/c:d")).toBe("a-b-c-d");
  });
});

describe("the command line", () => {
  test("set, get, unset and show, with each key's check before anything is written", () => {
    writeFileSync(CFG, `ATLAS_COMPOUND_REPO=${market}\n`);
    expect([run("set", "ATLAS_MACHINE", "box-e").code, run("get", "ATLAS_MACHINE").out, run("set", "ATLAS_MACHINE", "Not Valid").code]).toEqual([0, "box-e\n", 1]);
    mkdirSync(join(single, "loose"));
    expect([run("set", "ATLAS_COMPOUND_DATA", join(single, "loose")).code, run("set", "ATLAS_COMPOUND_DATA", "relative").code]).toEqual([1, 1]);
    expect([run("set", "ATLAS_COMPOUND_DATA", join(market, ".local", "data")).code, run("set", "ATLAS_COMPOUND_LOG", "1").code, shown().log]).toEqual([0, 0, true]);
    const repeated = run("set", "ATLAS_COMPOUND_REPO", loose);
    expect([repeated.code, repeated.err.includes("--add"), run("set", "ATLAS_COMPOUND_REPO", loose, "--add").code, run("unset", "ATLAS_COMPOUND_REPO", market).out])
      .toEqual([1, true, 0, "1\n"]);
    expect([run("unset", "ATLAS_COMPOUND_LOG").code, shown({ ATLAS_COMPOUND_LOG: "1" }).log]).toEqual([0, false]); // the log as the hook sees it
    const plain = shown({ ATLAS_MACHINE: "box-x" });
    expect([plain.machine, plain.machine_from, plain.repos.map((r: Json) => r.path), run("nonsense").code]).toEqual(["box-e", "ATLAS_MACHINE", [loose], 2]);
  }, 60_000);

  test("the log is turned on with Bun only in ~/.bun/bin", () => {
    writeFileSync(CFG, "");
    const home = join(TMP, "bun-home");
    mkdirSync(join(home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(home, ".bun", "bin", "bun"));
    expect([runWith({ PATH: NO_BUN_PATH, HOME: home }, "set", "ATLAS_COMPOUND_LOG", "1").code, run("get", "ATLAS_COMPOUND_LOG").out]).toEqual([0, "1\n"]);
  });

  test.skipIf(SYSTEM_BUN)("the log is refused in one line without Bun, and nothing is written", () => {
    writeFileSync(CFG, "");
    const none = runWith({ PATH: NO_BUN_PATH, HOME: join(TMP, "no-bun-home") }, "set", "ATLAS_COMPOUND_LOG", "1");
    expect([none.code, none.err.trim().split("\n").length, none.err.includes("bun.sh"), read(CFG)]).toEqual([1, 1, true, ""]);
  });
});

describe("the status line and the copies of the plugin", () => {
  const claudeDir = join(TMP, "claude-config");
  const settings = join(claudeDir, "settings.json");
  const script = join(PLUGIN, "scripts", "statusline.sh");
  const env = { CLAUDE_CONFIG_DIR: claudeDir };
  const line = (...args: string[]) => runWith(env, "statusline", ...args);
  const alone = join(TMP, "skills-alone", "skills", "setup", "tools", "config.ts"); // skills installed alone, no plugin around them
  beforeAll(() => {
    for (const name of ["config.ts", "copies.ts"]) write(join(dirname(alone), name), read(join(HERE, name)));
  });

  test("Claude Code's: set and removed in its own key, an older copy's replaced, never another line; refused for skills alone", () => {
    const ours = { type: "command", command: `"${script}"` };
    expect([line("on").code, readJson(settings), mode(settings)]).toEqual([0, { statusLine: ours }, 0o600]);
    writeFileSync(settings, JSON.stringify({ model: "x", statusLine: { type: "command", command: '"/old/cache/atlas-compound/0.9.0/scripts/statusline.sh"' } }));
    expect([line("on").code, readJson(settings), line("on").out.startsWith("unchanged")]).toEqual([0, { model: "x", statusLine: ours }, true]);
    expect([line("off").code, readJson(settings)]).toEqual([0, { model: "x" }]);
    for (const other of [JSON.stringify({ statusLine: { type: "command", command: "~/bin/my-line.sh" } }), "{not json"]) {
      writeFileSync(settings, other);
      expect([line("on").code, line("off").code, read(settings)]).toEqual([1, 1, other]);
    }
    rmSync(settings);
    const done = tool(alone, ["statusline", "on"], { env });
    expect([done.code, done.err.includes("No status line script"), readdirSync(claudeDir)]).toEqual([1, true, []]);
  }, 30_000);

  test("Antigravity's: its own settings file, with `enabled`, never another line; Claude Code's untouched", () => {
    const agy = join(HOME, ".gemini", "antigravity-cli", "settings.json");
    const ours = { type: "command", command: `"${script}"`, enabled: true };
    expect([line("on", "antigravity").code, readJson(agy), existsSync(settings)]).toEqual([0, { statusLine: ours }, false]);
    expect([line("off", "antigravity").code, readJson(agy)]).toEqual([0, {}]);
    const foreign = JSON.stringify({ statusLine: { type: "command", command: "~/bin/agy-line.sh", enabled: true } });
    writeFileSync(agy, foreign);
    expect([line("on", "antigravity").code, read(agy), line("on", "codex").code]).toEqual([1, foreign, 2]);
  }, 30_000);

  describe("two enabled copies in one agent", () => {
    const mine = readJson(join(PLUGIN, ".claude-plugin", "plugin.json")).version as string;
    const me = realpathSync(PLUGIN);
    const newer = join(TMP, "copies", "newer");
    const none = { copies: {}, warning: null };
    const copiesOf = (more: Record<string, string> = {}, at = TOOL, cwd = TMP) => tool(at, ["copies"], { env: { ...env, ...more }, cwd });
    beforeAll(() => write(join(newer, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "atlas-compound", version: "99.0.0" })));

    test("Claude Code: listed with a warning that it runs one by load order; a copy switched off does not count", () => {
      write(join(claudeDir, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: {
        "atlas-compound@m0": [{ scope: "user", installPath: me }], "atlas-compound@m1": [{ scope: "user", installPath: newer }] } }));
      const enable = (m1: boolean) => writeFileSync(settings, JSON.stringify({ enabledPlugins: { "atlas-compound@m0": true, "atlas-compound@m1": m1 } }));
      enable(true);
      const listed = JSON.parse(copiesOf().out);
      expect([listed.copies.claude.map((c: Json) => c.version).sort(), Object.keys(listed.copies), listed.warning.includes("load order")])
        .toEqual([[mine, "99.0.0"].sort(), ["claude"], true]);
      expect(JSON.parse(copiesOf({}, alone).out)).toEqual(none); // skills alone have no hook to compare
      enable(false);
      expect(JSON.parse(copiesOf().out)).toEqual(none);
    }, 30_000);

    test("Codex: both marketplaces are listed, with the newest cached version of each, and the warning says twice", () => {
      const codex = join(TMP, "codex-home");
      for (const [market, version] of [["m1", "1.0.0"], ["m1", "1.10.0"], ["m2", "1.2.0"]]) cpSync(newer, join(codex, "plugins", "cache", market, "atlas-compound", version), { recursive: true });
      write(join(codex, "config.toml"), '[plugins."atlas-compound@m1"]\nenabled = true\n[plugins."atlas-compound@m2"]\nenabled = true\n');
      const listed = JSON.parse(copiesOf({ CODEX_HOME: codex }).out);
      expect([listed.copies.codex.map((c: Json) => basename(c.path)).sort(), listed.warning.includes("logged twice")]).toEqual([["1.10.0", "1.2.0"], true]);
    }, 30_000);

    test("Antigravity: `agy plugin list --json` says which copies are on; with no answer, every copy is listed and the warning says so", () => {
      const userCopy = join(HOME, ".gemini", "config", "plugins", "atlas-compound");
      const workspace = join(TMP, "agy-work");
      for (const folder of [userCopy, join(workspace, ".agents", "plugins", "atlas-compound")]) cpSync(newer, folder, { recursive: true });
      const fake = write(join(TMP, "agy-bin", "agy"), '#!/bin/sh\n[ "$*" = "plugin list --json" ] || exit 2\nexec cat "$AGY_LIST"\n');
      chmodSync(fake, 0o755);
      const listing = join(TMP, "agy-list.json");
      const agyCopiesOf = (on: boolean | undefined) => {
        writeFileSync(listing, JSON.stringify([{ name: "atlas-compound", enabled: on, path: userCopy }]));
        const found = JSON.parse(copiesOf({ PATH: on === undefined ? NO_BUN_PATH : `${dirname(fake)}:${PATH}`, AGY_LIST: listing }, TOOL, workspace).out);
        return [(found.copies.antigravity ?? []).length, /logged twice/.test(found.warning), /did not answer/.test(found.warning)];
      };
      expect([agyCopiesOf(false), agyCopiesOf(true), agyCopiesOf(undefined)]).toEqual([[0, false, false], [2, true, false], [2, true, true]]);
    }, 30_000);
  });
});
