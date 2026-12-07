#!/bin/sh
# The session and tool-call log hook, for SessionStart, SessionEnd, UserPromptSubmit, PostToolUse,
# PostToolUseFailure, SubagentStart and SubagentStop, in Claude Code, Codex and Grok, and for
# SessionStart, PreInvocation, PostToolUse and Stop in Antigravity.
#
# Off unless the Atlas config has ATLAS_COMPOUND_LOG=1: off, it ends here and nothing else starts.
# On, Bun runs log/hook.ts, which appends one line about the event to
# <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl. No Bun: nothing is logged.
#
# It prints nothing and always exits 0. Antigravity's hooks.json passes `antigravity`: it reads a
# hook's output as a JSON object and gets `{}`, which allows the step and changes nothing (the
# plugin hooks no PreToolUse, where `{}` would deny the call).
exec 2>/dev/null
case "${1-}" in antigravity) trap 'printf "{}\n"' EXIT ;; esac
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
case "$cfg" in /*) ;; *) exit 0 ;; esac
# Antigravity runs the hook by the relative path in its hooks.json, from the plugin's folder.
case "$0" in /*) here=${0%/*} ;; */*) here=$PWD/${0%/*} ;; *) exit 0 ;; esac
[ -f "$cfg" ] && [ -r "$cfg" ] || exit 0

# ATLAS_COMPOUND_LOG with the shell alone, as hook.ts reads it again: `KEY=value` or `export KEY=value`,
# quotes dropped, the last line wins. This runs on every tool call.
on=
while read -r line || [ -n "$line" ]; do
  case "$line" in ATLAS_COMPOUND_LOG=*|"export ATLAS_COMPOUND_LOG="*) value=${line#*=} ;; *) continue ;; esac
  case "$value" in \"*\"|\'*\') value=${value#?}; value=${value%?} ;; esac
  on=$value
done < "$cfg"
[ "$on" = 1 ] || exit 0
cd / || exit 0

# Bun from the first absolute PATH folder that has it, else where its installer or Homebrew puts it (an
# app started from the macOS Dock has a short PATH). config.ts's bunPath() looks the same way.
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
unset BUN_OPTIONS  # Bun's flags come from this line only
BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 "$bun" --no-env-file --no-install "$here/log/hook.ts" "$cfg" >/dev/null
exit 0
