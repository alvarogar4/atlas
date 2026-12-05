"""Checks for compound_config.py: `uv run --no-project --quiet python -I selftest.py`.

Everything runs in a throwaway folder with a throwaway config: the real config, the real
checkouts and the network are never touched.
"""
import json
import os
import re
import shutil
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
    # Never the caller's repository: inside a git hook GIT_DIR and GIT_INDEX_FILE point at it.
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True, env=cc.git_env())


def main():
    for name in ("ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "ATLAS_COMPOUND_LOG",
                 "ATLAS_COMPOUND_CASES", "ATLAS_COMPOUND_SCRUB", "CLAUDE_CONFIG_DIR"):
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
        switch = tmp / "switch.env"
        switch.write_text("ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=\n")
        check(cc.read_key("ATLAS_COMPOUND_LOG", path=switch), None, "the last line wins, an empty one too: the key is off")
        marked = tmp / "marked.env"
        marked.write_bytes(b"\xef\xbb\xbfATLAS_MACHINE=box-m\r\nATLAS_OTHER=caf\xe9\r\n")
        check(cc.read_key("ATLAS_MACHINE", path=marked), "box-m", "a byte-order mark does not hide the first key")
        cc.write_key("ATLAS_NEW", "v", path=marked)
        check(marked.read_bytes(), b"\xef\xbb\xbfATLAS_MACHINE=box-m\r\nATLAS_OTHER=caf\xe9\r\nATLAS_NEW=v\r\n",
              "a write keeps the bytes and line ends of every other line")
        cc.write_key("ATLAS_MACHINE", "box-n", path=marked)
        check(marked.read_bytes().startswith(b"\xef\xbb\xbfATLAS_MACHINE=box-n\r\nATLAS_OTHER=caf\xe9\r\n"), True, "replacing the first line keeps the mark")
        sourced = tmp / "sourced.env"
        sourced.write_text("export ATLAS_MACHINE=box-s\n")
        cc.write_key("ATLAS_MACHINE", "box-t", path=sourced)
        check(sourced.read_text(), "export ATLAS_MACHINE=box-t\n", "a line that had export keeps it")
        if hasattr(os, "mkfifo"):
            os.mkfifo(tmp / "pipe.env")
            raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE", path=tmp / "pipe.env"), "a named pipe is refused, not waited on")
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
            os.environ["ATLAS_MACHINE"] = "from-env"
            raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE", path=locked), "an unreadable file is an error before an exported value")
            raises(cc.ConfigError, lambda: cc.read_keys("ATLAS_MACHINE", path=locked), "for a repeated key too")
            del os.environ["ATLAS_MACHINE"]
            locked.chmod(0o600)
        os.environ["ATLAS_CONFIG"] = "atlas.env"
        raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE"), "a relative ATLAS_CONFIG is refused, as the hook ignores it")
        os.environ["ATLAS_CONFIG"] = "~/atlas.env"
        raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE"), "a literal ~ in ATLAS_CONFIG is refused, as the hook ignores it")
        os.environ["ATLAS_CONFIG"] = str(cfg)

        # Writing: one line changes, the rest stays; --add appends once.
        cfg.chmod(0o640)
        cc.write_key("ATLAS_MACHINE", "box-c")
        check(cfg.stat().st_mode & 0o777, 0o640, "set keeps the mode of the file")
        cfg.chmod(0o600)
        text = cfg.read_text()
        check(text.count("ATLAS_MACHINE"), 1, "set replaces every line of the key by one")
        check("# comment\nATLAS_BRAIN_PATH=/b\n" in text and "ATLAS_COMPOUND_REPOSITORY=/no" in text, True, "other lines kept")
        cc.write_key("ATLAS_COMPOUND_REPO", "/three", add=True)
        cc.write_key("ATLAS_COMPOUND_REPO", "/three", add=True)
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [str(tmp / "home/one"), "/two", "/three"], "add appends once")
        check(cc.remove_key("ATLAS_COMPOUND_REPO", "/two"), 1, "remove one value")
        check(cc.read_keys("ATLAS_COMPOUND_REPO"), [str(tmp / "home/one"), "/three"], "after remove")
        raises(ValueError, lambda: cc.write_key("ATLAS_MACHINE", "a\nb"), "one line per value")
        raises(ValueError, lambda: cc.write_key("ATLAS_MACHINE", "a\rb"), "no carriage return in a value")
        cfg.chmod(0o640)
        cc.remove_key("ATLAS_COMPOUND_REPO", "/three")
        check((cfg.stat().st_mode & 0o777, "ATLAS_BRAIN_PATH=/b" in cfg.read_text(), [p.name for p in tmp.glob(".env.*")]),
              (0o640, True, []), "remove keeps the mode and the other lines, and leaves no temporary file")
        cfg.chmod(0o600)
        # A config that is a link (kept in a synced folder, say): the target changes, the link stays.
        target = tmp / "synced" / "atlas.env"
        target.parent.mkdir()
        target.write_text("ATLAS_MACHINE=box-l\n")
        link = tmp / "link.env"
        link.symlink_to(target)
        cc.write_key("ATLAS_MACHINE", "box-k", path=link)
        cc.write_key("ATLAS_COMPOUND_REPO", "/x", add=True, path=link)
        cc.remove_key("ATLAS_COMPOUND_REPO", path=link)
        check((link.is_symlink(), target.read_text()), (True, "ATLAS_MACHINE=box-k\n"), "set and unset write through a link")
        dangling = tmp / "dangling.env"
        dangling.symlink_to(tmp / "nowhere" / "atlas.env")
        raises(cc.ConfigError, lambda: cc.read_key("ATLAS_MACHINE", path=dangling), "a link to nothing is not an empty config")
        raises(cc.ConfigError, lambda: cc.write_key("ATLAS_MACHINE", "x", path=dangling), "and is not replaced by a write")
        check(dangling.is_symlink(), True, "the dangling link is left alone")
        # Several writers at once: no line is lost.
        shared = tmp / "shared.env"
        shared.write_text("ATLAS_KEEP=1\n")
        tool = str(Path(cc.__file__))
        writers = [subprocess.Popen([sys.executable, "-I", tool, "set", "ATLAS_COMPOUND_REPO", f"/r{i}", "--add"],
                                    env=dict(os.environ, ATLAS_CONFIG=str(shared)), stdout=subprocess.DEVNULL) for i in range(12)]
        check([w.wait() for w in writers], [0] * 12, "twelve writers at once")
        check((sorted(cc.read_keys("ATLAS_COMPOUND_REPO", path=shared)), cc.read_key("ATLAS_KEEP", path=shared)),
              (sorted(f"/r{i}" for i in range(12)), "1"), "every writer's line is there")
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
        (market / "plugins/atlas-compound").mkdir()
        (market / ".claude-plugin/marketplace.json").write_text(json.dumps({"name": "m", "plugins": [
            {"name": "alpha", "source": "./plugins/alpha"}, {"name": "beta", "source": "./beta-plugin"},
            {"name": "atlas-compound", "source": "./plugins/atlas-compound"},
            {"name": "remote", "source": {"source": "github", "repo": "o/r"}}, {"name": "outside", "source": "../elsewhere"},
            {"name": "gone", "source": "./plugins/gone"}, {"name": "../odd", "source": "./beta-plugin"}, "not an entry"]}))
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
        check(sorted(found), ["alpha", "atlas-compound", "beta", "gamma"], "catalog: local sources that exist, nothing else")
        broken = tmp / "broken"
        (broken / ".claude-plugin").mkdir(parents=True)
        (broken / ".claude-plugin/marketplace.json").write_text("{ not json")
        check((cc.catalog(broken), cc.catalog_state(broken), cc.catalog_state(market), cc.catalog_state(tmp)),
              ({}, "invalid", "ok", "missing"), "a broken catalog lists nothing and is named as broken")
        (broken / ".claude-plugin/marketplace.json").write_text('{"metadata": {"pluginRoot": 3}, "plugins": "x"}')
        check(cc.catalog(broken), {}, "a catalog of the wrong shape does not crash")
        check(found["alpha"], (market / "plugins/alpha", market), "plugin source and repo")
        check(found["gamma"], (single, single), "a repository that is one plugin")
        check(cc.plugin_source("nope"), None, "unknown plugin")
        check((cc.plugin_matches("alpha"), cc.plugin_matches("nope")), ([(market / "plugins/alpha", market)], []), "the checkouts that list a plugin")
        fork = tmp / "fork"
        (fork / ".claude-plugin").mkdir(parents=True)
        (fork / ".claude-plugin/plugin.json").write_text('{"name": "gamma"}')
        cc.write_key("ATLAS_COMPOUND_REPO", str(fork), add=True)
        check(cc.plugin_matches("gamma"), [(single, single), (fork, fork)], "a name two checkouts list is ambiguous, and both are returned")
        cc.remove_key("ATLAS_COMPOUND_REPO", str(fork))
        alias = tmp / "market-alias"
        alias.symlink_to(market)
        check(sorted(cc.catalog(alias)), ["alpha", "atlas-compound", "beta"], "a checkout reached through a link lists the same plugins")
        check((cc.github_repo(market), cc.github_repo(single), cc.github_repo(tmp)),
              ("example-owner/market", "example-owner/gamma", None), "GitHub remote")
        git(market, "config", "url.git@github.com:someone-else/fork.git.insteadOf", "git@github.com:example-owner/market.git")
        check(cc.github_repo(market), "example-owner/market", "the slug is the url origin names, not where an insteadOf rule sends it")
        git(market, "config", "--remove-section", "url.git@github.com:someone-else/fork.git")
        for url, want in (("git@github.com:o/r.git", "o/r"), ("https://github.com/o/r", "o/r"), ("https://github.com/o/r.git/", "o/r"),
                          ("ssh://git@github.com:22/o/r.git", "o/r"), ("ssh://git@ssh.github.com:443/o/r", "o/r"),
                          ("https://user:invented-pass@github.com/o/r.git", "o/r"), ("https://GitHub.com/o/r.name", "o/r.name"),
                          ("git@github.com-work:o/r.git", "o/r"), ("ssh://git@github.com-work/o/r", "o/r"),
                          ("https://github.com-work/o/r", None), ("git@github.com-evil.example.org:o/r", None),
                          ("https://github.com/o/r?token=invented", None), ("https://example.org/github.com/o/r", None),
                          ("https://github.example.org/o/r", None), ("https://notgithub.com/o/r", None),
                          ("git@github.com:o/r/extra", None), ("/local/path/github.com/o/r", None), ("", None)):
            check(cc.github_slug(url), want, f"remote {url!r}")
        # The variables a git hook sets do not send these calls to another repository.
        os.environ.update(GIT_DIR=str(single / ".git"), GIT_INDEX_FILE=str(tmp / "other-index"))
        check((cc.main_checkout(worktree), cc.github_repo(market)), (market, "example-owner/market"), "GIT_DIR in the environment is ignored")
        check(("GIT_DIR" in cc.git_env(), cc.git_env().get("GIT_NO_LAZY_FETCH")), (False, "1"), "git calls get no other repository and never fetch")
        os.environ.update({name: "1" for name in cc.GIT_PATHSPEC})
        check([name for name in cc.GIT_PATHSPEC if name in cc.git_env()], [], "git calls match a path as the tool wrote it, whatever the shell sets")
        for name in cc.GIT_PATHSPEC:
            del os.environ[name]
        check(cc.git_env().get("GIT_NO_REPLACE_OBJECTS"), "1", "git calls read the objects a push sends, never their replacements")
        del os.environ["GIT_DIR"], os.environ["GIT_INDEX_FILE"]

        # The private folder of a plugin: <checkout root>/.compound/.local/<plugin>/, which the checkout's committed
        # .compound/.gitignore keeps out of git; private from .local down, never inside a plugin folder.
        local = market / ".compound/.local"
        repos_root = tmp / "state/atlas/compound/repos"
        (market / ".gitignore").write_text("")  # only .compound/.gitignore keeps .local out of git from here on
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-a"), "no .compound/.gitignore yet: refused")
        check(local.exists(), False, "and nothing was made")
        check(cc.prepare_local(market), "created", "setup writes the checkout's .compound/.gitignore")
        check(((market / ".compound/.gitignore").read_text(), cc.prepare_local(market)), (".local/\n", "present"), "one line, and kept once there")
        private = cc.private_dir(market, "alpha", "feedback", "box-a")
        check((private, private.is_dir(), (local / "alpha").stat().st_mode & 0o777, local.stat().st_mode & 0o777),
              (local / "alpha/feedback/box-a", True, 0o700, 0o700), "private dir in the checkout's .compound/.local/")
        seen = subprocess.run(["git", "-C", str(market), "status", "--porcelain", "--untracked-files=all", "--", ".compound"],
                              capture_output=True, text=True, env=cc.git_env()).stdout.splitlines()
        check(seen, ["?? .compound/.gitignore"], "git sees the .gitignore and nothing below .local")
        check((market / "plugins/alpha/.local").exists() or (market / "plugins/alpha/.compound").exists(), False,
              "nothing private is made in a plugin folder, which an install copies")
        check(cc.private_dir(market, None, "feedback", create=False), local / "_repo/feedback",
              "data about a whole checkout has a folder no plugin name can take")
        check(cc.private_dir(market, "alpha", create=False), local / "alpha", "the plugin's own folder")
        (local / "alpha/feedback/box-a/kept.md").write_text("x\n")
        git(market, "add", "-f", "--", str(local / "alpha/feedback/box-a/kept.md"))
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-c"), "a .compound/.local that holds a file git tracks is refused")
        git(market, "rm", "-q", "--cached", "--", str(local / "alpha/feedback/box-a/kept.md"))
        (market / ".compound/.gitignore").write_text("# nothing\n")
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-b"), "a .compound/.local git would commit is refused")
        check((local / "alpha/feedback/box-b").exists(), False, "and nothing was made")
        (market / ".compound/.gitignore").write_text(".local/\n")
        (market / ".gitignore").write_text(".local/\n")
        # The state folder instead: a checkout whose root is a plugin folder, and a checkout no ATLAS_COMPOUND_REPO line names.
        fallback = cc.private_dir(single, "gamma", "evals")
        base = fallback.parent.parent
        check((base.parent, re.fullmatch(r"single-[0-9a-f]{8}", base.name) is not None, fallback.is_dir(), (single / ".compound").exists()),
              (repos_root, True, True, False), "a repository that is one plugin: the state folder, named by the folder and its path")
        twin = tmp / "twin/single"
        (twin / ".claude-plugin").mkdir(parents=True)
        (twin / ".claude-plugin/plugin.json").write_text('{"name": "gamma"}')
        git(twin, "init", "-q", "-b", "main")
        check(cc.private_dir(twin, "gamma", create=False).parent != base, True, "two checkouts with one folder name keep apart")
        loose = tmp / "loose"
        (loose / ".claude-plugin").mkdir(parents=True)
        (loose / ".claude-plugin/marketplace.json").write_text('{"plugins": [{"name": "delta", "source": "./delta"}]}')
        (loose / "delta").mkdir()
        git(loose, "init", "-q", "-b", "main")
        check(cc.private_dir(loose, "delta", create=False).parent.parent, repos_root, "a checkout that is not configured: the state folder")
        for bad in ("../up", "a/b", "..", "", "/abs"):
            raises(ValueError, lambda: cc.private_dir(single, "gamma", "evals", bad), f"a part that is not one folder name: {bad!r}")
        for bad in ("../up", "_repo", ".hidden", "a/b", ""):
            raises(ValueError, lambda: cc.private_dir(single, bad, "evals"), f"a plugin that is not a plugin name: {bad!r}")
        check((base / "up").exists() or (base.parent / "up").exists(), False, "nothing was made outside the plugin's folder")
        (base / "gamma/escape").symlink_to(tmp)
        raises(cc.ConfigError, lambda: cc.private_dir(single, "gamma", "escape", "x"), "a link below the plugin's folder is refused")
        check((tmp / "x").exists(), False, "and nothing was made behind it")
        (base / "gamma/escape").unlink()
        shutil.rmtree(base)
        base.symlink_to(tmp)
        raises(cc.ConfigError, lambda: cc.private_dir(single, "gamma", "x"), "a link for the checkout's folder is refused")
        check((tmp / "gamma").exists(), False, "and nothing was made behind it either")
        base.unlink()
        (local / "alpha/escape").symlink_to(tmp)
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "escape", "y"), "a link below .compound/.local is refused")
        (local / "alpha/escape").unlink()
        shutil.rmtree(market / ".compound")
        (market / ".compound").symlink_to(tmp)
        raises(cc.ConfigError, lambda: cc.prepare_local(market), "a .compound that is a link is refused")
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "z"), "and private_dir does not go through it")
        check(((tmp / ".gitignore").exists(), (tmp / ".local").exists()), (False, False), "nothing was written behind it")
        (market / ".compound").unlink()
        # The committed part: .compound/ with its README, made once, never overwritten, never through a link.
        readme = market / "plugins/alpha/.compound/README.md"
        template = (Path(cc.__file__).resolve().parents[1] / "templates/compound-readme.md").read_text(encoding="utf-8")
        check((cc.prepare_compound(market / "plugins/alpha"), readme.read_text(encoding="utf-8")), ("created", template),
              "the README comes from the setup template")
        check(sorted(p.name for p in readme.parent.iterdir()), ["README.md"], "no empty views/ or evals/, no .gitignore, nothing private")
        readme.write_text("# Ours\n")
        check((cc.prepare_compound(market / "plugins/alpha"), readme.read_text()), ("present", "# Ours\n"), "an existing README is kept")
        (market / "beta-plugin/.compound").symlink_to(tmp)
        raises(cc.ConfigError, lambda: cc.prepare_compound(market / "beta-plugin"), "a .compound that is a link is refused")
        check((tmp / "README.md").exists(), False, "and nothing was written behind it")
        (market / "beta-plugin/.compound").unlink()
        (market / "beta-plugin/.compound").mkdir()
        (market / "beta-plugin/.compound/README.md").symlink_to(tmp / "elsewhere.md")
        raises(cc.ConfigError, lambda: cc.prepare_compound(market / "beta-plugin"), "a README that is a link is refused")
        check((tmp / "elsewhere.md").exists(), False, "and nothing was written through it")
        shutil.rmtree(market / "beta-plugin/.compound")
        shutil.rmtree(market / "plugins/alpha/.compound")
        # A state folder that sits in a checkout is checked like any folder there.
        os.environ["XDG_STATE_HOME"] = str(single / "state")
        raises(cc.ConfigError, lambda: cc.private_dir(single, "gamma", "feedback"), "a state folder git would commit is refused")
        check((single / "state").exists(), False, "and nothing was created")
        os.environ["XDG_STATE_HOME"] = "state"  # relative: the XDG spec says to ignore it, else it would follow the working folder
        check((cc.state_dir(), cc.log_root(env=False, path=tmp / "none.env")), (Path.home() / ".local/state/atlas/compound",) * 2,
              "a relative XDG_STATE_HOME is ignored, for the private folders and the log alike")
        os.environ["XDG_STATE_HOME"] = str(tmp / "state")
        # The guard: a folder inside a checkout is used only when git already ignores it. It never
        # writes an ignore rule itself, not even for a folder named .local.
        exclude = single / ".git/info/exclude"
        exclude_before = exclude.read_text() if exclude.exists() else None
        raises(cc.ConfigError, lambda: cc.ensure_ignored(single / ".local"), "a folder no rule covers is refused")
        check(exclude.read_text() if exclude.exists() else None, exclude_before, "and no line was added to .git/info/exclude")
        cc.ensure_ignored(market / ".local" / "data")  # the repository's own rule covers it
        # Files git already tracks under an ignored folder: refused, the ignore rule would not hide them.
        tracked = tmp / "tracked"
        (tracked / ".local").mkdir(parents=True)
        (tracked / ".local" / "old.md").write_text("x")
        git(tracked, "init", "-q", "-b", "main")
        git(tracked, "add", "-A")
        git(tracked, "commit", "-q", "-m", "init")
        (tracked / ".gitignore").write_text(".local/\n")
        raises(cc.ConfigError, lambda: cc.ensure_ignored(tracked / ".local"), "tracked files under an ignored folder")
        # git failing to list the tracked files is not "no tracked files".
        real = cc._git
        cc._git = lambda folder, *args: None if args[:1] == ("ls-files",) else real(folder, *args)
        try:
            raises(cc.ConfigError, lambda: cc.ensure_ignored(tracked / ".local"), "git failing to list tracked files stops the write")
        finally:
            cc._git = real
        # A rule that happens to match one file name does not make the folder safe.
        narrow = tmp / "narrow"
        narrow.mkdir()
        git(narrow, "init", "-q", "-b", "main")
        (narrow / ".gitignore").write_text(".atlas-*\nprobe\n")
        (narrow / "data").mkdir()
        cc.write_key("ATLAS_COMPOUND_DATA", str(narrow / "data"))
        raises(cc.ConfigError, cc.data_dir, "an ignore rule for some file names does not cover the folder")
        cc.remove_key("ATLAS_COMPOUND_DATA")
        # Rules that ignore every file but re-include `*.jsonl`: the bare probe is ignored, a log file would not be.
        reinclude = tmp / "reinclude"
        (reinclude / "data").mkdir(parents=True)
        git(reinclude, "init", "-q", "-b", "main")
        (reinclude / ".gitignore").write_text("*\n!*/\n!*.jsonl\n")
        cc.write_key("ATLAS_COMPOUND_DATA", str(reinclude / "data"))
        raises(cc.ConfigError, cc.data_dir, "a folder whose rules let a .jsonl file through is refused")
        cc.remove_key("ATLAS_COMPOUND_DATA")
        # Git not answering inside a checkout: refuse, do not guess.
        real_git, cc._git = cc._git, lambda *a: None
        raises(cc.ConfigError, lambda: cc.ensure_ignored(market / ".local"), "no answer from git inside a checkout")
        cc._git = real_git

        # Data folder: an override, else the state folder, also when a checkout holds atlas-compound.
        check((cc.data_dir(create=False), cc.data_source()[1]), (tmp / "state/atlas/compound", "state folder"),
              "data lives in the state folder, never with atlas-compound's source")
        cc.write_key("ATLAS_COMPOUND_DATA", str(tmp / "elsewhere"))
        check(cc.data_dir(), tmp / "elsewhere", "override")
        (single / "loose").mkdir()
        cc.write_key("ATLAS_COMPOUND_DATA", str(single / "loose"))
        raises(cc.ConfigError, cc.data_dir, "a folder that exists inside a checkout is checked too")
        check(cc.data_source(), (single / "loose", "ATLAS_COMPOUND_DATA"), "where the data folder comes from")
        cc.write_key("ATLAS_COMPOUND_DATA", str(single / "deep/new/logs"))
        raises(cc.ConfigError, cc.data_dir, "a data folder inside a checkout that git would offer for a commit is refused")
        check((single / "deep").exists(), False, "and nothing was created")
        cc.write_key("ATLAS_COMPOUND_DATA", str(market / ".local/deep/new"))
        check(cc.data_dir(), market / ".local/deep/new", "an ignored folder inside a checkout is fine")
        cc.write_key("ATLAS_COMPOUND_DATA", "relative/path")
        raises(cc.ConfigError, cc.data_dir, "the override is an absolute path")
        cfg.write_text("")
        check((cc.data_dir(), cc.data_source()[1]), (tmp / "state/atlas/compound", "state folder"), "fallback: the state folder")
        check(cc.safe_name("a b/c:d"), "a-b-c-d", "safe file name")

        # The command line.
        tool = str(Path(cc.__file__))
        env = dict(os.environ)
        run = lambda *a, **more: subprocess.run([sys.executable, "-I", tool, *a], env=dict(env, **more), capture_output=True, text=True)
        check(run("set", "ATLAS_MACHINE", "box-e").returncode, 0, "cli set")
        check(run("get", "ATLAS_MACHINE").stdout, "box-e\n", "cli get")
        check(run("set", "ATLAS_MACHINE", "Not Valid").returncode, 1, "cli refuses a bad machine tag")
        check((run("set", "ATLAS_COMPOUND_DATA", str(single / "loose")).returncode, run("get", "ATLAS_COMPOUND_DATA").stdout),
              (1, "\n"), "cli refuses a data folder git would commit, and writes nothing")
        check(run("set", "ATLAS_COMPOUND_DATA", "relative").returncode, 1, "cli refuses a relative data folder")
        (single / "reinclude").mkdir()
        (single / "reinclude" / ".gitignore").write_text("data/*\n!data/logs/\n", encoding="utf-8")
        check((run("set", "ATLAS_COMPOUND_DATA", str(single / "reinclude" / "data")).returncode, run("get", "ATLAS_COMPOUND_DATA").stdout),
              (1, "\n"), "cli refuses a data folder whose logs/ git would commit (the log hook asks git nothing)")
        (single / "deeplogs").mkdir()
        (single / "deeplogs" / ".gitignore").write_text("data/**\n!data/**/\n!data/logs/*/*/*.jsonl\n", encoding="utf-8")
        check((run("set", "ATLAS_COMPOUND_DATA", str(single / "deeplogs" / "data")).returncode, run("get", "ATLAS_COMPOUND_DATA").stdout),
              (1, "\n"), "cli refuses a data folder whose session files git would commit, below logs/<machine>/<month>/")
        # The log's default folder, the state folder, is one git never offers either: turning the log on asks git once.
        (single / "loose-state").mkdir()
        check((run("set", "ATLAS_COMPOUND_LOG", "1", XDG_STATE_HOME=str(single / "loose-state")).returncode, json.loads(run("show").stdout)["log"]),
              (1, False), "cli refuses to turn the log on over a state folder git would commit, and writes nothing")
        check((run("set", "ATLAS_COMPOUND_LOG", "1").returncode, json.loads(run("show").stdout)["log"]), (0, True),
              "cli turns the log on over a state folder outside every checkout")
        check(run("unset", "ATLAS_COMPOUND_LOG").returncode, 0, "and off")
        env["ATLAS_COMPOUND_LOG"] = "1"
        check(json.loads(run("show").stdout)["log"], False, "show reports the log as the hook sees it: from the file, not the environment")
        del env["ATLAS_COMPOUND_LOG"]
        shown = json.loads(run("show").stdout)
        check((shown["machine"], shown["machine_from"], shown["log"]), ("box-e", "ATLAS_MACHINE", False), "cli show")
        env["ATLAS_MACHINE"], env["ATLAS_COMPOUND_DATA"] = "box-x", str(tmp / "exported")
        shown = json.loads(run("show").stdout)
        check((shown["machine"], shown["data"] != str(tmp / "exported")), ("box-e", True), "show reads the file, not what a shell exports")
        del env["ATLAS_MACHINE"], env["ATLAS_COMPOUND_DATA"]
        check(run("nonsense").returncode, 2, "cli usage")

        # The status line: one key of Claude Code's settings, set and removed on request, never another one's.
        claude_dir = tmp / "claude-config"
        env["CLAUDE_CONFIG_DIR"] = str(claude_dir)
        settings = claude_dir / "settings.json"
        script = Path(cc.__file__).resolve().parents[3] / "scripts" / "statusline.sh"
        check((run("statusline", "on").returncode, json.loads(settings.read_text()), oct(settings.stat().st_mode & 0o777)),
              (0, {"statusLine": {"type": "command", "command": f'"{script}"'}}, "0o600"), "statusline on: a new settings file, private")
        settings.write_text(json.dumps({"model": "x", "statusLine": {"type": "command", "command": '"/old/cache/atlas-compound/0.9.0/scripts/statusline.sh"'}}))
        check((run("statusline", "on").returncode, json.loads(settings.read_text())),
              (0, {"model": "x", "statusLine": {"type": "command", "command": f'"{script}"'}}), "statusline on: an older copy of ours is replaced, other keys kept")
        check(run("statusline", "on").stdout.startswith("unchanged"), True, "statusline on twice: unchanged")
        check((run("statusline", "off").returncode, json.loads(settings.read_text())), (0, {"model": "x"}), "statusline off: only ours goes")
        foreign = json.dumps({"statusLine": {"type": "command", "command": "~/bin/my-line.sh"}})
        settings.write_text(foreign)
        check((run("statusline", "on").returncode, run("statusline", "off").returncode, settings.read_text()), (1, 1, foreign),
              "another status line is never replaced or removed")
        settings.write_text("{not json")
        check((run("statusline", "on").returncode, settings.read_text()), (1, "{not json"), "settings that are not JSON are left alone")
        check([p.name for p in claude_dir.iterdir()], ["settings.json"], "no temporary file left")
        # Skills installed alone (no plugin around them): there is no status line script to point at.
        alone = tmp / "skills-alone" / "skills" / "setup" / "tools"
        alone.mkdir(parents=True)
        shutil.copy(cc.__file__, alone / "compound_config.py")
        settings.unlink()
        done = subprocess.run([sys.executable, "-I", str(alone / "compound_config.py"), "statusline", "on"], env=env, capture_output=True, text=True)
        check((done.returncode, settings.exists()), (1, False), "statusline on without the plugin's script: refused, nothing written")
        # Antigravity's status line: the same object, with `enabled`, in its CLI's settings under the (scratch) home.
        agy = Path(env["HOME"]) / ".gemini" / "antigravity-cli" / "settings.json"
        ours = {"type": "command", "command": f'"{script}"', "enabled": True}
        check((run("statusline", "on", "antigravity").returncode, json.loads(agy.read_text()), oct(agy.stat().st_mode & 0o777), settings.exists()),
              (0, {"statusLine": ours}, "0o600", False), "statusline on antigravity: its own settings file, private; Claude Code's untouched")
        agy.write_text(json.dumps({"theme": "dark", "statusLine": {"type": "command", "command": '"/x/plugins/atlas-compound/scripts/statusline.sh"', "enabled": False}}))
        check((run("statusline", "on", "antigravity").returncode, json.loads(agy.read_text())), (0, {"theme": "dark", "statusLine": ours}),
              "statusline on antigravity: another copy of ours is replaced and switched on, other keys kept")
        check(run("statusline", "on", "antigravity").stdout.startswith("unchanged"), True, "statusline on antigravity twice: unchanged")
        check((run("statusline", "off", "antigravity").returncode, json.loads(agy.read_text())), (0, {"theme": "dark"}), "statusline off antigravity: only ours goes")
        foreign = json.dumps({"statusLine": {"type": "command", "command": "~/bin/agy-line.sh", "enabled": True, "stack_with_default": True}})
        agy.write_text(foreign)
        check((run("statusline", "on", "antigravity").returncode, run("statusline", "off", "antigravity").returncode, agy.read_text()), (1, 1, foreign),
              "another Antigravity status line is never replaced or removed")
        check((run("statusline", "on", "codex").returncode, run("statusline", "on", "antigravity", "x").returncode), (2, 2), "no other target")
        check(sorted(p.name for p in agy.parent.iterdir()), ["settings.json"], "no temporary file left")

        # Two enabled copies of the plugin in one agent: `copies` lists them and says which one logs.
        me = Path(cc.__file__).resolve().parents[3]
        mine = json.loads((me / ".claude-plugin" / "plugin.json").read_text())["version"]
        newer = tmp / "copies" / "newer"
        (newer / ".claude-plugin").mkdir(parents=True)
        (newer / ".claude-plugin" / "plugin.json").write_text(json.dumps({"name": "atlas-compound", "version": "99.0.0"}))
        (claude_dir / "plugins").mkdir(parents=True, exist_ok=True)
        record = lambda *copies: (claude_dir / "plugins" / "installed_plugins.json").write_text(json.dumps({"version": 2, "plugins": {
            f"atlas-compound@m{i}": [{"scope": "user", "installPath": str(path), "version": version}] for i, (path, version) in enumerate(copies)}}))
        (claude_dir / "settings.json").write_text(json.dumps({"enabledPlugins": {"atlas-compound@m0": True, "atlas-compound@m1": True}}))
        record((me, mine))
        check(json.loads(run("copies").stdout), {"copies": {}, "warning": None}, "copies: one copy, nothing to say")
        record((me, mine), (newer, "99.0.0"))
        shown = json.loads(run("copies").stdout)
        check((sorted((c["path"], c["version"], c["logs"]) for c in shown["copies"]["claude"]), shown["copies"].keys() == {"claude"}, shown["warning"] is not None),
              (sorted([(str(me), mine, False), (str(newer), "99.0.0", True)]), True, True), "copies: two enabled copies, the newer one logs, a warning")
        (claude_dir / "settings.json").write_text(json.dumps({"enabledPlugins": {"atlas-compound@m0": True, "atlas-compound@m1": False}}))
        check(json.loads(run("copies").stdout), {"copies": {}, "warning": None}, "copies: a copy switched off does not count")
        done = subprocess.run([sys.executable, "-I", str(alone / "compound_config.py"), "copies"], env=env, capture_output=True, text=True)
        check((done.returncode, json.loads(done.stdout)), (0, {"copies": {}, "warning": None}), "copies: skills alone have no hook to compare")
        # Run from a copy in Codex's cache: its own marketplace is listed too (the hook skips only itself, setup lists all).
        codex = tmp / "codex-home"
        cached = codex / "plugins" / "cache" / "m1" / "atlas-compound" / mine
        shutil.copytree(me, cached, ignore=shutil.ignore_patterns("target", "__pycache__", ".compound"))
        shutil.copytree(newer, codex / "plugins" / "cache" / "m2" / "atlas-compound" / "99.0.0")
        (codex / "config.toml").write_text('[plugins."atlas-compound@m1"]\nenabled = true\n[plugins."atlas-compound@m2"]\nenabled = true\n')
        done = subprocess.run([sys.executable, "-I", str(cached / "skills" / "setup" / "tools" / "compound_config.py"), "copies"],
                              env=dict(env, CODEX_HOME=str(codex)), capture_output=True, text=True)
        shown = json.loads(done.stdout)["copies"].get("codex", [])
        check(sorted((c["version"], c["logs"]) for c in shown), [(mine, False), ("99.0.0", True)], "copies: from a Codex cache copy, both marketplaces")
        del env["CLAUDE_CONFIG_DIR"]
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
