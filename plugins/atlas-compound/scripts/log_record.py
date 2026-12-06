"""One log record from one hook event of Claude Code, Codex, Grok or Antigravity.

build() turns the event a harness sends on stdin into a flat record; encode() makes it one line
of at most LINE_MAX bytes. The schema is in skills/analytics/reference/schema.md.

A record holds what happened, never what was said: no prompt text, no tool output, no file
content, no command line, no error message, no search pattern, no environment value, nothing from
a transcript but a model id and token counts. A tool's arguments are summarized by an allowlist
per tool class (SUMMARIES): paths, counts and lengths; of a shell command, the programs it runs
with their subcommands from a fixed list (SUBCOMMANDS). A tool this module does not know gets the
names of its input keys and the size of each value. The one free text kept is the search phrase of
a brain lookup (log_lookup), redacted and capped. A path goes through log_redact.place(); an id
or a name a harness made is kept only when it reads as one (ident, label); a number only when it
is finite and of a sane size (number).
"""
import json
import os
import re
import shlex
import stat
import time
from urllib.parse import urlsplit

import log_instructions
import log_lookup as lookup
import log_redact as red

V = 1
LINE_MAX = 3000    # bytes of one record: one write on an O_APPEND file, far under 4 KiB
PATH_MAX = 300     # every cap counts the mark of a cut
TEXT_MAX = 200     # a host
PROGRAMS = 8       # programs kept of one command line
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
ID = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.:-]{0,%d}\Z" % (ID_MAX - 1), re.A)
NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.:/@\[\]-]{0,%d}\Z" % (ID_MAX - 1), re.A)
KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,39}\Z", re.A)  # the name of an argument
STEM = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,%d}\Z" % (STEM_MAX - 1), re.A)
ODD = re.compile(r"odd-\d+-[0-9a-f]{8}\Z", re.A)  # how ident() writes an id it replaced
PROGRAM = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.+-]{0,63}\Z", re.A)  # the name of a program, as the log may hold it
ASSIGNED = re.compile(r"\w+=", re.A)  # a `NAME=value` word before a program
SHELLS = ("bash", "sh", "zsh")  # `bash -lc '<script>'`, as Codex sends a command: the script's programs count
INLINE = re.compile(r"-[A-Za-z]*c\Z", re.A)  # the shell flag whose next word is a script
# The subcommands kept after a program's name: only these words, never any other word of a
# command line (a branch, a file, a message). A key with a space is a subcommand that takes one
# of its own (`docker compose up`).
SUBCOMMANDS = {key: tuple(words.split()) for key, words in {
    "git": "add am apply archive bisect blame branch checkout cherry-pick clean clone commit config describe diff fetch "
           "format-patch gc grep init lfs log ls-files ls-remote merge merge-base mv notes pull push range-diff rebase "
           "reflog remote reset restore revert rev-list rev-parse rm shortlog show show-ref sparse-checkout stash status "
           "submodule switch tag worktree",
    "git stash": "apply branch clear drop list pop push save show",
    "git remote": "add get-url prune remove rename set-url show",
    "git worktree": "add list lock move prune remove repair unlock",
    "git submodule": "add deinit foreach init status sync update",
    "gh": "api auth browse cache codespace extension gist issue label pr project release repo ruleset run search secret "
          "status variable workflow",
    "gh auth": "login logout refresh setup-git status switch token",
    "gh issue": "close comment create delete develop edit list lock pin reopen status transfer unlock unpin view",
    "gh pr": "checkout checks close comment create diff edit list merge ready reopen review status update-branch view",
    "gh release": "create delete download edit list upload view",
    "gh repo": "archive clone create delete edit fork list rename set-default sync view",
    "gh run": "cancel delete download list rerun view watch",
    "gh workflow": "disable enable list run view",
    "uv": "add build cache export init lock publish remove run self sync tool tree venv version pip" " python",  # (the repo's style check)
    "uv pip": "check compile freeze install list show sync tree uninstall",
    "uv python": "dir find install list pin uninstall",
    "uv tool": "dir install list run uninstall upgrade",
    "bun": "add build create init install link outdated pm publish remove run test update upgrade x",
    "npm": "audit cache ci exec init install link list ls outdated pack publish run start test uninstall update version view",
    "pnpm": "add audit dlx exec install list outdated publish remove run start test update",
    "yarn": "add install remove run test upgrade why",
    "cargo": "add bench build check clean clippy doc fetch fmt init install metadata new publish remove run search test "
             "tree uninstall update",
    "docker": "build buildx compose container cp exec image images info inspect kill login logout logs network ps pull "
              "push restart rm rmi run start stats stop system tag top version volume",
    "docker compose": "build config down exec logs ls ps pull push restart rm run start stop up version",
    "docker container": "exec inspect logs ls prune rm start stop",
    "docker image": "build inspect ls prune pull push rm tag",
    "docker network": "connect create disconnect inspect ls prune rm",
    "docker volume": "create inspect ls prune rm",
    "docker system": "df info prune",
    "kubectl": "annotate api-resources apply auth cluster-info config cp create delete describe diff edit exec explain "
               "expose get label logs patch port-forward rollout run scale top version wait",
    "kubectl rollout": "history pause restart resume status undo",
    "brew": "cleanup doctor info install list outdated reinstall search services tap uninstall untap update upgrade",
    "apt": "autoremove install list purge remove search show update upgrade",
    "apt-get": "autoremove install purge remove update upgrade",
    "systemctl": "cat daemon-reload disable edit enable is-active is-enabled list-timers list-units mask reload restart "
                 "show start status stop unmask",
    "pip": "download freeze install list show uninstall",
    "pip3": "download freeze install list show uninstall",
    "go": "build env fmt generate get install mod run test version vet work",
    "go mod": "download edit graph init tidy vendor verify why",
    "terraform": "apply destroy fmt import init output plan providers show state validate workspace",
    "claude": "config doctor install mcp plugin update",
    "claude plugin": "disable enable eval install list marketplace uninstall update validate",
    "claude mcp": "add get list remove serve",
    "codex": "apply exec login logout mcp resume",
    "agy": "plugin",
    "agy plugin": "disable enable import install list uninstall validate",
    "qmd": "collection embed get query search status update vsearch",
    "rustup": "component default install show target toolchain update",
    "helm": "install lint list repo template uninstall upgrade",
}.items()}
# A shell command that prints a skill's SKILL.md (how Codex, Grok and Antigravity load a skill):
# a reader, after an optional `cd <folder> &&`, with the file as one whole word of its own, quoted
# or not. A word is a quoted string or a run of characters that ends at a space, a quote, `;`, `&`,
# `|`, `<` or `>`, so a path inside a quoted `sed` script or after a pipe is never one; a word
# that starts with `#` starts a comment, so neither it nor what follows is one. The file is the
# first group. Only the first SKILL_SCAN characters of a command line are read for it, or of the
# script of a shell started with one (`bash -lc '<script>'`).
WORD = r"""(?:'[^']*'|"[^"]*"|[^\s'";&|<>])+"""
SKILL_FILE = r"""['"]?((?:[^\s'";&|<>=#-][^\s'";&|<>=]*/)?skills/[A-Za-z0-9][\w.-]*/SKILL\.md)['"]?(?:\s|[|;&<>]|\Z)"""
SHELL_READ = re.compile(r"\s*(?:cd\s+" + WORD + r"\s*&&\s*)?(?:cat|bat|head|tail|nl|less|more|sed)(?:\s+(?!#)" + WORD + r")*?\s+"
                        + SKILL_FILE, re.A)
SED_SCRIPT = re.compile(r"\s*(?:cd\s+" + WORD + r"\s*&&\s*)?sed\s(?:.*\s)?(?:-[ef]|--file|--expression)(?:\s+|=)"
                        + SKILL_FILE, re.A)  # the file is sed's script, not its input
SKILL_SCAN = 1000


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
    """An id a harness made (a session, a subagent, a tool call), as the log may hold it. An id is
    letters, digits and `_ . : -`, at most ID_MAX characters, that no redaction rule takes for a
    secret. Anything else could be any text, so it is written as `odd-<length>-<8 hex digits of
    its SHA-256>`: nothing of it is kept, and two different ids still differ. An id already spelled
    that way is replaced too, so a literal one never meets another id's replacement. One function
    reads every id, because the views join one to another."""
    if not isinstance(value, str) or not value:
        return None
    return value if ID.match(value) and not ODD.match(value) and not red.secret(value) else f"odd-{len(value)}-{digest(value)}"


def label(value):
    """A name a harness made (a tool, a model, an agent type, a skill): kept when it reads as a
    name and holds no token (log_redact.token), no address or path after a scheme (`:/`) and no
    home folder, else replaced by its length."""
    if not isinstance(value, str) or not value:
        return None
    named = NAME.match(value) and not red.token(value) and ":/" not in value and not red.OTHER_HOME.search(value)
    return value if named else f"[{len(value)} chars]"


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
            # named as its path is written: a checkout that is a home folder is `~` or `*`, never a user's name
            return red.keep(os.path.basename(red.place(folder, PATH_MAX)), ID_MAX) or None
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


def program(argv: list) -> str:
    """The program a simple command runs, as the log holds it: the name of its file, then the
    subcommands SUBCOMMANDS lists for it, at most two. A name that does not read as one, or holds a
    token, is its length."""
    name = os.path.basename(argv[0])
    if not PROGRAM.match(name) or red.token(name):
        return f"[{len(name)} chars]"
    for word in argv[1:3]:
        if word not in SUBCOMMANDS.get(name, ()):
            break
        name += " " + word
    return name


def programs(command: str, inline: bool = True):
    """(the programs of a command line's simple commands, at most PROGRAMS of them; their number of
    words). `NAME=value` words before a program are skipped. A shell started with a script (`bash
    -lc '<script>'`) stands for the script's programs and words, once."""
    found, count = [], 0
    for argv in lookup.commands(command):
        while argv and ASSIGNED.match(argv[0]):
            argv = argv[1:]
        if not argv:
            continue
        if inline and len(argv) >= 3 and os.path.basename(argv[0]) in SHELLS and INLINE.match(argv[1]):
            inner, words = programs(argv[2], False)
            found += inner
            count += words
            continue
        found.append(program(argv))
        count += len(argv)
    return found[:PROGRAMS], count


def inline(command: str):
    """The script of a command line that is only a shell started with one (`bash -lc '<script>'`,
    as Codex sends a command), else None."""
    found = lookup.commands(command)
    if len(found) == 1 and len(found[0]) == 3 and os.path.basename(found[0][0]) in SHELLS and INLINE.match(found[0][1]):
        return found[0][2]
    return None


def shell_args(data: dict, response) -> dict:
    """What a shell command was: the programs it runs, how many words and characters it has, and
    the SKILL.md it prints, if any. No other word of it: an `echo` into a file, a commit message,
    a `sed` script, an address stay out."""
    command = pick(data, "command", "cmd")
    if isinstance(command, list):
        command = shlex.join(str(part) for part in command)
    if not isinstance(command, str):
        return {}
    found, count = programs(command)
    args = {"programs": found, "argc": count, "command_chars": len(command)}
    script = inline(command)
    head = (command if script is None else script).partition("<<")[0][:SKILL_SCAN]
    read = SHELL_READ.match(head)
    if read and not SED_SCRIPT.match(head):
        args["path"] = red.place(read.group(1), PATH_MAX)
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
    args = {"path": red.place(first_text(data, PATH_KEYS), PATH_MAX)}
    if isinstance(response, dict):  # how much came back, never what
        shape = response.get("file") if isinstance(response.get("file"), dict) else response.get("FileContent")
        if isinstance(shape, dict):
            args["lines"] = whole(pick(shape, "numLines", "total_lines"))
    return args


def write_args(data: dict, response) -> dict:
    content = first_text(data, NEW_KEYS)
    args = {"path": red.place(first_text(data, PATH_KEYS), PATH_MAX)}
    if content is not None:
        args.update(bytes=red.size(content), lines=len(content.splitlines()))
    return args


def patch_args(patch: str) -> dict:
    """A Codex patch: the files its header lines name and its size. A header starts its line;
    the lines of a file's content start with a space, + or -, so no content is ever read."""
    paths = [line[len(header):].strip() for line in patch.split("\n") for header in PATCH_HEADERS
             if line.startswith(header)]
    return {"paths": [red.place(path, PATH_MAX) for path in paths[:LOOKUPS]], "files": len(paths), "bytes": red.size(patch)}


def edit_args(data: dict, response) -> dict:
    patch = data.get("command")
    if isinstance(patch, str) and not first_text(data, PATH_KEYS):
        return patch_args(patch)
    args = {"path": red.place(first_text(data, PATH_KEYS), PATH_MAX)}
    edits = data.get("edits") if isinstance(data.get("edits"), list) else None
    parts = [e for e in edits if isinstance(e, dict)] if edits is not None else [data]
    args.update(old_bytes=sum(sizes(part, OLD_KEYS) for part in parts), new_bytes=sum(sizes(part, NEW_KEYS) for part in parts))
    if edits is not None:
        args["edits"] = len(edits)
    if data.get("replace_all") is True:
        args["replace_all"] = True
    return args


def length(data: dict, names):
    """The length of the first of `names` that is a string, or None: a pattern, a query, a description."""
    text = first_text(data, names)
    return len(text) if text is not None else None


def search_args(data: dict, response) -> dict:
    return {"pattern_chars": length(data, ("pattern", "query", "regex")), "path": red.place(first_text(data, PATH_KEYS), PATH_MAX),
            "glob_chars": length(data, ("glob", "include"))}


def list_args(data: dict, response) -> dict:
    return {"path": red.place(first_text(data, PATH_KEYS), PATH_MAX)}


def skill_args(data: dict, response) -> dict:
    return {"args_chars": len(data["args"])} if isinstance(data.get("args"), str) else {}


def agent_args(data: dict, response) -> dict:
    args = {"description_chars": length(data, ("description",))}
    if isinstance(data.get("prompt"), str):
        args["prompt_chars"] = len(data["prompt"])
    if pick(data, "run_in_background", "background") is True:
        args["background"] = True
    return args


def web_args(data: dict, response) -> dict:
    """The length of a search, and the host of an address: never its path, its query string, its
    fragment or its user part."""
    args = {"query_chars": length(data, ("query", "search_term", "q"))}
    url = data.get("url")
    if isinstance(url, str):
        try:
            parts = urlsplit(url[:red.SCAN])  # only the start of an address is read
            host = (parts.hostname or "") + (f":{parts.port}" if parts.port else "")
            if len(url) > red.SCAN and urlsplit(url[:red.SCAN + 1]).netloc != parts.netloc:
                host = None  # the authority runs past what was read: what looks like a host can be the user part
        except ValueError:
            host = None
        if host:
            args["host"] = red.keep(host, TEXT_MAX)
    return args


def key_args(data: dict, response) -> dict:
    """An MCP tool or a tool this module does not know: the names of the top-level keys of its
    input and the size of each value, never a value. A name that does not read as an argument's
    name is replaced by its length."""
    keys = {}
    for name, value in list(data.items())[:20]:
        if isinstance(value, str):
            length = len(value)
        else:
            try:
                length = len(json.dumps(value, ensure_ascii=False))
            except (TypeError, ValueError):
                length = None
        keys[name if isinstance(name, str) and KEY.match(name) and not red.secret(name) else f"[{len(str(name))} chars]"] = length
    return {"keys": keys}


SUMMARIES = {"shell": shell_args, "read": read_args, "write": write_args, "edit": edit_args, "search": search_args,
             "list": list_args, "skill": skill_args, "agent": agent_args, "web": web_args, "mcp": key_args,
             "other": key_args}


# --- how a tool call ended: derived facts, never the output --------------------------------

def outcome(event: dict, agent: str, failed: bool, kind: str) -> dict:
    """ok, exit, error_chars and interrupted, as far as the harness says. Of an error, its length
    only: the message can quote what the tool was given (the text of an edit) or what a command
    printed. A shell command's exit status is read from an error whose first line is only that
    (`Exit code 1`).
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
            facts["error_chars"] = len(error)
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
                    facts["model"] = label(model)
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
                    facts["model"] = label(payload["model"])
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
            facts["model"] = label(model)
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
    kind = tool_class(tool, agent)  # from the name as sent; what is written is the name as label() takes it
    patch = patch_of(data) if kind == "shell" else None
    if patch is not None:
        kind, data = "edit", {"command": patch}
    fields = {"tool": label(tool), "tool_class": kind, "tool_use_id": ident(pick(event, "tool_use_id", "toolUseId"))}
    fields.update(outcome(event, agent, failed, kind))
    fields["duration_ms"] = whole(pick(event, "duration_ms", "durationMs"))
    if kind == "skill":
        fields["skill"] = label(data.get("skill"))
    if kind == "agent":
        result = response if isinstance(response, dict) else {}
        fields.update(
            subagent_type=label(pick(data, "subagent_type") or pick(result, "subagent_type", "agentType")),
            sub_id=ident(pick(result, "agentId", "subagent_id")),
            sub_model=label(result.get("resolvedModel")),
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
                item["query"] = red.query(item["query"], lookup.QUERY_MAX)
            if "paths" in item:
                item["paths"] = [red.place(str(path), PATH_MAX) for path in item["paths"][:LOOKUPS]]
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
              "cwd": red.place(cwd, PATH_MAX), "repo": repo_of(cwd)}
    fields = {}
    if kind == "session_start":
        fields.update(source=label(event.get("source")), model=label(event.get("model")))
        fields["instructions"] = log_instructions.found(agent, cwd) or None
    elif kind in ("session_end", "turn_end"):
        fields.update(reason=label(event.get("reason")), model=label(event.get("model")))
        facts = transcript_facts(pick(event, "transcript_path", "transcriptPath"), agent)
        fields.update({key: value for key, value in facts.items() if fields.get(key) is None})
    elif kind == "prompt":
        prompt = event.get("prompt")
        if isinstance(prompt, str):  # how long, and the command when it is one: never the text
            command = COMMAND.match(prompt)
            command = command.group(1) if command else None
            fields.update(prompt_chars=len(prompt), command=f"[{len(command)} chars]" if command and red.token(command) else command)
        fields["model"] = label(event.get("model"))
    elif kind == "tool":
        failed = name.replace("_", "").lower() == "posttoolusefailure"
        fields.update(tool_record(event, agent, failed, brain))
        fields["model"] = label(event.get("model"))
    else:  # subagent_start, subagent_stop
        fields.update(agent_id=ident(pick(event, "agent_id", "subagentId")),
                      agent_type=label(pick(event, "agent_type", "subagentType")))
        if kind == "subagent_stop":
            fields["model"] = transcript_facts(event.get("agent_transcript_path"), agent).get("model")
    # An event from inside a subagent. Claude Code runs a subagent in its parent's session and
    # marks the subagent's tool calls with agent_id. Grok gives a subagent a session of its own,
    # whose id is the subagent's id, and marks every event of that session with subagentType.
    if agent == "grok":
        inside = record["session"] if event.get("subagentType") and kind != "subagent_start" else None  # already an id as ident() writes it
    else:
        inside = ident(event.get("agent_id")) if kind not in ("subagent_start", "subagent_stop") else None
    if inside:
        fields.update(in_subagent=True, agent_id=inside)
    fields.setdefault("agent_type", label(pick(event, "agent_type", "subagentType")))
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
