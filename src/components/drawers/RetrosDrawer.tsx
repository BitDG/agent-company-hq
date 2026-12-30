import type { CompanySnapshot } from '../../types/hq';

interface RetrosDrawerProps {
  snapshot: CompanySnapshot;
  onOpenDocument: (docId: string) => void;
}

const DOMAIN_TAG: Record<'agent_os' | 'game_studio' | 'codex_memory', { label: string; cls: string }> = {
  agent_os: { label: '22:00 非游戏复盘', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  game_studio: { label: '22:30 游戏团队复盘', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  codex_memory: { label: 'Codex 长期记忆', cls: 'bg-kairo-codex-soft text-kairo-codex' },
};

// [公司复盘与编年史抽屉] 展示双轨每日复盘、各专职 Agent 12KB 经验书架、以及 Git 经验沉淀编年史
export function RetrosDrawer({ snapshot, onOpenDocument }: RetrosDrawerProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* 1. 复盘日志与记忆总表 */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-kairo-ink">每日复盘书架与记忆库</span>
          <button
            type="button"
            className="kairo-btn !px-2 !py-0.5 !text-[10px]"
            onClick={() => onOpenDocument('doc:curator')}
          >
            查看复盘官 SOP
          </button>
        </div>

        <div className="mt-2 space-y-1.5">
          {snapshot.retroLogs.length === 0 ? (
            <p className="text-xs text-kairo-ink-soft">
              暂无已落盘复盘日报（每日 22:00 / 22:30 自动生成）。
            </p>
          ) : (
            snapshot.retroLogs.map((log) => {
              const tag = DOMAIN_TAG[log.domain];
              return (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => onOpenDocument(log.docId)}
                  className="block w-full rounded-md border border-kairo-border/40 bg-kairo-cream px-2.5 py-2 text-left transition hover:bg-kairo-paper-warm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`kairo-badge !py-0 !text-[10px] ${tag.cls}`}>{tag.label}</span>
                    <span className="text-[10px] font-semibold text-kairo-ink-soft">
                      {log.dateLabel} · {(log.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-bold text-kairo-ink">{log.title}</div>
                  <div className="mt-0.5 truncate text-[11px] text-kairo-ink-soft">{log.summary}</div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 2. 各专职 Agent 经验库容量看板 */}
      <div className="kairo-card p-3">
        <div className="text-xs font-black text-kairo-ink">文档与经验书架容量门禁（防上下文截断）</div>
        <div className="mt-2 space-y-2">
          {snapshot.docBudgets.map((item) => {
            const pct = Math.min(100, Math.round((item.bytesActual / Math.max(1, item.bytesLimit)) * 100));
            return (
              <div key={item.category} className="text-xs">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={!item.docId}
                    onClick={() => item.docId && onOpenDocument(item.docId)}
                    className="font-bold text-kairo-ink hover:underline disabled:no-underline"
                  >
                    {item.label}
                  </button>
                  <span className={item.passed ? 'text-kairo-mint font-bold' : 'text-kairo-coral font-bold'}>
                    {(item.bytesActual / 1024).toFixed(1)} / {(item.bytesLimit / 1024).toFixed(0)} KB
                  </span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded border border-kairo-border/60 bg-kairo-cream">
                  <div
                    className={`h-full ${item.passed ? 'bg-kairo-mint' : 'bg-kairo-coral'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. 公司演进编年史 (Git Commits) */}
      <div className="kairo-card p-3">
        <div className="text-xs font-black text-kairo-ink">公司规则与经验演进编年史 (Git)</div>
        <div className="mt-2 space-y-1.5">
          {snapshot.gitHistory.length === 0 ? (
            <p className="text-xs text-kairo-ink-soft">暂无 Git 演进记录。</p>
          ) : (
            snapshot.gitHistory.map((c) => (
              <div
                key={`${c.repo}:${c.sha}`}
                className="flex items-start gap-2 rounded border border-kairo-border/30 bg-kairo-cream px-2 py-1.5 text-[11px]"
              >
                <span className="shrink-0 rounded bg-kairo-paper-warm px-1.5 py-0.5 font-mono text-[10px] font-bold text-kairo-ink">
                  {c.sha}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-kairo-ink">{c.subject}</div>
                  <div className="text-[10px] text-kairo-ink-soft">
                    {c.repo} · {c.date}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
