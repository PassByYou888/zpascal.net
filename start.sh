#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found. Install Node.js 22+ and make sure 'node' is in PATH." >&2
  exit 1
fi
exec node start.js "$@"