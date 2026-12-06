"""Parity checks for the native log hook: `uv run --no-project --quiet python -I selftest.py`.

The Python modules in ../scripts are the reference and the native build (this folder) must write
the same bytes. Python is right by definition: any difference is a bug of the port.

1. gen.py --check: the tables and the module data the port was generated from are this Python's.
2. With a native build (scripts/build-hook.sh made one for this plugin version) and its probe:
   - the probe runs the port's parts (the regex engine on every pattern the hook uses, each
     redaction rule alone, redact/keep/secret/token, the shell word splitter, the programs of a
     command line, json.loads with str() and the length of json.dumps, urlsplit, the path
     functions with `~name`, a path from `~`, float repr and round) on the same inputs as
     Python, inputs longer than the log keeps included;
   - events: every event the base selftest builds a record from, plus generated ones (secrets,
     odd Unicode, lone surrogates, huge and deep inputs, other encodings, malformed JSON, wrong
     types, brain lookups, transcripts), each run by Python and by the native hook into a fresh
     folder: the files, their bytes and their modes must be the same (the time stamp aside);
   - the base selftest (../scripts/selftest.py) runs again with the native hook in place of the
     Python half: all its checks must pass, and every log tree must equal the Python run's;
   - log-hook.sh picks the native hook when it was built from this folder's sources, and Python
     otherwise, and many native hooks appending at once keep every line whole.
   Without a build, part 2 is skipped with a note, or fails with ATLAS_COMPOUND_REQUIRE_NATIVE=1
   (a run that must check parity, like the one before a pull request), as a missing probe does.

    selftest.py [--fuzz N] [--seed S] [--keep-going]
"""
import sys

sys.dont_write_bytecode = True

import contextlib
import errno
import importlib.util
import io
import json
import math
import os
import pwd
import random
import re
import shutil
import socket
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
import log_lookup  # noqa: E402
import log_record as rec  # noqa: E402
import log_redact as red  # noqa: E402

spec = importlib.util.spec_from_file_location("base_selftest", SCRIPTS / "selftest.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

checks = 0
TS = re.compile(rb'"ts":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"')


failures = []  # with --keep-going, every failed check, else the first one raises


def check(actual, expected, label):
    global checks
    if actual != expected:
        if failures is not None and KEEP_GOING:
            failures.append(label.split("\n")[0][:200])
            return
        raise AssertionError(f"{label}:\n  python: {expected!r}\n  native: {actual!r}")
    checks += 1


KEEP_GOING = False


def version() -> str:
    return json.loads((PLUGIN / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]


def cache_root(env=os.environ) -> Path:
    cache = env.get("XDG_CACHE_HOME", "")
    return Path(cache if cache.startswith("/") else env.get("HOME", "") + "/.cache") / "atlas" / "compound" / "hook"


# --- 1. generated files ----------------------------------------------------------------------

def test_generated():
    for path, text in ((HOOK / "src" / "tables.rs", gen.tables()), (HOOK / "src" / "python.rs", gen.python())):
        check(path.read_text(encoding="utf-8") == text, True, f"{path.name} is what gen.py makes from this Python (run gen.py)")


# --- inputs --------------------------------------------------------------------------------------

ODD = ["\u212a", "\u017f", "\u0131", "\u0130", "\u00df", "\u1e9e", "\u03a3", "\u0345", "\u1fbe", "\x1c", "\x1d", "\x1e", "\x1f", "\x85", "\xa0",
       "\u2028", "\u2029", "\u3000", "\u200b", "\u0663", "\u00b2", "\u2167", "\u0301", "\ufeff", "\ufffd", "\U0001f642", "\ud800", "\udc80",
       "\udfff", "\x00", "\x0b", "\x0c", "\r", "\n", "\t", "\u2047", "\uff0f", "\uff20", "\u2100", "\U00040000", "\ue000", "\u0660",
       "\u01c5", "\u2160", "\uff21", "\u24b6", "\u1d400", "\u0391", "\u03c2", "\ua7cb", "\ua7cc", "\U0001e030", "\u1c89", "\U000e0000",
       "\U0010fffd", "\U0001f1e6"]
PIECES = ["'", '"', "`", "\\", "$", "$(", ")", "(", "{", "}", "[", "]", ",", ";", "&", "&&", "|", "||", "<", ">", "<<", "=", "==", ":",
          "//", "/", "?", "#", "@", "-", "--", "-p", "-u", "-H", "-d", "-E", "-U", "-e", " ", "  ", "\\\n", "%", "+", ".", "~", "*",
          "curl ", "mysql ", "env ", "aws configure set ", "gh secret set ", "docker login ", "sshpass ", "export ", "sh -c ",
          "password", "Token", "PWD", "pw", "dbPwd", "auth", "KEY", "secret", "session", "cookie", "Authorization", "bearer ",
          "ghp_" + "A1b2" * 6, "github_pat_" + "x1" * 12, "sk-" + "q" * 20, "xoxb-12345678901", "AKIA" + "ABCDEFGH" * 2,
          "glpat-" + "z" * 20, "AIza" + "a" * 35, "hf_" + "B2" * 16, "sk_live_" + "c" * 16, "eyJabcdef.eyJabcdef.sig",
          "0123456789abcdef" * 2, "QWxhZGRpbjpvcGVuIHNlc2FtZQabc123XYZabc123XYZ", "123456789:" + "AbC-d_eF" * 4,
          "https://u:p@h.example.com:8080/a?b=c&d=e#f", "hooks.slack.com/services/T0/B0/x", "/bot1234567:" + "a" * 30,
          "machine h login u password p", "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
          "'''x y'''", '"""x y"""', '\\"\\"\\"x\\"\\"\\"', "[redacted]", "[12 chars]", "\U0001f642", "\u212a", "\u0130",
          "projects/", "projects/-", "/projects/-Users-a1-Code-Bb2-x9Yz8wV7uT6sR5qP4oN3/", "-T-tmpXy9-"]


def seed_texts() -> list:
    texts = []
    for (positive, secret), plain in base.REDACTION.values():
        texts += [positive, secret, plain]
    texts += [t for t, _ in base.COMMAND_SECRETS] + list(base.COMMAND_PLAIN)
    texts += ["a." * 2048, "a-" * 2048, "--" + "a" * 4000, "x" * 4096, "=" * 4096, "a=b " * 1000, "://" * 1300,
              "-----BEGIN PRIVATE KEY-----" * 150, '"' * 4096, "key" * 1300, "curl " * 820, "curl -E" * 586, "/bot1" * 820,
              "{" + "a" * 4095, "{token:" * 585, ",pw" * 1365, "123456:" * 585]
    texts += [c[:4096] for c in ("A=1 " * 1024, "curl " + "-d a " * 818, "mysql " + "-p a " * 818, "a=$(" * 1024, "x=" + "(" * 4094,
                                 "&a=" * 1365, "-H 'a:" * 682, "curl " * 819, "curl -E a" * 455, "cat " + "a.md " * 818,
                                 "qmd query '" + "a " * 2040 + "'", "cd a; " * 682)]
    texts += ["", " ", "x", "TOKEN=" + "a" * 600, "word " * 200, "x " * 2500, "x " * 2040 + "ghp_abcdefghijklmnopqrstuvwxyz0123456789"]
    texts += [f"echo {c} PASSWORD{c}: v{c}al ue" for c in ODD] + [f"{c}curl -u a{c}:b{c}c x" for c in ODD]
    texts += ["\u212aEY=x1 y", "TO\u212aEN: abc", "pa\u017f\u017fword=x", "\u0130D_TOKEN=abc", "Pa\u017fs: x", "dbP\u212ad: a b"]
    return texts


def mutate(rng: random.Random, text: str) -> str:
    out = text
    for _ in range(rng.randint(1, 6)):
        i = rng.randint(0, len(out))
        piece = rng.choice(PIECES) if rng.random() < 0.7 else rng.choice(ODD)
        out = out[:i] + piece + out[i:]
    if rng.random() < 0.1:
        out = out * rng.randint(2, 40)
    return out


def corpus(rng: random.Random, n: int) -> list:
    seeds = seed_texts()
    made = [mutate(rng, rng.choice(seeds)[:rng.choice((60, 300, 5000))]) for _ in range(n)]
    made += ["".join(rng.choice(PIECES + ODD) for _ in range(rng.randint(1, 40))) for _ in range(n)]
    return seeds + made


# --- 2a. the probe ---------------------------------------------------------------------------------

PATTERNS = ([(p, True) for _, p, _, _ in red.RULES] + [(c, False) for _, _, _, c in red.RULES if isinstance(c, str)]
            + [(red.MARKED, False), (red.INNER.pattern, False), (log_lookup.HEADER_EXIT.pattern, False), (cc.MACHINE.pattern, False)]
            + [(red.OTHER_HOME.pattern, False), (red.TILDE_USER.pattern, False), (red.LOCAL_NAME.pattern, False)]
            + [(getattr(rec, n).pattern, False) for n in ("COMMAND", "ID", "NAME", "KEY", "STEM", "ODD")]
            + [(p, False) for p in (r"[^A-Za-z0-9_.-]", r"gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]", r"Exit code:? (\d{1,9})\Z",
                                    r"^\w+=", r"^\$\{?\w+\}?$", r":\d+\Z", r"[^a-z0-9_-]+", r"\Av[a-fA-F0-9]+\..+\Z",
                                    r"\s*(?:export\s+)?ATLAS_COMPOUND_LOG\s*=(.*)")])


def spans(m, groups):
    return [list(m.span(g)) if m.span(g) != (-1, -1) else None for g in range(groups + 1)]


def python_answer(task):
    op, t = task["op"], task.get("text", "")
    if op == "redact":
        return red.redact(t)
    if op == "rule":
        return red.COMPILED[task["index"]](t)
    if op == "keep":
        return red.keep(t, task["limit"])
    if op == "secret":
        return red.secret(t)
    if op == "token":
        return red.token(t)
    if op == "regex":
        rx = re.compile(task["pattern"], re.S if task["dotall"] else 0)
        if task["mode"] == "match":
            m = rx.match(t)
            return spans(m, rx.groups) if m else None
        if task["mode"] == "findall":
            return [spans(m, rx.groups) for m in rx.finditer(t)]
        return rx.sub(task["template"], t)
    if op == "words":
        try:
            return list(log_lookup.words(t))
        except ValueError:
            return "ValueError"
    if op == "commands":
        return log_lookup.commands(t)
    if op == "programs":
        return list(rec.programs(t))
    if op == "place":
        return red.place(t, task["limit"])
    if op == "query":
        return red.query(t, task["limit"])
    if op == "loads":
        try:
            value = json.loads(bytes(task["bytes"]))
        except RecursionError:
            return "Depth"
        except ValueError:
            return "Value"
        return {"str": str(value), "len": len(json.dumps(value, ensure_ascii=False))}
    if op == "url":
        try:
            parts = rec.urlsplit(t)
            host = (parts.hostname or "") + (f":{parts.port}" if parts.port else "")
        except ValueError:
            return None
        return [host, parts.path]
    if op == "realpath":
        try:
            return os.path.realpath(t)
        except (ValueError, OSError):
            return "raise"
    if op == "relpath":
        try:
            return os.path.relpath(t, task["start"])
        except (ValueError, OSError):
            return "raise"
    if op == "normpath":
        return os.path.normpath(t)
    if op == "expanduser":
        try:
            return os.path.expanduser(t)
        except ValueError:
            return "raise"
    if op == "float":
        return [repr(task["value"]), repr(round(task["value"], 6))]
    if op == "lower":
        return t.lower()
    raise ValueError(op)


def run_probe(probe: Path, tasks: list) -> list:
    data = "".join(json.dumps(t) + "\n" for t in tasks).encode()
    done = subprocess.run([str(probe)], input=data, capture_output=True, timeout=600, cwd="/")
    check(done.returncode, 0, "the probe ran")
    return [json.loads(line) for line in done.stdout.decode().splitlines()]


def compare(probe: Path, tasks: list, what: str):
    answers = run_probe(probe, tasks)
    check(len(answers), len(tasks), f"{what}: one answer per task")
    for task, got in zip(tasks, answers):
        task = json.loads(json.dumps(task))  # what the probe read: two lone surrogates side by side are one character there
        want = python_answer(task)
        if isinstance(want, tuple):
            want = list(want)
        check(got, json.loads(json.dumps(want)), f"{what}: {json.dumps(task)[:300]}")


def float_values(rng) -> list:
    values = [0.0, -0.0, 1.0, 0.1, 0.2809205, 1e16, 1e15, 1e-5, 1e-4, 123456789012345678.0, 2.675, 0.0078125, 0.0000005, -1e-7,
              2 ** 53, 9007199254740991.5, 5e-324, 1.7976931348623157e308, 0.30000000000000004, 1e22, 1e-7, 0.5, 1.5, 2.5]
    values += [rng.uniform(-1, 1) * 10 ** rng.randint(-12, 18) for _ in range(400)]
    values += [rng.randint(0, 10 ** 8) / 2 ** rng.randint(0, 30) for _ in range(200)]
    values += [2.0 ** e for e in range(-1074, 1024)] + [-(2.0 ** e) for e in range(-60, 60)] + [5.960464477539063e-08]
    return values


def byte_inputs(rng) -> list:
    out = []
    docs = ['{"a": 1}', '[1, 2.0, -0, -0.0, 1e400, -1e400, 1E5, 0.1e-3]', '[NaN, Infinity, -Infinity]', '{"a": 1, "a": 2, "b": 3, "a": 4}',
            '"\\ud800"', '"\\ud83d\\ude00"', '"\\ud83d\\u0041"', '"\\udc00\\ud800"', '"\\ud800\\uZZZZ"', '"x\\u00e9\\/\\b\\f\\n\\r\\t"',
            '{"k": "\\u0000\\u001f\\u007f"}', '1' * 4300, '1' * 4301, '-' + '1' * 4300, '9' * 30, '-9223372036854775809', '[true, false, null]',
            '{"a": [{"b": {"c": [1, {"d": "e"}]}}]}', '  {"a" : 1 , "b":[ ] }  ', '{"a": 1,}', '[1,]', '[01]', '[1.]', '[.5]', '[1e]', '[-]',
            '{"a" 1}', '{a: 1}', "{'a': 1}", '"unterminated', '"tab\there"', '[1] x', '', ' ', 'nul', 'NaNx', '[-Infinity1]', '"\\x"',
            '{"\\ud800": "k"}', '[' * 9998 + ']' * 9998, '[' * 9999 + ']' * 9999, '{"a":' * 5000 + '1' + '}' * 5000,
            json.dumps({"s": "".join(ODD)}), json.dumps({"s": "".join(ODD)}, ensure_ascii=False)]
    for d in docs:
        b = d.encode("utf-8", "surrogatepass")
        out.append(b)
    sample = json.dumps({"k": "v\u00e9\U0001f642", "n": [1, 2]})
    for enc in ("utf-16", "utf-16-le", "utf-16-be", "utf-32", "utf-32-le", "utf-32-be", "utf-8-sig"):
        out.append(sample.encode(enc))
        out.append(sample.encode(enc)[:-1])
    out += [b'"\xed\xa0\x80"', b'"\xed\xb2\x80"', b'"\xff"', b'"\xc0\xaf"', b'"\xf4\x90\x80\x80"', b'\xef\xbb\xbf{"a": 1}',
            b'\xff\xfe' + '"\ud800"'.encode("utf-16-le", "surrogatepass"), '"\ud800x"'.encode("utf-16-be", "surrogatepass"),
            b'\x00\x00\x00"', b'"\x00', b'\x00"', b"\x00\x00\x11\x00", b"\xff\xfe\x00\x00" + b"\x00\x00\x11\x00"]
    for _ in range(300):
        doc = json.dumps(random_value(rng, 4), ensure_ascii=rng.random() < 0.5)
        b = doc.encode("utf-8", "surrogatepass")
        if rng.random() < 0.3:
            i = rng.randint(0, len(b))
            b = b[:i] + bytes([rng.randint(0, 255)]) + b[i:]
        out.append(b)
    return out


def random_value(rng, depth):
    kind = rng.randint(0, 9 if depth > 0 else 6)
    if kind == 0:
        return None
    if kind == 1:
        return rng.random() < 0.5
    if kind == 2:
        return rng.choice([0, -1, 7, 2 ** 53, 2 ** 53 + 1, -2 ** 63, 2 ** 64, 10 ** 30, rng.randint(-10 ** 6, 10 ** 6)])
    if kind == 3:
        return rng.choice([0.5, -0.0, 1e16, 1e-7, float("nan"), float("inf"), -float("inf"), 2.0 ** 53, rng.uniform(-1e6, 1e6)])
    if kind in (4, 5, 6):
        return "".join(rng.choice(PIECES + ODD) for _ in range(rng.randint(0, 8)))
    if kind in (7, 8):
        return [random_value(rng, depth - 1) for _ in range(rng.randint(0, 4))]
    return {"".join(rng.choice(PIECES + ODD + ["k", "key", "a_b"]) for _ in range(rng.randint(0, 3))): random_value(rng, depth - 1)
            for _ in range(rng.randint(0, 4))}


URLS = ["https://bob:x@docs.example.com:8443/guide/start?q=1#top", "https://hooks.slack.com/services/T000/B000/plainword", "http://[::1]:80/a",
        "http://[::ffff:1.2.3.4]/x", "http://[1.2.3.4]/x", "http://[v1.fe]/x", "http://[vz.x]/", "http://[::1%eth0]/p", "http://[fe80::1%25en0]/",
        "http://[::1/", "http://::1]/", "http://a[::1]/", "http://[::1]x/", "https://EXAMPLE.com/Path", "https://example.com:0/x",
        "https://example.com:65536/x", "https://example.com:/x", "https://example.com:abc/x", "https://example.com:00080/x", "//host/p",
        "host/p", "mailto:a@b", "https://\u2100.com/x", "https://ex\uff0fample.com/", "https://ex\u00e9mple.com/p", " \x01https://a.b/c",
        "https://a.b/c\td\ne\rf", "https://a@b@c.com/x", "https://user:pw@[::1]:99/x", "https://1.2.3.4:8080", "file:///etc/hosts",
        "https://a.b/123456789:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789ab/x", "https://\u0130.com/", "HTTPS://HOOKS.SLACK.COM/services/a",
        "https://a.b:" + "0" * 5000 + "1/x", "https://[1:2:3:4:5:6:7:8]/", "https://[1:2:3:4:5:6:7:8:9]/", "https://[1::2::3]/",
        "https://[::]/", "https://[:1::]/", "https://[1:2:3:4:5:6:7::]/", "https://[0:0:0:0:0:0:1.2.3.4]/", "https://[::1.2.3]/",
        "https://[::01.2.3.4]/", "https://[12345::]/", "https://[::g]/", "https://ex.com%2F/x", "https://ex.com\u3002/x", ""]


SHELL_LINES = ["git -C x stash pop", "git stash list && gh pr view 3", "FOO=1 BAR=2 docker compose up -d", "env FOO=1 make", "bash -lc 'uv run x; ls'",
               "sh -c \"sh -c 'ls'\"", "zsh -c", "bash -c 'a' extra", "/usr/bin/git commit -m x", "./run.sh | tee o", "(cd a && make) || exit 1",
               "cat <<EOF\nx\nEOF\nls", "echo \"$(cat <<'E'\nx\nE\n)\"", "git commit -m 'open", "a\\", "$'x y' z", "a;b;c;d;e;f;g;h;i;j",
               "x=1", "=1 a", "1a b", "ghp_" + "a1" * 18 + " x", "two\\ words x", "kubectl rollout restart deploy/x", "go mod tidy",
               "claude plugin validate .", "uv tool install x", "été x", "git status", "a && b", "a\nb\rc\td",
               "echo $(date) word", "echo a$(b)c d", "(cd x && make) || y", "x=$(git rev-parse HEAD) make", "echo $((a + (b * 2))) c",
               "names=(a b) ; ls", "x+=(a)", "diff <(ls a) <(ls b)", "f() { g; }", "a)b(c", "))((", "$((", "echo $(( ", "a ( b",
               "case x in y) z;; esac", "echo \"$(date) w\"", "echo $(a $(b) c) d", "((i++)) && j", "(cd x) > log; y", "(a) (b) c",
               "(a) x=(b) c; d", "$(a) b"] + [command for command, _ in base.POSITIONS] + [
               "a\\\nb", "a \\\n", "a\\\r\nb; c", "a '#' b; c", "a #b\nc", "a#b; c", "#\n#x\nc", "x=\\; y", "a 2>&1 b; c", "a &>b c", "a >|b c",
               "a <&3 b", "a & b", "a |& b", "a\\ b c", "$'a\\nb' c", "$'a\\'b' c", "$'a", "\"a\\\"b\" c", "\"a\\$b\\`c\" d", "\"a\\\nb\" c",
               "[[ a ]] && b", "[[ a && b ]] || c", "[[ ( a ) ]]; d", "x [[ y; z", "case", "echo case; x", "\"case\" x; y", "a; case b in c) d;; esac; e",
               "$((a)) case", "if a; then b; fi", "a && # c\nd", "a \\# b; c"]


def path_tasks(tmp: Path) -> list:
    tree = tmp / "paths"
    (tree / "real" / "sub").mkdir(parents=True)
    (tree / "real" / "note.md").write_text("x")
    (tree / "link").symlink_to(tree / "real")
    (tree / "rel-link").symlink_to("real/sub")
    (tree / "loop-a").symlink_to(tree / "loop-b")
    (tree / "loop-b").symlink_to(tree / "loop-a")
    (tree / "dangling").symlink_to(tree / "nowhere")
    (tree / "up").symlink_to("..")
    names = ["", ".", "..", "/", "//", "///x", "//x/../y", "a/b/../c", "./a", "~", "~/x", "~x/y", "~/", "a//b/", "\x00", "a\udc80b",
             # `~name` from the password database: root, this run's own user, one nobody has, a name Python cannot pass on
             "~root/x", f"~{pwd.getpwuid(os.getuid()).pw_name}", "~no-such-user-zz/x", "~a\x00b/x", "~\udc80/x", "~\ud800/x"]
    names += [str(tree / p) for p in ("real", "link", "link/sub/../note.md", "rel-link", "rel-link/..", "loop-a", "loop-a/x", "dangling/x",
                                      "up/up/paths/real", "real/missing/../note.md", "link/./sub//", "a\udcffb", "a\ud800b", "nul\x00x")]
    tasks = [{"op": op, "text": n} for n in names for op in ("realpath", "normpath", "expanduser")]
    tasks += [{"op": "relpath", "text": n, "start": s} for n in names[-14:] for s in (str(tree), "/", str(tree / "real"))]
    return tasks


def test_probe(probe: Path, rng, tmp: Path, size: int):
    texts = corpus(rng, size)
    sample = rng.sample(texts, min(len(texts), 500))
    compare(probe, [{"op": "redact", "text": t} for t in texts], "redact")
    compare(probe, [{"op": "rule", "index": i, "text": t} for i in range(len(red.RULES)) for t in sample], "each rule alone")
    compare(probe, [{"op": "keep", "text": t, "limit": lim} for t in texts for lim in (500, 120)], "keep")
    compare(probe, [{"op": op, "text": t[:200]} for t in texts for op in ("secret", "token")], "secret and token")
    regex = [{"op": "regex", "pattern": p, "dotall": d, "text": t, "mode": "findall"} for p, d in PATTERNS for t in sample[:250]]
    regex += [{"op": "regex", "pattern": p, "dotall": d, "text": t, "mode": "match"} for p, d in PATTERNS for t in sample[:80]]
    regex += [{"op": "regex", "pattern": p, "dotall": True, "text": t, "mode": "sub", "template": r} for _, p, r, _ in red.RULES
              if isinstance(r, str) for t in sample[:120]]
    compare(probe, regex, "the regex engine")
    compare(probe, [{"op": "words", "text": t} for t in texts + SHELL_LINES], "shell words")
    compare(probe, [{"op": op, "text": t} for t in texts + SHELL_LINES for op in ("commands", "programs")], "simple commands and their programs")
    home = os.path.expanduser("~").rstrip("/")
    slug = "".join(c if c.isascii() and c.isalnum() else "-" for c in home)
    places = [home, home + "/", f"{home}/a/b.md", home + "x/y", "/home/someone/x", "/home/", "/home//x", "/Users/a", "~a", "~a/b", "~/a", "~",
              f"/x/.claude/projects/{slug}", f"/x/.claude/projects/{slug}-a/m", f"/x/projects/{slug}x", f"/projects/{slug}/projects/{slug}-",
              f"/tmp/claude-1000/{slug}-w/tasks/x.output", f"/tmp/a{slug}/x", f"/{slug}", f"/{slug}/{slug}"]
    places += ["/System/Volumes/Data/Users/a/x", "/users/a", "/Volumes/D/Users/a/x", "/HOME/a b/c", "/volumes/x/home/a", "/Users/",
               "/System/Volumes/Data/Users/", "/u\u017fers/a/x"]
    compare(probe, [{"op": "place", "text": p, "limit": lim} for p in places + sample for lim in (300, 20)], "paths from ~")
    login, host = pwd.getpwuid(os.getuid()).pw_name, socket.gethostname().split(".")[0]
    phrases = [f"look {home}/a and {home}x /home/{login}/b ~{login}/c on {host} by {login.upper()}", f"{login}{login} {login}_x x{login}",
               f"{host}.{login} -{login}- ~ ~/a ~x/y a~b (~z", f"{home}", f"{home}/", "x" * 5000 + f" {login}", f"{login} " * 900]
    compare(probe, [{"op": "query", "text": t, "limit": lim} for t in phrases + places + sample for lim in (300, 20)], "a brain search's phrase")
    compare(probe, [{"op": "loads", "bytes": list(b)} for b in byte_inputs(rng)], "json.loads, str() and json.dumps")
    compare(probe, [{"op": "url", "text": u} for u in URLS + [mutate(rng, rng.choice(URLS)) for _ in range(400)]], "urlsplit")
    compare(probe, path_tasks(tmp), "path functions")
    compare(probe, [{"op": "float", "value": float(v)} for v in float_values(rng)], "float repr and round")
    sigma = ["\u03a3", "a\u03a3", "a\u03a3b", "a\u03a3.", "a.\u03a3", "1\u03a3", "a\u0345\u03a3", "a\u03a3\u0345", "a\u03a3\u0345b", "\u03a3\u03a3",
             "A\u03a3 \u03a3B", "\u02b0\u03a3", "a\u02b0\u03a3", "a\u03a3\u02b0b", "\u0130\u03a3", "x\u00ad\u03a3"]
    every = [chr(c) for c in range(0x110000) if 0xD800 > c or c > 0xDFFF]
    compare(probe, [{"op": "lower", "text": "".join(every[i:i + 4096])} for i in range(0, len(every), 4096)]
            + [{"op": "lower", "text": t} for t in sigma + [mutate(rng, rng.choice(sigma)) for _ in range(300)]], "str.lower")


# --- 2b. events ----------------------------------------------------------------------------------

class Pair:
    """Two throwaway data folders with the same config, one run by Python, one by the native hook."""

    def __init__(self, tmp: Path, native: Path, extra: str = "", machine: str = "box-a", suffix: str = ""):
        self.tmp, self.native, self.extra, self.machine, self.suffix = tmp, native, extra, machine, suffix
        tmp.mkdir(parents=True, exist_ok=True)
        self.home = tmp / "home"
        self.home.mkdir(parents=True, exist_ok=True)
        self.env = {"PATH": "/usr/bin:/bin", "HOME": str(self.home), "XDG_STATE_HOME": str(tmp / "state"), "LANG": "C.UTF-8"}
        self.deferred = 0

    def config(self, side: str) -> Path:
        cfg = self.tmp / f"{side}.env"
        machine = f"ATLAS_MACHINE={self.machine}\n" if self.machine else ""
        cfg.write_text(f"ATLAS_COMPOUND_LOG=1\n{machine}ATLAS_COMPOUND_DATA={self.tmp / (side + self.suffix)}\n{self.extra}", encoding="utf-8")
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
        started = time.monotonic()
        done = subprocess.run([str(self.native), str(cfg), str(PLUGIN)], input=data, env=self.env, capture_output=True, timeout=60, cwd="/")
        took = time.monotonic() - started
        check((done.stdout, done.stderr, done.returncode in (0, 3)), (b"", b"", True), "the native hook prints nothing and exits 0 or 3")
        if done.returncode == 3:
            self.deferred += 1
            subprocess.run([sys.executable, "-I", "-S", str(SCRIPTS / "log_hook.py"), str(cfg)], input=data, env=self.env,
                           capture_output=True, timeout=60, cwd="/")
        return took

    def same(self, data: bytes, label: str, process: bool = False) -> float:
        # An event that takes either side near its 2 s deadline (a 60 MB one on a busy machine)
        # can be cut short by it: such a run is tried again, up to three times in all.
        for attempt in range(3):
            for side in ("py", "rs"):
                shutil.rmtree(self.tmp / (side + self.suffix), ignore_errors=True)
            started = time.monotonic()
            self.python(data, process)
            took = self.rust(data)
            slow = time.monotonic() - started > 1.0
            got, want = tree(self.tmp / ("rs" + self.suffix)), tree(self.tmp / ("py" + self.suffix))
            if got == want or not slow or attempt == 2:
                break
        check(got, want, f"{label}: {data[:300]!r}")
        return took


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


def make_brain(tmp: Path) -> Path:
    brain = tmp / "brain"
    for note in ("inbox/a.md", "inbox/b c.md", "projects/x/README.md", "resources/\u00e9t\u00e9.md"):
        (brain / note).parent.mkdir(parents=True, exist_ok=True)
        (brain / note).write_text("note\n", encoding="utf-8")
    (brain / "linked").symlink_to(brain / "inbox")
    repo = tmp / "repo"
    (repo / ".git").mkdir(parents=True)
    (repo / "src").mkdir()
    side = tmp / "side"
    side.mkdir()
    (side / ".git").write_text(f"gitdir: {repo}/.git/worktrees/side\n", encoding="utf-8")
    odd = tmp / "odd\u00e9"
    odd.mkdir()
    (odd / ".git").write_bytes(b"gitdir: /x/\xff\xfename\r\n/.git/worktrees/y\n")
    return brain


def transcripts(tmp: Path) -> list:
    folder = tmp / "transcripts"
    folder.mkdir(exist_ok=True)
    made = []
    cost = lambda **usage: json.dumps({"type": "cost-state", "totalCostUSD": usage.pop("cost", 0.1234567), "modelUsage": usage})
    bodies = {
        "c1.jsonl": "\n".join([json.dumps({"type": "assistant", "message": {"model": "claude-x-1"}}), cost(m={"inputTokens": 5, "outputTokens": 7})]),
        "c2.jsonl": "\n".join([cost(m={"inputTokens": 2 ** 52, "outputTokens": 2 ** 52, "cacheReadInputTokens": 2 ** 52}, n={"inputTokens": 2 ** 52}),
                               json.dumps({"type": "assistant", "message": {"model": "<synthetic>"}})]),
        "c3.jsonl": cost(cost=1e400, m={"inputTokens": 1e400, "outputTokens": -1, "cacheReadInputTokens": 2.0}),
        "c4.jsonl": "\n".join(['{"type": "cost-state", "x": ' + "[" * 9997 + "]" * 9997 + "}", cost(m={"outputTokens": 1})]),
        "c5.jsonl": "\n".join(['{"type": "cost-state", "x": ' + "[" * 9998 + "]" * 9998 + "}", cost(m={"outputTokens": 1})]),
        "c6.jsonl": "x" * 300_000 + "\n" + cost(cost=0.0078125, m={"outputTokens": 3}) + "\n\n  \n",
        "c7.jsonl": json.dumps({"type": "assistant", "message": {"model": "two words"}}) + "\n" + "\xff\xfe junk",
        "rollout-1.jsonl": "\n".join([json.dumps({"type": "turn_context", "payload": {"model": "gpt-x"}}),
                                      json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {
                                          "input_tokens": 10, "cached_input_tokens": 2.5, "output_tokens": 3}}}})]),
        "rollout-2.jsonl": json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": None}}),
    }
    step = lambda **more: json.dumps(dict({"step_index": 1, "type": "PLANNER_RESPONSE", "status": "DONE"}, **more))
    bodies.update({
        "a1-transcript_full.jsonl": "\n".join([json.dumps({"type": "USER_INPUT", "content": "x"}), step(model="gemini-a", input_tokens=10,
                                               cache_read_tokens=4, output_tokens=3), step(model="gemini-b", input_tokens=2, output_tokens=1)]),
        "a2-transcript_full.jsonl": "\n".join([step(input_tokens=2 ** 52, cache_read_tokens=2 ** 52, output_tokens=1.0), step(model="two words",
                                               input_tokens=-1, output_tokens=2.5), step(model=5, cache_read_tokens=None, output_tokens="3")]),
        "a3-transcript_full.jsonl": "\n".join(['{"model": "deep", "x": ' + "[" * 9998 + "]" * 9998 + "}", step(input_tokens=1)]),
        "a4-transcript_full.jsonl": "y" * 300_000 + "\n" + step(model="m-long", input_tokens=7, output_tokens=8) + "\n\xff junk",
        "a5-transcript_full.jsonl": "\n".join([json.dumps({"cache_read_tokens": 7}), json.dumps({"cache_read_tokens": "7"}), step(input_tokens=3)]),
    })
    for name, body in bodies.items():
        (folder / name).write_bytes(body.encode("utf-8", "surrogateescape"))
        made.append(str(folder / name))
    fifo = folder / "fifo.jsonl"
    os.mkfifo(fifo)
    return made + [str(fifo), str(folder), str(folder / "missing.jsonl"), "~/x.jsonl", "relative.jsonl", "/a\x00b", "/a\udc80b", "/a\ud800b"]


TOOLS = list(rec.CLASSES) + ["Bash", "READ", "S\u212aILL", "mcp__a__b", "a__b", "NoteBoard", "unknown", "", "two words", "x" * 200]


def tool_input(rng, kind, brain: Path, texts) -> object:
    text = lambda: rng.choice(texts)[:rng.choice((40, 400, 5000))]
    paths = [str(brain / "inbox/a.md"), str(brain / "linked/a.md"), "inbox/a.md", "../brain/inbox/a.md", "~/x.md", str(brain), "/etc/hosts",
             "qmd://notes/inbox/a.md:3", text(), "a\x00b.md", "a\ud800.md", 5, None, ["x"]]
    commands = [f"cat {brain}/inbox/a.md", f"cd {brain} && sed -n 1p inbox/a.md; grep -rn acme .", "qmd query 'acme price' -n 5",
                f"/opt/q/qmd get {brain}/inbox/a.md", "obsidian vault=brain search query='x y'", f"obsidian vault=brain read file=inbox/a",
                "git grep needle", f"find {brain} -name '*.md'", f"fd pat {brain}", f"rg -e acme {brain}/inbox", "cat 'unclosed", "echo $'a\\nb'",
                f"cat > {brain}/n.md <<EOF\nx\nEOF", "VAR=1 cat inbox/a.md", "${QMD} search x", "cat a.md b.md c.md " * 30, text(), text()]
    if kind == "shell":
        command = rng.choice(commands + [[rng.choice(["bash", "-lc", 1, 2.5, True, None, {"a": [1]}, "x y", "\ud800"]) for _ in range(3)],
                                         5, {"x": 1}, ""])
        data = {rng.choice(["command", "cmd"]): command}
        if rng.random() < 0.3:
            data[rng.choice(["cwd", "workdir"])] = rng.choice([str(brain), "/", "rel", 7, ""])
        if rng.random() < 0.2:
            data[rng.choice(["run_in_background", "background"])] = rng.choice([True, 1, "true"])
        return data
    if kind in ("read", "write", "list", "search"):
        data = {rng.choice(rec.PATH_KEYS): rng.choice(paths)}
        data.update({k: text() for k in rng.sample(["pattern", "query", "regex", "glob", "include", "content", "contents", "new_string"], 2)})
        return data
    if kind == "edit":
        if rng.random() < 0.3:
            return {"command": "*** Begin Patch\n" + "".join(f"{rng.choice(rec.PATCH_HEADERS)}{text()[:60]}\n+x\n" for _ in range(rng.randint(0, 12)))}
        data = {"file_path": rng.choice(paths), "old_string": text(), "new_string": text(), "replace_all": rng.choice([True, False, 1])}
        if rng.random() < 0.3:
            data["edits"] = [{"old_string": text(), "new_str": text()}, 5, {"new_source": "\U0001f642"}]
        return data
    if kind == "web":
        return {"url": rng.choice(URLS + [mutate(rng, rng.choice(URLS))]), rng.choice(["query", "search_term", "q"]): text()}
    if kind == "agent":
        return {"description": text(), "prompt": text(), "subagent_type": rng.choice(["general-purpose", "", None, "a b"])}
    if kind == "skill":
        return {"skill": rng.choice(["demo:x", "a b", 5]), "args": text()}
    return random_value(rng, 3) if rng.random() < 0.2 else {k: random_value(rng, 3) for k in [text()[:20] for _ in range(rng.randint(0, 25))]}


AGY_TOOLS = ["run_command", "read_file", "view_file", "list_dir", "grep_search", "find_by_name", "write_to_file", "replace_file_content",
             "multi_replace_file_content", "search_web", "read_url_content", "invoke_subagent", "call_mcp_tool", "browser_click_element", "", 5]
AGY_RESULTS = ["Command exited with code 0.\n\nCommand output:\na\r\nb\n", "Command exited with code 3.", "Command exited with code \u0663.\n\nCommand output:\n",
               "Command exited with code 1234567890.", "Command exited with code 2.\n\nCommand output:", "command exited with code 1.", "x" * 300, "", 5, None]


def agy_event(rng, brain: Path, texts, made_transcripts) -> dict:
    """An Antigravity payload: its own names, PascalCase arguments, the prompt on every event."""
    text = lambda: rng.choice(texts)[:rng.choice((40, 400))]
    conv = rng.choice(["940a0000-1111-4222-8333-444444444444", "a b", "", 7, None, "x" * 130])
    event = {"conversationId": conv, "rootConversationId": rng.choice([conv, "940a0000-9999-4222-8333-444444444444", "", 5, None]),
             "hookEventName": rng.choice(["SessionStart", "PreInvocation", "PostInvocation", "PreToolUse", "PostToolUse", "Stop", "stop",
                                          "post_tool_use", "PRE_INVOCATION", "SessionEnd", "UserPromptSubmit", 5, None]),
             "cwd": rng.choice([str(brain), str(brain.parent / "repo" / "src"), "/", "rel", None, 5]),
             "lastUserInput": rng.choice(["/demo:x now", "/clear", "hello", "", 5, text()]),
             "modelName": rng.choice(["gemini-4-hydrogen-high", "two words", "", None, 3])}
    if rng.random() < 0.7:
        event["transcriptPath"] = rng.choice(made_transcripts)
    if rng.random() < 0.7:
        event["invocationNum"] = rng.choice([0, 0.0, -0.0, 1, 2, "0", None, True, False, 2 ** 60, 1e300, float("nan")])
    if rng.random() < 0.5:
        event["terminationReason"] = rng.choice(["NO_TOOL_CALL", "a b", 5])
    keys = ["CommandLine", "Path", "AbsolutePath", "TargetFile", "DirectoryPath", "SearchPath", "Query", "Pattern", "Url", "CodeContent",
            "Description", "Prompt", "WaitMsBeforeAsync", "toolSummary", "command", "path", "ReplacementChunks", text()[:12]]
    args = {}
    for key in rng.sample(keys, rng.randint(0, 5)):
        if key == "ReplacementChunks":
            args[key] = rng.choice([[{"TargetContent": text(), "ReplacementContent": text()}, {"TargetContent": 5}, "x", None], [], "chunks"])
        else:
            args[key] = rng.choice([text(), f"cat {brain}/inbox/a.md", str(brain / "inbox/a.md"), "qmd query 'acme'", 5000, None, ["x"]])
    call = {"name": rng.choice(AGY_TOOLS), "id": rng.choice(["call_1", "a b", 5]), "args": args if rng.random() < 0.9 else rng.choice([[], "x", None])}
    if rng.random() < 0.9:
        event["toolCall"] = call if rng.random() < 0.95 else rng.choice(["x", None, []])
    if rng.random() < 0.8:
        event["error"] = rng.choice(["", "", "boom\nmore", "  ", 5, None, mutate(rng, "token=abc fail")])
    if rng.random() < 0.8:
        event["result"] = rng.choice(AGY_RESULTS)
    return event


def fuzz_event(rng, brain: Path, texts, made_transcripts) -> object:
    harness = rng.choice(["claude", "codex", "grok", "antigravity"])
    if harness == "antigravity":
        return agy_event(rng, brain, texts, made_transcripts)
    name = rng.choice(["SessionStart", "SessionEnd", "UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "SubagentStart", "SubagentStop",
                       "PreToolUse", "Stop", "post_tool_use", "POSTTOOLUSE", "session_end", 5, None])
    session = rng.choice(["11111111-2222-4333-8444-555555555555", "a b", "odd-3-abcdef12", "x" * 130, "ghp_" + "a" * 36, "ns:run.1", "",
                          "\ud800", "\u00e9t\u00e9", "../x", 7, None, "z" * 64 + "-one"])
    cwd = rng.choice([str(brain), str(brain.parent / "repo" / "src"), str(brain.parent / "side"), str(brain.parent / "odd\u00e9"), "/", "rel/x",
                      "", None, 5, "/a\x00b", "/a\udc80b", "/a\ud800b", "/w/" + "x" * 400])
    event = {}
    if harness == "grok":
        event["hookEventName"] = str(name).lower()
    event["hook_event_name" if rng.random() < 0.9 else "hookEventName"] = name
    event["session_id" if rng.random() < 0.8 else "sessionId"] = session
    event["cwd"] = cwd
    if harness == "codex":
        event["turn_id"] = "t1"
    if rng.random() < 0.5:
        event[rng.choice(["transcript_path", "transcriptPath", "agent_transcript_path"])] = rng.choice(made_transcripts)
    kind = rec.tool_class(tool := rng.choice(TOOLS), harness)
    event[rng.choice(["tool_name", "toolName"])] = tool if rng.random() < 0.9 else rng.choice([5, None, ["Bash"]])
    event[rng.choice(["tool_input", "toolInput"])] = tool_input(rng, kind, brain, texts)
    if rng.random() < 0.08:
        for key in ("tool_input", "toolInput"):
            event.pop(key, None) if rng.random() < 0.5 else event.update({key: rng.choice([{}, [], "", None])})
    responses = [{"stdout": "a\nb\r\nc\u2028d", "exit_code": rng.choice([0, 1, 2.0, 2.5, -3, "1", None, True, 2 ** 60, float("nan")])},
                 {"output": rng.choice([list(b"x\ny\n"), [True, 10, False], [256], [], [1.0]]), "exitCode": 0},
                 {"returnCodeInterpretation": "No matches found", "stdout": ""}, {"interrupted": True, "timed_out": rng.choice([True, 1])},
                 "Exit code: 3\nWall time: 0\nOutput:\nx", "Process exited with code \u0663\nOutput:\n", "x" * 500 + "\nOutput:",
                 {"file": {"numLines": rng.choice([3, 3.7, "3", None])}}, {"FileContent": {"total_lines": 9}}, None, 5,
                 {"agentId": rng.choice(["a1", "a b", None]), "agentType": "t", "resolvedModel": "m-1", "totalTokens": 1e300,
                  "totalToolUseCount": -2, "totalDurationMs": 1.9, "subagent_type": "x"}]
    event[rng.choice(["tool_response", "toolResult"])] = rng.choice(responses)
    if rng.random() < 0.4:
        event[rng.choice(["error", "toolError"])] = rng.choice(["Exit code 1\nmore", "Exit code: 12", "Exit code \u0663", "\n second",
                                                                 "  \t\nx", "Failed\rx", "a\u2028b", "a\x1cb", "", 5, mutate(rng, "token=abc fail")])
    for key, values in (("duration_ms", [5, 5.9, -1, 2 ** 53 + 1, "5", True, float("inf"), 1e300]), ("durationMs", [7]),
                        ("prompt", ["/atlas-compound:status now", "/clear", "/" + "z" * 65, "/" + "c" * 300, "hello", "/x\u2028", "/ab\x1c",
                                    "/ghp_" + "a1" * 18 + " x", 5, mutate(rng, "/demo:x y")]),
                        ("model", ["claude-x[1m]", "two words", "", 5]), ("source", ["startup", "a b"]), ("reason", ["other"]),
                        ("agent_id", ["a1b2", "x/y", "", None, 3]), ("agent_type", ["general-purpose", "a b"]), ("subagentType", ["g", "", 0]),
                        ("subagentId", ["c1"]), ("tool_use_id", ["toolu_01", "has space", 9]), ("is_interrupt", [True, 1]),
                        ("isInterrupt", [True])):
        if rng.random() < 0.3:
            event[key] = rng.choice(values)
    return event


def encode_event(rng, event) -> bytes:
    data = json.dumps(event).encode()
    roll = rng.random()
    if roll < 0.05:
        return json.dumps(event, ensure_ascii=False).encode("utf-8", "surrogatepass")
    if roll < 0.08:
        return json.dumps(event).encode(rng.choice(["utf-16", "utf-16-le", "utf-32-be", "utf-8-sig"]))
    if roll < 0.10:
        return data[:rng.randint(0, len(data))]
    if roll < 0.12:
        return b'{"session_id": "dup", ' + data[1:]
    if roll < 0.13:
        return data + b" garbage"
    return data


def test_events(native: Path, tmp: Path, rng, count: int, captured: list):
    brain = make_brain(tmp)
    made = transcripts(tmp)
    texts = corpus(rng, 300)
    pair = Pair(tmp / "pair", native, extra=f"ATLAS_BRAIN_PATH={brain}\nATLAS_QMD_CMD=/opt/q/qmd\n")
    slow = []
    for i in range(count):
        data = encode_event(rng, fuzz_event(rng, brain, texts, made))
        took = pair.same(data, f"generated event {i}")
        if took > 0.1:  # the best of five, so a busy machine does not fail the check
            took = min([took] + [pair.rust(data) for _ in range(4)])
        if took > 0.1:
            slow.append((round(took, 3), data[:200]))
    for i, (data, extra, machine) in enumerate(captured):
        Pair(tmp / f"captured-{i % 7}", native, extra=extra, machine=machine).same(data, f"event of the base selftest {i}")
    # Deep nesting and a command list with a deep part, with Python as a real process (its
    # recursion limit counts from the process's own start).
    deep = Pair(tmp / "deep", native)
    for depth in (9996, 9997, 9998, 9999):
        deep.same(b'{"hook_event_name":"SessionStart","session_id":"s","x":' + b"[" * depth + b"]" * depth + b"}", f"nesting {depth}", process=True)
        deep.same(b'{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"mcp__a__b","tool_input":{"k":'
                  + b"[" * depth + b"]" * depth + b"}}", f"nesting {depth} in an MCP value", process=True)
        part = b"[" * (depth - 3) + b"]" * (depth - 3)
        deep.same(b'{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"Bash","tool_input":{"command":["a",' + part + b"]}}",
                  f"a command list with a part {depth - 3} deep", process=True)
    for path in made[3:5]:
        deep.same(json.dumps({"hook_event_name": "SessionEnd", "session_id": "s", "transcript_path": path}).encode(), f"deep transcript {path}",
                  process=True)
    found = Pair(tmp / "found", native, extra=f"ATLAS_BRAIN_PATH={brain}\n")
    for input_ in ({}, None, [], "", {"pattern": "x"}):
        event = {"hook_event_name": "PostToolUse", "session_id": "s", "cwd": str(brain), "tool_name": "Grep"}
        if input_ is not None:
            event["tool_input"] = input_
        found.same(json.dumps(event).encode(), f"a search with the input {input_!r}")
    unhomed = Pair(tmp / "unhomed", native, extra="ATLAS_MACHINE=~/unused\nATLAS_MACHINE=m\n", machine=None)
    unhomed.env["HOME"] = "~"
    unhomed.same(b'{"hook_event_name":"SessionStart","session_id":"s"}', "an earlier line whose home cannot be found")
    Pair(tmp / "odd-data", native, suffix="\U00040000").same(b'{"hook_event_name":"SessionStart","session_id":"s","x":"\\ud800"}',
                                                "a data folder whose name has an unassigned character")
    every = "".join(chr(n) for n in range(0x40000, 0xE0000, 0x800)) + "".join(chr(n) for n in range(0xF0000, 0x110000, 0x800))
    deep.same(json.dumps({"hook_event_name": "SessionStart", "session_id": "s", "pad": every}, ensure_ascii=False).encode(),
              "an event with a character in every unassigned block")
    deep.same(json.dumps({"hook_event_name": "SessionStart", "session_id": "s\ud800", "pad": every}, ensure_ascii=False).encode("utf-8", "surrogatepass"),
              "the same with a lone surrogate")
    keys = tmp / "transcripts" / "keys.jsonl"
    keys.write_text('{"type": "cost-state", "modelUsage": {"\\ud8c0\\udc00": {"outputTokens": 2}, "\\ud800": {"outputTokens": 3}}}\n')
    deep.same(json.dumps({"hook_event_name": "SessionEnd", "session_id": "s", "transcript_path": str(keys)}).encode(),
              "transcript keys that are a surrogate pair and a lone surrogate")
    floats = json.dumps({"hook_event_name": "PostToolUse", "session_id": "s", "tool_name": "mcp__a__b",
                         "tool_input": {"x": [1.2345678901234567] * 100_000, "y": 5.960464477539063e-08}}).encode()
    check(deep.same(floats, "100,000 floats in an MCP input") < 1.0, True, "100,000 floats take the native hook under a second")
    huge = {"hook_event_name": "PostToolUse", "session_id": "huge", "cwd": "/w", "tool_name": "Write",
            "tool_input": {"file_path": "/w/big.bin", "content": "FILE-CONTENT \U0001f642\n" * 3_000_000}}
    deep.same(json.dumps(huge, ensure_ascii=False).encode(), "a 60 MB event", process=True)
    over = b'{"hook_event_name":"SessionStart","session_id":"s","pad":"' + b"x" * (log_hook.INPUT_MAX) + b'"}'
    deep.same(over, "an event over the input cap", process=True)
    check(pair.deferred, 0, "no generated event was handed to Python")
    check(slow, [], "every generated event takes the native hook under 100 ms")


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


# --- 2c. the base selftest, again, with the native hook --------------------------------------------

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
        done = subprocess.run([str(native), str(box.cfg), str(PLUGIN)], input=data, env=box.env(**more), capture_output=True,
                              timeout=timeout, cwd=box.root)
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


# --- 2d. selection and concurrency ---------------------------------------------------------------

def test_selection(native: Path, tmp: Path):
    """log-hook.sh runs the native hook only when it was built from the plugin folder's sources."""
    for label, change, wants_python in (("the same sources", None, False), ("a changed Python module", "scripts/log_redact.py", True),
                                        ("a changed plugin.json", ".claude-plugin/plugin.json", True)):
        copy = tmp / f"plugin-{len(label)}"
        shutil.copytree(PLUGIN, copy, symlinks=True, ignore=shutil.ignore_patterns(".local", "__pycache__", "target"))
        if change:
            with open(copy / change, "a", encoding="utf-8") as f:
                f.write("\n" if change.endswith(".json") else "# changed\n")
        box = base.Box(tmp, f"select-{len(label)}")
        target = box.root / "cache" / "atlas" / "compound" / "hook" / version() / "atlas-log-hook"
        target.parent.mkdir(parents=True)
        shutil.copy2(native, target)
        event = {"hook_event_name": "PostToolUse", "session_id": "pick", "cwd": "/w", "tool_name": "Bash", "tool_input": {"command": "ls"}}
        done = subprocess.run(["sh", str(copy / "scripts" / "log-hook.sh")], input=json.dumps(event).encode(), env=box.env(fake_py=True),
                              capture_output=True, timeout=30, cwd=box.root)
        check((done.returncode, done.stdout, done.stderr), (0, b"", b""), f"{label}: exits 0, prints nothing")
        logged = len(base.records(box.data))
        check((box.marker.exists(), logged), (wants_python, 0 if wants_python else 1),
              f"{label}: {'Python (the stand-in started)' if wants_python else 'the native hook, once, and no Python'}")
    # A source that is a named pipe with no writer: no hang, the event goes to Python.
    copy = tmp / "plugin-fifo"
    shutil.copytree(PLUGIN, copy, symlinks=True, ignore=shutil.ignore_patterns(".local", "__pycache__", "target"))
    (copy / "hook" / "src" / "pyre.rs").unlink()
    os.mkfifo(copy / "hook" / "src" / "pyre.rs")
    box = base.Box(tmp, "select-fifo")
    target = box.root / "cache" / "atlas" / "compound" / "hook" / version() / "atlas-log-hook"
    target.parent.mkdir(parents=True)
    shutil.copy2(native, target)
    started = time.monotonic()
    try:
        code = subprocess.run(["sh", str(copy / "scripts" / "log-hook.sh")], input=b'{"hook_event_name":"SessionStart","session_id":"s"}',
                              env=box.env(fake_py=True), capture_output=True, timeout=10, cwd=box.root).returncode
    except subprocess.TimeoutExpired:
        code = "hung"
    check((code, box.marker.exists(), time.monotonic() - started < 5), (0, True, True),
          "a source that is a named pipe: no wait, the event goes to Python")
    # Another build of the same version, from other sources, in the place of the one that checked
    # this folder: it checks the folder again and hands the event to Python.
    cargo = shutil.which("cargo") or str(Path.home() / ".cargo" / "bin" / "cargo")
    if os.access(cargo, os.X_OK):
        other = tmp / "plugin-other"
        shutil.copytree(PLUGIN, other, symlinks=True, ignore=shutil.ignore_patterns(".local", "__pycache__", "target"))
        with open(other / "hook" / "src" / "lib.rs", "a", encoding="utf-8") as f:
            f.write("// another build\n")
        subprocess.run([cargo, "build", "--release", "--locked", "--quiet", "--bin", "atlas-log-hook", "--manifest-path",
                        str(other / "hook" / "Cargo.toml"), "--target-dir", str(tmp / "other-target")], check=True, timeout=900)
        box = base.Box(tmp, "select-rebuilt")
        target = box.root / "cache" / "atlas" / "compound" / "hook" / version() / "atlas-log-hook"
        target.parent.mkdir(parents=True)
        shutil.copy2(native, target)
        run = lambda: subprocess.run(["sh", str(SCRIPTS / "log-hook.sh")], input=b'{"hook_event_name":"SessionStart","session_id":"s"}',
                                     env=box.env(fake_py=True), capture_output=True, timeout=30, cwd=box.root)
        run()
        check((box.marker.exists(), len(base.records(box.data))), (False, 1), "this build checks the folder and logs")
        shutil.copy2(tmp / "other-target" / "release" / "atlas-log-hook", target)
        run()
        check((box.marker.exists(), len(base.records(box.data))), (True, 1), "a build of other sources in its place: the event goes to Python")
    else:
        print("note: no cargo: the check with a second build did not run", file=sys.stderr)
    # Without a build in the cache, the Python half runs as before.
    box = base.Box(tmp, "select-none")
    done = subprocess.run(["sh", str(SCRIPTS / "log-hook.sh")], input=b'{"hook_event_name":"SessionStart","session_id":"s"}',
                          env=box.env(fake_py=True), capture_output=True, timeout=30, cwd=box.root)
    check((done.returncode, box.marker.exists()), (0, True), "no native build: the Python half")


def test_config_swap(native: Path, tmp: Path):
    """The config file is read again at each key, as Python does: one replaced while the event is
    still coming in names the folder and the machine the line goes to."""
    got = {}
    for side, command in (("py", [sys.executable, "-I", "-S", str(SCRIPTS / "log_hook.py")]), ("rs", [str(native)])):
        folder = tmp / f"swap-{side}"
        folder.mkdir()
        cfg = folder / "atlas.env"
        cfg.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=old\nATLAS_COMPOUND_DATA={folder / 'a'}\n", encoding="utf-8")
        args = command + [str(cfg)] + ([str(PLUGIN)] if side == "rs" else [])
        p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd="/",
                             env={"PATH": "/usr/bin:/bin", "HOME": str(folder)})
        time.sleep(0.5)  # past the check of the switch
        new = folder / "new.env"
        new.write_text(f"ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=new\nATLAS_COMPOUND_DATA={folder / 'b'}\n", encoding="utf-8")
        new.replace(cfg)
        p.communicate(b'{"hook_event_name":"SessionStart","session_id":"s"}', timeout=30)
        got[side] = {k.replace(str(folder), ""): v for k, v in tree(folder).items() if not k.endswith(".env")}
    check(got["rs"], got["py"], "a config replaced while the event comes in")


def test_concurrency(native: Path, tmp: Path):
    box = base.Box(tmp, "native-burst")
    event = lambda i: json.dumps({"hook_event_name": "PostToolUse", "session_id": "burst", "cwd": "/w", "tool_name": "Bash",
                                  "tool_use_id": f"t{i}", "tool_input": {"command": f"echo {i} " + "y" * 400}}).encode()
    running = [(subprocess.Popen([str(native), str(box.cfg), str(PLUGIN)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, env=box.env(), cwd="/"), event(i)) for i in range(48)]
    outputs = [p.communicate(data, timeout=60) + (p.returncode,) for p, data in running]
    check(set(outputs), {(b"", b"", 0)}, "48 native hooks at once: quiet, status 0")
    logged = base.records(box.data)
    check(sorted(r["tool_use_id"] for r in logged), sorted(f"t{i}" for i in range(48)), "48 native hooks at once: 48 whole lines")
    # Both halves at once on one file, with long lines: each takes the same flock around its look
    # at the last byte and its write, so no writer finds another's line half copied in and adds
    # a newline of its own (an empty line).
    box = base.Box(tmp, "mixed-burst")
    long = lambda i: json.dumps({"hook_event_name": "PostToolUse", "session_id": "burst", "cwd": "/w", "tool_name": "Bash",
                                 "tool_use_id": f"m{i}", "tool_input": {"command": f"echo {i} " + "z" * 460}}).encode()
    for _ in range(3):
        running = [(subprocess.Popen([str(native), str(box.cfg), str(PLUGIN)] if i % 2 else
                                     [sys.executable, "-I", str(base.HERE / "log_hook.py"), str(box.cfg)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=box.env(), cwd="/"), long(i))
                   for i in range(64)]
        for p, data in running:
            p.communicate(data, timeout=60)
    raw = b"".join(f.read_bytes() for f in sorted(box.data.rglob("*.jsonl")))
    check((raw.split(b"\n")[:-1].count(b""), raw.count(b"\n")), (0, 192), "native and Python hooks at once on one file: 192 lines, none empty")


def test_instructions(native: Path, tmp: Path):
    """The instruction files of a session start, for each agent, natively as in Python."""
    home, repo = tmp / "instr-home", tmp / "instr-repo"
    sub = repo / "a b" / "sub"
    files = {".claude/CLAUDE.md": "u", ".claude/rules/a.md": "a", ".claude/rules/d/e/f/g.md": "deep", ".claude/rules/c.md": "---\r\n paths : x\n---\n",
             ".codex/AGENTS.md": "c", ".gemini/config/GEMINI.md": "g", ".gemini/config/rules/r.md": "r", ".claude/rules/z\u00e9.md": "accent"}
    tree = {"CLAUDE.md": "p" * 5000, "a b/CLAUDE.local.md": "l", ".claude/rules/one.md": "---\nname: x\n---\n", ".claude/rules/two.md": "---\npaths:\n---",
            "AGENTS.md": "x", "a b/sub/AGENTS.override.md": "o", ".agents/rules/y.md": "y", ".grok/rules/k.md": "k", ".cursor/rules/c.md": "c",
            "GEMINI.md": "", ".agents/AGENTS.md": "big" * 400_000}
    for base_dir, entries in ((home, files), (repo, tree)):
        for name, text in entries.items():
            path = base_dir / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
    sub.mkdir(parents=True, exist_ok=True)
    (repo / ".git").mkdir()
    (home / ".gemini" / "GEMINI.md").symlink_to(home / ".claude" / "CLAUDE.md")
    os.mkfifo(home / ".gemini" / "AGENTS.md")
    for raw in (b"\xff.md", "\U0001f600.md".encode()):  # Python sorts the undecodable byte (U+DCFF) before the emoji
        try:
            with open(os.path.join(os.fsencode(home / ".gemini" / "config" / "rules"), raw), "wb") as f:
                f.write(raw)
        except OSError as exc:  # APFS refuses a name that is not UTF-8: there is no such file to list on macOS
            if exc.errno != errno.EILSEQ:
                raise
    (home / ".gemini" / "config" / "AGENTS.md").symlink_to(home / "missing.md")
    (home / "key").write_text("k", encoding="utf-8")
    (home / ".codex" / "AGENTS.override.md").symlink_to(home / "key")  # a link to a file that is not a .md file
    for i, link in enumerate((home / ".gemini" / "config" / "rules" / "out.md", repo / "a b" / "AGENTS.md")):  # links out of their folder
        (tmp / f"instr-outside-{i}.md").write_text(f"outside {i}", encoding="utf-8")
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(tmp / f"instr-outside-{i}.md")
    (repo / "a b" / "CLAUDE.md").symlink_to("../.cursor/rules/c.md")  # and one within the checkout
    (tmp / "instr-outside-rules").mkdir()
    (tmp / "instr-outside-rules" / "o.md").write_text("o", encoding="utf-8")
    (repo / "a b" / ".grok").mkdir()
    (repo / "a b" / ".grok" / "rules").symlink_to(tmp / "instr-outside-rules")  # a linked folder out of the checkout
    for i in range(20):
        (repo / ".claude" / "rules" / f"{'r' * 120}{i:02}.md").write_text(str(i), encoding="utf-8")
    for a in range(5):  # more folders than one walk lists: where it stops must match
        for b in range(5):
            (home / ".claude" / "rules" / "w" / f"a{a}" / f"b{b}").mkdir(parents=True)
            (home / ".claude" / "rules" / "w" / f"a{a}" / f"b{b}" / "x.md").write_text(f"{a}{b}", encoding="utf-8")
    inner = home / "proj"  # a checkout in the home folder, with only AGENTS.md files
    (inner / ".claude").mkdir(parents=True)
    (inner / ".git").mkdir()
    (inner / "AGENTS.md").write_text("a", encoding="utf-8")
    (inner / ".claude" / "AGENTS.md").write_text("b", encoding="utf-8")
    side = tmp / "instr-side"
    side.mkdir()
    (side / ".git").write_text(f"gitdir: {repo}/.git/worktrees/side\n", encoding="utf-8")
    pair = Pair(tmp / "instr-pair", native)
    pair.env["HOME"] = str(home)
    events = [("claude", {}), ("codex", {"turn_id": "t"}), ("grok", {"hookEventName": "session_start"}),
              ("antigravity", {"conversationId": "c", "hookEventName": "SessionStart"})]
    for cwd in (sub, repo, side, inner, tmp, Path("/")):
        for agent, more in events:
            event = dict({"hook_event_name": "SessionStart", "session_id": f"instr-{agent}", "cwd": str(cwd)}, **more)
            pair.same(json.dumps(event).encode(), f"{agent}: the instruction files of a session in {cwd.name or '/'}")


def test_relative_state(native: Path, tmp: Path):
    """A relative XDG_STATE_HOME is ignored natively as in Python: the log goes to ~/.local/state,
    never into the folder the agent works in."""
    for side in ("py", "rs"):
        root = tmp / f"state-{side}"
        (root / "work").mkdir(parents=True)
        cfg = root / "atlas.env"
        cfg.write_text("ATLAS_COMPOUND_LOG=1\nATLAS_MACHINE=box-a\n", encoding="utf-8")
        env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"), "XDG_STATE_HOME": "rel", "LANG": "C.UTF-8"}
        argv = [sys.executable, "-I", "-S", str(SCRIPTS / "log_hook.py"), str(cfg)] if side == "py" else [str(native), str(cfg), str(PLUGIN)]
        event = {"hook_event_name": "UserPromptSubmit", "session_id": "rel", "cwd": str(root / "work"), "prompt": "hi"}
        subprocess.run(argv, input=json.dumps(event).encode(), env=env, capture_output=True, timeout=30, cwd=root / "work")
        logs = root / "home" / ".local" / "state" / "atlas" / "compound" / "logs" / "box-a"
        check(((root / "work" / "rel").exists(), len(list(logs.rglob("*.jsonl")))), (False, 1),
              f"{side}: a relative XDG_STATE_HOME is ignored, the log goes to ~/.local/state")


def test_machine_id(native: Path, tmp: Path):
    """With no ATLAS_MACHINE the tag is the one kept in the state folder's machine-id. Only Python
    makes it: the native hook leaves the event to Python before it reads it, then writes under the
    kept tag. A machine-id that is no tag, or no regular file, stops both sides; ATLAS_MACHINE wins."""
    pair = Pair(tmp / "machine-id", native, machine=None)
    kept = tmp / "machine-id" / "state" / "atlas" / "compound" / cc.MACHINE_ID
    event = b'{"hook_event_name":"SessionStart","session_id":"s"}'
    waiting = subprocess.Popen([str(native), str(pair.config("rs")), str(PLUGIN)], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=pair.env, cwd="/")
    try:
        out, err = waiting.communicate(timeout=10)  # stdin stays open: a hook that read it would wait
    except subprocess.TimeoutExpired:
        waiting.kill()
        out, err = waiting.communicate()
    check((waiting.returncode, out, err, kept.exists()), (3, b"", b"", False),
          "no machine id yet: the native hook hands the event over unread and makes nothing")
    pair.rust(event)
    check((pair.deferred, kept.is_file()), (1, True), "no machine id yet: Python logs the event and makes the id")
    tag = kept.read_text().strip()
    check(cc.machine_from_hostname() in tag, False, "the kept tag is not the host name")
    pair.same(event, "the native hook writes under the kept machine id")
    check((pair.deferred, sorted(p.name for p in (tmp / "machine-id" / "rs" / "logs").iterdir())), (1, [tag]),
          "the second event: native, under the kept tag")
    for label, make in (("holds no tag", lambda: kept.write_text("Not A Tag\n")), ("is empty", lambda: kept.write_text("")),
                        ("is a folder", kept.mkdir), ("is a named pipe", lambda: os.mkfifo(kept))):
        if kept.is_dir():
            kept.rmdir()
        else:
            kept.unlink()
        make()
        pair.same(event, f"a machine id that {label}")
        check(tree(tmp / "machine-id" / "rs"), {}, f"a machine id that {label}: nothing is logged")
    os.unlink(kept)
    kept.write_text(tag + "\n")
    Pair(tmp / "machine-id", native, machine="box-b").same(event, "ATLAS_MACHINE and a kept machine id")
    check(sorted(p.name for p in (tmp / "machine-id" / "rs" / "logs").iterdir()), ["box-b"], "ATLAS_MACHINE wins over the kept id")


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
            argv = [sys.executable, "-I", str(folder / "scripts" / "log_hook.py"), str(box.cfg)] if py_half else [str(native), str(box.cfg), str(folder)]
            before = len(base.records(box.data))
            done = subprocess.run(argv, input=json.dumps(ev).encode(), env=box.env(CLAUDE_PROJECT_DIR=str(box.root)), capture_output=True, timeout=30, cwd="/")
            check((done.returncode, len(base.records(box.data)) - before), (0, 1), f"{label}, {'Python' if py_half else 'native'}: writes")


# --- main ------------------------------------------------------------------------------------------

def main(argv: list):
    if sys.version_info[:2] != (3, 13):  # the log hook runs on 3.13 alone, and the native tables are 3.13's
        sys.exit(f"hook/selftest.py: run it with Python 3.13, not {sys.version_info[0]}.{sys.version_info[1]}")
    fuzz = int(argv[argv.index("--fuzz") + 1]) if "--fuzz" in argv else 1500
    seed = int(argv[argv.index("--seed") + 1]) if "--seed" in argv else random.randrange(10 ** 6)
    global KEEP_GOING
    KEEP_GOING = "--keep-going" in argv
    os.chdir("/")  # where log-hook.sh starts either half, and the probe
    test_generated()
    root = cache_root()
    native, probe = root / version() / "atlas-log-hook", root / "build" / "release" / "parity-probe"
    if not native.is_file():
        if os.environ.get("ATLAS_COMPOUND_REQUIRE_NATIVE") == "1":  # a run that must check parity: a skip is a failure
            sys.exit(f"selftest FAILED: ATLAS_COMPOUND_REQUIRE_NATIVE=1 and no native build at {native}: run scripts/build-hook.sh first")
        print(f"selftest ok ({checks} checks; parity SKIPPED: no native build at {native}, scripts/build-hook.sh makes one)")
        return
    done = subprocess.run([str(native), "/nonexistent/atlas.env", str(PLUGIN)], capture_output=True, timeout=30)
    check(done.returncode, 0, f"the native build at {native} is built from these sources (3: run scripts/build-hook.sh again)")
    rng = random.Random(seed)
    started = time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder).resolve()
        if probe.is_file():
            test_probe(probe, rng, tmp, 600)
        elif os.environ.get("ATLAS_COMPOUND_REQUIRE_NATIVE") == "1":
            sys.exit(f"selftest FAILED: ATLAS_COMPOUND_REQUIRE_NATIVE=1 and no probe at {probe}: run scripts/build-hook.sh first")
        else:
            print(f"note: no probe at {probe}: the part-by-part checks did not run", file=sys.stderr)
        captured, restore = capture_builds()
        reference = run_base(tmp / "base")
        restore()
        test_events(native, tmp, rng, fuzz, captured)
        test_base(native, tmp, reference)
        test_selection(native, tmp)
        test_config_swap(native, tmp)
        test_concurrency(native, tmp)
        test_copies(native, tmp)
        test_relative_state(native, tmp)
        test_machine_id(native, tmp)
        test_instructions(native, tmp)
    if failures:
        print("\n".join(f"FAILED: {f}" for f in failures), file=sys.stderr)
        sys.exit(f"selftest FAILED ({len(failures)} checks failed, {checks} passed)")
    print(f"selftest ok ({checks} checks; parity: {len(captured)} base events and {fuzz} generated ones, seed {seed}, "
          f"{time.monotonic() - started:.0f} s)")


if __name__ == "__main__":
    main(sys.argv[1:])
