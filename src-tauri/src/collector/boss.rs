// [空置老板位待决策台采集器] 严格只读汇总 5 类老板专属决策与战略风控信号

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

use chrono::Local;
use regex::Regex;
use serde_json::Value;

use crate::collector::{truncate_chars, CompanyDataCollector};
use crate::models::{
    AlertSeverity, ApprovalState, BossDecisionDesk, BossFreezeEventItem, BossInboxAlertItem,
    BossP0ActionItem, BossProposalItem, BossRetroDigestItem, BossRetroDomain, DocBudgetItem,
    EngineSessionItem, FocusBalance, InboxAlertKind, ProjectSpecItem, ProjectZone, RetroDigestStatus,
    RetroDomain, RetroLogItem,
};

fn proposal_h2_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^##\s+提案").expect("valid proposal h2 regex"))
}

fn approval_state_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"审批状态[：:\*\s`]+([^\n]+)").expect("valid approval regex"))
}

fn date_prefix_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(\d{4}-\d{2}-\d{2})").expect("valid date prefix regex"))
}

fn list_md_files_desc(dir: &PathBuf) -> Vec<PathBuf> {
    if !dir.is_dir() {
        return Vec::new();
    }
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("md"))
                    .unwrap_or(false)
        })
        .collect();
    files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    files
}

#[allow(clippy::too_many_arguments)]
pub fn collect_boss_decisions(
    collector: &mut CompanyDataCollector,
    all_sessions: &[EngineSessionItem],
    projects: &[ProjectSpecItem],
    doc_budgets: &[DocBudgetItem],
    retros: &[RetroLogItem],
    focus_24h: &FocusBalance,
    focus_7d: &FocusBalance,
    known_slugs: &HashSet<String>,
) -> BossDecisionDesk {
    let today_str = Local::now().format("%Y-%m-%d").to_string();
    let mut pending_count = 0usize;

    // 1. 游戏团队经验提案箱 (_shared/game-studio/lessons-inbox/*.md)
    let mut proposals: Vec<BossProposalItem> = Vec::new();
    let gs_inbox = collector.game_studio_root.join("lessons-inbox");
    for md in list_md_files_desc(&gs_inbox) {
        let file_name = md
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if file_name.eq_ignore_ascii_case("readme.md") {
            continue;
        }
        let stem = md
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let doc_id = collector
            .register_doc(
                &format!("boss:proposal:{}", stem),
                &format!("游戏经验提案 · {}", stem),
                &md,
            )
            .unwrap_or_default();
        let text = fs::read(&md)
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_default();

        let first_h1 = text
            .lines()
            .find(|l| l.starts_with("# "))
            .map(|l| l.trim_start_matches(['#', ' ']).trim().to_string())
            .unwrap_or_else(|| stem.clone());

        let prop_cnt = proposal_h2_regex().find_iter(&text).count();
        let state_line = approval_state_regex()
            .captures(&text)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim().to_string())
            .unwrap_or_default();
        let state_upper = state_line.to_uppercase();
        let is_approved = ["APPROVED", "MERGED", "已批准", "已合入", "已闭环"]
            .iter()
            .any(|k| state_upper.contains(k));
        let approval_state = if is_approved {
            ApprovalState::Approved
        } else {
            pending_count += 1;
            ApprovalState::Pending
        };

        let date_label = date_prefix_regex()
            .captures(&stem)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| today_str.clone());

        let approval_note = if state_line.is_empty() {
            "待老板拍板是否合入对应经验库".to_string()
        } else {
            truncate_chars(&state_line, 90)
        };

        proposals.push(BossProposalItem {
            id: format!("prop:{}", stem),
            title: truncate_chars(&first_h1, 68),
            file_name,
            approval_state,
            approval_note,
            proposal_count: prop_cnt,
            date_label,
            doc_id,
        });
    }

    // 2. Agent OS 收件箱 (_agent-os/inbox/*.md 排除 README.md) + 12KB 文档预算告警
    let mut inbox_alerts: Vec<BossInboxAlertItem> = Vec::new();
    let ao_inbox = collector.agent_os_root.join("inbox");
    for md in list_md_files_desc(&ao_inbox) {
        let file_name = md
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if file_name.eq_ignore_ascii_case("readme.md") {
            continue;
        }
        let stem = md
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let doc_id = collector.register_doc(
            &format!("boss:inbox:{}", stem),
            &format!("Agent OS 待核准 · {}", file_name),
            &md,
        );
        let size_bytes = fs::metadata(&md).map(|m| m.len()).unwrap_or(0);
        pending_count += 1;
        inbox_alerts.push(BossInboxAlertItem {
            id: format!("inbox:{}", stem),
            kind: InboxAlertKind::InboxFile,
            title: format!("待压缩/核准提案：{}", file_name),
            detail: format!("文件体积 {} B，位于 _agent-os/inbox/", size_bytes),
            severity: AlertSeverity::High,
            doc_id,
            external_url: None,
        });
    }

    for db in doc_budgets {
        let ratio = (db.bytes_actual as f64) / (db.bytes_limit.max(1) as f64);
        if !db.passed {
            pending_count += 1;
            inbox_alerts.push(BossInboxAlertItem {
                id: format!("budget:{}", db.category),
                kind: InboxAlertKind::BudgetExceeded,
                title: format!("超预算阻断：{}", db.label),
                detail: format!(
                    "{:.1} KB / {:.0} KB（超过上限，需压缩淘汰）",
                    (db.bytes_actual as f64) / 1024.0,
                    (db.bytes_limit as f64) / 1024.0
                ),
                severity: AlertSeverity::High,
                doc_id: db.doc_id.clone(),
                external_url: None,
            });
        } else if ratio >= 0.8 {
            inbox_alerts.push(BossInboxAlertItem {
                id: format!("budget:{}", db.category),
                kind: InboxAlertKind::BudgetWarning,
                title: format!("逼近预算预警：{}", db.label),
                detail: format!(
                    "{:.1} KB / {:.0} KB（占用 {}%）",
                    (db.bytes_actual as f64) / 1024.0,
                    (db.bytes_limit as f64) / 1024.0,
                    (ratio * 100.0) as i64
                ),
                severity: AlertSeverity::Medium,
                doc_id: db.doc_id.clone(),
                external_url: None,
            });
        }
    }

    // 3. 冻结红线触碰 & 未登记新坑检测
    let mut freeze_alerts: Vec<BossFreezeEventItem> = Vec::new();
    for proj in projects {
        if proj.zone != ProjectZone::Frozen {
            continue;
        }
        let slug_l = proj.slug.to_lowercase();
        let touched: Vec<&EngineSessionItem> = all_sessions
            .iter()
            .filter(|s| s.project_slug.to_lowercase() == slug_l)
            .collect();
        let needs_override = !touched.is_empty();
        if needs_override {
            pending_count += 1;
        }
        freeze_alerts.push(BossFreezeEventItem {
            slug: proj.slug.clone(),
            reason: proj.focus_or_reason.clone(),
            touched_sessions_7d: touched.len(),
            latest_touched_at: touched.first().map(|s| s.updated_at.clone()),
            needs_override,
            spec_doc_id: proj.spec_doc_id.clone(),
        });
    }
    freeze_alerts.sort_by(|a, b| {
        b.touched_sessions_7d
            .cmp(&a.touched_sessions_7d)
            .then_with(|| a.slug.cmp(&b.slug))
    });

    let mut ignore_slugs: HashSet<String> = known_slugs.clone();
    for extra in ["global", "scratch", "vibespace", "users"] {
        ignore_slugs.insert(extra.to_string());
    }
    if let Some(home_name) = collector
        .home_dir
        .file_name()
        .map(|n| n.to_string_lossy().trim().to_lowercase())
        .filter(|s| !s.is_empty())
    {
        ignore_slugs.insert(home_name);
    }
    let mut unregistered_set: HashSet<String> = HashSet::new();
    for s in all_sessions {
        let sl = s.project_slug.to_lowercase();
        if !sl.is_empty() && !ignore_slugs.contains(&sl) && !sl.starts_with("2026-") {
            unregistered_set.insert(s.project_slug.clone());
        }
    }
    let mut unregistered_list: Vec<String> = unregistered_set.into_iter().collect();
    unregistered_list.sort();
    if !unregistered_list.is_empty() {
        pending_count += 1;
    }

    // 4. 精力偏航诊断（P0 主线交付 vs 元工作占比）
    let focus_drift = focus_24h.meta_share_pct >= 30.0 || focus_7d.meta_share_pct >= 30.0;
    let focus_diag = if focus_drift {
        pending_count += 1;
        format!(
            "偏航提醒：近 24h 元工作占比 {}%（近 7 天 {}%），建议立刻收敛工具与看板折腾，把算力回收到核心 P0 主线交付。",
            focus_24h.meta_share_pct, focus_7d.meta_share_pct
        )
    } else {
        format!(
            "节奏健康：近 24h P0 主线与游戏交付占比 {}%（元工作 {}%），近 7 天交付占比 {}%，请继续保持主线优先。",
            focus_24h.p0_share_pct, focus_24h.meta_share_pct, focus_7d.p0_share_pct
        )
    };

    // 5. 双轨每日复盘与 P0 项目待拍板重点
    let ao_latest = retros.iter().find(|r| r.domain == RetroDomain::AgentOs);
    let gs_latest = retros.iter().find(|r| r.domain == RetroDomain::GameStudio);

    let curator_state_path = collector.agent_os_root.join("curator").join("state.json");
    let mut ao_note = "今日 22:00 首次增量复盘待跑（已就绪零点水位）".to_string();
    if let Ok(bytes) = fs::read(&curator_state_path) {
        if let Ok(st) = serde_json::from_slice::<Value>(&bytes) {
            let wm = st
                .get("last_watermark")
                .and_then(|v| v.as_str())
                .unwrap_or("未记");
            let total_props = st
                .get("total_proposals_created")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            ao_note = format!("上次水位 {} · 已建提案 {} 条", wm, total_props);
        }
    }

    let ao_doc_id = match ao_latest {
        Some(r) => Some(r.doc_id.clone()),
        None => collector.register_doc(
            "doc:curator-state",
            "复盘官水位 state.json",
            &curator_state_path,
        ),
    };

    let retro_digests = vec![
        BossRetroDigestItem {
            domain: BossRetroDomain::AgentOs,
            title: "22:00 非游戏总控复盘 (retro-curator)".to_string(),
            schedule_label: "每日 22:00".to_string(),
            latest_date: ao_latest
                .map(|r| r.date_label.clone())
                .unwrap_or_else(|| "待首跑".to_string()),
            status: if ao_latest.map(|r| r.date_label == today_str).unwrap_or(false) {
                RetroDigestStatus::Fresh
            } else {
                RetroDigestStatus::PendingToday
            },
            summary: ao_latest
                .map(|r| r.summary.clone())
                .unwrap_or(ao_note),
            doc_id: ao_doc_id,
        },
        BossRetroDigestItem {
            domain: BossRetroDomain::GameStudio,
            title: "22:30 游戏研发团队复盘 (Game Curator)".to_string(),
            schedule_label: "每日 22:30".to_string(),
            latest_date: gs_latest
                .map(|r| r.date_label.clone())
                .unwrap_or_else(|| "待首跑".to_string()),
            status: if gs_latest.map(|r| r.date_label == today_str).unwrap_or(false) {
                RetroDigestStatus::Fresh
            } else {
                RetroDigestStatus::PendingToday
            },
            summary: gs_latest
                .map(|r| r.summary.clone())
                .unwrap_or_else(|| "暂无游戏团队复盘日报".to_string()),
            doc_id: gs_latest.map(|r| r.doc_id.clone()),
        },
    ];

    let mut p0_items: Vec<BossP0ActionItem> = Vec::new();
    for proj in projects {
        if proj.zone == ProjectZone::Frozen {
            continue;
        }
        if proj.priority.starts_with("P0") {
            p0_items.push(BossP0ActionItem {
                slug: proj.slug.clone(),
                priority: proj.priority.clone(),
                owner_agent_id: proj.owner_agent_id.clone(),
                focus: proj.focus_or_reason.clone(),
                sessions_24h: proj.sessions_24h,
                tokens_24h: proj.tokens_24h,
                spec_doc_id: proj.spec_doc_id.clone(),
            });
        }
    }

    BossDecisionDesk {
        pending_count,
        has_urgent: pending_count > 0,
        proposals,
        inbox_and_budgets: inbox_alerts,
        freeze_alerts,
        unregistered_projects_7d: unregistered_list,
        focus_diagnosis: focus_diag,
        focus_drift_warning: focus_drift,
        retro_digests,
        p0_focus_items: p0_items,
    }
}
