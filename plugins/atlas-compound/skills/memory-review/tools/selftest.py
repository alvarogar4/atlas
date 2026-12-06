"""Checks for inventory.py and backup.py: `uv run --no-project --no-config --python 3.13 --quiet python -I selftest.py`.

Everything runs in a throwaway home folder that holds invented memories, rules and instruction
files. The real home folder, the real config and the network are never touched. An audit hook
records the real path of every file the inventory opens and every folder it lists, so "reads only
its scope" and "writes nothing" are checked on what the tool did and not only on what it printed.
The whole run has GIT_DIR, GIT_INDEX_FILE and GIT_WORK_TREE pointing at a decoy, as inside a git
hook: no git call of the tools or of the fixtures may reach it.
"""
import fcntl
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import tracemalloc
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import backup as bk
import inventory as inv

checks = 0
seen = {"on": False, "open": [], "list": [], "grow": None}

# Values shaped like secrets are put together here, at run time, so that no file of this
# repository holds one. They are invented.
TOKEN = "gh" + "p_" + "a1B2" * 9
PASSWORD = "Zx9" * 6
KEY_LINE = "-----BEGIN " + "RSA PRIVATE KEY-----"
KEY_END = "-----END " + "RSA PRIVATE KEY-----"
KEY_BODY = ("MIIEvQIBADANBgkqhkiG9w0BAQEFAASC" + "BKcwggSjAgEAAoIBAQC7", "Zm9yLXRoZS1zZWxmdGVzdC1vbmx5" + "LW5vdC1hLXJlYWwta2V5")
CANARY = "canary-" + "7f3a91" + "-outside-the-scope"
# One line per shape of secret: (the line, the value that must never be printed).
SHAPES = [
    ("SECRET_KEY=" + "kd83jd" + "HH29sk", "kd83jd" + "HH29sk"),
    ("export DB_PASSWORD=" + "hunter" + "TwoTwo2", "hunter" + "TwoTwo2"),
    ("AWS_SECRET_ACCESS_KEY=" + "wJalr/XUtn+FEMI/K7MD" + "ENG/bPxRfi==", "wJalr/XUtn+FEMI/K7MD" + "ENG/bPxRfi=="),
    ("PGPASSWORD=" + "pgpass" + "word99 psql", "pgpass" + "word99"),
    ("pass=" + "letmein" + "now", "letmein" + "now"),
    ("password: " + "correcthorse" + "batterystaple", "correcthorse" + "batterystaple"),
    ("**Passphrase:** " + "four words" + " in a row", "four words" + " in a row"),
    ('{"apiKey": "' + "kq7 pl2" + ' zz", "user": "shop"}', "kq7 pl2" + " zz"),
    ("postgres://shop:" + "urlPass" + "Word1@db.example.invalid/shop", "urlPass" + "Word1"),
    ("https://" + "tokenOnly" + "UserInfo12345@git.example.invalid/shop.git", "tokenOnly" + "UserInfo12345"),
    ('curl -H "Authorization: Bearer ' + "abcDEFghi" + 'jklMNO" https://api.example.invalid', "abcDEFghi" + "jklMNO"),
    ("X-Custom: Bearer " + "Qw3rTy7UiOp1" + "AsDfGh9JkL", "Qw3rTy7UiOp1" + "AsDfGh9JkL"),
    ("X-Other: Bearer " + "onlyLettersHere" + "AndNoDigit", "onlyLettersHere" + "AndNoDigit"),
    ("sk" + "_live_" + "4eC39HqLyjWDarjtT1zdp7dc", "4eC39HqLyjWDarjtT1zdp7dc"),
    ("gl" + "pat-" + "x1Y2z3A4b5C6d7E8f9G0", "x1Y2z3A4b5C6d7E8f9G0"),
    ("np" + "m_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"),
    ("my_" + TOKEN.replace("a1B2", "c3D4"), "c3D4" * 9),
    ("mysql -u shop -p" + "myPw" + "Value7 shopdb", "myPw" + "Value7"),
    ("sshpass -p " + "sshPw" + "Value8 ssh deploy@box", "sshPw" + "Value8"),
    ("deploy --password " + "flagPw" + "Value9 --verbose", "flagPw" + "Value9"),
    ("Contraseña: " + "claveSe" + "creta10", "claveSe" + "creta10"),
]
# Lines that hold no secret: they must be printed as they are, and not flagged.
PLAIN = ["max_tokens: 4096", "The tokenizer: fast", "passed: 3 of 3", "secretary: the person who takes notes", "bypass=true",
         "the token is read from ATLAS_SHOP_TOKEN", "Token usage: keep it low", "see https://example.invalid:8080/docs@v2",
         "Bearer tokens expire after an hour", "mysql -p shopdb asks for the password", "mysql -h db -P3306 shopdb",
         "sshpass reads it with -f", "the --pass-through mode"]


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
        path = os.path.realpath(os.fsdecode(args[0]))
        seen["open"].append(path)
        if seen["grow"] == path:                 # the file grows between the size check and the read
            seen["grow"] = None
            os.truncate(path, inv.SKIP_BYTES + 1)
    elif event in ("os.listdir", "os.scandir") and args[0] is not None:
        seen["list"].append(os.path.realpath(os.fsdecode(args[0])))


sys.addaudithook(audit)


def collect(**options):
    """Run the inventory in this process and return (result, real paths of the files opened, of the folders listed)."""
    seen.update(on=True, open=[], list=[])
    try:
        result = inv.collect(**options)
    finally:
        seen["on"] = False
    return result, set(seen["open"]), set(seen["list"])


def cli(tool, *args, cwd=None, env=None):
    return subprocess.run([sys.executable, "-I", str(HERE / tool), *args], capture_output=True, text=True,
                          cwd=cwd, env={**os.environ, **(env or {})}, timeout=120)


def write(path: Path, text: str, mode: int = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    if mode is not None:
        path.chmod(mode)
    return path


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                   check=True, capture_output=True, env=inv.cc.git_env())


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


def never_opened(opened: set, label: str):
    """No transcript, settings file or config file was opened, under any name."""
    check(sorted(p for p in opened if inv.NEVER.search(p)), [], label)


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
    canary files that sit outside the scope, some of them behind links that look like rules."""
    home = tmp / "home"
    claude = home / ".claude"
    write(claude / "CLAUDE.md", GLOBAL)
    write(home / "notes/deploy.md", "How the shop is deployed.\n")
    write(claude / "rules/style.md", "- Use two-space indents in Markdown lists.\n- Headings in sentence case.\n")
    write(claude / "rules/web/forms.md", '---\npaths:\n  - "src/web/**/*.tsx"\n---\n- Every form field has a label.\n')
    write(claude / "shared/linked.md", "- A rule kept in another folder of the Claude folder.\n")
    os.symlink(claude / "shared/linked.md", claude / "rules/linked.md")
    write(home / "rulesrc/outside.md", f"- {CANARY}: a rule kept outside every folder in scope.\n")
    os.symlink(home / "rulesrc/outside.md", claude / "rules/outside.md")
    write(claude / "rules/notes.txt", CANARY)
    write(claude / "rules/.hidden.md", CANARY)
    write(claude / "rules/.cache/kept.md", CANARY)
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
    # Links named like rules that lead to a transcript, a settings file and the config file.
    os.symlink(project / "1111.jsonl", claude / "rules/alias.md")
    os.symlink(claude / "settings.json", claude / "rules/prefs.md")
    os.symlink(tmp / "atlas.env", claude / "rules/config.md")
    return {"home": home, "claude": claude, "shop": shop, "project": project, "memory": memory, "ledger": ledger}


def test_default_scope(at: dict):
    claude, shop, memory = at["claude"], at["shop"], at["memory"]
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
    check(result["scope"]["repository"], str(shop), "the repository is found from a subfolder, whatever GIT_DIR says")
    check(result["scope"]["current_project"], name, "the current project's memory folder")
    check(result["other_projects"], ["-srv-ledger"], "other projects are named, and only those with memory")
    check(result["not_found"], [], "a default path with no file is not an error")

    # Links: a file reached twice is listed once, under the first path, with the other path next to it.
    check([a["show"] for a in files["~/.claude/CLAUDE.md"]["also"]], ["~/.codex/AGENTS.md"], "a link to the global file is not a second file")
    check([a["show"] for a in files["~/.grok/AGENTS.md"]["also"]], ["~/.gemini/GEMINI.md"], "a hard link is the same file")
    check([a["show"] for a in files["~/work/shop/CLAUDE.md"]["also"]], ["~/work/shop/AGENTS.md"], "a repository's AGENTS.md link")
    check(files["~/.claude/rules/linked.md"].get("real"), str(claude / "shared/linked.md"), "a link into a folder of the scope names its real file")
    check("real" in files["~/.claude/CLAUDE.md"], False, "a plain file has no real path of its own")

    # Links that are not followed: to a folder, out of the scope, to a transcript, a settings file, the config.
    skipped = {x["show"]: x["text"] for x in result["findings"] if x["kind"] == "skipped-link"}
    check(sorted(skipped), ["~/.claude/rules/alias.md", "~/.claude/rules/config.md", "~/.claude/rules/outside.md",
                            "~/.claude/rules/prefs.md", "~/.claude/rules/shared"], "links that are reported and not followed")
    check(skipped["~/.claude/rules/outside.md"], "a link to ~/rulesrc/outside.md, outside the folders in scope: not read "
          "(Claude Code still loads it; add it with --file ~/rulesrc/outside.md)", "a link out of the scope: where it leads and how to add it")
    check(skipped["~/.claude/rules/alias.md"].endswith("which is not a .md file: not read"), True, "a link to a transcript says why it was skipped")

    # What loads, and when.
    check(files["~/.claude/rules/web/forms.md"]["loads"], "when a file that matches its `paths` is read", "a rule with paths")
    check(files["~/.claude/rules/web/forms.md"]["frontmatter"], {"paths": ""}, "frontmatter keys")
    check(files[f"{mem}/MEMORY.md"]["loaded"], {"lines": 6, "bytes": len(INDEX.encode()), "of_lines": 6,
                                               "of_bytes": len(INDEX.encode()), "cut": None, "edge": None}, "a short index loads whole")
    every = ["~/.claude/CLAUDE.md", "~/.claude/rules/linked.md", "~/.claude/rules/style.md", "~/work/shop/CLAUDE.md",
             "~/work/shop/CLAUDE.local.md", "~/work/shop/.claude/rules/api.md", f"{mem}/MEMORY.md"]
    check(result["every_session"], {"files": len(every), "lines": sum(files[p]["lines"] for p in every),
                                    "bytes": sum(files[p]["bytes"] for p in every)}, "what every session starts with")
    check(files["~/work/shop/CLAUDE.md"]["bytes"], (shop / "CLAUDE.md").stat().st_size, "size in bytes")
    check(files["~/.claude/CLAUDE.md"]["lines"], len(GLOBAL.splitlines()), "line count")
    check(files["~/.claude/CLAUDE.md"]["sha256"], hashlib.sha256(GLOBAL.encode()).hexdigest(), "a hash of the file's content")
    check(bool(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", files["~/.claude/CLAUDE.md"]["modified"])), True, "modified is UTC")

    # Only the scope is opened and listed, by real path. The project's own folder, where transcripts sit, is never listed.
    check({p for p in opened if p.startswith(str(at["tmp"]))}, {os.path.realpath(f["path"]) for f in result["files"]}, "files opened, by real path")
    never_opened(opened, "no link leads the inventory into a transcript, a settings file or the config")
    check({p for p in listed if p.startswith(str(at["tmp"]))},
          {str(claude / "projects"), str(claude / "rules"), str(claude / "rules/web"), str(shop / ".claude/rules"), str(memory),
           str(at["home"] / ".gemini/config/rules"), str(shop / ".agents/rules"), str(shop / ".agent/rules")},
          "folders listed: no dot folder, no folder behind a link (Antigravity's rules folders are looked for, and are not there)")
    text = json.dumps(result) + inv.table(result, entries=True)
    check((CANARY in text, "ATLAS_MACHINE" in text), (False, False), "nothing from outside the scope is printed")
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
        (inv.MASK, "item", at_line("- The staging"), at_line("- The staging"), "How to work > Editing"),
        ("# not a heading", "text", at_line("```"), at_line("```") + 3, "How to work > Commands"),
        ("First numbered rule.", "item", at_line("1. "), at_line("1. "), "How to work > Commands"),
        ("Second numbered rule,", "item", at_line("2. "), at_line("wrapped"), "How to work > Commands"),
        ("Closing text after the list.", "text", at_line("Closing"), at_line("Closing"), "How to work > Commands"),
    ], "entries: nested lines stay with their item, fenced code is not split, headings name the section")
    every = [e["id"] for f in result["files"] for e in f["entries"]]
    check(all(re.fullmatch(r"[mir]-[0-9a-f]{6}(-\d+)?", i) for i in every), True, "id shape: a letter and six hex digits")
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
    check(files[f"~/.claude/projects/{name}/memory/feedback_checks.md"]["frontmatter"]["description"], inv.MASK,
          "a frontmatter value that holds a secret is withheld whole")

    # What the mask does to one line, shape by shape.
    for line, expected in (
            (f"header {KEY_LINE} body", f"header {inv.MASK}"),
            ("password=abc def", f"password={inv.MASK} def"),
            ("password: abc def", f"password: {inv.MASK}"),
            ('"password": "a b", "user": "x"', f'"password": "{inv.MASK}", "user": "x"'),
            ("if password == 'abc':", f"if password == '{inv.MASK}':"),
            ("'client_secret' => 'abc',", f"'client_secret' => '{inv.MASK}',"),
            ("api_key: see the vault item named shop", f"api_key: {inv.MASK}"),
            ("postgres://shop:pw@db.example.invalid/x", f"postgres://shop:{inv.MASK}@db.example.invalid/x"),
            ("PASSWORD=", "PASSWORD="),
            ("mysql -u root -pS3cr3t db", f"mysql -u root -p{inv.MASK} db"),
            ("sshpass -pS3cr3t ssh box", f"sshpass -p{inv.MASK} ssh box"),
            ('run --password "two words" now', f"run --password {inv.MASK} now"),
            ("contraseña=abc def", f"contraseña={inv.MASK} def")):
        check(inv.mask(line), expected, f"mask: {expected}")
    for line in PLAIN:
        check((inv.mask(line), inv.secret_kinds(line)), (line, []), f"not a secret: {line}")

    # Every shape, in every field and every form of the output.
    folder = at["tmp"] / "shapes"
    named = TOKEN.replace("a1B2", "e5F6")
    body = "".join(f"- Shape {n}: {line}\n" for n, (line, _) in enumerate(SHAPES)) + "".join(f"- {line}\n" for line in PLAIN)
    body += f"- {('A long line that reaches the place where a quote is cut, ' * 2)[:100]}{TOKEN.replace('a1B2', 'g7H8')}\n"     # the cut falls inside the token
    body += f"- The deploy key: {KEY_LINE}\n{KEY_BODY[0]}\n\n{KEY_BODY[1]}\n{KEY_END}\n"
    body += "- The vault password: `~/fixture-" + "only-vault`\n"           # a path that is a password's value
    body += f"\n## Staging, password={PASSWORD}x and " + "headingTail" + "Word3\n\n- See [the note](notes/{named}.md) and `~/keys/{named}`.\n"
    write(folder / "shapes.md", "---\nname: Shapes\ndescription: token=" + "frontMatter" + "Value1 frontMatter" + "Tail2\n---\n" + body)
    write(folder / f"{named}.md", "- A file whose name is a token.\n")
    write(folder / f"real-{named}/target.md", "- Reached through a link.\n")
    os.symlink(folder / f"real-{named}/target.md", folder / "alias.md")
    values = [value for _, value in SHAPES] + list(KEY_BODY) + [named, PASSWORD + "x", "frontMatter" + "Value1", "g7H8g7H8", "fixture-" + "only-vault",
                                                                  "frontMatter" + "Tail2", "headingTail" + "Word3"]
    data, _, _ = collect(files=[str(folder)], only=True)
    args = ("--only", "--file", str(folder))
    forms = {"JSON": json.dumps(data, ensure_ascii=False), "table": inv.table(data), "table with entries": inv.table(data, entries=True),
             "--json": cli("inventory.py", *args, "--json").stdout, "plain command": cli("inventory.py", *args).stdout,
             "--entries": cli("inventory.py", *args, "--entries").stdout}
    for form, text in forms.items():
        check((len(text) > 200, [v for v in values if v in text]), (True, []), f"no value of any shape is printed: {form}")
    shapes = next(f for f in data["files"] if f["show"].endswith("shapes.md"))
    lines = (folder / "shapes.md").read_text().splitlines()
    flagged = {x["line"] for x in data["findings"] if x["kind"] == "secret" and x["show"].endswith("shapes.md")}
    check([n for n, line in enumerate(lines, 1) if any(line.endswith(s) for s, _ in SHAPES) and n not in flagged], [], "every shape is a finding with its line")
    check([n for n, line in enumerate(lines, 1) if line[2:] in PLAIN and n in flagged], [], "and a plain line is not")
    check({lines.index(KEY_BODY[0]) + 1, lines.index(KEY_BODY[1]) + 1, lines.index(KEY_END) + 1} <= flagged, True, "every line of a private key block is flagged")
    quotes = [e["quote"] for e in shapes["entries"]]
    check([q for q in quotes if q in PLAIN], PLAIN, "plain lines are quoted as they are")
    check(quotes[quotes.index(PLAIN[-1]) + 2:quotes.index(PLAIN[-1]) + 4], [inv.MASK, inv.MASK], "a key block: its first line and a line in its middle, never quoted")
    check(shapes["frontmatter"]["description"], inv.MASK, "frontmatter: withheld whole, the words after the value too")
    last = shapes["entries"][-1]
    check((last["section"], "refs" in last), (inv.MASK, False),
          "a section that holds a secret is withheld whole, and a path that holds what looks like a secret is not listed at all")
    vault = next(e for e in shapes["entries"] if e["line"] == lines.index("- The vault password: `~/fixture-" + "only-vault`") + 1)
    check((vault["quote"], "refs" in vault, findings(data, "dead-path")), (inv.MASK, False, []),
          "a path that is a password's value is neither quoted, nor a reference, nor a dead path")
    paths = sorted(f["show"] for f in data["files"])
    check((paths[0].endswith(f"/{inv.MASK}.md"), [f.get("real", "").endswith(f"real-{inv.MASK}/target.md") for f in data["files"]].count(True)),
          (True, 1), "a file's own name and a real path are masked")
    check(len([x for x in data["findings"] if x["kind"] == "secret" and "the path itself" in x["text"]]), 2, "and a path that holds a secret is a finding")
    for line, _ in SHAPES:
        check(inv.mask(inv.mask(line)), inv.mask(line), "masking twice changes nothing more")
    prose = [f"Such a file starts with {KEY_LINE} and nothing closes it here.", "- A plain rule after it.", "- And another one."]
    check((sorted(inv.secret_lines(prose)[0]), inv.secret_lines(prose)[1]), ([1], set()), "a key header in a sentence flags its own line, not the lines after it")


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
    never_opened(opened, "no transcript and no settings file is opened")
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

    # From the command line: a project's name starts with a dash, and it is still taken as the name.
    for args in (["--project", "-srv-ledger"], ["--project=-srv-ledger"], ["--json", "--project", "-srv-ledger"]):
        out = cli("inventory.py", *args, "--json")
        check((out.returncode, json.loads(out.stdout or "{}").get("scope", {}).get("projects_read")), (0, one["scope"]["projects_read"]),
              f"the command line takes {' '.join(args)}")
    check((cli("inventory.py", "--project").returncode, cli("inventory.py", "--project", "--json").returncode), (2, 2), "--project with no name is a wrong command line")

    # Many copies of one line: each entry names a few of the others, not all of them.
    many = write(at["tmp"] / "many/notes.md", "- Keep diffs small.\n" * 300)
    data, _, _ = collect(files=[str(many)], only=True)
    entries = data["files"][0]["entries"]
    check(({len(e["same"]) for e in entries}, {e["same_more"] for e in entries}), ({inv.MAX_PEERS}, {299 - inv.MAX_PEERS}), "300 copies: 20 named per entry, the rest counted")
    dup = next(x for x in data["findings"] if x["kind"] == "duplicate")
    check((len(dup["ids"]), dup["text"].endswith(f"and {300 - inv.MAX_PEERS - 1} more")), (inv.MAX_PEERS + 1, True), "and the finding does the same")
    check(f"and {299 - inv.MAX_PEERS} more]" in inv.table(data, entries=True), True, "the table says how many more")
    for n in range(30):
        write(at["tmp"] / f"alike/{n}.md", f"- Before every commit run the linter script from the shop repository root, variant {n}.\n")
    data, _, _ = collect(files=[str(at["tmp"] / "alike")], only=True)
    check({len(f["entries"][0]["similar"]) for f in data["files"]} <= set(range(1, inv.MAX_PEERS + 1)), True, "near-duplicates: at most 20 named per entry")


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
    check([f["show"] for f in folder["files"]], ["~/.claude/rules/style.md", "~/.claude/rules/web/forms.md"], "--file takes a folder, and a link out of it is still not followed")


def test_links(at: dict):
    """What a link may lead to: a .md file, in a folder of the scope when the link was found by listing."""
    home, claude, tmp = at["home"], at["claude"], at["tmp"]
    os.chdir(at["shop"] / "src")

    # Named with --file: the user's call, except for a transcript, a settings file and a .env file.
    for path in (at["project"] / "1111.jsonl", claude / "settings.json", tmp / "atlas.env", claude / "rules/alias.md", claude / "rules/prefs.md"):
        data, opened, _ = collect(files=[str(path)], only=True)
        check((data["files"], findings(data, "refused"), sorted(opened)), ([], [(inv.show(path), None)], []), f"--file refuses {path.name}, and does not open it")
    for name in ("settings.local.json", ".claude.json", ".env", ".env.local", "shop.env", "Session.JSONL"):
        data, opened, _ = collect(files=[str(write(tmp / "never" / name, CANARY))], only=True)
        check((data["files"], len(findings(data, "refused")), sorted(opened)), ([], 1, []), f"--file refuses {name}")
    for name in ("settings.md", "environment.md", "AGENTS.md"):
        data, _, _ = collect(files=[str(write(tmp / "never" / name, "- A rule.\n"))], only=True)
        check((len(data["files"]), findings(data, "refused")), (1, []), f"--file reads {name}")
    data, opened, _ = collect(files=[str(claude / "rules/outside.md")], only=True)
    check(([f.get("real") for f in data["files"]], sorted(opened)), ([str(home / "rulesrc/outside.md")], [str(home / "rulesrc/outside.md")]),
          "--file follows a link to a .md file anywhere: the user named it")

    # A rules folder and a memory folder that are links themselves.
    far = tmp / "far"
    write(far / "rules/far.md", f"- {CANARY}: a rule in a folder outside the scope.\n")
    write(far / "memory/MEMORY.md", f"- {CANARY}: a memory folder outside the scope.\n")
    repo = home / "work/linked"
    write(repo / "docs/rules/near.md", "- A rule kept under docs.\n")
    (repo / ".claude").mkdir()
    os.symlink(far / "rules", repo / ".claude/rules")
    os.symlink(far / "memory", claude / "projects/-srv-linked")      # not a project: it has no memory folder in it
    (claude / "projects/-srv-far").mkdir()
    os.symlink(far / "memory", claude / "projects/-srv-far/memory")
    try:
        data, opened, listed = collect(repos=[str(repo)], projects=["-srv-far"])
        check(([f for f in data["files"] if CANARY in json.dumps(f)], CANARY in json.dumps(data)), ([], False), "a rules or memory folder that is a link out of the scope is not read")
        check({str(far / "rules"), str(far / "memory")} & (listed | opened), set(), "and not listed")
        skipped = {x["show"]: x["text"] for x in data["findings"] if x["kind"] == "skipped-link"}
        check((skipped.get("~/work/linked/.claude/rules"), skipped.get("~/.claude/projects/-srv-far/memory")),
              (f"a link to the folder {far / 'rules'}, outside the folders in scope: not listed (Claude Code still reads it; add it with --file {far / 'rules'})",
               f"a link to the folder {far / 'memory'}, outside the folders in scope: not listed (Claude Code still reads it; add it with --memory {far / 'memory'})"),
              "both are reported, with the option that adds them")
        data, _, _ = collect(repos=[str(repo)], files=[str(far / "rules")])
        check([(f["show"], f.get("real")) for f in data["files"] if "far.md" in f["show"]], [("~/work/linked/.claude/rules/far.md", str(far / "rules/far.md"))],
              "once the folder is named, it is in the scope, and the link to it is followed")
        os.unlink(repo / ".claude/rules")
        os.symlink("../docs/rules", repo / ".claude/rules")
        data, _, _ = collect(repos=[str(repo)])
        check([f["show"] for f in data["files"] if "work/linked" in f["show"]], ["~/work/linked/.claude/rules/near.md"], "a rules folder linked to a place inside the repository is read")

        # A fixed path that is a link, such as an instruction file kept in a dotfiles folder: followed to a .md file, wherever it is.
        write(home / "dotfiles/agents.md", "- Kept in a dotfiles folder.\n")
        os.symlink(home / "dotfiles/agents.md", repo / "CLAUDE.md")
        os.symlink(claude / "settings.json", repo / "CLAUDE.local.md")
        data, opened, _ = collect(repos=[str(repo)])
        files = by_show(data)
        check(files["~/work/linked/CLAUDE.md"].get("real"), str(home / "dotfiles/agents.md"), "an instruction file that is a link to a .md file is read")
        check(("~/work/linked/CLAUDE.local.md" in files, ("~/work/linked/CLAUDE.local.md", None) in findings(data, "skipped-link")), (False, True),
              "and one that leads to a settings file is not")
        never_opened(opened, "no settings file was opened on the way")

        # Restricted to a named repository: a fixed instruction path that leads out of it is not followed.
        fixed = home / "work/fixed"
        fixed.mkdir()
        os.symlink(home / "rulesrc/outside.md", fixed / "CLAUDE.md")
        data, opened, _ = collect(repos=[str(fixed)], only=True)
        check((data["files"], findings(data, "skipped-link"), str(home / "rulesrc/outside.md") in opened),
              ([], [("~/work/fixed/CLAUDE.md", None)], False), "--only --repo: a CLAUDE.md that links out of the repository is skipped and not opened")
        # A settings file named with --file is refused by the name given, whatever its link leads to.
        write(tmp / "never2/settings-current", CANARY)
        os.symlink(tmp / "never2/settings-current", tmp / "never2/settings.json")
        data, opened, _ = collect(files=[str(tmp / "never2/settings.json")], only=True)
        check((data["files"], len(findings(data, "refused")), sorted(opened)), ([], 1, []), "--file settings.json that links to another name: refused, not opened")
        # --only --project: a link inside the named project's memory folder to a file in that same folder is followed.
        os.symlink("feedback_linter.md", at["ledger"] / "memory/alias_linter.md")
        data, _, _ = collect(projects=["-srv-ledger"], only=True)
        mem = "~/.claude/projects/-srv-ledger/memory"
        check(([x for x in findings(data, "skipped-link") if x[0].startswith(mem)], by_show(data)[f"{mem}/alias_linter.md"].get("real")),
              ([], str(at["ledger"] / "memory/feedback_linter.md")), "--only --project: a link within the memory folder is in the scope")
    finally:
        for path in (home / "work/fixed/CLAUDE.md", at["ledger"] / "memory/alias_linter.md"):
            if path.is_symlink():
                path.unlink()
        for path in (repo / ".claude/rules", repo / "CLAUDE.md", repo / "CLAUDE.local.md", claude / "projects/-srv-linked", claude / "projects/-srv-far/memory"):
            if path.is_symlink():
                path.unlink()
        (claude / "projects/-srv-far").rmdir()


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

    def one(path, text):
        record = collect(files=[str(write(path, text))], only=True)[0]["files"][0]
        return record["entries"], record["sha256"]

    # The same line under two headings: the heading is part of the id, so neither can stand in for the other.
    twice = at["tmp"] / "ids/headings.md"
    entries, _ = one(twice, "## Commits\n\n- Run the checks first.\n\n## Releases\n\n- Run the checks first.\n")
    commits, releases = entries
    check((commits["id"] != releases["id"], "-" in commits["id"][2:] or "-" in releases["id"][2:], commits["same"]), (True, False, [releases["id"]]),
          "the same line under two headings: two ids, no number, still a duplicate")
    entries, _ = one(twice, "## Commits\n\n## Releases\n\n- Run the checks first.\n")
    check((entries[0]["id"], entries[0]["section"]), (releases["id"], "Releases"), "when the first one goes, the other keeps its own id")

    # The same line twice under one heading: the second is numbered, and the file's hash tells a run from the next.
    again = at["tmp"] / "ids/notes.md"
    entries, sha = one(again, "- Keep diffs small.\n- Another rule.\n- Keep diffs small.\n")
    check((entries[2]["id"], entries[0]["same"], entries[2]["same"]), (entries[0]["id"] + "-2", [entries[2]["id"]], [entries[0]["id"]]), "a repeat under one heading is numbered")
    left, sha_now = one(again, "- Another rule.\n- Keep diffs small.\n")
    check(((left[1]["id"], left[1]["quote"], left[1]["section"]) == (entries[0]["id"], entries[0]["quote"], entries[0]["section"]), sha_now != sha), (True, True),
          "when the first copy goes, the survivor has its id, quote and section: only the file's sha256 shows the change")

    # Three copies under one heading. The user approves deleting the first two and declines the third.
    trio = at["tmp"] / "ids/trio.md"
    entries, sha = one(trio, "- Keep diffs small.\n" * 3 + "- Another rule.\n")
    x = entries[0]["id"]
    check([(e["id"], e.get("repeats")) for e in entries], [(x, 3), (x + "-2", 3), (x + "-3", 3), (entries[3]["id"], None)],
          "every numbered copy is marked with the size of its group, and a single entry is not")
    check(inv.table(collect(files=[str(trio)], only=True)[0], entries=True).count("[one of 3 numbered copies]"), 3, "the table marks them too")
    left, sha_now = one(trio, "- Keep diffs small.\n" * 2 + "- Another rule.\n")
    declined = left[1]                                   # the third copy, after the first one was deleted
    check(((declined["id"], declined["section"], declined["quote"]) == (entries[1]["id"], entries[1]["section"], entries[1]["quote"]),
           declined.get("repeats")), (True, 2),
          "after the first deletion the declined copy carries the approved id, section and quote; only its mark says to ask again")

    # Two different lines whose six hex digits collide: found by search, then both must still be told apart.
    clash = at["tmp"] / "ids/clash.md"
    key, known, pair = inv.show(os.path.realpath(clash)), {}, None
    for n in range(400000):
        text = f"- Invented rule number {n}."
        base = inv.base_id("instructions", key, "", text)
        if base in known:
            pair = (known[base], text, base)
            break
        known[base] = text
    check(pair is not None, True, "a colliding pair exists within 400000 tries")
    entries, _ = one(clash, f"{pair[0]}\n{pair[1]}\n")
    check([e["id"] for e in entries], [pair[2], pair[2] + "-2"], "two entries never share an id")
    check("same" in entries[0], False, "and a collision is not called a duplicate")


def test_loaded_part(at: dict):
    """Of MEMORY.md, 200 lines or 25,000 bytes load, whichever is reached first."""
    def part(data):
        got = inv.loaded_part(data)
        return got["lines"], got["bytes"], got["cut"], got["edge"]

    check(inv.loaded_part(b"x\n" * 300), {"lines": 200, "bytes": 400, "of_lines": 300, "of_bytes": 600, "cut": "lines", "edge": None}, "cut by lines")
    check(part((b"y" * 999 + b"\n") * 50), (25, 25000, "bytes", None), "cut by bytes: a line that ends on the limit fits, and the next one is past it")
    check(part(("é" * 500 + "\n").encode() * 30), (24, 24 * 1001, "bytes", 25), "the limit counts bytes, not characters, and falls inside line 25")
    check(part((b"z" * 149 + b"\n") * 250), (166, 24900, "bytes", 167), "bytes first when lines are long")
    check(part((b"z" * 99 + b"\n") * 300), (200, 20000, "lines", None), "lines first when lines are short")
    check(inv.loaded_part(b"a\nb"), {"lines": 2, "bytes": 3, "of_lines": 2, "of_bytes": 3, "cut": None, "edge": None}, "no newline at the end")
    check(inv.loaded_part(b""), {"lines": 0, "bytes": 0, "of_lines": 0, "of_bytes": 0, "cut": None, "edge": None}, "an empty file")

    # Three cases at the limit: an entry that crosses it, an entry past it, and a memory file linked only from past it.
    long = at["tmp"] / "long/mem"
    lines = [f"- Invented memory line {n}.\n" for n in range(1, 199)]
    lines += ["- [Early](early.md) - on line 199\n", "- [Crossing](crossing.md) - starts on line 200\n", "  and [goes on](tail.md) to line 201.\n",
              "- [Late](late.md) - on line 202\n"] + [f"- Invented memory line {n}.\n" for n in range(203, 231)]
    write(long / "MEMORY.md", "".join(lines))
    for name in ("early", "crossing", "tail", "late"):
        write(long / f"{name}.md", f"The memory called {name}.\n")
    result, _, _ = collect(memories=[str(long)], only=True)
    record = result["files"][0]
    check((record["loaded"]["lines"], record["loaded"]["cut"], record["loads"]), (200, "lines", "the first 200 of 230 lines, every session in its project"), "a long index")
    check([(e["line"], e["loaded"]) for e in record["entries"][197:201]], [(198, "yes"), (199, "yes"), (200, "partly"), (202, "no")],
          "an entry before the limit, one that crosses it, one past it")
    check(findings(result, "past-load"), [(str(long / "MEMORY.md"), 201)], "content past the part that loads is a finding")
    check(findings(result, "not-reachable"), [(str(long / "late.md"), None), (str(long / "tail.md"), None)],
          "a memory file linked only from lines that do not load is not reachable at startup")
    check(findings(result, "not-indexed"), [], "and that is not the same as not being linked at all")
    table = inv.table(result, entries=True)
    check((table.count("[partly loaded]"), table.count("[not loaded]")), (1, 29), "the table marks both")

    wide = at["tmp"] / "wide/mem"
    write(wide / "MEMORY.md", "- First line.\n- " + "w" * 24990 + " crosses the byte limit\n- Third line.\n- Fourth line.\n")
    result, _, _ = collect(memories=[str(wide)], only=True)
    record = result["files"][0]
    check([e["loaded"] for e in record["entries"]], ["yes", "partly", "no", "no"], "the byte limit: the line it falls inside is partly loaded")
    check(([x["text"] for x in result["findings"] if x["kind"] == "past-load"], record["loads"]),
          (["line 2 crosses the 25KB limit (read as 25,000 bytes) and loads in part at most; lines 3 to 4 never load"],
           "the first 1 of 4 lines and part of line 2, every session in its project"), "and the finding says which reading of the limit it is")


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
    grows = write(claude / "rules/grows.md", "- A rule that grows while it is read.\n")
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
        seen["grow"] = str(grows)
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
    check((files["~/.claude/rules/grows.md"]["error"], str(grows) in opened, files["~/.claude/rules/grows.md"]["entries"], grows.stat().st_size),
          ("over 4 MiB: not read", True, [], inv.SKIP_BYTES + 1), "a file that grows past 4 MiB after it was sized is dropped the same way")
    check(sorted(findings(result, "too-large")), [("~/.claude/rules/grows.md", None), ("~/.claude/rules/huge.md", None)], "both are findings")
    check(len(files["~/.claude/rules/bytes.md"]["entries"]), 2, "bytes that are not UTF-8 do not stop the run")
    check(len(files["~/.claude/rules/ok.md"]["entries"]), 1, "the readable files are still listed")
    if os.geteuid() != 0:
        check((files["~/.claude/rules/locked.md"]["error"], files["~/.claude/rules/locked.md"]["entries"]),
              ("not readable: Permission denied", []), "an unreadable file is reported and skipped")
        check(("~/.claude/rules/locked.md", None) in findings(result, "unreadable"), True, "as a finding too")
    check(findings(collect(memories=[str(claude / "rules")], only=True)[0], "no-index"), [(str(claude / "rules"), None)], "a memory folder with no index")

    # The reader itself, without the size check in front of it. In a child process: a reader that blocked on the pipe would hang.
    code = ("import sys\nsys.path.insert(0, sys.argv[1])\nimport inventory\n"
            "try:\n    print(len(inventory.read_regular(sys.argv[2])))\nexcept OSError as exc:\n    print('refused:', exc.strerror)\n")
    out = subprocess.run([sys.executable, "-I", "-B", "-c", code, str(HERE), str(claude / "CLAUDE.md")], capture_output=True, text=True, timeout=15)
    check(out.stdout.strip(), "refused: not a regular file", "the reader does not block on a named pipe, and refuses it once it is open")
    raises(OSError, lambda: inv.read_regular(odd / ".codex-link.md") if os.symlink(claude / "rules/ok.md", odd / ".codex-link.md") is None else None,
           "the reader does not follow a link")
    raises(inv.TooLarge, lambda: inv.read_regular(claude / "rules/ok.md", limit=26), "the reader refuses one byte more than its limit")
    check(inv.read_regular(claude / "rules/ok.md", limit=27), b"- A rule that can be read.\n", "and takes a file of exactly that size")
    tracemalloc.start()
    raises(inv.TooLarge, lambda: inv.read_regular(claude / "rules/huge.md", limit=1000), "a large file with a small limit")
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    check(peak < 1 << 20, True, "and holds no more of it in memory than the limit")


def test_antigravity(at: dict):
    """Antigravity's global and workspace instruction files and rules folders, top level only."""
    home = at["tmp"] / "agy-home"
    gemini = home / ".gemini"
    write(gemini / "GEMINI.md", "- Reply in English.\n")
    write(gemini / "AGENTS.md", "- Keep answers short.\n")
    write(gemini / "config/GEMINI.md", "- Prefer the standard library.\n")
    os.symlink("../AGENTS.md", gemini / "config/AGENTS.md")
    write(gemini / "config/rules/tests.md", "---\ntrigger: always_on\n---\n- Run the tests before a commit.\n")
    write(gemini / "config/rules/deep/nested.md", f"- {CANARY}: a rule in a subfolder, which Antigravity does not read.\n")
    repo = home / "work/dock"
    write(repo / "AGENTS.md", "- Build with `make`.\n")
    write(repo / "GEMINI.md", "- The dock service listens on port 4020.\n")
    write(repo / ".agents/AGENTS.md", "- Name branches after the ticket.\n")
    write(repo / ".agents/GEMINI.md", "- Log in JSON.\n")
    write(repo / ".agents/rules/style.md", "---\ntrigger: glob\n---\n- Two-space indents in YAML.\n")
    write(repo / ".agents/rules/old/legacy.md", f"- {CANARY}: nested again.\n")
    write(repo / ".agent/rules/release.md", "- Tag releases as vX.Y.Z.\n")
    git(repo, "init", "-q", "-b", "main")
    os.environ["HOME"] = str(home)
    os.chdir(repo)
    try:
        result, opened, _ = collect()
    finally:
        os.environ["HOME"] = str(at["home"])
    files = by_show(result)
    check([(f["show"], f["kind"], f["loads"]) for f in result["files"]], [
        ("~/.gemini/GEMINI.md", "instructions", "the global instruction file of Gemini"),
        ("~/.gemini/AGENTS.md", "instructions", "every Antigravity session"),
        ("~/.gemini/config/GEMINI.md", "instructions", "every Antigravity session"),
        ("~/.gemini/config/rules/tests.md", "rules", inv.ANTIGRAVITY_RULE),
        ("~/work/dock/AGENTS.md", "instructions", "other agents, and Claude Code because the repository has no CLAUDE.md"),
        ("~/work/dock/GEMINI.md", "instructions", "every Antigravity session in this repository"),
        ("~/work/dock/.agents/AGENTS.md", "instructions", "every Antigravity session in this repository"),
        ("~/work/dock/.agents/GEMINI.md", "instructions", "every Antigravity session in this repository"),
        ("~/work/dock/.agents/rules/style.md", "rules", inv.ANTIGRAVITY_RULE),
        ("~/work/dock/.agent/rules/release.md", "rules", inv.ANTIGRAVITY_RULE)], "Antigravity's files, in order, each once")
    check([a["show"] for a in files["~/.gemini/AGENTS.md"]["also"]], ["~/.gemini/config/AGENTS.md"], "a link between two of its files is one file")
    check((files["~/.gemini/config/rules/tests.md"]["frontmatter"], files["~/work/dock/.agents/rules/style.md"]["frontmatter"]),
          ({"trigger": "always_on"}, {"trigger": "glob"}), "a rule's trigger is kept")
    check(sorted(p for p in opened if p.endswith(("nested.md", "legacy.md"))), [], "a rule in a subfolder of a rules folder is not read")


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
    # In no repository the current folder is not a scope of its own: a link from the rules folder into it is still out of the scope.
    check(findings(result, "skipped-link").count(("~/.claude/rules/outside.md", None)), 1,
          "started in the home folder, a link into the home folder is still skipped, and reported once though the rules folder is reached twice")


TORN = '{"v": 1, "real": "'          # a manifest line cut short by a kill


def manifest(run: Path, seen: bool = False) -> list:
    """The manifest's records; without `seen`, only the first state of each file."""
    found = [json.loads(line) for line in (run / "manifest.jsonl").read_text().splitlines() if line != TORN]
    return [r for r in found if seen or r["status"] != "seen"]


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
    check([stat.S_IMODE(p.stat().st_mode) for p in (base, run, run / "files", run / "last", run / "tmp")], [0o700] * 5, "run folders are private")

    source = home / ".claude/CLAUDE.md"
    source.chmod(0o640)
    before = (source.read_bytes(), source.stat().st_mtime_ns)
    line = bk.save(run, source)
    copy = run / "files" / str(source).lstrip("/")
    check(line, f"saved: {source} → {copy}", "save prints the real file and its copy")
    check((copy.read_bytes(), stat.S_IMODE(copy.stat().st_mode), copy.stat().st_mtime_ns), (before[0], 0o600, before[1]), "the copy: same bytes, private, same time")
    check((source.read_bytes(), source.stat().st_mtime_ns, stat.S_IMODE(source.stat().st_mode)), (*before, 0o640), "the source is untouched")
    record = manifest(run)[0]
    check((record["machine"], record["status"], record["real"], record["backup"], record["sha256"], record["mode"], record["at"][-1]),
          ("box-a", "saved", str(source), str(copy), hashlib.sha256(before[0]).hexdigest(), "0640", "Z"), "the manifest line, with the file's own mode")
    check(stat.S_IMODE((run / "manifest.jsonl").stat().st_mode), 0o600, "the manifest is private")
    check(list((run / "tmp").iterdir()), [], "nothing is left under the temporary name")
    # What the inventory never reads, this tool never copies or compares: by its own name or through a link.
    canary = "envPw" + "Canary11"
    env_file = write(home / "shop-secrets/.env", f"DB_PASSWORD={canary}\n")
    linked = home / ".claude/rules/linked-env.md"
    os.symlink(env_file, linked)
    for target in (env_file, linked, write(home / ".claude/settings.json", "{}\n"), write(home / "shop-secrets/a.jsonl", "{}\n")):
        for command in ("save", "diff"):
            out = cli("backup.py", command, str(run), str(target))
            check((out.returncode, "never copied or compared" in out.stderr, canary in out.stdout + out.stderr),
                  (1, True, False), f"{command} refuses {target.name}, and prints none of it")
    check(sorted(p.name for p in (run / "files").rglob("*") if p.is_file()), [source.name], "and nothing of them is copied")
    linked.unlink()

    # The first copy is the state before the run: a second save never replaces it.
    source.write_text("- Changed during the run.\n", encoding="utf-8")
    check(bk.save(run, source).startswith("kept: "), True, "a file saved once keeps its copy")
    check((copy.read_bytes(), len(manifest(run))), (before[0], 1), "the copy still holds the first state")
    source.unlink()
    check(bk.save(run, source).startswith("kept: "), True, "also when the run has removed the file since")
    check([r["status"] for r in manifest(run)], ["saved"], "and that adds no second state to the manifest")
    source.write_bytes(before[0])
    source.chmod(0o644)

    # `kept` is only said of a copy the manifest lists and that still matches it.
    rule = write(home / "one/rule.md", "- The whole rule, as it was before the run.\n")
    planted = write(run / "files" / str(rule).lstrip("/"), "- The who")
    out = cli("backup.py", "save", str(run), str(rule))
    check((out.returncode, str(planted) in out.stderr, str(rule) in out.stderr), (1, True, True),
          "a copy with no manifest line that differs from the file stops the save, and both paths are named")
    check((planted.read_text(), [r for r in manifest(run, seen=True) if r["real"] == str(rule)]), ("- The who", []),
          "the copy is never deleted, and nothing is recorded: it may be the only state from before a change")
    planted.write_text(rule.read_text())
    check((bk.save(run, rule), manifest(run)[-1]["sha256"], planted.read_text()),
          (f"saved: {rule} → {planted} (the copy was already there and equals the file)", sha(rule), rule.read_text()),
          "a copy with no manifest line that equals the file is taken over as the first state")
    planted.write_text("- Damaged after it was saved.\n")
    raises(bk.BackupError, lambda: bk.save(run, rule), "a copy that no longer matches its manifest line is refused")
    check(planted.read_text(), "- Damaged after it was saved.\n", "and not replaced: the file may have changed since")
    with open(run / "manifest.jsonl", "a") as f:
        f.write(TORN)
    torn = write(home / "one/torn.md", "- Saved after a torn line.\n")
    check((bk.save(run, torn).startswith("saved: "), bk.save(run, torn).startswith("kept: "), manifest(run)[-1]["real"]), (True, True, str(torn)),
          "a torn manifest line is skipped, and the next record starts on its own line")

    # A bad copy is never published: the bytes are checked under a temporary name first.
    whole, good = write(home / "one/whole.md", "- Every byte of this rule matters.\n"), bk.copy_bytes
    target = run / "files" / str(whole).lstrip("/")
    count = len((run / "manifest.jsonl").read_text().splitlines())
    try:
        bk.copy_bytes = lambda source, out: out.write(Path(source).read_bytes()[:9])
        raises(bk.BackupError, lambda: bk.save(run, whole), "a copy that does not match the file is refused")
        check((target.exists(), list((run / "tmp").iterdir()), len((run / "manifest.jsonl").read_text().splitlines())), (False, [], count),
              "and leaves no copy, no temporary file and no manifest line")

        def racing(source, out):                         # another save publishes the same copy while this one is still copying
            write(target, "- Published by another save.\n")
            good(source, out)

        bk.copy_bytes = racing
        raises(bk.BackupError, lambda: bk.save(run, whole), "a copy that appeared meanwhile is not overwritten")
        check((target.read_text(), list((run / "tmp").iterdir())), ("- Published by another save.\n", []), "it stays as it was")
    finally:
        bk.copy_bytes = good
    write(run / "tmp/left-by-a-kill", "- Every byte of th")
    raises(bk.BackupError, lambda: bk.save(run, whole), "a later save does not take over a copy that differs from the file")
    check((target.read_text(), list((run / "tmp").iterdir())), ("- Published by another save.\n", []),
          "it leaves that copy alone, and clears what a killed save left under a temporary name")
    target.unlink()
    check(bk.save(run, whole).startswith("saved: "), True, "once that copy is gone, the real copy is put in place")

    # One save at a time per run folder.
    lock = os.open(run, os.O_RDONLY)
    fcntl.flock(lock, fcntl.LOCK_EX)
    waiting = subprocess.Popen([sys.executable, "-I", str(HERE / "backup.py"), "save", str(run), str(home / "notes/deploy.md")], stdout=subprocess.PIPE, text=True)
    try:
        waiting.wait(timeout=1.5)
    except subprocess.TimeoutExpired:
        pass
    check(waiting.poll(), None, "a save waits while another one holds the run folder")
    os.close(lock)
    check((waiting.wait(timeout=60), waiting.stdout.read().startswith("saved: ")), (0, True), "and goes on when it is free")
    waiting.stdout.close()
    shared = write(home / "one/shared.md", "- Saved by six processes at once.\n")
    six = [subprocess.Popen([sys.executable, "-I", str(HERE / "backup.py"), "save", str(run), str(shared)], stdout=subprocess.PIPE, text=True) for _ in range(6)]
    lines = sorted(p.communicate(timeout=120)[0][:6] for p in six)
    check((lines, [r["real"] for r in manifest(run)].count(str(shared))), (["kept: "] * 5 + ["saved:"], 1), "six saves of one file at once: one copy, one manifest line")

    # A link: the real file is what gets copied, and the line says so.
    line = bk.save(run, shop / "AGENTS.md")
    check(line, f"saved: {shop / 'CLAUDE.md'} (reached through {shop / 'AGENTS.md'}) → {run / 'files' / str(shop / 'CLAUDE.md').lstrip('/')}", "a link is followed")
    check(bk.save(run, shop / "CLAUDE.md").startswith("kept: "), True, "and the real file then counts as saved")

    # Two files with the same name do not collide.
    bk.save(run, at["memory"] / "MEMORY.md")
    bk.save(run, at["ledger"] / "memory/MEMORY.md")
    check(len(list((run / "files").rglob("MEMORY.md"))), 2, "same name, two copies")

    # A path with no file yet is recorded as new, once; things that cannot be copied are refused.
    fresh = home / "new-rule.md"
    check(bk.save(run, fresh).startswith("new: "), True, "a file that does not exist yet")
    check(manifest(run)[-1]["status"], "new", "is in the manifest as new")
    fresh.write_text("- Written by the run.\n", encoding="utf-8")
    check((bk.save(run, fresh).startswith("new: "), [r["status"] for r in manifest(run) if r["real"] == str(fresh)], (run / "files" / str(fresh).lstrip("/")).exists()),
          (True, ["new"], False), "saved again once it exists, it is still new: one state per file, and no copy of what the run wrote")
    os.symlink(home / "nowhere.md", home / "dangling.md")
    raises(bk.BackupError, lambda: bk.save(run, home / "dangling.md"), "a link to nothing is refused")
    raises(bk.BackupError, lambda: bk.save(run, home / "notes"), "a folder is refused")
    locked = write(home / "locked.md", "- Cannot be read.\n")
    out = cli("backup.py", "save", str(run), str(home / "notes"), str(home / "notes/deploy.md"))
    check((out.returncode, "NOT SAVED: " in out.stderr, out.stdout.startswith("kept: ")), (1, True, True), "one failure is exit code 1, the other files are still handled")
    if os.geteuid() != 0:
        locked.chmod(0)
        out = cli("backup.py", "save", str(run), str(locked))
        locked.chmod(0o600)
        check((out.returncode, (run / "files" / str(locked).lstrip("/")).exists()), (1, False), "an unreadable file: not saved")

    # Output is UTF-8 in a locale that is not: a path or a quote with an accent must not stop the tools.
    accent = write(home / "accent/rules.md", "- Répondre en une phrase → pas plus.\n")
    latin = {"LC_ALL": "en_US.ISO8859-1", "LANG": "en_US.ISO8859-1"}
    out = subprocess.run([sys.executable, "-I", str(HERE / "inventory.py"), "--only", "--file", str(accent), "--entries"],
                         capture_output=True, env={**os.environ, **latin}, timeout=120)
    check((out.returncode, "Répondre en une phrase → pas plus." in out.stdout.decode("utf-8")), (0, True), "the inventory prints UTF-8 in a latin-1 locale")
    out = subprocess.run([sys.executable, "-I", str(HERE / "backup.py"), "save", str(run), str(accent)],
                         capture_output=True, env={**os.environ, **latin}, timeout=120)
    check((out.returncode, out.stdout.decode("utf-8").startswith(f"saved: {accent} → ")), (0, True), "and so does the backup")

    # --expect: only the file the user approved is copied, and the edit comes right after.
    approved = write(home / "expect/rule.md", "- As the user saw it.\n")
    seen_sha = sha(approved)
    approved.write_text("- Edited after the OK, with a line above.\n- As the user saw it.\n", encoding="utf-8")
    out = cli("backup.py", "save", str(run), "--expect", seen_sha, str(approved))
    check((out.returncode, out.stdout, "NOT SAVED: " in out.stderr and "is not the file that was approved" in out.stderr,
           (run / "files" / str(approved).lstrip("/")).exists(), [r for r in manifest(run, seen=True) if r["real"] == str(approved)]),
          (1, "", True, False, []), "--expect with the hash of an older state: refused, no copy, no manifest line")
    out = cli("backup.py", "save", str(run), "--expect", sha(approved), str(approved))
    check((out.returncode, out.stdout.startswith("saved: ")), (0, True), "--expect with the file's hash: saved")
    approved.write_text("- Edited again.\n", encoding="utf-8")
    out = cli("backup.py", "save", str(run), "--expect", seen_sha, str(approved))
    check((out.returncode, "is not the file that was approved" in out.stderr), (1, True), "a file saved earlier in the run is checked too")
    late, copy_bytes = write(home / "expect/late.md", "- As the user saw it.\n"), bk.copy_bytes

    def editor(source, out):                              # an editor writes the file between the hash check and the copy
        Path(source).write_text("- An editor's line.\n- As the user saw it.\n", encoding="utf-8")
        copy_bytes(source, out)
    late_sha, bk.copy_bytes = sha(late), editor
    try:
        raises(bk.BackupError, lambda: bk.save(run, late, late_sha), "the hash is checked on the bytes copied, not only before")
    finally:
        bk.copy_bytes = copy_bytes
    check(((run / "files" / str(late).lstrip("/")).exists(), [r for r in manifest(run, seen=True) if r["real"] == str(late)]), (False, []),
          "and a file edited meanwhile leaves no copy and no record")
    dest = home / "expect/promoted.md"
    out = cli("backup.py", "save", str(run), "--expect", "absent", str(dest))
    check((out.returncode, out.stdout.startswith(f"new: {dest} was created empty"), dest.read_bytes(), manifest(run)[-1]["status"]),
          (0, True, b"", "new"), "--expect absent: recorded as new and created empty")
    out = cli("backup.py", "save", str(run), "--expect", "absent", str(dest))
    check((out.returncode, "it exists now" in out.stderr), (1, True), "--expect absent for a file that exists: refused")
    racing, place = home / "expect/racing.md", bk.place

    def other_program(run_, part, real, make=False):     # another program makes the file between the check and the create
        if real == racing and not racing.exists():
            racing.write_text("- Written by another program.\n", encoding="utf-8")
        return place(run_, part, real, make)
    bk.place = other_program
    try:
        raises(FileExistsError, lambda: bk.save(run, racing, "absent"), "the destination is created exclusively")
    finally:
        bk.place = place
    check((racing.read_text(), [r["status"] for r in manifest(run, seen=True) if r["real"] == str(racing)],
           str(racing) in cli("backup.py", "undo", str(run)).stdout),
          ("- Written by another program.\n", ["creating", "abandoned"], False),
          "and what another program wrote there is not overwritten, recorded as new or offered for removal")
    # A save killed between its create and its record (codex-correctness, backup.py:296): the retry knows the
    # empty file is this run's own, records it as new, and undo offers to remove it. The file is private (600).
    killed, note = home / "expect/killed.md", bk._note

    def kill_after_create(run_, record):
        if record.get("real") == str(killed) and record.get("status") == "new":
            raise KeyboardInterrupt
        return note(run_, record)
    bk._note = kill_after_create
    try:
        raises(KeyboardInterrupt, lambda: bk.save(run, killed, "absent"), "a save killed after its create")
    finally:
        bk._note = note
    check((killed.read_text(), oct(killed.stat().st_mode & 0o777)), ("", "0o600"), "the file it made is empty and private")
    out = cli("backup.py", "save", str(run), "--expect", "absent", str(killed))
    check((out.returncode, "created empty by this run" in out.stdout, f"rm -f {killed}" in cli("backup.py", "undo", str(run)).stdout),
          (0, True, True), "the retry takes the file as its own and undo removes it")
    killed.unlink()
    deep = home / "expect/new-folder/rule.md"
    out = cli("backup.py", "save", str(run), "--expect", "absent", str(deep))
    check((out.returncode, "NOT SAVED: " in out.stderr, [r for r in manifest(run, seen=True) if r["real"] == str(deep)]), (1, True, []),
          "a file to create in a folder that does not exist: not saved, nothing recorded")
    deep.parent.mkdir()
    check(cli("backup.py", "save", str(run), "--expect", "absent", str(deep)).returncode, 0, "once the folder is made, it is created")
    for args in (["--expect", "absent"], ["--expect", "12ab", str(dest)], ["--expect", seen_sha, str(dest), str(approved)]):
        check(cli("backup.py", "save", str(run), *args).returncode, 2, f"a wrong --expect is exit code 2: {' '.join(args[:2])}")
    return run


def test_undo(at: dict):
    """The restore commands come from the tool: every path quoted, the mode checked, chmod after the copy."""
    home = at["home"]
    run = bk.start()
    folder = home / "undo"
    odd = write(folder / "it's a \"rule\" $rate.md", "- Before the run.\n", 0o640)
    sibling = write(folder / "it's a \"rule\" .md", "- A sibling that the shell would reach without quotes.\n", 0o644)
    made = folder / "made by the run $x.md"
    before = (odd.read_bytes(), sibling.read_bytes())
    bk.save(run, odd)
    bk.save(run, made, "absent")
    odd.write_text("- Changed by the run.\n", encoding="utf-8")
    odd.chmod(0o600)
    made.write_text("- Written by the run.\n", encoding="utf-8")
    out = cli("backup.py", "undo", str(run))
    lines = out.stdout.splitlines()
    check((out.returncode, len(lines), all(" && chmod 0640 " in x for x in lines if x.startswith("cp "))), (0, 2, True), "one command per file, chmod only after the copy")
    done = subprocess.run(["sh", "-c", out.stdout], capture_output=True, text=True, env={"PATH": os.environ["PATH"]}, timeout=30)
    check((done.returncode, odd.read_bytes(), stat.S_IMODE(odd.stat().st_mode), made.exists(), sibling.read_bytes(), sorted(p.name for p in folder.iterdir())),
          (0, before[0], 0o640, False, before[1], sorted([odd.name, sibling.name])),
          "run by the shell, the commands put back the bytes and the mode, remove the new file, and touch nothing else")
    # A mode that is not one, in a manifest line that was tampered with: no command for that file.
    other = write(home / "undo2/rule.md", "- Another rule.\n")
    bk.save(run, other)
    lines = (run / "manifest.jsonl").read_text().splitlines()
    record = json.loads(next(x for x in lines if f'"{other}"' in x and '"saved"' in x))
    (run / "manifest.jsonl").write_text("\n".join(x if json.loads(x) != record else json.dumps({**record, "mode": "0644; rm -rf ~"}) for x in lines) + "\n")
    out = cli("backup.py", "undo", str(run))
    check((out.returncode, "rm -rf" in out.stdout, f"NO COMMAND: {other}" in out.stderr, len(out.stdout.splitlines())), (1, False, True, 2),
          "a mode that is not octal gets no command, and the other files still do")


def test_run_folder(at: dict, run: Path):
    """What counts as a run folder, and where one may be."""
    home, shop, source = at["home"], at["shop"], at["home"] / "notes/deploy.md"
    base = run.parent
    out = cli("backup.py", "start")
    made = Path(out.stdout.strip())
    check((out.returncode, made.parent, sorted(p.name for p in made.iterdir())), (0, base, ["files", "last", "tmp"]), "start prints the folder it made")
    check((cli("backup.py").returncode, cli("backup.py", "save", str(run)).returncode, cli("backup.py", "diff", str(run)).returncode), (2, 2, 2), "a wrong command line is exit code 2")

    def refused(folder, label, env=None, file=source):
        out = cli("backup.py", "save", str(folder), str(file), env=env)
        check((out.returncode, out.stdout), (1, ""), label)
        return out.stderr

    check("not a run folder of this machine" in refused(home / "notes", "a folder that start did not make is refused"), True, "and the message says why")
    (at["tmp"] / "anywhere/files").mkdir(parents=True)
    refused(at["tmp"] / "anywhere", "a folder with files/ in it, outside the state folder, is refused")
    check(list((at["tmp"] / "anywhere/files").iterdir()), [], "and nothing is written there")
    refused(base, "the machine's folder is not a run folder")
    refused(made, "a run folder of another machine tag is refused", env={"ATLAS_MACHINE": "box-b"})

    def fresh():
        return Path(cli("backup.py", "start").stdout.strip())

    public = fresh()
    public.chmod(0o755)
    check("not a private run folder" in refused(public, "a run folder that others can read is refused"), True, "and the message says why")
    for part in ("files", "last", "tmp"):
        linked, elsewhere = fresh(), at["tmp"] / f"elsewhere-{part}"
        elsewhere.mkdir(mode=0o700)                       # private, like the folder it stands in for: only being a link is wrong with it
        (linked / part).rmdir()
        os.symlink(elsewhere, linked / part)
        refused(linked, f"a run folder whose {part}/ is a link is refused")
        check(list(elsewhere.iterdir()), [], "and nothing lands behind the link")
    tracked, linked = write(at["tmp"] / "tracked.txt", "a tracked file\n", 0o600), fresh()
    os.symlink(tracked, linked / "manifest.jsonl")
    refused(linked, "a run folder whose manifest is a link is refused")
    check(tracked.read_text(), "a tracked file\n", "and the file behind it is not appended to")
    loose = fresh()
    write(loose / "manifest.jsonl", "", 0o644)
    refused(loose, "a manifest that others can read is refused")
    raises(OSError, lambda: bk.save(linked, source), "and a manifest that became a link after the check is still not written through")
    check((tracked.read_text(), list((linked / "files").rglob("*.md"))), ("a tracked file\n", []), "nothing is appended, and no copy is made")

    # A link below files/, on the way to the copy.
    deep, behind = fresh(), at["tmp"] / "behind"
    behind.mkdir()
    inner = deep / "files" / str(source.parent).lstrip("/")
    inner.parent.mkdir(parents=True)
    os.symlink(behind, inner)
    out = cli("backup.py", "save", str(deep), str(source))
    check((out.returncode, "NOT SAVED: " in out.stderr, list(behind.iterdir()), (deep / "manifest.jsonl").exists()), (1, True, [], False),
          "a link on the way to the copy: not saved, nothing written through it")

    # A path that is a link to a run folder is that run folder.
    alias = at["tmp"] / "run-alias"
    os.symlink(made, alias)
    out = cli("backup.py", "save", str(alias), str(source))
    check((out.returncode, out.stdout.startswith(f"saved: {source} → {made}/files/")), (0, True), "a link to a run folder is resolved first")

    # The machine tag of a record is the run's, whatever the config says by the time of the save.
    os.environ["ATLAS_MACHINE"] = "box-b"
    try:
        bk.save(made, home / "accent/rules.md")
    finally:
        del os.environ["ATLAS_MACHINE"]
    check(manifest(made)[-1]["machine"], "box-a", "a record carries the machine tag of its run folder")

    # No run folder inside a git checkout, also when git cannot be asked.
    nogit = at["tmp"] / "nogit"
    nogit.mkdir()
    for label, env in (("", {}), (", also when git is not installed", {"PATH": str(nogit)}), (", also when GIT_DIR points nowhere", {"GIT_DIR": str(nogit / "none.git")})):
        out = cli("backup.py", "start", env={"XDG_STATE_HOME": str(shop / "state"), **env})
        check((out.returncode, "inside a git checkout" in out.stderr, (shop / "state").exists()), (1, True, False), f"no run folder inside a git checkout{label}")
    inside = shop / "state/atlas/compound/memory-review/box-a/20260102T030405Z"
    for part in ("files", "last", "tmp"):
        (inside / part).mkdir(mode=0o700, parents=True)
    for folder in (inside, inside.parent):
        folder.chmod(0o700)
    out = cli("backup.py", "save", str(inside), str(source), env={"XDG_STATE_HOME": str(shop / "state")})
    check((out.returncode, "inside a git checkout" in out.stderr, list((inside / "files").iterdir())), (1, True, []), "and no copy into a run folder that sits in one")
    blocked = at["tmp"] / "blocked.env"
    blocked.mkdir()
    out = cli("backup.py", "start", env={"ATLAS_CONFIG": str(blocked)})
    check((out.returncode, "CONFIG NOT READABLE" in out.stderr), (1, True), "a config that cannot be read stops the backup")


def test_diff(at: dict):
    """What a change did, as the workflow shows it: changed lines only, per change, no secret."""
    home = at["home"]
    run = bk.start()

    def shown(path, edit):
        check(bk.save(run, path)[:5] in ("saved", "kept:", "new: "), True, f"saved before the change: {path.name}")
        edit()
        return bk.diff(run, path)

    plain = write(home / "diff/plain.md", "- Deploy on Tuesdys.\n- Keep diffs small.\n- Ask before a force push.\n")
    out = shown(plain, lambda: plain.write_text(plain.read_text().replace("Tuesdys", "Tuesdays")))
    check(out.splitlines(), [f"changed: {plain}", "@@ -1 +1 @@", "-- Deploy on Tuesdys.", "+- Deploy on Tuesdays.", f"sha256 now: {sha(plain)}"],
          "a diff: the changed lines, no line around them, and the file's new hash")
    out = shown(plain, lambda: plain.write_text(plain.read_text().replace("small", "short")))
    check(out.splitlines()[1:4], ["@@ -2 +2 @@", "-- Keep diffs small.", "+- Keep diffs short."], "the next diff shows the next change only, not the run so far")
    check(bk.diff(run, plain).splitlines(), out.splitlines(), "asking twice gives the same answer")
    check(shown(plain, lambda: None).splitlines(), [f"no change: {plain}", f"sha256 now: {sha(plain)}"], "no change")
    out = shown(plain, lambda: plain.write_text(plain.read_text().rstrip("\n")))
    check(out.splitlines()[0], f"changed: {plain} (line endings or the last line's end only)", "a change of the last line's end is not called no change")

    # A file with a secret in it: line numbers only, whatever line the change is on.
    risky = write(home / "diff/risky.md", f"- Deploy on Tuesdys.\n- The staging password is password={PASSWORD}\n- Keep diffs small.\n- The old key is {TOKEN} for now.\n")
    out = shown(risky, lambda: risky.write_text(risky.read_text().replace("Tuesdys", "Tuesdays")))
    check(out.splitlines(), [f"changed: {risky} (content not shown: the file holds, or held before this change, what looks like a secret)", "@@ -1 +1 @@",
                             f"sha256 now: {sha(risky)}"], "a spelling fix next to a password: line numbers only")
    out = shown(risky, lambda: risky.write_text("".join(x for x in risky.read_text().splitlines(keepends=True) if "password=" not in x and TOKEN not in x)))
    check((out.splitlines()[1:3], PASSWORD in out, TOKEN in out), (["@@ -2 +1,0 @@", "@@ -4 +2,0 @@"], False, False), "removing the secret lines: their numbers, not their text")
    out = shown(risky, lambda: risky.write_text(risky.read_text().replace("small", "short")))
    check((out.splitlines()[1:4], PASSWORD in out, TOKEN in out), (["@@ -2 +2 @@", "-- Keep diffs small.", "+- Keep diffs short."], False, False),
          "a later change in the same file: its own lines, and nothing of what was removed before")
    block = write(home / "diff/key.md", f"- Deploy key below.\n\n{KEY_LINE}\n{KEY_BODY[0]}\n{KEY_END}\n")
    out = shown(block, lambda: block.write_text("- Deploy key below.\n"))
    check((out.count("\n"), KEY_BODY[0] in out, "content not shown" in out), (2, False, True), "removing a private key block prints none of its lines")

    # The whole output goes through the mask, the path included.
    named = TOKEN.replace("a1B2", "i9J0")
    odd = write(home / f"diff/{named}.md", "- One.\n")
    out = shown(odd, lambda: odd.write_text("- One.\n- Two.\n"))
    check((named in out, out.splitlines()[0], out.splitlines()[2]), (False, f"changed: {home}/diff/{inv.MASK}.md", "+- Two."), "a path that looks like a secret is masked too")

    # New files, removed files, and a file that was never saved.
    made = home / "diff/made.md"
    out = shown(made, lambda: made.write_text("- First.\n- Second.\n"))
    check(out.splitlines(), [f"created: {made}", "@@ -0,0 +1,2 @@", "+- First.", "+- Second.", f"sha256 now: {sha(made)}"], "a new file: every line is new")
    gone = write(home / "diff/gone.md", "- A memory to delete.\n- Its second line.\n")
    out = shown(gone, gone.unlink)
    check(out, f"removed: {gone} (2 lines); its copy from before this run: {run / 'files' / str(gone).lstrip('/')}", "a removed file: where its copy is")
    raises(bk.BackupError, lambda: bk.diff(run, home / "notes/deploy.md"), "a file with no save in this run is not compared")
    out = cli("backup.py", "diff", str(run), str(home / "notes/deploy.md"), str(plain))
    check((out.returncode, "NOT COMPARED: " in out.stderr, out.stdout.startswith(f"changed: {plain} (line endings")), (1, True, True), "from the command line: exit code 1, the other files still compared")

    # Every line the tool prints is masked: success, early return and error, on both streams.
    hidden = TOKEN.replace("a1B2", "k1L2")
    secret = write(home / f"diff/{hidden}.md", "- One.\n")
    never = home / f"diff/never-{hidden}.md"
    outputs = []
    for args in (("save", secret), ("diff", secret), ("save", secret), ("diff", never), ("save", home / f"diff/{hidden}")):
        out = cli("backup.py", args[0], str(run), str(args[1]))
        outputs.append((out.returncode, out.stdout + out.stderr))
    secret.unlink()
    out = cli("backup.py", "diff", str(run), str(secret))
    outputs.append((out.returncode, out.stdout + out.stderr))
    check([(code, hidden in text, inv.MASK in text) for code, text in outputs], [(0, False, True), (0, False, True), (0, False, True),
                                                                                (1, False, True), (0, False, True), (0, False, True)],
          "saved, no change, kept, not compared, new and removed: the path is masked in each")

    # A file that is not UTF-8 text: line numbers only, whatever it holds.
    wide = home / "diff/wide.md"
    wide.write_bytes("- Deploy on Tuesdays.\n".encode("utf-16-le"))
    out = shown(wide, lambda: wide.write_bytes(("- Deploy on Tuesdays.\npassword=" + "wideValue" + "Seven7\n").encode("utf-16-le")))
    check(("content not shown: the file is not UTF-8 text" in out, "wideValue" in out.replace("\x00", ""), "@@" in out), (True, False, True),
          "UTF-16 text with a password in it: line numbers only")
    latin = write(home / "diff/latin.md", "- One.\n")
    out = shown(latin, lambda: latin.write_bytes("- Caf\u00e9 on Tuesdays.\n".encode("latin-1")))
    check(("not UTF-8 text" in out, "Caf" in out, "@@" in out), (True, False, True), "bytes that are not UTF-8, with no NUL: line numbers only")
    nul = write(home / "diff/nul.md", "- One.\n")
    out = shown(nul, lambda: nul.write_bytes(b"- One.\n- p\x00a\x00s\x00s\x00.\n"))
    check(("not UTF-8 text" in out, "\x00" in out), (True, False), "a NUL byte: line numbers only")

    # The copy of the last save is gone or was changed: nothing is compared, never "the whole file is new".
    kept = write(home / "diff/kept.md", "- One.\n- Two.\n")
    bk.save(run, kept)
    last = run / "last" / str(kept).lstrip("/")
    last.unlink()
    out = cli("backup.py", "diff", str(run), str(kept))
    check((out.returncode, out.stdout, "NOT COMPARED: " in out.stderr, "- One." in out.stderr), (1, "", True, False), "a lost last copy: not compared")
    bk.save(run, kept)
    last.write_text("- Something else.\n")
    raises(bk.BackupError, lambda: bk.diff(run, kept), "a last copy that is not what the save recorded: not compared")

    # One changed line above many identical ones prints that line only.
    many = write(home / "diff/many.md", "- First.\n" + "- Same.\n" * 200)
    out = shown(many, lambda: many.write_text("- Changed.\n" + "- Same.\n" * 200))
    check(out.splitlines()[1:-1], ["@@ -1 +1 @@", "-- First.", "+- Changed."], "a one-line change among 200 repeated lines: one line each way")
    out = shown(many, lambda: many.write_text("- Changed again.\n" + "- Same.\n" * 200 + "- Last.\n"))
    check(out.splitlines()[1:-1], ["@@ -1 +1 @@", "-- Changed.", "+- Changed again.", "@@ -201,0 +202 @@", "+- Last."],
          "changes at both ends of the repeated lines: those lines only, the repeats are still matched up")
    large = write(home / "diff/large.md", "".join(f"- Rule {n}.\n" for n in range(3000)))
    out = shown(large, lambda: large.write_text(large.read_text().replace("- Rule 1500.\n", "- Rule 1500, edited.\n")))
    check(out.splitlines()[1:-1], ["@@ -1501 +1501 @@", "-- Rule 1500.", "+- Rule 1500, edited."], "one change in a file of 3000 lines: that line")


def test_leaks(at: dict):
    """Fuzzed secrets in the forms a mask can miss, the home folder's path (it carries the user's
    name) and the user and host names of the machine this runs on: no output of the inventory or of
    `diff` carries a secret, and no table carries the home folder's path."""
    import getpass
    import random
    import socket
    rng = random.Random(20261205)
    home = at["home"]
    word = lambda n: "".join(rng.choice("abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(n))
    secrets, lines = [], []
    for n in range(40):
        a, b = word(8), word(9)
        form = [f'password: "{a}\\"{b}"', f"api_key = '{a}\\'{b}'", f'"token": "{a}\\\\\\"{b}"', f"DB_PASSWORD={a}{b}",
                f"Authorization: Bearer {a}{b}", f"https://deploy:{a}{b}@example.invalid/x", f"ghp_{a}{b}{word(19)}",
                f"secret: `{a}\\`{b}`", f"PGPASSWORD='{a} {b}'", f"client_secret = \"{a}\\\"{b}\"",
                f"mysql -u shop -p{a}{b} shopdb", f"sshpass -p {a}{b} ssh box", f"Contraseña: {a} {b}"][n % 13]
        secrets += [a, b]
        lines.append(f"- Note {n}: {form} for the staging box.")
    machine_words = [w for w in {getpass.getuser(), socket.gethostname().split(".")[0]} if len(w) >= 3]
    # The mask itself, which every other field goes through: an escaped quote is part of the value (codex-privacy).
    check([inv.mask(t) for t in ('password: "blue\\"green" ok', "api_key='a\\'bcd' ok", 'pass: "x\\\\" ok')],
          [f'password: "{inv.MASK}" ok', f"api_key='{inv.MASK}' ok", f'pass: "{inv.MASK}" ok'], "an escaped quote does not end a value")
    lines.append(f"- The notes live in `{home}/private-notes/plan.md` and {home}/other.md.")
    leaky = write(home / ".claude/rules/leaky.md", "# Leaky\n\n" + "\n".join(lines) + "\n")
    data, _, _ = collect(files=[str(leaky)], only=True)
    args = ("--only", "--file", str(leaky))
    forms = {"--json": cli("inventory.py", *args, "--json"), "table": cli("inventory.py", *args),
             "--entries": cli("inventory.py", *args, "--entries")}
    for form, out in forms.items():
        text = out.stdout + out.stderr
        check((len(out.stdout) > 200, [s for s in secrets if s in text]), (True, []), f"no fuzzed secret in the inventory: {form}")
    for form in ("table", "--entries"):
        check([line for line in (forms[form].stdout + forms[form].stderr).splitlines() if str(home) in line], [],
              f"the home folder is ~ in the {form} output, quotes included")
    record = next(f for f in data["files"] if f["path"] == str(leaky))
    quotes = [e["quote"] for e in record["entries"]]
    check(quotes[-1], "The notes live in `~/private-notes/plan.md` and ~/other.md.", "a quote writes the home folder as ~")
    check([q for q in quotes[:-1] if q != inv.MASK], [], "a line that holds a secret is never quoted, only marked")
    # The user and host names of this machine stand in no output when the files do not name them.
    plain = write(home / ".claude/rules/plain-names.md", "# Plain\n\n- Keep answers short.\n")
    out = cli("inventory.py", "--only", "--file", str(plain), "--entries")
    check([w for w in machine_words if w in out.stdout + out.stderr and w not in str(home)], [], "no user or host name of this machine")
    # diff, before and after a change that adds fuzzed secrets: line numbers only.
    run = bk.start()
    target = write(home / "leak-diff/memory.md", "- Keep answers short.\n")
    bk.save(run, target)
    target.write_text("- Keep answers short.\n" + "\n".join(lines[:10]) + "\n", encoding="utf-8")
    out = cli("backup.py", "diff", str(run), str(target))
    check((out.returncode, [s for s in secrets[:20] if s in out.stdout + out.stderr], "content not shown" in out.stdout),
          (0, [], True), "diff of a change that adds secrets: no secret, line numbers only")


def test_workflow(at: dict):
    """The workflow's contracts with the tools: what step 4 runs, what it refuses, and the commands it relays."""
    text = (HERE.parent / "workflows/review.md").read_text(encoding="utf-8")
    step_4_1 = text[text.index("1. **Check that nothing moved since the user approved.**"):text.index("2. **Name the real file.**")]
    check(("`repeats`" in step_4_1, "the approval is void" in step_4_1, "**Stop and wait.**" in step_4_1.split("`repeats`")[1]), (True, True, True),
          "step 4.1 voids an approval for a numbered copy once its file changed, and asks again")
    check(('backup.py" save "{RUN_DIR}" --expect {SHA256} "{FILE}"' in text, "--expect absent" in text), (True, True),
          "step 4.3 passes the approved hash, or absent, to the copy")
    report = text[text.index("### 5. Report"):]
    check(('backup.py" undo "{RUN_DIR}"' in report, "cp " in report.replace("`cp -p`", ""), "chmod" in report), (True, False, False),
          "the report relays the tool's restore lines and composes none")
    found = re.findall(r'`(sh "[^"`]*/python\.sh" [^`]*feedback\.py"[^`]*)`', text)
    check([cmd.split('feedback.py" ')[1] for cmd in found], ["list --json --local"], "the feedback command asks GitHub nothing")
    command = found[0].replace("{SKILL_DIR}", str(HERE.parent))
    args = re.findall(r'"([^"]+)"|(\S+)', command)
    args = [a or b for a, b in args]
    check((args[0], args[1].endswith("/../setup/tools/python.sh")), ("sh", True), "it starts the way every tool starts: the plugin's launcher")
    out = subprocess.run([sys.executable, "-I", *args[2:]], capture_output=True, text=True, timeout=120, cwd=at["tmp"] / "empty",
                         env={**os.environ, "PATH": str(at["tmp"] / "nogit")})
    check((out.returncode, json.loads(out.stdout or "{}").get("local")), (0, True), "and it runs, reading this machine only")


def main():
    for name in ("CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PROJECT_DIR_NAME", "ATLAS_MACHINE", "ATLAS_COMPOUND_REPO", "ATLAS_COMPOUND_DATA", "PWD"):
        os.environ.pop(name, None)
    start = os.getcwd()
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        decoy = tmp / "decoy"
        decoy.mkdir()
        os.environ.update(HOME=str(tmp / "home"), XDG_STATE_HOME=str(tmp / "state"), ATLAS_CONFIG=str(tmp / "atlas.env"),
                          GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_CEILING_DIRECTORIES=str(tmp),
                          GIT_DIR=str(decoy / "repo.git"), GIT_INDEX_FILE=str(decoy / "index"), GIT_WORK_TREE=str(decoy / "tree"))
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
            test_links(at)
            test_ids(at, first_ids)
            test_loaded_part(at)
            test_failures(at)
            test_antigravity(at)
            test_environment(at)
            run = test_backup(at)
            test_run_folder(at, run)
            test_diff(at)
            test_undo(at)
            test_leaks(at)
            test_workflow(at)
            check(list(decoy.iterdir()), [], "no git call reached the repository, index or work tree that the environment names")
        finally:
            os.chdir(start)
    print(f"selftest ok ({checks} checks)")


if __name__ == "__main__":
    main()
