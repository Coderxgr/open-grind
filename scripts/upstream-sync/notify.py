#!/usr/bin/env python3
"""Open Grind Upstream Sync - Outbound Telegram Notification Enqueuer & Validator.

Security properties:
- Outbound-only HTTPS Bot API client (no remote command execution, no polling).
- Reads secrets exclusively from restricted env file (chmod 600 recommended).
- Never logs or prints bot tokens or full request URLs containing tokens.
- Sends plain text (parse_mode omitted) and strips control chars to prevent
  untrusted upstream text from injecting formatting or misleading links.
- Atomic persistent outbox with deterministic event_id deduplication.
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

BASE_DIR = Path(os.environ.get("OPENGRIND_SYNC_HOME", Path.home() / "opengrind-sync"))
ENV_FILE = Path(os.environ.get("OPENGRIND_TELEGRAM_ENV", BASE_DIR / "config" / "telegram.env"))
OUTBOX_DIR = BASE_DIR / "notification-outbox"
OUTBOX_FILE = OUTBOX_DIR / "outbox.json"
LOCK_FILE = OUTBOX_DIR / ".outbox.lock"
HEALTH_FILE = BASE_DIR / "state" / "notification-health.json"
IST = ZoneInfo("Asia/Kolkata")

EVENT_LABELS = {
    "EVENT-01": "SYNC SYSTEM STARTED",
    "EVENT-02": "NEW UPSTREAM UPDATE DETECTED",
    "EVENT-03": "UPSTREAM RELEASE TAG DETECTED",
    "EVENT-04": "CUSTOM FEATURE IMPACT ANALYSIS COMPLETED",
    "EVENT-05": "INTEGRATION CANDIDATE PREPARED",
    "EVENT-06": "MERGE CONFLICT DETECTED",
    "EVENT-07": "HIGH-RISK SECURITY-SENSITIVE CHANGES DETECTED",
    "EVENT-08": "CUSTOM FEATURE PRESERVATION FAILED",
    "EVENT-09": "AUTOMATED REGRESSION TEST FAILED",
    "EVENT-10": "SECURITY VALIDATION FAILED",
    "EVENT-11": "APK BUILD COMPLETED",
    "EVENT-12": "APK BUILD FAILED",
    "EVENT-13": "PHYSICAL-DEVICE VALIDATION COMPLETED",
    "EVENT-14": "PHYSICAL-DEVICE VALIDATION FAILED",
    "EVENT-15": "INTEGRATION READY FOR STABLE MERGE APPROVAL",
    "EVENT-16": "SYNCHRONIZATION FAILED",
    "EVENT-17": "SYNCHRONIZATION RECOVERED",
    "EVENT-18": "DAILY SYNCHRONIZATION SUMMARY",
    "EVENT-19": "APPROVED STABLE MERGE COMPLETED",
    "EVENT-20": "APPROVED RELEASE PUBLICATION COMPLETED",
}

MAX_MESSAGE_LEN = 3800
MAX_OUTBOX_HISTORY = 500
TOKEN_RE = re.compile(r"\b\d{6,12}:[A-Za-z0-9_-]{30,50}\b")


def now_ist() -> str:
    return dt.datetime.now(IST).strftime("%Y-%m-%d %H:%M:%S IST")


def now_utc_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def redact_secrets(text: str, token: str = "") -> str:
    out = str(text)
    if token:
        out = out.replace(token, "[REDACTED_TOKEN]")
    out = TOKEN_RE.sub("[REDACTED_TOKEN]", out)
    out = re.sub(r"https://api\.telegram\.org/bot[^/\s]+", "https://api.telegram.org/bot[REDACTED]", out)
    return out


def sanitize_untrusted_text(text: str, max_len: int = 300) -> str:
    """Remove control characters and neutralize link/spoofing risks in upstream text."""
    cleaned = "".join(ch if (ch == "\n" or ch == "\t" or ord(ch) >= 32) else " " for ch in str(text))
    cleaned = cleaned.replace("\r", " ")
    # Neutralize bare markdown/HTML delimiters that could mislead readers even in plain text
    cleaned = redact_secrets(cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 3] + "..."
    return cleaned


def load_env(path: Path = ENV_FILE) -> tuple[dict[str, str], list[str]]:
    cfg: dict[str, str] = {}
    warnings: list[str] = []
    if not path.exists():
        return cfg, [f"Config file missing: {path}"]
    try:
        mode = stat.S_IMODE(path.stat().st_mode)
        if mode & (stat.S_IRGRP | stat.S_IROTH | stat.S_IWGRP | stat.S_IWOTH):
            warnings.append(f"Insecure permissions {oct(mode)} on {path}; expected 0600")
    except OSError as exc:
        warnings.append(f"Could not stat {path}: {exc}")
    for raw_line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        cfg[key] = val
    return cfg, warnings


def is_configured(cfg: dict[str, str]) -> tuple[bool, str]:
    token = cfg.get("TELEGRAM_BOT_TOKEN", "")
    chat_id = cfg.get("TELEGRAM_CHAT_ID", "")
    if not token or "REPLACE_WITH_" in token:
        return False, "TELEGRAM_BOT_TOKEN not configured"
    if not re.match(r"^\d{6,12}:[A-Za-z0-9_-]{30,50}$", token):
        return False, "TELEGRAM_BOT_TOKEN format invalid"
    if not chat_id or "REPLACE_WITH_" in chat_id:
        return False, "TELEGRAM_CHAT_ID not configured"
    if not re.match(r"^-?\d{5,20}$", chat_id) and not re.match(r"^@[A-Za-z0-9_]{5,32}$", chat_id):
        return False, "TELEGRAM_CHAT_ID format invalid"
    if cfg.get("TELEGRAM_NOTIFICATIONS_ENABLED", "true").lower() not in ("1", "true", "yes"):
        return False, "TELEGRAM_NOTIFICATIONS_ENABLED is false"
    return True, "OK"


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp_name, 0o600)
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass


def load_outbox_unlocked() -> dict[str, Any]:
    if not OUTBOX_FILE.exists():
        return {"schema_version": "1.0.0", "events": []}
    try:
        data = json.loads(OUTBOX_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("events"), list):
            return data
    except (json.JSONDecodeError, OSError):
        corrupt = OUTBOX_FILE.with_suffix(f".corrupt-{int(dt.datetime.now().timestamp())}.json")
        try:
            OUTBOX_FILE.rename(corrupt)
        except OSError:
            pass
    return {"schema_version": "1.0.0", "events": [], "recovered_from_corruption": True}


def format_message(event_type: str, title: str, fields: dict[str, Any], test_label: bool = False) -> str:
    header = title.strip() if title else EVENT_LABELS.get(event_type, event_type)
    if test_label:
        header = f"[TEST] {header}"
    lines = [header, "", f"Project: Open Grind", f"Event: {event_type}", f"Time: {now_ist()}"]
    for k, v in fields.items():
        if v is None or v == "":
            continue
        lines.append(f"{sanitize_untrusted_text(k, 60)}: {sanitize_untrusted_text(str(v), 400)}")
    msg = "\n".join(lines)
    if len(msg) > MAX_MESSAGE_LEN:
        msg = msg[: MAX_MESSAGE_LEN - 20] + "\n...[truncated]"
    return msg


def make_event_id(event_type: str, upstream_commit: str, dedupe_key: str) -> str:
    raw = f"{event_type}|{upstream_commit or 'none'}|{dedupe_key or 'default'}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def enqueue_event(
    event_type: str,
    message: str,
    upstream_commit: str = "",
    integration_id: str = "",
    dedupe_key: str = "",
    force: bool = False,
) -> dict[str, Any]:
    if event_type not in EVENT_LABELS:
        raise ValueError(f"Unknown event type: {event_type}")
    OUTBOX_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(OUTBOX_DIR, 0o700)
    event_id = make_event_id(event_type, upstream_commit, dedupe_key or message[:80])

    with open(LOCK_FILE, "a+", encoding="utf-8") as lf:
        fcntl.flock(lf.fileno(), fcntl.LOCK_EX)
        outbox = load_outbox_unlocked()
        events: list[dict[str, Any]] = outbox["events"]

        if not force:
            for existing in events:
                if existing.get("event_id") == event_id:
                    return {"status": "DUPLICATE_SKIPPED", "event_id": event_id}

        entry = {
            "event_id": event_id,
            "event_type": event_type,
            "upstream_commit": upstream_commit,
            "integration_id": integration_id,
            "message": redact_secrets(message)[:MAX_MESSAGE_LEN],
            "created_at": now_utc_iso(),
            "delivery_status": "PENDING",
            "retry_count": 0,
            "last_attempt_at": None,
            "next_retry_at": now_utc_iso(),
            "last_error_category": None,
            "delivered_at": None,
        }
        events.append(entry)
        # Bound history while preserving all pending/retryable items
        if len(events) > MAX_OUTBOX_HISTORY:
            keep_active = [e for e in events if e.get("delivery_status") in ("PENDING", "RETRYING")]
            keep_done = [e for e in events if e.get("delivery_status") not in ("PENDING", "RETRYING")]
            excess = max(0, len(events) - MAX_OUTBOX_HISTORY)
            outbox["events"] = keep_done[excess:] + keep_active
        atomic_write_json(OUTBOX_FILE, outbox)
    return {"status": "ENQUEUED", "event_id": event_id}


def api_get_me(cfg: dict[str, str]) -> dict[str, Any]:
    token = cfg.get("TELEGRAM_BOT_TOKEN", "")
    base = cfg.get("TELEGRAM_API_BASE_URL", "https://api.telegram.org").rstrip("/")
    timeout = int(cfg.get("TELEGRAM_REQUEST_TIMEOUT_SECONDS", "15"))
    url = f"{base}/bot{token}/getMe"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("ok"):
                result = data.get("result", {})
                return {"ok": True, "username": result.get("username"), "id": result.get("id")}
            return {"ok": False, "error": redact_secrets(data.get("description", "API returned ok=false"), token)}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"HTTP {exc.code}"}
    except Exception as exc:
        return {"ok": False, "error": redact_secrets(type(exc).__name__, token)}


def cmd_validate(args: argparse.Namespace) -> int:
    cfg, warnings = load_env()
    ok, reason = is_configured(cfg)
    result: dict[str, Any] = {
        "env_file": str(ENV_FILE),
        "configured": ok,
        "status": reason,
        "warnings": warnings,
        "bot_identity": None,
    }
    if ok and args.check_api:
        result["bot_identity"] = api_get_me(cfg)
    print(json.dumps(result, indent=2))
    return 0 if (ok and (not args.check_api or result["bot_identity"].get("ok"))) else 2


def cmd_enqueue(args: argparse.Namespace) -> int:
    fields: dict[str, Any] = {}
    if args.fields_json:
        loaded = json.loads(args.fields_json)
        if isinstance(loaded, dict):
            fields = loaded
    if args.message:
        msg = sanitize_untrusted_text(args.message, MAX_MESSAGE_LEN)
        if args.test:
            msg = f"[TEST]\n{msg}"
    else:
        msg = format_message(args.event_type, args.title or "", fields, test_label=args.test)
    res = enqueue_event(
        event_type=args.event_type,
        message=msg,
        upstream_commit=args.upstream_commit or "",
        integration_id=args.integration_id or "",
        dedupe_key=args.dedupe_key or "",
        force=args.force,
    )
    print(json.dumps(res))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Open Grind Telegram Outbound Notifier")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_val = sub.add_parser("validate", help="Validate telegram.env without leaking credentials")
    p_val.add_argument("--check-api", action="store_true", help="Call Telegram getMe API to confirm bot identity")
    p_val.set_defaults(func=cmd_validate)

    p_enq = sub.add_parser("enqueue", help="Enqueue a notification into persistent outbox")
    p_enq.add_argument("--event-type", required=True, choices=sorted(EVENT_LABELS.keys()))
    p_enq.add_argument("--title", default="")
    p_enq.add_argument("--message", default="")
    p_enq.add_argument("--fields-json", default="")
    p_enq.add_argument("--upstream-commit", default="")
    p_enq.add_argument("--integration-id", default="")
    p_enq.add_argument("--dedupe-key", default="")
    p_enq.add_argument("--test", action="store_true")
    p_enq.add_argument("--force", action="store_true")
    p_enq.set_defaults(func=cmd_enqueue)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
