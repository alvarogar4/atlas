#!/usr/bin/env bash
# humanizer lint: deterministic checks for the mechanically detectable patterns.
#
#   ./tools/lint.sh FILE.md [FILE.md ...]   lint content
#   ./tools/lint.sh --self-check            verify the skill itself is internally consistent
#
# BLOCK = zero tolerance, no legitimate use. Exit 1.
# WARN  = needs human judgement, reported but does not fail.
# NOT RUN = the scan did not finish: a file it could not read, rules it could not load, a grep
#           that failed. Exit 2, with a "NOT RUN: <reason>" line. Exit 0 means a completed scan.
#
# This sees roughly a third of the 43 patterns and none of the structural ones.
# Passing is necessary, never sufficient. YAML frontmatter and fenced code are skipped.
#
# Do not run this on the skill's own files. SKILL.md and reference/ quote every banned
# phrase as ban lists and before/after examples, so they fail by design. Use --self-check.
set -uo pipefail

SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "${1:-}" == "--self-check" ]]; then
  status=0
  for n in $(seq 1 43); do
    hits=$(grep -l "^### $n\. " "$SKILL_DIR"/reference/*.md 2>/dev/null | wc -l | tr -d ' ')
    row=$(grep -cE "^\| $n +\|" "$SKILL_DIR/SKILL.md" 2>/dev/null || true)
    [[ "$hits" == "1" ]] || { echo "pattern $n: in $hits reference files, expected 1"; status=1; }
    [[ "$row"  == "1" ]] || { echo "pattern $n: $row checklist rows in SKILL.md, expected 1"; status=1; }
  done
  bad=$(grep -ohE "^### [0-9]+\. " "$SKILL_DIR"/reference/*.md | grep -oE "[0-9]+" | sort -n | uniq | awk '$1<1||$1>43')
  [[ -z "$bad" ]] || { echo "reference/ defines out-of-range patterns: $bad"; status=1; }
  [[ $status -eq 0 ]] && echo "self-check ok: 43 patterns, one reference section and one checklist row each"
  exit $status
fi

[[ $# -gt 0 ]] || { echo "NOT RUN: no file given (usage: lint.sh FILE.md [FILE.md ...] | --self-check)"; exit 2; }

# id ~ severity ~ label ~ extended-regex ~ [s = case sensitive, default insensitive,
#   b = UTF-8 bytes written as \xHH, matched in the C locale]
# The emoji rule is in bytes because GNU grep rejected its old multibyte ranges in UTF-8
# locales ("Invalid collation character"). It covers U+1F300 to U+1FFFF, the regional-indicator
# flags U+1F1E6 to U+1F1FF, U+2700 to U+27BF, U+2B50, U+2B55, and the code points of U+2600 to U+26FF
# that Unicode lists as Emoji (emoji-data.txt). Of those, the ones that also stand in prose (check box
# U+2611, the signs U+2640, U+2642 and U+26A7, the chess pawn U+265F, the card suits U+2660, U+2663,
# U+2665 and U+2666, infinity U+267E) are a warning instead. Other symbols of that block, such as
# the empty check box U+2610, the stars U+2605 and U+2606 and the notes U+266A and U+266B, pass.
# Presentation selectors: a warning symbol followed by U+FE0F (emoji style) blocks. A symbol of
# U+2600 to U+26FF, U+2B50, U+2B55 or the flags followed by U+FE0E (text style) passes, except
# U+26A0 and U+26A1, which were blocked before the selectors were read and stay blocked.
# The curly-quote rule is in bytes too: as a bracket of characters, a C or POSIX locale reads it
# as a set of single bytes and flags arrows, the euro sign and em dashes. It matches U+2018,
# U+2019, U+201C and U+201D only, the same in every locale.
read -r -d '' RULES <<'RULES_EOF'
13~BLOCK~em dash~—
13~BLOCK~double hyphen used as dash~[[:alnum:]] -- [[:alnum:]]
18~BLOCK~curly quote or apostrophe~\xe2\x80[\x98\x99\x9c\x9d]~b
17~BLOCK~emoji~\xf0\x9f[\x8c-\xbf][\x80-\xbf]|\xe2[\x9c-\x9e][\x80-\xbf]|\xe2\x9a[\xa0\xa1]|(\xf0\x9f\x87[\xa6-\xbf]|\xe2\xad[\x90\x95]|\xe2\x98[\x80-\x84\x8e\x94\x95\x98\x9d\xa0\xa2\xa3\xa6\xaa\xae\xaf\xb8-\xba]|\xe2\x99[\x88-\x93\xa8\xbb\xbf]|\xe2\x9a[\x92-\x97\x99\x9b\x9c\xaa\xab\xb0\xb1\xbd\xbe]|\xe2\x9b[\x84\x85\x88\x8e\x8f\x91\x93\x94\xa9\xaa\xb0-\xb5\xb7-\xba\xbd])([^\xef]|\xef[^\xb8]|\xef\xb8[^\x8e]|\xef$|\xef\xb8$|$)|(\xe2\x98\x91|\xe2\x99[\x80\x82\x9f\xa0\xa3\xa5\xa6\xbe]|\xe2\x9a\xa7)\xef\xb8\x8f~b
17~WARN~symbol often used as emoji~(\xe2\x98\x91|\xe2\x99[\x80\x82\x9f\xa0\xa3\xa5\xa6\xbe]|\xe2\x9a\xa7)([^\xef]|\xef[^\xb8]|\xef\xb8[^\x8e\x8f]|\xef$|\xef\xb8$|$)~b
19~BLOCK~chatbot artifact~(i hope this helps|let me know if|feel free to ask|would you like me to|here is a (brief|short|quick) (overview|summary))
21~BLOCK~sycophancy~(great question|excellent point|you're absolutely right|that's a great)
20~BLOCK~knowledge-cutoff disclaimer~(as of my (last|knowledge)|up to my last training|based on available information|while specific details (are|about))
7~BLOCK~AI vocabulary~\b(delve|tapestry|testament to|pivotal|underscore(s|d)?|showcas(e|es|ing)|intricate|interplay|garner(ed|s)?|multifaceted|realm of|myriad|robust solution|seamless(ly)?|holistic|paradigm shift)\b
7~WARN~AI vocabulary, softer~\b(crucial|vibrant|enduring|foster(s|ing)?|enhance(s|d)?|landscape|leverage|align with|key (role|moment|factor))\b
35~BLOCK~confessional adverb~\b(genuinely|honestly|truly|literally|fundamentally|inherently|inevitably|crucially|importantly|interestingly|remarkably|incredibly)\b
35~WARN~filler adverb~\b(really|simply|actually|just|deeply|notably|certainly|absolutely|exactly|precisely)\b
30~BLOCK~business jargon~([Dd]eep dive|[Cc]ircle back|[Dd]ouble down|[Gg]ame.changer|[Ll]ean into|[Tt]ake a step back|[Mm]oving forward|[Oo]n the same page|[Uu]npack (the|this|these))~s
30~BLOCK~dead metaphor~(where (did|do|does|will|would) (you|they|we|it) land|draws? the line|drawing the line|(something|anything|nothing) to sit on|caught my eye)
30~WARN~dead metaphor, check literal~\b(landed|landing|lands?) (on|in)\b
31~BLOCK~throat-clearing opener~(here's (the thing|what|why|how|this|that)|the uncomfortable truth|it turns out|let me be clear|the truth is,|i'm going to be honest|can we talk about|what most people miss|the real (question|unlock|problem) is|the interesting (part|bit|thing) (is|here)|the honest answer|in the end\b)
19~BLOCK~silence tie-back~(never got your side|so i'?ll go first|haven'?t heard back, so)
32~BLOCK~emphasis crutch~(let that sink in|full stop\.|make no mistake|here's why that matters|this matters because|i keep coming back to)
33~BLOCK~meta-commentary~(plot twist|spoiler:|let me walk you through|in this section|as we'll see|more on that later|but that's another (post|story)|the rest of this (essay|post|article))
34~BLOCK~rhetorical setup~(think about it[:.]|here's what i mean|and that's okay|sound familiar|but wait[.,])
22~BLOCK~filler phrase~(in order to|it is important to note|at this point in time|due to the fact that|at the end of the day|in a world where|at its core|it's worth noting|the reality is|when it comes to)
24~BLOCK~generic positive conclusion~(future looks bright|exciting times|journey toward|step in the right direction|watch this space)
9~BLOCK~negative parallelism~(not just [[:alpha:]',[:space:]-]{2,30}(but|it'?s)|isn'?t (about|the problem|just)|not only [[:alpha:]',[:space:]-]{2,30} but|the (question|answer|problem|point) isn'?t|(isn'?t|wasn'?t|weren'?t|aren'?t|didn'?t|doesn'?t) [[:alpha:]',[:space:]-]{2,40}[.,;] +(it'?s|it is|that'?s|they'?re|we (were|are|did)|they (were|are|did))|(is|was|are|were) not [[:alpha:]',[:space:]-]{2,40}[.,;] +(it'?s|it is|that'?s))
23~WARN~excessive hedging~(could potentially|might possibly|it could be argued|somewhat of a|a bit of a)
36~WARN~lazy extreme~\b(everyone|everybody|nobody|always|never|every single)\b
15~WARN~inline-header list~^[[:space:]]*[-*][[:space:]]+\*\*[^*]+:\*\*
41~WARN~Wh- sentence starter~(^|\. )(What|When|Where|Which|Who|Why|How) [a-z]
42~WARN~possible fragment ending a paragraph~^[A-Z][a-z]+( [a-z]+){0,2}\.$
RULES_EOF
# read -d '' returns 1 even when it worked, so count what was loaded instead
nrules=$(printf '%s\n' "${RULES:-}" | grep -c '~')
[[ "${nrules:-0}" -gt 0 ]] || { echo "NOT RUN: could not load the rules"; exit 2; }

status=0
for file in "$@"; do
  [[ -f "$file" ]] || { echo "NOT RUN: no such file: $file"; status=2; continue; }

  # blank out YAML frontmatter, fenced code, inline code and URLs; keep line numbers intact
  body="$(awk '
      NR==1 && /^---[[:space:]]*$/ {fm=1; print ""; next}
      fm && /^---[[:space:]]*$/    {fm=0; print ""; next}
      fm                          {print ""; next}
      /^[[:space:]]*```/          {inb=!inb; print ""; next}
      inb                         {print ""; next}
                                  {print}
    ' "$file" | sed -E 's/`[^`]*`//g; s#https?://[^ )"]*##g')" \
    || { echo "NOT RUN: could not read $file"; status=2; continue; }

  blocks=0; warns=0; ran=0; failed=""
  while IFS='~' read -r id sev label regex csense; do
    [[ -z "${id:-}" ]] && continue
    case "${csense:-}" in
      s) hits="$(printf '%s\n' "$body" | grep -nE "$regex")" ;;
      b) hits="$(printf '%s\n' "$body" | LC_ALL=C grep -nE "$(printf '%b' "$regex")")" ;;
      *) hits="$(printf '%s\n' "$body" | grep -niE "$regex")" ;;
    esac
    # grep: 0 = match, 1 = no match, anything else = the rule did not run
    [[ $? -le 1 ]] || { failed="grep failed on rule p$id ($label)"; break; }
    ran=$((ran+1))
    [[ -z "$hits" ]] && continue
    n=$(printf '%s\n' "$hits" | grep -c .) || { failed="grep failed on rule p$id ($label)"; break; }
    if [[ "$sev" == "BLOCK" ]]; then blocks=$((blocks+n)); else warns=$((warns+n)); fi
    printf '%s\n' "$hits" | while IFS= read -r hit; do
      ln="${hit%%:*}"; txt="${hit#*:}"
      printf '%s:%s: %-5s p%-2s %-32s %s\n' "$file" "$ln" "$sev" "$id" "$label" \
        "$(printf '%s' "$txt" | sed 's/^[[:space:]]*//' | cut -c1-80)"
    done
  done <<< "$RULES"
  [[ -z "$failed" && $ran -eq $nrules ]] \
    || { echo "NOT RUN: ${failed:-$ran of $nrules rules ran} in $file"; status=2; continue; }

  if [[ $blocks -gt 0 ]]; then
    echo "$file: FAIL  $blocks blocking, $warns warnings"
    [[ $status -eq 2 ]] || status=1
  else
    echo "$file: pass  0 blocking, $warns warnings"
  fi
done
exit $status
