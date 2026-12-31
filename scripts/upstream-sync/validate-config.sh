#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
REPO="${OPENGRIND_REPO:-$BASE_DIR/repositories/open-grind.git}"
ERRORS=0

echo "=== Open Grind Sync Configuration Validation ==="

for d in repositories config state integrations reports logs backups notification-outbox scripts; do
  if [ ! -d "$BASE_DIR/$d" ]; then
    echo "[FAIL] Missing directory: $BASE_DIR/$d"
    ERRORS=$((ERRORS + 1))
  else
    echo "[OK] Directory: $BASE_DIR/$d"
  fi
done

for f in config/custom-features.json config/sync-policy.json config/protected-config.json; do
  if [ ! -f "$BASE_DIR/$f" ]; then
    echo "[FAIL] Missing config: $BASE_DIR/$f"
    ERRORS=$((ERRORS + 1))
  elif ! jq empty "$BASE_DIR/$f" >/dev/null 2>&1; then
    echo "[FAIL] Invalid JSON: $BASE_DIR/$f"
    ERRORS=$((ERRORS + 1))
  else
    echo "[OK] Valid JSON: $BASE_DIR/$f"
  fi
done

if [ -d "$REPO" ]; then
  if git -C "$REPO" remote get-url upstream >/dev/null 2>&1; then
    UP_PUSH="$(git -C "$REPO" remote get-url --push upstream)"
    echo "[OK] Upstream remote configured (push URL: $UP_PUSH)"
    if [ "$UP_PUSH" != "DISABLED_READ_ONLY" ]; then
      echo "[WARN] Upstream push URL is not DISABLED_READ_ONLY"
    fi
  else
    echo "[FAIL] Missing upstream remote"
    ERRORS=$((ERRORS + 1))
  fi
  if git -C "$REPO" remote get-url origin >/dev/null 2>&1; then
    echo "[OK] Origin remote configured: $(git -C "$REPO" remote get-url origin)"
  else
    echo "[FAIL] Missing origin remote"
    ERRORS=$((ERRORS + 1))
  fi
else
  echo "[FAIL] Missing bare repository: $REPO"
  ERRORS=$((ERRORS + 1))
fi

# Check free disk space (>= 2048 MB)
FREE_MB="$(df -Pm "$BASE_DIR" | awk 'NR==2 {print $4}')"
if [ "${FREE_MB:-0}" -lt 2048 ]; then
  echo "[FAIL] Low free disk space: ${FREE_MB} MB (< 2048 MB)"
  ERRORS=$((ERRORS + 1))
else
  echo "[OK] Free disk space: ${FREE_MB} MB"
fi

# Validate Telegram config WITHOUT printing secrets
TG_VAL="$(OPENGRIND_SYNC_HOME="$BASE_DIR" python3 "$BASE_DIR/scripts/notify.py" validate 2>/dev/null || true)"
TG_CFG="$(echo "$TG_VAL" | jq -r '.configured // false')"
TG_STATUS="$(echo "$TG_VAL" | jq -r '.status // "UNKNOWN"')"
if [ "$TG_CFG" = "true" ]; then
  echo "[OK] Telegram config format valid (use --check-api to verify bot identity)"
else
  echo "[WARN] Telegram not yet configured: $TG_STATUS"
fi

# Check restricted directory permissions
for sd in config state notification-outbox backups; do
  MODE="$(stat -c '%a' "$BASE_DIR/$sd")"
  if [ "$MODE" != "700" ]; then
    echo "[WARN] $BASE_DIR/$sd permissions are $MODE (expected 700)"
  else
    echo "[OK] Restricted permissions ($MODE) on $sd"
  fi
done

if [ "$ERRORS" -gt 0 ]; then
  echo "Validation FAILED with $ERRORS error(s)."
  exit 1
fi
echo "Validation PASSED (warnings do not block offline monitoring)."
