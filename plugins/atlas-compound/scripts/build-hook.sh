#!/bin/sh
# Builds the native log hook (hook/ at the plugin's root) and installs it where log-hook.sh looks:
#
#   ${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/<plugin version>/atlas-log-hook
#
# One per plugin version, outside the plugin folder, so an update never runs a build of other
# sources: the binary also compares this folder's sources with the ones it was built from, at
# every event, and hands the event to Python when they differ. Needs cargo, on the PATH or in
# ~/.cargo/bin. The build goes to the cache folder too (build/); nothing is written to the plugin.
# The crates are the ones Cargo.lock pins: from cargo's own cache when it has them, else
# downloaded from crates.io once. Prints the installed path; exits non-zero when it cannot build,
# and the hook then goes on with Python.
#
# Once the new binary is in place, the build removes what it made before and no longer needs:
# the binaries of other plugin versions, the file stamps the old binary kept, and the build
# folder (about 20 MB; --keep-build leaves it, with the parity probe hook/selftest.py uses).
#
#   build-hook.sh --check   builds nothing: prints NATIVE OK <path> (built from this folder's
#                           sources), NATIVE STALE <path> (built from other sources: a plugin
#                           update; the events go to Python until it is built again) or
#                           NATIVE NONE (no build for this version). Exits 0.
set -eu
case "$0" in /*) here=${0%/*} ;; *) here=$(cd "$(dirname "$0")" && pwd) ;; esac
plugin=${here%/*}
mode=build keep=
for arg in "$@"; do
  case "$arg" in
    --check) mode=check ;;
    --keep-build) keep=1 ;;
    *) echo "usage: build-hook.sh [--check | --keep-build]" >&2; exit 2 ;;
  esac
done
version=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in *'"version"'*:*) version=${line#*'"version"'}; version=${version#*\"}; version=${version%%\"*}; break ;; esac
done < "$plugin/.claude-plugin/plugin.json"
case "$version" in ''|*[!0-9A-Za-z.+-]*) echo "no version in $plugin/.claude-plugin/plugin.json" >&2; exit 1 ;; esac
cache=${XDG_CACHE_HOME:-}
case "$cache" in /*) ;; *) cache="$HOME/.cache" ;; esac
root="$cache/atlas/compound/hook"
binary="$root/$version/atlas-log-hook"

# Built from this folder's sources: with no config it exits 0 (3 means other sources).
fresh() { "$binary" /nonexistent/atlas.env "$plugin" </dev/null >/dev/null 2>&1; }

if [ "$mode" = check ]; then
  if [ ! -f "$binary" ]; then echo "NATIVE NONE"
  elif fresh; then echo "NATIVE OK $binary"
  else echo "NATIVE STALE $binary"
  fi
  exit 0
fi

cargo=$(command -v cargo || true)
[ -n "$cargo" ] || [ ! -x "$HOME/.cargo/bin/cargo" ] || cargo="$HOME/.cargo/bin/cargo"
if [ -z "$cargo" ]; then
  echo "NO CARGO: the log hook goes on with Python. Install Rust (https://rustup.rs) and run this again for the native hook." >&2
  exit 2
fi
(umask 077 && mkdir -p "$root/$version")
build() { "$cargo" build --release --locked --quiet --bins --manifest-path "$plugin/hook/Cargo.toml" --target-dir "$root/build" "$@"; }
build --offline 2>/dev/null || build
tmp="$root/$version/.atlas-log-hook.$$"
cp "$root/build/release/atlas-log-hook" "$tmp"
chmod 700 "$tmp"
mv -f "$tmp" "$binary"
rm -f "$root/$version"/sources-* "$root/$version"/.sources-*  # the old binary's stamps: the new one writes its own
if ! fresh; then
  echo "the build does not match $plugin; the log hook goes on with Python" >&2
  exit 1
fi
# What earlier builds left: other versions' folders (only one that holds a binary of this
# script's name), and the build folder.
for old in "$root"/*/; do
  old=${old%/}
  case "${old##*/}" in "$version"|build) continue ;; esac
  if [ -f "$old/atlas-log-hook" ]; then rm -rf "$old"; fi
done
rm -f "$root/$version"/.atlas-log-hook.*
[ -n "$keep" ] || rm -rf "$root/build"
echo "$binary"
