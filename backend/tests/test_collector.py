"""[后端单测] 验证方案 A（13 常驻岗 + 空置老板待决策台 + 游戏 A-E 线细分归因 + 零密钥泄露）。"""

from __future__ import annotations

import json
import re
import sys
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.collector import (
    CompanyDataCollector,
    _classify_ag_turn_state,
    _extract_ag_user_request_hints,
    _is_codex_rollout_completed,
    _route_game_studio_line,
)
from backend.integrations import ExternalIngestStore, save_team_config
from backend.models import CustomAgentConfig, ExternalAgentEvent, PullEndpointConfig, TeamConfig
from backend.server import SnapshotCache, create_handler
from integrations.python.agent_hq_reporter import AgentHQReporter


def test_real_snapshot_has_13_agents_and_boss_decisions() -> None:
    collector = CompanyDataCollector()
    snap = collector.collect()

    assert snap.collectorMs < 3500, f"采集过慢: {snap.collectorMs}ms"
    assert len(snap.agents) == 13
    agent_ids = {a.id for a in snap.agents}
    # 非游戏总部大厅 8 人
    for aid in [
        "chief-orchestrator",
        "liveops-config",
        "visual-art-3d",
        "ui-ux-craft",
        "infra-nas-ops",
        "qa-release-verifier",
        "personal-strategy",
        "retro-curator",
    ]:
        assert aid in agent_ids
    # 游戏研发工作室 5 线
    for gid in ["game-line-a", "game-line-b", "game-line-c", "game-line-d", "game-line-e"]:
        assert gid in agent_ids

    # 验证老板待决策台 5 类数据与游戏团队 3 模块
    assert len(snap.bossDecisions.retroDigests) == 2
    assert len(snap.bossDecisions.p0FocusItems) >= 3
    assert len(snap.bossDecisions.freezeAlerts) >= 5
    assert len(snap.bossDecisions.proposals) >= 1
    assert len(snap.gameStudioModules) == 3

    engines = {e.engine: e for e in snap.summary.engines}
    assert engines["codex"].available and engines["antigravity"].available


def test_game_studio_line_attribution_rules() -> None:
    assert _route_game_studio_line("verifier_task", "任意任务")[0] == "game-line-e"
    assert _route_game_studio_line("media_task", "舰船立绘")[0] == "game-line-c"
    assert _route_game_studio_line("", "制作 PV 海港全景与发行视频")[0] == "game-line-a"
    assert _route_game_studio_line("", "海港模拟经营货币数值与剧情")[0] == "game-line-b"
    assert _route_game_studio_line("", "军舰立绘与 3D 装备位重构")[0] == "game-line-c"
    assert _route_game_studio_line("", "重构战斗代码与 UI")[0] == "game-line-d"
    assert _route_game_studio_line("", "近距离交战 GIF 验收")[0] == "game-line-e"


def test_snapshot_contains_no_leaked_secrets() -> None:
    collector = CompanyDataCollector()
    snap = collector.collect()
    raw_json = snap.model_dump_json()

    for pat in [
        r"sk-[A-Za-z0-9_\-]{18,}",
        r"ghp_[A-Za-z0-9]{20,}",
        r"AIza[0-9A-Za-z\-_]{24,}",
        r'"Authorization"\s*:',
        r'"apiKey"\s*:',
    ]:
        assert not re.search(pat, raw_json), f"快照疑似泄露敏感模式: {pat}"

    parsed = json.loads(raw_json)
    for mcp in parsed["mcps"]:
        assert set(mcp.keys()) == {"name", "engines", "command", "transport", "enabled", "sourceLabel"}


def test_document_whitelist_blocks_traversal() -> None:
    collector = CompanyDataCollector()
    collector.collect()

    assert collector.get_document("../../.codex/auth.json") is None
    assert collector.get_document(str((Path.home() / ".codex" / "auth.json")).replace("\\", "/")) is None
    assert collector.get_document("doc:policy") is not None


def test_ag_turn_state_and_anti_pollution_hints(tmp_path: Path) -> None:
    # 刚回复结束（PLANNER_RESPONSE + DONE + 无 tool_calls）即使 5 秒前也不应标为 active
    st_done, ev_done = _classify_ag_turn_state({"type": "PLANNER_RESPONSE", "status": "DONE"}, age_sec=5.0)
    assert st_done == "recent"
    assert ev_done == "transcript:turn_done"

    # 带 tool_calls 的 PLANNER_RESPONSE 或 GENERIC 在 120s 内应判为真实 active
    st_tc, ev_tc = _classify_ag_turn_state(
        {"type": "PLANNER_RESPONSE", "status": "DONE", "tool_calls": [{"name": "run_command"}]},
        age_sec=12.0,
    )
    assert st_tc == "active"
    assert ev_tc == "transcript:running:PLANNER_RESPONSE"

    st_gen, ev_gen = _classify_ag_turn_state({"type": "GENERIC", "status": "DONE"}, age_sec=15.0)
    assert st_gen == "active"
    assert ev_gen == "transcript:running:GENERIC"

    # 超过 120s 停滞的中间态应降级为 recent，绝不永久假亮
    st_old, ev_old = _classify_ag_turn_state({"type": "GENERIC", "status": "DONE"}, age_sec=180.0)
    assert st_old == "recent"
    assert ev_old == "transcript:stalled:GENERIC"

    # 系统提示含“复盘/立绘”但 <user_request> 正文不含时，不得污染归因关键词
    fake_head = json.dumps(
        {
            "type": "USER_INPUT",
            "content": "<t3_code_instructions>这里提到复盘和立绘系统说明</t3_code_instructions><user_request>帮我检查总控路由配置</user_request>",
        },
        ensure_ascii=False,
    )
    assert _extract_ag_user_request_hints(fake_head) == ""

    # <user_request> 正文真的提到“立绘”时应精准提取
    art_head = json.dumps(
        {
            "type": "USER_INPUT",
            "content": "<user_request>优化舰船立绘与模型贴图</user_request>",
        },
        ensure_ascii=False,
    )
    hints = _extract_ag_user_request_hints(art_head)
    assert "立绘" in hints and "模型" in hints

    # Codex rollout 终态识别
    rollout = tmp_path / "rollout.jsonl"
    rollout.write_text(
        '{"type":"event_msg","payload":{"type":"user_message"}}\n'
        '{"type":"event_msg","payload":{"type":"task_complete"}}\n',
        encoding="utf-8",
    )
    assert _is_codex_rollout_completed(str(rollout)) is True

    rollout_running = tmp_path / "rollout_running.jsonl"
    rollout_running.write_text(
        '{"type":"event_msg","payload":{"type":"function_call"}}\n',
        encoding="utf-8",
    )
    assert _is_codex_rollout_completed(str(rollout_running)) is False


def test_route_gate_json_feed_drives_real_agent_state(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    feeds_dir = tmp_path / "feeds"
    feeds_dir.mkdir(parents=True, exist_ok=True)
    cfg_path = tmp_path / "team.config.json"
    cfg_path.write_text(
        json.dumps(
            {
                "mode": "vibespace",
                "feedsDir": str(feeds_dir),
                "connectors": {
                    "codex": False,
                    "antigravity": False,
                    "claudeCode": False,
                    "cursor": False,
                    "opencode": False,
                    "jsonFeed": True,
                    "httpPull": False,
                    "httpPush": False,
                },
            }
        ),
        encoding="utf-8",
    )
    now_iso = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    (feeds_dir / "route_gate.json").write_text(
        json.dumps(
            {
                "source": "agent_os_route_gate",
                "engine": "json_feed",
                "updatedAt": now_iso,
                "agents": [
                    {
                        "agentId": "qa-release-verifier",
                        "engine": "json_feed",
                        "workState": "active",
                        "currentProject": "demo-web-app",
                        "bubbleText": "demo-web-app · T2 路由实证",
                        "evidenceKind": "route_gate:T2",
                        "updatedAt": now_iso,
                        "ttlSeconds": 180,
                        "spawnFromAgentId": "chief-orchestrator",
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    collector = CompanyDataCollector(config_path=cfg_path)
    snap = collector.collect()
    qa = next(a for a in snap.agents if a.id == "qa-release-verifier")
    assert qa.workState == "active"
    assert qa.currentProject == "demo-web-app"
    assert "路由实证" in qa.evidenceNote
    assert any(
        lnk.fromAgentId == "chief-orchestrator" and lnk.toAgentId == "qa-release-verifier"
        for lnk in snap.spawnLinks
    )


def test_custom_team_config_and_auto_discovery_for_external_users(tmp_path: Path) -> None:
    """验证外部下载用户：无 VibeSpace 目录时自动发现 Claude/Codex/Cursor 代理，并支持自定义 team.config.json。"""
    fake_home = tmp_path / "home"
    ws_dir = tmp_path / "my-workspace"
    (fake_home / ".claude" / "agents").mkdir(parents=True)
    (fake_home / ".codex" / "agents").mkdir(parents=True)
    (ws_dir / ".cursor" / "agents").mkdir(parents=True)

    (fake_home / ".claude" / "agents" / "planner.md").write_text(
        "---\nname: Lead Planner\ndescription: Breaks down architecture specs\n---\n",
        encoding="utf-8",
    )
    (fake_home / ".codex" / "agents" / "backend_bot.toml").write_text(
        'name = "backend_bot"\ndescription = "FastAPI backend worker"\n',
        encoding="utf-8",
    )
    (ws_dir / ".cursor" / "agents" / "ui-helper.md").write_text(
        "---\nname: UI Helper\ndescription: Builds Tailwind components\n---\n",
        encoding="utf-8",
    )

    cfg_path = fake_home / ".agent-company-hq" / "team.config.json"
    save_team_config(cfg_path, TeamConfig(mode="auto", workspaceRoots=[str(ws_dir)]))

    collector = CompanyDataCollector(
        agent_os_root=tmp_path / "missing-os",
        game_studio_root=tmp_path / "missing-gs",
        vibespace_root=ws_dir,
        home_dir=fake_home,
        config_path=cfg_path,
    )
    snap = collector.collect()
    discovered_ids = {a.id for a in snap.agents}
    assert snap.integrationMeta.teamMode == "auto"
    assert {"planner", "backend_bot", "ui-helper"}.issubset(discovered_ids)

    # 切换自定义团队编制并验证公司名与角色生效
    custom_cfg = TeamConfig(
        mode="custom",
        companyName="Acme AI Lab · HQ",
        agents=[
            CustomAgentConfig(id="alpha-lead", name="Alpha 总控", roleTitle="Lead", spriteId="char_chief"),
            CustomAgentConfig(id="beta-coder", name="Beta 码农", roleTitle="Coder", room="game_studio", spriteId="char_game_d"),
        ],
    )
    collector.update_team_config(custom_cfg)
    snap2 = collector.collect()
    assert snap2.summary.companyName == "Acme AI Lab · HQ"
    assert snap2.integrationMeta.teamMode == "custom"
    assert [a.id for a in snap2.agents] == ["alpha-lead", "beta-coder"]


def test_json_feed_http_push_pull_and_redaction(tmp_path: Path) -> None:
    """验证零端口 JSON Feed、HTTP Push、HTTP Pull、敏感词脱敏及 Python SDK 降级回退。"""
    fake_home = tmp_path / "home"
    feeds_dir = fake_home / ".agent-company-hq" / "feeds"
    feeds_dir.mkdir(parents=True)

    # 1. 零端口 JSON Feed 投递（含敏感令牌，必须被脱敏）
    (feeds_dir / "crew.json").write_text(
        json.dumps(
            {
                "source": "crew-demo",
                "agents": [
                    {
                        "agentId": "feed-researcher",
                        "name": "调研官",
                        "workState": "active",
                        "bubbleText": "测试密钥 sk-1234567890abcdef12345678",
                        "currentProject": "market-q4",
                        "tokensUsed": 12000,
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    # 2. 启动一个迷你本地 HTTP Pull 模拟外部 CrewAI/LangGraph 状态接口
    class MockPullHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            body = json.dumps(
                {
                    "source": "mock-langgraph",
                    "agents": [
                        {
                            "agentId": "pull-writer",
                            "name": "拉取主笔",
                            "workState": "active",
                            "currentProject": "blog-v2",
                            "spawnFromAgentId": "feed-researcher",
                        }
                    ],
                }
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    pull_srv = HTTPServer(("127.0.0.1", 0), MockPullHandler)
    pull_port = pull_srv.server_address[1]
    pull_thread = threading.Thread(target=pull_srv.serve_forever, daemon=True)
    pull_thread.start()

    try:
        cfg_path = fake_home / ".agent-company-hq" / "team.config.json"
        save_team_config(
            cfg_path,
            TeamConfig(
                mode="custom",
                companyName="External Team HQ",
                feedsDir=str(feeds_dir),
                pullEndpoints=[
                    PullEndpointConfig(
                        id="mock-lg",
                        label="Mock LangGraph",
                        url=f"http://127.0.0.1:{pull_port}/status",
                        enabled=True,
                        timeoutMs=1500,
                    )
                ],
                agents=[],
            ),
        )

        store = ExternalIngestStore()
        collector = CompanyDataCollector(
            agent_os_root=tmp_path / "missing-os",
            game_studio_root=tmp_path / "missing-gs",
            vibespace_root=tmp_path,
            home_dir=fake_home,
            config_path=cfg_path,
            ingest_store=store,
            http_ingest_active=True,
        )

        # 3. 启动真实本地 HQ HTTP 服务验证 /api/v1/heartbeat + /api/v1/config + DELETE
        cache = SnapshotCache(collector, ttl_seconds=0.0)
        handler_cls = create_handler(cache, tmp_path, tmp_path)
        hq_srv = HTTPServer(("127.0.0.1", 0), handler_cls)
        hq_port = hq_srv.server_address[1]
        hq_thread = threading.Thread(target=hq_srv.serve_forever, daemon=True)
        hq_thread.start()
        try:
            reporter = AgentHQReporter(endpoint=f"http://127.0.0.1:{hq_port}", feeds_dir=feeds_dir)
            channel = reporter.heartbeat(
                "push-coder",
                name="推送编码官",
                work_state="active",
                bubble_text="实时编码中",
                current_project="my-app",
                tokens_used=8800,
                spawn_from="feed-researcher",
            )
            assert channel == "http"

            with urllib.request.urlopen(f"http://127.0.0.1:{hq_port}/api/v1/snapshot?force=1", timeout=3) as resp:  # noqa: S310
                snap_json = json.loads(resp.read().decode("utf-8"))

            agent_map = {a["id"]: a for a in snap_json["agents"]}
            assert {"feed-researcher", "pull-writer", "push-coder"}.issubset(agent_map.keys())
            assert "[REDACTED]" in agent_map["feed-researcher"]["bubbleText"]
            assert "sk-1234567890" not in json.dumps(snap_json)
            assert any(
                lnk["fromAgentId"] == "feed-researcher" and lnk["toAgentId"] == "push-coder"
                for lnk in snap_json["spawnLinks"]
            )

            # 验证 DELETE /api/v1/agents/push-coder
            del_req = urllib.request.Request(f"http://127.0.0.1:{hq_port}/api/v1/agents/push-coder", method="DELETE")
            with urllib.request.urlopen(del_req, timeout=3) as resp:  # noqa: S310
                del_res = json.loads(resp.read().decode("utf-8"))
            assert del_res["removed"] is True

            # 验证离线自动降级零端口 JSON File Feed
            offline_reporter = AgentHQReporter(endpoint="http://127.0.0.1:1", feeds_dir=feeds_dir, timeout_seconds=0.2)
            fb_channel = offline_reporter.heartbeat("offline-bot", name="离线助手", work_state="active")
            assert fb_channel == "json_feed"
            assert (feeds_dir / "agent-offline-bot.json").is_file()

            # 验证本机物理显示器拓扑枚举与实时桌面抓屏 REST 端点
            with urllib.request.urlopen(f"http://127.0.0.1:{hq_port}/api/v1/displays", timeout=4) as resp:  # noqa: S310
                topo_json = json.loads(resp.read().decode("utf-8"))
            assert topo_json["totalCount"] >= 1
            assert len(topo_json["displays"]) == topo_json["totalCount"]
            first_disp_id = topo_json["displays"][0]["id"]

            with urllib.request.urlopen(
                f"http://127.0.0.1:{hq_port}/api/v1/displays/capture?id={first_disp_id}&maxW=160&quality=60",
                timeout=5,
            ) as resp:  # noqa: S310
                cap_json = json.loads(resp.read().decode("utf-8"))
            assert cap_json["displayId"] == first_disp_id
            assert cap_json["dataUrl"].startswith("data:image/jpeg;base64,")
            assert 80 <= cap_json["width"] <= 160

            with urllib.request.urlopen(
                f"http://127.0.0.1:{hq_port}/api/v1/displays/capture-all?maxW=140&quality=55",
                timeout=6,
            ) as resp:  # noqa: S310
                caps_json = json.loads(resp.read().decode("utf-8"))
            assert len(caps_json) == topo_json["totalCount"]
        finally:
            hq_srv.shutdown()
            hq_srv.server_close()
    finally:
        pull_srv.shutdown()
        pull_srv.server_close()
