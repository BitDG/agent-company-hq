"""[1:1 契约对账脚本] 对比 Python CompanyDataCollector 与纯 Rust hq-dump 在真实磁盘上的输出一致性。"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.collector import CompanyDataCollector


def run_rust_dump(bin_path: Path, extra_args: list[str] | None = None) -> dict[str, Any]:
    cmd = [str(bin_path)] + (extra_args or [])
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Rust hq-dump failed ({proc.returncode}): {proc.stderr}")
    return json.loads(proc.stdout)


def main() -> int:
    rust_bin = ROOT / "src-tauri" / "target" / "release" / "hq-dump.exe"
    if not rust_bin.exists():
        rust_bin = ROOT / "src-tauri" / "target" / "debug" / "hq-dump.exe"
    if not rust_bin.exists():
        print(f"[ERROR] 找不到 Rust hq-dump.exe: {rust_bin}", file=sys.stderr)
        return 2

    py_collector = CompanyDataCollector()
    py_snap = json.loads(py_collector.collect().model_dump_json())
    rs_snap = run_rust_dump(rust_bin)

    mismatches: list[str] = []

    def check(label: str, py_val: Any, rs_val: Any) -> None:
        if py_val != rs_val:
            mismatches.append(f"{label}: Python={py_val!r} != Rust={rs_val!r}")
        else:
            print(f"  [OK] {label}: {rs_val!r}")

    print("=== 1. 顶级 JSON Schema 键一致性 ===")
    check("Top-level keys", sorted(py_snap.keys()), sorted(rs_snap.keys()))
    check("Summary keys", sorted(py_snap["summary"].keys()), sorted(rs_snap["summary"].keys()))
    check("summary.companyName", py_snap["summary"]["companyName"], rs_snap["summary"]["companyName"])
    check("BossDecisions keys", sorted(py_snap["bossDecisions"].keys()), sorted(rs_snap["bossDecisions"].keys()))

    print("=== 2. 13 位常驻员工 1:1 核验 ===")
    py_agent_ids = [a["id"] for a in py_snap["agents"]]
    rs_agent_ids = [a["id"] for a in rs_snap["agents"]]
    check("Agent IDs (order & count)", py_agent_ids, rs_agent_ids)
    check("Agent field keys", sorted(py_snap["agents"][0].keys()), sorted(rs_snap["agents"][0].keys()))
    py_states = {a["id"]: a["workState"] for a in py_snap["agents"]}
    rs_states = {a["id"]: a["workState"] for a in rs_snap["agents"]}
    check("Agent workStates", py_states, rs_states)

    print("=== 3. 老板待决策台 5 大决策源 ===")
    py_b, rs_b = py_snap["bossDecisions"], rs_snap["bossDecisions"]
    check("bossDecisions.pendingCount", py_b["pendingCount"], rs_b["pendingCount"])
    check("bossDecisions.hasUrgent", py_b["hasUrgent"], rs_b["hasUrgent"])
    check("proposals IDs", [x["id"] for x in py_b["proposals"]], [x["id"] for x in rs_b["proposals"]])
    check("inboxAndBudgets IDs", [x["id"] for x in py_b["inboxAndBudgets"]], [x["id"] for x in rs_b["inboxAndBudgets"]])
    check("freezeAlerts slugs", [x["slug"] for x in py_b["freezeAlerts"]], [x["slug"] for x in rs_b["freezeAlerts"]])
    check("unregisteredProjects7d", py_b["unregisteredProjects7d"], rs_b["unregisteredProjects7d"])
    check("focusDriftWarning", py_b["focusDriftWarning"], rs_b["focusDriftWarning"])
    check("retroDigests count", len(py_b["retroDigests"]), len(rs_b["retroDigests"]))
    check("p0FocusItems slugs", [x["slug"] for x in py_b["p0FocusItems"]], [x["slug"] for x in rs_b["p0FocusItems"]])

    print("=== 4. 双引擎统计与公司资产计数 ===")
    py_eng = {e["engine"]: e for e in py_snap["summary"]["engines"]}
    rs_eng = {e["engine"]: e for e in rs_snap["summary"]["engines"]}
    for eng_id in ("codex", "antigravity"):
        check(f"{eng_id}.available", py_eng[eng_id]["available"], rs_eng[eng_id]["available"])
        check(f"{eng_id}.totalSessions", py_eng[eng_id]["totalSessions"], rs_eng[eng_id]["totalSessions"])
        check(f"{eng_id}.active24h", py_eng[eng_id]["active24h"], rs_eng[eng_id]["active24h"])
        check(f"{eng_id}.skillCount", py_eng[eng_id]["skillCount"], rs_eng[eng_id]["skillCount"])
        check(f"{eng_id}.mcpCount", py_eng[eng_id]["mcpCount"], rs_eng[eng_id]["mcpCount"])

    check("skills count", len(py_snap["skills"]), len(rs_snap["skills"]))
    check("mcps count", len(py_snap["mcps"]), len(rs_snap["mcps"]))
    check("projects count", len(py_snap["projects"]), len(rs_snap["projects"]))
    check("docBudgets count", len(py_snap["docBudgets"]), len(rs_snap["docBudgets"]))
    check("retroLogs count", len(py_snap["retroLogs"]), len(rs_snap["retroLogs"]))
    check("gameStudioModules count", len(py_snap["gameStudioModules"]), len(rs_snap["gameStudioModules"]))
    check("spawnLinks count", len(py_snap["spawnLinks"]), len(rs_snap["spawnLinks"]))

    print("=== 5. 白名单文档全文一致性 ===")
    for doc_id in ("doc:policy", "doc:freeze", "doc:game-studio"):
        py_doc = py_collector.get_document(doc_id)
        assert py_doc is not None, f"Python missing {doc_id}"
        rs_doc = run_rust_dump(rust_bin, ["--doc", doc_id])
        check(f"doc[{doc_id}].sizeBytes", py_doc.sizeBytes, rs_doc["sizeBytes"])
        check(f"doc[{doc_id}].content_len", len(py_doc.content), len(rs_doc["content"]))
        if py_doc.content != rs_doc["content"]:
            mismatches.append(f"doc[{doc_id}].content mismatch")
        else:
            print(f"  [OK] doc[{doc_id}].content exact byte-for-byte match")

    print(
        f"\n=== 性能对比 ===\n"
        f"  Python collectorMs : {py_snap['collectorMs']} ms\n"
        f"  Rust   collectorMs : {rs_snap['collectorMs']} ms"
    )

    if mismatches:
        print("\n[DIFF FOUND]", file=sys.stderr)
        for m in mismatches:
            print(f"  - {m}", file=sys.stderr)
        return 1

    print("\n[PASS] Python 与纯 Rust 采集引擎 1:1 契约完全一致！")
    return 0


if __name__ == "__main__":
    sys.exit(main())
