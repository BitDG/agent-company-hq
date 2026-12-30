import { useCallback, useEffect, useRef, useState } from 'react';
import { BossDesktopMirrorModal } from './components/BossDesktopMirrorModal';
import { DocViewerModal } from './components/DocViewerModal';
import {
  KairoOfficeCanvas,
  type CanvasFocusRequest,
  type CanvasHoverTarget,
} from './components/KairoOfficeCanvas';
import { OfficeHoverCard } from './components/OfficeHoverCard';
import { QuickCommandPalette } from './components/QuickCommandPalette';
import { TopHudBar } from './components/TopHudBar';
import { BossDecisionDrawer } from './components/drawers/BossDecisionDrawer';
import { ConnectorsDrawer } from './components/drawers/ConnectorsDrawer';
import { EmployeeDrawer } from './components/drawers/EmployeeDrawer';
import { EnginesDrawer } from './components/drawers/EnginesDrawer';
import { ProjectsDrawer } from './components/drawers/ProjectsDrawer';
import { RetrosDrawer } from './components/drawers/RetrosDrawer';
import { SkillsMcpDrawer } from './components/drawers/SkillsMcpDrawer';
import { resolveLightingPhase, type LightingPreference } from './engine/officeAtmosphere';
import { useCompanySnapshot } from './hooks/useCompanySnapshot';
import { useHostDisplays } from './hooks/useHostDisplays';
import type { AgentEmployee, DrawerTabId } from './types/hq';
import {
  buildAgentDispatchContract,
  buildBossDecisionBrief,
  copyTextToClipboard,
} from './utils/contractClipboard';
import {
  getDesktopState,
  setDesktopLightingPref,
  setDesktopWindowMode,
  startDesktopWidgetDragging,
  subscribeDesktopNavigate,
  subscribeDesktopState,
  toggleAppFullscreen,
  toggleDesktopClickThroughLock,
  triggerRealDesktopSwitch,
  type DesktopRuntimeState,
} from './utils/desktopBridge';

const POPUP_TITLE: Record<DrawerTabId, string> = {
  boss: '老板待决策台 · Boss Decision Desk',
  employee: '员工状态与经验档案',
  engines: '多引擎与外部接口实时监控',
  retros: '公司复盘与演进编年史',
  skills_mcp: 'Skill 培训屋 & MCP 机房',
  projects: '项目规范与冻结红绿灯',
  connectors: '团队接入与配置中心 · Connectors Studio',
};

const HOVER_OPEN_DELAY_MS = 280;
const HOVER_CLOSE_DELAY_MS = 240;
const LIGHTING_CYCLE: ReadonlyArray<LightingPreference> = ['auto', 'day', 'sunset', 'night'];
const LIGHTING_ICON: Record<LightingPreference, string> = {
  auto: '⏱',
  day: '☀',
  sunset: '🌇',
  night: '🌙',
};
const LIGHTING_LABEL: Record<LightingPreference, string> = {
  auto: '光影：自动跟随系统时间',
  day: '光影：晴日模式',
  sunset: '光影：晚霞模式',
  night: '光影：深夜加班模式',
};

// [主应用外壳] 兼容 Web 完整版与 Tauri v2 桌面三形态（透明悬浮挂件 + 完整公司指挥台 + Windows 动态桌面壁纸）
export function App() {
  const hq = useCompanySnapshot();

  const [desktopState, setDesktopState] = useState<DesktopRuntimeState>(() => ({
    mode: hq.isDesktop ? 'widget' : 'dashboard',
    alwaysOnTop: true,
    clickThroughLock: false,
    autostartEnabled: true,
    hotkeyRegistered: false,
    lightingPref: 'auto',
    wallpaperTarget: 'primary',
  }));
  const [webWallpaperPreview, setWebWallpaperPreview] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('mode') === 'wallpaper';
  });
  const [lightingPref, setLightingPref] = useState<LightingPreference>('auto');
  const [pureIslandMode, setPureIslandMode] = useState<boolean>(false);
  const [skillsSubTab, setSkillsSubTab] = useState<'skills' | 'mcps'>('skills');
  const [resetViewNonce, setResetViewNonce] = useState<number>(0);

  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [showHotspotHints, setShowHotspotHints] = useState<boolean>(false);
  const [bossDesktopOpen, setBossDesktopOpen] = useState<boolean>(false);
  const [bossDesktopDisplayId, setBossDesktopDisplayId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<CanvasFocusRequest | null>(null);
  const [hoverTarget, setHoverTarget] = useState<CanvasHoverTarget | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  const hostDisplays = useHostDisplays(bossDesktopOpen, hq.isPaperclipEmbed);

  const hoverEnterTimerRef = useRef<number | null>(null);
  const hoverLeaveTimerRef = useRef<number | null>(null);
  const pendingHoverIdRef = useRef<string | null>(null);
  const pointerInCardRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);

  const widgetPreviewQuery =
    !hq.isDesktop && new URLSearchParams(window.location.search).get('mode') === 'widget';
  const isWidgetMode = (hq.isDesktop && desktopState.mode === 'widget') || widgetPreviewQuery;
  const isWallpaperMode = (hq.isDesktop && desktopState.mode === 'wallpaper') || (!hq.isDesktop && webWallpaperPreview);

  // [窗口形态透明 CSS 同步] 挂件态真透明，指挥台/壁纸态保持暖晴高空底色
  useEffect(() => {
    document.documentElement.dataset.windowMode = isWidgetMode
      ? 'widget'
      : isWallpaperMode
        ? 'wallpaper'
        : 'dashboard';
    return () => {
      delete document.documentElement.dataset.windowMode;
    };
  }, [isWidgetMode, isWallpaperMode]);

  // 浏览器退出原生 Fullscreen 时同步退出纯净壁纸预览态
  useEffect(() => {
    if (hq.isDesktop) return;
    const onFsChange = (): void => {
      if (!document.fullscreenElement) {
        setWebWallpaperPreview(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [hq.isDesktop]);

  // [桌面态事件订阅] 同步双形态、置顶、穿透锁、光影偏好以及气泡通知直达导航
  useEffect(() => {
    if (!hq.isDesktop) return;
    let unlistenState: (() => void) | null = null;
    let unlistenNav: (() => void) | null = null;
    let cancelled = false;

    const applyState = (st: DesktopRuntimeState): void => {
      setDesktopState(st);
      if (LIGHTING_CYCLE.includes(st.lightingPref)) {
        setLightingPref(st.lightingPref);
      }
    };

    void getDesktopState()
      .then((st) => {
        if (!cancelled) applyState(st);
      })
      .catch(() => {
        // 忽略启动早期瞬态错误
      });

    void subscribeDesktopState((st) => {
      if (!cancelled) applyState(st);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenState = fn;
    });

    void subscribeDesktopNavigate(({ target }) => {
      if (cancelled) return;
      if (target === 'boss') {
        hq.openTab('boss');
      } else if (target.startsWith('employee:')) {
        const aid = target.slice('employee:'.length);
        if (aid) hq.selectAgent(aid);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenNav = fn;
    });

    return () => {
      cancelled = true;
      unlistenState?.();
      unlistenNav?.();
    };
  }, [hq.isDesktop, hq.openTab, hq.selectAgent]);

  const clearHoverTimers = useCallback((): void => {
    if (hoverEnterTimerRef.current !== null) {
      window.clearTimeout(hoverEnterTimerRef.current);
      hoverEnterTimerRef.current = null;
    }
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  const dismissHoverImmediate = useCallback((): void => {
    clearHoverTimers();
    pendingHoverIdRef.current = null;
    pointerInCardRef.current = false;
    setHoverTarget(null);
  }, [clearHoverTimers]);

  const showToast = useCallback((message: string): void => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastText(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastText(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const handleLightingPrefChange = useCallback(
    (next: LightingPreference): void => {
      setLightingPref(next);
      if (hq.isDesktop) {
        void setDesktopLightingPref(next).catch(() => {});
      }
      showToast(LIGHTING_LABEL[next]);
    },
    [hq.isDesktop, showToast],
  );

  const handleCycleLighting = useCallback((): void => {
    if (lightingPref === 'auto') {
      const resolved = resolveLightingPhase('auto');
      const nextAfterAuto: LightingPreference =
        resolved === 'day' ? 'sunset' : resolved === 'sunset' ? 'night' : 'day';
      handleLightingPrefChange(nextAfterAuto);
      return;
    }
    const visualOrder: ReadonlyArray<LightingPreference> = ['day', 'sunset', 'night', 'auto'];
    const idx = visualOrder.indexOf(lightingPref);
    const next = visualOrder[(idx + 1) % visualOrder.length];
    handleLightingPrefChange(next);
  }, [lightingPref, handleLightingPrefChange]);

  const handleTogglePureIsland = useCallback((): void => {
    setPureIslandMode((prev) => {
      const next = !prev;
      showToast(next ? '已切换为纯浮岛简洁背景' : '已切回 38F 高空 4 层城景背景');
      return next;
    });
  }, [showToast]);

  const handleWallClockRefresh = useCallback((): void => {
    void hq.refresh(true).then(() => {
      showToast('已通过墙上挂钟同步最新公司快照');
    });
  }, [hq, showToast]);

  const handleOpenSkillsSubTab = useCallback(
    (sub: 'skills' | 'mcps'): void => {
      dismissHoverImmediate();
      setSkillsSubTab(sub);
      hq.openTab('skills_mcp');
    },
    [dismissHoverImmediate, hq],
  );

  const handleResetView = useCallback((): void => {
    setResetViewNonce((n) => n + 1);
    showToast('已复位 38F 办公室标准全景视角');
  }, [showToast]);

  const handleExpandDashboard = useCallback((): void => {
    if (!hq.isDesktop) return;
    void setDesktopWindowMode('dashboard')
      .then((st) => setDesktopState(st))
      .catch(() => {});
  }, [hq.isDesktop]);

  const handleShrinkToWidget = useCallback((): void => {
    if (!hq.isDesktop) return;
    dismissHoverImmediate();
    setPaletteOpen(false);
    setBossDesktopOpen(false);
    hq.closeDocument();
    hq.closeDrawer();
    void setDesktopWindowMode('widget')
      .then((st) => setDesktopState(st))
      .catch(() => {});
  }, [hq, dismissHoverImmediate]);

  const handleOpenBossDesktop = useCallback(
    (displayId?: string): void => {
      dismissHoverImmediate();
      setPaletteOpen(false);
      hq.closeDrawer();
      const fallbackId =
        displayId ??
        hostDisplays.topology?.displays.find((d) => d.isPrimary)?.id ??
        hostDisplays.topology?.displays[0]?.id ??
        'display-1';
      setBossDesktopDisplayId(fallbackId);
      setBossDesktopOpen(true);
    },
    [dismissHoverImmediate, hq, hostDisplays.topology],
  );

  // [Shift+1 切换为我们的桌面] 桌面端收起 HQ 交还真实 Windows 桌面操作权并挂载一次性切回热键；浏览器态全屏纯屏切换
  const handleSwitchToRealDesktop = useCallback(async (): Promise<void> => {
    dismissHoverImmediate();
    if (hq.isDesktop) {
      try {
        await triggerRealDesktopSwitch(true);
      } catch {
        showToast('切换真实桌面失败，请使用系统托盘或 Ctrl+Alt+O');
      }
      return;
    }

    setPaletteOpen(false);
    hq.closeDrawer();
    if (bossDesktopOpen) {
      setBossDesktopOpen(false);
    } else {
      const primaryId =
        hostDisplays.topology?.displays.find((d) => d.isPrimary)?.id ??
        hostDisplays.topology?.displays[0]?.id ??
        'display-1';
      setBossDesktopDisplayId(primaryId);
      setBossDesktopOpen(true);
    }
  }, [dismissHoverImmediate, hq, bossDesktopOpen, hostDisplays.topology, showToast]);

  const handleToggleClickThrough = useCallback((): void => {
    if (!hq.isDesktop) return;
    void toggleDesktopClickThroughLock()
      .then((st) => setDesktopState(st))
      .catch(() => {});
  }, [hq.isDesktop]);

  const handleToggleFullscreen = useCallback((): void => {
    dismissHoverImmediate();
    setPaletteOpen(false);
    setBossDesktopOpen(false);
    hq.closeDocument();
    hq.closeDrawer();

    if (hq.isDesktop) {
      void toggleAppFullscreen()
        .then((enteredWallpaper) => {
          if (!enteredWallpaper) {
            showToast('已退出 Windows 动态壁纸，恢复公司指挥台');
          }
        })
        .catch(() => {
          showToast('切换 Windows 动态壁纸失败，请通过系统托盘重试');
        });
      return;
    }

    setWebWallpaperPreview((prev) => {
      const next = !prev;
      void toggleAppFullscreen().catch(() => {});
      showToast(
        next
          ? '已进入纯净壁纸全屏预览（桌面端 opc.exe 点击即直接嵌入 Windows 桌面壁纸，按 ESC 或 F 退出）'
          : '已退出壁纸预览，恢复指挥台 HUD',
      );
      return next;
    });
  }, [dismissHoverImmediate, hq, showToast]);

  const handleWidgetDragStart = useCallback((): void => {
    if (!hq.isDesktop) return;
    void startDesktopWidgetDragging().catch(() => {});
  }, [hq.isDesktop]);

  useEffect(() => {
    return () => {
      clearHoverTimers();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [clearHoverTimers]);

  // 弹窗、实景桌面、搜索框、壁纸态或切换回挂件态时立即隐藏画布 Hover 浮卡，保持画面清爽不叠层
  useEffect(() => {
    if (
      isWidgetMode ||
      isWallpaperMode ||
      hq.drawerOpen ||
      bossDesktopOpen ||
      paletteOpen ||
      Boolean(hq.activeDoc)
    ) {
      dismissHoverImmediate();
    }
  }, [isWidgetMode, isWallpaperMode, hq.drawerOpen, bossDesktopOpen, paletteOpen, hq.activeDoc, dismissHoverImmediate]);

  // [全局快捷键] 响应 Shift+1 切换为我们的桌面、Ctrl+K 全局搜索与 ESC 分层关闭（输入框内绝不拦截 !）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable),
      );

      if (
        !inEditable &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.code === 'Digit1' || e.key === '!' || e.key === '1')
      ) {
        e.preventDefault();
        void handleSwitchToRealDesktop();
        return;
      }

      if (isWidgetMode) return;

      if (
        !inEditable &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'f' &&
        !paletteOpen &&
        !bossDesktopOpen &&
        !hq.drawerOpen &&
        !hq.activeDoc
      ) {
        e.preventDefault();
        handleToggleFullscreen();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dismissHoverImmediate();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key !== 'Escape') return;
      if (webWallpaperPreview && !hq.isDesktop) {
        setWebWallpaperPreview(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      } else if (paletteOpen) {
        setPaletteOpen(false);
      } else if (hq.activeDoc) {
        hq.closeDocument();
      } else if (bossDesktopOpen) {
        setBossDesktopOpen(false);
      } else if (hq.drawerOpen) {
        hq.closeDrawer();
      } else if (hoverTarget) {
        dismissHoverImmediate();
      } else if (showHotspotHints) {
        setShowHotspotHints(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isWidgetMode,
    webWallpaperPreview,
    hq,
    paletteOpen,
    bossDesktopOpen,
    hoverTarget,
    showHotspotHints,
    dismissHoverImmediate,
    handleSwitchToRealDesktop,
    handleToggleFullscreen,
  ]);

  // [280ms 防抖进入 / 240ms 延迟退出 Hover 状态机]
  const handleCanvasHoverChange = useCallback(
    (next: CanvasHoverTarget | null): void => {
      if (
        isWidgetMode ||
        isWallpaperMode ||
        hq.drawerOpen ||
        bossDesktopOpen ||
        paletteOpen ||
        Boolean(hq.activeDoc)
      ) {
        dismissHoverImmediate();
        return;
      }

      if (next) {
        if (hoverLeaveTimerRef.current !== null) {
          window.clearTimeout(hoverLeaveTimerRef.current);
          hoverLeaveTimerRef.current = null;
        }
        if (hoverTarget && hoverTarget.id === next.id && hoverTarget.kind === next.kind) {
          if (
            Math.abs(hoverTarget.anchorClientX - next.anchorClientX) >= 1 ||
            Math.abs(hoverTarget.anchorClientY - next.anchorClientY) >= 1
          ) {
            setHoverTarget(next);
          }
          return;
        }
        if (pendingHoverIdRef.current === `${next.kind}:${next.id}`) {
          return;
        }
        if (hoverEnterTimerRef.current !== null) {
          window.clearTimeout(hoverEnterTimerRef.current);
        }
        pendingHoverIdRef.current = `${next.kind}:${next.id}`;
        hoverEnterTimerRef.current = window.setTimeout(() => {
          hoverEnterTimerRef.current = null;
          pendingHoverIdRef.current = null;
          setHoverTarget(next);
        }, HOVER_OPEN_DELAY_MS);
        return;
      }

      if (hoverEnterTimerRef.current !== null) {
        window.clearTimeout(hoverEnterTimerRef.current);
        hoverEnterTimerRef.current = null;
      }
      pendingHoverIdRef.current = null;
      if (!pointerInCardRef.current && hoverLeaveTimerRef.current === null) {
        hoverLeaveTimerRef.current = window.setTimeout(() => {
          hoverLeaveTimerRef.current = null;
          if (!pointerInCardRef.current) {
            setHoverTarget(null);
          }
        }, HOVER_CLOSE_DELAY_MS);
      }
    },
    [
      isWidgetMode,
      isWallpaperMode,
      hq.drawerOpen,
      hq.activeDoc,
      bossDesktopOpen,
      paletteOpen,
      hoverTarget,
      dismissHoverImmediate,
    ],
  );

  const handleCardMouseEnter = useCallback((): void => {
    pointerInCardRef.current = true;
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  const handleCardMouseLeave = useCallback((): void => {
    pointerInCardRef.current = false;
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
    }
    hoverLeaveTimerRef.current = window.setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (!pointerInCardRef.current) {
        setHoverTarget(null);
      }
    }, HOVER_CLOSE_DELAY_MS);
  }, []);

  const handleCopyAgentContract = useCallback(
    async (agent: AgentEmployee): Promise<void> => {
      if (!hq.snapshot) return;
      const text = buildAgentDispatchContract(agent, hq.snapshot);
      const ok = await copyTextToClipboard(text);
      dismissHoverImmediate();
      showToast(
        ok
          ? `已复制【${agent.name}】派单契约，可直接粘贴给 Codex / 反重力`
          : '剪贴板写入受限，请检查系统剪贴板权限后重试',
      );
    },
    [hq.snapshot, dismissHoverImmediate, showToast],
  );

  const handleCopyBossBrief = useCallback(async (): Promise<void> => {
    if (!hq.snapshot) return;
    const text = buildBossDecisionBrief(hq.snapshot);
    const ok = await copyTextToClipboard(text);
    dismissHoverImmediate();
    showToast(
      ok
        ? '已复制【老板待决策简报上下文】，可直接用于跨会话拍板'
        : '剪贴板写入受限，请检查系统剪贴板权限后重试',
    );
  }, [hq.snapshot, dismissHoverImmediate, showToast]);

  const handleLocateAgent = useCallback(
    (agentId: string): void => {
      dismissHoverImmediate();
      hq.closeDrawer();
      setFocusRequest({ agentId, nonce: Date.now() });
      const targetEmp = hq.snapshot?.agents.find((a) => a.id === agentId);
      if (targetEmp) {
        showToast(`已定位至【${targetEmp.name}】工位`);
      }
    },
    [hq, dismissHoverImmediate, showToast],
  );

  // 挂件态首帧等待快照时保持完全透明，杜绝闪出不透明加载框
  if (hq.loading && !hq.snapshot) {
    if (isWidgetMode) {
      return <div className="h-full w-full bg-transparent" />;
    }
    return (
      <div className="flex h-full w-full items-center justify-center bg-kairo-sky">
        <div className="kairo-panel px-6 py-4 text-center">
          <div className="text-base font-black text-kairo-ink">OPC 项目启动中…</div>
          <div className="mt-1 text-xs font-semibold text-kairo-ink-soft">
            正在只读汇总 Codex、Antigravity 与 _agent-os 真值数据
          </div>
        </div>
      </div>
    );
  }

  if (hq.error && !hq.snapshot) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-kairo-sky p-4">
        <div className="kairo-panel max-w-md p-5 text-center">
          <div className="text-base font-black text-kairo-coral">本地只读服务暂未联通</div>
          <p className="mt-2 text-xs text-kairo-ink-soft">{hq.error}</p>
          <button type="button" onClick={() => void hq.refresh(true)} className="kairo-btn mt-4">
            重新连接
          </button>
        </div>
      </div>
    );
  }

  const snap = hq.snapshot!;

  // ===== 形态 A · 桌面透明悬浮挂件态 =====
  if (isWidgetMode) {
    return (
      <main className="group relative h-full w-full overflow-hidden bg-transparent">
        <KairoOfficeCanvas
          snapshot={snap}
          selectedAgentId={hq.selectedAgentId}
          popupOpen={false}
          hostTopology={hostDisplays.topology}
          displayThumbnailsRef={hostDisplays.thumbnailImagesRef}
          widgetMode
          lightingPref={lightingPref}
          onLightingPrefChange={handleLightingPrefChange}
          onWidgetDoubleClick={handleExpandDashboard}
          onWidgetDragStart={handleWidgetDragStart}
          onSelectAgent={hq.selectAgent}
          onOpenFacility={hq.openTab}
          onOpenBossDesktop={handleOpenBossDesktop}
        />

        {/* 悬停挂件右下角浮出的极小像素控制钮（展开完整指挥台 / 设为动态壁纸 / 切换昼夜 / 防误触穿透锁） */}
        <div className="pointer-events-none absolute right-2 bottom-2 z-30 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100">
          <div className="kairo-panel flex items-center gap-1 !rounded-md !border-2 px-1 py-0.5">
            <button
              type="button"
              onClick={handleExpandDashboard}
              className="kairo-btn !rounded !border !px-1.5 !py-0.5 !text-[10px] !shadow-none"
              title="展开完整公司指挥台（或双击办公室 / Ctrl+Alt+O）"
            >
              ↗ 展开
            </button>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="kairo-btn !rounded !border !px-1.5 !py-0.5 !text-[10px] !shadow-none"
              title="全屏设为 Windows 动态桌面壁纸（点托盘或 Ctrl+Alt+O 恢复）"
            >
              ⛶ 壁纸
            </button>
            <button
              type="button"
              onClick={handleCycleLighting}
              className="kairo-btn !rounded !border !px-1.5 !py-0.5 !text-[10px] !shadow-none"
              title={LIGHTING_LABEL[lightingPref]}
            >
              {LIGHTING_ICON[lightingPref]}
            </button>
            <button
              type="button"
              onClick={handleToggleClickThrough}
              className={`kairo-btn !rounded !border !px-1.5 !py-0.5 !text-[10px] !shadow-none ${
                desktopState.clickThroughLock ? 'kairo-btn-active' : ''
              }`}
              title="防误触穿透锁（锁定后全穿透，通过托盘或 Ctrl+Alt+O 解锁）"
            >
              {desktopState.clickThroughLock ? '🔒' : '🔓'}
            </button>
          </div>
        </div>
      </main>
    );
  }

  // ===== 形态 B / C · 完整公司指挥台态 & 全屏 Windows 动态壁纸态 =====
  return (
    <main className="relative h-full w-full overflow-hidden bg-kairo-sky">
      {/* 顶部极简悬浮角标 HUD（壁纸态与 Paperclip 迷你小窗态自动隐藏，保持 100% 纯净壁纸画面） */}
      {!hq.isPaperclipWidgetCompact && !isWallpaperMode && (
        <TopHudBar
          snapshot={snap}
          sseConnected={hq.sseConnected}
          isDesktop={hq.isDesktop}
          isWallpaperMode={isWallpaperMode}
          isPaperclipEmbed={hq.isPaperclipEmbed}
          paperclipCompanies={hq.paperclipCompanies}
          selectedPaperclipCompanyId={hq.selectedPaperclipCompanyId}
          onSelectPaperclipCompany={hq.selectPaperclipCompany}
          showHotspotHints={showHotspotHints}
          onToggleHotspotHints={() => setShowHotspotHints((v) => !v)}
          onOpenCommandPalette={() => {
            dismissHoverImmediate();
            setPaletteOpen(true);
          }}
          onToggleFullscreen={handleToggleFullscreen}
          onSwitchToWidget={hq.isDesktop ? handleShrinkToWidget : undefined}
        />
      )}

      {/* 仅浏览器 Web 纯净壁纸预览态在右上角保留悬停浮现的微弱退出钮（桌面端嵌入系统壁纸后完全零悬浮遮挡） */}
      {!hq.isDesktop && isWallpaperMode && (
        <div className="group fixed top-3 right-3 z-30">
          <button
            type="button"
            data-exit-wallpaper-preview="true"
            onClick={handleToggleFullscreen}
            className="kairo-btn !px-2.5 !py-1 !text-[10.5px] opacity-25 transition-opacity duration-200 hover:opacity-100"
            title="退出纯净壁纸预览 (ESC / F)"
          >
            ✕ 退出壁纸预览
          </button>
        </div>
      )}

      {/* 主舞台：全屏纯净 2.5D 38F 摩天楼 6 房像素办公室（隐藏场景交互 + 本机动态多屏老板桌 + 12 态员工电脑屏） */}
      <KairoOfficeCanvas
        snapshot={snap}
        selectedAgentId={hq.selectedAgentId}
        popupOpen={hq.drawerOpen || bossDesktopOpen}
        hostTopology={hostDisplays.topology}
        displayThumbnailsRef={hostDisplays.thumbnailImagesRef}
        focusRequest={focusRequest}
        wallpaperMode={isWallpaperMode}
        lightingPref={lightingPref}
        pureIslandMode={pureIslandMode}
        showHotspotHints={showHotspotHints}
        resetViewNonce={resetViewNonce}
        onLightingPrefChange={handleLightingPrefChange}
        onPureIslandModeChange={setPureIslandMode}
        onCycleLighting={handleCycleLighting}
        onRefresh={handleWallClockRefresh}
        onResetViewToast={() => showToast('已复位 38F 办公室标准全景视角')}
        onSelectAgent={hq.selectAgent}
        onOpenFacility={hq.openTab}
        onOpenBossDesktop={hq.isPaperclipEmbed ? () => hq.openTab('boss') : handleOpenBossDesktop}
        onSwitchToRealDesktop={hq.isPaperclipEmbed ? undefined : () => void handleSwitchToRealDesktop()}
        onHoverTargetChange={handleCanvasHoverChange}
        onImmediateDismissHover={dismissHoverImmediate}
      />

      {/* 渐进式披露 L1：280ms 悬停轻量羊皮纸浮卡 */}
      <OfficeHoverCard
        target={hoverTarget}
        snapshot={snap}
        hostTopology={hostDisplays.topology}
        thumbnailPayloads={hostDisplays.thumbnailPayloads}
        lightingPref={lightingPref}
        pureIslandMode={pureIslandMode}
        sseConnected={hq.sseConnected}
        onCardMouseEnter={handleCardMouseEnter}
        onCardMouseLeave={handleCardMouseLeave}
        onOpenAgent={(id) => {
          dismissHoverImmediate();
          hq.selectAgent(id);
        }}
        onOpenFacility={(tab) => {
          dismissHoverImmediate();
          hq.openTab(tab);
        }}
        onOpenSkillsSubTab={handleOpenSkillsSubTab}
        onLightingPrefChange={handleLightingPrefChange}
        onTogglePureIsland={handleTogglePureIsland}
        onRefresh={() => {
          dismissHoverImmediate();
          handleWallClockRefresh();
        }}
        onOpenBossDesktop={(displayId) => {
          dismissHoverImmediate();
          handleOpenBossDesktop(displayId);
        }}
        onSwitchToRealDesktop={() => {
          dismissHoverImmediate();
          void handleSwitchToRealDesktop();
        }}
        onOpenDocument={(docId) => {
          dismissHoverImmediate();
          void hq.openDocument(docId);
        }}
        onCopyAgentContract={(emp) => void handleCopyAgentContract(emp)}
        onCopyBossBrief={() => void handleCopyBossBrief()}
      />

      {/* 点击空置老板位、员工或设施时弹出的居中开罗复古弹窗 */}
      {hq.drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center bg-kairo-ink/35 p-4 pt-14 backdrop-blur-[1px]"
          onClick={hq.closeDrawer}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={POPUP_TITLE[hq.activeTab]}
            className="kairo-panel flex max-h-[80vh] w-full max-w-[700px] flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b-2 border-kairo-border bg-kairo-paper-warm px-4 py-2.5">
              <div>
                <h2 className="text-sm font-black text-kairo-ink">{POPUP_TITLE[hq.activeTab]}</h2>
                <p className="text-[10px] font-semibold text-kairo-ink-soft">
                  更新时间 {snap.generatedAt.slice(11, 19)} · 只读真值模式 · ESC 或点击背景关闭
                </p>
              </div>
              <button type="button" onClick={hq.closeDrawer} className="kairo-btn !px-3 !py-1">
                关闭
              </button>
            </div>

            <div className="kairo-scroll flex-1 overflow-y-auto p-3.5">
              {hq.activeTab === 'boss' && (
                <BossDecisionDrawer
                  snapshot={snap}
                  onOpenDocument={(id) => void hq.openDocument(id)}
                  onCopyDecisionBrief={() => void handleCopyBossBrief()}
                />
              )}
              {hq.activeTab === 'employee' && (
                <EmployeeDrawer
                  agents={snap.agents}
                  selectedAgentId={hq.selectedAgentId}
                  sessions={snap.liveSessions}
                  gameStudioModules={snap.gameStudioModules}
                  onSelectAgent={hq.selectAgent}
                  onOpenDocument={(id) => void hq.openDocument(id)}
                  onCopyContract={(emp) => void handleCopyAgentContract(emp)}
                />
              )}
              {hq.activeTab === 'engines' && <EnginesDrawer snapshot={snap} />}
              {hq.activeTab === 'retros' && (
                <RetrosDrawer snapshot={snap} onOpenDocument={(id) => void hq.openDocument(id)} />
              )}
              {hq.activeTab === 'skills_mcp' && (
                <SkillsMcpDrawer
                  snapshot={snap}
                  initialSubTab={skillsSubTab}
                  onOpenDocument={(id) => void hq.openDocument(id)}
                />
              )}
              {hq.activeTab === 'projects' && (
                <ProjectsDrawer snapshot={snap} onOpenDocument={(id) => void hq.openDocument(id)} />
              )}
              {hq.activeTab === 'connectors' &&
                (hq.isPaperclipEmbed ? (
                  <div className="kairo-card space-y-2 p-3 text-xs text-kairo-ink">
                    <div className="font-black">Paperclip 官方只读插件模式</div>
                    <p className="text-[11px] leading-relaxed text-kairo-ink-soft">
                      当前正作为 Paperclip 内置只读状态观测视图运行，同源直读 Paperclip 公司、员工、任务与待审状态，绝不发起任何写请求或抢占 AI 入口。如需同时观测本机 Codex / Antigravity / Claude Code 与实景老板桌多屏，可运行便携桌面端 opc.exe。
                    </p>
                  </div>
                ) : (
                  <ConnectorsDrawer
                    snapshot={snap}
                    onRefresh={() => hq.refresh(true)}
                    onToast={showToast}
                  />
                ))}
            </div>
          </section>
        </div>
      )}

      {/* 老板纯屏实时桌面（零外框/零顶底栏包裹，直接全屏呈现当前设备桌面，Shift+1 切为我们的桌面 / 1-4 切屏 / ESC 返回） */}
      <BossDesktopMirrorModal
        open={bossDesktopOpen}
        isDesktop={hq.isDesktop}
        topology={hostDisplays.topology}
        initialDisplayId={bossDesktopDisplayId}
        fallbackThumbnails={hostDisplays.thumbnailPayloads}
        onSwitchToRealDesktop={() => void handleSwitchToRealDesktop()}
        onClose={() => setBossDesktopOpen(false)}
      />

      {/* Ctrl+K 全局快捷搜索直达面板 */}
      <QuickCommandPalette
        open={paletteOpen}
        snapshot={snap}
        displayCount={hostDisplays.topology?.totalCount ?? 1}
        lightingPref={lightingPref}
        pureIslandMode={pureIslandMode}
        showHotspotHints={showHotspotHints}
        onClose={() => setPaletteOpen(false)}
        onLocateAgent={handleLocateAgent}
        onOpenAgent={hq.selectAgent}
        onOpenTab={hq.openTab}
        onOpenBossDesktop={() => handleOpenBossDesktop()}
        onSwitchToRealDesktop={() => void handleSwitchToRealDesktop()}
        onLightingPrefChange={handleLightingPrefChange}
        onTogglePureIsland={handleTogglePureIsland}
        onToggleHotspotHints={() => setShowHotspotHints((v) => !v)}
        onRefresh={handleWallClockRefresh}
        onResetView={handleResetView}
        onToggleWallpaper={handleToggleFullscreen}
        onOpenDocument={(docId) => void hq.openDocument(docId)}
        onCopyAgentContract={(emp) => void handleCopyAgentContract(emp)}
      />

      {/* 白名单 Markdown/JSON 富文本规范阅读弹窗 */}
      <DocViewerModal
        doc={hq.activeDoc}
        loading={hq.docLoading}
        onClose={hq.closeDocument}
      />

      {/* 底部轻量开罗 Toast 反馈提示（纯屏桌面态与桌面真壁纸态隐藏，确保零遮挡包裹） */}
      {toastText && !bossDesktopOpen && !(hq.isDesktop && isWallpaperMode) && (
        <div
          role="status"
          aria-live="polite"
          className="kairo-panel pointer-events-none fixed bottom-14 left-1/2 z-[60] -translate-x-1/2 border-kairo-border bg-kairo-gold px-4 py-2 text-xs font-black text-kairo-ink"
        >
          ✓ {toastText}
        </div>
      )}
    </main>
  );
}
