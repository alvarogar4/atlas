"""Feedback for agent plugins: one observation becomes a GitHub issue plus a private entry.

    sh ../../setup/tools/python.sh feedback.py save (--plugin NAME | --repo PATH | both) --title TEXT
        --body-file ISSUE.md --entry-file PRIVATE.md [--category NAME] [--dry-run] [--public-ok CODE]
    sh ../../setup/tools/python.sh feedback.py save --resume ENTRY [--title TEXT] [--body-file ISSUE.md] [--public-ok CODE]
    sh ../../setup/tools/python.sh feedback.py scrub FILE [--title TEXT] [--entry ENTRY]...
        [--plugin NAME] [--repo PATH] [--closes NUMBER]... [--no-closing]
    sh ../../setup/tools/python.sh feedback.py push --worktree DIR --branch NAME
        (--entry ENTRY... | --repo PATH) [--issue NUMBER]... [--public-ok CODE]
    sh ../../setup/tools/python.sh feedback.py pr --worktree DIR --base BRANCH --head BRANCH --title TEXT
        --body-file PR.md (--entry ENTRY... | --repo PATH) [--issue NUMBER]... [--public-ok CODE | --preview]
    sh ../../setup/tools/python.sh feedback.py edit-issue --entry ENTRY --issue NUMBER [--title TEXT] [--body-file ISSUE.md]
        [--public-ok CODE]
    sh ../../setup/tools/python.sh feedback.py list [--json] [--local]
    sh ../../setup/tools/python.sh feedback.py mark ENTRY (--applied --pr URL | --dismissed --reason TEXT)
    sh ../../setup/tools/python.sh feedback.py check [PATH]... [--candidates] [--prepare]

save    Both halves or nothing counts as saved: the private entry in the target's
        feedback/<machine>/ folder (<checkout>/.compound/.local/<plugin>/, ignored by git; see private_base)
        and the issue in its GitHub repository. Anything else ends in a
        line that starts `NOT SAVED:` and a non-zero exit code (1 failed or blocked, 2 could not
        run, 3 waiting for the user's OK because the repository is not private). The OK is the
        code that exit 3 prints: it stands for one repository, one title and one body.
scrub   The pattern check on text that is about to leave the computer. Exit 0 clean (words to
        review may be listed), 1 blocked, 2 could not run. A blocked finding is printed by its
        place and rule, never by the text it found.
push    The gate for the commits of an improvement: every commit, merges and root commits
        included, read from its raw object (its message, its file names, each file it adds or
        changes, whole) passes the scrub (a file that cannot be read as text, or a header the
        check does not read, stops it), every push address is the target repository on GitHub
        itself, with no url rewrite rule and no ssh alias that leads elsewhere, and a repository
        that is not private waits for the user's OK (exit 3, with a code). Then it pushes that one
        commit to that one branch: no force, no tag, no submodule. Anything else ends in `NOT PUSHED:`.
pr      The gate for the pull request: the title and the body pass the scrub and close each
        issue once, and a repository that is not private waits for the user's OK to that
        repository, base, head, title and body (exit 3, with a code). Then it opens the pull
        request with exactly that text. Anything else ends in `NOT OPENED:`. --preview runs every
        check, prints the text and its code, and opens nothing, whatever the visibility.
edit-issue  A recovery edit of an issue: the title and the body pass the scrub, are shown with a
        code, and only after the user's OK to that code (asked whatever the visibility) does
        exactly that text go to the issue. Anything else ends in `NOT EDITED:`.
list    Entries by status for every configured checkout and the current repository, open issues
        that carry the marker and have no entry here (with who filed them), and legacy entries.
        Read-only. --local asks GitHub nothing.
mark    Record what `improve` did with an entry.
check   The state of gh, the configured checkouts and the data folder, and a report on each PATH.
        --candidates adds the checkouts that could be configured. Read-only unless --prepare is
        given: then the PATHs are what to prepare, and nothing else is touched.

The GitHub CLI is `gh` unless ATLAS_COMPOUND_GH names another binary. Standard library only.
"""
import argparse
import collections
import contextlib
import datetime
import difflib
import fcntl
import getpass
import hashlib
import json
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

MARKER = "atlas-compound-feedback"
MARKER_RE = re.compile(r"<!--\s*" + MARKER + r":\s*([0-9a-f]{8})\s*-->")
MARKER_ANY = re.compile(r"<!--\s*" + MARKER + r"\b.*?-->", re.S)  # any form of it, to take out of a pasted text
BODY_BEGIN, BODY_END = "<!-- issue-body:begin -->", "<!-- issue-body:end -->"
CATEGORIES = ("missing-context", "wrong-pattern", "missing-check", "unclear-instruction", "tool-misuse", "other")
RENAMED = {"wrong-approach": "wrong-pattern", "skipped-step": "missing-check"}  # names an entry may hold from before
STATUSES = ("draft", "pending", "applied", "dismissed")
FIELDS = ("id", "status", "created", "machine", "plugin", "repo", "category", "title", "issue_url", "issue_number",
          "pr", "applied", "dismissed", "reason")
LEGACY = (".claude", "learnings", "feedback")
ISSUE_URL = re.compile(r"https://github\.com/([^/\s]+/[^/\s]+)/issues/(\d+)\b")
PR_URL = re.compile(r"https://github\.com/([^/\s]+/[^/\s]+)/pull/(\d+)/?\Z")
LIMIT = 500  # how many marked issues one `list` reads
ISSUE_FIELDS = "number,title,url,state,body,author"
LEFT = []  # what is on disk so far, for the message of an interrupted save


class Stop(Exception):
    """The command cannot go on. The message is what the user reads; code is the exit code."""

    def __init__(self, message: str, code: int = 1):
        super().__init__(message)
        self.code = code


class Unreachable(Stop):
    """GitHub did not answer, so nothing is known about the issue: the entry stays as it is."""


class Interrupted(BaseException):
    """The process was told to end (SIGTERM)."""


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def git_run(folder: Path, *args: str, timeout: int = 20):
    """One git command about a folder, or None when git cannot be started or does not answer.
    The environment is the core's: no variable that points git at another repository."""
    try:
        return subprocess.run(["git", "--no-optional-locks", "-C", str(folder), *args], capture_output=True, text=True,
                              timeout=timeout, env=cc.git_env(), stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None


def git(folder: Path, *args: str):
    """The output of one git command, or None when it fails."""
    out = git_run(folder, *args)
    return out.stdout.strip() if out is not None and out.returncode == 0 else None


# --- GitHub, through one function ----------------------------------------------------------

class GhError(Exception):
    """gh could not be started, or one of its commands failed."""


class GhMissing(GhError):
    """gh cannot be started at all."""


class GhTimeout(GhError):
    """gh was started and did not answer in time: what it did is not known."""


def gh(*args: str) -> str:
    """Run the GitHub CLI and return its output. Every call names its repository, so the folder
    the tool runs in never decides where something goes, and the host is always github.com."""
    binary = os.environ.get("ATLAS_COMPOUND_GH") or "gh"
    env = {k: v for k, v in os.environ.items() if k not in ("GH_REPO", "CLICOLOR_FORCE", "GH_FORCE_TTY")}  # these color JSON despite NO_COLOR
    env.update(GH_PROMPT_DISABLED="1", NO_COLOR="1", GH_HOST="github.com")
    try:
        out = subprocess.run([binary, *args], capture_output=True, text=True, timeout=90, env=env,
                             stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired as exc:
        raise GhTimeout(f"the GitHub CLI ({binary}) did not answer within 90 seconds") from exc
    except (OSError, subprocess.SubprocessError) as exc:
        raise GhMissing(f"the GitHub CLI ({binary}) is not installed or cannot be started") from exc
    if out.returncode != 0:
        lines = (out.stderr or out.stdout).strip().splitlines()
        raise GhError(lines[0][:300] if lines else f"gh exited with {out.returncode}")
    return out.stdout


def gh_state() -> str:
    """`ok`, `not logged in`, `not installed` or `not answering`, for github.com alone."""
    try:
        gh("auth", "status", "-h", "github.com")
        return "ok"
    except GhMissing:
        return "not installed"
    except GhTimeout:
        return "not answering"
    except GhError:
        return "not logged in"


_login = []


def gh_login():
    """The login gh works as, asked once per run. None when gh does not say."""
    if not _login:
        try:
            _login.append(gh("api", "user", "-q", ".login").strip() or None)
        except GhError:
            _login.append(None)
    return _login[0]


def repo_info(slug: str) -> tuple:
    """(visibility, default branch). The visibility is `private`, `public`, `internal` or
    `unknown: <why>`, and only `private` goes out without a wait. The branch is None when GitHub
    did not name it."""
    try:
        data = json.loads(gh("repo", "view", slug, "--json", "visibility,defaultBranchRef"))
        value, branch = data.get("visibility"), (data.get("defaultBranchRef") or {}).get("name")
    except (GhError, ValueError, AttributeError) as exc:
        return f"unknown: {exc}", None
    seen = value.lower() if isinstance(value, str) and value.lower() in ("private", "public", "internal") else "unknown: no answer"
    return seen, branch if isinstance(branch, str) and branch else None


def visibility(slug: str) -> str:
    return repo_info(slug)[0]


def issue_ids(body) -> list:
    return MARKER_RE.findall(body or "")


def issue_id(body) -> str:
    found = issue_ids(body)
    return found[0] if found else ""


def read_issues(slug: str, *args: str) -> list:
    """Issues of one repository as gh lists them, each with `id` (its marker), `author` (a login)
    and `mine` (filed by the login gh works as). An answer that is not a list is a failure."""
    try:
        raw = json.loads(gh("issue", "list", "-R", slug, "--state", "all", *args, "--json", ISSUE_FIELDS))
    except ValueError as exc:
        raise GhError("gh did not answer with a list of issues") from exc
    if not isinstance(raw, list):
        raise GhError("gh did not answer with a list of issues")
    login = (gh_login() or "").lower()
    found = []
    for issue in raw:
        if isinstance(issue, dict):
            author = (issue.get("author") or {}).get("login") or ""
            found.append(dict(issue, id=issue_id(issue.get("body")), author=author, mine=bool(login) and author.lower() == login))
    return found


def marked_issues(slug: str) -> tuple:
    """(issues, complete): every issue of a repository that carries the marker, open or closed,
    and whether that is all of them (False when the answer hit the limit of one query)."""
    found = read_issues(slug, "--search", f"{MARKER} in:body", "--limit", str(LIMIT))
    return [i for i in found if i["id"]], len(found) < LIMIT


def find_issue(slug: str, ident: str):
    """The one issue that carries an entry's id, or None when there is none. The search index
    runs a few seconds behind a new issue, so the newest issues are also read directly. The id
    is public once its issue exists, so anyone can file a second issue with it: only a single
    issue filed by the login gh works as is taken. GhError when GitHub did not answer."""
    found = {}
    for args in (("--search", f"{ident} in:body", "--limit", "20"), ("--limit", "30")):
        for issue in read_issues(slug, *args):
            if ident in issue_ids(issue.get("body")):
                found[issue["number"]] = issue
    if not found:
        return None
    numbers = ", ".join(f"#{n}" for n in sorted(found))
    if len(found) > 1:
        raise Stop(f"{len(found)} issues of {slug} carry this entry's id ({numbers}): one of them is not the entry's. "
                   "Nothing was linked, nothing was created and the draft is unchanged. Look at them on GitHub and "
                   f"delete the line <!-- {MARKER}: {ident} --> from the body of each one that is wrong (closing it is "
                   "not enough: closed issues are read too), then run save --resume again.", 1)
    issue = next(iter(found.values()))
    if not issue["mine"]:
        who = f"by {issue['author']}" if issue["author"] else "by an unknown author"
        me = f"not by the login gh works as ({gh_login()})" if gh_login() else "and gh did not say which login it works as"
        raise Stop(f"issue {numbers} of {slug} carries this entry's id and was filed {who}, {me}: it is not taken as "
                   "this entry's. Nothing was linked, nothing was created and the draft is unchanged.", 1)
    return issue


def view_issue(slug: str, number) -> dict:
    try:
        issue = json.loads(gh("issue", "view", str(number), "-R", slug, "--json", ISSUE_FIELDS))
    except ValueError as exc:
        raise GhError("gh did not answer with an issue") from exc
    if not isinstance(issue, dict):
        raise GhError("gh did not answer with an issue")
    return issue


# --- the target: where an entry and its issue go -------------------------------------------

class Target:
    def __init__(self, source: Path, root: Path, plugin):
        self.source, self.root, self.plugin = source, root, plugin
        self.slug = cc.github_repo(root)

    @property
    def label(self) -> str:
        return f"plugin {self.plugin}" if self.plugin else "repository"


def origin_addresses(folder: Path, target: Target, nothing: str) -> list:
    """The push addresses of origin, as git will use them. target.slug comes from the url origin
    names as written; git applies url rewrite rules (insteadOf, pushInsteadOf) and a pushurl on top
    of it. Stop unless the fetch address and every push address still name that repository."""
    fetch = git(folder, "remote", "get-url", "origin")
    urls = [u for u in (git(folder, "remote", "get-url", "--push", "--all", "origin") or "").splitlines() if u]
    if not fetch or not urls or any((cc.github_slug(u) or "").lower() != target.slug.lower() for u in [fetch, *urls]):
        raise Stop(f"a fetch or push address of `origin` is not {target.slug}, the repository its url names: a url "
                   f"rewrite rule (insteadOf, pushInsteadOf) or a pushurl points elsewhere. {nothing} Look at `git remote -v` "
                   "and at `git config --show-origin --get-regexp '^(url|remote)\\.'`.", 1)
    return list(dict.fromkeys(urls))


def installed_copy(path: Path) -> bool:
    """True for a folder inside an agent's own plugin store: a dot-folder's `plugins/`, or
    anything under the folder CLAUDE_CONFIG_DIR, CODEX_HOME or GROK_HOME names. Those copies are
    replaced on every update, so nothing is ever kept there."""
    parts = path.parts
    if any(a.startswith(".") and len(a) > 1 and b == "plugins" for a, b in zip(parts, parts[1:])):
        return True
    for name in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME"):
        store = os.environ.get(name)
        if store:
            root = Path(store).expanduser().resolve()
            if path == root or root in path.parents:
                return True
    return False


def refuse_installed(folder: Path) -> None:
    if installed_copy(folder):
        raise Stop(f"{folder} is an installed copy of a plugin, replaced on every update: point "
                   "ATLAS_COMPOUND_REPO at the checkout of its source instead", 2)


def resolve_target(plugin, repo) -> Target:
    root = None
    if repo:
        folder = Path(repo).expanduser().resolve()
        if not folder.is_dir():
            raise Stop(f"{folder} is not a folder", 2)
        if git(folder, "rev-parse", "--show-toplevel") is None:
            raise Stop(f"{folder} is not a git checkout: feedback needs a repository that can hold an issue", 2)
        root = cc.main_checkout(folder)
    if plugin:
        matches = cc.plugin_matches(plugin)
        if not matches:
            raise Stop(f"no configured checkout lists the plugin `{plugin}`. Add the checkout of its source to the "
                       "Atlas config as an ATLAS_COMPOUND_REPO line (/atlas-compound:setup does it). An installed "
                       "copy of a plugin is replaced on every update and is never used.", 2)
        if root is not None:
            matches = [m for m in matches if m[1] == root]
            if not matches:
                raise Stop(f"{root} is not a configured checkout that lists the plugin `{plugin}`", 2)
        elif len(matches) > 1:
            listed = "; ".join(str(r) for _, r in matches)
            raise Stop(f"{len(matches)} configured checkouts list the plugin `{plugin}`: {listed}. Say which one this "
                       f"is for: --plugin {plugin} --repo <one of them>", 2)
        source, root = matches[0]
    else:
        source = root
    refuse_installed(source)
    return Target(source, root, plugin)


def entry_target(entry: Path) -> Target:
    """The target an existing entry belongs to, from where it sits: <private folder>/<plugin>/
    feedback/<machine>/<file>, the private folder being <checkout>/.compound/.local/, or the state
    folder's for a checkout whose root is a plugin or that no config line names (private_base).
    The checkout is the configured one, or the one the tool runs in, whose private folder holds it."""
    parts = entry.parts
    if len(parts) < 5 or parts[-3] != "feedback":
        legacy = " (a legacy entry is read-only: it has no issue)" if parts[-4:-1] == LEGACY else ""
        raise Stop(f"{entry} is not a feedback entry{legacy}: entries live in <checkout>/.compound/.local/<plugin>/feedback/<machine>/", 2)
    owner = Path(os.path.realpath(entry.parents[3]))
    name = parts[-4]
    plugin = None if name == cc.WHOLE_CHECKOUT else name
    found = []
    for root, _ in scope():
        listed = cc.catalog(root)
        bases = {Path(os.path.realpath(base)) for base in cc.private_bases(root)}  # saved before setup named it, too
        if (plugin is None or plugin in listed) and owner in bases:
            found.append(Target(listed[plugin] if plugin else root, root, plugin))
    if not found:
        raise Stop(f"{entry} is not a feedback entry of a checkout here: neither a configured checkout nor the one you are in "
                   f"keeps its private data in {owner}. Entries live in <checkout>/.compound/.local/<plugin>/feedback/<machine>/; "
                   "for another checkout, add it to the Atlas config as an ATLAS_COMPOUND_REPO line. An entry saved while its "
                   "checkout had no config line sits in the state folder: move its plugin folder into <checkout>/.compound/.local/", 2)
    refuse_installed(found[0].source)
    return found[0]


def own_entry(entry: Path, verb: str) -> None:
    """Each machine writes only in its own folder, so trees of several machines never overwrite
    each other."""
    if entry.parent.name not in cc.own_machines():
        raise Stop(f"{entry} belongs to the machine `{entry.parent.name}`: {verb} it there. This machine writes only "
                   f"under feedback/{cc.machine()}/", 2 if verb == "finish" else 1)


# --- entries -------------------------------------------------------------------------------

LINE_BREAKS = {"\x85": "\\u0085", "\u2028": "\\u2028", "\u2029": "\\u2029"}  # what json.dumps keeps and splitlines() splits at


def encode(value) -> str:
    """A frontmatter value on one line: plain, or a JSON string with every character that could
    start a new line escaped."""
    text = str(value)
    plain = re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _./:#@+-]*", text) and not text.endswith(" ") and ": " not in text
    if plain:
        return text
    quoted = json.dumps(text, ensure_ascii=False)
    for char, escaped in LINE_BREAKS.items():
        quoted = quoted.replace(char, escaped)
    return quoted


def one_line(text: str) -> bool:
    """Whether a text is one line, for every character Python or an editor takes for a line break."""
    return len(text.splitlines()) <= 1 and not any(char in text for char in "\r\n")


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
    except UnicodeDecodeError as exc:
        raise Stop(f"{path} is not UTF-8 text: not a feedback entry", 2) from exc
    return parse_entry_text(text, path)


def parse_entry_text(text: str, path="the entry"):
    """parse_entry() on an entry's text."""
    m = re.match(r"---\n(.*?)\n---\n?(.*)\Z", text, re.S)
    if not m:
        raise Stop(f"{path} has no frontmatter: not a feedback entry", 2)
    meta = {}
    for line in m.group(1).split("\n"):  # only a newline ends a field: never a U+2028 inside a value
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


def must_be_ignored(path: Path) -> None:
    """Refuse a private file that git could commit, when its folder sits in a checkout (a state
    folder placed in one): tracked, or covered by no ignore rule. The folder may be ignored while
    a rule lets this very path through (`!state/**/feedback/`), so git is asked about the path itself."""
    if not cc.inside_checkout(path):
        return
    ignored = git_run(path.parent, "check-ignore", "--no-index", "-q", "--", str(path))
    tracked = git_run(path.parent, "ls-files", "--", str(path))
    if ignored is None or ignored.returncode not in (0, 1) or tracked is None or tracked.returncode != 0:
        raise OSError(f"git did not say whether it ignores {path}, so nothing private is written there")
    if tracked.stdout.strip():
        raise OSError(f"git tracks {path}, so nothing private is written there")
    if ignored.returncode != 0:
        raise OSError(f"git does not ignore {path}, so a commit could take it: a rule of the checkout lets it through. "
                      "Make git ignore the whole private folder (.compound/.local/.gitignore, one line `*`, or the state folder), then try again")


def _beside(path: Path, text: str) -> str:
    """Write text to a private temp file beside `path`, synced to disk, and return its name."""
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".entry.")
    try:
        must_be_ignored(Path(name))
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(name, 0o600)
    except BaseException:
        os.unlink(name)
        raise
    return name


def write_new(path: Path, text: str) -> None:
    """Create an entry whole or not at all, and never replace one that is there
    (FileExistsError): written beside it, synced, then given its name with a hard link."""
    must_be_ignored(path)
    name = _beside(path, text)
    try:
        os.link(name, path)
    finally:
        os.unlink(name)


def rewrite(path: Path, text: str) -> None:
    """Replace an entry whole: written beside it and renamed into place."""
    must_be_ignored(path)
    name = _beside(path, text)
    try:
        os.replace(name, path)
    except BaseException:
        os.unlink(name)
        raise


def slugify(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40].strip("-") or "feedback"


def entry_name(meta: dict, title: str) -> str:
    """<date>-<words of the title>-<id>.md: the id keeps two titles with the same words apart,
    and the entries of two machines that share a tag."""
    return f"{meta['created'][:10]}-{slugify(title)}-{meta['id']}.md"


@contextlib.contextmanager
def locked(folder: Path):
    """One writer at a time per machine folder: a second save, --resume or mark waits here, then
    reads the state the first one left."""
    must_be_ignored(folder / ".lock")
    fd = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def same_title(folder: Path, title: str, day: str):
    """An entry of this machine written on `day` with this very title, or None. Read-only."""
    for path in sorted(folder.glob(f"{day}-*.md")):
        try:
            if parse_entry(path)[0].get("title") == title:
                return path
        except Stop:
            continue
    return None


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
TLDS = ("com|org|net|io|dev|app|ai|cloud|info|tech|xyz|site|online|eu|de|uk|es|fr|nl|ch|se|dk|fi|pl|pt|ie|ca|au|nz|jp|"
        "cn|br|mx|ru")
END = r"[^\s`'\"<>)\]]"          # a character a path or a link goes on with
ROOTED = r"(?<![\w.~/$-])"       # where an absolute path can begin
HOME = [re.compile(p, re.I) for p in (
    ROOTED + r"/(?:mnt/[a-z]/|var/)?(?:users|home)/" + END + "+",   # also under a mounted drive, and /var/home
    ROOTED + r"/root/" + END + "*",
    ROOTED + r"/(?:private/)?var/folders/" + END + "+",       # a macOS temp folder is named per user
    ROOTED + r"/volumes/" + END + "+",
    r"(?<![\w/.~$-])~(?:[a-z][\w.-]*)?/" + END + "*",         # ~/x and ~name/x
    r"\$(?:HOME|\{HOME\})[/\\]" + END + "*",
    r"%USERPROFILE%[/\\]" + END + "*",
    r"\b[a-z]:(?:\\{1,2}|/)users(?:\\{1,2}|/)[^\s`'\"<>]+",   # C:\Users\name, C:\\Users\\name in JSON, C:/Users/name
)]
OWN_PATH = re.compile(r"~/\.config/atlas(?:/|\Z)")  # the plugin's own config folder, as its documents write it
EMAIL = re.compile(r"(?<![\w.+-])[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[^\W\d_]{2,}\b")  # letters of any script
OPAQUE = r"(?:(?=[^\s'\"`]*\d)(?=[^\s'\"`]*[A-Za-z])[^\s'\"`,}]{8,}|[^\s'\"`,}]{20,})"  # letters with digits, or long
SECRET_NAME = r"\w*(?:password|passwd|secret|token|api[_-]?key|credential)\w*"
NO_PLACEHOLDER = r"(?![-$<{%]|\.\.\.|…)"  # not a variable, a placeholder or an elision
# Rules that always block, as data: (rule, pattern, what it is). A new shape is a new line.
HARD = [
    ("secret", r"\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{20,}", "a token"),
    ("secret", r"\bsk-[A-Za-z0-9_-]{20,}|\bxox[abeprs]-[A-Za-z0-9-]{10,}|\bA[KS]IA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}",
     "a token"),
    ("secret", r"\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|\bhf_[A-Za-z0-9]{20,}|\bnpm_[A-Za-z0-9]{20,}|\bntn_[A-Za-z0-9]{20,}",
     "a token"),
    ("secret", r"\bya29\.[A-Za-z0-9._-]{20,}|\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}", "a token"),
    ("secret", r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}", "a signed token"),
    ("secret", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----", "a private key"),
    ("secret", r"-----BEGIN PGP [A-Z ]+-----", "a PGP block (a key, a message or a signature names its owner)"),
    # A password given to a flag (`--password x`, `--db-token=x`) or to curl's -u (`-u user:pass`, `-su user:pass`,
    # `--user user:pass`): the value is the credential, whatever it looks like.
    ("secret", r"(?i)(?<![\w-])--[\w-]*(?:password|passwd|secret|token|api-?key|credential)(?:=|[ \t]+)(?![-$<{%]|\.\.\.|…)['\"]?[^\s'\"`]+",
     "a value given to a password or token flag"),
    ("secret", r"(?<![\w-])(?:-[A-Za-z]*u|--(?:proxy-)?user)[ \t]*['\"]?[^\s:'\"@/]+:(?!//)[^\s'\"]+", "a user and password given to -u or --user"),
    ("secret", r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}|\bauthorization\s*:\s*(?:basic|token|digest)\s+\S{8,}", "a credential"),
    # A password a command takes as a short flag: `mysql -p<pw>` (attached), `sshpass -p <pw>`, `docker login -p <pw>`.
    ("secret", r"(?<![\w-])(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n|;&]*?[ \t]-p(?![ \t])['\"]?" + NO_PLACEHOLDER + r"[^\s'\"`]+",
     "a password given to mysql's -p"),
    ("secret", r"(?<![\w-])(?:sshpass\b|(?:docker|podman)[ \t]+login\b)[^\n|;&]*?[ \t]-p[ \t]*['\"]?" + NO_PLACEHOLDER + r"[^\s'\"`]+",
     "a password given to -p"),
    ("secret", r"(?i)\b(?:set-)?cookie[ \t]*:[ \t]*[^\s=;:]+=" + NO_PLACEHOLDER + r"[^\s;'\"`]+", "a cookie value"),
    ("secret", r"(?im)^[ \t>*-]*passphrase[ \t]*[:=][ \t]*" + NO_PLACEHOLDER + r"\S.*$", "a passphrase"),
    ("secret", r"\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)[A-Z0-9_]*\s*[=:]\s*['\"]?[^\s'\"`]{8,}",
     "a value after a secret-looking name"),
    ("secret", r"(?i)\b\w*(?:key|token|secret|password|passwd)\w*=['\"]?[^\s'\"`]{8,}", "a value after a secret-looking name"),
    ("secret", r"(?i)[\"']" + SECRET_NAME + r"[\"']\s*[:=]\s*[\"']?" + OPAQUE, "a value after a secret-looking name"),
    ("secret", r"(?i)\b" + SECRET_NAME + r"\s*:\s*[\"']?" + OPAQUE, "a value after a secret-looking name"),
    ("secret", r"\b[A-Z][A-Z0-9_]{2,}=['\"]?[A-Za-z0-9+=_-]{20,}", "a long value after KEY="),
    ("id", r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b", "a UUID or session id"),
    ("id", r"\b[0-9a-fA-F]{32,}\b|\b(?:session|sess|agent|msg|toolu|req|thread|run)_[A-Za-z0-9]{12,}\b",
     "an id of a session, a run or a commit"),
    ("ip", r"(?<![\w:])(?:[0-9A-Fa-f]{1,4}:){4,7}[0-9A-Fa-f]{1,4}(?![\w:])", "a network address"),
]
HARD = [(rule, re.compile(pattern), why) for rule, pattern, why in HARD]
# A field named like a credential holds a credential, whatever it looks like: a quoted key, an
# assignment, a key that starts a line (YAML, an env file), or a key followed by a quoted value.
QUOTED = r"(\"[^\"\n]*\"|'[^'\n]*')"
VALUE = r"(\"[^\"\n]*\"|'[^'\n]*'|[^\s,;}\]'\"`]+)"
# The field's name ends with the credential word (`access_token`, `secret_key`), never with a
# plural or a longer word (`output_tokens`, `secretary`).
# `pass` stands alone or after a separator (`DB_PASS`, `db-pass`, never `bypass`), `pwd` only after one (`MYSQL_PWD`).
FIELD_NAME = (r"(?:\w*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)"
              r"|(?:\w*[_-])?pass|\w*[_-]pwd)(?:[_-]?(?:key|value|id))?(?![A-Za-z0-9])")
FIELD = [re.compile(p, re.I) for p in (
    r"\b" + FIELD_NAME + r"[\"']?\s*[:=]\s*" + QUOTED,                 # "password": "…", password = "…", token: '…'
    r"\b" + FIELD_NAME + r"[ \t]*=[ \t]*" + VALUE,                     # password=…, aws_secret_access_key = … (shell, env, INI, TOML)
    r"^[ \t>*-]*" + FIELD_NAME + r"\s*:[ \t]*" + VALUE + r"[ \t]*$",   # password: … alone on its line, as YAML writes it
)]
# Unquoted, a number, a reference, a placeholder: not a credential (`max_tokens: 1024`, `${TOKEN}`,
# `<your key>`, `…`). A quoted value is a string someone typed, whatever it holds.
NOT_LITERAL = re.compile(r"(?i)-?\d+(?:\.\d+)?|true|false|null|none|nil|[$<{%].*|\.\.\.|…|\*+|[A-Za-z_][\w.]*\(.*")  # also a call
IPV4 = re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])")
VERSION_BEFORE = re.compile(r"(?i)(?:\bv|\b(?:version|ver\.?|release)\s+)\Z")
HEX = r"[0-9A-Fa-f]{1,4}"
IPV6_SHORT = re.compile(rf"(?<![\w:.])(?:{HEX}(?::{HEX}){{0,6}})?::(?:{HEX}(?::{HEX}){{0,6}})?(?![\w:])")
# A scheme of at most 64 characters, so a long run of word characters costs one pass, not one per
# start; a `://` after a longer run is a link that cannot be read (line_hits).
URL = re.compile(r"\b[A-Za-z][A-Za-z0-9+.-]{0,63}://[^\s<>)\]'\"`]+")
LONG_SCHEME = re.compile(r"[A-Za-z0-9+.-]{65}://")
WWW = re.compile(r"(?<![\w./@:-])www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/[^\s<>)\]'\"`]*)?", re.I)
SLASHES = re.compile(r"(?<![\w:/.])//[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/[^\s<>)\]'\"`]*)?", re.I)
SSH = re.compile(r"(?<![\w./@-])(?:[\w.-]+@)?((?:[a-z0-9-]+\.)+[a-z]{2,}):([\w.-]+/[\w.-]+?)(?:\.git)?(?![\w/.-])", re.I)
BARE = re.compile(rf"(?<![\w.@/:-])((?:[a-z0-9-]+\.)+(?:{TLDS}))(/[^\s<>)\]'\"`]+)", re.I)
CLOSING = re.compile(r"(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]+"
                     r"((?:[\w.-]+/[\w.-]+)?#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+)")
HOST_BEFORE = re.compile(r"(?i)(?:@|\b(?:host|hostname|machine|ssh|scp|sftp|rsync|mosh|ping)\s+)\Z")
HOST_AFTER = re.compile(r"\.(?:local|lan|home|internal|localdomain)\b|:[/~]")
SESSION_LINE = re.compile(r"(?im)^[\s>*-]*session id[*\s]*:[*\s]*`?([^`\n]+?)`?\s*$")
FOLDER_LINE = re.compile(r"(?im)^[\s>*-]*working folder[*\s]*:[*\s]*`?([^`\n]+?)`?\s*$")
INVISIBLE = {0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x00ad}
# Ordinary words: a login, a machine tag or a folder with one of these names identifies nobody,
# and a part of a person's name that is one of them is only shown for a second look.
COMMON = frozenset("""
able about above across act add admin after again agent agents all also analytics and another any api app apps
archive archives are area areas art ask back backend backup backups bad bank banks bar base bell best big bill bin bit
black blue board body book books both box branch branches brain bring brown build builds but buy cache call can car
care case chance change changes chase check checks city class clear cli client clients clone clones close cloud code
codes come command commands common company config configs content context cook cool copy core cost could cross cut
dark data database date day deal dean debug default demo demos deploy desk desktop dev develop developer development
device did dir disk dist doc docs document documents does done door down download downloads draft drafts draw drew
drive drop each earl early east easy edit editor end engine env error errors eval evals even event events ever every
example examples external fair faith fall far fast feature features feedback few field file files fill find fine fire
first fish five fix flow fly folder folders for fork forks form format four frank free fresh from front frontend full
game gave general get git github give glass global goes gold gone good got grace grant gray great green group groups
grow guest guide guy had half hall hand hard has have head hear heat held help here high hill him his hold home hope
host hosts hot hour how hunter ice idea ideas image images improve inbox index info infra input install internal into
issue issues item items jack job jobs join joy june just keep kept key keys kind king knew know lab labs lake lance
land lane laptop large last late law lay lead learn learning left less let lib library libs life light like line link
links list lists little live local log logs long look lost lot love low mac machine machines made main major make man
manager many map march mark mason master match max may mean media meet memory men might miles miller mind misc miss
mobile mode model models module modules moon more most move much must name names near need net network never new next
nice night node nodes nor norm north not note notes now off office often old once one only open ops org other out
output over own owner pace package packages page pages parker part parts pat path paths pay penny per personal piper
place plan plans platform play playground plugin plugins point post posts price private pro process prod product
production program project projects public pull push put quick quite rain ran rate ray reach read ready real record
records red reed release releases remote repo report reports repos repository research resource resources rest review
reviews rich right rise river road rock room root rose round rule rules run runner runs said sale same sample samples
sand sandbox save saw say school scratch scratchpad script scripts sea search see seen sell send sent server servers
service services session sessions set settings setup seven shall share shared she shell shop short should show side
sign since site sites six size skill skills skip sky small smith snapshot snow some son soon source sources south
space spec specs spring src stage staging stand star start state static status stay step steps still stone stop store
storm strong studio study style sue such summer sun sure sync system systems table take talk tall task tasks taylor
team teams tell temp template templates ten test testing tests text than thank that the theme them then there these
they thing think third this those three through till time tmp todo told too took tool tools top total town track tree
true trunk try turn two type ubuntu under unit until update updates upon use user users util utils var vendor version
versions very view views wade walk wall want warm was water way web website week well went were west what when where
which while white who whole why wide wiki will win wind wish with wood word work worker workers workflow workflows
workspace workspaces world worktree worktrees would write year yes yet you young your
""".split())


class Hit:
    """One finding of the scrub: where it is (`line` is a line number, or a label such as `title`
    or `abc1234 message, line 3`), the rule, and why. `text` is what the rule found. A blocked
    finding is printed by its place and rule alone, never with its text or anything around it:
    that text is what must not leave, and whatever reads this output (an agent, a log) would
    carry it on. A finding to check is printed with its text, which leaves anyway if the user
    keeps it."""
    def __init__(self, line, rule: str, text: str, why: str):
        self.line, self.rule, self.why, self.text = line, rule, why, text

    @property
    def where(self) -> str:
        return self.line if isinstance(self.line, str) else f"line {self.line}"

    def __str__(self) -> str:
        return f"  {self.where:<9} {self.rule:<10} ({self.why})"

    def shown(self) -> str:
        text = self.text if len(self.text) <= 48 else self.text[:47] + "…"
        return f"  {self.where:<9} {self.rule:<10} {text}  ({self.why})"


def place(label, number: int, lines: int):
    """Where a finding is: the line number of an unlabeled text, the label of a one-line text,
    else the label and the line."""
    if label is None:
        return number
    return f"{label}, line {number}" if lines > 1 else label


def fold(text: str) -> tuple:
    """(lower, cased, lines): a text as the name rules compare it. Compatibility forms are
    spelled out, accents and zero-width characters are dropped, a line break (with the quote
    mark of the next line) is one space. `lower` and `cased` have the same length, and lines[i]
    is the line number of character i."""
    lower, cased, lines = [], [], []
    number = 1
    for ch in re.sub(r"[ \t]*\n[ \t>]*", "\n", text):
        if ch == "\n":
            number += 1
            ch = " "
        for c in unicodedata.normalize("NFKD", ch):
            if unicodedata.combining(c) or ord(c) in INVISIBLE:
                continue
            low = c.lower()
            lower.append(low if len(low) == 1 else c)
            cased.append(c)
            lines.append(number)
    return "".join(lower), "".join(cased), lines


def name_pattern(phrase: str):
    """A name on folded text: whole words, the parts of a phrase joined by spaces, `-`, `_` or
    nothing at all (`Acme Rockets` is also `acme-rockets` and `AcmeRockets`)."""
    parts = [re.escape(p) for p in re.split(r"[\s_-]+", fold(phrase)[0]) if p]
    if not parts:
        return None
    return re.compile(r"(?<![a-z0-9])" + r"[\s_-]*".join(parts) + r"(?![a-z0-9])")


def word_pattern(word: str, strict: bool):
    """A whole word on one line, any case. `strict` also treats - and _ as part of a word, so
    `notes` is not found inside `demo-notes`."""
    edge = r"A-Za-z0-9_-" if strict else r"A-Za-z0-9"
    return re.compile(rf"(?<![{edge}]){re.escape(word)}(?![{edge}])", re.I)


def scrub_words() -> list:
    """The lines of the private word list. A list that is configured and cannot be read stops
    everything: nobody knows what it would have caught."""
    configured = cc.read_key("ATLAS_COMPOUND_SCRUB")
    if not configured:
        return []
    try:
        lines = Path(configured).expanduser().read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as exc:
        raise Stop(f"ATLAS_COMPOUND_SCRUB names {configured}, which cannot be read ({getattr(exc, 'strerror', None) or exc}): "
                   "nothing is checked without it", 2) from exc
    return [line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#")]


def public_names(target) -> set:
    """Names that are public already in the repository the text goes to: the plugins and skills
    of its own catalog, and its owner and name. Another checkout's catalog says nothing here: a
    private marketplace's plugin names are not public in someone else's issue."""
    names = set()
    if target:
        for name, folder in cc.catalog(target.root).items():
            names.add(name.lower())
            skills = folder / "skills"
            if skills.is_dir():
                names.update(p.name.lower() for p in skills.iterdir() if p.is_dir())
        if target.slug:
            names.update(target.slug.lower().split("/"))
    return names


def working_folders(entry_text: str) -> list:
    """The folders whose names count as private: where the tool runs, and the working folder the
    entry records for the session."""
    return [Path.cwd()] + [Path(v.strip()).expanduser() for v in FOLDER_LINE.findall(entry_text or "")]


def session_ids(entry_text: str) -> list:
    """The session id an entry records, when it records one."""
    found = [v.strip() for v in SESSION_LINE.findall(entry_text or "")]
    return [v for v in found if len(v) >= 6 and v.lower() not in ("not known", "unknown")]


def identity(target, entry_text: str, entry_meta) -> tuple:
    """(names, words): what this machine knows about its user. `names` are matched on folded
    text, `words` on each line. Each is (pattern, rule, why, mode, exact): mode is `block`,
    `review`, or `context` (blocks in a path or next to a host, and in prose is shown for review
    when `exact` is true, else ignored). For a name, `exact` holds the spelling a match must
    have to block."""
    public = public_names(target)
    names, words, seen = [], [], set()

    def name(text, why, mode, exact=None):
        pattern = name_pattern(text)
        if pattern and (pattern.pattern, mode) not in seen:
            seen.add((pattern.pattern, mode))
            names.append((pattern, "user", why, mode, exact))

    logins = {os.environ.get("LOGNAME"), os.environ.get("USER"), Path.home().name}
    try:
        logins.add(getpass.getuser())
    except (OSError, KeyError):
        pass
    for login in logins:
        login = (login or "").strip()
        if len(login) >= 3 and login.lower() not in public | COMMON and not login.isdigit():
            name(login, "the login name of this computer's user", "block")
    for folder in {Path.cwd()} | ({target.root} if target else set()):
        full = (git(folder, "config", "--get", "user.name") or "").strip()
        parts = [p for p in re.split(r"[^\w'-]+", full) if len(p) >= 3 and not p.isdigit()]
        if not parts:
            continue
        ordinary = [fold(p)[0] in COMMON for p in parts]
        if len(parts) > 1 or not ordinary[0]:
            # A name made of ordinary words only blocks in its own spelling: "will mark" is a sentence.
            name(full, "the git user name", "block", fold(full)[1] if all(ordinary) else None)
        for part, plain in zip(parts, ordinary):
            if fold(part)[0] not in public:
                name(part, "a part of the git user name" + (", and an ordinary word" if plain else ""), "review" if plain else "block")

    for tag in machine_tags(public, entry_meta):  # a tag of digits only is a tag too
        if re.search(r"[\d_-]", tag):   # an identifier: wherever it stands, also inside a longer name
            words.append((word_pattern(tag, strict=False), "machine", "the name of a machine", "block", False))
        else:
            words.append((word_pattern(tag, strict=True), "machine", "the name of a machine", "context",
                          len(tag) >= 4 and tag.lower() not in COMMON))
    for folder in working_folders(entry_text):
        inside = target is not None and (folder == target.root or target.root in folder.parents)
        for part in (target.root.parts if inside else folder.parts):
            if len(part) >= 4 and part.lower() not in public | COMMON and not part.isdigit():
                words.append((word_pattern(part, strict=True), "folder", "a folder name of the working path", "context", True))
    return names, words


def machine_tags(public: set, entry_meta) -> list:
    """This machine's tags (configured, from the host name) and the one the entry records."""
    tags = {cc.machine(), cc.machine_from_hostname(), socket.gethostname().split(".")[0], (entry_meta or {}).get("machine")}
    return sorted(t for t in tags if t and t.lower() not in public)


def ref_tag_hits(refs: list, target, entries: list) -> list:
    """A machine tag that is one whole part of a branch name, split on `/`, `-`, `_` and `.`:
    `feedback/12-laptop-fix` names the machine `laptop`, which the word rules miss there."""
    tags = {t.lower() for meta, _ in entries or [(None, "")] for t in machine_tags(public_names(target), meta)}
    return [Hit(label, "machine", part, "the name of a machine") for label, ref in refs
            for part in re.split(r"[/._-]+", ref) if part.lower() in tags]


def link_hits(where, text: str, target, blocked: list, review: list) -> None:
    """One link with a scheme (or a `www.` or `//` form, read as https)."""
    if text.rstrip("/.,;:") in SIGNATURE_LINKS:
        return
    try:
        parsed = urlsplit(text)
        host, user = (parsed.hostname or "").lower(), "@" in parsed.netloc  # any user part: a name, a password, or both
    except ValueError:
        blocked.append(Hit(where, "url", text, "a link that cannot be read"))
        return
    if parsed.scheme.lower() not in ("http", "https") or user or not (
            host in CODE_HOSTS | DOC_HOSTS or EXAMPLE_HOST.search(host)):
        blocked.append(Hit(where, "url", text, "a link that is not public code hosting or documentation"))
        return
    slug = (target.slug or "").lower() if target else ""
    if host in CODE_HOSTS and not (slug and (parsed.path.lower() + "/").startswith(f"/{slug}/")):
        review.append(Hit(where, "link", text, "a link to another repository: is it public?"))
    if parsed.query:
        review.append(Hit(where, "link", text, "a link with a query string: does it carry an id?"))


def line_hits(where, line: str, target, words: list, sessions: list, blocked: list, review: list) -> None:
    taken = []

    def free(m) -> bool:
        if any(m.start() < end and start < m.end() for start, end in taken):
            return False
        taken.append(m.span())
        return True

    for m in URL.finditer(line):
        taken.append(m.span())
        link_hits(where, m.group(), target, blocked, review)
    for m in LONG_SCHEME.finditer(line):
        blocked.append(Hit(where, "url", m.group()[-80:], "a link that cannot be read"))
    for pattern, lead in ((WWW, "https://"), (SLASHES, "https:")):
        for m in pattern.finditer(line):
            if free(m):
                link_hits(where, lead + m.group(), target, blocked, review)
    slug = (target.slug or "").lower() if target else ""
    for m in SSH.finditer(line):
        if m.group(1).lower() in CODE_HOSTS and free(m) and m.group(2).lower() != slug:
            review.append(Hit(where, "link", m.group(), "a link to another repository: is it public?"))
    for m in BARE.finditer(line):
        if not free(m):
            continue
        host, path = m.group(1).lower(), m.group(2).lower()
        if host in CODE_HOSTS:
            if not (slug and (path + "/").startswith(f"/{slug}/")):
                review.append(Hit(where, "link", m.group(), "a link to another repository: is it public?"))
        elif host not in DOC_HOSTS and not EXAMPLE_HOST.search(host):
            review.append(Hit(where, "link", m.group(), "an address without `https://`: is it public?"))

    for pattern in HOME:
        for m in pattern.finditer(line):
            inside = any(start <= m.start() < end for start, end in taken)
            if not inside and not OWN_PATH.match(m.group()):
                blocked.append(Hit(where, "home-path", m.group(), "a home folder path"))
    for m in EMAIL.finditer(line):
        if not (EXAMPLE_HOST.search(m.group().split("@")[1].lower())
                or m.group().lower() in SIGNATURE_MAIL | {f"git@{h}" for h in CODE_HOSTS}):
            blocked.append(Hit(where, "email", m.group(), "an email address"))
    for rule, pattern, why in HARD:
        for m in pattern.finditer(line):
            blocked.append(Hit(where, rule, m.group(), why))
    for pattern in FIELD:
        for m in pattern.finditer(line):
            value = m.group(1)
            quoted = value[:1] in "\"'" and len(value) > 1
            value = (value[1:-1] if quoted else value).strip()
            if value and (quoted or not NOT_LITERAL.fullmatch(value)):
                blocked.append(Hit(where, "secret", m.group().strip(), "a value in a field named like a credential"))
    for value in sessions:
        if value.lower() in line.lower():
            blocked.append(Hit(where, "id", value, "the session id the entry records"))
    for m in IPV4.finditer(line):
        version = VERSION_BEFORE.search(line[:m.start()])
        if all(int(n) <= 255 for n in m.group().split(".")) and m.group() not in ("127.0.0.1", "0.0.0.0") and not version:
            blocked.append(Hit(where, "ip", m.group(), "a network address"))
    for m in IPV6_SHORT.finditer(line):
        groups = [g for g in m.group().split(":") if g]
        numbered = any(c.isdigit() for c in m.group())
        if m.group() not in ("::", "::1") and numbered and (
                len(groups) >= 3 or m.group().startswith("::") or any(c.isdigit() for c in groups[-1])):
            blocked.append(Hit(where, "ip", m.group(), "a network address"))

    for pattern, rule, why, mode, shown in words:
        for m in pattern.finditer(line):
            before, after = line[:m.start()], line[m.end():]
            in_path = before.endswith(("/", "\\")) or after.startswith(("/", "\\"))
            by_host = rule == "machine" and bool(HOST_BEFORE.search(before) or HOST_AFTER.match(after))
            if mode == "block" or in_path or by_host:
                blocked.append(Hit(where, rule, m.group(), why + (", in a path" if in_path and mode != "block" else "")))
            elif shown:
                review.append(Hit(where, rule, m.group(), why))


def name_hits(label, text: str, names: list, private: list, blocked: list, review: list) -> None:
    """Names and the private word list, on the whole text folded: a name split over two lines,
    written with or without its accents, or with an invisible character inside is still found."""
    lower, cased, lines = fold(text)
    count = len(text.splitlines())
    where = lambda m: place(label, lines[m.start()], count)
    for word, pattern in private:
        for m in pattern.finditer(lower):
            blocked.append(Hit(where(m), "word", cased[m.start():m.end()], "on the private word list"))
    for pattern, rule, why, mode, exact in names:
        for m in pattern.finditer(lower):
            found = cased[m.start():m.end()]
            if mode == "block" and (exact is None or re.split(r"[\s_-]+", found) == re.split(r"[\s_-]+", exact)):
                blocked.append(Hit(where(m), rule, found, why))
            elif mode == "review":
                review.append(Hit(where(m), rule, found, why))


def scrub(parts: list, target=None, entry_text: str = "", closes=None, entry_meta=None):
    """Check text that is about to leave the computer. `parts` is [(label, text)]: a text with
    label None is reported by line number. `closes` is the list of issues the text may close
    (an empty list: none at all); None leaves closing keywords alone. Returns (blocked,
    review): lists of Hit."""
    blocked, review = [], []
    private = [(word, name_pattern(word)) for word in scrub_words()]
    private = [(word, pattern) for word, pattern in private if pattern]
    names, words = identity(target, entry_text, entry_meta)
    sessions = session_ids(entry_text)
    for label, text in parts:
        lines = text.splitlines()
        for number, line in enumerate(lines, 1):
            line_hits(place(label, number, len(lines)), line, target, words, sessions, blocked, review)
        name_hits(label, text, names, private, blocked, review)
    if closes is not None:
        text = "\n".join(text for _, text in parts)
        wanted = {f"#{n}" for n in closes}
        found = [m.group(1) for m in CLOSING.finditer(text)]
        # A closing line counts in the body, as prose: never in the title, a fenced example or a comment.
        lines = {line.strip() for line in prose("\n".join(text for label, text in parts if label != "title")).splitlines()}
        for m in CLOSING.finditer(dict(parts).get("title") or ""):
            blocked.append(Hit("title", "closing", m.group(1), "a closing keyword in the title: the `Closes` line goes in the body"))
        for ref in found:
            if ref not in wanted:
                what = ref if re.fullmatch(r"#\d+", ref) else "an issue or a pull request of another repository"
                blocked.append(Hit("closing", "closing", ref, f"a closing keyword on {what}, which this text may not close: "
                                   "write `(see #n)`"))
        for ref in sorted(wanted):
            if f"Closes {ref}" not in lines or found.count(ref) != 1:
                blocked.append(Hit("closing", "closing", ref, f"needs exactly one line `Closes {ref}`"))
    return unique(blocked), unique(review)


def prose(text: str) -> str:
    """Markdown text without its comments, fenced code blocks and indented code: what GitHub
    reads a closing line in."""
    text = re.sub(r"<!--.*?(?:-->|\Z)", "", text, flags=re.S)
    kept, fence = [], None
    for line in text.splitlines():
        mark = re.match(r" {0,3}(`{3,}|~{3,})", line)
        if fence:
            if mark and mark.group(1)[0] == fence[0] and len(mark.group(1)) >= len(fence):
                fence = None
        elif mark:
            fence = mark.group(1)
        elif not line.startswith(("    ", "\t")):
            kept.append(line)
    return "\n".join(kept)


def scrub_entries(parts: list, target, entries: list, closes=None):
    """scrub() once for each entry's private context (an empty one when there is none), the hits
    of all together: a text that leaves for several entries is checked against each of them."""
    blocked, review = [], []
    for meta, private in entries or [(None, "")]:
        more = scrub(parts, target, private, closes, meta)
        blocked, review = blocked + more[0], review + more[1]
    return unique(blocked), unique(review)


def unique(hits: list) -> list:
    seen, kept = set(), []
    for hit in hits:
        key = (hit.line, hit.rule, hit.text)
        if key not in seen:
            seen.add(key)
            kept.append(hit)
    return kept


def overlaps(hit, other) -> bool:
    return hit.line == other.line and (hit.text in other.text or other.text in hit.text)


def print_hits(blocked: list, review: list, out=sys.stdout) -> None:
    """The findings, for the caller. A blocked one by its place, its rule and why, never by the
    text it found: read that line of the text, find what the rule names, and rewrite it. When
    anything is blocked, the findings to check are listed the same way, without their text (one
    can hold what was blocked: a link around a private word), and one that overlaps a blocked
    finding is left out."""
    if blocked:
        print(f"blocked ({len(blocked)}): at each place below, find what the rule names and rewrite it as the "
              "generic pattern, then run again. The text found is not repeated here", file=out)
        for hit in blocked:
            print(hit, file=out)
        review = [hit for hit in review if not any(overlaps(hit, b) for b in blocked)]
    if review:
        print(f"check these ({len(review)}): not blocked. Keep each one only if it names nothing private"
              + (". The text is not repeated while anything is blocked" if blocked else ""), file=out)
        for hit in review:
            print(hit if blocked else hit.shown(), file=out)


# --- save ----------------------------------------------------------------------------------

def read_file(path: str, what: str) -> str:
    try:
        text = Path(path).expanduser().read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise Stop(f"the {what} {path} cannot be read: {getattr(exc, 'strerror', None) or 'not UTF-8 text'}", 2) from exc
    if not text.strip():
        raise Stop(f"the {what} {path} is empty", 2)
    return text


def approval(*parts: str) -> str:
    """The code that stands for one OK of the user: a short hash of exactly what was shown."""
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()[:8]


def sent_body(body: str, ident: str) -> str:
    """The body of an issue exactly as it is sent: the text, then the entry's marker."""
    return f"{body}\n\n<!-- {MARKER}: {ident} -->\n"


def issue_text(title: str, body: str) -> tuple:
    title, body = (title or "").strip(), MARKER_ANY.sub("", body or "").strip()
    if not title or not one_line(title) or not body:
        raise Stop("the issue needs a title on one line and a body", 2)
    return title, body


def scrubbed(title: str, body: str, target: Target, private: str, meta: dict) -> list:
    """The review items of an issue text; Stop when something in it must not leave."""
    blocked, review = scrub([("title", title), (None, sent_body(body, meta["id"]))], target, private, entry_meta=meta)
    if blocked:
        print_hits(blocked, review)
        raise Stop(f"the issue text holds {len(blocked)} thing(s) that must not leave this computer (listed above). "
                   "Nothing was written and no issue was created. Rewrite them, then run save again.", 1)
    return review


def observed(private: str) -> bool:
    """Whether the private text holds an `## Observation` section with the user's words in it."""
    said = re.search(r"(?ms)^## Observation[ \t]*\n(.*?)(?=^## |\Z)", private)
    return bool(said and re.sub(r"[\s>*_`-]", "", said.group(1)))


def cmd_save(a) -> int:
    if a.resume:
        if a.plugin or a.repo or a.entry_file or a.dry_run:
            raise Stop("--resume takes the entry and, at most, --title, --body-file and --public-ok", 2)
        return resume(a)
    if not (a.title and a.body_file and a.entry_file) or not (a.plugin or a.repo):
        raise Stop("save needs --plugin NAME or --repo PATH (both, to pick one of several checkouts), --title, "
                   "--body-file and --entry-file", 2)
    target = resolve_target(a.plugin, a.repo)
    private = read_file(a.entry_file, "private entry")
    title, body = issue_text(a.title, read_file(a.body_file, "issue text"))
    if private.lstrip().startswith("---") or not observed(private):
        raise Stop("the private entry is the body only, with an `## Observation` section that holds the user's "
                   "words: the tool writes the frontmatter", 2)
    meta = {"id": secrets.token_hex(4), "status": "draft", "created": now(), "machine": cc.machine(),
            "plugin": target.plugin, "repo": target.slug, "category": a.category, "title": title}
    review = scrubbed(title, body, target, private, meta)
    folder = cc.private_dir(target.root, target.plugin, "feedback", meta["machine"], create=False)
    entry = folder / entry_name(meta, title)

    if a.dry_run:
        print("dry run: nothing written, nothing created")
        print(f"target: {target.label} ({target.source})")
        print(f"repository: {target.slug} ({visibility(target.slug)})" if target.slug else "repository: none")
        print(f"entry: {entry}")
        print(f"issue title: {title}")
        print_hits([], review)
        twin = same_title(folder, title, meta["created"][:10])
        if twin:
            raise Stop(f"dry run: an entry with this title was already written today: {twin}", 2)
        if not target.slug:
            raise Stop(f"dry run: {target.root} has no GitHub remote named origin, so no issue can be created there", 1)
        return 0

    # 1. The private half first: after this the context is on disk whatever GitHub does. The
    # lock is held until the issue is linked, so a --resume of this draft waits and creates nothing.
    with contextlib.ExitStack() as held:
        try:
            folder = cc.private_dir(target.root, target.plugin, "feedback", meta["machine"])
            held.enter_context(locked(folder))
            twin = same_title(folder, title, meta["created"][:10])
            if twin:
                raise Stop(f"an entry with this title was already written today: {twin}. If it is a draft, finish it "
                           f"with save --resume {twin}; a different problem needs a different title. No issue was "
                           "created.", 2)
            write_new(entry, render_entry(meta, private, body))
        except (OSError, cc.ConfigError, subprocess.SubprocessError) as exc:
            left = f"Left behind: {entry}." if entry.exists() else "Nothing is left behind."
            raise Stop(f"the private entry could not be written ({exc}). No issue was created. {left}", 1) from exc
        LEFT[:] = [f"Left behind: the draft {entry}. If the issue was already created, save --resume {entry} finds it "
                   "by its id; otherwise it creates it."]
        print_hits([], review)
        return create(a, meta, title, body, private, entry, target)


def resume(a) -> int:
    entry = Path(a.resume).expanduser().resolve()
    target = entry_target(entry)
    own_entry(entry, "finish")
    with locked(entry.parent):
        meta, private, body = parse_entry(entry)
        if meta.get("machine") not in cc.own_machines():
            raise Stop(f"{entry} was written by the machine `{meta.get('machine')}`: finish it there", 2)
        if not target.slug:
            raise Stop(f"{target.root} has no GitHub remote named origin, so the issue of {entry} can neither be "
                       f"created nor checked. Left behind: the entry, as it was. Add the remote, then: save --resume {entry}", 1)
        same_repository(meta, entry, target, unset_ok=True)
        LEFT[:] = [f"Left behind: the entry {entry}. Run save --resume {entry} again: it looks for the issue by its id."]
        if meta.get("status") == "pending":
            return recheck(a, meta, private, body, entry, target)
        if meta.get("status") != "draft" or not re.fullmatch(r"[0-9a-f]{8}", str(meta.get("id", ""))):
            raise Stop(f"{entry} is {meta.get('status') or 'not a draft'}: only a draft can be finished", 2)
        if not observed(private):
            raise Stop(f"{entry} holds no `## Observation` with the user's words, so it is not a whole entry. Nothing was "
                       "looked up or created on GitHub, and the draft is unchanged. Write the observation into the entry, "
                       f"then run save --resume {entry} again.", 1)
        title, body = issue_text(a.title or meta.get("title"), read_file(a.body_file, "issue text") if a.body_file else body)
        review = scrubbed(title, body, target, private, meta)
        kept = f"Left behind: the draft {entry}, unchanged."
        try:
            issue = find_issue(target.slug, meta["id"])
        except GhError as exc:
            raise Stop(f"GitHub did not say whether an issue with this entry's id exists ({exc}), so none was created: "
                       f"a second one would be a duplicate. {kept} Try again: save --resume {entry}", 1) from exc
        print_hits([], review)
        if issue is not None:
            posted_title, posted_body = issue_text(issue.get("title"), issue.get("body"))
            if (a.title and title != posted_title) or (a.body_file and body != posted_body):
                raise Stop(f"issue #{issue['number']} of {target.slug} already carries this entry's id, with another "
                           f"text than the one given. The issue is what was posted, so nothing was changed. {kept} To "
                           f"link it as it is: save --resume {entry}, without --title and --body-file. To change the "
                           "wording, edit the issue on GitHub.", 1)
            if (title, body) != (posted_title, posted_body):
                print("the entry's issue text differed from the issue: the entry now holds the text as it was posted")
            print(f"found issue #{issue['number']} with this entry's id: linking it instead of creating another")
            return link(meta, posted_title, posted_body, private, entry, target, issue["number"])
        if a.title or a.body_file:
            meta["title"] = title
            rewrite(entry, render_entry(meta, private, body))
        return create(a, meta, title, body, private, entry, target)


def create(a, meta: dict, title: str, body: str, private: str, entry: Path, target: Target) -> int:
    """The public half of a draft that is on disk. Every failure from here keeps the draft."""
    kept = f"Left behind: the draft {entry} (status: draft), which holds the private context and the issue text."
    again = f"save --resume {entry}"
    if not target.slug:
        raise Stop(f"{target.root} has no GitHub remote named origin, so no issue can be created. {kept} "
                   f"Add the remote, then: {again}", 1)
    origin_addresses(target.root, target, f"No issue was created. {kept}")
    seen = visibility(target.slug)
    if seen.startswith("unknown"):
        state = gh_state()
        if state != "ok":
            raise Stop(f"the GitHub CLI is {state}, so no issue can be created. {kept} Once gh works: {again}", 1)
    sent = sent_body(body, meta["id"])  # built once: what is shown, what the code stands for, and what is sent
    code = approval(target.slug.lower(), title, sent)
    if seen != "private" and a.public_ok != code:
        what = f"its visibility could not be read ({seen[9:]})" if seen.startswith("unknown") else f"it is {seen}"
        stale = " The code given is not the code of this repository and this text." if a.public_ok else ""
        print(f"repository: {target.slug}\ntitle: {title}\nbody:\n" + "\n".join(f"  {line}" for line in sent.splitlines()))
        raise Stop(f"waiting for the user's OK. The issue would go to {target.slug} and {what}, so people other "
                   f"than the user may read it.{stale} Show the user the repository, the title and the body above, "
                   f"exactly as they are printed. {kept} After the user's OK to exactly that: {again} --public-ok {code}", 3)
    with tempfile.TemporaryDirectory() as tmp:
        body_file = Path(tmp) / "issue.md"
        body_file.write_text(sent, encoding="utf-8")
        try:
            out = gh("issue", "create", "-R", target.slug, "--title", title, "--body-file", str(body_file))
        except GhTimeout as exc:
            raise Stop(f"{exc}, so the issue may or may not exist in {target.slug}. {kept} To link or create it: "
                       f"{again} (it looks for the id {meta['id']} first)", 1) from exc
        except GhError as exc:
            raise Stop(f"the issue could not be created in {target.slug} ({exc}). {kept} Once gh works: {again}", 1) from exc
    m = ISSUE_URL.search(out)
    if not m:
        raise Stop(f"gh did not answer with the address of the new issue, so it may or may not exist in {target.slug}. "
                   f"{kept} To link or create it: {again} (it looks for the id {meta['id']} first)", 1)
    if m.group(1).lower() != target.slug.lower():
        raise Stop(f"gh answered with an issue of {m.group(1)}, and this entry belongs to {target.slug}: nothing was "
                   f"linked. {kept} Look at {m.group()}: if it carries the id {meta['id']}, it was created in the wrong "
                   f"place. Then: {again}", 1)
    return link(meta, title, body, private, entry, target, int(m.group(2)))


def confirmed(meta: dict, entry: Path, target: Target, number) -> dict:
    """The issue as GitHub has it now, in the target repository and with this entry's id and no
    other; Stop when GitHub does not confirm that."""
    again = f"save --resume {entry}"
    try:
        issue = view_issue(target.slug, number)
    except GhError as exc:
        raise Unreachable(f"issue #{number} of {target.slug} could not be confirmed on GitHub ({exc}). Left behind: the "
                          f"entry {entry} as it was and, if GitHub has it, the issue. To check again: {again}", 1) from exc
    home = ISSUE_URL.match(issue.get("url") or "")
    if set(issue_ids(issue.get("body"))) != {meta.get("id")} or not home or home.group(1).lower() != target.slug.lower():
        raise Stop(f"issue #{number} of {target.slug} does not carry the id of the entry {entry} ({meta.get('id')}), "
                   f"and that id alone: it is not this entry's issue. Nothing was changed on GitHub. To look for the "
                   f"right one by its id: {again}", 1)
    return issue


def link(meta: dict, title: str, body: str, private: str, entry: Path, target: Target, number) -> int:
    """Confirm the issue, then write its link: an entry is `pending` only with a link GitHub confirmed."""
    issue = confirmed(meta, entry, target, number)
    meta.update(status="pending", title=title, repo=target.slug, issue_url=issue["url"], issue_number=int(number))
    try:
        rewrite(entry, render_entry(meta, private, body))
        back = parse_entry(entry)[0]
    except (OSError, Stop) as exc:
        raise Stop(f"the issue {issue['url']} exists but its link could not be written to the entry ({exc}). Left "
                   f"behind: the issue, and the draft {entry} without the link. To link them: save --resume {entry}", 1) from exc
    if back.get("status") != "pending" or str(back.get("issue_number")) != str(number):
        raise Stop(f"the entry {entry} does not hold its issue link after the write. To link them: save --resume {entry}", 1)
    return saved(back, entry, target, "saved")


def recheck(a, meta: dict, private: str, body: str, entry: Path, target: Target) -> int:
    """--resume on an entry that says it is saved: both halves are read again. A link that GitHub
    does not confirm is taken out, so the next --resume looks for the issue by its id."""
    if not observed(private):
        raise Stop(f"{entry} says it is saved, and its private half holds no `## Observation` with the user's words. "
                   "Left behind: the entry and its issue, as they were. Write the observation into the entry, then run "
                   f"save --resume {entry} again.", 1)
    number = str(meta.get("issue_number", ""))
    home = ISSUE_URL.fullmatch(meta.get("issue_url") or "")
    try:
        if not number.isdigit() or not home or home.group(1).lower() != target.slug.lower() or home.group(2) != number:
            raise Stop(f"the entry {entry} links {meta.get('issue_url') or 'nothing'} as issue #{number or '?'}, which is "
                       f"not that issue of {target.slug}", 1)
        issue = confirmed(meta, entry, target, number)
    except Unreachable:
        raise
    except Stop as exc:
        for key in ("issue_url", "issue_number"):
            meta.pop(key, None)
        meta["status"] = "draft"
        rewrite(entry, render_entry(meta, private, body))
        raise Stop(f"{exc} The wrong link was taken out and the entry is a draft again.", 1) from exc
    posted_title, posted_body = issue_text(issue.get("title"), issue.get("body"))
    given = issue_text(a.title or posted_title, read_file(a.body_file, "issue text") if a.body_file else posted_body)
    if given != (posted_title, posted_body):
        raise Stop(f"{entry} is saved already, and its issue #{number} carries another text than the one given. The issue "
                   "is what was posted, so nothing was changed. To change the wording, edit the issue on GitHub.", 1)
    return saved(meta, entry, target, "already saved")


def saved(meta: dict, entry: Path, target: Target, word: str) -> int:
    print(f"{word}: {meta.get('title')}")
    print(f"issue: {meta.get('issue_url')} (#{meta.get('issue_number')} in {target.slug})")
    print(f"entry: {entry}")
    print(f"id: {meta.get('id')}")
    return 0


def same_repository(meta: dict, entry: Path, target: Target, unset_ok: bool = False) -> None:
    """The checkout's repository is still the one the entry was written for: an origin that now
    names another repository never receives what belongs to the first."""
    if not target.slug:
        raise Stop(f"{target.root} has no GitHub remote named origin, so nothing about {entry} can be sent or checked. "
                   "Left behind: the entry, as it was.", 1)
    recorded = meta.get("repo") or ""
    if (recorded or not unset_ok) and recorded.lower() != target.slug.lower():
        raise Stop(f"{entry} was written for {recorded or 'no repository'}, and the checkout's origin is now {target.slug}. "
                   "Nothing was sent. Point origin back at the repository the entry names, or save the feedback again "
                   "for the new one.", 1)


def entry_issue(meta: dict, entry: Path, target: Target) -> int:
    """The number of the entry's issue, once its recorded link is an issue of the target with that number."""
    number = str(meta.get("issue_number", ""))
    home = ISSUE_URL.fullmatch(meta.get("issue_url") or "")
    if not number.isdigit() or not home or home.group(1).lower() != target.slug.lower() or home.group(2) != number:
        raise Stop(f"{entry} links {meta.get('issue_url') or 'no issue'} as issue #{number or '?'}, which is not that issue "
                   f"of {target.slug}: nothing was sent. Run save --resume {entry} to check its link.", 1)
    return int(number)


def load_entries(values: list) -> tuple:
    """(target, [(entry, meta, private)]) for the entries named on a command line: every one is
    an entry of the same repository, and that repository is the one each was written for."""
    target, found = None, []
    for value in values:
        entry = Path(value).expanduser().resolve()
        here = entry_target(entry)
        meta, private, _ = parse_entry(entry)
        same_repository(meta, entry, here)
        if target is not None and here.root != target.root:
            raise Stop(f"{entry} belongs to {here.slug} ({here.root}), and {found[0][0]} to {target.slug} ({target.root}): "
                       "one text goes to one repository", 2)
        target = target or here
        found.append((entry, meta, private))
    return target, found


# --- scrub, mark ---------------------------------------------------------------------------

def cmd_scrub(a) -> int:
    try:
        if a.closes and a.no_closing:
            raise Stop("--closes and --no-closing do not go together", 2)
        parts = [(None, read_file(a.file, "text"))]
        if a.title:
            parts.insert(0, ("title", a.title))
        target, found = load_entries(a.entry) if a.entry else (None, [])
        if a.plugin or a.repo:
            named = resolve_target(a.plugin, a.repo)
            if target is not None and named.root != target.root:
                raise Stop(f"the entries belong to {target.root}, not to {named.root}", 2)
            target = named
        entries = [(meta, private) for _, meta, private in found]
        blocked, review = scrub_entries(parts, target, entries, [] if a.no_closing else a.closes)
    except (Stop, cc.ConfigError) as exc:
        print(f"NOT RUN: {exc}", file=sys.stderr)
        return 2
    print_hits(blocked, review)
    if not blocked:
        print("scrub: clean" + (f", {len(review)} to check" if review else ""))
    return 1 if blocked else 0


def cmd_mark(a) -> int:
    entry = Path(a.entry).expanduser().resolve()
    target = entry_target(entry)
    own_entry(entry, "mark")
    with locked(entry.parent):
        meta, private, body = parse_entry(entry)
        if meta.get("status") not in STATUSES:
            raise Stop(f"{entry} has no known status", 1)
        if a.applied:
            m = PR_URL.match(a.pr or "")
            if not m:
                raise Stop("--applied needs --pr with the address of the pull request (https://github.com/<owner>/<name>/pull/<n>)", 2)
            if meta["status"] not in ("pending", "applied"):
                raise Stop(f"{entry} is a {meta['status']} entry: only a pending one, with its issue, can be applied", 1)
            same_repository(meta, entry, target)
            number = entry_issue(meta, entry, target)
            if m.group(1).lower() != target.slug.lower():
                raise Stop(f"that pull request is in {m.group(1)}, and this entry belongs to {target.slug}", 1)
            try:
                pr = json.loads(gh("pr", "view", m.group(2), "-R", target.slug, "--json",
                                   "number,url,closingIssuesReferences,author,isCrossRepository,state"))
                closes = {str(ref.get("url") or "").lower().rstrip("/") for ref in pr.get("closingIssuesReferences") or []}
                home = PR_URL.match(pr.get("url") or "")
                author = str((pr.get("author") or {}).get("login") or "")
                merged = pr.get("state") == "MERGED"
                ours = (pr.get("state") == "OPEN" and pr.get("isCrossRepository") is False and author
                        and author.lower() == (gh_login() or "").lower())
            except (GhError, ValueError, AttributeError) as exc:
                raise Stop(f"pull request #{m.group(2)} of {target.slug} could not be read ({exc}): the entry was not marked", 1) from exc
            if not home or home.group(1).lower() != target.slug.lower():
                raise Stop(f"pull request #{m.group(2)} is not one of {target.slug}: the entry was not marked", 1)
            # Anyone can write `Closes #<n>` in a pull request. One counts when it was merged, or when it is
            # yours, open, from a branch of the repository itself, as improve opens it: a stranger's open pull
            # request, from a fork or not, is no change made, and nor is one closed without a merge.
            if not (merged or ours):
                raise Stop(f"pull request #{m.group(2)} is not merged, and is not an open pull request you "
                           f"({gh_login() or 'gh did not say who you are'}) opened from a branch of {target.slug}: the entry "
                           f"stays {meta['status']}. Mark it applied once a pull request that closes its issue is open or merged.", 1)
            if meta["issue_url"].lower().rstrip("/") not in closes:
                raise Stop(f"GitHub lists no closing reference from pull request #{m.group(2)} to issue #{number} of "
                           f"{target.slug} ({meta['issue_url']}), the issue of this entry: the entry stays {meta['status']}. "
                           f"The pull request needs the line `Closes #{number}` in its body.", 1)
            meta.update(status="applied", pr=home.group().rstrip("/"), applied=now())
        else:
            if not (a.reason or "").strip():
                raise Stop("--dismissed needs --reason", 2)
            if meta["status"] not in ("draft", "pending", "dismissed"):
                raise Stop(f"{entry} is already applied", 1)
            meta.update(status="dismissed", reason=" ".join(a.reason.split()), dismissed=now())
        rewrite(entry, render_entry(meta, private, body))
    print(f"{meta['status']}: {entry}")
    return 0


# --- push and pr: the gates for an improvement ----------------------------------------------

def masked(text: str) -> str:
    """git's own words, without a credential an address may hold."""
    return re.sub(r"://[^/@\s]*@", "://", text or "")


def git_bytes(folder: Path, *args: str):
    """The raw output of one git command, or None when it fails: file content is not always text."""
    try:
        out = subprocess.run(["git", "--no-optional-locks", "-C", str(folder), *args], capture_output=True, timeout=60,
                             env=cc.git_env(), stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout if out.returncode == 0 else None


def outgoing(a) -> tuple:
    """(target, [(meta, private)], issue numbers) for push and pr: the entries and their issues,
    plus the issues given with --issue (items without an entry on this machine); or a
    repository and the issues given with it."""
    if bool(a.entry) == bool(a.repo):
        raise Stop(f"{a.command} needs --entry ENTRY (once per entry) or --repo PATH, one of them", 2)
    if a.entry:
        target, found = load_entries(a.entry)
        issues = [entry_issue(meta, entry, target) for entry, meta, _ in found]
        issues += [n for n in a.issue or [] if n not in issues]
        return target, [(meta, private) for _, meta, private in found], issues
    target = resolve_target(None, a.repo)
    if not target.slug:
        raise Stop(f"{target.root} has no GitHub remote named origin: there is nowhere to send this", 2)
    return target, [], list(a.issue or [])


def work_tree(value: str, target: Target) -> Path:
    top = git(Path(value).expanduser().resolve(), "rev-parse", "--show-toplevel")
    if top is None:
        raise Stop(f"{Path(value).expanduser().resolve()} is not a git work tree", 2)
    work = Path(top)  # the top of the work tree: every path git is asked about is relative to it
    if cc.main_checkout(work) != target.root:
        raise Stop(f"{work} is not a work tree of {target.root}, the checkout this change is for", 2)
    return work


def branch_name(work: Path, name: str) -> str:
    if git(work, "check-ref-format", "--branch", name or "-") is None or name.startswith("-") or ":" in name:
        raise Stop(f"`{name}` is not a branch name", 2)
    return name


# The headers of a commit object this check reads. A merged signed tag (`mergetag`) carries the
# tag's whole message and its tagger, which no log or patch shows; any header not listed here is
# refused rather than guessed at. A signature (`gpgsig`) is the key's id and the signature bytes,
# published with every signed commit like the author line, so it is not read.
COMMIT_HEADERS = {"tree", "parent", "author", "committer", "encoding", "gpgsig", "gpgsig-sha256"}


def commit_object(work: Path, sha: str) -> tuple:
    """(message, identity lines) of one commit, from its raw object (`git cat-file commit`): the
    bytes git sends, whatever the log settings or the output encoding say."""
    short = sha[:7]
    raw = git_bytes(work, "cat-file", "commit", sha)
    if raw is None:
        raise Stop(f"git could not read commit {short}: nothing was pushed", 1)
    head, _, message = raw.partition(b"\n\n")
    people = []
    for line in head.split(b"\n"):
        if line.startswith(b" "):
            continue  # the next line of a header (a signature's), read with that header
        name, _, value = line.partition(b" ")
        word = name.decode("ascii", "replace")
        if word not in COMMIT_HEADERS:
            shown = f"a `{word}` header" if re.fullmatch(r"[a-z0-9-]{1,32}", word) else "a header this check does not read"
            tag = " (a merged signed tag, with the tag's message and its tagger)" if word == "mergetag" else ""
            raise Stop(f"commit {short} carries {shown}{tag}, which the check of what is sent does not read: nothing was "
                       "pushed. Make the commit again without it (merge the branch, not the signed tag).", 1)
        if word == "encoding" and value.strip().lower() not in (b"utf-8", b"utf8"):
            raise Stop(f"commit {short} has a message in another encoding than UTF-8: nothing was pushed", 1)
        if word in ("author", "committer"):
            people.append(f"{word} " + value.decode("utf-8", "replace").rsplit(" ", 2)[0])
    try:
        return message.decode("utf-8"), people
    except UnicodeDecodeError:
        raise Stop(f"the message of commit {short} is not UTF-8 text: nothing was pushed", 1) from None


def text_of(work: Path, blob: str, mode: str) -> tuple:
    """(text, None) of a blob, or (None, why it cannot be checked as text)."""
    if mode == "160000":
        return None, "a submodule, whose content is in another repository"
    content = git_bytes(work, "cat-file", "blob", blob)
    if content is None:
        return None, "git could not read it"
    if b"\0" in content:
        return None, "binary content, or a text encoding such as UTF-16"
    try:
        return content.decode("utf-8"), None
    except UnicodeDecodeError:
        return None, "it is not UTF-8 text"


def tree_changes(work: Path, trees: list, short: str) -> list:
    """[(old mode, mode, old blob, blob, status, file name)] of `git diff-tree` on two trees (or
    `--root` and one): plumbing, so no setting changes what is read. Stop when it cannot be read."""
    raw = git_bytes(work, "diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", "--no-commit-id", *trees)
    if raw is None:
        raise Stop(f"git could not list the files of commit {short}: nothing was pushed", 1)
    fields = raw.split(b"\0")
    if fields and fields[-1] == b"":
        fields.pop()
    if len(fields) % 2:
        raise Stop(f"git described commit {short} in a form this tool does not read: nothing was pushed", 1)
    found = []
    for head, path in zip(fields[0::2], fields[1::2]):
        info = head.decode("ascii", "replace").lstrip(":").split()
        if len(info) != 5:
            raise Stop(f"git described commit {short} in a form this tool does not read: nothing was pushed", 1)
        try:
            found.append((*info, path.decode("utf-8")))
        except UnicodeDecodeError:
            raise Stop(f"commit {short} touches a file whose name is not UTF-8 text: nothing was pushed", 1) from None
    return found


def commit_changes(work: Path, sha: str) -> tuple:
    """(file names, [(name, text before, text after)], added lines) of one commit against its
    first parent, or against nothing for a root commit. Read with plumbing (`git diff-tree` on
    two trees, `git cat-file`), so no setting (`log.diffMerges`, `log.showRoot`, a gitattributes
    rule, a diff driver) changes what is read: a merge and a root commit are read like any other.
    Every changed file is read whole, as git will send it. Stop when one cannot be read as text.
    For a merge, the text before is the file as every parent has it: what any parent holds is not
    new (a merge of the default branch brings text that is public already, and a parent that is
    not is checked in its own commits)."""
    short = sha[:7]
    parent = git(work, "rev-parse", "--verify", "-q", f"{sha}^1^{{commit}}")
    trees = [parent, sha] if parent else ["--root", sha]
    others = []  # each further parent of a merge: {file name: (old mode, old blob)} of what differs from it
    while parent:
        more = git(work, "rev-parse", "--verify", "-q", f"{sha}^{len(others) + 2}^{{commit}}")
        if not more:
            break
        others.append({name: (old_mode, old) for old_mode, _, old, _, _, name in tree_changes(work, [more, sha], short)})
    names, files, added = [], [], []
    for old_mode, mode, old, blob, status, name in tree_changes(work, trees, short):
        names.append(name)
        if status.startswith("D"):
            continue
        after, why = text_of(work, blob, mode)
        if why:
            raise Stop(f"commit {short} adds or changes a file that cannot be checked as text ({why}): the file number "
                       f"{len(names)} the commit changes against its first parent, not named here because its name may be "
                       "private too. Git would send its whole content unchecked, so nothing was pushed. Take that file out "
                       "of the commits, or ask the user how to ship it.", 1)
        before = ""
        if set(old) != {"0"}:
            before = text_of(work, old, old_mode)[0] or ""  # a text before that cannot be read counts as none: every hit is new
        # The two header lines come first (`---`, `+++`): skipped by place, so an added line that
        # itself starts with `++` (`++counter;`) is kept.
        diff = list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0))
        added += [line[1:] for line in diff[2:] if line.startswith("+")]
        versions = [before]
        for changed in others:  # a file no further parent lists is the same there as after the merge
            old_mode, old = changed.get(name, (mode, blob))
            versions.append(text_of(work, old, old_mode)[0] or "" if set(old) != {"0"} else "")
        # one line of its own between the versions, which no phrase rule reads across
        files.append((name, "\n\0\n".join(v for v in versions if v) if others else before, after))
    return names, files, "\n".join(added)


def new_hits(before: list, after: list) -> list:
    """The findings in a file's text after a commit that its text before did not have: a rule
    that finds a text more often than before. A private phrase the commit completes (`blue`
    there, `parcel` added on the next line) is new; a name the file held already, such as the
    author in a manifest, is not."""
    left = collections.Counter((hit.rule, hit.text) for hit in before)
    kept = []
    for hit in after:
        key = (hit.rule, hit.text)
        if left[key]:
            left[key] -= 1
        else:
            kept.append(hit)
    return kept


def ssh_host(url: str):
    """(user, host, port) of an ssh address (`git@host:owner/name.git`,
    `ssh://git@host:port/owner/name.git`), each None when the address has none, or None for any
    other kind of address."""
    m = re.fullmatch(r"ssh://(?:([^/@\s]*)@)?([^/:@\s]+)(?::(\d+))?/.*", url)
    if m:
        return m.group(1), m.group(2), m.group(3)
    m = re.fullmatch(r"(?:([^/@:\s]+)@)?([^/:@\s]+):(?!/).*", url)
    return (m.group(1), m.group(2), None) if m else None


def ssh_command(work: Path):
    """The name of the setting that makes git use a command of its own in place of `ssh`
    (`GIT_SSH_COMMAND`, `GIT_SSH`, `core.sshCommand` in any scope git reads), or None."""
    for name in ("GIT_SSH_COMMAND", "GIT_SSH"):
        if os.environ.get(name):
            return name
    out = git_run(work, "config", "--get", "core.sshCommand")
    if out is None or out.returncode not in (0, 1):
        raise Stop("git could not say whether core.sshCommand is set: nothing was pushed", 1)
    return "core.sshCommand" if out.stdout.strip() else None


def endpoint(url: str) -> str:
    """Where git really connects for one push address, which must be GitHub itself: github.com
    over https, or an ssh host whose configuration (`ssh -G`) names github.com as its HostName
    and no other HostKeyAlias. An ssh alias (`github.com-work`) is fine when it leads there; one
    that leads to another host, or a `Host github.com` entry that does, is refused. Returns
    `https://github.com` or `ssh://<host>`, which the user's OK covers too."""
    found = ssh_host(url)
    if found is None:
        try:
            parts = urlsplit(url)
            port = parts.port
        except ValueError:
            parts, port = None, -1
        if parts is None or parts.scheme.lower() != "https" or (parts.hostname or "").lower() != "github.com" or port not in (None, 443):
            raise Stop("a push address of `origin` is neither https://github.com nor an ssh address of github.com: nothing was "
                       "pushed. Look at `git remote -v`.", 1)
        return "https://github.com"
    user, host, port = found
    # As git connects: the user and the port count, since a `Match user` or `Match originalhost`
    # rule can send one user of an alias to another host.
    ask = ["ssh", "-G"] + (["-p", port] if port else []) + ["--", f"{user}@{host}" if user else host]
    try:
        out = subprocess.run(ask, capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        out = None
    if out is None or out.returncode != 0:
        raise Stop("`ssh -G` could not say which host the ssh address of `origin` reaches: nothing was pushed", 1)
    seen = {}
    for line in out.stdout.splitlines():
        key, _, value = line.partition(" ")
        seen.setdefault(key.lower(), value.strip().lower())
    alias = seen.get("hostkeyalias", "none")
    if seen.get("hostname") not in ("github.com", "ssh.github.com") or alias not in ("none", "github.com", "ssh.github.com"):
        raise Stop("the ssh address of `origin` leads to another host than github.com (its ssh configuration names another "
                   "HostName or HostKeyAlias), and git would send the commits there. Nothing was pushed. Look at "
                   "`ssh -G <host>` for the host in `git remote get-url --push origin`.", 1)
    return f"ssh://{seen['hostname']}"


def rewrite_rules(work: Path) -> list:
    """The prefixes of every url.<base>.insteadOf and pushInsteadOf rule git sees here, from
    every scope of its configuration."""
    out = git_run(work, "config", "-z", "--get-regexp", r"^url\..*\.(insteadof|pushinsteadof)$")
    if out is None or out.returncode not in (0, 1):
        raise Stop("git could not list the url rewrite rules of its configuration: nothing was pushed", 1)
    return [item.partition("\n")[2] for item in out.stdout.split("\0") if item.partition("\n")[2]]


# The allow file: findings of the push check that are not private, listed by the repository
# itself (a documentation host, an example path such as `~/brain`, a hash in a lockfile). One entry
# per line: a host, which lets links to that host through, or a literal string, which lets a
# finding through whose text is exactly that string. No pattern, no wildcard. It is read as the
# default branch on GitHub has it, so an entry the pushed commits add or change applies from the
# next push on, never to the push that brings it.
ALLOW = ".compound/allow"
NEVER_ALLOWED = {"secret", "word", "user", "machine", "email", "folder", "closing"}
NAMELESS_HOME = ("~/", "$HOME/", "${HOME}/", "%USERPROFILE%")
HOST_ENTRY = re.compile(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+\Z")


def allowable(hit) -> bool:
    """Whether the allow file can let a finding through: never a credential, a private word, the
    name of the user or of a machine, an email address, a folder of the working path, a closing
    keyword, the session id an entry records, or a home path that names its user."""
    if hit.rule in NEVER_ALLOWED or hit.why.startswith("the session id"):
        return False
    if hit.rule == "url":  # never a link with a user part, nor one that cannot be read
        try:
            return "@" not in urlsplit(hit.text).netloc
        except ValueError:
            return False
    return hit.rule != "home-path" or hit.text.startswith(NAMELESS_HOME)


def allow_entries(text: str, target, entries: list) -> tuple:
    """(entries that apply, [(line number, rule)] of the lines that never can): each line is
    checked like any text that leaves, and one with a finding the file can never allow is not
    applied (nor printed: it may be what must not leave)."""
    lines = [(n, line.strip()) for n, line in enumerate(text.splitlines(), 1) if line.strip() and not line.lstrip().startswith("#")]
    blocked, review = scrub_entries([(f"allow line {n}", line) for n, line in lines], target, entries, None)
    bad = {}
    for hit in blocked + review:
        if not allowable(hit):
            bad.setdefault(int(str(hit.line).rsplit(" ", 1)[-1]), hit.rule)
    return [line for n, line in lines if n not in bad], sorted(bad.items())


def read_allow(work: Path, base: str) -> str:
    """The allow file as origin/<base> has it, or "" when there is none."""
    raw = git_bytes(work, "cat-file", "blob", f"origin/{base}:{ALLOW}")
    if raw is None:
        return ""
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise Stop(f"{ALLOW} on {base} is not UTF-8 text: nothing was pushed", 1) from None


def link_host(text: str):
    """The host a link finding names, or None: a link with a user part, another scheme than http
    or https, or one that cannot be read names none."""
    if "://" in text:
        try:
            parsed = urlsplit(text)
            return (parsed.hostname or "").lower() if parsed.scheme.lower() in ("http", "https") and "@" not in parsed.netloc else None
        except ValueError:
            return None
    m = SSH.fullmatch(text) or BARE.fullmatch(text)
    return m.group(1).lower() if m else None


def excepted(hit, allowed: list) -> bool:
    """Whether an entry of the allow file lets a finding through."""
    if not allowable(hit):
        return False
    if hit.rule in ("url", "link") and link_host(hit.text) in {a.lower() for a in allowed if HOST_ENTRY.match(a.lower())}:
        return True
    return hit.text in allowed or hit.text.rstrip(".,;:") in allowed


def cmd_push(a) -> int:
    target, entries, issues = outgoing(a)
    work = work_tree(a.worktree, target)
    branch = branch_name(work, a.branch)
    current = git(work, "branch", "--show-current") or ""
    if current not in (branch, ""):
        raise Stop(f"the work tree is on `{current}`, not on `{branch}`", 2)

    seen, base = repo_info(target.slug)
    if not base:
        raise Stop(f"GitHub did not name the default branch of {target.slug} ({seen}): nothing was pushed. Once gh "
                   "answers, run push again.", 1)
    if branch == base:
        raise Stop(f"`{branch}` is the default branch of {target.slug}: an improvement goes to a branch of its own", 2)
    head = git(work, "rev-parse", "--verify", "HEAD^{commit}")
    shas = (git(work, "rev-list", "--reverse", f"origin/{base}..{head}") or "").split() if head else []
    if git(work, "rev-parse", "--verify", f"origin/{base}^{{commit}}") is None or not shas:
        raise Stop(f"nothing to push: the work tree has no commit after origin/{base} (fetch first when origin/{base} is missing)", 2)

    # 1. Every commit that would be sent, read from its raw object: its message, the names of the
    # files it touches, and each file it adds or changes, whole, as git sends it. A file's finding
    # counts when the commit brings it: one the file held before (an author in a manifest) does not.
    # A place is a commit and a number (`abc1234 file 2, line 7`: the second file of `files` below),
    # never a file's name, which may be what is blocked.
    messages, content, subjects, files, people, shown = [], [("branch", branch)], [], [], [], []
    blocked, review = [], []
    for sha in shas:
        short = sha[:7]
        message, who = commit_object(work, sha)
        names, changed, added = commit_changes(work, sha)
        messages.append((f"{short} message", message))
        content.append((f"{short} files", "\n".join(names)))
        labels = [f"{short} file {names.index(name) + 1}" for name, _, _ in changed]
        now = scrub_entries(list(zip(labels, [after for _, _, after in changed])), target, entries, None)
        then = scrub_entries([(label, before) for label, (_, before, _) in zip(labels, changed) if before], target, entries, None)
        of = lambda hits, label: [hit for hit in hits if str(hit.line).split(",")[0] == label]
        for label in labels:  # file by file: what a file held before counts only for that file
            blocked += new_hits(of(then[0], label), of(now[0], label))
            review += new_hits(of(then[1], label), of(now[1], label))
        subjects.append(f"{short} {message.splitlines()[0] if message else ''}")
        files += [n for n in names if n not in files]
        people += [p for p in who if p not in people]
        shown += [f"  {short} message:"] + [f"    {line}" for line in message.splitlines()] + [f"  {short} adds:"] \
            + [f"    +{line}" for line in added.splitlines()]
    more = scrub_entries(messages, target, entries, [])
    rest = scrub_entries(content, target, entries, None)
    blocked = unique(blocked + more[0] + rest[0] + ref_tag_hits([("branch", branch)], target, entries))
    review = unique(review + more[1] + rest[1])
    # The repository's own exceptions, listed in full: whoever approves the push sees each one.
    allowed, refused = allow_entries(read_allow(work, base), target, entries)
    if allowed or refused:
        print(f"exceptions in {ALLOW} on {base} (findings they let through are not listed):\n"
              + "\n".join([f"  {line}" for line in allowed]
                          + [f"  line {n}: not applied, a {rule} finding can never be allowed" for n, rule in refused]))
    blocked = [hit for hit in blocked if not excepted(hit, allowed)]
    review = [hit for hit in review if not excepted(hit, allowed)]
    print_hits(blocked, review)
    if blocked:
        raise Stop(f"the commits hold {len(blocked)} thing(s) that must not leave this computer (listed above, by "
                   "commit). Nothing was pushed. Every commit is sent, so a later commit that takes the text out again "
                   "does not help: rewrite the commits, then run push again.", 1)

    # 2. Where it would go: every push address of origin is the target repository, and no rule
    # of the git configuration turns the address handed to git push into another one.
    urls = origin_addresses(work, target, "Nothing was pushed.")
    prefixes = rewrite_rules(work)
    if any(url.startswith(p) for url in urls for p in prefixes):
        raise Stop(f"a url.<base>.insteadOf or pushInsteadOf rule of the git configuration rewrites the push address of "
                   f"{target.slug}, so git would send the commits to the address that rule names. Nothing was pushed. "
                   "Look at `git config --show-origin --get-regexp '^url\\.'`.", 1)
    if any(ssh_host(url) for url in urls) and (command := ssh_command(work)):
        raise Stop(f"{command} is set, so git would reach the ssh address of origin through that command, and the check "
                   f"reads where plain ssh connects. Nothing was pushed. Unset {command} for the push, or give origin "
                   "its https address.", 1)
    hosts = [endpoint(url) for url in urls]  # and each one reaches GitHub itself, not a host an ssh alias names

    # Git sends whatever the destination lacks, so its own base must be the one the commits above
    # were listed against: else ancestors nobody checked would go along.
    local = git(work, "rev-parse", "--verify", f"origin/{base}^{{commit}}")
    for url in urls:
        out = git_run(work, "ls-remote", "--", url, f"refs/heads/{base}", timeout=120)
        if out is None or out.returncode != 0:
            raise Stop(f"git could not read the branch {base} of {target.slug} at its push address: nothing was pushed", 1)
        there = [line.split("\t")[0] for line in out.stdout.splitlines() if line.split("\t")[-1] == f"refs/heads/{base}"]
        if there != [local]:
            raise Stop(f"{target.slug} has {base} at {there[0][:7] if there else 'no commit'}, and this checkout's origin/{base} "
                       f"is {local[:7]}: the commits were checked against a base GitHub no longer has, and git would send "
                       f"what lies between unchecked. Nothing was pushed. Fetch origin, then run push again.", 1)

    # 3. What the user is shown, and the code that stands for their OK to exactly that.
    print(f"repository: {target.slug} ({seen}), reached at {', '.join(dict.fromkeys(hosts))}")
    print(f"branch: {branch} (new commits after {base})" + (f", for {', '.join(f'issue #{n}' for n in issues)}" if issues else ""))
    print("commits:\n" + "\n".join(f"  {s}" for s in subjects))
    print("files:\n" + "\n".join(f"  {f}" for f in files))
    print("identity the commits carry, as git is configured (sent with them, like any commit you push):\n"
          + "\n".join(f"  {p}" for p in people))
    if seen != "private":  # every word that leaves: exactly the text the check above read, commit by commit
        print("each commit's full message and every line it adds:\n" + "\n".join(shown))
    code = approval(target.slug.lower(), branch, head, *shas, *urls, *hosts, *allowed)
    if seen != "private" and a.public_ok != code:
        what = f"its visibility could not be read ({seen[9:]})" if seen.startswith("unknown") else f"it is {seen}"
        stale = " The code given is not the code of these commits." if a.public_ok else ""
        raise Stop(f"waiting for the user's OK. The branch would go to {target.slug} and {what}, so people other than "
                   f"the user may read it.{stale} Show the user the lines above. After the user's OK to exactly that: "
                   f"push again with --public-ok {code}", 3)

    # 4. That commit, to that branch of that repository: no force, no tag, no submodule.
    if git(work, "rev-parse", "--verify", "HEAD^{commit}") != head:
        raise Stop("the work tree got a new commit while it was checked: nothing was pushed. Run push again.", 1)
    LEFT[:] = [f"A push to {target.slug} had started: look at the branch `{branch}` there."]
    for url in urls:
        out = git_run(work, "push", "--no-follow-tags", "--recurse-submodules=no", "--", url, f"{head}:refs/heads/{branch}",
                      timeout=300)
        if out is None or out.returncode != 0:
            why = masked((out.stderr or out.stdout).strip().splitlines()[-1]) if out is not None and (out.stderr or out.stdout).strip() else "git did not answer"
            raise Stop(f"git push to {target.slug} failed ({why[:300]}). Nothing was forced.", 1)
    print(f"pushed: {branch} to {target.slug} ({len(shas)} commit(s), head {head[:7]})")
    return 0


def cmd_pr(a) -> int:
    target, entries, issues = outgoing(a)
    if not issues:
        raise Stop("pr needs the issue it closes: --entry ENTRY, or --repo PATH with --issue NUMBER", 2)
    work = work_tree(a.worktree, target)
    base, head = branch_name(work, a.base), branch_name(work, a.head)
    title = (a.title or "").strip()
    if not title or not one_line(title):
        raise Stop("the pull request needs a title on one line", 2)
    body = read_file(a.body_file, "pull request text")
    if head == base:
        raise Stop(f"the pull request would merge `{head}` into itself", 2)

    # The title and the body exactly as they are sent: each issue closed once, nothing else closed.
    blocked, review = scrub_entries([("title", title), (None, body)], target, entries, issues)
    refs = scrub_entries([("head", head), ("base", base)], target, entries, None)  # both are sent to gh too
    blocked, review = unique(blocked + refs[0] + ref_tag_hits([("head", head), ("base", base)], target, entries)), review + refs[1]
    print_hits(blocked, review)
    if blocked:
        raise Stop(f"the pull request text holds {len(blocked)} thing(s) that must not leave this computer or "
                   "must change (listed above). Nothing was opened: rewrite them, then run pr again.", 1)
    origin_addresses(work, target, "Nothing was opened.")
    seen, default = repo_info(target.slug)
    if not default:
        raise Stop(f"GitHub did not name the default branch of {target.slug} ({seen}): nothing was opened", 1)
    if head == default:
        raise Stop(f"`{head}` is the default branch of {target.slug}: a pull request comes from a branch of its own", 2)
    print(f"repository: {target.slug} ({seen})")
    print(f"pull request: {head} into {base}, closing {', '.join(f'#{n}' for n in issues)}")
    print(f"title: {title}")
    print("body:\n" + "\n".join(f"  {line}" for line in body.splitlines()))
    code = approval(target.slug.lower(), base, head, title, body)
    if a.preview:
        print(f"preview: nothing was opened. The code of exactly this text is {code}: after the user's OK to the lines "
              f"above, pr again with --public-ok {code}")
        return 0
    if seen != "private" and a.public_ok != code:
        what = f"its visibility could not be read ({seen[9:]})" if seen.startswith("unknown") else f"it is {seen}"
        stale = " The code given is not the code of this text." if a.public_ok else ""
        raise Stop(f"waiting for the user's OK. The pull request would open in {target.slug} and {what}, so people "
                   f"other than the user may read it.{stale} Show the user the lines above. After the user's OK to "
                   f"exactly that: pr again with --public-ok {code}", 3)
    with tempfile.TemporaryDirectory() as tmp:
        sent = Path(tmp) / "pr.md"
        sent.write_text(body, encoding="utf-8")  # the text that was checked, never the caller's file read again
        LEFT[:] = [f"The pull request may have been opened: look with GH_HOST=github.com gh pr list -R {target.slug} --head {head}."]
        try:
            out = gh("pr", "create", "-R", target.slug, "--base", base, "--head", head, "--title", title,
                     "--body-file", str(sent))
        except GhTimeout as exc:
            raise Stop(f"{exc}, so the pull request may or may not exist: look with GH_HOST=github.com gh pr list -R {target.slug} "
                       f"--head {head} before running pr again", 1) from exc
        except GhError as exc:
            raise Stop(f"the pull request could not be opened in {target.slug} ({exc})", 1) from exc
    m = re.search(r"https://github\.com/([^/\s]+/[^/\s]+)/pull/(\d+)", out)
    if not m or m.group(1).lower() != target.slug.lower():
        raise Stop(f"gh did not answer with a pull request of {target.slug}: look with GH_HOST=github.com gh pr list -R {target.slug} "
                   f"--head {head}", 1)
    print(f"opened: {m.group()}")
    return 0


def cmd_edit_issue(a) -> int:
    """A recovery edit of an issue's title or body, the one change on GitHub a recovery may make:
    the text is read once, checked, shown with a code, and only the bytes that the code stands
    for are sent. The user's OK is always asked, whatever the repository's visibility, and a file
    that changed after the OK has another code and sends nothing."""
    target, found = load_entries([a.entry])
    entries = [(meta, private) for _, meta, private in found]
    title = (a.title or "").strip() or None
    if title is not None and not one_line(title):
        raise Stop("the issue needs a title on one line", 2)
    body = read_file(a.body_file, "issue text") if a.body_file else None
    if title is None and body is None:
        raise Stop("edit-issue needs --title, --body-file or both: what the issue should say", 2)
    if not target.slug:
        raise Stop(f"{target.root} has no GitHub remote named origin: there is no issue to edit", 2)
    # The entry's own issue (the one it links) keeps the entry's marker, which the tool adds itself:
    # without it, the next save --resume would not find the issue and would file a second one.
    entry, meta, private = found[0]
    home = ISSUE_URL.fullmatch(meta.get("issue_url") or "")
    own = bool(home and home.group(1).lower() == target.slug.lower() and home.group(2) == str(a.issue)
               and str(meta.get("issue_number", "")) == str(a.issue) and re.fullmatch(r"[0-9a-f]{8}", str(meta.get("id", ""))))
    kept = None
    if own and body is not None:
        kept = MARKER_ANY.sub("", body).strip()
        if not kept:
            raise Stop("the issue needs a body", 2)
        body = sent_body(kept, meta["id"])
    parts = ([("title", title)] if title is not None else []) + ([(None, body)] if body is not None else [])
    blocked, review = scrub_entries(parts, target, entries, None)
    print_hits(blocked, review)
    if blocked:
        raise Stop(f"the new text holds {len(blocked)} thing(s) that must not leave this computer (listed above). Nothing "
                   "was sent: rewrite them, then run edit-issue again.", 1)
    print(f"repository: {target.slug}\nissue: #{a.issue}")
    if title is not None:
        print(f"title: {title}")
    if body is not None:
        print("body:\n" + "\n".join(f"  {line}" for line in body.splitlines()))
    code = approval(target.slug.lower(), "edit", str(a.issue), title or "", body or "")
    if a.public_ok != code:
        stale = " The code given is not the code of this text." if a.public_ok else ""
        raise Stop(f"waiting for the user's OK: a recovery changes the issue on GitHub.{stale} Show the user the lines "
                   f"above. After the user's OK to exactly that: edit-issue again with --public-ok {code}", 3)
    args = ["issue", "edit", str(a.issue), "-R", target.slug]
    with tempfile.TemporaryDirectory() as tmp:
        if body is not None:
            sent = Path(tmp) / "issue.md"
            sent.write_text(body, encoding="utf-8")  # the text the code stands for, never the caller's file read again
            args += ["--body-file", str(sent)]
        if title is not None:
            args += ["--title", title]
        try:
            gh(*args)
        except GhError as exc:
            raise Stop(f"issue #{a.issue} of {target.slug} could not be edited ({exc})", 1) from exc
    print(f"edited: https://github.com/{target.slug}/issues/{a.issue}")
    if own:  # the entry's copy of the issue follows what was sent
        try:
            with locked(entry.parent):
                meta, private, old = parse_entry(entry)
                if title is not None:
                    meta["title"] = title
                rewrite(entry, render_entry(meta, private, kept if kept is not None else old))
        except (OSError, Stop) as exc:
            raise Stop(f"the issue was edited, with the entry's marker, and the entry {entry} still holds the text from before "
                       f"({exc}). Its link and the issue are right: only the entry's copy of the text is old.", 1) from exc
        print(f"the entry {entry} now holds the text as it was sent")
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


def read_repo(root: Path, configured: bool, local: bool) -> dict:
    targets = [(None, root), *sorted(cc.catalog(root).items())]
    info = {"path": str(root), "configured": configured, "github": cc.github_repo(root), "github_error": None,
            "incomplete": False, "entries": [], "issue_only": [], "legacy": []}
    for plugin, source in targets:
        for path in sorted(p for folder in cc.private_dirs(root, plugin, "feedback") for p in folder.glob("*/*.md")):
            try:
                meta, _, _ = parse_entry(path)
            except Stop:
                meta = {}
            status = meta.get("status") if meta.get("status") in STATUSES else "unreadable"
            number = meta.get("issue_number")
            info["entries"].append({
                "path": str(path), "plugin": plugin or meta.get("plugin"), "machine": path.parent.name, "status": status,
                "id": meta.get("id"), "title": meta.get("title") or path.stem, "category": RENAMED.get(meta.get("category"), meta.get("category")),
                "created": meta.get("created"), "issue_number": int(number) if str(number).isdigit() else None,
                "issue_url": meta.get("issue_url"), "issue_state": None, "pr": meta.get("pr"), "unlinked_issue": None})
    for source, plugin in {folder: plugin for plugin, folder in targets}.items():  # a plugin at the root names the root's legacy entries
        for path in sorted(source.joinpath(*LEGACY).glob("*.md")):
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                text = ""
            status = re.search(r"(?m)^status:\s*\"?([\w-]+)", text)
            title = re.search(r"(?m)^# (.+)$", text)
            info["legacy"].append({"path": str(path), "plugin": plugin, "status": status.group(1) if status else None,
                                   "title": title.group(1).strip() if title else path.stem})
    if info["github"] and not local:
        try:
            issues, complete = marked_issues(info["github"])
        except GhError as exc:
            info["github_error"] = str(exc)
        else:
            info["incomplete"] = not complete
            linked = {(e["issue_number"], e["id"]): e for e in info["entries"] if e["issue_number"]}
            drafts = {e["id"]: e for e in info["entries"] if e["status"] == "draft" and e["id"]}
            twins = collections.Counter(i["id"] for i in issues)
            for issue in issues:
                brief = {"number": issue["number"], "title": issue["title"], "url": issue["url"], "id": issue["id"],
                         "author": issue["author"], "mine": issue["mine"]}
                entry = linked.get((issue["number"], issue["id"]))
                if entry:
                    entry["issue_state"] = str(issue.get("state") or "").lower()
                elif str(issue.get("state") or "").upper() != "OPEN":
                    continue
                elif issue["id"] in drafts and issue["mine"] and twins[issue["id"]] == 1:
                    drafts[issue["id"]]["unlinked_issue"] = brief  # created, and the link never reached the entry
                else:
                    info["issue_only"].append(brief)
    return info


def cell(text) -> str:
    return str(text if text is not None else "").replace("|", "\\|").replace("\n", " ")


def cmd_list(a) -> int:
    repos = [read_repo(root, configured, a.local) for root, configured in scope()]
    if a.json:
        print(json.dumps({"machine": cc.machine(), "local": bool(a.local), "repos": repos}, indent=2))
        return 0
    if not repos:
        print("No checkout is configured and this folder is not a repository: run /atlas-compound:setup.")
        return 0
    for info in repos:
        print(f"## {info['github'] or Path(info['path']).name}\n")
        print(f"Checkout: `{info['path']}`" + ("" if info["configured"] else " (the current repository, not configured)"))
        entries = sorted(info["entries"], key=lambda e: (STATUSES.index(e["status"]) if e["status"] in STATUSES else 9,
                                                         e["created"] or ""))
        mine = [i for i in info["issue_only"] if i["mine"]]
        others = [i for i in info["issue_only"] if not i["mine"]]
        unlinked = [e for e in entries if e["unlinked_issue"]]
        if entries or mine:
            print("\n| Status | Plugin | Issue | Title | Category | Date | Machine | Entry |\n"
                  "| --- | --- | --- | --- | --- | --- | --- | --- |")
            for e in entries:
                status = e["status"] + (", issue closed" if e["status"] == "pending" and e["issue_state"] == "closed" else "")
                issue = f"#{e['issue_number']}" if e["issue_number"] else ""
                if e["unlinked_issue"]:
                    status, issue = "draft, issue exists, link missing", f"#{e['unlinked_issue']['number']}"
                print(f"| {status} | {cell(e['plugin'])} | {issue} | {cell(e['title'])} | {cell(e['category'])} | "
                      f"{cell((e['created'] or '')[:10])} | {cell(e['machine'])} | `{e['path']}` |")
            for i in mine:
                print(f"| issue without an entry here | | #{i['number']} | {cell(i['title'])} | | | | {i['url']} |")
        if others:
            print("\nNot yours: open issues that carry the marker and were filed by someone else. Anyone can file one "
                  "in a public repository, so `improve` takes one of these only when you name it.\n")
            print("| Issue | Title | Filed by | Link |\n| --- | --- | --- | --- |")
            for i in others:
                print(f"| #{i['number']} | {cell(i['title'])} | {cell(i['author'] or 'unknown')} | {i['url']} |")
            if not gh_login():
                print("\ngh did not say which login it works as, so every issue without an entry here is listed as not yours.")
        count = lambda status: sum(1 for e in info["entries"] if e["status"] == status)
        legacy = info["legacy"]
        waiting = sum(1 for e in legacy if e["status"] == "pending")
        print(f"\n{count('pending')} pending, {count('applied')} applied, {count('dismissed')} dismissed, "
              f"{count('draft')} draft(s) never saved, {len(mine)} open issue(s) without an entry here, "
              f"{len(others)} filed by someone else, {len(legacy)} legacy" + (f" ({waiting} pending)" if legacy else "") + ".")
        for e in unlinked:
            print(f"The issue of a draft exists and its link is missing ({e['unlinked_issue']['url']}). To link them: "
                  f"`save --resume {e['path']}`")
        if count("unreadable"):
            print(f"{count('unreadable')} file(s) under feedback/ could not be read as entries.")
        if legacy:
            folders = sorted({str(Path(e["path"]).parent) for e in legacy})
            print("Legacy entries (older format, no issue, read-only): " + ", ".join(f"`{f}`" for f in folders))
        if not info["github"]:
            print("No GitHub remote named origin: feedback cannot open issues for this checkout.")
        elif a.local:
            print("GitHub was not asked (--local): issues without an entry here and closed issues are not shown.")
        elif info["github_error"]:
            print(f"GitHub could not be reached ({info['github_error']}): issues without an entry here and closed "
                  "issues are not shown.")
        elif info["incomplete"]:
            print(f"GitHub answered with {LIMIT} marked issues, the most one query reads: older ones may be missing from this list.")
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


def describe(folder: Path, prepare: bool) -> tuple:
    """(lines about one checkout, whether what was asked of it worked)."""
    lines, fine = [], True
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
    if git(root, "rev-parse", "--show-toplevel") is None:
        lines.append("  NOT A CHECKOUT: git sees no repository here, so feedback can neither be saved nor checked for it")
        return lines, False
    private = cc.private_base(root)
    in_checkout = private.parent == root / ".compound"
    where = ("in the checkout, kept out of git by its own .gitignore" if in_checkout else
             "the state folder: " + ("the checkout's root is a plugin folder" if any(f == root.resolve() for f in cc.catalog(root).values())
                                     else "no ATLAS_COMPOUND_REPO line names the checkout"))
    if prepare:  # the private folder must be one git never offers
        try:
            if in_checkout:
                done = cc.prepare_local(root)
                if done == "created":
                    lines.append("  .compound/.local/.gitignore written (one line, `*`): nothing to commit")
            cc.ensure_ignored(private)
            lines.append(f"  private data: {private}/ ({where})")
        except (cc.ConfigError, OSError, subprocess.SubprocessError) as exc:
            lines.append(f"  private data: NOT PREPARED: {exc}")
            fine = False
    else:
        lines.append(f"  private data: {private}/ ({where})")
        if in_checkout and private.is_dir():
            try:
                cc.ensure_ignored(private)
            except (cc.ConfigError, OSError, subprocess.SubprocessError):
                lines.append("  .compound/.local/.gitignore: git would still offer .local/ for a commit: it needs the one line `*`; "
                             "feedback and evals refuse to save here until git ignores .compound/.local/")
    for name, source in sorted(cc.catalog(root).items()):
        if prepare and fine and not installed_copy(root):  # nothing is written for a checkout that already failed
            try:
                done = cc.prepare_compound(source)
                lines.append(f"  {name}: .compound/README.md " + ("there" if done == "present" else
                             "written: commit it (setup never commits)"))
            except (cc.ConfigError, OSError) as exc:
                lines.append(f"  {name}: .compound/: NOT PREPARED: {exc}")
                fine = False
        elif (source / ".compound" / "README.md").is_file():
            lines.append(f"  {name}: .compound/README.md there")
        else:
            lines.append(f"  {name}: no .compound/ yet (with your OK, setup writes .compound/README.md for you to commit)")
    return lines, fine


def cmd_check(a) -> int:
    chosen = [Path(v).expanduser().resolve() for v in a.paths] if a.prepare else []
    if a.prepare and not chosen:
        raise Stop("--prepare needs the paths the user confirmed: a configured checkout, the data folder, or both", 2)
    fine = True
    state = gh_state()
    print("gh: " + {"ok": "installed and logged in to github.com", "not logged in": "installed, not logged in to github.com (run `gh auth login`)",
                    "not installed": "not installed (feedback cannot open issues without it)",
                    "not answering": "installed, and it did not answer in time"}[state])
    print(f"config: {cc.config_path()}" + ("" if cc.config_path().is_file() else " (no file yet)"))
    print(f"machine: {cc.machine()} ({'ATLAS_MACHINE' if cc.read_key('ATLAS_MACHINE') else 'not set: the random tag kept in the state folder'})")
    try:
        data, origin = cc.data_source()
        note = "pinned by ATLAS_COMPOUND_DATA" if origin == "ATLAS_COMPOUND_DATA" else "not pinned: the state folder"
        if data.resolve() in chosen:
            chosen.remove(data.resolve())
            cc.data_dir()
            note += ", ready"
        print(f"data folder: {data} ({note})")
    except (cc.ConfigError, OSError) as exc:
        print(f"data folder: NOT PREPARED: {exc}" if a.prepare else f"data folder: {exc}")
        fine = not a.prepare
    configured = cc.repos()
    print("\nconfigured checkouts:" + ("" if configured else " none"))
    for root in configured:
        mine = [p for p in chosen if p.is_dir() and cc.main_checkout(p) == root]
        chosen = [p for p in chosen if p not in mine]
        lines, worked = describe(root, bool(mine))
        if mine or not a.prepare:  # --prepare answers for the paths it was given
            fine = fine and worked
        print(f"- {root}\n" + "\n".join(lines))
    for value in cc.read_keys("ATLAS_COMPOUND_REPO"):
        if not Path(value).expanduser().is_dir():
            print(f"- {value}\n  MISSING: this ATLAS_COMPOUND_REPO line names a folder that does not exist")
            fine = fine and a.prepare
    listed = collections.Counter(name for root in configured for name in cc.catalog(root))
    for name in sorted(n for n, times in listed.items() if times > 1):
        print(f"warning: {listed[name]} configured checkouts list the plugin `{name}` "
              f"({'; '.join(str(r) for _, r in cc.plugin_matches(name))}): feedback for it must say which one, with "
              f"--plugin {name} --repo <checkout>")
    if a.prepare:
        for path in chosen:
            print(f"- {path}\n  NOT PREPARED: neither a configured checkout nor the data folder")
        return 0 if fine and not chosen else 1

    if not fine:
        print("\nA configured checkout cannot be used (marked above): fix or remove its ATLAS_COMPOUND_REPO line.")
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
        print(f"- {folder} ({why})\n" + "\n".join(describe(folder, False)[0]))
    return 0 if fine else 1


# --- command line --------------------------------------------------------------------------

def arguments() -> argparse.ArgumentParser:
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
    p.add_argument("--public-ok", metavar="CODE")
    p.add_argument("--resume")
    p = sub.add_parser("scrub")
    p.add_argument("file")
    p.add_argument("--title")
    p.add_argument("--entry", action="append")
    p.add_argument("--plugin")
    p.add_argument("--repo")
    p.add_argument("--closes", action="append", type=int)
    p.add_argument("--no-closing", action="store_true")
    p = sub.add_parser("push")
    p.add_argument("--worktree", required=True)
    p.add_argument("--branch", required=True)
    p.add_argument("--entry", action="append")
    p.add_argument("--repo")
    p.add_argument("--issue", type=int, action="append")
    p.add_argument("--public-ok", metavar="CODE")
    p = sub.add_parser("pr")
    p.add_argument("--worktree", required=True)
    p.add_argument("--entry", action="append")
    p.add_argument("--repo")
    p.add_argument("--issue", type=int, action="append")
    p.add_argument("--title", required=True)
    p.add_argument("--body-file", required=True)
    p.add_argument("--base", required=True)
    p.add_argument("--head", required=True)
    p.add_argument("--public-ok", metavar="CODE")
    p.add_argument("--preview", action="store_true")
    p = sub.add_parser("edit-issue")
    p.add_argument("--entry", required=True)
    p.add_argument("--issue", type=int, required=True)
    p.add_argument("--title")
    p.add_argument("--body-file")
    p.add_argument("--public-ok", metavar="CODE")
    p = sub.add_parser("list")
    p.add_argument("--json", action="store_true")
    p.add_argument("--local", action="store_true")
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
    return parser


def _terminate(signum, frame):
    raise Interrupted()


def main(argv: list) -> int:
    # `save`, `push` and `pr` answer on stdout and always say when nothing went out, whatever stopped them.
    said = {"save": "NOT SAVED: ", "push": "NOT PUSHED: ", "pr": "NOT OPENED: ", "edit-issue": "NOT EDITED: "}.get(argv[0] if argv else "", "")
    try:
        a = arguments().parse_args(argv)
    except SystemExit as exc:
        if said and exc.code not in (0, None):
            print(f"{said}the command line is wrong (the reason is above). Nothing was written and nothing was sent.")
        return exc.code if isinstance(exc.code, int) else 2
    if said:
        signal.signal(signal.SIGTERM, _terminate)
    try:
        if a.command == "scrub":
            return cmd_scrub(a)
        if a.command == "mark" and a.applied == a.dismissed:
            raise Stop("mark needs --applied or --dismissed (one of them)", 2)
        return {"save": cmd_save, "push": cmd_push, "pr": cmd_pr, "edit-issue": cmd_edit_issue, "list": cmd_list,
                "mark": cmd_mark, "check": cmd_check}[a.command](a)
    except (Stop, cc.ConfigError) as exc:
        print(said + str(exc), file=sys.stdout if said else sys.stderr)
        return exc.code if isinstance(exc, Stop) else 2
    except (KeyboardInterrupt, Interrupted):
        if not said:
            raise
        print(f"{said}interrupted. " + (" ".join(LEFT) if LEFT else "Nothing had been written and nothing had been sent."))
        return 130
    except Exception as exc:  # a bug must not look like a save or a push
        if not said:
            raise
        print(f"{said}the tool failed ({type(exc).__name__}: {exc}). " + (" ".join(LEFT) if LEFT else
              "Look for a draft with `list --local` before running it again."))
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
