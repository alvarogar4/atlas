"""What the session log may keep of a string: secrets replaced by [redacted], then a cap.

This is the second layer. The first one is in log_record.py: a tool's arguments are summarized by
an allowlist per tool, so prompts, file content, tool output, command lines, error messages and
search patterns never get here. Every string that is kept (a path, a brain lookup's search phrase,
a host) goes through keep(), a path through place() first.

RULES is data: one rule per line, tried in order. A rule is (name, pattern, replacement, check).
- `replacement` is text or a function: what the pattern matched is replaced by it. `check`, when
  given, gets the matched value and says whether it reads as a secret.
- `replacement` is WORD or SIZE: the pattern matches what announces a value (`NAME=`, a flag), and
  the shell word that follows it is replaced, by [redacted] (WORD) or by its length (SIZE).
  `check`, when given, is a pattern that must stand earlier in the string (the program whose flag
  it is: `-p` is a password for some programs and a port for others).
"""
import os
import pwd
import re
import socket

MARK = "[redacted]"
SCAN = 4096  # characters of a string the rules look at; nothing kept is longer than a fraction of this
WORD, SIZE = object(), object()

# A name that suggests its value is a secret, in an assignment, a flag, a header or a JSON key.
WORDS = (r"(?:key|token|secret|password|passwd|pass|auth|credential|cookie|session"
         r"|(?-i:(?<![$A-Za-z])(?:pw|PW|Pw)[dD]?|(?<=[a-z])Pw[dD]?)(?![a-z]))")  # pw, pwd: a part of a name (dbPwd), not `stepwise` or `$PWD`
# What a rule left in place of a value: no later rule, and no second pass, takes it for a value.
MARKED = r"\[redacted\]|\[\d+ chars\]"
# A value: a quoted string (triple-quoted too; the quote may be escaped, as inside a shell string) or one word.
TRIPLE = (r'"""[^\n]*?(?:"""|(?=\n)|\Z)|' + r"'''[^\n]*?(?:'''|(?=\n)|\Z)|"  # read before '' or "" takes it for an empty string
          + r'\\"\\"\\"[^\n]*?(?:\\"\\"\\"|(?=\n)|\Z)')  # and escaped, inside a shell string: \"\"\"...\"\"\"
VALUE = r"(?!" + MARKED + r")(?:" + TRIPLE + r"""|\\?"(?:[^"\\\n]|\\[^"])*\\?"|\\?'[^'\n]*\\?'|[^\s"'\\,;&|)}\]]+)"""
# A value in code: also a string with a prefix (r'...') or a template literal (`...`).
CODE_VALUE = r"(?!" + MARKED + r")(?:[rRbBuUfF]{1,2}(?=\\?[\"'])|(?=`))?(?:`[^`\n]*`?|" + VALUE + ")"
# The name of an HTTP header, with its colon.
HEADER = r"[A-Za-z0-9_-]{1,60}:"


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


def header(m) -> str:
    """`-H 'Name: value'` (or `-sH`, the flag at the end of a cluster) with the value replaced: the header's name stays."""
    quote = m.group(2) or m.group(4) or m.group(6) or ""
    return f"{m.group(1)}{quote}{m.group(3) or m.group(5) or m.group(7) or m.group(8)}{' ' if quote else ''}{MARK}{quote}"


# No rule may go quadratic on a long run of word characters: a name or a scheme is bounded in
# length, or can only start where its run starts.
RULES = (
    ("private key block", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)", MARK, None),
    ("user part of a URL", r"\b([A-Za-z][A-Za-z0-9+.-]{0,20}://)[^\s/?#@\"'<>]+@", r"\1" + MARK + "@", None),
    ("header value", r"(?<![\w-])(-[A-Za-z]{0,8}H[ \t]*|--header(?:=|[ \t]+))(?:(')(" + HEADER + r")[^']*'?"
                     r'|(")(' + HEADER + r')(?:[^"\\]|\\(?:.|\Z))*"?|(\\")(' + HEADER + r')(?:[^"\\]|\\(?:[^"]|\Z))*(?:\\")?'
                     r"|(" + HEADER + r")\S*)", header, None),
    ("data argument", r"(?<![\w-])(?:--data(?:-ascii|-binary|-raw|-urlencode)?|--form(?:-string)?|--json)(?:=|[ \t]+)", SIZE, None),
    ("-d or -F of curl", r"(?<![\w-])-[dF][ \t]*", SIZE, r"\bcurl\b"),
    # Before `NAME=`, which would take `{'X-Api-Key':` of `headers={'X-Api-Key': '...'}` for its value and leave the secret.
    ("secret key in a code literal", r"(?i)([{,]\s*(?:\\?[\"'`])?[\w.-]*?" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'`])?\s*:\s*)" + CODE_VALUE,
     r"\1" + MARK, None),
    ("assignment", r"(?:(?<![\w./$-])|(?<=\s-e))[A-Za-z_][A-Za-z0-9_]{0,60}=(?!=)", WORD, None),
    ("assignment after env", r"(?<![\w./$-])[A-Za-z_][A-Za-z0-9_]{0,60}=(?==)", WORD, r"\benv\b"),  # `env NAME==v` sets `=v`
    ("-p password", r"(?<![\w-])-p(?:[ \t]+(?!-))?", WORD, r"\b(?:mysql\w{0,12}|mariadb(?:-\w{1,12})?|sshpass)\b|\bdocker[ \t]+login\b"),
    ("aws configure set", r"\bconfigure[ \t]+set[ \t]+\S{1,80}[ \t]+", WORD, r"\baws\b"),
    ("gh secret set body", r"(?<![\w-])(?:--body(?:=|[ \t]+)|-b[ \t]*)", WORD, r"\bgh[ \t]+secret[ \t]+set\b"),
    ("query-string value", r"([?&][^\s=&?#\"'<>]{1,80}=)(?!" + MARKED + r")[^\s&#\"'<>]+", r"\1" + MARK, None),
    ("machine login password", r"\b(machine\s+\S{1,200}\s+login\s+)\S{1,200}(\s+password\s+)(?!" + MARKED + r")[^\s\"']+",
     r"\1" + MARK + r"\2" + MARK, None),
    ("authorization or cookie header", r"(?i)\b((?:proxy-)?authorization|(?:set-)?cookie)(\\?[\"']?\s*[:=]\s*\\?[\"']?)[^\"'\n]+",
     r"\1\2" + MARK, None),
    ("bearer value", r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}", r"\1" + MARK, None),
    # A quoted argument runs to its closing quote, spaces and all: `-u 'amy:two words'`.
    ("-u user:password", r"(?<!\S)(-[A-Za-z]{0,8}u\s*|--user(?:=|\s+))(?:(['\"])([^'\"\n:]*):[^'\"\n]*['\"]?|([^\s:=-][^\s:]*)?:(\S+))",
     r"\1\2\3\4:" + MARK + r"\2", None),
    # A cluster holds only curl's flags that take no value: `-XPUT` is a method.
    ("proxy user or certificate of curl", r"(?<![\w-])(?:-[fsSLkvIiNORGgjJlqZnpaBMV0-46#]{0,8}[UE](?:[ \t]|\\\n)*|--(?:proxy-user|cert)(?:=|(?:[ \t]|\\\n)+))", WORD, r"\bcurl\b"),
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
    ("assignment with a long opaque value", r"\b([A-Za-z_][\w.-]{0,60}=[\"']?)([A-Za-z0-9+_=-]{24,})", r"\1" + MARK, mixed),
    ("long hex run", r"(?<![0-9A-Za-z])[0-9A-Fa-f]{32,}(?![0-9A-Za-z])", MARK, None),  # `_` and `-` are edges: `x_<hex>`
    ("long base64 run", r"(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{40,}={0,2}", MARK, opaque),
)

# --- the shell word after a flag or a `NAME=` ------------------------------------------------

QUOTES = "\"'`"
BREAKS = " \t\r\n;&|()<>"
IS_MARKED = re.compile(MARKED, re.A)
INNER = re.compile(r"(?:^|\s)-[A-Za-z]{0,3}c\s+\Z", re.A)  # `sh -c "..."`: the quoted string is a command line of its own


def quoting(text: str) -> list:
    """For each character of a command line, the quote it stands inside (one of QUOTES), or "" for
    none. An opening quote stands outside, a closing one inside."""
    inside, state, escapes, skip, last = [], "", False, False, ""
    for c in text:
        inside.append(state)
        if skip:
            skip = False
        elif c == "\\" and (state != "'" or escapes):
            skip = True
        elif state:
            if c == state:
                state = ""
        elif c in QUOTES:
            state, escapes = c, last == "$"  # $'...' takes backslash escapes, '...' takes none
        last = c
    return inside


def word_end(text: str, start: int, outer: str = "", whole: bool = False) -> int:
    """Where the shell word that starts at `start` ends. `outer` is the quote the word stands
    inside ("" for none). Inside one, the text is read as a command line of its own (`sh -c
    "NAME=value command"`): the word ends at a space, unless `whole` says the quoted string is one
    word (`export "NAME=two words"`). A quote that opens in the word runs to its closing quote, or
    to the end of the string when it has none; so does `$(...)`."""
    i, n, quote, escapes, depth, closed = start, len(text), "", False, 0, -2
    while i < n:
        c = text[i]
        if quote:
            if text.startswith(quote, i):
                i, quote = i + len(quote), ""
            elif outer and c == outer:  # the enclosing quote closes, and what it held with it
                closed, i, quote, outer = i, i + 1, "", ""
            else:
                i += 2 if c == "\\" and (quote != "'" or escapes or outer == '"') else 1
        elif c == "\\":
            if outer == '"' and text.startswith('\\"', i):
                quote = '\\"'  # an escaped quote inside a quoted command line opens a quoted value
            i += 2
        elif outer and c == outer:  # the enclosing quote closes: a shell word goes on after it
            closed, i, outer = i, i + 1, ""
        elif c in QUOTES:
            quote, escapes, i = c, i > start and text[i - 1] == "$", i + 1
        elif c == "(" and (depth or i == start or text[i - 1] == "$"):
            depth, i = depth + 1, i + 1
        elif c == ")" and depth:
            depth, i = depth - 1, i + 1
        elif c in BREAKS and not depth and not (whole and outer):
            break
        else:
            i += 1
    i = min(i, n)
    return closed if i == closed + 1 else i  # a word that ends with the enclosing quote does not hold it


def words_after(regex, replacement, needs):
    """The function for a WORD or SIZE rule: text → text with the word after each match replaced."""
    def apply(text: str) -> str:
        first = needs.search(text) if needs else None
        if (needs and not first) or not regex.search(text):
            return text
        inside, out, last = quoting(text), [], 0
        for m in regex.finditer(text):
            start = m.end()
            if m.start() < last or start >= len(text) or (first and m.start() < first.end()) or IS_MARKED.match(text, start):
                continue
            outer, opened = inside[start], m.start() - 1
            whole = bool(outer) and opened >= 0 and text[opened] == outer and not inside[opened] \
                and not INNER.search(text[max(0, opened - 8):opened])
            end = word_end(text, start, outer, whole)
            if end > start:
                out += [text[last:start], MARK if replacement is WORD else f"[{end - start} chars]"]
                last = end
        return "".join(out) + text[last:]
    return apply


def _compiled(rule):
    """A rule as a function: text → text."""
    name, pattern, replacement, check = rule
    regex = re.compile(pattern, re.S | re.A)
    if replacement is WORD or replacement is SIZE:
        return words_after(regex, replacement, re.compile(check, re.A) if check else None)
    if check is None:
        return lambda text: regex.sub(replacement, text)
    # The checked value is the last group of the pattern (the whole match when it has none).
    return lambda text: regex.sub(lambda m: m.expand(replacement) if check(m.group(regex.groups or 0)) else m.group(0), text)


COMPILED = tuple(_compiled(rule) for rule in RULES)


def redact(text: str) -> str:
    for apply in COMPILED:
        text = apply(text)
    return text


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


def keep(text, limit: int):
    """`text` as the log may hold it: secrets replaced, then cut to `limit` characters, the final …
    that shows a cut included. None for anything that is not a string. Only the first SCAN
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
