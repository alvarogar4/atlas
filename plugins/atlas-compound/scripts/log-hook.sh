#!/bin/sh
# The session and tool-call log hook, for SessionStart, SessionEnd, UserPromptSubmit, PostToolUse,
# PostToolUseFailure, SubagentStart and SubagentStop, in Claude Code, Codex and Grok, and for
# SessionStart, PreInvocation, PostToolUse and Stop in Antigravity.
#
# Off unless the Atlas config has ATLAS_COMPOUND_LOG=1. Off means this script ends right here:
# Python never starts and nothing is written. On, the event goes to log_hook.py, which appends
# one line about it to <data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl: what happened, never
# what was said (no prompt, no tool output, no file content, no environment value).
# Nothing leaves this computer.
#
# It prints nothing (Grok shows a PostToolUse hook's output to the model; Claude Code and Codex
# add a SessionStart or UserPromptSubmit hook's output to the conversation) and always exits 0.
# Antigravity reads a PreToolUse hook's output as a decision, and an empty object `{}` denies the
# call: the plugin's hooks.json hooks no PreToolUse, and a logging hook prints nothing.

# The hook runs in whatever folder the agent is working in. Nothing here may depend on that
# folder: the config and this script's other half are reached by absolute path only. The key is
# read from the config file, never from the environment. Nothing it does may print a word.
exec 2>/dev/null
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
case "$cfg" in /*) ;; *) exit 0 ;; esac
# Antigravity runs a plugin's hook by the relative path in its hooks.json (./scripts/log-hook.sh),
# from the folder that holds that file, and sets no variable that names the plugin: a path with a
# slash is taken from the folder the hook starts in. A bare name says nothing about where it is.
case "$0" in /*) here=${0%/*} ;; */*) here=$PWD/${0%/*} ;; *) exit 0 ;; esac
[ -f "$cfg" ] && [ -r "$cfg" ] || exit 0

# The value of ATLAS_COMPOUND_LOG as compound_config.py reads it: `export` and spaces around the
# name are allowed, quotes around the value are dropped, and the last line that sets the key
# wins, so a later empty value switches the log off. Done with the shell alone: this runs on
# every tool call, and starting no other program keeps it at a few milliseconds. log_hook.py
# asks compound_config.py again before it writes, so this loop alone never turns the log on.
on=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in *ATLAS_COMPOUND_LOG*) ;; *) continue ;; esac
  case "$line" in
    [A-Za-z#[:space:]]*) ;;
    *) mark=$(printf '\357\273\277')  # the byte-order marks an editor may put first: every one, as compound_config drops them
       while case "$line" in "$mark"*) true ;; *) false ;; esac; do line=${line#"$mark"}; done ;;
  esac
  line=${line#"${line%%[![:space:]]*}"}
  case "$line" in export[[:space:]]*) line=${line#export}; line=${line#"${line%%[![:space:]]*}"} ;; esac
  case "$line" in ATLAS_COMPOUND_LOG*) line=${line#ATLAS_COMPOUND_LOG} ;; *) continue ;; esac
  line=${line#"${line%%[![:space:]]*}"}
  case "$line" in =*) value=${line#=} ;; *) continue ;; esac
  value=${value#"${value%%[![:space:]]*}"}; value=${value%"${value##*[![:space:]]}"}
  case "$value" in \"*\") value=${value#\"}; value=${value%\"} ;; \'*\') value=${value#\'}; value=${value%\'} ;; esac
  on=$value
done < "$cfg"
[ "$on" = 1 ] || exit 0

# The native build of the same hook, when setup built one for this plugin version
# (scripts/build-hook.sh puts it in the cache folder, one per version). It takes the event when
# it was built from this folder's own sources; otherwise, or when the config needs something only
# Python can look up, it exits 3 before it reads a byte, and the event goes to Python below. Any
# other status ends here, so no event is logged twice.
plugin=${here%/*}
version=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in *'"version"'*:*) version=${line#*'"version"'}; version=${version#*\"}; version=${version%%\"*}; break ;; esac
done < "$plugin/.claude-plugin/plugin.json"
case "$version" in ''|*[!0-9A-Za-z.+-]*) version= ;; esac
cache=${XDG_CACHE_HOME:-}
case "$cache" in /*) ;; *) cache="$HOME/.cache" ;; esac
native="$cache/atlas/compound/hook/$version/atlas-log-hook"
if [ -n "$version" ] && [ -f "$native" ] && [ -x "$native" ]; then
  cd / || exit 0
  "$native" "$cfg" "$plugin" >/dev/null
  case $? in 3|126|127) ;; *) exit 0 ;; esac
fi

# The rest needs a JSON parser. It runs on every tool call, in whatever checkout the agent works
# in, so nothing of that checkout may run with it: uv starts from /, with no virtual environment
# named, so it never picks the checkout's .venv; Python starts with -I (no folder, no user
# setting) and -S (no site, so no .pth file of whatever interpreter uv found; log_hook.py needs the
# standard library only). uv may not fetch an interpreter or anything else for this (--offline):
# on a machine with no Python that uv can find, nothing is logged. No interpreter or uv config the
# agent's environment names either (--no-config, and the UV_* settings that pick the interpreter):
# that interpreter would get the whole event, prompt text included.
uv=$(command -v uv) || exit 0
cd / || exit 0
unset VIRTUAL_ENV CONDA_PREFIX UV_PYTHON UV_PYTHON_PREFERENCE UV_PYTHON_INSTALL_DIR UV_PYTHON_SEARCH_PATH UV_MANAGED_PYTHON \
  UV_NO_MANAGED_PYTHON UV_CONFIG_FILE UV_ENV_FILE UV_WORKING_DIR UV_WORKING_DIRECTORY
UV_PYTHON_DOWNLOADS=never "$uv" run --offline --no-project --no-config --quiet python -I -S "$here/log_hook.py" "$cfg" >/dev/null
exit 0
