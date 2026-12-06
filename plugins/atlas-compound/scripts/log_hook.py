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

import fcntl
import json
import os
import signal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_lookup
import log_record

PYTHON = (3, 13)              # the only Python version that logs
INPUT_MAX = 64 * 1024 * 1024  # bytes read from stdin; a larger event is not logged
DEADLINE = 2                  # seconds all of it may take: the session end runs in the foreground
OPEN_TRIES = 8                # opens of a log file that may fail with ENOENT (see append)


def append(path, line: bytes) -> None:
    """Add one line to a log file on an O_APPEND descriptor, under an exclusive flock (the one the
    native hook takes too), so lines from hooks that write at the same moment never mix. The
    deadline bounds the wait for the lock. On macOS an open that creates the file fails with
    ENOENT now and then while another hook creates the same file (the first events of a
    session): it is tried again, at most OPEN_TRIES times."""
    for tries in range(OPEN_TRIES, 0, -1):
        try:
            fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_CLOEXEC, 0o600)
            break
        except FileNotFoundError:
            if tries == 1:
                raise
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        while line:
            line = line[os.write(fd, line):]
    finally:
        os.close(fd)


def brain_of(config: Path):
    """The user's notes folder as the lookup parser wants it, or None when none is configured."""
    folder = cc.read_key("ATLAS_BRAIN_PATH", env=False, path=config)
    if not folder or not os.path.isdir(folder):
        return None
    return log_lookup.Brain(folder, cc.read_key("ATLAS_QMD_CMD", env=False, path=config) or "",
                            cc.read_key("ATLAS_OBSIDIAN_CMD", env=False, path=config) or "")


def log_file(config: Path, machine: str, record: dict) -> Path:
    """The session's log file: <data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl, its
    folders made private when they are made. The data folder is the pinned one, else the state
    folder."""
    folder = Path(os.path.realpath(cc.log_root(env=False, path=config)))
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    for part in ("logs", machine, record["ts"][:7]):
        folder = folder / part
        folder.mkdir(mode=0o700, exist_ok=True)
    return folder / f"{log_record.stem(record['session'])}.jsonl"


def main(config: Path, stream) -> None:
    if sys.version_info[:2] != PYTHON:
        return  # setup records a 3.13 interpreter; its check after `log on` says when none logs
    if cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=config) != "1":
        return  # log-hook.sh checked this already; a direct call gets the same answer
    machine = cc.machine(env=False, path=config)  # before the event, as the native hook reads it: it makes none
    raw = stream.read(INPUT_MAX + 1)
    if len(raw) > INPUT_MAX:
        return
    event = json.loads(raw)
    if not isinstance(event, dict):
        return
    record = log_record.build(event, machine, brain=lambda: brain_of(config))
    line = log_record.encode(record) if record else None
    if line:
        append(log_file(config, machine, record), line)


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
