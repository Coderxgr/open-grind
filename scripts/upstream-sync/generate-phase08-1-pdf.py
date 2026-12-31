#!/usr/bin/env python3
"""Generate clean, wrapped Phase 08.1 consolidated PDF report (no clipped text)."""

from __future__ import annotations

import json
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
OUT_PDF = BASE_DIR / "reports" / "Open-Grind-Phase-08-1-Final-Synchronization-Validation-Report.pdf"


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def esc(text: Any) -> str:
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def make_table(rows: list[list[Any]], col_widths: list[float], status_col: int | None = None, header_bg: str = "#0F172A") -> Table:
    t = Table(rows, colWidths=col_widths, repeatRows=1)
    style = TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(header_bg)),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.4),
        ("LEADING", (0, 0), (-1, -1), 9.4),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3.2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.2),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("WORDWRAP", (0, 0), (-1, -1), "CJK"),
    ])
    for r_idx in range(1, len(rows)):
        if r_idx % 2 == 0:
            style.add("BACKGROUND", (0, r_idx), (-1, r_idx), colors.HexColor("#F8FAFC"))
        if status_col is not None and len(rows[r_idx]) > status_col:
            item = rows[r_idx][status_col]
            raw = getattr(item, "text", str(item)).replace("<br/>", "_").replace(" ", "_")
            if "PASS_WITH_LIMITATIONS" in raw or "LIMITED" in raw or "BLOCKED" in raw or "PENDING" in raw:
                style.add("TEXTCOLOR", (status_col, r_idx), (status_col, r_idx), colors.HexColor("#B45309"))
            elif "NOT_EXECUTED" in raw:
                style.add("TEXTCOLOR", (status_col, r_idx), (status_col, r_idx), colors.HexColor("#475569"))
            elif "FAIL" in raw:
                style.add("TEXTCOLOR", (status_col, r_idx), (status_col, r_idx), colors.HexColor("#B91C1C"))
            elif "PASS" in raw or "VERIFIED" in raw or "HEALTHY" in raw:
                style.add("TEXTCOLOR", (status_col, r_idx), (status_col, r_idx), colors.HexColor("#15803D"))
    t.setStyle(style)
    return t


def main() -> int:
    state = load_json(BASE_DIR / "state" / "sync-state.json")
    health = load_json(BASE_DIR / "state" / "notification-health.json")
    matrix = load_json(BASE_DIR / "reports" / "phase08-test-matrix.json")
    features = load_json(BASE_DIR / "config" / "custom-features.json")
    s_sum = matrix.get("summary", {})

    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("H1", parent=styles["Heading1"], fontSize=15, spaceAfter=5, textColor=colors.HexColor("#0F172A"))
    h2 = ParagraphStyle("H2", parent=styles["Heading2"], fontSize=10.5, spaceBefore=8, spaceAfter=3, textColor=colors.HexColor("#1E3A8A"))
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=8.0, leading=10.8, spaceAfter=3.5)
    cell = ParagraphStyle("Cell", parent=styles["Normal"], fontSize=7.2, leading=9.0, wordWrap="CJK")
    cell_b = ParagraphStyle("CellB", parent=cell, fontName="Helvetica-Bold")
    cell_status = ParagraphStyle("CellS", parent=cell, fontName="Helvetica-Bold", fontSize=6.4, leading=8.0)

    def p(txt: Any, st: ParagraphStyle = cell) -> Paragraph:
        return Paragraph(esc(txt), st)

    def status_p(st: str) -> Paragraph:
        label = st.replace("PASS_WITH_LIMITATIONS", "PASS WITH<br/>LIMITATIONS").replace("NOT_EXECUTED", "NOT<br/>EXECUTED")
        return Paragraph(label, cell_status)

    doc = SimpleDocTemplate(
        str(OUT_PDF),
        pagesize=A4,
        leftMargin=13 * mm,
        rightMargin=13 * mm,
        topMargin=13 * mm,
        bottomMargin=13 * mm,
        title="Open Grind Phase 08.1 - Final Synchronization Validation Report",
    )
    elems: list[Any] = []

    elems.append(Paragraph("Open Grind Android — Phase 08.1 Final Validation Report", h1))
    elems.append(Paragraph(
        "<b>Task ID:</b> OPEN-GRIND-UPSTREAM-SYNC-FINAL-001 | "
        f"<b>Generated:</b> {esc(matrix.get('generated_at_ist', 'N/A'))} | "
        "<b>Final Status:</b> <font color='#B45309'><b>PASS WITH LIMITATIONS</b></font>",
        body,
    ))

    # Page 1: Executive Summary KV Table (all wrapped Paragraphs!)
    kv_rows = [
        ["Parameter", "Verified Value / Status"],
        [p("Custom Checkpoint", cell_b), p("5ff475a3dd6751997c433029b359e791410e38be (origin/main — unchanged)")],
        [p("Upstream Commit", cell_b), p("433dfcaae02d6cccaa0e4658a924487d813e7128 (upstream/main, tag v0.1.0-rc.3)")],
        [p("Merge Base", cell_b), p("133fbf01bac0bda06f1f41fc16a7f1956ed45218 (ec1ad42ee is ancestor)")],
        [p("Integration Branch", cell_b), p("integration/upstream-20261229-433dfcaae (isolated Pi worktree; MERGE_HEAD intact)")],
        [p("Pi Staged Tree SHA", cell_b), p("746c07f59818bdc0944933f37499c7e53ac10e8f (70 files, +1061 / -170, 0 .rs, 0 deleted)")],
        [p("Windows Tree", cell_b), p("PENDING_WINDOWS_REPRODUCTION (D:\\Asus\\open-grind not mounted on Pi)")],
        [p("Protected Identity", cell_b), p("org.opengrind | VersionName: 0.1.0-rc.2.1 | VersionCode: 13000 (verified in source config)")],
        [p("Conflicts", cell_b), p("5 reported / 5 resolved / 0 unresolved (silent auto-merge versionCode 14000 -> 13000 reverted)")],
        [p("Feature Registry", cell_b), p(f"{len(features.get('features', []))} feature groups, {len(features.get('bug_fixes', []))} custom bug fixes (38-Req Matrix separate)")],
        [p("Remotes (Read-Only)", cell_b), p("origin: ssh://git@git.opengrind.org/Coderx/open-grind.git (push=DISABLED_READ_ONLY); upstream push=DISABLED_READ_ONLY")],
        [p("Primary / Secondary Storage", cell_b), p("/dev/sda2 (917G, 646G free). Secondary 1 TB SSD NOT detected/mounted (same-device backup only).")],
        [p("Telegram Status", cell_b), p(f"{health.get('status', 'UNKNOWN')} (@pipilot7_bot; 9 alerts + PDF msg_id=2202 delivered; 0 failed)")],
        [p("Daily Summary (21:00 IST)", cell_b), p("Timer enabled/active; dry-run OK; first actual scheduled fire pending (Wed 2026-12-30 21:00 IST)")],
        [p("Test Matrix (58 total)", cell_b), p(f"PASS={s_sum.get('passed', 0)}, PASS_WITH_LIMITATIONS={s_sum.get('pass_with_limitations', 0)}, FAIL={s_sum.get('failed', 0)}, BLOCKED={s_sum.get('blocked', 0)}, NOT_EXECUTED={s_sum.get('not_executed', 0)}")],
        [p("Approvals & Promotion", cell_b), p("Merge commit: PENDING_USER_APPROVAL | Stable promotion: PENDING_WINDOWS_AND_DEVICE_GATES | No auto-commit/push/publish")],
    ]
    elems.append(make_table(kv_rows, [46 * mm, 138 * mm]))

    elems.append(Paragraph("SYNC-20 Semantic Conflict Resolution (5/5 Resolved)", h2))
    c_rows = [
        ["ID", "File Path", "Status", "Semantic Resolution"],
        [p("CONFLICT-01", cell_b), p("package.json"), "PASS", p("Preserved version 0.1.0-rc.2.1 (rejected upstream 0.1.0-rc.4-dev). Exact match with 5ff475a3d.")],
        [p("CONFLICT-02", cell_b), p("src-tauri/tauri.conf.json"), "PASS", p("Preserved org.opengrind, 0.1.0-rc.2.1, and reverted silent auto-merge android.versionCode 14000 -> 13000.")],
        [p("CONFLICT-03", cell_b), p("src-tauri/Cargo.toml"), "PASS", p("Preserved version 0.1.0-rc.2.1 (grindr = 0.39 already identical in both parents).")],
        [p("CONFLICT-04", cell_b), p("src-tauri/Cargo.lock"), "PASS", p("Preserved open-grind 0.1.0-rc.2.1 (zero transitive dependency diffs vs 5ff475a3d).")],
        [p("CONFLICT-05", cell_b), p("src/lib/grid/grid-state.svelte.ts"), "PASS", p("Merged custom session-lost/error imports (asAppError, callMethod, clearSessionError, signOutIfSessionLost) with upstream isProfileViewable + pagination/samePlace fixes.")],
    ]
    elems.append(make_table(c_rows, [23 * mm, 46 * mm, 16 * mm, 99 * mm], status_col=2))

    elems.append(Paragraph("Scheduler & Backup Reconciliation (Execution vs Config)", h2))
    sch_rows = [
        ["Component", "Config", "Actual Execution Evidence", "Reboot / Redundancy"],
        [p("opengrind-sync-notify.timer", cell_b), p("Every 2 min"), p("VERIFIED scheduled run (2026-12-29 22:38:30 IST, HEALTHY)"), p("Linger=yes (actual reboot NOT tested)")],
        [p("opengrind-upstream-sync.timer", cell_b), p("00/06/12/18 IST, Persistent=true"), p("Manual run only (22:03:52 IST); first scheduled fire Wed 00:00 IST"), p("Linger=yes (actual reboot NOT tested)")],
        [p("opengrind-sync-summary.timer", cell_b), p("21:00 IST, Persistent=true"), p("Dry-run only; first scheduled fire Wed 21:00 IST"), p("Linger=yes (actual reboot NOT tested)")],
        [p("Backups (/dev/sda2)", cell_b), p("SHA-256 + restore test"), p("VERIFIED same-device backup (20261229-223246, secrets excluded)"), p("Secondary 1 TB SSD PENDING (not attached)")],
    ]
    elems.append(make_table(sch_rows, [45 * mm, 36 * mm, 59 * mm, 44 * mm]))

    elems.append(Paragraph("Pending Windows & Device Gates (SYNC-21..24)", h2))
    win_rows = [
        ["Gate", "Status", "Required Action on Windows (D:\\Asus\\open-grind) / Device"],
        [p("SYNC-21 Regression", cell_b), "NOT_EXECUTED", p("Run Vitest, TS, ESLint, Kotlin, cargo test/fmt/clippy (baseline 777/0/1), frontend build, i18n checks.")],
        [p("SYNC-22 Security", cell_b), "NOT_EXECUTED", p("Static review complete; run gitleaks, trivy, semgrep, osv-scanner, cargo audit/deny, bun audit & SBOM.")],
        [p("SYNC-23 APK Build", cell_b), "NOT_EXECUTED", p("Build dev arm64-v8a APK (SDK 10.0.26100.0 / MSVC 14.44.35207 / NASM 2.16.03) and verify signature + 13000.")],
        [p("SYNC-24 Device", cell_b), "NOT_EXECUTED", p("Non-destructive Xiaomi POCO X8 Pro Max validation (0 adb devices on Pi). Never uninstall or clear data.")],
    ]
    elems.append(make_table(win_rows, [32 * mm, 24 * mm, 128 * mm], status_col=1))

    # Page 2: SYNC-01..30 Matrix
    elems.append(PageBreak())
    elems.append(Paragraph("Synchronization Test Matrix (SYNC-01 .. SYNC-30)", h2))
    s_rows: list[list[Any]] = [["ID", "Test Description", "Status", "Evidence"]]
    for t in matrix.get("sync_tests", []):
        s_rows.append([p(t["id"], cell_b), p(t["description"]), status_p(t["status"]), p(t["evidence"])])
    elems.append(make_table(s_rows, [18 * mm, 48 * mm, 26 * mm, 92 * mm], status_col=2))

    # Page 3: TG-01..28 Matrix
    elems.append(PageBreak())
    elems.append(Paragraph("Telegram Notification Test Matrix (TG-01 .. TG-28)", h2))
    tg_rows: list[list[Any]] = [["ID", "Test Description", "Status", "Evidence"]]
    for t in matrix.get("telegram_tests", []):
        tg_rows.append([p(t["id"], cell_b), p(t["description"]), status_p(t["status"]), p(t["evidence"])])
    elems.append(make_table(tg_rows, [18 * mm, 50 * mm, 24 * mm, 92 * mm], status_col=2))

    elems.append(Spacer(1, 6))
    elems.append(Paragraph(
        "<b>Security Notice:</b> Live Telegram bot tokens, chat IDs, private SSH keys, fork tokens, and signing credentials "
        "are strictly excluded from this report. Separate 38-Requirement Pending Work Traceability Matrix preserved unchanged.",
        body,
    ))

    OUT_PDF.parent.mkdir(parents=True, exist_ok=True)
    doc.build(elems)
    print(f"PDF_OK: {OUT_PDF} ({OUT_PDF.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
