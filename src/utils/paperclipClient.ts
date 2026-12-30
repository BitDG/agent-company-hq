// [Paperclip 前端同源只读适配器] 供 Paperclip 官方 UI 插件模式直读同源 GET 接口，零写入、绝不抢占 AI 入口
import type {
  AgentEmployee,
  BossInboxAlertItem,
  CompanySnapshot,
  DataSourceHealth,
  DepartmentId,
  EngineSessionItem,
  PaperclipCompanyOption,
  RoomId,
  SpawnLinkItem,
  WorkState,
} from '../types/hq';

interface RawPaperclipCompany {
  id?: string;
  name?: string;
  issuePrefix?: string;
}

interface RawPaperclipAgent {
  id?: string;
  name?: string;
  urlKey?: string;
  role?: string;
  title?: string;
  status?: string;
  reportsTo?: string | null;
  errorReason?: string | null;
  updatedAt?: string | null;
  budgetMonthlyCents?: number;
  spentMonthlyCents?: number;
}

interface RawPaperclipIssue {
  id?: string;
  identifier?: string;
  title?: string;
  status?: string;
  assigneeAgentId?: string | null;
  parentId?: string | null;
  projectName?: string | null;
  updatedAt?: string | null;
}

interface RawPaperclipRun {
  id?: string;
  agentId?: string;
  status?: string;
  error?: string | null;
  errorCode?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt?: string | null;
}

interface RawPaperclipApproval {
  id?: string;
  type?: string;
  status?: string;
  payload?: {
    name?: string;
    plan?: string;
    title?: string;
  } | null;
}

interface RawPaperclipCosts {
  spendCents?: number;
  spentMonthlyCents?: number;
  budgetCents?: number;
  budgetMonthlyCents?: number;
}

const SPRITE_POOL: ReadonlyArray<string> = [
  'char_chief',
  'char_liveops',
  'char_visual',
  'char_uiux',
  'char_infra',
  'char_qa',
  'char_strategy',
  'char_curator',
  'char_gamedev',
  'char_game_b',
  'char_game_c',
  'char_game_d',
  'char_game_e',
];

const ACTIVE_AGENT_STATUS = new Set(['running', 'working', 'busy', 'in_progress']);
const ALERT_AGENT_STATUS = new Set(['error', 'failed', 'crashed', 'stuck']);
const ACTIVE_RUN_STATUS = new Set(['running', 'in_progress', 'queued', 'started']);
const ALERT_RUN_STATUS = new Set(['failed', 'error', 'timed_out', 'crashed']);

const SENSITIVE_RE =
  /(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|token=[A-Za-z0-9_\-]{10,})/gi;

export interface PaperclipEmbedParams {
  enabled: boolean;
  widgetCompact: boolean;
  initialCompany: string;
}

// [嵌入运行态检测] 当 URL 携带 ?embed=paperclip 或 ?source=paperclip 时切换为同源只读 Paperclip 模式
export function getPaperclipEmbedParams(): PaperclipEmbedParams {
  if (typeof window === 'undefined') {
    return { enabled: false, widgetCompact: false, initialCompany: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const embed = (params.get('embed') ?? '').trim().toLowerCase();
  const source = (params.get('source') ?? '').trim().toLowerCase();
  const enabled = embed === 'paperclip' || source === 'paperclip';
  const widgetCompact = params.get('widget') === '1';
  const initialCompany = (params.get('company') ?? '').trim();
  return { enabled, widgetCompact, initialCompany };
}

function sanitizeText(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[\r\n]+/g, ' ').replace(SENSITIVE_RE, '[REDACTED]').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function pickSprite(id: string): string {
  let acc = 0;
  for (let i = 0; i < id.length; i += 1) {
    acc += id.charCodeAt(i);
  }
  return SPRITE_POOL[acc % SPRITE_POOL.length];
}

function parseTs(value: string | null | undefined, fallbackMs: number): number {
  if (!value) return fallbackMs;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? fallbackMs : parsed;
}

function pickRoleLayout(role: string, title: string): { dept: DepartmentId; room: RoomId; badge: string } {
  const combo = `${role} ${title}`.toLowerCase();
  if (/(ceo|chief|founder|director|orchestrator|manager|lead)/.test(combo)) {
    return { dept: 'executive', room: 'main_hall', badge: 'CEO' };
  }
  if (/(game|unity|godot|3d|level|shader|audio)/.test(combo)) {
    return { dept: 'game_studio', room: 'game_studio', badge: 'GAME' };
  }
  if (/(qa|test|review|audit|security)/.test(combo)) {
    return { dept: 'core_ops', room: 'main_hall', badge: 'QA' };
  }
  if (/(design|ui|ux|art|visual)/.test(combo)) {
    return { dept: 'core_ops', room: 'main_hall', badge: 'UI' };
  }
  if (/(retro|curator|docs|writer|analyst|research)/.test(combo)) {
    return { dept: 'curator', room: 'main_hall', badge: 'DOC' };
  }
  return { dept: 'core_ops', room: 'main_hall', badge: 'PC' };
}

function buildPaperclipLink(prefix: string, tail: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const cleanPrefix = prefix.trim();
  const cleanTail = tail.replace(/^\/+/, '');
  return cleanPrefix
    ? `${origin}/${encodeURIComponent(cleanPrefix)}/${cleanTail}`
    : `${origin}/${cleanTail}`;
}

async function getReadOnlyJson<T>(path: string): Promise<T | null> {
  const resp = await fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) return null;
  return (await resp.json()) as T;
}

export interface PaperclipFetchBundle {
  snapshot: CompanySnapshot;
  companies: PaperclipCompanyOption[];
  selectedCompanyId: string;
}

// [同源只读快照构建] 仅发起 GET 白名单请求，将 Paperclip 组织与任务状态投影为标准 OPC CompanySnapshot
export async function fetchPaperclipSnapshot(preferredCompany?: string): Promise<PaperclipFetchBundle> {
  const startedAt = performance.now();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const rawCompanies =
    (await getReadOnlyJson<RawPaperclipCompany[]>('/api/companies?scope=accessible')) ??
    (await getReadOnlyJson<RawPaperclipCompany[]>('/api/companies')) ??
    [];

  const companies: PaperclipCompanyOption[] = rawCompanies
    .filter((c): c is RawPaperclipCompany & { id: string } => Boolean(c && typeof c.id === 'string' && c.id.trim()))
    .map((c) => ({
      id: c.id.trim(),
      name: sanitizeText(c.name || 'Paperclip 公司', 48),
      issuePrefix: (c.issuePrefix ?? '').trim(),
    }));

  const want = (preferredCompany ?? '').trim().toLowerCase();
  const matched =
    want !== ''
      ? companies.find(
          (c) =>
            c.id.toLowerCase() === want || c.issuePrefix.toLowerCase() === want || c.name.toLowerCase() === want,
        ) ?? null
      : companies[0] ?? null;

  if (want !== '' && !matched) {
    throw new Error(`未在可访问公司中找到指定公司（${preferredCompany}），已阻止静默切换以防上下文错配`);
  }
  const selected = matched;

  if (!selected) {
    throw new Error('Paperclip 当前无可见公司或未登录');
  }

  const cid = encodeURIComponent(selected.id);
  const [rawAgents, rawIssues, rawRuns, rawApprovals, rawCosts] = await Promise.all([
    getReadOnlyJson<RawPaperclipAgent[]>(`/api/companies/${cid}/agents`),
    getReadOnlyJson<RawPaperclipIssue[]>(
      `/api/companies/${cid}/issues?status=backlog,todo,in_progress,in_review,blocked&limit=500`,
    ),
    getReadOnlyJson<RawPaperclipRun[]>(`/api/companies/${cid}/heartbeat-runs?limit=60&summary=1`),
    getReadOnlyJson<RawPaperclipApproval[]>(`/api/companies/${cid}/approvals?status=pending`),
    getReadOnlyJson<RawPaperclipCosts>(`/api/companies/${cid}/costs/summary`),
  ]);

  const agentsList = Array.isArray(rawAgents) ? rawAgents : [];
  const issuesList = Array.isArray(rawIssues) ? rawIssues : [];
  const runsList = Array.isArray(rawRuns) ? rawRuns : [];
  const approvalsList = Array.isArray(rawApprovals) ? rawApprovals : [];
  const costsObj = rawCosts ?? {};

  const latestRunByAgent = new Map<string, { run: RawPaperclipRun; tsMs: number }>();
  for (const run of runsList) {
    const aid = (run.agentId ?? '').trim();
    if (!aid) continue;
    const tsMs = parseTs(run.finishedAt ?? run.startedAt ?? run.createdAt, nowMs);
    const prev = latestRunByAgent.get(aid);
    if (!prev || tsMs >= prev.tsMs) {
      latestRunByAgent.set(aid, { run, tsMs });
    }
  }

  const issuesByAgent = new Map<string, RawPaperclipIssue[]>();
  const issueById = new Map<string, RawPaperclipIssue>();
  for (const iss of issuesList) {
    if (iss.id) issueById.set(iss.id, iss);
    const assignee = (iss.assigneeAgentId ?? '').trim();
    if (assignee) {
      const arr = issuesByAgent.get(assignee) ?? [];
      arr.push(iss);
      issuesByAgent.set(assignee, arr);
    }
  }

  const idMap = new Map<string, string>();
  for (const ag of agentsList) {
    const rawId = (ag.id ?? '').trim();
    if (rawId) {
      idMap.set(rawId, `pc-${rawId.replace(/[^A-Za-z0-9_\-.]/g, '-')}`);
    }
  }

  const employees: AgentEmployee[] = [];
  const liveSessions: EngineSessionItem[] = [];
  const spawnLinks: SpawnLinkItem[] = [];
  const seenEdges = new Set<string>();
  let activeCount = 0;
  let active24hCount = 0;
  let summedSpend = 0;
  let summedBudget = 0;

  agentsList.forEach((ag, idx) => {
    const rawId = (ag.id ?? '').trim();
    const mappedId = idMap.get(rawId);
    if (!rawId || !mappedId) return;

    const name = sanitizeText(ag.name || rawId, 28);
    const role = (ag.role ?? '').trim();
    const title = (ag.title ?? '').trim();
    const statusRaw = (ag.status ?? 'idle').trim().toLowerCase();
    const errReason = sanitizeText(ag.errorReason ?? '', 44);
    const urlKey = (ag.urlKey ?? rawId).trim();
    const spentC = Math.max(0, Number(ag.spentMonthlyCents ?? 0));
    const budgetC = Math.max(0, Number(ag.budgetMonthlyCents ?? 0));
    summedSpend += spentC;
    summedBudget += budgetC;

    const agIssues = issuesByAgent.get(rawId) ?? [];
    const blockedIss = agIssues.find((i) => (i.status ?? '').toLowerCase() === 'blocked');
    const inProgIss = agIssues.find((i) => (i.status ?? '').toLowerCase() === 'in_progress');
    const anyOpenIss = inProgIss ?? blockedIss ?? agIssues[0];

    const runEntry = latestRunByAgent.get(rawId);
    const runStatus = (runEntry?.run.status ?? '').toLowerCase();
    const runTsMs = runEntry?.tsMs ?? parseTs(ag.updatedAt, nowMs - 3600_000);
    const runAgeSec = Math.max(0, (nowMs - runTsMs) / 1000);
    const runErr = sanitizeText(runEntry?.run.error ?? runEntry?.run.errorCode ?? '', 42);

    let workState: WorkState = 'idle';
    let bubbleText = 'Paperclip 待命中';
    let evidenceKind = `paperclip:${statusRaw || 'idle'}`;
    let eventTsMs = runTsMs;

    if (ALERT_AGENT_STATUS.has(statusRaw) || ALERT_RUN_STATUS.has(runStatus) || blockedIss) {
      workState = 'alert';
      if (blockedIss) {
        const ident = (blockedIss.identifier ?? '').trim();
        const btitle = sanitizeText(blockedIss.title ?? '任务阻塞', 34);
        bubbleText = `阻塞: ${ident} ${btitle}`.trim();
        evidenceKind = 'paperclip:issue_blocked';
        eventTsMs = nowMs;
      } else {
        bubbleText = `异常: ${errReason || runErr || '需检查运行日志'}`;
        evidenceKind = 'paperclip:run_failed';
      }
    } else if (
      ACTIVE_AGENT_STATUS.has(statusRaw) ||
      ACTIVE_RUN_STATUS.has(runStatus) ||
      (inProgIss && runAgeSec <= 900)
    ) {
      workState = 'active';
      activeCount += 1;
      if (inProgIss) {
        const ident = (inProgIss.identifier ?? '').trim();
        const ititle = sanitizeText(inProgIss.title ?? '执行中', 34);
        bubbleText = `${ident} ${ititle}`.trim();
      } else {
        bubbleText = `${selected.name} 心跳执行中`;
      }
      evidenceKind = `paperclip:run_${runStatus || statusRaw}`;
      eventTsMs = ACTIVE_AGENT_STATUS.has(statusRaw) || ACTIVE_RUN_STATUS.has(runStatus) ? nowMs : runTsMs;
    } else if (runEntry && runAgeSec <= 86400) {
      workState = 'recent';
      bubbleText = sanitizeText(anyOpenIss?.title ?? 'Paperclip 近期运行', 38);
      evidenceKind = `paperclip:run_${runStatus || 'done'}`;
    }

    const minsAgo = Math.round((Math.max(0, nowMs - eventTsMs) / 60_000) * 10) / 10;
    if (workState !== 'idle' && minsAgo <= 1440) {
      active24hCount += 1;
    }

    const { dept, room, badge } = pickRoleLayout(role, title);
    const roleParts = [title, role].filter(Boolean);
    if (budgetC > 0) {
      roleParts.push(`月预算 $${(spentC / 100).toFixed(2)}/$${(budgetC / 100).toFixed(2)}`);
    }
    const curProj = sanitizeText(anyOpenIss?.identifier || anyOpenIss?.projectName || selected.name, 38);
    const extUrl = buildPaperclipLink(selected.issuePrefix, `agents/${encodeURIComponent(urlKey)}`);
    const evIso = new Date(eventTsMs).toISOString();

    employees.push({
      id: mappedId,
      name,
      roleTitle: sanitizeText(roleParts.join(' · ') || 'Paperclip AI 员工', 96),
      department: dept,
      room,
      lineBadge: badge,
      spriteId: pickSprite(mappedId),
      deskGridX: (idx % 4) + 1,
      deskGridY: Math.floor(idx / 4) + 2,
      codexRole: rawId,
      workState,
      activeEngine: 'paperclip',
      bubbleText,
      currentProject: curProj,
      evidenceAt: evIso,
      evidenceNote: `paperclip · ${workState === 'active' ? '执行中' : workState === 'alert' ? '需关注' : `${Math.round(minsAgo)}m 前`} (${evidenceKind})`,
      sessions24h: minsAgo <= 1440 ? 1 : 0,
      tokens24h: 0,
      lessonsBytes: 0,
      lessonsLimitBytes: 12288,
      lessonsHeadlineCount: 0,
      profileDocId: null,
      lessonsDocId: null,
      externalUrl: extUrl,
      checklist: { mandatoryPrechecks: [], mandatoryDeliverables: [], hardRedlines: [] },
      managedProjects: [selected.name],
    });

    liveSessions.push({
      id: `paperclip:${mappedId}`,
      engine: 'paperclip',
      title: sanitizeText(anyOpenIss?.title || bubbleText, 58),
      model: 'paperclip',
      projectSlug: curProj,
      cwdShort: `paperclip/${selected.issuePrefix || selected.id.slice(0, 8)}`,
      agentRoleRaw: role || rawId,
      mappedAgentId: mappedId,
      attribution: 'explicit_role',
      workState,
      evidenceKind,
      updatedAt: evIso,
      minutesAgo: minsAgo,
      tokensUsed: 0,
      spawnedChildren: 0,
      category: 'p0_delivery',
    });

    const reportsTo = (ag.reportsTo ?? '').trim();
    if (reportsTo && (workState === 'active' || workState === 'alert')) {
      const fromId = idMap.get(reportsTo);
      if (fromId && fromId !== mappedId) {
        const key = `${fromId}->${mappedId}`;
        if (!seenEdges.has(key)) {
          seenEdges.add(key);
          spawnLinks.push({
            parentSessionId: `paperclip:${fromId}`,
            childSessionId: `paperclip:${mappedId}`,
            fromAgentId: fromId,
            toAgentId: mappedId,
            status: workState === 'active' ? 'running' : 'alert',
            engine: 'paperclip',
            projectSlug: curProj,
            updatedAt: evIso,
          });
        }
      }
    }
  });

  // 父子 Issue 委派脉冲连线
  for (const iss of issuesList) {
    const pid = (iss.parentId ?? '').trim();
    const childAssignee = (iss.assigneeAgentId ?? '').trim();
    if (!pid || !childAssignee) continue;
    const parentIss = issueById.get(pid);
    const parentAssignee = (parentIss?.assigneeAgentId ?? '').trim();
    if (!parentAssignee || parentAssignee === childAssignee) continue;
    const fromId = idMap.get(parentAssignee);
    const toId = idMap.get(childAssignee);
    if (!fromId || !toId) continue;
    const key = `${fromId}->${toId}`;
    if (!seenEdges.has(key)) {
      seenEdges.add(key);
      spawnLinks.push({
        parentSessionId: `paperclip:${fromId}`,
        childSessionId: `paperclip:${toId}`,
        fromAgentId: fromId,
        toAgentId: toId,
        status: iss.status ?? 'in_progress',
        engine: 'paperclip',
        projectSlug: sanitizeText(iss.identifier || selected.name, 36),
        updatedAt: nowIso,
      });
    }
  }

  // 老板待决策台只读提醒（仅展示待审批与阻塞任务 + 外链跳回 Paperclip 原生处理界面）
  const bossAlerts: BossInboxAlertItem[] = [];
  const approvalsUrl = buildPaperclipLink(selected.issuePrefix, 'approvals');
  for (const ap of approvalsList.slice(0, 8)) {
    if (!ap.id) continue;
    const apType = sanitizeText(ap.type || 'approval', 32);
    const detailTxt = sanitizeText(
      ap.payload?.name || ap.payload?.plan || ap.payload?.title || '请在 Paperclip 原页面审阅',
      72,
    );
    bossAlerts.push({
      id: `pc:approval:${ap.id}`,
      kind: 'paperclip_approval',
      title: `[Paperclip 待审批] ${apType}`,
      detail: `${selected.name} · ${detailTxt}`,
      severity: 'high',
      docId: null,
      externalUrl: approvalsUrl,
    });
  }
  for (const iss of issuesList) {
    if ((iss.status ?? '').toLowerCase() !== 'blocked') continue;
    const ident = (iss.identifier ?? iss.id?.slice(0, 8) ?? 'ISSUE').trim();
    const ititle = sanitizeText(iss.title ?? '任务阻塞', 56);
    bossAlerts.push({
      id: `pc:blocked:${iss.id ?? ident}`,
      kind: 'paperclip_blocked',
      title: `[Paperclip 任务阻塞] ${ident} · ${ititle}`,
      detail: `${selected.name} · 需返回 Paperclip 解除阻塞（OPC 仅只读监测）`,
      severity: 'high',
      docId: null,
      externalUrl: buildPaperclipLink(selected.issuePrefix, `issues/${encodeURIComponent(ident)}`),
    });
    if (bossAlerts.length >= 16) break;
  }

  const spendCents = Math.max(0, Number(costsObj.spendCents ?? costsObj.spentMonthlyCents ?? 0)) || summedSpend;
  const budgetCents = Math.max(0, Number(costsObj.budgetCents ?? costsObj.budgetMonthlyCents ?? 0)) || summedBudget;
  const budgetNote =
    budgetCents > 0
      ? ` · 月耗 $${(spendCents / 100).toFixed(2)}/$${(budgetCents / 100).toFixed(2)}`
      : spendCents > 0
        ? ` · 月耗 $${(spendCents / 100).toFixed(2)}`
        : '';

  const dataHealth: DataSourceHealth[] = [
    {
      sourceId: 'paperclip',
      label: 'Paperclip 同源只读监测',
      engine: 'paperclip',
      ok: true,
      recordCount: employees.length,
      schemaHint: `${selected.name} (${selected.issuePrefix || selected.id.slice(0, 8)})`,
      note: `只读同步 ${employees.length} 员工 · ${issuesList.length} 活跃任务 · ${approvalsList.length} 待审批`,
    },
  ];

  const snapshot: CompanySnapshot = {
    generatedAt: nowIso,
    collectorMs: Math.round(performance.now() - startedAt),
    summary: {
      companyName: selected.name,
      activeAgentsNow: activeCount,
      totalAgents: employees.length,
      activeSessions5m: activeCount,
      sessions24h: active24hCount,
      totalSkillsUnique: 0,
      totalMcpConfigured: 0,
      frozenProjectsCount: 0,
      activeProjectsCount: issuesList.length,
      docBudgetViolations: 0,
      bossPendingCount: bossAlerts.length,
      focus24h: {
        windowLabel: '近 24h',
        p0DeliverySessions: active24hCount,
        metaWorkSessions: 0,
        otherSessions: 0,
        p0SharePct: active24hCount > 0 ? 100 : 0,
        metaSharePct: 0,
      },
      focus7d: {
        windowLabel: '近 7 天',
        p0DeliverySessions: active24hCount,
        metaWorkSessions: 0,
        otherSessions: 0,
        p0SharePct: active24hCount > 0 ? 100 : 0,
        metaSharePct: 0,
      },
      engines: [
        {
          engine: 'paperclip',
          label: `Paperclip · ${selected.name}`,
          totalSessions: employees.length,
          active5m: activeCount,
          active24h: active24hCount,
          tokens24h: 0,
          skillCount: 0,
          mcpCount: 0,
          available: true,
          note: `只读同源同步 ${employees.length} 员工 · ${approvalsList.length} 待审${budgetNote}`,
        },
      ],
    },
    agents: employees,
    bossDecisions: {
      pendingCount: bossAlerts.length,
      hasUrgent: bossAlerts.length > 0,
      proposals: [],
      inboxAndBudgets: bossAlerts,
      freezeAlerts: [],
      unregisteredProjects7d: [],
      focusDiagnosis:
        bossAlerts.length > 0
          ? `Paperclip「${selected.name}」当前有 ${bossAlerts.length} 项待审/阻塞事项，请点击外链返回 Paperclip 原生界面处理。`
          : `Paperclip「${selected.name}」当前运行平稳，共 ${employees.length} 位员工，${activeCount} 位执行中${budgetNote}。`,
      focusDriftWarning: false,
      retroDigests: [],
      p0FocusItems: [],
    },
    gameStudioModules: [],
    liveSessions: liveSessions.sort((a, b) => a.minutesAgo - b.minutesAgo),
    spawnLinks: spawnLinks.slice(0, 30),
    retroLogs: [],
    gitHistory: [],
    skills: [],
    mcps: [],
    projects: [],
    docBudgets: [],
    dataHealth,
    integrationMeta: {
      teamMode: 'auto',
      configuredMode: 'auto',
      configPath: 'paperclip-plugin (read-only)',
      feedsDir: '',
      httpIngestUrl: '',
      httpIngestActive: false,
      discoveredAgentCount: employees.length,
      externalAgentCount: employees.length,
      paperclipConnected: true,
      paperclipUrl: typeof window !== 'undefined' ? window.location.origin : '',
      paperclipCompanyId: selected.id,
      paperclipCompanyName: selected.name,
      paperclipSpendCents: spendCents,
      paperclipBudgetCents: budgetCents,
    },
  };

  return {
    snapshot,
    companies,
    selectedCompanyId: selected.id,
  };
}
