import { useLayoutEffect, useRef, useState } from 'react';
import { resolveModelAiBrand, resolvePrimaryAiBrand } from '../engine/aiBrandIcons';
import {
  COMPANY_FACILITIES,
  MOOD_VISUALS,
  WALL_INTERACTIVE_SPECS,
  deriveBaseMood,
  resolveEvidenceConfidence,
  resolveSafeSpriteId,
} from '../engine/officeLayout';
import { resolveAssetUrl } from '../utils/assetUrl';
import type { DeskScreenCategory } from '../engine/deskScreens';
import type { LightingPreference } from '../engine/officeAtmosphere';
import type {
  AgentEmployee,
  CompanySnapshot,
  DisplayCapturePayload,
  DrawerTabId,
  HostDisplayTopology,
  WorkState,
} from '../types/hq';
import { formatCompactTokens } from '../utils/contractClipboard';
import { AiBrandIcon } from './AiBrandIcon';
import type { CanvasHoverTarget } from './KairoOfficeCanvas';

interface OfficeHoverCardProps {
  target: CanvasHoverTarget | null;
  snapshot: CompanySnapshot;
  hostTopology: HostDisplayTopology | null;
  thumbnailPayloads: Record<string, DisplayCapturePayload>;
  lightingPref: LightingPreference;
  pureIslandMode: boolean;
  sseConnected: boolean;
  onCardMouseEnter: () => void;
  onCardMouseLeave: () => void;
  onOpenAgent: (agentId: string) => void;
  onOpenFacility: (tab: DrawerTabId) => void;
  onOpenSkillsSubTab: (sub: 'skills' | 'mcps') => void;
  onLightingPrefChange: (pref: LightingPreference) => void;
  onTogglePureIsland: () => void;
  onRefresh: () => void;
  onOpenBossDesktop: (displayId?: string) => void;
  onSwitchToRealDesktop: () => void;
  onOpenDocument: (docId: string) => void;
  onCopyAgentContract: (agent: AgentEmployee) => void;
  onCopyBossBrief: () => void;
}

const SCREEN_CATEGORY_CLS: Record<DeskScreenCategory, string> = {
  work: 'bg-kairo-codex-soft text-kairo-codex',
  review: 'bg-kairo-paper-warm text-kairo-ink',
  game: 'bg-kairo-mint-soft text-kairo-mint',
  slack: 'bg-kairo-claude-soft text-kairo-claude',
  off: 'bg-kairo-slate-soft text-kairo-slate',
  alert: 'bg-kairo-coral-soft text-kairo-coral',
};

const LIGHTING_OPTIONS: ReadonlyArray<{ id: LightingPreference; label: string }> = [
  { id: 'auto', label: '自动' },
  { id: 'day', label: '晴日' },
  { id: 'sunset', label: '晚霞' },
  { id: 'night', label: '深夜' },
];

const STATE_DOT_CLASS: Record<WorkState, string> = {
  alert: 'bg-kairo-coral animate-pulse',
  active: 'bg-kairo-mint',
  recent: 'bg-kairo-codex',
  idle: 'bg-kairo-slate',
  unknown: 'bg-kairo-slate',
};

const STATE_TEXT: Record<WorkState, string> = {
  alert: '告警',
  active: '实时执行',
  recent: '近期已结束',
  idle: '待机空闲',
  unknown: '未知',
};

// [280ms 悬停轻量浮卡 L1] 渐进式信息披露：画布平时零标签，悬停 280ms 显现紧凑羊皮纸卡，自动防视口溢出翻转
export function OfficeHoverCard({
  target,
  snapshot,
  hostTopology,
  thumbnailPayloads,
  lightingPref,
  pureIslandMode,
  sseConnected,
  onCardMouseEnter,
  onCardMouseLeave,
  onOpenAgent,
  onOpenFacility,
  onOpenSkillsSubTab,
  onLightingPrefChange,
  onTogglePureIsland,
  onRefresh,
  onOpenBossDesktop,
  onSwitchToRealDesktop,
  onOpenDocument,
  onCopyAgentContract,
  onCopyBossBrief,
}: OfficeHoverCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  useLayoutEffect(() => {
    if (!target) return;
    const el = cardRef.current;
    const cardW = el ? el.offsetWidth : 284;
    const cardH = el ? el.offsetHeight : 196;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const topSafe = 74;

    // 优先在锚点上方偏右显现，临近边界自动向反方向翻转防裁剪
    let left = target.anchorClientX + 14;
    if (left + cardW > vw - margin) {
      left = target.anchorClientX - cardW - 14;
    }
    left = Math.max(margin, Math.min(vw - cardW - margin, left));

    let top = target.anchorClientY - cardH - 10;
    if (top < topSafe) {
      top = target.anchorClientY + 38;
    }
    top = Math.max(topSafe, Math.min(vh - cardH - margin, top));

    setPos({ left: Math.round(left), top: Math.round(top) });
  }, [target]);

  if (!target) return null;

  // ===== 1. 员工 4 段式紧凑浮卡 =====
  if (target.kind === 'agent') {
    const agent = snapshot.agents.find((a) => a.id === target.id);
    if (!agent) return null;
    const mood = deriveBaseMood(agent.id, agent.workState, agent.evidenceAt, snapshot.spawnLinks.length > 0);
    const moodInfo = MOOD_VISUALS[mood];
    const confidence = resolveEvidenceConfidence(agent);
    const budgetKb = `${(agent.lessonsBytes / 1024).toFixed(1)}/${Math.round(agent.lessonsLimitBytes / 1024)}KB`;
    const budgetHigh = agent.lessonsBytes / Math.max(1, agent.lessonsLimitBytes) > 0.9;
    const summaryText = agent.currentProject
      ? `归属项目：${agent.currentProject} · ${agent.evidenceNote}`
      : agent.evidenceNote || '近期暂无活跃工单，处于待命巡检态';
    const latestSession = snapshot.liveSessions.find((s) => s.mappedAgentId === agent.id);
    const engineBrand = agent.activeEngine
      ? resolvePrimaryAiBrand(agent.activeEngine, latestSession?.model, agent.name)
      : null;
    const modelBrand = resolveModelAiBrand(latestSession?.model);

    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label={`${agent.name} 快速悬停卡`}
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[292px] p-2.5 text-kairo-ink transition-opacity duration-150"
      >
        {/* 第 1 段：头像 + 中文名/职称 + 实时状态圆点 */}
        <div className="flex items-center gap-2">
          <div className="flex h-11 w-10 shrink-0 items-center justify-center rounded border-2 border-kairo-border bg-kairo-sky">
            <img
              src={resolveAssetUrl(`assets/kairo/slices/${resolveSafeSpriteId(agent.id, agent.spriteId)}.png`)}
              alt={agent.name}
              className="pixel-canvas h-9 w-auto object-contain"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1">
                <span className="truncate text-xs font-black text-kairo-ink">{agent.name}</span>
                {engineBrand && <AiBrandIcon brandId={engineBrand.id} size={15} />}
                {modelBrand && modelBrand !== engineBrand?.id && (
                  <AiBrandIcon brandId={modelBrand} size={15} />
                )}
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded border border-kairo-border/40 bg-kairo-cream px-1.5 py-0.5 text-[9.5px] font-bold">
                <span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT_CLASS[agent.workState]}`} />
                <span>{STATE_TEXT[agent.workState]}</span>
              </span>
            </div>
            <div className="mt-0.5 truncate text-[10px] font-semibold text-kairo-ink-soft">
              {agent.room === 'game_studio' ? '游戏研发室' : '总部大厅'} · {agent.roleTitle}
            </div>
          </div>
        </div>

        {/* 第 2 段：当前归属项目 / 实时屏幕状态 / 最近真实证据摘要 */}
        <div className="mt-2 rounded border border-kairo-border/30 bg-kairo-cream/90 px-2 py-1 text-[10.5px] leading-snug text-kairo-ink">
          <div className="mb-0.5 flex items-center justify-between gap-1.5">
            <span className="font-bold text-kairo-ink">
              {moodInfo.shortIcon} {moodInfo.label}
            </span>
            <span
              title={confidence.detail}
              className={`rounded border border-kairo-border/30 px-1.5 py-0.2 text-[9px] font-black ${confidence.cls}`}
            >
              {confidence.label}
            </span>
          </div>
          {target.screenMeta && (
            <div className="mb-1 flex items-center gap-1">
              <span
                className={`inline-flex items-center gap-1 rounded border border-kairo-border/30 px-1.5 py-0.2 text-[9.5px] font-black ${
                  SCREEN_CATEGORY_CLS[target.screenMeta.category]
                }`}
              >
                <span>{target.screenMeta.shortIcon}</span>
                <span>屏幕：{target.screenMeta.label}</span>
              </span>
            </div>
          )}
          <span className="line-clamp-2 text-[10px] text-kairo-ink-soft">{summaryText}</span>
        </div>

        {/* 第 3 段：3 格核心数值条 */}
        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">24h 会话</div>
            <div className="text-xs font-black text-kairo-ink">{agent.sessions24h}</div>
          </div>
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">24h Token</div>
            <div className="text-xs font-black text-kairo-ink">{formatCompactTokens(agent.tokens24h)}</div>
          </div>
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">经验预算</div>
            <div className={`text-[11px] font-black ${budgetHigh ? 'text-kairo-coral' : 'text-kairo-mint'}`}>
              {budgetKb}
            </div>
          </div>
        </div>

        {/* 第 4 段：底部 3 项快捷操作 */}
        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenAgent(agent.id)}
            className="kairo-btn flex-1 justify-center !px-1.5 !py-1 !text-[10.5px]"
          >
            打开档案
          </button>
          {agent.externalUrl ? (
            <a
              href={agent.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="kairo-btn kairo-btn-active flex-1 justify-center !px-1.5 !py-1 !text-[10.5px] no-underline"
              title="跳转到 Paperclip 原生界面（OPC 严格只读）"
            >
              在 Paperclip 查看 ↗
            </a>
          ) : (
            <>
              <button
                type="button"
                disabled={!agent.lessonsDocId}
                onClick={() => agent.lessonsDocId && onOpenDocument(agent.lessonsDocId)}
                className="kairo-btn flex-1 justify-center !px-1.5 !py-1 !text-[10.5px] disabled:opacity-45"
              >
                看经验库
              </button>
              <button
                type="button"
                onClick={() => onCopyAgentContract(agent)}
                className="kairo-btn kairo-btn-active flex-1 justify-center !px-1.5 !py-1 !text-[10.5px]"
              >
                复制派单契约
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // ===== 2A. 老板桌动态物理屏幕浮卡 =====
  if (target.kind === 'boss_monitor') {
    const disp =
      hostTopology?.displays.find((d) => d.id === target.id) ??
      hostTopology?.displays[0] ??
      null;
    const thumb = disp ? thumbnailPayloads[disp.id] : thumbnailPayloads[target.id];
    const totalScreens = hostTopology?.totalCount ?? 1;

    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label="老板桌面屏幕实时预览卡"
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[296px] p-2.5 text-kairo-ink"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-black text-kairo-ink">
              {disp ? disp.label : '老板实时屏幕'}
            </div>
            <div className="truncate text-[10px] font-semibold text-kairo-ink-soft">
              {disp
                ? `${disp.deviceName} · ${disp.orientation === 'portrait' ? '竖屏' : '横屏'} · 缩放 ${Math.round(disp.scaleFactor * 100)}%`
                : '按当前设备物理显示器动态生成'}
            </div>
          </div>
          <span className="kairo-badge shrink-0 bg-kairo-gold/60 text-kairo-ink">
            本机 {totalScreens} 屏
          </span>
        </div>

        {/* 实时桌面缩略预览框 */}
        <div className="mt-2 overflow-hidden rounded border-2 border-kairo-border bg-kairo-ink">
          {thumb ? (
            <img
              src={thumb.dataUrl}
              alt={disp?.label ?? '实时桌面缩略图'}
              className="aspect-video w-full object-contain"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center text-[10.5px] font-bold text-kairo-paper">
              正在同步本机桌面画面…
            </div>
          )}
        </div>

        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenBossDesktop(disp?.id ?? target.id)}
            className="kairo-btn kairo-btn-active flex-1 justify-center !px-2 !py-1 !text-[10.5px]"
          >
            查看实时桌面
          </button>
          <button
            type="button"
            onClick={onSwitchToRealDesktop}
            className="kairo-btn flex-1 justify-center !px-2 !py-1 !text-[10.5px]"
          >
            Shift+1 切桌面
          </button>
          <button
            type="button"
            onClick={() => onOpenFacility('boss')}
            className="kairo-btn !px-2 !py-1 !text-[10.5px]"
            title="打开老板待决策台"
          >
            决策台
          </button>
        </div>
      </div>
    );
  }

  // ===== 2B. 空置老板位浮卡 =====
  if (target.kind === 'boss') {
    const { bossDecisions: desk, summary } = snapshot;
    const totalScreens = hostTopology?.totalCount ?? 1;
    const freezeAlertCount =
      desk.freezeAlerts.filter((f) => f.needsOverride).length +
      desk.unregisteredProjects7d.length +
      desk.inboxAndBudgets.length;

    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label="老板办公室快速悬停卡"
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[296px] p-2.5 text-kairo-ink"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-black text-kairo-ink">老板办公室 · 空位待决策</div>
            <div className="text-[10px] font-semibold text-kairo-ink-soft">
              桌面已动态映射本机 {totalScreens} 屏 · 点屏幕看真实桌面
            </div>
          </div>
          <span
            className={`kairo-badge !py-0 !text-[10px] ${
              desk.pendingCount > 0 ? 'bg-kairo-coral-soft text-kairo-coral' : 'bg-kairo-mint-soft text-kairo-mint'
            }`}
          >
            待拍板 {desk.pendingCount}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">待拍板项</div>
            <div className="text-xs font-black text-kairo-coral">{desk.pendingCount}</div>
          </div>
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">24h P0 占比</div>
            <div className="text-xs font-black text-kairo-mint">{summary.focus24h.p0SharePct}%</div>
          </div>
          <div className="rounded border border-kairo-border/35 bg-kairo-paper-warm/70 px-1 py-1">
            <div className="text-[9px] font-semibold text-kairo-ink-soft">预算/红线警</div>
            <div className={`text-xs font-black ${freezeAlertCount > 0 ? 'text-kairo-coral' : 'text-kairo-mint'}`}>
              {freezeAlertCount}
            </div>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenFacility('boss')}
            className="kairo-btn kairo-btn-active flex-1 justify-center !px-2 !py-1 !text-[10.5px]"
          >
            打开待决策台
          </button>
          <button
            type="button"
            onClick={() => onOpenBossDesktop()}
            className="kairo-btn !px-2 !py-1 !text-[10.5px]"
          >
            实时桌面
          </button>
          <button
            type="button"
            onClick={onCopyBossBrief}
            className="kairo-btn !px-2 !py-1 !text-[10.5px]"
          >
            复制简报
          </button>
        </div>
      </div>
    );
  }

  // ===== 3A. 全景落地玻璃幕墙浮卡（昼夜天色与高空城景切换，替代右下角冗余栏）=====
  if (target.kind === 'window') {
    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label="全景幕墙昼夜与城景控制卡"
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[268px] p-2.5 text-kairo-ink"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-black text-kairo-ink">38F 全景幕墙 · 天色与城景</div>
            <div className="text-[10px] font-semibold text-kairo-ink-soft">
              直接点击任意幕墙玻璃即可循环切换昼夜
            </div>
          </div>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1">
          {LIGHTING_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-lighting={opt.id}
              onClick={() => onLightingPrefChange(opt.id)}
              className={`kairo-btn justify-center !px-1.5 !py-1 !text-[10px] ${
                lightingPref === opt.id ? 'kairo-btn-active' : ''
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          data-city-toggle="true"
          onClick={onTogglePureIsland}
          className={`kairo-btn mt-1.5 w-full justify-center !py-1 !text-[10.5px] ${
            pureIslandMode ? 'kairo-btn-active' : ''
          }`}
        >
          {pureIslandMode ? '已启用纯浮岛模式 · 切回高空城景' : '高空 4 层城景中 · 切为纯浮岛'}
        </button>
      </div>
    );
  }

  // ===== 3B. 实时像素挂钟浮卡（手动刷新快照入口）=====
  if (target.kind === 'clock') {
    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label="办公室实时挂钟同步卡"
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[248px] p-2.5 text-kairo-ink"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-black text-kairo-ink">办公室实时挂钟</div>
          <span
            className={`kairo-badge !py-0 !text-[9.5px] ${
              sseConnected ? 'bg-kairo-mint-soft text-kairo-mint' : 'bg-kairo-gold/40 text-kairo-ink'
            }`}
          >
            {sseConnected ? '实时推流' : '轮询同步'}
          </span>
        </div>
        <div className="mt-1.5 rounded border border-kairo-border/35 bg-kairo-cream px-2 py-1 text-[10px] font-bold text-kairo-ink-soft">
          上次采集 {snapshot.generatedAt.slice(11, 19)} · 耗时 {snapshot.collectorMs}ms
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="kairo-btn kairo-btn-active mt-2 w-full justify-center !py-1 !text-[10.5px]"
        >
          立即刷新公司快照
        </button>
      </div>
    );
  }

  // ===== 3C. 公司木纹铭牌浮卡（团队接入与配置中心入口）=====
  if (target.kind === 'plaque') {
    const { integrationMeta, summary } = snapshot;
    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label="公司铭牌接入配置卡"
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[264px] p-2.5 text-kairo-ink"
      >
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border-2 border-kairo-border bg-kairo-paper-warm">
            <img
              src={resolveAssetUrl('assets/kairo/slices/decor_company_plaque.png')}
              alt="公司铭牌"
              className="pixel-canvas h-8 w-auto object-contain"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-black text-kairo-ink">公司铭牌 · 接入配置中心</div>
            <div className="truncate text-[10px] font-semibold text-kairo-ink-soft">
              {summary.companyName} · 模式 {integrationMeta.teamMode}
            </div>
          </div>
        </div>
        <div className="mt-2 rounded border border-kairo-border/35 bg-kairo-cream px-2 py-1 text-[10px] font-bold text-kairo-ink">
          在岗编制 {summary.totalAgents} 人 · 外部接入 {integrationMeta.externalAgentCount} 人
        </div>
        <button
          type="button"
          onClick={() => onOpenFacility('connectors')}
          className="kairo-btn kairo-btn-active mt-2 w-full justify-center !py-1 !text-[10.5px]"
        >
          打开团队接入与配置
        </button>
      </div>
    );
  }

  // ===== 3D. 墙面可交互软装浮卡（奖杯架 → 演进复盘 / 游戏海报墙 → 项目规范）=====
  if (target.kind === 'decor_link') {
    const wallSpec = Object.values(WALL_INTERACTIVE_SPECS).find((s) => s.hitId === target.id);
    if (!wallSpec) return null;
    const metric =
      wallSpec.targetTab === 'retros'
        ? `复盘日志 ${snapshot.retroLogs.length} 份 · Git 演进 ${snapshot.gitHistory.length} 条`
        : `活跃项目 ${snapshot.summary.activeProjectsCount} 个 · 冻结红线 ${snapshot.summary.frozenProjectsCount} 个`;
    return (
      <div
        ref={cardRef}
        role="tooltip"
        aria-label={`${wallSpec.label} 悬停卡`}
        onMouseEnter={onCardMouseEnter}
        onMouseLeave={onCardMouseLeave}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        className="kairo-panel fixed z-30 w-[252px] p-2.5 text-kairo-ink"
      >
        <div className="text-xs font-black text-kairo-ink">{wallSpec.label}</div>
        <div className="mt-0.5 text-[10px] font-semibold text-kairo-ink-soft">{wallSpec.subtitle}</div>
        <div className="mt-2 rounded border border-kairo-border/35 bg-kairo-cream px-2 py-1 text-[10.5px] font-bold text-kairo-ink">
          {metric}
        </div>
        <button
          type="button"
          onClick={() => onOpenFacility(wallSpec.targetTab)}
          className="kairo-btn kairo-btn-active mt-2 w-full justify-center !py-1 !text-[10.5px]"
        >
          打开面板
        </button>
      </div>
    );
  }

  // ===== 3E. 功能设施浮卡 =====
  const fac = COMPANY_FACILITIES.find((f) => f.id === target.id);
  if (!fac) return null;

  let metricLine = '';
  const onlineEngines = snapshot.summary.engines.filter((e) => e.available).length;
  if (fac.badgeKey === 'retros') {
    metricLine = `复盘日志 ${snapshot.retroLogs.length} 份 · Git 演进 ${snapshot.gitHistory.length} 条`;
  } else if (fac.badgeKey === 'projects') {
    metricLine = `活跃项目 ${snapshot.summary.activeProjectsCount} 个 · 冻结库 ${snapshot.summary.frozenProjectsCount} 个`;
  } else if (fac.badgeKey === 'engines') {
    metricLine = `在线引擎 ${onlineEngines} 个 · 24h 会话 ${snapshot.summary.sessions24h} · MCP ${snapshot.summary.totalMcpConfigured} 个`;
  } else if (fac.badgeKey === 'mcp') {
    metricLine = `已配 MCP ${snapshot.summary.totalMcpConfigured} 个（只读脱敏）`;
  } else if (fac.badgeKey === 'skills') {
    metricLine = `三端唯一 Skill ${snapshot.summary.totalSkillsUnique} 个 · MCP ${snapshot.summary.totalMcpConfigured} 个`;
  }

  return (
    <div
      ref={cardRef}
      role="tooltip"
      aria-label={`${fac.label} 快速悬停卡`}
      onMouseEnter={onCardMouseEnter}
      onMouseLeave={onCardMouseLeave}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="kairo-panel fixed z-30 w-[264px] p-2.5 text-kairo-ink"
    >
      <div className="flex items-center gap-2">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border-2 border-kairo-border bg-kairo-paper-warm">
          <img
            src={resolveAssetUrl(`assets/kairo/slices/${fac.spriteId}.png`)}
            alt={fac.label}
            className="pixel-canvas h-8 w-auto object-contain"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-black text-kairo-ink">{fac.label}</div>
          <div className="truncate text-[10px] font-semibold text-kairo-ink-soft">{fac.subtitle}</div>
        </div>
      </div>

      <div className="mt-2 rounded border border-kairo-border/35 bg-kairo-cream px-2 py-1 text-[10.5px] font-bold text-kairo-ink">
        {metricLine}
      </div>

      {fac.badgeKey === 'engines' ? (
        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenFacility('engines')}
            className="kairo-btn kairo-btn-active flex-1 justify-center !py-1 !text-[10.5px]"
          >
            多引擎监控
          </button>
          <button
            type="button"
            onClick={() => onOpenSkillsSubTab('mcps')}
            className="kairo-btn flex-1 justify-center !py-1 !text-[10.5px]"
          >
            MCP 机房
          </button>
        </div>
      ) : fac.badgeKey === 'skills' ? (
        <button
          type="button"
          onClick={() => onOpenSkillsSubTab('skills')}
          className="kairo-btn kairo-btn-active mt-2 w-full justify-center !py-1 !text-[10.5px]"
        >
          打开 Skill 培训屋
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onOpenFacility(fac.targetTab)}
          className="kairo-btn kairo-btn-active mt-2 w-full justify-center !py-1 !text-[10.5px]"
        >
          打开面板
        </button>
      )}
    </div>
  );
}
