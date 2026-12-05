"""Run Claude Code's own `claude plugin eval` on one version of a plugin and file the result like a
harness run: the same manifest.json and derived/trials.jsonl, so both kinds of run are read together.

    uv run --no-project --quiet python -I plugin_eval.py --plugin NAME [--version NAME=SPEC] [--trust-plugin]
        [--max-cost-usd USD] [--out RESULTS] [-- more flags for claude plugin eval]

The report is never published: the command always runs with --no-publish. Standard library only.
"""
import argparse
import fcntl
import hashlib
import logging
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
from agents import HARNESS, agent_env, load_json, now, write_json, write_jsonl

SUITE = "plugin-eval"
RESULT = "aggregate-result.json"
# The wrapper owns where results go and whether they leave the computer.
OWNED = ("--no-publish", "--publish-report", "--output-dir", "--json", "--report")
LOG = logging.getLogger("evals")


def command(folder, raw, max_cost, extra=(), trust=False):
    """The native command for one plugin folder. Never publishes, and writes only below `raw`."""
    for flag in extra:
        if flag.split("=")[0] in OWNED:
            raise ValueError(f"{flag.split('=')[0]} is set by this wrapper: results stay in the results folder, unpublished")
    return ["claude", "plugin", "eval", str(folder), "--no-publish", "--output-dir", str(raw),
            "--json", str(raw / "result.json"), "--max-cost-usd", f"{max_cost:g}",
            *(["--trust-plugin"] if trust else []), *extra]


def import_result(out, plugin, name, version, exit_code=None, started=None):
    """Turn the native result in <out>/raw into manifest.json, derived/ rows and a short report.
    The arm with the plugin is the version; the arm without it is the version `none`."""
    out = Path(out)
    path = out / "raw" / RESULT
    if not path.is_file():
        raise ValueError(f"No {RESULT} in {out / 'raw'}: the native run wrote no result (exit code {exit_code})")
    result = load_json(path)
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
    shares = score.case_shares(rows, "claude")
    cmp = score.compare_cases(shares, "none", name) if "none" in used else None
    verdicts = []
    if cmp:
        label, reason = score.label(cmp, not partial and not broken)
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
    done = not partial and exit_code in (None, 0, 1)
    manifest = harness.update(
        out, **head, scorer=SUITE, harness=HARNESS, status="complete" if done else "failed", complete=done,
        started=started or result.get("startedAt"), ended=now(), error=result.get("partialReason") if partial else None,
        versions={v: (dict(vs.recorded(version)) if v == name else dict(kind="none", commit=None, tree_sha256=None)) for v in used},
        baseline="none" if "none" in used else name, primary="claude",
        agents=dict(claude=dict(cli=result.get("claudeVersion"), model=", ".join(models) or "default")),
        reps=max([c.get("runsPerCase") or 1 for c in result.get("cases", [])], default=0),
        cases=len(result.get("cases", [])), case_ids=[c["name"] for c in result.get("cases", [])], counts=counts,
        verdicts=verdicts,
        native=dict(exit_code=exit_code, partial=partial, partialReason=result.get("partialReason"),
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
    (out / "report.md").write_text("\n".join(lines))
    return manifest


def arguments(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--plugin", required=True, help="the plugin under test")
    p.add_argument("--version", metavar="NAME=SPEC", help="ref:<git ref>, path:<plugin folder> or installed[:<id>] "
                   "(default: current=path:<the configured source folder>)")
    p.add_argument("--repo", type=Path, help="the plugin's source checkout, for a ref (default: the configured one)")
    p.add_argument("--out", type=Path, help="results folder (default: the plugin's .local/evals/<machine>/<run-id>)")
    p.add_argument("--max-cost-usd", type=float, default=5.0, help="hard cost ceiling passed to the native command (default: 5)")
    p.add_argument("--trust-plugin", action="store_true",
                   help="pass --trust-plugin: only for a plugin whose code and eval suite you would run yourself")
    p.add_argument("--import-only", action="store_true", help="file a native result already in <out>/raw, without running")
    p.add_argument("extra", nargs="*", help="after --, more flags for claude plugin eval (--case, --runs, --model, ...)")
    args = p.parse_args(argv)
    if args.import_only and not args.out:
        p.error("--import-only needs --out")
    if args.max_cost_usd <= 0:
        p.error("expected a positive --max-cost-usd")
    return args


def execute(args, journal):
    source = cc.plugin_source(args.plugin)
    spec = args.version or (f"current=path:{source[0]}" if source else None)
    if not spec:
        raise ValueError(f"No configured source for {args.plugin}: pass --version")
    (name, parsed), = vs.parse_specs([spec]).items()
    if parsed["kind"] == "none":
        raise ValueError("Give the version to test: the native command adds the arm without the plugin itself")
    repo = None
    if parsed["kind"] == "ref":
        repo = Path(vs.git(args.repo, "rev-parse", "--show-toplevel")).resolve() if args.repo else (source[1] if source else None)
    raw = args.out / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    started = now()
    harness.update(args.out, run_id=args.out.name, machine=cc.machine(), plugin=args.plugin, suite=SUITE, scorer=SUITE,
                   harness=HARNESS, status="running", complete=False, started=started, ended=None, error=None)
    journal.add("work", path=journal.work)
    harness.erase(journal.work)
    journal.work.mkdir(mode=0o700, parents=True)
    version = vs.resolve(parsed, args.plugin, repo, journal.work / "versions" / name)
    version["tree_sha256"] = vs.tree_digest(version["folder"])
    exit_code = None
    if not args.import_only:
        for old in (RESULT, "result.json", "report.html"):
            (raw / old).unlink(missing_ok=True)  # a result left by an earlier run here is not this run's
        (journal.work / "atlas.env").write_text("")
        argv = command(version["folder"], raw, args.max_cost_usd, args.extra, args.trust_plugin)
        LOG.info("Starting %s", " ".join(argv[:4]))
        proc = subprocess.Popen(argv, cwd=journal.work, env=agent_env(journal.work / "atlas.env"), start_new_session=True)
        try:
            exit_code = proc.wait()
        except BaseException:
            harness.stop_group(proc)
            raise
        if vs.tree_digest(version["folder"]) != version["tree_sha256"]:
            raise ValueError(f"The plugin folder changed during the run: {version['folder']}")
    manifest = import_result(args.out, args.plugin, name, version, exit_code, started)
    LOG.info("Report: %s", args.out / "report.md")
    for v in manifest["verdicts"]:
        LOG.info("Verdict: %s for %s against %s (%s)", v["label"], v["version"], v["baseline"], v["agent"])
    # 0 passed, 1 a case below the threshold, 2 partial: the native command's own exit codes.
    return exit_code or 0


def main(argv=None):
    args = arguments(argv)
    os.umask(0o077)
    args.out = args.out.expanduser().resolve() if args.out else harness.default_out(args.plugin, SUITE)
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    args.out.chmod(0o700)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    with (args.out / ".lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"Run stopped: another run is using {args.out}")
        journal = harness.Journal(args.out)

        def interrupt(sig, frame):
            raise KeyboardInterrupt

        signal.signal(signal.SIGTERM, interrupt)
        entry = harness.registry() / (hashlib.sha256(os.fsencode(args.out)).hexdigest()[:16] + ".json")
        try:
            harness.recover_others(args.out)
            if not journal.undo():
                return 1
            harness.mark_stopped(args.out, "interrupted")
            write_json(entry, dict(out=str(args.out), work=str(journal.work)))
            try:
                return execute(args, journal)
            except KeyboardInterrupt:
                harness.mark_stopped(args.out, "interrupted")
                raise
            except Exception as exc:
                harness.mark_stopped(args.out, "failed", error=f"{type(exc).__name__}: {exc}")
                raise
        finally:
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            if journal.undo():
                entry.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit("Run stopped: interrupted")
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError, cc.ConfigError) as exc:
        sys.exit(f"Run stopped: {exc}")
