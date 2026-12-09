// Scoring: the self-test trials, the decision, the gates, the run summary and the judges
// (stand-ins, no model call), in a throwaway home, state, cache and config.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flock, LOCK_EX } from "../../setup/tools/lock.ts";
import { artifact, type Data, loadJson, writeJson } from "./agents.ts";
import * as run from "./run.ts";
import * as score from "./score.ts";
import { COLUMNS as RETRIEVAL } from "./scorers/retrieval.ts";
import { loadSuite } from "./suite.ts";

const HERE = import.meta.dir;
const FIX = join(HERE, "fixtures");
const WORKSPACE = "/fixture/vault";
const PLUGIN = "pier-notes";
const token = () => ["gh", "p_", "a1B2".repeat(9)].join("");

let tmp = "";
const saved = { ...process.env };
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-score-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
  mkdirSync(join(tmp, "home/.codex"), { recursive: true });
  writeFileSync(join(tmp, "home/.codex/auth.json"), "{}");
  Object.assign(process.env, { HOME: join(tmp, "home"), XDG_STATE_HOME: join(tmp, "state"), XDG_CACHE_HOME: join(tmp, "cache"),
    XDG_CONFIG_HOME: join(tmp, "config"), ATLAS_CONFIG: join(tmp, "atlas.env"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(tmp, { recursive: true, force: true });
});

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const manifestOf = (out: string) => loadJson(join(out, "manifest.json"));
const failedGates = (out: string, version = "pr") => manifestOf(out).gates[version].filter((g: Data) => !g.passed).map((g: Data) => g.gate);
const update = (out: string, fields: Data) => writeJson(join(out, "manifest.json"), { ...manifestOf(out), ...fields });

// The config names `repo` as a checkout while `body` runs.
async function inRepo<T>(repo: string, body: () => Promise<T>, more = ""): Promise<T> {
  writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n${more}`);
  return await body().finally(() => writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n"));
}

// The invented trials ({agent-version-case: [arrival times, stream, status if not ok]}), laid out as a run lays them out.
function unpack(out: string, cases = join(FIX, "retrieval-cases.json")): void {
  const { manifest, trials } = loadJson(join(FIX, "selftest-trials.json"));
  mkdirSync(join(out, "raw/runs"), { recursive: true });
  for (const [name, [times, stream, status = "ok"]] of Object.entries(trials as Record<string, string[]>)) {
    const [agent, version, testCase] = name.split("-");
    const base = join(out, "raw/runs", `${name}-r1`);
    writeFileSync(`${base}.jsonl`, stream);
    writeFileSync(`${base}.times`, times.replaceAll(" ", "\n") + "\n");
    writeJson(`${base}.meta.json`, { agent, version, case: testCase, rep: 1, rc: status === "ok" ? 0 : 1, secs: status === "ok" ? 4.1 : 0.35, status });
    if (status === "ok") writeJson(`${base}.files.json`, []);
  }
  const sha = sha256(cases);
  const plan = ["claude", "codex", "grok"].flatMap((a) => ["c01", "c02", "c03", "c04"].flatMap((c) => ["main", "pr"].map((v) => [a, v, c, 1])));
  writeJson(join(out, "manifest.json"), { ...manifest, cases_path: cases, cases_sha256: sha, cases_sha256_end: sha, versions_changed: [], plan });
}

type Table = Record<string, [(boolean | null)[], (boolean | null)[]]>;

// {case: (baseline repeats, new repeats)} as scored rows of one agent; null is a repeat that did not run.
function rowsOf(table: Table): Data[] {
  return Object.entries(table).flatMap(([c, pair]) => (["old", "new"] as const).flatMap((v, side) =>
    pair[side].flatMap((p, i) => (p === null ? [] : [{ agent: "claude", version: v, case: c, rep: i + 1, metrics: { passed: p } }]))));
}

// A content run on disk, built from the pass or fail of each trial.
function contentRun(name: string, table: Table, options: { regression?: string[]; shared?: string[]; statuses?: Data; answer?: (v: string, c: string) => string; extra?: Data } = {}): string {
  const out = join(tmp, name);
  mkdirSync(join(out, "raw/runs"), { recursive: true });
  mkdirSync(join(out, "raw/smoke"));
  const cases = join(tmp, `${name}-cases.json`);
  writeJson(cases, { suite: name, scorer: "content", cases: Object.keys(table).map((c) => ({ id: c, kind: "k", prompt: "q",
    regression: (options.regression ?? []).includes(c), expect: { answer_matches: ["yes"] }, ...((options.shared ?? []).includes(c) ? { private: false } : {}) })) });
  for (const r of rowsOf(table)) {
    const base = join(out, "raw/runs", `claude-${r.version}-${r.case}-r${r.rep}`);
    const status = options.statuses?.[r.version] ?? "ok";
    writeJson(artifact(base, ".meta.json"), { agent: "claude", version: r.version, case: r.case, rep: r.rep, rc: 0, secs: 1.0, status, isolated: true });
    const answer = options.answer ? options.answer(r.version, r.case) : r.metrics.passed ? "yes" : "no";
    writeJson(artifact(base, ".record.json"), { agent: "claude", answer, calls: [], usage: { input_tokens: 10, output_tokens: 2 }, cost_usd: 0.01, session_ok: true });
    writeJson(artifact(base, ".files.json"), []);
  }
  const sha = sha256(cases);
  writeJson(join(out, "manifest.json"), { run_id: name, machine: "box-a", plugin: PLUGIN, suite: name, scorer: "content", status: "running",
    started: "2030-03-14T09:00:00Z", harness: "atlas-compound-evals/3", versions: { old: { kind: "none" }, new: { kind: "path", path: "/p" } },
    agents: { claude: { cli: "x", model: "m" } }, baseline: "old", primary: "claude", reps: Math.max(...Object.values(table).map((p) => p[0].length)),
    plan: Object.entries(table).flatMap(([c, pair]) => pair[0].flatMap((_, i) => ["old", "new"].map((v) => ["claude", v, c, i + 1]))),
    smoke: { "claude/old": "ok", "claude/new": "ok" }, cases_path: cases, versions_changed: [], cases_sha256: sha, cases_sha256_end: sha, ...options.extra });
  return out;
}

const T = [true];
const F = [false];
const won = (n: number): Table => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, [F, T]]));

describe("the self-test trials", () => {
  test("each trial scores as before: retrieval metrics, tokens and cost", () => {
    const out = join(tmp, "scoring");
    unpack(out);
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    const [rows, failed] = score.readRuns(out, spec, WORKSPACE, score.planned(manifestOf(out)));
    expect([rows.length, failed.map((m) => [m.agent, m.version, m.case, m.status])]).toEqual([23, [["codex", "pr", "c03", "quota"]]]);
    const stale = [0, 0, 0, true, true, 1, null, null, null, null, 0, null, false];
    const direct = [1, 1, 1, false, false, 1, 1, 2.5, 1, 2.5, 0, null, true];
    const felt = [1, 1, null, false, false, 1, 1, 2.5, 1, 2.5, 0, null, true];
    const exact = [1, 1, null, false, false, 1, 1, 1.4, null, null, 0, "grep", true];
    const one = [1 / 3, 1 / 3, null, false, false, 1, 1, 2.5, 1, 2.5, 0, null, false];
    const only = [1, 1, 1, false, false, 1, 1, 1.4, null, null, 0, "grep", true];
    const expected: Record<string, unknown[][][]> = {
      claude: [[stale, [1, 1, 1, false, false, 2, 1, 1.4, 2, 2.5, 0, "qmd_query", true]],
        [[1, 1, 0, true, false, 1, 1, 1.4, null, null, 0, "grep", false], only], [felt, felt], [one, exact]],
      codex: [[stale, [1, 1, 1, false, false, 3, 2, 1.4, 3, 2.5, 0, "grep", true]],
        [direct, [1, 1, 1, false, false, 2, 2, 1.4, null, null, 1, "grep", true]], [exact, []], [exact, one]],
      grok: [[stale, [1, 1, 1, false, false, 2, 1, 1.4, 2, 2.5, 0, "grep", true]], [direct, direct],
        [felt, [1, 1, null, false, false, 1, 1, 0.9, null, null, 0, "grep", true]], [exact, exact]],
    };
    const fields = ["found", "surfaced", "latest", "stale_only", "superseded_only", "calls", "calls_to_relevant", "secs_to_relevant",
      "opened_calls", "opened_secs", "waste", "first_search", "passed"];
    const byId = new Map(rows.map((r) => [`${r.agent} ${r.case} ${r.version}`, r]));
    for (const [agent, trials] of Object.entries(expected)) {
      trials.forEach((pair, i) => ["main", "pr"].forEach((v, side) => {
        const key = `${agent} c0${i + 1} ${v}`;
        if (!pair[side].length) return expect(byId.has(key)).toBe(false);
        const m = byId.get(key)?.metrics;
        expect([key, ...fields.map((f) => m[f])]).toEqual([key, ...pair[side]]);
        expect([m.usage.input_tokens, m.usage.output_tokens, m.cost_usd]).toEqual(
          [{ claude: 110, codex: 100, grok: 103 }[agent], { claude: 21, codex: 22, grok: 24 }[agent], agent === "claude" ? 0.31 : null]);
      }));
    }
    const trial = (agent: string, c: string) => byId.get(`${agent} ${c} pr`) ?? {};
    expect(trial("codex", "c01").metrics.research).toBe(1);
    expect(trial("claude", "c01").metrics.counts).toEqual({ skill: 1, qmd_query: 1, qmd_get: 1 });
    expect(trial("codex", "c02").metrics.wasted_notes).toEqual(["resources/ink-mix.md"]);
  });

  test("the command prints the report, writes a second copy only to a new file, and reparsing agrees", () => {
    const out = join(tmp, "scoring");
    const cli = (...args: string[]) => spawnSync(process.execPath, ["--no-env-file", "--config=/dev/null", join(HERE, "score.ts"), "--out", out,
      "--cases", join(FIX, "retrieval-cases.json"), "--workspace", WORKSPACE, ...args], { cwd: tmp, encoding: "utf8" });
    const done = cli("--report", join(tmp, "copy.md"));
    const report = done.stdout;
    expect([done.status, report]).toEqual([0, readFileSync(join(out, "report.md"), "utf8")]);
    expect(readFileSync(join(tmp, "copy.md"), "utf8")).toBe(report);
    for (const line of ["| codex | pr | c03 | 1 | quota |", "| main | pr | Overall | 1 | 7 | 3 | 0.0703125 |", "| main | pr | claude | 3 | 0 | 1 | 0.25 | - |",
      "| claude | pr | 4 | 4 | 100.0% | 51.0% to 100.0% |", "| claude | main | 1 | 4 | 25.0% | 4.6% to 69.9% |", "2030-03-14", "1 FAILED", "## Flags", "superseded_only"]) {
      expect(report).toContain(line);
    }
    expect(report.trimEnd().split("\n").at(-1)).toMatch(/^\*\*No evidence\*\*: `pr` against the baseline `main` on claude\..*fewer than 6/);
    expect([report.includes("box-a"), report.includes(FIX)]).toEqual([false, false]);
    const kept = ["manifest.json", "report.md"].map((name) => readFileSync(join(out, name), "utf8"));
    const refused = cli("--report", join(tmp, "copy.md"));
    expect([refused.status, refused.stderr.includes("name a new file")]).toEqual([1, true]);
    expect(["manifest.json", "report.md"].map((name) => readFileSync(join(out, name), "utf8"))).toEqual(kept);
    expect(cli("--report", join(tmp, "copy-again.md"), "--reparse").stdout).toBe(report);
    const manifest = manifestOf(out);
    expect([manifest.status, manifest.complete, manifest.verdicts.map((v: Data) => [v.label, v.wins, v.losses, v.ties])]).toEqual(["complete", true, [["No evidence", 3, 0, 1]]]);
    expect(manifest.gates.pr.map((g: Data) => g.passed)).toEqual(Array(7).fill(true));
  });

  test("the derived rows: one per trial, flat, and one per trial pair and case pair", () => {
    const out = join(tmp, "scoring");
    const trials = readFileSync(join(out, "derived/trials.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect([trials.length, ...new Set(trials.map((t) => [t.run_id, t.machine, t.plugin, t.suite].join(" ")))]).toEqual([24, "2030-03-14-0900-pier box-a pier-notes pier"]);
    const quota = trials.find((t) => t.status === "quota");
    expect([quota.agent, quota.case, quota.passed, "found" in quota]).toEqual(["codex", "c03", null, false]);
    const row = trials.find((t) => t.agent === "claude" && t.version === "pr" && t.case === "c01");
    expect([row.passed, row.kind, row.split, row.rep, row.secs, row.found, row.counts_qmd_query, row.input_tokens, row.cost_usd])
      .toEqual([true, "recency", "dev", 1, 4.1, 1, 1, 110, 0.31]);
    expect(trials.some((t) => Object.values(t).some((v) => typeof v === "object" && v !== null && !Array.isArray(v)))).toBe(false);
    const pairs = readFileSync(join(out, "derived/pairs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect([pairs.filter((p) => p.level === "trial").length, pairs.filter((p) => p.level === "case").length]).toEqual([11, 11]);
    const c = pairs.find((p) => p.level === "case" && p.agent === "claude" && p.case === "c01");
    expect([c.a, c.b, c.winner, c.a_share, c.b_share]).toEqual(["main", "pr", "pr", 0, 1]);
  });

  test("gates: a changed cases file, a failed smoke check, changed versions and a missing trial", async () => {
    const out = join(tmp, "scoring");
    const args = { cases: join(FIX, "retrieval-cases.json"), workspace: WORKSPACE };
    const changed = join(tmp, "changed.json");
    writeFileSync(changed, readFileSync(join(FIX, "retrieval-cases.json"), "utf8").replace('"as_of"', '"as_of" '));
    const kept = ["manifest.json", "report.md", "derived/trials.jsonl"].map((p) => readFileSync(join(out, p), "utf8"));
    await expect(score.finish(out, { ...args, cases: changed, judge: true })).rejects.toThrow("not the cases file this run was planned with");
    expect(["manifest.json", "report.md", "derived/trials.jsonl"].map((p) => readFileSync(join(out, p), "utf8"))).toEqual(kept);
    const original = manifestOf(out);
    update(out, { cases_sha256_end: "0".repeat(64) });
    await score.finish(out, args);
    expect(failedGates(out)).toEqual(["Cases file unchanged"]);
    update(out, { cases_sha256_end: original.cases_sha256_end, smoke: { ...original.smoke, "claude/pr": "error" }, versions_changed: ["pr"] });
    const missing = join(out, "raw/runs/claude-pr-c04-r1.meta.json");
    const marker = readFileSync(missing, "utf8");
    rmSync(missing);
    await score.finish(out, args);
    expect(failedGates(out)).toEqual(["Smoke checks", "Versions unchanged", "Every planned trial has a result"]);
    expect([manifestOf(out).status, manifestOf(out).complete]).toEqual(["failed", false]);
    writeFileSync(missing, marker);
    update(out, { smoke: original.smoke, versions_changed: [] });
  });

  test("a trial with no file listing or still running is no result, two models fail a gate, and a locked folder is not scored", async () => {
    const out = join(tmp, "scoring");
    const args = { cases: join(FIX, "retrieval-cases.json"), workspace: WORKSPACE };
    const runs = join(out, "raw/runs");
    const kept = readFileSync(join(runs, "claude-pr-c03-r1.meta.json"), "utf8");
    rmSync(join(runs, "claude-pr-c03-r1.files.json"));
    await score.finish(out, args);
    expect(failedGates(out)).toEqual(["Infra failures", "Every planned trial has a result"]);
    expect([manifestOf(out).complete, manifestOf(out).status, manifestOf(out).counts]).toEqual([false, "failed", { ok: 22, quota: 1 }]);
    writeJson(join(runs, "claude-pr-c03-r1.files.json"), []);
    writeJson(join(runs, "claude-pr-c03-r1.meta.json"), { ...JSON.parse(kept), status: "running" });
    await score.finish(out, args);
    const gate = manifestOf(out).gates.pr.find((g: Data) => g.gate === "Every planned trial has a result");
    expect([manifestOf(out).complete, "running" in manifestOf(out).counts, gate.detail]).toEqual([false, false, "1 missing"]);
    writeFileSync(join(runs, "claude-pr-c03-r1.meta.json"), kept);
    const metas = ["main", "pr"].map((v) => join(runs, `claude-${v}-c01-r1.meta.json`));
    metas.forEach((m, i) => writeJson(m, { ...loadJson(m), model: ["one", "another"][i] }));
    await score.finish(out, args);
    expect(failedGates(out)).toEqual(["One model and one machine"]);
    metas.forEach((m) => writeJson(m, { ...loadJson(m), model: undefined }));
    const lock = openSync(join(out, ".lock"), "a");
    expect(flock(lock, LOCK_EX)).toBe(0);
    const before = readFileSync(join(out, "manifest.json"), "utf8");
    await expect(score.finish(out, args)).rejects.toThrow("A run is using");
    closeSync(lock);
    expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe(before);
    update(out, { versions_changed: null, cases_sha256_end: null, status: "interrupted", complete: false });
    await score.finish(out, args);
    expect([manifestOf(out).status, manifestOf(out).complete, failedGates(out)]).toEqual(["interrupted", false, ["Cases file unchanged", "Versions unchanged"]]);
    update(out, { plan: null });
    await expect(score.finish(out)).rejects.toThrow("records no plan");
    update(out, { cases_path: null });
    await expect(score.finish(out)).rejects.toThrow("nothing to score");
  });
});

describe("the decision", () => {
  const decided = (table: Table, regression: string[] = [], gatesOk = true) => {
    const cmp = score.compareCases(score.caseShares(rowsOf(table), "claude", ["old", "new"]), "old", "new", regression);
    return [score.label(cmp, gatesOk)[0], cmp.wins, cmp.losses, cmp.ties, cmp.flips];
  };
  const [six, eight] = [won(6), won(8)];
  const lost = (n: number): Table => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, [T, F]]));

  test("Wilson intervals and the exact sign test", () => {
    expect([score.signTest(13, 7), score.signTest(6, 0), score.signTest(5, 0), score.signTest(3, 3)]).toEqual([0.26317596435546875, 0.03125, 0.0625, 1]);
    for (const [k, n, low, high] of [[8, 10, 0.4902, 0.9433], [0, 10, 0, 0.2775], [10, 10, 0.7225, 1], [1, 2, 0.0945, 0.9055], [0, 0, 0, 1]]) {
      expect(score.wilson(k, n).map((x) => Math.round(x * 1e4) / 1e4)).toEqual([low, high]);
    }
  });

  test("Better, Worse and No evidence", () => {
    expect(decided({ ...six, c6: [T, T] })).toEqual(["Better", 6, 0, 1, []]);
    expect(decided({ ...six, c6: [T, T] }, [], false)).toEqual(["No evidence", 6, 0, 1, []]);
    expect(decided(Object.fromEntries(Object.entries(six).slice(0, 5)))).toEqual(["No evidence", 5, 0, 0, []]);
    expect(decided({ ...eight, c8: [T, F] })).toEqual(["No evidence", 8, 1, 0, ["c8"]]);
    expect(decided({ ...eight, c8: [T, F] }, ["c8"])).toEqual(["Worse", 8, 1, 0, ["c8"]]);
    expect(decided({ ...eight, c8: [F, F] }, ["c8"])).toEqual(["Better", 8, 0, 1, []]);
    expect(decided(lost(6))).toEqual(["Worse", 0, 6, 0, ["c0", "c1", "c2", "c3", "c4", "c5"]]);
    expect(decided({ c0: [T, F], c1: [T, T] })).toEqual(["No evidence", 0, 1, 1, ["c0"]]);
    expect(decided(lost(5)).slice(0, 3)).toEqual(["No evidence", 0, 5]);
    expect(decided(lost(6), [], false)[0]).toBe("No evidence");
    expect(decided({})).toEqual(["No evidence", 0, 0, 0, []]);
  });

  test("the case is the unit: repeats are averaged, and only repeats run on both sides are compared", () => {
    expect(decided({ c0: [[true, null], [null, false]] }, ["c0"])).toEqual(["No evidence", 0, 0, 0, []]);
    expect(decided(Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`c${i}`, [[null, true], [false, true]]])))).toEqual(["No evidence", 0, 0, 6, []]);
    expect(score.caseShares(rowsOf({ c0: [[null, true], [false, true]] }), "claude")).toEqual({ c0: { old: 1, new: 0.5 } });
    expect(decided({ c0: [[true, false], [true, true]] })).toEqual(["No evidence", 1, 0, 0, []]);
    expect(decided({ c0: [[true, true, false], [true, false, false]] }, ["c0"])[0]).toBe("Worse");
    expect(score.caseShares(rowsOf({ c0: [[true, false], [true, true]] }), "codex")).toEqual({});
  });

  test("a run's report ends with its label and its reason, and keeps the versions in the order given", async () => {
    const last = async (out: string) => (await score.finish(out, { final: true })).trimEnd().split("\n").at(-1);
    expect(await last(contentRun("better", { ...six, c6: [T, T] }))).toStartWith("**Better**: `new` against the baseline `old` on claude. Cases: 6 won, 0 lost, 1 tied.");
    expect([manifestOf(join(tmp, "better")).status, manifestOf(join(tmp, "better")).verdicts[0].label]).toEqual(["complete", "Better"]);
    expect(await last(contentRun("worse", { ...eight, c8: [T, F] }, { regression: ["c8"] }))).toStartWith(
      "**Worse**: `new` against the baseline `old` on claude. Cases: 8 won, 1 lost, 0 tied. Reason: a regression case flips to fail: c8.");
    expect(await last(contentRun("none", { c0: [F, T], c1: [T, T] }))).toStartWith("**No evidence**: `new` against the baseline `old` on claude. Cases: 1 won, 0 lost, 1 tied.");
    expect(readFileSync(join(tmp, "none/report.md"), "utf8")).toContain("| claude | new | 2 | 2 | 100.0% | 34.2% to 100.0% |");
    expect(readFileSync(join(tmp, "worse/report.md"), "utf8")).toContain("18 of 18 trials confirmed by the CLI's own plugin list");
    expect(score.versionNames({ plan: [["a", "base", "c", 1], ["a", "2", "c", 1]], versions: { base: {}, 2: {} } })).toEqual(["base", "2"]);
  });

  test("the baseline and the primary agent can be chosen again, and must be in the run", async () => {
    const out = join(tmp, "better");
    await score.finish(out, { baseline: "new" });
    expect(manifestOf(out).verdicts[0].label).toBe("Worse");
    await expect(score.finish(out, { baseline: "gone" })).rejects.toThrow("No version named gone");
    const before = readFileSync(join(out, "manifest.json"), "utf8");
    await expect(score.finish(out, { primary: "codex" })).rejects.toThrow("No agent named codex in this run");
    expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe(before);
  });

  test("a retrieval run with no workspace stops before a row is written, even with no result to score", async () => {
    const out = join(tmp, "no-workspace");
    unpack(out);
    rmSync(join(out, "raw/runs"), { recursive: true });
    mkdirSync(join(out, "raw/runs"));
    update(out, { workspace: null });
    await expect(score.finish(out)).rejects.toThrow("pass --workspace");
    expect(existsSync(join(out, "derived"))).toBe(false);
  });
});

test("a record parsed again from its stream is saved with credentials redacted", async () => {
  const out = contentRun("reparsed", { a: [T, T] });
  const secret = token();
  const stream = join(out, "raw/runs/claude-old-a-r1");
  rmSync(`${stream}.record.json`);
  writeFileSync(`${stream}.jsonl`, JSON.stringify({ type: "result", result: `yes, the key ${secret}`, total_cost_usd: 0.1, usage: {}, is_error: false }) + "\n");
  writeFileSync(`${stream}.times`, "1.0\n");
  const report = await score.finish(out, { final: true });
  const text = readFileSync(`${stream}.record.json`, "utf8");
  expect([report.includes(secret), text.includes(secret), text.includes("[redacted]"), manifestOf(out).counts]).toEqual([false, false, true, { ok: 2 }]);
});

describe("the run summary", () => {
  let repo = "";
  const results = () => join(repo, ".compound/.local", PLUGIN, "results");
  type Options = { shared?: string[]; statuses?: Data; scrub?: string; answer?: (v: string, c: string) => string; extra?: Data };
  const summaryRun = async (name: string, ids: string[], options: Options = {}) => {
    const out = contentRun(name, Object.fromEntries(ids.map((c) => [c, [T, T]])), {
      shared: options.shared, statuses: options.statuses, answer: options.answer,
      extra: { checkout: repo, versions: { old: { kind: "ref", ref: "origin/main", commit: "a".repeat(40) }, new: { kind: "path", path: join(tmp, "secret-place"), commit: "b".repeat(40), dirty: true } }, ...options.extra },
    });
    const report = await inRepo(repo, () => score.finish(out, { final: true }), options.scrub ? `ATLAS_COMPOUND_SCRUB=${options.scrub}\n` : "");
    return { report, manifest: manifestOf(out), line: report.split("\n").find((l) => l.startsWith("Summary:")) ?? "" };
  };

  beforeAll(() => {
    repo = join(tmp, "repo");
    mkdirSync(join(repo, ".claude-plugin"), { recursive: true });
    mkdirSync(join(repo, "plugins", PLUGIN, ".claude-plugin"), { recursive: true });
    writeFileSync(join(repo, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harbor-market", plugins: [{ name: PLUGIN, source: `./plugins/${PLUGIN}` }] }));
    writeFileSync(join(repo, "plugins", PLUGIN, ".claude-plugin/plugin.json"), JSON.stringify({ name: PLUGIN }));
    spawnSync("git", ["init", "-q", repo]);
  });

  test("numbers and names only: no case text, answer, path, commit or private name; flipped cases go by their place", async () => {
    const path = join(tmp, "home/harbor/notes.md");
    const { manifest, line } = await summaryRun("quay-run", ["tide-check", "no-trigger"], { answer: (v) => `${v === "new" ? "no" : "yes"}, ${path} ${token()}` });
    const file = join(results(), `${manifest.public_id}.json`);
    const [text, data] = [readFileSync(file, "utf8"), loadJson(file)];
    expect(Object.keys(data)).toEqual(["format", "run_id", "date", "plugin", "suite", "harness", "status", "complete", "reps", "baseline",
      "primary", "versions", "agents", "cases", "totals", "verdicts", "gates"]);
    expect(["secret-place", "a".repeat(40), "b".repeat(40), "box-a", "tide-check", "no-trigger", "quay", tmp, token(), "notes.md", "yes,"].filter((bit) => text.includes(bit))).toEqual([]);
    expect([data.suite, Object.keys(data.cases).sort(), data.run_id, [...data.verdicts[0].flips].sort()]).toEqual(["private", ["#1", "#2"], manifest.public_id, ["#1", "#2"]]);
    expect(data.versions).toEqual({ old: { kind: "ref", ref: "origin/main" }, new: { kind: "path", dirty: true } });
    expect(data.cases["#1"].claude.new).toEqual({ trials: 1, passed: 0, pass_rate: 0, scores: {} });
    expect(data.totals.claude.old).toEqual({ trials: 2, passed: 2, pass_rate: 1, errors: 0, cost_usd: 0.02, input_tokens: 20, output_tokens: 4 });
    expect(line).toStartWith(`Summary: .compound/.local/${PLUGIN}/results/${manifest.public_id}.json in the checkout`);
    expect(spawnSync("git", ["-C", repo, "check-ignore", "-q", file]).status).toBe(0); // git ignores it: it stays out of every commit
    expect([line.includes(tmp), manifest.summary]).toEqual([false, file]);
    rmSync(file);
    await inRepo(repo, () => score.finish(join(tmp, "quay-run")));
    expect([manifestOf(join(tmp, "quay-run")).public_id, existsSync(file)]).toEqual([manifest.public_id, true]);
  });

  test("a suite whose every case is shared keeps its names; a mixed one keeps the shared ids and is private", async () => {
    await summaryRun("shared", ["tide-check", "no-trigger"], { shared: ["tide-check", "no-trigger"] });
    const data = loadJson(join(results(), "shared.json"));
    expect([data.suite, Object.keys(data.cases).sort(), data.run_id]).toEqual(["shared", ["no-trigger", "tide-check"], "shared"]);
    const mixed = await summaryRun("mixed", ["tide-check", "no-trigger"], { shared: ["no-trigger"] });
    const text = readFileSync(join(results(), `${mixed.manifest.public_id}.json`), "utf8");
    expect([JSON.parse(text).suite, Object.keys(JSON.parse(text).cases).sort(), text.includes("tide-check")]).toEqual(["private", ["#1", "no-trigger"], false]);
  });

  test("a version whose every trial failed still has its totals", async () => {
    const { manifest } = await summaryRun("all-failed", ["tide-check", "no-trigger"], { statuses: { new: "error" } });
    expect(loadJson(join(results(), `${manifest.public_id}.json`)).totals.claude.new)
      .toEqual({ trials: 0, passed: 0, pass_rate: null, errors: 2, cost_usd: null, input_tokens: 0, output_tokens: 0 });
  });

  test("a credential, a private word or a word list that cannot be read blocks the summary, and the line does not quote it", async () => {
    const words = join(tmp, "words.txt");
    writeFileSync(words, "tide-check\nÉglantine\nblue parcel\n");
    const shaped = ["xa" + "pp-1-A0123456789-0123456789012-" + "ab12".repeat(16), "wh" + "sec_" + "Ab12".repeat(8), "dck" + "r_pat_" + "Ab12Cd34".repeat(4)];
    const versions = (ref: string) => ({ old: { kind: "ref", ref, commit: "a".repeat(40) }, new: { kind: "path", path: "/p" } });
    const blocked: [string, string | null, Options][] = [
      ...shaped.map((id): [string, string, Options] => [id, id, { shared: [id] }]),
      ["tide-check", "tide-check", { shared: ["tide-check"], scrub: words }],
      ["tide-check", "glantine", { scrub: words, extra: { versions: versions("origin/Églantine") } }],
      ["tide-check", "parcel", { scrub: words, extra: { agents: { claude: { cli: "2.1.0 blue\nparcel", model: "m" } } } }],
      ["tide-check", null, { scrub: join(tmp, "missing.txt") }],
    ];
    for (const [i, [id, quoted, options]] of blocked.entries()) {
      const { line, manifest, report } = await summaryRun(`blocked-${i}`, [id], options);
      expect([i, line.startsWith("Summary: NOT WRITTEN"), quoted !== null && line.includes(quoted), manifest.complete, report.trimEnd().split("\n").at(-1)?.slice(0, 2),
        existsSync(join(results(), `${manifest.public_id}.json`)), existsSync(join(results(), `blocked-${i}.json`))]).toEqual([i, true, false, true, "**", false, false]);
    }
  });

  test("each agent is labeled on its own gates: a second agent on two models gets no verdict", async () => {
    const out = contentRun("two-agents", { ...won(6), c6: [T, T] }, { extra: { checkout: repo } });
    const runs = join(out, "raw/runs");
    for (const name of readdirSync(runs).filter((n) => n.startsWith("claude-"))) {
      const copy = join(runs, name.replace("claude-", "codex-"));
      cpSync(join(runs, name), copy);
      if (name.endsWith(".meta.json")) writeJson(copy, { ...loadJson(copy), agent: "codex", model: `m-${loadJson(copy).version}` });
    }
    const plan = manifestOf(out).plan;
    update(out, { agents: { claude: { cli: "x", model: "m" }, codex: { cli: "y", model: "m" } }, plan: [...plan, ...plan.map((k: Data) => ["codex", ...k.slice(1)])],
      smoke: { "claude/old": "ok", "claude/new": "ok", "codex/old": "ok", "codex/new": "ok" } });
    await inRepo(repo, () => score.finish(out, { final: true }));
    const manifest = manifestOf(out);
    expect(manifest.verdicts.map((v: Data) => [v.agent, v.label])).toEqual([["claude", "Better"]]);
    const data = loadJson(join(results(), `${manifest.public_id}.json`));
    expect(data.verdicts.map((v: Data) => [v.agent, v.wins, v.label, v.gates["One model and one machine"]]))
      .toEqual([["claude", 6, "Better", true], ["codex", 6, "No evidence", false]]);
  });

  test("no summary for an incomplete run or a plugin no checkout lists", async () => {
    expect((await summaryRun("partial", ["tide-check"], { extra: { versions_changed: null } })).line).toContain("not written: the run is not complete");
    const unlisted = await summaryRun("unlisted", ["tide-check"], { extra: { checkout: null } });
    expect([unlisted.line, unlisted.manifest.summary]).toEqual(["", undefined]);
  });

  test("a retrieval run: the scorer's columns per case", () => {
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    const out = join(tmp, "scoring-summary");
    unpack(out);
    const [rows, failed] = score.readRuns(out, spec, WORKSPACE, score.planned(manifestOf(out)));
    const data = score.summary(manifestOf(out), spec, rows, failed, [], new Map());
    expect(Object.keys(data.cases["#1"].claude.main.scores)).toEqual(RETRIEVAL.map(([name]) => name));
  });
});

describe("judges", () => {
  // Stand-ins for the judges' CLIs: each call votes a tie, writes its arguments to a file of its own in the
  // log folder (`codex.<random>`, `claude.<random>`) and its environment to `codex-env` or `claude-env`.
  function standIns(name: string): [bin: string, log: string] {
    const [bin, log] = [join(tmp, `${name}-bin`), join(tmp, `${name}-log`)];
    for (const folder of [bin, log]) mkdirSync(folder);
    const vote = JSON.stringify({ answer_winner: "tie", trajectory_winner: "tie", overall_winner: "tie", answer_scores: { A: 5, B: 5 }, reason: `see ${token()}` });
    const keep = (cli: string) => `env > '${log}/${cli}-env'\nprintf '%s\\n' "$@" > "$(mktemp '${log}/${cli}.XXXXXX')"\nprintf '%s\\n' ../jobs/*.prompt >> '${log}/visible-prompts'\n`;
    writeFileSync(join(bin, "codex"), `#!/bin/sh\n${keep("codex")}out=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\nprintf '%s' '${vote}' > "$out"\n`);
    writeFileSync(join(bin, "claude"), `#!/bin/sh\n${keep("claude")}printf '%s' '${JSON.stringify({ result: vote })}'\n`);
    for (const cli of ["codex", "claude"]) chmodSync(join(bin, cli), 0o755);
    return [bin, log];
  }
  // The arguments of every call to one judge's CLI, a list per call.
  const calls = (log: string, cli: string) => readdirSync(log).filter((n) => n.startsWith(`${cli}.`)).map((n) => readFileSync(join(log, n), "utf8").split("\n"));

  test("the prompt names no version and holds no credential", () => {
    const bare = { prompt_prefix: "", prompt_suffix: "" };
    const call = (input: string, output: string) => ({ i: 1, t: 1, t_end: 1, tool: "Bash", input, output, error: false, done: true });
    const prompt = score.judgePrompt([{ version: "new", secs: 1, record: { answer: "see /w/home-new/x and /p/skills", calls: [call("cat /w/versions/new/a", "ok")] } },
      { version: "old", secs: 2, record: { answer: "b", calls: [] } }], { prompt: "q", expect: { answer_matches: ["yes"] }, facts: "f" },
      { work: "/w", versions: { new: { path: "/p" }, old: {} } }, bare);
    expect([prompt.includes("/w/home-new"), prompt.includes("/w/versions/new"), prompt.includes("/p/skills"), prompt.split("/trial").length - 1, prompt.includes('"task":"q"')])
      .toEqual([false, false, false, 3, true]);
    const secret = token();
    const sent = score.judgePrompt([{ version: "new", secs: 1, record: { answer: `use ${secret}`, calls: [call("env", `GITHUB_TOKEN=${secret}`)] } },
      { version: "old", secs: 2, record: { answer: "b", calls: [] } }], { prompt: "q", expect: { answer_matches: ["yes"] }, facts: `the key is ${secret}` },
      { work: "/w", versions: { new: {}, old: {} } }, bare);
    expect([sent.includes(secret), sent.split("[redacted]").length - 1]).toEqual([false, 3]);
  });

  test("the judges get the task the agents got: the suite's prefix and suffix, the run's workspace filled in", () => {
    const trial = (version: string) => ({ version, secs: 1, record: { answer: "a", calls: [] } });
    const spec = { prompt_prefix: "Use Spanish. ", prompt_suffix: " My notes are in {workspace}. Use exactly two sentences." };
    const prompt = score.judgePrompt([trial("new"), trial("old")], { prompt: "Cite the current policy." }, { workspace: "/v", versions: {} }, spec);
    expect(JSON.parse(prompt.slice(prompt.indexOf("\n") + 1)).task).toBe("Use Spanish. Cite the current policy. My notes are in /v. Use exactly two sentences.");
  });

  test("with no Codex home, the Codex judge signs in with CODEX_API_KEY, which the Claude judge never gets", async () => {
    const out = contentRun("key-only", { a: [T, T] }, { shared: ["a"] });
    const [bin, log] = standIns("key-only");
    const added: Record<string, string> = { PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: join(tmp, "no-codex-home"), CODEX_API_KEY: "c" };
    const before = Object.fromEntries(Object.keys(added).map((k) => [k, process.env[k]]));
    Object.assign(process.env, added);
    try {
      await score.finish(out, { judge: true });
    } finally {
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    const names = (cli: string) => readFileSync(join(log, `${cli}-env`), "utf8").split("\n").map((l) => l.split("=")[0]);
    expect([names("codex").includes("CODEX_API_KEY"), names("claude").includes("CODEX_API_KEY"), readdirSync(join(out, "judge/old/new/claude/a/1")).sort()])
      .toEqual([true, false, ["codex.json", "sonnet.json"]]);
  });

  test("only shared cases are judged, votes are saved with credentials redacted, and the work area goes", async () => {
    const out = join(tmp, "judged");
    unpack(out);
    const before = readFileSync(join(out, "manifest.json"), "utf8");
    await expect(score.finish(out, { cases: join(FIX, "retrieval-cases.json"), workspace: WORKSPACE, judge: true })).rejects.toThrow('"private": false, and no case');
    expect([readFileSync(join(out, "manifest.json"), "utf8"), existsSync(run.workDir(out))]).toEqual([before, false]);
    const raw = loadJson(join(FIX, "retrieval-cases.json"));
    const shared = join(tmp, "shared-cases.json");
    writeJson(shared, { ...raw, cases: raw.cases.map((c: Data) => (c.id === "c01" ? c : { ...c, private: false })) });
    update(out, { cases_path: shared, cases_sha256: sha256(shared), cases_sha256_end: sha256(shared) });
    const [bin, log] = standIns("judge");
    const added = { ANTHROPIC_BASE_URL: "https://gateway.example.invalid", OPENAI_BASE_URL: "https://gateway.example.invalid", OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "a", JUDGE_CANARY: "k" };
    const path = process.env.PATH;
    Object.assign(process.env, { PATH: `${bin}:${path}`, ...added });
    try {
      await score.finish(out, { cases: shared, workspace: WORKSPACE, judge: true });
    } finally {
      for (const k of Object.keys(added)) delete process.env[k];
      process.env.PATH = path;
    }
    for (const [name, own] of [["codex", ["OPENAI_API_KEY"]], ["claude", ["ANTHROPIC_API_KEY"]]] as const) {
      const seen = readFileSync(join(log, `${name}-env`), "utf8").split("\n").map((l) => l.split("=")[0]);
      expect([Object.keys(added).filter((k) => seen.includes(k)), seen.includes("HOME")]).toEqual([own, true]);
    }
    const votes = (readdirSync(join(out, "judge"), { recursive: true }) as string[]).filter((n) => n.endsWith(".json")).map((n) => join(out, "judge", n));
    expect([votes.length, votes.some((v) => v.includes("/c01/"))]).toEqual([16, false]);
    // Each judge sees only its own raw prompt, even while the scoring work area is still open.
    expect(readFileSync(join(log, "visible-prompts"), "utf8").trimEnd().split("\n")).toHaveLength(votes.length);
    for (const v of votes) expect([readFileSync(v, "utf8").includes(token()), loadJson(v).reason]).toEqual([false, "see [redacted]"]);
    const report = readFileSync(join(out, "report.md"), "utf8");
    expect([existsSync(run.workDir(out)), report.includes("## Blind judges"), report.includes("1 private cases were not")]).toEqual([false, true, true]);
    // Each call to each judge carries the text of one case, the shared case of its pair.
    for (const [cli, judge] of [["codex", "codex"], ["claude", "sonnet"]]) {
      const carried = calls(log, cli).map((argv) => raw.cases.filter((c: Data) => argv.join("\n").includes(c.prompt)).map((c: Data) => c.id).join(","));
      expect([cli, carried.sort()]).toEqual([cli, votes.filter((v) => v.endsWith(`/${judge}.json`)).map((v) => v.split("/").at(-3)).sort()]);
    }
    // No session, no config and read-only for Codex; safe mode, no tool and no session for Claude Code.
    for (const argv of calls(log, "codex")) expect(["--ephemeral", "--ignore-user-config", "--ignore-rules", "read-only"].filter((a) => !argv.includes(a))).toEqual([]);
    for (const argv of calls(log, "claude")) {
      expect([["--safe-mode", "--strict-mcp-config", "--no-session-persistence"].filter((a) => !argv.includes(a)), argv[argv.indexOf("--tools") + 1]]).toEqual([[], ""]);
    }
  });
});

test("a judge that has closed its output ends with the scoring on a stop, and its folder goes", async () => {
  const alive = (pid: number) => spawnSync("kill", ["-0", String(pid)]).status === 0;
  const bin = join(tmp, "holding-judge-bin");
  const pidFile = join(tmp, "holding-judge.pid");
  mkdirSync(bin);
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec 1>&-\necho $$ > '${pidFile}'\nwhile :; do sleep 0.1; done\n`);
  chmodSync(join(bin, "codex"), 0o755);
  const out = contentRun("stopped", { a: [T, T] }, { shared: ["a"] });
  const said = join(tmp, "stopped.stderr");
  const scorer = Bun.spawn([process.execPath, "--no-env-file", "--config=/dev/null", join(HERE, "score.ts"), "--out", out, "--judge"],
    { cwd: tmp, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdout: "ignore", stderr: Bun.file(said) });
  let judge = 0;
  try {
    for (let n = 0; n < 400 && !judge; n++, await Bun.sleep(25)) judge = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) || 0 : 0;
    expect(judge).toBeGreaterThan(0);
    scorer.kill("SIGTERM");
    const code = await Promise.race([scorer.exited, Bun.sleep(8000).then(() => "still running")]);
    expect([code, alive(judge), existsSync(run.workDir(out)), readFileSync(said, "utf8").includes("Scoring stopped: interrupted")]).toEqual([1, false, false, true]);
  } finally {
    if (judge && alive(judge)) process.kill(-judge, "SIGKILL");
    scorer.kill("SIGKILL");
    await scorer.exited;
  }
}, 30000);
