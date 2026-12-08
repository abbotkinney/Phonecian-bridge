#!/bin/sh
# Non-blocking startup hook: application startup never waits for discovery.
set -u
HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PYTHON="${PYTHON:-python3}"
LOCK="${TMPDIR:-/tmp}/cloudram-refresh-$(id -u).lock"
LOG="${CLOUDRAM_LOG:-${TMPDIR:-/tmp}/cloudram-refresh.log}"
if command -v flock >/dev/null 2>&1; then
  (
    flock -n 9 || exit 0
    "$PYTHON" "$HERE/cloudram.py" refresh "$@" >>"$LOG" 2>&1
  ) 9>"$LOCK" </dev/null >/dev/null 2>&1 &
else
  "$PYTHON" "$HERE/cloudram.py" refresh "$@" >>"$LOG" 2>&1 </dev/null &
fi
exit 0
