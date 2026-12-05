"""Which copy of atlas-compound logs an event, when an agent runs more than one.

An agent with two enabled copies of the plugin (two marketplaces, a user and a project install
from another source) runs the hook of each copy for every event. Each copy reads
the agent's own record of the copies it runs and steps aside when another one is newer: the copy
with the highest version writes, and of two with the same version, the one whose folder's real
path sorts first. The records are a few small files, read at every event:

- Claude Code, and Grok, which runs the plugins Claude Code installed: plugins/installed_plugins.json
  in ${CLAUDE_CONFIG_DIR:-~/.claude} (a copy's version is read from its folder's manifest, a
  folder that is gone is no copy, and a folder beside this copy's own is this install updated: a
  session that started before the update still runs this one), then `enabledPlugins` in that folder's settings.json and in
  the project's .claude/settings.json and .claude/settings.local.json (the project is
  CLAUDE_PROJECT_DIR, else the event's folder). The settings are read only when the record names
  a copy in another folder.
- Codex: `enabled = true` under [plugins."atlas-compound@<marketplace>"] in
  ${CODEX_HOME:-~/.codex}/config.toml, and the newest version folder of the plugin in
  plugins/cache/<marketplace>/atlas-compound/ (Codex runs one version of a marketplace's plugin;
  its config does not say which, and this copy's own marketplace is never compared).
- Antigravity: ~/.gemini/config/plugins/atlas-compound/ and .agents/plugins/atlas-compound/ of each
  workspace folder of the event. Its record of what is enabled is not read: every copy there counts.

A copy the records do not show (a folder loaded with --plugin-dir) compares itself with the ones
they show, but they do not know about it. Anything that cannot be read counts as no copy: when in
doubt, a copy writes.
"""
import json
import os
import re
import stat

NAME = "atlas-compound"
CAP = 4 * 1024 * 1024  # bytes read of one record file
VERSION = re.compile(r"[0-9A-Za-z.+-]{1,64}\Z")
TABLE = re.compile(r"\s*\[\s*plugins\s*\.\s*\"([^\"]*)\"\s*\]\s*(?:#.*)?\Z")
ENABLED = re.compile(r"\s*enabled\s*=\s*(true|false)\s*(?:#.*)?\Z")
WORKSPACES = 8  # workspace folders of an Antigravity event that are looked at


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
    home = folder("CLAUDE_CONFIG_DIR", "~/.claude")
    data = load(os.path.join(home, "plugins", "installed_plugins.json"))
    plugins = data.get("plugins") if data else None
    if not isinstance(plugins, dict):
        return []
    entries = [(key, entry) for key, items in plugins.items() if key.split("@", 1)[0] == NAME and isinstance(items, list)
               for entry in items if isinstance(entry, dict)]
    found = []
    for key, entry in entries:
        path = entry.get("installPath")
        real = os.path.realpath(path) if isinstance(path, str) and path.startswith("/") else None
        if real is not None and not (real != me and os.path.dirname(real) == os.path.dirname(me)):
            found.append((key, entry, real))  # a folder beside this one is the same install, updated: one of them runs
    if all(path == me for *_, path in found):
        return []  # no copy in another folder: nothing to compare, no settings to read
    project = os.environ.get("CLAUDE_PROJECT_DIR")
    if not (project and project.startswith("/")):
        cwd = event.get("cwd")
        project = cwd if isinstance(cwd, str) and cwd.startswith("/") else None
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
    for key, entry, path in found:
        if enabled.get(key) is not True:
            continue
        if entry.get("scope") in ("project", "local"):
            where = entry.get("projectPath")
            if not (project and isinstance(where, str) and os.path.realpath(where) == os.path.realpath(project)):
                continue
        version = manifest_version(path) if os.path.isdir(path) else None  # what is there, not what the record says
        if version is not None:
            copies.append((version, path))
    return copies


def codex_copies(event: dict, me: str) -> list:
    home = folder("CODEX_HOME", "~/.codex")
    raw = read(os.path.join(home, "config.toml"))
    if raw is None or f'"{NAME}@'.encode() not in raw:
        return []
    enabled, table = {}, None
    for line in raw.decode("utf-8", "replace").splitlines():
        header = TABLE.match(line)
        if header:
            table = header.group(1)
        elif line.lstrip().startswith("["):
            table = None
        elif table is not None:
            switch = ENABLED.match(line)
            if switch:
                enabled[table] = switch.group(1) == "true"
    copies = []
    for key, on in enabled.items():
        name, _, market = key.partition("@")
        if not on or name != NAME or market in ("", ".", "..") or "/" in market or "\0" in market:
            continue
        cache = os.path.join(home, "plugins", "cache", market, NAME)
        if me.startswith(os.path.realpath(cache) + "/"):
            continue  # Codex runs one version of a marketplace's plugin: this one
        try:
            versions = sorted(os.listdir(cache))
        except (OSError, ValueError):
            continue
        newest = None
        for version in versions:
            path = os.path.join(cache, version)
            if VERSION.match(version) and os.path.isdir(path) and (newest is None or version_key(version) > version_key(newest[0])):
                newest = (version, path)
        if newest is not None:  # which cached version Codex runs is not in its config: the newest is taken
            copies.append((newest[0], os.path.realpath(newest[1])))
    return copies


def agy_copies(event: dict, me: str) -> list:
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


READERS = {"claude": claude_copies, "grok": claude_copies, "codex": codex_copies, "antigravity": agy_copies}


def steps_aside(event: dict, agent: str, plugin: str) -> bool:
    """Whether this copy (the plugin folder `plugin`) leaves the event to another enabled copy:
    one with a higher version, or the same version in a folder whose real path sorts first."""
    try:
        me = os.path.realpath(plugin)
        mine = manifest_version(me)
        reader = READERS.get(agent)
        if mine is None or reader is None:
            return False
        key = version_key(mine)
        for version, path in reader(event, me):
            if path != me and (version_key(version) > key or (version_key(version) == key and path < me)):
                return True
    except Exception:  # a record that cannot be read is no copy
        return False
    return False
