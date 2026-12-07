// Checks for config.ts and copies.ts: `bun test skills/setup` from the plugin's folder.
//
// Everything runs in a scratch folder with a scratch config, home and state folder: the real config,
// the real checkouts and the network are never touched. Every name and id is invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync,
  symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import * as cc from "./config.ts";
import { agyCopies, claudeCopies, codexCopies, versionCompare } from "./copies.ts";

type Json = Record<string, any>;

const HERE = import.meta.dir;
const PLUGIN = resolve(HERE, "..", "..", "..");
const TOOL = join(HERE, "config.ts");
const BUN = process.execPath;
const PATH = `${dirname(BUN)}:/usr/bin:/bin`;
const NO_BUN_PATH = "/usr/bin:/bin";
// Where config.ts and log-hook.sh look for Bun besides PATH and ~/.bun/bin: with Bun in one of them,
// a machine without Bun cannot be made here.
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
  const put = (values: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(values)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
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

type Done = { code: number | null; out: string; err: string };

// A tool as the skills run it: Bun with no .env and no bunfig.toml of the folder it runs in.
function tool(script: string, args: string[], { env = {} as Record<string, string | undefined>, cwd = TMP, flags = true } = {}): Done {
  const argv = [...(flags ? ["--no-env-file", "--config=/dev/null"] : []), script, ...args];
  const done = spawnSync(BUN, argv, { env: childEnv(env), cwd, encoding: "utf8", timeout: TIMEOUT });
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

function write(path: string, text: string | Buffer): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const mode = (path: string) => statSync(path).mode & 0o777;
const read = (path: string) => readFileSync(path, "utf8");
const readJson = (path: string): Json => JSON.parse(read(path));

// Every file under a folder (folders not), relative to it.
function files(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true }).map(String).filter((p) => !lstatSync(join(folder, p)).isDirectory()).sort();
}

// A copy of this plugin as an agent installs it, at another version.
function pluginCopy(folder: string, version: string): string {
  cpSync(PLUGIN, folder, { recursive: true, filter: (src) => ![".compound", "target", "__pycache__", "node_modules"].includes(basename(src)) });
  for (const manifest of [".claude-plugin/plugin.json", ".antigravity-plugin/plugin.json"]) {
    const path = join(folder, manifest);
    writeFileSync(path, JSON.stringify({ ...readJson(path), version }));
  }
  return folder;
}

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
  // tracked, so `git stash -u` leaves the folders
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
  test("reading: loose forms, the last line wins, repeated keys, quotes, ~/, CRLF", () => {
    expect(cc.readKey("ATLAS_MACHINE")).toBeUndefined();
    expect(cc.readKeys("ATLAS_COMPOUND_REPO")).toEqual([]);
    writeFileSync(CFG, "# comment\nATLAS_BRAIN_PATH=/b\n  export ATLAS_MACHINE = 'box-a'\r\nATLAS_MACHINE=\"box-b\"\n"
      + "ATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/two\nATLAS_COMPOUND_REPOSITORY=/no\nATLAS_EMPTY=\n");
    expect(cc.readKey("ATLAS_MACHINE")).toBe("box-b");
    expect(cc.readKeys("ATLAS_MACHINE")).toEqual(["box-a", "box-b"]);
    expect(cc.readKeys("ATLAS_COMPOUND_REPO")).toEqual([join(HOME, "one"), "/two"]);
    expect(cc.readKey("ATLAS_EMPTY")).toBeUndefined();
    const off = write(join(TMP, "switch.env"), "ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=\n");
    expect(cc.readKey("ATLAS_COMPOUND_LOG", true, off)).toBeUndefined();
  });

  test("an exported variable wins, except for a reader of the file only", () => {
    writeFileSync(CFG, "ATLAS_MACHINE=box-b\n");
    withEnv({ ATLAS_MACHINE: "from-env" }, () => {
      expect(cc.readKey("ATLAS_MACHINE")).toBe("from-env");
      expect(cc.readKey("ATLAS_MACHINE", false)).toBe("box-b");
    });
  });

  test("refused: a bad key name, a folder as the file, an unreadable file before an exported value, a relative ATLAS_CONFIG", () => {
    expect(() => cc.readKey("bad key")).toThrow("not a config key");
    const blocked = join(TMP, "blocked");
    mkdirSync(blocked);
    expect(() => cc.readKey("ATLAS_MACHINE", true, blocked)).toThrow(cc.ConfigError);
    withEnv({ ATLAS_MACHINE: "from-env" }, () => expect(() => cc.readKey("ATLAS_MACHINE", true, blocked)).toThrow(cc.ConfigError));
    withEnv({ ATLAS_CONFIG: "atlas.env" }, () => expect(() => cc.readKey("ATLAS_MACHINE")).toThrow(cc.ConfigError));
  });

  test("a write keeps the bytes of every other line, and a line's export", () => {
    const marked = write(join(TMP, "marked.env"), Buffer.from("ATLAS_MACHINE=box-m\r\nATLAS_OTHER=caf\xe9\r\n", "latin1"));
    cc.writeKey("ATLAS_NEW", "v", false, marked);
    expect(readFileSync(marked).equals(Buffer.from("ATLAS_MACHINE=box-m\r\nATLAS_OTHER=caf\xe9\r\nATLAS_NEW=v\n", "latin1"))).toBe(true);
    const sourced = write(join(TMP, "sourced.env"), "export ATLAS_MACHINE=box-s\n");
    cc.writeKey("ATLAS_MACHINE", "box-t", false, sourced);
    expect(read(sourced)).toBe("export ATLAS_MACHINE=box-t\n");
  });

  test("set replaces a key's lines by one, add appends once, remove takes one value; the mode stays, no temporary file", () => {
    writeFileSync(CFG, "# comment\nATLAS_BRAIN_PATH=/b\nATLAS_MACHINE=box-a\nATLAS_MACHINE=box-b\n"
      + "ATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/two\nATLAS_COMPOUND_REPOSITORY=/no\n");
    chmodSync(CFG, 0o640);
    cc.writeKey("ATLAS_MACHINE", "box-c");
    expect(mode(CFG)).toBe(0o640);
    const text = read(CFG);
    expect(text.split("ATLAS_MACHINE").length - 1).toBe(1);
    expect([text.includes("# comment\nATLAS_BRAIN_PATH=/b\n"), text.includes("ATLAS_COMPOUND_REPOSITORY=/no")]).toEqual([true, true]);
    cc.writeKey("ATLAS_COMPOUND_REPO", "/three", true);
    cc.writeKey("ATLAS_COMPOUND_REPO", "/three", true);
    expect(cc.readKeys("ATLAS_COMPOUND_REPO")).toEqual([join(HOME, "one"), "/two", "/three"]);
    expect(cc.removeKey("ATLAS_COMPOUND_REPO", "/two")).toBe(1);
    expect(cc.readKeys("ATLAS_COMPOUND_REPO")).toEqual([join(HOME, "one"), "/three"]);
    expect(() => cc.writeKey("ATLAS_MACHINE", "a\nb")).toThrow();
    expect(() => cc.writeKey("ATLAS_MACHINE", "a\rb")).toThrow();
    cc.removeKey("ATLAS_COMPOUND_REPO", "/three");
    expect([mode(CFG), read(CFG).includes("ATLAS_BRAIN_PATH=/b"), readdirSync(TMP).filter((n) => n.startsWith(".atlas.env"))])
      .toEqual([0o640, true, []]);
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

  test("a write through a link whose target is not there yet makes the target, and the link stays", () => {
    const target = join(TMP, "later", "atlas.env");
    const link = join(TMP, "later.env");
    symlinkSync(target, link);
    const done = runWith({ ATLAS_CONFIG: link }, "set", "ATLAS_MACHINE", "box-n");
    expect([done.code, lstatSync(link).isSymbolicLink(), read(target), mode(target)]).toEqual([0, true, "ATLAS_MACHINE=box-n\n", 0o600]);
  });

  test("a write through a link whose `..` follows a linked folder lands on the file the link reads, and the file beside it stays", () => {
    const at = join(TMP, "updown");
    mkdirSync(join(at, "real", "deep"), { recursive: true });
    symlinkSync("real/deep", join(at, "via"));
    symlinkSync("via/../settings.env", join(at, "config"));
    write(join(at, "settings.env"), "KEEP=this file\n");
    cc.writeKey("ATLAS_MACHINE", "box-a", false, join(at, "config"));
    cc.writeKey("ATLAS_MACHINE", "box-b", false, `${at}/via/../other.env`); // not join(), which drops `via/..`
    expect([read(join(at, "settings.env")), read(join(at, "config")), lstatSync(join(at, "config")).isSymbolicLink(),
      read(join(at, "real", "other.env")), existsSync(join(at, "other.env"))])
      .toEqual(["KEEP=this file\n", "ATLAS_MACHINE=box-a\n", true, "ATLAS_MACHINE=box-b\n", false]);
  });

  test("a write through a link that goes up from a folder that is not there is refused, and the file beside it stays", () => {
    const at = join(TMP, "gone-up");
    mkdirSync(at);
    symlinkSync("missing/../other.env", join(at, "config"));
    write(join(at, "other.env"), "KEEP=this file\n");
    const done = runWith({ ATLAS_CONFIG: join(at, "config") }, "set", "ATLAS_MACHINE", "box-u");
    expect([done.code === 0, done.err.includes("no such folder"), read(join(at, "other.env")), existsSync(join(at, "missing"))])
      .toEqual([false, true, "KEEP=this file\n", false]);
  });

  test("a write through a link whose target is not UTF-8 is refused, and the file named like it stays", () => {
    const at = join(TMP, "raw-link");
    mkdirSync(at);
    const config = join(at, "config");
    symlinkSync(Buffer.from("file-\xff", "latin1"), config);
    write(join(at, "file-\ufffd"), "OTHER=keep\n");
    const done = runWith({ ATLAS_CONFIG: config }, "set", "ATLAS_MACHINE", "box-r");
    expect([done.code === 0, done.err.includes("not UTF-8"), read(join(at, "file-\ufffd")), readdirSync(at).length]).toEqual([false, true, "OTHER=keep\n", 2]);
  });

  test("unset matches a value with the ends Python's strip() takes: a U+FEFF stays part of it", () => {
    const file = write(join(TMP, "feff.env"), "ATLAS_COMPOUND_REPO=name\nATLAS_COMPOUND_REPO=name\ufeff\nATLAS_COMPOUND_REPO=\x1cname\x85\n");
    expect(cc.removeKey("ATLAS_COMPOUND_REPO", "name", file)).toBe(2);
    expect(read(file)).toBe("ATLAS_COMPOUND_REPO=name\ufeff\n");
  });

  test("unset and set --add match a value by its exact bytes", () => {
    const lines = Buffer.from("ATLAS_COMPOUND_REPO=/notes/\xff\nATLAS_COMPOUND_REPO=/notes/\xef\xbf\xbd\n", "latin1");
    const file = write(join(TMP, "bytes.env"), lines);
    expect(cc.removeKey("ATLAS_COMPOUND_REPO", "/notes/�", file)).toBe(1);
    expect(readFileSync(file).equals(Buffer.from("ATLAS_COMPOUND_REPO=/notes/\xff\n", "latin1"))).toBe(true);
    cc.writeKey("ATLAS_COMPOUND_REPO", "/notes/�", true, file);
    expect(readFileSync(file).equals(lines)).toBe(true);
  });

  // Bun reads such a byte in an argument as U+FFFD; Linux keeps the bytes in /proc, macOS has none.
  test.if(existsSync("/proc/self/cmdline"))("set --add and unset match an argument that is not UTF-8 by its bytes", () => {
    const file = join(TMP, "raw.env");
    const row = Buffer.from("ATLAS_COMPOUND_REPO=/repos/\xff\n", "latin1");
    const shell = (command: string) => {
      const done = spawnSync("/bin/sh", ["-c", `"$0" --no-env-file --config=/dev/null "$1" ${command} ATLAS_COMPOUND_REPO "$(printf '/repos/\\377')" $2`,
        BUN, TOOL, command === "set" ? "--add" : ""], { env: childEnv({ ATLAS_CONFIG: file }), encoding: "utf8", timeout: TIMEOUT });
      return [done.status, done.stdout.trim()];
    };
    write(file, row);
    expect([shell("set"), readFileSync(file).equals(row)]).toEqual([[0, file], true]);
    expect([shell("unset"), readFileSync(file).length]).toEqual([[0, "1"], 0]);
  });
});

describe("the machine tag", () => {
  const kept = join(STATE, "atlas", "compound", cc.MACHINE_ID);

  test("configured, or refused when it is not a path segment", () => {
    writeFileSync(CFG, "ATLAS_MACHINE=box-c\n");
    expect(cc.machine()).toBe("box-c");
    cc.writeKey("ATLAS_MACHINE", "Bad/Name");
    expect(() => cc.machine()).toThrow(cc.ConfigError);
  });

  test("by default a random tag, made when first needed, kept private in the state folder, never the host name", () => {
    writeFileSync(CFG, "");
    expect([existsSync(kept), cc.machineIfMade()]).toEqual([false, null]);
    const tag = cc.machine();
    expect([/^machine-[0-9a-f]{8}$/.test(tag), read(kept), mode(kept)]).toEqual([true, `${tag}\n`, 0o600]);
    expect([cc.machine(), cc.machine(false), cc.machineIfMade()]).toEqual([tag, tag, tag]);
    expect(readdirSync(dirname(kept)).filter((n) => n.startsWith(`.${cc.MACHINE_ID}`))).toEqual([]);
    const host = hostname().split(".")[0].toLowerCase();
    expect(host.includes(tag) || tag.includes(host)).toBe(false);
    writeFileSync(kept, "Not A Tag\n");
    expect(() => cc.machine()).toThrow(cc.ConfigError);
    unlinkSync(kept);
    expect(cc.machine()).not.toBe(tag);
  });

  test("eight processes making the tag at once agree on one", async () => {
    const crowd = join(TMP, "crowd");
    const script = `import { machine } from ${JSON.stringify(TOOL)}; console.log(machine())`;
    const env = childEnv({ XDG_STATE_HOME: crowd, ATLAS_CONFIG: join(TMP, "none.env") });
    const procs = Array.from({ length: 8 }, () => Bun.spawn([BUN, "--no-env-file", "--config=/dev/null", "-e", script],
      { env, cwd: TMP, stdout: "pipe", stderr: "pipe" }));
    try {
      const tags = new Set(await Promise.all(procs.map(async (p) => (await new Response(p.stdout).text()).trim())));
      const made = read(join(crowd, "atlas", "compound", cc.MACHINE_ID)).trim();
      expect([tags.size, /^machine-[0-9a-f]{8}$/.test(made), tags.has(made)]).toEqual([1, true, true]);
    } finally {
      for (const p of procs) p.kill();
    }
  }, 60_000);

  test("show and the read-only tag write nothing in an empty home: the tag shows as not made yet", () => {
    const home = join(TMP, "empty-home");
    mkdirSync(home);
    const at = { HOME: home, XDG_STATE_HOME: join(home, ".local", "state"), XDG_CONFIG_HOME: join(home, ".config"),
      ATLAS_CONFIG: join(home, ".config", "atlas", ".env") };
    withEnv({ ...at, XDG_STATE_HOME: undefined, ATLAS_CONFIG: undefined }, () => expect(cc.machineIfMade()).toBeNull());
    const done = runWith({ ...at, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, "show");
    const data = JSON.parse(done.out);
    expect([done.code, data.machine, data.machine_from, data.config_exists]).toEqual([0, null, "machine-id (made on the first write)", false]);
    expect(readdirSync(home)).toEqual([]);
  });
});

describe("plugin sources", () => {
  test("a worktree resolves to its main checkout; missing folders and repeats drop; local sources that exist, nothing else", () => {
    writeFileSync(CFG, CHECKOUTS);
    expect(cc.repos()).toEqual([market, single]);
    const found = cc.plugins();
    expect([...found.keys()].sort()).toEqual(["alpha", "atlas-compound", "beta", "gamma"]);
    expect(found.get("alpha")).toEqual([join(market, "plugins", "alpha"), market]);
    expect(found.get("gamma")).toEqual([single, single]);
    expect(cc.pluginSource("nope")).toBeUndefined();
    expect([cc.pluginMatches("alpha"), cc.pluginMatches("nope")]).toEqual([[[join(market, "plugins", "alpha"), market]], []]);
  });

  test("a broken catalog lists nothing and is named as broken; one of the wrong shape does not crash", () => {
    const broken = write(join(TMP, "broken", ".claude-plugin", "marketplace.json"), "{ not json");
    const root = join(TMP, "broken");
    expect([cc.catalog(root).size, cc.catalogState(root), cc.catalogState(market), cc.catalogState(TMP)]).toEqual([0, "invalid", "ok", "missing"]);
    writeFileSync(broken, '{"metadata": {"pluginRoot": 3}, "plugins": "x"}');
    expect(cc.catalog(root).size).toBe(0);
  });

  test("a name two checkouts list is ambiguous, and both are returned; a checkout through a link lists the same plugins", () => {
    writeFileSync(CFG, CHECKOUTS);
    const fork = join(TMP, "fork");
    write(join(fork, ".claude-plugin", "plugin.json"), '{"name": "gamma"}');
    cc.writeKey("ATLAS_COMPOUND_REPO", fork, true);
    expect(cc.pluginMatches("gamma")).toEqual([[single, single], [fork, fork]]);
    cc.removeKey("ATLAS_COMPOUND_REPO", fork);
    const alias = join(TMP, "market-alias");
    symlinkSync(market, alias);
    expect([...cc.catalog(alias).keys()].sort()).toEqual(["alpha", "atlas-compound", "beta"]);
  });

  test("the GitHub remote is the url origin names, not where an insteadOf rule sends it", () => {
    expect([cc.githubRepo(market), cc.githubRepo(single), cc.githubRepo(TMP)]).toEqual(["example-owner/market", "example-owner/gamma", undefined]);
    git(market, "config", "url.git@github.com:someone-else/fork.git.insteadOf", "git@github.com:example-owner/market.git");
    expect(cc.githubRepo(market)).toBe("example-owner/market");
    git(market, "config", "--remove-section", "url.git@github.com:someone-else/fork.git");
  });

  test.each([
    ["git@github.com:o/r.git", "o/r"], ["https://github.com/o/r", "o/r"], ["https://github.com/o/r.git/", "o/r"],
    ["ssh://git@github.com:22/o/r.git", "o/r"], ["ssh://git@ssh.github.com:443/o/r", "o/r"],
    ["https://user:invented-pass@github.com/o/r.git", "o/r"], ["https://GitHub.com/o/r.name", "o/r.name"],
    ["git@github.com-work:o/r.git", "o/r"], ["ssh://git@github.com-work/o/r", "o/r"],
    ["https://github.com-work/o/r", undefined], ["git@github.com-evil.example.org:o/r", undefined],
    ["https://github.com/o/r?token=invented", undefined], ["https://example.org/github.com/o/r", undefined],
    ["https://github.example.org/o/r", undefined], ["https://notgithub.com/o/r", undefined],
    ["git@github.com:o/r/extra", undefined], ["/local/path/github.com/o/r", undefined], ["", undefined],
  ])("the slug of remote %p is %p", (url, want) => {
    expect(cc.githubSlug(url)).toBe(want);
  });

  test("the variables a git hook sets do not send these calls to another repository", () => {
    withEnv({ GIT_DIR: join(single, ".git"), GIT_INDEX_FILE: join(TMP, "other-index") }, () => {
      expect([cc.mainCheckout(worktree), cc.githubRepo(market)]).toEqual([market, "example-owner/market"]);
      expect(["GIT_DIR" in cc.gitEnv(), cc.gitEnv().GIT_NO_REPLACE_OBJECTS]).toEqual([false, "1"]);
    });
  });
});

describe("private folders", () => {
  const status = () => git(market, "status", "--porcelain", "--untracked-files=all", "--", ".compound").split("\n").filter(Boolean);

  test("prepare writes .compound/.local/.gitignore: one line, `*`, kept once there, private", () => {
    writeFileSync(CFG, CHECKOUTS);
    writeFileSync(join(market, ".gitignore"), ""); // no rule of the checkout's own keeps .local out of git here
    expect(cc.prepareLocal(market)).toBe("created");
    expect([read(join(local, ".gitignore")), cc.prepareLocal(market), mode(local), mode(join(local, ".gitignore"))])
      .toEqual([cc.LOCAL_IGNORE, "present", 0o700, 0o600]);
    rmSync(join(market, ".compound"), { recursive: true });
  });

  test("a configured checkout's private folder is .compound/.local/, sealed by privateDir itself, and git sees nothing of it", () => {
    writeFileSync(CFG, CHECKOUTS);
    writeFileSync(join(market, ".gitignore"), "");
    const entries = cc.privateDir(market, "alpha", ["feedback", "box-a"]);
    expect([entries, statSync(entries).isDirectory(), mode(join(local, "alpha")), mode(local)])
      .toEqual([join(local, "alpha", "feedback", "box-a"), true, 0o700, 0o700]);
    expect(read(join(local, ".gitignore"))).toBe(cc.LOCAL_IGNORE);
    const entry = write(join(entries, "2030-01-01-entry-ab12.md"), "Session id: invented\nprivate words\n");
    write(join(cc.privateDir(market, "alpha", ["evals", "box-a", "run-1"]), "manifest.json"), "{}\n");
    expect(status()).toEqual([]);
    // A stash with untracked files, a branch switch and `git add -A` stage nothing of it.
    write(join(market, "scratch.txt"), "an untracked file, so stash -u has something to take\n");
    git(market, "stash", "push", "-u", "-q", "-m", "setup-test");
    git(market, "checkout", "-q", "-b", "elsewhere");
    git(market, "add", "-A");
    const staged = git(market, "diff", "--cached", "--name-only").split("\n").filter(Boolean);
    expect([staged, existsSync(entry), existsSync(join(local, ".gitignore"))]).toEqual([[], true, true]);
    git(market, "checkout", "-q", "main");
    git(market, "stash", "pop", "-q");
    unlinkSync(join(market, "scratch.txt"));
    git(market, "branch", "-q", "-D", "elsewhere");
    expect(existsSync(join(market, "plugins", "alpha", ".local")) || existsSync(join(market, "plugins", "alpha", ".compound"))).toBe(false);
    expect(cc.privateDir(market, null, ["feedback"], false)).toBe(join(local, cc.WHOLE_CHECKOUT, "feedback"));
    expect(cc.privateDir(market, "alpha", [], false)).toBe(join(local, "alpha"));
    writeFileSync(join(market, ".gitignore"), ".local/\n");
  }, 30_000);

  test("the state folder instead: a checkout whose root is a plugin, one no config line names; same folder names keep apart", () => {
    writeFileSync(CFG, CHECKOUTS);
    const fallback = cc.privateDir(single, "gamma", ["evals"]);
    const base = dirname(dirname(fallback));
    expect([dirname(base), /^single-[0-9a-f]{8}$/.test(basename(base)), statSync(fallback).isDirectory(), existsSync(join(single, ".compound")),
      mode(REPOS_ROOT), mode(base)]).toEqual([REPOS_ROOT, true, true, false, 0o700, 0o700]);
    expect(dirname(cc.privateDir(twin, "gamma", [], false))).not.toBe(base);
    expect(dirname(dirname(cc.privateDir(loose, "delta", [], false)))).toBe(REPOS_ROOT);
  });

  test.each(["../up", "a/b", "..", ""])("a part that is not one folder name is refused: %p", (bad) => {
    expect(() => cc.privateDir(single, "gamma", ["evals", bad])).toThrow();
  });

  test.each(["../up", "_repo", "a/b", ""])("a plugin that is not a plugin name is refused: %p", (bad) => {
    expect(() => cc.privateDir(single, bad, ["evals"])).toThrow();
  });

  test("an entry saved before the checkout was configured is still found, from either place", () => {
    writeFileSync(CFG, "ATLAS_MACHINE=box-e\n");
    const early = cc.privateDir(loose, "delta", ["feedback", "box-e"]);
    expect(dirname(dirname(dirname(dirname(early))))).toBe(REPOS_ROOT);
    write(join(early, "2030-01-01-early-cd34.md"), "x\n");
    cc.writeKey("ATLAS_COMPOUND_REPO", loose, true);
    const later = cc.privateDir(loose, "delta", ["feedback", "box-e"]);
    expect(later).toBe(join(loose, ".compound", ".local", "delta", "feedback", "box-e"));
    expect(cc.privateDirs(loose, "delta", ["feedback", "box-e"])).toEqual([later, early]);
    const found = cc.privateDirs(loose, "delta", ["feedback"]).flatMap((d) => files(d).filter((p) => p.split("/").length === 2 && p.endsWith(".md")));
    expect(found.map((p) => basename(p))).toEqual(["2030-01-01-early-cd34.md"]);
    expect(cc.privateDirs(single, "gamma", [])).toEqual([cc.privateDir(single, "gamma", [], false)]);
    cc.removeKey("ATLAS_COMPOUND_REPO", loose);
    expect(cc.privateDirs(loose, "delta", ["feedback", "box-e"])).toEqual([early, later]);
  });

  test("the committed .compound/ holds the setup template's README, made once and never overwritten", () => {
    const source = join(market, "plugins", "alpha");
    const readme = join(source, ".compound", "README.md");
    const template = read(join(HERE, "..", "templates", "compound-readme.md"));
    expect([cc.prepareCompound(source), read(readme)]).toEqual(["created", template]);
    expect(readdirSync(dirname(readme))).toEqual(["README.md"]);
    writeFileSync(readme, "# Ours\n");
    expect([cc.prepareCompound(source), read(readme)]).toEqual(["present", "# Ours\n"]);
    rmSync(dirname(readme), { recursive: true });
    expect(() => cc.prepareCompound(join(market, "plugins", "missing"))).toThrow();
    expect(existsSync(join(market, "plugins", "missing"))).toBe(false);
  });

  test("a relative XDG_STATE_HOME is ignored, for the private folders and the log alike", () => {
    withEnv({ XDG_STATE_HOME: "state" }, () => {
      const want = join(HOME, ".local", "state", "atlas", "compound");
      expect([cc.stateDir(), cc.logRoot(false, join(TMP, "none.env"))]).toEqual([want, want]);
    });
  });
});

describe("the data folder", () => {
  test("in a checkout, used only when git ignores it, and no rule is ever written for it", () => {
    const exclude = join(single, ".git", "info", "exclude");
    const before = existsSync(exclude) ? read(exclude) : undefined;
    expect(() => cc.ensureIgnored(join(single, ".local"))).toThrow(cc.ConfigError);
    expect(existsSync(exclude) ? read(exclude) : undefined).toBe(before);
    cc.ensureIgnored(join(market, ".local", "data"));
    cc.ensureIgnored(join(TMP, "outside"));
    for (const rule of ["*.jsonl\n", "*\n!*/\n!*.*\n"]) { // one kind of file, or files without an extension
      writeFileSync(join(single, ".gitignore"), rule);
      expect(() => cc.ensureIgnored(join(single, "data"))).toThrow(cc.ConfigError);
    }
    unlinkSync(join(single, ".gitignore"));
  });

  test("the state folder, else an absolute override; never with atlas-compound's source", () => {
    writeFileSync(CFG, CHECKOUTS); // a configured checkout holds atlas-compound
    const state = join(STATE, "atlas", "compound");
    expect([cc.dataDir(true, undefined, false), cc.dataSource()[1]]).toEqual([state, "state folder"]);
    const elsewhere = join(TMP, "elsewhere");
    cc.writeKey("ATLAS_COMPOUND_DATA", elsewhere);
    expect([cc.dataDir(), cc.dataSource()]).toEqual([elsewhere, [elsewhere, "ATLAS_COMPOUND_DATA"]]);
    cc.writeKey("ATLAS_COMPOUND_DATA", "relative/path");
    expect(() => cc.dataDir()).toThrow(cc.ConfigError);
    writeFileSync(CFG, "");
    expect([cc.dataDir(), cc.dataSource()[1]]).toEqual([state, "state folder"]);
  });

  test("a file name made safe", () => {
    expect(cc.safeName("a b/c:d")).toBe("a-b-c-d");
  });
});

describe("the command line", () => {
  test("set, get, unset and show, with each key's check before anything is written", () => {
    writeFileSync(CFG, "");
    expect(run("set", "ATLAS_MACHINE", "box-e").code).toBe(0);
    expect(run("get", "ATLAS_MACHINE").out).toBe("box-e\n");
    expect(run("set", "ATLAS_MACHINE", "Not Valid").code).toBe(1);
    mkdirSync(join(single, "loose"));
    expect([run("set", "ATLAS_COMPOUND_DATA", join(single, "loose")).code, run("get", "ATLAS_COMPOUND_DATA").out]).toEqual([1, "\n"]);
    expect(run("set", "ATLAS_COMPOUND_DATA", "relative").code).toBe(1);
    expect([run("set", "ATLAS_COMPOUND_DATA", join(market, ".local", "data")).code, run("set", "ATLAS_COMPOUND_LOG", "1").code, shown().log])
      .toEqual([0, 0, true]);
    expect([run("unset", "ATLAS_COMPOUND_LOG").code, run("unset", "ATLAS_COMPOUND_DATA").code]).toEqual([0, 0]);
    expect(shown({ ATLAS_COMPOUND_LOG: "1" }).log).toBe(false); // the log as the hook sees it: from the file
    const plain = shown();
    expect([plain.machine, plain.machine_from, plain.log]).toEqual(["box-e", "ATLAS_MACHINE", false]);
    const exported = shown({ ATLAS_MACHINE: "box-x", ATLAS_COMPOUND_DATA: join(TMP, "exported") });
    expect([exported.machine, exported.data === join(TMP, "exported")]).toEqual(["box-e", false]);
    expect(run("nonsense").code).toBe(2);
  }, 60_000);

  test("the log is turned on with Bun in ~/.bun/bin and no Bun on PATH", () => {
    writeFileSync(CFG, "");
    const home = join(TMP, "bun-home");
    mkdirSync(join(home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(home, ".bun", "bin", "bun"));
    expect(runWith({ PATH: NO_BUN_PATH, HOME: home }, "set", "ATLAS_COMPOUND_LOG", "1").code).toBe(0);
    expect(run("get", "ATLAS_COMPOUND_LOG").out).toBe("1\n");
  });

  test.skipIf(SYSTEM_BUN)("the log is not turned on without Bun, in one line, and nothing is written", () => {
    writeFileSync(CFG, "");
    const none = runWith({ PATH: NO_BUN_PATH, HOME: join(TMP, "no-bun-home") }, "set", "ATLAS_COMPOUND_LOG", "1");
    expect([none.code, none.err.split("\n").length - 1, none.err.includes("bun.sh"), run("get", "ATLAS_COMPOUND_LOG").out]).toEqual([1, 1, true, "\n"]);
    // Bun is looked for as the hook looks: a relative PATH folder does not count.
    const rel = write(join(TMP, "rel", "bin", "bun"), "#!/bin/sh\n");
    chmodSync(rel, 0o755);
    const shadow = tool(TOOL, ["set", "ATLAS_COMPOUND_LOG", "1"], { cwd: join(TMP, "rel"), env: { PATH: `bin:${NO_BUN_PATH}`, HOME: join(TMP, "no-bun-home") } });
    expect(shadow.code).toBe(1);
  });

  test("bunPath skips what is no file, as the launcher's -f does", () => {
    const rel = write(join(TMP, "rel-bun", "bin", "bun"), "#!/bin/sh\n");
    chmodSync(rel, 0o755);
    mkdirSync(join(TMP, "fifo"));
    expect(spawnSync("mkfifo", ["-m", "755", join(TMP, "fifo", "bun")]).status).toBe(0);
    withEnv({ PATH: `${join(TMP, "fifo")}:${dirname(rel)}` }, () => expect(cc.bunPath()).toBe(rel));
  });

  test("set of a repeated key without --add is refused and every line stays; --add adds one; unset with a value removes one", () => {
    writeFileSync(CFG, `ATLAS_COMPOUND_REPO=${market}\nATLAS_COMPOUND_REPO=${single}\n`);
    const done = run("set", "ATLAS_COMPOUND_REPO", loose);
    expect([done.code, done.err.includes("--add"), cc.readKeys("ATLAS_COMPOUND_REPO")]).toEqual([1, true, [market, single]]);
    expect([run("set", "ATLAS_COMPOUND_REPO", loose, "--add").code, cc.readKeys("ATLAS_COMPOUND_REPO")]).toEqual([0, [market, single, loose]]);
    expect([run("unset", "ATLAS_COMPOUND_REPO", single).code, cc.readKeys("ATLAS_COMPOUND_REPO")]).toEqual([0, [market, loose]]);
  }, 30_000);

  test("run from a folder with its own .env and bunfig.toml, the tool uses neither", () => {
    writeFileSync(CFG, "");
    const folder = join(TMP, "planted");
    const marker = join(folder, "preloaded");
    const preload = write(join(folder, "preload.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
    write(join(folder, "bunfig.toml"), `preload = [${JSON.stringify(preload)}]\n`);
    write(join(folder, ".env"), "ATLAS_MACHINE=planted\n");
    // Plain `bun` takes both, so the folder is a fair test.
    expect([tool(TOOL, ["get", "ATLAS_MACHINE"], { cwd: folder, flags: false }).out, existsSync(marker)]).toEqual(["planted\n", true]);
    unlinkSync(marker);
    const env = { XDG_STATE_HOME: join(TMP, "planted-state") };
    const got = tool(TOOL, ["get", "ATLAS_MACHINE"], { cwd: folder, env });
    const show = tool(TOOL, ["show"], { cwd: folder, env });
    expect([got.out, JSON.parse(show.out).machine, existsSync(marker)]).toEqual(["\n", null, false]);
  });
});

describe("the status line setting", () => {
  const claudeDir = join(TMP, "claude-config");
  const settings = join(claudeDir, "settings.json");
  const script = join(PLUGIN, "scripts", "statusline.sh");
  const env = { CLAUDE_CONFIG_DIR: claudeDir };
  const line = (...args: string[]) => runWith(env, "statusline", ...args);
  const alone = join(TMP, "skills-alone", "skills", "setup", "tools", "config.ts");

  beforeAll(() => {
    // Skills installed alone, with no plugin around them.
    for (const name of ["config.ts", "copies.ts"]) write(join(dirname(alone), name), readFileSync(join(HERE, name)));
  });

  test("Claude Code's: set and removed in its own key, a newer copy replacing an older one, never another line", () => {
    const ours = { type: "command", command: `"${script}"` };
    expect([line("on").code, readJson(settings), mode(settings)]).toEqual([0, { statusLine: ours }, 0o600]);
    writeFileSync(settings, JSON.stringify({ model: "x", statusLine: { type: "command", command: '"/old/cache/atlas-compound/0.9.0/scripts/statusline.sh"' } }));
    expect([line("on").code, readJson(settings)]).toEqual([0, { model: "x", statusLine: ours }]);
    expect(line("on").out.startsWith("unchanged")).toBe(true);
    const reordered = JSON.stringify({ model: "x", statusLine: { command: `"${script}"`, type: "command" } });
    writeFileSync(settings, reordered);
    expect([line("on").out.startsWith("unchanged"), read(settings)]).toEqual([true, reordered]);
    expect([line("off").code, readJson(settings)]).toEqual([0, { model: "x" }]);
    const foreign = JSON.stringify({ statusLine: { type: "command", command: "~/bin/my-line.sh" } });
    writeFileSync(settings, foreign);
    expect([line("on").code, line("off").code, read(settings)]).toEqual([1, 1, foreign]);
    writeFileSync(settings, "{not json");
    expect([line("on").code, read(settings)]).toEqual([1, "{not json"]);
    expect(readdirSync(claudeDir)).toEqual(["settings.json"]);
  }, 30_000);

  test("skills installed alone have no status line script: refused, nothing written", () => {
    rmSync(settings, { force: true });
    const done = tool(alone, ["statusline", "on"], { env });
    expect([done.code, done.err.includes("No status line script"), existsSync(settings)]).toEqual([1, true, false]);
  });

  test("Antigravity's: its own settings file, with `enabled`, never another line; Claude Code's untouched", () => {
    rmSync(settings, { force: true });
    const agy = join(HOME, ".gemini", "antigravity-cli", "settings.json");
    const ours = { type: "command", command: `"${script}"`, enabled: true };
    expect([line("on", "antigravity").code, readJson(agy), mode(agy), existsSync(settings)]).toEqual([0, { statusLine: ours }, 0o600, false]);
    writeFileSync(agy, JSON.stringify({ theme: "dark", statusLine: { type: "command", command: '"/x/plugins/atlas-compound/scripts/statusline.sh"', enabled: false } }));
    expect([line("on", "antigravity").code, readJson(agy)]).toEqual([0, { theme: "dark", statusLine: ours }]);
    expect(line("on", "antigravity").out.startsWith("unchanged")).toBe(true);
    expect([line("off", "antigravity").code, readJson(agy)]).toEqual([0, { theme: "dark" }]);
    const foreign = JSON.stringify({ statusLine: { type: "command", command: "~/bin/agy-line.sh", enabled: true, stack_with_default: true } });
    writeFileSync(agy, foreign);
    expect([line("on", "antigravity").code, line("off", "antigravity").code, read(agy)]).toEqual([1, 1, foreign]);
    expect([line("on", "codex").code, line("on", "antigravity", "x").code]).toEqual([2, 2]);
    expect(readdirSync(dirname(agy))).toEqual(["settings.json"]);
  }, 30_000);

  describe("two enabled copies of the plugin in one agent", () => {
    const mine = readJson(join(PLUGIN, ".claude-plugin", "plugin.json")).version as string;
    const me = realpathSync(PLUGIN);
    const newer = join(TMP, "copies", "newer");
    const none = { copies: {}, warning: null };
    const copiesOf = (more: Record<string, string> = {}, script = TOOL, cwd = TMP) => tool(script, ["copies"], { env: { ...env, ...more }, cwd });
    const record = (...copies: [string, string][]) => write(join(claudeDir, "plugins", "installed_plugins.json"), JSON.stringify({
      version: 2, plugins: Object.fromEntries(copies.map(([path, version], i) => [`atlas-compound@m${i}`, [{ scope: "user", installPath: path, version }]])),
    }));
    const enable = (m1: boolean) => writeFileSync(settings, JSON.stringify({ enabledPlugins: { "atlas-compound@m0": true, "atlas-compound@m1": m1 } }));

    beforeAll(() => write(join(newer, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "atlas-compound", version: "99.0.0" })));

    test("Claude Code: listed with a warning that it runs one by load order; a copy switched off does not count", () => {
      enable(true);
      record([me, mine]);
      expect(JSON.parse(copiesOf().out)).toEqual(none);
      record([me, mine], [newer, "99.0.0"]);
      const listed = JSON.parse(copiesOf().out);
      expect([listed.copies.claude.map((c: Json) => [c.path, c.version]).sort(), Object.keys(listed.copies), listed.warning.includes("load order")])
        .toEqual([[[me, mine], [newer, "99.0.0"]].sort(), ["claude"], true]);
      enable(false);
      expect(JSON.parse(copiesOf().out)).toEqual(none);
      const done = copiesOf({}, alone);
      expect([done.code, JSON.parse(done.out)]).toEqual([0, none]); // skills alone have no hook to compare
    }, 30_000);

    test("Codex: run from a copy in its cache, both marketplaces are listed, and the warning says twice", () => {
      const codex = join(TMP, "codex-home");
      const cached = pluginCopy(join(codex, "plugins", "cache", "m1", "atlas-compound", mine), mine);
      cpSync(newer, join(codex, "plugins", "cache", "m2", "atlas-compound", "99.0.0"), { recursive: true });
      write(join(codex, "config.toml"), '[plugins."atlas-compound@m1"]\nenabled = true\n[plugins."atlas-compound@m2"]\nenabled = true\n');
      const listed = JSON.parse(copiesOf({ CODEX_HOME: codex }, join(cached, "skills", "setup", "tools", "config.ts")).out);
      expect([(listed.copies.codex ?? []).map((c: Json) => c.version).sort(), (listed.warning ?? "").includes("logged twice")])
        .toEqual([[mine, "99.0.0"].sort(), true]);
    }, 30_000);

    test("Antigravity: `agy plugin list --json` says which copies are on; with no answer, every copy is listed and the warning says so", () => {
      const userCopy = join(HOME, ".gemini", "config", "plugins", "atlas-compound");
      const workspace = join(TMP, "agy-work");
      for (const folder of [userCopy, join(workspace, ".agents", "plugins", "atlas-compound")]) {
        write(join(folder, ".antigravity-plugin", "plugin.json"), JSON.stringify({ name: "atlas-compound", version: mine }));
      }
      const fake = write(join(TMP, "agy-bin", "agy"), '#!/bin/sh\n[ "$*" = "plugin list --json" ] || exit 2\nexec cat "$AGY_LIST"\n');
      chmodSync(fake, 0o755);
      const listing = join(TMP, "agy-list.json");
      const agyCopiesOf = (listed: unknown, withAgy = true): [number, string] => {
        writeFileSync(listing, JSON.stringify(listed));
        const shown = JSON.parse(copiesOf({ PATH: withAgy ? `${dirname(fake)}:${PATH}` : NO_BUN_PATH, AGY_LIST: listing }, TOOL, workspace).out);
        return [(shown.copies.antigravity ?? []).length, shown.warning ?? ""];
      };
      const entry = (on: boolean) => [{ name: "atlas-compound", enabled: on, version: mine, source: "local", path: userCopy }];
      expect(agyCopiesOf(entry(false))).toEqual([0, ""]);
      const on = agyCopiesOf(entry(true));
      expect([on[0], on[1].includes("logged twice"), on[1].includes("did not answer")]).toEqual([2, true, false]);
      for (const [listed, withAgy] of [[entry(false), false], [{ not: "a list" }, true]] as const) {
        const unsure = agyCopiesOf(listed, withAgy);
        expect([unsure[0], unsure[1].includes("did not answer")]).toEqual([2, true]);
      }
    }, 30_000);
  });
});

// What copies.ts reads for each agent, and the hook of each copy. Every copy an agent runs writes the
// event: none steps aside for another, whatever the agents' records say.
describe("the copies of the plugin an agent runs", () => {
  const root = join(TMP, "plugin-copies");
  const copies: Record<string, [string, string]> = {};
  const home = join(TMP, "copies-home");
  const project = join(TMP, "copies-proj");
  const event = { hook_event_name: "PostToolUse", session_id: "copies", cwd: join(project, "sub"), tool_name: "Bash", tool_use_id: "t1",
    tool_input: { command: "echo hi" } };

  // installed_plugins.json and settings.json in a scratch ~/.claude, as Claude Code writes them.
  function claudeRecord(at: string, names: string[], enabled: Record<string, boolean>): void {
    const plugins = Object.fromEntries(names.map((name) => [`atlas-compound@${name}`,
      [{ scope: "user", installPath: copies[name][1], version: copies[name][0], installedAt: "2030-01-02T03:04:05.000Z" }]]));
    write(join(at, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins }));
    write(join(at, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: Object.fromEntries(Object.entries(enabled).map(([k, v]) => [`atlas-compound@${k}`, v])) }));
  }

  beforeAll(() => {
    for (const [name, version] of [["old", "1.0.0"], ["new", "1.2.0"], ["twin", "1.2.0"], ["dev", "1.10.0"]]) {
      copies[name] = [version, pluginCopy(join(root, name, "atlas-compound", version), version)];
    }
    mkdirSync(join(project, "sub"), { recursive: true });
  }, 60_000);

  test.each([["1.0.0", "1.2.0"], ["1.9.0", "1.10.0"], ["1.0", "1.0.0"], ["1.0.0-rc1", "1.0.0-rc2"], ["2.0.0", "10.0.0"]])(
    "versions compare part by part, numbers by value: %p before %p", (a, b) => {
      expect(versionCompare(a, b)).toBeLessThan(0);
    });

  test("what each agent's records list", () => {
    withEnv({ HOME: home, CLAUDE_PROJECT_DIR: project }, () => {
      const listed = () => claudeCopies(event).map(([v]) => v).sort();
      expect(listed()).toEqual([]);
      claudeRecord(home, ["old", "new"], { old: true, new: true });
      expect(listed()).toEqual(["1.0.0", "1.2.0"]);
      claudeRecord(home, ["old", "new"], { old: true, new: false });
      expect(listed()).toEqual(["1.0.0"]);
      // The project's settings switch a copy off, from a subfolder.
      claudeRecord(home, ["old", "new"], { old: true, new: true });
      write(join(project, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "atlas-compound@new": false } }));
      expect(listed()).toEqual(["1.0.0"]);
      // Codex: config.toml read as TOML (quoted keys, literal strings, dotted keys).
      const codex = join(home, ".codex");
      for (const [market, name] of [["m1", "old"], ["m2", "new"], ["m3", "dev"]]) {
        cpSync(copies[name][1], join(codex, "plugins", "cache", market, "atlas-compound", copies[name][0]), { recursive: true });
      }
      write(join(codex, "config.toml"), 'model = "x"\nplugins."atlas-compound@m3".enabled = false\n'
        + "[plugins.'atlas-compound@m1']\nenabled = true\n\n"
        + '[plugins . "atlas-compound@m2" ]  # newer\n  enabled = true\n[other]\nenabled = false\n');
      expect(codexCopies({}).map(([v]) => v).sort()).toEqual(["1.0.0", "1.2.0"]);
      const work = join(TMP, "agy-copies-work");
      cpSync(copies.new[1], join(home, ".gemini", "config", "plugins", "atlas-compound"), { recursive: true });
      cpSync(copies.old[1], join(work, ".agents", "plugins", "atlas-compound"), { recursive: true });
      expect(agyCopies({ conversationId: "c", hookEventName: "PostToolUse", cwd: work, workspacePaths: [work] })).toHaveLength(2);
    });
  }, 30_000);

  test.each([["old", "new"], ["new", "twin"]])("two enabled copies (%s and %s): each copy, run, writes the event", (...pair) => {
    const box = join(TMP, `copies-${pair.join("-")}`);
    const data = join(box, "data");
    const cfg = write(join(box, "atlas.env"), `ATLAS_COMPOUND_DATA=${data}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_LOG=1\n`);
    claudeRecord(join(box, "home"), pair, Object.fromEntries(pair.map((name) => [name, true])));
    const lines = () => files(data).filter((p) => p.endsWith(".jsonl")).flatMap((p) => read(join(data, p)).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    for (const name of pair) {
      const before = lines().length;
      const done = spawnSync("sh", [join(copies[name][1], "scripts", "log-hook.sh")], {
        input: JSON.stringify(event), cwd: "/", encoding: "utf8", timeout: TIMEOUT,
        env: childEnv({ HOME: join(box, "home"), XDG_STATE_HOME: join(box, "state"), XDG_CACHE_HOME: join(box, "cache"), ATLAS_CONFIG: cfg, CLAUDE_PROJECT_DIR: project }),
      });
      expect([done.status, done.stdout, done.stderr, lines().length - before]).toEqual([0, "", "", 1]);
    }
  }, 60_000);
});

describe("JSON as Python writes it", () => {
  test("NaN, Infinity and -Infinity read as numbers, outside strings only; anything else as JSON.parse reads it", async () => {
    const { parsePy } = await import("./pyjson.ts");
    expect(parsePy('{"a": NaN, "b": [Infinity, -Infinity], "c": "NaN and Infinity", "d": 1.5}')).toEqual({ a: Number.NaN, b: [Infinity, -Infinity], c: "NaN and Infinity", d: 1.5 });
    expect(parsePy('{"q": "a \\" NaN", "n": NaN}')).toEqual({ q: 'a " NaN', n: Number.NaN });
    expect(parsePy('{"n": 12}', (_k, v, ctx) => (typeof v === "number" && ctx?.source === "12" ? 99 : v))).toEqual({ n: 99 });
    expect(() => parsePy("{nan}")).toThrow();
    expect(() => parsePy('{"a": 1')).toThrow();
  });
});
