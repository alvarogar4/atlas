#!/bin/sh
# Runs one of atlas-compound's Python tools:
#
#   sh python.sh <tool.py> [arguments...]
#
# The interpreter is the one ATLAS_COMPOUND_PYTHON names in the Atlas config (setup records it),
# else the uv-managed Python 3.13 that uv finds when it starts from /, and -I keeps the modules of
# the folder you are in and the PYTHON* variables out. The tool itself still runs in your folder,
# so a relative path in its arguments keeps its meaning.
unset VIRTUAL_ENV CONDA_PREFIX UV_PYTHON
[ $# -ge 1 ] || { echo "usage: sh python.sh <tool.py> [arguments...]" >&2; exit 2; }

# The value of ATLAS_COMPOUND_PYTHON as compound_config.py reads it: `export` and spaces around
# the name are allowed, quotes around the value are dropped, the last line wins. The same loop
# as the log hook's, for this one key.
py=
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
case "$cfg" in /*) ;; *) cfg= ;; esac
if [ -n "$cfg" ] && [ -f "$cfg" ] && [ -r "$cfg" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *ATLAS_COMPOUND_PYTHON*) ;; *) continue ;; esac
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
