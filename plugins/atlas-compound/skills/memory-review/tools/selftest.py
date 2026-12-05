"""Checks for inventory.py and backup.py: `uv run --no-project --quiet python -I selftest.py`.

Everything runs in a throwaway home folder that holds invented memories, rules and instruction
files. The real home folder, the real config and the network are never touched. An audit hook
records every file the inventory opens and every folder it lists, so "reads only its scope" and
"writes nothing" are checked on what the tool did and not only on what it printed.
"""
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import backup as bk
import inventory as inv

checks = 0
seen = {"on": False, "open": [], "list": []}

# Values shaped like secrets are put together here, at run time, so that no file of this
# repository holds one. They are invented.
TOKEN = "gh" + "p_" + "a1B2" * 9
PASSWORD = "Zx9" * 6
KEY_LINE = "-----BEGIN " + "RSA PRIVATE KEY-----"
CANARY = "canary-" + "7f3a91" + "-outside-the-scope"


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


def audit(event, args):
    if not seen["on"]:
        return
    if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
        seen["open"].append(os.path.abspath(os.fsdecode(args[0])))
    elif event in ("os.listdir", "os.scandir") and args[0] is not None:
        seen["list"].append(os.path.abspath(os.fsdecode(args[0])))


sys.addaudithook(audit)


def collect(**options):
    """Run the inventory in this process and return (result, files opened, folders listed)."""
    seen.update(on=True, open=[], list=[])
    try:
        result = inv.collect(**options)
    finally:
        seen["on"] = False
    return result, set(seen["open"]), set(seen["list"])


def cli(tool, *args, cwd=None, env=None):
    return subprocess.run([sys.executable, "-I", str(HERE / tool), *args], capture_output=True, text=True,
                          cwd=cwd, env={**os.environ, **(env or {})}, timeout=120)


def write(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True)


def snapshot(root: Path) -> dict:
    """Every path under a folder with its type, mode, size, change time, link target and, for a
    regular file that can be read, a hash of its content."""
    found = {}
    for folder, dirs, files in os.walk(root):
        for name in dirs + files:
            path = Path(folder) / name
            info = os.lstat(path)
            entry = [stat.S_IFMT(info.st_mode), stat.S_IMODE(info.st_mode), info.st_mtime_ns]
            if stat.S_ISLNK(info.st_mode):
                entry.append(os.readlink(path))
            elif stat.S_ISREG(info.st_mode):
                entry.append(info.st_size)
                if info.st_mode & 0o400 and info.st_size < 1 << 20:
                    entry.append(hashlib.sha256(path.read_bytes()).hexdigest())
            found[str(path.relative_to(root))] = entry
    return found


def by_show(result: dict) -> dict:
    return {f["show"]: f for f in result["files"]}


def ids(record: dict) -> list:
    return [e["id"] for e in record["entries"]]


def findings(result: dict, kind: str) -> list:
    return [(x["show"], x.get("line")) for x in result["findings"] if x["kind"] == kind]


GLOBAL = f"""# How to work

Keep answers short.

## Editing

- Show the plan before you edit more than three files.
  - A one-line plan is enough for a rename.

  The plan names the files.
- Run `make check` before you say a change is done.
- Deploy notes live in `~/notes/deploy.md`, old ones in `~/notes/gone.md`.
- The staging key is {TOKEN} for now.

## Commands

```
# not a heading
- not an item
```

1. First numbered rule.
2. Second numbered rule,
wrapped onto a second line.

Closing text after the list.
"""

INDEX = """# Memory index

- [Run the checks](feedback_checks.md) - run `make check` before calling a change done
- [Staging host](project_staging.md) - the staging host is `stage-2`
- [Old linter](feedback_linter.md) - the linter script moved to `tools/`
- [Gone](reference_gone.md) - a note that was deleted
"""

STAGING = "The staging host is `stage-2`. Nothing else may be deployed there on a Friday.\n"


def build_home(tmp: Path) -> dict:
    """An invented home folder: global files, a repository, two projects with memory, and
    canary files that sit outside the scope."""
    home = tmp / "home"
    claude = home / ".claude"
    write(claude / "CLAUDE.md", GLOBAL)
    write(home / "notes/deploy.md", "How the shop is deployed.\n")
    write(claude / "rules/style.md", "- Use two-space indents in Markdown lists.\n- Headings in sentence case.\n")
    write(claude / "rules/web/forms.md", '---\npaths:\n  - "src/web/**/*.tsx"\n---\n- Every form field has a label.\n')
    write(home / "rulesrc/linked.md", "- A rule kept in another folder.\n")
    os.symlink(home / "rulesrc/linked.md", claude / "rules/linked.md")
    write(claude / "rules/notes.txt", CANARY)
    write(home / "elsewhere/leak.md", CANARY)
    os.symlink(home / "elsewhere", claude / "rules/shared")
    (home / ".codex").mkdir()
    os.symlink("../.claude/CLAUDE.md", home / ".codex/AGENTS.md")
    write(home / ".grok/AGENTS.md", "- Answer in one paragraph.\n")
    (home / ".gemini").mkdir()
    os.link(home / ".grok/AGENTS.md", home / ".gemini/GEMINI.md")

    shop = home / "work/shop"
    write(shop / "CLAUDE.md", "# Shop\n\n- Tests run with `make test`.\n- Never edit files under `vendor/`.\n")
    os.symlink("CLAUDE.md", shop / "AGENTS.md")
    write(shop / "CLAUDE.local.md", "- My local port is 4010.\n")
    write(shop / ".claude/rules/api.md", "- Handlers return typed errors.\n")
    write(shop / "docs/notes.md", CANARY)
    (shop / "src").mkdir()
    git(shop, "init", "-q", "-b", "main")
    git(shop, "add", "-A")
    git(shop, "commit", "-q", "-m", "init")

    project = claude / "projects" / inv.encode(shop)
    memory = project / "memory"
    write(memory / "MEMORY.md", INDEX)
    write(memory / "feedback_checks.md", "---\nname: Run the checks\n"
          f"description: Run the checks first (the old password was password={PASSWORD})\n"
          "type: feedback\nmodified: 2026-11-20T09:00:00Z\n---\nRun `make check` before calling a change done.\n\n"
          "**Why:** a change was reported done while the checks were failing.\n")
    write(memory / "project_staging.md", STAGING)
    write(memory / "feedback_linter.md", "Run the linter with `./scripts/lint.sh` from the root of the shop repository before every commit.\n")
    write(memory / "orphan.md", "A note that the index does not link.\n")
    write(project / "1111.jsonl", json.dumps({"type": "user", "text": CANARY}) + "\n")

    ledger = claude / "projects/-srv-ledger"
    write(ledger / "memory/MEMORY.md", "- [Linter](feedback_linter.md) - lint first\n- [Staging](project_staging.md) - where staging is\n")
    write(ledger / "memory/feedback_linter.md", "Before every commit, run the linter with `./scripts/lint.sh` from the root of the shop repository.\n")
    write(ledger / "memory/project_staging.md", STAGING)
    write(ledger / "2222.jsonl", CANARY)
    write(claude / "projects/-srv-empty/3333.jsonl", CANARY)
    write(claude / "settings.json", json.dumps({"env": {"NOTE": CANARY}}))
    write(home / "secrets.txt", CANARY)
    return {"home": home, "claude": claude, "shop": shop, "project": project, "memory": memory, "ledger": ledger}


def test_default_scope(at: dict):
    home, claude, shop, memory = at["home"], at["claude"], at["shop"], at["memory"]
    os.chdir(shop / "src")
    result, opened, listed = collect()
    files = by_show(result)
    name = inv.encode(shop)
    mem = f"~/.claude/projects/{name}/memory"

    # Files found, in order, each once.
    check(list(files), ["~/.claude/CLAUDE.md", "~/.claude/rules/linked.md", "~/.claude/rules/style.md",
                        "~/.claude/rules/web/forms.md", "~/.grok/AGENTS.md", "~/work/shop/CLAUDE.md",
                        "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md", f"{mem}/MEMORY.md",
                        f"{mem}/feedback_checks.md", f"{mem}/feedback_linter.md", f"{mem}/orphan.md",
                        f"{mem}/project_staging.md"], "files in the default scope")
    check([f["kind"] for f in result["files"]], ["instructions", "rules", "rules", "rules", "instructions", "instructions",
                                                 "instructions", "rules", "memory-index", "memory", "memory", "memory", "memory"], "kinds")
    check(result["scope"]["repository"], str(shop), "the repository is found from a subfolder")
    check(result["scope"]["current_project"], name, "the current project's memory folder")
    check(result["other_projects"], ["-srv-ledger"], "other projects are named, and only those with memory")
    check(result["not_found"], [], "a default path with no file is not an error")

    # Links: a file reached twice is listed once, under the first path, with the other path next to it.
    check([a["show"] for a in files["~/.claude/CLAUDE.md"]["also"]], ["~/.codex/AGENTS.md"], "a link to the global file is not a second file")
    check([a["show"] for a in files["~/.grok/AGENTS.md"]["also"]], ["~/.gemini/GEMINI.md"], "a hard link is the same file")
    check([a["show"] for a in files["~/work/shop/CLAUDE.md"]["also"]], ["~/work/shop/AGENTS.md"], "a repository's AGENTS.md link")
    check(files["~/.claude/rules/linked.md"].get("real"), str(home / "rulesrc/linked.md"), "a link names its real file")
    check("real" in files["~/.claude/CLAUDE.md"], False, "a plain file has no real path of its own")
    check(findings(result, "skipped-link"), [("~/.claude/rules/shared", None)], "a link to a folder is reported, not followed")

    # What loads, and when.
    check(files["~/.claude/rules/web/forms.md"]["loads"], "when a file that matches its `paths` is read", "a rule with paths")
    check(files["~/.claude/rules/web/forms.md"]["frontmatter"], {"paths": ""}, "frontmatter keys")
    check(files[f"{mem}/MEMORY.md"]["loaded"], {"lines": 6, "bytes": len(INDEX.encode()), "of_lines": 6,
                                               "of_bytes": len(INDEX.encode()), "cut": None}, "a short index loads whole")
    every = ["~/.claude/CLAUDE.md", "~/.claude/rules/linked.md", "~/.claude/rules/style.md", "~/work/shop/CLAUDE.md",
             "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md", f"{mem}/MEMORY.md"]
    check(result["every_session"], {"files": len(every), "lines": sum(files[p]["lines"] for p in every),
                                    "bytes": sum(files[p]["bytes"] for p in every)}, "what every session starts with")
    check(files["~/work/shop/CLAUDE.md"]["bytes"], (shop / "CLAUDE.md").stat().st_size, "size in bytes")
    check(files["~/.claude/CLAUDE.md"]["lines"], len(GLOBAL.splitlines()), "line count")
    check(bool(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", files["~/.claude/CLAUDE.md"]["modified"])), True, "modified is UTC")

    # Only the scope is opened and listed. The project's own folder, where transcripts sit, is never listed.
    check({p for p in opened if p.startswith(str(at["tmp"]))}, {f["path"] for f in result["files"]}, "files opened")
    check({p for p in listed if p.startswith(str(at["tmp"]))},
          {str(claude / "projects"), str(claude / "rules"), str(claude / "rules/web"), str(shop / ".claude/rules"), str(memory)},
          "folders listed")
    text = json.dumps(result) + inv.table(result, entries=True)
    check(CANARY in text, False, "nothing from outside the scope is printed")
    return result


def test_entries(at: dict, result: dict):
    files = by_show(result)
    record = files["~/.claude/CLAUDE.md"]
    lines = GLOBAL.splitlines()

    def at_line(start):
        return next(n for n, line in enumerate(lines, 1) if line.startswith(start))

    check([(e["quote"], e["kind"], e["line"], e["end"], e["section"]) for e in record["entries"]], [
        ("Keep answers short.", "text", 3, 3, "How to work"),
        ("Show the plan before you edit more than three files.", "item", at_line("- Show"), at_line("  The plan"), "How to work > Editing"),
        ("Run `make check` before you say a change is done.", "item", at_line("- Run"), at_line("- Run"), "How to work > Editing"),
        ("Deploy notes live in `~/notes/deploy.md`, old ones in `~/notes/gone.md`.", "item", at_line("- Deploy"), at_line("- Deploy"), "How to work > Editing"),
        (f"The staging key is {inv.MASK} for now.", "item", at_line("- The staging"), at_line("- The staging"), "How to work > Editing"),
        ("# not a heading", "text", at_line("```"), at_line("```") + 3, "How to work > Commands"),
        ("First numbered rule.", "item", at_line("1. "), at_line("1. "), "How to work > Commands"),
        ("Second numbered rule,", "item", at_line("2. "), at_line("wrapped"), "How to work > Commands"),
        ("Closing text after the list.", "text", at_line("Closing"), at_line("Closing"), "How to work > Commands"),
    ], "entries: nested lines stay with their item, fenced code is not split, headings name the section")
    every = [e["id"] for f in result["files"] for e in f["entries"]]
    check(all(re.fullmatch(r"[mir]-[0-9a-f]{4}(-\d+)?", i) for i in every), True, "id shape")
    check(len(set(every)), len(every), "ids are unique")
    check({i[0] for i in ids(files["~/.claude/rules/style.md"])} | {i[0] for i in ids(record)} |
          {i[0] for f in result["files"] if f["kind"].startswith("memory") for i in ids(f)}, {"r", "i", "m"}, "the letter is the kind of file")

    # A path an entry names is looked up, never opened.
    refs = next(e for e in record["entries"] if e["quote"].startswith("Deploy"))["refs"]
    check(refs, [{"path": "~/notes/deploy.md", "exists": True}, {"path": "~/notes/gone.md", "exists": False}], "paths an entry names")
    name = inv.encode(at["shop"])
    check(sorted(x["text"].split("`")[1] for x in result["findings"] if x["kind"] == "dead-path"),
          ["reference_gone.md", "~/notes/gone.md"], "dead paths are findings")
    check(findings(result, "not-indexed"), [(f"~/.claude/projects/{name}/memory/orphan.md", None)], "a memory file the index does not link")

    # Same content → same ids, on a second run and from the command line.
    again, _, _ = collect()
    check(again, result, "a second run gives the same inventory")
    out = cli("inventory.py", "--json")
    check((out.returncode, json.loads(out.stdout)), (0, result), "the command line prints the same inventory as JSON")
    return every


def test_secrets(at: dict, result: dict):
    files = by_show(result)
    name = inv.encode(at["shop"])
    text = json.dumps(result, ensure_ascii=False) + inv.table(result, entries=True) + cli("inventory.py", "--entries").stdout
    for value, label in ((TOKEN, "token"), (PASSWORD, "password")):
        check(value in text, False, f"the {label} is never printed")
    check(findings(result, "secret"), [("~/.claude/CLAUDE.md", GLOBAL.splitlines().index(f"- The staging key is {TOKEN} for now.") + 1),
                                       (f"~/.claude/projects/{name}/memory/feedback_checks.md", 3)], "a secret is named by file and line")
    check([e.get("secret") for e in files["~/.claude/CLAUDE.md"]["entries"]].count(True), 1, "the entry that holds it is flagged")
    check(files[f"~/.claude/projects/{name}/memory/feedback_checks.md"]["frontmatter"]["description"],
          f"Run the checks first (the old password was password={inv.MASK}", "frontmatter is masked too, to the end of the value")
    check(inv.mask(f"header {KEY_LINE} body"), f"header {inv.MASK} body", "a private key header")
    check(inv.mask("api_key: see the vault item named shop"), "api_key: see the vault item named shop", "where a secret lives is not a secret")
    check(inv.mask("the token is read from ATLAS_SHOP_TOKEN"), "the token is read from ATLAS_SHOP_TOKEN", "a variable name is not a secret")
    check(inv.secret_kinds("nothing here"), [], "plain text has no secret")


def test_no_writes(at: dict):
    """Run every form of the inventory and compare the whole home folder before and after."""
    before = snapshot(at["home"])
    os.chdir(at["shop"] / "src")
    collect()
    collect(projects=["all"], repos=[str(at["shop"])], memories=[str(at["memory"])], files=[str(at["claude"] / "rules")])
    for args in ([], ["--entries"], ["--json"], ["--project", "all", "--json"], ["--only", "--memory", str(at["memory"])]):
        check(cli("inventory.py", *args).returncode, 0, f"inventory {' '.join(args)} runs")
    check(snapshot(at["home"]), before, "the inventory changes nothing: no file, mode, time or link")
    check(sorted(p.name for p in HERE.iterdir() if p.name == "__pycache__"), [], "no bytecode is written next to the tools")


def test_projects(at: dict):
    os.chdir(at["shop"] / "src")
    result, opened, listed = collect(projects=["all"])
    files = by_show(result)
    check("~/.claude/projects/-srv-ledger/memory/MEMORY.md" in files, True, "--project all reads every project's memory")
    check(result["other_projects"], [], "no project is left unread")
    check([p for p in opened if p.endswith(".jsonl") or p.endswith("settings.json")], [], "no transcript and no settings file is opened")
    check({str(at["project"]), str(at["ledger"]), str(at["claude"] / "projects/-srv-empty")} & listed, set(), "a project's own folder is never listed")
    check(CANARY in json.dumps(result), False, "nothing from a transcript is printed")

    # The same fact in two projects: the same text is a duplicate, the same words a near-duplicate.
    shop_mem = f"~/.claude/projects/{inv.encode(at['shop'])}/memory"
    a = files[f"{shop_mem}/project_staging.md"]["entries"][0]
    b = files["~/.claude/projects/-srv-ledger/memory/project_staging.md"]["entries"][0]
    check((a["same"], b["same"], a["id"] != b["id"]), ([b["id"]], [a["id"]], True), "the same text in two files: two ids, each pointing at the other")
    c = files[f"{shop_mem}/feedback_linter.md"]["entries"][0]
    d = files["~/.claude/projects/-srv-ledger/memory/feedback_linter.md"]["entries"][0]
    check((c["similar"], d["similar"]), ([d["id"]], [c["id"]]), "the same words in another order")
    check("similar" in files["~/.claude/rules/style.md"]["entries"][0], False, "unrelated entries are not marked")
    check({"duplicate", "similar"} <= {x["kind"] for x in result["findings"]}, True, "both are findings")

    one, _, _ = collect(projects=["-srv-ledger"])
    check((one["scope"]["projects_read"], one["other_projects"]), ([inv.encode(at["shop"]), "-srv-ledger"], []), "one project by name")
    none, _, _ = collect(projects=["-srv-nothing"])
    check(none["not_found"], [str(at["claude"] / "projects/-srv-nothing/memory")], "an unknown project is reported, not an error")


def test_only(at: dict):
    """--only reads the named paths and nothing of the home folder."""
    outside = at["tmp"] / "outside"
    write(outside / "mem/MEMORY.md", "- [Port](port.md) - the local port\n")
    write(outside / "mem/port.md", "The local port is 4010.\n")
    write(outside / "agent/rules.md", "- Keep diffs small.\n")
    os.chdir(outside)
    result, opened, listed = collect(memories=[str(outside / "mem")], files=[str(outside / "agent/rules.md"), str(outside / "nope.md")], only=True)
    check([f["path"] for f in result["files"]], [str(outside / "mem/MEMORY.md"), str(outside / "mem/port.md"), str(outside / "agent/rules.md")], "only the named paths")
    check(result["not_found"], [str(outside / "nope.md")], "a named path with no file is reported")
    check((result["scope"], result["every_session"], result["other_projects"]), ({"only": True, "projects_read": []}, None, []), "no home folder in the result")
    home = str(at["home"])
    check([p for p in opened | listed if p == home or p.startswith(home + os.sep)], [], "nothing under the home folder is opened or listed")
    check(str(at["home"]) in json.dumps(result), False, "and its path is not printed")
    check((cli("inventory.py", "--only").returncode, cli("inventory.py", "--bogus").returncode), (2, 2), "a wrong command line is exit code 2")
    folder, _, _ = collect(files=[str(at["claude"] / "rules")], only=True)
    check([f["show"] for f in folder["files"]], ["~/.claude/rules/linked.md", "~/.claude/rules/style.md", "~/.claude/rules/web/forms.md"], "--file takes a folder")


def test_ids(at: dict, first_ids: list):
    """An id changes when its entry changes, and only then."""
    os.chdir(at["shop"] / "src")
    index = at["memory"] / "MEMORY.md"
    index.write_text(INDEX.replace("the staging host is `stage-2`", "the staging host is `stage-3`"), encoding="utf-8")
    result, _, _ = collect()
    now = [e["id"] for f in result["files"] for e in f["entries"]]
    check((len(set(first_ids) - set(now)), len(set(now) - set(first_ids)), len(now)), (1, 1, len(first_ids)), "an edit changes the id of that entry only")
    index.write_text(INDEX, encoding="utf-8")
    check([e["id"] for f in collect()[0]["files"] for e in f["entries"]], first_ids, "the old text gets its old id back")

    # The same text in two files: the file is part of the id, so changing one copy leaves the other's id alone.
    theirs = "~/.claude/projects/-srv-ledger/memory/project_staging.md"
    before = by_show(collect(projects=["all"])[0])[theirs]["entries"][0]["id"]
    (at["memory"] / "project_staging.md").write_text("The staging host is `stage-9`.\n", encoding="utf-8")
    check(by_show(collect(projects=["all"])[0])[theirs]["entries"][0]["id"], before, "editing one copy does not renumber the other")
    (at["memory"] / "project_staging.md").write_text(STAGING, encoding="utf-8")

    # A quote is the entry's first line without its list marker, and only that marker goes.
    steps = write(at["tmp"] / "ids/steps.md", "Release: 1. tag, 2. build.\n\n- Keep `vendor/` as it is.\n\n3) Keep `vendor/` AS IT IS\n")
    entries = collect(files=[str(steps)], only=True)[0]["files"][0]["entries"]
    check([e["quote"] for e in entries], ["Release: 1. tag, 2. build.", "Keep `vendor/` as it is.", "Keep `vendor/` AS IT IS"], "quotes")
    check((entries[1]["same"], "same" in entries[0]), ([entries[2]["id"]], False), "the same words are a duplicate whatever the marker, the case or the punctuation")

    # The same line twice in one file: the second one is numbered.
    twice = write(at["tmp"] / "ids/notes.md", "- Keep diffs small.\n- Another rule.\n- Keep diffs small.\n")
    entries = collect(files=[str(twice)], only=True)[0]["files"][0]["entries"]
    check((entries[2]["id"], entries[0]["same"], entries[2]["same"]), (entries[0]["id"] + "-2", [entries[2]["id"]], [entries[0]["id"]]), "a repeat in one file is numbered")

    # Two different lines whose four hex digits collide: found by search, then both must still be told apart.
    clash = at["tmp"] / "ids/clash.md"
    key, known, pair = inv.show(os.path.realpath(clash)), {}, None
    for n in range(100000):
        text = f"- Invented rule number {n}."
        base = inv.base_id("instructions", key, text)
        if base in known:
            pair = (known[base], text, base)
            break
        known[base] = text
    check(pair is not None, True, "a colliding pair exists within 100000 tries")
    write(clash, f"{pair[0]}\n{pair[1]}\n")
    entries = collect(files=[str(clash)], only=True)[0]["files"][0]["entries"]
    check([e["id"] for e in entries], [pair[2], pair[2] + "-2"], "two entries never share an id")
    check("same" in entries[0], False, "and a collision is not called a duplicate")


def test_loaded_part(at: dict):
    """Of MEMORY.md, 200 lines or 25,000 bytes load, whichever is reached first."""
    check(inv.loaded_part(b"x\n" * 300), {"lines": 200, "bytes": 400, "of_lines": 300, "of_bytes": 600, "cut": "lines"}, "cut by lines")
    wide = (b"y" * 999 + b"\n") * 50
    check(inv.loaded_part(wide), {"lines": 25, "bytes": 25000, "of_lines": 50, "of_bytes": 50000, "cut": "bytes"}, "cut by bytes, a line that ends on the limit fits")
    accents = ("é" * 500 + "\n").encode() * 30
    check((inv.loaded_part(accents)["lines"], inv.loaded_part(accents)["cut"]), (24, "bytes"), "the limit counts bytes, not characters")
    check((inv.loaded_part((b"z" * 149 + b"\n") * 250)["lines"], inv.loaded_part((b"z" * 149 + b"\n") * 250)["cut"]), (166, "bytes"), "bytes first when lines are long")
    check((inv.loaded_part((b"z" * 99 + b"\n") * 300)["lines"], inv.loaded_part((b"z" * 99 + b"\n") * 300)["cut"]), (200, "lines"), "lines first when lines are short")
    check(inv.loaded_part(b"a\nb"), {"lines": 2, "bytes": 3, "of_lines": 2, "of_bytes": 3, "cut": None}, "no newline at the end")
    check(inv.loaded_part(b""), {"lines": 0, "bytes": 0, "of_lines": 0, "of_bytes": 0, "cut": None}, "an empty file")

    long = at["tmp"] / "long/mem"
    write(long / "MEMORY.md", "".join(f"- Invented memory line {n}.\n" for n in range(1, 231)))
    result, _, _ = collect(memories=[str(long)], only=True)
    record = result["files"][0]
    check((record["loaded"]["lines"], record["loaded"]["cut"], record["loads"]), (200, "lines", "the first 200 of 230 lines, every session in its project"), "a long index")
    check([e["loaded"] for e in record["entries"][198:202]], [True, True, False, False], "entries past line 200 do not load")
    check(findings(result, "past-load"), [(str(long / "MEMORY.md"), 201)], "content past the part that loads is a finding")
    check("[not loaded]" in inv.table(result, entries=True), True, "and the table marks it")


def test_failures(at: dict):
    """Missing folders, files that cannot be read, and things that are not files."""
    empty = at["tmp"] / "empty"
    empty.mkdir()
    for home in (empty, at["tmp"] / "no-such-home"):
        out = cli("inventory.py", "--json", cwd=empty, env={"HOME": str(home)})
        data = json.loads(out.stdout)
        check((out.returncode, data["files"], data["findings"], data["scope"]["current_project"]), (0, [], [], None), f"an empty or missing home is an empty result ({home.name})")
    check("No memory or instruction file found" in cli("inventory.py", cwd=empty, env={"HOME": str(empty)}).stdout, True, "and the table says so")

    odd = at["tmp"] / "odd"
    claude = odd / ".claude"
    write(claude / "rules/ok.md", "- A rule that can be read.\n")
    locked = write(claude / "rules/locked.md", "- A rule nobody can read.\n")
    write(claude / "rules/bytes.md", "").write_bytes(b"\xff\xfe- A rule in a broken encoding.\n- A second one.\n")
    with open(write(claude / "rules/huge.md", ""), "wb") as f:
        f.truncate(inv.SKIP_BYTES + 1)
    os.mkfifo(claude / "CLAUDE.md")
    (odd / ".grok").mkdir()
    os.symlink(odd / "nowhere.md", odd / ".grok/AGENTS.md")
    (odd / "repo/CLAUDE.md").mkdir(parents=True)
    os.environ["HOME"] = str(odd)
    os.chdir(odd / "repo")
    try:
        locked.chmod(0)
        out = cli("inventory.py", "--json")       # in its own process first: if a named pipe were opened, this would hang and time out
        check(out.returncode, 0, "odd files are not an error")
        result, opened, _ = collect()
    finally:
        locked.chmod(0o600)
        os.environ["HOME"] = str(at["home"])
    files = by_show(result)
    check(findings(result, "not-a-file"), [("~/.claude/CLAUDE.md", None), ("~/repo/CLAUDE.md", None)], "a named pipe and a folder are reported")
    check(str(claude / "CLAUDE.md") in opened, False, "and never opened")
    check(findings(result, "dangling-link"), [("~/.grok/AGENTS.md", None)], "a link to nothing is reported")
    check((files["~/.claude/rules/huge.md"]["error"], str(claude / "rules/huge.md") in opened, files["~/.claude/rules/huge.md"]["entries"]),
          ("over 4 MiB: not read", False, []), "a file over 4 MiB is sized, not read")
    check(len(files["~/.claude/rules/bytes.md"]["entries"]), 2, "bytes that are not UTF-8 do not stop the run")
    check(len(files["~/.claude/rules/ok.md"]["entries"]), 1, "the readable files are still listed")
    if os.geteuid() != 0:
        check((files["~/.claude/rules/locked.md"]["error"], files["~/.claude/rules/locked.md"]["entries"]),
              ("not readable: Permission denied", []), "an unreadable file is reported and skipped")
        check(("~/.claude/rules/locked.md", None) in findings(result, "unreadable"), True, "as a finding too")
    check(findings(collect(memories=[str(claude / "rules")], only=True)[0], "no-index"), [(str(claude / "rules"), None)], "a memory folder with no index")


def test_environment(at: dict):
    """CLAUDE_CONFIG_DIR moves ~/.claude; a linked worktree shares its repository's memory."""
    alt = at["tmp"] / "alt-config"
    write(alt / "CLAUDE.md", "- A rule in a moved config folder.\n")
    write(alt / "projects/work/memory/MEMORY.md", "- [Port](port.md) - the local port\n")
    os.chdir(at["tmp"] / "empty")
    os.environ["CLAUDE_CONFIG_DIR"] = str(alt)
    try:
        result, _, _ = collect()
        check(([f["path"] for f in result["files"]][0], result["scope"]["current_project"], result["other_projects"]),
              (str(alt / "CLAUDE.md"), None, ["work"]), "CLAUDE_CONFIG_DIR is the Claude folder")
        os.environ["CLAUDE_CODE_PROJECT_DIR_NAME"] = "work"
        check(collect()[0]["scope"]["current_project"], "work", "a project folder named by the environment")
        del os.environ["CLAUDE_CONFIG_DIR"]
        os.environ["CLAUDE_CODE_PROJECT_DIR_NAME"] = "-srv-ledger"
        check(collect()[0]["scope"]["current_project"], None, "without the config folder variable that name is ignored")
    finally:
        os.environ.pop("CLAUDE_CONFIG_DIR", None)
        os.environ.pop("CLAUDE_CODE_PROJECT_DIR_NAME", None)

    tree = at["home"] / "work/shop-side"
    git(at["shop"], "worktree", "add", "-q", "-b", "side", str(tree))
    os.chdir(tree)
    result, _, _ = collect()
    check((result["scope"]["repository"], result["scope"]["current_project"]), (str(tree), inv.encode(at["shop"])),
          "a worktree reads its own instruction files and its repository's memory")
    os.chdir(at["home"])
    result, _, _ = collect()
    check((result["scope"]["current_project"], result["scope"]["current_project_tried"]), (None, [inv.encode(at["home"])]),
          "a folder with no memory: none found, and the name that was tried")
    check("none found (tried" in inv.table(result), True, "the table says so")


def test_backup(at: dict):
    home, shop, state = at["home"], at["shop"], at["tmp"] / "state"
    real = bk.datetime

    class Fixed(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)

    bk.datetime = Fixed
    try:
        run, second = bk.start(), bk.start()
    finally:
        bk.datetime = real
    base = state / "atlas/compound/memory-review/box-a"
    check((run, second), (base / "20260102T030405Z", base / "20260102T030405Z-2"), "a run folder per run, machine and UTC time in the path")
    check([stat.S_IMODE(p.stat().st_mode) for p in (base, run, run / "files")], [0o700, 0o700, 0o700], "run folders are private")

    source = home / ".claude/CLAUDE.md"
    before = (source.read_bytes(), source.stat().st_mtime_ns)
    line = bk.save(run, source)
    copy = run / "files" / str(source).lstrip("/")
    check(line, f"saved: {source} → {copy}", "save prints the real file and its copy")
    check((copy.read_bytes(), stat.S_IMODE(copy.stat().st_mode), copy.stat().st_mtime_ns), (before[0], 0o600, before[1]), "the copy: same bytes, private, same time")
    check((source.read_bytes(), source.stat().st_mtime_ns), before, "the source is untouched")
    record = json.loads((run / "manifest.jsonl").read_text().splitlines()[0])
    check((record["machine"], record["status"], record["real"], record["backup"], record["sha256"], record["at"][-1]),
          ("box-a", "saved", str(source), str(copy), hashlib.sha256(before[0]).hexdigest(), "Z"), "the manifest line")
    check(stat.S_IMODE((run / "manifest.jsonl").stat().st_mode), 0o600, "the manifest is private")

    # The first copy is the state before the run: a second save never replaces it.
    source.write_text("- Changed during the run.\n", encoding="utf-8")
    check(bk.save(run, source).startswith("kept: "), True, "a file saved once keeps its copy")
    check((copy.read_bytes(), len((run / "manifest.jsonl").read_text().splitlines())), (before[0], 1), "the copy still holds the first state")
    source.write_bytes(before[0])

    # A link: the real file is what gets copied, and the line says so.
    line = bk.save(run, shop / "AGENTS.md")
    check(line, f"saved: {shop / 'CLAUDE.md'} (reached through {shop / 'AGENTS.md'}) → {run / 'files' / str(shop / 'CLAUDE.md').lstrip('/')}", "a link is followed")
    check(bk.save(run, shop / "CLAUDE.md").startswith("kept: "), True, "and the real file then counts as saved")

    # Two files with the same name do not collide.
    bk.save(run, at["memory"] / "MEMORY.md")
    bk.save(run, at["ledger"] / "memory/MEMORY.md")
    check(len(list((run / "files").rglob("MEMORY.md"))), 2, "same name, two copies")

    # A path with no file yet is recorded as new; things that cannot be copied are refused.
    check(bk.save(run, home / "new-rule.md").startswith("new: "), True, "a file that does not exist yet")
    check(json.loads((run / "manifest.jsonl").read_text().splitlines()[-1])["status"], "new", "is in the manifest as new")
    os.symlink(home / "nowhere.md", home / "dangling.md")
    raises(bk.BackupError, lambda: bk.save(run, home / "dangling.md"), "a link to nothing is refused")
    raises(bk.BackupError, lambda: bk.save(run, home / "notes"), "a folder is refused")
    locked = write(home / "locked.md", "- Cannot be read.\n")
    out = cli("backup.py", "save", str(run), str(home / "notes"), str(home / "notes/deploy.md"))
    check((out.returncode, "NOT SAVED: " in out.stderr, out.stdout.startswith("saved: ")), (1, True, True), "one failure is exit code 1, the other files are still saved")
    if os.geteuid() != 0:
        locked.chmod(0)
        out = cli("backup.py", "save", str(run), str(locked))
        locked.chmod(0o600)
        check((out.returncode, (run / "files" / str(locked).lstrip("/")).exists()), (1, False), "an unreadable file: not saved, and no half copy left")

    # Output is UTF-8 in a locale that is not: a path or a quote with an accent must not stop the tools.
    accent = write(home / "accent/rules.md", "- Répondre en une phrase → pas plus.\n")
    latin = {"LC_ALL": "en_US.ISO8859-1", "LANG": "en_US.ISO8859-1"}
    out = subprocess.run([sys.executable, "-I", str(HERE / "inventory.py"), "--only", "--file", str(accent), "--entries"],
                         capture_output=True, env={**os.environ, **latin}, timeout=120)
    check((out.returncode, "Répondre en une phrase → pas plus." in out.stdout.decode("utf-8")), (0, True), "the inventory prints UTF-8 in a latin-1 locale")
    out = subprocess.run([sys.executable, "-I", str(HERE / "backup.py"), "save", str(run), str(accent)],
                         capture_output=True, env={**os.environ, **latin}, timeout=120)
    check((out.returncode, out.stdout.decode("utf-8").startswith(f"saved: {accent} → ")), (0, True), "and so does the backup")

    # The command line, and the places a run folder may not be.
    out = cli("backup.py", "start")
    check((out.returncode, Path(out.stdout.strip()).parent, (Path(out.stdout.strip()) / "files").is_dir()), (0, base, True), "start prints the folder it made")
    check((cli("backup.py").returncode, cli("backup.py", "save", str(run)).returncode), (2, 2), "a wrong command line is exit code 2")
    check(cli("backup.py", "save", str(home / "notes"), str(source)).returncode, 1, "a folder that start did not make is refused")
    out = cli("backup.py", "start", env={"XDG_STATE_HOME": str(shop / "state")})
    check((out.returncode, "inside the git repository" in out.stderr, (shop / "state").exists()), (1, True, False), "no run folder inside a git repository")
    (shop / "run/files").mkdir(parents=True)
    check(cli("backup.py", "save", str(shop / "run"), str(source)).returncode, 1, "and no copy into one")
    blocked = at["tmp"] / "blocked.env"
    blocked.mkdir()
    out = cli("backup.py", "start", env={"ATLAS_CONFIG": str(blocked)})
    check((out.returncode, "CONFIG NOT READABLE" in out.stderr), (1, True), "a config that cannot be read stops the backup")


def main():
    for name in ("CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PROJECT_DIR_NAME", "ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA",
                 "GIT_DIR", "GIT_WORK_TREE", "PWD"):
        os.environ.pop(name, None)
    start = os.getcwd()
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), ATLAS_CONFIG=str(tmp / "atlas.env"),
                          GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_CEILING_DIRECTORIES=str(tmp))
        (tmp / "atlas.env").write_text("ATLAS_MACHINE=box-a\n", encoding="utf-8")
        at = build_home(tmp)
        at["tmp"] = tmp
        try:
            result = test_default_scope(at)
            first_ids = test_entries(at, result)
            test_secrets(at, result)
            test_no_writes(at)
            test_projects(at)
            test_only(at)
            test_ids(at, first_ids)
            test_loaded_part(at)
            test_failures(at)
            test_environment(at)
            test_backup(at)
        finally:
            os.chdir(start)
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
