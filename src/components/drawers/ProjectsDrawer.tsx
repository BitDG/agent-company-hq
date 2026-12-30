import { useState } from 'react';
import type { CompanySnapshot, ProjectSpecItem } from '../../types/hq';

interface ProjectsDrawerProps {
  snapshot: CompanySnapshot;
  onOpenDocument: (docId: string) => void;
}

const ZONE_META: Record<ProjectSpecItem['zone'], { title: string; badge: string; cls: string }> = {
  game_studio: { title: '游戏研发团队（原样保留）', badge: 'GAME STUDIO', cls: 'bg-kairo-mint-soft text-kairo-mint' },
  active_non_game: { title: '活跃非游戏项目（P0–P2）', badge: 'ACTIVE', cls: 'bg-kairo-codex-soft text-kairo-codex' },
  frozen: { title: '2027 物理冻结红线项目', badge: 'FROZEN', cls: 'bg-kairo-coral-soft text-kairo-coral' },
};

// [项目规范与冻结红绿灯抽屉] 呈现全局宪章、各项目归属、24h投入与 AGENTS.md 查阅入口
export function ProjectsDrawer({ snapshot, onOpenDocument }: ProjectsDrawerProps) {
  const [zoneFilter, setZoneFilter] = useState<'all' | ProjectSpecItem['zone']>('all');

  const zones: ProjectSpecItem['zone'][] =
    zoneFilter === 'all' ? ['game_studio', 'active_non_game', 'frozen'] : [zoneFilter];

  return (
    <div className="flex flex-col gap-3">
      {/* 公司总纲规范快捷按钮 */}
      <div className="kairo-card flex flex-wrap items-center gap-1.5 p-2.5">
        <span className="mr-1 text-xs font-black text-kairo-ink">公司总纲：</span>
        <button type="button" className="kairo-btn !px-2 !py-1 !text-[11px]" onClick={() => onOpenDocument('doc:policy')}>
          总控宪章 POLICY
        </button>
        <button type="button" className="kairo-btn !px-2 !py-1 !text-[11px]" onClick={() => onOpenDocument('doc:freeze')}>
          冻结清单 JSON
        </button>
        <button type="button" className="kairo-btn !px-2 !py-1 !text-[11px]" onClick={() => onOpenDocument('doc:game-studio')}>
          游戏团队总纲
        </button>
      </div>

      {/* 区域筛选 */}
      <div className="flex flex-wrap gap-1.5">
        {(['all', 'game_studio', 'active_non_game', 'frozen'] as const).map((z) => (
          <button
            key={z}
            type="button"
            onClick={() => setZoneFilter(z)}
            className={`kairo-btn !px-2.5 !py-1 !text-[11px] ${zoneFilter === z ? 'kairo-btn-active' : ''}`}
          >
            {z === 'all'
              ? `全部 (${snapshot.projects.length})`
              : z === 'game_studio'
                ? '游戏研发组'
                : z === 'active_non_game'
                  ? '活跃项目'
                  : `物理冻结 (${snapshot.summary.frozenProjectsCount})`}
          </button>
        ))}
      </div>

      {/* 分组项目规范卡 */}
      {zones.map((zone) => {
        const list = snapshot.projects.filter((p) => p.zone === zone);
        const meta = ZONE_META[zone];
        return (
          <div key={zone} className="space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-black text-kairo-ink">{meta.title}</span>
              <span className={`kairo-badge !py-0 !text-[10px] ${meta.cls}`}>{list.length} 项</span>
            </div>

            {list.map((proj) => (
              <div key={proj.slug} className="kairo-card px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-black text-kairo-ink">{proj.slug}</span>
                    <span className={`kairo-badge !py-0 !text-[10px] ${meta.cls}`}>{proj.priority}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {proj.sessions24h > 0 && (
                      <span className="rounded bg-kairo-gold/40 px-1.5 py-0.5 text-[10px] font-bold text-kairo-ink">
                        24h: {proj.sessions24h} 会话
                      </span>
                    )}
                    {proj.specDocId && (
                      <button
                        type="button"
                        onClick={() => onOpenDocument(proj.specDocId!)}
                        className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                      >
                        读规范
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-kairo-ink-soft">{proj.focusOrReason}</p>
                <div className="mt-1 flex items-center justify-between text-[10px] text-kairo-ink-soft">
                  <span>主责：{proj.ownerAgentId}</span>
                  <span>
                    {proj.hasAgentsMd ? `AGENTS.md ${(proj.agentsBytes / 1024).toFixed(1)}KB` : '无独立 AGENTS.md'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
