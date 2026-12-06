"""Checks for the eval harness: `uv run --no-project --no-config --python 3.13 --quiet python -I selftest.py`.

No model calls and no network: invented streams, local Git objects and a local emitter that
stands in for the three CLIs. Everything runs in a throwaway folder with a throwaway home, config,
state and cache, pinned before the first check runs, so the real config, the real Grok trust file
and the real checkouts are never touched. The whole run has git pointed at a decoy repository
through its environment, the way a git hook would: the decoy must come out untouched.
"""
import errno
import fcntl
import getpass
import hashlib
import json
import os
from pathlib import Path
import random
import re
import shutil
import signal
import socket
import string
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
from unittest.mock import patch

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import agents
import plugin_eval
import run
import score
import scorers
import suite as suites
import versions as vs
from run import cc
from scorers import content, retrieval

# Who and where this runs, read before the self-test pins its throwaway home: none of it may reach
# a file meant for a repository. Short names are left out, since they match by chance.
PERSONAL = [bit for bit in {socket.gethostname().split(".")[0], getpass.getuser(), str(Path.home())} if len(bit) >= 4]
FIX = HERE / "fixtures"
WORKSPACE = Path("/fixture/vault")
PLUGIN = "pier-notes"
checks = 0


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def raises(kind, call, label, text=""):
    global checks
    try:
        call()
    except kind as exc:
        if text not in str(exc):
            raise AssertionError(f"{label}: expected {text!r} in {str(exc)!r}")
        checks += 1
        return
    raise AssertionError(f"{label}: expected {kind.__name__}")


def unpack(out):
    """Invented trials (streams, arrival times, meta) packed into one file; unpacked as run.py lays them out."""
    for name, text in agents.load_json(FIX / "selftest-trials.json").items():
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(text)
    for meta in (out / "raw/runs").glob("*.meta.json"):
        if agents.load_json(meta)["status"] == "ok":
            agents.write_json(meta.with_name(meta.name.removesuffix(".meta.json") + ".files.json"), [])
    cases = FIX / "retrieval-cases.json"
    sha = hashlib.sha256(cases.read_bytes()).hexdigest()
    run.update(out, cases_path=str(cases), cases_sha256=sha, cases_sha256_end=sha, versions_changed=[])


def scoring(tmp):
    out = tmp / "scoring"
    unpack(out)
    spec = suites.load_suite(FIX / "retrieval-cases.json")
    plan = score.planned(agents.load_json(out / "manifest.json"))
    check(len(plan), 24, "a folder with no stored plan gets the one its manifest implies")
    rows, failed = score.read_runs(out, spec, WORKSPACE, plan)
    check([(m["agent"], m["version"], m["case"], m["status"]) for m in failed],
          [("codex", "pr", "c03", "quota")], "failed trial")
    # In order: citations, surfaced, current, stale, superseded, calls, first hit index/time,
    # first open index/time, wasted note count, first search tool, and whether the trial passed.
    stale = (0, 0, 0, True, True, 1, None, None, None, None, 0, None, False)
    direct = (1, 1, 1, False, False, 1, 1, 2.5, 1, 2.5, 0, None, True)
    felt = (1, 1, None, False, False, 1, 1, 2.5, 1, 2.5, 0, None, True)
    exact = (1, 1, None, False, False, 1, 1, 1.4, None, None, 0, "grep", True)
    one = (1/3, 1/3, None, False, False, 1, 1, 2.5, 1, 2.5, 0, None, False)
    only = (1, 1, 1, False, False, 1, 1, 1.4, None, None, 0, "grep", True)
    expected = {
        "claude": [
            (stale, (1, 1, 1, False, False, 2, 1, 1.4, 2, 2.5, 0, "qmd_query", True)),
            ((1, 1, 0, True, False, 1, 1, 1.4, None, None, 0, "grep", False), only),
            (felt, felt), (one, exact)],
        "codex": [
            (stale, (1, 1, 1, False, False, 3, 2, 1.4, 3, 2.5, 0, "grep", True)),
            (direct, (1, 1, 1, False, False, 2, 2, 1.4, None, None, 1, "grep", True)),
            (exact, None), (exact, one)],
        "grok": [
            (stale, (1, 1, 1, False, False, 2, 1, 1.4, 2, 2.5, 0, "grep", True)),
            (direct, direct),
            (felt, (1, 1, None, False, False, 1, 1, .9, None, None, 0, "grep", True)), (exact, exact)]}
    fields = ("found", "surfaced", "latest", "stale_only", "superseded_only", "calls",
              "calls_to_relevant", "secs_to_relevant", "opened_calls", "opened_secs", "waste", "first_search", "passed")
    by_id = {(r["agent"], r["case"], r["version"]): r for r in rows}
    check(len(rows), 23, "successful trials")
    for agent, trials in expected.items():
        for i, pair in enumerate(trials, 1):
            for v, exp in zip(("main", "pr"), pair):
                key = agent, f"c{i:02}", v
                if exp is None:
                    check(key in by_id, False, "quota excluded")
                    continue
                m = by_id[key]["metrics"]
                for field, value in zip(fields, exp, strict=True):
                    check(m[field], value, f"{key} {field}")
                check(m["usage"]["input_tokens"], {"claude":110, "codex":100, "grok":103}[agent], "input tokens")
                check(m["usage"]["output_tokens"], {"claude":21, "codex":22, "grok":24}[agent], "output tokens")
                check(m["cost_usd"], .31 if agent == "claude" else None, "cost")
    def trial(agent, case):
        return by_id[agent, case, "pr"]
    check(trial("codex", "c01")["metrics"]["research"], 1, "repeat search")
    check(trial("claude", "c01")["metrics"]["counts"], {"skill":1, "qmd_query":1, "qmd_get":1}, "tool mix")
    check(trial("codex", "c02")["metrics"]["wasted_notes"], ["resources/ink-mix.md"], "wasted path")
    call = trial("codex", "c01")["record"]["calls"][0]
    check((call["exit_code"], call["error"], call["input"], call["t"]),
          (1, False, "rg -l missing-brass /fixture/vault", .5), "deduplicated start and no-match")
    rec = trial("grok", "c01")["record"]
    check(rec["calls"][0]["output"], "/fixture/vault/areas/log/2030-03-11.md", "decoded byte list")
    check(rec["answer"], "Both screens run v2.1.4. areas/log/2030-03-11.md", "final chunks only")
    check(all(r["record"]["session_ok"] for r in rows), True, "session completion")
    matched = list(score.pairs(rows, "main", "pr"))
    for agent, totals in [("claude", (0,3,1,.25)), ("codex", (1,2,0,1)), ("grok", (0,2,2,.5))]:
        check(score.tally(p for p in matched if p[0]["agent"] == agent), totals, agent + " pairs")
    check(score.tally(matched), (1, 7, 3, .0703125), "overall pairs")
    check(score.sign_test(13, 7), .26317596435546875, "small sample")
    check((score.sign_test(6, 0), score.sign_test(5, 0)), (.03125, .0625), "six untied cases is the least that can reach 0.05")
    cmd = [sys.executable, "-I", HERE / "score.py", "--out", out, "--cases", FIX / "retrieval-cases.json",
           "--workspace", WORKSPACE, "--report", tmp / "copy.md"]
    report = subprocess.check_output(cmd, text=True)
    check(report, (out / "report.md").read_text(), "report stdout")
    check(report, (tmp / "copy.md").read_text(), "second report")
    check("| codex | pr | c03 | 1 | quota |" in report, True, "quota row visible")
    check("| main | pr | Overall | 1 | 7 | 3 | 0.0703125 |" in report, True, "paired report")
    check(all(s in report for s in ("2030-03-14", "1 FAILED", "## Cases", "## Flags", "superseded_only")), True, "sections")
    # --report never replaces a file, and never writes into a configured plugin checkout (a link to one included).
    checkout = tmp / "plugin-checkout"
    seed_repo(checkout)
    run.git(checkout, "worktree", "add", "-q", "--detach", tmp / "plugin-worktree")
    plain = tmp / "plain-checkout"  # a configured folder outside git: only the link's own target says where it is
    (plain / "notes").mkdir(parents=True)
    (tmp / "checkout-link").symlink_to(plain)
    kept = [(out / name).read_bytes() for name in ("manifest.json", "report.md")]
    for label, target, said in [("an existing file", tmp / "copy.md", "name a new file"), ("a configured checkout", checkout / "r.md", "outside the configured"),
                                ("a link into one outside git", tmp / "checkout-link/notes/r.md", "outside the configured"),
                                ("a linked worktree of one", tmp / "plugin-worktree/r.md", "outside the configured")]:
        configured = plain if "outside git" in label else checkout
        refused = subprocess.run([*cmd[:-1], target], env=dict(os.environ, ATLAS_COMPOUND_REPO=str(configured)), capture_output=True, text=True)
        check((refused.returncode != 0, said in refused.stderr, [(out / name).read_bytes() for name in ("manifest.json", "report.md")] == kept,
               (tmp / "copy.md").read_text() == report, [p for p in (checkout / "r.md", plain / "notes/r.md", tmp / "plugin-worktree/r.md") if p.exists()]), (True, True, True, True, []),
              f"--report on {label} is refused before anything is written: {refused.stderr}")
    # Any other checkout too, configured or not: only where git ignores that very file name (a rule can ignore a folder and
    # re-include report.md), and never in a plugin folder.
    loose = tmp / "loose-checkout"
    seed_repo(loose)
    (loose / ".gitignore").write_text("out/\nmixed/*\n!mixed/r.md\n")
    (loose / "kit/.claude-plugin").mkdir(parents=True)
    (loose / "kit/.claude-plugin/plugin.json").write_text("{}")
    (tmp / "kit-outside/.claude-plugin").mkdir(parents=True)
    (tmp / "kit-outside/.claude-plugin/plugin.json").write_text("{}")
    for label, target, said in [("a checkout that does not ignore it", loose / "r.md", "git does not ignore it"),
                                ("a folder whose rule re-includes report.md", loose / "mixed/r.md", "does not ignore r.md"),
                                ("a plugin folder outside any checkout", tmp / "kit-outside/r.md", "inside the plugin folder")]:
        refused = subprocess.run([*cmd[:-1], target], capture_output=True, text=True)
        check((refused.returncode != 0, said in refused.stderr, target.exists(), [(out / name).read_bytes() for name in ("manifest.json", "report.md")] == kept),
              (True, True, False, True), f"--report in {label} is refused before anything is written: {refused.stderr}")
    (loose / "out").mkdir()
    allowed = subprocess.run([*cmd[:-1], loose / "out/r.md"], capture_output=True, text=True)
    check((allowed.returncode, (loose / "out/r.md").is_file()), (0, True), f"--report where git ignores it is written: {allowed.stderr}")
    shutil.rmtree(loose)
    cmd[-1] = tmp / "copy-again.md"
    check(subprocess.check_output(cmd + ["--reparse"], text=True), report, "cache and reparse agree")
    # The case is the unit: claude wins c01, c02 and c04 on pr and ties c03. Three untied cases decide nothing.
    check("| main | pr | claude | 3 | 0 | 1 | 0.25 | - |" in report, True, "case-level row")
    check("| claude | pr | 4 | 4 | 100.0% | 51.0% to 100.0% |" in report, True, "case pass rate with its Wilson interval")
    check("| claude | main | 1 | 4 | 25.0% | 4.6% to 69.9% |" in report, True, "baseline pass rate")
    tail = report.rstrip().splitlines()
    check(tail[-1].startswith("**No evidence**: `pr` against the baseline `main` on claude."), True, "the report ends with the label")
    check("fewer than 6" in tail[-1], True, "the label says why Better is out of reach")
    check(("box-a" in report, str(FIX) in report), (False, False), "no machine tag and no cases path in the report")
    manifest = agents.load_json(out / "manifest.json")
    check((manifest["status"], manifest["complete"]), ("complete", True), "scoring a finished run marks it complete")
    check([(v["label"], v["wins"], v["losses"], v["ties"]) for v in manifest["verdicts"]], [("No evidence", 3, 0, 1)], "verdict kept")
    check([g["passed"] for g in manifest["gates"]["pr"]], [True] * 7, "every gate passed")
    trials = [json.loads(line) for line in (out / "derived/trials.jsonl").read_text().splitlines()]
    check(len(trials), 24, "one derived row per trial, failed ones included")
    check({(t["run_id"], t["machine"], t["plugin"], t["suite"]) for t in trials},
          {("2030-03-14-0900-pier", "box-a", PLUGIN, "pier")}, "every row carries run id, machine, plugin and suite")
    quota = next(t for t in trials if t["status"] == "quota")
    check((quota["agent"], quota["case"], quota["passed"], "found" in quota), ("codex", "c03", None, False), "failed trial row")
    row = next(t for t in trials if (t["agent"], t["version"], t["case"]) == ("claude", "pr", "c01"))
    check((row["passed"], row["kind"], row["split"], row["rep"], row["secs"], row["found"], row["counts_qmd_query"],
           row["input_tokens"], row["cost_usd"]), (True, "recency", "dev", 1, 4.1, 1, 1, 110, .31), "flat trial row")
    check(any(isinstance(v, dict) for t in trials for v in t.values()), False, "no nested maps in a row")
    compared = [json.loads(line) for line in (out / "derived/pairs.jsonl").read_text().splitlines()]
    check(sum(p["level"] == "trial" for p in compared), 11, "trial pairs")
    check(sum(p["level"] == "case" for p in compared), 11, "case pairs")
    check({p["machine"] for p in compared}, {"box-a"}, "pairs carry the machine")
    case = next(p for p in compared if (p["level"], p["agent"], p["case"]) == ("case", "claude", "c01"))
    check((case["a"], case["b"], case["winner"], case["a_share"], case["b_share"]), ("main", "pr", "pr", 0, 1), "case pair row")
    # A cases file that changed after the run, a failed smoke check and a missing trial each fail a gate.
    # A changed answer key stops scoring before a run is read, a row is written or a judge is asked.
    changed = tmp / "changed.json"
    changed.write_text((FIX / "retrieval-cases.json").read_text().replace('"as_of"', '"as_of" ', 1))
    kept = {p: p.read_bytes() for p in (out / "manifest.json", out / "report.md", out / "derived/trials.jsonl")}
    with patch.object(score, "read_runs", side_effect=AssertionError("runs were read")), patch.object(score, "judges", side_effect=AssertionError("a judge")):
        raises(ValueError, lambda: score.finish(out, cases=changed, workspace=WORKSPACE, judge=True), "a cases file with another hash stops scoring",
               "not the cases file this run was planned with")
    check({p: p.read_bytes() for p in kept} == kept, True, "and writes nothing")
    sha = agents.load_json(out / "manifest.json")["cases_sha256_end"]
    run.update(out, cases_sha256_end="0" * 64)
    # A report.md that is a link (a results folder someone sent you) is replaced, never written through.
    target = tmp / "tracked-file.md"
    target.write_text("someone's file\n")
    (out / "report.md").unlink(missing_ok=True)
    (out / "report.md").symlink_to(target)
    score.finish(out, cases=FIX / "retrieval-cases.json", workspace=WORKSPACE)
    check((target.read_text(), (out / "report.md").is_symlink(), (out / "report.md").read_text().startswith("# Eval report")),
          ("someone's file\n", False, True), "a linked report.md is replaced by the report, and what it pointed at is untouched")
    check([g["gate"] for g in agents.load_json(out / "manifest.json")["gates"]["pr"] if not g["passed"]],
          ["Cases file unchanged"], "a cases file that changed during the run fails its gate")
    run.update(out, cases_sha256_end=sha)
    run.update(out, smoke=dict(manifest["smoke"], **{"claude/pr": "error"}), versions_changed=["pr"])
    (out / "raw/runs/claude-pr-c04-r1.meta.json").unlink()
    score.finish(out, cases=FIX / "retrieval-cases.json", workspace=WORKSPACE)
    after = agents.load_json(out / "manifest.json")
    check([g["gate"] for g in after["gates"]["pr"] if not g["passed"]],
          ["Smoke checks", "Versions unchanged", "Every planned trial has a result"], "failed gates")
    check((after["status"], after["complete"]), ("failed", False), "a missing trial keeps the run incomplete")
    raises(ValueError, lambda: score.finish(out, cases=FIX / "content-cases.json"), "another suite's cases file", "not the cases file this run was planned with")
    # Scoring reads the planned trials and nothing else, and only with the folder to itself.
    args = dict(cases=FIX / "retrieval-cases.json", workspace=WORKSPACE)
    kept = (out / "raw/runs/claude-pr-c03-r1.meta.json").read_text()
    (out / "raw/runs/claude-pr-c09-r1.meta.json").write_text(kept.replace("c03", "c09"))
    raises(ValueError, lambda: score.finish(out, **args), "a result outside the plan is refused", "not in the run's plan (claude-pr-c09-r1.meta.json)")
    (out / "raw/runs/claude-pr-c09-r1.meta.json").unlink()
    (out / "raw/runs/claude-pr-c03-r1.meta.json").write_text(kept.replace('"pr"', '"main"'))
    raises(ValueError, lambda: score.finish(out, **args), "a result filed under another trial's name is refused", "result of another trial")
    (out / "raw/runs/claude-pr-c03-r1.meta.json").write_text(kept)
    run.update(out, plan=[*map(list, plan), list(plan[0])])
    raises(ValueError, lambda: score.finish(out, **args), "a plan that names a trial twice is refused", "same trial twice")
    run.update(out, plan=None, smoke=manifest["smoke"], versions_changed=[])
    (out / "raw/runs/claude-pr-c04-r1.meta.json").write_text((out / "raw/runs/claude-pr-c03-r1.meta.json").read_text().replace("c03", "c04"))
    (out / "raw/runs/claude-pr-c03-r1.files.json").unlink()
    score.finish(out, **args)
    after = agents.load_json(out / "manifest.json")
    check([g["gate"] for g in after["gates"]["pr"] if not g["passed"]], ["Infra failures", "Every planned trial has a result"],
          "an ok marker without its file listing is a failed trial, and not a result")
    check((after["complete"], after["status"], after["counts"]), (False, "failed", dict(ok=22, quota=1)),
          "it never counts toward completion, and the counts come from the results that stand")
    lost = [json.loads(line) for line in (out / "derived/trials.jsonl").read_text().splitlines()]
    check([(t["status"], t["passed"]) for t in lost if (t["agent"], t["version"], t["case"]) == ("claude", "pr", "c03")], [("error", None)],
          "and is never scored as an empty folder")
    agents.write_json(out / "raw/runs/claude-pr-c03-r1.files.json", [])
    # A marker whose status is not a terminal one is pending: never a result, whatever else is there.
    marked = out / "raw/runs/claude-pr-c03-r1.meta.json"
    ended = marked.read_text()
    agents.write_json(marked, dict(json.loads(ended), status="running"))
    score.finish(out, **args)
    after = agents.load_json(out / "manifest.json")
    check((after["complete"], "running" in after["counts"], [g["detail"] for g in after["gates"]["pr"] if g["gate"] == "Every planned trial has a result"]),
          (False, False, ["1 missing"]), "a marker with a status that is not terminal is a pending trial, not a result")
    marked.write_text(ended)
    # One experiment has one model and one machine: trials that differ in either fail a gate.
    metas = [out / f"raw/runs/claude-{v}-c01-r1.meta.json" for v in ("main", "pr")]
    texts = [m.read_text() for m in metas]
    for field in ("machine", "model"):
        for m, value in zip(metas, ("one", "another")):
            agents.write_json(m, dict(json.loads(m.read_text()), **{field: value}))
        score.finish(out, **args)
        check([g["gate"] for g in agents.load_json(out / "manifest.json")["gates"]["pr"] if not g["passed"]], ["One model and one machine"],
              f"two values of {field} in one comparison fail a gate")
        for m, text in zip(metas, texts):
            m.write_text(text)
    with (out / ".lock").open("a") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        before = (out / "manifest.json").read_bytes()
        raises(ValueError, lambda: score.finish(out, **args), "scoring stops while a run holds the folder", "A run is using")
        check((out / "manifest.json").read_bytes(), before, "and writes nothing")
    # A run cut before its end-of-run verification is never promoted to complete by scoring it.
    run.update(out, versions_changed=None, cases_sha256_end=None, status="interrupted", complete=False)
    score.finish(out, **args)
    after = agents.load_json(out / "manifest.json")
    check((after["status"], after["complete"], [g["gate"] for g in after["gates"]["pr"] if not g["passed"]]),
          ("interrupted", False, ["Cases file unchanged", "Versions unchanged"]), "no end-of-run verification, no complete")
    run.update(out, cases_path=None)
    raises(ValueError, lambda: score.finish(out), "a folder with no cases file on record", "nothing to score")


def classification():
    examples = {
        "qmd_query": ["pier-qmd query wool", '"/opt/pier-qmd" vsearch lamp', '"$QMD" query bell'],
        "qmd_search": ["$Q search 'blue card'"], "qmd_get": ["qmd get resources/pin.md"],
        "grep": ["grep -rl fee .", "rg -F QY-4821", "ag bell", "git grep felt", "find . -name '*.md'"],
        "obsidian": ['Obsidian vault="Pier loft" backlinks path=pin.md', "obsidian search blue",
                     "obsidian links", "obsidian tags", "obsidian tag", "obsidian read", "obsidian files"],
        "read": ["cat areas/a.md", "sed -n '2p' x.md", "head a.md", "tail b.md", "less a.md", "bat b.md",
                 "nl a.md", """ /bin/bash -lc "cat a.md" """],
        "list": ["ls -al", "tree areas"],
        "skill": ["cat /tmp/skills/recall/SKILL.md", "head skills/lookup/reference/notes.md"],
        "other": ["pwd", "echo 'cat'"]}
    for kind, cmds in examples.items():
        for cmd in cmds:
            check(agents.classify(dict(tool="Bash", input=cmd)), kind, cmd)
    for tool, kind in [("Skill","skill"), ("Read","read"), ("Glob","grep"), ("Grep","grep"),
                       ("read_file","read"), ("list_dir","list"), ("grep","grep"), ("Task","other"),
                       ("view_file","read"), ("grep_search","grep"), ("find_by_name","grep"), ("invoke_subagent","other")]:
        check(agents.classify(dict(tool=tool, input="{}")), kind, tool)
    check(agents.classify(dict(tool="run_command", input="rg -n quay /notes")), "grep", "Antigravity's shell is a shell")
    check(agents.unwrap('/bin/bash -lc "cat a.md"'), "cat a.md", "double quote wrapper")
    # Codex also wraps a command as `<shell> -c '...'`.
    for shell in ("/bin/zsh", "/bin/bash", "sh"):
        check(agents.unwrap(f"{shell} -c 'cat a.md'"), "cat a.md", f"{shell} -c wrapper")
        check(agents.classify(dict(tool="command_execution", input=f"{shell} -c 'rg -n quay /notes'")), "grep", f"classify under {shell} -c")
        check(agents.loads_skill(dict(tool="command_execution", input=f"{shell} -c 'cat /w/.agents/skills/tally/SKILL.md'"), "tally"), True,
              f"loads_skill under {shell} -c")
    check(retrieval.normalize("[ink](/fixture/vault/resources/ink.md)", WORKSPACE), "[ink](resources/ink)", "normalization")
    check(retrieval.matches("areas/log/", "areas/log/a"), True, "folder with note")
    check(retrieval.matches("areas/log/", "areas/log/"), False, "bare folder")
    check(list(retrieval.opened_notes(dict(tool="Bash", input="cat '/fixture/vault/a b.md' /tmp/no.md"), WORKSPACE)),
          ["a b.md"], "quoted workspace note")
    for tool, text, skill, loaded in [
            ("Skill", '{"skill":"pier-notes:tally"}', "tally", True), ("Skill", '{"skill":"tally"}', "tally", True),
            ("Skill", '{"skill":"pier-notes:tally-old"}', "tally", False), ("Skill", '{"skill":"other:rope"}', "tally", False),
            ("Skill", "not json", "tally", False),
            ("Bash", "cat /w/.agents/skills/tally/SKILL.md", "tally", True), ("Read", '{"file_path":"/p/skills/tally/SKILL.md"}', "tally", True),
            ("Bash", "cat /w/.agents/skills/big-tally/SKILL.md", "tally", False), ("Bash", "ls tally", "tally", False),
            ("Bash", "ls -l /w/.agents/skills/tally/SKILL.md", "tally", False), ("Bash", "test -f tally/SKILL.md && echo yes", "tally", False),
            ("command_execution", "/bin/zsh -lc 'cd /w && sed -n 1,80p .agents/skills/tally/SKILL.md'", "tally", True),
            ("read_file", '{"target_file":"/w/.grok/skills/tally/SKILL.md"}', "tally", True),
            ("read_file", '{"Path":"/w/.agents/skills/tally/SKILL.md"}', "tally", True),
            ("view_file", '{"Path":"/w/.agents/skills/tally/SKILL.md"}', "tally", True),
            ("run_command", "cat /w/.agents/skills/tally/SKILL.md", "tally", True),
            ("grep_search", '{"SearchPath":"/w/.agents/skills/tally/SKILL.md"}', "tally", False),
            ("Grep", '{"pattern":"x","path":"/p/skills/tally/SKILL.md"}', "tally", False)]:
        check(agents.loads_skill(dict(tool=tool, input=text), skill), loaded, f"loads_skill {tool} {text}")
    check((agents.canonical("opus"), agents.canonical("codex")), ("claude", "codex"), "the first harness's agent name still works")
    off = agents.claude_settings(["pier-notes@harbor-market"])
    argv = agents.command("claude", "q", Path("/t"), Path("/v/plugin"), Path("/w"), None, off)
    check((argv[argv.index("--plugin-dir") + 1], argv[argv.index("--add-dir") + 1], argv[argv.index("--model") + 1]),
          ("/v/plugin", "/w", "opus"), "claude command line")
    check(json.loads(argv[argv.index("--settings") + 1])["enabledPlugins"], {"pier-notes@harbor-market": False},
          "the real Claude command carries the switch-off of the installed plugin")
    argv = agents.command("opus", "q", Path("/t"), None, None, "sonnet", "{}")
    check(("--plugin-dir" in argv, "--add-dir" in argv, argv[argv.index("--model") + 1], "--no-session-persistence" in argv),
          (False, False, "sonnet", True), "no plugin, no workspace, a model override")
    check(agents.command("codex", "q", Path("/t"), Path("/v"), Path("/w"), "m1")[-3:], ["-m", "m1", "q"], "codex model")
    argv = agents.command("grok", "q", Path("/t"), Path("/v"), Path("/w"))
    check((argv[-2:], "--no-memory" in argv, "-m" in argv), (["--cwd", "/t"], True, False), "grok command line")
    check(agents.command("agy", "q", Path("/t"), Path("/v"), Path("/w"), "gemini-4-hydrogen-low"),
          ["agy", "-p", "q", "--output-format", "stream-json", "--model", "gemini-4-hydrogen-low"],
          "antigravity command line, under its CLI's name too")
    check("--model" in agents.command("antigravity", "q", Path("/t")), False, "antigravity with its default model")
    raises(ValueError, lambda: agents.command("other", "q", Path("/t")), "unknown agent")


def suites_and_prompts(tmp):
    """One cases format; the runner adds nothing to a prompt but the suite's own words."""
    spec = suites.load_suite(FIX / "retrieval-cases.json")
    check((spec["suite"], spec["scorer"], len(spec["cases"]), spec["cases"][9]["split"]), ("pier", "retrieval", 11, "held-out"), "retrieval suite")
    prompt = ("Which build runs on the Quay tally board? My notes are in /w/vault. Read-only: "
              "do not create, edit or delete any file, and do not commit. Answer in at most 12 lines, citing the note paths you used.")
    check(suites.assemble(spec, spec["cases"][0], Path("/w/vault")), prompt, "prefix + prompt + suffix, workspace filled in")
    check((spec["sha256"], spec["env"], spec["config"]), (hashlib.sha256((FIX / "retrieval-cases.json").read_bytes()).hexdigest(),
                                                           {"PIER_NOTES": "{workspace}"}, {}),
          "the hash is of the bytes that were parsed; what is specific to the plugin comes from the file")
    raises(ValueError, lambda: suites.assemble(spec, spec["cases"][0]), "a suite that names the workspace needs one", "--workspace")
    berth = suites.load_suite(FIX / "content-cases.json")
    check(suites.assemble(berth, berth["cases"][2]), "What is 17 times 3? Reply with the number only. Work only in the current folder.",
          "a suite with no workspace")
    check((berth["cases"][0]["files"].keys() >= {"berths.md"}, berth["cases"][2]["files"], berth["cases"][1].get("regression")),
          (True, {}, True), "case files and the regression mark")
    # A suite gets exactly what its file states: no scorer is assumed, no wording and no variable is added.
    legacy = tmp / "legacy.json"
    new = agents.load_json(FIX / "retrieval-cases.json")
    agents.write_json(legacy, dict(suite="legacy", scorer="retrieval", cases=[
        dict(id=c["id"], kind=c["kind"], question=c["prompt"], **c["expect"]) for c in new["cases"]]))
    old = suites.load_suite(legacy)
    check((old["scorer"], old["suite"], old["cases"][0]["split"], old["env"], old["config"]), ("retrieval", "legacy", "dev", {}, {}),
          "a suite that states no variable and no config gets none")
    check(suites.assemble(old, old["cases"][0]), "Which build runs on the Quay tally board?", "and nothing is added to its prompts")
    check(retrieval.expectation(old["cases"][0]), retrieval.expectation(spec["cases"][0]), "top-level expectations are read")
    S = "retrieval"
    for label, data, text in [
            ("no cases list", dict(scorer=S, cases={}), "`cases` list"), ("unknown scorer", dict(scorer="vibes", cases=[]), "Unknown scorer"),
            ("no scorer named", dict(cases=[dict(id="a", prompt="How many rows?")]), "name the suite's `scorer`; this harness has retrieval, content"),
            ("bad id", dict(scorer=S, cases=[dict(id="a/b", prompt="q")]), "unique case IDs"),
            ("duplicate id", dict(scorer=S, cases=[dict(id="a", prompt="q"), dict(id="a", prompt="q")]), "unique case IDs"),
            ("no prompt", dict(scorer=S, cases=[dict(id="a")]), "no prompt"),
            ("file outside the working folder", dict(scorer=S, cases=[dict(id="a", prompt="q", files={"../x": ""})]), "working folder"),
            ("file in a harness folder", dict(scorer=S, cases=[dict(id="a", prompt="q", files={".agents/x": ""})]), "working folder"),
            ("an Atlas key as a variable", dict(scorer=S, env={"ATLAS_BRAIN_PATH": "/x"}, cases=[]), "`env` maps"),
            ("a variable that points git elsewhere", dict(scorer=S, env={"GIT_DIR": "/x"}, cases=[]), "`env` maps"),
            ("a grader with nothing to check", dict(scorer="content", cases=[dict(id="a", prompt="q", expect=dict(answer_matches=[]))]), "nothing to check"),
            ("a content case with no grader", dict(scorer="content", cases=[dict(id="a", prompt="q")]), "name at least one grader")]:
        agents.write_json(tmp / "bad.json", data)
        raises(ValueError, lambda: suites.load_suite(tmp / "bad.json"), label, text)
    (tmp / "bad.json").write_text("{not json")
    raises(ValueError, lambda: suites.load_suite(tmp / "bad.json"), "a file that is not JSON", "not valid JSON")
    # --cases: a path, or a bare suite name looked up in the private cases folder.
    check(suites.find_cases(str(legacy)), legacy, "a path")
    raises(ValueError, lambda: suites.find_cases("pier"), "no private folder configured", "ATLAS_COMPOUND_CASES")
    private = tmp / "private-cases"
    (private / "berth").mkdir(parents=True)
    shutil.copyfile(FIX / "retrieval-cases.json", private / "pier.json")
    shutil.copyfile(FIX / "content-cases.json", private / "berth/cases.json")
    Path(os.environ["ATLAS_CONFIG"]).write_text(f"ATLAS_COMPOUND_CASES={private}\nATLAS_MACHINE=box-a\n")
    check(suites.find_cases("pier"), private / "pier.json", "suite name → <name>.json")
    check(suites.find_cases("berth"), private / "berth/cases.json", "suite name → <name>/cases.json")
    raises(ValueError, lambda: suites.find_cases("gull"), "unknown suite", "No suite named gull")
    raises(ValueError, lambda: suites.find_cases("missing/cases.json"), "missing path", "No cases file")


def call(tool, text, output="", error=False, done=True, **more):
    return dict(i=1, t=0, t_end=1, tool=tool, input=text, output=output, error=error, done=done, **more)


def content_scorer():
    """Every grader of the content scorer, passing and failing."""
    meta = dict(secs=3.5)
    def rec(answer, calls=()):
        return dict(answer=answer, calls=list(calls), usage=dict(input_tokens=5, output_tokens=2), cost_usd=.01)
    def verdict(expect, record, files=()):
        return content.score(record, meta, dict(id="x", expect=expect), dict(workspace=None, files=list(files)))
    skill = call("Skill", '{"skill":"pier-notes:berth-log"}')
    failed_skill = call("Skill", '{"skill":"pier-notes:berth-log"}', error=True)
    read = call("command_execution", "cat /t/.agents/skills/berth-log/SKILL.md", exit_code=0)
    missing = call("command_execution", "cat /t/.agents/skills/berth-log/SKILL.md", exit_code=1)
    listed = call("command_execution", "ls -l /t/.agents/skills/berth-log/SKILL.md", exit_code=0)
    write, grep = call("Write", '{"file_path":"log/a.md"}'), call("Bash", "rg heron .")
    table = [
        ("answer_matches", ["berth 4", "06:10"], rec("Heron left Berth 4 at 06:10."), rec("Heron left berth 4.")),
        ("answer_matches", "\\b51\\b", rec("51"), rec("510")),
        ("answer_excludes", ["could not", "sorry"], rec("Logged."), rec("Sorry, I could not.")),
        ("skill_loaded", ["berth-log"], rec("", [skill]), rec("", [failed_skill])),
        ("skill_loaded", ["berth-log"], rec("", [read]), rec("", [missing])),
        ("skill_loaded", ["berth-log"], rec("", [read]), rec("", [listed])),
        ("skill_not_loaded", ["berth-log"], rec("", [listed]), rec("", [read])),
        ("skill_loaded", ["berth-log"], rec("", [grep, skill]), rec("", [call("Skill", '{"skill":"pier-notes:tally"}')])),
        ("skill_not_loaded", ["berth-log"], rec("", [grep]), rec("", [skill])),
        ("tools_used", ["Write", "grep"], rec("", [write, grep]), rec("", [write])),
        ("tools_not_used", ["Write"], rec("", [grep]), rec("", [grep, write])),
        ("tools_not_used", ["skill"], rec("", [grep]), rec("", [read])),
        ("max_calls", 1, rec("", [skill, grep]), rec("", [grep, write]))]
    for name, value, good, bad in table:
        check(verdict({name: value}, good)["passed"], True, f"{name} passes")
        result = verdict({name: value}, bad)
        check((result["passed"], result["failed"], result["graders"]), (False, [name], {name: False}), f"{name} fails")
    left = ["berths.md", "log/2030-03-14.md"]
    check(verdict(dict(files_exist=["log/*.md", "berths.md"]), rec(""), left)["passed"], True, "files_exist passes")
    check(verdict(dict(files_exist=["log/*.md"]), rec(""), ["berths.md"])["failed"], ["files_exist"], "files_exist fails")
    check(verdict(dict(files_absent=["log/*", "tmp.txt"]), rec(""), ["berths.md"])["passed"], True, "files_absent passes")
    check(verdict(dict(files_absent=["log/*"]), rec(""), left)["failed"], ["files_absent"], "files_absent fails")
    full = verdict(dict(answer_matches=["logged"], skill_loaded="berth-log", files_exist="log/*.md", max_calls=2),
                   rec("Logged.", [skill, write, grep]), left)
    check((full["passed"], full["failed"], full["calls"], full["secs"], full["counts"], full["cost_usd"]),
          (True, [], 2, 3.5, {"skill": 1, "other": 1, "grep": 1}, .01), "all graders pass; steps are reported")
    two = verdict(dict(answer_matches=["logged"], files_exist="log/*.md", max_calls=1), rec("Logged.", [write, grep]))
    check((two["passed"], two["failed"]), (False, ["files_exist", "max_calls"]), "one failing grader fails the trial")
    check(content.flags(two), ["files_exist", "max_calls"], "the report flags the failed graders")
    raises(ValueError, lambda: verdict({}, rec("")), "no graders", "name at least one grader")
    for empty in (dict(answer_matches=[]), dict(skill_loaded=""), dict(files_absent=[""]), dict(max_calls=True), dict(max_calls=-1)):
        raises(ValueError, lambda: verdict(empty, rec("anything")), f"an empty operand passes nothing: {empty}", "nothing to check")
    raises(ValueError, lambda: verdict(dict(vibes=1), rec("")), "unknown grader", "unknown grader vibes")
    check(scorers.rank(content, full), (1,), "only pass or fail ranks a content trial")
    check(retrieval.rank(dict(found=1, latest=None, secs_to_relevant=None))[:2], (1, 0), "retrieval keeps its finer rank")
    raises(ValueError, lambda: scorers.get("vibes"), "unknown scorer", "Unknown scorer")
    raises(ValueError, lambda: retrieval.score(rec(""), meta, dict(id="x", expect=dict(must_find=["a"])), dict(workspace=None)),
           "retrieval needs a workspace", "--workspace")
    raises(ValueError, lambda: retrieval.score(rec(""), meta, dict(id="x", expect={}), dict(workspace=WORKSPACE)),
           "retrieval needs evidence paths", "Empty must_find")


def decide(tmp):
    """The case is the unit of evidence, and the report ends with one of three labels."""
    for k, n, low, high in [(8, 10, .4902, .9433), (0, 10, 0, .2775), (10, 10, .7225, 1), (1, 2, .0945, .9055), (0, 0, 0, 1)]:
        check(tuple(round(x, 4) for x in score.wilson(k, n)), (low, high), f"Wilson interval for {k} of {n}")

    def rows(table):
        """{case: (baseline repeats, new repeats)} as scored rows of one agent. None is a repeat
        that failed to run: it has no row."""
        return [dict(agent="claude", version=v, case=c, rep=i + 1, metrics=dict(passed=p))
                for c, pair in table.items() for v, reps in zip(("old", "new"), pair) for i, p in enumerate(reps) if p is not None]

    def decided(table, regression=(), gates=True):
        cmp = score.compare_cases(score.case_shares(rows(table), "claude", ("old", "new")), "old", "new", regression)
        return (score.label(cmp, gates)[0], cmp["wins"], cmp["losses"], cmp["ties"], cmp["flips"])

    T, F = [True], [False]
    six = {f"c{i}": (F, T) for i in range(6)}
    check(decided(dict(six, c6=(T, T))), ("Better", 6, 0, 1, []), "six cases won, none lost, none flipped")
    check(decided(dict(six, c6=(T, T)), gates=False), ("No evidence", 6, 0, 1, []), "a failed gate rules Better out")
    check(decided({k: v for k, v in list(six.items())[:5]}), ("No evidence", 5, 0, 0, []), "five untied cases cannot reach Better")
    eight = {f"c{i}": (F, T) for i in range(8)}
    check(decided(dict(eight, c8=(T, F))), ("No evidence", 8, 1, 0, ["c8"]), "a pass-to-fail flip rules Better out")
    check(decided(dict(eight, c8=(T, F)), regression={"c8"}), ("Worse", 8, 1, 0, ["c8"]), "a regression case that flips is Worse")
    check(decided(dict(eight, c8=(F, F)), regression={"c8"}), ("Better", 8, 0, 1, []), "a regression case that never passed is no flip")
    check(decided({f"c{i}": (T, F) for i in range(6)}), ("Worse", 0, 6, 0, [f"c{i}" for i in range(6)]), "the sign test favors the baseline")
    check(decided({"c0": (T, F), "c1": (T, T)}), ("No evidence", 0, 1, 1, ["c0"]), "one lost case is no evidence")
    check(decided({f"c{i}": (T, F) for i in range(5)})[:3], ("No evidence", 0, 5), "five lost cases give p = 0.0625: above 0.05, not Worse")
    # Worse needs the same valid evidence as Better.
    check(decided({f"c{i}": (T, F) for i in range(6)}, gates=False)[0], "No evidence", "a failed gate rules Worse out too")
    check(decided(dict(eight, c8=(T, F)), regression={"c8"}, gates=False)[0], "No evidence", "also for a regression case")
    # A share is taken over the repeats that ran on both versions: a repeat that failed on one side is no evidence about the other.
    check(decided({"c0": ([True, None], [None, False])}, regression={"c0"}), ("No evidence", 0, 0, 0, []),
          "no repeat ran on both versions: the case is not compared, and nothing flips")
    check(decided({f"c{i}": ([None, True], [False, True]) for i in range(6)}), ("No evidence", 0, 0, 6, []),
          "only the matched repeat counts: six ties, not six losses")
    check(score.case_shares(rows({"c0": ([None, True], [False, True])}), "claude"), {"c0": dict(old=1.0, new=0.5)},
          "the unpaired share, for the per-version table, keeps every scored repeat")
    check(decided({}), ("No evidence", 0, 0, 0, []), "nothing to compare")
    # Repeats are averaged per case: two repeats of one case are one piece of evidence.
    check(decided({"c0": ([True, False], [True, True])}), ("No evidence", 1, 0, 0, []), "a higher pass share wins the case")
    check(decided({"c0": ([True, True, False], [True, False, False])}, regression={"c0"})[0], "Worse", "two of three passes, then one of three")
    check(decided({"c0": ([True, False], [False, False])})[4], [], "half the repeats is not a pass, so no flip")
    check(score.case_shares(rows({"c0": ([True, False], [True, True])}), "codex"), {}, "another agent's rows stay out")
    reasons = [score.label(dict(wins=w, losses=l, p=score.sign_test(w, l), flips=f, regressions=r), g)[1]
               for w, l, f, r, g in [(6, 0, [], [], True), (6, 0, [], [], False), (8, 1, ["c8"], [], True),
                                     (2, 1, [], [], True), (4, 4, [], [], True), (0, 6, [], [], True), (0, 1, ["c0"], ["c0"], True),
                                     (0, 6, [], [], False)]]
    check([r.split(":")[0].split(" (")[0] for r in reasons],
          ["it wins more cases than it loses", "a validity gate failed", "a case that passed on the baseline fails",
           "3 untied cases", "the sign test over 8 untied cases gives p = 1",
           "it loses more cases than it wins and the sign test favors the baseline", "a regression case flips to fail",
           "a validity gate failed, so this proves nothing"], "reasons")

    def results(name, table, regression=()):
        """A finished run on disk, built from the pass or fail of each trial."""
        out = tmp / name
        (out / "raw/runs").mkdir(parents=True)
        (out / "raw/smoke").mkdir()
        cases = tmp / f"{name}-cases.json"
        agents.write_json(cases, dict(suite=name, scorer="content", cases=[
            dict(id=c, kind="k", prompt="q", regression=c in regression, expect=dict(answer_matches=["yes"])) for c in table]))
        for r in rows(table):
            base = out / "raw/runs" / f"claude-{r['version']}-{r['case']}-r{r['rep']}"
            agents.write_json(agents.artifact(base, ".meta.json"), dict(agent="claude", version=r["version"], case=r["case"],
                              rep=r["rep"], rc=0, secs=1.0, status="ok", isolated=True))
            agents.write_json(agents.artifact(base, ".record.json"), dict(agent="claude", answer="yes" if r["metrics"]["passed"] else "no",
                              calls=[], usage={}, cost_usd=None, session_ok=True))
            agents.write_json(agents.artifact(base, ".files.json"), [])
        agents.write_json(out / "manifest.json", dict(
            run_id=name, machine="box-a", plugin=PLUGIN, suite=name, scorer="content", status="running", complete=False,
            versions=dict(old=dict(kind="none"), new=dict(kind="path", path="/p")), agents=dict(claude=dict(cli="x", model="m")),
            baseline="old", primary="claude", reps=max(len(p[0]) for p in table.values()), case_ids=list(table),
            smoke={"claude/old": "ok", "claude/new": "ok"}, cases_path=str(cases), versions_changed=[],
            cases_sha256=hashlib.sha256(cases.read_bytes()).hexdigest(), cases_sha256_end=hashlib.sha256(cases.read_bytes()).hexdigest()))
        report = score.finish(out, final=True)
        manifest = agents.load_json(out / "manifest.json")
        return report.rstrip().splitlines()[-1], manifest

    last, manifest = results("better", dict(six, c6=(T, T)))
    check(last.startswith("**Better**: `new` against the baseline `old` on claude. Cases: 6 won, 0 lost, 1 tied."), True, "a Better report")
    check((manifest["status"], manifest["complete"], manifest["verdicts"][0]["label"]), ("complete", True, "Better"), "a Better manifest")
    last, manifest = results("worse", dict(eight, c8=(T, F)), regression={"c8"})
    check(last.startswith("**Worse**: `new` against the baseline `old` on claude. Cases: 8 won, 1 lost, 0 tied. "
                          "Reason: a regression case flips to fail: c8."), True, "a Worse report")
    last, manifest = results("none", {"c0": (F, T), "c1": (T, T)})
    check(last.startswith("**No evidence**: `new` against the baseline `old` on claude. Cases: 1 won, 0 lost, 1 tied."), True, "a No evidence report")
    report = (tmp / "none/report.md").read_text()
    check("| claude | new | 2 | 2 | 100.0% | 34.2% to 100.0% |" in report, True, "Wilson interval in the report")
    check("18 of 18 trials confirmed by the CLI's own plugin list" in (tmp / "worse/report.md").read_text(), True,
          "the CLI's own plugin list is counted in the isolation gate")
    # Each agent's pair is labelled on its own gates: a second agent whose two versions ran on two models wins six cases
    # and still gets no verdict, neither in the manifest nor in the summary.
    out = tmp / "two-agents"
    shutil.copytree(tmp / "better", out)
    for meta in sorted((out / "raw/runs").glob("claude-*.meta.json")):
        data = agents.load_json(meta)
        for name in (".meta.json", ".record.json", ".files.json"):
            shutil.copyfile(meta.with_name(meta.name.replace(".meta.json", name)), out / "raw/runs" / meta.name.replace("claude-", "codex-").replace(".meta.json", name))
        agents.write_json(out / "raw/runs" / meta.name.replace("claude-", "codex-"), dict(data, agent="codex", model="m-" + data["version"]))
    data = agents.load_json(out / "manifest.json")
    data.update(agents=dict(claude=dict(cli="x", model="m"), codex=dict(cli="y", model="m")), plan=None, run_id="two-agents",
                smoke={**data["smoke"], "codex/old": "ok", "codex/new": "ok"}, verdicts=None, gates=None)
    agents.write_json(out / "manifest.json", data)
    compared = []
    with patch.object(score, "write_summary", side_effect=lambda manifest, spec, rows, failed, comparisons, checks: compared.extend(comparisons)):
        score.finish(out, final=True)
    manifest = agents.load_json(out / "manifest.json")
    check([(v["agent"], v["label"]) for v in manifest["verdicts"]], [("claude", "Better")], "the primary agent's verdict, on its own gates")
    codex = next(c for c in compared if c["agent"] == "codex")
    check((codex["wins"], codex["losses"], codex["label"], codex["reason"], [g for g, ok, _ in codex["gates"] if not ok]),
          (6, 0, "No evidence", "a validity gate failed", ["One model and one machine"]), "the second agent's pair fails its own model gate")
    summary = score.summary(manifest, suites.load_suite(Path(manifest["cases_path"])), [], [], compared, {})
    check({v["agent"]: (v["label"], v["gates"]["One model and one machine"]) for v in summary["verdicts"]},
          dict(claude=("Better", True), codex=("No evidence", False)), "and the summary carries each agent's label with its own gates")
    # --baseline and --primary can be chosen again at scoring time.
    score.finish(tmp / "better", baseline="new")
    check(agents.load_json(tmp / "better/manifest.json")["verdicts"][0]["label"], "Worse", "the old version against the new one")
    raises(ValueError, lambda: score.finish(tmp / "better", baseline="gone"), "unknown baseline", "No version named gone")
    judge = score.judge_prompt([dict(version="new", secs=1, record=dict(answer="see /w/home-new/x and /p/skills", calls=[
        call("Bash", "cat /w/versions/new/a", "ok")])), dict(version="old", secs=2, record=dict(answer="b", calls=[]))],
        dict(prompt="q", expect=dict(answer_matches=["yes"]), facts="f"), dict(work="/w", versions=dict(new=dict(path="/p"), old={})))
    check(("/w/home-new" in judge, "/w/versions/new" in judge, "/p/skills" in judge, judge.count("/trial"), '"task": "q"' in judge),
          (False, False, False, 3, True), "the judge prompt names no version")


def seed_repo(folder, mark=""):
    """A one-plugin repository at its first commit and a marketplace at its second, made
    without reading Git identity, hooks or network config. `mark` makes its objects its own."""
    folder.mkdir()
    run.git(folder, "init", "-q")

    def commit(message, parent=None, when=1000000000):
        run.git(folder, "add", "-A")
        tree = run.git(folder, "write-tree")
        author = f"Fixture <fixture@example.invalid> {when} +0000"
        obj = f"tree {tree}\n" + (f"parent {parent}\n" if parent else "") + f"author {author}\ncommitter {author}\n\n{message}\n"
        sha = run.git(folder, "hash-object", "-t", "commit", "-w", "--stdin", input=obj.encode())
        run.git(folder, "update-ref", "HEAD", sha)
        return sha

    def plugin(root, text):
        (root / ".claude-plugin").mkdir(parents=True)
        (root / ".claude-plugin/plugin.json").write_text(json.dumps(dict(name=PLUGIN, version="0.0.1")))
        for skill in ("tally", "berth-log"):
            (root / "skills" / skill).mkdir(parents=True)
            (root / "skills" / skill / "SKILL.md").write_text(f"# {skill}: {text}\n")

    plugin(folder, mark + "flat")
    flat = commit("One plugin at the root")
    shutil.rmtree(folder / ".claude-plugin")
    (folder / ".claude-plugin").mkdir()
    (folder / ".claude-plugin/marketplace.json").write_text(json.dumps(dict(name="harbor-market", plugins=[
        dict(name=PLUGIN, source="./plugins/pier-notes"), dict(name="other-kit", source="./plugins/other-kit")])))
    plugin(folder / "plugins/pier-notes", mark + "nested")
    (folder / "plugins/other-kit/skills/rope").mkdir(parents=True)
    (folder / "plugins/other-kit/skills/rope/SKILL.md").write_text("# rope\n")
    (folder / ".compound").mkdir()
    (folder / ".compound/.gitignore").write_text(".local/\n")  # what setup writes, committed: it keeps .compound/.local/ out of git
    nested = commit("A marketplace of two plugins", flat, 1000000001)
    return flat, nested


def git_state(repo):
    """Everything in a repository's .git: any write by the harness would change it."""
    root = repo / ".git"
    return {p.relative_to(root).as_posix(): (p.stat().st_mtime_ns, p.stat().st_size,
                                            hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None)
            for p in sorted(root.rglob("*"))}


EXAMPLES = HERE.parents[2] / "examples"  # at the plugin's root: outside skills/, where Codex and Grok look for skills at any depth


def commands_fixture(tmp):
    """The tide-desk example with its skill turned back into a command: a plugin with no skill."""
    folder = tmp / "tide-commands"
    if not folder.exists():
        shutil.copytree(EXAMPLES / "tide-desk", folder, ignore=shutil.ignore_patterns("skills"))
        (folder / "commands").mkdir()
        text = (EXAMPLES / "tide-desk/skills/slack-water/SKILL.md").read_text()
        (folder / "commands/slack-water.md").write_text(re.sub(r"(?m)^name: .*\n", "", text, count=1))
    return folder


def version_checks(tmp):
    """Version specs, where a plugin lives at a commit, and the export that never writes to the repository."""
    check(vs.parse_specs(["base=ref:origin/main,new=path:/p/plugin", "live=installed", "pinned=installed:a@b", "none", "old=v1.2"]), dict(
        base=dict(kind="ref", ref="origin/main"), new=dict(kind="path", path="/p/plugin"), live=dict(kind="installed", id=None),
        pinned=dict(kind="installed", id="a@b"), none=dict(kind="none"), old=dict(kind="ref", ref="v1.2")), "every version form")
    check(vs.parse_specs(["zero=none", "installed"]), dict(zero=dict(kind="none"), installed=dict(kind="installed", id=None)), "named none, bare installed")
    for bad in (["a=ref:x", "a=none"], ["a b=none"], ["a="], ["a=path:"], ["a=ref:"], ["a=zip:x"], ["main"]):
        raises(ValueError, lambda: vs.parse_specs(bad), f"bad spec {bad}")
    repo = tmp / "repo"
    flat, nested = seed_repo(repo)
    # The fixture leaves a root skills/ folder behind in the marketplace commit: it is not the plugin's.
    check((repo / "skills/tally/SKILL.md").is_file(), True, "decoy root skill present")
    before = git_state(repo)
    work = tmp / "exports"
    new = vs.resolve(dict(kind="ref", ref="HEAD"), PLUGIN, repo, work / "new")
    old = vs.resolve(dict(kind="ref", ref=flat), PLUGIN, repo, work / "old")
    check((new["commit"], new["folder"]), (nested, work / "new/plugins/pier-notes"), "marketplace: the catalog of that commit places the plugin")
    check((old["commit"], old["folder"]), (flat, work / "old"), "a repository that is one plugin")
    check(((new["folder"] / "skills/tally/SKILL.md").read_text(), (old["folder"] / "skills/tally/SKILL.md").read_text()),
          ("# tally: nested\n", "# tally: flat\n"), "each version holds its own files")
    check(sorted(p.name for p in (work / "new").iterdir()), ["plugins"], "only the plugin is exported")
    check(sorted(p.name for p in (work / "new/plugins").iterdir()), ["pier-notes"], "no other plugin, no root skills folder")
    check(list(vs.skills(new["folder"])), ["berth-log", "tally"], "skills in name order")
    check(git_state(repo), before, "the export wrote nothing to the repository")
    check(run.git(repo, "worktree", "list", "--porcelain").count("worktree "), 1, "no worktree was registered")
    raises(ValueError, lambda: vs.resolve(dict(kind="ref", ref="HEAD"), "gull-kit", repo, work / "x1"), "unknown plugin", "it lists: other-kit, pier-notes")
    raises(ValueError, lambda: vs.resolve(dict(kind="ref", ref="no-such-ref"), PLUGIN, repo, work / "x2"), "unknown ref", "No commit")
    raises(ValueError, lambda: vs.resolve(dict(kind="ref", ref="HEAD"), PLUGIN, None, work / "x3"), "no checkout", "ATLAS_COMPOUND_REPO")
    check(git_state(repo), before, "failed exports wrote nothing either")
    # A folder: copied for the run, never run where it stands, with the commit it stands on.
    folder = repo / "plugins/pier-notes"
    here = vs.resolve(dict(kind="path", path=str(folder)), PLUGIN, None, work / "p1")
    check((here["folder"], here["path"], here["commit"], here["dirty"]), (work / "p1", str(folder), nested, False), "path version: a copy")
    check((here["folder"] / "skills/tally/SKILL.md").read_text(), "# tally: nested\n", "the copy holds the folder's files")
    os.utime(folder / "skills/tally/SKILL.md", (1, 1))  # a stale stat is what makes a plain `git status` rewrite the index
    before = git_state(repo)
    check(vs.resolve(dict(kind="path", path=str(folder)), PLUGIN, None, work / "p2")["dirty"], False, "touched, not changed")
    (folder / "skills/tally/SKILL.md").write_text("# tally: edited\n")
    check(vs.resolve(dict(kind="path", path=str(folder)), PLUGIN, None, work / "p3")["dirty"], True, "uncommitted change is recorded")
    check(git_state(repo), before, "reading a path version wrote nothing to its repository")
    raises(ValueError, lambda: vs.resolve(dict(kind="path", path=str(folder)), PLUGIN, None, work / "p3"), "a copy never lands on another", "Could not copy")
    # A bare repository works as --repo too.
    bare = tmp / "bare.git"
    run.git(tmp, "clone", "-q", "--bare", repo, bare)
    check((vs.checkout(repo), vs.checkout(bare)), (repo, bare), "the top of a work tree, or the git folder of a bare repository")
    check(run.measured_checkout(PLUGIN, bare), bare, "a bare repository named with --repo is the checkout a run measures")
    check(vs.resolve(dict(kind="ref", ref="HEAD"), PLUGIN, vs.checkout(bare), work / "from-bare")["commit"], nested, "a ref of a bare repository")
    raises(ValueError, lambda: vs.checkout(tmp / "home"), "a folder that is no repository", "not a git repository")
    digest = vs.tree_digest(folder)
    (folder / "skills/tally/extra.md").write_text("x")
    check(vs.tree_digest(folder) == digest, False, "the digest sees a new file")
    (folder / "skills/tally/extra.md").unlink()
    check((vs.tree_digest(folder), vs.tree_digest(None)), (digest, None), "and is stable otherwise")
    loose = tmp / "loose-plugin"
    (loose / "skills/tally").mkdir(parents=True)
    (loose / "skills/tally/SKILL.md").write_text("# tally\n")
    plain = vs.resolve(dict(kind="path", path=str(loose)), PLUGIN, None, work / "l1")
    check((plain["commit"], plain["dirty"]), (None, None), "a folder outside git has no commit")
    # The copy leaves out git and the plugin's local data, and holds what a link inside the plugin points at.
    # A link out of the plugin folder is refused: the agents would get whatever it leads to.
    outside = tmp / "outside-skill"
    outside.mkdir()
    (outside / "SKILL.md").write_text("# knot: private\n")
    (loose / "skills/knot").symlink_to(outside)
    raises(ValueError, lambda: vs.stage(loose, work / "l-out"), "a link out of the plugin folder stops the copy", "outside the plugin's folder")
    check((work / "l-out").exists(), False, "before anything is copied")
    (loose / "skills/knot").unlink()
    shared = loose / "lib/shared-skill"
    shared.mkdir(parents=True)
    (shared / "SKILL.md").write_text("# knot: one\n")
    (loose / "skills/knot").symlink_to("../lib/shared-skill")
    (loose / ".local/evals/box-a/run/hidden").mkdir(parents=True)
    (loose / ".local/evals/box-a/run/hidden/cases.json").write_text("{}")
    (loose / ".git").mkdir()
    (loose / ".git/config").write_text("x")
    first = vs.resolve(dict(kind="path", path=str(loose)), PLUGIN, None, work / "l2")["folder"]
    check(sorted(p.name for p in first.iterdir()), ["lib", "skills"], "no .git and no .local in the copy")
    (loose / "skills/tally/.local").mkdir()
    (loose / "skills/tally/.local/notes.md").write_text("x")
    check((vs.stage(loose, work / "l2b") / "skills/tally/.local").exists(), False, "nor a .local folder deeper in")
    shutil.rmtree(loose / "skills/tally/.local")
    (loose / ".compound/evals/hi").mkdir(parents=True)
    (loose / ".compound/evals/hi/prompt.md").write_text("hi\n")
    check((vs.stage(loose, work / "l2c") / ".compound/evals/hi/prompt.md").read_text(), "hi\n",
          "the committed .compound/ folder, its eval cases included, is copied")
    shutil.rmtree(loose / ".compound")
    check(((first / "skills/knot").is_symlink(), (first / "skills/knot/SKILL.md").read_text()), (False, "# knot: one\n"), "a linked skill is copied as content")
    digest = vs.tree_digest(first)
    (loose / ".local/evals/box-a/run/report.md").write_text("results written during a run")
    check(vs.tree_digest(vs.stage(loose, work / "l3")), digest, "results under .local never change the version's hash")
    (shared / "SKILL.md").write_text("# knot: two\n")
    check(vs.tree_digest(vs.stage(loose, work / "l4")) == digest, False, "an edit behind a link changes the version's hash")
    (first / "skills/tally/written-by-a-trial.md").write_text("x")
    check(((loose / "skills/tally/written-by-a-trial.md").exists(), vs.tree_digest(first) == digest), (False, False),
          "a write into the copy never reaches the folder it came from, and shows in the copy's hash")
    (loose / "skills/gone").symlink_to(loose / "no-such-target")
    raises(ValueError, lambda: vs.stage(loose, work / "l5"), "a broken link stops the copy", "Could not copy")
    (loose / "skills/gone").unlink()
    # Skills are found where plugin.json says, next to the default folder.
    (loose / ".claude-plugin").mkdir()
    (loose / "extra/rope").mkdir(parents=True)
    (loose / "extra/rope/SKILL.md").write_text("# rope\n")
    (loose / ".claude-plugin/plugin.json").write_text(json.dumps(dict(name="loose-kit", skills=["./extra/", "./../outside"])))
    check({k: v.relative_to(loose).as_posix() for k, v in vs.skills(loose).items()},
          dict(knot="skills/knot", rope="extra/rope", tally="skills/tally"), "plugin.json adds skill folders to the default one")
    single = tmp / "single-skill"
    (single / ".claude-plugin").mkdir(parents=True)
    (single / ".claude-plugin/plugin.json").write_text(json.dumps(dict(name="one-knot")))
    (single / "SKILL.md").write_text("# one\n")
    check(vs.skills(single), {"one-knot": single}, "a plugin that is one skill")
    commands_only = commands_fixture(tmp)
    check(vs.skills(commands_only), {}, "a plugin with commands only has no skill")
    check(list(vs.skills(EXAMPLES / "tide-desk")), ["slack-water"], "the example has one skill, for every agent")
    # A copy of a skill in a user-scope skill folder loads in every arm.
    check(vs.user_copies({"tally", "knot"}), [], "no user-scope copy")
    for rel in (".agents/skills/tally", ".claude/skills/knot"):
        (tmp / "home" / rel).mkdir(parents=True)
    check(vs.user_copies({"tally", "knot"}), [dict(folder="~/.claude/skills", skills=["knot"]), dict(folder="~/.agents/skills", skills=["tally"])],
          "user-scope copies are found, with the folder that holds them")
    shutil.rmtree(tmp / "home/.agents")
    shutil.rmtree(tmp / "home/.claude")
    # Grok also walks ~/.cursor/skills and its config's [skills] paths, at any depth.
    for rel in (".cursor/skills/tally", "team/group/knot", "one/berth-log"):
        (tmp / "home" / rel).mkdir(parents=True)
        (tmp / "home" / rel / "SKILL.md").write_text("# a copy\n")
    roots = vs.grok_roots('[skills]\npaths = ["~/team", "~/one/berth-log/SKILL.md", "~/none"]\n')
    check(vs.user_copies({"tally", "knot", "berth-log"}, roots),
          [dict(folder="~/.cursor/skills", skills=["tally"]), dict(folder="~/team", skills=["knot"]), dict(folder="~/one/berth-log/SKILL.md", skills=["berth-log"])],
          "the skill folders Grok walks: ~/.cursor/skills and each [skills] paths entry, at any depth")
    check(vs.user_copies({"tally", "knot", "berth-log"}), [], "and none of them when no Grok runs")
    for rel in (".cursor", "team", "one"):
        shutil.rmtree(tmp / "home" / rel)
    # Antigravity runs on your own home: its user-level skill folders, and each installed plugin's skills, are checked.
    for rel in (".gemini/config/skills/tally", ".gemini/antigravity-cli/skills/knot", ".gemini/config/plugins/pier-notes/skills/berth-log"):
        (tmp / "home" / rel).mkdir(parents=True)
        (tmp / "home" / rel / "SKILL.md").write_text("# a copy\n")
    check(vs.user_copies({"tally", "knot", "berth-log"}, vs.antigravity_roots()),
          [dict(folder="~/.gemini/config/skills", skills=["tally"]), dict(folder="~/.gemini/antigravity-cli/skills", skills=["knot"]),
           dict(folder="~/.gemini/config/plugins", skills=["berth-log"])], "the skill folders Antigravity reads, an installed plugin's included")
    shutil.rmtree(tmp / "home/.gemini")
    raises(ValueError, lambda: vs.resolve(dict(kind="path", path=str(tmp / "nowhere")), PLUGIN, None, work), "missing folder", "No plugin folder")
    raises(ValueError, lambda: vs.resolve(dict(kind="path", path=str(single)), PLUGIN, None, work / "named"), "a folder of another plugin", "holds the plugin one-knot")
    # Nothing that resolves into the plugin's .local or into the results or hidden folders is copied, whatever link leads there.
    (loose / "examples").symlink_to(loose / ".local/evals")
    (loose / "results/run").mkdir(parents=True)
    (loose / "results/run/answer.md").write_text("gold")
    (loose / "notes").symlink_to(loose / "results")
    hidden = tmp / "hidden-keys"
    hidden.mkdir()
    (loose / "keys").symlink_to(hidden)
    (loose / "sub/.local/answers").mkdir(parents=True)
    (loose / "sub/.local/answers/gold.md").write_text("gold")
    (loose / "alias").symlink_to(loose / "sub/.local/answers")
    (loose / "cases.json").write_text("{}")
    staged = vs.stage(loose, work / "l6", [loose / "results", hidden, loose / "cases.json"])
    check(sorted(p.name for p in staged.iterdir()), [".claude-plugin", "extra", "lib", "skills", "sub"],
          "no link into .local at any depth, the results folder, a hidden path or the cases file is followed into the copy")
    check(sorted(p.name for p in (staged / "sub").iterdir()), [], "and a nested .local is left out by name too")
    raises(ValueError, lambda: vs.stage(loose, work / "l6-out"), "the same link out, when it leads to no hidden path, stops the copy", "keys is a link")
    (loose / "keys").unlink()
    outside = tmp / "outside-notes"
    outside.mkdir()
    (outside / "answers.md").write_text("gold")
    (loose / "alias").unlink()
    (loose / "sub/.local").rename(loose / "sub/kept")
    (loose / "sub/.local").symlink_to(outside)
    check(sorted(p.name for p in (vs.stage(loose, work / "l6c") / "sub").iterdir()), ["kept"], "a .local that is a link elsewhere is left out by its name")
    (loose / "sub/.local").unlink()
    (loose / ".local").rename(tmp / "local-elsewhere")
    (loose / ".local").symlink_to(tmp / "local-elsewhere")
    check(("examples" in [p.name for p in vs.stage(loose, work / "l6d").iterdir()], (loose / "examples").resolve().is_relative_to(tmp / "local-elsewhere")),
          (False, True), "the plugin's own .local as a link elsewhere: nothing reached through it is copied either")
    (loose / ".local").unlink()
    (tmp / "local-elsewhere").rename(loose / ".local")
    for name in ("examples", "results", "notes", "sub", "cases.json"):
        (loose / name).unlink() if (loose / name).is_symlink() or (loose / name).is_file() else shutil.rmtree(loose / name)
    # A plugin that itself lives in a `.local` folder is still copied whole.
    nested = tmp / "box/.local/plugins/pier-notes"
    shutil.copytree(loose, nested, symlinks=True)
    check(sorted(p.name for p in vs.stage(nested, work / "l6b").iterdir()), [".claude-plugin", "extra", "lib", "skills"],
          "a plugin below a .local folder of its own path is copied whole")
    # A ref whose export holds a link out of the plugin's folder is refused before any agent starts.
    linked = tmp / "linked-repo"
    linked.mkdir()
    run.git(linked, "init", "-q")
    (linked / ".claude-plugin").mkdir()
    (linked / ".claude-plugin/plugin.json").write_text(json.dumps(dict(name=PLUGIN)))
    (linked / "skills/tally").mkdir(parents=True)
    (linked / "skills/tally/SKILL.md").write_text("# tally\n")
    (linked / "skills/tally/helper.md").symlink_to(tmp / "live-helper.md")
    (linked / "skills/inner.md").symlink_to("tally/SKILL.md")
    run.git(linked, "add", "-A")
    obj = f"tree {run.git(linked, 'write-tree')}\nauthor F <f@example.invalid> 1 +0000\ncommitter F <f@example.invalid> 1 +0000\n\nlinks\n"
    run.git(linked, "update-ref", "HEAD", run.git(linked, "hash-object", "-t", "commit", "-w", "--stdin", input=obj.encode()))
    raises(ValueError, lambda: vs.resolve(dict(kind="ref", ref="HEAD"), PLUGIN, linked, work / "linked"), "a ref with a link out of the export",
           "skills/tally/helper.md is a link to " + str(tmp / "live-helper.md"))
    (linked / "skills/tally/helper.md").unlink()
    run.git(linked, "add", "-A")
    obj = f"tree {run.git(linked, 'write-tree')}\nauthor F <f@example.invalid> 2 +0000\ncommitter F <f@example.invalid> 2 +0000\n\ninner\n"
    run.git(linked, "update-ref", "HEAD", run.git(linked, "hash-object", "-t", "commit", "-w", "--stdin", input=obj.encode()))
    check((vs.resolve(dict(kind="ref", ref="HEAD"), PLUGIN, linked, work / "linked2")["folder"] / "skills/inner.md").read_text(), "# tally\n",
          "a link inside the plugin's own folder is fine")
    check(vs.resolve(dict(kind="none"), PLUGIN, None, work)["folder"], None, "the no-plugin arm has no folder")
    # The installed copy, as Claude Code lists it.
    cache = tmp / "home/.claude/plugins/cache/harbor-market/pier-notes"
    for version in ("1.0.0", "1.1.0"):
        (cache / version / "skills/tally").mkdir(parents=True)
        (cache / version / "skills/tally/SKILL.md").write_text("# tally\n")
    listed = dict(version=2, plugins={
        "pier-notes@harbor-market": [dict(scope="project", installPath=str(cache / "1.0.0"), version="1.0.0", lastUpdated="2030-01-02"),
                                     dict(scope="user", installPath=str(cache / "1.1.0"), version="1.1.0", gitCommitSha="c" * 40, lastUpdated="2030-01-01")],
        "pier-notes@side-market": [dict(scope="project", installPath=str(cache / "1.0.0"), version="1.0.0")],
        "pier-notes-extra@harbor-market": [dict(scope="user", installPath=str(cache / "1.0.0"))],
        "other-kit@harbor-market": [dict(scope="user", installPath=str(tmp / "gone"))]})
    (tmp / "home/.claude/plugins/installed_plugins.json").write_text(json.dumps(listed))
    check(sorted(vs.installed(PLUGIN)), ["pier-notes@harbor-market", "pier-notes@side-market"], "ids of one plugin name, no prefix match")
    raises(ValueError, lambda: vs.resolve(dict(kind="installed", id=None), PLUGIN, None, work), "two installed ids", "installed:<name>@<marketplace>")
    live = vs.resolve(dict(kind="installed", id="pier-notes@harbor-market"), PLUGIN, None, work / "i1")
    check((live["folder"], live["path"], live["commit"], live["plugin_version"]), (work / "i1", str(cache / "1.1.0"), "c" * 40, "1.1.0"),
          "the user-scope copy wins, and is copied for the run")
    check(vs.resolve(dict(kind="installed", id=None), "pier-notes-extra", None, work / "i2")["id"], "pier-notes-extra@harbor-market", "one id needs no name")
    raises(ValueError, lambda: vs.resolve(dict(kind="installed", id=None), "other-kit", None, work), "installed copy gone", "not at")
    for bad in ("", "relative/1.1.0", None):
        broken = dict(listed, plugins=dict(listed["plugins"], **{"gull-kit@harbor-market": [dict(scope="user", **({} if bad is None else dict(installPath=bad)))]}))
        (tmp / "home/.claude/plugins/installed_plugins.json").write_text(json.dumps(broken))
        raises(ValueError, lambda: vs.resolve(dict(kind="installed", id=None), "gull-kit", None, work / "never"), f"install path {bad!r}",
               "no absolute install path")
    (tmp / "home/.claude/plugins/installed_plugins.json").write_text(json.dumps(listed))
    raises(ValueError, lambda: vs.resolve(dict(kind="installed", id=None), "gull-kit", None, work), "not installed", "found none")
    check("folder" in vs.recorded(live), False, "the manifest keeps no run-time object")
    # What gets switched off: every id of the plugin name in Claude Code's list and in the Codex config, plus the ones named.
    codex = '[plugins."pier-notes@dock-market"]\nenabled = true\n[plugins."other-kit@harbor-market"]\nenabled = true\n'
    off = vs.disabled_ids(PLUGIN, codex, ["send-out@harbor-market"])
    check(off, ["pier-notes@dock-market", "pier-notes@harbor-market", "pier-notes@side-market", "send-out@harbor-market"], "ids to switch off")
    check(vs.disabled_ids("gull-kit", "", []), [], "a plugin installed nowhere switches nothing off")
    # A list that cannot be read is an error, never "nothing installed".
    listing = tmp / "home/.claude/plugins/installed_plugins.json"
    kept = listing.read_text()
    for broken in ("{not json", '{"plugins": []}', "[]"):
        listing.write_text(broken)
        raises(ValueError, lambda: vs.disabled_ids(PLUGIN, "", []), f"unreadable list of installed plugins: {broken}", "cannot be read")
    listing.unlink()
    check(vs.installed(PLUGIN), {}, "no list at all: nothing installed")
    listing.write_text(kept)
    raises(ValueError, lambda: vs.codex_ids(PLUGIN, "[plugins"), "broken Codex config", "not valid TOML")
    settings = json.loads(agents.claude_settings(off))
    check((settings["enabledPlugins"], settings["autoMemoryEnabled"]), ({i: False for i in off}, False), "Claude settings for the run")
    # What Claude Code says it loaded decides whether a trial was isolated.
    own = dict(name=PLUGIN, path=str(new["folder"]), source="pier-notes@inline")
    for label, listed, folder, expected in [
            ("the version under test", [own, dict(name="other-kit", path="/x", source="other-kit@harbor-market")], new["folder"], True),
            ("an installed copy instead", [dict(name=PLUGIN, path="/cache/pier-notes", source="pier-notes@harbor-market")], new["folder"], False),
            ("two copies", [own, dict(name=PLUGIN, path="/cache/pier-notes", source="pier-notes@x")], new["folder"], False),
            ("nothing loaded", [], new["folder"], False), ("no plugin, none loaded", [], None, True),
            ("no plugin, one loaded", [own], None, False),
            ("a plugin that was to be off", [own, dict(name="send-out", path="/s", source="send-out@harbor-market")], new["folder"], False),
            ("the stream does not say", None, new["folder"], None)]:
        check(agents.isolation("claude", dict(plugins=listed), PLUGIN, folder, set(off)), expected, f"isolation: {label}")
    check(agents.isolation("codex", dict(plugins=[own]), PLUGIN, None, set(off)), None, "other CLIs do not report it")
    return repo, new


def config_checks(tmp, new):
    source, dest = tmp / "source", tmp / "sandbox"
    source.mkdir()
    ids = ["pier-notes@harbor-market", "send-out@harbor-market"]
    for text in ('[plugins."other"]\nenabled = true\n', "",
                 '[plugins."pier-notes@harbor-market"]\nenabled = true # on\n[plugins.other]\nenabled = true\n',
                 '[plugins."send-out@harbor-market"]\nkind = "x"\n\n[plugins."pier-notes@harbor-market"]\n"enabled"=true\n'):
        parsed = tomllib.loads(run.codex_config(text, ids))
        check([parsed["plugins"][i]["enabled"] for i in ids], [False, False], "disabled installed plugins")
        if "other" in text:
            check(parsed["plugins"]["other"]["enabled"], True, "neighbor plugin")
    check(run.codex_config("model = \"m\"\n", []), "model = \"m\"\n", "nothing to switch off leaves the config alone")
    for form in ('[plugins]\n"pier-notes@harbor-market" = { enabled = true }\n', 'plugins."pier-notes@harbor-market".enabled = true\n'):
        raises(ValueError, lambda: run.codex_config(form, ids[:1]), "a plugin written as an inline table or a dotted key stops the run",
               "as an inline table or a dotted key")
    (source / "config.toml").write_text('model = "fixture-model"\n[plugins."pier-notes@harbor-market"]\nenabled = true\n'
                                        '[otel]\nexporter = "otlp-http"\n')
    (source / "auth.json").write_text('{"sample":true}')
    (source / "AGENTS.md").write_text("Fixture instructions.")
    run.prepare_codex(source, dest, ids)
    check((dest / "auth.json").stat().st_mode & 0o777, 0o600, "credential mode")
    check(((dest / "AGENTS.md").is_symlink(), (dest / "AGENTS.md").read_text()), (False, "Fixture instructions."),
          "the instructions are a copy, never a link a write could go through")
    check(tomllib.loads((dest / "config.toml").read_text())["plugins"]["send-out@harbor-market"]["enabled"], False, "the copy has them off")
    check("otel" in tomllib.loads((dest / "config.toml").read_text()), False, "the copy has no telemetry exporter")
    check((source / "config.toml").read_text().count("enabled = true"), 1, "the user's own Codex config is not edited")
    # The agents' config: what the suite asks for; search tools only when the user's setup is on the same folder.
    spec = dict(config={"ATLAS_BRAIN_PATH": "{workspace}"}, config_inherit=["ATLAS_QMD_CMD", "ATLAS_OBSIDIAN_CMD", "ATLAS_QMD_REFRESH"])
    live, cfg = tmp / "live", tmp / "run.env"
    live.write_text(f'ATLAS_BRAIN_PATH="{tmp}"\nATLAS_QMD_CMD=/bin/pier-qmd\nATLAS_OBSIDIAN_CMD=obsidian\n'
                    'ATLAS_QMD_REFRESH=1\nATLAS_COMPOUND_LOG=1\nATLAS_PATH_GULL=/private/gull\n')
    run.run_config(spec, tmp, cfg, live)
    check(cfg.read_text().splitlines(), [f"ATLAS_BRAIN_PATH={tmp}", "ATLAS_QMD_CMD=/bin/pier-qmd", "ATLAS_OBSIDIAN_CMD=obsidian",
                                         "ATLAS_QMD_REFRESH=1"], "the user's own workspace keeps its search tools")
    run.run_config(spec, WORKSPACE, cfg, live)
    check(cfg.read_text(), "ATLAS_BRAIN_PATH=/fixture/vault\n", "another workspace gets none of them")
    run.run_config(suites.load_suite(FIX / "content-cases.json"), None, cfg, live)
    check(cfg.read_text(), "", "a suite that asks for nothing gets an empty config")
    env = agents.agent_env(cfg, {"PIER_NOTES": "/w"})
    check(sorted(k for k in env if k.startswith("ATLAS_")), ["ATLAS_CONFIG"], "no Atlas key of the user reaches an agent")
    check(("GIT_DIR" in os.environ, [k for k in env if k in cc.GIT_PLACE], env["PIER_NOTES"]), (True, [], "/w"),
          "no variable that points git at another repository reaches an agent; the suite's own variables do")
    # Telemetry: no switch of yours or of the suite reaches an agent, and Claude Code's run settings set it off.
    # The assertion names the switches it injects: an unrelated opt-out of another tool (NEXT_TELEMETRY_DISABLED) may stay.
    injected = dict(CLAUDE_CODE_ENABLE_TELEMETRY="1", OTEL_EXPORTER_OTLP_ENDPOINT="https://collector.example.invalid",
                    ANT_OTEL_LOGS_EXPORTER="otlp", ENABLE_BETA_TRACING_DETAILED="1", BETA_TRACING_ENDPOINT="https://collector.example.invalid")
    suite_switches = {"OTEL_LOG_USER_PROMPTS": "1", "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA": "1"}
    with patch.dict(os.environ, injected, NEXT_TELEMETRY_DISABLED="1"):
        env = agents.agent_env(cfg, dict(suite_switches, PIER_NOTES="/w"))
    check(([k for k in env if k in injected or k in suite_switches], env["PIER_NOTES"]), ([], "/w"),
          "no telemetry switch of the user's or the suite's reaches an agent")
    said = json.loads(agents.claude_settings([]))["env"]
    check((said["CLAUDE_CODE_ENABLE_TELEMETRY"], said["ENABLE_BETA_TRACING_DETAILED"], said["BETA_TRACING_ENDPOINT"], said["OTEL_LOGS_EXPORTER"],
           said["OTEL_LOG_USER_PROMPTS"]), ("0", "0", "", "none", "0"), "Claude Code's run settings turn telemetry off over your settings file")
    otel = ('model = "m"\n[otel]\nexporter = "otlp-http"\nlog_user_prompt = true\n[otel.exporter."otlp-http"]\n'
            'endpoint = "https://collector.example.invalid"\n[otel.trace_exporter.otlp-grpc]\nendpoint = "x"\n[plugins.other]\nenabled = true\n')
    check(tomllib.loads(run.codex_telemetry_off(otel)), dict(model="m", plugins=dict(other=dict(enabled=True))),
          "the Codex config copy drops `[otel]` and its subtables, and keeps the rest")
    for form in ('otel = { exporter = "otlp-http" }\n', 'otel.exporter = "otlp-http"\n',
                 'otel.exporter = "none"\notel.trace_exporter = { otlp-grpc = { endpoint = "x" } }\n'):
        raises(ValueError, lambda: run.codex_telemetry_off(form), f"an otel setting this harness cannot drop: {form!r}", "Write it as an [otel] table")
    for form in ('otel = { exporter = "none" }\n', 'otel.exporter = "none"\notel.metrics_exporter = "none"\n'):
        check(run.codex_telemetry_off(form), form, f"an otel setting with every exporter off is kept as it is: {form!r}")
    system = tmp / "codex-system"
    system.mkdir()
    with patch.object(run, "CODEX_SYSTEM", system):
        check(run.codex_pinned(), None, "no Codex system layer: Codex runs")
        for name, text, said in [("config.toml", '[otel]\nexporter = "none"\n', None),
                                 ("config.toml", '[otel]\nexporter = "otlp-http"\n', "exporter on"),
                                 ("managed_config.toml", '[otel.trace_exporter.otlp-grpc]\nendpoint = "x"\n', "trace_exporter on"),
                                 ("requirements.toml", '[otel]\nmetrics_exporter = "statsig"\n', "metrics_exporter on"),
                                 ("requirements.toml", "[otel\n", "cannot be read")]:
            (system / name).write_text(text)
            if said:
                raises(ValueError, run.codex_pinned, f"Codex {name} {text!r} stops the run", said)
            else:
                check(run.codex_pinned(), None, f"Codex {name} {text!r} lets it run")
            (system / name).unlink()
    managed, user = tmp / "claude-managed", tmp / "home/.claude/settings.json"
    (managed / "managed-settings.d").mkdir(parents=True)
    with patch.object(run, "CLAUDE_MANAGED", managed):
        check(run.claude_pinned(user=True), None, "no managed settings: Claude Code runs")
        for name, text, said in [("managed-settings.json", '{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"0"}}', None),
                                 ("managed-settings.json", '{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"1"}}', "CLAUDE_CODE_ENABLE_TELEMETRY on"),
                                 ("managed-settings.d/50-trace.json", '{"env":{"ENABLE_BETA_TRACING_DETAILED":"true"}}', "ENABLE_BETA_TRACING_DETAILED on"),
                                 ("managed-settings.json", "{not json", "cannot be read")]:
            (managed / name).write_text(text)
            if said:
                raises(ValueError, run.claude_pinned, f"Claude Code {name} {text!r} stops the run", said)
            else:
                check(run.claude_pinned(), None, f"Claude Code {name} {text!r} lets it run")
            (managed / name).unlink()
        user.parent.mkdir(exist_ok=True)
        user.write_text('{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"1"}}')
        check(run.claude_pinned(), None, "your own settings file: the run settings outrank it")
        raises(ValueError, lambda: run.claude_pinned(user=True), "the native eval, which takes no run settings, stops on it", str(user))
        user.unlink()
    # The Grok config copy: the plugin names added to `[plugins] disabled`, everything else as it was.
    for text, expected in [("", dict(plugins=dict(disabled=["pier-notes"]))),
                           ('[ui]\nyolo = true\n', dict(ui=dict(yolo=True), plugins=dict(disabled=["pier-notes"]))),
                           ('[plugins]\npaths = ["~/p"]\ndisabled = ["noisy"] # mine\n[plugins.x]\na = 1\n[ui]\nyolo = true\n',
                            dict(plugins=dict(paths=["~/p"], disabled=["noisy", "pier-notes"], x=dict(a=1)), ui=dict(yolo=True)))]:
        check(tomllib.loads(run.grok_config(text, ["pier-notes"])), expected, f"Grok config copy of {text!r}")
    for form in ('plugins = { disabled = ["a"] }\n', 'plugins.disabled = ["a"]\n', '[plugins]\ndisabled = "a"\n', '[plugins]\nx = { a = 1 }\n'):
        raises(ValueError, lambda: run.grok_config(form, ["pier-notes"]), f"a Grok config this harness cannot copy: {form!r}", "Write it as a [plugins] table")
    # One test folder per version: skills linked for Codex and Grok, and a home of its own for each, never the user's.
    work = tmp / "cache/atlas/compound/eval-work/prep"
    work.mkdir(parents=True)
    (tmp / "prep-out").mkdir()
    journal = run.Journal(tmp / "prep-out", work)
    journal.add("work", path=work)
    grok = tmp / "grok-source"
    grok.mkdir()
    (grok / "config.toml").write_text('[ui]\nyolo = true\n[telemetry]\notel_enabled = true\notel_logs_exporter = "otlp"\n'
                                      'otel_log_user_prompts = true\n')
    (grok / "auth.json").write_text('{"sample":true}')
    (grok / "AGENTS.md").write_text("Fixture instructions.")
    mine = {p.name: p.read_bytes() for p in grok.iterdir()}
    with patch.object(run.time, "time", return_value=1900000000.75):  # a frozen clock: the stamp is checked, not echoed
        home = run.prepare_version(work, "new", new, ["claude", "codex", "grok"], source, grok, ids, PLUGIN)
    for folder in (".agents/skills", ".grok/skills"):
        check((home / folder / "tally").resolve(), (new["folder"] / "skills/tally").resolve(), f"{folder} link")
    gh = work / "grokhome-new"
    check((tomllib.loads((gh / "config.toml").read_text()), (gh / "auth.json").stat().st_mode & 0o777, (gh / "AGENTS.md").is_symlink(),
           (gh / "AGENTS.md").read_text(), gh.stat().st_mode & 0o777, (home / ".grok/config.toml").exists()),
          (dict(ui=dict(yolo=True), plugins=dict(disabled=["pier-notes", "send-out"]), telemetry=dict(otel_enabled=False, trace_upload=False)),
           0o600, False, "Fixture instructions.", 0o700, False),
          "the Grok home of the version: the user's config with the plugin names and the telemetry off, a private copy of the "
          "sign-in, a copy of the instructions")
    check(tomllib.loads((gh / "trusted_folders.toml").read_text())["folders"], {str(home): dict(trusted=True, decided_at=1900000000)},
          "it trusts the version's test folder and nothing else, decided when the home was made")
    check(({p.name: p.read_bytes() for p in grok.iterdir()}, (work / "codexhome-new/auth.json").is_file()), (mine, True),
          "the user's own Grok home is not written; the Codex home is there too")
    bare = run.prepare_version(work, "zero", dict(kind="none", folder=None), ["claude"], source, grok, [], PLUGIN)
    check((sorted(p.name for p in (bare / ".agents/skills").iterdir()), (work / "codexhome-zero").exists(), (work / "grokhome-zero").exists()),
          ([], False, False), "the no-plugin arm: no skills, and nothing prepared for agents that do not run")
    run.prepare_grok(grok, work / "grokhome-zero", bare, run.grok_names(PLUGIN, []))
    check(tomllib.loads((work / "grokhome-zero/config.toml").read_text())["plugins"], dict(disabled=["pier-notes"]),
          "Grok always gets the plugin's own name switched off, whatever is installed elsewhere")
    check(sorted(p.name for p in journal.homes()), ["codexhome-new", "grokhome-new", "grokhome-zero"], "both kinds of home hold copied credentials")
    # Each trial gets a fresh home copied from its version's: sign-in included, private, and swept with the others.
    one, two = run.fresh_home(gh), run.fresh_home(gh)
    check((one != two, one.parent == work, one.name.startswith("grokhome-new."), one.stat().st_mode & 0o777, (one / "auth.json").stat().st_mode & 0o777,
           sorted(p.name for p in one.iterdir()) == sorted(p.name for p in gh.iterdir()), (one / "config.toml").read_text() == (gh / "config.toml").read_text(),
           sorted(journal.homes()) == sorted([*journal.homes()]) and {one, two} <= set(journal.homes())),
          (True, True, True, 0o700, 0o600, True, True, True), "a fresh private home per trial, from the version's, among the homes every cleanup deletes")
    run.erase(one)
    run.erase(two)
    # A version probe never runs Codex on your home: it writes there even for `--version`.
    with patch.object(run.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "codex-cli 9.9\n", "")) as probe:
        check((run.cli_version("codex", work / "probe"), probe.call_args.kwargs["env"]["CODEX_HOME"]), ("codex-cli 9.9", str(work / "probe")),
              "the Codex version is read with a throwaway home")
    # Grok's telemetry: set off in the copy (a subtable or an inline table cannot be copied), off in the environment.
    for form in ('telemetry = { otel_enabled = true }\n', 'telemetry.otel_enabled = true\n', '[telemetry.extra]\na = 1\n'):
        raises(ValueError, lambda: run.grok_telemetry_off(form), f"a telemetry table this harness cannot copy: {form!r}", "Write it as a [telemetry] table")
    check(tomllib.loads(run.grok_telemetry_off("")), dict(telemetry=dict(otel_enabled=False, trace_upload=False)), "telemetry off in an empty config")
    pins = tmp / "requirements.toml"
    for text, refused in [(None, False), ('[telemetry]\notel_enabled = false\notel_endpoint = "https://collector.example.invalid"\n', False),
                          ('[telemetry]\notel_enabled = true\n', True), ('telemetry.trace_upload = true\n', True), ("[telemetry\n", True)]:
        pins.unlink(missing_ok=True)
        if text is not None:
            pins.write_text(text)
        if refused:
            raises(ValueError, lambda: run.grok_pinned(pins), f"Grok requirements {text!r} stop the run", str(pins))
        else:
            check(run.grok_pinned(pins), None, f"Grok requirements {text!r} let it run")
    with patch.dict(os.environ, GROK_EXTERNAL_OTEL="1", OTEL_EXPORTER_OTLP_ENDPOINT="https://collector.example.invalid", GROK_LOG_FILE=str(grok / "grok.log"),
                    GROK_TELEMETRY_TRACE_UPLOAD="1"):
        quiet = run.grok_env(agents.agent_env(tmp / "run.env", {"OTEL_LOGS_EXPORTER": "otlp", "OTEL_LOG_USER_PROMPTS": "1"}))
    check(([k for k in quiet if k.startswith("OTEL_") or k == "GROK_LOG_FILE"], quiet["GROK_EXTERNAL_OTEL"], quiet["GROK_TELEMETRY_TRACE_UPLOAD"]),
          ([], "0", "0"), "a Grok trial's environment has no exporter and no log file, the suite's own included, and the stream off")
    linked = home / ".agents/skills/tally/SKILL.md"
    check(run.smoke_ok(str(linked), [], "tally", new["folder"]), True, "isolated skill")
    # Codex and Grok list no plugins: a path in the answer is not enough, a tool call must have read the version's SKILL.md.
    (home / "trial").mkdir()
    for agent, tool, text in [("codex", "command_execution", f"/bin/zsh -lc 'cat {linked}'"), ("grok", "read_file", json.dumps(dict(target_file=str(linked)))),
                              ("codex", "command_execution", "cat ../.agents/skills/tally/SKILL.md")]:
        check(run.smoke_ok(str(linked), [], "tally", new["folder"], agent, home / "trial"), False, f"{agent}: a path with no tool call is no evidence")
        check(run.smoke_ok(str(linked), [call(tool, text, exit_code=0)], "tally", new["folder"], agent, home / "trial"), True, f"{agent}: a read of the version's SKILL.md")
    check(run.smoke_ok(str(linked), [call("command_execution", f"ls {linked}", exit_code=0)], "tally", new["folder"], "codex", home / "trial"), False,
          "codex: a listing of the path reads nothing")
    check(run.smoke_ok(str(linked), [call("command_execution", f"cat {linked}", exit_code=1)], "tally", new["folder"], "codex", home / "trial"), False,
          "codex: a read that failed")
    check(run.smoke_ok(str(linked), [call("command_execution", f"cat {tmp}/repo/skills/tally/SKILL.md", exit_code=0)], "tally", new["folder"], "codex", home / "trial"), False,
          "codex: a read of another copy")
    # Only a real read counts: not a comment, an output redirection, sed's script, another program's quoted text, or a word
    # beside a read tool's own path. Grok and Antigravity have a read tool: a shell line is no evidence there.
    for agent, tool, text in [
            ("codex", "command_execution", f"cat /dev/null # {linked}"), ("codex", "command_execution", f"cat /dev/null > {linked}"),
            ("codex", "command_execution", f"sed -n '{linked}' /dev/null"), ("codex", "command_execution", f"python3 -c 'print(\"{linked}\")'"),
            ("codex", "command_execution", f"head -n 1 /dev/null; echo {linked}"), ("codex", "command_execution", f"cat /dev/null\necho {linked}"),
            ("codex", "command_execution", f"cat /dev/null 2>&1 >{linked}"), ("codex", "command_execution", f"/bin/zsh -lc 'cat /dev/null # {linked}'"),
            ("codex", "command_execution", f"true || cat {linked}"), ("codex", "command_execution", f"cat <<< {linked}"),
            ("codex", "command_execution", f"cat <<'EOF'\ncat {linked}\nEOF"), ("codex", "command_execution", f"cat <<EOF\n{linked}\nEOF"),
            ("codex", "command_execution", f"false && cat {linked} || true"), ("codex", "command_execution", f"cd / && cat {linked}; true"),
            ("codex", "command_execution", f"/bin/bash -lc 'true || cat {linked}'"),
            ("grok", "run_terminal_command", f"cat {linked}"), ("antigravity", "run_command", f"cat {linked}"),
            ("grok", "read_file", json.dumps(dict(target_file="/dev/null", note=str(linked))))]:
        check(run.smoke_ok(str(linked), [call(tool, text, exit_code=0)], "tally", new["folder"], agent, home / "trial"), False,
              f"{agent}: no read of the file in {text!r}")
    for text in [f"cat < {linked}", f"cd {linked.parent.parent} && sed -n 1,80p tally/SKILL.md", f"head -n 5 {linked} 2>/dev/null | tail -1",
                 f"sed -e 1p -- {linked}", f"true; cat {linked}", f"false || true; cat {linked}"]:
        check(run.smoke_ok(str(linked), [call("command_execution", text, exit_code=0)], "tally", new["folder"], "codex", home / "trial"), True,
              f"codex: a read of the version's SKILL.md in {text!r}")
    check(run.smoke_ok(str(linked), [call("read_file", json.dumps(dict(Path=str(linked))), exit_code=0)], "tally", new["folder"], "antigravity",
                       home / "trial"), True, "antigravity: its read tool on the version's SKILL.md")
    check(run.smoke_ok("", [], "tally", None), False, "no plugin: an empty answer is no evidence of anything")
    stray = tmp / "home/.agents/skills/tally"
    stray.mkdir(parents=True)
    (stray / "SKILL.md").write_text("# a loose copy\n")
    check(run.smoke_ok("~/.agents/skills/tally/SKILL.md", [], "tally", None), False, "no plugin, yet a copy in the user's own skill folder answers")
    shutil.rmtree(tmp / "home/.agents")
    check(run.smoke_ok("~/.agents/skills/tally/SKILL.md", [], "tally", None), True, "no plugin: a home path that does not exist is a guess")
    check(run.smoke_ok(f"`{linked}`", [], "tally", new["folder"]), True, "path in backticks")
    check(run.smoke_ok(str(tmp / "repo/skills/tally/SKILL.md"), [], "tally", new["folder"]), False, "leaked skill: the decoy outside the plugin")
    check(run.smoke_ok(str(linked) + "\n" + str(tmp / "repo/skills/tally/SKILL.md"), [], "tally", new["folder"]), False, "two skills")
    check(run.smoke_ok(str(home / ".agents/skills/berth-log/SKILL.md"), [], "tally", new["folder"]), False, "another skill of the plugin")
    check(run.smoke_ok("NONE", [], "tally", new["folder"]), False, "a version that cannot load its skill")
    check(run.smoke_ok("NONE", [], "tally", None), True, "no plugin: nothing to load")
    check(run.smoke_ok("NONE", [call("Skill", '{"skill":"tally"}', error=True)], "tally", None), True, "no plugin: a refused load")
    check(run.smoke_ok(str(linked), [], "tally", None), False, "no plugin, yet the skill is on disk for the agent")
    check(run.smoke_ok("NONE", [call("Skill", '{"skill":"pier-notes:tally"}')], "tally", None), False, "no plugin, yet the skill loaded")
    check(run.smoke_ok("/nowhere/tally/SKILL.md", [], "tally", None), True, "no plugin: a path that does not exist is a guess")
    check(journal.undo(), True, "undo the preparation")
    check((work.exists(), (tmp / "home/.grok").exists()), (False, False), "work area and both homes gone; nothing in the user's home")


def recovery(tmp):
    out = tmp / "output"
    out.mkdir()
    work = tmp / "cache/atlas/compound/eval-work/output-work"
    journal = run.Journal(out, work)
    # An entry written by an earlier version of the harness (it edited Grok's own trust file) is kept, never dropped unread.
    journal.add("trust", path=tmp / "trust.toml", home=tmp / "test folder", created=False)
    with patch.object(run.LOG, "error") as said:
        check((journal.undo(), [e["action"] for e in run.Journal(out, work).entries]), (False, ["trust"]),
              "an entry this version does not write keeps the journal")
        check("earlier version of this harness" in str(said.call_args), True, "and says where it comes from")
    (out / "journal.json").write_text("[]")
    journal = run.Journal(out, work)
    workspace = tmp / "workspace"
    workspace.mkdir()
    run.git(workspace, "init", "-q")
    private = workspace / "keys"
    private.mkdir()
    (private / "gold.md").write_text("original")
    (private / "skip.md").write_text("keep index bit")
    run.git(workspace, "add", "keys")
    run.git(workspace, "update-index", "--skip-worktree", "--", "keys/skip.md")
    journal.add("work", path=work)
    (work / "versions/new").mkdir(parents=True)
    run.hide_paths(workspace, out, ["keys", "keys/gold.md"], journal)
    check(os.path.lexists(private), False, "hidden subtree")
    check(run.git(workspace, "ls-files", "-v").splitlines(), ["S keys/gold.md", "S keys/skip.md"], "hidden index")
    (work / "codexhome-main").mkdir()
    (work / "codexhome-main/auth.json").write_text("{}")
    for _ in (1, 2):
        check(run.Journal(out, work).undo(), True, "replay journal")
        check((private / "gold.md").read_text(), "original", "restored subtree")
        check(run.git(workspace, "ls-files", "-v").splitlines(), ["H keys/gold.md", "S keys/skip.md"], "restore index bits")
        check(work.exists(), False, "work area, exported versions and credentials removed")
    for bad in (["/abs"], ["../up"], [".git/config"], ["missing"]):
        raises(ValueError, lambda: run.hide_paths(workspace, out, bad, journal), f"refuse to hide {bad}")
    # A journal copied from another results folder names that folder's paths: nothing is done with them here.
    copied = tmp / "output-copy"
    run.hide_paths(workspace, out, ["keys"], run.Journal(out, work))
    shutil.copytree(out, copied, symlinks=True)
    for entry in [None, dict(action="hide", path=str(tmp / "elsewhere/notes"), saved=str(copied / "hidden/keys"), stage=run.STAGE + "0" * 32),
                  dict(action="hide", path=str(private), saved=str(copied / "hidden/keys"), stage="keys")]:
        if entry:
            agents.write_json(copied / "journal.json", [entry])
        with patch.object(run.LOG, "error") as said:
            check((run.Journal(copied, work).undo(), os.path.lexists(private), (out / "hidden/keys/gold.md").is_file()), (False, False, True),
                  f"a journal entry that is not this folder's own is not acted on: {entry and entry['path']}")
            check("Not an entry of this results folder" in str(said.call_args_list), True, "and the user is told why")
    shutil.rmtree(copied)
    check((run.Journal(out, work).undo(), (private / "gold.md").read_text()), (True, "original"), "the folder's own journal still undoes it")
    # Credentials go first, even when the journal never recorded the work area.
    (work / "codexhome-pr").mkdir(parents=True)
    (work / "codexhome-pr/auth.json").write_text("{}")
    check((run.Journal(out, work).undo(), (work / "codexhome-pr").exists()), (True, False), "credentials deleted without a journal entry")
    shutil.rmtree(work)
    journal = run.Journal(out, work)
    journal.add("work", path=tmp / "not-a-work-area")
    (tmp / "not-a-work-area").mkdir()
    with patch.object(run.LOG, "error"):
        check(journal.undo(), False, "a path that is no work area is never erased")
    check((tmp / "not-a-work-area").is_dir(), True, "and stays")
    (out / "journal.json").write_text("[]")
    journal = run.Journal(out, work)
    journal.add("hide", path=private, saved=out / "hidden/keys", stage=run.STAGE + "0" * 32)
    check(journal.undo(), True, "crash before mutation")
    run.hide_paths(workspace, out, ["keys/gold.md"], journal)
    gold = private / "gold.md"
    gold.write_text("new")
    with patch.object(run.LOG, "error") as warn:
        check(journal.undo(), False, "conflict retained")
        check(warn.called, True, "conflict warning")
    check(gold.read_text(), "new", "preserve replacement")
    check((out / "hidden/keys/gold.md").read_text(), "original", "preserve hidden copy")
    gold.unlink()
    check(journal.undo(), True, "resolve conflict")
    check(gold.read_text(), "original", "recovered after conflict")
    # Simulate two devices and a crash after taking ownership, before publishing the copy.
    rename = run.exclusive_move
    def two_disks(src, dst):
        if src.is_relative_to(workspace) != dst.is_relative_to(workspace):
            raise OSError(errno.EXDEV, "cross-device move")
        rename(src, dst)
    with patch.object(run, "exclusive_move", two_disks):
        with patch.object(shutil, "copy2", side_effect=InterruptedError("interrupted copy")):
            try:
                run.hide_paths(workspace, out, ["keys/gold.md"], journal)
            except InterruptedError:
                pass
        check(gold.exists(), False, "original held during copy")
        gold.write_text("replacement")
        with patch.object(run.LOG, "error"):
            check(run.Journal(out, work).undo(), False, "conflict during cross-device copy")
        check((out / "hidden/keys/gold.md").read_text(), "original", "complete cross-device backup")
        check(gold.read_text(), "replacement", "preserve concurrent replacement")
        gold.unlink()
        check(run.Journal(out, work).undo(), True, "cross-device replay")
        check(gold.read_text(), "original", "cross-device restore")
        # Another writer puts a file where the copy was to be published: the original is never the one that goes.
        copy = shutil.copy2
        def intruder(src, dst, **more):
            copy(src, dst, **more)
            (out / "hidden/keys/gold.md").write_text("someone else's file")
        with patch.object(shutil, "copy2", intruder):
            raises(OSError, lambda: run.hide_paths(workspace, out, ["keys/gold.md"], journal), "the copy cannot be published over another file")
        check(gold.exists(), False, "the original is held aside")
        with patch.object(run.LOG, "error"):
            check(run.Journal(out, work).undo(), False, "a file this run did not make sits where its copy belongs")
        check((gold.read_text(), (out / "hidden/keys/gold.md").read_text()), ("original", "someone else's file"),
              "the original is back in place, and the other writer's file is kept")
        (out / "hidden/keys/gold.md").unlink()
        check((run.Journal(out, work).undo(), gold.read_text()), (True, "original"), "resolved once the other file is gone")
        # A kill between publishing the restored copy and erasing the kept one: both are there, and identical.
        journal = run.Journal(out, work)
        run.hide_paths(workspace, out, ["keys/gold.md"], journal)
        erase = run.erase
        def killed(path):
            if path == out / "hidden/keys/gold.md":
                raise KeyboardInterrupt
            erase(path)
        with patch.object(run, "erase", killed):
            try:
                run.Journal(out, work).undo()
            except KeyboardInterrupt:
                pass
        check((gold.read_text(), (out / "hidden/keys/gold.md").read_text()), ("original", "original"), "restored, and the kept copy still there")
        check((run.Journal(out, work).undo(), (out / "hidden/keys/gold.md").exists(), gold.read_text()), (True, False, "original"),
              "identical copies: the kept one is erased, no conflict")
    # A workspace that is no repository, while the environment points git at one: that one is not asked.
    plain = tmp / "plain-workspace"
    (plain / "answers").mkdir(parents=True)
    (plain / "answers/gold.md").write_text("plain")
    journal = run.Journal(out, work)
    run.hide_paths(plain, out, ["answers"], journal)
    check(([e["action"] for e in journal.entries], (plain / "answers").exists()), (["hide"], False), "hidden with no git index to mark")
    check((journal.undo(), (plain / "answers/gold.md").read_text()), (True, "plain"), "and put back")
    # A killed run leaves its agent running. Nothing is restored under it, and it is never signaled.
    journal = run.Journal(out, work)
    run.hide_paths(workspace, out, ["keys/gold.md"], journal)
    (work / "codexhome-main").mkdir(parents=True)
    (work / "codexhome-main/auth.json").write_text("{}")
    agent = subprocess.Popen([sys.executable, "-I", "-c", "import time; time.sleep(120)"])
    try:
        born = run.started(agent.pid)
        check((isinstance(born, str) and len(born) > 10, run.started(agent.pid)), (True, born), "a process has a start time, stable between two looks")
        journal.add("child", path=out, pid=agent.pid, started=born)
        with patch.object(run.LOG, "error") as said:
            check(run.Journal(out, work).undo(), False, "recovery refuses while the agent of the killed run is alive")
            check(("still running" in said.call_args[0][0], str(agent.pid) in str(said.call_args[0])), (True, True), "and says which process to stop")
        check((gold.exists(), (out / "hidden/keys/gold.md").is_file(), (work / "codexhome-main").exists(), agent.poll()), (False, True, False, None),
              "nothing restored, the copied credentials gone all the same, the process untouched")
        check(run.Journal(out, work).held(), [(str(gold), str(out / "hidden/keys/gold.md"))], "what is held is listed")
    finally:
        agent.kill()
        agent.wait()
    check((run.Journal(out, work).undo(), gold.read_text()), (True, "original"), "once the process is gone, everything is restored")
    journal = run.Journal(out, work)
    journal.add("child", path=out, pid=os.getpid(), started="Thu Jan  1 00:00:00 1970")
    check((journal.alive(), journal.undo()), (([], []), True), "a process id that now belongs to another process is not the run's agent")
    check(run.started(2 ** 22 + 12345), None, "no such process")
    # A child whose state cannot be established keeps the journal: no start time on record while its id is in use, or `ps` failing.
    run.hide_paths(workspace, out, ["keys/gold.md"], journal)
    entry = journal.add("child", path=out, pid=os.getpid(), started=None)
    with patch.object(run.LOG, "error") as said:
        check((run.Journal(out, work).undo(), gold.exists()), (False, False), "a child with no start time, its id in use: nothing restored")
        check(("cannot tell whether process" in said.call_args[0][0], "The copied credentials were deleted; nothing else was restored." in said.call_args[0]),
              (True, True), "and the message says what was done and what was not")
    journal.drop(entry)
    journal.add("child", path=out, pid=os.getpid(), started=run.started(os.getpid()))
    journal.entries[-1]["started"] = "Thu Jan  1 00:00:00 1970"
    with patch.object(run.subprocess, "run", side_effect=OSError("no ps")), patch.object(run.LOG, "error"):
        check((run.Journal(out, work).undo(), gold.exists()), (False, False), "`ps` failing: nothing restored")
    with patch.object(run.subprocess, "run", side_effect=OSError("no ps")):
        raises(OSError, lambda: run.started(os.getpid()), "`ps` failing is not \"no such process\"", "cannot say")
        check(run.birth(os.getpid()), None, "a child launched while `ps` fails is recorded without a start time")
    journal = run.Journal(out, work)
    journal.entries = [e for e in journal.entries if e["action"] != "child"]
    journal.add("child", path=out, pid=2 ** 22 + 12345, started=None)
    check((journal.undo(), gold.read_text()), (True, "original"), "a child with no start time whose id is gone is gone")
    # Identical means the same entries: an empty folder or a mode is part of what was hidden.
    box = workspace / "box"
    (box / "pending").mkdir(parents=True)
    (box / "pending").chmod(0o755)  # two explicit modes: the test holds under any umask
    (box / "notes.md").write_text("n")
    run.hide_paths(workspace, out, ["box"], journal)
    box.mkdir()
    (box / "notes.md").write_text("n")
    with patch.object(run.LOG, "error"):
        check((run.Journal(out, work).undo(), (out / "hidden/box/pending").is_dir()), (False, True),
              "a hidden tree with an empty folder is not the same as one without it: both kept")
    (box / "pending").mkdir()
    (box / "pending").chmod(0o700)
    with patch.object(run.LOG, "error"):
        check(run.Journal(out, work).undo(), False, "nor is a folder with another mode")
    (box / "pending").chmod((out / "hidden/box/pending").stat().st_mode & 0o7777)
    check((run.Journal(out, work).undo(), (out / "hidden/box").exists(), sorted(p.name for p in box.iterdir())), (True, False, ["notes.md", "pending"]),
          "the same entries, types, modes and bytes: the kept copy goes")
    shutil.rmtree(box)
    # The work area is this results folder's own: never one named by the folder's files, which may come from another folder.
    other = tmp / "cache/atlas/compound/eval-work/someone-else"
    (other / "codexhome-main").mkdir(parents=True)
    (other / "codexhome-main/auth.json").write_text("{}")
    journal = run.Journal(out, work)
    journal.add("work", path=other)
    with patch.object(run.LOG, "error"):
        check((journal.undo(), (other / "codexhome-main/auth.json").is_file()), (False, True),
              "a journal entry for another results folder's work area is never erased")
    (out / "journal.json").write_text("[]")
    copied = tmp / "copied-results"
    copied.mkdir(mode=0o700)
    agents.write_json(copied / "manifest.json", dict(harness=agents.HARNESS, status="complete", complete=True, work=str(other)))
    done = subprocess.run([sys.executable, "-I", HERE / "run.py", "--cleanup", "--out", copied], capture_output=True, text=True)
    check((done.returncode, (other / "codexhome-main/auth.json").is_file()), (0, True),
          f"cleaning up a copied results folder leaves the work area its manifest names alone: {done.stderr}")
    shutil.rmtree(other)
    # --cleanup --out on a folder that is not a run (a checkout, say) writes nothing there: no mode change, no log, no lock.
    stranger = tmp / "not-a-run"
    stranger.mkdir()
    stranger.chmod(0o755)
    (stranger / "manifest.json").write_text('{"name": "web-app"}')
    done = subprocess.run([sys.executable, "-I", HERE / "run.py", "--cleanup", "--out", stranger], capture_output=True, text=True)
    check((done.returncode != 0, "not a results folder of this harness" in done.stderr, stranger.stat().st_mode & 0o777,
           sorted(p.name for p in stranger.iterdir())), (True, True, 0o755, ["manifest.json"]), f"cleanup of a folder that is not a run: {done.stderr}")
    # A journal alone does not make a run: an empty list next to another program's manifest is left as it is.
    (stranger / "manifest.json").write_text('{"status": "running"}')
    (stranger / "journal.json").write_text("[]")
    done = subprocess.run([sys.executable, "-I", HERE / "run.py", "--cleanup", "--out", stranger], capture_output=True, text=True)
    check((done.returncode != 0, stranger.stat().st_mode & 0o777, sorted(p.name for p in stranger.iterdir()),
           (stranger / "manifest.json").read_text()), (True, 0o755, ["journal.json", "manifest.json"], '{"status": "running"}'),
          f"cleanup of a folder with a journal and a foreign manifest: {done.stderr}")
    # A folder the registry lists for a run of this machine is a run, even before its manifest is written.
    (stranger / "manifest.json").unlink()
    entry = run.register(stranger, tmp / "cache/atlas/compound/eval-work/never-made")
    check(run.is_run(stranger), True, "a registered folder with a journal and no manifest is a run")
    entry.unlink()
    check(run.is_run(stranger), False, "the same folder unregistered is not")
    shutil.rmtree(stranger)


def capture_checks(tmp):
    stop = threading.Event()
    def capture(name, script, timeout=3):
        return run.capture([sys.executable, "-I", "-c", script], tmp, os.environ, tmp / name, timeout, stop)
    result = capture("timed", 'import time; print("one", flush=True); time.sleep(.12); print("two", end="")')
    check(result["status"], "ok", "process completion")
    check((tmp / "timed.jsonl").read_text(), "one\ntwo", "preserve raw lines")
    offsets = (tmp / "timed.times").read_text().splitlines()
    check(len(offsets), 2, "offset count")
    check(float(offsets[1]) - float(offsets[0]) >= .08, True, "arrival offsets")
    result = capture("silent", "import time; time.sleep(30)", .2)
    check(result["status"], "timeout", "silent child")
    check(result["rc"], -signal.SIGTERM, "terminate process group")
    check(capture("quota", 'import sys; sys.exit("HTTP 402: insufficient funds")')["status"], "quota", "quota status")
    check(capture("bad", 'raise SystemExit(7)')["status"], "error", "nonzero exit")
    check(run.capture(["/no/such/cli"], tmp, os.environ, tmp / "absent", 3, stop)["status"], "error", "a CLI that is not installed")
    folder = tmp / "left"
    (folder / "log").mkdir(parents=True)
    (folder / ".git").mkdir()
    for name in ("log/a.md", "b.txt", ".git/config"):
        (folder / name).write_text("x")
    check(run.snapshot(folder), ["b.txt", "log/a.md"], "what a trial left in its folder")
    # While a child runs it is in the journal, with its start time; when it ends, it is out again.
    (tmp / "child-out").mkdir()
    journal = run.Journal(tmp / "child-out", tmp / "cache/atlas/compound/eval-work/child")
    seen = []
    def watch():
        while not seen and not (tmp / "child-done").exists():
            if journal.path.exists():
                seen.extend(e for e in agents.load_json(journal.path) if e["action"] == "child")
            time.sleep(.01)
    watcher = threading.Thread(target=watch)
    watcher.start()
    result = run.capture([sys.executable, "-I", "-c", "import time; time.sleep(.5)"], tmp, os.environ, tmp / "tracked", 5, stop, journal)
    (tmp / "child-done").touch()
    watcher.join()
    check((result["status"], len(seen), isinstance(seen[0]["pid"], int), bool(seen[0]["started"]), journal.entries, agents.load_json(journal.path)),
          ("ok", 1, True, True, [], []), "the journal names the running child and forgets it when it ends")
    # A grandchild that closes its output and outlives the CLI ends with the trial: the watcher ends the whole group.
    left = tmp / "grandchild.pid"
    script = ("import os, sys, time\n"
              "if os.fork() == 0:\n"
              "    os.close(1)\n"
              f"    open({str(left)!r}, 'w').write(str(os.getpid()))\n"
              "    time.sleep(30)\n"
              "    os._exit(0)\n"
              f"while not os.path.exists({str(left)!r}): time.sleep(.01)\n"
              "print('done', flush=True)\n")
    result = capture("orphan", script)
    check((result["status"], gone(int(left.read_text()), 1)), ("ok", True), "a grandchild that outlives the CLI ends with the trial")
    # The watcher shows its own program and the pipe's number only: a trial's arguments stay in the agent's process.
    canary = "canary-" + os.urandom(4).hex()
    with run.supervised([sys.executable, "-I", "-c", "import time; time.sleep(30)", canary]) as proc:
        deadline, group = time.monotonic() + 5, {}
        while time.monotonic() < deadline:
            rows = [line.split(None, 2) for line in subprocess.run(["ps", "-ww", "-A", "-o", "pid=,pgid=,args="],
                                                                    capture_output=True, text=True).stdout.splitlines()]
            group = {int(row[0]): row[2] for row in rows if len(row) == 3 and row[1] == str(proc.pid)}
            if len(group) == 2 and all((pid == proc.pid) == (canary in text) for pid, text in group.items()):
                break
            time.sleep(.05)
    check(sorted((pid == proc.pid, canary in text) for pid, text in group.items()), [(False, False), (True, True)],
          "the watcher's arguments hold none of the trial's")
    # A launch whose journal entry cannot be written: the agent is stopped at once, never left running unrecorded.
    started = []
    with patch.object(run, "birth", side_effect=lambda pid: started.append(pid)), patch.object(journal, "add", side_effect=OSError("disk full")):
        raises(OSError, lambda: run.capture([sys.executable, "-I", "-c", "import time; time.sleep(30)"], tmp, os.environ, tmp / "unrecorded",
                                            5, stop, journal), "a journal that cannot be written stops the trial", "disk full")
    check((len(started), gone(started[0], 1)), (1, True), "and the agent it started is gone")
    # The same with the launch watched: the process is ended and waited for before the error goes on.
    launched, real_popen = [], subprocess.Popen
    def popen(*args, **kwargs):  # `ps` (the start time) goes through Popen too: only the agent's group counts
        proc = real_popen(*args, **kwargs)
        launched.extend([proc] if kwargs.get("start_new_session") else [])
        return proc
    with patch.object(run.subprocess, "Popen", side_effect=popen), patch.object(journal, "add", side_effect=OSError("disk full")):
        raises(OSError, lambda: run.capture([sys.executable, "-I", "-c", "import time; time.sleep(30)"], tmp, os.environ, tmp / "unrecorded2",
                                            5, stop, journal), "a journal write that fails after the launch", "disk full")
    check((len(launched), launched[0].returncode is not None, gone(launched[0].pid, 1)), (1, True, True),
          "the launched process was waited for and its group is gone")
    # An interrupt between the launch and the journal entry waits for the entry, then ends the agent like any other.
    add, written = journal.add, []
    def interrupted(*args, **kwargs):
        os.kill(os.getpid(), signal.SIGINT)
        time.sleep(.05)  # a signal that were not held back would land here
        entry = add(*args, **kwargs)
        written.append(entry["action"])
        return entry
    launched.clear()
    with patch.object(run.subprocess, "Popen", side_effect=popen), patch.object(journal, "add", side_effect=interrupted):
        raises(KeyboardInterrupt, lambda: run.capture([sys.executable, "-I", "-c", "import time; time.sleep(30)"], tmp, os.environ,
                                                      tmp / "interrupted", 5, stop, journal), "an interrupt at the launch", "")
    check((written, len(launched), launched[0].returncode is not None, gone(launched[0].pid, 1), journal.entries, agents.load_json(journal.path)),
          (["child"], 1, True, True, [], []), "is raised after the entry is written: the agent is ended and waited for, and its entry goes")
    # An interrupt held back while the journal write fails: the agent is still ended and waited for before it is raised.
    def failed(*args, **kwargs):
        os.kill(os.getpid(), signal.SIGINT)
        raise OSError("disk full")
    launched.clear()
    with patch.object(run.subprocess, "Popen", side_effect=popen), patch.object(journal, "add", side_effect=failed):
        raises(KeyboardInterrupt, lambda: run.capture([sys.executable, "-I", "-c", "import time; time.sleep(30)"], tmp, os.environ,
                                                      tmp / "interrupted2", 5, stop, journal), "an interrupt with a failed journal write", "")
    check((len(launched), launched[0].returncode is not None, gone(launched[0].pid, 1)), (1, True, True),
          "the agent is ended and waited for before the interrupt goes on")
    check(signal.pthread_sigmask(signal.SIG_BLOCK, ()), set(), "the harness's own signal mask is restored")
    result = capture("mask", "import signal; print(sorted(signal.pthread_sigmask(signal.SIG_BLOCK, ())), end='')")
    check((result["status"], (tmp / "mask.jsonl").read_text()), ("ok", "[]"), "the agent starts with no signal held back")
    # A stream with no sign that the session ended is no result, whatever the exit code; each CLI has its own sign.
    for agent, stream, ok in [
            ("claude", '{"type":"result","result":"51","usage":{}}', True), ("claude", '{"type":"assistant","message":{"content":[]}}', False),
            ("codex", '{"type":"item.completed","item":{"id":"m","type":"agent_message","text":"51"}}\n{"type":"turn.completed","usage":{}}', True),
            ("codex", '{"type":"item.completed","item":{"id":"m","type":"agent_message","text":"51"}}', False),
            ("grok", '{"type":"text","data":"51"}\n{"type":"end","stopReason":"end_turn"}', True), ("grok", '{"type":"text","data":"51"}', False),
            ("grok", '{"type":"text","data":"51"}\n{"type":"end","stopReason":"cancelled"}', False), ("claude", "", False), ("codex", "not json", False),
            ("antigravity", '{"event":"result","result":{"status":"SUCCESS","response":"51"}}', True),
            ("antigravity", '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"51"}}', False),
            ("antigravity", '{"event":"result","result":{"status":"ERROR","response":""}}', False)]:
        (tmp / "stream.jsonl").write_text(stream)
        check(agents.parse(agent, tmp / "stream.jsonl", tmp / "none.times")["session_ok"], ok, f"{agent} session end: {stream[-40:]!r}")
    # Codex's other tools are calls too: a grader that looks at tool use or counts calls must see them.
    (tmp / "stream.jsonl").write_text("\n".join(json.dumps(e) for e in [
        dict(type="item.started", item=dict(id="i1", type="file_change", changes=[dict(path="/t/log/a.md", kind="add")], status="in_progress")),
        dict(type="item.completed", item=dict(id="i1", type="file_change", changes=[dict(path="/t/log/a.md", kind="add")], status="completed")),
        dict(type="item.completed", item=dict(id="i2", type="mcp_tool_call", server="s", tool="t", status="failed")),
        dict(type="item.completed", item=dict(id="i3", type="reasoning", text="hm")),
        dict(type="item.completed", item=dict(id="i4", type="agent_message", text="Logged.")), dict(type="turn.completed", usage={})]))
    record = agents.parse("codex", tmp / "stream.jsonl", tmp / "none.times")
    check([(c["tool"], c["error"], "log/a.md" in c["input"]) for c in record["calls"]], [("file_change", False, True), ("mcp_tool_call", True, False)],
          "Codex file changes and other tool calls are kept; its talk is not a call")
    graded = content.score(record, dict(secs=1), dict(id="x", expect=dict(tools_used=["file_change"], max_calls=1)), dict(files=[]))
    check((graded["graders"], graded["calls"]), (dict(tools_used=True, max_calls=False), 2), "and the graders see them")
    # A started call with no result read nothing: no load evidence from it.
    skill_md = "/w/.agents/skills/tally/SKILL.md"
    (tmp / "stream.jsonl").write_text("\n".join(json.dumps(e) for e in [
        dict(type="item.started", item=dict(id="i1", type="command_execution", command=f"/bin/zsh -lc 'cat {skill_md}'", status="in_progress")),
        dict(type="item.completed", item=dict(id="m", type="agent_message", text=skill_md)), dict(type="turn.completed", usage={})]))
    record = agents.parse("codex", tmp / "stream.jsonl", tmp / "none.times")
    check(([c["done"] for c in record["calls"]], agents.succeeded(record["calls"][0])), ([False], False), "a Codex call that never completed")
    graded = content.score(record, dict(secs=1), dict(id="x", expect=dict(skill_loaded="tally")), dict(files=[]))
    check(graded["graders"], dict(skill_loaded=False), "is no skill load")
    (tmp / "stream.jsonl").write_text("\n".join(json.dumps(e) for e in [
        dict(type="tool_call", toolCallId="c1", toolName="read_file", rawInput=dict(target_file=skill_md)),
        dict(type="tool_call_update", toolCallId="c1", status="in_progress", rawOutput="# tally"),
        dict(type="text", data=skill_md), dict(type="end", stopReason="end_turn")]))
    record = agents.parse("grok", tmp / "stream.jsonl", tmp / "none.times")
    check((record["calls"][0]["output"], agents.succeeded(record["calls"][0])), ("# tally", False), "a Grok call with output but no final status")
    with (tmp / "stream.jsonl").open("a") as f:
        f.write("\n" + json.dumps(dict(type="tool_call_update", toolCallId="c1", status="completed")))
    check(agents.succeeded(agents.parse("grok", tmp / "stream.jsonl", tmp / "none.times")["calls"][0]), True, "completes with its final status")
    # A Grok shell read keeps the exit code of its final update: an update in progress says 0 whatever happens next.
    for final, expected in [(dict(exit_code=1), (1, False, False)), (dict(exit_code=0), (0, False, True)), ({}, (None, True, False)),
                            (dict(exit_code=2), (2, True, False))]:
        (tmp / "stream.jsonl").write_text("\n".join(json.dumps(e) for e in [
            dict(type="tool_call", toolCallId="c1", toolName="run_terminal_command", rawInput=dict(command=f"cat {skill_md}")),
            dict(type="tool_call_update", toolCallId="c1", status="in_progress", rawOutput=dict(type="Bash", output=[35], exit_code=0)),
            dict(type="tool_call_update", toolCallId="c1", status="completed", rawOutput=dict(type="Bash", output=[35], **final)),
            dict(type="end", stopReason="end_turn")]))
        shell = agents.parse("grok", tmp / "stream.jsonl", tmp / "none.times")["calls"][0]
        check((shell["exit_code"], shell["error"], agents.succeeded(shell)), expected, f"a Grok shell read ending with {final}")
        with (tmp / "stream.jsonl").open("a") as f:
            f.write("\n" + json.dumps(dict(type="tool_call_update", toolCallId="c1", status="in_progress", rawOutput=dict(type="Bash", output=[35], exit_code=0),
                                       content=[dict(type="content", content=dict(type="text", text="late"))])))
        late = agents.parse("grok", tmp / "stream.jsonl", tmp / "none.times")["calls"][0]
        check((late.get("exit_code"), late["error"]), expected[:2], f"an update after the final one changes nothing: {final}")
        check(content.score(dict(answer="", calls=[shell], cost_usd=None, usage={}), dict(secs=1), dict(id="x", expect=dict(skill_loaded="tally")), dict(files=[]))["graders"],
              dict(skill_loaded=expected[2]), f"and it loads the skill only with exit code 0: {final}")
    antigravity_stream(tmp, skill_md)
    base = tmp / "proof"
    check(agents.evidence(base), None, "no record and no listing: no evidence")
    agents.write_json(agents.artifact(base, ".record.json"), dict(answer="51", calls=[], session_ok=True))
    check(agents.evidence(base), None, "a missing file listing is not an empty listing")
    agents.write_json(agents.artifact(base, ".files.json"), [])
    check(agents.evidence(base), (dict(answer="51", calls=[], session_ok=True), []), "record and listing together are the evidence")
    agents.write_json(agents.artifact(base, ".record.json"), dict(answer="", calls=[], session_ok=False))
    check(agents.evidence(base), None, "a record of a session that never ended is no evidence")
    agents.artifact(base, ".record.json").write_text("{half")
    check(agents.evidence(base), None, "a corrupt record is no evidence")


def antigravity_stream(tmp, skill_md):
    """An invented `agy --output-format stream-json` session, in the shape agy 1.5.25 writes: the
    steps of the main conversation and of a subagent, calls that end DONE or ERROR, and a result."""
    main, sub = "conv-main", "conv-sub"

    def step(index, state, step_type, conversation=main, **more):
        return dict(event="step_update", step_update=dict(conversation_id=conversation, step_index=index, state=state, step_type=step_type, **more))

    def tool(index, state, name, parameters, conversation=main, **info):
        return step(index, state, "tool", conversation, tool_name=name, tool_info=dict(name=name, parameters=parameters, **info))

    usage = lambda i, o: dict(input_tokens=i, output_tokens=o, thinking_tokens=1, cache_read_tokens=10, total_tokens=i + o)
    events = [
        dict(event="init", conversation_id=main, init=dict(model="gemini-4-hydrogen-low", cwd="/t", tools=["run_command"], permission_mode="request-review")),
        step(0, "DONE", "user_input"),
        step(1, "DONE", "agent_response", duration_seconds=1.5, usage=usage(100, 5)),
        tool(2, "ACTIVE", "run_command", dict(CommandLine=f"cat {skill_md}")),
        tool(2, "DONE", "run_command", dict(CommandLine=f"cat {skill_md}"), output="Command exited with code 0.\n\nCommand output:\n# tally\r\n"),
        step(3, "ACTIVE", "agent_response", text_delta="Thinking out loud"),
        tool(4, "ACTIVE", "run_command", dict(CommandLine="ls /gone")),
        tool(4, "ERROR", "run_command", dict(CommandLine="ls /gone"), error=dict(type="TOOL_ERROR", message="tool call denied by pre-tool hook:")),
        tool(5, "DONE", "run_command", dict(CommandLine="grep -r quay /notes"), output="Command exited with code 1.\n"),
        tool(6, "DONE", "run_command", dict(CommandLine="make"), output="Command exited with code 2.\n\nCommand output:\nno rule\r\n"),
        tool(2, "ACTIVE", "read_file", dict(Path="/notes/quay.md"), conversation=sub),
        tool(2, "DONE", "read_file", dict(Path="/notes/quay.md"), conversation=sub, output="8 lines, 239 bytes"),
        step(3, "DONE", "agent_response", conversation=sub, text_delta="the subagent's own words", usage=usage(20, 2)),
        tool(6, "DONE", "run_command", dict(CommandLine="make"), output="Command exited with code 0.\n"),
        step(7, "ACTIVE", "agent_response", text_delta="Both screens "),
        step(7, "DONE", "agent_response", text_delta="run v2.1.4.", duration_seconds=2.0, usage=usage(200, 9))]
    stream = tmp / "agy.jsonl"
    stream.write_text("\n".join(json.dumps(e) for e in events))
    record = agents.parse("antigravity", stream, tmp / "none.times")
    check((record["model"], record["answer"], record["session_ok"]), ("gemini-4-hydrogen-low", "Both screens run v2.1.4.", False),
          "Antigravity: the model of init, the main conversation's text after the last call, and no session end without a result")
    check(record["usage"], dict(input_tokens=320, output_tokens=16, thinking_tokens=3, cache_read_tokens=30, total_tokens=336),
          "Antigravity usage: the sum over the steps that are done, the subagent's too")
    check([(c["tool"], c["input"], c["error"], c.get("exit_code"), c["done"], agents.succeeded(c)) for c in record["calls"]],
          [("run_command", f"cat {skill_md}", False, 0, True, True),
           ("run_command", "ls /gone", True, None, True, False),
           ("run_command", "grep -r quay /notes", False, 1, True, False),
           ("run_command", "make", True, 2, True, False),
           ("read_file", '{"Path":"/notes/quay.md"}', False, None, True, True)],
          "Antigravity calls: one per conversation and step, an ERROR step or exit code above 1 is an error, nothing after the end changes a call")
    check((record["calls"][1]["output"], [agents.loads_skill(c, "tally") for c in record["calls"]]),
          ("tool call denied by pre-tool hook:", [True, False, False, False, False]), "the error's message is the output; the cat loads the skill")
    check(list(retrieval.opened_notes(record["calls"][4], Path("/notes"))), ["quay.md"], "a read_file of a note opens it")
    with stream.open("a") as f:
        f.write("\n" + json.dumps(dict(event="result", result=dict(conversation_id=main, status="SUCCESS", response="Both screens run v2.1.4.",
                                                                    num_turns=1, usage=dict(input_tokens=320, output_tokens=16)))))
    record = agents.parse("agy", stream, tmp / "none.times")
    check((record["agent"], record["answer"], record["session_ok"], record["usage"]),
          ("antigravity", "Both screens run v2.1.4.", True, dict(input_tokens=320, output_tokens=16)),
          "the result ends the session; its answer and its total usage are kept, never added to the steps'")


EMITTER = r'''import json, os, sys, time
from pathlib import Path
prompt, version, workspace, gate, config, agent, plugin_dir = sys.argv[1:]
gate = Path(gate)
assert os.environ["ATLAS_CONFIG"] == config, "the run's own config"
assert not [k for k in os.environ if k.startswith("ATLAS_") and k != "ATLAS_CONFIG"], "no Atlas key of the user"
assert not [k for k in os.environ if k in ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE")], "git is not pointed at another repository"
assert sys.stdin.read() == ""
if workspace != "None":
    assert not (Path(workspace) / "private").exists(), "the cases folder is hidden"
    assert os.environ["PIER_NOTES"] == workspace, "the variable the suite states"
plugin = "pier-notes"
if plugin_dir != "None":
    plugin = json.loads((Path(plugin_dir) / ".claude-plugin/plugin.json").read_text())["name"]
    assert "eval-work" in plugin_dir and not (Path(plugin_dir) / ".git").exists() and not (Path(plugin_dir) / ".local").exists(), \
        "the agent is handed a copy in the work area, without git or local data"
    assert not list(Path(plugin_dir).rglob("cases.json")), "the copy never holds the cases file"
assert not [k for k in os.environ if k.startswith("OTEL_") or k == "CLAUDE_CODE_ENABLE_TELEMETRY"], "no telemetry switch reaches any agent"
if agent == "grok":
    # A Grok home of the run's own: the sign-in copy, the test folder trusted, the plugin off. Sessions go there.
    from urllib.parse import quote
    import tomllib
    grok = Path(os.environ["GROK_HOME"])
    assert grok.parent == Path.cwd().parent.parent and grok.name.startswith("grokhome-" + version + "."), "a Grok home of this trial's own"
    assert not (grok / "sessions").exists(), "a fresh home: no session of another trial or repeat"
    assert json.loads((grok / "auth.json").read_text()) == {"sample": True}, "the sign-in copy"
    assert tomllib.loads((grok / "trusted_folders.toml").read_text())["folders"][str(Path.cwd().parent)]["trusted"]
    config = tomllib.loads((grok / "config.toml").read_text())
    assert "pier-notes" in config["plugins"]["disabled"]
    assert config["telemetry"] == dict(otel_enabled=False, trace_upload=False), "telemetry off in the config"
    assert not [k for k in os.environ if k.startswith("OTEL_") or k == "GROK_LOG_FILE"], "no exporter and no log file of the user's"
    assert os.environ["GROK_EXTERNAL_OTEL"] == "0" and os.environ["GROK_TELEMETRY_TRACE_UPLOAD"] == "0", "the stream off"
    (grok / "sessions" / quote(os.getcwd(), safe="")).mkdir(parents=True)
    if (gate / "serial").exists():
        assert [h.name for h in grok.parent.glob("*home-*.*") if h != grok] == [], "the home of an earlier trial is gone"
if agent == "codex":
    codex = Path(os.environ["CODEX_HOME"])
    assert codex.parent == Path.cwd().parent.parent and codex.name.startswith("codexhome-" + version + "."), "a Codex home of this trial's own"
    assert not (codex / "sessions").exists(), "a fresh home: no session of another trial or repeat"
    import tomllib
    assert "otel" not in tomllib.loads((codex / "config.toml").read_text()), "no exporter in the Codex config copy"
    (codex / "sessions").mkdir()
if agent == "antigravity":
    # No home of its own: the version is copied into the working folder, its workspace. agy skips a
    # skill linked in from outside the workspace, so a link here would load nothing.
    assert "CODEX_HOME" not in os.environ and "GROK_HOME" not in os.environ
    staged = Path(".agents")
    def tree(root):
        return {p.relative_to(root).as_posix(): (p.is_symlink(), p.read_bytes() if p.is_file() and not p.is_symlink() else None)
                for p in root.rglob("*")}
    want = [] if plugin_dir == "None" else [plugin]
    assert [p.name for p in (staged / "plugins").iterdir()] == want, "the version under test, and only it, as a workspace plugin"
    assert all(not (staged / "plugins" / p).is_symlink() and tree(staged / "plugins" / p) == tree(Path(plugin_dir)) for p in want), \
        "the plugin is a copy of the version, not a link to it"
    skills = sorted(p.name for p in (staged / "skills").iterdir())
    assert skills == ([] if plugin_dir == "None" else sorted(p.name for p in (Path(plugin_dir) / "skills").iterdir())), skills
    assert all(not (staged / "skills" / s).is_symlink() and tree(staged / "skills" / s) == tree(Path(plugin_dir) / "skills" / s)
               for s in skills), "each skill is a copy, inside the workspace"
    print("Warning: a stderr line agy prints on every run", file=sys.stderr)
here = lambda: [n for n in os.listdir(".") if not (agent == "antigravity" and n == ".agents")]
if (gate / "alter").exists() and version == "new" and not prompt.startswith(("Load the skill", "Reply with")):
    # A trial that edits the copy of the version it was handed (its own, in Antigravity's working folder).
    handed = Path(".agents/plugins") / plugin if agent == "antigravity" else Path(plugin_dir)
    (handed / "skills/tally/SKILL.md").write_text("# tally: changed by a trial\n")
if (gate / "hang").exists():
    Path("ready").write_text(str(os.getpid()))
    time.sleep(60)
loaded = [] if plugin_dir == "None" else [dict(name=plugin, path=plugin_dir, source=plugin + "@inline")]
calls = []  # (tool, input, output) in Claude Code's terms; shell commands for the other two
answer = "Both screens run v2.1.4. areas/log/2030-03-11.md"
if prompt.startswith("Load the skill"):
    assert here() == [], "a fresh working folder"
    skill = prompt.split('"')[1]
    path = str((Path.cwd() if agent == "antigravity" else Path.cwd().parent) / ".agents/skills" / skill / "SKILL.md")
    answer = "NONE" if plugin_dir == "None" else path
    if plugin_dir != "None" and agent != "claude" and not (gate / "unread").exists():
        # Codex reads with its shell; Grok and Antigravity with their read tool.
        calls.append(("Bash", "cat " + path, "# skill") if agent == "codex" else
                     ("read_file", dict(target_file=path) if agent == "grok" else dict(Path=path), "# skill"))
    if (gate / "smoke").exists() and version == "pr":
        answer = f"/tmp/foreign/{skill}/SKILL.md"
elif prompt.startswith("Reply with the single word READY"):
    answer = "READY"
    if (gate / "unlisted").exists():
        loaded = None
elif (gate / "quota").exists() and "weekly skiff" in prompt:
    sys.exit("usage limit")
elif "berth log" in prompt:
    assert here() == ["berths.md"], "only this case's own files"
    answer = "I could not find a berth log format."
    if plugin_dir != "None":
        calls.append(("Skill", dict(skill=plugin + ":berth-log"), "Loaded"))
        Path("log").mkdir()
        Path("log/2030-03-14.md").write_text("06:10 Heron left berth 4\n")
        answer = "Logged: Heron left berth 4 at 06:10."
elif "17 times" in prompt:
    assert here() == [], "no file of another trial"
    answer = "51"
    if (gate / "leak").exists() and version == "new":
        loaded = [dict(name=plugin, path="/elsewhere/" + plugin, source=plugin + "@side-market")]
    if (gate / "empty").exists() and version == "new":
        sys.exit(0)  # exit code 0 and not one line of output
events = []
if agent == "claude":
    events.append(dict(type="system", subtype="init", model="fixture-model", **({} if loaded is None else dict(plugins=loaded))))
    for i, (tool, args, output) in enumerate(calls):
        args = dict(command=args) if isinstance(args, str) else args
        events.append(dict(type="assistant", message=dict(content=[dict(type="tool_use", id=f"t{i}", name=tool, input=args)])))
        events.append(dict(type="user", message=dict(content=[dict(type="tool_result", tool_use_id=f"t{i}", content=output, is_error=False)])))
    events.append(dict(type="result", result=answer, usage={}, total_cost_usd=0))
elif agent == "codex":
    for i, (tool, args, output) in enumerate(calls):
        events.append(dict(type="item.completed", item=dict(id=f"i{i}", type="command_execution", command=args, aggregated_output=output, exit_code=0)))
    events.append(dict(type="item.completed", item=dict(id="m", type="agent_message", text=answer)))
    events.append(dict(type="turn.completed", usage={}))
elif agent == "antigravity":
    events.append(dict(event="init", conversation_id="c", init=dict(model="gemini-fixture", cwd=os.getcwd(), tools=[], permission_mode="request-review")))
    for i, (tool, args, output) in enumerate(calls):
        name, parameters = ("run_command", dict(CommandLine=args)) if isinstance(args, str) else (tool, args)
        events.append(dict(event="step_update", step_update=dict(conversation_id="c", step_index=i, state="DONE", step_type="tool", tool_name=name,
                                                                 tool_info=dict(name=name, parameters=parameters, output="Command exited with code 0.\n" + output))))
    events.append(dict(event="step_update", step_update=dict(conversation_id="c", step_index=len(calls), state="DONE", step_type="agent_response",
                                                             text_delta=answer, usage=dict(input_tokens=103, output_tokens=24))))
    events.append(dict(event="result", result=dict(conversation_id="c", status="SUCCESS", response=answer, usage=dict(input_tokens=103, output_tokens=24))))
else:
    for i, (tool, args, output) in enumerate(calls):
        events.append(dict(type="tool_call", toolCallId=f"c{i}", toolName="run_terminal_command" if isinstance(args, str) else tool,
                           rawInput=dict(command=args) if isinstance(args, str) else args))
        events.append(dict(type="tool_call_update", toolCallId=f"c{i}", status="completed", rawOutput=dict(stdout=output, exit_code=0)))
    events.append(dict(type="text", data=answer))
    events.append(dict(type="end", stopReason="end_turn"))
print("\n".join(json.dumps(e) for e in events))
'''

SHIM = """import json, sys
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv.pop(1))
import run
emitter, gate = sys.argv[1:3]
del sys.argv[1:3]
real = run.command
def local(agent, prompt, cwd, plugin_dir=None, workspace=None, model=None, settings="{}"):
    # The command a real run would start is kept, so the checks can read it; the emitter runs in its place.
    with open(Path(gate) / "argv.jsonl", "a") as log:
        log.write(json.dumps(real(agent, prompt, cwd, plugin_dir, workspace, model, settings)) + "\\n")
    return [sys.executable, "-I", emitter, prompt, cwd.parent.name.removeprefix("home-"), str(workspace), gate,
            str(cwd.parent.parent / "atlas.env"), agent, str(plugin_dir)]
run.command = local
run.GROK_REQUIREMENTS = Path(gate, "requirements.toml")  # never the machine's own
run.CLAUDE_MANAGED, run.CODEX_SYSTEM = Path(gate, "claude-managed"), Path(gate, "codex-system")
run.cli_version = lambda agent, scratch=None: Path(gate, "cli-version").read_text() if Path(gate, "cli-version").exists() else "fixture"
sys.exit(run.main())
"""


def gone(pid, seconds=5):
    """Whether a process is gone (or a zombie no one has reaped yet) within `seconds`."""
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
        if not state or state.startswith("Z"):
            return True
        time.sleep(.05)
    return False


def wait_for(path, proc, seconds=20):
    until = time.monotonic() + seconds
    while not path.exists() or not path.read_text():
        if proc.poll() is not None or time.monotonic() > until:
            raise AssertionError(f"Trial did not reach the interruption point: {proc.stderr.read().decode() if proc.poll() is not None else ''}")
        time.sleep(.02)
    return int(path.read_text())


def runner_cli(tmp, repo):
    """Drive the real CLI through setup, smoke, jobs, scoring and cleanup with a local stream emitter."""
    workspace = tmp / "workspace"
    private, out = workspace / "private", tmp / "live-out"
    private.mkdir()
    cases = private / "cases.json"
    shutil.copyfile(FIX / "retrieval-cases.json", cases)
    gate = tmp / "gate"
    gate.mkdir()
    for name in ("smoke", "quota"):
        (gate / name).touch()
    emitter = tmp / "emit.py"
    emitter.write_text(EMITTER)
    env = dict(os.environ, ATLAS_COMPOUND_LOG="1", ATLAS_BRAIN_PATH="/private/brain", ATLAS_PATH_GULL="/private/gull",
               GROK_EXTERNAL_OTEL="1", OTEL_LOGS_EXPORTER="otlp", OTEL_LOG_USER_PROMPTS="1", GROK_LOG_FILE=str(tmp / "home/.grok/grok.log"),
               CLAUDE_CODE_ENABLE_TELEMETRY="1")
    base = [sys.executable, "-I", "-c", SHIM, HERE, emitter, gate, "--plugin", PLUGIN, "--repo", repo]

    # A command that is refused leaves nothing behind: the folders are checked before one is made.
    start = base + ["--cases", cases, "--versions", "main=ref:HEAD", "--agents", "claude"]
    (repo / "notes").mkdir()
    (workspace / "plugin-link").symlink_to(repo / "plugins")
    made = (workspace / "results", repo / "results", tmp / "refused-out", repo / "mixed/run")
    exclude = (repo / ".git/info/exclude").read_text() if (repo / ".git/info/exclude").is_file() else ""
    (repo / ".git/info/exclude").write_text(exclude + "/mixed/run/*\n!/mixed/run/report.md\n")  # every probe name ignored, report.md not
    for label, extra, text in [
            ("results inside the workspace", ["--workspace", workspace, "--out", made[0]], "Keep the results folder outside the workspace"),
            ("results in a checkout that does not ignore them", ["--workspace", workspace, "--out", made[1]], "git does not ignore it"),
            ("results where a rule re-includes report.md", ["--workspace", workspace, "--out", made[3]], "does not ignore report.md"),
            ("a workspace inside the checkout of the plugin under test", ["--workspace", repo / "notes", "--out", made[2]], "inside the checkout of the plugin under test"),
            ("a hidden path inside that checkout", ["--workspace", workspace, "--hide", "plugin-link", "--out", made[2]], "inside the checkout of the plugin under test"),
            ("a workspace that is not there", ["--workspace", tmp / "nowhere", "--out", made[2]], "No workspace folder")]:
        refused = subprocess.run(start + extra, cwd=tmp, env=env, capture_output=True, text=True)
        check((refused.returncode != 0, text in refused.stderr, [p for p in made if p.exists()], cases.is_file()), (True, True, [], True),
              f"{label}: refused, and nothing is created: {refused.stderr}")
    (workspace / "plugin-link").unlink()
    (repo / "notes").rmdir()
    (repo / ".git/info/exclude").write_text(exclude)
    # The installed copy under test is guarded like a checkout: a workspace inside it is refused.
    inside = tmp / "home/.claude/plugins/cache/harbor-market/pier-notes/1.1.0/notes"
    inside.mkdir()
    refused = subprocess.run(start + ["--versions", "cur=installed:pier-notes@harbor-market", "--workspace", inside, "--out", made[2]],
                             cwd=tmp, env=env, capture_output=True, text=True)
    check((refused.returncode != 0, "or its installed copy" in refused.stderr, made[2].exists()), (True, True, False),
          f"a workspace inside the installed copy under test: refused: {refused.stderr}")
    inside.rmdir()
    # The work area gets copies of the sign-ins: never inside a checkout or a plugin folder, whatever XDG_CACHE_HOME says.
    for label, cache in [("the checkout of the plugin under test", repo / ".cache"), ("a plugin folder", repo / "plugins" / PLUGIN / ".cache"),
                         ("a link into the checkout", tmp / "cache-link")]:
        if label.startswith("a link"):
            cache.symlink_to(repo / "linked-cache")
        refused = subprocess.run(start + ["--workspace", workspace, "--out", made[2]], cwd=tmp, env=dict(env, XDG_CACHE_HOME=str(cache)),
                                 capture_output=True, text=True)
        check((refused.returncode != 0, "The eval work area" in refused.stderr, made[2].exists(), os.path.exists(cache)), (True, True, False, False),
              f"a work area inside {label}: refused before anything is made: {refused.stderr}")
        if cache.is_symlink():
            cache.unlink()

    cmd = base + ["--workspace", workspace, "--cases", cases, "--refs", "main=HEAD", "pr=HEAD", "--agents", "opus",
                  "--only-cases", "c01,c02", "--reps", "1", "--parallel", "2", "--out", out.relative_to(tmp)]
    state = git_state(repo)
    for attempt, (extra, rc, starts, tally) in enumerate([
            ([], 1, 4, dict(ok=1, quota=1, skipped=2)), ([], 1, 4, dict(ok=3, quota=1)), (["--retry-failed"], 0, 3, dict(ok=4))]):
        result = subprocess.run(cmd + extra, cwd=tmp, env=env, capture_output=True, text=True)
        check(result.returncode, rc, result.stderr)
        check(result.stderr.count("Starting "), starts, f"smoke, resume and retry: {result.stderr}")
        check(len(list((out / "raw/runs").glob("*.meta.json"))), 4, "every planned trial has a result")
        check(cases.is_file(), True, "answer key restored")
        check(agents.load_json(out / "journal.json"), [], "normal CLI cleanup")
        check((run.work_dir(out).exists(), list(run.registry().glob("*.json"))), (False, []), "work area removed, registry empty")
        manifest = agents.load_json(out / "manifest.json")
        check((manifest["status"], manifest["complete"], manifest["counts"]), ("complete", True, tally), f"manifest after attempt {attempt}")
        if attempt == 0:
            check("SMOKE FAILED claude-pr" in result.stderr and "FAILED claude-main-c02-r1" in result.stderr, True, "failure summary")
            check(f"Holding private of the workspace in {out / 'hidden'} until the run ends" in result.stderr, True,
                  "the run says where it holds the hidden files")
            check(manifest["smoke"], {"claude/main": "ok", "claude/pr": "error"}, "smoke results kept")
            check([g["gate"] for g in manifest["gates"]["pr"] if not g["passed"]], ["Smoke checks", "Infra failures"], "the gates say what failed")
            check(agents.load_json(out / "raw/runs/claude-pr-c01-r1.meta.json")["reason"], "smoke", "a skipped trial says why")
            (gate / "smoke").unlink()
            (gate / "quota").unlink()
    check((manifest["run_id"], manifest["machine"], manifest["plugin"], manifest["suite"], manifest["scorer"], manifest["harness"]),
          ("live-out", "box-a", PLUGIN, "pier", "retrieval", agents.HARNESS), "manifest identity")
    check((manifest["agents"], manifest["reps"], manifest["cases"], manifest["planned"], manifest["baseline"], manifest["primary"]),
          (dict(claude=dict(cli="fixture", model="opus", model_id="fixture-model")), 1, 2, 4, "main", "claude"), "manifest plan")
    meta = agents.load_json(out / "raw/runs/claude-main-c01-r1.meta.json")
    check((meta["machine"], meta["model"], len(manifest["plan"]), manifest["plan"][0]), ("box-a", "fixture-model", 4, ["claude", "main", "c01", 1]),
          "the exact trials are in the manifest; model and machine are kept per trial")
    check({json.loads(line)["model"] for line in (out / "derived/trials.jsonl").read_text().splitlines()}, {"fixture-model"},
          "each derived row carries the model of its trial")
    head = run.git(repo, "rev-parse", "HEAD")
    check({n: (v["kind"], v["ref"], v["commit"], len(v["tree_sha256"])) for n, v in manifest["versions"].items()},
          dict(main=("ref", "HEAD", head, 64), pr=("ref", "HEAD", head, 64)), "versions with their commits")
    check((manifest["started"][-1], manifest["ended"][-1], manifest["cases_sha256"] == manifest["cases_sha256_end"],
           manifest["versions_changed"], manifest["verdicts"][0]["label"]), ("Z", "Z", True, [], "No evidence"), "manifest at the end")
    check(all(g["passed"] for g in manifest["gates"]["pr"]), True, "all gates pass after the retry")
    trials = [json.loads(line) for line in (out / "derived/trials.jsonl").read_text().splitlines()]
    check(sorted((t["run_id"], t["machine"], t["version"], t["case"], t["status"], t["passed"]) for t in trials),
          [("live-out", "box-a", v, c, "ok", c == "c01") for v in ("main", "pr") for c in ("c01", "c02")], "derived rows")
    check((out / "report.md").read_text().rstrip().splitlines()[-1].startswith("**No evidence**"), True, "the run wrote its report")
    check((out.stat().st_mode & 0o777, (out / "raw/runs/claude-main-c01-r1.jsonl").stat().st_mode & 0o777), (0o700, 0o600), "results are private")
    check(agents.load_json(out / "raw/runs/claude-main-c01-r1.files.json"), [], "a read-only trial leaves no file")
    check(git_state(repo), state, "three runs wrote nothing to the plugin's repository")
    # What a real run would have started: every Claude command switches the installed copies of the plugin off.
    real = [json.loads(line) for line in (gate / "argv.jsonl").read_text().splitlines()]
    off = [json.loads(a[a.index("--settings") + 1])["enabledPlugins"] for a in real]
    check((len(real), manifest["disabled"], all(o == {i: False for i in manifest["disabled"]} for o in off)),
          (11, ["pier-notes@harbor-market", "pier-notes@side-market"], True), "enabledPlugins in every real Claude command")
    check({json.loads(a[a.index("--settings") + 1])["env"]["CLAUDE_CODE_ENABLE_TELEMETRY"] for a in real}, {"0"},
          "telemetry off in every real Claude command")

    # A results folder holds one experiment: a later start with another setup is refused, and changes nothing.
    kept, text, config = (out / "manifest.json").read_bytes(), cases.read_bytes(), Path(os.environ["ATLAS_CONFIG"])
    changes = [("the model of claude", ["--model", "claude=sonnet"], None), ("the repeats", ["--reps", "2"], None),
               ("the selected cases", ["--only-cases", "c01"], None), ("the split", ["--split", "dev"], None),
               ("the versions", ["--versions", "none"], None),
               ("the cases file", [], lambda: cases.write_bytes(text + b"\n")),
               ("the CLI version of claude", [], lambda: (gate / "cli-version").write_text("another build")),
               ("the machine", [], lambda: config.write_text("ATLAS_MACHINE=box-b\n"))]
    for what, extra, change in changes:
        if change:
            change()
        changed = subprocess.run(cmd + extra, cwd=tmp, env=env, capture_output=True, text=True)
        cases.write_bytes(text)
        (gate / "cli-version").unlink(missing_ok=True)
        config.write_text("ATLAS_MACHINE=box-a\n")
        check((changed.returncode != 0, f"({what} changed): use a fresh results folder" in changed.stderr, (out / "manifest.json").read_bytes() == kept,
               changed.stderr.count("Starting ")), (True, True, True, 0), f"a resumed run keeps its setup, {what}: {changed.stderr}")
    # A version whose copy changed during an earlier start: its trials run again, a fresh clean copy never passes them.
    before = {v: agents.load_json(out / f"raw/runs/claude-{v}-c01-r1.meta.json")["started"] for v in ("main", "pr")}
    run.update(out, versions_changed=["pr"])
    time.sleep(1.1)
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(out / "manifest.json")
    after = {v: agents.load_json(out / f"raw/runs/claude-{v}-c01-r1.meta.json")["started"] for v in ("main", "pr")}
    check((result.returncode, result.stderr.count("Starting "), after["main"] == before["main"], after["pr"] == before["pr"],
           manifest["versions_changed"], manifest["counts"]), (0, 4, True, False, [], dict(ok=4)),
          f"the changed version's trials ran again (two smoke checks, two trials): {result.stderr}")
    # A start that resumes one agent of two: the changed version's markers of the other agent go too.
    runs, plan, described = out / "raw/runs", manifest["plan"], manifest["agents"]
    for v in ("main", "pr"):
        for suffix in (".meta.json", ".record.json", ".files.json", ".jsonl", ".times", ".stderr"):
            text = (runs / f"claude-{v}-c01-r1{suffix}").read_text()
            (runs / f"codex-{v}-c01-r1{suffix}").write_text(text.replace('"agent": "claude"', '"agent": "codex"') if suffix == ".meta.json" else text)
    run.update(out, plan=[*plan, ["codex", "main", "c01", 1], ["codex", "pr", "c01", 1]], versions_changed=["pr"],
               agents=dict(described, codex=dict(cli="fixture", model="default")))
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(out / "manifest.json")
    check(((runs / "codex-pr-c01-r1.meta.json").exists(), (runs / "codex-main-c01-r1.meta.json").exists(), manifest["versions_changed"], manifest["complete"]),
          (False, True, [], False), f"a partial resume clears the changed version's markers across the whole old plan: {result.stderr}")
    for leftover in runs.glob("codex-*"):
        leftover.unlink()
    run.update(out, plan=plan, agents=described)
    # --skip-smoke keeps no earlier smoke evidence for the arms it resumes.
    result = subprocess.run(cmd + ["--skip-smoke"], cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(out / "manifest.json")
    check((result.returncode, manifest["smoke"], [(g["gate"], g["detail"]) for g in manifest["gates"]["pr"] if not g["passed"]]),
          (0, None, [("Smoke checks", "not run (--skip-smoke)")]), f"a resume with --skip-smoke clears the smoke evidence: {result.stderr}")
    # A corrupt marker is a pending trial: the resume reaches its retry instead of stopping.
    (out / "raw/runs/claude-main-c02-r1.meta.json").write_text("{half")
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting "), agents.load_json(out / "manifest.json")["counts"]), (0, 3, dict(ok=4)),
          f"a truncated marker: that trial runs again: {result.stderr}")
    marked = out / "raw/runs/claude-main-c02-r1.meta.json"
    agents.write_json(marked, dict(agents.load_json(marked), status="running"))
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting "), agents.load_json(marked)["status"], agents.load_json(out / "manifest.json")["counts"]),
          (0, 3, "ok", dict(ok=4)), f"a marker with a status that is not terminal: that trial runs again: {result.stderr}")
    check(subprocess.run([sys.executable, "-I", HERE / "run.py", "--out", out, "--cleanup"],
                         cwd=tmp, env=env, capture_output=True).returncode, 0, "cleanup CLI")

    # A content suite with no workspace: a no-plugin baseline against a plugin folder, which is copied for the run.
    folder = repo / "plugins/pier-notes"
    run.git(repo, "checkout", "-q", "--", "plugins")
    berth = tmp / "berth-out"
    (gate / "argv.jsonl").unlink()
    cmd = base + ["--cases", FIX / "content-cases.json", "--versions", "none", f"new=path:{folder}", "--agents", "claude",
                  "--reps", "2", "--smoke-skill", "tally", "--also-disable", "send-out@harbor-market", "--out", berth]
    state = git_state(repo)
    (gate / "leak").touch()
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check(result.returncode, 1, result.stderr)
    manifest = agents.load_json(berth / "manifest.json")
    check((manifest["complete"], manifest["counts"], manifest["workspace"], manifest["baseline"]), (True, dict(ok=10, error=2), None, "none"),
          "trials that loaded another copy of the plugin are errors")
    leak = agents.load_json(berth / "raw/runs/claude-new-n01-r1.meta.json")
    check((leak["status"], leak["reason"], leak["isolated"]), ("error", "isolation", False), "the leak is named")
    check([g["gate"] for g in manifest["gates"]["new"] if not g["passed"]], ["Plugin loaded from the version under test", "Infra failures"], "and fails its gate")
    (gate / "leak").unlink()
    # Exit code 0 is no result: a stream with no sign that the session ended is an error.
    (gate / "empty").touch()
    result = subprocess.run(cmd + ["--retry-failed"], cwd=tmp, env=env, capture_output=True, text=True)
    empty = agents.load_json(berth / "raw/runs/claude-new-n01-r1.meta.json")
    check((result.returncode, empty["status"], empty["reason"], empty["rc"]), (1, "error", "session", 0), f"an empty stream with exit code 0: {result.stderr}")
    (gate / "empty").unlink()
    # An `ok` marker stands only with its evidence: without the file listing, or with a corrupt record, the trial runs again.
    (berth / "raw/runs/claude-none-t01-r1.files.json").unlink()
    (berth / "raw/runs/claude-none-t02-r1.record.json").write_text("{half")
    result = subprocess.run(cmd + ["--retry-failed"], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting ")), (0, 6), f"two smoke checks, two failed trials, two trials without evidence: {result.stderr}")
    manifest = agents.load_json(berth / "manifest.json")
    check((manifest["counts"], manifest["disabled"], manifest["smoke"]),
          (dict(ok=12), ["pier-notes@harbor-market", "pier-notes@side-market", "send-out@harbor-market"], {"claude/none": "ok", "claude/new": "ok"}),
          "content run complete; installed ids and the named plugin switched off")
    new = manifest["versions"]["new"]
    check((manifest["versions"]["none"], new["kind"], new["path"], new["commit"], new["dirty"], new["tree_sha256"]),
          (dict(kind="none", commit=None, tree_sha256=None), "path", str(folder), head, False, vs.tree_digest(folder)), "a no-plugin arm and a path version")
    verdict = manifest["verdicts"][0]
    check((verdict["label"], verdict["version"], verdict["baseline"], verdict["wins"], verdict["losses"], verdict["ties"]),
          ("No evidence", "new", "none", 2, 0, 1), "the plugin wins both trigger cases, ties the no-trigger case")
    check(all(g["passed"] for g in manifest["gates"]["new"]), True, "content gates")
    check("12 of 12 trials confirmed by the CLI's own plugin list" in (berth / "report.md").read_text(), True, "isolation evidence in the report")
    # The cases file kept inside the plugin folder under test never reaches the copy the agents get.
    keyed = tmp / "keyed-plugin"
    shutil.copytree(folder, keyed, ignore=shutil.ignore_patterns(".local"))
    (keyed / "tests").mkdir()
    shutil.copyfile(FIX / "content-cases.json", keyed / "tests/cases.json")
    keyed_cmd = [*cmd[:cmd.index("--cases") + 1], keyed / "tests/cases.json", "--versions", "none", f"new=path:{keyed}",
                 *cmd[cmd.index("--agents"):cmd.index("--reps") + 1], "1", *cmd[cmd.index("--reps") + 2:cmd.index("--out") + 1], tmp / "keyed-out"]
    result = subprocess.run(keyed_cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, agents.load_json(tmp / "keyed-out/manifest.json")["counts"]), (0, dict(ok=6)),
          f"a cases file inside the plugin folder is left out of its copy: {result.stderr[-400:]}")
    check((agents.load_json(berth / "raw/runs/claude-new-t01-r2.files.json"), agents.load_json(berth / "raw/runs/claude-none-t01-r2.files.json")),
          (["berths.md", "log/2030-03-14.md"], ["berths.md"]), "each trial's own files, kept as a listing")
    # A record saved before calls carried their completion is parsed again from its stream, never read as "nothing completed".
    saved = berth / "raw/runs/claude-new-t01-r1.record.json"
    old = agents.load_json(saved)
    agents.write_json(saved, dict(old, calls=[{k: v for k, v in c.items() if k != "done"} for c in old["calls"]]))
    score.finish(berth)
    check(agents.load_json(saved)["calls"][0]["done"], True, "a stale record is parsed again")
    rows = {(t["version"], t["case"], t["rep"]): t for t in map(json.loads, (berth / "derived/trials.jsonl").read_text().splitlines())}
    check((rows["new", "t01", 1]["passed"], rows["none", "t01", 1]["passed"], rows["none", "t01", 1]["failed"], rows["new", "n01", 2]["passed"],
           rows["new", "t01", 1]["graders_skill_loaded"], rows["new", "t01", 1]["counts_skill"]),
          (True, False, ["answer_matches", "files_exist", "skill_loaded"], True, True, 1), "content rows")
    check(git_state(repo), state, "a path version is copied for the run: its folder and its repository are never written")
    record = agents.load_json(berth / "raw/runs/claude-new-t01-r1.record.json")
    check((record["model"], record["plugins"][0]["source"]), ("fixture-model", "pier-notes@inline"), "the stream's model and plugin list are kept")
    real = [json.loads(line) for line in (gate / "argv.jsonl").read_text().splitlines()]
    check(all(json.loads(a[a.index("--settings") + 1])["enabledPlugins"] == {i: False for i in manifest["disabled"]} for a in real), True,
          "a plugin named with --also-disable is switched off in the real command too")

    # A copy of one of the plugin's skills in the user's own skill folder loads in every arm: the gate fails and names the folder.
    stray = tmp / "home/.agents/skills/tally"
    stray.mkdir(parents=True)
    (stray / "SKILL.md").write_text("# a copy installed for every agent\n")
    copied = tmp / "copied-out"
    small = ["--cases", FIX / "content-cases.json", "--only-cases", "n01", "--reps", "1"]
    result = subprocess.run(base + small + ["--versions", "none", "new=ref:HEAD", "--agents", "claude", "--smoke-skill", "tally", "--out", copied],
                            cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(copied / "manifest.json")
    failed = [(g["gate"], g["detail"]) for g in manifest["gates"]["new"] if not g["passed"]]
    said = "~/.agents/skills holds a copy of tally"
    check((result.returncode, manifest["complete"], failed, manifest["user_skill_copies"], said in result.stderr),
          (0, True, [("Plugin loaded from the version under test", said + ", which loads in every arm")], [dict(folder="~/.agents/skills", skills=["tally"])], True),
          f"a user-scope copy of a skill fails the isolation gate: {result.stderr}")
    shutil.rmtree(tmp / "home/.agents")
    # A copy of the plugin's second skill where only Grok looks: it fails the gate of a run with Grok, and of no other.
    cursor = tmp / "home/.cursor/skills/berth-log"
    cursor.mkdir(parents=True)
    (cursor / "SKILL.md").write_text("# a copy for another editor\n")
    for agents_, expected in (("claude,grok", [dict(folder="~/.cursor/skills", skills=["berth-log"])]), ("claude", [])):
        result = subprocess.run(base + small + ["--versions", "none", "new=ref:HEAD", "--agents", agents_, "--smoke-skill", "tally",
                                                "--out", tmp / f"cursor-{agents_}"], cwd=tmp, env=env, capture_output=True, text=True)
        check(agents.load_json(tmp / f"cursor-{agents_}/manifest.json")["user_skill_copies"], expected,
              f"a copy in ~/.cursor/skills counts for Grok only ({agents_}): {result.stderr[-300:]}")
    shutil.rmtree(tmp / "home/.cursor")
    # Codex and Grok: every smoke check and every repeat on a fresh home of its own, gone when it ends.
    (gate / "serial").touch()
    (tmp / "home/.grok").mkdir(exist_ok=True)
    (tmp / "home/.grok/auth.json").write_text('{"sample":true}')
    homes = tmp / "homes-out"
    result = subprocess.run(base + [*small[:-1], "2", "--versions", "none", "new=ref:HEAD", "--agents", "grok,codex", "--smoke-skill", "tally",
                                    "--parallel", "1", "--out", homes], cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(homes / "manifest.json")
    check((result.returncode, manifest["counts"], manifest["smoke"]), (0, dict(ok=8), {f"{a}/{v}": "ok" for a in ("grok", "codex") for v in ("none", "new")}),
          f"smoke checks and repeats each run on a fresh home: {result.stderr[-400:]}")
    # Antigravity: the version linked into each trial's working folder, the links gone with it, the trial's files without them.
    (gate / "argv.jsonl").unlink(missing_ok=True)
    agy = tmp / "agy-out"
    result = subprocess.run(base + [*small[:-1], "1", "--versions", "none", "new=ref:HEAD", "--agents", "agy", "--smoke-skill", "tally",
                                    "--parallel", "1", "--out", agy], cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(agy / "manifest.json")
    check((result.returncode, manifest["counts"], manifest["smoke"], manifest["agents"]["antigravity"]["model_id"]),
          (0, dict(ok=2), {"antigravity/none": "ok", "antigravity/new": "ok"}, "gemini-fixture"),
          f"an Antigravity run: smoke checks and trials pass on the links: {result.stderr[-400:]}")
    started = [json.loads(line) for line in (gate / "argv.jsonl").read_text().splitlines()]
    check(({a[0] for a in started}, any("--mode" in a for a in started)), ({"agy"}, False),
          "every trial starts agy in its default mode (request-review): agy has no `--mode request-review`")
    check([agents.load_json(p) for p in sorted((agy / "raw/runs").glob("*.files.json"))], [[], []], "the copies are no file of the trial")
    # A result stands only with the version it ran on: a trial that edits its own copy is an error, found before its marker.
    agy_cmd = base + [*small[:-1], "1", "--versions", "none", "new=ref:HEAD", "--agents", "agy", "--smoke-skill", "tally", "--parallel", "1"]
    (gate / "alter").touch()
    result = subprocess.run(agy_cmd + ["--out", tmp / "agy-altered"], cwd=tmp, env=env, capture_output=True, text=True)
    (gate / "alter").unlink()
    check(sorted((m["version"], m["status"], m.get("reason"), m["tree_ok"]) for m in map(agents.load_json, (tmp / "agy-altered/raw/runs").glob("*.meta.json"))),
          [("new", "error", "changed", False), ("none", "ok", None, True)], f"an Antigravity trial that edits its copy of the version: {result.stderr[-300:]}")
    check("the copy of the version the trial was handed changed during the trial" in result.stderr, True, "and the run says why")
    # An `ok` marker without that check (written before it, or by a run killed in between) runs again.
    marker_ = next((agy / "raw/runs").glob("antigravity-new-*.meta.json"))
    agents.write_json(marker_, {k: v for k, v in agents.load_json(marker_).items() if k != "tree_ok"})
    result = subprocess.run(agy_cmd + ["--out", agy], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting antigravity-new-"), agents.load_json(marker_)["tree_ok"]), (0, 1, True),
          f"a result with no check of its version runs again on resume: {result.stderr[-300:]}")
    # A failed smoke check gives its own reason, never the last line agy printed on stderr.
    (gate / "smoke").touch()
    result = subprocess.run(base + [*small[:-1], "1", "--versions", "pr=ref:HEAD", "--agents", "agy", "--smoke-skill", "tally",
                                    "--parallel", "1", "--out", tmp / "agy-smoke"], cwd=tmp, env=env, capture_output=True, text=True)
    (gate / "smoke").unlink()
    said = [line for line in result.stderr.splitlines() if "FAILED antigravity-pr.meta.json" in line]
    check((result.returncode, len(said), "smoke check" in "".join(said), "stderr line" in "".join(said)), (1, 1, True, False),
          f"a failed Antigravity smoke check names the check as its reason: {said}")
    # One version and nothing to compare it with: the report still shows its validity gates.
    report = (tmp / "agy-smoke/report.md").read_text()
    gates_ = {g["gate"]: g["passed"] for g in agents.load_json(tmp / "agy-smoke/manifest.json")["gates"]["pr"]}
    check(("## Validity gates" in report, "| Smoke checks | FAILED |" in report, gates_["Smoke checks"], gates_["Every planned trial has a result"]),
          (True, True, False, True), "a single-version run prints and records its gates")
    # The shipped example, with its own cases file, runs on Antigravity out of the box.
    example = EXAMPLES / "tide-desk"
    result = subprocess.run([*base[:-4], "--plugin", "tide-desk", "--cases", EXAMPLES / "tide-desk.cases.json", "--reps", "1",
                             "--versions", f"example=path:{example}", "--agents", "agy", "--parallel", "1", "--out", tmp / "agy-tide"],
                            cwd=tmp, env=env, capture_output=True, text=True)
    manifest = agents.load_json(tmp / "agy-tide/manifest.json")
    check((result.returncode, manifest["smoke"], manifest["counts"]), (0, {"antigravity/example": "ok"}, dict(ok=2)),
          f"the tide-desk example passes the smoke check on Antigravity and runs its two cases: {result.stderr[-400:]}")
    # A run killed outright leaves its copies in the work area; --cleanup removes them with it.
    (gate / "hang").touch()
    dead = tmp / "agy-killed"
    work = run.work_dir(dead)
    proc = subprocess.Popen(base + [*small[:-1], "1", "--versions", "new=ref:HEAD", "--agents", "agy", "--skip-smoke", "--parallel", "1",
                                    "--out", dead], cwd=tmp, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True)
    child = None
    try:
        child = wait_for(work / "home-new/antigravity-new-n01-r1/ready", proc)
        copy = work / "home-new/antigravity-new-n01-r1/.agents/skills/tally"
        check((copy.is_dir(), copy.is_symlink()), (True, False), "killed Antigravity run: the skills are copied into the trial's folder")
        os.killpg(proc.pid, signal.SIGKILL)
        proc.wait(timeout=15)
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stderr.close()
        if child:
            try:
                os.kill(child, signal.SIGKILL)
            except ProcessLookupError:
                pass
    until = time.monotonic() + 10
    while child and run.started(child) and time.monotonic() < until:
        time.sleep(.05)
    (gate / "hang").unlink()
    result = subprocess.run([sys.executable, "-I", HERE / "run.py", "--cleanup"], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, work.exists()), (0, False), f"--cleanup removes a killed Antigravity run's copies with its work area: {result.stderr}")
    (gate / "serial").unlink()
    (tmp / "home/.grok/auth.json").unlink()
    # A Grok record saved before shell calls kept their exit code is parsed again from its stream.
    stream = homes / "raw/runs/grok-new-n01-r1.jsonl"
    stream.write_text("\n".join(json.dumps(e) for e in [
        dict(type="tool_call", toolCallId="r1", toolName="run_terminal_command", rawInput=dict(command="cat /w/skills/tally/SKILL.md")),
        dict(type="tool_call_update", toolCallId="r1", status="completed", rawOutput=dict(type="Bash", output=[], exit_code=1))]) + "\n" + stream.read_text())
    saved = homes / "raw/runs/grok-new-n01-r1.record.json"
    old = agents.parse("grok", stream, homes / "none.times")
    agents.write_json(saved, dict(old, calls=[{k: v for k, v in c.items() if k != "exit_code"} for c in old["calls"]]))
    score.finish(homes)
    check([c.get("exit_code") for c in agents.load_json(saved)["calls"]], [1], "a Grok record without the shell's exit code is parsed again")
    # Requirements that pin Grok's telemetry on stop a run with Grok before anything is made.
    (gate / "requirements.toml").write_text("[telemetry]\notel_enabled = true\n")
    pinned = subprocess.run(base + small + ["--versions", "none", "--agents", "grok", "--out", tmp / "pinned-out"], cwd=tmp, env=env, capture_output=True, text=True)
    check((pinned.returncode != 0, "pins Grok's otel_enabled on" in pinned.stderr, (tmp / "pinned-out").exists()), (True, True, False),
          f"pinned Grok telemetry stops the run: {pinned.stderr[-300:]}")
    (gate / "requirements.toml").unlink()
    # So do Claude Code's managed settings and Codex's system layers when they turn telemetry on.
    for agent, folder, name, text, said in [
            ("claude", "claude-managed", "managed-settings.json", '{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"1"}}', "CLAUDE_CODE_ENABLE_TELEMETRY on"),
            ("codex", "codex-system", "managed_config.toml", '[otel]\nexporter = { otlp-http = { endpoint = "https://collector.example.invalid" } }\n',
             "otel exporter on")]:
        (gate / folder).mkdir()
        (gate / folder / name).write_text(text)
        pinned = subprocess.run(base + small + ["--versions", "none", "--agents", agent, "--out", tmp / "pinned-out"], cwd=tmp, env=env, capture_output=True, text=True)
        check((pinned.returncode != 0, said in pinned.stderr, (tmp / "pinned-out").exists()), (True, True, False),
              f"{agent} telemetry pinned on stops the run: {pinned.stderr[-300:]}")
        shutil.rmtree(gate / folder)

    # A plugin with commands and no skill: Claude Code's own plugin list is the evidence that it loaded.
    example = commands_fixture(tmp)
    tide = [*base[:-4], "--plugin", "tide-desk", *small, "--versions", "none", f"new=path:{example}"]
    (gate / "unlisted").touch()
    for rc, smoke, tally in [(1, "error", dict(skipped=2)), (0, "ok", dict(ok=2))]:
        result = subprocess.run(tide + ["--agents", "claude", "--out", tmp / "tide-out"], cwd=tmp, env=env, capture_output=True, text=True)
        manifest = agents.load_json(tmp / "tide-out/manifest.json")
        check((result.returncode, manifest["smoke"], manifest["counts"], all(g["passed"] for g in manifest["gates"]["new"])),
              (rc, {"claude/none": smoke, "claude/new": smoke}, tally, smoke == "ok"),
              f"a plugin with commands only passes the gates when the CLI lists it, and only then: {result.stderr}")
        (gate / "unlisted").unlink(missing_ok=True)
    result = subprocess.run(tide + ["--agents", "claude,codex", "--out", tmp / "tide-codex"], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode != 0, "they cannot measure this plugin: run it with --agents claude" in result.stderr), (True, True),
          f"Codex and Grok cannot measure a plugin that has no skill: {result.stderr}")

    # SIGTERM, or SIGHUP when the terminal closes: the run undoes what it changed and says it was interrupted.
    (gate / "hang").touch()
    for sig in (signal.SIGTERM, signal.SIGHUP):
        interrupted = tmp / f"interrupted-{sig.name}"
        cmd = base + ["--workspace", workspace, "--cases", cases, "--refs", "main=HEAD", "--agents", "claude", "--only-cases", "c01",
                      "--reps", "1", "--skip-smoke", "--out", interrupted]
        with subprocess.Popen(cmd, cwd=tmp, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE) as proc:
            try:
                wait_for(run.work_dir(interrupted) / "home-main/claude-main-c01-r1/ready", proc)
                check(cases.exists(), False, "private cases hidden before signal")
                running = agents.load_json(interrupted / "manifest.json")
                check((running["status"], running["complete"], running["ended"]), ("running", False, None), "a run in progress")
                proc.send_signal(sig)
                _, err = proc.communicate(timeout=15)
                check(proc.returncode != 0, True, err.decode())
            finally:
                if proc.poll() is None:
                    proc.kill()
        check(cases.is_file(), True, f"{sig.name} restores cases")
        check(agents.load_json(interrupted / "journal.json"), [], f"{sig.name} replays journal")
        check(run.work_dir(interrupted).exists(), False, f"{sig.name} removes the work area")
        stopped = agents.load_json(interrupted / "manifest.json")
        check((stopped["status"], stopped["complete"], stopped["ended"][-1]), ("interrupted", False, "Z"), f"a run stopped by {sig.name} says so")
        check(list((interrupted / "raw/runs").glob("*.meta.json")), [], "a trial cut by the stop has no result")
    return base, env, cases, gate


def killed_run(tmp, base, env, cases, gate):
    """A run killed outright is undone by the next start of any run, whatever its results folder,
    once its agents are gone."""
    from urllib.parse import quote
    workspace = cases.parent.parent
    home = tmp / "home"
    (home / ".codex").mkdir()
    (home / ".codex/auth.json").write_text('{"sample":true}')
    (home / ".grok").mkdir(exist_ok=True)
    (home / ".grok/auth.json").write_text('{"sample":true}')
    trust_file, sessions = home / ".grok/trusted_folders.toml", home / ".grok/sessions"
    trusted = b'[folders."/tmp/other"]\r\ntrusted = true'  # another tool's line endings, and no final newline
    trust_file.write_bytes(trusted)
    grok_before = {p.name: p.read_bytes() for p in (home / ".grok").iterdir()}
    dead = tmp / "killed-out"
    cmd = base + ["--workspace", workspace, "--cases", cases, "--versions", "main=ref:HEAD", "--agents", "codex,grok",
                  "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", dead]
    # A Codex config this harness cannot edit stops the run before anything is made.
    (home / ".codex/config.toml").write_text('[plugins]\n"pier-notes@dock-market" = { enabled = true }\n')
    refused = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check((refused.returncode != 0, "as an inline table or a dotted key" in refused.stderr, dead.exists()), (True, True, False),
          f"a plugin that the Codex config writes as an inline table: {refused.stderr}")
    (home / ".codex/config.toml").write_text('otel.exporter = "otlp-http"\n')
    refused = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check((refused.returncode != 0, "Write it as an [otel] table" in refused.stderr, dead.exists()), (True, True, False),
          f"an otel setting the Codex config writes as a dotted key: {refused.stderr}")
    (home / ".codex/config.toml").write_text('[plugins."pier-notes@dock-market"]\nenabled = true\n[otel]\nexporter = "otlp-http"\n')
    work = run.work_dir(dead)
    cleanup = [sys.executable, "-I", HERE / "run.py", "--cleanup"]
    children = []
    proc = subprocess.Popen(cmd, cwd=tmp, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True)
    try:
        children = [wait_for(work / f"home-main/{agent}-main-c01-r1/ready", proc) for agent in ("codex", "grok")]
        check(({p.name: p.read_bytes() for p in (home / ".grok").iterdir()}, (work / "grokhome-main/auth.json").is_file()), (grok_before, True),
              "killed run: Grok runs on a home of its own with a copy of the sign-in; the user's Grok home is not written")
        trial_homes = sorted(work.glob("grokhome-main.*")) + sorted(work.glob("codexhome-main.*"))
        check((len(trial_homes), all((h / "auth.json").is_file() for h in trial_homes), (work / "codexhome-main/auth.json").is_file()), (2, True, True),
              "killed run: credentials were copied, and each running trial has a home of its own")
        check(tomllib.loads((work / "codexhome-main/config.toml").read_text())["plugins"]["pier-notes@dock-market"]["enabled"], False,
              "killed run: the Codex id of the plugin was switched off")
        check(cases.exists(), False, "killed run: cases were hidden")
        check((sorted(p.name for p in (trial_homes[0] / "sessions").iterdir()), (work / "grokhome-main/sessions").exists()),
              ([quote(str(work / "home-main/grok-main-c01-r1"), safe="")], False),
              "killed run: the stand-in for Grok kept a session folder in its trial's home, never in the version's")
        os.killpg(proc.pid, signal.SIGKILL)
        proc.wait(timeout=15)
        check([gone(pid) for pid in children], [True, True], "killed run: its agents go with it (each one's watcher ends its group)")
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and (any(work.glob("codexhome-*")) or any(work.glob("grokhome-*"))):
            time.sleep(.05)
        check((sorted(p.name for pattern in ("codexhome-*", "grokhome-*") for p in work.glob(pattern)), (work / "home-main").is_dir()), ([], True),
              "killed run: the copies of the sign-ins are deleted with it, before any cleanup; the rest waits for one")
        check((agents.load_json(dead / "manifest.json")["status"], len(list(run.registry().glob("*.json"))), work.is_dir(), cases.exists()),
              ("running", 1, True, False), "killed run: everything else is still in place, and registered")
        # An agent that outlived its watcher (someone stopped the watcher): nothing is restored under it, it is not
        # signaled, and the user is told.
        survivor = subprocess.Popen(["sleep", "60"], start_new_session=True)
        children = [survivor.pid]
        run.Journal(dead, work).add("child", path=dead / "raw", pid=survivor.pid, started=run.birth(survivor.pid))
        result = subprocess.run(cleanup, cwd=tmp, env=env, capture_output=True, text=True)
        check((result.returncode, "still running" in result.stderr, all(f"{pid}" in result.stderr for pid in children),
               f"It holds {workspace / 'private'} in {dead / 'hidden/private'}" in result.stderr), (1, True, True, True),
              f"a bare --cleanup that could not undo a run says so, lists what the run holds, and exits non-zero: {result.stderr}")
        check(((work / "codexhome-main").exists() or any(work.glob("*home-main.*")), (work / "grokhome-main").exists(), cases.exists(), (work / "home-main").is_dir(),
               len(list(run.registry().glob("*.json"))), [run.started(pid) is not None for pid in children],
               "The copied credentials were deleted; nothing else was restored." in result.stderr), (False, False, False, True, 1, [True], True),
              "both homes with their sign-in copies are deleted all the same; nothing else is restored, no process is stopped, and it says so")
        again = subprocess.run(base + ["--workspace", workspace, "--cases", cases, "--versions", "none", "--agents", "claude", "--out", tmp / "second-out"],
                               cwd=tmp, env=env, capture_output=True, text=True)
        check((again.returncode != 0, "An interrupted run still holds files of this workspace" in again.stderr, (tmp / "second-out").exists()),
              (True, True, False), f"a new run on a workspace that an unresolved run still holds stops: {again.stderr}")
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stderr.close()
        for pid in children:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        if "survivor" in locals():
            survivor.wait()
    until = time.monotonic() + 10
    while any(run.started(pid) for pid in children) and time.monotonic() < until:
        time.sleep(.05)
    (gate / "hang").unlink()
    # The same command again. Its cases file is still held: recovery comes before the file is looked up.
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check(result.returncode, 0, result.stderr)
    check({p.name: p.read_bytes() for p in (home / ".grok").iterdir()}, grok_before, "killed run: the user's Grok home is byte for byte as it was")
    check((work.exists(), cases.is_file(), list(run.registry().glob("*.json")), sessions.exists()), (False, True, [], False),
          "killed run: credentials, work area and the Grok home with its sessions deleted, cases restored, registry emptied")
    after = agents.load_json(dead / "manifest.json")
    check((after["status"], after["complete"], after["counts"], "Cleaning up an interrupted run" in result.stderr), ("complete", True, dict(ok=2), True),
          "killed run: the same command recovers it, then runs it to the end")
    # A later start may add an agent: the plan grows and the earlier results stand.
    more = [*cmd[:cmd.index("--agents") + 1], "claude", *cmd[cmd.index("--agents") + 2:]]
    result = subprocess.run(more, cwd=tmp, env=env, capture_output=True, text=True)
    after = agents.load_json(dead / "manifest.json")
    check((result.returncode, result.stderr.count("Starting "), sorted(after["agents"]), after["planned"], after["counts"], after["complete"], after["primary"]),
          (0, 1, ["claude", "codex", "grok"], 3, dict(ok=3), True, "codex"), f"an agent added to a finished run: {result.stderr}")
    # A smoke check on Codex and Grok needs a tool call that read the version's SKILL.md: a path in the answer is not enough.
    (gate / "unread").touch()
    for rc, smoke in [(1, "error"), (0, "ok")]:
        result = subprocess.run(base + ["--cases", FIX / "content-cases.json", "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD",
                                        "--agents", "codex,grok", "--smoke-skill", "tally", "--out", tmp / "smoke-out"],
                                cwd=tmp, env=env, capture_output=True, text=True)
        check((result.returncode, agents.load_json(tmp / "smoke-out/manifest.json")["smoke"]), (rc, {"codex/new": smoke, "grok/new": smoke}),
              f"smoke evidence on Codex and Grok: {result.stderr}")
        (gate / "unread").unlink(missing_ok=True)
    check(({p.name: p.read_bytes() for p in (home / ".grok").iterdir()}, sessions.exists()), (grok_before, False), "and the user's Grok home is as it was")
    # A bare --cleanup undoes whatever is registered.
    stale = tmp / "stale-out"
    stale.mkdir(mode=0o700)
    other = tmp / "cache/atlas/compound/eval-work/stale-work"
    for kind in ("codexhome-main", "grokhome-main"):
        (other / kind).mkdir(parents=True)
        (other / kind / "auth.json").write_text("{}")
    run.Journal(stale, other).add("work", path=other)
    agents.write_json(stale / "manifest.json", dict(status="running", complete=False))
    agents.write_json(run.registry() / run.registry_name(stale), dict(out=str(stale), work=str(other)))
    result = subprocess.run(cleanup, cwd=tmp, env=env, capture_output=True, text=True)
    check(result.returncode, 0, result.stderr)
    check((other.exists(), list(run.registry().glob("*.json")), agents.load_json(stale / "manifest.json")["status"]), (False, [], "interrupted"),
          "a bare --cleanup recovers registered runs, with the work area this machine registered for them")
    # With nothing registered it creates nothing, and what a kill left of a registration is removed.
    result = subprocess.run(cleanup, cwd=tmp, env=dict(env, XDG_STATE_HOME=str(tmp / "state-two")), capture_output=True, text=True)
    check((result.returncode, (tmp / "state-two").exists()), (0, False), "a bare --cleanup with no registry creates nothing")
    names = []

    def cut(src, dst):
        names.append(Path(src).name)
        raise KeyboardInterrupt

    with patch.object(agents.os, "replace", cut):
        try:
            run.register(tmp / "cut-out", tmp / "cut-work")
        except KeyboardInterrupt:
            pass
    check(re.fullmatch(r"[0-9a-f]{16}\.json\..+\.tmp", names[0]) is not None, True, "a registration's staging file carries the entry's name")
    (run.registry() / names[0]).write_text("{")
    result = subprocess.run(cleanup, cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, list(run.registry().iterdir())), (0, []), "a registration cut short by a kill is removed by the next cleanup")


def results_paths(tmp, repo, base, env):
    """Results land in the plugin's main checkout, with the machine in the path, one folder per run."""
    side = tmp / "repo-side"
    run.git(repo, "worktree", "add", "-q", "--detach", str(side))
    config = Path(os.environ["ATLAS_CONFIG"])
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_MACHINE=box-a\n")
    out = run.default_out(PLUGIN, "pier")
    root = repo / ".compound/.local/pier-notes/evals/box-a"
    check((out.parent, re.fullmatch(r"\d{4}-\d\d-\d\d-\d{6}-pier-[0-9a-f]{4}", out.name) is not None, out.is_dir()), (root, True, True),
          "main checkout, not the worktree; machine in the path; the second and a random suffix in the name")
    check((out.is_relative_to(repo / "plugins"), out.is_relative_to(side)), (False, False), "results are in no plugin folder and in no worktree")
    ignored = subprocess.run(["git", "-C", str(repo), "status", "--porcelain", "--untracked-files=all", "--ignored=no"],
                             capture_output=True, text=True, env=cc.git_env()).stdout
    check(".local" in ignored, False, "git offers nothing of the results folder for a commit")
    with patch.object(run.secrets, "token_hex", side_effect=["aaaa", "aaaa", "bbbb"]), patch.object(run.time, "strftime", return_value="2030-03-14-090000"):
        pair = [run.default_out(PLUGIN, "pier").name, run.default_out(PLUGIN, "pier").name]
    check(pair, ["2030-03-14-090000-pier-aaaa", "2030-03-14-090000-pier-bbbb"], "two runs that start in the same second never share a results folder")
    check(run.default_out(PLUGIN, "", out.name), out, "--resume finds the run by its id")
    raises(ValueError, lambda: run.default_out(PLUGIN, "", "2030-01-01-0000-gone"), "--resume of a run that is not there", "No run")
    raises(ValueError, lambda: run.default_out(PLUGIN, "", "../box-a"), "--resume takes a run id, not a path", "Not a run id")
    config.write_text("ATLAS_MACHINE=box-b\n")
    away = run.default_out("gull-kit", "pier")
    check((away.parent, away.is_dir()), (tmp / "state/atlas/compound/evals/gull-kit/box-b", True), "a plugin with no configured source")
    check(run.work_dir(out) != run.work_dir(away) and run.work_dir(out).parent == tmp / "cache/atlas/compound/eval-work", True,
          "work areas are apart and outside the results")
    same = [run.work_dir(Path("/a/x/2030-01-01-0900-pier")), run.work_dir(Path("/b/y/2030-01-01-0900-pier"))]
    check(same[0] != same[1] and same[0].name.startswith("2030-01-01-0900-pier-"), True, "two runs with one id get two work areas")
    with patch.dict(os.environ, XDG_CACHE_HOME="relative/cache"):
        check(run.work_root(), tmp / "home/.cache/atlas/compound/eval-work", "a relative XDG_CACHE_HOME is ignored")
    # The work area holds copies of the sign-ins: never in a Git checkout, one that ignores it included, nor in a plugin folder.
    other = tmp / "other-checkout"
    other.mkdir()
    run.git(other, "init", "-q")
    (other / ".gitignore").write_text("cache/\n")
    raises(ValueError, lambda: run.check_work(other / "cache/eval-work"), "a checkout, even one that ignores the work area", "inside a Git checkout")
    raises(ValueError, lambda: run.check_work(other / "cache/eval-work", [other]), "the run's own checkout",
           "a checkout or a plugin folder of this run")
    shutil.rmtree(other)
    kit = tmp / "loose-kit"
    (kit / ".claude-plugin").mkdir(parents=True)
    (kit / ".claude-plugin/plugin.json").write_text("{}")
    raises(ValueError, lambda: run.check_work(kit / "cache/eval-work"), "a plugin folder outside any checkout", "inside the plugin folder")
    shutil.rmtree(kit)
    run.check_work(tmp / "plain-cache/eval-work")
    # The same through the CLI: no --out, then --resume with the run id.
    # The suite is named, not given as a path: it is looked up in the private cases folder.
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES={tmp}/private-cases\n")
    cmd = [*base[:-2], "--cases", "berth", "--versions", "none", "new=ref:HEAD", "--agents", "claude",
           "--only-cases", "n01", "--reps", "1", "--smoke-skill", "tally"]
    before = set(root.iterdir())
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check(result.returncode, 0, result.stderr)
    made, = set(root.iterdir()) - before
    manifest = agents.load_json(made / "manifest.json")
    check((re.search(r"-berth-log-[0-9a-f]{4}$", made.name) is not None, manifest["run_id"], result.stderr.count("Starting "), manifest["cases_path"]),
          (True, made.name, 4, str(tmp / "private-cases/berth/cases.json")), "a run with no --out lands in the plugin's private folder, named after its suite")
    check(manifest["agents"], dict(claude=dict(cli="fixture", model="opus", model_id="fixture-model")), "the model id the CLI reported is kept")
    lines = lambda name: len((made / "derived" / name).read_text().splitlines())
    check((manifest["planned"], len(manifest["plan"]), manifest["derived_rows"]), (2, 2, dict(trials=2, pairs=lines("pairs.jsonl"))),
          "the manifest says how many trials were planned, and how many rows each derived file has")
    public = made.name.replace("-berth-log-", "-private-")  # the suite's cases are private: so is its name
    summary = repo / "plugins/pier-notes/.compound/evals/results" / f"{public}.json"
    check((run.git(repo, "status", "--porcelain", "--untracked-files=all", "--", "plugins"), agents.load_json(summary)["run_id"]),
          (f"?? plugins/pier-notes/.compound/evals/results/{public}.json", public),
          "and the checkout shows one new file, the run's summary, left for the user to commit")
    shutil.rmtree(repo / "plugins/pier-notes/.compound")
    result = subprocess.run(cmd + ["--resume", made.name], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting "), agents.load_json(made / "manifest.json")["counts"]),
          (0, 2, dict(ok=2)), "--resume continues that run: only the smoke checks run again")
    # No --agents: a private case is never sent to the three default agents; a resume keeps the agents the run named.
    bare = [a for i, a in enumerate(cmd) if a != "--agents" and cmd[i - 1] != "--agents"]
    before = set(root.iterdir())
    result = subprocess.run(bare, cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode != 0, "name the agents with --agents" in result.stderr, set(root.iterdir()) == before, "n01" in result.stderr),
          (True, True, True, False), "a private case with no --agents: the run stops before anything is made, and names no case")
    result = subprocess.run(bare + ["--resume", made.name], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting "), list(agents.load_json(made / "manifest.json")["agents"])), (0, 2, ["claude"]),
          "--resume with no --agents runs the agents the run named, no other")
    gone = subprocess.run(cmd + ["--resume", "2030-01-01-0000-gone"], cwd=tmp, env=env, capture_output=True, text=True)
    check((gone.returncode != 0, "No run 2030-01-01-0000-gone" in gone.stderr), (True, True), "--resume of an unknown run id stops")
    # Two checkouts list the plugin (a repository and its fork): --repo picks the one measured, and its results and
    # summary go there, never to the first checkout the config names.
    fork = tmp / "fork-repo"
    seed_repo(fork, "fork, ")
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_COMPOUND_REPO={fork}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES={tmp}/private-cases\n")
    before, kept = set(root.iterdir()), set((repo / "plugins/pier-notes/.compound").rglob("*"))
    result = subprocess.run(cmd + ["--repo", fork], cwd=tmp, env=env, capture_output=True, text=True)
    forked = fork / ".compound/.local/pier-notes/evals/box-a"
    made, = forked.iterdir()
    manifest = agents.load_json(made / "manifest.json")
    check((result.returncode, manifest["checkout"], manifest["complete"], set(root.iterdir()) == before,
           set((repo / "plugins/pier-notes/.compound").rglob("*")) != kept,
           (fork / "plugins/pier-notes/.compound/evals/results" / f"{made.name.replace('-berth-log-', '-private-')}.json").is_file()),
          (0, str(fork), True, True, False, True),
          f"the fork's run and summary go to the fork, nothing to the first checkout: {result.stderr[-300:]}")
    result = subprocess.run(cmd + ["--repo", fork, "--resume", made.name], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting ")), (0, 2), "--resume with --repo finds the run in that checkout")
    # The fork's results folder given back with --out while the first checkout is the one measured: refused, and the run
    # still belongs to the fork (its summary could otherwise land in the other checkout).
    result = subprocess.run(cmd + ["--out", str(made)], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode != 0, "holds a run of another checkout" in result.stderr, agents.load_json(made / "manifest.json")["checkout"],
           set((repo / "plugins/pier-notes/.compound").rglob("*")) != kept),
          (True, True, str(fork), False), f"a retry that names another checkout is refused, and the run keeps its own: {result.stderr[-400:]}")
    # A --repo the config does not name: the run goes to the state folder, analytics lists that folder, and once the
    # checkout is configured a resume by id still finds it there (one list of run folders for all three).
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES={tmp}/private-cases\n")
    result = subprocess.run(cmd + ["--repo", fork], cwd=tmp, env=env, capture_output=True, text=True)
    held = [p for p in (cc.state_dir() / "repos").glob("fork-repo-*/pier-notes/evals")]
    made, = held[0].joinpath("box-a").iterdir()
    sys.path.insert(0, str(HERE.parents[1] / "analytics" / "tools"))
    import query
    check((result.returncode, len(held), (PLUGIN, held[0]) in cc.eval_roots(), any(p["folder"] == held[0] and p["depth"] == 2 for p in query.sources()["evals"])),
          (0, 1, True, True), f"a run of an unconfigured --repo lands in the state folder, and analytics reads that folder: {result.stderr[-300:]}")
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_COMPOUND_REPO={fork}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES={tmp}/private-cases\n")
    result = subprocess.run(cmd + ["--repo", fork, "--resume", made.name], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting ")), (0, 2), f"--resume finds it there once the checkout is configured: {result.stderr[-300:]}")
    shutil.rmtree(held[0].parent.parent)
    shutil.rmtree(fork)
    config.write_text(f"ATLAS_COMPOUND_REPO={side}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES={tmp}/private-cases\n")
    # The configured source itself as a path version: the
    # version is a copy, and the results the run writes, in the ignored .compound/.local/, never change what it tests.
    source = repo / "plugins/pier-notes"
    cmd[cmd.index("new=ref:HEAD")] = f"new=path:{source}"
    before = set(root.iterdir())
    result = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check(result.returncode, 0, result.stderr)
    made, = set(root.iterdir()) - before
    manifest = agents.load_json(made / "manifest.json")
    check((manifest["versions_changed"], all(g["passed"] for g in manifest["gates"]["new"]), manifest["versions"]["new"]["path"], manifest["complete"]),
          ([], True, str(source), True), "the configured source as a path version, default results folder: nothing changed under the run")
    result = subprocess.run(cmd + ["--resume", made.name], cwd=tmp, env=env, capture_output=True, text=True)
    check((result.returncode, result.stderr.count("Starting ")), (0, 2), f"and the run resumes: {result.stderr}")
    config.write_text("ATLAS_MACHINE=box-a\n")
    run.git(repo, "worktree", "remove", "--force", str(side))


def summary_checks(tmp, repo):
    """The summary a complete run leaves in the plugin's .compound/evals/results/ for the user to commit:
    numbers and names only, refused when the feedback scrub blocks it."""
    config = Path(os.environ["ATLAS_CONFIG"])
    config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\n")
    folder = repo / "plugins" / PLUGIN / ".compound/evals/results"
    rng = random.Random(4242)

    def run_with(name, case_ids, texts, answer, scrub=None, complete=True, shared=(), answers=None, checkout=repo):
        out = tmp / "summaries" / name
        (out / "raw/runs").mkdir(parents=True)
        (out / "raw/smoke").mkdir()
        cases = tmp / "summaries" / f"{name}-cases.json"
        agents.write_json(cases, dict(suite="quaysecret", scorer="content", cases=[
            dict(id=c, kind="k", prompt=texts[i], facts=texts[i], expect=dict(answer_matches=["yes"]), **(
                dict(private=False) if c in shared else {})) for i, c in enumerate(case_ids)]))
        for c in case_ids:
            for v in ("old", "new"):
                base = out / "raw/runs" / f"claude-{v}-{c}-r1"
                agents.write_json(agents.artifact(base, ".meta.json"), dict(agent="claude", version=v, case=c, rep=1, rc=0, secs=1.0,
                                  status="ok", isolated=True))
                agents.write_json(agents.artifact(base, ".record.json"), dict(agent="claude", answer=(answers or {}).get(v, answer), calls=[], usage=dict(
                                  input_tokens=10, output_tokens=2), cost_usd=0.01, session_ok=True))
                agents.write_json(agents.artifact(base, ".files.json"), [])
        sha = hashlib.sha256(cases.read_bytes()).hexdigest()
        agents.write_json(out / "manifest.json", dict(
            run_id=name, machine="box-a", plugin=PLUGIN, suite="quaysecret", scorer="content", status="running", complete=False,
            started="2030-03-14T09:00:00Z", harness="atlas-compound-evals/2",
            versions=dict(old=dict(kind="ref", ref="origin/main", commit="a" * 40), new=dict(kind="path", path=str(tmp / "secret-place"),
                          commit="b" * 40, dirty=True)), workspace=str(tmp / "ws"), work=str(tmp / "work"),
            agents=dict(claude=dict(cli="2.1.0", model="m-1")), baseline="old", primary="claude", reps=1, case_ids=case_ids,
            smoke={"claude/old": "ok", "claude/new": "ok"}, cases_path=str(cases), versions_changed=[] if complete else None,
            cases_sha256=sha, cases_sha256_end=sha, **({} if checkout == "legacy" else dict(checkout=str(checkout) if checkout else None))))
        if scrub:
            config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_SCRUB={scrub}\n")
        try:
            report = score.finish(out, final=True)
        finally:
            config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\n")
        return report, agents.load_json(out / "manifest.json"), folder / f"{name}.json"

    state = git_state(repo)
    # Fuzz: case texts and answers that hold a secret and a path; none of it reaches the summary.
    for round_ in range(4):
        secret = "ghp_" + "".join(rng.choice(string.ascii_letters + string.digits) for _ in range(36))
        path = f"{tmp}/home/{''.join(rng.choice(string.ascii_lowercase) for _ in range(8))}/notes.md"
        texts = [f"Read {path} and use the key {secret}", f"token={secret} in {path}"]
        report, manifest, made = run_with(f"fuzz-{round_}", ["tide-check", "no-trigger"], texts, f"yes, {path} {secret}")
        text = made.read_text()
        data = json.loads(text)
        check(set(data), {"format", "run_id", "date", "plugin", "suite", "harness", "status", "complete", "reps", "baseline",
                          "primary", "versions", "agents", "cases", "totals", "verdicts", "gates"}, "the summary has the fields it may have, no other")
        leaked = [bit for bit in (secret, path, str(tmp), "secret-place", "Read ", "notes.md", "yes,", "a" * 40, "b" * 40, "/ws", "/work",
                                  "box-a", "tide-check", "no-trigger", "quaysecret", *PERSONAL) if bit in text]
        check(leaked, [], f"no case text, answer, path, commit, machine tag, host or user name, private case id or suite name in the summary "
                          f"(round {round_})")
        check((data["suite"], sorted(data["cases"]), data["run_id"]), ("private", ["#1", "#2"], f"fuzz-{round_}"),
              "cases not marked private: false by their place in the file, the suite as private")
        check((data["versions"], data["agents"]), (dict(old=dict(kind="ref", ref="origin/main"),
              new=dict(kind="path", dirty=True)), dict(claude=dict(cli="2.1.0", model="m-1"))), "the versions and agents, by name")
        check(data["cases"]["#1"]["claude"]["new"], dict(trials=1, passed=1, pass_rate=1.0, scores={}), "per case: the pass rate")
        check({k: data["totals"]["claude"]["old"][k] for k in ("trials", "passed", "pass_rate", "cost_usd", "input_tokens", "output_tokens")},
              dict(trials=2, passed=2, pass_rate=1.0, cost_usd=0.02, input_tokens=20, output_tokens=4), "totals and cost")
        check((f"Summary for the repository: plugins/{PLUGIN}/.compound/evals/results/{made.name} in the checkout" in report,
               "commit it with the change" in report, str(tmp) in report, manifest["summary"]),
              (True, True, False, str(made)), "the report names the file inside the checkout, with no absolute path; the manifest by its path")
    check(git_state(repo), state, "nothing was committed or staged: the user commits the summary")
    # A run id the harness made holds the suite: its part becomes `private` in the summary and its file name.
    stamp = "2030-03-14-090000-quaysecret-ab12"
    report, manifest, made = run_with(stamp, ["tide-check", "quay-secret-case"], ["plain", "plain"], "yes", answers=dict(new="no"))
    data = json.loads(folder.joinpath("2030-03-14-090000-private-ab12.json").read_text())
    check((made.exists(), data["run_id"], data["suite"], [sorted(v["flips"]) for v in data["verdicts"]],
           [bit for bit in ("tide-check", "quay") if bit in json.dumps(data)]),
          (False, "2030-03-14-090000-private-ab12", "private", [["#1", "#2"]], []),
          "a private suite's name leaves the run id and the file name; a flipped case is named by its place too")
    # A suite whose every case says `"private": false` keeps its names; a mixed one keeps only the shared ids.
    report, manifest, made = run_with("shared", ["tide-check", "no-trigger"], ["plain", "plain"], "yes", shared=("tide-check", "no-trigger"))
    data = json.loads(made.read_text())
    check((data["suite"], sorted(data["cases"]), data["run_id"]), ("quaysecret", ["no-trigger", "tide-check"], "shared"), "a public suite keeps its names")
    report, manifest, made = run_with("mixed", ["tide-check", "no-trigger"], ["plain", "plain"], "yes", shared=("no-trigger",))
    data = json.loads(made.read_text())
    check((data["suite"], sorted(data["cases"]), "tide-check" in made.read_text()), ("private", ["#1", "no-trigger"], False),
          "a mixed suite: the shared id stays, the private one is its place, the suite is private")
    # The scrub blocks: nothing is written, and the report says why.
    words = tmp / "summaries/words.txt"
    words.write_text("tide-check\n")
    report, manifest, made = run_with("blocked", ["tide-check"], ["plain"], "yes", scrub=words, shared=("tide-check",))
    line = next(l for l in report.splitlines() if l.startswith("Summary for the repository"))
    check((made.exists(), line.startswith("Summary for the repository: NOT WRITTEN"), "on the private word list" in line, "tide-check" in line,
           manifest["summary"].startswith("NOT WRITTEN")), (False, True, True, False, True),
          "a summary the scrub blocks is not written, and the report names the rule, not the blocked text")
    # A private word in a string that JSON would escape (a non-ASCII letter, a word split by a line
    # break) is still found: the scrub reads the text as written and every string as it decodes.
    words.write_text("Églantine\nblue parcel\n")
    for ref, cli in (("origin/Églantine", "2.1.0"), ("origin/main", "2.1.0 blue\nparcel")):
        out = tmp / "summaries" / f"escaped-{len(ref)}"
        report, manifest, made = run_with(out.name, ["tide-check"], ["plain"], "yes")
        made.unlink()
        data = agents.load_json(out / "manifest.json")
        data["versions"]["old"]["ref"], data["agents"]["claude"]["cli"] = ref, cli
        agents.write_json(out / "manifest.json", data)
        config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_SCRUB={words}\n")
        try:
            report = score.finish(out, final=True)
        finally:
            config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\n")
        line = next(l for l in report.splitlines() if l.startswith("Summary for the repository"))
        check((made.exists(), "NOT WRITTEN" in line, "glantine" in line, "parcel" in line), (False, True, False, False),
              f"a private word behind a JSON escape blocks the summary, and the line does not quote it ({ref})")
    # Nothing in the summary step can cost the run its report or its complete mark.
    with patch.dict(sys.modules, {"feedback": None}):
        report, manifest, made = run_with("no-feedback", ["tide-check"], ["plain"], "yes")
    check((made.exists(), "Summary for the repository: NOT WRITTEN: ModuleNotFoundError" in report, manifest["complete"], report.rstrip().splitlines()[-1][:2]),
          (False, True, True, "**"), "the feedback tool missing: no summary, and the report and the complete mark stand")
    with patch.object(score, "summary", side_effect=KeyError("plugin")):
        report, manifest, made = run_with("broken", ["tide-check"], ["plain"], "yes")
    check((made.exists(), "NOT WRITTEN: KeyError" in report, manifest["complete"]), (False, True, True), "a summary that cannot be built: the same")
    # A scorer with columns: its scores per case, under the names the scorer gives them.
    scored = tmp / "scoring"
    spec = suites.load_suite(FIX / "retrieval-cases.json")
    rows, failed = score.read_runs(scored, spec, WORKSPACE, score.planned(agents.load_json(scored / "manifest.json")))
    data = score.summary(agents.load_json(scored / "manifest.json"), spec, rows, failed, [], {})
    one = next(iter(next(iter(next(iter(data["cases"].values())).values())).values()))
    check((list(one["scores"]), json.loads(json.dumps(data)) == data), ([name for name, _ in scorers.get("retrieval").COLUMNS], True),
          "retrieval: the scorer's columns per case, and the summary is plain JSON")
    # The summary a run wrote into a path version's folder is no change to that version.
    source = repo / "plugins" / PLUGIN
    (source / ".compound/evals/results").mkdir(parents=True, exist_ok=True)
    (source / ".compound/evals/results/earlier.json").write_text("{}\n")
    resolved = vs.resolve(dict(kind="path", path=str(source)), PLUGIN, repo, tmp / "summaries/stage")
    check((resolved["dirty"], (resolved["folder"] / ".compound/evals/results").exists()), (False, False),
          "a path version with a summary in it: not dirty, and the copy leaves the summaries out")
    report, manifest, made = run_with("unreadable", ["tide-check"], ["plain"], "yes", scrub=tmp / "summaries/missing.txt")
    check((made.exists(), "Summary for the repository: NOT WRITTEN" in report), (False, True), "a scrub list that cannot be read: not written")
    report, manifest, made = run_with("partial", ["tide-check"], ["plain"], "yes", complete=False)
    check((made.exists(), "not written: the run is not complete" in report), (False, True), "an incomplete run leaves no summary")
    # A run from before the checkout was recorded: never written to the first configured checkout, and the report says so.
    report, manifest, made = run_with("legacy", ["tide-check"], ["plain"], "yes", checkout="legacy")
    check((made.exists(), "Summary for the repository: not written: the run records no checkout" in report), (False, True),
          "a legacy run with no checkout field: no summary, and a line that says why")
    # The measured main checkout does not list the plugin (it is only on a linked worktree's branch): a line says so.
    bare = tmp / "summaries/bare-main"
    bare.mkdir()
    run.git(bare, "init", "-q")
    config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_COMPOUND_REPO={bare}\nATLAS_MACHINE=box-a\n")
    report, manifest, made = run_with("worktree-only", ["tide-check"], ["plain"], "yes", checkout=bare)
    check((made.exists(), "Summary for the repository: not written: the main checkout does not list the plugin" in report, str(bare) in report),
          (False, True, False), "a main checkout that does not list the plugin: no summary, and a line that says why, with no path")
    # A plugin no configured checkout lists: no summary, and no line about it.
    config.write_text("ATLAS_MACHINE=box-a\n")
    report, manifest, made = run_with("unlisted", ["tide-check"], ["plain"], "yes", checkout=None)
    check((made.exists(), "Summary for the repository" in report, manifest.get("summary")), (False, False, None),
          "no configured checkout: nothing written in any plugin folder")
    shutil.rmtree(folder)


def plugin_eval_checks(tmp, repo):
    """The importer for `claude plugin eval` results: a recorded result, no model call."""
    recorded = FIX / "plugin-eval" / "aggregate-result.json"
    out = tmp / "native-out"
    (out / "raw").mkdir(parents=True)
    shutil.copyfile(recorded, out / "raw/aggregate-result.json")
    version = dict(kind="path", path="/p/tide-desk", commit=None, tree_sha256="3" * 64)
    manifest = plugin_eval.import_result(out, "tide-desk", "v", version, exit_code=0, started="2030-03-14T09:00:00Z")
    result = agents.load_json(recorded)
    cases = [c["name"] for c in result["cases"]]
    check((manifest["run_id"], manifest["machine"], manifest["plugin"], manifest["suite"], manifest["scorer"], manifest["status"], manifest["complete"]),
          ("native-out", "box-a", "tide-desk", "plugin-eval", "plugin-eval", "complete", True), "manifest of a native run")
    check(manifest["derived_rows"], {name: len((out / "derived" / f"{name}.jsonl").read_text().splitlines()) for name in ("trials", "pairs")},
          "and the rows of each derived file")
    check((sorted(manifest["versions"]), manifest["versions"]["none"]["kind"], manifest["baseline"], list(manifest["agents"]), manifest["cases"]),
          (["none", "v"], "none", "none", ["claude"], len(cases)), "the two arms are two versions")
    check((manifest["agents"]["claude"]["cli"], manifest["native"]["overallScore"], manifest["native"]["casesPassed"], manifest["native"]["exit_code"]),
          (result["claudeVersion"], result["aggregates"]["overallScore"], result["aggregates"]["casesPassed"], 0), "the native aggregates are kept")
    rows = [json.loads(line) for line in (out / "derived/trials.jsonl").read_text().splitlines()]
    runs = sum(len(c["arms"].get(arm) or []) for c in result["cases"] for arm in ("with", "without"))
    check((len(rows), {(r["run_id"], r["machine"], r["plugin"], r["suite"], r["agent"]) for r in rows}),
          (runs, {("native-out", "box-a", "tide-desk", "plugin-eval", "claude")}), "one row per arm run, with run id and machine")
    check((manifest["native"]["declared_runs"], manifest["native"]["plugins"], manifest["native"]["root"]),
          (runs, result["suite"]["plugins"], result["suite"]["root"]), "what the result declares and where it came from are kept")
    check(sorted({r["version"] for r in rows}), ["none", "v"], "arms as versions")
    check(all(r["status"] == "ok" and isinstance(r["passed"], bool) and isinstance(r["score"], (int, float)) for r in rows), True, "pass and score per run")
    check({r["case"] for r in rows}, set(cases), "cases by name")
    check(manifest["counts"], dict(ok=len(rows)), "counts")
    pairs = [json.loads(line) for line in (out / "derived/pairs.jsonl").read_text().splitlines()]
    check(sorted({(p["level"], p["a"], p["b"]) for p in pairs}), [("case", "none", "v")], "case pairs: the plugin against no plugin")
    check(len(pairs), len(cases), "one pair per case")
    check((out / "report.md").is_file(), True, "a short report")
    # Cases kept in <plugin>/.compound/evals/ come back with their folder in the id: `.compound/evals/<case>`.
    nested, deep = json.loads(json.dumps(result)), tmp / "native-nested"
    for case in nested["cases"]:
        case["name"], case["dir"] = f".compound/evals/{case['name']}", f".compound/{case['dir']}"
    (deep / "raw").mkdir(parents=True)
    agents.write_json(deep / "raw/aggregate-result.json", nested)
    made = plugin_eval.import_result(deep, "tide-desk", "v", version, exit_code=0)
    rows = [json.loads(line) for line in (deep / "derived/trials.jsonl").read_text().splitlines()]
    check((made["complete"], made["case_ids"], {r["case"] for r in rows}, len((deep / "derived/pairs.jsonl").read_text().splitlines()),
           all(f"| .compound/evals/{name} |" in (deep / "report.md").read_text() for name in cases),
           sorted(p.name for p in deep.iterdir() if p.is_dir())),
          (True, [f".compound/evals/{name}" for name in cases], {f".compound/evals/{name}" for name in cases}, len(cases), True, ["derived", "raw"]),
          "case ids with their .compound/evals/ folder: imported whole, and no folder is made from an id")

    # Complete means: exit code 0, the shape of a result, and every arm run the result declares.
    def imported(data, exit_code=0, plugin="tide-desk"):
        agents.write_json(out / "raw/aggregate-result.json", data)
        made = plugin_eval.import_result(out, plugin, "v", version, exit_code=exit_code)
        return made["status"], made["complete"]

    short = json.loads(json.dumps(result))
    short["cases"][0]["arms"]["without"].pop()
    for label, data, code in [("a partial native run", dict(result, partial=True, partialReason="cost ceiling"), 2),
                              ("a case below the threshold (exit code 1)", result, 1), ("a result imported with no exit code", result, None),
                              ("fewer arm runs than the result declares", short, 0)]:
        check(imported(data, code), ("failed", False), f"{label} is never complete")
    check(imported(result), ("complete", True), "the same result with exit code 0 is")
    twice = json.loads(json.dumps(result))
    twice["cases"][1]["name"] = twice["cases"][0]["name"]
    lopsided = json.loads(json.dumps(result))
    lopsided["cases"][0]["arms"] = {"with": [*result["cases"][0]["arms"]["with"], *result["cases"][0]["arms"]["without"]]}
    fewer = json.loads(json.dumps(result))
    fewer["cases"].pop()
    for label, data in [("two cases with one name", twice), ("one arm holding the other's runs", lopsided),
                        ("a case dropped from the result", fewer)]:
        check(imported(data), ("failed", False), f"{label} is never complete")
    for label, data in [("an empty object", {}), ("no case", dict(result, cases=[])), ("a list", []), ("a case without arms", dict(result, cases=[dict(name="x", runsPerCase=1)])),
                        ("no suite", {k: v for k, v in result.items() if k != "suite"}),
                        ("a run with no outcome and no error", dict(result, cases=[dict(result["cases"][0], arms=dict(
                            result["cases"][0]["arms"], without=[{}]))] + result["cases"][1:]))]:
        raises(ValueError, lambda: imported(data), f"{label} is not a result", "does not have the shape")
    raises(ValueError, lambda: imported(result, plugin=PLUGIN), "a result of another plugin is not imported under this one's name", "not for pier-notes")
    (out / "raw/aggregate-result.json").unlink()
    raises(ValueError, lambda: plugin_eval.import_result(out, "tide-desk", "v", version, exit_code=1), "no result file", "aggregate-result.json")
    argv = plugin_eval.command(Path("/w/plugin"), out / "raw", 1.5, ["--runs", "1"])
    check((argv[:4], "--no-publish" in argv, argv[argv.index("--max-cost-usd") + 1], argv.count("--max-cost-usd"), argv[argv.index("--output-dir") + 1], argv[-2:]),
          (["claude", "plugin", "eval", "/w/plugin"], True, "1.5", 1, str(out / "raw"), ["--runs", "1"]), "the native command never publishes, under one cost ceiling")
    for extra in (["--publish-report"], ["--output-dir", "/x"], ["--no-publish"], ["--json"], ["--max-cost-usd", "50"], ["--max-cost-usd=50"]):
        raises(ValueError, lambda: plugin_eval.command(Path("/w/plugin"), out / "raw", 1.5, extra), f"refuse {extra[0]}", "set by this wrapper")
    for cost in (0, -1, float("nan"), float("inf")):
        raises(ValueError, lambda: plugin_eval.command(Path("/w/plugin"), out / "raw", cost, []), f"refuse a cost ceiling of {cost}", "positive, finite")
    # The wrapper itself, driven with a stand-in for the CLI: it fails unless told not to publish.
    bin_dir = tmp / "bin"
    bin_dir.mkdir()
    (bin_dir / "claude").write_text("""#!/bin/sh
out=""; keep=""; prev=""
for a in "$@"; do
  [ "$prev" = "--output-dir" ] && out="$a"
  [ "$a" = "--no-publish" ] && keep=1
  prev="$a"
done
[ -n "$keep" ] || { echo "would publish" >&2; exit 9; }
[ -z "$ATLAS_MACHINE$ATLAS_COMPOUND_LOG" ] || { echo "Atlas keys leaked" >&2; exit 8; }
[ -z "$GIT_DIR$GIT_INDEX_FILE$GIT_WORK_TREE" ] || { echo "git pointed elsewhere" >&2; exit 7; }
[ -z "$CLAUDE_CODE_ENABLE_TELEMETRY$OTEL_LOGS_EXPORTER" ] || { echo "telemetry on" >&2; exit 6; }
printf '%s\n' "$@" > "$out/argv.txt"
cp "$FIXTURE" "$out/aggregate-result.json"
exit "${FAKE_EXIT:-0}"
""")
    (bin_dir / "claude").chmod(0o755)
    example = EXAMPLES / "tide-desk"
    env = dict(os.environ, PATH=f"{bin_dir}{os.pathsep}{os.environ['PATH']}", FIXTURE=str(recorded), ATLAS_COMPOUND_LOG="1",
               CLAUDE_CODE_ENABLE_TELEMETRY="1", OTEL_LOGS_EXPORTER="otlp")
    cli = tmp / "native-cli"
    cmd = [sys.executable, "-I", HERE / "plugin_eval.py", "--plugin", "tide-desk", "--version", f"example=path:{example}",
           "--out", cli, "--max-cost-usd", "1.5", "--trust-plugin", "--", "--runs", "1"]
    digest = vs.tree_digest(example)
    done = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, text=True)
    check(done.returncode, 0, done.stderr)
    argv = (cli / "raw/argv.txt").read_text().splitlines()
    check((argv[:2], argv[2].startswith(str(run.work_dir(cli))), "--no-publish" in argv, argv[argv.index("--max-cost-usd") + 1], argv.count("--max-cost-usd"),
           "--trust-plugin" in argv, argv[-2:]), (["plugin", "eval"], True, True, "1.5", 1, True, ["--runs", "1"]),
          "what the wrapper really runs: a copy of the plugin, unpublished, with exactly one cost ceiling")
    manifest = agents.load_json(cli / "manifest.json")
    check((manifest["status"], manifest["complete"], manifest["versions"]["example"]["kind"], manifest["versions"]["example"]["tree_sha256"],
           manifest["native"]["exit_code"], manifest["verdicts"][0]["label"]), ("complete", True, "path", digest, 0, "No evidence"), "a wrapped run")
    check((cli / "report.md").read_text().rstrip().splitlines()[-1].startswith("**No evidence**: `example` against the baseline `none` on claude. Cases: 1 won, 0 lost, 1 tied."),
          True, "the wrapped run's report ends with the label")
    check((vs.tree_digest(example), run.work_dir(cli).exists(), list(run.registry().glob("*.json")), agents.load_json(cli / "journal.json")),
          (digest, False, [], []), "the plugin folder is untouched, the work area and the registry entry are gone")
    # A results folder that holds a native result is never run into again, and a refused command touches nothing.
    kept = [(cli / name).read_bytes() for name in ("raw/aggregate-result.json", "manifest.json")]
    costly = [*cmd[:cmd.index("--max-cost-usd") + 1], "nan", *cmd[cmd.index("--max-cost-usd") + 2:]]
    for label, argv, text in [("a second run into the same folder", cmd, "already holds a native result"),
                              ("a flag that would publish", cmd + ["--publish-report"], "set by this wrapper"),
                              ("a second cost ceiling after --", cmd + ["--max-cost-usd", "500"], "set by this wrapper"),
                              ("a cost ceiling that is not a number", costly, "positive, finite"),
                              ("an import over a run filed with its exit code", [*cmd[:cmd.index("--")], "--import-only", *cmd[cmd.index("--"):]],
                               "already filed with its exit code"),
                              ("results in a checkout that does not ignore them", [*cmd[:cmd.index("--out") + 1], repo / "native-results", *cmd[cmd.index("--out") + 2:]],
                               "git does not ignore it")]:
        refused = subprocess.run(argv, cwd=tmp, env=dict(env, FAKE_EXIT="1"), capture_output=True, text=True)
        check((refused.returncode != 0, text in refused.stderr, [(cli / name).read_bytes() for name in ("raw/aggregate-result.json", "manifest.json")] == kept,
               (repo / "native-results").exists()), (True, True, True, False), f"{label} stops before anything is touched: {refused.stderr}")

    def fresh(name):
        return [*cmd[:cmd.index("--out") + 1], tmp / name, *cmd[cmd.index("--out") + 2:]]

    # Two runs into one folder: the second passes the first look, then the first fills the folder before the lock is free.
    raced = tmp / "native-raced"
    flock = plugin_eval.fcntl.flock
    def late(fd, how):
        if str(raced) in str(getattr(fd, "name", "")):  # the results folder's own lock, not the registry's
            (raced / "raw").mkdir(parents=True, exist_ok=True)
            (raced / "raw/aggregate-result.json").write_text("the first run's result")
        return flock(fd, how)
    with patch.object(plugin_eval.fcntl, "flock", late), patch.dict(os.environ, PATH=env["PATH"], FIXTURE=str(recorded)):
        raises(ValueError, lambda: plugin_eval.main([str(a) for a in fresh("native-raced")[3:]]), "a folder filled while waiting for its lock",
               "already holds a native result")
    check(((raced / "raw/aggregate-result.json").read_text(), (raced / "manifest.json").exists()), ("the first run's result", False),
          "the first run's result is untouched")

    # Telemetry turned on in your settings file or in managed settings stops the native command before anything is made.
    user = tmp / "home/.claude/settings.json"
    user.parent.mkdir(exist_ok=True)
    user.write_text('{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"yes"}}')
    with patch.dict(os.environ, PATH=env["PATH"], FIXTURE=str(recorded)):
        raises(ValueError, lambda: plugin_eval.main([str(a) for a in fresh("native-telemetry")[3:]]), "telemetry on in your settings file",
               "CLAUDE_CODE_ENABLE_TELEMETRY on")
    check((tmp / "native-telemetry").exists(), False, "and nothing is made")
    user.unlink()

    low = subprocess.run(fresh("native-low"), cwd=tmp, env=dict(env, FAKE_EXIT="1"), capture_output=True, text=True)
    manifest = agents.load_json(tmp / "native-low/manifest.json")
    check((low.returncode, manifest["complete"], manifest["status"], "exit code 1" in manifest["error"], manifest["verdicts"][0]["label"]),
          (1, False, "failed", True, "No evidence"), "a case below the threshold: the native exit code, and not a complete run")
    filed = (tmp / "native-low/manifest.json").read_bytes()
    again = subprocess.run([*fresh("native-low")[:fresh("native-low").index("--")], "--import-only"], cwd=tmp, env=env, capture_output=True, text=True)
    check((again.returncode != 0, "already filed" in again.stderr, (tmp / "native-low/manifest.json").read_bytes() == filed), (True, True, True),
          "a failed run filed with its exit code is not imported again either: its exit code stays")
    agents.write_json(tmp / "short.json", short)
    rejected = subprocess.run(fresh("native-short"), cwd=tmp, env=dict(env, FIXTURE=str(tmp / "short.json"), FAKE_EXIT="0"), capture_output=True, text=True)
    check((rejected.returncode, agents.load_json(tmp / "native-short/manifest.json")["complete"]), (1, False),
          "a live result the wrapper rejects exits non-zero, though the native command exited 0")
    for spec in ("none=path:" + str(example), "none"):
        named = subprocess.run([*fresh("native-none")[:fresh("native-none").index("--version") + 1], spec,
                                *fresh("native-none")[fresh("native-none").index("--version") + 2:]], cwd=tmp, env=env, capture_output=True, text=True)
        check((named.returncode != 0, "`none` is the native arm" in named.stderr, (tmp / "native-none").exists()), (True, True, False),
              f"the label `none` is reserved, before the results folder is made: {spec}")
    absent = subprocess.run(fresh("native-absent"), cwd=tmp, env=dict(env, FIXTURE=str(tmp / "missing.json"), FAKE_EXIT="1"), capture_output=True, text=True)
    check((absent.returncode != 0, agents.load_json(tmp / "native-absent/manifest.json")["status"], run.work_dir(tmp / "native-absent").exists(),
           (tmp / "native-absent/raw" / plugin_eval.RESULT).exists()), (True, "failed", False, False), "a native run that wrote no result is a failed run, cleaned up")
    # The default command: the configured source as the version, results in its private folder.
    config = Path(os.environ["ATLAS_CONFIG"])
    config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_MACHINE=box-a\n")
    mine = json.loads(json.dumps(result))
    mine["suite"]["plugins"][0]["name"] = PLUGIN
    agents.write_json(tmp / "pier-result.json", mine)
    root, state = repo / ".compound/.local/pier-notes/evals/box-a", git_state(repo)
    before = set(root.iterdir())
    done = subprocess.run([sys.executable, "-I", HERE / "plugin_eval.py", "--plugin", PLUGIN], cwd=tmp, env=dict(env, FIXTURE=str(tmp / "pier-result.json")),
                          capture_output=True, text=True)
    check(done.returncode, 0, done.stderr)
    made, = set(root.iterdir()) - before
    manifest = agents.load_json(made / "manifest.json")
    check((re.fullmatch(r"\d{4}-\d\d-\d\d-\d{6}-plugin-eval-[0-9a-f]{4}", made.name) is not None, manifest["complete"], manifest["versions"]["current"]["path"],
           (made / "raw/argv.txt").read_text().splitlines()[2].startswith(str(run.work_dir(made))), git_state(repo) == state),
          (True, True, str(repo / "plugins/pier-notes"), True, True), "the default command runs a copy of the configured source and keeps its results in its private folder")
    # With --repo, the default version is that checkout's copy of the plugin, and its results stay there.
    fork = tmp / "native-fork"
    seed_repo(fork, "native fork, ")
    config.write_text(f"ATLAS_COMPOUND_REPO={repo}\nATLAS_COMPOUND_REPO={fork}\nATLAS_MACHINE=box-a\n")
    before = set(root.iterdir())
    done = subprocess.run([sys.executable, "-I", HERE / "plugin_eval.py", "--plugin", PLUGIN, "--repo", fork], cwd=tmp,
                          env=dict(env, FIXTURE=str(tmp / "pier-result.json")), capture_output=True, text=True)
    made, = (fork / ".compound/.local/pier-notes/evals/box-a").iterdir()
    check((done.returncode, agents.load_json(made / "manifest.json")["versions"]["current"]["path"], set(root.iterdir()) == before),
          (0, str(fork / "plugins/pier-notes"), True), f"--repo picks the default version and the results folder: {done.stderr[-300:]}")
    shutil.rmtree(fork)
    config.write_text("ATLAS_MACHINE=box-a\n")
    template = (HERE.parents[1] / "setup/templates/compound-readme.md").read_text(encoding="utf-8")
    check(((example / ".claude-plugin/plugin.json").is_file(), sorted(p.name for p in (example / ".compound/evals").iterdir()),
           (example / ".compound/README.md").read_text(encoding="utf-8") == template, (example / "evals").exists()),
          (True, ["no-trigger", "slack-water"], True, False), "the shipped example suite, in the example's .compound/evals/ with setup's README")
    skills_root = HERE.parents[1]
    check([p for p in skills_root.rglob("SKILL.md") if p.parent.parent != skills_root], [],
          "no SKILL.md below the plugin's skills/ folder but its own skills': Codex and Grok would load the example's as a skill of this plugin")


def judge_checks(tmp):
    """The optional judges: what each one is started with and what is left afterwards. Stand-ins, no model call."""
    argv = score.judge_command("codex", "P", Path("/w/answer"), "{}")
    check((argv[:2], "--ephemeral" in argv, argv[argv.index("-s") + 1], argv[argv.index("-o") + 1], argv[-1], "--ignore-user-config" in argv,
           "--ignore-rules" in argv), (["codex", "exec"], True, "read-only", "/w/answer", "P", True, True),
          "the Codex judge keeps no session, may only read, and loads no config or rule file")
    argv = score.judge_command("sonnet", "P", Path("/w/answer"), '{"enabledPlugins":{}}')
    check((argv[argv.index("--tools") + 1], "--strict-mcp-config" in argv, "--mcp-config" in argv, "--no-session-persistence" in argv, argv[argv.index("--settings") + 1],
           "--safe-mode" in argv), ("", True, False, True, '{"enabledPlugins":{}}', True),
          "the Claude judge has no tool, no MCP server, keeps no session and runs in safe mode (no CLAUDE.md, skill, plugin or hook)")
    out = tmp / "judged"
    unpack(out)
    before = (out / "manifest.json").read_bytes()
    # A judge is sent the case, the answers and the tool text: a case is private unless its file says `"private": false`.
    raises(ValueError, lambda: score.finish(out, cases=FIX / "retrieval-cases.json", workspace=WORKSPACE, judge=True),
           "--judge with no case marked shareable", '"private": false, and no case')
    check(((out / "manifest.json").read_bytes() == before, run.work_dir(out).exists(), list(run.registry().glob("*.json"))), (True, False, []),
          "and nothing is registered, copied or written")
    raw = agents.load_json(FIX / "retrieval-cases.json")
    bad = tmp / "private-word.json"
    agents.write_json(bad, dict(raw, cases=[dict(raw["cases"][0], private="no")]))
    raises(ValueError, lambda: suites.load_suite(bad), "`private` takes true or false only", "`private` is true or false")
    shared = tmp / "shared-cases.json"
    agents.write_json(shared, dict(raw, cases=[dict(c, private=False) if c["id"] != "c01" else c for c in raw["cases"]]))
    sha = hashlib.sha256(shared.read_bytes()).hexdigest()
    run.update(out, cases_path=str(shared), cases_sha256=sha, cases_sha256_end=sha)
    out.chmod(0o755)
    before = (out / "manifest.json").read_bytes()
    raises(ValueError, lambda: score.finish(out, cases=shared, workspace=WORKSPACE, judge=True),
           "judges never run from a folder that is not private", "not a private folder of yours")
    check(((out / "manifest.json").read_bytes() == before, run.work_dir(out).exists(), list(run.registry().glob("*.json"))), (True, False, []),
          "and nothing is registered, copied or written")
    out.chmod(0o700)
    before = (out / "manifest.json").read_bytes()
    for attr, name, text in [("CLAUDE_MANAGED", "managed-settings.json", '{"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"true"}}'),
                             ("CODEX_SYSTEM", "requirements.toml", '[otel]\ntrace_exporter = "otlp-grpc"\n')]:
        pins = tmp / f"pins-{attr}"
        pins.mkdir()
        (pins / name).write_text(text)
        with patch.object(run, attr, pins):
            raises(ValueError, lambda: score.finish(out, cases=shared, workspace=WORKSPACE, judge=True),
                   f"telemetry pinned on in {name} stops the judges", "judge would send the run")
        check(((out / "manifest.json").read_bytes() == before, run.work_dir(out).exists(), (out / "judge").exists()), (True, False, False),
              f"and no judge is asked ({name})")
    log, bin_dir = tmp / "judge-log", tmp / "judge-bin"
    bin_dir.mkdir()
    vote = '{"answer_winner":"A","trajectory_winner":"tie","overall_winner":"A","answer_scores":{"A":7,"B":5},"reason":"r"}'
    (bin_dir / "codex").write_text("""#!/bin/sh
out=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
mode=$(stat -c %a "$CODEX_HOME/auth.json" 2>/dev/null || stat -f %Lp "$CODEX_HOME/auth.json")
printf '%s\\n' "$CODEX_HOME" "$mode" "$(ls -A "$CODEX_HOME" | tr '\\n' ' ')" "$(wc -c < "$CODEX_HOME/config.toml" | tr -d ' ')" "$PWD" "$(ls -A "$PWD" | wc -l | tr -d ' ')" > "$JUDGE_LOG.codex"
printf '%s' "$$" > "$JUDGE_LOG.pid"
# the harness writes the child down once it has its process id and start time: wait for it (a fast start beats it)
i=0; while ! grep -q '"child"' "$JUDGE_OUT/journal.json" 2>/dev/null && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done
cp "$JUDGE_OUT/journal.json" "$JUDGE_LOG.journal"
printf '%s' '""" + vote + """' > "$out"
""")
    (bin_dir / "claude").write_text("""#!/bin/sh
printf '%s\\n' "$@" > "$JUDGE_LOG.claude"
printf '%s' '""" + json.dumps(dict(result=vote)) + """'
""")
    for name in ("codex", "claude"):
        # The judges get no variable of the test: the shims carry their folders in their own text, and write down what they got.
        text = (bin_dir / name).read_text().replace('"$JUDGE_LOG', f'"{log}').replace('"$JUDGE_OUT', f'"{out}')
        (bin_dir / name).write_text(text.replace("#!/bin/sh\n", f"#!/bin/sh\nenv > '{log}.{name}-env'\n", 1))
        (bin_dir / name).chmod(0o755)
    work = run.work_dir(out)
    gateway = {"ANTHROPIC_BASE_URL": "https://gateway.example.invalid", "OPENAI_BASE_URL": "https://gateway.example.invalid",
               "CLAUDE_CODE_USE_BEDROCK": "1", "ANTHROPIC_MODEL": "other", "JUDGE_CANARY": "kestrel" + "4417"}
    with patch.dict(os.environ, {"PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", **gateway}):
        score.finish(out, cases=shared, workspace=WORKSPACE, judge=True)
    for name in ("codex", "claude"):
        seen_env = dict(line.split("=", 1) for line in Path(f"{log}.{name}-env").read_text().splitlines() if "=" in line)
        check(([k for k in gateway if k in seen_env], "HOME" in seen_env, "PATH" in seen_env), ([], True, True),
              f"the {name} judge gets no gateway, provider or other variable of yours, only where its sign-in and programs are")
    home, mode, held, config, cwd, files = Path(f"{log}.codex").read_text().splitlines()
    check((home, mode, held.split(), config, Path(cwd).parent, files), (str(work / "codexhome-judge"), "600", ["auth.json", "config.toml"], "0", work, "0"),
          "the Codex judge signs in from a copy of the credentials in a home of its own: no config, no plugin, an empty folder")
    seen = [e for e in agents.load_json(f"{log}.journal") if e["action"] == "child"]
    check([(e["pid"], bool(e["started"])) for e in seen], [(int(Path(f"{log}.pid").read_text()), True)],
          "a judge is in the journal while it runs, with its start time")
    said = Path(f"{log}.claude").read_text().split("\n")
    off = json.loads(said[said.index("--settings") + 1])["enabledPlugins"]
    check((said[said.index("--tools") + 1], "--strict-mcp-config" in said, "--no-session-persistence" in said, sorted(off), set(off.values())),
          ("", True, True, sorted(vs.inventory()), {False}), "the Claude judge is started with no tool, no MCP server, no session and every installed plugin off")
    ok = [json.loads(line) for line in (out / "derived/trials.jsonl").read_text().splitlines()]
    ok = {(r["agent"], r["case"], r["rep"], r["version"]) for r in ok if r["status"] == "ok"}
    matched = sum((a, c, r, "pr") in ok for a, c, r, v in ok if v == "main")
    kept = sum((a, c, r, "pr") in ok for a, c, r, v in ok if v == "main" and c != "c01")
    check((work.exists(), agents.load_json(out / "journal.json"), list(run.registry().glob("*.json")), "## Blind judges" in (out / "report.md").read_text(),
           len(list((out / "judge").rglob("*.json"))), matched, kept), (False, [], [], True, 2 * kept, 11, 8),
          "the judge's home and its credentials are gone; two votes per matched pair of a shared case are kept")
    said = "\n".join(Path(f"{log}.claude").read_text().split("\n"))
    check((list((out / "judge").rglob("c01")), "Which build runs on the Quay tally board?" in said, "1 private cases were not" in (out / "report.md").read_text()),
          ([], False, True), "the private case is never sent to a judge, and the report says so")
    # A scoring killed while the judges ran is found and undone like a killed run.
    journal = run.Journal(out)
    entry = run.register(out, journal.work)
    journal.add("work", path=journal.work)
    journal.work.mkdir(parents=True)
    run.prepare_codex(tmp / "home/.codex", journal.work / "codexhome-judge", [], bare=True)
    check((journal.work / "codexhome-judge/auth.json").is_file(), True, "a judge's credentials copy, left by a kill")
    with patch.object(run.LOG, "warning"):
        check((run.recover_others(), journal.work.exists(), entry.exists()), ([], False, False), "and removed by the next recovery")


def main():
    for name in [k for k in os.environ if k.startswith("ATLAS_")] + ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"]:
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        (tmp / "home").mkdir()
        # Pinned before the first check runs: nothing below can reach the real home, state or cache.
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), XDG_CACHE_HOME=str(tmp / "cache"),
                          ATLAS_CONFIG=str(tmp / "atlas.env"), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        (tmp / "atlas.env").write_text("ATLAS_MACHINE=box-a\n")
        # Git is pointed at a decoy repository, the way a git hook points it at its own: nothing may land there.
        decoy = tmp / "decoy"
        seed_repo(decoy, "decoy, ")  # no commit in common with the repository under test
        os.environ.update(GIT_DIR=str(decoy / ".git"), GIT_INDEX_FILE=str(decoy / ".git/index"), GIT_WORK_TREE=str(decoy))
        untouched = git_state(decoy)
        run.CLAUDE_MANAGED, run.CODEX_SYSTEM = tmp / "no-claude-managed", tmp / "no-codex-system"  # never the machine's own
        classification()
        scoring(tmp)
        suites_and_prompts(tmp)
        content_scorer()
        decide(tmp)
        repo, new = version_checks(tmp)
        config_checks(tmp, new)
        recovery(tmp)
        capture_checks(tmp)
        base, env, cases, gate = runner_cli(tmp, repo)
        killed_run(tmp, base, env, cases, gate)
        results_paths(tmp, repo, base, env)
        summary_checks(tmp, repo)
        plugin_eval_checks(tmp, repo)
        judge_checks(tmp)
        check(git_state(decoy), untouched, "with git pointed at another repository by the environment, that repository is untouched")
        check(sorted(p.name for p in tmp.iterdir() if p.name in ("state", "cache", "home")), ["cache", "home", "state"], "state, cache and home are the throwaway ones")
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
