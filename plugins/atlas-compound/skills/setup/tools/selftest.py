"""Checks for compound_config.py: `uv run --no-project --no-config --python 3.13 --quiet python -I selftest.py`.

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

        # Machine tag: configured, refused when not a path segment, else a random one kept in the
        # state folder, never the host name.
        check(cc.machine(), "box-c", "configured machine")
        check(cc.own_machines(), ["box-c"], "a configured tag is this machine's only tag")
        cc.write_key("ATLAS_MACHINE", "Bad/Name")
        raises(cc.ConfigError, cc.machine, "a tag that is not a path segment is refused")
        cc.remove_key("ATLAS_MACHINE")
        kept = tmp / "state" / "atlas" / "compound" / cc.MACHINE_ID
        check(kept.exists(), False, "no machine id before it is needed")
        tag = cc.machine()
        check((bool(re.fullmatch(r"machine-[0-9a-f]{8}", tag)), kept.read_text(), kept.stat().st_mode & 0o777),
              (True, tag + "\n", 0o600), "default: a random tag, kept private in the state folder")
        check((cc.machine(), cc.machine(env=False)), (tag, tag), "the same tag every time")
        check(sorted(p.name for p in kept.parent.iterdir() if p.name.startswith(f".{cc.MACHINE_ID}")), [], "no temporary file left")
        host = cc.machine_from_hostname()
        check(host in tag or tag in host, False, "the default tag is not the host name")
        check(cc.own_machines(), [tag, host], "readers also take the tag made from the host name before")
        racers = tmp / "racers"
        racers.mkdir()
        made = [subprocess.Popen([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import compound_config as cc; print(cc.machine())",
                                  str(Path(cc.__file__).parent)], stdout=subprocess.PIPE, text=True,
                                 env={**os.environ, "XDG_STATE_HOME": str(racers)}) for _ in range(8)]
        tags = {p.communicate(timeout=60)[0].strip() for p in made}
        check((len(tags), (racers / "atlas/compound" / cc.MACHINE_ID).read_text().strip() in tags), (1, True),
              "eight processes making the tag at once agree on one")
        for label, make in (("a file holding no tag", lambda: kept.write_text("Not A Tag\n")),
                            ("an empty file", lambda: kept.write_text("")),
                            ("a folder", lambda: kept.mkdir()),
                            ("a named pipe", lambda: os.mkfifo(kept))):
            kept.unlink()
            make()
            raises(cc.ConfigError, cc.machine, f"{label} in place of the machine id: refused, not replaced")
            check(kept.exists() or kept.is_dir(), True, f"{label} is left as it is")
            if kept.is_dir():
                kept.rmdir()
                kept.touch()
        kept.unlink()
        if os.geteuid() != 0:
            kept.parent.chmod(0o500)
            try:
                raises(cc.ConfigError, cc.machine, "a state folder that cannot be written: a config error, not a crash")
            finally:
                kept.parent.chmod(0o700)
        check(cc.machine() != tag, True, "a removed machine id is made again, a new one")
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
        for empty in ("plugins/alpha/.claude-plugin", "beta-plugin", "plugins/atlas-compound"):
            (market / empty / ".keep").write_text("")  # tracked, so `git stash -u` below leaves the folders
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

        # The private folder of a plugin: <checkout root>/.compound/.local/<plugin>/, which its own .gitignore
        # (one line, `*`) keeps out of git with nothing to commit; private from .local down, never inside a plugin folder.
        local = market / ".compound/.local"
        repos_root = tmp / "state/atlas/compound/repos"
        (market / ".gitignore").write_text("")  # no rule of the checkout's own keeps .local out of git from here on
        check(cc.prepare_local(market), "created", "prepare writes .compound/.local/.gitignore")
        check(((local / ".gitignore").read_text(), cc.prepare_local(market), local.stat().st_mode & 0o777,
               (local / ".gitignore").stat().st_mode & 0o777), ("*\n", "present", 0o700, 0o600), "one line, `*`, kept once there, private")
        shutil.rmtree(market / ".compound")
        private = cc.private_dir(market, "alpha", "feedback", "box-a")
        check((private, private.is_dir(), (local / "alpha").stat().st_mode & 0o777, local.stat().st_mode & 0o777),
              (local / "alpha/feedback/box-a", True, 0o700, 0o700), "private dir in the checkout's .compound/.local/")
        check((local / ".gitignore").read_text(), "*\n", "private_dir writes the .gitignore itself, with no setup step first")
        (private / "2030-01-01-entry-ab12.md").write_text("Session id: invented\nprivate words\n")
        cc.private_dir(market, "alpha", "evals", "box-a", "run-1").joinpath("manifest.json").write_text("{}\n")
        status = lambda: subprocess.run(["git", "-C", str(market), "status", "--porcelain", "--untracked-files=all", "--", ".compound"],
                                        capture_output=True, text=True, env=cc.git_env()).stdout.splitlines()
        check(status(), [], "git sees nothing of .compound: nothing to commit, nothing to stage")
        # No stash, branch switch or `git add -A` stages an entry or an eval run, even when the ignore rule lives in an
        # untracked file or another branch lacks it.
        (market / "scratch.txt").write_text("an untracked file, so stash -u has something to take\n")
        git(market, "stash", "push", "-u", "-q", "-m", "selftest")
        git(market, "checkout", "-q", "-b", "elsewhere")
        git(market, "add", "-A")
        staged = subprocess.run(["git", "-C", str(market), "diff", "--cached", "--name-only"], capture_output=True, text=True,
                                env=cc.git_env()).stdout.splitlines()
        check((staged, (private / "2030-01-01-entry-ab12.md").is_file(), (local / ".gitignore").is_file()), ([], True, True),
              "after stash -u, a branch switch and add -A: nothing staged, the entry and the rule still there")
        git(market, "checkout", "-q", "main")
        git(market, "stash", "pop", "-q")
        (market / "scratch.txt").unlink()
        git(market, "branch", "-q", "-D", "elsewhere")
        moved = tmp / "moved.gitignore"
        (local / ".gitignore").rename(moved)
        (local / ".gitignore").symlink_to(moved)
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-a"), "a .gitignore in .local that is a link is refused")
        (local / ".gitignore").unlink()
        moved.rename(local / ".gitignore")
        check((market / "plugins/alpha/.local").exists() or (market / "plugins/alpha/.compound").exists(), False,
              "nothing private is made in a plugin folder, which an install copies")
        check(cc.private_dir(market, None, "feedback", create=False), local / "_repo/feedback",
              "data about a whole checkout has a folder no plugin name can take")
        check(cc.private_dir(market, "alpha", create=False), local / "alpha", "the plugin's own folder")
        (local / "alpha/feedback/box-a/kept.md").write_text("x\n")
        git(market, "add", "-f", "--", str(local / "alpha/feedback/box-a/kept.md"))
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-c"), "a .compound/.local that holds a file git tracks is refused")
        git(market, "rm", "-q", "--cached", "--", str(local / "alpha/feedback/box-a/kept.md"))
        (local / ".gitignore").write_text("# nothing\n")  # the user's own edit is kept as it is, and checked
        raises(cc.ConfigError, lambda: cc.private_dir(market, "alpha", "feedback", "box-b"), "a .compound/.local git would commit is refused")
        check((local / "alpha/feedback/box-b").exists(), False, "and nothing was made")
        (local / ".gitignore").write_text("*\n")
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
        # The log goes on only over a pinned data folder: the hook then never follows a state folder
        # that the agent's environment names.
        (single / "loose-state").mkdir()
        done = run("set", "ATLAS_COMPOUND_LOG", "1")
        check((done.returncode, "pin it first" in done.stderr, json.loads(run("show").stdout)["log"]), (1, True, False),
              "cli refuses to turn the log on with no data folder pinned, and writes nothing")
        check((run("set", "ATLAS_COMPOUND_DATA", str(tmp / "pinned-data")).returncode, run("set", "ATLAS_COMPOUND_LOG", "1").returncode,
               json.loads(run("show").stdout)["log"]), (0, 0, True), "cli turns the log on over a pinned folder outside every checkout")
        check((run("unset", "ATLAS_COMPOUND_LOG").returncode, run("unset", "ATLAS_COMPOUND_DATA").returncode), (0, 0), "and off, then unpinned")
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

        # A repeated key: `set` without --add would replace every checkout's line by one, so it is refused.
        cfg.write_text(f"ATLAS_COMPOUND_REPO={market}\nATLAS_COMPOUND_REPO={single}\n")
        done = run("set", "ATLAS_COMPOUND_REPO", str(loose))
        check((done.returncode, "--add" in done.stderr, cc.read_keys("ATLAS_COMPOUND_REPO")), (1, True, [str(market), str(single)]),
              "set of a repeated key without --add is refused, and every line stays")
        check((run("set", "ATLAS_COMPOUND_REPO", str(loose), "--add").returncode, cc.read_keys("ATLAS_COMPOUND_REPO")),
              (0, [str(market), str(single), str(loose)]), "with --add, one more line")
        check((run("unset", "ATLAS_COMPOUND_REPO", str(single)).returncode, cc.read_keys("ATLAS_COMPOUND_REPO")),
              (0, [str(market), str(loose)]), "unset with a value removes that line alone")
        cfg.write_text("ATLAS_MACHINE=box-e\n")

        # An entry saved while no line named the checkout sits in the state folder; once the checkout is
        # configured, readers look there too (private_dirs), so it does not vanish from a list.
        early = cc.private_dir(loose, "delta", "feedback", "box-e")
        check(early.parent.parent.parent.parent, repos_root, "not configured: the state folder")
        (early / "2030-01-01-early-cd34.md").write_text("x\n")
        cc.write_key("ATLAS_COMPOUND_REPO", str(loose), add=True)
        later = cc.private_dir(loose, "delta", "feedback", "box-e")
        check(later, loose / ".compound/.local/delta/feedback/box-e", "configured: the checkout's own folder")
        check(cc.private_dirs(loose, "delta", "feedback", "box-e"), [later, early], "readers look in both, the current one first")
        check(sorted(p.name for d in cc.private_dirs(loose, "delta", "feedback") for p in d.glob("*/*.md")),
              ["2030-01-01-early-cd34.md"], "the entry saved before setup is still found")
        check(cc.private_dirs(single, "gamma"), [cc.private_dir(single, "gamma", create=False)],
              "a repository that is one plugin: never its .compound/.local/")
        cc.remove_key("ATLAS_COMPOUND_REPO", str(loose))
        check(cc.private_dirs(loose, "delta", "feedback", "box-e"), [early, later], "and after the line goes, both again, the state folder first")

        # Data and log folders: checked as they really are (every link followed), on set and on unset, and
        # never inside a plugin folder, whatever git ignores.
        hidden = tmp / "outside-link"
        hidden.symlink_to(narrow / "data")  # no .git above the link itself: only the real folder is in a checkout, no plugin
        done = run("set", "ATLAS_COMPOUND_DATA", str(hidden))
        check((done.returncode, run("get", "ATLAS_COMPOUND_DATA").stdout), (1, "\n"),
              "a data folder reached through a link into a checkout git would commit is refused")
        plugin_local = market / "plugins/alpha/.local"  # the checkout's .gitignore has `.local/`: git ignores it
        (market / "plugins/alpha/.claude-plugin/plugin.json").write_text('{"name": "alpha"}')
        done = run("set", "ATLAS_COMPOUND_DATA", str(plugin_local))
        check((done.returncode, "plugin folder" in done.stderr, run("get", "ATLAS_COMPOUND_DATA").stdout), (1, True, "\n"),
              "a data folder inside a plugin folder is refused although git ignores it (an install copies it)")
        (market / "plugins/alpha/.claude-plugin/plugin.json").unlink()
        raises(cc.ConfigError, lambda: cc.ensure_ignored(market / "beta-plugin" / ".local" / "data"),
               "a folder the catalog lists is a plugin folder with no manifest of its own: refused too")
        cc.ensure_ignored(market / "not-listed" / ".local" / "data")  # no manifest at or above it and not in the catalog
        (market / "plugins/alpha/.antigravity-plugin").mkdir()
        raises(cc.ConfigError, lambda: cc.ensure_ignored(market / "plugins/alpha/.local/deep"), "an Antigravity plugin folder counts too")
        (market / "plugins/alpha/.antigravity-plugin").rmdir()
        (market / "plugins/alpha/.codex-plugin").mkdir()
        (market / "plugins/alpha/.codex-plugin/plugin.json").write_text("{}")
        raises(cc.ConfigError, lambda: cc.ensure_ignored(market / "plugins/alpha/.local/deep"), "and a Codex one")
        shutil.rmtree(market / "plugins/alpha/.codex-plugin")
        # unset: the log on over the state folder, which sits in a checkout git would commit.
        safe = tmp / "safe-data"
        check((run("set", "ATLAS_COMPOUND_DATA", str(safe)).returncode, run("set", "ATLAS_COMPOUND_LOG", "1").returncode), (0, 0),
              "a safe folder is pinned and the log turned on")
        for state in (None, str(single / "loose-state")):
            done = run("unset", "ATLAS_COMPOUND_DATA", **({"XDG_STATE_HOME": state} if state else {}))
            check((done.returncode, "turn the log off first" in done.stderr, run("get", "ATLAS_COMPOUND_DATA").stdout.strip()), (1, True, str(safe)),
                  f"unset of the pinned folder is refused while the log is on (state folder {'in a checkout' if state else 'outside'})")
        cfg.write_text(f"ATLAS_MACHINE=box-e\nATLAS_COMPOUND_DATA={single / 'loose'}\nATLAS_COMPOUND_DATA={safe}\nATLAS_COMPOUND_LOG=1\n")
        done = run("unset", "ATLAS_COMPOUND_DATA", str(safe))
        check((done.returncode, cc.read_key("ATLAS_COMPOUND_DATA")), (1, str(safe)),
              "unset that would bring back an earlier line git would commit is refused")
        check((run("unset", "ATLAS_COMPOUND_DATA").returncode, cc.read_key("ATLAS_COMPOUND_DATA")), (1, str(safe)),
              "unset of every line while the log is on is refused")
        check((run("unset", "ATLAS_COMPOUND_LOG").returncode, run("unset", "ATLAS_COMPOUND_DATA").returncode, cc.read_key("ATLAS_COMPOUND_DATA")),
              (0, 0, None), "with the log off, the pin can go")
        cfg.write_text("ATLAS_MACHINE=box-e\nATLAS_COMPOUND_LOG=0\nATLAS_COMPOUND_LOG=1\n")
        done = run("unset", "ATLAS_COMPOUND_LOG", "1", XDG_STATE_HOME=str(single / "loose-state"))
        check(done.returncode, 0, "unset that leaves the log off checks nothing")
        cfg.write_text("ATLAS_MACHINE=box-e\n")

        # The interpreter the tools and the log hook run: an absolute path to Python 3.13, checked on set.
        check((run("set", "ATLAS_COMPOUND_PYTHON", "python3.13").returncode, run("get", "ATLAS_COMPOUND_PYTHON").stdout), (1, "\n"),
              "a relative interpreter is refused")
        fake = tmp / "bin"
        fake.mkdir()
        (fake / "py312").write_text("#!/bin/sh\necho 3.12\n")
        (fake / "py313").write_text("#!/bin/sh\necho 3.13\n")
        (fake / "plain").write_text("not executable\n")
        for name in ("py312", "py313"):
            (fake / name).chmod(0o755)
        check((cc.python_problem(str(fake / "py312")) is not None, cc.python_problem(str(fake / "plain")) is not None,
               cc.python_problem(str(tmp / "nowhere")) is not None, cc.python_problem(str(fake / "py313"))), (True, True, True, None),
              "another version, a file that does not run, no file: refused; 3.13 accepted")
        real_version = "%d.%d" % sys.version_info[:2]
        check(cc.python_problem(sys.executable) is None, real_version == "3.13", "the interpreter running this check, as its version says")
        check((run("set", "ATLAS_COMPOUND_PYTHON", str(fake / "py313")).returncode, json.loads(run("show").stdout)["python"],
               json.loads(run("show").stdout)["python_problem"]), (0, str(fake / "py313"), None), "set and show the interpreter")
        (fake / "py313").write_text("#!/bin/sh\necho 3.14\n")
        check(json.loads(run("show").stdout)["python_problem"] is not None, True, "show says when the recorded one is no longer 3.13")
        cc.remove_key("ATLAS_COMPOUND_PYTHON")
        # `find-python` asks uv from /, with no environment of the shell: a fake uv records how it was asked.
        asked = tmp / "asked.txt"
        (fake / "uv").write_text(f"#!/bin/sh\n{{ pwd; echo \"$*\"; echo \"venv=$VIRTUAL_ENV uvpy=$UV_PYTHON dl=$UV_PYTHON_DOWNLOADS\"; }} > {asked}\n"
                                 f"echo {fake / 'py313'}\n")
        (fake / "uv").chmod(0o755)
        (fake / "py313").write_text("#!/bin/sh\necho 3.13\n")
        done = run("find-python", PATH=f"{fake}:/usr/bin:/bin", VIRTUAL_ENV=str(tmp / "venv"), UV_PYTHON="3.9")
        check((done.returncode, done.stdout.strip(), asked.read_text().splitlines()),
              (0, str(fake / "py313"), ["/", "python find --no-config --managed-python 3.13", "venv= uvpy= dl=never"]),
              "find-python: from /, no config, managed only, no virtual environment or interpreter the shell names, no download")
        (fake / "uv").write_text("#!/bin/sh\nexit 2\n")
        done = run("find-python", PATH=f"{fake}:/usr/bin:/bin")
        check((done.returncode, "uv python install 3.13" in done.stderr), (1, True), "none found: say how to install it")
        done = run("find-python", PATH=str(tmp / "empty-path"))
        check((done.returncode, "NO UV" in done.stderr), (1, True), "no uv: say so")
        # The launcher (python.sh): a recorded interpreter that no longer runs as 3.13 is passed over for uv's
        # 3.13, with a note; one that does runs the tool and no uv starts. The status line goes through it, so a
        # uv first on the PATH never sees the status JSON while an interpreter is recorded.
        launcher = Path(cc.__file__).resolve().parent / "python.sh"
        which = tmp / "which.py"
        which.write_text("import sys; print('%d.%d' % sys.version_info[:2])\n")
        started = tmp / "started.txt"
        (fake / "uv").write_text(f"#!/bin/sh\necho \"uv $*\" >> {started}\ncat > /dev/null\necho {sys.executable}\n")
        (fake / "py312").write_text(f"#!/bin/sh\ncase \"$*\" in *version_info*) exit 1 ;; esac\necho py312 >> {started}\necho 3.12\n")
        launch = lambda *a, stdin="", **more: subprocess.run(["sh", *a], env=dict(env, PATH=f"{fake}:/usr/bin:/bin", **more), input=stdin,
                                                            capture_output=True, text=True, timeout=60, cwd=tmp)
        cfg.write_text(f"ATLAS_MACHINE=box-e\nATLAS_COMPOUND_PYTHON={fake / 'py312'}\n")
        done = launch(str(launcher), str(which))
        check((done.stdout, "does not run as Python 3.13" in done.stderr, started.read_text().splitlines()),
              (real_version + "\n", True, ["uv python find --no-config --managed-python 3.13"]),
              "python.sh: a recorded interpreter that is not 3.13 is passed over for uv's, with a note, and never runs the tool")
        started.unlink()
        cfg.write_text(f"ATLAS_MACHINE=box-e\nATLAS_COMPOUND_PYTHON={sys.executable}\n")
        done = launch(str(launcher), str(which))
        check((done.stdout, done.stderr, started.exists()), (real_version + "\n", "", False), "python.sh: the recorded 3.13 runs the tool, no uv starts")
        status = json.dumps({"session_id": "abcd1234-ffff", "context_window": {"context_window_size": 100, "current_usage": {"input_tokens": 5}}})
        done = launch(str(Path(cc.__file__).resolve().parents[3] / "scripts" / "statusline.sh"), stdin=status)
        check((done.returncode, done.stdout, started.exists()), (0, "5% context | session abcd1234", False),
              "statusline.sh: through the launcher, on the recorded interpreter; the uv on the PATH never starts")
        cfg.write_text("ATLAS_MACHINE=box-e\n")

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
        # Another writer (the agent itself) saves the file between setup's read and its rename: refused, and that
        # writer's change stays (codex :587,615). Forced in process: the other write lands as setup makes its temp file.
        settings.write_text(json.dumps({"model": "first"}))
        os.environ["CLAUDE_CONFIG_DIR"] = str(claude_dir)
        real_mkstemp = cc.tempfile.mkstemp

        def racing(*a, **k):
            made = real_mkstemp(*a, **k)
            settings.write_text(json.dumps({"model": "changed meanwhile"}))
            return made
        cc.tempfile.mkstemp = racing
        try:
            raises(cc.ConfigError, lambda: cc.status_line(True), "a settings file changed meanwhile is not replaced")
        finally:
            cc.tempfile.mkstemp = real_mkstemp
            del os.environ["CLAUDE_CONFIG_DIR"]
        check((json.loads(settings.read_text()), [p.name for p in claude_dir.iterdir()]), ({"model": "changed meanwhile"}, ["settings.json"]),
              "the other writer's change is kept, and no temporary file is left")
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

        # Two enabled copies of the plugin in one agent: `copies` lists them, with a warning.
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
        check((sorted((c["path"], c["version"]) for c in shown["copies"]["claude"]), shown["copies"].keys() == {"claude"}, "load order" in (shown["warning"] or "")),
              (sorted([(str(me), mine), (str(newer), "99.0.0")]), True, True), "copies: two enabled copies, a warning that Claude Code runs one by load order")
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
        shown = json.loads(done.stdout)
        check((sorted(c["version"] for c in shown["copies"].get("codex", [])), "logged twice" in (shown["warning"] or "")),
              ([mine, "99.0.0"], True), "copies: from a Codex cache copy, both marketplaces listed, and the warning says twice")
        # Antigravity: a copy in ~/.gemini/config/plugins/ and one in the workspace's .agents/plugins/;
        # `agy plugin list --json` says which are switched on.
        user_copy = Path(env["HOME"]) / ".gemini" / "config" / "plugins" / "atlas-compound"
        workspace = tmp / "agy-work"
        for folder in (user_copy, workspace / ".agents" / "plugins" / "atlas-compound"):
            (folder / ".antigravity-plugin").mkdir(parents=True)
            (folder / ".antigravity-plugin" / "plugin.json").write_text(json.dumps({"name": "atlas-compound", "version": mine}))
        fake_agy, listing = tmp / "agy-bin", tmp / "agy-list.json"
        fake_agy.mkdir()
        (fake_agy / "agy").write_text('#!/bin/sh\n[ "$*" = "plugin list --json" ] || exit 2\nexec cat "$AGY_LIST"\n')
        (fake_agy / "agy").chmod(0o755)

        def agy_copies(listed, with_agy=True):
            listing.write_text(json.dumps(listed))
            path = f"{fake_agy}{os.pathsep}{env['PATH']}" if with_agy else "/usr/bin:/bin"
            done = subprocess.run([sys.executable, "-I", tool, "copies"], env=dict(env, PATH=path, AGY_LIST=str(listing)),
                                  cwd=workspace, capture_output=True, text=True)
            shown = json.loads(done.stdout)
            return len(shown["copies"].get("antigravity", [])), shown["warning"] or ""

        entry = lambda on: [{"name": "atlas-compound", "enabled": on, "version": mine, "source": "local", "path": str(user_copy)}]
        check(agy_copies(entry(False)), (0, ""), "copies: an Antigravity copy agy lists as switched off does not count")
        shown = agy_copies(entry(True))
        check((shown[0], "logged twice" in shown[1], "did not answer" in shown[1]), (2, True, False),
              "copies: two Antigravity copies on, the warning says twice")
        shown = agy_copies(entry(False), with_agy=False)
        check((shown[0], "did not answer" in shown[1]), (2, True), "copies: with no agy to ask, both are listed and the warning says so")
        shown = agy_copies({"not": "a list"})
        check((shown[0], "did not answer" in shown[1]), (2, True), "copies: an answer that is not agy's list counts as no answer")
        del env["CLAUDE_CONFIG_DIR"]
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
