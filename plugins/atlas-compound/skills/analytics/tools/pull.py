"""Copy another machine's tree of logs, eval runs or feedback entries beside this machine's.

    pull.sh [--dry-run] <rsync source> <local folder>

    <rsync source>   the other machine's folder, named after its machine tag:
                     server:.local/state/atlas/compound/logs/server
    <local folder>   the folder on this machine that holds one folder per machine, one of the
                     folders `query.sh --paths` lists: ~/.local/state/atlas/compound/logs

It runs rsync from the source into <local folder>/<tag>/ and prints what arrived:
over ssh when the source names a host, as a local copy otherwise. Every record and every path
carries its machine's tag, so the copy only ever adds to or updates that machine's own files. It
takes no rsync option (so never `--delete`), never replaces a file that is newer on this side
(`--update`), copies regular files and folders only (no link, no device, no named pipe), never writes into this machine's own folder (its tag is read from the config file, as the log
hook reads it), and writes only into a folder analytics reads. The data moves between two
machines of the user and nowhere else.
"""
import sys

sys.dont_write_bytecode = True

import os
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))
sys.path.insert(0, str(HERE))

import compound_config as cc
import query

USAGE = "Usage: pull.sh [--dry-run] <rsync source> <local folder>"
TREES = ("logs", "evals", "feedback")  # folders that hold one folder per machine: never a machine's tag


def folders(found: dict) -> tuple:
    """(the real paths of the folders a pull may write into, the real path of the folder whose
    subfolders may be written into too): the log's folder, every folder of eval runs and of
    feedback that analytics reads, and the data folder's evals/<plugin>/ for a plugin no
    configured checkout holds."""
    evals_root = Path(os.path.realpath(found["data"] / "evals"))
    places = [found["logs"]] + [p["folder"] for p in found["evals"] + found["feedback"] if p.get("place", "plugin") == "plugin"]
    return {Path(os.path.realpath(folder)) for folder in places} | {evals_root}, evals_root


def plan(argv: list, own: tuple, allowed: set, evals_root: Path = None):
    """(source, destination, dry run) for the arguments, or a ValueError that says what is wrong.
    `own` holds this machine's tags: a source named after one is refused."""
    dry = [a for a in argv if a in ("--dry-run", "-n")]
    rest = [a for a in argv if a not in ("--dry-run", "-n")]
    if any(a.startswith("-") for a in rest):
        raise ValueError(f"No rsync option is taken here (a pull never deletes): {USAGE}")
    if len(rest) != 2 or not all(rest):
        raise ValueError(USAGE)
    source = rest[0].rstrip("/")
    parts = source.replace(":", "/").split("/")
    tag, kind = parts[-1], parts[-2] if len(parts) > 1 else ""
    if not cc.MACHINE.match(tag) or tag in TREES:
        raise ValueError(f"The source must end in the other machine's tag (logs/<tag>): {tag!r} is not one")
    if tag in own:
        raise ValueError(f"{tag} is this machine's own tag: a pull never writes into this machine's folder")
    local = Path(os.path.realpath(os.path.expanduser(rest[1])))
    if not local.is_dir():
        raise ValueError(f"{rest[1]} is not a folder on this machine")
    if local.name == tag or local.name in own:
        raise ValueError(f"{local} is one machine's folder: give the folder that holds it")
    if local not in allowed and local.parent != evals_root:
        raise ValueError(f"{local} is not a folder analytics reads: give one that `query.sh --paths` lists")
    if local.name != kind:
        raise ValueError(f"The two sides are not the same folder: the source is {kind}/{tag}, so the local folder "
                         f"must be the one named {kind}, not {local.name}")
    return source + "/", local / tag, bool(dry)


def main(argv: list) -> int:
    try:
        allowed, evals_root = folders(query.sources())
        source, target, dry = plan(argv, (cc.machine(env=False),), allowed, evals_root)
    except (ValueError, cc.ConfigError, query.Stop) as exc:
        print(exc, file=sys.stderr)
        return 2
    rsync = shutil.which("rsync")
    if not rsync:
        print("rsync is not installed", file=sys.stderr)
        return 3
    # --update: a file that is newer here (this side went on with it) is never replaced by an older copy.
    command = [rsync, "-a", "--update", "--no-links", "--no-devices", "--no-specials", "-i"] + (["--dry-run"] if dry else []) + ["--", source, f"{target}{os.sep}"]
    done = subprocess.run(command, capture_output=True, encoding="utf-8", errors="replace")
    files = [line for line in done.stdout.splitlines() if line[:2] in (">f", "<f", "cf")]
    for line in files:
        print(line)
    if done.returncode:
        print(done.stderr.strip() or f"rsync ended with status {done.returncode}", file=sys.stderr)
        return done.returncode
    print(f"{len(files)} file(s) {'would arrive' if dry else 'arrived'} in {target}")
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):  # a file name is printed as UTF-8 whatever the locale says
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv[1:]))
