"""Checks for the session and tool-call log hook: `uv run --no-project --quiet python -I selftest.py`.

Feeds events in the shapes Claude Code, Codex, Grok and Antigravity send to the real hook
(log-hook.sh and log_hook.py) and checks what lands in the log, and above all that no credential
does. Everything runs in a throwaway folder with a throwaway config, home and state folder: the
real config, the real home and the network are never touched. Every id, path and name below is
invented.
"""
import sys

sys.dont_write_bytecode = True

import json
import re
import os
import pwd
import random
import shutil
import socket
import stat
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_hook
import log_lookup
import log_record as rec
import redact as red

HOOK = HERE / "log-hook.sh"
checks = 0

# Who runs the checks, read at run time: the privacy test makes sure none of it reaches the log.
REAL_USER = pwd.getpwuid(os.getuid()).pw_name
REAL_HOME = pwd.getpwuid(os.getuid()).pw_dir.rstrip("/") or "/"
REAL_HOST = socket.gethostname().split(".")[0]

# Text the log keeps, through the redaction rules: a prompt, a skill's arguments, an error.
KEPT = {
    "prompt": "PROMPT-TEXT fix the flaky test in the billing module",
    "skill_args": "SKILL-ARGS-TEXT",
    "error": "ERROR-TEXT of a failed call",
}
# Text that stands for what the log must never hold. Each marker sits in a place the hook is
# given and must not copy: a tool's output, a file's content, and so on.
NEVER = {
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
        self.marker = tmp / f"{name}.python-started"  # outside the box, so a check of the files below it does not see it
        # The interpreter setup records (ATLAS_COMPOUND_PYTHON): a stand-in that leaves a mark that
        # the Python half was started, and how, then runs this Python, or, with SELFTEST_FAKE_PYTHON
        # set, only makes noise that the hook must not let through.
        self.python = self.root / "bin" / "python"
        self.python.write_text(f"#!/bin/sh\necho \"started cwd=$(pwd) args=$*\" >> '{self.marker}'\n"
                               "if [ -n \"${SELFTEST_FAKE_PYTHON-}\" ]; then echo 'noise on stdout'; echo 'noise on stderr' >&2; exit 0; fi\n"
                               f"exec '{sys.executable}' \"$@\"\n", encoding="utf-8")
        self.python.chmod(0o755)
        self.py_line = f"ATLAS_COMPOUND_PYTHON={self.python}\n"
        lines = [f"ATLAS_COMPOUND_DATA={self.data}", self.py_line.rstrip("\n")]
        if machine:
            lines.append(f"ATLAS_MACHINE={machine}")
        if log is not None:
            lines.append(f"ATLAS_COMPOUND_LOG={log}")
        self.cfg.write_text("\n".join(lines) + "\n" + extra, encoding="utf-8")

    def env(self, fake_py=False, **more) -> dict:
        env = {"PATH": os.environ.get("PATH", ""),
               "HOME": str(self.root / "home"), "XDG_STATE_HOME": str(self.root / "state"),
               "XDG_CACHE_HOME": str(self.root / "cache"), "ATLAS_CONFIG": str(self.cfg),
               "SELFTEST_FAKE_PYTHON": "1" if fake_py else None,
               # what a harness leaves in a hook's environment: none of it may reach the log
               "CLAUDE_CODE_MESSAGING_TOKEN": NEVER["env"], "ATLAS_SECRET_PROBE": NEVER["env"]}
        env.update(more)
        return {name: value for name, value in env.items() if value is not None}  # None: not set at all

    def sh(self, event, fake_py=False, timeout=30, shell="sh", cwd=None, **more):
        """Run the hook as a harness does: the sh entry point, the event on stdin."""
        data = event if isinstance(event, bytes) else json.dumps(event).encode()
        done = subprocess.run([shell, str(HOOK)], input=data, env=self.env(fake_py, **more), capture_output=True,
                              timeout=timeout, cwd=cwd or self.root)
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
        dict(turn, hook_event_name="UserPromptSubmit", prompt=KEPT["prompt"]),
        dict(turn, hook_event_name="PreToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="toolu_01"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_use_id="toolu_01", duration_ms=697,
             tool_input={"command": "echo hi", "description": NEVER["description"]},
             tool_response={"stdout": NEVER["output"], "stderr": "", "interrupted": False, "isImage": False}),
        dict(turn, hook_event_name="PostToolUseFailure", tool_name="Bash", tool_use_id="toolu_02", duration_ms=17,
             tool_input={"command": "ls /nowhere-zzz"}, is_interrupt=False,
             error=f"Exit code 1\nls: /nowhere-zzz: {KEPT['error']}"),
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
             tool_input={"skill": "demo-plugin:demo", "args": KEPT["skill_args"]},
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
        dict(turn, hook_event_name="UserPromptSubmit", prompt=KEPT["prompt"]),
        dict(turn, hook_event_name="PreToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="exec-01"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "echo hi"}, tool_use_id="exec-01",
             tool_response=NEVER["output"] + "\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "cat build.log"}, tool_use_id="exec-02",
             tool_response="a log that says Exit code: 7 in its own text\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="apply_patch", tool_input={"command": patch}, tool_use_id="exec-03",
             tool_response="Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess. Updated the following files:\nA made.txt\n"),
        dict(turn, hook_event_name="PostToolUse", tool_name="Bash", tool_input={"command": "cat build.log"}, tool_use_id="exec-04",
             tool_response="Exit code: 7\nWall time: 0 seconds\nOutput:\n"),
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
        grok("user_prompt_submit", "UserPromptSubmit", prompt=KEPT["prompt"], promptId="p-1", sessionId=parent, cwd=work),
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
             error=f"Tool `grep` failed to start\n{KEPT['error']}", **main),
        grok("subagent_start", "SubagentStart", subagentId=child, subagentType="general-purpose", description="Check the parser", **main),
        grok("user_prompt_submit", "UserPromptSubmit", prompt=KEPT["prompt"], promptId="p-2", **kid),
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


AGY_PARENT, AGY_CHILD = "0ccccccc-1111-4222-8333-444444444444", "0ccccccc-5555-4666-8777-888888888888"


def agy_events(work: str, transcript: str) -> list:
    """An Antigravity session in the shape agy 1.5.25 sends (synthetic: names and texts made up)."""
    base = {"conversationId": AGY_PARENT, "rootConversationId": AGY_PARENT, "cwd": work, "workspacePaths": [work],
            "modelName": "gemini-test-high", "transcriptPath": transcript, "artifactDirectoryPath": f"{work}/.artifacts",
            "lastUserInput": KEPT["prompt"]}
    kid = dict(base, conversationId=AGY_CHILD)
    call = lambda name, args, ident, **more: dict(base, hookEventName="PostToolUse", stepIdx=2,
                                                  toolCall={"args": args, "id": ident, "name": name}, **more)
    return [
        dict(base, hookEventName="SessionStart"),
        dict(base, hookEventName="PreInvocation", invocationNum=0, initialNumSteps=1),
        dict(base, hookEventName="PreToolUse", stepIdx=2, toolCall={"args": {"CommandLine": "echo hi"}, "id": "call_01", "name": "run_command"}),
        call("run_command", {"CommandLine": "echo hi", "WaitMsBeforeAsync": 5000, "toolSummary": NEVER["description"]}, "call_01", error="",
             result=f"Command exited with code 0.\n\nCommand output:\n{NEVER['output']}\r\n"),
        dict(base, hookEventName="PostInvocation", invocationNum=0, initialNumSteps=1),
        dict(base, hookEventName="PreInvocation", invocationNum=1, initialNumSteps=3),
        call("run_command", {"CommandLine": "ls /nowhere-zzz"}, "call_02", error="",
             result=f"Command exited with code 2.\n\nCommand output:\n{NEVER['output']}"),
        call("read_file", {"Path": f"{work}/note.txt"}, "call_03", error="", result=NEVER["file"]),
        call("replace_file_content", {"TargetFile": f"{work}/note.txt", "Instruction": NEVER["description"],
                                      "ReplacementChunks": [{"TargetContent": NEVER["old"], "ReplacementContent": NEVER["file"]}]},
             "call_04", error="", result=NEVER["output"]),
        call("grep_search", {"SearchPath": work, "Query": "def main"}, "call_05", error=f"grep failed\n{KEPT['error']}", result=""),
        call("call_mcp_tool", {"ServerName": "notes", "ToolName": "create_page", "Arguments": {"title": NEVER["mcp"]}}, "call_06",
             error="", result=NEVER["output"]),
        dict(kid, hookEventName="PostToolUse", toolCall={"args": {"CommandLine": "echo sub"}, "id": "call_07", "name": "run_command"},
             error="", result="Command exited with code 0.\n\nCommand output:\nsub\n"),
        dict(base, hookEventName="Stop", terminationReason="NO_TOOL_CALL", fullyIdle=True, continuationActive=False, error="",
             executionNum=0),
    ]


def agy_transcript(path: Path) -> None:
    """transcript_full.jsonl as agy writes it: one step a line, a model call's tokens on its step."""
    step = lambda i, kind, **more: json.dumps(dict({"step_index": i, "source": "MODEL", "type": kind, "status": "DONE",
                                                    "created_at": "2030-01-02T03:04:05Z"}, **more))
    path.write_text("\n".join([
        json.dumps({"step_index": 0, "source": "USER_EXPLICIT", "type": "USER_INPUT", "status": "DONE", "content": KEPT["prompt"]}),
        step(1, "PLANNER_RESPONSE", model="gemini-test-low", input_tokens=14000, cache_read_tokens=0, output_tokens=200,
             thinking=NEVER["transcript"], tool_calls=[{"name": "run_command", "args": {"CommandLine": "echo hi"}}]),
        step(2, "GENERIC", status="ERROR", error=NEVER["output"]),
        step(3, "PLANNER_RESPONSE", model="gemini-test-high", input_tokens=2300, cache_read_tokens=11900, output_tokens=40,
             thinking=NEVER["transcript"]),
    ]) + "\n", encoding="utf-8")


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
    ("codex", "tool", "Bash", "shell", None, None, None),       # nor is a file that starts like the header Codex writes for a patch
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

AGY_WANT = [
    ("antigravity", "session_start", None, None, None, None, None),
    ("antigravity", "prompt", None, None, None, None, None),       # the first model call of the turn only
    ("antigravity", "tool", "run_command", "shell", True, 0, None),
    ("antigravity", "tool", "run_command", "shell", False, 2, None),
    ("antigravity", "tool", "read_file", "read", True, None, None),  # an empty error: it worked
    ("antigravity", "tool", "replace_file_content", "edit", True, None, None),
    ("antigravity", "tool", "grep_search", "search", False, None, None),
    ("antigravity", "tool", "call_mcp_tool", "mcp", True, None, None),
    ("antigravity", "tool", "run_command", "shell", True, 0, None),
    ("antigravity", "turn_end", None, None, None, None, None),
]

# One positive and one negative case per redaction rule, by rule name: (text, what must be gone)
# and a text the rule must leave alone, which the other rules leave alone too.
REDACTION = {
    "private key block": (("echo '-----BEGIN RSA PRIVATE KEY-----\nMIIEow1\nabc2\n-----END RSA PRIVATE KEY-----' > k", "MIIEow1"),
                          "cat key.pem && echo '-----BEGIN CERTIFICATE-----'"),
    "user part of a URL": (("git remote set-url origin https://tok@example.com/o/r.git", "tok@"), "git clone https://example.com/o/r.git"),
    "secret key in a code literal": (("node -e \"login({user: 'bob', password: 'a b'})\"", "a b"), "jq '{name: .user, id: .id}' f.json"),
    "-p password": (("mysql -uroot -phunter2 db", "hunter2"), "psql -p 5432 db && mkdir -p a/b"),
    "aws configure set": (("aws configure set region_key plainword --profile x", "plainword"), "aws configure list; aws configure get region"),
    "gh secret set body": (("gh secret set DEPLOY_KEY --body plainword", "plainword"), "gh pr create -b notes --body text"),
    "machine login password": (("echo 'machine example.com login bob password hunter2' >> ~/.netrc", "hunter2"),
                               "Fix the login form password validation"),
    "authorization or cookie header": (("printf 'Authorization: Basic YWxhZGRpbg' > h.txt", "YWxhZGRpbg"), "grep -rn Authorization src/"),
    "bearer value": (("say bearer abcdef123456 now", "abcdef123456"), "the bearer of news"),
    "-u user:password": (("curl -u alice:s3cret https://example.com", "s3cret"), "sort -u names.txt && curl -u alice https://example.com"),
    "proxy user or certificate of curl": (("curl -E client.pem:s3cret https://example.com", "s3cret"), "grep -E 'a:b' f.txt && sed -E 's/a:b/c/' f"),
    "flag with a secret name": (("db --password hunter2 --host db1", "hunter2"), "db --verbose value --host db1"),
    "value with a secret name": (("echo API_KEY: abc123", "abc123"), "grep -rn API_KEY src/ && echo password-reset"),
    "GitHub token": (("echo ghp_abcdefghijklmnopqrstuvwxyz0123456789", "ghp_abcdefghij"), "echo ghp_short"),
    "GitHub fine-grained token": (("echo github_pat_11ABCDEFG0abcdefghij_klmnopqrstuv", "github_pat_11"), "echo github_pat_x"),
    "sk- key": (("echo sk-test-abcdefghijklmnop", "sk-test-abc"), "echo sk-learn"),
    "Slack token": (("echo xoxb-1234567890-abcdefghij", "xoxb-1234"), "echo xoxo-hugs"),
    "Slack webhook": (("curl -d @m.json 'https://hooks.slack.com/services/T0A1/B0B2/zz9ab'", "B0B2/zz9ab"),
                      "open https://hooks.slack.com/ && echo api.slack.com/services"),
    "Telegram bot token": (("curl https://api.telegram.org/bot123456:AAE-x_9abcdefghijklmnopqrstuvwxyz01/getMe", "AAE-x_9abc"), "curl https://api.telegram.org/bot/help"),
    "AWS access key id": (("echo AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGH"), "echo AKIA123"),
    "GitLab token": (("echo glpat-abcdefghij0123456789", "glpat-abcdefghij"), "echo glpat-short"),
    "Google API key": (("echo AIzaAbCdEfGhIjKlMnOpQrStUvWxYz012345678", "AIzaAbCdEfGh"), "echo AIzaShort"),
    "Hugging Face token": (("echo hf_abcdefghijklmnopqrstuvwxyz01234", "hf_abcdefghij"), "echo hf_short && cat hf_config.json"),
    "Stripe key": (("echo sk_live_abcdefghij0123456789", "sk_live_abcdef"), "echo sk_live_ && pk_test_x"),
    "JSON web token": (("echo eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123", "eyJhbGciOiJIUzI1NiJ9"), "echo eyJhbGci"),
    "query-string value": (("curl 'https://example.com/cb?ticket=abc123&x=1#top'", "abc123"), "curl 'https://example.com/a?x' -X GET"),
    "assignment with a long opaque value": (("RELEASE=a1b2c3d4e5f6g7h8i9j0k1l2m3 ./run.sh", "a1b2c3d4e5f6"),
                                            "echo a1b2c3d4e5f6g7h8i9j0k1l2m3"),
    "long hex run": (("git show 0123456789abcdef0123456789abcdef01234567", "0123456789abcdef0123"),
                     "git show 0123456789abcdef0123456789abcde 11111111-2222-4333-8444-555555555555"),
    "long base64 run": (("echo QWxhZGRpbjpvcGVuIHNlc2FtZQ/abc123XYZabc123XYZabc123XYZ== | base64 -d", "QWxhZGRpbjpv"),
                        "cat /private/tmp/demo/s/123456789012/scratch/notes/work/note.txt "
                        "/var/folders/ab/c1d2e3f4g5h6i7j8k9l0m1n2o3p4q5/T/tmp.AbCd1234 "
                        "/home/someone/code/toolShed2/plugins/demoPlugin3/skills/x.md "
                        "~/.claude/projects/-Users-sam-Code-tide-desk-v2-Workspace-Repo/memory/MEMORY.md"),
}
# Command lines with a credential in each common place, and in awkward spellings: what must be
# gone from each. The values are plain words on purpose: only the place says they are secrets.
COMMAND_SECRETS = (
    # The common places.
    ("export API_TOKEN=plainword", "plainword"), ("export GITHUB_TOKEN='two words' && ./run.sh", "two words"),
    ('export DB_PASSWORD="two words"', "two words"), ("API_KEY=plainword ./run.sh", "plainword"),
    ("docker run -e DB_PASSWORD=plainword img", "plainword"), ("docker run --env API_SECRET=plainword img", "plainword"),
    ("bash -lc 'API_TOKEN=plainword cmd'", "plainword"),
    ("curl -H 'Authorization: Basic plainword' https://example.com", "plainword"),
    ('curl -H "Authorization: Bearer plain.word-1" https://example.com', "plain.word-1"),
    ("curl -H 'X-Api-Key: plainword' https://example.com", "plainword"), ('curl -H "X-Api-Key: plainword" https://example.com', "plainword"),
    ("curl --header 'Cookie: sid=plainword' https://example.com", "plainword"),
    ("curl -u alice:plainword https://example.com", "plainword"), ("curl --user alice:plainword https://example.com", "plainword"),
    ("mysql -uroot -pplainword db", "plainword"), ("mysql -u root -p plainword db", "plainword"), ("mariadb -pplainword", "plainword"),
    ("mysqldump -p plainword db", "plainword"), ("sshpass -p plainword ssh host", "plainword"),
    ("psql postgres://bob:plainword@db.example.com/app", "plainword"), ("git clone https://bob:plainword@example.com/o/r.git", "plainword"),
    ("git remote set-url origin https://plainword@example.com/o/r.git", "plainword"),
    ("docker login -u bob -p plainword registry.example.com", "plainword"),
    ("gh secret set NAME --body plainword", "plainword"), ("gh secret set NAME -b plainword", "plainword"),
    ("gh secret set NAME --body=plainword", "plainword"), ("gh secret set NAME --body 'two words'", "two words"),
    ("aws configure set aws_secret_access_key plainword", "plainword"),
    ("curl -d '{\"password\": \"plainword\", \"user\": \"bob\"}' https://example.com", "plainword"),
    ('curl -d "{\\"password\\": \\"two words\\"}" https://example.com', "two words"),
    ("curl --data 'password=plainword&user=bob' https://example.com", "plainword"), ("curl -dtoken=plainword https://example.com", "plainword"),
    ("curl -F token=plainword https://example.com", "plainword"), ("curl --json '{\"token\": \"plainword\"}' https://example.com", "plainword"),
    ("echo 'machine example.com login bob password plainword' >> ~/.netrc", "plainword"),
    ("cat > key.pem <<'EOF'\n-----BEGIN OPENSSH PRIVATE KEY-----\nplainword\n-----END OPENSSH PRIVATE KEY-----\nEOF", "plainword"),
    ("curl 'https://example.com/a?ticket=plainword'", "plainword"), ("curl https://example.com/a?x=1&pin=plainword", "plainword"),
    # Awkward spellings: a comma, quotes with spaces, a JSON body, after export.
    ("tool --password=ab,cd", ",cd"), ("tool --password=ab,cd --verbose", "ab,cd"), ("tool --password 'two words'", "two words"),
    ('tool --password "two words"', "two words"), ("tool --password plainword", "plainword"), ("tool --password=plainword", "plainword"),
    ('{"password":"plainword","user":"bob"}', "plainword"), ("export PASSWORD=plainword", "plainword"),
    ("tool --token=a,b}c]d --verbose", "b}c]d"), ("echo {token: plainword}", "plainword"),
    # A user and password after a cluster of short flags, or with no user; hex after `_`.
    ("curl -su alice:plainword https://example.com", "plainword"), ("curl -fsSLu me:plainword https://example.com", "plainword"),
    ("curl -u :plainword https://example.com", "plainword"), ("curl -u 'demo:blue marble' https://example.com", "marble"),
    ('curl -u "demo:blue marble" https://example.com', "blue"),
    ("doctl auth init -t dop_v1_0123456789abcdef0123456789abcdef", "0123456789abcdef0123"),
    # A secret in a code one-liner; pw and pwd; curl's other user and certificate flags.
    ('python -c "import requests; requests.get(u, headers={\'X-Api-Key\': \'plainword\'})"', "plainword"),
    ('node -e "const o={password: \'plainword\'}; login(o)"', "plainword"), ("python -c 'd=[{\"token\": \"plainword\"}]'", "plainword"),
    ("python -c 'h={\"Authorization\": \"Basic plainword\"}'", "plainword"), ("tool --db-pw plainword", "plainword"),
    ('node -e "connect({pwd: \'plain word\'})"', "plain word"), ("echo PW: plainword", "plainword"),
    ("curl -U bob:plainword https://example.com", "plainword"), ("curl --proxy-user bob:plainword https://example.com", "plainword"),
    ("curl --cert client.pem:plainword https://example.com", "plainword"), ("curl -sE client.pem:plainword https://example.com", "plainword"),
    ('node -e "const auth={password:\'plainword\'}"', "plainword"), ('python -c "f({\'password\': r\'plain word\'})"', "plain word"),
    ('node -e "f({dbPwd: \'plain word\'})"', "plain word"), ('node -e "f({token: `plain word`})"', "plain word"),
    ("curl -U bob:amber -E client.pem:plainword https://example.com", "plainword"),
    ("curl -E client.pem:amber -U bob:plainword https://example.com", "plainword"),
    ("curl 'https://example.com/?a=1&b=2' -E client.pem:plainword", "plainword"),
    ("curl --cert 'Team Files/client.pem:plain word' https://example.com", "plain word"), ("curl -U 'amy:plain word' https://e.com", "plain word"),
    ("curl https://hooks.slack-gov.com/services/T0/B0/plainword", "plainword"), ("curl HTTPS://HOOKS.SLACK.COM/services/T/B/plainword", "plainword"),
    ("echo 123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11", "ABC-DEF1234"),
    # curl's -n and -p before -E or -U, a continued line, triple-quoted strings, a token as a URL's path.
    ("curl -nE client.pem:plainword https://example.com", "plainword"), ("curl -pU sam:plainword https://example.com", "plainword"),
    ("curl --proxy-user \\\n  sam:plainword https://example.com", "plainword"), ("curl -U \\\n sam:plainword https://e.com", "plainword"),
    ("python -c 'send({\"password\": \"\"\"plain word\"\"\"})'", "plain word"), ("python -c \"f({'token': '''plain word'''})\"", "plain word"),
    ("python -c \"send({'password': \\\"\\\"\\\"plain word\\\"\\\"\\\"})\"", "plain word"),
    ("curl https://example.com/123456789:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789ab", "ABCdefGHI"),
)
# What the rules must leave alone, byte for byte: a port, a folder flag, a flag of another
# program, a plain assignment, a URL with no user part and no query, a plain command line.
COMMAND_PLAIN = ("psql -p 5432 -h db1 db", "mkdir -p a/b", "docker ps -p", "docker run -d img", "cut -d , -f 1 file.csv",
                 "FOO=bar make", "export PATH=/usr/local/bin:$PATH", "docker run -e MODE=fast img", "curl -H 'Accept: application/json' u",
                 "curl -d '{\"name\": \"bob\"}' https://example.com", "grep -H needle file.txt", "git clone https://example.com/o/r.git",
                 "git log --format=%H", "ls -la src", "echo x | docker login -u bob --password-stdin", "aws configure list",
                 "test \"$a\" == \"$b\"", "pytest --stepwise tests", "tool --upward 3", "cd \"$(pwd)/sub\"", "grep -rnE 'id:[0-9]+' src",
                 "psql -U postgres db", "docker run -v \"$PWD:/work\" image", "kubectl cp default/bot1:logs/output .",
                 "curl -XDELETE https://example.com/items/1", "curl -XPUT https://example.com/x", "echo plainword | tool login")


def test_redaction():
    check(sorted(REDACTION), sorted(rule[0] for rule in red.RULES), "every redaction rule has a positive and a negative case")
    for index, (name, _, _, _) in enumerate(red.RULES):
        (text, secret), plain = REDACTION[name]
        alone = red.COMPILED[index](text)
        check((secret in alone, red.MARK in alone), (False, True), f"rule `{name}` replaces its secret")
        check(red.COMPILED[index](plain), plain, f"rule `{name}` leaves a plain text alone")
        check(secret in red.redact(text), False, f"`{name}`: gone after all rules")
        check(red.redact(plain), plain, f"`{name}`: its plain text survives all rules")
    # Claude Code names a project's folder by its path with every other character than a letter or a
    # digit made `-`: in ~/.claude/projects/ such a name is read as path segments, not as one opaque
    # run. Anywhere else, and for a name that does not start with `-`, a token stays a token.
    slug = "~/.claude/projects/-private-var-folders-q1-a2b3c4d5e6f7g8h9i0j1k2l3m4-T-tmpXy9-repo/memory/MEMORY.md"
    check(red.keep(slug, 300), slug, "a Claude Code project folder name is kept, digits and both cases included")
    token = "AbCdEf0123456789-GhIjKlMnOpQrStUvWxYz98765"
    for text in (f"~/.claude/projects/{token}/memory/MEMORY.md", f"~/.claude/notes/-{token}/x.md", f"cat /tmp/-{token}"):
        check(token[-20:] in red.redact(text), False, f"a token stays redacted: {text[:24]}...")
    for text, secret in COMMAND_SECRETS:
        check(secret in red.redact(text), False, f"redacted: {text}")
    for text in COMMAND_PLAIN:
        check(red.redact(text), text, f"left alone: {text}")
    check(red.redact("curl -H 'X-Api-Key: plainword' https://example.com"), "curl -H 'X-Api-Key: [redacted]' https://example.com",
          "a header keeps its name")
    check(red.redact("tool --password=ab,cd --verbose"), "tool --password=[redacted] --verbose", "a value runs to the next space")
    check(red.redact("curl 'https://example.com/a?ticket=x1&page=2'"), "curl 'https://example.com/a?ticket=[redacted]&page=[redacted]'",
          "every query-string value goes, its name stays")
    # Without the net, a commit hash, a checksum and a query string stay; a credential still goes.
    plain = "git show 0123456789abcdef0123456789abcdef01234567 && curl 'https://example.com/a?page=2' sha256:" + "ab" * 32
    check(red.redact(plain, net=False), plain, "without the net: a hash, a checksum and a query string stay")
    check(red.redact(plain) == plain, False, "with the net: they go")
    for text, secret in COMMAND_SECRETS[:30]:
        check(secret in red.redact(text, net=False), False, f"without the net, still redacted: {text}")
    once = red.redact("curl -H 'Authorization: Bearer abc.def-123' -u bob:pw https://bob:pw@example.com TOKEN=abc 'https://e.com/?a=b'")
    check(red.redact(once), once, "redacting twice changes nothing")
    check(once.count("[redacted]]") + once.count("[[redacted]"), 0, "no rule eats part of another rule's mark")
    # Caps: redaction comes first, a cut keeps within the cap with its mark, and a string longer
    # than the rules look at loses the word the cut falls in.
    check(red.keep("TOKEN=" + "a" * 600, 20), "TOKEN=[redacted]", "redact, then cut")
    check(red.keep("word " * 200, 23), "word word word word wo…", "a cut shows, and the mark counts in the cap")
    check(len(red.keep("x " * 2500, 300)), 300, "a string over the scan limit: the cap holds, mark included")
    tail = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789"
    long = red.keep("x " * 2040 + tail, 5000)
    check((len("x " * 2040 + tail) > red.SCAN, "ghp_" in long), (True, False), "half a token at the scan limit is dropped")
    check((red.keep(None, 5), red.keep(7, 5), red.keep(["a"], 5)), (None, None, None), "only strings are kept")
    # No rule goes quadratic on a long run (the hook runs in the foreground in Grok), and a crafted
    # 4,096-character command goes through keep() and the lookup parser well under 100 ms.
    started = time.monotonic()
    for nasty in ("a." * 2048, "a-" * 2048, "--" + "a" * 4000, "x" * 4096, "=" * 4096, "a=b " * 1000, "://" * 1300,
                  "-----BEGIN PRIVATE KEY-----" * 150, '"' * 4096, "key" * 1300, "curl " * 820, "curl -E" * 586, "/bot1" * 820,
                  "{" + "a" * 4095, "{token:" * 585, ",pw" * 1365, "123456:" * 585):
        red.keep(nasty, 500)
    check(time.monotonic() - started < 2.0, True, "the rules stay fast on hostile input")
    brain = log_lookup.Brain(tempfile.gettempdir(), "", "")

    def best(work) -> float:  # the best of five runs, so a busy machine does not fail the check
        times = []
        for _ in range(5):
            started = time.perf_counter()
            work()
            times.append(time.perf_counter() - started)
        return min(times)

    for crafted in ("A=1 " * 1024, "curl " + "-d a " * 818, "mysql " + "-p a " * 818, "a=$(" * 1024, "x=" + "(" * 4094,
                    "&a=" * 1365, "-H 'a:" * 682, "curl " * 819, "curl -E a" * 455, "cat " + "a.md " * 818, "qmd query '" + "a " * 2040 + "'", "cd a; " * 682,
                    "cat " + "'a' " * 1023, "sed " + "skills/" * 584, "cd " + "a" * 990 + " && cat x", "bash -lc '" + "git status; " * 340,
                    "sed -e " + "x " * 2044):
        crafted = crafted[:4096]
        took = best(lambda: (rec.shell_args({"command": crafted}, None), log_lookup.shell_events(crafted, "/", brain)))
        check(took < 0.1, True, f"a crafted 4,096-character command is fast: {crafted[:12]!r}")
    took = best(lambda: log_lookup.shell_events("A=1 " * 100_000 + "cat x.md", "/", brain))
    check(took < 0.1, True, "the lookup parser reads only the start of a long command")


def test_shell_words():
    """A shell command keeps its text, redacted and capped, and its length."""
    shell = lambda command, **more: rec.shell_args(dict({"command": command}, **more), None)
    check(shell("ls -la"), {"command": "ls -la", "command_chars": 6}, "a plain command")
    for text, secret in COMMAND_SECRETS:
        args = shell(text)
        check((secret in args["command"], args["command_chars"]), (False, len(text)), f"a command keeps no credential: {text[:40]!r}")
    for text in COMMAND_PLAIN:
        check(shell(text)["command"], text, f"a plain command is kept as written: {text[:40]!r}")
    check(rec.shell_args({"command": ["bash", "-lc", "git log --oneline | head -3"]}, None),
          {"command": "bash -lc 'git log --oneline | head -3'", "command_chars": 38}, "codex: the words of a command, joined as a shell reads them")
    check(shell("sleep 9", run_in_background=True)["background"], True, "a command in the background")
    long = shell("echo " + "word " * 1000)
    check((len(long["command"]), long["command"][-1], long["command_chars"]), (rec.COMMAND_MAX, "…", 5005), "a long command is cut, its length kept")
    # A Codex patch sent as a shell command is an edit, by its headers.
    patch = f"*** Begin Patch\n*** Update File: a.py\n@@\n-x\n+{NEVER['patch']}\n*** End Patch"
    record = rec.build({"hook_event_name": "PostToolUse", "session_id": "s", "turn_id": "t", "tool_name": "shell",
                        "tool_input": {"command": ["apply_patch", patch]}, "tool_response": "Exit code: 0\nWall time: 1\nOutput:\nok"}, "box-a")
    check((record["tool_class"], record["args"], record.get("exit"), NEVER["patch"] in json.dumps(record)),
          ("edit", {"paths": ["a.py"], "files": 1, "bytes": len(patch)}, 0, False), "codex: apply_patch under a shell tool is an edit")


def test_places():
    """A path is written from `~` when it is in the home folder; an id or a name as sent, cut."""
    home = os.path.expanduser("~").rstrip("/")
    for path, want in ((f"{home}/x/y.md", "~/x/y.md"), (home, "~"), (f"{home}x/y", f"{home}x/y"), ("/home/someone/a/b", "/home/someone/a/b"),
                       ("~/a", "~/a"), ("/tmp/x", "/tmp/x"), ("rel/a", "rel/a"), ("/tmp/ghp_" + "a1" * 18 + "/x", "/tmp/[redacted]/x")):
        check(rec.place(path), want, f"a path from ~, redacted: {path[-30:]}")
    check(rec.place(None), None, "only strings")
    (Path(home) / ".git").mkdir()
    try:
        check(rec.repo_of(f"{home}/a/b"), "~", "a checkout that is the home folder is named ~")
    finally:
        (Path(home) / ".git").rmdir()
    check((rec.ident("x" * 500), rec.ident(""), rec.ident(7), rec.ident("session-tools:recap")), ("x" * rec.ID_MAX, None, None, "session-tools:recap"),
          "an id or a name is kept as sent, cut")


# Keys whose value says what the event is, names a file the hook reads, or is an id or a name a
# harness makes (kept as sent): the privacy test leaves them as the fixture has them.
UNPLANTED = ("hook_event_name", "hookEventName", "tool_name", "toolName", "name", "cwd", "transcript_path", "transcriptPath",
             "agent_transcript_path", "session_id", "sessionId", "conversationId", "rootConversationId", "tool_use_id", "toolUseId", "id",
             "agent_id", "agentId", "subagentId", "subagent_id", "model", "modelName", "resolvedModel", "skill", "subagent_type",
             "agentType", "agent_type", "subagentType", "source", "reason", "terminationReason")


def planted(value, key: str, canary: str):
    """`value` with the canary in every other string, as a patch where a patch stands and as a
    shell's script where Codex sends a command as words."""
    if isinstance(value, dict):
        return {k: v if k in UNPLANTED else planted(v, k, canary) for k, v in value.items()}
    if isinstance(value, list):
        if key in ("command", "cmd") and value and all(isinstance(v, str) for v in value):
            return ["apply_patch", f"*** Begin Patch\n*** Add File: {canary}\n+{canary}\n*** End Patch"] if value[0] == "apply_patch" \
                else ["bash", "-lc", canary]
        return [planted(v, key, canary) for v in value]
    return canary if isinstance(value, str) else value


def test_privacy(tmp: Path):
    """A credential in every string of every event, for each agent and each tool class, never
    reaches the log: tokens by their shape, a `password=` value, a user part, a brain search."""
    rng = random.Random(20261205)
    pick = lambda chars, n: "".join(rng.choice(chars) for _ in range(n))
    alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    tokens = ["ghp_" + pick(alnum, 36), "github_pat_" + pick(alnum, 30), "sk-" + pick(alnum, 30), "AKIA" + pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16),
              "xoxb-" + pick("0123456789", 12) + "-" + pick(alnum, 20), "glpat-" + pick(alnum, 24), "hf_" + pick(alnum, 34),
              "eyJ" + pick(alnum, 20) + "." + pick(alnum, 20) + "." + pick(alnum, 20)]
    words = ["plainpass" + pick("0123456789", 6), "userpart" + pick("0123456789", 6)]
    canary = f"run {tokens[0]} --password {words[0]} https://{words[1]}@example.com/x " + " ".join(tokens[1:])
    box = Box(tmp, "privacy")
    work = str(box.root / "home" / "proj")
    events = (claude_events(work, f"{work}/t.jsonl", f"{work}/a.jsonl") + codex_events(work, f"{work}/rollout-1.jsonl")
              + grok_events(work) + agy_events(work, f"{work}/t.jsonl"))
    events += [{"hook_event_name": "PostToolUse", "session_id": "s", "turn_id": "t", "tool_name": "shell", "cwd": work,
                "tool_input": {"command": ["apply_patch", "*** Begin Patch\n*** End Patch"]}},
               {"hook_event_name": "PostToolUse", "session_id": "s", "tool_name": "LS", "tool_input": {"path": "x"}},
               {"hook_event_name": "PostToolUseFailure", "session_id": "s", "tool_name": "Skill", "tool_input": {"skill": "x"}, "error": "e"}]
    for event in events:
        box.sh(planted(event, "", canary))
    looked = Box(tmp, "privacy-brain", extra=f"ATLAS_BRAIN_PATH={tmp / 'privacy-brain' / 'home' / 'notes'}\n")
    brain = looked.root / "home" / "notes"
    (brain / "inbox").mkdir(parents=True)
    looked.sh(dict(hook_event_name="PostToolUse", session_id="b", cwd=str(brain), tool_name="Bash",
                   tool_input={"command": f"grep -rn '{canary}' {brain}"}, tool_response={"stdout": canary}))
    text = log_text(box.data)
    check(text.count("\n"), sum(rec.build(event, "box-a") is not None for event in events), "privacy: a planted event is logged as the plain one is")
    check(text.count("run [redacted] --password [redacted]") > 10, True, "privacy: the text around a credential is kept")
    check(len(records(looked.data)[0].get("lookup", [])), 1, "privacy: the brain search is logged as a lookup")
    for where, logged in (("the events", text), ("a brain search", log_text(looked.data))):
        for secret in tokens + words:
            check(secret in logged, False, f"privacy: {where}: a credential never reaches the log: {secret[:6]}...")


def test_antigravity_turns():
    """Antigravity: a Stop ends a turn, a child conversation is the root's session, a prompt only from invocationNum 0."""
    agy = lambda name, **more: rec.build(dict({"conversationId": "child", "hookEventName": name, "cwd": "/w"}, **more), "box-a", now=0)
    stop = agy("Stop", rootConversationId="root")
    check((stop["event"], stop["session"], stop.get("in_subagent"), stop.get("agent_id")), ("turn_end", "root", True, "child"),
          "a child conversation's turn end: the root's session, marked")
    root = agy("Stop", conversationId="root", rootConversationId="root")
    check((root["event"], root["session"], root.get("in_subagent")), ("turn_end", "root", None), "the root's own turn end")
    call = agy("PostToolUse", rootConversationId="root", toolCall={"name": "view_file", "id": "c1", "args": {"AbsolutePath": "/w/a"}})
    check((call["session"], call.get("agent_id"), call.get("in_subagent")), ("root", "child", True), "a child's tool call is in the root's session")
    check([agy("PreInvocation", lastUserInput="x", **more) for more in ({}, {"invocationNum": None}, {"invocationNum": "0"})], [None] * 3,
          "no prompt without invocationNum 0")


def test_units(tmp: Path):
    # Which harness: told from the event, on every event of the three sets.
    work = str(tmp / "work")
    for name, events in (("claude", claude_events(work, "/t/sessions/demo/1.jsonl", "/t/a.jsonl")),
                         ("codex", codex_events(work, "/t/sessions/2030/01/02/rollout-2030-01-02T03-04-05-0aaa.jsonl")),
                         ("grok", grok_events(work)), ("antigravity", agy_events(work, "/t/transcript_full.jsonl"))):
        check({rec.agent_of(event) for event in events}, {name}, f"every {name} event is told as {name}")
    # Antigravity: only its own event names count, and only the first model call of a turn is a prompt.
    agy = lambda name, **more: rec.build(dict({"conversationId": "c1", "hookEventName": name, "cwd": "/w",
                                               "lastUserInput": KEPT["prompt"]}, **more), "box-a", now=0)
    check([agy(name) for name in ("PreToolUse", "PostInvocation", "UserPromptSubmit", "SessionEnd", "SubagentStop")], [None] * 5,
          "antigravity: an event it does not log, or another harness's name for one, gives no record")
    check([(agy("PreInvocation", invocationNum=n) or {}).get("prompt_chars") for n in (0, 0.0, None, 1, "0", False)],
          [len(KEPT["prompt"])] * 2 + [None] * 4, "antigravity: a prompt at the first model call of a turn only, when it says so")
    check([agy(name)["event"] for name in ("SessionStart", "Stop", "post_tool_use", "STOP")], ["session_start", "turn_end", "tool", "turn_end"],
          "antigravity: its names, with case and underscores dropped; a Stop ends a turn")
    big = tmp / "agy-big.jsonl"
    agy_transcript(big)
    small = rec.AGY_TRANSCRIPT
    try:
        rec.AGY_TRANSCRIPT = big.stat().st_size - 1
        check({k for k in agy("Stop", transcriptPath=str(big)) if k.startswith("tokens")}, set(),
              "antigravity: a transcript longer than the cap gives no totals (a part would undercount them)")
    finally:
        rec.AGY_TRANSCRIPT = small
    check({k: v for k, v in agy("Stop", transcriptPath=str(big)).items() if k.startswith("tokens") or k == "model"},
          {"model": "gemini-test-high", "tokens_in": 14000 + 2300 + 11900, "tokens_cached": 11900, "tokens_out": 240},
          "antigravity: the steps' tokens added up, the newest step's model")
    odd = tmp / "agy-odd.jsonl"
    odd.write_text(json.dumps({"input_tokens": 5, "output_tokens": -1}) + "\n" + json.dumps({"input_tokens": 2, "cache_read_tokens": 1.5}) + "\n")
    check({k: v for k, v in agy("Stop", transcriptPath=str(odd)).items() if k.startswith("tokens")},
          {}, "antigravity: an invalid count makes its total unknown (an unknown total is left out)")
    cached = tmp / "agy-cached.jsonl"
    cached.write_text(json.dumps({"cache_read_tokens": 7}) + "\n" + json.dumps({"input_tokens": 3}) + "\n")
    check({k: v for k, v in agy("Stop", transcriptPath=str(cached)).items() if k.startswith("tokens")},
          {"tokens_in": 10, "tokens_cached": 7, "tokens_out": 0}, "antigravity: a step with cached tokens only still counts")
    real_pread = os.pread
    try:  # a read that returns less than the file's size: no totals, never a part of them
        os.pread = lambda fd, n, at: real_pread(fd, n, at)[:20]
        check({k for k in agy("Stop", transcriptPath=str(big)) if k.startswith("tokens")}, set(), "antigravity: a short read gives no totals")
    finally:
        os.pread = real_pread
    read = agy("PostToolUse", toolCall={"name": "view_file", "id": "r1", "args": {"AbsolutePath": "/w/a.txt"}},
               result="Command exited with code 7.\n\nCommand output:\nnot a command")
    check((read.get("exit"), read.get("ok")), (None, True), "antigravity: only run_command's result starts with an exit status")
    check(rec.agent_of({"hookEventName": "PostToolUse", "sessionId": "s"}), "grok", "no conversationId: not Antigravity")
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
    # A prompt: its text, redacted and capped, its length and the command it starts with.
    prompt = lambda text: rec.build({"hook_event_name": "UserPromptSubmit", "session_id": "s", "prompt": text}, "box-a")
    check((prompt("/atlas-compound:status now").get("command"), prompt("/clear").get("command"), prompt("/work/x is broken").get("command"),
           prompt("hello /status").get("command"), prompt("/atlas-compound:status now")["prompt_chars"]),
          ("atlas-compound:status", "clear", None, None, 26), "the command a prompt starts with")
    check([prompt(f"/{text} x").get("command") for text in ("hotkeys:list", "session-tools:recap", "auth-check")],
          ["hotkeys:list", "session-tools:recap", "auth-check"], "a command name is kept as typed")
    check(prompt("/demo:token:plainword x").get("command"), None, "a command name is `name` or `plugin:skill`, nothing longer")
    said = prompt("deploy with password=plainword and ghp_" + "a1" * 18 + " please " + "x" * 600)
    check((said["prompt"][:46], len(said["prompt"]), said["prompt_chars"]),
          ("deploy with password=[redacted] and [redacted]", rec.TEXT_MAX, 683), "a prompt is kept redacted and capped, with its length")
    web = lambda **data: {k: v for k, v in rec.web_args(data, None).items() if v is not None}
    check(web(url="https://bob:pw@example.com:8443/a?b=c#d", query="posix append"),
          {"query": "posix append", "url": "https://[redacted]@example.com:8443/a?b=[redacted]#d"},
          "a fetched address and a search are kept, the user part and the query values redacted")
    long = ["https://" + "plainword" * 456 + "@example.invalid/x", "https://plainword:" + "a1" * 2100 + "@example.invalid/x",
            "https://" + "u" * 4000 + "@example.invalid/x", "https://example.com/" + "p" * 5000, "https://example.com?" + "q" * 5000]
    for u in long:  # through the record too, so the native hook is compared on them
        check("plainword" in json.dumps(rec.build({"hook_event_name": "PostToolUse", "session_id": "w", "tool_name": "WebFetch",
                                                   "tool_input": {"url": u}}, "box-a")), False, "a long address keeps no part of its user part")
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
            json.dumps({"type": "last-prompt", "lastPrompt": KEPT["prompt"]}),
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

    agy_file = tmp / "agy" / "transcript_full.jsonl"
    agy_file.parent.mkdir()
    agy_transcript(agy_file)

    box = Box(tmp, "records")
    sets = (("claude", claude_events(str(work), str(transcript), str(agent_transcript)), CLAUDE_WANT),
            ("codex", codex_events(str(work), str(rollout)), CODEX_WANT), ("grok", grok_events(str(work)), GROK_WANT),
            ("antigravity", agy_events(str(work), str(agy_file)), AGY_WANT))
    for name, events, want in sets:
        before = records(box.data)
        for event in events:
            box.sh(event)  # the whole path: sh, then Python
        got = added(box.data, before)
        check(sorted(map(repr, map(brief, got))), sorted(map(repr, want)), f"{name}: the records of a whole session")
    logged = records(box.data)
    check({r["machine"] for r in logged}, {"box-a"}, "every record carries the machine")
    check({r["v"] for r in logged}, {1}, "every record carries the schema version")
    check(sorted(str(p.relative_to(box.data)) for p in box.data.rglob("*.jsonl")), sorted(
        f"logs/box-a/{time.strftime('%Y-%m', time.gmtime())}/{session}.jsonl" for session in (
            "11111111-2222-4333-8444-555555555555", "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee",
            "0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888", AGY_PARENT)),
        "one file per session, under the machine and the month (an Antigravity subagent's calls in its root's)")
    for path in box.data.rglob("*"):
        check(stat.S_IMODE(path.stat().st_mode), 0o700 if path.is_dir() else 0o600, f"private: {path.name}")
    text = log_text(box.data)
    for what, marker in NEVER.items():
        check(marker in text, False, f"never in the log: {what}")
    for banned in ("OUTPUT", "CONTENT", "last_assistant_message", "tool_response", "toolResult", "output_for_prompt"):
        check(banned in text, False, f"never in the log: {banned}")
    for what, marker in KEPT.items():
        check(marker in text, True, f"kept in the log: {what}")

    by = lambda agent, **match: [r for r in logged if r["agent"] == agent and all(r.get(k) == v for k, v in match.items())]
    only = lambda agent, **match: (by(agent, **match) + [{}])[0] if len(by(agent, **match)) == 1 else {"not one": by(agent, **match)}
    # Claude Code
    check(only("claude", event="session_start").get("source"), "startup", "claude: session start")
    said = only("claude", event="prompt")
    check((said.get("prompt"), said.get("prompt_chars")), (KEPT["prompt"], len(KEPT["prompt"])), "claude: a prompt and its length")
    check(only("claude", tool_use_id="toolu_01")["args"], {"command": "echo hi", "command_chars": 7}, "claude: shell arguments")
    error = f"Exit code 1\nls: /nowhere-zzz: {KEPT['error']}"
    check({k: only("claude", tool_use_id="toolu_02").get(k) for k in ("error", "error_chars", "exit")},
          {"error": error, "error_chars": len(error), "exit": 1}, "claude: an error, its length and its exit code")
    check(only("claude", tool_use_id="toolu_03")["args"], {"path": f"{work}/note.txt", "lines": 2}, "claude: a read is a path and a line count")
    check(only("claude", tool_use_id="toolu_04")["args"], {"path": f"{work}/new.txt", "bytes": len(NEVER["file"]) + 10, "lines": 2},
          "claude: a write is a path and sizes")
    check(only("claude", tool_use_id="toolu_05")["args"], {"path": f"{work}/new.txt", "old_bytes": len(NEVER["old"]),
                                                          "new_bytes": len(NEVER["file"]), "replace_all": True}, "claude: an edit is a path and sizes")
    skill = only("claude", tool_use_id="toolu_06")
    check((skill.get("skill"), skill.get("args")), ("demo-plugin:demo", {"args": KEPT["skill_args"]}), "claude: a skill load")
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
           "sub_tool_calls": 1, "sub_duration_ms": 1568, "args": {"description": "Check the parser",
                                                                  "prompt_chars": len(NEVER["agent_prompt"])}},
          "claude: an agent launch has its type, its description and totals")
    check(only("claude", tool_use_id="toolu_09")["args"], {"pattern": "def main", "path": f"{work}/src", "glob": "*.txt"},
          "claude: a search is its pattern, path and glob")
    check(only("claude", tool_use_id="toolu_11")["args"], {"url": "https://[redacted]@docs.example.com:8443/guide/start?q=[redacted]#top"},
          "claude: a fetch is its address, the user part and the query values redacted")
    check(only("claude", tool_use_id="toolu_12")["args"], {"query": "posix append atomic"}, "claude: a web search")
    check(only("claude", tool_use_id="toolu_13")["args"], {"keys": {"title": len(NEVER["mcp"]), "body": 3 * len(NEVER["mcp"]), "tags": None, "draft": None}},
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
    error = f"Tool `grep` failed to start\n{KEPT['error']}"
    check((only("grok", tool_use_id="call-05").get("error"), only("grok", tool_use_id="call-05").get("error_chars")), (error, len(error)),
          "grok: a failed search keeps its error and its length")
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
    # Antigravity
    check(({r.get("model") for r in by("antigravity")}, len(by("antigravity", event="prompt")), only("antigravity", event="prompt").get("prompt_chars")),
          ({"gemini-test-high"}, 1, len(KEPT["prompt"])), "antigravity: the model on every event, one prompt a turn")
    check(only("antigravity", tool_use_id="call_01")["args"], {"command": "echo hi", "command_chars": 7}, "antigravity: shell arguments")
    check(only("antigravity", tool_use_id="call_03")["args"], {"path": f"{work}/note.txt"}, "antigravity: a read is its path")
    check(only("antigravity", tool_use_id="call_04")["args"], {"path": f"{work}/note.txt", "old_bytes": len(NEVER["old"]),
                                                              "new_bytes": len(NEVER["file"]), "edits": 1}, "antigravity: an edit is a path and sizes")
    failed = only("antigravity", tool_use_id="call_05")
    check((failed["args"], failed.get("error")), ({"pattern": "def main", "path": str(work)}, f"grep failed\n{KEPT['error']}"),
          "antigravity: a failed search keeps its arguments and its error")
    check(only("antigravity", tool_use_id="call_06")["args"], {"keys": {"ServerName": 5, "ToolName": 11, "Arguments": None}},
          "antigravity: an MCP call is key names and sizes")
    inside = only("antigravity", tool_use_id="call_07")
    check((inside["session"], inside.get("in_subagent"), inside.get("agent_id")), (AGY_PARENT, True, AGY_CHILD),
          "antigravity: a subagent's conversation goes to its root's session, marked with its own id")
    end = only("antigravity", event="turn_end")
    check({k: end.get(k) for k in ("reason", "model", "tokens_in", "tokens_cached", "tokens_out")},
          {"reason": "NO_TOOL_CALL", "model": "gemini-test-high", "tokens_in": 28200, "tokens_cached": 11900, "tokens_out": 240},
          "antigravity: Stop ends a turn, with the steps' totals from the transcript")
    return box


def test_off(tmp: Path):
    """Off unless the config file says ATLAS_COMPOUND_LOG=1: no Python, nothing written anywhere."""
    event = {"hook_event_name": "PostToolUse", "session_id": "off", "cwd": str(tmp), "tool_name": "Bash", "tool_input": {"command": "echo hi"}}
    cases = {"key absent": None, "0": "0", "true": "true", "empty": "", "1 with a comment": "1 # on", "commented out": None}
    for label, value in cases.items():
        extra = "# ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOGGING=1\nXATLAS_COMPOUND_LOG=1\n" if label == "commented out" else ""
        box = Box(tmp, f"off-{len(label)}-{checks}", log=value, extra=extra)
        before = files_under(box.root)
        box.sh(event, fake_py=True, ATLAS_COMPOUND_LOG="1")  # the environment does not turn it on: the file only
        check((box.marker.exists(), files_under(box.root) - before), (False, set()), f"off ({label}): no Python started, nothing written")
        check(cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1", False, f"off ({label}): compound_config agrees")
        box.py(event, ATLAS_COMPOUND_LOG="1")  # the Python half asks the file again: started on its own, it writes nothing either
        check(files_under(box.root) - before, set(), f"off ({label}): the Python half alone writes nothing")
    box = Box(tmp, "off-missing")
    box.cfg.unlink()
    before = files_under(box.root)
    box.sh(event, fake_py=True)
    check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config file missing)")
    box = Box(tmp, "on-link")
    real = box.root / "real.env"
    box.cfg.rename(real)
    box.cfg.symlink_to(real)
    box.sh(event, fake_py=True)
    check((box.marker.exists(), cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1"), (True, True),
          "a config that is a link to a regular file: on, in the gate and in compound_config")
    if os.geteuid() != 0:
        box = Box(tmp, "off-unreadable")
        box.cfg.chmod(0)
        before = files_under(box.root)
        box.sh(event, fake_py=True)
        check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config unreadable)")
        box.cfg.chmod(0o600)
    box = Box(tmp, "off-relative")
    before = files_under(box.root)
    box.sh(event, fake_py=True, ATLAS_CONFIG="atlas.env")  # a relative path would depend on the folder the agent is in
    check((box.marker.exists(), files_under(box.root) - before), (False, set()), "off (config path not absolute)")
    # On: the same probe does see Python start, so the checks above can fail. Every form of the
    # line that compound_config reads as 1 turns the hook on, and nothing else does.
    on, off = True, False
    forms = (("ATLAS_COMPOUND_LOG=1", on), ("export ATLAS_COMPOUND_LOG=1", on), ("  ATLAS_COMPOUND_LOG = 1  ", on),
             ('ATLAS_COMPOUND_LOG="1"', on), ("ATLAS_COMPOUND_LOG='1'", on), ("ATLAS_COMPOUND_LOG=1\r", on),
             ("ATLAS_COMPOUND_LOG=0\nATLAS_COMPOUND_LOG=1", on),   # the last line wins
             ("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=", off),   # and a later empty value switches it off
             ("ATLAS_COMPOUND_LOG=1\n# ATLAS_COMPOUND_LOG=0", on), ("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=0", off),
             ("ATLAS_COMPOUND_LOG=11", off), ("ATLAS_COMPOUND_LOG=yes", off), ("1ATLAS_COMPOUND_LOG=1", off),
             ("ATLAS_COMPOUND_LOG=1\nMY_ATLAS_COMPOUND_LOG=0", on),
             ("ATLAS_COMPOUND_LOG=1", on))                         # written below with no final newline
    shells = ["sh"] + [shell for shell in ("/bin/dash", "/bin/bash") if os.access(shell, os.X_OK)]  # /bin/sh is one or the other
    for index, (form, want) in enumerate(forms):
        for shell in shells:
            box = Box(tmp, f"form-{index}-{Path(shell).name}", log=None)
            box.cfg.write_text(f"ATLAS_BRAIN_PATH=/b\n{box.py_line}{form}" + ("" if index == len(forms) - 1 else "\n"), encoding="utf-8")
            box.sh(event, fake_py=True, shell=shell)
            check((box.marker.exists(), cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=box.cfg) == "1"), (want, want),
                  f"the gate ({shell}) and compound_config read the line the same way: {form!r}")
    box = Box(tmp, "no-fetch")
    box.sh(event, fake_py=True, cwd=tmp)
    check(box.marker.read_text(encoding="utf-8"), f"started cwd=/ args=-I -S {HERE}/log_hook.py {box.cfg}\n",
          "the recorded interpreter is started once: from /, with -I -S and the config; and what it prints is not seen")
    # No interpreter recorded, one that is not there, one named by a relative path (never looked
    # up on the PATH): still quiet, nothing written, nothing started.
    for label, line in (("none recorded", ""), ("one that is gone", "ATLAS_COMPOUND_PYTHON=/nonexistent/python3.13\n"),
                        ("a relative path", "ATLAS_COMPOUND_PYTHON=python\n"), ("a folder", f"ATLAS_COMPOUND_PYTHON={tmp}\n")):
        box = Box(tmp, f"no-python-{len(label)}")
        box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_DATA={box.data}\n{line}", encoding="utf-8")
        before = files_under(box.root)
        box.sh(event, PATH=f"{box.root / 'bin'}:/usr/bin:/bin",  # the stand-in is first on the PATH, as `python`
               XDG_CACHE_HOME=str(box.root / "cache"))  # and no native build
        check((box.marker.exists(), files_under(box.root) - before), (False, set()), f"on, interpreter {label}: nothing started, nothing written")
    check(os.access(HOOK, os.X_OK) and HOOK.read_text(encoding="utf-8").startswith("#!/bin/sh\n"), True, "log-hook.sh can be run as it is")
    # Antigravity's manifest and hooks file: the same version, every command a path from the plugin's folder that is there, and
    # no PreToolUse hook (agy takes a PreToolUse hook's output, even `{}`, as a decision on the call).
    plugin = HERE.parent
    agy = json.loads((plugin / "hooks.json").read_text(encoding="utf-8"))["atlas-compound"]
    commands = [h["command"] for entries in agy.values() for e in entries for h in (e.get("hooks") or [e])]
    check((sorted(agy), set(commands), (plugin / "scripts/log-hook.sh").is_file()),
          (["PostToolUse", "PreInvocation", "SessionStart", "Stop"], {'"./scripts/log-hook.sh" antigravity'}, True),
          "antigravity: hooks.json runs log-hook.sh by its path in the plugin, with `antigravity`, on the four logged events, never on PreToolUse")
    versions = [json.loads((plugin / m / "plugin.json").read_text(encoding="utf-8"))["version"] for m in (".claude-plugin", ".antigravity-plugin")]
    check(versions[0] == versions[1], True, "antigravity: its manifest has the plugin's version")
    # Claude Code's hooks file is named in its manifest, never at hooks/hooks.json: agy warns about that file (it never
    # loads it), and `agy plugin validate --strict` fails on the warning. Codex and Grok read the manifest's field too.
    named = json.loads((plugin / ".claude-plugin/plugin.json").read_text(encoding="utf-8")).get("hooks")
    claude = json.loads((plugin / str(named)).read_text(encoding="utf-8"))["hooks"] if isinstance(named, str) else {}
    check((named, (plugin / "hooks/hooks.json").exists(), sorted(claude)),
          ("./hooks/claude-code.json", False, ["PostToolUse", "PostToolUseFailure", "SessionEnd", "SessionStart", "SubagentStart",
                                               "SubagentStop", "UserPromptSubmit"]),
          "claude code: the manifest names hooks/claude-code.json, and no hooks/hooks.json is left for agy to warn about")
    # Claude Code runs every hook in the background but the session end's (its last event: run in
    # the background, it could be cut short when the session closes).
    check({event: [h.get("async") is True for g in groups for h in g["hooks"]] for event, groups in claude.items()},
          {event: [event != "SessionEnd"] for event in claude}, "claude code: every hook async, but the session end's")
    box = Box(tmp, "direct")
    done = subprocess.run([str(HOOK)], input=json.dumps(event).encode(), env=box.env(), capture_output=True, timeout=30, cwd="/")
    check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"", b"", 1), "run by its own path, from another folder")
    done = subprocess.run(["sh", HOOK.name], input=json.dumps(event).encode(), env=box.env(), capture_output=True, timeout=30, cwd=HERE)
    check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"", b"", 1), "run by a bare name: does nothing")
    # Antigravity runs a plugin's hook from the folder that holds its hooks.json, by the path
    # written there (`./scripts/log-hook.sh`), with no variable that names the plugin.
    done = subprocess.run(["sh", "./scripts/log-hook.sh"], input=json.dumps(event).encode(), env=box.env(), capture_output=True,
                          timeout=30, cwd=HERE.parent)
    check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"", b"", 2),
          "run by a path relative to the plugin's folder, from that folder (Antigravity): logged")


def test_where(tmp: Path):
    """Where the log goes: the pinned folder, the plugin's own checkout, the state folder."""
    event = {"hook_event_name": "SessionStart", "session_id": "where/../odd id", "cwd": str(tmp)}
    month = time.strftime("%Y-%m", time.gmtime())
    box = Box(tmp, "where-pinned", machine="box-b")
    box.py(event)
    stem = rec.stem("where/../odd id")
    check((stem.startswith("where-..-odd-id-"), "/" in stem), (True, False), "an id that is no file name: its start and a hash")
    check(sorted(files_under(box.data)), [f"logs/box-b/{month}/{stem}.jsonl"], "pinned: an odd session id never reaches the file name as it is")
    check(records(box.data)[0]["session"], "where/../odd id", "the record holds the id as sent")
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
    cfg_repos = f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-b\nATLAS_COMPOUND_REPO={other}\nATLAS_COMPOUND_REPO={market}\n"
    box.cfg.write_text(cfg_repos, encoding="utf-8")
    before = files_under(market)
    box.py(event)
    check((files_under(market) - before, sorted(files_under(box.root / "state" / "atlas" / "compound"))),
          (set(), [f"logs/box-b/{month}/{stem}.jsonl"]),
          "unpinned: the state folder, never a configured checkout (setup pins the folder when it turns the log on)")
    # The hook never starts git, on any event: a git first on the PATH counts its calls, through
    # the whole path (sh, then Python), unpinned with configured checkouts, pinned inside a
    # checkout, and pinned outside one, over several events of two sessions run in a checkout.
    asked = tmp / "where-git-calls"
    spy = tmp / "where-spy"
    spy.mkdir()
    (spy / "git").write_text(f"#!/bin/sh\necho \"$*\" >> '{asked}'\nexec '{git}' \"$@\"\n", encoding="utf-8")
    (spy / "git").chmod(0o755)
    spied = f"{spy}:{os.environ.get('PATH', '')}"
    step = lambda session: {"hook_event_name": "UserPromptSubmit", "session_id": session, "cwd": str(market), "prompt": "hi"}
    inside = tmp / "where-inside"
    inside.mkdir()
    (inside / ".gitignore").write_text("kept-out/\n", encoding="utf-8")
    subprocess.run([git, "-C", str(inside), "init", "-q", "-b", "main"], check=True, capture_output=True, env=cc.git_env())
    unpinned, pinned, outside = Box(tmp, "where-spy-unpinned"), Box(tmp, "where-spy-inside"), Box(tmp, "where-spy-outside")
    unpinned.cfg.write_text(cfg_repos + unpinned.py_line, encoding="utf-8")
    pinned.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_DATA={inside / 'kept-out'}\n{pinned.py_line}", encoding="utf-8")
    for label, box, folder in (("unpinned, with configured checkouts", unpinned, unpinned.root / "state"),
                               ("pinned inside a checkout", pinned, inside / "kept-out"), ("pinned outside a checkout", outside, outside.data)):
        for session in ("one", "one", "two", "two"):
            box.sh(step(session), PATH=spied)
        check((asked.read_text(encoding="utf-8") if asked.exists() else "", len(records(folder))), ("", 4),
              f"{label}: four events logged, git never started")
    box = Box(tmp, "where-state", machine=None)
    box.cfg.write_text("ATLAS_COMPOUND_LOG=1\n", encoding="utf-8")
    box.py(event)
    tag = (box.root / "state" / "atlas" / "compound" / cc.MACHINE_ID).read_text().strip()
    check(sorted(files_under(box.root / "state")), [f"atlas/compound/logs/{tag}/{month}/{stem}.jsonl", f"atlas/compound/{cc.MACHINE_ID}"],
          "no checkout, nothing pinned: the state folder, under the random machine tag kept there")
    check([bit for bit in {REAL_HOST.lower(), cc.machine_from_hostname()} if len(bit) >= 3 and bit in tag], [],
          "the default machine tag holds no host name")
    check(files_under(box.root / "home"), set(), "nothing in the home folder")
    # A config that cannot be used: log nothing, say nothing.
    for label, lines in (("a data folder that is not absolute", "ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_DATA=relative/data\n"),
                         ("a machine tag that is not a path segment", "ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=Bad/Tag\n")):
        box = Box(tmp, f"where-bad-{len(label)}")
        box.cfg.write_text(lines, encoding="utf-8")
        before = files_under(box.root)
        box.py(event)
        # with no tag in the config, the machine id is made first: this machine's tag, no record
        check(files_under(box.root) - before - {f"state/atlas/compound/{cc.MACHINE_ID}"}, set(), f"{label}: nothing is logged")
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
        bash(f"cd {brain} && /opt/q/qmd query $'lex: acme price\\nvec: what acme pays' -c brain -n 5; sed -n 1,9p inbox/a.md"),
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
             tool_input=dict(command="rg -il acme ."), tool_response="Exit code: 7\nWall time: 0 seconds\nOutput:\nx.md\n"),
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
    codex = [r for r in logged if r["agent"] == "codex"][0]
    check(("exit" in codex["lookup"][0], "exit" in codex), (False, False), "codex: a command's own output gives no exit code, framed or not")
    sub = [r for r in logged if r.get("in_subagent")]
    check((len(sub), sub[0]["agent_type"], sub[0]["duration_ms"], sub[0]["lookup"][0]["tool"]), (1, "general-purpose", 4, "Read"),
          "a lookup made inside a subagent")
    lookups = json.dumps([r.get("lookup") for r in logged])
    check((NEVER["heredoc"] in lookups, "heredoc phrase" in lookups, "heredoc one" in lookups), (False, False, False),
          "a heredoc's body is never a lookup")
    check(("other vault" in lookups, "other index" in lookups), (False, False), "another vault's Obsidian or QMD call is not a lookup")
    check([r.get("lookup") for r in claude[2:6]], [None] * 4, "no lookup: a heredoc, another vault, another index, files outside the brain")
    # A path is kept only when it resolves inside the brain: a `get` or a `file=` that names
    # something else is dropped. Grok's hashline tools are read like their classes.
    paths = Box(tmp, "lookups-paths", extra=f"ATLAS_BRAIN_PATH={brain}\nATLAS_QMD_CMD=/opt/q/qmd\n")
    vault = brain.name
    cases = [
        (bash("/opt/q/qmd get /etc/hosts"), []),
        (bash(f"/opt/q/qmd get {foreign}/inbox/a.md"), []),
        (bash("/opt/q/qmd get ../other-project/inbox/a.md", cwd=str(brain)), []),
        (bash("/opt/q/qmd get qmd://other/missing.md"), []),
        (bash("/opt/q/qmd get qmd://notes/inbox/a.md:3"), [("read", None, ["inbox/a.md"])]),
        (bash("/opt/q/qmd get '#abc123'"), []),
        # The limit schema.md states: the hook does not ask QMD where a collection lives, so a
        # `qmd://` name whose path is also a file of the brain is taken as the brain's.
        (bash("/opt/q/qmd get qmd://other/inbox/a.md"), [("read", None, ["inbox/a.md"])]),
        (bash(f"obsidian vault={vault} read file=../../other-project/inbox/a"), [("read", None, None)]),
        (bash(f"obsidian vault={vault} read file=inbox/a"), [("read", None, ["inbox/a.md"])]),
        (bash(f"obsidian vault={vault} read path=/etc/hosts"), [("read", None, None)]),
        (dict(hookEventName="post_tool_use", hook_event_name="PostToolUse", sessionId="look-h", cwd=str(away), toolName="hashline_read",
              toolInput=dict(path=str(brain / "inbox/a.md"))), [("read", None, ["inbox/a.md"])]),
        (dict(hookEventName="post_tool_use", hook_event_name="PostToolUse", sessionId="look-h", cwd=str(away), toolName="hashline_grep",
              toolInput=dict(pattern="acme", path=str(brain))), [("grep", "acme", None)]),
    ]
    for event, _ in cases:
        paths.py(event)
    got = [[(item["kind"], item.get("query"), item.get("paths")) for item in r.get("lookup", [])] for r in records(paths.data)]
    check(sorted(map(repr, got)), sorted(repr(want) for _, want in cases), "a lookup keeps only paths inside the brain; hashline tools count")
    # Grok sends a command's output as byte values: a single lookup still gets its hit count. A
    # call with no lookup never has its output split (it can be megabytes).
    grokked = grok("post_tool_use", "PostToolUse", toolName="run_terminal_command", toolUseId="call-g1", sessionId="look-b", cwd=str(away),
                   toolInput={"command": f"grep -rn acme {brain}"}, toolResult={"output": list(b"a\nb\nc\n"), "exit_code": 0})
    item = rec.build(grokked, "box-a", brain=lambda: log_lookup.Brain(str(brain), "", ""))["lookup"][0]
    check((item.get("hits"), item.get("exit")), (3, 0), "grok: a lookup's hits from output sent as byte values")

    class Watched(str):
        splits = 0

        def splitlines(self, *args):
            Watched.splits += 1
            return super().splitlines(*args)

    plain = bash("ls -la", tool_response={"stdout": Watched("x\n" * 10)})
    check((rec.build(plain, "box-a", brain=lambda: log_lookup.Brain(str(brain), "", ""))["tool"], Watched.splits), ("Bash", 0),
          "no lookup: the output is never split")
    # No brain configured: no lookup records at all.
    bare = Box(tmp, "lookups-none")
    bare.py(events[1])
    check(records(bare.data)[0].get("lookup"), None, "no brain configured: no lookup")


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
    check(max(len(line) for line in log_text(box.data).encode().splitlines(keepends=True)) <= rec.LINE_MAX, True, "no line over the cap, newline included")
    logged = [json.loads(line) for line in lines]
    by_tool = {r.get("tool", r["event"])[:5]: r for r in logged}
    shell = [r for r in logged if r.get("tool") == "Bash"]
    check((len(shell[0]["args"]["command"]), shell[0]["args"]["command_chars"] > 300_000, len(shell[0]["cwd"]), shell[0]["tool_use_id"]),
          (rec.COMMAND_MAX, True, rec.PATH_MAX, "t" * rec.ID_MAX), "a command and a folder are cut, the length kept; an id is cut")
    check((len(shell[1]["args"]["command"]) <= rec.COMMAND_MAX, shell[1]["args"]["command_chars"]), (True, len(emoji)), "an emoji command is cut")
    check(len(by_tool["Write"]["args"]["path"]), rec.PATH_MAX, "a path is cut")
    check(by_tool["Write"]["args"]["bytes"], 200_000, "a size is a number")
    check((len(shell[2]["lookup"]) <= rec.LOOKUPS, max(len(item["paths"]) for item in shell[2]["lookup"]) <= rec.LOOKUPS), (True, True),
          "lookups and their paths are bounded")
    failure = [r for r in logged if r["event"] == "tool" and r.get("ok") is False][0]
    check((failure["tool"], len(failure["error"]), failure["error_chars"], len(failure["args"]["keys"])), ("M" * rec.ID_MAX, rec.TEXT_MAX, 9000, 20),
          "a tool name is cut, an error is cut with its length kept, at most 20 key names")
    check((len(by_tool["apply"]["args"]["paths"]), by_tool["apply"]["args"]["files"]), (rec.LOOKUPS, 80), "a patch lists a few paths and counts them all")
    check((len(by_tool["Agent"]["args"]["description"]), by_tool["Agent"]["subagent_type"]), (rec.TEXT_MAX, "S" * rec.ID_MAX), "an agent launch is cut")
    check((by_tool["promp"]["session"], "command" in by_tool["promp"], by_tool["promp"]["prompt_chars"]), ("s" * rec.ID_MAX, False, 5001),
          "a session id is cut; a command name too long to be one is not kept")
    # The line cap is the literal LINE_MAX bytes of the serialized line, its newline included.
    edge = {"v": 1, "session": "s", "pad": ""}
    edge["pad"] = "p" * (rec.LINE_MAX - len(json.dumps(edge, separators=(",", ":"))) - 1)
    check((len(rec.encode(dict(edge))), rec.encode(dict(edge)).endswith(b"\n")), (rec.LINE_MAX, True), "a line of exactly the cap is kept whole")
    edge["pad"] += "p"
    check(json.loads(rec.encode(dict(edge))), {"v": 1, "session": "s", "cut": True}, "one byte more: the record is cut")
    # encode() drops parts in order when a record is still too long, and says so.
    big = rec.LINE_MAX
    fat = {"v": 1, "ts": "2030-01-02T03:04:05.000Z", "machine": "box-a", "agent": "claude", "session": "s", "event": "tool",
           "cwd": "c" * 100, "error_chars": 100, "args": {"path": "a" * (big // 2)}, "lookup": [{"query": "q" * (big // 2)}]}
    line = json.loads(rec.encode(dict(fat)))
    check((sorted(line), line["cut"]), (sorted(["args", "cut", "cwd", "error_chars", "session", "v", "ts", "machine", "agent", "event"]), True),
          "too long: the lookups go first")
    fat["args"] = {"path": "a" * big}
    check("args" in json.loads(rec.encode(dict(fat))), False, "then the arguments")
    fat["tool"] = "x" * big
    check(json.loads(rec.encode(dict(fat))), {"v": 1, "ts": fat["ts"], "machine": "box-a", "agent": "claude", "session": "s",
                                              "event": "tool", "cut": True},
          "still too long after every part was dropped: the event alone, as a valid record")
    check(rec.encode({"session": "s" * big}), None, "a record that cannot be made to fit at all is not written")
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


def test_launch(tmp: Path):
    """The hook runs in whatever checkout the agent works in, with whatever environment the agent
    passes on: nothing of either runs with it. It starts the interpreter setup recorded, by its
    path, never a `python` or a `uv` from the PATH, and that interpreter with -I -S, so no
    PYTHONPATH, no virtual environment and no .pth file of any site gets a say."""
    work = tmp / "launch-work"
    (work / "bin").mkdir(parents=True)
    mark = tmp / "launch-mark"
    for name in ("python", "python3", "python3.13", "uv"):  # what an activated environment puts first on the PATH
        (work / "bin" / name).write_text(f"#!/bin/sh\necho {name} >> '{mark}'\nexec /bin/false\n", encoding="utf-8")
        (work / "bin" / name).chmod(0o755)
    planted = work / "planted"
    planted.mkdir()
    for module in ("log_record", "redact", "json", "compound_config"):  # what a PYTHONPATH would import first
        (planted / f"{module}.py").write_text(f"open({str(mark)!r}, 'a').write('{module}\\n')\n", encoding="utf-8")
    (planted / "zz_probe.pth").write_text(f"import os; open({str(mark)!r}, 'a').write('pth')\n", encoding="utf-8")
    box = Box(tmp, "launch")
    event = lambda n: {"hook_event_name": "UserPromptSubmit", "session_id": f"launch-{n}", "cwd": str(work), "prompt": "hi"}
    hostile = {"PATH": f"{work / 'bin'}:/usr/bin:/bin", "VIRTUAL_ENV": str(work), "CONDA_PREFIX": str(work),
               "PYTHONPATH": str(planted), "PYTHONHOME": str(planted), "PYTHONSTARTUP": str(planted / "json.py"),
               "PYTHONUSERBASE": str(planted), "UV_PYTHON": str(work / "bin" / "python"),
               "XDG_CACHE_HOME": str(box.root / "cache")}  # no native build: this is the Python half's launch
    before = len(records(box.data))
    box.sh(event(1), cwd=work, **hostile)
    check((mark.exists(), len(records(box.data)) - before), (False, 1),
          "an agent's PATH, virtual environment and PYTHON* variables: the hook logs, and runs none of them")
    check(box.marker.read_text(encoding="utf-8").split("\n")[-2], f"started cwd=/ args=-I -S {HERE}/log_hook.py {box.cfg}",
          "the recorded interpreter, from /, with -I -S")
    # The hook's own modules need nothing from site: imported under -I -S, every one of them loads.
    done = subprocess.run([sys.executable, "-I", "-S", "-c", "import sys; sys.dont_write_bytecode = True; "
                           f"sys.path[:0] = [{str(HERE)!r}]; import log_hook, log_record, redact, log_lookup; "
                           "import hashlib, json, signal, shlex, uuid, subprocess, socket, urllib.parse"],
                          capture_output=True, timeout=30, cwd="/")
    check((done.returncode, done.stderr), (0, b""), "every import of the hook works without site")
    # Another Python than the one the redaction rules are checked on logs nothing.
    box = Box(tmp, "launch-version")
    saved = log_hook.PYTHON
    try:
        log_hook.PYTHON = (3, sys.version_info[1] + 1)
        log_hook.main(box.cfg, __import__("io").BytesIO(json.dumps(event(2)).encode()))
    finally:
        log_hook.PYTHON = saved
    check(records(box.data), [], "a Python other than the pinned version: nothing is logged")
    log_hook.main(box.cfg, __import__("io").BytesIO(json.dumps(event(3)).encode()))
    check(len(records(box.data)), 1 if sys.version_info[:2] == log_hook.PYTHON else 0, "the pinned version logs")


def test_fields(tmp: Path):
    """Errors, numbers and file names."""
    build = lambda **event: rec.build(dict({"hook_event_name": "PostToolUse", "session_id": "s", "cwd": "/w"}, **event), "box-a", now=0)
    # Errors: their start, redacted, and their length; a shell command's exit status from a first line that is only that.
    fail = lambda tool, error: rec.build({"hook_event_name": "PostToolUseFailure", "session_id": "s", "tool_name": tool, "error": error},
                                         "box-a")
    record = fail("Bash", "token=abc123 was refused\nmore")
    check((record["error"], record["error_chars"]), ("token=[redacted] was refused\nmore", 29), "an error is kept redacted, with its length")
    check(fail("Bash", "").get("error_chars"), None, "an empty error has no length")
    check(fail("Bash", "Exit code 2\nout").get("exit"), 2, "an exit code in the first line")
    check(fail("Bash", "Exit code 2 PROMPT\nout").get("exit"), None, "only a first line that is the exit code alone")
    framed = "Exit code: 3\nWall time: 0 seconds\nOutput:\n"
    for tool in ("mcp__notes__get", "update_plan", "Bash"):
        record = build(turn_id="t", tool_name=tool, tool_input={}, tool_response=framed)
        check((record.get("exit"), record.get("ok")), (None, None), f"codex: a text result of {tool} gives no exit status")
    for tool in ("Edit", "Read", "Write", "Grep", "WebFetch", "Agent", "mcp__notes__create_page", "NoteBoard"):
        check(fail(tool, "Could not find: x\nmore")["ok"], False, f"{tool}: a failure is ok false")
    # Numbers: finite and bounded, or nothing; a record is still written.
    for value in (float("inf"), float("-inf"), float("nan"), 10 ** 3200, 2 ** 53 + 1, True, "5", None):
        check(rec.number(value), None, f"not a number the log keeps: {str(value)[:12]}")
    check((rec.number(2 ** 53), rec.number(-7), rec.number(0.5)), (2 ** 53, -7, 0.5), "numbers the log keeps")
    huge = build(tool_name="Bash", tool_input={"command": "ls"}, duration_ms=10 ** 3200)
    check(("duration_ms" in huge, rec.encode(huge) is not None), (False, True), "a 3,200-digit duration is dropped and the record kept")
    end = tmp / "fields-transcript.jsonl"
    end.write_text('{"type": "cost-state", "totalCostUSD": 1e400, "modelUsage": {"m": {"inputTokens": 1e400, "outputTokens": 3}}}\n',
                   encoding="utf-8")
    facts = rec.transcript_facts(str(end), "claude")
    check((facts.get("cost_usd"), facts.get("tokens_out")), (None, 3), "a cost of 1e400 is not Infinity in the log")
    check((facts.get("tokens_in"), facts.get("tokens_cached")), (None, 0), "an invalid count is unknown, not 0; an absent one counts 0")
    for bad in (-5, 2.5, "7", float("nan")):
        end.write_text(json.dumps({"type": "cost-state", "modelUsage": {"m": {"inputTokens": 4, "outputTokens": bad}}}) + "\n", encoding="utf-8")
        check(rec.transcript_facts(str(end), "claude").get("tokens_out"), None, f"claude: a count of {bad!r} is unknown")
        end.write_text(json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {
            "input_tokens": 9, "cached_input_tokens": bad, "output_tokens": 2}}}}) + "\n", encoding="utf-8")
        check(rec.transcript_facts(str(end), "codex").get("tokens_cached"), None, f"codex: a count of {bad!r} is unknown")
    end.write_text('{"type": "cost-state", "totalCostUSD": 1e400, "modelUsage": {"m": {"inputTokens": 1e400, "outputTokens": 3}}}\n',
                   encoding="utf-8")
    check(json.loads(rec.encode(dict(rec.build({"hook_event_name": "SessionEnd", "session_id": "s", "transcript_path": str(end)}, "box-a"))))
          .get("cost_usd"), None, "and the session end is still a valid record")
    # File names: an id that fits keeps its value in the record; past 64 characters or with a
    # colon it gets a hash in the file name only, so two ids never share a file.
    long_a, long_b = "z" * 64 + "-one", "z" * 64 + "-two"
    check((rec.ident(long_a), rec.stem(long_a) != rec.stem(long_b), len(rec.stem(long_a)) <= rec.STEM_MAX),
          (long_a, True, True), "two long ids that differ after character 64: two files")
    check((rec.stem("ns:run.1") != rec.stem("ns-run.1"), ":" in rec.stem("ns:run.1"), rec.stem("plain-id")),
          (True, False, "plain-id"), "a colon is never in a file name, and does not merge two ids")
    box = Box(tmp, "fields-files")
    for session in (long_a, long_b, "ns:run.1"):
        box.py({"hook_event_name": "SessionStart", "session_id": session, "cwd": "/w"})
    check(sorted(r["session"] for r in records(box.data)), sorted([long_a, long_b, "ns:run.1"]), "the records keep the ids as sent")
    check(len(list(box.data.rglob("*.jsonl"))), 3, "three sessions, three files")


def test_files(tmp: Path):
    """Where a line goes: a linked data folder is followed; a stalled input never holds the hook
    past its deadline."""
    month = time.strftime("%Y-%m", time.gmtime())
    event = {"hook_event_name": "UserPromptSubmit", "session_id": "files", "cwd": "/w", "prompt": "hi"}
    # The data folder the config names is a link: the folder it leads to gets the line.
    target = tmp / "files-link-target"
    target.mkdir()
    link = tmp / "files-link-to-data"
    link.symlink_to(target)
    box = Box(tmp, "files-linked")
    box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_DATA={link}\n", encoding="utf-8")
    box.py(event)
    folder = target / "logs" / "box-a" / month
    check((len(list(target.rglob("*.jsonl"))), stat.S_IMODE(folder.stat().st_mode)), (1, 0o700),
          "a linked data folder: logged where it leads, in private folders")
    # One deadline: an input that never ends does not hold the hook.
    box = Box(tmp, "files-deadline")
    started = time.monotonic()
    held = subprocess.Popen([sys.executable, "-I", str(HERE / "log_hook.py"), str(box.cfg)], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=box.env())
    held.stdin.write(b'{"hook_event_name": "UserPromptSubmit"')
    held.stdin.flush()
    code = held.wait(timeout=20)  # stdin stays open: only the deadline can end it
    took = time.monotonic() - started
    held.stdin.close()
    check((code, held.stdout.read(), held.stderr.read(), took < log_hook.DEADLINE + 1.5), (0, b"", b"", True),
          "stdin held open: the hook ends at its deadline, quietly")
    # The deadline is cancelled once the work is done: Python puts the default action back on
    # SIGALRM while it shuts down, so an alarm still pending then ends the process with SIGALRM
    # (seen under load: 250 hooks at once on one CPU, three ended that way).
    box = Box(tmp, "files-alarm")
    probe = ("import runpy, signal, sys\n"
             f"sys.argv = [{str(HERE / 'log_hook.py')!r}, {str(box.cfg)!r}]\n"
             "runpy.run_path(sys.argv[0], run_name='__main__')\n"
             "print(signal.getitimer(signal.ITIMER_REAL)[0])\n")
    done = subprocess.run([sys.executable, "-I", "-c", probe], input=json.dumps(event).encode(), env=box.env(),
                          capture_output=True, timeout=30, cwd=box.root)
    check((done.returncode, done.stdout.strip(), len(records(box.data))), (0, b"0.0", 1),
          "the deadline's alarm is cancelled when the event is written, before Python shuts down")


def test_concurrency(tmp: Path):
    """Many processes appending at once, the first ones creating the file together (on macOS an
    open that creates a file by name in a folder can fail with ENOENT while another one creates
    it): every line whole, the count exact."""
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
        "    log_hook.append(str(path), line)\n")
    plan = [("a.jsonl", 16), ("b.jsonl", 4), ("c.jsonl", 4), ("d.jsonl", 4)]
    started = [subprocess.Popen([sys.executable, "-I", "-c", worker, str(folder / name), f"{chr(97 + index)}{name[0]}-{index}", str(go)])
               for name, count in plan for index in range(count)]
    time.sleep(0.5)
    go.write_text("", encoding="utf-8")
    check([p.wait(timeout=120) for p in started], [0] * len(started), "every writer finished")
    for name, count in plan:
        lines = (folder / name).read_bytes().split(b"\n")
        check(lines[-1], b"", f"{name}: ends with a newline")
        check(lines[:-1].count(b""), 0, f"{name}: no empty line (a writer that looked while another's line was half written)")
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


def make_copies(root: Path, versions: dict) -> dict:
    """Copies of this plugin, as an agent installs them: {name: (version, folder)}."""
    made = {}
    for name, version in versions.items():
        folder = root / name / "atlas-compound" / version
        shutil.copytree(HERE.parent, folder, ignore=shutil.ignore_patterns("target", "__pycache__", ".compound"))
        for manifest in (folder / ".claude-plugin" / "plugin.json", folder / ".antigravity-plugin" / "plugin.json"):
            manifest.write_text(manifest.read_text(encoding="utf-8").replace('"version": "1.0.0"', f'"version": "{version}"'), encoding="utf-8")
        made[name] = (version, folder)
    return made


def claude_record(home: Path, copies: dict, enabled: dict, scopes: dict = None) -> None:
    """installed_plugins.json and settings.json in a scratch ~/.claude, as Claude Code writes them."""
    plugins = {}
    for name, (version, folder) in copies.items():
        entry = {"scope": "user", "installPath": str(folder), "version": version, "installedAt": "2030-01-02T03:04:05.000Z"}
        entry.update((scopes or {}).get(name, {}))
        plugins.setdefault(f"atlas-compound@{name}", []).append(entry)
    (home / ".claude" / "plugins").mkdir(parents=True, exist_ok=True)
    (home / ".claude" / "plugins" / "installed_plugins.json").write_text(json.dumps({"version": 2, "plugins": plugins}), encoding="utf-8")
    (home / ".claude" / "settings.json").write_text(json.dumps({"enabledPlugins": {f"atlas-compound@{k}": v for k, v in enabled.items()}}),
                                                    encoding="utf-8")


def test_copies(tmp: Path):
    """Every copy an agent runs writes the event: no copy steps aside for another, whatever the
    agents' records say (Claude Code runs one copy's hooks per plugin name, by load order, not
    by version). The lists of copies are for setup's report."""
    import log_copies as lc
    root = tmp / "copies"
    copies = make_copies(root, {"old": "1.0.0", "new": "1.2.0", "twin": "1.2.0", "dev": "1.10.0"})
    home = tmp / "copies-home"
    project = tmp / "copies-proj"
    (project / "sub").mkdir(parents=True)
    event = {"hook_event_name": "PostToolUse", "session_id": "copies", "cwd": str(project / "sub"), "tool_name": "Bash",
             "tool_use_id": "t1", "tool_input": {"command": "echo hi"}}
    check([lc.version_key(v) < lc.version_key(w) for v, w in (("1.0.0", "1.2.0"), ("1.9.0", "1.10.0"), ("1.0", "1.0.0"),
                                                               ("1.0.0-rc1", "1.0.0-rc2"), ("2.0.0", "10.0.0"))], [True] * 5,
          "versions compare part by part, numbers by value")
    check(hasattr(lc, "steps_aside"), False, "no copy ever steps aside: there is no election")
    old_env = {k: os.environ.get(k) for k in ("HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_PROJECT_DIR", "CODEX_HOME")}
    try:
        os.environ.update(HOME=str(home), CLAUDE_PROJECT_DIR=str(project))
        for k in ("CLAUDE_CONFIG_DIR", "CODEX_HOME"):
            os.environ.pop(k, None)
        listed = lambda: sorted(v for v, _ in lc.claude_copies(event))
        check(listed(), [], "claude: no record, no copy listed")
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": True})
        check(listed(), ["1.0.0", "1.2.0"], "claude: two enabled copies listed")
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": False})
        check(listed(), ["1.0.0"], "claude: a copy that is not enabled is not listed")
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": True},
                      {"new": {"scope": "project", "projectPath": str(tmp / "elsewhere")}})
        check(listed(), ["1.0.0"], "claude: a project install of another project is not listed")
        (project / ".claude").mkdir()
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": True})
        (project / ".claude" / "settings.json").write_text(json.dumps({"enabledPlugins": {"atlas-compound@new": False}}))
        check(listed(), ["1.0.0"], "claude: the project's settings switch a copy off, from a subfolder")
        (project / ".claude" / "settings.local.json").write_text(json.dumps({"enabledPlugins": {"atlas-compound@new": True}}))
        check(listed(), ["1.0.0", "1.2.0"], "claude: settings.local.json comes last and switches it on again")
        for name in ("settings.json", "settings.local.json"):
            (project / ".claude" / name).unlink()
        claude_record(home, {"old": copies["old"], "new": ("1.2.0", tmp / "copies" / "gone")}, {"old": True, "new": True})
        check(listed(), ["1.0.0"], "claude: a record whose folder is gone is no copy")
        claude_record(home, {"old": copies["old"], "new": ("0.1.0", copies["new"][1])}, {"old": True, "new": True})
        check(listed(), ["1.0.0", "1.2.0"], "claude: a copy's version is the one its folder's manifest says, not the record's")
        (home / ".claude" / "plugins" / "installed_plugins.json").write_text("{not json")
        check(listed(), [], "claude: an unreadable record lists nothing")
        # Codex: TOML read as TOML for setup's list (quoted keys, literal strings, dotted keys).
        codex = home / ".codex"
        for market, name in (("m1", "old"), ("m2", "new"), ("m3", "dev")):
            shutil.copytree(copies[name][1], codex / "plugins" / "cache" / market / "atlas-compound" / copies[name][0])
        (codex / "config.toml").write_text('model = "x"\nplugins."atlas-compound@m3".enabled = false\n'
                                          '[plugins.\'atlas-compound@m1\']\nenabled = true\n\n'
                                          '[plugins . "atlas-compound@m2" ]  # newer\n  enabled = true\n[other]\nenabled = false\n')
        check(sorted(v for v, _ in lc.codex_copies({})), ["1.0.0", "1.2.0"], "codex: the list reads the config as TOML: two enabled marketplaces, one switched off")
        (codex / "config.toml").write_text("[plugins\n")
        check(lc.codex_copies({}), [], "codex: a config that is not TOML lists nothing")
        work = tmp / "agy-work"
        shutil.copytree(copies["new"][1], home / ".gemini" / "config" / "plugins" / "atlas-compound")
        shutil.copytree(copies["old"][1], work / ".agents" / "plugins" / "atlas-compound")
        agy = {"conversationId": "c", "hookEventName": "PostToolUse", "cwd": str(work), "workspacePaths": [str(work)]}
        check(len(lc.agy_copies(agy)), 2, "antigravity: the list shows both copies")
    finally:
        for k, v in old_env.items():
            os.environ.pop(k, None) if v is None else os.environ.update({k: v})
    # The whole hook: two enabled copies in Claude Code's records, older and newer, each run on one
    # event as Claude Code runs a hook (CLAUDE_PROJECT_DIR set): each writes. Claude Code runs one of them.
    for pair in (("old", "new"), ("new", "twin")):
        box = Box(tmp, f"copies-{'-'.join(pair)}")
        claude_record(box.root / "home", {k: copies[k] for k in pair}, {k: True for k in pair})
        for name in pair:
            before = len(records(box.data))
            done = subprocess.run(["sh", str(copies[name][1] / "scripts" / "log-hook.sh")], input=json.dumps(event).encode(),
                                  env=box.env(CLAUDE_PROJECT_DIR=str(project)), capture_output=True, timeout=30, cwd="/")
            check((done.returncode, done.stdout, done.stderr, len(records(box.data)) - before), (0, b"", b"", 1),
                  f"two enabled copies ({' and '.join(pair)}): the {name} copy, run, writes the event")


def test_delivery(tmp: Path):
    """The write itself, the native half's exit status, Antigravity's answer, the build script and
    setup's check after `log on`."""
    import io as _io
    month = time.strftime("%Y-%m", time.gmtime())
    event = {"hook_event_name": "UserPromptSubmit", "session_id": "deliver", "cwd": "/w", "prompt": "hi"}
    # The write holds the flock, taken first.
    folder = tmp / "deliver-lock"
    folder.mkdir()
    seen = []
    real_flock, real_write = log_hook.fcntl.flock, os.write
    log_hook.fcntl.flock = lambda fd, op: (seen.append(("flock", op)), real_flock(fd, op))[1]
    os.write = lambda *a: (seen.append(("write",)), real_write(*a))[1]
    try:
        log_hook.append(str(folder / "a.jsonl"), b"{}\n")
    finally:
        log_hook.fcntl.flock, os.write = real_flock, real_write
    check(seen, [("flock", log_hook.fcntl.LOCK_EX), ("write",)], "append: an exclusive flock before the write")
    # The native half: any status but 0 goes on to Python. One that did not read the event leaves
    # it to Python (logged once); one that read it and failed leaves nothing (logged nowhere, no
    # wait); one that wrote it and ended 0 is not followed by Python (logged once).
    version = json.loads((HERE.parent / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]
    for label, body, want, started in (("exits 1 unread", "exit 1", 1, True), ("is killed unread", "kill -9 $$", 1, True),
                                      ("reads the event and exits 2", "cat >/dev/null; exit 2", 0, True),
                                      ("exits 0", "cat >/dev/null; exit 0", 0, False)):
        box = Box(tmp, f"deliver-native-{len(label)}-{len(body)}")
        native = box.root / "cache" / "atlas" / "compound" / "hook" / version / "atlas-log-hook"
        native.parent.mkdir(parents=True)
        native.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
        native.chmod(0o700)
        clock = time.monotonic()
        box.sh(event, XDG_CACHE_HOME=str(box.root / "cache"))
        check((len(records(box.data)), box.marker.exists(), time.monotonic() - clock < 10), (want, started, True),
              f"a native build that {label}: {want} line, Python {'started' if started else 'not started'}, no wait")
    # Antigravity: `{}` on stdout whatever happens, the line logged; nothing printed for the others.
    agy_event = {"conversationId": "c-deliver", "hookEventName": "PostToolUse", "cwd": "/w",
                 "toolCall": {"name": "run_command", "args": {"CommandLine": "ls"}}}
    for label, log in (("on", "1"), ("off", "0")):
        box = Box(tmp, f"deliver-agy-{label}", log=log)
        done = subprocess.run(["sh", str(HOOK), "antigravity"], input=json.dumps(agy_event).encode(), env=box.env(),
                              capture_output=True, timeout=30, cwd="/")
        check((done.returncode, done.stdout, done.stderr, len(records(box.data))), (0, b"{}\n", b"", 1 if log == "1" else 0),
              f"antigravity, log {label}: `{{}}` on stdout, nothing on stderr")
    # build-hook.sh: --check tells a build of these sources from a stale one and from none; a
    # build removes the build folder and keeps other versions' binaries.
    fake = tmp / "deliver-cargo"
    fake.mkdir()
    (fake / "cargo").write_text(
        "#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = --target-dir ] && target=$2; shift; done\n"
        "mkdir -p \"$target/release/deps\"\nprintf '#!/bin/sh\\nexit 0\\n' > \"$target/release/atlas-log-hook\"\n"
        "chmod 755 \"$target/release/atlas-log-hook\"\n", encoding="utf-8")
    (fake / "cargo").chmod(0o755)
    cache = tmp / "deliver-cache"
    hooks = cache / "atlas" / "compound" / "hook"
    env = {"PATH": f"{fake}:/usr/bin:/bin", "HOME": str(tmp / "deliver-home"), "XDG_CACHE_HOME": str(cache)}
    build = lambda *args: subprocess.run(["sh", str(HERE / "build-hook.sh"), *args], env=env, capture_output=True, text=True, timeout=60)
    check(build("--check").stdout, "NATIVE NONE\n", "build-hook.sh --check: no build yet")
    for path, text in (("0.9.0/atlas-log-hook", "old"), ("build/release/deps/junk", "x"), ("not-ours/keep", "x")):
        (hooks / path).parent.mkdir(parents=True, exist_ok=True)
        (hooks / path).write_text(text, encoding="utf-8")
    done = build()
    check((done.returncode, done.stdout.strip()), (0, str(hooks / version / "atlas-log-hook")), "build-hook.sh builds and prints the path")
    check(sorted(str(p.relative_to(hooks)) for p in hooks.rglob("*") if p.is_file()),
          sorted(["0.9.0/atlas-log-hook", f"{version}/atlas-log-hook", f"{version}/sources.cksum", "not-ours/keep"]),
          "a build removes the build folder, and keeps another version's binary")
    check(build("--check").stdout, f"NATIVE OK {hooks / version / 'atlas-log-hook'}\n", "build-hook.sh --check: built from these sources")
    (hooks / version / "sources.cksum").write_text("0 0 scripts/log_hook.py\n", encoding="utf-8")
    check(build("--check").stdout, f"NATIVE STALE {hooks / version / 'atlas-log-hook'}\n", "build-hook.sh --check: a build of other sources")
    done = build("--keep-build")
    check((done.returncode, (hooks / "build" / "release" / "atlas-log-hook").is_file()), (0, True), "--keep-build leaves the build folder")
    # Setup's check after `log on`: one made-up event through the hook, its file removed after.
    for label, line, log, want in (("an interpreter recorded", None, "1", "LOGGED (native build: NONE)"),
                                   ("no interpreter, no build", "", "1", "NOT LOGGED: no ATLAS_COMPOUND_PYTHON"),
                                   ("the log off", None, "0", "NOT LOGGED: the log is off")):
        box = Box(tmp, f"deliver-check-{len(label)}", log=log)
        if line is not None:
            box.cfg.write_text(f"ATLAS_COMPOUND_LOG={log}\nATLAS_COMPOUND_DATA={box.data}\n{line}", encoding="utf-8")
        done = subprocess.run([sys.executable, "-I", str(HERE / "check_hook.py"), str(box.cfg)], env=box.env(),
                              capture_output=True, text=True, timeout=60, cwd="/")
        check((done.returncode, done.stdout.startswith(want), done.stderr, records(box.data)), (0 if want.startswith("LOGGED") else 1, True, "", []),
              f"check_hook.py, {label}: {want}, and no line left behind ({done.stdout.strip()})")
    # A native build that logs while the recorded interpreter is gone: LOGGED, with a note that after a plugin
    # update (a stale build) nothing would be logged. The stand-in build runs this Python's hook.
    box = Box(tmp, "deliver-check-native")
    box.cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_DATA={box.data}\nATLAS_COMPOUND_PYTHON={box.root / 'gone' / 'python3.13'}\n", encoding="utf-8")
    stand_in = box.root / "stand-in"
    stand_in.write_text(f"#!/bin/sh\n[ \"$1\" = /nonexistent/atlas.env ] && exit 0\nexec '{sys.executable}' -I -S '{HERE / 'log_hook.py'}' \"$1\"\n", encoding="utf-8")
    (fake / "cargo").write_text("#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = --target-dir ] && target=$2; shift; done\n"
                                f"mkdir -p \"$target/release\"\ncp '{stand_in}' \"$target/release/atlas-log-hook\"\n", encoding="utf-8")
    subprocess.run(["sh", str(HERE / "build-hook.sh")], env=dict(env, XDG_CACHE_HOME=str(box.root / "cache")), capture_output=True, check=True, timeout=60)
    done = subprocess.run([sys.executable, "-I", str(HERE / "check_hook.py"), str(box.cfg)], env=box.env(), capture_output=True, text=True, timeout=60, cwd="/")
    check((done.returncode, done.stdout.startswith("LOGGED (native build: OK); ATLAS_COMPOUND_PYTHON: there is no such file"), records(box.data)),
          (0, True, []), f"check_hook.py, a native build and the recorded Python gone: LOGGED, with the note ({done.stdout.strip()})")


def test_instructions(tmp: Path):
    """The instruction files each agent loads at a session's start: kind, path, size and hash, never a word of them."""
    import hashlib
    import log_instructions as li
    home, repo = tmp / "instr-home", tmp / "instr" / "repo"
    sub = repo / "sub"
    files = {home / ".claude" / "CLAUDE.md": "user rules " + NEVER["file"], home / ".claude" / "rules" / "a.md": "rule a",
             home / ".claude" / "rules" / "deep" / "b.md": "rule b", home / ".claude" / "rules" / "later.md": "---\npaths: src/**\n---\nlater",
             repo / "CLAUDE.md": "project " + NEVER["file"], sub / "CLAUDE.local.md": "local", repo / ".claude" / "rules" / "r.md": "---\nname: r\n---\nr",
             repo / "AGENTS.md": "agents root", sub / "AGENTS.md": "agents sub", sub / "AGENTS.override.md": "override sub",
             home / ".codex" / "AGENTS.override.md": "codex user override", home / ".codex" / "AGENTS.md": "codex user",
             home / ".gemini" / "config" / "rules" / "g.md": "gemini rule", repo / ".agents" / "rules" / "y.md": "agy rule",
             repo / ".grok" / "rules" / "k.md": "grok rule", repo / ".cursor" / "rules" / "c.md": "cursor rule"}
    for path, text in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    (repo / ".git").mkdir()
    (home / ".gemini" / "GEMINI.md").symlink_to(home / ".claude" / "CLAUDE.md")
    memory = home / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(repo)) / "memory" / "MEMORY.md"
    memory.parent.mkdir(parents=True)
    memory.write_text("- [x](x.md) one memory", encoding="utf-8")
    side = tmp / "instr" / "side"
    side.mkdir()
    (side / ".git").write_text(f"gitdir: {repo}/.git/worktrees/side\n", encoding="utf-8")
    sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()[:16]
    old_home = os.environ.get("HOME")
    os.environ["HOME"] = str(home)
    try:
        listed = lambda agent, cwd: [(e["kind"], e["path"]) for e in li.found(agent, str(cwd)) if e["kind"] != "managed"]
        check(listed("claude", sub), [("user", "~/.claude/CLAUDE.md"), ("user-rule", "~/.claude/rules/a.md"), ("user-rule", "~/.claude/rules/deep/b.md"),
                                      ("project", "CLAUDE.md"), ("project-local", "sub/CLAUDE.local.md"), ("rule", ".claude/rules/r.md"),
                                      ("memory", f"~/.claude/projects/{memory.parent.parent.name}/memory/MEMORY.md")],
              "claude: user file and rules, the tree's CLAUDE.md files, project rules, the auto memory; a rule with paths: is not loaded at start")
        check(listed("claude", side)[-1:], [("memory", f"~/.claude/projects/{memory.parent.parent.name}/memory/MEMORY.md")],
              "claude: a linked worktree shares its main checkout's auto memory")
        entry = next(e for e in li.found("claude", str(sub)) if e["path"] == "CLAUDE.md")
        check(entry, {"kind": "project", "path": "CLAUDE.md", "bytes": (repo / "CLAUDE.md").stat().st_size, "sha": sha(repo / "CLAUDE.md")},
              "an entry is its kind, path, size and the start of its SHA-256")
        check(listed("codex", sub), [("user", "~/.codex/AGENTS.override.md"), ("project", "AGENTS.md"), ("project", "sub/AGENTS.override.md")],
              "codex: the user's override, then one file per folder from the root down, the override first")
        check(listed("grok", sub), [("project", "AGENTS.md"), ("project", "CLAUDE.md"), ("rule", ".grok/rules/k.md"), ("project", "sub/AGENTS.md"),
                                    ("project-local", "sub/CLAUDE.local.md"), ("rule", ".claude/rules/r.md"), ("rule", ".cursor/rules/c.md")],
              "grok: its names in each folder from the root down, and the root's rules folders")
        gemini = [e for e in li.found("antigravity", str(sub))]
        check([(e["kind"], e["path"]) for e in gemini], [("user", "~/.gemini/GEMINI.md"), ("user-rule", "~/.gemini/config/rules/g.md"),
                                                          ("project", "sub/AGENTS.md"), ("project", "AGENTS.md"), ("rule", ".agents/rules/y.md")],
              "antigravity: the user's files and rules, then the workspace's from its folder up to the root")
        check(gemini[0]["sha"], sha(home / ".claude" / "CLAUDE.md"), "a link is followed: the bytes hashed are the ones it leads to")
        (home / "key").write_text("not instructions", encoding="utf-8")
        (home / ".gemini" / "AGENTS.md").symlink_to(home / "key")
        check(li.found("antigravity", str(sub))[0], {"kind": "user", "path": "~/.gemini/AGENTS.md"},
              "a link to a file that is not a .md file: its kind and path only, no size and no hash of what it leads to")
        # A link is followed within the folder that holds it (the checkout, else the session's folder, or the home
        # folder); a link out of it is its kind and path only.
        outside = [tmp / "instr" / "outside-1.md", tmp / "instr" / "outside-2.md"]
        for path in outside:
            path.write_text(f"shared text {path.name}", encoding="utf-8")
        (home / ".gemini" / "AGENTS.md").unlink()
        (home / ".gemini" / "AGENTS.md").symlink_to(outside[0])
        (sub / "AGENTS.md").rename(sub / "agents-sub.md")
        (sub / "AGENTS.md").symlink_to(outside[1])
        (repo / "AGENTS.md").rename(repo / "agents-root.md")
        (repo / "AGENTS.md").symlink_to("agents-root.md")
        entries = {e["path"]: e for e in li.found("antigravity", str(sub))}
        check((entries["~/.gemini/AGENTS.md"], entries["sub/AGENTS.md"], entries["AGENTS.md"].get("sha")),
              ({"kind": "user", "path": "~/.gemini/AGENTS.md"}, {"kind": "project", "path": "sub/AGENTS.md"}, sha(repo / "agents-root.md")),
              "a link out of the home folder or the checkout: its kind and path only; a link within the checkout is followed")
        (repo / ".agents" / "rules").rename(tmp / "instr" / "rules-out")  # a linked folder out of the checkout
        (repo / ".agents" / "rules").symlink_to(tmp / "instr" / "rules-out")
        check({e["path"]: e for e in li.found("antigravity", str(sub))}[".agents/rules/y.md"], {"kind": "rule", "path": ".agents/rules/y.md"},
              "a file in a linked folder out of the checkout: its kind and path only")
        (repo / ".agents" / "rules").unlink()
        (tmp / "instr" / "rules-out").rename(repo / ".agents" / "rules")
        (sub / "AGENTS.md").unlink()
        (sub / "agents-sub.md").rename(sub / "AGENTS.md")
        (repo / "AGENTS.md").unlink()
        (repo / "agents-root.md").rename(repo / "AGENTS.md")
        (home / ".gemini" / "AGENTS.md").unlink()
        (repo / "CLAUDE.md").unlink()
        (sub / "CLAUDE.local.md").unlink()
        check([p for k, p in listed("claude", sub) if k == "project"], ["AGENTS.md", "sub/AGENTS.md"], "claude: AGENTS.md when no CLAUDE.md is there")
        inner = home / "proj"  # a checkout in the home folder: the walk passes ~/.claude/CLAUDE.md, which does not count
        (inner / ".claude").mkdir(parents=True)
        (inner / ".git").mkdir()
        (inner / "AGENTS.md").write_text("inner agents", encoding="utf-8")
        (inner / ".claude" / "AGENTS.md").write_text("inner claude agents", encoding="utf-8")
        check([(k, p) for k, p in listed("claude", inner) if k in ("user", "project")], [("user", "~/.claude/CLAUDE.md"), ("project", "AGENTS.md"),
              ("project", ".claude/AGENTS.md")], "claude: the user's CLAUDE.md does not stop the AGENTS.md fallback, and .claude/AGENTS.md is read too")
        os.mkfifo(repo / "CLAUDE.md")
        started = time.monotonic()
        check(("CLAUDE.md" in [p for _, p in listed("claude", sub)], time.monotonic() - started < 2), (False, True), "a named pipe is skipped, without a wait")
        for i in range(30):
            (repo / ".claude" / "rules" / f"n{i:02}.md").write_text(str(i), encoding="utf-8")
        check(len(li.found("claude", str(sub))), li.FILES, f"at most {li.FILES} files")
        check((li.found("claude", "relative"), li.found("nobody", str(sub)), li.found("claude", None)), ([], [], []), "no folder or no agent: nothing")
        wide = home / "wide"  # 156 folders below a rules folder: the walk lists a few of them, not all
        for a in range(5):
            for b in range(5):
                for c in range(5):
                    (wide / ".claude" / "rules" / f"a{a}" / f"b{b}" / f"c{c}").mkdir(parents=True)
        (wide / ".git").mkdir()
        listed_dirs, real_listdir = [], os.listdir
        try:
            os.listdir = lambda path: listed_dirs.append(path) or real_listdir(path)
            li.found("claude", str(wide))
        finally:
            os.listdir = real_listdir
        check(len([d for d in listed_dirs if str(d).startswith(str(wide))]) <= li.FOLDERS, True,
              f"a rules folder's walk lists at most {li.FOLDERS} folders")
        box = Box(tmp, "instr-hook")
        box.sh({"hook_event_name": "SessionStart", "session_id": "instr", "cwd": str(sub), "source": "startup"}, HOME=str(home))
        record = records(box.data)[0]
        check((len(record.get("instructions", [])), NEVER["file"] in json.dumps(record), "user rules" in json.dumps(record)), (li.FILES, False, False),
              "through the hook: the session start holds the list, never the text")
        long = repo / ".claude" / "rules" / ("a" + "x" * 199)  # sorts before the others
        long.mkdir()
        for i in range(16):
            (long / f"{'y' * 60}{i:02}.md").write_text("z", encoding="utf-8")
        record = rec.build({"hook_event_name": "SessionStart", "session_id": "s", "cwd": str(sub)}, "box-a", now=0)
        saved, rec.LINE_MAX = rec.LINE_MAX, len(rec.encode(record)) - 1
        try:
            line = rec.encode(record)
            check((len(line) <= rec.LINE_MAX, "instructions" in json.loads(line), json.loads(line).get("cut")), (True, False, True),
                  "a list too long for one line is dropped, and the record says it was cut")
        finally:
            rec.LINE_MAX = saved
    finally:
        os.environ["HOME"] = old_home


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


# Where each field of a record may come from, as paths into the event: a piece of what the
# event carried that the log may not hold (a prompt, a reply, output, content) is allowed in a
# field only when the field's own source holds it too. A field not listed has no source at all.
SOURCES = {
    "cwd": ("cwd",), "repo": ("cwd",), "session": ("session_id", "sessionId"),
    "agent_id": ("agent_id", "subagentId", "session_id"), "agent_type": ("agent_type", "subagentType"),
    "tool_use_id": ("tool_use_id",), "tool": ("tool_name",), "source": ("source",), "reason": ("reason",), "model": ("model",),
    "skill": ("tool_input.skill",), "sub_id": ("tool_response.agentId", "tool_response.subagent_id"),
    "subagent_type": ("tool_input.subagent_type", "tool_response.subagent_type", "tool_response.agentType"),
    "sub_model": ("tool_response.resolvedModel",), "command": ("prompt:word",),
    "args.programs": ("tool_input.command", "tool_input.cmd"),
    "args.path": ("tool_input.file_path", "tool_input.path", "tool_input.target_file", "tool_input.notebook_path", "tool_input.command",
                  "tool_input.cmd"),
    "args.paths": ("tool_input.command:headers",), "args.host": ("tool_input.url",), "args.keys{}": ("tool_input:keys",),
    "lookup.tool": ("tool_name", "tool_input.command", "tool_input.cmd"),
    "lookup.query": ("tool_input.command", "tool_input.cmd", "tool_input.pattern"),
    "lookup.paths": ("tool_input.command", "tool_input.cmd", "tool_input.file_path", "tool_input.target_file", "tool_input.path"),
}


def test_statusline(tmp: Path):
    """The status line: the context share and the short session id, from what Claude Code sends."""
    line = HERE / "statusline.sh"
    config = tmp / "statusline.env"  # it runs on the interpreter setup recorded, through the tools' launcher
    config.write_text(f"ATLAS_COMPOUND_PYTHON={sys.executable}\n", encoding="utf-8")
    show = lambda data, cwd=tmp: subprocess.run([str(line)], input=data if isinstance(data, str) else json.dumps(data), capture_output=True,
                                                text=True, cwd=cwd, timeout=60,
                                                env=dict(os.environ, UV_PYTHON="/nowhere/python", ATLAS_CONFIG=str(config))).stdout
    window = lambda used: {"context_window_size": 200000, "current_usage": {"input_tokens": used, "cache_read_input_tokens": 1000,
                                                                            "cache_creation_input_tokens": None}}
    check(os.access(line, os.X_OK), True, "statusline.sh can be run as it is")
    check([show({"session_id": "1a2b3c4d-0000", "context_window": window(19000)}), show({"session_id": "x", "context_window": window(89000)}),
           show({"context_window": window(149000)}), show({"session_id": "ab\x1b[31mcd", "context_window": None}),
           show("not json"), show("")],
          ["10% context | session 1a2b3c4d", "\033[38;5;208m45% context\033[0m | session x", "\033[31m75% context\033[0m",
           "session ab31mc", "", ""], "status line: share of the window, colored from 40% and 70%, a short id; nothing on bad input")
    (tmp / "sl-cwd").mkdir()
    (tmp / "sl-cwd" / "json.py").write_text("raise SystemExit('planted')\n")
    check(show({"session_id": "ab"}, tmp / "sl-cwd"), "session ab", "status line: nothing from the working folder is run")


def main(argv: list):
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG", "ATLAS_BRAIN_PATH", "ATLAS_CONFIG"):
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), XDG_CACHE_HOME=str(tmp / "cache"),
                          ATLAS_CONFIG=str(tmp / "none.env"))
        (tmp / "home").mkdir()
        test_redaction()
        test_shell_words()
        test_places()
        test_antigravity_turns()
        test_units(tmp)
        test_records(tmp)
        test_off(tmp)
        test_where(tmp)
        test_lookups(tmp)
        test_caps(tmp)
        test_launch(tmp)
        test_fields(tmp)
        test_files(tmp)
        test_malformed(tmp)
        test_concurrency(tmp)
        test_copies(tmp)
        test_delivery(tmp)
        test_instructions(tmp)
        test_machines(tmp)
        test_statusline(tmp)
        test_privacy(tmp)
        check(files_under(tmp / "home"), set(), "nothing was written to the home folder")
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main(sys.argv[1:])
