"""Copy another machine's tree of logs, eval runs or feedback entries beside this machine's.

    pull.sh [--dry-run] <rsync source> <local folder>

    <rsync source>   the other machine's folder, named after its machine tag:
                     server:.local/state/atlas/compound/logs/server
    <local folder>   the folder on this machine that holds one folder per machine, one of the
                     folders `query.sh --paths` lists: ~/.local/state/atlas/compound/logs

It runs rsync from the source into <local folder>/<tag>/ and prints what arrived: over ssh when
the source names a host, as a local copy otherwise. Every record and every path carries its
machine's tag, so the copy only ever adds to or updates that machine's own files. It takes no
rsync option (so never `--delete`), never replaces a file that is newer on this side
(`--update`), copies regular files and folders only (no link, no device,
no named pipe), refuses rsync's daemon syntax and a local source with a link in its path, and
refuses to write into this machine's own folder: this machine's tag is read from the config file,
as the log hook reads it, and a shell that exports another ATLAS_MACHINE is refused, because the
feedback and eval tools run from it write under that tag. It writes only into a folder that
analytics reads, by its real path, with no link from the data folder or the checkout's private
folder down to it, and, inside a git checkout, only where git ignores what arrives and tracks
no file. The data moves between two machines of the user and nowhere else.
"""
import sys

sys.dont_write_bytecode = True

import os
import shutil
import stat
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))
sys.path.insert(0, str(HERE))

import compound_config as cc
import query

USAGE = "Usage: pull.sh [--dry-run] <rsync source> <local folder>"
TREES = ("logs", "evals", "feedback")  # folders that hold one folder per machine: never a machine's tag


def first_link(root: Path, folder: Path):
    """The first link on the way from `root` (trusted as it is) down to `folder`, or None."""
    step = root
    for part in folder.relative_to(root).parts:
        step = step / part
        if os.path.islink(step):
            return step
    return None


def folders(found: dict) -> tuple:
    """({real path: the first link below its root, or None} of the folders a pull may write into,
    the real path of the folder whose subfolders may be written into too): the log's folder, every
    folder of eval runs and of feedback that analytics reads, and the data folder's evals/<plugin>/
    for a plugin no configured checkout holds. Each is checked from its root down (the data folder,
    a checkout's root or the state folder), before any link in it is followed: a folder reached
    through a link could be anywhere. A private folder is <base>/<plugin>/<kind>, its base the
    checkout's .compound/.local or the state folder's repos/<checkout>, so its root is three folders
    up: a .compound/.local that is itself a link to a shared folder is refused."""
    places = [(found["log_root"], found["logs"]), (found["data"], found["data"] / "evals")] + [
        (p["folder"].parents[3], p["folder"]) for p in found["evals"] + found["feedback"] if p.get("place", "plugin") == "plugin"]
    allowed = {}
    for root, folder in places:
        allowed.setdefault(Path(os.path.realpath(folder)), first_link(root, folder))
    return allowed, Path(os.path.realpath(found["data"] / "evals"))


def plan(argv: list, own: tuple, allowed: dict, evals_root: Path = None):
    """(source, destination, dry run) for the arguments, or a ValueError that says what is wrong.
    `own` holds this machine's tags: a source named after one is refused."""
    dry = [a for a in argv if a in ("--dry-run", "-n")]
    rest = [a for a in argv if a not in ("--dry-run", "-n")]
    if any(a.startswith("-") for a in rest):
        raise ValueError(f"No rsync option is taken here (a pull never deletes): {USAGE}")
    if len(rest) != 2 or not all(rest):
        raise ValueError(USAGE)
    source = rest[0].rstrip("/")
    if "::" in source or source.lower().startswith("rsync://"):
        raise ValueError("The source is in rsync's daemon syntax: give the folder as host:path (over ssh) or a local path")
    parts = source.replace(":", "/").split("/")
    tag, kind = parts[-1], parts[-2] if len(parts) > 1 else ""
    if not cc.MACHINE.match(tag) or tag in TREES:
        raise ValueError(f"The source must end in the other machine's tag (logs/<tag>): {tag!r} is not one")
    if tag in own:
        raise ValueError(f"{tag} is this machine's own tag: a pull never writes into this machine's folder")
    head, colon, _ = source.partition(":")
    if not (colon and head and "/" not in head):  # a local source, as rsync reads it: its own path, no link in it
        real = os.path.realpath(source)
        if real != os.path.abspath(source) or not (os.path.isdir(real) and not os.path.islink(real)):
            raise ValueError(f"{source} is not a folder, or has a link in its path: give its real path ({real})")
    try:
        local = Path(rest[1]).expanduser().resolve(strict=True)  # the real path: no link in it from here on
    except (OSError, RuntimeError):
        raise ValueError(f"{rest[1]} is not a folder on this machine") from None
    if not (os.path.isdir(local) and not os.path.islink(local)):
        raise ValueError(f"{rest[1]} is not a folder on this machine")
    if local.name == tag or local.name in own:
        raise ValueError(f"{local} is one machine's folder: give the folder that holds it")
    if local in allowed:
        link = allowed[local]
    elif local.parent == evals_root and evals_root in allowed:
        link = allowed[evals_root]
    else:
        raise ValueError(f"{local} is not a folder analytics reads: give one that `query.sh --paths` lists")
    if link is not None:
        raise ValueError(f"{link} is a link: a pull never writes through one")
    if local.name != kind:
        raise ValueError(f"The two sides are not the same folder: the source is {kind}/{tag}, so the local folder "
                         f"must be the one named {kind}, not {local.name}")
    target = local / tag
    if os.path.lexists(target):
        info = os.lstat(target)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
            raise ValueError(f"{target} is a link, not a folder, or not yours: nothing is copied into it")
    return source + "/", target, bool(dry)


def untracked(target: Path) -> None:
    """Inside a git checkout, what arrives must stay out of every commit: git ignores the tag
    folder and tracks no file under it (also one deleted from the disk, which the copy would
    bring back). Raises ConfigError or ValueError otherwise."""
    cc.ensure_ignored(target)
    if cc.inside_checkout(target):
        done = subprocess.run(["git", "--no-optional-locks", "-C", str(target.parent), "ls-files", "--", str(target)],
                              capture_output=True, text=True, timeout=20, env=cc.git_env())
        if done.returncode or done.stdout.strip():
            raise ValueError(f"{target} holds files that git tracks, or git did not answer: nothing is copied into it")


def main(argv: list) -> int:
    try:
        own, exported = cc.machine(env=False), cc.machine()
        if exported != own:
            raise ValueError(f"ATLAS_MACHINE is {exported} in this shell's environment, but this machine's tag in the Atlas "
                             f"config file is {own}: the feedback and eval tools run from this shell write this machine's "
                             f"records under {exported}, so a pull could overwrite them. Unset it, or set the same tag in "
                             "the config file, then pull")
        allowed, evals_root = folders(query.sources())
        source, target, dry = plan(argv, (*cc.own_machines(env=False), exported), allowed, evals_root)
        untracked(target)
    except (ValueError, cc.ConfigError, query.Stop) as exc:
        print(exc, file=sys.stderr)
        return 2
    rsync = shutil.which("rsync")
    if not rsync:
        print("rsync is not installed", file=sys.stderr)
        return 3
    # --update: a file that is newer here (this side went on with it) is never replaced by an older copy.
    command = [rsync, "-a", "--update", "--no-links", "--no-devices", "--no-specials", "-i"] + (["--dry-run"] if dry else []) + [
        "--", source, f"{target}{os.sep}"]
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
