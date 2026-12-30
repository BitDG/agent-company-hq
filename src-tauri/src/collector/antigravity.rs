// [Antigravity 只读采集器] 仅首尾采样 brain/*/transcript.jsonl，绝不触碰 6.82GB statev2.sqlite

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use regex::Regex;
use serde_json::Value;

use crate::collector::{
    attribute_session_with_roster, classify_category, iso_from_ts, round1, system_time_to_unix_f64,
    truncate_chars,
};
use crate::models::{
    CustomAgentConfig, DataSourceHealth, EngineId, EngineMetrics, EngineSessionItem, WorkState,
};

const AG_RUNNING_WINDOW_SECONDS: f64 = 120.0;

fn user_request_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<user_request>\s*(.*?)\s*</user_request>").expect("valid user_request regex")
    })
}

fn t3_instructions_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<t3_code_instructions>.*?</t3_code_instructions>")
            .expect("valid t3_code_instructions regex")
    })
}

// [Antigravity 真实运行态判定] 结合 transcript 末尾事件区分“正在执行中”与“已回复完毕待输入”
pub fn classify_ag_turn_state(
    last_type: &str,
    last_status: &str,
    has_tool_calls: bool,
    age_sec: f64,
) -> (WorkState, String) {
    let is_explicit_turn_done =
        last_type == "PLANNER_RESPONSE" && last_status.eq_ignore_ascii_case("DONE") && !has_tool_calls;
    if is_explicit_turn_done {
        let state = if age_sec <= 86400.0 {
            WorkState::Recent
        } else {
            WorkState::Idle
        };
        return (state, "transcript:turn_done".to_string());
    }
    if age_sec <= AG_RUNNING_WINDOW_SECONDS {
        return (WorkState::Active, format!("transcript:running:{}", last_type));
    }
    if age_sec <= 86400.0 {
        return (WorkState::Recent, format!("transcript:stalled:{}", last_type));
    }
    (WorkState::Idle, format!("transcript:{}", last_type))
}

// [Antigravity 防污染关键词提取] 仅解析首条 USER_INPUT 的 <user_request> 正文，避开系统规则与技能列表误伤
pub fn extract_ag_user_request_hints(head_text: &str) -> String {
    if head_text.is_empty() {
        return String::new();
    }
    const AG_DOMAIN_HINTS: &[&str] = &[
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
    ];

    let mut candidate = String::new();
    for line in head_text.lines().take(6) {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(trimmed) {
            if map.get("type").and_then(|v| v.as_str()) == Some("USER_INPUT") {
                let content = map.get("content").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(caps) = user_request_tag_regex().captures(content) {
                    if let Some(m) = caps.get(1) {
                        candidate = m.as_str().to_string();
                    }
                } else {
                    let stripped = t3_instructions_tag_regex().replace_all(content, " ");
                    candidate = truncate_chars(&stripped, 600);
                }
                break;
            }
        }
    }

    if candidate.is_empty() {
        return String::new();
    }
    let low = candidate.to_lowercase();
    let mut hits = Vec::new();
    for kw in AG_DOMAIN_HINTS {
        if low.contains(kw) {
            hits.push(*kw);
        }
    }
    hits.join(" ")
}

fn build_workspace_root_regexes(workspace_roots: &[PathBuf]) -> Vec<Regex> {
    let mut regs = Vec::new();
    for root in workspace_roots {
        let s = root
            .to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_string();
        let parts: Vec<String> = s
            .split(['\\', '/'])
            .filter(|seg| !seg.is_empty())
            .map(regex::escape)
            .collect();
        if parts.is_empty() {
            continue;
        }
        let pat = format!(r"(?i){}[\\/]+([A-Za-z0-9_\-\.]+)", parts.join(r"[\\/]+"));
        if let Ok(re) = Regex::new(&pat) {
            regs.push(re);
        }
    }
    regs
}

fn generic_workspace_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:Active Workspaces:\s*-\s*|Command Working Directory:\s*)([^\r\n]+)")
            .expect("valid generic ws regex")
    })
}

pub fn find_antigravity_root(home_dir: &Path) -> Option<PathBuf> {
    let providers_ag = home_dir
        .join(".t3")
        .join("userdata")
        .join("providers")
        .join("antigravity");
    if !providers_ag.is_dir() {
        return None;
    }

    let mut candidates: Vec<(f64, PathBuf)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&providers_ag) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() && path.join("antigravity-acp").exists() {
                let mtime = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .map(system_time_to_unix_f64)
                    .unwrap_or(0.0);
                candidates.push((mtime, path));
            }
        }
    }

    candidates.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    candidates.into_iter().next().map(|(_, p)| p)
}

#[allow(clippy::too_many_arguments)]
pub fn collect_antigravity_sessions(
    home_dir: &Path,
    now_ts: f64,
    slug_to_owner: &HashMap<String, String>,
    known_slugs: &HashSet<String>,
    game_slugs: &HashSet<String>,
    p0_slugs: &HashSet<String>,
    workspace_roots: &[PathBuf],
    custom_roster: &[CustomAgentConfig],
    health: &mut Vec<DataSourceHealth>,
) -> (Vec<EngineSessionItem>, EngineMetrics, Option<PathBuf>) {
    let ws_regexes = build_workspace_root_regexes(workspace_roots);
    let ag_root = find_antigravity_root(home_dir);
    let mut metrics = EngineMetrics {
        engine: EngineId::Antigravity,
        label: "Antigravity (反重力)".to_string(),
        total_sessions: 0,
        active_5m: 0,
        active_24h: 0,
        tokens_24h: 0,
        skill_count: 0,
        mcp_count: 0,
        available: false,
        note: String::new(),
    };

    let Some(root) = ag_root else {
        health.push(DataSourceHealth {
            source_id: "antigravity_brain".to_string(),
            label: "Antigravity brain".to_string(),
            engine: EngineId::Antigravity,
            ok: false,
            record_count: 0,
            schema_hint: String::new(),
            note: "未发现 Antigravity provider 目录".to_string(),
        });
        return (Vec::new(), metrics, None);
    };

    let brain_dir = root.join("antigravity-acp").join("brain");
    if !brain_dir.is_dir() {
        health.push(DataSourceHealth {
            source_id: "antigravity_brain".to_string(),
            label: "Antigravity brain".to_string(),
            engine: EngineId::Antigravity,
            ok: false,
            record_count: 0,
            schema_hint: String::new(),
            note: "brain 目录缺失".to_string(),
        });
        return (Vec::new(), metrics, Some(root));
    }

    let mut dir_entries: Vec<(f64, PathBuf)> = Vec::new();
    if let Ok(read_dir) = fs::read_dir(&brain_dir) {
        for entry in read_dir.flatten() {
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() {
                    if let Ok(meta) = fs::symlink_metadata(entry.path()) {
                        let mtime = meta
                            .modified()
                            .map(system_time_to_unix_f64)
                            .unwrap_or(0.0);
                        dir_entries.push((mtime, entry.path()));
                    }
                }
            }
        }
    }

    let total_cnt = dir_entries.len();
    dir_entries.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut sessions: Vec<EngineSessionItem> = Vec::new();
    let mut active_5m = 0usize;
    let mut active_24h = 0usize;
    let mut tokens_24h = 0i64;

    for (dir_mtime, bdir) in dir_entries.into_iter().take(40) {
        let tr_path = bdir
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        let mtime = fs::metadata(&tr_path)
            .and_then(|m| m.modified())
            .map(system_time_to_unix_f64)
            .unwrap_or(dir_mtime);

        let age_sec = (now_ts - mtime).max(0.0);
        let mins_ago = round1(age_sec / 60.0);
        if mins_ago > 7.0 * 1440.0 {
            continue;
        }

        let mut model_name = "antigravity".to_string();
        let mut last_type = "brain_mtime".to_string();
        let mut last_status = String::new();
        let mut last_has_tool_calls = false;
        let mut step_count = 0usize;
        let mut tok_total = 0i64;
        let mut project_slug = "global".to_string();
        let mut hint_keywords = String::new();

        if let Ok(mut fh) = File::open(&tr_path) {
            let file_size = fh.metadata().map(|m| m.len()).unwrap_or(0);
            let mut head_buf = vec![0u8; (file_size as usize).min(16384)];
            let head_read = fh.read(&mut head_buf).unwrap_or(0);
            head_buf.truncate(head_read);

            let tail_start = file_size.saturating_sub(40960);
            let mut tail_buf = Vec::new();
            if fh.seek(SeekFrom::Start(tail_start)).is_ok() {
                let _ = fh.read_to_end(&mut tail_buf);
            }

            let head_text = String::from_utf8_lossy(&head_buf);
            let tail_text = String::from_utf8_lossy(&tail_buf);
            let tail_lines: Vec<&str> = tail_text
                .lines()
                .filter(|line| !line.trim().is_empty())
                .collect();
            step_count = tail_lines.len().max((file_size / 1200) as usize);

            if !head_text.is_empty() {
                let mut ws_matches: Vec<String> = Vec::new();
                for re in &ws_regexes {
                    for cap in re.captures_iter(&head_text) {
                        if let Some(m) = cap.get(1) {
                            ws_matches.push(m.as_str().to_string());
                        }
                    }
                }

                if ws_matches.is_empty() {
                    for cap in generic_workspace_regex().captures_iter(&head_text) {
                        if let Some(m) = cap.get(1) {
                            let clean = m.as_str().trim().replace('\\', "/");
                            if let Some(last) = clean.split('/').filter(|s| !s.is_empty()).next_back() {
                                ws_matches.push(last.to_string());
                            }
                        }
                    }
                }

                for candidate in &ws_matches {
                    let low = candidate.to_lowercase();
                    if known_slugs.contains(&low) && low != "_agent-os" {
                        project_slug = candidate.clone();
                        break;
                    }
                }
                if project_slug == "global" {
                    if let Some(first) = ws_matches.first() {
                        project_slug = first.clone();
                    } else if head_text.to_lowercase().contains("scratch") {
                        project_slug = "scratch".to_string();
                    }
                }

                hint_keywords = extract_ag_user_request_hints(&head_text);
            }

            let start_idx = tail_lines.len().saturating_sub(25);
            for line in &tail_lines[start_idx..] {
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(line) {
                    if let Some(m) = map.get("model").and_then(|v| v.as_str()) {
                        if !m.is_empty() {
                            model_name = m.to_string();
                        }
                    }
                    if let Some(t) = map.get("type").and_then(|v| v.as_str()) {
                        if !t.is_empty() {
                            last_type = t.to_string();
                        }
                    }
                    last_status = map
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let has_tc = ["tool_calls", "toolCalls", "function_calls"]
                        .iter()
                        .any(|k| match map.get(*k) {
                            Some(Value::Array(arr)) => !arr.is_empty(),
                            Some(Value::Object(obj)) => !obj.is_empty(),
                            Some(Value::Bool(b)) => *b,
                            _ => false,
                        });
                    last_has_tool_calls = has_tc;

                    let in_tok = map
                        .get("input_tokens")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    let out_tok = map
                        .get("output_tokens")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    tok_total += in_tok + out_tok;
                }
            }
        }

        let (state, ev_kind) =
            classify_ag_turn_state(&last_type, &last_status, last_has_tool_calls, age_sec);
        if state == WorkState::Active {
            active_5m += 1;
        }
        if mins_ago <= 1440.0 {
            active_24h += 1;
            tokens_24h += tok_total;
        }

        let (mapped_agent, attribution) = attribute_session_with_roster(
            "",
            &project_slug,
            &hint_keywords,
            slug_to_owner,
            game_slugs,
            custom_roster,
        );

        let dir_name = bdir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();

        sessions.push(EngineSessionItem {
            id: format!("ag:{}", truncate_chars(&dir_name, 12)),
            engine: EngineId::Antigravity,
            title: format!(
                "反重力会话 #{} ({} steps · {})",
                truncate_chars(&dir_name, 6),
                step_count,
                last_type
            ),
            model: model_name,
            project_slug: project_slug.clone(),
            cwd_short: format!("brain/{}", truncate_chars(&dir_name, 8)),
            agent_role_raw: String::new(),
            mapped_agent_id: mapped_agent,
            attribution,
            work_state: state,
            evidence_kind: ev_kind,
            updated_at: iso_from_ts(mtime),
            minutes_ago: mins_ago,
            tokens_used: tok_total,
            spawned_children: 0,
            category: classify_category(&project_slug, game_slugs, p0_slugs),
        });
    }

    metrics = EngineMetrics {
        engine: EngineId::Antigravity,
        label: "Antigravity (反重力)".to_string(),
        total_sessions: total_cnt,
        active_5m,
        active_24h,
        tokens_24h,
        skill_count: 0,
        mcp_count: 0,
        available: true,
        note: "只读 brain transcript.jsonl 首尾采样（不碰 6.82GB statev2）".to_string(),
    };
    health.push(DataSourceHealth {
        source_id: "antigravity_brain".to_string(),
        label: "Antigravity brain".to_string(),
        engine: EngineId::Antigravity,
        ok: true,
        record_count: total_cnt,
        schema_hint: "transcript.jsonl".to_string(),
        note: format!("24h 活跃 {} 条", active_24h),
    });

    (sessions, metrics, Some(root))
}
