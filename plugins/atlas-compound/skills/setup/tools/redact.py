"""Credentials out of a string: each one replaced by [redacted], then a cap.

redact(text) runs RULES in order. A rule is (name, pattern, replacement, check), compiled with
re.S | re.ASCII and applied with re.sub. `check`, when given, is a function that gets the value
the pattern matched (its last group, else the whole match) and says whether it reads as a secret,
or a pattern that must stand earlier in the text (the program whose flag it is: `-p` is a password
for some programs and a port for others). The last NET rules are the net: they catch token shapes
nobody listed, and also commit hashes and checksums. redact(text, net=False) skips them.
"""
import re

MARK = "[redacted]"
SCAN = 4096  # characters of a string the rules look at; nothing kept is longer than a fraction of this

# A name that suggests its value is a secret, in an assignment, a flag, a header or a JSON key.
WORDS = (r"(?:key|token|secret|password|passwd|pass|auth|credential|cookie|session"
         r"|(?-i:(?<![$A-Za-z])(?:pw|PW|Pw)[dD]?|(?<=[a-z])Pw[dD]?)(?![a-z]))")  # pw, pwd: a part of a name (dbPwd), not `stepwise` or `$PWD`
# What a rule left in place of a value: no later rule, and no second pass, takes it for a value.
MARKED = r"\[redacted\]"
# A value: a string in quotes (triple quotes, a prefix as in r'...', a template literal, a quote
# escaped inside a shell string; one that does not close runs to the end of its line), or one word.
VALUE = (r"(?!" + MARKED + r")(?:[rRbBuUfF]{1,2}(?=\\?[\"'])|(?=`))?(?:"
         r'"""[^\n]*?(?:"""|(?=\n)|\Z)|' + r"'''[^\n]*?(?:'''|(?=\n)|\Z)|" + r'\\"\\"\\"[^\n]*?(?:\\"\\"\\"|(?=\n)|\Z)|'
         + r"""`[^`\n]*`?|\\?"(?:[^"\\\n]|\\[^"])*(?:\\?"|(?=\n)|\Z)|\\?'[^'\n]*(?:\\?'|(?=\n)|\Z)|[^\s"'\\;&|)]+)""")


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
    ("private key block", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\Z)",
     MARK, None),
    ("user part of a URL", r"\b([A-Za-z][A-Za-z0-9+.-]{0,20}://)[^\s/?#@\"'<>]+@", r"\1" + MARK + "@", None),
    ("secret key in a code literal", r"(?i)([{,]\s*(?:\\?[\"'`])?[\w.-]*?" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'`])?\s*:\s*)" + VALUE,
     r"\1" + MARK, None),
    ("-p password", r"((?<![\w-])-p(?:[ \t]+(?!-))?)" + VALUE, r"\1" + MARK,
     r"\b(?:mysql\w{0,12}|mariadb(?:-\w{1,12})?|sshpass|mongo(?:sh|dump|restore|export|import)?)\b|\b(?:docker|az)[ \t]+login\b"),
    ("-a, -P or -w password", r"((?<![\w-])-[aPw](?:[ \t]+(?!-))?)" + VALUE, r"\1" + MARK,
     r"\b(?:redis-cli|sqlcmd|zip|ldap(?:search|add|modify|delete|passwd|whoami|compare|modrdn))\b"),
    ("aws configure set", r"(\bconfigure[ \t]+set[ \t]+\S{1,80}[ \t]+)" + VALUE, r"\1" + MARK, r"\baws\b"),
    ("gh secret set body", r"((?<![\w-])(?:--body(?:=|[ \t]+)|-b[ \t]*))" + VALUE, r"\1" + MARK, r"\bgh[ \t]+secret[ \t]+set\b"),
    ("machine login password", r"\b(machine\s+\S{1,200}\s+login\s+)\S{1,200}(\s+password\s+)(?!" + MARKED + r")[^\s\"']+",
     r"\1" + MARK + r"\2" + MARK, None),
    ("SQL password", r"(?i)(\b(?:(?:create|alter)[ \t]+(?:user|role)\b[^;]{0,200}?\bpassword[ \t]+|(?:role|user)\b[^'\"\n;]{0,80}\bpassword[ \t]+|identified[ \t]+by[ \t]+|password[ \t]*\([ \t]*))"
     r"(?:'[^'\n]*'|\"[^\"\n]*\")",
     r"\1" + MARK, None),
    ("secret on standard input", r"(<<<[ \t]*)(?![\"']?\$)" + VALUE, r"\1" + MARK,
     r"--password-stdin|--with-token|\bgh[ \t]+secret[ \t]+set\b|\bchpasswd\b"),
    ("secret piped to a login", r"(\b(?:echo|printf)[ \t]+)(?![\"']?\$)" + VALUE
     + r"(?=[ \t]*\|[^|\n]*(?:--password-stdin|--with-token|\bsudo\b[^|\n]*[ \t]-S\b|\bchpasswd\b))", r"\1" + MARK, None),
    ("set with a secret name", r"(?i)(\b(?:setx|set[ \t]+-[A-Za-z]{1,3}|config[ \t]+set)[ \t]+[\w./:@-]{0,80}" + WORDS
     + r"[\w.-]{0,40}[ \t]+)(?![-<])" + VALUE, r"\1" + MARK, None),
    ("authorization or cookie header", r"(?i)\b((?:proxy-)?authorization|(?:set-)?cookie)(\\?[\"']?\s*[:=]\s*\\?[\"']?)[^\"'\n]+",
     r"\1\2" + MARK, None),
    ("bearer value", r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}", r"\1" + MARK, None),
    # A quoted argument runs to its closing quote, spaces and all: `-u 'amy:two words'`.
    ("-u user:password", r"(?<!\S)(-[A-Za-z]{0,8}u\s*|--user(?:=|\s+))(?:(['\"])([^'\"\n:]*):[^'\"\n]*['\"]?|([^\s:=-][^\s:]*)?:(\S+))",
     r"\1\2\3\4:" + MARK + r"\2", None),
    # A cluster holds only curl's flags that take no value: `-XPUT` is a method.
    ("proxy user or certificate of curl", r"((?<![\w-])(?:-[fsSLkvIiNORGgjJlqZnpaBMV0-46#]{0,8}[UE](?:[ \t]|\\\n)*"
     r"|--(?:proxy-user|cert)(?:=|(?:[ \t]|\\\n)+)))" + VALUE, r"\1" + MARK, r"\bcurl\b"),
    ("flag with a secret name", r"(?i)(?<![\w-])(--?[\w-]{0,40}" + WORDS + r"[\w-]{0,40}\s+)(?![-<])" + VALUE, r"\1" + MARK, None),
    ("value with a secret name", r"(?i)(?<![\w.-])([\w.-]*?" + WORDS + r"[\w.-]{0,40}(?:\\?[\"'])?\s*[:=]\s*)" + VALUE, r"\1" + MARK, None),
    ("password in a sentence", r"(?i)(\b(?:password|passphrase|passwd)[ \t]+(?:is|was)[ \t]+)(?![-<$])" + VALUE, r"\1" + MARK, None),
    ("GitHub token", r"\bgh[pousr]_[A-Za-z0-9]{20,}", MARK, None),
    ("GitHub fine-grained token", r"\bgithub_pat_[A-Za-z0-9_]{20,}", MARK, None),
    ("sk- key", r"\bsk-[A-Za-z0-9_-]{16,}", MARK, None),
    ("Slack token", r"\bxox[abprs]-[A-Za-z0-9-]{10,}", MARK, None),
    ("Slack webhook", r"(?i)(hooks\.slack(?:-gov)?\.com/services/)[^\s\"'<>|;&)]+", r"\1" + MARK, None),
    ("Discord webhook", r"(?i)(discord(?:app)?\.com/api/webhooks/\d+/)[^\s\"'<>|;&)]+", r"\1" + MARK, None),
    ("Telegram bot token", r"(/bot|(?<![\w:/-])bot|(?<![\w:-]))\d{5,12}:[\w-]{30,}", r"\1" + MARK, None),
    ("AWS access key id", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", MARK, None),
    ("GitLab token", r"\bglpat-[\w-]{20,}", MARK, None),
    ("Google API key", r"\bAIza[\w-]{35}", MARK, None),
    ("Hugging Face token", r"\bhf_[A-Za-z0-9]{30,}", MARK, None),
    ("Stripe key", r"\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}", MARK, None),
    ("Vault token", r"\bhv[sbr]\.[A-Za-z0-9_-]{24,}", MARK, None),
    ("crates.io token", r"\bcio[A-Za-z0-9]{32}\b", MARK, None),
    ("credential in a query string", r"(?i)([?&](?:sig|signature|x-amz-signature|x-goog-signature|x-amz-security-token|access_token"
     r"|token|api_?key|key|secret|password|passwd|auth)=)(?!" + MARKED + r")[^\s&#\"'<>]+", r"\1" + MARK, None),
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
