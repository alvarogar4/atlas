"""Second half of the session and tool-call log hook (started by log-hook.sh only when the user opted in).

Reads one hook event on stdin (Claude Code, Codex or Grok) and appends one line about it to

    <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl

What a line holds is decided in log_record.py and described in skills/analytics/reference/schema.md.
The config file is the one log-hook.sh read (its path is the only argument); keys come from that
file only, never from the environment. Nothing is printed, nothing goes to the network, and
whatever goes wrong the hook ends quietly with status 0: a hook must never fail a tool call.
It uses the standard library only: log-hook.sh starts it with -I -S, so nothing from the folder
the agent works in, the user's environment or an installed package is ever imported. It runs on
the Python 3.13 interpreter setup recorded (ATLAS_COMPOUND_PYTHON), and on no other: the
redaction rules and the native build's parity are checked on 3.13, and another version reads
some Unicode text differently.
"""
import sys

sys.dont_write_bytecode = True

import errno
import fcntl
import json
import os
import signal
import stat
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_copies
import log_lookup
import log_record

PYTHON = (3, 13)              # the only Python version that logs
INPUT_MAX = 64 * 1024 * 1024  # bytes read from stdin; a larger event is not logged
DEADLINE = 2                  # seconds all of it may take: the session end runs in the foreground
CLOEXEC = getattr(os, "O_CLOEXEC", 0)
OPEN_TRIES = 8                # opens of a log file that may fail with ENOENT (see append)
FOLDER = os.O_RDONLY | os.O_DIRECTORY | CLOEXEC


def append(path, line: bytes, dir_fd=None) -> bool:
    """Add one line to a log file with a single write on an O_APPEND descriptor, so lines from
    processes that write at the same moment never mix. Non-blocking, never through a link, and
    only into a regular file of the user's that has one name: a FIFO or a device where the log
    should be must not stall the agent, and a hard link there is another file under the log's
    name. Nothing is changed or written before that is known. When the file does not end with a
    newline (a write that a full disk cut short), the line starts with one, so the cut record
    never swallows this one. The look at the last byte and the write hold an exclusive flock on
    the file, the one the native hook takes too: without it, a writer that looks while another
    one's line is still being copied in finds no newline at the end and adds one, which leaves
    an empty line. The lock comes before the size is read; the deadline bounds the wait. A write
    that takes only part of the line (a signal, a disk close to full) is carried on under the
    lock until the line is whole; one that fails leaves the file at the size it had, so no cut
    line stays behind. On macOS an open that creates the file by name in its folder fails with
    ENOENT now and then while another hook creates the same file (the first events of a
    session): it is tried again, at most OPEN_TRIES times."""
    for tries in range(OPEN_TRIES, 0, -1):
        try:
            fd = os.open(path, os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | CLOEXEC, 0o600, dir_fd=dir_fd)
            break
        except FileNotFoundError:
            if tries == 1:
                raise
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return False
        fcntl.flock(fd, fcntl.LOCK_EX)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            return False
        if info.st_mode & 0o077:
            os.fchmod(fd, 0o600)
        if info.st_size and os.pread(fd, 1, info.st_size - 1) != b"\n":
            line = b"\n" + line
        done = 0
        try:
            while done < len(line):
                wrote = os.write(fd, line[done:])
                if wrote <= 0:
                    raise OSError(errno.EIO, "nothing written")
                done += wrote
        except OSError:
            if done:
                try:
                    os.ftruncate(fd, info.st_size)  # O_APPEND under the lock: what this write added is the end
                except OSError:
                    pass
            return False
        return True
    finally:
        os.close(fd)


def brain_of(config: Path):
    """The user's notes folder as the lookup parser wants it, or None when none is configured."""
    folder = cc.read_key("ATLAS_BRAIN_PATH", env=False, path=config)
    if not folder or not os.path.isdir(folder):
        return None
    return log_lookup.Brain(folder, cc.read_key("ATLAS_QMD_CMD", env=False, path=config) or "",
                            cc.read_key("ATLAS_OBSIDIAN_CMD", env=False, path=config) or "")


def folder_below(data: Path, parts: tuple, create: bool):
    """A descriptor on <data>/<parts...>, or None when a folder on the way is not there and
    `create` is off. The folders below the data folder are opened one by one, each relative to
    its parent and never through a link, and each must be the user's own: a link planted where
    the month's folder should be leads nowhere. With `create`, a missing one is made, and the
    log's folders are private."""
    fd = os.open(data, FOLDER)  # the data folder is the user's choice: a link on the way to it is theirs
    try:
        for part in (None, *parts):
            if part is not None:
                if create:
                    try:
                        os.mkdir(part, 0o700, dir_fd=fd)
                    except FileExistsError:
                        pass
                try:
                    below = os.open(part, FOLDER | os.O_NOFOLLOW, dir_fd=fd)
                except FileNotFoundError:
                    if create:
                        raise
                    return None
                os.close(fd)
                fd = below
            info = os.fstat(fd)
            if info.st_uid != os.geteuid():
                raise PermissionError(f"{part or data} is not this user's folder")
            if part is not None and info.st_mode & 0o077:
                os.fchmod(fd, 0o700)
        found, fd = fd, -1
        return found
    finally:
        if fd >= 0:
            os.close(fd)


def log_file(config: Path, machine: str, record: dict):
    """(a descriptor on the folder of the session's log file, the file's name), or None when no
    line may go there. The folder is the pinned data folder, else the state folder, with every link
    on the way to it followed. The hook never starts git and never looks for a checkout: setup
    checked, when it pinned the folder, that git would not commit it."""
    parts = ("logs", machine, record["ts"][:7])
    name = f"{log_record.stem(record['session'])}.jsonl"
    root = Path(os.path.realpath(cc.log_root(env=False, path=config)))
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder_below(root, parts, create=True), name


def main(config: Path, stream) -> None:
    if sys.version_info[:2] != PYTHON:
        return  # setup records a 3.13 interpreter; its check after `log on` says when none logs
    if cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=config) != "1":
        return  # log-hook.sh checked this already; a direct call gets the same answer
    raw = stream.read(INPUT_MAX + 1)
    if len(raw) > INPUT_MAX:
        return
    event = json.loads(raw)
    if not isinstance(event, dict):
        return
    if log_copies.steps_aside(event, log_record.agent_of(event), str(HERE.parent)):
        return  # the agent runs another enabled copy of the plugin, a newer one, and that copy logs the event
    machine = cc.machine(env=False, path=config)
    record = log_record.build(event, machine, brain=lambda: brain_of(config))
    line = log_record.encode(record) if record else None
    found = log_file(config, machine, record) if line else None
    if found:
        fd, name = found
        try:
            append(name, line, dir_fd=fd)
        finally:
            os.close(fd)


if __name__ == "__main__":
    try:
        # One deadline for all of it: a writer that holds stdin open, a disk that stalls. The
        # alarm ends the process quietly, whatever it is waiting for.
        signal.signal(signal.SIGALRM, lambda *_: os._exit(0))
        signal.alarm(DEADLINE)
        if len(sys.argv) == 2 and os.path.isabs(sys.argv[1]):
            main(Path(sys.argv[1]), sys.stdin.buffer)
    except BaseException:  # a bad event, a config that cannot be read, a folder that cannot be made: log nothing
        pass
    finally:
        # Python puts the default action back on every signal while it shuts down: an alarm
        # still pending then would end the process with SIGALRM instead of status 0.
        signal.alarm(0)
