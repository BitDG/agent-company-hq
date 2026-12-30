# OPC 项目 · 2.5D 开罗观测台

<!-- [语义锚点] OPC 项目（便携桌面产物 opc.exe + Paperclip 官方只读皮肤插件 paperclip-kairo-office）：跨 Codex、Claude Code、Antigravity、Cursor、OpenCode、Paperclip 与 CrewAI/LangGraph/AutoGen 等外部多代理团队的 2.5D 开罗像素状态检查观测台 -->

## 核心特性
- **正宗开罗 2.5D 阳光像素切片舞台**：三分房像素沙盘 + 13 套多帧像素员工（坐姿敲码、四向走动、喝咖啡、打盹）+ 银渐层吉祥物 + 自动/晴日/晚霞/深夜三段光影，**支持任意自定义/外部 Agent 自动分配空位入座**。
- **开箱即用 · 多引擎原生观测（零伪造、零锁库）**：
  - **Codex**：只读 `~/.codex/state_5.sqlite`、`thread_spawn_edges`、`agents/*.toml`、`skills`、`config.toml` MCP；
  - **Antigravity（反重力）**：只读 `brain/*/transcript.jsonl`、`skills`、`mcp_config.json`（跳过 `statev2.sqlite`）；
  - **Claude Code**：只读 `~/.claude/projects/*/*.jsonl`、`agents/*.md`、`skills` 与 `.mcp.json`；
  - **Cursor / OpenCode**：只读 `~/.cursor/mcp.json`、`skills` 及工作区 `.cursor/agents/*.md`、`.opencode/agent/*.md`；
  - **Paperclip（方案 A + 方案 B）**：本地桌面/Web 自动只读探测 `:3100` 白名单 `GET`（零写入、绝不抢占 AI 入口），另支持 `pnpm run build:paperclip-plugin` 打包为 Paperclip 官方 UI 插件（侧边栏整页 / 首页实时小窗），与桌面端 100% 共享同一套 38F 开罗美术与高对比度活跃/阻塞状态微标。
- **5 种通用外部接入接口（下载即可接你自己的 Agent 团队）**：
  1. **可视化「接入配置」中心 + `team.config.json`**：内置一键预设模板、可视化增删员工/选像素形象/配归因规则、JSON 导入导出；
  2. **自动发现模式 (`mode: "auto"`)**：无配置启动即自动发现本机 Claude / Codex / Cursor / OpenCode 角色；
  3. **本地 HTTP Push API (`POST /api/v1/heartbeat` & `/api/v1/snapshot/push`)**：Web (`:4329`) 与便携单文件 `.exe` (`:4330`) 均内置回环接收接口；
  4. **零端口本地 JSON Feed (`~/.agent-company-hq/feeds/*.json`)**：无需开端口，任意脚本写 JSON 文件即可驱动办公室动画；
  5. **外部只读 HTTP Pull 轮询**：定时拉取自建 CrewAI / LangGraph / OpenClaw 状态接口。
- **开箱即用零依赖 SDK**：内置 [Python SDK](integrations/python/agent_hq_reporter.py)、[Node.js SDK](integrations/node/agent_hq_reporter.mjs)、[Claude Code Hook](integrations/claude-code/hook_reporter.py) 与完整 [通用接入指南](docs/INTEGRATION_GUIDE.md)。
- **绝对安全边界**：仅绑定 `127.0.0.1`；绝不读取密钥/环境变量；MCP 严格白名单脱敏；文档阅读器强制白名单 ID 防路径穿越。

## 启动与构建方式

```powershell
# 0. 安装前端与 Python 后端依赖（首次运行）
pnpm install
pip install -r requirements.txt

# 1. 先构建前端静态资产（dist/，Web 服务与桌面端共用）
pnpm run build

# 2. 启动本地 Web 服务（默认 http://127.0.0.1:4329，需先存在 dist/）
.\start.ps1

# 3. 编译纯 Rust (Tauri v2) 单文件便携桌面端（含内置 :4330 外部接入服务）
# 注：便携桌面端首次启动默认注册开机自启，可在系统托盘菜单随时关闭
.\build-desktop.ps1 -RunTests

# 4. 构建并预检 Paperclip 官方只读皮肤插件包（dist-paperclip-plugin/）
pnpm run build:paperclip-plugin
pnpm run check:release

# 5. 运行 Python 后端单测 & Python/Rust 1:1 契约对账
pytest -v
python tools/verify_rust_vs_python.py
python tools/verify_paperclip_host.py --verify-rust-parity
```

## 开源与授权协议

本项目采用**代码与美术分离的双重授权**（详见 [LICENSE](LICENSE) 与 [LICENSE-ART.md](LICENSE-ART.md)）：

- **源代码**：采用 **MIT License** 开源，可自由学习、修改、分发与合规商用；
- **美术与视觉素材**（`public/assets/kairo/**`、`ui/assets/kairo/**`、`src-tauri/icons/**` 及其衍生贴图）：**仅限开源与个人非商用**，未经作者 `BitDG` 书面授权禁止用于任何商业产品、付费皮肤、SaaS 打包、商业推广或素材转售。商业项目如需使用 MIT 源代码，完整替换上述路径下的美术素材即可。
