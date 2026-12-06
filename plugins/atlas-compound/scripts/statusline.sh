#!/bin/sh
# The status line for Claude Code: how full the context window is, and the session's short id.
# Antigravity's documentation says it sends the same fields, so it serves there too.
# Opt-in: the setup skill writes it into the agent's settings when the user asks. It reads the JSON
# the agent sends on stdin, prints one line, and writes nothing: no file, no network. It runs
# statusline.ts on Bun, found as log-hook.sh finds it, from /.
case "$0" in /*) here=${0%/*} ;; *) exit 0 ;; esac
cd / || exit 0
bun=
set -f; IFS=:
for dir in $PATH; do
  case "$dir" in /*) if [ -f "$dir/bun" ] && [ -x "$dir/bun" ]; then bun=$dir/bun; break; fi ;; esac
done
unset IFS; set +f
for dir in "$HOME/.bun/bin" /opt/homebrew/bin /usr/local/bin; do
  [ -n "$bun" ] && break
  if [ -f "$dir/bun" ] && [ -x "$dir/bun" ]; then bun=$dir/bun; fi
done
[ -n "$bun" ] || exit 0
unset BUN_OPTIONS
BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 exec "$bun" --no-env-file --no-install "$here/statusline.ts" 2>/dev/null
