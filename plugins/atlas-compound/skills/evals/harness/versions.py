"""The versions of the plugin under test: where each one comes from, and which installed copies
have to be switched off so that only the version under test is loaded. Nothing here writes to a
plugin's repository or to an installed plugin."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

NAME = re.compile(r"[\w][\w.-]*\Z")


def git(folder, *args, **more):
    """Git about one folder: without optional locks (a read never rewrites the index), and in an
    environment that cannot point it at another repository or make it fetch a missing object."""
    return subprocess.check_output(["git", "--no-optional-locks", "-C", str(folder), *map(str, args)],
                                   stderr=subprocess.PIPE, env=cc.git_env(), **more).decode().rstrip("\n")


def checkout(folder):
    """The repository a --repo names: the top of its work tree, or the git folder of a bare one."""
    for question in ("--show-toplevel", "--absolute-git-dir"):
        try:
            return Path(git(folder, "rev-parse", question)).resolve()
        except (subprocess.CalledProcessError, OSError):
            continue
    raise ValueError(f"--repo {folder} is not a git repository")


def parse_specs(values):
    """NAME=ref:<git ref> | NAME=path:<plugin folder> | NAME=installed[:<id>] | NAME=none.
    A bare NAME=<git ref> is a ref, as the first harness wrote it; a bare `none` or `installed`
    names itself."""
    versions = {}
    for pair in ",".join(values).split(","):
        name, sep, spec = pair.partition("=")
        if not sep and name in ("none", "installed"):
            spec = name
        if not NAME.match(name) or name in versions:
            raise ValueError(f"Invalid or duplicate version name: {name}")
        kind, _, value = spec.partition(":")
        if spec == "none":
            versions[name] = dict(kind="none")
        elif kind == "installed" and (value or spec == "installed"):
            versions[name] = dict(kind="installed", id=value or None)
        elif kind == "path" and value:
            versions[name] = dict(kind="path", path=value)
        elif kind == "ref" and value:
            versions[name] = dict(kind="ref", ref=value)
        elif spec and ":" not in spec:
            versions[name] = dict(kind="ref", ref=spec)
        else:
            raise ValueError(f"Version {name}: expected ref:<git ref>, path:<folder>, installed or none, got {spec!r}")
    return versions


def claude_dir():
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def installed(plugin):
    """{id: [install records]} for every `<plugin>@<marketplace>` id Claude Code has installed."""
    return {key: entries for key, entries in inventory().items() if key.split("@")[0] == plugin}


def inventory():
    """{id: [install records]} for every plugin Claude Code has installed. No list is no plugin;
    a list that cannot be read is an error, never an empty list: the run would leave a copy on."""
    path = claude_dir() / "plugins" / "installed_plugins.json"
    if not os.path.lexists(path):
        return {}
    try:
        data = json.loads(path.read_text())
        listed = data["plugins"]
        if not isinstance(listed, dict):
            raise ValueError("no `plugins` map")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ValueError(f"Claude Code's list of installed plugins ({path}) cannot be read: {exc}") from exc
    found = {}
    for key, entries in listed.items():
        if isinstance(entries, list):
            found[key] = [e for e in entries if isinstance(e, dict)]
    return found


def codex_ids(plugin, text):
    """The ids of this plugin name in a Codex config."""
    try:
        tables = tomllib.loads(text).get("plugins", {})
    except tomllib.TOMLDecodeError as exc:
        raise ValueError(f"The Codex config is not valid TOML: {exc}") from exc
    return [key for key in tables if key.split("@")[0] == plugin] if isinstance(tables, dict) else []


def disabled_ids(plugin, codex_text, also=()):
    """Every id to switch off for a run: the plugin under test wherever an agent has it installed,
    and the other plugins the user named."""
    return sorted({*installed(plugin), *codex_ids(plugin, codex_text), *also})


def manifest(folder):
    try:
        data = json.loads((Path(folder) / ".claude-plugin" / "plugin.json").read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def skills(folder):
    """{name: folder} for the skills of a plugin folder, in name order: the `skills/` folder, plus
    the folders its plugin.json names under `skills` (they add to the default). A folder holds
    one `<name>/SKILL.md` per skill, or is itself one skill."""
    folder = Path(folder)
    declared = manifest(folder).get("skills")
    roots = [folder / "skills"] + [folder / str(p) for p in (declared if isinstance(declared, list) else [declared]) if p]
    if not declared and not roots[0].is_dir():
        roots = [folder]  # a plugin that is one skill: SKILL.md at its root
    found = {}
    for root in roots:
        if not root.is_dir() or not root.resolve().is_relative_to(folder.resolve()):
            continue
        if (root / "SKILL.md").is_file():
            name = root.name if root.resolve() != folder.resolve() else str(manifest(folder).get("name") or folder.name)
            found.setdefault(name, root)
        elif root != folder:
            for path in sorted(root.iterdir()):
                if (path / "SKILL.md").is_file():
                    found.setdefault(path.name, path)
    return dict(sorted(found.items()))


LOCAL = ".local"  # private data by convention: a checkout's .compound/.local/ holds this plugin's, other tools may keep some in a plugin folder
SKIP = (".git", LOCAL)
RESULTS = ".compound/evals/results"  # the summaries eval runs leave in a plugin folder: output, never what a version is


def stage(source, dest, exclude=()):
    """A copy of a plugin folder for the run: without its git folder and its `.local` data, and
    with every link replaced by what it points at. The agents get the copy, so a trial cannot
    write into the folder it came from, and the copy's hash covers what a link leads to. A link
    that leads out of the plugin folder is refused, as in an export of a commit: the copy would
    hand the agents whatever it points at, a private folder included. Nothing
    that resolves into the plugin's `.local` or into an `exclude` folder (the results folder, the
    hidden paths) is copied, whatever link or name leads there, and nothing in a `.local` folder at any
    depth below the part of its path it shares with the source (a plugin may itself live in one). The
    summaries of earlier runs (RESULTS) stay out too: a run that writes one changes no version."""
    roots = [Path(os.path.realpath(r)) for r in (Path(source) / LOCAL, Path(source) / RESULTS, *exclude)]  # its own .local, even as a link
    base = Path(os.path.realpath(source))

    def private(real):
        shared = len(Path(os.path.commonpath([real, base])).parts)
        return LOCAL in real.parts[shared:] or any(real == root or real.is_relative_to(root) for root in roots)

    def ignore(folder, names):
        return {name for name in names if name in SKIP or private(Path(os.path.realpath(Path(folder) / name)))}
    for root, dirs, files in os.walk(source):
        dirs[:] = [d for d in dirs if d not in SKIP]
        for name in dirs + files:
            path = Path(root) / name
            real = Path(os.path.realpath(path))
            if path.is_symlink() and not real.is_relative_to(base) and not private(real):
                raise ValueError(f"{source}: {path.relative_to(source)} is a link to {os.readlink(path)}, outside the plugin's "
                                 "folder: the copy the agents get would hold what it points at. Copy what you mean to test into "
                                 "the plugin folder, or remove the link")
    try:
        shutil.copytree(source, dest, symlinks=False, ignore=ignore)
    except (shutil.Error, OSError, RecursionError) as exc:
        raise ValueError(f"Could not copy the plugin folder {source} (a broken link or a link loop?): "
                         f"{str(exc)[:300]}") from exc
    return dest


# Grok runs on a home of its own for the run, so ~/.grok/skills never loads there; it reads the other
# two, and the folders of grok_roots().
USER_SKILLS = (".claude/skills", ".agents/skills", ".codex/skills")


def grok_roots(config_text):
    """(label, folder) of the other skill folders Grok walks, at any depth: ~/.cursor/skills, and each
    `[skills] paths` entry of its config (a folder, or one SKILL.md)."""
    try:
        paths = (tomllib.loads(config_text).get("skills") or {}).get("paths") or []
    except (tomllib.TOMLDecodeError, AttributeError) as exc:
        raise ValueError(f"The Grok config's [skills] table cannot be read: {exc}") from exc
    return [("~/.cursor/skills", Path.home() / ".cursor/skills"),
            *((str(p), Path(str(p)).expanduser()) for p in (paths if isinstance(paths, list) else [paths]))]


def antigravity_roots():
    """(label, folder) of the user-level skill folders Antigravity reads (~/.agents/skills is in
    USER_SKILLS). It runs on your own home, so they are checked, never hidden; ~/.gemini/config/plugins
    is walked whole, for each installed plugin's skills."""
    return [("~/" + rel, Path.home() / rel) for rel in (".gemini/config/skills", ".gemini/skills",
                                                        ".gemini/antigravity-cli/skills", ".gemini/config/plugins")]


def held_below(root, names):
    """The names among these that a folder holds as a skill (a folder of that name with a SKILL.md), at any depth."""
    if root.name == "SKILL.md":
        return {root.parent.name} & set(names) if root.is_file() else set()
    found = {root.name} & set(names) if (root / "SKILL.md").is_file() else set()
    for folder, dirs, _ in os.walk(root):  # a linked skill folder is listed here, never walked
        dirs[:] = [d for d in dirs if d != ".git"]
        found |= {d for d in dirs if d in names and (Path(folder) / d / "SKILL.md").is_file()}
    return found


def user_copies(names, roots=()):
    """The user-scope skill folders that hold a skill with one of these names: the copy a skills
    installer puts there loads next to, or instead of, the version under test. `roots` are the
    other folders an agent of the run walks (grok_roots)."""
    found = []
    for rel in USER_SKILLS:
        held = sorted(name for name in names if os.path.lexists(Path.home() / rel / name))
        if held:
            found.append(dict(folder="~/" + rel, skills=held))
    for label, root in roots:
        held = sorted(held_below(root, names))
        if held:
            found.append(dict(folder=label, skills=held))
    return found


def tree_digest(folder, skip=SKIP):
    """One hash over every file below a folder (paths, modes, contents, link targets)."""
    if folder is None:
        return None
    digest = hashlib.sha256()
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in skip)
        for name in sorted(files + [d for d in dirs if (Path(root) / d).is_symlink()]):
            path = Path(root) / name
            digest.update(path.relative_to(folder).as_posix().encode() + b"\0")
            if path.is_symlink():
                digest.update(b"link " + os.fsencode(os.readlink(path)))
            else:
                digest.update(f"{path.stat().st_mode & 0o777:o} ".encode() + hashlib.sha256(path.read_bytes()).digest())
            digest.update(b"\0")
    return digest.hexdigest()


def _archive(repo, sha, path, dest):
    """Unpack one folder of one commit below dest. `git archive` only reads the repository."""
    tarball = dest / ".export.tar"
    try:
        made = subprocess.run(["git", "--no-optional-locks", "-C", str(repo), "archive", "--format=tar",
                               "-o", str(tarball), sha, *([path] if path else [])], capture_output=True, text=True,
                              env=cc.git_env())
        if made.returncode:
            return made.stderr.strip() or "git archive failed"
        opened = subprocess.run(["tar", "-xf", str(tarball), "-C", str(dest)], capture_output=True, text=True)
        return opened.stderr.strip() or "tar failed" if opened.returncode else None
    finally:
        tarball.unlink(missing_ok=True)


def export(repo, sha, plugin, dest):
    """Write the plugin's folder at one commit below dest and return it. Where the plugin lives is
    read from the catalog of that same commit, never from a fixed path."""
    dest.mkdir(parents=True)
    dest = dest.resolve()
    # The catalog only counts a source that is a folder of the checkout. Give it that commit's
    # catalog files and its folder names (empty folders, no file contents) to read, then drop them.
    probe = dest / ".catalog"
    probe.mkdir()
    try:
        error = _archive(repo, sha, ".claude-plugin", probe)
        if not error:
            for folder in git(repo, "ls-tree", "-r", "-d", "--name-only", "-z", sha).split("\0"):
                if folder:
                    (probe / folder).mkdir(parents=True, exist_ok=True)
        found = {} if error else cc.catalog(probe)
        rel = found[plugin].relative_to(probe) if plugin in found else None
    finally:
        shutil.rmtree(probe, ignore_errors=True)
    if rel is None:
        raise ValueError(f"{plugin} is not in the catalog of {repo} at {sha[:12]} "
                         f"(it lists: {', '.join(sorted(found)) or 'nothing'})")
    error = _archive(repo, sha, rel.as_posix() if rel.parts else None, dest)
    if error or not (dest / rel).is_dir():
        raise ValueError(f"Could not export {plugin} at {sha[:12]}: {error or 'its folder is not in that commit'}")
    folder = (dest / rel).resolve()
    # A link out of the export would let a trial write into a live folder through the copy.
    for root, dirs, files in os.walk(folder):
        for name in dirs + files:
            path = Path(root) / name
            if path.is_symlink() and not Path(os.path.realpath(path)).is_relative_to(folder):
                raise ValueError(f"{plugin} at {sha[:12]}: {path.relative_to(folder)} is a link to {os.readlink(path)}, "
                                 "outside the plugin's folder: an agent could write through it")
    return dest / rel


def install_path(spec, plugin):
    """(id, install record, folder) of the installed copy an `installed` version names. The folder
    must be an absolute path that exists: an empty one would stage the current folder instead."""
    found = installed(plugin)
    ids = [spec["id"]] if spec.get("id") else sorted(found)
    if len(ids) != 1 or ids[0] not in found or not found[ids[0]]:
        raise ValueError(f"{plugin}: expected one installed id, found {', '.join(sorted(found)) or 'none'}; "
                         "write installed:<name>@<marketplace>")
    entries = found[ids[0]]
    entry = next((e for e in entries if e.get("scope") == "user"), None) or max(
        entries, key=lambda e: str(e.get("lastUpdated") or ""))
    raw = entry.get("installPath")
    if not isinstance(raw, str) or not raw or not Path(raw).expanduser().is_absolute():
        raise ValueError(f"{ids[0]}: Claude Code's list gives no absolute install path ({raw!r})")
    folder = Path(raw).expanduser()
    if not folder.is_dir():
        raise ValueError(f"{ids[0]}: the installed copy is not at {folder}")
    return ids[0], entry, folder.resolve()


def named(folder, plugin):
    """The staged copy, when its plugin.json names this plugin or no plugin at all."""
    name = manifest(folder).get("name")
    if name and name != plugin:
        raise ValueError(f"The folder given for {plugin} holds the plugin {name}")
    return folder


def resolve(spec, plugin, repo, dest, exclude=()):
    """Fill in one version: `folder` (its plugin folder, None for the no-plugin arm) and the commit
    it stands for. Every version is a copy below dest: a ref is exported there, a folder and an
    installed copy are copied there. Nothing is run from where it lives."""
    kind = spec["kind"]
    if kind == "none":
        return dict(spec, folder=None, commit=None)
    if kind == "ref":
        if repo is None:
            raise ValueError(f"No source checkout for {plugin}: add its repository to ATLAS_COMPOUND_REPO or pass --repo")
        try:
            sha = git(repo, "rev-parse", "--verify", "--end-of-options", spec["ref"] + "^{commit}")
        except subprocess.CalledProcessError as exc:
            raise ValueError(f"No commit {spec['ref']!r} in {repo}") from exc
        return dict(spec, commit=sha, folder=export(repo, sha, plugin, dest))
    if kind == "path":
        folder = Path(spec["path"]).expanduser().resolve()
        if not folder.is_dir():
            raise ValueError(f"No plugin folder at {spec['path']}")
        try:
            commit = git(folder, "rev-parse", "HEAD")
            dirty = bool(git(folder, "status", "--porcelain", "--", ".", f":(exclude){RESULTS}"))
        except (subprocess.CalledProcessError, OSError):
            commit = dirty = None
        return dict(spec, path=str(folder), folder=named(stage(folder, dest, exclude), plugin), commit=commit, dirty=dirty)
    if kind == "installed":
        ident, entry, folder = install_path(spec, plugin)
        return dict(spec, id=ident, path=str(folder), folder=named(stage(folder, dest, exclude), plugin),
                    commit=entry.get("gitCommitSha"), plugin_version=entry.get("version"))
    raise ValueError(f"Unknown version kind {kind}")


def recorded(version):
    """What the manifest keeps of a version: everything but the run-time folder object."""
    return {k: v for k, v in version.items() if k != "folder"}
