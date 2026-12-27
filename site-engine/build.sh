#!/usr/bin/env sh
set -eu
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
mkdir -p "$DIR/build"
fpc -Mdelphi -O2 \
  -Fu"$DIR/vendor/zcore" \
  -Fu"$DIR/vendor/zcore/Learn" \
  -FU"$DIR/build" \
  -o"$DIR/zsite_engine" \
  "$DIR/src/zsite_engine.pas"
echo "[build] built $DIR/zsite_engine"