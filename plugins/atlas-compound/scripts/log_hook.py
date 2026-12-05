"""Second half of the session and tool-call log hook (started by log-hook.sh only when the user opted in).

Reads one hook event on stdin (Claude Code, Codex or Grok) and appends one line about it to

    <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl

What a line holds is decided in log_record.py and described in skills/analytics/reference/schema.md.
The config file is the one log-hook.sh read (its path is the only argument); keys come from that
file only, never from the environment. Nothing is printed, nothing goes to the network, and
whatever goes wrong the hook ends quietly with status 0: a hook must never fail a tool call.
It uses the standard library only: log-hook.sh starts it with -I -S, so nothing from the folder
the agent works in, the user's environment or an installed package is ever imported.
"""
import sys

sys.dont_write_bytecode = True

import json
import os
import signal
import stat
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_lookup
import log_record

INPUT_MAX = 64 * 1024 * 1024  # bytes read from stdin; a larger event is not logged
DEADLINE = 2                  # seconds all of it may take: the session end runs in the foreground
CLOEXEC = getattr(os, "O_CLOEXEC", 0)
FOLDER = os.O_RDONLY | os.O_DIRECTORY | CLOEXEC


def append(path, line: bytes, dir_fd=None) -> bool:
    """Add one line to a log file with a single write on an O_APPEND descriptor, so lines from
    processes that write at the same moment never mix. Non-blocking, never through a link, and
    only into a regular file of the user's that has one name: a FIFO or a device where the log
    should be must not stall the agent, and a hard link there is another file under the log's
    name. Nothing is changed or written before that is known. When the file does not end with a
    newline (a write that a full disk cut short), the line starts with one, so the cut record
    never swallows this one."""
    fd = os.open(path, os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | CLOEXEC, 0o600, dir_fd=dir_fd)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            return False
        if info.st_mode & 0o077:
            os.fchmod(fd, 0o600)
        if info.st_size and os.pread(fd, 1, info.st_size - 1) != b"\n":
            line = b"\n" + line
        return os.write(fd, line) == len(line)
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
    """(a descriptor on the folder of the session's log file, the file's name). compound_config
    asks git whether the folder could be committed and refuses it then, so nothing is logged:
    about the data folder, and about the month's folder the file really goes in, because an
    ignore rule can have an exception below the data folder. Those questions start git, so they
    are asked once per session: for the event that finds no file of the session yet."""
    parts = ("logs", machine, record["ts"][:7])
    name = f"{log_record.stem(record['session'])}.jsonl"
    data, _ = cc.data_source(env=False, path=config)
    try:
        fd = folder_below(data, parts, create=False)
    except FileNotFoundError:  # not even the data folder yet
        fd = None
    if fd is not None:
        try:
            if stat.S_ISREG(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
                return fd, name
        except FileNotFoundError:
            pass
        os.close(fd)
    cc.ensure_ignored(data)  # first: for .local/ it may add the line to the checkout's own exclude file
    cc.ensure_ignored(data.joinpath(*parts))
    cc.data_dir(env=False, path=config, check=False)  # makes the data folder, private
    return folder_below(data, parts, create=True), name


def main(config: Path, stream) -> None:
    if cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=config) != "1":
        return  # log-hook.sh checked this already; a direct call gets the same answer
    raw = stream.read(INPUT_MAX + 1)
    if len(raw) > INPUT_MAX:
        return
    event = json.loads(raw)
    if not isinstance(event, dict):
        return
    machine = cc.machine(env=False, path=config)
    record = log_record.build(event, machine, brain=lambda: brain_of(config))
    line = log_record.encode(record) if record else None
    if line:
        fd, name = log_file(config, machine, record)
        try:
            append(name, line, dir_fd=fd)
        finally:
            os.close(fd)


if __name__ == "__main__":
    try:
        # One deadline for all of it: a writer that holds stdin open, a disk that stalls, a git
        # that does not answer. The alarm ends the process quietly, whatever it is waiting for.
        signal.signal(signal.SIGALRM, lambda *_: os._exit(0))
        signal.alarm(DEADLINE)
        if len(sys.argv) == 2 and os.path.isabs(sys.argv[1]):
            main(Path(sys.argv[1]), sys.stdin.buffer)
    except BaseException:  # a bad event, a config that cannot be read, a folder that cannot be made: log nothing
        pass
