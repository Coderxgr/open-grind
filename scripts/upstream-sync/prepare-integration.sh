#!/usr/bin/env bash
set -euo pipefail

# Isolated integration candidate preparation.
# NEVER performs hard reset, force push, blanket ours/theirs, or auto-promotion.
# NEVER runs against the active Windows workspace.

BASE_DIR="${OPENGRIND_SYNC_HOME:-$HOME/opengrind-sync}"
REPO="${1:-$BASE_DIR/repositories/open-grind.git}"
CUSTOM_CHECKPOINT="${2:-}"
UPSTREAM_SHA="${3:-}"
REPORT_DIR="${OPENGRIND_REPORT_DIR:-$BASE_DIR/reports}"
INTEG_DIR="${OPENGRIND_INTEG_DIR:-$BASE_DIR/integrations}"

if [ -z "$CUSTOM_CHECKPOINT" ] || [ -z "$UPSTREAM_SHA" ]; then
  echo "Usage: prepare-integration.sh <repo> <custom_checkpoint_sha_or_ref> <upstream_sha_or_ref>" >&2
  exit 2
fi

mkdir -p "$REPORT_DIR" "$INTEG_DIR"

# Disk check
FREE_MB="$(df -Pm "$BASE_DIR" | awk 'NR==2 {print $4}')"
if [ "${FREE_MB:-0}" -lt 2048 ]; then
  echo "[BLOCKED] Insufficient disk space (${FREE_MB} MB < 2048 MB)" >&2
  exit 3
fi

CUSTOM_SHA="$(git -C "$REPO" rev-parse --verify "${CUSTOM_CHECKPOINT}^{commit}")"
UP_SHA="$(git -C "$REPO" rev-parse --verify "${UPSTREAM_SHA}^{commit}")"
SHORT_UP="${UP_SHA:0:9}"
TODAY="$(TZ=Asia/Kolkata date +%Y%m%d)"
CANDIDATE_BRANCH="integration/upstream-${TODAY}-${SHORT_UP}"
WORKTREE_PATH="$INTEG_DIR/upstream-${TODAY}-${SHORT_UP}"

# Create clean isolated worktree without touching any existing branch or checkout
if [ -e "$WORKTREE_PATH" ]; then
  STAMP="$(date -u +%H%M%S)"
  CANDIDATE_BRANCH="${CANDIDATE_BRANCH}-${STAMP}"
  WORKTREE_PATH="${WORKTREE_PATH}-${STAMP}"
fi

# Disable hooks inside candidate worktree as well
git -C "$REPO" worktree add -b "$CANDIDATE_BRANCH" "$WORKTREE_PATH" "$CUSTOM_SHA" >/dev/null
git -C "$WORKTREE_PATH" config core.hooksPath /dev/null

MERGE_BASE="$(git -C "$WORKTREE_PATH" merge-base "$CUSTOM_SHA" "$UP_SHA" 2>/dev/null || echo "NONE")"
set +e
MERGE_OUT="$(git -C "$WORKTREE_PATH" merge --no-commit --no-ff "$UP_SHA" 2>&1)"
MERGE_RC=$?
set -e

CONFLICTS_RAW="$(git -C "$WORKTREE_PATH" diff --name-only --diff-filter=U || true)"
CONFLICT_COUNT=0
if [ -n "$CONFLICTS_RAW" ]; then
  CONFLICT_COUNT="$(echo "$CONFLICTS_RAW" | wc -l | tr -d ' ')"
fi

STATUS="PREPARED_NO_COMMIT"
if [ "$CONFLICT_COUNT" -gt 0 ] || [ "$MERGE_RC" -ne 0 ]; then
  STATUS="CONFLICTS_DETECTED"
fi

REPORT_JSON="$REPORT_DIR/candidate-${TODAY}-${SHORT_UP}.json"
REPORT_MD="$REPORT_DIR/candidate-${TODAY}-${SHORT_UP}.md"

python3 - "$REPORT_JSON" "$REPORT_MD" "$CANDIDATE_BRANCH" "$WORKTREE_PATH" "$CUSTOM_SHA" "$UP_SHA" "$MERGE_BASE" "$STATUS" "$CONFLICT_COUNT" "$CONFLICTS_RAW" "$BASE_DIR/config/custom-features.json" <<'PYEOF'
import json, sys, datetime as dt
from pathlib import Path
from zoneinfo import ZoneInfo

rep_json, rep_md, branch, wt, custom_sha, up_sha, mbase, status, ccount, craw, feat_path = sys.argv[1:]
conflicts = [line.strip() for line in craw.splitlines() if line.strip()]
registry = json.loads(Path(feat_path).read_text(encoding="utf-8")) if Path(feat_path).exists() else {"features": [], "bug_fixes": []}

affected = []
for f in registry.get("features", []) + registry.get("bug_fixes", []):
    paths = list(f.get("source_modules", [])) + list(f.get("native_components", []))
    hits = [c for c in conflicts if any(c == p or c.startswith(p) for p in paths)]
    if hits:
        affected.append({"id": f["id"], "name": f["name"], "files": hits})

payload = {
    "schema_version": "1.0.0",
    "generated_at_ist": dt.datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%Y-%m-%d %H:%M:%S IST"),
    "candidate_branch": branch,
    "worktree_path": wt,
    "custom_checkpoint_sha": custom_sha,
    "upstream_commit_sha": up_sha,
    "merge_base_sha": mbase,
    "status": status,
    "auto_committed": False,
    "auto_promoted": False,
    "conflict_count": int(ccount),
    "conflicting_files": conflicts,
    "affected_custom_features": affected,
    "next_action": "Resolve conflicts and validate in Windows Antigravity worktree." if conflicts else "Review diff, run tests/security gates, and build candidate APK on Windows.",
}
Path(rep_json).write_text(json.dumps(payload, indent=2), encoding="utf-8")

lines = [
    "# Isolated Integration Candidate Report",
    "",
    f"- **Generated (IST):** {payload['generated_at_ist']}",
    f"- **Candidate Branch:** `{branch}`",
    f"- **Worktree Path:** `{wt}`",
    f"- **Custom Checkpoint SHA:** `{custom_sha}`",
    f"- **Upstream Commit SHA:** `{up_sha}`",
    f"- **Merge Base SHA:** `{mbase}`",
    f"- **Status:** **{status}**",
    f"- **Merge Conflicts:** {ccount}",
    f"- **Auto-Committed:** False (approval required)",
    f"- **Stable Branch:** Unchanged",
    "",
    "## Conflicting Files",
]
if conflicts:
    for c in conflicts:
        lines.append(f"- `{c}`")
else:
    lines.append("- None (conflict-free Git merge still requires functional & security review).")

lines.extend(["", "## Affected Custom Features in Conflicts"])
if affected:
    for a in affected:
        lines.append(f"- `{a['id']}` **{a['name']}** — `{', '.join(a['files'])}`")
else:
    lines.append("- None.")

Path(rep_md).write_text("\n".join(lines) + "\n", encoding="utf-8")
print(json.dumps({"status": status, "branch": branch, "worktree": wt, "conflict_count": int(ccount), "report_json": rep_json}))
PYEOF
