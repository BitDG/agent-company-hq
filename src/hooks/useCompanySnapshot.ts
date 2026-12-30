import { useCallback, useEffect, useState } from 'react';
import type { CompanySnapshot, DocumentPayload, DrawerTabId, PaperclipCompanyOption } from '../types/hq';
import {
  fetchDesktopDocument,
  fetchDesktopSnapshot,
  isTauriDesktop,
  subscribeDesktopSnapshot,
} from '../utils/desktopBridge';
import { fetchPaperclipSnapshot, getPaperclipEmbedParams } from '../utils/paperclipClient';

export interface CompanyHqState {
  snapshot: CompanySnapshot | null;
  loading: boolean;
  error: string | null;
  sseConnected: boolean;
  isDesktop: boolean;
  isPaperclipEmbed: boolean;
  isPaperclipWidgetCompact: boolean;
  paperclipCompanies: PaperclipCompanyOption[];
  selectedPaperclipCompanyId: string;
  selectPaperclipCompany: (companyId: string) => void;
  drawerOpen: boolean;
  activeTab: DrawerTabId;
  selectedAgentId: string;
  activeDoc: DocumentPayload | null;
  docLoading: boolean;
  refresh: (force?: boolean) => Promise<void>;
  selectAgent: (agentId: string) => void;
  openTab: (tab: DrawerTabId) => void;
  closeDrawer: () => void;
  openDocument: (docId: string) => Promise<void>;
  closeDocument: () => void;
}

// [状态 Hook] 三通道管理只读快照：Tauri Rust IPC / 本地 Web HTTP+SSE / Paperclip 插件同源只读轮询
export function useCompanySnapshot(): CompanyHqState {
  const isDesktop = isTauriDesktop();
  const embedParams = getPaperclipEmbedParams();
  const isPaperclipEmbed = !isDesktop && embedParams.enabled;

  const [snapshot, setSnapshot] = useState<CompanySnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [paperclipCompanies, setPaperclipCompanies] = useState<PaperclipCompanyOption[]>([]);
  const [selectedPaperclipCompanyId, setSelectedPaperclipCompanyId] = useState<string>(
    embedParams.initialCompany,
  );

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<DrawerTabId>('employee');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('chief-orchestrator');

  const [activeDoc, setActiveDoc] = useState<DocumentPayload | null>(null);
  const [docLoading, setDocLoading] = useState<boolean>(false);

  const refresh = useCallback(
    async (force = false) => {
      try {
        if (isPaperclipEmbed) {
          const bundle = await fetchPaperclipSnapshot(selectedPaperclipCompanyId);
          setSnapshot(bundle.snapshot);
          setPaperclipCompanies(bundle.companies);
          if (bundle.selectedCompanyId && bundle.selectedCompanyId !== selectedPaperclipCompanyId) {
            setSelectedPaperclipCompanyId(bundle.selectedCompanyId);
          }
          setSseConnected(true);
          setError(null);
          return;
        }
        if (isDesktop) {
          const data = await fetchDesktopSnapshot(force);
          setSnapshot(data);
          setError(null);
          return;
        }
        const url = force ? '/api/snapshot?force=1' : '/api/snapshot';
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) {
          throw new Error(`接口响应异常 (${resp.status})`);
        }
        const data = (await resp.json()) as CompanySnapshot;
        setSnapshot(data);
        setError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : '无法连接本地采集服务';
        setError(message);
        if (isPaperclipEmbed) setSseConnected(false);
      } finally {
        setLoading(false);
      }
    },
    [isDesktop, isPaperclipEmbed, selectedPaperclipCompanyId],
  );

  useEffect(() => {
    if (isPaperclipEmbed) {
      void refresh(false);
      const timer = window.setInterval(() => {
        void refresh(false);
      }, 4000);
      return () => {
        window.clearInterval(timer);
      };
    }

    if (isDesktop) {
      let unlisten: (() => void) | null = null;
      let cancelled = false;

      void refresh(false);
      void subscribeDesktopSnapshot((nextSnap) => {
        if (cancelled) return;
        setSnapshot(nextSnap);
        setError(null);
        setLoading(false);
        setSseConnected(true);
      })
        .then((fn) => {
          if (cancelled) {
            fn();
          } else {
            unlisten = fn;
            setSseConnected(true);
          }
        })
        .catch(() => {
          if (!cancelled) setSseConnected(false);
        });

      return () => {
        cancelled = true;
        unlisten?.();
      };
    }

    // Web 模式：100% 保留原有 HTTP + SSE 与 15s 兜底刷新逻辑
    let es: EventSource | null = null;
    let sseDelayTimer = 0;

    void refresh(false).then(() => {
      sseDelayTimer = window.setTimeout(() => {
        try {
          es = new EventSource('/api/events');
          es.onopen = () => setSseConnected(true);
          es.addEventListener('snapshot', (ev) => {
            try {
              const parsed = JSON.parse((ev as MessageEvent<string>).data) as CompanySnapshot;
              setSnapshot(parsed);
              setError(null);
              setLoading(false);
            } catch {
              // 忽略单帧解析异常
            }
          });
          es.onerror = () => {
            setSseConnected(false);
          };
        } catch {
          setSseConnected(false);
        }
      }, 1800);
    });

    const fallbackTimer = window.setInterval(() => {
      void refresh(false);
    }, 15000);

    return () => {
      window.clearTimeout(sseDelayTimer);
      es?.close();
      window.clearInterval(fallbackTimer);
    };
  }, [isDesktop, refresh]);

  const selectAgent = useCallback((agentId: string) => {
    setSelectedAgentId(agentId);
    setActiveTab('employee');
    setDrawerOpen(true);
  }, []);

  const openTab = useCallback((tab: DrawerTabId) => {
    setActiveTab(tab);
    setDrawerOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const openDocument = useCallback(
    async (docId: string) => {
      setDocLoading(true);
      try {
        if (isDesktop) {
          const payload = await fetchDesktopDocument(docId);
          setActiveDoc(payload);
          return;
        }
        const resp = await fetch(`/api/document?id=${encodeURIComponent(docId)}`, { cache: 'no-store' });
        if (!resp.ok) {
          throw new Error(`文档加载失败 (${resp.status})`);
        }
        const payload = (await resp.json()) as DocumentPayload;
        setActiveDoc(payload);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '文档读取失败';
        setActiveDoc({
          docId,
          title: '文档读取异常',
          pathDisplay: docId,
          sizeBytes: 0,
          content: msg,
        });
      } finally {
        setDocLoading(false);
      }
    },
    [isDesktop],
  );

  const closeDocument = useCallback(() => {
    setActiveDoc(null);
  }, []);

  const selectPaperclipCompany = useCallback((companyId: string) => {
    setSelectedPaperclipCompanyId(companyId);
  }, []);

  return {
    snapshot,
    loading,
    error,
    sseConnected,
    isDesktop,
    isPaperclipEmbed,
    isPaperclipWidgetCompact: isPaperclipEmbed && embedParams.widgetCompact,
    paperclipCompanies,
    selectedPaperclipCompanyId,
    selectPaperclipCompany,
    drawerOpen,
    activeTab,
    selectedAgentId,
    activeDoc,
    docLoading,
    refresh,
    selectAgent,
    openTab,
    closeDrawer,
    openDocument,
    closeDocument,
  };
}
