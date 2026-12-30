"""[零依赖外部接入 SDK · Python] 适配 CrewAI / LangGraph / AutoGen / OpenAI Agents SDK / 自定义脚本。

支持双通道投递：
1. 优先 HTTP POST 到本地 OPC 项目（Web 默认 4329，便携桌面 opc.exe 默认 4330）；
2. 若本地 HTTP 不可达，自动降级写入零端口 JSON Feed 文件（~/.agent-company-hq/feeds/<agent_id>.json）。

License: MIT
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


def _iso_now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


class AgentHQReporter:
    """[通用 Agent 上报客户端] 零第三方依赖，线程/进程安全，单行接入 2.5D 像素办公室展示。"""

    def __init__(
        self,
        endpoint: str | None = None,
        feeds_dir: str | Path | None = None,
        token: str | None = None,
        timeout_seconds: float = 1.5,
        fallback_to_file_feed: bool = True,
    ) -> None:
        self.endpoints: list[str] = (
            [endpoint.rstrip("/")]
            if endpoint
            else [
                os.environ.get("AGENT_HQ_URL", "http://127.0.0.1:4330").rstrip("/"),
                "http://127.0.0.1:4329",
            ]
        )
        self.feeds_dir = Path(feeds_dir) if feeds_dir else (Path.home() / ".agent-company-hq" / "feeds")
        self.token = token if token is not None else os.environ.get("AGENT_HQ_INGEST_TOKEN", "").strip()
        self.timeout_seconds = timeout_seconds
        self.fallback_to_file_feed = fallback_to_file_feed

    def _post_json(self, route: str, payload: dict[str, Any]) -> bool:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"

        for base in self.endpoints:
            url = f"{base}{route}"
            req = urllib.request.Request(url, data=body, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:  # noqa: S310
                    if 200 <= resp.status < 300:
                        return True
            except (urllib.error.URLError, TimeoutError, OSError):
                continue
        return False

    def _write_feed_file(self, filename_stem: str, payload: dict[str, Any]) -> Path:
        self.feeds_dir.mkdir(parents=True, exist_ok=True)
        safe_stem = "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "-" for ch in filename_stem)
        target = self.feeds_dir / f"{safe_stem}.json"
        tmp = self.feeds_dir / f".{safe_stem}.tmp"
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(target)
        return target

    def heartbeat(
        self,
        agent_id: str,
        *,
        name: str | None = None,
        role_title: str | None = None,
        room: str = "main_hall",
        sprite_id: str | None = None,
        work_state: str = "active",
        bubble_text: str = "",
        current_project: str = "",
        model: str = "",
        session_title: str = "",
        tokens_used: int = 0,
        spawn_from: str | None = None,
        ttl_seconds: int = 300,
    ) -> str:
        """上报单个 Agent 实时状态，返回投递通道 ('http' | 'json_feed' | 'dropped')。"""
        payload: dict[str, Any] = {
            "agentId": agent_id,
            "room": room,
            "engine": "custom_push",
            "workState": work_state,
            "bubbleText": bubble_text,
            "currentProject": current_project,
            "model": model,
            "sessionTitle": session_title or bubble_text,
            "tokensUsed": int(tokens_used),
            "ttlSeconds": int(ttl_seconds),
            "updatedAt": _iso_now(),
        }
        if name:
            payload["name"] = name
        if role_title:
            payload["roleTitle"] = role_title
        if sprite_id:
            payload["spriteId"] = sprite_id
        if spawn_from:
            payload["spawnFromAgentId"] = spawn_from

        if self._post_json("/api/v1/heartbeat", payload):
            return "http"
        if self.fallback_to_file_feed:
            payload["engine"] = "json_feed"
            self._write_feed_file(f"agent-{agent_id}", payload)
            return "json_feed"
        return "dropped"

    def push_team(
        self,
        agents: list[dict[str, Any]],
        *,
        source: str = "python-sdk",
        spawn_links: list[dict[str, Any]] | None = None,
    ) -> str:
        """批量上报整支 Agent 团队状态与派单连线。"""
        payload: dict[str, Any] = {
            "source": source,
            "engine": "custom_push",
            "updatedAt": _iso_now(),
            "agents": agents,
            "spawnLinks": spawn_links or [],
        }
        if self._post_json("/api/v1/snapshot/push", payload):
            return "http"
        if self.fallback_to_file_feed:
            payload["engine"] = "json_feed"
            self._write_feed_file(f"team-{source}", payload)
            return "json_feed"
        return "dropped"

    @contextmanager
    def track(
        self,
        agent_id: str,
        *,
        name: str | None = None,
        role_title: str | None = None,
        project: str = "",
        task_label: str = "执行任务中",
        sprite_id: str | None = None,
        spawn_from: str | None = None,
    ) -> Iterator[None]:
        """上下文管理器：进入时点亮工位敲代码 (active)，正常结束切回 recent，异常切为 alert。"""
        self.heartbeat(
            agent_id,
            name=name,
            role_title=role_title,
            sprite_id=sprite_id,
            work_state="active",
            bubble_text=task_label,
            current_project=project,
            spawn_from=spawn_from,
        )
        try:
            yield
        except Exception as exc:
            self.heartbeat(
                agent_id,
                name=name,
                role_title=role_title,
                sprite_id=sprite_id,
                work_state="alert",
                bubble_text=f"异常: {type(exc).__name__}",
                current_project=project,
            )
            raise
        else:
            self.heartbeat(
                agent_id,
                name=name,
                role_title=role_title,
                sprite_id=sprite_id,
                work_state="recent",
                bubble_text=f"已完成 · {task_label}",
                current_project=project,
            )


if __name__ == "__main__":
    reporter = AgentHQReporter()
    channel = reporter.push_team(
        source="demo-crew",
        agents=[
            {
                "agentId": "demo-lead",
                "name": "规划总控",
                "roleTitle": "CrewAI / LangGraph Planner",
                "spriteId": "char_chief",
                "workState": "active",
                "bubbleText": "拆解多代理研究任务",
                "currentProject": "demo-project",
                "tokensUsed": 9200,
            },
            {
                "agentId": "demo-worker",
                "name": "执行专员",
                "roleTitle": "Worker Agent",
                "spriteId": "char_uiux",
                "workState": "active",
                "bubbleText": "执行外部 SDK 示例中",
                "currentProject": "demo-project",
                "tokensUsed": 16400,
                "spawnFromAgentId": "demo-lead",
            },
        ],
    )
    print(f"[AgentHQReporter] 演示团队推送完成，使用通道: {channel}")
