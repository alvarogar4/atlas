"""One log record from one hook event of Claude Code, Codex, Grok or Antigravity.

build() turns the event a harness sends on stdin into a flat record; encode() makes it one line
of at most LINE_MAX bytes. The schema is in skills/analytics/reference/schema.md.

A record holds what happened and the text that says what it was about: a shell command, a search
pattern, a web query or address, a skill's arguments, a subagent's description, the start of an
error, a prompt. Every such text goes through redact.keep(): credentials replaced, then a cap.
Never kept: tool output, file content, the text of an edit, an environment value, anything from
a transcript but a model id and token counts. A tool this module does not know gets the names of
its input keys and the length of each string value. A path is written from `~` when it is in the
home folder; an id or a name a harness made is kept as sent, cut at ID_MAX; a number only when
it is finite and of a sane size (number).
"""
import json
import os
import re
import shlex
import stat
import time

import log_instructions
import log_lookup as lookup
import redact as red

V = 1
LINE_MAX = 16384   # bytes of one record
COMMAND_MAX = 2000  # every cap counts the mark of a cut
PATH_MAX = 300
TEXT_MAX = 500     # a pattern, a query, an address, a description, an error, a prompt
ID_MAX = 120       # an id or a name
STEM_MAX = 64      # characters of a log file's name, before .jsonl
BIG = 2 ** 53      # the largest number kept
TAIL = 256 * 1024  # bytes read from the end of a transcript at session end
AGY_TRANSCRIPT = 8 * 1024 * 1024  # an Antigravity transcript is read whole, up to this size, to add up its steps' tokens
LOOKUPS = 8        # lookups kept per tool call, and paths per lookup

# The hook events that become a record, by name with case and underscores dropped (Grok sends
# `post_tool_use` in hookEventName and `PostToolUse` in hook_event_name).
EVENTS = {"sessionstart": "session_start", "sessionend": "session_end", "userpromptsubmit": "prompt",
          "posttooluse": "tool", "posttoolusefailure": "tool", "subagentstart": "subagent_start",
          "subagentstop": "subagent_stop", "turnend": "turn_end"}

# One vocabulary for the tools of the four harnesses, by lower-cased tool name. A name with a
# server prefix is `mcp`; anything else is `other`.
CLASSES = {
    "bash": "shell", "run_terminal_command": "shell", "shell": "shell", "exec_command": "shell", "run_command": "shell",
    "read": "read", "read_file": "read", "hashline_read": "read", "view_file": "read",
    "write": "write", "write_file": "write", "write_to_file": "write",
    "edit": "edit", "multiedit": "edit", "notebookedit": "edit", "search_replace": "edit", "hashline_edit": "edit",
    "apply_patch": "edit", "replace_file_content": "edit", "multi_replace_file_content": "edit", "notebook_edit": "edit",
    "grep": "search", "glob": "search", "hashline_grep": "search", "grep_search": "search", "find_by_name": "search",
    "ls": "list", "list_dir": "list",
    "skill": "skill",
    "agent": "agent", "task": "agent", "spawn_subagent": "agent", "invoke_subagent": "agent",
    "webfetch": "web", "websearch": "web", "web_fetch": "web", "web_search": "web", "search_web": "web", "read_url_content": "web",
    "call_mcp_tool": "mcp",
}

# Antigravity's hook events, by name with case and underscores dropped, and the event of the
# other harnesses each one stands for. Its Stop ends a turn, not the session: a turn_end (a name
# no other harness sends) whose token totals cover the session so far. PreInvocation comes before
# every model call of a turn; only the first of a turn (invocationNum 0) is the user's prompt.
AGY_EVENTS = {"sessionstart": "SessionStart", "preinvocation": "UserPromptSubmit", "posttooluse": "PostToolUse",
              "stop": "TurnEnd"}
# Antigravity's argument names, in PascalCase, as the summaries above read them. run_command's
# CommandLine and read_file's Path were seen; the others follow its tools' naming and are unverified.
AGY_KEYS = {"CommandLine": "command", "Path": "path", "AbsolutePath": "path", "TargetFile": "path", "DirectoryPath": "path",
            "SearchPath": "path", "SearchDirectory": "path", "Query": "query", "Pattern": "pattern", "Url": "url",
            "CodeContent": "content", "Description": "description", "Prompt": "prompt"}
AGY_EXIT = re.compile(r"Command exited with code (\d{1,9})\.(\n\nCommand output:\n)?", re.A)  # how run_command's result starts

PATH_KEYS = ("file_path", "path", "target_file", "notebook_path", "target_notebook", "target_directory", "dir_path")
OLD_KEYS = ("old_string", "old_str")
NEW_KEYS = ("new_string", "new_str", "new_source", "content", "contents")
PATCH_HEADERS = ("*** Add File: ", "*** Update File: ", "*** Delete File: ", "*** Move to: ")
COMMAND = re.compile(r"/([a-z0-9][a-z0-9_-]{0,63}(?::[a-z0-9][a-z0-9_-]{0,63})?)(?:\s|\Z)", re.A)  # the command a prompt starts with: `name` or `plugin:skill`
STEM = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,%d}\Z" % (STEM_MAX - 1), re.A)

# --- small readers -------------------------------------------------------------------------

def pick(data: dict, *names):
    """The first of `names` that `data` holds with a value (a harness spells a field one way or two)."""
    for name in names:
        value = data.get(name)
        if value is not None:
            return value
    return None


def digest(text: str) -> str:
    import hashlib  # only an id that does not read as one gets here
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()[:8]


def ident(value):
    """An id or a name a harness sent (a session, a tool call, a tool, a model), cut at ID_MAX.
    None for an empty string or anything that is not a string."""
    return value[:ID_MAX] if isinstance(value, str) and value else None


def text(data: dict, names, limit: int = TEXT_MAX):
    """The first of `names` that is a string, through keep(), or None."""
    return red.keep(first_text(data, names), limit)


def place(path, limit: int = PATH_MAX):
    """A path as the log holds it: from `~` when it is in the home folder, then keep()."""
    if not isinstance(path, str):
        return None
    home = os.path.expanduser("~").rstrip("/")
    if home.startswith("/") and (path == home or path.startswith(home + "/")):
        path = "~" + path[len(home):]
    return red.keep(path, limit)


def stem(session: str) -> str:
    """The name of a session's log file, without `.jsonl`: the id itself when it is a plain file
    name of at most STEM_MAX characters, else its start and a hash of all of it, so two ids never
    share a file."""
    if STEM.match(session):
        return session
    return f"{re.sub(r'[^A-Za-z0-9_.-]', '-', session, flags=re.A)[:STEM_MAX - 9].lstrip('.-') or 'x'}-{digest(session)}"


def number(value):
    """A number the log can hold: finite and within ±2^53. None for anything else."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or abs(value) > BIG:
        return None
    return value


def whole(value):
    return int(value) if number(value) is not None else None


def count(value):
    """A count: a whole number, zero or more. None for anything else (not 0: an invalid count is unknown)."""
    return int(value) if number(value) is not None and value >= 0 and value == int(value) else None


def first_text(data: dict, names):
    return next((data[name] for name in names if isinstance(data.get(name), str)), None)


def sizes(data: dict, names) -> int:
    return sum(red.size(data[name]) for name in names if isinstance(data.get(name), str))


def stamp(now=None) -> str:
    now = time.time() if now is None else now
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + f".{int(now * 1000) % 1000:03d}Z"


# --- which harness, which repository -------------------------------------------------------

def agent_of(event: dict) -> str:
    """The harness that sent the event, told from the event alone (the environment cannot say:
    one harness started from inside another inherits its variables). Antigravity names the
    session `conversationId`, which no other harness sends. Grok sends every key in camelCase
    beside the snake_case one. Codex puts a `turn_id` on turn events, and its transcript is a
    `rollout-...` file, which is the one sign on its session events. Claude Code has no mark of
    its own, so it is what is left."""
    if "conversationId" in event:
        return "antigravity"
    if "hookEventName" in event:
        return "grok"
    transcript = event.get("transcript_path")
    if "turn_id" in event or (isinstance(transcript, str) and os.path.basename(transcript).startswith("rollout-")):
        return "codex"
    return "claude"


def agy_args(data: dict) -> dict:
    """An Antigravity tool's arguments under the names the summaries read: a known PascalCase
    name is renamed, any other name is kept, in the order sent. The chunks of an edit become
    `edits` with an old and a new text each, so only their sizes are kept."""
    args = {}
    for name, value in data.items():
        if name == "ReplacementChunks" and isinstance(value, list):
            args["edits"] = [{"old_string": c.get("TargetContent"), "new_string": c.get("ReplacementContent")}
                             if isinstance(c, dict) else c for c in value]
        else:
            args[AGY_KEYS.get(name, name)] = value
    return args


def antigravity_event(event: dict):
    """An Antigravity hook payload in the shape this module reads for the other harnesses, or
    None for an event the log does not keep. `lastUserInput` (the prompt) is on every event: it
    is taken only for the prompt record, where only its length and a typed command are kept."""
    name = event.get("hookEventName")
    hook = AGY_EVENTS.get(name.replace("_", "").lower()) if isinstance(name, str) else None
    if hook is None:
        return None
    out = {"hook_event_name": hook, "session_id": event.get("conversationId"), "cwd": event.get("cwd"),
           "model": event.get("modelName"), "transcript_path": event.get("transcriptPath")}
    root = event.get("rootConversationId")
    if isinstance(root, str) and root and root != event.get("conversationId"):
        # A subagent's conversation inside the root one: its events belong to the root's session.
        out.update(session_id=root, agent_id=event.get("conversationId"))
    if hook == "UserPromptSubmit":
        step = event.get("invocationNum")
        if step is None or number(step) != 0:  # the user's prompt only on the turn's first model call, when it says so
            return None
        out["prompt"] = event.get("lastUserInput")
    elif hook == "TurnEnd":
        out["reason"] = event.get("terminationReason")
    elif hook == "PostToolUse":
        call = event.get("toolCall") if isinstance(event.get("toolCall"), dict) else {}
        out.update(tool_name=call.get("name"), tool_use_id=call.get("id"),
                   tool_input=agy_args(call["args"]) if isinstance(call.get("args"), dict) else call.get("args"))
        error = event.get("error")
        if isinstance(error, str) and error:
            out.update(hook_event_name="PostToolUseFailure", error=error)
        result = event.get("result")
        found = AGY_EXIT.match(result) if isinstance(result, str) and call.get("name") == "run_command" else None
        if found:  # the status line run_command's result starts with, then the command's own output
            out["tool_response"] = {"exit_code": int(found.group(1)), "stdout": result[found.end():] if found.group(2) else None}
    return out


def repo_of(cwd):
    """The name of the git checkout a folder is in, found by walking up for `.git` without
    starting git; None outside one. A linked worktree gets the name of its main checkout."""
    if not isinstance(cwd, str) or not os.path.isabs(cwd):
        return None
    folder = os.path.normpath(cwd)
    for _ in range(64):
        marker = os.path.join(folder, ".git")
        try:
            mode = os.lstat(marker).st_mode
        except OSError:
            mode = None
        if mode is not None:
            if stat.S_ISREG(mode):  # a worktree or a submodule: a file that points at the real folder
                try:
                    with open(marker, encoding="utf-8", errors="replace") as f:
                        pointer = f.read(4096)
                except OSError:
                    pointer = ""
                main = re.match(r"gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]", pointer, re.A)
                if main:
                    folder = main.group(1).rstrip("/\\")
            return red.keep(os.path.basename(place(folder)), ID_MAX) or None
        parent = os.path.dirname(folder)
        if parent == folder:
            return None
        folder = parent
    return None


# --- what a tool call was about: a summary by allowlist, never the input -------------------

def tool_class(tool: str, agent: str) -> str:
    known = CLASSES.get(tool.lower())
    if known:
        return known
    if tool.startswith("mcp__") or (agent == "grok" and "__" in tool):
        return "mcp"
    return "other"


def shell_args(data: dict, response) -> dict:
    """A shell command: its text, redacted and capped, its length, and whether it ran in the
    background. Codex sends the command as a list of words: they are joined as a shell would read them."""
    command = pick(data, "command", "cmd")
    if isinstance(command, list):
        command = shlex.join(str(part) for part in command)
    if not isinstance(command, str):
        return {}
    args = {"command": red.keep(command, COMMAND_MAX), "command_chars": len(command)}
    if pick(data, "run_in_background", "background") is True:
        args["background"] = True
    return args


def patch_of(data: dict):
    """The patch of a Codex `apply_patch` sent as a shell command (`["apply_patch", "<patch>"]`),
    else None: it is an edit, recorded by its headers."""
    command = pick(data, "command", "cmd")
    if isinstance(command, list) and len(command) == 2 and command[0] == "apply_patch" and isinstance(command[1], str):
        return command[1]
    return None


def read_args(data: dict, response) -> dict:
    args = {"path": place(first_text(data, PATH_KEYS))}
    if isinstance(response, dict):  # how much came back, never what
        shape = response.get("file") if isinstance(response.get("file"), dict) else response.get("FileContent")
        if isinstance(shape, dict):
            args["lines"] = whole(pick(shape, "numLines", "total_lines"))
    return args


def write_args(data: dict, response) -> dict:
    content = first_text(data, NEW_KEYS)
    args = {"path": place(first_text(data, PATH_KEYS))}
    if content is not None:
        args.update(bytes=red.size(content), lines=len(content.splitlines()))
    return args


def patch_args(patch: str) -> dict:
    """A Codex patch: the files its header lines name and its size. A header starts its line;
    the lines of a file's content start with a space, + or -, so no content is ever read."""
    paths = [line[len(header):].strip() for line in patch.split("\n") for header in PATCH_HEADERS
             if line.startswith(header)]
    return {"paths": [place(path) for path in paths[:LOOKUPS]], "files": len(paths), "bytes": red.size(patch)}


def edit_args(data: dict, response) -> dict:
    patch = data.get("command")
    if isinstance(patch, str) and not first_text(data, PATH_KEYS):
        return patch_args(patch)
    args = {"path": place(first_text(data, PATH_KEYS))}
    edits = data.get("edits") if isinstance(data.get("edits"), list) else None
    parts = [e for e in edits if isinstance(e, dict)] if edits is not None else [data]
    args.update(old_bytes=sum(sizes(part, OLD_KEYS) for part in parts), new_bytes=sum(sizes(part, NEW_KEYS) for part in parts))
    if edits is not None:
        args["edits"] = len(edits)
    if data.get("replace_all") is True:
        args["replace_all"] = True
    return args


def search_args(data: dict, response) -> dict:
    return {"pattern": text(data, ("pattern", "query", "regex")), "path": place(first_text(data, PATH_KEYS)),
            "glob": text(data, ("glob", "include"))}


def list_args(data: dict, response) -> dict:
    return {"path": place(first_text(data, PATH_KEYS))}


def skill_args(data: dict, response) -> dict:
    return {"args": text(data, ("args",))}


def agent_args(data: dict, response) -> dict:
    args = {"description": text(data, ("description",))}
    if isinstance(data.get("prompt"), str):
        args["prompt_chars"] = len(data["prompt"])
    if pick(data, "run_in_background", "background") is True:
        args["background"] = True
    return args


def web_args(data: dict, response) -> dict:
    return {"query": text(data, ("query", "search_term", "q")), "url": text(data, ("url",))}


def key_args(data: dict, response) -> dict:
    """An MCP tool or a tool this module does not know: the names of the top-level keys of its
    input and the length of each string value, never a value."""
    return {"keys": {name: len(value) if isinstance(value, str) else None for name, value in list(data.items())[:20]}}


SUMMARIES = {"shell": shell_args, "read": read_args, "write": write_args, "edit": edit_args, "search": search_args,
             "list": list_args, "skill": skill_args, "agent": agent_args, "web": web_args, "mcp": key_args,
             "other": key_args}


# --- how a tool call ended: derived facts, never the output --------------------------------

def outcome(event: dict, agent: str, failed: bool, kind: str) -> dict:
    """ok, exit, error, error_chars and interrupted, as far as the harness says. Of an error, its
    start through keep() and its length. A shell command's exit status is read from an error whose
    first line is only that (`Exit code 1`).
    - Claude Code sends PostToolUse for a call that worked and PostToolUseFailure, with an
      `error` text, for one that did not.
    - Grok sends PostToolUse for every call that ran and puts a shell command's `exit_code` in
      the result; for its other tools it does not say whether the call worked.
    - Codex sends PostToolUse for everything, with the output as text: the exit status is known
      when Codex wrote it in the header of a patch's result. Any other result that is text (a
      shell command's output) can start with anything: its status stays unknown.
    - Antigravity sends PostToolUse for every call, with an `error` text that is empty when the
      call worked (antigravity_event() makes a failure of the others), and starts run_command's
      result with the exit status."""
    if failed:
        facts = {"ok": False}
        error = pick(event, "error", "toolError")
        if isinstance(error, str) and error:
            facts.update(error=red.keep(error, TEXT_MAX), error_chars=len(error))
        lines = error[:red.SCAN + 1].splitlines() if isinstance(error, str) and kind == "shell" else []
        code = re.match(r"Exit code:? (\d{1,9})\Z", lines[0].strip(), re.A) if lines else None
        if code:
            facts["exit"] = int(code.group(1))
        if pick(event, "is_interrupt", "isInterrupt") is True:
            facts["interrupted"] = True
        return facts
    response = pick(event, "tool_response", "toolResult")
    code, facts = None, {}
    if isinstance(response, dict):
        code = whole(pick(response, "exit_code", "exitCode"))
        if response.get("interrupted") is True:
            facts["interrupted"] = True
        if response.get("timed_out") is True:
            facts["ok"] = False
    elif isinstance(response, str) and kind == "edit":
        code = lookup.header_exit(response)
    if code is not None:
        facts["exit"] = code
    if "ok" not in facts:
        facts["ok"] = (code == 0) if code is not None else (True if agent in ("claude", "antigravity") else None)
    return facts


# --- the end of a transcript: a model id and token counts, never text ----------------------

def tail_lines(path, limit=TAIL, entire=False):
    """The last lines of a transcript, newest first, from at most `limit` bytes at its end. Only a
    regular file is read, and never past the cap. With `entire`, a file longer than the cap
    gives no line at all."""
    if not isinstance(path, str):
        return []
    path = os.path.expanduser(path)
    if not os.path.isabs(path):
        return []
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0))
    except OSError:
        return []
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or (entire and info.st_size > limit):
            return []
        start = max(0, info.st_size - limit)
        data = os.pread(fd, limit, start)
        if entire and len(data) < info.st_size:
            return []  # a part of the file would undercount what it adds up
    except OSError:
        return []
    finally:
        os.close(fd)
    lines = data.split(b"\n")
    if start:
        lines = lines[1:]  # the end of a line that began before the window
    return [line for line in reversed(lines) if line.strip()]


def parsed(line: bytes):
    try:
        entry = json.loads(line)
    except ValueError:
        return {}
    return entry if isinstance(entry, dict) else {}


def transcript_facts(path, agent: str) -> dict:
    """What the end of a session's transcript says about the whole session: the model and the
    token totals. Claude Code closes its transcript with a `cost-state` line (totals per model);
    Codex writes a running `token_count` after each answer and the model in `turn_context`.
    Antigravity writes each model call's tokens and model on its step: the whole transcript is
    read (up to AGY_TRANSCRIPT bytes; a longer one gives no totals) and the steps added up. A
    transcript that has none of these gives nothing, and Grok's is not read."""
    facts = {}
    if agent == "antigravity":
        return agy_transcript_facts(path)
    if agent not in ("claude", "codex"):
        return facts
    for line in tail_lines(path):
        if agent == "claude":
            if b'"cost-state"' in line and "tokens_out" not in facts:
                entry = parsed(line)
                usage = [u for u in (entry.get("modelUsage") or {}).values() if isinstance(u, dict)] \
                    if isinstance(entry.get("modelUsage"), dict) else []
                if entry.get("type") == "cost-state" and usage:
                    # A count that is not there adds 0; one that is there and invalid makes the total unknown.
                    found = lambda *keys: [count(u[key]) for u in usage for key in keys if u.get(key) is not None]
                    total = lambda *keys: None if None in found(*keys) else count(sum(found(*keys)))
                    facts.update(tokens_in=total("inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"),
                                 tokens_cached=total("cacheReadInputTokens"), tokens_out=total("outputTokens"))
                    if number(entry.get("totalCostUSD")) is not None:
                        facts["cost_usd"] = round(float(entry["totalCostUSD"]), 6)
            elif b'"assistant"' in line and "model" not in facts:
                entry = parsed(line)
                message = entry.get("message") if isinstance(entry.get("message"), dict) else {}
                model = message.get("model")
                if entry.get("type") == "assistant" and isinstance(model, str) and model and not model.startswith("<"):
                    facts["model"] = ident(model)
        else:
            if b'"token_count"' in line and "tokens_out" not in facts:
                payload = parsed(line).get("payload")
                info = payload.get("info") if isinstance(payload, dict) and payload.get("type") == "token_count" else None
                total = info.get("total_token_usage") if isinstance(info, dict) else None
                if isinstance(total, dict):
                    facts.update(tokens_in=count(total.get("input_tokens")), tokens_cached=count(total.get("cached_input_tokens")),
                                 tokens_out=count(total.get("output_tokens")))
            elif b'"turn_context"' in line and "model" not in facts:
                entry = parsed(line)
                payload = entry.get("payload") if isinstance(entry.get("payload"), dict) else {}
                if entry.get("type") == "turn_context" and isinstance(payload.get("model"), str) and payload["model"]:
                    facts["model"] = ident(payload["model"])
        if "model" in facts and "tokens_out" in facts:
            break
    return facts


def agy_transcript_facts(path) -> dict:
    """Antigravity's totals: every step with token counts adds to them (a count that is there and
    invalid makes its total unknown), and the newest step that names a model gives the model.
    tokens_in counts the cached tokens too, as it does for the other harnesses."""
    facts, totals, seen = {}, {"tokens_in": 0, "tokens_cached": 0, "tokens_out": 0}, False
    for line in tail_lines(path, AGY_TRANSCRIPT, entire=True):
        if b'"input_tokens"' not in line and b'"output_tokens"' not in line and b'"cache_read_tokens"' not in line and b'"model"' not in line:
            continue
        entry = parsed(line)
        model = entry.get("model")
        if "model" not in facts and isinstance(model, str) and model:
            facts["model"] = ident(model)
        counts = {key: entry[key] for key in ("input_tokens", "cache_read_tokens", "output_tokens") if entry.get(key) is not None}
        if not counts:
            continue
        seen = True
        for total, keys in (("tokens_in", ("input_tokens", "cache_read_tokens")), ("tokens_cached", ("cache_read_tokens",)),
                            ("tokens_out", ("output_tokens",))):
            for key in keys:
                if key in counts and totals[total] is not None:
                    value = count(counts[key])
                    totals[total] = None if value is None else count(totals[total] + value)
    if seen:
        facts.update(totals)
    return facts


# --- the record ----------------------------------------------------------------------------

def tool_record(event: dict, agent: str, failed: bool, brain) -> dict:
    tool = pick(event, "tool_name", "toolName")
    tool = tool if isinstance(tool, str) and tool else "unknown"
    data = pick(event, "tool_input", "toolInput")
    data = data if isinstance(data, dict) else {}
    response = pick(event, "tool_response", "toolResult")
    kind = tool_class(tool, agent)
    patch = patch_of(data) if kind == "shell" else None
    if patch is not None:
        kind, data = "edit", {"command": patch}
    fields = {"tool": ident(tool), "tool_class": kind, "tool_use_id": ident(pick(event, "tool_use_id", "toolUseId"))}
    fields.update(outcome(event, agent, failed, kind))
    fields["duration_ms"] = whole(pick(event, "duration_ms", "durationMs"))
    if kind == "skill":
        fields["skill"] = ident(data.get("skill"))
    if kind == "agent":
        result = response if isinstance(response, dict) else {}
        fields.update(
            subagent_type=ident(pick(data, "subagent_type") or pick(result, "subagent_type", "agentType")),
            sub_id=ident(pick(result, "agentId", "subagent_id")),
            sub_model=ident(result.get("resolvedModel")),
            sub_tokens=whole(result.get("totalTokens")),
            sub_tool_calls=whole(pick(result, "totalToolUseCount", "tool_calls")),
            sub_duration_ms=whole(pick(result, "totalDurationMs", "duration_ms")))
    args = {name: value for name, value in SUMMARIES[kind](data, response).items() if value is not None}
    if args:
        fields["args"] = args
    found = brain() if kind in ("shell", "read", "search") and brain is not None else None
    if found is not None:
        try:
            lookups = lookup.tool_events(event, found, kind)[:LOOKUPS]
            code, lines = lookup.outcome(event) if len(lookups) == 1 else (None, None)
        except Exception:  # a command the parser cannot read is a command with no lookup
            lookups = []
        for item in lookups:
            if kind != "shell":
                item["tool"] = fields["tool"]
            if "query" in item:
                item["query"] = red.keep(item["query"], lookup.QUERY_MAX)
            if "paths" in item:
                item["paths"] = [place(str(path)) for path in item["paths"][:LOOKUPS]]
            if len(lookups) == 1:  # the agent reports one exit code and one output for the whole command
                if whole(code) is not None:
                    item["exit"] = whole(code)
                if lines is not None and item["kind"] != "read":
                    item["hits"] = lines
        if lookups:
            fields["lookup"] = lookups
    return fields


def build(event: dict, machine: str, brain=None, now=None):
    """The record for one hook event, or None for an event the log does not keep. `brain` is a
    function that returns the user's notes folder as a log_lookup.Brain (or None): it is called
    only for a tool that can search or read."""
    agent = agent_of(event)
    if agent == "antigravity":
        event = antigravity_event(event)
        if event is None:
            return None
    name = pick(event, "hook_event_name", "hookEventName")
    kind = EVENTS.get(name.replace("_", "").lower()) if isinstance(name, str) else None
    if kind is None:
        return None
    cwd = event.get("cwd")
    record = {"v": V, "ts": stamp(now), "machine": machine, "agent": agent,
              "session": ident(pick(event, "session_id", "sessionId")) or "unknown", "event": kind,
              "cwd": place(cwd), "repo": repo_of(cwd)}
    fields = {}
    if kind == "session_start":
        fields.update(source=ident(event.get("source")), model=ident(event.get("model")))
        fields["instructions"] = log_instructions.found(agent, cwd) or None
    elif kind in ("session_end", "turn_end"):
        fields.update(reason=ident(event.get("reason")), model=ident(event.get("model")))
        facts = transcript_facts(pick(event, "transcript_path", "transcriptPath"), agent)
        fields.update({key: value for key, value in facts.items() if fields.get(key) is None})
    elif kind == "prompt":
        prompt = event.get("prompt")
        if isinstance(prompt, str):
            command = COMMAND.match(prompt)
            fields.update(prompt=red.keep(prompt, TEXT_MAX), prompt_chars=len(prompt),
                          command=command.group(1) if command else None)
        fields["model"] = ident(event.get("model"))
    elif kind == "tool":
        failed = name.replace("_", "").lower() == "posttoolusefailure"
        fields.update(tool_record(event, agent, failed, brain))
        fields["model"] = ident(event.get("model"))
    else:  # subagent_start, subagent_stop
        fields.update(agent_id=ident(pick(event, "agent_id", "subagentId")),
                      agent_type=ident(pick(event, "agent_type", "subagentType")))
        if kind == "subagent_stop":
            fields["model"] = transcript_facts(event.get("agent_transcript_path"), agent).get("model")
    # An event from inside a subagent. Claude Code runs a subagent in its parent's session and
    # marks the subagent's tool calls with agent_id. Grok gives a subagent a session of its own,
    # whose id is the subagent's id, and marks every event of that session with subagentType.
    if agent == "grok":
        inside = record["session"] if event.get("subagentType") and kind != "subagent_start" else None
    else:
        inside = ident(event.get("agent_id")) if kind not in ("subagent_start", "subagent_stop") else None
    if inside:
        fields.update(in_subagent=True, agent_id=inside)
    fields.setdefault("agent_type", ident(pick(event, "agent_type", "subagentType")))
    record.update({key: value for key, value in fields.items() if value is not None})
    return record


def line_of(record: dict):
    """The record as one line of JSON with its newline, or None when it is longer than LINE_MAX
    bytes or holds what JSON cannot (a number that is not finite)."""
    try:
        line = (json.dumps(record, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8", "replace")
    except ValueError:
        return None
    return line if len(line) <= LINE_MAX else None


def encode(record: dict):
    """The record as one line of at most LINE_MAX bytes, newline included, or None. A record that
    is too long loses its lookups, then its argument summary, then its list of instruction files,
    then its folder, and says so with `cut`. One that is still too long is written as the event
    alone: when, where, which agent, which session, which event."""
    for drop in (None, "lookup", "args", "instructions", "cwd"):
        if drop is not None:
            if drop not in record:
                continue
            record = {key: value for key, value in record.items() if key != drop}
            record["cut"] = True
        line = line_of(record)
        if line:
            return line
    small = {key: record[key] for key in ("v", "ts", "machine", "agent", "session", "event") if key in record}
    return line_of(dict(small, cut=True))
