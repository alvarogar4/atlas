// Run Claude Code's own `claude plugin eval` on one version of a plugin and file the result like a
// harness run (manifest.json, derived/trials.jsonl). Usage: `plugin-eval.ts --help`. The command always
// runs with --no-publish, writes into the work area, and its files reach the results folder redacted.
import { isUtf8 } from "node:buffer";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { catalog, expandUser, machine, pluginSource, realpathLoose } from "../../setup/tools/config.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";
import { agentEnv, type Data as Dict, HARNESS, isObject as isDict, loadJson, now, redactFile, writeJsonl, writeText } from "./agents.ts";
import { exited, Stop, supervised } from "./child.ts";
import { type Flag, parseOrExit, Usage } from "./flags.ts";
import { defaultOut, holdRun, Interrupted, LOG, markStopped, measuredCheckout, runMain, sweep, update } from "./run.ts";
import { caseShares, compareCases, describe, label, table } from "./score.ts";
import * as vs from "./versions.ts";

export const SUITE = "plugin-eval";
export const RESULT = "aggregate-result.json";
const NATIVE = [RESULT, "result.json", "report.html"]; // what the native command writes into <out>/raw
// The wrapper owns where results go, whether they leave the computer, and what the run may cost.
const OWNED = ["--no-publish", "--publish-report", "--output-dir", "--json", "--report", "--max-cost-usd"];

// The native command for one plugin folder. Never publishes, and writes only below `raw`.
export function command(folder: string, raw: string, maxCost: number, extra: string[] = [], trust = false): string[] {
  for (const flag of extra) {
    if (OWNED.includes(flag.split("=")[0]))
      throw new Error(`${flag.split("=")[0]} is set by this wrapper: results stay in the results folder, unpublished, under the wrapper's own cost ceiling`);
  }
  if (!(Number.isFinite(maxCost) && maxCost > 0)) throw new Error("--max-cost-usd takes a positive, finite number of dollars");
  return ["claude", "plugin", "eval", folder, "--no-publish", "--output-dir", raw, "--json", join(raw, "result.json"), "--max-cost-usd", String(maxCost),
    ...(trust ? ["--trust-plugin"] : []), ...extra];
}

// How many arm runs a native result declares (cases x arms x repeats), or null when it is no result.
function declared(result: unknown): number | null {
  if (!isDict(result) || !Array.isArray(result.cases) || !result.cases.length || !isDict(result.suite)) return null;
  if (!result.cases.every((c) => isDict(c) && Number.isInteger(c.runsPerCase) && typeof c.name === "string" && isDict(c.arms))) return null;
  return result.cases.reduce((n: number, c: Dict) => n + c.runsPerCase * (result.suite.ablation === "with-without" ? 2 : 1), 0);
}

// Turn the native result in <out>/raw into manifest.json, derived/ rows and a short report: the arm
// with the plugin is the version, the one without is `none`. Complete only after exit code 0, or 1
// when only the threshold failed, with every declared arm run present.
export function importResult(out: string, plugin: string, name: string, version: Dict, exitCode: number | null = null, started: string | null = null): Dict {
  const path = join(out, "raw", RESULT);
  if (!existsSync(path)) throw new Error(`No ${RESULT} in ${join(out, "raw")}: the native run wrote no result (exit code ${String(exitCode)})`);
  const result = loadJson(path);
  const expected = declared(result);
  if (expected === null) throw new Error(`${path} does not have the shape of a \`claude plugin eval\` result: nothing to import`);
  const source = ((result.suite.plugins ?? []) as unknown[]).filter(isDict);
  if (!source.some((p) => p.name === plugin))
    throw new Error(`The result in ${path} is for ${source.map((p) => String(p.name)).join(", ") || "no plugin"}, not for ${plugin}`);
  const head = { run_id: basename(out), machine: machine(), plugin, suite: SUITE };
  const arms: [string, string][] = [["with", name], ["without", "none"]];
  const trials: Dict[] = [];
  const rows: Dict[] = [];
  const cases: Dict[] = result.cases;
  for (const c of cases) {
    for (const [arm, versionName] of arms) {
      (c.arms[arm] ?? []).forEach((one: Dict, i: number) => {
        const graders = new Map<string, boolean>((one.graders ?? []).filter((g: Dict) => g.scored ?? true).map((g: Dict) => [g.name, Boolean(g.passed)]));
        const status = one.error ? "error" : "ok";
        const row: Dict = {
          ...head, agent: "claude", version: versionName, case: c.name, kind: null, split: null, rep: i + 1, status, secs: one.durationSeconds ?? null,
          passed: status === "ok" ? Boolean(one.passed) : null, score: one.score ?? null, turns: one.turns ?? null, cost_usd: one.costUsd ?? null,
          failed: [...graders].filter(([, ok]) => !ok).map(([g]) => g).sort(),
        };
        for (const [g, ok] of graders) row[`graders_${String(g).replace(/[^\p{L}\p{N}_]/gu, "_")}`] = ok;
        trials.push(row);
        if (status === "ok") rows.push({ agent: "claude", version: versionName, case: c.name, rep: i + 1, metrics: { passed: row.passed } });
      });
    }
  }
  const used = arms.map(([, v]) => v).filter((v) => trials.some((t) => t.version === v));
  const partial = Boolean(result.partial);
  const broken = trials.filter((t) => t.status !== "ok").length;
  // Exit code 1 with no arm run in error and a case below the threshold is a full measurement.
  const belowThreshold = exitCode === 1 && !broken && result.aggregates?.casesPassed < result.aggregates?.casesTotal;
  const problem = partial
    ? result.partialReason || "the native run stopped early"
    : trials.length !== expected
      ? `the result holds ${trials.length} of the ${expected} arm runs it declares`
      : exitCode === null
        ? "imported without the native command's exit code: whether it ran to its end is not known"
        : exitCode && !belowThreshold
          ? `the native command ended with exit code ${exitCode}: a case scored below the threshold, or one did not load or run (the native report says which)`
          : null;
  const done = problem === null;
  const shares = caseShares(rows, "claude", ["none", name]);
  const cmp = used.includes("none") ? compareCases(shares, "none", name) : null;
  let verdicts: Dict[] = [];
  if (cmp) {
    const [labelled, reason] = label(cmp, done && !broken);
    verdicts = [{ agent: "claude", baseline: "none", version: name, label: labelled, reason, wins: cmp.wins, losses: cmp.losses, ties: cmp.ties, p: cmp.p, flips: cmp.flips }];
  }
  const pairs = Object.entries((cmp?.outcomes ?? {}) as Dict).map(([c, outcome]) => ({
    ...head, level: "case", agent: "claude", case: c, rep: null, a: "none", b: name, winner: ({ win: name, loss: "none" } as Dict)[outcome] ?? "tie",
    a_share: shares[c].none, b_share: shares[c][name],
  }));
  mkdirSync(join(out, "derived"), { recursive: true });
  writeJsonl(join(out, "derived", "trials.jsonl"), trials);
  writeJsonl(join(out, "derived", "pairs.jsonl"), pairs);
  const totals: Dict = result.aggregates ?? {};
  const models = [...new Set(cases.filter((c) => c.model).map((c) => String(c.model)))].sort();
  const counts: Dict = {};
  for (const t of trials) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const suite: Dict = result.suite ?? {};
  const manifest = update(out, {
    ...head, scorer: SUITE, harness: HARNESS, status: done ? "complete" : "failed", complete: done, started: started || (result.startedAt ?? null),
    ended: now(), error: problem, baseline: used.includes("none") ? "none" : name, primary: "claude",
    versions: Object.fromEntries(used.map((v) => [v, v === name ? vs.recorded(version) : { kind: "none", commit: null, tree_sha256: null }])),
    agents: { claude: { cli: result.claudeVersion ?? null, model: models.join(", ") || "default" } }, reps: Math.max(0, ...cases.map((c) => c.runsPerCase || 1)),
    cases: cases.length, case_ids: cases.map((c) => c.name), counts, derived_rows: { trials: trials.length, pairs: pairs.length }, verdicts,
    native: {
      exit_code: exitCode, declared_runs: expected, plugins: source, root: suite.root ?? null, partial, partialReason: result.partialReason ?? null,
      schemaVersion: result.schemaVersion ?? null, costUsd: result.costUsd ?? null, durationSeconds: result.durationSeconds ?? null,
      threshold: suite.threshold ?? null, ablation: suite.ablation ?? null, ...totals,
    },
  });
  const passedOf = (c: Dict, arm: string) => `${(c.arms[arm] ?? []).filter((r: Dict) => r.passed).length} of ${(c.arms[arm] ?? []).length}`;
  const lines = [
    `# Eval report: ${plugin}, claude plugin eval`,
    "",
    `Run: \`${basename(out)}\`  `,
    `Version: ${describe(name, version)}  `,
    `Claude Code ${String(result.claudeVersion ?? null)}, model ${manifest.agents.claude.model}`,
    "",
    `Native result: ${String(totals.casesPassed ?? null)} of ${String(totals.casesTotal ?? null)} cases passed, overall score ` +
      `${String(totals.overallScore ?? null)}, mean delta against no plugin ${String(totals.meanDelta ?? null)}, ` +
      `$${Number(result.costUsd || 0).toFixed(4)}.${partial ? ` **Partial: ${result.partialReason || "stopped early"}.**` : ""}`,
    "",
    "The full native report, with prompts and grader verdicts, is `raw/report.html`.",
    "",
    "## Cases",
    "",
    ...table(
      ["Case", "Score with the plugin", "Score without", "Delta", "Runs passed with", "Runs passed without"],
      cases.map((c) => [c.name, (c.aggregates ?? {}).score ?? null, (c.aggregates ?? {}).scoreWithout ?? "-", (c.aggregates ?? {}).delta ?? "-", ...arms.map(([arm]) => passedOf(c, arm))]),
    ),
    "## Verdict",
    "",
  ];
  if (!verdicts.length) lines.push("No arm without the plugin: nothing to compare with.", "");
  for (const v of verdicts)
    lines.push(`**${v.label}**: \`${name}\` against the baseline \`none\` on claude. Cases: ${v.wins} won, ${v.losses} lost, ${v.ties} tied. Reason: ${v.reason}.`, "");
  writeText(join(out, "report.md"), lines.join("\n"));
  return manifest;
}

// Every regular file below `folder`, as paths relative to it.
const filesBelow = (folder: string): string[] =>
  existsSync(folder) ? (readdirSync(folder, { recursive: true }) as string[]).filter((rel) => lstatSync(join(folder, rel)).isFile()).sort() : [];

// A native file with credentials redacted: UTF-16 text (with its byte order mark) is read as text first,
// and a binary file (not UTF-8, with a NUL byte) is left as it is.
function redactNative(path: string): void {
  const data = readFileSync(path);
  if (data[0] === 0xff && data[1] === 0xfe) writeFileSync(path, new TextDecoder("utf-16le").decode(data.subarray(2)));
  else if (!isUtf8(data) && data.subarray(0, 8192).includes(0)) return;
  redactFile(path);
}

// The name a file is published under: every name in its path with credentials redacted.
const published = (rel: string) => rel.split("/").map((name) => redact(name, false) || MARK).join("/");

// Copy what the native command wrote in `staged` into `raw`, text and file names redacted. Runs on every way out.
function publish(staged: string, raw: string): void {
  for (const rel of filesBelow(staged)) {
    const from = join(staged, rel);
    redactNative(from);
    const to = join(raw, published(rel));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

const DESCRIPTION = "Run Claude Code's own `claude plugin eval` on one version of a plugin and file the result like a harness run.";

const FLAGS: Flag[] = [
  { names: ["--plugin"], help: "the plugin under test" },
  { names: ["--version"], metavar: "NAME=SPEC", help: "ref:<git ref>, path:<plugin folder> or installed[:<id>] (default: current=path:<the configured source folder>)" },
  { names: ["--repo"], help: "the plugin's source checkout, for a ref (default: the configured one)" },
  { names: ["--out"], help: "results folder (default: the plugin's private evals/<machine>/<run-id>)" },
  { names: ["--max-cost-usd"], kind: "float", default: 5.0, help: "hard cost ceiling passed to the native command (default: 5)" },
  { names: ["--trust-plugin"], kind: "bool", help: "pass --trust-plugin: only for a plugin whose code and eval suite you would run yourself" },
  { names: ["--import-only"], kind: "bool", help: "file a native result already in <out>/raw, without running" },
];

export function argumentsOf(argv: string[]): Dict {
  const a = parseOrExit("plugin-eval.ts", DESCRIPTION, argv, FLAGS, (p) => {
    if (!p.plugin) throw new Usage("the following arguments are required: --plugin");
    if (p.import_only && !p.out) throw new Usage("--import-only needs --out");
    try {
      command(".", ".", p.max_cost_usd as number, p.rest); // refuse a flag or a ceiling before anything is touched
      if (p.version && vs.parseSpecs([p.version as string]).has("none")) throw new Error("`none` is the native arm without the plugin: give the version another name");
    } catch (error) {
      throw new Usage((error as Error).message);
    }
  }, "EXTRA");
  return { plugin: a.plugin, version: a.version, repo: a.repo, out: a.out, maxCostUsd: a.max_cost_usd, trustPlugin: a.trust_plugin, importOnly: a.import_only, extra: a.rest };
}

async function execute(args: Dict, work: string, stop: Stop): Promise<number> {
  let source = pluginSource(args.plugin);
  if (args.repo) {
    // The plugin as the checkout --repo names holds it.
    const top = vs.checkout(expandUser(args.repo));
    const listed = catalog(top);
    source = listed.has(args.plugin) ? [listed.get(args.plugin) as string, top] : undefined;
  }
  const spec = args.version || (source ? `current=path:${source[0]}` : null);
  if (!spec) throw new Error(`No source for ${args.plugin} in ${args.repo || "a configured checkout"}: pass --version`);
  const [[name, parsed]] = [...vs.parseSpecs([spec])] as [string, Dict][];
  if (parsed.kind === "none") throw new Error("Give the version to test: the native command adds the arm without the plugin itself");
  const repo = parsed.kind === "ref" ? (args.repo ? vs.checkout(expandUser(args.repo)) : (source?.[1] ?? null)) : null;
  const raw = join(args.out, "raw");
  mkdirSync(raw, { recursive: true });
  const started = now();
  update(args.out, { run_id: basename(args.out), machine: machine(), plugin: args.plugin, suite: SUITE, scorer: SUITE, harness: HARNESS, status: "running", complete: false, started, ended: null, error: null });
  // The command runs on a copy of the version, like every trial of the harness.
  const version: Dict = vs.resolve(parsed, args.plugin, repo, join(work, "versions", name), [args.out]);
  version.tree_sha256 = vs.treeDigest(version.folder);
  let exitCode: number | null = null;
  if (!args.importOnly) {
    writeFileSync(join(work, "atlas.env"), "");
    const staged = join(work, "raw");
    mkdirSync(staged);
    const argv = command(version.folder, staged, args.maxCostUsd, args.extra, args.trustPlugin);
    LOG.info(`Starting ${argv.slice(0, 4).join(" ")}`);
    try {
      exitCode = await supervised(argv, { cwd: work, env: agentEnv(join(work, "atlas.env")), stdio: ["inherit", "inherit", "inherit"] }, async (proc) => {
        const how = await Promise.race([exited(proc), stop.signal.then(() => "stop" as const)]);
        return how === "stop" ? null : how;
      });
    } finally {
      publish(staged, raw);
    }
    if (stop.isSet) throw new Interrupted("interrupted");
    if (vs.treeDigest(version.folder) !== version.tree_sha256) throw new Error(`The copy of the plugin changed during the run: ${version.folder}`);
  } else for (const rel of filesBelow(raw)) redactNative(join(raw, rel)); // a result filed by hand is redacted where it is
  const manifest = importResult(args.out, args.plugin, name, version, exitCode, started);
  LOG.info(`Report: ${join(args.out, "report.md")}`);
  for (const v of manifest.verdicts) LOG.info(`Verdict: ${v.label} for ${v.version} against ${v.baseline} (${v.agent})`);
  // The native command's own exit codes (0 passed, 1 below the threshold, 2 partial), and 1 for a result refused here.
  if (exitCode === 0 && !manifest.complete) return 1;
  return exitCode || 0;
}

// A results folder this run may write: never one of another kind, never one that holds a native result.
function unused(out: string, importOnly: boolean): void {
  const held = join(out, "manifest.json");
  if (existsSync(held) && loadJson(held).suite !== SUITE) throw new Error(`${out} holds another kind of run: use a fresh results folder`);
  if (importOnly && existsSync(held) && ((loadJson(held).native ?? {}).exit_code ?? null) !== null)
    throw new Error(`${out} holds a native run already filed with its exit code: importing again would lose it`);
  if (!importOnly && NATIVE.some((name) => existsSync(join(out, "raw", name))))
    throw new Error(`${join(out, "raw")} already holds a native result: every run gets a results folder of its own (leave --out out, or name a new folder)`);
}

export async function main(argv: string[]): Promise<number> {
  const args = argumentsOf(argv);
  process.umask(0o077);
  await sweep();
  let out: string;
  if (args.out) {
    out = realpathLoose(expandUser(args.out));
    unused(out, args.importOnly);
    mkdirSync(out, { mode: 0o700, recursive: true });
  } else out = defaultOut(args.plugin, SUITE, null, measuredCheckout(args.plugin, args.repo));
  args.out = out;
  chmodSync(out, 0o700);
  return holdRun(out, async (stop, claimWork) => {
    unused(out, args.importOnly); // again, with the folder to itself: another run may have filled it meanwhile
    markStopped(out, "interrupted");
    return execute(args, claimWork(), stop);
  });
}

if (import.meta.main) runMain(main);