#!/usr/bin/env bash
set -euo pipefail

# Deterministic read-only upstream monitoring script for Raspberry Pi 5.
# Safe to run unattended while Windows is offline.
# NEVER executes incoming upstream scripts, build files, CI workflows, or Git hooks.
# NEVER touches active Windows workspace or promotes stable branches.

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
REPO="${OPENGRIND_REPO:-$BASE_DIR/repositories/open-grind.git}"
STATE_FILE="$BASE_DIR/state/sync-state.json"
HISTORY_FILE="$BASE_DIR/state/check-history.jsonl"
LOCK_FILE="$BASE_DIR/state/.sync.lock"
LOG_FILE="$BASE_DIR/logs/upstream-sync-$(TZ=Asia/Kolkata date +%Y%m%d).log"
NOTIFY_PY="$BASE_DIR/scripts/notify.py"
OUTBOX_PY="$BASE_DIR/scripts/process-notification-outbox.py"
ANALYZE_SH="$BASE_DIR/scripts/analyze-upstream.sh"
REPORT_SH="$BASE_DIR/scripts/generate-report.sh"
PROTECTED_CFG="$BASE_DIR/config/protected-config.json"

mkdir -p "$BASE_DIR/state" "$BASE_DIR/logs" "$BASE_DIR/reports" "$BASE_DIR/notification-outbox"
exec >>"$LOG_FILE" 2>&1

log() {
  echo "[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] $*"
}

# Enforce single concurrent execution via flock
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  log "SKIP: Another upstream sync check is already running."
  exit 0
fi

export GIT_TERMINAL_PROMPT=0
log "START: Upstream sync check initiated."

# Disk space guard
FREE_MB="$(df -Pm "$BASE_DIR" | awk 'NR==2 {print $4}')"
if [ "${FREE_MB:-0}" -lt 512 ]; then
  log "ERROR: Insufficient disk space (${FREE_MB} MB)."
  exit 1
fi

# Bounded retry fetch of read-only upstream remote
FETCH_OK=0
BACKOFFS=(10 30 60)
for attempt in 1 2 3; do
  if git -C "$REPO" -c core.hooksPath=/dev/null fetch --prune --tags upstream; then
    FETCH_OK=1
    break
  fi
  WAIT="${BACKOFFS[$((attempt - 1))]}"
  log "WARN: upstream fetch attempt $attempt failed; retrying in ${WAIT}s."
  if [ "$attempt" -lt 3 ]; then sleep "$WAIT"; fi
done

NOW_IST="$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')"
DATE_IST="$(TZ=Asia/Kolkata date '+%Y-%m-%d')"

if [ "$FETCH_OK" -ne 1 ]; then
  log "ERROR: All upstream fetch attempts failed."
  python3 - "$STATE_FILE" "$HISTORY_FILE" "$NOW_IST" "$DATE_IST" "$NOTIFY_PY" <<'PYEOF'
import json, subprocess, sys
from pathlib import Path

st_file, hi_file, now_ist, date_ist, notify_py = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
state = json.loads(st_file.read_text(encoding="utf-8")) if st_file.exists() else {}
was_failing = bool(state.get("consecutive_failures", 0) > 0)
state["consecutive_failures"] = int(state.get("consecutive_failures", 0)) + 1
state["last_check_ist"] = now_ist
state["last_check_status"] = "FETCH_FAILED"
st_file.write_text(json.dumps(state, indent=2), encoding="utf-8")

with hi_file.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps({"date_ist": date_ist, "ts_ist": now_ist, "ok": False, "status": "FETCH_FAILED", "new_commits": 0}) + "\n")

if not was_failing:
    subprocess.run([
        "python3", notify_py, "enqueue",
        "--event-type", "EVENT-16",
        "--title", "SYNCHRONIZATION FAILED",
        "--dedupe-key", f"fetch-fail-{date_ist}",
        "--fields-json", json.dumps({"Stage": "upstream git fetch", "Consecutive failures": state["consecutive_failures"], "Next action": "Check Pi network/DNS/upstream availability."})
    ], check=False)
PYEOF
  python3 "$OUTBOX_PY" >/dev/null 2>&1 || true
  exit 1
fi

# Discover actual upstream default branch (do not assume main/master)
SYMREF="$(git -C "$REPO" ls-remote --symref upstream HEAD 2>/dev/null | awk '/^ref:/ {print $2}' | head -n 1 || true)"
DEFAULT_BRANCH="${SYMREF#refs/heads/}"
if [ -z "$DEFAULT_BRANCH" ]; then
  DEFAULT_BRANCH="$(git -C "$REPO" symbolic-ref --short HEAD 2>/dev/null || echo main)"
fi
UPSTREAM_REF="refs/remotes/upstream/$DEFAULT_BRANCH"
NEW_SHA="$(git -C "$REPO" rev-parse --verify "$UPSTREAM_REF")"
BASE_HISTORICAL="$(jq -r '.identity.historical_base_commit' "$PROTECTED_CFG")"

# Evaluate state, rewrite detection, new commits, tags, recovery, and enqueue alerts
EVAL_JSON="$(python3 - "$STATE_FILE" "$HISTORY_FILE" "$REPO" "$DEFAULT_BRANCH" "$NEW_SHA" "$BASE_HISTORICAL" "$NOW_IST" "$DATE_IST" "$ANALYZE_SH" "$NOTIFY_PY" <<'PYEOF'
import json, subprocess, sys
from pathlib import Path

st_file, hi_file, repo, branch, new_sha, hist_base, now_ist, date_ist, analyze_sh, notify_py = (
    Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5],
    sys.argv[6], sys.argv[7], sys.argv[8], sys.argv[9], sys.argv[10]
)

state = json.loads(st_file.read_text(encoding="utf-8")) if st_file.exists() else {}
prev_sha = state.get("last_detected_upstream_commit") or state.get("latest_fetched_upstream_commit") or hist_base
had_failures = int(state.get("consecutive_failures", 0)) > 0

def git_ok(*args):
    return subprocess.run(["git", "-C", str(repo), *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0

def git_out(*args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True, stderr=subprocess.DEVNULL).strip()

# Detect history rewrite (non-fast-forward upstream change)
history_rewrite = False
if prev_sha and git_ok("cat-file", "-e", f"{prev_sha}^{{commit}}"):
    if prev_sha != new_sha and not git_ok("merge-base", "--is-ancestor", prev_sha, new_sha):
        history_rewrite = True

new_commits = 0
status = "NO_CHANGE"
analysis = None

if history_rewrite:
    status = "HISTORY_REWRITE_DETECTED"
    state.setdefault("blockers", [])
    if "UPSTREAM_HISTORY_REWRITE_REVIEW_REQUIRED" not in state["blockers"]:
        state["blockers"].append("UPSTREAM_HISTORY_REWRITE_REVIEW_REQUIRED")
    subprocess.run([
        "python3", notify_py, "enqueue",
        "--event-type", "EVENT-07",
        "--title", "UPSTREAM HISTORY REWRITE DETECTED",
        "--upstream-commit", new_sha,
        "--dedupe-key", f"rewrite-{prev_sha[:9]}-{new_sha[:9]}",
        "--fields-json", json.dumps({"Previous commit": prev_sha[:12], "New commit": new_sha[:12], "Risk": "BLOCKED", "Next action": "Manual review required before integration."})
    ], check=False)
elif prev_sha != new_sha:
    new_commits = int(git_out("rev-list", "--count", f"{prev_sha}..{new_sha}"))
    status = "UPDATE_DETECTED"
    out = subprocess.check_output(["bash", str(analyze_sh), str(repo), prev_sha, new_sha], text=True).strip()
    try:
        analysis = json.loads(out.splitlines()[-1])
    except Exception:
        analysis = {"risk_level": "HIGH", "new_commit_count": new_commits, "changed_files_count": -1, "affected_custom_features": -1, "release_tags": []}

    state["last_detected_upstream_commit"] = new_sha
    state["last_analyzed_upstream_commit"] = new_sha
    tags = analysis.get("release_tags", [])
    subprocess.run([
        "python3", notify_py, "enqueue",
        "--event-type", "EVENT-02",
        "--title", "NEW UPSTREAM UPDATE DETECTED",
        "--upstream-commit", new_sha,
        "--dedupe-key", f"update-{new_sha[:12]}",
        "--fields-json", json.dumps({
            "Upstream SHA": new_sha[:12],
            "Previous SHA": prev_sha[:12],
            "New commits": analysis.get("new_commit_count", new_commits),
            "Changed files": analysis.get("changed_files_count", "UNKNOWN"),
            "Affected custom features": analysis.get("affected_custom_features", "UNKNOWN"),
            "Affected bug fixes": analysis.get("affected_bug_fixes", "UNKNOWN"),
            "Risk": analysis.get("risk_level", "HIGH"),
            "Stable branch": "Unchanged",
            "Next action": "Review impact report & prepare candidate in Antigravity.",
        })
    ], check=False)

    if tags:
        subprocess.run([
            "python3", notify_py, "enqueue",
            "--event-type", "EVENT-03",
            "--title", "UPSTREAM RELEASE TAG DETECTED",
            "--upstream-commit", new_sha,
            "--dedupe-key", f"tag-{'-'.join(tags)}",
            "--fields-json", json.dumps({"Tags": ", ".join(tags), "Upstream SHA": new_sha[:12], "Note": "Do NOT auto-adopt upstream versionName/versionCode."})
        ], check=False)

    if analysis.get("risk_level") == "HIGH":
        subprocess.run([
            "python3", notify_py, "enqueue",
            "--event-type", "EVENT-07",
            "--title", "HIGH-RISK SECURITY-SENSITIVE CHANGES DETECTED",
            "--upstream-commit", new_sha,
            "--dedupe-key", f"highrisk-{new_sha[:12]}",
            "--fields-json", json.dumps({"Upstream SHA": new_sha[:12], "Affected custom features": analysis.get("affected_custom_features"), "Next action": "Mandatory security review before integration."})
        ], check=False)

# Track fork checkpoint status honestly
blockers = [b for b in state.get("blockers", []) if b != "UPSTREAM_HISTORY_REWRITE_REVIEW_REQUIRED" or history_rewrite]
if not state.get("approved_custom_checkpoint"):
    if "APPROVED_CUSTOM_CHECKPOINT_PENDING" not in blockers:
        blockers.append("APPROVED_CUSTOM_CHECKPOINT_PENDING")
state["blockers"] = blockers

state["upstream_default_branch"] = branch
state["latest_fetched_upstream_commit"] = new_sha
state["last_successful_check_ist"] = now_ist
state["last_check_ist"] = now_ist
state["last_check_status"] = status
state["consecutive_failures"] = 0
st_file.parent.mkdir(parents=True, exist_ok=True)
st_file.write_text(json.dumps(state, indent=2), encoding="utf-8")

with hi_file.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps({"date_ist": date_ist, "ts_ist": now_ist, "ok": True, "status": status, "new_commits": new_commits, "upstream_sha": new_sha[:12]}) + "\n")

if had_failures:
    subprocess.run([
        "python3", notify_py, "enqueue",
        "--event-type", "EVENT-17",
        "--title", "SYNCHRONIZATION RECOVERED",
        "--upstream-commit", new_sha,
        "--dedupe-key", f"recovered-{date_ist}-{new_sha[:9]}",
        "--fields-json", json.dumps({"Status": status, "Upstream SHA": new_sha[:12]})
    ], check=False)

print(json.dumps({"status": status, "new_commits": new_commits, "upstream_sha": new_sha, "history_rewrite": history_rewrite, "analysis": analysis}))
PYEOF
)"

log "RESULT: $EVAL_JSON"

# Refresh markdown status report
bash "$REPORT_SH" >/dev/null

# Process notification outbox (never fails sync if Telegram is unconfigured or down)
python3 "$OUTBOX_PY" || log "WARN: Outbox processor returned non-zero (sync state unaffected)."

# Bounded log retention (keep latest 60 daily logs)
ls -1t "$BASE_DIR/logs"/upstream-sync-*.log 2>/dev/null | tail -n +61 | xargs -r rm -f
log "DONE: Upstream sync check completed."
