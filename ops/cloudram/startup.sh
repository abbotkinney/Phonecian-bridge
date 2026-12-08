#!/bin/sh
# Safe startup hook: refresh failure must never stop the parent application.
set -u
HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
python3 "$HERE/cloudram.py" refresh "$@" || echo "CloudRAM refresh failed; using last-known map." >&2
