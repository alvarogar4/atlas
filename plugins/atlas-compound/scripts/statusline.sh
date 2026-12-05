#!/bin/sh
# The status line for Claude Code: how full the context window is, and the session's short id.
# Antigravity's documentation says it sends the same fields, so it serves there too.
# Opt-in: the setup skill writes it into the agent's settings when the user asks. It reads the
# JSON Claude Code sends on stdin, prints one line, and reads or writes nothing else: no file, no
# network. Started the way the log hook starts its Python (see log-hook.sh): from /, with no
# interpreter or uv config the environment names.
case "$0" in /*) here=${0%/*} ;; *) exit 0 ;; esac
uv=$(command -v uv) || exit 0
cd / || exit 0
unset VIRTUAL_ENV CONDA_PREFIX UV_PYTHON UV_PYTHON_PREFERENCE UV_PYTHON_INSTALL_DIR UV_PYTHON_SEARCH_PATH UV_MANAGED_PYTHON \
  UV_NO_MANAGED_PYTHON UV_CONFIG_FILE UV_ENV_FILE UV_WORKING_DIR UV_WORKING_DIRECTORY
UV_PYTHON_DOWNLOADS=never exec "$uv" run --offline --no-project --no-config --quiet python -I -S "$here/statusline.py" 2>/dev/null
