// Checks for setup's check after `log on` (check-hook.ts) and the status line (statusline.sh):
// `bun test scripts` from the plugin's folder. The hook's own checks are in log/hook.test.ts, the list
// of installed copies is checked with setup's tools.
//
// Everything runs in a scratch folder with a scratch config, home and state folder: the real config,
// the real home and the network are never touched.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HERE = import.meta.dir;
const CHECK = join(HERE, "check-hook.ts");
const LINE = join(HERE, "statusline.sh");
const BUN = process.execPath;
const PATH = `${dirname(BUN)}:/usr/bin:/bin`;
const NO_BUN_PATH = "/usr/bin:/bin";
// Where log-hook.sh looks for Bun besides PATH and ~/.bun/bin: with Bun in one of them, a machine
// without Bun cannot be made here.
const SYSTEM_BUN = ["/usr/bin", "/bin", "/opt/homebrew/bin", "/usr/local/bin"].some((d) => existsSync(join(d, "bun")));

const TMP = realpathSync(mkdtempSync(join(tmpdir(), "scripts-test-")));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

// Every file under a folder (folders not), relative to it.
function files(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true }).map(String).filter((p) => !lstatSync(join(folder, p)).isDirectory()).sort();
}

// Every record under a data folder; throws on a line that is not JSON.
function records(folder: string): unknown[] {
  return files(folder).filter((p) => p.endsWith(".jsonl"))
    .flatMap((p) => readFileSync(join(folder, p), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
}

// A scratch home, state folder, cache and config.
class Box {
  readonly root: string;
  readonly home: string;
  readonly data: string;
  readonly cfg: string;

  constructor(name: string, config: (box: Box) => string = () => "") {
    this.root = join(TMP, name);
    this.home = join(this.root, "home");
    this.data = join(this.root, "data");
    this.cfg = join(this.root, "atlas.env");
    for (const part of ["home", "state", "cache"]) mkdirSync(join(this.root, part), { recursive: true });
    writeFileSync(this.cfg, config(this));
  }

  env(more: Record<string, string> = {}): Record<string, string> {
    return { PATH, HOME: this.home, XDG_STATE_HOME: join(this.root, "state"), XDG_CACHE_HOME: join(this.root, "cache"),
      XDG_CONFIG_HOME: join(this.root, "xdg"), ATLAS_CONFIG: this.cfg, ...more };
  }
}

describe("setup's check after `log on`", () => {
  const logging = (log: string) => (box: Box) => `ATLAS_COMPOUND_DATA=${box.data}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_LOG=${log}\n`;
  const check = (box: Box, args: string[], more: Record<string, string> = {}) =>
    spawnSync(BUN, ["--no-env-file", "--config=/dev/null", CHECK, ...args], { env: box.env(more), cwd: "/", encoding: "utf8", timeout: 60_000 });

  // [case, ATLAS_COMPOUND_LOG, PATH, Bun in ~/.bun/bin, first words printed]
  const CASES: [string, string, string, boolean, string][] = [
    ["Bun on PATH", "1", PATH, false, "LOGGED"],
    ["Bun in ~/.bun/bin only", "1", NO_BUN_PATH, true, "LOGGED"],
    ["the log off", "0", PATH, false, "NOT LOGGED: the log is off"],
  ];
  const NO_BUN: [string, string, string, boolean, string] = ["no Bun", "1", NO_BUN_PATH, false, "NOT LOGGED: no Bun"];

  const verdict = ([name, log, path, inHome, want]: [string, string, string, boolean, string]) => {
    const box = new Box(`check-${name.replace(/\W+/g, "-")}`, logging(log));
    if (inHome) {
      mkdirSync(join(box.home, ".bun", "bin"), { recursive: true });
      symlinkSync(BUN, join(box.home, ".bun", "bin", "bun"));
    }
    const before = files(box.home);
    const done = check(box, [box.cfg], { PATH: path });
    expect([done.status, done.stdout.startsWith(want), done.stderr, records(box.data), files(box.home)])
      .toEqual([want === "LOGGED" ? 0 : 1, true, "", [], before]);
  };

  test.each(CASES)("%s: it says so, and no line is left behind", (...row) => verdict(row), 60_000);
  test.skipIf(SYSTEM_BUN)("no Bun: it says so, and no line is left behind", () => verdict(NO_BUN), 60_000);

  test("in an empty home it writes nothing: the log is off there", () => {
    const box = new Box("check-empty");
    const at = { ATLAS_CONFIG: join(box.home, ".config", "atlas", ".env"), XDG_STATE_HOME: join(box.home, ".local", "state") };
    const done = check(box, [], { ...at, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
    expect([done.status, done.stdout.startsWith("NOT LOGGED: the log is off"), readdirSync(box.home)]).toEqual([1, true, []]);
  }, 30_000);
});

describe("the status line", () => {
  const box = new Box("statusline");
  const show = (data: unknown, cwd = TMP) => spawnSync(LINE, [], {
    input: typeof data === "string" ? data : JSON.stringify(data), cwd, env: box.env(), encoding: "utf8", timeout: 60_000,
  }).stdout;
  const window = (used: number) => ({ context_window_size: 200000, current_usage: { input_tokens: used, cache_read_input_tokens: 1000,
    cache_creation_input_tokens: null } });

  test("statusline.sh can be run as it is", () => {
    expect(() => accessSync(LINE, constants.X_OK)).not.toThrow();
  });

  test("the share of the window, colored from 40% and 70%, and a short id; nothing on bad input", () => {
    expect([show({ session_id: "1a2b3c4d-0000", context_window: window(19000) }), show({ session_id: "x", context_window: window(89000) }),
      show({ context_window: window(149000) }), show({ session_id: "ab\x1b[31mcd", context_window: null }), show("not json"), show("")])
      .toEqual(["10% context | session 1a2b3c4d", "\x1b[38;5;208m45% context\x1b[0m | session x", "\x1b[31m75% context\x1b[0m",
        "session ab31mc", "", ""]);
  }, 60_000);

  test("nothing from the working folder runs", () => {
    const folder = join(TMP, "sl-cwd");
    const marker = join(folder, "preloaded");
    mkdirSync(folder);
    writeFileSync(join(folder, "preload.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
    writeFileSync(join(folder, "bunfig.toml"), `preload = [${JSON.stringify(join(folder, "preload.ts"))}]\n`);
    // statusline.ts started by plain `bun` from there runs the preload, so the folder is a fair test.
    spawnSync(BUN, [join(HERE, "statusline.ts")], { input: "{}", cwd: folder, env: box.env(), timeout: 30_000 });
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
    expect([show({ session_id: "ab" }, folder), existsSync(marker)]).toEqual(["session ab", false]);
  }, 30_000);

  test("with Bun in ~/.bun/bin only, as an app started outside a shell has it, the line still shows", () => {
    const other = new Box("statusline-bun-home");
    mkdirSync(join(other.home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(other.home, ".bun", "bin", "bun"));
    const done = spawnSync(LINE, [], { input: JSON.stringify({ session_id: "ab" }), env: other.env({ PATH: NO_BUN_PATH }), encoding: "utf8", timeout: 30_000 });
    expect([done.status, done.stdout]).toEqual([0, "session ab"]);
  }, 30_000);

  test("nothing is written to the home folder", () => {
    expect(files(box.home)).toEqual([]);
  });
});
