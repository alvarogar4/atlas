#!/usr/bin/env bash
# Checks the two shared blocks every Atlas skill carries.
#
#   scripts/check-brain-contract.sh [REPO_ROOT]     check; exit 0 ok, 1 problems found, 2 usage
#   scripts/check-brain-contract.sh --print brain   print the reference Brain block
#   scripts/check-brain-contract.sh --print project print the reference Project block
#
# Rules, for every plugins/*/skills/*/SKILL.md:
#   1. exactly one "**Brain level: project|lookup|none.**" line, placed before the Brain block
#   2. exactly one Brain block, identical in every skill
#   3. the level, and whether the skill carries the Project block, are the ones EXPECTED lists
#      for its plugin/skill; every copy of the Project block is identical
# And for the repo: every plugin/skill in EXPECTED exists, in that plugin; no skill name is used
# twice; nothing under plugins/ reads the whole config file (cat, source, "." or grep -v on a
# spelling of it that this script knows); nothing names the retired ATLAS_ACTIVE_PROJECT key.
# The reference copy is the one in plugins/atlas-core/skills/second-brain/SKILL.md.
# A new skill needs a line in EXPECTED: plugin/skill, its level, yes or no for the Project block.
set -uo pipefail

EXPECTED='atlas-core/second-brain lookup yes
atlas-core/driver lookup no
atlas-core/strategy project yes
atlas-writing/humanizer none no
atlas-writing/translator none no
atlas-marketing/brand project yes
atlas-marketing/editorial project yes
atlas-marketing/content project yes
atlas-marketing/content-review project yes
atlas-media/images project yes
atlas-media/diagrams project yes
atlas-media/video project yes
atlas-customers/calls lookup no
atlas-customers/customer-success lookup no
atlas-customers/sales lookup no'

B_BEGIN='<!-- BEGIN ATLAS BRAIN CONTRACT'
B_END='<!-- END ATLAS BRAIN CONTRACT -->'
P_BEGIN='<!-- BEGIN ATLAS PROJECT RESOLUTION'
P_END='<!-- END ATLAS PROJECT RESOLUTION -->'
REF_REL='plugins/atlas-core/skills/second-brain/SKILL.md'

block() {  # block FILE BEGIN END: the lines from BEGIN to END, markers included
  awk -v b="$2" -v e="$3" 'index($0,b)==1{on=1} on{print} index($0,e)==1{on=0}' "$1"
}
count() { grep -cF -- "$2" "$1" 2>/dev/null || true; }

mode=check; root=.
case "${1:-}" in
  --print) mode=print; what="${2:-}"; root="${3:-.}" ;;
  -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
  "") ;;
  -*) echo "usage: check-brain-contract.sh [REPO_ROOT] | --print brain|project" >&2; exit 2 ;;
  *) root="$1" ;;
esac
ref="$root/$REF_REL"
[ -f "$ref" ] || { echo "missing reference copy: $REF_REL" >&2; exit 2; }

if [ "$mode" = print ]; then
  case "$what" in
    brain) block "$ref" "$B_BEGIN" "$B_END" ;;
    project) block "$ref" "$P_BEGIN" "$P_END" ;;
    *) echo "usage: check-brain-contract.sh --print brain|project" >&2; exit 2 ;;
  esac
  exit 0
fi

ref_brain="$(block "$ref" "$B_BEGIN" "$B_END")"
ref_project="$(block "$ref" "$P_BEGIN" "$P_END")"
[ -n "$ref_brain" ] || { echo "$REF_REL: no Brain block" >&2; exit 1; }
[ -n "$ref_project" ] || { echo "$REF_REL: no Project block" >&2; exit 1; }

status=0; n=0; np=0; nl=0; nn=0; seen=' '; names=''
fail() { echo "FAIL $1"; status=1; }

for f in "$root"/plugins/*/skills/*/SKILL.md; do
  [ -f "$f" ] || continue
  n=$((n+1)); rel="${f#"$root"/}"; skill="$(basename "$(dirname "$f")")"
  key="$(printf '%s' "$rel" | cut -d/ -f2)/$skill"; seen="$seen$key "; names="$names$skill
"

  levels="$(grep -nE '^\*\*Brain level: (project|lookup|none)\.\*\*' "$f" || true)"
  nlev="$(printf '%s' "$levels" | grep -c . || true)"
  if [ "$nlev" != 1 ]; then fail "$rel: $nlev Brain level lines, expected 1"; continue; fi
  level="$(printf '%s' "$levels" | sed -E 's/^[0-9]+:\*\*Brain level: ([a-z]+).*/\1/')"
  level_line="${levels%%:*}"
  case "$level" in project) np=$((np+1)) ;; lookup) nl=$((nl+1)) ;; none) nn=$((nn+1)) ;; esac

  if [ "$(count "$f" "$B_BEGIN")" != 1 ] || [ "$(count "$f" "$B_END")" != 1 ]; then
    fail "$rel: expected exactly one Brain block"; continue
  fi
  begin_line="$(grep -nF -- "$B_BEGIN" "$f" | head -n 1 | cut -d: -f1)"
  [ "$level_line" -lt "$begin_line" ] || fail "$rel: the Brain level line must come before the Brain block"
  if [ "$(block "$f" "$B_BEGIN" "$B_END")" != "$ref_brain" ]; then
    fail "$rel: Brain block differs from $REF_REL"
    diff <(printf '%s\n' "$ref_brain") <(block "$f" "$B_BEGIN" "$B_END") | sed 's/^/    /' | head -n 12
  fi

  pb="$(count "$f" "$P_BEGIN")"; pe="$(count "$f" "$P_END")"
  if [ "$pb" != "$pe" ] || [ "$pb" -gt 1 ]; then fail "$rel: broken Project block markers"; continue; fi
  want="$(printf '%s\n' "$EXPECTED" | awk -v s="$key" '$1==s{print $2 " " $3}')"
  if [ -z "$want" ]; then
    fail "$rel: \"$key\" is not in EXPECTED (a new skill needs a line in this script; a listed one belongs in its own plugin)"
  else
    [ "$level" = "${want% *}" ] || fail "$rel: level $level, expected ${want% *}"
    if [ "${want#* }" = yes ] && [ "$pb" != 1 ]; then fail "$rel: needs the Project block"; fi
    if [ "${want#* }" = no ] && [ "$pb" != 0 ]; then fail "$rel: must not carry the Project block"; fi
  fi
  if [ "$pb" = 1 ] && [ "$(block "$f" "$P_BEGIN" "$P_END")" != "$ref_project" ]; then
    fail "$rel: Project block differs from $REF_REL"
    diff <(printf '%s\n' "$ref_project") <(block "$f" "$P_BEGIN" "$P_END") | sed 's/^/    /' | head -n 12
  fi
done

[ "$n" -gt 0 ] || { echo "no SKILL.md found under $root/plugins/*/skills/" >&2; exit 2; }

for name in $(printf '%s\n' "$EXPECTED" | awk '{print $1}'); do
  case "$seen" in *" $name "*) ;; *) fail "\"$name\" is in EXPECTED but plugins/${name%/*}/skills/${name#*/}/SKILL.md does not exist" ;; esac
done
dups="$(printf '%s\n' "$EXPECTED" | awk '{print $1}' | sort | uniq -d; printf '%s' "$names" | sort | uniq -d)"
[ -z "$dups" ] || fail "listed or present more than once (a skill name is used once across all plugins): $(printf '%s' "$dups" | tr '\n' ' ')"

cfg='(\$\{?(ATLAS_CONFIG|CONFIG|cfg)([^[:alnum:]_]|$)|config/atlas/\.env)'
whole="(^|[^[:alnum:]_.-])cat[[:space:]]+[^|;&]*${cfg}|(^|[;&|({[:space:]])(source|\\.)[[:space:]]+[^|;&[:space:]]*${cfg}|grep[[:space:]]+-[[:alnum:]]*v[[:alnum:]]*[[:space:]]+[^|;&]*${cfg}"
hits="$(grep -rnE -- "$whole" "$root/plugins" 2>/dev/null || true)"
[ -z "$hits" ] || { fail "the config file is read whole (read one key at a time):"; printf '%s\n' "$hits" | sed 's/^/    /'; }
hits="$(grep -rn 'ATLAS_ACTIVE_PROJECT' "$root/plugins" "$root/.env.example" 2>/dev/null || true)"
[ -z "$hits" ] || { fail "ATLAS_ACTIVE_PROJECT is retired:"; printf '%s\n' "$hits" | sed 's/^/    /'; }

if [ "$status" = 0 ]; then
  echo "brain contract ok: $n skills ($np project, $nl lookup, $nn none)"
fi
exit "$status"
