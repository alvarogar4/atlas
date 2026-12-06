"""The instruction files an agent loads by itself when a session starts, for the session_start record.

For each file: its kind, its path, its size and the first 16 hex digits of the SHA-256 of its
bytes. Never a word of it. A path is written from the root of the checkout the session is in, as
`~/...` from the home folder, or else as it is, and goes through the same redaction and length cap
as every path. Links are followed (a GEMINI.md that links to a CLAUDE.md is hashed with the bytes
it leads to), only a regular file is read, opened without waiting, and one file reached by two
paths is recorded once. A link that leads to a file whose name does not end in `.md` is recorded
by its kind and path alone: a size and a hash would fingerprint whatever it leads to. So is a file
whose real place, links on its way followed, is out of the folder that holds its path: the
checkout (or the session's folder) for a path in it, else the home folder; a path in neither
must have no link on its way. At most
FILES files, and at most READ_MAX bytes of each: a longer one is recorded with its size and no
hash.

What each agent loads, from its docs (checked 2026-12-05):
- Claude Code (code.claude.com/docs/en/memory): the managed CLAUDE.md, ~/.claude/CLAUDE.md, the
  rules in ~/.claude/rules/, then CLAUDE.md, .claude/CLAUDE.md and CLAUDE.local.md in every folder
  from / down to the session's folder (AGENTS.md and .claude/AGENTS.md instead when there is none
  of those, the user's own not counted), the rules in
  the project's .claude/rules/ (folders below included; a rule with `paths:` in its front matter
  loads later, when a matching file is read, so it is not listed), and the project's auto memory,
  ~/.claude/projects/<the main checkout's path with every other character than a letter or a
  digit made `-`>/memory/MEMORY.md.
- Codex (its AGENTS.md docs): AGENTS.override.md, else AGENTS.md, in ${CODEX_HOME:-~/.codex}; then
  the same, one per folder, from the checkout's root down to the session's folder (outside a
  checkout, the session's folder alone; so for Grok and Antigravity).
- Grok (docs.grok.com, project rules): AGENTS.md, Agents.md, AGENT.md, CLAUDE.md, Claude.md and
  CLAUDE.local.md, and the rules in .grok/rules/, in every folder from the checkout's root down to
  the session's folder; the rules in the root's .claude/rules/ and .cursor/rules/. Its global rules
  in ~/.grok/ are not listed: the docs do not name the files.
- Antigravity (antigravity.google/docs/rules): AGENTS.md and GEMINI.md in ~/.gemini/ and in
  ~/.gemini/config/, the rules in ~/.gemini/config/rules/; then AGENTS.md, GEMINI.md,
  .agents/AGENTS.md, .agents/GEMINI.md and the rules in .agents/rules/ and .agent/rules/, in every
  folder from the session's folder up to the checkout's root.
"""
import hashlib
import os
import re
import stat

import log_redact as red

FILES = 16            # files recorded for one session
READ_MAX = 1 << 20    # bytes hashed of one file
LEVELS = 64           # folders walked from the session's folder
LISTED = 64           # entries of one rules folder looked at
DEPTH = 3             # folders below a Claude Code rules folder
FOLDERS = 16          # folders listed in the walk of one rules folder
PATH_MAX = 300
MANAGED = ("/etc/claude-code/CLAUDE.md", "/Library/Application Support/ClaudeCode/CLAUDE.md")
POINTER = re.compile(r"gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]")
SLUG = re.compile(r"[^A-Za-z0-9]")


def checkout(cwd: str):
    """(the root of the checkout `cwd` is in, the main checkout's root) by walking up for `.git`, as
    repo_of does; (None, None) outside one."""
    folder = os.path.normpath(cwd)
    for _ in range(LEVELS):
        marker = os.path.join(folder, ".git")
        try:
            mode = os.lstat(marker).st_mode
        except OSError:
            mode = None
        if mode is not None:
            main = None
            if stat.S_ISREG(mode):
                try:
                    with open(marker, encoding="utf-8", errors="replace") as f:
                        pointer = POINTER.match(f.read(4096))
                except OSError:
                    pointer = None
                main = pointer.group(1).rstrip("/\\") if pointer else None
            return folder, main or folder
        parent = os.path.dirname(folder)
        if parent == folder:
            return None, None
        folder = parent
    return None, None


def walk(cwd: str, stop):
    """The folders from `cwd` up to `stop` (up to / when `stop` is None), the session's folder first."""
    folders, folder = [], os.path.normpath(cwd)
    for _ in range(LEVELS):
        folders.append(folder)
        parent = os.path.dirname(folder)
        if folder == stop or parent == folder:
            break
        folder = parent
    return folders


def rules(folder: str, depth: int = 0, budget: list = None) -> list:
    """The .md files of a rules folder, by name, with the folders below it to `depth` levels, at
    most FOLDERS folders listed in all (`budget` holds how many are left)."""
    budget = [FOLDERS] if budget is None else budget
    if budget[0] <= 0:
        return []
    budget[0] -= 1
    try:
        names = sorted(os.listdir(folder))[:LISTED]
    except (OSError, ValueError):
        return []
    found = []
    for name in names:
        path = os.path.join(folder, name)
        if name.endswith(".md") and os.path.isfile(path):
            found.append(path)
        elif depth > 0 and os.path.isdir(path):
            found += rules(path, depth - 1, budget)
    return found


def claude(cwd: str, home: str) -> list:
    root, main = checkout(cwd)
    found = [("managed", path) for path in MANAGED] + [("user", os.path.join(home, ".claude", "CLAUDE.md"))]
    found += [("user-rule", path) for path in rules(os.path.join(home, ".claude", "rules"), DEPTH)]
    folders = walk(cwd, None)[::-1]
    names = (("project", "CLAUDE.md"), ("project", os.path.join(".claude", "CLAUDE.md")), ("project-local", "CLAUDE.local.md"))
    tree = [(kind, os.path.join(folder, name)) for folder in folders for kind, name in names]
    user = os.path.join(home, ".claude", "CLAUDE.md")  # the walk may pass it: it does not count
    if not any(os.path.isfile(path) for _, path in tree if path != user):
        tree = [("project", os.path.join(folder, name)) for folder in folders for name in ("AGENTS.md", os.path.join(".claude", "AGENTS.md"))]
    found += tree
    found += [("rule", path) for path in rules(os.path.join(root or os.path.normpath(cwd), ".claude", "rules"), DEPTH)]
    found.append(("memory", os.path.join(home, ".claude", "projects", SLUG.sub("-", main or os.path.normpath(cwd)), "memory", "MEMORY.md")))
    return found


def codex(cwd: str, home: str) -> list:
    root, _ = checkout(cwd)
    codex_home = os.environ.get("CODEX_HOME")
    codex_home = codex_home if codex_home and codex_home.startswith("/") else os.path.join(home, ".codex")
    first = lambda folder: next((p for p in (os.path.join(folder, "AGENTS.override.md"), os.path.join(folder, "AGENTS.md"))
                                 if os.path.isfile(p)), None)
    found = [("user", first(codex_home))]
    found += [("project", first(folder)) for folder in walk(cwd, root or os.path.normpath(cwd))[::-1]]
    return [(kind, path) for kind, path in found if path]


def grok(cwd: str, home: str) -> list:
    root, _ = checkout(cwd)
    found = []
    for folder in walk(cwd, root or os.path.normpath(cwd))[::-1]:
        found += [("project", os.path.join(folder, name)) for name in ("AGENTS.md", "Agents.md", "AGENT.md", "CLAUDE.md", "Claude.md")]
        found.append(("project-local", os.path.join(folder, "CLAUDE.local.md")))
        found += [("rule", path) for path in rules(os.path.join(folder, ".grok", "rules"))]
    top = root or os.path.normpath(cwd)
    found += [("rule", path) for path in rules(os.path.join(top, ".claude", "rules")) + rules(os.path.join(top, ".cursor", "rules"))]
    return found


def antigravity(cwd: str, home: str) -> list:
    root, _ = checkout(cwd)
    gemini = os.path.join(home, ".gemini")
    found = [("user", os.path.join(folder, name)) for folder in (gemini, os.path.join(gemini, "config")) for name in ("AGENTS.md", "GEMINI.md")]
    found += [("user-rule", path) for path in rules(os.path.join(gemini, "config", "rules"))]
    for folder in walk(cwd, root if root else os.path.normpath(cwd)):
        found += [("project", os.path.join(folder, name)) for name in ("AGENTS.md", "GEMINI.md", os.path.join(".agents", "AGENTS.md"),
                                                                       os.path.join(".agents", "GEMINI.md"))]
        found += [("rule", path) for path in rules(os.path.join(folder, ".agents", "rules")) + rules(os.path.join(folder, ".agent", "rules"))]
    return found


AGENTS = {"claude": claude, "codex": codex, "grok": grok, "antigravity": antigravity}


def conditional(head: bytes) -> bool:
    """Whether a rule's front matter has `paths:`: Claude Code loads it only when a matching file is read."""
    lines = head.split(b"\n")
    if lines[0].strip() != b"---":
        return False
    for line in lines[1:]:
        if line.strip() == b"---":
            return False
        if b":" in line and line.split(b":", 1)[0].strip() == b"paths":
            return True
    return False


def shown(path: str, root, home: str) -> str:
    for base, mark in ((root, ""), (home, "~/")):
        if base and base != "/" and path.startswith(base.rstrip("/") + "/"):
            return mark + path[len(base.rstrip("/")) + 1:]
    return path


def within(path: str, real: str, roots: list) -> bool:
    """Whether what `path` leads to is read: a file under the first of `roots` (the checkout or the
    session's folder, then the home folder, each as written and as resolved) that holds `path` as
    written; out of them, the file itself, with no link on its way."""
    path = os.path.normpath(path)
    for written, resolved in roots:
        if path.startswith(written + "/"):
            return real.startswith(resolved + "/")
    return real == path


def found(agent: str, cwd) -> list:
    """The instruction files `agent` loads at the start of a session in `cwd`, as the record holds them."""
    lister = AGENTS.get(agent)
    if lister is None or not isinstance(cwd, str) or not cwd.startswith("/"):
        return []
    home = os.path.expanduser("~")
    root, _ = checkout(cwd)
    roots = [(written, os.path.realpath(written)) for written in (root or os.path.normpath(cwd), os.path.normpath(home))]
    roots = [(written, resolved) for written, resolved in roots if written != "/" and resolved != "/"]
    files, seen = [], set()
    for kind, path in lister(cwd, home):
        if len(files) >= FILES:
            break
        # The file a link leads to is found first, then opened without following a link: what is
        # read is the file whose name was checked, even when the link changes in between.
        real = os.path.realpath(path)
        try:
            fd = os.open(real, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0))
        except OSError:
            continue
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or (info.st_dev, info.st_ino) in seen:
                continue
            data = os.read(fd, READ_MAX) if info.st_size <= READ_MAX else os.read(fd, 4096)
        except OSError:
            continue
        finally:
            os.close(fd)
        if kind in ("rule", "user-rule") and agent == "claude" and conditional(data[:4096]):
            continue
        seen.add((info.st_dev, info.st_ino))
        entry = {"kind": kind, "path": red.place(shown(os.path.normpath(path), root, home), PATH_MAX)}
        if not real.endswith(".md") or not within(path, real, roots):
            files.append(entry)  # a link to some other file (a key named CLAUDE.md), or out of its folder: nothing of what it leads to
            continue
        entry["bytes"] = info.st_size
        if info.st_size <= READ_MAX and len(data) == info.st_size:
            entry["sha"] = hashlib.sha256(data).hexdigest()[:16]
        files.append(entry)
    return files
