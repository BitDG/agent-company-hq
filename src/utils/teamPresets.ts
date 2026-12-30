import type { CustomAgentConfig, TeamConfig } from '../types/hq';

export interface TeamPresetOption {
  id: string;
  label: string;
  desc: string;
  mode: TeamConfig['mode'];
  companyName: string;
  agents: CustomAgentConfig[];
}

// [一键团队预设库] 供下载用户在 5 秒内切换常见 AI 多 Agent 团队编制
export const TEAM_PRESET_OPTIONS: ReadonlyArray<TeamPresetOption> = [
  {
    id: 'auto_discover',
    label: '自动探测本机团队',
    desc: '自动识别 Claude Code / Codex / Cursor / OpenCode 本地角色与外部推送',
    mode: 'auto',
    companyName: '',
    agents: [],
  },
  {
    id: 'fullstack_dev',
    label: '通用 AI 研发小队 (6人)',
    desc: '总控架构 / 前端 / 后端 / UI 设计 / QA 验收 / DevOps 运维',
    mode: 'custom',
    companyName: 'AI Fullstack Studio · HQ',
    agents: [
      {
        id: 'tech-lead',
        name: '架构总控',
        roleTitle: 'Tech Lead · 需求拆解、架构设计与任务派发',
        department: 'executive',
        room: 'main_hall',
        lineBadge: 'LEAD',
        spriteId: 'char_chief',
        codexRole: 'architect_task',
        matchRoles: ['architect_task', 'chief_orchestrator', 'lead', 'planner'],
        matchProjects: [],
        matchKeywords: ['架构', '设计', 'plan', 'architect', 'spec'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['先定契约再写实现，禁止无计划扩散范围'],
        managedProjects: [],
      },
      {
        id: 'frontend-dev',
        name: '前端工程师',
        roleTitle: 'Frontend Engineer · React/Vue、组件交互与样式',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'FE',
        spriteId: 'char_uiux',
        codexRole: 'frontend_dev',
        matchRoles: ['frontend', 'frontend_dev', 'design_task', 'ui_ux_craft'],
        matchProjects: [],
        matchKeywords: ['前端', 'ui', 'react', 'vue', 'css', '组件', 'frontend'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['严格 TypeScript 类型，禁止硬编码样式'],
        managedProjects: [],
      },
      {
        id: 'backend-dev',
        name: '后端工程师',
        roleTitle: 'Backend Engineer · API、数据库、脚本与任务编排',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'BE',
        spriteId: 'char_liveops',
        codexRole: 'backend_dev',
        matchRoles: ['backend', 'backend_dev', 'complex_task'],
        matchProjects: [],
        matchKeywords: ['后端', 'api', 'server', 'sql', 'python', 'rust', 'go', 'backend'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['所有边界输入必须做严格 Schema 校验'],
        managedProjects: [],
      },
      {
        id: 'visual-designer',
        name: '视觉设计师',
        roleTitle: 'Visual Designer · 概念图、图标、插画与品牌视觉',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'ART',
        spriteId: 'char_visual',
        codexRole: 'media_task',
        matchRoles: ['designer', 'media_task', 'visual_art_3d'],
        matchProjects: [],
        matchKeywords: ['设计', '美术', 'icon', 'logo', '画', '生图', 'art'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['动笔前先锁定风格参考与尺寸规格'],
        managedProjects: [],
      },
      {
        id: 'qa-reviewer',
        name: '独立 QA 审查',
        roleTitle: 'QA Verifier · 单测、端到端回归与独立代码审查',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'QA',
        spriteId: 'char_qa',
        codexRole: 'verifier_task',
        matchRoles: ['qa', 'reviewer', 'verifier_task', 'qa_release_verifier', 'lean_reviewer'],
        matchProjects: [],
        matchKeywords: ['测试', '验收', '审查', 'review', 'test', 'qa', 'bug'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['审执分离，无实测证据不得放行'],
        managedProjects: [],
      },
      {
        id: 'devops-ops',
        name: '运维部署官',
        roleTitle: 'DevOps & Infra · CI/CD、Docker、发布与环境排障',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'OPS',
        spriteId: 'char_infra',
        codexRole: 'diagnostic_task',
        matchRoles: ['devops', 'ops', 'diagnostic_task', 'infra_nas_ops'],
        matchProjects: [],
        matchKeywords: ['部署', 'docker', 'ci', 'build', '运维', '环境', 'deploy'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: ['禁止将密钥写入日志或配置文件'],
        managedProjects: [],
      },
    ],
  },
  {
    id: 'content_research',
    label: '内容与调研小队 (5人)',
    desc: '总编 / 情报调研 / 主笔写作 / 视觉配图 / 事实审校',
    mode: 'custom',
    companyName: 'AI Content & Research Lab · HQ',
    agents: [
      {
        id: 'editor-chief',
        name: '总编策划',
        roleTitle: 'Chief Editor · 选题立项、受众策略与排期把控',
        department: 'executive',
        room: 'main_hall',
        lineBadge: 'ED',
        spriteId: 'char_chief',
        codexRole: 'editor_chief',
        matchRoles: ['editor', 'editor_chief', 'chief_orchestrator'],
        matchProjects: [],
        matchKeywords: ['选题', '大纲', '策略', 'plan', 'outline'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'deep-researcher',
        name: '情报研究员',
        roleTitle: 'Researcher · 竞品分析、资料检索与证据汇总',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'RES',
        spriteId: 'char_strategy',
        codexRole: 'researcher',
        matchRoles: ['researcher', 'explorer', 'evaluator_task'],
        matchProjects: [],
        matchKeywords: ['调研', '研究', '竞品', 'research', 'search', 'analysis'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'lead-writer',
        name: '内容主笔',
        roleTitle: 'Writer · 长文撰写、脚本创作与多平台改写',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'WR',
        spriteId: 'char_curator',
        codexRole: 'writer',
        matchRoles: ['writer', 'copywriter'],
        matchProjects: [],
        matchKeywords: ['写作', '文案', '剧本', 'write', 'draft', 'article'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'media-artist',
        name: '视觉配图官',
        roleTitle: 'Visual Artist · 封面图、分镜插画与视频素材',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'VIS',
        spriteId: 'char_visual',
        codexRole: 'media_task',
        matchRoles: ['artist', 'media_task'],
        matchProjects: [],
        matchKeywords: ['配图', '封面', '分镜', '视频', 'image', 'video'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'fact-checker',
        name: '事实审校官',
        roleTitle: 'Fact Checker · 逻辑复核、去 AI 味与发布终审',
        department: 'core_ops',
        room: 'main_hall',
        lineBadge: 'CHK',
        spriteId: 'char_qa',
        codexRole: 'verifier_task',
        matchRoles: ['checker', 'reviewer', 'verifier_task'],
        matchProjects: [],
        matchKeywords: ['审校', '核查', '润色', 'review', 'fact'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
    ],
  },
  {
    id: 'indie_game',
    label: '独立游戏工作室 (6人)',
    desc: '制作人 + 策划 / 美术 / 程序 / 音效 / QA（入驻独立工作室）',
    mode: 'custom',
    companyName: 'Indie Game AI Studio · HQ',
    agents: [
      {
        id: 'producer',
        name: '游戏制作人',
        roleTitle: 'Producer · 里程碑排期、Steam/TapTap 发行与总控',
        department: 'executive',
        room: 'main_hall',
        lineBadge: 'PM',
        spriteId: 'char_chief',
        codexRole: 'producer',
        matchRoles: ['producer', 'chief_orchestrator'],
        matchProjects: [],
        matchKeywords: ['发行', 'steam', 'taptap', '里程碑', 'pv'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'game-designer',
        name: '玩法策划',
        roleTitle: 'Game Designer · 核心循环、数值平衡与关卡设计',
        department: 'game_studio',
        room: 'game_studio',
        lineBadge: 'GD',
        spriteId: 'char_game_b',
        codexRole: 'game_designer',
        matchRoles: ['designer', 'game_designer'],
        matchProjects: [],
        matchKeywords: ['策划', '数值', '关卡', '剧情', '配表'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'game-artist',
        name: '美术 2D/3D',
        roleTitle: 'Game Artist · 角色立绘、像素动画、3D 建模与材质',
        department: 'game_studio',
        room: 'game_studio',
        lineBadge: 'ART',
        spriteId: 'char_game_c',
        codexRole: 'media_task',
        matchRoles: ['artist', 'media_task'],
        matchProjects: [],
        matchKeywords: ['立绘', '模型', '贴图', '动画', '美术', '3d'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'game-engineer',
        name: '引擎程序',
        roleTitle: 'Gameplay Engineer · Godot / Unity / Unreal 核心代码',
        department: 'game_studio',
        room: 'game_studio',
        lineBadge: 'DEV',
        spriteId: 'char_game_d',
        codexRole: 'complex_task',
        matchRoles: ['engineer', 'gamedev', 'complex_task'],
        matchProjects: [],
        matchKeywords: ['战斗', '引擎', 'godot', 'unity', 'shader', '代码'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'game-audio',
        name: '音效与 UI',
        roleTitle: 'UI & Audio · HUD 交互、BGM 与战斗打击音效',
        department: 'game_studio',
        room: 'game_studio',
        lineBadge: 'UX',
        spriteId: 'char_gamedev',
        codexRole: 'design_task',
        matchRoles: ['audio', 'ui', 'design_task'],
        matchProjects: [],
        matchKeywords: ['ui', 'hud', '音效', 'bgm', '音频'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
      {
        id: 'game-qa',
        name: '游戏 QA 验收',
        roleTitle: 'Game QA · 实机录屏、帧率性能与回归测试',
        department: 'game_studio',
        room: 'game_studio',
        lineBadge: 'QA',
        spriteId: 'char_game_e',
        codexRole: 'verifier_task',
        matchRoles: ['qa', 'verifier_task'],
        matchProjects: [],
        matchKeywords: ['验收', 'qa', '帧率', 'gif', '测试'],
        profilePath: '',
        lessonsPath: '',
        hardRedlines: [],
        managedProjects: [],
      },
    ],
  },
];

export interface IntegrationSnippetTab {
  id: 'curl' | 'python' | 'node' | 'claude_hook' | 'json_feed';
  label: string;
  subtitle: string;
  code: string;
}

// [外部框架接入代码片段生成器] 根据当前真实端口与本地 Feed 目录动态生成即贴即用示例
export function buildIntegrationSnippets(
  ingestUrl: string,
  feedsDir: string,
): ReadonlyArray<IntegrationSnippetTab> {
  const endpoint = ingestUrl || 'http://127.0.0.1:4329/api/v1/heartbeat';
  const baseApi = endpoint.replace(/\/api\/v1\/heartbeat$/, '');
  const cleanFeeds = feedsDir || '~/.agent-company-hq/feeds';

  return [
    {
      id: 'curl',
      label: 'cURL / REST',
      subtitle: '任意语言 1 条命令点亮办公室小人（兼容 CrewAI / n8n / Dify / Shell）',
      code: `curl -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "backend-dev",
    "name": "后端工程师",
    "roleTitle": "FastAPI & DB Worker",
    "room": "main_hall",
    "spriteId": "char_liveops",
    "workState": "active",
    "bubbleText": "正在重构支付接口",
    "currentProject": "my-saas",
    "tokensUsed": 28400,
    "spawnFromAgentId": "tech-lead"
  }'`,
    },
    {
      id: 'python',
      label: 'Python SDK',
      subtitle: '零依赖接入 CrewAI / LangGraph / AutoGen / OpenAI Agents SDK（见 integrations/python/agent_hq_reporter.py）',
      code: `from integrations.python.agent_hq_reporter import AgentHQReporter

reporter = AgentHQReporter(endpoint="${baseApi}")

# 方式 1：单次心跳上报（自动支持 HTTP 失败回退零端口 JSON 文件投递）
reporter.heartbeat(
    agent_id="researcher-1",
    name="情报研究员",
    role_title="LangGraph Research Node",
    sprite_id="char_strategy",
    work_state="active",
    bubble_text="检索竞品财报中",
    current_project="market-report",
    tokens_used=15200,
)

# 方式 2：with 上下文自动上报 active -> recent 与子派单连线
with reporter.track("writer-1", name="主笔", project="market-report", spawn_from="researcher-1"):
    run_my_agent_task()`,
    },
    {
      id: 'node',
      label: 'Node / TS',
      subtitle: 'Node 18+ 零依赖接入 Mastra / Vercel AI SDK / OpenClaw（见 integrations/node/agent_hq_reporter.mjs）',
      code: `await fetch("${baseApi}/api/v1/snapshot/push", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    source: "my-node-team",
    agents: [
      {
        agentId: "planner",
        name: "规划 Agent",
        spriteId: "char_chief",
        workState: "active",
        currentProject: "web-app",
        bubbleText: "拆解功能子任务",
      },
      {
        agentId: "coder",
        name: "编码 Agent",
        spriteId: "char_uiux",
        workState: "active",
        currentProject: "web-app",
        bubbleText: "实现登录页组件",
        spawnFromAgentId: "planner",
      },
    ],
  }),
});`,
    },
    {
      id: 'claude_hook',
      label: 'Claude Hooks',
      subtitle: '放入 ~/.claude/settings.json，让 Claude Code 每次调工具与起子代理时实时驱动办公室像素动画',
      code: `{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "python <agent-company-hq路径>/integrations/claude-code/hook_reporter.py --state active"
          }
        ]
      }
    ],
    "Stop": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "python <agent-company-hq路径>/integrations/claude-code/hook_reporter.py --state recent"
          }
        ]
      }
    ]
  }
}`,
    },
    {
      id: 'json_feed',
      label: '零端口 JSON 文件',
      subtitle: `无需开任何网络端口！直接把 JSON 写入 ${cleanFeeds}/my-team.json 即可实时显示`,
      code: `// 保存到: ${cleanFeeds}/my-team.json
{
  "source": "my-local-agents",
  "agents": [
    {
      "agentId": "analyst-01",
      "name": "数据分析官",
      "roleTitle": "Daily Metrics & BI Agent",
      "room": "main_hall",
      "spriteId": "char_strategy",
      "workState": "active",
      "bubbleText": "正在生成今日漏斗报表",
      "currentProject": "growth-bi",
      "tokensUsed": 18500
    }
  ],
  "spawnLinks": []
}`,
    },
  ];
}
