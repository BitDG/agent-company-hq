import type { CompanySnapshot, DrawerTabId, PaperclipCompanyOption } from '../types/hq';

interface TopHudBarProps {
  snapshot: CompanySnapshot;
  sseConnected: boolean;
  isDesktop?: boolean;
  isWallpaperMode?: boolean;
  isPaperclipEmbed?: boolean;
  paperclipCompanies?: PaperclipCompanyOption[];
  selectedPaperclipCompanyId?: string;
  onSelectPaperclipCompany?: (companyId: string) => void;
  activeTab?: DrawerTabId;
  drawerOpen?: boolean;
  onOpenTab?: (tab: DrawerTabId) => void;
  onRefresh?: () => void;
  showHotspotHints?: boolean;
  onToggleHotspotHints?: () => void;
  onOpenCommandPalette: () => void;
  onToggleFullscreen?: () => void;
  onSwitchToWidget?: () => void;
}

// [极简悬浮角标 HUD] 所有面板与光影/刷新操作全部收编进 38F 办公室实体物件，全屏仅保留左上角一颗克制胶囊
export function TopHudBar({
  snapshot,
  sseConnected,
  isDesktop = false,
  isWallpaperMode = false,
  isPaperclipEmbed = false,
  paperclipCompanies = [],
  selectedPaperclipCompanyId = '',
  onSelectPaperclipCompany,
  showHotspotHints = false,
  onToggleHotspotHints,
  onOpenCommandPalette,
  onToggleFullscreen,
  onSwitchToWidget,
}: TopHudBarProps) {
  const { summary } = snapshot;
  const alertCount = snapshot.agents.filter((a) => a.workState === 'alert').length;

  return (
    <header className="pointer-events-none absolute top-3 left-3 z-20 flex items-center">
      <div className="kairo-panel pointer-events-auto flex items-center gap-2 px-2.5 py-1.5">
        {/* 公司极简徽标与实时心跳指标（纯观测读数，不堆砌按钮） */}
        <div className="flex items-center gap-2">
          <div className="relative flex h-6 min-w-[2rem] items-center justify-center rounded border-2 border-kairo-border bg-kairo-gold px-1 text-[10px] font-black tracking-tight text-kairo-ink">
            OPC
            {summary.bossPendingCount > 0 && (
              <span
                className="absolute -top-1.5 -right-1.5 flex h-3.5 min-w-[0.9rem] items-center justify-center rounded-full border border-kairo-border bg-kairo-coral px-0.5 text-[8.5px] font-black text-kairo-cream"
                title={`老板桌有 ${summary.bossPendingCount} 项待拍板决策，点击办公室老板大班台处理`}
              >
                {summary.bossPendingCount}
              </span>
            )}
          </div>

          <div className="leading-tight">
            <div className="flex items-center gap-1.5 text-[11.5px] font-black tracking-tight text-kairo-ink">
              {isPaperclipEmbed && paperclipCompanies.length > 1 && onSelectPaperclipCompany ? (
                <select
                  aria-label="切换 Paperclip 公司"
                  value={selectedPaperclipCompanyId}
                  onChange={(e) => onSelectPaperclipCompany(e.target.value)}
                  className="max-w-[140px] cursor-pointer rounded border border-kairo-border/60 bg-kairo-cream px-1 py-0 text-[11px] font-black text-kairo-ink"
                >
                  {paperclipCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span>{summary.companyName}</span>
              )}
              <span
                className={`inline-block h-2 w-2 rounded-full border border-kairo-border ${
                  sseConnected ? 'bg-kairo-mint' : 'bg-kairo-gold'
                }`}
                title={
                  isPaperclipEmbed
                    ? sseConnected
                      ? 'Paperclip 同源只读监测中（每 4s 刷新）'
                      : 'Paperclip 连接重试中'
                    : isDesktop
                      ? sseConnected
                        ? '纯 Rust 桌面实时推流中（点墙上挂钟可强制刷新）'
                        : '桌面快照同步中'
                      : sseConnected
                        ? 'SSE 实时监听中（点墙上挂钟可强制刷新）'
                        : '定时轮询同步'
                }
              />
            </div>
            <div className="flex items-center gap-1.5 text-[9.5px] font-bold text-kairo-ink-soft">
              <span className={summary.activeAgentsNow > 0 ? 'text-kairo-mint' : ''}>
                运行 {summary.activeAgentsNow}
              </span>
              {alertCount > 0 && (
                <>
                  <span>·</span>
                  <span className="rounded bg-kairo-coral-soft px-1 font-black text-kairo-coral">
                    阻塞/告警 {alertCount}
                  </span>
                </>
              )}
              {!isPaperclipEmbed && (
                <>
                  <span>·</span>
                  <span>P0 {summary.focus24h.p0SharePct}%</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="h-5 w-[1.5px] bg-kairo-paper-warm" />

        {/* 唯二微按钮：场景可点热点透视 + Ctrl+K 快捷直达（桌面端附带缩回挂件微钮） */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-hotspot-hints={showHotspotHints ? 'on' : 'off'}
            onClick={onToggleHotspotHints}
            className={`kairo-btn !px-2 !py-0.5 !text-[10.5px] ${
              showHotspotHints ? 'kairo-btn-active' : ''
            }`}
            title="显示/隐藏场景内全部可点击物件指引（窗户昼夜、挂钟刷新、铭牌接入、老板桌、机房等）"
          >
            ✦
          </button>
          <button
            type="button"
            data-open-palette="true"
            onClick={onOpenCommandPalette}
            className="kairo-btn !px-2 !py-0.5 !text-[10.5px]"
            title="全局快捷检索与场景指令直达 (Ctrl+K)"
          >
            ⌘K
          </button>
          {onToggleFullscreen && (
            <button
              type="button"
              data-toggle-fullscreen="true"
              onClick={onToggleFullscreen}
              className={`kairo-btn !px-1.5 !py-0.5 !text-[10.5px] ${
                isWallpaperMode ? 'kairo-btn-active' : ''
              }`}
              title={
                isDesktop
                  ? '全屏设为 Windows 动态壁纸 · 贴合桌面图标下方 (快捷键 F · 点托盘或 Ctrl+Alt+O 返回)'
                  : '切换纯净全屏壁纸预览 · 便携桌面版 opc.exe 点击直接设为 Windows 壁纸 (快捷键 F)'
              }
            >
              ⛶
            </button>
          )}
          {isDesktop && onSwitchToWidget && (
            <button
              type="button"
              onClick={onSwitchToWidget}
              className="kairo-btn !bg-kairo-paper-warm !px-1.5 !py-0.5 !text-[10.5px]"
              title="缩回右下角透明桌面挂件 (Ctrl+Alt+O)"
            >
              ↙
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
