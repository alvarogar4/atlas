"""Which copy of atlas-compound logs an event, when an agent runs more than one.

Each agent's hook decides from that agent's own records only, and writes whenever they cannot
tell: a line logged twice is better than one lost.

- Claude Code runs one copy per marketplace that lists the plugin and has it enabled
  (`atlas-compound@one`, `atlas-compound@two`), each with its own hook. A copy that Claude Code's
  records show as installed and enabled steps aside when another copy they show is newer: the
  highest version writes, and of two with the same version, the one whose folder's real path
  sorts first. The records: plugins/installed_plugins.json in ${CLAUDE_CONFIG_DIR:-~/.claude} (a
  copy's version is read from its folder's manifest, a folder that is gone is no copy, and a
  folder beside this copy's own is this install updated: a session that started before the
  update still runs this one), then `enabledPlugins` in that folder's settings.json and in the
  project's .claude/settings.json and .claude/settings.local.json. The project is
  CLAUDE_PROJECT_DIR, which Claude Code sets for every hook: without it the project's switches
  cannot be read, and the copy writes. A copy the records do not show as installed and enabled
  (a folder loaded with --plugin-dir, which takes the place of the installed ones; a copy
  switched off after the session started) is the one that runs, and writes.
- Grok loads one copy of a plugin name, the one of highest priority (Grok's plugin guide, checked
  2026-12-05): its copy always writes, whatever Claude Code's records say.
- Codex runs one copy per marketplace, and runs a plugin's hooks only once the user trusts them;
  it records that trust against hashes of the hook and its scripts that this hook cannot work
  out, so a newer copy updated since its last review looks trusted and runs nothing. Every Codex
  copy writes: with two marketplaces that list the plugin, both enabled and trusted, each event
  is logged twice.
- Antigravity keeps a switched-off plugin's folder in place and records which plugins are on
  where this hook cannot read it (`agy plugin list` asks the CLI): every Antigravity copy writes.

codex_copies() and agy_copies() only list the copies there are, for setup's `copies` report.
"""
import json
import os
import re
import stat

NAME = "atlas-compound"
CAP = 4 * 1024 * 1024  # bytes read of one record file
VERSION = re.compile(r"[0-9A-Za-z.+-]{1,64}\Z")
WORKSPACES = 8  # workspace folders of an Antigravity event that are looked at, for the list
ELECTS = ("claude",)  # the agents whose copies elect one writer; every copy of the others writes


def read(path: str):
    """A record file's bytes: a regular file of at most CAP bytes, opened without waiting. None
    for anything else."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0))
    except OSError:
        return None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > CAP:
            return None
        return os.read(fd, CAP + 1)
    finally:
        os.close(fd)


def load(path: str):
    """A record file's JSON object, or None."""
    raw = read(path)
    try:
        data = json.loads(raw) if raw is not None else None
    except (ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def version_key(text: str) -> tuple:
    """A version as it compares: its parts between `.`, `+` and `-`, a number by its value and
    before any word."""
    return tuple((0, int(part)) if part.isascii() and part.isdigit() else (1, part) for part in re.split(r"[.+-]", text))


def folder(env: str, default: str) -> str:
    value = os.environ.get(env)
    return value if value and value.startswith("/") else os.path.expanduser(default)


MANIFESTS = (".claude-plugin/plugin.json", ".antigravity-plugin/plugin.json", "plugin.json")  # the last: what `agy plugin import` writes


def manifest_version(plugin: str):
    """A copy's version, from the first manifest it has."""
    for name in MANIFESTS:
        data = load(os.path.join(plugin, name))
        if data is not None:
            version = data.get("version")
            return version if isinstance(version, str) and VERSION.match(version) else None
    return None


def claude_copies(event: dict, me: str) -> list:
    """The copies Claude Code's records show as installed and enabled for the project, as
    (version, real path). A record of a folder beside `me` (this install, updated while a session
    still runs the old folder) stands for `me`. The project is CLAUDE_PROJECT_DIR, else the
    event's folder (setup's list; the hook does not elect without CLAUDE_PROJECT_DIR)."""
    project = os.environ.get("CLAUDE_PROJECT_DIR")
    if not (project and project.startswith("/")):
        cwd = event.get("cwd")
        project = cwd if isinstance(cwd, str) and cwd.startswith("/") else None
    home = folder("CLAUDE_CONFIG_DIR", "~/.claude")
    data = load(os.path.join(home, "plugins", "installed_plugins.json"))
    plugins = data.get("plugins") if data else None
    if not isinstance(plugins, dict):
        return []
    found = []
    for key, items in plugins.items():
        if key.split("@", 1)[0] != NAME or not isinstance(items, list):
            continue
        for entry in items:
            path = entry.get("installPath") if isinstance(entry, dict) else None
            if isinstance(path, str) and path.startswith("/"):
                real = os.path.realpath(path)
                if real != me and os.path.dirname(real) == os.path.dirname(me):
                    real = me  # a folder beside this one is the same install, updated: this one runs
                found.append((key, entry, real))
    if all(real == me for *_, real in found):
        return []  # no copy in another folder: nothing to compare, no settings to read
    files = [os.path.join(home, "settings.json")]
    if project:
        files += [os.path.join(project, ".claude", "settings.json"), os.path.join(project, ".claude", "settings.local.json")]
    enabled = {}
    for path in files:  # later files win, key by key
        settings = load(path)
        switches = settings.get("enabledPlugins") if settings else None
        if isinstance(switches, dict):
            enabled.update({key: value for key, value in switches.items() if isinstance(value, bool)})
    copies = []
    for key, entry, real in found:
        if enabled.get(key) is not True:
            continue
        if entry.get("scope") in ("project", "local"):
            where = entry.get("projectPath")
            if not (project and isinstance(where, str) and os.path.realpath(where) == os.path.realpath(project)):
                continue
        version = manifest_version(real) if os.path.isdir(real) else None  # what is there, not what the record says
        if version is not None:
            copies.append((version, real))
    return copies


def codex_copies(event: dict, me: str) -> list:
    """For the list only: the marketplaces config.toml enables the plugin from, each with the
    newest version folder of its cache (Codex runs one version of a marketplace's plugin; its
    config does not say which)."""
    import tomllib  # setup's list only: the hook never reads Codex's config

    home = folder("CODEX_HOME", "~/.codex")
    raw = read(os.path.join(home, "config.toml"))
    try:
        config = tomllib.loads(raw.decode("utf-8")) if raw is not None else {}
    except (UnicodeDecodeError, tomllib.TOMLDecodeError):
        return []
    plugins = config.get("plugins")
    copies = []
    for key, table in (plugins.items() if isinstance(plugins, dict) else ()):
        name, _, market = key.partition("@")
        if name != NAME or not isinstance(table, dict) or table.get("enabled") is not True:
            continue
        if market in ("", ".", "..") or "/" in market or "\0" in market:
            continue
        cache = os.path.join(home, "plugins", "cache", market, NAME)
        try:
            versions = sorted(os.listdir(cache))
        except (OSError, ValueError):
            continue
        newest = None
        for version in versions:
            path = os.path.join(cache, version)
            if VERSION.match(version) and os.path.isdir(path) and (newest is None or version_key(version) > version_key(newest[0])):
                newest = (version, path)
        if newest is not None:
            copies.append((newest[0], os.path.realpath(newest[1])))
    return copies


def agy_copies(event: dict, me: str) -> list:
    """For the list only: the copies in ~/.gemini/config/plugins/ and in .agents/plugins/ of each
    workspace folder of the event, switched on or not (where Antigravity records that is not read)."""
    places = [os.path.expanduser("~/.gemini/config/plugins")]
    workspaces = event.get("workspacePaths")
    if not isinstance(workspaces, list):
        workspaces = [event.get("cwd")]
    places += [os.path.join(w, ".agents", "plugins") for w in workspaces[:WORKSPACES] if isinstance(w, str) and w.startswith("/")]
    copies = []
    for place in places:
        path = os.path.join(place, NAME)
        if not os.path.isdir(path):
            continue
        version = manifest_version(path)
        if version is not None:
            copies.append((version, os.path.realpath(path)))
    return copies


READERS = {"claude": claude_copies, "codex": codex_copies, "antigravity": agy_copies}


def steps_aside(event: dict, agent: str, plugin: str) -> bool:
    """Whether this copy (the plugin folder `plugin`) leaves the event to another copy the agent
    runs: only in Claude Code, only when its records show this copy too, and only for a copy with
    a higher version, or the same version in a folder whose real path sorts first."""
    project = os.environ.get("CLAUDE_PROJECT_DIR")
    if agent not in ELECTS or not (project and project.startswith("/")):
        return False  # another agent, or the project's switches cannot be read: this copy writes
    try:
        me = os.path.realpath(plugin)
        mine = manifest_version(me)
        if mine is None:
            return False
        copies = claude_copies(event, me)
        if me not in {path for _, path in copies}:
            return False  # the records do not show this copy, yet it runs: it writes
        key = version_key(mine)
        for version, path in copies:
            if path != me and (version_key(version) > key or (version_key(version) == key and path < me)):
                return True
    except Exception:  # a record that cannot be read: the copy writes
        return False
    return False
