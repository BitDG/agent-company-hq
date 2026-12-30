# OPC 项目 · 前后端与外部接入数据契约（API Contract）

<!-- [语义锚点] 多引擎观测台与通用外部 Agent 团队接入契约：覆盖 Codex、Antigravity、Claude Code、Cursor、OpenCode、JSON Feed 与 HTTP Push/Pull -->

## 1. 服务边界与安全铁律

- **监听地址**：严格仅绑定 `127.0.0.1`（Python Web 默认 `4329`，可用 `AGENT_HQ_PORT` 覆盖；Tauri 桌面端内置轻量回环接收服务默认 `4330`，可在 `team.config.json` 的 `ingestPort` 修改或关闭）。
- **只读上游**：全部引擎上游数据源（`~/.codex`、`~/.claude`、`~/.cursor`、`~/.t3/.../antigravity-acp`、工作区 `.mcp.json` / `agents/`）严格只读；SQLite 仅用 `mode=ro` 短事务，**不读取** 6.82 GB 的 `statev2.sqlite`。
- **隐私脱敏**：
  - 严禁读取 `auth.json`、`secrets/`、`.env`；
  - MCP 仅输出白名单字段（`name`、`engines`、`command`、`transport`、`enabled`、`sourceLabel`），严禁透传 `env`、`headers` 或含密钥参数；
  - 所有会话标题与外部推送文本均执行敏感正则脱敏（`sk-` / `ghp_` / `Bearer ` / `AIza` / `token=` -> `[REDACTED]`），严禁透传原始对话全文；
  - 写接口支持可选环境变量 `AGENT_HQ_INGEST_TOKEN` Bearer 鉴权。

---

## 2. REST、SSE 与外部接入端点

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/health` / `/api/v1/health` | 返回服务状态、采样耗时、`integrationMeta` 与数据源健康 |
| `GET` | `/api/snapshot` / `/api/v1/snapshot` | 返回完整的公司全量快照（`CompanySnapshot`） |
| `GET` | `/api/document?id=<doc_id>` | 按白名单文档 ID 读取规范/档案/复盘原文（防路径穿越） |
| `GET` | `/api/events` | SSE 实时事件流，增量变化时推送 `snapshot` 事件 |
| `GET` | `/api/v1/config` | 读取当前通用团队配置（`TeamConfig` / `team.config.json`） |
| `POST` | `/api/v1/config` | 校验并持久化 `TeamConfig`，立即刷新全量快照 |
| `POST` | `/api/v1/heartbeat` | 上报单个或数组 `ExternalAgentEvent` 实时心跳 |
| `POST` | `/api/v1/agents/register` | 动态注册/更新外部 Agent 成员 |
| `POST` | `/api/v1/snapshot/push` | 批量推送整支团队（`ExternalTeamPayload`：`agents[]` + `spawnLinks[]`） |
| `DELETE` | `/api/v1/agents/<agentId>` | 移除通过 Push 接入的临时 Agent |
| `GET` | `/api/v1/displays` | 枚举当前设备真实物理显示器拓扑（`HostDisplayTopology`），驱动老板桌动态多屏布局 |
| `GET` | `/api/v1/displays/capture` | 抓取指定物理显示器实时桌面画面（`?id=&maxW=&quality=`），严格本地回环使用 |
| `GET` | `/api/v1/displays/capture-all` | 批量抓取全部物理显示器微缩略图，驱动老板办公桌像素微屏实时映现 |

> **桌面端专属 IPC 与快捷键**：Tauri v2 桌面端采用三形态窗口状态机（`widget` 透明悬浮挂件 / `dashboard` 完整指挥台 / `wallpaper` 全屏 Windows 动态壁纸），同步提供 `toggle_fullscreen`（点击左上角全屏按钮 `⛶` 或快捷键 `F` 一键嵌入 Windows 桌面图标下方作为动态壁纸，兼容 Win11 24H2+ RaisedDesktop 与 Win10 WorkerW）、`set_wallpaper_target`（切换主屏 / 跨全屏 / 指定物理屏）、`get_host_displays`、`capture_host_display_cmd`、`capture_all_host_displays_cmd`、`set_capture_exclude_self`（Win32 `SetWindowDisplayAffinity` 防套娃透视桌面）与 `switch_to_real_desktop`（`Shift+1` 收起 HQ 交还真实 Windows 桌面操作权，并临时挂载一次性全局 `Shift+1` 切回 HQ，切回即卸载绝不干扰日常输入 `!`）。

---

## 3. 核心数据结构

```ts
export type EngineId =
  | 'codex'
  | 'antigravity'
  | 'claude'
  | 'cursor'
  | 'opencode'
  | 'custom_push'
  | 'json_feed'
  | 'http_pull'
  | 't3'
  | 'agent-os';

export type TeamMode = 'auto' | 'vibespace' | 'custom';
export type WorkState = 'active' | 'recent' | 'idle' | 'alert' | 'unknown';
```

- **动态工位与精灵分配**：画布内置 13 席防穿墙工位（主办公大厅 8 席 + 独立工作室 5 席）与 13 套完整多帧开罗像素角色精灵，任何自定义/自动发现/外部推送的 Agent 均可自动分配空位与默认形象。
- **状态诚实衰减与回合终态核验**：
  - 前门 `route_gate.py` 每次路由自动原子写入脱敏的 `~/.agent-company-hq/feeds/route_gate.json`（TTL：T0 90s / T1-T3 180s），直接作为「路由实证」驱动真实 `owner_agent` 与总控派单脉冲；
  - 本地 Antigravity（120s + 排除 `PLANNER_RESPONSE/DONE` 无 `tool_calls` 终态）、Codex（90s + `rollout_path` 排除 `task_complete` / `turn_aborted`）与 Claude Code（120s + 排除 `stop_reason == "end_turn"`）均在回合结束时立即退出 `active`；
  - 画布仅在真正 `active` 时亮屏坐姿敲码；`recent` 超过 10 分钟离座摸鱼，悬停卡与档案明确展示「路由实证 / 显式角色 / 目录推断 / 无活跃归属」置信度徽章，绝不伪造“正在敲代码”。
