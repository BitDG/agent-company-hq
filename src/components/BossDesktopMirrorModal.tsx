import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DisplayCapturePayload, HostDisplayInfo, HostDisplayTopology } from '../types/hq';
import { captureHostDisplay, setDesktopCaptureExcludeSelf } from '../utils/desktopBridge';

interface BossDesktopMirrorModalProps {
  open: boolean;
  isDesktop: boolean;
  topology: HostDisplayTopology | null;
  initialDisplayId: string | null;
  fallbackThumbnails: Record<string, DisplayCapturePayload>;
  onSwitchToRealDesktop: () => void;
  onClose: () => void;
}

const LIVE_STREAM_INTERVAL_MS = 650;

// [纯屏实景桌面层] 零边框、零顶栏、零底栏、零装饰包裹，100% 直接铺满呈现当前设备的真实桌面画面
// 交互快捷键：Shift+1 切为我们的真实桌面 / 数字键 1-4 直切物理多屏 / ESC 返回办公室
export function BossDesktopMirrorModal({
  open,
  isDesktop,
  topology,
  initialDisplayId,
  fallbackThumbnails,
  onSwitchToRealDesktop,
  onClose,
}: BossDesktopMirrorModalProps) {
  const displays: ReadonlyArray<HostDisplayInfo> = topology?.displays ?? [];

  const [selectedId, setSelectedId] = useState<string>(() => initialDisplayId ?? displays[0]?.id ?? 'display-1');
  const [singleFrame, setSingleFrame] = useState<DisplayCapturePayload | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const inFlightRef = useRef<boolean>(false);

  // 仅在打开或点击不同老板桌屏幕时同步目标屏，窗口内按 1-4 切屏或拓扑刷新时绝不回弹覆盖
  useEffect(() => {
    if (!open) return;
    if (initialDisplayId) {
      setSelectedId(initialDisplayId);
    }
  }, [open, initialDisplayId]);

  // 桌面端打开纯屏桌面时自动启用 Win32 防套娃排除（透视 HQ 背后真实桌面），退出即还原
  useEffect(() => {
    if (!isDesktop) return;
    if (!open) {
      void setDesktopCaptureExcludeSelf(false).catch(() => {});
      return;
    }
    void setDesktopCaptureExcludeSelf(true).catch(() => {});
    return () => {
      void setDesktopCaptureExcludeSelf(false).catch(() => {});
    };
  }, [open, isDesktop]);

  const activeDisplay = useMemo(() => {
    return (
      displays.find((d) => d.id === selectedId) ??
      displays.find((d) => d.isPrimary) ??
      displays[0] ??
      null
    );
  }, [displays, selectedId]);

  const pullFrame = useCallback(async () => {
    if (!open || inFlightRef.current || document.hidden) return;
    inFlightRef.current = true;
    try {
      const targetId = activeDisplay?.id ?? selectedId;
      const targetWidth = isDesktop ? 1280 : 1440;
      const cap = await captureHostDisplay(targetId, targetWidth, 82);
      setSingleFrame(cap);
      setCaptureError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法采集当前桌面画面';
      setCaptureError(msg);
    } finally {
      inFlightRef.current = false;
    }
  }, [open, activeDisplay, selectedId, isDesktop]);

  useEffect(() => {
    if (!open) return;
    void pullFrame();
    const timer = window.setInterval(() => {
      void pullFrame();
    }, LIVE_STREAM_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [open, pullFrame]);

  // 纯键盘无包裹切换：数字键 1-4 直切对应物理显示器（Shift+1 由全局接管切为我们的桌面，ESC 返回办公室）
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      const num = Number(e.key);
      if (Number.isInteger(num) && num >= 1 && num <= displays.length) {
        const picked = displays[num - 1];
        if (picked) {
          e.preventDefault();
          setSelectedId(picked.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, displays]);

  if (!open) return null;

  const displayedSrc =
    (singleFrame && singleFrame.displayId === activeDisplay?.id ? singleFrame.dataUrl : null) ??
    singleFrame?.dataUrl ??
    (activeDisplay ? fallbackThumbnails[activeDisplay.id]?.dataUrl : undefined) ??
    null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="当前设备实时桌面"
      className="fixed inset-0 z-50 m-0 flex h-screen w-screen items-center justify-center overflow-hidden bg-kairo-ink p-0"
      onDoubleClick={() => {
        if (isDesktop) {
          onSwitchToRealDesktop();
        } else {
          onClose();
        }
      }}
    >
      {displayedSrc ? (
        <img
          src={displayedSrc}
          alt={activeDisplay?.label ?? '当前设备实时桌面'}
          draggable={false}
          className="block h-full w-full select-none object-contain"
        />
      ) : captureError ? (
        <button
          type="button"
          onClick={onClose}
          className="kairo-btn"
        >
          {captureError}（点击返回）
        </button>
      ) : null}
    </div>
  );
}
