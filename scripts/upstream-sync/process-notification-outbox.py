#!/usr/bin/env python3
"""Open Grind Upstream Sync - Persistent Telegram Outbox Processor.

Processes pending notifications with:
- File lock preventing concurrent senders.
- Bounded exponential backoff.
- Respect for Telegram HTTP 429 Retry-After header.
- Permanent error termination (400/401/403/404) without infinite loops.
- Strict token redaction (never logs request URLs or raw tokens).
- Graceful degradation when Telegram is unconfigured or offline so upstream sync
  continues unaffected.
"""

from __future__ import annotations

import datetime as dt
import fcntl
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import notify  # noqa: E402

BASE_DIR = notify.BASE_DIR
OUTBOX_FILE = notify.OUTBOX_FILE
LOCK_FILE = notify.LOCK_FILE
HEALTH_FILE = notify.HEALTH_FILE
POLICY_FILE = BASE_DIR / "config" / "sync-policy.json"


def load_retry_policy() -> tuple[int, int, int]:
    try:
        policy = json.loads(POLICY_FILE.read_text(encoding="utf-8"))
        retries = policy.get("retries", {})
        return (
            int(retries.get("telegram_max_attempts", 6)),
            int(retries.get("telegram_base_backoff_seconds", 30)),
            int(retries.get("telegram_max_backoff_seconds", 3600)),
        )
    except Exception:
        return (6, 30, 3600)


def parse_iso(ts: str | None) -> dt.datetime:
    if not ts:
        return dt.datetime.fromtimestamp(0, tz=dt.timezone.utc)
    try:
        parsed = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)
    except ValueError:
        return dt.datetime.fromtimestamp(0, tz=dt.timezone.utc)


def send_telegram_message(cfg: dict[str, str], text: str) -> dict[str, Any]:
    token = cfg["TELEGRAM_BOT_TOKEN"]
    chat_id = cfg["TELEGRAM_CHAT_ID"]
    base = cfg.get("TELEGRAM_API_BASE_URL", "https://api.telegram.org").rstrip("/")
    timeout = int(cfg.get("TELEGRAM_REQUEST_TIMEOUT_SECONDS", "15"))

    # Plain-text outbound message only (no parse_mode) to prevent formatting injection
    payload = json.dumps(
        {
            "chat_id": chat_id,
            "text": text,
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        f"{base}/bot{token}/sendMessage",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            if body.get("ok"):
                return {"ok": True, "message_id": body.get("result", {}).get("message_id")}
            return {"ok": False, "permanent": False, "category": "API_OK_FALSE", "retry_after": None}
    except urllib.error.HTTPError as exc:
        retry_after = None
        if exc.code == 429:
            try:
                err_body = json.loads(exc.read().decode("utf-8"))
                retry_after = int(err_body.get("parameters", {}).get("retry_after", 60))
            except Exception:
                retry_after = 60
            return {"ok": False, "permanent": False, "category": "RATE_LIMITED_429", "retry_after": retry_after}
        if exc.code in (400, 401, 403, 404):
            return {"ok": False, "permanent": True, "category": f"PERMANENT_HTTP_{exc.code}", "retry_after": None}
        return {"ok": False, "permanent": False, "category": f"TRANSIENT_HTTP_{exc.code}", "retry_after": None}
    except (urllib.error.URLError, TimeoutError, OSError):
        return {"ok": False, "permanent": False, "category": "NETWORK_ERROR", "retry_after": None}
    except Exception:
        return {"ok": False, "permanent": False, "category": "UNEXPECTED_ERROR", "retry_after": None}


def update_health(status: str, counts: dict[str, int], last_error: str | None = None, configured: bool = False) -> None:
    health = {
        "updated_at": notify.now_utc_iso(),
        "updated_at_ist": notify.now_ist(),
        "telegram_configured": configured,
        "status": status,
        "counts": counts,
        "last_error_category": last_error,
        "delivery_note": "At-least-once semantics: duplicate may occur after crash/ambiguous network timeout.",
    }
    notify.atomic_write_json(HEALTH_FILE, health)


def compute_counts(events: list[dict[str, Any]]) -> dict[str, int]:
    counts = {"pending": 0, "retrying": 0, "delivered": 0, "failed_permanent": 0, "failed_exhausted": 0}
    for ev in events:
        st = ev.get("delivery_status")
        if st == "PENDING":
            counts["pending"] += 1
        elif st == "RETRYING":
            counts["retrying"] += 1
        elif st == "DELIVERED":
            counts["delivered"] += 1
        elif st == "FAILED_PERMANENT":
            counts["failed_permanent"] += 1
        elif st == "FAILED_EXHAUSTED":
            counts["failed_exhausted"] += 1
    return counts


def process_outbox() -> int:
    max_attempts, base_backoff, max_backoff = load_retry_policy()
    cfg, _warnings = notify.load_env()
    configured, reason = notify.is_configured(cfg)

    notify.OUTBOX_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOCK_FILE, "a+", encoding="utf-8") as lf:
        try:
            fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({"status": "LOCKED_SKIPPED"}))
            return 0

        outbox = notify.load_outbox_unlocked()
        events = outbox.get("events", [])
        counts = compute_counts(events)

        if not configured:
            update_health("AWAITING_TELEGRAM_CONFIG", counts, reason, configured=False)
            print(json.dumps({"status": "AWAITING_TELEGRAM_CONFIG", "reason": reason, "counts": counts}))
            return 0

        now = dt.datetime.now(dt.timezone.utc)
        sent = 0
        failed = 0
        last_err = None

        for ev in events:
            if ev.get("delivery_status") not in ("PENDING", "RETRYING"):
                continue
            if parse_iso(ev.get("next_retry_at")) > now:
                continue

            ev["last_attempt_at"] = notify.now_utc_iso()
            ev["retry_count"] = int(ev.get("retry_count", 0)) + 1
            res = send_telegram_message(cfg, ev.get("message", ""))

            if res["ok"]:
                ev["delivery_status"] = "DELIVERED"
                ev["delivered_at"] = notify.now_utc_iso()
                ev["last_error_category"] = None
                ev["telegram_message_id"] = res.get("message_id")
                sent += 1
            else:
                failed += 1
                last_err = res["category"]
                ev["last_error_category"] = res["category"]
                if res.get("permanent"):
                    ev["delivery_status"] = "FAILED_PERMANENT"
                    ev["next_retry_at"] = None
                elif ev["retry_count"] >= max_attempts:
                    ev["delivery_status"] = "FAILED_EXHAUSTED"
                    ev["next_retry_at"] = None
                else:
                    delay = res.get("retry_after") or min(max_backoff, base_backoff * (2 ** (ev["retry_count"] - 1)))
                    ev["delivery_status"] = "RETRYING"
                    ev["next_retry_at"] = (now + dt.timedelta(seconds=int(delay))).isoformat()

        notify.atomic_write_json(OUTBOX_FILE, outbox)
        counts = compute_counts(events)
        health_status = "HEALTHY" if (counts["failed_permanent"] == 0 and counts["failed_exhausted"] == 0 and failed == 0) else "DEGRADED"
        update_health(health_status, counts, last_err, configured=True)
        print(json.dumps({"status": health_status, "sent": sent, "failed": failed, "counts": counts}))
        return 0


if __name__ == "__main__":
    sys.exit(process_outbox())
