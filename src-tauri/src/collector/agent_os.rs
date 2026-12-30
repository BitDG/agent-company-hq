// [Agent OS & 公司资产采集器] 冻结台账、三端 Skills、脱敏 MCP、复盘墙/Git、文档预算、游戏模块与 13 员工画像

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use chrono::{DateTime, Local, Utc};
use regex::Regex;
use serde_json::Value;

use crate::collector::{
    system_time_to_unix_f64, truncate_chars, CompanyDataCollector, ROSTER_LAYOUT,
};
use crate::models::{
    AgentChecklist, AgentEmployee, DataSourceHealth, DocBudgetItem, EngineId, EngineSessionItem,
    GameStudioModuleItem, GitCommitItem, McpServerItem, ProjectSpecItem, ProjectZone, RetroDomain,
    RetroLogItem, SkillMatrixItem, WorkState,
};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn skill_name_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^name:\s*(.+)$").expect("valid skill name regex"))
}

fn skill_desc_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^description:\s*(.+)$").expect("valid skill desc regex"))
}

fn h2_heading_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^##\s+").expect("valid h2 regex"))
}

fn read_text_lossy(path: &Path) -> Option<String> {
    fs::read(path)
        .ok()
        .map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn read_head_lossy(path: &Path, max_bytes: usize) -> Option<String> {
    let mut fh = File::open(path).ok()?;
    let mut buf = vec![0u8; max_bytes];
    let n = fh.read(&mut buf).ok()?;
    buf.truncate(n);
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn json_str(obj: &Value, key: &str, default: &str) -> String {
    obj.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| default.to_string())
}

fn file_size_if_exists(path: &Path) -> (bool, u64) {
    match fs::metadata(path) {
        Ok(meta) if meta.is_file() => (true, meta.len()),
        _ => (false, 0),
    }
}

pub fn load_freeze_registry(
    collector: &mut CompanyDataCollector,
) -> (Vec<ProjectSpecItem>, HashMap<String, String>) {
    let reg_path = collector
        .agent_os_root
        .join("orchestrator")
        .join("FREEZE_REGISTRY.json");
    let Some(raw) = read_text_lossy(&reg_path) else {
        return (Vec::new(), HashMap::new());
    };
    let Ok(data) = serde_json::from_str::<Value>(&raw) else {
        return (Vec::new(), HashMap::new());
    };

    let mut projects: Vec<ProjectSpecItem> = Vec::new();
    let mut slug_to_owner: HashMap<String, String> = HashMap::new();

    // 1. 保留游戏研发团队项目
    if let Some(arr) = data
        .get("preserved_game_studio")
        .and_then(|v| v.get("projects"))
        .and_then(|v| v.as_array())
    {
        for p in arr {
            let slug = json_str(p, "slug", "");
            let raw_path = PathBuf::from(json_str(p, "path", ""));
            let agents_md = raw_path.join("AGENTS.md");
            let spec_id = collector
                .register_doc(
                    &format!("proj:{}", slug),
                    &format!("{} · AGENTS.md", slug),
                    &agents_md,
                )
                .or_else(|| {
                    collector.register_doc(
                        &format!("proj:{}", slug),
                        &format!("{} · PROJECT_TEAM_SPEC", slug),
                        &raw_path.join("docs").join("PROJECT_TEAM_SPEC.md"),
                    )
                });
            slug_to_owner.insert(slug.to_lowercase(), "game-line-a".to_string());
            let (has_agents_md, agents_bytes) = file_size_if_exists(&agents_md);
            projects.push(ProjectSpecItem {
                slug,
                path_display: raw_path.to_string_lossy().replace('\\', "/"),
                zone: ProjectZone::GameStudio,
                priority: json_str(p, "priority", "P0"),
                owner_agent_id: "game-line-a".to_string(),
                status: json_str(p, "status", "active_game_studio"),
                focus_or_reason: json_str(p, "focus", ""),
                has_agents_md,
                agents_bytes,
                spec_doc_id: spec_id,
                sessions_24h: 0,
                tokens_24h: 0,
            });
        }
    }

    // 2. 活跃非游戏项目
    if let Some(arr) = data
        .get("active_non_game_projects")
        .and_then(|v| v.as_array())
    {
        for p in arr {
            let slug = json_str(p, "slug", "");
            let owner = json_str(p, "agent", "chief-orchestrator");
            let raw_path = PathBuf::from(json_str(p, "path", ""));
            let agents_md = raw_path.join("AGENTS.md");
            let readme_md = raw_path.join("README.md");
            let spec_id = collector
                .register_doc(
                    &format!("proj:{}", slug),
                    &format!("{} · AGENTS.md", slug),
                    &agents_md,
                )
                .or_else(|| {
                    collector.register_doc(
                        &format!("proj:{}", slug),
                        &format!("{} · README.md", slug),
                        &readme_md,
                    )
                });
            slug_to_owner.insert(slug.to_lowercase(), owner.clone());
            let (has_agents_md, agents_bytes) = file_size_if_exists(&agents_md);
            projects.push(ProjectSpecItem {
                slug,
                path_display: raw_path.to_string_lossy().replace('\\', "/"),
                zone: ProjectZone::ActiveNonGame,
                priority: json_str(p, "priority", "P1"),
                owner_agent_id: owner,
                status: json_str(p, "status", "active"),
                focus_or_reason: json_str(p, "focus", ""),
                has_agents_md,
                agents_bytes,
                spec_doc_id: spec_id,
                sessions_24h: 0,
                tokens_24h: 0,
            });
        }
    }

    // 3. 2027 物理冻结项目
    if let Some(arr) = data.get("frozen_projects").and_then(|v| v.as_array()) {
        for p in arr {
            let slug = json_str(p, "slug", "");
            let raw_path = PathBuf::from(json_str(p, "path", ""));
            let agents_md = raw_path.join("AGENTS.md");
            let spec_id = collector.register_doc(
                &format!("proj:{}", slug),
                &format!("{} · AGENTS.md", slug),
                &agents_md,
            );
            let (has_agents_md, agents_bytes) = file_size_if_exists(&agents_md);
            projects.push(ProjectSpecItem {
                slug,
                path_display: raw_path.to_string_lossy().replace('\\', "/"),
                zone: ProjectZone::Frozen,
                priority: "FROZEN".to_string(),
                owner_agent_id: "personal-strategy".to_string(),
                status: "frozen_2027".to_string(),
                focus_or_reason: json_str(p, "reason", ""),
                has_agents_md,
                agents_bytes,
                spec_doc_id: spec_id,
                sessions_24h: 0,
                tokens_24h: 0,
            });
        }
    }

    (projects, slug_to_owner)
}

fn categorize_skill(skill_name: &str) -> &'static str {
    let low = skill_name.to_lowercase();
    if low.starts_with("taptap-") {
        return "TapTap 发行运营";
    }
    if low.starts_with("short-drama-") || low.starts_with("sw-") {
        return "剧本与短剧创作";
    }
    if [
        "sprite", "art", "3d", "hunyuan", "blender", "pixel", "cinema", "video", "ui", "frontend",
    ]
    .iter()
    .any(|k| low.contains(k))
    {
        return "美术/视觉/前端";
    }
    if [
        "agent",
        "token",
        "workflow",
        "swarm",
        "repo",
        "visual-verify",
        "prompt",
    ]
    .iter()
    .any(|k| low.contains(k))
    {
        return "Agent 编排与效率";
    }
    "通用与开发工具"
}

pub fn collect_skills(
    collector: &mut CompanyDataCollector,
    ag_root: Option<&Path>,
    health: &mut Vec<DataSourceHealth>,
    include_cursor: bool,
) -> (Vec<SkillMatrixItem>, HashMap<EngineId, usize>) {
    let mut dirs: Vec<(EngineId, PathBuf, bool)> = vec![
        (EngineId::Codex, collector.home_dir.join(".codex").join("skills"), false),
        (EngineId::Claude, collector.home_dir.join(".claude").join("skills"), false),
        (EngineId::Cursor, collector.home_dir.join(".cursor").join("skills"), false),
        (EngineId::Cursor, collector.home_dir.join(".cursor").join("skills-cursor"), true),
    ];
    if let Some(root) = ag_root {
        dirs.push((EngineId::Antigravity, root.join("config").join("skills"), false));
        dirs.push((
            EngineId::Antigravity,
            root.join("antigravity-acp").join("builtin").join("skills"),
            true,
        ));
    }
    if include_cursor {
        dirs.extend(crate::collector::integrations::collect_cursor_skills(
            &collector.home_dir,
        ));
    }

    let mut by_name: HashMap<String, SkillMatrixItem> = HashMap::new();
    let mut engine_counts: HashMap<EngineId, usize> = HashMap::from([
        (EngineId::Codex, 0),
        (EngineId::Antigravity, 0),
        (EngineId::Claude, 0),
        (EngineId::Cursor, 0),
    ]);

    for (engine, sdir, is_builtin) in dirs {
        if !sdir.is_dir() {
            continue;
        }
        let mut subdirs: Vec<PathBuf> = fs::read_dir(&sdir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .collect();
        subdirs.sort();

        for item in subdirs {
            if !item.is_dir() {
                continue;
            }
            let folder_name = item
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if folder_name.starts_with('.') {
                continue;
            }
            let skill_md = item.join("SKILL.md");
            if !skill_md.is_file() {
                continue;
            }

            *engine_counts.entry(engine).or_insert(0) += 1;

            let mut name = folder_name;
            let mut desc = String::new();
            if let Some(head) = read_head_lossy(&skill_md, 3200) {
                let head_slice = truncate_chars(&head, 1600);
                if let Some(caps) = skill_name_regex().captures(&head_slice) {
                    if let Some(m) = caps.get(1) {
                        let parsed = m.as_str().trim().trim_matches(|c| c == '"' || c == '\'');
                        if !parsed.is_empty() {
                            name = parsed.to_string();
                        }
                    }
                }
                if let Some(caps) = skill_desc_regex().captures(&head_slice) {
                    if let Some(m) = caps.get(1) {
                        desc = m
                            .as_str()
                            .trim()
                            .trim_matches(|c| c == '"' || c == '\'')
                            .to_string();
                    }
                }
            }

            let key = name.to_lowercase();
            let doc_id =
                collector.register_doc(&format!("skill:{}", key), &format!("Skill · {}", name), &skill_md);

            if let Some(existing) = by_name.get_mut(&key) {
                if !existing.engines.contains(&engine) {
                    existing.engines.push(engine);
                }
                if (existing.description.is_empty() || existing.description == "（未填写 description）")
                    && !desc.is_empty()
                {
                    existing.description = truncate_chars(&desc, 160);
                }
            } else {
                let desc_final = if desc.is_empty() {
                    "（未填写 description）".to_string()
                } else {
                    truncate_chars(&desc, 160)
                };
                by_name.insert(
                    key,
                    SkillMatrixItem {
                        category: categorize_skill(&name).to_string(),
                        name,
                        description: desc_final,
                        engines: vec![engine],
                        is_builtin,
                        has_conflict: false,
                        doc_id,
                    },
                );
            }
        }
    }

    let mut items: Vec<SkillMatrixItem> = by_name.into_values().collect();
    items.sort_by(|a, b| {
        b.engines
            .len()
            .cmp(&a.engines.len())
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    health.push(DataSourceHealth {
        source_id: "skills_dirs".to_string(),
        label: "多端 Skills 目录".to_string(),
        engine: EngineId::AgentOs,
        ok: true,
        record_count: items.len(),
        schema_hint: String::new(),
        note: format!(
            "Codex {} · AG {} · Claude {} · Cursor {}",
            engine_counts.get(&EngineId::Codex).unwrap_or(&0),
            engine_counts.get(&EngineId::Antigravity).unwrap_or(&0),
            engine_counts.get(&EngineId::Claude).unwrap_or(&0),
            engine_counts.get(&EngineId::Cursor).unwrap_or(&0),
        ),
    });

    (items, engine_counts)
}

pub fn collect_mcps(
    collector: &CompanyDataCollector,
    ag_root: Option<&Path>,
    health: &mut Vec<DataSourceHealth>,
    workspace_roots: &[PathBuf],
    include_claude: bool,
    include_cursor: bool,
) -> (Vec<McpServerItem>, HashMap<EngineId, usize>) {
    let mut merged: HashMap<String, McpServerItem> = HashMap::new();
    let mut counts: HashMap<EngineId, usize> = HashMap::from([
        (EngineId::Codex, 0),
        (EngineId::Antigravity, 0),
        (EngineId::Claude, 0),
        (EngineId::Cursor, 0),
        (EngineId::T3, 0),
    ]);

    let mut add_mcp = |name: &str,
                       engine: EngineId,
                       command: &str,
                       transport: &str,
                       enabled: bool,
                       source_label: &str| {
        *counts.entry(engine).or_insert(0) += 1;
        let key = name.to_lowercase();
        let cmd_safe = if command.is_empty() {
            transport.to_string()
        } else {
            Path::new(command)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| command.to_string())
        };
        if let Some(existing) = merged.get_mut(&key) {
            if !existing.engines.contains(&engine) {
                existing.engines.push(engine);
            }
        } else {
            merged.insert(
                key,
                McpServerItem {
                    name: name.to_string(),
                    engines: vec![engine],
                    command: truncate_chars(&cmd_safe, 48),
                    transport: transport.to_string(),
                    enabled,
                    source_label: source_label.to_string(),
                },
            );
        }
    };

    // 1. ~/.codex/config.toml（仅解析白名单字段，绝不读 env/headers）
    let codex_toml = collector.home_dir.join(".codex").join("config.toml");
    if let Some(raw) = read_text_lossy(&codex_toml) {
        let stripped = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
        let mut parsed_via_toml = false;
        if let Ok(parsed) = toml::from_str::<toml::Value>(stripped) {
            if let Some(servers) = parsed.get("mcp_servers").and_then(|v| v.as_table()) {
                parsed_via_toml = true;
                for (sname, cfg) in servers {
                    let Some(tbl) = cfg.as_table() else {
                        continue;
                    };
                    let cmd = tbl
                        .get("command")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let url = tbl.get("url").and_then(|v| v.as_str()).unwrap_or("");
                    let transport = if !url.is_empty() { "http/sse" } else { "stdio" };
                    let disabled = tbl
                        .get("disabled")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    add_mcp(
                        sname,
                        EngineId::Codex,
                        if cmd.is_empty() { "remote-endpoint" } else { cmd },
                        transport,
                        !disabled,
                        "~/.codex/config.toml",
                    );
                }
            }
        }
        // 兜底：若文件其他段含非标准 TOML 语法，仅按白名单解析 [mcp_servers.<name>] 的 command/url/disabled
        if !parsed_via_toml {
            let mut current_server: Option<String> = None;
            let mut entries: HashMap<String, (String, String, bool)> = HashMap::new();
            for line in stripped.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                if trimmed.starts_with('[') && trimmed.ends_with(']') {
                    let header = trimmed[1..trimmed.len() - 1].trim();
                    if let Some(rest) = header.strip_prefix("mcp_servers.") {
                        if !rest.contains('.') {
                            let sname = rest.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
                            if !sname.is_empty() {
                                entries.entry(sname.clone()).or_insert_with(|| (String::new(), String::new(), false));
                                current_server = Some(sname);
                                continue;
                            }
                        }
                    }
                    current_server = None;
                    continue;
                }
                if let Some(ref sname) = current_server {
                    if let Some((k, v)) = trimmed.split_once('=') {
                        let key = k.trim();
                        let val = v.trim();
                        if let Some(rec) = entries.get_mut(sname) {
                            match key {
                                "command" => {
                                    rec.0 = val.trim_matches(|c| c == '"' || c == '\'').to_string();
                                }
                                "url" => {
                                    rec.1 = val.trim_matches(|c| c == '"' || c == '\'').to_string();
                                }
                                "disabled" => {
                                    rec.2 = val.starts_with("true");
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
            for (sname, (cmd, url, disabled)) in entries {
                let transport = if !url.is_empty() { "http/sse" } else { "stdio" };
                add_mcp(
                    &sname,
                    EngineId::Codex,
                    if cmd.is_empty() { "remote-endpoint" } else { &cmd },
                    transport,
                    !disabled,
                    "~/.codex/config.toml",
                );
            }
        }
    }

    // 2. Antigravity mcp_config.json
    let mut ag_mcp_files: Vec<(PathBuf, &str)> = vec![(
        collector
            .home_dir
            .join(".gemini")
            .join("antigravity")
            .join("mcp_config.json"),
        "~/.gemini/antigravity/mcp_config.json",
    )];
    if let Some(root) = ag_root {
        ag_mcp_files.push((
            root.join("config").join("mcp_config.json"),
            "t3-antigravity/mcp_config.json",
        ));
    }
    for (fpath, slabel) in ag_mcp_files {
        let (exists, size) = file_size_if_exists(&fpath);
        if !exists || size == 0 {
            continue;
        }
        if let Some(raw) = read_text_lossy(&fpath) {
            if let Ok(data) = serde_json::from_str::<Value>(&raw) {
                let servers = data
                    .get("mcpServers")
                    .or_else(|| data.get("servers"))
                    .and_then(|v| v.as_object());
                if let Some(map) = servers {
                    for (sname, cfg) in map {
                        let Some(obj) = cfg.as_object() else {
                            continue;
                        };
                        let cmd = obj.get("command").and_then(|v| v.as_str()).unwrap_or("");
                        let url = obj
                            .get("serverUrl")
                            .or_else(|| obj.get("url"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let transport = if !url.is_empty() { "http/sse" } else { "stdio" };
                        let disabled = obj
                            .get("disabled")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        add_mcp(
                            sname,
                            EngineId::Antigravity,
                            if cmd.is_empty() { "remote-endpoint" } else { cmd },
                            transport,
                            !disabled,
                            slabel,
                        );
                    }
                }
            }
        }
    }

    // 3. T3 Code 内置 + 额外 MCP 配置
    add_mcp(
        "t3-code",
        EngineId::T3,
        "t3-acp-bridge",
        "builtin-mcp",
        true,
        "T3 Code 内置编排",
    );
    let extras: Vec<(PathBuf, EngineId, &str)> = vec![
        (
            collector
                .home_dir
                .join(".t3")
                .join("userdata")
                .join("gflow-mcp.json"),
            EngineId::T3,
            "~/.t3/userdata/gflow-mcp.json",
        ),
        (
            collector.vibespace_root.join(".mcp.json"),
            EngineId::AgentOs,
            "<workspace>/.mcp.json",
        ),
        (
            collector.home_dir.join(".cursor").join("mcp.json"),
            EngineId::Cursor,
            "~/.cursor/mcp.json",
        ),
    ];
    for (extra_file, engine_id, slabel) in extras {
        let (exists, size) = file_size_if_exists(&extra_file);
        if !exists || size == 0 {
            continue;
        }
        if let Some(raw) = read_text_lossy(&extra_file) {
            if let Ok(data) = serde_json::from_str::<Value>(&raw) {
                let servers = data
                    .get("mcpServers")
                    .or_else(|| data.get("servers"))
                    .and_then(|v| v.as_object());
                if let Some(map) = servers {
                    for (sname, cfg) in map {
                        let cmd = cfg
                            .as_object()
                            .and_then(|o| o.get("command"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("stdio");
                        add_mcp(sname, engine_id, cmd, "stdio", true, slabel);
                    }
                }
            }
        }
    }

    for (srv_name, eng, cmd, transport, enabled, slabel) in
        crate::collector::integrations::collect_extra_mcps(
            &collector.home_dir,
            workspace_roots,
            include_claude,
            include_cursor,
        )
    {
        add_mcp(&srv_name, eng, &cmd, &transport, enabled, &slabel);
    }

    let mut items: Vec<McpServerItem> = merged.into_values().collect();
    items.sort_by(|a, b| {
        b.engines
            .len()
            .cmp(&a.engines.len())
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    health.push(DataSourceHealth {
        source_id: "mcp_configs".to_string(),
        label: "MCP 机房台账（脱敏）".to_string(),
        engine: EngineId::AgentOs,
        ok: true,
        record_count: items.len(),
        schema_hint: String::new(),
        note: format!(
            "Codex {} · AG {} · Claude {} · Cursor {} · T3 {}",
            counts.get(&EngineId::Codex).unwrap_or(&0),
            counts.get(&EngineId::Antigravity).unwrap_or(&0),
            counts.get(&EngineId::Claude).unwrap_or(&0),
            counts.get(&EngineId::Cursor).unwrap_or(&0),
            counts.get(&EngineId::T3).unwrap_or(&0),
        ),
    });

    (items, counts)
}

fn list_md_files_desc(dir: &Path) -> Vec<PathBuf> {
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

fn first_non_empty_line_summary(path: &Path, fallback: &str) -> String {
    read_text_lossy(path)
        .and_then(|text| {
            text.lines()
                .find(|l| !l.trim().is_empty())
                .map(|l| l.trim_matches(|c| c == '#' || c == ' ').trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

pub fn collect_retros_and_git(
    collector: &mut CompanyDataCollector,
) -> (Vec<RetroLogItem>, Vec<GitCommitItem>) {
    let mut retros: Vec<RetroLogItem> = Vec::new();

    let ao_retro = collector.agent_os_root.join("retro-logs");
    for md in list_md_files_desc(&ao_retro).into_iter().take(15) {
        let stem = md
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        if let Some(doc_id) = collector.register_doc(
            &format!("retro:ao:{}", stem),
            &format!("Agent OS 复盘 · {}", stem),
            &md,
        ) {
            let first_line = first_non_empty_line_summary(&md, &stem);
            let size_bytes = fs::metadata(&md).map(|m| m.len()).unwrap_or(0);
            retros.push(RetroLogItem {
                id: doc_id.clone(),
                title: format!("22:00 非游戏总控复盘 ({})", stem),
                domain: RetroDomain::AgentOs,
                date_label: stem,
                size_bytes,
                summary: truncate_chars(&first_line, 90),
                doc_id,
            });
        }
    }

    let gs_retro = collector.game_studio_root.join("retro-logs");
    for md in list_md_files_desc(&gs_retro).into_iter().take(15) {
        let stem = md
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        if let Some(doc_id) = collector.register_doc(
            &format!("retro:gs:{}", stem),
            &format!("游戏团队复盘 · {}", stem),
            &md,
        ) {
            let first_line = first_non_empty_line_summary(&md, &stem);
            let size_bytes = fs::metadata(&md).map(|m| m.len()).unwrap_or(0);
            retros.push(RetroLogItem {
                id: doc_id.clone(),
                title: format!("22:30 游戏研发团队复盘 ({})", stem),
                domain: RetroDomain::GameStudio,
                date_label: stem,
                size_bytes,
                summary: truncate_chars(&first_line, 90),
                doc_id,
            });
        }
    }

    for (mem_name, label) in [
        ("MEMORY.md", "Codex 长期记忆总表"),
        ("memory_summary.md", "Codex 记忆摘要"),
    ] {
        let mpath = collector.home_dir.join(".codex").join("memories").join(mem_name);
        if let Some(doc_id) = collector.register_doc(&format!("retro:codex:{}", mem_name), label, &mpath) {
            let meta = fs::metadata(&mpath).ok();
            let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let mtime = meta
                .and_then(|m| m.modified().ok())
                .map(system_time_to_unix_f64)
                .unwrap_or(0.0);
            let dt = DateTime::<Utc>::from_timestamp(mtime as i64, 0)
                .unwrap_or_else(Utc::now)
                .with_timezone(&Local)
                .format("%Y-%m-%d")
                .to_string();
            retros.push(RetroLogItem {
                id: doc_id.clone(),
                title: label.to_string(),
                domain: RetroDomain::CodexMemory,
                date_label: dt,
                size_bytes,
                summary: format!("Codex 经验库落盘文件 ({} B)", size_bytes),
                doc_id,
            });
        }
    }

    let mut commits: Vec<GitCommitItem> = Vec::new();
    let repos = [
        ("_agent-os", collector.agent_os_root.clone()),
        ("game-studio", collector.game_studio_root.clone()),
    ];
    for (repo_name, repo_dir) in repos {
        if !repo_dir.join(".git").exists() {
            continue;
        }
        let mut cmd = Command::new("git");
        cmd.args([
            "-C",
            &repo_dir.to_string_lossy(),
            "log",
            "-n",
            "12",
            "--pretty=format:%h|%cs|%s",
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        if let Ok(output) = cmd.output() {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    let parts: Vec<&str> = line.splitn(3, '|').collect();
                    if parts.len() == 3 {
                        commits.push(GitCommitItem {
                            sha: parts[0].to_string(),
                            date: parts[1].to_string(),
                            subject: truncate_chars(parts[2], 90),
                            repo: repo_name.to_string(),
                        });
                    }
                }
            }
        }
    }

    commits.sort_by(|a, b| b.date.cmp(&a.date));
    commits.truncate(20);
    (retros, commits)
}

pub fn collect_doc_budgets(collector: &mut CompanyDataCollector) -> Vec<DocBudgetItem> {
    let mut targets: Vec<(PathBuf, u64, String, String, String)> = vec![
        (
            collector.home_dir.join(".codex").join("AGENTS.md"),
            12288,
            "global_router".to_string(),
            "Codex 全局路由 (AGENTS.md)".to_string(),
            "doc:codex-agents".to_string(),
        ),
        (
            collector.home_dir.join(".gemini").join("GEMINI.md"),
            13312,
            "global_router".to_string(),
            "Gemini/反重力全局路由 (GEMINI.md)".to_string(),
            "doc:gemini-md".to_string(),
        ),
        (
            collector.home_dir.join(".claude").join("CLAUDE.md"),
            8192,
            "global_router".to_string(),
            "Claude 全局路由 (CLAUDE.md)".to_string(),
            "doc:claude-md".to_string(),
        ),
        (
            collector
                .agent_os_root
                .join("orchestrator")
                .join("POLICY.md"),
            8192,
            "orchestrator_policy".to_string(),
            "总控宪章 (POLICY.md)".to_string(),
            "doc:policy".to_string(),
        ),
        (
            collector.vibespace_root.join("GAME_STUDIO_TEAM.md"),
            8192,
            "game_studio".to_string(),
            "游戏研发团队速查卡".to_string(),
            "doc:game-studio".to_string(),
        ),
    ];

    let agents_dir = collector.agent_os_root.join("agents");
    if agents_dir.is_dir() {
        let mut ap_list: Vec<PathBuf> = fs::read_dir(&agents_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        ap_list.sort();
        for ap in ap_list {
            let name = ap
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            targets.push((
                ap.join("lessons.md"),
                12288,
                format!("agent_lessons:{}", name),
                format!("{} 经验库", name),
                format!("agent:{}:lessons", name),
            ));
        }
    }

    let mut items: Vec<DocBudgetItem> = Vec::with_capacity(targets.len());
    for (fpath, limit_b, cat, label, did) in targets {
        let (exists, actual) = file_size_if_exists(&fpath);
        let doc_id = if exists {
            collector.register_doc(&did, &label, &fpath)
        } else {
            None
        };
        items.push(DocBudgetItem {
            category: cat,
            label,
            exists,
            bytes_actual: actual,
            bytes_limit: limit_b,
            passed: exists && actual <= limit_b,
            doc_id,
        });
    }
    items
}

pub fn collect_game_studio_modules(
    collector: &mut CompanyDataCollector,
) -> Vec<GameStudioModuleItem> {
    let specs = [
        (
            "gs-market",
            "M · 市场情报调研官",
            "按需启动（新游孵化 / 阶段调研）",
            collector.game_studio_root.join("MARKET_INTELLIGENCE_SOP.md"),
            "竞品拆解、Steam 愿望单与核心卖点前置验证 SOP",
        ),
        (
            "gs-adr",
            "ADR · 架构转正门禁",
            "Demo 达标转正式立项触发",
            collector
                .game_studio_root
                .join("ARCHITECTURE_GRADUATION_TEMPLATE.md"),
            "从快速原型升级为可长期维护生产架构的正式评审模板",
        ),
        (
            "gs-curator",
            "Curator · 22:30 游戏复盘提案官",
            "每日 22:30 定时增量扫描",
            collector.game_studio_root.join("RETRO_CURATOR_SOP.md"),
            "只读扫描潮汐残响/雷震会话，产出提案入 lessons-inbox 待老板拍板",
        ),
    ];

    specs
        .into_iter()
        .map(|(mid, name, trig, fpath, summary)| {
            let doc_id = collector.register_doc(&format!("gsmod:{}", mid), name, &fpath);
            GameStudioModuleItem {
                id: mid.to_string(),
                name: name.to_string(),
                trigger_mode: trig.to_string(),
                summary: summary.to_string(),
                doc_id,
            }
        })
        .collect()
}

pub fn build_agents(
    collector: &mut CompanyDataCollector,
    sessions: &[EngineSessionItem],
    projects: &[ProjectSpecItem],
    retros: &[RetroLogItem],
) -> Vec<AgentEmployee> {
    let mut proj_by_owner: HashMap<String, Vec<String>> = HashMap::new();
    for pr in projects {
        if pr.zone != ProjectZone::Frozen {
            proj_by_owner
                .entry(pr.owner_agent_id.clone())
                .or_default()
                .push(pr.slug.clone());
        }
    }

    let mut employees: Vec<AgentEmployee> = Vec::with_capacity(ROSTER_LAYOUT.len());
    for spec in ROSTER_LAYOUT {
        let aid = spec.id;
        let agent_dir = collector.agent_os_root.join("agents").join(aid);
        let checklist_path = agent_dir.join("checklist.json");

        let (profile_path, lessons_path) = if aid == "chief-orchestrator" {
            (
                collector.agent_os_root.join("orchestrator").join("POLICY.md"),
                collector.agent_os_root.join("README.md"),
            )
        } else if aid == "retro-curator" {
            (
                collector.agent_os_root.join("curator").join("SOP.md"),
                collector.agent_os_root.join("curator").join("state.json"),
            )
        } else if aid.starts_with("game-line-") {
            (
                collector.vibespace_root.join("GAME_STUDIO_TEAM.md"),
                collector.game_studio_root.join("GAME_STUDIO_TEAM.md"),
            )
        } else {
            (agent_dir.join("PROFILE.md"), agent_dir.join("lessons.md"))
        };

        let profile_doc = collector.register_doc(
            &format!("agent:{}:profile", aid),
            &format!("{} · 职责规范", spec.name),
            &profile_path,
        );
        let lessons_doc = collector.register_doc(
            &format!("agent:{}:lessons", aid),
            &format!("{} · 经验与状态", spec.name),
            &lessons_path,
        );

        let (lessons_exists, lessons_bytes) = file_size_if_exists(&lessons_path);
        let lessons_headlines = if lessons_exists
            && lessons_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
        {
            read_text_lossy(&lessons_path)
                .map(|t| h2_heading_regex().find_iter(&t).count())
                .unwrap_or(0)
        } else {
            0
        };

        let mut checklist = AgentChecklist::default();
        if let Some(raw_ck) = read_text_lossy(&checklist_path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw_ck) {
                let to_vec = |k: &str| -> Vec<String> {
                    val.get(k)
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                .collect()
                        })
                        .unwrap_or_default()
                };
                checklist = AgentChecklist {
                    mandatory_prechecks: to_vec("mandatory_prechecks"),
                    mandatory_deliverables: to_vec("mandatory_deliverables"),
                    hard_redlines: to_vec("hard_redlines"),
                };
            }
        } else if aid.starts_with("game-line-") {
            checklist = AgentChecklist {
                mandatory_prechecks: vec![
                    "核对单 Godot 锁与 Git worktree 隔离".to_string(),
                    "保持 AGENTS.md ≤ 12 KB 路由化".to_string(),
                ],
                mandatory_deliverables: vec![
                    "按 feature_gate.py 输出 gate-report.json 实证证据".to_string(),
                ],
                hard_redlines: vec![
                    "严禁以总控规则覆盖 GAME_STUDIO_TEAM.md 既有规范".to_string(),
                    "E 线源码只读审执绝对分离".to_string(),
                ],
            };
        } else if aid == "retro-curator" {
            checklist = AgentChecklist {
                mandatory_prechecks: vec![
                    "仅扫描非游戏域会话，显式跳过独立游戏工作室项目".to_string(),
                ],
                mandatory_deliverables: vec![
                    "每日 22:00 经 lesson_curator.py 自动过检合入并 Git 留档".to_string(),
                ],
                hard_redlines: vec![
                    "严禁写入全局薄路由 AGENTS.md/GEMINI.md/CLAUDE.md 与业务源码".to_string(),
                ],
            };
        }

        let owned_sessions: Vec<&EngineSessionItem> = sessions
            .iter()
            .filter(|s| s.mapped_agent_id.as_deref() == Some(aid))
            .collect();
        let recent_24h: Vec<&&EngineSessionItem> = owned_sessions
            .iter()
            .filter(|s| s.minutes_ago <= 1440.0)
            .collect();
        let latest = owned_sessions
            .iter()
            .copied()
            .find(|s| s.work_state == WorkState::Active)
            .or_else(|| owned_sessions.first().copied());

        let mut work_state = WorkState::Idle;
        let mut active_engine: Option<EngineId> = None;
        let mut bubble = "待命中".to_string();
        let mut cur_proj = String::new();
        let mut ev_at: Option<String> = None;
        let mut ev_note = "24h 内暂无直接归属会话".to_string();

        if aid == "retro-curator" {
            if let Some(first_ao) = retros.iter().find(|r| r.domain == RetroDomain::AgentOs) {
                ev_note = format!(
                    "最新非游戏复盘：{}（每日 22:00 定时巡检）",
                    first_ao.date_label
                );
            } else {
                ev_note = "已配置 22:00 定时复盘水位，待今日晚间首次增量沉淀".to_string();
            }
        }

        if lessons_bytes > 12288
            && aid != "chief-orchestrator"
            && aid != "retro-curator"
            && !aid.starts_with("game-line-")
        {
            work_state = WorkState::Alert;
            bubble = "经验库超 12KB!".to_string();
            ev_note = format!("lessons.md 已达 {} B，超过 12,288 B 上限", lessons_bytes);
        }

        if let Some(lat) = latest {
            active_engine = Some(lat.engine);
            cur_proj = lat.project_slug.clone();
            ev_at = Some(lat.updated_at.clone());
            let attr_cn = match lat.attribution {
                crate::models::AttributionMode::ExplicitRole => "显式角色",
                crate::models::AttributionMode::ProjectInferred => "目录推断",
                crate::models::AttributionMode::Unassigned => "未归属",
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

        let game_proj_slugs: Vec<String> = projects
            .iter()
            .filter(|p| p.zone == ProjectZone::GameStudio)
            .map(|p| p.slug.clone())
            .collect();
        let managed_projects = if aid.starts_with("game-line-") {
            game_proj_slugs
        } else if aid == "retro-curator" {
            vec!["_agent-os/retro-logs".to_string()]
        } else {
            proj_by_owner.get(aid).cloned().unwrap_or_default()
        };

        employees.push(AgentEmployee {
            id: aid.to_string(),
            name: spec.name.to_string(),
            role_title: spec.role_title.to_string(),
            department: spec.department,
            room: spec.room,
            line_badge: spec.line_badge.to_string(),
            sprite_id: spec.sprite_id.to_string(),
            desk_grid_x: spec.desk_grid_x,
            desk_grid_y: spec.desk_grid_y,
            codex_role: spec.codex_role.to_string(),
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
            checklist,
            managed_projects,
        });
    }

    employees
}
