// Run Claude Code's own `claude plugin eval` on one version of a plugin and file the result like a
// harness run: the same manifest.json and derived/trials.jsonl, so both kinds of run are read together.
//
//   bun --no-env-file --config=/dev/null plugin-eval.ts --plugin NAME [--version NAME=SPEC] [--trust-plugin]
//       [--max-cost-usd USD] [--out RESULTS] [-- more flags for claude plugin eval]
//
// The report is never published: the command always runs with --no-publish. The native command
// writes into the run's work area; what it wrote reaches the results folder with credentials redacted.
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { catalog, expandUser, machine, pluginSource, realpathLoose } from "../../setup/tools/config.ts";
import { flock, LOCK_EX, LOCK_NB } from "../../setup/tools/lock.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";
import { agentEnv, HARNESS, loadJson, now, redactFile, writeJsonl, writeText } from "./agents.ts";
import { exited, Stop, supervised } from "./child.ts";
import { type Flag, parseOrExit, Usage } from "./flags.ts";
import { fixed, general, pyStr } from "./format.ts";
import { claim, defaultOut, erase, type Held, LOG, markStopped, measuredCheckout, sweep, update, workDir } from "./run.ts";
import { caseShares, compareCases, describe, label, table } from "./score.ts";
import * as vs from "./versions.ts";

// biome-ignore lint: native results and manifests are free-form JSON
type Dict = Record<string, any>;

export const SUITE = "plugin-eval";
export const RESULT = "aggregate-result.json";
export const NATIVE = [RESULT, "result.json", "report.html"]; // what the native command writes into <out>/raw
// The wrapper owns where results go, whether they leave the computer, and what the run may cost.
const OWNED = ["--no-publish", "--publish-report", "--output-dir", "--json", "--report", "--max-cost-usd"];

// The native command for one plugin folder. Never publishes, and writes only below `raw`.
export function command(folder: string, raw: string, maxCost: number, extra: string[] = [], trust = false): string[] {
  for (const flag of extra) {
    if (OWNED.includes(flag.split("=")[0]))
      throw new Error(`${flag.split("=")[0]} is set by this wrapper: results stay in the results folder, unpublished, under the wrapper's own cost ceiling`);
  }
  if (!(typeof maxCost === "number" && Number.isFinite(maxCost) && maxCost > 0)) throw new Error("--max-cost-usd takes a positive, finite number of dollars");
  return [
    "claude",
    "plugin",
    "eval",
    folder,
    "--no-publish",
    "--output-dir",
    raw,
    "--json",
    join(raw, "result.json"),
    "--max-cost-usd",
    general(maxCost, 6),
    ...(trust ? ["--trust-plugin"] : []),
    ...extra,
  ];
}

const isDict = (value: unknown): value is Dict => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Whether one arm run says how it ended: passed or not, or the error that stopped it.
function outcome(run: unknown): boolean {
  return isDict(run) && (typeof run.passed === "boolean" || Boolean(run.error && typeof run.error === "string"));
}

// How many arm runs a native result says it holds (cases x arms x repeats), or null when it does not
// have the shape of a result.
export function declared(result: unknown): number | null {
  const [cases, suite] = isDict(result) ? [result.cases, result.suite] : [undefined, undefined];
  if (!Array.isArray(cases) || !cases.length || !isDict(suite)) return null;
  const arms = suite.ablation === "with-without" ? 2 : 1;
  let total = 0;
  for (const c of cases) {
    const runs = isDict(c) ? c.runsPerCase : undefined;
    if (
      !(Number.isInteger(runs) && runs > 0 && typeof c.name === "string" && isDict(c.arms) && Object.values(c.arms).every((v) => Array.isArray(v) && v.every(outcome)))
    )
      return null;
    total += runs * arms;
  }
  return total;
}

// Why a result's runs do not match what it declares, or null: unique case names, the arms of the
// ablation and no other, the declared repeats in each, and as many cases as its aggregate counts.
export function mismatch(result: Dict): string | null {
  const cases: Dict[] = result.cases;
  const arms = result.suite.ablation === "with-without" ? ["with", "without"] : ["with"];
  const names = cases.map((c) => c.name);
  if (new Set(names).size !== names.length) return "two cases with one name";
  for (const c of cases) {
    const have = Object.keys(c.arms).sort();
    if (have.length !== arms.length || !arms.every((arm) => have.includes(arm)))
      return `case ${c.name} has the arms ${have.join(", ") || "none"}, not ${[...arms].sort().join(", ")}`;
    const short = arms.filter((arm) => c.arms[arm].length !== c.runsPerCase);
    if (short.length) return `case ${c.name} declares ${c.runsPerCase} runs and arm ${short[0]} holds ${c.arms[short[0]].length}`;
  }
  const total = (result.aggregates ?? {}).casesTotal;
  if (total !== cases.length) return `the aggregate counts ${pyStr(total)} cases and the result holds ${cases.length}`;
  return null;
}

// Turn the native result in <out>/raw into manifest.json, derived/ rows and a short report. The arm
// with the plugin is the version; the arm without it is the version `none`. The import is complete
// only when the native command ended with exit code 0 and the result holds every arm run it declares.
export function importResult(out: string, plugin: string, name: string, version: Dict, exitCode: number | null = null, started: string | null = null): Dict {
  const path = join(out, "raw", RESULT);
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error(`No ${RESULT} in ${join(out, "raw")}: the native run wrote no result (exit code ${pyStr(exitCode)})`);
  const result = loadJson(path);
  const expected = declared(result);
  if (expected === null)
    throw new Error(`${path} does not have the shape of a \`claude plugin eval\` result (a suite, and cases with their arms and runs): nothing to import`);
  const source = ((result.suite.plugins ?? []) as unknown[]).filter(isDict);
  if (!source.some((p) => p.name === plugin))
    throw new Error(`The result in ${path} is for ${source.map((p) => pyStr(p.name)).join(", ") || "no plugin"}, not for ${plugin}`);
  const head = { run_id: basename(out), machine: machine(), plugin, suite: SUITE };
  const arms: [string, string][] = [
    ["with", name],
    ["without", "none"],
  ];
  const trials: Dict[] = [];
  const rows: Dict[] = [];
  const cases: Dict[] = result.cases ?? [];
  for (const c of cases) {
    for (const [arm, versionName] of arms) {
      ((c.arms ?? {})[arm] ?? []).forEach((one: Dict, i: number) => {
        const graders = new Map<string, boolean>();
        for (const g of one.graders ?? []) if (g.scored ?? true) graders.set(g.name, Boolean(g.passed));
        const status = one.error ? "error" : "ok";
        const row: Dict = {
          ...head,
          agent: "claude",
          version: versionName,
          case: c.name,
          kind: null,
          split: null,
          rep: i + 1,
          status,
          secs: one.durationSeconds ?? null,
          passed: status === "ok" ? Boolean(one.passed) : null,
          score: one.score ?? null,
          turns: one.turns ?? null,
          cost_usd: one.costUsd ?? null,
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
  const problem = partial
    ? result.partialReason || "the native run stopped early"
    : (mismatch(result) ??
      (exitCode === null
        ? "imported without the native command's exit code: whether it ran to its end is not known"
        : exitCode
          ? `the native command ended with exit code ${exitCode}: a case scored below the threshold, or one did not load or run (the native report says which)`
          : null));
  const done = problem === null;
  const shares = caseShares(rows, "claude", ["none", name]);
  const cmp = used.includes("none") ? compareCases(shares, "none", name) : null;
  let verdicts: Dict[] = [];
  if (cmp) {
    const [labelled, reason] = label(cmp, done && !broken);
    verdicts = [{ agent: "claude", baseline: "none", version: name, label: labelled, reason, wins: cmp.wins, losses: cmp.losses, ties: cmp.ties, p: cmp.p, flips: cmp.flips }];
  }
  const pairs = Object.entries((cmp?.outcomes ?? {}) as Dict).map(([c, result_]) => ({
    ...head,
    level: "case",
    agent: "claude",
    case: c,
    rep: null,
    a: "none",
    b: name,
    winner: ({ win: name, loss: "none" } as Dict)[result_] ?? "tie",
    a_share: shares[c].none,
    b_share: shares[c][name],
  }));
  mkdirSync(join(out, "derived"), { recursive: true });
  writeJsonl(join(out, "derived", "trials.jsonl"), trials);
  writeJsonl(join(out, "derived", "pairs.jsonl"), pairs);
  const totals: Dict = result.aggregates ?? {};
  const models = [...new Set(cases.filter((c) => c.model).map((c) => pyStr(c.model)))].sort();
  const counts: Dict = {};
  for (const t of trials) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const suite: Dict = result.suite ?? {};
  const manifest = update(out, {
    ...head,
    scorer: SUITE,
    harness: HARNESS,
    status: done ? "complete" : "failed",
    complete: done,
    started: started || (result.startedAt ?? null),
    ended: now(),
    error: problem,
    versions: Object.fromEntries(used.map((v) => [v, v === name ? { ...vs.recorded(version) } : { kind: "none", commit: null, tree_sha256: null }])),
    baseline: used.includes("none") ? "none" : name,
    primary: "claude",
    agents: { claude: { cli: result.claudeVersion ?? null, model: models.join(", ") || "default" } },
    reps: Math.max(0, ...cases.map((c) => c.runsPerCase || 1)),
    cases: cases.length,
    case_ids: cases.map((c) => c.name),
    counts,
    derived_rows: { trials: trials.length, pairs: pairs.length },
    verdicts,
    native: {
      exit_code: exitCode,
      declared_runs: expected,
      plugins: source,
      root: suite.root ?? null,
      partial,
      partialReason: result.partialReason ?? null,
      schemaVersion: result.schemaVersion ?? null,
      costUsd: result.costUsd ?? null,
      durationSeconds: result.durationSeconds ?? null,
      threshold: suite.threshold ?? null,
      ablation: suite.ablation ?? null,
      ...totals,
    },
  });
  const passedOf = (c: Dict, arm: string) => {
    const runs: Dict[] = (c.arms ?? {})[arm] ?? [];
    return `${runs.filter((r) => Boolean(r.passed)).length} of ${runs.length}`;
  };
  const lines = [
    `# Eval report: ${plugin}, claude plugin eval`,
    "",
    `Run: \`${basename(out)}\`  `,
    `Version: ${describe(name, version)}  `,
    `Claude Code ${pyStr(result.claudeVersion ?? null)}, model ${manifest.agents.claude.model}`,
    "",
    `Native result: ${pyStr(totals.casesPassed ?? null)} of ${pyStr(totals.casesTotal ?? null)} cases passed, overall score ` +
      `${pyStr(totals.overallScore ?? null)}, mean delta against no plugin ${pyStr(totals.meanDelta ?? null)}, ` +
      `$${fixed(result.costUsd || 0, 4)}.${partial ? ` **Partial: ${result.partialReason || "stopped early"}.**` : ""}`,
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
function filesBelow(folder: string, rel = ""): string[] {
  const found: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(folder, rel)).sort();
  } catch {
    return found;
  }
  for (const name of names) {
    const path = rel ? `${rel}/${name}` : name;
    const kind = lstatSync(join(folder, path));
    if (kind.isDirectory()) found.push(...filesBelow(folder, path));
    else if (kind.isFile()) found.push(path);
  }
  return found;
}

// The text of a file whose byte order mark says UTF-16 or UTF-32; undefined for any other file.
function marked(data: Buffer): string | undefined {
  const utf32 = (little: boolean) => {
    let text = "";
    for (let at = 4; at + 4 <= data.length; at += 4) {
      const code = little ? data.readUInt32LE(at) : data.readUInt32BE(at);
      text += code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? "\ufffd" : String.fromCodePoint(code);
    }
    return data.length % 4 ? `${text}\ufffd` : text;
  };
  const starts = (...bytes: number[]) => bytes.every((b, i) => data[i] === b);
  if (starts(0xff, 0xfe, 0, 0)) return utf32(true);
  if (starts(0, 0, 0xfe, 0xff)) return utf32(false);
  if (starts(0xff, 0xfe)) return new TextDecoder("utf-16le").decode(data.subarray(2));
  if (starts(0xfe, 0xff)) return new TextDecoder("utf-16be").decode(data.subarray(2));
  return undefined;
}

// Whether a file is binary data: neither UTF-8 nor marked as UTF-16 or UTF-32, with a zero byte early on.
function binary(data: Buffer): boolean {
  return marked(data) === undefined && !isUtf8(data) && data.subarray(0, 8192).includes(0);
}

function isUtf8(data: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data);
    return true;
  } catch {
    return false;
  }
}

// Redact a file's text where it is, written back as UTF-8: text in UTF-16 or UTF-32 is read as its byte order
// mark says.
function redactText(path: string): void {
  const data = readFileSync(path);
  if (binary(data)) return;
  const text = marked(data);
  if (text !== undefined) writeFileSync(path, text);
  redactFile(path);
}

// The name each file is published under: every name in its path with credentials redacted, and a
// number added where two names in one folder would come out the same.
function names(): (rel: string) => string {
  const given = new Map<string, string>(); // a path as written → as published
  const taken = new Set<string>();
  return (rel) => {
    let path = "";
    let out = "";
    for (const name of rel.split("/")) {
      path = path ? `${path}/${name}` : name;
      const known = given.get(path);
      if (known !== undefined) {
        out = known;
        continue;
      }
      const kept = redact(name, false) || MARK;
      const ext = extname(kept);
      const folder = out;
      out = join(folder, kept);
      for (let n = 2; taken.has(out); n++) out = join(folder, `${kept.slice(0, kept.length - ext.length)}.${n}${ext}`);
      given.set(path, out);
      taken.add(out);
    }
    return out;
  };
}

// Publish what the native command wrote in `staged` into `raw`, file by file, its text and its file
// names with credentials redacted. Runs on every way out of the native command.
function publish(staged: string, raw: string): void {
  const named = names();
  for (const rel of filesBelow(staged)) {
    const from = join(staged, rel);
    redactText(from);
    const to = join(raw, named(rel));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

// Redact the files of a native result filed by hand (--import-only), where they are.
function redactInPlace(raw: string): void {
  for (const rel of filesBelow(raw)) redactText(join(raw, rel));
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
  const a = parseOrExit(
    "plugin-eval.ts",
    DESCRIPTION,
    argv,
    FLAGS,
    (p) => {
      if (!p.plugin) throw new Usage("the following arguments are required: --plugin");
      if (p.import_only && !p.out) throw new Usage("--import-only needs --out");
      try {
        command(".", ".", p.max_cost_usd as number, p.rest); // refuse a flag or a ceiling before anything is touched
        if (p.version && vs.parseSpecs([p.version as string]).has("none")) throw new Error("`none` is the native arm without the plugin: give the version another name");
      } catch (error) {
        throw new Usage((error as Error).message);
      }
    },
    "EXTRA",
  );
  return { plugin: a.plugin, version: a.version, repo: a.repo, out: a.out, maxCostUsd: a.max_cost_usd, trustPlugin: a.trust_plugin, importOnly: a.import_only, extra: a.rest };
}

let interrupted = false;

class Interrupted extends Error {}

async function execute(args: Dict, work: string, stop: Stop): Promise<number> {
  let source = pluginSource(args.plugin);
  if (args.repo) {
    // The plugin as the checkout --repo names holds it, never as the first configured one does.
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
    if (interrupted) throw new Interrupted("interrupted");
    if (vs.treeDigest(version.folder) !== version.tree_sha256) throw new Error(`The copy of the plugin changed during the run: ${version.folder}`);
  } else redactInPlace(raw);
  const manifest = importResult(args.out, args.plugin, name, version, exitCode, started);
  LOG.info(`Report: ${join(args.out, "report.md")}`);
  for (const v of manifest.verdicts) LOG.info(`Verdict: ${v.label} for ${v.version} against ${v.baseline} (${v.agent})`);
  // 0 passed, 1 a case below the threshold, 2 partial: the native command's own exit codes. A live
  // result the wrapper does not accept is a failure too, whatever the native command said.
  if (exitCode === 0 && !manifest.complete) return 1;
  return exitCode || 0;
}

// A results folder this run may write: never one of another kind, never one that holds a native
// result already (an earlier run's evidence is never deleted or overwritten).
function unused(out: string, importOnly: boolean): void {
  const held = join(out, "manifest.json");
  if (existsSync(held) && loadJson(held).suite !== SUITE) throw new Error(`${out} holds another kind of run: use a fresh results folder`);
  if (importOnly && existsSync(held) && ((loadJson(held).native ?? {}).exit_code ?? null) !== null)
    throw new Error(`${out} holds a native run already filed with its exit code: importing again would lose it`);
  if (!importOnly && NATIVE.some((name) => existsSync(join(out, "raw", name))))
    throw new Error(`${join(out, "raw")} already holds a native result: every run gets a results folder of its own (leave --out out, or name a new folder)`);
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const ignore = () => {};

export async function main(argv: string[]): Promise<number> {
  const args = argumentsOf(argv);
  process.umask(0o077);
  sweep();
  let out: string;
  if (args.out) {
    out = realpathLoose(expandUser(args.out));
    unused(out, args.importOnly);
    mkdirSync(out, { mode: 0o700, recursive: true });
  } else out = defaultOut(args.plugin, SUITE, null, measuredCheckout(args.plugin, args.repo));
  args.out = out;
  chmodSync(out, 0o700);
  const lock = openSync(join(out, ".lock"), "a");
  try {
    if (flock(lock, LOCK_EX | LOCK_NB) !== 0) throw new Error(`another run is using ${out}`);
    unused(out, args.importOnly); // again, with the folder to itself: another run may have filled it meanwhile
    const stop = new Stop();
    const onSignal = () => {
      interrupted = true;
      stop.set();
    };
    for (const sig of SIGNALS) process.on(sig, onSignal);
    let work: string | undefined;
    let claimed: Held | undefined;
    try {
      markStopped(out, "interrupted");
      work = workDir(out);
      claimed = claim(work, out);
      try {
        return await execute(args, work, stop);
      } catch (error) {
        if (error instanceof Interrupted || interrupted) {
          markStopped(out, "interrupted");
          throw new Interrupted("interrupted");
        }
        markStopped(out, "failed", { error: `${(error as Error).name}: ${(error as Error).message}` });
        throw error;
      }
    } finally {
      for (const sig of SIGNALS) {
        process.off(sig, onSignal);
        process.on(sig, ignore);
      }
      if (work) {
        erase(work);
        claimed?.close();
      }
    }
  } finally {
    closeSync(lock);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`Run stopped: ${error instanceof Interrupted ? "interrupted" : (error as Error).message}\n`);
      process.exit(1);
    },
  );
}
