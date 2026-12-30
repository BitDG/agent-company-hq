"""[数据模型] OPC 项目严格 Pydantic 边界校验模型（方案 A：13 常驻岗 + 空置老板待决策台 + 多团队扩展）。"""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

EngineId = Literal[
    "codex",
    "antigravity",
    "claude",
    "cursor",
    "opencode",
    "paperclip",
    "custom_push",
    "json_feed",
    "http_pull",
    "t3",
    "agent-os",
]
WorkState = Literal["active", "recent", "idle", "alert", "unknown"]
DepartmentId = Literal["executive", "core_ops", "game_studio", "curator"]
RoomId = Literal["main_hall", "game_studio"]
AttributionMode = Literal["explicit_role", "project_inferred", "unassigned"]
TeamMode = Literal["auto", "vibespace", "custom"]


class DataSourceHealth(BaseModel):
    """[数据源健康] 记录每个上游只读源的可达性、schema 指纹与降级原因。"""

    sourceId: str
    label: str
    engine: EngineId
    ok: bool
    recordCount: int = 0
    schemaHint: str = ""
    note: str = ""


class EngineMetrics(BaseModel):
    """[引擎汇总指标] Codex 与 Antigravity 独立口径统计。"""

    engine: EngineId
    label: str
    totalSessions: int = 0
    active5m: int = 0
    active24h: int = 0
    tokens24h: int = 0
    skillCount: int = 0
    mcpCount: int = 0
    available: bool = True
    note: str = ""


class FocusBalance(BaseModel):
    """[经营仪表盘] 过去 24h/7d 的 P0 主线交付与元工作会话占比。"""

    windowLabel: str
    p0DeliverySessions: int = 0
    metaWorkSessions: int = 0
    otherSessions: int = 0
    p0SharePct: float = 0.0
    metaSharePct: float = 0.0


class CompanySummary(BaseModel):
    """[公司经营总览] 顶部开罗风 HUD 经营数据。"""

    companyName: str
    activeAgentsNow: int
    totalAgents: int
    activeSessions5m: int
    sessions24h: int
    totalSkillsUnique: int
    totalMcpConfigured: int
    frozenProjectsCount: int
    activeProjectsCount: int
    docBudgetViolations: int
    bossPendingCount: int = 0
    focus24h: FocusBalance
    focus7d: FocusBalance
    engines: list[EngineMetrics]


class AgentChecklist(BaseModel):
    """[员工检查清单] 来自 _agent-os/agents/<id>/checklist.json。"""

    mandatoryPrechecks: list[str] = Field(default_factory=list)
    mandatoryDeliverables: list[str] = Field(default_factory=list)
    hardRedlines: list[str] = Field(default_factory=list)


class AgentEmployee(BaseModel):
    """[公司员工工位] 映射 2.5D 分房办公室里的 13 位常驻实干岗。"""

    id: str
    name: str
    roleTitle: str
    department: DepartmentId
    room: RoomId = "main_hall"
    lineBadge: str = ""
    spriteId: str
    deskGridX: int
    deskGridY: int
    codexRole: str
    workState: WorkState
    activeEngine: EngineId | None = None
    bubbleText: str = ""
    currentProject: str = ""
    evidenceAt: str | None = None
    evidenceNote: str = ""
    sessions24h: int = 0
    tokens24h: int = 0
    lessonsBytes: int = 0
    lessonsLimitBytes: int = 12288
    lessonsHeadlineCount: int = 0
    profileDocId: str | None = None
    lessonsDocId: str | None = None
    externalUrl: str | None = None
    checklist: AgentChecklist = Field(default_factory=AgentChecklist)
    managedProjects: list[str] = Field(default_factory=list)


class EngineSessionItem(BaseModel):
    """[双引擎会话快照] Codex / Antigravity 脱敏只读会话项，严禁包含原文对话。"""

    id: str
    engine: EngineId
    title: str
    model: str
    projectSlug: str
    cwdShort: str
    agentRoleRaw: str = ""
    mappedAgentId: str | None = None
    attribution: AttributionMode = "unassigned"
    workState: WorkState
    evidenceKind: str
    updatedAt: str
    minutesAgo: float
    tokensUsed: int = 0
    spawnedChildren: int = 0
    category: Literal["p0_delivery", "meta_work", "game_studio", "other"] = "other"


class SpawnLinkItem(BaseModel):
    """[派单连线] 来自 Codex thread_spawn_edges 或活跃关联，渲染办公室数据脉冲。"""

    parentSessionId: str
    childSessionId: str
    fromAgentId: str
    toAgentId: str
    status: str
    engine: EngineId
    projectSlug: str
    updatedAt: str


class RetroLogItem(BaseModel):
    """[复盘记录] 来自 _agent-os/retro-logs、_shared/game-studio/retro-logs 与 Codex memories。"""

    id: str
    title: str
    domain: Literal["agent_os", "game_studio", "codex_memory"]
    dateLabel: str
    sizeBytes: int
    summary: str
    docId: str


class GitCommitItem(BaseModel):
    """[公司演进编年史] 来自 _agent-os / game-studio Git 提交历史。"""

    sha: str
    date: str
    subject: str
    repo: str


class SkillMatrixItem(BaseModel):
    """[技能矩阵条目] 跨 Codex / Antigravity / Claude 的 Skill 脱敏元数据。"""

    name: str
    description: str
    category: str
    engines: list[EngineId]
    isBuiltin: bool = False
    hasConflict: bool = False
    docId: str | None = None


class McpServerItem(BaseModel):
    """[MCP 机房台账] 严格白名单字段，绝不含 env/headers/密钥。"""

    name: str
    engines: list[EngineId]
    command: str
    transport: str
    enabled: bool = True
    sourceLabel: str


class ProjectSpecItem(BaseModel):
    """[项目规范与冻结红绿灯] 融合 FREEZE_REGISTRY.json 与项目本地 AGENTS.md/SPEC。"""

    slug: str
    pathDisplay: str
    zone: Literal["game_studio", "active_non_game", "frozen"]
    priority: str
    ownerAgentId: str
    status: str
    focusOrReason: str
    hasAgentsMd: bool = False
    agentsBytes: int = 0
    specDocId: str | None = None
    sessions24h: int = 0
    tokens24h: int = 0


class DocBudgetItem(BaseModel):
    """[文档体积健康项] 对齐 check_doc_budget.py 门禁。"""

    category: str
    label: str
    exists: bool
    bytesActual: int
    bytesLimit: int
    passed: bool
    docId: str | None = None


class BossProposalItem(BaseModel):
    """[老板决策-提案箱] 游戏团队 lessons-inbox/*.md 提案审批状态。"""

    id: str
    title: str
    fileName: str
    approvalState: Literal["pending", "approved"]
    approvalNote: str
    proposalCount: int = 0
    dateLabel: str
    docId: str


class BossInboxAlertItem(BaseModel):
    """[老板决策-收件箱与超预算告警] _agent-os/inbox、文档体积预警与 Paperclip 只读待审批/阻塞提醒。"""

    id: str
    kind: Literal[
        "inbox_file",
        "budget_warning",
        "budget_exceeded",
        "paperclip_approval",
        "paperclip_blocked",
    ]
    title: str
    detail: str
    severity: Literal["high", "medium"]
    docId: str | None = None
    externalUrl: str | None = None


class BossFreezeEventItem(BaseModel):
    """[老板决策-冻结红线与破例监测] 检测近 7 天是否触碰冻结目录。"""

    slug: str
    reason: str
    touchedSessions7d: int = 0
    latestTouchedAt: str | None = None
    needsOverride: bool = False
    specDocId: str | None = None


class BossRetroDigestItem(BaseModel):
    """[老板决策-双轨复盘摘要] 22:00 非游戏复盘与 22:30 游戏复盘状态。"""

    domain: Literal["agent_os", "game_studio"]
    title: str
    scheduleLabel: str
    latestDate: str
    status: Literal["fresh", "pending_today"]
    summary: str
    docId: str | None = None


class BossP0ActionItem(BaseModel):
    """[老板决策-P0主线重点] 需老板推进或拍板的活跃 P0 项目。"""

    slug: str
    priority: str
    ownerAgentId: str
    focus: str
    sessions24h: int = 0
    tokens24h: int = 0
    specDocId: str | None = None


class BossDecisionDesk(BaseModel):
    """[空置老板位待决策台] 聚合 5 类老板专属只读审批与战略风控信号。"""

    pendingCount: int = 0
    hasUrgent: bool = False
    proposals: list[BossProposalItem] = Field(default_factory=list)
    inboxAndBudgets: list[BossInboxAlertItem] = Field(default_factory=list)
    freezeAlerts: list[BossFreezeEventItem] = Field(default_factory=list)
    unregisteredProjects7d: list[str] = Field(default_factory=list)
    focusDiagnosis: str = ""
    focusDriftWarning: bool = False
    retroDigests: list[BossRetroDigestItem] = Field(default_factory=list)
    p0FocusItems: list[BossP0ActionItem] = Field(default_factory=list)


class GameStudioModuleItem(BaseModel):
    """[游戏团队按需/定时模块] 不占常驻工位，挂在游戏研发室弹窗查阅（M 市场 / ADR 转正 / 22:30 Curator）。"""

    id: str
    name: str
    triggerMode: str
    summary: str
    docId: str | None = None


class DocumentPayload(BaseModel):
    """[白名单文档阅读载荷] 只允许读取已登记的白名单 Markdown/JSON 文件。"""

    docId: str
    title: str
    pathDisplay: str
    sizeBytes: int
    content: str


class ConnectorsConfig(BaseModel):
    """[接入源开关配置] 控制本机多引擎探测、Paperclip 只读观测、零端口文件投递与 HTTP Push/Pull 接入。"""

    codex: bool = True
    antigravity: bool = True
    claudeCode: bool = True
    cursor: bool = True
    opencode: bool = True
    paperclip: bool = True
    jsonFeed: bool = True
    httpPull: bool = True
    httpPush: bool = True


class PaperclipConfig(BaseModel):
    """[Paperclip 只读连接配置] 仅做本地 GET 状态检查，绝不写入或抢占入口；密钥只通过环境变量或 tokenFile 后端读取。"""

    url: str = "http://127.0.0.1:3100"
    publicUrl: str = ""
    companyId: str = ""
    tokenFile: str = ""
    timeoutMs: int = 450


class CustomAgentConfig(BaseModel):
    """[自定义员工编制] 供任意团队在 team.config.json 中声明自己的 Agent 成员与归因规则。"""

    id: str
    name: str
    roleTitle: str = ""
    department: DepartmentId = "core_ops"
    room: RoomId = "main_hall"
    lineBadge: str = ""
    spriteId: str = "char_chief"
    codexRole: str = ""
    matchRoles: list[str] = Field(default_factory=list)
    matchProjects: list[str] = Field(default_factory=list)
    matchKeywords: list[str] = Field(default_factory=list)
    profilePath: str = ""
    lessonsPath: str = ""
    hardRedlines: list[str] = Field(default_factory=list)
    managedProjects: list[str] = Field(default_factory=list)


class PullEndpointConfig(BaseModel):
    """[外部只读 HTTP Pull 源] 轮询用户自建 CrewAI/LangGraph/OpenClaw 状态接口。"""

    id: str
    label: str
    url: str
    enabled: bool = True
    timeoutMs: int = 1500


class TeamConfig(BaseModel):
    """[通用团队配置真值] team.config.json 持久化契约，支持零代码切换任意用户的 Agent 团队。"""

    version: int = 1
    mode: TeamMode = "auto"
    companyName: str = ""
    workspaceRoots: list[str] = Field(default_factory=list)
    agentOsRoot: str = ""
    gameStudioRoot: str = ""
    feedsDir: str = ""
    ingestPort: int = 4330
    enableLocalIngestServer: bool = True
    connectors: ConnectorsConfig = Field(default_factory=ConnectorsConfig)
    paperclip: PaperclipConfig = Field(default_factory=PaperclipConfig)
    pullEndpoints: list[PullEndpointConfig] = Field(default_factory=list)
    agents: list[CustomAgentConfig] = Field(default_factory=list)


class IntegrationMeta(BaseModel):
    """[接入运行态元数据] 暴露当前生效团队模式、配置文件路径、本地 JSON Feed 目录、HTTP 接收与 Paperclip 只读连接状态。"""

    teamMode: TeamMode = "auto"
    configuredMode: TeamMode = "auto"
    configPath: str = ""
    feedsDir: str = ""
    httpIngestUrl: str = ""
    httpIngestActive: bool = False
    discoveredAgentCount: int = 0
    externalAgentCount: int = 0
    paperclipConnected: bool = False
    paperclipUrl: str = ""
    paperclipCompanyId: str = ""
    paperclipCompanyName: str = ""
    paperclipSpendCents: int = 0
    paperclipBudgetCents: int = 0


class ExternalAgentEvent(BaseModel):
    """[外部 Agent 心跳/注册载荷] 兼容 HTTP Push、零端口 JSON Feed 与 HTTP Pull 三种通用接入协议。"""

    agentId: str = ""
    id: str = ""
    name: str | None = None
    roleTitle: str | None = None
    department: DepartmentId | None = None
    room: RoomId | None = None
    lineBadge: str | None = None
    spriteId: str | None = None
    engine: EngineId = "custom_push"
    workState: WorkState = "active"
    bubbleText: str = ""
    currentProject: str = ""
    model: str = ""
    sessionTitle: str = ""
    tokensUsed: int = 0
    evidenceKind: str = "external_heartbeat"
    updatedAt: str | None = None
    ttlSeconds: int = 300
    managedProjects: list[str] = Field(default_factory=list)
    hardRedlines: list[str] = Field(default_factory=list)
    spawnFromAgentId: str | None = None
    externalUrl: str | None = None

    def resolved_id(self) -> str:
        return (self.agentId or self.id).strip()


class ExternalSpawnLink(BaseModel):
    """[外部派单连线载荷] 供多 Agent 框架推送上下游协作脉冲。"""

    fromAgentId: str
    toAgentId: str
    status: str = "running"
    engine: EngineId = "custom_push"
    projectSlug: str = ""
    updatedAt: str | None = None


class ExternalTeamPayload(BaseModel):
    """[外部整队推送/拉取载荷] 单次批量同步多 Agent 状态与协作连线。"""

    source: str = "external"
    engine: EngineId = "custom_push"
    updatedAt: str | None = None
    agents: list[ExternalAgentEvent] = Field(default_factory=list)
    spawnLinks: list[ExternalSpawnLink] = Field(default_factory=list)


class CompanySnapshot(BaseModel):
    """[公司全量快照] /api/snapshot 返回根对象。"""

    generatedAt: str
    collectorMs: int
    summary: CompanySummary
    agents: list[AgentEmployee]
    bossDecisions: BossDecisionDesk
    gameStudioModules: list[GameStudioModuleItem]
    liveSessions: list[EngineSessionItem]
    spawnLinks: list[SpawnLinkItem]
    retroLogs: list[RetroLogItem]
    gitHistory: list[GitCommitItem]
    skills: list[SkillMatrixItem]
    mcps: list[McpServerItem]
    projects: list[ProjectSpecItem]
    docBudgets: list[DocBudgetItem]
    dataHealth: list[DataSourceHealth]
    integrationMeta: IntegrationMeta = Field(default_factory=IntegrationMeta)
