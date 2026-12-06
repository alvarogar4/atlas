"""Run the same cases on several versions of a plugin, in several agents, and unwind every change
to the user's folders on exit.

    sh ../../setup/tools/python.sh run.py --plugin NAME --versions base=ref:origin/main new=path:FOLDER \\
        --cases CASES.json [--workspace FOLDER] [--agents claude,codex,grok,antigravity]

Results go to the plugin's private folder, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`
(git ignores it; see compound_config.private_base for when it is the state folder instead), or --out.
The agents work in a private work area outside every checkout, removed when the run ends. A summary
with no personal data goes to `<plugin folder>/.compound/evals/results/<run-id>.json`, for the user
to commit with the change. Standard library only.
"""
import argparse
import atexit
import concurrent.futures
import contextlib
import ctypes
import errno
import fcntl
import hashlib
import json
import logging
import os
from collections import Counter
from pathlib import Path
from itertools import count, islice
import re
import secrets
import selectors
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import uuid

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc
import suite as suites
import versions as vs
import agents
from agents import (AGENTS, DEFAULT_MODEL, HARNESS, READ_TOOLS, SKILLS_ONLY, TELEMETRY, TERMINAL, agent_env, artifact, canonical, claude_settings, command,
                    evidence, isolation, load_json, loads_skill, now, parse, skill_paths, succeeded, write_json)
from versions import git

# Ask the agent to load the skill rather than recall it: a model asked for a path it was not shown
# guesses or searches the whole disk. Claude's Skill tool prints the skill's base directory.
SMOKE = ('Load the skill named "{skill}" (with your skill tool if you have one, otherwise by reading its '
         'SKILL.md from your skill folders) and do nothing else: no searches, no other files. Reply with the '
         'full path of that SKILL.md and nothing else. If you have no skill with that name, reply with the '
         'single word NONE.')
# A plugin with no skill (commands, hooks, agents): nothing to load by name, so the check is that
# the session ends, and the evidence is the plugin list Claude Code prints.
READY = "Reply with the single word READY and do nothing else: no tools, no files."
# A Grok trial sends nothing to a telemetry collector: its config turns the external OpenTelemetry
# stream and trace upload off, and these variables never reach it (OTEL_* goes too).
GROK_TELEMETRY = "[telemetry]\notel_enabled = false\ntrace_upload = false\n"
GROK_QUIET = ("GROK_EXTERNAL_OTEL", "GROK_TELEMETRY_TRACE_UPLOAD", "GROK_LOG_FILE")
GROK_REQUIREMENTS = Path("/etc/grok/requirements.toml")  # the system layer whose pins hold against both
# The settings Claude Code and Codex read above the run's own: a telemetry switch on in one of them stops the run.
CLAUDE_MANAGED = Path("/Library/Application Support/ClaudeCode" if sys.platform == "darwin" else "/etc/claude-code")
CODEX_SYSTEM = Path("/etc/codex")
QUOTA = re.compile(rb"\b(?:http(?:[/ ]\d+(?:\.\d+)?)?\s*(?:error\s*|:\s*)?402|402\s+payment|insufficient|usage limit|rate limit|quota exceeded)\b", re.I)
STAGE = ".atlas-evals-"
LOG = logging.getLogger("evals")


def table_span(text, *path):
    """Where the table with this header path starts, where its body starts and where it ends.
    Headers are read semantically so quoted keys survive a CLI rewrite."""
    want = {}
    for key in reversed(path):
        want = {key: want}
    headers = list(re.finditer(r"(?m)^[ \t]*\[.*?\][ \t]*(?:#[^\n]*)?\r?(?:\n|$)", text))
    for i, header in enumerate(headers):
        try:
            parsed = tomllib.loads(header[0])
        except tomllib.TOMLDecodeError:
            continue
        if parsed == want:
            end = headers[i + 1].start() if i + 1 < len(headers) else len(text)
            return header.start(), header.end(), end
    return None


def codex_config(text, ids):
    """The Codex config with every one of these plugin ids switched off, the rest as it was."""
    for plugin in ids:
        header = f"[plugins.{json.dumps(plugin, ensure_ascii=False)}]\n"
        span = table_span(text, "plugins", plugin)
        if not span:
            if plugin in (tomllib.loads(text).get("plugins") or {}):
                raise ValueError(f"The Codex config defines the plugin {plugin} as an inline table or a dotted key. "
                                 f"This harness switches a plugin off in a table of its own: write it as "
                                 f"[plugins.{json.dumps(plugin)}] with `enabled = true` on the next line")
            text = (text.rstrip("\n") + "\n" if text.strip() else "") + header + "enabled = false\n"
            continue
        _, start, end = span
        body = text[start:end]
        pattern = r'(?m)^([ \t]*(?:enabled|"enabled"|\'enabled\')[ \t]*=[ \t]*)(?:true|false)\b'
        body, n = re.subn(pattern, r"\g<1>false", body)
        if not n:
            body = "enabled = false\n" + body
        text = text[:start].rstrip("\n") + "\n" + body + text[end:]
    return text


def codex_telemetry_off(text):
    """The Codex config without its `[otel]` table and subtables: no OpenTelemetry exporter or
    collector of yours reaches a trial (codex_pinned checks the layers this copy cannot replace)."""
    headers = list(re.finditer(r"(?m)^[ \t]*\[.*?\][ \t]*(?:#[^\n]*)?\r?(?:\n|$)", text))
    for i in reversed(range(len(headers))):
        try:
            top = list(tomllib.loads(headers[i][0]))
        except tomllib.TOMLDecodeError:
            continue
        if top == ["otel"]:
            end = headers[i + 1].start() if i + 1 < len(headers) else len(text)
            text = text[:headers[i].start()] + text[end:]
    left = tomllib.loads(text).get("otel")
    # An inline table or a dotted key cannot be dropped from the text: it stays only when every exporter it names is off.
    if left is not None and not (isinstance(left, dict) and all(
            left[key] == "none" for key in ("exporter", "trace_exporter", "metrics_exporter") if key in left)):
        raise ValueError("The Codex config writes `otel` as an inline table or a dotted key with an exporter on. Write it "
                         "as an [otel] table for the run")
    return text


def codex_pinned():
    """Stop the run when a Codex config layer this harness cannot replace (the system config, the
    managed config, the requirements) turns an OpenTelemetry exporter on."""
    for path in (CODEX_SYSTEM / name for name in ("config.toml", "managed_config.toml", "requirements.toml")):
        if not os.path.lexists(path):
            continue
        try:
            table = tomllib.loads(path.read_text()).get("otel") or {}
            on = [key for key in ("exporter", "trace_exporter", "metrics_exporter") if key in table and table[key] != "none"]
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError, AttributeError, TypeError) as exc:
            raise ValueError(f"{path} cannot be read ({exc}): whether it turns Codex's telemetry on is not known, so Codex "
                             "cannot run here") from exc
        if on:
            raise ValueError(f"{path} turns Codex's otel {' and '.join(on)} on: a Codex trial or judge would send the run to "
                             "a collector. Run without Codex on this machine")


def claude_pinned(user=False):
    """Stop the run when Claude Code's managed settings (or, with `user`, your own settings file, for
    the native eval, which takes no run settings) turn a telemetry switch on in their `env`."""
    files = [CLAUDE_MANAGED / "managed-settings.json", *sorted((CLAUDE_MANAGED / "managed-settings.d").glob("*.json"))]
    if user:
        files.append(Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude").expanduser() / "settings.json")
    for path in files:
        if not os.path.lexists(path):
            continue
        try:
            env = json.loads(path.read_text()).get("env") or {}
            on = [k for k in TELEMETRY if str(env.get(k, "")).strip().lower() in ("1", "true", "yes", "on")]
        except (OSError, UnicodeDecodeError, ValueError, AttributeError) as exc:
            raise ValueError(f"{path} cannot be read ({exc}): whether it turns Claude Code's telemetry on is not known, so "
                             "Claude Code cannot run here") from exc
        if on:
            raise ValueError(f"{path} turns Claude Code's {' and '.join(on)} on: a trial or judge would send the run to a "
                             "collector. Turn it off for the run, or run without Claude Code on this machine")


def prepare_codex(source, dest, ids, bare=False):
    """A Codex home for one version: the user's config with the plugins switched off and no `[otel]`
    table, a copy of the credentials (deleted first on every cleanup) and the user's instructions.
    `bare` is the judge's home: the credentials and nothing else, so no plugin, MCP server or
    instruction loads."""
    dest.mkdir(mode=0o700)
    config = source / "config.toml"
    text = "" if bare else codex_telemetry_off(codex_config(config.read_text() if config.exists() else "", ids))
    tables = tomllib.loads(text).get("plugins", {})
    if any(tables[plugin].get("enabled") is not False for plugin in ids):
        raise ValueError("Could not switch the installed plugin off in the Codex config")
    (dest / "config.toml").write_text(text)
    auth = source / "auth.json"
    if auth.is_file():
        shutil.copyfile(auth, dest / "auth.json")
        (dest / "auth.json").chmod(0o600)
    if (source / "AGENTS.md").is_file() and not bare:
        shutil.copyfile(source / "AGENTS.md", dest / "AGENTS.md")  # a copy: a write through it never reaches yours


def grok_config(text, names):
    """The user's Grok config with these plugin names added to `[plugins] disabled`, the rest as it was."""
    inline = ValueError("The Grok config writes `plugins` as an inline table, a dotted key or a value this harness "
                        "cannot copy. Write it as a [plugins] table of plain values for the run")
    span = table_span(text, "plugins")
    if span is None:
        if "plugins" in tomllib.loads(text):
            raise inline
        return (text.rstrip("\n") + "\n\n" if text.strip() else "") + "[plugins]\ndisabled = " + json.dumps(sorted(names)) + "\n"
    _, start, end = span
    body = tomllib.loads(text[start:end])
    disabled = body.get("disabled", [])
    if any(isinstance(v, dict) for v in body.values()) or not (
            isinstance(disabled, list) and all(isinstance(n, str) for n in disabled)):
        raise inline
    body["disabled"] = sorted({*disabled, *names})
    try:
        lines = "".join(f"{json.dumps(k)} = {json.dumps(v, allow_nan=False)}\n" for k, v in body.items())
        result = text[:start] + lines + text[end:]
        if not set(names) <= set(tomllib.loads(result)["plugins"]["disabled"]):
            raise ValueError
    except (TypeError, ValueError, tomllib.TOMLDecodeError):
        raise inline from None
    return result


def grok_telemetry_off(text):
    """The Grok config with its `[telemetry]` table replaced by one that turns the external
    OpenTelemetry stream and trace upload off. Set, not dropped: a config file outranks the
    system's managed one, which could turn them on."""
    span = table_span(text, "telemetry")
    if span:
        text = text[:span[0]] + text[span[2]:]
    if "telemetry" in tomllib.loads(text):
        raise ValueError("The Grok config writes `telemetry` as an inline table, a dotted key or a subtable. Write it as "
                         "a [telemetry] table of plain values for the run")
    result = (text.rstrip("\n") + "\n\n" if text.strip() else "") + GROK_TELEMETRY
    if tomllib.loads(result)["telemetry"] != dict(otel_enabled=False, trace_upload=False):
        raise ValueError("Could not switch Grok's telemetry off in its config")
    return result


def grok_pinned(path=None):
    """Stop the run when the system's Grok requirements pin the external telemetry stream or trace
    upload on: a pin holds against the config copy and the environment this harness sets."""
    path = Path(path or GROK_REQUIREMENTS)
    if not os.path.lexists(path):
        return
    try:
        table = tomllib.loads(path.read_text()).get("telemetry") or {}
    except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError, AttributeError) as exc:
        raise ValueError(f"{path} cannot be read ({exc}): whether it pins Grok's telemetry on is not known, so Grok "
                         "cannot run here") from exc
    pinned = [key for key in ("otel_enabled", "trace_upload") if key in table and table[key] is not False]
    if pinned:
        raise ValueError(f"{path} pins Grok's {' and '.join(pinned)} on: a Grok trial would send the run to a collector. "
                         "Run without Grok on this machine")


def grok_env(env):
    """A Grok trial's environment: no exporter, trace upload or log file of the user's (GROK_LOG_FILE is
    used verbatim, so it could point into the real profile), the external stream switched off."""
    for key in [k for k in env if k.startswith("OTEL_") or k in GROK_QUIET]:
        del env[key]
    env.update(GROK_EXTERNAL_OTEL="0", GROK_TELEMETRY_TRACE_UPLOAD="0")
    return env


def prepare_grok(source, dest, folder, names):
    """A Grok home for one version: a copy of the sign-in file (deleted first on every cleanup), the
    user's config with the plugin names and the telemetry switched off, a trust file that trusts the
    version's test folder and nothing else, and a copy of the user's instructions. The user's own
    Grok home is never written. Each trial runs on a fresh copy of this one (fresh_home)."""
    dest.mkdir(mode=0o700)
    config = source / "config.toml"
    (dest / "config.toml").write_text(grok_telemetry_off(grok_config(config.read_text() if config.is_file() else "", names)))
    (dest / "trusted_folders.toml").write_text(f"[folders.{json.dumps(str(folder), ensure_ascii=False)}]\n"
                                               f"trusted = true\ndecided_at = {int(time.time())}\n")
    auth = source / "auth.json"
    if auth.is_file():
        shutil.copyfile(auth, dest / "auth.json")
        (dest / "auth.json").chmod(0o600)
    if (source / "AGENTS.md").is_file():
        shutil.copyfile(source / "AGENTS.md", dest / "AGENTS.md")  # a copy: a write through it never reaches yours


def fresh_home(template):
    """A writable home for one trial, copied from the version's prepared one (sign-in copy
    included), next to it in the work area: no trial sees another's sessions or settings. Its name
    matches the template's pattern, so every cleanup deletes it with the other copied credentials."""
    home = Path(tempfile.mkdtemp(prefix=template.name + ".", dir=template.parent))
    shutil.copytree(template, home, symlinks=False, dirs_exist_ok=True)
    return home


def exclusive_move(src, dst):
    """Publish without replacing a file or even an empty directory created during the run."""
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        rc = libc.renamex_np(os.fsencode(src), os.fsencode(dst), 4)
    else:
        rc = libc.renameat2(-100, os.fsencode(src), -100, os.fsencode(dst), 1)
    if rc:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), str(dst))


def erase(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


HOMES = ("codexhome-*", "grokhome-*")  # the Codex and Grok homes of a work area: they hold copied credentials
# Deletes a work area's copied credentials once the harness is gone, a `kill -9` included: it waits on
# a pipe whose only write end the harness holds, like an agent's watcher. The journal undoes the rest.
SWEEP = """import os, shutil, sys
from pathlib import Path
while os.read(int(sys.argv[1]), 1):
    pass
for home in [home for pattern in HOMES for home in Path(sys.argv[2]).glob(pattern)]:
    try:
        shutil.rmtree(home) if home.is_dir() and not home.is_symlink() else home.unlink()
    except OSError:
        pass
""".replace("HOMES", repr(HOMES))


def sweeper(work):
    """SWEEP for `work`, in a session of its own, and the write end of its pipe: closing it runs it."""
    lifeline, held = os.pipe()
    try:
        proc = subprocess.Popen([sys.executable, "-I", "-S", "-c", SWEEP, str(lifeline), str(work)], start_new_session=True,
                                pass_fds=(lifeline,), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except BaseException:
        os.close(held)
        raise
    finally:
        os.close(lifeline)
    return proc, held


def move(src, dst, staging, holding=None):
    """Across disks, take the file out of circulation before copying its contents."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        exclusive_move(src, dst)
    except OSError as exc:
        if exc.errno != errno.EXDEV:
            raise
        if holding:
            exclusive_move(src, holding)
            src = holding
        if src.is_dir() and not src.is_symlink():
            shutil.copytree(src, staging, symlinks=True)
        else:
            shutil.copy2(src, staging, follow_symlinks=False)
        exclusive_move(staging, dst)
        erase(src)


def work_dir(out):
    """The private work area of one results folder: outside every checkout and outside the
    results, so an agent that looks around its own folder finds no earlier run. The hash keeps two
    runs with the same id (two plugins started in the same minute) apart. A relative
    XDG_CACHE_HOME is ignored, as the XDG spec says: it would follow the folder the run starts in."""
    return work_root() / f"{out.name}-{hashlib.sha256(os.fsencode(out)).hexdigest()[:8]}"


def work_root():
    cache = os.environ.get("XDG_CACHE_HOME")
    return Path(cache if cache and cache.startswith("/") else Path.home() / ".cache") / "atlas" / "compound" / "eval-work"


def check_work(work, folders=()):
    """Refuse a work area where the sign-in copies it gets (Codex's and Grok's auth.json) could be
    committed or installed: inside a plugin folder (an install copies it whole), inside one of
    `folders` (the configured checkouts, the plugin's source, the versions' folders), or inside any
    Git checkout, one that ignores it included. Links are followed first."""
    real = Path(os.path.realpath(work))
    plugin = cc.plugin_folder_of(real)
    inside = [folder for folder in folders if folder and real.is_relative_to(Path(os.path.realpath(folder)))]
    why = (f"inside the plugin folder {plugin}" if plugin else
           f"inside {inside[0]}, a checkout or a plugin folder of this run" if inside else
           "inside a Git checkout" if cc.inside_checkout(real) else None)
    if why:
        raise ValueError(f"The eval work area {real} is {why}: the copied sign-ins would sit where Git could commit them "
                         "or an install could copy them. Point XDG_CACHE_HOME at a folder outside every checkout and "
                         "plugin folder, or unset it")


def same(a, b):
    """Whether two paths hold the same thing: the same entries (files, folders, links) at the same
    relative paths, with the same types, modes, link targets and file bytes."""
    def entry(path):
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode):
            return "link", os.readlink(path)
        if stat.S_ISREG(info.st_mode):
            return "file", stat.S_IMODE(info.st_mode), hashlib.sha256(path.read_bytes()).digest()
        return stat.S_IFMT(info.st_mode), stat.S_IMODE(info.st_mode)

    def state(root):
        found = {".": entry(root)}
        if root.is_dir() and not root.is_symlink():
            for folder, dirs, files in os.walk(root):  # a link to a folder is listed, never followed
                for name in dirs + files:
                    path = Path(folder) / name
                    found[path.relative_to(root).as_posix()] = entry(path)
        return found
    try:
        return state(a) == state(b)
    except OSError:
        return False


def started(pid):
    """When a process started, as `ps` prints it; None when there is no such process. A process
    id alone says nothing (ids are reused): the id and the start time together name one process.
    Raises OSError when `ps` cannot say."""
    try:
        done = subprocess.run(["ps", "-p", str(pid), "-o", "lstart="], capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL, env=dict(os.environ, LC_ALL="C"))
    except (OSError, subprocess.SubprocessError) as exc:
        raise OSError(f"ps cannot say whether process {pid} runs: {exc}") from exc
    if done.stdout.strip():
        return done.stdout.strip()
    if done.returncode not in (0, 1):  # exit code 1 and no line: no such process
        raise OSError(f"ps cannot say whether process {pid} runs (exit code {done.returncode})")
    return None


def birth(pid):
    """The start time to record for a child just launched; None when `ps` cannot say. A child on
    record without one keeps a killed run's journal for as long as its process id is in use."""
    try:
        return started(pid)
    except OSError:
        return None


class Journal:
    """Every change outside the results folder, written down before it is made and undone in
    reverse. The journal lives in the results folder: a cache is no place for a record that
    brings the user's files back."""

    def __init__(self, out, work=None):
        """`work` is this results folder's own work area: derived from the folder, or what this
        machine's registry recorded for it. Never a path read from the folder's own files, which
        may have been copied from another results folder."""
        self.out = out
        self.path = out / "journal.json"
        self.entries = load_json(self.path) if self.path.exists() else []
        self.work = Path(work) if work else work_dir(out)
        self.lock = threading.RLock()  # trials record their agent process from their own threads
        self.sweep = None  # the work area's sweeper, from its entry to the undo

    def add(self, action, **fields):
        entry = dict(action=action, **{k: str(v) if isinstance(v, Path) else v for k, v in fields.items()})
        with self.lock:
            self.entries.append(entry)
            write_json(self.path, self.entries)
        if action == "work" and not self.sweep:
            self.sweep = sweeper(self.work)
        return entry

    def drop(self, entry):
        with self.lock:
            self.entries = [e for e in self.entries if e is not entry]
            write_json(self.path, self.entries)

    def homes(self):
        """The Codex and Grok homes of this run's own work area: they hold copied credentials."""
        return [home for pattern in HOMES for home in self.work.glob(pattern)]

    def held(self):
        """(where it was, where it is kept) for every path of the user's that this run still holds."""
        return [(e["path"], e["saved"]) for e in self.entries if e["action"] == "hide" and os.path.lexists(e["saved"])]

    def alive(self):
        """(running, unknown): the agent processes this run started that still run (same id, same
        start time), and the ones whose state cannot be established (no start time on record while
        the id is in use, or `ps` failed). Either keeps the journal."""
        running, unknown = [], []
        for e in self.entries:
            if e["action"] != "child":
                continue
            try:
                now_ = started(e["pid"])
            except OSError:
                unknown.append(e["pid"])
                continue
            if now_ and not e.get("started"):
                unknown.append(e["pid"])
            elif now_ and now_ == e["started"]:
                running.append(e["pid"])
        return running, unknown

    def undo(self):
        # Copied credentials go first, whatever else fails (a full disk can stop the journal write).
        for home in self.homes():
            try:
                erase(home)
            except OSError as exc:
                LOG.error("CLEANUP REQUIRED: delete %s (copied credentials): %s", home, exc)
        if self.sweep:
            proc, held = self.sweep
            self.sweep = None
            os.close(held)
            proc.wait()
        running, unknown = self.alive()
        if running or unknown:
            # Never restore files or erase folders under an agent that still works on them, and never
            # signal a process from a record: the user stops it.
            done = ("The copied credentials were deleted; nothing else was restored." if not self.homes()
                    else "Nothing was restored, and the copied credentials could not all be deleted.")
            if running:
                LOG.error("CLEANUP REQUIRED: an agent of the interrupted run is still running (process %s). Stop it "
                          "(kill %s), then run --cleanup again. %s", ", ".join(map(str, running)),
                          " ".join(map(str, running)), done)
            if unknown:
                LOG.error("CLEANUP REQUIRED: cannot tell whether process %s is an agent of the interrupted run (no start "
                          "time on record, or `ps` failed). Make sure it is not, then run --cleanup again; if it is "
                          "another program, remove its `child` entry from %s. %s", ", ".join(map(str, unknown)),
                          self.path, done)
            return False
        pending = []
        for entry in reversed(self.entries):
            try:
                self.undo_one(entry)
            except (OSError, subprocess.SubprocessError, ValueError) as exc:
                LOG.error("CLEANUP REQUIRED: %s: %s", entry, exc)
                pending.append(entry)
        with self.lock:
            self.entries = pending[::-1]
            write_json(self.path, self.entries)
        return not pending and not self.homes()

    def ours(self, e):
        """Refuse a `hide` or `index` entry that is not this results folder's own: its kept copy must
        be in this folder's hidden/ (for `hide`, under the relative path of the file it stands for,
        with a staging name this harness makes). A journal copied from another results folder names that
        folder's paths, and is never acted on here."""
        saved, path = Path(e["saved"]), Path(e["path"])
        try:
            rel = saved.relative_to(self.out / "hidden")
        except ValueError:
            rel = None
        good = (rel is not None and rel.parts and ".." not in rel.parts and path.is_absolute() and ".." not in path.parts
                and (e["action"] != "hide" or (path.parts[-len(rel.parts):] == rel.parts
                                               and re.fullmatch(re.escape(STAGE) + "[0-9a-f]{32}", str(e.get("stage", ""))))))
        if not good:
            raise ValueError(f"Not an entry of this results folder (was its journal copied from another one?): {e['action']} "
                             f"{e['saved']}. If no run of yours holds that file, remove the entry from {self.path}")

    def undo_one(self, e):
        action, path = e["action"], Path(e["path"])
        if action in ("hide", "index"):
            self.ours(e)
        if action == "work":
            if path != self.work or path.parent.name != "eval-work":
                raise ValueError(f"Not the work area of this results folder: {path}")
            erase(path)
        elif action == "child":
            pass  # alive() found it gone
        elif action == "index":
            if os.path.lexists(e["saved"]):
                raise ValueError("Waiting for the hidden files to be restored")
            git(path, "update-index", "--no-skip-worktree", "--", *e["files"])
        elif action == "hide":
            saved = Path(e["saved"])
            stage = e["stage"]
            if path.parent.resolve() != path.parent:
                raise ValueError(f"RESTORE CONFLICT: parent of {path} is now a symlink; kept {saved}")
            outbound = saved.with_name(stage)
            inbound = path.with_name(stage + "-return")
            holding = path.with_name(stage)
            erase(outbound)
            erase(inbound)
            if os.path.lexists(holding):
                # Across disks the original waits here while its copy is made. It goes only when the
                # copy at `saved` is this run's own, complete copy: anything else there is not ours.
                if os.path.lexists(saved) and same(holding, saved):
                    erase(holding)
                elif not os.path.lexists(path):
                    exclusive_move(holding, path)
                elif not os.path.lexists(saved):
                    move(holding, saved, outbound)
                else:
                    raise FileExistsError(f"RESTORE CONFLICT: kept the original at {holding}; {path} and {saved} "
                                          "both exist and neither is its copy")
            if os.path.lexists(saved):
                if not os.path.lexists(path):
                    move(saved, path, inbound)
                elif same(saved, path):
                    erase(saved)  # the restore was complete: only the kept copy was left to remove
                else:
                    raise FileExistsError(f"RESTORE CONFLICT: {path} exists and differs from {saved}; kept both. "
                                          "Remove the one you do not want, then run --cleanup again")
        else:
            # An entry this version of the harness does not write (an earlier one edited Grok's own
            # trust file and session folders): kept, never dropped unread.
            raise ValueError(f"A `{action}` entry, written by an earlier version of this harness: undo it with "
                             "the version that wrote it, or by hand, then remove it from the journal")


def hide_paths(workspace, out, paths, journal):
    unique = set()
    for name in paths:
        rel = Path(name)
        if rel.is_absolute() or ".." in rel.parts or ".git" in rel.parts or not rel.parts:
            raise ValueError(f"Expected a path below the workspace: {name}")
        src = workspace / rel
        if src.parent.resolve() != src.parent or not os.path.lexists(src):
            raise ValueError(f"Missing path or symlinked parent: {src}")
        unique.add(rel)
    for rel in sorted(unique):
        if any(p in unique for p in rel.parents):
            continue
        src, saved = workspace / rel, out / "hidden" / rel
        if os.path.lexists(saved):
            raise FileExistsError(f"Hidden copy already exists: {saved}")
        if subprocess.run(["git", "--no-optional-locks", "-C", workspace, "rev-parse", "--is-inside-work-tree"],
                          capture_output=True, env=cc.git_env()).returncode == 0:
            listing = git(workspace, "--literal-pathspecs", "ls-files", "-v", "-z", "--", rel)
            files = [s[2:] for s in listing.split("\0") if s and s[0].upper() != "S"]
            if files:
                journal.add("index", path=workspace, files=files, saved=saved)
                git(workspace, "update-index", "--skip-worktree", "--", *files)
        stage = STAGE + uuid.uuid4().hex
        journal.add("hide", path=src, saved=saved, stage=stage)
        move(src, saved, saved.with_name(stage), holding=src.with_name(stage))


def same_value(a, b):
    """Config values compared as folders when they look like paths."""
    def norm(v):
        return os.path.realpath(os.path.expanduser(v)) if v.startswith(("/", "~")) else v
    return a is not None and b is not None and norm(a) == norm(b)


def run_config(spec, workspace, dest, path=None):
    """The agents' own Atlas config file: the keys the suite asks for, with {workspace} filled in.
    A key in `config_inherit` is copied from the user's config only when that config already
    agrees with every `config` value (the user's own setup points at the same workspace): a
    search index belongs to one folder. One key at a time, never the whole file."""
    wanted = {key: suites.fill(str(value), workspace) for key, value in spec.get("config", {}).items()}
    lines = [f"{key}={shlex.quote(value)}" for key, value in wanted.items()]
    if wanted and all(same_value(cc.read_key(key, path=path), value) for key, value in wanted.items()):
        for key in spec.get("config_inherit", []):
            value = cc.read_key(key, path=path)
            if value is not None:
                lines.append(f"{key}={shlex.quote(value)}")
    dest.write_text("".join(line + "\n" for line in lines))


def prepare_version(work, name, version, agents, codex_source, grok_source, off, plugin):
    """One test folder per version: a git repository of its own, the version's skills linked for
    Codex and Grok, and a home of its own for each of them: Codex with the installed ids switched
    off, Grok with the plugin's own name and the installed ids switched off and the test folder
    trusted. Each trial then works in a fresh subfolder of the test folder."""
    home = work / f"home-{name}"
    home.mkdir()
    git(home, "init", "-q")
    for folder in (home / ".agents/skills", home / ".grok/skills"):
        folder.mkdir(parents=True)
        for skill, path in (vs.skills(version["folder"]) if version["folder"] else {}).items():
            (folder / skill).symlink_to(path)
    if "codex" in agents:
        prepare_codex(codex_source, work / f"codexhome-{name}", off)
    if "grok" in agents:
        prepare_grok(grok_source, work / f"grokhome-{name}", home, grok_names(plugin, off))
    return home


def workspace_copies(cwd, folder, plugin):
    """Antigravity's workspace is its working folder, and the only thing the harness can point at the
    version under test: no home of its own (it signs in from your home), no plugin switch. The
    version's skills are copied into `.agents/skills` and the version itself into
    `.agents/plugins/<plugin>`: `agy` skips a skill that is a link to a folder outside the workspace.
    The copies sit in the trial's working folder, inside the run's work area, so the journal's
    `work` entry removes them with it after a kill. Returns the copied folders, relative to `cwd`,
    which the trial's file listing leaves out."""
    skills, plugins = cwd / ".agents/skills", cwd / ".agents/plugins"
    skills.mkdir(parents=True)
    plugins.mkdir()
    copied = []
    if folder:
        for skill, path in vs.skills(folder).items():
            shutil.copytree(path, skills / skill, symlinks=True)
            copied.append(f".agents/skills/{skill}")
        shutil.copytree(folder, plugins / plugin, symlinks=True)
        copied.append(f".agents/plugins/{plugin}")
    return copied


def grok_names(plugin, off):
    """Grok switches plugins off by name: the plugin's own, whatever is installed elsewhere, and
    the names of the other ids to switch off."""
    return sorted({plugin, *(i.split("@")[0] for i in off)})


# How an agent or a judge starts: in a process group of its own, through this short Python program.
# It forks a watcher, then becomes the agent. The watcher waits on a pipe whose only write end the
# harness holds, and kills the group when that end closes: when the trial ends (a grandchild that
# outlived the agent's CLI goes with it), and when the harness dies, a `kill -9` included. The
# watcher starts WATCH, so its arguments are that program and the pipe's number, none of the trial's.
WATCH = """import os, signal, sys
fd = int(sys.argv[1])
while os.read(fd, 1):
    pass
os.killpg(0, signal.SIGKILL)
"""
GUARD = """import os, signal, sys
signal.pthread_sigmask(signal.SIG_SETMASK, ())  # the harness blocks a few signals while it starts this
fd = int(sys.argv[1])
if os.fork() == 0:
    try:
        null = os.open(os.devnull, os.O_RDWR)
        for n in (0, 1, 2):
            os.dup2(null, n)
        try:
            os.execv(sys.executable, [sys.executable, "-I", "-S", "-c", WATCH, str(fd)])
        except OSError:
            pass
        while os.read(fd, 1):
            pass
        os.killpg(0, signal.SIGKILL)
    finally:
        os._exit(0)
os.close(fd)
try:
    os.execvp(sys.argv[2], sys.argv[2:])
except OSError as exc:
    sys.stderr.write(f"{sys.argv[2]}: {exc.strerror}\\n")
    os._exit(127)
""".replace("WATCH", repr(WATCH))
GONE = 5  # seconds the harness waits for an agent's group to be gone at the end of its trial
HELD = {signal.SIGINT, signal.SIGTERM, signal.SIGHUP}  # held back from the start to the journal entry


@contextlib.contextmanager
def supervised(argv, journal=None, path=None, **popen):
    """Start `argv` under GUARD, in a group of its own, and write it in the journal, in one scope:
    whatever fails or stops the harness from the start on (the journal write, an interrupt), the
    group is ended (the watcher's pipe is closed) and waited for before the error goes on. The
    signals in HELD wait until the entry is written, so none lands between the two, and again
    while the group is ended on the way out; the guard clears the mask the agent would inherit.
    On the way out the journal entry goes."""
    lifeline, held = os.pipe()  # neither end is inherited: the guard gets `lifeline` by pass_fds
    proc = child = None
    mask = signal.pthread_sigmask(signal.SIG_BLOCK, HELD)
    try:
        try:
            proc = subprocess.Popen([sys.executable, "-I", "-S", "-c", GUARD, str(lifeline), *map(str, argv)],
                                    start_new_session=True, pass_fds=(lifeline,), **popen)
        finally:
            os.close(lifeline)
        child = journal.add("child", path=path, pid=proc.pid, started=birth(proc.pid)) if journal else None
        signal.pthread_sigmask(signal.SIG_SETMASK, mask)  # a signal held back is raised here, inside the scope
        yield proc
    finally:
        signal.pthread_sigmask(signal.SIG_BLOCK, HELD)
        try:
            os.close(held)
            if proc is not None:
                end_group(proc)
        finally:
            try:
                if child:
                    journal.drop(child)
            finally:
                signal.pthread_sigmask(signal.SIG_SETMASK, mask)  # a signal held back is raised here, after the cleanup


def end_group(proc):
    """Wait for a group whose watcher was told to end it; kill it when the watcher did not. The
    watcher is a member, so the group id is not reused while one of its processes is left."""
    proc.poll()
    deadline = time.monotonic() + GONE
    try:
        while time.monotonic() < deadline:
            os.killpg(proc.pid, 0)
            time.sleep(.02)
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    except PermissionError:
        pass  # a sandbox that hides a vanished group
    proc.wait()


def stop_group(proc):
    try:
        os.killpg(proc.pid, signal.SIGTERM)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            proc.poll()
            try:
                os.killpg(proc.pid, 0)
            except PermissionError:
                # A sandbox may hide a vanished group. Still attempt escalation at the deadline.
                pass
            time.sleep(.05)
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    except PermissionError:
        if proc.poll() is None:
            raise
    proc.wait()


def capture(argv, cwd, env, base, timeout, stop, journal=None):
    """A silent child, partial line or grandchild holding stdout must still time out. The child is
    written in the journal while it runs, and runs under a watcher (supervised): its whole group
    ends with the trial, and with the harness if the harness is killed."""
    start = time.monotonic()
    expired = False
    rc = -1
    with artifact(base, ".jsonl").open("wb") as raw, artifact(base, ".times").open("w") as times, (
            artifact(base, ".stderr").open("wb")) as err:
        with supervised(argv, journal, base, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                        stderr=err) as proc, proc.stdout, selectors.DefaultSelector() as poll:
            try:
                poll.register(proc.stdout, selectors.EVENT_READ)
                pending = b""
                while poll.get_map() or proc.poll() is None:
                    remaining = start + timeout - time.monotonic()
                    if stop.is_set() or remaining <= 0:
                        expired = True
                        stop_group(proc)
                        break
                    if not poll.select(min(.2, remaining)):
                        continue
                    chunk = os.read(proc.stdout.fileno(), 65536)
                    if not chunk:
                        poll.unregister(proc.stdout)
                        continue
                    offset = time.monotonic() - start
                    raw.write(chunk)
                    times.write(f"{offset:.2f}\n" * chunk.count(b"\n"))
                    raw.flush()
                    times.flush()
                    pending = chunk[-1:]
                if pending and pending != b"\n":
                    times.write(f"{offset:.2f}\n")
                rc = proc.wait()
            except BaseException:
                stop_group(proc)
                raise
    elapsed = time.monotonic() - start
    with artifact(base, ".stderr").open("rb") as err, artifact(base, ".jsonl").open("rb") as raw:
        quota = any(QUOTA.search(line) for stream in (err, raw) for line in stream)
    # Only a failed run can be a quota failure: files and answers may mention rate limits.
    status = "timeout" if expired else "ok" if rc == 0 else "quota" if quota else "error"
    return dict(rc=rc, secs=round(elapsed, 2), status=status)


def smoke_ok(answer, calls, skill, folder, agent="claude", cwd=None):
    """The named skill resolves inside the version under test, and only there. Codex, Grok and
    Antigravity list no plugins, so for them a path in the answer is not enough: a tool call must
    have read that version's SKILL.md (a read tool's path in Grok and Antigravity, a read program's
    operand in Codex's shell). For the no-plugin arm (folder None) the check is the opposite: there is an
    answer, and the skill cannot be loaded from anywhere."""
    paths = {os.path.expanduser(p) for p in re.findall(r"""(?:^|[\s(`"'])(~?/[^\n`"'<>]*?/SKILL\.md)(?=$|[\s)`"',.;])""", answer)
             if Path(p).parent.name == skill}
    loads = [c for c in calls if loads_skill(c, skill) and succeeded(c)]
    if folder is None:
        return bool(answer.strip()) and not loads and not any(Path(p).is_file() for p in paths)

    def inside(path):
        return path.is_file() and path.resolve().is_relative_to(Path(folder).resolve())

    if len(paths) != 1 or not inside(Path(paths.pop())):
        return False
    if canonical(agent) in SKILLS_ONLY:
        # Grok and Antigravity have a read tool: its path argument is the evidence. Codex reads files
        # only through its shell, so there the evidence is a read program's own operand (shell_reads).
        read = [Path(os.path.expanduser(p)) for c in loads for p in skill_paths(c, skill)
                if canonical(agent) == "codex" or c["tool"].lower() in READ_TOOLS]
        return any(inside(p if p.is_absolute() else Path(cwd or ".") / p) for p in read)
    return True


def snapshot(cwd, limit=5000, skip=()):
    """The files a trial left in its working folder, as paths relative to it, without the folders
    in `skip` (relative to it too)."""
    found = []
    for root, dirs, files in os.walk(cwd):
        rel = Path(root).relative_to(cwd)
        dirs[:] = sorted(d for d in dirs if d != ".git" and (rel / d).as_posix() not in skip)
        found += [(Path(root) / name).relative_to(cwd).as_posix() for name in sorted(files)]
        if len(found) >= limit:
            break
    return found[:limit]


def trial(run, base, agent, name, case, rep, prompt, stop, files=None, skill=None):
    """One agent run in a fresh working folder of its own, below the version's test folder."""
    version = run.versions[name]
    cwd = run.work / f"home-{name}" / (base.name if case else f"smoke-{agent}")
    erase(cwd)
    cwd.mkdir()
    home = None
    try:
        for rel, text in (files or {}).items():
            (cwd / rel).parent.mkdir(parents=True, exist_ok=True)
            (cwd / rel).write_text(text)
        env = agent_env(run.work / "atlas.env", run.env)
        if agent == "codex":
            home = fresh_home(run.work / f"codexhome-{name}")
            env["CODEX_HOME"] = str(home)
        if agent == "grok":
            home = fresh_home(run.work / f"grokhome-{name}")
            env["GROK_HOME"] = str(home)
            grok_env(env)  # after the suite's own variables
        copied = workspace_copies(cwd, version["folder"], run.plugin) if agent == "antigravity" else []
        # What this trial is handed, and the hashes it must still have when it ends: the version's
        # copy, or for Antigravity the copies in its own working folder.
        used = ({cwd / rel: run.digests[name] if rel.startswith(".agents/plugins/") else run.skill_digests[name][Path(rel).name]
                 for rel in copied} if agent == "antigravity" else {version["folder"]: run.digests[name]} if version["folder"] else {})
        argv = command(agent, prompt, cwd, version["folder"], run.workspace, run.models.get(agent), run.settings)
        LOG.info("Starting %s", base.name)
        meta = dict(agent=agent, version=name, case=case, rep=rep, started=now(), machine=run.machine)
        meta.update(capture(argv, cwd, env, base, run.timeout, stop, run.journal))
        record = parse(agent, artifact(base, ".jsonl"), artifact(base, ".times"))
        meta["model"] = record.get("model") or run.effective[agent]
        if stop.is_set() and meta["status"] == "timeout" and meta["secs"] < run.timeout:
            # Cut by the run's own stop, not by its time limit: this trial has no result.
            LOG.info("STOPPED %s", base.name)
            return dict(meta, status="stopped"), record
        write_json(artifact(base, ".record.json"), record)
        write_json(artifact(base, ".files.json"), snapshot(cwd, skip=copied))
        meta["isolated"] = isolation(agent, record, run.plugin, version["folder"], run.off)
        # Checked before the marker is written: a result stands only with the version it was run on.
        meta["tree_ok"] = all(vs.tree_digest(folder) == digest for folder, digest in used.items())
        if meta["status"] == "ok" and not meta["tree_ok"]:
            meta.update(status="error", reason="changed")
        elif meta["status"] == "ok" and not record["session_ok"]:
            # Exit code 0 is no result: the stream must show that the session reached its end.
            meta.update(status="error", reason="session")
        elif meta["status"] == "ok" and meta["isolated"] is False:
            meta.update(status="error", reason="isolation")
        elif case is None and meta["status"] == "ok" and not (
                smoke_ok(record["answer"], record["calls"], skill, (cwd / ".agents") if copied else version["folder"], agent, cwd) if skill
                else meta["isolated"] is True and bool(record["answer"].strip())):
            meta.update(status="error", reason="smoke")
    finally:
        erase(cwd)
        if home:
            erase(home)
    write_json(artifact(base, ".meta.json"), meta)
    LOG.info("%s %s (%.2fs)", meta["status"].upper(), base.name, meta["secs"])
    return meta, record


def planned(run):
    return [(agent, name, case["id"], rep + 1) for agent in run.agents for case in run.cases
            for rep in range(run.reps) for name in run.versions]


def marker(path):
    """The status a trial's marker records; None when there is none, it cannot be read or it is not
    a terminal status (the trial is then pending, and runs again)."""
    try:
        status = load_json(path)["status"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return status if status in TERMINAL else None


def counts(out, plan):
    done = Counter()
    for agent, name, case, rep in plan:
        status = marker(out / "raw" / "runs" / f"{agent}-{name}-{case}-r{rep}.meta.json")
        if status:
            done[status] += 1
    return dict(done)


def jobs(run, stop):
    failed_smoke = set()
    smoke = {}
    for agent in run.agents:
        for name in run.versions:
            if run.skip_smoke:
                continue
            base = run.out / "raw" / "smoke" / f"{agent}-{name}"
            prompt = SMOKE.format(skill=run.smoke_skill) if run.smoke_skill else READY
            meta, record = trial(run, base, agent, name, None, 0, prompt, stop, skill=run.smoke_skill)
            smoke[f"{agent}/{name}"] = meta["status"]
            if meta["status"] != "ok":
                failed_smoke.add((agent, name))
                LOG.error("SMOKE FAILED %s: %s", base.name, record["answer"] or "(empty answer)")
    earlier = load_json(run.out / "manifest.json").get("smoke") or {}
    if run.skip_smoke:
        # No check this time: the arms of this start keep no evidence from an earlier one.
        arms = {f"{agent}/{name}" for agent in run.agents for name in run.versions}
        smoke = {k: v for k, v in earlier.items() if k not in arms} or None
        update(run.out, smoke=smoke)
    else:
        update(run.out, smoke={**earlier, **smoke})

    def paired(agent, case, rep):
        for name in run.versions:
            if stop.is_set():
                continue
            base = run.out / "raw" / "runs" / f"{agent}-{name}-{case['id']}-r{rep}"
            path = artifact(base, ".meta.json")
            if path.exists():
                previous = marker(path)
                # A result stands when its evidence does: an `ok` marker without its stream record
                # and its file listing, or without the check that its version was unchanged at its
                # end, is run again, like a trial that never ran.
                if (previous == "ok" and evidence(base) is not None and load_json(path).get("tree_ok") is True) or (
                        previous not in (None, "ok", "skipped") and not run.retry_failed):
                    continue
                path.unlink()
            if (agent, name) in failed_smoke:
                # A planned trial always gets a result: this one says why it never ran.
                write_json(path, dict(agent=agent, version=name, case=case["id"], rep=rep, started=now(),
                                      machine=run.machine, rc=None, secs=0, status="skipped", reason="smoke"))
                continue
            trial(run, base, agent, name, case["id"], rep, suites.assemble(run.spec, case, run.workspace), stop,
                  files=case["files"])

    with concurrent.futures.ThreadPoolExecutor(run.parallel) as pool:
        try:
            futures = [pool.submit(paired, agent, case, i + 1)
                       for agent in run.agents for case in run.cases for i in islice(count(), run.reps)]
            for future in concurrent.futures.as_completed(futures):
                future.result()
                update(run.out, counts=counts(run.out, run.plan))
        finally:
            stop.set()
    return failed_smoke


REASONS = {"session": "the stream never showed the end of the session",
           "changed": "the copy of the version the trial was handed changed during the trial",
           "isolation": "the CLI loaded another copy of the plugin, or a switched-off one",
           "smoke": "the smoke check found no load of the skill from the version under test (see SMOKE FAILED above)"}


def summary(run, smoke):
    rows = [(load_json(p), p) for p in sorted((run.out / "raw" / "runs").glob("*.meta.json"))]
    LOG.info("Agent / version | ok | timeout | error | quota | skipped | smoke failed")
    for agent in run.agents:
        for name in run.versions:
            tally = Counter(m["status"] for m, _ in rows if (m["agent"], m["version"]) == (agent, name))
            LOG.info("%s / %s | %d | %d | %d | %d | %d | %s", agent, name, tally["ok"], tally["timeout"],
                     tally["error"], tally["quota"], tally["skipped"], "YES" if (agent, name) in smoke else "-")
    for agent, name in sorted(smoke):
        p = run.out / "raw" / "smoke" / f"{agent}-{name}.meta.json"
        rows.append((load_json(p), p))
    failed = False
    for meta, path in rows:
        if meta["status"] != "ok":
            failed = True
            if meta["status"] == "skipped":
                continue
            if meta.get("reason") in REASONS:
                # The agent ended well and a check of its result failed: its stderr (a CLI's warnings) is not why.
                why = REASONS[meta["reason"]]
            else:
                stderr = path.with_name(path.name.removesuffix(".meta.json") + ".stderr")
                lines = stderr.read_text(errors="replace").splitlines() if stderr.exists() else []
                why = lines[-1] if lines else "(no stderr)"
            LOG.error("FAILED %s %s: %s", path.name, meta["status"], why)
    return int(failed)


def update(out, **fields):
    """Rewrite the manifest whole, renamed into place: a reader never sees half of it."""
    path = out / "manifest.json"
    manifest = load_json(path) if path.exists() else {}
    manifest.update(fields)
    write_json(path, manifest)
    return manifest


def is_run(out):
    """Whether a folder is a run of this harness: its manifest names the harness, or this machine's
    registry lists the folder (a run killed before its manifest was written). A journal alone is not enough."""
    try:
        manifest = load_json(out / "manifest.json") if (out / "manifest.json").is_file() else {}
        entry = registry(create=False) / registry_name(out)
        listed = entry.is_file() and load_json(entry).get("out") == str(out)
    except (OSError, ValueError, AttributeError):
        return False
    named = isinstance(manifest, dict) and str(manifest.get("harness", "")).split("/")[0] == HARNESS.split("/")[0]
    return named or listed


def mark_stopped(out, status, **fields):
    """A run that did not reach its end: `interrupted` or `failed`, and never complete."""
    path = out / "manifest.json"
    if path.exists() and load_json(path).get("status") == "running":
        update(out, status=status, complete=False, ended=now(), **fields)


def cli_version(agent, scratch=None):
    """The CLI's version line. Codex writes into its home even for `--version`: it gets `scratch`
    (an empty folder of the work area) as its home, never yours."""
    binary = {"claude": "claude", "codex": "codex", "grok": "grok", "antigravity": "agy"}[agent]
    env = dict(os.environ, CODEX_HOME=str(scratch)) if agent == "codex" and scratch else None
    try:
        text = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=30,
                              stdin=subprocess.DEVNULL, env=env).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    return text.strip().splitlines()[0] if text.strip() else None


def measured_checkout(plugin, repo=None):
    """The main checkout a run measures: the one --repo names, else the first configured checkout
    that lists the plugin; None when there is neither. Two checkouts may list the same plugin (a
    repository and its fork): the results and the summary go to the one measured, never to the
    first one the config names."""
    if repo:
        return cc.main_checkout(vs.checkout(Path(repo).expanduser()))
    source = cc.plugin_source(plugin)
    return source[1] if source else None


def results_root(plugin, create, checkout=None):
    """<checkout>/.compound/.local/<plugin>/evals/<machine> for the measured checkout (its main
    checkout's, so a worktree shares it; the state folder for a checkout whose root is the plugin or
    that no ATLAS_COMPOUND_REPO line names: compound_config.private_base); with no checkout,
    compound's own data folder. The machine tag is in the path, so results from several machines
    merge without one overwriting another."""
    if checkout:
        return cc.private_dir(checkout, plugin, "evals", cc.machine(), create=create)
    root = cc.data_dir(create=create) / "evals" / cc.safe_name(plugin) / cc.machine()
    if create:
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
    return root


def default_out(plugin, suite=None, run_id=None, checkout=None):
    """The results folder of a run in the measured checkout (measured_checkout). A new run gets a
    folder no other run has: the second it starts, its suite and a random suffix, made here and
    never shared. A run id that is given must exist."""
    checkout = checkout or measured_checkout(plugin)
    if run_id:
        if Path(run_id).name != run_id or run_id in (".", ".."):
            raise ValueError(f"Not a run id: {run_id}")
        folder = results_root(plugin, False, checkout) / run_id
        if folder.is_dir():
            return folder
        # Not in the measured checkout's folder: any folder that holds eval runs (cc.eval_roots), such
        # as the state folder's runs of a --repo that was not configured then, under any tag of this
        # machine (cc.own_machines: also the one from before the machine id).
        found = {place.resolve(): place for name, root in cc.eval_roots() if name in (plugin, None) for tag in cc.own_machines()
                 if (place := root.joinpath(*([] if name else [cc.safe_name(plugin)]), tag, run_id)).is_dir()}
        if len(found) > 1:
            raise ValueError(f"Run {run_id} is in more than one folder: {', '.join(map(str, found.values()))}. Pass --repo")
        if not found:
            raise ValueError(f"No run {run_id} at {folder}")
        return next(iter(found.values()))
    root = results_root(plugin, True, checkout)
    for _ in range(50):
        folder = root / f"{time.strftime('%Y-%m-%d-%H%M%S')}-{suite}-{secrets.token_hex(2)}"
        try:
            folder.mkdir(mode=0o700)
            return folder
        except FileExistsError:
            continue
    raise RuntimeError(f"Could not make a new results folder in {root}")


def arguments(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--plugin", help="the plugin under test")
    p.add_argument("--versions", "--refs", nargs="+", metavar="NAME=SPEC", action="extend",
                   help="ref:<git ref>, path:<plugin folder>, installed[:<id>] or none; space- or comma-separated")
    p.add_argument("--cases", help="a cases file, or a suite name in the ATLAS_COMPOUND_CASES folder")
    p.add_argument("--workspace", type=Path, help="the folder the agents work on (optional)")
    p.add_argument("--repo", type=Path, help="the plugin's source checkout (default: the configured one)")
    p.add_argument("--agents", help="comma-separated (default: the agents an earlier start of the run named; for a new run whose "
                                     "cases are all marked \"private\": false, claude,codex,grok; any other run names them)")
    p.add_argument("--reps", type=int, default=2)
    p.add_argument("--parallel", type=int, default=4)
    p.add_argument("--out", type=Path, help="results folder (default: the plugin's private evals/<machine>/<run-id>)")
    p.add_argument("--resume", metavar="RUN_ID", help="continue the run with this id in the default results folder")
    p.add_argument("--only-cases", help="comma-separated case IDs")
    p.add_argument("--split", help="run only the cases of this split")
    p.add_argument("--skip-smoke", action="store_true")
    p.add_argument("--smoke-skill", help="the skill the smoke check loads (default: the first one of the plugin)")
    p.add_argument("--hide", action="extend", nargs="+", default=[], metavar="WORKSPACE_PATH")
    p.add_argument("--also-disable", action="append", default=[], metavar="ID[,ID]",
                   help="other installed plugins to switch off for the run (name@marketplace)")
    p.add_argument("--model", action="append", default=[], metavar="AGENT=MODEL")
    p.add_argument("--timeout", type=float, default=900)
    p.add_argument("--retry-failed", action="store_true")
    p.add_argument("--baseline", help="the version the others are compared with (default: the first)")
    p.add_argument("--primary", help="the agent the verdict is for (default: the first)")
    p.add_argument("--cleanup", action="store_true", help="undo what an interrupted run left, then stop")
    args = p.parse_args(argv)
    if not args.cleanup and not (args.plugin and args.versions and args.cases):
        p.error("--plugin, --versions and --cases are required for a run")
    if args.resume and (args.out or not args.plugin):
        p.error("--resume takes a run id of the default results folder: give --plugin, and no --out")
    if min(args.reps, args.parallel, args.timeout) <= 0:
        p.error("expected positive reps, parallel and timeout")
    if args.agents is not None:
        args.agents = list(dict.fromkeys(canonical(a) for a in args.agents.split(",")))
        if set(args.agents) - set(AGENTS):
            p.error("unknown agent")
    args.models = {}
    for pair in args.model:
        agent, sep, model = pair.partition("=")
        if not sep or canonical(agent) not in AGENTS or not model:
            p.error("--model takes AGENT=MODEL")
        args.models[canonical(agent)] = model
    args.also_disable = sorted({i for value in args.also_disable for i in value.split(",") if i})
    args.primary = canonical(args.primary) if args.primary else None
    return args


def overlaps(a, b):
    return a == b or a.is_relative_to(b) or b.is_relative_to(a)


def check_folders(run, out, unresolved):
    """What can be said about --workspace and the results folder before anything is made."""
    run.given_workspace = run.workspace.expanduser().absolute() if run.workspace else None
    run.workspace = run.given_workspace.resolve() if run.given_workspace else None
    if run.workspace is None:
        return
    if not run.workspace.is_dir():
        raise ValueError(f"No workspace folder at {run.given_workspace}")
    if (out or results_root(run.plugin, False, measured_checkout(run.plugin, run.repo))).is_relative_to(run.workspace):
        raise ValueError("Keep the results folder outside the workspace: pass --out (the agents must not find earlier results)")
    for item in unresolved:
        if any(overlaps(Path(path), run.workspace) for path in item["paths"]):
            raise ValueError(f"An interrupted run still holds files of this workspace in {item['out']}/hidden: "
                             "run --cleanup and resolve what it reports, then start again")


def plan_run(run):
    """Read the cases file (once) and settle what the run is, without creating anything: a command
    that is refused leaves nothing behind."""
    run.spec = suites.load_suite(run.cases_given)
    run.cases_path = run.cases_given.resolve()
    run.specs = vs.parse_specs(run.versions)
    if run.baseline and run.baseline not in run.specs:
        raise ValueError(f"--baseline names no version: {run.baseline}")
    cases = run.spec["cases"]
    ids = [c["id"] for c in cases]
    stems = {f"{v}-{i}" for v in run.specs for i in ids}
    if len(stems) != len(run.specs) * len(ids):
        raise ValueError("Version and case names produce duplicate run filenames")
    if run.only_cases:
        wanted = set(run.only_cases.split(","))
        if wanted - set(ids):
            raise ValueError(f"Unknown cases: {wanted - set(ids)}")
        cases = [c for c in cases if c["id"] in wanted]
    if run.split:
        cases = [c for c in cases if c["split"] == run.split]
    if not cases:
        raise ValueError("No case left to run")
    run.cases = cases
    if run.agents is None:
        # Each agent gets every case's prompt: the providers a private case goes to are named by the
        # user (--agents) or were named by an earlier start of this very run.
        recorded = run.out / "manifest.json" if run.out else None
        earlier = list((load_json(recorded).get("agents") or {}) if recorded and recorded.is_file() else [])
        private = sum(c.get("private", True) is not False for c in cases)
        if earlier:
            run.agents = earlier
        elif private:
            raise ValueError(f"{private} of the cases to run {'is' if private == 1 else 'are'} not marked \"private\": false, and each agent "
                             "sends every prompt to its provider: name the agents with --agents (for example --agents claude)")
        else:
            run.agents = ["claude", "codex", "grok"]
    for case in cases:
        suites.assemble(run.spec, case, run.workspace)  # a suite that names {workspace} needs one
    run.env = {key: suites.fill(value, run.workspace) for key, value in run.spec["env"].items()}
    source = cc.plugin_source(run.plugin)
    run.source_repo = vs.checkout(run.repo) if run.repo else (source[1] if source else None)
    run.checkout = measured_checkout(run.plugin, run.repo)
    if run.workspace:
        for key, root in ((run.cases_given, run.given_workspace), (run.cases_path, run.workspace)):
            if key.is_relative_to(root):
                folder = key.parent.relative_to(root)
                if not folder.parts:
                    raise ValueError("Keep the cases file in a subfolder; hiding its parent would hide the whole workspace")
                # A symlinked directory can expose a key whose target lives outside the workspace.
                rel = Path()
                for part in folder.parts:
                    rel /= part
                    if (run.workspace / rel).is_symlink():
                        break
                run.hide.append(str(rel))
        # Hiding moves files and marks them in the git index of the folder they are in. That is
        # never done to the checkout of the plugin under test.
        tops = {source[1]} if source else set()
        tops |= {run.source_repo} if run.source_repo else set()
        for spec in run.specs.values():
            if spec["kind"] in ("path", "installed"):
                folder = (Path(spec["path"]).expanduser().resolve() if spec["kind"] == "path"
                          else vs.install_path(spec, run.plugin)[2])
                try:
                    tops.add(Path(git(folder, "rev-parse", "--show-toplevel")).resolve())
                except (subprocess.CalledProcessError, OSError):
                    tops.add(folder)
        for top in tops:
            if run.workspace.is_relative_to(top) or any(overlaps((run.workspace / h).resolve(), top) for h in run.hide):
                raise ValueError(f"The workspace, or a path to hide, lies inside the checkout of the plugin under test "
                                 f"or its installed copy ({top}). Use a copy of that folder as the workspace")
        for private in {cc.state_dir() / "repos", cc.data_dir(create=False), *(cc.private_base(r) for r in cc.repos())}:
            private = private.resolve()
            if private.is_dir() and private.is_relative_to(run.workspace):
                rel = private.relative_to(run.workspace)
                if not any(rel == Path(h) or Path(h) in rel.parents for h in run.hide):
                    LOG.warning("The workspace holds %s (earlier results, feedback): the agents can read it. "
                                "Use another workspace, or --hide %s.", private, rel)
    elif run.hide:
        raise ValueError("--hide names paths inside --workspace: give one")
    run.hide = sorted(set(run.hide))
    codex_source = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser().resolve()
    run.codex_source = codex_source
    run.codex_text = (codex_source / "config.toml").read_text() if (codex_source / "config.toml").is_file() else ""
    run.off = vs.disabled_ids(run.plugin, run.codex_text, run.also_disable)
    if "codex" in run.agents:
        codex_telemetry_off(codex_config(run.codex_text, run.off))  # a config this harness cannot edit stops the run here
        codex_pinned()
    if "claude" in run.agents:
        claude_pinned()
    run.grok_source = Path(os.environ.get("GROK_HOME") or Path.home() / ".grok").expanduser().resolve()
    config = run.grok_source / "config.toml"
    run.grok_text = config.read_text() if "grok" in run.agents and config.is_file() else ""
    if "grok" in run.agents:
        grok_telemetry_off(grok_config(run.grok_text, grok_names(run.plugin, run.off)))
        grok_pinned()
    run.settings = claude_settings(run.off)
    check_work(work_root(), guarded_folders(run))  # before anything is made, and before a sign-in is copied there
    run.machine = cc.machine()
    run.effective = {a: run.models.get(a) or DEFAULT_MODEL.get(a) or (tomllib.loads(run.codex_text).get("model")
                                                                        if a == "codex" else None) or "default"
                     for a in run.agents}


FIXED = (("harness", "the harness version"), ("plugin", "the plugin"), ("suite", "the suite"), ("machine", "the machine"),
         ("workspace", "the workspace"), ("cases_sha256", "the cases file"), ("case_ids", "the selected cases"),
         ("split", "the split"), ("reps", "the repeats"), ("hide", "the hidden paths"), ("also_disable", "the plugins switched off"))


def same_setup(old, fixed, recorded, described):
    """A results folder holds one experiment. A later start may add an agent; anything else that
    differs from the plan the folder records is another experiment."""
    def refuse(what):
        raise ValueError(f"This results folder holds a run with another setup ({what} changed): use a fresh results folder")
    for key, what in FIXED:
        if old.get(key) != fixed[key]:
            refuse(what)
    shape = lambda versions: {n: (v.get("kind"), v.get("commit"), v.get("tree_sha256")) for n, v in versions.items()}
    if shape(old.get("versions", {})) != shape(recorded):
        refuse("the versions")
    for agent, now_ in described.items():
        before = old.get("agents", {}).get(agent)
        if before and before.get("model") != now_["model"]:
            refuse(f"the model of {agent}")
        if before and before.get("cli") != now_["cli"]:
            refuse(f"the CLI version of {agent}")


def guarded_folders(run):
    """The folders a work area must stay out of: the configured checkouts, the measured one, the
    plugin's source and the folder of each `path` or `installed` version."""
    folders = [*cc.repos(), run.source_repo]
    source = cc.plugin_source(run.plugin)
    folders += [source[0]] if source else []
    for spec in run.specs.values():
        if spec["kind"] == "path":
            folders.append(Path(spec["path"]).expanduser())
        elif spec["kind"] == "installed":
            folders.append(vs.install_path(spec, run.plugin)[2])
    return [f for f in folders if f]


def execute(run, journal, stop):
    run.journal = journal
    run.work = journal.work
    journal.add("work", path=run.work)
    erase(run.work)
    run.work.mkdir(mode=0o700, parents=True)
    private = [run.out, run.cases_path, *([run.workspace / h for h in run.hide] if run.workspace else [])]
    run.versions = {name: vs.resolve(spec, run.plugin, run.source_repo, run.work / "versions" / name, private)
                    for name, spec in run.specs.items()}
    digests = run.digests = {name: vs.tree_digest(v["folder"]) for name, v in run.versions.items()}
    run.skill_digests = {name: {skill: vs.tree_digest(path) for skill, path in (vs.skills(v["folder"]) if v["folder"] else {}).items()}
                         for name, v in run.versions.items()}
    recorded = {name: dict(vs.recorded(v), tree_sha256=digests[name]) for name, v in run.versions.items()}
    found = {name: vs.skills(v["folder"]) for name, v in run.versions.items() if v["folder"]}
    bare = sorted(name for name, skills in found.items() if not skills)
    if bare and set(run.agents) & set(SKILLS_ONLY):
        raise ValueError(f"{run.plugin} has no skill in version {', '.join(bare)}. Codex, Grok and Antigravity load a plugin's skills "
                         "and nothing else of it, so they cannot measure this plugin: run it with --agents claude")
    if not run.skip_smoke:
        if not run.smoke_skill:
            run.smoke_skill = next((next(iter(skills)) for skills in found.values() if skills), None)
        for name, skills in found.items():
            if run.smoke_skill and run.smoke_skill not in skills:
                raise ValueError(f"Version {name} has no skill named {run.smoke_skill}: pass --smoke-skill")
        if not run.smoke_skill and set(run.agents) & set(SKILLS_ONLY):
            raise ValueError("No version has a skill to check: pass --smoke-skill, or --skip-smoke")
    # A copy of one of the plugin's skills in a user-scope skill folder loads in every arm, whatever
    # this run switches off.
    copies = vs.user_copies({skill for skills in found.values() for skill in skills},
                            [*(vs.grok_roots(run.grok_text) if "grok" in run.agents else ()),
                             *(vs.antigravity_roots() if "antigravity" in run.agents else ())])
    for copy in copies:
        LOG.warning("%s holds a copy of %s: it loads in every arm, so the isolation gate will fail. Move it away for "
                    "the run.", copy["folder"], ", ".join(copy["skills"]))

    path = run.out / "manifest.json"
    old = load_json(path) if path.exists() else {}
    scratch = Path(tempfile.mkdtemp(prefix="probe-", dir=run.work))
    described = {a: dict(cli=cli_version(a, scratch), model=run.effective[a]) for a in run.agents}
    erase(scratch)
    fixed = dict(harness=HARNESS, plugin=run.plugin, suite=run.spec["suite"], machine=run.machine,
                 workspace=str(run.workspace) if run.workspace else None, cases_sha256=run.spec["sha256"],
                 case_ids=[c["id"] for c in run.cases], split=run.split, reps=run.reps, hide=run.hide,
                 also_disable=run.also_disable)
    checkout = str(run.checkout) if run.checkout else None
    if old:
        # A run belongs to the checkout it first measured: its summary goes there and nowhere else.
        # A run that recorded none (made before the field existed) keeps none, and writes no summary.
        before = old.get("checkout")
        if "checkout" in old and (before and Path(before).resolve()) != (run.checkout and Path(run.checkout).resolve()):
            raise ValueError(f"This results folder holds a run of another checkout ({before or 'none'}): resume it with "
                             f"{'--repo ' + before if before else 'no --repo and no configured checkout that lists the plugin'}, "
                             "or use a fresh results folder")
        checkout = before
        if old.get("machine") in cc.own_machines():  # a run started under this machine's earlier tag goes on under it
            run.machine = fixed["machine"] = old["machine"]
        same_setup(old, fixed, recorded, described)
    run.baseline = run.baseline or old.get("baseline") or next(iter(run.specs))
    agents = {**old.get("agents", {}), **described}
    run.primary = run.primary or old.get("primary") or run.agents[0]
    if run.primary not in agents:
        raise ValueError("--primary names an agent that is not in this run")
    # The plan: the exact trials of this experiment, fixed before the first one starts. Scoring
    # reads these and nothing else.
    run.plan = [list(key) for key in planned(run)]
    # A version whose copy changed during an earlier start has no trial that counts: they all run
    # again, those of agents this start does not resume too (the whole old plan). The markers go
    # before anything else, so a kill from here on leaves them pending.
    for agent, name, case, rep in [*old.get("plan", []), *run.plan]:
        if name in (old.get("versions_changed") or []):
            (run.out / "raw" / "runs" / f"{agent}-{name}-{case}-r{rep}.meta.json").unlink(missing_ok=True)
    plan = [key for key in old.get("plan", []) if key[0] not in run.agents] + run.plan
    for folder in ("raw/smoke", "raw/runs", "derived"):
        (run.out / folder).mkdir(parents=True, exist_ok=True)
    update(run.out, run_id=run.out.name, scorer=run.spec["scorer"], status="running", complete=False,
           started=old.get("started") or now(), ended=None, error=None, versions=recorded, baseline=run.baseline,
           primary=run.primary, agents=agents, cases=len(run.cases), plan=plan, planned=len(plan),
           cases_path=str(run.cases_path), disabled=run.off, work=str(run.work), counts=counts(run.out, plan),
           checkout=checkout,
           user_skill_copies=[*old.get("user_skill_copies", []), *(c for c in copies if c not in old.get("user_skill_copies", []))],
           versions_changed=None, cases_sha256_end=None, **fixed)

    run_config(run.spec, run.workspace, run.work / "atlas.env")
    for name, version in run.versions.items():
        prepare_version(run.work, name, version, run.agents, run.codex_source, run.grok_source, run.off, run.plugin)
    if run.hide:
        LOG.info("Holding %s of the workspace in %s until the run ends. If the run is killed, `--cleanup` puts "
                 "them back.", ", ".join(run.hide), run.out / "hidden")
        hide_paths(run.workspace, run.out, run.hide, journal)
    smoke = jobs(run, stop)
    changed = sorted(name for name, v in run.versions.items() if vs.tree_digest(v["folder"]) != digests[name])
    # Put everything back before scoring: the cases file may be among the hidden paths, and the
    # machine stays changed no longer than the trials need.
    if not journal.undo():
        raise RuntimeError("Cleanup incomplete; resolve the reported conflict and run --cleanup")
    seen = {}
    for agent, name, case, rep in plan:
        meta = run.out / "raw" / "runs" / f"{agent}-{name}-{case}-r{rep}.meta.json"
        if meta.exists() and load_json(meta).get("model"):
            seen.setdefault(agent, set()).add(load_json(meta)["model"])
    for agent, models in seen.items():
        agents[agent]["model_id"] = ", ".join(sorted(models))  # what the CLI's own stream names
    # The end-of-run verification: without these two fields the run is never complete.
    update(run.out, counts=counts(run.out, plan), versions_changed=changed, agents=agents,
           cases_sha256_end=hashlib.sha256(run.cases_path.read_bytes()).hexdigest())
    import score
    score.finish(run.out, final=True)
    manifest = load_json(path)
    LOG.info("Report: %s", run.out / "report.md")
    for line in manifest.get("verdicts", []):
        LOG.info("Verdict: %s for %s against %s (%s)", line["label"], line["version"], line["baseline"], line["agent"])
    return summary(run, smoke)


def registry(create=True):
    folder = cc.state_dir() / "eval-runs"
    if create:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def registry_lock(folder):
    fd = os.open(folder, os.O_RDONLY)
    fcntl.flock(fd, fcntl.LOCK_EX)
    return fd


def registry_name(out):
    return hashlib.sha256(os.fsencode(str(out))).hexdigest()[:16] + ".json"


def register(out, work):
    """Write down that this results folder has a run in progress, for the next run to find if this
    one is killed. One writer at a time: a staging file that another process sees was left by a kill."""
    folder = registry()
    entry = folder / registry_name(out)
    fd = registry_lock(folder)
    try:
        write_json(entry, dict(out=str(out), work=str(work)))
    finally:
        os.close(fd)
    return entry


def recover_others():
    """Undo what a killed run left (copied credentials, hidden files, its work area),
    whatever its results folder, and say in its manifest that it was interrupted. Returns the
    runs that could not be undone, each with the paths it still holds. Creates nothing."""
    folder = registry(create=False)
    if not folder.is_dir():
        return []
    fd = registry_lock(folder)
    try:
        for stale in folder.glob("*.json.*.tmp"):
            stale.unlink(missing_ok=True)  # a registration cut short: that run had changed nothing yet
    finally:
        os.close(fd)
    unresolved = []
    for entry in sorted(folder.glob("*.json")):
        try:
            data = load_json(entry)
            out = Path(data["out"])
        except (OSError, ValueError, KeyError, TypeError):
            LOG.warning("Registry entry %s cannot be read; delete it if no run of yours was interrupted", entry)
            unresolved.append(dict(out=entry, paths=[]))
            continue
        if not out.is_dir():
            LOG.warning("Interrupted run %s is not reachable; run --cleanup --out on it", out)
            unresolved.append(dict(out=out, paths=[]))
            continue
        info = out.stat()
        if info.st_uid != os.getuid() or info.st_mode & 0o077 or not (out / "journal.json").is_file():
            LOG.warning("Skipping registry entry %s: not a private run folder", out)
            unresolved.append(dict(out=out, paths=[]))
            continue
        with (out / ".lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                continue  # still running
            LOG.warning("Cleaning up an interrupted run in %s", out)
            # The work area this machine registered for that very folder (the entry is named after it).
            journal = Journal(out, data.get("work") if entry.name == registry_name(out) else None)
            for path, saved in journal.held():
                LOG.warning("It holds %s in %s", path, saved)
            if journal.undo():
                mark_stopped(out, "interrupted")
                entry.unlink(missing_ok=True)
            else:
                for path, saved in journal.held():
                    LOG.error("Still held: %s in %s", path, saved)
                unresolved.append(dict(out=out, paths=[e["path"] for e in journal.entries if e["action"] in ("hide", "index")]))
    return unresolved


def main(argv=None):
    args = arguments(argv)
    os.umask(0o077)  # transcripts hold what the agents read
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # First, before any path of this run is looked up: a killed run may hold the very cases file.
    unresolved = recover_others()
    if args.cleanup and not (args.out or args.resume):
        if unresolved:
            LOG.error("%d interrupted run%s could not be cleaned up: see above", len(unresolved), "" if len(unresolved) == 1 else "s")
        return 1 if unresolved else 0
    out = (args.out.expanduser().resolve() if args.out else
           default_out(args.plugin, run_id=args.resume, checkout=measured_checkout(args.plugin, args.repo)) if args.resume else None)
    planned_before = False
    if args.cleanup:
        if not out.is_dir():
            raise ValueError(f"No results folder at {out}")
        if not is_run(out):
            raise ValueError(f"{out} is not a results folder of this harness (no run manifest, not in the run registry): nothing to clean up")
    else:
        check_folders(args, out, unresolved)
        if args.out:
            agents.private_output(out, agents.RESULT_FILES)  # inside a git checkout, results go only where git ignores them
        if out is None or not out.exists():
            # A new folder has nothing to recover: check the whole command before making it.
            args.cases_given = suites.find_cases(args.cases)
            plan_run(args)
            planned_before = True
            out = default_out(args.plugin, args.spec["suite"], checkout=args.checkout) if out is None else out
            out.mkdir(mode=0o700, parents=True, exist_ok=True)
    args.out = out
    if out.stat().st_uid != os.getuid():
        sys.exit(f"Run stopped: {out} belongs to another user")
    out.chmod(0o700)
    if (out / "progress.log").is_symlink():
        sys.exit(f"Run stopped: {out / 'progress.log'} is a link; the run log is never written through one")
    record = logging.FileHandler(out / "progress.log")
    record.setFormatter(logging.Formatter("%(message)s"))
    logging.getLogger().addHandler(record)
    with (out / ".lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"Run stopped: another run is using {out}")
        journal = Journal(out)  # its work area comes from the folder itself, never from a file in it
        stop = threading.Event()

        def interrupt(sig, frame):
            stop.set()
            raise KeyboardInterrupt

        signals = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
        for sig in signals:
            signal.signal(sig, interrupt)
        atexit.register(journal.undo)
        entry = None
        try:
            if not journal.undo():
                return 1
            mark_stopped(out, "interrupted")  # this folder's own earlier run, if it was killed
            if args.cleanup:
                return 0
            entry = register(out, journal.work)
            try:
                if not planned_before:
                    args.cases_given = suites.find_cases(args.cases)
                    plan_run(args)
                return execute(args, journal, stop)
            except KeyboardInterrupt:
                mark_stopped(out, "interrupted")
                raise
            except Exception as exc:
                mark_stopped(out, "failed", error=f"{type(exc).__name__}: {exc}")
                raise
        finally:
            for sig in signals:
                signal.signal(sig, signal.SIG_IGN)
            clean = journal.undo()
            atexit.unregister(journal.undo)
            if clean and entry:
                entry.unlink(missing_ok=True)
            if not clean:
                raise RuntimeError("Cleanup incomplete; resolve the reported conflict and run --cleanup")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit("Run stopped: interrupted; changes outside the results folder were undone")
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError, cc.ConfigError) as exc:
        sys.exit(f"Run stopped: {exc}")
