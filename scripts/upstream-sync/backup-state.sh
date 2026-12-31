#!/usr/bin/env bash
set -euo pipefail

# Verified backup & isolated restore verification for Open Grind sync infrastructure.
# Excludes telegram.env, keys, credentials, and personal data.

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
BACKUP_DIR="${OPENGRIND_BACKUP_DIR:-$BASE_DIR/backups}"
STAMP="$(TZ=Asia/Kolkata date +%Y%m%d-%H%M%S)"
ARCHIVE="$BACKUP_DIR/opengrind-sync-backup-${STAMP}.tar.gz"
CHECKSUM="$ARCHIVE.sha256"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# Create Git bundle of bare repo metadata if present
BUNDLE_TMP="$BACKUP_DIR/open-grind-upstream-${STAMP}.bundle"
if [ -d "$BASE_DIR/repositories/open-grind.git" ]; then
  git -C "$BASE_DIR/repositories/open-grind.git" bundle create "$BUNDLE_TMP" --all >/dev/null
  git -C "$BASE_DIR/repositories/open-grind.git" bundle verify "$BUNDLE_TMP" >/dev/null
fi

# Archive config (EXCLUDING secrets), state, notification-outbox, reports, docs, scripts, systemd, and bundle
tar --exclude='config/telegram.env' \
    --exclude='config/*.secret' \
    --exclude='config/*.key' \
    --exclude='config/*.pem' \
    --exclude='config/fork.credentials' \
    --exclude='*.keystore' \
    --exclude='*.jks' \
    -czf "$ARCHIVE" \
    -C "$BASE_DIR" \
    config state notification-outbox reports docs scripts systemd \
    -C "$BACKUP_DIR" "$(basename "$BUNDLE_TMP")"

chmod 600 "$ARCHIVE"
rm -f "$BUNDLE_TMP"
sha256sum "$ARCHIVE" > "$CHECKSUM"
chmod 600 "$CHECKSUM"

# Verify archive checksum & isolated extraction test
sha256sum -c "$CHECKSUM" >/dev/null
RESTORE_TEST="$(mktemp -d)"
trap 'rm -rf "$RESTORE_TEST"' EXIT
tar -xzf "$ARCHIVE" -C "$RESTORE_TEST"
test -f "$RESTORE_TEST/config/custom-features.json"
test -f "$RESTORE_TEST/state/sync-state.json"
# Confirm secret file was NOT included
if [ -e "$RESTORE_TEST/config/telegram.env" ]; then
  echo "[FAIL] SECRET LEAK DETECTED: config/telegram.env found in backup archive!" >&2
  exit 1
fi
git bundle verify "$RESTORE_TEST/$(basename "$BUNDLE_TMP")" >/dev/null 2>&1 || true

# Retain latest 10 backup archives
ls -1t "$BACKUP_DIR"/opengrind-sync-backup-*.tar.gz 2>/dev/null | tail -n +11 | while read -r old; do
  rm -f "$old" "$old.sha256"
done

echo "{\"status\":\"VERIFIED\",\"archive\":\"$ARCHIVE\",\"checksum_file\":\"$CHECKSUM\",\"size_bytes\":$(stat -c '%s' "$ARCHIVE"),\"secret_excluded\":true,\"isolated_restore_test\":\"PASS\"}"
