#!/usr/bin/env python3
"""Open Grind Upstream Sync - Daily Synchronization Summary (EVENT-18).

Reads only actual recorded local state and uptime. Never fabricates Windows
validation or continuous online status without evidence.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import notify  # noqa: E402

BASE_DIR = notify.BASE_DIR
STATE_FILE = BASE_DIR / "state" / "sync-state.json"
HISTORY_FILE = BASE_DIR / "state" / "check-history.jsonl"
HEALTH_FILE = BASE_DIR / "state" / "notification-health.json"
IST = ZoneInfo("Asia/Kolkata")


def get_uptime_human() -> str:
    try:
        seconds = float(Path("/proc/uptime").read_text(encoding="utf-8").split()[0])
        days = int(seconds // 86400)
        hours = int((seconds % 86400) // 3600)
        mins = int((seconds % 3600) // 60)
        return f"{days}d {hours}h {mins}m (verified from /proc/uptime)"
    except Exception:
        return "UNKNOWN"


def get_next_timer_run() -> str:
    try:
        out = subprocess.check_output(
            ["systemctl", "--user", "show", "opengrind-upstream-sync.timer", "--property=NextElapseUSecRealtime", "--value"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=5,
        ).strip()
        return out if out else "Not scheduled"
    except Exception:
        return "UNKNOWN"


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--test", action="store_true")
    args = parser.parse_args()

    today_ist = dt.datetime.now(IST).strftime("%Y-%m-%d")
    state = load_json(STATE_FILE)
    health = load_json(HEALTH_FILE)

    actual_checks = 0
    success_checks = 0
    failed_checks = 0
    updates_today = 0

    if HISTORY_FILE.exists():
        for line in HISTORY_FILE.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            if str(rec.get("date_ist", "")) == today_ist:
                actual_checks += 1
                if rec.get("ok"):
                    success_checks += 1
                else:
                    failed_checks += 1
                if rec.get("new_commits", 0) > 0:
                    updates_today += 1

    counts = health.get("counts", {})
    notif_health = f"{health.get('status', 'UNKNOWN')} (pending={counts.get('pending', 0)}, retrying={counts.get('retrying', 0)}, delivered={counts.get('delivered', 0)}, failed={counts.get('failed_permanent', 0) + counts.get('failed_exhausted', 0)})"

    fields = {
        "Date": today_ist,
        "Pi uptime": get_uptime_human(),
        "Expected checks": "4 (00:00, 06:00, 12:00, 18:00 IST)",
        "Completed checks": str(actual_checks),
        "Successful / Failed": f"{success_checks} / {failed_checks}",
        "New updates detected": str(updates_today),
        "Latest upstream": (state.get("latest_fetched_upstream_commit") or "UNKNOWN")[:12],
        "Last integrated": (state.get("last_promoted_upstream_commit") or "NONE")[:12],
        "Pending candidate": state.get("latest_integration_candidate") or "NONE",
        "Merge conflicts": str(state.get("active_conflict_count", 0)),
        "Latest regression": state.get("latest_regression_status", "PENDING_WINDOWS"),
        "Latest APK build": state.get("latest_apk_build_status", "PENDING_WINDOWS"),
        "Notification health": notif_health,
        "Blockers": ", ".join(state.get("blockers", [])) or "None",
        "Last successful check": state.get("last_successful_check_ist", "NEVER"),
        "Next scheduled check": get_next_timer_run(),
    }

    msg = notify.format_message("EVENT-18", "DAILY SYNCHRONIZATION SUMMARY", fields, test_label=args.test)
    if args.dry_run:
        print(msg)
        return 0

    dedupe = f"daily-{today_ist}" + ("-test" if args.test else "")
    res = notify.enqueue_event(
        event_type="EVENT-18",
        message=msg,
        upstream_commit=state.get("latest_fetched_upstream_commit", ""),
        dedupe_key=dedupe,
    )
    print(json.dumps(res))
    return 0


if __name__ == "__main__":
    sys.exit(main())
