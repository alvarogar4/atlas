#!/usr/bin/env bash
# translator check: verify the skill itself is internally consistent.
#
#   ./tools/check.sh --self-check
#
# - Every pattern 1 to 22 has exactly one "### N. Name" section, with a body, across the three
#   pattern files, and no other file of the skill defines one.
# - Every pattern has exactly one row in the SKILL.md checklist table.
# - Every locale file in reference/locales/ (except TEMPLATE.md) has the template's "## " headings,
#   in the same order.
# - Every pattern a locale file cites ("#### N. Name") exists, with that exact name.
# Fenced code is ignored and CRLF line ends are tolerated.
# Exit 0 = consistent, 1 = problems found, 2 = NOT RUN (a file or a command failed).
set -uo pipefail

SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)" || { echo "NOT RUN: cannot find the skill folder"; exit 2; }
REF="$SKILL_DIR/reference"
PATTERN_FILES=("$REF/phrases.md" "$REF/structures.md" "$REF/style.md")
TEMPLATE="$REF/locales/TEMPLATE.md"
N=22

[[ "${1:-}" == "--self-check" ]] || { echo "NOT RUN: usage: check.sh --self-check"; exit 2; }

# Print a file with CR removed and fenced code blanked (``` or ~~~, closed by the same character
# at least as long), keeping line numbers.
clean() {
  awk '
    { sub(/\r$/, "") }
    !fence && match($0, /^ {0,3}(```+|~~~+)/) {
      f = substr($0, RSTART, RLENGTH); sub(/^ +/, "", f); fence = f; print ""; next
    }
    fence {
      line = $0; sub(/^ +/, "", line)
      c = substr(fence, 1, 1); n = length(fence)
      if (substr(line, 1, 1) == c) {
        run = line; gsub("[^" c "].*$", "", run)
        rest = substr(line, length(run) + 1)
        if (length(run) >= n && rest ~ /^[ \t]*$/) fence = ""
      }
      print ""; next
    }
    { print }
  ' "$1"
}

fail() { echo "NOT RUN: $1"; exit 2; }

for f in "$SKILL_DIR/SKILL.md" "${PATTERN_FILES[@]}" "$TEMPLATE"; do
  [[ -r "$f" ]] || fail "cannot read $f"
done

status=0
problem() { echo "$1"; status=1; }

# --- pattern sections: number, name, and whether a body follows, per pattern file
declare -a COUNT NAME
for ((n = 1; n <= N; n++)); do COUNT[$n]=0; NAME[$n]=""; done
for f in "${PATTERN_FILES[@]}"; do
  body="$(clean "$f")" || fail "cannot read $f"
  sections="$(printf '%s\n' "$body" | awk '
    function flush() { if (num != "") print num "\t" (has ? "body" : "empty") "\t" name }
    /^### [0-9]+\. / { flush(); num = $2; sub(/\.$/, "", num); name = $0; sub(/^### [0-9]+\. /, "", name); has = 0; next }
    /^#/ { flush(); num = ""; next }
    num != "" && $0 !~ /^[ \t]*$/ && $0 !~ /^---+[ \t]*$/ { has = 1 }
    END { flush() }
  ')" || fail "awk failed on $f"
  while IFS=$'\t' read -r num kind name; do
    [[ -z "$num" ]] && continue
    num=$((10#$num))
    if (( num < 1 || num > N )); then problem "$(basename "$f"): pattern $num is out of range 1 to $N"; continue; fi
    [[ "$kind" == "body" ]] || problem "$(basename "$f"): pattern $num has a heading but no body"
    COUNT[$num]=$(( ${COUNT[$num]} + 1 ))
    NAME[$num]="$name"
  done <<< "$sections"
done
for ((n = 1; n <= N; n++)); do
  [[ "${COUNT[$n]}" == "1" ]] || problem "pattern $n: ${COUNT[$n]} sections in the pattern files, expected 1"
done

# --- no canonical definitions anywhere else in the skill
mdfiles="$(find "$SKILL_DIR" -name '*.md' -type f)" || fail "cannot list the skill's files"
while IFS= read -r f; do
  case "$f" in "${PATTERN_FILES[0]}"|"${PATTERN_FILES[1]}"|"${PATTERN_FILES[2]}") continue ;; esac
  body="$(clean "$f")" || fail "cannot read $f"
  hits="$(printf '%s\n' "$body" | grep -nE '^### [0-9]+\. ')"
  rc=$?; (( rc <= 1 )) || fail "grep failed on $f"
  [[ -z "$hits" ]] || problem "${f#"$SKILL_DIR"/}: defines patterns outside the pattern files: $(printf '%s' "$hits" | tr '\n' ' ')"
done <<< "$mdfiles"

# --- checklist rows, only inside the table under "## Zero-tolerance checklist"
body="$(clean "$SKILL_DIR/SKILL.md")" || fail "cannot read SKILL.md"
rows="$(printf '%s\n' "$body" | awk '
  /^## / { inlist = ($0 ~ /^## Zero-tolerance checklist[ \t]*$/); next }
  inlist && /^\| *[0-9]+ *\|/ { n = $0; sub(/^\| */, "", n); sub(/ *\|.*/, "", n); print n }
')" || fail "awk failed on SKILL.md"
for ((n = 1; n <= N; n++)); do
  c=$(printf '%s\n' "$rows" | grep -cx "$n"); rc=$?; (( rc <= 1 )) || fail "grep failed on the checklist"
  [[ "$c" == "1" ]] || problem "pattern $n: $c checklist rows in SKILL.md, expected 1"
done
while IFS= read -r r; do
  [[ -z "$r" ]] && continue
  r=$((10#$r))
  (( r >= 1 && r <= N )) || problem "SKILL.md checklist has a row for pattern $r, out of range 1 to $N"
done <<< "$rows"

# --- locale files
tbody="$(clean "$TEMPLATE")" || fail "cannot read TEMPLATE.md"
theads="$(printf '%s\n' "$tbody" | grep -E '^## ')"; rc=$?; (( rc == 0 )) || fail "TEMPLATE.md has no ## headings"
nloc=0
for f in "$REF"/locales/*.md; do
  [[ -e "$f" ]] || break
  [[ "$f" == "$TEMPLATE" ]] && continue
  nloc=$((nloc + 1))
  [[ -r "$f" ]] || fail "cannot read $f"
  lbody="$(clean "$f")" || fail "cannot read $f"
  heads="$(printf '%s\n' "$lbody" | grep -E '^## ')"; rc=$?; (( rc <= 1 )) || fail "grep failed on $f"
  [[ "$heads" == "$theads" ]] || problem "locales/$(basename "$f"): its ## headings differ from TEMPLATE.md (same headings, same order)"
  cites="$(printf '%s\n' "$lbody" | grep -E '^#### [0-9]+\. ')"; rc=$?; (( rc <= 1 )) || fail "grep failed on $f"
  while IFS= read -r c; do
    [[ -z "$c" ]] && continue
    num="${c#\#### }"; num="${num%%.*}"; num=$((10#$num)); name="${c#\#### *. }"
    if (( num < 1 || num > N )) || [[ "${COUNT[$num]}" != "1" ]]; then
      problem "locales/$(basename "$f"): cites pattern $num, which does not exist"
    elif [[ "$name" != "${NAME[$num]}" ]]; then
      problem "locales/$(basename "$f"): cites pattern $num as \"$name\", the pattern files call it \"${NAME[$num]}\""
    fi
  done <<< "$cites"
done

[[ $status -eq 0 ]] && echo "self-check ok: $N patterns, one section and one checklist row each; $nloc locale files follow the template and cite known patterns"
exit $status
