import { useEffect, useState } from 'react';
import { resolveModelAiBrand, resolvePrimaryAiBrand } from '../../engine/aiBrandIcons';
import {
  MOOD_VISUALS,
  deriveBaseMood,
  resolveEvidenceConfidence,
  resolveSafeSpriteId,
} from '../../engine/officeLayout';
import { resolveAssetUrl } from '../../utils/assetUrl';
import type { AgentEmployee, EngineId, EngineSessionItem, GameStudioModuleItem } from '../../types/hq';
import { AiBrandIcon } from '../AiBrandIcon';

const SESSION_ENGINE_LABEL: Record<EngineId, { label: string; cls: string }> = {
  codex: { label: 'Codex', cls: 'bg-kairo-codex-soft text-kairo-codex' },
  antigravity: { label: '反重力', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  claude: { label: 'Claude', cls: 'bg-kairo-claude-soft text-kairo-claude' },
  cursor: { label: 'Cursor', cls: 'bg-kairo-slate-soft text-kairo-slate' },
  opencode: { label: 'OpenCode', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  paperclip: { label: 'Paperclip', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  custom_push: { label: 'Push', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  json_feed: { label: 'Feed', cls: 'bg-kairo-gold/35 text-kairo-ink' },
  http_pull: { label: 'Pull', cls: 'bg-kairo-paper-warm text-kairo-ink' },
  t3: { label: 'T3', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  'agent-os': { label: 'OS', cls: 'bg-kairo-paper-warm text-kairo-ink' },
};

interface EmployeeDrawerProps {
  agents: AgentEmployee[];
  selectedAgentId: string;
  sessions: EngineSessionItem[];
  gameStudioModules: GameStudioModuleItem[];
  onSelectAgent: (agentId: string) => void;
  onOpenDocument: (docId: string) => void;
  onCopyContract: (agent: AgentEmployee) => void;
}

// [员工档案弹窗内容] 展示坐姿敲代码/走动/喝咖啡/打盹真实多帧切换、12KB 预算、游戏室 3 模块与归属会话
export function EmployeeDrawer({
  agents,
  selectedAgentId,
  sessions,
  gameStudioModules,
  onSelectAgent,
  onOpenDocument,
  onCopyContract,
}: EmployeeDrawerProps) {
  const [animTick, setAnimTick] = useState<number>(0);
  const [previewMode, setPreviewMode] = useState<'live' | 'working' | 'coffee' | 'slacking'>('live');

  useEffect(() => {
    const id = window.setInterval(() => setAnimTick((n) => n + 1), 260);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setPreviewMode('live');
  }, [selectedAgentId]);

  const agent = agents.find((a) => a.id === selectedAgentId) ?? agents[0];
  if (!agent) return null;

  const liveMood = deriveBaseMood(agent.id, agent.workState, agent.evidenceAt, true);
  const activeMood = previewMode === 'live' ? liveMood : previewMode;
  const moodInfo = MOOD_VISUALS[liveMood];
  const confidence = resolveEvidenceConfidence(agent);
  const budgetPct = Math.min(100, Math.round((agent.lessonsBytes / Math.max(1, agent.lessonsLimitBytes)) * 100));
  const ownedSessions = sessions.filter((s) => s.mappedAgentId === agent.id).slice(0, 8);
  const latestModel = ownedSessions[0]?.model ?? null;
  const activeBrand = agent.activeEngine
    ? resolvePrimaryAiBrand(agent.activeEngine, latestModel, agent.name)
    : null;
  const latestModelBrand = resolveModelAiBrand(latestModel);

  const mainHallAgents = agents.filter((a) => a.room === 'main_hall');
  const gameRoomAgents = agents.filter((a) => a.room === 'game_studio');

  // 仅真正执行态（working/dispatching）展示坐姿敲键盘帧 (_typing)；刚结束收尾态退回站姿/微憩帧
  const portraitSuffix =
    activeMood === 'working' || activeMood === 'dispatching'
      ? '_typing'
      : activeMood === 'reviewing'
        ? ''
        : activeMood === 'alert'
          ? animTick % 2 === 0
            ? '_work'
            : ''
          : animTick % 5 === 4
            ? ''
            : '_slack';

  const portraitMotion =
    activeMood === 'working' || activeMood === 'dispatching'
      ? animTick % 2 === 0
        ? '-translate-y-0.5 scale-x-[1.02]'
        : 'translate-y-0'
      : activeMood === 'slacking'
        ? animTick % 2 === 0
          ? 'translate-y-0.5 scale-y-95'
          : 'translate-y-0'
        : '';

  const safeSprite = resolveSafeSpriteId(agent.id, agent.spriteId);
  const portraitSrc = resolveAssetUrl(`assets/kairo/slices/${safeSprite}${portraitSuffix}.png`);

  return (
    <div className="flex flex-col gap-3">
      {/* 分房间员工速切栏（按实际编制的房间人数动态渲染） */}
      <div className="space-y-1.5">
        {mainHallAgents.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[10px] font-black text-kairo-ink-soft">
              总部大厅({mainHallAgents.length})：
            </span>
            {mainHallAgents.map((item) => {
              const m = deriveBaseMood(item.id, item.workState, item.evidenceAt, true);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectAgent(item.id)}
                  className={`kairo-btn !px-1.5 !py-0.5 !text-[10.5px] ${
                    item.id === agent.id ? 'kairo-btn-active' : ''
                  }`}
                >
                  <span>{MOOD_VISUALS[m].shortIcon}</span>
                  <span>{item.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {gameRoomAgents.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[10px] font-black text-kairo-mint">
              独立工作室({gameRoomAgents.length})：
            </span>
            {gameRoomAgents.map((item) => {
              const m = deriveBaseMood(item.id, item.workState, item.evidenceAt, true);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectAgent(item.id)}
                  className={`kairo-btn !px-1.5 !py-0.5 !text-[10.5px] ${
                    item.id === agent.id ? 'kairo-btn-active' : ''
                  }`}
                >
                  <span>{MOOD_VISUALS[m].shortIcon}</span>
                  <span>{item.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 员工名片卡（动态坐姿敲键盘 / 咖啡 / 打盹预览） */}
      <div className="kairo-card flex items-start gap-3 p-3">
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex h-22 w-18 shrink-0 items-center justify-center rounded-md border-2 border-kairo-border bg-kairo-sky">
            <img
              src={portraitSrc}
              alt={agent.name}
              className={`pixel-canvas h-16 w-auto object-contain transition-transform duration-100 ${portraitMotion}`}
            />
          </div>
          <div className="flex gap-1">
            {(
              [
                ['live', '实况'],
                ['working', '敲码'],
                ['coffee', '咖啡'],
                ['slacking', '打盹'],
              ] as const
            ).map(([mode, lbl]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPreviewMode(mode)}
                className={`rounded border border-kairo-border px-1 py-0.5 text-[9px] font-bold ${
                  previewMode === mode ? 'bg-kairo-gold text-kairo-ink' : 'bg-kairo-cream text-kairo-ink-soft'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-base font-black text-kairo-ink">{agent.name}</h3>
            {activeBrand && (
              <span className="kairo-badge !py-0 !text-[10px] bg-kairo-cream text-kairo-ink">
                <AiBrandIcon brandId={activeBrand.id} size={14} />
                <span>{activeBrand.name}</span>
                {latestModelBrand && latestModelBrand !== activeBrand.id && (
                  <AiBrandIcon brandId={latestModelBrand} size={14} />
                )}
              </span>
            )}
            {agent.lineBadge && (
              <span className="kairo-badge !py-0 !text-[10px] bg-kairo-paper-warm text-kairo-ink">
                {agent.lineBadge}
              </span>
            )}
            <span className={`kairo-badge ${moodInfo.badgeCls}`}>
              {moodInfo.shortIcon} {moodInfo.label}
            </span>
            <span
              title={confidence.detail}
              className={`kairo-badge !py-0 !text-[10px] ${confidence.cls}`}
            >
              {confidence.label}
            </span>
          </div>
          <p className="mt-0.5 text-xs font-semibold text-kairo-ink-soft">{agent.roleTitle}</p>
          <p className="mt-1.5 text-[11px] text-kairo-ink">
            <strong>观测依据：</strong>
            {agent.evidenceNote}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {agent.externalUrl && (
              <a
                href={agent.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="kairo-btn kairo-btn-active !px-2.5 !py-1 !text-[11px] no-underline"
                title="返回 Paperclip 原生界面查看/操作（OPC 仅只读监测）"
              >
                在 Paperclip 中查看 ↗
              </a>
            )}
            {agent.profileDocId && (
              <button
                type="button"
                className="kairo-btn !px-2.5 !py-1 !text-[11px]"
                onClick={() => onOpenDocument(agent.profileDocId!)}
              >
                阅读职责规范 (MD)
              </button>
            )}
            {agent.lessonsDocId && (
              <button
                type="button"
                className="kairo-btn !px-2.5 !py-1 !text-[11px]"
                onClick={() => onOpenDocument(agent.lessonsDocId!)}
              >
                阅读经验/状态文档
              </button>
            )}
            <button
              type="button"
              className="kairo-btn kairo-btn-active !px-2.5 !py-1 !text-[11px]"
              onClick={() => onCopyContract(agent)}
            >
              复制派单契约
            </button>
          </div>
        </div>
      </div>

      {/* 游戏研发室专属：3 个按需/定时模块（不占常驻工位，此处可一键查阅） */}
      {agent.room === 'game_studio' && gameStudioModules.length > 0 && (
        <div className="kairo-card p-3">
          <div className="text-xs font-black text-kairo-mint">
            游戏研发室按需/定时模块（不占常驻工位 · GAME_STUDIO_TEAM）
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {gameStudioModules.map((mod) => (
              <button
                key={mod.id}
                type="button"
                disabled={!mod.docId}
                onClick={() => mod.docId && onOpenDocument(mod.docId)}
                className="rounded border border-kairo-border/40 bg-kairo-cream p-2 text-left transition hover:bg-kairo-paper-warm"
              >
                <div className="text-[11px] font-black text-kairo-ink">{mod.name}</div>
                <div className="mt-0.5 text-[9.5px] font-bold text-kairo-mint">{mod.triggerMode}</div>
                <div className="mt-0.5 line-clamp-2 text-[10px] text-kairo-ink-soft">{mod.summary}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 12KB 经验书架预算条 + 24h 活跃指标 */}
      <div className="grid grid-cols-2 gap-2">
        <div className="kairo-card p-2.5">
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span>经验/规范体积</span>
            <span className={budgetPct > 90 ? 'text-kairo-coral' : 'text-kairo-mint'}>
              {(agent.lessonsBytes / 1024).toFixed(1)} / 12 KB
            </span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded border border-kairo-border bg-kairo-cream">
            <div
              className={`h-full ${budgetPct > 90 ? 'bg-kairo-coral' : 'bg-kairo-mint'}`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <div className="mt-1 text-[10px] text-kairo-ink-soft">
            核心章节 {agent.lessonsHeadlineCount} · Codex `{agent.codexRole}`
          </div>
        </div>

        <div className="kairo-card p-2.5">
          <div className="text-[11px] font-bold text-kairo-ink-soft">近 24h 归属工单</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-black text-kairo-ink">{agent.sessions24h}</span>
            <span className="text-[11px] font-semibold text-kairo-ink-soft">
              ({(agent.tokens24h / 1_000_000).toFixed(1)}M tok)
            </span>
          </div>
          <div className="mt-1 truncate text-[10px] text-kairo-ink-soft">
            负责项目：{agent.managedProjects.join('、') || '全局调度'}
          </div>
        </div>
      </div>

      {/* 硬红线 */}
      {agent.checklist.hardRedlines.length > 0 && (
        <div className="kairo-card p-3">
          <div className="text-xs font-black text-kairo-coral">专职硬红线（只读核验）</div>
          <ul className="mt-1.5 space-y-1 text-xs text-kairo-ink">
            {agent.checklist.hardRedlines.map((line) => (
              <li key={line} className="leading-snug">
                • {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 最近归属工单 */}
      <div className="kairo-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-kairo-ink">近期归属任务（角色 / 目录真实映射）</span>
          <span className="text-[10px] text-kairo-ink-soft">不透传原文</span>
        </div>
        {ownedSessions.length === 0 ? (
          <p className="mt-2 text-xs text-kairo-ink-soft">近 7 天暂无直接归属该工位的会话记录。</p>
        ) : (
          <div className="mt-2 space-y-1.5">
            {ownedSessions.map((s) => (
              <div
                key={s.id}
                className="rounded-md border border-kairo-border/40 bg-kairo-cream px-2.5 py-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`kairo-badge !py-0 !text-[10px] ${SESSION_ENGINE_LABEL[s.engine].cls}`}>
                    <AiBrandIcon engine={s.engine} size={13} />
                    <span>{SESSION_ENGINE_LABEL[s.engine].label}</span>
                    {(() => {
                      const mb = resolveModelAiBrand(s.model);
                      return mb && mb !== s.engine ? <AiBrandIcon brandId={mb} size={13} /> : null;
                    })()}
                    <span>· {s.model}</span>
                  </span>
                  <span className="text-[10px] font-semibold text-kairo-ink-soft">
                    {s.minutesAgo < 60 ? `${Math.round(s.minutesAgo)}m 前` : `${Math.round(s.minutesAgo / 60)}h 前`}
                  </span>
                </div>
                <div className="mt-1 truncate font-bold text-kairo-ink">{s.title}</div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-kairo-ink-soft">
                  <span>
                    项目：{s.projectSlug} · 归属：{s.attribution === 'explicit_role' ? '显式角色' : '项目推断'}
                  </span>
                  <span>{(s.tokensUsed / 1000).toFixed(0)}K tok</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
