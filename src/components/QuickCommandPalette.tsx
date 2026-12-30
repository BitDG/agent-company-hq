import { useEffect, useMemo, useRef, useState } from 'react';
import type { LightingPreference } from '../engine/officeAtmosphere';
import type { AgentEmployee, CompanySnapshot, DrawerTabId } from '../types/hq';

interface QuickCommandPaletteProps {
  open: boolean;
  snapshot: CompanySnapshot;
  displayCount: number;
  lightingPref: LightingPreference;
  pureIslandMode: boolean;
  showHotspotHints: boolean;
  onClose: () => void;
  onLocateAgent: (agentId: string) => void;
  onOpenAgent: (agentId: string) => void;
  onOpenTab: (tab: DrawerTabId) => void;
  onOpenBossDesktop: () => void;
  onSwitchToRealDesktop: () => void;
  onLightingPrefChange: (pref: LightingPreference) => void;
  onTogglePureIsland: () => void;
  onToggleHotspotHints: () => void;
  onRefresh: () => void;
  onResetView: () => void;
  onToggleWallpaper?: () => void;
  onOpenDocument: (docId: string) => void;
  onCopyAgentContract: (agent: AgentEmployee) => void;
}

type SearchCategory = 'agent' | 'boss' | 'scene' | 'project' | 'retro' | 'skill' | 'mcp';

interface QuickSearchEntry {
  key: string;
  category: SearchCategory;
  categoryLabel: string;
  title: string;
  subtitle: string;
  searchHaystack: string;
  badgeText: string;
  badgeCls: string;
  agent?: AgentEmployee;
  docId?: string | null;
  targetTab?: DrawerTabId;
  customAction?:
    | 'boss_desktop'
    | 'switch_real_desktop'
    | 'lighting_auto'
    | 'lighting_day'
    | 'lighting_sunset'
    | 'lighting_night'
    | 'toggle_island'
    | 'toggle_hints'
    | 'refresh'
    | 'reset_view'
    | 'toggle_wallpaper';
}

const CATEGORY_ORDER: Record<SearchCategory, number> = {
  agent: 0,
  boss: 1,
  scene: 2,
  project: 3,
  retro: 4,
  skill: 5,
  mcp: 6,
};

function fuzzyMatchScore(haystack: string, query: string): number {
  if (!query) return 1;
  const h = haystack.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const tokens = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const tok of tokens) {
    const idx = h.indexOf(tok);
    if (idx >= 0) {
      total += idx === 0 ? 12 : 6;
      continue;
    }
    // 允许按顺序字符模糊匹配（如输入 "gld" 匹配 "game-line-d"）
    let cursor = 0;
    let matched = true;
    for (const ch of tok) {
      const next = h.indexOf(ch, cursor);
      if (next === -1) {
        matched = false;
        break;
      }
      cursor = next + 1;
    }
    if (!matched) return 0;
    total += 2;
  }
  return total;
}

// [Ctrl+K 全局快捷搜索直达面板] 统一检索 5 类真值对象，支持键盘上下直达、工位定位、开档案与读 Markdown
export function QuickCommandPalette({
  open,
  snapshot,
  displayCount,
  lightingPref,
  pureIslandMode,
  showHotspotHints,
  onClose,
  onLocateAgent,
  onOpenAgent,
  onOpenTab,
  onOpenBossDesktop,
  onSwitchToRealDesktop,
  onLightingPrefChange,
  onTogglePureIsland,
  onToggleHotspotHints,
  onRefresh,
  onResetView,
  onToggleWallpaper,
  onOpenDocument,
  onCopyAgentContract,
}: QuickCommandPaletteProps) {
  const [query, setQuery] = useState<string>('');
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const allEntries = useMemo<QuickSearchEntry[]>(() => {
    const list: QuickSearchEntry[] = [];

    // 1. 13 位常驻员工
    for (const emp of snapshot.agents) {
      list.push({
        key: `agent:${emp.id}`,
        category: 'agent',
        categoryLabel: '常驻员工',
        title: `${emp.name}${emp.lineBadge ? ` (${emp.lineBadge})` : ''}`,
        subtitle: `${emp.roleTitle} · ${emp.currentProject || emp.codexRole}`,
        searchHaystack: `${emp.name} ${emp.id} ${emp.roleTitle} ${emp.codexRole} ${emp.lineBadge} ${emp.currentProject} ${emp.room}`,
        badgeText: emp.room === 'game_studio' ? '游戏室' : '总部大厅',
        badgeCls:
          emp.room === 'game_studio'
            ? 'bg-kairo-mint-soft text-kairo-mint'
            : 'bg-kairo-codex-soft text-kairo-codex',
        agent: emp,
      });
    }

    // 2. 老板实景桌面、待决策项 & 接入配置入口 & 提案箱
    list.push({
      key: 'boss:live-desktop',
      category: 'boss',
      categoryLabel: '老板屏幕',
      title: '老板实景桌面 · 实时镜像',
      subtitle: `动态同步本机 ${displayCount} 块物理屏幕 · 查看当前桌面内容，按 Shift+1 切换为我们的桌面`,
      searchHaystack: '老板屏幕 实景桌面 实时镜像 我的桌面 切换桌面 shift+1 monitor display desktop',
      badgeText: `${displayCount} 屏 · Shift+1`,
      badgeCls: 'bg-kairo-gold/60 text-kairo-ink',
      customAction: 'boss_desktop',
    });

    list.push({
      key: 'connectors:studio',
      category: 'boss',
      categoryLabel: '接入配置',
      title: '团队接入与配置中心 · Connectors Studio',
      subtitle: `模式：${snapshot.integrationMeta.teamMode} · 配置自定义团队、Claude/Cursor/OpenCode、HTTP Push 与 JSON Feed`,
      searchHaystack: '接入配置 connectors studio team config claude cursor opencode crewai langgraph push feed pull 团队',
      badgeText: snapshot.integrationMeta.teamMode,
      badgeCls: 'bg-kairo-codex-soft text-kairo-codex',
      targetTab: 'connectors',
    });

    list.push({
      key: 'boss:engines',
      category: 'boss',
      categoryLabel: '玻璃机房',
      title: '多引擎与外部接口实时监控',
      subtitle: `24h 会话 ${snapshot.summary.sessions24h} · 场景中点击独立玻璃机房 3 连机柜也可打开`,
      searchHaystack: '多引擎 engines codex antigravity claude cursor 机房 机柜 监控',
      badgeText: `24h ${snapshot.summary.sessions24h}`,
      badgeCls: 'bg-kairo-codex-soft text-kairo-codex',
      targetTab: 'engines',
    });

    list.push({
      key: 'boss:skills-mcp',
      category: 'boss',
      categoryLabel: '咖啡吧',
      title: 'Skill 培训屋 & MCP 机房',
      subtitle: `唯一 Skill ${snapshot.summary.totalSkillsUnique} · MCP ${snapshot.summary.totalMcpConfigured} · 场景中点击咖啡吧直达`,
      searchHaystack: 'skill skills mcp 培训屋 咖啡吧 技能',
      badgeText: `${snapshot.summary.totalSkillsUnique + snapshot.summary.totalMcpConfigured}`,
      badgeCls: 'bg-kairo-mint-soft text-kairo-mint',
      targetTab: 'skills_mcp',
    });

    // 2.5 场景隐藏交互快捷指令（Windows 壁纸 / 昼夜光影 / 城景浮岛 / 挂钟刷新 / 热点指引 / 复位视角）
    list.push(
      {
        key: 'scene:wallpaper',
        category: 'scene',
        categoryLabel: '动态壁纸',
        title: '全屏设为 Windows 动态桌面壁纸 (快捷键 F)',
        subtitle: '将 2.5D 开罗观测台全屏嵌入 Windows 桌面图标下方，随时可通过托盘或 Ctrl+Alt+O 还原',
        searchHaystack: '壁纸 wallpaper 全屏 fullscreen windows 桌面 动态壁纸',
        badgeText: 'Windows 壁纸',
        badgeCls: 'bg-kairo-gold/60 text-kairo-ink',
        customAction: 'toggle_wallpaper',
      },
      {
        key: 'scene:hints',
        category: 'scene',
        categoryLabel: '场景控制',
        title: showHotspotHints ? '隐藏场景可点击热点指引' : '显示场景可点击热点指引 (✦)',
        subtitle: '在 38F 办公室中标出老板桌、幕墙、挂钟、铭牌、机房、咖啡吧、书架与公告栏',
        searchHaystack: '场景 热点 指引 哪里能点 hotspot hints',
        badgeText: showHotspotHints ? '已开启' : '已隐藏',
        badgeCls: 'bg-kairo-gold/50 text-kairo-ink',
        customAction: 'toggle_hints',
      },
      {
        key: 'scene:refresh',
        category: 'scene',
        categoryLabel: '场景控制',
        title: '立即刷新实时快照（对应点击墙上挂钟）',
        subtitle: `强制重新采集本地引擎与真值档案 · 上次耗时 ${snapshot.collectorMs}ms`,
        searchHaystack: '刷新 同步 refresh clock 挂钟',
        badgeText: `${snapshot.collectorMs}ms`,
        badgeCls: 'bg-kairo-mint-soft text-kairo-mint',
        customAction: 'refresh',
      },
      {
        key: 'scene:reset-view',
        category: 'scene',
        categoryLabel: '场景控制',
        title: '复位办公室标准视角（对应双击画布空白处）',
        subtitle: '将画布缩放和平移恢复至 100% 居中全景',
        searchHaystack: '复位 视角 缩放 zoom reset pan',
        badgeText: '100%',
        badgeCls: 'bg-kairo-paper-warm text-kairo-ink',
        customAction: 'reset_view',
      },
      {
        key: 'scene:island',
        category: 'scene',
        categoryLabel: '场景控制',
        title: pureIslandMode ? '切回高空 4 层城景背景' : '切换为纯浮岛简洁背景',
        subtitle: '悬停 38F 全景玻璃幕墙也可直接切换城景/纯浮岛',
        searchHaystack: '城景 纯浮岛 背景 cityscape island',
        badgeText: pureIslandMode ? '纯浮岛' : '城景',
        badgeCls: 'bg-kairo-codex-soft text-kairo-codex',
        customAction: 'toggle_island',
      },
      {
        key: 'scene:light-day',
        category: 'scene',
        categoryLabel: '幕墙天色',
        title: '切换光影：晴日模式（对应点击玻璃幕墙）',
        subtitle: '明朗高空晴日阳光与慢飘像素白云',
        searchHaystack: '光影 天色 晴日 白天 day lighting 窗户 幕墙',
        badgeText: lightingPref === 'day' ? '当前' : '晴日',
        badgeCls: 'bg-kairo-gold/50 text-kairo-ink',
        customAction: 'lighting_day',
      },
      {
        key: 'scene:light-sunset',
        category: 'scene',
        categoryLabel: '幕墙天色',
        title: '切换光影：晚霞模式（对应点击玻璃幕墙）',
        subtitle: '橘金黄昏霞光与拉长室内窗光',
        searchHaystack: '光影 天色 晚霞 黄昏 sunset lighting 窗户 幕墙',
        badgeText: lightingPref === 'sunset' ? '当前' : '晚霞',
        badgeCls: 'bg-kairo-claude-soft text-kairo-claude',
        customAction: 'lighting_sunset',
      },
      {
        key: 'scene:light-night',
        category: 'scene',
        categoryLabel: '幕墙天色',
        title: '切换光影：深夜加班模式（对应点击玻璃幕墙）',
        subtitle: '霓虹高空夜幕 + 亮屏微光 + 休眠黑屏真实压暗',
        searchHaystack: '光影 天色 深夜 夜晚 加班 night lighting 窗户 幕墙',
        badgeText: lightingPref === 'night' ? '当前' : '深夜',
        badgeCls: 'bg-kairo-ag-soft text-kairo-ag',
        customAction: 'lighting_night',
      },
      {
        key: 'scene:light-auto',
        category: 'scene',
        categoryLabel: '幕墙天色',
        title: '切换光影：自动跟随系统时间',
        subtitle: '按当前系统时段自动切换晴日 / 晚霞 / 深夜',
        searchHaystack: '光影 天色 自动 auto lighting 窗户 幕墙',
        badgeText: lightingPref === 'auto' ? '当前' : '自动',
        badgeCls: 'bg-kairo-slate-soft text-kairo-slate',
        customAction: 'lighting_auto',
      },
    );

    list.push({
      key: 'boss:desk',
      category: 'boss',
      categoryLabel: '老板决策',
      title: '老板待决策台 · Boss Decision Desk',
      subtitle: `待拍板 ${snapshot.bossDecisions.pendingCount} 项 · ${snapshot.bossDecisions.focusDiagnosis}`,
      searchHaystack: '老板待决策台 boss decision desk 提案 冻结 预算 偏航 复盘',
      badgeText: `待拍板 ${snapshot.bossDecisions.pendingCount}`,
      badgeCls:
        snapshot.bossDecisions.pendingCount > 0
          ? 'bg-kairo-coral-soft text-kairo-coral'
          : 'bg-kairo-mint-soft text-kairo-mint',
      targetTab: 'boss',
    });

    for (const prop of snapshot.bossDecisions.proposals) {
      list.push({
        key: `boss-prop:${prop.id}`,
        category: 'boss',
        categoryLabel: '经验提案',
        title: prop.title,
        subtitle: `${prop.dateLabel} · ${prop.proposalCount} 条提案 · ${prop.approvalNote}`,
        searchHaystack: `${prop.title} ${prop.fileName} ${prop.approvalNote} 提案 inbox`,
        badgeText: prop.approvalState === 'pending' ? '待老板拍板' : '已合入',
        badgeCls:
          prop.approvalState === 'pending'
            ? 'bg-kairo-coral-soft text-kairo-coral'
            : 'bg-kairo-mint-soft text-kairo-mint',
        docId: prop.docId,
        targetTab: 'boss',
      });
    }

    // 3. 项目规范（活跃 / 游戏 / 冻结）
    for (const proj of snapshot.projects) {
      list.push({
        key: `proj:${proj.slug}`,
        category: 'project',
        categoryLabel: '项目规范',
        title: proj.slug,
        subtitle: `[${proj.priority}] 负责：${proj.ownerAgentId} · ${proj.focusOrReason}`,
        searchHaystack: `${proj.slug} ${proj.zone} ${proj.priority} ${proj.ownerAgentId} ${proj.status} ${proj.focusOrReason}`,
        badgeText: proj.zone === 'frozen' ? '冻结红线' : proj.priority,
        badgeCls:
          proj.zone === 'frozen'
            ? 'bg-kairo-coral-soft text-kairo-coral'
            : 'bg-kairo-gold/40 text-kairo-ink',
        docId: proj.specDocId,
        targetTab: 'projects',
      });
    }

    // 4. 复盘日志
    for (const log of snapshot.retroLogs) {
      list.push({
        key: `retro:${log.id}`,
        category: 'retro',
        categoryLabel: '复盘日志',
        title: log.title,
        subtitle: `${log.dateLabel} · ${log.summary}`,
        searchHaystack: `${log.title} ${log.dateLabel} ${log.domain} ${log.summary} 复盘 retro`,
        badgeText: log.dateLabel,
        badgeCls: 'bg-kairo-paper-warm text-kairo-ink',
        docId: log.docId,
        targetTab: 'retros',
      });
    }

    // 5. Skill 与 MCP 服务
    for (const sk of snapshot.skills) {
      list.push({
        key: `skill:${sk.name}`,
        category: 'skill',
        categoryLabel: 'Skill 技能',
        title: sk.name,
        subtitle: `${sk.engines.join(' / ')} · ${sk.description}`,
        searchHaystack: `${sk.name} ${sk.description} ${sk.category} ${sk.engines.join(' ')} skill`,
        badgeText: sk.engines.join('+'),
        badgeCls: 'bg-kairo-ag-soft text-kairo-ag',
        docId: sk.docId,
        targetTab: 'skills_mcp',
      });
    }

    for (const mcp of snapshot.mcps) {
      list.push({
        key: `mcp:${mcp.name}`,
        category: 'mcp',
        categoryLabel: 'MCP 服务',
        title: mcp.name,
        subtitle: `${mcp.engines.join(' / ')} · ${mcp.transport} · ${mcp.command}`,
        searchHaystack: `${mcp.name} ${mcp.command} ${mcp.transport} ${mcp.engines.join(' ')} mcp`,
        badgeText: mcp.enabled ? '已启用' : '停用',
        badgeCls: mcp.enabled ? 'bg-kairo-mint-soft text-kairo-mint' : 'bg-kairo-slate-soft text-kairo-slate',
        targetTab: 'skills_mcp',
      });
    }

    return list;
  }, [snapshot, displayCount, lightingPref, pureIslandMode, showHotspotHints]);

  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return allEntries
        .filter(
          (e) =>
            e.category === 'agent' ||
            e.category === 'boss' ||
            e.category === 'scene' ||
            e.category === 'project' ||
            e.category === 'retro',
        )
        .slice(0, 26);
    }
    return allEntries
      .map((entry) => ({ entry, score: fuzzyMatchScore(entry.searchHaystack, trimmed) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return CATEGORY_ORDER[a.entry.category] - CATEGORY_ORDER[b.entry.category];
      })
      .slice(0, 30)
      .map((x) => x.entry);
  }, [allEntries, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const triggerPrimaryAction = (entry: QuickSearchEntry): void => {
    if (entry.customAction) {
      onClose();
      switch (entry.customAction) {
        case 'boss_desktop':
          onOpenBossDesktop();
          return;
        case 'switch_real_desktop':
          onSwitchToRealDesktop();
          return;
        case 'lighting_auto':
          onLightingPrefChange('auto');
          return;
        case 'lighting_day':
          onLightingPrefChange('day');
          return;
        case 'lighting_sunset':
          onLightingPrefChange('sunset');
          return;
        case 'lighting_night':
          onLightingPrefChange('night');
          return;
        case 'toggle_island':
          onTogglePureIsland();
          return;
        case 'toggle_hints':
          onToggleHotspotHints();
          return;
        case 'refresh':
          onRefresh();
          return;
        case 'reset_view':
          onResetView();
          return;
        case 'toggle_wallpaper':
          onToggleWallpaper?.();
          return;
      }
    }
    if (entry.agent) {
      onClose();
      onOpenAgent(entry.agent.id);
      return;
    }
    if (entry.docId) {
      onClose();
      onOpenDocument(entry.docId);
      return;
    }
    if (entry.targetTab) {
      onClose();
      onOpenTab(entry.targetTab);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((idx) => (filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        triggerPrimaryAction(filtered[activeIdx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIdx]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${activeIdx}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-kairo-ink/40 p-4 pt-16 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="全局快捷搜索面板"
        className="kairo-panel flex max-h-[76vh] w-full max-w-[660px] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部搜索输入栏 */}
        <div className="flex items-center gap-2 border-b-2 border-kairo-border bg-kairo-paper-warm px-3.5 py-2.5">
          <span className="rounded border border-kairo-border bg-kairo-gold px-1.5 py-0.5 text-[10px] font-black text-kairo-ink">
            Ctrl+K
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 13 位员工、项目规范、Skill、MCP、复盘或老板待决策项…"
            className="flex-1 bg-transparent text-sm font-bold text-kairo-ink outline-none placeholder:text-kairo-ink-soft/75"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="kairo-btn !px-2 !py-0.5 !text-[10px]">
              清空
            </button>
          )}
          <button type="button" onClick={onClose} className="kairo-btn !px-2.5 !py-0.5 !text-[10.5px]">
            ESC
          </button>
        </div>

        {/* 命中结果列表 */}
        <div ref={listRef} className="kairo-scroll flex-1 overflow-y-auto p-2.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs font-bold text-kairo-ink-soft">
              未找到匹配“{query}”的员工、规范、Skill、MCP 或复盘记录。
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((entry, idx) => {
                const isSelected = idx === activeIdx;
                return (
                  <div
                    key={entry.key}
                    data-palette-idx={idx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => triggerPrimaryAction(entry)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-2 transition ${
                      isSelected
                        ? 'border-kairo-border bg-kairo-gold/30 shadow-[2px_2px_0_var(--color-kairo-border)]'
                        : 'border-kairo-border/25 bg-kairo-cream hover:bg-kairo-paper-warm/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded border border-kairo-border/40 bg-kairo-paper-warm px-1.5 py-0.2 text-[9.5px] font-black text-kairo-ink-soft">
                          {entry.categoryLabel}
                        </span>
                        <span className="truncate text-xs font-black text-kairo-ink">{entry.title}</span>
                        <span className={`kairo-badge !py-0 !text-[9.5px] ${entry.badgeCls}`}>{entry.badgeText}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-kairo-ink-soft">{entry.subtitle}</div>
                    </div>

                    {/* 右侧极简快捷动作组 */}
                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {entry.agent ? (
                        <>
                          <button
                            type="button"
                            title="在画布平移定位并高亮该工位"
                            onClick={() => {
                              onClose();
                              onLocateAgent(entry.agent!.id);
                            }}
                            className="kairo-btn !px-1.5 !py-0.5 !text-[10px]"
                          >
                            定位工位
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAgent(entry.agent!.id);
                            }}
                            className="kairo-btn !px-1.5 !py-0.5 !text-[10px]"
                          >
                            开档案
                          </button>
                          {entry.agent.lessonsDocId && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenDocument(entry.agent!.lessonsDocId!);
                              }}
                              className="kairo-btn !px-1.5 !py-0.5 !text-[10px]"
                            >
                              看经验
                            </button>
                          )}
                          <button
                            type="button"
                            title="一键复制 POLICY 规范派单契约"
                            onClick={() => {
                              onCopyAgentContract(entry.agent!);
                              onClose();
                            }}
                            className="kairo-btn kairo-btn-active !px-1.5 !py-0.5 !text-[10px]"
                          >
                            派单
                          </button>
                        </>
                      ) : (
                        <>
                          {entry.customAction === 'boss_desktop' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenBossDesktop();
                                }}
                                className="kairo-btn kairo-btn-active !px-2 !py-0.5 !text-[10px]"
                              >
                                看桌面
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSwitchToRealDesktop();
                                }}
                                className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                              >
                                Shift+1 切换
                              </button>
                            </>
                          )}
                          {entry.docId && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenDocument(entry.docId!);
                              }}
                              className="kairo-btn kairo-btn-active !px-2 !py-0.5 !text-[10px]"
                            >
                              读文档
                            </button>
                          )}
                          {entry.targetTab && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenTab(entry.targetTab!);
                              }}
                              className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                            >
                              进面板
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部键盘操作提示条 */}
        <div className="flex items-center justify-between border-t-2 border-kairo-border/40 bg-kairo-paper-warm/70 px-3.5 py-1.5 text-[10px] font-bold text-kairo-ink-soft">
          <span>↑ / ↓ 选择 · Enter 直达 · ESC 关闭</span>
          <span>共索引 {allEntries.length} 项真值资产（只读）</span>
        </div>
      </section>
    </div>
  );
}
