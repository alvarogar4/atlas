"""Brain lookups in a tool call: what an agent searched for or read in the user's notes.

When a tool call searched or read the brain (the folder ATLAS_BRAIN_PATH names), its log record
gets a `lookup` list, one item per search or read: kind (qmd_query, qmd_search, grep, obsidian,
read), the tool, the query or pattern, brain-relative paths, and the exit status and hit count
when the agent gives them. The search phrase is kept on purpose: it is what the report on how
agents find notes is about. A path is kept only when it resolves inside the brain. What never
goes in: the command line a lookup was found in (a heredoc or a here-string can carry a whole
note: a command with one yields no lookup at all) or the tool's output.
"""
import os
import re
import shlex

QUERY_MAX = 300  # characters kept of a search phrase, the mark of a cut included
SCAN = 4096      # characters of a command line the parser reads
CHECKS = 64      # paths of one tool call that are looked up in the brain
FILE_KEYS = ("file_path", "target_file", "path")  # where a read tool names its file
SEARCHERS = {"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"}
READERS = {"cat", "sed", "head", "tail", "less", "more", "bat", "nl", "awk", "wc"}
OPERATOR = ";&|()\n"  # the characters of an operator, when no quote or backslash covers them
OP, WORD, QUOTED = "op", "word", "quoted"  # the kinds of lex()'s tokens
# The header a harness puts before a command's output when it reports the exit status in text.
HEADER_EXIT = re.compile(r"(?:Exit code|Process exited with code)[: ]+(\d{1,9})\b", re.A)


class Brain:
    def __init__(self, path: str, qmd: str, obsidian: str):
        self.root = os.path.realpath(path)
        self.spellings = sorted({path.rstrip("/"), self.root}, key=len, reverse=True)
        self.qmd = qmd
        self.obsidian = obsidian
        self.vaults = {os.path.basename(self.root), os.path.basename(path.rstrip("/"))}
        self.left = CHECKS

    def rel(self, path: str, cwd: str, guess: bool = True):
        """Brain-relative path, or None when the path is outside the brain. Each call asks the
        file system: after CHECKS of them for one tool call the answer is None. `guess` takes a
        relative path that names nothing in `cwd` and a file of the brain as the brain's (a read
        only: a search keeps its phrase, so it needs the path itself to be in the brain)."""
        if self.left <= 0:
            return None
        self.left -= 1
        if path.startswith("qmd://"):
            # QMD's own name for a note, qmd://<collection>/<path>. The collection's name says
            # nothing here: the note is the brain's when that path is a file in the brain.
            inside = os.path.realpath(os.path.join(self.root, path[6:].partition("/")[2]))
            return os.path.relpath(inside, self.root) if inside.startswith(self.root + os.sep) and os.path.isfile(inside) else None
        full = os.path.realpath(os.path.join(cwd, os.path.expanduser(path)))
        if full == self.root or full.startswith(self.root + os.sep):
            return os.path.relpath(full, self.root)
        # Claude Code reports the session's folder, not the shell's after a `cd` into the brain:
        # a relative path that exists in the brain is taken as the brain's.
        if (guess and path and not os.path.isabs(path) and not path.startswith(("~", ".."))
                and not os.path.exists(os.path.join(cwd, path))):
            inside = os.path.realpath(os.path.join(self.root, path))
            if inside.startswith(self.root + os.sep) and os.path.exists(inside):
                return os.path.relpath(inside, self.root)
        return None

    def mentioned(self, text: str) -> bool:
        return any(s and s in text for s in self.spellings)


def lex(command: str, partial: bool = False) -> list:
    """The shell words and operators of a command line, as (text, kind) pairs: kind is OP for an
    operator (a run of `;&|()` and newlines that no quote or backslash covers), WORD for a word
    written plainly and QUOTED for one with a quote or a backslash in it, whose text is the word
    with them removed. Only the start of a long command is read. A backslash before a newline
    joins the two lines; a `#` that starts a word starts a comment, to the end of its line; `&` and
    `|` next to `<` or `>` belong to the redirection (`2>&1`, `&>f`, `>|f`); $'..' is read like '..'
    with `\'` for a quote, and any other backslash kept as it is. An unclosed quote or a backslash at the end
    raises ValueError; with `partial`, the reading stops there and keeps the tokens before it (a
    commit message opened with `"$(cat <<'EOF'` still gives `git commit -m`)."""
    if len(command) > SCAN:
        command = command[:SCAN]
        command = command[:command.rfind(" ") + 1]  # without the word the cut falls in
    found, word, kind, i, n, last = [], [], None, 0, len(command), ""
    try:
        while i < n:
            c = command[i]
            if c == "\\":
                if command.startswith("\n", i + 1) or command.startswith("\r\n", i + 1):
                    i += 2 if command[i + 1] == "\n" else 3  # a line that goes on
                    continue
                if i + 1 >= n:
                    raise ValueError("no escaped character")
                word.append(command[i + 1])
                kind, last, i = QUOTED, "", i + 2
            elif c == "'" or (c == "$" and command.startswith("'", i + 1)):
                ansi = c == "$"
                i += 2 if ansi else 1
                while True:
                    if i >= n:
                        raise ValueError("no closing quotation")
                    if command[i] == "'":
                        break
                    if ansi and command[i] == "\\" and i + 1 < n:
                        if command[i + 1] != "'":
                            word.append("\\")  # kept: a QMD query's `\n` is read later
                        i += 1
                    word.append(command[i])
                    i += 1
                kind, last, i = QUOTED, "", i + 1
            elif c == '"':
                i += 1
                while True:
                    if i >= n:
                        raise ValueError("no closing quotation")
                    if command[i] == '"':
                        break
                    if command[i] == "\\" and i + 1 < n and command[i + 1] in '"\\$`\n':
                        i += 1
                        if command[i] == "\n":
                            i += 1
                            continue
                    word.append(command[i])
                    i += 1
                kind, last, i = QUOTED, "", i + 1
            elif c in " \t\r":
                if kind:
                    found.append(("".join(word), kind))
                word, kind, last, i = [], None, "", i + 1
            elif c == "#" and not kind:
                end = command.find("\n", i)
                i = n if end < 0 else end
            elif c in OPERATOR and not (c in "&|" and last in ("<", ">")) and not (c == "&" and command.startswith(">", i + 1)):
                if kind:
                    found.append(("".join(word), kind))
                end = i
                while end < n and command[end] in OPERATOR:
                    end += 1
                found.append((command[i:end], OP))
                word, kind, last, i = [], None, "", end
            else:
                word.append(c)
                kind, last, i = kind or WORD, c, i + 1
        if kind:
            found.append(("".join(word), kind))
    except ValueError:
        if not partial:
            raise
    return found


def commands(command: str, partial: bool = True) -> list:
    """The simple commands of a command line as shell words, for the programs it runs and its
    lookups: what stands before its first `<<` (a heredoc or a here-string carries text), read up
    to an unclosed quote (with `partial`; else that raises ValueError). A `(` starts a command of
    its own (a subshell, `$(..)`, `<(..)`) and the words after its `)` go on with the command it
    stood in; `((..))` and `name=(..)` hold no command, and their words are dropped. Inside
    `[[ .. ]]` an operator is a word of the test. The reading stops at a `case`: its patterns
    (`a|b)`) look like commands, so a command line with one keeps only the commands before it."""
    current, outer, skip, test = [], [], 0, False
    found = [current]
    for text, kind in lex(command.partition("<<")[0], partial):
        if kind == WORD and text == "case":
            if not skip:
                current.append(text)
            break
        if kind != OP or test:
            if not skip:
                current.append(text)
            if kind == WORD:
                test = text == "[[" or (test and text != "]]")
            continue
        for i, c in enumerate(text):
            if skip:
                skip += {"(": 1, ")": -1}.get(c, 0)
            elif c == "(" and (text.startswith("((", i) or (current and current[-1].endswith("="))):
                skip = 1  # arithmetic or an array: words, no command
            elif c == "(":
                outer.append(current)
                current = []
                found.append(current)
            elif c == ")" and outer:
                current = outer.pop()
                if not current:  # after a subshell: redirections, no command
                    current = []
            else:
                current = []
                found.append(current)
    return [argv for argv in found if argv]


def words(command: str) -> list:
    """Shell words of a command, split into simple commands, for its lookups; nothing for a
    command with a heredoc or a here-string: it carries text (often a note being written)."""
    return [] if "<<" in command else commands(command, partial=False)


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
    folders = {}

    def in_brain() -> bool:
        if here not in folders:
            folders[here] = brain.rel(here, "/", guess=False) is not None
        return folders[here]

    try:
        commands = list(words(command))
    except ValueError:
        return events
    for argv in commands:
        first = 0
        while first < len(argv) and re.match(r"^\w+=", argv[first], re.A):
            first += 1  # VAR=value prefixes
        argv = argv[first:]
        if not argv:
            continue
        name = os.path.basename(argv[0])
        args = argv[1:]
        if name == "cd" and args:
            here = os.path.join(here, os.path.expanduser(args[0]))
            continue
        # QMD and Obsidian can serve other vaults: count them only when they are the brain's. A QMD
        # search is the brain's when each collection it names with -c is named like the brain's
        # folder; with none named it searches every collection, which says nothing.
        is_qmd = (brain.qmd and argv[0] == brain.qmd) or (
            (name == "qmd" or re.match(r"^\$\{?\w+\}?$", argv[0], re.A)) and in_brain())
        if is_qmd and args and args[0] in ("query", "search", "vsearch", "get"):
            sub, rest = args[0], args[1:]
            operand, _ = first_operand(rest, ("-n", "-c", "--format", "--collection", "--min-score"))
            if sub == "get":
                # A note is named by its path, with or without a line number, or by QMD's own
                # name for it. One that is not a file of the brain (a file outside it, a
                # document id) is not a read of the brain.
                path = brain.rel(re.sub(r":\d+\Z", "", operand, flags=re.A), here) if operand and not operand.startswith("#") else None
                if path:
                    events.append({"kind": "read", "tool": "qmd", "paths": [path]})
                continue
            named = [rest[i + 1] for i, a in enumerate(rest[:-1]) if a in ("-c", "--collection")]
            named += [a.partition("=")[2] for a in rest if a.startswith("--collection=")]
            if not named or any(c not in brain.vaults for c in named):
                continue
            kind = "qmd_search" if sub == "search" else "qmd_query"
            events.append({"kind": kind, "tool": "qmd", "query": (operand or "").replace("\\n", "\n")})
            continue
        if (brain.obsidian and argv[0] == brain.obsidian) or name.lower() == "obsidian":
            sub = next((a for a in args if "=" not in a and not a.startswith("-")), "")
            opts = dict(a.split("=", 1) for a in args if "=" in a)
            if opts.get("vault") not in brain.vaults:
                continue
            if sub in ("search", "search:context", "backlinks", "links", "tags", "tag", "read", "files", "outline"):
                event = {"kind": "read" if sub == "read" else "obsidian", "tool": f"obsidian {sub}"}
                if opts.get("query") or opts.get("name"):
                    event["query"] = opts.get("query") or opts.get("name")
                if opts.get("path"):
                    path = brain.rel(opts["path"], here)
                elif opts.get("file"):  # a note's name, with or without .md, from the vault's root
                    path = brain.rel(opts["file"] if opts["file"].endswith(".md") else opts["file"] + ".md", brain.root)
                else:
                    path = None
                if path:
                    event["paths"] = [path]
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
            touched = in_brain() if not targets else any(brain.rel(t, here, guess=False) is not None for t in targets)
            if touched and pattern:
                events.append({"kind": "grep", "tool": name, "query": pattern})
            continue
        if name in READERS:
            if any(a.startswith(">") or a in ("-i", "--in-place") for a in args):
                continue  # writes a file (`cat > note.md`, `sed -i`): not a lookup
            paths = [brain.rel(a, here) for a in args if a.endswith(".md") and not a.startswith("-")]
            paths = [p for p in paths if p]
            if paths:
                events.append({"kind": "read", "tool": name, "paths": paths})
    return events


def tool_events(event: dict, brain: Brain, kind: str):
    """The lookups of one tool call. `kind` is the tool's class in the log (`shell`, `read` or
    `search`): every tool of a class is read the same way, whatever its harness calls it."""
    name = event.get("tool_name") or event.get("toolName") or ""
    data = event.get("tool_input") or event.get("toolInput") or {}
    cwd = event.get("cwd") or os.getcwd()
    if not isinstance(data, dict):
        return []
    brain.left = CHECKS
    if kind == "shell":
        command = data.get("command") or data.get("cmd") or ""
        if isinstance(command, list):
            command = shlex.join(str(c) for c in command)
        cwd = data.get("cwd") or data.get("workdir") or cwd
        return shell_events(command, cwd, brain)
    if kind == "read":
        path = brain.rel(next((data[key] for key in FILE_KEYS if data.get(key)), ""), cwd)
        return [{"kind": "read", "tool": name, "paths": [path]}] if path and path.endswith(".md") else []
    if kind == "search":
        where = data.get("path") or cwd
        if brain.rel(where, cwd, guess=False) is None:
            return []
        return [{"kind": "grep", "tool": name, "query": str(data.get("pattern") or data.get("query") or "")}]
    return []


def header_exit(response: str):
    """The exit status in the header a harness writes before a command's output (Codex:
    `Exit code: 0`, `Wall time: ...`, `Output:`), or None. Only that header is read: text that the
    command itself printed can say anything."""
    head, marker, _ = response[:400].partition("\nOutput:")
    found = HEADER_EXIT.search(head) if marker else None
    return int(found.group(1)) if found else None


def outcome(event: dict):
    """Exit code and number of output lines, when the agent reports them. Never the output itself.
    Grok sends a command's output as a list of byte values. A result that is plain text (Codex)
    is the command's own output: no exit code is read from it."""
    response = event.get("tool_response")
    if response is None:
        response = event.get("toolResult")
    code, lines = None, None
    if isinstance(response, dict):
        code = response.get("exit_code", response.get("exitCode"))
        if response.get("returnCodeInterpretation") == "No matches found":
            code = 1
        out = response.get("stdout", response.get("output"))
        if isinstance(out, list) and all(isinstance(b, int) and 0 <= b < 256 for b in out):
            out = bytes(out).decode("utf-8", "replace")
        if isinstance(out, str):
            lines = len(out.splitlines())
    return code, lines
