"""Read-only inventory of what an agent was told to remember and how it was told to work.

    uv run --no-project --quiet python -I inventory.py              the default scope, as a table
    uv run --no-project --quiet python -I inventory.py --entries    the table, with every entry and its id
    uv run --no-project --quiet python -I inventory.py --json       everything, as JSON
    uv run --no-project --quiet python -I inventory.py --only --memory DIR --file PATH    only the named paths

The default scope, and nothing else, is opened:
    global    ~/.claude/CLAUDE.md and ~/.claude/rules/**/*.md; ~/.codex/AGENTS.md, ~/.grok/AGENTS.md
              and ~/.gemini/GEMINI.md when they exist
    repo      CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, AGENTS.md and .claude/rules/**/*.md at the
              root of the repository that holds the current folder
    memory    ~/.claude/projects/<project>/memory/**/*.md of the current project

Options (each one repeatable, except the switches):
    --repo DIR        one more repository
    --project NAME    the memory of one more project, by its folder name under ~/.claude/projects;
                      `all` for every project that has memory
    --memory DIR      a memory folder anywhere: one that was moved, a subagent's, another agent's
    --file PATH       one more instruction or rules file, or a folder of them
    --only            leave the default scope out and read only what the options above name
    --entries         add every entry to the table
    --json            print JSON in place of the table

A file reached through a link is listed once, under the first path found, with the real file and the
other paths next to it. Entries are split on headings and top-level list items; an id is a letter for
the kind of file (m memory, i instructions, r rules) and four hex digits made from the file and the
entry's own text, so it stays the same until that entry or its file's path changes; entries that get
the same digits are numbered (x, x-2). A value that looks like a secret is never printed: the output
names the file and the line.

Never read: session transcripts, settings files, anything a file merely mentions (for a path under the
home folder or next to the file, only whether it exists is checked). Nothing is written, anywhere.
Standard library only, Python 3.11 or later. `~/.claude` is `CLAUDE_CONFIG_DIR` when that is set.
"""
import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

LOAD_LINES = 200                 # of MEMORY.md, the first 200 lines load ...
LOAD_BYTES = 25_000              # ... or the first "25KB", whichever comes first: read here as 25,000 bytes
LONG_LINES = 200                 # the size Claude Code's documentation advises for one instruction file
SKIP_BYTES = 4 * 1024 * 1024     # Claude Code skips an instruction file over 4 MiB; so does this tool
MAX_FILES = 2000                 # per folder, so a wrong --file or --memory cannot walk a whole disk
MAX_DEPTH = 6
MAX_COMPARED = 3000              # entries compared for near-duplicates
ID_WIDTH = 4
QUOTE = 120
PREFIX = {"memory-index": "m", "memory": "m", "instructions": "i", "rules": "r"}
MASK = "[secret removed]"

HEADING = re.compile(r" {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")
ITEM = re.compile(r" *(?:[-*+]|\d{1,9}[.)])[ \t]+\S")
MARKER = re.compile(r"^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+")
FENCE = re.compile(r" {0,3}(`{3,}|~{3,})")
BREAK = re.compile(r" {0,3}([-*_])(?: *\1){2,} *$")
MD_LINK = re.compile(r"\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
CODE_PATH = re.compile(r"`(~/[^`\s]+|/[^`\s]+)`")
WORD = re.compile(r"[a-z0-9]+")
STOP = frozenset("the and for with that this not are was but you your use when from into all any can has have "
                 "its out one over then than them they always never must should will before after only also".split())

# Shapes of secrets. The value is never printed: a hit becomes a finding with the file and the line.
SECRETS = (
    ("a private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), 0),
    ("a token", re.compile(
        r"\b(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}"
        r"|\bxox[abeprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}"
        r"|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}"), 0),
    ("a password or key written out", re.compile(
        r"(?i)\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\b[\"'`]?\s*[:=]\s*[\"'`]?"
        r"((?=[^\s\"'`]*[0-9])(?=[^\s\"'`]*[A-Za-z])[^\s\"'`/]{12,})"), 1),
)


def mask(text: str) -> str:
    """The text with every value that looks like a secret replaced."""
    for _, pattern, group in SECRETS:
        text = pattern.sub(lambda m: m.group(0).replace(m.group(group), MASK) if group else MASK, text)
    return text


def secret_kinds(line: str) -> list:
    return [name for name, pattern, _ in SECRETS if pattern.search(line)]


# --- where things are ----------------------------------------------------------------------

def home() -> Path:
    return Path.home()


def claude_dir() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or home() / ".claude").expanduser()


def show(path) -> str:
    """A path as people read it: the home folder is ~."""
    text, base = str(path), str(home())
    return "~" + text[len(base):] if text == base or text.startswith(base + os.sep) else text


def encode(path) -> str:
    """The folder name Claude Code gives a project under projects/. The documentation does not
    state the rule; this is what the folders look like: every character that is not a letter or
    a digit becomes a dash. A guess, so the caller checks that the folder exists."""
    return re.sub(r"[^A-Za-z0-9]", "-", str(path))


def toplevel(folder: Path):
    """The root of the git working tree that holds a folder, or None."""
    try:
        out = subprocess.run(["git", "-C", str(folder), "rev-parse", "--show-toplevel"],
                             capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return Path(out.stdout.strip()) if out.returncode == 0 and out.stdout.strip() else None


def project_names() -> list:
    """The projects that have a memory folder. Only names are listed: a project's own folder,
    where its transcripts sit, is never listed and never opened."""
    root = claude_dir() / "projects"
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return []
    return [name for name in names if (root / name / "memory").is_dir()]


def current_project(folder: Path, names: list):
    """The project folder name of the current folder, or None, and the names that were tried.
    All worktrees of a repository share one memory folder, so the main checkout comes first."""
    tried = []
    if os.environ.get("CLAUDE_CONFIG_DIR") and os.environ.get("CLAUDE_CODE_PROJECT_DIR_NAME"):
        tried.append(os.environ["CLAUDE_CODE_PROJECT_DIR_NAME"])
    for path in (cc.main_checkout(folder), toplevel(folder), folder):
        if path and encode(path) not in tried:
            tried.append(encode(path))
    return next((name for name in tried if name in names), None), tried


# --- reading one file ------------------------------------------------------------------------

def read_regular(path: Path) -> bytes:
    """The bytes of a regular file. Anything else (a folder, a named pipe, a device) is refused
    without being read, and opening never blocks."""
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0))
    with open(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError(0, "not a regular file")
        return f.read()


def loaded_part(data: bytes) -> dict:
    """How much of a MEMORY.md loads at session start: whole lines, up to 200 of them and up to
    25,000 bytes, whichever limit is reached first."""
    lines = data.splitlines(keepends=True)
    count = used = 0
    cut = None
    for line in lines:
        if count == LOAD_LINES:
            cut = "lines"
            break
        if used + len(line) > LOAD_BYTES:
            cut = "bytes"
            break
        count += 1
        used += len(line)
    return {"lines": count, "bytes": used, "of_lines": len(lines), "of_bytes": len(data), "cut": cut}


def frontmatter(lines: list):
    """The simple `key: value` pairs of a YAML block at the top of a file, and the index of the
    first line after it. Values are kept as written; a key with a list under it has value ''."""
    if not lines or lines[0].strip() != "---":
        return {}, 0
    for end in range(1, len(lines)):
        if lines[end].strip() in ("---", "..."):
            found = {}
            for line in lines[1:end]:
                m = re.match(r"([A-Za-z_][\w-]*):\s*(.*)$", line)
                if m:
                    found[m.group(1)] = m.group(2).strip().strip("\"'")
            return found, end + 1
    return {}, 0


def split_entries(lines: list, start: int = 0) -> list:
    """The entries of a Markdown text from line index `start`: one per top-level list item (with
    the lines nested under it) and one per run of other text between headings and list items.
    Headings are not entries: they name the section an entry sits in. Fenced code stays whole."""
    entries, section, cur, fence, blank = [], [], None, None, True

    def close():
        nonlocal cur
        if cur:
            entries.append(cur)
            cur = None

    def begin(i, kind, indent=0):
        return {"start": i, "end": i, "kind": kind, "indent": indent, "section": " > ".join(t for _, t in section)}

    for i in range(start, len(lines)):
        line = lines[i].expandtabs(4)
        mark = FENCE.match(line)
        if fence or mark:
            if fence is None:
                fence = mark.group(1)
            elif mark and mark.group(1)[0] == fence[0] and len(mark.group(1)) >= len(fence) and line.strip() == mark.group(1):
                fence = None
            cur = cur or begin(i, "text")
            cur["end"], blank = i, False
            continue
        if not line.strip():
            blank = True
            continue
        indent = len(line) - len(line.lstrip(" "))
        nested = bool(cur and cur["kind"] == "item" and indent > cur["indent"])
        if BREAK.match(line) and not nested:
            close()
            blank = True
            continue
        head = HEADING.match(line)
        if head and not nested:
            close()
            level = len(head.group(1))
            section = [s for s in section if s[0] < level] + [(level, head.group(2))]
            blank = False
            continue
        if ITEM.match(line) and not nested:
            close()
            cur = begin(i, "item", indent)
        elif cur and (cur["kind"] == "text" or nested or not blank):
            cur["end"] = i               # the text run goes on; a list item takes its nested and wrapped lines
        else:
            close()
            cur = begin(i, "text")
        blank = False
    close()
    return entries


def base_id(kind: str, key: str, norm: str) -> str:
    """An entry's id before repeats are numbered: the kind's letter and four hex digits made from
    the file (its real path, ~ for the home folder) and the entry's text with spacing evened out.
    Nothing else goes in. Two entries that get the same digits are numbered in file order (x, x-2),
    so only then can an edit to one change the id of the other: the second loses its number."""
    return PREFIX[kind] + "-" + hashlib.sha256(f"{key}\n{norm}".encode()).hexdigest()[:ID_WIDTH]


def referenced(text: str, folder: Path) -> list:
    """The paths an entry names that can be checked: Markdown link targets without a scheme, and
    paths in backticks, when they are relative to the file or sit under the home folder. Only
    whether each one exists is looked up; none is opened."""
    found, base = [], str(home())
    targets = [(t, True) for t in MD_LINK.findall(text)] + [(t, False) for t in CODE_PATH.findall(text)]
    for target, link in targets:
        target = unquote(target.split("#")[0]) if link else target.rstrip(".,;:")
        if not target or re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", target) or re.search(r"[*?{}<>$|]|\.\.\.", target):
            continue
        if target.startswith("~/"):
            path = home() / target[2:]
        elif target.startswith("/"):
            path = Path(target)
            if not (target == base or target.startswith(base + os.sep)):
                continue
        else:
            path = folder / target
        item = {"path": mask(target), "exists": os.path.exists(path)}
        if item not in found:
            found.append(item)
    return found


# --- the inventory ---------------------------------------------------------------------------

class Inventory:
    def __init__(self):
        self.files, self.findings, self.not_found = [], [], []
        self._seen, self._ids = {}, {}

    def finding(self, kind: str, path, text: str, line: int = None, ids: list = None):
        item = {"kind": kind, "path": str(path), "show": show(path), "text": text}
        if line is not None:
            item["line"] = line
        if ids:
            item["ids"] = ids
        self.findings.append(item)

    def add(self, path: Path, kind: str, scope: str, loads: str, every: bool = False, named: bool = False):
        """Add one file. A path with no file is skipped (reported when the caller named it); a file
        already added under another path is not read twice."""
        path = Path(os.path.abspath(path))
        try:
            info = os.stat(path)
        except FileNotFoundError:
            if os.path.lexists(path):
                self.finding("dangling-link", path, "a link whose target does not exist")
            elif named:
                self.not_found.append(str(path))
            return None
        except OSError as exc:
            self.finding("unreadable", path, f"cannot be looked at: {exc.strerror}")
            return None
        if not stat.S_ISREG(info.st_mode):
            self.finding("not-a-file", path, "not a regular file (a folder, a named pipe or a device): not opened")
            return None
        key = (info.st_dev, info.st_ino)
        first = self._seen.get(key)
        if first:
            if str(path) != first["path"] and all(a["path"] != str(path) for a in first["also"]):
                first["also"].append({"path": str(path), "show": show(path)})
            return first
        record = {"path": str(path), "show": show(path), "kind": kind, "scope": scope, "loads": loads,
                  "bytes": info.st_size, "lines": None,
                  "modified": datetime.fromtimestamp(info.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                  "also": [], "entries": [], "_every": every}
        real = os.path.realpath(path)
        if real != str(path):
            record["real"] = real
        self._seen[key] = record
        self.files.append(record)
        if info.st_size > SKIP_BYTES:
            record["error"] = "over 4 MiB: not read"
            self.finding("too-large", path, f"{info.st_size} bytes: Claude Code skips an instruction file over 4 MiB")
            return record
        try:
            data = read_regular(path)
        except OSError as exc:
            record["error"] = f"not readable: {exc.strerror}"
            self.finding("unreadable", path, f"could not be read: {exc.strerror}")
            return record
        self._fill(record, data)
        return record

    def _fill(self, record: dict, data: bytes):
        path = Path(record["path"])
        lines = [raw.decode("utf-8", errors="replace") for raw in data.splitlines()]
        record["bytes"], record["lines"] = len(data), len(lines)
        front, body = frontmatter(lines)
        if front:
            record["frontmatter"] = {k: mask(v) for k, v in front.items() if k in ("name", "description", "type", "modified", "paths")}
        if record["kind"] == "rules" and "paths" in front:
            record["loads"], record["_every"] = "when a file that matches its `paths` is read", False
        part = None
        if record["kind"] == "memory-index":
            part = record["loaded"] = loaded_part(data)
            record["loads"] = f"the first {part['lines']} of {part['of_lines']} lines, every session in its project"
            if part["cut"]:
                self.finding("past-load", path, f"lines {part['lines'] + 1} to {part['of_lines']} never load "
                             f"(the {'200-line' if part['cut'] == 'lines' else '25KB'} limit)", line=part["lines"] + 1)
        elif record["kind"] in ("instructions", "rules") and len(lines) > LONG_LINES:
            self.finding("long", path, f"{len(lines)} lines, {len(data)} bytes: over the {LONG_LINES} lines "
                         "Claude Code's documentation advises for one instruction file")
        secret_lines = set()
        for n, line in enumerate(lines, 1):
            for name in secret_kinds(line):
                secret_lines.add(n)
                self.finding("secret", path, f"looks like {name}; the value is not shown", line=n)
        key = show(record.get("real") or record["path"])
        for e in split_entries(lines, body):
            text = lines[e["start"]:e["end"] + 1]
            norm = " ".join(" ".join(text).split())
            base = base_id(record["kind"], key, norm)
            self._ids[base] = self._ids.get(base, 0) + 1          # a repeat of an id is numbered: x, x-2, x-3
            first = next((t for t in text if not FENCE.match(t.expandtabs(4))), text[0])
            quote = mask(" ".join(MARKER.sub("", first).split()))
            entry = {"id": base if self._ids[base] == 1 else f"{base}-{self._ids[base]}",
                     "line": e["start"] + 1, "end": e["end"] + 1, "kind": e["kind"], "section": mask(e["section"]),
                     "quote": quote if len(quote) <= QUOTE else quote[:QUOTE - 1].rstrip() + "…",
                     "_norm": norm, "_file": record["path"]}
            if part is not None:
                entry["loaded"] = e["end"] + 1 <= part["lines"]
            if any(e["start"] + 1 <= n <= e["end"] + 1 for n in secret_lines):
                entry["secret"] = True
            refs = referenced("\n".join(text), path.parent)
            if refs:
                entry["refs"] = refs
                for ref in refs:
                    if not ref["exists"]:
                        self.finding("dead-path", path, f"{entry['id']} names `{ref['path']}`, which does not exist",
                                     line=entry["line"], ids=[entry["id"]])
            record["entries"].append(entry)

    # --- the scopes ------------------------------------------------------------------------

    def folder(self, folder: Path, depth: int = 0, found: list = None) -> list:
        """Every .md file under a folder, in name order. A link to a folder is reported and not
        followed, so a stray link cannot pull a whole home folder into the scope."""
        found = [] if found is None else found
        try:
            names = sorted(os.listdir(folder))
        except (FileNotFoundError, NotADirectoryError):
            return found
        except OSError as exc:
            self.finding("unreadable", folder, f"folder could not be listed: {exc.strerror}")
            return found
        for name in names:
            path = folder / name
            if name.startswith("."):
                continue
            if len(found) >= MAX_FILES:
                self.finding("stopped", folder, f"stopped after {MAX_FILES} files")
                break
            if path.is_dir():
                if path.is_symlink():
                    self.finding("skipped-link", path, "a link to a folder: not followed (name the folder with --file to add it)")
                elif depth < MAX_DEPTH:
                    self.folder(path, depth + 1, found)
            elif name.lower().endswith(".md"):
                found.append(path)
        return found

    def add_global(self):
        base = claude_dir()
        self.add(base / "CLAUDE.md", "instructions", "global", "every Claude Code session", every=True)
        for path in self.folder(base / "rules"):
            self.add(path, "rules", "global", "every Claude Code session", every=True)
        for folder, name, agent in ((".codex", "AGENTS.md", "Codex"), (".grok", "AGENTS.md", "Grok"), (".gemini", "GEMINI.md", "Gemini")):
            self.add(home() / folder / name, "instructions", "global", f"the global instruction file of {agent}")

    def add_repo(self, root: Path, current: bool = False, named: bool = False):
        if not root.is_dir():
            if named:
                self.not_found.append(str(root))
            return
        scope = f"repository {show(root)}"
        loads = "every Claude Code session in this repository"
        own = [self.add(root / name, "instructions", scope, loads, every=current) for name in ("CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md")]
        alone = not any(own[:2])
        self.add(root / "AGENTS.md", "instructions", scope, "other agents, and Claude Code " +
                 ("because the repository has no CLAUDE.md" if alone else "only if the repository had no CLAUDE.md"), every=current and alone)
        for path in self.folder(root / ".claude" / "rules"):
            self.add(path, "rules", scope, loads, every=current)

    def add_memory(self, folder: Path, scope: str, current: bool = False, named: bool = False):
        if not folder.is_dir():
            if named:
                self.not_found.append(str(folder))
            return
        paths = self.folder(folder)
        index = next((p for p in paths if p.parent == folder and p.name == "MEMORY.md"), None)
        record = self.add(index, "memory-index", scope, "", every=current) if index else None
        topics = [self.add(p, "memory", scope, "on demand, when the agent opens it") for p in paths if p != index]
        if not index:
            if topics:
                self.finding("no-index", folder, "memory files and no MEMORY.md: nothing here loads by itself")
            return
        if record and "error" not in record and record["path"] == str(index):
            linked = {os.path.realpath(folder / unquote(target.split("#")[0]))
                      for e in record["entries"] for target in MD_LINK.findall(e["_norm"])}
            for topic in topics:
                if topic and topic is not record and os.path.realpath(topic["path"]) not in linked:
                    self.finding("not-indexed", topic["path"], "a memory file that MEMORY.md does not link: the agent has no pointer to it")

    def add_file(self, path: Path):
        if path.is_dir():
            for p in self.folder(path):
                self.add(p, "rules", "named", "named by the caller")
        else:
            kind = "rules" if "rules" in path.parts else "instructions"
            self.add(path, kind, "named", "named by the caller", named=True)

    # --- across files ----------------------------------------------------------------------

    def relate(self):
        """Mark entries that say the same thing: the same words in the same order (case, list
        markers and punctuation aside) and, between different files, a large share of the same
        words. A hint, never a verdict."""
        entries = [e for f in self.files for e in f["entries"]]
        spoken = [WORD.findall(MARKER.sub("", e["_norm"]).lower()) for e in entries]
        same = {}
        for e, said in zip(entries, spoken):
            if len(said) >= 3:
                same.setdefault(" ".join(said), []).append(e)
        for group in same.values():
            if len(group) > 1:
                ids = [e["id"] for e in group]
                for e in group:
                    e["same"] = [i for i in ids if i != e["id"]]
                self.finding("duplicate", group[0]["_file"], f"the same words {len(group)} times: {', '.join(ids)}",
                             line=group[0]["line"], ids=ids)
        if len(entries) > MAX_COMPARED:
            self.finding("stopped", claude_dir(), f"{len(entries)} entries: near-duplicates were not looked for (the limit is {MAX_COMPARED})")
            return
        words = [frozenset(w for w in said if len(w) > 2 and w not in STOP) for said in spoken]
        for a in range(len(entries)):
            if len(words[a]) < 5:
                continue
            for b in range(a + 1, len(entries)):
                if len(words[b]) < 5 or entries[a]["_file"] == entries[b]["_file"] or spoken[a] == spoken[b]:
                    continue
                shared = len(words[a] & words[b])
                if shared * 5 >= 3 * (len(words[a]) + len(words[b]) - shared):       # Jaccard similarity of 0.6 or more
                    entries[a].setdefault("similar", []).append(entries[b]["id"])
                    entries[b].setdefault("similar", []).append(entries[a]["id"])
                    self.finding("similar", entries[a]["_file"], f"{entries[a]['id']} and {entries[b]['id']} share most of their words",
                                 line=entries[a]["line"], ids=[entries[a]["id"], entries[b]["id"]])


def collect(repos=(), projects=(), memories=(), files=(), only: bool = False, cwd: Path = None) -> dict:
    """Read the scope and return the inventory as plain data. Nothing is written."""
    inv = Inventory()
    cwd = Path(cwd or Path.cwd())
    names = [] if only and not projects else project_names()
    current, tried, root, read = None, [], None, []
    if not only:
        inv.add_global()
        root = toplevel(cwd) or cwd
        inv.add_repo(root, current=True)
        current, tried = current_project(cwd, names)
        if current:
            inv.add_memory(claude_dir() / "projects" / current / "memory", f"project {current}", current=True)
            read.append(current)
    for repo in repos:
        folder = Path(repo).expanduser().absolute()
        inv.add_repo(toplevel(folder) or folder if folder.is_dir() else folder, named=True)
    for name in projects:
        for one in (names if name == "all" else [name]):
            if one in read:
                continue
            if one not in names:
                inv.not_found.append(str(claude_dir() / "projects" / one / "memory"))
                continue
            inv.add_memory(claude_dir() / "projects" / one / "memory", f"project {one}")
            read.append(one)
    for folder in memories:
        folder = Path(folder).expanduser().absolute()
        inv.add_memory(folder, f"memory {show(folder)}", named=True)
    for path in files:
        inv.add_file(Path(path).expanduser().absolute())
    inv.relate()
    every = [f for f in inv.files if f["_every"] and "error" not in f]
    result = {
        "v": 1,
        "scope": {"only": True, "projects_read": read} if only else {
            "only": False, "home": str(home()), "claude_dir": str(claude_dir()), "repository": str(root),
            "current_project": current, "current_project_tried": tried, "projects_read": read},
        "files": [{k: v for k, v in f.items() if not k.startswith("_")} for f in inv.files],
        "findings": inv.findings,
        "every_session": None if only else {
            "files": len(every),
            "lines": sum(f["loaded"]["lines"] if "loaded" in f else f["lines"] for f in every),
            "bytes": sum(f["loaded"]["bytes"] if "loaded" in f else f["bytes"] for f in every)},
        "other_projects": [] if only else [n for n in names if n not in read],
        "not_found": inv.not_found,
    }
    for f in result["files"]:
        f["entries"] = [{k: v for k, v in e.items() if not k.startswith("_")} for e in f["entries"]]
    return result


# --- command line ----------------------------------------------------------------------------

def table(result: dict, entries: bool = False) -> str:
    scope, out = result["scope"], ["Memory and instruction files (read-only: nothing was changed)"]
    if scope["only"]:
        out.append("scope: only the named paths")
    else:
        project = scope["current_project"] or f"none found (tried {', '.join(scope['current_project_tried'])})"
        out.append(f"scope: global files, repository {show(scope['repository'])}, memory of project {project}")
    out.append("")
    rows = [("kind", "lines", "bytes", "modified", "entries", "loads", "path")]
    for f in result["files"]:
        rows.append((f["kind"], "-" if f["lines"] is None else str(f["lines"]), str(f["bytes"]), f["modified"][:10],
                     str(len(f["entries"])), f.get("error") or f["loads"], f["show"]))
        if "real" in f:
            rows.append(("", "", "", "", "", "", f"  the real file is {show(f['real'])}"))
        for other in f["also"]:
            rows.append(("", "", "", "", "", "", f"  the same file as {other['show']}"))
    if len(rows) == 1:
        out.append("No memory or instruction file found in this scope.")
    else:
        widths = [max(len(r[i]) for r in rows) for i in range(6)]
        for r in rows:
            out.append("  ".join([r[0].ljust(widths[0]), r[1].rjust(widths[1]), r[2].rjust(widths[2]), r[3].ljust(widths[3]),
                                  r[4].rjust(widths[4]), r[5].ljust(widths[5]), r[6]]).rstrip())
    every = result["every_session"]
    if every and every["files"]:
        out += ["", f"Every Claude Code session here starts with {every['files']} of these files: {every['lines']} lines, {every['bytes']} bytes."]
    if result["findings"]:
        out += ["", "Findings"]
        width = max(len(x["kind"]) for x in result["findings"])
        for x in result["findings"]:
            out.append(f"  {x['kind'].ljust(width)}  {x['show']}{':' + str(x['line']) if 'line' in x else ''}: {x['text']}")
    if result["not_found"]:
        out += ["", "Not found: " + ", ".join(show(p) for p in result["not_found"])]
    if result["other_projects"]:
        out += ["", "Other projects with memory, not read (add --project NAME, or --project all):"]
        out += [f"  {name}" for name in result["other_projects"]]
    if entries:
        for f in result["files"]:
            if f["entries"]:
                out += ["", f["show"]]
                width = max(len(e["id"]) for e in f["entries"])
                for e in f["entries"]:
                    flags = "".join([" [not loaded]" if e.get("loaded") is False else "", " [secret]" if e.get("secret") else "",
                                     " [same as " + ", ".join(e["same"]) + "]" if e.get("same") else "",
                                     " [like " + ", ".join(e["similar"]) + "]" if e.get("similar") else ""])
                    out.append(f"  {e['id'].ljust(width)}  {str(e['line']).rjust(4)}  {e['quote']}{flags}")
    else:
        count = sum(len(f["entries"]) for f in result["files"])
        if count:
            out += ["", f"{count} entries. Add --entries to list them with their ids, or --json for everything."]
    return "\n".join(out)


def main(argv: list) -> int:
    sys.stdout.reconfigure(encoding="utf-8")          # the output is UTF-8 whatever the locale says
    parser = argparse.ArgumentParser(prog="inventory.py", description="Read-only inventory of memory and instruction files.")
    parser.add_argument("--repo", action="append", default=[], metavar="DIR")
    parser.add_argument("--project", action="append", default=[], metavar="NAME")
    parser.add_argument("--memory", action="append", default=[], metavar="DIR")
    parser.add_argument("--file", action="append", default=[], metavar="PATH")
    parser.add_argument("--only", action="store_true")
    parser.add_argument("--entries", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if args.only and not (args.repo or args.project or args.memory or args.file):
        parser.error("--only needs at least one of --repo, --project, --memory, --file")
    result = collect(args.repo, args.project, args.memory, args.file, args.only)
    print(json.dumps(result, indent=2, ensure_ascii=False) if args.json else table(result, args.entries))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
