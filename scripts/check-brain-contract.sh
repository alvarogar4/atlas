#!/usr/bin/env bash
# Checks how Atlas skills reach the brain rules.
#
#   scripts/check-brain-contract.sh [REPO_ROOT]     check; exit 0 ok, 1 problems found, 2 usage
#   scripts/check-brain-contract.sh --print brain   print the Brain rules (second-brain)
#   scripts/check-brain-contract.sh --print project print the Project rules (second-brain)
#   scripts/check-brain-contract.sh --print pointer print the reference pointer block
#
# The Brain and Project rules live once, in plugins/atlas-core/skills/second-brain/SKILL.md.
# Rules, for every plugins/*/skills/*/SKILL.md and every example plugin's plugins/*/examples/*/skills/*/SKILL.md:
#   1. exactly one "**Brain level: project|lookup|none.**" line, with the level EXPECTED lists
#   2. second-brain carries the Brain and Project rules, and no pointer
#   3. every other skill at level project or lookup carries exactly one pointer block, placed
#      after its level line and identical to the reference copy (plugins/atlas-core/skills/driver/SKILL.md),
#      and no Brain or Project rules of its own
#   4. a skill at level none carries no pointer and no rules: its level line says it needs no brain
# And for the repo: every plugin/skill in EXPECTED exists, in that plugin; no skill name is used
# twice; nothing under plugins/ reads the whole config file (cat, source, "." or grep -v on a
# spelling of it that this script knows); nothing names the retired ATLAS_ACTIVE_PROJECT key.
# A new skill needs a line in EXPECTED: plugin/skill and its level (plugin/examples/example/skill for
# an example plugin's skill). A writing skill that never reads or saves notes is level none.
set -uo pipefail

EXPECTED='atlas-core/second-brain lookup
atlas-core/driver lookup
atlas-core/strategy project
atlas-writing/humanizer none
atlas-writing/translator none
atlas-marketing/brand project
atlas-marketing/editorial project
atlas-marketing/content project
atlas-marketing/content-review project
atlas-media/images project
atlas-media/diagrams project
atlas-media/video project
atlas-customers/calls lookup
atlas-customers/customer-success lookup
atlas-customers/sales lookup
atlas-compound/setup none
atlas-compound/feedback none
atlas-compound/improve none
atlas-compound/status none
atlas-compound/evals none
atlas-compound/analytics none
atlas-compound/memory-review lookup
atlas-compound/examples/tide-desk/slack-water none
atlas-agents/agents none'

B_BEGIN='<!-- BEGIN ATLAS BRAIN CONTRACT'
B_END='<!-- END ATLAS BRAIN CONTRACT -->'
P_BEGIN='<!-- BEGIN ATLAS PROJECT RESOLUTION'
P_END='<!-- END ATLAS PROJECT RESOLUTION -->'
REF_REL='plugins/atlas-core/skills/second-brain/SKILL.md'
PTR_REL='plugins/atlas-core/skills/driver/SKILL.md'
T_BEGIN='<!-- BEGIN ATLAS BRAIN POINTER'
T_END='<!-- END ATLAS BRAIN POINTER -->'

block() {  # block FILE BEGIN END: the lines from BEGIN to END, markers included
  awk -v b="$2" -v e="$3" 'index($0,b)==1{on=1} on{print} index($0,e)==1{on=0}' "$1"
}
count() { grep -cF -- "$2" "$1" 2>/dev/null || true; }

mode=check; root=.
case "${1:-}" in
  --print) mode=print; what="${2:-}"; root="${3:-.}" ;;
  -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
  "") ;;
  -*) echo "usage: check-brain-contract.sh [REPO_ROOT] | --print brain|project|pointer" >&2; exit 2 ;;
  *) root="$1" ;;
esac
ref="$root/$REF_REL"
[ -f "$ref" ] || { echo "missing reference copy: $REF_REL" >&2; exit 2; }

if [ "$mode" = print ]; then
  case "$what" in
    brain) block "$ref" "$B_BEGIN" "$B_END" ;;
    project) block "$ref" "$P_BEGIN" "$P_END" ;;
    pointer) block "$root/$PTR_REL" "$T_BEGIN" "$T_END" ;;
    *) echo "usage: check-brain-contract.sh --print brain|project|pointer" >&2; exit 2 ;;
  esac
  exit 0
fi

ref_brain="$(block "$ref" "$B_BEGIN" "$B_END")"
ref_project="$(block "$ref" "$P_BEGIN" "$P_END")"
ref_ptr="$(block "$root/$PTR_REL" "$T_BEGIN" "$T_END")"
[ -n "$ref_brain" ] || { echo "$REF_REL: no Brain rules" >&2; exit 1; }
[ -n "$ref_project" ] || { echo "$REF_REL: no Project rules" >&2; exit 1; }
[ -n "$ref_ptr" ] || { echo "$PTR_REL: no pointer block" >&2; exit 1; }

status=0; n=0; np=0; nl=0; nn=0; seen=' '; names=''
fail() { echo "FAIL $1"; status=1; }

for f in "$root"/plugins/*/skills/*/SKILL.md "$root"/plugins/*/examples/*/skills/*/SKILL.md; do
  [ -f "$f" ] || continue
  n=$((n+1)); rel="${f#"$root"/}"; skill="$(basename "$(dirname "$f")")"
  key="${rel#plugins/}"; key="${key%/SKILL.md}"; key="${key%%/skills/*}/${key##*/skills/}"; seen="$seen$key "; names="$names$skill
"

  levels="$(grep -nE '^\*\*Brain level: (project|lookup|none)\.\*\*' "$f" || true)"
  nlev="$(printf '%s' "$levels" | grep -c . || true)"
  if [ "$nlev" != 1 ]; then fail "$rel: $nlev Brain level lines, expected 1"; continue; fi
  level="$(printf '%s' "$levels" | sed -E 's/^[0-9]+:\*\*Brain level: ([a-z]+).*/\1/')"
  level_line="${levels%%:*}"
  case "$level" in project) np=$((np+1)) ;; lookup) nl=$((nl+1)) ;; none) nn=$((nn+1)) ;; esac

  want="$(printf '%s\n' "$EXPECTED" | awk -v s="$key" '$1==s{print $2}')"
  if [ -z "$want" ]; then
    fail "$rel: \"$key\" is not in EXPECTED (a new skill needs a line in this script; a listed one belongs in its own plugin)"
  else
    [ "$level" = "$want" ] || fail "$rel: level $level, expected $want"
  fi

  nb="$(count "$f" "$B_BEGIN")"; npj="$(count "$f" "$P_BEGIN")"; nt="$(count "$f" "$T_BEGIN")"; nte="$(count "$f" "$T_END")"
  if [ "$rel" = "$REF_REL" ]; then
    [ "$nb" = 1 ] && [ "$npj" = 1 ] || fail "$rel: must carry the Brain and Project rules once each"
    [ "$nt" = 0 ] || fail "$rel: must not carry the pointer"
    continue
  fi
  [ "$nb" = 0 ] && [ "$npj" = 0 ] || fail "$rel: carries Brain or Project rules; they live only in $REF_REL"
  if [ "$level" = none ]; then
    [ "$nt" = 0 ] || fail "$rel: level none carries no pointer"
    continue
  fi
  if [ "$nt" != 1 ] || [ "$nte" != 1 ]; then fail "$rel: expected exactly one pointer block"; continue; fi
  ptr_line="$(grep -nF -- "$T_BEGIN" "$f" | head -n 1 | cut -d: -f1)"
  [ "$level_line" -lt "$ptr_line" ] || fail "$rel: the Brain level line must come before the pointer"
  if [ "$(block "$f" "$T_BEGIN" "$T_END")" != "$ref_ptr" ]; then
    fail "$rel: pointer differs from $PTR_REL"
    diff <(printf '%s\n' "$ref_ptr") <(block "$f" "$T_BEGIN" "$T_END") | sed 's/^/    /' | head -n 12
  fi
done

[ "$n" -gt 0 ] || { echo "no SKILL.md found under $root/plugins/*/skills/" >&2; exit 2; }

for name in $(printf '%s\n' "$EXPECTED" | awk '{print $1}'); do
  case "$seen" in *" $name "*) ;; *) fail "\"$name\" is in EXPECTED but plugins/${name%/*}/skills/${name##*/}/SKILL.md does not exist" ;; esac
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
  echo "brain contract ok: $n skills ($np project, $nl lookup, $nn none); rules only in second-brain"
fi
exit "$status"
