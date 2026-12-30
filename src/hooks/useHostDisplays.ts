import { useCallback, useEffect, useRef, useState } from 'react';
import type { DisplayCapturePayload, HostDisplayTopology } from '../types/hq';
import { captureAllHostDisplays, fetchHostDisplays } from '../utils/desktopBridge';

export interface HostDisplaysHookState {
  topology: HostDisplayTopology | null;
  thumbnailPayloads: Record<string, DisplayCapturePayload>;
  thumbnailImagesRef: React.RefObject<Map<string, HTMLImageElement>>;
  loading: boolean;
  refreshTopology: () => Promise<void>;
  refreshThumbnails: () => Promise<void>;
}

const TOPOLOGY_POLL_MS = 10_000;
const THUMBNAIL_POLL_MS = 2_400;

// [本机显示器与实时微缩屏 Hook] 自动感知热插拔多屏拓扑，并为老板桌像素微屏持续推送真实桌面缩略画面（Paperclip 纯 Web 插件模式下自动跳过）
export function useHostDisplays(pauseThumbnails = false, disabled = false): HostDisplaysHookState {
  const [topology, setTopology] = useState<HostDisplayTopology | null>(null);
  const [thumbnailPayloads, setThumbnailPayloads] = useState<Record<string, DisplayCapturePayload>>({});
  const [loading, setLoading] = useState<boolean>(!disabled);

  const thumbnailImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const inFlightThumbRef = useRef<boolean>(false);

  const refreshTopology = useCallback(async () => {
    try {
      const next = await fetchHostDisplays();
      setTopology(next);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshThumbnails = useCallback(async () => {
    if (inFlightThumbRef.current || document.hidden) return;
    inFlightThumbRef.current = true;
    try {
      const frames = await captureAllHostDisplays(160, 60);
      if (frames.length === 0) return;

      const nextMap: Record<string, DisplayCapturePayload> = {};
      for (const frame of frames) {
        nextMap[frame.displayId] = frame;
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          thumbnailImagesRef.current.set(frame.displayId, img);
        };
        img.src = frame.dataUrl;
      }
      setThumbnailPayloads(nextMap);
    } catch {
      // 忽略单次抓屏瞬态失败，保留上一帧有效缩略画面
    } finally {
      inFlightThumbRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (disabled) {
      setLoading(false);
      return;
    }
    void refreshTopology();
    const topoTimer = window.setInterval(() => {
      if (!document.hidden) {
        void refreshTopology();
      }
    }, TOPOLOGY_POLL_MS);
    return () => window.clearInterval(topoTimer);
  }, [disabled, refreshTopology]);

  useEffect(() => {
    if (disabled || pauseThumbnails) return;
    void refreshThumbnails();
    const thumbTimer = window.setInterval(() => {
      void refreshThumbnails();
    }, THUMBNAIL_POLL_MS);
    return () => window.clearInterval(thumbTimer);
  }, [disabled, pauseThumbnails, refreshThumbnails]);

  return {
    topology,
    thumbnailPayloads,
    thumbnailImagesRef,
    loading,
    refreshTopology,
    refreshThumbnails,
  };
}
