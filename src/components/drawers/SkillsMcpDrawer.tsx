import { useEffect, useMemo, useState } from 'react';
import type { CompanySnapshot, EngineId } from '../../types/hq';
import { AiBrandIcon } from '../AiBrandIcon';

interface SkillsMcpDrawerProps {
  snapshot: CompanySnapshot;
  initialSubTab?: 'skills' | 'mcps';
  onOpenDocument: (docId: string) => void;
}

const ENGINE_STYLE: Record<EngineId, { label: string; cls: string }> = {
  codex: { label: 'Codex', cls: 'bg-kairo-codex-soft text-kairo-codex' },
  antigravity: { label: '反重力', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  claude: { label: 'Claude', cls: 'bg-kairo-claude-soft text-kairo-claude' },
  cursor: { label: 'Cursor', cls: 'bg-kairo-slate-soft text-kairo-slate' },
  opencode: { label: 'OpenCode', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  paperclip: { label: 'Paperclip', cls: 'bg-kairo-ag-soft text-kairo-ag' },
  custom_push: { label: 'Push', cls: 'bg-kairo-gold/30 text-kairo-ink' },
  json_feed: { label: 'Feed', cls: 'bg-kairo-paper-warm text-kairo-ink' },
  http_pull: { label: 'Pull', cls: 'bg-kairo-codex-soft text-kairo-codex' },
  t3: { label: 'T3', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  'agent-os': { label: 'OS', cls: 'bg-kairo-paper-warm text-kairo-ink' },
};

// [Skill 培训屋与 MCP 机房抽屉] 多端技能同步矩阵 + 严格脱敏的 MCP 机房台账
export function SkillsMcpDrawer({ snapshot, initialSubTab = 'skills', onOpenDocument }: SkillsMcpDrawerProps) {
  const [subTab, setSubTab] = useState<'skills' | 'mcps'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [query, setQuery] = useState<string>('');
  const [engineFilter, setEngineFilter] = useState<'all' | 'codex' | 'antigravity' | 'claude' | 'cursor'>('all');

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshot.skills.filter((sk) => {
      if (engineFilter !== 'all' && !sk.engines.includes(engineFilter)) return false;
      if (!q) return true;
      return (
        sk.name.toLowerCase().includes(q) ||
        sk.description.toLowerCase().includes(q) ||
        sk.category.toLowerCase().includes(q)
      );
    });
  }, [snapshot.skills, query, engineFilter]);

  const filteredMcps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshot.mcps.filter((m) => {
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.command.toLowerCase().includes(q);
    });
  }, [snapshot.mcps, query]);

  return (
    <div className="flex flex-col gap-3">
      {/* 切换 Skill 培训屋 / MCP 机房 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('skills')}
            className={`kairo-btn ${subTab === 'skills' ? 'kairo-btn-active' : ''}`}
          >
            Skill 培训屋 ({snapshot.skills.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('mcps')}
            className={`kairo-btn ${subTab === 'mcps' ? 'kairo-btn-active' : ''}`}
          >
            MCP 服务器机房 ({snapshot.mcps.length})
          </button>
        </div>
      </div>

      {/* 搜索框 + 引擎筛选 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={subTab === 'skills' ? '搜索 Skill 名称、用途或分类…' : '搜索 MCP 服务名或命令…'}
          className="min-w-0 flex-1 rounded-md border-2 border-kairo-border bg-kairo-cream px-2.5 py-1 text-xs font-semibold text-kairo-ink outline-none focus:bg-kairo-paper"
        />
        {subTab === 'skills' && (
          <div className="flex gap-1">
            {(['all', 'codex', 'antigravity', 'claude', 'cursor'] as const).map((ef) => (
              <button
                key={ef}
                type="button"
                onClick={() => setEngineFilter(ef)}
                className={`kairo-btn !px-2 !py-1 !text-[10px] ${
                  engineFilter === ef ? 'kairo-btn-active' : ''
                }`}
              >
                {ef !== 'all' && <AiBrandIcon engine={ef} size={13} />}
                <span>{ef === 'all' ? '全部' : ENGINE_STYLE[ef].label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === 'skills' ? (
        <div className="space-y-1.5">
          {filteredSkills.slice(0, 80).map((sk) => (
            <div
              key={sk.name}
              className="kairo-card flex flex-col gap-1 px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!sk.docId}
                  onClick={() => sk.docId && onOpenDocument(sk.docId)}
                  className="truncate font-black text-kairo-ink hover:underline"
                >
                  {sk.name}
                </button>
                <div className="flex shrink-0 gap-1">
                  {sk.engines.map((eng) => (
                    <span
                      key={eng}
                      className={`kairo-badge !py-0 !text-[10px] ${ENGINE_STYLE[eng].cls}`}
                    >
                      <AiBrandIcon engine={eng} size={12} />
                      <span>{ENGINE_STYLE[eng].label}</span>
                    </span>
                  ))}
                </div>
              </div>
              <p className="line-clamp-2 text-[11px] text-kairo-ink-soft">{sk.description}</p>
              <div className="flex items-center justify-between text-[10px] text-kairo-ink-soft">
                <span>分类：{sk.category}</span>
                <span>{sk.isBuiltin ? '内置 Skill' : '自定义 Skill'}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="rounded-md border border-kairo-border/40 bg-kairo-mint-soft px-2.5 py-1.5 text-[11px] font-bold text-kairo-mint">
            安全脱敏生效：仅展示白名单服务名、可执行命令与传输类型，严禁读取 env/headers/API Key。
          </div>
          {filteredMcps.map((mcp) => (
            <div key={mcp.name} className="kairo-card px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full border border-kairo-border ${
                      mcp.enabled ? 'bg-kairo-mint' : 'bg-kairo-slate'
                    }`}
                  />
                  <span className="font-black text-kairo-ink">{mcp.name}</span>
                </div>
                <div className="flex gap-1">
                  {mcp.engines.map((eng) => (
                    <span
                      key={eng}
                      className={`kairo-badge !py-0 !text-[10px] ${ENGINE_STYLE[eng].cls}`}
                    >
                      <AiBrandIcon engine={eng} size={12} />
                      <span>{ENGINE_STYLE[eng].label}</span>
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-kairo-ink-soft">
                <span>
                  命令：<code className="rounded bg-kairo-cream px-1">{mcp.command}</code> ({mcp.transport})
                </span>
                <span>{mcp.sourceLabel}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
