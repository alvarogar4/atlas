#!/usr/bin/env bash
# translator check: verify the skill itself is internally consistent.
#
#   ./tools/check.sh --self-check
#
# Every pattern 1 to 18 has exactly one "### N. " section across the pattern files and exactly one
# row in the SKILL.md checklist, no pattern file defines a number outside 1 to 18, and every pattern
# number that a language-pair file (reference/en-es.md) uses exists. Exit 0 ok, 1 problems found,
# 2 not run.
set -uo pipefail

SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PATTERN_FILES=("$SKILL_DIR/reference/phrases.md" "$SKILL_DIR/reference/structures.md" "$SKILL_DIR/reference/style.md")
PAIR_FILES=("$SKILL_DIR/reference/en-es.md")
N=18

[[ "${1:-}" == "--self-check" ]] || { echo "NOT RUN: usage: check.sh --self-check"; exit 2; }
for f in "$SKILL_DIR/SKILL.md" "${PATTERN_FILES[@]}" "${PAIR_FILES[@]}"; do
  [[ -r "$f" ]] || { echo "NOT RUN: cannot read $f"; exit 2; }
done

status=0
for n in $(seq 1 $N); do
  hits=$(cat "${PATTERN_FILES[@]}" | grep -c "^### $n\. ")
  row=$(grep -cE "^\| $n +\|" "$SKILL_DIR/SKILL.md")
  [[ "$hits" == "1" ]] || { echo "pattern $n: $hits sections in the pattern files, expected 1"; status=1; }
  [[ "$row" == "1" ]] || { echo "pattern $n: $row checklist rows in SKILL.md, expected 1"; status=1; }
done
bad=$(cat "${PATTERN_FILES[@]}" | grep -oE "^### [0-9]+\. " | grep -oE "[0-9]+" | sort -n | uniq | awk -v n=$N '$1<1||$1>n')
[[ -z "$bad" ]] || { echo "pattern files define out-of-range patterns: $bad"; status=1; }
for f in "${PAIR_FILES[@]}"; do
  bad=$(grep -oE "^### [0-9]+\. " "$f" | grep -oE "[0-9]+" | sort -n | uniq | awk -v n=$N '$1<1||$1>n')
  [[ -z "$bad" ]] || { echo "$(basename "$f") uses patterns that do not exist: $bad"; status=1; }
done
[[ $status -eq 0 ]] && echo "self-check ok: $N patterns, one section and one checklist row each; pair files use known patterns"
exit $status
