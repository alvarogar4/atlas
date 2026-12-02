"""Second half of the qmd-refresh hook (started by qmd-refresh.sh only when the user opted in).

Hook mode (event JSON on stdin): if a written file is a Markdown note inside the brain,
start a detached worker and leave at once. Claude Code names the file in tool_input.file_path.
Codex sends the apply_patch text in tool_input.command, read here with the header rules of its
parser (patch_paths). Relative paths are resolved against the event's cwd when it is absolute,
and skipped otherwise. A Codex patch counts only when it was applied on this machine.

Worker mode: run `<qmd> update` from the brain folder, one refresh at a time.
- QMD's update lists the files, then drops from the index what is not on its list. Two
  overlapping updates can therefore drop a note written between their two listings, so
  refreshes are serialised with a lock the system releases when the process ends.
- Writes that arrive while a refresh is waiting for its turn are covered by it: it lists the
  files after they were written. So at most one refresh waits, and a burst of writes costs two.
"""
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys


def worker(qmd: str, brain: str) -> None:
    state = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache"), "atlas")
    os.makedirs(state, mode=0o700, exist_ok=True)
    # Waiting: one place per QMD command and brain, because a refresh waiting for another brain
    # may not cover this one. Running: one at a time per QMD command, because two brains can
    # share one index.
    cmd = hashlib.sha256(os.fsencode(qmd)).hexdigest()[:12]
    both = hashlib.sha256(os.fsencode(qmd) + b"\0" + os.fsencode(os.path.realpath(brain))).hexdigest()[:12]
    waiting = open(os.path.join(state, f"qmd-refresh.{both}.waiting"), "w")
    try:
        fcntl.flock(waiting, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return  # a refresh is already waiting; it starts after this write and will see it
    running = open(os.path.join(state, f"qmd-refresh.{cmd}.running"), "w")
    fcntl.flock(running, fcntl.LOCK_EX)  # let the refresh in progress finish
    fcntl.flock(waiting, fcntl.LOCK_UN)  # from here on, a new write queues its own refresh
    subprocess.run([qmd, "update"], cwd=brain, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=900, check=False)


# What Rust's trim() removes: the Unicode White_Space characters. Python's strip() also removes
# U+001C to U+001F, so it cannot stand in for it.
WHITE_SPACE = ("\t\n\x0b\x0c\r \x85\xa0\u1680" + "".join(map(chr, range(0x2000, 0x200B)))
               + "\u2028\u2029\u202f\u205f\u3000")
ADD, DELETE, UPDATE, MOVE = "*** Add File: ", "*** Delete File: ", "*** Update File: ", "*** Move to: "
# A top-level line of environments.toml that sets one of the two keys deciding the default
# environment: a string without escapes, or true or false, then an optional comment.
TOML_KEY = re.compile(r"""(default|include_local)[ \t]*=[ \t]*"""
                      r"""(?:"([^"\\]*)"|'([^']*)'|(true|false))[ \t]*(?:#.*)?""")


def patch_paths(patch: str) -> list:
    """The paths a Codex patch adds, updates or moves to, read as Codex 0.172.0 reads them
    (codex-rs/apply-patch/src/streaming_parser.rs). Codex runs this hook only for a patch it
    parsed, so tracking where headers may stand is enough:
    - lines end at LF only (U+2028 and the like are text);
    - a header may have white space around it, except inside an update hunk, where only the
      trailing white space goes: there a line that starts with a space, + or - is file content;
    - `*** Move to: ` counts only between its `*** Update File: ` and the first changed line, where
      the one other line Codex accepts is `*** End of File`, which does nothing there;
    - `*** Environment ID: ` only stands before the first file header.
    Empty when the patch went to another environment than this machine (codex_on_this_machine)."""
    paths, env, mode, can_move = [], None, "", False
    for line in patch.split("\n"):
        probe = line.rstrip(WHITE_SPACE) if mode == UPDATE else line.strip(WHITE_SPACE)
        if probe == "*** End Patch":
            break
        if not mode and probe.startswith("*** Environment ID:"):
            env = probe[len("*** Environment ID:"):].strip(WHITE_SPACE)
        elif probe.startswith((ADD, DELETE, UPDATE)):
            mode = next(header for header in (ADD, DELETE, UPDATE) if probe.startswith(header))
            if mode != DELETE:
                paths.append(probe[len(mode):])
            can_move = mode == UPDATE
            continue
        elif can_move and probe.startswith(MOVE):
            paths.append(probe[len(MOVE):])
        elif can_move and probe == "*** End of File":
            continue  # a no-op before the first change, so a Move to may still follow
        can_move = False
    return paths if codex_on_this_machine(env) else []


def codex_on_this_machine(env) -> bool:
    """Whether Codex applied the patch to this machine's files. A patch may name its environment
    (`local` is this machine). Without one it goes to Codex's default environment, which Codex
    0.172.0 takes from the noise rendezvous variables, else from environments.toml in CODEX_HOME,
    else from CODEX_EXEC_SERVER_URL, else this machine (codex-rs/exec-server/src/environment.rs
    and environment_toml.rs). The hook inherits Codex's variables. It skips whenever one of the
    exec server variables is set, even where environments.toml would decide: stricter than Codex."""
    if env is not None:
        return env == "local"
    if any(os.environ.get(name, "").strip(WHITE_SPACE) for name in (
            "CODEX_EXEC_SERVER_URL", "CODEX_EXEC_SERVER_NOISE_REGISTRY_URL",
            "CODEX_EXEC_SERVER_NOISE_ENVIRONMENT_ID")):
        return False
    home = os.environ.get("CODEX_HOME") or os.path.expanduser("~/.codex")
    if not os.path.isabs(home):
        return False
    try:
        with open(os.path.join(home, "environments.toml"), encoding="utf-8") as file:
            lines = file.read().split("\n")
    except FileNotFoundError:
        return True  # as in Codex, a missing file (or a link to nothing) leaves this machine
    except (OSError, ValueError):
        return False  # a file Codex cannot read stops Codex from starting
    return toml_default_is_local(lines)


def toml_default_is_local(lines: list) -> bool:
    """Whether environments.toml makes this machine the default environment: its top-level
    `default` is `local`, or it has none, and `include_local` is not false. Only the lines before
    the first table are read, and any line there other than those two keys counts as not local."""
    default, include_local = None, True
    for line in lines:
        line = line.strip(" \t\r")
        if not line or line.startswith("#"):
            continue
        if line.startswith("["):
            break
        pair = TOML_KEY.fullmatch(line)
        if not pair:
            return False
        name, basic, literal, flag = pair.groups()
        text = basic if basic is not None else literal
        if name == "default" and text is not None:
            default = text.strip(WHITE_SPACE)  # Codex trims it
        elif name == "include_local" and flag is not None:
            include_local = flag == "true"
        else:
            return False
    return include_local and default in (None, "local")


def written(event: dict) -> list:
    """The files a Write or Edit touched, as absolute paths where they can be made absolute."""
    tool_input = event.get("tool_input") or {}
    cwd = event.get("cwd")
    base = cwd if isinstance(cwd, str) and os.path.isabs(cwd) else ""
    path = tool_input.get("file_path")
    if isinstance(path, str) and path:
        return [os.path.join(base, path)]
    patch = tool_input.get("command")
    if not isinstance(patch, str):
        return []
    # Codex resolves `..` by the letters of the path, before any symlink is followed.
    return [os.path.normpath(os.path.join(base, path)) for path in patch_paths(patch)]


def in_brain(path: object, root: str) -> bool:
    try:  # a relative path is skipped: never resolve it against the folder the hook runs in
        return (path.endswith(".md") and os.path.isabs(path)
                and os.path.commonpath([root, os.path.realpath(path)]) == root)
    except (AttributeError, TypeError, ValueError):
        return False


def hook(qmd: str, brain: str) -> None:
    try:
        paths = written(json.load(sys.stdin))
    except (ValueError, AttributeError):
        return
    root = os.path.realpath(brain)
    if not any(in_brain(path, root) for path in paths):
        return
    subprocess.Popen([sys.executable, "-I", os.path.abspath(__file__), "--worker", qmd, brain],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True, cwd="/")


if __name__ == "__main__":
    try:
        if len(sys.argv) == 4 and sys.argv[1] == "--worker":
            worker(sys.argv[2], sys.argv[3])
        elif len(sys.argv) == 3:
            hook(sys.argv[1], sys.argv[2])
    except Exception:  # a hook must never fail a tool call
        pass
