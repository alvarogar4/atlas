#!/usr/bin/env bash
# Checks the house style of every Markdown file under plugins/ (READMEs included).
#
#   scripts/check-style.sh [REPO_ROOT]    exit 0 ok, 1 problems found
#
# Fenced code blocks and quoted examples (lines that start with ">") are skipped: they show
# commands, formats and the bad writing the humanizer and the translator teach. Files under a
# templates/ folder keep the headings of the notes they produce. The rules are in CLAUDE.md
# ("Writing style"); the humanizer's lint covers the rest of the prose.
set -uo pipefail
root="${1:-.}"
exec python3 - "$root" <<'PY'
import pathlib, re, sys
root = pathlib.Path(sys.argv[1])
UK = r"\b(colour|behaviour|recognis|organis|summaris|honour|analys(e|es|ed|ing)\b|favour|centre|licence\b|catalogue|artefact)"
CAPS = r"\b(CRITICAL|MUST|NEVER|ALWAYS|IMPORTANT|MANDATORY|DO NOT|Do NOT|NOT|STOP AND WAIT|CHECKPOINT|ZERO|ONLY)\b"
CAPS_OK = r"NOT (CHECKED|RUN|READABLE)|CONFIG NOT"
SMALL = {"a","an","and","or","the","of","to","in","for","with","on","vs","by","at","from","per","into","as","is","not","no","when","what","how","why","who","it","its","your","this","that"}
PROPER = set("""Atlas Claude Code Codex Obsidian QMD PARA Bases LinkedIn Twitter Hacker News HN GEO SEO SWOT PESTEL Porter's Forces Value Chain
Business Model Canvas Lean Blue Ocean ERRC Jobs-to-be-Done OKRs OKR ICE RICE Eisenhower HyperFrames Remotion Playwright Chrome Markdown HTML CSS PNG MP4
GIF API CLI ISO Spanish English Spain Google Notion Slack GitHub PR AI CTA PoC B2B PAS AIDA BAB Defuddle Agent Skills ES EN Spain's X Bluesky Reddit
Monday Sunday December Five Midjourney DALL-E Flux Ideogram Gemini Imagen Mermaid Excalidraw FFmpeg ffmpeg Kling Veo Runway Sora Bun Node TypeScript JSON YAML
Copilot Cursor OpenCode Instagram Facebook TikTok YouTube Substack Medium Product Hunt Show Wikipedia Unsplash Figma Canva Lucide SVG WebP JPEG RGB TL;DR TLDR""".split())
problems = []
def bad(path, n, msg, line): problems.append(f"{path}:{n}: {msg}: {line.strip()[:110]}")
for p in sorted(root.glob("plugins/**/*.md")):
    rel = p.relative_to(root)
    in_tpl = "templates" in rel.parts
    fence = False
    for n, line in enumerate(p.read_text().split("\n"), 1):
        if line.lstrip().startswith("```"):
            fence = not fence; continue
        if fence or line.lstrip().startswith(">"):
            continue
        prose = re.sub(r"`[^`]*`", "", line)
        if "—" in prose: bad(rel, n, "em dash", line)
        if "->" in re.sub(r"<!--.*?-->", "", prose): bad(rel, n, "use →", line)
        if "-→" in line: bad(rel, n, "broken HTML comment end (-→)", line)
        if re.search(r"(^|\*\*|\. )stop and wait", prose): bad(rel, n, "capitalize the sentence start", line)
        if re.search(r"\*\*[^*]+\*\*: ", line) and re.search(r"`[^`]+`: [a-z]", line): bad(rel, n, "double colon", line)
        if re.search(UK, prose, re.I): bad(rel, n, "US spelling", line)
        c = re.sub(CAPS_OK, "", prose)
        if re.search(CAPS, c): bad(rel, n, "all-caps emphasis", line)
        if re.search(r"(?<![\[{!-])\b(todos?|Todos?(?! (el|la|los|las|lo)\b))\b(?![}\]])", prose) and not re.search(r"\[!todo\]|\{TODO\}", prose): bad(rel, n, "write to-do", line)
        if re.search(r"\$\{(PROJECT_PATH|BRAIN_PATH|CONTENT_FOLDER|SKILL_DIR)\}", line): bad(rel, n, "placeholder is {NAME}, not ${NAME}", line)
        if re.match(r"#{1,6} Step \d", line): bad(rel, n, "step heading is '### N. Name'", line)
        if re.search(r"\bthe (agent|assistant|AI model) (should|must|will)\b|\b(Atlas|I) will\b", prose): bad(rel, n, "address the reader as you", line)
        m = re.match(r"(#{1,6}) (.+)$", line)
        if m and not in_tpl:
            words = re.sub(r"`[^`]*`|\{[^}]*\}|\([^)]*\)", "", m.group(2)).split()
            for w in words[1:]:
                core = w.strip(".,:;!?\"'()[]")
                if not core or not core[0].isupper(): continue
                if core in PROPER or core.isupper() or any(ch.isdigit() for ch in core) or re.search(r"[a-z][A-Z]", core): continue
                if core.lower() in SMALL or core[0].isupper():
                    bad(rel, n, "sentence-case heading", line); break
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
