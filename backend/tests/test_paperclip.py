"""[Paperclip 只读适配器与插件 Worker 单测] 验证白名单 GET 门禁、零写请求、零 Token 泄露、状态/阻塞/待审映射与 JSON-RPC Worker。"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.collector import CompanyDataCollector
from backend.integrations import save_team_config
from backend.models import ConnectorsConfig, PaperclipConfig, TeamConfig
from backend.paperclip_adapter import collect_paperclip_readonly, is_allowed_paperclip_path


def _start_mock_paperclip_server(expected_token: str = "") -> tuple[HTTPServer, str, list[tuple[str, str]]]:
    recorded: list[tuple[str, str]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:  # noqa: N802
            recorded.append(("GET", self.path))
            if expected_token and self.path != "/api/health":
                if self.headers.get("Authorization") != f"Bearer {expected_token}":
                    self._send_json(401, {"error": "unauthorized"})
                    return

            if self.path == "/api/health":
                self._send_json(200, {"status": "ok"})
            elif self.path.startswith("/api/companies?scope=accessible") or self.path == "/api/companies":
                self._send_json(
                    200,
                    [{"id": "co-demo-01", "name": "Kairo AI Labs", "issuePrefix": "KAL"}],
                )
            elif self.path == "/api/companies/co-demo-01/agents":
                self._send_json(
                    200,
                    [
                        {
                            "id": "ag-ceo",
                            "name": "Alice CEO",
                            "urlKey": "alice-ceo",
                            "role": "ceo",
                            "title": "Chief Executive",
                            "status": "running",
                            "budgetMonthlyCents": 10000,
                            "spentMonthlyCents": 2450,
                        },
                        {
                            "id": "ag-dev",
                            "name": "Bob Coder",
                            "urlKey": "bob-coder",
                            "role": "engineer",
                            "title": "Backend Engineer",
                            "status": "running",
                            "reportsTo": "ag-ceo",
                            "budgetMonthlyCents": 8000,
                            "spentMonthlyCents": 1900,
                        },
                        {
                            "id": "ag-qa",
                            "name": "Carol QA",
                            "urlKey": "carol-qa",
                            "role": "qa",
                            "title": "Release Verifier",
                            "status": "active",
                            "reportsTo": "ag-ceo",
                            "budgetMonthlyCents": 5000,
                            "spentMonthlyCents": 600,
                        },
                    ],
                )
            elif self.path.startswith("/api/companies/co-demo-01/issues"):
                self._send_json(
                    200,
                    [
                        {
                            "id": "iss-1",
                            "identifier": "KAL-101",
                            "title": "构建 Paperclip 插件体系",
                            "status": "in_progress",
                            "assigneeAgentId": "ag-dev",
                        },
                        {
                            "id": "iss-2",
                            "identifier": "KAL-102",
                            "title": "生产发布前缺少数据库迁移确认",
                            "status": "blocked",
                            "assigneeAgentId": "ag-qa",
                            "parentId": "iss-1",
                        },
                    ],
                )
            elif self.path.startswith("/api/companies/co-demo-01/heartbeat-runs"):
                self._send_json(
                    200,
                    [
                        {
                            "id": "run-1",
                            "agentId": "ag-dev",
                            "status": "running",
                            "startedAt": "2026-12-30T07:55:00Z",
                        },
                        {
                            "id": "run-2",
                            "agentId": "ag-qa",
                            "status": "failed",
                            "errorCode": "BLOCKED_APPROVAL",
                            "finishedAt": "2026-12-30T07:54:00Z",
                        },
                    ],
                )
            elif self.path.startswith("/api/companies/co-demo-01/approvals"):
                self._send_json(
                    200,
                    [
                        {
                            "id": "ap-1",
                            "type": "approve_ceo_strategy",
                            "status": "pending",
                            "payload": {"plan": "Q1 推出 38F 开罗观测插件"},
                        }
                    ],
                )
            elif self.path == "/api/companies/co-demo-01/costs/summary":
                self._send_json(200, {"spendCents": 4950, "budgetCents": 23000})
            else:
                self._send_json(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            recorded.append(("POST", self.path))
            self._send_json(405, {"error": "read-only test forbids POST"})

    server = HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}", recorded


def test_paperclip_path_allowlist_blocks_write_or_secret_routes() -> None:
    assert is_allowed_paperclip_path("/api/health")
    assert is_allowed_paperclip_path("/api/companies")
    assert is_allowed_paperclip_path("/api/companies?scope=accessible")
    assert is_allowed_paperclip_path("/api/companies/co-1/agents")
    assert is_allowed_paperclip_path("/api/companies/co-1/issues?status=in_progress,blocked&limit=500")
    assert is_allowed_paperclip_path("/api/companies/co-1/approvals?status=pending")
    assert is_allowed_paperclip_path("/api/companies/co-1/costs/summary")

    # 越权路径与密钥路径必须被拦截
    assert not is_allowed_paperclip_path("/api/companies/co-1/secrets")
    assert not is_allowed_paperclip_path("/api/companies/../secrets")
    assert not is_allowed_paperclip_path("/api/approvals/ap-1/approve")


def test_paperclip_readonly_adapter_and_zero_token_leak(tmp_path: Path) -> None:
    secret_tok = "pc_live_secret_token_987654321"
    token_file = tmp_path / "pc.token"
    token_file.write_text(secret_tok, encoding="utf-8")

    server, base_url, recorded = _start_mock_paperclip_server(expected_token=secret_tok)
    try:
        cfg_path = tmp_path / "team.config.json"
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
                paperclip=PaperclipConfig(
                    url=base_url,
                    tokenFile=str(token_file),
                    timeoutMs=600,
                ),
            ),
        )

        collector = CompanyDataCollector(
            agent_os_root=tmp_path / "no-agent-os",
            game_studio_root=tmp_path / "no-gs",
            vibespace_root=tmp_path / "no-vs",
            home_dir=tmp_path / "empty-home",
            config_path=cfg_path,
        )
        snap = collector.collect()
    finally:
        server.shutdown()
        server.server_close()

    # 1. 严格只发 GET，绝不发 POST
    assert recorded and all(m == "GET" for m, _ in recorded)

    # 2. 员工状态、委派连线与只读外链精准映射
    by_id = {a.id: a for a in snap.agents}
    assert set(by_id.keys()) == {"pc-ag-ceo", "pc-ag-dev", "pc-ag-qa"}
    assert by_id["pc-ag-dev"].workState == "active"
    assert by_id["pc-ag-qa"].workState == "alert"
    assert by_id["pc-ag-dev"].externalUrl == f"{base_url}/KAL/agents/bob-coder"
    assert any(lnk.fromAgentId == "pc-ag-ceo" and lnk.toAgentId == "pc-ag-dev" for lnk in snap.spawnLinks)
    assert any(lnk.fromAgentId == "pc-ag-dev" and lnk.toAgentId == "pc-ag-qa" for lnk in snap.spawnLinks)

    # 3. 老板待决策台收到只读待审批与阻塞提醒（带外链跳回 Paperclip）
    pc_alerts = [al for al in snap.bossDecisions.inboxAndBudgets if al.id.startswith("pc:")]
    alert_kinds = {al.kind for al in pc_alerts}
    assert "paperclip_approval" in alert_kinds
    assert "paperclip_blocked" in alert_kinds
    assert all(al.externalUrl and al.externalUrl.startswith(base_url) for al in pc_alerts)

    # 4. 预算与运行态元数据完整，且绝不泄露 Token
    assert snap.integrationMeta.paperclipConnected is True
    assert snap.integrationMeta.paperclipCompanyName == "Kairo AI Labs"
    assert snap.integrationMeta.paperclipSpendCents == 4950
    assert snap.integrationMeta.paperclipBudgetCents == 23000
    assert secret_tok not in snap.model_dump_json()


def test_paperclip_adapter_graceful_degrade_when_offline() -> None:
    health = []
    res = collect_paperclip_readonly(
        PaperclipConfig(url="http://127.0.0.1:19999", timeoutMs=200),
        time.time(),
        health,
    )
    assert res.meta.connected is False
    assert res.events == []
    assert health and health[0].sourceId == "paperclip" and health[0].ok is False


def test_paperclip_plugin_worker_jsonrpc_lifecycle() -> None:
    worker = ROOT / "paperclip" / "worker.mjs"
    assert worker.is_file()
    payload = (
        "not-json\n"
        + json.dumps({"jsonrpc": "2.0", "id": 0, "method": "toString"}) + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize"}) + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "health"}) + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 3, "method": "shutdown"}) + "\n"
    )
    proc = subprocess.run(
        ["node", str(worker)],
        input=payload,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=10,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    assert proc.returncode == 0
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()]
    assert len(lines) == 5
    assert lines[0]["error"]["code"] == -32700
    assert lines[1]["error"]["code"] == -32601
    assert lines[2]["result"]["ok"] is True
    assert lines[3]["result"]["status"] == "ok"


def test_paperclip_blocks_redirects_and_non_loopback_plaintext_token() -> None:
    from backend.paperclip_adapter import _http_get_paperclip_json

    redirect_hits: list[str] = []

    class RedirectHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/api/health":
                self.send_response(302)
                self.send_header("Location", "/leaked-target")
                self.end_headers()
            else:
                redirect_hits.append(f"{self.path}:{self.headers.get('Authorization', '')}")
                self.send_response(200)
                self.end_headers()

    srv = HTTPServer(("127.0.0.1", 0), RedirectHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        ok, _, _ = _http_get_paperclip_json(f"http://127.0.0.1:{port}", "/api/health", 1.0, "secret_tok_abc")
        assert ok is False
        assert redirect_hits == [], f"不应跟随重定向转发 Bearer Token: {redirect_hits}"
    finally:
        srv.shutdown()
        srv.server_close()

    # 禁止向非回环明文 HTTP 地址发送 Bearer Token
    ok_remote, _, err_remote = _http_get_paperclip_json("http://example.com:3100", "/api/health", 0.5, "secret_tok_abc")
    assert ok_remote is False
    assert "非回环明文 HTTP" in err_remote


def test_local_cors_origin_strict_validation() -> None:
    from backend.server import is_trusted_local_origin

    assert is_trusted_local_origin("http://127.0.0.1:4329")
    assert is_trusted_local_origin("http://localhost:5179")
    assert is_trusted_local_origin("http://[::1]:4329")
    assert is_trusted_local_origin("tauri://localhost")
    assert is_trusted_local_origin("http://tauri.localhost")

    # 严防前缀/子域/userinfo 绕过
    assert not is_trusted_local_origin("http://127.0.0.1.evil.com")
    assert not is_trusted_local_origin("http://localhost.attacker.io:4329")
    assert not is_trusted_local_origin("http://127.0.0.1@evil.com")
    assert not is_trusted_local_origin("http://127.0.0.1:4329/path")
    assert not is_trusted_local_origin("https://evil.com")
