#!/bin/sh
# The status line for Claude Code: how full the context window is, and the session's short id.
# Antigravity's documentation says it sends the same fields, so it serves there too.
# Opt-in: the setup skill writes it into the agent's settings when the user asks. It reads the
# JSON Claude Code sends on stdin, prints one line, and writes nothing: no file, no network. It
# runs on the Python the plugin's tools run on (skills/setup/tools/python.sh: the interpreter
# setup recorded, else uv's own Python 3.13), from /.
case "$0" in /*) here=${0%/*} ;; *) exit 0 ;; esac
cd / || exit 0
exec sh "${here%/*}/skills/setup/tools/python.sh" "$here/statusline.py" 2>/dev/null
