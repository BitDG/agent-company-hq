import type { CompanySnapshot } from '../../types/hq';

interface BossDecisionDrawerProps {
  snapshot: CompanySnapshot;
  onOpenDocument: (docId: string) => void;
  onCopyDecisionBrief: () => void;
}

// [空置老板位待决策台弹窗] 聚合提案审批箱、12KB预算收件箱、冻结红线触碰、精力偏航诊断与双轨复盘拍板
export function BossDecisionDrawer({
  snapshot,
  onOpenDocument,
  onCopyDecisionBrief,
}: BossDecisionDrawerProps) {
  const { bossDecisions: desk, summary } = snapshot;

  return (
    <div className="flex flex-col gap-3">
      {/* 顶部老板席概览横幅 */}
      <div className="kairo-card flex items-center justify-between gap-3 bg-kairo-paper-warm/70 p-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="kairo-badge bg-kairo-gold text-kairo-ink">空置老板席 · 专供决策者</span>
            <span
              className={`kairo-badge ${
                desk.pendingCount > 0 ? 'bg-kairo-coral-soft text-kairo-coral' : 'bg-kairo-mint-soft text-kairo-mint'
              }`}
            >
              {desk.pendingCount > 0 ? `待关注/拍板 ${desk.pendingCount} 项` : '今日零阻断'}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-kairo-ink">{desk.focusDiagnosis}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button
            type="button"
            className="kairo-btn kairo-btn-active !px-2.5 !py-1 !text-[11px]"
            onClick={onCopyDecisionBrief}
          >
            复制决策简报上下文
          </button>
          <div className="flex gap-1">
            <button
              type="button"
              className="kairo-btn flex-1 justify-center !px-2 !py-1 !text-[11px]"
              onClick={() => onOpenDocument('doc:policy')}
            >
              总控宪章
            </button>
            <button
              type="button"
              className="kairo-btn flex-1 justify-center !px-2 !py-1 !text-[11px]"
              onClick={() => onOpenDocument('doc:freeze')}
            >
              冻结清单
            </button>
          </div>
        </div>
      </div>

      {/* 1. 游戏团队经验提案箱 (lessons-inbox/*.md) */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-kairo-ink">1. 游戏研发团队经验提案箱 (lessons-inbox)</span>
          <span className="text-[10px] font-bold text-kairo-ink-soft">
            待拍板 {desk.proposals.filter((p) => p.approvalState === 'pending').length} / 共 {desk.proposals.length}
          </span>
        </div>
        <div className="mt-2 space-y-1.5">
          {desk.proposals.length === 0 ? (
            <p className="text-xs text-kairo-ink-soft">提案箱当前为空。</p>
          ) : (
            desk.proposals.map((prop) => (
              <button
                key={prop.id}
                type="button"
                onClick={() => prop.docId && onOpenDocument(prop.docId)}
                className="block w-full rounded-md border border-kairo-border/40 bg-kairo-cream px-2.5 py-2 text-left transition hover:bg-kairo-paper-warm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`kairo-badge !py-0 !text-[10px] ${
                      prop.approvalState === 'pending'
                        ? 'bg-kairo-coral-soft text-kairo-coral'
                        : 'bg-kairo-mint-soft text-kairo-mint'
                    }`}
                  >
                    {prop.approvalState === 'pending' ? '待老板拍板' : '已批准合入'}
                  </span>
                  <span className="text-[10px] font-semibold text-kairo-ink-soft">
                    {prop.dateLabel} · {prop.proposalCount} 条提案
                  </span>
                </div>
                <div className="mt-1 text-xs font-bold text-kairo-ink">{prop.title}</div>
                <div className="mt-0.5 truncate text-[10.5px] text-kairo-ink-soft">{prop.approvalNote}</div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* 2. Agent OS 收件箱与 12KB 文档预算告警 */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-kairo-ink">2. Agent OS 收件箱 & 12KB 文档预算门禁</span>
          <span className="text-[10px] font-bold text-kairo-ink-soft">
            {desk.inboxAndBudgets.length === 0 ? '全部绿灯' : `${desk.inboxAndBudgets.length} 项提醒`}
          </span>
        </div>
        {desk.inboxAndBudgets.length === 0 ? (
          <p className="mt-1.5 text-xs text-kairo-mint font-semibold">
            ✓ `_agent-os/inbox/` 无积压提案，全部全局路由与 6 份 Agent `lessons.md` 均在安全体积预算内。
          </p>
        ) : (
          <div className="mt-2 space-y-1.5">
            {desk.inboxAndBudgets.map((al) => (
              <div
                key={al.id}
                className="flex items-center justify-between gap-2 rounded-md border border-kairo-border/40 bg-kairo-cream px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`kairo-badge !py-0 !text-[10px] ${
                        al.severity === 'high'
                          ? 'bg-kairo-coral-soft text-kairo-coral'
                          : 'bg-kairo-gold/40 text-kairo-ink'
                      }`}
                    >
                      {al.kind === 'paperclip_approval'
                        ? 'Paperclip 待审'
                        : al.kind === 'paperclip_blocked'
                          ? 'Paperclip 阻塞'
                          : al.severity === 'high'
                            ? '需处理'
                            : '预警'}
                    </span>
                    <span className="truncate font-bold text-kairo-ink">{al.title}</span>
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-kairo-ink-soft">{al.detail}</div>
                </div>
                {al.externalUrl ? (
                  <a
                    href={al.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="kairo-btn shrink-0 !px-2 !py-0.5 !text-[10px] no-underline"
                    title="返回 Paperclip 原页面处理（OPC 严格只读不代审批）"
                  >
                    去 Paperclip ↗
                  </a>
                ) : (
                  al.docId && (
                    <button
                      type="button"
                      className="kairo-btn shrink-0 !px-2 !py-0.5 !text-[10px]"
                      onClick={() => onOpenDocument(al.docId!)}
                    >
                      审阅
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. 冻结红线与未登记新坑监测 */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-kairo-ink">3. 冻结红线 & 新坑拦截监测（近 7 天）</span>
          <span className="text-[10px] font-bold text-kairo-ink-soft">冻结库 {desk.freezeAlerts.length} 个</span>
        </div>

        {desk.unregisteredProjects7d.length > 0 && (
          <div className="mt-2 rounded-md border border-kairo-coral/50 bg-kairo-coral-soft px-2.5 py-1.5 text-[11px] text-kairo-coral">
            <strong>未登记新目录活跃提醒：</strong>
            {desk.unregisteredProjects7d.join('、')}（未在 FREEZE_REGISTRY 登记，确认是否已破例授权或需止损）
          </div>
        )}

        <div className="mt-2 space-y-1">
          {desk.freezeAlerts.filter((f) => f.needsOverride).length === 0 ? (
            <p className="text-xs font-semibold text-kairo-mint">
              ✓ 近 7 天零会话违规触碰 10 个 2027 物理冻结项目。
            </p>
          ) : (
            desk.freezeAlerts
              .filter((f) => f.needsOverride)
              .map((fa) => (
                <div
                  key={fa.slug}
                  className="flex items-center justify-between rounded border border-kairo-coral/40 bg-kairo-coral-soft/60 px-2.5 py-1.5 text-xs"
                >
                  <div>
                    <span className="font-black text-kairo-coral">{fa.slug}</span>
                    <span className="ml-2 text-[10.5px] text-kairo-ink">
                      近 7 天触碰 {fa.touchedSessions7d} 次 · 需确认破例或止损
                    </span>
                  </div>
                  {fa.specDocId && (
                    <button
                      type="button"
                      className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                      onClick={() => onOpenDocument(fa.specDocId!)}
                    >
                      查看
                    </button>
                  )}
                </div>
              ))
          )}
        </div>
      </div>

      {/* 4. 精力偏航监控（P0 主线 vs 元工作） + 5. 双轨复盘与重点 P0 事项 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="kairo-card p-3">
          <div className="text-xs font-black text-kairo-ink">4. 精力偏航诊断</div>
          <div className="mt-2 space-y-2">
            {[summary.focus24h, summary.focus7d].map((fb) => (
              <div key={fb.windowLabel}>
                <div className="flex justify-between text-[10.5px] font-bold">
                  <span className="text-kairo-mint">
                    {fb.windowLabel} P0交付 {fb.p0SharePct}%
                  </span>
                  <span className="text-kairo-coral">元工作 {fb.metaSharePct}%</span>
                </div>
                <div className="mt-1 flex h-2.5 w-full overflow-hidden rounded border border-kairo-border bg-kairo-cream">
                  <div className="h-full bg-kairo-mint" style={{ width: `${fb.p0SharePct}%` }} />
                  <div className="h-full bg-kairo-coral" style={{ width: `${fb.metaSharePct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="kairo-card p-3">
          <div className="text-xs font-black text-kairo-ink">5. 双轨每日复盘状态</div>
          <div className="mt-2 space-y-1.5">
            {desk.retroDigests.map((rd) => (
              <button
                key={rd.domain}
                type="button"
                disabled={!rd.docId}
                onClick={() => rd.docId && onOpenDocument(rd.docId)}
                className="block w-full rounded border border-kairo-border/35 bg-kairo-cream px-2 py-1.5 text-left text-[11px] hover:bg-kairo-paper-warm disabled:opacity-80"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-kairo-ink">{rd.scheduleLabel}</span>
                  <span
                    className={`kairo-badge !py-0 !text-[9.5px] ${
                      rd.status === 'fresh'
                        ? 'bg-kairo-mint-soft text-kairo-mint'
                        : 'bg-kairo-gold/40 text-kairo-ink'
                    }`}
                  >
                    {rd.latestDate}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[10px] text-kairo-ink-soft">{rd.summary}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 活跃 P0 主线项目拍板清单 */}
      <div className="kairo-card p-3">
        <div className="text-xs font-black text-kairo-ink">活跃 P0 主线项目进度与拍板焦点</div>
        <div className="mt-2 space-y-1.5">
          {desk.p0FocusItems.map((item) => (
            <div
              key={item.slug}
              className="flex items-center justify-between gap-2 rounded border border-kairo-border/35 bg-kairo-cream px-2.5 py-1.5 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-black text-kairo-ink">{item.slug}</span>
                  <span className="kairo-badge !py-0 !text-[9.5px] bg-kairo-codex-soft text-kairo-codex">
                    {item.priority}
                  </span>
                  {item.sessions24h > 0 && (
                    <span className="text-[10px] font-bold text-kairo-mint">24h: {item.sessions24h} 会话</span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[10.5px] text-kairo-ink-soft">{item.focus}</div>
              </div>
              {item.specDocId && (
                <button
                  type="button"
                  className="kairo-btn shrink-0 !px-2 !py-0.5 !text-[10px]"
                  onClick={() => onOpenDocument(item.specDocId!)}
                >
                  规范
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
