"""Checks for what stays in Python around the log hook: `uv run --no-project --quiet python -I selftest.py`.

Setup's check after `log on` (check_hook.py), the list of the plugin's installed copies
(log_copies.py), and the status line. The hook itself is Bun's: its checks are in log/hook.test.ts
(`bun test`). Everything runs in a throwaway folder with a throwaway config, home and state
folder: the real config, the real home and the network are never touched.
"""
import sys

sys.dont_write_bytecode = True

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "skills" / "setup" / "tools")]

checks = 0


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def files_under(folder: Path) -> set:
    return {str(p.relative_to(folder)) for p in folder.rglob("*") if not p.is_dir()}


def records(folder: Path) -> list:
    """Every record under a data folder; fails on a line that is not JSON."""
    return [json.loads(line) for path in sorted(folder.rglob("*.jsonl")) for line in path.read_text(encoding="utf-8").splitlines()]


class Box:
    """A throwaway home, state folder and config."""

    def __init__(self, tmp: Path, name: str, log="1"):
        self.root = tmp / name
        self.data = self.root / "data"
        self.cfg = self.root / "atlas.env"
        for part in ("home", "state", "cache"):
            (self.root / part).mkdir(parents=True)
        self.cfg.write_text(f"ATLAS_COMPOUND_DATA={self.data}\nATLAS_MACHINE=box-a\nATLAS_COMPOUND_LOG={log}\n", encoding="utf-8")

    def env(self, **more) -> dict:
        return dict({"PATH": os.environ.get("PATH", ""), "HOME": str(self.root / "home"), "XDG_STATE_HOME": str(self.root / "state"),
                     "XDG_CACHE_HOME": str(self.root / "cache"), "ATLAS_CONFIG": str(self.cfg)}, **more)


def make_copies(root: Path, versions: dict) -> dict:
    """Copies of this plugin, as an agent installs them: {name: (version, folder)}."""
    made = {}
    for name, version in versions.items():
        folder = root / name / "atlas-compound" / version
        shutil.copytree(HERE.parent, folder, ignore=shutil.ignore_patterns("target", "__pycache__", ".compound"))
        for manifest in (folder / ".claude-plugin" / "plugin.json", folder / ".antigravity-plugin" / "plugin.json"):
            manifest.write_text(manifest.read_text(encoding="utf-8").replace('"version": "1.0.0"', f'"version": "{version}"'), encoding="utf-8")
        made[name] = (version, folder)
    return made


def claude_record(home: Path, copies: dict, enabled: dict, scopes: dict = None) -> None:
    """installed_plugins.json and settings.json in a scratch ~/.claude, as Claude Code writes them."""
    plugins = {}
    for name, (version, folder) in copies.items():
        entry = {"scope": "user", "installPath": str(folder), "version": version, "installedAt": "2030-01-02T03:04:05.000Z"}
        entry.update((scopes or {}).get(name, {}))
        plugins.setdefault(f"atlas-compound@{name}", []).append(entry)
    (home / ".claude" / "plugins").mkdir(parents=True, exist_ok=True)
    (home / ".claude" / "plugins" / "installed_plugins.json").write_text(json.dumps({"version": 2, "plugins": plugins}), encoding="utf-8")
    (home / ".claude" / "settings.json").write_text(json.dumps({"enabledPlugins": {f"atlas-compound@{k}": v for k, v in enabled.items()}}),
                                                    encoding="utf-8")


def test_copies(tmp: Path):
    """Every copy an agent runs writes the event: no copy steps aside for another, whatever the
    agents' records say (Claude Code runs one copy's hooks per plugin name, by load order, not
    by version). The lists of copies are for setup's report."""
    import log_copies as lc
    root = tmp / "copies"
    copies = make_copies(root, {"old": "1.0.0", "new": "1.2.0", "twin": "1.2.0", "dev": "1.10.0"})
    home = tmp / "copies-home"
    project = tmp / "copies-proj"
    (project / "sub").mkdir(parents=True)
    event = {"hook_event_name": "PostToolUse", "session_id": "copies", "cwd": str(project / "sub"), "tool_name": "Bash",
             "tool_use_id": "t1", "tool_input": {"command": "echo hi"}}
    check([lc.version_key(v) < lc.version_key(w) for v, w in (("1.0.0", "1.2.0"), ("1.9.0", "1.10.0"), ("1.0", "1.0.0"),
                                                               ("1.0.0-rc1", "1.0.0-rc2"), ("2.0.0", "10.0.0"))], [True] * 5,
          "versions compare part by part, numbers by value")
    check(hasattr(lc, "steps_aside"), False, "no copy ever steps aside: there is no election")
    old_env = {k: os.environ.get(k) for k in ("HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_PROJECT_DIR", "CODEX_HOME")}
    try:
        os.environ.update(HOME=str(home), CLAUDE_PROJECT_DIR=str(project))
        for k in ("CLAUDE_CONFIG_DIR", "CODEX_HOME"):
            os.environ.pop(k, None)
        listed = lambda: sorted(v for v, _ in lc.claude_copies(event))
        check(listed(), [], "claude: no record, no copy listed")
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": True})
        check(listed(), ["1.0.0", "1.2.0"], "claude: two enabled copies listed")
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": False})
        check(listed(), ["1.0.0"], "claude: a copy that is not enabled is not listed")
        (project / ".claude").mkdir()
        claude_record(home, {k: copies[k] for k in ("old", "new")}, {"old": True, "new": True})
        (project / ".claude" / "settings.json").write_text(json.dumps({"enabledPlugins": {"atlas-compound@new": False}}))
        check(listed(), ["1.0.0"], "claude: the project's settings switch a copy off, from a subfolder")
        # Codex: TOML read as TOML for setup's list (quoted keys, literal strings, dotted keys).
        codex = home / ".codex"
        for market, name in (("m1", "old"), ("m2", "new"), ("m3", "dev")):
            shutil.copytree(copies[name][1], codex / "plugins" / "cache" / market / "atlas-compound" / copies[name][0])
        (codex / "config.toml").write_text('model = "x"\nplugins."atlas-compound@m3".enabled = false\n'
                                          '[plugins.\'atlas-compound@m1\']\nenabled = true\n\n'
                                          '[plugins . "atlas-compound@m2" ]  # newer\n  enabled = true\n[other]\nenabled = false\n')
        check(sorted(v for v, _ in lc.codex_copies({})), ["1.0.0", "1.2.0"], "codex: the list reads the config as TOML: two enabled marketplaces, one switched off")
        work = tmp / "agy-work"
        shutil.copytree(copies["new"][1], home / ".gemini" / "config" / "plugins" / "atlas-compound")
        shutil.copytree(copies["old"][1], work / ".agents" / "plugins" / "atlas-compound")
        agy = {"conversationId": "c", "hookEventName": "PostToolUse", "cwd": str(work), "workspacePaths": [str(work)]}
        check(len(lc.agy_copies(agy)), 2, "antigravity: the list shows both copies")
    finally:
        for k, v in old_env.items():
            os.environ.pop(k, None) if v is None else os.environ.update({k: v})
    # The whole hook: two enabled copies in Claude Code's records, older and newer, each run on one
    # event as Claude Code runs a hook (CLAUDE_PROJECT_DIR set): each writes. Claude Code runs one of them.
    for pair in (("old", "new"), ("new", "twin")):
        box = Box(tmp, f"copies-{'-'.join(pair)}")
        claude_record(box.root / "home", {k: copies[k] for k in pair}, {k: True for k in pair})
        for name in pair:
            before = len(records(box.data))
            done = subprocess.run(["sh", str(copies[name][1] / "scripts" / "log-hook.sh")], input=json.dumps(event).encode(),
                                  env=box.env(CLAUDE_PROJECT_DIR=str(project)), capture_output=True, timeout=30, cwd="/")
            check((done.returncode, done.stdout, done.stderr, len(records(box.data)) - before), (0, b"", b"", 1),
                  f"two enabled copies ({' and '.join(pair)}): the {name} copy, run, writes the event")


def test_check_hook(tmp: Path):
    """Setup's check after `log on`: one made-up event through the hook, its file removed after."""
    bun = shutil.which("bun")
    check(bool(bun), True, "bun is on PATH for these checks")
    for label, log, path, want in (("Bun found", "1", os.environ.get("PATH", ""), "LOGGED"),
                                   ("no Bun", "1", "/usr/bin:/bin", "NOT LOGGED: no Bun"),
                                   ("the log off", "0", os.environ.get("PATH", ""), "NOT LOGGED: the log is off")):
        box = Box(tmp, f"check-{len(label)}", log=log)
        done = subprocess.run([sys.executable, "-I", str(HERE / "check_hook.py"), str(box.cfg)], env=box.env(PATH=path),
                              capture_output=True, text=True, timeout=60, cwd="/")
        check((done.returncode, done.stdout.startswith(want), done.stderr, records(box.data)), (0 if want == "LOGGED" else 1, True, "", []),
              f"check_hook.py, {label}: {want}, and no line left behind ({done.stdout.strip()})")


def test_statusline(tmp: Path):
    """The status line: the context share and the short session id, from what Claude Code sends."""
    line = HERE / "statusline.sh"
    config = tmp / "statusline.env"  # it runs on the interpreter setup recorded, through the tools' launcher
    config.write_text(f"ATLAS_COMPOUND_PYTHON={sys.executable}\n", encoding="utf-8")
    show = lambda data, cwd=tmp: subprocess.run([str(line)], input=data if isinstance(data, str) else json.dumps(data), capture_output=True,
                                                text=True, cwd=cwd, timeout=60,
                                                env=dict(os.environ, UV_PYTHON="/nowhere/python", ATLAS_CONFIG=str(config))).stdout
    window = lambda used: {"context_window_size": 200000, "current_usage": {"input_tokens": used, "cache_read_input_tokens": 1000,
                                                                            "cache_creation_input_tokens": None}}
    check(os.access(line, os.X_OK), True, "statusline.sh can be run as it is")
    check([show({"session_id": "1a2b3c4d-0000", "context_window": window(19000)}), show({"session_id": "x", "context_window": window(89000)}),
           show({"context_window": window(149000)}), show({"session_id": "ab\x1b[31mcd", "context_window": None}),
           show("not json"), show("")],
          ["10% context | session 1a2b3c4d", "\033[38;5;208m45% context\033[0m | session x", "\033[31m75% context\033[0m",
           "session ab31mc", "", ""], "status line: share of the window, colored from 40% and 70%, a short id; nothing on bad input")
    (tmp / "sl-cwd").mkdir()
    (tmp / "sl-cwd" / "json.py").write_text("raise SystemExit('planted')\n")
    check(show({"session_id": "ab"}, tmp / "sl-cwd"), "session ab", "status line: nothing from the working folder is run")


def main(argv: list):
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG", "ATLAS_BRAIN_PATH", "ATLAS_CONFIG"):
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), XDG_CACHE_HOME=str(tmp / "cache"),
                          ATLAS_CONFIG=str(tmp / "none.env"))
        (tmp / "home").mkdir()
        test_check_hook(tmp)
        test_copies(tmp)
        test_statusline(tmp)
        check(files_under(tmp / "home"), set(), "nothing was written to the home folder")
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main(sys.argv[1:])
