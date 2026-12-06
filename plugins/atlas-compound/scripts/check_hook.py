"""Setup's check after `log on`: does an event reach the log?

    check_hook.py [CONFIG]     the Atlas config file (default: the one the tools use)

Sends one made-up event, a prompt of a session named `atlas-compound-check-<random>` with no text
of yours in it, through scripts/log-hook.sh the way an agent does, looks for its line in the log
folder, removes the file it made, and prints one line:

    LOGGED                             the hook works
    NOT LOGGED: <why, and what to do>  it does not

Exits 0 when the line arrived, 1 when it did not.
"""
import sys

sys.dont_write_bytecode = True

import os
import secrets
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

import compound_config as cc  # noqa: E402
import log_record  # noqa: E402


def why_not(config: Path) -> str:
    """What stopped the line, in the order the hook meets it."""
    if cc.read_key("ATLAS_COMPOUND_LOG", env=False, path=config) != "1":
        return "the log is off in the config (ATLAS_COMPOUND_LOG is not 1): turn it on first"
    try:
        cc.machine(env=False, path=config)
    except cc.ConfigError as exc:
        return f"this machine's tag cannot be read: {exc}"
    interpreter = cc.read_key("ATLAS_COMPOUND_PYTHON", env=False, path=config)
    hint = "record a Python 3.13 interpreter (setup's Python step)"
    if not interpreter:
        return f"no ATLAS_COMPOUND_PYTHON in the config: {hint}"
    if not (interpreter.startswith("/") and os.path.isfile(interpreter) and os.access(interpreter, os.X_OK)):
        return f"ATLAS_COMPOUND_PYTHON is not an absolute path to a program that runs: {hint}"
    done = subprocess.run([interpreter, "-I", "-S", "-c", "import sys"], capture_output=True, timeout=30, cwd="/")
    if done.returncode != 0:
        return f"ATLAS_COMPOUND_PYTHON does not run Python: {hint}"
    return f"the Python hook ran and wrote nothing: check that the data folder {cc.log_root(env=False, path=config)} can be written"


def main(argv: list) -> int:
    config = Path(argv[0]) if argv else cc.config_path()
    if not config.is_absolute():
        print("NOT LOGGED: the config path must start with /")
        return 1
    session = f"atlas-compound-check-{secrets.token_hex(6)}"
    event = ('{"hook_event_name": "UserPromptSubmit", "session_id": "%s", "cwd": "/", "prompt": "setup check"}' % session).encode()
    env = dict(os.environ, ATLAS_CONFIG=str(config))
    subprocess.run(["sh", str(HERE / "log-hook.sh")], input=event, env=env, capture_output=True, timeout=30, cwd="/")
    try:
        root = Path(os.path.realpath(cc.log_root(env=False, path=config))) / "logs" / cc.machine(env=False, path=config)
        made = sorted(root.glob(f"*/{log_record.stem(session)}.jsonl"))
    except (cc.ConfigError, OSError, ValueError):
        made = []
    logged = False
    for path in made:
        logged = logged or session in path.read_text(encoding="utf-8", errors="replace")
        path.unlink()
    print("LOGGED" if logged else f"NOT LOGGED: {why_not(config)}")
    return 0 if logged else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
