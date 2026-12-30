import type { AgentEmployee, CompanySnapshot } from '../types/hq';

// [格式化工具] 紧凑展示 Token 消耗数值（K / M / B）
export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(1)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(0)}K`;
  return String(tokens);
}

// [只读路径解析] 兼容标准 Agent OS 目录与任意外部团队配置路径，绝不硬编码本机私密路径或凭证
function resolveMandatoryReadPaths(agent: AgentEmployee, snapshot: CompanySnapshot): string[] {
  if (snapshot.integrationMeta.teamMode !== 'vibespace') {
    const hints: string[] = [];
    if (agent.profileDocId) hints.push(`职责规范文档 ID: ${agent.profileDocId}`);
    if (agent.lessonsDocId) hints.push(`经验库文档 ID: ${agent.lessonsDocId}`);
    if (hints.length === 0) {
      const cfgRaw = (snapshot.integrationMeta.configPath || 'team.config.json').replace(/\\/g, '/');
      const cfgBase = cfgRaw.split('/').filter(Boolean).pop() || 'team.config.json';
      hints.push(`团队配置文件: ${cfgBase}`);
    }
    return hints;
  }
  if (agent.id === 'chief-orchestrator') {
    return [
      '<agent-os>/orchestrator/POLICY.md',
      '<agent-os>/orchestrator/FREEZE_REGISTRY.json',
    ];
  }
  if (agent.id === 'retro-curator') {
    return [
      '<agent-os>/curator/SOP.md',
      '<agent-os>/curator/state.json',
    ];
  }
  if (agent.room === 'game_studio') {
    return [
      '<game-studio>/GAME_STUDIO_TEAM.md',
      '<game-studio>/lessons.md',
    ];
  }
  return [
    `<agent-os>/agents/${agent.id}/PROFILE.md`,
    `<agent-os>/agents/${agent.id}/lessons.md`,
    `<agent-os>/agents/${agent.id}/checklist.json`,
  ];
}

// [一键复制派单契约] 严格按 POLICY.md 五行任务契约规范生成纯文本只读发射包（零 API Key / 零密钥）
export function buildAgentDispatchContract(agent: AgentEmployee, snapshot: CompanySnapshot): string {
  const readPaths = resolveMandatoryReadPaths(agent, snapshot);
  const projectLabel = agent.currentProject || agent.managedProjects[0] || '待指定主线项目';
  const budgetKb = `${(agent.lessonsBytes / 1024).toFixed(1)} / ${Math.round(agent.lessonsLimitBytes / 1024)} KB`;
  const roomLabel = agent.room === 'game_studio' ? '独立游戏研发工作室' : '非游戏总部大厅';
  const redlines =
    agent.checklist.hardRedlines.length > 0
      ? agent.checklist.hardRedlines.map((item) => `  - ${item}`).join('\n')
      : '  - 严禁绕过物理冻结清单；T2/T3 改动完成后须经独立验收官实证核验。';

  return [
    `【Agent OS 派单任务契约 · 只读生成】`,
    `生成时间：${snapshot.generatedAt}`,
    `唯一负责 Agent：${agent.name}（id: ${agent.id} | ${roomLabel}${agent.lineBadge ? ` | ${agent.lineBadge}` : ''} | codexRole: ${agent.codexRole}）`,
    `当前归属项目：${projectLabel}`,
    `当前观测状态：${agent.workState}（24h 会话 ${agent.sessions24h} / Token ${formatCompactTokens(agent.tokens24h)} / 经验预算 ${budgetKb}）`,
    ``,
    `【开工前必读（严禁跳过）】`,
    ...readPaths.map((p) => `- ${p}`),
    ``,
    `【专职硬红线】`,
    redlines,
    ``,
    `【5 行任务契约骨架（请补充后直接派发）】`,
    `1. 目标（Done 定义）：<填写本次具体可验收交付物>`,
    `2. 非目标（绝不做什么）：<填写禁止顺手重构/扩散范围>`,
    `3. 唯一负责 Agent：${agent.id}（审执分离，完成后交 qa-release-verifier / E 线核验）`,
    `4. 可写路径白名单：<填写允许修改的目录或文件，其余只读>`,
    `5. 验收实证要求：<填写必须回传的单测/构建/无头实拍或截图证据>`,
  ].join('\n');
}

// [一键复制老板决策简报] 汇总待拍板提案、精力偏航比、12KB 预算与冻结监测（纯只读真值摘要）
export function buildBossDecisionBrief(snapshot: CompanySnapshot): string {
  const { bossDecisions: desk, summary } = snapshot;
  const pendingProps = desk.proposals.filter((p) => p.approvalState === 'pending');
  const freezeHits = desk.freezeAlerts.filter((f) => f.needsOverride);

  const proposalLines =
    pendingProps.length > 0
      ? pendingProps.map((p) => `  - [待拍板] ${p.title}（${p.dateLabel} · ${p.proposalCount} 条提案）`)
      : ['  - 当前无待批提案（历史提案已全部合入）'];

  const budgetLines =
    desk.inboxAndBudgets.length > 0
      ? desk.inboxAndBudgets.map((b) => `  - [${b.severity === 'high' ? '需处理' : '预警'}] ${b.title}：${b.detail}`)
      : ['  - 全部规范与 lessons.md 均在 12KB 安全预算内，inbox 无积压'];

  const freezeLines: string[] = [];
  if (desk.unregisteredProjects7d.length > 0) {
    freezeLines.push(`  - 未登记新目录活跃：${desk.unregisteredProjects7d.join('、')}`);
  }
  if (freezeHits.length > 0) {
    freezeHits.forEach((f) => {
      freezeLines.push(`  - 冻结项目触碰：${f.slug}（近 7 天 ${f.touchedSessions7d} 次，需确认破例或止损）`);
    });
  }
  if (freezeLines.length === 0) {
    freezeLines.push('  - 近 7 天零会话违规触碰 2027 物理冻结项目');
  }

  const retroLines = desk.retroDigests.map(
    (r) => `  - ${r.scheduleLabel}（${r.latestDate}）：${r.summary}`,
  );

  const p0Lines = desk.p0FocusItems.map(
    (item) => `  - [${item.priority}] ${item.slug}（24h ${item.sessions24h} 会话）：${item.focus}`,
  );

  return [
    `【OPC 项目 · 老板待决策简报】`,
    `快照时间：${snapshot.generatedAt}（5m 活跃 ${summary.activeSessions5m} · 24h 会话 ${summary.sessions24h}）`,
    `待关注/拍板总项：${desk.pendingCount} 项`,
    ``,
    `1. 精力偏航诊断：`,
    `  - 24h：P0 交付 ${summary.focus24h.p0SharePct}% vs 元工作 ${summary.focus24h.metaSharePct}%`,
    `  - 7d ：P0 交付 ${summary.focus7d.p0SharePct}% vs 元工作 ${summary.focus7d.metaSharePct}%`,
    `  - 结论：${desk.focusDiagnosis}`,
    ``,
    `2. 游戏研发经验提案箱（lessons-inbox）：`,
    ...proposalLines,
    ``,
    `3. Agent OS 收件箱与 12KB 文档预算：`,
    ...budgetLines,
    ``,
    `4. 冻结红线与未登记新坑（近 7 天）：`,
    ...freezeLines,
    ``,
    `5. 双轨复盘状态：`,
    ...retroLines,
    ``,
    `6. 活跃 P0 主线焦点：`,
    ...p0Lines,
  ].join('\n');
}

// [剪贴板写入工具] 优先使用现代 Clipboard API，兼容本地 HTTP 与无头环境兜底写入
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 降级到离屏 textarea 复制，确保本地非 HTTPS 场景稳定成功
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
