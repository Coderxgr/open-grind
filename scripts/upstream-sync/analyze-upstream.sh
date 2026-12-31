#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
REPO="${1:-$BASE_DIR/repositories/open-grind.git}"
PREV_SHA="${2:?Usage: analyze-upstream.sh <repo> <prev_sha> <new_sha> [out_prefix]}"
NEW_SHA="${3:?Usage: analyze-upstream.sh <repo> <prev_sha> <new_sha> [out_prefix]}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
OUT_PREFIX="${4:-$BASE_DIR/reports/impact-${STAMP}-${NEW_SHA:0:9}}"

OPENGRIND_SYNC_HOME="$BASE_DIR" python3 "$BASE_DIR/scripts/analyze_upstream.py" \
  --repo "$REPO" \
  --prev "$PREV_SHA" \
  --new "$NEW_SHA" \
  --out-json "${OUT_PREFIX}.json" \
  --out-md "${OUT_PREFIX}.md"
