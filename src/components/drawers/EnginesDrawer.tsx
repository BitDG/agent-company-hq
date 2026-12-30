import { useState } from 'react';
import { AI_BRAND_REGISTRY, FAMOUS_AI_BRAND_ORDER, resolveModelAiBrand } from '../../engine/aiBrandIcons';
import type { CompanySnapshot, EngineId } from '../../types/hq';
import { AiBrandIcon } from '../AiBrandIcon';

interface EnginesDrawerProps {
  snapshot: CompanySnapshot;
}

const ENGINE_BADGE_STYLE: Record<EngineId, { short: string; cls: string }> = {
  codex: { short: 'Codex', cls: 'bg-kairo-codex-soft text-kairo-codex' },
  antigravity: { short: '反重力', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  claude: { short: 'Claude Code', cls: 'bg-kairo-claude-soft text-kairo-claude' },
  cursor: { short: 'Cursor', cls: 'bg-kairo-slate-soft text-kairo-slate' },
  opencode: { short: 'OpenCode', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  paperclip: { short: 'Paperclip', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  custom_push: { short: 'HTTP Push', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  json_feed: { short: 'JSON Feed', cls: 'bg-kairo-gold/35 text-kairo-ink' },
  http_pull: { short: 'HTTP Pull', cls: 'bg-kairo-paper-warm text-kairo-ink' },
  t3: { short: 'T3', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  'agent-os': { short: 'Agent OS', cls: 'bg-kairo-paper-warm text-kairo-ink' },
};

// [多引擎监控抽屉] 统一呈现 Codex / 反重力 / Claude Code / Cursor / 外部 Push·Feed·Pull 实时观测与健康指纹
export function EnginesDrawer({ snapshot }: EnginesDrawerProps) {
  const [filterEngine, setFilterEngine] = useState<'all' | EngineId>('all');

  const presentEngines = Array.from(new Set(snapshot.liveSessions.map((s) => s.engine)));
  const filtered = snapshot.liveSessions.filter((s) =>
    filterEngine === 'all' ? true : s.engine === filterEngine,
  );

  return (
    <div className="flex flex-col gap-3">
      {/* 多引擎自适应核心卡网格 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {snapshot.summary.engines.map((eng) => {
          const st = ENGINE_BADGE_STYLE[eng.engine];
          return (
            <div key={eng.engine} className="kairo-card p-3">
              <div className="flex items-center justify-between">
                <span className={`kairo-badge inline-flex items-center gap-1.5 ${st.cls}`}>
                  <AiBrandIcon engine={eng.engine} size={15} />
                  <span>{eng.label}</span>
                </span>
                <span
                  className={`text-[10px] font-bold ${
                    eng.available ? 'text-kairo-mint' : 'text-kairo-ink-soft'
                  }`}
                >
                  {eng.available ? '已接入在线' : '未检测到 / 已关闭'}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1 text-center">
                <div className="rounded border border-kairo-border/30 bg-kairo-cream p-1.5">
                  <div className="text-base font-black text-kairo-ink">{eng.active5m}</div>
                  <div className="text-[10px] text-kairo-ink-soft">实时运行</div>
                </div>
                <div className="rounded border border-kairo-border/30 bg-kairo-cream p-1.5">
                  <div className="text-base font-black text-kairo-ink">{eng.active24h}</div>
                  <div className="text-[10px] text-kairo-ink-soft">24h 会话</div>
                </div>
                <div className="rounded border border-kairo-border/30 bg-kairo-cream p-1.5">
                  <div className="text-base font-black text-kairo-ink">{eng.totalSessions}</div>
                  <div className="text-[10px] text-kairo-ink-soft">历史累计</div>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-kairo-ink-soft">
                Skill {eng.skillCount} · MCP {eng.mcpCount} · {eng.note}
              </div>
            </div>
          );
        })}
      </div>

      {/* 老板经营防偏航报表：24h / 7d 主线交付 vs 元工作占比 */}
      <div className="kairo-card p-3">
        <div className="text-xs font-black text-kairo-ink">经营专注度（防“元工作反客为主”）</div>
        <div className="mt-2 space-y-2">
          {[snapshot.summary.focus24h, snapshot.summary.focus7d].map((fb) => (
            <div key={fb.windowLabel}>
              <div className="flex justify-between text-[11px] font-bold">
                <span>
                  {fb.windowLabel}：P0 交付 {fb.p0DeliverySessions} 条 ({fb.p0SharePct}%)
                </span>
                <span className="text-kairo-coral">
                  元工作 {fb.metaWorkSessions} 条 ({fb.metaSharePct}%)
                </span>
              </div>
              <div className="mt-1 flex h-3 w-full overflow-hidden rounded border border-kairo-border bg-kairo-cream">
                <div className="h-full bg-kairo-mint" style={{ width: `${fb.p0SharePct}%` }} />
                <div className="h-full bg-kairo-coral" style={{ width: `${fb.metaSharePct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 近期多引擎活体工单表 */}
      <div className="kairo-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-black text-kairo-ink">多引擎近期工单（{filtered.length}）</span>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setFilterEngine('all')}
              className={`kairo-btn !px-2 !py-0.5 !text-[10px] ${
                filterEngine === 'all' ? 'kairo-btn-active' : ''
              }`}
            >
              全部
            </button>
            {presentEngines.map((eng) => (
              <button
                key={eng}
                type="button"
                onClick={() => setFilterEngine(eng)}
                className={`kairo-btn !px-2 !py-0.5 !text-[10px] ${
                  filterEngine === eng ? 'kairo-btn-active' : ''
                }`}
              >
                <AiBrandIcon engine={eng} size={13} />
                <span>{ENGINE_BADGE_STYLE[eng].short}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2 space-y-1.5">
          {filtered.length === 0 ? (
            <p className="py-4 text-center text-xs text-kairo-ink-soft">暂无近期会话，可在「接入配置」中启用引擎或推送心跳。</p>
          ) : (
            filtered.slice(0, 25).map((s) => {
              const st = ENGINE_BADGE_STYLE[s.engine];
              return (
                <div
                  key={s.id}
                  className="rounded-md border border-kairo-border/35 bg-kairo-cream px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className={`kairo-badge !py-0 !text-[10px] ${st.cls}`}>
                        <AiBrandIcon engine={s.engine} size={13} />
                        <span>{st.short}</span>
                      </span>
                      <span className="font-bold text-kairo-ink">{s.projectSlug}</span>
                      {(() => {
                        const modelBrand = resolveModelAiBrand(s.model);
                        return (
                          <span className="inline-flex items-center gap-1 text-[10px] text-kairo-ink-soft">
                            {modelBrand && <AiBrandIcon brandId={modelBrand} size={13} />}
                            <span>{s.model}</span>
                          </span>
                        );
                      })()}
                    </div>
                    <span className="text-[10px] font-bold text-kairo-ink-soft">
                      {s.minutesAgo < 60
                        ? `${Math.round(s.minutesAgo)}m 前`
                        : `${Math.round(s.minutesAgo / 60)}h 前`}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-kairo-ink">{s.title}</div>
                  <div className="mt-0.5 flex items-center justify-between text-[10px] text-kairo-ink-soft">
                    <span>
                      证据：{s.evidenceKind} · 归属：{s.mappedAgentId ?? '独立未归属'}
                    </span>
                    <span>
                      {s.spawnedChildren > 0 ? `子派单 ${s.spawnedChildren} · ` : ''}
                      {(s.tokensUsed / 1000).toFixed(0)}K tok
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 内置知名 AI 品牌图标墙：画布头顶微标与外部接入均可自动识别呈现 */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-black text-kairo-ink">
            内置知名 AI 品牌图标库（{FAMOUS_AI_BRAND_ORDER.length} 款）
          </span>
          <span className="text-[10px] font-semibold text-kairo-ink-soft">
            画布工位微标与外部接入自动按引擎/模型识别
          </span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {FAMOUS_AI_BRAND_ORDER.map((brandId) => {
            const meta = AI_BRAND_REGISTRY[brandId];
            return (
              <div
                key={brandId}
                title={`${meta.name} · ${meta.vendor}`}
                className="flex flex-col items-center gap-1 rounded-md border border-kairo-border/35 bg-kairo-cream px-1.5 py-1.5 text-center"
              >
                <AiBrandIcon brandId={brandId} size={22} />
                <span className="w-full truncate text-[9.5px] font-bold text-kairo-ink">
                  {meta.shortName}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 数据源健康指纹 */}
      <div className="kairo-card p-3">
        <div className="text-xs font-black text-kairo-ink">采集源与接入接口健康检查</div>
        <div className="mt-1.5 space-y-1 text-[11px]">
          {snapshot.dataHealth.map((dh) => (
            <div key={dh.sourceId} className="flex items-center justify-between gap-2">
              <span className="font-bold text-kairo-ink">
                <span className={dh.ok ? 'text-kairo-mint' : 'text-kairo-ink-soft'}>
                  {dh.ok ? '●' : '○'}
                </span>{' '}
                {dh.label}
              </span>
              <span className="truncate text-kairo-ink-soft">
                {dh.recordCount} 项 · {dh.note}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
