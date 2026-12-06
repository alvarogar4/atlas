"""Checks for the analytics tools: `uv run --no-project --no-config --python 3.13 --quiet python -I selftest.py`.

Builds a throwaway world (a config, a data folder, a marketplace checkout with one plugin, a
second machine's tree) and checks what query.py and pull.py make of it: the tables and views on
an empty data folder and on a generated log, every query of ../reference/queries.md, both places
eval runs live in, the feedback entries, the lock on DuckDB, and the merge of a second machine's
files. The data is made by the tools that write it, so a change of shape there fails here: the
log by the hook's own record builder (../../../scripts/log_record.py), feedback entries by the
feedback tool's own writer (../../feedback/tools/feedback.py), eval runs by the harness itself
(../../evals/harness: its stand-in trials scored by score.py, and a `claude plugin eval` result
imported by plugin_eval.py, both from the harness's own fixtures). Next to them sit files no
tool wrote (odd, broken, hostile), to show what a query does with them. Every id, path and name
below is invented; the real config, the real home and the network are never touched.

    selftest.py --captures FOLDER   also replay real hook events (FOLDER/claude.jsonl,
                                    codex.jsonl, grok.jsonl) through the hook and run every
                                    cookbook query on what it logged

The checks that need DuckDB are skipped, and counted as skipped, when `duckdb` is not installed;
those of pull.py, when `rsync` is not. Every other check runs without either.
"""
import sys

sys.dont_write_bytecode = True

import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parents[2]
HARNESS = PLUGIN / "skills" / "evals" / "harness"
sys.path[:0] = [str(HERE), str(PLUGIN / "scripts"), str(PLUGIN / "skills" / "setup" / "tools"),
                str(PLUGIN / "skills" / "feedback" / "tools"), str(HARNESS)]

import agents as harness_agents
import compound_config as cc
import feedback as fb
import log_lookup
import log_record
import plugin_eval
import pull
import query
import run as harness_run
import score

COOKBOOK = HERE.parent / "reference" / "queries.md"
DAY = 86400
checks = 0

S0 = "00000000-aaaa-4bbb-8ccc-000000000000"   # laptop, Claude Code, 40 days ago
S1 = "11111111-aaaa-4bbb-8ccc-000000000001"   # laptop, Claude Code, 3 days ago
S2 = "22222222-aaaa-7bbb-8ccc-000000000002"   # laptop, Codex, 2 days ago
S3 = "33333333-aaaa-7bbb-8ccc-000000000003"   # laptop, Grok, yesterday
S3_CHILD = "33333333-aaaa-7bbb-8ccc-00000000c411"
S4 = "44444444-aaaa-4bbb-8ccc-000000000004"   # server, Claude Code, yesterday
SCORED = "2030-03-14-0900-pier"                  # the harness's fixture run, scored by score.py
NATIVE = "2030-03-15-090000-plugin-eval-ab12"    # the `claude plugin eval` fixture, imported by plugin_eval.py
NOTE = "query.sh: left out "                     # how query.sh starts a line about an input file it left out


def errors(done) -> str:
    """What a query said on stderr, without its lines about input files it left out."""
    return "\n".join(line for line in done.stderr.splitlines() if not line.startswith(NOTE))


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def duckdb_left(folder: Path) -> list:
    """The processes still running whose command line names DuckDB and a path inside `folder`:
    a DuckDB (or its watcher) that a query run from this folder left behind."""
    listed = subprocess.run(["ps", "-A", "-ww", "-o", "pid=,args="], capture_output=True, text=True, errors="replace", timeout=30).stdout
    return [line.strip()[:300] for line in listed.splitlines() if "duckdb" in line and f"{folder}{os.sep}" in line]


def gone_within(found, seconds: float) -> bool:
    """Whether `found()` comes back empty within `seconds`."""
    until = time.monotonic() + seconds
    while found():
        if time.monotonic() > until:
            return False
        time.sleep(0.1)
    return True


def no_duckdb_left(folder: Path, label: str) -> None:
    """Fail when a DuckDB started from inside `folder` is still running, after killing it: no test
    may leave one behind, passed or failed. A watcher ends a moment after its query: 2 seconds of grace."""
    gone_within(lambda: duckdb_left(folder), 2)
    left = duckdb_left(folder)
    for line in left:
        try:
            os.kill(int(line.split()[0]), signal.SIGKILL)
        except (OSError, ValueError):
            pass
    check(left, [], f"no DuckDB is left running after {label}")


def guarded(tmp: Path, test, *args):
    """Run one test, then check that it left no DuckDB running, whether it passed or failed."""
    try:
        return test(*args)
    finally:
        no_duckdb_left(tmp, test.__name__)


def tree(folder: Path) -> dict:
    """Every file under a folder with a digest of its content: to show nothing was changed."""
    return {str(p.relative_to(folder)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.rglob("*")) if p.is_file() and not p.is_symlink()}


def changed(before: dict, after: dict) -> list:
    """The files that were added, removed or rewritten between two tree() snapshots."""
    return sorted(name for name in set(before) | set(after) if before.get(name) != after.get(name))


def cookbook() -> list:
    """(question, SQL) for every query of the cookbook: each SQL block under its own `###` question."""
    found, title, block = [], None, None
    for line in COOKBOOK.read_text(encoding="utf-8").splitlines():
        if block is not None:
            if line.startswith("```"):
                found.append((title, "\n".join(block)))
                title = block = None
            else:
                block.append(line)
        elif line.startswith("#"):
            title = line[4:].strip() if line.startswith("### ") else None
        elif line.strip() == "```sql":
            check(bool(title), True, f"a SQL block of the cookbook sits under its own question (after {found[-1][0] if found else 'the start'})")
            block = []
    check(len({title for title, _ in found}), len(found), "every question of the cookbook is asked once")
    return found


def private(state: Path, repo: Path, plugin, *parts) -> Path:
    """cc.private_dir(repo, plugin, *parts) for a configured marketplace checkout: its .compound/.local/
    (`state`, the tool's XDG_STATE_HOME, plays no part there)."""
    return repo.joinpath(".compound", ".local", plugin or cc.WHOLE_CHECKOUT, *parts)


class World:
    """A throwaway config and the folders it names; run() starts the tool in it."""

    def __init__(self, tmp: Path, name: str, data_name: str = "data", machine: str = "laptop"):
        self.root = tmp / name
        self.data = self.root / data_name
        self.cfg = self.root / "atlas.env"
        self.repo = self.root / "tool-shed"
        self.temp = self.root / "temp"
        for folder in (self.root / "home", self.root / "state", self.temp, self.data):
            folder.mkdir(parents=True)
        self.lines = [f"ATLAS_COMPOUND_DATA={self.data}", f"ATLAS_MACHINE={machine}"]
        self.write()

    def write(self):
        self.cfg.write_text("\n".join(self.lines) + "\n", encoding="utf-8")

    def private(self, plugin, *parts) -> Path:
        """A private folder of the world's checkout, as its tools see it."""
        return private(self.root / "state", self.repo, plugin, *parts)

    def env(self, path=None, **more) -> dict:
        return {"PATH": os.environ.get("PATH", "") if path is None else path, "HOME": str(self.root / "home"),
                "XDG_STATE_HOME": str(self.root / "state"), "XDG_CACHE_HOME": str(self.root / "cache"),
                "ATLAS_CONFIG": str(self.cfg), "TMPDIR": str(self.temp),
                "TZ": "UTC", "AI_AGENT": "selftest", "ATLAS_SECRET_PROBE": "ENV-VALUE-TEXT", **more}

    def run(self, *args, tool="query.py", stdin=None, path=None, **more):
        return subprocess.run([sys.executable, "-I", str(HERE / tool), *args], env=self.env(path, **more), capture_output=True,
                              encoding="utf-8", input=stdin, timeout=120, cwd=self.root)

    def rows(self, sql: str) -> list:
        """The rows of one statement, as a list of maps (a line about an input file left out is not an error)."""
        done = self.run("--json", sql)
        if done.returncode or errors(done):
            raise AssertionError(f"query failed ({done.returncode}): {sql}\n{done.stderr}")
        return json.loads(done.stdout) if done.stdout.strip() else []

    def marketplace(self, skills=("demo", "old-skill", "unused", "typed")) -> Path:
        """A checkout with one plugin, `demo-plugin`, configured as a source."""
        source = self.repo / "plugins" / "demo-plugin"
        for skill in skills:
            (source / "skills" / skill).mkdir(parents=True)
            (source / "skills" / skill / "SKILL.md").write_text(f"---\nname: {skill}\ndescription: An invented skill.\n---\n", encoding="utf-8")
        (self.repo / ".claude-plugin").mkdir()
        (self.repo / ".claude-plugin" / "marketplace.json").write_text(json.dumps(
            {"name": "tool-shed", "plugins": [{"name": "demo-plugin", "source": "./plugins/demo-plugin"}]}), encoding="utf-8")
        (self.repo / ".gitignore").write_text(".local/\n", encoding="utf-8")
        subprocess.run(["git", "-C", str(self.repo), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
        self.lines.append(f"ATLAS_COMPOUND_REPO={self.repo}")
        self.write()
        return source


class Log:
    """Writes log files the way the hook does, with the hook's own record builder."""

    def __init__(self, data: Path, machine: str, brain: Path = None):
        self.data, self.machine = data, machine
        self.brain = log_lookup.Brain(str(brain), "", "") if brain else None

    def add(self, when: float, event: dict):
        record = log_record.build(event, self.machine, brain=lambda: self.brain, now=when)
        if record is None:  # an event the log does not keep (Antigravity's later model calls of a turn)
            return
        folder = self.data / "logs" / self.machine / record["ts"][:7]
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / f"{log_record.stem(record['session'])}.jsonl", "ab") as f:
            f.write(log_record.encode(record))


def claude(session, name, cwd, **fields):
    return dict(hook_event_name=name, session_id=session, cwd=cwd, **fields)


def codex(session, name, cwd, **fields):
    return dict(hook_event_name=name, session_id=session, cwd=cwd, turn_id="turn-1", model="gpt-test-1", **fields)


def grok(session, name, cwd, **fields):
    return dict(hookEventName=name, sessionId=session, cwd=cwd, workspaceRoot=cwd, **fields)


def generate(world: World, tmp: Path, now: float) -> Path:
    """A log of four sessions on `laptop` (Claude Code twice, Codex, Grok with a subagent) in the
    world's data folder, and a second machine's tree (`server`) in its own folder, to be pulled in."""
    brain = tmp / "brain"
    (brain / "inbox").mkdir(parents=True)
    (brain / "inbox" / "a.md").write_text("note\n", encoding="utf-8")
    work = str(world.repo)
    transcript = tmp / "transcript.jsonl"
    transcript.write_text("\n".join([
        json.dumps({"type": "assistant", "message": {"role": "assistant", "model": "claude-test-9", "content": []}}),
        json.dumps({"type": "cost-state", "totalCostUSD": 0.5, "modelUsage": {"claude-test-9": {
            "inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 800, "cacheCreationInputTokens": 100}}}),
    ]) + "\n", encoding="utf-8")
    rollout = tmp / "rollout-2030-01-02T03-04-05-22222222.jsonl"
    rollout.write_text(json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {
        "input_tokens": 2000, "cached_input_tokens": 1500, "output_tokens": 40}}}}) + "\n", encoding="utf-8")
    log = Log(world.data, "laptop", brain)
    # instruction files the sessions load: the checkout's CLAUDE.md and rule (a rule with `paths:`
    # loads later, so it is left out), and the AGENTS.md of the folder Codex runs in
    (world.repo / ".claude" / "rules").mkdir(parents=True)
    (world.repo / "CLAUDE.md").write_text("Be brief.\n", encoding="utf-8")
    (world.repo / ".claude" / "rules" / "a.md").write_text("Use tabs.\n", encoding="utf-8")
    (world.repo / ".claude" / "rules" / "b.md").write_text("---\npaths: src/**\n---\nLater.\n", encoding="utf-8")
    (brain / "AGENTS.md").write_text("Notes only.\n", encoding="utf-8")

    t = now - 40 * DAY
    log.add(t, claude(S0, "SessionStart", work, source="startup"))
    log.add(t + 1, claude(S0, "PostToolUse", work, tool_name="Skill", tool_use_id="t0-1", duration_ms=3,
                          tool_input={"skill": "demo-plugin:old-skill"}, tool_response={"success": True}))
    log.add(t + 2, claude(S0, "SessionEnd", work, reason="other"))

    t = now - 3 * DAY
    sub = dict(agent_id="sub1", agent_type="Explore")
    log.add(t, claude(S1, "SessionStart", work, source="startup"))
    log.add(t + 1, claude(S1, "UserPromptSubmit", work, prompt="/demo-plugin:demo run it"))
    log.add(t + 2, claude(S1, "PostToolUse", work, tool_name="Bash", tool_use_id="t1-1", duration_ms=100,
                          tool_input={"command": "echo hi"}, tool_response={"stdout": "hi\n"}))
    log.add(t + 3, claude(S1, "PostToolUseFailure", work, tool_name="Bash", tool_use_id="t1-2", duration_ms=20,
                          tool_input={"command": "ls /nowhere-zzz"}, error="Exit code 1\nls: no such file"))
    log.add(t + 4, claude(S1, "PostToolUse", work, tool_name="Skill", tool_use_id="t1-3", duration_ms=5,
                          tool_input={"skill": "demo-plugin:demo"}, tool_response={"success": True}))
    log.add(t + 5, claude(S1, "PostToolUse", work, tool_name="Bash", tool_use_id="t1-4", duration_ms=40,
                          tool_input={"command": f"grep -rn 'acme' {brain}"},
                          tool_response={"stdout": "", "returnCodeInterpretation": "No matches found"}))
    log.add(t + 6, claude(S1, "PostToolUse", work, tool_name="Bash", tool_use_id="t1-5", duration_ms=900,
                          tool_input={"command": f"cd {brain} && qmd query -c {brain.name} 'acme price'"}, tool_response={"stdout": "a\nb\n"}))
    log.add(t + 9, claude(S1, "PostToolUse", work, tool_name="Read", tool_use_id="t1-6", duration_ms=4,
                          tool_input={"file_path": str(brain / "inbox" / "a.md")},
                          tool_response={"file": {"numLines": 1}}))
    log.add(t + 10, claude(S1, "SubagentStart", work, **sub))
    log.add(t + 11, claude(S1, "PostToolUse", work, tool_name="Bash", tool_use_id="t1-7", duration_ms=10,
                           tool_input={"command": "echo sub"}, tool_response={"stdout": "sub\n"}, **sub))
    log.add(t + 12, claude(S1, "PostToolUseFailure", work, tool_name="Read", tool_use_id="t1-8", duration_ms=2,
                           tool_input={"file_path": "/nowhere-zzz.txt"}, error="File does not exist.", **sub))
    log.add(t + 13, claude(S1, "SubagentStop", work, **sub))
    log.add(t + 14, claude(S1, "PostToolUse", work, tool_name="Agent", tool_use_id="t1-9", duration_ms=3100,
                           tool_input={"description": "Look around", "prompt": "x" * 40, "subagent_type": "Explore"},
                           tool_response={"agentId": "sub1", "agentType": "Explore", "resolvedModel": "claude-test-1",
                                          "totalTokens": 1000, "totalToolUseCount": 2, "totalDurationMs": 3000}))
    log.add(t + 20, claude(S1, "UserPromptSubmit", work, prompt="thanks"))
    log.add(t + 60, claude(S1, "SessionEnd", work, reason="other", transcript_path=str(transcript)))

    t = now - 2 * DAY
    cx = lambda name, **fields: codex(S2, name, str(brain), transcript_path=str(rollout), **fields)
    log.add(t, cx("SessionStart", source="startup"))
    log.add(t + 1, cx("UserPromptSubmit", prompt="/typed now"))
    log.add(t + 2, cx("PostToolUse", tool_name="Bash", tool_use_id="t2-1", tool_response="text\n",
                      tool_input={"command": "cat /opt/plugins/demo-plugin/skills/demo/SKILL.md"}))
    log.add(t + 3, cx("PostToolUse", tool_name="Bash", tool_use_id="t2-2", tool_response="inbox/a.md\n",
                      tool_input={"command": "rg -il acme ."}))
    log.add(t + 5, cx("PostToolUse", tool_name="Bash", tool_use_id="t2-3", tool_response="note\n",
                      tool_input={"command": "sed -n 1,5p inbox/a.md"}))
    log.add(t + 6, cx("PostToolUse", tool_name="apply_patch", tool_use_id="t2-4",
                      tool_input={"command": "*** Begin Patch\n*** Add File: made.txt\n+text\n*** End Patch"},
                      tool_response="Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess.\n"))
    log.add(t + 7, cx("PostToolUse", tool_name="apply_patch", tool_use_id="t2-5",
                      tool_input={"command": "*** Begin Patch\n*** Delete File: gone.txt\n*** End Patch"},
                      tool_response="Exit code: 1\nWall time: 0 seconds\nOutput:\n"))
    del_turn = cx("SessionEnd", reason="other")
    del del_turn["turn_id"], del_turn["model"]  # Codex sends neither on a session end
    log.add(t + 8, del_turn)

    t = now - DAY
    kid = dict(subagentType="general-purpose")
    shell = lambda code: {"type": "Bash", "exit_code": code, "output": [104, 105], "timed_out": False}
    log.add(t, grok(S3, "session_start", work, source="new"))
    log.add(t + 1, grok(S3, "user_prompt_submit", work, prompt="do the thing"))
    log.add(t + 2, grok(S3, "post_tool_use", work, toolName="run_terminal_command", toolUseId="t3-1", durationMs=135,
                        toolInput={"command": "echo hi"}, toolResult=shell(0)))
    log.add(t + 3, grok(S3, "post_tool_use", work, toolName="run_terminal_command", toolUseId="t3-2", durationMs=128,
                        toolInput={"command": "ls /nowhere-zzz"}, toolResult=shell(1)))
    log.add(t + 4, grok(S3, "post_tool_use", work, toolName="read_file", toolUseId="t3-3", durationMs=4,
                        toolInput={"target_file": "/opt/plugins/demo-plugin/skills/demo/SKILL.md"},
                        toolResult={"type": "ReadFile", "FileContent": {"total_lines": 5}}))
    log.add(t + 5, grok(S3, "subagent_start", work, subagentId=S3_CHILD, subagentType="general-purpose"))
    log.add(t + 6, grok(S3_CHILD, "user_prompt_submit", work, prompt="look around", **kid))
    log.add(t + 7, grok(S3_CHILD, "post_tool_use", work, toolName="run_terminal_command", toolUseId="t3-4", durationMs=126,
                        toolInput={"command": "echo sub"}, toolResult=shell(0), **kid))
    log.add(t + 8, grok(S3_CHILD, "subagent_stop", work, subagentId=S3_CHILD, **kid))
    log.add(t + 8.5, grok(S3_CHILD, "session_end", work, reason="shutdown", **kid))
    log.add(t + 9, grok(S3, "post_tool_use", work, toolName="spawn_subagent", toolUseId="t3-5", durationMs=4473,
                        toolInput={"description": "Look around", "prompt": "y" * 30},
                        toolResult={"type": "SubagentCompleted", "subagent_id": S3_CHILD, "subagent_type": "general-purpose",
                                    "tool_calls": 1, "duration_ms": 4008}))
    log.add(t + 10, grok(S3, "session_end", work, reason="shutdown"))

    # What a log folder can also hold: none of it may break a query or show up in one.
    month = time.strftime("%Y-%m", time.gmtime(now - 3 * DAY))
    with open(world.data / "logs" / "laptop" / month / f"{S1}.jsonl", "ab") as f:
        f.write(b'this line is not JSON\n{"v":1,"ts":"2030-01-01T00:00:00.000Z","machine":"lapt\n[1,2]\n{"v":1}\n\n')
    (world.data / "logs" / "laptop" / "notes.txt").write_text("not a log\n", encoding="utf-8")
    (world.data / "logs" / "Not A Machine" / "2030-01").mkdir(parents=True)
    (world.data / "logs" / "Not A Machine" / "2030-01" / "x.jsonl").write_text('{"v":1,"ts":"2030-01-01T00:00:00Z","event":"prompt"}\n', encoding="utf-8")

    # The second machine: its own data folder, with one session and two session ids that the
    # laptop also has (the latest session of all is one of them), and a record whose `machine`
    # says another machine than the folder it sits in.
    other = tmp / "server-data"
    far = Log(other, "server", brain)
    t = now - 3 * DAY  # at the laptop's S1 moments: the same day
    far.add(t + 1, claude(S1, "UserPromptSubmit", "/srv/work", prompt="/demo-plugin:demo here too"))
    far.add(t + 4, claude(S1, "PostToolUse", "/srv/work", tool_name="Skill", tool_use_id="t5-1", duration_ms=5,
                          tool_input={"skill": "demo-plugin:demo"}, tool_response={"success": True}))
    far.add(t + 9, claude(S1, "PostToolUse", "/srv/work", tool_name="Read", tool_use_id="t5-2", duration_ms=4,
                          tool_input={"file_path": str(brain / "inbox" / "a.md")}, tool_response={"file": {"numLines": 1}}))
    t = now - DAY + 3600
    far.add(t, claude(S4, "SessionStart", "/srv/work", source="startup"))
    far.add(t + 1, claude(S4, "UserPromptSubmit", "/srv/work", prompt="/clear"))
    far.add(t + 2, claude(S4, "PostToolUse", "/srv/work", tool_name="Bash", tool_use_id="t4-1", duration_ms=50,
                          tool_input={"command": "echo far"}, tool_response={"stdout": "far\n"}))
    far.add(t + 3, claude(S4, "SessionEnd", "/srv/work", reason="other"))
    far.add(now - 3 * DAY, claude(S1, "UserPromptSubmit", "/srv/work", prompt="same id, other machine"))
    far.add(t + 3600, claude(S3, "UserPromptSubmit", "/srv/work", prompt="the latest session, an id the laptop has too"))
    wrong = log_record.build(claude(S4, "UserPromptSubmit", "/srv/work", prompt="tagged as the laptop"), "laptop", now=t + 4)
    with open(next((other / "logs" / "server").rglob(f"{S4}.jsonl")), "ab") as f:
        f.write(log_record.encode(wrong))
    return other


def eval_run(folder: Path, manifest: dict, trials: list = (), pairs: list = ()):
    (folder / "derived").mkdir(parents=True)
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    for name, rows in (("trials.jsonl", trials), ("pairs.jsonl", pairs)):
        (folder / "derived" / name).write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def generate_evals(world: World):
    """Runs in both places a run can live: in the plugin's private folder, and in compound's own data
    folder for a plugin that no configured checkout holds."""
    head = dict(machine="laptop", plugin="demo-plugin", suite="demo")
    row = lambda run, **f: dict(head, run_id=run, kind="lookup", split="dev", rep=1, **f)
    first = "2030-01-02-0900-demo"
    eval_run(world.private("demo-plugin", "evals", "laptop", first), dict(
        head, run_id=first, scorer="retrieval", status="complete", complete=True, started="2030-01-02T09:00:00Z",
        ended="2030-01-02T09:30:00Z", versions={"main": {"kind": "ref"}, "pr": {"kind": "worktree"}},
        agents={"claude": {"cli": "1.0", "model": "claude-test-9"}}, baseline="main", primary="claude", reps=1, cases=2),
        trials=[row(first, agent="claude", version="main", case="c1", status="ok", secs=10.5, passed=True, found=1, counts_grep=2,
                    graders=[{"name": "g", "ok": True}]),
                row(first, agent="claude", version="main", case="c2", status="ok", secs=12.0, passed=False, found=0, counts_grep=0),
                row(first, agent="claude", version="pr", case="c1", status="ok", secs=8.0, passed=True, found=1, counts_grep=1),
                row(first, agent="claude", version="pr", case="c2", status="timeout", secs=None, passed=None)],
        pairs=[dict(head, run_id=first, level="trial", agent="claude", case="c1", rep=1, a="main", b="pr", winner="tie"),
               dict(head, run_id=first, level="case", agent="claude", case="c1", rep=None, a="main", b="pr", winner="pr",
                    a_share=0.0, b_share=1.0)])
    second = "2030-01-03-0900-demo"
    eval_run(world.private("demo-plugin", "evals", "laptop", second), dict(
        head, run_id=second, scorer="retrieval", status="running", complete=False, started="2030-01-03T09:00:00Z", ended=None,
        versions={"main": {"kind": "ref"}}, agents={"claude": {"cli": "1.0", "model": "claude-test-9"}}),
        trials=[row(second, agent="claude", version="main", case="c1", status="ok", secs=9.0, passed=True, found="one")],
        pairs=[dict(head, run_id=second, level="case", agent="claude", case="c1", rep=None, a="main", b="pr", winner="main")])
    broken = world.private("demo-plugin", "evals", "laptop", "2030-01-05-0900-demo")
    broken.mkdir(parents=True)
    (broken / "manifest.json").write_text('{"run_id": "2030-01-05-0900-demo", "complete": tr', encoding="utf-8")
    loose = "2030-01-04-0900-loose"
    eval_run(world.data / "evals" / "loose-plugin" / "laptop" / loose, dict(
        run_id=loose, machine="laptop", plugin="loose-plugin", suite="loose", scorer="content", status="complete", complete=True,
        started="2030-01-04T09:00:00Z", ended="not a time", versions={"v1": {}}, agents={"codex": {}}),
        trials=[dict(run_id=loose, machine="laptop", plugin="loose-plugin", suite="loose", agent="codex", version="v1", case="k1",
                     rep=1, status="ok", secs=3.5, passed=True, score=0.75, failed=[]),
                dict(run_id=loose, agent="codex", version="v1", case="k2", rep="two", status="ok", secs="slow", passed="yes",
                     score=1)],
        pairs=[dict(run_id=loose, level="case", agent="codex", case="k1", a="v1", b="v1", winner="tie")])
    (world.data / "evals" / "loose-plugin" / "laptop" / loose / "derived" / "trials.jsonl").open("a").write("not JSON\n[1]\n")
    real_evals(world)


def real_evals(world: World):
    """Two runs as the harness writes them, in the data folder (their plugins have no configured
    source): its stand-in trials (fixtures/selftest-trials.json, three agents, two versions, one
    trial cut by a quota) scored by score.py, and its recorded `claude plugin eval` result
    imported by plugin_eval.py."""
    out = world.data / "evals" / "pier-notes" / "box-a" / SCORED
    for name, text in harness_agents.load_json(HARNESS / "fixtures" / "selftest-trials.json").items():
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(text, encoding="utf-8")
    for meta in (out / "raw" / "runs").glob("*.meta.json"):
        if harness_agents.load_json(meta)["status"] == "ok":
            harness_agents.write_json(meta.with_name(meta.name.removesuffix(".meta.json") + ".files.json"), [])
    cases = HARNESS / "fixtures" / "retrieval-cases.json"
    digest = hashlib.sha256(cases.read_bytes()).hexdigest()
    harness_run.update(out, cases_path=str(cases), cases_sha256=digest, cases_sha256_end=digest, versions_changed=[])
    score.finish(out, workspace=world.root)
    native = world.data / "evals" / "tide-desk" / "laptop" / NATIVE
    (native / "raw").mkdir(parents=True)
    shutil.copyfile(HARNESS / "fixtures" / "plugin-eval" / "aggregate-result.json", native / "raw" / "aggregate-result.json")
    config = os.environ["ATLAS_CONFIG"]
    os.environ["ATLAS_CONFIG"] = str(world.cfg)  # the importer tags the run with this machine
    try:
        plugin_eval.import_result(native, "tide-desk", "v", dict(kind="path", path="/p/tide-desk", commit=None, tree_sha256="3" * 64),
                                  exit_code=0, started="2030-03-15T09:00:00Z")
    finally:
        os.environ["ATLAS_CONFIG"] = config


def entry(folder: Path, session: str, issue_session: str = None, agent: str = "Claude Code", **meta):
    """An entry written by the feedback tool's own functions (the name `save` gives it, the text
    `save` and `mark` write), from the tool's entry template: the private part names `session`,
    and the issue text, which is not the entry's own record, may name another."""
    folder.mkdir(parents=True, exist_ok=True)
    meta = {"machine": "laptop", "repo": "example/tool-shed", "category": "skipped-step", **meta}  # an older category name
    private = (PLUGIN / "skills" / "feedback" / "templates" / "entry.md").read_text(encoding="utf-8")
    private = private.replace("{Title}", meta["title"]).replace("{the id, or not known}", session).replace(
        "{Claude Code, Codex, Grok or another}", agent)
    issue = "## What happened\n\nThe skill skipped a step.\n" + (f"\n- Session id: {issue_session}\n" if issue_session else "")
    path = folder / fb.entry_name(meta, meta["title"])
    path.write_text(fb.render_entry(meta, private, issue), encoding="utf-8")
    return path


def generate_feedback(world: World):
    """Entries as the feedback tool writes them, one per status, and two it did not write."""
    folder = world.private("demo-plugin", "feedback", "laptop")
    url = "https://github.com/example/tool-shed/issues/"
    entry(folder, S1, id="ab12cd34", status="pending", created="2030-01-05T10:00:00Z", plugin="demo-plugin",
          title="The skill missed a step: twice", issue_url=url + "12", issue_number=12)
    entry(folder, "not known", S2, id="cd34ef56", status="applied", created="2030-01-03T08:00:00Z", plugin="demo-plugin",
          title="Sorting drops nested items", issue_url=url + "10", issue_number=10,
          pr="https://github.com/example/tool-shed/pull/11", applied="2030-01-04T08:00:00Z")
    entry(folder, "not known", id="ef56ab12", status="dismissed", created="2030-01-02T08:00:00Z", plugin="demo-plugin",
          category="other", title="Not a problem", reason="not a problem after all", dismissed="2030-01-02T09:00:00Z")
    entry(world.private(None, "feedback", "laptop"), "not known", id="0a1b2c3d", status="draft",
          created="2030-01-01T08:00:00Z", category="missing-context", title="About the checkout")
    other = world.private(None, "feedback", "server")
    other.mkdir(parents=True)
    (other / "2030-01-06-odd-entry.md").write_text(
        "---\nstatus: 'fixed'\ndate: 2030-01-06\nthis line is not a field\nissue: https://github.com/example/tool-shed/issues/7\n"
        "pr: 9\n---\n\n- Session id: not known\n", encoding="utf-8")
    (other / "2030-01-07-no-front-matter.md").write_text("# Only a title\n", encoding="utf-8")


# --- the checks ----------------------------------------------------------------------------

def test_units(tmp: Path):
    check((query.lit("it's"), query.name('a"b')), ("'it''s'", '"a""b"'), "SQL literals and identifiers are escaped")
    # DuckDB 2.0 changes how it talks when AI_AGENT is set, and analytics runs inside an agent:
    # DuckDB gets only the variables it needs, never that one or the config's.
    saved = {k: os.environ.get(k) for k in ("AI_AGENT", "ATLAS_CONFIG")}
    os.environ.update(AI_AGENT="claude-code", ATLAS_CONFIG=str(tmp / "x.env"))
    try:
        check(sorted(k for k in query.child_env(tmp) if k not in ("TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM")), ["HOME", "PATH", "TMPDIR"],
              "DuckDB's environment: its own home and temp folder and PATH, no AI_AGENT, no config")
    finally:
        for k, v in saved.items():
            os.environ.pop(k, None) if v is None else os.environ.update({k: v})
    check([query.extra_kind(v) for v in ([], ["a"], [True, False], [1, 2], [1, 2.5], [1, "a"], [[1]], [{"a": 1}], [2 ** 70])],
          ["VARCHAR", "VARCHAR", "BOOLEAN", "BIGINT", "DOUBLE", "JSON", "JSON", "JSON", "DOUBLE"], "the type of an extra column")
    # One odd key in a result file must not break every query: DuckDB folds the case of a column's
    # name, so a key that clashes with a column already taken is skipped, and so is an empty or
    # unprintable one.
    sql = query.table("t", (("status", "VARCHAR"),), [{"status": "a", "Status": 1, "": 2, "a\nb": 3, "Extra": 4, "extra": 5, "ok": 6}], tmp)
    check(sql[sql.index("columns="):], "columns={'status': 'VARCHAR', 'Extra': 'BIGINT', 'ok': 'BIGINT'});\n",
          "an extra key that is empty, unprintable or a case variant of a column taken is no column")
    check([query.fits(v, kind) for v, kind in ((1, "BIGINT"), (True, "BIGINT"), ("1", "BIGINT"), (1.5, "DOUBLE"), (float("nan"), "DOUBLE"),
                                             ("yes", "BOOLEAN"), (False, "BOOLEAN"), ("2030-01-02", "DATE"), ("soon", "DATE"),
                                             ("2030-01-02T03:04:05.123Z", "TIMESTAMPTZ"), ("not a time", "TIMESTAMPTZ"), (5, "VARCHAR"),
                                             ([1], "JSON"))],
          [1, None, None, 1.5, None, None, False, "2030-01-02", None, "2030-01-02T03:04:05.123Z", None, None, [1]],
          "a value that does not fit its column is left empty")
    check(query.front_matter("---\nid: a1\ntitle: \"With: a colon\"\nstatus: 'open'\nnot a field\n bad key!: x\nempty:\n---\nbody: no\n"),
          {"id": "a1", "title": "With: a colon", "status": "open", "empty": ""}, "frontmatter, read tolerantly")
    check((query.front_matter("# No frontmatter\n"), query.front_matter("---\r\nid: crlf\r\n---\r\n")), ({}, {"id": "crlf"}),
          "no frontmatter, and Windows line ends")
    entries = tmp / "units" / "feedback" / "box-a"
    entries.mkdir(parents=True)
    (entries / "2030-01-08-the-words-of-a-title-0123abcd.md").write_text("---\nid: 0123abcd\nstatus: draft\nmachine: elsewhere\n---\n",
                                                                         encoding="utf-8")
    (entries / "2030-01-09-ends-like-an-id-deadbeef.md").write_text("---\nstatus: draft\n---\n", encoding="utf-8")
    check([(r["title"], r["machine"]) for r in query.feedback_rows([dict(plugin=None, folder=entries.parent)])],
          [("2030-01-08-the-words-of-a-title", "box-a"), ("2030-01-09-ends-like-an-id-deadbeef", "box-a")],
          "an entry without a title: the file name, less the entry's own id only; the machine is its folder's")
    check([query.issue_number(m) for m in ({"issue": "https://github.com/team2/demo/issues/17"}, {"issue": "#12"}, {"issue": "see 3"},
                                           {"issue_number": "40", "issue": "https://github.com/team2/demo/issues/17"},
                                           {"issue": "https://github.com/team2/demo/pull/5"})],
          [17, 12, None, 40, None], "an issue number: issue_number, else the /issues/<n> part of the address, never another number in it")
    check([query.harness(v) for v in ("Claude Code", "codex", "Grok 4", "{Claude Code, Codex, Grok or another}", "another", None)],
          ["claude", "codex", "grok", None, None, None], "an entry's agent: the one harness its Agent line names")
    names = [log_record.stem(s) + ".jsonl" for s in ("_session", "a" * 100, "x:y", "-dash", "11111111-aaaa")]
    check([bool(query.LOG_FILE.match(n)) for n in names], [True] * 5, "every file name the hook writes is read: " + ", ".join(n[:20] for n in names))
    check(bool(query.LOG_FILE.match(".hidden.jsonl")), False, "a name the hook never writes is not read")
    # pull.py: what it accepts and what it refuses, before any rsync runs. It writes only into a
    # folder analytics reads, by its real path, and never into a tag folder that is a link.
    logs = tmp / "pull" / "logs"
    (logs / "laptop").mkdir(parents=True)
    (tmp / "pull" / "evals").mkdir()
    (tmp / "pull" / "elsewhere").mkdir()
    (tmp / "pull" / "via-link").symlink_to(logs)
    (logs / "box-b").symlink_to(tmp / "pull" / "elsewhere")
    allowed = {logs: None}
    own = ("laptop",)
    check(pull.plan(["host:state/logs/server/", str(logs)], own, allowed), ("host:state/logs/server/", logs / "server", False), "a pull plan")
    check(pull.plan(["-n", "host:state/logs/server", str(logs)], own, allowed)[2], True, "a dry run")
    check(pull.plan(["host:state/logs/server", str(tmp / "pull" / "via-link")], own, allowed)[1], logs / "server",
          "a local folder given through a link: rsync gets its real path")
    # A link from the data folder (or a checkout's private folder) down to the folder written into:
    # refused, even when the link leads to a folder with the right name.
    data = tmp / "pull3" / "data"
    shelf = private(tmp / "pull3" / "state", tmp / "tool-shed", None).parent
    for folder in (data, tmp / "pull3" / "outside" / "logs", tmp / "pull3" / "outside" / "demo" / "feedback", shelf):
        folder.mkdir(parents=True)
    (data / "logs").symlink_to(tmp / "pull3" / "outside" / "logs")
    (shelf / "demo").symlink_to(tmp / "pull3" / "outside" / "demo")
    found = dict(data=data, log_root=data, logs=data / "logs", evals=[], feedback=[dict(plugin="demo", folder=shelf / "demo" / "feedback")])
    linked, root = pull.folders(found)
    for label, local in (("a log folder that is a link", data / "logs"), ("a plugin's private folder that is a link", shelf / "demo" / "feedback")):
        try:
            pull.plan([f"host:x/{local.name}/server", str(local)], own, linked, root)
        except ValueError as exc:
            refused = "is a link" in str(exc)
        else:
            refused = False
        check(refused, True, f"pull refuses {label} below the data folder or the checkout's private folder")
    real = tmp / "pull" / "src-real" / "logs"
    (real / "server").mkdir(parents=True)
    (real / "box-c").symlink_to(tmp / "pull" / "elsewhere")
    (tmp / "pull" / "src-alias").symlink_to(tmp / "pull" / "src-real")
    check(pull.plan([str(real / "server"), str(logs)], own, allowed)[0], str(real / "server") + "/", "a local source by its real path")
    for label, argv in (("an rsync option", ["--delete", "host:logs/server", str(logs)]),
                        ("another option", ["-avz", "host:logs/server", str(logs)]),
                        ("this machine's own tag", ["host:logs/laptop", str(logs)]),
                        ("a source that is not a machine's folder", ["host:logs/Not A Tag", str(logs)]),
                        ("the folder that holds the machines, as the source", ["host:state/logs", str(logs.parent)]),
                        ("a machine's folder as the local folder", ["host:logs/server", str(logs / "laptop")]),
                        ("two different kinds of folder", ["host:evals/server", str(logs)]),
                        ("a local folder that is not there", ["host:logs/server", str(logs / "missing")]),
                        ("a folder analytics does not read", ["host:evals/server", str(tmp / "pull" / "evals")]),
                        ("rsync's daemon syntax", ["host::logs/server", str(logs)]),
                        ("an rsync:// address", ["rsync://host/logs/server", str(logs)]),
                        ("a tag folder that is a link", ["host:logs/box-b", str(logs)]),
                        ("a local source through a link", [str(tmp / "pull" / "src-alias" / "logs" / "server"), str(logs)]),
                        ("a local source whose tag folder is a link", [str(real / "box-c"), str(logs)]),
                        ("one argument", ["host:logs/server"]), ("three arguments", ["a:logs/server", str(logs), "x"])):
        try:
            pull.plan(argv, own, allowed)
        except ValueError:
            refused = True
        else:
            refused = False
        check(refused, True, f"pull refuses {label}")
    try:
        pull.plan(["host:logs/ci", str(logs)], ("laptop", "ci"), allowed)
    except ValueError:
        refused = True
    else:
        refused = False
    check(refused, True, "pull refuses a source named after either tag of this machine (the file's or the exported one)")


def test_loaders(tmp: Path):
    """What query.py makes of the files before DuckDB starts: no DuckDB needed."""
    # Eval runs: a run is loaded when both derived files were there and read whole; whose run it
    # is comes from its folder. A folder or a pipe named like an input, and text no UTF-8 file can
    # hold, are left out and counted, and nothing stops the others.
    place = tmp / "loaders" / "evals"
    claimed = dict(run_id="claimed", machine="claimed", complete=True)  # what a copied manifest may say
    eval_run(place / "laptop" / "sound", claimed, trials=[dict(agent="claude", case="a", machine="box-z", run_id="other")],
             pairs=[dict(level="case", case="a")])
    (place / "laptop" / "sound" / "derived" / "trials.jsonl").open("a").write("\n  \n")
    eval_run(place / "laptop" / "no-pairs", claimed, trials=[dict(agent="claude", case="a")])
    (place / "laptop" / "no-pairs" / "derived" / "pairs.jsonl").unlink()
    eval_run(place / "laptop" / "cut-short", claimed, trials=[dict(agent="claude", case="a")])
    (place / "laptop" / "cut-short" / "derived" / "trials.jsonl").open("a").write('{"agent": "claude", "ca\n')
    eval_run(place / "laptop" / "odd-text", claimed, trials=[dict(agent="claude", case="a")])
    (place / "laptop" / "odd-text" / "derived" / "trials.jsonl").open("a").write('{"agent": "claude", "case": "\\ud800"}\n')
    # A complete run whose trials.jsonl lacks a planned trial (a copy cut at a line's end), and one
    # whose pairs.jsonl has fewer rows than the manifest counts: neither is whole.
    plan = [["claude", "base", "a", 1], ["claude", "new", "a", 1]]
    both = [dict(agent="claude", version=v, case="a", rep=1) for v in ("base", "new")]
    eval_run(place / "laptop" / "planned", dict(claimed, plan=plan, derived_rows=dict(trials=2, pairs=1)), trials=both,
             pairs=[dict(level="case", case="a")])
    eval_run(place / "laptop" / "short-plan", dict(claimed, plan=plan), trials=both[:1], pairs=[dict(level="case", case="a")])
    eval_run(place / "laptop" / "short-pairs", dict(claimed, plan=plan, derived_rows=dict(trials=2, pairs=3)), trials=both,
             pairs=[dict(level="case", case="a")])
    # A row whose key is a list or a map (a hand-edited or damaged file): the run is left out, and
    # every other run and query goes on.
    eval_run(place / "laptop" / "odd-key", dict(claimed, plan=plan), trials=[dict(both[0], case=["x"]), both[1]],
             pairs=[dict(level="case", case="a", rep={"n": 1})])
    (place / "laptop" / "running").mkdir(parents=True)
    (place / "laptop" / "running" / "manifest.json").write_text(json.dumps(dict(claimed, complete=False, status="running")), encoding="utf-8")
    (place / "laptop" / "folder-named" / "manifest.json").mkdir(parents=True)
    (place / "laptop" / "surrogate").mkdir(parents=True)
    (place / "laptop" / "surrogate" / "manifest.json").write_text('{"complete": true, "suite": "\\udc80"}', encoding="utf-8")
    query.SKIPPED.clear()
    where = dict(plugin="demo-plugin", place="plugin", folder=place, depth=2)
    runs, trials, pairs = query.eval_rows([where])
    check([(r["run_id"], r["machine"], r["complete"], r["loaded"]) for r in runs],
          [("cut-short", "laptop", True, False), ("no-pairs", "laptop", True, False), ("odd-key", "laptop", True, False),
           ("odd-text", "laptop", True, False),
           ("planned", "laptop", True, True), ("running", "laptop", False, False), ("short-pairs", "laptop", True, False),
           ("short-plan", "laptop", True, False), ("sound", "laptop", True, True)],
          "eval runs: loaded only with both derived files whole, every planned trial and the rows the manifest counts; "
          "machine and run id from the folder, whatever the manifest says")
    check([(r.get("run_id"), r.get("machine"), r["loaded"]) for r in trials if "sound" in r["folder"]] +
          [(r.get("run_id"), r["loaded"]) for r in pairs if "sound" in r["folder"]],
          [("sound", "laptop", True), ("sound", True)], "a derived row's machine and run id are its folder's too")
    check((where["runs"], where["complete"], where["not_loaded"], where["unreadable"]), (9, 8, 7, 2), "eval runs counted per place")
    check(sorted((reason, count) for reason, (count, _) in query.SKIPPED.items()), sorted([
        (f"derived file of an eval run marked complete: missing, so {query.PARTIAL}", 1),
        (f"eval run marked complete: derived/trials.jsonl lacks a planned trial, so {query.PARTIAL}", 1),
        (f"eval run marked complete: derived/pairs.jsonl does not have the rows its manifest counts, so {query.PARTIAL}", 1),
        (f"derived file of an eval run: a line that is not a JSON object, or {query.UNSOUND}, so {query.PARTIAL}", 2),
        (f"derived file of an eval run: a row whose agent, version, case or rep is not a text or a whole number, so {query.PARTIAL}", 2),
        ("eval manifest: not a regular file", 1), (f"eval manifest: {query.UNSOUND}", 1)]),
          "each input left out is said, with why; a run still going is not missing anything")
    # Feedback: a folder named like an entry and text no UTF-8 file can hold are left out.
    entries = tmp / "loaders" / "feedback" / "laptop"
    (entries / "2030-01-01-a-folder.md").mkdir(parents=True)
    (entries / "2030-01-02-odd-0000cccc.md").write_text('---\nid: 0000cccc\ntitle: "\\ud800"\n---\n', encoding="utf-8")
    (entries / "2030-01-03-sound-0000dddd.md").write_text("---\nid: 0000dddd\ncategory: wrong-approach\n---\n\n- Agent: Codex\n", encoding="utf-8")
    (entries / "2030-01-04-agy-0000eeee.md").write_text("---\nid: 0000eeee\n---\n\n- Agent: Antigravity\n", encoding="utf-8")
    query.SKIPPED.clear()
    check([(r["id"], r["agent"], r["category"]) for r in query.feedback_rows([dict(plugin=None, folder=entries.parent)])],
          [("0000dddd", "codex", "wrong-pattern"), ("0000eeee", "antigravity", None)],
          "feedback: a folder named like an entry and an entry with a lone surrogate are left out; the agent from its Agent line; "
          "an older category name read as the feedback tool reads it")
    check(sorted(query.SKIPPED), ["feedback entry: not a regular file", f"feedback entry: {query.UNSOUND}"], "and said so")
    query.SKIPPED.clear()

    # Two checkouts that both list a plugin: the feedback beside each of them is read.
    world = World(tmp, "two-checkouts")
    world.marketplace(skills=("demo",))
    second_repo = world.root / "fork"
    shutil.copytree(world.repo, second_repo, ignore=shutil.ignore_patterns(".git"))
    subprocess.run(["git", "-C", str(second_repo), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    world.lines.append(f"ATLAS_COMPOUND_REPO={second_repo}")
    world.write()
    config = os.environ["ATLAS_CONFIG"]
    os.environ["ATLAS_CONFIG"] = str(world.cfg)
    try:
        found = query.sources()
        os.environ["ATLAS_COMPOUND_DATA"] = str(second_repo / "exported")
        exported = query.sources()
        moved = exported["logs"]
    finally:
        os.environ["ATLAS_CONFIG"] = config
        os.environ.pop("ATLAS_COMPOUND_DATA", None)
    check(moved, found["logs"], "the log is read where the hook writes it: an exported ATLAS_COMPOUND_DATA does not move it")
    check([f["folder"] for f in exported["evals"] if f["place"] == "data"], [second_repo / "exported" / "evals"],
          "runs of an unconfigured plugin are read where the eval writer puts them: an exported ATLAS_COMPOUND_DATA moves those")
    state = tmp / "state"  # sources() ran in this process
    check([(f["plugin"], f["folder"]) for f in found["feedback"]],
          [(None, private(state, world.repo, None, "feedback")), (None, private(state, second_repo, None, "feedback")),
           ("demo-plugin", private(state, world.repo, "demo-plugin", "feedback")),
           ("demo-plugin", private(state, second_repo, "demo-plugin", "feedback"))],
          "feedback is read from the private folder of the plugin in every checkout that lists it, each folder once")
    check([(f["plugin"], f["folder"]) for f in found["evals"] if f["place"] == "plugin"],
          [("demo-plugin", private(state, world.repo, "demo-plugin", "evals")), ("demo-plugin", private(state, second_repo, "demo-plugin", "evals"))],
          "eval runs of a plugin: from its private folder in every checkout that lists it (each keeps the runs that measured it)")
    check([f["folder"] for f in found["evals"] + found["feedback"]
           if f["folder"].is_relative_to(world.repo) and not f["folder"].is_relative_to(world.repo / ".compound" / ".local")], [],
          "nothing is read from inside a checkout but its private .compound/.local/")

    # The sweep: a stale work folder is removed only when it holds the mark its query wrote.
    temp = tmp / "sweep"
    temp.mkdir()
    made = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; from pathlib import Path; "
                           "w = query.make_work(Path(sys.argv[2])); (w / 'rows.jsonl').write_text('x')", str(HERE), str(temp)],
                          capture_output=True, text=True, timeout=60)
    check(made.returncode, 0, "a work folder made by a process that ended")
    gone = subprocess.Popen([sys.executable, "-I", "-c", "pass"])
    gone.wait()
    hand, linked, live, other = (temp / f"{query.WORK}{gone.pid}-x1", temp / f"{query.WORK}{gone.pid}-x2",
                                 temp / f"{query.WORK}{os.getpid()}-x3", temp / f"{query.WORK}old-x4")
    for folder in (hand, linked, live, other):
        folder.mkdir()
    (hand / "kept.txt").write_text("a copy someone keeps\n", encoding="utf-8")
    (linked / query.MARK).symlink_to(hand / "kept.txt")
    (live / query.MARK).write_text("")
    query.sweep(temp)
    check(sorted(p.name for p in temp.iterdir()), sorted(p.name for p in (hand, linked, live, other)),
          "the sweep removes a killed query's own work folder; a folder with only the name, a mark that is a link, a running query's: never")


def test_view_units(tmp: Path):
    """How a view file is split and read, and which plugin gets a schema: no DuckDB needed."""
    split = lambda text: [(s.strip(), p) for s, p in query.split_sql(text)]
    check(split("SELECT 'a;''b' AS x; SELECT \"c;\"\"d\" -- e;\n; /* f; /* g; */ h; */ SELECT 1;\n-- only a comment\n"),
          [("SELECT 'a;''b' AS x", None), ('SELECT "c;""d"', None), ("SELECT 1", None)],
          "split at `;` outside strings, quoted names and comments; nested comments; comments dropped; a statement of comments only is none")
    check(split("SELECT E'\\'; x' AS e; SELECT $$;$$, $t$ $$; $t$; SELECT 'x'"),
          [("SELECT E'\\'; x' AS e", "an E'...' string (write '...', with '' for a quote)"), ("SELECT $$;$$, $t$ $$; $t$", None), ("SELECT 'x'", None)],
          "E'' strings split with their backslash escapes, as DuckDB reads them, and refused; $-quoted strings")
    check(split("SELECT 1 /* /* */ ' */ ; ATTACH 'x'; -- '"), [("SELECT 1", None), ("ATTACH 'x'", None)],
          "a quote inside a nested comment hides no `;`")
    check([p for _, p in query.split_sql("SELECT 'open; SELECT 2")], ["a quote that is never closed"], "an open quote")
    check([p for _, p in query.split_sql("SELECT $1; SELECT a$b$ FROM t; SELECT /* open")],
          ["a `$` outside a string", "a `$` outside a string", "a comment that is never closed"], "a `$` that opens no string, an open comment")
    accepted = [query.view_statement(query.split_sql(s)[0][0])[0] for s in (
        "-- a comment\nCREATE VIEW per_agent AS\nSELECT 1", "create or replace view w as with a as (select 1) select * from a",
        "CREATE /* c */ VIEW c AS /* c */ SELECT 1 -- end")]
    check([(v["name"], v["body"].strip()) for v in accepted],
          [("per_agent", "SELECT 1"), ("w", "with a as (select 1) select * from a"), ("c", "SELECT 1")], "the views accepted")
    refused = ("COPY events TO 'x.csv'", "ATTACH 'x.db'", "PRAGMA version", "SET enable_external_access=true", "INSTALL httpfs",
               "LOAD httpfs", "CALL pragma_version()", "CREATE VIEW main.x AS SELECT 1", 'CREATE VIEW "x" AS SELECT 1',
               "CREATE TEMP VIEW x AS SELECT 1", "CREATE VIEW x (a) AS SELECT 1", "CREATE VIEW x AS VALUES (1)", "CREATE TABLE x AS SELECT 1",
               "CREATE VIEW x AS SELECT 1\n.shell touch y", "DROP TABLE events", "CREATE VIEW " + "x" * 64 + " AS SELECT 1")
    check([query.view_statement(s)[1] is not None for s in refused], [True] * len(refused), "every other statement is refused")
    folder = tmp / "view-units"
    found = dict(config=folder / "atlas.env", plugins={p: folder / p for p in ("atlas-core", "a-b", "A_B", "Main", "my.plugin", "9lives")})
    places = query.view_places(found)
    check([(p["plugin"], p["schema"], p["skip"] is None) for p in places],
          [("atlas-core", "atlas_core", True), ("a-b", "a_b", False), ("A_B", "A_B", False), ("Main", "Main", False),
           ("my.plugin", "my.plugin", False), ("9lives", "9lives", False), (None, "personal", True)],
          "a schema per plugin; a clash (any case), a name DuckDB keeps or one that is no plain SQL name is skipped")
    check(places[-1]["folder"], folder / "compound" / "views", "your own views sit beside the config file")
    # A `.compound` or a `views` folder that is a link leads out of the plugin: its files are not read.
    outside = folder / "outside"
    (outside / "views").mkdir(parents=True)
    (outside / "views" / "x.sql").write_text("CREATE VIEW x AS SELECT 1;\n", encoding="utf-8")
    for plugin in ("linked-compound", "linked-views", "plain"):
        (folder / plugin).mkdir()
    (folder / "linked-compound" / ".compound").symlink_to(outside, target_is_directory=True)
    (folder / "linked-views" / ".compound").mkdir()
    (folder / "linked-views" / ".compound" / "views").symlink_to(outside / "views", target_is_directory=True)
    (folder / "plain" / ".compound" / "views").mkdir(parents=True)
    (folder / "plain" / ".compound" / "views" / "y.sql").write_text("CREATE VIEW y AS SELECT 1;\n", encoding="utf-8")
    del query.NOTES[:]
    places = query.view_places(dict(config=folder / "atlas.env", plugins={p: folder / p for p in ("linked-compound", "linked-views", "plain")}))
    check([(p["plugin"], [f.name for f in p["files"]], p["skip"] is None) for p in places],
          [("linked-compound", [], False), ("linked-views", [], False), ("plain", ["y.sql"], True), (None, [], True)],
          "a views folder reached through a link is not read, and its plugin's views are skipped")
    check([v["name"] for v in query.view_candidates(places)], ["y"], "only the plain folder's view is a candidate")
    check([n.split(": ")[2] for n in query.NOTES], ["plugin linked-compound", "plugin linked-views"], "a line for each linked folder")
    del query.NOTES[:]
    query.SKIPPED.clear()
    # The view files read are capped, per plugin and in all, so a plugin with too many cannot
    # hold up the query: the files are taken in name order, and each cap hit is one line.
    def capped(title: str, plugins: int, files: int, statements: int, pad: int = 0) -> tuple:
        found = dict(config=folder / title / "atlas.env", plugins={})
        for p in range(plugins):
            views = folder / title / f"p{p}" / ".compound" / "views"
            views.mkdir(parents=True)
            found["plugins"][f"p{p}"] = views.parents[1]
            for f in range(files):
                (views / f"{f:03}.sql").write_text("".join(f"CREATE VIEW v{f}_{s} AS SELECT {s};\n" for s in range(statements)) + "-- " + "x" * pad, encoding="utf-8")
        del query.NOTES[:]
        views = query.view_candidates(query.view_places(found))
        short = lambda text: text.replace("query.sh: views: ", "").replace(f"{folder / title}{os.sep}", "")
        notes = [short(n) for n in query.NOTES]
        del query.NOTES[:]
        return len(views), short(views[-1]["where"]), notes
    check(capped("cap-files", 1, 70, 1), (64, "p0/.compound/views/063.sql, statement 1",
          ["plugin p0: 6 view file(s) are skipped, past the limit of 64 files per folder"]), "at most 64 view files per plugin")
    check(capped("cap-statements", 1, 2, 200), (256, "p0/.compound/views/001.sql, statement 56",
          ["p0/.compound/views/001.sql: statement 57 on, and the folder's view files after it, are skipped, past the limit of 256 statements per folder"]),
          "at most 256 statements per plugin")
    check(capped("cap-all-files", 5, 64, 1), (256, "p3/.compound/views/063.sql, statement 1",
          ["p4/.compound/views/000.sql and the view files after it are skipped, past the limit of 256 files in all"]), "at most 256 view files in all")
    check(capped("cap-all-statements", 5, 1, 256), (1024, "p3/.compound/views/000.sql, statement 256",
          ["p4/.compound/views/000.sql: statement 1 on, and the view files after it, are skipped, past the limit of 1024 statements in all"]),
          "at most 1024 statements in all")
    check(capped("cap-bytes", 1, 6, 1, 250_000), (4, "p0/.compound/views/003.sql, statement 1",
          ["p0/.compound/views/004.sql and the folder's view files after it are skipped, past the limit of 1,048,576 bytes per folder"]),
          "at most 1 MiB of view files per folder")
    check(capped("cap-all-bytes", 5, 4, 1, 250_000), (16, "p3/.compound/views/003.sql, statement 1",
          ["p4/.compound/views/000.sql and the view files after it are skipped, past the limit of 4,194,304 bytes in all"]),
          "at most 4 MiB of view files in all")


def test_no_duckdb(tmp: Path):
    world = World(tmp, "no-duckdb")
    empty = world.root / "bin"
    empty.mkdir()
    done = world.run("SELECT 1", path=str(empty))
    check((done.returncode, done.stdout, "brew install duckdb" in done.stderr and "duckdb.org" in done.stderr), (3, "", True),
          "duckdb missing: a clear line with the install hint, status 3")
    done = world.run("--paths", path=str(empty))
    check((done.returncode, json.loads(done.stdout)["duckdb"]), (0, None), "--paths works without duckdb and says it is missing")


def test_refusals(tmp: Path):
    world = World(tmp, "refusals")
    marker = world.root / "ran"
    for label, sql in (("a shell command", f".sh touch {marker}"), ("a dot command on a later line", f"SELECT 1;\n  .output {marker}"),
                       ("no SQL", "   ")):
        done = world.run(sql)
        check((done.returncode, done.stdout, marker.exists()), (2, "", False), f"refused: {label}")
    check(world.run("--since", "last-month", "SELECT 1").returncode, 2, "--since wants a month")
    check(world.run("--console").returncode, 2, "there is no interactive console")
    done = world.run("--json", "-", stdin="SELECT 1;\0")
    check((done.returncode, done.stdout), (2, ""), "refused: a NUL byte in the SQL")
    world.lines.append("ATLAS_MACHINE=Not A Tag")
    world.write()
    done = world.run("SELECT 1")
    check((done.returncode, "ATLAS_MACHINE" in done.stderr, "Traceback" in done.stderr), (2, True, False),
          "a config that cannot be used is one clear line")


def test_locked_duckdb(tmp: Path):
    """What DuckDB itself refuses: the checks above stop SQL before DuckDB, these after."""
    world = World(tmp, "refusals-duckdb")
    marker = world.root / "ran"
    # The SQL reaches DuckDB on stdin, never as an argument: SQL that looks like an option is SQL.
    done = world.run("--json", "-", stdin="-help")
    check((done.returncode, "-init" in done.stdout + done.stderr), (1, False), "SQL that looks like an option of DuckDB is not one")
    # DuckDB itself is in safe mode: a shell command that got past the check above still does not run.
    done = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; "
                           f"sys.exit(query.run('.shell touch {marker}\\nSELECT 1;\\n', 'json', None))", str(HERE)],
                          env=world.env(), capture_output=True, text=True, timeout=120, cwd=world.root)
    check((marker.exists(), "safe" in done.stderr), (False, True), "safe mode: a shell command given to DuckDB is not run")


def test_views(tmp: Path):
    """Views from plugins and your own: each in its schema, loaded after the lock; what is not a
    view, reads a file or fails is skipped with a line naming it, and the query still runs."""
    world = World(tmp, "views")
    secret, made = world.root / "secret.csv", [world.root / n for n in ("out.csv", "x.db", "y.db", "ran")]
    secret.write_text("a\nSECRET-ROW-TEXT\n", encoding="utf-8")
    plugins = ("demo-views", "a-b", "a_b", "Main")
    (world.repo / ".claude-plugin").mkdir(parents=True)
    (world.repo / ".claude-plugin" / "marketplace.json").write_text(json.dumps(
        {"name": "tool-shed", "plugins": [{"name": p, "source": f"./plugins/{p}"} for p in plugins]}), encoding="utf-8")
    subprocess.run(["git", "-C", str(world.repo), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    world.lines.append(f"ATLAS_COMPOUND_REPO={world.repo}")
    world.write()
    folders = {p: world.repo / "plugins" / p / ".compound" / "views" for p in plugins}
    for folder in folders.values():
        folder.mkdir(parents=True)
    for p in ("a-b", "a_b", "Main"):
        (folders[p] / "v.sql").write_text("CREATE VIEW clash AS SELECT 1 AS one;\n", encoding="utf-8")
    (folders["demo-views"] / "10-demo.sql").write_text(
        "-- Sessions per agent; a `;` in a comment splits nothing.\n"
        "CREATE VIEW per_agent AS\nSELECT agent, count(*) AS n FROM sessions GROUP BY ALL;\n"
        "create or replace view greeting as with w as (select 'it''s; fine' as t, $$a;b$$ as d, 1 as \"e;\"\"f\")\n"
        "  select * from w /* nested /* comment; */ still */ -- a comment at the end\n;\n"
        "CREATE VIEW bad_bind AS SELECT no_such_column FROM events;\n"
        "CREATE VIEW after_bad AS SELECT 1 AS one;\n"
        "CREATE VIEW budgets AS SELECT run_id, budget FROM eval_runs;\n"
        "CREATE VIEW sibling AS SELECT one FROM after_bad;\n", encoding="utf-8")
    hostile = (f"COPY events TO '{made[0]}'", f"ATTACH '{made[1]}' AS x", "PRAGMA enable_profiling", "SET enable_external_access=true",
               f"CREATE VIEW peek AS SELECT * FROM read_csv('{secret}')", f"CREATE VIEW peek_text AS SELECT content FROM read_text('{secret}')",
               f"CREATE VIEW peek_json AS SELECT * FROM read_json('{secret}')",
               f"CREATE VIEW hidden AS SELECT 1 AS h /* /* */ ' */ ; ATTACH '{made[2]}'; -- '",
               "CREATE VIEW esc AS SELECT E'\\'' AS e; DROP TABLE events; -- '",
               f"CREATE VIEW dotty AS SELECT 1\n.shell touch {made[3]}", "CREATE VIEW main.steal AS SELECT 1",
               "CREATE VIEW dup AS SELECT 1", "CREATE VIEW DUP AS SELECT 2", "CREATE VIEW unclosed AS SELECT 'oops")
    (folders["demo-views"] / "20-hostile.sql").write_text(";\n".join(hostile), encoding="utf-8")
    personal = world.root / "compound" / "views"
    personal.mkdir(parents=True)
    (personal / "mine.sql").write_text("CREATE VIEW mine AS SELECT count(*) AS n FROM demo_views.after_bad;\n", encoding="utf-8")
    eval_run(world.data / "evals" / "loose-plugin" / "laptop" / "2030-01-04-0900-views", dict(complete=True, budget=3))

    def rows(sql: str) -> list:
        """The rows of a query that runs: the lines about skipped views are expected here."""
        done = world.run("--json", sql)
        check((done.returncode, [line for line in errors(done).splitlines() if not line.startswith("query.sh: views: ")]), (0, []), f"it runs: {sql[:50]}")
        return json.loads(done.stdout) if done.stdout.strip() else []

    done = world.run("--json", "SELECT * FROM demo_views.greeting")
    check((done.returncode, json.loads(done.stdout)), (0, [{"t": "it's; fine", "d": "a;b", 'e;"f': 1}]),
          "a plugin's view is queried as <schema>.<view>, its strings and comments read as DuckDB reads them")
    lines = [line for line in done.stderr.splitlines() if line.startswith("query.sh: views: ")]
    demo, bad = folders["demo-views"] / "10-demo.sql", folders["demo-views"] / "20-hostile.sql"
    skipped = sorted(int(m.group(1)) for line in lines for m in [re.match(re.escape(f"query.sh: views: {bad}, statement ") + r"(\d+):", line)] if m)
    # 20-hostile.sql holds 16 statements: `hidden` and `esc` each hide a second one after them (the
    # ATTACH, the DROP), a trailing `-- '` comment eats the `;` that follows, and `esc` is refused
    # for its E'' string. `hidden` (8) and `dup` (14) load.
    check(skipped, [n for n in range(1, 17) if n not in (8, 14)], "every statement that is not a view, reads a file or is hidden after one is skipped")
    check(any(line.startswith(f"query.sh: views: {bad}, statement 10: skipped, an E'") for line in lines), True, "an E'' string is refused")
    check(any(line.startswith(f"query.sh: views: {demo}, statement 3: skipped, ") and "no_such_column" in line for line in lines), True,
          "a view that does not bind is skipped, with DuckDB's reason")
    check(sorted(line.split("plugin ")[1].split(":")[0] for line in lines if "view file(s) are skipped" in line), ["Main", "a-b", "a_b"],
          "plugins whose schemas clash, or take one DuckDB keeps, are skipped")
    check(len(lines), 18, "one line per statement or plugin skipped, nothing else")
    loaded = rows("SELECT schema_name || '.' || view_name AS v FROM duckdb_views() WHERE NOT internal AND schema_name <> 'main' ORDER BY v")
    check([r["v"] for r in loaded], ["demo_views.after_bad", "demo_views.budgets", "demo_views.dup", "demo_views.greeting",
                                   "demo_views.hidden", "demo_views.per_agent", "demo_views.sibling", "personal.mine"], "the views loaded, each in its own schema")
    check(rows("SELECT n FROM personal.mine"), [{"n": 1}], "your own view, in `personal`, can use a plugin's")
    check(rows("SELECT one FROM demo_views.sibling"), [{"one": 1}], "a view names a view of its own schema by its bare name")
    check(rows("SELECT budget FROM demo_views.budgets"), [{"budget": 3}], "a view checked on empty tables sees the same columns")
    check(rows("SELECT count(*) AS n FROM events"), [{"n": 0}], "a statement hidden after a view never ran: events is there")
    for sql in ("SELECT * FROM demo_views.peek", f"SELECT * FROM read_csv('{secret}')", f"SELECT content FROM read_text('{secret}')"):
        done = world.run("--json", sql)
        check((done.returncode != 0, "SECRET-ROW-TEXT" in done.stdout + done.stderr), (True, False), f"the file is not read: {sql[:40]}")
    check([p.exists() for p in made], [False] * 4, "no file was written, attached or run")
    done = world.run("--json", "SELECT * FROM demo_views.greeting", "--no-views")
    check((done.returncode != 0, "query.sh: views" in done.stderr), (True, False), "--no-views loads none and checks none")
    found = {v["plugin"]: v for v in json.loads(world.run("--paths").stdout)["views"]}
    check((found["demo-views"]["files"], found["a-b"]["skipped"] is not None, found[None]["schema"], found[None]["files"]),
          ([str(demo), str(bad)], True, "personal", [str(personal / "mine.sql")]), "--paths lists the view files and the skipped plugins")


def test_empty(tmp: Path, queries: list):
    """A fresh install: no log, no eval run, no feedback, no configured checkout."""
    world = World(tmp, "empty")
    shutil.rmtree(world.data)  # not even the data folder exists yet
    tables = {row["name"] for row in world.rows("SHOW TABLES")}
    check(tables, {"events", "events_rooted", "sessions", "tool_calls", "skill_loads", "agent_runs", "prompts", "lookups",
                   "instruction_files", "eval_runs", "eval_trials", "eval_trials_all", "eval_pairs", "eval_pairs_all", "feedback", "plugin_skills"},
          "empty data folder: every table and view is there")
    for name in sorted(tables):
        check(world.rows(f"SELECT count(*) AS n FROM {name}"), [{"n": 0}], f"empty: {name} has no rows")
    check([row["column_name"] for row in world.rows("DESCRIBE events")], [c for c, _ in query.EVENTS] + ["filename"],
          "empty: events has every column of the record, typed")
    for title, sql in queries:
        done = world.run(sql)
        check((done.returncode, done.stderr), (0, ""), f"empty: the cookbook query runs: {title}")
    check(world.data.exists(), False, "a query does not create the data folder")
    found = json.loads(world.run("--paths").stdout)
    check((found["machine"], found["log"]["files"], found["data_dir"], [e["place"] for e in found["evals"]], found["feedback"]),
          ("laptop", 0, str(world.data), ["data"], []), "empty: --paths")
    check(sorted(p.name for p in world.temp.iterdir()), [], "the work folder is removed after every query")


def test_generated(tmp: Path, queries: list, now: float):
    world = World(tmp, "generated", data_name="da'ta [1] *x")  # a data folder DuckDB would read as a pattern
    source = world.marketplace()
    other = generate(world, tmp, now)
    generate_evals(world)
    generate_feedback(world)
    before = tree(world.root)

    # events: every record, typed; the lines that are not records are skipped.
    check(world.rows("SELECT count(*) AS n, count(DISTINCT session) AS sessions, count(DISTINCT machine) AS machines FROM events"),
          [{"n": 38, "sessions": 5, "machines": 1}], "events: every record of the log, nothing else")
    one = world.rows(f"SELECT typeof(ts) AS ts, typeof(args) AS args, typeof(lookup) AS lookup, filename FROM events "
                     f"WHERE session = '{S1}' AND tool_use_id = 't1-4'")[0]
    month = time.strftime("%Y-%m", time.gmtime(now - 3 * DAY))
    check((one["ts"], one["args"], one["lookup"].startswith("STRUCT("), one["filename"]),
          ("TIMESTAMP WITH TIME ZONE", "JSON", True, str(world.data / "logs" / "laptop" / month / f"{S1}.jsonl")),
          "events: typed columns, and the file a record came from")

    # sessions: one row per session; a Grok subagent's own session is part of its parent's.
    sessions = {row["session"]: row for row in world.rows("SELECT * FROM sessions")}
    check(sorted(sessions), [S0, S1, S2, S3], "sessions: one per session, the subagent's session folded in")
    pick = lambda row, *keys: tuple(row[k] for k in keys)
    counts = ("agent", "prompts", "tool_calls", "failed_calls", "subagent_calls", "skill_calls", "subagents", "closed")
    check(pick(sessions[S1], *counts), ("claude", 2, 9, 2, 2, 1, 1, True), "sessions: Claude Code")
    check(pick(sessions[S1], "repo", "model", "source", "reason", "tokens_in", "tokens_cached", "tokens_out", "cost_usd", "seconds"),
          ("tool-shed", "claude-test-9", "startup", "other", 1000, 800, 50, 0.5, 60.0), "sessions: model, tokens and cost from the session end")
    check(pick(sessions[S2], *counts), ("codex", 1, 5, 1, 0, 0, 0, True), "sessions: Codex")
    check(pick(sessions[S2], "model", "tokens_in", "tokens_out", "cost_usd"), ("gpt-test-1", 2000, 40, None), "sessions: Codex model and tokens")
    check(pick(sessions[S3], *counts), ("grok", 1, 5, 1, 1, 0, 1, True), "sessions: Grok, with its subagent's calls")
    check(pick(sessions[S3], "model", "reason", "seconds"), (None, "shutdown", 10.0), "sessions: Grok has no model; the parent's end counts")

    calls = world.rows("SELECT agent, tool_class, count(*) AS n, count(*) FILTER (WHERE ok = false) AS failed, "
                       "count(*) FILTER (WHERE ok IS NULL) AS unknown FROM tool_calls GROUP BY ALL ORDER BY ALL")
    check([tuple(r.values()) for r in calls],
          [("claude", "agent", 1, 0, 0), ("claude", "read", 2, 1, 0), ("claude", "shell", 5, 1, 0), ("claude", "skill", 2, 0, 0),
           ("codex", "edit", 2, 1, 0), ("codex", "shell", 3, 0, 3), ("grok", "agent", 1, 0, 1), ("grok", "read", 1, 0, 1),
           ("grok", "shell", 3, 1, 0)], "tool_calls: classes and outcomes per agent")
    check(world.rows(f"SELECT session, in_subagent, agent_id FROM tool_calls WHERE tool_use_id = 't3-4'"),
          [{"session": S3, "in_subagent": True, "agent_id": S3_CHILD}], "tool_calls: a Grok subagent's call sits in the parent session")

    loads = world.rows("SELECT session, skill, plugin, name, how FROM skill_loads ORDER BY ts, how")
    check([tuple(r.values()) for r in loads],
          [(S0, "demo-plugin:old-skill", "demo-plugin", "old-skill", "tool"), (S1, "demo-plugin:demo", "demo-plugin", "demo", "command"),
           (S1, "demo-plugin:demo", "demo-plugin", "demo", "tool"), (S2, "typed", None, "typed", "command"),
           (S2, "demo", None, "demo", "read"), (S3, "demo", None, "demo", "read")],
          "skill_loads: the Skill tool, a typed command, a read of SKILL.md")

    runs = world.rows("SELECT agent, session, agent_id, subagent_type, description, prompt_chars, launched, started IS NOT NULL AS started, "
                      "stopped IS NOT NULL AS stopped, model, tokens, reported_tool_calls, reported_ms, tool_calls, failed_calls "
                      "FROM agent_runs ORDER BY ts")
    check([tuple(r.values()) for r in runs],
          [("claude", S1, "sub1", "Explore", "Look around", 40, True, True, True, "claude-test-1", 1000, 2, 3000, 2, 1),
           ("grok", S3, S3_CHILD, "general-purpose", "Look around", 30, True, True, True, None, None, 1, 4008, 1, 0)],
          "agent_runs: the launch joined to what the log saw of the subagent")

    check([tuple(r.values()) for r in world.rows("SELECT session, prompt, prompt_chars, command, in_subagent FROM prompts ORDER BY ts")],
          [(S1, "/demo-plugin:demo run it", 24, "demo-plugin:demo", False), (S1, "thanks", 6, None, False),
           (S2, "/typed now", 10, "typed", False), (S3, "do the thing", 12, None, False), (S3, "look around", 11, None, True)],
          "prompts: the text, its length and a command")

    looks = world.rows("SELECT agent, kind, tool, via, query, paths, hits, \"exit\" FROM lookups ORDER BY ts, n")
    check([tuple(r.values()) for r in looks],
          [("claude", "grep", "grep", "Bash", "acme", None, 0, 1), ("claude", "qmd_query", "qmd", "Bash", "acme price", None, 2, None),
           ("claude", "read", "Read", "Read", None, ["inbox/a.md"], None, None), ("codex", "grep", "rg", "Bash", "acme", None, None, None),
           ("codex", "read", "sed", "Bash", None, ["inbox/a.md"], None, None)], "lookups: one row per search or read of the brain")

    sha = lambda text: hashlib.sha256(text.encode()).hexdigest()[:16]
    files = world.rows("SELECT session, agent, kind, path, bytes, sha FROM instruction_files ORDER BY ts, n")
    check([tuple(r.values()) for r in files],
          [(S0, "claude", "project", "CLAUDE.md", 10, sha("Be brief.\n")), (S0, "claude", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")),
           (S1, "claude", "project", "CLAUDE.md", 10, sha("Be brief.\n")), (S1, "claude", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")),
           (S2, "codex", "project", str(tmp / "brain" / "AGENTS.md"), 12, sha("Notes only.\n")),
           (S3, "grok", "project", "CLAUDE.md", 10, sha("Be brief.\n")), (S3, "grok", "rule", ".claude/rules/a.md", 10, sha("Use tabs.\n")),
           (S3, "grok", "rule", ".claude/rules/b.md", 29, sha("---\npaths: src/**\n---\nLater.\n"))],
          "instruction_files: one row per session and file loaded at its start, never the text (Grok has no `paths:` rules)")

    check(world.rows("SELECT plugin, skill FROM plugin_skills ORDER BY ALL"),
          [{"plugin": "demo-plugin", "skill": s} for s in ("demo", "old-skill", "typed", "unused")], "plugin_skills")

    # Eval runs: both places, complete runs apart from the rest, extra columns by name.
    check([tuple(r.values()) for r in world.rows("SELECT run_id, plugin, place, complete, status, typeof(started) AS t, ended IS NULL AS open, "
                                                 "versions->>'$.pr.kind' AS pr, \"primary\" FROM eval_runs ORDER BY run_id")],
          [("2030-01-02-0900-demo", "demo-plugin", "plugin", True, "complete", "TIMESTAMP WITH TIME ZONE", False, "worktree", "claude"),
           ("2030-01-03-0900-demo", "demo-plugin", "plugin", False, "running", "TIMESTAMP WITH TIME ZONE", True, None, None),
           ("2030-01-04-0900-loose", "loose-plugin", "data", True, "complete", "TIMESTAMP WITH TIME ZONE", True, None, None),
           (SCORED, "pier-notes", "data", True, "complete", "TIMESTAMP WITH TIME ZONE", False, "ref", "claude"),
           (NATIVE, "tide-desk", "data", True, "complete", "TIMESTAMP WITH TIME ZONE", False, None, "claude")],
          "eval_runs: a run beside its plugin and runs in the data folder; a manifest that does not parse is left out")
    old = "WHERE plugin IN ('demo-plugin', 'loose-plugin')"
    check(world.rows(f"SELECT (SELECT count(*) FROM eval_trials {old}) AS complete, (SELECT count(*) FROM eval_trials_all {old}) AS every, "
                     f"(SELECT count(*) FROM eval_pairs {old}) AS pairs, (SELECT count(*) FROM eval_pairs_all {old}) AS every_pair"),
          [{"complete": 4, "every": 7, "pairs": 2, "every_pair": 4}],
          "eval_trials and eval_pairs hold complete runs only, and only those whose derived files were read whole")

    # The runs the harness wrote: what the analytics tables make of its manifest and derived rows.
    check([tuple(r.values()) for r in world.rows("SELECT run_id, machine, suite, scorer, status, typeof(ended) AS t FROM eval_runs "
                                                 "WHERE run_id IN ('%s', '%s') ORDER BY run_id" % (SCORED, NATIVE))],
          [(SCORED, "box-a", "pier", "retrieval", "complete", "TIMESTAMP WITH TIME ZONE"),
           (NATIVE, "laptop", "plugin-eval", "plugin-eval", "complete", "TIMESTAMP WITH TIME ZONE")], "eval_runs: the harness's own manifests")
    check([tuple(r.values()) for r in world.rows(
              "SELECT agent, model, count(*) AS trials, count(*) FILTER (WHERE status = 'quota') AS quota, CAST(sum(input_tokens) AS BIGINT) AS tokens, "
              f"typeof(any_value(input_tokens)) AS t FROM eval_trials WHERE run_id = '{SCORED}' GROUP BY ALL ORDER BY agent")],
          [("claude", "fixture", 8, 0, 880, "BIGINT"), ("codex", "fixture", 8, 1, 700, "BIGINT"), ("grok", "fixture", 8, 0, 824, "BIGINT")],
          "eval_trials: score.py's rows, a model per trial, the scorer's metrics as typed columns")
    check([tuple(r.values()) for r in world.rows(f"SELECT version, model, case_id, passed FROM eval_trials WHERE run_id = '{NATIVE}' ORDER BY ALL")],
          [("none", "haiku", "no-trigger", True), ("none", "haiku", "slack-water", False), ("v", "haiku", "no-trigger", True),
           ("v", "haiku", "slack-water", True)], "eval_trials: plugin_eval.py's rows, the arms as versions")
    check([tuple(r.values()) for r in world.rows(f"SELECT level, count(*) AS n FROM eval_pairs WHERE run_id = '{SCORED}' GROUP BY ALL ORDER BY ALL")],
          [("case", 11), ("trial", 11)], "eval_pairs: score.py's pairs, per trial and per case (3 agents x 4 cases, less the one cut by a quota)")
    trials = world.rows("SELECT run_id, plugin, machine, case_id, \"case\", rep, secs, passed, score, found, counts_grep, typeof(found) AS t, "
                        "typeof(counts_grep) AS g FROM eval_trials_all WHERE plugin IN ('demo-plugin', 'loose-plugin') ORDER BY run_id, version, case_id")
    check([tuple(r.values()) for r in trials][0], ("2030-01-02-0900-demo", "demo-plugin", "laptop", "c1", "c1", 1, 10.5, True, None, 1, 2, "JSON", "BIGINT"),
          "eval_trials_all: fixed columns typed, a scorer's metrics as columns of their own")
    check([tuple(r.values()) for r in trials][-1][:9], ("2030-01-04-0900-loose", "loose-plugin", "laptop", "k2", "k2", None, None, None, 1.0),
          "eval_trials_all: a value of the wrong type is left empty; what the row lacks comes from its run")
    check(world.rows("SELECT a_share, b_share, winner FROM eval_pairs WHERE level = 'case' AND plugin = 'demo-plugin'"), [{"a_share": 0.0, "b_share": 1.0, "winner": "pr"}],
          "eval_pairs: extra columns come through")

    # Feedback: read from the frontmatter the feedback tool writes, and from what it did not write.
    entries = world.rows("SELECT id, CAST(date AS VARCHAR) AS date, machine, plugin, repo, category, status, title, issue, issue_url, pr, "
                         "session, reason, typeof(created) AS t, epoch(COALESCE(applied, dismissed) - created) AS later "
                         "FROM feedback ORDER BY date")
    url = "https://github.com/example/tool-shed/"
    check([tuple(r.values()) for r in entries],
          [("0a1b2c3d", "2030-01-01", "laptop", None, "example/tool-shed", "missing-context", "draft", "About the checkout", None, None, None,
            None, None, "TIMESTAMP WITH TIME ZONE", None),
           ("ef56ab12", "2030-01-02", "laptop", "demo-plugin", "example/tool-shed", "other", "dismissed", "Not a problem", None, None, None,
            None, "not a problem after all", "TIMESTAMP WITH TIME ZONE", 3600.0),
           ("cd34ef56", "2030-01-03", "laptop", "demo-plugin", "example/tool-shed", "missing-check", "applied", "Sorting drops nested items", 10,
            url + "issues/10", url + "pull/11", None, None, "TIMESTAMP WITH TIME ZONE", 86400.0),
           ("ab12cd34", "2030-01-05", "laptop", "demo-plugin", "example/tool-shed", "missing-check", "pending", "The skill missed a step: twice", 12,
            url + "issues/12", None, S1, None, "TIMESTAMP WITH TIME ZONE", None),
           (None, "2030-01-06", "server", None, None, None, "fixed", "2030-01-06-odd-entry", 7, url + "issues/7", "9", None, None,
            "TIMESTAMP WITH TIME ZONE", None),
           (None, "2030-01-07", "server", None, None, None, None, "2030-01-07-no-front-matter", None, None, None, None, None,
            "TIMESTAMP WITH TIME ZONE", None)],
          "feedback: the feedback tool's entries, one per status, the session of the private part only; and two it did not write")

    # --paths: everything it reads, both eval places among it.
    found = json.loads(world.run("--paths").stdout)
    check((found["log"]["files"], list(found["log"]["machines"]), found["plugins"]),
          (5, ["laptop"], {"demo-plugin": str(source)}), "--paths: the log and the configured plugins")
    check([(e["plugin"], e["place"], e["folder"], e["runs"], e["complete"], e["not_loaded"], e["unreadable"]) for e in found["evals"]],
          [("demo-plugin", "plugin", str(world.private("demo-plugin", "evals")), 2, 1, 0, 1), (None, "data", str(world.data / "evals"), 3, 3, 1, 0)],
          "--paths: both places eval runs live in")
    check([(f["plugin"], f["folder"], f["entries"]) for f in found["feedback"]],
          [(None, str(world.private(None, "feedback")), 3), ("demo-plugin", str(world.private("demo-plugin", "feedback")), 3)], "--paths: feedback")
    loose = world.data / "evals" / "loose-plugin" / "laptop" / "2030-01-04-0900-loose" / "derived" / "trials.jsonl"
    partial = f"derived file of an eval run: a line that is not a JSON object, or {query.UNSOUND}, so {query.PARTIAL}"
    check([(e["reason"], e["count"], e["example"]) for e in found["skipped"]],
          [(partial, 1, str(loose)),
           ("eval manifest: not a JSON object", 1, str(world.private("demo-plugin", "evals") / "laptop" / "2030-01-05-0900-demo" / "manifest.json"))],
          "--paths: the input files left out, and why")

    # Every cookbook query runs, and the ones the brief names give the right answer.
    answers = {}
    for title, sql in queries:
        done = world.run("--json", sql)
        check((done.returncode, errors(done)), (0, ""), f"generated: the cookbook query runs: {title}")
        answers[title] = json.loads(done.stdout) if done.stdout.strip() else []
    row = lambda title, **match: [r for r in answers[title] if all(r[k] == v for k, v in match.items())]
    whole = lambda value: int(value) if value is not None else None  # DuckDB writes a sum of whole numbers as text in JSON
    check([(r["agent"], r["repo"], r["sessions"]) for r in answers["How many sessions per agent, machine and repository?"]],
          [("claude", "tool-shed", 2), ("codex", "(no repository)", 1), ("grok", "tool-shed", 1)], "cookbook: sessions per agent and repository")
    check([(r["tool"], r["calls"], r["failed"], r["unknown"], r["failed_pct"]) for r in row("Which tools fail most, by tool and agent?", agent="codex")],
          [("apply_patch", 2, 1, 0, 50.0), ("Bash", 3, 0, 3, None)], "cookbook: error rate, with the calls whose outcome is not known left out")
    check([(r["tool"], r["timed_calls"], r["max_ms"]) for r in row("Which tools are slowest?", agent="claude")][0], ("Agent", 1, 3100),
          "cookbook: slowest tools")
    check(row("Which tools are slowest?", agent="codex"), [], "cookbook: Codex has no durations")
    check([(r["skill"], r["loads"], r["agents"], r["how"]) for r in answers["Which skills were loaded each day?"]],
          [("demo", 1, "grok", "read"), ("demo", 1, "codex", "read"), ("typed", 1, "codex", "command"), ("demo", 2, "claude", "command, tool")],
          "cookbook: skills loaded per day")
    check([(r["skill"], r["last_loaded"] is None) for r in answers["Which skills of my plugins were not loaded in the last 30 days?"]],
          [("unused", True), ("old-skill", False)], "cookbook: skills not loaded in 30 days")
    check([r["skill"] for r in answers["Which skills of a list I give were not loaded in the last 30 days?"]],
          ["analytics", "humanizer", "translator"], "cookbook: the same for a list")
    check([(r["command"], r["times"]) for r in answers["Which commands do I type?"]], [("demo-plugin:demo", 1), ("typed", 1)], "cookbook: commands typed")
    check([(r["agent"], r["subagent_type"], r["runs"], whole(r["tokens"]), whole(r["tool_calls"]), whole(r["failed_calls"]), r["median_seconds"])
           for r in answers["Which subagent types do I use, and what do they cost?"]],
          [("claude", "Explore", 1, 1000, 2, 1, 3.0), ("grok", "general-purpose", 1, None, 1, 0, 4.0)], "cookbook: subagent types and their cost")
    check([(r["agent"], r["sessions"], r["searches_per_session"], r["usual_first_search"], r["searches_to_first_read"], r["seconds_to_first_read"],
            r["re_search_pct"], r["sessions_with_no_read"]) for r in answers["How do agents find notes, per day and agent?"]],
          [("codex", 1, 1.0, "grep", 1.0, 2.0, 0.0, 0), ("claude", 1, 2.0, "grep", 2.0, 4.0, 50.0, 0)],
          "cookbook: the brain-lookup figures of the old report")
    check([(r["query"], r["times"]) for r in answers["Which searches found nothing?"]], [("acme", 1)], "cookbook: searches that found nothing")
    check([(r["version"], r["trials"], r["scored"], r["not_ok"], r["passed_pct"])
           for r in row("How did each version do, per run and agent?", plugin="demo-plugin")],
          [("main", 2, 2, 0, 50.0), ("pr", 2, 1, 1, 100.0)], "cookbook: pass rate per version, complete runs only")
    check([(r["title"], r["agent"], r["tool_calls"], r["skills"]) for r in answers["What happened in the sessions that led to feedback?"]],
          [("The skill missed a step: twice", "claude", 9, "demo")], "cookbook: feedback joined to its session")
    check(len(answers["What happened in the latest session, call by call?"]), 12, "cookbook: the latest session, its subagent's events included")

    # The SQL the other pages of the skill show runs too.
    shown = [sql for page in ("SKILL.md", "reference/machines.md", "reference/schema.md")
             for sql in re.findall(r'tools/query\.sh" "(SELECT[^"]+)"', (HERE.parent / page).read_text(encoding="utf-8"))]
    check(len(shown), 2, "the pages of the skill show two queries outside the cookbook")
    for sql in shown:
        done = world.run(sql)
        check((done.returncode, errors(done)), (0, ""), f"a query shown in the skill's pages runs: {sql[:50]}")

    # Output shapes, SQL from stdin, the month filter, the sh wrapper.
    done = world.run("SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL")
    check(done.stdout.splitlines()[:3], ["| agent  | n |", "|--------|--:|", "| claude | 2 |"], "the default output is a Markdown table")
    check(world.run("--csv", "SELECT agent, count(*) AS n FROM sessions GROUP BY ALL ORDER BY ALL").stdout.splitlines()[:2], ["agent,n", "claude,2"], "--csv")
    check(json.loads(world.run("--json", "-", stdin="SELECT 7 AS n").stdout), [{"n": 7}], "SQL from stdin")
    done = world.run("--json", "SELECT 8 AS n")
    check((json.loads(done.stdout), done.stderr.splitlines()), ([{"n": 8}], [
        f"{NOTE}1 file(s), {partial}. One of them: {loose}",
        f"{NOTE}1 file(s), eval manifest: not a JSON object. One of them: "
        f"{world.private('demo-plugin', 'evals') / 'laptop' / '2030-01-05-0900-demo' / 'manifest.json'}"]),
          "the rows, and one line on stderr per kind of input file left out")
    odd = "\u2026 \u2192 \u00e9"  # text in and out is UTF-8, also under a locale that cannot write it
    done = subprocess.run([sys.executable, "-I", str(HERE / "query.py"), "--json", "-"], input=f"SELECT '{odd}' AS x".encode("utf-8"),
                          env=dict(world.env(), LC_ALL="en_US.ISO8859-1", LANG="en_US.ISO8859-1"), capture_output=True, timeout=120,
                          cwd=world.root)
    check((done.returncode, json.loads(done.stdout.decode("utf-8") or "null"), done.stderr.decode("utf-8").startswith(NOTE)), (0, [{"x": odd}], True),
          "under a Latin-1 locale: UTF-8 SQL from stdin, UTF-8 rows out")
    recent = time.strftime("%Y-%m", time.gmtime(now - 3 * DAY))
    check(world.rows("SELECT count(*) AS n FROM sessions WHERE session = '%s'" % S0), [{"n": 1}], "without --since: the old session is there")
    done = world.run("--json", "--since", recent, f"SELECT count(*) AS n FROM sessions WHERE session = '{S0}'")
    check(json.loads(done.stdout), [{"n": 0}], "--since leaves out the months before it")
    # query.sh starts through the plugin's launcher, which runs the interpreter the config records
    # (setup writes ATLAS_COMPOUND_PYTHON): this one, here.
    recorded = tmp / "with-python.env"
    recorded.write_text(world.cfg.read_text() + f"ATLAS_COMPOUND_PYTHON={sys.executable}\n")
    done = subprocess.run(["sh", str(HERE / "query.sh"), "--json", "SELECT count(*) AS n FROM sessions"],
                          env=dict(world.env(), ATLAS_CONFIG=str(recorded), UV_PYTHON_DOWNLOADS="never", XDG_CACHE_HOME=str(tmp / "uv-cache")),
                          capture_output=True, text=True, timeout=120, cwd="/")
    check((done.returncode, json.loads(done.stdout or "null")), (0, [{"n": 4}]), "query.sh, from another folder")
    done = world.run("SELECT nope FROM sessions")
    check((done.returncode, "nope" in done.stderr, "Loading resources" in done.stderr, "\x1b" in done.stderr), (1, True, False, False),
          "a SQL error: status 1 and DuckDB's message, without its init noise")

    # Locked: once the tables are loaded the SQL cannot read or write a file, load an extension,
    # read the environment or undo any of that.
    out = world.root / "out.csv"
    for label, sql in (("write a file", f"COPY (SELECT 1) TO {query.lit(out)}"), ("read a file", f"SELECT * FROM read_text({query.lit(world.cfg)})"),
                       ("read the log again", f"SELECT * FROM read_json({query.lit(str(world.data / 'logs' / 'laptop' / month / (S1 + '.jsonl')))})"),
                       ("list a folder", "SELECT * FROM glob('/etc/*')"), ("export", f"EXPORT DATABASE {query.lit(world.root / 'export')}"),
                       ("attach a database", f"ATTACH {query.lit(world.root / 'x.db')}"), ("install an extension", "INSTALL httpfs"),
                       ("load an extension", "LOAD httpfs"), ("read the environment", "SELECT getenv('ATLAS_SECRET_PROBE')"),
                       ("unlock", "SET enable_external_access=true"), ("unlock the lock", "SET lock_configuration=false")):
        done = world.run(sql)
        check((done.returncode != 0, "ENV-VALUE-TEXT" in done.stdout + done.stderr), (True, False), f"locked: cannot {label}")
    check((out.exists(), (world.root / "export").exists(), (world.root / "x.db").exists()), (False, False, False), "locked: nothing was written")
    check(world.rows("SELECT current_setting('enable_external_access') AS access, current_setting('lock_configuration') AS locked"),
          [{"access": False, "locked": True}], "locked: the settings say so")

    # Reading changes nothing: not the log, not the runs, not the entries, not the home folder.
    check(changed(before, tree(world.root)), [], "no file of the data was changed or added by any query")
    check(sorted(p.name for p in world.temp.iterdir()), [], "every work folder was removed")
    check([p.name for p in (world.root / "home").iterdir()], [], "nothing in the home folder")
    return world, other


def test_pull(tmp: Path) -> int:
    """pull.py from end to end, with rsync and without DuckDB: the tags it trusts, and git."""
    if not shutil.which("rsync"):
        return 1
    world = World(tmp, "pull-run")
    world.marketplace(skills=("demo",))
    far = tmp / "pull-run-server" / "feedback" / "server"
    far.mkdir(parents=True)
    name = "2030-01-01-from-the-server-0000eeee.md"
    (far / name).write_text("---\nid: 0000eeee\nstatus: draft\n---\n", encoding="utf-8")
    mine = world.private("demo-plugin", "feedback")
    mine.mkdir(parents=True)
    pulled = lambda **more: world.run(str(far), str(mine), tool="pull.py", **more)
    # A shell that exports another tag than the config file's: the feedback and eval tools of that
    # shell write under the exported tag, which a pull of a machine with that tag would overwrite.
    done = pulled(ATLAS_MACHINE="server")
    check((done.returncode, "ATLAS_MACHINE is server" in done.stderr, (mine / "server").exists()), (2, True, False),
          "pull refuses a shell whose exported ATLAS_MACHINE is not the config file's")
    check(json.loads(world.run("--paths", ATLAS_MACHINE="server").stdout)["machine"], "laptop",
          "--paths shows this machine's tag from the config file, not an exported one")
    # The private folder sits in the checkout (.compound/.local/): a tracked file under the tag folder, on
    # the disk or deleted from it, and a tag folder git does not ignore, are refused.
    holder = world.repo
    git = lambda *args: subprocess.run(["git", "-C", str(holder), *args], check=True, capture_output=True, env=cc.git_env())
    (holder / ".gitignore").write_text(".local/\n", encoding="utf-8")
    (mine / "server").mkdir()
    (mine / "server" / name).write_text("tracked\n", encoding="utf-8")
    git("add", "-f", "--", str(mine / "server" / name))
    done = pulled()
    check((done.returncode, (mine / "server" / name).read_text(encoding="utf-8")), (2, "tracked\n"),
          "pull refuses a tag folder that holds a file git tracks")
    shutil.rmtree(mine / "server")
    done = pulled()
    check((done.returncode, (mine / "server").exists()), (2, False), "pull refuses a tag folder whose tracked file was deleted from the disk")
    git("rm", "-q", "-r", "--cached", "--", str(mine / "server"))
    (holder / ".gitignore").write_text("", encoding="utf-8")
    done = pulled()
    check((done.returncode, "ignore" in done.stderr, (mine / "server").exists()), (2, True, False), "pull refuses a folder git does not ignore")
    (holder / ".gitignore").write_text(".local/\n", encoding="utf-8")
    done = pulled()
    check((done.returncode, (mine / "server" / name).read_text(encoding="utf-8")), (0, (far / name).read_text(encoding="utf-8")),
          "pull into an ignored folder with no tracked file: the other machine's entry arrives")
    # A copy that is newer here than on the other machine is kept: rsync --update.
    (mine / "server" / name).write_text("---\nid: 0000eeee\nstatus: pending\n---\n", encoding="utf-8")
    later = time.time() + 3600
    os.utime(mine / "server" / name, (later, later))
    done = pulled()
    check((done.returncode, "status: pending" in (mine / "server" / name).read_text(encoding="utf-8")), (0, True),
          "pull never replaces a file that is newer on this side")
    # The checkout's .compound/.local itself a link to a shared folder: refused, though the folder
    # it leads to has the private folder's layout.
    local = world.repo / ".compound" / ".local"
    shared = tmp / "pull-run-shared"
    local.rename(shared)
    local.symlink_to(shared, target_is_directory=True)
    try:
        done = pulled()
        check((done.returncode, "is a link" in done.stderr), (2, True), "pull refuses a destination reached through a .compound/.local that is a link")
    finally:
        local.unlink()
        shared.rename(local)
    return 0


def test_newer(world: World, tmp: Path):
    """newer.py over the generated log: a stand-in QMD ranks a newer note beside the one each session read."""
    brain = tmp / "brain"
    (brain / "inbox" / "b.md").write_text("---\nupdated: 2999-01-01\n---\nnewer\n", encoding="utf-8")
    os.utime(brain / "inbox" / "a.md", (946684800, 946684800))  # 2000-01-01
    calls = world.root / "qmd-calls.txt"
    qmd = world.root / "qmd"
    qmd.write_text(f"""#!/bin/sh
printf '%s\\n' "$*" >> '{calls}'
case "$1" in
  collection) echo "  Path: {brain}" ;;
  query|search) echo "qmd://notes/inbox/b.md"; echo "qmd://notes/inbox/a.md"; echo "qmd://other/x.md" ;;
esac
""", encoding="utf-8")
    qmd.chmod(0o755)
    newer = lambda *a: world.run(*a, tool="newer.py")
    done = newer("--days", "60", "--delay", "0")
    check((done.returncode, "ATLAS_QMD_CMD" in done.stderr), (1, True), "newer.py: no QMD configured, a clear line")
    world.lines += [f"ATLAS_QMD_CMD={qmd}", f"ATLAS_BRAIN_PATH={brain}"]
    world.write()
    done = newer("--days", "60", "--delay", "0")
    rows = [line for line in done.stdout.splitlines() if line.startswith("| 2")]
    check((done.returncode, done.stdout.splitlines()[0], len(rows), {r.split(" | ")[1] for r in rows}, all("| inbox/b.md | 2999-01-01 |" in r for r in rows)),
          (0, "## Missed newer notes (3 in 3 queries rechecked)", 3, {"claude", "codex"}, True),
          "newer.py: each search followed by a read of the older note flags the newer one beside it")
    check(sorted({line.split()[0] for line in calls.read_text().splitlines()}), ["collection", "query", "search"], "newer.py: only QMD's read-only commands")
    check(all(" -- " in line for line in calls.read_text().splitlines() if line.split()[0] in ("query", "search")), True,
          "newer.py: the query comes after `--`, so one that starts with `-` is no option of QMD's")
    check(newer("--days", "60", "--delay", "0", "--max-queries", "1").stdout.splitlines()[0],
          "## Missed newer notes (1 in 1 queries rechecked)", "newer.py: --max-queries caps the reruns")


def test_merge(world: World, other: Path, queries: list):
    """A second machine's files, copied in with pull.py: nothing of this machine is overwritten,
    and the views return both machines, each session under its own machine."""
    if not shutil.which("rsync"):
        return 1
    logs = world.data / "logs"
    mine = tree(logs / "laptop")
    month = next((other / "logs" / "server").iterdir())
    os.mkfifo(month / "pipe.jsonl")  # what rsync must not bring over: a named pipe and a link
    (month / "link.jsonl").symlink_to(world.cfg)
    done = world.run("--dry-run", str(other / "logs" / "server"), str(logs), tool="pull.py")
    check((done.returncode, (logs / "server").exists(), "would arrive" in done.stdout), (0, False, True), "pull --dry-run copies nothing")
    own = world.run(str(other / "logs" / "laptop"), str(logs), tool="pull.py")
    check((own.returncode, "own tag" in own.stderr), (2, True), "pull: never a source named after this machine's own tag")
    (logs / "server").mkdir()
    (logs / "server" / "only-here.txt").write_text("a file the other machine does not have\n", encoding="utf-8")
    done = world.run(str(other / "logs" / "server"), str(logs), tool="pull.py")
    check((done.returncode, done.stdout.splitlines()[-1]), (0, f"3 file(s) arrived in {logs / 'server'}"), "pull: the other machine's files arrive")
    check(sorted(p.name for p in (logs / "server" / month.name).iterdir()), sorted(f"{s}.jsonl" for s in (S1, S3, S4)),
          "pull: regular files only, no named pipe and no link")
    (month / "pipe.jsonl").unlink()
    (month / "link.jsonl").unlink()
    check(changed(mine, tree(logs / "laptop")), [], "pull: no file of this machine is touched")
    check((logs / "server" / "only-here.txt").exists(), True, "pull never deletes: a file only this side has stays")
    (logs / "server" / "only-here.txt").unlink()
    check(changed(tree(other / "logs" / "server"), tree(logs / "server")), [], "pull: the other machine's files are whole")
    check(world.run(str(other / "logs" / "server"), str(logs), tool="pull.py").stdout.splitlines()[-1], f"0 file(s) arrived in {logs / 'server'}",
          "pull again: nothing new")
    with open(next((other / "logs" / "server").rglob(f"{S4}.jsonl")), "ab") as f:  # the other machine went on working
        f.write(log_record.encode(log_record.build(claude(S4, "UserPromptSubmit", "/srv/work", prompt="more"), "server")))
    check(world.run(str(other / "logs" / "server"), str(logs), tool="pull.py").stdout.splitlines()[-1], f"1 file(s) arrived in {logs / 'server'}",
          "pull after the other machine wrote more: the file that grew arrives")
    check(world.run(str(other / "logs" / "server"), str(logs / "laptop"), tool="pull.py").returncode, 2, "pull: never into a machine's own folder")
    check([tuple(r.values()) for r in world.rows("SELECT machine, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY ALL")],
          [("laptop", 4), ("server", 3)], "merged: the views return both machines")
    check([tuple(r.values()) for r in world.rows(f"SELECT machine, prompts, tool_calls FROM sessions WHERE session = '{S1}' ORDER BY machine")],
          [("laptop", 2, 9), ("server", 2, 2)], "merged: the same session id on two machines stays two sessions")
    check([tuple(r.values()) for r in world.rows(f"SELECT machine, count(*) AS n FROM events WHERE session = '{S4}' GROUP BY ALL")],
          [("server", 6)], "merged: a record is its folder's machine's, whatever its `machine` field says")
    check([r["command"] for r in world.rows("SELECT command FROM prompts WHERE machine = 'server' AND command IS NOT NULL ORDER BY command")],
          ["clear", "demo-plugin:demo"],
          "merged: the other machine's records are queryable")
    check(world.rows("SELECT count(*) AS n FROM skill_loads WHERE name = 'clear'"), [{"n": 0}], "a built-in command is not a skill load")
    check(json.loads(world.run("--paths").stdout)["log"]["machines"].keys() == {"laptop", "server"}, True, "--paths lists both machines")
    # The cookbook on two machines that share session ids: a join or a count is on machine and session.
    answers = {}
    for title, sql in queries:
        done = world.run("--json", sql)
        check((done.returncode, errors(done)), (0, ""), f"merged: the cookbook query runs: {title}")
        answers[title] = json.loads(done.stdout) if done.stdout.strip() else []
    check([(r["title"], r["agent"], r["tool_calls"]) for r in answers["What happened in the sessions that led to feedback?"]],
          [("The skill missed a step: twice", "claude", 9)], "merged: feedback joins its session on its own machine only")
    check(len(answers["What happened in the latest session, call by call?"]), 1,
          "merged: the latest session is the other machine's, not the laptop's session with the same id")
    # The same command, skill and note in session S1 on both machines: two sessions each.
    check([(r["times"], r["sessions"]) for r in answers["Which commands do I type?"] if r["command"] == "demo-plugin:demo"], [(2, 2)],
          "merged: a command typed in the same session id on two machines is two sessions")
    check(sum(r["sessions"] for r in answers["Which skills were loaded each day?"] if r["skill"] == "demo" and r["agents"] == "claude"), 2,
          "merged: a skill loaded in the same session id on two machines is two sessions")
    check([(r["reads"], r["sessions"]) for r in answers["Which notes are read most?"] if r["note"] == "inbox/a.md"], [(3, 3)],
          "merged: a note read in the same session id on two machines is two sessions (and one of Codex)")
    return 0


def test_edges(tmp: Path, queries: list):
    """What the views make of nested subagents, of a SKILL.md that is only named, and of two
    agents that logged the same session id on one machine."""
    world = World(tmp, "edges")
    brain = world.root / "brain"
    (brain / "inbox").mkdir(parents=True)
    (brain / "inbox" / "b.md").write_text("note\n", encoding="utf-8")
    log, now = Log(world.data, "laptop", brain), time.time() - DAY
    top, child, grand = "55555555-aaaa-7bbb-8ccc-000000000005", "55555555-aaaa-7bbb-8ccc-0000000000c1", "55555555-aaaa-7bbb-8ccc-0000000000c2"
    kid = dict(subagentType="general-purpose")
    shell = {"type": "Bash", "exit_code": 0, "output": [104], "timed_out": False}
    log.add(now, grok(top, "session_start", "/w", source="new"))
    log.add(now + 1, grok(top, "subagent_start", "/w", subagentId=child, subagentType="general-purpose"))
    log.add(now + 2, grok(child, "subagent_start", "/w", subagentId=grand, **kid))
    log.add(now + 3, grok(grand, "post_tool_use", "/w", toolName="run_terminal_command", toolUseId="e-1", durationMs=5,
                          toolInput={"command": "echo deep"}, toolResult=shell, **kid))
    log.add(now + 4, grok(top, "session_end", "/w", reason="shutdown"))
    check([tuple(r.values()) for r in world.rows("SELECT session, subagents, tool_calls FROM sessions")], [(top, 2, 1)],
          "a subagent's subagent folds into the session at the root")
    check(world.rows("SELECT session FROM tool_calls WHERE tool_use_id = 'e-1'"), [{"session": top}], "its tool call sits in the root session")

    s5 = "66666666-aaaa-4bbb-8ccc-000000000006"
    calls = [("PostToolUse", "Read", {"file_path": "/x/skills/read-ok/SKILL.md"}, {"file": {"numLines": 3}}),
             ("PostToolUseFailure", "Read", {"file_path": "/x/skills/read-failed/SKILL.md"}, None),
             ("PostToolUse", "Bash", {"command": "ls /x/skills/listed/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "grep -n step /x/skills/grepped/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "echo /x/skills/echoed/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "sed -n 1,200p '/x/skills/printed/SKILL.md'"}, {"stdout": ""}),
             ("PostToolUseFailure", "Bash", {"command": "cat /x/skills/cat-failed/SKILL.md"}, None),
             ("PostToolUse", "Bash", {"command": "cd /x && cat skills/after-cd/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat /x/notes.txt /x/skills/second-file/SKILL.md | head -5"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat /x/other.txt; echo /x/skills/later-word/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat /x/other.txt > /x/skills/written/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat ~/.codex/skills/home-dir/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "head -40 skills/headed/SKILL.md | tail -3"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "bash -lc 'cat skills/wrapped/SKILL.md'"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat skills/backup/SKILL.md.bak"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "cat skills/readme/README.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "true || cat skills/after-or/SKILL.md"}, {"stdout": ""}),
             ("PostToolUse", "Bash", {"command": "echo hi | cat skills/piped-into/SKILL.md"}, {"stdout": ""})]
    s6 = "66666666-aaaa-4bbb-8ccc-000000000007"
    for n, (event, tool, args, response) in enumerate(calls):
        more = dict(tool_response=response) if response is not None else dict(error="Exit code 1")
        log.add(now + 10 + n, codex(s5, event, "/w", tool_name=tool, tool_use_id=f"k-{n}", tool_input=args, **more))
        log.add(now + 10 + n, claude(s6, event, "/w", tool_name=tool, tool_use_id=f"c-{n}", duration_ms=1, tool_input=args, **more))
    check([r["name"] for r in world.rows(f"SELECT name FROM skill_loads WHERE how = 'read' AND session = '{s5}' ORDER BY name")],
          ["after-cd", "headed", "home-dir", "printed", "read-ok", "second-file", "wrapped"],
          "a skill load is a read of SKILL.md that did not fail, by a reader that starts the command; naming the file is not one")
    check(world.rows(f"SELECT name FROM skill_loads WHERE session = '{s6}'"), [],
          "in Claude Code a read of a SKILL.md is no load: it reports its loads through the Skill tool")

    # Claude Code and Codex logged the same session id on this machine: two sessions. Each typed
    # the same command, read the same note and loaded the same skill; a feedback entry written in
    # the Codex one is about that one only.
    twin = "99999999-aaaa-4bbb-8ccc-000000000009"
    source = world.marketplace(skills=("demo",))
    skill = source / "skills" / "demo" / "SKILL.md"
    for n, (make, read, load) in enumerate((
            (claude, dict(tool_name="Read", tool_input={"file_path": str(brain / "inbox" / "b.md")}, tool_response={"file": {"numLines": 1}}),
             dict(tool_name="Skill", tool_input={"skill": "demo-plugin:demo"}, tool_response={"success": True})),
            (codex, dict(tool_name="Bash", tool_input={"command": f"cat {brain / 'inbox' / 'b.md'}"}, tool_response="note\n"),
             dict(tool_name="Bash", tool_input={"command": f"cat {skill}"}, tool_response="text\n")))):
        log.add(now + 30 + n, make(twin, "UserPromptSubmit", "/w", prompt="/twin-check go"))
        log.add(now + 32 + n, make(twin, "PostToolUse", "/w", tool_use_id=f"tw-{n}", **read))
        log.add(now + 34 + n, make(twin, "PostToolUse", "/w", tool_use_id=f"tl-{n}", **load))
    entry(world.private("demo-plugin", "feedback", "laptop"), twin, agent="Codex", id="0000ffff", status="draft",
          created="2030-01-05T10:00:00Z", plugin="demo-plugin", title="Seen in the Codex session")
    asked = dict(queries)
    loads = world.rows(asked["Which skills were loaded each day?"])
    check([(r["sessions"], r["agents"]) for r in loads if r["skill"] == "demo"], [(2, "claude, codex")],
          "the same session id in two agents on one machine is two sessions (a skill load)")
    check([(r["title"], r["agent"]) for r in world.rows(asked["What happened in the sessions that led to feedback?"])],
          [("Seen in the Codex session", "codex")], "a feedback entry joins the session of its own agent only")
    commands = world.rows(asked["Which commands do I type?"])
    check([(r["times"], r["sessions"]) for r in commands if r["command"] == "twin-check"], [(2, 2)],
          "the same session id in two agents on one machine is two sessions (a command)")
    notes = world.rows(asked["Which notes are read most?"])
    check([(r["reads"], r["sessions"]) for r in notes if r["note"] == "inbox/b.md"], [(2, 2)],
          "the same session id in two agents on one machine is two sessions (a note)")


def test_before_configured(tmp: Path):
    """An entry saved and an eval run made while no ATLAS_COMPOUND_REPO line named the checkout sit
    in the state folder: once it is configured they still show, beside what its .compound/.local holds."""
    world = World(tmp, "before-configured")
    world.marketplace(skills=("demo",))
    bare = world.root / "bare.env"
    bare.write_text("".join(line + "\n" for line in world.lines if not line.startswith("ATLAS_COMPOUND_REPO=")), encoding="utf-8")
    saved = os.environ.get("XDG_STATE_HOME")
    os.environ["XDG_STATE_HOME"] = str(world.root / "state")
    try:
        early = cc.private_base(world.repo, env=False, path=bare)
    finally:
        os.environ.pop("XDG_STATE_HOME") if saved is None else os.environ.update(XDG_STATE_HOME=saved)
    check(early.is_relative_to(world.root / "state"), True, "an unconfigured checkout's private folder is in the state folder")
    entry(early / "demo-plugin" / "feedback" / "laptop", "s-early", id="0000aaaa", status="pending", created="2030-02-01T10:00:00Z",
          plugin="demo-plugin", title="Saved before setup")
    eval_run(early / "demo-plugin" / "evals" / "laptop" / "2030-02-01-0900-early", dict(complete=False, status="running"))
    entry(world.private("demo-plugin", "feedback", "laptop"), "s-late", id="0000bbbb", status="pending", created="2030-02-02T10:00:00Z",
          plugin="demo-plugin", title="Saved after setup")
    check([(r["title"], r["plugin"]) for r in world.rows("SELECT title, plugin FROM feedback ORDER BY title")],
          [("Saved after setup", "demo-plugin"), ("Saved before setup", "demo-plugin")],
          "feedback: an entry saved before the checkout was configured still shows")
    check(world.rows("SELECT run_id, plugin FROM eval_runs"), [{"run_id": "2030-02-01-0900-early", "plugin": "demo-plugin"}],
          "eval_runs: a run made before the checkout was configured still shows")


def test_new_record(tmp: Path):
    """The views over the record the hook writes now: a shell call keeps its command and the
    program it starts with, a failure its error, a pattern, a URL, a web query, a description and a
    prompt their text, credentials redacted; a failed Skill call and Claude Code's read of a SKILL.md
    are no load; an Antigravity session is turns, never closed, its child conversation folded in. And
    no planted credential reaches a table or a view."""
    world = World(tmp, "new-record")
    source = world.marketplace(skills=("demo",))
    log, now = Log(world.data, "laptop"), time.time() - DAY
    work = str(world.repo)
    marks = ["COMMIT-TEXT-Q7", "PATTERN-Q7", "GLOB-Q7", "URL-PATH-Q7", "WEB-QUERY-Q7", "DESCRIPTION-Q7", "PROMPT-Q7", "SKILL-ERROR-Q7"]
    token, key, password = "ghp_" + "a1" * 18, "sk-" + "b2" * 12, "Hunter2-Secret-Q7"
    cc_s = "77777777-aaaa-4bbb-8ccc-000000000007"
    call = lambda t, event, n, tool, args, **more: log.add(now + t, claude(cc_s, event, work, tool_name=tool, tool_use_id=f"n-{n}",
                                                                           duration_ms=1, tool_input=args, **more))
    log.add(now, claude(cc_s, "SessionStart", work, source="startup"))
    log.add(now + 0.5, claude(cc_s, "UserPromptSubmit", work, prompt=f"connect with password: {password} please"))
    call(1, "PostToolUse", 1, "Bash", {"command": "git commit -m 'COMMIT-TEXT-Q7 more words'"}, tool_response={"stdout": ""})
    call(2, "PostToolUseFailure", 2, "Bash", {"command": f"GITHUB_TOKEN={token} gh api user | grep -c login"},
         error=f"Exit code 1\ntoken {token} rejected")
    call(3, "PostToolUseFailure", 3, "Skill", {"skill": "demo-plugin:demo"}, error="SKILL-ERROR-Q7 unknown skill")
    call(4, "PostToolUse", 4, "Read", {"file_path": str(source / "skills" / "demo" / "SKILL.md")}, tool_response={"file": {"numLines": 3}})
    call(5, "PostToolUse", 5, "Grep", {"pattern": "PATTERN-Q7", "glob": "*.GLOB-Q7", "path": work}, tool_response={"numFiles": 0})
    call(6, "PostToolUse", 6, "WebFetch", {"url": f"https://docs.example.test/URL-PATH-Q7?key={key}", "prompt": "x"},
         tool_response={"code": 200})
    call(7, "PostToolUse", 7, "WebSearch", {"query": "WEB-QUERY-Q7 now"}, tool_response={"results": []})
    call(8, "PostToolUse", 8, "Agent", {"description": "DESCRIPTION-Q7", "prompt": "p" * 12, "subagent_type": "Explore"},
         tool_response={"agentId": "sub7", "totalTokens": 5})
    log.add(now + 9, claude(cc_s, "SessionEnd", work, reason="other"))

    root, child = "0ccccccc-1111-4222-8333-77777777aaaa", "0ccccccc-5555-4666-8777-77777777bbbb"
    transcript = world.root / "agy-transcript.jsonl"
    turn = {"model": "gemini-test-high", "input_tokens": 100, "cache_read_tokens": 50, "output_tokens": 10}
    transcript.write_text(json.dumps(turn) + "\n", encoding="utf-8")
    base = {"conversationId": root, "rootConversationId": root, "cwd": work, "workspacePaths": [work], "modelName": "gemini-test-high",
            "transcriptPath": str(transcript), "lastUserInput": "/demo-plugin:demo PROMPT-Q7"}
    agy = lambda t, **event: log.add(now + t, dict(base, **event))
    agy(20, hookEventName="SessionStart")
    agy(21, hookEventName="PreInvocation", invocationNum=0, initialNumSteps=1)
    agy(22, hookEventName="PreInvocation", invocationNum=1, initialNumSteps=3)
    agy(23, hookEventName="PostToolUse", stepIdx=2, error="", result="text",
        toolCall={"args": {"Path": str(source / "skills" / "demo" / "SKILL.md")}, "id": "a-1", "name": "read_file"})
    agy(24, conversationId=child, hookEventName="PostToolUse", error="", result="Command exited with code 0.\n\nCommand output:\nsub\n",
        toolCall={"args": {"CommandLine": "echo sub"}, "id": "a-2", "name": "run_command"})
    agy(25, hookEventName="Stop", terminationReason="NO_TOOL_CALL", error="")
    with open(transcript, "a", encoding="utf-8") as f:
        f.write(json.dumps(turn) + "\n")
    agy(30, hookEventName="PreInvocation", invocationNum=0, initialNumSteps=5)
    agy(31, hookEventName="Stop", terminationReason="NO_TOOL_CALL", error="")

    calls = world.rows(f"SELECT tool_use_id, program, command, error, ok, \"exit\" FROM tool_calls "
                       f"WHERE session = '{cc_s}' AND tool_class = 'shell' ORDER BY ts")
    check([tuple(r.values()) for r in calls],
          [("n-1", "git", "git commit -m 'COMMIT-TEXT-Q7 more words'", None, True, None),
           ("n-2", "gh", "GITHUB_TOKEN=[redacted] gh api user | grep -c login", "Exit code 1\ntoken [redacted] rejected", False, 1)],
          "tool_calls: a shell call is its command and the program it starts with, a failure its error, credentials redacted")
    args = {r["tool"]: json.loads(r["a"]) for r in world.rows(f"SELECT tool, CAST(args AS VARCHAR) AS a FROM tool_calls "
                                                               f"WHERE session = '{cc_s}' AND tool IN ('Grep', 'WebFetch', 'WebSearch')")}
    check((args["Grep"].get("pattern"), args["Grep"].get("glob"), args["WebFetch"].get("url"), args["WebSearch"].get("query")),
          ("PATTERN-Q7", "*.GLOB-Q7", "https://docs.example.test/URL-PATH-Q7?key=[redacted]", "WEB-QUERY-Q7 now"),
          "tool_calls: a pattern, a glob, a URL and a web query are kept, credentials redacted")
    check(world.rows(f"SELECT description, prompt_chars FROM agent_runs WHERE session = '{cc_s}'"),
          [{"description": "DESCRIPTION-Q7", "prompt_chars": 12}], "agent_runs: the description")
    check(world.rows(f"SELECT prompt FROM prompts WHERE session = '{cc_s}'"), [{"prompt": "connect with password: [redacted] please"}],
          "prompts: the text, credentials redacted")
    check(world.rows(f"SELECT how, name FROM skill_loads WHERE session = '{cc_s}'"), [],
          "skill_loads: a failed Skill call and Claude Code's read of a SKILL.md are no load")

    sessions = world.rows(f"SELECT session, agent, closed, turns, prompts, tool_calls, subagent_calls, tokens_in, tokens_cached, "
                          f"tokens_out, model FROM sessions WHERE agent = 'antigravity'")
    check([tuple(r.values()) for r in sessions], [(root, "antigravity", False, 2, 2, 2, 1, 300, 100, 20, "gemini-test-high")],
          "sessions: an Antigravity session is its turns, never closed, its tokens the last turn's totals, its child folded in")
    check(world.rows(f"SELECT how, name FROM skill_loads WHERE session = '{root}' ORDER BY how"),
          [{"how": "command", "name": "demo"}, {"how": "command", "name": "demo"}, {"how": "read", "name": "demo"}],
          "skill_loads: Antigravity's typed command on a turn's first model call, and its read of SKILL.md")

    text = world.run("--csv", "SELECT CAST(to_json(e) AS VARCHAR) AS row FROM events e").stdout
    text += "".join(world.run("--csv", f"SELECT CAST(to_json(t) AS VARCHAR) AS row FROM {view} t").stdout
                    for view in ("tool_calls", "sessions", "skill_loads", "agent_runs", "prompts", "lookups"))
    check([secret for secret in (token, key, password) if secret in text], [], "no planted credential reaches a table or a view")
    check([mark for mark in marks if mark not in text], [], "the text around them does")


def test_broken(tmp: Path):
    """Input files that no tool writes: each is left out and said so, and the query still runs."""
    world = World(tmp, "broken")
    world.marketplace()
    log, now = Log(world.data, "laptop"), time.time() - DAY
    healthy = "77777777-aaaa-4bbb-8ccc-000000000007"
    log.add(now, claude(healthy, "UserPromptSubmit", "/w", prompt="still here"))
    month = world.data / "logs" / "laptop" / time.strftime("%Y-%m", time.gmtime(now))
    outside = world.root / "outside"
    Log(outside, "laptop").add(now, claude("88888888-aaaa-4bbb-8ccc-000000000008", "UserPromptSubmit", "/w", prompt="not ours"))
    os.mkfifo(month / "pipe.jsonl")
    (month / "link.jsonl").symlink_to(next(outside.rglob("*.jsonl")))
    (world.data / "logs" / "box-z").symlink_to(outside / "logs" / "laptop")  # a machine folder that is a link: not read
    runs = world.private("demo-plugin", "evals", "laptop")
    for run_id in ("deep", "pipe", "linked", "odd-values", "large", "surrogate"):
        (runs / run_id / "derived").mkdir(parents=True)
    for run_id in ("odd-values", "large"):
        (runs / run_id / "derived" / "pairs.jsonl").write_text("", encoding="utf-8")
    (runs / "folder" / "manifest.json").mkdir(parents=True)  # a folder named like a manifest
    (runs / "surrogate" / "manifest.json").write_text('{"run_id": "surrogate", "complete": true, "suite": "\\ud800"}', encoding="utf-8")
    (runs / "deep" / "manifest.json").write_text("[" * 100000, encoding="utf-8")
    os.mkfifo(runs / "pipe" / "manifest.json")
    (outside / "manifest.json").write_text(json.dumps(dict(run_id="linked", complete=True)), encoding="utf-8")
    (runs / "linked" / "manifest.json").symlink_to(outside / "manifest.json")
    (runs / "odd-values" / "manifest.json").write_text(json.dumps(dict(run_id="odd-values", complete=True, started="2030-02-30T00:00:00Z",
                                                                        ended="2030-03-01T25:00:00Z")), encoding="utf-8")
    (runs / "odd-values" / "derived" / "trials.jsonl").write_text(
        '{"agent": "claude", "case": "a", "secs": 1%s, "big": 1%s}\n{"agent": "claude", "case": "b", "secs": 2.5, "big": 1.5}\n'
        % ("0" * 400, "0" * 400), encoding="utf-8")
    (runs / "large" / "manifest.json").write_text(json.dumps(dict(run_id="large", complete=True)), encoding="utf-8")
    row = json.dumps(dict(agent="claude", case="c", status="ok", passed=True)) + "\n"
    (runs / "large" / "derived" / "trials.jsonl").write_text(row * (query.READ_MAX // len(row) + 1), encoding="utf-8")
    entries = world.private("demo-plugin", "feedback", "laptop")
    entries.mkdir(parents=True)
    os.mkfifo(entries / "2030-01-01-pipe-0000aaaa.md")
    (entries / "2030-01-02-folder-0000cccc.md").mkdir()
    (outside / "entry.md").write_text("---\nid: 0000bbbb\nstatus: pending\n---\n", encoding="utf-8")
    (entries / "2030-01-01-linked-0000bbbb.md").symlink_to(outside / "entry.md")

    done = world.run("--json", "SELECT (SELECT count(*) FROM events) AS events, (SELECT string_agg(run_id, ',' ORDER BY run_id) FROM eval_runs) AS runs, "
                     "(SELECT count(*) FROM eval_trials) AS trials, (SELECT count(*) FROM feedback) AS entries")
    check((done.returncode, json.loads(done.stdout or "null")), (0, [{"events": 1, "runs": "large,odd-values", "trials": 2, "entries": 0}]),
          "hostile and broken inputs: the query runs over what is sound; nothing hangs, nothing outside the tree is read")
    check([tuple(r.values()) for r in world.rows("SELECT started IS NULL AS a, ended IS NULL AS b FROM eval_runs WHERE run_id = 'odd-values'")],
          [(True, True)], "a date that does not exist is left empty")
    check([tuple(r.values()) for r in world.rows("SELECT case_id, secs FROM eval_trials ORDER BY case_id")], [("a", None), ("b", 2.5)],
          "a number too large for its column is left empty")
    reasons = sorted((line.split(", ", 1)[1].split(". One of them: ")[0], line.split("left out ")[1].split(" ")[0])
                     for line in done.stderr.splitlines())
    size = f"{query.READ_MAX:,}"
    check(reasons, sorted([("derived file of an eval run: over the size limit of %s bytes" % size, "1"),
                           ("eval manifest: not a JSON object", "1"), ("eval manifest: not a regular file", "2"),
                           (f"eval manifest: {query.UNSOUND}", "1"), ("eval manifest: outside its folder (through a link)", "1"),
                           ("feedback entry: not a regular file", "2"), ("feedback entry: outside its folder (through a link)", "1"),
                           ("log file: a link, not a regular file, or not named the way the hook names one", "2")]),
          "every input left out is said on stderr, with why")
    check([tuple(r.values()) for r in world.rows("SELECT run_id, complete, loaded FROM eval_runs ORDER BY run_id")],
          [("large", True, False), ("odd-values", True, True)], "a run whose derived file was left out is not loaded, and not in eval_trials")
    found = json.loads(world.run("--paths").stdout)
    check(sum(e["count"] for e in found["skipped"]), 11, "--paths counts them too")


def test_eval_machines(tmp: Path, queries: list):
    """Two machines' runs with the same run id: each is its own run in every per-run answer."""
    world = World(tmp, "eval-machines")
    for machine, passed in (("laptop", True), ("server", False)):
        folder = world.data / "evals" / "pier-notes" / machine / "2030-02-01-0900-pier"
        head = dict(run_id="2030-02-01-0900-pier", machine="laptop", plugin="pier-notes", suite="pier")  # what a copied file may say
        eval_run(folder, dict(head, complete=True, status="complete"),
                 trials=[dict(head, agent="claude", version="v", case="c1", rep=1, status="ok", passed=passed)],
                 pairs=[dict(head, level="case", agent="claude", case="c1", a="v", b="w", winner="v" if passed else "w")])
    asked = dict(queries)
    check([(r["machine"], r["passed_pct"]) for r in world.rows(asked["How did each version do, per run and agent?"])],
          [("laptop", 100.0), ("server", 0.0)], "eval runs: per run and machine, never two machines' runs pooled")
    check([(r["machine"], r["a_wins"], r["b_wins"]) for r in world.rows(asked["Which version won the matched comparisons?"])],
          [("laptop", 1, 0), ("server", 0, 1)], "matched comparisons: per run and machine")


def test_work(tmp: Path):
    """A query's own files: a private work folder in the temp folder, removed whatever ends it,
    and removed by the next query when a killed one left it (the sweep is checked in test_loaders)."""
    world = World(tmp, "work")
    made = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; from pathlib import Path; "
                           "query.make_work(Path(sys.argv[2]))", str(HERE), str(world.temp)], capture_output=True, text=True, timeout=60)
    check((made.returncode, len(list(world.temp.iterdir()))), (0, 1), "a work folder a killed query left")
    where = world.rows("SELECT current_setting('temp_directory') AS t")[0]["t"]
    check((where.startswith(str(world.temp / query.WORK)), where.endswith("/tmp"), Path(where).exists()), (True, True, False),
          "DuckDB's temp files go to the query's work folder, removed at the end")
    check(list(world.temp.iterdir()), [], "a query removes the work folder a killed query left, and its own")
    for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP, signal.SIGKILL):
        slow = subprocess.Popen([sys.executable, "-I", str(HERE / "query.py"), "SELECT sum(hash(i)) FROM range(1000000000000) t(i)"],
                                env=world.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=world.root)
        until = time.monotonic() + 60
        while not list(world.temp.glob(f"{query.WORK}{slow.pid}-*/init.sql")) and time.monotonic() < until:
            time.sleep(0.05)
        time.sleep(0.5)
        slow.send_signal(signum)
        status = slow.wait(timeout=60)
        if signum != signal.SIGKILL:  # a killed query cannot clean up: the next query's sweep does
            check((status, list(world.temp.glob(f"{query.WORK}{slow.pid}-*"))), (128 + signum, []),
                  f"a query ended by signal {signum} removes its work folder")
        check(gone_within(lambda: duckdb_left(world.temp), 10), True, f"and its DuckDB ends with it (signal {signum})")
    world.rows("SELECT 1")  # its sweep removes the killed query's work folder
    check(list(world.temp.iterdir()), [], "the next query removes the folder a killed query left")


def test_timeout(tmp: Path):
    """A DuckDB that never finishes is stopped at the deadline, and nothing of it is left. A named
    pipe handed to DuckDB's read_json blocks it in open() while its other threads spin, waiting for
    that file, for as long as nothing writes to the pipe: a test killed while it waited left such
    DuckDBs running for hours. log_files() keeps a pipe out; here one is handed to DuckDB directly,
    past that check."""
    world = World(tmp, "timeout")
    Log(world.data, "laptop").add(time.time() - DAY, claude("99999999-aaaa-4bbb-8ccc-000000000009", "UserPromptSubmit", "/w", prompt="x"))
    month = next((world.data / "logs" / "laptop").iterdir())
    os.mkfifo(month / "pipe.jsonl")
    started = time.monotonic()
    done = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; real = query.log_files\n"
                           "query.log_files = lambda logs, since=None: real(logs, since) + [('laptop', sys.argv[2], 'pipe.jsonl', 0)]\n"
                           "try:\n    sys.exit(query.main(['--timeout', '2', '--json', 'SELECT count(*) AS n FROM events']))\n"
                           "except query.Stop as exc:\n    sys.exit(print(exc, file=sys.stderr) or exc.status)", str(HERE), month.name],
                          env=world.env(), capture_output=True, text=True, timeout=90, cwd=world.root)
    check((done.returncode, done.stdout, "ran past 2 seconds" in done.stderr, time.monotonic() - started < 30), (124, "", True, True),
          "a query past its deadline: DuckDB is stopped, one line says so, status 124")
    check((list(world.temp.iterdir()), duckdb_left(world.temp)), ([], []), "nothing of it is left: no work folder, no DuckDB")
    check(world.run("--timeout", "0", "SELECT 1").returncode, 2, "--timeout wants a number of seconds above 0")
    check(world.rows("SELECT 1 AS one"), [{"one": 1}], "a query within its deadline answers")


def test_sweep_duckdb(tmp: Path):
    """The next query's sweep removes a stale marked work folder and signals no process: a process
    whose command line names that folder's init file (a DuckDB a killed query left, or any other
    program, such as a pager showing the file) keeps running. Each DuckDB has its own watcher."""
    world = World(tmp, "sweep-duckdb")
    gone = subprocess.Popen([sys.executable, "-I", "-c", "pass"])
    gone.wait()
    marked = world.temp / f"{query.WORK}{gone.pid}-x1"
    marked.mkdir()
    (marked / "init.sql").write_text("", encoding="utf-8")
    (marked / query.MARK).write_text("")
    bystander = subprocess.Popen([sys.executable, "-I", "-c", "import time; time.sleep(60)", "-init", str(marked / "init.sql")],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.3)
        world.rows("SELECT 1")
        check((bystander.poll(), list(world.temp.iterdir())), (None, []),
              "the sweep removes a stale marked work folder and leaves a process that names its init file running")
    finally:
        bystander.kill()
        bystander.wait()


def replay_captures(folder: Path, tmp: Path, queries: list):
    """Real hook events, kept outside the repository, through the real hook, then every query."""
    world = World(tmp, "captures")
    world.lines.append("ATLAS_COMPOUND_LOG=1")
    world.write()
    hook, total = PLUGIN / "scripts" / "log-hook.sh", 0
    env = dict(world.env(), UV_PYTHON=sys.executable, UV_PYTHON_DOWNLOADS="never", XDG_CACHE_HOME=str(tmp / "uv-cache"))
    for name in ("claude", "codex", "grok"):
        for line in (folder / f"{name}.jsonl").read_text(encoding="utf-8").splitlines():
            if line.strip():
                done = subprocess.run(["sh", str(hook)], input=line.encode(), env=env, capture_output=True, timeout=60, cwd=world.root)
                check((done.returncode, done.stdout, done.stderr), (0, b"", b""), "captures: the hook is quiet")
                total += 1
    agents = world.rows("SELECT agent, count(*) AS sessions, sum(tool_calls) AS calls, sum(subagents) AS subagents FROM sessions GROUP BY ALL ORDER BY ALL")
    check([r["agent"] for r in agents], ["claude", "codex", "grok"], "captures: one session per harness, a subagent's session folded in")
    check(all(r["sessions"] == 1 and int(r["calls"]) >= 5 for r in agents), True, "captures: every session has its tool calls")
    for title, sql in queries:
        done = world.run(sql)
        check((done.returncode, done.stderr), (0, ""), f"captures: the cookbook query runs: {title}")
    return total


def view_world(tmp: Path, title: str, files: dict) -> World:
    """A world whose checkout has a plugin per key of `files`, each with the view files {name: text}."""
    world = World(tmp, title)
    (world.repo / ".claude-plugin").mkdir(parents=True)
    (world.repo / ".claude-plugin" / "marketplace.json").write_text(json.dumps(
        {"name": "tool-shed", "plugins": [{"name": p, "source": f"./plugins/{p}"} for p in files]}), encoding="utf-8")
    subprocess.run(["git", "-C", str(world.repo), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    world.lines.append(f"ATLAS_COMPOUND_REPO={world.repo}")
    world.write()
    for plugin, texts in files.items():
        folder = world.repo / "plugins" / plugin / ".compound" / "views"
        folder.mkdir(parents=True)
        for file, text in texts.items():
            (folder / file).write_text(text, encoding="utf-8")
    return world


def view_lines(done) -> list:
    return [line for line in done.stderr.splitlines() if line.startswith("query.sh: views: ")]


def test_view_names(tmp: Path):
    """A view never takes the name of a built-in table or view: DuckDB resolves a bare name in a
    view's own schema first, so a later `demo.events` would change what `demo.report` reads."""
    world = view_world(tmp, "view-names", {"demo": {
        "a.sql": "CREATE VIEW report AS SELECT count(*) AS n FROM events;\n",
        "b.sql": "CREATE VIEW events AS SELECT * FROM range(5);\nCREATE VIEW Sessions AS SELECT 1 AS one;\n"}})
    done = world.run("--json", "SELECT n FROM demo.report")
    check((done.returncode, json.loads(done.stdout or "null")), (0, [{"n": 0}]), "a view reads the built-in events, not a view named after it")
    check([line.split(": skipped, ")[1] for line in view_lines(done)],
          ["demo.events has the name of a built-in table or view", "demo.Sessions has the name of a built-in table or view"],
          "a view named after a built-in one is skipped, in any case")
    done = world.run("--json", "--no-views", "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'main'")
    names = {r["name"] for r in json.loads(done.stdout)}
    check(sorted(names), sorted(query.BUILT_IN), "the built-in names refused are the tables and views DuckDB has in main")


def test_view_owner(tmp: Path):
    """A name goes to the first definition DuckDB makes: one that does not bind reserves nothing."""
    world = view_world(tmp, "view-owner", {"sample": {
        "a.sql": "CREATE VIEW daily AS SELECT no_such_column FROM events;\n",
        "b.sql": "CREATE VIEW daily AS SELECT 2 AS two;\nCREATE VIEW DAILY AS SELECT 3 AS three;\n",
        "c.sql": "CREATE VIEW Daily AS SELECT no_such_column FROM events;\n"}})
    done = world.run("--json", "SELECT * FROM sample.daily")
    check((done.returncode, json.loads(done.stdout or "null")), (0, [{"two": 2}]), "the first definition that binds gets the name")
    folder = world.repo / "plugins" / "sample" / ".compound" / "views"
    lines = view_lines(done)
    check([line.split(": skipped, ")[0] for line in lines],
          [f"query.sh: views: {folder / 'a.sql'}, statement 1", f"query.sh: views: {folder / 'b.sql'}, statement 2",
           f"query.sh: views: {folder / 'c.sql'}, statement 1"], "a line for the one that did not bind and for each later duplicate")
    check(["no_such_column" in lines[0]] + [line.endswith(f"is already made by {folder / 'b.sql'}, statement 1") for line in lines[1:]],
          [True, True, True], "the duplicates name the definition that got the name")
    check([line for line in errors(done).splitlines() if not line.startswith("query.sh: views: ")], [], "nothing else on stderr")


def test_view_real_init(tmp: Path):
    """A view the checks passed but that DuckDB cannot make in the query's own run (here one that
    skips the checks) does not end the query: it runs again without the views, and says so. And a
    DuckDB whose .safe_mode leaves the configuration open (DuckDB 1.3.2; here a lock without it)
    gets it closed before any view is made."""
    world = view_world(tmp, "view-real-init", {"demo": {"a.sql": "CREATE VIEW fine AS SELECT 1 AS one;\n"}})
    Log(world.data, "laptop").add(time.time(), claude("r1", "UserPromptSubmit", "/w", prompt="x"))  # a log to load: the rerun loads it again
    patch = ("import sys; sys.path.insert(0, sys.argv[1]); import query\n"
             "real = query.checked_views\n"
             "query.checked_views = lambda *a: real(*a) + [dict(schema='demo', name='broken', body='SELECT no_such_column FROM events', where='x')]\n"
             "try:\n    sys.exit(query.main(['--json', sys.argv[2]]))\n"
             "except query.Stop as exc:\n    sys.exit(print(exc, file=sys.stderr) or exc.status)")
    run = lambda sql: subprocess.run([sys.executable, "-I", "-c", patch, str(HERE), sql], env=world.env(), capture_output=True,
                                     text=True, timeout=120, cwd=world.root)
    done = run("SELECT count(*) AS n FROM events")
    check((done.returncode, json.loads(done.stdout or "null"), "Traceback" in done.stderr), (0, [{"n": 1}], False),
          "a view that fails in the real init: the query still answers, over the log it loaded")
    lines = view_lines(done)
    check((len(lines), lines[0].startswith("query.sh: views: the views could not be made over the loaded rows, so this query ran without them"),
           "no_such_column" in lines[0]), (1, True, True), "one line says the views were left out, with DuckDB's reason")
    done = run("SELECT no_such_column FROM events")
    check((done.returncode, done.stdout), (1, ""), "the user's own SQL error is still an error")
    world2 = view_world(tmp, "view-open-lock", {"demo": {"a.sql": "CREATE VIEW fine AS SELECT 1 AS one;\n"}})
    check(world2.rows("SELECT one, current_setting('lock_configuration') AS locked FROM demo.fine"), [{"one": 1, "locked": True}],
          "with views loaded, the configuration is locked (by .safe_mode on DuckDB 2.0, by the line added on 1.3.2)")
    done = world2.run("--json", "SELECT no_such_column FROM demo.fine")
    check((done.returncode, done.stdout, view_lines(done)), (1, "", []), "with views that load, a SQL error is the user's: no line about the views")
    opened = ("import sys; sys.path.insert(0, sys.argv[1]); import query\n"
              "query.LOCK = 'SET enable_external_access=false;\\n'\n"
              "try:\n    sys.exit(query.main(['--json', sys.argv[2]]))\n"
              "except query.Stop as exc:\n    sys.exit(print(exc, file=sys.stderr) or exc.status)")
    done = subprocess.run([sys.executable, "-I", "-c", opened, str(HERE),
                           "SELECT one, current_setting('lock_configuration') AS locked FROM demo.fine"],
                          env=world2.env(), capture_output=True, text=True, timeout=120, cwd=world2.root)
    check((done.returncode, json.loads(done.stdout or "null")), (0, [{"one": 1, "locked": True}]),
          "a configuration the lock left open is closed before the views are made")
    for flags, title in (([], "lock-no-views"), (["--no-views"], "lock-views-off")):
        world3 = World(tmp, title)
        done = subprocess.run([sys.executable, "-I", "-c", opened.replace("['--json', ", f"[*{flags!r}, '--json', "), str(HERE),
                               "SELECT current_setting('lock_configuration') AS locked"],
                              env=world3.env(), capture_output=True, text=True, timeout=120, cwd=world3.root)
        check((done.returncode, json.loads(done.stdout or "null")), (0, [{"locked": True}]),
              f"with no view to load ({' '.join(flags) or 'no view file'}), a configuration the lock left open is closed too")
        check(world3.rows("SELECT current_setting('lock_configuration') AS locked"), [{"locked": True}],
              f"and the real lock holds with no view to load ({title})")


def test_since_local(tmp: Path):
    """--since is a month of this computer's time zone, and the log's month folders are named in
    UTC: east of UTC the month's first hours sit in the folder of the month before."""
    import calendar
    world = World(tmp, "since-local")
    log = Log(world.data, "laptop")
    for sid, when in (("a1", "2030-11-30T22:30:00Z"), ("a2", "2030-11-30T23:30:00Z"), ("a3", "2030-12-01T04:00:00Z"),
                      ("a4", "2030-12-01T09:00:00Z")):
        log.add(calendar.timegm(time.strptime(when, "%Y-%m-%dT%H:%M:%SZ")), claude(sid, "UserPromptSubmit", "/w", prompt="x"))
    seen = lambda tz: json.loads(world.run("--json", "--since", "2030-12", "SELECT list(session ORDER BY session) AS s FROM events",
                                           TZ=tz).stdout)[0]["s"]
    check(seen("Europe/Madrid"), ["a2", "a3", "a4"], "east of UTC: 00:30 on the 1st, in the folder of the month before, is read")
    check(seen("America/Los_Angeles"), ["a4"], "west of UTC: the hours of the UTC month folder that are still the month before here are left out")
    check(seen("UTC"), ["a3", "a4"], "in UTC the month is its folder")
    check([world.run("--since", m, "SELECT 1").returncode for m in ("2030-13", "2030-00", "0000-01")], [2, 2, 2], "--since wants a real month")


def test_view_deadline(tmp: Path):
    """A check of the view files that runs too long loads no view, and the query still runs."""
    world = view_world(tmp, "view-deadline", {"slow": {"a.sql": "CREATE VIEW a AS SELECT 1 AS one;\n"}})
    bin_dir = world.root / "slow-bin"
    bin_dir.mkdir()
    fake = bin_dir / "duckdb"  # the check runs sleep; the query itself is the real DuckDB
    fake.write_text(f'#!/bin/sh\ncase "$*" in *check.sql*) exec sleep 30 ;; esac\nexec {shutil.which("duckdb")} "$@"\n', encoding="utf-8")
    fake.chmod(0o755)
    started = time.monotonic()
    done = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; query.CHECK_SECONDS = 1; "
                           "sys.exit(query.run('SELECT count(*) AS n FROM events', 'json', None))", str(HERE)],
                          env=world.env(path=f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"), capture_output=True, text=True,
                          timeout=120, cwd=world.root)
    check((done.returncode, json.loads(done.stdout or "null"), time.monotonic() - started < 20), (0, [{"n": 0}], True),
          "the built-in tables answer when the check of the views runs out of time")
    check(view_lines(done), ["query.sh: views: DuckDB could not check the view files, so none is loaded: the check took over 1 second(s)"],
          "one line says why no view is loaded")
    fake.write_text(f'#!/bin/sh\ncase "$*" in *lock.sql*) exec sleep 30 ;; esac\nexec {shutil.which("duckdb")} "$@"\n', encoding="utf-8")
    done = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import query; query.CHECK_SECONDS = 1\n"
                           "try:\n    sys.exit(query.main(['--json', 'SELECT count(*) AS n FROM events']))\n"
                           "except query.Stop as exc:\n    sys.exit(print(exc, file=sys.stderr) or exc.status)", str(HERE)],
                          env=world.env(path=f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"), capture_output=True, text=True,
                          timeout=120, cwd=world.root)
    check((done.returncode, done.stdout, done.stderr.strip()),
          (2, "", "DuckDB could not be checked before the query, so nothing was queried: the check took over 1 second(s)"),
          "a lock check that gets no answer stops the query with one line: nothing runs unlocked")


def main(argv: list):
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG", "ATLAS_BRAIN_PATH", "ATLAS_CONFIG"):
        os.environ.pop(name, None)
    skipped, replayed = 0, None
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), XDG_CACHE_HOME=str(tmp / "cache"),
                          ATLAS_CONFIG=str(tmp / "none.env"))
        (tmp / "home").mkdir()
        queries = cookbook()
        check(len(queries) >= 20, True, "the cookbook has its queries")
        test_units(tmp)
        test_loaders(tmp)
        test_view_units(tmp)
        test_no_duckdb(tmp)
        test_refusals(tmp)
        skipped += test_pull(tmp)
        if shutil.which("duckdb"):
            try:  # every test that starts DuckDB is followed by a check that none of it is left
                for test in (test_locked_duckdb, test_views, test_view_names, test_view_owner, test_view_real_init, test_view_deadline):
                    guarded(tmp, test, tmp)
                guarded(tmp, test_empty, tmp, queries)
                world, other = guarded(tmp, test_generated, tmp, queries, time.time())
                guarded(tmp, test_newer, world, tmp)
                skipped += guarded(tmp, test_merge, world, other, queries)
                guarded(tmp, test_edges, tmp, queries)
                guarded(tmp, test_new_record, tmp)
                guarded(tmp, test_before_configured, tmp)
                for test in (test_broken, test_timeout, test_sweep_duckdb, test_since_local):
                    guarded(tmp, test, tmp)
                guarded(tmp, test_eval_machines, tmp, queries)
                guarded(tmp, test_work, tmp)
                if argv[:1] == ["--captures"] and len(argv) == 2:
                    replayed = guarded(tmp, replay_captures, Path(argv[1]).resolve(), tmp, queries)
            finally:
                no_duckdb_left(tmp, "the whole run")
        else:
            skipped += 1
        check([p.name for p in (tmp / "home").iterdir()], [], "nothing was written to the home folder")
    notes = ([f"{replayed} captured events replayed"] if replayed is not None else []) + (
        [f"{skipped} part(s) skipped: duckdb or rsync is not installed"] if skipped else [])
    print(f"selftest ok ({', '.join([f'{checks} checks'] + notes)})")


if __name__ == "__main__":
    main(sys.argv[1:])
