"""[Claude Code Hook 实时上报脚本] 挂到 ~/.claude/settings.json 的 PreToolUse / SubagentStart / Stop 钩子上。

严格只读脱敏：仅提取 session_id、cwd、tool_name 与 agent 名称，绝不读取提示词正文或敏感环境变量。
优先推送本地 HTTP (4330 / 4329)，离线时自动降级写入 ~/.agent-company-hq/feeds/claude-hook-*.json。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from integrations.python.agent_hq_reporter import AgentHQReporter


def main() -> int:
    parser = argparse.ArgumentParser(description="Claude Code Hook -> OPC 项目上报器")
    parser.add_argument("--state", choices=["active", "recent", "idle", "alert"], default="active")
    parser.add_argument("--agent-id", default="", help="可选固定 Agent ID；留空按 hook 载荷自动推断")
    args = parser.parse_args()

    raw_stdin = ""
    if not sys.stdin.isatty():
        raw_stdin = sys.stdin.read()

    hook_data: dict[str, object] = {}
    if raw_stdin.strip():
        try:
            parsed = json.loads(raw_stdin)
            if isinstance(parsed, dict):
                hook_data = parsed
        except json.JSONDecodeError:
            pass

    cwd = str(hook_data.get("cwd") or "").replace("\\", "/")
    project = Path(cwd).name if cwd else "claude-workspace"
    tool_name = str(hook_data.get("tool_name") or "").strip()
    subagent_name = str(hook_data.get("agent_name") or hook_data.get("subagent_type") or "").strip()

    agent_id = args.agent_id.strip() or (subagent_name.lower().replace(" ", "-") if subagent_name else "claude-lead")
    display_name = subagent_name or "Claude Code"
    bubble = f"调用 {tool_name}" if (tool_name and args.state == "active") else ("待命" if args.state != "active" else f"{project} 编码中")

    reporter = AgentHQReporter()
    reporter.heartbeat(
        agent_id=agent_id,
        name=display_name,
        role_title="Claude Code Hook Live Agent",
        sprite_id="char_uiux" if subagent_name else "char_chief",
        work_state=args.state,
        bubble_text=bubble,
        current_project=project,
        model="claude-code",
        session_title=f"Claude · {project} ({tool_name or args.state})",
        spawn_from="claude-lead" if (subagent_name and agent_id != "claude-lead") else None,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
