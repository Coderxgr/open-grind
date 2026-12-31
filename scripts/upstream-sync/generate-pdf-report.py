#!/usr/bin/env python3
"""Generate consolidated Phase 08 PDF report using ReportLab."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

BASE_DIR = Path.home() / "opengrind-sync"
OUT_PDF = BASE_DIR / "reports" / "Open-Grind-Raspberry-Pi-Upstream-Sync-and-Telegram-Report.pdf"


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def make_table(rows: list[list[str]], col_widths: list[float], header_bg: str = "#1E293B") -> Table:
    t = Table(rows, colWidths=col_widths, repeatRows=1)
    style = TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(header_bg)),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("LEADING", (0, 0), (-1, -1), 9.5),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ])
    for r_idx in range(1, len(rows)):
        if r_idx % 2 == 0:
            style.add("BACKGROUND", (0, r_idx), (-1, r_idx), colors.HexColor("#F8FAFC"))
        status_cell = str(rows[r_idx][2]) if len(rows[r_idx]) >= 3 else ""
        if status_cell == "PASS":
            style.add("TEXTCOLOR", (2, r_idx), (2, r_idx), colors.HexColor("#15803D"))
        elif status_cell == "PASS_WITH_LIMITATIONS":
            style.add("TEXTCOLOR", (2, r_idx), (2, r_idx), colors.HexColor("#B45309"))
        elif status_cell == "FAIL":
            style.add("TEXTCOLOR", (2, r_idx), (2, r_idx), colors.HexColor("#B91C1C"))
        elif status_cell == "BLOCKED":
            style.add("TEXTCOLOR", (2, r_idx), (2, r_idx), colors.HexColor("#B45309"))
    t.setStyle(style)
    return t


def esc(text: Any) -> str:
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def main() -> int:
    state = load_json(BASE_DIR / "state" / "sync-state.json")
    health = load_json(BASE_DIR / "state" / "notification-health.json")
    matrix = load_json(BASE_DIR / "reports" / "phase08-test-matrix.json")
    features = load_json(BASE_DIR / "config" / "custom-features.json")
    impacts = sorted((BASE_DIR / "reports").glob("impact-*.json"))
    latest_impact = load_json(impacts[-1]) if impacts else {}

    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("H1", parent=styles["Heading1"], fontSize=16, spaceAfter=6, textColor=colors.HexColor("#0F172A"))
    h2 = ParagraphStyle("H2", parent=styles["Heading2"], fontSize=11.5, spaceBefore=10, spaceAfter=4, textColor=colors.HexColor("#1E3A8A"))
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=8.5, leading=11.5, spaceAfter=4)
    small = ParagraphStyle("Small", parent=styles["Normal"], fontSize=7.2, leading=9.2)

    doc = SimpleDocTemplate(
        str(OUT_PDF),
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title="Open Grind Phase 08 - Raspberry Pi Upstream Sync & Telegram Report",
    )
    elems: list[Any] = []

    elems.append(Paragraph("Open Grind Android — Phase 08 Completion Report", h1))
    elems.append(Paragraph(
        "<b>Raspberry Pi 5 Automated Upstream Synchronization, Custom Feature Preservation &amp; Telegram Notification System</b><br/>"
        f"Task ID: OPEN-GRIND-UPSTREAM-SYNC-RPI-001 | Generated: {esc(matrix.get('generated_at_ist', 'N/A'))} | "
        "Overall Status: <b>PASS WITH LIMITATIONS</b>",
        body,
    ))
    elems.append(Spacer(1, 4))

    s_sum = matrix.get("summary", {})
    kv_rows = [
        ["Parameter", "Verified Value / Status"],
        ["Raspberry Pi Host / OS", "raspberrypi5 (aarch64) — Debian GNU/Linux 13 (trixie), Kernel 6.18.34+rpt-rpi-2712, Linger=yes"],
        ["Storage Status", "Primary /dev/sda2 (917G, ~646G free). Secondary backup 1 TB SSD NOT currently detected/mounted."],
        ["Existing Services", "Preserved untouched (autolink, linux-continuity, wzml-x-asus and system bots active)"],
        ["Origin Repository", "ssh://git@git.opengrind.org/Coderx/open-grind.git (SSH READ-ONLY; push DISABLED_READ_ONLY; checkpoint verified)"],
        ["Approved Custom Checkpoint", esc(state.get("approved_custom_checkpoint", "PENDING_APPROVAL"))],
        ["Upstream Repository", "https://git.opengrind.org/open-grind/open-grind (READ-ONLY, push DISABLED_READ_ONLY)"],
        ["Upstream Default Branch", esc(state.get("upstream_default_branch", "main"))],
        ["Historical Base Commit", "ec1ad42ee36551af0b800b62afccaf0a8f7e2692 (feat/phase-01-privacy-security-app-lock)"],
        ["Latest Fetched Upstream", esc(state.get("latest_fetched_upstream_commit", "N/A"))],
        ["First Real Upstream Diff", f"{latest_impact.get('new_commit_count', 0)} commits, {latest_impact.get('changed_files_count', 0)} files, tags={', '.join(latest_impact.get('release_tags', [])) or 'None'}, Risk={latest_impact.get('risk_level', 'N/A')}"],
        ["Affected Custom Items", f"{len(latest_impact.get('affected_custom_features', []))} feature groups, {len(latest_impact.get('affected_bug_fixes', []))} bug fixes"],
        ["Protected Identity", "org.opengrind | Version 0.1.0-rc.2.1 | versionCode 13000 (auto-adopt upstream disabled)"],
        ["Systemd Timers (user)", "00/06/12/18:00 IST (sync), every 2m (outbox), 21:00 IST (daily summary) — Persistent=true"],
        ["Telegram Status", f"{esc(health.get('status', 'UNKNOWN'))} (pending={health.get('counts', {}).get('pending', 0)}, delivered={health.get('counts', {}).get('delivered', 0)}, failed={health.get('counts', {}).get('failed_permanent', 0) + health.get('counts', {}).get('failed_exhausted', 0)})"],
        ["Test Matrix Summary", f"SYNC={s_sum.get('total_sync', 0)}, TG={s_sum.get('total_telegram', 0)} | PASS={s_sum.get('passed', 0)}, PASS_WITH_LIMITATIONS={s_sum.get('pass_with_limitations', 0)}, FAIL={s_sum.get('failed', 0)}, BLOCKED={s_sum.get('blocked', 0)}, NOT_EXECUTED={s_sum.get('not_executed', 0)}"],
        ["38-Req Traceability Matrix", "Preserved separately; Phase 08 requirements tracked independently without renumbering."],
    ]
    t_kv = Table(kv_rows, colWidths=[52 * mm, 130 * mm])
    t_kv.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTNAME", (0, 1), (0, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.8),
        ("LEADING", (0, 0), (-1, -1), 10),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
    ]))
    elems.append(t_kv)

    elems.append(Paragraph("SYNC-20 Conflict Resolution Summary (5/5 Resolved, No Auto-Commit)", h2))
    c_rows = [
        ["ID", "File Path", "Status", "Semantic Resolution"],
        ["CONFLICT-01", "package.json", "PASS", Paragraph("Preserved approved version 0.1.0-rc.2.1 (rejected upstream 0.1.0-rc.4-dev).", small)],
        ["CONFLICT-02", "src-tauri/tauri.conf.json", "PASS", Paragraph("Preserved org.opengrind / 0.1.0-rc.2.1 and reverted silent auto-merge android.versionCode 14000 to 13000.", small)],
        ["CONFLICT-03", "src-tauri/Cargo.toml", "PASS", Paragraph("Preserved version 0.1.0-rc.2.1 (grindr = 0.39 already identical in both parents).", small)],
        ["CONFLICT-04", "src-tauri/Cargo.lock", "PASS", Paragraph("Preserved open-grind 0.1.0-rc.2.1 (zero transitive dependency diffs vs 5ff475a3d).", small)],
        ["CONFLICT-05", "src/lib/grid/grid-state.svelte.ts", "PASS", Paragraph("Merged custom session-lost/error imports (asAppError, callMethod, clearSessionError, signOutIfSessionLost) with upstream isProfileViewable + pagination/samePlace fixes.", small)],
    ]
    elems.append(make_table(c_rows, [23 * mm, 47 * mm, 16 * mm, 96 * mm]))
    elems.append(Spacer(1, 4))

    elems.append(Paragraph("Honest Blockers & Required User Actions", h2))
    blockers = []
    if health.get("status") != "HEALTHY":
        blockers.append(
            "Telegram Bot Credentials: Ensure config/telegram.env (mode 0600) has a valid dedicated bot token and chat ID, verify with notify.py validate --check-api, and confirm live delivery (TG-02, TG-03, TG-04)."
        )
    if not state.get("approved_custom_checkpoint"):
        blockers.append(
            "Fork Auth & Approved Custom Checkpoint: Authenticate Coderx/open-grind and export the approved Windows checkpoint."
        )
    blockers.extend([
        "Windows Integration & Validation (SYNC-20..24): Conflicts 5/5 are resolved & staged on the Pi isolated worktree (no auto-commit). Reproduce on Windows D:\\Asus\\open-grind, then run regression tests, security gates (gitleaks, trivy, semgrep, osv-scanner, cargo audit/deny, bun audit), dev arm64-v8a APK build (SDK 10.0.26100.0 / MSVC 14.44.35207 / NASM 2.16.03), and Xiaomi POCO X8 Pro Max checks.",
        "Secondary Backup 1 TB SSD: Currently only /dev/sda is visible in lsblk; attach/mount the second SSD and point OPENGRIND_BACKUP_DIR to it.",
        "Approvals Required: Merge commit approval and stable branch promotion approval remain pending until Windows & device gates pass.",
    ])
    for idx, b in enumerate(blockers, 1):
        elems.append(Paragraph(esc(f"{idx}. {b}"), body))

    elems.append(PageBreak())
    elems.append(Paragraph("Synchronization Test Matrix (SYNC-01 .. SYNC-30)", h2))
    s_rows = [["ID", "Test Description", "Status", "Evidence"]]
    for t in matrix.get("sync_tests", []):
        s_rows.append([t["id"], Paragraph(esc(t["description"]), small), t["status"], Paragraph(esc(t["evidence"]), small)])
    elems.append(make_table(s_rows, [19 * mm, 56 * mm, 24 * mm, 83 * mm]))

    elems.append(PageBreak())
    elems.append(Paragraph("Telegram Notification Test Matrix (TG-01 .. TG-28)", h2))
    tg_rows = [["ID", "Test Description", "Status", "Evidence"]]
    for t in matrix.get("telegram_tests", []):
        tg_rows.append([t["id"], Paragraph(esc(t["description"]), small), t["status"], Paragraph(esc(t["evidence"]), small)])
    elems.append(make_table(tg_rows, [19 * mm, 58 * mm, 24 * mm, 81 * mm]))

    elems.append(Spacer(1, 6))
    elems.append(Paragraph(
        f"Custom Feature Registry: {len(features.get('features', []))} feature groups + {len(features.get('bug_fixes', []))} custom bug fixes registered. "
        "Note: Live Telegram bot tokens are strictly excluded from this report.",
        body,
    ))

    OUT_PDF.parent.mkdir(parents=True, exist_ok=True)
    doc.build(elems)
    print(f"PDF generated: {OUT_PDF} ({OUT_PDF.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
