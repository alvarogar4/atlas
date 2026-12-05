"""Checks for compound_config.py: `uv run --no-project --quiet python -I selftest.py`.

Everything runs in a throwaway folder with a throwaway config: the real config, the real
checkouts and the network are never touched.
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import compound_config as cc

checks = 0


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def raises(kind, call, label):
    global checks
    try:
        call()
    except kind:
        checks += 1
        return
    raise AssertionError(f"{label}: expected {kind.__name__}")


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True)


def main():
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG",
                 "ATLAS_COMPOUND_CASES", "ATLAS_COMPOUND_SCRUB"):
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        cfg = tmp / "atlas.env"
        os.environ["ATLAS_CONFIG"] = str(cfg)
        os.environ["XDG_STATE_HOME"] = str(tmp / "state")
        os.environ["HOME"] = str(tmp / "home")
        (tmp / "home").mkdir()

        # Reading: no file, loose forms, the last line wins, repeated keys, quotes, ~/, CRLF.
        check(cc.read_key("ATLAS_MACHINE"), None, "no config file")
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [], "no config file, repeated key")
        cfg.write_text("# comment\nATLAS_BRAIN_PATH=/b\n  export ATLAS_MACHINE = 'box-a'\r\nATLAS_MACHINE=\"box-b\"\n"
                       "ATLAS_COMPOUND_REPO=~/one\nATLAS_COMPOUND_REPO=/two\nATLAS_COMPOUND_REPOSITORY=/no\nATLAS_EMPTY=\n")
        check(cc.read_key("ATLAS_MACHINE"), "box-b", "last line wins, quotes dropped")
        check(cc.read_keys("ATLAS_MACHINE"), ["box-a", "box-b"], "export form and CRLF")
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [str(tmp / "home/one"), "/two"], "repeated key, ~/ expanded, no prefix match")
        check(cc.read_key("ATLAS_EMPTY"), None, "an empty value is no value")
        os.environ["ATLAS_MACHINE"] = "from-env"
        check(cc.read_key("ATLAS_MACHINE"), "from-env", "an exported variable wins")
        check(cc.read_key("ATLAS_MACHINE", env=False), "box-b", "hooks read the file only")
        del os.environ["ATLAS_MACHINE"]
        raises(ValueError, lambda: cc.read_key("bad key"), "key names are checked")
        blocked = tmp / "blocked"
        blocked.mkdir()
        raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE", path=blocked), "a folder is not a config file")
        if os.geteuid() != 0:
            locked = tmp / "locked.env"
            locked.write_text("ATLAS_MACHINE=x\n")
            locked.chmod(0)
            raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE", path=locked), "unreadable file is an error")
            locked.chmod(0o600)

        # Writing: one line changes, the rest stays; --add appends once.
        cc.write_key("ATLAS_MACHINE", "box-c")
        text = cfg.read_text()
        check(text.count("ATLAS_MACHINE"), 1, "set replaces every line of the key by one")
        check("# comment\nATLAS_BRAIN_PATH=/b\n" in text and "ATLAS_COMPOUND_REPOSITORY=/no" in text, True, "other lines kept")
        cc.write_key("ATLAS_COMPOUND_REPO", "/three", add=True)
        cc.write_key("ATLAS_COMPOUND_REPO", "/three", add=True)
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [str(tmp / "home/one"), "/two", "/three"], "add appends once")
        check(cc.remove_key("ATLAS_COMPOUND_REPO", "/two"), 1, "remove one value")
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [str(tmp / "home/one"), "/three"], "after remove")
        raises(ValueError, lambda: cc.write_key("ATLAS_MACHINE", "a\nb"), "one line per value")
        fresh = tmp / "new" / "atlas.env"
        cc.write_key("ATLAS_MACHINE", "box-d", path=fresh)
        check((fresh.read_text(), fresh.stat().st_mode & 0o777), ("ATLAS_MACHINE=box-d\n", 0o600), "new file is private")

        # Machine tag: configured, refused when not a path segment, else from the host name.
        check(cc.machine(), "box-c", "configured machine")
        cc.write_key("ATLAS_MACHINE", "Bad/Name")
        raises(cc.ConfigError, cc.machine, "a tag that is not a path segment is refused")
        cc.remove_key("ATLAS_MACHINE")
        check(cc.machine(), cc.machine_from_hostname(), "default comes from the host name")
        check(cc.machine_from_hostname("Reading-Room 2.local"), "reading-room-2", "host name made safe")
        check(cc.machine_from_hostname("..."), "machine", "empty host name")
        check(bool(cc.MACHINE.match(cc.machine_from_hostname("X" * 80 + ".lan"))), True, "long host name still a valid tag")

        # Plugin sources: a marketplace checkout, a one-plugin repository, a linked worktree.
        market = tmp / "market"
        (market / ".claude-plugin").mkdir(parents=True)
        (market / "plugins/alpha/.claude-plugin").mkdir(parents=True)
        (market / "beta-plugin").mkdir()
        (market / ".claude-plugin/marketplace.json").write_text(json.dumps({"name": "m", "plugins": [
            {"name": "alpha", "source": "./plugins/alpha"}, {"name": "beta", "source": "./beta-plugin"},
            {"name": "atlas-compound", "source": "./plugins/atlas-compound"},
            {"name": "remote", "source": {"source": "github", "repo": "o/r"}}, {"name": "outside", "source": "../elsewhere"}]}))
        (market / ".gitignore").write_text(".local/\n")
        git(market, "init", "-q", "-b", "main")
        git(market, "remote", "add", "origin", "git@github.com:example-owner/market.git")
        git(market, "add", "-A")
        git(market, "commit", "-q", "-m", "init")
        single = tmp / "single"
        (single / ".claude-plugin").mkdir(parents=True)
        (single / ".claude-plugin/plugin.json").write_text('{"name": "gamma", "version": "0.0.1"}')
        git(single, "init", "-q", "-b", "main")
        git(single, "remote", "add", "origin", "https://github.com/example-owner/gamma")
        worktree = tmp / "market-wt"
        git(market, "worktree", "add", "-q", "-b", "side", str(worktree))
        cfg.write_text(f"ATLAS_COMPOUND_REPO={worktree}\nATLAS_COMPOUND_REPO={single}\nATLAS_COMPOUND_REPO={tmp}/missing\n"
                       f"ATLAS_COMPOUND_REPO={market}\n")
        check(cc.repos(), [market, single], "a worktree resolves to its main checkout; missing folders and repeats drop")
        found = cc.plugins()
        check(sorted(found), ["alpha", "atlas-compound", "beta", "gamma"], "catalog: local sources only")
        check(found["alpha"], (market / "plugins/alpha", market), "plugin source and repo")
        check(found["gamma"], (single, single), "a repository that is one plugin")
        check(cc.plugin_source("nope"), None, "unknown plugin")
        check((cc.github_repo(market), cc.github_repo(single), cc.github_repo(tmp)),
              ("example-owner/market", "example-owner/gamma", None), "GitHub remote")

        # .local: created private, already ignored by the repository's own rule.
        local = cc.local_dir(market / "plugins/alpha", "feedback", "box-a")
        check((local, local.is_dir(), (market / "plugins/alpha/.local").stat().st_mode & 0o777),
              (market / "plugins/alpha/.local/feedback/box-a", True, 0o700), "local dir")
        # A checkout with no ignore rule gets one in .git/info/exclude, never in a tracked file.
        cc.local_dir(single, "evals")
        check(".local/" in (single / ".git/info/exclude").read_text().splitlines(), True, "exclude line added")
        status = subprocess.run(["git", "-C", str(single), "status", "--porcelain"], capture_output=True, text=True).stdout
        check(".local" in status, False, "git does not offer .local for a commit")
        cc.local_dir(single, "evals")
        check((single / ".git/info/exclude").read_text().count(".local/"), 1, "exclude line added once")

        # Data folder: compound's own source when a checkout holds it, an override, the state folder.
        check(cc.data_dir(create=False), market / "plugins/atlas-compound/.local", "data lives with atlas-compound's source")
        cc.write_key("ATLAS_COMPOUND_DATA", str(tmp / "elsewhere"))
        check(cc.data_dir(), tmp / "elsewhere", "override")
        calls = []
        real_git, cc._git = cc._git, lambda *a: calls.append(a) or real_git(*a)
        check((cc.data_dir(), calls), (tmp / "elsewhere", []), "a data folder that exists costs no git call (the log hook's path)")
        cc._git = real_git
        cc.write_key("ATLAS_COMPOUND_DATA", str(single / "deep/new/logs"))
        raises(cc.ConfigError, cc.data_dir, "a data folder inside a checkout that git would offer for a commit is refused")
        check((single / "deep").exists(), False, "and nothing was created")
        cc.write_key("ATLAS_COMPOUND_DATA", str(single / ".local/deep/new"))
        check(cc.data_dir(), single / ".local/deep/new", "an ignored folder inside a checkout is fine")
        cc.write_key("ATLAS_COMPOUND_DATA", "relative/path")
        raises(cc.ConfigError, cc.data_dir, "the override is an absolute path")
        cfg.write_text("")
        check(cc.data_dir(), tmp / "state/atlas/compound", "fallback: the state folder")
        check(cc.safe_name("a b/c:d"), "a-b-c-d", "safe file name")

        # The command line.
        tool = str(Path(cc.__file__))
        env = dict(os.environ)
        run = lambda *a: subprocess.run([sys.executable, "-I", tool, *a], env=env, capture_output=True, text=True)
        check(run("set", "ATLAS_MACHINE", "box-e").returncode, 0, "cli set")
        check(run("get", "ATLAS_MACHINE").stdout, "box-e\n", "cli get")
        check(run("set", "ATLAS_MACHINE", "Not Valid").returncode, 1, "cli refuses a bad machine tag")
        shown = json.loads(run("show").stdout)
        check((shown["machine"], shown["machine_from"], shown["log"]), ("box-e", "ATLAS_MACHINE", False), "cli show")
        check(run("nonsense").returncode, 2, "cli usage")
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
