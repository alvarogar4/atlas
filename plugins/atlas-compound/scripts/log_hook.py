"""Second half of the session and tool-call log hook (started by log-hook.sh only when the user opted in).

Reads one hook event on stdin (Claude Code, Codex or Grok) and appends one line about it to

    <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl

What a line holds is decided in log_record.py and described in skills/analytics/reference/schema.md.
The config file is the one log-hook.sh read (its path is the only argument); keys come from that
file only, never from the environment. Nothing is printed, nothing goes to the network, and
whatever goes wrong the hook ends quietly with status 0: a hook must never fail a tool call.
"""
import sys

sys.dont_write_bytecode = True

import json
import os
import stat
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc
import log_lookup
import log_record

INPUT_MAX = 64 * 1024 * 1024  # bytes read from stdin; a larger event is not logged


def append(path: Path, line: bytes) -> bool:
    """Add one line to a log file with a single write on an O_APPEND descriptor, so lines from
    processes that write at the same moment never mix. Non-blocking, never through a link, and
    only into a regular file: a FIFO or a device where the log should be must not stall the agent."""
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
                 | getattr(os, "O_CLOEXEC", 0), 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return False
        if info.st_mode & 0o077:
            os.fchmod(fd, 0o600)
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


def log_file(config: Path, machine: str, record: dict) -> Path:
    """The session's log file, with its folders made. compound_config asks git whether the data
    folder could be committed and refuses it then, so nothing is logged. That question starts
    git, so it is asked once per session: for the event that finds no file of the session yet."""
    parts = ("logs", machine, record["ts"][:7])
    name = f"{cc.safe_name(record['session'])}.jsonl"
    folder = cc.data_dir(env=False, path=config, check=False)
    if not os.path.isfile(folder.joinpath(*parts, name)):
        folder = cc.data_dir(env=False, path=config, check=True)
    for part in parts:  # each one private, not only the last
        folder = folder / part
        try:
            os.mkdir(folder, 0o700)
        except FileExistsError:
            pass
    return folder / name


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
        append(log_file(config, machine, record), line)


if __name__ == "__main__":
    try:
        if len(sys.argv) == 2 and os.path.isabs(sys.argv[1]):
            main(Path(sys.argv[1]), sys.stdin.buffer)
    except BaseException:  # a bad event, a config that cannot be read, a folder that cannot be made: log nothing
        pass
