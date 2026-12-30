"""[Paperclip 模拟宿主 & Python/Rust 1:1 对账验证工具]

用途：
1. `--serve --port <port>`：启动严格只读模拟 Paperclip 宿主服务器，同时提供：
   - `/api/health`, `/api/companies`, `/api/companies/{id}/agents|issues|heartbeat-runs|approvals|costs/summary`
   - `/_plugins/opc-test-uuid/ui/*`（直接托管 `dist-paperclip-plugin/ui/`，完整模拟 Paperclip 官方插件路径）
   - `/api/plugins/ui-contributions`（供 `ui/index.js` 查询 pluginId）
   - 若收到任何 POST/PATCH/DELETE 请求，立即记录违例并返回 405
2. `--verify-rust-parity`：起临时模拟 Paperclip 服务，同时跑 Python Collector 与 Rust `hq-dump.exe`，
   严格断言双端对 Paperclip 公司、员工状态、委派连线、待审/阻塞提醒与预算字段 1:1 一致。
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

PLUGIN_UI_DIR = ROOT / "dist-paperclip-plugin" / "ui"


def build_mock_paperclip_fixtures() -> dict[str, Any]:
    return {
        "companies": [
            {"id": "co-kairo-01", "name": "Kairo AI Labs", "issuePrefix": "KAL"},
            {"id": "co-studio-02", "name": "Pixel Forge Inc", "issuePrefix": "PFI"},
        ],
        "agents_by_company": {
            "co-kairo-01": [
                {
                    "id": "ag-ceo",
                    "name": "总控 CEO",
                    "urlKey": "chief-ceo",
                    "role": "ceo",
                    "title": "Chief Orchestrator",
                    "status": "running",
                    "budgetMonthlyCents": 15000,
                    "spentMonthlyCents": 3400,
                },
                {
                    "id": "ag-dev",
                    "name": "后端架构师",
                    "urlKey": "backend-eng",
                    "role": "engineer",
                    "title": "Core Rust & Python Engineer",
                    "status": "running",
                    "reportsTo": "ag-ceo",
                    "budgetMonthlyCents": 12000,
                    "spentMonthlyCents": 4100,
                },
                {
                    "id": "ag-ui",
                    "name": "开罗体验官",
                    "urlKey": "ui-craft",
                    "role": "designer",
                    "title": "UI/UX Pixel Craft",
                    "status": "running",
                    "reportsTo": "ag-ceo",
                    "budgetMonthlyCents": 9000,
                    "spentMonthlyCents": 2150,
                },
                {
                    "id": "ag-qa",
                    "name": "独立验收官",
                    "urlKey": "qa-verifier",
                    "role": "qa",
                    "title": "Release Verifier",
                    "status": "active",
                    "reportsTo": "ag-ceo",
                    "budgetMonthlyCents": 8000,
                    "spentMonthlyCents": 1200,
                },
                {
                    "id": "ag-game",
                    "name": "游戏主程",
                    "urlKey": "game-lead",
                    "role": "game_dev",
                    "title": "Godot Engine Specialist",
                    "status": "idle",
                    "reportsTo": "ag-ceo",
                    "budgetMonthlyCents": 10000,
                    "spentMonthlyCents": 800,
                },
                {
                    "id": "ag-doc",
                    "name": "复盘沉淀官",
                    "urlKey": "retro-curator",
                    "role": "curator",
                    "title": "Knowledge & Docs Curator",
                    "status": "idle",
                    "reportsTo": "ag-ceo",
                    "budgetMonthlyCents": 5000,
                    "spentMonthlyCents": 350,
                },
            ],
            "co-studio-02": [
                {
                    "id": "ag-pfi-1",
                    "name": "像素策划",
                    "urlKey": "pixel-pm",
                    "role": "ceo",
                    "title": "Product Lead",
                    "status": "running",
                    "budgetMonthlyCents": 6000,
                    "spentMonthlyCents": 1100,
                },
            ],
        },
        "issues_by_company": {
            "co-kairo-01": [
                {
                    "id": "iss-1",
                    "identifier": "KAL-101",
                    "title": "完成 Paperclip 只读双端适配",
                    "status": "in_progress",
                    "assigneeAgentId": "ag-dev",
                },
                {
                    "id": "iss-2",
                    "identifier": "KAL-102",
                    "title": "升级 38F 高对比度状态微标",
                    "status": "in_progress",
                    "assigneeAgentId": "ag-ui",
                },
                {
                    "id": "iss-3",
                    "identifier": "KAL-103",
                    "title": "发布门禁等待老板确认生产配置",
                    "status": "blocked",
                    "assigneeAgentId": "ag-qa",
                    "parentId": "iss-1",
                },
            ],
            "co-studio-02": [
                {
                    "id": "iss-p1",
                    "identifier": "PFI-11",
                    "title": "整理商店页宣传图",
                    "status": "in_progress",
                    "assigneeAgentId": "ag-pfi-1",
                },
            ],
        },
        "runs_by_company": {
            "co-kairo-01": [
                {
                    "id": "run-1",
                    "agentId": "ag-dev",
                    "status": "running",
                    "startedAt": "2026-12-30T08:00:00Z",
                },
                {
                    "id": "run-2",
                    "agentId": "ag-ui",
                    "status": "running",
                    "startedAt": "2026-12-30T08:02:00Z",
                },
                {
                    "id": "run-3",
                    "agentId": "ag-qa",
                    "status": "failed",
                    "errorCode": "BLOCKED_APPROVAL",
                    "finishedAt": "2026-12-30T07:58:00Z",
                },
            ],
            "co-studio-02": [
                {
                    "id": "run-p1",
                    "agentId": "ag-pfi-1",
                    "status": "running",
                    "startedAt": "2026-12-30T08:03:00Z",
                },
            ],
        },
        "approvals_by_company": {
            "co-kairo-01": [
                {
                    "id": "ap-101",
                    "type": "approve_ceo_strategy",
                    "status": "pending",
                    "payload": {"plan": "Q1 推出 38F 开罗观测插件包"},
                }
            ],
            "co-studio-02": [],
        },
        "costs_by_company": {
            "co-kairo-01": {"spendCents": 12000, "budgetCents": 59000},
            "co-studio-02": {"spendCents": 1100, "budgetCents": 6000},
        },
    }


def start_mock_paperclip_host(port: int = 0) -> tuple[ThreadingHTTPServer, str, list[str]]:
    fixtures = build_mock_paperclip_fixtures()
    write_violations: list[str] = []

    class MockPaperclipHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _serve_plugin_file(self, rel_path: str) -> None:
            clean = rel_path.split("?", 1)[0].lstrip("/") or "index.html"
            target = (PLUGIN_UI_DIR / clean).resolve()
            root_resolved = PLUGIN_UI_DIR.resolve()
            if not str(target).startswith(str(root_resolved)) or not target.is_file():
                self.send_error(404, f"Not found: {clean}")
                return
            data = target.read_bytes()
            ctype, _ = mimetypes.guess_type(str(target))
            self.send_response(200)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            path_only = self.path.split("?", 1)[0]
            if path_only == "/api/health":
                self._send_json(200, {"status": "ok", "service": "mock-paperclip"})
                return
            if path_only == "/api/plugins/ui-contributions":
                self._send_json(200, [{"pluginKey": "bitdg.paperclip-kairo-office", "pluginId": "opc-test-uuid"}])
                return
            if path_only == "/api/companies":
                self._send_json(200, fixtures["companies"])
                return
            if path_only.startswith("/api/companies/"):
                parts = path_only.strip("/").split("/")
                if len(parts) >= 4:
                    cid = parts[2]
                    tail = "/".join(parts[3:])
                    if tail == "agents":
                        self._send_json(200, fixtures["agents_by_company"].get(cid, []))
                        return
                    if tail == "issues":
                        self._send_json(200, fixtures["issues_by_company"].get(cid, []))
                        return
                    if tail == "heartbeat-runs":
                        self._send_json(200, fixtures["runs_by_company"].get(cid, []))
                        return
                    if tail == "approvals":
                        self._send_json(200, fixtures["approvals_by_company"].get(cid, []))
                        return
                    if tail == "costs/summary":
                        self._send_json(200, fixtures["costs_by_company"].get(cid, {}))
                        return
            if path_only.startswith("/_plugins/opc-test-uuid/ui/"):
                rel = path_only[len("/_plugins/opc-test-uuid/ui/") :]
                self._serve_plugin_file(rel)
                return
            self.send_error(404, f"Unknown path: {path_only}")

        def do_POST(self) -> None:  # noqa: N802
            write_violations.append(f"POST {self.path}")
            self._send_json(405, {"error": "read-only mock forbids write"})

        def do_PATCH(self) -> None:  # noqa: N802
            write_violations.append(f"PATCH {self.path}")
            self._send_json(405, {"error": "read-only mock forbids write"})

        def do_DELETE(self) -> None:  # noqa: N802
            write_violations.append(f"DELETE {self.path}")
            self._send_json(405, {"error": "read-only mock forbids write"})

    server = ThreadingHTTPServer(("127.0.0.1", port), MockPaperclipHandler)
    actual_port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{actual_port}", write_violations


def run_rust_vs_python_paperclip_parity() -> int:
    from backend.collector import CompanyDataCollector
    from backend.integrations import save_team_config
    from backend.models import ConnectorsConfig, PaperclipConfig, TeamConfig

    rust_bin = ROOT / "src-tauri" / "target" / "release" / "hq-dump.exe"
    if not rust_bin.exists():
        rust_bin = ROOT / "src-tauri" / "target" / "debug" / "hq-dump.exe"
    if not rust_bin.exists():
        print(f"[ERROR] 找不到 Rust hq-dump.exe: {rust_bin}", file=sys.stderr)
        return 2

    server, base_url, violations = start_mock_paperclip_host(0)
    try:
        with tempfile.TemporaryDirectory(prefix="opc-pc-parity-") as tmp:
            cfg_path = Path(tmp) / "team.config.json"
            save_team_config(
                cfg_path,
                TeamConfig(
                    mode="auto",
                    connectors=ConnectorsConfig(
                        codex=False,
                        antigravity=False,
                        claudeCode=False,
                        cursor=False,
                        opencode=False,
                        paperclip=True,
                        jsonFeed=False,
                        httpPull=False,
                        httpPush=False,
                    ),
                    paperclip=PaperclipConfig(url=base_url, timeoutMs=600),
                ),
            )

            py_collector = CompanyDataCollector(
                agent_os_root=Path(tmp) / "no-os",
                game_studio_root=Path(tmp) / "no-gs",
                vibespace_root=Path(tmp) / "no-vs",
                home_dir=Path(tmp) / "empty-home",
                config_path=cfg_path,
            )
            py_snap = json.loads(py_collector.collect().model_dump_json())

            env = os.environ.copy()
            env["AGENT_HQ_CONFIG"] = str(cfg_path)
            env["USERPROFILE"] = str(Path(tmp) / "empty-home")
            proc = subprocess.run(
                [str(rust_bin)],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=20,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0:
                print(f"[ERROR] Rust hq-dump 失败: {proc.stderr}", file=sys.stderr)
                return 1
            rs_snap = json.loads(proc.stdout)
    finally:
        server.shutdown()
        server.server_close()

    assert not violations, f"检测到非法写请求: {violations}"

    py_pc_agents = {a["id"]: (a["workState"], a["externalUrl"]) for a in py_snap["agents"] if a["id"].startswith("pc-")}
    rs_pc_agents = {a["id"]: (a["workState"], a["externalUrl"]) for a in rs_snap["agents"] if a["id"].startswith("pc-")}
    assert py_pc_agents == rs_pc_agents, f"Paperclip 员工状态/外链不一致:\nPY={py_pc_agents}\nRS={rs_pc_agents}"

    py_alerts = [(a["id"], a["kind"], a["externalUrl"]) for a in py_snap["bossDecisions"]["inboxAndBudgets"] if a["id"].startswith("pc:")]
    rs_alerts = [(a["id"], a["kind"], a["externalUrl"]) for a in rs_snap["bossDecisions"]["inboxAndBudgets"] if a["id"].startswith("pc:")]
    assert py_alerts == rs_alerts, f"Paperclip 老板告警不一致:\nPY={py_alerts}\nRS={rs_alerts}"

    for key in (
        "paperclipConnected",
        "paperclipCompanyId",
        "paperclipCompanyName",
        "paperclipSpendCents",
        "paperclipBudgetCents",
    ):
        assert py_snap["integrationMeta"][key] == rs_snap["integrationMeta"][key], (
            f"integrationMeta.{key} 不一致: PY={py_snap['integrationMeta'][key]!r} vs RS={rs_snap['integrationMeta'][key]!r}"
        )

    print(
        f"[PASS] Paperclip 双端 1:1 实测对账通过！员工={len(rs_pc_agents)} 告警={len(rs_alerts)} "
        f"公司={rs_snap['integrationMeta']['paperclipCompanyName']} 写违例=0"
    )
    return 0


def run_visual_verify() -> int:
    capture_script = Path.home() / ".codex" / "skills" / "web-visual-verify" / "scripts" / "capture_verify.py"
    if not capture_script.is_file():
        print(f"[ERROR] 缺少 web-visual-verify 脚本: {capture_script}", file=sys.stderr)
        return 2
    out_dir = ROOT / "verify" / "qa_paperclip_unified"
    steps_json = out_dir / "steps.json"
    server, base_url, violations = start_mock_paperclip_host(0)
    try:
        url = f"{base_url}/_plugins/opc-test-uuid/ui/index.html?embed=paperclip&company=co-kairo-01"
        proc = subprocess.run(
            [
                sys.executable,
                str(capture_script),
                "--url",
                url,
                "--out-dir",
                str(out_dir),
                "--steps-json",
                str(steps_json),
                "--gif",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        print(proc.stdout)
        if proc.stderr:
            print(proc.stderr, file=sys.stderr)
        if violations:
            print(f"[FAIL] 检测到非法写请求: {violations}", file=sys.stderr)
            return 1
        print("[OK] Paperclip 模拟宿主严格零写违例 (write_violations=0)")
        return proc.returncode
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Mock Paperclip host & Python/Rust parity verifier")
    parser.add_argument("--serve", action="store_true", help="启动模拟 Paperclip 宿主服务")
    parser.add_argument("--port", type=int, default=3199, help="模拟宿主端口")
    parser.add_argument("--verify-rust-parity", action="store_true", help="验证 Python 与 Rust 双端 Paperclip 1:1 对账")
    parser.add_argument("--visual-verify", action="store_true", help="运行 Paperclip 插件纯后台零抢焦点视觉实拍验收")
    args = parser.parse_args()

    if args.verify_rust_parity:
        return run_rust_vs_python_paperclip_parity()

    if args.visual_verify:
        return run_visual_verify()

    if args.serve:
        server, base_url, _ = start_mock_paperclip_host(args.port)
        print(f"[MOCK PAPERCLIP] {base_url}", flush=True)
        print(f"[PLUGIN URL]     {base_url}/_plugins/opc-test-uuid/ui/index.html?embed=paperclip&company=co-kairo-01", flush=True)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            server.shutdown()
            server.server_close()
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
