import { useEffect, useState } from 'react';
import type { DocumentPayload } from '../types/hq';
import { MarkdownRenderer } from './MarkdownRenderer';

interface DocViewerModalProps {
  doc: DocumentPayload | null;
  loading: boolean;
  onClose: () => void;
}

// [白名单规范阅读弹窗] 支持完整 Markdown / JSON 富文本排版渲染与原文切换
export function DocViewerModal({ doc, loading, onClose }: DocViewerModalProps) {
  const [rawMode, setRawMode] = useState<boolean>(false);

  useEffect(() => {
    setRawMode(false);
  }, [doc?.docId]);

  if (!doc && !loading) return null;

  const isJsonDoc = Boolean(doc?.pathDisplay.toLowerCase().endsWith('.json'));

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-kairo-ink/45 p-4 pt-10 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="kairo-panel flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b-2 border-kairo-border bg-kairo-paper-warm px-4 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-sm font-black text-kairo-ink">
              {loading ? '正在加载白名单文档…' : doc?.title}
            </div>
            {doc && (
              <div className="truncate font-mono text-[10px] text-kairo-ink-soft">
                {doc.pathDisplay} · {(doc.sizeBytes / 1024).toFixed(1)} KB
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {doc && !loading && (
              <button
                type="button"
                onClick={() => setRawMode((v) => !v)}
                className={`kairo-btn !px-2.5 !py-1 !text-[11px] ${rawMode ? 'kairo-btn-active' : ''}`}
              >
                {rawMode ? '渲染视图' : '查看原文'}
              </button>
            )}
            <button type="button" onClick={onClose} className="kairo-btn !px-3 !py-1">
              关闭
            </button>
          </div>
        </div>

        <div className="kairo-scroll flex-1 overflow-y-auto bg-kairo-cream p-5">
          {loading ? (
            <div className="py-10 text-center text-xs font-bold text-kairo-ink-soft">读取中…</div>
          ) : rawMode ? (
            <pre className="select-text whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-kairo-ink">
              {doc?.content}
            </pre>
          ) : (
            <MarkdownRenderer content={doc?.content ?? ''} isJson={isJsonDoc} />
          )}
        </div>
      </div>
    </div>
  );
}
