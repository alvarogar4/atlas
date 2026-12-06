"""Credentials out of a string: each one replaced by [redacted].

The rules are in redact-rules.txt beside this file, which the log hook reads too. redact(text)
runs them in order; redact(text, net=False) skips the net, the last rules, which catch token
shapes nobody listed and also commit hashes and checksums.
"""
import re
from pathlib import Path

MARK = "[redacted]"
SCAN = 4096  # characters of a string the rules look at; nothing kept is longer than a fraction of this
RULES_FILE = Path(__file__).resolve().with_name("redact-rules.txt")


def mixed(text: str) -> bool:
    """Letters and digits together: an id or a token, not a word."""
    return any(c.isdigit() for c in text) and any(c.isalpha() for c in text)


def opaque(text: str) -> bool:
    """A run that reads as encoded data, not as words or a path: it has a stretch of 20 or more
    characters without a slash (path segments are shorter) that mixes digits and both cases. A
    folder in Claude Code's `projects/` whose name starts with `-` is a path with every other
    character than a letter or a digit made `-` (`-Users-sam-Code-app2`): its `-` count as slashes."""
    parts = text.split("/")
    parts = [piece for i, part in enumerate(parts)
             for piece in (part.split("-") if i and parts[i - 1] == "projects" and part.startswith("-") else (part,))]
    return any(len(part) >= 20 and any(c.isdigit() for c in part) and any(c.islower() for c in part)
               and any(c.isupper() for c in part) for part in parts)


def _blocks(text: str):
    """The `key: value` blocks of the rules file, comments left out."""
    block = {}
    for line in text.split("\n") + [""]:
        if line.startswith("#"):
            continue
        if line.strip():
            key, _, value = line.partition(": ")
            block[key] = value
        elif block:
            yield block
            block = {}


def load(path: Path = RULES_FILE) -> tuple:
    """The rules as (name, pattern, replacement, check), the net last, and how many are the net. A
    check is None, a function of the value, or a pattern that must match earlier in the text."""
    parts, rules, net = {}, [], 0
    for block in _blocks(path.read_text(encoding="utf-8")):
        pattern = re.sub(r"\{([A-Z]+)\}", lambda m: parts[m.group(1)], block["pattern"])
        if "part" in block:
            parts[block["part"]] = pattern
            continue
        check = block.get("check")
        check = {"mixed": mixed, "opaque": opaque}[check] if check in ("mixed", "opaque") else \
            check.removeprefix("after ") if check else None
        if net and block.get("net") != "yes":
            raise ValueError(f"{path}: rule {block['rule']!r} comes after the net")
        net += block.get("net") == "yes"
        rules.append((block["rule"], ("(?i)" if block.get("flags") == "i" else "") + pattern, block.get("replace", MARK), check))
    return tuple(rules), net


RULES, NET = load()


def _compiled(rule):
    """A rule as a function: text → text."""
    name, pattern, replacement, check = rule
    regex = re.compile(pattern, re.S | re.A)
    if check is None:
        return lambda text: regex.sub(replacement, text)
    if callable(check):  # the checked value is the last group of the pattern (the whole match when it has none)
        return lambda text: regex.sub(lambda m: m.expand(replacement) if check(m.group(regex.groups or 0)) else m.group(0), text)
    needs = re.compile(check, re.A)

    def apply(text: str) -> str:
        first = needs.search(text)
        return regex.sub(lambda m: m.expand(replacement) if m.start() >= first.end() else m.group(0), text) if first else text
    return apply


COMPILED = tuple(_compiled(rule) for rule in RULES)


def redact(text: str, net: bool = True) -> str:
    for apply in COMPILED if net else COMPILED[:-NET]:
        text = apply(text)
    return text


def keep(text, limit: int):
    """`text` as the log may hold it: credentials replaced, then cut to `limit` characters, the
    final … that shows a cut included. None for anything that is not a string. Only the first SCAN
    characters are looked at; when the string is longer, the word that cut falls in is dropped, so
    half a secret never slips past a rule."""
    if not isinstance(text, str):
        return None
    cut = len(text) > SCAN
    if cut:
        text = text[:SCAN]
        text = text[:max(text.rfind(" "), text.rfind("\n"), text.rfind("\t")) + 1]
    text = redact(text)
    return text[:max(limit - 1, 0)] + "…" if cut or len(text) > limit else text


def size(value) -> int:
    """Bytes of a string as UTF-8."""
    return len(value.encode("utf-8", "replace"))
