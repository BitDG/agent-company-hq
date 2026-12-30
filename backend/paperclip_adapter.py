"""[Paperclip 严格只读适配器] 仅通过白名单 GET 接口探测并映射本地 Paperclip 公司状态，绝不发起任何写请求或抢占 AI 入口。"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from backend.integrations import iso_from_ts, parse_iso_timestamp, pick_sprite_for_id, sanitize_text
from backend.models import (
    BossInboxAlertItem,
    DataSourceHealth,
    DepartmentId,
    EngineMetrics,
    ExternalAgentEvent,
    ExternalSpawnLink,
    PaperclipConfig,
    RoomId,
    WorkState,
)

# [严格只读路由白名单] 绝不允许 POST/PATCH/DELETE，且仅放行必要只读端点
_ALLOWED_GET_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^/api/health$"),
    re.compile(r"^/api/companies(?:\?scope=accessible)?$"),
    re.compile(r"^/api/companies/[A-Za-z0-9_\-]+/agents$"),
    re.compile(r"^/api/companies/[A-Za-z0-9_\-]+/issues(?:\?[A-Za-z0-9_,=&\-]+)?$"),
    re.compile(r"^/api/companies/[A-Za-z0-9_\-]+/heartbeat-runs(?:\?[A-Za-z0-9_,=&\-]+)?$"),
    re.compile(r"^/api/companies/[A-Za-z0-9_\-]+/approvals(?:\?[A-Za-z0-9_,=&\-]+)?$"),
    re.compile(r"^/api/companies/[A-Za-z0-9_\-]+/costs/summary$"),
)

_ACTIVE_AGENT_STATUSES = {"running", "working", "busy", "in_progress"}
_ALERT_AGENT_STATUSES = {"error", "failed", "crashed", "stuck"}
_ACTIVE_RUN_STATUSES = {"running", "in_progress", "queued", "started"}
_ALERT_RUN_STATUSES = {"failed", "error", "timed_out", "crashed"}


@dataclass
class PaperclipRuntimeMeta:
    """[Paperclip 运行态汇总] 供 IntegrationMeta 暴露当前连接公司与只读预算水位。"""

    connected: bool = False
    public_url: str = ""
    company_id: str = ""
    company_name: str = ""
    spend_cents: int = 0
    budget_cents: int = 0


@dataclass
class PaperclipCollectResult:
    """[Paperclip 单次只读采样输出] 统一汇入外部事件融合层与老板待决策台。"""

    events: list[tuple[ExternalAgentEvent, float]] = field(default_factory=list)
    links: list[tuple[ExternalSpawnLink, float]] = field(default_factory=list)
    boss_alerts: list[BossInboxAlertItem] = field(default_factory=list)
    engine_metrics: EngineMetrics | None = None
    meta: PaperclipRuntimeMeta = field(default_factory=PaperclipRuntimeMeta)


def is_allowed_paperclip_path(path: str) -> bool:
    """[只读路由门禁] 验证请求路径命中白名单，防止越权路径拼接。"""
    return any(pat.match(path) for pat in _ALLOWED_GET_PATTERNS)


def _resolve_base_url(cfg: PaperclipConfig) -> str:
    env_url = os.environ.get("PAPERCLIP_URL", "").strip()
    raw = cfg.url.strip()
    if env_url and (not raw or raw == "http://127.0.0.1:3100"):
        raw = env_url
    if not raw:
        raw = "http://127.0.0.1:3100"
    return raw.rstrip("/")


def _resolve_bearer_token(cfg: PaperclipConfig) -> str:
    """[安全令牌读取] 仅从后端环境变量或本地 token 文件读取，严禁写入快照与前端响应。"""
    env_token = os.environ.get("PAPERCLIP_TOKEN", "").strip()
    if env_token and not re.search(r"[\s\x00-\x1f]", env_token):
        return env_token
    token_file = os.environ.get("PAPERCLIP_TOKEN_FILE", "").strip() or cfg.tokenFile.strip()
    if token_file:
        p = Path(token_file).expanduser()
        if p.is_file():
            try:
                val = p.read_text(encoding="utf-8", errors="ignore").strip()
                if val and not re.search(r"[\s\x00-\x1f]", val):
                    return val
            except OSError:
                return ""
    return ""


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """[严格禁止重定向] 防止 Bearer Token 随 301/302/307/308 转发至第三方主机或绕过路径白名单。"""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        return None


_NO_REDIRECT_OPENER = urllib.request.build_opener(_NoRedirectHandler)


def _is_loopback_hostname(hostname: str | None) -> bool:
    h = (hostname or "").strip().lower()
    return h in {"127.0.0.1", "localhost", "::1"}


def _http_get_paperclip_json(
    base_url: str,
    path: str,
    timeout_s: float,
    bearer_token: str,
) -> tuple[bool, Any, str]:
    """[白名单 GET 请求] 强制仅允许 GET、禁止重定向、非回环明文 HTTP 禁止携带 Bearer Token。"""
    parsed = urllib.parse.urlsplit(base_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False, None, "仅支持 http:// 或 https:// 合法地址"
    if bearer_token and parsed.scheme == "http" and not _is_loopback_hostname(parsed.hostname):
        return False, None, "安全门禁：禁止通过非回环明文 HTTP 携带 Paperclip Bearer Token"
    if not is_allowed_paperclip_path(path):
        return False, None, f"路径不在只读白名单内: {path}"

    headers = {
        "Accept": "application/json",
        "User-Agent": "AgentCompanyHQ-PaperclipReadOnly/1.0",
    }
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"

    req = urllib.request.Request(f"{base_url}{path}", headers=headers, method="GET")
    try:
        with _NO_REDIRECT_OPENER.open(req, timeout=timeout_s) as resp:  # noqa: S310
            if resp.status < 200 or resp.status >= 300:
                return False, None, f"HTTP {resp.status}"
            body = resp.read(1024 * 1024).decode("utf-8", errors="ignore")
        if not body.strip():
            return True, {}, ""
        return True, json.loads(body), ""
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as exc:
        return False, None, str(exc)[:80]


def _pick_role_layout(role: str, title: str) -> tuple[DepartmentId, RoomId, str]:
    combo = f"{role} {title}".lower()
    if any(k in combo for k in ("ceo", "chief", "founder", "director", "orchestrator", "manager", "lead")):
        return "executive", "main_hall", "CEO"
    if any(k in combo for k in ("game", "unity", "godot", "3d", "level", "shader", "audio")):
        return "game_studio", "game_studio", "GAME"
    if any(k in combo for k in ("qa", "test", "review", "audit", "security")):
        return "core_ops", "main_hall", "QA"
    if any(k in combo for k in ("design", "ui", "ux", "art", "visual")):
        return "core_ops", "main_hall", "UI"
    if any(k in combo for k in ("retro", "curator", "docs", "writer", "analyst", "research")):
        return "curator", "main_hall", "DOC"
    return "core_ops", "main_hall", "PC"


def _pick_company(companies: list[dict[str, Any]], desired: str) -> dict[str, Any] | None:
    if not companies:
        return None
    want = desired.strip().lower()
    if want:
        for c in companies:
            cid = str(c.get("id", "")).strip().lower()
            prefix = str(c.get("issuePrefix", "")).strip().lower()
            name = str(c.get("name", "")).strip().lower()
            if want in (cid, prefix, name):
                return c
    return companies[0]


def _build_public_link(public_base: str, prefix: str, tail: str) -> str:
    clean_base = public_base.rstrip("/")
    clean_prefix = urllib.parse.quote(prefix.strip(), safe="") if prefix.strip() else ""
    if clean_prefix:
        return f"{clean_base}/{clean_prefix}/{tail.lstrip('/')}"
    return f"{clean_base}/{tail.lstrip('/')}"


def collect_paperclip_readonly(
    cfg: PaperclipConfig,
    now_ts: float,
    health: list[DataSourceHealth],
) -> PaperclipCollectResult:
    """[Paperclip 只读全量采样] 自动探测并映射员工状态、任务气泡、委派连线与只读待审/阻塞告警。"""
    result = PaperclipCollectResult()
    base_url = _resolve_base_url(cfg)
    public_url = cfg.publicUrl.strip().rstrip("/") or base_url
    token = _resolve_bearer_token(cfg)
    probe_timeout = max(0.15, min(0.6, cfg.timeoutMs / 1000.0))
    data_timeout = max(0.6, min(2.5, (cfg.timeoutMs * 2) / 1000.0))

    # 1. 快速健康探测：未启动时极速降级，零阻塞主采集
    ok_health, _, err_health = _http_get_paperclip_json(base_url, "/api/health", probe_timeout, token)
    if not ok_health:
        health.append(
            DataSourceHealth(
                sourceId="paperclip",
                label="Paperclip 只读监测",
                engine="paperclip",
                ok=False,
                recordCount=0,
                schemaHint=base_url[:48],
                note=f"未检测到运行中实例 ({sanitize_text(err_health, 42)})",
            )
        )
        return result

    # 2. 读取公司列表（优先 /api/companies，兼容 ?scope=accessible）
    ok_co, raw_co, err_co = _http_get_paperclip_json(base_url, "/api/companies", data_timeout, token)
    if not ok_co or not isinstance(raw_co, list):
        ok_co, raw_co, err_co = _http_get_paperclip_json(
            base_url, "/api/companies?scope=accessible", data_timeout, token
        )
    companies = [c for c in raw_co if isinstance(c, dict)] if (ok_co and isinstance(raw_co, list)) else []
    company = _pick_company(companies, cfg.companyId)
    if company is None:
        health.append(
            DataSourceHealth(
                sourceId="paperclip",
                label="Paperclip 只读监测",
                engine="paperclip",
                ok=ok_co,
                recordCount=0,
                schemaHint=base_url[:48],
                note="已连接但暂无可见公司" if ok_co else f"公司列表不可用: {sanitize_text(err_co, 42)}",
            )
        )
        return result

    company_id = str(company.get("id", "")).strip()
    company_name = sanitize_text(str(company.get("name", "") or "Paperclip 公司"), 48)
    issue_prefix = str(company.get("issuePrefix", "")).strip()
    if not company_id or not re.match(r"^[A-Za-z0-9_\-]+$", company_id):
        return result

    # 3. 并行语义只读拉取：员工、活跃任务、心跳运行、待审提案、成本汇总
    ok_ag, raw_ag, _ = _http_get_paperclip_json(base_url, f"/api/companies/{company_id}/agents", data_timeout, token)
    ok_is, raw_is, _ = _http_get_paperclip_json(
        base_url,
        f"/api/companies/{company_id}/issues?status=backlog,todo,in_progress,in_review,blocked&limit=500",
        data_timeout,
        token,
    )
    ok_rn, raw_rn, _ = _http_get_paperclip_json(
        base_url,
        f"/api/companies/{company_id}/heartbeat-runs?limit=60&summary=1",
        data_timeout,
        token,
    )
    ok_ap, raw_ap, _ = _http_get_paperclip_json(
        base_url,
        f"/api/companies/{company_id}/approvals?status=pending",
        data_timeout,
        token,
    )
    ok_cs, raw_cs, _ = _http_get_paperclip_json(
        base_url,
        f"/api/companies/{company_id}/costs/summary",
        data_timeout,
        token,
    )

    agents_raw = [a for a in raw_ag if isinstance(a, dict)] if (ok_ag and isinstance(raw_ag, list)) else []
    issues_raw = [i for i in raw_is if isinstance(i, dict)] if (ok_is and isinstance(raw_is, list)) else []
    runs_raw = [r for r in raw_rn if isinstance(r, dict)] if (ok_rn and isinstance(raw_rn, list)) else []
    approvals_raw = [p for p in raw_ap if isinstance(p, dict)] if (ok_ap and isinstance(raw_ap, list)) else []
    costs_dict = raw_cs if (ok_cs and isinstance(raw_cs, dict)) else {}

    # 索引：最新心跳运行、任务、父任务关系
    latest_run_by_agent: dict[str, tuple[dict[str, Any], float]] = {}
    for run in runs_raw:
        aid = str(run.get("agentId", "")).strip()
        if not aid:
            continue
        r_ts = parse_iso_timestamp(
            str(run.get("finishedAt") or run.get("startedAt") or run.get("createdAt") or ""),
            now_ts,
        )
        prev = latest_run_by_agent.get(aid)
        if prev is None or r_ts >= prev[1]:
            latest_run_by_agent[aid] = (run, r_ts)

    issues_by_agent: dict[str, list[dict[str, Any]]] = {}
    issue_by_id: dict[str, dict[str, Any]] = {}
    for iss in issues_raw:
        iid = str(iss.get("id", "")).strip()
        if iid:
            issue_by_id[iid] = iss
        assignee = str(iss.get("assigneeAgentId") or "").strip()
        if assignee:
            issues_by_agent.setdefault(assignee, []).append(iss)

    id_map: dict[str, str] = {}
    for ag in agents_raw:
        raw_id = str(ag.get("id", "")).strip()
        if raw_id:
            clean_id = re.sub(r"[^A-Za-z0-9_\-\.]", "-", raw_id)
            id_map[raw_id] = f"pc-{clean_id}"

    active_count = 0
    recent_24h_count = 0
    total_spend_cents = int(costs_dict.get("spendCents") or costs_dict.get("spentMonthlyCents") or 0)
    total_budget_cents = int(costs_dict.get("budgetCents") or costs_dict.get("budgetMonthlyCents") or 0)
    summed_agent_spend = 0
    summed_agent_budget = 0

    for ag in agents_raw:
        raw_id = str(ag.get("id", "")).strip()
        if not raw_id:
            continue
        mapped_id = id_map[raw_id]
        name = sanitize_text(str(ag.get("name") or raw_id), 28)
        role = str(ag.get("role") or "").strip()
        title = str(ag.get("title") or "").strip()
        status_raw = str(ag.get("status") or "idle").strip().lower()
        err_reason = sanitize_text(str(ag.get("errorReason") or ""), 44)
        url_key = str(ag.get("urlKey") or raw_id).strip()
        spent_c = int(ag.get("spentMonthlyCents") or 0)
        budget_c = int(ag.get("budgetMonthlyCents") or 0)
        summed_agent_spend += max(0, spent_c)
        summed_agent_budget += max(0, budget_c)

        ag_issues = issues_by_agent.get(raw_id, [])
        blocked_iss = next((i for i in ag_issues if str(i.get("status", "")).lower() == "blocked"), None)
        in_prog_iss = next((i for i in ag_issues if str(i.get("status", "")).lower() == "in_progress"), None)
        any_open_iss = in_prog_iss or blocked_iss or (ag_issues[0] if ag_issues else None)

        run_pair = latest_run_by_agent.get(raw_id)
        run_status = str(run_pair[0].get("status", "")).lower() if run_pair else ""
        run_ts = run_pair[1] if run_pair else parse_iso_timestamp(str(ag.get("updatedAt") or ""), now_ts - 3600)
        run_age = max(0.0, now_ts - run_ts)
        run_err = sanitize_text(str(run_pair[0].get("error") or run_pair[0].get("errorCode") or ""), 42) if run_pair else ""

        # 状态严格按实证判定：告警/阻塞 > 正在执行 > 24h 活跃 > 待命
        work_state: WorkState = "idle"
        evidence_kind = f"paperclip:{status_raw or 'idle'}"
        bubble_text = ""

        if status_raw in _ALERT_AGENT_STATUSES or run_status in _ALERT_RUN_STATUSES or blocked_iss is not None:
            work_state = "alert"
            if blocked_iss is not None:
                ident = str(blocked_iss.get("identifier") or "").strip()
                btitle = sanitize_text(str(blocked_iss.get("title") or "任务阻塞"), 34)
                bubble_text = f"阻塞: {ident} {btitle}".strip()
                evidence_kind = "paperclip:issue_blocked"
            else:
                bubble_text = f"异常: {err_reason or run_err or '需检查运行日志'}"
                evidence_kind = "paperclip:run_failed"
            event_ts = now_ts if blocked_iss is not None else run_ts
        elif status_raw in _ACTIVE_AGENT_STATUSES or run_status in _ACTIVE_RUN_STATUSES or (
            in_prog_iss is not None and run_age <= 900.0
        ):
            work_state = "active"
            if in_prog_iss is not None:
                ident = str(in_prog_iss.get("identifier") or "").strip()
                ititle = sanitize_text(str(in_prog_iss.get("title") or "执行中"), 34)
                bubble_text = f"{ident} {ititle}".strip()
            else:
                bubble_text = f"{company_name} 心跳执行中"
            evidence_kind = f"paperclip:run_{run_status or status_raw}"
            event_ts = now_ts if (status_raw in _ACTIVE_AGENT_STATUSES or run_status in _ACTIVE_RUN_STATUSES) else run_ts
            active_count += 1
        elif run_pair is not None and run_age <= 86400.0:
            work_state = "recent"
            if any_open_iss is not None:
                bubble_text = sanitize_text(str(any_open_iss.get("title") or "近期完成心跳"), 38)
            else:
                bubble_text = "Paperclip 近期运行"
            evidence_kind = f"paperclip:run_{run_status or 'done'}"
            event_ts = run_ts
        else:
            work_state = "idle"
            bubble_text = "Paperclip 待命中"
            event_ts = run_ts

        if work_state in ("active", "recent", "alert") and (now_ts - event_ts) <= 86400.0:
            recent_24h_count += 1

        dept, room, badge = _pick_role_layout(role, title)
        role_desc_parts = [p for p in (title, role) if p]
        if budget_c > 0:
            role_desc_parts.append(f"月预算 ${spent_c / 100:.2f}/${budget_c / 100:.2f}")
        role_title = sanitize_text(" · ".join(role_desc_parts) or "Paperclip AI 员工", 96)

        cur_proj = sanitize_text(
            str((any_open_iss or {}).get("identifier") or (any_open_iss or {}).get("projectName") or company_name),
            38,
        )
        sess_title = sanitize_text(
            str((any_open_iss or {}).get("title") or bubble_text),
            58,
        )
        agent_ext_url = _build_public_link(public_url, issue_prefix, f"agents/{urllib.parse.quote(url_key, safe='')}")

        reports_to = str(ag.get("reportsTo") or "").strip()
        spawn_from = id_map.get(reports_to) if (reports_to and reports_to in id_map and work_state in ("active", "alert")) else None

        ev = ExternalAgentEvent(
            agentId=mapped_id,
            id=mapped_id,
            name=name,
            roleTitle=role_title,
            department=dept,
            room=room,
            lineBadge=badge,
            spriteId=pick_sprite_for_id(mapped_id, None),
            engine="paperclip",
            workState=work_state,
            bubbleText=bubble_text,
            currentProject=cur_proj,
            model="paperclip",
            sessionTitle=sess_title,
            tokensUsed=0,
            evidenceKind=evidence_kind,
            updatedAt=iso_from_ts(event_ts),
            ttlSeconds=900,
            managedProjects=[company_name],
            spawnFromAgentId=spawn_from,
            externalUrl=agent_ext_url,
        )
        result.events.append((ev, event_ts))

        if spawn_from and spawn_from != mapped_id:
            result.links.append(
                (
                    ExternalSpawnLink(
                        fromAgentId=spawn_from,
                        toAgentId=mapped_id,
                        status="running" if work_state == "active" else "alert",
                        engine="paperclip",
                        projectSlug=cur_proj,
                        updatedAt=iso_from_ts(event_ts),
                    ),
                    event_ts,
                )
            )

    # 父子任务跨员工委派连线
    seen_links = {(lnk.fromAgentId, lnk.toAgentId) for lnk, _ in result.links}
    for iss in issues_raw:
        pid = str(iss.get("parentId") or "").strip()
        child_assignee = str(iss.get("assigneeAgentId") or "").strip()
        if not pid or not child_assignee or pid not in issue_by_id:
            continue
        parent_assignee = str(issue_by_id[pid].get("assigneeAgentId") or "").strip()
        if not parent_assignee or parent_assignee == child_assignee:
            continue
        from_id = id_map.get(parent_assignee)
        to_id = id_map.get(child_assignee)
        if from_id and to_id and (from_id, to_id) not in seen_links:
            seen_links.add((from_id, to_id))
            result.links.append(
                (
                    ExternalSpawnLink(
                        fromAgentId=from_id,
                        toAgentId=to_id,
                        status=str(iss.get("status") or "in_progress"),
                        engine="paperclip",
                        projectSlug=sanitize_text(str(iss.get("identifier") or company_name), 36),
                        updatedAt=iso_from_ts(now_ts),
                    ),
                    now_ts,
                )
            )

    # 老板待决策台只读提醒（待审批 + 被阻塞任务；仅展示与外链跳回 Paperclip，绝不代审批）
    approvals_url = _build_public_link(public_url, issue_prefix, "approvals")
    for ap in approvals_raw[:8]:
        ap_id = str(ap.get("id") or "").strip()
        if not ap_id:
            continue
        ap_type = sanitize_text(str(ap.get("type") or "approval"), 32)
        payload = ap.get("payload") if isinstance(ap.get("payload"), dict) else {}
        summary_txt = sanitize_text(
            str(payload.get("name") or payload.get("plan") or payload.get("title") or "请在 Paperclip 原页面审阅"),
            72,
        )
        result.boss_alerts.append(
            BossInboxAlertItem(
                id=f"pc:approval:{ap_id}",
                kind="paperclip_approval",
                title=f"[Paperclip 待审批] {ap_type}",
                detail=f"{company_name} · {summary_txt}",
                severity="high",
                docId=None,
                externalUrl=approvals_url,
            )
        )

    for iss in issues_raw:
        if str(iss.get("status") or "").lower() != "blocked":
            continue
        iid = str(iss.get("id") or "").strip()
        ident = str(iss.get("identifier") or iid[:8]).strip()
        ititle = sanitize_text(str(iss.get("title") or "任务阻塞"), 56)
        iss_url = _build_public_link(public_url, issue_prefix, f"issues/{urllib.parse.quote(ident, safe='')}")
        result.boss_alerts.append(
            BossInboxAlertItem(
                id=f"pc:blocked:{iid or ident}",
                kind="paperclip_blocked",
                title=f"[Paperclip 任务阻塞] {ident} · {ititle}",
                detail=f"{company_name} · 需返回 Paperclip 解除阻塞（OPC 仅只读监测）",
                severity="high",
                docId=None,
                externalUrl=iss_url,
            )
        )
        if len(result.boss_alerts) >= 16:
            break

    spend_final = total_spend_cents if total_spend_cents > 0 else summed_agent_spend
    budget_final = total_budget_cents if total_budget_cents > 0 else summed_agent_budget
    budget_note = (
        f" · 月耗 ${spend_final / 100:.2f}/${budget_final / 100:.2f}"
        if budget_final > 0
        else (f" · 月耗 ${spend_final / 100:.2f}" if spend_final > 0 else "")
    )

    result.meta = PaperclipRuntimeMeta(
        connected=True,
        public_url=public_url,
        company_id=company_id,
        company_name=company_name,
        spend_cents=spend_final,
        budget_cents=budget_final,
    )
    result.engine_metrics = EngineMetrics(
        engine="paperclip",
        label=f"Paperclip · {company_name}",
        totalSessions=len(agents_raw),
        active5m=active_count,
        active24h=recent_24h_count,
        tokens24h=0,
        skillCount=0,
        mcpCount=0,
        available=True,
        note=f"只读同步 {len(agents_raw)} 员工 · {len(approvals_raw)} 待审{budget_note}",
    )
    health.append(
        DataSourceHealth(
            sourceId="paperclip",
            label="Paperclip 只读监测",
            engine="paperclip",
            ok=True,
            recordCount=len(agents_raw),
            schemaHint=f"{base_url[:36]} ({company_name})",
            note=f"已只读同步 {len(agents_raw)} 员工 · {len(issues_raw)} 活跃任务 · {len(approvals_raw)} 待审批",
        )
    )
    return result
