"""Checks for the session and tool-call log hook: `uv run --no-project --quiet python -I selftest.py`.

Feeds events in the shapes Claude Code, Codex and Grok send to the real hook (log-hook.sh and
log_hook.py) and checks what lands in the log, and above all what never does. Everything runs in
a throwaway folder with a throwaway config, home and state folder: the real config, the real
home and the network are never touched. Every id, path and name below is invented.

    selftest.py --captures FOLDER   also replay real hook events (FOLDER/claude.jsonl,
                                    codex.jsonl, grok.jsonl, one event per line) and check them
"""
import sys

sys.dont_write_bytecode = True

import json
import os
import shutil
import stat
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_hook
import log_lookup
import log_record as rec
import log_redact as red

HOOK = HERE / "log-hook.sh"
checks = 0

# Text that stands for what the log must never hold. Each marker sits in a place the hook is
# given and must not copy: a prompt, a tool's output, a file's content, and so on.
NEVER = {
    "prompt": "PROMPT-TEXT fix the flaky test in the billing module",
    "output": "OUTPUT-TEXT of a command",
    "file": "FILE-CONTENT line one",
    "old": "OLD-CONTENT to replace",
    "agent_prompt": "AGENT-PROMPT-TEXT look at the parser",
    "agent_reply": "AGENT-REPLY-TEXT all done",
    "last": "LAST-MESSAGE-TEXT of the turn",
    "description": "SHELL-DESCRIPTION-TEXT",
    "mcp": "MCP-VALUE-TEXT",
    "heredoc": "HEREDOC-BODY-TEXT",
    "herestring": "HERE-STRING-TEXT",
    "patch": "PATCH-BODY-TEXT",
    "query_string": "QUERY-STRING-TEXT",
    "fetch_prompt": "FETCH-PROMPT-TEXT",
    "skill_args": "SKILL-ARGS-TEXT",
    "env": "ENV-VALUE-TEXT",
    "transcript": "TRANSCRIPT-TEXT of an answer",
    "secret": "hunter2-SECRET-VALUE",
}


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def files_under(folder: Path) -> set:
    return {str(p.relative_to(folder)) for p in folder.rglob("*") if not p.is_dir()}


def records(folder: Path) -> list:
    """Every record under a data folder, in file then line order; fails on a line that is not JSON."""
    found = []
    for path in sorted(folder.rglob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            found.append(json.loads(line))
    return found


def added(folder: Path, before: list) -> list:
    """The records that were not there `before` (files are read in name order, not in time order)."""
    seen = {json.dumps(record, sort_keys=True) for record in before}
    return [record for record in records(folder) if json.dumps(record, sort_keys=True) not in seen]


def log_text(folder: Path) -> str:
    return "".join(p.read_text(encoding="utf-8") for p in sorted(folder.rglob("*.jsonl")))


class Box:
    """A throwaway home, state folder and config, and the ways to run the hook in them."""

    def __init__(self, tmp: Path, name: str, log="1", machine="box-a", extra=""):
        self.root = tmp / name
        self.data = self.root / "data"
        self.cfg = self.root / "atlas.env"
        for part in ("home", "state", "cache", "bin"):
            (self.root / part).mkdir(parents=True)
        lines = [f"ATLAS_COMPOUND_DATA={self.data}"]
        if machine:
            lines.append(f"ATLAS_MACHINE={machine}")
        if log is not None:
            lines.append(f"ATLAS_COMPOUND_LOG={log}")
        self.cfg.write_text("\n".join(lines) + "\n" + extra, encoding="utf-8")
        self.marker = self.root / "python-started"
        fake = self.root / "bin" / "uv"  # stands in for uv: leaves a mark that the Python half was started
        fake.write_text(f"#!/bin/sh\necho \"started downloads=$UV_PYTHON_DOWNLOADS\" >> '{self.marker}'\n", encoding="utf-8")
        fake.chmod(0o755)

    def env(self, fake_uv=False, **more) -> dict:
        path = os.environ.get("PATH", "")
        env = {"PATH": f"{self.root / 'bin'}:/usr/bin:/bin" if fake_uv else path,
               "HOME": str(self.root / "home"), "XDG_STATE_HOME": str(self.root / "state"),
               "XDG_CACHE_HOME": str(self.root / "cache"), "ATLAS_CONFIG": str(self.cfg),
               # uv, when it is the real one, runs the interpreter this test runs on and fetches nothing
               "UV_PYTHON": sys.executable, "UV_PYTHON_DOWNLOADS": "never",
               # what a harness leaves in a hook's environment: none of it may reach the log
               "CLAUDE_CODE_MESSAGING_TOKEN": NEVER["env"], "ATLAS_SECRET_PROBE": NEVER["env"]}
        env.update(more)
        return env

    def sh(self, event, fake_uv=False, timeout=30, shell="sh", **more):
        """Run the hook as a harness does: the sh entry point, the event on stdin."""
        data = event if isinstance(event, bytes) else json.dumps(event).encode()
        done = subprocess.run([shell, str(HOOK)], input=data, env=self.env(fake_uv, **more), capture_output=True,
                              timeout=timeout, cwd=self.root)
        check((done.returncode, done.stdout, done.stderr), (0, b"", b""), "the hook exits 0 and prints nothing")

    def py(self, event, timeout=30, **more):
        """Run the Python half directly (what log-hook.sh starts once the log is on)."""
        data = event if isinstance(event, bytes) else json.dumps(event).encode()
        done = subprocess.run([sys.executable, "-I", str(HERE / "log_hook.py"), str(self.cfg)], input=data,
                              env=self.env(**more), capture_output=True, timeout=timeout, cwd=self.root)
        check((done.returncode, done.stdout, done.stderr), (0, b"", b""), "the Python half exits 0 and prints nothing")


# --- events in the shapes the three harnesses send (every value invented) -------------------

def claude_events(work: str, transcript: str, agent_transcript: str) -> list:
    base = {"session_id": "11111111-2222-4333-8444-555555555555", "transcript_path": transcript, "cwd": work}
    turn = dict(base, prompt_id="aaaaaaaa-1111-4222-8333-444444444444", permission_mode="default", effort={"level": "medium"})
    sub = dict(turn, agent_id="a1b2c3d4e5f6a7b8c", agent_type="general-purpose")
    agent_input = {"description": "Check the parser", "prompt": NEVER["agent_prompt"], "subagent_type": "general-purpose",
                   "run_in_background": False}
    return [
        dict(base, hook_event_name="SessionStart", source="startup"),
        dict(turn, hook_event_name="UserPromptSubmit", prompt=NEVER["prompt"]),
        dict(turn, hook_event_name="PreToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="toolu_01"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_use_id="toolu_01", duration_ms=697,
             tool_input={"command": "echo hi", "description": NEVER["description"]},
             tool_response={"stdout": NEVER["output"], "stderr": "", "interrupted": False, "isImage": False}),
        dict(turn, hook_event_name="PostToolUseFailure", tool_name="Bash", tool_use_id="toolu_02", duration_ms=17,
             tool_input={"command": "ls /nowhere-zzz"}, is_interrupt=False,
             error=f"Exit code 1\nls: /nowhere-zzz: {NEVER['output']}"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Read", tool_use_id="toolu_03", duration_ms=4,
             tool_input={"file_path": f"{work}/note.txt"},
             tool_response={"type": "text", "file": {"filePath": f"{work}/note.txt", "content": NEVER["file"], "numLines": 2,
                                                     "startLine": 1, "totalLines": 2}}),
        dict(turn, hook_event_name="PostToolUse", tool_name="Write", tool_use_id="toolu_04", duration_ms=9,
             tool_input={"file_path": f"{work}/new.txt", "content": NEVER["file"] + "\nline two\n"},
             tool_response={"type": "create", "filePath": f"{work}/new.txt", "content": NEVER["file"]}),
        dict(turn, hook_event_name="PostToolUse", tool_name="Edit", tool_use_id="toolu_05", duration_ms=6,
             tool_input={"file_path": f"{work}/new.txt", "old_string": NEVER["old"], "new_string": NEVER["file"], "replace_all": True},
             tool_response={"filePath": f"{work}/new.txt", "oldString": NEVER["old"], "newString": NEVER["file"]}),
        dict(turn, hook_event_name="PostToolUse", tool_name="Skill", tool_use_id="toolu_06", duration_ms=7,
             tool_input={"skill": "demo-plugin:demo", "args": NEVER["skill_args"]},
             tool_response={"success": True, "commandName": "demo-plugin:demo"}),
        dict(base, prompt_id=turn["prompt_id"], hook_event_name="SubagentStart", agent_id=sub["agent_id"], agent_type="general-purpose"),
        dict(sub, hook_event_name="PostToolUse", tool_name="Bash", tool_use_id="toolu_07", duration_ms=13,
             tool_input={"command": "echo sub"}, tool_response={"stdout": NEVER["output"], "stderr": ""}),
        dict(sub, hook_event_name="SubagentStop", stop_hook_active=False, agent_transcript_path=agent_transcript,
             last_assistant_message=NEVER["last"], background_tasks=[], session_crons=[]),
        dict(turn, hook_event_name="PostToolUse", tool_name="Agent", tool_use_id="toolu_08", duration_ms=1570, tool_input=agent_input,
             tool_response={"status": "completed", "prompt": NEVER["agent_prompt"], "agentId": sub["agent_id"],
                            "agentType": "general-purpose", "content": [{"type": "text", "text": NEVER["agent_reply"]}],
                            "resolvedModel": "claude-test-1", "totalDurationMs": 1568, "totalTokens": 34694,
                            "totalToolUseCount": 1, "usage": {"input_tokens": 2, "output_tokens": 4}}),
        dict(turn, hook_event_name="PostToolUse", tool_name="Grep", tool_use_id="toolu_09", duration_ms=21,
             tool_input={"pattern": "def main", "path": f"{work}/src", "glob": "*.txt", "output_mode": "content"},
             tool_response={"mode": "content", "content": NEVER["output"], "numLines": 3}),
        dict(turn, hook_event_name="PostToolUse", tool_name="Glob", tool_use_id="toolu_10", duration_ms=5,
             tool_input={"pattern": "**/*.md"}, tool_response={"filenames": [f"{work}/a.md"], "numFiles": 1}),
        dict(turn, hook_event_name="PostToolUse", tool_name="WebFetch", tool_use_id="toolu_11", duration_ms=800,
             tool_input={"url": f"https://bob:{NEVER['secret']}@docs.example.com:8443/guide/start?q={NEVER['query_string']}#top",
                         "prompt": NEVER["fetch_prompt"]},
             tool_response={"bytes": 1200, "code": 200, "result": NEVER["output"]}),
        dict(turn, hook_event_name="PostToolUse", tool_name="WebSearch", tool_use_id="toolu_12", duration_ms=900,
             tool_input={"query": "posix append atomic"}, tool_response={"results": [NEVER["output"]]}),
        dict(turn, hook_event_name="PostToolUse", tool_name="mcp__notes__create_page", tool_use_id="toolu_13", duration_ms=40,
             tool_input={"title": NEVER["mcp"], "body": NEVER["mcp"] * 3, "tags": ["a", "b"], "draft": True},
             tool_response=[{"type": "text", "text": NEVER["output"]}]),
        dict(turn, hook_event_name="PostToolUse", tool_name="NoteBoard", tool_use_id="toolu_14", duration_ms=1,
             tool_input={"items": [{"content": NEVER["mcp"]}]}, tool_response={"ok": True}),
        dict(turn, hook_event_name="Stop", stop_hook_active=False, last_assistant_message=NEVER["last"]),
        dict(base, prompt_id=turn["prompt_id"], hook_event_name="SessionEnd", reason="other"),
    ]


def codex_events(work: str, transcript: str) -> list:
    base = {"session_id": "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", "transcript_path": transcript, "cwd": work}
    turn = dict(base, turn_id="0aaaaaaa-0000-7111-8222-333333333333", model="gpt-test-1", permission_mode="bypassPermissions")
    patch = f"*** Begin Patch\n*** Add File: made.txt\n+{NEVER['patch']}\n*** Update File: src/app.txt\n@@\n-{NEVER['old']}\n+{NEVER['patch']}\n" \
            f" *** Add File: not-a-header.txt\n*** Move to: src/main.txt\n*** Delete File: old.txt\n*** End Patch"
    return [
        dict(base, hook_event_name="SessionStart", model="gpt-test-1", permission_mode="bypassPermissions", source="startup"),
        dict(turn, hook_event_name="UserPromptSubmit", prompt=NEVER["prompt"]),
        dict(turn, hook_event_name="PreToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="exec-01"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="exec-01",
             tool_response=NEVER["output"] + "\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "cat build.log"}, tool_use_id="exec-02",
             tool_response="a log that says Exit code: 7 in its own text\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="apply_patch", tool_input={"command": patch}, tool_use_id="exec-03",
             tool_response="Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess. Updated the following files:\nA made.txt\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "false"}, tool_use_id="exec-04",
             tool_response="Exit code: 1\nWall time: 0 seconds\nOutput:\n"),
        dict(turn, hook_event_name="Stop", stop_hook_active=False, last_assistant_message=NEVER["last"]),
        dict(base, hook_event_name="SessionEnd", reason="other"),
    ]


def grok(event: str, pascal: str, **fields) -> dict:
    """A Grok event: camelCase keys, plus the snake_case copies Grok adds for the keys Claude Code uses."""
    mirror = {"sessionId": "session_id", "transcriptPath": "transcript_path", "permissionMode": "permission_mode",
              "toolName": "tool_name", "toolInput": "tool_input", "toolResult": "tool_response", "toolUseId": "tool_use_id",
              "durationMs": "duration_ms", "lastAssistantMessage": "last_assistant_message"}
    full = dict(hookEventName=event, hook_event_name=pascal, timestamp="2030-01-02T03:04:05.000000+00:00",
                permissionMode="default", **fields)
    full.update({snake: full[camel] for camel, snake in mirror.items() if camel in full})
    return full


def grok_events(work: str) -> list:
    parent, child = "0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888"
    main = {"sessionId": parent, "cwd": work, "workspaceRoot": work, "transcriptPath": f"{work}/.grok-session/updates.jsonl"}
    kid = {"sessionId": child, "cwd": work, "workspaceRoot": work, "subagentType": "general-purpose"}
    shell = lambda command, code: {"type": "Bash", "output": [104, 105, 10], "output_for_prompt": f"exit: {code}\n{NEVER['output']}",
                                   "exit_code": code, "command": command, "timed_out": False, "current_dir": work}
    spawn = {"description": "Check the parser", "prompt": NEVER["agent_prompt"], "background": False}
    return [
        grok("session_start", "SessionStart", source="new", sessionId=parent, cwd=work, workspaceRoot=work),
        grok("user_prompt_submit", "UserPromptSubmit", prompt=NEVER["prompt"], promptId="p-1", sessionId=parent, cwd=work),
        grok("pre_tool_use", "PreToolUse", toolName="run_terminal_command", toolUseId="call-01", toolInput={"command": "echo hi"}, **main),
        grok("post_tool_use", "PostToolUse", toolName="run_terminal_command", toolUseId="call-01", durationMs=135,
             toolInput={"command": "echo hi", "description": NEVER["description"]}, toolResult=shell("echo hi", 0), **main),
        grok("post_tool_use", "PostToolUse", toolName="run_terminal_command", toolUseId="call-02", durationMs=128,
             toolInput={"command": "ls /nowhere-zzz"}, toolResult=shell("ls /nowhere-zzz", 1), **main),
        grok("post_tool_use", "PostToolUse", toolName="read_file", toolUseId="call-03", durationMs=4, toolInput={"target_file": "./note.txt"},
             toolResult={"type": "ReadFile", "FileContent": {"content": NEVER["file"], "raw_output": NEVER["file"], "total_lines": 1,
                                                             "absolute_path": f"{work}/note.txt"}}, **main),
        grok("post_tool_use", "PostToolUse", toolName="notes__create_page", toolUseId="call-04", durationMs=30,
             toolInput={"title": NEVER["mcp"]}, toolResult=NEVER["output"], **main),
        grok("post_tool_use_failure", "PostToolUseFailure", toolName="grep", toolUseId="call-05", toolInput={"pattern": "x("},
             error=f"Tool `grep` failed to start\n{NEVER['output']}", **main),
        grok("subagent_start", "SubagentStart", subagentId=child, subagentType="general-purpose", description="Check the parser", **main),
        grok("user_prompt_submit", "UserPromptSubmit", prompt=NEVER["agent_prompt"], promptId="p-2", **kid),
        grok("post_tool_use", "PostToolUse", toolName="run_terminal_command", toolUseId="call-06", durationMs=126,
             toolInput={"command": "echo sub"}, toolResult=shell("echo sub", 0), **kid),
        grok("subagent_stop", "SubagentStop", subagentId=child, phase="gate", stopHookActive=False, lastAssistantMessage=NEVER["last"], **kid),
        grok("session_end", "SessionEnd", reason="shutdown", **kid),
        grok("post_tool_use", "PostToolUse", toolName="spawn_subagent", toolUseId="call-07", durationMs=4473, toolInput=spawn,
             toolResult={"type": "SubagentCompleted", "output": NEVER["agent_reply"], "subagent_id": child,
                         "subagent_type": "general-purpose", "tool_calls": 1, "turns": 1, "duration_ms": 4008}, **main),
        grok("stop", "Stop", reason="end_turn", lastAssistantMessage=NEVER["last"], **main),
        grok("session_end", "SessionEnd", reason="shutdown", **main),
    ]


def brief(record: dict) -> tuple:
    """The fields the expectations below compare."""
    return tuple(record.get(key) for key in ("agent", "event", "tool", "tool_class", "ok", "exit", "duration_ms"))


CLAUDE_WANT = [
    ("claude", "session_start", None, None, None, None, None),
    ("claude", "prompt", None, None, None, None, None),
    ("claude", "tool", "Bash", "shell", True, None, 697),
    ("claude", "tool", "Bash", "shell", False, 1, 17),
    ("claude", "tool", "Read", "read", True, None, 4),
    ("claude", "tool", "Write", "write", True, None, 9),
    ("claude", "tool", "Edit", "edit", True, None, 6),
    ("claude", "tool", "Skill", "skill", True, None, 7),
    ("claude", "subagent_start", None, None, None, None, None),
    ("claude", "tool", "Bash", "shell", True, None, 13),
    ("claude", "subagent_stop", None, None, None, None, None),
    ("claude", "tool", "Agent", "agent", True, None, 1570),
    ("claude", "tool", "Grep", "search", True, None, 21),
    ("claude", "tool", "Glob", "search", True, None, 5),
    ("claude", "tool", "WebFetch", "web", True, None, 800),
    ("claude", "tool", "WebSearch", "web", True, None, 900),
    ("claude", "tool", "mcp__notes__create_page", "mcp", True, None, 40),
    ("claude", "tool", "NoteBoard", "other", True, None, 1),
    ("claude", "session_end", None, None, None, None, None),
]
CODEX_WANT = [
    ("codex", "session_start", None, None, None, None, None),
    ("codex", "prompt", None, None, None, None, None),
    ("codex", "tool", "Bash", "shell", None, None, None),       # Codex does not say how a command ended
    ("codex", "tool", "Bash", "shell", None, None, None),       # "Exit code: 7" in the command's own output is not a status
    ("codex", "tool", "apply_patch", "edit", True, 0, None),    # the header Codex writes is
    ("codex", "tool", "Bash", "shell", False, 1, None),
    ("codex", "session_end", None, None, None, None, None),
]
GROK_WANT = [
    ("grok", "session_start", None, None, None, None, None),
    ("grok", "prompt", None, None, None, None, None),
    ("grok", "tool", "run_terminal_command", "shell", True, 0, 135),
    ("grok", "tool", "run_terminal_command", "shell", False, 1, 128),
    ("grok", "tool", "read_file", "read", None, None, 4),       # Grok does not say whether a read worked
    ("grok", "tool", "notes__create_page", "mcp", None, None, 30),
    ("grok", "tool", "grep", "search", False, None, None),
    ("grok", "subagent_start", None, None, None, None, None),
    ("grok", "prompt", None, None, None, None, None),
    ("grok", "tool", "run_terminal_command", "shell", True, 0, 126),
    ("grok", "subagent_stop", None, None, None, None, None),
    ("grok", "session_end", None, None, None, None, None),
    ("grok", "tool", "spawn_subagent", "agent", None, None, 4473),
    ("grok", "session_end", None, None, None, None, None),
]

# One positive and one negative case per redaction rule, by rule name: (text, what must be gone)
# and a text the rule must leave alone.
REDACTION = {
    "private key block": (("echo '-----BEGIN RSA PRIVATE KEY-----\nMIIEow1\nabc2\n-----END RSA PRIVATE KEY-----' > k", "MIIEow1"),
                          "cat key.pem && echo '-----BEGIN CERTIFICATE-----'"),
    "password in a URL": (("git clone https://alice:hunter2@example.com/o/r.git", "hunter2"), "git clone https://example.com/o/r.git"),
    "token as the user of a URL": (("curl https://abcdefghijklmnopqrstuvwx@example.com/x", "abcdefghijklmnopqrstuvwx"),
                                   "git clone ssh://git@example.com/o/r.git"),
    "authorization or cookie header": (("curl -H 'Cookie: sid=abc; theme=dark' https://example.com", "theme=dark"),
                                       "curl -H 'Accept: text/plain' https://example.com"),
    "bearer value": (("say bearer abcdef123456 now", "abcdef123456"), "the bearer of news"),
    "-u user:password": (("curl -u alice:s3cret https://example.com", "s3cret"), "sort -u names.txt && curl -u alice https://example.com"),
    "flag with a secret name": (("db --password hunter2 --host db1", "hunter2"), "db --verbose value --host db1"),
    "value with a secret name": (("export API_KEY=abc123 && ./run.sh", "abc123"), "NAME=value COUNT=3 PATH=/usr/bin:/bin ./run.sh"),
    "GitHub token": (("echo ghp_abcdefghijklmnopqrstuvwxyz0123456789", "ghp_abcdefghij"), "echo ghp_short"),
    "GitHub fine-grained token": (("echo github_pat_11ABCDEFG0abcdefghij_klmnopqrstuv", "github_pat_11"), "echo github_pat_x"),
    "sk- key": (("echo sk-test-abcdefghijklmnop", "sk-test-abc"), "echo sk-learn"),
    "Slack token": (("echo xoxb-1234567890-abcdefghij", "xoxb-1234"), "echo xoxo-hugs"),
    "AWS access key id": (("aws configure set id AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGH"), "echo AKIA123"),
    "JSON web token": (("echo eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123", "eyJhbGciOiJIUzI1NiJ9"), "echo eyJhbGci"),
    "assignment with a long opaque value": (("RELEASE=a1b2c3d4e5f6g7h8i9j0k1l2m3 ./run.sh", "a1b2c3d4e5f6"),
                                            "MODE=aaaaaaaaaaaaaaaaaaaaaaaaaaaa DIR=/a/long/path/with/slashes/and/more/parts ./run.sh"),
    "long hex run": (("git show 0123456789abcdef0123456789abcdef01234567", "0123456789abcdef0123"),
                     "git show 0123456789abcdef0123456789abcde 11111111-2222-4333-8444-555555555555"),
    "long base64 run": (("echo QWxhZGRpbjpvcGVuIHNlc2FtZQ/abc123XYZabc123XYZabc123XYZ== | base64 -d", "QWxhZGRpbjpv"),
                        "cat /private/tmp/demo/s/123456789012/scratch/notes/work/note.txt "
                        "/var/folders/ab/c1d2e3f4g5h6i7j8k9l0m1n2o3p4q5/T/tmp.AbCd1234 "
                        "/home/someone/code/toolShed2/plugins/demoPlugin3/skills/x.md"),
}


def test_redaction():
    check(sorted(REDACTION), sorted(rule[0] for rule in red.RULES), "every redaction rule has a positive and a negative case")
    for index, (name, _, _, _) in enumerate(red.RULES):
        (text, secret), plain = REDACTION[name]
        alone = red.COMPILED[index][0].sub(red.COMPILED[index][1], text)
        check((secret in alone, red.MARK in alone), (False, True), f"rule `{name}` replaces its secret")
        check(red.COMPILED[index][0].sub(red.COMPILED[index][1], plain), plain, f"rule `{name}` leaves a plain text alone")
        check(secret in red.redact(text), False, f"`{name}`: gone after all rules")
        check(red.redact(plain), plain, f"`{name}`: its plain text survives all rules")
    # Forms the named-value rules must cover, and text that is already redacted stays as it is.
    for text, secret in (("tool --token=abc123 --verbose", "abc123"), ("tool --api-key 'a b c' run", "a b c"),
                         ('curl -d \'{"password": "x y z", "user": "bob"}\' https://example.com', "x y z"),
                         ('curl -d "{\\"password\\": \\"x y z\\"}" https://example.com', "x y z"),
                         ("curl 'https://example.com/cb?token=abc123&x=1'", "abc123"),
                         ('curl -H "X-Api-Key: zzz111" https://example.com', "zzz111"),
                         ("curl -H 'Authorization: Bearer abc.def-123' https://example.com", "abc.def-123"),
                         ('export GITHUB_TOKEN="a b c" && ./run.sh', "a b c"), ("PASSWORD: hunter2", "hunter2")):
        check(secret in red.redact(text), False, f"redacted: {text}")
    once = red.redact("curl -H 'Authorization: Bearer abc.def-123' -u bob:pw https://bob:pw@example.com TOKEN=abc")
    check(red.redact(once), once, "redacting twice changes nothing")
    check(once.count("[redacted]]") + once.count("[[redacted]"), 0, "no rule eats part of another rule's mark")
    # Caps: redaction comes first, and a string longer than the rules look at loses the word the cut falls in.
    check(red.keep("TOKEN=" + "a" * 600, 20), "TOKEN=[redacted]", "redact, then cut")
    check(red.keep("word " * 200, 23), "word word word word wor…", "a cut shows")
    tail = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789"
    long = red.keep("x " * 2040 + tail, 5000)
    check((len("x " * 2040 + tail) > red.SCAN, "ghp_" in long), (True, False), "half a token at the scan limit is dropped")
    check((red.keep(None, 5), red.keep(7, 5), red.keep(["a"], 5)), (None, None, None), "only strings are kept")
    # No rule goes quadratic on a long run (the hook runs in the foreground in Grok).
    started = time.monotonic()
    for nasty in ("a." * 2048, "a-" * 2048, "--" + "a" * 4000, "x" * 4096, "=" * 4096, "a=b " * 1000, "://" * 1300,
                  "-----BEGIN PRIVATE KEY-----" * 150, '"' * 4096, "key" * 1300):
        red.keep(nasty, 500)
    check(time.monotonic() - started < 2.0, True, "the rules stay fast on hostile input")


def test_heredocs():
    drop = red.drop_heredocs
    check(drop(f"cat > note.md <<'EOF'\n{NEVER['heredoc']}\nmore\nEOF\necho done"), "cat > note.md <<'EOF' [23 bytes]\necho done",
          "a heredoc keeps its tag and a byte count")
    check(drop(f"cat <<EOF | tee x\n{NEVER['heredoc']}\nEOF"), "cat <<EOF [18 bytes] | tee x", "the rest of the line stays")
    check(drop("cat > a <<A && cat > b <<B\none\nA\ntwo\nB\nls"), "cat > a <<A [4 bytes] && cat > b <<B [4 bytes]\nls", "two heredocs on a line")
    check(drop(f"cat > n.md <<EOF\n{NEVER['heredoc']}\nand more"), "cat > n.md <<EOF [27 bytes, no end]", "no closing line: all that follows goes")
    check(drop("cat <<-EOF\n\tbody\n\tEOF\nls"), "cat <<-EOF [6 bytes]\nls", "<<- with a tabbed closing line")
    check(drop("echo $((1 << 3))"), "echo $((1 << 3))", "a shift on one line is not a heredoc")
    check(drop(f'wc -c <<< "{NEVER["herestring"]}"; cat <<< word'), "wc -c <<< [18 bytes]; cat <<< [4 bytes]", "here-strings")
    check(NEVER["heredoc"] in drop(f"x <<E\n{NEVER['heredoc']}"), False, "body gone")


def test_units(tmp: Path):
    # Which harness: told from the event, on every event of the three sets.
    work = str(tmp / "work")
    for name, events in (("claude", claude_events(work, "/t/sessions/demo/1.jsonl", "/t/a.jsonl")),
                         ("codex", codex_events(work, "/t/sessions/2030/01/02/rollout-2030-01-02T03-04-05-0aaa.jsonl")),
                         ("grok", grok_events(work))):
        check({rec.agent_of(event) for event in events}, {name}, f"every {name} event is told as {name}")
    check(rec.agent_of({"hook_event_name": "SessionEnd", "session_id": "s", "transcript_path": None}), "claude", "no mark at all: Claude Code")
    # Tool classes: one vocabulary.
    for tool, agent, want in (("Bash", "claude", "shell"), ("run_terminal_command", "grok", "shell"), ("Read", "claude", "read"),
                              ("read_file", "grok", "read"), ("Write", "claude", "write"), ("write", "grok", "write"),
                              ("write_file", "grok", "write"), ("hashline_grep", "grok", "search"), ("hashline_edit", "grok", "edit"),
                              ("Edit", "claude", "edit"), ("MultiEdit", "claude", "edit"), ("NotebookEdit", "claude", "edit"),
                              ("search_replace", "grok", "edit"), ("apply_patch", "codex", "edit"), ("Grep", "claude", "search"),
                              ("grep", "grok", "search"), ("Glob", "claude", "search"), ("list_dir", "grok", "list"), ("LS", "claude", "list"),
                              ("Skill", "claude", "skill"), ("Agent", "claude", "agent"), ("Task", "claude", "agent"),
                              ("spawn_subagent", "grok", "agent"), ("WebFetch", "claude", "web"), ("web_search", "grok", "web"),
                              ("mcp__notes__create_page", "claude", "mcp"), ("mcp__fs__read", "codex", "mcp"),
                              ("notes__create_page", "grok", "mcp"), ("notes__create_page", "claude", "other"),
                              ("TaskCreate", "claude", "other"), ("update_plan", "codex", "other")):
        check(rec.tool_class(tool, agent), want, f"class of {tool} in {agent}")
    # The repository: found without git, a worktree named after its main checkout.
    main = tmp / "repos" / "tool-shed"
    (main / ".git" / "worktrees" / "side").mkdir(parents=True)
    (main / "src" / "deep").mkdir(parents=True)
    side = tmp / "repos" / "tool-shed-side"
    (side / "pkg").mkdir(parents=True)
    (side / ".git").write_text(f"gitdir: {main}/.git/worktrees/side\n", encoding="utf-8")
    sub = tmp / "repos" / "tool-shed" / "vendor" / "lib"
    sub.mkdir(parents=True)
    (sub / ".git").write_text("gitdir: ../../.git/modules/lib\n", encoding="utf-8")
    check((rec.repo_of(str(main)), rec.repo_of(str(main / "src" / "deep")), rec.repo_of(str(side / "pkg")), rec.repo_of(str(sub)),
           rec.repo_of(str(tmp)), rec.repo_of("relative/path"), rec.repo_of(None)),
          ("tool-shed", "tool-shed", "tool-shed", "lib", None, None, None), "repo of a folder")
    # A prompt: its length and the command it starts with, never its text.
    prompt = lambda text: rec.build({"hook_event_name": "UserPromptSubmit", "session_id": "s", "prompt": text}, "box-a")
    check((prompt("/atlas-compound:status now").get("command"), prompt("/clear").get("command"), prompt("/work/x is broken").get("command"),
           prompt("hello /status").get("command"), prompt("/atlas-compound:status now")["prompt_chars"]),
          ("atlas-compound:status", "clear", None, None, 26), "the command a prompt starts with")
    # Events the log does not keep, and input that is not an event.
    for name in ("PreToolUse", "Stop", "Notification", "PreCompact", None, 5):
        check(rec.build({"hook_event_name": name, "session_id": "s"}, "box-a"), None, f"no record for {name}")
    check(rec.build({"hook_event_name": "SessionStart"}, "box-a")["session"], "unknown", "a missing session id")
    # The always-present fields.
    built = rec.build({"hook_event_name": "SessionStart", "session_id": "s", "cwd": str(main)}, "box-a", now=0)
    check(list(built)[:8], ["v", "ts", "machine", "agent", "session", "event", "cwd", "repo"], "the fields every record starts with")
    check((built["v"], built["ts"], built["machine"]), (1, "1970-01-01T00:00:00.000Z", "box-a"), "version, UTC time, machine")


def test_records(tmp: Path):
    """Each event of each harness, through the real entry point, gives the expected record."""
    work = tmp / "work"
    work.mkdir()
    transcript = tmp / "claude-transcript.jsonl"
    filler = json.dumps({"type": "user", "message": {"role": "user", "content": NEVER["transcript"] * 40}})
    transcript.write_text("\n".join(
        [filler] * 400 + [
            json.dumps({"type": "assistant", "message": {"role": "assistant", "model": "claude-test-9", "id": "msg_1",
                                                         "content": [{"type": "text", "text": NEVER["transcript"]}],
                                                         "usage": {"input_tokens": 3, "output_tokens": 9}}}),
            json.dumps({"type": "assistant", "message": {"role": "assistant", "model": "<synthetic>", "content": []}}),
            json.dumps({"type": "last-prompt", "lastPrompt": NEVER["prompt"]}),
            json.dumps({"type": "cost-state", "totalCostUSD": 0.2809205, "totalDuration": 10491, "modelUsage": {
                "claude-test-9": {"inputTokens": 18, "outputTokens": 564, "cacheReadInputTokens": 232405, "cacheCreationInputTokens": 76009},
                "claude-test-small": {"inputTokens": 2, "outputTokens": 36, "cacheReadInputTokens": 0, "cacheCreationInputTokens": 0}}}),
        ]) + "\n", encoding="utf-8")
    check(transcript.stat().st_size > rec.TAIL, True, "the transcript is longer than the part that is read")
    agent_transcript = tmp / "agent-transcript.jsonl"
    agent_transcript.write_text(json.dumps({"type": "assistant", "isSidechain": True, "message": {
        "role": "assistant", "model": "claude-test-small", "content": [{"type": "text", "text": NEVER["transcript"]}]}}) + "\n", encoding="utf-8")
    rollout = tmp / "sessions" / "2030" / "01" / "02" / "rollout-2030-01-02T03-04-05-0aaaaaaa.jsonl"
    rollout.parent.mkdir(parents=True)
    count = lambda total: json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {
        "input_tokens": total, "cached_input_tokens": total - 100, "output_tokens": total // 100, "total_tokens": total}}}})
    rollout.write_text("\n".join([
        json.dumps({"type": "turn_context", "payload": {"model": "gpt-test-1", "cwd": str(work), "summary": NEVER["transcript"]}}),
        count(19370), json.dumps({"type": "response_item", "payload": {"type": "message", "content": NEVER["transcript"]}}),
        count(117564), json.dumps({"type": "event_msg", "payload": {"type": "task_complete", "last_agent_message": NEVER["last"]}}),
    ]) + "\n", encoding="utf-8")

    box = Box(tmp, "records")
    sets = (("claude", claude_events(str(work), str(transcript), str(agent_transcript)), CLAUDE_WANT),
            ("codex", codex_events(str(work), str(rollout)), CODEX_WANT), ("grok", grok_events(str(work)), GROK_WANT))
    for name, events, want in sets:
        before = records(box.data)
        for event in events:
            box.sh(event)  # the whole path: sh, uv, Python
        got = added(box.data, before)
        check(sorted(map(repr, map(brief, got))), sorted(map(repr, want)), f"{name}: the records of a whole session")
    logged = records(box.data)
    check({r["machine"] for r in logged}, {"box-a"}, "every record carries the machine")
    check({r["v"] for r in logged}, {1}, "every record carries the schema version")
    check(sorted(str(p.relative_to(box.data)) for p in box.data.rglob("*.jsonl")), sorted(
        f"logs/box-a/{time.strftime('%Y-%m', time.gmtime())}/{session}.jsonl" for session in (
            "11111111-2222-4333-8444-555555555555", "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee",
            "0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888")),
        "one file per session, under the machine and the month")
    for path in box.data.rglob("*"):
        check(stat.S_IMODE(path.stat().st_mode), 0o700 if path.is_dir() else 0o600, f"private: {path.name}")
    text = log_text(box.data)
    for what, marker in NEVER.items():
        check(marker in text, False, f"never in the log: {what}")
    for banned in ("OUTPUT", "CONTENT", "PROMPT-TEXT", "last_assistant_message", "tool_response", "toolResult", "output_for_prompt"):
        check(banned in text, False, f"never in the log: {banned}")
    check(max(len(line.encode()) for line in text.splitlines()) <= rec.LINE_MAX, True, "no record is longer than the cap")

    by = lambda agent, **match: [r for r in logged if r["agent"] == agent and all(r.get(k) == v for k, v in match.items())]
    only = lambda agent, **match: (by(agent, **match) + [{}])[0] if len(by(agent, **match)) == 1 else {"not one": by(agent, **match)}
    # Claude Code
    check(only("claude", event="session_start").get("source"), "startup", "claude: session start")
    check(only("claude", event="prompt").get("prompt_chars"), len(NEVER["prompt"]), "claude: a prompt is a length")
    check(only("claude", tool_use_id="toolu_01")["args"], {"command": "echo hi", "command_chars": 7}, "claude: shell arguments")
    check((only("claude", tool_use_id="toolu_02").get("error"), only("claude", tool_use_id="toolu_02").get("exit")), ("Exit code 1", 1),
          "claude: the first line of an error, and its exit code")
    check(only("claude", tool_use_id="toolu_03")["args"], {"path": f"{work}/note.txt", "lines": 2}, "claude: a read is a path and a line count")
    check(only("claude", tool_use_id="toolu_04")["args"], {"path": f"{work}/new.txt", "bytes": len(NEVER["file"]) + 10, "lines": 2},
          "claude: a write is a path and sizes")
    check(only("claude", tool_use_id="toolu_05")["args"], {"path": f"{work}/new.txt", "old_bytes": len(NEVER["old"]),
                                                          "new_bytes": len(NEVER["file"]), "replace_all": True}, "claude: an edit is a path and sizes")
    skill = only("claude", tool_use_id="toolu_06")
    check((skill.get("skill"), skill.get("args")), ("demo-plugin:demo", {"args_chars": len(NEVER["skill_args"])}), "claude: a skill load")
    inside = only("claude", tool_use_id="toolu_07")
    check((inside.get("in_subagent"), inside.get("agent_id"), inside.get("agent_type")), (True, "a1b2c3d4e5f6a7b8c", "general-purpose"),
          "claude: a call made inside a subagent")
    check(only("claude", tool_use_id="toolu_01").get("in_subagent"), None, "claude: a call of the main session is not marked")
    stop = only("claude", event="subagent_stop")
    check((stop.get("agent_id"), stop.get("agent_type"), stop.get("model"), stop.get("in_subagent")),
          ("a1b2c3d4e5f6a7b8c", "general-purpose", "claude-test-small", None), "claude: subagent stop, with the model from its transcript")
    launch = only("claude", tool_use_id="toolu_08")
    check({k: launch.get(k) for k in ("subagent_type", "sub_id", "sub_model", "sub_tokens", "sub_tool_calls", "sub_duration_ms", "args")},
          {"subagent_type": "general-purpose", "sub_id": "a1b2c3d4e5f6a7b8c", "sub_model": "claude-test-1", "sub_tokens": 34694,
           "sub_tool_calls": 1, "sub_duration_ms": 1568, "args": {"description": "Check the parser", "prompt_chars": len(NEVER["agent_prompt"])}},
          "claude: an agent launch has its type, description and totals")
    check(only("claude", tool_use_id="toolu_09")["args"], {"pattern": "def main", "path": f"{work}/src", "glob": "*.txt"}, "claude: a search")
    check(only("claude", tool_use_id="toolu_11")["args"], {"host": "docs.example.com:8443", "path": "/guide/start"},
          "claude: a fetch is a host and a path")
    check(only("claude", tool_use_id="toolu_12")["args"], {"query": "posix append atomic"}, "claude: a web search is its query")
    check(only("claude", tool_use_id="toolu_13")["args"], {"keys": {"title": len(NEVER["mcp"]), "body": 3 * len(NEVER["mcp"]), "tags": 10, "draft": 4}},
          "claude: an MCP tool is key names and sizes")
    check(list(only("claude", tool_use_id="toolu_14")["args"]["keys"]), ["items"], "claude: an unknown tool is key names and sizes")
    end = only("claude", event="session_end")
    check({k: end.get(k) for k in ("reason", "model", "tokens_in", "tokens_cached", "tokens_out", "cost_usd")},
          {"reason": "other", "model": "claude-test-9", "tokens_in": 18 + 232405 + 76009 + 2, "tokens_cached": 232405,
           "tokens_out": 600, "cost_usd": 0.280921}, "claude: session end, with the model and totals from the transcript's last lines")
    # Codex
    check({r.get("model") for r in by("codex") if r["event"] != "session_end"}, {"gpt-test-1"}, "codex: the model on every event that has it")
    patch = only("codex", tool_use_id="exec-03")["args"]
    check((patch["paths"], patch["files"]), (["made.txt", "src/app.txt", "src/main.txt", "old.txt"], 4),
          "codex: a patch is the paths in its headers (a header inside a file's content is not one)")
    end = only("codex", event="session_end")
    check({k: end.get(k) for k in ("reason", "model", "tokens_in", "tokens_cached", "tokens_out")},
          {"reason": "other", "model": "gpt-test-1", "tokens_in": 117564, "tokens_cached": 117464, "tokens_out": 1175},
          "codex: session end, with the model and the last running total of the rollout file")
    # Grok
    check(only("grok", event="session_start").get("source"), "new", "grok: session start")
    check(only("grok", tool_use_id="call-03")["args"], {"path": "./note.txt", "lines": 1}, "grok: a read")
    check(only("grok", tool_use_id="call-04")["args"], {"keys": {"title": len(NEVER["mcp"])}}, "grok: an MCP tool")
    check(only("grok", tool_use_id="call-05").get("error"), "Tool `grep` failed to start", "grok: a failure keeps its first line")
    child = by("grok", session="0bbbbbbb-5555-7666-8777-888888888888")
    check(([r["event"] for r in child], {r.get("in_subagent") for r in child}, {r.get("agent_id") for r in child}, {r.get("agent_type") for r in child}),
          (["prompt", "tool", "subagent_stop", "session_end"], {True}, {"0bbbbbbb-5555-7666-8777-888888888888"}, {"general-purpose"}),
          "grok: a subagent's own session, every event marked")
    start = only("grok", event="subagent_start")
    check((start["session"], start.get("agent_id"), start.get("in_subagent")),
          ("0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888", None), "grok: the start is in the parent's session")
    launch = only("grok", tool_use_id="call-07")
    check({k: launch.get(k) for k in ("subagent_type", "sub_id", "sub_tool_calls", "sub_duration_ms", "sub_model")},
          {"subagent_type": "general-purpose", "sub_id": "0bbbbbbb-5555-7666-8777-888888888888", "sub_tool_calls": 1,
           "sub_duration_ms": 4008, "sub_model": None}, "grok: an agent launch")
    check({r.get("model") for r in by("grok")}, {None}, "grok: no model id")
    return box


def test_off(tmp: Path):
    """Off unless the config file says ATLAS_COMPOUND_LOG=1: no Python, nothing written anywhere."""
    event = {"hook_event_name": "PostToolUse", "session_id": "off", "cwd": str(tmp), "tool_name": "Bash", "tool_input": {"command": "echo hi"}}
    cases = {"key absent": None, "0": "0", "true": "true", "empty": "", "1 with a comment": "1 # on", "commented out": None}
    for label, value in cases.items():
        extra = "# ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOGGING=1\nXATLAS_COMPOUND_LOG=1\n" if label == "commented out" else ""
        box = Box(tmp, f"off-{len(label)}-{checks}", log=value, extra=extra)
        before = files_under(box.root)
        box.sh(event, fake_uv=True, ATLAS_COMPOUND_LOG="1")  # the environment does not turn it on: the file only
        check((box.marker.exists(), files_under(box.root) - before), (False, set()), f"off ({label}): no Python started, nothing written")
        check(cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1", False, f"off ({label}): compound_config agrees")
        box.py(event, ATLAS_COMPOUND_LOG="1")  # the Python half asks the file again: started on its own, it writes nothing either
        check(files_under(box.root) - before, set(), f"off ({label}): the Python half alone writes nothing")
    box = Box(tmp, "off-missing")
    box.cfg.unlink()
    before = files_under(box.root)
    box.sh(event, fake_uv=True)
    check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config file missing)")
    # A config that is not a regular file is never read and never waited on: the gate stops,
    # compound_config refuses it, and the Python half started on its own logs nothing.
    def refused(box):
        try:
            cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg)
        except cc.ConfigError:
            return True
        return False

    def become_folder(path):
        path.unlink()
        path.mkdir()

    def become_pipe(path):
        path.unlink()
        os.mkfifo(path)

    def become_dangling(path):
        path.unlink()
        path.symlink_to(path.parent / "nowhere.env")

    for label, change in (("a folder", become_folder), ("a named pipe", become_pipe), ("a link to nothing", become_dangling)):
        box = Box(tmp, f"off-odd-{len(label)}")
        change(box.cfg)
        before = files_under(box.root)
        box.sh(event, fake_uv=True, timeout=10)
        box.py(event, timeout=10)
        check((box.marker.exists(), files_under(box.root) - before, refused(box)), (False, set(), True),
              f"off (the config path is {label}): no Python started, no wait, nothing written, and compound_config refuses it")
    box = Box(tmp, "on-link")
    real = box.root / "real.env"
    box.cfg.rename(real)
    box.cfg.symlink_to(real)
    box.sh(event, fake_uv=True)
    check((box.marker.exists(), cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1"), (True, True),
          "a config that is a link to a regular file: on, in the gate and in compound_config")
    if os.geteuid() != 0:
        box = Box(tmp, "off-unreadable")
        box.cfg.chmod(0)
        before = files_under(box.root)
        box.sh(event, fake_uv=True)
        check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config unreadable)")
        box.cfg.chmod(0o600)
    box = Box(tmp, "off-relative")
    before = files_under(box.root)
    box.sh(event, fake_uv=True, ATLAS_CONFIG="atlas.env")  # a relative path would depend on the folder the agent is in
    check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config path not absolute)")
    # On: the same probe does see Python start, so the checks above can fail. Every form of the
    # line that compound_config reads as 1 turns the hook on, and nothing else does.
    on, off = True, False
    forms = (("ATLAS_COMPOUND_LOG=1", on), ("export ATLAS_COMPOUND_LOG=1", on), ("  ATLAS_COMPOUND_LOG = 1  ", on),
             ('ATLAS_COMPOUND_LOG="1"', on), ("ATLAS_COMPOUND_LOG='1'", on), ("ATLAS_COMPOUND_LOG=1\r", on),
             ("\texport\tATLAS_COMPOUND_LOG\t=\t1", on), ("ATLAS_COMPOUND_LOG=1 ", on),
             ("ATLAS_COMPOUND_LOG=0\nATLAS_COMPOUND_LOG=1", on),   # the last line wins
             ("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=", off),   # and a later empty value switches it off
             ("ATLAS_COMPOUND_LOG=\nATLAS_COMPOUND_LOG=1", on), ("ATLAS_COMPOUND_LOG=1\n# ATLAS_COMPOUND_LOG=0", on),
             ("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=''", off), ("ATLAS_COMPOUND_LOG=1\n  export  ATLAS_COMPOUND_LOG = \"0\" ", off),
             ("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=0", off), ("ATLAS_COMPOUND_LOG=11", off), ('ATLAS_COMPOUND_LOG="1', off),
             ("exportATLAS_COMPOUND_LOG=1", off), ("ATLAS_COMPOUND_LOG 1", off), ("ATLAS_COMPOUND_LOG=yes", off),
             ("1ATLAS_COMPOUND_LOG=1", off), ('"ATLAS_COMPOUND_LOG=1"', off), ("-ATLAS_COMPOUND_LOG=1", off),
             ("ATLAS_COMPOUND_LOG=1\n-ATLAS_COMPOUND_LOG=0", on), ("ATLAS_COMPOUND_LOG=1\nMY_ATLAS_COMPOUND_LOG=0", on),
             ("ATLAS_COMPOUND_LOG=0\n\ufeffATLAS_COMPOUND_LOG=1", on),  # a byte-order mark is dropped on any line
             ("ATLAS_COMPOUND_LOG=1", on))                         # written below with no final newline
    shells = ["sh"] + [shell for shell in ("/bin/dash", "/bin/bash") if os.access(shell, os.X_OK)]  # /bin/sh is one or the other
    for index, (form, want) in enumerate(forms):
        for shell in shells:
            box = Box(tmp, f"form-{index}-{Path(shell).name}", log=None)
            box.cfg.write_text(f"ATLAS_BRAIN_PATH=/b\n{form}" + ("" if index == len(forms) - 1 else "\n"), encoding="utf-8")
            box.sh(event, fake_uv=True, shell=shell)
            check((box.marker.exists(), cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1"), (want, want),
                  f"the gate ({shell}) and compound_config read the line the same way: {form!r}")
    box = Box(tmp, "no-fetch")
    box.sh(event, fake_uv=True, UV_PYTHON_DOWNLOADS="automatic")
    check(box.marker.read_text(encoding="utf-8"), "started downloads=never\n", "uv is started once, and told not to fetch an interpreter")
    box = Box(tmp, "form-bom", log=None)
    box.cfg.write_bytes(b"\xef\xbb\xbfATLAS_COMPOUND_LOG=1\r\nATLAS_BRAIN_PATH=/b\r\n")
    box.sh(event, fake_uv=True)
    check((box.marker.exists(), cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1"), (True, True),
          "a config saved with a byte-order mark and Windows line ends: on, in the gate and in compound_config")
    # uv missing: still quiet, nothing written.
    box = Box(tmp, "no-uv")
    (box.root / "bin" / "uv").unlink()
    before = files_under(box.root)
    box.sh(event, fake_uv=True)
    check(files_under(box.root) - before, set(), "on, but no uv on the PATH: nothing written, no error")
    check(os.access(HOOK, os.X_OK) and HOOK.read_text(encoding="utf-8").startswith("#!/bin/sh\n"), True, "log-hook.sh can be run as it is")
    box = Box(tmp, "direct")
    done = subprocess.run([str(HOOK)], input=json.dumps(event).encode(), env=box.env(), capture_output=True, timeout=30, cwd="/")
    check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"", b"", 1), "run by its own path, from another folder")
    done = subprocess.run(["sh", HOOK.name], input=json.dumps(event).encode(), env=box.env(), capture_output=True, timeout=30, cwd=HERE)
    check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"", b"", 1), "run by a relative path: does nothing")


def test_where(tmp: Path):
    """Where the log goes: the pinned folder, the plugin's own checkout, the state folder."""
    event = {"hook_event_name": "SessionStart", "session_id": "where/../odd id", "cwd": str(tmp)}
    month = time.strftime("%Y-%m", time.gmtime())
    box = Box(tmp, "where-pinned", machine="box-b")
    box.py(event)
    check(sorted(files_under(box.data)), [f"logs/box-b/{month}/where-..-odd-id.jsonl"], "pinned: the session id is made a safe file name")
    check(records(box.data)[0]["session"], "where/../odd id", "the record keeps the id as sent")
    # Unpinned, with two configured checkouts, one of which lists atlas-compound.
    git = shutil.which("git")
    check(bool(git), True, "git is needed for this check")
    market, other = tmp / "where-market", tmp / "where-other"
    for repo, catalog in ((market, {"name": "m", "plugins": [{"name": "atlas-compound", "source": "./plugins/atlas-compound"}]}),
                          (other, {"name": "o", "plugins": [{"name": "alpha", "source": "./plugins/alpha"}]})):
        (repo / ".claude-plugin").mkdir(parents=True)
        (repo / ".claude-plugin" / "marketplace.json").write_text(json.dumps(catalog), encoding="utf-8")
        (repo / "plugins" / catalog["plugins"][0]["name"]).mkdir(parents=True)
        (repo / ".gitignore").write_text(".local/\n", encoding="utf-8")
        subprocess.run([git, "-C", str(repo), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    box = Box(tmp, "where-repo", machine="box-b")
    box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-b\nATLAS_COMPOUND_REPO={other}\nATLAS_COMPOUND_REPO={market}\n", encoding="utf-8")
    box.py(event)
    check(sorted(files_under(market / "plugins" / "atlas-compound")), [f".local/logs/box-b/{month}/where-..-odd-id.jsonl"],
          "unpinned: the log lives in .local/ of atlas-compound's own checkout")
    status = subprocess.run([git, "-C", str(market), "status", "--porcelain", "--", "plugins"], capture_output=True, text=True,
                            env=cc.git_env()).stdout
    check(".local" in status, False, "and git does not offer it for a commit")
    # A data folder inside a checkout: git is asked whether it could be committed, once per
    # session (the event that finds no file of the session yet), never per event.
    asked = tmp / "where-git-calls"
    spy = tmp / "where-spy"
    spy.mkdir()
    (spy / "git").write_text(f"#!/bin/sh\necho \"$*\" >> '{asked}'\nexec '{git}' \"$@\"\n", encoding="utf-8")
    (spy / "git").chmod(0o755)
    calls = lambda: len(asked.read_text(encoding="utf-8").splitlines()) if asked.exists() else 0
    spied = f"{spy}:{os.environ.get('PATH', '')}"
    step = lambda session: {"hook_event_name": "UserPromptSubmit", "session_id": session, "cwd": str(tmp), "prompt": "hi"}
    inside = tmp / "where-inside"
    inside.mkdir()
    (inside / ".gitignore").write_text("kept-out/\n", encoding="utf-8")
    subprocess.run([git, "-C", str(inside), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    box = Box(tmp, "where-checked")
    box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_DATA={inside / 'kept-out'}\n", encoding="utf-8")
    box.py(step("one"), PATH=spied)
    first = calls()
    check((first > 0, len(records(inside / "kept-out"))), (True, 1), "a data folder in a checkout that git ignores: asked, then logged")
    box.py(step("one"), PATH=spied)
    box.py(step("one"), PATH=spied)
    check((calls(), len(records(inside / "kept-out"))), (first, 3), "later events of the session start no git")
    box.py(step("two"), PATH=spied)
    check((calls() > first, len(records(inside / "kept-out"))), (True, 4), "the first event of another session asks again")
    for label, made in (("that does not exist yet", False), ("that exists", True)):
        box = Box(tmp, f"where-open-{made}")
        open_data = inside / f"open-{made}"
        if made:
            open_data.mkdir()
        box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_DATA={open_data}\n", encoding="utf-8")
        before = files_under(inside)
        box.py(step("one"), PATH=spied)
        check((files_under(inside) - before, open_data.is_dir()), (set(), made),
              f"a data folder {label}, in a checkout, that git could commit: nothing is logged, nothing is made")
    before = calls()
    box = Box(tmp, "where-outside")
    box.py(step("one"), PATH=spied)
    box.py(step("one"), PATH=spied)
    check((calls(), len(records(box.data))), (before, 2), "a pinned data folder outside any checkout: git is never started")
    box = Box(tmp, "where-state", machine=None)
    box.cfg.write_text("ATLAS_COMPOUND_LOG=1\n", encoding="utf-8")
    box.py(event)
    host = cc.machine_from_hostname()
    check(sorted(files_under(box.root / "state")), [f"atlas/compound/logs/{host}/{month}/where-..-odd-id.jsonl"],
          "no checkout, nothing pinned: the state folder, under a machine tag made from the host name")
    check(files_under(box.root / "home"), set(), "nothing in the home folder")
    # A config that cannot be used: log nothing, say nothing.
    for label, lines in (("a data folder that is not absolute", "ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_DATA=relative/data\n"),
                         ("a machine tag that is not a path segment", "ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=Bad/Tag\n")):
        box = Box(tmp, f"where-bad-{len(label)}")
        box.cfg.write_text(lines, encoding="utf-8")
        before = files_under(box.root)
        box.py(event)
        check(files_under(box.root) - before, set(), f"{label}: nothing is logged")
    if os.geteuid() != 0:
        box = Box(tmp, "where-readonly")
        box.data.mkdir()
        box.data.chmod(0o500)
        box.py(event)
        check(files_under(box.data), set(), "a data folder that cannot be written: nothing is logged, no error")
        box.data.chmod(0o700)


def test_lookups(tmp: Path):
    """The brain-lookup checks of the hook this one replaces: what counts as a lookup, and that
    no note text and no other vault gets in."""
    brain = tmp / "brain"
    (brain / "inbox").mkdir(parents=True)
    (brain / "inbox" / "a.md").write_text("note\n", encoding="utf-8")
    foreign = tmp / "other-project"
    (foreign / "inbox").mkdir(parents=True)
    (foreign / "inbox" / "a.md").write_text("other\n", encoding="utf-8")
    away = tmp / "elsewhere"
    away.mkdir()
    box = Box(tmp, "lookups", extra=f"ATLAS_BRAIN_PATH={brain}\nATLAS_QMD_CMD=/opt/q/qmd\n")

    def bash(command, cwd=str(away), **extra):
        return dict(hook_event_name="PostToolUse", session_id="look", cwd=cwd, tool_name="Bash", tool_input=dict(command=command), **extra)

    events = [
        bash(f"cd {brain} && /opt/q/qmd query $'lex: acme price\\nvec: what acme pays' -n 5; sed -n 1,9p inbox/a.md"),
        bash(f"grep -rn 'ACME-4821' {brain}", tool_response=dict(stdout="x\ny\n", returnCodeInterpretation="No matches found")),
        bash(f"cat > {brain}/inbox/new.md <<'NOTE-END'\n{NEVER['heredoc']}\ncd {brain} && qmd query 'heredoc phrase'\nNOTE-END"),
        bash("obsidian vault=other search query='other vault'"),
        bash(f"cd {away} && qmd search 'other index'"),
        bash("ls; grep foo /etc/hosts; cat README.md"),
        bash("sed -n 1,5p inbox/a.md; rg -n acme topics/missing"),  # after a `cd` into the brain
        bash("cat inbox/a.md", cwd=str(foreign)),  # its own inbox/a.md, not the brain's
        bash(f"cat > {brain}/inbox/n.md <<EOF \nqmd search 'heredoc one'\nEOF \ngrep -rn found {brain}"),
        dict(hook_event_name="PostToolUse", session_id="look", cwd=str(brain), tool_name="Read", tool_input=dict(file_path=str(brain / "inbox/a.md")),
             agent_id="x", agent_type="general-purpose", duration_ms=4),
        dict(hookEventName="post_tool_use", hook_event_name="PostToolUse", sessionId="look-g", cwd=str(away), toolName="read_file",
             toolInput=dict(target_file=str(brain / "inbox/a.md"))),
        dict(hook_event_name="PostToolUse", session_id="look-c", turn_id="t1", cwd=str(brain), tool_name="Bash",
             tool_input=dict(command="rg -il acme ."), tool_response=""),
    ]
    for event in events:
        box.py(event)
    logged = records(box.data)
    check(len(logged), len(events), "every tool call is logged, with or without a lookup")
    got = [(r["agent"], item["kind"], item.get("query"), item.get("paths")) for r in logged for item in r.get("lookup", [])]
    want = [
        ("claude", "qmd_query", "lex: acme price\nvec: what acme pays", None),
        ("claude", "read", None, ["inbox/a.md"]),
        ("claude", "grep", "ACME-4821", None),
        ("claude", "read", None, ["inbox/a.md"]),
        ("claude", "read", None, ["inbox/a.md"]),
        ("codex", "grep", "acme", None),
        ("grok", "read", None, ["inbox/a.md"]),
    ]
    check(sorted(map(repr, got)), sorted(map(repr, want)), "the lookups: a `cd` into the brain counts, another folder's same-named file does not")
    claude = [r for r in logged if r["agent"] == "claude"]
    check((claude[1]["lookup"][0].get("exit"), claude[1]["lookup"][0].get("hits")), (1, 2), "one lookup in a command gets its exit code and hit count")
    check([("exit" in item, "hits" in item) for item in claude[0]["lookup"]], [(False, False)] * 2, "two lookups in a command get neither")
    sub = [r for r in logged if r.get("in_subagent")]
    check((len(sub), sub[0]["agent_type"], sub[0]["duration_ms"], sub[0]["lookup"][0]["tool"]), (1, "general-purpose", 4, "Read"),
          "a lookup made inside a subagent")
    text = log_text(box.data)
    check((NEVER["heredoc"] in text, "heredoc phrase" in text, "heredoc one" in text), (False, False, False),
          "a heredoc logs nothing from its body, in a lookup or in the command line")
    lookups = json.dumps([r.get("lookup") for r in logged])
    check(("other vault" in lookups, "other index" in lookups), (False, False), "another vault's Obsidian or QMD call is not a lookup")
    check([r.get("lookup") for r in claude[2:6]], [None] * 4, "no lookup: a heredoc, another vault, another index, files outside the brain")
    # No brain configured: no lookup records at all.
    bare = Box(tmp, "lookups-none")
    bare.py(events[1])
    check(records(bare.data)[0].get("lookup"), None, "no brain configured: no lookup")
    # A FIFO where the log should be does not hang the hook (the timeout fails a stall), and a
    # link there is not followed.
    month = time.strftime("%Y-%m", time.gmtime())
    fifo = Box(tmp, "fifo")
    folder = fifo.data / "logs" / "box-a" / month
    folder.mkdir(parents=True)
    os.mkfifo(folder / "look.jsonl")
    started = time.monotonic()
    fifo.py(events[1], timeout=10)
    fifo.sh(events[1], timeout=20)
    check(time.monotonic() - started < 10, True, "a FIFO in place of the log does not stall the hook")
    target = tmp / "link-target.txt"
    target.write_text("", encoding="utf-8")
    link = Box(tmp, "link")
    folder = link.data / "logs" / "box-a" / month
    folder.mkdir(parents=True)
    (folder / "look.jsonl").symlink_to(target)
    link.py(events[1])
    check(target.read_text(encoding="utf-8"), "", "a link in place of the log is not written through")


def test_caps(tmp: Path):
    """Caps hold and a record never exceeds the line cap, whatever the event carries."""
    box = Box(tmp, "caps", extra=f"ATLAS_BRAIN_PATH={tmp / 'brain'}\n")
    big = "x" * 200_000
    emoji = "echo " + "🙂🙂🙂 " * 1500
    events = [
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": "/w/" + "x" * 2000, "tool_name": "Bash", "tool_use_id": "t" * 5000,
         "tool_input": {"command": "echo " + " ".join(f"word{i}" for i in range(50_000))}, "tool_response": {"stdout": big}},
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": "/w", "tool_name": "Bash", "tool_input": {"command": emoji}},
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": "/w", "tool_name": "Write",
         "tool_input": {"file_path": "/w/" + "p" * 3000, "content": big}},
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": str(tmp / "brain"), "tool_name": "Bash",
         "tool_input": {"command": "; ".join(f"cat inbox/{'n' * 150}{i}.md inbox/a.md" for i in range(60))}},
        {"hook_event_name": "PostToolUseFailure", "session_id": "caps", "cwd": "/w", "tool_name": "M" * 900, "error": "error " * 1500,
         "tool_input": {f"key{i}-{'k' * 90}": big for i in range(60)}},
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": "/w", "tool_name": "apply_patch",
         "tool_input": {"command": "*** Begin Patch\n" + "".join(f"*** Add File: {'f' * 400}{i}.txt\n+{big[:50]}\n" for i in range(80))}},
        {"hook_event_name": "PostToolUse", "session_id": "caps", "cwd": "/w", "tool_name": "Agent",
         "tool_input": {"description": "word " * 1000, "prompt": big, "subagent_type": "S" * 3000}},
        {"hook_event_name": "UserPromptSubmit", "session_id": "s" * 5000, "cwd": "/w", "prompt": "/" + "c" * 5000},
    ]
    for event in events:
        box.py(event)
    lines = log_text(box.data).splitlines()
    check(len(lines), len(events), "every oversized event still gives one record")
    check(max(len(line.encode()) for line in lines) <= rec.LINE_MAX, True, f"no line over {rec.LINE_MAX} bytes")
    logged = [json.loads(line) for line in lines]
    by_tool = {r.get("tool", r["event"])[:5]: r for r in logged}
    shell = [r for r in logged if r.get("tool") == "Bash"]
    check((len(shell[0]["args"]["command"]), shell[0]["args"]["command_chars"] > 300_000, len(shell[0]["cwd"]), len(shell[0]["tool_use_id"])),
          (rec.COMMAND_MAX + 1, True, rec.PATH_MAX + 1, rec.ID_MAX), "a command, a folder and an id are cut")
    check(len(shell[1]["args"]["command"].encode()) > rec.COMMAND_MAX, True, "an emoji command is cut by characters, and still fits the line")
    check(len(by_tool["Write"]["args"]["path"]), rec.PATH_MAX + 1, "a path is cut")
    check(by_tool["Write"]["args"]["bytes"], 200_000, "a size is a number")
    check((len(shell[2]["lookup"]) <= rec.LOOKUPS, max(len(item["paths"]) for item in shell[2]["lookup"]) <= rec.LOOKUPS), (True, True),
          "lookups and their paths are bounded")
    failure = [r for r in logged if r["event"] == "tool" and r.get("ok") is False][0]
    check((len(failure["tool"]), len(failure["error"]), len(failure["args"]["keys"]), max(map(len, failure["args"]["keys"]))),
          (rec.ID_MAX, rec.TEXT_MAX + 1, 20, 40), "a tool name, an error, and key names are cut; at most 20 keys")
    check((len(by_tool["apply"]["args"]["paths"]), by_tool["apply"]["args"]["files"]), (rec.LOOKUPS, 80), "a patch lists a few paths and counts them all")
    check((len(by_tool["Agent"]["args"]["description"]), len(by_tool["Agent"]["subagent_type"])), (rec.TEXT_MAX + 1, rec.ID_MAX + 1), "an agent launch is cut")
    check((len(by_tool["promp"]["session"]), len(by_tool["promp"]["command"]), by_tool["promp"]["prompt_chars"]), (rec.ID_MAX, rec.ID_MAX, 5001),
          "a session id and a command name are cut")
    # encode() drops parts in order when a record is still too long, and says so.
    fat = {"v": 1, "session": "s", "cwd": "c" * 100, "error": "e" * 100, "args": {"command": "a" * 2500}, "lookup": [{"query": "q" * 2500}]}
    line = json.loads(rec.encode(dict(fat)))
    check((sorted(line), line["cut"]), (["args", "cut", "cwd", "error", "session", "v"], True), "too long: the lookups go first")
    fat["args"] = {"command": "a" * 3500}
    check(sorted(json.loads(rec.encode(dict(fat)))), ["cut", "cwd", "error", "session", "v"], "then the arguments")
    check(rec.encode({"session": "s" * 4000}), None, "a record that cannot be made to fit is not written")
    check(rec.encode({"x": "\ud83d"}), b'{"x":"?"}\n', "a broken character does not break the line")


def test_malformed(tmp: Path):
    box = Box(tmp, "malformed")
    before = files_under(box.root)
    for label, data in (("not JSON", b"this is not json"), ("empty", b""), ("a list", b"[1, 2]"), ("a string", b'"PostToolUse"'),
                        ("null", b"null"), ("bad bytes", b'{"hook_event_name": "PostToolUse", "session_id": "\xff\xfe"}'),
                        ("deep nesting", b"[" * 100_000), ("an event with no name", b'{"session_id": "s"}'),
                        ("fields of the wrong type", json.dumps({"hook_event_name": ["PostToolUse"], "session_id": {"a": 1}}).encode())):
        box.py(data)
        box.sh(data)
        check(files_under(box.root) - before - {"cache/uv/.gitignore", "cache/uv/CACHEDIR.TAG"} - {
            f for f in files_under(box.root) if f.startswith("cache/uv/")}, set(), f"malformed input ({label}): nothing is logged")
    odd = {"hook_event_name": "PostToolUse", "session_id": 7, "cwd": ["x"], "tool_name": {"a": 1}, "tool_input": "text", "tool_response": 5,
           "tool_use_id": None, "duration_ms": "fast", "agent_id": 3}
    box.py(odd)
    check(records(box.data), [dict(v=1, ts=records(box.data)[0]["ts"], machine="box-a", agent="claude", session="unknown", event="tool",
                                   cwd=None, repo=None, tool="unknown", tool_class="other", ok=True, args={"keys": {}})],
          "an event whose fields have the wrong types gives a record with what can be trusted")
    huge = {"hook_event_name": "PostToolUse", "session_id": "huge", "cwd": "/w", "tool_name": "Write",
            "tool_input": {"file_path": "/w/big.bin", "content": NEVER["file"] * 400_000}}
    box.sh(huge)
    last = [record for record in records(box.data) if record["session"] == "huge"][0]
    check((last["session"], last["args"]["bytes"], len(json.dumps(last)) < 400), ("huge", len(NEVER["file"]) * 400_000, True),
          "a huge event (8 MB) gives one small record")
    check(NEVER["file"] in log_text(box.data), False, "and none of its content")


def test_concurrency(tmp: Path):
    """Many processes appending at once: every line whole, the count exact."""
    folder = tmp / "many"
    folder.mkdir()
    go = folder / "go"
    worker = (
        "import sys, os, time, json\n"
        "sys.dont_write_bytecode = True\n"
        f"sys.path[:0] = [{str(HERE)!r}, {str(HERE.parent / 'skills' / 'setup' / 'tools')!r}]\n"
        "import log_hook\n"
        "from pathlib import Path\n"
        "path, name, go = Path(sys.argv[1]), sys.argv[2], sys.argv[3]\n"
        "while not os.path.exists(go): time.sleep(0.001)\n"
        "for seq in range(200):\n"
        "    line = json.dumps({'worker': name, 'seq': seq, 'pad': name[0] * (2900 - len(name))}).encode() + b'\\n'\n"
        "    assert log_hook.append(path, line)\n")
    plan = [("a.jsonl", 16), ("b.jsonl", 4), ("c.jsonl", 4), ("d.jsonl", 4)]
    started = [subprocess.Popen([sys.executable, "-I", "-c", worker, str(folder / name), f"{chr(97 + index)}{name[0]}-{index}", str(go)])
               for name, count in plan for index in range(count)]
    time.sleep(0.5)
    go.write_text("", encoding="utf-8")
    check([p.wait(timeout=120) for p in started], [0] * len(started), "every writer finished")
    for name, count in plan:
        lines = (folder / name).read_bytes().split(b"\n")
        check(lines[-1], b"", f"{name}: ends with a newline")
        parsed = [json.loads(line) for line in lines[:-1]]  # raises on a line that two writers mixed
        check(len(parsed), count * 200, f"{name}: {count} processes x 200 records, the count is exact")
        check(len({(r["worker"], r["seq"]) for r in parsed}), count * 200, f"{name}: every record once")
        check({len(r["pad"]) + len(r["worker"]) for r in parsed}, {2900}, f"{name}: every record whole")
    # The same through the hook itself: many events of one session at the same moment.
    box = Box(tmp, "many-hooks")
    event = lambda i: json.dumps({"hook_event_name": "PostToolUse", "session_id": "burst", "cwd": "/w", "tool_name": "Bash",
                                  "tool_use_id": f"t{i}", "tool_input": {"command": f"echo {i} " + "y" * 400}}).encode()
    running = []
    for i in range(32):
        p = subprocess.Popen([sys.executable, "-I", str(HERE / "log_hook.py"), str(box.cfg)], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=box.env())
        running.append((p, event(i)))
    outputs = [p.communicate(data, timeout=60) + (p.returncode,) for p, data in running]
    check(set(outputs), {(b"", b"", 0)}, "32 hooks at once: all quiet, all exit 0")
    burst = records(box.data)
    check((len(burst), sorted(int(r["tool_use_id"][1:]) for r in burst)), (32, list(range(32))), "32 hooks at once: 32 whole records in one file")


def test_machines(tmp: Path):
    """The machine tag is in the path and in every record, so two machines' trees never collide."""
    trees = {}
    for machine in ("laptop", "server"):
        box = Box(tmp, f"machine-{machine}", machine=machine)
        for event in claude_events("/w", "/nowhere/t.jsonl", "/nowhere/a.jsonl")[:6]:
            box.py(event)
        trees[machine] = box.data
        check({r["machine"] for r in records(box.data)}, {machine}, f"{machine}: in every record")
        check({Path(f).parts[:2] for f in files_under(box.data)}, {("logs", machine)}, f"{machine}: in every path")
    check(files_under(trees["laptop"]) & files_under(trees["server"]), set(),
          "the same session id logged on two machines gives two different paths")


def replay_captures(folder: Path, tmp: Path):
    """Real hook events, kept outside the repository: replay them and check what the log holds."""
    box = Box(tmp, "captures")
    total = 0
    for name in ("claude", "codex", "grok"):
        events = [json.loads(line) for line in (folder / f"{name}.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
        before = records(box.data)
        for event in events:
            box.sh(event)
        got = added(box.data, before)
        kept = [e for e in events if rec.EVENTS.get(str(e.get("hook_event_name")).replace("_", "").lower())]
        check(len(got), len(kept), f"captures: {name}: one record per kept event ({len(kept)} of {len(events)})")
        check({r["agent"] for r in got}, {name}, f"captures: {name}: told as {name} on every event")
        total += len(events)
        # What the events carried and the log may not: prompts, replies, output, content.
        allowed = set()
        banned = set()

        def leaves(value, into):
            if isinstance(value, str):
                into.add(value)
            elif isinstance(value, dict):
                for item in value.values():
                    leaves(item, into)
            elif isinstance(value, list):
                for item in value:
                    leaves(item, into)

        for event in events:
            data = event.get("tool_input") or {}
            for key in ("command", "file_path", "target_file", "description", "skill", "subagent_type", "pattern", "path"):
                leaves(data.get(key), allowed)
            for key in ("cwd", "session_id", "agent_id", "agent_type", "tool_name", "tool_use_id", "subagentId", "subagentType"):
                leaves(event.get(key), allowed)
            result = event.get("tool_response") if isinstance(event.get("tool_response"), dict) else {}
            for key in ("resolvedModel", "agentId", "agentType", "subagent_id", "subagent_type"):  # ids the log keeps on purpose
                leaves(result.get(key), allowed)
            for key in ("prompt", "last_assistant_message", "lastAssistantMessage", "tool_response", "toolResult", "error"):
                leaves(event.get(key), banned)
            for key in ("prompt", "content", "contents", "old_string", "new_string"):
                leaves(data.get(key), banned)
        text = log_text(box.data)
        leaked = sorted(piece for value in banned for piece in value.split("\n")
                        if len(piece) >= 12 and piece in text and not any(piece in ok for ok in allowed)
                        and not piece.startswith("Exit code"))
        check(leaked, [], f"captures: {name}: no prompt, reply, output or content in the log")
    check(max(len(line.encode()) for line in log_text(box.data).splitlines()) <= rec.LINE_MAX, True, "captures: no line over the cap")
    return total


def main(argv: list):
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG", "ATLAS_BRAIN_PATH", "ATLAS_CONFIG"):
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), XDG_CACHE_HOME=str(tmp / "cache"),
                          ATLAS_CONFIG=str(tmp / "none.env"))
        (tmp / "home").mkdir()
        test_redaction()
        test_heredocs()
        test_units(tmp)
        test_records(tmp)
        test_off(tmp)
        test_where(tmp)
        test_lookups(tmp)
        test_caps(tmp)
        test_malformed(tmp)
        test_concurrency(tmp)
        test_machines(tmp)
        replayed = None
        if argv[:1] == ["--captures"] and len(argv) == 2:
            replayed = replay_captures(Path(argv[1]).resolve(), tmp)
        check(files_under(tmp / "home"), set(), "nothing was written to the home folder")
    print(f"selftest ok ({checks} checks" + (f", {replayed} captured events replayed)" if replayed is not None else ")"))


if __name__ == "__main__":
    main(sys.argv[1:])
