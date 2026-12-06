"""Checks for feedback.py: `uv run --no-project --no-config --python 3.13 --quiet python -I selftest.py`.

Everything runs in a throwaway folder: a throwaway config, invented checkouts, an invented user,
a fake `gh` that records its arguments and can be told to fail, lag or answer wrongly, a `git`
that records the arguments of a push before the real git runs it, and an `ssh` that hands a
push to `git@github.com:<owner>/<name>.git` to a local bare repository. The real config, the
real checkouts and the network are never touched.
"""
import contextlib
import io
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import feedback as fb
from feedback import cc

TOOL = str(Path(fb.__file__))
# Who and where this test really runs, read before main() swaps in an invented user: the privacy
# checks put these in every text that leaves and assert that none of it is printed back.
RUN_USER = os.environ.get("USER") or os.environ.get("LOGNAME") or Path.home().name
RUN_HOST = socket.gethostname().split(".")[0]
RUN_HOME = str(Path.home())
checks = 0

FAKE_GH = r'''
import fcntl, json, os, sys, time
from pathlib import Path
store = Path(os.environ["FAKE_GH_STATE"])
args = sys.argv[1:]
command = " ".join(args[:2])
if command in ("issue create", "pr create") and os.environ.get("FAKE_GH_SLOW"):
    time.sleep(float(os.environ["FAKE_GH_SLOW"]))
lock = open(str(store) + ".lock", "w")
fcntl.flock(lock, fcntl.LOCK_EX)
state = json.loads(store.read_text())
state["calls"].append(args)
def done(code, out="", err=""):
    store.write_text(json.dumps(state))
    sys.stdout.write(out)
    sys.stderr.write(err)
    sys.exit(code)
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
if command in state["fail"]:
    done(1, err=f"fake gh: {command} failed\n")
if command == "auth status":
    fine = state["auth"] and opt("-h") == "github.com" and os.environ.get("GH_HOST") == "github.com"
    done(0 if fine else 1, err="" if fine else "You are not logged into any GitHub hosts.\n")
if command == "api user":
    done(0, state.get("login", "tester-gh") + "\n")
if command == "repo view":
    answer = json.dumps({"visibility": state["visibility"], "defaultBranchRef": {"name": "main"}})
    if os.environ.get("CLICOLOR_FORCE") or os.environ.get("GH_FORCE_TTY"):  # as gh does: color despite NO_COLOR
        answer = "\x1b[1;38m" + answer + "\x1b[m"
    done(0, answer)
slug = opt("-R") or "example-owner/market"  # like gh: without -R, the repository of the folder it runs in
if command == "issue create":
    number = len(state["issues"]) + 1
    url = f"https://github.com/{slug}/issues/{number}"
    state["issues"].append({"number": number, "title": opt("--title"), "body": Path(opt("--body-file")).read_text(),
                            "state": "OPEN", "url": url, "repo": slug, "author": {"login": state.get("login", "tester-gh")}})
    done(0, "" if state["mute_create"] else (state.get("answer") or url) + "\n")
if command == "issue view":
    for issue in state["issues"]:
        if str(issue["number"]) == args[2] and issue["repo"] == slug:
            done(0, json.dumps(dict(issue, body=state.get("view_body") or issue["body"])))
    done(1, err="GraphQL: Could not resolve to an issue or pull request\n")
if command == "issue list":
    found = [i for i in reversed(state["issues"]) if i["repo"] == slug]  # newest first, as gh lists them
    if opt("--search") is not None:  # the search index: it knows a word of the body, and may run behind
        word = opt("--search").split(" in:body")[0]
        found = [i for i in found if word in i["body"] and i["number"] not in state.get("lag", [])]
    if opt("--state", "open") == "open":
        found = [i for i in found if i["state"] == "OPEN"]
    limit = int(opt("--limit", "30"))
    if state.get("flood") and found:
        found = [dict(found[0], number=1000 + n) for n in range(limit)]
    done(0, json.dumps(found[:limit]))
if command == "issue edit":
    for issue in state["issues"]:
        if str(issue["number"]) == args[2] and issue["repo"] == slug:
            issue.update({k: v for k, v in (("body", opt("--body-file") and Path(opt("--body-file")).read_text()),
                                            ("title", opt("--title"))) if v is not None})
            done(0, issue["url"] + "\n")
    done(1, err="GraphQL: Could not resolve to an issue or pull request\n")
if command == "pr create":
    number = 100 + len(state["prs"])
    url = f"https://github.com/{slug}/pull/{number}"
    state["prs"].append({"number": number, "repo": slug, "url": url, "title": opt("--title"), "base": opt("--base"),
                         "head": opt("--head"), "body": Path(opt("--body-file")).read_text(), "closingIssuesReferences": [],
                         "author": {"login": state.get("login", "tester-gh")}, "isCrossRepository": False, "state": "OPEN"})
    done(0, url + "\n")
if command == "pr view":
    for pr in state.get("prs", []):
        if str(pr["number"]) == args[2] and pr["repo"] == slug:
            done(0, json.dumps(pr))
    done(1, err="GraphQL: Could not resolve to a PullRequest\n")
done(2, err="fake gh: unknown command\n")
'''

# A `git` that records the arguments of a push, then lets the real git run it (or fails it).
FAKE_GIT = '''#!/bin/sh
for word in "$@"; do
  if [ "$word" = "push" ]; then
    printf '%s\\n' "$*" >> "$FAKE_GIT_LOG"
    if [ -n "$FAKE_GIT_FAIL" ]; then echo "fatal: unable to access 'https://someone:s3cr3t@github.com/x/y.git/'" >&2; exit 1; fi
    break
  fi
done
exec "{git}" "$@"
'''

# `ssh -G [-p port] -- [user@]<host>`: the configuration of a host, as a test sets it in FAKE_SSH_G
# ("[user@]alias=hostname[=keyalias] ...", a pair with the user winning over one without, as a
# `Match user` rule would); any other host is its own HostName, as with no configuration at all.
FAKE_SSH_G = '''#!/bin/sh
[ "$1" = "-G" ] || exit 255
shift
port=22
if [ "$1" = "-p" ]; then port=$2; shift 2; fi
[ "$1" = "--" ] || exit 255
target=$2 host=${2#*@}
name=$host alias= exact=
for pair in $FAKE_SSH_G; do
  value=
  case "$pair" in "$target="*) value=${pair#*=}; exact=1 ;; "$host="*) [ -n "$exact" ] || value=${pair#*=} ;; esac
  if [ -n "$value" ]; then name=$value alias=; case "$name" in *=*) alias=${name#*=}; name=${name%%=*} ;; esac; fi
done
printf 'user git\\nhostname %s\\nport %s\\n' "$name" "$port"
[ -z "$alias" ] || printf 'hostkeyalias %s\\n' "$alias"
'''

# An `ssh` for github.com that serves the repository it is asked for from a local folder.
FAKE_SSH = '''
import os, shlex, subprocess, sys
from pathlib import Path
verb, where = shlex.split(sys.argv[-1])
for name in [n for n in os.environ if n.startswith("GIT_") and n != "GIT_PROTOCOL"]:
    del os.environ[name]
sys.exit(subprocess.call(["git", verb.replace("git-", "", 1), str(Path(os.environ["FAKE_SSH_ROOT"]) / where.strip("/"))]))
'''


def check(actual, expected, label):
    global checks
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
    checks += 1


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True, env=cc.git_env())
    out = subprocess.run(["git", "-C", str(folder), "rev-parse", "--verify", "-q", "HEAD"], capture_output=True, text=True,
                         env=cc.git_env())
    return out.stdout.strip()


def tree(folder):
    """Every file and folder under a folder, files with their content, git's own data aside but
    for its exclude file: to prove a command wrote nothing, made no folder and added no rule."""
    found = {}
    for p in sorted(folder.rglob("*")):
        parts = p.relative_to(folder).parts
        if ".git" not in parts or parts[-2:] == ("info", "exclude"):
            found[str(p.relative_to(folder))] = p.read_bytes() if p.is_file() else None
    return found


def main():
    for name in [n for n in os.environ if n.startswith("ATLAS_") or n in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME", "GH_HOST", "GH_REPO")]:
        del os.environ[name]
    os.environ.update(cc.git_env())  # the children too: no variable of a caller's repository reaches a git here
    for name in cc.GIT_PLACE:
        os.environ.pop(name, None)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        home = tmp / "home"
        home.mkdir()
        cfg, store = tmp / "atlas.env", tmp / "gh-state.json"
        (tmp / "fake_gh.py").write_text(FAKE_GH)
        fake = tmp / "gh"
        fake.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{tmp}/fake_gh.py" "$@"\n')
        fake.chmod(0o755)
        shim, pushes = tmp / "bin", tmp / "git-push.log"
        shim.mkdir()
        (shim / "git").write_text(FAKE_GIT.format(git=shutil.which("git")))
        (shim / "git").chmod(0o755)
        remotes = tmp / "remotes"
        (tmp / "fake_ssh.py").write_text(FAKE_SSH)
        # The `ssh` on the PATH of every process here: `ssh -G` as the tool asks it, never the real
        # ssh configuration, and git's transport, which serves github.com from local folders. Git
        # finds it as it finds ssh with no ssh command configured, the only way the push goes.
        (tmp / "sshbin").mkdir()
        (tmp / "sshbin" / "ssh").write_text(FAKE_SSH_G.replace('[ "$1" = "-G" ] || exit 255',
                                                               f'[ "$1" = "-G" ] || exec "{sys.executable}" -I "{tmp}/fake_ssh.py" "$@"'))
        (tmp / "sshbin" / "ssh").chmod(0o755)
        os.environ["PATH"] = f"{tmp / 'sshbin'}{os.pathsep}{os.environ['PATH']}"
        gitconfig = tmp / "gitconfig"
        gitconfig.write_text("[user]\n\tname = Robin Quill\n\temail = robin@example.invalid\n")
        os.environ.update(ATLAS_CONFIG=str(cfg), ATLAS_COMPOUND_GH=str(fake), FAKE_GH_STATE=str(store), HOME=str(home),
                          USER="tester", LOGNAME="tester", GIT_CONFIG_GLOBAL=str(gitconfig),
                          GIT_CONFIG_NOSYSTEM="1", XDG_STATE_HOME=str(tmp / "state"), FAKE_GIT_LOG=str(pushes),
                          FAKE_SSH_ROOT=str(remotes))
        socket.gethostname = lambda: "quiet-harbor-7.lan"

        def gh_state(**changes):
            state = {"calls": [], "issues": [], "fail": [], "auth": True, "visibility": "PRIVATE", "mute_create": False,
                     "login": "tester-gh", "prs": []}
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

        def entry_of(title, folder=None):
            """The entry with a title, wherever its id put it."""
            found = [p for p in sorted((folder or feedback_dir / "box-a7").glob("*.md")) if fb.parse_entry(p)[0].get("title") == title]
            check(len(found), 1, f"one entry is titled {title!r}")
            return found[0]

        # Invented checkouts: a marketplace on GitHub, a repository with no remote, a plain folder.
        market = tmp / "market"
        for plugin in ("alpha", "beta"):
            (market / f"plugins/{plugin}/skills/tidy").mkdir(parents=True)
        (market / ".claude-plugin").mkdir()
        (market / ".claude-plugin/marketplace.json").write_text(json.dumps({"name": "m", "plugins": [
            {"name": "alpha", "source": "./plugins/alpha"}, {"name": "beta", "source": "./plugins/beta"}]}))
        (market / ".gitignore").write_text(".local/\n")
        (market / "plugins/alpha/skills/tidy/SKILL.md").write_text("Sort the list.\n")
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
        today = fb.now()[:10]
        home_path = "/" + "Users" + "/someone/notes"
        issue, private = tmp / "issue.md", tmp / "private.md"
        issue.write_text("## What happened\n\nThe skill sorted the list and dropped the nested items.\n\n"
                         "## What I expected\n\nNested items stay under their parent.\n\n## Where\n\n"
                         "Plugin `alpha`, skill `tidy`. Category: missing-check.\n")
        private.write_text(f"# Sorting drops nested items\n\n## Observation\n\n> it ate my sub-items in {home_path}/list.md\n\n"
                           f"## Session\n\n- Agent: Claude Code\n- Working folder: {tmp}/clients/zenith\n- Git SHA: abc1234\n"
                           "- Session id: not known\n\n## Analysis\n\nThe step says sort and says nothing about nesting.\n")
        base = ("save", "--plugin", "alpha", "--body-file", str(issue), "--entry-file", str(private))
        private_root = tmp / "state/atlas/compound/repos"
        feedback_dir = market / ".compound/.local/alpha/feedback"
        fallback = lambda root: private_root / f"{root.name}-{hashlib.sha256(os.fsencode(root.resolve())).hexdigest()[:8]}"

        def named(call):
            """A gh call says where it goes: the repository, or the host for the two that have none."""
            kind = " ".join(call[:2])
            if kind in ("issue create", "issue view", "issue list", "pr view", "pr create"):
                return "-R" in call and call[call.index("-R") + 1] == slug
            if kind == "repo view":
                return call[2] == slug
            return call in (["auth", "status", "-h", "github.com"], ["api", "user", "-q", ".login"])

        # --- scrub: every rule that blocks, and a clean text ----------------------------------
        target = fb.resolve_target("alpha", None)

        def rules(text, **more):
            blocked, review = fb.scrub([(None, text)], more.pop("target", target), **more)
            return sorted({h.rule for h in blocked}), sorted({h.rule for h in review})

        check(rules(issue.read_text()), ([], []), "a clean issue text passes")
        for text, rule in [
                (f"see {home_path}", "home-path"), ("kept in ~/notes/list.md", "home-path"), ("under /home/dev/x", "home-path"),
                ("the list is in /users/jdoe/notes", "home-path"), ("it lives under /mnt/c" + home_path, "home-path"),
                ("found in /var/home/jdoe/notes", "home-path"), ("read $HOME/clients/list.md", "home-path"),
                ("read ${HOME}/clients/list.md", "home-path"), ("kept in ~jdoe/notes", "home-path"),
                ("written to /private/var/folders/ab/cdef123/T/tmp.x", "home-path"), ("copied from /Volumes/Backup/list.md", "home-path"),
                ("write to someone@corp-mail.io", "email"), ("token ghp_" + "a1B2" * 9, "secret"),
                ("github_pat_" + "a1B2_" * 6, "secret"), ("sk-" + "abcd1234" * 4, "secret"), ("xoxb-12345-67890-abcdef", "secret"),
                ("AKIA" + "ABCD1234" * 2, "secret"), ("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz", "secret"),
                ("Authorization: Bearer abcdefgh12345678", "secret"), ("API_TOKEN=abcd1234efgh", "secret"),
                ("api_key='abcd1234efgh'", "secret"), ("RUN=" + "a1b2c3d4" * 3, "secret"),
                ('config {"password": "hunter2hunter2"}', "secret"), ("password: s3cr3tValue99", "secret"),
                ('"apiKey": "AbCdEfGh12345678"', "secret"), ("key sk_live_" + "abcd1234" * 2, "secret"),
                ("token hf_" + "abcd1234" * 3, "secret"), ("token npm_" + "abcd1234" * 4, "secret"),
                ("token ya29." + "a0AfH6SM" * 3, "secret"), ("key SG." + "abcd1234" * 2 + "." + "abcd1234" * 3, "secret"),
                ("key ntn_" + "abcd1234" * 3, "secret"), ("token glpat-" + "abcd1234" * 3, "secret"),
                ("-----BEGIN OPENSSH PRIVATE KEY-----", "secret"), ("reached 10.1.2.3 fine", "ip"),
                ('config {"password": "hunterhunter"}', "secret"), ('{"api_key": "abcdefghijkl"}', "secret"), ('password = "hunter"', "secret"),
                ("secret=hunter", "secret"), ("password: hunter", "secret"), ("  - token: plainword", "secret"), ("set the token: 'plainword'", "secret"),
                ("the session_token: s3cr3tValue99 was in the log", "secret"), ('{"session_token": s3cr3tValue99}', "secret"),
                ('{"password": "123456"}', "secret"), ("pin_token: '0042'", "secret"), ('password = "${DB_PASSWORD}"', "secret"),
                ('"apiKey": "…"', "secret"),
                ("from fe80:0:0:0:1:2:3:4", "ip"), ("reached fe80::1ff:fe23:4567:890a", "ip"), ("bound to 2001:db8::1", "ip"),
                ("see https://intranet.corp-site.io/wiki", "url"), ("see www.corp-site.io", "url"),
                ("see //intranet.corp-site.io/wiki", "url"), ("see http://[half/open", "url"),
                ("open file:///var/x", "url"), ("https://someone:pw@github.com/a/b", "url"),
                ("see https://claude.com/share/abc123", "url"), ("mail support@anthropic.com", "email"),
                ("session 123e4567-e89b-12d3-a456-426614174000", "id"), ("commit " + "0123456789abcdef" * 2 + "01234567", "id"),
                ("in session_01ABCDEFGHJKMNPQ", "id"), ("it ran on box-a7 last night", "machine"),
                ("kept in logs-box-a7-2026.jsonl", "machine"),
                ("tester asked for this", "user"), ("as Robin said", "user"), ("robin  quill wrote it", "user"),
                ("signed Robin-Quill", "user"), ("thanks, RobinQuill", "user")]:
            check(rule in rules(text)[0], True, f"scrub blocks {rule}: {text[:28]}")
        for text in ["the key: understanding what the step means", "set ATLAS_COMPOUND_LOG=1 to log", "at 127.0.0.1 or version 2.1.337",
                     "it took 12:30:45 to run", "install react@18.2.0", "clone git@github.com:example-owner/market.git",
                     "mail user@example.com", "read https://docs.github.com/en/issues", f"see https://github.com/{slug}/issues/3",
                     "Co-Authored-By: Claude <noreply@anthropic.com>", "Generated with [Claude Code](https://claude.com/claude-code)",
                     "the user ran the tidy skill of the alpha plugin in the market repository",
                     # each widened rule has a neighbor that must stay clean
                     "the tool reads ~/.config/atlas/.env", "version 1.2.3.4 of the spec", "since v1.2.3.4 it fails",
                     "see src/users/model.py and skills/home/SKILL.md", "read https://docs.github.com/en/rest/users/users first",
                     "the route /api/users/42 returns one user", "see /docs/home/index.md in the repository",
                     "it took ~3/4 of the time", "set $HOME before you start", '{"key": "category", "sort": "created_at"}',
                     "the token: a short word that names a thing", "in Rust, f32::add and std::vec::Vec, and a::b",
                     '{"max_tokens": 1024, "token": null}', "password: ${DB_PASSWORD}", "api_key=<your key>", "token = get_token()",
                     '{"input_tokens": total}', "- Token: the id of the run", '"apiKey": … and TOKEN=…', '{"tokenizer": "bpe"}',
                     '{"password": 123456, "token": true, "secret": false}',
                     "the secretary: 'a colleague'",
                     "run scripts/check-style.sh and read README.md", "see docs.astral.sh/uv for the installer",
                     f"see github.com/{slug}/issues/3", "loopback is ::1"]:
            check(rules(text), ([], []), f"scrub passes: {text[:36]}")
        for text in ["as https://github.com/other-owner/thing/pull/2 shows", "clone git@github.com:other-owner/thing.git",
                     "see github.com/other-owner/thing", "see intranet.corp-site.io/wiki/page",
                     "read https://docs.github.com/en/issues?page=2"]:
            check(rules(text), ([], ["link"]), f"a link to look at twice is a review item: {text[:34]}")

        # A machine tag of digits only is a tag: configured, or recorded in the entry.
        config("48127")
        check(rules("recorded on host 48127")[0], ["machine"], "a configured tag of digits only blocks")
        check(rules("recorded on host 90210", entry_meta={"machine": "90210"})[0], ["machine"], "so does one the entry records")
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
        # Only the catalog of the repository the text goes to makes a name public.
        vault = tmp / "vault"
        (vault / "plugins/zenith").mkdir(parents=True)
        (vault / ".claude-plugin").mkdir()
        (vault / ".claude-plugin/marketplace.json").write_text(json.dumps({"name": "v", "plugins": [{"name": "zenith", "source": "./plugins/zenith"}]}))
        config("mac", f"ATLAS_COMPOUND_REPO={vault}")
        check(rules("seen while working for zenith"), ([], ["folder"]), "a plugin name of another checkout's catalog is not public here")
        # The machine tag: an identifier always blocks, a plain word only next to a host or in a path.
        config("box-a7")
        check(rules("it ran on box-a7")[0], ["machine"], "a tag that is clearly an identifier blocks")
        check(rules("reach quiet-harbor-7 first")[0], ["machine"], "so does the host name")
        config("harbor")
        check(rules("slower on harbor than elsewhere"), ([], ["machine"]), "a plain-word tag in prose is a review item")
        for text in ["ssh harbor and run it", "open harbor.local", "copied from dev@harbor", "rsync harbor:/data here"]:
            check(rules(text)[0], ["machine"], f"a plain-word tag next to a host blocks: {text}")
        config("laptop")
        check(rules("the laptop was slow that day"), ([], []), "an ordinary-word tag in prose is nothing")
        for text in ["ssh laptop and run it", "open laptop.local", "read feedback/laptop/list.md"]:
            check(rules(text)[0], ["machine"], f"an ordinary-word tag next to a host or in a path blocks: {text}")
        # What the entry records about another machine and its session counts like this machine's.
        config("box-a7")
        check(rules("it ran on tin-can-9"), ([], []), "another machine's tag is unknown without its entry")
        check(rules("it ran on tin-can-9", entry_meta={"machine": "tin-can-9"})[0], ["machine"], "the entry's machine tag blocks")
        check(rules("the run was kite-4471-blue", entry_text="- Session id: kite-4471-blue")[0], ["id"], "the entry's session id blocks")
        check(rules("the run id is not known", entry_text="- Session id: not known"), ([], []), "an entry without a session id adds nothing")
        # The user's name, however it is typed.
        gitconfig.write_text("[user]\n\tname = Zoë Quillén\n")
        for text in ["as Zoe said", "ask Quillen", "ZOË QUILLÉN wrote it", "Zoë said so"]:
            check(rules(text)[0], ["user"], f"the git name without or with its accents blocks: {text!r}")
        gitconfig.write_text("[user]\n\tname = Will Mark\n")
        check(rules("the skill will mark the entry as applied"), ([], ["user"]), "a name made of ordinary words is a review item in a sentence")
        check(rules("ask Will Mark about it")[0], ["user"], "and blocks in its own spelling")
        gitconfig.write_text("[user]\n\tname = Robin Quill\n\temail = robin@example.invalid\n")
        # The private word list: whole words, any case, always a block. A list that cannot be read stops the check.
        words = tmp / "words.txt"
        words.write_text("# clients\nAcme Rockets\nzeppelin\nZürich Bank\n")
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        for text in ["built for acme  rockets", "built for Acme-Rockets", "built for AcmeRockets", "built for Acme\nRockets last week",
                     "> a quote about Acme\n> Rockets", "an account at Zurich Bank", "the zep​pelin project", "the Zeppelin-prod setup"]:
            check(rules(text)[0], ["word"], f"the private list blocks: {text!r}")
        check(rules("a zeppelins fan, and an acme of rockets"), ([], []), "whole words only")
        check(rules(f"<!-- {fb.MARKER}: zeppelin -->\nfine"), (["word"], []), "a word inside a marker-shaped comment is still seen: it is sent")
        check(run("scrub", str(issue)).returncode, 0, "cli scrub: clean")
        dirty = tmp / "dirty.md"
        dirty.write_text(f"first line\nit lives in {home_path}\nfor zeppelin\n")
        out = run("scrub", str(dirty))
        check((out.returncode, "line 2" in out.stdout, "line 3" in out.stdout, "home-path" in out.stdout), (1, True, True, True),
              "cli scrub: exit 1 with line and rule")
        check((home_path in out.stdout + out.stderr, "zeppelin" in out.stdout.lower() + out.stderr.lower()), (False, False),
              "cli scrub: a blocked finding is named by its line and rule, never by the text it found")
        # More secret shapes, each with a neighbor that must stay clean.
        for text, rule in [("aws_secret_access_key = wJalrXUtnFEMI", "secret"), ("[default]\naws_secret_access_key=abc123", "secret"),
                           ("run it with --password hunter2", "secret"), ("--db-token=plainword", "secret"),
                           ("curl -u demo:blue https://api.example.com", "secret"), ("curl -su 'demo:blue marble' x", "secret"),
                           ("curl --user demo:blue x", "secret"), ("mail jürgen@bäckerei.de", "email"), ("write to zoë@corp-mail.io", "email"),
                           ("see C:\\Users\\jdoe\\notes", "home-path"), ('{"path": "C:\\\\Users\\\\jdoe\\\\notes"}', "home-path"),
                           ("see C:/Users/jdoe/notes", "home-path"), ("-----BEGIN PGP PRIVATE KEY BLOCK-----", "secret"),
                           ("-----BEGIN PGP PUBLIC KEY BLOCK-----", "secret"), ("-----BEGIN PGP MESSAGE-----", "secret"),
                           # a user part of any kind: a password alone, a name alone, an empty one
                           ("read https://:pebble!@docs.github.com/guide", "url"), ("see https://:pw@example.com/x", "url"),
                           ("clone https://deploy@github.com/example-owner/market", "url"), ("see https://@docs.github.com/x", "url"),
                           # a password a shell line carries in other shapes
                           ("export DB_PASS=hunter2secret", "secret"), ("export DB_PASS=hunt", "secret"), ("db-pass: hunter2x", "secret"),
                           ("MYSQL_PWD=hunter2 mysql", "secret"), ("mysql -u root -phunter2 mydb", "secret"), ("mysql -phunter2secret mydb", "secret"),
                           ("sshpass -p hunter2 ssh box", "secret"), ("sshpass -phunter2 ssh box", "secret"), ("docker login -u bob -p hunter2", "secret"),
                           ("podman login -p hunter2 quay.io", "secret"), ("Cookie: sessionid=abcd1234efgh5678ijkl", "secret"),
                           ("Set-Cookie: sid=abc123; Path=/", "secret"), ("passphrase: correct horse battery staple", "secret"),
                           ("- passphrase: tr0ub4dor", "secret")]:
            check(rule in rules(text)[0], True, f"scrub blocks {rule}: {text[:30]!r}")
        # A scheme longer than 64 characters still blocks the link, and a long line of dotted words scrubs in one pass.
        for text in ["see " + "a" * 70 + "://box-a7.internal/x", "see " + "x." * 40 + "https://box-a7.internal/x"]:
            check("url" in rules(text)[0], True, f"scrub blocks a link behind a long scheme: {text[:30]!r}")
        start = time.monotonic()
        rules("a." * 150_000)
        check(time.monotonic() - start < 5, True, "a 300 KB line of dotted words scrubs in under 5 s")
        for text in ["docker login --password-stdin -u demo", "sort -u list.txt", "git push -u origin main", "pass --token-file to it",
                     "aws_secret_access_key = ${AWS_SECRET}", "--password <your password>", "token = get_token(name)",
                     "see C:\\Program Files\\tool", "curl -u https://e.example.com",
                     "mysql -u root -p mydb", "mysql -P 3306 -h db", "sshpass -p $SSHPASS ssh box", "docker login -u demo -p $TOKEN",
                     "the bypass = true flag", "compass = north", "pwd = os.getcwd()", "self.pwd = path", "Cookie: <name>=<value>",
                     "the passphrase: a phrase you pick", "passphrase: ${PASSPHRASE}", "PASS=1"]:
            check(rules(text)[0], [], f"scrub passes: {text[:36]!r}")
        # Whatever a rule blocks, the output says where and which rule, and never the text (fuzzed).
        secrets_ = ["https://demo:blue-marble@example.invalid/item", "ghp_" + "Zq9x" * 9, "password: Kq8vW2mZ", f"{home_path}/clients.md",
                    "someone@corp-mail.io", "AKIA" + "QWER1234" * 2, "-----BEGIN RSA PRIVATE KEY-----", "aws_secret_access_key = Tq7Lp2Xn",
                    "zeppelin", "Acme Rockets", f"/home/{os.environ['USER']}/x", "reached 10.20.30.40 fine"]
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        for n, value in enumerate(secrets_):
            leaky = tmp / f"leaky-{n}.md"
            leaky.write_text(f"A first line.\nThe setting was {value} that day.\n")
            out = run("scrub", str(leaky), "--title", f"tidy: about {value}")
            core = re.sub(r"[^A-Za-z0-9]", "", value)[-6:]
            check((out.returncode, value in out.stdout + out.stderr, bool(core) and core in out.stdout + out.stderr, "line 2" in out.stdout,
                   "title" in out.stdout), (1, False, False, True, True), f"scrub output never repeats a blocked value ({n})")
        # Nor through a finding to check: a link around a blocked value is one, and while anything is
        # blocked no finding is printed with its text.
        tok = "ghp_" + "Rk4w" * 9
        for n, (line, canaries, listed) in enumerate([
                ("see https://example.com/?password=CANARYquerypw9 now", ["CANARYquerypw9", "querypw9"], False),
                ("see https://github.com/x/y?q=zeppelin now", ["zeppelin"], False),
                ("see https://github.com/acme/zeppelin-plan now", ["zeppelin"], False),
                (f"see https://github.com/o/r?t={tok} now", [tok, tok[-8:]], False),
                (f"see {home_path}/a.md and https://github.com/other-owner/kite-canary-77 too", [home_path, "kite-canary-77"], True)]):
            leaky = tmp / f"review-leak-{n}.md"
            leaky.write_text(f"A first line.\n{line}\n")
            out = run("scrub", str(leaky))
            seen = out.stdout + out.stderr
            check((out.returncode, [c for c in canaries if c.lower() in seen.lower()], "check these" in out.stdout,
                   "github.com" in seen), (1, [], listed, False), f"a finding to check never repeats a blocked value ({n})")
        config()
        # A title is one line for every line break Python knows: none of them writes a field of the entry.
        for brk in ("\u2028", "\u2029", "\x85", "\x0b", "\r"):
            out = run(*base, "--title", f"Sorting{brk}status: applied", "--dry-run")
            check((out.returncode, "on one line" in out.stdout), (2, True), f"save: a title with {brk!r} inside is refused")
        meta = {"id": "0badc0de", "status": "pending", "title": "x\u2028status: applied\u2029pr: https://github.com/a/b/pull/1\x85reason: y"}
        check(fb.parse_entry_text(fb.render_entry(meta, "p", "b"))[0], meta, "frontmatter: a line separator in a value stays in that value")
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={tmp}/missing.txt")
        out = run("scrub", str(issue))
        check((out.returncode, "NOT RUN" in out.stderr), (2, True), "a private list that cannot be read: exit 2")
        out = run(*base, "--title", "Sorting drops nested items")
        check((out.returncode, "NOT SAVED:" in out.stdout, feedback_dir.exists(), calls()), (2, True, False, []),
              "and save refuses without it")
        config()
        # Closing keywords: a pull request text closes its own issue once, a commit message closes nothing.
        closes = lambda text, numbers=(12,): sorted({h.rule for h in fb.scrub([(None, text)], target, closes=list(numbers))[0]})
        check(closes("Sort keeps nesting.\n\nCloses #12\n"), [], "exactly one closing line passes")
        check(closes("Sort keeps nesting (see #9).\n\nCloses #12\n"), [], "a plain reference passes")
        check(closes("Closes #12\nFixes #9\n"), ["closing"], "a closing keyword on another issue blocks")
        check(closes("This closes #12 for good.\n"), ["closing"], "the closing line stands alone")
        check(closes("Sort keeps nesting.\n"), ["closing"], "a missing closing line blocks")
        check(closes("Closes #12\n\nCloses #12\n"), ["closing"], "the closing line stands once")
        titled = lambda title, text: sorted({h.rule for h in fb.scrub([("title", title), (None, text)], target, closes=[12])[0]})
        check(titled("Closes #12", "Sort keeps nesting.\n"), ["closing"], "a closing keyword in the title alone blocks")
        check([str(h).split()[0] for h in fb.scrub([("title", "Closes #12"), (None, "Sort keeps nesting.\n\nCloses #12\n")], target, closes=[12])[0]
               if "in the title" in h.why], ["title"], "and the title is named as the place it may not stand")
        check(any("needs exactly one line" in h.why for h in fb.scrub([("title", "Closes #12"), (None, "Sort keeps nesting.\n")], target, closes=[12])[0]),
              True, "a title's closing line is not the body's: the body still needs its own")
        check(titled("tidy: closes #12", "Sort keeps nesting.\n\nCloses #12\n"), ["closing"], "a closing keyword in the title blocks with the body's line too")
        check(titled("tidy: keep nesting (see #12)", "Sort keeps nesting.\n\nCloses #12\n"), [], "a title with a plain reference and the line in the body passes")
        for text, where in (("Sort keeps nesting.\n\n```\nCloses #12\n```\n", "a fenced example"),
                            ("Sort keeps nesting.\n\n<!--\nCloses #12\n-->\n", "a comment"),
                            ("Sort keeps nesting.\n\n    Closes #12\n", "an indented code block")):
            check(closes(text), ["closing"], f"a closing line inside {where} does not count")
        check(closes("```\nan example\n```\n\nCloses #12\n"), [], "a closing line after a fenced example counts")
        check(closes("Keep nested items\n\nFixes #9\n", ()), ["closing"], "no closing keyword at all in a commit message")
        check(closes("Keep nested items (see #9)\n", ()), [], "a plain reference in a commit message passes")
        commits = tmp / "commits.txt"
        commits.write_text("Keep nested items\n\nResolves #9\n")
        check((run("scrub", str(commits), "--repo", str(market)).returncode, run("scrub", str(commits), "--repo", str(market), "--no-closing").returncode),
              (0, 1), "cli scrub --no-closing blocks a closing keyword")

        # --- save: both halves ----------------------------------------------------------------
        before = tree(market)
        out = run(*base, "--title", "Sorting drops nested items", "--dry-run")
        check((out.returncode, tree(market) == before, calls("issue create"), "private" in out.stdout),
              (0, True, [], True), "dry run: no file, no folder, no ignore rule, no issue, and the visibility is said")
        before = tree(plain)
        out = run("save", "--repo", str(plain), "--title", "Dry", "--body-file", str(issue), "--entry-file", str(private), "--dry-run")
        check((out.returncode, "no issue can be created there" in out.stdout, tree(plain) == before), (1, True, True),
              "dry run on a checkout without GitHub: said, and not a pass")
        gh_state(reset=True)
        out = run(*base, "--title", f"tidy fails in {home_path}")
        check((out.returncode, "NOT SAVED:" in out.stdout, "title" in out.stdout, feedback_dir.exists(), calls()), (1, True, True, False, []),
              "private text in the title alone blocks the save")
        pasted = tmp / "pasted.md"
        pasted.write_text(issue.read_text() + f"\n<!-- {fb.MARKER}: deadbeef -->\n<!-- {fb.MARKER}: not-an-id -->\n")
        out = run("save", "--plugin", "alpha", "--body-file", str(pasted), "--entry-file", str(private), "--title", "Sorting drops nested items",
                  "--category", "missing-check")
        check(out.returncode, 0, f"happy path: {out.stdout}{out.stderr}")
        entry = next(feedback_dir.glob("box-a7/*.md"))
        meta, kept, body = fb.parse_entry(entry)
        filed = gh_state()["issues"][0]
        check((meta["status"], meta["machine"], meta["plugin"], meta["repo"], meta["category"], meta["issue_number"]),
              ("pending", "box-a7", "alpha", slug, "missing-check", "1"), "the entry: status, machine, target, issue number")
        check((meta["issue_url"], len(meta["id"]), entry.stat().st_mode & 0o777, entry.name),
              (f"https://github.com/{slug}/issues/1", 8, 0o600, f"{today}-sorting-drops-nested-items-{meta['id']}.md"),
              "the entry: link, id, private file, and a name that ends in its id")
        check((re.findall(fb.MARKER + r"[^>]*", filed["body"]), "box-a7" in filed["body"], home_path in filed["body"], "sub-items" in filed["body"]),
              ([f"{fb.MARKER}: {meta['id']} --"], False, False, False),
              "the issue: one marker, the entry's (a pasted one is taken out), not the machine, nothing from the entry")
        check((home_path in kept, "Nested items stay" in body, fb.MARKER in body, filed["repo"]), (True, True, False, slug),
              "the entry keeps the private text and the issue text")
        check([c for c in calls() if not named(c)], [], "every gh call names the repository")
        check([" ".join(c[:2]) for c in calls()], ["repo view", "issue create", "issue view"], "gh: visibility, create, read back")
        check(sorted(p.name for p in entry.parent.iterdir() if p != entry), [".lock"], "nothing but the entry and the lock is left in the folder")
        out = run(*base, "--title", "Sorting drops nested items")
        check((out.returncode, len(list(feedback_dir.glob("*/*.md"))), len(calls("issue create"))), (2, 1, 1),
              "the same title on the same day is refused: no second entry, no second issue")
        # Two problems whose titles make the same file name words are two entries.
        for first, second in (("タイディが入れ子を落とす", "ソートが日付を壊す"),
                              ("tidy drops nested bullets when it sorts a long list", "tidy drops nested bullets when it sorts a long table")):
            check((run(*base, "--title", first).returncode, run(*base, "--title", second).returncode), (0, 0),
                  f"two titles with the same file name words are both saved: {second[:20]}")
        check(len(list(feedback_dir.glob("box-a7/*.md"))), 5, "five entries so far")

        # A blocked text creates neither half.
        gh_state(reset=True)
        bad = tmp / "bad.md"
        bad.write_text(issue.read_text() + f"\nSeen in {home_path}/list.md\n")
        out = run("save", "--plugin", "beta", "--title", "Second problem", "--body-file", str(bad), "--entry-file", str(private))
        check((out.returncode, "NOT SAVED:" in out.stdout, (market / ".compound/.local/beta").exists(), calls()),
              (1, True, False, []), "a blocked save: no entry, no issue, gh never called")
        # A word to review does not block, and is shown.
        soft = tmp / "soft.md"
        soft.write_text(issue.read_text() + "\nSeen while working for zenith.\n")
        out = run("save", "--plugin", "beta", "--title", "Review item", "--body-file", str(soft), "--entry-file", str(private))
        check((out.returncode, "check these" in out.stdout), (0, True), "a review item is listed and the save goes on")

        # The issue half fails: the draft stays, and --resume finishes it.
        gh_state(reset=True, fail=["issue create"])
        out = run(*base, "--title", "Create fails")
        draft = entry_of("Create fails")
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, "NOT SAVED:" in out.stdout, meta["status"], "issue_url" in meta), (1, True, "draft", False),
              "issue creation fails: NOT SAVED, the draft is kept")
        # GitHub does not say whether the issue exists: no second one is created blind.
        gh_state(fail=["issue list"])
        out = run("save", "--resume", str(draft))
        check((out.returncode, "NOT SAVED:" in out.stdout, "duplicate" in out.stdout, calls("issue create")[1:], fb.parse_entry(draft)[0]["status"]),
              (1, True, True, [], "draft"), "--resume with a lookup that fails: NOT SAVED, nothing created")
        gh_state(fail=[])
        out = run("save", "--resume", str(draft))
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, meta["status"], meta["issue_number"], len(gh_state()["issues"])), (0, "pending", "1", 1),
              "--resume finishes the draft")
        check((run("save", "--resume", str(draft)).returncode, len(gh_state()["issues"])), (0, 1), "--resume on a saved entry only checks it")
        # A saved entry is checked whole: its observation, its link, and the text given with --resume.
        meta, kept, body = fb.parse_entry(draft)
        fb.rewrite(draft, fb.render_entry(meta, kept.replace("## Observation", "## Notes"), body))
        out = run("save", "--resume", str(draft))
        check((out.returncode, "already saved" in out.stdout, "no `## Observation`" in out.stdout, fb.parse_entry(draft)[0]["status"]), (1, False, True, "pending"),
              "--resume on a saved entry without its observation: not reported as saved")
        fb.rewrite(draft, fb.render_entry(dict(meta, issue_url=f"https://github.com/{slug}/issues/8"), kept, body))
        out = run("save", "--resume", str(draft))
        check((out.returncode, "taken out" in out.stdout, fb.parse_entry(draft)[0]["status"]), (1, True, "draft"),
              "--resume on a saved entry whose link and number disagree: the link is taken out")
        check((run("save", "--resume", str(draft)).returncode, fb.parse_entry(draft)[0]["issue_url"], len(gh_state()["issues"])),
              (0, f"https://github.com/{slug}/issues/1", 1), "and the issue is found again by its id")
        out = run("save", "--resume", str(draft), "--title", "Another title")
        check((out.returncode, "carries another text" in out.stdout, fb.parse_entry(draft)[0]["title"]), (1, True, "Create fails"),
              "--resume on a saved entry with another title: refused, nothing changed")
        check(run("save", "--resume", str(draft), "--title", "Create fails").returncode, 0, "the title it was posted with is no conflict")
        gh_state(reset=True, fail=["issue create"])
        run(*base, "--title", "No observation")
        draft = entry_of("No observation")
        meta, kept, body = fb.parse_entry(draft)
        fb.rewrite(draft, fb.render_entry(meta, kept.replace("## Observation", "## Notes"), body))
        gh_state(reset=True)
        out = run("save", "--resume", str(draft))
        check((out.returncode, "NOT SAVED:" in out.stdout, "no `## Observation`" in out.stdout, calls("issue list"), calls("issue create"),
               fb.parse_entry(draft)[0]["status"]), (1, True, True, [], [], "draft"),
              "--resume on a draft without its observation: refused before any lookup or create")
        draft.unlink()
        # gh answered nothing although the issue exists: --resume links it and creates no second one.
        gh_state(reset=True, mute_create=True)
        out = run(*base, "--title", "Lost answer")
        draft = entry_of("Lost answer")
        check((out.returncode, "NOT SAVED:" in out.stdout, fb.parse_entry(draft)[0]["status"]), (1, True, "draft"), "a lost answer: NOT SAVED")
        gh_state(mute_create=False, lag=[1])
        out = run("save", "--resume", str(draft))
        check((out.returncode, len(gh_state()["issues"]), fb.parse_entry(draft)[0]["issue_number"]), (0, 1, "1"),
              "--resume finds the issue by its id, also while the search index runs behind")
        check([c[c.index("--limit") + 1] for c in calls("issue list")][-2:], ["20", "30"], "the lookup: the search, then the newest issues")
        check(len(calls("api user")), 1, "the login is asked once for both lookups")
        # The issue is what was posted: a new wording for an issue that exists is refused.
        gh_state(reset=True, mute_create=True)
        run(*base, "--title", "Posted already")
        draft = entry_of("Posted already")
        gh_state(mute_create=False)
        reworded = tmp / "reworded.md"
        reworded.write_text("## What happened\n\nA shorter text the user asked for.\n")
        was = draft.read_text()
        out = run("save", "--resume", str(draft), "--title", "Another title", "--body-file", str(reworded))
        check((out.returncode, "is what was posted" in out.stdout, draft.read_text() == was, len(gh_state()["issues"])), (1, True, True, 1),
              "--resume with a new wording for an issue that exists: refused, nothing rewritten")
        check((run("save", "--resume", str(draft)).returncode, fb.parse_entry(draft)[0]["title"]), (0, "Posted already"), "and linked as it was posted")
        # The id is public once its issue exists: an issue by someone else, or a second one, is never taken.
        for label, plant in (("filed by someone else", lambda i: i.update(author={"login": "stranger"})),
                             ("carried by two issues", lambda i: state["issues"].append(dict(i, number=2, url=i["url"][:-1] + "2")))):
            gh_state(reset=True, mute_create=True)
            run(*base, "--title", f"Id {label}")
            draft = entry_of(f"Id {label}")
            state = gh_state(mute_create=False)
            plant(state["issues"][0])
            store.write_text(json.dumps(state))
            out = run("save", "--resume", str(draft))
            check((out.returncode, "NOT SAVED:" in out.stdout, fb.parse_entry(draft)[0]["status"], calls("issue create")[1:]),
                  (1, True, "draft", []), f"--resume with the id {label}: nothing linked, nothing created")
        check("delete the line" in out.stdout and "closing it is not enough" in out.stdout, True, "two issues with the id: the marker comes out of the wrong one")
        gh_state(reset=True, mute_create=True)
        run(*base, "--title", "Id twice, one closed")
        draft = entry_of("Id twice, one closed")
        state = gh_state(mute_create=False)
        state["issues"].append(dict(state["issues"][0], number=2, url=state["issues"][0]["url"][:-1] + "2", state="CLOSED"))
        store.write_text(json.dumps(state))
        check(run("save", "--resume", str(draft)).returncode, 1, "two issues with the id, the wrong one closed: closing it is not enough")
        state["issues"][1].update(body=fb.MARKER_ANY.sub("", state["issues"][1]["body"]))
        store.write_text(json.dumps(state))
        out = run("save", "--resume", str(draft))
        check((out.returncode, fb.parse_entry(draft)[0].get("issue_number")), (0, "1"), "with the marker out of the wrong one, --resume links the right one")
        draft.unlink()
        gh_state(reset=True, mute_create=True)
        run(*base, "--title", "Login not known")
        draft = entry_of("Login not known")
        gh_state(mute_create=False, fail=["api user"])
        out = run("save", "--resume", str(draft))
        check((out.returncode, "did not say which login" in out.stdout, fb.parse_entry(draft)[0]["status"], calls("issue create")[1:]),
              (1, True, "draft", []), "--resume when gh does not say who it works as: the issue is not taken, nothing is created")
        gh_state(fail=[])
        check(run("save", "--resume", str(draft)).returncode, 0, "and it is linked once gh says so")
        # gh answers with an address outside the target, or with an issue that is not the entry's.
        gh_state(reset=True, answer="https://github.com/someone-else/elsewhere/issues/1")
        out = run(*base, "--title", "Wrong address")
        draft = entry_of("Wrong address")
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, "NOT SAVED:" in out.stdout, meta["status"], "issue_url" in meta, calls("issue view")), (1, True, "draft", False, []),
              "an address outside the target: NOT SAVED, no link written")
        gh_state(answer=None)
        check((run("save", "--resume", str(draft)).returncode, fb.parse_entry(draft)[0]["issue_url"]), (0, f"https://github.com/{slug}/issues/1"),
              "and --resume links the issue that was created")
        gh_state(reset=True, view_body=f"another\n\n<!-- {fb.MARKER}: 0badc0de -->\n")
        out = run(*base, "--title", "Not its issue")
        draft = entry_of("Not its issue")
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, "NOT SAVED:" in out.stdout, meta["status"], "issue_number" in meta), (1, True, "draft", False),
              "an issue without the entry's id is not linked")
        gh_state(view_body=None)
        check(run("save", "--resume", str(draft)).returncode, 0, "linked once GitHub shows the entry's id")
        # An entry that says it is saved and links another issue: the link is taken out, then found again.
        meta, kept, body = fb.parse_entry(draft)
        state = gh_state()
        state["issues"].append(dict(state["issues"][0], number=2, body=f"other\n\n<!-- {fb.MARKER}: 0badc0de -->\n", url=f"https://github.com/{slug}/issues/2"))
        store.write_text(json.dumps(state))
        fb.rewrite(draft, fb.render_entry(dict(meta, issue_number=2, issue_url=f"https://github.com/{slug}/issues/2"), kept, body))
        out = run("save", "--resume", str(draft))
        meta, _, _ = fb.parse_entry(draft)
        check((out.returncode, meta["status"], "issue_number" in meta, "taken out" in out.stdout), (1, "draft", False, True),
              "--resume on a saved entry with a wrong link: the link is taken out")
        check((run("save", "--resume", str(draft)).returncode, fb.parse_entry(draft)[0]["issue_number"]), (0, "1"), "and the right issue is linked again")
        # The read-back fails: not saved until it can be confirmed, and the entry holds no link meanwhile.
        gh_state(reset=True, fail=["issue view"])
        out = run(*base, "--title", "Unconfirmed")
        draft = entry_of("Unconfirmed")
        check((out.returncode, "NOT SAVED:" in out.stdout, "could not be confirmed" in out.stdout, fb.parse_entry(draft)[0]["status"]),
              (1, True, True, "draft"), "no confirmation: NOT SAVED, still a draft")
        gh_state(fail=[])
        check((run("save", "--resume", str(draft)).returncode, len(gh_state()["issues"])), (0, 1), "confirmed on the next try, with the same issue")
        # Two --resume at once: one issue.
        gh_state(reset=True, fail=["issue create"])
        run(*base, "--title", "Twice at once")
        draft = entry_of("Twice at once")
        gh_state(fail=[])
        pair = [subprocess.Popen([sys.executable, "-I", TOOL, "save", "--resume", str(draft)], cwd=str(work), stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, text=True, env=dict(os.environ, FAKE_GH_SLOW="1")) for _ in range(2)]
        codes = sorted(p.wait(timeout=120) for p in pair)
        for p in pair:
            p.communicate()
        check((codes, len(gh_state()["issues"]), fb.parse_entry(draft)[0]["status"]), ([0, 0], 1, "pending"), "two --resume at once create one issue")

        # A first save that is still creating its issue, and a --resume of its draft: one issue.
        gh_state(reset=True)
        first = subprocess.Popen([sys.executable, "-I", TOOL, *base, "--title", "Resumed too early"], cwd=str(work), stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, text=True, env=dict(os.environ, FAKE_GH_SLOW="2"))
        for _ in range(400):
            found = list((feedback_dir / "box-a7").glob("*-resumed-too-early-*.md"))
            if found:
                break
            time.sleep(0.05)
        early = run("save", "--resume", str(found[0]))
        first.communicate(timeout=120)
        check((first.returncode, early.returncode, len(gh_state()["issues"]), fb.parse_entry(found[0])[0]["status"]), (0, 0, 1, "pending"),
              "a --resume during the first save waits for it and creates no second issue")
        # A repository that is not private: refused before anything is created, until the user's OK to exactly that text.
        code_of = lambda out: (re.findall(r"--public-ok ([0-9a-f]{8})", out.stdout) or [None])[-1]
        for seen, change in (("public", {"visibility": "PUBLIC"}), ("internal", {"visibility": "INTERNAL"}),
                             ("unknown", {"fail": ["repo view"]})):
            gh_state(reset=True, **change)
            out = run(*base, "--title", f"Waits when {seen}")
            draft = entry_of(f"Waits when {seen}")
            first = code_of(out)
            check((out.returncode, "NOT SAVED: waiting" in out.stdout, bool(first), calls("issue create"), fb.parse_entry(draft)[0]["status"]),
                  (3, True, True, [], "draft"), f"{seen} repository without the code: refused before the create, draft kept")
            meta, kept, body = fb.parse_entry(draft)
            sent = fb.sent_body(body, meta["id"])
            check((first, all(f"  {line}" in out.stdout for line in sent.splitlines()), f"<!-- {fb.MARKER}: {meta['id']} -->" in out.stdout),
                  (fb.approval(slug, f"Waits when {seen}", sent), True, True), f"{seen}: the code stands for the body as it is sent, marker included, and that body is shown")
            check((run("save", "--resume", str(draft)).returncode, run("save", "--resume", str(draft), "--public-ok", "0000beef").returncode,
                   calls("issue create")), (3, 3, []), f"{seen}: still waiting without the code, and with a wrong one")
            out = run("save", "--resume", str(draft), "--title", f"Reworded when {seen}", "--body-file", str(reworded), "--public-ok", first)
            second = code_of(out)
            check((out.returncode, calls("issue create"), second not in (None, first), fb.parse_entry(draft)[0]["title"]),
                  (3, [], True, f"Reworded when {seen}"), f"{seen}: the OK for one text does not post another")
            gh_state(fail=[] if seen != "unknown" else ["repo view"])
            out = run("save", "--resume", str(draft), "--public-ok", second)
            meta, kept, body = fb.parse_entry(draft)
            filed = gh_state()["issues"][-1]
            check((out.returncode, len(calls("issue create")), meta["status"], filed["title"]),
                  (0, 1, "pending", f"Reworded when {seen}"), f"{seen}: the code of the text that was shown posts it")
            check(("A shorter text" in filed["body"], "A shorter text" in body, "Nested items stay" in filed["body"], home_path in kept),
                  (True, True, False, True), f"{seen}: the new text is in the issue and the entry, the private text is kept")
        # The checkout now points somewhere else than the entry was written for.
        gh_state(reset=True, visibility="PUBLIC")
        out = run(*base, "--title", "Moved meanwhile")
        draft = entry_of("Moved meanwhile")
        git(market, "remote", "set-url", "origin", "git@github.com:someone-else/fork.git")
        moved = run("save", "--resume", str(draft), "--public-ok", code_of(out))
        meta, kept, body = fb.parse_entry(draft)
        fb.rewrite(draft, fb.render_entry(dict(meta, repo="someone-else/fork"), kept, body))  # as if written for that one
        other = run("save", "--resume", str(draft), "--public-ok", code_of(out))
        fb.rewrite(draft, fb.render_entry(meta, kept, body))
        git(market, "remote", "set-url", "origin", "git@github.com:example-owner/market.git")
        check((moved.returncode, "was written for" in moved.stdout, calls("issue create")), (1, True, []),
              "--resume after the checkout's origin changed: refused, nothing sent")
        check((other.returncode, code_of(other) not in (None, code_of(out)), calls("issue create")), (3, True, []),
              "the OK for a text in one repository does not post the same text to another")

        # gh missing, logged out or silent: the issue half fails, the draft stays.
        gh_state(reset=True)
        out = run(*base, "--title", "No gh at all", ATLAS_COMPOUND_GH=str(tmp / "no-such-gh"))
        draft = entry_of("No gh at all")
        check((out.returncode, "NOT SAVED:" in out.stdout, "not installed" in out.stdout, fb.parse_entry(draft)[0]["status"]),
              (1, True, True, "draft"), "gh missing: NOT SAVED, draft kept")
        gh_state(reset=True, auth=False, fail=["repo view"])
        out = run(*base, "--title", "Logged out")
        check((out.returncode, "not logged in" in out.stdout, calls("issue create")), (1, True, []), "gh logged out: NOT SAVED")
        gh_state(reset=True)
        real_gh = fb.gh

        def silent(*args):
            if args[:2] == ("issue", "create"):
                raise fb.GhTimeout("the GitHub CLI did not answer within 90 seconds")
            return real_gh(*args)

        fb.gh, said = silent, io.StringIO()
        with contextlib.redirect_stdout(said):
            code = fb.main([*base, "--title", "No answer in time"])
        fb.gh = real_gh
        signal.signal(signal.SIGTERM, signal.SIG_DFL)
        check((code, "NOT SAVED:" in said.getvalue(), "may or may not exist" in said.getvalue(), "save --resume" in said.getvalue(),
               "not installed" in said.getvalue()), (1, True, True, True, False), "a create that timed out: the issue may exist, and --resume is named")
        # The issue is created and its link cannot be written: not saved, and --resume links that issue.
        gh_state(reset=True)
        real_rewrite = fb.rewrite

        def no_room(path, text):
            raise OSError(28, "No space left on device")

        fb.rewrite, said = no_room, io.StringIO()
        with contextlib.redirect_stdout(said):
            code = fb.main([*base, "--title", "Link not written"])
        fb.rewrite = real_rewrite
        signal.signal(signal.SIGTERM, signal.SIG_DFL)
        draft = entry_of("Link not written")
        check((code, "NOT SAVED:" in said.getvalue(), "its link could not be written" in said.getvalue(), fb.parse_entry(draft)[0]["status"],
               len(gh_state()["issues"])), (1, True, True, "draft", 1), "the link cannot be written: NOT SAVED, the draft and the issue are named")
        check((run("save", "--resume", str(draft)).returncode, len(gh_state()["issues"]), fb.parse_entry(draft)[0]["issue_number"]), (0, 1, "1"),
              "and --resume links the issue that exists")
        # gh that does not answer in time is not "not installed".
        real_run = subprocess.run

        def hangs(*args, **kwargs):
            raise subprocess.TimeoutExpired(args[0], 90)

        subprocess.run = hangs
        try:
            state = fb.gh_state()
        finally:
            subprocess.run = real_run
        check(state, "not answering", "gh that does not answer in time is said to be that")
        # Every way a save ends without saving says NOT SAVED.
        out = run(*base, "--title", "X", "--category", "bogus")
        check((out.returncode, "NOT SAVED:" in out.stdout), (2, True), "a wrong command line: NOT SAVED")
        proc = subprocess.Popen([sys.executable, "-I", TOOL, *base, "--title", "Stopped halfway"], cwd=str(work), stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, env=dict(os.environ, FAKE_GH_SLOW="30"))
        for _ in range(200):
            if calls("repo view") and any("stopped-halfway" in p.name for p in (feedback_dir / "box-a7").glob("*.md")):
                break
            time.sleep(0.05)
        time.sleep(0.3)
        proc.terminate()
        said = proc.communicate(timeout=60)[0]
        check((proc.returncode != 0, "NOT SAVED: interrupted" in said, "save --resume" in said, fb.parse_entry(entry_of("Stopped halfway"))[0]["status"]),
              (True, True, True, "draft"), "a save that is terminated: NOT SAVED, and the draft is named")

        # The local half fails: gh is never called.
        if os.geteuid() != 0:
            gh_state(reset=True)
            locked = market / ".compound/.local"
            shutil.rmtree(locked / "beta")
            locked.chmod(0o555)
            out = run("save", "--plugin", "beta", "--title", "No room", "--body-file", str(issue), "--entry-file", str(private))
            locked.chmod(0o700)
            check((out.returncode, "NOT SAVED:" in out.stdout, "Nothing is left behind" in out.stdout, (locked / "beta").exists(), calls()),
                  (1, True, True, False, []), "the entry cannot be written: NOT SAVED, what is left is said, gh was never called")
        # An entry is written whole or not at all, and never over another.
        spot = tmp / "spot"
        spot.mkdir()
        fb.write_new(spot / "a.md", "one\n")
        try:
            fb.write_new(spot / "a.md", "two\n")
            clash = False
        except FileExistsError:
            clash = True
        real_fsync = os.fsync

        def full_disk(fd):
            raise OSError(28, "No space left on device")

        os.fsync = full_disk
        try:
            fb.write_new(spot / "b.md", "three\n")
            failed = False
        except OSError:
            failed = True
        os.fsync = real_fsync
        check((clash, failed, sorted(p.name for p in spot.iterdir()), (spot / "a.md").read_text()), (True, True, ["a.md"], "one\n"),
              "write_new: never over an entry, and a failed write leaves no part of a file")

        # Targets: unknown plugin, an installed copy, a repository without GitHub, a plain folder, the repository itself.
        gh_state(reset=True)
        cache = home / ".claude/plugins/cache/shop/zeta"
        store_copy = tmp / "agentstore" / "shop" / "zeta"
        for copy in (cache, store_copy):
            (copy / ".claude-plugin").mkdir(parents=True)
            (copy / ".claude-plugin/plugin.json").write_text('{"name": "zeta"}')
            git(copy, "init", "-q", "-b", "main")
        files = lambda: {k: v for k, v in tree(tmp).items() if k not in ("gh-state.json", "gh-state.json.lock", "atlas.env", "odd.md")}
        before = files()
        out = run("save", "--plugin", "nope", "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
        check((out.returncode, "ATLAS_COMPOUND_REPO" in out.stdout, "/atlas-compound:setup" in out.stdout), (2, True, True),
              "no configured source: says which line is missing")
        config("box-a7", f"ATLAS_COMPOUND_REPO={cache}")
        for args in (("--plugin", "zeta"), ("--repo", str(cache))):
            out = run("save", *args, "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
            check((out.returncode, "installed copy" in out.stdout), (2, True), f"never writes under a plugin cache ({args[0]})")
        config("box-a7", f"ATLAS_COMPOUND_REPO={store_copy}")
        out = run("save", "--plugin", "zeta", "--title", "X", "--body-file", str(issue), "--entry-file", str(private), "--dry-run")
        check(out.returncode, 1, "a checkout in a folder with an ordinary name is a target (no remote there, so the dry run says no)")
        for name in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME"):
            out = run("save", "--plugin", "zeta", "--title", "X", "--body-file", str(issue), "--entry-file", str(private), **{name: str(tmp / "agentstore")})
            check((out.returncode, "installed copy" in out.stdout), (2, True), f"nor under the folder {name} names")
        out = run("save", "--repo", str(tmp / "clients"), "--title", "X", "--body-file", str(issue), "--entry-file", str(private))
        check((out.returncode, "not a git checkout" in out.stdout), (2, True), "a plain folder is no target")
        config()
        for text, label in (("---\nstatus: pending\n---\n## Observation\nx\n", "frontmatter"), ("# Title\n\nno sections\n", "no observation"),
                            ("# Title\n\n## Observation\n\n> \n\n## Session\n\n- Agent: x\n", "an observation that is only its heading")):
            (tmp / "odd.md").write_text(text)
            out = run("save", "--plugin", "alpha", "--title", "X", "--body-file", str(issue), "--entry-file", str(tmp / "odd.md"))
            check(out.returncode, 2, f"the private entry is refused: {label}")
        out = run(*base, "--title", "X", ATLAS_CONFIG=str(tmp / "clients"))
        check((out.returncode, "CONFIG NOT READABLE" in out.stdout), (2, True), "a config that cannot be read stops the save")
        check((files() == before, calls()), (True, []), "none of those wrote a file or called gh")
        # A configured checkout with no rule for .compound/.local/: the save seals the folder itself (its own .gitignore,
        # one line `*`), so there is nothing to commit and git sees nothing, whatever the checkout's own rules.
        out = run("save", "--repo", str(plain), "--title", "No remote here", "--body-file", str(issue), "--entry-file", str(private))
        draft = entry_of("No remote here", plain / ".compound/.local/_repo/feedback/box-a7")
        seen = subprocess.run(["git", "-C", str(plain), "status", "--porcelain", "--untracked-files=all"], capture_output=True, text=True,
                              env=cc.git_env()).stdout.splitlines()
        check((out.returncode, "NOT SAVED:" in out.stdout, fb.parse_entry(draft)[0]["status"], (plain / ".compound/.local/.gitignore").read_text(),
               seen, calls()), (1, True, "draft", "*\n", [], []),
              "a checkout with no ignore rule: the save seals .compound/.local/, NOT SAVED for the missing remote, the draft kept, git sees nothing")
        check(".compound/.local/.gitignore:" in run("check").stdout, False, "check raises nothing about a sealed private folder")
        (plain / ".compound/.local/.gitignore").write_text("# emptied\n")
        check("git would still offer .local/" in run("check").stdout, True, "check names a .gitignore that no longer ignores .local/")
        check(run("check", "--prepare", str(plain)).returncode, 1, "and --prepare refuses it: NOT PREPARED")
        (plain / ".compound/.local/.gitignore").write_text("*\n")
        # An entry saved while no config line named its checkout sits in the state folder: once the checkout is
        # configured, `list` still shows it and the tools still take it as that checkout's.
        later = tmp / "later"
        later.mkdir()
        git(later, "init", "-q", "-b", "main")
        out = run("save", "--repo", str(later), "--title", "Saved before setup", "--body-file", str(issue), "--entry-file", str(private))
        early = entry_of("Saved before setup", fallback(later) / "_repo/feedback/box-a7")
        config("box-a7", f"ATLAS_COMPOUND_REPO={later}")
        listed = json.loads(run("list", "--json", "--local").stdout)
        paths = [e["path"] for repo in listed["repos"] if repo["path"] == str(later) for e in repo["entries"]]
        out = run("mark", str(early), "--dismissed", "--reason", "seen")
        check((paths, out.returncode, fb.parse_entry(early)[0]["status"]), ([str(early)], 0, "dismissed"),
              "an entry saved before its checkout was configured: listed, and marked as that checkout's")
        config()
        out = run("save", "--repo", str(market / "plugins"), "--title", "About the repository", "--body-file", str(issue),
                  "--entry-file", str(private))
        own = entry_of("About the repository", market / ".compound/.local/_repo/feedback/box-a7")
        check((out.returncode, fb.parse_entry(own)[0].get("plugin"), fb.parse_entry(own)[0]["status"]), (0, None, "pending"),
              "feedback about no plugin goes to the repository's own folder")
        check((fb.entry_target(own).plugin, fb.entry_target(own).root, fb.entry_target(entry_of("Sorting drops nested items")).source),
              (None, market, market / "plugins/alpha"), "an entry's target comes from where it sits")
        # A state folder inside a checkout whose rules ignore the folder but let feedback entries through: nothing private is written there.
        leaky = tmp / "leaky"
        leaky.mkdir()
        git(leaky, "init", "-q", "-b", "main")
        git(leaky, "remote", "add", "origin", "git@github.com:example-owner/leaky.git")
        (leaky / ".gitignore").write_text("state/**\n!state/**/\n!state/**/feedback/*/*.md\n")  # the lock and the temp file stay ignored
        gh_state(reset=True)
        out = run("save", "--repo", str(leaky), "--title", "Leaky", "--body-file", str(issue), "--entry-file", str(private),
                  XDG_STATE_HOME=str(leaky / "state"))
        check((out.returncode, "NOT SAVED:" in out.stdout, "git does not ignore" in out.stdout, list((leaky / "state").rglob("*.md")), calls()),
              (1, True, True, [], []), "an entry path git would offer for a commit: NOT SAVED, nothing written, gh never called")
        out = run("save", "--repo", str(leaky), "--title", "Leaky", "--body-file", str(issue), "--entry-file", str(private),
                  XDG_STATE_HOME=str(leaky / "open"))
        check((out.returncode, "NOT SAVED:" in out.stdout, "git does not ignore" in out.stdout, (leaky / "open").exists(), calls()),
              (1, True, True, False, []), "a state folder git would commit whole: NOT SAVED, nothing made, gh never called")
        # A plugin that two configured checkouts list: the tool asks which one.
        fork = tmp / "fork"
        shutil.copytree(market, fork, ignore=shutil.ignore_patterns(".local"))
        git(fork, "remote", "set-url", "origin", "git@github.com:someone-else/market.git")
        config("box-a7", f"ATLAS_COMPOUND_REPO={fork}")
        gh_state(reset=True)
        out = run(*base, "--title", "Which checkout")
        check((out.returncode, str(market) in out.stdout, str(fork) in out.stdout, "--repo" in out.stdout, calls()), (2, True, True, True, []),
              "a plugin listed by two checkouts: refused, both named")
        out = run(*base, "--repo", str(fork), "--title", "Which checkout", "--dry-run")
        check((out.returncode, f"({fork / 'plugins/alpha'})" in out.stdout, "someone-else/market" in out.stdout), (0, True, True),
              "--plugin with --repo picks the checkout")
        check(run(*base, "--repo", str(plain), "--title", "Which checkout").returncode, 2, "--repo must be a checkout that lists the plugin")
        check(f"2 configured checkouts list the plugin `alpha`" in run("check").stdout, True, "check warns about a plugin listed twice")
        config()

        # --- mark -----------------------------------------------------------------------------
        applied = entry_of("Sorting drops nested items")
        pr = f"https://github.com/{slug}/pull/7"
        ref = lambda where, number: {"number": number, "url": f"https://github.com/{where}/issues/{number}"}
        mine = {"author": {"login": "tester-gh"}, "isCrossRepository": False, "state": "OPEN"}
        stranger = {"author": {"login": "drive-by"}, "isCrossRepository": True, "state": "OPEN"}
        gh_state(reset=True, prs=[dict(mine, number=7, repo=slug, url=pr, body="Keeps nesting.", closingIssuesReferences=[ref(slug, 1)]),
                                  dict(stranger, number=13, repo=slug, url=pr[:-1] + "13", body="Closes #1", closingIssuesReferences=[ref(slug, 1)]),
                                  dict(stranger, number=14, repo=slug, url=pr[:-1] + "14", body="Closes #1", closingIssuesReferences=[ref(slug, 1)],
                                       isCrossRepository=False),
                                  dict(stranger, number=15, repo=slug, url=pr[:-1] + "15", body="Closes #1", closingIssuesReferences=[ref(slug, 1)],
                                       state="MERGED"),
                                  dict(mine, number=16, repo=slug, url=pr[:-1] + "16", body="Closes #1", closingIssuesReferences=[ref(slug, 1)],
                                       state="CLOSED"),
                                  {"number": 8, "repo": slug, "url": pr[:-1] + "8", "body": "Other work.\n\nCloses #44\n", "closingIssuesReferences": [ref(slug, 44)]},
                                  {"number": 9, "repo": slug, "url": pr[:-1] + "9", "body": "Keeps nesting.\n\nCloses #1\n", "closingIssuesReferences": []},
                                  {"number": 10, "repo": slug, "url": "https://github.com/someone-else/fork/pull/10", "body": "Closes #1", "closingIssuesReferences": [ref(slug, 1)]},
                                  {"number": 12, "repo": slug, "url": pr[:-1] + "12", "body": "Closes other-owner/thing#1", "closingIssuesReferences": [ref("other-owner/thing", 1)]}])
        check(run("mark", str(applied), "--applied", "--pr", "https://github.com/other/place/pull/7").returncode, 1, "mark: a pull request of another repository")
        check(run("mark", str(applied), "--applied", "--pr", "not-a-link").returncode, 2, "mark: not a pull request address")
        check(run("mark", str(applied), "--applied").returncode, 2, "mark: --applied needs --pr")
        check(run("mark", str(applied)).returncode, 2, "mark: one of the two")
        for number, label in ((8, "that closes another issue"), (10, "that GitHub places in another repository"), (11, "that does not exist"),
                              (12, "that closes an issue with the same number in another repository"),
                              (9, "whose text has the closing line while GitHub lists no closing reference"),
                              (13, "that a stranger opened from a fork with `Closes #1`"),
                              (14, "that someone else opened from a branch of the repository, still open"),
                              (16, "of your own that was closed without a merge")):
            out = run("mark", str(applied), "--applied", "--pr", pr[:-1] + str(number))
            check((out.returncode, fb.parse_entry(applied)[0]["status"]), (1, "pending"), f"mark: a pull request {label} is refused")
        check("stays pending" in out.stderr, True, "mark: the entry stays pending, and the tool says why")
        gh_state(fail=["pr view"])
        check((run("mark", str(applied), "--applied", "--pr", pr).returncode, fb.parse_entry(applied)[0]["status"]), (1, "pending"),
              "mark: a pull request that cannot be read is refused")
        gh_state(fail=[])
        copy = applied.with_name("copy-" + applied.name)
        shutil.copy(applied, copy)
        out = run("mark", str(copy), "--applied", "--pr", pr[:-1] + "15")
        check((out.returncode, fb.parse_entry(copy)[0]["status"]), (0, "applied"), "mark: a merged pull request that closes the issue counts, whoever opened it")
        copy.unlink()
        out = run("mark", str(applied), "--applied", "--pr", pr)
        meta, kept, body = fb.parse_entry(applied)
        check((out.returncode, meta["status"], meta["pr"], meta["applied"][-1], home_path in kept, "Nested items" in body),
              (0, "applied", pr, "Z", True, True), "mark --applied --pr: status, link, time; the text is untouched")
        check([c for c in calls() if not named(c)], [], "mark: every gh call names the repository")
        check(run("mark", str(applied), "--dismissed", "--reason", "x").returncode, 1, "mark: an applied entry is not dismissed")
        waiting = entry_of("No gh at all")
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
        # An entry of a checkout inside an agent's plugin store is neither finished nor marked.
        inside = fallback(store_copy) / "zeta/feedback/box-a7"
        inside.mkdir(parents=True)
        shutil.copy(applied, inside / applied.name)
        config("box-a7", f"ATLAS_COMPOUND_REPO={store_copy}")
        for args in (("save", "--resume", str(inside / applied.name)), ("mark", str(inside / applied.name), "--dismissed", "--reason", "x")):
            out = run(*args, CODEX_HOME=str(tmp / "agentstore"))
            check((out.returncode, "installed copy" in out.stdout + out.stderr), (2, True), f"{args[0]}: an entry in an agent's plugin store is refused")
        config()
        for args in (("save", "--resume", str(inside / applied.name)), ("mark", str(inside / applied.name), "--dismissed", "--reason", "x")):
            out = run(*args)
            check((out.returncode, "no configured checkout" in out.stdout + out.stderr or "neither a configured checkout" in out.stdout + out.stderr),
                  (2, True), f"{args[0]}: an entry of a checkout that is not configured is refused")
        shutil.rmtree(fallback(store_copy))
        stray = tmp / "stray/feedback/box-a7"
        stray.mkdir(parents=True)
        shutil.copy(applied, stray / applied.name)
        out = run("mark", str(stray / applied.name), "--dismissed", "--reason", "x")
        check((out.returncode, "is not a feedback entry" in out.stderr), (2, True), "mark: a file outside the private folder is no entry")
        shutil.rmtree(tmp / "stray")

        # --- two machines: one tree copied over the other -------------------------------------
        other = tmp / "elsewhere" / "market"
        shutil.copytree(market, other, ignore=shutil.ignore_patterns(".local"))
        gh_state(reset=True)
        other_state = tmp / "elsewhere" / "state"
        for tag in ("tin-can-9", "box-a7"):  # another machine, and one that picked the same tag as this one
            cfg.write_text(f"ATLAS_MACHINE={tag}\nATLAS_COMPOUND_REPO={other}\n")
            check(run(*base, "--title", "Sorting drops nested items", XDG_STATE_HOME=str(other_state)).returncode, 0,
                  f"the same problem, the same day, on a machine tagged {tag}")
        config()
        theirs, mine = other / ".compound/.local/alpha", market / ".compound/.local/alpha"
        arriving = {p.relative_to(theirs) for p in theirs.rglob("*.md")}
        check((len(arriving), [p for p in arriving if (mine / p).exists()]), (2, []), "no entry of the other machines collides, same tag or not")
        before = tree(mine)
        shutil.copytree(theirs, mine, dirs_exist_ok=True)
        check({k: v for k, v in tree(mine).items() if k in before and not k.endswith(".lock")}
              == {k: v for k, v in before.items() if not k.endswith(".lock")}, True, "the copy overwrote no entry")
        foreign = next((mine / "feedback/tin-can-9").glob("*.md"))
        check(run("mark", str(foreign), "--dismissed", "--reason", "x").returncode, 1, "another machine's entry is not changed here")
        check(run("save", "--resume", str(foreign)).returncode, 2, "nor finished here")
        # Two configured checkouts with one folder name and one repository: each keeps its own private folder.
        config("box-a7", f"ATLAS_COMPOUND_REPO={other}")
        check((fb.entry_target(applied).root, "folders named" in run("check").stdout), (market, False),
              "two checkouts named alike: the entry belongs to the one whose .compound/.local/ holds it, and nothing is shared")
        config()
        # An entry with the older file name is read like any other.
        older = applied.with_name(f"{today}-an-older-name.md")
        shutil.copy(entry_of("Create fails"), older)
        check((fb.parse_entry(older)[0]["status"], older.name in run("list", "--local").stdout), ("pending", True), "an entry named the older way is listed")
        older.unlink()

        # --- edit-issue: a recovery edit sends the text the user's OK stands for -------------------
        gh_state(reset=True, issues=[{"number": 1, "title": "Old title", "body": "old text", "state": "OPEN", "repo": slug,
                                      "url": f"https://github.com/{slug}/issues/1", "author": {"login": "tester-gh"}}])
        edit = lambda *args: run("edit-issue", "--entry", str(applied), "--issue", "1", *args)
        newer = tmp / "edit.md"
        newer.write_text(f"Sort keeps nested items.\n\nSeen in {home_path}/x.md\n")
        out = edit("--body-file", str(newer))
        check((out.returncode, "NOT EDITED:" in out.stdout, home_path in out.stdout + out.stderr, calls("issue edit")),
              (1, True, False, []), "edit-issue: a blocked text is not sent, and not printed")
        newer.write_text("Sort keeps nested items.\n")
        out = edit("--body-file", str(newer), "--title", "tidy: keep nested items")
        first = code_of(out)
        check((out.returncode, "  Sort keeps nested items." in out.stdout, bool(first), calls("issue edit")), (3, True, True, []),
              "edit-issue: waits for the user's OK with the text shown and a code, whatever the visibility")
        newer.write_text("Sort keeps nested items, and something swapped in after the OK.\n")
        out = edit("--body-file", str(newer), "--title", "tidy: keep nested items", "--public-ok", first)
        check((out.returncode, calls("issue edit")), (3, []), "edit-issue: a file changed after the OK has another code and sends nothing")
        newer.write_text("Sort keeps nested items.\n")
        out = edit("--body-file", str(newer), "--title", "tidy: keep nested items", "--public-ok", first)
        issue_now = gh_state()["issues"][0]
        applied_meta, _, applied_body = fb.parse_entry(applied)
        check((out.returncode, issue_now["body"], issue_now["title"], len(calls("issue edit"))),
              (0, fb.sent_body("Sort keeps nested items.", applied_meta["id"]), "tidy: keep nested items", 1),
              "edit-issue: the OK sends exactly the text it stands for, with the entry's marker on its own issue")
        check((applied_body, applied_meta["title"]), ("Sort keeps nested items.", "tidy: keep nested items"),
              "edit-issue: the entry's copy of its issue follows the text sent")
        fb.rewrite(applied, fb.render_entry(dict(applied_meta, title="Sorting drops nested items"), *fb.parse_entry(applied)[1:]))
        check((edit("--title", "tidy\u2028status: applied").returncode, edit().returncode), (2, 2), "edit-issue: one-line title, something to send")
        # On a saved entry's own issue the marker stays, so a later --resume finds the issue and files no second one.
        resumed = entry_of("Create fails")
        rmeta = fb.parse_entry(resumed)[0]
        number = int(rmeta["issue_number"])
        gh_state(reset=True, issues=[{"number": number, "title": rmeta["title"], "body": fb.sent_body("old text", rmeta["id"]), "state": "OPEN",
                                      "repo": slug, "url": f"https://github.com/{slug}/issues/{number}", "author": {"login": "tester-gh"}}])
        newer.write_text("A new wording of it.\n")
        again = lambda *args: run("edit-issue", "--entry", str(resumed), "--issue", str(number), "--body-file", str(newer), *args)
        out = again("--public-ok", code_of(again()))
        outs = [run("save", "--resume", str(resumed)) for _ in range(2)]
        check((out.returncode, [o.returncode for o in outs], fb.parse_entry(resumed)[0]["status"], len(gh_state()["issues"]), calls("issue create")),
              (0, [0, 0], "pending", 1, []), "edit-issue then save --resume twice: the entry stays linked, and no second issue is filed")

        # --- push: the gate for an improvement's commits --------------------------------------
        # A real transport: `git@github.com:<owner>/<name>.git` reaches a local bare repository
        # through the fake ssh, so what git would really send is what the test sees.
        pending = entry_of("Create fails")
        branch = "feedback/1-keep-nested-items"
        wt = tmp / "wt"
        for name in ("example-owner/market", "someone-else/fork", "elsewhere/mirror"):
            (remotes / f"{name}.git").mkdir(parents=True)
            git(remotes / f"{name}.git", "init", "-q", "--bare")
        refs = lambda name: subprocess.run(["git", "-C", str(remotes / f"{name}.git"), "for-each-ref", "--format=%(refname) %(objectname)"],
                                           capture_output=True, text=True, env=cc.git_env()).stdout.split("\n")[:-1]
        base_sha = git(market, "update-ref", "refs/remotes/origin/main", "main")
        git(market, "worktree", "add", "-q", "-b", branch, str(wt), "main")
        skill = wt / "plugins/alpha/skills/tidy/SKILL.md"
        skill.write_text("Sort the list and keep nested items under their parent.\n")
        git(wt, "add", "-A")
        tip = git(wt, "commit", "-q", "-m", "tidy: keep nested items when sorting")
        git(wt, "tag", "-a", "v9", "-m", "release notes", tip)  # an annotated tag push.followTags would send along
        git(market, "config", "push.followTags", "true")
        git(market, "config", "push.recurseSubmodules", "on-demand")
        fenv = dict(PATH=f"{shim}{os.pathsep}{os.environ['PATH']}")
        push = lambda *args, **env: run("push", "--worktree", str(wt), "--branch", branch, *args, **dict(fenv, **env))
        sent = lambda: pushes.read_text().splitlines() if pushes.exists() else []
        gh_state(reset=True)
        # A submodule whose new commit is in the base history and on no remote: push.recurseSubmodules=on-demand
        # would push it to the submodule's own repository along with the branch.
        for name in ("example-owner/sub", "example-owner/host"):
            (remotes / f"{name}.git").mkdir(parents=True)
            git(remotes / f"{name}.git", "init", "-q", "--bare", "-b", "main")
        subsrc, host = tmp / "subsrc", tmp / "host"
        subsrc.mkdir()
        host.mkdir()
        git(subsrc, "init", "-q", "-b", "main")
        (subsrc / "a.md").write_text("a\n")
        git(subsrc, "add", "-A")
        sub_one = git(subsrc, "commit", "-q", "-m", "one")
        git(subsrc, "push", "-q", str(remotes / "example-owner/sub.git"), "main")
        git(host, "init", "-q", "-b", "main")
        git(host, "remote", "add", "origin", "git@github.com:example-owner/host.git")
        (host / ".gitignore").write_text(".local/\n")
        git(host, "add", "-A")
        git(host, "commit", "-q", "-m", "init")
        git(host, "submodule", "add", "-q", "git@github.com:example-owner/sub.git", "vendor")
        git(host, "commit", "-q", "-m", "add the submodule")
        (host / "vendor/b.md").write_text("b\n")
        git(host / "vendor", "add", "-A")
        sub_two = git(host / "vendor", "commit", "-q", "-m", "two")
        git(host, "add", "vendor")
        git(host, "commit", "-q", "-m", "move the submodule")
        git(host, "push", "-q", "--recurse-submodules=no", str(remotes / "example-owner/host.git"), "main")
        git(host, "update-ref", "refs/remotes/origin/main", "main")
        git(host, "config", "push.recurseSubmodules", "on-demand")
        git(host, "checkout", "-q", "-b", "feedback/5-notes")
        (host / "notes.md").write_text("Notes.\n")
        git(host, "add", "notes.md")
        host_tip = git(host, "commit", "-q", "-m", "notes: add")
        out = run("push", "--worktree", str(host), "--branch", "feedback/5-notes", "--repo", str(host), "--issue", "5", **fenv)
        check((out.returncode, refs("example-owner/sub"), [r for r in refs("example-owner/host") if "feedback" in r], sub_two != sub_one),
              (0, [f"refs/heads/main {sub_one}"], [f"refs/heads/feedback/5-notes {host_tip}"], True),
              f"push: a submodule's commit that is on no remote stays here, whatever push.recurseSubmodules says {out.stdout}")
        pushes.unlink()
        gh_state(reset=True)
        # Where it goes: every push address, and no rule that turns the address into another one.
        git(market, "config", "--add", "remote.origin.pushurl", "git@github.com:example-owner/market.git")
        git(market, "config", "--add", "remote.origin.pushurl", "git@github.com:someone-else/fork.git")
        out = push("--entry", str(pending))
        check((out.returncode, "address of `origin` is not" in out.stdout, sent(), refs("example-owner/market"), refs("someone-else/fork")), (1, True, [], [], []),
              "push: a second push address that is another repository stops it, the right first one too: zero pushes")
        git(market, "config", "--unset-all", "remote.origin.pushurl")
        git(market, "config", "remote.origin.pushurl", "git@github.com:example-owner/market.git")  # an explicit pushurl, which pushInsteadOf leaves alone
        git(market, "config", f"url.{remotes}/elsewhere/mirror.git.pushInsteadOf", "git@github.com:example-owner/market.git")
        out = push("--entry", str(pending))
        check((out.returncode, "pushInsteadOf rule" in out.stdout, sent(), refs("elsewhere/mirror"), refs("example-owner/market")), (1, True, [], [], []),
              "push: a pushInsteadOf rule that would rewrite the address handed to git push stops it")
        git(market, "config", "--remove-section", f"url.{remotes}/elsewhere/mirror.git")
        git(market, "config", f"url.{remotes}/elsewhere/mirror.git.insteadOf", "git@github.com:example-owner/")
        out = push("--entry", str(pending))
        check((out.returncode, "NOT PUSHED:" in out.stdout, sent(), refs("elsewhere/mirror")), (1, True, [], []), "push: so does an insteadOf rule")
        git(market, "config", "--remove-section", f"url.{remotes}/elsewhere/mirror.git")
        git(market, "config", "--unset", "remote.origin.pushurl")
        # An insteadOf rule that maps the repository origin names to a fork on GitHub: nothing goes to the fork.
        git(market, "push", "-q", "--no-follow-tags", str(remotes / "someone-else/fork.git"), "main:refs/heads/main")
        git(market, "config", "url.git@github.com:someone-else/fork.git.insteadOf", "git@github.com:example-owner/market.git")
        out = push("--repo", str(market), "--issue", "44")
        forked = refs("someone-else/fork")
        gh_state(reset=True)
        saved_out = run(*base, "--title", "Rewritten origin")
        asked = (calls("issue create"), calls("repo view"))
        git(market, "config", "remote.origin.pushurl", "https://github.com/example-owner/market.git")  # the rule leaves it alone
        fetch_out = run("save", "--resume", str(entry_of("Rewritten origin")))
        git(market, "config", "--unset", "remote.origin.pushurl")
        git(market, "config", "--remove-section", "url.git@github.com:someone-else/fork.git")
        git(remotes / "someone-else/fork.git", "update-ref", "-d", "refs/heads/main")
        check((out.returncode, "a url rewrite rule" in out.stdout, sent(), [r for r in forked if "feedback" in r]), (1, True, [], []),
              "push: an insteadOf rule that sends origin to a fork stops it, nothing sent")
        check((saved_out.returncode, "a url rewrite rule" in saved_out.stdout, *asked), (1, True, [], []),
              "save: so does it before the issue is created, and before GitHub is asked")
        check((fetch_out.returncode, "a url rewrite rule" in fetch_out.stdout, calls("issue create")), (1, True, []),
              "save: a fetch address the rule sends to the fork stops it, even with the push address right")
        entry_of("Rewritten origin").unlink()
        # The destination's own base is the one the commits were listed against: else git sends what lies between, unchecked.
        out = push("--entry", str(pending))
        check((out.returncode, "Fetch origin" in out.stdout, sent(), refs("example-owner/market")), (1, True, [], []),
              "push: a destination without the base branch is refused, nothing sent")
        git(wt, "push", "-q", "--no-follow-tags", str(remotes / "example-owner/market.git"), f"{tip}:refs/heads/main")
        out = push("--entry", str(pending))
        check((out.returncode, "Fetch origin" in out.stdout, sent()), (1, True, []), "push: a destination whose base moved is refused, nothing sent")
        git(market, "push", "-q", "--no-follow-tags", "--force", str(remotes / "example-owner/market.git"), "main:refs/heads/main")
        git(market, "config", "url.git@github.com:.insteadOf", "https://github.com/")  # the common rewrite of https to ssh: it changes nothing here
        out = push("--entry", str(pending))
        check((out.returncode, sent(), sorted(r.split()[0] for r in refs("example-owner/market"))), (0, [
            f"--no-optional-locks -C {wt} push --no-follow-tags --recurse-submodules=no -- git@github.com:example-owner/market.git {tip}:refs/heads/{branch}"],
            [f"refs/heads/{branch}", "refs/heads/main"]), f"push to a private repository: that commit, to that branch, at that address, no force, no tag: {out.stdout}")
        check((refs("example-owner/market"), refs("someone-else/fork"), refs("elsewhere/mirror")), ([f"refs/heads/{branch} {tip}", f"refs/heads/main {base_sha}"], [], []),
              "push: the commit arrived there, and nowhere else")
        git(market, "config", "--remove-section", "url.git@github.com:")
        check(("for issue #1" in out.stdout, f"pushed: {branch} to {slug} (1 commit(s)" in out.stdout), (True, True), "push says what it sent, and for which issue")
        check([c for c in calls() if not named(c)], [], "push: every gh call names the repository")
        pushes.unlink()
        out = push("--repo", str(market), "--issue", "44")
        check((out.returncode, "for issue #44" in out.stdout, len(sent())), (0, True, 1), "push --repo --issue: without an entry")
        pushes.unlink()
        out = push("--entry", str(pending), GIT_DIR=str(plain / ".git"), GIT_WORK_TREE=str(plain))
        check((out.returncode, len(sent())), (0, 1), "push: a GIT_DIR of the caller's shell does not point the tool's git elsewhere")
        pushes.unlink()
        # What stops a push before anything is sent.
        out = run("push", "--worktree", str(market), "--branch", "main", "--entry", str(pending), **fenv)
        check((out.returncode, "NOT PUSHED:" in out.stdout, "is the default branch" in out.stdout, sent()), (2, True, True, []),
              "push: never to the default branch")
        out = run("push", "--worktree", str(wt), "--branch", "feedback/other", "--entry", str(pending), **fenv)
        check((out.returncode, "not on `feedback/other`" in out.stdout, sent()), (2, True, []), "push: the branch named is the one the work tree is on")
        out = run("push", "--worktree", str(plain), "--branch", "main", "--repo", str(market), **fenv)
        check((out.returncode, "is not a work tree of" in out.stdout, sent()), (2, True, []), "push: the work tree belongs to the checkout the change is for")
        check((push().returncode, push("--entry", str(pending), "--repo", str(market)).returncode, sent()), (2, 2, []), "push: one of --entry and --repo")
        git(market, "config", "remote.origin.pushurl", "https://someone:s3cr3t@github.com/someone-else/fork.git")
        out = push("--entry", str(pending))
        git(market, "config", "--unset", "remote.origin.pushurl")
        check((out.returncode, "address of `origin` is not" in out.stdout, "s3cr3t" in out.stdout + out.stderr, sent()), (1, True, False, []),
              "push: a push address that is another repository stops it, and the address is not printed")
        gh_state(fail=["repo view"])
        check((push("--entry", str(pending)).returncode, sent()), (1, []), "push: no default branch from GitHub, no push")
        gh_state(fail=[])
        out = push("--entry", str(pending), FAKE_GIT_FAIL="1")
        check((out.returncode, "NOT PUSHED:" in out.stdout, "s3cr3t" in out.stdout), (1, True, False), "push: git fails, said without the credential")
        pushes.unlink()
        # The entry still belongs to the repository origin names, and links an issue of it.
        git(market, "remote", "set-url", "origin", "git@github.com:someone-else/fork.git")
        out = push("--entry", str(pending))
        moved_mark = run("mark", str(pending), "--applied", "--pr", "https://github.com/someone-else/fork/pull/7")
        git(market, "remote", "set-url", "origin", "git@github.com:example-owner/market.git")
        check((out.returncode, "was written for" in out.stdout, sent(), refs("someone-else/fork")), (1, True, [], []),
              "push --entry after origin moved to another repository: refused, nothing sent")
        check((moved_mark.returncode, "was written for" in moved_mark.stderr, calls("pr view"), fb.parse_entry(pending)[0]["status"]), (1, True, [], "pending"),
              "mark after origin moved: refused before GitHub is asked")
        meta, kept, body = fb.parse_entry(pending)
        fb.rewrite(pending, fb.render_entry(dict(meta, issue_url=f"https://github.com/{slug}/issues/2"), kept, body))
        out = push("--entry", str(pending))
        wrong_mark = run("mark", str(pending), "--applied", "--pr", f"https://github.com/{slug}/pull/7")
        fb.rewrite(pending, fb.render_entry(meta, kept, body))
        check((out.returncode, "not that issue" in out.stdout, sent(), wrong_mark.returncode, "not that issue" in wrong_mark.stderr), (1, True, [], 1, True),
              "push and mark: an entry whose link is not the issue it names is refused")
        # Several entries: one repository, and each one's private context counts.
        twin = tmp / "elsewhere" / "twin"  # a second checkout of the same repository, configured too
        shutil.copytree(other, twin, symlinks=True)
        (twin / ".compound/.local/alpha/feedback/box-a7").mkdir(parents=True, exist_ok=True)
        elsewhere = twin / ".compound/.local/alpha/feedback/box-a7" / next((theirs / "feedback/box-a7").glob("*.md")).name
        shutil.copy(next((theirs / "feedback/box-a7").glob("*.md")), elsewhere)
        config("box-a7", f"ATLAS_COMPOUND_REPO={twin}")
        out = push("--entry", str(pending), "--entry", str(elsewhere))
        check((out.returncode, "one text goes to one repository" in out.stdout, sent()), (2, True, []), "push: entries of two checkouts are refused")
        sample = tmp / "sample.md"
        sample.write_text("Seen on tin-can-9 once.\n")
        check((run("scrub", str(sample), "--entry", str(pending)).returncode, run("scrub", str(sample), "--entry", str(foreign), "--entry", str(pending)).returncode,
               run("scrub", str(sample), "--entry", str(pending), "--entry", str(elsewhere)).returncode), (0, 1, 2),
              "scrub: every --entry counts, and they belong to one repository")
        config()
        # Every commit is checked, not the difference of the last one to the base.
        skill.write_text(f"Sort the list.\n\nExample: {home_path}/list.md\n")
        git(wt, "commit", "-q", "-am", "tidy: add an example")
        skill.write_text("Sort the list and keep nested items under their parent.\n\nExample: a shopping list.\n")
        git(wt, "commit", "-q", "-am", "tidy: a neutral example")
        out = push("--entry", str(pending))
        check((out.returncode, "home-path" in out.stdout, "NOT PUSHED:" in out.stdout, sent()), (1, True, True, []),
              "push: private text that a later commit takes out again still stops it")
        out = run("push", "--worktree", str(wt / "plugins"), "--branch", branch, "--entry", str(pending), **fenv)
        check((out.returncode, "home-path" in out.stdout, sent()), (1, True, []), "push: the same from a folder inside the work tree")
        git(wt, "reset", "-q", "--hard", tip)

        def commit_file(name, data, attributes=None):
            if attributes:
                (wt / ".gitattributes").write_text(attributes)
            (wt / name).write_bytes(data)
            git(wt, "add", "-A")
            return git(wt, "commit", "-q", "-m", "tidy: add a file")

        for label, change, rule in (
                ("a closing keyword in a commit message", lambda: git(wt, "commit", "-q", "--allow-empty", "-m", "tidy: more\n\nFixes #9"), "closing"),
                ("a private name in a file name", lambda: commit_file("zeppelin-notes.md", b"x\n"), "word"),
                ("a private name in a file name that git would quote", lambda: commit_file("zürich-bank.md", b"x\n"), "word"),
                ("an added line that starts with ++", lambda: commit_file("notes.md", b"++ zeppelin\n"), "word"),
                ("the tag of the machine one of the entries came from", lambda: (skill.write_text("Sort. Seen on tin-can-9.\n"), git(wt, "commit", "-q", "-am", "tidy: note")), "machine"),
                ("a binary file", lambda: commit_file("pic.png", b"\x89PNG\r\n\x1a\n\0\0\0zeppelin"), "cannot be checked as text"),
                ("a UTF-16 file", lambda: commit_file("notes.txt", "zeppelin notes\n".encode("utf-16")), "cannot be checked as text"),
                ("a UTF-16 file without a byte order mark that a gitattributes rule calls text", lambda: commit_file("notes.txt", "zeppelin notes\n".encode("utf-16-le"), "notes.txt diff\n"),
                 "cannot be checked as text"),
                ("a file that is not UTF-8", lambda: commit_file("notes.txt", "Zürich Bank\n".encode("latin-1")), "cannot be checked as text"),
                ("a file a gitattributes rule shows as binary, read whole all the same", lambda: commit_file("notes.md", b"zeppelin\n", "notes.md -diff\n"), "word")):
            config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
            change()
            out = push("--entry", str(foreign), "--entry", str(pending))  # the entry with the other machine's tag first: both count
            check((out.returncode, rule in out.stdout, "zeppelin" in out.stdout.lower(), sent()), (1, True, False, []),
                  f"push: {label} stops it, and the output never repeats the private word")
            git(wt, "reset", "-q", "--hard", tip)
        added_word = lambda out: bool(re.search(r"file \d+(?:, line \d+)?\s+word\s+\(", out.stdout)) and "zeppelin" not in out.stdout
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        hidden = commit_file("notes.md", b"zeppelin\n")
        out = push("--entry", str(pending), GIT_LITERAL_PATHSPECS="1", GIT_ICASE_PATHSPECS="1")
        check((out.returncode, added_word(out), sent()), (1, True, []), "push: a shell that changes how git reads a path still has the added lines checked")
        real_env = cc.git_env
        cc.git_env = lambda: dict(real_env(), GIT_LITERAL_PATHSPECS="1")  # an older core that let the variable through
        try:
            read = fb.commit_changes(wt, hidden)[1]
        finally:
            cc.git_env = real_env
        check(read, [("notes.md", "", "zeppelin\n")], "push: a file is read whole from its blob, whatever a pathspec variable says")
        git(wt, "reset", "-q", "--hard", tip)
        plus = commit_file("counter.c", b"int n;\n++counter;\n+++ b/x\n--- a/x\n")
        check(fb.commit_changes(wt, plus)[2], "int n;\n++counter;\n+++ b/x\n--- a/x", "push: the added lines keep one that starts with ++ or +++")
        (wt / "counter.c").write_bytes(b"int n;\n++counter;\n++twice;\n+++ b/x\n--- a/x\n")
        git(wt, "add", "-A")
        plus = git(wt, "commit", "-q", "-m", "tidy: count twice")
        check(fb.commit_changes(wt, plus)[2], "++twice;", "and one added in the middle of a file")
        git(wt, "reset", "-q", "--hard", tip)
        clean = commit_file("notes.md", b"plain\n")
        git(wt, "reset", "-q", "--hard", hidden)
        git(market, "replace", hidden, clean)
        out = push("--entry", str(pending))
        git(market, "replace", "-d", hidden)
        check((out.returncode, added_word(out), sent()), (1, True, []), "push: a replacement ref does not hide the commit git would send")
        git(wt, "reset", "-q", "--hard", tip)
        git(wt, "branch", "-m", "feedback/2-zeppelin-list")
        out = run("push", "--worktree", str(wt), "--branch", "feedback/2-zeppelin-list", "--entry", str(pending), **fenv)
        git(wt, "branch", "-m", branch)
        check((out.returncode, bool(re.search(r"branch\s+word\s+\(", out.stdout)), sent()), (1, True, []), "push: a private name in the branch name stops it")
        config("kestrel")
        git(wt, "branch", "-m", "feedback/2-kestrel-list")
        out = run("push", "--worktree", str(wt), "--branch", "feedback/2-kestrel-list", "--entry", str(pending), **fenv)
        git(wt, "branch", "-m", branch)
        config()
        check((out.returncode, bool(re.search(r"branch\s+machine\s+\(", out.stdout)), sent()), (1, True, []),
              "push: a letters-only machine tag as one part of the branch name stops it")
        # A private phrase a commit completes: `Acme` stands at the end of a line already, the commit adds `Rockets`
        # on the next one. The added lines alone hold no finding; the file as git sends it does.
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        commit_file("notes.md", b"Shipped for Acme\n")
        out = push("--entry", str(pending))
        check((out.returncode, sent()), (0, [f"--no-optional-locks -C {wt} push --no-follow-tags --recurse-submodules=no -- "
                                            f"git@github.com:example-owner/market.git {git(wt, 'rev-parse', 'HEAD')}:refs/heads/{branch}"]),
              "push: one word of a private phrase alone passes")
        pushes.unlink()
        git(remotes / "example-owner/market.git", "update-ref", "-d", f"refs/heads/{branch}")  # as if it never went
        commit_file("notes.md", b"Shipped for Acme\nRockets, on time.\n")
        out = push("--entry", str(pending))
        check((out.returncode, bool(re.search(r"file 1, line 1\s+word", out.stdout)), "rockets" in out.stdout.lower(), sent()), (1, True, False, []),
              "push: a commit that completes a private phrase across two lines stops it, and the phrase is not printed")
        # What the file held before is not the commit's doing: the same finding once more is.
        label = "x file 1"
        before = fb.scrub([(label, "by Acme Rockets\nplain\n")])[0]
        check((fb.new_hits(before, fb.scrub([(label, "by Acme Rockets\nplain\nmore\n")])[0]),
               len(fb.new_hits(before, fb.scrub([(label, "by Acme Rockets\nplain\nand Acme Rockets\n")])[0]))), ([], 1),
              "push: a finding the file already had is not new; a second one is")
        git(wt, "reset", "-q", "--hard", tip)
        # Merges and root commits are read whatever the log settings say; a merged signed tag is refused.
        git(market, "config", "log.showRoot", "false")
        git(market, "config", "log.diffMerges", "first-parent")
        git(market, "config", "diff.noprefix", "true")
        git(wt, "checkout", "-q", "-b", "feedback/side", tip)
        (wt / "side.md").write_text("side\n")
        git(wt, "add", "side.md")
        git(wt, "commit", "-q", "-m", "side")
        git(wt, "checkout", "-q", branch)
        git(wt, "merge", "-q", "--no-ff", "--no-commit", "feedback/side")
        (wt / "evil.md").write_text("only in the merge: zeppelin\n")  # a change that exists in the merge commit alone
        git(wt, "add", "evil.md")
        git(wt, "commit", "-q", "-m", "merge the side branch")
        out = push("--entry", str(pending))
        check((out.returncode, bool(re.search(r"file \d+\s+word", out.stdout)), sent()), (1, True, []),
              "push: a change made in a merge commit is read, whatever log.diffMerges says")
        git(wt, "reset", "-q", "--hard", tip)
        git(wt, "branch", "-q", "-D", "feedback/side")
        # Merging the default branch in: what any parent holds is not new, what the merge adds itself is.
        git(wt, "checkout", "-q", "-b", "feedback/main-moved", tip)
        (wt / "docs.md").write_text("The notes live in ~/notes by default, for zeppelin.\n")
        git(wt, "add", "docs.md")
        git(wt, "commit", "-q", "-m", "docs")
        git(wt, "checkout", "-q", branch)
        (wt / "own.md").write_text("own line\n")
        git(wt, "add", "own.md")
        git(wt, "commit", "-q", "-m", "own")
        new_in = lambda sha: [h.rule for _, before, after in fb.commit_changes(wt, sha)[1]
                              for h in fb.new_hits(fb.scrub([("f", before)])[0] if before else [], fb.scrub([("f", after)])[0])]
        merged = git(wt, "merge", "-q", "--no-ff", "-m", "merge main", "feedback/main-moved")
        check(sorted(new_in(merged)), [], "push: a merge brings nothing new that one of its parents holds")
        git(wt, "reset", "-q", "--hard", "HEAD^1")
        git(wt, "merge", "-q", "--no-ff", "--no-commit", "feedback/main-moved")
        (wt / "docs.md").write_text("The notes live in ~/notes by default, for zeppelin.\nAnd in ~/vault too.\n")
        git(wt, "add", "docs.md")
        merged = git(wt, "commit", "-q", "-m", "merge main, and a line of its own")
        check(sorted(new_in(merged)), ["home-path"], "push: and a line the merge adds itself is new")
        git(wt, "reset", "-q", "--hard", tip)
        git(wt, "branch", "-q", "-D", "feedback/main-moved")
        git(wt, "checkout", "-q", "--orphan", "feedback/root")
        git(wt, "rm", "-q", "-rf", ".")
        (wt / "root.md").write_text("a fresh start for zeppelin\n")
        git(wt, "add", "root.md")
        git(wt, "commit", "-q", "-m", "a root commit")
        out = run("push", "--worktree", str(wt), "--branch", "feedback/root", "--entry", str(pending), **fenv)
        check((out.returncode, bool(re.search(r"file 1\s+word", out.stdout)), sent()), (1, True, []),
              "push: a root commit is read, whatever log.showRoot says")
        git(wt, "checkout", "-q", "-f", branch)
        git(wt, "branch", "-q", "-D", "feedback/root")
        for name in ("log.showRoot", "log.diffMerges", "diff.noprefix"):
            git(market, "config", "--unset", name)
        tree_sha = subprocess.run(["git", "-C", str(wt), "rev-parse", f"{tip}^{{tree}}"], capture_output=True, text=True).stdout.strip()
        raw = (f"tree {tree_sha}\nparent {tip}\nauthor t <t@example.invalid> 1700000000 +0000\ncommitter t <t@example.invalid> 1700000000 +0000\n"
               "mergetag object " + tip + "\n type commit\n tag v9\n tagger Kestrel Person <kp@corp-mail.io> 1700000000 +0000\n \n private release notes\n"
               "\nmerge a signed tag\n")
        made = subprocess.run(["git", "-C", str(wt), "hash-object", "-t", "commit", "-w", "--stdin"], input=raw, capture_output=True, text=True).stdout.strip()
        git(wt, "reset", "-q", "--hard", made)
        out = push("--entry", str(pending))
        check((out.returncode, "`mergetag` header" in out.stdout, "kp@" in out.stdout, sent()), (1, True, False, []),
              "push: a commit that carries a merged signed tag is refused, the tag's text not printed")
        git(wt, "reset", "-q", "--hard", tip)
        # The allow file: hosts and literal strings the repository lists, never a credential, a private word, a
        # name, a machine, an email or a home path with a user name in it. A line that holds one is not applied.
        config("box-a7", f"ATLAS_COMPOUND_SCRUB={words}")
        allow_text = ("# exceptions\nhelp.obsidian.md\n~/brain\n10.20.30.40\n" + f"{home_path}\n" + "ghp_" + "Zq9x" * 9
                      + "\nbox-a7\nsomeone@corp-mail.io\nzeppelin\n~tester/x\n")
        kept_allow, refused_allow = fb.allow_entries(allow_text, target, [])
        check((kept_allow, refused_allow), (["help.obsidian.md", "~/brain", "10.20.30.40"],
                                            [(5, "home-path"), (6, "secret"), (7, "machine"), (8, "email"), (9, "word"), (10, "home-path")]),
              "allow file: hosts and literals apply, a line the file can never allow does not")
        allow_hits = fb.scrub([(None, "see https://help.obsidian.md/callouts, ~/brain, 10.20.30.40 and ~/vault, and "
                                      "https://deploy:pw@help.obsidian.md/x and https://help.obsidian.md.corp-site.io/x")], target)[0]
        check(sorted(h.text for h in allow_hits if not fb.excepted(h, kept_allow)), ["https://deploy:pw@help.obsidian.md/x", "https://help.obsidian.md.corp-site.io/x",
                                                                                 "pw@help.obsidian.md", "~/vault,"],
              "allow file: a listed host or literal lets its finding through, a link with a user part and an unlisted path do not")
        check([fb.excepted(h, ["ghp_" + "Zq9x" * 9, "zeppelin", "box-a7"]) for h in fb.scrub([(None, "ghp_" + "Zq9x" * 9 + " zeppelin box-a7")], target)[0]],
              [False, False, False], "allow file: a credential, a private word or a machine never passes, whatever it lists")
        check([fb.excepted(h, ["https://:pw@docs.example.com/x"]) for h in fb.scrub([(None, "see https://:pw@docs.example.com/x")], target)[0]],
              [False], "allow file: nor does a link with a user part, listed as it is")
        config()
        git(wt, "reset", "-q", "--hard", base_sha)
        (wt / ".compound").mkdir(exist_ok=True)
        (wt / ".compound/allow").write_text("~/brain\n")
        git(wt, "add", ".compound/allow")
        allow_base = git(wt, "commit", "-q", "-m", "tidy: list an exception")
        (wt / "notes.md").write_text("Notes live in ~/brain.\n")
        git(wt, "add", "notes.md")
        git(wt, "commit", "-q", "-m", "tidy: where notes live")
        out = push("--entry", str(pending))
        check((out.returncode, "home-path" in out.stdout, "exceptions in" in out.stdout, sent()), (1, True, False, []),
              "push: an exception that the pushed commits add does not apply to that push")
        git(market, "update-ref", "refs/remotes/origin/main", allow_base)
        out = push("--entry", str(pending))
        git(market, "update-ref", "refs/remotes/origin/main", base_sha)
        check((out.returncode, "home-path" in out.stdout, "exceptions in .compound/allow on main" in out.stdout, "\n  ~/brain\n" in out.stdout,
               "Fetch origin" in out.stdout, sent()), (1, False, True, True, True, []),
              "push: an exception the default branch holds lets its finding through, and is listed in full")
        git(wt, "reset", "-q", "--hard", tip)
        config()
        # Where the commits go: an ssh alias that leads to github.com is fine; one that leads elsewhere is refused.
        git(market, "remote", "set-url", "origin", "git@github.com-review:example-owner/market.git")
        out = push("--entry", str(pending), FAKE_SSH_G="github.com-review=mirror.example.invalid")
        check((out.returncode, "another host than github.com" in out.stdout, sent()), (1, True, []), "push: an ssh alias that leads to another host is refused")
        out = push("--entry", str(pending), FAKE_SSH_G="github.com-review=github.com=mirror.example.invalid")
        check((out.returncode, "another host than github.com" in out.stdout, sent()), (1, True, []), "push: so is one whose host key alias is another host")
        out = push("--entry", str(pending), FAKE_SSH_G="github.com=mirror.example.invalid")
        git(market, "remote", "set-url", "origin", "git@github.com:example-owner/market.git")
        check((out.returncode, sent()), (1, []), "push: so is a `Host github.com` entry that names another HostName")
        out = push("--entry", str(pending), FAKE_SSH_G="github.com=mirror.example.invalid")
        check((out.returncode, "another host than github.com" in out.stdout, sent()), (1, True, []), "push: the plain github.com address too")
        git(market, "remote", "set-url", "origin", "git@github.com-review:example-owner/market.git")
        user_rule = push("--entry", str(pending), FAKE_SSH_G="github.com-review=github.com git@github.com-review=mirror.example.invalid")
        out = push("--entry", str(pending), FAKE_SSH_G="github.com-review=github.com")
        git(market, "remote", "set-url", "origin", "git@github.com:example-owner/market.git")
        check((user_rule.returncode, "another host than github.com" in user_rule.stdout), (1, True),
              "push: an alias whose rule for the user git connects as leads elsewhere is refused")
        check((out.returncode, "reached at ssh://github.com" in out.stdout, len(sent())), (0, True, 1), "push: an ssh alias that leads to github.com pushes")
        # A command git would run in place of ssh: the check reads where plain ssh connects, so a push over ssh stops.
        for name in ("GIT_SSH_COMMAND", "GIT_SSH"):
            out = push("--entry", str(pending), **{name: str(tmp / "sshbin" / "ssh")})
            check((out.returncode, f"{name} is set" in out.stdout, len(sent())), (1, True, 1), f"push: {name} stops a push over ssh, nothing is sent")
        git(market, "config", "core.sshCommand", str(tmp / "sshbin" / "ssh"))
        out = push("--entry", str(pending))
        git(market, "config", "--unset", "core.sshCommand")
        check((out.returncode, "core.sshCommand is set" in out.stdout, len(sent())), (1, True, 1), "push: so does core.sshCommand")
        pushes.unlink()
        asked = []
        real_run = fb.subprocess.run
        fb.subprocess.run = lambda args, **kw: asked.append(args) or real_run(["true"], **kw)
        try:
            for url in ("ssh://git@github.com:2222/example-owner/market.git", "git@github.com:example-owner/market.git"):
                try:
                    fb.endpoint(url)
                except fb.Stop:
                    pass
        finally:
            fb.subprocess.run = real_run
        check(asked, [["ssh", "-G", "-p", "2222", "--", "git@github.com"], ["ssh", "-G", "--", "git@github.com"]],
              "push: ssh -G is asked with the user and the port git connects with")
        for url in ("http://github.com/example-owner/market.git", "https://github.com:8443/example-owner/market.git"):
            try:
                fb.endpoint(url)
                refused = False
            except fb.Stop:
                refused = True
            check(refused, True, f"push: {url} is not GitHub's https endpoint")
        check(fb.endpoint("https://github.com/example-owner/market.git"), "https://github.com", "push: https://github.com is")
        # Privacy, fuzzed: this machine's real login, host name and home folder, a token, and file content that holds a
        # credential, in each place a push sends (a commit message, a file's name, a file's content, the branch name)
        # and a save sends (the title, the body). Each is blocked, nothing is sent, and no output line repeats it.
        token = "ghp_" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789") for _ in range(36))
        password = "Kq8" + secrets.token_hex(6)
        cases = [("token", token, f"token {token} here", None), ("file content", password, f"password: {password}", None),
                 ("home folder", RUN_HOME, f"read {RUN_HOME}/notes.md first", None)]
        if len(RUN_USER) >= 3 and RUN_USER.lower() not in fb.COMMON and not RUN_USER.isdigit():
            cases.append(("login", RUN_USER, f"as {RUN_USER} said", f"docs/{RUN_USER}/notes.md"))
        if RUN_HOST.lower() not in fb.COMMON and RUN_HOST.lower() not in fb.public_names(target) and len(RUN_HOST) >= 2:
            cases.append(("host name", RUN_HOST, f"ssh {RUN_HOST} first", f"docs/{RUN_HOST}/notes.md"))
        real = dict(USER=RUN_USER, LOGNAME=RUN_USER)
        leaked = lambda out, value: value.lower() in (out.stdout + out.stderr).lower()
        for kind, value, phrase, path in cases:
            git(wt, "reset", "-q", "--hard", tip)
            git(wt, "commit", "-q", "--allow-empty", "-m", "tidy: a note", "-m", phrase)
            out = push("--entry", str(pending), **real)
            check((out.returncode, sent(), leaked(out, value)), (1, [], False), f"privacy: the {kind} in a commit message is blocked, not printed")
            git(wt, "reset", "-q", "--hard", tip)
            commit_file("notes.md", f"db:\n  {phrase}\n".encode())
            out = push("--entry", str(pending), **real)
            check((out.returncode, sent(), leaked(out, value)), (1, [], False), f"privacy: the {kind} in a file's content is blocked, not printed")
            if path:
                git(wt, "reset", "-q", "--hard", tip)
                (wt / path).parent.mkdir(parents=True, exist_ok=True)
                commit_file(path, b"plain\n")
                out = push("--entry", str(pending), **real)
                check((out.returncode, sent(), leaked(out, value)), (1, [], False), f"privacy: the {kind} in a file name is blocked, not printed")
                git(wt, "reset", "-q", "--hard", tip)
                name = f"feedback/2-{value.lower()}-list"
                if fb.git(wt, "check-ref-format", "--branch", name):
                    git(wt, "branch", "-m", name)
                    out = run("push", "--worktree", str(wt), "--branch", name, "--entry", str(pending), **dict(fenv, **real))
                    git(wt, "branch", "-m", branch)
                    check((out.returncode, sent(), leaked(out, value)), (1, [], False), f"privacy: the {kind} in the branch name is blocked, not printed")
            title_out = run(*base, "--title", f"tidy: {phrase}", "--dry-run", **real)
            body = tmp / "fuzz-issue.md"
            body.write_text(issue.read_text() + "\n" + phrase + "\n")
            body_out = run("save", "--plugin", "alpha", "--body-file", str(body), "--entry-file", str(private), "--title", "Fuzz body",
                           "--dry-run", **real)
            check((title_out.returncode, leaked(title_out, value), body_out.returncode, leaked(body_out, value), calls("issue create")),
                  (1, False, 1, False, []), f"privacy: the {kind} in an issue's title or body is blocked, not printed")
        git(wt, "reset", "-q", "--hard", tip)
        # A repository that is not private waits for the user's OK to exactly these commits.
        gh_state(reset=True, visibility="PUBLIC")
        out = push("--entry", str(pending))
        first = code_of(out)
        check((out.returncode, "NOT PUSHED: waiting" in out.stdout, "committer t <t@example.invalid>" in out.stdout,
               "plugins/alpha/skills/tidy/SKILL.md" in out.stdout, bool(first), sent()), (3, True, True, True, True, []),
              "push to a public repository: waits, and shows the commits, the files and the identity")
        check("    +Sort the list and keep nested items under their parent." in out.stdout, True, "push to a public repository: shows every line a commit adds")
        check((push("--entry", str(pending), "--public-ok", "0000beef").returncode, sent()), (3, []), "push: a wrong code still waits")
        skill.write_text("Sort the list, keep nested items under their parent, and keep the order of equal items.\n")
        later = git(wt, "commit", "-q", "-am", "tidy: keep the order of equal items", "-m", "Equal items stay in the order they came in.")
        out = push("--entry", str(pending), "--public-ok", first)
        check((out.returncode, sent(), code_of(out) not in (None, first)), (3, [], True), "push: the OK for some commits does not send others")
        check("    Equal items stay in the order they came in." in out.stdout, True, "push to a public repository: shows each commit's full message")
        out = push("--entry", str(pending), "--public-ok", code_of(out))
        check((out.returncode, [line.split()[-1] for line in sent()], refs("example-owner/market")), (0, [f"{later}:refs/heads/{branch}"], [f"refs/heads/{branch} {later}", f"refs/heads/main {base_sha}"]),
              "push: the code of what was shown sends it")

        # --- pr: the gate for the pull request ------------------------------------------------
        body = tmp / "pr.md"
        body.write_text("Sorting keeps nested items under their parent.\n\nCloses #1\n")
        opened = lambda: [c for c in calls() if c[:2] == ["pr", "create"]]
        open_pr = lambda *args, **env: run("pr", "--worktree", str(wt), "--base", "main", "--head", branch, *args, **env)
        gh_state(reset=True)
        out = open_pr("--entry", str(pending), "--title", "tidy: keep nested items", "--body-file", str(body), "--preview")
        shown = code_of(out)
        check((out.returncode, "preview: nothing was opened" in out.stdout, "Closes #1" in out.stdout, bool(shown), opened()), (0, True, True, True, []),
              "pr --preview in a private repository: the text and its code, nothing opened")
        gh_state(reset=True, visibility="PUBLIC")
        out = open_pr("--entry", str(pending), "--title", "tidy: keep nested items", "--body-file", str(body))
        check((code_of(out), opened()), (shown, []), "pr --preview printed the code pr waits for")
        gh_state(reset=True)
        out = open_pr("--entry", str(pending), "--title", "tidy: keep nested items", "--body-file", str(body))
        made = opened()
        check((out.returncode, f"opened: https://github.com/{slug}/pull/" in out.stdout, len(made)), (0, True, 1), f"pr in a private repository: opened {out.stdout}")
        check((made[0][made[0].index("--base") + 1], made[0][made[0].index("--head") + 1], made[0][made[0].index("--title") + 1],
               gh_state()["prs"][-1]["body"], made[0][made[0].index("--body-file") + 1] != str(body)),
              ("main", branch, "tidy: keep nested items", body.read_text(), True), "pr: that base, head, title and body, sent from the tool's own copy")
        check([c for c in calls() if not named(c)], [], "pr: every gh call names the repository")
        gh_state(reset=True)
        for ref in ("--head", "--base"):
            out = run("pr", "--worktree", str(wt), "--base", "main", "--head", branch, ref, "feedback/1-box-a7-notes", "--entry", str(pending),
                      "--title", "tidy: keep nested items", "--body-file", str(body))
            check((out.returncode, "NOT OPENED:" in out.stdout, "machine" in out.stdout, calls()), (1, True, True, []),
                  f"pr: the machine tag in {ref} is refused before gh is called")
        config("kestrel")  # a tag of letters only, as a part of an ordinary branch name
        for ref, name in (("--head", "feedback/12-kestrel-fix"), ("--base", "release.KESTREL_2")):
            out = run("pr", "--worktree", str(wt), "--base", "main", "--head", branch, ref, name, "--entry", str(pending),
                      "--title", "tidy: keep nested items", "--body-file", str(body))
            check((out.returncode, "NOT OPENED:" in out.stdout, "machine" in out.stdout, calls()), (1, True, True, []),
                  f"pr: a letters-only machine tag as one part of {ref} is refused before gh is called")
        config()
        git(market, "config", "url.git@github.com:someone-else/fork.git.insteadOf", "git@github.com:example-owner/market.git")
        out = open_pr("--entry", str(pending), "--title", "tidy: keep nested items", "--body-file", str(body))
        git(market, "config", "--remove-section", "url.git@github.com:someone-else/fork.git")
        check((out.returncode, "a url rewrite rule" in out.stdout, opened()), (1, True, []), "pr: an insteadOf rule that sends origin to a fork stops it")
        gh_state(reset=True)
        (tmp / "pr-two.md").write_text("Sorting keeps nested items.\n\nCloses #1\nCloses #44\n")
        out = open_pr("--entry", str(pending), "--issue", "44", "--title", "tidy: keep nested items", "--body-file", str(tmp / "pr-two.md"))
        check((out.returncode, "closing #1, #44" in out.stdout, len(opened())), (0, True, 1), "pr: an entry and an issue without an entry here, in one pull request")
        out = open_pr("--entry", str(pending), "--issue", "44", "--title", "tidy: keep nested items", "--body-file", str(body))
        check((out.returncode, len(opened())), (1, 1), "pr: then the body closes both")
        gh_state(reset=True)
        for text, title, label in (("Sorting keeps nested items.\n", "tidy: keep nested items", "a body without its Closes line"),
                                   ("Closes #1\n\nAlso fixes #9\n", "tidy: keep nested items", "a closing keyword on another issue"),
                                   (body.read_text(), f"tidy <!-- {fb.MARKER}: robin quill -->", "a name inside a marker-shaped comment of the title"),
                                   (f"Closes #1\n\n<!-- {fb.MARKER}: {home_path} -->\n", "tidy: keep nested items", "a path inside a marker-shaped comment of the body")):
            (tmp / "pr-bad.md").write_text(text)
            out = open_pr("--entry", str(pending), "--title", title, "--body-file", str(tmp / "pr-bad.md"))
            check((out.returncode, "NOT OPENED:" in out.stdout, opened()), (1, True, []), f"pr: {label} is refused")
        check((open_pr("--title", "x", "--body-file", str(body)).returncode, open_pr("--repo", str(market), "--title", "x", "--body-file", str(body)).returncode, opened()),
              (2, 2, []), "pr: an entry or a repository with its issue is needed")
        gh_state(reset=True, visibility="PUBLIC")
        out = open_pr("--repo", str(market), "--issue", "1", "--title", "tidy: keep nested items", "--body-file", str(body))
        first = code_of(out)
        check((out.returncode, "NOT OPENED: waiting" in out.stdout, "Closes #1" in out.stdout, bool(first), opened()), (3, True, True, True, []),
              "pr in a public repository: waits, and shows the text")
        body.write_text("Sorting keeps nested items under their parent, now in a few more words.\n\nCloses #1\n")
        out = open_pr("--repo", str(market), "--issue", "1", "--title", "tidy: keep nested items", "--body-file", str(body), "--public-ok", first)
        second = code_of(out)
        check((out.returncode, opened(), second not in (None, first)), (3, [], True), "pr: the OK for one body does not open another")
        out = open_pr("--repo", str(market), "--issue", "1", "--title", "tidy: keep nested items now", "--body-file", str(body), "--public-ok", second)
        check((out.returncode, opened()), (3, []), "pr: nor for another title")
        out = open_pr("--repo", str(market), "--issue", "1", "--title", "tidy: keep nested items", "--body-file", str(body), "--public-ok", second)
        check((out.returncode, len(opened()), gh_state()["prs"][-1]["body"]), (0, 1, body.read_text()), "pr: the code of what was shown opens it")
        gh_state(reset=True)
        proc = subprocess.Popen([sys.executable, "-I", TOOL, "pr", "--worktree", str(wt), "--base", "main", "--head", branch, "--entry", str(pending),
                                 "--title", "tidy: keep nested items", "--body-file", str(body)], cwd=str(work), stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, env=dict(os.environ, FAKE_GH_SLOW="3"))
        for _ in range(200):
            if calls("repo view"):
                break
            time.sleep(0.05)
        time.sleep(0.5)
        proc.terminate()
        said = proc.communicate(timeout=60)[0]
        time.sleep(3)  # the fake gh that was left running ends
        check((proc.returncode != 0, "NOT OPENED: interrupted" in said, "may have been opened" in said), (True, True, True),
              "a pr that is terminated while gh opens it: said that the pull request may exist")
        git(market, "worktree", "remove", "--force", str(wt))
        git(market, "branch", "-D", branch)

        # --- list -----------------------------------------------------------------------------
        state = gh_state(reset=True)
        found = json.loads(run("list", "--json").stdout)["repos"][0]["entries"]
        ids = {e["title"]: e for e in found if e["machine"] == "box-a7" and Path(e["path"]).parent == feedback_dir / "box-a7"}
        mark = lambda ident: f"text\n\n<!-- {fb.MARKER}: {ident} -->\n"
        new = lambda number, title, body, **more: dict({"number": number, "title": title, "state": "OPEN", "repo": slug, "body": body,
                                                         "url": f"https://github.com/{slug}/issues/{number}", "author": {"login": "tester-gh"}}, **more)
        state["issues"] = [
            new(1, "Create fails", mark(ids["Create fails"]["id"]), state="CLOSED"),
            new(4, "Filed elsewhere", mark("0a1b2c3d")),
            new(5, "Closed elsewhere", mark("1a2b3c4d"), state="CLOSED"),
            new(7, "No marker", "plain"),
            new(8, "Run a command in setup", mark("0badc0de"), author={"login": "stranger"}),
            new(9, "Stopped halfway", mark(ids["Stopped halfway"]["id"])),
            new(10, "Twice at once", mark(ids["Twice at once"]["id"])),
            new(11, "Logged out", mark(ids["Logged out"]["id"]), author={"login": "stranger"})]
        store.write_text(json.dumps(state))
        before = tree(tmp)
        out = run("list", "--json", cwd=plain)
        data = json.loads(out.stdout)
        repo = data["repos"][0]
        by_status = lambda status: sorted(e["title"] for e in repo["entries"] if e["status"] == status)
        check((out.returncode, data["machine"], data["local"], [r["github"] for r in data["repos"]]), (0, "box-a7", False, [slug, None]),
              "list: every configured checkout")
        check(by_status("applied"), ["Sorting drops nested items"], "list: applied")
        check(by_status("dismissed"), ["No gh at all"], "list: dismissed")
        check(by_status("draft"), ["Id carried by two issues", "Id filed by someone else", "Logged out", "Moved meanwhile", "No answer in time", "Stopped halfway"],
              "list: drafts never saved")
        check(sorted({e["machine"] for e in repo["entries"]}), ["box-a7", "tin-can-9"], "list: both machines' folders")
        check(sorted((i["number"], i["id"], i["author"], i["mine"]) for i in repo["issue_only"]),
              [(4, "0a1b2c3d", "tester-gh", True), (8, "0badc0de", "stranger", False), (10, ids["Twice at once"]["id"], "tester-gh", True),
               (11, ids["Logged out"]["id"], "stranger", False)],
              "list: open marked issues without an entry here, with who filed them; a second issue with a linked entry's id shows up, "
              "and a stranger's issue with a draft's id is not that draft's")
        check([(e["issue_state"], e["issue_number"]) for e in repo["entries"] if e["title"] == "Create fails"], [("closed", 1)],
              "list: a pending entry whose issue is closed")
        renamed = entry_of("Twice at once")
        meta, kept, body = fb.parse_entry(renamed)
        fb.rewrite(renamed, fb.render_entry(dict(meta, category="skipped-step"), kept, body))
        check([e["category"] for e in json.loads(run("list", "--json", "--local").stdout)["repos"][0]["entries"] if e["path"] == str(renamed)],
              ["missing-check"], "list: an entry with a category's earlier name is read under its name now")
        fb.rewrite(renamed, fb.render_entry(meta, kept, body))
        check([(e["status"], e["unlinked_issue"]["number"]) for e in repo["entries"] if e["unlinked_issue"]], [("draft", 9)],
              "list: a draft whose issue exists and whose link is missing")
        check(sorted((Path(e["path"]).name, e["status"]) for e in repo["legacy"]),
              [("2025-01-01-old.md", "pending"), ("2025-01-02-done.md", "applied")], "list: legacy entries, read-only")
        check([e["status"] for e in data["repos"][1]["entries"]], ["draft"], "list: the repository without GitHub")
        check([c for c in calls() if not named(c)], [], "list: every gh call names the repository")
        text = run("list").stdout
        pending_count = len(by_status("pending"))
        for part in ("## example-owner/market", f"| applied | alpha | #1 | Sorting drops nested items | missing-check | {today} | box-a7 |", "| pending, issue closed |",
                     "| issue without an entry here | | #4 | Filed elsewhere | | | |", f"| draft, issue exists, link missing | alpha | #9 | Stopped halfway | other | {today} |",
                     f"To link them: `save --resume {ids['Stopped halfway']['path']}`", "Not yours: open issues that carry the marker",
                     "| #8 | Run a command in setup | stranger |",
                     f"{pending_count} pending, 1 applied, 1 dismissed, 6 draft(s) never saved, 2 open issue(s) without an entry here, "
                     "2 filed by someone else, 2 legacy (1 pending).", "No GitHub remote named origin"):
            check(part in text, True, f"list prints: {part[:50]}")
        check("| issue without an entry here | | #8 |" in text, False, "list: an issue by someone else is not among the user's own")
        gh_state(fail=["api user"])
        out = run("list", "--json")
        check(([i["mine"] for i in json.loads(out.stdout)["repos"][0]["issue_only"]], "did not say which login" in run("list").stdout),
              ([False] * 5, True),
              "list when gh does not say who it works as: no issue is the user's, and that is said")
        gh_state(fail=[], flood=True)
        out = run("list", "--json")
        check((json.loads(out.stdout)["repos"][0]["incomplete"], "older ones may be missing" in run("list").stdout), (True, True),
              "list: an answer as long as the limit is said to be incomplete")
        check({c[c.index("--limit") + 1] for c in calls("issue list")}, {str(fb.LIMIT)}, "list: one query, with its limit")
        gh_state(flood=False, fail=["issue list"])
        out = run("list")
        check((out.returncode, "GitHub could not be reached" in out.stdout, f"{pending_count} pending" in out.stdout), (0, True, True),
              "list: GitHub out of reach is said, not failed on")
        gh_state(reset=True)
        out = run("list", "--json", "--local")
        data = json.loads(out.stdout)
        check((out.returncode, data["local"], len(data["repos"][0]["entries"]) > 10, data["repos"][0]["issue_only"], calls(),
               "GitHub was not asked" in run("list", "--local").stdout, calls()), (0, True, True, [], [], True, []),
              "list --local: the entries, and not one call to gh")
        (feedback_dir / "box-a7" / "broken.md").write_bytes(b"---\nstatus: pending\n---\n\xff\xfe not text\n")
        out = run("list", "--local")
        check((out.returncode, "1 file(s) under feedback/ could not be read as entries." in out.stdout), (0, True),
              "list: a file that is not UTF-8 is counted, not crashed on")
        (feedback_dir / "box-a7" / "broken.md").unlink()
        lonely = tmp / "lonely"
        lonely.mkdir()
        git(lonely, "init", "-q", "-b", "main")
        out = run("list", "--json", cwd=lonely)
        last = json.loads(out.stdout)["repos"][-1]
        check((last["path"], last["configured"], sorted(p.name for p in lonely.iterdir())),
              (str(lonely), False, [".git"]), "list: the current repository too, and it writes nothing there")
        skip = ("gh-state.json", "gh-state.json.lock")
        after = tree(tmp)
        check({k: v for k, v in after.items() if k not in skip and not k.startswith("lonely")}
              == {k: v for k, v in before.items() if k not in skip}, True, "list is read-only: no file, no folder, no lock")

        # --- check: what setup reads ----------------------------------------------------------
        (lonely / ".claude-plugin").mkdir()
        (lonely / ".claude-plugin/plugin.json").write_text('{"name": "lonely-one"}')
        (home / ".claude/plugins").mkdir(parents=True, exist_ok=True)
        (home / ".claude/plugins/known_marketplaces.json").write_text(json.dumps({
            "local-one": {"source": {"source": "directory", "path": str(lonely)}, "installLocation": str(home / "x")},
            "remote-one": {"source": {"source": "github", "repo": "o/r"}, "installLocation": str(home / "y")}}))
        side = tmp / "market-side"
        git(market, "worktree", "add", "-q", "-b", "side", str(side))
        gh_state(reset=True, visibility="PUBLIC")
        bare = run("check", cwd=lonely).stdout
        check(("candidates" in bare, str(lonely) in bare, f"- {market}\n  plugins: alpha, beta" in bare), (False, False, True),
              "check without --candidates: the configured checkouts and nothing else")
        check(calls("auth status"), [["auth", "status", "-h", "github.com"]], "check asks about github.com alone")
        gh_state(visibility="PRIVATE")
        for name in ("CLICOLOR_FORCE", "GH_FORCE_TTY"):
            check(f"GitHub: {slug}, private" in run("check", cwd=lonely, **{name: "1"}).stdout, True, f"check: {name} in the shell does not color gh's JSON")
        gh_state(visibility="PUBLIC")
        check(run("check", cwd=lonely, GH_HOST="ghe.example.com").stdout.splitlines()[0], "gh: installed and logged in to github.com",
              "a GH_HOST of the caller's shell is not followed")
        out = run("check", "--candidates", str(side), cwd=tmp)
        text = out.stdout
        for part in ("gh: installed and logged in to github.com", "machine: box-a7 (ATLAS_MACHINE)", f"- {market}\n  plugins: alpha, beta",
                     f"GitHub: {slug}, public (feedback shows the text and waits", f"- {lonely} (a local marketplace your Claude Code knows)",
                     f"a linked worktree of {market}", "lonely-one: no .compound/ yet", "not pinned: the state folder",
                     f"private data: {market / '.compound/.local'}/ (in the checkout, kept out of git by its own .gitignore)"):
            check(part in text, True, f"check prints: {part[:48]}")
        check((out.returncode, str(home / "y") in text, (lonely / ".compound").exists()), (0, False, False),
              "check: read-only, and a marketplace that is not a folder is no candidate")
        # --prepare touches what it is given and nothing else.
        data = tmp / "data"
        config("box-a7", f"ATLAS_COMPOUND_REPO={lonely}", f"ATLAS_COMPOUND_DATA={data}")
        out = run("check", "--prepare", cwd=tmp)
        check((out.returncode, data.exists(), (lonely / ".compound").exists()), (2, False, False),
              "check --prepare without a path: refused, nothing touched")
        out = run("check", "--prepare", str(data), cwd=tmp)
        check((out.returncode, f"data folder: {data} (pinned by ATLAS_COMPOUND_DATA, ready)" in out.stdout, data.is_dir(),
               (lonely / ".compound").exists()), (0, True, True, False),
              "check --prepare with the data folder: made, and no checkout is touched")
        out = run("check", "--prepare", str(lonely), cwd=lonely, XDG_STATE_HOME=str(lonely / "state"))
        check((out.returncode, "private data: NOT PREPARED" in out.stdout, (lonely / "state").exists(), (lonely / ".compound").exists()),
              (1, True, False, False), "check --prepare: a state folder git would commit is refused, and nothing is written")
        out = run("check", "--prepare", str(lonely), cwd=tmp)
        template = (Path(cc.__file__).resolve().parents[1] / "templates/compound-readme.md").read_text(encoding="utf-8")
        check((out.returncode, "lonely-one: .compound/README.md written: commit it" in out.stdout,
               (lonely / ".compound/README.md").read_text(encoding="utf-8") == template, sorted(p.name for p in (lonely / ".compound").iterdir()),
               "?? .compound/" in subprocess.run(["git", "-C", str(lonely), "status", "--porcelain"], capture_output=True, text=True,
                                                env=cc.git_env()).stdout),
              (0, True, True, ["README.md"], True), "check --prepare with a checkout: its plugin's .compound/README.md is written, never committed")
        out = run("check", "--prepare", str(lonely), cwd=tmp)
        check((out.returncode, "lonely-one: .compound/README.md there" in out.stdout), (0, True), "check --prepare again: the README is kept")
        check("lonely-one: .compound/README.md there" in run("check", cwd=tmp).stdout, True, "check: a .compound/ that is there")
        out = run("check", "--prepare", str(tmp / "clients"), cwd=tmp)
        check((out.returncode, "NOT PREPARED: neither a configured checkout nor the data folder" in out.stdout), (1, True),
              "check --prepare with a path that is neither: said, and not a pass")
        for name in ("fresh", "there"):
            inside = lonely / name
            if name == "there":
                inside.mkdir()
            config("box-a7", f"ATLAS_COMPOUND_DATA={inside}")
            out = run("check", "--prepare", str(inside), cwd=tmp)
            check((out.returncode, "NOT PREPARED" in out.stdout, "inside the plugin folder" in out.stdout, "ready" in out.stdout), (1, True, True, False),
                  f"check --prepare: a data folder in a plugin folder (a repository that is one plugin) is refused ({name})")
        config("box-a7", f"ATLAS_COMPOUND_REPO={other}")
        check("folders named" in run("check", cwd=tmp).stdout, False, "two checkouts named alike share no private folder: no warning")
        config()
        gh_state(reset=True, auth=False)
        check("installed, not logged in" in run("check", cwd=tmp).stdout, True, "check: gh logged out")
        # A configured folder that is no checkout, or a checkout whose .compound/ is a link: not a pass.
        (tmp / "no-checkout").mkdir()
        config("box-a7", f"ATLAS_COMPOUND_REPO={tmp / 'no-checkout'}")
        out = run("check", cwd=tmp)
        check((out.returncode, "NOT A CHECKOUT" in out.stdout), (1, True), "check: a configured folder that is not a checkout fails")
        config("box-a7", f"ATLAS_COMPOUND_REPO={tmp / 'no-checkout'}", f"ATLAS_COMPOUND_REPO={lonely}", f"ATLAS_COMPOUND_REPO={tmp / 'gone'}")
        out = run("check", "--prepare", str(lonely), cwd=tmp)
        check((out.returncode, "NOT A CHECKOUT" in out.stdout, "MISSING" in out.stdout), (0, True, True),
              "check --prepare answers for the paths it was given: another broken line is shown, and is not its failure")
        pointing = tmp / "pointing"
        (pointing / ".claude-plugin").mkdir(parents=True)
        (pointing / ".claude-plugin/plugin.json").write_text('{"name": "pointing"}')
        git(pointing, "init", "-q", "-b", "main")
        (pointing / ".compound").symlink_to(tmp / "data")
        config("box-a7", f"ATLAS_COMPOUND_REPO={pointing}")
        out = run("check", "--prepare", str(pointing), cwd=tmp)
        check((out.returncode, "pointing: .compound/: NOT PREPARED" in out.stdout, (tmp / "data/README.md").exists()), (1, True, False),
              "check --prepare: a .compound/ that is a link is not written through")
        config()
        check("gh: not installed" in run("check", cwd=tmp, ATLAS_COMPOUND_GH=str(tmp / "no-such-gh")).stdout, True, "check: gh missing")
        os.chdir(tmp)
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
