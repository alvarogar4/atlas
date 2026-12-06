"""Read-only inventory of what an agent was told to remember and how it was told to work.

    sh ../../setup/tools/python.sh inventory.py              the default scope, as a table
    sh ../../setup/tools/python.sh inventory.py --entries    the table, with every entry and its id
    sh ../../setup/tools/python.sh inventory.py --json       everything, as JSON
    sh ../../setup/tools/python.sh inventory.py --only --memory DIR --file PATH    only the named paths

The default scope, and nothing else, is opened:
    global    ~/.claude/CLAUDE.md and ~/.claude/rules/**/*.md; ~/.codex/AGENTS.md, ~/.grok/AGENTS.md
              and ~/.gemini/GEMINI.md when they exist; Antigravity's ~/.gemini/AGENTS.md,
              ~/.gemini/config/{GEMINI,AGENTS}.md and ~/.gemini/config/rules/*.md
    repo      CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, AGENTS.md and .claude/rules/**/*.md at the
              root of the repository that holds the current folder; for Antigravity, GEMINI.md,
              .agents/{AGENTS,GEMINI}.md, .agents/rules/*.md and .agent/rules/*.md there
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
other paths next to it. A link is followed only to a .md file, and one found while listing a folder
(with --only, any link that was not named) only when its real file sits in a folder of the scope; a
rules or memory folder that is itself a link to somewhere else is not listed. Each is reported as
skipped, with the option that adds it.

Entries are split on headings and top-level list items; an id is a letter for the kind of file
(m memory, i instructions, r rules) and six hex digits made from the file, the entry's section and
its own text, so it stays the same until that entry, its heading or its file's path changes; entries
that get the same digits are numbered (x, x-2) and marked (`repeats`), because the numbers move up
when a copy before them goes. The JSON carries a sha256 of each file's content.
A value that looks like a secret is never printed, in any field: the output names the file and the
line, and a line that holds one is never quoted (a mask can miss part of a value); a section or a
frontmatter value that holds one is withheld whole. A quote and a section write the home folder as ~.

Never read: session transcripts, settings files and .env files (also when --file names one), anything
a file merely mentions (for a path under the home folder or next to the file, only whether it exists
is checked). Nothing is written, anywhere. Standard library only, Python 3.13, through the launcher (`../../setup/tools/python.sh`). `~/.claude`
is `CLAUDE_CONFIG_DIR` when that is set.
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
MAX_PEERS = 20                   # other entries named next to one entry as the same or nearly the same
ID_WIDTH = 6
QUOTE = 120
PREFIX = {"memory-index": "m", "memory": "m", "instructions": "i", "rules": "r"}
ANTIGRAVITY_RULE = "Antigravity sessions, as the rule's `trigger` frontmatter says"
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

# Never opened, whoever names them: session transcripts, settings files and .env files.
NEVER = re.compile(r"(?i)\.jsonl$|(?:^|/)(?:settings(?:\.local)?\.json|\.claude\.json)$|(?:^|/)[^/]*\.env(?:\.[^/]*)?$")

# Shapes of secrets. The value is never printed: a hit becomes a finding with the file and the line.
_B = r"(?<![A-Za-z0-9])"
TOKEN = re.compile(_B + r"(?:(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}"
                   r"|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}"
                   r"|xox[abeprs]-[A-Za-z0-9-]{10,}|A[KS]IA[0-9A-Z]{16}(?![0-9A-Z])|AIza[0-9A-Za-z_-]{30,}"
                   r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})")
BEARER = re.compile(r"(?i)" + _B + r"bearer\s+((?=[^\s\"'`]*[0-9])[A-Za-z0-9._~+/=-]{16,}|[A-Za-z0-9._~+/=-]{20,})")
URL_PASSWORD = re.compile(r"(?<=://)[^\s/:@]*:([^\s/@]+)(?=@)|(?<=://)([^\s/:@]{16,})(?=@)")
KEY_BEGIN = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")
KEY_END = re.compile(r"-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")
KEY_BODY = re.compile(r"\s*(?:[A-Za-z0-9+/=]+|[A-Za-z-]+: .*)?\s*$")          # base64, a header line of the block, or blank
KEY_BLOCK = re.compile(KEY_BEGIN.pattern + r".*?(?:" + KEY_END.pattern + r"|\Z)", re.S)
# A credential assignment: a name that holds one of these words as a part (DB_PASSWORD, PGPASSWORD,
# aws_secret_access_key, apiKey, pass), then = or :, then a value. The whole value goes, whatever it
# looks like: after = up to the next space, after : to the end of the line, in quotes the quoted text.
CREDENTIAL = re.compile(r"(?i)(?:^|[_.-])(?:[a-z0-9]*(?:password|passwd|passphrase|pwd|secret|token|authorization|contrase[ñn]a"
                        r"|(?:api|access|private|secret)[_-]?key)|pass)(?=$|[_.-])")
ASSIGN = re.compile(r"(?<![\w.-])([\w.-]{2,80})[\"'`*]{0,3}[ \t]*(?:(={1,3}>?)|:[ \t]*\*{0,2})[ \t]*")
# A password given to a command as a flag: `--password VALUE` (or --passwd, --pass), mysql's
# `-pVALUE` written against the flag (a lone `-p` asks for it), `sshpass -p VALUE`. The value goes:
# a quoted one whole, else up to the next space.
_VALUE = r"(?!-|" + re.escape(MASK) + r")(\"[^\"\n]*\"?|'[^'\n]*'?|\S+)"
FLAG = re.compile(r"(?<![\w-])--(?i:password|passwd|pass)[ \t]+" + _VALUE
                  + r"|(?<![\w-])(?:mysql|mysqldump|mysqladmin|mariadb)[ \t][^\n]*?(?<=[ \t])-p(?=[^\s-])" + _VALUE
                  + r"|(?<![\w-])sshpass[ \t][^\n]*?(?<=[ \t])-p[ \t]*" + _VALUE)


def _close(text: str, start: int, stop: int) -> int:
    """Where the quote that opens at `start` closes, before `stop`: a quote after a backslash is
    part of the value (`"blue\\"green"`). -1 when it never closes on the line."""
    i = start + 1
    while i < stop:
        if text[i] == "\\":
            i += 2
        elif text[i] == text[start]:
            return i
        else:
            i += 1
    return -1


def _assigned(text: str) -> str:
    """The text with the value of every credential assignment replaced."""
    out, pos = [], 0
    for m in ASSIGN.finditer(text):
        if m.start() < pos or not CREDENTIAL.search(m.group(1)):
            continue
        start, stop = m.end(), text.find("\n", m.end())
        stop = len(text) if stop < 0 else stop
        if start < stop and text[start] in "\"'`":                  # in quotes: the quoted text, escaped quotes included
            close = _close(text, start, stop)
            start, end = start + 1, stop if close < 0 else close
        elif m.group(2):                                            # after =, up to the next space
            end = next((i for i in range(start, stop) if text[i].isspace()), stop)
        else:                                                       # after :, the rest of the line
            end = len(text[:stop].rstrip())
        if end > start and not text.startswith(MASK, start):
            out.append(text[pos:start] + MASK)
            pos = end
    return "".join(out) + text[pos:]


def _flag(m) -> str:
    group = next(g for g in (1, 2, 3) if m.group(g) is not None)
    return m.string[m.start():m.start(group)] + MASK + m.string[m.end(group):m.end()]


def _url(m) -> str:
    group = 1 if m.group(1) else 2
    return m.string[m.start():m.start(group)] + MASK + m.string[m.end(group):m.end()]


SHAPES = (
    ("a private key", lambda text: KEY_BLOCK.sub(MASK, text)),
    ("a password or key written out", _assigned),
    ("a password given as a flag", lambda text: FLAG.sub(_flag, text)),
    ("credentials in a URL", lambda text: URL_PASSWORD.sub(_url, text)),
    ("a token", lambda text: BEARER.sub(lambda m: m.group(0).replace(m.group(1), MASK), TOKEN.sub(MASK, text))),
)


def mask(text: str) -> str:
    """The text with every value that looks like a secret replaced. Masking twice changes nothing more."""
    for _, replace in SHAPES:
        text = replace(text)
    return text


def masked(value):
    """A value of the result with every string in it masked: the last step before anything is printed."""
    if isinstance(value, str):
        return mask(value)
    if isinstance(value, list):
        return [masked(v) for v in value]
    if isinstance(value, dict):
        return {k: masked(v) for k, v in value.items()}
    return value


def secret_kinds(line: str) -> list:
    return [name for name, replace in SHAPES if replace(line) != line]


def secret_lines(lines: list) -> tuple:
    """({line number: what it looks like}, the line numbers inside a private key block). A key block
    runs from its BEGIN line to its END line, over lines that hold no shape of their own."""
    found, inside, body = {}, False, set()
    for n, line in enumerate(lines, 1):
        kinds = secret_kinds(line)
        if inside:
            inside = not KEY_END.search(line) and bool(KEY_BODY.match(line))
            if inside or KEY_END.search(line):
                body.add(n)
                kinds = kinds or ["a private key"]
        elif KEY_BEGIN.search(line):
            inside = not KEY_END.search(line)
        if kinds:
            found[n] = kinds
    return found, body


# --- where things are ----------------------------------------------------------------------

def home() -> Path:
    return Path.home()


def claude_dir() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or home() / ".claude").expanduser()


def tilde(text: str) -> str:
    """A text to print with the home folder's path written as ~, wherever it stands in it."""
    base = str(home())
    return re.sub(re.escape(base) + r"(?![^/\s\"'`)\]>,;:])", "~", text) if base not in ("", "/") else text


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
                             capture_output=True, text=True, timeout=20, env=cc.git_env())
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

class TooLarge(OSError):
    pass


def read_regular(path: Path, limit: int = SKIP_BYTES) -> bytes:
    """The bytes of a regular file, `limit` of them at most. Anything else (a link, a folder, a named
    pipe, a device) is refused without being read, opening never blocks, and a file that turns out
    larger than the limit, whatever its size was a moment ago, is refused and not held in memory."""
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
    with open(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError(0, "not a regular file")
        data = f.read(limit + 1)
    if len(data) > limit:
        raise TooLarge(0, "larger than the limit")
    return data


def loaded_part(data: bytes) -> dict:
    """How much of a MEMORY.md loads at session start: whole lines, up to 200 of them and up to
    25,000 bytes, whichever limit is reached first. `edge` is the line the byte limit falls inside,
    when it falls inside one: some of that line loads, and how much is not documented."""
    lines = data.splitlines(keepends=True)
    count = used = 0
    cut = edge = None
    for line in lines:
        if count == LOAD_LINES:
            cut = "lines"
            break
        if used + len(line) > LOAD_BYTES:
            cut, edge = "bytes", count + 1 if used < LOAD_BYTES else None
            break
        count += 1
        used += len(line)
    return {"lines": count, "bytes": used, "of_lines": len(lines), "of_bytes": len(data), "cut": cut, "edge": edge}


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


def base_id(kind: str, key: str, section: str, norm: str) -> str:
    """An entry's id before repeats are numbered: the kind's letter and six hex digits made from
    the file (its real path, ~ for the home folder), the headings the entry sits under and the
    entry's text with spacing evened out. Nothing else goes in. Two entries that get the same digits
    (the same text twice under one heading, or a rare clash) are numbered in the order they are
    read (x, x-2), so only then can an edit to one change the id of the other: the second loses its
    number. That is why an approval is checked against the file's sha256 as well."""
    return PREFIX[kind] + "-" + hashlib.sha256(f"{key}\n{section}\n{norm}".encode()).hexdigest()[:ID_WIDTH]


def referenced(text: str, folder: Path) -> list:
    """The paths an entry names that can be checked: Markdown link targets without a scheme, and
    paths in backticks, when they are relative to the file or sit under the home folder. Only
    whether each one exists is looked up; none is opened."""
    def targets(source):
        return [(t, True) for t in MD_LINK.findall(source)] + [(t, False) for t in CODE_PATH.findall(source)]

    found, base, shown = [], str(home()), targets(mask(text))
    for target, link in targets(text):
        if (target, link) not in shown:                 # it overlaps what looks like a secret: named nowhere
            continue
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
        item = {"path": target, "exists": os.path.exists(path)}
        if item not in found:
            found.append(item)
    return found


# --- the inventory ---------------------------------------------------------------------------

class Inventory:
    def __init__(self, roots=(), only: bool = False):
        self.files, self.findings, self.not_found = [], [], []
        self.roots = [os.path.realpath(root) for root in roots]      # the folders in scope, as real paths
        self.only = only                                             # restricted to what the user named
        self._seen, self._ids, self._found = {}, {}, set()

    def finding(self, kind: str, path, text: str, line: int = None, ids: list = None):
        item = {"kind": kind, "path": str(path), "show": show(path), "text": text}
        if line is not None:
            item["line"] = line
        if ids:
            item["ids"] = ids
        key = (kind, str(path), text, line)
        if key not in self._found:                                 # a folder reached twice reports once
            self._found.add(key)
            self.findings.append(item)

    def inside(self, real: str) -> bool:
        return any(real == root or real.startswith(root + os.sep) for root in self.roots)

    def add(self, path: Path, kind: str, scope: str, loads: str, every: bool = False, named: bool = False, walked: bool = False):
        """Add one file. A path with no file is skipped (reported when the caller named it); a file
        already added under another path is not read twice. `named`: the user gave this path.
        `walked`: it was found by listing a folder."""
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
        real = os.path.realpath(path)
        if named and (NEVER.search(real) or NEVER.search(str(path))):
            self.finding("refused", path, "a session transcript, a settings file or a .env file: never read")
            return None
        if real != str(path) and not named:                      # reached through a link
            if not real.lower().endswith(".md"):
                self.finding("skipped-link", path, f"a link to {show(real)}, which is not a .md file: not read")
                return None
            if (walked or self.only) and not self.inside(real):   # a fixed path too, when the user restricted the scope
                self.finding("skipped-link", path, f"a link to {show(real)}, outside the folders in scope: not read "
                             f"(Claude Code still loads it; add it with --file {show(real)})")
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
        if real != str(path):
            record["real"] = real
        self._seen[key] = record
        self.files.append(record)
        if mask(str(path)) != str(path) or mask(real) != real:
            self.finding("secret", path, "the path itself holds what looks like a secret; it is shown without it")
        try:
            if info.st_size > SKIP_BYTES:
                raise TooLarge(0, "larger than the limit")
            data = read_regular(Path(real))
        except TooLarge:
            record["error"] = "over 4 MiB: not read"
            self.finding("too-large", path, "over 4 MiB: Claude Code skips an instruction file of that size")
            return record
        except OSError as exc:
            record["error"] = f"not readable: {exc.strerror}"
            self.finding("unreadable", path, f"could not be read: {exc.strerror}")
            return record
        self._fill(record, data)
        return record

    def _fill(self, record: dict, data: bytes):
        path = Path(record["path"])
        lines = [raw.decode("utf-8", errors="replace") for raw in data.splitlines()]
        record["bytes"], record["lines"], record["sha256"] = len(data), len(lines), hashlib.sha256(data).hexdigest()
        front, body = frontmatter(lines)
        if front:  # a value that holds what looks like a secret is withheld whole: a mask can miss part of it
            record["frontmatter"] = {k: MASK if secret_kinds(v) else v for k, v in front.items()
                                     if k in ("name", "description", "type", "modified", "paths", "trigger")}
        if record["kind"] == "rules" and "paths" in front:
            record["loads"], record["_every"] = "when a file that matches its `paths` is read", False
        part = None
        if record["kind"] == "memory-index":
            part = record["loaded"] = loaded_part(data)
            full, edge, total = part["lines"], part["edge"], part["of_lines"]
            record["loads"] = (f"the first {full} of {total} lines" + (f" and part of line {edge}" if edge else "") +
                               ", every session in its project")
            rest = (edge or full) + 1
            never = "" if rest > total else f"line {rest} never loads" if rest == total else f"lines {rest} to {total} never load"
            if edge:
                self.finding("past-load", path, f"line {edge} crosses the 25KB limit (read as 25,000 bytes) and loads in part at most" +
                             (f"; {never}" if never else ""), line=edge)
            elif part["cut"]:
                limit = "200-line limit" if part["cut"] == "lines" else "25KB limit, read as 25,000 bytes"
                self.finding("past-load", path, f"{never} (the {limit})", line=rest)
        elif record["kind"] in ("instructions", "rules") and len(lines) > LONG_LINES:
            self.finding("long", path, f"{len(lines)} lines, {len(data)} bytes: over the {LONG_LINES} lines "
                         "Claude Code's documentation advises for one instruction file")
        secrets, key_body = secret_lines(lines)
        for n, kinds in secrets.items():
            for name in kinds:
                self.finding("secret", path, f"looks like {name}; the value is not shown", line=n)
        key = show(record.get("real") or record["path"])
        for e in split_entries(lines, body):
            text = lines[e["start"]:e["end"] + 1]
            norm = " ".join(" ".join(text).split())
            base = base_id(record["kind"], key, e["section"], norm)
            self._ids[base] = self._ids.get(base, 0) + 1          # a repeat of an id is numbered: x, x-2, x-3
            at = next((n for n, t in enumerate(text) if not FENCE.match(t.expandtabs(4))), 0)
            # A line that holds what looks like a secret is never quoted, masked or not: a mask can miss
            # part of a value. Any other quote is masked here, before it is cut: a token cut in two no
            # longer looks like one.
            line_no = e["start"] + at + 1
            quote = MASK if line_no in key_body or line_no in secrets else tilde(mask(" ".join(MARKER.sub("", text[at]).split())))
            entry = {"id": base if self._ids[base] == 1 else f"{base}-{self._ids[base]}",
                     "line": e["start"] + 1, "end": e["end"] + 1, "kind": e["kind"],
                     "section": MASK if secret_kinds(e["section"]) else tilde(e["section"]),
                     "quote": quote if len(quote) <= QUOTE else quote[:QUOTE - 1].rstrip() + "…",
                     "_norm": norm, "_file": record["path"], "_base": base}
            if part is not None:
                # yes: every line of the entry loads. partly: it crosses the limit. no: it starts past it.
                entry["loaded"] = "yes" if e["end"] + 1 <= full else "no" if e["start"] + 1 > (edge or full) else "partly"
                entry["_reach"] = " ".join(" ".join(lines[e["start"]:min(e["end"] + 1, full)]).split())
            if any(e["start"] + 1 <= n <= e["end"] + 1 for n in secrets):
                entry["secret"] = True
            refs = referenced("\n".join(text), path.parent)
            if refs:
                entry["refs"] = refs
                for ref in refs:
                    if not ref["exists"]:
                        self.finding("dead-path", path, f"{entry['id']} names `{tilde(ref['path'])}`, which does not exist",
                                     line=entry["line"], ids=[entry["id"]])
            record["entries"].append(entry)

    # --- the scopes ------------------------------------------------------------------------

    def folder(self, folder: Path, depth: int = 0, found: list = None, option: str = "--file") -> list:
        """Every .md file under a folder, in name order. A link to a folder is reported and not
        followed, so a stray link cannot pull a whole home folder into the scope; the folder itself
        may be a link only to a place inside the scope (a folder the user names is in the scope)."""
        found = [] if found is None else found
        if depth == 0:
            real = os.path.realpath(folder)
            if real != os.path.abspath(folder) and os.path.isdir(real) and not self.inside(real):
                self.finding("skipped-link", folder, f"a link to the folder {show(real)}, outside the folders in scope: not listed "
                             f"(Claude Code still reads it; add it with {option} {show(real)})")
                return found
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
            self.add(path, "rules", "global", "every Claude Code session", every=True, walked=True)
        for folder, name, agent in ((".codex", "AGENTS.md", "Codex"), (".grok", "AGENTS.md", "Grok"), (".gemini", "GEMINI.md", "Gemini")):
            self.add(home() / folder / name, "instructions", "global", f"the global instruction file of {agent}")
        # Antigravity: its other global instruction files, and its global rules, top level only.
        gemini = home() / ".gemini"
        for rel in ("AGENTS.md", "config/GEMINI.md", "config/AGENTS.md"):
            self.add(gemini / rel, "instructions", "global", "every Antigravity session")
        for path in self.top(gemini / "config" / "rules"):
            self.add(path, "rules", "global", ANTIGRAVITY_RULE, walked=True)

    def top(self, folder: Path) -> list:
        """The .md files right inside a folder: Antigravity reads no subfolder of a rules folder."""
        return [p for p in self.folder(folder) if p.parent == folder]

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
            self.add(path, "rules", scope, loads, every=current, walked=True)
        # Antigravity, which also reads AGENTS.md: its instruction files and rules folders (`.agent/rules` is the old name).
        for rel in ("GEMINI.md", ".agents/AGENTS.md", ".agents/GEMINI.md"):
            self.add(root / rel, "instructions", scope, "every Antigravity session in this repository")
        for rules in (root / ".agents" / "rules", root / ".agent" / "rules"):
            for path in self.top(rules):
                self.add(path, "rules", scope, ANTIGRAVITY_RULE, walked=True)

    def add_memory(self, folder: Path, scope: str, current: bool = False, named: bool = False):
        if not folder.is_dir():
            if named:
                self.not_found.append(str(folder))
            return
        paths = self.folder(folder, option="--memory")
        index = next((p for p in paths if p.parent == folder and p.name == "MEMORY.md"), None)
        record = self.add(index, "memory-index", scope, "", every=current, walked=True) if index else None
        topics = [self.add(p, "memory", scope, "on demand, when the agent opens it", walked=True) for p in paths if p != index]
        if not index:
            if any(topics):
                self.finding("no-index", folder, "memory files and no MEMORY.md: nothing here loads by itself")
            return
        if record and "error" not in record and record["path"] == str(index):
            def targets(field):
                return {os.path.realpath(folder / unquote(target.split("#")[0]))
                        for e in record["entries"] for target in MD_LINK.findall(e[field])}

            linked, reached = targets("_norm"), targets("_reach")
            for topic in topics:
                if not topic or topic is record:
                    continue
                real = os.path.realpath(topic["path"])
                if real not in linked:
                    self.finding("not-indexed", topic["path"], "a memory file that MEMORY.md does not link: the agent has no pointer to it")
                elif real not in reached:
                    self.finding("not-reachable", topic["path"], "MEMORY.md links this memory file only from lines that do not load "
                                 "whole: a session starts with no sure pointer to it")

    def add_file(self, path: Path):
        if path.is_dir():
            for p in self.folder(path):
                self.add(p, "rules", "named", "named by the caller", walked=True)
        else:
            kind = "rules" if "rules" in path.parts else "instructions"
            self.add(path, kind, "named", "named by the caller", named=True)

    # --- across files ----------------------------------------------------------------------

    def relate(self):
        """Mark entries that say the same thing: the same words in the same order (case, list
        markers and punctuation aside) and, between different files, a large share of the same
        words. A hint, never a verdict. An entry names at most MAX_PEERS others of each sort."""
        entries = [e for f in self.files for e in f["entries"]]
        for e in entries:
            if self._ids[e["_base"]] > 1:                        # numbered ids move up when a copy before them goes
                e["repeats"] = self._ids[e["_base"]]
        spoken = [WORD.findall(MARKER.sub("", e["_norm"]).lower()) for e in entries]
        same = {}
        for e, said in zip(entries, spoken):
            if len(said) >= 3:
                same.setdefault(" ".join(said), []).append(e)
        for group in same.values():
            if len(group) > 1:
                ids = [e["id"] for e in group[:MAX_PEERS + 1]]       # cut before any list is built per entry
                more = len(group) - 1 - MAX_PEERS
                for e in group:
                    e["same"] = [i for i in ids if i != e["id"]][:MAX_PEERS]
                    if more > 0:
                        e["same_more"] = more
                self.finding("duplicate", group[0]["_file"], f"the same words {len(group)} times: {', '.join(ids)}" +
                             (f" and {len(group) - len(ids)} more" if len(group) > len(ids) else ""), line=group[0]["line"], ids=ids)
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
                if len(entries[a].get("similar", ())) >= MAX_PEERS or len(entries[b].get("similar", ())) >= MAX_PEERS:
                    continue
                shared = len(words[a] & words[b])
                if shared * 5 >= 3 * (len(words[a]) + len(words[b]) - shared):       # Jaccard similarity of 0.6 or more
                    entries[a].setdefault("similar", []).append(entries[b]["id"])
                    entries[b].setdefault("similar", []).append(entries[a]["id"])
                    self.finding("similar", entries[a]["_file"], f"{entries[a]['id']} and {entries[b]['id']} share most of their words",
                                 line=entries[a]["line"], ids=[entries[a]["id"], entries[b]["id"]])


def collect(repos=(), projects=(), memories=(), files=(), only: bool = False, cwd: Path = None) -> dict:
    """Read the scope and return the inventory as plain data, every string masked. Nothing is written."""
    cwd = Path(cwd or Path.cwd())
    names = [] if only and not projects else project_names()
    current, tried, root, read = None, [], None, []
    repos = [Path(repo).expanduser().absolute() for repo in repos]
    repos = [toplevel(folder) or folder if folder.is_dir() else folder for folder in repos]
    memories = [Path(folder).expanduser().absolute() for folder in memories]
    files = [Path(path).expanduser().absolute() for path in files]
    roots = repos + memories + files                         # what the user names is in the scope
    if not only:
        top = toplevel(cwd)
        root = top or cwd
        # Without a repository the current folder is no scope of its own: only its .claude folder is.
        roots += [claude_dir(), home() / ".codex", home() / ".grok", home() / ".gemini", top or cwd / ".claude"]
    inv = Inventory(roots, only)
    if not only:
        inv.add_global()
        inv.add_repo(root, current=True)
        current, tried = current_project(cwd, names)
        if current:
            inv.add_memory(claude_dir() / "projects" / current / "memory", f"project {current}", current=True)
            read.append(current)
    for folder in repos:
        inv.add_repo(folder, named=True)
    for name in projects:
        for one in (names if name == "all" else [name]):
            if one in read:
                continue
            if one not in names:
                inv.not_found.append(str(claude_dir() / "projects" / one / "memory"))
                continue
            folder = claude_dir() / "projects" / one / "memory"
            if os.path.realpath(folder) == os.path.join(os.path.realpath(claude_dir() / "projects"), one, "memory"):
                inv.roots.append(os.path.realpath(folder))       # a named project's own folder is in the scope
            inv.add_memory(folder, f"project {one}")
            read.append(one)
    for folder in memories:
        inv.add_memory(folder, f"memory {show(folder)}", named=True)
    for path in files:
        inv.add_file(path)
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
    return masked(result)                                    # the output boundary: no field leaves unmasked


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
                    flags = "".join([{"partly": " [partly loaded]", "no": " [not loaded]"}.get(e.get("loaded"), ""),
                                     " [secret]" if e.get("secret") else "",
                                     f" [one of {e['repeats']} numbered copies]" if e.get("repeats") else "",
                                     " [same as " + ", ".join(e["same"]) + (f" and {e['same_more']} more" if e.get("same_more") else "") + "]"
                                     if e.get("same") else "",
                                     " [like " + ", ".join(e["similar"]) + "]" if e.get("similar") else ""])
                    out.append(f"  {e['id'].ljust(width)}  {str(e['line']).rjust(4)}  {e['quote']}{flags}")
    else:
        count = sum(len(f["entries"]) for f in result["files"])
        if count:
            out += ["", f"{count} entries. Add --entries to list them with their ids, or --json for everything."]
    return "\n".join(out)


OPTIONS = ("--repo", "--project", "--memory", "--file", "--only", "--entries", "--json", "-h", "--help")


def join_project(argv: list) -> list:
    """`--project NAME` as `--project=NAME`: a project's folder name starts with a dash, and the
    option parser would take it for an option."""
    out, i = [], 0
    while i < len(argv):
        value = argv[i + 1] if argv[i] == "--project" and i + 1 < len(argv) else None
        if value is not None and value not in OPTIONS and not value.startswith(tuple(o + "=" for o in OPTIONS)):
            out.append("--project=" + value)
            i += 2
        else:
            out.append(argv[i])
            i += 1
    return out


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
    args = parser.parse_args(join_project(argv))
    if args.only and not (args.repo or args.project or args.memory or args.file):
        parser.error("--only needs at least one of --repo, --project, --memory, --file")
    result = collect(args.repo, args.project, args.memory, args.file, args.only)
    print(json.dumps(result, indent=2, ensure_ascii=False) if args.json else table(result, args.entries))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
