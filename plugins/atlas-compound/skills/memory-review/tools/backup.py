"""Copies of files taken before a memory review changes them. The only writer of this skill, and
it writes in one place: its own run folder.

    uv run --no-project --quiet python -I backup.py start              make a run folder and print it
    uv run --no-project --quiet python -I backup.py save RUN FILE...   copy each file into the run folder

`start` makes ${XDG_STATE_HOME:-~/.local/state}/atlas/compound/memory-review/<machine>/<UTC time>/,
private (mode 700) and outside any git repository: it refuses a place inside one.

`save` copies the real file behind each path (a link is followed, and the line it prints names the
real file) to RUN/files/<the real path>, mode 600, and adds a line to RUN/manifest.jsonl. A file
that already has a copy in this run keeps it: the first copy is the state before the run. A path
with no file is recorded as new, so the report can say what the run created. The copy is checked
against the file before the line `saved` is printed.

Exit code 0 when every file was saved, kept or recorded; 1 when one was not, or the folder or the
config cannot be used; 2 for a wrong command line. To put a file back: `cp -p <copy> <real file>`.
Standard library only, Python 3.11 or later. Never touches the network.
"""
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc

MANIFEST = "manifest.jsonl"


class BackupError(Exception):
    pass


def in_repository(folder: Path):
    """The root of the git working tree a folder is in (or would be in, once created), or None."""
    probe = folder
    while not probe.is_dir() and probe != probe.parent:
        probe = probe.parent
    try:
        out = subprocess.run(["git", "-C", str(probe), "rev-parse", "--show-toplevel"],
                             capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 and out.stdout.strip() else None


def start() -> Path:
    """Make this run's folder and return it."""
    base = cc.state_dir() / "memory-review" / cc.machine()
    repo = in_repository(base)
    if repo:
        raise BackupError(f"{base} is inside the git repository {repo}: point XDG_STATE_HOME at a folder outside any repository")
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for suffix in [""] + [f"-{n}" for n in range(2, 100)]:
        run = base / (stamp + suffix)
        try:
            run.mkdir(mode=0o700)
        except FileExistsError:
            continue
        (run / "files").mkdir(mode=0o700)
        return run
    raise BackupError(f"no free run folder under {base}")


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def save(run: Path, path: Path) -> str:
    """Copy one file into the run folder and return the line to print."""
    given = Path(os.path.abspath(path.expanduser()))
    real = Path(os.path.realpath(given))
    record = {"v": 1, "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "machine": cc.machine(),
              "path": str(given), "real": str(real)}
    try:
        info = os.stat(real)
    except FileNotFoundError:
        if os.path.lexists(given):
            raise BackupError(f"{given} is a link whose target does not exist")
        record["status"] = "new"
        _note(run, record)
        return f"new: {given} does not exist yet (nothing to copy; delete it to undo)"
    if not stat.S_ISREG(info.st_mode):
        raise BackupError(f"{real} is not a regular file")
    copy = run / "files" / str(real).lstrip("/")
    via = f" (reached through {given})" if real != given else ""
    if copy.exists():
        return f"kept: {real}{via} already has its copy from before this run: {copy}"
    copy.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        shutil.copy2(real, copy)
        os.chmod(copy, 0o600)
        record["sha256"] = digest(copy)
        if record["sha256"] != digest(real):
            raise BackupError(f"the copy of {real} does not match the file")
    except (OSError, BackupError):
        copy.unlink(missing_ok=True)
        raise
    record.update(status="saved", backup=str(copy), bytes=info.st_size)
    _note(run, record)
    return f"saved: {real}{via} → {copy}"


def _note(run: Path, record: dict):
    fd = os.open(run / MANIFEST, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    with open(fd, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def check_run(run: Path) -> Path:
    """A run folder is one that `start` made: it has files/ in it and is in no git repository."""
    run = Path(os.path.abspath(run.expanduser()))
    if not (run / "files").is_dir():
        raise BackupError(f"{run} is not a run folder: make one with `start`")
    repo = in_repository(run)
    if repo:
        raise BackupError(f"{run} is inside the git repository {repo}")
    return run


def main(argv: list) -> int:
    sys.stdout.reconfigure(encoding="utf-8")          # the output is UTF-8 whatever the locale says
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        if argv == ["start"]:
            print(start())
            return 0
        if argv[:1] == ["save"] and len(argv) >= 3:
            run, failed = check_run(Path(argv[1])), 0
            for name in argv[2:]:
                try:
                    print(save(run, Path(name)))
                except (BackupError, OSError) as exc:
                    failed += 1
                    print(f"NOT SAVED: {name}: {exc}", file=sys.stderr)
            return 1 if failed else 0
        print(__doc__.strip().split("\n\n")[1], file=sys.stderr)
        return 2
    except (BackupError, cc.ConfigError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
