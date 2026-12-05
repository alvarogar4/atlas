#!/bin/sh
# Copy another machine's tree of logs, eval runs or feedback entries beside this machine's.
# All of it is in pull.py, beside this file: its first lines say what it takes and refuses.
#
#   pull.sh server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
uv=$(command -v uv 2>/dev/null) || { echo "uv is not installed: see https://docs.astral.sh/uv/" >&2; exit 3; }
exec "$uv" run --no-project --quiet python -I "$here/pull.py" "$@"
