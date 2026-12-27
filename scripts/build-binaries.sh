#!/usr/bin/env sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
sh "$ROOT/site-engine/build.sh"
echo "[build] site-engine built. ZForumHost.cs is Windows-only; build it on Windows with zforum/service/build.cmd."