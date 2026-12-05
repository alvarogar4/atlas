"""Run the same cases on several versions of a plugin, in several agents, and unwind every change
to the user's folders on exit.

    uv run --no-project --quiet python -I run.py --plugin NAME --versions base=ref:origin/main new=path:FOLDER \\
        --cases CASES.json [--workspace FOLDER] [--agents claude,codex,grok]

Results go to the plugin's `.local/evals/<machine>/<run-id>/` (or --out). The agents work in a
private work area outside every checkout, removed when the run ends. Standard library only.
"""
import argparse
import atexit
import concurrent.futures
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
import selectors
import shlex
import shutil
import signal
import subprocess
import sys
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
from agents import (AGENTS, DEFAULT_MODEL, HARNESS, agent_env, artifact, canonical, claude_settings, command,
                    isolation, load_json, loads_skill, now, parse, write_json)
from versions import git

# Ask the agent to load the skill rather than recall it: a model asked for a path it was not shown
# guesses or searches the whole disk. Claude's Skill tool prints the skill's base directory.
SMOKE = ('Load the skill named "{skill}" (with your skill tool if you have one, otherwise by reading its '
         'SKILL.md from your skill folders) and do nothing else: no searches, no other files. Reply with the '
         'full path of that SKILL.md and nothing else. If you have no skill with that name, reply with the '
         'single word NONE.')
QUOTA = re.compile(rb"\b(?:http(?:[/ ]\d+(?:\.\d+)?)?\s*(?:error\s*|:\s*)?402|402\s+payment|insufficient|usage limit|rate limit|quota exceeded)\b", re.I)
STAGE = ".atlas-evals-"
LOG = logging.getLogger("evals")


def table_span(text, group, key):
    """Read TOML headers semantically so quoted keys survive a CLI rewrite."""
    headers = list(re.finditer(r"(?m)^[ \t]*\[.*?\][ \t]*(?:#[^\n]*)?(?:\n|$)", text))
    for i, header in enumerate(headers):
        try:
            parsed = tomllib.loads(header[0])
        except tomllib.TOMLDecodeError:
            continue
        if parsed.get(group) == {key: {}}:
            end = headers[i + 1].start() if i + 1 < len(headers) else len(text)
            return header.start(), header.end(), end
    return None


def codex_config(text, ids):
    """The Codex config with every one of these plugin ids switched off, the rest as it was."""
    for plugin in ids:
        header = f"[plugins.{json.dumps(plugin, ensure_ascii=False)}]\n"
        span = table_span(text, "plugins", plugin)
        if not span:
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


def prepare_codex(source, dest, ids):
    """A Codex home for one version: the user's config with the plugins switched off, a copy of
    the credentials (deleted first on every cleanup) and the user's instructions."""
    dest.mkdir(mode=0o700)
    config = source / "config.toml"
    text = codex_config(config.read_text() if config.exists() else "", ids)
    tables = tomllib.loads(text).get("plugins", {})
    if any(tables[plugin].get("enabled") is not False for plugin in ids):
        raise ValueError("Could not switch the installed plugin off in the Codex config")
    (dest / "config.toml").write_text(text)
    auth = source / "auth.json"
    if auth.is_file():
        shutil.copyfile(auth, dest / "auth.json")
        (dest / "auth.json").chmod(0o600)
    if (source / "AGENTS.md").is_file():
        (dest / "AGENTS.md").symlink_to(source / "AGENTS.md")


def trust(path, home, add, journal=None, created=False, stage=None):
    """Edit just our table in the latest file. Serialize harnesses sharing this folder."""
    if not path.parent.exists() and not add:
        return
    # A Grok installation owns this parent; creating it is also a reversible change.
    if not path.parent.exists():
        journal.add("mkdir", path=path.parent)
        path.parent.mkdir()
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        text = original = path.read_text() if path.exists() else ""
        span = table_span(text, "folders", str(home))
        if add:
            if span:
                if not tomllib.loads(text)["folders"][str(home)].get("trusted"):
                    raise ValueError(f"Grok trust already denied for {home}")
                return
            stage = STAGE + uuid.uuid4().hex
            journal.add("trust", path=path, home=home, created=not path.exists(), stage=stage)
            if text and not text.endswith("\n"):
                text += "\n"
            text += f'[folders.{json.dumps(str(home), ensure_ascii=False)}]\ntrusted = true\n'
            text += f"decided_at = {int(time.time())}\n"
        else:
            if stage:
                (path.parent / stage).unlink(missing_ok=True)
            if span:
                text = text[:span[0]] + text[span[2]:]
            if str(home) in tomllib.loads(text).get("folders", {}):
                raise ValueError(f"{path} still trusts {home} in a form this script can't edit")
            if created and not text.strip():
                path.unlink(missing_ok=True)
                return
            if not span:
                return
        tomllib.loads(text)  # never publish a trust file Grok can't read
        tmp = path.parent / (stage or (STAGE + uuid.uuid4().hex))
        try:
            fd_tmp = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd_tmp, "w") as f:
                f.write(text)
            if path.exists():
                tmp.chmod(path.stat().st_mode & 0o777)
            if (path.read_text() if path.exists() else "") != original:
                raise ValueError(f"{path} changed while it was being edited; run --cleanup again")
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
    finally:
        os.close(fd)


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
    runs with the same id (two plugins started in the same minute) apart."""
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return cache / "atlas" / "compound" / "eval-work" / f"{out.name}-{hashlib.sha256(os.fsencode(out)).hexdigest()[:8]}"


class Journal:
    """Every change outside the results folder, written down before it is made and undone in
    reverse. The journal lives in the results folder: a cache is no place for a record that
    brings the user's files back."""

    def __init__(self, out, work=None):
        self.out = out
        self.path = out / "journal.json"
        self.entries = load_json(self.path) if self.path.exists() else []
        self.work = Path(work) if work else work_dir(out)

    def add(self, action, **fields):
        self.entries.append(dict(action=action, **{k: str(v) if isinstance(v, Path) else v
                                                   for k, v in fields.items()}))
        write_json(self.path, self.entries)

    def homes(self):
        works = {self.work, *(Path(e["path"]) for e in self.entries if e["action"] == "work")}
        return [home for work in works for home in work.glob("codexhome-*")]

    def undo(self):
        # Copied credentials go first, whatever else fails (a full disk can stop the journal write).
        for home in self.homes():
            try:
                erase(home)
            except OSError as exc:
                LOG.error("CLEANUP REQUIRED: delete %s (copied Codex credentials): %s", home, exc)
        pending = []
        for entry in reversed(self.entries):
            try:
                self.undo_one(entry)
            except (OSError, subprocess.SubprocessError, ValueError) as exc:
                LOG.error("CLEANUP REQUIRED: %s: %s", entry, exc)
                pending.append(entry)
        self.entries = pending[::-1]
        write_json(self.path, self.entries)
        return not pending and not self.homes()

    def undo_one(self, e):
        action, path = e["action"], Path(e["path"])
        if action == "work":
            if path.parent.name != "eval-work":
                raise ValueError(f"Not a work area of this harness: {path}")
            erase(path)
        elif action == "trust":
            trust(path, Path(e["home"]), False, created=e["created"], stage=e.get("stage"))
        elif action == "mkdir":
            if path.is_dir() and not any(path.iterdir()):
                path.rmdir()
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
                if os.path.lexists(saved):
                    erase(holding)  # The complete copy was published before disposal started.
                elif os.path.lexists(path):
                    move(holding, saved, outbound)
                else:
                    exclusive_move(holding, path)
            if os.path.lexists(saved):
                if os.path.lexists(path):
                    raise FileExistsError(f"RESTORE CONFLICT: kept {saved}; {path} exists")
                move(saved, path, inbound)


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
        if subprocess.run(["git", "-C", workspace, "rev-parse", "--is-inside-work-tree"],
                          capture_output=True).returncode == 0:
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


def prepare_version(work, name, version, agents, codex_source, trust_file, journal, off):
    """One test folder per version: a git repository of its own, the version's skills linked for
    Codex and Grok, the installed plugin switched off for Grok, and the folder trusted in Grok
    for the run. Each trial then works in a fresh subfolder of it."""
    home = work / f"home-{name}"
    home.mkdir()
    git(home, "init", "-q")
    for folder in (home / ".agents/skills", home / ".grok/skills"):
        folder.mkdir(parents=True)
        for skill in vs.skills(version["folder"]) if version["folder"] else []:
            (folder / skill.name).symlink_to(skill)
    names = sorted({plugin.split("@")[0] for plugin in off})
    (home / ".grok/config.toml").write_text("[plugins]\ndisabled = " + json.dumps(names) + "\n")
    if "codex" in agents:
        prepare_codex(codex_source, work / f"codexhome-{name}", off)
    if "grok" in agents:
        trust(trust_file, home, True, journal)
    return home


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


def capture(argv, cwd, env, base, timeout, stop):
    """A silent child, partial line or grandchild holding stdout must still time out."""
    start = time.monotonic()
    expired = False
    rc = -1
    with artifact(base, ".jsonl").open("wb") as raw, artifact(base, ".times").open("w") as times, (
            artifact(base, ".stderr").open("wb")) as err:
        try:
            proc = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=err, start_new_session=True)
        except OSError as exc:
            err.write((str(exc) + "\n").encode())
        else:
            with proc.stdout, selectors.DefaultSelector() as poll:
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


def smoke_ok(answer, calls, skill, folder):
    """The named skill resolves inside the version under test, and only there. For the no-plugin
    arm (folder None) the check is the opposite: the skill cannot be loaded from anywhere."""
    paths = {p for p in re.findall(r"""(?:^|[\s(`"'])(/[^\n`"'<>]*?/SKILL\.md)(?=$|[\s)`"',.;])""", answer)
             if Path(p).parent.name == skill}
    if folder is None:
        loaded = any(loads_skill(c, skill) and not c["error"] and c.get("exit_code") in (None, 0) for c in calls)
        return not loaded and not any(Path(p).is_file() for p in paths)
    if len(paths) != 1:
        return False
    path = Path(paths.pop())
    return path.is_file() and path.resolve().is_relative_to(Path(folder).resolve())


def snapshot(cwd, limit=5000):
    """The files a trial left in its working folder, as paths relative to it."""
    found = []
    for root, dirs, files in os.walk(cwd):
        dirs[:] = sorted(d for d in dirs if d != ".git")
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
    try:
        for rel, text in (files or {}).items():
            (cwd / rel).parent.mkdir(parents=True, exist_ok=True)
            (cwd / rel).write_text(text)
        env = agent_env(run.work / "atlas.env")
        if agent == "codex":
            env["CODEX_HOME"] = str(run.work / f"codexhome-{name}")
        argv = command(agent, prompt, cwd, version["folder"], run.workspace, run.models.get(agent), run.settings)
        LOG.info("Starting %s", base.name)
        meta = dict(agent=agent, version=name, case=case, rep=rep, started=now())
        meta.update(capture(argv, cwd, env, base, run.timeout, stop))
        record = parse(agent, artifact(base, ".jsonl"), artifact(base, ".times"))
        if stop.is_set() and meta["status"] == "timeout" and meta["secs"] < run.timeout:
            # Cut by the run's own stop, not by its time limit: this trial has no result.
            LOG.info("STOPPED %s", base.name)
            return dict(meta, status="stopped"), record
        write_json(artifact(base, ".record.json"), record)
        write_json(artifact(base, ".files.json"), snapshot(cwd))
        meta["isolated"] = isolation(agent, record, run.plugin, version["folder"], run.off)
        if meta["status"] == "ok" and meta["isolated"] is False:
            meta.update(status="error", reason="isolation")
        elif case is None and meta["status"] == "ok" and not smoke_ok(record["answer"], record["calls"], skill,
                                                                      version["folder"]):
            meta.update(status="error", reason="smoke")
    finally:
        erase(cwd)
    write_json(artifact(base, ".meta.json"), meta)
    LOG.info("%s %s (%.2fs)", meta["status"].upper(), base.name, meta["secs"])
    return meta, record


def planned(run):
    return [(agent, name, case["id"], rep + 1) for agent in run.agents for case in run.cases
            for rep in range(run.reps) for name in run.versions]


def counts(run):
    done = Counter()
    for agent, name, case, rep in planned(run):
        path = run.out / "raw" / "runs" / f"{agent}-{name}-{case}-r{rep}.meta.json"
        if path.exists():
            done[load_json(path)["status"]] += 1
    return dict(done)


def jobs(run, stop):
    failed_smoke = set()
    smoke = {}
    for agent in run.agents:
        for name in run.versions:
            if run.skip_smoke:
                continue
            base = run.out / "raw" / "smoke" / f"{agent}-{name}"
            meta, record = trial(run, base, agent, name, None, 0, SMOKE.format(skill=run.smoke_skill), stop,
                                 skill=run.smoke_skill)
            smoke[f"{agent}/{name}"] = meta["status"]
            if meta["status"] != "ok":
                failed_smoke.add((agent, name))
                LOG.error("SMOKE FAILED %s: %s", base.name, record["answer"] or "(empty answer)")
    update(run.out, smoke=smoke if not run.skip_smoke else None)

    def paired(agent, case, rep):
        for name in run.versions:
            if stop.is_set():
                continue
            base = run.out / "raw" / "runs" / f"{agent}-{name}-{case['id']}-r{rep}"
            path = artifact(base, ".meta.json")
            if path.exists():
                previous = load_json(path)["status"]
                if previous == "ok" or (previous != "skipped" and not run.retry_failed):
                    continue
                path.unlink()
            if (agent, name) in failed_smoke:
                # A planned trial always gets a result: this one says why it never ran.
                write_json(path, dict(agent=agent, version=name, case=case["id"], rep=rep, started=now(),
                                      rc=None, secs=0, status="skipped", reason="smoke"))
                continue
            trial(run, base, agent, name, case["id"], rep, suites.assemble(run.spec, case, run.workspace), stop,
                  files=case["files"])

    with concurrent.futures.ThreadPoolExecutor(run.parallel) as pool:
        try:
            futures = [pool.submit(paired, agent, case, i + 1)
                       for agent in run.agents for case in run.cases for i in islice(count(), run.reps)]
            for future in concurrent.futures.as_completed(futures):
                future.result()
                update(run.out, counts=counts(run))
        finally:
            stop.set()
    return failed_smoke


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
            stderr = path.with_name(path.name.removesuffix(".meta.json") + ".stderr")
            lines = stderr.read_text(errors="replace").splitlines() if stderr.exists() else []
            LOG.error("FAILED %s %s: %s", path.name, meta["status"], lines[-1] if lines else "(no stderr)")
    return int(failed)


def update(out, **fields):
    """Rewrite the manifest whole, renamed into place: a reader never sees half of it."""
    path = out / "manifest.json"
    manifest = load_json(path) if path.exists() else {}
    manifest.update(fields)
    write_json(path, manifest)
    return manifest


def mark_stopped(out, status, **fields):
    """A run that did not reach its end: `interrupted` or `failed`, and never complete."""
    path = out / "manifest.json"
    if path.exists() and load_json(path).get("status") == "running":
        update(out, status=status, complete=False, ended=now(), **fields)


def cli_version(agent):
    binary = {"claude": "claude", "codex": "codex", "grok": "grok"}[agent]
    try:
        text = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=30,
                              stdin=subprocess.DEVNULL).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    return text.strip().splitlines()[0] if text.strip() else None


def default_out(plugin, suite, run_id=None):
    """<plugin source>/.local/evals/<machine>/<run-id> in the plugin's main checkout when a
    configured checkout holds the plugin; otherwise compound's own data folder. The machine tag is
    in the path, so results from several machines merge without one overwriting another. A new
    run's folder is created; a run id that is given must already be there."""
    new = run_id is None
    run_id = run_id or f"{time.strftime('%Y-%m-%d-%H%M')}-{suite}"
    source = cc.plugin_source(plugin)
    if source:
        folder = cc.local_dir(source[0], "evals", cc.machine(), run_id, create=new)
    else:
        folder = cc.data_dir(create=new) / "evals" / cc.safe_name(plugin) / cc.machine() / run_id
    if new:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    elif not folder.is_dir():
        raise ValueError(f"No run {run_id} at {folder}")
    return folder


def arguments(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--plugin", help="the plugin under test")
    p.add_argument("--versions", "--refs", nargs="+", metavar="NAME=SPEC", action="extend",
                   help="ref:<git ref>, path:<plugin folder>, installed[:<id>] or none; space- or comma-separated")
    p.add_argument("--cases", help="a cases file, or a suite name in the ATLAS_COMPOUND_CASES folder")
    p.add_argument("--workspace", type=Path, help="the folder the agents work on (optional)")
    p.add_argument("--repo", type=Path, help="the plugin's source checkout (default: the configured one)")
    p.add_argument("--agents", default="claude,codex,grok")
    p.add_argument("--reps", type=int, default=2)
    p.add_argument("--parallel", type=int, default=4)
    p.add_argument("--out", type=Path, help="results folder (default: the plugin's .local/evals/<machine>/<run-id>)")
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
    args.primary = canonical(args.primary) if args.primary else args.agents[0]
    if args.primary not in args.agents:
        p.error("--primary names an agent that is not in --agents")
    return args


def execute(args, journal, stop):
    run = args
    run.spec = suites.load_suite(run.cases_given)
    given_cases, run.cases_path = run.cases_given, run.cases_given.resolve()
    given_workspace = run.workspace.expanduser().absolute() if run.workspace else None
    run.workspace = given_workspace.resolve() if given_workspace else None
    if run.workspace and (not run.workspace.is_dir() or run.out.is_relative_to(run.workspace)):
        raise ValueError("Use an existing workspace, and keep the results folder outside it: pass --out "
                         "(the agents must not find earlier results)")
    specs = vs.parse_specs(run.versions)
    run.baseline = run.baseline or next(iter(specs))
    if run.baseline not in specs:
        raise ValueError(f"--baseline names no version: {run.baseline}")
    cases = run.spec["cases"]
    ids = [c["id"] for c in cases]
    stems = {f"{v}-{i}" for v in specs for i in ids}
    if len(stems) != len(specs) * len(ids):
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
    for case in cases:
        suites.assemble(run.spec, case, run.workspace)  # a suite that names {workspace} needs one
    if run.workspace:
        for key, root in ((given_cases, given_workspace), (run.cases_path, run.workspace)):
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
        source = cc.plugin_source(run.plugin)
        for local in {run.workspace / cc.LOCAL, *([source[0] / cc.LOCAL] if source else [])}:
            if local.is_dir() and local.is_relative_to(run.workspace):
                rel = local.relative_to(run.workspace)
                if not any(rel == Path(h) or Path(h) in rel.parents for h in run.hide):
                    LOG.warning("The workspace holds %s (earlier results, feedback): the agents can read it. "
                                "Use another workspace, or --hide %s.", local, rel)
    elif run.hide:
        raise ValueError("--hide names paths inside --workspace: give one")
    run.hide = sorted(set(run.hide))
    repo = None
    if any(s["kind"] == "ref" for s in specs.values()):
        source = cc.plugin_source(run.plugin)
        repo = Path(git(run.repo, "rev-parse", "--show-toplevel")).resolve() if run.repo else (
            source[1] if source else None)
    codex_source = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser().resolve()
    codex_text = (codex_source / "config.toml").read_text() if (codex_source / "config.toml").is_file() else ""
    run.off = vs.disabled_ids(run.plugin, codex_text, run.also_disable)
    run.settings = claude_settings(run.off)

    run.work = journal.work
    journal.add("work", path=run.work)
    erase(run.work)
    run.work.mkdir(mode=0o700, parents=True)
    run.versions = {name: vs.resolve(spec, run.plugin, repo, run.work / "versions" / name)
                    for name, spec in specs.items()}
    digests = {name: vs.tree_digest(v["folder"]) for name, v in run.versions.items()}
    recorded = {name: dict(vs.recorded(v), tree_sha256=digests[name]) for name, v in run.versions.items()}
    with_skills = [v for v in run.versions.values() if v["folder"] and vs.skills(v["folder"])]
    if not run.skip_smoke:
        if not run.smoke_skill and with_skills:
            run.smoke_skill = vs.skills(with_skills[0]["folder"])[0].name
        if not run.smoke_skill:
            raise ValueError("No version has a skill to check: pass --smoke-skill, or --skip-smoke")
        for name, v in run.versions.items():
            if v["folder"] and not (v["folder"] / "skills" / run.smoke_skill / "SKILL.md").is_file():
                raise ValueError(f"Version {name} has no skill named {run.smoke_skill}: pass --smoke-skill")

    inputs = dict(plugin=run.plugin, suite=run.spec["suite"], workspace=str(run.workspace) if run.workspace else None,
                  cases_sha256=hashlib.sha256(run.cases_path.read_bytes()).hexdigest(), models=run.models,
                  hide=run.hide, also_disable=run.also_disable)
    path = run.out / "manifest.json"
    old = load_json(path) if path.exists() else {}
    if old:
        if any(old.get(k) != v for k, v in inputs.items()):
            raise ValueError("Experiment inputs changed; use a fresh results folder")
        if {n: (v.get("kind"), v.get("commit"), v.get("tree_sha256")) for n, v in old.get("versions", {}).items()} != {
                n: (v.get("kind"), v.get("commit"), v.get("tree_sha256")) for n, v in recorded.items()}:
            raise ValueError("The versions changed; use a fresh results folder")
    for folder in ("raw/smoke", "raw/runs", "derived"):
        (run.out / folder).mkdir(parents=True, exist_ok=True)
    update(run.out, run_id=run.out.name, machine=cc.machine(), harness=HARNESS, scorer=run.spec["scorer"],
           status="running", complete=False, started=old.get("started") or now(), ended=None, error=None,
           versions=recorded, baseline=run.baseline, primary=run.primary,
           agents={a: dict(cli=cli_version(a), model=run.models.get(a) or DEFAULT_MODEL.get(a)
                           or (tomllib.loads(codex_text).get("model") if a == "codex" else None) or "default")
                   for a in run.agents},
           reps=run.reps, cases=len(cases), case_ids=[c["id"] for c in cases], planned=len(planned(run)),
           cases_path=str(run.cases_path), disabled=run.off, work=str(run.work), counts=counts(run), **inputs)

    run_config(run.spec, run.workspace, run.work / "atlas.env")
    grok_home = Path(os.environ.get("GROK_HOME") or Path.home() / ".grok")
    for name, version in run.versions.items():
        prepare_version(run.work, name, version, run.agents, codex_source, grok_home / "trusted_folders.toml",
                        journal, run.off)
    if run.hide:
        hide_paths(run.workspace, run.out, run.hide, journal)
    smoke = jobs(run, stop)
    changed = sorted(name for name, v in run.versions.items() if vs.tree_digest(v["folder"]) != digests[name])
    # Put everything back before scoring: the cases file may be among the hidden paths, and the
    # machine stays changed no longer than the trials need.
    if not journal.undo():
        raise RuntimeError("Cleanup incomplete; resolve the reported conflict and run --cleanup")
    described = load_json(path)["agents"]
    for record in sorted((run.out / "raw").glob("*/*.record.json")):
        seen = load_json(record)
        if seen.get("model") and seen["agent"] in described:
            described[seen["agent"]].setdefault("model_id", seen["model"])  # what the CLI's own stream names
    update(run.out, counts=counts(run), versions_changed=changed, agents=described,
           cases_sha256_end=hashlib.sha256(run.cases_path.read_bytes()).hexdigest())
    import score
    score.finish(run.out, final=True)
    manifest = load_json(path)
    LOG.info("Report: %s", run.out / "report.md")
    for line in manifest.get("verdicts", []):
        LOG.info("Verdict: %s for %s against %s (%s)", line["label"], line["version"], line["baseline"], line["agent"])
    return summary(run, smoke)


def registry():
    folder = cc.state_dir() / "eval-runs"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def recover_others(own):
    """Undo what a killed run left (Grok trust, credentials, hidden files, its work area),
    whatever its results folder, and say in its manifest that it was interrupted."""
    for entry in registry().glob("*.json"):
        try:
            data = load_json(entry)
            out = Path(data["out"])
        except (OSError, ValueError, KeyError):
            continue
        if out == own:
            continue
        if not out.is_dir():
            LOG.warning("Interrupted run %s is not reachable; run --cleanup --out on it", out)
            continue
        info = out.stat()
        if info.st_uid != os.getuid() or info.st_mode & 0o077 or not (out / "journal.json").is_file():
            LOG.warning("Skipping registry entry %s: not a private run folder", out)
            continue
        with (out / ".lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                continue  # still running
            LOG.warning("Cleaning up an interrupted run in %s", out)
            if Journal(out, data.get("work")).undo():
                mark_stopped(out, "interrupted")
                entry.unlink(missing_ok=True)


def main(argv=None):
    args = arguments(argv)
    os.umask(0o077)  # transcripts hold what the agents read
    if args.cleanup and not (args.out or args.resume):
        logging.basicConfig(level=logging.INFO, format="%(message)s")
        recover_others(None)
        return 0
    if not args.cleanup:
        args.cases_given = suites.find_cases(args.cases)
    if args.out:
        args.out = args.out.expanduser().resolve()
    elif args.resume:
        args.out = default_out(args.plugin, "", args.resume)
    else:
        args.out = default_out(args.plugin, suites.load_suite(args.cases_given)["suite"])
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.out.stat().st_uid != os.getuid():
        sys.exit(f"Run stopped: {args.out} belongs to another user")
    args.out.chmod(0o700)
    logging.basicConfig(level=logging.INFO, format="%(message)s",
                        handlers=[logging.StreamHandler(), logging.FileHandler(args.out / "progress.log")])
    with (args.out / ".lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"Run stopped: another run is using {args.out}")
        old = load_json(args.out / "manifest.json") if (args.out / "manifest.json").exists() else {}
        journal = Journal(args.out, old.get("work"))
        stop = threading.Event()

        def interrupt(sig, frame):
            stop.set()
            raise KeyboardInterrupt

        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, interrupt)
        atexit.register(journal.undo)
        entry = registry() / (hashlib.sha256(os.fsencode(args.out)).hexdigest()[:16] + ".json")
        try:
            recover_others(args.out)
            if not journal.undo():
                return 1
            mark_stopped(args.out, "interrupted")  # this folder's own earlier run, if it was killed
            write_json(entry, dict(out=str(args.out), work=str(journal.work)))
            if args.cleanup:
                return 0
            try:
                return execute(args, journal, stop)
            except KeyboardInterrupt:
                mark_stopped(args.out, "interrupted")
                raise
            except Exception as exc:
                mark_stopped(args.out, "failed", error=f"{type(exc).__name__}: {exc}")
                raise
        finally:
            for sig in (signal.SIGINT, signal.SIGTERM):
                signal.signal(sig, signal.SIG_IGN)
            clean = journal.undo()
            atexit.unregister(journal.undo)
            if clean:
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
