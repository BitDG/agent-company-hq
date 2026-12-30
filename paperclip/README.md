# paperclip-kairo-office

A **2.5D Kairosoft-style 38F glass-skyscraper pixel office** read-only status monitor plugin for [Paperclip](https://github.com/paperclipai/paperclip).

> **Strictly Read-Only · Never Hijacks Your AI Entrypoint**
> This plugin only issues same-origin read-only `GET` requests to Paperclip (`/api/companies`, `agents`, `issues`, `heartbeat-runs`, `approvals`, `costs/summary`). It never creates tasks, never approves requests, and never writes to your Paperclip database. Clicking any pending approval or blocked alert opens the native Paperclip page directly.

## Install into Paperclip

```bash
npx paperclipai plugin install paperclip-kairo-office
```

Or install from a local build:

```bash
npx paperclipai plugin install ./dist-paperclip-plugin
```

## What You Get

- **3 Native Paperclip UI Slots**:
  - **Sidebar Link** (`38F 开罗观测台`)
  - **Full-Page 38F Office** (`/<company>/opc-office`, with one-click **Open Fullscreen in New Tab ↗** for a second monitor)
  - **Dashboard Widget** (compact live 38F office preview right on your Paperclip dashboard)
- **3-Tier Seamless Camera Zoom**: City Panorama → Skyscraper District → 38F Sunlit / Sunset / Night Penthouse Cutaway
- **High-Contrast Status Beacons**: Pulsing `● PC` badges for active agents and high-vis `! 阻塞` / `! 告警` beacons for blocked/failed runs, rendered crisp above the night lighting overlay
- **Multi-Company Switcher**: Switch between accessible Paperclip companies right from the top HUD capsule
- **Zero Runtime Dependencies**: Pure ESM UI entry + zero-dependency Node JSON-RPC lifecycle worker

## Want Standalone Multi-Engine + Real Desktop Mirror (`opc.exe`)?

This plugin shares 100% of its 38F Kairosoft pixel engine with the main open-source repository [**agent-company-hq**](https://github.com/BitDG/agent-company-hq). Use the portable desktop binary (`opc.exe`) or local Web server if you also want to monitor local **Codex**, **Claude Code**, **Antigravity**, **Cursor**, **OpenCode**, JSON Feeds, and the Win32 Boss Desk Real-Screen Mirror alongside Paperclip.

## License

Dual-licensed © BitDG (see [LICENSE](LICENSE) and [LICENSE-ART.md](LICENSE-ART.md)):

- **Source Code**: **MIT License**
- **Art & Visual Assets** (`ui/assets/kairo/**`, `public/assets/kairo/**`, `src-tauri/icons/**`): **Open-Source Non-Commercial Use Only** — commercial use, paid skins/packs, closed-source commercial bundling, or standalone asset resale is prohibited without prior written authorization from `BitDG`. Commercial users of the MIT source code may replace all art assets with their own licensed assets.
