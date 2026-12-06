"""Parity checks for the native log hook: `uv run --no-project --quiet python -I selftest.py`.

The Python modules in ../scripts are the reference and the native build (this folder) must write
the same bytes. Python is right by definition: any difference is a bug of the port.

1. gen.py --check: python.rs is what gen.py makes from this Python.
2. With a native build (scripts/build-hook.sh made one for this plugin version):
   - the redaction corpus of the base selftest, as the shell commands, searches, web calls,
     prompts and errors of each agent, and the events the native hook hands to Python (a lone
     surrogate, another encoding, deep nesting, a session start and end), each run by Python and
     by the native hook into a fresh folder: the files, their bytes and their modes must be the
     same (the time stamp aside);
   - the base selftest (../scripts/selftest.py) runs again with the native hook in place of the
     Python half: all its checks must pass, and every log tree must equal the Python run's;
   - log-hook.sh picks the native hook when there is a build, and Python otherwise, and
     build-hook.sh --check tells a stale build; many native hooks appending at once keep every
     line whole.
   Without a build, part 2 is skipped with a note, or fails with ATLAS_COMPOUND_REQUIRE_NATIVE=1
   (a run that must check parity, like the one before a pull request).
"""
import sys

sys.dont_write_bytecode = True

import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import time
from pathlib import Path

HOOK = Path(__file__).resolve().parent
PLUGIN = HOOK.parent
SCRIPTS = PLUGIN / "scripts"
sys.path[:0] = [str(SCRIPTS), str(PLUGIN / "skills" / "setup" / "tools"), str(HOOK)]

import compound_config as cc  # noqa: E402
import gen  # noqa: E402
import log_hook  # noqa: E402
import log_record as rec  # noqa: E402

spec = importlib.util.spec_from_file_location("base_selftest", SCRIPTS / "selftest.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

checks = 0
TS = re.compile(rb'"ts":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"')


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}:\n  python: {expected!r}\n  native: {actual!r}")
    checks += 1


def version() -> str:
    return json.loads((PLUGIN / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]


def cache_root(env=os.environ) -> Path:
    cache = env.get("XDG_CACHE_HOME", "")
    return Path(cache if cache.startswith("/") else env.get("HOME", "") + "/.cache") / "atlas" / "compound" / "hook"


def test_generated():
    check((HOOK / "src" / "python.rs").read_text(encoding="utf-8") == gen.python(), True,
          "python.rs is what gen.py makes from this Python (run gen.py)")


# --- 2a. one event, both hooks ---------------------------------------------------------------------

class Pair:
    """Two throwaway data folders with the same config, one run by Python, one by the native hook."""

    def __init__(self, tmp: Path, native: Path, extra: str = "", machine: str = "box-a"):
        self.tmp, self.native, self.extra, self.machine = tmp, native, extra, machine
        tmp.mkdir(parents=True, exist_ok=True)
        self.home = tmp / "home"
        self.home.mkdir(parents=True, exist_ok=True)
        self.env = {"PATH": "/usr/bin:/bin", "HOME": str(self.home), "XDG_STATE_HOME": str(tmp / "state"), "LANG": "C.UTF-8"}
        self.deferred = 0

    def config(self, side: str) -> Path:
        cfg = self.tmp / f"{side}.env"
        machine = f"ATLAS_MACHINE={self.machine}\n" if self.machine else ""
        cfg.write_text(f"ATLAS_COMPOUND_LOG=1\n{machine}ATLAS_COMPOUND_DATA={self.tmp / side}\n{self.extra}", encoding="utf-8")
        return cfg

    def python(self, data: bytes, process: bool):
        cfg = self.config("py")
        if process:
            subprocess.run([sys.executable, "-I", "-S", str(SCRIPTS / "log_hook.py"), str(cfg)], input=data, env=self.env,
                           capture_output=True, timeout=60, cwd="/")
            return
        saved, here = dict(os.environ), os.getcwd()
        os.environ.clear()
        os.environ.update(self.env)
        os.chdir("/")
        try:
            log_hook.main(cfg, io.BytesIO(data))
        except BaseException:  # what __main__ does
            pass
        finally:
            os.chdir(here)
            os.environ.clear()
            os.environ.update(saved)

    def rust(self, data: bytes):
        cfg = self.config("rs")
        done = subprocess.run([str(self.native), str(cfg), str(PLUGIN), sys.executable], input=data, env=self.env, capture_output=True,
                              timeout=60, cwd="/")
        check((done.stdout, done.stderr, done.returncode in (0, 3)), (b"", b"", True), "the native hook prints nothing and exits 0 or 3")
        if done.returncode == 3:
            self.deferred += 1
            subprocess.run([sys.executable, "-I", "-S", str(SCRIPTS / "log_hook.py"), str(cfg)], input=data, env=self.env,
                           capture_output=True, timeout=60, cwd="/")

    def same(self, data: bytes, label: str, process: bool = False) -> bool:
        """Whether Python logged the event, once both sides wrote the same."""
        for side in ("py", "rs"):
            shutil.rmtree(self.tmp / side, ignore_errors=True)
        self.python(data, process)
        self.rust(data)
        want = tree(self.tmp / "py")
        check(tree(self.tmp / "rs"), want, f"{label}: {data[:300]!r}")
        return bool(want)


def tree(folder: Path) -> dict:
    """Every path under a folder: its kind, mode and bytes (the time stamp of a line aside)."""
    found = {}
    if not folder.exists():
        return found
    for path in sorted(folder.rglob("*")):
        info = path.lstat()
        key = str(path.relative_to(folder))
        if stat.S_ISDIR(info.st_mode):
            found[key] = ("dir", stat.S_IMODE(info.st_mode))
        elif stat.S_ISREG(info.st_mode):
            found[key] = ("file", stat.S_IMODE(info.st_mode), TS.sub(b'"ts":"<ts>"', path.read_bytes()))
        else:
            found[key] = ("other", info.st_mode)
    return found


def corpus_events(text: str, n: int) -> list:
    """One text of the redaction corpus in every place the native hook keeps text, in each agent's shape."""
    sid, work = f"corpus-{n}", "/w"
    claude = lambda tool, args, **more: dict(hook_event_name="PostToolUse", session_id=sid, cwd=work, tool_name=tool,
                                             tool_use_id=f"t{n}", tool_input=args, **more)
    agy = {"conversationId": sid, "rootConversationId": sid, "cwd": work, "workspacePaths": [work], "lastUserInput": text}
    return [
        dict(hook_event_name="UserPromptSubmit", session_id=sid, cwd=work, prompt=text),
        claude("Bash", {"command": text}, tool_response={"stdout": ""}),
        dict(claude("Bash", {"command": text}), hook_event_name="PostToolUseFailure", error=f"Exit code 1\n{text}"),
        claude("Grep", {"pattern": text, "glob": text, "path": work}, tool_response={"numFiles": 0}),
        claude("WebFetch", {"url": text, "prompt": text}, tool_response={"code": 200}),
        claude("WebSearch", {"query": text}, tool_response={"results": []}),
        claude("Agent", {"description": text, "prompt": text, "subagent_type": "Explore"}, tool_response={"agentId": "a"}),
        claude("Skill", {"skill": "demo-plugin:demo", "args": text}, tool_response={"success": True}),
        claude("mcp__a__b", {"q": text}, tool_response={}),
        dict(claude("shell", {"command": ["bash", "-lc", text]}), turn_id="t"),
        base.grok("post_tool_use", "PostToolUse", sessionId=sid, cwd=work, toolName="run_terminal_command", toolUseId=f"g{n}",
                  toolInput={"command": text}, toolResult={"type": "Bash", "exit_code": 1, "output": [104], "timed_out": False}),
        dict(agy, hookEventName="PostToolUse", stepIdx=2, error="", result="Command exited with code 0.",
             toolCall={"args": {"CommandLine": text}, "id": f"a{n}", "name": "run_command"}),
    ]


def test_events(native: Path, tmp: Path, captured: list):
    pair = Pair(tmp / "corpus", native)
    texts = [text for (text, _), plain in base.REDACTION.values() for text in (text, plain)]
    texts += [text for text, _ in base.COMMAND_SECRETS] + list(base.COMMAND_PLAIN)
    events = [(n, event) for n, text in enumerate(texts) for event in corpus_events(text, n)]
    logged = [pair.same(json.dumps(event, ensure_ascii=n % 2 == 0).encode(), f"corpus text {n}") for n, event in events]
    check((logged.count(True), pair.deferred), (len(events), 0), "every event of the corpus is logged, by the native hook itself")
    for i, (data, extra, machine) in enumerate(captured):
        Pair(tmp / f"captured-{i % 7}", native, extra=extra, machine=machine).same(data, f"event of the base selftest {i}")
    # Events the native hook hands to Python, with Python as a real process where its recursion
    # limit matters (it counts from the process's own start).
    handed = Pair(tmp / "handed", native)
    tool = {"hook_event_name": "PostToolUse", "session_id": "s", "cwd": "/w", "tool_name": "Bash", "tool_input": {"command": "ls \ud800"}}
    handed.same(json.dumps(tool).encode(), "a lone surrogate")
    plain = json.dumps(dict(tool, tool_input={"command": "ls é"}), ensure_ascii=False)
    handed.same(plain.encode("utf-16"), "UTF-16")
    handed.same(b"\xef\xbb\xbf" + plain.encode(), "a byte-order mark")
    depth = 9999
    handed.same(b'{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"mcp__a__b","tool_input":{"k":'
                + b"[" * depth + b"]" * depth + b"}}", f"nesting {depth}", process=True)
    handed.same(b'{"hook_event_name":"SessionStart","session_id":"s","source":"startup","cwd":"/w"}', "a session start")
    handed.same(b'{"hook_event_name":"SessionEnd","session_id":"s","reason":"other","cwd":"/w"}', "a session end")
    odd = tmp / "odd"
    odd.mkdir()
    (odd / ".git").write_bytes(b"gitdir: /x/\xff\xfename\r\n/.git/worktrees/y\n")
    handed.same(json.dumps(dict(tool, cwd=str(odd), tool_input={"command": "ls"})).encode(), "a checkout whose name is not UTF-8")
    over = b'{"hook_event_name":"PostToolUse","session_id":"s","pad":"' + b"x" * log_hook.INPUT_MAX + b'"}'
    handed.same(over, "an event over the input cap")
    # A data folder whose parents are missing (they get the default mode), and a config file that is
    # not UTF-8 (Python reads it with surrogateescape; the native hook hands the event over).
    ls = json.dumps(dict(tool, tool_input={"command": "ls"})).encode()
    for name, data in (("nested", lambda pair, side: f"ATLAS_COMPOUND_DATA={pair.tmp / side}/deep/er\n".encode()),
                       ("not-utf8", lambda pair, side: f"ATLAS_COMPOUND_DATA={pair.tmp / side}/d".encode() + b"\xff\n")):
        pair = Pair(tmp / name, native)
        pair.config = lambda side, pair=pair, data=data: (pair.tmp / f"{side}.env").write_bytes(
            b"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\n" + data(pair, side)) and pair.tmp / f"{side}.env"
        check(pair.same(ls, f"a config with {name}"), True, f"a config with {name}: both log the event")


def capture_builds() -> list:
    """Wrap log_record.build so every event the base selftest builds a record from is kept, as
    bytes, with the config that gives the native hook the same machine and brain."""
    captured = []
    real = rec.build

    def build(event, machine, brain=None, now=None):
        try:
            data = json.dumps(event).encode()
            found = brain() if brain is not None else None
            extra = (f"ATLAS_BRAIN_PATH={found.root}\nATLAS_QMD_CMD={found.qmd}\nATLAS_OBSIDIAN_CMD={found.obsidian}\n" if found else "")
            if isinstance(machine, str) and cc.MACHINE.match(machine):
                captured.append((data, extra, machine))
        except (TypeError, ValueError):
            pass
        return real(event, machine, brain, now)

    rec.build = build
    return captured, lambda: setattr(rec, "build", real)


# --- 2b. the base selftest, again, with the native hook --------------------------------------------

@contextlib.contextmanager
def fixed(folder: Path):
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    yield str(folder)


RANDOM_TAG, RANDOM_TAG_BYTES = re.compile(r"machine-[0-9a-f]{8}"), re.compile(rb"machine-[0-9a-f]{8}")


def log_trees(root: Path) -> dict:
    """Every log tree a run left, by path (concurrent writers' files as sorted lines). A random
    machine tag (compound_config.machine_id) differs from run to run: it reads as `machine-<id>`."""
    found = {}
    for path in sorted(root.rglob("*")):
        key = RANDOM_TAG.sub("machine-<id>", str(path.relative_to(root)))
        if "logs" not in path.relative_to(root).parts or ".venv" in key:
            continue
        info = path.lstat()
        if stat.S_ISREG(info.st_mode):
            body = RANDOM_TAG_BYTES.sub(b"machine-<id>", TS.sub(b'"ts":"<ts>"', path.read_bytes()))
            if key.startswith("many"):
                body = b"\n".join(sorted(body.split(b"\n")))
            found[key] = (stat.S_IMODE(info.st_mode), body)
        else:
            found[key] = (stat.S_IMODE(info.st_mode) if stat.S_ISDIR(info.st_mode) else info.st_mode,)
    return found


def run_base(folder: Path, native: Path = None) -> dict:
    """The base selftest's main, in `folder`, with the Python half or the native one."""
    saved_env, saved = dict(os.environ), (base.Box.sh, base.Box.py, base.tempfile.TemporaryDirectory, base.checks)
    sh, py = base.Box.sh, base.Box.py

    if native:  # a cache folder outside every box, so no box sees a file it did not make
        shared = folder.parent / "native-cache"
        target = shared / "atlas" / "compound" / "hook" / version() / "atlas-log-hook"
        if not target.exists():
            target.parent.mkdir(parents=True)
            target.symlink_to(native)

    def native_sh(box, event, fake_py=False, **more):
        if not fake_py:  # the fake Python probes the Python path: no native build then
            more.setdefault("XDG_CACHE_HOME", str(shared))
        sh(box, event, fake_py=fake_py, **more)

    def native_py(box, event, timeout=30, **more):
        data = event if isinstance(event, bytes) else json.dumps(event).encode()
        done = subprocess.run([str(native), str(box.cfg), str(PLUGIN), sys.executable], input=data, env=box.env(**more),
                              capture_output=True, timeout=timeout, cwd=box.root)
        if done.returncode == 3:
            py(box, event, timeout=timeout, **more)
            return
        base.check((done.returncode, done.stdout, done.stderr), (0, b"", b""), "the native half exits 0 and prints nothing")

    base.tempfile.TemporaryDirectory = lambda: fixed(folder)
    if native:
        base.Box.sh, base.Box.py = native_sh, native_py
    base.checks = 0
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            base.main([])
        return log_trees(folder)
    finally:
        base.Box.sh, base.Box.py, base.tempfile.TemporaryDirectory, base.checks = saved
        os.environ.clear()
        os.environ.update(saved_env)


def test_base(native: Path, tmp: Path, reference: dict):
    trees = run_base(tmp / "base", native)
    check(sorted(trees), sorted(reference), "the base selftest with the native hook: the same log files")
    for key in reference:
        check(trees[key], reference[key], f"the base selftest with the native hook: {key}")


# --- 2c. selection, concurrency, copies, the machine id ----------------------------------------------

def test_selection(native: Path, tmp: Path):
    """log-hook.sh runs the native hook when there is a build for this plugin version, and Python
    when there is none; `build-hook.sh --check` tells a build of these sources from a stale one."""
    box = base.Box(tmp, "select-built")
    target = box.root / "cache" / "atlas" / "compound" / "hook" / version() / "atlas-log-hook"
    target.parent.mkdir(parents=True)
    shutil.copy2(native, target)
    event = {"hook_event_name": "PostToolUse", "session_id": "pick", "cwd": "/w", "tool_name": "Bash", "tool_input": {"command": "ls"}}
    done = subprocess.run(["sh", str(SCRIPTS / "log-hook.sh")], input=json.dumps(event).encode(), env=box.env(fake_py=True),
                          capture_output=True, timeout=30, cwd=box.root)
    check((done.returncode, done.stdout, done.stderr), (0, b"", b""), "a build: exits 0, prints nothing")
    check((box.marker.exists(), len(base.records(box.data))), (False, 1), "a build: the native hook, once, and no Python")
    box = base.Box(tmp, "select-none")
    done = subprocess.run(["sh", str(SCRIPTS / "log-hook.sh")], input=json.dumps(event).encode(),
                          env=box.env(fake_py=True), capture_output=True, timeout=30, cwd=box.root)
    check((done.returncode, box.marker.exists()), (0, True), "no native build: the Python half")
    # --check on a copy of the plugin with one source changed, against this build's checksum file
    copy = tmp / "plugin-changed"
    shutil.copytree(PLUGIN, copy, symlinks=True, ignore=shutil.ignore_patterns(".local", "__pycache__", "target"))
    check_out = lambda plugin: subprocess.run(["sh", str(plugin / "scripts" / "build-hook.sh"), "--check"], capture_output=True,
                                              text=True, timeout=30, env=dict(os.environ, XDG_CACHE_HOME=str(cache_root().parents[2])))
    check(check_out(copy).stdout.split()[:2], ["NATIVE", "OK"], "build-hook.sh --check: a copy of the same sources is OK")
    with open(copy / "skills" / "setup" / "tools" / "redact.py", "a", encoding="utf-8") as f:
        f.write("# changed\n")
    check(check_out(copy).stdout.split()[:2], ["NATIVE", "STALE"], "build-hook.sh --check: a changed source is STALE")


def test_concurrency(native: Path, tmp: Path):
    box = base.Box(tmp, "native-burst")
    event = lambda i: json.dumps({"hook_event_name": "PostToolUse", "session_id": "burst", "cwd": "/w", "tool_name": "Bash",
                                  "tool_use_id": f"t{i}", "tool_input": {"command": f"echo {i} " + "y" * 400}}).encode()
    running = [(subprocess.Popen([str(native), str(box.cfg), str(PLUGIN), sys.executable], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, env=box.env(), cwd="/"), event(i)) for i in range(48)]
    outputs = [p.communicate(data, timeout=60) + (p.returncode,) for p, data in running]
    check(set(outputs), {(b"", b"", 0)}, "48 native hooks at once: quiet, status 0")
    logged = base.records(box.data)
    check(sorted(r["tool_use_id"] for r in logged), sorted(f"t{i}" for i in range(48)), "48 native hooks at once: 48 whole lines")
    # Both halves at once on one file, with long lines: each takes the same flock around its
    # write, so no line is half copied into another.
    box = base.Box(tmp, "mixed-burst")
    long = lambda i: json.dumps({"hook_event_name": "PostToolUse", "session_id": "burst", "cwd": "/w", "tool_name": "Bash",
                                 "tool_use_id": f"m{i}", "tool_input": {"command": f"echo {i} " + "z" * 460}}).encode()
    for _ in range(3):
        running = [(subprocess.Popen([str(native), str(box.cfg), str(PLUGIN), sys.executable] if i % 2 else
                                     [sys.executable, "-I", str(base.HERE / "log_hook.py"), str(box.cfg)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=box.env(), cwd="/"), long(i))
                   for i in range(64)]
        for p, data in running:
            p.communicate(data, timeout=60)
    raw = b"".join(f.read_bytes() for f in sorted(box.data.rglob("*.jsonl")))
    check((raw.split(b"\n")[:-1].count(b""), raw.count(b"\n")), (0, 192), "native and Python hooks at once on one file: 192 lines, none empty")


def test_machine_id(native: Path, tmp: Path):
    """With no ATLAS_MACHINE the tag is the one kept in the state folder's machine-id, which only
    Python makes: the native hook hands the event over unread, then writes under the kept tag."""
    pair = Pair(tmp / "machine-id", native, machine=None)
    kept = tmp / "machine-id" / "state" / "atlas" / "compound" / cc.MACHINE_ID
    waiting = subprocess.Popen([str(native), str(pair.config("rs")), str(PLUGIN), sys.executable], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=pair.env, cwd="/")
    try:
        out, err = waiting.communicate(timeout=10)  # stdin stays open: a hook that read it would wait
    except subprocess.TimeoutExpired:
        waiting.kill()
        out, err = waiting.communicate()
    check((waiting.returncode, out, err, kept.exists()), (3, b"", b"", False),
          "no machine id yet: the native hook hands the event over unread and makes nothing")
    event = b'{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"Bash","tool_input":{"command":"ls"}}'
    pair.rust(event)
    check((pair.deferred, kept.is_file()), (1, True), "no machine id yet: Python logs the event and makes the id")
    tag = kept.read_text().strip()
    pair.same(event, "the native hook writes under the kept machine id")
    check((pair.deferred, sorted(p.name for p in (tmp / "machine-id" / "rs" / "logs").iterdir())), (1, [tag]),
          "the second event: native, under the kept tag")


def test_copies(native: Path, tmp: Path):
    """Two enabled copies in Claude Code's records, one newer, and two Codex marketplaces: every
    copy run writes, natively as in Python (no copy steps aside for another)."""
    copies = base.make_copies(tmp / "native-copies", {"left": version(), "newer": version() + ".1"})
    event = {"hook_event_name": "PostToolUse", "session_id": "copies", "cwd": "/", "tool_name": "Bash", "tool_use_id": "t1",
             "tool_input": {"command": "echo hi"}}
    box = base.Box(tmp, "copies-newer")
    base.claude_record(box.root / "home", copies, {"left": True, "newer": True})
    codex = box.root / "home" / ".codex"
    cached = [codex / "plugins" / "cache" / market / "atlas-compound" / version() for market in ("m1", "m2")]
    for folder in cached:
        shutil.copytree(copies["left"][1], folder)
    (codex / "config.toml").write_text('[plugins."atlas-compound@m1"]\nenabled = true\n[plugins."atlas-compound@m2"]\nenabled = true\n')
    for label, folder, ev in (("claude: the older copy", copies["left"][1], event), ("codex: a marketplace's copy", cached[0], dict(event, turn_id="t"))):
        for py_half in (False, True):
            argv = [sys.executable, "-I", str(folder / "scripts" / "log_hook.py"), str(box.cfg)] if py_half else [str(native), str(box.cfg), str(folder), sys.executable]
            before = len(base.records(box.data))
            done = subprocess.run(argv, input=json.dumps(ev).encode(), env=box.env(CLAUDE_PROJECT_DIR=str(box.root)), capture_output=True, timeout=30, cwd="/")
            check((done.returncode, len(base.records(box.data)) - before), (0, 1), f"{label}, {'Python' if py_half else 'native'}: writes")


# --- main ------------------------------------------------------------------------------------------

def main():
    os.chdir("/")  # where log-hook.sh starts either half
    test_generated()
    native = cache_root() / version() / "atlas-log-hook"
    if not native.is_file():
        if os.environ.get("ATLAS_COMPOUND_REQUIRE_NATIVE") == "1":  # a run that must check parity: a skip is a failure
            sys.exit(f"selftest FAILED: ATLAS_COMPOUND_REQUIRE_NATIVE=1 and no native build at {native}: run scripts/build-hook.sh first")
        print(f"selftest ok ({checks} checks; parity SKIPPED: no native build at {native}, scripts/build-hook.sh makes one)")
        return
    done = subprocess.run(["sh", str(SCRIPTS / "build-hook.sh"), "--check"], capture_output=True, text=True, timeout=30)
    check(done.stdout.split()[:2], ["NATIVE", "OK"], "the native build is built from these sources (STALE: run scripts/build-hook.sh again)")
    started = time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        captured, restore = capture_builds()
        reference = run_base(tmp / "base")
        restore()
        test_events(native, tmp, captured)
        test_base(native, tmp, reference)
        test_selection(native, tmp)
        test_concurrency(native, tmp)
        test_copies(native, tmp)
        test_machine_id(native, tmp)
    print(f"selftest ok ({checks} checks; parity: {len(captured)} base events and the redaction corpus, "
          f"{time.monotonic() - started:.0f} s)")


if __name__ == "__main__":
    main()
