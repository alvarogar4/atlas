#!/bin/sh
# Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.
# All of it is in query.py, beside this file: its first lines list the options.
#
#   query.sh "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL"
#   query.sh --paths
case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
# Python 3.13 through the plugin's launcher: nothing of the folder you are in picks the interpreter,
# and -I keeps that folder's modules out.
exec sh "$here/../../setup/tools/python.sh" "$here/query.py" "$@"
