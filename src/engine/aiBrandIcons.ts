// [知名 AI 品牌矢量图标库] 单真值来源：同时驱动 38F 画布头顶高对比图标微标（Canvas 离屏缓存）与全界面 React 组件，零外部依赖、离线可用

import type { EngineId } from '../types/hq';

export type AiBrandId =
  | 'antigravity'
  | 'codex'
  | 'openai'
  | 'claude'
  | 'gemini'
  | 'cursor'
  | 'copilot'
  | 'deepseek'
  | 'qwen'
  | 'kimi'
  | 'grok'
  | 'windsurf'
  | 'opencode'
  | 'paperclip'
  | 'cline'
  | 'ollama'
  | 'llama'
  | 'mistral'
  | 'perplexity'
  | 'glm'
  | 'doubao'
  | 'minimax'
  | 't3'
  | 'agent-os'
  | 'custom_push'
  | 'json_feed'
  | 'http_pull';

export interface AiBrandMeta {
  id: AiBrandId;
  name: string;
  shortName: string;
  vendor: string;
  category: 'ide_agent' | 'foundation_model' | 'protocol';
  /** 画布状态气泡外圈描边高亮色 */
  accent: string;
  /** 实时运行呼吸灯主色 */
  dot: string;
  /** 地面等距呼吸环 RGB（"r, g, b"） */
  floorRgb: string;
  /** 徽章深色内底色（保证浅色/彩色图标在晴日与深夜均清晰突出） */
  badgeBg: string;
  /** 内部 24×24 SVG 图形（仅含 <defs>/<path>/<circle>/<rect>/<polygon> 等节点） */
  svgBody: string;
}

// 经典 OpenAI / Codex 六瓣交织涡旋花环路径生成器（避免冗长重复坐标，保证几何 6 路旋转绝对精准）
function buildOpenAiBlossomSvg(strokeColor: string): string {
  const petals: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = i * 60;
    petals.push(
      `<path d="M12 7.6 L12 3.7 A3.1 3.1 0 0 1 17.3 5.5 L14.8 9.8" fill="none" stroke="${strokeColor}" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" transform="rotate(${angle} 12 12)"/>`,
    );
  }
  return petals.join('');
}

// 经典 Anthropic Claude 暖橙放射星芒路径生成器
function buildClaudeSparkSvg(color: string): string {
  const rays: string[] = [];
  const angles = [0, 32, 66, 98, 130, 165, 198, 232, 265, 298, 330];
  angles.forEach((deg, idx) => {
    const len = idx % 2 === 0 ? 8.3 : 6.7;
    const width = idx % 2 === 0 ? 2.05 : 1.55;
    rays.push(
      `<line x1="12" y1="12" x2="12" y2="${(12 - len).toFixed(1)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" transform="rotate(${deg} 12 12)"/>`,
    );
  });
  return `${rays.join('')}<circle cx="12" cy="12" r="2.3" fill="${color}"/>`;
}

// 经典阿里通义千问 Qwen 六瓣回旋星轮
function buildQwenSwirlSvg(color: string): string {
  const arms: string[] = [];
  for (let i = 0; i < 6; i++) {
    arms.push(
      `<path d="M12 10.2 C12.4 6.2 15.6 4.1 17.7 5.7 C15.2 6.8 14.3 8.9 13.7 11" fill="${color}" transform="rotate(${i * 60} 12 12)"/>`,
    );
  }
  return `${arms.join('')}<circle cx="12" cy="12" r="2.2" fill="#ffffff" fill-opacity="0.92"/>`;
}

export const AI_BRAND_REGISTRY: Record<AiBrandId, AiBrandMeta> = {
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    shortName: 'AGY',
    vendor: 'Google',
    category: 'ide_agent',
    accent: '#c084fc',
    dot: '#38e58d',
    floorRgb: '192, 132, 252',
    badgeBg: '#12182b',
    // Google Antigravity 标志性彩色流光悬浮拱标（饱满流线 A 形反重力弧拱）
    svgBody: `
      <defs>
        <linearGradient id="agy-grad" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34a853"/>
          <stop offset="30%" stop-color="#fbbc05"/>
          <stop offset="62%" stop-color="#4285f4"/>
          <stop offset="100%" stop-color="#ea4335"/>
        </linearGradient>
      </defs>
      <path d="M4.3 19.3 C7.0 11.4 9.2 4.3 12 4.3 C14.8 4.3 17.0 11.4 19.7 19.3 C17.4 17.1 15.1 15.6 12 15.6 C8.9 15.6 6.6 17.1 4.3 19.3 Z" fill="url(#agy-grad)" fill-opacity="0.22" stroke="url(#agy-grad)" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },

  codex: {
    id: 'codex',
    name: 'Codex',
    shortName: 'Codex',
    vendor: 'OpenAI',
    category: 'ide_agent',
    accent: '#38bdf8',
    dot: '#38e58d',
    floorRgb: '56, 229, 141',
    badgeBg: '#0d1b2a',
    svgBody: buildOpenAiBlossomSvg('#38e58d'),
  },

  openai: {
    id: 'openai',
    name: 'OpenAI / ChatGPT',
    shortName: 'OpenAI',
    vendor: 'OpenAI',
    category: 'foundation_model',
    accent: '#10a37f',
    dot: '#34d399',
    floorRgb: '16, 163, 127',
    badgeBg: '#0c1f1a',
    svgBody: buildOpenAiBlossomSvg('#f8fafc'),
  },

  claude: {
    id: 'claude',
    name: 'Claude',
    shortName: 'Claude',
    vendor: 'Anthropic',
    category: 'ide_agent',
    accent: '#fb923c',
    dot: '#fde047',
    floorRgb: '251, 146, 60',
    badgeBg: '#24140d',
    svgBody: buildClaudeSparkSvg('#f58a4b'),
  },

  gemini: {
    id: 'gemini',
    name: 'Gemini',
    shortName: 'Gemini',
    vendor: 'Google',
    category: 'foundation_model',
    accent: '#60a5fa',
    dot: '#a78bfa',
    floorRgb: '96, 165, 250',
    badgeBg: '#111830',
    svgBody: `
      <defs>
        <linearGradient id="gem-grad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#4285f4"/>
          <stop offset="52%" stop-color="#9b72cb"/>
          <stop offset="100%" stop-color="#f472b6"/>
        </linearGradient>
      </defs>
      <path d="M12 2.4 C12.9 7.8 16.2 11.1 21.6 12 C16.2 12.9 12.9 16.2 12 21.6 C11.1 16.2 7.8 12.9 2.4 12 C7.8 11.1 11.1 7.8 12 2.4 Z" fill="url(#gem-grad)"/>
      <circle cx="12" cy="12" r="1.4" fill="#ffffff" fill-opacity="0.9"/>
    `,
  },

  cursor: {
    id: 'cursor',
    name: 'Cursor',
    shortName: 'Cursor',
    vendor: 'Anysphere',
    category: 'ide_agent',
    accent: '#93c5fd',
    dot: '#60a5fa',
    floorRgb: '96, 165, 250',
    badgeBg: '#111318',
    // Cursor 标志性等距 3D 立方体与立体折面光标
    svgBody: `
      <polygon points="12,2.5 20.3,7.2 20.3,16.8 12,21.5 3.7,16.8 3.7,7.2" fill="#27272a" stroke="#e4e4e7" stroke-width="1.3" stroke-linejoin="round"/>
      <polygon points="12,2.5 20.3,7.2 12,12 3.7,7.2" fill="#f4f4f5"/>
      <polygon points="12,12 20.3,7.2 12,21.5" fill="#a1a1aa"/>
      <polygon points="12,12 3.7,7.2 12,21.5" fill="#52525b"/>
      <polygon points="12,6.4 16.8,9.2 12,17.2" fill="#ffffff"/>
    `,
  },

  copilot: {
    id: 'copilot',
    name: 'GitHub Copilot',
    shortName: 'Copilot',
    vendor: 'GitHub',
    category: 'ide_agent',
    accent: '#7dd3fc',
    dot: '#38bdf8',
    floorRgb: '56, 189, 248',
    badgeBg: '#0f172a',
    // GitHub Copilot 标志性飞行员护目镜与机甲耳罩
    svgBody: `
      <path d="M5.2 11.5 C5.2 6.8 8 4.4 12 4.4 C16 4.4 18.8 6.8 18.8 11.5" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round"/>
      <rect x="3.5" y="9.2" width="17" height="8.4" rx="4.2" fill="#1e293b" stroke="#e2e8f0" stroke-width="1.6"/>
      <rect x="6.5" y="11.4" width="4.4" height="4" rx="1.6" fill="#38bdf8"/>
      <rect x="13.1" y="11.4" width="4.4" height="4" rx="1.6" fill="#38bdf8"/>
      <path d="M9.6 18.8 Q12 20.2 14.4 18.8" fill="none" stroke="#cbd5e1" stroke-width="1.5" stroke-linecap="round"/>
    `,
  },

  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    vendor: 'DeepSeek',
    category: 'foundation_model',
    accent: '#60a5fa',
    dot: '#3b82f6',
    floorRgb: '77, 107, 254',
    badgeBg: '#0c1638',
    // DeepSeek 标志性深海蓝跃水微笑鲸鱼
    svgBody: `
      <path d="M4.2 13.6 C4.4 8.7 8.4 6.1 13.3 6.8 C16.3 7.2 18.2 9.1 19 11.5 C19.8 10.6 20.7 9.2 21.2 8.2 C21.5 10.4 20.8 12.6 19.3 13.8 C18.2 16.9 14.6 18.8 10.4 18.4 C6.9 18 4.1 16.3 4.2 13.6 Z" fill="#4d6bfe"/>
      <path d="M7.6 14.6 C9.6 16.3 13.3 16.6 15.8 14.9" fill="none" stroke="#e0f2fe" stroke-width="1.35" stroke-linecap="round"/>
      <circle cx="9.2" cy="11.3" r="1.25" fill="#ffffff"/>
      <path d="M12.5 5.4 C13 4.1 14.4 3.8 14.9 4.9" fill="none" stroke="#93c5fd" stroke-width="1.35" stroke-linecap="round"/>
    `,
  },

  qwen: {
    id: 'qwen',
    name: 'Qwen 通义千问',
    shortName: 'Qwen',
    vendor: 'Alibaba',
    category: 'foundation_model',
    accent: '#a78bfa',
    dot: '#818cf8',
    floorRgb: '129, 140, 248',
    badgeBg: '#181436',
    svgBody: buildQwenSwirlSvg('#a78bfa'),
  },

  kimi: {
    id: 'kimi',
    name: 'Kimi',
    shortName: 'Kimi',
    vendor: 'Moonshot AI',
    category: 'foundation_model',
    accent: '#38bdf8',
    dot: '#e0f2fe',
    floorRgb: '56, 189, 248',
    badgeBg: '#0b1020',
    // Kimi 标志性锐利几何 K + 右上闪耀星点
    svgBody: `
      <path d="M6.4 5.5 V18.5 M6.4 12.6 L14.4 6.2 M10.2 10.2 L16.2 18.5" fill="none" stroke="#f8fafc" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M18.4 4.2 L19.1 6.1 L21 6.8 L19.1 7.5 L18.4 9.4 L17.7 7.5 L15.8 6.8 L17.7 6.1 Z" fill="#38bdf8"/>
    `,
  },

  grok: {
    id: 'grok',
    name: 'Grok',
    shortName: 'Grok',
    vendor: 'xAI',
    category: 'foundation_model',
    accent: '#e2e8f0',
    dot: '#f8fafc',
    floorRgb: '226, 232, 240',
    badgeBg: '#09090b',
    // xAI Grok 标志性黑洞圆环 + 斜向穿透高速光轨
    svgBody: `
      <path d="M16.8 8.2 A6.3 6.3 0 1 0 18 13.8" fill="none" stroke="#f8fafc" stroke-width="2.2" stroke-linecap="round"/>
      <line x1="6.2" y1="18.4" x2="19.2" y2="4.8" stroke="#f8fafc" stroke-width="2.3" stroke-linecap="round"/>
      <circle cx="17.8" cy="14.2" r="1.4" fill="#38bdf8"/>
    `,
  },

  windsurf: {
    id: 'windsurf',
    name: 'Windsurf',
    shortName: 'Windsurf',
    vendor: 'Codeium',
    category: 'ide_agent',
    accent: '#2dd4bf',
    dot: '#34d399',
    floorRgb: '45, 212, 191',
    badgeBg: '#082026',
    // Windsurf 标志性青绿双层冲浪浪花 W
    svgBody: `
      <defs>
        <linearGradient id="ws-grad" x1="3" y1="6" x2="21" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2dd4bf"/>
          <stop offset="100%" stop-color="#38bdf8"/>
        </linearGradient>
      </defs>
      <path d="M3.5 15.8 C5.5 8.5 8.5 7.2 10.6 13.5 C12.4 7.5 15.6 6.8 17.8 13.2 C18.8 10.5 19.7 8.4 20.8 6.8" fill="none" stroke="url(#ws-grad)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M5.2 18.6 C9.5 17.4 14.5 17.4 19.2 15.6" fill="none" stroke="#99f6e4" stroke-width="1.6" stroke-linecap="round"/>
    `,
  },

  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    shortName: 'OpenCode',
    vendor: 'OpenCode',
    category: 'ide_agent',
    accent: '#6ee7b7',
    dot: '#34d399',
    floorRgb: '52, 211, 153',
    badgeBg: '#0d1c19',
    // OpenCode 标志性双层像素方框终端标
    svgBody: `
      <rect x="4" y="4.5" width="16" height="15" rx="2.4" fill="none" stroke="#e2e8f0" stroke-width="2.1"/>
      <rect x="8.2" y="8.6" width="7.6" height="6.8" rx="1" fill="#34d399"/>
      <rect x="10.4" y="10.6" width="3.2" height="2.8" fill="#0d1c19"/>
    `,
  },

  paperclip: {
    id: 'paperclip',
    name: 'Paperclip',
    shortName: 'Paperclip',
    vendor: 'Paperclip',
    category: 'ide_agent',
    accent: '#818cf8',
    dot: '#38e58d',
    floorRgb: '129, 140, 248',
    badgeBg: '#161632',
    // Paperclip 标志性倾斜双环回形针
    svgBody: `
      <defs>
        <linearGradient id="pc-grad" x1="5" y1="19" x2="19" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#818cf8"/>
          <stop offset="100%" stop-color="#38e58d"/>
        </linearGradient>
      </defs>
      <path d="M16.8 8.2 L9.5 15.5 A2.6 2.6 0 0 1 5.8 11.8 L13.8 3.8 A4.2 4.2 0 0 1 19.8 9.8 L11.4 18.2 A5.4 5.4 0 0 1 3.8 10.6 L10.8 3.6" fill="none" stroke="url(#pc-grad)" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },

  cline: {
    id: 'cline',
    name: 'Cline',
    shortName: 'Cline',
    vendor: 'Cline',
    category: 'ide_agent',
    accent: '#38bdf8',
    dot: '#a78bfa',
    floorRgb: '56, 189, 248',
    badgeBg: '#111827',
    // Cline 标志性极客机器人双眸与天线
    svgBody: `
      <line x1="12" y1="3.4" x2="12" y2="6.6" stroke="#a78bfa" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="12" cy="3.2" r="1.4" fill="#38bdf8"/>
      <rect x="4.5" y="7" width="15" height="12" rx="3.4" fill="#1e293b" stroke="#e2e8f0" stroke-width="1.7"/>
      <circle cx="9.2" cy="12.8" r="1.8" fill="#38bdf8"/>
      <circle cx="14.8" cy="12.8" r="1.8" fill="#38bdf8"/>
    `,
  },

  ollama: {
    id: 'ollama',
    name: 'Ollama',
    shortName: 'Ollama',
    vendor: 'Ollama',
    category: 'foundation_model',
    accent: '#e2e8f0',
    dot: '#f8fafc',
    floorRgb: '226, 232, 240',
    badgeBg: '#18181b',
    // Ollama 标志性极简白羊驼双耳剪影
    svgBody: `
      <path d="M8.4 9.5 C7.6 6.2 8.2 4.2 9.5 4.2 C10.6 4.2 10.9 6.3 10.9 8.4 H13.1 C13.1 6.3 13.4 4.2 14.5 4.2 C15.8 4.2 16.4 6.2 15.6 9.5 C17.5 10.8 18.2 13.2 17.6 15.8 C17 18.2 14.9 19.6 12 19.6 C9.1 19.6 7 18.2 6.4 15.8 C5.8 13.2 6.5 10.8 8.4 9.5 Z" fill="#f8fafc"/>
      <circle cx="9.8" cy="13.2" r="1.15" fill="#18181b"/>
      <circle cx="14.2" cy="13.2" r="1.15" fill="#18181b"/>
      <ellipse cx="12" cy="15.8" rx="1.6" ry="1.1" fill="#18181b"/>
    `,
  },

  llama: {
    id: 'llama',
    name: 'Meta Llama',
    shortName: 'Llama',
    vendor: 'Meta',
    category: 'foundation_model',
    accent: '#38bdf8',
    dot: '#60a5fa',
    floorRgb: '6, 104, 225',
    badgeBg: '#0a1936',
    // Meta 标志性蓝光无穷大 ∞ 丝带
    svgBody: `
      <defs>
        <linearGradient id="meta-grad" x1="3" y1="12" x2="21" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0668e1"/>
          <stop offset="100%" stop-color="#38bdf8"/>
        </linearGradient>
      </defs>
      <path d="M4.2 14.6 C4.2 9.4 6.7 6.8 8.8 6.8 C10.6 6.8 11.8 9.2 13.2 12.2 C14.5 14.8 15.8 17.2 17.4 17.2 C19.1 17.2 20 15.4 20 12.8 C20 9.1 17.9 6.8 15.8 6.8 C14.1 6.8 12.8 8.9 11.5 11.6 C10.2 14.4 8.7 17.2 6.8 17.2 C5.1 17.2 4.2 16 4.2 14.6 Z" fill="none" stroke="url(#meta-grad)" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },

  mistral: {
    id: 'mistral',
    name: 'Mistral AI',
    shortName: 'Mistral',
    vendor: 'Mistral',
    category: 'foundation_model',
    accent: '#fbbf24',
    dot: '#f97316',
    floorRgb: '249, 115, 22',
    badgeBg: '#1c1209',
    // Mistral 标志性像素阶梯 M（与开罗像素风完美呼应）
    svgBody: `
      <rect x="4" y="5" width="3.2" height="3.2" fill="#facc15"/>
      <rect x="16.8" y="5" width="3.2" height="3.2" fill="#facc15"/>
      <rect x="4" y="8.2" width="6.4" height="3.2" fill="#fb923c"/>
      <rect x="13.6" y="8.2" width="6.4" height="3.2" fill="#fb923c"/>
      <rect x="4" y="11.4" width="16" height="3.2" fill="#f97316"/>
      <rect x="4" y="14.6" width="3.2" height="4.4" fill="#ef4444"/>
      <rect x="10.4" y="14.6" width="3.2" height="4.4" fill="#ef4444"/>
      <rect x="16.8" y="14.6" width="3.2" height="4.4" fill="#ef4444"/>
    `,
  },

  perplexity: {
    id: 'perplexity',
    name: 'Perplexity',
    shortName: 'Pplx',
    vendor: 'Perplexity',
    category: 'foundation_model',
    accent: '#2dd4bf',
    dot: '#20b8cd',
    floorRgb: '32, 184, 205',
    badgeBg: '#0b1e24',
    // Perplexity 标志性青蓝双层对称棱镜星
    svgBody: `
      <line x1="12" y1="3.2" x2="12" y2="20.8" stroke="#22d3ee" stroke-width="1.8" stroke-linecap="round"/>
      <polygon points="12,5.6 17.6,9.2 17.6,14.8 12,18.4 6.4,14.8 6.4,9.2" fill="none" stroke="#22d3ee" stroke-width="1.65" stroke-linejoin="round"/>
      <path d="M6.4 9.2 L12 12 L17.6 9.2 M6.4 14.8 L12 12 L17.6 14.8" fill="none" stroke="#67e8f9" stroke-width="1.5" stroke-linejoin="round"/>
    `,
  },

  glm: {
    id: 'glm',
    name: '智谱 GLM',
    shortName: 'GLM',
    vendor: 'Zhipu AI',
    category: 'foundation_model',
    accent: '#38bdf8',
    dot: '#60a5fa',
    floorRgb: '56, 189, 248',
    badgeBg: '#0e1930',
    svgBody: `
      <path d="M6 6.8 H18 L6.2 17.2 H18" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="17.8" cy="6.8" r="1.7" fill="#a78bfa"/>
    `,
  },

  doubao: {
    id: 'doubao',
    name: '豆包 Doubao',
    shortName: '豆包',
    vendor: 'ByteDance',
    category: 'foundation_model',
    accent: '#38bdf8',
    dot: '#22d3ee',
    floorRgb: '56, 189, 248',
    badgeBg: '#0f1c30',
    svgBody: `
      <circle cx="12" cy="12" r="8.2" fill="#38bdf8" fill-opacity="0.22" stroke="#38bdf8" stroke-width="2"/>
      <circle cx="9.3" cy="11.4" r="1.45" fill="#f8fafc"/>
      <circle cx="14.7" cy="11.4" r="1.45" fill="#f8fafc"/>
      <path d="M9.4 14.9 Q12 16.9 14.6 14.9" fill="none" stroke="#fde047" stroke-width="1.65" stroke-linecap="round"/>
    `,
  },

  minimax: {
    id: 'minimax',
    name: 'MiniMax',
    shortName: 'MiniMax',
    vendor: 'MiniMax',
    category: 'foundation_model',
    accent: '#fb7185',
    dot: '#f472b6',
    floorRgb: '251, 113, 133',
    badgeBg: '#24101c',
    svgBody: `
      <defs>
        <linearGradient id="mm-grad" x1="4" y1="18" x2="20" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#c084fc"/>
        </linearGradient>
      </defs>
      <path d="M4.2 16.8 V8.8 L8.2 13.6 L12 7.2 L15.8 13.6 L19.8 8.8 V16.8" fill="none" stroke="url(#mm-grad)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },

  t3: {
    id: 't3',
    name: 'T3 Code',
    shortName: 'T3',
    vendor: 'T3',
    category: 'ide_agent',
    accent: '#6ee7b7',
    dot: '#34d399',
    floorRgb: '52, 211, 153',
    badgeBg: '#0c1f1a',
    svgBody: `
      <path d="M4.5 7.2 H13.5 M9 7.2 V17.5" fill="none" stroke="#34d399" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M14.2 8.2 H19.2 L16.2 11.8 H18.8 A2.5 2.5 0 0 1 18.8 16.8 H14.4" fill="none" stroke="#e2e8f0" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },

  'agent-os': {
    id: 'agent-os',
    name: 'Agent OS',
    shortName: 'OS',
    vendor: 'OPC',
    category: 'ide_agent',
    accent: '#fde68a',
    dot: '#f5b726',
    floorRgb: '245, 183, 38',
    badgeBg: '#23190b',
    svgBody: `
      <polygon points="12,3.4 19.4,7.7 19.4,16.3 12,20.6 4.6,16.3 4.6,7.7" fill="none" stroke="#f5b726" stroke-width="2.1" stroke-linejoin="round"/>
      <circle cx="12" cy="12" r="3.2" fill="#fde68a"/>
    `,
  },

  custom_push: {
    id: 'custom_push',
    name: 'HTTP Push',
    shortName: 'Push',
    vendor: 'Webhook',
    category: 'protocol',
    accent: '#a7f3d0',
    dot: '#34d399',
    floorRgb: '52, 211, 153',
    badgeBg: '#0d211c',
    svgBody: `
      <polygon points="13.5,3 6,13.2 11.5,13.2 10.5,21 18,10.8 12.5,10.8" fill="#34d399"/>
    `,
  },

  json_feed: {
    id: 'json_feed',
    name: 'JSON Feed',
    shortName: 'Feed',
    vendor: 'Local File',
    category: 'protocol',
    accent: '#fef08a',
    dot: '#facc15',
    floorRgb: '250, 204, 21',
    badgeBg: '#241d0c',
    svgBody: `
      <path d="M9 5.5 C7.2 5.5 7 6.8 7 8.4 V10.2 C7 11.3 6.2 12 5 12 C6.2 12 7 12.7 7 13.8 V15.6 C7 17.2 7.2 18.5 9 18.5" fill="none" stroke="#facc15" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M15 5.5 C16.8 5.5 17 6.8 17 8.4 V10.2 C17 11.3 17.8 12 19 12 C17.8 12 17 12.7 17 13.8 V15.6 C17 17.2 16.8 18.5 15 18.5" fill="none" stroke="#facc15" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="12" cy="12" r="1.6" fill="#fef08a"/>
    `,
  },

  http_pull: {
    id: 'http_pull',
    name: 'HTTP Pull',
    shortName: 'Pull',
    vendor: 'Polling',
    category: 'protocol',
    accent: '#7dd3fc',
    dot: '#38bdf8',
    floorRgb: '56, 189, 248',
    badgeBg: '#0c1d2e',
    svgBody: `
      <path d="M18.2 9.2 A6.8 6.8 0 0 0 6.5 7.4 M5.8 14.8 A6.8 6.8 0 0 0 17.5 16.6" fill="none" stroke="#38bdf8" stroke-width="2.1" stroke-linecap="round"/>
      <polyline points="15.5,9.4 18.6,9.4 18.6,6.3" fill="none" stroke="#7dd3fc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline points="8.5,14.6 5.4,14.6 5.4,17.7" fill="none" stroke="#7dd3fc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
};

// [知名 AI 图标展示清单] 供引擎抽屉与图鉴有序呈现全部内置知名 AI 图标
export const FAMOUS_AI_BRAND_ORDER: ReadonlyArray<AiBrandId> = [
  'antigravity',
  'codex',
  'openai',
  'claude',
  'gemini',
  'cursor',
  'copilot',
  'deepseek',
  'qwen',
  'kimi',
  'grok',
  'windsurf',
  'opencode',
  'paperclip',
  'cline',
  'ollama',
  'llama',
  'mistral',
  'perplexity',
  'glm',
  'doubao',
  'minimax',
  't3',
  'agent-os',
];

// [模型/关键字到知名 AI 品牌解析] 精准匹配 20+ 知名 AI 模型、Agent 与工具名称
export function resolveModelAiBrand(hintText?: string | null): AiBrandId | null {
  if (!hintText) return null;
  const text = hintText.trim().toLowerCase();
  if (!text) return null;

  if (text.includes('antigravity') || text.includes('agy')) return 'antigravity';
  if (text.includes('codex')) return 'codex';
  if (text.includes('claude') || text.includes('anthropic') || text.includes('sonnet') || text.includes('opus') || text.includes('haiku')) {
    return 'claude';
  }
  if (text.includes('gemini') || text.includes('gemma') || text.includes('neon') || text.includes('helium') || text.includes('carbon')) {
    return 'gemini';
  }
  if (text.includes('deepseek')) return 'deepseek';
  if (text.includes('qwen') || text.includes('qwq') || text.includes('tongyi') || text.includes('千问') || text.includes('通义')) {
    return 'qwen';
  }
  if (text.includes('kimi') || text.includes('moonshot')) return 'kimi';
  if (text.includes('grok') || text.includes('xai')) return 'grok';
  if (text.includes('cursor')) return 'cursor';
  if (text.includes('copilot')) return 'copilot';
  if (text.includes('windsurf') || text.includes('codeium')) return 'windsurf';
  if (text.includes('opencode')) return 'opencode';
  if (text.includes('cline') || text.includes('roo')) return 'cline';
  if (text.includes('ollama')) return 'ollama';
  if (text.includes('llama') || text.includes('meta-')) return 'llama';
  if (text.includes('mistral') || text.includes('mixtral') || text.includes('codestral')) return 'mistral';
  if (text.includes('perplexity') || text.includes('sonar')) return 'perplexity';
  if (text.includes('glm') || text.includes('zhipu') || text.includes('智谱')) return 'glm';
  if (text.includes('doubao') || text.includes('豆包') || text.includes('seed')) return 'doubao';
  if (text.includes('minimax') || text.includes('abab')) return 'minimax';
  if (
    text.includes('openai') ||
    text.includes('chatgpt') ||
    text.includes('gpt-') ||
    text.includes('gpt4') ||
    text.includes('gpt5') ||
    text.includes('gpt6') ||
    /\bo[134](-|\b)/.test(text)
  ) {
    return 'openai';
  }
  if (text.includes('paperclip')) return 'paperclip';
  if (text.includes('t3')) return 't3';

  return null;
}

// [工位头顶与引擎主图标解析] 原生引擎优先呈现其标志性图标；外部通用协议与 Paperclip 自动识别底层知名 AI 品牌
export function resolvePrimaryAiBrand(
  engine: EngineId | null,
  model?: string | null,
  extraHint?: string | null,
): AiBrandMeta {
  const modelBrand = resolveModelAiBrand(model) ?? resolveModelAiBrand(extraHint);

  if (engine === 'codex') return AI_BRAND_REGISTRY.codex;
  if (engine === 'antigravity') return AI_BRAND_REGISTRY.antigravity;
  if (engine === 'claude') return AI_BRAND_REGISTRY.claude;
  if (engine === 'cursor') return AI_BRAND_REGISTRY.cursor;
  if (engine === 'opencode') return AI_BRAND_REGISTRY.opencode;
  if (engine === 't3') return AI_BRAND_REGISTRY.t3;
  if (engine === 'agent-os') return AI_BRAND_REGISTRY['agent-os'];

  // Paperclip 与外部 Push/Feed/Pull：若可辨认出背后正在跑的具体知名 AI（如 DeepSeek/Gemini/Claude/OpenAI/Qwen/Kimi），直接亮出该 AI 品牌图标
  if (modelBrand) {
    return AI_BRAND_REGISTRY[modelBrand];
  }

  if (engine && engine in AI_BRAND_REGISTRY) {
    return AI_BRAND_REGISTRY[engine as AiBrandId];
  }

  return AI_BRAND_REGISTRY.codex;
}

// [Canvas 离屏 SVG 位图缓存] 将品牌 SVG 编码为 data URL 预加载为 HTMLImageElement，60fps 绘制零额外开销
const canvasIconCache = new Map<AiBrandId, HTMLImageElement>();

function buildStandaloneSvgDataUrl(meta: AiBrandMeta): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24">${meta.svgBody}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getBrandCanvasImage(brandId: AiBrandId): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const cached = canvasIconCache.get(brandId);
  if (cached) {
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }
  const meta = AI_BRAND_REGISTRY[brandId];
  if (!meta) return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = buildStandaloneSvgDataUrl(meta);
  canvasIconCache.set(brandId, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

// 启动阶段预热全部核心品牌图标，确保第一帧进入办公室即清晰呈现
export function preloadCoreBrandIcons(): void {
  if (typeof Image === 'undefined') return;
  for (const id of Object.keys(AI_BRAND_REGISTRY) as AiBrandId[]) {
    getBrandCanvasImage(id);
  }
}
