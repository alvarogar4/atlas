"""Checks for feedback.py: `uv run --no-project --quiet python -I selftest.py`.

Everything runs in a throwaway folder: a throwaway config, invented checkouts, an invented user
and a fake `gh` that records its arguments and can be told to fail. The real config, the real
checkouts and the network are never touched.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import feedback as fb
from feedback import cc

TOOL = str(Path(fb.__file__))
checks = 0

FAKE_GH = r'''
import json, os, sys
from pathlib import Path
store = Path(os.environ["FAKE_GH_STATE"])
state = json.loads(store.read_text())
args = sys.argv[1:]
state["calls"].append(args)
def done(code, out="", err=""):
    store.write_text(json.dumps(state))
    sys.stdout.write(out)
    sys.stderr.write(err)
    sys.exit(code)
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
command = " ".join(args[:2])
if command in state["fail"]:
    done(1, err=f"fake gh: {command} failed\n")
if command == "auth status":
    done(0 if state["auth"] else 1, err="" if state["auth"] else "You are not logged into any GitHub hosts.\n")
if command == "repo view":
    done(0, json.dumps({"visibility": state["visibility"]}))
slug = opt("-R")
if command == "issue create":
    number = len(state["issues"]) + 1
    url = f"https://github.com/{slug}/issues/{number}"
    state["issues"].append({"number": number, "title": opt("--title"), "body": Path(opt("--body-file")).read_text(),
                            "state": "OPEN", "url": url, "repo": slug})
    done(0, "" if state["mute_create"] else url + "\n")
if command == "issue view":
    for issue in state["issues"]:
        if str(issue["number"]) == args[2] and issue["repo"] == slug:
            done(0, json.dumps(issue))
    done(1, err="GraphQL: Could not resolve to an issue or pull request\n")
if command == "issue list":
    word = (opt("--search") or "").split(" in:body")[0]
    found = [i for i in state["issues"] if i["repo"] == slug and word in i["body"]]
    if opt("--state", "open") == "open":
        found = [i for i in found if i["state"] == "OPEN"]
    done(0, json.dumps(found))
done(2, err="fake gh: unknown command\n")
'''


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True)


def tree(folder):
    """Every file under a folder with its content, .git aside: to prove a command wrote nothing."""
    return {str(p.relative_to(folder)): p.read_bytes() for p in sorted(folder.rglob("*"))
            if p.is_file() and ".git" not in p.relative_to(folder).parts}


def main():
    for name in [n for n in os.environ if n.startswith("ATLAS_")]:
        del os.environ[name]
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        home = tmp / "home"
        home.mkdir()
        cfg, store = tmp / "atlas.env", tmp / "gh-state.json"
        (tmp / "fake_gh.py").write_text(FAKE_GH)
        fake = tmp / "gh"
        fake.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{tmp}/fake_gh.py" "$@"\n')
        fake.chmod(0o755)
        (tmp / "gitconfig").write_text("[user]\n\tname = Robin Quill\n\temail = robin@example.invalid\n")
        os.environ.update(ATLAS_CONFIG=str(cfg), ATLAS_COMPOUND_GH=str(fake), FAKE_GH_STATE=str(store), HOME=str(home),
                          USER="tester", LOGNAME="tester", GIT_CONFIG_GLOBAL=str(tmp / "gitconfig"),
                          GIT_CONFIG_NOSYSTEM="1", XDG_STATE_HOME=str(tmp / "state"))
        os.environ.pop("CLAUDE_CONFIG_DIR", None)
        socket.gethostname = lambda: "quiet-harbor-7.lan"

        def gh_state(**changes):
            state = {"calls": [], "issues": [], "fail": [], "auth": True, "visibility": "PRIVATE", "mute_create": False}
            if store.exists() and not changes.pop("reset", False):
                state = json.loads(store.read_text())
            state.update(changes)
            store.write_text(json.dumps(state))
            return state

        def calls(kind=None):
            found = gh_state()["calls"]
            return [c for c in found if " ".join(c[:2]) == kind] if kind else found

        def run(*args, cwd=None, **env):
            return subprocess.run([sys.executable, "-I", TOOL, *args], cwd=str(cwd or work), capture_output=True,
                                  text=True, env=dict(os.environ, **env))

        def config(machine="box-a7", *extra):
            cfg.write_text(f"ATLAS_MACHINE={machine}\n" + "".join(f"ATLAS_COMPOUND_REPO={r}\n" for r in (market, plain))
                           + "".join(line + "\n" for line in extra))

        # Invented checkouts: a marketplace on GitHub, a repository with no remote, a plain folder.
        market = tmp / "market"
        for plugin in ("alpha", "beta"):
            (market / f"plugins/{plugin}/skills/tidy").mkdir(parents=True)
        (market / ".claude-plugin").mkdir()
        (market / ".claude-plugin/marketplace.json").write_text(json.dumps({"name": "m", "plugins": [
            {"name": "alpha", "source": "./plugins/alpha"}, {"name": "beta", "source": "./plugins/beta"}]}))
        (market / ".gitignore").write_text(".local/\n")
        git(market, "init", "-q", "-b", "main")
        git(market, "remote", "add", "origin", "git@github.com:example-owner/market.git")
        git(market, "add", "-A")
        git(market, "commit", "-q", "-m", "init")
        plain = tmp / "plain"
        plain.mkdir()
        git(plain, "init", "-q", "-b", "main")
        work = tmp / "clients" / "zenith" / "setup" / "agents"
        work.mkdir(parents=True)
        os.chdir(work)
        config()
        gh_state(reset=True)
        slug = "example-owner/market"
        home_path = "/" + "Users" + "/someone/notes"
        issue, private = tmp / "issue.md", tmp / "private.md"
        issue.write_text("## What happened\n\nThe skill sorted the list and dropped the nested items.\n\n"
                         "## What I expected\n\nNested items stay under their parent.\n\n## Where\n\n"
                         "Plugin `alpha`, skill `tidy`. Category: skipped-step.\n")
        private.write_text(f"# Sorting drops nested items\n\n## Observation\n\n> it ate my sub-items in {home_path}/list.md\n\n"
                           f"## Session\n\n- Agent: Claude Code\n- Working folder: {tmp}/clients/zenith\n- Git SHA: abc1234\n\n"
                           "## Analysis\n\nThe step says sort and says nothing about nesting.\n")
        base = ("save", "--plugin", "alpha", "--body-file", str(issue), "--entry-file", str(private))
        feedback_dir = market / "plugins/alpha/.local/feedback"

        # --- scrub: every rule that blocks, and a clean text ----------------------------------
        target = fb.resolve_target("alpha", None)

        def rules(text, **more):
            blocked, review = fb.scrub([(None, text)], more.pop("target", target), **more)
            return sorted({h.rule for h in blocked}), sorted({h.rule for h in review})

        check(rules(issue.read_text()), ([], []), "a clean issue text passes")
        for text, rule in [
                (f"see {home_path}", "home-path"), ("kept in ~/notes/list.md", "home-path"), ("under /home/dev/x", "home-path"),
                ("write to someone@corp-mail.io", "email"), ("token ghp_" + "a1B2" * 9, "secret"),
                ("github_pat_" + "a1B2_" * 6, "secret"), ("sk-" + "abcd1234" * 4, "secret"), ("xoxb-12345-67890-abcdef", "secret"),
                ("AKIA" + "ABCD1234" * 2, "secret"), ("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz", "secret"),
                ("Authorization: Bearer abcdefgh12345678", "secret"), ("API_TOKEN=abcd1234efgh", "secret"),
                ("api_key='abcd1234efgh'", "secret"), ("RUN=" + "a1b2c3d4" * 3, "secret"),
                ("-----BEGIN OPENSSH PRIVATE KEY-----", "secret"), ("reached 10.1.2.3 fine", "ip"),
                ("from fe80:0:0:0:1:2:3:4", "ip"), ("see https://intranet.corp-site.io/wiki", "url"),
                ("open file:///var/x", "url"), ("https://someone:pw@github.com/a/b", "url"),
                ("see https://claude.com/share/abc123", "url"), ("mail support@anthropic.com", "email"),
                ("session 123e4567-e89b-12d3-a456-426614174000", "id"), ("commit " + "0123456789abcdef" * 2 + "01234567", "id"),
                ("in session_01ABCDEFGHJKMNPQ", "id"), ("it ran on box-a7 last night", "machine"),
                ("tester asked for this", "user"), ("as Robin said", "user"), ("robin  quill wrote it", "user")]:
            check(rule in rules(text)[0], True, f"scrub blocks {rule}: {text[:28]}")
        for text in ["the key: understanding what the step means", "set ATLAS_COMPOUND_LOG=1 to log", "at 127.0.0.1 or version 2.1.337",
                     "it took 12:30:45 to run", "install react@18.2.0", "clone git@github.com:example-owner/market.git",
                     "mail user@example.com", "read https://docs.github.com/en/issues", f"see https://github.com/{slug}/issues/3",
                     "Co-Authored-By: Claude <noreply@anthropic.com>", "Generated with [Claude Code](https://claude.com/claude-code)",
                     "the user ran the tidy skill of the alpha plugin in the market repository"]:
            check(rules(text), ([], []), f"scrub passes: {text[:36]}")
        check(rules("as https://github.com/other-owner/thing/pull/2 shows"), ([], ["link"]), "a link to another repository is a review item")

        # The lead's case: an honest sentence, a short machine tag, a working path with ordinary names.
        config("mac")
        sentence = "the setup skill fails on macOS when the agents folder is missing"
        check((Path.cwd().parts[-2:], rules(sentence)), (("setup", "agents"), ([], [])), "ordinary words and a short tag pass")
        check(rules(f"{sentence}, see {home_path}")[0], ["home-path"], "a home path still blocks next to them")
        check(rules(f"{sentence}, ask someone@corp-mail.io")[0], ["email"], "an email still blocks next to them")
        # Folder names of the working path: a review item in prose, a block inside a path.
        check(rules("seen while working for zenith"), ([], ["folder"]), "a folder name in prose is a review item")
        check(rules("seen in clients/zenith/list.md")[0], ["folder"], "a folder name inside a path blocks")
        check(rules("seen in the clients and agents folders"), ([], []), "ordinary folder names never show up")
        os.chdir(market / "plugins/alpha/skills/tidy")
        check(rules("the tidy skill of alpha in market"), ([], []), "plugin, skill and repository names are public")
        os.chdir(work)
        check(rules("worked from the harborside folder", entry_text="- Working folder: `/srv/harborside/app`"), ([], ["folder"]),
              "the entry's working folder counts too")
        # The machine tag: an identifier always blocks, a plain word only next to a host or in a path.
        config("box-a7")
        check(rules("it ran on box-a7")[0], ["machine"], "a tag that is clearly an identifier blocks")
        check(rules("reach quiet-harbor-7 first")[0], ["machine"], "so does the host name")
        config("harbor")
        check(rules("slower on harbor than elsewhere"), ([], ["machine"]), "a plain-word tag in prose is a review item")
        for text in ["ssh harbor and run it", "open harbor.local", "copied from dev@harbor", "rsync harbor:/data here"]:
            check(rules(text)[0], ["machine"], f"a plain-word tag next to a host blocks: {text}")
        # The private word list: whole words, any case, always a block. A list that cannot be read stops the check.
        words = tmp / "words.txt"
        words.write_text("# clients\nAcme Rockets\nzeppelin\n")
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        check(rules("built for acme  rockets")[0], ["word"], "a phrase from the private list blocks")
        check(rules("the Zeppelin-prod setup")[0], ["word"], "a private word blocks inside a hyphenated name")
        check(rules("a zeppelins fan"), ([], []), "whole words only")
        check(run("scrub", str(issue)).returncode, 0, "cli scrub: clean")
        dirty = tmp / "dirty.md"
        dirty.write_text(f"first line\nit lives in {home_path}\nfor zeppelin\n")
        out = run("scrub", str(dirty))
        check((out.returncode, "line 2" in out.stdout, "line 3" in out.stdout, "home-path" in out.stdout), (1, True, True, True),
              "cli scrub: exit 1 with line and rule")
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={tmp}/missing.txt")
        out = run("scrub", str(issue))
        check((out.returncode, "NOT RUN" in out.stderr), (2, True), "a private list that cannot be read: exit 2")
        out = run(*base, "--title", "Sorting drops nested items")
        check((out.returncode, "NOT SAVED:" in out.stdout, feedback_dir.exists(), calls()), (2, True, False, []),
              "and save refuses without it")
        config()
        # Closing keywords of a pull request text.
        closes = lambda text: sorted({h.rule for h in fb.scrub([(None, text)], target, closes=[12])[0]})
        check(closes("Sort keeps nesting.\n\nCloses #12\n"), [], "exactly one closing line passes")
        check(closes("Sort keeps nesting (see #9).\n\nCloses #12\n"), [], "a plain reference passes")
        check(closes("Closes #12\nFixes #9\n"), ["closing"], "a closing keyword on another issue blocks")
        check(closes("This closes #12 for good.\n"), ["closing"], "the closing line stands alone")
        check(closes("Sort keeps nesting.\n"), ["closing"], "a missing closing line blocks")

        # --- save: both halves ----------------------------------------------------------------
        before = tree(market)
        out = run(*base, "--title", "Sorting drops nested items", "--dry-run")
        check((out.returncode, tree(market) == before, calls("issue create"), "private" in out.stdout),
              (0, True, [], True), "dry run: writes nothing, creates nothing, reports the visibility")
        gh_state(reset=True)
        out = run(*base, "--title", "Sorting drops nested items", "--category", "skipped-step")
        check(out.returncode, 0, f"happy path: {out.stdout}{out.stderr}")
        entry = next(feedback_dir.glob("box-a7/*.md"))
        meta, kept, body = fb.parse_entry(entry)
        filed = gh_state()["issues"][0]
        check((meta["status"], meta["machine"], meta["plugin"], meta["repo"], meta["category"], meta["issue_number"]),
              ("pending", "box-a7", "alpha", slug, "skipped-step", "1"), "the entry: status, machine, target, issue number")
        check((meta["issue_url"], len(meta["id"]), entry.stat().st_mode & 0o777, entry.name[10:]),
              (f"https://github.com/{slug}/issues/1", 8, 0o600, "-sorting-drops-nested-items.md"), "the entry: link, id, private file")
        check((fb.issue_id(filed["body"]), "box-a7" in filed["body"], home_path in filed["body"], "sub-items" in filed["body"]),
              (meta["id"], False, False, False), "the issue: carries the id, not the machine, nothing from the entry")
        check((home_path in kept, "Nested items stay" in body, filed["repo"]), (True, True, slug), "the entry keeps the private text and the issue text")
        check(all(c[c.index("-R") + 1] == slug for c in calls() if "-R" in c), True, "every gh call names the repository")
        check([" ".join(c[:2]) for c in calls()], ["repo view", "issue create", "issue view"], "gh: visibility, create, read back")
        out = run(*base, "--title", "Sorting drops nested items")
        check((out.returncode, len(list(feedback_dir.glob("*/*.md"))), len(calls("issue create"))), (2, 1, 1),
              "the same title on the same day is refused: no second entry, no second issue")

        # A blocked text creates neither half.
        gh_state(reset=True)
        bad = tmp / "bad.md"
        bad.write_text(issue.read_text() + f"\nSeen in {home_path}/list.md\n")
        out = run("save", "--plugin", "beta", "--title", "Second problem", "--body-file", str(bad), "--entry-file", str(private))
        check((out.returncode, "NOT SAVED:" in out.stdout, (market / "plugins/beta/.local").exists(), calls()),
              (1, True, False, []), "a blocked save: no entry, no issue, gh never called")
        # A word to review does not block, and is shown.
        soft = tmp / "soft.md"
        soft.write_text(issue.read_text() + "\nSeen while working for zenith.\n")
        out = run("save", "--plugin", "beta", "--title", "Review item", "--body-file", str(soft), "--entry-file", str(private))
        check((out.returncode, "check these" in out.stdout), (0, True), "a review item is listed and the save goes on")

        # The issue half fails: the draft stays, and --resume finishes it.
        gh_state(reset=True, fail=["issue create"])
        out = run(*base, "--title", "Create fails")
        draft = feedback_dir / "box-a7" / f"{fb.now()[:10]}-create-fails.md"
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, "NOT SAVED:" in out.stdout, meta["status"], "issue_url" in meta), (1, True, "draft", False),
              "issue creation fails: NOT SAVED, the draft is kept")
        gh_state(fail=[])
        out = run("save", "--resume", str(draft))
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, meta["status"], meta["issue_number"], len(gh_state()["issues"])), (0, "pending", "1", 1),
              "--resume finishes the draft")
        check((run("save", "--resume", str(draft)).returncode, len(gh_state()["issues"])), (0, 1), "--resume on a saved entry only checks it")
        # gh answered nothing although the issue exists: --resume links it and creates no second one.
        gh_state(reset=True, mute_create=True)
        out = run(*base, "--title", "Lost answer")
        draft = feedback_dir / "box-a7" / f"{fb.now()[:10]}-lost-answer.md"
        check((out.returncode, "NOT SAVED:" in out.stdout, fb.parse_entry(draft)[0]["status"]), (1, True, "draft"), "a lost answer: NOT SAVED")
        gh_state(mute_create=False)
        out = run("save", "--resume", str(draft))
        check((out.returncode, len(gh_state()["issues"]), fb.parse_entry(draft)[0]["issue_number"]), (0, 1, "1"),
              "--resume finds the issue by its id")
        # The read-back fails: not saved until it can be confirmed.
        gh_state(reset=True, fail=["issue view"])
        out = run(*base, "--title", "Unconfirmed")
        draft = feedback_dir / "box-a7" / f"{fb.now()[:10]}-unconfirmed.md"
        check((out.returncode, "NOT SAVED:" in out.stdout, "could not be confirmed" in out.stdout), (1, True, True), "no confirmation: NOT SAVED")
        gh_state(fail=[])
        check(run("save", "--resume", str(draft)).returncode, 0, "confirmed on the next try")

        # A repository that is not private: refused before anything is created, until the user's OK.
        for seen, change in (("public", {"visibility": "PUBLIC"}), ("internal", {"visibility": "INTERNAL"}),
                             ("unknown", {"fail": ["repo view"]})):
            gh_state(reset=True, **change)
            out = run(*base, "--title", f"Waits when {seen}")
            draft = feedback_dir / "box-a7" / f"{fb.now()[:10]}-waits-when-{seen}.md"
            check((out.returncode, "NOT SAVED: waiting" in out.stdout, calls("issue create"), fb.parse_entry(draft)[0]["status"]),
                  (3, True, [], "draft"), f"{seen} repository without --public-ok: refused before the create, draft kept")
            check((run("save", "--resume", str(draft)).returncode, calls("issue create")), (3, []), f"{seen}: still waiting on --resume")
            gh_state(fail=[])
            reworded = tmp / "reworded.md"
            reworded.write_text("## What happened\n\nA shorter text the user asked for.\n")
            out = run("save", "--resume", str(draft), "--title", f"Reworded when {seen}", "--body-file", str(reworded), "--public-ok")
            meta, kept, body = fb.parse_entry(draft)
            filed = gh_state()["issues"][-1]
            check((out.returncode, len(calls("issue create")), meta["status"], meta["title"], filed["title"]),
                  (0, 1, "pending", f"Reworded when {seen}", f"Reworded when {seen}"), f"{seen}: --public-ok posts, with the new wording")
            check(("A shorter text" in filed["body"], "A shorter text" in body, "Nested items stay" in filed["body"], home_path in kept),
                  (True, True, False, True), f"{seen}: the new text is in the issue and the entry, the private text is kept")

        # gh missing or logged out: the issue half fails, the draft stays.
        gh_state(reset=True)
        out = run(*base, "--title", "No gh at all", ATLAS_COMPOUND_GH=str(tmp / "no-such-gh"))
        draft = feedback_dir / "box-a7" / f"{fb.now()[:10]}-no-gh-at-all.md"
        check((out.returncode, "NOT SAVED:" in out.stdout, "not installed" in out.stdout, fb.parse_entry(draft)[0]["status"]),
              (1, True, True, "draft"), "gh missing: NOT SAVED, draft kept")
        gh_state(reset=True, auth=False, fail=["repo view"])
        out = run(*base, "--title", "Logged out")
        check((out.returncode, "not logged in" in out.stdout, calls("issue create")), (1, True, []), "gh logged out: NOT SAVED")

        # The local half fails: gh is never called.
        if os.geteuid() != 0:
            gh_state(reset=True)
            locked = market / "plugins/beta"
            shutil.rmtree(locked / ".local")
            locked.chmod(0o555)
            out = run("save", "--plugin", "beta", "--title", "No room", "--body-file", str(issue), "--entry-file", str(private))
            locked.chmod(0o755)
            check((out.returncode, "NOT SAVED:" in out.stdout, (locked / ".local").exists(), calls()), (1, True, False, []),
                  "the entry cannot be written: NOT SAVED and gh was never called")

        # Targets: unknown plugin, an installed copy, a repository without GitHub, a plain folder, the repository itself.
        gh_state(reset=True)
        cache = home / ".claude/plugins/cache/shop/zeta"
        (cache / ".claude-plugin").mkdir(parents=True)
        (cache / ".claude-plugin/plugin.json").write_text('{"name": "zeta"}')
        git(cache, "init", "-q", "-b", "main")
        files = lambda: {k: v for k, v in tree(tmp).items() if k not in ("gh-state.json", "atlas.env", "odd.md")}
        before = files()
        out = run("save", "--plugin", "nope", "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
        check((out.returncode, "ATLAS_COMPOUND_REPO" in out.stdout, "/atlas-compound:setup" in out.stdout), (2, True, True),
              "no configured source: says which line is missing")
        config("box-a7", f"ATLAS_COMPOUND_REPO={cache}")
        for args in (("--plugin", "zeta"), ("--repo", str(cache))):
            out = run("save", *args, "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
            check((out.returncode, "installed copy" in out.stdout), (2, True), f"never writes under a plugin cache ({args[0]})")
        out = run("save", "--repo", str(tmp / "clients"), "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
        check((out.returncode, "not a git checkout" in out.stdout), (2, True), "a plain folder is no target")
        config()
        for text, label in (("---\nstatus: pending\n---\n## Observation\nx\n", "frontmatter"), ("# Title\n\nno sections\n", "no observation")):
            (tmp / "odd.md").write_text(text)
            out = run("save", "--plugin", "alpha", "--title", "X", "--body-file", str(issue), "--entry-file", str(tmp / "odd.md"))
            check(out.returncode, 2, f"the private entry is refused: {label}")
        out = run(*base, "--title", "X", ATLAS_CONFIG=str(tmp / "clients"))
        check((out.returncode, "CONFIG NOT READABLE" in out.stdout), (2, True), "a config that cannot be read stops the save")
        check((files() == before, calls()), (True, []), "none of those wrote a file or called gh")
        out = run("save", "--repo", str(plain), "--title", "No remote here", "--body-file", str(issue), "--entry-file", str(private))
        draft = plain / ".local/feedback/box-a7" / f"{fb.now()[:10]}-no-remote-here.md"
        check((out.returncode, "NOT SAVED:" in out.stdout, fb.parse_entry(draft)[0]["status"], calls()), (1, True, "draft", []),
              "no GitHub remote: NOT SAVED, draft kept, gh never called")
        check(".local/" in (plain / ".git/info/exclude").read_text().splitlines(), True, "and git never offers the draft for a commit")
        out = run("save", "--repo", str(market / "plugins"), "--title", "About the repository", "--body-file", str(issue),
                  "--entry-file", str(private))
        own = market / ".local/feedback/box-a7" / f"{fb.now()[:10]}-about-the-repository.md"
        check((out.returncode, fb.parse_entry(own)[0].get("plugin"), fb.parse_entry(own)[0]["status"]), (0, None, "pending"),
              "feedback about no plugin goes to the repository's root")

        # --- mark -----------------------------------------------------------------------------
        applied = feedback_dir / "box-a7" / f"{fb.now()[:10]}-sorting-drops-nested-items.md"
        pr = f"https://github.com/{slug}/pull/7"
        check(run("mark", str(applied), "--applied", "--pr", "https://github.com/other/place/pull/7").returncode, 1, "mark: a pull request of another repository")
        check(run("mark", str(applied), "--applied", "--pr", "not-a-link").returncode, 2, "mark: not a pull request address")
        check(run("mark", str(applied), "--applied").returncode, 2, "mark: --applied needs --pr")
        check(run("mark", str(applied)).returncode, 2, "mark: one of the two")
        out = run("mark", str(applied), "--applied", "--pr", pr)
        meta, kept, body = fb.parse_entry(applied)
        check((out.returncode, meta["status"], meta["pr"], meta["applied"][-1], home_path in kept, "Nested items" in body),
              (0, "applied", pr, "Z", True, True), "mark --applied --pr: status, link, time; the text is untouched")
        check(run("mark", str(applied), "--dismissed", "--reason", "x").returncode, 1, "mark: an applied entry is not dismissed")
        waiting = feedback_dir / "box-a7" / f"{fb.now()[:10]}-no-gh-at-all.md"
        check(run("mark", str(waiting), "--applied", "--pr", pr).returncode, 1, "mark: a draft has no issue to apply")
        check(run("mark", str(waiting), "--dismissed").returncode, 2, "mark: --dismissed needs --reason")
        out = run("mark", str(waiting), "--dismissed", "--reason", "not a problem\nafter all")
        meta, _, _ = fb.parse_entry(waiting)
        check((out.returncode, meta["status"], meta["reason"]), (0, "dismissed", "not a problem after all"), "mark --dismissed --reason")
        legacy = market / "plugins/alpha/.claude/learnings/feedback"
        legacy.mkdir(parents=True)
        (legacy / "2025-01-01-old.md").write_text('---\ndate: "2025-01-01 10:00:00"\nstatus: pending\n---\n\n# An old one\n')
        (legacy / "2025-01-02-done.md").write_text("---\nstatus: applied\n---\n\n# A done one\n")
        old = (legacy / "2025-01-01-old.md").read_text()
        out = run("mark", str(legacy / "2025-01-01-old.md"), "--dismissed", "--reason", "x")
        check((out.returncode, "read-only" in out.stderr, (legacy / "2025-01-01-old.md").read_text() == old), (2, True, True),
              "mark: a legacy entry is read-only")

        # --- two machines: one tree copied over the other -------------------------------------
        other = tmp / "elsewhere" / "market"
        shutil.copytree(market, other, ignore=shutil.ignore_patterns(".local"))
        cfg.write_text(f"ATLAS_MACHINE=laptop\nATLAS_COMPOUND_REPO={other}\n")
        gh_state(reset=True)
        out = run(*base, "--title", "Sorting drops nested items")
        check(out.returncode, 0, "the same problem, the same day, on a second machine")
        config()
        theirs, mine = other / "plugins/alpha/.local", market / "plugins/alpha/.local"
        arriving = {p.relative_to(theirs) for p in theirs.rglob("*") if p.is_file()}
        check((len(arriving), [p for p in arriving if (mine / p).exists()]), (1, []), "no file of the second machine collides")
        before = tree(mine)
        shutil.copytree(theirs, mine, dirs_exist_ok=True)
        check({k: v for k, v in tree(mine).items() if k in before} == before, True, "the copy overwrote nothing")
        check(run("mark", str(mine / "feedback/laptop" / applied.name), "--dismissed", "--reason", "x").returncode, 1,
              "another machine's entry is not changed here")
        check(run("save", "--resume", str(mine / "feedback/laptop" / applied.name)).returncode, 2, "nor finished here")

        # --- list -----------------------------------------------------------------------------
        state = gh_state(reset=True)
        ids = {e["title"]: e for e in json.loads(run("list", "--json").stdout)["repos"][0]["entries"]}
        state["issues"] = [
            {"number": 4, "title": "Filed elsewhere", "state": "OPEN", "url": f"https://github.com/{slug}/issues/4", "repo": slug,
             "body": f"text\n\n<!-- {fb.MARKER}: 0a1b2c3d -->\n"},
            {"number": 5, "title": "Closed elsewhere", "state": "CLOSED", "url": f"https://github.com/{slug}/issues/5", "repo": slug,
             "body": f"text\n\n<!-- {fb.MARKER}: 1a2b3c4d -->\n"},
            {"number": 6, "title": "Create fails", "state": "CLOSED", "url": f"https://github.com/{slug}/issues/6", "repo": slug,
             "body": f"text\n\n<!-- {fb.MARKER}: {ids['Create fails']['id']} -->\n"},
            {"number": 7, "title": "No marker", "state": "OPEN", "url": f"https://github.com/{slug}/issues/7", "repo": slug, "body": "plain"}]
        store.write_text(json.dumps(state))
        before = tree(tmp)
        out = run("list", "--json", cwd=plain)
        data = json.loads(out.stdout)
        repo = data["repos"][0]
        by_status = lambda status: sorted(e["title"] for e in repo["entries"] if e["status"] == status)
        check((out.returncode, data["machine"], [r["github"] for r in data["repos"]]), (0, "box-a7", [slug, None]), "list: every configured checkout")
        check(by_status("applied"), ["Sorting drops nested items"], "list: applied")
        check(by_status("dismissed"), ["No gh at all"], "list: dismissed")
        check(by_status("draft"), ["Logged out"], "list: drafts never saved")
        check(len(by_status("pending")), 8, "list: pending, from both machines")
        check(sorted({e["machine"] for e in repo["entries"]}), ["box-a7", "laptop"], "list: both machines' folders")
        check([(i["number"], i["id"]) for i in repo["issue_only"]], [(4, "0a1b2c3d")], "list: an open marked issue without an entry here")
        check([e["issue_state"] for e in repo["entries"] if e["title"] == "Create fails"], ["closed"], "list: a pending entry whose issue is closed")
        check(sorted((Path(e["path"]).name, e["status"]) for e in repo["legacy"]),
              [("2025-01-01-old.md", "pending"), ("2025-01-02-done.md", "applied")], "list: legacy entries, read-only")
        check([e["status"] for e in data["repos"][1]["entries"]], ["draft"], "list: the repository without GitHub")
        text = run("list").stdout
        for part in ("## example-owner/market", "| applied | alpha | #1 | Sorting drops nested items | box-a7 |", "| pending, issue closed |",
                     "| issue without an entry here | | #4 | Filed elsewhere |", "8 pending, 1 applied, 1 dismissed, 1 draft(s) never saved, "
                     "1 open issue(s) without an entry here, 2 legacy (1 pending).", "No GitHub remote named origin"):
            check(part in text, True, f"list prints: {part[:50]}")
        gh_state(fail=["issue list"])
        out = run("list")
        check((out.returncode, "GitHub could not be reached" in out.stdout, "8 pending" in out.stdout), (0, True, True),
              "list: GitHub out of reach is said, not failed on")
        lonely = tmp / "lonely"
        lonely.mkdir()
        git(lonely, "init", "-q", "-b", "main")
        out = run("list", "--json", cwd=lonely)
        last = json.loads(out.stdout)["repos"][-1]
        check((last["path"], last["configured"], (lonely / ".local").exists(), (lonely / ".git/info/exclude").read_text().count(".local")),
              (str(lonely), False, False, 0), "list: the current repository too, and it writes nothing there")
        after = tree(tmp)
        check({k: v for k, v in after.items() if k != "gh-state.json"} == {k: v for k, v in before.items() if k != "gh-state.json"},
              True, "list is read-only")

        # --- check: what setup reads ----------------------------------------------------------
        (home / ".claude/plugins").mkdir(parents=True, exist_ok=True)
        (home / ".claude/plugins/known_marketplaces.json").write_text(json.dumps({
            "local-one": {"source": {"source": "directory", "path": str(lonely)}, "installLocation": str(home / "x")},
            "remote-one": {"source": {"source": "github", "repo": "o/r"}, "installLocation": str(home / "y")}}))
        side = tmp / "market-side"
        git(market, "worktree", "add", "-q", "-b", "side", str(side))
        gh_state(reset=True, visibility="PUBLIC")
        plain = run("check", cwd=lonely).stdout
        check(("candidates" in plain, str(lonely) in plain, f"- {market}\n  plugins: alpha, beta" in plain), (False, False, True),
              "check without --candidates: the configured checkouts and nothing else")
        out = run("check", "--candidates", str(side), cwd=tmp)
        text = out.stdout
        for part in ("gh: installed and logged in", "machine: box-a7 (ATLAS_MACHINE)", f"- {market}\n  plugins: alpha, beta",
                     f"GitHub: {slug}, public (feedback shows the text and waits", f"- {lonely} (a local marketplace your Claude Code knows)",
                     f"a linked worktree of {market}", "not ignored yet", "the default, not pinned"):
            check(part in text, True, f"check prints: {part[:48]}")
        check((out.returncode, str(home / "y") in text, (lonely / ".git/info/exclude").read_text().count(".local")), (0, False, 0),
              "check: read-only, and a marketplace that is not a folder is no candidate")
        data = tmp / "data"
        config("box-a7", f"ATLAS_COMPOUND_REPO={lonely}", f"ATLAS_COMPOUND_DATA={data}")
        out = run("check", "--prepare", cwd=tmp)
        check((".local/: now ignored" in out.stdout, ".local/" in (lonely / ".git/info/exclude").read_text().splitlines(),
               f"data folder: {data} (ATLAS_COMPOUND_DATA, ready)" in out.stdout, data.is_dir()), (True, True, True, True),
              "check --prepare: the ignore line and the data folder are made")
        for name in ("fresh", "there"):
            inside = lonely / name
            if name == "there":
                inside.mkdir()
            config("box-a7", f"ATLAS_COMPOUND_DATA={inside}")
            out = run("check", "--prepare", cwd=tmp)
            check(("git does not ignore it" in out.stdout, "ready" in out.stdout), (True, False),
                  f"check --prepare: a data folder that git would offer for a commit is refused ({name})")
        config()
        gh_state(reset=True, auth=False)
        check("installed, not logged in" in run("check", cwd=tmp).stdout, True, "check: gh logged out")
        check("gh: not installed" in run("check", cwd=tmp, ATLAS_COMPOUND_GH=str(tmp / "no-such-gh")).stdout, True, "check: gh missing")
        os.chdir(tmp)
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
