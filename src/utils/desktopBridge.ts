// [桌面双通道桥接层] 自动探测 Tauri v2 运行时，桌面端走纯 Rust IPC + Event，浏览器 Web 模式 100% 零侵入回退

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { LightingPreference } from '../engine/officeAtmosphere';
import type {
  CompanySnapshot,
  DesktopSwitchState,
  DisplayCapturePayload,
  DocumentPayload,
  ExternalAgentEvent,
  HostDisplayTopology,
  TeamConfig,
} from '../types/hq';

export type WindowMode = 'widget' | 'dashboard' | 'wallpaper';

export interface DesktopRuntimeState {
  mode: WindowMode;
  alwaysOnTop: boolean;
  clickThroughLock: boolean;
  autostartEnabled: boolean;
  hotkeyRegistered: boolean;
  lightingPref: LightingPreference;
  wallpaperTarget?: string;
}

export interface DesktopNavigatePayload {
  target: string;
}

interface TauriWindowLike extends Window {
  __TAURI_INTERNALS__?: unknown;
}

// [运行时探测] 严格检测 Tauri v2 注入标识，避免在普通浏览器中调用 IPC
export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as TauriWindowLike).__TAURI_INTERNALS__);
}

// [IPC 接口] 拉取纯 Rust 采集器公司全量快照
export async function fetchDesktopSnapshot(force = false): Promise<CompanySnapshot> {
  return invoke<CompanySnapshot>('get_snapshot', { force });
}

// [IPC 接口] 读取白名单只读文档全文
export async function fetchDesktopDocument(docId: string): Promise<DocumentPayload> {
  return invoke<DocumentPayload>('get_document', { docId });
}

// [IPC 接口] 获取桌面双形态与偏好运行态
export async function getDesktopState(): Promise<DesktopRuntimeState> {
  return invoke<DesktopRuntimeState>('get_desktop_state');
}

// [IPC 接口] 切换挂件态 / 完整公司指挥台态
export async function setDesktopWindowMode(mode: WindowMode): Promise<DesktopRuntimeState> {
  return invoke<DesktopRuntimeState>('set_window_mode', { mode });
}

// [IPC 接口] 切换防误触锁定（全穿透）
export async function toggleDesktopClickThroughLock(): Promise<DesktopRuntimeState> {
  return invoke<DesktopRuntimeState>('toggle_click_through_lock');
}

// [IPC 接口] 持久化昼夜光影偏好
export async function setDesktopLightingPref(pref: LightingPreference): Promise<DesktopRuntimeState> {
  return invoke<DesktopRuntimeState>('set_lighting_pref', { pref });
}

// [IPC 接口] 挂件态发起系统原生拖窗
export async function startDesktopWidgetDragging(): Promise<void> {
  await invoke<void>('start_widget_dragging');
}

// [双通道配置读取] 桌面端走 Rust IPC，浏览器 Web 模式走 /api/v1/config
export async function fetchTeamConfig(): Promise<TeamConfig> {
  if (isTauriDesktop()) {
    return invoke<TeamConfig>('get_team_config');
  }
  const resp = await fetch('/api/v1/config', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`读取团队配置失败 (${resp.status})`);
  }
  return (await resp.json()) as TeamConfig;
}

// [双通道配置保存] 保存 team.config.json 并触发快照立即刷新
export async function saveTeamConfig(config: TeamConfig): Promise<TeamConfig> {
  if (isTauriDesktop()) {
    return invoke<TeamConfig>('save_team_config_cmd', { config });
  }
  const resp = await fetch('/api/v1/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`保存配置失败 (${resp.status}): ${errText.slice(0, 120)}`);
  }
  return (await resp.json()) as TeamConfig;
}

// [双通道外部心跳推送] 供内置测试按钮或调试验证外部 Agent 实时接入
export async function pushExternalHeartbeat(event: ExternalAgentEvent): Promise<void> {
  if (isTauriDesktop()) {
    await invoke<ExternalAgentEvent>('push_external_heartbeat', { event });
    return;
  }
  const resp = await fetch('/api/v1/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`推送外部心跳失败 (${resp.status}): ${errText.slice(0, 120)}`);
  }
}

// [双通道外部临时 Agent 清理] 移除通过 HTTP Push 推送的测试/临时 Agent
export async function deleteExternalAgent(agentId: string): Promise<void> {
  if (isTauriDesktop()) {
    await invoke<boolean>('delete_external_agent', { agentId });
    return;
  }
  await fetch(`/api/v1/agents/${encodeURIComponent(agentId)}`, { method: 'DELETE' });
}

// [事件订阅] 监听 Rust 后台增量采集推送的快照事件
export async function subscribeDesktopSnapshot(
  onSnapshot: (snapshot: CompanySnapshot) => void,
): Promise<UnlistenFn> {
  return listen<CompanySnapshot>('hq-snapshot', (event) => {
    onSnapshot(event.payload);
  });
}

// [事件订阅] 监听托盘/热键触发的桌面窗口形态与偏好变更
export async function subscribeDesktopState(
  onState: (state: DesktopRuntimeState) => void,
): Promise<UnlistenFn> {
  return listen<DesktopRuntimeState>('hq-desktop-state', (event) => {
    onState(event.payload);
  });
}

// [事件订阅] 监听原生气泡通知/热键带来的直达面板导航指令
export async function subscribeDesktopNavigate(
  onNavigate: (payload: DesktopNavigatePayload) => void,
): Promise<UnlistenFn> {
  return listen<DesktopNavigatePayload>('hq-navigate', (event) => {
    onNavigate(event.payload);
  });
}

// [浏览器兜底显示器拓扑] 当未连接本地采集服务时，基于当前浏览器 Screen 构造单屏信息
function buildBrowserFallbackTopology(): HostDisplayTopology {
  const sw = Math.max(800, Math.round(window.screen?.width || window.innerWidth || 1920));
  const sh = Math.max(600, Math.round(window.screen?.height || window.innerHeight || 1080));
  const dpr = Number((window.devicePixelRatio || 1).toFixed(2));
  const orientation = sh > sw ? 'portrait' : 'landscape';
  return {
    platform: 'browser',
    source: 'browser_fallback',
    totalCount: 1,
    virtualBounds: { minX: 0, minY: 0, width: sw, height: sh },
    displays: [
      {
        id: 'display-1',
        index: 1,
        deviceName: 'SCREEN1',
        label: `主屏 1 · ${sw}×${sh}`,
        isPrimary: true,
        x: 0,
        y: 0,
        width: sw,
        height: sh,
        scaleFactor: dpr,
        orientation,
      },
    ],
    detectedAt: new Date().toISOString(),
  };
}

// [双通道物理显示器枚举] 桌面端走 Rust Win32 EnumDisplayMonitors，Web 端走 /api/v1/displays，离线优雅降级
export async function fetchHostDisplays(): Promise<HostDisplayTopology> {
  if (isTauriDesktop()) {
    return invoke<HostDisplayTopology>('get_host_displays');
  }
  try {
    const resp = await fetch('/api/v1/displays', { cache: 'no-store' });
    if (!resp.ok) {
      return buildBrowserFallbackTopology();
    }
    return (await resp.json()) as HostDisplayTopology;
  } catch {
    return buildBrowserFallbackTopology();
  }
}

// [双通道单屏实时抓屏] 桌面端走 Rust GDI StretchBlt，Web 端走 /api/v1/displays/capture
export async function captureHostDisplay(
  displayId?: string,
  maxWidth = 960,
  quality = 74,
): Promise<DisplayCapturePayload> {
  if (isTauriDesktop()) {
    return invoke<DisplayCapturePayload>('capture_host_display_cmd', {
      displayId: displayId ?? null,
      maxWidth,
    });
  }
  const params = new URLSearchParams();
  if (displayId) params.set('id', displayId);
  params.set('maxW', String(maxWidth));
  params.set('quality', String(quality));
  const resp = await fetch(`/api/v1/displays/capture?${params.toString()}`, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`实时抓屏失败 (${resp.status})`);
  }
  return (await resp.json()) as DisplayCapturePayload;
}

// [双通道全屏微缩略抓取] 单次拉取全部物理显示器实时画面，驱动老板桌多联像素屏幕
export async function captureAllHostDisplays(
  maxWidth = 160,
  quality = 60,
): Promise<DisplayCapturePayload[]> {
  if (isTauriDesktop()) {
    return invoke<DisplayCapturePayload[]>('capture_all_host_displays_cmd', { maxWidth });
  }
  try {
    const params = new URLSearchParams({ maxW: String(maxWidth), quality: String(quality) });
    const resp = await fetch(`/api/v1/displays/capture-all?${params.toString()}`, { cache: 'no-store' });
    if (!resp.ok) return [];
    return (await resp.json()) as DisplayCapturePayload[];
  } catch {
    return [];
  }
}

// [IPC 接口] 开启/关闭抓屏防套娃排除（Windows SetWindowDisplayAffinity）
export async function setDesktopCaptureExcludeSelf(exclude: boolean): Promise<DesktopSwitchState> {
  if (!isTauriDesktop()) {
    return {
      switchedToDesktop: false,
      returnHotkeyArmed: false,
      returnHotkeyLabel: 'Shift+1',
      captureExcludeSelf: false,
    };
  }
  return invoke<DesktopSwitchState>('set_capture_exclude_self', { exclude });
}

// [IPC 接口] Shift+1 切至真实 Windows 桌面 / 从真实桌面切回 HQ
export async function triggerRealDesktopSwitch(armReturnHotkey = true): Promise<DesktopSwitchState> {
  return invoke<DesktopSwitchState>('switch_to_real_desktop', { armReturnHotkey });
}

// [IPC 接口] 读取真实桌面切换状态
export async function getDesktopSwitchState(): Promise<DesktopSwitchState> {
  return invoke<DesktopSwitchState>('get_desktop_switch_state');
}

// [双通道全屏动态壁纸切换] 桌面端点击全屏按钮直接嵌入 Windows 桌面作为动态壁纸（兼容 Win11 24H2+ / Win10）；浏览器端进入全屏壁纸预览态
export async function toggleAppFullscreen(): Promise<boolean> {
  if (isTauriDesktop()) {
    return invoke<boolean>('toggle_fullscreen');
  }
  if (typeof document === 'undefined') return false;
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
    return false;
  }
  await document.documentElement.requestFullscreen().catch(() => {});
  return Boolean(document.fullscreenElement);
}

// [IPC 接口] 切换 Windows 动态壁纸铺满目标（primary 主屏 / all 跨全部显示器 / display-N）
export async function setDesktopWallpaperTarget(
  target: string,
  activate = true,
): Promise<DesktopRuntimeState> {
  return invoke<DesktopRuntimeState>('set_wallpaper_target', { target, activate });
}

// [事件订阅] 监听桌面切换与防套娃状态变更
export async function subscribeDesktopSwitchState(
  onState: (state: DesktopSwitchState) => void,
): Promise<UnlistenFn> {
  return listen<DesktopSwitchState>('hq-desktop-switch', (event) => {
    onState(event.payload);
  });
}
