"""Settings shared by every atlas-compound tool.

One place for: the Atlas config file (read one key at a time, never whole), the machine tag,
the plugin source checkouts and what they hold, and the folders the loop writes to.

    sh ../../setup/tools/python.sh compound_config.py show      what this machine resolves to
    sh ../../setup/tools/python.sh compound_config.py get KEY   one key (every line of a repeated key)
    sh ../../setup/tools/python.sh compound_config.py set KEY VALUE [--add]
    sh ../../setup/tools/python.sh compound_config.py unset KEY [VALUE]
    sh ../../setup/tools/python.sh compound_config.py statusline on|off [antigravity]
                                                     Claude Code's status line, or Antigravity's
    sh ../../setup/tools/python.sh compound_config.py copies
                                                     the enabled copies of this plugin, per agent, when one has two
    sh ../../setup/tools/python.sh compound_config.py find-python
                                                     the uv-managed Python 3.13, for ATLAS_COMPOUND_PYTHON

Config keys (in ${ATLAS_CONFIG:-~/.config/atlas/.env}, plain `KEY=value` lines):
    ATLAS_COMPOUND_REPO   a plugin source checkout; repeat the line, one per checkout
    ATLAS_MACHINE         the tag of this machine in every record and path
    ATLAS_COMPOUND_LOG    1 turns the session and tool-call log on
    ATLAS_COMPOUND_DATA   where compound keeps its own data (default: see data_dir)
    ATLAS_COMPOUND_CASES  a folder of private eval case files
    ATLAS_COMPOUND_SCRUB  a private file of words that must never reach an issue or a PR
    ATLAS_COMPOUND_PYTHON the Python 3.13 the tools and the log hook run (setup records it)

Nothing here talks to the network. Standard library only, Python 3.13, through the launcher (`python.sh` beside this file).
"""
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

sys.dont_write_bytecode = True

KEY = re.compile(r"[A-Z][A-Z0-9_]*\Z")
MACHINE = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}\Z")
PLUGIN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}\Z")  # a plugin name is used as a folder name


class ConfigError(Exception):
    """The config file is there but cannot be used, or a value in it is not valid."""


def config_path() -> Path:
    """The config file. An ATLAS_CONFIG that does not start with `/` is refused, a literal `~`
    included: a relative path would name another file in every folder, and the log hook ignores
    both."""
    raw = os.environ.get("ATLAS_CONFIG")
    if raw and not raw.startswith("/"):
        raise ConfigError(f"ATLAS_CONFIG={raw!r}: use an absolute path")
    return Path(raw) if raw else Path.home() / ".config" / "atlas" / ".env"


def _exists(path: Path) -> bool:
    """Whether there is a config file, which must then be readable: a file that exists and cannot
    be read is an error, because nobody knows what it says, so nothing may fall back to a default
    or to an exported variable. Only a regular file counts (a link to one is followed)."""
    try:
        info = os.stat(path)
    except FileNotFoundError:
        if path.is_symlink():
            raise ConfigError(f"CONFIG NOT READABLE: {path} is a link to a file that does not exist") from None
        return False
    except OSError as exc:
        raise ConfigError(f"CONFIG NOT READABLE: {path}: {exc.strerror}") from exc
    if not stat.S_ISREG(info.st_mode):
        raise ConfigError(f"CONFIG NOT READABLE: {path} is not a regular file")
    if not os.access(path, os.R_OK):
        raise ConfigError(f"CONFIG NOT READABLE: {path}: Permission denied")
    return True


def _raw(path: Path) -> list:
    """The file's lines as bytes, without their line feed, or [] when there is no file."""
    if not _exists(path):
        return []
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise ConfigError(f"CONFIG NOT READABLE: {path}: {exc.strerror}") from exc
    lines = data.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    return lines


def _text(raw: bytes) -> str:
    """One line as text, for matching: no byte-order mark, no carriage return."""
    return raw.decode("utf-8", errors="replace").lstrip("\ufeff").rstrip("\r")


def _pattern(name: str):
    if not KEY.match(name):
        raise ValueError(f"not a config key: {name!r}")
    return re.compile(r"\s*(?:export\s+)?" + re.escape(name) + r"\s*=(.*)")


def _value(raw: str) -> str:
    """A value as written, without the quotes around it; a leading ~/ is the home folder."""
    v = raw.strip().replace("\r", "")
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    if v == "~" or v.startswith("~/"):
        v = str(Path.home()) + v[1:]
    return v


def _assigned(name: str, path: Path) -> list:
    """Every value the file assigns to one key, in file order, empty ones included."""
    pattern = _pattern(name)
    matches = (pattern.match(_text(raw)) for raw in _raw(path or config_path()))
    return [_value(m.group(1)) for m in matches if m]


def read_keys(name: str, env: bool = True, path: Path = None) -> list:
    """Every value of one key, in file order. An exported variable of the same name replaces
    every line of the file (hooks pass env=False: they read the file only), once the file is
    known to be readable."""
    _pattern(name)
    if env and os.environ.get(name):
        _exists(path or config_path())
        return [_value(os.environ[name])]
    return [v for v in _assigned(name, path) if v]


def read_key(name: str, env: bool = True, path: Path = None):
    """The value of one key, or None. The last line wins, so a later empty line switches the key off."""
    _pattern(name)
    if env and os.environ.get(name):
        _exists(path or config_path())
        return _value(os.environ[name])
    values = _assigned(name, path)
    return (values[-1] or None) if values else None


def _rewrite(path: Path, change) -> object:
    """Read the config, let `change(lines)` return (new lines, result), and put the new file in
    place in one rename, under a lock, so two writers never lose each other's line and a kill
    never leaves half a file. A config that is a link keeps being one: its target is rewritten.
    Lines that do not change keep their bytes."""
    path = path or config_path()
    if path.is_symlink():
        _raw(path)  # a link that points nowhere is refused here
        path = path.resolve()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = os.open(path.parent, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        lines = _raw(path)
        new, result = change(lines)
        if new is None or new == lines:
            return result
        mode = stat.S_IMODE(os.stat(path).st_mode) if path.exists() else 0o600
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".env.")
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(b"".join(line + b"\n" for line in new))
                out.flush()
                os.fsync(out.fileno())
            os.chmod(tmp, mode)
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        return result
    finally:
        os.close(lock)


def write_key(name: str, value: str, add: bool = False, path: Path = None) -> Path:
    """Set one key in the config file and leave every other line as it is. With add=True the
    line is appended unless the same value is already there (for repeated keys); otherwise the
    key's lines are replaced by one."""
    pattern = _pattern(name)
    if any(c in value for c in "\n\r\0"):
        raise ValueError("a config value sits on one line")
    path = path or config_path()

    def change(lines):
        end = b"\r" if lines and all(line.endswith(b"\r") for line in lines) else b""
        new = f"{name}={value}".encode("utf-8") + end
        hits = [i for i, raw in enumerate(lines) if pattern.match(_text(raw))]
        if add:
            if any(_value(pattern.match(_text(lines[i])).group(1)) == _value(value) for i in hits):
                return None, path
            return lines + [new], path
        if not hits:
            return lines + [new], path
        first = lines[hits[0]]
        lead = b"\xef\xbb\xbf" if hits[0] == 0 and first.startswith(b"\xef\xbb\xbf") else b""
        if re.match(r"\s*export\s", _text(first)):  # a file that is also sourced by a shell keeps its export
            lead += b"export "
        return [lead + new if i == hits[0] else raw for i, raw in enumerate(lines) if i == hits[0] or i not in hits], path

    return _rewrite(path, change)


def remove_key(name: str, value: str = None, path: Path = None) -> int:
    """Drop a key's lines (only the ones holding `value` when given). Returns how many went."""
    pattern = _pattern(name)

    def change(lines):
        def goes(raw):
            m = pattern.match(_text(raw))
            return bool(m) and (value is None or _value(m.group(1)) == _value(value))
        kept = [raw for raw in lines if not goes(raw)]
        return kept, len(lines) - len(kept)

    return _rewrite(path, change)


# --- machine tag -------------------------------------------------------------------------

MACHINE_ID = "machine-id"  # <state folder>/machine-id: this machine's tag when the config sets no ATLAS_MACHINE


def machine_from_hostname(host: str = None) -> str:
    """The tag versions before the machine id made from the host name: its first label, lower
    case, anything odd as a dash. Records of this machine from then carry it, so the readers
    count it as this machine's (own_machines), and the feedback scrub blocks it."""
    host = (host if host is not None else socket.gethostname()) or ""
    tag = re.sub(r"[^a-z0-9_-]+", "-", host.split(".")[0].lower()).strip("-_")[:32].rstrip("-_")
    return tag or "machine"


def machine_id() -> str:
    """This machine's tag when the config sets no ATLAS_MACHINE: `machine-` and 8 random hex
    digits, made the first time it is needed and kept in <state folder>/machine-id. Random, so it
    says nothing about the machine or its owner; in the state folder, so a data folder that several
    machines share never shares it. Two processes that make it at once agree: each writes a file of
    its own and links it in place, and the one that finds a file there reads that one. A file that
    is not a regular file holding one tag is never replaced, and nothing falls back to the host
    name: the tools stop and the hook logs nothing."""
    path = state_dir() / MACHINE_ID
    for _ in range(2):
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)  # a named pipe there must not stall the hook
        except FileNotFoundError:
            try:
                path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                mine = path.with_name(f".{MACHINE_ID}.{os.getpid()}.{secrets.token_hex(4)}")
                fd = os.open(mine, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                try:
                    os.write(fd, f"machine-{secrets.token_hex(4)}\n".encode())
                finally:
                    os.close(fd)
                try:
                    os.link(mine, path)
                except FileExistsError:
                    pass  # another process made it first: its tag is the one
                finally:
                    os.unlink(mine)
            except OSError as exc:
                raise ConfigError(f"{path} could not be made: {exc.strerror}. Set ATLAS_MACHINE, or make the folder writable") from None
            continue
        except OSError as exc:
            raise ConfigError(f"{path}: {exc.strerror}") from None
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ConfigError(f"{path} is not a regular file: remove it (a new tag is made), or set ATLAS_MACHINE")
            tag = os.read(fd, 64).decode("ascii", "replace").strip()
        finally:
            os.close(fd)
        if not MACHINE.match(tag):
            raise ConfigError(f"{path} holds no machine tag: remove it (a new tag is made), or set ATLAS_MACHINE")
        return tag
    raise ConfigError(f"{path} could not be made")


def machine(env: bool = True, path: Path = None) -> str:
    """The tag every record and path of this machine carries: ATLAS_MACHINE, or the random one
    kept in the state folder (machine_id). It is a path segment, so a configured value that is not
    one is refused."""
    configured = read_key("ATLAS_MACHINE", env, path)
    if configured is None:
        return machine_id()
    if not MACHINE.match(configured):
        raise ConfigError(f"ATLAS_MACHINE={configured!r}: use lower-case letters, digits, - or _, at most 32, "
                          "starting with a letter or a digit")
    return configured


def own_machines(env: bool = True, path: Path = None) -> list:
    """Every tag this machine's records can carry, machine() first: with no ATLAS_MACHINE set, also
    the one made from the host name, which versions before the machine id wrote under. Readers
    use it; writers use machine()."""
    tags = [machine(env, path)]
    if read_key("ATLAS_MACHINE", env, path) is None and machine_from_hostname() not in tags:
        tags.append(machine_from_hostname())
    return tags


# --- plugin sources ----------------------------------------------------------------------

GIT_PLACE = ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
             "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX")


# How a pathspec is read: a shell that sets one of these makes a path the tool names match another file, or none.
GIT_PATHSPEC = ("GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS")


def git_env() -> dict:
    """The environment for a git call about a folder: without the variables that point git at
    another repository (they are set inside a git hook, for one) or change how a path is
    matched, with git told never to fetch a missing object from a remote (a partial clone would,
    on a read), and with replacement refs off, so git reads the objects it would send."""
    env = {k: v for k, v in os.environ.items() if k not in GIT_PLACE + GIT_PATHSPEC}
    env.update(GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1")
    return env


def _git(folder: Path, *args: str):
    try:
        out = subprocess.run(["git", "--no-optional-locks", "-C", str(folder), *args], capture_output=True, text=True,
                             timeout=20, env=git_env())  # a question never rewrites the checkout's index
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


def main_checkout(folder: Path) -> Path:
    """The main checkout a folder belongs to: a linked worktree is replaced by the checkout
    that owns it, because loop data never lives in a worktree. A folder outside git is itself."""
    top = _git(folder, "rev-parse", "--show-toplevel")
    if not top:
        return folder
    common = _git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir")
    if common and Path(common).name == ".git":
        return Path(common).parent
    return Path(top)


def repos(env: bool = True, path: Path = None) -> list:
    """The configured source checkouts that exist, each as its main checkout, in config order."""
    seen, found = set(), []
    for value in read_keys("ATLAS_COMPOUND_REPO", env, path):
        folder = Path(value).expanduser()
        if not folder.is_dir():
            continue
        root = main_checkout(folder.resolve())
        if root not in seen:
            seen.add(root)
            found.append(root)
    return found


def _json(path: Path):
    """(data, state) of a JSON file: state is "ok", "missing" or "invalid"."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None, "missing"
    except (OSError, ValueError):
        return None, "invalid"
    return (data, "ok") if isinstance(data, dict) else (None, "invalid")


def catalog(repo: Path) -> dict:
    """The plugins a checkout holds: {name: source folder}. A marketplace lists them in
    .claude-plugin/marketplace.json (only sources that are existing folders of this checkout
    count); a repository that is one plugin has .claude-plugin/plugin.json at its root."""
    found = {}
    repo = repo.resolve()
    data, _ = _json(repo / ".claude-plugin" / "marketplace.json")
    if data:
        meta = data.get("metadata")
        root = meta.get("pluginRoot") if isinstance(meta, dict) else None
        entries = data.get("plugins")
        for entry in entries if isinstance(entries, list) else []:
            name, source = (entry.get("name"), entry.get("source")) if isinstance(entry, dict) else (None, None)
            if not isinstance(name, str) or not isinstance(source, str) or not PLUGIN.match(name):
                continue
            folder = (repo / (root if isinstance(root, str) else "") / source).resolve()
            if (folder == repo or repo in folder.parents) and folder.is_dir():
                found.setdefault(name, folder)
    data, _ = _json(repo / ".claude-plugin" / "plugin.json")
    if data and isinstance(data.get("name"), str) and PLUGIN.match(data["name"]):
        found.setdefault(data["name"], repo)
    return found


def catalog_state(repo: Path) -> str:
    """"ok", "missing" or "invalid": whether the checkout has a catalog that can be read."""
    states = [_json(repo / ".claude-plugin" / name)[1] for name in ("marketplace.json", "plugin.json")]
    return "invalid" if "invalid" in states else "ok" if "ok" in states else "missing"


def plugins(env: bool = True, path: Path = None) -> dict:
    """Every plugin of every configured checkout: {name: (source folder, repo root)}. The first
    checkout that lists a name wins."""
    found = {}
    for repo in repos(env, path):
        for name, folder in catalog(repo).items():
            found.setdefault(name, (folder, repo))
    return found


def plugin_source(name: str, env: bool = True, path: Path = None):
    """(source folder, repo root) of a plugin, or None when no configured checkout lists it."""
    return plugins(env, path).get(name)


def plugin_matches(name: str, env: bool = True, path: Path = None) -> list:
    """Every (source folder, repo root) that lists a plugin name, in config order. More than one
    means the name is ambiguous (a repository and its fork, say): a tool that sends something
    out asks which one instead of taking the first."""
    return [(found[name], repo) for repo in repos(env, path) for found in (catalog(repo),) if name in found]


GITHUB_HOST = re.compile(r"(?:ssh\.)?github\.com\Z", re.I)
GITHUB_ALIAS = re.compile(r"github\.com-[A-Za-z0-9_-]+\Z", re.I)  # github.com-work: an ssh alias, as GitHub's docs name them
SLUG = r"([A-Za-z0-9][A-Za-z0-9._-]*)/([A-Za-z0-9._-]+?)(?:\.git)?/?"


def github_slug(url: str):
    """owner/name from a github.com remote URL, or None. Only the two names are returned: never
    a credential, a port or a query. Another host, GitHub Enterprise included, is not GitHub here.
    The folder a checkout is routed by is the one the config names: a linked worktree of an
    ordinary repository goes to its main checkout, a worktree of a bare repository stays itself.
    An ssh alias (`github.com-work`) names the repository here; where it really leads is the
    ssh configuration's business, so the feedback tool's push asks `ssh -G` before it sends."""
    url = url.strip()
    m = re.fullmatch(r"([a-z][a-z0-9+.-]*)://(?:[^/@\s]*@)?([^/:@\s]+)(?::\d+)?/" + SLUG, url)     # scheme://[user@]host[:port]/owner/name
    if m:
        scheme, host, owner, name = m.groups()
    else:
        m = re.fullmatch(r"(?:[^/@:\s]+@)?([^/:@\s]+):" + SLUG, url)                               # [user@]host:owner/name
        if not m:
            return None
        scheme, (host, owner, name) = "ssh", m.groups()
    if GITHUB_HOST.match(host) or (scheme == "ssh" and GITHUB_ALIAS.match(host)):
        return f"{owner}/{name}"
    return None


def github_repo(repo: Path, remote: str = "origin"):
    """owner/name of a checkout's GitHub remote, or None. It comes from the url the remote's
    configuration names, as written: no url rewrite rule (insteadOf) applied. A tool that sends
    something checks that git's effective addresses name the same repository."""
    return github_slug(_git(repo, "config", "--get", f"remote.{remote}.url") or "")


# --- folders the loop writes to ------------------------------------------------------------

def inside_checkout(folder: Path) -> bool:
    """Whether a folder, or the first parent of it that exists, sits in a git work tree. Found by
    looking for a .git entry, so the answer does not depend on git answering."""
    folder = folder.absolute()
    return any((parent / ".git").exists() for parent in (folder, *folder.parents))


# A folder that holds one of these is a plugin folder (Claude Code, Grok, Codex, Antigravity):
# installing it, from a local-folder marketplace too, copies the whole folder, ignored files included.
PLUGIN_MANIFESTS = (".claude-plugin/plugin.json", ".codex-plugin/plugin.json", ".antigravity-plugin")


def plugin_folder_of(folder: Path):
    """The plugin folder at or above `folder`, or None. `folder` is taken as it really is, every link followed."""
    real = Path(os.path.realpath(folder))
    return next((p for p in (real, *real.parents) if any((p / m).exists() for m in PLUGIN_MANIFESTS)), None)


def ensure_ignored(folder: Path) -> None:
    """Make sure neither git nor a plugin install ever takes `folder`. Every check is made on the
    folder as it really is, every link on the way followed: a link outside a checkout can lead into
    one. A folder in a plugin folder is refused whatever git ignores, because an install copies
    the plugin folder whole. Outside a checkout there is nothing more to check. Inside one, refuse
    the folder when no ignore rule (a .gitignore, the checkout's own .git/info/exclude, the user's
    global rules) covers it, when git tracks files under it, or when git does not answer. It never
    writes a rule itself."""
    folder = Path(os.path.realpath(folder))
    plugin = plugin_folder_of(folder)
    if plugin is not None:
        raise ConfigError(f"{folder} is inside the plugin folder {plugin}: installing that plugin would copy it. "
                          "Use a folder outside every plugin")
    if not inside_checkout(folder):
        return
    start = folder
    while not start.is_dir() and start != start.parent:  # a folder still to be made: ask from the first one that exists
        start = start.parent
    top = _git(start, "rev-parse", "--show-toplevel")
    if not top:
        raise ConfigError(f"{folder} is inside a git checkout and git did not answer for it; not writing there")
    for source in catalog(Path(top)).values():  # a plugin the catalog lists needs no manifest of its own
        if folder == source or source in folder.parents:
            raise ConfigError(f"{folder} is inside the plugin folder {source}, which the catalog of {top} lists: installing "
                              "that plugin would copy it. Use a folder outside every plugin")

    name = uuid.uuid4().hex  # a file name no rule was written for: only a rule that covers the folder matches it
    # The bare name, and one with each extension the tools write: a rule that ignores everything
    # but re-includes `*.jsonl`, say, would let those files be committed.
    probes = [str(folder / (name + ext)) for ext in ("", ".md", ".json", ".jsonl", ".log")]

    def ignored() -> bool:
        probe = subprocess.run(["git", "--no-optional-locks", "-C", top, "check-ignore", "--", *probes],
                               capture_output=True, text=True, timeout=20, env=git_env())
        return probe.returncode == 0 and len(set(probe.stdout.splitlines())) == len(probes)

    if not ignored():
        raise ConfigError(f"{folder} is inside a git checkout and git does not ignore it; add a rule for it to "
                          "that checkout's .gitignore or .git/info/exclude, or use a folder outside the checkout")
    if folder.is_dir():
        tracked = _git(Path(top), "ls-files", "--", str(folder))
        if tracked is None:
            raise ConfigError(f"git could not say whether it tracks files under {folder}; not writing there")
        if tracked:
            raise ConfigError(f"{folder} holds files that git tracks; move them out or untrack them first")


def _segment(part: str) -> str:
    if not isinstance(part, str) or part in ("", ".", "..") or any(c in part for c in "/\\\0"):
        raise ValueError(f"not one folder name: {part!r}")
    return part


def state_dir() -> Path:
    """${XDG_STATE_HOME:-~/.local/state}/atlas/compound; a relative XDG_STATE_HOME is ignored, as the
    XDG spec says (it would follow whatever folder a tool or the hook runs in)."""
    state = os.environ.get("XDG_STATE_HOME")
    return Path(state if state and state.startswith("/") else Path.home() / ".local" / "state") / "atlas" / "compound"


WHOLE_CHECKOUT = "_repo"  # the plugin folder of data about a whole checkout: no plugin name starts with `_`
# The one line of <checkout root>/.compound/.local/.gitignore. Inside the private folder itself, so
# it needs no commit and goes nowhere: `git stash -u` and a branch switch leave it (an ignored file),
# and it keeps every file beside it, itself included, out of `git add -A`.
LOCAL_IGNORE = "*\n"


def private_base(repo: Path, env: bool = True, path: Path = None) -> Path:
    """The folder that holds the private data of a checkout's plugins (feedback entries, eval runs):
    <checkout root>/.compound/.local/, which its own .gitignore (one line, `*`, seal_local) keeps out
    of git. It lives with the code and outlives a plugin update, and is never copied: an install
    copies a plugin folder, never the checkout root (checked with Claude Code 2.1.337; not for the
    other agents). The state folder instead,
    <state folder>/repos/<folder name>-<8 hex digits of its path>/, when the checkout root is itself
    a plugin folder (a repository that is one plugin: an install would copy .compound/.local/ with
    it), or when no ATLAS_COMPOUND_REPO line names the checkout. `repo` is the main checkout."""
    root = Path(os.path.abspath(repo))
    configured = root.resolve() in {r.resolve() for r in repos(env, path)}
    if configured and root.resolve() not in {f.resolve() for f in catalog(root).values()}:
        return root / ".compound" / ".local"
    tag = hashlib.sha256(os.fsencode(root.resolve())).hexdigest()[:8]
    return state_dir() / "repos" / f"{_segment(root.name)}-{tag}"


def private_bases(repo: Path, env: bool = True, path: Path = None) -> list:
    """Every folder that may hold a checkout's private data, private_base() first. The other one
    (the state folder, or .compound/.local/) holds what was saved while no ATLAS_COMPOUND_REPO line
    named the checkout: a reader looks in each one that exists, so an entry saved before setup
    configured the checkout still shows. Never .compound/.local/ of a checkout whose root is a
    plugin folder."""
    root = Path(os.path.abspath(repo))
    first = private_base(repo, env, path)
    tag = hashlib.sha256(os.fsencode(root.resolve())).hexdigest()[:8]
    others = [state_dir() / "repos" / f"{_segment(root.name)}-{tag}"]
    if root.resolve() not in {f.resolve() for f in catalog(root).values()}:
        others.append(root / ".compound" / ".local")
    return [first] + [b for b in others if b != first and b.is_dir() and not b.is_symlink()]


def private_dirs(repo: Path, plugin, *parts: str, env: bool = True, path: Path = None) -> list:
    """private_dir(..., create=False) in each of private_bases(): the folders a reader looks in."""
    if plugin is not None and not (isinstance(plugin, str) and PLUGIN.match(plugin)):
        raise ValueError(f"not a plugin name: {plugin!r}")
    steps = [plugin or WHOLE_CHECKOUT, *(_segment(p) for p in parts)]
    return [base.joinpath(*steps) for base in private_bases(repo, env, path)]


def eval_roots(env: bool = True, path: Path = None) -> list:
    """Every folder that holds eval runs, as (plugin name or None, folder): the one list that the
    eval writer's folders all sit in, that analytics reads and that a resume by run id searches.
    Each configured checkout's plugins (private_dirs: the folder in use and the one from before
    the checkout was configured), <state folder>/repos/<checkout>/<plugin>/evals for any checkout
    (the runs of a --repo no ATLAS_COMPOUND_REPO line names), and <data folder>/evals, whose runs
    sit one folder deeper, under the plugin's name (plugin None). Never through a link."""
    found = {}
    for root in repos(env, path):
        for plugin in sorted(catalog(root)):
            for folder in private_dirs(root, plugin, "evals", env=env, path=path):
                found.setdefault(folder, plugin)
    held = state_dir() / "repos"
    if held.is_dir() and not held.is_symlink():
        for base in sorted(held.iterdir()):
            if base.is_dir() and not base.is_symlink():
                for plugin in sorted(base.iterdir()):
                    folder = plugin / "evals"
                    if PLUGIN.match(plugin.name) and not plugin.is_symlink() and folder.is_dir() and not folder.is_symlink():
                        found.setdefault(folder, plugin.name)
    found.setdefault(data_dir(env, path, create=False) / "evals", None)
    return [(plugin, folder) for folder, plugin in found.items()]


def private_dir(repo: Path, plugin, *parts: str, create: bool = True) -> Path:
    """<private base>/<plugin>/<parts...>: the one folder that holds what the loop produces for a
    plugin (feedback entries, eval runs), private_base() above. `plugin` is the plugin's name, or
    None for data about the whole checkout. Private (mode 700) from .local (or the state folder)
    down, never through a link, and refused when git could commit it. Each part is one folder name."""
    if plugin is not None and not (isinstance(plugin, str) and PLUGIN.match(plugin)):
        raise ValueError(f"not a plugin name: {plugin!r}")
    base = private_base(repo)
    steps = [plugin or WHOLE_CHECKOUT, *(_segment(p) for p in parts)]
    folder = base.joinpath(*steps)
    if create:
        in_checkout = base.name == ".local" and base.parent.name == ".compound"
        top = base.parent if in_checkout else base.parent.parent  # .compound/, or the state folder
        for step in (top, base) if in_checkout else (top,):
            if step.is_symlink():
                raise ConfigError(f"{step} is a link; not writing through it")
        if in_checkout:
            seal_local(base)  # its own .gitignore first: then git ignores the folder, committed rule or not
        ensure_ignored(base)
        if not in_checkout:
            top.mkdir(mode=0o700, parents=True, exist_ok=True)
            if top.joinpath("repos").is_symlink():
                raise ConfigError(f"{top / 'repos'} is a link; not writing through it")
            top.joinpath("repos").mkdir(mode=0o700, exist_ok=True)
        step = base
        for part in [None, *steps]:  # a link on the way could lead anywhere: refuse before anything is made
            step = step / part if part else step
            if step.is_symlink():
                raise ConfigError(f"{step} is a link; not writing through it")
            if not step.is_dir():
                step.mkdir(mode=0o700)
    return folder


def seal_local(base: Path) -> str:
    """Make <checkout root>/.compound/.local/ (mode 700) with its own .gitignore, one line, `*`, never
    through a link. Nothing to commit: the rule sits in the folder it hides. An existing .gitignore
    is kept as it is; ensure_ignored() then says whether git still ignores the folder. Returns
    "created" or "present" for the .gitignore."""
    ignore = base / ".gitignore"
    for step in (base.parent, base, ignore):
        if step.is_symlink():
            raise ConfigError(f"{step} is a link; not writing through it")
    base.parent.mkdir(exist_ok=True)
    if not base.is_dir():
        base.mkdir(mode=0o700)
    try:
        fd = os.open(ignore, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    except FileExistsError:
        return "present"
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write(LOCAL_IGNORE)
    return "created"


def prepare_local(repo: Path) -> str:
    """seal_local() for a checkout's root: <repo>/.compound/.local/ and its .gitignore. Returns
    "created" or "present"."""
    return seal_local(Path(repo) / ".compound" / ".local")


def prepare_compound(source: Path) -> str:
    """Make <plugin source>/.compound/ with its README, the committed part of a plugin in the loop,
    for the user to commit. An existing README is kept. Returns "created" or "present"."""
    folder = source / ".compound"
    readme = folder / "README.md"
    for path in (folder, readme):
        if path.is_symlink():
            raise ConfigError(f"{path} is a link; not writing through it")
    if readme.exists():
        return "present"
    template = Path(__file__).resolve().parents[1] / "templates" / "compound-readme.md"
    folder.mkdir(exist_ok=True)
    with readme.open("x", encoding="utf-8") as out:
        out.write(template.read_text(encoding="utf-8"))
    return "created"


def log_root(env: bool = True, path: Path = None) -> Path:
    """Where the log hook writes: ATLAS_COMPOUND_DATA when set, else the state folder. It never looks
    for a checkout, so the hook starts no git: setup pins the key when it turns the log on, and
    checks then that git would not commit the folder."""
    configured = read_key("ATLAS_COMPOUND_DATA", env, path)
    if not configured:
        return state_dir()
    folder = Path(configured).expanduser()
    if not folder.is_absolute():
        raise ConfigError(f"ATLAS_COMPOUND_DATA={configured!r}: use an absolute path")
    return folder


def data_source(env: bool = True, path: Path = None) -> tuple:
    """(folder, where it comes from) for the data that belongs to no single plugin."""
    if read_key("ATLAS_COMPOUND_DATA", env, path):
        return log_root(env, path), "ATLAS_COMPOUND_DATA"
    return state_dir(), "state folder"


def data_dir(env: bool = True, path: Path = None, create: bool = True) -> Path:
    """Where compound keeps the data that belongs to no single plugin (the session log, eval runs
    of a plugin no configured checkout lists): ATLAS_COMPOUND_DATA when set, else
    ${XDG_STATE_HOME:-~/.local/state}/atlas/compound, where the log hook writes too.
    With create, the folder is made, and git must not be able to commit it."""
    folder, _ = data_source(env, path)
    if create:
        ensure_ignored(folder)
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def _settings_bytes(settings: Path):
    """A settings file's bytes, or None when there is none."""
    try:
        return settings.read_bytes()
    except FileNotFoundError:
        return None


OUR_STATUS_LINE = re.compile(r'"[^"]*/atlas-compound/(?:[^"/]+/)?scripts/statusline\.sh"')


def status_line(on: bool, agent: str = "claude") -> str:
    """Set or remove `statusLine` in Claude Code's user settings (${CLAUDE_CONFIG_DIR:-~/.claude}/
    settings.json) or, for `antigravity`, in Antigravity's CLI settings (~/.gemini/antigravity-cli/
    settings.json, where the object also carries `enabled`), and nothing else in that file. Another
    status line is never replaced or removed: only one of this plugin's, from any installed copy.
    Returns what was done."""
    if agent == "antigravity":
        settings = Path.home() / ".gemini" / "antigravity-cli" / "settings.json"
    else:
        settings = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "settings.json"
    if settings.is_symlink():
        settings = settings.resolve(strict=True)
    try:
        before = _settings_bytes(settings)
        data = json.loads(before.decode("utf-8")) if before is not None else {}
    except (OSError, ValueError) as exc:
        raise ConfigError(f"{settings} cannot be read as JSON ({exc}); not changing it")
    if not isinstance(data, dict):
        raise ConfigError(f"{settings} does not hold a JSON object; not changing it")
    current = data.get("statusLine")
    ours = isinstance(current, dict) and isinstance(current.get("command"), str) and OUR_STATUS_LINE.fullmatch(current["command"])
    if current is not None and not ours:
        raise ConfigError(f"{settings} already has another status line; not replacing it. Remove it there first if you want this one")
    script = Path(__file__).resolve().parents[3] / "scripts" / "statusline.sh"
    wanted = {"type": "command", "command": f'"{script}"'} if on else None
    if on and agent == "antigravity":
        wanted["enabled"] = True
    if on and not (script.is_file() and OUR_STATUS_LINE.fullmatch(wanted["command"])):
        raise ConfigError(f"No status line script at {script}: it comes with the atlas-compound plugin, not with its skills alone")
    if current == wanted or (not on and current is None):
        return f"unchanged: {settings}"
    if on:
        data["statusLine"] = wanted
    else:
        del data["statusLine"]
    settings.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    mode = stat.S_IMODE(os.stat(settings).st_mode) if settings.exists() else 0o600
    fd, tmp = tempfile.mkstemp(dir=settings.parent, prefix=".settings.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        os.chmod(tmp, mode)
        # The agent writes this file too (a model or a permission changed in a session): a change
        # made since it was read would be lost by the rename, so it is read again first.
        if _settings_bytes(settings) != before:
            raise ConfigError(f"{settings} changed while setup was writing it (the agent or another program saved it): "
                              "nothing was changed. Run the same command again")
        os.replace(tmp, settings)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return f"{'set' if on else 'removed'}: {settings}"


def safe_name(text: str, limit: int = 64) -> str:
    """A string made safe as one file name."""
    return re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-.")[:limit] or "x"


# --- the interpreter of the tools and the log hook ----------------------------------------

PYTHON_VERSION = "3.13"  # the one version the tools and the log hook are tested on (the native hook matches it byte for byte)
# What makes uv look for an interpreter somewhere else: a working folder's environment, a config
# file, a preference. The interpreter setup records must not depend on the shell it runs in.
UV_PLACE = ("VIRTUAL_ENV", "CONDA_PREFIX", "UV_PYTHON", "UV_PYTHON_PREFERENCE", "UV_PYTHON_INSTALL_DIR",
            "UV_PYTHON_SEARCH_PATH", "UV_MANAGED_PYTHON", "UV_NO_MANAGED_PYTHON", "UV_CONFIG_FILE", "UV_ENV_FILE",
            "UV_WORKING_DIR", "UV_WORKING_DIRECTORY", "UV_PROJECT", "UV_PROJECT_ENVIRONMENT")


def _plain_env() -> dict:
    env = {k: v for k, v in os.environ.items() if k not in UV_PLACE and not k.startswith("PYTHON")}
    env["UV_PYTHON_DOWNLOADS"] = "never"  # finding one never fetches one
    return env


def python_problem(value: str):
    """Why `value` cannot be ATLAS_COMPOUND_PYTHON, or None: an absolute path to a regular,
    executable file (links followed) that runs, from /, as Python 3.13."""
    if not value.startswith("/"):
        return "use an absolute path"
    real = os.path.realpath(value)
    try:
        info = os.stat(real)
    except OSError:
        return "there is no such file"
    if not stat.S_ISREG(info.st_mode) or not os.access(real, os.X_OK):
        return "it is not an executable file"
    try:
        out = subprocess.run([value, "-I", "-S", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], cwd="/",
                             env=_plain_env(), capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError) as exc:
        return f"it does not run ({exc.__class__.__name__})"
    version = out.stdout.strip() if out.returncode == 0 else ""
    return None if version == PYTHON_VERSION else f"it is not Python {PYTHON_VERSION} (it says {version[:20] or 'nothing'})"


def find_python() -> str:
    """The uv-managed Python 3.13, as uv's own finder names it, asked from / with no config, no
    environment and no preference of the shell: what setup records as ATLAS_COMPOUND_PYTHON."""
    uv = shutil.which("uv")
    if not uv:
        raise ConfigError("NO UV: install uv (https://docs.astral.sh/uv/), then run this again")
    try:
        out = subprocess.run([uv, "python", "find", "--no-config", "--managed-python", PYTHON_VERSION], cwd="/",
                             env=_plain_env(), capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ConfigError(f"uv did not answer ({exc.__class__.__name__})") from None
    found = out.stdout.strip() if out.returncode == 0 else ""
    if not found:
        raise ConfigError(f"NO PYTHON {PYTHON_VERSION}: run `uv python install {PYTHON_VERSION}`, then run this again")
    problem = python_problem(found)
    if problem:
        raise ConfigError(f"{found}: {problem}")
    return found


# --- command line --------------------------------------------------------------------------

def show() -> dict:
    """What the config file says, never what a shell exports: setup confirms its writes with it."""
    cfg = config_path()
    data, data_from = data_source(env=False)
    interpreter = read_key("ATLAS_COMPOUND_PYTHON", env=False)
    info = {"config": str(cfg), "config_exists": cfg.is_file(), "machine": machine(env=False),
            "machine_from": "ATLAS_MACHINE" if read_key("ATLAS_MACHINE", env=False) else MACHINE_ID,
            "log": read_key("ATLAS_COMPOUND_LOG", env=False) == "1",
            "data": str(data), "data_from": data_from,
            "python": interpreter, "python_problem": python_problem(interpreter) if interpreter else None,
            "cases": read_key("ATLAS_COMPOUND_CASES", env=False), "scrub": read_key("ATLAS_COMPOUND_SCRUB", env=False),
            "repos": [], "missing_repos": []}
    for value in read_keys("ATLAS_COMPOUND_REPO", env=False):
        if not Path(value).expanduser().is_dir():
            info["missing_repos"].append(value)
    for repo in repos(env=False):
        info["repos"].append({"path": str(repo), "github": github_repo(repo), "catalog": catalog_state(repo),
                              "plugins": {n: str(p) for n, p in sorted(catalog(repo).items())}})
    return info


def copies() -> dict:
    """The agents that have two or more enabled copies of atlas-compound, each copy with its version
    and its folder (scripts/log_copies.py: every copy an agent runs logs; Claude Code runs one
    copy's hooks per plugin name, Codex and Antigravity run each copy's). Skills installed alone
    have no hook, and nothing to compare."""
    plugin = Path(__file__).resolve().parents[3]
    if not (plugin / "scripts" / "log_copies.py").is_file():
        return {"copies": {}, "warning": None}
    sys.path.insert(0, str(plugin / "scripts"))
    import log_copies as lc
    found, unsure = {}, False
    for agent in ("claude", "codex", "antigravity"):
        try:
            listed = list(dict.fromkeys(lc.READERS[agent]({"cwd": os.getcwd()})))
        except Exception:  # a record that cannot be read: no copy listed
            listed = []
        if agent == "antigravity" and len(listed) >= 2:
            states = agy_enabled()
            if states is None:
                unsure = True  # every copy on disk is listed
            else:  # a copy agy does not list is counted as on
                listed = [(version, path) for version, path in listed if states.get(path, True)]
        if len(listed) >= 2:
            found[agent] = [{"version": version, "path": path} for version, path in listed]
    warning = None
    if found:
        twice = sorted(a for a in found if a != "claude")
        warning = (f"{' and '.join(sorted(found))} {'has' if len(found) == 1 else 'have'} more than one enabled copy of atlas-compound: "
                   + ("Claude Code runs the hooks of one of them, picked by load order and not by version, so each event is logged once, "
                      "by a copy that may be the older one. " if "claude" in found else "")
                   + (f"In {' and '.join(twice)} every copy logs, so each event is logged twice. " if twice else "")
                   + ("`agy plugin list --json` did not answer, so the Antigravity copies listed may include one that is switched off. "
                      if unsure and "antigravity" in found else "")
                   + "Switch off or uninstall the copies you do not use")
    return {"copies": found, "warning": warning}


def agy_enabled():
    """{real path: on or off} of the plugins `agy plugin list --json` lists (a list of objects with
    `name`, `enabled`, `version`, `source` and `path`: antigravity.google/docs/plugins, checked
    2026-12-06), or None when agy is not installed or gives no such list."""
    agy = shutil.which("agy")
    if not agy:
        return None
    try:
        done = subprocess.run([agy, "plugin", "list", "--json"], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
        listed = json.loads(done.stdout) if done.returncode == 0 else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    if not isinstance(listed, list):
        return None
    return {os.path.realpath(item["path"]): item["enabled"] for item in listed
            if isinstance(item, dict) and isinstance(item.get("path"), str) and isinstance(item.get("enabled"), bool)}


REPEATED = ("ATLAS_COMPOUND_REPO",)  # one line per value: `set ... --add` adds one, `unset KEY VALUE` removes one


def check_destination(folder: Path) -> None:
    """Refuse a folder the log may not go to: one inside a plugin folder, or one git could commit,
    with its logs/ folder and the session files below it. The hook starts no git, so this is
    checked when the config changes."""
    ensure_ignored(folder)
    ensure_ignored(folder / "logs")  # a rule may ignore the folder and let its logs/ through
    # or let the session files through: probe where the hook writes them, logs/<machine>/<YYYY-MM>/
    ensure_ignored(folder / "logs" / machine(env=False) / time.strftime("%Y-%m", time.gmtime()))


def check_change(name: str, after: list, pinned: bool = False) -> None:
    """Before a `set` or an `unset` of ATLAS_COMPOUND_DATA or ATLAS_COMPOUND_LOG: refuse it when the
    log would then be on with no data folder pinned (the hook would follow whatever state folder
    the agent's environment names), or over a folder check_destination() refuses (the one being
    pinned, or an earlier line that an unset brings back). `after` is every value the key would
    have, in file order; `pinned` checks a data folder being set, log on or off."""
    if name not in ("ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG"):
        return
    values = {key: _assigned(key, None) for key in ("ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG")}
    values[name] = after
    data, log = ((values[key][-1] or None) if values[key] else None for key in ("ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG"))
    if data is not None and not Path(data).is_absolute():
        raise ConfigError(f"ATLAS_COMPOUND_DATA={data!r}: use an absolute path")
    if log == "1" and data is None:
        raise ConfigError("With the log on, the data folder stays pinned: " + (
            "pin it first (`set ATLAS_COMPOUND_DATA <folder>`), then turn the log on" if name == "ATLAS_COMPOUND_LOG" else
            "turn the log off first (`unset ATLAS_COMPOUND_LOG`), or pin another folder with `set`") + ". Nothing was changed")
    if log == "1" or (pinned and data):
        try:
            check_destination(Path(data))
        except ConfigError as exc:
            raise ConfigError(f"{exc}. Nothing was changed" + ("" if pinned else
                              ": with the log on, the log would go there. Pin another folder first, or turn the log off")) from None


def main(argv: list) -> int:
    try:
        if argv[:1] == ["show"] and len(argv) == 1:
            print(json.dumps(show(), indent=2))
        elif argv[:1] == ["get"] and len(argv) == 2:
            print("\n".join(read_keys(argv[1])))
        elif argv[:1] == ["set"] and len(argv) in (3, 4) and argv[3:] in ([], ["--add"]):
            name, value, add = argv[1], argv[2], bool(argv[3:])
            if name in REPEATED and not add:
                raise ConfigError(f"{name} holds one line per checkout, and `set` would replace them all: add one with "
                                  f"`set {name} <path> --add`, remove one with `unset {name} <path>`")
            if name == "ATLAS_MACHINE" and not MACHINE.match(value):
                raise ConfigError("ATLAS_MACHINE: use lower-case letters, digits, - or _, at most 32")
            if name == "ATLAS_COMPOUND_DATA" and not Path(value).expanduser().is_absolute():
                raise ConfigError("ATLAS_COMPOUND_DATA: use an absolute path")
            if name == "ATLAS_COMPOUND_PYTHON" and python_problem(value):
                raise ConfigError(f"ATLAS_COMPOUND_PYTHON={value}: {python_problem(value)}")
            current = _assigned(name, None) if KEY.match(name) else []
            after = (current if _value(value) in current else current + [_value(value)]) if add else [_value(value)]
            check_change(name, after, pinned=name == "ATLAS_COMPOUND_DATA")
            print(write_key(name, value, add=add))
        elif argv[:1] == ["statusline"] and argv[1:2] in (["on"], ["off"]) and argv[2:] in ([], ["antigravity"]):
            print(status_line(argv[1] == "on", "antigravity" if argv[2:] else "claude"))
        elif argv == ["copies"]:
            print(json.dumps(copies(), indent=2))
        elif argv[:1] == ["unset"] and len(argv) in (2, 3):
            name, value = argv[1], argv[2] if len(argv) == 3 else None
            current = _assigned(name, None) if KEY.match(name) else []
            check_change(name, [v for v in current if value is not None and v != _value(value)])
            print(remove_key(name, value))
        elif argv == ["find-python"]:
            print(find_python())
        else:
            print(__doc__.strip().split("\n\n")[1], file=sys.stderr)
            return 2
    except (ConfigError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
