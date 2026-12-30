// [内存 TTL 缓存 + 后台增量推流 + 原生老板气泡通知（去重防刷屏）]

use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::models::{ApprovalState, CompanySnapshot, InboxAlertKind, WorkState};
use crate::prefs::WindowMode;
use crate::AppState;

pub struct SnapshotCache {
    pub last_collected_at: Option<Instant>,
    pub snapshot: Option<CompanySnapshot>,
    pub content_hash: String,
}

impl Default for SnapshotCache {
    fn default() -> Self {
        Self {
            last_collected_at: None,
            snapshot: None,
            content_hash: String::new(),
        }
    }
}

#[derive(Default)]
pub struct AlertBaseline {
    pub initialized: bool,
    pub seen_urgent_keys: HashSet<String>,
    pub seen_alert_agents: HashSet<String>,
    pub last_notify_at: Option<Instant>,
}

// 计算业务内容稳定指纹（忽略 generatedAt / collectorMs 抖动，仅数据真实变化时推送前端）
fn compute_business_hash(snap: &CompanySnapshot) -> String {
    let mut clone = snap.clone();
    clone.generated_at.clear();
    clone.collector_ms = 0;
    let payload = serde_json::to_vec(&clone).unwrap_or_default();
    let digest = Sha256::digest(&payload);
    format!("{:x}", digest)
}

// 提取全部紧急待决策条目唯一键，用于检测增量新增并去重防刷屏
fn extract_urgent_keys(snap: &CompanySnapshot) -> Vec<(String, String)> {
    let mut keys: Vec<(String, String)> = Vec::new();
    for p in &snap.boss_decisions.proposals {
        if p.approval_state == ApprovalState::Pending {
            keys.push((format!("prop:{}", p.id), format!("待批提案: {}", p.title)));
        }
    }
    for alert in &snap.boss_decisions.inbox_and_budgets {
        if matches!(
            alert.kind,
            InboxAlertKind::InboxFile | InboxAlertKind::BudgetExceeded
        ) {
            keys.push((format!("inbox:{}", alert.id), alert.title.clone()));
        }
    }
    for frz in &snap.boss_decisions.freeze_alerts {
        if frz.needs_override {
            keys.push((
                format!("freeze:{}", frz.slug),
                format!("冻结目录触碰: {}", frz.slug),
            ));
        }
    }
    for slug in &snap.boss_decisions.unregistered_projects_7d {
        keys.push((
            format!("unreg:{}", slug),
            format!("发现未登记新项目目录: {}", slug),
        ));
    }
    if snap.boss_decisions.focus_drift_warning {
        keys.push((
            "focus_drift".to_string(),
            "近 24h/7d 元工作占比超 30% 偏航提醒".to_string(),
        ));
    }
    keys
}

pub fn get_or_refresh_snapshot(state: &AppState, force: bool) -> CompanySnapshot {
    let mode = state
        .prefs
        .lock()
        .map(|p| p.mode)
        .unwrap_or(WindowMode::Widget);
    let ttl = match mode {
        WindowMode::Dashboard => Duration::from_millis(2500),
        WindowMode::Wallpaper => Duration::from_millis(3000),
        WindowMode::Widget => Duration::from_millis(4500),
    };

    if !force {
        if let Ok(cache) = state.cache.lock() {
            if let (Some(ts), Some(snap)) = (cache.last_collected_at, cache.snapshot.as_ref()) {
                if ts.elapsed() < ttl {
                    return snap.clone();
                }
            }
        }
    }

    let snap = {
        let mut collector = state.collector.lock().expect("collector lock");
        collector.collect()
    };
    let hash = compute_business_hash(&snap);
    if let Ok(mut cache) = state.cache.lock() {
        cache.last_collected_at = Some(Instant::now());
        cache.snapshot = Some(snap.clone());
        cache.content_hash = hash;
    }
    snap
}

fn check_and_notify_boss(app: &AppHandle, state: &AppState, snap: &CompanySnapshot) {
    let urgent_items = extract_urgent_keys(snap);
    let current_urgent_set: HashSet<String> =
        urgent_items.iter().map(|(k, _)| k.clone()).collect();
    let current_alert_agents: Vec<(String, String)> = snap
        .agents
        .iter()
        .filter(|a| a.work_state == WorkState::Alert)
        .map(|a| (a.id.clone(), a.name.clone()))
        .collect();
    let current_alert_set: HashSet<String> = current_alert_agents
        .iter()
        .map(|(id, _)| id.clone())
        .collect();

    let mut notify_payload: Option<(String, String, Option<String>)> = None;

    if let Ok(mut base) = state.alert_baseline.lock() {
        if !base.initialized {
            base.initialized = true;
            base.seen_urgent_keys = current_urgent_set;
            base.seen_alert_agents = current_alert_set;
            return;
        }

        let new_urgents: Vec<&String> = urgent_items
            .iter()
            .filter(|(k, _)| !base.seen_urgent_keys.contains(k))
            .map(|(_, label)| label)
            .collect();
        let new_alerts: Vec<&(String, String)> = current_alert_agents
            .iter()
            .filter(|(id, _)| !base.seen_alert_agents.contains(id))
            .collect();

        // 更新基线集合（移除已消解条目，保留当前仍活跃条目，避免重复提醒同一事件）
        base.seen_urgent_keys = current_urgent_set;
        base.seen_alert_agents = current_alert_set;

        // 冷却 30 秒防刷屏
        let in_cooldown = base
            .last_notify_at
            .map(|t| t.elapsed() < Duration::from_secs(30))
            .unwrap_or(false);
        if in_cooldown || (new_urgents.is_empty() && new_alerts.is_empty()) {
            return;
        }

        base.last_notify_at = Some(Instant::now());
        if !new_urgents.is_empty() {
            let body = if new_urgents.len() == 1 {
                new_urgents[0].clone()
            } else {
                format!(
                    "{} 等 {} 项新增老板待决策项",
                    new_urgents[0],
                    new_urgents.len()
                )
            };
            notify_payload = Some((
                "OPC 项目 · 老板待决策提醒".to_string(),
                body,
                Some("boss".to_string()),
            ));
        } else if let Some((aid, aname)) = new_alerts.first() {
            notify_payload = Some((
                "OPC 项目 · 员工预算告警".to_string(),
                format!("【{}】触发 12KB 文档预算或异常告警，请展开指挥台查看", aname),
                Some(format!("employee:{}", aid)),
            ));
        }
    }

    if let Some((title, body, nav_target)) = notify_payload {
        if let Ok(mut pending) = state.pending_nav_target.lock() {
            *pending = nav_target;
        }
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

// [后台定时增量采集推流器] 指挥台 2.5s / 挂件 4.5s / 最小化 10s，仅在数据变化时推送前端
pub fn start_snapshot_poller(app: AppHandle, state: Arc<AppState>) {
    thread::spawn(move || {
        // 冷启动先完成首帧快照与基线建立
        let initial = get_or_refresh_snapshot(&state, true);
        check_and_notify_boss(&app, &state, &initial);
        let _ = app.emit("hq-snapshot", &initial);

        loop {
            if state.quitting.load(Ordering::SeqCst) {
                break;
            }

            let mode = state
                .prefs
                .lock()
                .map(|p| p.mode)
                .unwrap_or(WindowMode::Widget);
            let is_minimized = app
                .get_webview_window("main")
                .and_then(|w| w.is_minimized().ok())
                .unwrap_or(false);

            let interval = if is_minimized {
                Duration::from_secs(10)
            } else {
                match mode {
                    WindowMode::Dashboard => Duration::from_millis(2500),
                    WindowMode::Wallpaper => Duration::from_millis(3000),
                    WindowMode::Widget => Duration::from_millis(4500),
                }
            };
            thread::sleep(interval);

            if state.quitting.load(Ordering::SeqCst) {
                break;
            }

            let prev_hash = state
                .cache
                .lock()
                .map(|c| c.content_hash.clone())
                .unwrap_or_default();

            let snap = {
                let mut collector = state.collector.lock().expect("collector lock");
                collector.collect()
            };
            let next_hash = compute_business_hash(&snap);

            if let Ok(mut cache) = state.cache.lock() {
                cache.last_collected_at = Some(Instant::now());
                cache.snapshot = Some(snap.clone());
                cache.content_hash = next_hash.clone();
            }

            check_and_notify_boss(&app, &state, &snap);

            if next_hash != prev_hash {
                let _ = app.emit("hq-snapshot", &snap);
            }
        }
    });
}
