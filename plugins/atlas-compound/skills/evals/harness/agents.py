"""Translate each CLI's stream into calls in start order, keeping result text for scoring."""
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
from itertools import zip_longest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

AGENTS = ("claude", "codex", "grok", "antigravity")
# These load a plugin's skills and nothing else of it. Antigravity may also load the plugin from its
# workspace `.agents/plugins` folder, but its stream lists no plugins: a read of SKILL.md is the evidence.
SKILLS_ONLY = ("codex", "grok", "antigravity")
CODEX_TALK = ("agent_message", "reasoning", "error", "todo_list")  # stream items that are no tool call
SHELL = ("bash", "command_execution", "run_terminal_command", "run_command")
READ_TOOLS = ("read", "read_file", "view_file")
# The first harness named the Claude Code agent after its model; `agy` is Antigravity's CLI.
ALIASES = {"opus": "claude", "agy": "antigravity"}
DEFAULT_MODEL = {"claude": "opus"}
EXIT_CODE = re.compile(r"\ACommand exited with code (-?\d+)\b")  # how Antigravity's run_command output starts
HARNESS = "atlas-compound-evals/2"
# The statuses a trial's marker may end with. Resume and scoring read the same list: a marker with
# any other status is pending, never a result.
TERMINAL = ("ok", "error", "timeout", "quota", "skipped")
# No trial, smoke check, judge or native eval sends anything to a telemetry collector: these switches
# of Claude Code (with every OTEL_* variable, which Codex and Grok read too) never reach an agent,
# and Claude Code's run settings set them off, since your own settings file could turn them on.
# Antigravity is the exception: it runs on your own home and settings, and the harness only keeps
# these variables from it. What it sends on its own is not known (reference/harness.md).
TELEMETRY = ("CLAUDE_CODE_ENABLE_TELEMETRY", "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA", "ENABLE_ENHANCED_TELEMETRY_BETA",
             "ENABLE_BETA_TRACING_DETAILED", "BETA_TRACING_ENDPOINT")
TELEMETRY_OFF = {**{k: "0" for k in TELEMETRY[:-1]}, "BETA_TRACING_ENDPOINT": "",
                 **{f"OTEL_{s}_EXPORTER": "none" for s in ("METRICS", "LOGS", "TRACES")},
                 **{f"OTEL_LOG_{s}": "0" for s in ("USER_PROMPTS", "ASSISTANT_RESPONSES", "TOOL_DETAILS", "TOOL_CONTENT",
                                                  "RAW_API_BODIES")}}


def canonical(agent):
    return ALIASES.get(agent, agent)


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def agent_env(config, extra=None):
    """What an agent under test inherits: your environment without any Atlas key (they would name
    your folders or log the run) and without the variables that point git at another repository,
    plus the run's own config file and the variables the suite states, less any telemetry switch."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("ATLAS_") and k not in cc.GIT_PLACE}
    env["ATLAS_CONFIG"] = str(config)
    env.update(extra or {})
    for key in [k for k in env if k.startswith(("OTEL_", "ANT_OTEL_")) or k in TELEMETRY]:
        del env[key]  # the suite's own variables included
    return env


# What a judge inherits of your environment: where it finds its sign-in and the network, nothing
# that changes where the evidence goes (ANTHROPIC_BASE_URL, OPENAI_BASE_URL, a cloud provider
# switch) or what the judge reads besides it.
JUDGE_ENV = ("HOME", "USER", "LOGNAME", "PATH", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ",
             "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR", "CLAUDE_CONFIG_DIR",
             "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
             "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS")


def judge_env(config):
    """The judges' environment: JUDGE_ENV from yours and the run's own empty config, no other variable."""
    env = {k: v for k, v in os.environ.items() if k in JUDGE_ENV}
    env["ATLAS_CONFIG"] = str(config)
    return env


def claude_settings(ids):
    """Settings for one Claude run: every installed id of the plugin under test, and any other
    plugin the run must not load, switched off; no memory carried from one trial to the next; telemetry
    off (these settings outrank your own settings file, not managed settings: run.claude_pinned)."""
    return json.dumps({"enabledPlugins": {i: False for i in ids}, "autoMemoryEnabled": False, "env": TELEMETRY_OFF},
                      separators=(",", ":"))


def isolation(agent, record, plugin, folder, off):
    """What the CLI itself says about the plugins it loaded (Claude Code lists them, with their
    folders, in its first stream event): True when the plugin under test comes from the version's
    folder and from nowhere else, False when another copy or a switched-off plugin is loaded,
    None when the stream does not say."""
    listed = record.get("plugins")
    if canonical(agent) != "claude" or listed is None:
        return None
    if any(p.get("source") in off for p in listed):
        return False
    own = [p for p in listed if p.get("name") == plugin]
    if folder is None:
        return not own
    return len(own) == 1 and Path(str(own[0].get("path"))).resolve() == Path(folder).resolve()


def command(agent, prompt, cwd, plugin_dir=None, workspace=None, model=None, settings="{}"):
    agent = canonical(agent)
    if agent == "claude":
        argv = ["claude", "-p", prompt, "--model", model or DEFAULT_MODEL["claude"]]
        if plugin_dir:
            argv += ["--plugin-dir", str(plugin_dir)]
        argv += ["--settings", settings]
        if workspace:
            argv += ["--add-dir", str(workspace)]
        return argv + ["--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions",
                       "--no-session-persistence"]
    if agent == "codex":
        return ["codex", "exec", "--json", "-s", "danger-full-access", "--skip-git-repo-check",
                *(["-m", model] if model else []), prompt]
    if agent == "grok":
        return ["grok", "-p", prompt, "--output-format", "streaming-json", "--always-approve", "--no-memory",
                *(["-m", model] if model else []), "--cwd", str(cwd)]
    if agent == "antigravity":
        # Its default mode, request-review: `--mode auto` is not open to every account, and `--mode`
        # takes no `request-review`. With stdin closed, simple commands run without asking. The
        # workspace is the working folder (workspace_copies).
        return ["agy", "-p", prompt, "--output-format", "stream-json", *(["--model", model] if model else [])]
    raise ValueError(f"Unknown agent {agent}")


def unwrap(cmd):
    try:
        parts = shlex.split(cmd)
    except ValueError:
        return cmd
    # Codex wraps a command as `<shell> -lc '...'` or `<shell> -c '...'`.
    if len(parts) == 3 and Path(parts[0]).name in ("bash", "zsh", "sh") and parts[1] in ("-c", "-lc"):
        return parts[2]
    return cmd


def content(value):
    if isinstance(value, list):
        return "\n".join(content(part) for part in value)
    if isinstance(value, dict):
        return content(value.get("text", value.get("content", "")))
    return value if isinstance(value, str) else ""


def parse(agent, jsonl_path, times_path):
    agent = canonical(agent)
    record = dict(agent=agent, answer="", calls=[], usage={}, cost_usd=None, session_ok=False, model=None,
                  plugins=None)
    by_id = {}
    results = {}
    state = {}

    def start(key, tool, args, t):
        if key in by_id:
            return
        value = unwrap(args["command"]) if isinstance(args, dict) and "command" in args else (
            json.dumps(args, ensure_ascii=False, separators=(",", ":")))
        call = dict(i=len(by_id) + 1, t=t, t_end=None, tool=tool, input=value, output="", error=False, done=False)
        by_id[key] = call
        record["calls"].append(call)

    times = Path(times_path)
    offsets = times.read_text().splitlines() if times.exists() else []
    with Path(jsonl_path).open(errors="replace") as stream:
        for line, stamp in zip_longest(stream, offsets):
            try:
                event = json.loads(line or "")
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            t = float(stamp) if stamp else None
            kind = event.get("type")
            if isinstance(event.get("model"), str) and not record["model"]:
                record["model"] = event["model"]
            if agent == "claude":
                if kind == "system" and event.get("subtype") == "init" and isinstance(event.get("plugins"), list):
                    # Claude Code names every plugin it loaded and the folder it came from.
                    record["plugins"] = [dict(name=p.get("name"), path=p.get("path"), source=p.get("source"))
                                         for p in event["plugins"] if isinstance(p, dict)]
                message = event.get("message")
                for block in message.get("content", []) if isinstance(message, dict) else []:
                    if not isinstance(block, dict):
                        continue
                    if block.get("type") == "tool_use":
                        start(block["id"], block["name"], block.get("input", {}), t)
                    if block.get("type") == "tool_result":
                        results[block["tool_use_id"]] = dict(output=content(block.get("content"))[:20000],
                                                             error=bool(block.get("is_error")), t_end=t, done=True)
                if kind == "result":
                    record.update(answer=event.get("result", ""), cost_usd=event.get("total_cost_usd"),
                                  usage=event.get("usage", {}), session_ok=not event.get("is_error"))
            elif agent == "codex":
                item = event.get("item", {})
                what = item.get("type")
                if what == "command_execution" and kind in ("item.started", "item.completed"):
                    key = item["id"]
                    start(key, "command_execution", {"command": item.get("command", "")}, t)
                    if kind == "item.completed":
                        code = item.get("exit_code")
                        results[key] = dict(output=(item.get("aggregated_output") or "")[:20000],
                                            exit_code=code, error=code not in (0, 1), t_end=t, done=True)
                elif what not in (None, *CODEX_TALK) and kind in ("item.started", "item.completed"):
                    # Every other tool Codex uses (file_change, mcp_tool_call, web_search...) is a call too.
                    key = item["id"]
                    start(key, what, {k: v for k, v in item.items() if k not in ("id", "type", "status")}, t)
                    if kind == "item.completed":
                        results[key] = dict(output="", error=item.get("status") == "failed", t_end=t, done=True)
                if kind == "item.completed" and item.get("type") == "agent_message":
                    record["answer"] = item["text"]
                if kind == "turn.completed":
                    record.update(usage=event.get("usage", {}), session_ok=True)
            elif agent == "grok":
                if kind in ("tool_call", "tool_call_update"):
                    record["answer"] = ""
                    key = event["toolCallId"]
                    if kind == "tool_call":
                        start(key, event.get("toolName") or event.get("title", ""), event.get("rawInput", {}), t)
                    elif results.get(key, {}).get("done"):
                        continue  # nothing after its final status changes a call
                    else:
                        result = event.get("rawOutput")
                        raw = result.get("stdout") if isinstance(result, dict) else result
                        if isinstance(raw, list):
                            raw = bytes(raw).decode(errors="replace")
                        output = content(raw) or content(event.get("content"))
                        if output or event.get("status") in ("completed", "failed"):
                            previous = results.get(key, {})
                            # Output may arrive before the end: only a final status completes the call.
                            results[key] = dict(output=(output or previous.get("output", ""))[:20000],
                                                error=event.get("status") == "failed", t_end=t,
                                                done=previous.get("done", False) or event.get("status") in ("completed", "failed"))
                            if event.get("status") in ("completed", "failed") and by_id.get(key, {}).get("tool", "").lower() in SHELL:
                                # A shell's exit code counts only with its final status (an update in progress says 0).
                                # Kept like Codex's: 1 is no error, but no read either; none at all is an error.
                                code = result.get("exit_code") if isinstance(result, dict) else None
                                results[key].update(exit_code=code, error=results[key]["error"] or code not in (0, 1))
                if kind == "text":
                    record["answer"] += event.get("data", "")
                if kind == "usage":
                    for name, value in event.get("usage", {}).items():
                        if isinstance(value, (int, float)):
                            record["usage"][name] = record["usage"].get(name, 0) + value
                if kind == "end":
                    record["session_ok"] = event.get("stopReason") == "end_turn"
            elif agent == "antigravity":
                antigravity_event(event, t, state, record, start, results)
            else:
                raise ValueError(f"Unknown agent {agent}")
    for key, result in results.items():
        if key in by_id:
            by_id[key].update(result)
    return record


def antigravity_event(event, t, state, record, start, results):
    """One line of `agy --output-format stream-json`: `init` names the conversation and the model,
    each `step_update` is a step of the agent's turn (a tool call, or text in `text_delta`) and
    `result` ends the session. A step is keyed by its conversation and index, so a subagent's steps
    never merge with the main ones; only the main conversation's text is the answer."""
    kind = event.get("event")
    if kind == "init":
        init = event.get("init") if isinstance(event.get("init"), dict) else {}
        state["root"] = event.get("conversation_id")
        if isinstance(init.get("model"), str):
            record["model"] = init["model"]
        return
    if kind == "result":
        result = event.get("result") if isinstance(event.get("result"), dict) else {}
        if isinstance(result.get("response"), str):
            record["answer"] = result["response"]
        if isinstance(result.get("usage"), dict):
            record["usage"] = result["usage"]  # the session's total: the sum of its steps' usage
        record["session_ok"] = result.get("status") == "SUCCESS"
        return
    step = event.get("step_update")
    if kind != "step_update" or not isinstance(step, dict):
        return
    main = step.get("conversation_id") in (None, state.get("root"))
    if step.get("state") == "DONE" and isinstance(step.get("usage"), dict):
        for name, value in step["usage"].items():
            if isinstance(value, (int, float)):
                record["usage"][name] = record["usage"].get(name, 0) + value
    if step.get("step_type") == "agent_response" and main and isinstance(step.get("text_delta"), str):
        record["answer"] += step["text_delta"]
    if step.get("step_type") != "tool":
        return
    if main:
        record["answer"] = ""  # only the text after the last tool call is the answer
    info = step.get("tool_info") if isinstance(step.get("tool_info"), dict) else {}
    tool = str(step.get("tool_name") or info.get("name") or "")
    args = info.get("parameters") if isinstance(info.get("parameters"), dict) else {}
    if tool.lower() in SHELL and isinstance(args.get("CommandLine"), str):
        args = {"command": args["CommandLine"]}
    key = (step.get("conversation_id"), step.get("step_index"))
    start(key, tool, args, t)
    if step.get("state") not in ("DONE", "ERROR") or results.get(key, {}).get("done"):
        return
    error = info.get("error") if isinstance(info.get("error"), dict) else None
    output = content(info.get("output")) or (str(error.get("message") or "") if error else "")
    results[key] = dict(output=output[:20000], error=step["state"] == "ERROR" or error is not None, t_end=t, done=True)
    if tool.lower() in SHELL:
        # Kept like Codex's: 1 is no error, but no read either.
        code = EXIT_CODE.match(output)
        results[key]["exit_code"] = int(code[1]) if code else None
        results[key]["error"] |= code is not None and int(code[1]) not in (0, 1)


def evidence(base):
    """(record, files) of a finished trial: its parsed stream, which must show the session reached
    its end, and the listing of its working folder. None when either is missing or unreadable:
    a trial without them has no result, whatever its marker says."""
    try:
        record, files = load_json(artifact(base, ".record.json")), load_json(artifact(base, ".files.json"))
    except (OSError, ValueError):
        return None
    sound = (isinstance(record, dict) and isinstance(record.get("answer"), str) and isinstance(record.get("calls"), list)
             and record.get("session_ok") is True and isinstance(files, list))
    return (record, files) if sound else None


def classify(call):
    tool, cmd = call["tool"].lower(), call["input"]
    if tool == "skill" or re.search(r'(?:\bSKILL\.md\b|(?:^|\b)skills/[^"\s]+\.md\b)', cmd):
        return "skill"
    native = {"grep": "grep", "glob": "grep", "grep_search": "grep", "find_by_name": "grep", "list_dir": "list",
              **{name: "read" for name in READ_TOOLS}}
    if tool in native:
        return native[tool]
    if tool not in SHELL:
        return "other"
    cmd = unwrap(cmd).strip()
    if re.search(r"""\bobsidian\b["']?(?:\s+vault=(?:"[^"]*"|'[^']*'|\S+))?\s+(?:search|backlinks|links|tags?|read|files)\b""", cmd, re.I):
        return "obsidian"
    match = re.search(r"""(?:[\w./-]*qmd|\$\{?[\w]+\}?)["']?\s+(query|vsearch|search|get)\b""", cmd, re.I)
    if match:
        return {"search": "qmd_search", "get": "qmd_get"}.get(match[1].lower(), "qmd_query")
    # Match executables at command boundaries so a search term like "cat" stays a search.
    boundary = r"(?:^|[;&|(]\s*|\n\s*)(?:(?:command|env)\s+)?(?:/[\w./-]*/)?"
    if re.search(boundary + r"(?:grep|rg|ag|git\s+grep)\b|\bfind\b[^;&|]*\s-i?name\b", cmd):
        return "grep"
    if re.search(boundary + r"(?:cat|head|tail|less|bat|nl|sed\s+-n)\b", cmd):
        return "read"
    if re.search(boundary + r"(?:ls|tree)\b", cmd):
        return "list"
    return "other"


READ_KEYS = ("file_path", "path", "target_file", "Path", "AbsolutePath", "TargetFile", "file")  # the path argument of a read tool
READ_PROGRAMS = ("cat", "head", "tail", "less", "more", "bat", "nl", "sed")
VALUED = {"head": ("-n", "-c"), "tail": ("-n", "-c"), "sed": ("-l",), "nl": ("-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w")}


def shell_reads(command, ran=False):
    """The files a shell line hands to a program that prints one (cat, head, sed...), as that
    program's own operands: the line is split as the shell splits it, so a comment, an option's
    value, sed's script, a quoted program text of another command, an output redirection's
    target, a here-string and a here-document are no file read. A path after `cd <folder>`
    earlier in the line is taken from there. Only a command that ran counts: none after `||`, and
    one after `&&` only when the line exited 0 or reports no status (`ran`), its list is the line's last and holds no
    `||`. Everything after a here-document's first line is its text."""
    try:
        lexer = shlex.shlex(command, posix=True, punctuation_chars="();<>|&\n")
        lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, "#"  # a line break ends a command
        words = list(lexer)
    except ValueError:
        return []
    found, folder, command_ = [], None, []

    def flush():
        nonlocal folder
        while command_ and re.fullmatch(r"[A-Za-z_]\w*=.*", command_[0]) or command_[:1] in (["command"], ["env"]):
            command_.pop(0)
        if not command_:
            return
        program = Path(command_[0]).name
        if program == "cd" and len(command_) == 2:
            folder = command_[1]
        if program not in READ_PROGRAMS:
            return
        operands, script, skip, after_options = [], program == "sed", None, False
        for i, word in enumerate(command_[1:], 1):
            if skip:
                if skip in ("-e", "-f", "--expression", "--file"):
                    script = False
                skip = None
                continue
            if set(word) <= set("<>&") and set(word) & set("<>"):
                skip = "<" if "<" in word else ">"
                if word in ("<", "<>") and i + 1 < len(command_):
                    operands.append(command_[i + 1])  # a file on the program's input is read too; `<<` and `<<<` read none
                continue
            if word == "--":
                after_options = True
                continue
            if word.startswith("-") and len(word) > 1 and not after_options:
                if program == "sed" and (word in ("-e", "-f", "--expression", "--file") or word.startswith(("--expression=", "--file="))):
                    script = False
                    skip = word if "=" not in word else None
                elif word in VALUED.get(program, ()):
                    skip = word
                continue
            if script:
                script = False  # sed's first operand is its script, when no -e or -f gave one
                continue
            operands.append(word)
        for word in operands:
            path = os.path.expanduser(word)
            found.append(path if path.startswith("/") or not folder else str(Path(os.path.expanduser(folder)) / path))

    # Each command with what stands before it in its list (the commands up to a `;`, a line break
    # or a lone `&`): an `||` before it (it may not have run), an `&&` before it (it ran when the
    # line exited 0, its list is the last one and holds no `||`).
    commands_, either, both, lists, heredoc, guessed = [], False, False, 0, False, set()
    for word in words:
        if word and set(word) <= set("();|&\n"):  # ; && || | & ( ) and line breaks end a command
            commands_.append((command_, either, both, lists))
            command_ = []
            if "||" in word:
                either = True
                guessed.add(lists)  # the line's status no longer says that a command after an `&&` ran
            both = both or "&&" in word
            if set(word) & set(";\n") or "&" in word.replace("&&", ""):
                if heredoc and "\n" in word:
                    break  # the rest is a here-document's text
                either, both, lists = False, False, lists + 1
        else:
            heredoc = heredoc or (word.startswith("<<") and not word.startswith("<<<"))
            command_.append(word)
    else:
        commands_.append((command_, either, both, lists))
    for command_, either, both, at in commands_:
        if not either and (not both or (ran and at == lists and at not in guessed)):
            flush()
    return found


def skill_paths(call, skill):
    """The paths of that skill's SKILL.md that a call reads: the path argument of a read tool, or
    an operand of a shell command that prints a file (shell_reads). A listing or a search of the
    path, a comment or a word inside another command's text reads nothing."""
    tool = call["tool"].lower()
    target = re.compile(r"(?:.*/)?" + re.escape(skill) + r"/SKILL\.md")
    if tool in READ_TOOLS:
        try:
            args = json.loads(call["input"])
        except ValueError:
            return []
        paths = [args.get(key) for key in READ_KEYS] if isinstance(args, dict) else []
    elif tool in SHELL:
        paths = shell_reads(unwrap(call["input"]), call.get("exit_code") in (None, 0))  # None: the agent reports no status (succeeded())
    else:
        return []
    return [p for p in paths if isinstance(p, str) and target.fullmatch(p)]


def loads_skill(call, skill):
    """Whether a call loaded the named skill: the skill tool with that name (alone or after a
    plugin prefix), or a read of that skill's SKILL.md."""
    if call["tool"].lower() == "skill":
        try:
            args = json.loads(call["input"])
        except ValueError:
            return False
        name = str(args.get("skill") or args.get("name") or "") if isinstance(args, dict) else ""
        return name == skill or name.endswith(":" + skill)
    return bool(skill_paths(call, skill))


def succeeded(call):
    """A call that completed without an error. A started call with no result read nothing; a shell
    read that exits 1 found no file (the stream parser keeps exit 1 as "no match")."""
    return call.get("done") is True and not call["error"] and call.get("exit_code") in (None, 0)


# The files a run writes in its results folder, by the names an ignore rule could re-include.
RESULT_FILES = ("report.md", "manifest.json", "progress.log", ".lock", "derived/trials.jsonl", "derived/pairs.jsonl",
                "raw/runs/x.meta.json", "raw/runs/x.record.json", "raw/runs/x.stream.jsonl", "raw/smoke/x.meta.json")


def private_output(path, files=None):
    """Refuse an output folder (`files`: the names written in it) or file (`files` None) where git
    could commit it or a plugin install could copy it: compound_config.ensure_ignored on its folder,
    links followed, and inside a checkout, git's answer for each exact name too, since a rule can
    ignore a folder's probe names and still re-include `report.md`."""
    real = Path(os.path.realpath(path))
    folder, names = (real, files) if files is not None else (real.parent, (real.name,))
    cc.ensure_ignored(folder)
    if not cc.inside_checkout(folder):
        return
    start = folder
    while not start.is_dir() and start != start.parent:
        start = start.parent
    git = ["git", "--no-optional-locks", "-C", str(start)]
    top = subprocess.run([*git, "rev-parse", "--show-toplevel"], capture_output=True, text=True, timeout=20, env=cc.git_env())
    paths = [str(folder / name) for name in names]
    probe = subprocess.run(["git", "--no-optional-locks", "-C", top.stdout.strip() or str(start), "check-ignore", "--", *paths],
                           capture_output=True, text=True, timeout=20, env=cc.git_env())
    missing = sorted(set(paths) - set(probe.stdout.splitlines())) if top.returncode == 0 and probe.returncode in (0, 1) else paths
    if missing:
        raise cc.ConfigError(f"{folder} is inside a git checkout that does not ignore {', '.join(Path(m).name for m in missing)} "
                             "there: add a rule that covers it, or use a folder outside the checkout")


def write_json(path, data):
    """Publish complete JSON so resume never mistakes half a write for completion."""
    path = Path(path)
    # The staging file carries the target's name, so a kill between write and rename leaves a file
    # that the next cleanup can tell apart and remove.
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, prefix=path.name + ".", suffix=".tmp", delete=False) as tmp:
        try:
            json.dump(data, tmp, indent=2, ensure_ascii=False)
            tmp.write("\n")
            tmp.flush()
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def write_text(path, text):
    """Publish a text file by renaming a complete copy into place: a link at `path` is replaced,
    never written through."""
    path = Path(path)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=path.name + ".", suffix=".tmp",
                                     delete=False) as tmp:
        try:
            tmp.write(text)
            tmp.flush()
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def write_jsonl(path, rows):
    path = Path(path)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        try:
            for row in rows:
                tmp.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
            tmp.flush()
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def load_json(path):
    return json.loads(Path(path).read_text())


def artifact(base, suffix):
    return base.parent / (base.name + suffix)
