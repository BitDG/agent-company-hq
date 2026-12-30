// [Codex 只读采集器] 只读打开 ~/.codex/state_5.sqlite（静态链接 SQLite），绝不加写锁或修改 WAL

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::Duration;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;

use crate::collector::{
    attribute_session_with_roster, classify_category, infer_project_slug, iso_from_ts, round1,
    sanitize_short_title, strip_win_prefix, truncate_chars,
};
use crate::models::{
    CustomAgentConfig, DataSourceHealth, EngineId, EngineMetrics, EngineSessionItem, SpawnLinkItem,
    WorkState,
};

const CODEX_RUNNING_WINDOW_SECONDS: f64 = 90.0;
const CODEX_ROLLOUT_CHECK_WINDOW_SECONDS: f64 = 180.0;

// [Codex 回合终态探测] 仅读取 rollout 末尾 24KB，识别 task_complete / turn_aborted
pub fn is_codex_rollout_completed(rollout_path: &str) -> bool {
    let cleaned = strip_win_prefix(rollout_path);
    if cleaned.is_empty() {
        return false;
    }
    let p = Path::new(&cleaned);
    if !p.is_file() {
        return false;
    }
    let Ok(mut fh) = File::open(p) else {
        return false;
    };
    let size = fh.metadata().map(|m| m.len()).unwrap_or(0);
    let start = size.saturating_sub(24576);
    if fh.seek(SeekFrom::Start(start)).is_err() {
        return false;
    }
    let mut buf = Vec::new();
    if fh.read_to_end(&mut buf).is_err() {
        return false;
    }
    let tail_text = String::from_utf8_lossy(&buf);
    let lines: Vec<&str> = tail_text
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with('{'))
        .collect();
    for line in lines.iter().rev().take(8) {
        let Ok(Value::Object(map)) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let top_type = map.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let sub_type = map
            .get("payload")
            .and_then(|v| v.as_object())
            .and_then(|p| p.get("type"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if matches!(sub_type, "task_complete" | "turn_aborted")
            || matches!(top_type, "task_complete" | "turn_aborted")
        {
            return true;
        }
        if matches!(
            sub_type,
            "user_message" | "agent_reasoning" | "function_call" | "custom_tool_call"
        ) {
            return false;
        }
    }
    false
}

fn value_as_f64(val: ValueRef<'_>) -> f64 {
    match val {
        ValueRef::Integer(i) => i as f64,
        ValueRef::Real(f) => f,
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).trim().parse::<f64>().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn value_as_i64(val: ValueRef<'_>) -> i64 {
    match val {
        ValueRef::Integer(i) => i,
        ValueRef::Real(f) => f as i64,
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn value_as_string(val: ValueRef<'_>) -> String {
    match val {
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => f.to_string(),
        _ => String::new(),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn collect_codex_sessions(
    home_dir: &Path,
    now_ts: f64,
    slug_to_owner: &HashMap<String, String>,
    known_slugs: &HashSet<String>,
    game_slugs: &HashSet<String>,
    p0_slugs: &HashSet<String>,
    custom_roster: &[CustomAgentConfig],
    health: &mut Vec<DataSourceHealth>,
) -> (Vec<EngineSessionItem>, Vec<SpawnLinkItem>, EngineMetrics) {
    let db_path = home_dir.join(".codex").join("state_5.sqlite");
    let mut metrics = EngineMetrics {
        engine: EngineId::Codex,
        label: "Codex CLI / Desktop".to_string(),
        total_sessions: 0,
        active_5m: 0,
        active_24h: 0,
        tokens_24h: 0,
        skill_count: 0,
        mcp_count: 0,
        available: false,
        note: String::new(),
    };

    if !db_path.is_file() {
        health.push(DataSourceHealth {
            source_id: "codex_sqlite".to_string(),
            label: "Codex state_5.sqlite".to_string(),
            engine: EngineId::Codex,
            ok: false,
            record_count: 0,
            schema_hint: String::new(),
            note: "未找到 ~/.codex/state_5.sqlite".to_string(),
        });
        return (Vec::new(), Vec::new(), metrics);
    }

    match query_codex_db(
        &db_path,
        now_ts,
        slug_to_owner,
        known_slugs,
        game_slugs,
        p0_slugs,
        custom_roster,
    ) {
        Ok((sessions, links, col_count, total_cnt, active_5m, active_24h, tokens_24h)) => {
            metrics = EngineMetrics {
                engine: EngineId::Codex,
                label: "Codex 引擎".to_string(),
                total_sessions: total_cnt,
                active_5m,
                active_24h,
                tokens_24h,
                skill_count: 0,
                mcp_count: 0,
                available: true,
                note: "只读 state_5.sqlite（90s+终态核验）".to_string(),
            };
            health.push(DataSourceHealth {
                source_id: "codex_sqlite".to_string(),
                label: "Codex state_5.sqlite".to_string(),
                engine: EngineId::Codex,
                ok: true,
                record_count: total_cnt,
                schema_hint: format!("threads({} cols)", col_count),
                note: format!("24h 活跃 {} 条", active_24h),
            });
            (sessions, links, metrics)
        }
        Err(err) => {
            health.push(DataSourceHealth {
                source_id: "codex_sqlite".to_string(),
                label: "Codex state_5.sqlite".to_string(),
                engine: EngineId::Codex,
                ok: false,
                record_count: 0,
                schema_hint: String::new(),
                note: format!("降级跳过: {}", err),
            });
            (Vec::new(), Vec::new(), metrics)
        }
    }
}

#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn query_codex_db(
    db_path: &Path,
    now_ts: f64,
    slug_to_owner: &HashMap<String, String>,
    known_slugs: &HashSet<String>,
    game_slugs: &HashSet<String>,
    p0_slugs: &HashSet<String>,
    custom_roster: &[CustomAgentConfig],
) -> Result<(Vec<EngineSessionItem>, Vec<SpawnLinkItem>, usize, usize, usize, usize, i64), String> {
    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| e.to_string())?;
    let _ = conn.busy_timeout(Duration::from_secs(2));

    let mut cols: HashSet<String> = HashSet::new();
    {
        let mut stmt = conn
            .prepare("PRAGMA table_info('threads')")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let name: String = row.get(1).unwrap_or_default();
            cols.insert(name);
        }
    }

    for req in ["id", "title", "cwd", "updated_at"] {
        if !cols.contains(req) {
            return Err(format!("threads 表缺少必要列: {}", req));
        }
    }

    let total_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM threads", [], |row| row.get(0))
        .unwrap_or(0);
    let cutoff_7d = (now_ts - 7.0 * 86400.0) as i64;
    let cutoff_24h = (now_ts - 86400.0) as i64;

    let active_24h: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM threads WHERE updated_at >= ?1",
            [cutoff_24h],
            |row| row.get(0),
        )
        .unwrap_or(0);
    let tokens_24h: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(tokens_used), 0) FROM threads WHERE updated_at >= ?1",
            [cutoff_24h],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let mut spawn_counts: HashMap<String, usize> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT parent_thread_id, COUNT(*) FROM thread_spawn_edges GROUP BY parent_thread_id",
    ) {
        if let Ok(mut rows) = stmt.query([]) {
            while let Ok(Some(row)) = rows.next() {
                let parent_id = row
                    .get_ref(0)
                    .map(value_as_string)
                    .unwrap_or_default();
                let cnt = row.get::<_, i64>(1).unwrap_or(0).max(0) as usize;
                spawn_counts.insert(parent_id, cnt);
            }
        }
    }

    let mut sessions: Vec<EngineSessionItem> = Vec::new();
    let mut session_agent_map: HashMap<String, String> = HashMap::new();
    let mut session_slug_map: HashMap<String, String> = HashMap::new();
    let mut active_running_cnt: usize = 0;

    let rollout_expr = if cols.contains("rollout_path") {
        "COALESCE(rollout_path, '')"
    } else {
        "''"
    };
    let query_sql = format!(
        "SELECT id, title, cwd, COALESCE(agent_role, ''), COALESCE(model, 'codex'),
                COALESCE(tokens_used, 0), updated_at, {}
         FROM threads
         WHERE updated_at >= ?1
         ORDER BY updated_at DESC
         LIMIT 100",
        rollout_expr
    );

    {
        let mut stmt = conn.prepare(&query_sql).map_err(|e| e.to_string())?;
        let mut rows = stmt.query([cutoff_7d]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let tid_str = row.get_ref(0).map(value_as_string).unwrap_or_default();
            let raw_title = row.get_ref(1).map(value_as_string).unwrap_or_default();
            let raw_cwd = row.get_ref(2).map(value_as_string).unwrap_or_default();
            let role_str = row
                .get_ref(3)
                .map(value_as_string)
                .unwrap_or_default()
                .trim()
                .to_string();
            let model_raw = row.get_ref(4).map(value_as_string).unwrap_or_default();
            let model = if model_raw.is_empty() {
                "codex".to_string()
            } else {
                model_raw
            };
            let tokens_used = row.get_ref(5).map(value_as_i64).unwrap_or(0);
            let updated_f = row.get_ref(6).map(value_as_f64).unwrap_or(0.0);
            let rollout_path = row.get_ref(7).map(value_as_string).unwrap_or_default();

            let age_sec = (now_ts - updated_f).max(0.0);
            let mins_ago = round1(age_sec / 60.0);
            let slug = infer_project_slug(&raw_cwd, known_slugs);
            let clean_title = sanitize_short_title(&raw_title, 58);

            let (mapped_agent, attribution) = attribute_session_with_roster(
                &role_str,
                &slug,
                &clean_title,
                slug_to_owner,
                game_slugs,
                custom_roster,
            );
            let rollout_done = if age_sec <= CODEX_ROLLOUT_CHECK_WINDOW_SECONDS {
                is_codex_rollout_completed(&rollout_path)
            } else {
                false
            };
            let (state, ev_kind) = if !rollout_done && age_sec <= CODEX_RUNNING_WINDOW_SECONDS {
                active_running_cnt += 1;
                (WorkState::Active, "sqlite:running_90s".to_string())
            } else if age_sec <= 86400.0 {
                (
                    WorkState::Recent,
                    if rollout_done {
                        "sqlite:turn_done".to_string()
                    } else {
                        "sqlite:threads.updated_at".to_string()
                    },
                )
            } else {
                (WorkState::Idle, "sqlite:threads.updated_at".to_string())
            };

            let clean_cwd = strip_win_prefix(&raw_cwd).replace('\\', "/");
            let cwd_short = if clean_cwd.is_empty() {
                "global".to_string()
            } else {
                let segs: Vec<&str> = clean_cwd.split('/').collect();
                let start = segs.len().saturating_sub(2);
                segs[start..].join("/")
            };

            if let Some(ref agent_id) = mapped_agent {
                session_agent_map.insert(tid_str.clone(), agent_id.clone());
            }
            session_slug_map.insert(tid_str.clone(), slug.clone());

            let spawned_children = *spawn_counts.get(&tid_str).unwrap_or(&0);
            sessions.push(EngineSessionItem {
                id: format!("codex:{}", truncate_chars(&tid_str, 12)),
                engine: EngineId::Codex,
                title: clean_title,
                model,
                project_slug: slug.clone(),
                cwd_short,
                agent_role_raw: role_str,
                mapped_agent_id: mapped_agent,
                attribution,
                work_state: state,
                evidence_kind: ev_kind,
                updated_at: iso_from_ts(updated_f),
                minutes_ago: mins_ago,
                tokens_used,
                spawned_children,
                category: classify_category(&slug, game_slugs, p0_slugs),
            });
        }
    }

    let mut links: Vec<SpawnLinkItem> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT e.parent_thread_id, e.child_thread_id, e.status, t.updated_at, t.cwd, t.title
         FROM thread_spawn_edges e
         JOIN threads t ON t.id = e.child_thread_id
         WHERE t.updated_at >= ?1
         ORDER BY t.updated_at DESC
         LIMIT 20",
    ) {
        if let Ok(mut rows) = stmt.query([cutoff_7d]) {
            while let Ok(Some(row)) = rows.next() {
                let pid_s = row.get_ref(0).map(value_as_string).unwrap_or_default();
                let cid_s = row.get_ref(1).map(value_as_string).unwrap_or_default();
                let status_raw = row.get_ref(2).map(value_as_string).unwrap_or_default();
                let status = if status_raw.is_empty() {
                    "open".to_string()
                } else {
                    status_raw
                };
                let upd_ts = row.get_ref(3).map(value_as_f64).unwrap_or(now_ts);
                let child_cwd = row.get_ref(4).map(value_as_string).unwrap_or_default();
                let child_title = row.get_ref(5).map(value_as_string).unwrap_or_default();

                let mut from_agent = session_agent_map
                    .get(&pid_s)
                    .cloned()
                    .unwrap_or_else(|| "chief-orchestrator".to_string());
                let slug = session_slug_map
                    .get(&cid_s)
                    .cloned()
                    .unwrap_or_else(|| infer_project_slug(&child_cwd, known_slugs));
                let to_agent = session_agent_map
                    .get(&cid_s)
                    .cloned()
                    .or_else(|| {
                        attribute_session_with_roster(
                            "",
                            &slug,
                            &child_title,
                            slug_to_owner,
                            game_slugs,
                            custom_roster,
                        )
                        .0
                    })
                    .unwrap_or_else(|| "chief-orchestrator".to_string());

                if from_agent == to_agent && to_agent != "chief-orchestrator" {
                    from_agent = "chief-orchestrator".to_string();
                }
                if from_agent != to_agent {
                    links.push(SpawnLinkItem {
                        parent_session_id: format!("codex:{}", truncate_chars(&pid_s, 12)),
                        child_session_id: format!("codex:{}", truncate_chars(&cid_s, 12)),
                        from_agent_id: from_agent,
                        to_agent_id: to_agent,
                        status,
                        engine: EngineId::Codex,
                        project_slug: slug,
                        updated_at: iso_from_ts(upd_ts),
                    });
                }
            }
        }
    }

    Ok((
        sessions,
        links,
        cols.len(),
        total_cnt.max(0) as usize,
        active_running_cnt,
        active_24h.max(0) as usize,
        tokens_24h,
    ))
}
