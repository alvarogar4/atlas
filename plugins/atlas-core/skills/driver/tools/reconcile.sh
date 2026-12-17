#!/bin/sh
# The git and GitHub side of the day plan's notes check (agents/reconciler.md). The agent decides
# what drifted; everything that reaches the remote happens here, the same way on every run.
#
#   reconcile.sh repos <brain>   One line per notes repository: <root> TAB <owner/name> TAB own|shared.
#                                A repository it leaves out: skipped TAB <path> TAB <reason>.
#   reconcile.sh open <root>     A temporary worktree of the remote's default branch, or the open proposal.
#   reconcile.sh publish <dir>   Commit, push a new branch, open the pull request, clean up.
#   reconcile.sh close <dir>     Clean up without publishing.
#
# It pushes only a new atlas/reconcile-* branch, never with force, and leaves the checkout at <root>,
# its branch and its index as they are. Needs git and gh. Tests: bun test, in this folder.
set -eu

PREFIX="atlas/reconcile-"
TAB=$(printf '\t')
TITLE="Reconcile notes with their sources ($(date +%Y-%m-%d))"

die() { printf '%s\n' "$*" >&2; exit 1; }
real() { (cd "$1" 2>/dev/null && pwd -P); }

# owner/name of the origin remote when it is on GitHub: the URL as configured, then as git rewrites it.
slug() {
  for url in "$(git -C "$1" config --get remote.origin.url 2>/dev/null || :)" "$(git -C "$1" remote get-url origin 2>/dev/null || :)"; do
    found=$(printf '%s\n' "$url" | sed -E 's#/$##; s#\.git$##' |
      sed -nE 's#^(https://([^@/]+@)?github\.com/|ssh://git@github\.com/|git@github\.com:)([^/]+/[^/]+)$#\3#p')
    if [ -n "$found" ]; then printf '%s\n' "$found"; return 0; fi
  done
  return 1
}

# own: GitHub says the repository is private, belongs to a person and has one collaborator. Otherwise,
# and whenever GitHub does not answer, shared.
audience() {
  seen=$(gh repo view "$1" --json visibility,isInOrganization --jq '"\(.visibility) \(.isInOrganization)"' 2>/dev/null) || seen=""
  people=$(gh api "repos/$1/collaborators?per_page=2" --jq length 2>/dev/null) || people=""
  if [ "$seen" = "PRIVATE false" ] && [ "$people" = "1" ]; then echo own; else echo shared; fi
}

# The URL of an open pull request from a reconcile branch, whoever opened it.
proposal() {
  listed=$(gh pr list -R "$1" --state open --limit 1000 --json headRefName,url --jq '.[] | "\(.headRefName)\t\(.url)"') ||
    die "gh cannot list the pull requests of $1"
  printf '%s\n' "$listed" | awk -F "$TAB" -v p="$PREFIX" 'index($1, p) == 1 { print $2; exit }'
}

cmd_repos() {
  brain=$(real "$1") || die "No folder at $1"
  known=""
  for folder in "$brain" "$brain"/projects/*/; do
    [ -d "$folder" ] || continue
    path=$(real "$folder")
    [ "$(git -C "$path" rev-parse --show-toplevel 2>/dev/null || :)" = "$path" ] || continue
    case "$path" in "$brain" | "$brain"/*) ;; *) printf 'skipped\t%s\ta link to a folder outside the brain\n' "${folder%/}"; continue ;; esac
    if ! repo=$(slug "$path"); then printf 'skipped\t%s\tno origin remote on GitHub\n' "$path"; continue; fi
    case "$known" in *" $repo "*) printf 'skipped\t%s\ta second copy of %s\n' "$path" "$repo"; continue ;; esac
    known="$known $repo "
    printf '%s\t%s\t%s\n' "$path" "$repo" "$(audience "$repo")"
  done
}

cmd_open() {
  root=$(real "$1") || die "No folder at $1"
  [ "$(git -C "$root" rev-parse --show-toplevel 2>/dev/null || :)" = "$root" ] || die "$root is not the root of a git repository"
  repo=$(slug "$root") || die "The origin remote of $root is not on GitHub"
  head=$(git -C "$root" ls-remote --symref origin HEAD) || die "Cannot reach the remote of $root"
  default=$(printf '%s\n' "$head" | sed -nE 's#^ref: refs/heads/([^[:space:]]+)[[:space:]]+HEAD$#\1#p')
  sha=$(printf '%s\n' "$head" | sed -nE 's#^([0-9a-f]{40,})[[:space:]]+HEAD$#\1#p')
  [ -n "$default" ] && [ -n "$sha" ] || die "The remote of $root names no default branch"

  pending=$(proposal "$repo")
  if [ -n "$pending" ]; then printf 'open\t%s\n' "$pending"; return 0; fi
  declined=$(gh pr list -R "$repo" --state closed --search "is:unmerged" --limit 100 --json headRefName,closedAt,files \
    --jq '.[] | . as $p | .files[] | "\($p.headRefName)\t\($p.closedAt)\t\(.path)"') || die "gh cannot list the closed pull requests of $repo"

  # The first free branch name of the day.
  taken=$(git -C "$root" ls-remote --heads origin "refs/heads/$PREFIX*" | cut -f 2) || die "Cannot reach the remote of $root"
  branch="$PREFIX$(date +%Y-%m-%d)"; base=$branch; n=1
  while printf '%s\n' "$taken" | grep -qxF "refs/heads/$branch"; do n=$((n + 1)); branch="$base-$n"; done

  git -C "$root" fetch -q --no-write-fetch-head origin "refs/heads/$default" || die "Cannot fetch $default from the remote of $root"
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/atlas-reconcile.XXXXXX")
  if ! git -C "$root" worktree add -q --detach "$tmp/w" "$sha"; then rm -rf "$tmp"; die "Cannot make a worktree of $root"; fi
  printf '%s\n' "$root" "$repo" "$default" "$branch" "$(audience "$repo")" > "$tmp/state"

  printf 'worktree\t%s\ntext\t%s\n' "$tmp/w" "$tmp/body.md"
  # Files deleted or renamed in the last 30 days, a merge counted as one change: links to them may be broken.
  git -C "$tmp/w" log --first-parent -m --since="30 days ago" --diff-filter=DR --name-status --format= | sed -e '/^$/d' -e 's/^/removed	/'
  # Files of a proposal closed without a merge in the last 30 days.
  cut=$(date -u -v-30d +%Y-%m-%d 2>/dev/null || date -u -d '30 days ago' +%Y-%m-%d)
  printf '%s\n' "$declined" | awk -F "$TAB" -v p="$PREFIX" -v c="$cut" 'index($1, p) == 1 && substr($2, 1, 10) >= c { print "declined\t" $3 "\t" substr($2, 1, 10) }' | sort -u
}

# The state `open` wrote, for a folder that is one of its own.
load() {
  tmp=${1%/}
  case "$(basename "$tmp")" in atlas-reconcile.*) ;; *) die "$1 is not a folder that open made" ;; esac
  [ -f "$tmp/state" ] || die "$1 is not a folder that open made"
  { IFS= read -r root; IFS= read -r repo; IFS= read -r default; IFS= read -r branch; IFS= read -r audience; } < "$tmp/state"
  case "$branch" in "$default") die "Refusing to push to the default branch" ;; "$PREFIX"*) ;; *) die "Refusing to push to $branch" ;; esac
}

cleanup() {
  if git -C "$root" worktree remove --force "$tmp/w" 2>/dev/null; then rm -rf "$tmp"
  else printf 'The temporary worktree %s is still there: remove it with git worktree remove --force\n' "$tmp/w" >&2; fi
}

# Text that notifies someone or marks another record when it lands in a pull request.
banned() {
  grep -nE '(^|[^[:alnum:]/&])#[0-9]+|[[:alnum:]_.-]+/[[:alnum:]_.-]+#[0-9]+|(^|[^[:alnum:]_.-])@[[:alnum:]]|https?://[^[:space:])]*/(issues|pull|pulls|discussions)/[0-9]+' "$1" || :
  grep -niE '(^|[^[:alpha:]])(clos(e[sd]?|ing)|fix(e[sd]|ing)?|resolv(e[sd]?|ing)|complet(e[sd]?|ing)|refs?|references|part of|related to|contributes to|towards?)[: ]+[[:alpha:]][[:alnum:]]*-[0-9]+' "$1" || :
}

cmd_publish() {
  load "$1"
  if [ -z "$(git -C "$tmp/w" status --porcelain)" ]; then cleanup; printf 'none\tnothing drifted\n'; return 0; fi
  [ -s "$tmp/body.md" ] || { printf 'Write the pull request text to %s, then publish again\n' "$tmp/body.md" >&2; exit 2; }
  marks=$(banned "$tmp/body.md")
  if [ -n "$marks" ]; then
    printf 'These lines of the pull request text notify someone or mark another record. Name it in plain words, then publish again:\n%s\n' "$marks" >&2
    exit 2
  fi

  trap cleanup EXIT
  pending=$(proposal "$repo")
  if [ -n "$pending" ]; then printf 'none\tanother proposal was opened meanwhile: %s\n' "$pending"; return 0; fi
  git -C "$tmp/w" add -A
  git -C "$tmp/w" commit -q -m "$TITLE" || { printf 'none\tthe commit failed\n'; exit 1; }
  git -C "$tmp/w" push -q origin "HEAD:refs/heads/$branch" || { printf 'none\tthe push of %s was rejected\n' "$branch"; exit 1; }

  state=ready; [ "$audience" = own ] || state=draft
  create() { (cd "$tmp/w" && gh pr create -R "$repo" --head "$branch" --base "$default" --title "$TITLE" --body-file "$tmp/body.md" "$@" 2> "$tmp/err"); }
  if [ "$state" = draft ] && ! url=$(create --draft); then
    grep -qi draft "$tmp/err" || { printf 'none\tthe branch %s is pushed, but no pull request: %s\n' "$branch" "$(tr '\n' ' ' < "$tmp/err")"; exit 1; }
    state="ready, this repository has no draft pull requests"
  fi
  if [ "$state" != draft ] && ! url=$(create); then
    printf 'none\tthe branch %s is pushed, but no pull request: %s\n' "$branch" "$(tr '\n' ' ' < "$tmp/err")"; exit 1
  fi
  printf 'opened\t%s\t%s\n' "$(printf '%s\n' "$url" | tail -n 1)" "$state"
}

cmd_close() { load "$1"; cleanup; }

case "${1:-}:$#" in
  repos:2) cmd_repos "$2" ;;
  open:2) cmd_open "$2" ;;
  publish:2) cmd_publish "$2" ;;
  close:2) cmd_close "$2" ;;
  *) die "usage: reconcile.sh repos <brain> | open <root> | publish <dir> | close <dir>" ;;
esac
