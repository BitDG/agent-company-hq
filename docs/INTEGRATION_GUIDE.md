# OPC 项目 · 通用 Agent 团队接入指南

<!-- [语义锚点] 供任意外部用户下载后 1 分钟接入自有 AI Agent 团队（Codex / Claude Code / Antigravity / Cursor / OpenCode / CrewAI / LangGraph / AutoGen / OpenClaw） -->

无论你使用 **便携单文件桌面端 (`opc.exe`)** 还是 **本地 Web 服务 (`.\start.ps1`)**，都可以把自己的 AI Agent 团队直接搬进这间 2.5D 开罗风像素办公室。

---

## 方式一：零配置自动探测（开箱即用）

下载启动后，在默认 `mode: "auto"` 下，系统会自动只读探测本机常见多 Agent 工具，无需手写一行配置：

| 工具 / 框架 | 自动扫描路径（严格只读、绝不读密钥） | 识别内容 |
| :--- | :--- | :--- |
| **Claude Code** | `~/.claude/projects/*/*.jsonl`、`~/.claude/agents/*.md`、`<workspace>/.claude/agents/*.md`、`~/.claude/skills/`、`~/.claude/settings.json` / `.mcp.json` | 实时会话、自定义子代理团队、Skills、MCP |
| **OpenAI Codex** | `~/.codex/state_5.sqlite`、`~/.codex/agents/*.toml`、`~/.codex/skills/`、`~/.codex/config.toml` | 实时会话、子派单脉冲、自定义角色、Skills、MCP |
| **Antigravity / T3 Code** | `~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain/*/transcript.jsonl`、`skills/`、`mcp_config.json` | 实时会话、Skills、MCP |
| **Cursor IDE** | `~/.cursor/mcp.json`、`~/.cursor/skills/`、`~/.cursor/agents/*.md`、`<workspace>/.cursor/agents/*.md` | 自定义代理、Skills、MCP |
| **OpenCode** | `~/.opencode/agent/*.md`、`<workspace>/.opencode/agent/*.md` | 自定义代理编制 |

---

## 方式二：可视化「接入配置」或 `team.config.json`（零代码定制任意团队）

1. 点击顶部 HUD 右侧的 **`接入配置`** 按钮（或按 `Ctrl+K` 搜索“接入配置”）；
2. 选择一键预设（如 **通用 AI 研发小队** / **内容与调研小队** / **独立游戏工作室**）或自由增删 Agent 成员、挑选 13 套像素形象、配置角色/项目/关键词归因规则；
3. 点击 **保存配置并立即生效**，自动持久化到 `~/.agent-company-hq/team.config.json`（也支持在项目根目录放置 `team.config.json` 或设置环境变量 `AGENT_HQ_CONFIG`）。

完整字段模板见 [team.config.example.json](../examples/team.config.example.json)。

---

## 方式三：本地 HTTP Push API（对接 CrewAI / LangGraph / AutoGen / Dify / n8n / OpenClaw）

- **Web 模式默认端点**：`http://127.0.0.1:4329`
- **单文件桌面 `.exe` 内置端点**：`http://127.0.0.1:4330`（纯 Rust 内置，无需装 Python）
- 严格仅绑定 `127.0.0.1` 回环地址；如需额外鉴权，可设置环境变量 `AGENT_HQ_INGEST_TOKEN` 并在请求头携带 `Authorization: Bearer <token>`。

### 端点一览

| 方法 | 路径 | 用途 |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | 查询服务健康、当前生效模式、Feed 目录与 HTTP 接入地址 |
| `GET` | `/api/v1/snapshot` | 读取完整 `CompanySnapshot` JSON |
| `GET` / `POST` | `/api/v1/config` | 读取或保存 `team.config.json` |
| `POST` | `/api/v1/heartbeat` | 上报单个（或数组）Agent 实时心跳，自动点亮敲代码动画与派单连线 |
| `POST` | `/api/v1/agents/register` | 动态注册/更新外部 Agent 成员 |
| `POST` | `/api/v1/snapshot/push` | 一次性批量推送整支团队的 `agents[]` 与 `spawnLinks[]` |
| `DELETE` | `/api/v1/agents/<agentId>` | 移除通过 Push 接入的临时 Agent |

### 即插即用零依赖 SDK

- **Python（CrewAI / LangGraph / AutoGen / OpenAI Agents SDK）**：[integrations/python/agent_hq_reporter.py](../integrations/python/agent_hq_reporter.py)
- **Node.js / TypeScript（Mastra / Vercel AI SDK / OpenClaw）**：[integrations/node/agent_hq_reporter.mjs](../integrations/node/agent_hq_reporter.mjs)
- **Claude Code Hooks 实时联动**：[integrations/claude-code/hook_reporter.py](../integrations/claude-code/hook_reporter.py) + [settings.example.json](../integrations/claude-code/settings.example.json)

---

## 方式四：零端口本地 JSON Feed 文件投递（100% 离线通用）

如果你不想开任何 HTTP 端口，只要把 JSON 文件原子写入 `~/.agent-company-hq/feeds/*.json`（可在配置中修改 `feedsDir`），桌面端和 Web 端都会在 2.5~4.5 秒内自动拾取并在 2.5D 办公室渲染！

格式模板见 [examples/feed.example.json](../examples/feed.example.json)。

---

## 方式五：外部只读 HTTP Pull 轮询

如果你的 CrewAI / LangGraph / OpenClaw 后端已经对外提供了状态接口，只需在 **`接入配置 -> 数据源与接入开关 -> 外部只读 HTTP Pull 端点`** 中填入 `http://127.0.0.1:<port>/status`，返回与 `feed.example.json` 相同的 `{ "agents": [...], "spawnLinks": [...] }` 结构即可自动定时同步。

---

## 方式六：Paperclip 生态双模式兼容（严格只读，绝不抢占 AI 入口）

OPC 与 [Paperclip](https://github.com/paperclipai/paperclip) 严格分工：**Paperclip 负责 AI 调度入口、派单与审批；OPC 只做 38F 开罗实景只读状态监测，零写请求。**

### 方案 A · 独立桌面端 / Web 自动只读发现（开箱即用）
- 启动本地 Web (`.\start.ps1`) 或便携桌面端 (`opc.exe`) 后，默认开启 `connectors.paperclip`，自动探测 `http://127.0.0.1:3100/api/health`（未运行则快速静默跳过）；
- 仅通过白名单 `GET` 拉取公司、员工、活跃任务、心跳记录、待审批与预算汇总，并把待审批/阻塞事项推送到老板桌只读提醒（附 **「去 Paperclip 处理 ↗」** 外链）；
- 如 Paperclip 开启了 Bearer 鉴权，仅在后端通过环境变量 `PAPERCLIP_TOKEN` / `PAPERCLIP_TOKEN_FILE` 或「接入配置」中的本地文件路径读取，绝不写入快照或下发前端。

### 方案 B · Paperclip 官方 UI 皮肤插件（同套 38F 开罗视觉零分叉）
- 构建即插即用的 Paperclip 官方皮肤插件包（包名 `paperclip-kairo-office`）：
  ```powershell
  pnpm run build:paperclip-plugin
  pnpm run check:release
  ```
- 将生成的 `dist-paperclip-plugin/` 本地安装到 Paperclip（或发布 npm 后直接按包名安装）：
  ```powershell
  npx paperclipai plugin install ./dist-paperclip-plugin
  # 发布到 npm 后：
  npx paperclipai plugin install paperclip-kairo-office
  ```
- 安装后自动在 Paperclip 注册 **侧边栏入口（38F 开罗观测台）**、**整页视图（支持副屏全屏打开）** 与 **Dashboard 首页迷你实时小窗**，同源直读 `/api/companies/...` 且与桌面端共享同一套 38F 美术与像素图集。
