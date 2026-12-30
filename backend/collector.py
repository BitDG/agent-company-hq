"""[只读采集引擎] 方案 A 升级版：13 常驻实干岗 1:1 + 空置老板待决策台 + 双引擎真实细化归因。

严格守则：
1. 100% 只读，SQLite 一律使用 mode=ro 短事务连接，绝不触碰 6.82GB 的 T3 statev2.sqlite；
2. 绝对白名单脱敏：绝不读取 auth.json/secrets/.env，MCP 不输出 env/headers，绝不透传原始聊天全文；
3. 诚实标注观测状态与归因依据（explicit_role / project_inferred / unassigned），绝不硬编员工归属。
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import tomli

from backend.integrations import (
    ExternalIngestStore,
    apply_external_events,
    collect_claude_code_sessions,
    collect_cursor_skills,
    collect_extra_mcps,
    collect_http_pull_endpoints,
    collect_json_feeds,
    discover_local_agents,
    load_team_config,
    pick_sprite_for_id,
    resolve_config_path,
    resolve_feeds_dir,
    save_team_config,
)
from backend.paperclip_adapter import PaperclipCollectResult, collect_paperclip_readonly
from backend.models import (
    AgentChecklist,
    AgentEmployee,
    BossDecisionDesk,
    BossFreezeEventItem,
    BossInboxAlertItem,
    BossP0ActionItem,
    BossProposalItem,
    BossRetroDigestItem,
    CompanySnapshot,
    CompanySummary,
    CustomAgentConfig,
    DataSourceHealth,
    DocBudgetItem,
    DocumentPayload,
    EngineId,
    EngineMetrics,
    EngineSessionItem,
    FocusBalance,
    GameStudioModuleItem,
    GitCommitItem,
    IntegrationMeta,
    McpServerItem,
    ProjectSpecItem,
    RetroLogItem,
    SkillMatrixItem,
    SpawnLinkItem,
    TeamConfig,
    TeamMode,
    WorkState,
)

DEFAULT_HOME_DIR = Path(os.environ.get("USERPROFILE", str(Path.home())))
DEFAULT_AGENT_OS_ROOT = Path(
    os.environ.get("AGENT_OS_ROOT", "").strip()
    or (DEFAULT_HOME_DIR / ".agent-company-hq" / "agent-os")
)
DEFAULT_GAME_STUDIO_ROOT = Path(
    os.environ.get("GAME_STUDIO_ROOT", "").strip()
    or (DEFAULT_HOME_DIR / ".agent-company-hq" / "game-studio")
)
DEFAULT_VIBESPACE_ROOT = Path(
    os.environ.get("WORKSPACE_ROOT", "").strip()
    or (DEFAULT_HOME_DIR / ".agent-company-hq" / "workspace")
)

# [语义锚点] 方案 A · 13 位常驻实干岗编制（非游戏总部大厅 8 人 + 独立游戏研发室 5 线；老板位独立空置不占编制）
ROSTER_LAYOUT: list[dict[str, Any]] = [
    # --- 非游戏总部大厅（8 位）---
    {
        "id": "chief-orchestrator",
        "name": "总控秘书",
        "roleTitle": "Chief Orchestrator · 前门三闸门、需求编译与派单秘书",
        "department": "executive",
        "room": "main_hall",
        "lineBadge": "总控",
        "spriteId": "char_chief",
        "deskGridX": 2,
        "deskGridY": 1,
        "codexRole": "chief_orchestrator",
    },
    {
        "id": "liveops-config",
        "name": "配表商业化官",
        "roleTitle": "LiveOps & Config · 活动数值、收藏品与配表",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "01",
        "spriteId": "char_liveops",
        "deskGridX": 1,
        "deskGridY": 3,
        "codexRole": "liveops_config",
    },
    {
        "id": "visual-art-3d",
        "name": "视觉美术官",
        "roleTitle": "Visual Art & 3D · 跨项目生图、立绘与 3D 资产",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "02",
        "spriteId": "char_visual",
        "deskGridX": 2,
        "deskGridY": 4,
        "codexRole": "visual_art_3d",
    },
    {
        "id": "ui-ux-craft",
        "name": "UI 体验官",
        "roleTitle": "UI/UX Craft · 设计系统对标、界面规范与前端交互",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "03",
        "spriteId": "char_uiux",
        "deskGridX": 3,
        "deskGridY": 3,
        "codexRole": "ui_ux_craft",
    },
    {
        "id": "infra-nas-ops",
        "name": "运维基础设施官",
        "roleTitle": "Infra & Ops · 构建环境、本地服务与运维排障",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "04",
        "spriteId": "char_infra",
        "deskGridX": 1,
        "deskGridY": 5,
        "codexRole": "infra_nas_ops",
    },
    {
        "id": "qa-release-verifier",
        "name": "独立验收官",
        "roleTitle": "QA & Release · 审执分离、零抢焦点实拍与上架交付",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "05",
        "spriteId": "char_qa",
        "deskGridX": 3,
        "deskGridY": 4,
        "codexRole": "qa_release_verifier",
    },
    {
        "id": "personal-strategy",
        "name": "战略评估官",
        "roleTitle": "Strategy Evaluator · 立项止损、开源策略与优先级门禁",
        "department": "core_ops",
        "room": "main_hall",
        "lineBadge": "06",
        "spriteId": "char_strategy",
        "deskGridX": 2,
        "deskGridY": 5,
        "codexRole": "personal_strategy",
    },
    {
        "id": "retro-curator",
        "name": "复盘沉淀官",
        "roleTitle": "Retro Curator · 每日 22:00 非游戏会话自动复盘沉淀",
        "department": "curator",
        "room": "main_hall",
        "lineBadge": "22:00",
        "spriteId": "char_curator",
        "deskGridX": 4,
        "deskGridY": 2,
        "codexRole": "retro_curator",
    },
    # --- 独立房间 · 游戏研发工作室（5 条常驻执行线 1:1）---
    {
        "id": "game-line-a",
        "name": "A线·总控发行",
        "roleTitle": "Game Studio A 线 (01/11/12) · Goal 审批、PV/发行与打包运维",
        "department": "game_studio",
        "room": "game_studio",
        "lineBadge": "01/11/12",
        "spriteId": "char_gamedev",
        "deskGridX": 5,
        "deskGridY": 3,
        "codexRole": "game_task",
    },
    {
        "id": "game-line-b",
        "name": "B线·策划叙事",
        "roleTitle": "Game Studio B 线 (02/03) · 核心循环、配表数值、剧本与本地化",
        "department": "game_studio",
        "room": "game_studio",
        "lineBadge": "02/03",
        "spriteId": "char_game_b",
        "deskGridX": 6,
        "deskGridY": 3,
        "codexRole": "game_task",
    },
    {
        "id": "game-line-c",
        "name": "C线·美术3D声景",
        "roleTitle": "Game Studio C 线 (04/05/08) · 2D立绘/胶囊图、3D骨骼烘焙与音频声景",
        "department": "game_studio",
        "room": "game_studio",
        "lineBadge": "04/05/08",
        "spriteId": "char_game_c",
        "deskGridX": 5,
        "deskGridY": 4,
        "codexRole": "media_task",
    },
    {
        "id": "game-line-d",
        "name": "D线·工程UI原型",
        "roleTitle": "Game Studio D 线 (07/09/14) · Godot 引擎/C++、PC UI 7 态与 Web Demo",
        "department": "game_studio",
        "room": "game_studio",
        "lineBadge": "07/09/14",
        "spriteId": "char_game_d",
        "deskGridX": 6,
        "deskGridY": 5,
        "codexRole": "complex_task",
    },
    {
        "id": "game-line-e",
        "name": "E线·独立QA审查",
        "roleTitle": "Game Studio E 线 (06/10) · 源码只读独立审查、单张拼图终审与帧率 QA",
        "department": "game_studio",
        "room": "game_studio",
        "lineBadge": "06/10",
        "spriteId": "char_game_e",
        "deskGridX": 7,
        "deskGridY": 4,
        "codexRole": "verifier_task",
    },
]

# [高频 Codex 角色映射] 补齐 complex_task / computer_task / expert_task / architect_task / fast_task
CODEX_EXPLICIT_ROLE_TO_AGENT: dict[str, str] = {
    "chief_orchestrator": "chief-orchestrator",
    "liveops_config": "liveops-config",
    "visual_art_3d": "visual-art-3d",
    "media_task": "visual-art-3d",
    "ui_ux_craft": "ui-ux-craft",
    "design_task": "ui-ux-craft",
    "infra_nas_ops": "infra-nas-ops",
    "diagnostic_task": "infra-nas-ops",
    "qa_release_verifier": "qa-release-verifier",
    "verifier_task": "qa-release-verifier",
    "personal_strategy": "personal-strategy",
    "evaluator_task": "personal-strategy",
    "retro_curator": "retro-curator",
    "game_task": "game-line-a",
}

# 泛用高能 Codex 角色（需优先按 cwd/项目归属细化，避免错误全部硬塞给同一人）
CODEX_GENERIC_ROLE_FALLBACK: dict[str, str] = {
    "architect_task": "chief-orchestrator",
    "computer_task": "qa-release-verifier",
    "expert_task": "personal-strategy",
    "complex_task": "chief-orchestrator",
    "fast_task": "chief-orchestrator",
    "lean_reviewer": "qa-release-verifier",
    "lean_builder": "ui-ux-craft",
    "lean_explorer": "personal-strategy",
    "explorer": "personal-strategy",
}

META_WORK_SLUGS = {
    "_agent-os",
    "agent-company-hq",
    "opc",
    "local-agent-console",
    "scratch",
    "global",
}

SENSITIVE_KEY_PATTERNS = re.compile(
    r"(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9\._\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|token=[A-Za-z0-9_\-]{10,})",
    re.IGNORECASE,
)

AG_RUNNING_WINDOW_SECONDS = 120.0
CODEX_RUNNING_WINDOW_SECONDS = 90.0
CODEX_ROLLOUT_CHECK_WINDOW_SECONDS = 180.0
ATTRIBUTION_CN: dict[str, str] = {
    "explicit_role": "显式角色",
    "project_inferred": "目录推断",
    "unassigned": "未归属",
}
RETRO_EXPLICIT_KEYWORDS: tuple[str, ...] = (
    "lesson_curator",
    "retro-curator",
    "每日复盘",
    "自动复盘",
    "经验沉淀",
    "复盘官",
    "22:00 复盘",
)
AG_DOMAIN_HINTS: tuple[str, ...] = (
    "立绘",
    "舰船",
    "军舰",
    "模型",
    "验收",
    "审查",
    "gif",
    "pv",
    "数值",
    "策划",
    "剧情",
    "本地化",
    "配表",
    "每日复盘",
    "lesson_curator",
    "retro-curator",
    "经验沉淀",
)


def _is_codex_rollout_completed(rollout_path: str) -> bool:
    """[Codex 回合终态探测] 仅读取 rollout 末尾 24KB，识别 task_complete / turn_aborted 终态事件。"""
    cleaned = _strip_win_prefix(rollout_path)
    if not cleaned:
        return False
    p = Path(cleaned)
    if not p.is_file():
        return False
    try:
        size = p.stat().st_size
        with p.open("rb") as fh:
            if size > 24576:
                fh.seek(size - 24576)
            tail_text = fh.read().decode("utf-8", errors="ignore")
        lines = [ln.strip() for ln in tail_text.splitlines() if ln.strip().startswith("{")]
        for ln in reversed(lines[-8:]):
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            if not isinstance(obj, dict):
                continue
            top_type = str(obj.get("type") or "")
            payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
            sub_type = str(payload.get("type") or "")
            if sub_type in ("task_complete", "turn_aborted") or top_type in ("task_complete", "turn_aborted"):
                return True
            if sub_type in ("user_message", "agent_reasoning", "function_call", "custom_tool_call"):
                return False
    except OSError:
        return False
    return False


def _classify_ag_turn_state(last_obj: dict[str, Any] | None, age_sec: float) -> tuple[WorkState, str]:
    """[Antigravity 真实运行态判定] 结合 transcript 末尾事件区分“正在执行中”与“已回复完毕待输入”。"""
    last_type = str((last_obj or {}).get("type") or "brain_mtime")
    last_status = str((last_obj or {}).get("status") or "").upper()
    has_tool_calls = bool(
        (last_obj or {}).get("tool_calls")
        or (last_obj or {}).get("toolCalls")
        or (last_obj or {}).get("function_calls")
    )

    is_explicit_turn_done = (
        last_type == "PLANNER_RESPONSE" and last_status == "DONE" and not has_tool_calls
    )
    if is_explicit_turn_done:
        state: WorkState = "recent" if age_sec <= 86400.0 else "idle"
        return state, "transcript:turn_done"

    if age_sec <= AG_RUNNING_WINDOW_SECONDS:
        return "active", f"transcript:running:{last_type}"
    if age_sec <= 86400.0:
        return "recent", f"transcript:stalled:{last_type}"
    return "idle", f"transcript:{last_type}"


def _extract_ag_user_request_hints(head_text: str) -> str:
    """[Antigravity 防污染关键词提取] 仅从首条 USER_INPUT 的 <user_request> 正文提取非敏感领域线索，避开系统规则与技能列表误伤。"""
    if not head_text:
        return ""
    candidate_text = ""
    for line in head_text.splitlines()[:6]:
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and obj.get("type") == "USER_INPUT":
            content = str(obj.get("content") or "")
            m_req = re.search(r"<user_request>\s*(.*?)\s*</user_request>", content, re.S | re.I)
            if m_req:
                candidate_text = m_req.group(1)
            else:
                cleaned = re.sub(r"<t3_code_instructions>.*?</t3_code_instructions>", " ", content, flags=re.S | re.I)
                candidate_text = cleaned[:600]
            break

    if not candidate_text:
        return ""
    low = candidate_text.lower()
    hits = [kw for kw in AG_DOMAIN_HINTS if kw in low]
    return " ".join(hits)


def _strip_win_prefix(raw_path: str) -> str:
    cleaned = (raw_path or "").strip()
    if cleaned.startswith("\\\\?\\"):
        cleaned = cleaned[4:]
    return cleaned


def _iso_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone().isoformat(timespec="seconds")


def _sanitize_short_title(text: str, max_len: int = 58) -> str:
    cleaned = (text or "").replace("\r", " ").replace("\n", " ").strip()
    if cleaned.startswith("[T3 Code:"):
        match = re.search(r"【(?:任务目标|用户原始需求)】\s*([^\n]{4,60})", text or "")
        if match:
            cleaned = f"委派任务 · {match.group(1).strip()}"
        else:
            cleaned = "T3 委派子代理执行任务"
    cleaned = SENSITIVE_KEY_PATTERNS.sub("[REDACTED]", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return "未命名会话"
    return cleaned[:max_len] + ("…" if len(cleaned) > max_len else "")


def _classify_category(
    project_slug: str,
    game_slugs: set[str] | None = None,
    p0_slugs: set[str] | None = None,
) -> str:
    slug_low = project_slug.lower()
    if game_slugs and slug_low in game_slugs:
        return "game_studio"
    if p0_slugs and slug_low in p0_slugs:
        return "p0_delivery"
    if slug_low in META_WORK_SLUGS or slug_low.startswith("2026-"):
        return "meta_work"
    return "other"


def _route_game_studio_line(role_raw: str, title: str) -> tuple[str, str]:
    """[游戏研发室 A-E 线细分归因] 依据显式角色或标题线索细分到 A/B/C/D/E 线，绝不瞎编。"""
    role = role_raw.strip().lower()
    low_title = (title or "").lower()

    # 1. 显式角色优先
    if role in ("verifier_task", "qa_release_verifier", "lean_reviewer", "computer_task"):
        return "game-line-e", "explicit_role"
    if role in ("media_task", "visual_art_3d"):
        return "game-line-c", "explicit_role"
    if role in ("design_task", "ui_ux_craft"):
        return "game-line-d", "explicit_role"
    if role in ("evaluator_task", "chief_orchestrator", "architect_task"):
        return "game-line-a", "explicit_role"

    # 2. 按标题领域关键词做诚实项目推断 (project_inferred)
    if any(k in low_title for k in ["验收", "审查", "评审", "qa", "gif", "拼图", "帧率", "门禁", "verify", "review", "复核"]):
        return "game-line-e", "project_inferred"
    if any(k in low_title for k in ["立绘", "舰船", "军舰", "模型", "生图", "美术", "3d", "音频", "bgm", "声景", "贴图", "rig", "live2d", "看板娘", "nikke", "装备位"]):
        return "game-line-c", "project_inferred"
    if any(k in low_title for k in ["策划", "数值", "货币", "经营", "剧情", "叙事", "剧本", "本地化", "配表", "循环", "设施"]):
        return "game-line-b", "project_inferred"
    if any(k in low_title for k in ["pv", "视频", "发行", "steam", "打包", "运维", "团队", "总控", "goal", "技能划分", "taptap"]):
        return "game-line-a", "project_inferred"

    # 默认工程开发线索归 D 线（工程/UI/原型）并诚实标注 project_inferred
    return "game-line-d", "project_inferred"


def _compute_focus_balance(sessions: list[EngineSessionItem], window_hours: float, label: str) -> FocusBalance:
    cutoff_mins = window_hours * 60.0
    p0 = 0
    meta = 0
    other = 0
    for item in sessions:
        if item.minutesAgo > cutoff_mins:
            continue
        if item.category in ("p0_delivery", "game_studio"):
            p0 += 1
        elif item.category == "meta_work":
            meta += 1
        else:
            other += 1
    total = max(1, p0 + meta + other)
    return FocusBalance(
        windowLabel=label,
        p0DeliverySessions=p0,
        metaWorkSessions=meta,
        otherSessions=other,
        p0SharePct=round(p0 * 100.0 / total, 1),
        metaSharePct=round(meta * 100.0 / total, 1),
    )


class CompanyDataCollector:
    """[公司数据聚合器] 纯只读采集本地 Agent OS、GAME_STUDIO_TEAM、Codex 与 Antigravity 资产。"""

    def __init__(
        self,
        agent_os_root: Path = DEFAULT_AGENT_OS_ROOT,
        game_studio_root: Path = DEFAULT_GAME_STUDIO_ROOT,
        vibespace_root: Path = DEFAULT_VIBESPACE_ROOT,
        home_dir: Path = DEFAULT_HOME_DIR,
        config_path: Path | None = None,
        ingest_store: ExternalIngestStore | None = None,
        http_ingest_url: str = "",
        http_ingest_active: bool = False,
    ) -> None:
        self._base_agent_os_root = agent_os_root
        self._base_game_studio_root = game_studio_root
        self._base_vibespace_root = vibespace_root
        self.agent_os_root = agent_os_root
        self.game_studio_root = game_studio_root
        self.vibespace_root = vibespace_root
        self.home_dir = home_dir
        self._project_root = Path(__file__).resolve().parent.parent
        self.config_path = config_path or resolve_config_path(self._project_root, home_dir)
        self.ingest_store = ingest_store or ExternalIngestStore()
        self.http_ingest_url = http_ingest_url
        self.http_ingest_active = http_ingest_active
        self._custom_roster: list[CustomAgentConfig] = []
        self._game_studio_slugs: set[str] = set()
        self._p0_delivery_slugs: set[str] = set()
        self._workspace_roots: list[Path] = []
        self._doc_registry: dict[str, tuple[str, Path]] = {}

    def get_team_config(self) -> TeamConfig:
        return load_team_config(self.config_path)

    def update_team_config(self, config: TeamConfig) -> TeamConfig:
        return save_team_config(self.config_path, config)

    def _register_doc(self, doc_id: str, title: str, path: Path) -> str | None:
        if not path.exists() or not path.is_file():
            return None
        self._doc_registry[doc_id] = (title, path.resolve())
        return doc_id

    def get_document(self, doc_id: str) -> DocumentPayload | None:
        """[安全文档读取] 仅允许通过已登记的白名单 doc_id 读取文本，杜绝路径穿越。"""
        if not self._doc_registry:
            self.collect()
        entry = self._doc_registry.get(doc_id)
        if not entry:
            return None
        title, resolved = entry
        if not resolved.exists():
            return None
        raw = resolved.read_text(encoding="utf-8", errors="replace")
        if len(raw) > 80_000:
            raw = raw[:80_000] + "\n\n... (内容超过 80KB 已截断)"
        raw = SENSITIVE_KEY_PATTERNS.sub("[REDACTED]", raw)
        return DocumentPayload(
            docId=doc_id,
            title=title,
            pathDisplay=str(resolved).replace("\\", "/"),
            sizeBytes=resolved.stat().st_size,
            content=raw,
        )

    def _find_antigravity_root(self) -> Path | None:
        providers_ag = self.home_dir / ".t3" / "userdata" / "providers" / "antigravity"
        if not providers_ag.exists():
            return None
        candidates = sorted(
            [p for p in providers_ag.iterdir() if p.is_dir() and (p / "antigravity-acp").exists()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        return candidates[0] if candidates else None

    def _load_freeze_registry(self) -> tuple[dict[str, Any], list[ProjectSpecItem], dict[str, str]]:
        reg_path = self.agent_os_root / "orchestrator" / "FREEZE_REGISTRY.json"
        if not reg_path.exists():
            return {}, [], {}
        try:
            data = json.loads(reg_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}, [], {}

        projects: list[ProjectSpecItem] = []
        slug_to_owner: dict[str, str] = {}

        # 保留游戏研发团队项目
        gs = data.get("preserved_game_studio") or {}
        for p in gs.get("projects") or []:
            slug = str(p.get("slug", ""))
            raw_path = Path(str(p.get("path", "")))
            agents_md = raw_path / "AGENTS.md"
            spec_id = self._register_doc(f"proj:{slug}", f"{slug} · AGENTS.md", agents_md)
            if not spec_id:
                spec_id = self._register_doc(
                    f"proj:{slug}",
                    f"{slug} · PROJECT_TEAM_SPEC",
                    raw_path / "docs" / "PROJECT_TEAM_SPEC.md",
                )
            slug_to_owner[slug.lower()] = "game-line-a"
            projects.append(
                ProjectSpecItem(
                    slug=slug,
                    pathDisplay=str(raw_path).replace("\\", "/"),
                    zone="game_studio",
                    priority=str(p.get("priority", "P0")),
                    ownerAgentId="game-line-a",
                    status=str(p.get("status", "active_game_studio")),
                    focusOrReason=str(p.get("focus", "")),
                    hasAgentsMd=agents_md.exists(),
                    agentsBytes=agents_md.stat().st_size if agents_md.exists() else 0,
                    specDocId=spec_id,
                )
            )

        # 活跃非游戏项目
        for p in data.get("active_non_game_projects") or []:
            slug = str(p.get("slug", ""))
            owner = str(p.get("agent", "chief-orchestrator"))
            raw_path = Path(str(p.get("path", "")))
            agents_md = raw_path / "AGENTS.md"
            readme_md = raw_path / "README.md"
            spec_id = self._register_doc(f"proj:{slug}", f"{slug} · AGENTS.md", agents_md)
            if not spec_id:
                spec_id = self._register_doc(f"proj:{slug}", f"{slug} · README.md", readme_md)
            slug_to_owner[slug.lower()] = owner
            projects.append(
                ProjectSpecItem(
                    slug=slug,
                    pathDisplay=str(raw_path).replace("\\", "/"),
                    zone="active_non_game",
                    priority=str(p.get("priority", "P1")),
                    ownerAgentId=owner,
                    status=str(p.get("status", "active")),
                    focusOrReason=str(p.get("focus", "")),
                    hasAgentsMd=agents_md.exists(),
                    agentsBytes=agents_md.stat().st_size if agents_md.exists() else 0,
                    specDocId=spec_id,
                )
            )

        # 2027 物理冻结项目
        for p in data.get("frozen_projects") or []:
            slug = str(p.get("slug", ""))
            raw_path = Path(str(p.get("path", "")))
            agents_md = raw_path / "AGENTS.md"
            spec_id = self._register_doc(f"proj:{slug}", f"{slug} · AGENTS.md", agents_md)
            projects.append(
                ProjectSpecItem(
                    slug=slug,
                    pathDisplay=str(raw_path).replace("\\", "/"),
                    zone="frozen",
                    priority="FROZEN",
                    ownerAgentId="personal-strategy",
                    status="frozen_2027",
                    focusOrReason=str(p.get("reason", "")),
                    hasAgentsMd=agents_md.exists(),
                    agentsBytes=agents_md.stat().st_size if agents_md.exists() else 0,
                    specDocId=spec_id,
                )
            )

        return data, projects, slug_to_owner

    def _infer_project_slug(self, cwd: str, known_slugs: set[str]) -> str:
        clean = _strip_win_prefix(cwd).replace("\\", "/")
        if not clean:
            return "global"
        parts = [seg for seg in clean.split("/") if seg]
        for seg in reversed(parts):
            if seg.lower() in known_slugs:
                return seg
        if ".t3/scratch/" in clean.lower():
            return "scratch"
        return parts[-1] if parts else "global"

    def _attribute_custom_session(
        self,
        role_raw: str,
        project_slug: str,
        title: str,
        roster: list[CustomAgentConfig],
    ) -> tuple[str | None, str]:
        """[自定义团队归因策略] 显式角色 > 项目匹配 > 关键词匹配，严格诚实标注归因口径。"""
        role = role_raw.strip().lower()
        slug_l = project_slug.strip().lower()
        title_l = title.lower()

        if role:
            for ag in roster:
                candidates = {ag.id.lower(), ag.codexRole.lower(), *(r.lower() for r in ag.matchRoles)}
                candidates.discard("")
                if role in candidates:
                    return ag.id, "explicit_role"

        if slug_l and slug_l not in ("global", "scratch"):
            for ag in roster:
                proj_set = {p.lower() for p in (*ag.matchProjects, *ag.managedProjects) if p.strip()}
                if slug_l in proj_set:
                    return ag.id, "project_inferred"

        for ag in roster:
            kws = [k.lower() for k in ag.matchKeywords if k.strip()]
            if kws and any(k in title_l for k in kws):
                return ag.id, "project_inferred"

        return None, "unassigned"

    def _attribute_session(
        self,
        role_raw: str,
        project_slug: str,
        title: str,
        slug_to_owner: dict[str, str],
    ) -> tuple[str | None, str]:
        """[统一归因策略] 自定义/自动发现团队优先走声明式归因，VibeSpace 保持 13 岗原版精确归因。"""
        if self._custom_roster:
            return self._attribute_custom_session(role_raw, project_slug, title, self._custom_roster)

        role = role_raw.strip().lower()
        slug_l = project_slug.lower()

        # 1. 命中游戏研发域项目优先走 A-E 5 线细化归因
        if slug_l in self._game_studio_slugs:
            return _route_game_studio_line(role, title)

        # 2. 显式专职角色直映射优先于关键词猜测
        if role in CODEX_EXPLICIT_ROLE_TO_AGENT:
            return CODEX_EXPLICIT_ROLE_TO_AGENT[role], "explicit_role"

        # 3. 命中明确每日复盘专有词才归入 retro-curator，避免普通讨论误抢 _agent-os 总控会话
        low_title = title.lower()
        if any(k in low_title for k in RETRO_EXPLICIT_KEYWORDS):
            return "retro-curator", "project_inferred"

        # 4. 按项目目录命中 FREEZE_REGISTRY 归属（含 complex_task/computer_task 等泛用角色结合 cwd 细化）
        if slug_l in slug_to_owner:
            return slug_to_owner[slug_l], "project_inferred"

        # 5. 无明确项目归属时，若属于 5 个高频泛用角色，按其工程倾向做 project_inferred 兜底
        if role in CODEX_GENERIC_ROLE_FALLBACK:
            return CODEX_GENERIC_ROLE_FALLBACK[role], "project_inferred"

        return None, "unassigned"

    def _collect_codex_sessions(
        self,
        now_ts: float,
        slug_to_owner: dict[str, str],
        known_slugs: set[str],
        health: list[DataSourceHealth],
    ) -> tuple[list[EngineSessionItem], list[SpawnLinkItem], EngineMetrics]:
        db_path = self.home_dir / ".codex" / "state_5.sqlite"
        metrics = EngineMetrics(engine="codex", label="Codex CLI / Desktop", available=False)
        if not db_path.exists():
            health.append(
                DataSourceHealth(
                    sourceId="codex_sqlite",
                    label="Codex state_5.sqlite",
                    engine="codex",
                    ok=False,
                    note="未找到 ~/.codex/state_5.sqlite",
                )
            )
            return [], [], metrics

        sessions: list[EngineSessionItem] = []
        links: list[SpawnLinkItem] = []
        try:
            con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
            cur = con.cursor()
            cols = {r[1] for r in cur.execute("PRAGMA table_info('threads')").fetchall()}
            required = {"id", "title", "cwd", "updated_at"}
            if not required.issubset(cols):
                raise RuntimeError(f"threads 表缺少必要列: {required - cols}")

            total_cnt = int(cur.execute("SELECT COUNT(*) FROM threads").fetchone()[0])
            cutoff_7d = int(now_ts - 7 * 86400)
            cutoff_24h = int(now_ts - 86400)

            active_24h = int(cur.execute("SELECT COUNT(*) FROM threads WHERE updated_at >= ?", (cutoff_24h,)).fetchone()[0])
            tokens_24h = int(
                cur.execute(
                    "SELECT COALESCE(SUM(tokens_used), 0) FROM threads WHERE updated_at >= ?",
                    (cutoff_24h,),
                ).fetchone()[0]
                or 0
            )

            spawn_counts: dict[str, int] = {}
            for parent_id, cnt in cur.execute(
                "SELECT parent_thread_id, COUNT(*) FROM thread_spawn_edges GROUP BY parent_thread_id"
            ).fetchall():
                spawn_counts[str(parent_id)] = int(cnt)

            has_rollout_col = "rollout_path" in cols
            rollout_expr = "COALESCE(rollout_path, '')" if has_rollout_col else "''"
            rows = cur.execute(
                f"""
                SELECT id, title, cwd, COALESCE(agent_role, ''), COALESCE(model, 'codex'),
                       COALESCE(tokens_used, 0), updated_at, {rollout_expr}
                FROM threads
                WHERE updated_at >= ?
                ORDER BY updated_at DESC
                LIMIT 100
                """,
                (cutoff_7d,),
            ).fetchall()

            session_agent_map: dict[str, str] = {}
            session_slug_map: dict[str, str] = {}
            active_running_cnt = 0

            for tid, title, cwd, agent_role, model, tokens_used, updated_at, rollout_path in rows:
                tid_str = str(tid)
                updated_f = float(updated_at or 0)
                age_sec = max(0.0, now_ts - updated_f)
                mins_ago = round(age_sec / 60.0, 1)
                slug = self._infer_project_slug(str(cwd or ""), known_slugs)
                role_str = str(agent_role or "").strip()
                clean_title = _sanitize_short_title(str(title or ""))

                mapped_agent, attribution = self._attribute_session(role_str, slug, clean_title, slug_to_owner)
                rollout_done = (
                    _is_codex_rollout_completed(str(rollout_path or ""))
                    if age_sec <= CODEX_ROLLOUT_CHECK_WINDOW_SECONDS
                    else False
                )
                if not rollout_done and age_sec <= CODEX_RUNNING_WINDOW_SECONDS:
                    state: WorkState = "active"
                    ev_kind = "sqlite:running_90s"
                    active_running_cnt += 1
                elif age_sec <= 86400.0:
                    state = "recent"
                    ev_kind = "sqlite:turn_done" if rollout_done else "sqlite:threads.updated_at"
                else:
                    state = "idle"
                    ev_kind = "sqlite:threads.updated_at"

                clean_cwd = _strip_win_prefix(str(cwd or "")).replace("\\", "/")
                cwd_short = "/".join(clean_cwd.split("/")[-2:]) if clean_cwd else "global"

                if mapped_agent:
                    session_agent_map[tid_str] = mapped_agent
                session_slug_map[tid_str] = slug

                sessions.append(
                    EngineSessionItem(
                        id=f"codex:{tid_str[:12]}",
                        engine="codex",
                        title=clean_title,
                        model=str(model or "codex"),
                        projectSlug=slug,
                        cwdShort=cwd_short,
                        agentRoleRaw=role_str,
                        mappedAgentId=mapped_agent,
                        attribution=attribution,  # type: ignore[arg-type]
                        workState=state,
                        evidenceKind=ev_kind,
                        updatedAt=_iso_from_ts(updated_f),
                        minutesAgo=mins_ago,
                        tokensUsed=int(tokens_used or 0),
                        spawnedChildren=spawn_counts.get(tid_str, 0),
                        category=_classify_category(
                            slug, self._game_studio_slugs, self._p0_delivery_slugs
                        ),  # type: ignore[arg-type]
                    )
                )

            edge_rows = cur.execute(
                """
                SELECT e.parent_thread_id, e.child_thread_id, e.status, t.updated_at, t.cwd, t.title
                FROM thread_spawn_edges e
                JOIN threads t ON t.id = e.child_thread_id
                WHERE t.updated_at >= ?
                ORDER BY t.updated_at DESC
                LIMIT 20
                """,
                (cutoff_7d,),
            ).fetchall()
            for pid, cid, status, upd_ts, child_cwd, child_title in edge_rows:
                pid_s, cid_s = str(pid), str(cid)
                from_agent = session_agent_map.get(pid_s, "chief-orchestrator")
                slug = session_slug_map.get(cid_s) or self._infer_project_slug(str(child_cwd or ""), known_slugs)
                to_agent = session_agent_map.get(cid_s)
                if not to_agent:
                    to_agent, _ = self._attribute_session("", slug, str(child_title or ""), slug_to_owner)
                to_agent = to_agent or "chief-orchestrator"
                if from_agent == to_agent and to_agent != "chief-orchestrator":
                    from_agent = "chief-orchestrator"
                if from_agent != to_agent:
                    links.append(
                        SpawnLinkItem(
                            parentSessionId=f"codex:{pid_s[:12]}",
                            childSessionId=f"codex:{cid_s[:12]}",
                            fromAgentId=from_agent,
                            toAgentId=to_agent,
                            status=str(status or "open"),
                            engine="codex",
                            projectSlug=slug,
                            updatedAt=_iso_from_ts(float(upd_ts or now_ts)),
                        )
                    )

            con.close()
            metrics = EngineMetrics(
                engine="codex",
                label="Codex 引擎",
                totalSessions=total_cnt,
                active5m=active_running_cnt,
                active24h=active_24h,
                tokens24h=tokens_24h,
                available=True,
                note="只读 state_5.sqlite（90s+终态核验）",
            )
            health.append(
                DataSourceHealth(
                    sourceId="codex_sqlite",
                    label="Codex state_5.sqlite",
                    engine="codex",
                    ok=True,
                    recordCount=total_cnt,
                    schemaHint=f"threads({len(cols)} cols)",
                    note=f"24h 活跃 {active_24h} 条",
                )
            )
        except (sqlite3.Error, RuntimeError, OSError) as exc:
            health.append(
                DataSourceHealth(
                    sourceId="codex_sqlite",
                    label="Codex state_5.sqlite",
                    engine="codex",
                    ok=False,
                    note=f"降级跳过: {exc}",
                )
            )
        return sessions, links, metrics

    def _collect_antigravity_sessions(
        self,
        now_ts: float,
        slug_to_owner: dict[str, str],
        known_slugs: set[str],
        health: list[DataSourceHealth],
    ) -> tuple[list[EngineSessionItem], EngineMetrics, Path | None]:
        ag_root = self._find_antigravity_root()
        metrics = EngineMetrics(engine="antigravity", label="Antigravity (反重力)", available=False)
        if not ag_root:
            health.append(
                DataSourceHealth(
                    sourceId="antigravity_brain",
                    label="Antigravity brain",
                    engine="antigravity",
                    ok=False,
                    note="未发现 Antigravity provider 目录",
                )
            )
            return [], metrics, None

        brain_dir = ag_root / "antigravity-acp" / "brain"
        if not brain_dir.exists():
            health.append(
                DataSourceHealth(
                    sourceId="antigravity_brain",
                    label="Antigravity brain",
                    engine="antigravity",
                    ok=False,
                    note="brain 目录缺失",
                )
            )
            return [], metrics, ag_root

        dir_entries: list[tuple[float, Path]] = []
        with os.scandir(brain_dir) as it:
            for entry in it:
                if entry.is_dir(follow_symlinks=False):
                    try:
                        dir_entries.append((entry.stat(follow_symlinks=False).st_mtime, Path(entry.path)))
                    except OSError:
                        continue
        total_cnt = len(dir_entries)
        dir_entries.sort(key=lambda item: item[0], reverse=True)
        recent_dirs = [p for _, p in dir_entries[:40]]

        sessions: list[EngineSessionItem] = []
        active_5m = 0
        active_24h = 0
        tokens_24h = 0

        for bdir in recent_dirs:
            tr_path = bdir / ".system_generated" / "logs" / "transcript.jsonl"
            mtime = tr_path.stat().st_mtime if tr_path.exists() else bdir.stat().st_mtime
            age_sec = max(0.0, now_ts - mtime)
            mins_ago = round(age_sec / 60.0, 1)
            if mins_ago > 7 * 1440.0:
                continue

            model_name = "antigravity"
            last_type = "brain_mtime"
            last_obj: dict[str, Any] | None = None
            step_count = 0
            tok_total = 0
            project_slug = "global"
            hint_keywords = ""

            if tr_path.exists():
                try:
                    file_size = tr_path.stat().st_size
                    with tr_path.open("rb") as fh:
                        head_bytes = fh.read(16384)
                        if file_size > 40960:
                            fh.seek(file_size - 40960)
                        else:
                            fh.seek(0)
                        tail_bytes = fh.read()
                    head_text = head_bytes.decode("utf-8", errors="ignore")
                    tail_text = tail_bytes.decode("utf-8", errors="ignore")
                    tail_lines = [l for l in tail_text.splitlines() if l.strip()]
                    step_count = max(len(tail_lines), int(file_size // 1200))

                    if head_text:
                        ws_matches: list[str] = []
                        for ws_root in self._workspace_roots:
                            root_norm = str(ws_root).rstrip("\\/")
                            segs = [re.escape(seg) for seg in re.split(r"[\\/]+", root_norm) if seg]
                            if segs:
                                ws_pat = r"[\\/]+".join(segs) + r"[\\/]+([A-Za-z0-9_\-\.]+)"
                                ws_matches.extend(re.findall(ws_pat, head_text, re.I))
                        if not ws_matches:
                            generic_ws = re.findall(
                                r"(?:Active Workspaces:\s*-\s*|Command Working Directory:\s*)([^\r\n]+)",
                                head_text,
                            )
                            for gpath in generic_ws:
                                segs = [s for s in gpath.strip().replace("\\", "/").split("/") if s]
                                if segs:
                                    ws_matches.append(segs[-1])
                        for candidate in ws_matches:
                            if candidate.lower() in known_slugs and candidate.lower() != "_agent-os":
                                project_slug = candidate
                                break
                        if project_slug == "global" and ws_matches:
                            project_slug = ws_matches[0]
                        elif "scratch" in head_text.lower() and project_slug == "global":
                            project_slug = "scratch"
                        # 仅从首条真实用户需求文本提取非敏感关键词，杜绝系统规则/技能列表污染归因
                        hint_keywords = _extract_ag_user_request_hints(head_text)

                    for line in tail_lines[-25:]:
                        try:
                            obj = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        if not isinstance(obj, dict):
                            continue
                        last_obj = obj
                        if obj.get("model"):
                            model_name = str(obj["model"])
                        if obj.get("type"):
                            last_type = str(obj["type"])
                        tok_total += int(obj.get("input_tokens") or 0) + int(obj.get("output_tokens") or 0)
                except OSError:
                    pass

            state, ev_kind = _classify_ag_turn_state(last_obj, age_sec)
            if state == "active":
                active_5m += 1
            if mins_ago <= 1440.0:
                active_24h += 1
                tokens_24h += tok_total

            mapped_agent, attribution = self._attribute_session("", project_slug, hint_keywords, slug_to_owner)

            sessions.append(
                EngineSessionItem(
                    id=f"ag:{bdir.name[:12]}",
                    engine="antigravity",
                    title=f"反重力会话 #{bdir.name[:6]} ({step_count} steps · {last_type})",
                    model=model_name,
                    projectSlug=project_slug,
                    cwdShort=f"brain/{bdir.name[:8]}",
                    agentRoleRaw="",
                    mappedAgentId=mapped_agent,
                    attribution=attribution,  # type: ignore[arg-type]
                    workState=state,
                    evidenceKind=ev_kind,
                    updatedAt=_iso_from_ts(mtime),
                    minutesAgo=mins_ago,
                    tokensUsed=tok_total,
                    spawnedChildren=0,
                    category=_classify_category(
                        project_slug, self._game_studio_slugs, self._p0_delivery_slugs
                    ),  # type: ignore[arg-type]
                )
            )

        metrics = EngineMetrics(
            engine="antigravity",
            label="Antigravity (反重力)",
            totalSessions=total_cnt,
            active5m=active_5m,
            active24h=active_24h,
            tokens24h=tokens_24h,
            available=True,
            note="只读 brain transcript.jsonl 首尾采样（不碰 6.82GB statev2）",
        )
        health.append(
            DataSourceHealth(
                sourceId="antigravity_brain",
                label="Antigravity brain",
                engine="antigravity",
                ok=True,
                recordCount=total_cnt,
                schemaHint="transcript.jsonl",
                note=f"24h 活跃 {active_24h} 条",
            )
        )
        return sessions, metrics, ag_root

    def _collect_skills(
        self,
        ag_root: Path | None,
        health: list[DataSourceHealth],
        include_cursor: bool = True,
    ) -> tuple[list[SkillMatrixItem], dict[str, int]]:
        dirs: list[tuple[EngineId, Path, bool]] = [
            ("codex", self.home_dir / ".codex" / "skills", False),
            ("claude", self.home_dir / ".claude" / "skills", False),
        ]
        if ag_root:
            dirs.append(("antigravity", ag_root / "config" / "skills", False))
            dirs.append(("antigravity", ag_root / "antigravity-acp" / "builtin" / "skills", True))
        if include_cursor:
            dirs.extend(collect_cursor_skills(self.home_dir))

        by_name: dict[str, dict[str, Any]] = {}
        engine_counts: dict[str, int] = {"codex": 0, "antigravity": 0, "claude": 0, "cursor": 0}

        for engine, sdir, is_builtin in dirs:
            if not sdir.exists():
                continue
            for item in sorted(sdir.iterdir()):
                if not item.is_dir() or item.name.startswith("."):
                    continue
                skill_md = item / "SKILL.md"
                if not skill_md.exists():
                    continue
                engine_counts[engine] = engine_counts.get(engine, 0) + 1
                name = item.name
                desc = ""
                try:
                    with skill_md.open("r", encoding="utf-8", errors="ignore") as sf:
                        head = sf.read(1600)
                    m_name = re.search(r"^name:\s*(.+)$", head, re.M)
                    m_desc = re.search(r"^description:\s*(.+)$", head, re.M)
                    if m_name:
                        name = m_name.group(1).strip().strip("\"'")
                    if m_desc:
                        desc = m_desc.group(1).strip().strip("\"'")
                except OSError:
                    pass

                key = name.lower()
                doc_id = self._register_doc(f"skill:{key}", f"Skill · {name}", skill_md)
                if key not in by_name:
                    by_name[key] = {
                        "name": name,
                        "description": desc[:160] or "（未填写 description）",
                        "engines": [engine],
                        "isBuiltin": is_builtin,
                        "docId": doc_id,
                    }
                else:
                    if engine not in by_name[key]["engines"]:
                        by_name[key]["engines"].append(engine)
                    if not by_name[key]["description"] and desc:
                        by_name[key]["description"] = desc[:160]

        def _cat(skill_name: str) -> str:
            low = skill_name.lower()
            if low.startswith("taptap-"):
                return "TapTap 发行运营"
            if low.startswith("short-drama-") or low.startswith("sw-"):
                return "剧本与短剧创作"
            if any(k in low for k in ["sprite", "art", "3d", "hunyuan", "blender", "pixel", "cinema", "video", "ui", "frontend"]):
                return "美术/视觉/前端"
            if any(k in low for k in ["agent", "token", "workflow", "swarm", "repo", "visual-verify", "prompt"]):
                return "Agent 编排与效率"
            return "通用与开发工具"

        items = [
            SkillMatrixItem(
                name=v["name"],
                description=v["description"],
                category=_cat(v["name"]),
                engines=v["engines"],
                isBuiltin=bool(v["isBuiltin"]),
                hasConflict=False,
                docId=v["docId"],
            )
            for v in sorted(by_name.values(), key=lambda x: (-len(x["engines"]), x["name"].lower()))
        ]
        health.append(
            DataSourceHealth(
                sourceId="skills_dirs",
                label="多端 Skills 目录",
                engine="agent-os",
                ok=True,
                recordCount=len(items),
                note=(
                    f"Codex {engine_counts['codex']} · AG {engine_counts['antigravity']} · "
                    f"Claude {engine_counts['claude']} · Cursor {engine_counts.get('cursor', 0)}"
                ),
            )
        )
        return items, engine_counts

    def _collect_mcps(
        self,
        ag_root: Path | None,
        health: list[DataSourceHealth],
        workspace_roots: list[Path] | None = None,
        include_claude: bool = True,
        include_cursor: bool = True,
    ) -> tuple[list[McpServerItem], dict[str, int]]:
        merged: dict[str, dict[str, Any]] = {}
        counts: dict[str, int] = {"codex": 0, "antigravity": 0, "claude": 0, "cursor": 0, "t3": 0}

        def _add(name: str, engine: EngineId, command: str, transport: str, enabled: bool, source_label: str) -> None:
            counts[engine] = counts.get(engine, 0) + 1
            key = name.lower()
            cmd_safe = Path(command).name if command else transport
            if key not in merged:
                merged[key] = {
                    "name": name,
                    "engines": [engine],
                    "command": cmd_safe[:48],
                    "transport": transport,
                    "enabled": enabled,
                    "sourceLabel": source_label,
                }
            else:
                if engine not in merged[key]["engines"]:
                    merged[key]["engines"].append(engine)

        codex_toml = self.home_dir / ".codex" / "config.toml"
        if codex_toml.exists():
            try:
                parsed = tomli.loads(codex_toml.read_text(encoding="utf-8", errors="ignore"))
                servers = parsed.get("mcp_servers") or {}
                for sname, cfg in servers.items():
                    if not isinstance(cfg, dict):
                        continue
                    cmd = str(cfg.get("command") or "")
                    url = str(cfg.get("url") or "")
                    transport = "http/sse" if url else "stdio"
                    enabled = not bool(cfg.get("disabled", False))
                    _add(str(sname), "codex", cmd or "remote-endpoint", transport, enabled, "~/.codex/config.toml")
            except (OSError, tomli.TOMLDecodeError):
                pass

        ag_mcp_files = [
            (self.home_dir / ".gemini" / "antigravity" / "mcp_config.json", "~/.gemini/antigravity/mcp_config.json"),
        ]
        if ag_root:
            ag_mcp_files.append((ag_root / "config" / "mcp_config.json", "t3-antigravity/mcp_config.json"))
        for fpath, slabel in ag_mcp_files:
            if not fpath.exists() or fpath.stat().st_size == 0:
                continue
            try:
                data = json.loads(fpath.read_text(encoding="utf-8", errors="ignore"))
                servers = data.get("mcpServers") or data.get("servers") or {}
                for sname, cfg in servers.items():
                    if not isinstance(cfg, dict):
                        continue
                    cmd = str(cfg.get("command") or "")
                    url = str(cfg.get("serverUrl") or cfg.get("url") or "")
                    transport = "http/sse" if url else "stdio"
                    enabled = not bool(cfg.get("disabled", False))
                    _add(str(sname), "antigravity", cmd or "remote-endpoint", transport, enabled, slabel)
            except (OSError, json.JSONDecodeError):
                pass

        _add("t3-code", "t3", "t3-acp-bridge", "builtin-mcp", True, "T3 Code 内置编排")
        for extra_file, engine_id, slabel in [
            (self.home_dir / ".t3" / "userdata" / "gflow-mcp.json", "t3", "~/.t3/userdata/gflow-mcp.json"),
            (self.vibespace_root / ".mcp.json", "agent-os", "<workspace>/.mcp.json"),
        ]:
            if extra_file.exists() and extra_file.stat().st_size > 0:
                try:
                    data = json.loads(extra_file.read_text(encoding="utf-8", errors="ignore"))
                    servers = data.get("mcpServers") or data.get("servers") or {}
                    for sname, cfg in servers.items():
                        cmd = str(cfg.get("command") or "stdio") if isinstance(cfg, dict) else "stdio"
                        _add(str(sname), engine_id, cmd, "stdio", True, slabel)  # type: ignore[arg-type]
                except (OSError, json.JSONDecodeError):
                    pass

        for srv_name, eng, cmd, transport, enabled, slabel in collect_extra_mcps(
            self.home_dir,
            workspace_roots or [],
            include_claude=include_claude,
            include_cursor=include_cursor,
        ):
            _add(srv_name, eng, cmd, transport, enabled, slabel)

        items = [McpServerItem(**v) for v in sorted(merged.values(), key=lambda x: (-len(x["engines"]), x["name"].lower()))]
        health.append(
            DataSourceHealth(
                sourceId="mcp_configs",
                label="MCP 机房台账（脱敏）",
                engine="agent-os",
                ok=True,
                recordCount=len(items),
                note=(
                    f"Codex {counts['codex']} · AG {counts['antigravity']} · "
                    f"Claude {counts['claude']} · Cursor {counts['cursor']} · T3 {counts['t3']}"
                ),
            )
        )
        return items, counts

    def _collect_retros_and_git(self) -> tuple[list[RetroLogItem], list[GitCommitItem]]:
        retros: list[RetroLogItem] = []

        ao_retro = self.agent_os_root / "retro-logs"
        if ao_retro.exists():
            for md in sorted(ao_retro.glob("*.md"), reverse=True)[:15]:
                doc_id = self._register_doc(f"retro:ao:{md.stem}", f"Agent OS 复盘 · {md.stem}", md)
                if doc_id:
                    first_line = next(
                        (l.strip("# ").strip() for l in md.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()),
                        md.stem,
                    )
                    retros.append(
                        RetroLogItem(
                            id=doc_id,
                            title=f"22:00 非游戏总控复盘 ({md.stem})",
                            domain="agent_os",
                            dateLabel=md.stem,
                            sizeBytes=md.stat().st_size,
                            summary=first_line[:90],
                            docId=doc_id,
                        )
                    )

        gs_retro = self.game_studio_root / "retro-logs"
        if gs_retro.exists():
            for md in sorted(gs_retro.glob("*.md"), reverse=True)[:15]:
                doc_id = self._register_doc(f"retro:gs:{md.stem}", f"游戏团队复盘 · {md.stem}", md)
                if doc_id:
                    first_line = next(
                        (l.strip("# ").strip() for l in md.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()),
                        md.stem,
                    )
                    retros.append(
                        RetroLogItem(
                            id=doc_id,
                            title=f"22:30 游戏研发团队复盘 ({md.stem})",
                            domain="game_studio",
                            dateLabel=md.stem,
                            sizeBytes=md.stat().st_size,
                            summary=first_line[:90],
                            docId=doc_id,
                        )
                    )

        for mem_name, label in [("MEMORY.md", "Codex 长期记忆总表"), ("memory_summary.md", "Codex 记忆摘要")]:
            mpath = self.home_dir / ".codex" / "memories" / mem_name
            doc_id = self._register_doc(f"retro:codex:{mem_name}", label, mpath)
            if doc_id:
                dt = datetime.fromtimestamp(mpath.stat().st_mtime).strftime("%Y-%m-%d")
                retros.append(
                    RetroLogItem(
                        id=doc_id,
                        title=label,
                        domain="codex_memory",
                        dateLabel=dt,
                        sizeBytes=mpath.stat().st_size,
                        summary=f"Codex 经验库落盘文件 ({mpath.stat().st_size} B)",
                        docId=doc_id,
                    )
                )

        commits: list[GitCommitItem] = []
        for repo_name, repo_dir in [("_agent-os", self.agent_os_root), ("game-studio", self.game_studio_root)]:
            if not (repo_dir / ".git").exists():
                continue
            try:
                proc = subprocess.run(
                    ["git", "-C", str(repo_dir), "log", "-n", "12", "--pretty=format:%h|%cs|%s"],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=3,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if proc.returncode == 0:
                    for line in proc.stdout.splitlines():
                        parts = line.split("|", 2)
                        if len(parts) == 3:
                            commits.append(
                                GitCommitItem(sha=parts[0], date=parts[1], subject=parts[2][:90], repo=repo_name)
                            )
            except (OSError, subprocess.SubprocessError):
                pass
        commits.sort(key=lambda c: c.date, reverse=True)
        return retros, commits[:20]

    def _collect_doc_budgets(self) -> list[DocBudgetItem]:
        targets: list[tuple[Path, int, str, str, str]] = [
            (self.home_dir / ".codex" / "AGENTS.md", 12288, "global_router", "Codex 全局路由 (AGENTS.md)", "doc:codex-agents"),
            (self.home_dir / ".gemini" / "GEMINI.md", 13312, "global_router", "Gemini/反重力全局路由 (GEMINI.md)", "doc:gemini-md"),
            (self.home_dir / ".claude" / "CLAUDE.md", 8192, "global_router", "Claude 全局路由 (CLAUDE.md)", "doc:claude-md"),
            (self.agent_os_root / "orchestrator" / "POLICY.md", 8192, "orchestrator_policy", "总控宪章 (POLICY.md)", "doc:policy"),
            (self.vibespace_root / "GAME_STUDIO_TEAM.md", 8192, "game_studio", "游戏研发团队速查卡", "doc:game-studio"),
        ]
        agents_dir = self.agent_os_root / "agents"
        if agents_dir.exists():
            for ap in sorted(agents_dir.iterdir()):
                if ap.is_dir():
                    targets.append((ap / "lessons.md", 12288, f"agent_lessons:{ap.name}", f"{ap.name} 经验库", f"agent:{ap.name}:lessons"))

        items: list[DocBudgetItem] = []
        for fpath, limit_b, cat, label, did in targets:
            exists = fpath.exists()
            actual = fpath.stat().st_size if exists else 0
            doc_id = self._register_doc(did, label, fpath) if exists else None
            items.append(
                DocBudgetItem(
                    category=cat,
                    label=label,
                    exists=exists,
                    bytesActual=actual,
                    bytesLimit=limit_b,
                    passed=exists and actual <= limit_b,
                    docId=doc_id,
                )
            )
        return items

    def _collect_game_studio_modules(self) -> list[GameStudioModuleItem]:
        """[游戏团队 3 大按需/定时模块] 不占常驻工位，挂在游戏室与复盘视图查阅。"""
        specs = [
            (
                "gs-market",
                "M · 市场情报调研官",
                "按需启动（新游孵化 / 阶段调研）",
                self.game_studio_root / "MARKET_INTELLIGENCE_SOP.md",
                "竞品拆解、Steam 愿望单与核心卖点前置验证 SOP",
            ),
            (
                "gs-adr",
                "ADR · 架构转正门禁",
                "Demo 达标转正式立项触发",
                self.game_studio_root / "ARCHITECTURE_GRADUATION_TEMPLATE.md",
                "从快速原型升级为可长期维护生产架构的正式评审模板",
            ),
            (
                "gs-curator",
                "Curator · 22:30 游戏复盘提案官",
                "每日 22:30 定时增量扫描",
                self.game_studio_root / "RETRO_CURATOR_SOP.md",
                "只读扫描潮汐残响/雷震会话，产出提案入 lessons-inbox 待老板拍板",
            ),
        ]
        modules: list[GameStudioModuleItem] = []
        for mid, name, trig, fpath, summary in specs:
            did = self._register_doc(f"gsmod:{mid}", name, fpath)
            modules.append(
                GameStudioModuleItem(id=mid, name=name, triggerMode=trig, summary=summary, docId=did)
            )
        return modules

    def _collect_boss_decisions(
        self,
        all_sessions: list[EngineSessionItem],
        projects: list[ProjectSpecItem],
        doc_budgets: list[DocBudgetItem],
        retros: list[RetroLogItem],
        focus24h: FocusBalance,
        focus7d: FocusBalance,
        known_slugs: set[str],
    ) -> BossDecisionDesk:
        """[空置老板位待决策台] 严格只读汇总 5 类老板专属决策信号。"""
        today_str = datetime.now().strftime("%Y-%m-%d")
        pending_count = 0

        # 1. 游戏团队经验提案箱 (_shared/game-studio/lessons-inbox/*.md)
        proposals: list[BossProposalItem] = []
        gs_inbox = self.game_studio_root / "lessons-inbox"
        if gs_inbox.exists():
            for md in sorted(gs_inbox.glob("*.md"), reverse=True):
                if md.name.lower() == "readme.md":
                    continue
                doc_id = self._register_doc(f"boss:proposal:{md.stem}", f"游戏经验提案 · {md.stem}", md)
                text = md.read_text(encoding="utf-8", errors="ignore")
                first_h1 = next((l.lstrip("# ").strip() for l in text.splitlines() if l.startswith("# ")), md.stem)
                prop_cnt = len(re.findall(r"^##\s+提案", text, re.M))
                m_state = re.search(r"审批状态[：:\*\s`]+([^\n]+)", text)
                state_line = m_state.group(1).strip() if m_state else ""
                is_approved = any(k in state_line.upper() for k in ["APPROVED", "MERGED", "已批准", "已合入", "已闭环"])
                approval_state = "approved" if is_approved else "pending"
                if approval_state == "pending":
                    pending_count += 1
                date_match = re.match(r"(\d{4}-\d{2}-\d{2})", md.stem)
                proposals.append(
                    BossProposalItem(
                        id=f"prop:{md.stem}",
                        title=first_h1[:68],
                        fileName=md.name,
                        approvalState=approval_state,  # type: ignore[arg-type]
                        approvalNote=state_line[:90] or "待老板拍板是否合入对应经验库",
                        proposalCount=prop_cnt,
                        dateLabel=date_match.group(1) if date_match else today_str,
                        docId=doc_id or "",
                    )
                )

        # 2. Agent OS 收件箱 (_agent-os/inbox/*.md 排除 README.md) + 12KB 文档预算告警
        inbox_alerts: list[BossInboxAlertItem] = []
        ao_inbox = self.agent_os_root / "inbox"
        if ao_inbox.exists():
            for md in sorted(ao_inbox.glob("*.md"), reverse=True):
                if md.name.lower() == "readme.md":
                    continue
                doc_id = self._register_doc(f"boss:inbox:{md.stem}", f"Agent OS 待核准 · {md.name}", md)
                pending_count += 1
                inbox_alerts.append(
                    BossInboxAlertItem(
                        id=f"inbox:{md.stem}",
                        kind="inbox_file",
                        title=f"待压缩/核准提案：{md.name}",
                        detail=f"文件体积 {md.stat().st_size} B，位于 _agent-os/inbox/",
                        severity="high",
                        docId=doc_id,
                    )
                )
        for db in doc_budgets:
            ratio = db.bytesActual / max(1, db.bytesLimit)
            if not db.passed:
                pending_count += 1
                inbox_alerts.append(
                    BossInboxAlertItem(
                        id=f"budget:{db.category}",
                        kind="budget_exceeded",
                        title=f"超预算阻断：{db.label}",
                        detail=f"{db.bytesActual / 1024:.1f} KB / {db.bytesLimit / 1024:.0f} KB（超过上限，需压缩淘汰）",
                        severity="high",
                        docId=db.docId,
                    )
                )
            elif ratio >= 0.8:
                inbox_alerts.append(
                    BossInboxAlertItem(
                        id=f"budget:{db.category}",
                        kind="budget_warning",
                        title=f"逼近预算预警：{db.label}",
                        detail=f"{db.bytesActual / 1024:.1f} KB / {db.bytesLimit / 1024:.0f} KB（占用 {int(ratio * 100)}%）",
                        severity="medium",
                        docId=db.docId,
                    )
                )

        # 3. 冻结红线触碰 & 未登记新坑检测
        freeze_alerts: list[BossFreezeEventItem] = []
        for proj in projects:
            if proj.zone != "frozen":
                continue
            touched = [s for s in all_sessions if s.projectSlug.lower() == proj.slug.lower()]
            needs_override = len(touched) > 0
            if needs_override:
                pending_count += 1
            freeze_alerts.append(
                BossFreezeEventItem(
                    slug=proj.slug,
                    reason=proj.focusOrReason,
                    touchedSessions7d=len(touched),
                    latestTouchedAt=touched[0].updatedAt if touched else None,
                    needsOverride=needs_override,
                    specDocId=proj.specDocId,
                )
            )
        freeze_alerts.sort(key=lambda x: (-x.touchedSessions7d, x.slug))

        # 近 7 天未登记在 FREEZE_REGISTRY 里的活跃工程目录（新坑提醒）
        unregistered_set: set[str] = set()
        home_slug = self.home_dir.name.strip().lower()
        ignore_slugs = known_slugs | {"global", "scratch", "vibespace", "users"}
        if home_slug:
            ignore_slugs.add(home_slug)
        for s in all_sessions:
            sl = s.projectSlug.lower()
            if sl and sl not in ignore_slugs and not sl.startswith("2026-"):
                unregistered_set.add(s.projectSlug)
        unregistered_list = sorted(unregistered_set)
        if unregistered_list:
            pending_count += 1

        # 4. 精力偏航诊断（P0 主线交付 vs 元工作占比）
        focus_drift = focus24h.metaSharePct >= 30.0 or focus7d.metaSharePct >= 30.0
        if focus_drift:
            pending_count += 1
            focus_diag = (
                f"偏航提醒：近 24h 元工作占比 {focus24h.metaSharePct}%（近 7 天 {focus7d.metaSharePct}%），"
                "建议立刻收敛工具与看板折腾，把算力回收到核心 P0 主线交付。"
            )
        else:
            focus_diag = (
                f"节奏健康：近 24h P0 主线与游戏交付占比 {focus24h.p0SharePct}%（元工作 {focus24h.metaSharePct}%），"
                f"近 7 天交付占比 {focus7d.p0SharePct}%，请继续保持主线优先。"
            )

        # 5. 双轨每日复盘与 P0 项目待拍板重点
        ao_retros = [r for r in retros if r.domain == "agent_os"]
        gs_retros = [r for r in retros if r.domain == "game_studio"]
        ao_latest = ao_retros[0] if ao_retros else None
        gs_latest = gs_retros[0] if gs_retros else None

        curator_state_path = self.agent_os_root / "curator" / "state.json"
        ao_note = "今日 22:00 首次增量复盘待跑（已就绪零点水位）"
        if curator_state_path.exists():
            try:
                st = json.loads(curator_state_path.read_text(encoding="utf-8"))
                ao_note = f"上次水位 {st.get('last_watermark', '未记')} · 已建提案 {st.get('total_proposals_created', 0)} 条"
            except (OSError, json.JSONDecodeError):
                pass

        retro_digests = [
            BossRetroDigestItem(
                domain="agent_os",
                title="22:00 非游戏总控复盘 (retro-curator)",
                scheduleLabel="每日 22:00",
                latestDate=ao_latest.dateLabel if ao_latest else "待首跑",
                status="fresh" if (ao_latest and ao_latest.dateLabel == today_str) else "pending_today",
                summary=ao_latest.summary if ao_latest else ao_note,
                docId=ao_latest.docId if ao_latest else self._register_doc("doc:curator-state", "复盘官水位 state.json", curator_state_path),
            ),
            BossRetroDigestItem(
                domain="game_studio",
                title="22:30 游戏研发团队复盘 (Game Curator)",
                scheduleLabel="每日 22:30",
                latestDate=gs_latest.dateLabel if gs_latest else "待首跑",
                status="fresh" if (gs_latest and gs_latest.dateLabel == today_str) else "pending_today",
                summary=gs_latest.summary if gs_latest else "暂无游戏团队复盘日报",
                docId=gs_latest.docId if gs_latest else None,
            ),
        ]

        p0_items: list[BossP0ActionItem] = []
        for proj in projects:
            if proj.zone == "frozen":
                continue
            if proj.priority.startswith("P0"):
                p0_items.append(
                    BossP0ActionItem(
                        slug=proj.slug,
                        priority=proj.priority,
                        ownerAgentId=proj.ownerAgentId,
                        focus=proj.focusOrReason,
                        sessions24h=proj.sessions24h,
                        tokens24h=proj.tokens24h,
                        specDocId=proj.specDocId,
                    )
                )

        return BossDecisionDesk(
            pendingCount=pending_count,
            hasUrgent=pending_count > 0,
            proposals=proposals,
            inboxAndBudgets=inbox_alerts,
            freezeAlerts=freeze_alerts,
            unregisteredProjects7d=unregistered_list,
            focusDiagnosis=focus_diag,
            focusDriftWarning=focus_drift,
            retroDigests=retro_digests,
            p0FocusItems=p0_items,
        )

    def _build_agents(
        self,
        sessions: list[EngineSessionItem],
        projects: list[ProjectSpecItem],
        retros: list[RetroLogItem],
    ) -> list[AgentEmployee]:
        proj_by_owner: dict[str, list[str]] = {}
        for pr in projects:
            if pr.zone != "frozen":
                proj_by_owner.setdefault(pr.ownerAgentId, []).append(pr.slug)

        employees: list[AgentEmployee] = []
        for spec in ROSTER_LAYOUT:
            aid = str(spec["id"])
            agent_dir = self.agent_os_root / "agents" / aid

            profile_path = agent_dir / "PROFILE.md"
            lessons_path = agent_dir / "lessons.md"
            checklist_path = agent_dir / "checklist.json"

            if aid == "chief-orchestrator":
                profile_path = self.agent_os_root / "orchestrator" / "POLICY.md"
                lessons_path = self.agent_os_root / "README.md"
            elif aid == "retro-curator":
                profile_path = self.agent_os_root / "curator" / "SOP.md"
                lessons_path = self.agent_os_root / "curator" / "state.json"
            elif aid.startswith("game-line-"):
                profile_path = self.vibespace_root / "GAME_STUDIO_TEAM.md"
                lessons_path = self.game_studio_root / "GAME_STUDIO_TEAM.md"

            profile_doc = self._register_doc(f"agent:{aid}:profile", f"{spec['name']} · 职责规范", profile_path)
            lessons_doc = self._register_doc(f"agent:{aid}:lessons", f"{spec['name']} · 经验与状态", lessons_path)

            lessons_bytes = lessons_path.stat().st_size if lessons_path.exists() else 0
            lessons_headlines = 0
            if lessons_path.exists() and lessons_path.suffix == ".md":
                lessons_headlines = len(
                    re.findall(r"^##\s+", lessons_path.read_text(encoding="utf-8", errors="ignore"), re.M)
                )

            checklist = AgentChecklist()
            if checklist_path.exists():
                try:
                    raw_ck = json.loads(checklist_path.read_text(encoding="utf-8"))
                    checklist = AgentChecklist(
                        mandatoryPrechecks=list(raw_ck.get("mandatory_prechecks") or []),
                        mandatoryDeliverables=list(raw_ck.get("mandatory_deliverables") or []),
                        hardRedlines=list(raw_ck.get("hard_redlines") or []),
                    )
                except (OSError, json.JSONDecodeError):
                    pass
            elif aid.startswith("game-line-"):
                checklist = AgentChecklist(
                    mandatoryPrechecks=["核对单 Godot 锁与 Git worktree 隔离", "保持 AGENTS.md ≤ 12 KB 路由化"],
                    mandatoryDeliverables=["按 feature_gate.py 输出 gate-report.json 实证证据"],
                    hardRedlines=["严禁以总控规则覆盖 GAME_STUDIO_TEAM.md 既有规范", "E 线源码只读审执绝对分离"],
                )
            elif aid == "retro-curator":
                checklist = AgentChecklist(
                    mandatoryPrechecks=["仅扫描非游戏域会话，显式跳过独立游戏工作室项目"],
                    mandatoryDeliverables=["每日 22:00 经 lesson_curator.py 自动过检合入并 Git 留档"],
                    hardRedlines=["严禁写入全局薄路由 AGENTS.md/GEMINI.md/CLAUDE.md 与业务源码"],
                )

            owned_sessions = [s for s in sessions if s.mappedAgentId == aid]
            recent_24h = [s for s in owned_sessions if s.minutesAgo <= 1440.0]
            active_owned = [s for s in owned_sessions if s.workState == "active"]
            latest = active_owned[0] if active_owned else (owned_sessions[0] if owned_sessions else None)

            work_state: WorkState = "idle"
            active_engine: EngineId | None = None
            bubble = "待命中"
            cur_proj = ""
            ev_at: str | None = None
            ev_note = "24h 内暂无直接归属会话"

            if aid == "retro-curator":
                ao_retros = [r for r in retros if r.domain == "agent_os"]
                if ao_retros:
                    ev_note = f"最新非游戏复盘：{ao_retros[0].dateLabel}（每日 22:00 定时巡检）"
                else:
                    ev_note = "已配置 22:00 定时复盘水位，待今日晚间首次增量沉淀"

            if lessons_bytes > 12288 and aid not in ("chief-orchestrator", "retro-curator") and not aid.startswith("game-line-"):
                work_state = "alert"
                bubble = "经验库超 12KB!"
                ev_note = f"lessons.md 已达 {lessons_bytes} B，超过 12,288 B 上限"

            if latest:
                active_engine = latest.engine
                cur_proj = latest.projectSlug
                ev_at = latest.updatedAt
                attr_cn = ATTRIBUTION_CN.get(latest.attribution, latest.attribution)
                if latest.workState == "active":
                    if work_state != "alert":
                        work_state = "active"
                    bubble = f"{latest.projectSlug} 执行中"
                    ev_note = f"{latest.engine} · 执行中 ({latest.evidenceKind} · {attr_cn})"
                elif latest.minutesAgo <= 1440.0:
                    if work_state != "alert":
                        work_state = "recent"
                    mins = int(latest.minutesAgo)
                    t_label = "刚刚" if mins < 1 else (f"{mins}m 前" if mins < 60 else f"{mins // 60}h 前")
                    done_tag = "已结束" if "turn_done" in latest.evidenceKind else "最近更新"
                    bubble = f"{latest.projectSlug} · {t_label}"
                    ev_note = f"{latest.engine} · {t_label}{done_tag} ({attr_cn})"
                else:
                    ev_note = f"最近记录 {int(latest.minutesAgo // 1440)} 天前 ({latest.projectSlug} · {attr_cn})"

            game_proj_slugs = [p.slug for p in projects if p.zone == "game_studio"]
            managed = (
                game_proj_slugs
                if aid.startswith("game-line-")
                else (["_agent-os/retro-logs"] if aid == "retro-curator" else proj_by_owner.get(aid, []))
            )

            employees.append(
                AgentEmployee(
                    id=aid,
                    name=str(spec["name"]),
                    roleTitle=str(spec["roleTitle"]),
                    department=spec["department"],
                    room=spec["room"],
                    lineBadge=str(spec["lineBadge"]),
                    spriteId=str(spec["spriteId"]),
                    deskGridX=int(spec["deskGridX"]),
                    deskGridY=int(spec["deskGridY"]),
                    codexRole=str(spec["codexRole"]),
                    workState=work_state,
                    activeEngine=active_engine,
                    bubbleText=bubble,
                    currentProject=cur_proj,
                    evidenceAt=ev_at,
                    evidenceNote=ev_note,
                    sessions24h=len(recent_24h),
                    tokens24h=sum(s.tokensUsed for s in recent_24h),
                    lessonsBytes=lessons_bytes,
                    lessonsLimitBytes=12288,
                    lessonsHeadlineCount=lessons_headlines,
                    profileDocId=profile_doc,
                    lessonsDocId=lessons_doc,
                    checklist=checklist,
                    managedProjects=managed,
                )
            )
        return employees

    def _build_custom_agents(
        self,
        roster: list[CustomAgentConfig],
        sessions: list[EngineSessionItem],
    ) -> list[AgentEmployee]:
        """[自定义/自动发现团队员工构造器] 支持任意用户的 Claude/Codex/Cursor/OpenCode 或 team.config.json 编制。"""
        employees: list[AgentEmployee] = []
        for idx, cfg in enumerate(roster):
            aid = cfg.id
            profile_path = Path(cfg.profilePath) if cfg.profilePath.strip() else None
            lessons_path = Path(cfg.lessonsPath) if cfg.lessonsPath.strip() else None

            profile_doc = (
                self._register_doc(f"agent:{aid}:profile", f"{cfg.name} · 职责规范", profile_path)
                if profile_path
                else None
            )
            lessons_doc = (
                self._register_doc(f"agent:{aid}:lessons", f"{cfg.name} · 经验与状态", lessons_path)
                if lessons_path
                else None
            )

            lessons_bytes = lessons_path.stat().st_size if (lessons_path and lessons_path.is_file()) else 0
            lessons_headlines = 0
            if lessons_path and lessons_path.is_file() and lessons_path.suffix.lower() == ".md":
                lessons_headlines = len(
                    re.findall(r"^##\s+", lessons_path.read_text(encoding="utf-8", errors="ignore"), re.M)
                )

            owned_sessions = [s for s in sessions if s.mappedAgentId == aid]
            recent_24h = [s for s in owned_sessions if s.minutesAgo <= 1440.0]
            active_owned = [s for s in owned_sessions if s.workState == "active"]
            latest = active_owned[0] if active_owned else (owned_sessions[0] if owned_sessions else None)

            work_state: WorkState = "idle"
            active_engine: EngineId | None = None
            bubble = "待命中"
            cur_proj = ""
            ev_at: str | None = None
            ev_note = "24h 内暂无直接归属会话"

            if lessons_bytes > 12288:
                work_state = "alert"
                bubble = "经验库超 12KB!"
                ev_note = f"经验文档已达 {lessons_bytes} B，超过 12,288 B 上限"

            if latest:
                active_engine = latest.engine
                cur_proj = latest.projectSlug
                ev_at = latest.updatedAt
                attr_cn = ATTRIBUTION_CN.get(latest.attribution, latest.attribution)
                if latest.workState == "active":
                    if work_state != "alert":
                        work_state = "active"
                    bubble = f"{latest.projectSlug} 执行中"
                    ev_note = f"{latest.engine} · 执行中 ({latest.evidenceKind} · {attr_cn})"
                elif latest.minutesAgo <= 1440.0:
                    if work_state != "alert":
                        work_state = "recent"
                    mins = int(latest.minutesAgo)
                    t_label = "刚刚" if mins < 1 else (f"{mins}m 前" if mins < 60 else f"{mins // 60}h 前")
                    done_tag = "已结束" if "turn_done" in latest.evidenceKind else "最近更新"
                    bubble = f"{latest.projectSlug} · {t_label}"
                    ev_note = f"{latest.engine} · {t_label}{done_tag} ({attr_cn})"
                else:
                    ev_note = f"最近记录 {int(latest.minutesAgo // 1440)} 天前 ({latest.projectSlug} · {attr_cn})"

            managed = list(dict.fromkeys([*cfg.managedProjects, *cfg.matchProjects]))
            employees.append(
                AgentEmployee(
                    id=aid,
                    name=cfg.name or aid,
                    roleTitle=cfg.roleTitle or f"自定义 Agent · {aid}",
                    department=cfg.department,
                    room=cfg.room,
                    lineBadge=cfg.lineBadge or f"{idx + 1:02d}",
                    spriteId=pick_sprite_for_id(aid, cfg.spriteId),
                    deskGridX=(idx % 4) + 1,
                    deskGridY=(idx // 4) + 2,
                    codexRole=cfg.codexRole or aid.replace("-", "_"),
                    workState=work_state,
                    activeEngine=active_engine,
                    bubbleText=bubble,
                    currentProject=cur_proj,
                    evidenceAt=ev_at,
                    evidenceNote=ev_note,
                    sessions24h=len(recent_24h),
                    tokens24h=sum(s.tokensUsed for s in recent_24h),
                    lessonsBytes=lessons_bytes,
                    lessonsLimitBytes=12288,
                    lessonsHeadlineCount=lessons_headlines,
                    profileDocId=profile_doc,
                    lessonsDocId=lessons_doc,
                    checklist=AgentChecklist(hardRedlines=list(cfg.hardRedlines)),
                    managedProjects=managed,
                )
            )
        return employees

    def collect(self) -> CompanySnapshot:
        """[全量只读采样] 支持 VibeSpace 原版 13 岗、本机多引擎自动发现、team.config.json 与外部 Push/Feed/Pull 实时融合。"""
        t0 = time.perf_counter()
        now_ts = time.time()
        self._doc_registry.clear()
        health: list[DataSourceHealth] = []

        team_cfg = load_team_config(self.config_path)
        self.agent_os_root = (
            Path(team_cfg.agentOsRoot.strip()) if team_cfg.agentOsRoot.strip() else self._base_agent_os_root
        )
        self.game_studio_root = (
            Path(team_cfg.gameStudioRoot.strip()) if team_cfg.gameStudioRoot.strip() else self._base_game_studio_root
        )
        workspace_roots = [Path(w.strip()) for w in team_cfg.workspaceRoots if w.strip()]
        if workspace_roots:
            self.vibespace_root = workspace_roots[0]
        else:
            self.vibespace_root = self._base_vibespace_root
            if self.vibespace_root.is_dir():
                workspace_roots = [self.vibespace_root]
        self._workspace_roots = workspace_roots
        feeds_dir = resolve_feeds_dir(team_cfg, self.home_dir)

        self._register_doc("doc:policy", "总控宪章 · POLICY.md", self.agent_os_root / "orchestrator" / "POLICY.md")
        self._register_doc("doc:freeze", "冻结红线 · FREEZE_REGISTRY.json", self.agent_os_root / "orchestrator" / "FREEZE_REGISTRY.json")
        self._register_doc("doc:curator", "复盘官 SOP · curator/SOP.md", self.agent_os_root / "curator" / "SOP.md")
        self._register_doc("doc:game-studio", "游戏研发团队速查卡", self.vibespace_root / "GAME_STUDIO_TEAM.md")

        _, projects, slug_to_owner = self._load_freeze_registry()
        known_slugs = {p.slug.lower() for p in projects}
        self._game_studio_slugs = {p.slug.lower() for p in projects if p.zone == "game_studio"}
        self._p0_delivery_slugs = {
            p.slug.lower()
            for p in projects
            if p.zone != "frozen" and (p.priority.upper().startswith("P0") or p.zone == "game_studio")
        }
        health.append(
            DataSourceHealth(
                sourceId="agent_os_registry",
                label="_agent-os 冻结与路由真值",
                engine="agent-os",
                ok=bool(projects),
                recordCount=len(projects),
                note="FREEZE_REGISTRY.json" if projects else "未配置 _agent-os（通用模式自动接管）",
            )
        )

        # 收集外部 Feed / Pull / Push 实时事件
        ext_events: list[tuple[Any, float]] = []
        ext_links: list[tuple[Any, float]] = []
        if team_cfg.connectors.jsonFeed:
            f_evs, f_lnks = collect_json_feeds(feeds_dir, now_ts, health)
            ext_events.extend(f_evs)
            ext_links.extend(f_lnks)
        if team_cfg.connectors.httpPull and team_cfg.pullEndpoints:
            p_evs, p_lnks = collect_http_pull_endpoints(team_cfg.pullEndpoints, now_ts, health)
            ext_events.extend(p_evs)
            ext_links.extend(p_lnks)
        if team_cfg.connectors.httpPush:
            push_evs, push_lnks = self.ingest_store.get_snapshot_items()
            ext_events.extend(push_evs)
            ext_links.extend(push_lnks)

        # Paperclip 严格只读状态监测（未启动时快速静默降级，零写入、绝不抢入口）
        paperclip_res = PaperclipCollectResult()
        if team_cfg.connectors.paperclip:
            paperclip_res = collect_paperclip_readonly(team_cfg.paperclip, now_ts, health)
            ext_events.extend(paperclip_res.events)
            ext_links.extend(paperclip_res.links)

        # 决定生效团队模式：VibeSpace 原版 / Custom 声明式编制 / Auto 自动发现
        discovered_agents: list[CustomAgentConfig] = []
        effective_mode: TeamMode = "vibespace"
        self._custom_roster = []

        if team_cfg.mode == "custom":
            effective_mode = "custom"
            self._custom_roster = list(team_cfg.agents)
        elif team_cfg.mode == "vibespace":
            effective_mode = "vibespace"
        else:
            if team_cfg.agents:
                effective_mode = "custom"
                self._custom_roster = list(team_cfg.agents)
            elif projects:
                effective_mode = "vibespace"
            else:
                discovered_agents = discover_local_agents(
                    self.home_dir,
                    workspace_roots,
                    self.agent_os_root,
                    connectors_claude=team_cfg.connectors.claudeCode,
                    connectors_codex=team_cfg.connectors.codex,
                    connectors_cursor=team_cfg.connectors.cursor,
                    connectors_opencode=team_cfg.connectors.opencode,
                )
                if discovered_agents or ext_events:
                    effective_mode = "auto"
                    self._custom_roster = discovered_agents
                else:
                    effective_mode = "vibespace"

        for ag in self._custom_roster:
            for pslug in (*ag.matchProjects, *ag.managedProjects):
                if pslug.strip():
                    known_slugs.add(pslug.strip().lower())

        # 多引擎只读采集
        codex_sessions: list[EngineSessionItem] = []
        spawn_links: list[SpawnLinkItem] = []
        codex_metrics = EngineMetrics(engine="codex", label="Codex 引擎", available=False, note="已关闭")
        if team_cfg.connectors.codex:
            codex_sessions, spawn_links, codex_metrics = self._collect_codex_sessions(
                now_ts, slug_to_owner, known_slugs, health
            )

        ag_sessions: list[EngineSessionItem] = []
        ag_metrics = EngineMetrics(engine="antigravity", label="Antigravity (反重力)", available=False, note="已关闭")
        ag_root: Path | None = None
        if team_cfg.connectors.antigravity:
            ag_sessions, ag_metrics, ag_root = self._collect_antigravity_sessions(
                now_ts, slug_to_owner, known_slugs, health
            )

        claude_sessions: list[EngineSessionItem] = []
        claude_metrics = EngineMetrics(engine="claude", label="Claude Code", available=False, note="已关闭")
        if team_cfg.connectors.claudeCode:
            claude_sessions, claude_metrics = collect_claude_code_sessions(
                self.home_dir,
                now_ts,
                known_slugs,
                lambda role, slug, title: self._attribute_session(role, slug, title, slug_to_owner),
                lambda slug: _classify_category(slug, self._game_studio_slugs, self._p0_delivery_slugs),
                health,
            )

        all_sessions = sorted(codex_sessions + ag_sessions + claude_sessions, key=lambda s: s.minutesAgo)

        for proj in projects:
            slug_l = proj.slug.lower()
            matched = [s for s in all_sessions if s.projectSlug.lower() == slug_l and s.minutesAgo <= 1440.0]
            proj.sessions24h = len(matched)
            proj.tokens24h = sum(s.tokensUsed for s in matched)

        skills, skill_counts = self._collect_skills(ag_root, health, include_cursor=team_cfg.connectors.cursor)
        mcps, mcp_counts = self._collect_mcps(
            ag_root,
            health,
            workspace_roots=workspace_roots,
            include_claude=team_cfg.connectors.claudeCode,
            include_cursor=team_cfg.connectors.cursor,
        )
        codex_metrics.skillCount = skill_counts.get("codex", 0)
        codex_metrics.mcpCount = mcp_counts.get("codex", 0)
        ag_metrics.skillCount = skill_counts.get("antigravity", 0)
        ag_metrics.mcpCount = mcp_counts.get("antigravity", 0)
        claude_metrics.skillCount = skill_counts.get("claude", 0)
        claude_metrics.mcpCount = mcp_counts.get("claude", 0)

        retros, commits = self._collect_retros_and_git()
        doc_budgets = self._collect_doc_budgets()
        focus24h = _compute_focus_balance(all_sessions, 24.0, "近 24h")
        focus7d = _compute_focus_balance(all_sessions, 168.0, "近 7 天")

        if effective_mode == "vibespace":
            agents = self._build_agents(all_sessions, projects, retros)
        else:
            agents = self._build_custom_agents(self._custom_roster, all_sessions)

        agents, all_sessions, spawn_links, external_agent_cnt, ext_engine_metrics = apply_external_events(
            agents, all_sessions, spawn_links, ext_events, ext_links, now_ts
        )

        # 清除临时状态避免跨次污染
        self._custom_roster = []

        boss_decisions = self._collect_boss_decisions(
            all_sessions, projects, doc_budgets, retros, focus24h, focus7d, known_slugs
        )
        if paperclip_res.boss_alerts:
            boss_decisions.inboxAndBudgets.extend(paperclip_res.boss_alerts)
            boss_decisions.pendingCount += len(paperclip_res.boss_alerts)
            boss_decisions.hasUrgent = True
        gs_modules = self._collect_game_studio_modules() if effective_mode == "vibespace" else []

        engine_list: list[EngineMetrics] = [codex_metrics, ag_metrics, claude_metrics]
        if team_cfg.connectors.cursor and (skill_counts.get("cursor", 0) > 0 or mcp_counts.get("cursor", 0) > 0):
            engine_list.append(
                EngineMetrics(
                    engine="cursor",
                    label="Cursor",
                    skillCount=skill_counts.get("cursor", 0),
                    mcpCount=mcp_counts.get("cursor", 0),
                    available=True,
                    note="只读 ~/.cursor/mcp.json 与 skills",
                )
            )
        if paperclip_res.engine_metrics is not None:
            engine_list.append(paperclip_res.engine_metrics)
        for ext_eng_id in ("custom_push", "json_feed", "http_pull"):
            if ext_eng_id in ext_engine_metrics:
                engine_list.append(ext_engine_metrics[ext_eng_id])

        default_company = "OPC 项目" if effective_mode == "vibespace" else "OPC Studio"
        company_name = team_cfg.companyName.strip() or default_company

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        summary = CompanySummary(
            companyName=company_name,
            activeAgentsNow=sum(1 for a in agents if a.workState == "active"),
            totalAgents=len(agents),
            activeSessions5m=sum(e.active5m for e in engine_list),
            sessions24h=sum(e.active24h for e in engine_list),
            totalSkillsUnique=len(skills),
            totalMcpConfigured=len(mcps),
            frozenProjectsCount=sum(1 for p in projects if p.zone == "frozen"),
            activeProjectsCount=sum(1 for p in projects if p.zone != "frozen"),
            docBudgetViolations=sum(1 for d in doc_budgets if not d.passed),
            bossPendingCount=boss_decisions.pendingCount,
            focus24h=focus24h,
            focus7d=focus7d,
            engines=engine_list,
        )

        integration_meta = IntegrationMeta(
            teamMode=effective_mode,
            configuredMode=team_cfg.mode,
            configPath=str(self.config_path).replace("\\", "/"),
            feedsDir=str(feeds_dir).replace("\\", "/"),
            httpIngestUrl=self.http_ingest_url,
            httpIngestActive=self.http_ingest_active,
            discoveredAgentCount=len(discovered_agents),
            externalAgentCount=external_agent_cnt,
            paperclipConnected=paperclip_res.meta.connected,
            paperclipUrl=paperclip_res.meta.public_url,
            paperclipCompanyId=paperclip_res.meta.company_id,
            paperclipCompanyName=paperclip_res.meta.company_name,
            paperclipSpendCents=paperclip_res.meta.spend_cents,
            paperclipBudgetCents=paperclip_res.meta.budget_cents,
        )

        return CompanySnapshot(
            generatedAt=_iso_from_ts(now_ts),
            collectorMs=elapsed_ms,
            summary=summary,
            agents=agents,
            bossDecisions=boss_decisions,
            gameStudioModules=gs_modules,
            liveSessions=all_sessions[:70],
            spawnLinks=spawn_links,
            retroLogs=retros,
            gitHistory=commits,
            skills=skills,
            mcps=mcps,
            projects=projects,
            docBudgets=doc_budgets,
            dataHealth=health,
            integrationMeta=integration_meta,
        )
