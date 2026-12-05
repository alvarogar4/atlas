"""Settings shared by every atlas-compound tool.

One place for: the Atlas config file (read one key at a time, never whole), the machine tag,
the plugin source checkouts and what they hold, and the folders the loop writes to.

    uv run --no-project --quiet python -I compound_config.py show      what this machine resolves to
    uv run --no-project --quiet python -I compound_config.py get KEY   one key (every line of a repeated key)
    uv run --no-project --quiet python -I compound_config.py set KEY VALUE [--add]

Config keys (in ${ATLAS_CONFIG:-~/.config/atlas/.env}, plain `KEY=value` lines):
    ATLAS_COMPOUND_REPO   a plugin source checkout; repeat the line, one per checkout
    ATLAS_MACHINE         the tag of this machine in every record and path
    ATLAS_COMPOUND_LOG    1 turns the session and tool-call log on
    ATLAS_COMPOUND_DATA   where compound keeps its own data (default: see data_dir)
    ATLAS_COMPOUND_CASES  a folder of private eval case files
    ATLAS_COMPOUND_SCRUB  a private file of words that must never reach an issue or a PR

Nothing here talks to the network. Standard library only, Python 3.11 or later.
"""
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True

KEY = re.compile(r"[A-Z][A-Z0-9_]*\Z")
MACHINE = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}\Z")
LOCAL = ".local"


class ConfigError(Exception):
    """The config file is there but cannot be used, or a value in it is not valid."""


def config_path() -> Path:
    return Path(os.environ.get("ATLAS_CONFIG") or Path.home() / ".config" / "atlas" / ".env").expanduser()


def _lines(path: Path) -> list:
    """The file's lines, or [] when there is no file. A file that exists and cannot be read is
    an error: nobody knows what it says, so nothing may fall back to a default."""
    if path.is_dir():
        raise ConfigError(f"CONFIG NOT READABLE: {path} is a folder")
    try:
        return path.read_text(encoding="utf-8", errors="replace").splitlines()
    except FileNotFoundError:
        return []
    except OSError as exc:
        raise ConfigError(f"CONFIG NOT READABLE: {path}: {exc.strerror}") from exc


def _value(raw: str) -> str:
    """A value as written, without the quotes around it; a leading ~/ is the home folder."""
    v = raw.strip().replace("\r", "")
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    if v == "~" or v.startswith("~/"):
        v = str(Path.home()) + v[1:]
    return v


def read_keys(name: str, env: bool = True, path: Path = None) -> list:
    """Every value of one key, in file order. An exported variable of the same name replaces
    every line of the file (hooks pass env=False: they read the file only)."""
    if not KEY.match(name):
        raise ValueError(f"not a config key: {name!r}")
    if env and os.environ.get(name):
        return [_value(os.environ[name])]
    pattern = re.compile(r"\s*(?:export\s+)?" + re.escape(name) + r"\s*=(.*)")
    found = []
    for line in _lines(path or config_path()):
        m = pattern.match(line)
        if m:
            found.append(_value(m.group(1)))
    return [v for v in found if v]


def read_key(name: str, env: bool = True, path: Path = None):
    """The value of one key (the last line wins), or None."""
    values = read_keys(name, env, path)
    return values[-1] if values else None


def write_key(name: str, value: str, add: bool = False, path: Path = None) -> Path:
    """Set one key in the config file and leave every other line as it is. With add=True the
    line is appended unless the same value is already there (for repeated keys); otherwise the
    key's lines are replaced by one. The file is written whole and renamed into place."""
    if not KEY.match(name):
        raise ValueError(f"not a config key: {name!r}")
    if "\n" in value or "\r" in value:
        raise ValueError("a config value sits on one line")
    path = path or config_path()
    lines = _lines(path)
    pattern = re.compile(r"\s*(?:export\s+)?" + re.escape(name) + r"\s*=(.*)")
    new = f"{name}={value}"
    if add:
        if any(pattern.match(line) and _value(pattern.match(line).group(1)) == _value(value) for line in lines):
            return path
        lines.append(new)
    else:
        kept, placed = [], False
        for line in lines:
            if pattern.match(line):
                if not placed:
                    kept.append(new)
                    placed = True
            else:
                kept.append(line)
        if not placed:
            kept.append(new)
        lines = kept
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o600
    with tempfile.NamedTemporaryFile("w", dir=path.parent, prefix=".env.", delete=False, encoding="utf-8") as tmp:
        try:
            tmp.write("\n".join(lines) + "\n")
            tmp.flush()
            os.fsync(tmp.fileno())
            os.chmod(tmp.name, mode)
            os.replace(tmp.name, path)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)
    return path


def remove_key(name: str, value: str = None, path: Path = None) -> int:
    """Drop a key's lines (only the ones holding `value` when given). Returns how many went."""
    path = path or config_path()
    lines = _lines(path)
    pattern = re.compile(r"\s*(?:export\s+)?" + re.escape(name) + r"\s*=(.*)")
    kept = [line for line in lines if not (pattern.match(line) and (
        value is None or _value(pattern.match(line).group(1)) == _value(value)))]
    if len(kept) != len(lines):
        path.write_text("\n".join(kept) + "\n", encoding="utf-8")
    return len(lines) - len(kept)


# --- machine tag -------------------------------------------------------------------------

def machine_from_hostname(host: str = None) -> str:
    """A tag from the host name: its first label, lower case, anything odd as a dash."""
    host = (host if host is not None else socket.gethostname()) or ""
    tag = re.sub(r"[^a-z0-9_-]+", "-", host.split(".")[0].lower()).strip("-_")[:32].rstrip("-_")
    return tag or "machine"


def machine(env: bool = True, path: Path = None) -> str:
    """The tag every record and path of this machine carries: ATLAS_MACHINE, or one made from
    the host name. It is a path segment, so a configured value that is not one is refused."""
    configured = read_key("ATLAS_MACHINE", env, path)
    if configured is None:
        return machine_from_hostname()
    if not MACHINE.match(configured):
        raise ConfigError(f"ATLAS_MACHINE={configured!r}: use lower-case letters, digits, - or _, at most 32, "
                          "starting with a letter or a digit")
    return configured


# --- plugin sources ----------------------------------------------------------------------

def _git(folder: Path, *args: str):
    try:
        out = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=20)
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


def catalog(repo: Path) -> dict:
    """The plugins a checkout holds: {name: source folder}. A marketplace lists them in
    .claude-plugin/marketplace.json (only sources that are folders of this checkout count);
    a repository that is one plugin has .claude-plugin/plugin.json at its root."""
    found = {}
    try:
        data = json.loads((repo / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        root = (data.get("metadata") or {}).get("pluginRoot") or ""
        for entry in data.get("plugins") or []:
            name, source = entry.get("name"), entry.get("source")
            if not isinstance(name, str) or not isinstance(source, str):
                continue
            folder = (repo / root / source).resolve()
            if folder == repo or repo in folder.parents:
                found.setdefault(name, folder)
    except (OSError, ValueError, AttributeError):
        pass
    try:
        name = json.loads((repo / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8")).get("name")
        if isinstance(name, str):
            found.setdefault(name, repo)
    except (OSError, ValueError, AttributeError):
        pass
    return found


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


def github_repo(repo: Path, remote: str = "origin"):
    """owner/name of a checkout's GitHub remote, or None."""
    url = _git(repo, "remote", "get-url", remote) or ""
    m = re.search(r"github\.com[:/]+([^/\s]+)/([^/\s]+?)(?:\.git)?/?\Z", url)
    return f"{m.group(1)}/{m.group(2)}" if m else None


# --- folders the loop writes to ------------------------------------------------------------

def ensure_ignored(folder: Path) -> None:
    """Make sure git never offers `folder` for a commit. Inside a git checkout a folder that no
    ignore rule covers gets a line in that checkout's own .git/info/exclude (never in a tracked
    file); if it is still not ignored after that, refuse to use it."""
    start = folder
    while not start.is_dir() and start != start.parent:  # a folder still to be made: ask from the first one that exists
        start = start.parent
    top = _git(start, "rev-parse", "--show-toplevel")
    if not top:
        return

    def ignored() -> bool:
        probe = subprocess.run(["git", "-C", top, "check-ignore", "-q", "--", str(folder / "probe")],
                               capture_output=True, timeout=20)
        return probe.returncode == 0

    if ignored():
        return
    common = _git(Path(top), "rev-parse", "--path-format=absolute", "--git-common-dir")
    if common:
        exclude = Path(common) / "info" / "exclude"
        exclude.parent.mkdir(parents=True, exist_ok=True)
        text = exclude.read_text(encoding="utf-8") if exclude.exists() else ""
        if f"{LOCAL}/" not in text.splitlines():
            with exclude.open("a", encoding="utf-8") as f:
                f.write(("" if text.endswith("\n") or not text else "\n") + f"{LOCAL}/\n")
    if not ignored():
        raise ConfigError(f"{folder} is inside a git checkout and git does not ignore it; add a rule for it to that checkout's .gitignore")


def local_dir(source: Path, *parts: str, create: bool = True) -> Path:
    """<plugin source>/.local/<parts...>: the one folder that holds what the loop produces for a
    plugin. Private (mode 700) and never committed."""
    root = source / LOCAL
    if create:
        ensure_ignored(root)
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder = root.joinpath(*parts)
    if create:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def state_dir() -> Path:
    return Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state") / "atlas" / "compound"


def data_dir(env: bool = True, path: Path = None, create: bool = True) -> Path:
    """Where compound keeps the data that belongs to no single plugin (the session log).
    ATLAS_COMPOUND_DATA when set; else .local/ of atlas-compound's own source folder when a
    configured checkout holds it; else ${XDG_STATE_HOME:-~/.local/state}/atlas/compound."""
    configured = read_key("ATLAS_COMPOUND_DATA", env, path)
    if configured:
        folder = Path(configured).expanduser()
        if not folder.is_absolute():
            raise ConfigError(f"ATLAS_COMPOUND_DATA={configured!r}: use an absolute path")
        if create and not folder.is_dir():  # checked once, when the folder is made: the log hook pays for no git call
            ensure_ignored(folder)
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        return folder
    own = plugin_source("atlas-compound", env, path)
    if own:
        return local_dir(own[0], create=create)
    folder = state_dir()
    if create:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def safe_name(text: str, limit: int = 64) -> str:
    """A string made safe as one file name."""
    return re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-.")[:limit] or "x"


# --- command line --------------------------------------------------------------------------

def show() -> dict:
    cfg = config_path()
    info = {"config": str(cfg), "config_exists": cfg.is_file(), "machine": machine(),
            "machine_from": "ATLAS_MACHINE" if read_key("ATLAS_MACHINE") else "host name",
            "log": read_key("ATLAS_COMPOUND_LOG") == "1", "data": str(data_dir(create=False)),
            "cases": read_key("ATLAS_COMPOUND_CASES"), "scrub": read_key("ATLAS_COMPOUND_SCRUB"),
            "repos": [], "missing_repos": []}
    for value in read_keys("ATLAS_COMPOUND_REPO"):
        if not Path(value).expanduser().is_dir():
            info["missing_repos"].append(value)
    for repo in repos():
        info["repos"].append({"path": str(repo), "github": github_repo(repo),
                              "plugins": {n: str(p) for n, p in sorted(catalog(repo).items())}})
    return info


def main(argv: list) -> int:
    try:
        if argv[:1] == ["show"] and len(argv) == 1:
            print(json.dumps(show(), indent=2))
        elif argv[:1] == ["get"] and len(argv) == 2:
            print("\n".join(read_keys(argv[1])))
        elif argv[:1] == ["set"] and len(argv) in (3, 4) and argv[3:] in ([], ["--add"]):
            if argv[1] == "ATLAS_MACHINE" and not MACHINE.match(argv[2]):
                raise ConfigError("ATLAS_MACHINE: use lower-case letters, digits, - or _, at most 32")
            print(write_key(argv[1], argv[2], add=bool(argv[3:])))
        elif argv[:1] == ["unset"] and len(argv) in (2, 3):
            print(remove_key(argv[1], argv[2] if len(argv) == 3 else None))
        else:
            print(__doc__.strip().split("\n\n")[1], file=sys.stderr)
            return 2
    except (ConfigError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
