"""Copy another machine's tree of logs, eval runs or feedback entries beside this machine's.

    pull.sh [--dry-run] <rsync source> <local folder>

    <rsync source>   the other machine's folder, named after its machine tag:
                     server:.local/state/atlas/compound/logs/server
    <local folder>   the folder on this machine that holds one folder per machine:
                     ~/.local/state/atlas/compound/logs

It runs `rsync -a` from the source into <local folder>/<tag>/ and prints what arrived. Every
record and every path carries its machine's tag, so the copy only ever adds to or updates that
machine's own files. It takes no rsync option (so never `--delete`), and it refuses to write into
this machine's own folder. The data moves between two machines of the user and nowhere else.
"""
import sys

sys.dont_write_bytecode = True

import os
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))

import compound_config as cc

USAGE = "Usage: pull.sh [--dry-run] <rsync source> <local folder>"
TREES = ("logs", "evals", "feedback")  # folders that hold one folder per machine: never a machine's tag


def plan(argv: list, own: str):
    """(source, destination, dry run) for the arguments, or a ValueError that says what is wrong."""
    dry = [a for a in argv if a in ("--dry-run", "-n")]
    rest = [a for a in argv if a not in ("--dry-run", "-n")]
    if any(a.startswith("-") for a in rest):
        raise ValueError(f"No rsync option is taken here (a pull never deletes): {USAGE}")
    if len(rest) != 2 or not all(rest):
        raise ValueError(USAGE)
    source, local = rest[0].rstrip("/"), Path(rest[1]).expanduser()
    parts = source.replace(":", "/").split("/")
    tag, kind = parts[-1], parts[-2] if len(parts) > 1 else ""
    if not cc.MACHINE.match(tag) or tag in TREES:
        raise ValueError(f"The source must end in the other machine's tag (logs/<tag>): {tag!r} is not one")
    if tag == own:
        raise ValueError(f"{tag} is this machine's own tag: a pull never writes into this machine's folder")
    if not local.is_dir():
        raise ValueError(f"{local} is not a folder on this machine")
    if local.resolve().name in (tag, own):
        raise ValueError(f"{local} is one machine's folder: give the folder that holds it")
    if local.resolve().name != kind:
        raise ValueError(f"The two sides are not the same folder: the source is {kind}/{tag}, so the local folder "
                         f"must be the one named {kind}, not {local.resolve().name}")
    return source + "/", local / tag, bool(dry)


def main(argv: list) -> int:
    try:
        source, target, dry = plan(argv, cc.machine())
    except (ValueError, cc.ConfigError) as exc:
        print(exc, file=sys.stderr)
        return 2
    rsync = shutil.which("rsync")
    if not rsync:
        print("rsync is not installed", file=sys.stderr)
        return 3
    command = [rsync, "-a", "-i"] + (["--dry-run"] if dry else []) + ["--", source, f"{target}{os.sep}"]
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
