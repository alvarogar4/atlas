#!/bin/sh
# Runs one of atlas-compound's Python tools:
#
#   sh python.sh <tool.py> [arguments...]
#
# The tool gets Python 3.13 and nothing from the folder you are in: no virtual environment, no
# .python-version or uv.toml there picks the interpreter, and -I keeps that folder's modules and
# the PYTHON* variables out. The interpreter is the one ATLAS_COMPOUND_PYTHON names in the Atlas
# config (setup records it) while it still runs as 3.13, else the uv-managed Python 3.13 that uv
# finds when it starts from /. The tool itself still runs in your folder, so a relative path in its
# arguments keeps its meaning.
unset VIRTUAL_ENV CONDA_PREFIX UV_PYTHON UV_PYTHON_PREFERENCE UV_PYTHON_INSTALL_DIR UV_PYTHON_SEARCH_PATH \
  UV_MANAGED_PYTHON UV_NO_MANAGED_PYTHON UV_CONFIG_FILE UV_ENV_FILE UV_WORKING_DIR UV_WORKING_DIRECTORY
[ $# -ge 1 ] || { echo "usage: sh python.sh <tool.py> [arguments...]" >&2; exit 2; }

# The value of ATLAS_COMPOUND_PYTHON as compound_config.py reads it: `export` and spaces around
# the name are allowed, quotes around the value are dropped, the last line wins. The same loop
# as the log hook's, for this one key.
py=
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
case "$cfg" in /*) ;; *) cfg= ;; esac
if [ -n "$cfg" ] && [ -f "$cfg" ] && [ -r "$cfg" ]; then
  mark=$(printf '\357\273\277')
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *ATLAS_COMPOUND_PYTHON*) ;; *) continue ;; esac
    while case "$line" in "$mark"*) true ;; *) false ;; esac; do line=${line#"$mark"}; done
    line=${line#"${line%%[![:space:]]*}"}
    case "$line" in export[[:space:]]*) line=${line#export}; line=${line#"${line%%[![:space:]]*}"} ;; esac
    case "$line" in ATLAS_COMPOUND_PYTHON*) line=${line#ATLAS_COMPOUND_PYTHON} ;; *) continue ;; esac
    line=${line#"${line%%[![:space:]]*}"}
    case "$line" in =*) value=${line#=} ;; *) continue ;; esac
    value=${value#"${value%%[![:space:]]*}"}; value=${value%"${value##*[![:space:]]}"}
    case "$value" in \"*\") value=${value#\"}; value=${value%\"} ;; \'*\') value=${value#\'}; value=${value%\'} ;; esac
    py=$value
  done < "$cfg"
fi
case "$py" in /*) [ -f "$py" ] && [ -x "$py" ] || py= ;; *) py= ;; esac
# A recorded interpreter that no longer runs as 3.13 (a link moved to another version, the file
# replaced) is passed over, and setup's `show` names it as a python_problem.
if [ -n "$py" ] && ! (cd / && "$py" -I -S -c 'import sys; sys.exit(sys.version_info[:2] != (3, 13))' </dev/null >/dev/null 2>&1); then
  echo "atlas-compound: ATLAS_COMPOUND_PYTHON does not run as Python 3.13, so uv's Python 3.13 runs this; record one again with setup's Python step." >&2
  py=
fi

if [ -z "$py" ]; then
  uv=$(command -v uv 2>/dev/null) || {
    echo "atlas-compound needs Python 3.13 through uv: install uv (https://docs.astral.sh/uv/), then run \`uv python install 3.13\`." >&2
    exit 3
  }
  py=$(cd / && UV_PYTHON_DOWNLOADS=never "$uv" python find --no-config --managed-python 3.13 </dev/null 2>/dev/null) || py=
  case "$py" in /*) ;; *)
    echo "atlas-compound needs Python 3.13: run \`uv python install 3.13\`, then run this again (setup records it as ATLAS_COMPOUND_PYTHON)." >&2
    exit 3 ;;
  esac
fi
exec "$py" -I "$@"
