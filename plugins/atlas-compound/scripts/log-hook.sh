#!/bin/sh
# The session and tool-call log hook, for SessionStart, SessionEnd, UserPromptSubmit, PostToolUse,
# PostToolUseFailure, SubagentStart and SubagentStop, in Claude Code, Codex and Grok, and for
# SessionStart, PreInvocation, PostToolUse and Stop in Antigravity.
#
# Off unless the Atlas config has ATLAS_COMPOUND_LOG=1. Off means this script ends right here:
# Python never starts and nothing is written. On, the event goes to the native build of the hook
# when setup made one, else to log_hook.py on the Python 3.13 interpreter setup recorded
# (ATLAS_COMPOUND_PYTHON). Either appends one line about it to
# <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl: what happened, never what was said (no
# prompt, no tool output, no file content, no environment value). Nothing leaves this computer.
#
# It prints nothing (Grok shows a PostToolUse hook's output to the model; Claude Code and Codex
# add a SessionStart or UserPromptSubmit hook's output to the conversation) and always exits 0.
# The one exception is Antigravity, whose hooks.json passes `antigravity`: it reads a hook's
# output as a JSON object, and gets `{}`, the answer its docs give for a hook with nothing to say
# (it allows a Stop and changes no step). Antigravity also reads a PreToolUse hook's output as a
# decision, where `{}` denies the call: the plugin's hooks.json hooks no PreToolUse.

# The hook runs in whatever folder the agent is working in. Nothing here may depend on that
# folder: the config and this script's other half are reached by absolute path only. The keys are
# read from the config file, never from the environment. Nothing it does may print a word.
exec 2>/dev/null
case "${1-}" in antigravity) trap 'printf "{}\n"' EXIT ;; esac
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
case "$cfg" in /*) ;; *) exit 0 ;; esac
# Antigravity runs a plugin's hook by the relative path in its hooks.json (./scripts/log-hook.sh),
# from the folder that holds that file, and sets no variable that names the plugin: a path with a
# slash is taken from the folder the hook starts in. A bare name says nothing about where it is.
case "$0" in /*) here=${0%/*} ;; */*) here=$PWD/${0%/*} ;; *) exit 0 ;; esac
[ -f "$cfg" ] && [ -r "$cfg" ] || exit 0

# The values of ATLAS_COMPOUND_LOG and ATLAS_COMPOUND_PYTHON as compound_config.py reads them:
# `export` and spaces around the name are allowed, quotes around the value are dropped, and the
# last line that sets a key wins, so a later empty value switches the log off. Done with the shell
# alone: this runs on every tool call, and starting no other program keeps it at a few
# milliseconds. log_hook.py asks compound_config.py again before it writes, so this loop alone
# never turns the log on.
on= py=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in *ATLAS_COMPOUND_*) ;; *) continue ;; esac
  case "$line" in
    [A-Za-z#[:space:]]*) ;;
    *) mark=$(printf '\357\273\277')  # the byte-order marks an editor may put first: every one, as compound_config drops them
       while case "$line" in "$mark"*) true ;; *) false ;; esac; do line=${line#"$mark"}; done ;;
  esac
  line=${line#"${line%%[![:space:]]*}"}
  case "$line" in export[[:space:]]*) line=${line#export}; line=${line#"${line%%[![:space:]]*}"} ;; esac
  case "$line" in
    ATLAS_COMPOUND_LOG*) key=log; line=${line#ATLAS_COMPOUND_LOG} ;;
    ATLAS_COMPOUND_PYTHON*) key=py; line=${line#ATLAS_COMPOUND_PYTHON} ;;
    *) continue ;;
  esac
  line=${line#"${line%%[![:space:]]*}"}
  case "$line" in =*) value=${line#=} ;; *) continue ;; esac
  value=${value#"${value%%[![:space:]]*}"}; value=${value%"${value##*[![:space:]]}"}
  case "$value" in \"*\") value=${value#\"}; value=${value%\"} ;; \'*\') value=${value#\'}; value=${value%\'} ;; esac
  case $key in log) on=$value ;; *) py=$value ;; esac
done < "$cfg"
[ "$on" = 1 ] || exit 0

# The native build of the same hook, when setup built one for this plugin version
# (scripts/build-hook.sh puts it in the cache folder, one per version). It takes the event when
# it was built from this folder's own sources; otherwise, or when the config needs something only
# Python can look up, it exits 3 before it reads a byte. Any status but 0 goes on to Python: an
# event the native hook did not read is still there for Python, and one it read and then failed
# on is not (Python finds nothing to read and logs nothing), so no event is logged twice.
plugin=${here%/*}
version=
manifest="$plugin/.claude-plugin/plugin.json"
if [ -f "$manifest" ]; then  # a regular file only: a named pipe there would make the read wait
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *'"version"'*:*) version=${line#*'"version"'}; version=${version#*\"}; version=${version%%\"*}; break ;; esac
  done < "$manifest"
fi
case "$version" in ''|*[!0-9A-Za-z.+-]*) version= ;; esac
cache=${XDG_CACHE_HOME:-}
case "$cache" in /*) ;; *) cache="$HOME/.cache" ;; esac
native="$cache/atlas/compound/hook/$version/atlas-log-hook"
cd / || exit 0
if [ -n "$version" ] && [ -f "$native" ] && [ -x "$native" ]; then
  "$native" "$cfg" "$plugin" >/dev/null && exit 0
fi

# The Python half: the interpreter setup recorded, by its absolute path, never a `python` or a
# `uv` from the PATH the agent passes on (an activated environment's would get the whole event,
# prompt text included). It starts from /, with -I (no folder on its path, no PYTHON* variable,
# no user site) and -S (no site, so no .pth file); log_hook.py needs the standard library only,
# and logs nothing on a Python other than 3.13. No interpreter recorded: nothing is logged, and
# setup's check after `log on` says so.
case "$py" in /*) ;; *) exit 0 ;; esac
[ -f "$py" ] && [ -x "$py" ] || exit 0
"$py" -I -S "$here/log_hook.py" "$cfg" >/dev/null
exit 0
