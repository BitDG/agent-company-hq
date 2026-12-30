// [通用多引擎与外部团队接入层] 与 backend/integrations.py 1:1 对齐：
// 支持 team.config.json、Claude Code、Cursor/OpenCode、Codex 自定义角色、零端口 JSON Feed、HTTP Pull 与本地 HTTP Push

use std::collections::{HashMap, HashSet};
use std::env;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use chrono::DateTime;
use regex::Regex;
use serde_json::Value;

use crate::collector::{
    classify_category, iso_from_ts, redact_sensitive, round1, system_time_to_unix_f64,
    truncate_chars, CompanyDataCollector,
};
use crate::models::{
    AgentChecklist, AgentEmployee, AttributionMode, CustomAgentConfig, DataSourceHealth,
    DepartmentId, EngineId, EngineMetrics, EngineSessionItem, ExternalAgentEvent,
    ExternalSpawnLink, ExternalTeamPayload, PullEndpointConfig, RoomId, SpawnLinkItem, TeamConfig,
    WorkState,
};

// [可用像素角色精灵池] 严格对齐 public/assets/kairo/kairo_atlas.json 全部 13 套完整多帧角色精灵
pub const AVAILABLE_SPRITES: &[&str] = &[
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
];

fn whitespace_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").expect("valid ws regex"))
}

fn id_clean_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[^A-Za-z0-9_\-\.]").expect("valid id clean regex"))
}

fn frontmatter_name_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^name:\s*(.+)$").expect("valid fm name regex"))
}

fn frontmatter_desc_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^description:\s*(.+)$").expect("valid fm desc regex"))
}

fn h2_heading_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^##\s+").expect("valid h2 regex"))
}

pub fn sanitize_text(raw: &str, max_len: usize) -> String {
    let cleaned = raw.replace(['\r', '\n'], " ");
    let redacted = redact_sensitive(&cleaned);
    let collapsed = whitespace_re()
        .replace_all(&redacted, " ")
        .trim()
        .to_string();
    if collapsed.chars().count() > max_len {
        format!("{}…", truncate_chars(&collapsed, max_len))
    } else {
        collapsed
    }
}

pub fn pick_sprite_for_id(agent_id: &str, preferred: Option<&str>) -> String {
    if let Some(pref) = preferred {
        if AVAILABLE_SPRITES.contains(&pref) {
            return pref.to_string();
        }
    }
    let sum: usize = agent_id.chars().map(|c| c as usize).sum();
    AVAILABLE_SPRITES[sum % AVAILABLE_SPRITES.len()].to_string()
}

pub fn parse_iso_timestamp(value: Option<&str>, fallback_ts: f64) -> f64 {
    let Some(raw) = value else {
        return fallback_ts;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return fallback_ts;
    }
    DateTime::parse_from_rfc3339(trimmed)
        .map(|dt| dt.timestamp() as f64)
        .unwrap_or(fallback_ts)
}

pub fn resolve_config_path(home_dir: &Path) -> PathBuf {
    if let Ok(env_cfg) = env::var("AGENT_HQ_CONFIG") {
        if !env_cfg.trim().is_empty() {
            return PathBuf::from(env_cfg.trim());
        }
    }
    if let Ok(cwd) = env::current_dir() {
        let local_cfg = cwd.join("team.config.json");
        if local_cfg.is_file() {
            return local_cfg;
        }
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            let exe_cfg = parent.join("team.config.json");
            if exe_cfg.is_file() {
                return exe_cfg;
            }
        }
    }
    home_dir.join(".agent-company-hq").join("team.config.json")
}

pub fn resolve_feeds_dir(config: &TeamConfig, home_dir: &Path) -> PathBuf {
    if !config.feeds_dir.trim().is_empty() {
        return PathBuf::from(config.feeds_dir.trim());
    }
    home_dir.join(".agent-company-hq").join("feeds")
}

pub fn load_team_config(config_path: &Path) -> TeamConfig {
    if !config_path.is_file() {
        return TeamConfig::default();
    }
    fs::read_to_string(config_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<TeamConfig>(&raw).ok())
        .unwrap_or_default()
}

pub fn save_team_config(config_path: &Path, mut config: TeamConfig) -> Result<TeamConfig, String> {
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {}", e))?;
    }
    let mut cleaned_agents: Vec<CustomAgentConfig> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    for mut ag in config.agents.into_iter() {
        let clean_id = id_clean_re()
            .replace_all(ag.id.trim(), "-")
            .trim_matches('-')
            .to_string();
        if clean_id.is_empty() || !seen_ids.insert(clean_id.clone()) {
            continue;
        }
        ag.id = clean_id.clone();
        ag.name = sanitize_text(
            if ag.name.trim().is_empty() {
                &clean_id
            } else {
                &ag.name
            },
            32,
        );
        ag.role_title = sanitize_text(&ag.role_title, 100);
        ag.sprite_id = pick_sprite_for_id(&clean_id, Some(&ag.sprite_id));
        cleaned_agents.push(ag);
    }
    config.company_name = sanitize_text(&config.company_name, 60);
    config.agents = cleaned_agents;

    let serialized =
        serde_json::to_string_pretty(&config).map_err(|e| format!("序列化配置失败: {}", e))?;
    fs::write(config_path, serialized).map_err(|e| format!("写入 team.config.json 失败: {}", e))?;
    Ok(config)
}

// [线程安全 HTTP Push 内存态] 供嵌入式本地 HTTP 接收服务与 Tauri IPC 共享
#[derive(Default)]
pub struct ExternalIngestStore {
    inner: Mutex<IngestStoreInner>,
}

#[derive(Default)]
struct IngestStoreInner {
    events: HashMap<String, (ExternalAgentEvent, f64)>,
    spawn_links: Vec<(ExternalSpawnLink, f64)>,
}

impl ExternalIngestStore {
    pub fn upsert_agent(
        &self,
        mut event: ExternalAgentEvent,
        now_ts: f64,
    ) -> Result<ExternalAgentEvent, String> {
        let aid = event.resolved_id();
        if aid.is_empty() {
            return Err("agentId 不能为空".to_string());
        }
        event.agent_id = aid.clone();
        event.id = aid.clone();
        event.name = event.name.map(|n| sanitize_text(&n, 36));
        event.role_title = event.role_title.map(|r| sanitize_text(&r, 100));
        event.bubble_text = sanitize_text(&event.bubble_text, 48);
        event.current_project = sanitize_text(&event.current_project, 48);
        event.session_title = sanitize_text(&event.session_title, 64);
        event.model = sanitize_text(&event.model, 48);
        event.evidence_kind = sanitize_text(
            if event.evidence_kind.trim().is_empty() {
                "http_push"
            } else {
                &event.evidence_kind
            },
            48,
        );
        let ts = parse_iso_timestamp(event.updated_at.as_deref(), now_ts);
        if event.updated_at.is_none() {
            event.updated_at = Some(iso_from_ts(ts));
        }

        let mut guard = self.inner.lock().map_err(|_| "ingest lock poisoned".to_string())?;
        if let Some(ref parent) = event.spawn_from_agent_id {
            let p_trim = parent.trim();
            if !p_trim.is_empty() && p_trim != aid {
                let link = ExternalSpawnLink {
                    from_agent_id: p_trim.to_string(),
                    to_agent_id: aid.clone(),
                    status: if event.work_state == WorkState::Active {
                        "running".to_string()
                    } else {
                        "done".to_string()
                    },
                    engine: event.engine,
                    project_slug: if event.current_project.is_empty() {
                        "external".to_string()
                    } else {
                        event.current_project.clone()
                    },
                    updated_at: event.updated_at.clone(),
                };
                guard.spawn_links.insert(0, (link, ts));
                guard.spawn_links.truncate(30);
            }
        }
        guard.events.insert(aid, (event.clone(), ts));
        Ok(event)
    }

    pub fn push_team_payload(&self, payload: ExternalTeamPayload, now_ts: f64) -> usize {
        let mut accepted = 0usize;
        for mut ev in payload.agents {
            if ev.resolved_id().is_empty() {
                continue;
            }
            if ev.updated_at.is_none() {
                ev.updated_at = payload.updated_at.clone();
            }
            if self.upsert_agent(ev, now_ts).is_ok() {
                accepted += 1;
            }
        }
        if !payload.spawn_links.is_empty() {
            if let Ok(mut guard) = self.inner.lock() {
                for lnk in payload.spawn_links {
                    if !lnk.from_agent_id.trim().is_empty()
                        && !lnk.to_agent_id.trim().is_empty()
                        && lnk.from_agent_id != lnk.to_agent_id
                    {
                        let lts = parse_iso_timestamp(lnk.updated_at.as_deref(), now_ts);
                        guard.spawn_links.insert(0, (lnk, lts));
                    }
                }
                guard.spawn_links.truncate(30);
            }
        }
        accepted
    }

    pub fn delete_agent(&self, agent_id: &str) -> bool {
        if let Ok(mut guard) = self.inner.lock() {
            let existed = guard.events.remove(agent_id).is_some();
            guard
                .spawn_links
                .retain(|(lnk, _)| lnk.from_agent_id != agent_id && lnk.to_agent_id != agent_id);
            return existed;
        }
        false
    }

    pub fn get_snapshot_items(
        &self,
    ) -> (Vec<(ExternalAgentEvent, f64)>, Vec<(ExternalSpawnLink, f64)>) {
        if let Ok(guard) = self.inner.lock() {
            return (
                guard.events.values().cloned().collect(),
                guard.spawn_links.clone(),
            );
        }
        (Vec::new(), Vec::new())
    }
}

fn decode_claude_project_folder(folder_name: &str) -> String {
    let cleaned = folder_name.trim_matches('-');
    if cleaned.is_empty() {
        return "global".to_string();
    }
    cleaned
        .split('-')
        .filter(|p| !p.is_empty())
        .next_back()
        .map(|s| s.to_string())
        .unwrap_or_else(|| "global".to_string())
}

// [Claude Code 只读采集器] 首尾采样 ~/.claude/projects/*/*.jsonl，与 Python 版本完全对齐
pub fn collect_claude_code_sessions<F>(
    home_dir: &Path,
    now_ts: f64,
    known_slugs: &HashSet<String>,
    game_slugs: &HashSet<String>,
    p0_slugs: &HashSet<String>,
    attribute_fn: F,
    health: &mut Vec<DataSourceHealth>,
) -> (Vec<EngineSessionItem>, EngineMetrics)
where
    F: Fn(&str, &str, &str) -> (Option<String>, AttributionMode),
{
    let projects_dir = home_dir.join(".claude").join("projects");
    let mut metrics = EngineMetrics {
        engine: EngineId::Claude,
        label: "Claude Code".to_string(),
        total_sessions: 0,
        active_5m: 0,
        active_24h: 0,
        tokens_24h: 0,
        skill_count: 0,
        mcp_count: 0,
        available: false,
        note: "未检测到 ~/.claude/projects".to_string(),
    };

    if !projects_dir.is_dir() {
        health.push(DataSourceHealth {
            source_id: "claude_projects".to_string(),
            label: "Claude Code sessions".to_string(),
            engine: EngineId::Claude,
            ok: false,
            record_count: 0,
            schema_hint: String::new(),
            note: "未发现 ~/.claude/projects".to_string(),
        });
        return (Vec::new(), metrics);
    }

    let mut jsonl_files: Vec<(f64, PathBuf, String)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&projects_dir) {
        for entry in entries.flatten() {
            let pdir = entry.path();
            if !pdir.is_dir() {
                continue;
            }
            let folder_name = pdir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if let Ok(sub_entries) = fs::read_dir(&pdir) {
                for sub in sub_entries.flatten() {
                    let jf = sub.path();
                    if jf.is_file()
                        && jf
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("jsonl"))
                            .unwrap_or(false)
                    {
                        if let Ok(meta) = fs::metadata(&jf) {
                            let mtime = meta
                                .modified()
                                .map(system_time_to_unix_f64)
                                .unwrap_or(0.0);
                            jsonl_files.push((mtime, jf, folder_name.clone()));
                        }
                    }
                }
            }
        }
    }

    let total_cnt = jsonl_files.len();
    jsonl_files.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut sessions: Vec<EngineSessionItem> = Vec::new();
    let mut active_5m = 0usize;
    let mut active_24h = 0usize;
    let mut tokens_24h = 0i64;

    for (mtime, jf, proj_folder) in jsonl_files.into_iter().take(40) {
        let age_sec = (now_ts - mtime).max(0.0);
        let mins_ago = round1(age_sec / 60.0);
        if mins_ago > 7.0 * 1440.0 {
            continue;
        }

        let mut cwd_raw = String::new();
        let mut model_name = "claude-code".to_string();
        let mut last_type = "jsonl_mtime".to_string();
        let mut last_stop_reason = String::new();
        let mut tok_total = 0i64;
        let mut line_count = 0usize;

        if let Ok(mut fh) = File::open(&jf) {
            let file_size = fh.metadata().map(|m| m.len()).unwrap_or(0);
            let mut head_buf = vec![0u8; (file_size as usize).min(8192)];
            let head_read = fh.read(&mut head_buf).unwrap_or(0);
            head_buf.truncate(head_read);

            let tail_start = file_size.saturating_sub(32768);
            let mut tail_buf = Vec::new();
            if fh.seek(SeekFrom::Start(tail_start)).is_ok() {
                let _ = fh.read_to_end(&mut tail_buf);
            }

            let head_text = String::from_utf8_lossy(&head_buf);
            let tail_text = String::from_utf8_lossy(&tail_buf);
            let head_lines: Vec<&str> = head_text.lines().take(15).collect();
            let tail_all: Vec<&str> = tail_text.lines().collect();
            let tail_start_idx = tail_all.len().saturating_sub(25);
            let combined_len = head_lines.len() + (tail_all.len() - tail_start_idx);
            line_count = combined_len.max((file_size / 1400) as usize);

            for line in head_lines.into_iter().chain(tail_all[tail_start_idx..].iter().copied()) {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(trimmed) {
                    if cwd_raw.is_empty() {
                        if let Some(c) = map.get("cwd").and_then(|v| v.as_str()) {
                            cwd_raw = c.to_string();
                        }
                    }
                    if let Some(t) = map.get("type").and_then(|v| v.as_str()) {
                        if !t.is_empty() {
                            last_type = t.to_string();
                        }
                    }
                    if let Some(sr) = map.get("stop_reason").and_then(|v| v.as_str()) {
                        last_stop_reason = sr.to_string();
                    }
                    if let Some(Value::Object(msg)) = map.get("message") {
                        if let Some(m) = msg.get("model").and_then(|v| v.as_str()) {
                            if !m.is_empty() {
                                model_name = m.to_string();
                            }
                        }
                        if let Some(sr) = msg.get("stop_reason").and_then(|v| v.as_str()) {
                            last_stop_reason = sr.to_string();
                        }
                        if let Some(Value::Object(usage)) = msg.get("usage") {
                            let inp = usage.get("input_tokens").and_then(|v| v.as_i64()).unwrap_or(0);
                            let out = usage.get("output_tokens").and_then(|v| v.as_i64()).unwrap_or(0);
                            tok_total += inp + out;
                        }
                    }
                }
            }
        }

        let mut slug = "global".to_string();
        if !cwd_raw.is_empty() {
            let clean = cwd_raw.replace('\\', "/");
            let parts: Vec<&str> = clean.split('/').filter(|p| !p.is_empty()).collect();
            for seg in parts.iter().rev() {
                if known_slugs.contains(&seg.to_lowercase()) {
                    slug = (*seg).to_string();
                    break;
                }
            }
            if slug == "global" {
                if let Some(last) = parts.last() {
                    slug = (*last).to_string();
                }
            }
        } else {
            slug = decode_claude_project_folder(&proj_folder);
        }

        let is_turn_done = last_stop_reason == "end_turn";
        let (state, ev_kind) = if !is_turn_done && age_sec <= 120.0 {
            active_5m += 1;
            (WorkState::Active, format!("claude_jsonl:running:{}", last_type))
        } else if mins_ago <= 1440.0 {
            (
                WorkState::Recent,
                if is_turn_done {
                    "claude_jsonl:turn_done".to_string()
                } else {
                    format!("claude_jsonl:{}", last_type)
                },
            )
        } else {
            (WorkState::Idle, format!("claude_jsonl:{}", last_type))
        };

        if mins_ago <= 1440.0 {
            active_24h += 1;
            tokens_24h += tok_total;
        }

        let stem = jf
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let title = format!(
            "Claude 会话 #{} ({} lines · {})",
            truncate_chars(&stem, 6),
            line_count,
            last_type
        );
        let (mapped_agent, attribution) = attribute_fn("", &slug, &title);

        let cwd_short = if !cwd_raw.is_empty() {
            let clean = cwd_raw.replace('\\', "/");
            let segs: Vec<&str> = clean.split('/').collect();
            let start = segs.len().saturating_sub(2);
            segs[start..].join("/")
        } else {
            truncate_chars(&proj_folder, 24)
        };

        sessions.push(EngineSessionItem {
            id: format!("claude:{}", truncate_chars(&stem, 12)),
            engine: EngineId::Claude,
            title: sanitize_text(&title, 58),
            model: sanitize_text(&model_name, 40),
            project_slug: slug.clone(),
            cwd_short: if cwd_short.is_empty() {
                "global".to_string()
            } else {
                cwd_short
            },
            agent_role_raw: String::new(),
            mapped_agent_id: mapped_agent,
            attribution,
            work_state: state,
            evidence_kind: ev_kind,
            updated_at: iso_from_ts(mtime),
            minutes_ago: mins_ago,
            tokens_used: tok_total,
            spawned_children: 0,
            category: classify_category(&slug, game_slugs, p0_slugs),
        });
    }

    metrics = EngineMetrics {
        engine: EngineId::Claude,
        label: "Claude Code".to_string(),
        total_sessions: total_cnt,
        active_5m,
        active_24h,
        tokens_24h,
        skill_count: 0,
        mcp_count: 0,
        available: true,
        note: "只读 ~/.claude/projects/*.jsonl 首尾采样".to_string(),
    };
    health.push(DataSourceHealth {
        source_id: "claude_projects".to_string(),
        label: "Claude Code sessions".to_string(),
        engine: EngineId::Claude,
        ok: true,
        record_count: total_cnt,
        schema_hint: "projects/*/*.jsonl".to_string(),
        note: format!("24h 活跃 {} 条", active_24h),
    });

    (sessions, metrics)
}

// [扩展 MCP 脱敏采集] 严格白名单，绝不读取 env/headers/token
pub fn collect_extra_mcps(
    home_dir: &Path,
    workspace_roots: &[PathBuf],
    include_claude: bool,
    include_cursor: bool,
) -> Vec<(String, EngineId, String, String, bool, String)> {
    let mut found: Vec<(String, EngineId, String, String, bool, String)> = Vec::new();
    let mut candidates: Vec<(EngineId, PathBuf, String)> = Vec::new();

    if include_claude {
        candidates.push((
            EngineId::Claude,
            home_dir.join(".claude").join(".claude.json"),
            "~/.claude/.claude.json".to_string(),
        ));
        candidates.push((
            EngineId::Claude,
            home_dir.join(".claude").join("settings.json"),
            "~/.claude/settings.json".to_string(),
        ));
    }
    if include_cursor {
        candidates.push((
            EngineId::Cursor,
            home_dir.join(".cursor").join("mcp.json"),
            "~/.cursor/mcp.json".to_string(),
        ));
    }
    for ws in workspace_roots.iter().take(8) {
        let ws_name = ws
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "workspace".to_string());
        if include_claude {
            candidates.push((
                EngineId::Claude,
                ws.join(".mcp.json"),
                format!("{}/.mcp.json", ws_name),
            ));
        }
        if include_cursor {
            candidates.push((
                EngineId::Cursor,
                ws.join(".cursor").join("mcp.json"),
                format!("{}/.cursor/mcp.json", ws_name),
            ));
        }
    }

    for (engine, path, label) in candidates {
        if !path.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(Value::Object(root)) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let Some(Value::Object(servers)) = root.get("mcpServers") else {
            continue;
        };
        for (srv_name, cfg_val) in servers {
            let Some(cfg) = cfg_val.as_object() else {
                continue;
            };
            let cmd = cfg
                .get("command")
                .and_then(|v| v.as_str())
                .or_else(|| cfg.get("url").and_then(|v| v.as_str()))
                .unwrap_or("unknown");
            let mut cmd_safe = cmd.split('?').next().unwrap_or("unknown").to_string();
            if (cmd_safe.contains('/') || cmd_safe.contains('\\')) && !cmd_safe.starts_with("http") {
                if let Some(fname) = Path::new(&cmd_safe).file_name() {
                    cmd_safe = fname.to_string_lossy().into_owned();
                }
            }
            let url_s = cfg.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let transport = if url_s.starts_with("http") {
                "http".to_string()
            } else {
                "stdio".to_string()
            };
            let enabled = !cfg
                .get("disabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            found.push((
                srv_name.clone(),
                engine,
                cmd_safe,
                transport,
                enabled,
                label.clone(),
            ));
        }
    }

    found
}

pub fn collect_cursor_skills(home_dir: &Path) -> Vec<(EngineId, PathBuf, bool)> {
    let mut dirs = Vec::new();
    for (sub, is_builtin) in [("skills", false), ("skills-cursor", true)] {
        let cand = home_dir.join(".cursor").join(sub);
        if cand.is_dir() {
            dirs.push((EngineId::Cursor, cand, is_builtin));
        }
    }
    dirs
}

fn parse_frontmatter_agent_md(path: &Path, source_tag: &str) -> Option<CustomAgentConfig> {
    let bytes = fs::read(path).ok()?;
    let head = truncate_chars(&String::from_utf8_lossy(&bytes), 3200);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let raw_name = frontmatter_name_re()
        .captures(&head)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().trim_matches(|ch| ch == '"' || ch == '\'').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| stem.clone());
    let desc = frontmatter_desc_re()
        .captures(&head)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().trim_matches(|ch| ch == '"' || ch == '\'').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{} 专职代理", source_tag));

    let base = if !stem.is_empty() {
        stem.to_lowercase()
    } else {
        raw_name.to_lowercase()
    };
    let aid = id_clean_re()
        .replace_all(&base, "-")
        .trim_matches('-')
        .to_string();
    if aid.is_empty() {
        return None;
    }

    Some(CustomAgentConfig {
        id: aid.clone(),
        name: sanitize_text(&raw_name, 28),
        role_title: sanitize_text(&desc, 96),
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: source_tag.to_string(),
        sprite_id: pick_sprite_for_id(&aid, None),
        codex_role: aid.replace('-', "_"),
        match_roles: vec![aid.clone(), aid.replace('-', "_"), raw_name.to_lowercase()],
        match_projects: Vec::new(),
        match_keywords: Vec::new(),
        profile_path: path.to_string_lossy().into_owned(),
        lessons_path: String::new(),
        hard_redlines: Vec::new(),
        managed_projects: Vec::new(),
    })
}

// [本机多框架 Agent 自动发现] 扫描 Agent OS / Claude Code / Codex / Cursor / OpenCode 角色定义
#[allow(clippy::too_many_arguments)]
pub fn discover_local_agents(
    home_dir: &Path,
    workspace_roots: &[PathBuf],
    agent_os_root: &Path,
    connectors_claude: bool,
    connectors_codex: bool,
    connectors_cursor: bool,
    connectors_opencode: bool,
) -> Vec<CustomAgentConfig> {
    let mut order: Vec<String> = Vec::new();
    let mut by_id: HashMap<String, CustomAgentConfig> = HashMap::new();

    let mut register = |cfg: Option<CustomAgentConfig>| {
        if let Some(c) = cfg {
            if !by_id.contains_key(&c.id) {
                order.push(c.id.clone());
                by_id.insert(c.id.clone(), c);
            }
        }
    };

    // 1. Agent OS (<agent_os_root>/agents/*/PROFILE.md)
    let agents_dir = agent_os_root.join("agents");
    if agents_dir.is_dir() {
        let mut subs: Vec<PathBuf> = fs::read_dir(&agents_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        subs.sort();
        for sub in subs {
            let prof = sub.join("PROFILE.md");
            if !prof.is_file() {
                continue;
            }
            let aid = sub
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if aid.is_empty() {
                continue;
            }
            let lessons = sub.join("lessons.md");
            register(Some(CustomAgentConfig {
                id: aid.clone(),
                name: aid.clone(),
                role_title: format!("Agent OS 专职角色 · {}", aid),
                department: DepartmentId::CoreOps,
                room: RoomId::MainHall,
                line_badge: "OS".to_string(),
                sprite_id: pick_sprite_for_id(&aid, None),
                codex_role: aid.replace('-', "_"),
                match_roles: vec![aid.clone(), aid.replace('-', "_")],
                match_projects: Vec::new(),
                match_keywords: Vec::new(),
                profile_path: prof.to_string_lossy().into_owned(),
                lessons_path: if lessons.is_file() {
                    lessons.to_string_lossy().into_owned()
                } else {
                    String::new()
                },
                hard_redlines: Vec::new(),
                managed_projects: Vec::new(),
            }));
        }
    }

    // 2. Claude Code 自定义代理
    if connectors_claude {
        let mut claude_dirs = vec![home_dir.join(".claude").join("agents")];
        for ws in workspace_roots.iter().take(8) {
            claude_dirs.push(ws.join(".claude").join("agents"));
        }
        for cdir in claude_dirs {
            if !cdir.is_dir() {
                continue;
            }
            let mut mds: Vec<PathBuf> = fs::read_dir(&cdir)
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
            mds.sort();
            for md in mds.into_iter().take(13) {
                if md
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.eq_ignore_ascii_case("readme.md"))
                    .unwrap_or(false)
                {
                    continue;
                }
                register(parse_frontmatter_agent_md(&md, "Claude"));
            }
        }
    }

    // 3. Codex 自定义角色 (~/.codex/agents/*.toml)
    if connectors_codex {
        let codex_agents_dir = home_dir.join(".codex").join("agents");
        if codex_agents_dir.is_dir() {
            let mut tfs: Vec<PathBuf> = fs::read_dir(&codex_agents_dir)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_file()
                        && p.extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("toml"))
                            .unwrap_or(false)
                })
                .collect();
            tfs.sort();
            for tf in tfs.into_iter().take(13) {
                let Ok(raw_text) = fs::read_to_string(&tf) else {
                    continue;
                };
                let Ok(parsed) = raw_text.parse::<toml::Value>() else {
                    continue;
                };
                let stem = tf
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let rname = parsed
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&stem)
                    .trim()
                    .to_string();
                let rdesc = parsed
                    .get("description")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|| format!("Codex Agent · {}", rname));
                let aid = id_clean_re()
                    .replace_all(&rname.to_lowercase(), "-")
                    .trim_matches('-')
                    .to_string();
                if aid.is_empty() {
                    continue;
                }
                register(Some(CustomAgentConfig {
                    id: aid.clone(),
                    name: sanitize_text(&rname, 28),
                    role_title: sanitize_text(&rdesc, 96),
                    department: DepartmentId::CoreOps,
                    room: RoomId::MainHall,
                    line_badge: "Codex".to_string(),
                    sprite_id: pick_sprite_for_id(&aid, None),
                    codex_role: rname.clone(),
                    match_roles: vec![rname.to_lowercase(), aid.clone(), aid.replace('-', "_")],
                    match_projects: Vec::new(),
                    match_keywords: Vec::new(),
                    profile_path: tf.to_string_lossy().into_owned(),
                    lessons_path: String::new(),
                    hard_redlines: Vec::new(),
                    managed_projects: Vec::new(),
                }));
            }
        }
    }

    // 4. Cursor & OpenCode 自定义代理
    let mut extra_dirs: Vec<(PathBuf, &str)> = Vec::new();
    if connectors_cursor {
        extra_dirs.push((home_dir.join(".cursor").join("agents"), "Cursor"));
        for ws in workspace_roots.iter().take(8) {
            extra_dirs.push((ws.join(".cursor").join("agents"), "Cursor"));
        }
    }
    if connectors_opencode {
        extra_dirs.push((home_dir.join(".opencode").join("agent"), "OpenCode"));
        for ws in workspace_roots.iter().take(8) {
            extra_dirs.push((ws.join(".opencode").join("agent"), "OpenCode"));
        }
    }
    for (adir, tag) in extra_dirs {
        if !adir.is_dir() {
            continue;
        }
        let mut mds: Vec<PathBuf> = fs::read_dir(&adir)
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
        mds.sort();
        for md in mds.into_iter().take(13) {
            if md
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("readme.md"))
                .unwrap_or(false)
            {
                continue;
            }
            register(parse_frontmatter_agent_md(&md, tag));
        }
    }

    order
        .into_iter()
        .take(13)
        .filter_map(|id| by_id.remove(&id))
        .collect()
}

pub fn parse_external_payload_value(
    raw: &Value,
    default_engine: EngineId,
    fallback_ts: f64,
) -> (Vec<(ExternalAgentEvent, f64)>, Vec<(ExternalSpawnLink, f64)>) {
    let mut events = Vec::new();
    let mut links = Vec::new();
    let Some(obj) = raw.as_object() else {
        return (events, links);
    };

    if obj.get("agents").and_then(|v| v.as_array()).is_some() {
        if let Ok(payload) = serde_json::from_value::<ExternalTeamPayload>(raw.clone()) {
            let base_ts = parse_iso_timestamp(payload.updated_at.as_deref(), fallback_ts);
            for mut ev in payload.agents {
                let aid = ev.resolved_id();
                if aid.is_empty() {
                    continue;
                }
                let ev_ts = parse_iso_timestamp(ev.updated_at.as_deref(), base_ts);
                let eng = if ev.engine == EngineId::CustomPush {
                    if payload.engine == EngineId::CustomPush {
                        default_engine
                    } else {
                        payload.engine
                    }
                } else {
                    ev.engine
                };
                ev.agent_id = aid.clone();
                ev.id = aid.clone();
                ev.engine = eng;
                if let Some(ref parent) = ev.spawn_from_agent_id {
                    let p_trim = parent.trim();
                    if !p_trim.is_empty() && p_trim != aid {
                        links.push((
                            ExternalSpawnLink {
                                from_agent_id: p_trim.to_string(),
                                to_agent_id: aid.clone(),
                                status: if ev.work_state == WorkState::Active {
                                    "running".to_string()
                                } else {
                                    "done".to_string()
                                },
                                engine: eng,
                                project_slug: if ev.current_project.is_empty() {
                                    payload.source.clone()
                                } else {
                                    ev.current_project.clone()
                                },
                                updated_at: Some(iso_from_ts(ev_ts)),
                            },
                            ev_ts,
                        ));
                    }
                }
                events.push((ev, ev_ts));
            }
            for lnk in payload.spawn_links {
                if !lnk.from_agent_id.is_empty()
                    && !lnk.to_agent_id.is_empty()
                    && lnk.from_agent_id != lnk.to_agent_id
                {
                    let lts = parse_iso_timestamp(lnk.updated_at.as_deref(), base_ts);
                    links.push((lnk, lts));
                }
            }
        }
        return (events, links);
    }

    if obj.contains_key("agentId") || obj.contains_key("id") {
        if let Ok(mut ev) = serde_json::from_value::<ExternalAgentEvent>(raw.clone()) {
            let aid = ev.resolved_id();
            if !aid.is_empty() {
                let ev_ts = parse_iso_timestamp(ev.updated_at.as_deref(), fallback_ts);
                let eng = if ev.engine == EngineId::CustomPush {
                    default_engine
                } else {
                    ev.engine
                };
                ev.agent_id = aid.clone();
                ev.id = aid.clone();
                ev.engine = eng;
                if let Some(ref parent) = ev.spawn_from_agent_id {
                    let p_trim = parent.trim();
                    if !p_trim.is_empty() && p_trim != aid {
                        links.push((
                            ExternalSpawnLink {
                                from_agent_id: p_trim.to_string(),
                                to_agent_id: aid.clone(),
                                status: if ev.work_state == WorkState::Active {
                                    "running".to_string()
                                } else {
                                    "done".to_string()
                                },
                                engine: eng,
                                project_slug: if ev.current_project.is_empty() {
                                    "feed".to_string()
                                } else {
                                    ev.current_project.clone()
                                },
                                updated_at: Some(iso_from_ts(ev_ts)),
                            },
                            ev_ts,
                        ));
                    }
                }
                events.push((ev, ev_ts));
            }
        }
    }

    (events, links)
}

// [零端口 JSON Feed 采集器] 扫描 ~/.agent-company-hq/feeds/*.json
pub fn collect_json_feeds(
    feeds_dir: &Path,
    health: &mut Vec<DataSourceHealth>,
) -> (Vec<(ExternalAgentEvent, f64)>, Vec<(ExternalSpawnLink, f64)>) {
    if !feeds_dir.is_dir() {
        health.push(DataSourceHealth {
            source_id: "local_json_feeds".to_string(),
            label: "本地 JSON Feed 目录".to_string(),
            engine: EngineId::JsonFeed,
            ok: false,
            record_count: 0,
            schema_hint: "feeds/*.json".to_string(),
            note: "待投放 JSON 文件即可自动接入".to_string(),
        });
        return (Vec::new(), Vec::new());
    }

    let mut files: Vec<PathBuf> = fs::read_dir(feeds_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && !p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with('.'))
                    .unwrap_or(true)
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("json"))
                    .unwrap_or(false)
        })
        .collect();
    files.sort();

    let mut events = Vec::new();
    let mut links = Vec::new();
    let mut file_count = 0usize;

    for jf in files.into_iter().take(40) {
        file_count += 1;
        let mtime = fs::metadata(&jf)
            .and_then(|m| m.modified())
            .map(system_time_to_unix_f64)
            .unwrap_or(0.0);
        let Ok(raw_text) = fs::read_to_string(&jf) else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<Value>(&raw_text) else {
            continue;
        };
        let (evs, lnks) = parse_external_payload_value(&val, EngineId::JsonFeed, mtime);
        events.extend(evs);
        links.extend(lnks);
    }

    health.push(DataSourceHealth {
        source_id: "local_json_feeds".to_string(),
        label: "本地 JSON Feed 目录".to_string(),
        engine: EngineId::JsonFeed,
        ok: file_count > 0,
        record_count: events.len(),
        schema_hint: "feeds/*.json".to_string(),
        note: if file_count > 0 {
            format!("扫描 {} 份文件，识别 {} 个外部状态", file_count, events.len())
        } else {
            "目录就绪，等待外部投递".to_string()
        },
    });

    (events, links)
}

fn is_loopback_host_port(host_port: &str) -> bool {
    let trimmed = host_port.trim();
    if trimmed.is_empty() || trimmed.contains('@') {
        return false;
    }
    let host = if let Some(after_open) = trimmed.strip_prefix('[') {
        match after_open.split_once(']') {
            Some((h, _)) => h,
            None => return false,
        }
    } else if let Some((h, _)) = trimmed.rsplit_once(':') {
        h
    } else {
        trimmed
    };
    matches!(
        host.to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "::1"
    )
}

// [轻量纯 std::net HTTP/1.1 GET] 零新增依赖拉取本地或局域网 JSON 状态端点（不跟随重定向；明文 HTTP 仅允许回环主机携带 Bearer 令牌）
pub fn http_get_json_body_with_auth(
    url: &str,
    timeout: Duration,
    bearer_token: Option<&str>,
) -> Result<String, String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| "纯桌面内置轮询目前支持 http:// 回环或局域网地址".to_string())?;
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if bearer_token.map(|t| !t.is_empty()).unwrap_or(false) && !is_loopback_host_port(host_port) {
        return Err("安全门禁：禁止向非回环明文 HTTP 地址发送 Bearer Token".to_string());
    }
    let addr_str = if host_port.contains(':') {
        host_port.to_string()
    } else {
        format!("{}:80", host_port)
    };
    let sock_addr = addr_str
        .to_socket_addrs()
        .map_err(|e| e.to_string())?
        .next()
        .ok_or_else(|| "无法解析目标主机".to_string())?;

    let mut stream = TcpStream::connect_timeout(&sock_addr, timeout).map_err(|e| e.to_string())?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let auth_line = match bearer_token {
        Some(tok) if !tok.is_empty() => format!("Authorization: Bearer {}\r\n", tok),
        _ => String::new(),
    };
    let req = format!(
        "GET {} HTTP/1.1\r\nHost: {}\r\nAccept: application/json\r\nUser-Agent: AgentCompanyHQ/1.0\r\n{}Connection: close\r\n\r\n",
        path, host_port, auth_line
    );
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;

    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let max_bytes = 1024 * 1024;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() >= max_bytes {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let raw = String::from_utf8_lossy(&buf);
    let Some((headers, body)) = raw.split_once("\r\n\r\n") else {
        return Err("无效 HTTP 响应".to_string());
    };
    let status_line = headers.lines().next().unwrap_or("");
    if !status_line.contains(" 200 ") && !status_line.contains(" 201 ") {
        return Err(format!("HTTP 状态异常: {}", truncate_chars(status_line, 40)));
    }
    if headers.to_lowercase().contains("transfer-encoding: chunked") {
        let mut decoded = String::new();
        let mut cursor = body;
        while let Some((size_hex, after_size)) = cursor.split_once("\r\n") {
            let Ok(sz) = usize::from_str_radix(size_hex.trim(), 16) else {
                break;
            };
            if sz == 0 || after_size.len() < sz {
                break;
            }
            decoded.push_str(&after_size[..sz]);
            cursor = after_size[sz..].trim_start_matches("\r\n");
        }
        return Ok(decoded);
    }
    Ok(body.to_string())
}

fn http_get_json_body(url: &str, timeout: Duration) -> Result<String, String> {
    http_get_json_body_with_auth(url, timeout, None)
}

// [外部 HTTP Pull 只读轮询器]
pub fn collect_http_pull_endpoints(
    endpoints: &[PullEndpointConfig],
    now_ts: f64,
    health: &mut Vec<DataSourceHealth>,
) -> (Vec<(ExternalAgentEvent, f64)>, Vec<(ExternalSpawnLink, f64)>) {
    let mut events = Vec::new();
    let mut links = Vec::new();

    for ep in endpoints {
        if !ep.enabled {
            continue;
        }
        let url = ep.url.trim();
        let timeout = Duration::from_millis(ep.timeout_ms.clamp(300, 3000));
        match http_get_json_body(url, timeout)
            .and_then(|body| serde_json::from_str::<Value>(&body).map_err(|e| e.to_string()))
        {
            Ok(val) => {
                let (evs, lnks) = parse_external_payload_value(&val, EngineId::HttpPull, now_ts);
                let cnt = evs.len();
                events.extend(evs);
                links.extend(lnks);
                health.push(DataSourceHealth {
                    source_id: format!("pull:{}", ep.id),
                    label: format!("Pull · {}", ep.label),
                    engine: EngineId::HttpPull,
                    ok: true,
                    record_count: cnt,
                    schema_hint: truncate_chars(url, 48),
                    note: format!("已同步 {} 位 Agent", cnt),
                });
            }
            Err(err) => {
                health.push(DataSourceHealth {
                    source_id: format!("pull:{}", ep.id),
                    label: format!("Pull · {}", ep.label),
                    engine: EngineId::HttpPull,
                    ok: false,
                    record_count: 0,
                    schema_hint: truncate_chars(url, 48),
                    note: format!("连接降级: {}", truncate_chars(&err, 60)),
                });
            }
        }
    }

    (events, links)
}

pub fn attribute_custom_session(
    role_raw: &str,
    project_slug: &str,
    title: &str,
    roster: &[CustomAgentConfig],
) -> (Option<String>, AttributionMode) {
    let role = role_raw.trim().to_lowercase();
    let slug_l = project_slug.trim().to_lowercase();
    let title_l = title.to_lowercase();

    if !role.is_empty() {
        for ag in roster {
            let match_role = ag.id.eq_ignore_ascii_case(&role)
                || (!ag.codex_role.is_empty() && ag.codex_role.eq_ignore_ascii_case(&role))
                || ag.match_roles.iter().any(|r| !r.trim().is_empty() && r.trim().eq_ignore_ascii_case(&role));
            if match_role {
                return (Some(ag.id.clone()), AttributionMode::ExplicitRole);
            }
        }
    }

    if !slug_l.is_empty() && slug_l != "global" && slug_l != "scratch" {
        for ag in roster {
            let match_proj = ag
                .match_projects
                .iter()
                .chain(ag.managed_projects.iter())
                .any(|p| !p.trim().is_empty() && p.trim().eq_ignore_ascii_case(&slug_l));
            if match_proj {
                return (Some(ag.id.clone()), AttributionMode::ProjectInferred);
            }
        }
    }

    for ag in roster {
        let matched = ag
            .match_keywords
            .iter()
            .any(|k| !k.trim().is_empty() && title_l.contains(&k.trim().to_lowercase()));
        if matched {
            return (Some(ag.id.clone()), AttributionMode::ProjectInferred);
        }
    }

    (None, AttributionMode::Unassigned)
}

pub fn build_custom_agents(
    collector: &mut CompanyDataCollector,
    roster: &[CustomAgentConfig],
    sessions: &[EngineSessionItem],
) -> Vec<AgentEmployee> {
    let mut employees = Vec::with_capacity(roster.len());
    for (idx, cfg) in roster.iter().enumerate() {
        let aid = &cfg.id;
        let profile_doc = if !cfg.profile_path.trim().is_empty() {
            collector.register_doc(
                &format!("agent:{}:profile", aid),
                &format!("{} · 职责规范", cfg.name),
                Path::new(cfg.profile_path.trim()),
            )
        } else {
            None
        };
        let lessons_path = Path::new(cfg.lessons_path.trim());
        let lessons_doc = if !cfg.lessons_path.trim().is_empty() {
            collector.register_doc(
                &format!("agent:{}:lessons", aid),
                &format!("{} · 经验与状态", cfg.name),
                lessons_path,
            )
        } else {
            None
        };

        let (lessons_exists, lessons_bytes) = if !cfg.lessons_path.trim().is_empty() {
            match fs::metadata(lessons_path) {
                Ok(m) if m.is_file() => (true, m.len()),
                _ => (false, 0),
            }
        } else {
            (false, 0)
        };
        let lessons_headlines = if lessons_exists
            && lessons_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
        {
            fs::read(lessons_path)
                .ok()
                .map(|b| h2_heading_re().find_iter(&String::from_utf8_lossy(&b)).count())
                .unwrap_or(0)
        } else {
            0
        };

        let owned: Vec<&EngineSessionItem> = sessions
            .iter()
            .filter(|s| s.mapped_agent_id.as_deref() == Some(aid.as_str()))
            .collect();
        let recent_24h: Vec<&&EngineSessionItem> =
            owned.iter().filter(|s| s.minutes_ago <= 1440.0).collect();
        let latest = owned
            .iter()
            .copied()
            .find(|s| s.work_state == WorkState::Active)
            .or_else(|| owned.first().copied());

        let mut work_state = WorkState::Idle;
        let mut active_engine: Option<EngineId> = None;
        let mut bubble = "待命中".to_string();
        let mut cur_proj = String::new();
        let mut ev_at: Option<String> = None;
        let mut ev_note = "24h 内暂无直接归属会话".to_string();

        if lessons_bytes > 12288 {
            work_state = WorkState::Alert;
            bubble = "经验库超 12KB!".to_string();
            ev_note = format!("经验文档已达 {} B，超过 12,288 B 上限", lessons_bytes);
        }

        if let Some(lat) = latest {
            active_engine = Some(lat.engine);
            cur_proj = lat.project_slug.clone();
            ev_at = Some(lat.updated_at.clone());
            let attr_cn = match lat.attribution {
                AttributionMode::ExplicitRole => "显式角色",
                AttributionMode::ProjectInferred => "目录推断",
                AttributionMode::Unassigned => "未归属",
            };
            if lat.work_state == WorkState::Active {
                if work_state != WorkState::Alert {
                    work_state = WorkState::Active;
                }
                bubble = format!("{} 执行中", lat.project_slug);
                ev_note = format!(
                    "{} · 执行中 ({} · {})",
                    lat.engine.as_str(),
                    lat.evidence_kind,
                    attr_cn
                );
            } else if lat.minutes_ago <= 1440.0 {
                if work_state != WorkState::Alert {
                    work_state = WorkState::Recent;
                }
                let mins = lat.minutes_ago as i64;
                let t_label = if mins < 1 {
                    "刚刚".to_string()
                } else if mins < 60 {
                    format!("{}m 前", mins)
                } else {
                    format!("{}h 前", mins / 60)
                };
                let done_tag = if lat.evidence_kind.contains("turn_done") {
                    "已结束"
                } else {
                    "最近更新"
                };
                bubble = format!("{} · {}", lat.project_slug, t_label);
                ev_note = format!(
                    "{} · {}{} ({})",
                    lat.engine.as_str(),
                    t_label,
                    done_tag,
                    attr_cn
                );
            } else {
                ev_note = format!(
                    "最近记录 {} 天前 ({} · {})",
                    (lat.minutes_ago / 1440.0).floor() as i64,
                    lat.project_slug,
                    attr_cn
                );
            }
        }

        let mut managed = cfg.managed_projects.clone();
        for p in &cfg.match_projects {
            if !managed.contains(p) {
                managed.push(p.clone());
            }
        }

        employees.push(AgentEmployee {
            id: aid.clone(),
            name: if cfg.name.is_empty() {
                aid.clone()
            } else {
                cfg.name.clone()
            },
            role_title: if cfg.role_title.is_empty() {
                format!("自定义 Agent · {}", aid)
            } else {
                cfg.role_title.clone()
            },
            department: cfg.department,
            room: cfg.room,
            line_badge: if cfg.line_badge.is_empty() {
                format!("{:02}", idx + 1)
            } else {
                cfg.line_badge.clone()
            },
            sprite_id: pick_sprite_for_id(aid, Some(&cfg.sprite_id)),
            desk_grid_x: ((idx % 4) + 1) as i32,
            desk_grid_y: ((idx / 4) + 2) as i32,
            codex_role: if cfg.codex_role.is_empty() {
                aid.replace('-', "_")
            } else {
                cfg.codex_role.clone()
            },
            work_state,
            active_engine,
            bubble_text: bubble,
            current_project: cur_proj,
            evidence_at: ev_at,
            evidence_note: ev_note,
            sessions_24h: recent_24h.len(),
            tokens_24h: recent_24h.iter().map(|s| s.tokens_used).sum(),
            lessons_bytes,
            lessons_limit_bytes: 12288,
            lessons_headline_count: lessons_headlines,
            profile_doc_id: profile_doc,
            lessons_doc_id: lessons_doc,
            external_url: None,
            checklist: AgentChecklist {
                mandatory_prechecks: Vec::new(),
                mandatory_deliverables: Vec::new(),
                hard_redlines: cfg.hard_redlines.clone(),
            },
            managed_projects: managed,
        });
    }
    employees
}

// [统一融合层] 将 HTTP Push / JSON Feed / HTTP Pull 外部事件融合进现有工位或自动扩容新员工
#[allow(clippy::type_complexity)]
pub fn apply_external_events(
    agents: Vec<AgentEmployee>,
    mut sessions: Vec<EngineSessionItem>,
    spawn_links: Vec<SpawnLinkItem>,
    external_events: Vec<(ExternalAgentEvent, f64)>,
    external_links: Vec<(ExternalSpawnLink, f64)>,
    now_ts: f64,
) -> (
    Vec<AgentEmployee>,
    Vec<EngineSessionItem>,
    Vec<SpawnLinkItem>,
    usize,
    HashMap<EngineId, EngineMetrics>,
) {
    if external_events.is_empty() && external_links.is_empty() {
        return (agents, sessions, spawn_links, 0, HashMap::new());
    }

    let mut ordered_ids: Vec<String> = agents.iter().map(|a| a.id.clone()).collect();
    let mut by_id: HashMap<String, AgentEmployee> =
        agents.into_iter().map(|a| (a.id.clone(), a)).collect();
    let mut extra_links: Vec<SpawnLinkItem> = Vec::new();
    let mut metrics_by_engine: HashMap<EngineId, EngineMetrics> = HashMap::new();

    let mut latest_by_agent: HashMap<String, (ExternalAgentEvent, f64)> = HashMap::new();
    let mut ext_order: Vec<String> = Vec::new();
    for (ev, ts) in external_events {
        let aid = ev.resolved_id();
        if aid.is_empty() {
            continue;
        }
        match latest_by_agent.get(&aid) {
            Some((_, prev_ts)) if ts < *prev_ts => {}
            Some(_) => {
                latest_by_agent.insert(aid, (ev, ts));
            }
            None => {
                ext_order.push(aid.clone());
                latest_by_agent.insert(aid, (ev, ts));
            }
        }
    }

    let external_cnt = latest_by_agent.len();
    for aid in ext_order {
        let Some((ev, ts)) = latest_by_agent.get(&aid) else {
            continue;
        };
        let age_sec = (now_ts - *ts).max(0.0);
        let mins_ago = round1(age_sec / 60.0);
        let ttl_s = ev.ttl_seconds.max(30) as f64;

        let eff_state = if ev.work_state == WorkState::Alert {
            WorkState::Alert
        } else if ev.work_state == WorkState::Active && age_sec <= ttl_s {
            WorkState::Active
        } else if mins_ago <= 1440.0
            && matches!(ev.work_state, WorkState::Active | WorkState::Recent)
        {
            WorkState::Recent
        } else {
            WorkState::Idle
        };

        let metric = metrics_by_engine.entry(ev.engine).or_insert_with(|| {
            let lbl = match ev.engine {
                EngineId::CustomPush => "HTTP Push / SDK",
                EngineId::JsonFeed => "JSON File Feed",
                EngineId::HttpPull => "HTTP Pull 轮询",
                EngineId::Paperclip => "Paperclip 只读",
                EngineId::Cursor => "Cursor",
                EngineId::OpenCode => "OpenCode",
                _ => ev.engine.as_str(),
            };
            EngineMetrics {
                engine: ev.engine,
                label: lbl.to_string(),
                total_sessions: 0,
                active_5m: 0,
                active_24h: 0,
                tokens_24h: 0,
                skill_count: 0,
                mcp_count: 0,
                available: true,
                note: "外部通用接口接入".to_string(),
            }
        });
        metric.total_sessions += 1;
        if eff_state == WorkState::Active {
            metric.active_5m += 1;
        }
        if mins_ago <= 1440.0 {
            metric.active_24h += 1;
            metric.tokens_24h += ev.tokens_used.max(0);
        }

        let bubble_clean = sanitize_text(&ev.bubble_text, 42);
        let bubble = if !bubble_clean.is_empty() {
            bubble_clean
        } else if eff_state == WorkState::Active && !ev.current_project.is_empty() {
            format!("{} 执行中", ev.current_project)
        } else {
            "外部接口在线".to_string()
        };
        let src_badge = if ev.evidence_kind.starts_with("route_gate:") {
            "路由实证"
        } else {
            "外部实证"
        };
        let t_lbl = if age_sec < 60.0 {
            "刚刚".to_string()
        } else if mins_ago < 60.0 {
            format!("{}m 前", mins_ago as i64)
        } else {
            format!("{}h 前", (mins_ago as i64) / 60)
        };
        let ev_note = if eff_state == WorkState::Active {
            format!("{} · 执行中 ({} · {})", ev.engine.as_str(), ev.evidence_kind, src_badge)
        } else {
            format!("{} · {} ({} · {})", ev.engine.as_str(), t_lbl, ev.evidence_kind, src_badge)
        };

        if let Some(existing) = by_id.get_mut(&aid) {
            let existing_ts = parse_iso_timestamp(existing.evidence_at.as_deref(), 0.0);
            let should_override = matches!(eff_state, WorkState::Active | WorkState::Alert)
                || matches!(existing.work_state, WorkState::Idle | WorkState::Unknown)
                || (eff_state == WorkState::Recent
                    && existing.work_state == WorkState::Recent
                    && *ts >= existing_ts);
            if should_override {
                existing.work_state = eff_state;
                existing.active_engine = Some(ev.engine);
                existing.bubble_text = bubble;
                if !ev.current_project.is_empty() {
                    existing.current_project = ev.current_project.clone();
                }
                existing.evidence_at = Some(iso_from_ts(*ts));
                existing.evidence_note = ev_note;
                if ev.external_url.is_some() {
                    existing.external_url = ev.external_url.clone();
                }
                if mins_ago <= 1440.0 {
                    existing.sessions_24h += 1;
                    existing.tokens_24h += ev.tokens_used.max(0);
                }
            }
        } else {
            let room = ev.room.unwrap_or(RoomId::MainHall);
            let dept = ev.department.unwrap_or(match room {
                RoomId::GameStudio => DepartmentId::GameStudio,
                RoomId::MainHall => DepartmentId::CoreOps,
            });
            let new_emp = AgentEmployee {
                id: aid.clone(),
                name: sanitize_text(ev.name.as_deref().unwrap_or(&aid), 28),
                role_title: sanitize_text(
                    ev.role_title
                        .as_deref()
                        .unwrap_or(&format!("外部接入 Agent · {}", ev.engine.as_str())),
                    96,
                ),
                department: dept,
                room,
                line_badge: sanitize_text(ev.line_badge.as_deref().unwrap_or("EXT"), 12),
                sprite_id: pick_sprite_for_id(&aid, ev.sprite_id.as_deref()),
                desk_grid_x: 1,
                desk_grid_y: 3,
                codex_role: aid.clone(),
                work_state: eff_state,
                active_engine: Some(ev.engine),
                bubble_text: bubble,
                current_project: ev.current_project.clone(),
                evidence_at: Some(iso_from_ts(*ts)),
                evidence_note: ev_note,
                sessions_24h: usize::from(mins_ago <= 1440.0),
                tokens_24h: if mins_ago <= 1440.0 {
                    ev.tokens_used.max(0)
                } else {
                    0
                },
                lessons_bytes: 0,
                lessons_limit_bytes: 12288,
                lessons_headline_count: 0,
                profile_doc_id: None,
                lessons_doc_id: None,
                external_url: ev.external_url.clone(),
                checklist: AgentChecklist {
                    mandatory_prechecks: Vec::new(),
                    mandatory_deliverables: Vec::new(),
                    hard_redlines: ev.hard_redlines.iter().take(8).cloned().collect(),
                },
                managed_projects: ev.managed_projects.iter().take(8).cloned().collect(),
            };
            by_id.insert(aid.clone(), new_emp);
            ordered_ids.push(aid.clone());
        }

        let session_title = if !ev.session_title.is_empty() {
            ev.session_title.clone()
        } else if !ev.bubble_text.is_empty() {
            ev.bubble_text.clone()
        } else {
            format!("{} 外部任务", ev.name.as_deref().unwrap_or(&aid))
        };
        sessions.push(EngineSessionItem {
            id: format!("{}:{}", ev.engine.as_str(), truncate_chars(&aid, 14)),
            engine: ev.engine,
            title: sanitize_text(&session_title, 58),
            model: sanitize_text(
                if ev.model.is_empty() {
                    ev.engine.as_str()
                } else {
                    &ev.model
                },
                40,
            ),
            project_slug: if ev.current_project.is_empty() {
                "external".to_string()
            } else {
                ev.current_project.clone()
            },
            cwd_short: format!("{}/{}", ev.engine.as_str(), aid),
            agent_role_raw: aid.clone(),
            mapped_agent_id: Some(aid.clone()),
            attribution: AttributionMode::ExplicitRole,
            work_state: eff_state,
            evidence_kind: if ev.evidence_kind.is_empty() {
                ev.engine.as_str().to_string()
            } else {
                ev.evidence_kind.clone()
            },
            updated_at: iso_from_ts(*ts),
            minutes_ago: mins_ago,
            tokens_used: ev.tokens_used.max(0),
            spawned_children: 0,
            category: crate::models::SessionCategory::Other,
        });
    }

    for (lnk, lts) in external_links {
        if by_id.contains_key(&lnk.from_agent_id)
            && by_id.contains_key(&lnk.to_agent_id)
            && lnk.from_agent_id != lnk.to_agent_id
        {
            extra_links.push(SpawnLinkItem {
                parent_session_id: format!(
                    "{}:{}",
                    lnk.engine.as_str(),
                    truncate_chars(&lnk.from_agent_id, 12)
                ),
                child_session_id: format!(
                    "{}:{}",
                    lnk.engine.as_str(),
                    truncate_chars(&lnk.to_agent_id, 12)
                ),
                from_agent_id: lnk.from_agent_id,
                to_agent_id: lnk.to_agent_id,
                status: lnk.status,
                engine: lnk.engine,
                project_slug: if lnk.project_slug.is_empty() {
                    "external".to_string()
                } else {
                    lnk.project_slug
                },
                updated_at: iso_from_ts(lts),
            });
        }
    }

    sessions.sort_by(|a, b| {
        a.minutes_ago
            .partial_cmp(&b.minutes_ago)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut merged_links = extra_links;
    merged_links.extend(spawn_links);
    merged_links.truncate(30);

    let merged_agents: Vec<AgentEmployee> = ordered_ids
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect();
    (
        merged_agents,
        sessions,
        merged_links,
        external_cnt,
        metrics_by_engine,
    )
}
