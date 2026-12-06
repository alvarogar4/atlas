// The wrapper around `claude plugin eval`: the native command it builds, the import of a recorded
// result, and the CLI driven with a stand-in for `claude` (no model call). Everything runs in a
// throwaway home, state, cache and config, with git pointed at a decoy repository.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadJson, writeJson } from "./agents.ts";
import * as pe from "./plugin-eval.ts";
import { workDir } from "./run.ts";
import { treeDigest } from "./versions.ts";

const HERE = import.meta.dir;
const RECORDED = join(HERE, "fixtures/plugin-eval", pe.RESULT);
const EXAMPLE = join(HERE, "../../../examples/tide-desk");
const TOOL = join(HERE, "plugin-eval.ts");
const token = () => ["gh", "p_", "a1B2".repeat(9)].join("");
const version = { kind: "path", path: "/p/tide-desk", commit: null, tree_sha256: "3".repeat(64) };
const saved = { ...process.env };
let tmp = "";

// The native command, as far as the wrapper sees it: it writes a result, a report, logs (UTF-8,
// Latin-1, and the UTF-16 and UTF-32 files in TEXTS) and an image into --output-dir, some of them
// holding a credential in their text or their name, and ends with FAKE_EXIT. With HANG set it writes
// its process group there and waits.
const STAND_IN = String.raw`#!/bin/sh
out=""; keep=""; prev=""
for a in "$@"; do
  [ "$prev" = "--output-dir" ] && out="$a"
  [ "$a" = "--no-publish" ] && keep=1
  prev="$a"
done
[ -n "$keep" ] || { echo "would publish" >&2; exit 9; }
[ -z "$ATLAS_MACHINE$ATLAS_COMPOUND_LOG" ] || { echo "Atlas keys reached the command" >&2; exit 8; }
[ -z "$GIT_DIR$GIT_INDEX_FILE$GIT_WORK_TREE" ] || { echo "git pointed elsewhere" >&2; exit 7; }
[ -z "$CLAUDE_CODE_ENABLE_TELEMETRY$OTEL_LOGS_EXPORTER" ] || { echo "telemetry on" >&2; exit 6; }
printf '%s\n' "$@" > "$out/argv.txt"
[ ! -f "$FIXTURE" ] || cp "$FIXTURE" "$out/aggregate-result.json"
t=gh; t="$t"p_; for i in 1 2 3 4 5 6 7 8 9; do t="$t"a1B2; done
printf '<p>GITHUB_TOKEN=%s</p>\n' "$t" > "$out/report.html"
printf 'log\000 GITHUB_TOKEN=%s\n' "$t" > "$out/stderr.txt"
printf '\211PNG\r\n\032\n\000\000\000\rIHDR' > "$out/image.png"
printf 'caf\351 GITHUB_TOKEN=%s\n' "$t" > "$out/latin1.log"
for f in "$TEXTS"/*; do [ ! -f "$f" ] || cp "$f" "$out/"; done
u=gh; u="$u"p_; for i in 1 2 3 4 5 6 7 8 9; do u="$u"b2C3; done
printf 'one\n' > "$out/note-$t.md"
printf 'two\n' > "$out/note-$u.md"
mkdir -p "$out/run-$t" && printf 'three\n' > "$out/run-$t/inner.txt"
[ -z "$ALTER" ] || printf 'changed\n' > "$3/added.md"
if [ -n "$HANG" ]; then echo $$ > "$HANG"; sleep 60; fi
[ -n "$FAKE_EXIT" ] || FAKE_EXIT=0
exit "$FAKE_EXIT"
`;

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].includes(k)) env[k] = v;
  return env;
}

function env(extra: Record<string, string> = {}): Record<string, string> {
  const decoy = join(tmp, "decoy");
  return {
    ...cleanEnv(),
    PATH: `${join(tmp, "bin")}:${process.env.PATH}`,
    FIXTURE: RECORDED,
    TEXTS: join(tmp, "texts"),
    GIT_DIR: join(decoy, ".git"),
    GIT_INDEX_FILE: join(decoy, ".git/index"),
    GIT_WORK_TREE: decoy,
    ATLAS_COMPOUND_LOG: "1",
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    ...extra,
  };
}

const BUN = [process.execPath, "--no-env-file", "--config=/dev/null", TOOL];

function cli(args: string[], extra: Record<string, string> = {}): { status: number; stderr: string } {
  const done = spawnSync(BUN[0], [...BUN.slice(1), ...args], { cwd: tmp, env: env(extra), encoding: "utf8", timeout: 120_000 });
  return { status: done.status ?? -1, stderr: done.stderr };
}

// Every published file of a run, by its path below raw/, with its text.
function published(out: string): Record<string, string> {
  const raw = join(out, "raw");
  const paths = readdirSync(raw, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(raw.length + 1));
  return Object.fromEntries(paths.sort().map((path) => [path, readFileSync(join(raw, path), "latin1")]));
}

// The published files that hold the test credential in their text or their path: none, on every way out.
const holding = (out: string) => Object.entries(published(out)).filter(([path, text]) => (path + text).includes(token())).map(([path]) => path);

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "plugin-eval-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
  mkdirSync(join(tmp, "home"));
  mkdirSync(join(tmp, "bin"));
  mkdirSync(join(tmp, "decoy"));
  Object.assign(process.env, {
    HOME: join(tmp, "home"),
    XDG_STATE_HOME: join(tmp, "state"),
    XDG_CACHE_HOME: join(tmp, "cache"),
    XDG_CONFIG_HOME: join(tmp, "config"),
    ATLAS_CONFIG: join(tmp, "atlas.env"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  });
  writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
  writeFileSync(join(tmp, "bin/claude"), STAND_IN);
  // Logs in UTF-16 and UTF-32, each with its byte order mark.
  const text = `\ufeffGITHUB_TOKEN=${token()}\n`;
  const utf32 = (little: boolean) =>
    Buffer.concat(
      [...text].map((c) => {
        const unit = Buffer.alloc(4);
        if (little) unit.writeUInt32LE(c.codePointAt(0) ?? 0);
        else unit.writeUInt32BE(c.codePointAt(0) ?? 0);
        return unit;
      }),
    );
  mkdirSync(join(tmp, "texts"));
  writeFileSync(join(tmp, "texts/utf16le.log"), Buffer.from(text, "utf16le"));
  writeFileSync(join(tmp, "texts/utf16be.log"), Buffer.from(text, "utf16le").swap16());
  writeFileSync(join(tmp, "texts/utf32le.log"), utf32(true));
  writeFileSync(join(tmp, "texts/utf32be.log"), utf32(false));
  chmodSync(join(tmp, "bin/claude"), 0o755);
});

afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(tmp, { recursive: true, force: true });
});

describe("the native command", () => {
  test("never publishes, and runs under one cost ceiling", () => {
    const argv = pe.command("/w/plugin", "/r/raw", 1.5, ["--runs", "1"]);
    expect([argv.slice(0, 4), argv.includes("--no-publish"), argv[argv.indexOf("--max-cost-usd") + 1], argv.filter((a) => a === "--max-cost-usd").length, argv[argv.indexOf("--output-dir") + 1], argv.slice(-2)]).toEqual([
      ["claude", "plugin", "eval", "/w/plugin"],
      true,
      "1.5",
      1,
      "/r/raw",
      ["--runs", "1"],
    ]);
  });

  test("a flag the wrapper sets, or a ceiling that is not a positive finite number, is refused", () => {
    for (const extra of [["--publish-report"], ["--output-dir", "/x"], ["--no-publish"], ["--json"], ["--max-cost-usd", "50"], ["--max-cost-usd=50"]])
      expect(() => pe.command("/w/plugin", "/r/raw", 1.5, extra)).toThrow("set by this wrapper");
    for (const cost of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => pe.command("/w/plugin", "/r/raw", cost, [])).toThrow("positive, finite");
  });
});

describe("importing a result", () => {
  const imported = (out: string, data: unknown, exitCode: number | null = 0, plugin = "tide-desk") => {
    writeJson(join(out, "raw", pe.RESULT), data);
    const made = pe.importResult(out, plugin, "v", version, exitCode);
    return [made.status, made.complete];
  };

  test("a recorded result is filed like a harness run: two arms as two versions, one row per arm run", () => {
    const out = join(tmp, "native-out");
    mkdirSync(join(out, "raw"), { recursive: true });
    cpSync(RECORDED, join(out, "raw", pe.RESULT));
    const manifest = pe.importResult(out, "tide-desk", "v", version, 0, "2030-03-14T09:00:00Z");
    const result = loadJson(RECORDED);
    const rows = readFileSync(join(out, "derived/trials.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const runs = result.cases.reduce((n: number, c: any) => n + (c.arms.with?.length ?? 0) + (c.arms.without?.length ?? 0), 0);
    expect([manifest.run_id, manifest.machine, manifest.plugin, manifest.suite, manifest.status, manifest.complete]).toEqual(["native-out", "box-a", "tide-desk", "plugin-eval", "complete", true]);
    expect([Object.keys(manifest.versions).sort(), manifest.baseline, Object.keys(manifest.agents), manifest.cases]).toEqual([["none", "v"], "none", ["claude"], result.cases.length]);
    expect([manifest.native.overallScore, manifest.native.exit_code, manifest.native.declared_runs]).toEqual([result.aggregates.overallScore, 0, runs]);
    expect([rows.length, new Set(rows.map((r) => r.version)), manifest.counts]).toEqual([runs, new Set(["none", "v"]), { ok: runs }]);
    expect(existsSync(join(out, "report.md"))).toBe(true);
  });

  test("complete means exit code 0, the shape of a result, and every arm run it declares", () => {
    const out = join(tmp, "native-shapes");
    mkdirSync(join(out, "raw"), { recursive: true });
    const result = loadJson(RECORDED);
    const short = structuredClone(result);
    short.cases[0].arms.without.pop();
    expect(imported(out, { ...result, partial: true }, 2)).toEqual(["failed", false]);
    expect(imported(out, result, 1)).toEqual(["failed", false]);
    expect(imported(out, result, null)).toEqual(["failed", false]);
    expect(imported(out, short, 0)).toEqual(["failed", false]);
    expect(imported(out, result, 0)).toEqual(["complete", true]);
    for (const data of [{}, { ...result, cases: [] }, []]) expect(() => imported(out, data)).toThrow("does not have the shape");
    expect(() => imported(out, result, 0, "pier-notes")).toThrow("not for pier-notes");
    rmSync(join(out, "raw", pe.RESULT));
    expect(() => pe.importResult(out, "tide-desk", "v", version, 1)).toThrow(pe.RESULT);
  });
});

describe("the CLI", () => {
  const cmd = (out: string) => ["--plugin", "tide-desk", "--version", `example=path:${EXAMPLE}`, "--out", out, "--max-cost-usd", "1.5", "--trust-plugin", "--", "--runs", "1"];

  test("a wrapped run: a copy of the plugin, unpublished, its files published with credentials redacted in their text and their names", () => {
    const out = join(tmp, "native-cli");
    const digest = treeDigest(EXAMPLE);
    const done = cli(cmd(out));
    expect(done.status).toBe(0);
    const argv = readFileSync(join(out, "raw/argv.txt"), "utf8").trim().split("\n");
    expect([argv.slice(0, 2), argv[2].startsWith(workDir(out)), argv.includes("--no-publish"), argv.filter((a) => a === "--max-cost-usd").length, argv.includes("--trust-plugin"), argv.slice(-2)]).toEqual([
      ["plugin", "eval"],
      true,
      true,
      1,
      true,
      ["--runs", "1"],
    ]);
    const manifest = loadJson(join(out, "manifest.json"));
    expect([manifest.status, manifest.complete, manifest.versions.example.kind, manifest.versions.example.tree_sha256, manifest.native.exit_code]).toEqual(["complete", true, "path", digest, 0]);
    expect([treeDigest(EXAMPLE), existsSync(workDir(out))]).toEqual([digest, false]);
    expect([readFileSync(join(out, "raw/stderr.txt")), readFileSync(join(out, "raw/latin1.log")), readFileSync(join(out, "raw/image.png"))]).toEqual([
      Buffer.from("log\0 GITHUB_TOKEN=[redacted]\n"),
      Buffer.from("caf� GITHUB_TOKEN=[redacted]\n"),
      Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1"),
    ]);
    // Text in UTF-16 or UTF-32 is read as its byte order mark says, and published as UTF-8.
    const logs = ["utf16le", "utf16be", "utf32le", "utf32be"].map((name) => readFileSync(join(out, `raw/${name}.log`), "utf8"));
    expect(logs).toEqual(Array(4).fill("GITHUB_TOKEN=[redacted]\n"));
    const named = Object.keys(published(out)).filter((path) => /note|run-/.test(path));
    expect([named, named.map((path) => readFileSync(join(out, "raw", path), "utf8"))]).toEqual([
      ["note-[redacted].2.md", "note-[redacted].md", "run-[redacted]/inner.txt"],
      ["two\n", "one\n", "three\n"],
    ]);
    expect(holding(out)).toEqual([]);
  });

  test("every way out of the native command leaves its files redacted", async () => {
    // A case below the threshold, a command that wrote no result, and a copy of the plugin that changed.
    for (const [name, extra, rc] of [
      ["native-low", { FAKE_EXIT: "1" }, 1],
      ["native-absent", { FAKE_EXIT: "1", FIXTURE: join(tmp, "missing.json") }, 1],
      ["native-altered", { ALTER: "1" }, 1],
    ] as [string, Record<string, string>, number][]) {
      const out = join(tmp, name);
      const done = cli(cmd(out), extra);
      expect([name, done.status, loadJson(join(out, "manifest.json")).status, "report.html" in published(out), holding(out), existsSync(workDir(out))]).toEqual([name, rc, "failed", true, [], false]);
    }
    // An interrupt while the native command runs: it ends with its process group, and what it wrote is published redacted.
    const out = join(tmp, "native-stopped");
    const hang = join(tmp, "native-hang");
    const proc = spawn(BUN[0], [...BUN.slice(1), ...cmd(out)], { cwd: tmp, env: env({ HANG: hang }), stdio: "ignore", detached: true });
    const done = new Promise<number | null>((resolve) => proc.on("close", (code) => resolve(code)));
    let group = 0;
    try {
      const until = Date.now() + 30_000;
      while (!(existsSync(hang) && readFileSync(hang, "utf8").trim()) && Date.now() < until) await Bun.sleep(20);
      group = Number(readFileSync(hang, "utf8"));
      proc.kill("SIGTERM");
      expect(await done).toBe(1);
    } finally {
      try {
        process.kill(-(proc.pid as number), "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    const left = spawnSync("ps", ["-eo", "pgid="], { encoding: "utf8" }).stdout.split("\n").filter((pgid) => Number(pgid) === group);
    expect([group > 0, left]).toEqual([true, []]);
    expect([loadJson(join(out, "manifest.json")).status, "report.html" in published(out), holding(out), existsSync(workDir(out))]).toEqual(["interrupted", true, [], false]);
  }, 60_000);

  test("a refused command stops before anything is touched", () => {
    const out = join(tmp, "native-cli");
    const kept = ["raw/aggregate-result.json", "manifest.json"].map((name) => readFileSync(join(out, name)));
    const base = cmd(out);
    const at = base.indexOf("--max-cost-usd");
    for (const [argv, text] of [
      [base, "already holds a native result"],
      [[...base, "--publish-report"], "set by this wrapper"],
      [[...base, "--max-cost-usd", "500"], "set by this wrapper"],
      [[...base.slice(0, at + 1), "nan", ...base.slice(at + 2)], "positive, finite"],
    ] as [string[], string][]) {
      const done = cli(argv, { FAKE_EXIT: "1" });
      expect([done.status !== 0, done.stderr.includes(text), ["raw/aggregate-result.json", "manifest.json"].map((name) => readFileSync(join(out, name))).every((b, i) => b.equals(kept[i]))]).toEqual([
        true,
        true,
        true,
      ]);
    }
    for (const spec of [`none=path:${EXAMPLE}`, "none"]) {
      const named = cli(["--plugin", "tide-desk", "--version", spec, "--out", join(tmp, "native-none")]);
      expect([named.status !== 0, named.stderr.includes("`none` is the native arm"), existsSync(join(tmp, "native-none"))]).toEqual([true, true, false]);
    }
  });

  test("a result filed by hand is redacted where it is", () => {
    const out = join(tmp, "native-import");
    mkdirSync(join(out, "raw"), { recursive: true });
    cpSync(RECORDED, join(out, "raw", pe.RESULT));
    writeFileSync(join(out, "raw/report.html"), `<p>GITHUB_TOKEN=${token()} </p>\n`);
    const done = cli(["--plugin", "tide-desk", "--version", `example=path:${EXAMPLE}`, "--out", out, "--import-only"]);
    // Filed with no exit code: the result is kept, and never complete.
    expect([done.status, loadJson(join(out, "manifest.json")).complete, readFileSync(join(out, "raw/report.html"), "utf8")]).toEqual([0, false, "<p>GITHUB_TOKEN=[redacted] </p>\n"]);
  });

  test("the default command runs a copy of the configured source and keeps its results in its private folder; --repo picks the checkout", () => {
    const checkout = (repo: string) => {
      mkdirSync(join(repo, ".claude-plugin"), { recursive: true });
      cpSync(EXAMPLE, join(repo, "plugins/tide-desk"), { recursive: true });
      writeFileSync(join(repo, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harbor-market", plugins: [{ name: "tide-desk", source: "./plugins/tide-desk" }] }));
      spawnSync("git", ["-C", repo, "init", "-q"], { env: cleanEnv(), encoding: "utf8" });
      return repo;
    };
    const [repo, fork] = [checkout(join(tmp, "repo")), checkout(join(tmp, "fork"))];
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_COMPOUND_REPO=${fork}\nATLAS_MACHINE=box-a\n`);
    try {
      const done = cli(["--plugin", "tide-desk"]);
      const root = join(repo, ".compound/.local/tide-desk/evals/box-a");
      const [made] = readdirSync(root);
      const manifest = loadJson(join(root, made, "manifest.json"));
      expect([done.status, /^\d{4}-\d\d-\d\d-\d{6}-plugin-eval-[0-9a-f]{4}$/.test(made), manifest.complete, manifest.versions.current.path]).toEqual([0, true, true, join(repo, "plugins/tide-desk")]);
      // With --repo, the default version is that checkout's copy of the plugin, and its results stay there.
      const forked = cli(["--plugin", "tide-desk", "--repo", fork]);
      const theirs = join(fork, ".compound/.local/tide-desk/evals/box-a");
      const [run] = readdirSync(theirs);
      expect([forked.status, loadJson(join(theirs, run, "manifest.json")).versions.current.path, readdirSync(root)]).toEqual([0, join(fork, "plugins/tide-desk"), [made]]);
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  });
});
