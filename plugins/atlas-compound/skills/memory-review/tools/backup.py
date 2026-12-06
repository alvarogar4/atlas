"""Copies of files taken before a memory review changes them, and what each change did. The only
writer of this skill. It writes in its own run folder, and outside it one thing only: the empty
file that `save --expect absent` creates.

    sh ../../setup/tools/python.sh backup.py start              make a run folder and print it
    sh ../../setup/tools/python.sh backup.py save RUN FILE...   copy each file into the run folder
    sh ../../setup/tools/python.sh backup.py save RUN --expect SHA256 FILE    the same, only if the file has that sha256
    sh ../../setup/tools/python.sh backup.py save RUN --expect absent FILE    create the file, only if it does not exist
    sh ../../setup/tools/python.sh backup.py diff RUN FILE...   the lines changed since the last save
    sh ../../setup/tools/python.sh backup.py undo RUN           print the commands that put every file back

`start` makes ${XDG_STATE_HOME:-~/.local/state}/atlas/compound/memory-review/<machine>/<UTC time>/,
private (mode 700) and outside any git checkout: it refuses a place inside one.

`save` copies the real file behind each path (a link is followed, and the line it prints names the
real file) to RUN/files/<the real path>, mode 600, and adds a line to RUN/manifest.jsonl with the
file's sha256 and its mode. The first state of a file in a run is the one that counts: a file that
has its copy keeps it (`kept:`, after the copy is checked against the manifest), and a path that
had no file is recorded once as new (`new:`), whatever is saved under it later. A copy that the
manifest does not list is never deleted: it is taken over when it equals the file, and otherwise
the save stops and names both. Every save also keeps the file as it is now in RUN/last/, and
records what it saw, for `diff`.

With `--expect`, `save` copies nothing unless the file is the one that was approved: the bytes it
copies have that sha256, or, for `absent`, no file is there. Then it creates the file itself,
empty, private (mode 600) and exclusively, so that nothing another program put there in between is
overwritten. It records that it is about to create it first: a save killed between the create and
its record is finished by the next `save` of that file, which takes the empty file as its own
(an empty file another program made there in that moment too: a known limit).

`diff` prints what changed in a file since its last `save`: the changed lines only, with no line
around them, every value that looks like a secret removed, and the file's sha256 as it is now.
When the file holds such a value, or held one before the change, or is not UTF-8 text, only the
line numbers are printed. When the copy of the last save is gone or is not what that save
recorded, nothing is compared.

`undo` prints one shell command per file of the run and runs none: `cp` of the first copy over the
file and then `chmod` to the mode it had, or `rm` for a file the run created. Every path is quoted
for the shell. A file whose copy no longer matches the manifest gets no command.

A session transcript, a settings file or a .env file is never copied or compared, as the inventory
never reads one: by its own path or through a link.

Every line this tool prints passes the inventory's masking first.

RUN is a folder that `start` made on this machine: anything else is refused, and so is a run
folder that is not private or has a link where a folder or the manifest should be.

Exit code 0 when every file was saved, kept, recorded, compared or given its command; 1 when one
was not, or the folder or the config cannot be used; 2 for a wrong command line. Standard library
only, Python 3.13, through the launcher (`../../setup/tools/python.sh`). Never touches the network.
"""
import contextlib
import difflib
import fcntl
import hashlib
import json
import os
import re
import shlex
import stat
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc
import inventory

MANIFEST = "manifest.jsonl"
PARTS = ("files", "last", "tmp")       # first copies, the state at the last save, copies being written
FIRST = ("saved", "new")               # a file's first state in the run; a `seen` line is what one save saw
SHA256 = re.compile(r"[0-9a-f]{64}")
MODE = re.compile(r"[0-7]{3,4}")
COMPARED = 1_000_000                   # changed lines of one side times those of the other that are still matched up
NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)


class BackupError(Exception):
    pass


def root(tag: str = None) -> Path:
    """Where this machine's run folders live, as a real path."""
    return Path(os.path.realpath(cc.state_dir() / "memory-review")) / (tag or cc.machine())


def start() -> Path:
    """Make this run's folder and return it."""
    base = root()
    if cc.inside_checkout(base):
        raise BackupError(f"{base} is inside a git checkout: point XDG_STATE_HOME at a folder outside any repository")
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for suffix in [""] + [f"-{n}" for n in range(2, 100)]:
        run = base / (stamp + suffix)
        try:
            run.mkdir(mode=0o700)
        except FileExistsError:
            continue
        for part in PARTS:
            (run / part).mkdir(mode=0o700)
        return run
    raise BackupError(f"no free run folder under {base}")


def _private(path: Path, what: int) -> bool:
    """Whether a path is what it should be (a folder or a regular file, never a link), owned by
    this user and closed to everyone else."""
    try:
        info = os.lstat(path)
    except OSError:
        return False
    return stat.S_IFMT(info.st_mode) == what and info.st_uid == os.geteuid() and not stat.S_IMODE(info.st_mode) & 0o077


def check_run(run: Path) -> Path:
    """The run folder behind a path, as a real path. Only a folder that `start` made is one: under
    this machine's folder in the state folder, outside any git checkout, private, with its three
    folders, and with no link in place of a folder or of the manifest."""
    real = Path(os.path.realpath(os.path.abspath(run.expanduser())))
    base = root()
    if real.parent not in [root(tag) for tag in cc.own_machines()]:  # also the folder of this machine's earlier tag
        raise BackupError(f"{run} is not a run folder of this machine: `start` makes one under {base}")
    if cc.inside_checkout(real):
        raise BackupError(f"{real} is inside a git checkout")
    if not all(_private(path, stat.S_IFDIR) for path in (real, *(real / part for part in PARTS))):
        raise BackupError(f"{real} is not a private run folder (mode 700, with {', '.join(PARTS)} in it and no link): make one with `start`")
    if os.path.lexists(real / MANIFEST) and not _private(real / MANIFEST, stat.S_IFREG):
        raise BackupError(f"{real / MANIFEST} is a link, or is not private: not writing to it")
    return real


@contextlib.contextmanager
def locked(run: Path):
    """One save or diff at a time per run folder."""
    fd = os.open(run, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def place(run: Path, part: str, real: Path, make: bool = False) -> Path:
    """Where a file's copy sits in one part of the run: RUN/<part>/<the real path>. No folder on
    the way may be a link; with `make`, the missing ones are made."""
    step = run / part
    for name in real.parts[1:-1]:
        step = step / name
        if make:
            with contextlib.suppress(FileExistsError):
                os.mkdir(step, 0o700)
        if os.path.lexists(step) and not stat.S_ISDIR(os.lstat(step).st_mode):
            raise BackupError(f"{step} is a link or a file where a folder belongs: not writing through it")
    return step / real.name


def _regular(path: Path) -> bool:
    try:
        return stat.S_ISREG(os.lstat(path).st_mode)
    except OSError:
        return False


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def copy_bytes(source: Path, out) -> None:
    with open(source, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            out.write(chunk)
        out.flush()
        os.fsync(out.fileno())


def stash(run: Path, part: str, real: Path, info, replace: bool = False, expect: str = None) -> tuple:
    """Copy a file into one part of the run and return (the copy, its sha256). The bytes go to a
    temporary name first and are checked against the file, and against `expect` when the caller
    has a sha256 that was approved. Then the copy is published under its own name: without
    `replace` by an exclusive create, which never overwrites."""
    dest = place(run, part, real, make=True)
    fd, name = tempfile.mkstemp(dir=run / "tmp")              # created exclusively, mode 600
    tmp = Path(name)
    try:
        with os.fdopen(fd, "wb") as out:
            copy_bytes(real, out)
        made = digest(tmp)
        if made != digest(real):
            raise BackupError(f"the copy of {real} does not match the file: the copy failed, or the file changed meanwhile")
        if expect is not None and made != expect:
            raise BackupError(stale(real, f"its sha256 is now {made}"))
        os.utime(tmp, ns=(info.st_atime_ns, info.st_mtime_ns))
        if replace:
            os.replace(tmp, dest)
        else:
            os.link(tmp, dest)
    except FileExistsError:
        raise BackupError(f"{dest} appeared while {real} was being copied: not overwritten") from None
    finally:
        tmp.unlink(missing_ok=True)
    return dest, made


def create(real: Path):
    """Create an empty file, exclusively: a file that another program made meanwhile is not written
    over. Private (mode 600): it is about to hold a memory or an instruction."""
    os.close(os.open(real, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NOFOLLOW, 0o600))


def last_status(run: Path, real: Path):
    """The status of the last record of a real file in this run, or None."""
    return next((r.get("status") for r in reversed(records(run)) if r.get("real") == str(real)), None)


def stale(real: Path, now: str) -> str:
    return (f"{real} is not the file that was approved ({now}): nothing was copied. "
            "Run the inventory again, show the item again and wait for a new OK")


def records(run: Path) -> list:
    """The manifest's records. A line that is not one, as a kill during a write leaves, is skipped."""
    try:
        fd = os.open(run / MANIFEST, os.O_RDONLY | NOFOLLOW)
    except FileNotFoundError:
        return []
    found = []
    with open(fd, "rb") as f:
        for line in f.read().splitlines():
            with contextlib.suppress(ValueError):
                record = json.loads(line)
                if isinstance(record, dict):
                    found.append(record)
    return found


def first(run: Path, real: Path):
    """The first record of a real file in this run: the state that an undo goes back to."""
    return next((r for r in records(run) if r.get("real") == str(real) and r.get("status") in FIRST), None)


def seen(run: Path, real: Path):
    """What the last finished save of a real file saw: a record with its sha256, or None for no file."""
    return next((r for r in reversed(records(run)) if r.get("real") == str(real) and r.get("status") == "seen"), None)


def _note(run: Path, record: dict):
    fd = os.open(run / MANIFEST, os.O_RDWR | os.O_APPEND | os.O_CREAT | NOFOLLOW, 0o600)
    with open(fd, "r+b") as f:
        size = f.seek(0, os.SEEK_END)
        if size:
            f.seek(size - 1)
            if f.read(1) != b"\n":                              # a line cut short by a kill: the next one starts clean
                f.write(b"\n")
        f.write((json.dumps(record, ensure_ascii=False) + "\n").encode())
        f.flush()
        os.fsync(f.fileno())


def _paths(path: Path) -> tuple:
    """(the path as given, made absolute; the real file; the words that say how it was reached).
    A session transcript, a settings file or a .env file, by either path, is refused: the
    inventory never reads one, and this tool never copies or compares one."""
    given = Path(os.path.abspath(path.expanduser()))
    real = Path(os.path.realpath(given))
    if inventory.NEVER.search(str(given)) or inventory.NEVER.search(str(real)):
        raise BackupError(f"{given} is a session transcript, a settings file or a .env file: never copied or compared")
    return given, real, f" (reached through {given})" if real != given else ""


def save(run: Path, path: Path, expect: str = None) -> str:
    """Copy one file into the run folder and return the line to print. `expect` is the sha256 the
    file must have, or "absent" for a file that must not exist and is then created empty."""
    given, real, via = _paths(path)
    with locked(run):
        for left in (run / "tmp").iterdir():                    # what a save that was killed left behind
            left.unlink()
        known = first(run, real)
        try:
            info = os.stat(real)
        except FileNotFoundError:
            info = None
            if known is None and os.path.lexists(given):
                raise BackupError(f"{given} is a link whose target does not exist") from None
        if info is not None and not stat.S_ISREG(info.st_mode):
            raise BackupError(f"{real} is not a regular file")
        # A save killed between its create and its record left an empty file and a `creating` line:
        # that file is this run's own, so the save goes on as if it had just made it.
        resumed = (expect == "absent" and known is None and info is not None and info.st_size == 0
                   and last_status(run, real) == "creating")
        if resumed:
            info = None
        if expect is not None and (info is None) != (expect == "absent"):
            raise BackupError(stale(real, "it does not exist" if info is None else "it exists now"))
        want = None if expect == "absent" else expect
        if want is not None and digest(real) != want:
            raise BackupError(stale(real, f"its sha256 is now {digest(real)}"))
        copy = place(run, "files", real)
        record = {"v": 1, "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "machine": run.parent.name,
                  "path": str(given), "real": str(real)}
        if known is None and os.path.lexists(copy):
            # A copy with no line in the manifest may be the only one from before a change: never deleted.
            if info is None or not _regular(copy) or digest(copy) != digest(real) or want not in (None, digest(copy)):
                raise BackupError(f"{copy} is in the run with no line in the manifest, and it is not the same as {real}: "
                                  "neither was touched. Compare the two, then start a new run")
            _note(run, {**record, "status": "saved", "sha256": digest(copy), "mode": f"{stat.S_IMODE(info.st_mode):04o}",
                        "backup": str(copy), "bytes": info.st_size})
            line = f"saved: {real}{via} → {copy} (the copy was already there and equals the file)"
        elif known is None and info is None:
            if expect == "absent" and not resumed:              # the intent first, so a kill after the create is known
                if not real.parent.is_dir():
                    raise BackupError(f"{real.parent} does not exist: nothing was created")
                _note(run, {**record, "status": "creating"})
                try:
                    create(real)
                except OSError:                                 # another program's file, say: never this run's to remove
                    _note(run, {**record, "status": "abandoned"})
                    raise
            _note(run, {**record, "status": "new"})
            line = f"new: {given} does not exist yet (nothing to copy; delete it to undo)"
        elif known is None:
            copy, made = stash(run, "files", real, info, expect=want)
            _note(run, {**record, "status": "saved", "sha256": made, "mode": f"{stat.S_IMODE(info.st_mode):04o}",
                        "backup": str(copy), "bytes": info.st_size})
            line = f"saved: {real}{via} → {copy}"
        elif known.get("status") == "new":
            line = f"new: {real}{via} did not exist before this run (nothing was copied; delete it to undo)"
        elif not _regular(copy) or digest(copy) != known.get("sha256"):
            raise BackupError(f"the copy of {real} from before this run is gone or no longer matches the manifest ({copy}): "
                              "it is not replaced, because the file may have changed since. Start a new run")
        else:
            line = f"kept: {real}{via} already has its copy from before this run: {copy}"
        if expect == "absent":
            if known is not None:
                create(real)
            info = os.stat(real)
            line = (f"{line}; it was created empty again" if known and known.get("status") == "saved" else
                    f"new: {real}{via} was created empty by this run (delete it to undo)")
        if info is None:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(place(run, "last", real))
            now = None
        else:
            now = stash(run, "last", real, info, replace=True, expect=want)[1]
        _note(run, {"v": 1, "at": record["at"], "machine": record["machine"], "status": "seen", "real": str(real),
                    "sha256": now})                                                         # what `diff` compares with
    return line


def undo(run: Path) -> tuple:
    """The commands that put every file of the run back, and the files that get none, as two lists
    of lines. Nothing is run. A command is built only from a copy that still equals its manifest
    line, with every path quoted for the shell and the mode checked to be one."""
    lines, notes, done = [], [], set()
    with locked(run):
        for r in records(run):
            real = r.get("real")
            if r.get("status") not in FIRST or not isinstance(real, str) or not os.path.isabs(real) or real in done:
                continue
            done.add(real)
            if r["status"] == "new":
                line = f"rm -f {shlex.quote(real)}"
            else:
                copy = place(run, "files", Path(real))
                if not _regular(copy) or digest(copy) != r.get("sha256"):
                    notes.append(f"NO COMMAND: {real}: its copy is gone or no longer matches the manifest ({copy})")
                    continue
                if not MODE.fullmatch(str(r.get("mode"))):
                    notes.append(f"NO COMMAND: {real}: the manifest holds no mode for it; its copy is {copy}")
                    continue
                line = f"cp {shlex.quote(str(copy))} {shlex.quote(real)} && chmod {r['mode']} {shlex.quote(real)}"
            if inventory.mask(line) != line or any(ord(c) < 32 or ord(c) == 127 for c in line):
                # Masked, the command would name another path; with a line break in it, it would be two commands.
                notes.append(f"NO COMMAND: {real!r}: the path holds what looks like a secret, or a control character. "
                             f"Take the paths from {run / MANIFEST}")
                continue
            lines.append(line)
    return lines, notes


def _lines(path: Path):
    """A file's lines, its sha256 and whether it is text that can be shown (UTF-8, no NUL byte),
    or (None, None, True) when there is no regular file."""
    try:
        data = inventory.read_regular(path)
    except FileNotFoundError:
        return None, None, True
    except inventory.TooLarge:
        raise BackupError(f"{path} is over 4 MiB: not compared") from None
    text = b"\0" not in data
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        text = False
    return data.decode("utf-8", errors="replace").splitlines(), hashlib.sha256(data).hexdigest(), text


def _range(start: int, count: int) -> str:
    return str(start + 1) if count == 1 else f"{start + 1 if count else start},{count}"


def hunks(old: list, new: list):
    """The changed stretches as (header, lines), in the form of a unified diff with no context.
    The lines both sides start and end with are set aside first, and the rest is matched up
    without the shortcut that gives up on a line that repeats often. Past COMPARED the rest is one
    stretch with no lines: (header, None)."""
    head = 0
    while head < min(len(old), len(new)) and old[head] == new[head]:
        head += 1
    tail = 0
    while tail < min(len(old), len(new)) - head and old[-1 - tail] == new[-1 - tail]:
        tail += 1
    a, b = old[head:len(old) - tail], new[head:len(new) - tail]
    if len(a) * len(b) > COMPARED:
        yield f"@@ -{_range(head, len(a))} +{_range(head, len(b))} @@", None
        return
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag != "equal":
            yield (f"@@ -{_range(head + i1, i2 - i1)} +{_range(head + j1, j2 - j1)} @@",
                   ["-" + line for line in a[i1:i2]] + ["+" + line for line in b[j1:j2]])


def diff(run: Path, path: Path) -> str:
    """What changed in one file since its last `save`, as text to print: changed lines only,
    masked, or line numbers only when either side holds what looks like a secret or is not text."""
    given, real, via = _paths(path)
    with locked(run):
        known, state = first(run, real), seen(run, real)
        if known is None or state is None:
            raise BackupError(f"{real} has no copy in this run: run `save` before the change")
        old, was, old_text = _lines(place(run, "last", real))
        if was != state.get("sha256"):
            # Without this, a lost copy would make the whole file look new and print every line of it.
            raise BackupError(f"the copy of {real} from its last save is gone or is not what that save recorded. "
                              "Run `save` again before the next change")
        new, sha, new_text = _lines(real)
    now = f"sha256 now: {sha}"
    if new is None:
        if old is None:
            return f"no change: {real}{via} does not exist"
        copy = f"; its copy from before this run: {place(run, 'files', real)}" if known.get("status") == "saved" else ""
        return f"removed: {real}{via} ({len(old)} lines){copy}"
    if old == new:
        return (f"no change: {real}{via}" if was == sha else f"changed: {real}{via} (line endings or the last line's end only)") + f"\n{now}"
    why = ("the file is not UTF-8 text" if not (old_text and new_text) else
           "the file holds, or held before this change, what looks like a secret"
           if any(inventory.secret_lines(side)[0] for side in (old or [], new)) else "")
    out = [("changed: " if old else "created: ") + f"{real}{via}" + (f" (content not shown: {why})" if why else "")]
    for header, lines in hunks(old or [], new):
        out.append(header)
        if lines is None:
            out.append("(too many lines changed to match them up: lines not shown)")
        elif not why:
            out += lines
    return inventory.mask("\n".join(out)) + f"\n{now}"


def emit(text, stream=None):
    """The output boundary: every line this tool prints, on either stream, is masked here."""
    print(inventory.mask(str(text)), file=stream or sys.stdout)


def main(argv: list) -> int:
    sys.stdout.reconfigure(encoding="utf-8")          # the output is UTF-8 whatever the locale says
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        if argv == ["start"]:
            emit(start())
            return 0
        if argv[:1] == ["undo"] and len(argv) == 2:
            lines, notes = undo(check_run(Path(argv[1])))
            for line in lines:
                emit(line)
            for note in notes:
                emit(note, sys.stderr)
            return 1 if notes else 0
        if argv[:1] in (["save"], ["diff"]) and len(argv) >= 3:
            names, expect = argv[2:], []
            if argv[0] == "save" and names[0] == "--expect":
                if len(names) != 3 or not (names[1] == "absent" or SHA256.fullmatch(names[1])):
                    names = []                                  # one sha256 or `absent`, then one file
                expect, names = names[1:2], names[2:]
            run, failed = check_run(Path(argv[1])) if names else None, 0
            for name in names:
                try:
                    emit(save(run, Path(name), *expect) if argv[0] == "save" else diff(run, Path(name)))
                except (BackupError, OSError) as exc:
                    failed += 1
                    emit(f"{'NOT SAVED' if argv[0] == 'save' else 'NOT COMPARED'}: {name}: {exc}", sys.stderr)
            if names:
                return 1 if failed else 0
        emit(__doc__.strip().split("\n\n")[1], sys.stderr)
        return 2
    except (BackupError, cc.ConfigError, OSError) as exc:
        emit(exc, sys.stderr)
        return 1
    except Exception as exc:                                  # nothing, a traceback included, leaves unmasked
        emit(f"{type(exc).__name__}: {exc}", sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
