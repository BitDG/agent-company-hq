// [核心数据契约] 严格映射 backend/models.py（方案 A：13 常驻岗 + 空置老板待决策台 + 游戏研发室 3 模块）

export type EngineId =
  | 'codex'
  | 'antigravity'
  | 'claude'
  | 'cursor'
  | 'opencode'
  | 'paperclip'
  | 'custom_push'
  | 'json_feed'
  | 'http_pull'
  | 't3'
  | 'agent-os';
export type WorkState = 'active' | 'recent' | 'idle' | 'alert' | 'unknown';
export type EmployeeMood =
  | 'working'
  | 'dispatching'
  | 'reviewing'
  | 'coffee'
  | 'slacking'
  | 'reading'
  | 'alert';
export type DepartmentId = 'executive' | 'core_ops' | 'game_studio' | 'curator';
export type RoomId = 'main_hall' | 'game_studio';
export type AttributionMode = 'explicit_role' | 'project_inferred' | 'unassigned';
export type TeamMode = 'auto' | 'vibespace' | 'custom';

export type DrawerTabId =
  | 'boss'
  | 'employee'
  | 'engines'
  | 'retros'
  | 'skills_mcp'
  | 'projects'
  | 'connectors';

export interface DataSourceHealth {
  sourceId: string;
  label: string;
  engine: EngineId;
  ok: boolean;
  recordCount: number;
  schemaHint: string;
  note: string;
}

export interface EngineMetrics {
  engine: EngineId;
  label: string;
  totalSessions: number;
  active5m: number;
  active24h: number;
  tokens24h: number;
  skillCount: number;
  mcpCount: number;
  available: boolean;
  note: string;
}

export interface FocusBalance {
  windowLabel: string;
  p0DeliverySessions: number;
  metaWorkSessions: number;
  otherSessions: number;
  p0SharePct: number;
  metaSharePct: number;
}

export interface CompanySummary {
  companyName: string;
  activeAgentsNow: number;
  totalAgents: number;
  activeSessions5m: number;
  sessions24h: number;
  totalSkillsUnique: number;
  totalMcpConfigured: number;
  frozenProjectsCount: number;
  activeProjectsCount: number;
  docBudgetViolations: number;
  bossPendingCount: number;
  focus24h: FocusBalance;
  focus7d: FocusBalance;
  engines: EngineMetrics[];
}

export interface AgentChecklist {
  mandatoryPrechecks: string[];
  mandatoryDeliverables: string[];
  hardRedlines: string[];
}

export interface AgentEmployee {
  id: string;
  name: string;
  roleTitle: string;
  department: DepartmentId;
  room: RoomId;
  lineBadge: string;
  spriteId: string;
  deskGridX: number;
  deskGridY: number;
  codexRole: string;
  workState: WorkState;
  activeEngine: EngineId | null;
  bubbleText: string;
  currentProject: string;
  evidenceAt: string | null;
  evidenceNote: string;
  sessions24h: number;
  tokens24h: number;
  lessonsBytes: number;
  lessonsLimitBytes: number;
  lessonsHeadlineCount: number;
  profileDocId: string | null;
  lessonsDocId: string | null;
  externalUrl?: string | null;
  checklist: AgentChecklist;
  managedProjects: string[];
}

export interface BossProposalItem {
  id: string;
  title: string;
  fileName: string;
  approvalState: 'pending' | 'approved';
  approvalNote: string;
  proposalCount: number;
  dateLabel: string;
  docId: string;
}

export interface BossInboxAlertItem {
  id: string;
  kind:
    | 'inbox_file'
    | 'budget_warning'
    | 'budget_exceeded'
    | 'paperclip_approval'
    | 'paperclip_blocked';
  title: string;
  detail: string;
  severity: 'high' | 'medium';
  docId: string | null;
  externalUrl?: string | null;
}

export interface BossFreezeEventItem {
  slug: string;
  reason: string;
  touchedSessions7d: number;
  latestTouchedAt: string | null;
  needsOverride: boolean;
  specDocId: string | null;
}

export interface BossRetroDigestItem {
  domain: 'agent_os' | 'game_studio';
  title: string;
  scheduleLabel: string;
  latestDate: string;
  status: 'fresh' | 'pending_today';
  summary: string;
  docId: string | null;
}

export interface BossP0ActionItem {
  slug: string;
  priority: string;
  ownerAgentId: string;
  focus: string;
  sessions24h: number;
  tokens24h: number;
  specDocId: string | null;
}

export interface BossDecisionDesk {
  pendingCount: number;
  hasUrgent: boolean;
  proposals: BossProposalItem[];
  inboxAndBudgets: BossInboxAlertItem[];
  freezeAlerts: BossFreezeEventItem[];
  unregisteredProjects7d: string[];
  focusDiagnosis: string;
  focusDriftWarning: boolean;
  retroDigests: BossRetroDigestItem[];
  p0FocusItems: BossP0ActionItem[];
}

export interface GameStudioModuleItem {
  id: string;
  name: string;
  triggerMode: string;
  summary: string;
  docId: string | null;
}

export interface EngineSessionItem {
  id: string;
  engine: EngineId;
  title: string;
  model: string;
  projectSlug: string;
  cwdShort: string;
  agentRoleRaw: string;
  mappedAgentId: string | null;
  attribution: AttributionMode;
  workState: WorkState;
  evidenceKind: string;
  updatedAt: string;
  minutesAgo: number;
  tokensUsed: number;
  spawnedChildren: number;
  category: 'p0_delivery' | 'meta_work' | 'game_studio' | 'other';
}

export interface SpawnLinkItem {
  parentSessionId: string;
  childSessionId: string;
  fromAgentId: string;
  toAgentId: string;
  status: string;
  engine: EngineId;
  projectSlug: string;
  updatedAt: string;
}

export interface RetroLogItem {
  id: string;
  title: string;
  domain: 'agent_os' | 'game_studio' | 'codex_memory';
  dateLabel: string;
  sizeBytes: number;
  summary: string;
  docId: string;
}

export interface GitCommitItem {
  sha: string;
  date: string;
  subject: string;
  repo: string;
}

export interface SkillMatrixItem {
  name: string;
  description: string;
  category: string;
  engines: EngineId[];
  isBuiltin: boolean;
  hasConflict: boolean;
  docId: string | null;
}

export interface McpServerItem {
  name: string;
  engines: EngineId[];
  command: string;
  transport: string;
  enabled: boolean;
  sourceLabel: string;
}

export interface ProjectSpecItem {
  slug: string;
  pathDisplay: string;
  zone: 'game_studio' | 'active_non_game' | 'frozen';
  priority: string;
  ownerAgentId: string;
  status: string;
  focusOrReason: string;
  hasAgentsMd: boolean;
  agentsBytes: number;
  specDocId: string | null;
  sessions24h: number;
  tokens24h: number;
}

export interface DocBudgetItem {
  category: string;
  label: string;
  exists: boolean;
  bytesActual: number;
  bytesLimit: number;
  passed: boolean;
  docId: string | null;
}

export interface DocumentPayload {
  docId: string;
  title: string;
  pathDisplay: string;
  sizeBytes: number;
  content: string;
}

export interface PaperclipConfig {
  url: string;
  publicUrl: string;
  companyId: string;
  tokenFile: string;
  timeoutMs: number;
}

export interface ConnectorsConfig {
  codex: boolean;
  antigravity: boolean;
  claudeCode: boolean;
  cursor: boolean;
  opencode: boolean;
  paperclip: boolean;
  jsonFeed: boolean;
  httpPull: boolean;
  httpPush: boolean;
}

export interface CustomAgentConfig {
  id: string;
  name: string;
  roleTitle: string;
  department: DepartmentId;
  room: RoomId;
  lineBadge: string;
  spriteId: string;
  codexRole: string;
  matchRoles: string[];
  matchProjects: string[];
  matchKeywords: string[];
  profilePath: string;
  lessonsPath: string;
  hardRedlines: string[];
  managedProjects: string[];
}

export interface PullEndpointConfig {
  id: string;
  label: string;
  url: string;
  enabled: boolean;
  timeoutMs: number;
}

export interface TeamConfig {
  version: number;
  mode: TeamMode;
  companyName: string;
  workspaceRoots: string[];
  agentOsRoot: string;
  gameStudioRoot: string;
  feedsDir: string;
  ingestPort: number;
  enableLocalIngestServer: boolean;
  connectors: ConnectorsConfig;
  paperclip?: PaperclipConfig;
  pullEndpoints: PullEndpointConfig[];
  agents: CustomAgentConfig[];
}

export interface PaperclipCompanyOption {
  id: string;
  name: string;
  issuePrefix: string;
}

export interface IntegrationMeta {
  teamMode: TeamMode;
  configuredMode: TeamMode;
  configPath: string;
  feedsDir: string;
  httpIngestUrl: string;
  httpIngestActive: boolean;
  discoveredAgentCount: number;
  externalAgentCount: number;
  paperclipConnected?: boolean;
  paperclipUrl?: string;
  paperclipCompanyId?: string;
  paperclipCompanyName?: string;
  paperclipSpendCents?: number;
  paperclipBudgetCents?: number;
}

export interface ExternalAgentEvent {
  agentId: string;
  name?: string;
  roleTitle?: string;
  department?: DepartmentId;
  room?: RoomId;
  lineBadge?: string;
  spriteId?: string;
  engine?: EngineId;
  workState?: WorkState;
  bubbleText?: string;
  currentProject?: string;
  model?: string;
  sessionTitle?: string;
  tokensUsed?: number;
  evidenceKind?: string;
  updatedAt?: string;
  ttlSeconds?: number;
  managedProjects?: string[];
  hardRedlines?: string[];
  spawnFromAgentId?: string;
  externalUrl?: string | null;
}

export interface CompanySnapshot {
  generatedAt: string;
  collectorMs: number;
  summary: CompanySummary;
  agents: AgentEmployee[];
  bossDecisions: BossDecisionDesk;
  gameStudioModules: GameStudioModuleItem[];
  liveSessions: EngineSessionItem[];
  spawnLinks: SpawnLinkItem[];
  retroLogs: RetroLogItem[];
  gitHistory: GitCommitItem[];
  skills: SkillMatrixItem[];
  mcps: McpServerItem[];
  projects: ProjectSpecItem[];
  docBudgets: DocBudgetItem[];
  dataHealth: DataSourceHealth[];
  integrationMeta: IntegrationMeta;
}

export interface AtlasSliceEntry {
  id: string;
  category: string;
  x: number;
  y: number;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  srcFile: string;
}

export interface KairoAtlasManifest {
  version: string;
  plate: { file: string; width: number; height: number };
  atlas: { file: string; width: number; height: number };
  slices: Record<string, AtlasSliceEntry>;
}

export interface FacilityHotspot {
  id: string;
  label: string;
  subtitle: string;
  spriteId: string;
  gridX: number;
  gridY: number;
  scale: number;
  targetTab: DrawerTabId;
  badgeKey: 'mcp' | 'retros' | 'projects' | 'skills' | 'boss' | 'engines';
}

// [虚拟桌面总边界] 包围全部物理显示器的最小矩形
export interface VirtualBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

// [本机物理显示器信息] 真实映射当前操作系统单块显示器的位置、分辨率、DPI 与朝向
export interface HostDisplayInfo {
  id: string;
  index: number;
  deviceName: string;
  label: string;
  isPrimary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  orientation: 'landscape' | 'portrait';
}

// [本机多屏拓扑快照] 驱动老板办公桌动态屏幕排布与实景桌面选屏
export interface HostDisplayTopology {
  platform: string;
  source: 'tauri_native' | 'python_native' | 'browser_fallback';
  totalCount: number;
  virtualBounds: VirtualBounds;
  displays: HostDisplayInfo[];
  detectedAt: string;
}

// [实时桌面抓屏载荷] 单块物理显示器的缩放图像 Data URL（严格回环本地）
export interface DisplayCapturePayload {
  displayId: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  mimeType: string;
  dataUrl: string;
  capturedAt: string;
  excludesSelfWindow: boolean;
}

// [真实桌面双向切换态] 追踪 Tauri 桌面端 Shift+1 切出/切回状态与防套娃排除开关
export interface DesktopSwitchState {
  switchedToDesktop: boolean;
  returnHotkeyArmed: boolean;
  returnHotkeyLabel: string;
  captureExcludeSelf: boolean;
}
