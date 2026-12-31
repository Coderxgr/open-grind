#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
STATE_FILE="$BASE_DIR/state/sync-state.json"
HEALTH_FILE="$BASE_DIR/state/notification-health.json"
OUT_MD="${1:-$BASE_DIR/reports/latest-sync-status.md}"

python3 - "$STATE_FILE" "$HEALTH_FILE" "$OUT_MD" <<'PYEOF'
import json, sys, datetime as dt
from pathlib import Path
from zoneinfo import ZoneInfo

st_path, hl_path, out_path = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
state = json.loads(st_path.read_text(encoding="utf-8")) if st_path.exists() else {}
health = json.loads(hl_path.read_text(encoding="utf-8")) if hl_path.exists() else {}

lines = [
    "# Open Grind Upstream Sync Status Report",
    "",
    f"- **Generated (IST):** {dt.datetime.now(ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d %H:%M:%S IST')}",
    f"- **Upstream Default Branch:** `{state.get('upstream_default_branch', 'UNKNOWN')}`",
    f"- **Latest Fetched Upstream Commit:** `{state.get('latest_fetched_upstream_commit', 'NONE')}`",
    f"- **Last Detected Upstream Commit:** `{state.get('last_detected_upstream_commit', 'NONE')}`",
    f"- **Last Analyzed Upstream Commit:** `{state.get('last_analyzed_upstream_commit', 'NONE')}`",
    f"- **Approved Custom Checkpoint:** `{state.get('approved_custom_checkpoint', 'PENDING_APPROVAL')}`",
    f"- **Latest Prepared Candidate:** `{state.get('latest_integration_candidate', 'NONE')}`",
    f"- **Last Validated Integration:** `{state.get('last_validated_integration', 'NONE')}`",
    f"- **Last Promoted Upstream Commit:** `{state.get('last_promoted_upstream_commit', 'NONE')}`",
    f"- **Last Successful Check (IST):** {state.get('last_successful_check_ist', 'NEVER')}",
    f"- **Last Result:** `{state.get('last_check_status', 'NEVER_RUN')}`",
    f"- **Notification Health:** `{health.get('status', 'UNKNOWN')}`",
    f"- **Blockers:** {', '.join(state.get('blockers', [])) or 'None'}",
    "",
    "> Note: Fetching an upstream update does NOT mark it as integrated or promoted.",
]
out_path.parent.mkdir(parents=True, exist_ok=True)
out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
print(str(out_path))
PYEOF
