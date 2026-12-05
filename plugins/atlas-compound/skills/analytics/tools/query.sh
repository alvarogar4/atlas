#!/bin/sh
# Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.
# All of it is in query.py, beside this file: its first lines list the options.
#
#   query.sh "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL"
#   query.sh --paths
case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
uv=$(command -v uv 2>/dev/null) || { echo "uv is not installed: see https://docs.astral.sh/uv/" >&2; exit 3; }
# -I: nothing is imported from the current folder or the user's environment.
exec "$uv" run --no-project --quiet python -I "$here/query.py" "$@"
