"""What the session log may keep of a string: secrets replaced by [redacted], then a cap.

This is the second layer. The first one is in log_record.py: a tool's arguments are summarized by
an allowlist per tool, so prompts, file content and tool output never get here. Every string that
is kept (a command line, a pattern, a path, an error, a description, a query) goes through keep().

RULES is data: one rule per line, tried in order. A rule is (name, pattern, replacement, check).
`check`, when given, gets the matched value and says whether it reads as a secret.
"""
import re

MARK = "[redacted]"
SCAN = 4096  # characters of a string the rules look at; nothing kept is longer than a fraction of this

# A name that suggests its value is a secret, in an assignment, a flag, a header or a JSON key.
WORDS = r"(?:key|token|secret|password|passwd|pass|auth|credential|cookie|session)"
# A value: a quoted string (the quote may be escaped, as inside a shell string) or one word.
VALUE = r"""(?!\[redacted\])(?:\\?"(?:[^"\\\n]|\\[^"])*\\?"|\\?'[^'\n]*\\?'|[^\s"'\\,;&|)}\]]+)"""


def mixed(text: str) -> bool:
    """Letters and digits together: an id or a token, not a word."""
    return any(c.isdigit() for c in text) and any(c.isalpha() for c in text)


def opaque(text: str) -> bool:
    """A run that reads as encoded data, not as words or a path: it has a stretch of 20 or more
    characters without a slash (path segments are shorter) that mixes digits and both cases."""
    return any(len(part) >= 20 and any(c.isdigit() for c in part) and any(c.islower() for c in part)
               and any(c.isupper() for c in part) for part in text.split("/"))


# Names and schemes are bounded in length so that no rule can go quadratic on a long run of
# word characters.
RULES = (
    ("private key block", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)", MARK, None),
    ("password in a URL", r"\b([A-Za-z][A-Za-z0-9+.-]{0,20}://[^\s/@:?#]*):[^\s/@?#]+@", r"\1:" + MARK + "@", None),
    ("token as the user of a URL", r"\b([A-Za-z][A-Za-z0-9+.-]{0,20}://)[^\s/@:?#]{20,}@", r"\1" + MARK + "@", None),
    ("authorization or cookie header", r"(?i)\b((?:proxy-)?authorization|(?:set-)?cookie)(\\?[\"']?\s*[:=]\s*\\?[\"']?)[^\"'\n]+",
     r"\1\2" + MARK, None),
    ("bearer value", r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}", r"\1" + MARK, None),
    ("-u user:password", r"(?<!\S)(-u\s*|--user(?:=|\s+))([^\s:=-][^\s:]*):(\S+)", r"\1\2:" + MARK, None),
    ("flag with a secret name", r"(?i)(?<![\w-])(--?[\w-]{0,40}" + WORDS + r"[\w-]{0,40}\s+)(?!-)" + VALUE, r"\1" + MARK, None),
    ("value with a secret name", r"(?i)\b([\w.-]{0,40}" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'])?\s*[:=]\s*)" + VALUE, r"\1" + MARK, None),
    ("GitHub token", r"\bgh[pousr]_[A-Za-z0-9]{20,}", MARK, None),
    ("GitHub fine-grained token", r"\bgithub_pat_[A-Za-z0-9_]{20,}", MARK, None),
    ("sk- key", r"\bsk-[A-Za-z0-9_-]{16,}", MARK, None),
    ("Slack token", r"\bxox[abprs]-[A-Za-z0-9-]{10,}", MARK, None),
    ("AWS access key id", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", MARK, None),
    ("JSON web token", r"\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*", MARK, None),
    ("assignment with a long opaque value", r"\b([A-Za-z_][\w.-]{0,60}=[\"']?)([A-Za-z0-9+_=-]{24,})", r"\1" + MARK, mixed),
    ("long hex run", r"\b[0-9A-Fa-f]{32,}\b", MARK, None),
    ("long base64 run", r"(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{40,}={0,2}", MARK, opaque),
)


def _compiled(rule):
    name, pattern, replacement, check = rule
    regex = re.compile(pattern, re.S)
    if check is None:
        return regex, replacement
    # The checked value is the last group of the pattern (the whole match when it has none).
    return regex, lambda m: m.expand(replacement) if check(m.group(regex.groups or 0)) else m.group(0)


COMPILED = tuple(_compiled(rule) for rule in RULES)

HERE_STRING = re.compile(r"""<<<\s*("(?:[^"\\]|\\.)*"|'[^']*'|\S+)""", re.S)
HEREDOC = re.compile(r"""(?<!<)<<(?!<)[-~]?[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.+-]+))""")


def redact(text: str) -> str:
    for regex, replacement in COMPILED:
        text = regex.sub(replacement, text)
    return text


def keep(text, limit: int):
    """`text` as the log may hold it: secrets replaced, then cut to `limit` characters (a cut
    shows as a final …). None for anything that is not a string. Only the first SCAN characters
    are looked at; when the string is longer, the word that cut falls in is dropped, so half a
    secret never slips past a rule."""
    if not isinstance(text, str):
        return None
    cut = len(text) > SCAN
    if cut:
        text = text[:SCAN]
        text = text[:max(text.rfind(" "), text.rfind("\n"), text.rfind("\t")) + 1]
    text = redact(text)
    if len(text) > limit:
        text, cut = text[:limit], True
    return text + "…" if cut else text


def size(value) -> int:
    """Bytes of a string as UTF-8."""
    return len(value.encode("utf-8", "replace"))


def drop_heredocs(command: str) -> str:
    """A command line without the text it carries in heredocs and here-strings (a heredoc can hold
    a whole document): `<<TAG` stays, followed by the size of what was dropped. A heredoc with no
    closing line takes everything after it."""
    command = HERE_STRING.sub(lambda m: f"<<< [{size(m.group(1))} bytes]", command)
    lines = command.split("\n")
    out, i = [], 0
    while i < len(lines):
        line = lines[i]
        i += 1
        tags = [a or b or c for a, b, c in HEREDOC.findall(line)]
        if not tags or i >= len(lines):  # no body follows on a last line: nothing to drop
            out.append(line)
            continue
        notes = []
        for tag in tags:
            dropped, closed = 0, False
            while i < len(lines):
                body = lines[i]
                i += 1
                if body.strip() == tag:
                    closed = True
                    break
                dropped += size(body) + 1
            notes.append(f" [{dropped} bytes]" if closed else f" [{dropped} bytes, no end]")
        notes.reverse()
        out.append(HEREDOC.sub(lambda m: m.group(0) + notes.pop(), line))
    return "\n".join(out)
