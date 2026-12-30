"""[通用多引擎与外部团队接入层] 支持 team.config.json、Claude Code、Cursor/OpenCode、Codex 自定义角色、零端口 JSON Feed、HTTP Pull 与本地 HTTP Push。"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import tomli

from backend.models import (
    AgentChecklist,
    AgentEmployee,
    CustomAgentConfig,
    DataSourceHealth,
    DepartmentId,
    EngineId,
    EngineMetrics,
    EngineSessionItem,
    ExternalAgentEvent,
    ExternalSpawnLink,
    ExternalTeamPayload,
    McpServerItem,
    PullEndpointConfig,
    RoomId,
    SkillMatrixItem,
    SpawnLinkItem,
    TeamConfig,
    WorkState,
)

# [可用像素角色精灵池] 严格对齐 public/assets/kairo/kairo_atlas.json 全部 13 套完整多帧角色精灵
AVAILABLE_SPRITES: tuple[str, ...] = (
    "char_chief",
    "char_liveops",
    "char_visual",
    "char_uiux",
    "char_infra",
    "char_qa",
    "char_strategy",
    "char_curator",
    "char_gamedev",
    "char_game_b",
    "char_game_c",
    "char_game_d",
    "char_game_e",
)

SENSITIVE_PATTERNS = re.compile(
    r"(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9\._\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|token=[A-Za-z0-9_\-]{10,})",
    re.IGNORECASE,
)


def sanitize_text(raw: str, max_len: int = 80) -> str:
    cleaned = (raw or "").replace("\r", " ").replace("\n", " ").strip()
    cleaned = SENSITIVE_PATTERNS.sub("[REDACTED]", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_len:
        return cleaned[:max_len] + "…"
    return cleaned


def pick_sprite_for_id(agent_id: str, preferred: str | None = None) -> str:
    if preferred and preferred in AVAILABLE_SPRITES:
        return preferred
    idx = sum(ord(ch) for ch in agent_id) % len(AVAILABLE_SPRITES)
    return AVAILABLE_SPRITES[idx]


def parse_iso_timestamp(value: str | None, fallback_ts: float) -> float:
    if not value:
        return fallback_ts
    try:
        cleaned = value.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        return datetime.fromisoformat(cleaned).timestamp()
    except ValueError:
        return fallback_ts


def iso_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone().isoformat(timespec="seconds")


def resolve_config_path(project_root: Path, home_dir: Path) -> Path:
    """[配置路径解析] 优先级：环境变量 AGENT_HQ_CONFIG > 项目根 team.config.json > ~/.agent-company-hq/team.config.json。"""
    env_cfg = os.environ.get("AGENT_HQ_CONFIG", "").strip()
    if env_cfg:
        return Path(env_cfg)
    local_cfg = project_root / "team.config.json"
    if local_cfg.is_file():
        return local_cfg
    return home_dir / ".agent-company-hq" / "team.config.json"


def resolve_feeds_dir(config: TeamConfig, home_dir: Path) -> Path:
    """[零端口 Feed 目录解析] 默认 ~/.agent-company-hq/feeds，任何外部脚本可直接投递 JSON。"""
    if config.feedsDir.strip():
        return Path(config.feedsDir.strip())
    return home_dir / ".agent-company-hq" / "feeds"


def load_team_config(config_path: Path) -> TeamConfig:
    if not config_path.is_file():
        return TeamConfig()
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8", errors="ignore"))
        return TeamConfig.model_validate(raw)
    except (OSError, ValueError):
        return TeamConfig()


def save_team_config(config_path: Path, config: TeamConfig) -> TeamConfig:
    config_path.parent.mkdir(parents=True, exist_ok=True)
    # 清洗空 ID 并规范精灵 ID
    cleaned_agents: list[CustomAgentConfig] = []
    seen_ids: set[str] = set()
    for ag in config.agents:
        aid = re.sub(r"[^A-Za-z0-9_\-\.]", "-", ag.id.strip())
        if not aid or aid in seen_ids:
            continue
        seen_ids.add(aid)
        cleaned_agents.append(
            ag.model_copy(
                update={
                    "id": aid,
                    "name": sanitize_text(ag.name or aid, 32),
                    "roleTitle": sanitize_text(ag.roleTitle, 100),
                    "spriteId": pick_sprite_for_id(aid, ag.spriteId),
                }
            )
        )
    normalized = config.model_copy(
        update={
            "companyName": sanitize_text(config.companyName, 60),
            "agents": cleaned_agents,
        }
    )
    config_path.write_text(
        normalized.model_dump_json(indent=2),
        encoding="utf-8",
    )
    return normalized


class ExternalIngestStore:
    """[线程安全 HTTP Push 内存态] 接收本地外部框架（CrewAI / LangGraph / AutoGen / Hooks）实时心跳与整队推送。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: dict[str, tuple[ExternalAgentEvent, float]] = {}
        self._spawn_links: list[tuple[ExternalSpawnLink, float]] = []

    def upsert_agent(self, event: ExternalAgentEvent, now_ts: float | None = None) -> ExternalAgentEvent:
        ts = now_ts if now_ts is not None else time.time()
        aid = event.resolved_id()
        if not aid:
            raise ValueError("agentId 不能为空")
        sanitized = event.model_copy(
            update={
                "agentId": aid,
                "id": aid,
                "name": sanitize_text(event.name, 36) if event.name else None,
                "roleTitle": sanitize_text(event.roleTitle, 100) if event.roleTitle else None,
                "bubbleText": sanitize_text(event.bubbleText, 48),
                "currentProject": sanitize_text(event.currentProject, 48),
                "sessionTitle": sanitize_text(event.sessionTitle, 64),
                "model": sanitize_text(event.model, 48),
                "evidenceKind": sanitize_text(event.evidenceKind or "http_push", 48),
                "updatedAt": event.updatedAt or iso_from_ts(ts),
            }
        )
        with self._lock:
            self._events[aid] = (sanitized, parse_iso_timestamp(sanitized.updatedAt, ts))
            if sanitized.spawnFromAgentId and sanitized.spawnFromAgentId.strip() != aid:
                link = ExternalSpawnLink(
                    fromAgentId=sanitized.spawnFromAgentId.strip(),
                    toAgentId=aid,
                    status="running" if sanitized.workState == "active" else "done",
                    engine=sanitized.engine,
                    projectSlug=sanitized.currentProject or "external",
                    updatedAt=sanitized.updatedAt,
                )
                self._spawn_links.insert(0, (link, ts))
                self._spawn_links = self._spawn_links[:30]
        return sanitized

    def push_team_payload(self, payload: ExternalTeamPayload, now_ts: float | None = None) -> int:
        ts = now_ts if now_ts is not None else time.time()
        count = 0
        for ev in payload.agents:
            if not ev.resolved_id():
                continue
            merged = ev
            if not ev.updatedAt and payload.updatedAt:
                merged = ev.model_copy(update={"updatedAt": payload.updatedAt})
            self.upsert_agent(merged, now_ts=ts)
            count += 1
        if payload.spawnLinks:
            with self._lock:
                for link in payload.spawnLinks:
                    if link.fromAgentId.strip() and link.toAgentId.strip() and link.fromAgentId != link.toAgentId:
                        self._spawn_links.insert(0, (link, parse_iso_timestamp(link.updatedAt, ts)))
                self._spawn_links = self._spawn_links[:30]
        return count

    def delete_agent(self, agent_id: str) -> bool:
        with self._lock:
            existed = agent_id in self._events
            self._events.pop(agent_id, None)
            self._spawn_links = [
                (lnk, ts)
                for (lnk, ts) in self._spawn_links
                if lnk.fromAgentId != agent_id and lnk.toAgentId != agent_id
            ]
            return existed

    def get_snapshot_items(self) -> tuple[list[tuple[ExternalAgentEvent, float]], list[tuple[ExternalSpawnLink, float]]]:
        with self._lock:
            return list(self._events.values()), list(self._spawn_links)


def _decode_claude_project_folder(folder_name: str) -> str:
    """将 ~/.claude/projects/D--Workspace-MyApp 这类编码目录名还原为可读项目 slug。"""
    cleaned = folder_name.strip("-")
    if not cleaned:
        return "global"
    parts = [p for p in re.split(r"-+", cleaned) if p]
    if not parts:
        return "global"
    return parts[-1]


def collect_claude_code_sessions(
    home_dir: Path,
    now_ts: float,
    known_slugs: set[str],
    attribute_fn: Any,
    classify_fn: Any,
    health: list[DataSourceHealth],
) -> tuple[list[EngineSessionItem], EngineMetrics]:
    """[Claude Code 只读采集器] 首尾采样 ~/.claude/projects/*/*.jsonl，严禁透传对话全文与密钥。"""
    projects_dir = home_dir / ".claude" / "projects"
    metrics = EngineMetrics(
        engine="claude",
        label="Claude Code",
        available=False,
        note="未检测到 ~/.claude/projects",
    )
    if not projects_dir.is_dir():
        health.append(
            DataSourceHealth(
                sourceId="claude_projects",
                label="Claude Code sessions",
                engine="claude",
                ok=False,
                recordCount=0,
                note="未发现 ~/.claude/projects",
            )
        )
        return [], metrics

    jsonl_files: list[tuple[float, Path, str]] = []
    try:
        for proj_dir in projects_dir.iterdir():
            if not proj_dir.is_dir():
                continue
            for jf in proj_dir.glob("*.jsonl"):
                try:
                    mtime = jf.stat().st_mtime
                    jsonl_files.append((mtime, jf, proj_dir.name))
                except OSError:
                    continue
    except OSError:
        pass

    total_cnt = len(jsonl_files)
    jsonl_files.sort(key=lambda item: item[0], reverse=True)

    sessions: list[EngineSessionItem] = []
    active_5m = 0
    active_24h = 0
    tokens_24h = 0

    for mtime, jf, proj_folder in jsonl_files[:40]:
        age_sec = max(0.0, now_ts - mtime)
        mins_ago = round(age_sec / 60.0, 1)
        if mins_ago > 7 * 1440:
            continue

        cwd_raw = ""
        model_name = "claude-code"
        last_type = "jsonl_mtime"
        last_stop_reason = ""
        tok_total = 0
        line_count = 0

        try:
            file_size = jf.stat().st_size
            with jf.open("rb") as fh:
                head_bytes = fh.read(min(file_size, 8192))
                tail_start = max(0, file_size - 32768)
                fh.seek(tail_start)
                tail_bytes = fh.read()

            combined_lines = (
                head_bytes.decode("utf-8", errors="ignore").splitlines()[:15]
                + tail_bytes.decode("utf-8", errors="ignore").splitlines()[-25:]
            )
            line_count = max(len(combined_lines), int(file_size / 1400))
            for line in combined_lines:
                line = line.strip()
                if not line or not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(obj, dict):
                    continue
                if not cwd_raw and isinstance(obj.get("cwd"), str):
                    cwd_raw = obj["cwd"]
                if isinstance(obj.get("type"), str) and obj["type"]:
                    last_type = obj["type"]
                if isinstance(obj.get("stop_reason"), str):
                    last_stop_reason = obj["stop_reason"]
                msg = obj.get("message")
                if isinstance(msg, dict):
                    m = msg.get("model")
                    if isinstance(m, str) and m:
                        model_name = m
                    sr = msg.get("stop_reason")
                    if isinstance(sr, str):
                        last_stop_reason = sr
                    usage = msg.get("usage")
                    if isinstance(usage, dict):
                        tok_total += int(usage.get("input_tokens") or 0) + int(usage.get("output_tokens") or 0)
        except OSError:
            pass

        slug = "global"
        if cwd_raw:
            clean_cwd = cwd_raw.replace("\\", "/")
            parts = [p for p in clean_cwd.split("/") if p]
            for seg in reversed(parts):
                if seg.lower() in known_slugs:
                    slug = seg
                    break
            if slug == "global" and parts:
                slug = parts[-1]
        else:
            slug = _decode_claude_project_folder(proj_folder)

        is_turn_done = last_stop_reason == "end_turn"
        if not is_turn_done and age_sec <= 120.0:
            state: WorkState = "active"
            ev_kind = f"claude_jsonl:running:{last_type}"
            active_5m += 1
        elif mins_ago <= 1440.0:
            state = "recent"
            ev_kind = "claude_jsonl:turn_done" if is_turn_done else f"claude_jsonl:{last_type}"
        else:
            state = "idle"
            ev_kind = f"claude_jsonl:{last_type}"

        if mins_ago <= 1440.0:
            active_24h += 1
            tokens_24h += tok_total

        title = f"Claude 会话 #{jf.stem[:6]} ({line_count} lines · {last_type})"
        mapped_agent, attribution = attribute_fn("", slug, title)
        cwd_short = "/".join(cwd_raw.replace("\\", "/").split("/")[-2:]) if cwd_raw else proj_folder[:24]

        sessions.append(
            EngineSessionItem(
                id=f"claude:{jf.stem[:12]}",
                engine="claude",
                title=sanitize_text(title, 58),
                model=sanitize_text(model_name, 40),
                projectSlug=slug,
                cwdShort=cwd_short or "global",
                agentRoleRaw="",
                mappedAgentId=mapped_agent,
                attribution=attribution,
                workState=state,
                evidenceKind=ev_kind,
                updatedAt=iso_from_ts(mtime),
                minutesAgo=mins_ago,
                tokensUsed=tok_total,
                spawnedChildren=0,
                category=classify_fn(slug),
            )
        )

    metrics = EngineMetrics(
        engine="claude",
        label="Claude Code",
        totalSessions=total_cnt,
        active5m=active_5m,
        active24h=active_24h,
        tokens24h=tokens_24h,
        available=True,
        note="只读 ~/.claude/projects/*.jsonl 首尾采样",
    )
    health.append(
        DataSourceHealth(
            sourceId="claude_projects",
            label="Claude Code sessions",
            engine="claude",
            ok=True,
            recordCount=total_cnt,
            schemaHint="projects/*/*.jsonl",
            note=f"24h 活跃 {active_24h} 条",
        )
    )
    return sessions, metrics


def collect_extra_mcps(
    home_dir: Path,
    workspace_roots: list[Path],
    include_claude: bool,
    include_cursor: bool,
) -> list[tuple[str, EngineId, str, str, bool, str]]:
    """[扩展 MCP 脱敏采集] 仅提取白名单字段 (name, engine, command, transport, enabled, sourceLabel)，严禁读取 env/headers。"""
    found: list[tuple[str, EngineId, str, str, bool, str]] = []

    candidates: list[tuple[EngineId, Path, str]] = []
    if include_claude:
        candidates.append(("claude", home_dir / ".claude" / ".claude.json", "~/.claude/.claude.json"))
        candidates.append(("claude", home_dir / ".claude" / "settings.json", "~/.claude/settings.json"))
    if include_cursor:
        candidates.append(("cursor", home_dir / ".cursor" / "mcp.json", "~/.cursor/mcp.json"))
    for ws in workspace_roots[:8]:
        if include_claude:
            candidates.append(("claude", ws / ".mcp.json", f"{ws.name}/.mcp.json"))
        if include_cursor:
            candidates.append(("cursor", ws / ".cursor" / "mcp.json", f"{ws.name}/.cursor/mcp.json"))

    for engine, path, label in candidates:
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(data, dict):
            continue
        servers = data.get("mcpServers")
        if not isinstance(servers, dict):
            continue
        for srv_name, cfg in servers.items():
            if not isinstance(cfg, dict):
                continue
            cmd = str(cfg.get("command") or cfg.get("url") or "unknown")
            cmd_safe = cmd.split("?")[0]
            if "/" in cmd_safe or "\\" in cmd_safe:
                if not cmd_safe.startswith("http"):
                    cmd_safe = Path(cmd_safe).name
            transport = "http" if str(cfg.get("url") or "").startswith("http") else "stdio"
            enabled = not bool(cfg.get("disabled", False))
            found.append((str(srv_name), engine, cmd_safe, transport, enabled, label))
    return found


def collect_cursor_skills(home_dir: Path) -> list[tuple[EngineId, Path, bool]]:
    """返回 Cursor 技能目录列表，供主技能矩阵采集器统一扫描。"""
    dirs: list[tuple[EngineId, Path, bool]] = []
    for sub, is_builtin in (("skills", False), ("skills-cursor", True)):
        cand = home_dir / ".cursor" / sub
        if cand.is_dir():
            dirs.append(("cursor", cand, is_builtin))
    return dirs


def _parse_frontmatter_agent_md(path: Path, source_tag: str) -> CustomAgentConfig | None:
    try:
        head = path.read_text(encoding="utf-8", errors="ignore")[:3200]
    except OSError:
        return None
    name_m = re.search(r"^name:\s*(.+)$", head, re.M)
    desc_m = re.search(r"^description:\s*(.+)$", head, re.M)
    stem = path.stem.strip()
    raw_name = name_m.group(1).strip().strip("\"'") if name_m else stem
    desc = desc_m.group(1).strip().strip("\"'") if desc_m else f"{source_tag} 专职代理"
    aid = re.sub(r"[^A-Za-z0-9_\-\.]", "-", (stem or raw_name).lower()).strip("-")
    if not aid:
        return None
    return CustomAgentConfig(
        id=aid,
        name=sanitize_text(raw_name, 28),
        roleTitle=sanitize_text(desc, 96),
        department="core_ops",
        room="main_hall",
        lineBadge=source_tag,
        spriteId=pick_sprite_for_id(aid),
        codexRole=aid.replace("-", "_"),
        matchRoles=[aid, aid.replace("-", "_"), raw_name.lower()],
        profilePath=str(path),
    )


def discover_local_agents(
    home_dir: Path,
    workspace_roots: list[Path],
    agent_os_root: Path,
    connectors_claude: bool,
    connectors_codex: bool,
    connectors_cursor: bool,
    connectors_opencode: bool,
) -> list[CustomAgentConfig]:
    """[本机多框架 Agent 自动发现] 扫描 Claude Code / Codex / Cursor / OpenCode / Agent OS 角色定义。"""
    discovered: dict[str, CustomAgentConfig] = {}

    def register(cfg: CustomAgentConfig | None) -> None:
        if cfg and cfg.id not in discovered:
            discovered[cfg.id] = cfg

    # 1. 自定义 Agent OS 目录 (<agent_os_root>/agents/*/PROFILE.md)
    agents_dir = agent_os_root / "agents"
    if agents_dir.is_dir():
        for sub in sorted(agents_dir.iterdir()):
            if not sub.is_dir():
                continue
            prof = sub / "PROFILE.md"
            if not prof.is_file():
                continue
            aid = sub.name
            register(
                CustomAgentConfig(
                    id=aid,
                    name=aid,
                    roleTitle=f"Agent OS 专职角色 · {aid}",
                    department="core_ops",
                    room="main_hall",
                    lineBadge="OS",
                    spriteId=pick_sprite_for_id(aid),
                    codexRole=aid.replace("-", "_"),
                    matchRoles=[aid, aid.replace("-", "_")],
                    profilePath=str(prof),
                    lessonsPath=str(sub / "lessons.md") if (sub / "lessons.md").is_file() else "",
                )
            )

    # 2. Claude Code 自定义子代理 (~/.claude/agents/*.md & <ws>/.claude/agents/*.md)
    if connectors_claude:
        claude_agent_dirs = [home_dir / ".claude" / "agents"] + [ws / ".claude" / "agents" for ws in workspace_roots[:8]]
        for cdir in claude_agent_dirs:
            if not cdir.is_dir():
                continue
            for md in sorted(cdir.glob("*.md"))[:13]:
                if md.name.lower() == "readme.md":
                    continue
                register(_parse_frontmatter_agent_md(md, "Claude"))

    # 3. Codex 自定义角色 (~/.codex/agents/*.toml)
    if connectors_codex:
        codex_agents_dir = home_dir / ".codex" / "agents"
        if codex_agents_dir.is_dir():
            for tf in sorted(codex_agents_dir.glob("*.toml"))[:13]:
                try:
                    raw_toml = tomli.loads(tf.read_text(encoding="utf-8", errors="ignore"))
                except (OSError, tomli.TOMLDecodeError):
                    continue
                rname = str(raw_toml.get("name") or tf.stem).strip()
                rdesc = str(raw_toml.get("description") or f"Codex Agent · {rname}").strip()
                aid = re.sub(r"[^A-Za-z0-9_\-\.]", "-", rname.lower()).strip("-")
                if not aid:
                    continue
                register(
                    CustomAgentConfig(
                        id=aid,
                        name=sanitize_text(rname, 28),
                        roleTitle=sanitize_text(rdesc, 96),
                        department="core_ops",
                        room="main_hall",
                        lineBadge="Codex",
                        spriteId=pick_sprite_for_id(aid),
                        codexRole=rname,
                        matchRoles=[rname.lower(), aid, aid.replace("-", "_")],
                        profilePath=str(tf),
                    )
                )

    # 4. Cursor & OpenCode 自定义代理
    extra_dirs: list[tuple[Path, str]] = []
    if connectors_cursor:
        extra_dirs.append((home_dir / ".cursor" / "agents", "Cursor"))
        for ws in workspace_roots[:8]:
            extra_dirs.append((ws / ".cursor" / "agents", "Cursor"))
    if connectors_opencode:
        extra_dirs.append((home_dir / ".opencode" / "agent", "OpenCode"))
        for ws in workspace_roots[:8]:
            extra_dirs.append((ws / ".opencode" / "agent", "OpenCode"))
    for adir, tag in extra_dirs:
        if not adir.is_dir():
            continue
        for md in sorted(adir.glob("*.md"))[:13]:
            if md.name.lower() == "readme.md":
                continue
            register(_parse_frontmatter_agent_md(md, tag))

    return list(discovered.values())[:13]


def _parse_external_payload_dict(
    raw: Any,
    default_engine: EngineId,
    fallback_ts: float,
) -> tuple[list[tuple[ExternalAgentEvent, float]], list[tuple[ExternalSpawnLink, float]]]:
    events: list[tuple[ExternalAgentEvent, float]] = []
    links: list[tuple[ExternalSpawnLink, float]] = []
    if not isinstance(raw, dict):
        return events, links

    # 兼容整队格式 { "agents": [...], "spawnLinks": [...] }
    if isinstance(raw.get("agents"), list):
        try:
            payload = ExternalTeamPayload.model_validate(raw)
        except ValueError:
            return events, links
        base_ts = parse_iso_timestamp(payload.updatedAt, fallback_ts)
        for ev in payload.agents:
            aid = ev.resolved_id()
            if not aid:
                continue
            ev_ts = parse_iso_timestamp(ev.updatedAt, base_ts)
            eng = ev.engine if ev.engine != "custom_push" else (payload.engine or default_engine)
            events.append((ev.model_copy(update={"agentId": aid, "id": aid, "engine": eng}), ev_ts))
            if ev.spawnFromAgentId and ev.spawnFromAgentId.strip() != aid:
                links.append(
                    (
                        ExternalSpawnLink(
                            fromAgentId=ev.spawnFromAgentId.strip(),
                            toAgentId=aid,
                            status="running" if ev.workState == "active" else "done",
                            engine=eng,
                            projectSlug=ev.currentProject or payload.source,
                            updatedAt=iso_from_ts(ev_ts),
                        ),
                        ev_ts,
                    )
                )
        for lnk in payload.spawnLinks:
            if lnk.fromAgentId and lnk.toAgentId and lnk.fromAgentId != lnk.toAgentId:
                links.append((lnk, parse_iso_timestamp(lnk.updatedAt, base_ts)))
        return events, links

    # 兼容单 Agent 心跳 JSON 文件
    if raw.get("agentId") or raw.get("id"):
        try:
            ev = ExternalAgentEvent.model_validate(raw)
        except ValueError:
            return events, links
        aid = ev.resolved_id()
        if aid:
            ev_ts = parse_iso_timestamp(ev.updatedAt, fallback_ts)
            eng = ev.engine if ev.engine != "custom_push" else default_engine
            events.append((ev.model_copy(update={"agentId": aid, "id": aid, "engine": eng}), ev_ts))
            if ev.spawnFromAgentId and ev.spawnFromAgentId.strip() != aid:
                links.append(
                    (
                        ExternalSpawnLink(
                            fromAgentId=ev.spawnFromAgentId.strip(),
                            toAgentId=aid,
                            status="running" if ev.workState == "active" else "done",
                            engine=eng,
                            projectSlug=ev.currentProject or "feed",
                            updatedAt=iso_from_ts(ev_ts),
                        ),
                        ev_ts,
                    )
                )
    return events, links


def collect_json_feeds(
    feeds_dir: Path,
    now_ts: float,
    health: list[DataSourceHealth],
) -> tuple[list[tuple[ExternalAgentEvent, float]], list[tuple[ExternalSpawnLink, float]]]:
    """[零端口 JSON Feed 采集器] 扫描 ~/.agent-company-hq/feeds/*.json，无需网络端口即可对接任意外部 Agent。"""
    if not feeds_dir.is_dir():
        health.append(
            DataSourceHealth(
                sourceId="local_json_feeds",
                label="本地 JSON Feed 目录",
                engine="json_feed",
                ok=False,
                recordCount=0,
                schemaHint="feeds/*.json",
                note="待投放 JSON 文件即可自动接入",
            )
        )
        return [], []

    events: list[tuple[ExternalAgentEvent, float]] = []
    links: list[tuple[ExternalSpawnLink, float]] = []
    file_count = 0

    for jf in sorted(feeds_dir.glob("*.json"))[:40]:
        if jf.name.startswith("."):
            continue
        file_count += 1
        try:
            mtime = jf.stat().st_mtime
            raw = json.loads(jf.read_text(encoding="utf-8", errors="ignore"))
        except (OSError, json.JSONDecodeError):
            continue
        evs, lnks = _parse_external_payload_dict(raw, "json_feed", mtime)
        events.extend(evs)
        links.extend(lnks)

    health.append(
        DataSourceHealth(
            sourceId="local_json_feeds",
            label="本地 JSON Feed 目录",
            engine="json_feed",
            ok=file_count > 0,
            recordCount=len(events),
            schemaHint="feeds/*.json",
            note=f"扫描 {file_count} 份文件，识别 {len(events)} 个外部状态" if file_count else "目录就绪，等待外部投递",
        )
    )
    return events, links


def collect_http_pull_endpoints(
    endpoints: list[PullEndpointConfig],
    now_ts: float,
    health: list[DataSourceHealth],
) -> tuple[list[tuple[ExternalAgentEvent, float]], list[tuple[ExternalSpawnLink, float]]]:
    """[外部 HTTP Pull 只读轮询器] 拉取用户配置的外部 Agent 团队 JSON 状态端点。"""
    events: list[tuple[ExternalAgentEvent, float]] = []
    links: list[tuple[ExternalSpawnLink, float]] = []

    for ep in endpoints:
        if not ep.enabled:
            continue
        url = ep.url.strip()
        if not (url.startswith("http://") or url.startswith("https://")):
            health.append(
                DataSourceHealth(
                    sourceId=f"pull:{ep.id}",
                    label=f"Pull · {ep.label}",
                    engine="http_pull",
                    ok=False,
                    recordCount=0,
                    note="仅支持 http:// 或 https:// 地址",
                )
            )
            continue

        timeout_s = max(0.3, min(3.0, ep.timeoutMs / 1000.0))
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "AgentCompanyHQ/1.0"})
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310
                body = resp.read(512 * 1024).decode("utf-8", errors="ignore")
            raw = json.loads(body)
            evs, lnks = _parse_external_payload_dict(raw, "http_pull", now_ts)
            events.extend(evs)
            links.extend(lnks)
            health.append(
                DataSourceHealth(
                    sourceId=f"pull:{ep.id}",
                    label=f"Pull · {ep.label}",
                    engine="http_pull",
                    ok=True,
                    recordCount=len(evs),
                    schemaHint=url[:48],
                    note=f"已同步 {len(evs)} 位 Agent",
                )
            )
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            health.append(
                DataSourceHealth(
                    sourceId=f"pull:{ep.id}",
                    label=f"Pull · {ep.label}",
                    engine="http_pull",
                    ok=False,
                    recordCount=0,
                    schemaHint=url[:48],
                    note=f"连接降级: {str(exc)[:60]}",
                )
            )

    return events, links


def apply_external_events(
    agents: list[AgentEmployee],
    sessions: list[EngineSessionItem],
    spawn_links: list[SpawnLinkItem],
    external_events: list[tuple[ExternalAgentEvent, float]],
    external_links: list[tuple[ExternalSpawnLink, float]],
    now_ts: float,
) -> tuple[list[AgentEmployee], list[EngineSessionItem], list[SpawnLinkItem], int, dict[EngineId, EngineMetrics]]:
    """[统一融合层] 将 HTTP Push / JSON Feed / HTTP Pull 外部事件融合进现有工位或自动扩容新员工。"""
    if not external_events and not external_links:
        return agents, sessions, spawn_links, 0, {}

    by_id: dict[str, AgentEmployee] = {a.id: a for a in agents}
    ordered_ids: list[str] = [a.id for a in agents]
    extra_sessions: list[EngineSessionItem] = []
    extra_links: list[SpawnLinkItem] = []
    metrics_by_engine: dict[EngineId, EngineMetrics] = {}

    def ensure_metric(eng: EngineId) -> EngineMetrics:
        if eng not in metrics_by_engine:
            lbl = {
                "custom_push": "HTTP Push / SDK",
                "json_feed": "JSON File Feed",
                "http_pull": "HTTP Pull 轮询",
                "paperclip": "Paperclip 只读",
                "cursor": "Cursor",
                "opencode": "OpenCode",
            }.get(eng, eng)
            metrics_by_engine[eng] = EngineMetrics(
                engine=eng,
                label=lbl,
                available=True,
                note="外部通用接口接入",
            )
        return metrics_by_engine[eng]

    # 对同一 agentId 只保留最新一条事件
    latest_by_agent: dict[str, tuple[ExternalAgentEvent, float]] = {}
    for ev, ts in external_events:
        aid = ev.resolved_id()
        if not aid:
            continue
        prev = latest_by_agent.get(aid)
        if prev is None or ts >= prev[1]:
            latest_by_agent[aid] = (ev, ts)

    for aid, (ev, ts) in latest_by_agent.items():
        age_sec = max(0.0, now_ts - ts)
        mins_ago = round(age_sec / 60.0, 1)
        ttl_s = max(30, ev.ttlSeconds)

        if ev.workState == "alert":
            eff_state: WorkState = "alert"
        elif ev.workState == "active" and age_sec <= ttl_s:
            eff_state = "active"
        elif mins_ago <= 1440.0 and ev.workState in ("active", "recent"):
            eff_state = "recent"
        else:
            eff_state = "idle"

        m = ensure_metric(ev.engine)
        m.totalSessions += 1
        if eff_state == "active":
            m.active5m += 1
        if mins_ago <= 1440.0:
            m.active24h += 1
            m.tokens24h += max(0, ev.tokensUsed)

        bubble = sanitize_text(ev.bubbleText, 42) or (
            f"{ev.currentProject} 执行中" if eff_state == "active" and ev.currentProject else "外部接口在线"
        )
        src_badge = "路由实证" if ev.evidenceKind.startswith("route_gate:") else "外部实证"
        t_lbl = "刚刚" if age_sec < 60.0 else (f"{int(mins_ago)}m 前" if mins_ago < 60.0 else f"{int(mins_ago // 60)}h 前")
        ev_note = (
            f"{ev.engine} · 执行中 ({ev.evidenceKind} · {src_badge})"
            if eff_state == "active"
            else f"{ev.engine} · {t_lbl} ({ev.evidenceKind} · {src_badge})"
        )

        if aid in by_id:
            existing = by_id[aid]
            existing_ts = parse_iso_timestamp(existing.evidenceAt, 0.0)
            # 外部实证事件在 active/alert 时优先覆盖；若已进入 recent，仅在比现有观测更新或现有空闲时接管
            should_override = (
                eff_state in ("active", "alert")
                or existing.workState in ("idle", "unknown")
                or (eff_state == "recent" and existing.workState == "recent" and ts >= existing_ts)
            )
            if should_override:
                by_id[aid] = existing.model_copy(
                    update={
                        "workState": eff_state,
                        "activeEngine": ev.engine,
                        "bubbleText": bubble,
                        "currentProject": ev.currentProject or existing.currentProject,
                        "evidenceAt": iso_from_ts(ts),
                        "evidenceNote": ev_note,
                        "externalUrl": ev.externalUrl or existing.externalUrl,
                        "sessions24h": existing.sessions24h + (1 if mins_ago <= 1440.0 else 0),
                        "tokens24h": existing.tokens24h + (max(0, ev.tokensUsed) if mins_ago <= 1440.0 else 0),
                    }
                )
        else:
            room: RoomId = ev.room or "main_hall"
            dept: DepartmentId = ev.department or ("game_studio" if room == "game_studio" else "core_ops")
            new_emp = AgentEmployee(
                id=aid,
                name=sanitize_text(ev.name or aid, 28),
                roleTitle=sanitize_text(ev.roleTitle or f"外部接入 Agent · {ev.engine}", 96),
                department=dept,
                room=room,
                lineBadge=sanitize_text(ev.lineBadge or "EXT", 12),
                spriteId=pick_sprite_for_id(aid, ev.spriteId),
                deskGridX=1,
                deskGridY=3,
                codexRole=aid,
                workState=eff_state,
                activeEngine=ev.engine,
                bubbleText=bubble,
                currentProject=ev.currentProject,
                evidenceAt=iso_from_ts(ts),
                evidenceNote=ev_note,
                sessions24h=1 if mins_ago <= 1440.0 else 0,
                tokens24h=max(0, ev.tokensUsed) if mins_ago <= 1440.0 else 0,
                lessonsBytes=0,
                lessonsLimitBytes=12288,
                lessonsHeadlineCount=0,
                externalUrl=ev.externalUrl,
                checklist=AgentChecklist(hardRedlines=ev.hardRedlines[:8]),
                managedProjects=ev.managedProjects[:8],
            )
            by_id[aid] = new_emp
            ordered_ids.append(aid)

        extra_sessions.append(
            EngineSessionItem(
                id=f"{ev.engine}:{aid[:14]}",
                engine=ev.engine,
                title=sanitize_text(ev.sessionTitle or ev.bubbleText or f"{ev.name or aid} 外部任务", 58),
                model=sanitize_text(ev.model or ev.engine, 40),
                projectSlug=ev.currentProject or "external",
                cwdShort=f"{ev.engine}/{aid}",
                agentRoleRaw=aid,
                mappedAgentId=aid,
                attribution="explicit_role",
                workState=eff_state,
                evidenceKind=ev.evidenceKind or ev.engine,
                updatedAt=iso_from_ts(ts),
                minutesAgo=mins_ago,
                tokensUsed=max(0, ev.tokensUsed),
                spawnedChildren=0,
                category="other",
            )
        )

    for lnk, lts in external_links:
        if lnk.fromAgentId in by_id and lnk.toAgentId in by_id and lnk.fromAgentId != lnk.toAgentId:
            extra_links.append(
                SpawnLinkItem(
                    parentSessionId=f"{lnk.engine}:{lnk.fromAgentId[:12]}",
                    childSessionId=f"{lnk.engine}:{lnk.toAgentId[:12]}",
                    fromAgentId=lnk.fromAgentId,
                    toAgentId=lnk.toAgentId,
                    status=lnk.status,
                    engine=lnk.engine,
                    projectSlug=lnk.projectSlug or "external",
                    updatedAt=iso_from_ts(lts),
                )
            )

    merged_agents = [by_id[aid] for aid in ordered_ids]
    merged_sessions = sorted(sessions + extra_sessions, key=lambda s: s.minutesAgo)
    merged_links = (extra_links + spawn_links)[:30]
    return merged_agents, merged_sessions, merged_links, len(latest_by_agent), metrics_by_engine
