import { useEffect, useMemo, useState } from 'react';
import type { AiBrandId } from '../../engine/aiBrandIcons';
import { AVAILABLE_SPRITE_OPTIONS, resolveSafeSpriteId } from '../../engine/officeLayout';
import type {
  CompanySnapshot,
  CustomAgentConfig,
  PullEndpointConfig,
  RoomId,
  TeamConfig,
  TeamMode,
} from '../../types/hq';
import { AiBrandIcon } from '../AiBrandIcon';
import { resolveAssetUrl } from '../../utils/assetUrl';
import { copyTextToClipboard } from '../../utils/contractClipboard';
import {
  deleteExternalAgent,
  fetchTeamConfig,
  pushExternalHeartbeat,
  saveTeamConfig,
} from '../../utils/desktopBridge';
import { TEAM_PRESET_OPTIONS, buildIntegrationSnippets } from '../../utils/teamPresets';

interface ConnectorsDrawerProps {
  snapshot: CompanySnapshot;
  onRefresh: () => Promise<void>;
  onToast: (message: string) => void;
}

type SubTabId = 'roster' | 'sources' | 'snippets';

const DEFAULT_CONFIG: TeamConfig = {
  version: 1,
  mode: 'auto',
  companyName: '',
  workspaceRoots: [],
  agentOsRoot: '',
  gameStudioRoot: '',
  feedsDir: '',
  ingestPort: 4330,
  enableLocalIngestServer: true,
  connectors: {
    codex: true,
    antigravity: true,
    claudeCode: true,
    cursor: true,
    opencode: true,
    paperclip: true,
    jsonFeed: true,
    httpPull: true,
    httpPush: true,
  },
  paperclip: {
    url: 'http://127.0.0.1:3100',
    publicUrl: '',
    companyId: '',
    tokenFile: '',
    timeoutMs: 450,
  },
  pullEndpoints: [],
  agents: [],
};

// [团队接入与配置中心] 让任何下载用户零代码接入自己的 Agent 团队：可视化编制、多引擎开关、外部 Pull/Push/Feed 与即贴即用 SDK
export function ConnectorsDrawer({ snapshot, onRefresh, onToast }: ConnectorsDrawerProps) {
  const [subTab, setSubTab] = useState<SubTabId>('roster');
  const [config, setConfig] = useState<TeamConfig>(DEFAULT_CONFIG);
  const [loadingCfg, setLoadingCfg] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [workspacesText, setWorkspacesText] = useState<string>('');
  const [editingAgentIdx, setEditingAgentIdx] = useState<number | null>(null);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'python' | 'node' | 'claude_hook' | 'json_feed'>('curl');
  const [newPullLabel, setNewPullLabel] = useState<string>('');
  const [newPullUrl, setNewPullUrl] = useState<string>('');

  const { integrationMeta } = snapshot;

  useEffect(() => {
    let cancelled = false;
    void fetchTeamConfig()
      .then((loaded) => {
        if (cancelled) return;
        setConfig({
          ...DEFAULT_CONFIG,
          ...loaded,
          connectors: { ...DEFAULT_CONFIG.connectors, ...(loaded.connectors ?? {}) },
          paperclip: { ...DEFAULT_CONFIG.paperclip!, ...(loaded.paperclip ?? {}) },
        });
        setWorkspacesText(loaded.workspaceRoots.join('\n'));
      })
      .catch(() => {
        if (!cancelled) setConfig(DEFAULT_CONFIG);
      })
      .finally(() => {
        if (!cancelled) setLoadingCfg(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const snippets = useMemo(
    () => buildIntegrationSnippets(integrationMeta.httpIngestUrl, integrationMeta.feedsDir),
    [integrationMeta.httpIngestUrl, integrationMeta.feedsDir],
  );
  const activeSnippet = snippets.find((s) => s.id === snippetTab) ?? snippets[0];

  const handleSave = async (overrideCfg?: TeamConfig): Promise<void> => {
    const target = overrideCfg ?? {
      ...config,
      workspaceRoots: workspacesText
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
    setSaving(true);
    try {
      const saved = await saveTeamConfig(target);
      setConfig(saved);
      setWorkspacesText(saved.workspaceRoots.join('\n'));
      await onRefresh();
      onToast('团队配置已保存至 team.config.json，办公室已同步更新');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '配置保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPreset = (presetId: string): void => {
    const preset = TEAM_PRESET_OPTIONS.find((p) => p.id === presetId);
    if (!preset) return;
    const next: TeamConfig = {
      ...config,
      mode: preset.mode,
      companyName: preset.companyName,
      agents: preset.agents.map((a) => ({ ...a })),
    };
    setConfig(next);
    setEditingAgentIdx(null);
    onToast(`已载入预设【${preset.label}】，点击“保存并应用”即可生效`);
  };

  const handleAddAgent = (): void => {
    const idx = config.agents.length + 1;
    const sprite = AVAILABLE_SPRITE_OPTIONS[(idx - 1) % AVAILABLE_SPRITE_OPTIONS.length].id;
    const nextAgent: CustomAgentConfig = {
      id: `agent-${idx}`,
      name: `新员工 ${idx}`,
      roleTitle: '自定义专职 Agent · 请填写职责',
      department: 'core_ops',
      room: 'main_hall',
      lineBadge: `${String(idx).padStart(2, '0')}`,
      spriteId: sprite,
      codexRole: `agent_${idx}`,
      matchRoles: [`agent_${idx}`],
      matchProjects: [],
      matchKeywords: [],
      profilePath: '',
      lessonsPath: '',
      hardRedlines: [],
      managedProjects: [],
    };
    const nextAgents = [...config.agents, nextAgent];
    setConfig((prev) => ({ ...prev, mode: 'custom', agents: nextAgents }));
    setEditingAgentIdx(nextAgents.length - 1);
  };

  const handleUpdateAgent = (idx: number, patch: Partial<CustomAgentConfig>): void => {
    setConfig((prev) => {
      const next = [...prev.agents];
      if (!next[idx]) return prev;
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, agents: next };
    });
  };

  const handleDeleteAgent = (idx: number): void => {
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.filter((_, i) => i !== idx),
    }));
    setEditingAgentIdx(null);
  };

  const handleExportConfig = async (): Promise<void> => {
    const ok = await copyTextToClipboard(JSON.stringify(config, null, 2));
    onToast(ok ? '已复制当前 team.config.json 配置内容到剪贴板' : '剪贴板复制失败');
  };

  const handleImportConfigFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<TeamConfig>;
        const merged: TeamConfig = {
          ...DEFAULT_CONFIG,
          ...parsed,
          connectors: { ...DEFAULT_CONFIG.connectors, ...(parsed.connectors ?? {}) },
          agents: Array.isArray(parsed.agents) ? parsed.agents : [],
          pullEndpoints: Array.isArray(parsed.pullEndpoints) ? parsed.pullEndpoints : [],
          workspaceRoots: Array.isArray(parsed.workspaceRoots) ? parsed.workspaceRoots : [],
        };
        setConfig(merged);
        setWorkspacesText(merged.workspaceRoots.join('\n'));
        onToast(`已导入 ${file.name}（${merged.agents.length} 位成员），点击“保存并应用”生效`);
      } catch {
        onToast('JSON 文件格式无效，请检查 team.config.json 结构');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSendTestHeartbeat = async (): Promise<void> => {
    try {
      await pushExternalHeartbeat({
        agentId: 'demo-sdk-worker',
        name: '外部测试员',
        roleTitle: 'HTTP Push 实时连通性验证代理',
        room: 'main_hall',
        lineBadge: 'SDK',
        spriteId: 'char_visual',
        engine: 'custom_push',
        workState: 'active',
        bubbleText: '外部 HTTP 接口已联通！',
        currentProject: 'sdk-demo',
        model: 'external-sdk',
        tokensUsed: 12800,
        evidenceKind: 'gui_test_heartbeat',
      });
      await onRefresh();
      onToast('已推送测试心跳！外部测试员现已入座 2.5D 办公室并开始敲码');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '测试心跳推送失败');
    }
  };

  const handleClearTestAgent = async (): Promise<void> => {
    await deleteExternalAgent('demo-sdk-worker');
    await onRefresh();
    onToast('已清除外部测试员');
  };

  const handleAddPullEndpoint = (): void => {
    const label = newPullLabel.trim();
    const url = newPullUrl.trim();
    if (!label || !url) {
      onToast('请填写外部 Pull 名称与 http(s) URL');
      return;
    }
    const ep: PullEndpointConfig = {
      id: `pull-${Date.now().toString(36)}`,
      label,
      url,
      enabled: true,
      timeoutMs: 1500,
    };
    setConfig((prev) => ({ ...prev, pullEndpoints: [...prev.pullEndpoints, ep] }));
    setNewPullLabel('');
    setNewPullUrl('');
  };

  if (loadingCfg) {
    return <div className="py-8 text-center text-xs font-bold text-kairo-ink-soft">正在读取 team.config.json…</div>;
  }

  return (
    <div className="flex flex-col gap-3">
      {/* 顶部模式状态卡 + 三子页切换 */}
      <div className="kairo-card flex flex-wrap items-center justify-between gap-2 p-2.5">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['roster', `团队编制 (${config.agents.length || snapshot.agents.length})`],
              ['sources', '数据源与接入开关'],
              ['snippets', 'SDK / Hooks 代码'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`kairo-btn !px-2.5 !py-1 !text-[11px] ${subTab === id ? 'kairo-btn-active' : ''}`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-bold">
          <span className="kairo-badge bg-kairo-mint-soft text-kairo-mint">
            当前模式：{integrationMeta.teamMode}
          </span>
          {integrationMeta.httpIngestActive && (
            <span className="kairo-badge bg-kairo-codex-soft text-kairo-codex">Push API 在线</span>
          )}
        </div>
      </div>

      {/* ===== 子页 1：团队编制与可视化成员编辑 ===== */}
      {subTab === 'roster' && (
        <div className="flex flex-col gap-3">
          {/* 模式与公司名称 */}
          <div className="kairo-card space-y-2.5 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-kairo-ink">1. 公司名称与团队发现模式</span>
              <div className="flex gap-1">
                {(
                  [
                    ['auto', '自动探测'],
                    ['custom', '自定义团队'],
                    ['vibespace', 'VibeSpace 原版'],
                  ] as ReadonlyArray<[TeamMode, string]>
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, mode: m }))}
                    className={`kairo-btn !px-2 !py-0.5 !text-[10.5px] ${
                      config.mode === m ? 'kairo-btn-active' : ''
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] font-bold text-kairo-ink">
                <span>公司/工作室名称（留空使用默认）</span>
                <input
                  type="text"
                  value={config.companyName}
                  onChange={(e) => setConfig((prev) => ({ ...prev, companyName: e.target.value }))}
                  placeholder="例如：OPC 项目"
                  className="rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs font-semibold text-kairo-ink outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-kairo-ink">
                <span>扫描工作区目录（每行一个，用于发现项目内 Agent/MCP）</span>
                <textarea
                  rows={2}
                  value={workspacesText}
                  onChange={(e) => setWorkspacesText(e.target.value)}
                  placeholder="例如：D:\Projects\my-app"
                  className="rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-[11px] font-semibold text-kairo-ink outline-none"
                />
              </label>
            </div>
          </div>

          {/* 1 键套用团队预设 */}
          <div className="kairo-card p-3">
            <div className="text-xs font-black text-kairo-ink">2. 一键套用预设模板（下载后快速起步）</div>
            <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {TEAM_PRESET_OPTIONS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.id)}
                  className="rounded-md border-2 border-kairo-border/50 bg-kairo-cream p-2 text-left transition hover:border-kairo-border hover:bg-kairo-paper-warm"
                >
                  <div className="text-[11.5px] font-black text-kairo-ink">{preset.label}</div>
                  <div className="mt-0.5 text-[10px] text-kairo-ink-soft">{preset.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* 自定义成员编辑器 */}
          <div className="kairo-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-black text-kairo-ink">
                  3. 自定义 Agent 成员列表（{config.agents.length} / 13 席同屏）
                </div>
                <div className="text-[10px] text-kairo-ink-soft">
                  每个成员自动分配 2.5D 像素工位，可按角色名、项目名或标题关键词归因真实会话
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={handleAddAgent} className="kairo-btn !px-2.5 !py-1 !text-[10.5px]">
                  + 新增 Agent
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportConfig()}
                  className="kairo-btn !px-2 !py-1 !text-[10.5px]"
                >
                  复制 JSON
                </button>
                <label className="kairo-btn cursor-pointer !px-2 !py-1 !text-[10.5px]">
                  导入 JSON
                  <input type="file" accept=".json,application/json" onChange={handleImportConfigFile} className="hidden" />
                </label>
              </div>
            </div>

            {config.agents.length === 0 ? (
              <div className="mt-2.5 rounded border border-dashed border-kairo-border/45 bg-kairo-cream p-3 text-center text-[11px] text-kairo-ink-soft">
                当前未手写自定义成员：系统将按「{config.mode}」模式自动探测本机 Claude / Codex / Cursor / OpenCode 角色及外部推送，或点击上方预设/新增按钮自由定制。
              </div>
            ) : (
              <div className="mt-2.5 space-y-2">
                {config.agents.map((ag, idx) => {
                  const isEditing = editingAgentIdx === idx;
                  const sprite = resolveSafeSpriteId(ag.id, ag.spriteId);
                  return (
                    <div
                      key={`${ag.id}-${idx}`}
                      className="rounded-md border-2 border-kairo-border/45 bg-kairo-cream p-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <img
                            src={resolveAssetUrl(`assets/kairo/slices/${sprite}.png`)}
                            alt={ag.name}
                            className="pixel-canvas h-8 w-8 shrink-0 rounded border border-kairo-border/40 bg-kairo-sky object-contain p-0.5"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-black text-kairo-ink">{ag.name}</span>
                              <code className="rounded bg-kairo-paper-warm px-1 text-[10px] text-kairo-ink-soft">
                                {ag.id}
                              </code>
                              <span className="kairo-badge !py-0 !text-[9.5px] bg-kairo-paper-warm text-kairo-ink">
                                {ag.room === 'game_studio' ? '独立工作室' : '主大厅'}
                              </span>
                            </div>
                            <div className="truncate text-[10.5px] text-kairo-ink-soft">{ag.roleTitle}</div>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingAgentIdx(isEditing ? null : idx)}
                            className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                          >
                            {isEditing ? '收起' : '编辑'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAgent(idx)}
                            className="kairo-btn !bg-kairo-coral-soft !px-2 !py-0.5 !text-[10px] !text-kairo-coral"
                          >
                            删
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-kairo-border/25 pt-2 sm:grid-cols-2">
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>唯一 ID（供 API / 角色匹配）</span>
                            <input
                              type="text"
                              value={ag.id}
                              onChange={(e) => handleUpdateAgent(idx, { id: e.target.value })}
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>显示名称</span>
                            <input
                              type="text"
                              value={ag.name}
                              onChange={(e) => handleUpdateAgent(idx, { name: e.target.value })}
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold sm:col-span-2">
                            <span>职责描述</span>
                            <input
                              type="text"
                              value={ag.roleTitle}
                              onChange={(e) => handleUpdateAgent(idx, { roleTitle: e.target.value })}
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>所在房间</span>
                            <select
                              value={ag.room}
                              onChange={(e) =>
                                handleUpdateAgent(idx, {
                                  room: e.target.value as RoomId,
                                  department: e.target.value === 'game_studio' ? 'game_studio' : 'core_ops',
                                })
                              }
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            >
                              <option value="main_hall">主办公大厅（8 席）</option>
                              <option value="game_studio">独立工作室（5 席）</option>
                            </select>
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>匹配角色名（逗号分隔）</span>
                            <input
                              type="text"
                              value={ag.matchRoles.join(', ')}
                              onChange={(e) =>
                                handleUpdateAgent(idx, {
                                  matchRoles: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="architect_task, lead"
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>负责项目目录名（逗号分隔）</span>
                            <input
                              type="text"
                              value={ag.matchProjects.join(', ')}
                              onChange={(e) =>
                                handleUpdateAgent(idx, {
                                  matchProjects: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="my-web-app, api-server"
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                            <span>标题关键词归因（逗号分隔）</span>
                            <input
                              type="text"
                              value={ag.matchKeywords.join(', ')}
                              onChange={(e) =>
                                handleUpdateAgent(idx, {
                                  matchKeywords: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="前端, react, ui"
                              className="rounded border border-kairo-border bg-kairo-paper px-2 py-1 text-xs"
                            />
                          </label>

                          {/* 像素角色形象选择器 */}
                          <div className="sm:col-span-2">
                            <div className="mb-1 text-[10.5px] font-bold">挑选像素形象：</div>
                            <div className="flex flex-wrap gap-1">
                              {AVAILABLE_SPRITE_OPTIONS.map((sp) => (
                                <button
                                  key={sp.id}
                                  type="button"
                                  onClick={() => handleUpdateAgent(idx, { spriteId: sp.id })}
                                  className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                    ag.spriteId === sp.id
                                      ? 'border-kairo-border bg-kairo-gold text-kairo-ink'
                                      : 'border-kairo-border/35 bg-kairo-paper text-kairo-ink-soft'
                                  }`}
                                >
                                  <img
                                    src={resolveAssetUrl(`assets/kairo/slices/${sp.id}.png`)}
                                    alt={sp.label}
                                    className="pixel-canvas h-5 w-5 object-contain"
                                  />
                                  <span>{sp.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部保存条 */}
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[10px] font-semibold text-kairo-ink-soft">
              配置路径：{integrationMeta.configPath || '~/.agent-company-hq/team.config.json'}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="kairo-btn kairo-btn-active !px-4 !py-1.5"
            >
              {saving ? '保存中…' : '保存配置并立即生效'}
            </button>
          </div>
        </div>
      )}

      {/* ===== 子页 2：多引擎与外部 Pull/Push/Feed 开关 ===== */}
      {subTab === 'sources' && (
        <div className="flex flex-col gap-3">
          {/* 本地接入地址总览 + 一键连通性测试 */}
          <div className="kairo-card space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-kairo-ink">本机开放接入入口（仅绑定 127.0.0.1 安全回环）</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSendTestHeartbeat()}
                  className="kairo-btn kairo-btn-active !px-2.5 !py-1 !text-[10.5px]"
                >
                  ⚡ 发送测试心跳
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearTestAgent()}
                  className="kairo-btn !px-2 !py-1 !text-[10.5px]"
                >
                  清除测试员
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2 rounded border border-kairo-border/35 bg-kairo-cream px-2.5 py-1.5">
                <span className="font-bold text-kairo-ink">HTTP Push 端点：</span>
                <code className="truncate text-[10.5px] font-bold text-kairo-codex">
                  {integrationMeta.httpIngestUrl || 'http://127.0.0.1:4330/api/v1/heartbeat'}
                </code>
              </div>
              <div className="flex items-center justify-between gap-2 rounded border border-kairo-border/35 bg-kairo-cream px-2.5 py-1.5">
                <span className="font-bold text-kairo-ink">零端口 JSON Feed 目录：</span>
                <code className="truncate text-[10.5px] font-bold text-kairo-mint">
                  {integrationMeta.feedsDir || '~/.agent-company-hq/feeds'}
                </code>
              </div>
            </div>
          </div>

          {/* 8 大原生/通用接入源开关 */}
          <div className="kairo-card p-3">
            <div className="text-xs font-black text-kairo-ink">内置采集器与协议开关</div>
            <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {(
                [
                  ['codex', 'codex', 'Codex CLI / Desktop', '只读 ~/.codex/state_5.sqlite + agents/*.toml'],
                  ['antigravity', 'antigravity', 'Antigravity / T3 Code', '只读 brain/*/transcript.jsonl 首尾采样'],
                  ['claudeCode', 'claude', 'Claude Code', '只读 ~/.claude/projects/*.jsonl + agents/*.md + MCP'],
                  ['cursor', 'cursor', 'Cursor IDE', '只读 ~/.cursor/mcp.json + skills + agents/*.md'],
                  ['opencode', 'opencode', 'OpenCode / 工作区代理', '自动发现 .opencode/agent/*.md'],
                  ['paperclip', 'paperclip', 'Paperclip 只读监测', '自动探测 :3100 白名单 GET，零写入不抢入口'],
                  ['jsonFeed', 'json_feed', '零端口 JSON Feed', '自动扫描 feeds/*.json，离线通用'],
                  ['httpPush', 'custom_push', 'HTTP Push / SDK 接收', '接收 POST /api/v1/heartbeat & snapshot/push'],
                  ['httpPull', 'http_pull', '外部 HTTP Pull 轮询', '只读拉取自定义后端 JSON 状态接口'],
                ] as ReadonlyArray<[keyof TeamConfig['connectors'], AiBrandId, string, string]>
              ).map(([key, brandId, label, desc]) => {
                const enabled = config.connectors[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        connectors: { ...prev.connectors, [key]: !prev.connectors[key] },
                      }))
                    }
                    className={`flex items-start justify-between gap-2 rounded-md border-2 p-2 text-left transition ${
                      enabled
                        ? 'border-kairo-border bg-kairo-cream'
                        : 'border-kairo-border/30 bg-kairo-paper opacity-65'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AiBrandIcon brandId={brandId} size={20} className="mt-0.5" />
                      <div>
                        <div className="text-[11px] font-black text-kairo-ink">{label}</div>
                        <div className="text-[10px] text-kairo-ink-soft">{desc}</div>
                      </div>
                    </div>
                    <span
                      className={`kairo-badge shrink-0 !py-0 !text-[9.5px] ${
                        enabled ? 'bg-kairo-mint-soft text-kairo-mint' : 'bg-kairo-slate-soft text-kairo-slate'
                      }`}
                    >
                      {enabled ? '开启' : '关闭'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paperclip 只读连接设置（严格仅 GET 白名单，绝不写入、绝不落盘明文 Token） */}
          <div className="kairo-card space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-kairo-ink">
                Paperclip 本地只读状态监测（零写侵入 · 自动探测）
              </span>
              <span
                className={`kairo-badge !py-0 !text-[9.5px] ${
                  integrationMeta.paperclipConnected
                    ? 'bg-kairo-mint-soft text-kairo-mint'
                    : 'bg-kairo-slate-soft text-kairo-slate'
                }`}
              >
                {integrationMeta.paperclipConnected
                  ? `已连通 · ${integrationMeta.paperclipCompanyName || 'Paperclip'}`
                  : '未检测到运行实例'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                <span>Paperclip 服务地址（默认 127.0.0.1:3100）</span>
                <input
                  type="text"
                  value={config.paperclip?.url ?? 'http://127.0.0.1:3100'}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      paperclip: { ...(prev.paperclip ?? DEFAULT_CONFIG.paperclip!), url: e.target.value },
                    }))
                  }
                  placeholder="http://127.0.0.1:3100"
                  className="rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10.5px] font-bold">
                <span>指定公司 ID / 前缀（留空自动选首个）</span>
                <input
                  type="text"
                  value={config.paperclip?.companyId ?? ''}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      paperclip: { ...(prev.paperclip ?? DEFAULT_CONFIG.paperclip!), companyId: e.target.value },
                    }))
                  }
                  placeholder="留空自动识别"
                  className="rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10.5px] font-bold sm:col-span-2">
                <span>可选 Token 文件路径（仅后端读取，绝不下发前端；本机默认模式无需填写）</span>
                <input
                  type="text"
                  value={config.paperclip?.tokenFile ?? ''}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      paperclip: { ...(prev.paperclip ?? DEFAULT_CONFIG.paperclip!), tokenFile: e.target.value },
                    }))
                  }
                  placeholder="例如 ~/.paperclip/readonly.token（也可设置环境变量 PAPERCLIP_TOKEN）"
                  className="rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs"
                />
              </label>
            </div>
          </div>

          {/* 外部 HTTP Pull 轮询端点配置 */}
          <div className="kairo-card space-y-2 p-3">
            <div className="text-xs font-black text-kairo-ink">
              外部只读 HTTP Pull 端点（对接自建 CrewAI / LangGraph / OpenClaw 状态接口）
            </div>
            <div className="flex flex-wrap gap-1.5">
              <input
                type="text"
                value={newPullLabel}
                onChange={(e) => setNewPullLabel(e.target.value)}
                placeholder="名称（如 My CrewAI）"
                className="w-36 rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs"
              />
              <input
                type="text"
                value={newPullUrl}
                onChange={(e) => setNewPullUrl(e.target.value)}
                placeholder="http://127.0.0.1:8765/agent-hq/status"
                className="min-w-0 flex-1 rounded border-2 border-kairo-border bg-kairo-cream px-2 py-1 text-xs"
              />
              <button type="button" onClick={handleAddPullEndpoint} className="kairo-btn !px-2.5 !py-1 !text-[10.5px]">
                + 添加端点
              </button>
            </div>
            {config.pullEndpoints.length > 0 && (
              <div className="space-y-1">
                {config.pullEndpoints.map((ep, idx) => (
                  <div
                    key={ep.id}
                    className="flex items-center justify-between gap-2 rounded border border-kairo-border/35 bg-kairo-cream px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-black text-kairo-ink">{ep.label}</span>
                      <span className="ml-2 truncate text-[10.5px] text-kairo-ink-soft">{ep.url}</span>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            pullEndpoints: prev.pullEndpoints.map((item, i) =>
                              i === idx ? { ...item, enabled: !item.enabled } : item,
                            ),
                          }))
                        }
                        className="kairo-btn !px-2 !py-0.5 !text-[10px]"
                      >
                        {ep.enabled ? '已启用' : '已暂停'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            pullEndpoints: prev.pullEndpoints.filter((_, i) => i !== idx),
                          }))
                        }
                        className="kairo-btn !bg-kairo-coral-soft !px-2 !py-0.5 !text-[10px] !text-kairo-coral"
                      >
                        删
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="kairo-btn kairo-btn-active !px-4 !py-1.5"
            >
              {saving ? '保存中…' : '保存开关设置'}
            </button>
          </div>
        </div>
      )}

      {/* ===== 子页 3：外部框架一键复制接入代码 ===== */}
      {subTab === 'snippets' && (
        <div className="kairo-card space-y-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {snippets.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetTab(tab.id)}
                  className={`kairo-btn !px-2 !py-0.5 !text-[10.5px] ${
                    snippetTab === tab.id ? 'kairo-btn-active' : ''
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextToClipboard(activeSnippet.code);
                onToast(ok ? `已复制【${activeSnippet.label}】接入代码` : '剪贴板写入失败');
              }}
              className="kairo-btn kairo-btn-active !px-2.5 !py-0.5 !text-[10.5px]"
            >
              复制代码
            </button>
          </div>

          <div className="text-[11px] font-semibold text-kairo-ink-soft">{activeSnippet.subtitle}</div>
          <pre className="kairo-scroll max-h-72 overflow-auto rounded-md border-2 border-kairo-border bg-kairo-ink p-3 font-mono text-[11px] leading-relaxed text-kairo-cream select-text">
            <code>{activeSnippet.code}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
