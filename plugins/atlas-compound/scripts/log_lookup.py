"""Brain lookups in a tool call: what an agent searched for or read in the user's notes.

When a tool call searched or read the brain (the folder ATLAS_BRAIN_PATH names), its log record
gets a `lookup` list, one item per search or read: kind (qmd_query, qmd_search, grep, obsidian,
read), the tool, the query or pattern, brain-relative paths, and the exit status and hit count
when the agent gives them. What never goes in: the command line a lookup was found in (a heredoc
can carry a whole note: a command with one yields no lookup at all) or the tool's output.
"""
import os
import re
import shlex

QUERY_MAX = 300
SEARCHERS = {"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"}
READERS = {"cat", "sed", "head", "tail", "less", "more", "bat", "nl", "awk", "wc"}
SEPARATORS = {"&&", "||", ";", "|", "&", "(", ")", "\n"}
# The header a harness puts before a command's output when it reports the exit status in text.
HEADER_EXIT = re.compile(r"(?:Exit code|Process exited with code)[: ]+(\d+)")


class Brain:
    def __init__(self, path: str, qmd: str, obsidian: str):
        self.root = os.path.realpath(path)
        self.spellings = sorted({path.rstrip("/"), self.root}, key=len, reverse=True)
        self.qmd = qmd
        self.obsidian = obsidian
        self.vaults = {os.path.basename(self.root), os.path.basename(path.rstrip("/"))}

    def rel(self, path: str, cwd: str):
        """Brain-relative path, or None when the path is outside the brain."""
        if path.startswith("qmd://"):
            return path  # QMD's own name for a note: its collection path says where the file is
        full = os.path.realpath(os.path.join(cwd, os.path.expanduser(path)))
        if full == self.root or full.startswith(self.root + os.sep):
            return os.path.relpath(full, self.root)
        # Claude Code reports the session's folder, not the shell's after a `cd` into the brain:
        # a relative path that exists in the brain is taken as the brain's.
        if (path and not os.path.isabs(path) and not path.startswith(("~", ".."))
                and not os.path.exists(os.path.join(cwd, path))):
            inside = os.path.realpath(os.path.join(self.root, path))
            if inside.startswith(self.root + os.sep) and os.path.exists(inside):
                return os.path.relpath(inside, self.root)
        return None

    def mentioned(self, text: str) -> bool:
        return any(s and s in text for s in self.spellings)


def clip(text: str) -> str:
    return text if len(text) <= QUERY_MAX else text[:QUERY_MAX] + "..."


def words(command: str):
    """Shell words of a command, split into simple commands; nothing for a command with a heredoc.
    $'..' quoting becomes '..'."""
    if re.search(r"(?<!<)<<(?!<)", command):
        return  # a heredoc carries text (often a note being written): log nothing from it
    command = command.replace("$'", "'")
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    lexer.commenters = ""
    current = []
    for token in lexer:
        if token in SEPARATORS or set(token) <= set(";&|()\n"):
            if current:
                yield current
            current = []
        else:
            current.append(token)
    if current:
        yield current


def first_operand(args, takes_value=("-e", "-f", "-g", "-m", "-A", "-B", "-C", "-t", "--glob", "--type")):
    skip = False
    for i, a in enumerate(args):
        if skip:
            skip = False
            continue
        if a in ("-e", "--regexp") and i + 1 < len(args):
            return args[i + 1], args[i + 2:]
        if a.startswith("-"):
            skip = a in takes_value
            continue
        return a, args[i + 1:]
    return None, []


def shell_events(command: str, cwd: str, brain: Brain):
    events = []
    here = cwd
    try:
        commands = list(words(command))
    except ValueError:
        return events
    for argv in commands:
        while argv and re.match(r"^\w+=", argv[0]):
            argv = argv[1:]  # VAR=value prefixes
        if not argv:
            continue
        name = os.path.basename(argv[0])
        args = argv[1:]
        if name == "cd" and args:
            here = os.path.join(here, os.path.expanduser(args[0]))
            continue
        in_brain = brain.rel(here, "/") is not None
        # QMD and Obsidian can serve other vaults: count them only when they are the brain's.
        is_qmd = (brain.qmd and argv[0] == brain.qmd) or (in_brain and (
            name == "qmd" or re.match(r"^\$\{?\w+\}?$", argv[0])))
        if is_qmd and args and args[0] in ("query", "search", "vsearch", "get"):
            sub, rest = args[0], args[1:]
            operand, _ = first_operand(rest, ("-n", "-c", "--format", "--collection", "--min-score"))
            if sub == "get":
                if operand:
                    events.append({"kind": "read", "tool": "qmd", "paths": [operand]})
                continue
            kind = "qmd_search" if sub == "search" else "qmd_query"
            events.append({"kind": kind, "tool": "qmd", "query": clip((operand or "").replace("\\n", "\n"))})
            continue
        if (brain.obsidian and argv[0] == brain.obsidian) or name.lower() == "obsidian":
            sub = next((a for a in args if "=" not in a and not a.startswith("-")), "")
            opts = dict(a.split("=", 1) for a in args if "=" in a)
            if opts.get("vault") not in brain.vaults:
                continue
            if sub in ("search", "search:context", "backlinks", "links", "tags", "tag", "read", "files", "outline"):
                event = {"kind": "read" if sub == "read" else "obsidian", "tool": f"obsidian {sub}"}
                if opts.get("query") or opts.get("name"):
                    event["query"] = clip(opts.get("query") or opts.get("name"))
                if opts.get("path") or opts.get("file"):
                    event["paths"] = [p for p in [brain.rel(opts["path"], here) if opts.get("path") else opts["file"]] if p]
                events.append(event)
            continue
        if name == "git" and args[:1] == ["grep"]:
            name, args = "grep", args[1:]
        if name in SEARCHERS:
            pattern, rest = first_operand(args)
            if name in ("find", "fd"):
                names = [args[i + 1] for i, a in enumerate(args[:-1]) if a in ("-name", "-iname", "-path")]
                targets = [a for a in args if not a.startswith("-")][:1] if name == "find" else rest
                pattern = names[0] if names else (pattern if name == "fd" else None)
            else:
                targets = rest
            touched = in_brain if not targets else any(brain.rel(t, here) is not None for t in targets)
            if touched and pattern:
                events.append({"kind": "grep", "tool": name, "query": clip(pattern)})
            continue
        if name in READERS:
            if any(a.startswith(">") or a in ("-i", "--in-place") for a in args):
                continue  # writes a file (`cat > note.md`, `sed -i`): not a lookup
            paths = [brain.rel(a, here) for a in args if a.endswith(".md") and not a.startswith("-")]
            paths = [p for p in paths if p]
            if paths:
                events.append({"kind": "read", "tool": name, "paths": paths})
    return events


def tool_events(event: dict, brain: Brain):
    name = event.get("tool_name") or event.get("toolName") or ""
    data = event.get("tool_input") or event.get("toolInput") or {}
    cwd = event.get("cwd") or os.getcwd()
    if not isinstance(data, dict):
        return []
    if name in ("Bash", "run_terminal_command", "exec_command", "shell"):
        command = data.get("command") or data.get("cmd") or ""
        if isinstance(command, list):
            command = shlex.join(str(c) for c in command)
        cwd = data.get("cwd") or data.get("workdir") or cwd
        return shell_events(command, cwd, brain)
    if name in ("Read", "read_file"):
        path = brain.rel(data.get("file_path") or data.get("target_file") or "", cwd)
        return [{"kind": "read", "tool": name, "paths": [path]}] if path and path.endswith(".md") else []
    if name in ("Grep", "Glob", "grep"):
        where = data.get("path") or cwd
        if brain.rel(where, cwd) is None:
            return []
        return [{"kind": "grep", "tool": name, "query": clip(str(data.get("pattern") or ""))}]
    return []


def header_exit(response: str):
    """The exit status in the header a harness writes before a command's output (Codex:
    `Exit code: 0`, `Wall time: ...`, `Output:`), or None. Only that header is read: text that the
    command itself printed can say anything."""
    head, marker, _ = response[:400].partition("\nOutput:")
    found = HEADER_EXIT.search(head) if marker else None
    return int(found.group(1)) if found else None


def outcome(event: dict):
    """Exit code and number of output lines, when the agent reports them. Never the output itself."""
    response = event.get("tool_response")
    if response is None:
        response = event.get("toolResult")
    code, lines = None, None
    if isinstance(response, dict):
        code = response.get("exit_code", response.get("exitCode"))
        if response.get("returnCodeInterpretation") == "No matches found":
            code = 1
        out = response.get("stdout", response.get("output"))
        if isinstance(out, str):
            lines = len(out.splitlines())
    elif isinstance(response, str):
        code = header_exit(response)
    return code, lines
