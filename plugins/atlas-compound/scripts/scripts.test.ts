// Checks for setup's check after `log on` (check-hook.ts):
// `bun test scripts` from the plugin's folder. The hook's own checks are in log/hook.test.ts.
//
// Everything runs in a scratch folder with a scratch config, home and state folder: the real config,
// the real home and the network are never touched.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HERE = import.meta.dir;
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

// A scratch home, state folder and config, and the environment that points at them; Bun linked into
// ~/.bun/bin with `bunInHome`.
function box(name: string, config = "", bunInHome = false) {
  const root = join(TMP, name);
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  if (bunInHome) {
    mkdirSync(join(home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(home, ".bun", "bin", "bun"));
  }
  writeFileSync(join(root, "atlas.env"), config.replaceAll("{root}", root));
  const env = { PATH, HOME: home, XDG_STATE_HOME: join(root, "state"), XDG_CACHE_HOME: join(root, "cache"), XDG_CONFIG_HOME: join(root, "xdg"), ATLAS_CONFIG: join(root, "atlas.env") };
  return { root, home, cfg: env.ATLAS_CONFIG, env };
}

describe("setup's check after `log on`", () => {
  // [case, ATLAS_COMPOUND_LOG, PATH, Bun in ~/.bun/bin, first words printed]
  const CASES: [string, string, string, boolean, string][] = [
    ["Bun on PATH", "1", PATH, false, "LOGGED"],
    ["Bun in ~/.bun/bin only", "1", NO_BUN_PATH, true, "LOGGED"],
    ["the log off", "0", PATH, false, "NOT LOGGED: the log is off"],
  ];
  const verdict = ([name, log, path, inHome, want]: [string, string, string, boolean, string]) => {
    const b = box(`check-${name.replace(/\W+/g, "-")}`, `ATLAS_COMPOUND_DATA={root}/data\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_LOG=${log}\n`, inHome);
    const before = files(b.home);
    const done = spawnSync(BUN, ["--no-env-file", "--config=/dev/null", join(HERE, "check-hook.ts"), b.cfg], { env: { ...b.env, PATH: path }, cwd: "/", encoding: "utf8", timeout: 60_000 });
    // The check removes the line it sent: nothing is left in the data folder or the home folder.
    expect([done.status, done.stdout.startsWith(want), done.stderr, files(join(b.root, "data")).filter((p) => p.endsWith(".jsonl")), files(b.home)])
      .toEqual([want === "LOGGED" ? 0 : 1, true, "", [], before]);
  };

  test.each(CASES)("%s: it says so, and no line is left behind", (...row) => verdict(row), 60_000);
  test.skipIf(SYSTEM_BUN)("no Bun: it says so", () => verdict(["no Bun", "1", NO_BUN_PATH, false, "NOT LOGGED: no Bun"]), 60_000);
});

