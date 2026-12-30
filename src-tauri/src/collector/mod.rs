// [只读采集引擎入口] 1:1 复刻 backend/collector.py：13 常驻实干岗 + 空置老板待决策台 + 双引擎细化归因

pub mod agent_os;
pub mod antigravity;
pub mod boss;
pub mod codex;
pub mod docs;
pub mod integrations;
pub mod paperclip;

use std::collections::{HashMap, HashSet};
use std::env;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Local, SecondsFormat, Utc};
use regex::Regex;

use crate::collector::docs::DocRegistry;
use crate::collector::integrations::{
    apply_external_events, attribute_custom_session, build_custom_agents,
    collect_claude_code_sessions, collect_http_pull_endpoints, collect_json_feeds,
    discover_local_agents, load_team_config, resolve_config_path, resolve_feeds_dir,
    save_team_config, ExternalIngestStore,
};
use crate::models::{
    AttributionMode, CompanySnapshot, CompanySummary, CustomAgentConfig, DataSourceHealth,
    DepartmentId, DocumentPayload, EngineId, EngineMetrics, EngineSessionItem, FocusBalance,
    IntegrationMeta, ProjectZone, RoomId, SessionCategory, TeamConfig, TeamMode, WorkState,
};

fn default_agent_os_root(home_dir: &Path) -> PathBuf {
    env::var("AGENT_OS_ROOT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir.join(".agent-company-hq").join("agent-os"))
}

fn default_game_studio_root(home_dir: &Path) -> PathBuf {
    env::var("GAME_STUDIO_ROOT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir.join(".agent-company-hq").join("game-studio"))
}

fn default_workspace_root(home_dir: &Path) -> PathBuf {
    env::var("WORKSPACE_ROOT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir.join(".agent-company-hq").join("workspace"))
}

// [语义锚点] 方案 A · 13 位常驻实干岗编制（非游戏总部大厅 8 人 + 独立游戏研发室 5 线）
pub struct RosterSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub role_title: &'static str,
    pub department: DepartmentId,
    pub room: RoomId,
    pub line_badge: &'static str,
    pub sprite_id: &'static str,
    pub desk_grid_x: i32,
    pub desk_grid_y: i32,
    pub codex_role: &'static str,
}

pub const ROSTER_LAYOUT: &[RosterSpec] = &[
    // --- 非游戏总部大厅（8 位）---
    RosterSpec {
        id: "chief-orchestrator",
        name: "总控秘书",
        role_title: "Chief Orchestrator · 前门三闸门、需求编译与派单秘书",
        department: DepartmentId::Executive,
        room: RoomId::MainHall,
        line_badge: "总控",
        sprite_id: "char_chief",
        desk_grid_x: 2,
        desk_grid_y: 1,
        codex_role: "chief_orchestrator",
    },
    RosterSpec {
        id: "liveops-config",
        name: "配表商业化官",
        role_title: "LiveOps & Config · 活动数值、收藏品与配表",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "01",
        sprite_id: "char_liveops",
        desk_grid_x: 1,
        desk_grid_y: 3,
        codex_role: "liveops_config",
    },
    RosterSpec {
        id: "visual-art-3d",
        name: "视觉美术官",
        role_title: "Visual Art & 3D · 跨项目生图、立绘与 3D 资产",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "02",
        sprite_id: "char_visual",
        desk_grid_x: 2,
        desk_grid_y: 4,
        codex_role: "visual_art_3d",
    },
    RosterSpec {
        id: "ui-ux-craft",
        name: "UI 体验官",
        role_title: "UI/UX Craft · 设计系统对标、界面规范与前端交互",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "03",
        sprite_id: "char_uiux",
        desk_grid_x: 3,
        desk_grid_y: 3,
        codex_role: "ui_ux_craft",
    },
    RosterSpec {
        id: "infra-nas-ops",
        name: "运维基础设施官",
        role_title: "Infra & Ops · 构建环境、本地服务与运维排障",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "04",
        sprite_id: "char_infra",
        desk_grid_x: 1,
        desk_grid_y: 5,
        codex_role: "infra_nas_ops",
    },
    RosterSpec {
        id: "qa-release-verifier",
        name: "独立验收官",
        role_title: "QA & Release · 审执分离、零抢焦点实拍与上架交付",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "05",
        sprite_id: "char_qa",
        desk_grid_x: 3,
        desk_grid_y: 4,
        codex_role: "qa_release_verifier",
    },
    RosterSpec {
        id: "personal-strategy",
        name: "战略评估官",
        role_title: "Strategy Evaluator · 立项止损、开源策略与优先级门禁",
        department: DepartmentId::CoreOps,
        room: RoomId::MainHall,
        line_badge: "06",
        sprite_id: "char_strategy",
        desk_grid_x: 2,
        desk_grid_y: 5,
        codex_role: "personal_strategy",
    },
    RosterSpec {
        id: "retro-curator",
        name: "复盘沉淀官",
        role_title: "Retro Curator · 每日 22:00 非游戏会话自动复盘沉淀",
        department: DepartmentId::Curator,
        room: RoomId::MainHall,
        line_badge: "22:00",
        sprite_id: "char_curator",
        desk_grid_x: 4,
        desk_grid_y: 2,
        codex_role: "retro_curator",
    },
    // --- 独立房间 · 游戏研发工作室（5 条常驻执行线 1:1）---
    RosterSpec {
        id: "game-line-a",
        name: "A线·总控发行",
        role_title: "Game Studio A 线 (01/11/12) · Goal 审批、PV/发行与打包运维",
        department: DepartmentId::GameStudio,
        room: RoomId::GameStudio,
        line_badge: "01/11/12",
        sprite_id: "char_gamedev",
        desk_grid_x: 5,
        desk_grid_y: 3,
        codex_role: "game_task",
    },
    RosterSpec {
        id: "game-line-b",
        name: "B线·策划叙事",
        role_title: "Game Studio B 线 (02/03) · 核心循环、配表数值、剧本与本地化",
        department: DepartmentId::GameStudio,
        room: RoomId::GameStudio,
        line_badge: "02/03",
        sprite_id: "char_game_b",
        desk_grid_x: 6,
        desk_grid_y: 3,
        codex_role: "game_task",
    },
    RosterSpec {
        id: "game-line-c",
        name: "C线·美术3D声景",
        role_title: "Game Studio C 线 (04/05/08) · 2D立绘/胶囊图、3D骨骼烘焙与音频声景",
        department: DepartmentId::GameStudio,
        room: RoomId::GameStudio,
        line_badge: "04/05/08",
        sprite_id: "char_game_c",
        desk_grid_x: 5,
        desk_grid_y: 4,
        codex_role: "media_task",
    },
    RosterSpec {
        id: "game-line-d",
        name: "D线·工程UI原型",
        role_title: "Game Studio D 线 (07/09/14) · Godot 引擎/C++、PC UI 7 态与 Web Demo",
        department: DepartmentId::GameStudio,
        room: RoomId::GameStudio,
        line_badge: "07/09/14",
        sprite_id: "char_game_d",
        desk_grid_x: 6,
        desk_grid_y: 5,
        codex_role: "complex_task",
    },
    RosterSpec {
        id: "game-line-e",
        name: "E线·独立QA审查",
        role_title: "Game Studio E 线 (06/10) · 源码只读独立审查、单张拼图终审与帧率 QA",
        department: DepartmentId::GameStudio,
        room: RoomId::GameStudio,
        line_badge: "06/10",
        sprite_id: "char_game_e",
        desk_grid_x: 7,
        desk_grid_y: 4,
        codex_role: "verifier_task",
    },
];

pub fn explicit_codex_role_to_agent(role: &str) -> Option<&'static str> {
    match role {
        "chief_orchestrator" => Some("chief-orchestrator"),
        "liveops_config" => Some("liveops-config"),
        "visual_art_3d" | "media_task" => Some("visual-art-3d"),
        "ui_ux_craft" | "design_task" => Some("ui-ux-craft"),
        "infra_nas_ops" | "diagnostic_task" => Some("infra-nas-ops"),
        "qa_release_verifier" | "verifier_task" => Some("qa-release-verifier"),
        "personal_strategy" | "evaluator_task" => Some("personal-strategy"),
        "retro_curator" => Some("retro-curator"),
        "game_task" => Some("game-line-a"),
        _ => None,
    }
}

pub fn generic_codex_role_fallback(role: &str) -> Option<&'static str> {
    match role {
        "architect_task" | "complex_task" | "fast_task" => Some("chief-orchestrator"),
        "computer_task" | "lean_reviewer" => Some("qa-release-verifier"),
        "expert_task" | "lean_explorer" | "explorer" => Some("personal-strategy"),
        "lean_builder" => Some("ui-ux-craft"),
        _ => None,
    }
}

pub fn is_meta_work_slug(slug_lower: &str) -> bool {
    matches!(
        slug_lower,
        "_agent-os" | "agent-company-hq" | "opc" | "local-agent-console" | "scratch" | "global"
    )
}

fn sensitive_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9\._\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|token=[A-Za-z0-9_\-]{10,})")
            .expect("valid sensitive regex")
    })
}

fn t3_delegate_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"【(?:任务目标|用户原始需求)】\s*([^\n]{4,60})")
            .expect("valid t3 delegate regex")
    })
}

fn whitespace_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").expect("valid whitespace regex"))
}

pub fn redact_sensitive(text: &str) -> String {
    sensitive_regex().replace_all(text, "[REDACTED]").into_owned()
}

pub fn strip_win_prefix(raw_path: &str) -> String {
    let cleaned = raw_path.trim();
    cleaned
        .strip_prefix(r"\\?\")
        .unwrap_or(cleaned)
        .to_string()
}

pub fn truncate_chars(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

pub fn iso_from_ts(ts: f64) -> String {
    let secs = ts.floor() as i64;
    let nanos = ((ts - ts.floor()).max(0.0) * 1_000_000_000.0) as u32;
    DateTime::<Utc>::from_timestamp(secs, nanos.min(999_999_999))
        .unwrap_or_else(Utc::now)
        .with_timezone(&Local)
        .to_rfc3339_opts(SecondsFormat::Secs, false)
}

pub fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

pub fn sanitize_short_title(text: &str, max_len: usize) -> String {
    let mut cleaned = text.replace(['\r', '\n'], " ").trim().to_string();
    if cleaned.starts_with("[T3 Code:") {
        if let Some(caps) = t3_delegate_regex().captures(text) {
            if let Some(m) = caps.get(1) {
                cleaned = format!("委派任务 · {}", m.as_str().trim());
            } else {
                cleaned = "T3 委派子代理执行任务".to_string();
            }
        } else {
            cleaned = "T3 委派子代理执行任务".to_string();
        }
    }
    cleaned = redact_sensitive(&cleaned);
    cleaned = whitespace_regex().replace_all(&cleaned, " ").trim().to_string();
    if cleaned.is_empty() {
        return "未命名会话".to_string();
    }
    if cleaned.chars().count() > max_len {
        format!("{}…", truncate_chars(&cleaned, max_len))
    } else {
        cleaned
    }
}

pub fn classify_category(
    project_slug: &str,
    game_slugs: &HashSet<String>,
    p0_slugs: &HashSet<String>,
) -> SessionCategory {
    let slug_low = project_slug.to_lowercase();
    if game_slugs.contains(&slug_low) {
        return SessionCategory::GameStudio;
    }
    if p0_slugs.contains(&slug_low) {
        return SessionCategory::P0Delivery;
    }
    if is_meta_work_slug(&slug_low) || slug_low.starts_with("2026-") {
        return SessionCategory::MetaWork;
    }
    SessionCategory::Other
}

// [游戏研发室 A-E 线细分归因] 依据显式角色或标题线索细分到 A/B/C/D/E 线，绝不瞎编
pub fn route_game_studio_line(role_raw: &str, title: &str) -> (&'static str, AttributionMode) {
    let role = role_raw.trim().to_lowercase();
    let low_title = title.to_lowercase();

    match role.as_str() {
        "verifier_task" | "qa_release_verifier" | "lean_reviewer" | "computer_task" => {
            return ("game-line-e", AttributionMode::ExplicitRole);
        }
        "media_task" | "visual_art_3d" => {
            return ("game-line-c", AttributionMode::ExplicitRole);
        }
        "design_task" | "ui_ux_craft" => {
            return ("game-line-d", AttributionMode::ExplicitRole);
        }
        "evaluator_task" | "chief_orchestrator" | "architect_task" => {
            return ("game-line-a", AttributionMode::ExplicitRole);
        }
        _ => {}
    }

    const E_KW: &[&str] = &[
        "验收", "审查", "评审", "qa", "gif", "拼图", "帧率", "门禁", "verify", "review", "复核",
    ];
    if E_KW.iter().any(|k| low_title.contains(k)) {
        return ("game-line-e", AttributionMode::ProjectInferred);
    }

    const C_KW: &[&str] = &[
        "立绘", "舰船", "军舰", "模型", "生图", "美术", "3d", "音频", "bgm", "声景", "贴图", "rig",
        "live2d", "看板娘", "nikke", "装备位",
    ];
    if C_KW.iter().any(|k| low_title.contains(k)) {
        return ("game-line-c", AttributionMode::ProjectInferred);
    }

    const B_KW: &[&str] = &[
        "策划", "数值", "货币", "经营", "剧情", "叙事", "剧本", "本地化", "配表", "循环", "设施",
    ];
    if B_KW.iter().any(|k| low_title.contains(k)) {
        return ("game-line-b", AttributionMode::ProjectInferred);
    }

    const A_KW: &[&str] = &[
        "pv", "视频", "发行", "steam", "打包", "运维", "团队", "总控", "goal", "技能划分", "taptap",
    ];
    if A_KW.iter().any(|k| low_title.contains(k)) {
        return ("game-line-a", AttributionMode::ProjectInferred);
    }

    ("game-line-d", AttributionMode::ProjectInferred)
}

pub fn infer_project_slug(cwd: &str, known_slugs: &HashSet<String>) -> String {
    let clean = strip_win_prefix(cwd).replace('\\', "/");
    if clean.is_empty() {
        return "global".to_string();
    }
    let parts: Vec<&str> = clean.split('/').filter(|seg| !seg.is_empty()).collect();
    for seg in parts.iter().rev() {
        if known_slugs.contains(&seg.to_lowercase()) {
            return (*seg).to_string();
        }
    }
    if clean.to_lowercase().contains(".t3/scratch/") {
        return "scratch".to_string();
    }
    parts
        .last()
        .map(|s| (*s).to_string())
        .unwrap_or_else(|| "global".to_string())
}

// [统一归因策略] 显式专职角色 > 游戏室 A-E 细分 > 项目归属推断 > 泛用角色兜底
pub fn attribute_session(
    role_raw: &str,
    project_slug: &str,
    title: &str,
    slug_to_owner: &HashMap<String, String>,
    game_slugs: &HashSet<String>,
) -> (Option<String>, AttributionMode) {
    let role = role_raw.trim().to_lowercase();
    let slug_l = project_slug.to_lowercase();

    if game_slugs.contains(&slug_l) {
        let (agent, mode) = route_game_studio_line(&role, title);
        return (Some(agent.to_string()), mode);
    }

    if let Some(mapped) = explicit_codex_role_to_agent(&role) {
        return (Some(mapped.to_string()), AttributionMode::ExplicitRole);
    }

    let low_title = title.to_lowercase();
    if [
        "lesson_curator",
        "retro-curator",
        "每日复盘",
        "自动复盘",
        "经验沉淀",
        "复盘官",
        "22:00 复盘",
    ]
    .iter()
    .any(|k| low_title.contains(k))
    {
        return (
            Some("retro-curator".to_string()),
            AttributionMode::ProjectInferred,
        );
    }

    if let Some(owner) = slug_to_owner.get(&slug_l) {
        return (Some(owner.clone()), AttributionMode::ProjectInferred);
    }

    if let Some(fallback) = generic_codex_role_fallback(&role) {
        return (Some(fallback.to_string()), AttributionMode::ProjectInferred);
    }

    (None, AttributionMode::Unassigned)
}

pub fn attribute_session_with_roster(
    role_raw: &str,
    project_slug: &str,
    title: &str,
    slug_to_owner: &HashMap<String, String>,
    game_slugs: &HashSet<String>,
    custom_roster: &[CustomAgentConfig],
) -> (Option<String>, AttributionMode) {
    if !custom_roster.is_empty() {
        return attribute_custom_session(role_raw, project_slug, title, custom_roster);
    }
    attribute_session(role_raw, project_slug, title, slug_to_owner, game_slugs)
}

pub fn compute_focus_balance(
    sessions: &[EngineSessionItem],
    window_hours: f64,
    label: &str,
) -> FocusBalance {
    let cutoff_mins = window_hours * 60.0;
    let mut p0 = 0usize;
    let mut meta = 0usize;
    let mut other = 0usize;

    for item in sessions {
        if item.minutes_ago > cutoff_mins {
            continue;
        }
        match item.category {
            SessionCategory::P0Delivery | SessionCategory::GameStudio => p0 += 1,
            SessionCategory::MetaWork => meta += 1,
            SessionCategory::Other => other += 1,
        }
    }

    let total = (p0 + meta + other).max(1) as f64;
    FocusBalance {
        window_label: label.to_string(),
        p0_delivery_sessions: p0,
        meta_work_sessions: meta,
        other_sessions: other,
        p0_share_pct: round1((p0 as f64) * 100.0 / total),
        meta_share_pct: round1((meta as f64) * 100.0 / total),
    }
}

pub fn system_time_to_unix_f64(time: SystemTime) -> f64 {
    time.duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

pub fn default_home_dir() -> PathBuf {
    if let Ok(up) = env::var("USERPROFILE") {
        if !up.trim().is_empty() {
            return PathBuf::from(up);
        }
    }
    if let Ok(home) = env::var("HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home);
        }
    }
    PathBuf::from(".")
}

// [公司数据聚合器] 纯只读采集本地 Agent OS、GAME_STUDIO_TEAM、Codex、Antigravity、Claude Code、Cursor 与外部通用接入
pub struct CompanyDataCollector {
    pub base_agent_os_root: PathBuf,
    pub base_game_studio_root: PathBuf,
    pub base_vibespace_root: PathBuf,
    pub agent_os_root: PathBuf,
    pub game_studio_root: PathBuf,
    pub vibespace_root: PathBuf,
    pub home_dir: PathBuf,
    pub config_path: PathBuf,
    pub ingest_store: Arc<ExternalIngestStore>,
    pub http_ingest_url: String,
    pub http_ingest_active: bool,
    pub doc_registry: DocRegistry,
}

impl Default for CompanyDataCollector {
    fn default() -> Self {
        let home_dir = default_home_dir();
        Self::new(
            default_agent_os_root(&home_dir),
            default_game_studio_root(&home_dir),
            default_workspace_root(&home_dir),
            home_dir,
        )
    }
}

impl CompanyDataCollector {
    pub fn new(
        agent_os_root: PathBuf,
        game_studio_root: PathBuf,
        vibespace_root: PathBuf,
        home_dir: PathBuf,
    ) -> Self {
        let config_path = resolve_config_path(&home_dir);
        Self {
            base_agent_os_root: agent_os_root.clone(),
            base_game_studio_root: game_studio_root.clone(),
            base_vibespace_root: vibespace_root.clone(),
            agent_os_root,
            game_studio_root,
            vibespace_root,
            home_dir,
            config_path,
            ingest_store: Arc::new(ExternalIngestStore::default()),
            http_ingest_url: String::new(),
            http_ingest_active: false,
            doc_registry: DocRegistry::default(),
        }
    }

    pub fn with_ingest(
        mut self,
        ingest_store: Arc<ExternalIngestStore>,
        http_ingest_url: String,
        http_ingest_active: bool,
    ) -> Self {
        self.ingest_store = ingest_store;
        self.http_ingest_url = http_ingest_url;
        self.http_ingest_active = http_ingest_active;
        self
    }

    pub fn get_team_config(&self) -> TeamConfig {
        load_team_config(&self.config_path)
    }

    pub fn update_team_config(&self, config: TeamConfig) -> Result<TeamConfig, String> {
        save_team_config(&self.config_path, config)
    }

    pub fn register_doc(&mut self, doc_id: &str, title: &str, path: &Path) -> Option<String> {
        self.doc_registry.register(doc_id, title, path)
    }

    pub fn get_document(&mut self, doc_id: &str) -> Option<DocumentPayload> {
        if self.doc_registry.is_empty() {
            let _ = self.collect();
        }
        self.doc_registry.read_document(doc_id)
    }

    // [全量只读采样] 支持 VibeSpace 原版 13 岗、本机多引擎自动发现、team.config.json 与外部 Push/Feed/Pull 实时融合
    pub fn collect(&mut self) -> CompanySnapshot {
        let t0 = Instant::now();
        let now_ts = system_time_to_unix_f64(SystemTime::now());
        self.doc_registry.clear();
        let mut health: Vec<DataSourceHealth> = Vec::new();

        let team_cfg = load_team_config(&self.config_path);
        self.agent_os_root = if !team_cfg.agent_os_root.trim().is_empty() {
            PathBuf::from(team_cfg.agent_os_root.trim())
        } else {
            self.base_agent_os_root.clone()
        };
        self.game_studio_root = if !team_cfg.game_studio_root.trim().is_empty() {
            PathBuf::from(team_cfg.game_studio_root.trim())
        } else {
            self.base_game_studio_root.clone()
        };
        let mut workspace_roots: Vec<PathBuf> = team_cfg
            .workspace_roots
            .iter()
            .map(|w| w.trim())
            .filter(|w| !w.is_empty())
            .map(PathBuf::from)
            .collect();
        if let Some(first_ws) = workspace_roots.first() {
            self.vibespace_root = first_ws.clone();
        } else {
            self.vibespace_root = self.base_vibespace_root.clone();
            if self.vibespace_root.is_dir() {
                workspace_roots.push(self.vibespace_root.clone());
            }
        }
        let feeds_dir = resolve_feeds_dir(&team_cfg, &self.home_dir);

        self.register_doc(
            "doc:policy",
            "总控宪章 · POLICY.md",
            &self.agent_os_root.join("orchestrator").join("POLICY.md"),
        );
        self.register_doc(
            "doc:freeze",
            "冻结红线 · FREEZE_REGISTRY.json",
            &self
                .agent_os_root
                .join("orchestrator")
                .join("FREEZE_REGISTRY.json"),
        );
        self.register_doc(
            "doc:curator",
            "复盘官 SOP · curator/SOP.md",
            &self.agent_os_root.join("curator").join("SOP.md"),
        );
        self.register_doc(
            "doc:game-studio",
            "游戏研发团队速查卡",
            &self.vibespace_root.join("GAME_STUDIO_TEAM.md"),
        );

        let (mut projects, slug_to_owner) = agent_os::load_freeze_registry(self);
        let mut known_slugs: HashSet<String> =
            projects.iter().map(|p| p.slug.to_lowercase()).collect();
        let game_slugs: HashSet<String> = projects
            .iter()
            .filter(|p| p.zone == ProjectZone::GameStudio)
            .map(|p| p.slug.to_lowercase())
            .collect();
        let p0_slugs: HashSet<String> = projects
            .iter()
            .filter(|p| {
                p.zone != ProjectZone::Frozen
                    && (p.priority.to_uppercase().starts_with("P0")
                        || p.zone == ProjectZone::GameStudio)
            })
            .map(|p| p.slug.to_lowercase())
            .collect();
        health.push(DataSourceHealth {
            source_id: "agent_os_registry".to_string(),
            label: "_agent-os 冻结与路由真值".to_string(),
            engine: EngineId::AgentOs,
            ok: !projects.is_empty(),
            record_count: projects.len(),
            schema_hint: String::new(),
            note: if projects.is_empty() {
                "未配置 _agent-os（通用模式自动接管）".to_string()
            } else {
                "FREEZE_REGISTRY.json".to_string()
            },
        });

        // 收集外部 JSON Feed / HTTP Pull / HTTP Push 实时事件
        let mut ext_events = Vec::new();
        let mut ext_links = Vec::new();
        if team_cfg.connectors.json_feed {
            let (f_evs, f_lnks) = collect_json_feeds(&feeds_dir, &mut health);
            ext_events.extend(f_evs);
            ext_links.extend(f_lnks);
        }
        if team_cfg.connectors.http_pull && !team_cfg.pull_endpoints.is_empty() {
            let (p_evs, p_lnks) =
                collect_http_pull_endpoints(&team_cfg.pull_endpoints, now_ts, &mut health);
            ext_events.extend(p_evs);
            ext_links.extend(p_lnks);
        }
        if team_cfg.connectors.http_push {
            let (push_evs, push_lnks) = self.ingest_store.get_snapshot_items();
            ext_events.extend(push_evs);
            ext_links.extend(push_lnks);
        }

        // Paperclip 严格只读状态监测（未启动时快速静默降级，零写入、绝不抢入口）
        let paperclip_res = if team_cfg.connectors.paperclip {
            let res = paperclip::collect_paperclip_readonly(&team_cfg.paperclip, now_ts, &mut health);
            ext_events.extend(res.events.clone());
            ext_links.extend(res.links.clone());
            res
        } else {
            paperclip::PaperclipCollectResult::default()
        };

        // 决定生效团队模式
        let mut discovered_agents: Vec<CustomAgentConfig> = Vec::new();
        let mut custom_roster: Vec<CustomAgentConfig> = Vec::new();
        let effective_mode = match team_cfg.mode {
            TeamMode::Custom => {
                custom_roster = team_cfg.agents.clone();
                TeamMode::Custom
            }
            TeamMode::Vibespace => TeamMode::Vibespace,
            TeamMode::Auto => {
                if !team_cfg.agents.is_empty() {
                    custom_roster = team_cfg.agents.clone();
                    TeamMode::Custom
                } else if !projects.is_empty() {
                    TeamMode::Vibespace
                } else {
                    discovered_agents = discover_local_agents(
                        &self.home_dir,
                        &workspace_roots,
                        &self.agent_os_root,
                        team_cfg.connectors.claude_code,
                        team_cfg.connectors.codex,
                        team_cfg.connectors.cursor,
                        team_cfg.connectors.opencode,
                    );
                    if !discovered_agents.is_empty() || !ext_events.is_empty() {
                        custom_roster = discovered_agents.clone();
                        TeamMode::Auto
                    } else {
                        TeamMode::Vibespace
                    }
                }
            }
        };

        for ag in &custom_roster {
            for pslug in ag.match_projects.iter().chain(ag.managed_projects.iter()) {
                if !pslug.trim().is_empty() {
                    known_slugs.insert(pslug.trim().to_lowercase());
                }
            }
        }

        // 多引擎只读采集
        let (codex_sessions, spawn_links, mut codex_metrics) = if team_cfg.connectors.codex {
            codex::collect_codex_sessions(
                &self.home_dir,
                now_ts,
                &slug_to_owner,
                &known_slugs,
                &game_slugs,
                &p0_slugs,
                &custom_roster,
                &mut health,
            )
        } else {
            (
                Vec::new(),
                Vec::new(),
                EngineMetrics {
                    engine: EngineId::Codex,
                    label: "Codex 引擎".to_string(),
                    total_sessions: 0,
                    active_5m: 0,
                    active_24h: 0,
                    tokens_24h: 0,
                    skill_count: 0,
                    mcp_count: 0,
                    available: false,
                    note: "已关闭".to_string(),
                },
            )
        };

        let (ag_sessions, mut ag_metrics, ag_root) = if team_cfg.connectors.antigravity {
            antigravity::collect_antigravity_sessions(
                &self.home_dir,
                now_ts,
                &slug_to_owner,
                &known_slugs,
                &game_slugs,
                &p0_slugs,
                &workspace_roots,
                &custom_roster,
                &mut health,
            )
        } else {
            (
                Vec::new(),
                EngineMetrics {
                    engine: EngineId::Antigravity,
                    label: "Antigravity (反重力)".to_string(),
                    total_sessions: 0,
                    active_5m: 0,
                    active_24h: 0,
                    tokens_24h: 0,
                    skill_count: 0,
                    mcp_count: 0,
                    available: false,
                    note: "已关闭".to_string(),
                },
                None,
            )
        };

        let (claude_sessions, mut claude_metrics) = if team_cfg.connectors.claude_code {
            collect_claude_code_sessions(
                &self.home_dir,
                now_ts,
                &known_slugs,
                &game_slugs,
                &p0_slugs,
                |role, slug, title| {
                    attribute_session_with_roster(
                        role,
                        slug,
                        title,
                        &slug_to_owner,
                        &game_slugs,
                        &custom_roster,
                    )
                },
                &mut health,
            )
        } else {
            (
                Vec::new(),
                EngineMetrics {
                    engine: EngineId::Claude,
                    label: "Claude Code".to_string(),
                    total_sessions: 0,
                    active_5m: 0,
                    active_24h: 0,
                    tokens_24h: 0,
                    skill_count: 0,
                    mcp_count: 0,
                    available: false,
                    note: "已关闭".to_string(),
                },
            )
        };

        let mut all_sessions =
            Vec::with_capacity(codex_sessions.len() + ag_sessions.len() + claude_sessions.len());
        all_sessions.extend(codex_sessions);
        all_sessions.extend(ag_sessions);
        all_sessions.extend(claude_sessions);
        all_sessions.sort_by(|a, b| {
            a.minutes_ago
                .partial_cmp(&b.minutes_ago)
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        for proj in &mut projects {
            let slug_l = proj.slug.to_lowercase();
            let mut count = 0usize;
            let mut tokens = 0i64;
            for s in &all_sessions {
                if s.project_slug.to_lowercase() == slug_l && s.minutes_ago <= 1440.0 {
                    count += 1;
                    tokens += s.tokens_used;
                }
            }
            proj.sessions_24h = count;
            proj.tokens_24h = tokens;
        }

        let (skills, skill_counts) = agent_os::collect_skills(
            self,
            ag_root.as_deref(),
            &mut health,
            team_cfg.connectors.cursor,
        );
        let (mcps, mcp_counts) = agent_os::collect_mcps(
            self,
            ag_root.as_deref(),
            &mut health,
            &workspace_roots,
            team_cfg.connectors.claude_code,
            team_cfg.connectors.cursor,
        );
        codex_metrics.skill_count = *skill_counts.get(&EngineId::Codex).unwrap_or(&0);
        codex_metrics.mcp_count = *mcp_counts.get(&EngineId::Codex).unwrap_or(&0);
        ag_metrics.skill_count = *skill_counts.get(&EngineId::Antigravity).unwrap_or(&0);
        ag_metrics.mcp_count = *mcp_counts.get(&EngineId::Antigravity).unwrap_or(&0);
        claude_metrics.skill_count = *skill_counts.get(&EngineId::Claude).unwrap_or(&0);
        claude_metrics.mcp_count = *mcp_counts.get(&EngineId::Claude).unwrap_or(&0);

        let (retros, commits) = agent_os::collect_retros_and_git(self);
        let doc_budgets = agent_os::collect_doc_budgets(self);
        let focus_24h = compute_focus_balance(&all_sessions, 24.0, "近 24h");
        let focus_7d = compute_focus_balance(&all_sessions, 168.0, "近 7 天");

        let base_agents = if effective_mode == TeamMode::Vibespace {
            agent_os::build_agents(self, &all_sessions, &projects, &retros)
        } else {
            build_custom_agents(self, &custom_roster, &all_sessions)
        };

        let (agents, all_sessions, spawn_links, external_agent_cnt, mut ext_engine_metrics) =
            apply_external_events(
                base_agents,
                all_sessions,
                spawn_links,
                ext_events,
                ext_links,
                now_ts,
            );

        let mut boss_decisions = boss::collect_boss_decisions(
            self,
            &all_sessions,
            &projects,
            &doc_budgets,
            &retros,
            &focus_24h,
            &focus_7d,
            &known_slugs,
        );
        if !paperclip_res.boss_alerts.is_empty() {
            let added = paperclip_res.boss_alerts.len();
            boss_decisions
                .inbox_and_budgets
                .extend(paperclip_res.boss_alerts.clone());
            boss_decisions.pending_count += added;
            boss_decisions.has_urgent = true;
        }
        let gs_modules = if effective_mode == TeamMode::Vibespace {
            agent_os::collect_game_studio_modules(self)
        } else {
            Vec::new()
        };

        let mut engine_list = vec![codex_metrics, ag_metrics, claude_metrics];
        let cursor_skills = *skill_counts.get(&EngineId::Cursor).unwrap_or(&0);
        let cursor_mcps = *mcp_counts.get(&EngineId::Cursor).unwrap_or(&0);
        if team_cfg.connectors.cursor && (cursor_skills > 0 || cursor_mcps > 0) {
            engine_list.push(EngineMetrics {
                engine: EngineId::Cursor,
                label: "Cursor".to_string(),
                total_sessions: 0,
                active_5m: 0,
                active_24h: 0,
                tokens_24h: 0,
                skill_count: cursor_skills,
                mcp_count: cursor_mcps,
                available: true,
                note: "只读 ~/.cursor/mcp.json 与 skills".to_string(),
            });
        }
        if let Some(pc_metrics) = paperclip_res.engine_metrics.clone() {
            engine_list.push(pc_metrics);
        }
        for ext_eng in [EngineId::CustomPush, EngineId::JsonFeed, EngineId::HttpPull] {
            if let Some(m) = ext_engine_metrics.remove(&ext_eng) {
                engine_list.push(m);
            }
        }

        let default_company = if effective_mode == TeamMode::Vibespace {
            "OPC 项目"
        } else {
            "OPC Studio"
        };
        let company_name = if team_cfg.company_name.trim().is_empty() {
            default_company.to_string()
        } else {
            team_cfg.company_name.trim().to_string()
        };

        let elapsed_ms = t0.elapsed().as_millis() as u64;
        let summary = CompanySummary {
            company_name,
            active_agents_now: agents
                .iter()
                .filter(|a| a.work_state == WorkState::Active)
                .count(),
            total_agents: agents.len(),
            active_sessions_5m: engine_list.iter().map(|e| e.active_5m).sum(),
            sessions_24h: engine_list.iter().map(|e| e.active_24h).sum(),
            total_skills_unique: skills.len(),
            total_mcp_configured: mcps.len(),
            frozen_projects_count: projects
                .iter()
                .filter(|p| p.zone == ProjectZone::Frozen)
                .count(),
            active_projects_count: projects
                .iter()
                .filter(|p| p.zone != ProjectZone::Frozen)
                .count(),
            doc_budget_violations: doc_budgets.iter().filter(|d| !d.passed).count(),
            boss_pending_count: boss_decisions.pending_count,
            focus_24h,
            focus_7d,
            engines: engine_list,
        };

        let integration_meta = IntegrationMeta {
            team_mode: effective_mode,
            configured_mode: team_cfg.mode,
            config_path: self.config_path.to_string_lossy().replace('\\', "/"),
            feeds_dir: feeds_dir.to_string_lossy().replace('\\', "/"),
            http_ingest_url: self.http_ingest_url.clone(),
            http_ingest_active: self.http_ingest_active,
            discovered_agent_count: discovered_agents.len(),
            external_agent_count: external_agent_cnt,
            paperclip_connected: paperclip_res.meta.connected,
            paperclip_url: paperclip_res.meta.public_url,
            paperclip_company_id: paperclip_res.meta.company_id,
            paperclip_company_name: paperclip_res.meta.company_name,
            paperclip_spend_cents: paperclip_res.meta.spend_cents,
            paperclip_budget_cents: paperclip_res.meta.budget_cents,
        };

        let live_sessions = all_sessions.into_iter().take(70).collect();

        CompanySnapshot {
            generated_at: iso_from_ts(now_ts),
            collector_ms: elapsed_ms,
            summary,
            agents,
            boss_decisions,
            game_studio_modules: gs_modules,
            live_sessions,
            spawn_links,
            retro_logs: retros,
            git_history: commits,
            skills,
            mcps,
            projects,
            doc_budgets,
            data_health: health,
            integration_meta,
        }
    }
}
