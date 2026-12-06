// Scoring: the self-test trials, the case-level decision and its labels, the validity gates, the
// summary a repository may keep, the judges (stand-ins, no model call) and a run the earlier harness
// wrote. Everything runs in a throwaway home, state, cache and config.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { flock, LOCK_EX, LOCK_UN } from "../../setup/tools/lock.ts";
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

// The invented trials (streams, arrival times, meta) packed in one file, laid out as a run lays them out.
function unpack(out: string, cases = join(FIX, "retrieval-cases.json")): void {
  for (const [name, text] of Object.entries(loadJson(join(FIX, "selftest-trials.json")) as Record<string, string>)) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), text);
  }
  const runs = join(out, "raw/runs");
  for (const name of readdirSync(runs).filter((n) => n.endsWith(".meta.json"))) {
    if (loadJson(join(runs, name)).status === "ok") writeJson(join(runs, name.replace(".meta.json", ".files.json")), []);
  }
  const sha = sha256(cases);
  update(out, { cases_path: cases, cases_sha256: sha, cases_sha256_end: sha, versions_changed: [] });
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
  writeJson(cases, { suite: name, scorer: "content", cases: Object.keys(table).map((c) => ({
    id: c, kind: "k", prompt: "q", regression: (options.regression ?? []).includes(c), expect: { answer_matches: ["yes"] },
    ...((options.shared ?? []).includes(c) ? { private: false } : {}),
  })) });
  for (const r of rowsOf(table)) {
    const base = join(out, "raw/runs", `claude-${r.version}-${r.case}-r${r.rep}`);
    const status = options.statuses?.[r.version] ?? "ok";
    writeJson(artifact(base, ".meta.json"), { agent: "claude", version: r.version, case: r.case, rep: r.rep, rc: 0, secs: 1.0, status, isolated: true });
    const answer = options.answer ? options.answer(r.version, r.case) : r.metrics.passed ? "yes" : "no";
    writeJson(artifact(base, ".record.json"), { agent: "claude", answer, calls: [], usage: { input_tokens: 10, output_tokens: 2 }, cost_usd: 0.01, session_ok: true });
    writeJson(artifact(base, ".files.json"), []);
  }
  const sha = sha256(cases);
  writeJson(join(out, "manifest.json"), {
    run_id: name, machine: "box-a", plugin: PLUGIN, suite: name, scorer: "content", status: "running", complete: false,
    started: "2030-03-14T09:00:00Z", harness: "atlas-compound-evals/2",
    versions: { old: { kind: "none" }, new: { kind: "path", path: "/p" } }, agents: { claude: { cli: "x", model: "m" } },
    baseline: "old", primary: "claude", reps: Math.max(...Object.values(table).map((p) => p[0].length)), case_ids: Object.keys(table),
    smoke: { "claude/old": "ok", "claude/new": "ok" }, cases_path: cases, versions_changed: [], cases_sha256: sha, cases_sha256_end: sha,
    ...options.extra,
  });
  return out;
}

const T = [true];
const F = [false];

describe("the self-test trials", () => {
  test("each trial scores as before: retrieval metrics, tokens and cost", () => {
    const out = join(tmp, "scoring");
    unpack(out);
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    const plan = score.planned(manifestOf(out));
    expect(plan.length).toBe(24);
    const [rows, failed] = score.readRuns(out, spec, WORKSPACE, plan);
    expect(failed.map((m) => [m.agent, m.version, m.case, m.status])).toEqual([["codex", "pr", "c03", "quota"]]);
    expect(rows.length).toBe(23);
    // found, surfaced, latest, stale_only, superseded_only, calls, calls_to_relevant, secs_to_relevant,
    // opened_calls, opened_secs, waste, first_search, passed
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
    const call = trial("codex", "c01").record.calls[0];
    expect([call.exit_code, call.error, call.input, call.t]).toEqual([1, false, "rg -l missing-brass /fixture/vault", 0.5]);
    expect(trial("grok", "c01").record.calls[0].output).toBe("/fixture/vault/areas/log/2030-03-11.md");
    expect(trial("grok", "c01").record.answer).toBe("Both screens run v2.1.4. areas/log/2030-03-11.md");
  });

  test("trial pairs and the exact sign test", () => {
    const out = join(tmp, "scoring");
    const [rows] = score.readRuns(out, loadSuite(join(FIX, "retrieval-cases.json")), WORKSPACE, score.planned(manifestOf(out)));
    const pairs = rows.filter((r) => r.version === "main").flatMap((l) => {
      const r = rows.find((x) => x.version === "pr" && x.agent === l.agent && x.case === l.case && x.rep === l.rep);
      return r ? [[l, r] as [Data, Data]] : [];
    });
    for (const [agent, totals] of [["claude", [0, 3, 1, 0.25]], ["codex", [1, 2, 0, 1]], ["grok", [0, 2, 2, 0.5]]] as const) {
      expect(score.tally(pairs.filter(([l]) => l.agent === agent))).toEqual([...totals]);
    }
    expect(score.tally(pairs)).toEqual([1, 7, 3, 0.0703125]);
    expect(score.signTest(13, 7)).toBe(0.26317596435546875);
    expect([score.signTest(6, 0), score.signTest(5, 0)]).toEqual([0.03125, 0.0625]);
    expect([score.signTest(700, 300), score.signTest(1100, 900), score.signTest(2000, 1500), score.signTest(60, 3)])
      .toEqual([1.7665678007950136e-37, 8.457089535503927e-6, 2.942363832253335e-17, 9.048317650695026e-15]);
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
    const tail = report.trimEnd().split("\n").at(-1) ?? "";
    expect([tail.startsWith("**No evidence**: `pr` against the baseline `main` on claude."), tail.includes("fewer than 6")]).toEqual([true, true]);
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
    expect(trials.length).toBe(24);
    expect([...new Set(trials.map((t) => [t.run_id, t.machine, t.plugin, t.suite].join(" ")))]).toEqual(["2030-03-14-0900-pier box-a pier-notes pier"]);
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
    await expect(score.finish(out, { cases: join(FIX, "content-cases.json") })).rejects.toThrow("not the cases file this run was planned with");
    writeFileSync(missing, marker);
    update(out, { smoke: original.smoke, versions_changed: [] });
  });

  test("only the planned trials are read, and only with the folder to itself", async () => {
    const out = join(tmp, "scoring");
    const args = { cases: join(FIX, "retrieval-cases.json"), workspace: WORKSPACE };
    const runs = join(out, "raw/runs");
    const kept = readFileSync(join(runs, "claude-pr-c03-r1.meta.json"), "utf8");
    writeFileSync(join(runs, "claude-pr-c09-r1.meta.json"), kept.replace("c03", "c09"));
    await expect(score.finish(out, args)).rejects.toThrow("not in the run's plan (claude-pr-c09-r1.meta.json)");
    rmSync(join(runs, "claude-pr-c09-r1.meta.json"));
    writeFileSync(join(runs, "claude-pr-c03-r1.meta.json"), kept.replace('"pr"', '"main"'));
    await expect(score.finish(out, args)).rejects.toThrow("result of another trial");
    writeFileSync(join(runs, "claude-pr-c03-r1.meta.json"), kept);
    const plan = score.planned(manifestOf(out));
    update(out, { plan: [...plan, plan[0]] });
    await expect(score.finish(out, args)).rejects.toThrow("same trial twice");
    update(out, { plan: null });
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
    const texts = metas.map((m) => readFileSync(m, "utf8"));
    for (const field of ["machine", "model"]) {
      metas.forEach((m, i) => writeJson(m, { ...loadJson(m), [field]: ["one", "another"][i] }));
      await score.finish(out, args);
      expect(failedGates(out)).toEqual(["One model and one machine"]);
      metas.forEach((m, i) => writeFileSync(m, texts[i]));
    }
    const lock = openSync(join(out, ".lock"), "a");
    try {
      expect(flock(lock, LOCK_EX)).toBe(0);
      const before = readFileSync(join(out, "manifest.json"), "utf8");
      await expect(score.finish(out, args)).rejects.toThrow("A run is using");
      expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe(before);
      flock(lock, LOCK_UN);
    } finally {
      closeSync(lock);
    }
    update(out, { versions_changed: null, cases_sha256_end: null, status: "interrupted", complete: false });
    await score.finish(out, args);
    expect([manifestOf(out).status, manifestOf(out).complete, failedGates(out)]).toEqual(["interrupted", false, ["Cases file unchanged", "Versions unchanged"]]);
    update(out, { cases_path: null });
    await expect(score.finish(out)).rejects.toThrow("nothing to score");
  });
});

describe("the decision", () => {
  const decided = (table: Table, regression: string[] = [], gatesOk = true) => {
    const cmp = score.compareCases(score.caseShares(rowsOf(table), "claude", ["old", "new"]), "old", "new", regression);
    return [score.label(cmp, gatesOk)[0], cmp.wins, cmp.losses, cmp.ties, cmp.flips];
  };
  const six: Table = Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`c${i}`, [F, T]]));
  const eight: Table = Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`c${i}`, [F, T]]));
  const lost = (n: number): Table => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, [T, F]]));

  test("Wilson intervals", () => {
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
    expect(decided({ ...eight, c8: [T, F] }, ["c8"], false)[0]).toBe("No evidence");
    expect(decided({})).toEqual(["No evidence", 0, 0, 0, []]);
  });

  test("the case is the unit: repeats are averaged, and only repeats run on both sides are compared", () => {
    expect(decided({ c0: [[true, null], [null, false]] }, ["c0"])).toEqual(["No evidence", 0, 0, 0, []]);
    expect(decided(Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`c${i}`, [[null, true], [false, true]]])))).toEqual(["No evidence", 0, 0, 6, []]);
    expect(score.caseShares(rowsOf({ c0: [[null, true], [false, true]] }), "claude")).toEqual({ c0: { old: 1, new: 0.5 } });
    expect(decided({ c0: [[true, false], [true, true]] })).toEqual(["No evidence", 1, 0, 0, []]);
    expect(decided({ c0: [[true, true, false], [true, false, false]] }, ["c0"])[0]).toBe("Worse");
    expect(decided({ c0: [[true, false], [false, false]] })[4]).toEqual([]);
    expect(score.caseShares(rowsOf({ c0: [[true, false], [true, true]] }), "codex")).toEqual({});
  });

  test("each label gives its reason", () => {
    const reasons = ([[6, 0, [], [], true], [6, 0, [], [], false], [8, 1, ["c8"], [], true], [2, 1, [], [], true], [4, 4, [], [], true],
      [0, 6, [], [], true], [0, 1, ["c0"], ["c0"], true], [0, 6, [], [], false]] as const).map(([w, l, flips, regressions, ok]) =>
      score.label({ wins: w, losses: l, p: score.signTest(w, l), flips, regressions }, ok)[1].split(":")[0].split(" (")[0]);
    expect(reasons).toEqual(["it wins more cases than it loses", "a validity gate failed", "a case that passed on the baseline fails",
      "3 untied cases", "the sign test over 8 untied cases gives p = 1", "it loses more cases than it wins and the sign test favors the baseline",
      "a regression case flips to fail", "a validity gate failed, so this proves nothing"]);
  });

  test("a run's report ends with its label", async () => {
    const last = async (out: string) => (await score.finish(out, { final: true })).trimEnd().split("\n").at(-1);
    expect(await last(contentRun("better", { ...six, c6: [T, T] }))).toStartWith("**Better**: `new` against the baseline `old` on claude. Cases: 6 won, 0 lost, 1 tied.");
    expect([manifestOf(join(tmp, "better")).status, manifestOf(join(tmp, "better")).verdicts[0].label]).toEqual(["complete", "Better"]);
    expect(await last(contentRun("worse", { ...eight, c8: [T, F] }, { regression: ["c8"] }))).toStartWith(
      "**Worse**: `new` against the baseline `old` on claude. Cases: 8 won, 1 lost, 0 tied. Reason: a regression case flips to fail: c8.");
    expect(await last(contentRun("none", { c0: [F, T], c1: [T, T] }))).toStartWith("**No evidence**: `new` against the baseline `old` on claude. Cases: 1 won, 0 lost, 1 tied.");
    expect(readFileSync(join(tmp, "none/report.md"), "utf8")).toContain("| claude | new | 2 | 2 | 100.0% | 34.2% to 100.0% |");
    expect(readFileSync(join(tmp, "worse/report.md"), "utf8")).toContain("18 of 18 trials confirmed by the CLI's own plugin list");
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

describe("records", () => {
  test("a trial parsed again from its stream, or read from an earlier record, is saved with credentials redacted", async () => {
    const out = contentRun("rescored", { a: [T, T] });
    const secret = token();
    const stream = artifact(join(out, "raw/runs/claude-old-a-r1"), "");
    rmSync(`${stream}.record.json`);
    writeFileSync(`${stream}.jsonl`, JSON.stringify({ type: "result", result: `yes, the key ${secret}`, total_cost_usd: 0.1, usage: {}, is_error: false }) + "\n");
    writeFileSync(`${stream}.times`, "1.0\n");
    const kept = join(out, "raw/runs/claude-new-a-r1.record.json");
    writeJson(kept, { ...loadJson(kept), answer: `yes, the key ${secret}` });
    const report = await score.finish(out, { final: true });
    for (const path of [`${stream}.record.json`, kept]) {
      expect([readFileSync(path, "utf8").includes(secret), readFileSync(path, "utf8").includes("[redacted]")]).toEqual([false, true]);
    }
    expect(report.includes(secret)).toBe(false);
  });

  test("a rescore saves every record and file listing with credentials redacted, a failed trial's and an unfinished one's too", async () => {
    const out = contentRun("recleaned", { a: [T, T], b: [T, T] }, { statuses: { new: "error" } });
    const secret = token();
    const runs = join(out, "raw/runs");
    for (const name of readdirSync(runs).filter((n) => n.endsWith(".record.json"))) {
      const unfinished = name.startsWith("claude-old-b-");
      writeJson(join(runs, name), { ...loadJson(join(runs, name)), answer: `yes, the key ${secret}`, session_ok: !unfinished });
      writeJson(join(runs, name.replace(".record.json", ".files.json")), [`notes-${secret}.md`]);
    }
    await score.finish(out, { final: true });
    const saved = readdirSync(runs).filter((n) => n.endsWith(".record.json") || n.endsWith(".files.json"));
    expect(saved.length).toBe(8);
    for (const name of saved) {
      const text = readFileSync(join(runs, name), "utf8");
      expect([name, text.includes(secret), text.includes("[redacted]")]).toEqual([name, false, true]);
    }
  });
});

describe("the summary for the repository", () => {
  let repo = "";
  const results = () => join(repo, "plugins", PLUGIN, ".compound/evals/results");
  const summaryRun = async (name: string, ids: string[], options: { shared?: string[]; statuses?: Data; scrub?: string; answer?: (v: string, c: string) => string; extra?: Data } = {}) => {
    const out = contentRun(name, Object.fromEntries(ids.map((c) => [c, [T, T]])), {
      shared: options.shared, statuses: options.statuses, answer: options.answer,
      extra: { checkout: repo, versions: { old: { kind: "ref", ref: "origin/main", commit: "a".repeat(40) }, new: { kind: "path", path: join(tmp, "secret-place"), commit: "b".repeat(40), dirty: true } }, ...options.extra },
    });
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n${options.scrub ? `ATLAS_COMPOUND_SCRUB=${options.scrub}\n` : ""}`);
    try {
      const report = await score.finish(out, { final: true });
      return { report, manifest: manifestOf(out), line: report.split("\n").find((l) => l.startsWith("Summary for the repository")) ?? "" };
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  };

  beforeAll(() => {
    repo = join(tmp, "repo");
    mkdirSync(join(repo, ".claude-plugin"), { recursive: true });
    mkdirSync(join(repo, "plugins", PLUGIN, ".claude-plugin"), { recursive: true });
    writeFileSync(join(repo, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harbor-market", plugins: [{ name: PLUGIN, source: `./plugins/${PLUGIN}` }] }));
    writeFileSync(join(repo, "plugins", PLUGIN, ".claude-plugin/plugin.json"), JSON.stringify({ name: PLUGIN }));
    spawnSync("git", ["init", "-q", repo]);
  });

  test("numbers and names only: no case text, answer, path, commit or private name", async () => {
    const { report, manifest, line } = await summaryRun("quay-run", ["tide-check", "no-trigger"]);
    const file = join(results(), `${manifest.public_id}.json`);
    const text = readFileSync(file, "utf8");
    const data = JSON.parse(text);
    expect(Object.keys(data)).toEqual(["format", "run_id", "date", "plugin", "suite", "harness", "status", "complete", "reps", "baseline",
      "primary", "versions", "agents", "cases", "totals", "verdicts", "gates"]);
    expect(["secret-place", "a".repeat(40), "b".repeat(40), "box-a", "tide-check", "no-trigger", "quay-run", tmp].filter((bit) => text.includes(bit))).toEqual([]);
    expect([data.suite, Object.keys(data.cases).sort(), data.run_id]).toEqual(["private", ["#1", "#2"], manifest.public_id]);
    expect(data.versions).toEqual({ old: { kind: "ref", ref: "origin/main" }, new: { kind: "path", dirty: true } });
    expect(data.cases["#1"].claude.new).toEqual({ trials: 1, passed: 1, pass_rate: 1, scores: {} });
    expect(data.totals.claude.old).toEqual({ trials: 2, passed: 2, pass_rate: 1, errors: 0, cost_usd: 0.02, input_tokens: 20, output_tokens: 4 });
    expect(line).toStartWith(`Summary for the repository: plugins/${PLUGIN}/.compound/evals/results/${manifest.public_id}.json in the checkout`);
    expect([report.includes(tmp), manifest.summary]).toEqual([false, file]);
  });

  test("a suite whose every case is shared keeps its names", async () => {
    const { manifest } = await summaryRun("shared", ["tide-check", "no-trigger"], { shared: ["tide-check", "no-trigger"] });
    const data = loadJson(join(results(), "shared.json"));
    expect([data.suite, Object.keys(data.cases).sort(), data.run_id, manifest.summary]).toEqual(["shared", ["no-trigger", "tide-check"], "shared", join(results(), "shared.json")]);
  });

  test("a version whose every trial failed still has its totals", async () => {
    const { manifest } = await summaryRun("all-failed", ["tide-check", "no-trigger"], { statuses: { new: "error" }, extra: { versions_changed: [] } });
    const data = loadJson(join(results(), `${manifest.public_id}.json`));
    expect(data.totals.claude.new).toEqual({ trials: 0, passed: 0, pass_rate: null, errors: 2, cost_usd: null, input_tokens: 0, output_tokens: 0 });
    expect(data.totals.claude.old.trials).toBe(2);
  });

  test("a shared case id shaped like a credential blocks the summary, and the line does not repeat it", async () => {
    const ids = ["xa" + "pp-1-A0123456789-0123456789012-" + "ab12".repeat(16), "wh" + "sec_" + "Ab12".repeat(8), "dck" + "r_pat_" + "Ab12Cd34".repeat(4)];
    for (const [i, id] of ids.entries()) {
      const { line, manifest } = await summaryRun(`shaped-${i}`, [id], { shared: [id] });
      expect([line.startsWith("Summary for the repository: NOT WRITTEN"), line.includes(id), manifest.summary.startsWith("NOT WRITTEN")]).toEqual([true, false, true]);
      expect(existsSync(join(results(), `shaped-${i}.json`))).toBe(false);
    }
  });

  test("the private word list blocks it, a list that cannot be read too, and the report still stands", async () => {
    const words = join(tmp, "words.txt");
    writeFileSync(words, "tide-check\n");
    const blocked = await summaryRun("blocked", ["tide-check"], { shared: ["tide-check"], scrub: words });
    expect([blocked.line.startsWith("Summary for the repository: NOT WRITTEN"), blocked.line.includes("on the private word list"), blocked.line.includes("tide-check")]).toEqual([true, true, false]);
    const unreadable = await summaryRun("unreadable", ["tide-check"], { scrub: join(tmp, "missing.txt") });
    expect([unreadable.line.startsWith("Summary for the repository: NOT WRITTEN"), unreadable.manifest.complete]).toEqual([true, true]);
    expect(unreadable.report.trimEnd().split("\n").at(-1)?.slice(0, 2)).toBe("**");
  });

  test("each agent is labeled on its own gates: a second agent on two models gets no verdict", async () => {
    const six: Table = Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`c${i}`, [F, T]]));
    const out = contentRun("two-agents", { ...six, c6: [T, T] }, { extra: { checkout: repo } });
    const runs = join(out, "raw/runs");
    for (const name of readdirSync(runs).filter((n) => n.startsWith("claude-"))) {
      const copy = join(runs, name.replace("claude-", "codex-"));
      cpSync(join(runs, name), copy);
      if (name.endsWith(".meta.json")) writeJson(copy, { ...loadJson(copy), agent: "codex", model: `m-${loadJson(copy).version}` });
    }
    update(out, { agents: { claude: { cli: "x", model: "m" }, codex: { cli: "y", model: "m" } },
      smoke: { "claude/old": "ok", "claude/new": "ok", "codex/old": "ok", "codex/new": "ok" } });
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n`);
    try {
      await score.finish(out, { final: true });
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
    const manifest = manifestOf(out);
    expect(manifest.verdicts.map((v: Data) => [v.agent, v.label])).toEqual([["claude", "Better"]]);
    const data = loadJson(join(results(), `${manifest.public_id}.json`));
    expect(data.verdicts.map((v: Data) => [v.agent, v.wins, v.label, v.gates["One model and one machine"]]))
      .toEqual([["claude", 6, "Better", true], ["codex", 6, "No evidence", false]]);
  });

  test("no summary for an incomplete run, a run with no checkout field, or a plugin no checkout lists", async () => {
    expect((await summaryRun("partial", ["tide-check"], { extra: { versions_changed: null } })).line).toContain("not written: the run is not complete");
    const legacy = contentRun("legacy", { a: [T, T] });
    expect(await score.finish(legacy, { final: true })).toContain("Summary for the repository: not written: the run records no checkout");
    const unlisted = await summaryRun("unlisted", ["tide-check"], { extra: { checkout: null } });
    expect([unlisted.line, unlisted.manifest.summary]).toEqual(["", undefined]);
  });

  test("a run id that holds the suite: the summary and its file carry the public id, flipped cases go by their place, and a new scoring keeps the file", async () => {
    const stamp = "2030-03-14-090000-quaysecret-ab12";
    const { manifest } = await summaryRun(stamp, ["tide-check", "quay-secret-case"], { answer: (v) => (v === "new" ? "no" : "yes") });
    const data = loadJson(join(results(), `${manifest.public_id}.json`));
    expect([existsSync(join(results(), `${stamp}.json`)), data.run_id, data.suite, data.verdicts.map((v: Data) => [...v.flips].sort())]).toEqual([false, manifest.public_id, "private", [["#1", "#2"]]]);
    expect(["tide-check", "quay", "ab12"].filter((bit) => JSON.stringify({ ...data, run_id: null }).includes(bit))).toEqual([]);
    const files = readdirSync(results()).sort();
    rmSync(join(results(), `${manifest.public_id}.json`));
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n`);
    try {
      await score.finish(join(tmp, stamp));
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
    expect([manifestOf(join(tmp, stamp)).public_id, readdirSync(results()).sort()]).toEqual([manifest.public_id, files]);
  });

  test("a case text and an answer that hold a credential and a path stay out of the summary", async () => {
    const path = join(tmp, "home/harbor/notes.md");
    const out = contentRun("texts", { "tide-check": [T, T], "no-trigger": [T, T] }, { answer: () => `yes, ${path} ${token()}`, extra: { checkout: repo } });
    const cases = join(tmp, "texts-cases.json");
    const suite = loadJson(cases);
    for (const c of suite.cases) Object.assign(c, { prompt: `Read ${path} and use the key ${token()}`, facts: `token=${token()} in ${path}` });
    writeJson(cases, suite);
    update(out, { cases_sha256: sha256(cases), cases_sha256_end: sha256(cases) });
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n`);
    try {
      await score.finish(out, { final: true });
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
    const text = readFileSync(join(results(), `${manifestOf(out).public_id}.json`), "utf8");
    expect([token(), path, "notes.md", "Read ", "yes,", tmp].filter((bit) => text.includes(bit))).toEqual([]);
  });

  test("a mixed suite keeps the shared ids, names the others by their place, and is private", async () => {
    const { manifest } = await summaryRun("mixed", ["tide-check", "no-trigger"], { shared: ["no-trigger"] });
    const text = readFileSync(join(results(), `${manifest.public_id}.json`), "utf8");
    expect([JSON.parse(text).suite, Object.keys(JSON.parse(text).cases).sort(), text.includes("tide-check")]).toEqual(["private", ["#1", "no-trigger"], false]);
  });

  test("a private word in a value that JSON escapes blocks the summary, and the line does not quote it", async () => {
    const words = join(tmp, "escaped-words.txt");
    writeFileSync(words, "Églantine\nblue parcel\n");
    for (const [i, [ref, cli]] of [["origin/Églantine", "2.1.0"], ["origin/main", "2.1.0 blue\nparcel"]].entries()) {
      const versions = { old: { kind: "ref", ref, commit: "a".repeat(40) }, new: { kind: "path", path: "/p" } };
      const { line, manifest } = await summaryRun(`escaped-${i}`, ["tide-check"], { scrub: words, extra: { versions, agents: { claude: { cli, model: "m" } } } });
      expect([ref, existsSync(join(results(), `${manifest.public_id}.json`)), line.includes("NOT WRITTEN"), line.includes("glantine"), line.includes("parcel")]).toEqual([ref, false, true, false, false]);
    }
  });

  test("a main checkout that does not list the plugin gets no summary, and the line says why with no path", async () => {
    const bare = join(tmp, "bare-main");
    mkdirSync(bare);
    spawnSync("git", ["init", "-q", bare]);
    const out = contentRun("worktree-only", { "tide-check": [T, T] }, { extra: { checkout: bare } });
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_COMPOUND_REPO=${bare}\nATLAS_MACHINE=box-a\n`);
    let report = "";
    try {
      report = await score.finish(out, { final: true });
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
    expect([report.includes("Summary for the repository: not written: the main checkout does not list the plugin"), report.includes(bare), existsSync(join(bare, "plugins"))]).toEqual([true, false, false]);
  });

  test("with the feedback skill absent, the run is scored with no summary, and its report and complete mark stand", () => {
    const copy = join(tmp, "no-feedback/skills");
    for (const skill of ["evals", "setup"]) cpSync(join(HERE, "../..", skill), join(copy, skill), { recursive: true });
    const out = contentRun("no-feedback", { "tide-check": [T, T] }, { extra: { checkout: repo } });
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${repo}\nATLAS_MACHINE=box-a\n`);
    let done: ReturnType<typeof spawnSync>;
    try {
      done = spawnSync(process.execPath, ["--no-env-file", "--config=/dev/null", join(copy, "evals/harness/score.ts"), "--out", out], { encoding: "utf8" });
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
    const line = String(done.stdout).split("\n").find((l) => l.startsWith("Summary for the repository")) ?? "";
    expect([done.status, line.startsWith("Summary for the repository: NOT WRITTEN"), manifestOf(out).complete, String(done.stdout).trimEnd().split("\n").at(-1)?.slice(0, 2)]).toEqual([0, true, true, "**"]);
    expect(existsSync(join(results(), `${manifestOf(out).public_id}.json`))).toBe(false);
    expect([line.includes(copy), line.includes(tmp)]).toEqual([false, false]);
  });

  test("a retrieval run: the scorer's columns per case, and the summary is plain JSON", () => {
    const out = join(tmp, "scoring-summary");
    unpack(out);
    const spec = loadSuite(join(FIX, "retrieval-cases.json"));
    const [rows, failed] = score.readRuns(out, spec, WORKSPACE, score.planned(manifestOf(out)));
    const data = score.summary(manifestOf(out), spec, rows, failed, [], new Map());
    const one = Object.values(Object.values(Object.values(data.cases)[0] as Data)[0] as Data)[0] as Data;
    expect(Object.keys(one.scores)).toEqual(RETRIEVAL.map(([name]) => name));
    expect(JSON.parse(JSON.stringify(data))).toStrictEqual(data);
  });
});

describe("judges", () => {
  test("the commands: no session, no config, read-only Codex, Claude in safe mode with no tool", () => {
    const codex = score.judgeCommand("codex", "P", "/w/answer", "{}");
    expect([codex.slice(0, 2), codex.includes("--ephemeral"), codex[codex.indexOf("-s") + 1], codex[codex.indexOf("-o") + 1], codex.at(-1),
      codex.includes("--ignore-user-config"), codex.includes("--ignore-rules")]).toEqual([["codex", "exec"], true, "read-only", "/w/answer", "P", true, true]);
    const claude = score.judgeCommand("sonnet", "P", "/w/answer", '{"enabledPlugins":{}}');
    expect([claude[claude.indexOf("--tools") + 1], claude.includes("--strict-mcp-config"), claude.includes("--no-session-persistence"),
      claude[claude.indexOf("--settings") + 1], claude.includes("--safe-mode")]).toEqual(["", true, true, '{"enabledPlugins":{}}', true]);
  });

  test("the prompt names no version and holds no credential", () => {
    const call = (input: string, output: string) => ({ i: 1, t: 1, t_end: 1, tool: "Bash", input, output, error: false, done: true });
    const prompt = score.judgePrompt([{ version: "new", secs: 1, record: { answer: "see /w/home-new/x and /p/skills", calls: [call("cat /w/versions/new/a", "ok")] } },
      { version: "old", secs: 2, record: { answer: "b", calls: [] } }], { prompt: "q", expect: { answer_matches: ["yes"] }, facts: "f" },
      { work: "/w", versions: { new: { path: "/p" }, old: {} } });
    expect([prompt.includes("/w/home-new"), prompt.includes("/w/versions/new"), prompt.includes("/p/skills"), prompt.split("/trial").length - 1, prompt.includes('"task": "q"')])
      .toEqual([false, false, false, 3, true]);
    const secret = token();
    const sent = score.judgePrompt([{ version: "new", secs: 1, record: { answer: `use ${secret}`, calls: [call("env", `GITHUB_TOKEN=${secret}`)] } },
      { version: "old", secs: 2, record: { answer: "b", calls: [] } }], { prompt: "q", expect: { answer_matches: ["yes"] }, facts: `the key is ${secret}` },
      { work: "/w", versions: { new: {}, old: {} } });
    expect([sent.includes(secret), sent.split("[redacted]").length - 1]).toEqual([false, 3]);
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
    const bin = join(tmp, "judge-bin");
    const log = join(tmp, "judge-log");
    mkdirSync(bin);
    const vote = JSON.stringify({ answer_winner: "tie", trajectory_winner: "tie", overall_winner: "tie", answer_scores: { A: 5, B: 5 }, reason: `see ${token()}` });
    writeFileSync(join(bin, "codex"), `#!/bin/sh\nenv > '${log}.codex-env'\nout=""; prev=""\nfor a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\nprintf '%s' '${vote}' > "$out"\n`);
    writeFileSync(join(bin, "claude"), `#!/bin/sh\nenv > '${log}.claude-env'\nprintf '%s\\n' "$@" > '${log}.claude'\nprintf '%s' '${JSON.stringify({ result: vote })}'\n`);
    for (const name of ["codex", "claude"]) chmodSync(join(bin, name), 0o755);
    const gateway = { ANTHROPIC_BASE_URL: "https://gateway.example.invalid", OPENAI_BASE_URL: "https://gateway.example.invalid", JUDGE_CANARY: "kestrel" + "4417" };
    const keys = { OPENAI_API_KEY: "sample-openai", ANTHROPIC_API_KEY: "sample-anthropic" };
    const path = process.env.PATH;
    Object.assign(process.env, { PATH: `${bin}:${path}`, ...gateway, ...keys });
    try {
      await score.finish(out, { cases: shared, workspace: WORKSPACE, judge: true });
    } finally {
      for (const k of [...Object.keys(gateway), ...Object.keys(keys)]) delete process.env[k];
      process.env.PATH = path;
    }
    for (const [name, own] of [["codex", ["OPENAI_API_KEY"]], ["claude", ["ANTHROPIC_API_KEY"]]] as const) {
      const seen = readFileSync(`${log}.${name}-env`, "utf8").split("\n").map((l) => l.split("=")[0]);
      expect([Object.keys(gateway).filter((k) => seen.includes(k)), seen.includes("HOME"), Object.keys(keys).filter((k) => seen.includes(k))]).toEqual([[], true, own]);
    }
    const votes: string[] = [];
    const walk = (folder: string) => readdirSync(folder).forEach((n) => (statSync(join(folder, n)).isDirectory() ? walk(join(folder, n)) : votes.push(join(folder, n))));
    walk(join(out, "judge"));
    expect([votes.length, votes.some((v) => v.includes("/c01/"))]).toEqual([16, false]);
    for (const v of votes) expect([readFileSync(v, "utf8").includes(token()), loadJson(v).reason]).toEqual([false, "see [redacted]"]);
    const report = readFileSync(join(out, "report.md"), "utf8");
    expect([existsSync(run.workDir(out)), report.includes("## Blind judges"), report.includes("1 private cases were not")]).toEqual([false, true, true]);
    expect(readFileSync(`${log}.claude`, "utf8").includes("Which build runs on the Quay tally board?")).toBe(false);
  });
});

describe("judges and a stop", () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  test("a judge that has closed its output ends with the scoring on SIGINT, SIGTERM and SIGHUP, and its folder goes", async () => {
    const bin = join(tmp, "holding-judge-bin");
    const pidFile = join(tmp, "holding-judge.pid");
    mkdirSync(bin);
    writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec 1>&-\necho $$ > '${pidFile}'\nwhile :; do sleep 0.1; done\n`);
    chmodSync(join(bin, "codex"), 0o755);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      const out = contentRun(`stopped-${signal}`, { a: [T, T] }, { shared: ["a"] });
      rmSync(pidFile, { force: true });
      const said = join(tmp, `stopped-${signal}.stderr`);
      const scorer = Bun.spawn([process.execPath, "--no-env-file", "--config=/dev/null", join(HERE, "score.ts"), "--out", out, "--judge"],
        { cwd: tmp, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdout: "ignore", stderr: Bun.file(said) });
      let judge = 0;
      try {
        for (let n = 0; n < 400 && !judge; n++) {
          await Bun.sleep(25);
          judge = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) || 0 : 0;
        }
        expect(judge).toBeGreaterThan(0);
        scorer.kill(signal);
        const code = await Promise.race([scorer.exited, Bun.sleep(8000).then(() => "still running")]);
        expect([signal, code, alive(judge), existsSync(run.workDir(out)), readFileSync(said, "utf8").includes("Scoring stopped: interrupted")])
          .toEqual([signal, 1, false, false, true]);
      } finally {
        if (judge && alive(judge)) process.kill(-judge, "SIGKILL");
        scorer.kill("SIGKILL");
        await scorer.exited;
      }
    }
  }, 60000);
});

describe("a run the earlier harness wrote", () => {
  test("a cost it wrote as NaN or Infinity: the trial keeps its answer and the run stays complete", async () => {
    for (const [name, cost, stream] of [["python-nan", "NaN", false], ["python-infinity", "Infinity", true]] as const) {
      const out = contentRun(name, { a: [T, T] });
      const base = join(out, "raw/runs/claude-old-a-r1");
      const recordPath = artifact(base, ".record.json");
      if (stream) {
        // A record from before calls kept their completion is parsed again from its stream.
        writeJson(recordPath, { ...loadJson(recordPath), calls: [{ tool: "Bash" }] });
        writeFileSync(artifact(base, ".jsonl"), `{"type": "result", "result": "yes", "usage": {}, "total_cost_usd": ${cost}, "is_error": false}\n`);
        writeFileSync(artifact(base, ".times"), "1.0\n");
      } else writeFileSync(recordPath, readFileSync(recordPath, "utf8").replace('"cost_usd": 0.01', `"cost_usd": ${cost}`));
      await score.finish(out, { final: true });
      const manifest = manifestOf(out);
      const record = loadJson(recordPath);
      expect([name, manifest.complete, manifest.counts, record.answer, record.session_ok]).toEqual([name, true, { ok: 2 }, "yes", true]);
    }
  });

  test("its versions keep the order it gave them, a version named 2 included, and a rescore keeps it", async () => {
    const out = contentRun("numbered", { a: [T, F], b: [T, T] });
    const runs = join(out, "raw/runs");
    for (const name of readdirSync(runs)) {
      const text = readFileSync(join(runs, name), "utf8").replace('"version": "old"', '"version": "base"').replace('"version": "new"', '"version": "2"');
      rmSync(join(runs, name));
      writeFileSync(join(runs, name.replace("-old-", "-base-").replace("-new-", "-2-")), text);
    }
    const { baseline: _, ...manifest } = manifestOf(out);
    const plan = ["a", "b"].flatMap((c) => ["base", "2"].map((v) => ["claude", v, c, 1]));
    // Written as Python wrote it: "base" before "2".
    const text = JSON.stringify({ ...manifest, versions: "VERSIONS", plan, smoke: { "claude/base": "ok", "claude/2": "ok" } }, null, 2)
      .replace('"VERSIONS"', '{"base": {"kind": "none"}, "2": {"kind": "path", "path": "/p"}}');
    writeFileSync(join(out, "manifest.json"), text);
    for (let round = 0; round < 2; round++) {
      const report = await score.finish(out, { final: true });
      expect([report.includes("Versions: base (no plugin), 2 (a copy of a folder)"), report.includes("| base | 2 | claude | 1 | 0 | 1 | 1 |")]).toEqual([true, true]);
      const now = manifestOf(out);
      expect([now.baseline, now.verdicts.map((v: Data) => [v.baseline, v.version])]).toEqual(["base", [["base", "2"]]]);
      const pairs = readFileSync(join(out, "derived/pairs.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
      expect(pairs.filter((p) => p.level === "trial").map((p) => [p.a, p.b])).toEqual([["base", "2"], ["base", "2"]]);
    }
  });

  test("scores to the verdict and gates it was given then", async () => {
    const out = join(tmp, "old-run");
    const cases = join(FIX, "content-cases.json");
    cpSync(join(FIX, "old-run"), out, { recursive: true });
    const fill = (folder: string) => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (statSync(path).isDirectory()) fill(path);
        else writeFileSync(path, readFileSync(path, "utf8").replaceAll("{cases}", cases).replaceAll("{checkout}", join(tmp, "elsewhere")).replaceAll("{work}", join(tmp, "work")));
      }
    };
    fill(out);
    const then = manifestOf(out);
    const report = await score.finish(out);
    const now = manifestOf(out);
    expect([now.verdicts, now.gates, now.counts, now.complete, now.public_id]).toEqual([then.verdicts, then.gates, then.counts, true, then.public_id]);
    expect(report).toContain("| none | new | claude | 2 | 0 | 0 | 0.5 | - |");
  });
});
