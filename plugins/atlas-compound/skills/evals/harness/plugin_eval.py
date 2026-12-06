"""Run Claude Code's own `claude plugin eval` on one version of a plugin and file the result like a
harness run: the same manifest.json and derived/trials.jsonl, so both kinds of run are read together.

    sh ../../setup/tools/python.sh plugin_eval.py --plugin NAME [--version NAME=SPEC] [--trust-plugin]
        [--max-cost-usd USD] [--out RESULTS] [-- more flags for claude plugin eval]

The report is never published: the command always runs with --no-publish. Standard library only.
"""
import argparse
import fcntl
import logging
import math
import os
from pathlib import Path
import re
import signal
import subprocess
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc
import run as harness
import score
import versions as vs
import agents
from agents import HARNESS, agent_env, load_json, now, write_jsonl, write_text

SUITE = "plugin-eval"
RESULT = "aggregate-result.json"
NATIVE = (RESULT, "result.json", "report.html")  # what the native command writes into <out>/raw
# The wrapper owns where results go, whether they leave the computer, and what the run may cost.
OWNED = ("--no-publish", "--publish-report", "--output-dir", "--json", "--report", "--max-cost-usd")
LOG = logging.getLogger("evals")


def command(folder, raw, max_cost, extra=(), trust=False):
    """The native command for one plugin folder. Never publishes, and writes only below `raw`."""
    for flag in extra:
        if flag.split("=")[0] in OWNED:
            raise ValueError(f"{flag.split('=')[0]} is set by this wrapper: results stay in the results folder, unpublished, "
                             "under the wrapper's own cost ceiling")
    if not (isinstance(max_cost, (int, float)) and math.isfinite(max_cost) and max_cost > 0):
        raise ValueError("--max-cost-usd takes a positive, finite number of dollars")
    return ["claude", "plugin", "eval", str(folder), "--no-publish", "--output-dir", str(raw),
            "--json", str(raw / "result.json"), "--max-cost-usd", f"{max_cost:g}",
            *(["--trust-plugin"] if trust else []), *extra]


def outcome(run):
    """Whether one arm run says how it ended: passed or not, or the error that stopped it."""
    return isinstance(run, dict) and (isinstance(run.get("passed"), bool) or bool(run.get("error") and isinstance(run["error"], str)))


def declared(result):
    """How many arm runs a native result says it holds (cases x arms x repeats), or None when it
    does not have the shape of a result."""
    cases, suite = (result.get("cases"), result.get("suite")) if isinstance(result, dict) else (None, None)
    if not isinstance(cases, list) or not cases or not isinstance(suite, dict):
        return None
    arms = 2 if suite.get("ablation") == "with-without" else 1
    total = 0
    for case in cases:
        runs = case.get("runsPerCase") if isinstance(case, dict) else None
        if not (isinstance(runs, int) and runs > 0 and isinstance(case.get("name"), str) and isinstance(case.get("arms"), dict)
                and all(isinstance(v, list) and all(outcome(r) for r in v) for v in case["arms"].values())):
            return None
        total += runs * arms
    return total


def mismatch(result):
    """Why a result's runs do not match what it declares, or None: unique case names, the arms of
    the ablation and no other, the declared repeats in each, and as many cases as its aggregate counts."""
    cases = result["cases"]
    arms = {"with", "without"} if result["suite"].get("ablation") == "with-without" else {"with"}
    names = [c["name"] for c in cases]
    if len(set(names)) != len(names):
        return "two cases with one name"
    for case in cases:
        if set(case["arms"]) != arms:
            return f"case {case['name']} has the arms {', '.join(sorted(case['arms'])) or 'none'}, not {', '.join(sorted(arms))}"
        short = [arm for arm in arms if len(case["arms"][arm]) != case["runsPerCase"]]
        if short:
            return f"case {case['name']} declares {case['runsPerCase']} runs and arm {short[0]} holds {len(case['arms'][short[0]])}"
    total = (result.get("aggregates") or {}).get("casesTotal")
    if total != len(cases):
        return f"the aggregate counts {total} cases and the result holds {len(cases)}"
    return None


def import_result(out, plugin, name, version, exit_code=None, started=None):
    """Turn the native result in <out>/raw into manifest.json, derived/ rows and a short report.
    The arm with the plugin is the version; the arm without it is the version `none`. The import
    is complete only when the native command ended with exit code 0 and the result holds every
    arm run it declares."""
    out = Path(out)
    path = out / "raw" / RESULT
    if not path.is_file():
        raise ValueError(f"No {RESULT} in {out / 'raw'}: the native run wrote no result (exit code {exit_code})")
    result = load_json(path)
    expected = declared(result)
    if expected is None:
        raise ValueError(f"{path} does not have the shape of a `claude plugin eval` result (a suite, and cases with their "
                         "arms and runs): nothing to import")
    source = [p for p in result["suite"].get("plugins") or [] if isinstance(p, dict)]
    if plugin not in [p.get("name") for p in source]:
        raise ValueError(f"The result in {path} is for {', '.join(str(p.get('name')) for p in source) or 'no plugin'}, "
                         f"not for {plugin}")
    head = dict(run_id=out.name, machine=cc.machine(), plugin=plugin, suite=SUITE)
    arms = {"with": name, "without": "none"}
    trials, rows = [], []
    for case in result.get("cases", []):
        for arm, version_name in arms.items():
            for rep, one in enumerate(case.get("arms", {}).get(arm) or [], 1):
                graders = {g["name"]: bool(g.get("passed")) for g in one.get("graders", []) if g.get("scored", True)}
                status = "ok" if not one.get("error") else "error"
                row = dict(head, agent="claude", version=version_name, case=case["name"], kind=None, split=None, rep=rep,
                           status=status, secs=one.get("durationSeconds"), passed=bool(one.get("passed")) if status == "ok" else None,
                           score=one.get("score"), turns=one.get("turns"), cost_usd=one.get("costUsd"),
                           failed=sorted(g for g, ok in graders.items() if not ok))
                row.update({"graders_" + re.sub(r"\W", "_", g): ok for g, ok in graders.items()})
                trials.append(row)
                if status == "ok":
                    rows.append(dict(agent="claude", version=version_name, case=case["name"], rep=rep,
                                     metrics=dict(passed=row["passed"])))
    used = [v for v in arms.values() if any(t["version"] == v for t in trials)]
    partial = bool(result.get("partial"))
    broken = sum(t["status"] != "ok" for t in trials)
    problem = (result.get("partialReason") or "the native run stopped early" if partial else
               mismatch(result) if mismatch(result) else
               "imported without the native command's exit code: whether it ran to its end is not known" if exit_code is None else
               f"the native command ended with exit code {exit_code}: a case scored below the threshold, or one did not "
               "load or run (the native report says which)" if exit_code else None)
    done = problem is None
    shares = score.case_shares(rows, "claude", ("none", name))
    cmp = score.compare_cases(shares, "none", name) if "none" in used else None
    verdicts = []
    if cmp:
        label, reason = score.label(cmp, done and not broken)
        verdicts = [dict(agent="claude", baseline="none", version=name, label=label, reason=reason, wins=cmp["wins"],
                         losses=cmp["losses"], ties=cmp["ties"], p=cmp["p"], flips=cmp["flips"])]
    pairs = [dict(head, level="case", agent="claude", case=case, rep=None, a="none", b=name,
                  winner={"win": name, "loss": "none"}.get(outcome, "tie"), a_share=shares[case]["none"],
                  b_share=shares[case][name]) for case, outcome in (cmp["outcomes"] if cmp else {}).items()]
    (out / "derived").mkdir(exist_ok=True)
    write_jsonl(out / "derived" / "trials.jsonl", trials)
    write_jsonl(out / "derived" / "pairs.jsonl", pairs)
    totals = result.get("aggregates", {})
    models = sorted({str(c.get("model")) for c in result.get("cases", []) if c.get("model")})
    counts = {}
    for t in trials:
        counts[t["status"]] = counts.get(t["status"], 0) + 1
    manifest = harness.update(
        out, **head, scorer=SUITE, harness=HARNESS, status="complete" if done else "failed", complete=done,
        started=started or result.get("startedAt"), ended=now(), error=problem,
        versions={v: (dict(vs.recorded(version)) if v == name else dict(kind="none", commit=None, tree_sha256=None)) for v in used},
        baseline="none" if "none" in used else name, primary="claude",
        agents=dict(claude=dict(cli=result.get("claudeVersion"), model=", ".join(models) or "default")),
        reps=max([c.get("runsPerCase") or 1 for c in result.get("cases", [])], default=0),
        cases=len(result.get("cases", [])), case_ids=[c["name"] for c in result.get("cases", [])], counts=counts,
        derived_rows=dict(trials=len(trials), pairs=len(pairs)), verdicts=verdicts,
        native=dict(exit_code=exit_code, declared_runs=expected, plugins=source, root=result["suite"].get("root"),
                    partial=partial, partialReason=result.get("partialReason"),
                    schemaVersion=result.get("schemaVersion"), costUsd=result.get("costUsd"),
                    durationSeconds=result.get("durationSeconds"), threshold=result.get("suite", {}).get("threshold"),
                    ablation=result.get("suite", {}).get("ablation"), **totals))
    lines = [f"# Eval report: {plugin}, claude plugin eval", "", f"Run: `{out.name}`  ",
             f"Version: {score.describe(name, version)}  ",
             f"Claude Code {result.get('claudeVersion')}, model {manifest['agents']['claude']['model']}", "",
             f"Native result: {totals.get('casesPassed')} of {totals.get('casesTotal')} cases passed, overall score "
             f"{totals.get('overallScore')}, mean delta against no plugin {totals.get('meanDelta')}, "
             f"${result.get('costUsd') or 0:.4f}." + (f" **Partial: {result.get('partialReason') or 'stopped early'}.**" if partial else ""),
             "", "The full native report, with prompts and grader verdicts, is `raw/report.html`.", "", "## Cases", ""]
    lines += score.table(["Case", "Score with the plugin", "Score without", "Delta", "Runs passed with", "Runs passed without"], (
        [c["name"], c.get("aggregates", {}).get("score"), c.get("aggregates", {}).get("scoreWithout", "-"),
         c.get("aggregates", {}).get("delta", "-"),
         *[f"{sum(bool(r.get('passed')) for r in c.get('arms', {}).get(arm) or [])} of {len(c.get('arms', {}).get(arm) or [])}"
           for arm in arms]] for c in result.get("cases", [])))
    lines += ["## Verdict", ""]
    if not verdicts:
        lines += ["No arm without the plugin: nothing to compare with.", ""]
    for v in verdicts:
        lines += [f"**{v['label']}**: `{name}` against the baseline `none` on claude. Cases: {v['wins']} won, "
                  f"{v['losses']} lost, {v['ties']} tied. Reason: {v['reason']}.", ""]
    write_text(out / "report.md", "\n".join(lines))
    return manifest


def arguments(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--plugin", required=True, help="the plugin under test")
    p.add_argument("--version", metavar="NAME=SPEC", help="ref:<git ref>, path:<plugin folder> or installed[:<id>] "
                   "(default: current=path:<the configured source folder>)")
    p.add_argument("--repo", type=Path, help="the plugin's source checkout, for a ref (default: the configured one)")
    p.add_argument("--out", type=Path, help="results folder (default: the plugin's private evals/<machine>/<run-id>)")
    p.add_argument("--max-cost-usd", type=float, default=5.0, help="hard cost ceiling passed to the native command (default: 5)")
    p.add_argument("--trust-plugin", action="store_true",
                   help="pass --trust-plugin: only for a plugin whose code and eval suite you would run yourself")
    p.add_argument("--import-only", action="store_true", help="file a native result already in <out>/raw, without running")
    p.add_argument("extra", nargs="*", help="after --, more flags for claude plugin eval (--case, --runs, --model, ...)")
    args = p.parse_args(argv)
    if args.import_only and not args.out:
        p.error("--import-only needs --out")
    try:
        command(Path("."), Path("."), args.max_cost_usd, args.extra)  # refuse a flag or a ceiling before anything is touched
        if args.version and "none" in vs.parse_specs([args.version]):
            raise ValueError("`none` is the native arm without the plugin: give the version another name")
    except ValueError as exc:
        p.error(str(exc))
    return args


def execute(args, journal):
    source = cc.plugin_source(args.plugin)
    if args.repo:  # the plugin as the checkout --repo names holds it, never as the first configured one does
        top = vs.checkout(args.repo)
        source = (cc.catalog(top)[args.plugin], top) if args.plugin in cc.catalog(top) else None
    spec = args.version or (f"current=path:{source[0]}" if source else None)
    if not spec:
        raise ValueError(f"No source for {args.plugin} in {args.repo or 'a configured checkout'}: pass --version")
    (name, parsed), = vs.parse_specs([spec]).items()
    if parsed["kind"] == "none":
        raise ValueError("Give the version to test: the native command adds the arm without the plugin itself")
    repo = None
    if parsed["kind"] == "ref":
        repo = vs.checkout(args.repo) if args.repo else (source[1] if source else None)
    raw = args.out / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    started = now()
    harness.update(args.out, run_id=args.out.name, machine=cc.machine(), plugin=args.plugin, suite=SUITE, scorer=SUITE,
                   harness=HARNESS, status="running", complete=False, started=started, ended=None, error=None)
    harness.check_work(journal.work, [*cc.repos(), repo, *(source or ()), *([Path(parsed["path"]).expanduser()] if parsed["kind"] == "path" else [])])
    journal.add("work", path=journal.work)
    harness.erase(journal.work)
    journal.work.mkdir(mode=0o700, parents=True)
    # The command runs on a copy of the version, like every trial of the harness.
    version = vs.resolve(parsed, args.plugin, repo, journal.work / "versions" / name, [args.out])
    version["tree_sha256"] = vs.tree_digest(version["folder"])
    exit_code = None
    if not args.import_only:
        (journal.work / "atlas.env").write_text("")
        argv = command(version["folder"], raw, args.max_cost_usd, args.extra, args.trust_plugin)
        LOG.info("Starting %s", " ".join(argv[:4]))
        with harness.supervised(argv, journal, raw, cwd=journal.work, env=agent_env(journal.work / "atlas.env")) as proc:
            try:
                exit_code = proc.wait()
            except BaseException:
                harness.stop_group(proc)
                raise
        if vs.tree_digest(version["folder"]) != version["tree_sha256"]:
            raise ValueError(f"The copy of the plugin changed during the run: {version['folder']}")
    manifest = import_result(args.out, args.plugin, name, version, exit_code, started)
    LOG.info("Report: %s", args.out / "report.md")
    for v in manifest["verdicts"]:
        LOG.info("Verdict: %s for %s against %s (%s)", v["label"], v["version"], v["baseline"], v["agent"])
    # 0 passed, 1 a case below the threshold, 2 partial: the native command's own exit codes. A live
    # result the wrapper does not accept is a failure too, whatever the native command said.
    if exit_code == 0 and not manifest["complete"]:
        return 1
    return exit_code or 0


def unused(out, import_only):
    """A results folder this run may write: never one of another kind, never one that holds a
    native result already (an earlier run's evidence is never deleted or overwritten)."""
    held = out / "manifest.json"
    if held.exists() and load_json(held).get("suite") != SUITE:
        raise ValueError(f"{out} holds another kind of run: use a fresh results folder")
    if import_only and held.exists() and (load_json(held).get("native") or {}).get("exit_code") is not None:
        raise ValueError(f"{out} holds a native run already filed with its exit code: importing again would lose it")
    if not import_only and any((out / "raw" / name).exists() for name in NATIVE):
        raise ValueError(f"{out / 'raw'} already holds a native result: every run gets a results folder of its own "
                         "(leave --out out, or name a new folder)")


def main(argv=None):
    args = arguments(argv)
    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    harness.recover_others()
    if not args.import_only:
        harness.claude_pinned(user=True)  # the native command takes no run settings: yours must not turn telemetry on
    if args.out:
        out = args.out.expanduser().resolve()
        unused(out, args.import_only)
        agents.private_output(out, agents.RESULT_FILES + ("raw/aggregate-result.json",))
        out.mkdir(mode=0o700, parents=True, exist_ok=True)
    else:
        out = harness.default_out(args.plugin, SUITE, checkout=harness.measured_checkout(args.plugin, args.repo))
    args.out = out
    out.chmod(0o700)
    with (out / ".lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"Run stopped: another run is using {out}")
        unused(out, args.import_only)  # again, with the folder to itself: another run may have filled it meanwhile
        journal = harness.Journal(out)

        def interrupt(sig, frame):
            raise KeyboardInterrupt

        signals = (signal.SIGTERM, signal.SIGHUP)
        for sig in signals:
            signal.signal(sig, interrupt)
        entry = None
        try:
            if not journal.undo():
                return 1
            harness.mark_stopped(out, "interrupted")
            entry = harness.register(out, journal.work)
            try:
                return execute(args, journal)
            except KeyboardInterrupt:
                harness.mark_stopped(out, "interrupted")
                raise
            except Exception as exc:
                harness.mark_stopped(out, "failed", error=f"{type(exc).__name__}: {exc}")
                raise
        finally:
            for sig in signals:
                signal.signal(sig, signal.SIG_IGN)
            if journal.undo() and entry:
                entry.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit("Run stopped: interrupted")
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError, cc.ConfigError) as exc:
        sys.exit(f"Run stopped: {exc}")
