// [核心数据契约] 严格 1:1 对齐 backend/models.py 与 src/types/hq.ts（方案 A：13 常驻岗 + 空置老板待决策台）

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EngineId {
    #[serde(rename = "codex")]
    Codex,
    #[serde(rename = "antigravity")]
    Antigravity,
    #[serde(rename = "claude")]
    Claude,
    #[serde(rename = "cursor")]
    Cursor,
    #[serde(rename = "opencode")]
    OpenCode,
    #[serde(rename = "paperclip")]
    Paperclip,
    #[serde(rename = "custom_push")]
    CustomPush,
    #[serde(rename = "json_feed")]
    JsonFeed,
    #[serde(rename = "http_pull")]
    HttpPull,
    #[serde(rename = "t3")]
    T3,
    #[serde(rename = "agent-os")]
    AgentOs,
}

impl EngineId {
    pub fn as_str(self) -> &'static str {
        match self {
            EngineId::Codex => "codex",
            EngineId::Antigravity => "antigravity",
            EngineId::Claude => "claude",
            EngineId::Cursor => "cursor",
            EngineId::OpenCode => "opencode",
            EngineId::Paperclip => "paperclip",
            EngineId::CustomPush => "custom_push",
            EngineId::JsonFeed => "json_feed",
            EngineId::HttpPull => "http_pull",
            EngineId::T3 => "t3",
            EngineId::AgentOs => "agent-os",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TeamMode {
    #[default]
    Auto,
    Vibespace,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkState {
    Active,
    Recent,
    Idle,
    Alert,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DepartmentId {
    Executive,
    CoreOps,
    GameStudio,
    Curator,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoomId {
    MainHall,
    GameStudio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttributionMode {
    ExplicitRole,
    ProjectInferred,
    Unassigned,
}

impl AttributionMode {
    pub fn as_str(self) -> &'static str {
        match self {
            AttributionMode::ExplicitRole => "explicit_role",
            AttributionMode::ProjectInferred => "project_inferred",
            AttributionMode::Unassigned => "unassigned",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionCategory {
    P0Delivery,
    MetaWork,
    GameStudio,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectZone {
    GameStudio,
    ActiveNonGame,
    Frozen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetroDomain {
    AgentOs,
    GameStudio,
    CodexMemory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BossRetroDomain {
    AgentOs,
    GameStudio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalState {
    Pending,
    Approved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InboxAlertKind {
    InboxFile,
    BudgetWarning,
    BudgetExceeded,
    PaperclipApproval,
    PaperclipBlocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertSeverity {
    High,
    Medium,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetroDigestStatus {
    Fresh,
    PendingToday,
}

// [数据源健康] 记录每个上游只读源的可达性、schema 指纹与降级原因
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceHealth {
    pub source_id: String,
    pub label: String,
    pub engine: EngineId,
    pub ok: bool,
    pub record_count: usize,
    pub schema_hint: String,
    pub note: String,
}

// [引擎汇总指标] Codex 与 Antigravity 独立口径统计
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMetrics {
    pub engine: EngineId,
    pub label: String,
    pub total_sessions: usize,
    #[serde(rename = "active5m")]
    pub active_5m: usize,
    #[serde(rename = "active24h")]
    pub active_24h: usize,
    #[serde(rename = "tokens24h")]
    pub tokens_24h: i64,
    pub skill_count: usize,
    pub mcp_count: usize,
    pub available: bool,
    pub note: String,
}

// [经营仪表盘] 过去 24h/7d 的 P0 主线交付与元工作会话占比
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusBalance {
    pub window_label: String,
    #[serde(rename = "p0DeliverySessions")]
    pub p0_delivery_sessions: usize,
    pub meta_work_sessions: usize,
    pub other_sessions: usize,
    #[serde(rename = "p0SharePct")]
    pub p0_share_pct: f64,
    pub meta_share_pct: f64,
}

// [公司经营总览] 顶部开罗风 HUD 经营数据
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanySummary {
    pub company_name: String,
    pub active_agents_now: usize,
    pub total_agents: usize,
    #[serde(rename = "activeSessions5m")]
    pub active_sessions_5m: usize,
    #[serde(rename = "sessions24h")]
    pub sessions_24h: usize,
    pub total_skills_unique: usize,
    pub total_mcp_configured: usize,
    pub frozen_projects_count: usize,
    pub active_projects_count: usize,
    pub doc_budget_violations: usize,
    pub boss_pending_count: usize,
    #[serde(rename = "focus24h")]
    pub focus_24h: FocusBalance,
    #[serde(rename = "focus7d")]
    pub focus_7d: FocusBalance,
    pub engines: Vec<EngineMetrics>,
}

// [员工检查清单] 来自 _agent-os/agents/<id>/checklist.json
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChecklist {
    pub mandatory_prechecks: Vec<String>,
    pub mandatory_deliverables: Vec<String>,
    pub hard_redlines: Vec<String>,
}

// [公司员工工位] 映射 2.5D 分房办公室里的 13 位常驻实干岗
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEmployee {
    pub id: String,
    pub name: String,
    pub role_title: String,
    pub department: DepartmentId,
    pub room: RoomId,
    pub line_badge: String,
    pub sprite_id: String,
    pub desk_grid_x: i32,
    pub desk_grid_y: i32,
    pub codex_role: String,
    pub work_state: WorkState,
    pub active_engine: Option<EngineId>,
    pub bubble_text: String,
    pub current_project: String,
    pub evidence_at: Option<String>,
    pub evidence_note: String,
    #[serde(rename = "sessions24h")]
    pub sessions_24h: usize,
    #[serde(rename = "tokens24h")]
    pub tokens_24h: i64,
    pub lessons_bytes: u64,
    pub lessons_limit_bytes: u64,
    pub lessons_headline_count: usize,
    pub profile_doc_id: Option<String>,
    pub lessons_doc_id: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
    pub checklist: AgentChecklist,
    pub managed_projects: Vec<String>,
}

// [双引擎会话快照] Codex / Antigravity 脱敏只读会话项，严禁包含原文对话
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSessionItem {
    pub id: String,
    pub engine: EngineId,
    pub title: String,
    pub model: String,
    pub project_slug: String,
    pub cwd_short: String,
    pub agent_role_raw: String,
    pub mapped_agent_id: Option<String>,
    pub attribution: AttributionMode,
    pub work_state: WorkState,
    pub evidence_kind: String,
    pub updated_at: String,
    pub minutes_ago: f64,
    pub tokens_used: i64,
    pub spawned_children: usize,
    pub category: SessionCategory,
}

// [派单连线] 来自 Codex thread_spawn_edges 或活跃关联，渲染办公室数据脉冲
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnLinkItem {
    pub parent_session_id: String,
    pub child_session_id: String,
    pub from_agent_id: String,
    pub to_agent_id: String,
    pub status: String,
    pub engine: EngineId,
    pub project_slug: String,
    pub updated_at: String,
}

// [复盘记录] 来自 _agent-os/retro-logs、_shared/game-studio/retro-logs 与 Codex memories
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetroLogItem {
    pub id: String,
    pub title: String,
    pub domain: RetroDomain,
    pub date_label: String,
    pub size_bytes: u64,
    pub summary: String,
    pub doc_id: String,
}

// [公司演进编年史] 来自 _agent-os / game-studio Git 提交历史
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitItem {
    pub sha: String,
    pub date: String,
    pub subject: String,
    pub repo: String,
}

// [技能矩阵条目] 跨 Codex / Antigravity / Claude 的 Skill 脱敏元数据
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillMatrixItem {
    pub name: String,
    pub description: String,
    pub category: String,
    pub engines: Vec<EngineId>,
    pub is_builtin: bool,
    pub has_conflict: bool,
    pub doc_id: Option<String>,
}

// [MCP 机房台账] 严格白名单字段，绝不含 env/headers/密钥
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerItem {
    pub name: String,
    pub engines: Vec<EngineId>,
    pub command: String,
    pub transport: String,
    pub enabled: bool,
    pub source_label: String,
}

// [项目规范与冻结红绿灯] 融合 FREEZE_REGISTRY.json 与项目本地 AGENTS.md/SPEC
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSpecItem {
    pub slug: String,
    pub path_display: String,
    pub zone: ProjectZone,
    pub priority: String,
    pub owner_agent_id: String,
    pub status: String,
    pub focus_or_reason: String,
    pub has_agents_md: bool,
    pub agents_bytes: u64,
    pub spec_doc_id: Option<String>,
    #[serde(rename = "sessions24h")]
    pub sessions_24h: usize,
    #[serde(rename = "tokens24h")]
    pub tokens_24h: i64,
}

// [文档体积健康项] 对齐 check_doc_budget.py 门禁
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocBudgetItem {
    pub category: String,
    pub label: String,
    pub exists: bool,
    pub bytes_actual: u64,
    pub bytes_limit: u64,
    pub passed: bool,
    pub doc_id: Option<String>,
}

// [老板决策-提案箱] 游戏团队 lessons-inbox/*.md 提案审批状态
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossProposalItem {
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub approval_state: ApprovalState,
    pub approval_note: String,
    pub proposal_count: usize,
    pub date_label: String,
    pub doc_id: String,
}

// [老板决策-收件箱与超预算告警] _agent-os/inbox 与文档体积逼近/超 12KB 预警
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossInboxAlertItem {
    pub id: String,
    pub kind: InboxAlertKind,
    pub title: String,
    pub detail: String,
    pub severity: AlertSeverity,
    pub doc_id: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
}

// [老板决策-冻结红线与破例监测] 检测近 7 天是否触碰冻结目录
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossFreezeEventItem {
    pub slug: String,
    pub reason: String,
    #[serde(rename = "touchedSessions7d")]
    pub touched_sessions_7d: usize,
    pub latest_touched_at: Option<String>,
    pub needs_override: bool,
    pub spec_doc_id: Option<String>,
}

// [老板决策-双轨复盘摘要] 22:00 非游戏复盘与 22:30 游戏复盘状态
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossRetroDigestItem {
    pub domain: BossRetroDomain,
    pub title: String,
    pub schedule_label: String,
    pub latest_date: String,
    pub status: RetroDigestStatus,
    pub summary: String,
    pub doc_id: Option<String>,
}

// [老板决策-P0主线重点] 需老板推进或拍板的活跃 P0 项目
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossP0ActionItem {
    pub slug: String,
    pub priority: String,
    pub owner_agent_id: String,
    pub focus: String,
    #[serde(rename = "sessions24h")]
    pub sessions_24h: usize,
    #[serde(rename = "tokens24h")]
    pub tokens_24h: i64,
    pub spec_doc_id: Option<String>,
}

// [空置老板位待决策台] 聚合 5 类老板专属只读审批与战略风控信号
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossDecisionDesk {
    pub pending_count: usize,
    pub has_urgent: bool,
    pub proposals: Vec<BossProposalItem>,
    pub inbox_and_budgets: Vec<BossInboxAlertItem>,
    pub freeze_alerts: Vec<BossFreezeEventItem>,
    #[serde(rename = "unregisteredProjects7d")]
    pub unregistered_projects_7d: Vec<String>,
    pub focus_diagnosis: String,
    pub focus_drift_warning: bool,
    pub retro_digests: Vec<BossRetroDigestItem>,
    #[serde(rename = "p0FocusItems")]
    pub p0_focus_items: Vec<BossP0ActionItem>,
}

// [游戏团队按需/定时模块] 不占常驻工位，挂在游戏研发室弹窗查阅
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStudioModuleItem {
    pub id: String,
    pub name: String,
    pub trigger_mode: String,
    pub summary: String,
    pub doc_id: Option<String>,
}

// [白名单文档阅读载荷] 只允许读取已登记的白名单 Markdown/JSON 文件
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPayload {
    pub doc_id: String,
    pub title: String,
    pub path_display: String,
    pub size_bytes: u64,
    pub content: String,
}

fn default_true_bool() -> bool {
    true
}

fn default_version_one() -> u32 {
    1
}

fn default_ingest_port() -> u16 {
    4330
}

fn default_timeout_ms() -> u64 {
    1500
}

fn default_department_core() -> DepartmentId {
    DepartmentId::CoreOps
}

fn default_room_main() -> RoomId {
    RoomId::MainHall
}

fn default_sprite_chief() -> String {
    "char_chief".to_string()
}

fn default_engine_push() -> EngineId {
    EngineId::CustomPush
}

fn default_state_active() -> WorkState {
    WorkState::Active
}

fn default_evidence_heartbeat() -> String {
    "external_heartbeat".to_string()
}

fn default_ttl_300() -> u64 {
    300
}

fn default_status_running() -> String {
    "running".to_string()
}

fn default_source_external() -> String {
    "external".to_string()
}

fn default_paperclip_url() -> String {
    "http://127.0.0.1:3100".to_string()
}

fn default_paperclip_timeout_ms() -> u64 {
    450
}

// [Paperclip 只读连接配置] 仅做本地 GET 状态检查，绝不写入或抢占入口
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperclipConfig {
    #[serde(default = "default_paperclip_url")]
    pub url: String,
    #[serde(default)]
    pub public_url: String,
    #[serde(default)]
    pub company_id: String,
    #[serde(default)]
    pub token_file: String,
    #[serde(default = "default_paperclip_timeout_ms")]
    pub timeout_ms: u64,
}

impl Default for PaperclipConfig {
    fn default() -> Self {
        Self {
            url: default_paperclip_url(),
            public_url: String::new(),
            company_id: String::new(),
            token_file: String::new(),
            timeout_ms: default_paperclip_timeout_ms(),
        }
    }
}

// [接入源开关配置] 控制本机多引擎探测、Paperclip 只读观测、零端口文件投递与 HTTP Push/Pull 接入
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorsConfig {
    #[serde(default = "default_true_bool")]
    pub codex: bool,
    #[serde(default = "default_true_bool")]
    pub antigravity: bool,
    #[serde(default = "default_true_bool")]
    pub claude_code: bool,
    #[serde(default = "default_true_bool")]
    pub cursor: bool,
    #[serde(default = "default_true_bool")]
    pub opencode: bool,
    #[serde(default = "default_true_bool")]
    pub paperclip: bool,
    #[serde(default = "default_true_bool")]
    pub json_feed: bool,
    #[serde(default = "default_true_bool")]
    pub http_pull: bool,
    #[serde(default = "default_true_bool")]
    pub http_push: bool,
}

impl Default for ConnectorsConfig {
    fn default() -> Self {
        Self {
            codex: true,
            antigravity: true,
            claude_code: true,
            cursor: true,
            opencode: true,
            paperclip: true,
            json_feed: true,
            http_pull: true,
            http_push: true,
        }
    }
}

// [自定义员工编制] 供任意团队在 team.config.json 中声明自己的 Agent 成员与归因规则
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomAgentConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub role_title: String,
    #[serde(default = "default_department_core")]
    pub department: DepartmentId,
    #[serde(default = "default_room_main")]
    pub room: RoomId,
    #[serde(default)]
    pub line_badge: String,
    #[serde(default = "default_sprite_chief")]
    pub sprite_id: String,
    #[serde(default)]
    pub codex_role: String,
    #[serde(default)]
    pub match_roles: Vec<String>,
    #[serde(default)]
    pub match_projects: Vec<String>,
    #[serde(default)]
    pub match_keywords: Vec<String>,
    #[serde(default)]
    pub profile_path: String,
    #[serde(default)]
    pub lessons_path: String,
    #[serde(default)]
    pub hard_redlines: Vec<String>,
    #[serde(default)]
    pub managed_projects: Vec<String>,
}

// [外部只读 HTTP Pull 源] 轮询用户自建 CrewAI/LangGraph/OpenClaw 状态接口
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullEndpointConfig {
    pub id: String,
    pub label: String,
    pub url: String,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
}

// [通用团队配置真值] team.config.json 持久化契约，支持零代码切换任意用户的 Agent 团队
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamConfig {
    #[serde(default = "default_version_one")]
    pub version: u32,
    #[serde(default)]
    pub mode: TeamMode,
    #[serde(default)]
    pub company_name: String,
    #[serde(default)]
    pub workspace_roots: Vec<String>,
    #[serde(default)]
    pub agent_os_root: String,
    #[serde(default)]
    pub game_studio_root: String,
    #[serde(default)]
    pub feeds_dir: String,
    #[serde(default = "default_ingest_port")]
    pub ingest_port: u16,
    #[serde(default = "default_true_bool")]
    pub enable_local_ingest_server: bool,
    #[serde(default)]
    pub connectors: ConnectorsConfig,
    #[serde(default)]
    pub paperclip: PaperclipConfig,
    #[serde(default)]
    pub pull_endpoints: Vec<PullEndpointConfig>,
    #[serde(default)]
    pub agents: Vec<CustomAgentConfig>,
}

impl Default for TeamConfig {
    fn default() -> Self {
        Self {
            version: 1,
            mode: TeamMode::Auto,
            company_name: String::new(),
            workspace_roots: Vec::new(),
            agent_os_root: String::new(),
            game_studio_root: String::new(),
            feeds_dir: String::new(),
            ingest_port: 4330,
            enable_local_ingest_server: true,
            connectors: ConnectorsConfig::default(),
            paperclip: PaperclipConfig::default(),
            pull_endpoints: Vec::new(),
            agents: Vec::new(),
        }
    }
}

// [接入运行态元数据] 暴露当前生效团队模式、配置文件路径、本地 JSON Feed 目录与 HTTP 接收地址
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationMeta {
    pub team_mode: TeamMode,
    pub configured_mode: TeamMode,
    pub config_path: String,
    pub feeds_dir: String,
    pub http_ingest_url: String,
    pub http_ingest_active: bool,
    pub discovered_agent_count: usize,
    pub external_agent_count: usize,
    #[serde(default)]
    pub paperclip_connected: bool,
    #[serde(default)]
    pub paperclip_url: String,
    #[serde(default)]
    pub paperclip_company_id: String,
    #[serde(default)]
    pub paperclip_company_name: String,
    #[serde(default)]
    pub paperclip_spend_cents: i64,
    #[serde(default)]
    pub paperclip_budget_cents: i64,
}

// [外部 Agent 心跳/注册载荷] 兼容 HTTP Push、零端口 JSON Feed 与 HTTP Pull 三种通用接入协议
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgentEvent {
    #[serde(default)]
    pub agent_id: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub role_title: Option<String>,
    #[serde(default)]
    pub department: Option<DepartmentId>,
    #[serde(default)]
    pub room: Option<RoomId>,
    #[serde(default)]
    pub line_badge: Option<String>,
    #[serde(default)]
    pub sprite_id: Option<String>,
    #[serde(default = "default_engine_push")]
    pub engine: EngineId,
    #[serde(default = "default_state_active")]
    pub work_state: WorkState,
    #[serde(default)]
    pub bubble_text: String,
    #[serde(default)]
    pub current_project: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub session_title: String,
    #[serde(default)]
    pub tokens_used: i64,
    #[serde(default = "default_evidence_heartbeat")]
    pub evidence_kind: String,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default = "default_ttl_300")]
    pub ttl_seconds: u64,
    #[serde(default)]
    pub managed_projects: Vec<String>,
    #[serde(default)]
    pub hard_redlines: Vec<String>,
    #[serde(default)]
    pub spawn_from_agent_id: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
}

impl ExternalAgentEvent {
    pub fn resolved_id(&self) -> String {
        if !self.agent_id.trim().is_empty() {
            self.agent_id.trim().to_string()
        } else {
            self.id.trim().to_string()
        }
    }
}

// [外部派单连线载荷] 供多 Agent 框架推送上下游协作脉冲
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSpawnLink {
    pub from_agent_id: String,
    pub to_agent_id: String,
    #[serde(default = "default_status_running")]
    pub status: String,
    #[serde(default = "default_engine_push")]
    pub engine: EngineId,
    #[serde(default)]
    pub project_slug: String,
    #[serde(default)]
    pub updated_at: Option<String>,
}

// [外部整队推送/拉取载荷] 单次批量同步多 Agent 状态与协作连线
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalTeamPayload {
    #[serde(default = "default_source_external")]
    pub source: String,
    #[serde(default = "default_engine_push")]
    pub engine: EngineId,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub agents: Vec<ExternalAgentEvent>,
    #[serde(default)]
    pub spawn_links: Vec<ExternalSpawnLink>,
}

// [公司全量快照] /api/snapshot 与 Tauri IPC get_snapshot 返回根对象
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanySnapshot {
    pub generated_at: String,
    pub collector_ms: u64,
    pub summary: CompanySummary,
    pub agents: Vec<AgentEmployee>,
    pub boss_decisions: BossDecisionDesk,
    pub game_studio_modules: Vec<GameStudioModuleItem>,
    pub live_sessions: Vec<EngineSessionItem>,
    pub spawn_links: Vec<SpawnLinkItem>,
    pub retro_logs: Vec<RetroLogItem>,
    pub git_history: Vec<GitCommitItem>,
    pub skills: Vec<SkillMatrixItem>,
    pub mcps: Vec<McpServerItem>,
    pub projects: Vec<ProjectSpecItem>,
    pub doc_budgets: Vec<DocBudgetItem>,
    pub data_health: Vec<DataSourceHealth>,
    #[serde(default)]
    pub integration_meta: IntegrationMeta,
}
