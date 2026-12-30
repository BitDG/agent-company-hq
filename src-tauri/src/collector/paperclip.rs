// [Paperclip 严格只读适配器] 与 backend/paperclip_adapter.py 1:1 对齐：
// 仅通过白名单 GET 接口探测并映射本地 Paperclip 公司状态，绝不发起任何写请求或抢占 AI 入口。

use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use serde_json::Value;

use crate::collector::integrations::{
    http_get_json_body_with_auth, parse_iso_timestamp, pick_sprite_for_id, sanitize_text,
};
use crate::collector::{iso_from_ts, truncate_chars};
use crate::models::{
    AlertSeverity, BossInboxAlertItem, DataSourceHealth, DepartmentId, EngineId, EngineMetrics,
    ExternalAgentEvent, ExternalSpawnLink, InboxAlertKind, PaperclipConfig, RoomId, WorkState,
};

#[derive(Debug, Clone, Default)]
pub struct PaperclipRuntimeMeta {
    pub connected: bool,
    pub public_url: String,
    pub company_id: String,
    pub company_name: String,
    pub spend_cents: i64,
    pub budget_cents: i64,
}

#[derive(Debug, Clone, Default)]
pub struct PaperclipCollectResult {
    pub events: Vec<(ExternalAgentEvent, f64)>,
    pub links: Vec<(ExternalSpawnLink, f64)>,
    pub boss_alerts: Vec<BossInboxAlertItem>,
    pub engine_metrics: Option<EngineMetrics>,
    pub meta: PaperclipRuntimeMeta,
}

fn allowed_patterns() -> &'static [Regex] {
    static RE: OnceLock<Vec<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        vec![
            Regex::new(r"^/api/health$").expect("health re"),
            Regex::new(r"^/api/companies(?:\?scope=accessible)?$").expect("companies re"),
            Regex::new(r"^/api/companies/[A-Za-z0-9_\-]+/agents$").expect("agents re"),
            Regex::new(r"^/api/companies/[A-Za-z0-9_\-]+/issues(?:\?[A-Za-z0-9_,=&\-]+)?$")
                .expect("issues re"),
            Regex::new(r"^/api/companies/[A-Za-z0-9_\-]+/heartbeat-runs(?:\?[A-Za-z0-9_,=&\-]+)?$")
                .expect("runs re"),
            Regex::new(r"^/api/companies/[A-Za-z0-9_\-]+/approvals(?:\?[A-Za-z0-9_,=&\-]+)?$")
                .expect("approvals re"),
            Regex::new(r"^/api/companies/[A-Za-z0-9_\-]+/costs/summary$").expect("costs re"),
        ]
    })
}

fn company_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_\-]+$").expect("cid re"))
}

fn id_clean_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[^A-Za-z0-9_\-\.]").expect("id clean re"))
}

pub fn is_allowed_paperclip_path(path: &str) -> bool {
    allowed_patterns().iter().any(|re| re.is_match(path))
}

fn resolve_base_url(cfg: &PaperclipConfig) -> String {
    let env_url = env::var("PAPERCLIP_URL").unwrap_or_default();
    let env_trim = env_url.trim();
    let raw_trim = cfg.url.trim();
    let chosen = if !env_trim.is_empty()
        && (raw_trim.is_empty() || raw_trim == "http://127.0.0.1:3100")
    {
        env_trim
    } else if raw_trim.is_empty() {
        "http://127.0.0.1:3100"
    } else {
        raw_trim
    };
    chosen.trim_end_matches('/').to_string()
}

fn is_safe_token(val: &str) -> bool {
    !val.is_empty() && !val.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn resolve_bearer_token(cfg: &PaperclipConfig) -> Option<String> {
    if let Ok(env_tok) = env::var("PAPERCLIP_TOKEN") {
        let trimmed = env_tok.trim();
        if is_safe_token(trimmed) {
            return Some(trimmed.to_string());
        }
    }
    let env_file = env::var("PAPERCLIP_TOKEN_FILE").unwrap_or_default();
    let tf = if !env_file.trim().is_empty() {
        env_file.trim()
    } else {
        cfg.token_file.trim()
    };
    if !tf.is_empty() {
        let path = if let Some(rest) = tf.strip_prefix("~/") {
            let home = env::var("USERPROFILE")
                .or_else(|_| env::var("HOME"))
                .unwrap_or_default();
            PathBuf::from(home).join(rest)
        } else {
            PathBuf::from(tf)
        };
        if let Ok(content) = fs::read_to_string(&path) {
            let trimmed = content.trim();
            if is_safe_token(trimmed) {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn get_paperclip_json(
    base_url: &str,
    path: &str,
    timeout: Duration,
    bearer_token: Option<&str>,
) -> Result<Value, String> {
    if !is_allowed_paperclip_path(path) {
        return Err(format!("路径不在只读白名单内: {}", path));
    }
    let full_url = format!("{}{}", base_url, path);
    let body = http_get_json_body_with_auth(&full_url, timeout, bearer_token)?;
    if body.trim().is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    serde_json::from_str::<Value>(&body).map_err(|e| e.to_string())
}

fn pick_role_layout(role: &str, title: &str) -> (DepartmentId, RoomId, &'static str) {
    let combo = format!("{} {}", role, title).to_lowercase();
    if [
        "ceo",
        "chief",
        "founder",
        "director",
        "orchestrator",
        "manager",
        "lead",
    ]
    .iter()
    .any(|k| combo.contains(k))
    {
        return (DepartmentId::Executive, RoomId::MainHall, "CEO");
    }
    if ["game", "unity", "godot", "3d", "level", "shader", "audio"]
        .iter()
        .any(|k| combo.contains(k))
    {
        return (DepartmentId::GameStudio, RoomId::GameStudio, "GAME");
    }
    if ["qa", "test", "review", "audit", "security"]
        .iter()
        .any(|k| combo.contains(k))
    {
        return (DepartmentId::CoreOps, RoomId::MainHall, "QA");
    }
    if ["design", "ui", "ux", "art", "visual"]
        .iter()
        .any(|k| combo.contains(k))
    {
        return (DepartmentId::CoreOps, RoomId::MainHall, "UI");
    }
    if ["retro", "curator", "docs", "writer", "analyst", "research"]
        .iter()
        .any(|k| combo.contains(k))
    {
        return (DepartmentId::Curator, RoomId::MainHall, "DOC");
    }
    (DepartmentId::CoreOps, RoomId::MainHall, "PC")
}

fn pick_company<'a>(companies: &'a [Value], desired: &str) -> Option<&'a Value> {
    let want = desired.trim().to_lowercase();
    if !want.is_empty() {
        for c in companies {
            let cid = c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            let prefix = c
                .get("issuePrefix")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            let name = c
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            if want == cid || want == prefix || want == name {
                return Some(c);
            }
        }
    }
    companies.first()
}

fn build_public_link(public_base: &str, prefix: &str, tail: &str) -> String {
    let base = public_base.trim_end_matches('/');
    let p = prefix.trim();
    let t = tail.trim_start_matches('/');
    if !p.is_empty() {
        format!("{}/{}/{}", base, p, t)
    } else {
        format!("{}/{}", base, t)
    }
}

fn is_active_agent_status(s: &str) -> bool {
    matches!(s, "running" | "working" | "busy" | "in_progress")
}

fn is_alert_agent_status(s: &str) -> bool {
    matches!(s, "error" | "failed" | "crashed" | "stuck")
}

fn is_active_run_status(s: &str) -> bool {
    matches!(s, "running" | "in_progress" | "queued" | "started")
}

fn is_alert_run_status(s: &str) -> bool {
    matches!(s, "failed" | "error" | "timed_out" | "crashed")
}

// [Paperclip 只读全量采样] 自动探测并映射员工状态、任务气泡、委派连线与只读待审/阻塞告警
pub fn collect_paperclip_readonly(
    cfg: &PaperclipConfig,
    now_ts: f64,
    health: &mut Vec<DataSourceHealth>,
) -> PaperclipCollectResult {
    let mut result = PaperclipCollectResult::default();
    let base_url = resolve_base_url(cfg);
    let public_url = if cfg.public_url.trim().is_empty() {
        base_url.clone()
    } else {
        cfg.public_url.trim().trim_end_matches('/').to_string()
    };
    let token = resolve_bearer_token(cfg);
    let probe_timeout = Duration::from_millis(cfg.timeout_ms.clamp(150, 600));
    let data_timeout = Duration::from_millis((cfg.timeout_ms.saturating_mul(2)).clamp(600, 2500));

    // 1. 快速健康探测
    if let Err(err) = get_paperclip_json(&base_url, "/api/health", probe_timeout, token.as_deref()) {
        health.push(DataSourceHealth {
            source_id: "paperclip".to_string(),
            label: "Paperclip 只读监测".to_string(),
            engine: EngineId::Paperclip,
            ok: false,
            record_count: 0,
            schema_hint: truncate_chars(&base_url, 48),
            note: format!("未检测到运行中实例 ({})", sanitize_text(&err, 42)),
        });
        return result;
    }

    // 2. 读取公司列表
    let companies_res = get_paperclip_json(&base_url, "/api/companies", data_timeout, token.as_deref())
        .or_else(|_| {
            get_paperclip_json(
                &base_url,
                "/api/companies?scope=accessible",
                data_timeout,
                token.as_deref(),
            )
        });
    let companies_vec: Vec<Value> = match &companies_res {
        Ok(Value::Array(arr)) => arr.iter().filter(|v| v.is_object()).cloned().collect(),
        _ => Vec::new(),
    };
    let Some(company) = pick_company(&companies_vec, &cfg.company_id) else {
        let note = match &companies_res {
            Ok(_) => "已连接但暂无可见公司".to_string(),
            Err(e) => format!("公司列表不可用: {}", sanitize_text(e, 42)),
        };
        health.push(DataSourceHealth {
            source_id: "paperclip".to_string(),
            label: "Paperclip 只读监测".to_string(),
            engine: EngineId::Paperclip,
            ok: companies_res.is_ok(),
            record_count: 0,
            schema_hint: truncate_chars(&base_url, 48),
            note,
        });
        return result;
    };

    let company_id = company
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if company_id.is_empty() || !company_id_re().is_match(&company_id) {
        return result;
    }
    let company_name = sanitize_text(
        company
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Paperclip 公司"),
        48,
    );
    let issue_prefix = company
        .get("issuePrefix")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    // 3. 只读拉取员工、活跃任务、心跳记录、待审批、成本汇总
    let agents_raw: Vec<Value> = get_paperclip_json(
        &base_url,
        &format!("/api/companies/{}/agents", company_id),
        data_timeout,
        token.as_deref(),
    )
    .ok()
    .and_then(|v| v.as_array().cloned())
    .unwrap_or_default();

    let issues_raw: Vec<Value> = get_paperclip_json(
        &base_url,
        &format!(
            "/api/companies/{}/issues?status=backlog,todo,in_progress,in_review,blocked&limit=500",
            company_id
        ),
        data_timeout,
        token.as_deref(),
    )
    .ok()
    .and_then(|v| v.as_array().cloned())
    .unwrap_or_default();

    let runs_raw: Vec<Value> = get_paperclip_json(
        &base_url,
        &format!("/api/companies/{}/heartbeat-runs?limit=60&summary=1", company_id),
        data_timeout,
        token.as_deref(),
    )
    .ok()
    .and_then(|v| v.as_array().cloned())
    .unwrap_or_default();

    let approvals_raw: Vec<Value> = get_paperclip_json(
        &base_url,
        &format!("/api/companies/{}/approvals?status=pending", company_id),
        data_timeout,
        token.as_deref(),
    )
    .ok()
    .and_then(|v| v.as_array().cloned())
    .unwrap_or_default();

    let costs_val = get_paperclip_json(
        &base_url,
        &format!("/api/companies/{}/costs/summary", company_id),
        data_timeout,
        token.as_deref(),
    )
    .ok();

    let mut latest_run_by_agent: HashMap<String, (&Value, f64)> = HashMap::new();
    for run in &runs_raw {
        let aid = run
            .get("agentId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if aid.is_empty() {
            continue;
        }
        let ts_str = run
            .get("finishedAt")
            .or_else(|| run.get("startedAt"))
            .or_else(|| run.get("createdAt"))
            .and_then(|v| v.as_str());
        let r_ts = parse_iso_timestamp(ts_str, now_ts);
        match latest_run_by_agent.get(aid) {
            Some((_, prev_ts)) if r_ts < *prev_ts => {}
            _ => {
                latest_run_by_agent.insert(aid.to_string(), (run, r_ts));
            }
        }
    }

    let mut issues_by_agent: HashMap<String, Vec<&Value>> = HashMap::new();
    let mut issue_by_id: HashMap<String, &Value> = HashMap::new();
    for iss in &issues_raw {
        if let Some(iid) = iss.get("id").and_then(|v| v.as_str()).map(|s| s.trim()) {
            if !iid.is_empty() {
                issue_by_id.insert(iid.to_string(), iss);
            }
        }
        if let Some(assignee) = iss
            .get("assigneeAgentId")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
        {
            if !assignee.is_empty() {
                issues_by_agent
                    .entry(assignee.to_string())
                    .or_default()
                    .push(iss);
            }
        }
    }

    let mut id_map: HashMap<String, String> = HashMap::new();
    for ag in &agents_raw {
        let raw_id = ag.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if !raw_id.is_empty() {
            let clean = id_clean_re().replace_all(raw_id, "-");
            id_map.insert(raw_id.to_string(), format!("pc-{}", clean));
        }
    }

    let mut active_count = 0usize;
    let mut recent_24h_count = 0usize;
    let total_spend_cents = costs_val
        .as_ref()
        .and_then(|v| v.get("spendCents").or_else(|| v.get("spentMonthlyCents")))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let total_budget_cents = costs_val
        .as_ref()
        .and_then(|v| v.get("budgetCents").or_else(|| v.get("budgetMonthlyCents")))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let mut summed_spend = 0i64;
    let mut summed_budget = 0i64;

    for ag in &agents_raw {
        let raw_id = ag.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let Some(mapped_id) = id_map.get(raw_id).cloned() else {
            continue;
        };
        let name = sanitize_text(
            ag.get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(raw_id),
            28,
        );
        let role = ag.get("role").and_then(|v| v.as_str()).unwrap_or("").trim();
        let title = ag.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let status_raw = ag
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("idle")
            .trim()
            .to_lowercase();
        let err_reason = sanitize_text(
            ag.get("errorReason").and_then(|v| v.as_str()).unwrap_or(""),
            44,
        );
        let url_key = ag
            .get("urlKey")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(raw_id)
            .trim();
        let spent_c = ag
            .get("spentMonthlyCents")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let budget_c = ag
            .get("budgetMonthlyCents")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        summed_spend += spent_c.max(0);
        summed_budget += budget_c.max(0);

        let ag_issues = issues_by_agent.get(raw_id);
        let blocked_iss = ag_issues.and_then(|list| {
            list.iter()
                .copied()
                .find(|i| i.get("status").and_then(|v| v.as_str()).unwrap_or("").eq_ignore_ascii_case("blocked"))
        });
        let in_prog_iss = ag_issues.and_then(|list| {
            list.iter().copied().find(|i| {
                i.get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .eq_ignore_ascii_case("in_progress")
            })
        });
        let any_open_iss = in_prog_iss
            .or(blocked_iss)
            .or_else(|| ag_issues.and_then(|list| list.first().copied()));

        let run_pair = latest_run_by_agent.get(raw_id);
        let run_status = run_pair
            .and_then(|(r, _)| r.get("status").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_lowercase();
        let run_ts = run_pair.map(|(_, ts)| *ts).unwrap_or_else(|| {
            parse_iso_timestamp(ag.get("updatedAt").and_then(|v| v.as_str()), now_ts - 3600.0)
        });
        let run_age = (now_ts - run_ts).max(0.0);
        let run_err = run_pair
            .and_then(|(r, _)| {
                r.get("error")
                    .or_else(|| r.get("errorCode"))
                    .and_then(|v| v.as_str())
            })
            .map(|s| sanitize_text(s, 42))
            .unwrap_or_default();

        let (work_state, bubble_text, evidence_kind, event_ts) = if is_alert_agent_status(&status_raw)
            || is_alert_run_status(&run_status)
            || blocked_iss.is_some()
        {
            if let Some(biss) = blocked_iss {
                let ident = biss
                    .get("identifier")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let btitle = sanitize_text(
                    biss.get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("任务阻塞"),
                    34,
                );
                (
                    WorkState::Alert,
                    format!("阻塞: {} {}", ident, btitle).trim().to_string(),
                    "paperclip:issue_blocked".to_string(),
                    now_ts,
                )
            } else {
                let detail = if !err_reason.is_empty() {
                    err_reason.as_str()
                } else if !run_err.is_empty() {
                    run_err.as_str()
                } else {
                    "需检查运行日志"
                };
                (
                    WorkState::Alert,
                    format!("异常: {}", detail),
                    "paperclip:run_failed".to_string(),
                    run_ts,
                )
            }
        } else if is_active_agent_status(&status_raw)
            || is_active_run_status(&run_status)
            || (in_prog_iss.is_some() && run_age <= 900.0)
        {
            active_count += 1;
            let bubble = if let Some(ip) = in_prog_iss {
                let ident = ip
                    .get("identifier")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let ititle = sanitize_text(
                    ip.get("title").and_then(|v| v.as_str()).unwrap_or("执行中"),
                    34,
                );
                format!("{} {}", ident, ititle).trim().to_string()
            } else {
                format!("{} 心跳执行中", company_name)
            };
            let ev_k = format!(
                "paperclip:run_{}",
                if !run_status.is_empty() {
                    run_status.as_str()
                } else {
                    status_raw.as_str()
                }
            );
            let ts_out = if is_active_agent_status(&status_raw) || is_active_run_status(&run_status) {
                now_ts
            } else {
                run_ts
            };
            (WorkState::Active, bubble, ev_k, ts_out)
        } else if run_pair.is_some() && run_age <= 86400.0 {
            let bubble = any_open_iss
                .and_then(|i| i.get("title").and_then(|v| v.as_str()))
                .map(|s| sanitize_text(s, 38))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Paperclip 近期运行".to_string());
            let ev_k = format!(
                "paperclip:run_{}",
                if run_status.is_empty() { "done" } else { run_status.as_str() }
            );
            (WorkState::Recent, bubble, ev_k, run_ts)
        } else {
            (
                WorkState::Idle,
                "Paperclip 待命中".to_string(),
                format!(
                    "paperclip:{}",
                    if status_raw.is_empty() { "idle" } else { status_raw.as_str() }
                ),
                run_ts,
            )
        };

        if matches!(work_state, WorkState::Active | WorkState::Recent | WorkState::Alert)
            && (now_ts - event_ts) <= 86400.0
        {
            recent_24h_count += 1;
        }

        let (dept, room, badge) = pick_role_layout(role, title);
        let mut role_parts: Vec<String> = Vec::new();
        if !title.is_empty() {
            role_parts.push(title.to_string());
        }
        if !role.is_empty() {
            role_parts.push(role.to_string());
        }
        if budget_c > 0 {
            role_parts.push(format!(
                "月预算 ${:.2}/${:.2}",
                (spent_c as f64) / 100.0,
                (budget_c as f64) / 100.0
            ));
        }
        let role_title = if role_parts.is_empty() {
            "Paperclip AI 员工".to_string()
        } else {
            sanitize_text(&role_parts.join(" · "), 96)
        };

        let cur_proj = sanitize_text(
            any_open_iss
                .and_then(|i| {
                    i.get("identifier")
                        .or_else(|| i.get("projectName"))
                        .and_then(|v| v.as_str())
                })
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&company_name),
            38,
        );
        let sess_title = sanitize_text(
            any_open_iss
                .and_then(|i| i.get("title").and_then(|v| v.as_str()))
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&bubble_text),
            58,
        );
        let agent_ext_url = build_public_link(&public_url, &issue_prefix, &format!("agents/{}", url_key));

        let reports_to = ag
            .get("reportsTo")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let spawn_from = if !reports_to.is_empty()
            && matches!(work_state, WorkState::Active | WorkState::Alert)
        {
            id_map.get(reports_to).cloned()
        } else {
            None
        };

        let ev = ExternalAgentEvent {
            agent_id: mapped_id.clone(),
            id: mapped_id.clone(),
            name: Some(name),
            role_title: Some(role_title),
            department: Some(dept),
            room: Some(room),
            line_badge: Some(badge.to_string()),
            sprite_id: Some(pick_sprite_for_id(&mapped_id, None)),
            engine: EngineId::Paperclip,
            work_state,
            bubble_text,
            current_project: cur_proj.clone(),
            model: "paperclip".to_string(),
            session_title: sess_title,
            tokens_used: 0,
            evidence_kind,
            updated_at: Some(iso_from_ts(event_ts)),
            ttl_seconds: 900,
            managed_projects: vec![company_name.clone()],
            hard_redlines: Vec::new(),
            spawn_from_agent_id: spawn_from.clone(),
            external_url: Some(agent_ext_url),
        };
        result.events.push((ev, event_ts));

        if let Some(from_id) = spawn_from {
            if from_id != mapped_id {
                result.links.push((
                    ExternalSpawnLink {
                        from_agent_id: from_id,
                        to_agent_id: mapped_id,
                        status: if work_state == WorkState::Active {
                            "running".to_string()
                        } else {
                            "alert".to_string()
                        },
                        engine: EngineId::Paperclip,
                        project_slug: cur_proj,
                        updated_at: Some(iso_from_ts(event_ts)),
                    },
                    event_ts,
                ));
            }
        }
    }

    // 父子任务跨员工委派连线
    let mut seen_links: HashSet<(String, String)> = result
        .links
        .iter()
        .map(|(l, _)| (l.from_agent_id.clone(), l.to_agent_id.clone()))
        .collect();
    for iss in &issues_raw {
        let pid = iss
            .get("parentId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let child_assignee = iss
            .get("assigneeAgentId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if pid.is_empty() || child_assignee.is_empty() {
            continue;
        }
        let Some(parent_iss) = issue_by_id.get(pid) else {
            continue;
        };
        let parent_assignee = parent_iss
            .get("assigneeAgentId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if parent_assignee.is_empty() || parent_assignee == child_assignee {
            continue;
        }
        if let (Some(from_id), Some(to_id)) = (id_map.get(parent_assignee), id_map.get(child_assignee)) {
            let key = (from_id.clone(), to_id.clone());
            if !seen_links.contains(&key) {
                seen_links.insert(key);
                result.links.push((
                    ExternalSpawnLink {
                        from_agent_id: from_id.clone(),
                        to_agent_id: to_id.clone(),
                        status: iss
                            .get("status")
                            .and_then(|v| v.as_str())
                            .unwrap_or("in_progress")
                            .to_string(),
                        engine: EngineId::Paperclip,
                        project_slug: sanitize_text(
                            iss.get("identifier")
                                .and_then(|v| v.as_str())
                                .unwrap_or(&company_name),
                            36,
                        ),
                        updated_at: Some(iso_from_ts(now_ts)),
                    },
                    now_ts,
                ));
            }
        }
    }

    // 老板待决策台只读提醒（待审批 + 被阻塞任务；仅展示与外链跳回 Paperclip）
    let approvals_url = build_public_link(&public_url, &issue_prefix, "approvals");
    for ap in approvals_raw.iter().take(8) {
        let ap_id = ap.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if ap_id.is_empty() {
            continue;
        }
        let ap_type = sanitize_text(
            ap.get("type").and_then(|v| v.as_str()).unwrap_or("approval"),
            32,
        );
        let payload_summary = ap
            .get("payload")
            .and_then(|p| {
                p.get("name")
                    .or_else(|| p.get("plan"))
                    .or_else(|| p.get("title"))
                    .and_then(|v| v.as_str())
            })
            .unwrap_or("请在 Paperclip 原页面审阅");
        result.boss_alerts.push(BossInboxAlertItem {
            id: format!("pc:approval:{}", ap_id),
            kind: InboxAlertKind::PaperclipApproval,
            title: format!("[Paperclip 待审批] {}", ap_type),
            detail: format!("{} · {}", company_name, sanitize_text(payload_summary, 72)),
            severity: AlertSeverity::High,
            doc_id: None,
            external_url: Some(approvals_url.clone()),
        });
    }

    for iss in &issues_raw {
        if !iss
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .eq_ignore_ascii_case("blocked")
        {
            continue;
        }
        let iid = iss.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let ident = iss
            .get("identifier")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| if iid.len() >= 8 { &iid[..8] } else { iid })
            .trim();
        let ititle = sanitize_text(
            iss.get("title").and_then(|v| v.as_str()).unwrap_or("任务阻塞"),
            56,
        );
        let iss_url = build_public_link(&public_url, &issue_prefix, &format!("issues/{}", ident));
        result.boss_alerts.push(BossInboxAlertItem {
            id: format!(
                "pc:blocked:{}",
                if !iid.is_empty() { iid } else { ident }
            ),
            kind: InboxAlertKind::PaperclipBlocked,
            title: format!("[Paperclip 任务阻塞] {} · {}", ident, ititle),
            detail: format!("{} · 需返回 Paperclip 解除阻塞（OPC 仅只读监测）", company_name),
            severity: AlertSeverity::High,
            doc_id: None,
            external_url: Some(iss_url),
        });
        if result.boss_alerts.len() >= 16 {
            break;
        }
    }

    let spend_final = if total_spend_cents > 0 {
        total_spend_cents
    } else {
        summed_spend
    };
    let budget_final = if total_budget_cents > 0 {
        total_budget_cents
    } else {
        summed_budget
    };
    let budget_note = if budget_final > 0 {
        format!(
            " · 月耗 ${:.2}/${:.2}",
            (spend_final as f64) / 100.0,
            (budget_final as f64) / 100.0
        )
    } else if spend_final > 0 {
        format!(" · 月耗 ${:.2}", (spend_final as f64) / 100.0)
    } else {
        String::new()
    };

    result.meta = PaperclipRuntimeMeta {
        connected: true,
        public_url,
        company_id,
        company_name: company_name.clone(),
        spend_cents: spend_final,
        budget_cents: budget_final,
    };
    result.engine_metrics = Some(EngineMetrics {
        engine: EngineId::Paperclip,
        label: format!("Paperclip · {}", company_name),
        total_sessions: agents_raw.len(),
        active_5m: active_count,
        active_24h: recent_24h_count,
        tokens_24h: 0,
        skill_count: 0,
        mcp_count: 0,
        available: true,
        note: format!(
            "只读同步 {} 员工 · {} 待审{}",
            agents_raw.len(),
            approvals_raw.len(),
            budget_note
        ),
    });
    health.push(DataSourceHealth {
        source_id: "paperclip".to_string(),
        label: "Paperclip 只读监测".to_string(),
        engine: EngineId::Paperclip,
        ok: true,
        record_count: agents_raw.len(),
        schema_hint: format!("{} ({})", truncate_chars(&base_url, 36), company_name),
        note: format!(
            "已只读同步 {} 员工 · {} 活跃任务 · {} 待审批",
            agents_raw.len(),
            issues_raw.len(),
            approvals_raw.len()
        ),
    });

    result
}
