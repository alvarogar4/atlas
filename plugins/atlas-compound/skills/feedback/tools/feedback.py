"""Feedback for agent plugins: one observation becomes a GitHub issue plus a private entry.

    uv run --no-project --quiet python -I feedback.py save (--plugin NAME | --repo PATH) --title TEXT
        --body-file ISSUE.md --entry-file PRIVATE.md [--category NAME] [--dry-run] [--public-ok]
    uv run --no-project --quiet python -I feedback.py save --resume ENTRY [--title TEXT] [--body-file ISSUE.md] [--public-ok]
    uv run --no-project --quiet python -I feedback.py scrub FILE [--title TEXT] [--entry ENTRY]
        [--plugin NAME | --repo PATH] [--closes NUMBER]...
    uv run --no-project --quiet python -I feedback.py list [--json]
    uv run --no-project --quiet python -I feedback.py mark ENTRY (--applied --pr URL | --dismissed --reason TEXT)
    uv run --no-project --quiet python -I feedback.py check [PATH]... [--candidates] [--prepare]

save    Both halves or nothing counts as saved: the private entry in the target's
        .local/feedback/<machine>/ and the issue in its GitHub repository. Anything else ends in a
        line that starts `NOT SAVED:` and a non-zero exit code (1 failed or blocked, 2 could not
        run, 3 waiting for the user's OK because the repository is not private).
scrub   The pattern check on text that is about to leave the computer. Exit 0 clean (words to
        review may be listed), 1 blocked, 2 could not run.
list    Entries by status for every configured checkout and the current repository, open issues
        that carry the marker and have no entry here, and legacy entries. Read-only.
mark    Record what `improve` did with an entry.
check   The state of gh, the configured checkouts and the data folder, and a report on each PATH.
        --candidates adds the checkouts that could be configured. Read-only unless --prepare is
        given.

The GitHub CLI is `gh` unless ATLAS_COMPOUND_GH names another binary. Standard library only.
"""
import argparse
import datetime
import getpass
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

MARKER = "atlas-compound-feedback"
MARKER_RE = re.compile(r"<!--\s*" + MARKER + r":\s*([0-9a-f]{8})\s*-->")
BODY_BEGIN, BODY_END = "<!-- issue-body:begin -->", "<!-- issue-body:end -->"
CATEGORIES = ("missing-context", "wrong-approach", "skipped-step", "unclear-instruction", "tool-misuse", "other")
STATUSES = ("draft", "pending", "applied", "dismissed")
FIELDS = ("id", "status", "created", "machine", "plugin", "repo", "category", "title", "issue_url", "issue_number",
          "pr", "applied", "dismissed", "reason")
LEGACY = (".claude", "learnings", "feedback")
ISSUE_URL = re.compile(r"https://github\.com/([^/\s]+/[^/\s]+)/issues/(\d+)\b")
PR_URL = re.compile(r"https://github\.com/([^/\s]+/[^/\s]+)/pull/(\d+)/?\Z")


class Stop(Exception):
    """The command cannot go on. The message is what the user reads; code is the exit code."""

    def __init__(self, message: str, code: int = 1):
        super().__init__(message)
        self.code = code


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def git(folder: Path, *args: str):
    """The output of one git command, or None when it fails."""
    try:
        out = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


# --- GitHub, through one function ----------------------------------------------------------

class GhError(Exception):
    """gh could not be started, or one of its commands failed."""


def gh(*args: str) -> str:
    """Run the GitHub CLI and return its output. Every call names its repository with -R, so
    the folder the tool runs in never decides where something goes."""
    binary = os.environ.get("ATLAS_COMPOUND_GH") or "gh"
    env = dict(os.environ, GH_PROMPT_DISABLED="1", NO_COLOR="1")
    try:
        out = subprocess.run([binary, *args], capture_output=True, text=True, timeout=90, env=env,
                             stdin=subprocess.DEVNULL)
    except FileNotFoundError as exc:
        raise GhError(f"the GitHub CLI ({binary}) is not installed") from exc
    except (OSError, subprocess.SubprocessError) as exc:
        raise GhError(f"the GitHub CLI ({binary}) did not run: {exc}") from exc
    if out.returncode != 0:
        lines = (out.stderr or out.stdout).strip().splitlines()
        raise GhError(lines[0][:300] if lines else f"gh exited with {out.returncode}")
    return out.stdout


def gh_state() -> str:
    """`ok`, `not logged in` or `not installed`."""
    try:
        gh("auth", "status")
        return "ok"
    except GhError as exc:
        return "not installed" if "not installed" in str(exc) or "did not run" in str(exc) else "not logged in"


def visibility(slug: str) -> str:
    """`private`, `public`, `internal`, or `unknown: <why>`. Only `private` posts without a wait."""
    try:
        value = json.loads(gh("repo", "view", slug, "--json", "visibility")).get("visibility")
    except (GhError, ValueError, AttributeError) as exc:
        return f"unknown: {exc}"
    return value.lower() if isinstance(value, str) and value.lower() in ("private", "public", "internal") else "unknown: no answer"


def issue_id(body) -> str:
    m = MARKER_RE.search(body or "")
    return m.group(1) if m else ""


def marked_issues(slug: str) -> list:
    """Every issue of a repository that carries the marker, open or closed."""
    raw = gh("issue", "list", "-R", slug, "--state", "all", "--search", f"{MARKER} in:body", "--limit", "500",
             "--json", "number,title,url,state,body")
    return [dict(i, id=issue_id(i.get("body"))) for i in json.loads(raw) if issue_id(i.get("body"))]


def find_issue(slug: str, ident: str):
    """The issue that carries one id, or None. The search index runs a few seconds behind a new
    issue, so the newest issues are also read directly."""
    for args in (("--search", f"{ident} in:body", "--limit", "20"), ("--limit", "30")):
        raw = gh("issue", "list", "-R", slug, "--state", "all", *args, "--json", "number,title,url,state,body")
        for issue in json.loads(raw):
            if issue_id(issue.get("body")) == ident:
                return issue
    return None


# --- the target: where an entry and its issue go -------------------------------------------

class Target:
    def __init__(self, source: Path, root: Path, plugin):
        self.source, self.root, self.plugin = source, root, plugin
        self.slug = cc.github_repo(root)

    @property
    def label(self) -> str:
        return f"plugin {self.plugin}" if self.plugin else "repository"


def installed_copy(path: Path) -> bool:
    """True for a folder inside an agent's own plugin store (a dot-folder's `plugins/`): those
    copies are replaced on every update, so nothing is ever kept there."""
    parts = path.parts
    return any(a.startswith(".") and len(a) > 1 and b == "plugins" for a, b in zip(parts, parts[1:]))


def resolve_target(plugin, repo) -> Target:
    if plugin:
        found = cc.plugin_source(plugin)
        if not found:
            raise Stop(f"no configured checkout lists the plugin `{plugin}`. Add the checkout of its source to the "
                       "Atlas config as an ATLAS_COMPOUND_REPO line (/atlas-compound:setup does it). An installed "
                       "copy of a plugin is replaced on every update and is never used.", 2)
        source, root = found
    else:
        folder = Path(repo).expanduser().resolve()
        if not folder.is_dir():
            raise Stop(f"{folder} is not a folder", 2)
        if git(folder, "rev-parse", "--show-toplevel") is None:
            raise Stop(f"{folder} is not a git checkout: feedback needs a repository that can hold an issue", 2)
        source = root = cc.main_checkout(folder)
    if installed_copy(source):
        raise Stop(f"{source} is an installed copy of a plugin, replaced on every update: point "
                   "ATLAS_COMPOUND_REPO at the checkout of its source instead", 2)
    return Target(source, root, plugin)


def entry_target(entry: Path) -> Target:
    """The target an existing entry belongs to, from where it sits: <source>/.local/feedback/<machine>/<file>."""
    parts = entry.parts
    if len(parts) < 5 or parts[-4:-2] != (cc.LOCAL, "feedback"):
        legacy = " (a legacy entry is read-only: it has no issue)" if parts[-4:-1] == LEGACY else ""
        raise Stop(f"{entry} is not a feedback entry{legacy}: entries live in <source>/{cc.LOCAL}/feedback/<machine>/", 2)
    source = entry.parents[3]
    root = cc.main_checkout(source)
    plugin = next((name for name, folder in cc.catalog(root).items() if folder == source), None)
    return Target(source, root, plugin)


# --- entries -------------------------------------------------------------------------------

def encode(value) -> str:
    text = str(value)
    plain = re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _./:#@+-]*", text) and not text.endswith(" ") and ": " not in text
    return text if plain else json.dumps(text, ensure_ascii=False)


def render_entry(meta: dict, private: str, issue_body: str) -> str:
    keys = [k for k in FIELDS if meta.get(k) not in (None, "")] + sorted(k for k in meta if k not in FIELDS)
    head = "\n".join(f"{k}: {encode(meta[k])}" for k in keys)
    return (f"---\n{head}\n---\n\n{private.strip()}\n\n## Issue as filed\n\n{BODY_BEGIN}\n{issue_body.strip()}\n"
            f"{BODY_END}\n")


def parse_entry(path: Path):
    """(meta, private text, issue body) of an entry; Stop when the file is not one."""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise Stop(f"{path} cannot be read: {exc.strerror}", 2) from exc
    m = re.match(r"---\n(.*?)\n---\n?(.*)\Z", text, re.S)
    if not m:
        raise Stop(f"{path} has no frontmatter: not a feedback entry", 2)
    meta = {}
    for line in m.group(1).splitlines():
        key, sep, value = line.partition(":")
        if not sep or not key.strip():
            continue
        value = value.strip()
        if value.startswith('"'):
            try:
                value = json.loads(value)
            except ValueError:
                value = value.strip('"')
        meta[key.strip()] = value
    rest = m.group(2)
    begin, end = rest.rfind(BODY_BEGIN), rest.rfind(BODY_END)
    if 0 <= begin < end:
        issue_body = rest[begin + len(BODY_BEGIN):end].strip()
        private = re.sub(r"\n## Issue as filed\s*\Z", "", rest[:begin].rstrip()).strip()
    else:
        issue_body, private = "", rest.strip()
    return meta, private, issue_body


def write_new(path: Path, text: str) -> None:
    """Create a file, private, and never replace one that is there (FileExistsError)."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())


def rewrite(path: Path, text: str) -> None:
    """Replace an entry whole: written beside it and renamed into place."""
    with tempfile.NamedTemporaryFile("w", dir=path.parent, prefix=".entry.", delete=False, encoding="utf-8") as tmp:
        try:
            tmp.write(text)
            tmp.flush()
            os.fsync(tmp.fileno())
            os.chmod(tmp.name, 0o600)
            os.replace(tmp.name, path)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)


def slugify(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40].strip("-") or "feedback"


# --- scrub: what may never leave, and what to look at twice --------------------------------

CODE_HOSTS = {"github.com", "gist.github.com", "raw.githubusercontent.com", "gitlab.com", "bitbucket.org",
              "codeberg.org"}
DOC_HOSTS = {"docs.github.com", "cli.github.com", "code.claude.com", "platform.claude.com", "docs.anthropic.com",
             "agentskills.io", "modelcontextprotocol.io", "developers.openai.com", "docs.x.ai", "docs.astral.sh",
             "bun.sh", "duckdb.org", "docs.python.org", "git-scm.com", "developer.mozilla.org", "semver.org",
             "en.wikipedia.org"}
# What an agent signs its commits and pull requests with: one page and one address, public and
# the same for everybody. Nothing else on those hosts is let through.
SIGNATURE_LINKS = {"https://claude.com/claude-code"}
SIGNATURE_MAIL = {"noreply@anthropic.com"}
EXAMPLE_HOST = re.compile(r"(?:^|\.)example\.(?:com|org|net)\Z|\.(?:example|invalid|test)\Z")
# Rules that always block, as data: (rule, pattern, what it is). A new shape is a new line.
HARD = [
    ("home-path", r"(?<![\w.])/(?:Users|home|root)/[^\s`'\"<>)\]]+|(?<![\w/.~])~/[^\s`'\"<>)\]]*|\b[A-Za-z]:\\Users\\\S+",
     "a home folder path"),
    ("email", r"(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b", "an email address"),
    ("secret", r"\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{20,}", "a token"),
    ("secret", r"\bsk-[A-Za-z0-9_-]{20,}|\bxox[abeprs]-[A-Za-z0-9-]{10,}|\bA[KS]IA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}",
     "a token"),
    ("secret", r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}", "a signed token"),
    ("secret", r"-----BEGIN [A-Z ]*PRIVATE KEY-----", "a private key"),
    ("secret", r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}|\bauthorization\s*:\s*(?:basic|token|digest)\s+\S{8,}", "a credential"),
    ("secret", r"\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)[A-Z0-9_]*\s*[=:]\s*['\"]?[^\s'\"`]{8,}",
     "a value after a secret-looking name"),
    ("secret", r"(?i)\b\w*(?:key|token|secret|password|passwd)\w*=['\"]?[^\s'\"`]{8,}", "a value after a secret-looking name"),
    ("secret", r"\b[A-Z][A-Z0-9_]{2,}=['\"]?[A-Za-z0-9+=_-]{20,}", "a long value after KEY="),
    ("id", r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b", "a UUID or session id"),
    ("id", r"\b[0-9a-fA-F]{32,}\b|\b(?:session|sess|agent|msg|toolu|req|thread|run)_[A-Za-z0-9]{12,}\b",
     "an id of a session, a run or a commit"),
    ("ip", r"(?<![\w:])(?:[0-9A-Fa-f]{1,4}:){4,7}[0-9A-Fa-f]{1,4}(?![\w:])", "a network address"),
]
HARD = [(rule, re.compile(pattern), why) for rule, pattern, why in HARD]
IPV4 = re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])")
URL = re.compile(r"\b[A-Za-z][A-Za-z0-9+.-]*://[^\s<>)\]'\"`]+")
CLOSING = re.compile(r"(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]+"
                     r"((?:[\w.-]+/[\w.-]+)?#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+)")
HOST_BEFORE = re.compile(r"(?i)(?:@|\b(?:host|hostname|machine|ssh|scp|sftp|rsync|mosh|ping)\s+)\Z")
HOST_AFTER = re.compile(r"\.(?:local|lan|home|internal|localdomain)\b|:[/~]")
# Ordinary words: a login, a machine tag or a folder with one of these names identifies nobody.
COMMON = frozenset("""
about above across admin after again agent agents also analytics another api app apps archive archives area areas
back backend backup backups base bin board book books box branch branches brain build builds cache change changes
check checks class cli client clients clone clones cloud code codes command commands common company config configs
content context copy core data database date debug default demo demos deploy desk desktop dev develop developer
development device dir disk dist doc docs document documents done down download downloads draft drafts drive edit
editor engine env error errors eval evals event events example examples external feature features feedback file files
find first folder folders fork forks form format frontend from full game general git github global group groups guest
guide have help here home host hosts idea ideas image images improve inbox index info infra input install internal
into issue issues item items job jobs key keys lab labs laptop last learn learning lib library libs link links list
lists local log logs mac machine machines main make manager map master media memory misc mobile mode model models
module modules more name names net network next node nodes note notes office open ops org other output over owner
package packages page pages part parts path paths personal place plan plans platform play playground plugin plugins
point post posts private pro process prod product production program project projects public pull push read real
record records release releases remote repo repos report reports repository research resource resources review reviews
root rule rules run runner runs sample samples sandbox save school scratch scratchpad script scripts search server
servers service services session sessions set settings setup share shared shell shop show side site sites skill
skills snapshot source sources space spec specs src stage staging start state static status step steps store studio
study style sync system systems table task tasks team teams temp template templates test testing tests text that the
theme this time tmp todo tool tools top track tree trunk type ubuntu under unit update updates use user users util
utils var vendor version versions view views web website wiki with work worker workers workflow workflows workspace
workspaces worktree worktrees write year
""".split())


class Hit:
    def __init__(self, line, rule: str, text: str, why: str):
        self.line, self.rule, self.why = line, rule, why
        show = text[:6] + "…" if rule in ("secret", "id") else text
        self.text = show if len(show) <= 48 else show[:47] + "…"

    def __str__(self) -> str:
        where = self.line if isinstance(self.line, str) else f"line {self.line}"
        return f"  {where:<9} {self.rule:<10} {self.text}  ({self.why})"


def word_pattern(word: str, strict: bool):
    """A whole-word, case-insensitive pattern. `strict` also treats - and _ as part of a word,
    so `notes` is not found inside `demo-notes`."""
    edge = r"A-Za-z0-9_-" if strict else r"A-Za-z0-9"
    inner = r"\s+".join(re.escape(part) for part in word.split())
    return re.compile(rf"(?<![{edge}]){inner}(?![{edge}])", re.I)


def scrub_words() -> list:
    """The lines of the private word list. A list that is configured and cannot be read stops
    everything: nobody knows what it would have caught."""
    configured = cc.read_key("ATLAS_COMPOUND_SCRUB")
    if not configured:
        return []
    try:
        lines = Path(configured).expanduser().read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        raise Stop(f"ATLAS_COMPOUND_SCRUB names {configured}, which cannot be read ({exc.strerror}): "
                   "nothing is checked without it", 2) from exc
    return [line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#")]


def public_names(target) -> set:
    """Names that are public already: every plugin and skill of the configured catalogs and of
    the target, and the target repository's owner and name."""
    names = set()
    catalogs = [cc.catalog(repo) for repo in cc.repos()] + ([cc.catalog(target.root)] if target else [])
    for found in catalogs:
        for name, folder in found.items():
            names.add(name.lower())
            skills = folder / "skills"
            if skills.is_dir():
                names.update(p.name.lower() for p in skills.iterdir() if p.is_dir())
    if target and target.slug:
        names.update(target.slug.lower().split("/"))
    return names


def working_folders(entry_text: str) -> list:
    """The folders whose names count as private: where the tool runs, and the working folder the
    entry records for the session."""
    found = [Path.cwd()]
    for value in re.findall(r"(?im)^[\s>*-]*working folder[*\s]*:[*\s]*`?([^`\n]+?)`?\s*$", entry_text or ""):
        found.append(Path(value.strip()).expanduser())
    return found


def identity(target, entry_text: str) -> list:
    """(word, rule, why, blocks) for what this machine knows about its user: the login and git
    names, the machine tag and host name, and the folder names of the working paths. Public
    names and ordinary words are dropped; machine and folder words need four characters."""
    public = public_names(target) | COMMON
    words = {}

    def add(word, rule, why, blocks, least):
        word = (word or "").strip()
        if len(word) >= least and word.lower() not in public and not word.isdigit():
            words.setdefault(word.lower(), (word, rule, why, blocks))

    logins = {os.environ.get("LOGNAME"), os.environ.get("USER"), Path.home().name}
    try:
        logins.add(getpass.getuser())
    except (OSError, KeyError):
        pass
    for login in logins:
        add(login, "user", "the login name of this computer's user", True, 3)
    for folder in {Path.cwd()} | ({target.root} if target else set()):
        name = git(folder, "config", "--get", "user.name")
        if name:
            add(name, "user", "the git user name", True, 3)
            for part in re.split(r"[^\w'-]+", name):
                add(part, "user", "a part of the git user name", True, 3)
    tags = {cc.machine(), cc.machine_from_hostname(), socket.gethostname().split(".")[0]}
    for tag in tags:
        add(tag, "machine", "the name of this machine", bool(re.search(r"[\d_-]", tag)), 4)
    for folder in working_folders(entry_text):
        inside = target is not None and (folder == target.root or target.root in folder.parents)
        for part in (target.root.parts if inside else folder.parts):
            add(part, "folder", "a folder name of the working path", False, 4)
    return list(words.values())


def scrub(parts: list, target=None, entry_text: str = "", closes=None):
    """Check text that is about to leave the computer. `parts` is [(label, text)]: a text with
    label None is reported by line number. Returns (blocked, review): lists of Hit."""
    blocked, review = [], []
    private = [(word, word_pattern(word, strict=False)) for word in scrub_words()]
    known = [(word, rule, why, blocks, word_pattern(word, strict=rule != "user"))
             for word, rule, why, blocks in identity(target, entry_text)]
    for label, text in parts:
        for number, line in enumerate(MARKER_RE.sub("", text).splitlines(), 1):
            where = label or number
            for rule, pattern, why in HARD:
                for m in pattern.finditer(line):
                    if rule == "email" and (EXAMPLE_HOST.search(m.group().split("@")[1].lower())
                                            or m.group().lower() in SIGNATURE_MAIL | {f"git@{h}" for h in CODE_HOSTS}):
                        continue
                    blocked.append(Hit(where, rule, m.group(), why))
            for m in IPV4.finditer(line):
                if all(int(n) <= 255 for n in m.group().split(".")) and m.group() not in ("127.0.0.1", "0.0.0.0"):
                    blocked.append(Hit(where, "ip", m.group(), "a network address"))
            for m in URL.finditer(line):
                parsed = urlsplit(m.group())
                host = (parsed.hostname or "").lower()
                if m.group().rstrip("/.,;:") in SIGNATURE_LINKS:
                    continue
                if parsed.scheme.lower() not in ("http", "https") or parsed.username or not (
                        host in CODE_HOSTS | DOC_HOSTS or EXAMPLE_HOST.search(host)):
                    blocked.append(Hit(where, "url", m.group(), "a link that is not public code hosting or documentation"))
                elif host in CODE_HOSTS and not (target and target.slug and (parsed.path.lower() + "/").startswith(
                        f"/{target.slug.lower()}/")):
                    review.append(Hit(where, "link", m.group(), "a link to another repository: is it public?"))
            for word, pattern in private:
                for m in pattern.finditer(line):
                    blocked.append(Hit(where, "word", m.group(), "on the private word list"))
            for word, rule, why, blocks, pattern in known:
                for m in pattern.finditer(line):
                    before, after = line[:m.start()], line[m.end():]
                    in_path = before.endswith(("/", "\\")) or after.startswith(("/", "\\"))
                    by_host = bool(HOST_BEFORE.search(before) or HOST_AFTER.match(after))
                    if blocks or in_path or by_host:
                        blocked.append(Hit(where, rule, m.group(), why + (", in a path" if in_path and not blocks else "")))
                    else:
                        review.append(Hit(where, rule, m.group(), why))
    if closes is not None:
        text = "\n".join(text for _, text in parts)
        wanted = {f"#{n}" for n in closes}
        found = [m.group(1) for m in CLOSING.finditer(text)]
        lines = {line.strip() for line in text.splitlines()}
        for ref in found:
            if ref not in wanted:
                blocked.append(Hit("closing", "closing", ref, "a closing keyword on something this pull request does "
                                   "not fix: write `(see #n)`"))
        for ref in sorted(wanted):
            if f"Closes {ref}" not in lines or found.count(ref) != 1:
                blocked.append(Hit("closing", "closing", ref, f"needs exactly one line `Closes {ref}`"))
    return blocked, review


def print_hits(blocked: list, review: list, out=sys.stdout) -> None:
    if blocked:
        print(f"blocked ({len(blocked)}): rewrite as the generic pattern, then run again", file=out)
        for hit in blocked:
            print(hit, file=out)
    if review:
        print(f"check these ({len(review)}): not blocked. Keep each one only if it names nothing private", file=out)
        for hit in review:
            print(hit, file=out)


# --- save ----------------------------------------------------------------------------------

def read_file(path: str, what: str) -> str:
    try:
        text = Path(path).expanduser().read_text(encoding="utf-8")
    except OSError as exc:
        raise Stop(f"the {what} {path} cannot be read: {exc.strerror}", 2) from exc
    if not text.strip():
        raise Stop(f"the {what} {path} is empty", 2)
    return text


def confirm(entry: Path, slug: str) -> dict:
    """Read the entry back and ask GitHub for its issue: both halves, as they are now."""
    meta, _, _ = parse_entry(entry)
    if meta.get("status") != "pending" or not str(meta.get("issue_number", "")).isdigit():
        raise Stop(f"the entry {entry} does not hold its issue link after the write", 1)
    try:
        issue = json.loads(gh("issue", "view", str(meta["issue_number"]), "-R", slug, "--json", "number,url,state,body"))
    except (GhError, ValueError) as exc:
        raise Stop(f"the entry links {meta.get('issue_url')} but the issue could not be confirmed on GitHub ({exc}). "
                   f"Left behind: the entry {entry} and, if GitHub has it, the issue. To check again: "
                   f"save --resume {entry}", 1) from exc
    if issue_id(issue.get("body")) != meta.get("id"):
        raise Stop(f"issue #{meta['issue_number']} of {slug} does not carry the id of the entry {entry} "
                   f"({meta.get('id')}): the link is wrong. Nothing was changed on GitHub.", 1)
    return meta


def cmd_save(a) -> int:
    if a.resume:
        if a.plugin or a.repo or a.entry_file or a.dry_run:
            raise Stop("--resume takes the entry and, at most, --title, --body-file and --public-ok", 2)
        entry = Path(a.resume).expanduser().resolve()
        meta, private, body = parse_entry(entry)
        target = entry_target(entry)
        if meta.get("machine") != cc.machine() or entry.parent.name != cc.machine():
            raise Stop(f"{entry} belongs to the machine `{entry.parent.name}`: finish it there. This machine writes "
                       f"only under feedback/{cc.machine()}/", 2)
        if meta.get("status") == "pending":
            if not target.slug:
                raise Stop(f"{target.root} has no GitHub remote named origin, so the issue of {entry} cannot be checked", 1)
            confirm(entry, target.slug)
            return saved(meta, entry, target, "already saved")
        if meta.get("status") != "draft" or not re.fullmatch(r"[0-9a-f]{8}", str(meta.get("id", ""))):
            raise Stop(f"{entry} is {meta.get('status') or 'not a draft'}: only a draft can be finished", 2)
        title = (a.title or meta.get("title") or "").strip()
        body = read_file(a.body_file, "issue text") if a.body_file else body
    else:
        if not (a.title and a.body_file and a.entry_file) or bool(a.plugin) == bool(a.repo):
            raise Stop("save needs --plugin NAME or --repo PATH (one of them), --title, --body-file and --entry-file", 2)
        target = resolve_target(a.plugin, a.repo)
        title, body, private = a.title.strip(), read_file(a.body_file, "issue text"), read_file(a.entry_file, "private entry")
        if private.lstrip().startswith("---") or "## Observation" not in private:
            raise Stop("the private entry is the body only, with an `## Observation` section that holds the user's "
                       "words: the tool writes the frontmatter", 2)
        meta = {"id": secrets.token_hex(4), "status": "draft", "created": now(), "machine": cc.machine(),
                "plugin": target.plugin, "repo": target.slug, "category": a.category}
    body = MARKER_RE.sub("", body).strip()
    if not title or "\n" in title or not body:
        raise Stop("the issue needs a title on one line and a body", 2)

    blocked, review = scrub([("title", title), (None, body)], target, private)
    if blocked:
        print_hits(blocked, review)
        raise Stop(f"the issue text holds {len(blocked)} thing(s) that must not leave this computer (listed above). "
                   "Nothing was written and no issue was created. Rewrite them, then run save again.", 1)

    if a.dry_run:
        where = cc.local_dir(target.source, "feedback", cc.machine(), create=False)
        print("dry run: nothing written, nothing created")
        print(f"target: {target.label} ({target.source})")
        print(f"repository: {target.slug or 'no GitHub remote named origin: the issue cannot be created'}"
              + (f" ({visibility(target.slug)})" if target.slug else ""))
        print(f"entry: {where / (meta['created'][:10] + '-' + slugify(title) + '.md')}")
        print(f"issue title: {title}")
        print_hits(blocked, review)
        return 0

    # 1. The private half first: after this line the context is on disk whatever GitHub does.
    meta["title"] = title
    text = render_entry(meta, private, body)
    try:
        if a.resume:
            rewrite(entry, text)
        else:
            entry = cc.local_dir(target.source, "feedback", meta["machine"]) / f"{meta['created'][:10]}-{slugify(title)}.md"
            write_new(entry, text)
    except FileExistsError as exc:
        raise Stop(f"an entry with this title was already written today: {entry}. If it is a draft, finish it with "
                   f"save --resume {entry}; a different problem needs a different title. No issue was created.", 2) from exc
    except (OSError, cc.ConfigError, subprocess.SubprocessError) as exc:
        raise Stop(f"the private entry could not be written ({exc}). No issue was created and nothing is left behind.", 1) from exc
    kept = f"Left behind: the draft {entry} (status: draft), which holds the private context and the issue text."
    again = f"save --resume {entry}"
    print_hits([], review)

    # 2. The public half. Every failure from here keeps the draft.
    if not target.slug:
        raise Stop(f"{target.root} has no GitHub remote named origin, so no issue can be created. {kept} "
                   f"Add the remote, then: {again}", 1)
    try:
        issue = find_issue(target.slug, meta["id"]) if a.resume else None
    except GhError:
        issue = None
    if issue is None:
        seen = visibility(target.slug)
        if seen.startswith("unknown"):
            state = gh_state()
            if state != "ok":
                raise Stop(f"the GitHub CLI is {state}, so no issue can be created. {kept} Once gh works: {again}", 1)
        if seen != "private" and not a.public_ok:
            what = f"its visibility could not be read ({seen[9:]})" if seen.startswith("unknown") else f"it is {seen}"
            raise Stop(f"waiting for the user's OK. The issue would go to {target.slug} and {what}, so people other "
                       f"than the user may read it. {kept} After the user's OK: {again} --public-ok", 3)
        with tempfile.TemporaryDirectory() as tmp:
            body_file = Path(tmp) / "issue.md"
            body_file.write_text(f"{body}\n\n<!-- {MARKER}: {meta['id']} -->\n", encoding="utf-8")
            try:
                out = gh("issue", "create", "-R", target.slug, "--title", title, "--body-file", str(body_file))
            except GhError as exc:
                raise Stop(f"the issue could not be created in {target.slug} ({exc}). {kept} Once gh works: {again}", 1) from exc
        m = ISSUE_URL.search(out)
        if not m:
            raise Stop(f"gh did not answer with the address of the new issue, so it may or may not exist in {target.slug}. "
                       f"{kept} To link or create it: {again} (it looks for the id {meta['id']} first)", 1)
        url, number = m.group(), int(m.group(2))
    else:
        url, number = issue["url"], int(issue["number"])
        print(f"found issue #{number} with this entry's id: linking it instead of creating another")

    # 3. Link the two, then read both back.
    meta.update(status="pending", issue_url=url, issue_number=number)
    try:
        rewrite(entry, render_entry(meta, private, body))
    except OSError as exc:
        raise Stop(f"the issue {url} exists but its link could not be written to the entry ({exc}). Left behind: the "
                   f"issue, and the draft {entry} without the link. To link them: {again}", 1) from exc
    confirm(entry, target.slug)
    return saved(meta, entry, target, "saved")


def saved(meta: dict, entry: Path, target: Target, word: str) -> int:
    print(f"{word}: {meta.get('title')}")
    print(f"issue: {meta.get('issue_url')} (#{meta.get('issue_number')} in {target.slug})")
    print(f"entry: {entry}")
    print(f"id: {meta.get('id')}")
    return 0


# --- scrub, mark ---------------------------------------------------------------------------

def cmd_scrub(a) -> int:
    try:
        parts = [(None, read_file(a.file, "text"))]
        if a.title:
            parts.insert(0, ("title", a.title))
        entry_text = ""
        if a.entry:
            _, entry_text, _ = parse_entry(Path(a.entry).expanduser().resolve())
        target = resolve_target(a.plugin, a.repo) if a.plugin or a.repo else None
        blocked, review = scrub(parts, target, entry_text, a.closes)
    except (Stop, cc.ConfigError) as exc:
        print(f"NOT RUN: {exc}", file=sys.stderr)
        return 2
    print_hits(blocked, review)
    if not blocked:
        print("scrub: clean" + (f", {len(review)} to check" if review else ""))
    return 1 if blocked else 0


def cmd_mark(a) -> int:
    entry = Path(a.entry).expanduser().resolve()
    meta, private, body = parse_entry(entry)
    target = entry_target(entry)
    if entry.parent.name != cc.machine():
        raise Stop(f"{entry} belongs to the machine `{entry.parent.name}`: mark it there. This machine writes only "
                   f"under feedback/{cc.machine()}/, so trees from several machines never overwrite each other.", 1)
    if meta.get("status") not in STATUSES:
        raise Stop(f"{entry} has no known status", 1)
    if a.applied:
        m = PR_URL.match(a.pr or "")
        if not m:
            raise Stop("--applied needs --pr with the address of the pull request (https://github.com/<owner>/<name>/pull/<n>)", 2)
        if meta["status"] not in ("pending", "applied"):
            raise Stop(f"{entry} is a {meta['status']} entry: only a pending one, with its issue, can be applied", 1)
        if target.slug and m.group(1).lower() != target.slug.lower():
            raise Stop(f"that pull request is in {m.group(1)}, and this entry belongs to {target.slug}", 1)
        meta.update(status="applied", pr=a.pr.rstrip("/"), applied=now())
    else:
        if not (a.reason or "").strip():
            raise Stop("--dismissed needs --reason", 2)
        if meta["status"] not in ("draft", "pending", "dismissed"):
            raise Stop(f"{entry} is already applied", 1)
        meta.update(status="dismissed", reason=" ".join(a.reason.split()), dismissed=now())
    rewrite(entry, render_entry(meta, private, body))
    print(f"{meta['status']}: {entry}")
    return 0


# --- list ----------------------------------------------------------------------------------

def scope() -> list:
    """(root, configured) for every configured checkout, then the repository the tool runs in."""
    found = [(root, True) for root in cc.repos()]
    if git(Path.cwd(), "rev-parse", "--show-toplevel"):
        here = cc.main_checkout(Path.cwd().resolve())
        if here not in [root for root, _ in found] and not installed_copy(here):
            found.append((here, False))
    return found


def read_repo(root: Path, configured: bool) -> dict:
    sources = {root: None}
    for name, folder in sorted(cc.catalog(root).items()):
        sources[folder] = name
    info = {"path": str(root), "configured": configured, "github": cc.github_repo(root), "github_error": None,
            "entries": [], "issue_only": [], "legacy": []}
    for source, plugin in sources.items():
        for path in sorted(cc.local_dir(source, "feedback", create=False).glob("*/*.md")):
            try:
                meta, _, _ = parse_entry(path)
            except Stop:
                meta = {}
            status = meta.get("status") if meta.get("status") in STATUSES else "unreadable"
            number = meta.get("issue_number")
            info["entries"].append({
                "path": str(path), "plugin": plugin or meta.get("plugin"), "machine": path.parent.name, "status": status,
                "id": meta.get("id"), "title": meta.get("title") or path.stem, "category": meta.get("category"),
                "created": meta.get("created"), "issue_number": int(number) if str(number).isdigit() else None,
                "issue_url": meta.get("issue_url"), "issue_state": None, "pr": meta.get("pr")})
        for path in sorted(source.joinpath(*LEGACY).glob("*.md")):
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                text = ""
            status = re.search(r"(?m)^status:\s*\"?([\w-]+)", text)
            title = re.search(r"(?m)^# (.+)$", text)
            info["legacy"].append({"path": str(path), "plugin": plugin, "status": status.group(1) if status else None,
                                   "title": title.group(1).strip() if title else path.stem})
    if info["github"]:
        try:
            issues = marked_issues(info["github"])
        except (GhError, ValueError) as exc:
            info["github_error"] = str(exc)
        else:
            by_id = {issue["id"]: issue for issue in issues}
            mine = {entry["id"] for entry in info["entries"]}
            for entry in info["entries"]:
                if entry["id"] in by_id:
                    entry["issue_state"] = by_id[entry["id"]]["state"].lower()
            info["issue_only"] = [{"number": i["number"], "title": i["title"], "url": i["url"], "id": i["id"]}
                                  for i in issues if i["state"].upper() == "OPEN" and i["id"] not in mine]
    return info


def cell(text) -> str:
    return str(text if text is not None else "").replace("|", "\\|").replace("\n", " ")


def cmd_list(a) -> int:
    repos = [read_repo(root, configured) for root, configured in scope()]
    if a.json:
        print(json.dumps({"machine": cc.machine(), "repos": repos}, indent=2))
        return 0
    if not repos:
        print("No checkout is configured and this folder is not a repository: run /atlas-compound:setup.")
        return 0
    for info in repos:
        print(f"## {info['github'] or Path(info['path']).name}\n")
        print(f"Checkout: `{info['path']}`" + ("" if info["configured"] else " (the current repository, not configured)"))
        entries = sorted(info["entries"], key=lambda e: (STATUSES.index(e["status"]) if e["status"] in STATUSES else 9,
                                                         e["created"] or ""))
        if entries or info["issue_only"]:
            print("\n| Status | Plugin | Issue | Title | Machine | Entry |\n| --- | --- | --- | --- | --- | --- |")
            for e in entries:
                status = e["status"] + (", issue closed" if e["status"] == "pending" and e["issue_state"] == "closed" else "")
                issue = f"#{e['issue_number']}" if e["issue_number"] else ""
                print(f"| {status} | {cell(e['plugin'])} | {issue} | {cell(e['title'])} | {cell(e['machine'])} | `{e['path']}` |")
            for i in info["issue_only"]:
                print(f"| issue without an entry here | | #{i['number']} | {cell(i['title'])} | | {i['url']} |")
        count = lambda status: sum(1 for e in info["entries"] if e["status"] == status)
        legacy = info["legacy"]
        waiting = sum(1 for e in legacy if e["status"] == "pending")
        print(f"\n{count('pending')} pending, {count('applied')} applied, {count('dismissed')} dismissed, "
              f"{count('draft')} draft(s) never saved, {len(info['issue_only'])} open issue(s) without an entry here, "
              f"{len(legacy)} legacy" + (f" ({waiting} pending)" if legacy else "") + ".")
        if count("unreadable"):
            print(f"{count('unreadable')} file(s) under feedback/ could not be read as entries.")
        if legacy:
            folders = sorted({str(Path(e["path"]).parent) for e in legacy})
            print("Legacy entries (older format, no issue, read-only): " + ", ".join(f"`{f}`" for f in folders))
        if not info["github"]:
            print("No GitHub remote named origin: feedback cannot open issues for this checkout.")
        elif info["github_error"]:
            print(f"GitHub could not be reached ({info['github_error']}): issues without an entry here and closed "
                  "issues are not shown.")
        print()
    return 0


# --- check: what setup needs to know -------------------------------------------------------

def known_marketplaces() -> list:
    """Folders the user's Claude Code already knows as local marketplaces. Read-only."""
    home = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    try:
        data = json.loads((home / "plugins" / "known_marketplaces.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    found = []
    for value in data.values() if isinstance(data, dict) else []:
        source = value.get("source") if isinstance(value, dict) else None
        if isinstance(source, dict) and source.get("source") == "directory" and isinstance(source.get("path"), str):
            found.append(Path(source["path"]).expanduser())
    return found


def describe(folder: Path, prepare: bool) -> list:
    lines = []
    root = cc.main_checkout(folder)
    if root != folder and git(folder, "rev-parse", "--show-toplevel") == str(folder):
        lines.append(f"  a linked worktree of {root}: add the main checkout, never the worktree")
    if installed_copy(root):
        lines.append("  an installed copy inside an agent's plugin store: never a source, do not add it")
    names = sorted(cc.catalog(root))
    lines.append(f"  plugins: {', '.join(names) if names else 'none listed (feedback for it goes to the repository itself)'}")
    slug = cc.github_repo(root)
    if not slug:
        lines.append("  GitHub: no remote named origin on GitHub, so feedback cannot open issues here")
    else:
        seen = visibility(slug)
        note = {"private": "feedback posts without waiting"}.get(seen, "feedback shows the text and waits for your OK before it posts")
        lines.append(f"  GitHub: {slug}, {seen} ({note})")
    local = root / cc.LOCAL
    if git(root, "rev-parse", "--show-toplevel") is None:
        lines.append("  not a git checkout")
    elif subprocess.run(["git", "-C", str(root), "check-ignore", "-q", "--", str(local / "probe")],
                        capture_output=True).returncode == 0:
        lines.append(f"  {cc.LOCAL}/: ignored by git")
    elif prepare:
        try:
            cc.ensure_ignored(local)
            lines.append(f"  {cc.LOCAL}/: now ignored (a line was added to this checkout's .git/info/exclude)")
        except (cc.ConfigError, OSError) as exc:
            lines.append(f"  {cc.LOCAL}/: {exc}")
    else:
        lines.append(f"  {cc.LOCAL}/: not ignored yet (setup adds a line to this checkout's .git/info/exclude)")
    return lines


def cmd_check(a) -> int:
    state = gh_state()
    print("gh: " + {"ok": "installed and logged in", "not logged in": "installed, not logged in (run `gh auth login`)",
                    "not installed": "not installed (feedback cannot open issues without it)"}[state])
    print(f"config: {cc.config_path()}" + ("" if cc.config_path().is_file() else " (no file yet)"))
    print(f"machine: {cc.machine()} ({'ATLAS_MACHINE' if cc.read_key('ATLAS_MACHINE') else 'from the host name, not set'})")
    pinned = cc.read_key("ATLAS_COMPOUND_DATA")
    try:
        data = cc.data_dir(create=False)
        if a.prepare and pinned:  # the core checks a folder when it makes it; one that is there already is checked here
            cc.ensure_ignored(data)
            data = cc.data_dir()
        print(f"data folder: {data} ({'ATLAS_COMPOUND_DATA' if pinned else 'the default, not pinned'}"
              + (", ready" if a.prepare and pinned else "") + ")")
    except (cc.ConfigError, OSError) as exc:
        print(f"data folder: {exc}")
    configured = cc.repos()
    print("\nconfigured checkouts:" + ("" if configured else " none"))
    for root in configured:
        print(f"- {root}")
        print("\n".join(describe(root, a.prepare)))
    for value in cc.read_keys("ATLAS_COMPOUND_REPO"):
        if not Path(value).expanduser().is_dir():
            print(f"- {value}\n  missing: this ATLAS_COMPOUND_REPO line names a folder that does not exist")
    candidates = {}
    if a.candidates:  # only when asked: `setup` wants them, a feedback run has no use for other checkouts
        for folder in known_marketplaces():
            candidates.setdefault(folder, "a local marketplace your Claude Code knows")
        if git(Path.cwd(), "rev-parse", "--show-toplevel"):
            candidates.setdefault(Path(git(Path.cwd(), "rev-parse", "--show-toplevel")), "the repository you are in")
    for value in a.paths:
        candidates[Path(value).expanduser().resolve()] = "named"
    shown = False
    for folder, why in candidates.items():
        if not folder.is_dir():
            if why == "named":
                print(f"\n- {folder}\n  not a folder")
            continue
        folder = folder.resolve()
        if cc.main_checkout(folder) in configured and why != "named":
            continue
        if not shown:
            print("\ncandidates (not configured):")
            shown = True
        print(f"- {folder} ({why})")
        print("\n".join(describe(folder, False)))
    return 0


# --- command line --------------------------------------------------------------------------

def main(argv: list) -> int:
    parser = argparse.ArgumentParser(prog="feedback.py", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("save")
    p.add_argument("--plugin")
    p.add_argument("--repo")
    p.add_argument("--title")
    p.add_argument("--body-file")
    p.add_argument("--entry-file")
    p.add_argument("--category", choices=CATEGORIES, default="other")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--public-ok", action="store_true")
    p.add_argument("--resume")
    p = sub.add_parser("scrub")
    p.add_argument("file")
    p.add_argument("--title")
    p.add_argument("--entry")
    p.add_argument("--plugin")
    p.add_argument("--repo")
    p.add_argument("--closes", action="append", type=int)
    p = sub.add_parser("list")
    p.add_argument("--json", action="store_true")
    p = sub.add_parser("mark")
    p.add_argument("entry")
    p.add_argument("--applied", action="store_true")
    p.add_argument("--dismissed", action="store_true")
    p.add_argument("--pr")
    p.add_argument("--reason")
    p = sub.add_parser("check")
    p.add_argument("paths", nargs="*")
    p.add_argument("--candidates", action="store_true")
    p.add_argument("--prepare", action="store_true")
    a = parser.parse_args(argv)
    try:
        if a.command == "scrub":
            return cmd_scrub(a)
        if a.command == "mark" and a.applied == a.dismissed:
            raise Stop("mark needs --applied or --dismissed (one of them)", 2)
        return {"save": cmd_save, "list": cmd_list, "mark": cmd_mark, "check": cmd_check}[a.command](a)
    except (Stop, cc.ConfigError) as exc:
        code = exc.code if isinstance(exc, Stop) else 2
        print(("NOT SAVED: " if a.command == "save" else "") + str(exc), file=sys.stderr if a.command != "save" else sys.stdout)
        return code
    except Exception as exc:  # a bug must not look like a save
        if a.command != "save":
            raise
        print(f"NOT SAVED: the tool failed ({type(exc).__name__}: {exc}). Look in the target's {cc.LOCAL}/feedback/ "
              "folder for a draft before running save again.")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
