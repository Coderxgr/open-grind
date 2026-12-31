#!/usr/bin/env python3
"""Open Grind Upstream Sync - Deterministic Upstream Change Analyzer.

Reads ONLY Git metadata/diffs from the bare repo. Never executes upstream code,
build scripts, CI workflows, or Git hooks.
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

BASE_DIR = Path(os.environ.get("OPENGRIND_SYNC_HOME", Path.home() / "opengrind-sync"))
FEATURES_FILE = BASE_DIR / "config" / "custom-features.json"
POLICY_FILE = BASE_DIR / "config" / "sync-policy.json"
IST = ZoneInfo("Asia/Kolkata")


def run_git(repo: Path, *args: str) -> str:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    return subprocess.check_output(
        ["git", "-C", str(repo), *args],
        text=True,
        stderr=subprocess.DEVNULL,
        env=env,
    )


def matches_prefix(path: str, patterns: list[str]) -> bool:
    for pat in patterns:
        if path == pat or path.startswith(pat):
            return True
    return False


def classify_change(changed_files: list[str], policy: dict[str, Any]) -> tuple[str, list[str]]:
    risk_cfg = policy.get("risk_classification", {})
    high_hits = [f for f in changed_files if matches_prefix(f, risk_cfg.get("HIGH", []))]
    mod_hits = [f for f in changed_files if matches_prefix(f, risk_cfg.get("MODERATE", []))]
    if high_hits:
        return "HIGH", high_hits
    if mod_hits:
        return "MODERATE", []
    return "LOW", []


def find_affected_features(changed_files: list[str], registry: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    affected_features = []
    affected_fixes = []
    tests: set[str] = set()

    for feat in registry.get("features", []):
        paths = list(feat.get("source_modules", [])) + list(feat.get("native_components", []))
        hits = [f for f in changed_files if matches_prefix(f, paths)]
        if hits:
            affected_features.append({"id": feat["id"], "name": feat["name"], "risk": feat["risk_if_touched"], "matched_files": hits[:10]})
            for t in feat.get("regression_tests", []):
                tests.add(t)

    for fix in registry.get("bug_fixes", []):
        hits = [f for f in changed_files if matches_prefix(f, fix.get("source_modules", []))]
        if hits:
            affected_fixes.append({"id": fix["id"], "name": fix["name"], "risk": fix["risk_if_touched"], "matched_files": hits[:10]})
            for t in fix.get("regression_tests", []):
                tests.add(t)

    return affected_features, affected_fixes, sorted(tests)


def analyze(repo: Path, prev_sha: str, new_sha: str, output_json: Path, output_md: Path) -> dict[str, Any]:
    registry = json.loads(FEATURES_FILE.read_text(encoding="utf-8"))
    policy = json.loads(POLICY_FILE.read_text(encoding="utf-8"))

    commit_count = int(run_git(repo, "rev-list", "--count", f"{prev_sha}..{new_sha}").strip())
    log_raw = run_git(repo, "log", "--format=%H|%h|%s", f"{prev_sha}..{new_sha}")
    commits = []
    for line in log_raw.splitlines():
        parts = line.split("|", 2)
        if len(parts) == 3:
            commits.append({"sha": parts[0], "short_sha": parts[1], "subject": parts[2]})

    ns_raw = run_git(repo, "diff", "--name-status", f"{prev_sha}..{new_sha}")
    added, modified, removed, renamed, all_files = [], [], [], [], []
    for line in ns_raw.splitlines():
        if not line.strip():
            continue
        cols = line.split("\t")
        status = cols[0]
        if status.startswith("R") and len(cols) >= 3:
            renamed.append(f"{cols[1]} -> {cols[2]}")
            all_files.append(cols[2])
        elif len(cols) >= 2:
            path = cols[1]
            all_files.append(path)
            if status.startswith("A"):
                added.append(path)
            elif status.startswith("D"):
                removed.append(path)
            else:
                modified.append(path)

    tags_raw = run_git(repo, "tag", "--points-at", new_sha).strip()
    release_tags = [t for t in tags_raw.splitlines() if t]
    # Also find any tags introduced in range
    try:
        range_tags = run_git(repo, "log", "--decorate=short", "--format=%D", f"{prev_sha}..{new_sha}")
        for line in range_tags.splitlines():
            for token in line.split(","):
                token = token.strip()
                if token.startswith("tag: "):
                    t = token[5:]
                    if t not in release_tags:
                        release_tags.append(t)
    except Exception:
        pass

    categories = {
        "dependencies": [f for f in all_files if f in ("package.json", "bun.lock", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "deny.toml", "flake.lock")],
        "api_contracts": [f for f in all_files if f.startswith("docs/lib/openapi") or f.startswith("src/lib/api/") or f.startswith("src-tauri/src/api/")],
        "auth_and_session": [f for f in all_files if "auth" in f or "current-session" in f or "session" in f],
        "native_rust": [f for f in all_files if f.startswith("src-tauri/") and f.endswith(".rs")],
        "kotlin_android": [f for f in all_files if f.endswith(".kt") or f.startswith("src-tauri/android-logic/")],
        "android_manifest": [f for f in all_files if "AndroidManifest.xml" in f or f.endswith("tauri.conf.json")],
        "ui_and_svelte": [f for f in all_files if f.endswith(".svelte") or f.endswith(".css")],
        "settings": [f for f in all_files if "/settings/" in f],
        "storage_and_schema": [f for f in all_files if "storage" in f or "app-data" in f or "preferences" in f],
        "localization": [f for f in all_files if f.startswith("src/lib/i18n/")],
        "build_config": [f for f in all_files if f in ("vite.config.mjs", "tsconfig.json", "package.json", "src-tauri/Cargo.toml") or f.startswith("scripts/")],
        "security_sensitive": [],
        "license": [f for f in all_files if "LICENSE" in f.upper() or "COPYING" in f.upper()],
        "ci_workflows": [f for f in all_files if f.startswith(".forgejo/workflows/") or f.startswith(".github/workflows/") or f.startswith("ci/")],
    }

    risk_level, high_hits = classify_change(all_files, policy)
    categories["security_sensitive"] = high_hits
    affected_features, affected_fixes, required_tests = find_affected_features(all_files, registry)

    report = {
        "schema_version": "1.0.0",
        "generated_at_ist": dt.datetime.now(IST).strftime("%Y-%m-%d %H:%M:%S IST"),
        "previous_upstream_commit": prev_sha,
        "latest_upstream_commit": new_sha,
        "new_commit_count": commit_count,
        "release_tags": release_tags,
        "risk_level": risk_level,
        "changed_files_count": len(all_files),
        "added_files": added,
        "modified_files": modified,
        "removed_files": removed,
        "renamed_files": renamed,
        "categories": categories,
        "affected_custom_features": affected_features,
        "affected_bug_fixes": affected_fixes,
        "required_regression_tests": required_tests,
        "commits": commits,
        "security_note": "Read-only static Git diff analysis. Untrusted upstream code was NOT executed.",
    }

    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(json.dumps(report, indent=2), encoding="utf-8")

    md = [
        "# Upstream Change Impact Report",
        "",
        f"- **Generated (IST):** {report['generated_at_ist']}",
        f"- **Previous Upstream Commit:** `{prev_sha}`",
        f"- **Latest Upstream Commit:** `{new_sha}`",
        f"- **New Commit Count:** {commit_count}",
        f"- **Release Tags in Range:** {', '.join(release_tags) if release_tags else 'None'}",
        f"- **Risk Classification:** **{risk_level}**",
        f"- **Changed Files:** {len(all_files)} (added={len(added)}, modified={len(modified)}, removed={len(removed)}, renamed={len(renamed)})",
        f"- **Affected Custom Features:** {len(affected_features)}",
        f"- **Affected Custom Bug Fixes:** {len(affected_fixes)}",
        "",
        "## Security Note",
        "Read-only static Git metadata analysis only. No upstream scripts, hooks, or workflows were executed.",
        "",
        "## Affected Custom Features",
    ]
    if affected_features:
        for af in affected_features:
            md.append(f"- `{af['id']}` **{af['name']}** (risk: {af['risk']}) — files: `{', '.join(af['matched_files'])}`")
    else:
        md.append("- None matched directly (still verify indirect behavior changes).")

    md.extend(["", "## Affected Custom Bug Fixes"])
    if affected_fixes:
        for bf in affected_fixes:
            md.append(f"- `{bf['id']}` **{bf['name']}** (risk: {bf['risk']}) — files: `{', '.join(bf['matched_files'])}`")
    else:
        md.append("- None matched directly.")

    md.extend(["", "## Category Summary"])
    for k, vals in categories.items():
        md.append(f"- **{k}:** {len(vals)}")

    md.extend(["", "## Required Regression Tests"])
    for t in required_tests:
        md.append(f"- `{t}`")

    md.extend(["", "## Commit Summaries"])
    for c in commits[:100]:
        md.append(f"- `{c['short_sha']}` {c['subject']}")

    output_md.write_text("\n".join(md) + "\n", encoding="utf-8")
    return report


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--repo", required=True)
    p.add_argument("--prev", required=True)
    p.add_argument("--new", required=True)
    p.add_argument("--out-json", required=True)
    p.add_argument("--out-md", required=True)
    args = p.parse_args()
    rep = analyze(Path(args.repo), args.prev, args.new, Path(args.out_json), Path(args.out_md))
    print(json.dumps({
        "risk_level": rep["risk_level"],
        "new_commit_count": rep["new_commit_count"],
        "changed_files_count": rep["changed_files_count"],
        "affected_custom_features": len(rep["affected_custom_features"]),
        "affected_bug_fixes": len(rep["affected_bug_fixes"]),
        "release_tags": rep["release_tags"],
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())
