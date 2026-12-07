#!/usr/bin/env bash
# Checks the house style of every Markdown file under plugins/ (READMEs included).
#
#   scripts/check-style.sh [REPO_ROOT]    exit 0 ok, 1 problems found
#
# Fenced code blocks and quoted examples (lines that start with ">") are skipped: they show
# commands, formats and the bad writing the humanizer and the translator teach. Files under a
# templates/ folder keep the headings of the notes they produce. In locale files (reference/locales/),
# text in quotes is example text in another language or another English variant (en-GB) and skips
# the spelling and all-caps checks. The rules are in CLAUDE.md ("Writing style"); the humanizer's
# lint covers the rest of the prose.
set -uo pipefail
root="${1:-.}"
exec uv run --no-project --quiet python - "$root" <<'PY'
import pathlib, re, sys
root = pathlib.Path(sys.argv[1])
# UK spellings: a focused list of common forms, not a dictionary. -ise stems need a verb ending, so
# "emphasis", "organism", "optimistic" and "specialist" pass; "analyses" is also the US plural noun.
UK = (r"\b((organ|recogn|summar|normal|anonym|optim|priorit|custom|minim|maxim|categor|standard|final|visual|emphas|util"
      r"|author|initial|synchron|serial|apolog|real|special|personal|character|critic|memor|central|local|general|modern"
      r"|stabil|monet|symbol|capital|sanit|token|familiar|legal|neutral|human|global)is(e[ds]?|ers?|ing|able|ations?|ational)\b"
      r"|(analy|paraly|cataly)s(e|ed|ers?|ing)\b"
      r"|(colo|behavio|hono|favo|labo|flavo|neighbo|humo|rumo|harbo|endeavo|savo|armo|odo|rigo|vigo)ur"
      r"|(cen|me|li|thea|spec)tre|(fib|calib|somb)re[sd]?\b|(licen|defen|offen|preten)ces?\b|catalogu|artefact"
      r"|(cancel|label|model|travel|level|signal|fuel|channel|funnel|tunnel|total|counsel|marvel)l(ed|ing|ers?)\b"
      r"|judgements?\b|grey(s|ed|er|ing)?\b|programmes?\b)")
CAPS = r"\b(CRITICAL|MUST|NEVER|ALWAYS|IMPORTANT|MANDATORY|REQUIRED|DO NOT|Do NOT|NOT|STOP AND WAIT|CHECKPOINT|ZERO|ONLY)\b"
STATUS = {"PASS", "BLOCKED", "NEEDS", "REVISION", "NOT", "CHECKED", "RUN", "READABLE", "CONFIG", "BLOCKER", "WARNING", "SUGGESTION"}
SPANISH = r"\b(ES|la|el|los|las|del|una|que|para|como|intentar|abarcar|todo el)\b"
CAPS_OK = r"NOT (CHECKED|RUN|READABLE)|CONFIG NOT"
SMALL = {"a","an","and","or","the","of","to","in","for","with","on","vs","by","at","from","per","into","as","is","not","no","when","what","how","why","who","it","its","your","this","that"}
PROPER = set("""Atlas Claude Code Codex Obsidian QMD PARA Bases LinkedIn Twitter Hacker News HN GEO SEO SWOT PESTEL Porter's Forces Value Chain
Business Model Canvas Lean Blue Ocean ERRC Jobs-to-be-Done OKRs OKR ICE RICE Eisenhower HyperFrames Remotion Playwright Chrome Markdown HTML CSS PNG MP4
GIF API CLI ISO Spanish English Spain Google Notion Slack GitHub PR AI CTA PoC B2B PAS AIDA BAB Defuddle Agent Skills ES EN Spain's X Bluesky Reddit
Monday Sunday December Five Midjourney DALL-E Flux Ideogram Gemini Imagen Mermaid Excalidraw FFmpeg ffmpeg Kling Veo Runway Sora Bun Node TypeScript JSON YAML
Copilot Cursor OpenCode README Instagram Facebook TikTok YouTube Substack Medium Product Hunt Show Wikipedia Unsplash Figma Canva Lucide SVG WebP JPEG RGB TL;DR TLDR
PATH LUFS AEPD ASCII CRUD WCAG TOFU MOFU BOFU GIGA""".split())
def shouting(text):
    """The first word of 4+ capitals that is not an acronym or a status value. Skips HTML comments,
    {placeholders}, [PLACEHOLDERS], link targets, hex colors, file names (SKILL.md), env vars and paths."""
    text = re.sub(r"<!--.*?-->|\{[^}]*\}|\[[A-Z_ ]+\]|\]\([^)]*\)|#[0-9A-Fa-f]{3,8}\b", "", text)
    for tok in re.findall(r"[\w.$/'-]+", text):
        if re.search(r"[_$/]|[A-Za-z]\.[A-Za-z]", tok): continue
        for part in tok.strip(".'").split("-"):
            if len(part) >= 4 and part.isalpha() and part.isupper() and part not in PROPER and part not in STATUS: return part
problems = []
def bad(path, n, msg, line): problems.append(f"{path}:{n}: {msg}: {line.strip()[:110]}")
for p in sorted(root.glob("plugins/**/*.md")):
    rel = p.relative_to(root)
    if ".local" in rel.parts or "node_modules" in rel.parts: continue  # gitignored loop data and installed packages, not shipped
    in_tpl = "templates" in rel.parts
    fence = False
    for n, line in enumerate(p.read_text().split("\n"), 1):
        if line.lstrip().startswith("```"):
            fence = not fence; continue
        if fence or line.lstrip().startswith(">"):
            continue
        prose = re.sub(r"`[^`]*`", "", line)
        said = re.sub(r'"[^"]*"|“[^”]*”|«[^»]*»|„[^“]*“', "", prose) if "locales" in rel.parts else prose
        if "—" in prose: bad(rel, n, "em dash", line)
        if "->" in re.sub(r"<!--.*?-->", "", prose): bad(rel, n, "use →", line)
        if "-→" in line: bad(rel, n, "broken HTML comment end (-→)", line)
        if re.search(r"(^|\*\*|\. )stop and wait", prose): bad(rel, n, "capitalize the sentence start", line)
        if re.search(r"\*\*[^*]+\*\*: ", line) and re.search(r"`[^`]+`: [a-z]", line): bad(rel, n, "double colon", line)
        if re.search(UK, said, re.I): bad(rel, n, "US spelling", line)
        c = re.sub(CAPS_OK, "", said)
        if re.search(CAPS, c) or (not line.startswith("#") and shouting(said)): bad(rel, n, "all-caps emphasis", line)
        if not ("translator" in rel.parts and re.search(SPANISH, prose)) and re.search(r"(?<![\[{!-])\b(todos?|Todos?(?! (el|la|los|las|lo)\b))\b(?![}\]])", prose) and not re.search(r"\[!todo\]|\{TODO\}", prose): bad(rel, n, "write to-do", line)
        if re.match(r"#{1,6} Step \d", line): bad(rel, n, "step heading is '### N. Name'", line)
        if re.search(r"\bthe (agent|assistant|AI model) (should|must|will)\b|\b(Atlas|I) will\b", prose): bad(rel, n, "address the reader as you", line)
        m = re.match(r"(#{1,6}) (.+)$", line)
        if m and not in_tpl:
            if re.search(CAPS, re.sub(CAPS_OK, "", m.group(2))): bad(rel, n, "all-caps emphasis", line)
            words = re.sub(r"`[^`]*`|\{[^}]*\}|\([^)]*\)", "", m.group(2)).split()
            start = True
            for w in words:
                core = w.strip(".,:;!?\"'()[]")
                parts = core.split("-") if core else []
                for k, part in enumerate(parts):
                    if not part or not part[0].isalpha(): continue
                    first = start and k == 0
                    if first and part[0].islower() and not (len(words) == 1 or re.match(r"^[a-z][a-z0-9]*(-[a-z0-9]+)+$", core)):
                        bad(rel, n, "capitalize the heading's first word", line); break
                    if part.isupper() and len(part) >= 4 and part not in PROPER and part not in STATUS:
                        bad(rel, n, "all-caps heading word", line); break
                    if not first and part[0].isupper() and not (part in PROPER or core in PROPER or part.isupper() or any(ch.isdigit() for ch in part) or re.search(r"[a-z][A-Z]", part)):
                        bad(rel, n, "sentence-case heading", line); break
                else:
                    start = bool(re.match(r"^\d+[a-z]?\.$", w)) or w.endswith(":")
                    continue
                break
# Package managers: Bun for JavaScript, uv for Python, in every shipped file and the docs.
PM = re.compile(r"(^|[\s`(;|&$])(npm|npx|yarn|pnpm|pip3?|pipx|python3?)(\s|$)")
for p in sorted(list(root.glob("plugins/**/*")) + [root / "README.md"]):
    rel = p.relative_to(root)
    if not p.is_file() or ".local" in rel.parts or "node_modules" in rel.parts or p.name.endswith((".lock", ".png", ".jpg", ".gif", ".mp4", ".woff2", ".ttf")):
        continue
    try: text = p.read_text()
    except UnicodeDecodeError: continue
    for n, line in enumerate(text.split("\n"), 1):
        if PM.search(re.sub(r"(\buv|\"\$uv\")\s+(run|python)\b[^|;&]*", "", line)) and not line.lstrip().startswith(">"):
            bad(rel, n, "use bun/bunx or uv run", line)
for d in sorted(root.glob("plugins/*/skills/*/workflow")):
    problems.append(f"{d.relative_to(root)}: folder is workflows/")
for p in sorted(root.glob("plugins/*/skills/*/SKILL.md")):
    m = re.search(r"^description: (.*)$", p.read_text(), re.M)
    d = m.group(1) if m else ""
    if not re.search(r"\bUse (for|when)\b", d): problems.append(f"{p.relative_to(root)}: description needs 'Use for ...' trigger phrases")
    if ": " in d: problems.append(f"{p.relative_to(root)}: description must not contain ': ' (frontmatter is unquoted YAML)")
if problems:
    print("\n".join(problems)); print(f"style: {len(problems)} problems"); sys.exit(1)
print("style ok")
PY
