"""Credentials out of a string: each one replaced by [redacted], then a cap.

redact(text) runs RULES in order. A rule is (name, pattern, replacement, check), compiled with
re.S | re.ASCII and applied with re.sub. `check`, when given, is a function that gets the value
the pattern matched (its last group, else the whole match) and says whether it reads as a secret,
or a pattern that must stand earlier in the text (the program whose flag it is: `-p` is a password
for some programs and a port for others). The last NET rules are the net: they catch token shapes
nobody listed, and also commit hashes and checksums. redact(text, net=False) skips them.
"""
import os
import pwd
import re
import socket

MARK = "[redacted]"
SCAN = 4096  # characters of a string the rules look at; nothing kept is longer than a fraction of this

# A name that suggests its value is a secret, in an assignment, a flag, a header or a JSON key.
WORDS = (r"(?:key|token|secret|password|passwd|pass|auth|credential|cookie|session"
         r"|(?-i:(?<![$A-Za-z])(?:pw|PW|Pw)[dD]?|(?<=[a-z])Pw[dD]?)(?![a-z]))")  # pw, pwd: a part of a name (dbPwd), not `stepwise` or `$PWD`
# What a rule left in place of a value: no later rule, and no second pass, takes it for a value.
MARKED = r"\[redacted\]"
# A value: a string in quotes (triple quotes, a prefix as in r'...', a template literal, a quote
# escaped inside a shell string), or one word.
VALUE = (r"(?!" + MARKED + r")(?:[rRbBuUfF]{1,2}(?=\\?[\"'])|(?=`))?(?:"
         r'"""[^\n]*?(?:"""|(?=\n)|\Z)|' + r"'''[^\n]*?(?:'''|(?=\n)|\Z)|" + r'\\"\\"\\"[^\n]*?(?:\\"\\"\\"|(?=\n)|\Z)|'
         + r"""`[^`\n]*`?|\\?"(?:[^"\\\n]|\\[^"])*\\?"|\\?'[^'\n]*\\?'|[^\s"'\\;&|)]+)""")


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


# No rule may go quadratic on a long run of word characters: a name or a scheme is bounded in
# length, or can only start where its run starts.
RULES = (
    ("private key block", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)", MARK, None),
    ("user part of a URL", r"\b([A-Za-z][A-Za-z0-9+.-]{0,20}://)[^\s/?#@\"'<>]+@", r"\1" + MARK + "@", None),
    ("secret key in a code literal", r"(?i)([{,]\s*(?:\\?[\"'`])?[\w.-]*?" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'`])?\s*:\s*)" + VALUE,
     r"\1" + MARK, None),
    ("-p password", r"((?<![\w-])-p(?:[ \t]+(?!-))?)" + VALUE, r"\1" + MARK,
     r"\b(?:mysql\w{0,12}|mariadb(?:-\w{1,12})?|sshpass)\b|\bdocker[ \t]+login\b"),
    ("aws configure set", r"(\bconfigure[ \t]+set[ \t]+\S{1,80}[ \t]+)" + VALUE, r"\1" + MARK, r"\baws\b"),
    ("gh secret set body", r"((?<![\w-])(?:--body(?:=|[ \t]+)|-b[ \t]*))" + VALUE, r"\1" + MARK, r"\bgh[ \t]+secret[ \t]+set\b"),
    ("machine login password", r"\b(machine\s+\S{1,200}\s+login\s+)\S{1,200}(\s+password\s+)(?!" + MARKED + r")[^\s\"']+",
     r"\1" + MARK + r"\2" + MARK, None),
    ("authorization or cookie header", r"(?i)\b((?:proxy-)?authorization|(?:set-)?cookie)(\\?[\"']?\s*[:=]\s*\\?[\"']?)[^\"'\n]+",
     r"\1\2" + MARK, None),
    ("bearer value", r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}", r"\1" + MARK, None),
    # A quoted argument runs to its closing quote, spaces and all: `-u 'amy:two words'`.
    ("-u user:password", r"(?<!\S)(-[A-Za-z]{0,8}u\s*|--user(?:=|\s+))(?:(['\"])([^'\"\n:]*):[^'\"\n]*['\"]?|([^\s:=-][^\s:]*)?:(\S+))",
     r"\1\2\3\4:" + MARK + r"\2", None),
    # A cluster holds only curl's flags that take no value: `-XPUT` is a method.
    ("proxy user or certificate of curl", r"((?<![\w-])(?:-[fsSLkvIiNORGgjJlqZnpaBMV0-46#]{0,8}[UE](?:[ \t]|\\\n)*"
     r"|--(?:proxy-user|cert)(?:=|(?:[ \t]|\\\n)+)))" + VALUE, r"\1" + MARK, r"\bcurl\b"),
    ("flag with a secret name", r"(?i)(?<![\w-])(--?[\w-]{0,40}" + WORDS + r"[\w-]{0,40}\s+)(?!-)" + VALUE, r"\1" + MARK, None),
    ("value with a secret name", r"(?i)(?<![\w.-])([\w.-]*?" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'])?\s*[:=]\s*)" + VALUE, r"\1" + MARK, None),
    ("GitHub token", r"\bgh[pousr]_[A-Za-z0-9]{20,}", MARK, None),
    ("GitHub fine-grained token", r"\bgithub_pat_[A-Za-z0-9_]{20,}", MARK, None),
    ("sk- key", r"\bsk-[A-Za-z0-9_-]{16,}", MARK, None),
    ("Slack token", r"\bxox[abprs]-[A-Za-z0-9-]{10,}", MARK, None),
    ("Slack webhook", r"(?i)(hooks\.slack(?:-gov)?\.com/services/)[^\s\"'<>|;&)]+", r"\1" + MARK, None),
    ("Telegram bot token", r"(/bot|(?<![\w:/-])bot|(?<![\w:-]))\d{5,12}:[\w-]{30,}", r"\1" + MARK, None),
    ("AWS access key id", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", MARK, None),
    ("GitLab token", r"\bglpat-[\w-]{20,}", MARK, None),
    ("Google API key", r"\bAIza[\w-]{35}", MARK, None),
    ("Hugging Face token", r"\bhf_[A-Za-z0-9]{30,}", MARK, None),
    ("Stripe key", r"\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}", MARK, None),
    ("JSON web token", r"\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*", MARK, None),
    # The net.
    ("query-string value", r"([?&][^\s=&?#\"'<>]{1,80}=)(?!" + MARKED + r")[^\s&#\"'<>]+", r"\1" + MARK, None),
    ("assignment with a long opaque value", r"\b([A-Za-z_][\w.-]{0,60}=[\"']?)([A-Za-z0-9+_=-]{24,})", r"\1" + MARK, mixed),
    ("long hex run", r"(?<![0-9A-Za-z])[0-9A-Fa-f]{32,}(?![0-9A-Za-z])", MARK, None),  # `_` and `-` are edges: `x_<hex>`
    ("long base64 run", r"(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{40,}={0,2}", MARK, opaque),
)
NET = 4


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


# --- what the log record still screens, until it keeps text -----------------------------------

TOKENS = [rule[0] for rule in RULES].index("GitHub token")  # the rules from here on know a token by its shape
USER_PART = [rule[0] for rule in RULES].index("user part of a URL")


def token(text: str) -> bool:
    """Whether a name (a typed command, a tool, a skill, a model, a program) holds a secret: a rule
    finds a token by its shape in it, or the user part of an address. A secret word in a name
    (`/hotkeys:list`, `session-tools:recap`) is no secret."""
    out = COMPILED[USER_PART](text)
    for apply in COMPILED[TOKENS:]:
        out = apply(out)
    return out != text


def secret(text: str) -> bool:
    """Whether a rule finds a secret in a short string the log would keep as it is (an id, a name)."""
    return redact(text) != text


# Another user's home folder, whose name the log does not keep: /home/<name> and /Users/<name> in
# any letter case, also as macOS shows them on the data volume or on another disk. The name, the
# second group, runs to the next `/`.
OTHER_HOME = re.compile(r"(?i)((?:/system/volumes/data|/volumes/[^/]+)?/(?:home|users)/)([^/]+)", re.A)
TILDE_USER = re.compile(r"(?<![^\s'\"=:(])~[A-Za-z_][A-Za-z0-9_.-]*", re.A)  # `~name`: another user's home folder
LOCAL_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{2,}\Z", re.A)  # a login or host name that identity() looks for as a word


def place(path, limit: int):
    """A path as the log may hold it: from `~` under the home folder, with no user's name past it,
    then keep(). Another user's home folder (`/home/<name>`, `/Users/<name>`, `~<name>`) loses the
    name to `*`. A folder named after the home folder as Claude Code names a project's folder
    (every character but a letter or a digit made `-`, as in `~/.claude/projects/-home-<name>-x`)
    starts with `~` in its place."""
    if not isinstance(path, str):
        return None
    home = os.path.expanduser("~").rstrip("/")
    if home.startswith("/") and (path == home or path.startswith(home + "/")):
        path = "~" + path[len(home):]
    elif path.startswith("~") and path != "~" and not path.startswith("~/"):
        slash = path.find("/")
        path = "~*" + (path[slash:] if slash >= 0 else "")
    elif other := OTHER_HOME.match(path):
        path = other.group(1) + "*" + path[other.end():]
    if home.startswith("/"):
        # a folder named after the home folder, `/` made `-` (Claude Code's projects/, its task output)
        slug = "/" + "".join(c if c.isascii() and c.isalnum() else "-" for c in home)
        out, i = [], 0
        while (found := path.find(slug, i)) >= 0:
            after = found + len(slug)
            out.append(path[i:found])
            out.append("/~" if after == len(path) or path[after] in "-/" else slug)
            i = after
        path = "".join(out) + path[i:]
    return keep(path, limit)


def identity(text: str) -> str:
    """`text` with no name of a user of this computer: the home folder becomes `~`, another home
    folder (OTHER_HOME, `~name`) loses its name to `*`, and the login name (the password
    database's, for this process's user) and the first label of the host name, as words in any
    letter case, become `*`. For a brain lookup's search phrase, the one free text the log keeps."""
    home = os.path.expanduser("~").rstrip("/")
    if home.startswith("/"):
        out, i = [], 0
        while (found := text.find(home, i)) >= 0:
            after = found + len(home)
            out.append(text[i:found])
            out.append("~" if after == len(text) or not (text[after].isascii() and (text[after].isalnum() or text[after] in "_.-")) else home)
            i = after
        text = "".join(out) + text[i:]
    text = OTHER_HOME.sub(lambda m: m.group(1) + "*", text)
    text = TILDE_USER.sub("~*", text)
    try:
        login = pwd.getpwuid(os.getuid()).pw_name
    except KeyError:
        login = ""
    for name in sorted((login, socket.gethostname().split(".")[0]), key=len, reverse=True):  # a longer name may hold the other
        if LOCAL_NAME.match(name):
            word = name.replace(".", "\\.").replace("-", "\\-")
            text = re.sub(r"(?i)(?<![A-Za-z0-9_])" + word + r"(?![A-Za-z0-9_])", "*", text, flags=re.A)
    return text


def query(text, limit: int):
    """A brain lookup's search phrase as the log may hold it: keep() of identity(). A phrase longer
    than SCAN is cut first, as keep() cuts it, and shows the cut."""
    if not isinstance(text, str):
        return None
    if len(text) > SCAN:
        text = text[:SCAN]
        text = text[:max(text.rfind(" "), text.rfind("\n"), text.rfind("\t")) + 1] + "…"
    return keep(identity(text), limit)
