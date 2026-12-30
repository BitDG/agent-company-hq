// [员工工位电脑屏幕像素引擎] 严格贴合标准显示器 (-0.5 斜率) 与游戏 CRT (+0.5 斜率) 等距玻璃面的 12 态动态像素屏

import type { AgentEmployee, EmployeeMood, EngineId } from '../types/hq';

export type DeskScreenStyle =
  | 'work_code'
  | 'work_dispatch'
  | 'work_design'
  | 'work_gamedev'
  | 'review_docs'
  | 'game_platformer'
  | 'game_arcade'
  | 'game_tetris'
  | 'slack_video'
  | 'screensaver'
  | 'off_black'
  | 'alert_crash';

export type DeskScreenCategory = 'work' | 'review' | 'game' | 'slack' | 'off' | 'alert';

export interface DeskScreenMeta {
  style: DeskScreenStyle;
  category: DeskScreenCategory;
  label: string;
  shortIcon: string;
  emitsLight: boolean;
  lightRgb: string;
  lightStrength: number;
  cutoutAlpha: number;
  /** 摸鱼打游戏或刷视频时，员工会在工位前偷偷盯着彩色屏幕 */
  sitsAtDeskToWatch: boolean;
}

export interface DeskRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DeriveDeskScreenInput {
  agent: AgentEmployee;
  baseMood: EmployeeMood;
  isAwayFromDesk: boolean;
  propKind: 'standard' | 'gamedev';
}

interface MonitorQuadGeometry {
  spriteW: number;
  spriteH: number;
  originX: number;
  originY: number;
  spanX: number;
  slopeDy: number;
  heightY: number;
  gridW: number;
  gridH: number;
  isCrt: boolean;
}

// 严格对齐 public/assets/kairo/slices/prop_desk_*.png (87x88) 与 prop_game_station.png (99x102) 实测玻璃内框像素
const STANDARD_MONITOR_GEO: MonitorQuadGeometry = {
  spriteW: 87,
  spriteH: 88,
  originX: 29.2,
  originY: 14.8,
  spanX: 19.0,
  slopeDy: -9.5,
  heightY: 14.6,
  gridW: 20,
  gridH: 15,
  isCrt: false,
};

const GAMEDEV_CRT_GEO: MonitorQuadGeometry = {
  spriteW: 99,
  spriteH: 102,
  originX: 36.4,
  originY: 9.0,
  spanX: 22.4,
  slopeDy: 11.2,
  heightY: 16.6,
  gridW: 22,
  gridH: 17,
  isCrt: true,
};

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function getEngineTheme(engine: EngineId | null): {
  rgb: string;
  primary: string;
  accent: string;
  muted: string;
} {
  if (engine === 'antigravity') {
    return { rgb: '168, 85, 247', primary: '#c084fc', accent: '#f0abfc', muted: '#6b21a8' };
  }
  if (engine === 'claude') {
    return { rgb: '251, 146, 60', primary: '#fdba74', accent: '#fde68a', muted: '#9a3412' };
  }
  if (engine === 'paperclip') {
    return { rgb: '99, 102, 241', primary: '#818cf8', accent: '#c7d2fe', muted: '#312e81' };
  }
  if (engine === 'custom_push' || engine === 'json_feed' || engine === 'http_pull' || engine === 'opencode') {
    return { rgb: '52, 211, 153', primary: '#6ee7b7', accent: '#a7f3d0', muted: '#065f46' };
  }
  return { rgb: '56, 189, 248', primary: '#7dd3fc', accent: '#bae6fd', muted: '#075985' };
}

function isDesignOrientedAgent(agent: AgentEmployee): boolean {
  if (agent.id === 'visual-art-3d' || agent.id === 'ui-ux-craft' || agent.id === 'game-line-c') {
    return true;
  }
  const text = `${agent.name} ${agent.roleTitle} ${agent.codexRole}`.toLowerCase();
  return (
    text.includes('美术') ||
    text.includes('视觉') ||
    text.includes('设计') ||
    text.includes('ui') ||
    text.includes('art') ||
    text.includes('3d')
  );
}

// [状态到屏幕映射] 严格忠于实时工单状态，同时让摸鱼/离席/空闲呈现出游戏、刷视频、屏保、黑屏等真实办公室生态
export function deriveDeskScreenMeta(input: DeriveDeskScreenInput): DeskScreenMeta {
  const { agent, baseMood, isAwayFromDesk, propKind } = input;
  const engTheme = getEngineTheme(agent.activeEngine);
  const seed = hashString(agent.id);

  // 1) 预算告警 / 救火态 → 闪烁蓝屏/红警报错屏
  if (baseMood === 'alert') {
    return {
      style: 'alert_crash',
      category: 'alert',
      label: '告警 · 系统报错蓝屏',
      shortIcon: '🚨',
      emitsLight: true,
      lightRgb: '239, 68, 68',
      lightStrength: 0.48,
      cutoutAlpha: 0.94,
      sitsAtDeskToWatch: false,
    };
  }

  // 2) 真正实时执行态 → 按工种呈现总控派单 / 美术设计 / 游戏引擎 / 编码终端
  if (baseMood === 'dispatching' || (baseMood === 'working' && agent.id === 'chief-orchestrator')) {
    return {
      style: 'work_dispatch',
      category: 'work',
      label: '工作 · 总控派单雷达',
      shortIcon: '📡',
      emitsLight: true,
      lightRgb: '245, 183, 38',
      lightStrength: 0.42,
      cutoutAlpha: 0.92,
      sitsAtDeskToWatch: false,
    };
  }

  if (baseMood === 'working') {
    if (isDesignOrientedAgent(agent)) {
      return {
        style: 'work_design',
        category: 'work',
        label: '工作 · UI/视觉画布',
        shortIcon: '🎨',
        emitsLight: true,
        lightRgb: '192, 132, 252',
        lightStrength: 0.42,
        cutoutAlpha: 0.92,
        sitsAtDeskToWatch: false,
      };
    }
    if (agent.room === 'game_studio' || propKind === 'gamedev') {
      return {
        style: 'work_gamedev',
        category: 'work',
        label: '工作 · 游戏引擎编辑器',
        shortIcon: '🕹',
        emitsLight: true,
        lightRgb: '52, 211, 153',
        lightStrength: 0.42,
        cutoutAlpha: 0.92,
        sitsAtDeskToWatch: false,
      };
    }
    return {
      style: 'work_code',
      category: 'work',
      label: '工作 · 代码终端滚动',
      shortIcon: '💻',
      emitsLight: true,
      lightRgb: engTheme.rgb,
      lightStrength: 0.42,
      cutoutAlpha: 0.92,
      sitsAtDeskToWatch: false,
    };
  }

  // 3) 刚结束 ≤10min 收尾态 → 亮白文档/验收清单核对屏
  if (baseMood === 'reviewing') {
    return {
      style: 'review_docs',
      category: 'review',
      label: '收尾 · 复盘文档核验',
      shortIcon: '📝',
      emitsLight: true,
      lightRgb: '226, 232, 240',
      lightStrength: 0.28,
      cutoutAlpha: 0.74,
      sitsAtDeskToWatch: false,
    };
  }

  // 4) 员工当前离席溜达（喝咖啡/看书架/走廊发呆）→ 工位自动进入黑屏息屏或弹跳屏保
  if (isAwayFromDesk) {
    if (seed % 3 === 0) {
      return {
        style: 'screensaver',
        category: 'off',
        label: '暂离 · 经典弹跳屏保',
        shortIcon: '🌌',
        emitsLight: true,
        lightRgb: '96, 165, 250',
        lightStrength: 0.14,
        cutoutAlpha: 0.45,
        sitsAtDeskToWatch: false,
      };
    }
    return {
      style: 'off_black',
      category: 'off',
      label: '离席 · 自动息屏黑屏',
      shortIcon: '⬛',
      emitsLight: false,
      lightRgb: '0, 0, 0',
      lightStrength: 0,
      cutoutAlpha: 0,
      sitsAtDeskToWatch: false,
    };
  }

  // 5) 非活跃工位在座/旁待机：真实区分「偷偷打游戏」「刷视频弹幕」「弹跳屏保」「纯黑息屏」
  // 游戏室闲置工位倾向更高比例打复古游戏，主厅则均衡呈现游戏/视频/屏保/黑屏
  const roll = seed % 6;
  if (agent.room === 'game_studio') {
    if (roll === 0 || roll === 3) {
      return {
        style: 'game_platformer',
        category: 'game',
        label: '摸鱼 · 像素闯关游戏',
        shortIcon: '🎮',
        emitsLight: true,
        lightRgb: '74, 222, 128',
        lightStrength: 0.34,
        cutoutAlpha: 0.8,
        sitsAtDeskToWatch: true,
      };
    }
    if (roll === 1 || roll === 4) {
      return {
        style: 'game_arcade',
        category: 'game',
        label: '摸鱼 · 霓虹太空射击',
        shortIcon: '👾',
        emitsLight: true,
        lightRgb: '192, 132, 252',
        lightStrength: 0.34,
        cutoutAlpha: 0.8,
        sitsAtDeskToWatch: true,
      };
    }
    return {
      style: 'off_black',
      category: 'off',
      label: '待机 · 休眠黑屏',
      shortIcon: '⬛',
      emitsLight: false,
      lightRgb: '0, 0, 0',
      lightStrength: 0,
      cutoutAlpha: 0,
      sitsAtDeskToWatch: false,
    };
  }

  if (roll === 0) {
    return {
      style: 'game_platformer',
      category: 'game',
      label: '摸鱼 · 像素闯关游戏',
      shortIcon: '🎮',
      emitsLight: true,
      lightRgb: '74, 222, 128',
      lightStrength: 0.32,
      cutoutAlpha: 0.78,
      sitsAtDeskToWatch: true,
    };
  }
  if (roll === 1) {
    return {
      style: 'game_tetris',
      category: 'game',
      label: '摸鱼 · 俄罗斯方块',
      shortIcon: '🕹',
      emitsLight: true,
      lightRgb: '56, 189, 248',
      lightStrength: 0.32,
      cutoutAlpha: 0.78,
      sitsAtDeskToWatch: true,
    };
  }
  if (roll === 2) {
    return {
      style: 'slack_video',
      category: 'slack',
      label: '摸鱼 · 刷视频弹幕',
      shortIcon: '📺',
      emitsLight: true,
      lightRgb: '251, 146, 60',
      lightStrength: 0.28,
      cutoutAlpha: 0.72,
      sitsAtDeskToWatch: true,
    };
  }
  if (roll === 3) {
    return {
      style: 'screensaver',
      category: 'off',
      label: '待机 · 像素弹跳屏保',
      shortIcon: '🌌',
      emitsLight: true,
      lightRgb: '96, 165, 250',
      lightStrength: 0.14,
      cutoutAlpha: 0.44,
      sitsAtDeskToWatch: false,
    };
  }
  return {
    style: 'off_black',
    category: 'off',
    label: '待机 · 息屏黑屏',
    shortIcon: '⬛',
    emitsLight: false,
    lightRgb: '0, 0, 0',
    lightStrength: 0,
    cutoutAlpha: 0,
    sitsAtDeskToWatch: false,
  };
}

// [屏幕中心光锚点] 供深夜光罩精确打光在玻璃面正中
export function getMonitorLightAnchor(
  dRect: DeskRect,
  propKind: 'standard' | 'gamedev',
): { x: number; y: number } {
  const geo = propKind === 'gamedev' ? GAMEDEV_CRT_GEO : STANDARD_MONITOR_GEO;
  const sx = dRect.w / geo.spriteW;
  const sy = dRect.h / geo.spriteH;
  return {
    x: Math.round(dRect.x + (geo.originX + geo.spanX * 0.5) * sx),
    y: Math.round(dRect.y + (geo.originY + geo.slopeDy * 0.5 + geo.heightY * 0.5) * sy),
  };
}

// [等距屏幕核心绘制] 通过精确仿射斜切变换将 20x15 / 22x17 像素画无缝嵌进显示器玻璃内框
export function drawIsometricDeskScreen(
  ctx: CanvasRenderingContext2D,
  dRect: DeskRect,
  propKind: 'standard' | 'gamedev',
  meta: DeskScreenMeta,
  engine: EngineId | null,
  now: number,
  seedIdx: number,
): void {
  const geo = propKind === 'gamedev' ? GAMEDEV_CRT_GEO : STANDARD_MONITOR_GEO;
  const sx = dRect.w / geo.spriteW;
  const sy = dRect.h / geo.spriteH;
  const w = geo.gridW;
  const h = geo.gridH;

  const ox = dRect.x + geo.originX * sx;
  const oy = dRect.y + geo.originY * sy;
  const ax = (geo.spanX * sx) / w;
  const ay = (geo.slopeDy * sy) / w;
  const dy = (geo.heightY * sy) / h;

  ctx.save();
  ctx.transform(ax, ay, 0, dy, ox, oy);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();

  switch (meta.style) {
    case 'work_code':
      paintWorkCodeScreen(ctx, w, h, engine, now, seedIdx);
      break;
    case 'work_dispatch':
      paintWorkDispatchScreen(ctx, w, h, now, seedIdx);
      break;
    case 'work_design':
      paintWorkDesignScreen(ctx, w, h, now, seedIdx);
      break;
    case 'work_gamedev':
      paintWorkGameDevScreen(ctx, w, h, now, seedIdx);
      break;
    case 'review_docs':
      paintReviewDocsScreen(ctx, w, h, now, seedIdx);
      break;
    case 'game_platformer':
      paintGamePlatformerScreen(ctx, w, h, now, seedIdx);
      break;
    case 'game_arcade':
      paintGameArcadeScreen(ctx, w, h, now, seedIdx);
      break;
    case 'game_tetris':
      paintGameTetrisScreen(ctx, w, h, now, seedIdx);
      break;
    case 'slack_video':
      paintSlackVideoScreen(ctx, w, h, now, seedIdx);
      break;
    case 'screensaver':
      paintScreensaverScreen(ctx, w, h, now, seedIdx);
      break;
    case 'alert_crash':
      paintAlertCrashScreen(ctx, w, h, now);
      break;
    case 'off_black':
    default:
      paintBlackOffScreen(ctx, w, h, now, seedIdx);
      break;
  }

  // CRT 复古微扫描线 + 细暗内框，让像素屏幕稳稳嵌在机壳玻璃内
  if (geo.isCrt && meta.style !== 'off_black') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    for (let row = 1; row < h; row += 2) {
      ctx.fillRect(0, row, w, 0.45);
    }
  }
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(0.2, 0.2, w - 0.4, h - 0.4);
  ctx.restore();
}

function paintWorkCodeScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  engine: EngineId | null,
  now: number,
  seed: number,
): void {
  const theme = getEngineTheme(engine);
  // 深色 IDE 底
  ctx.fillStyle = '#09111f';
  ctx.fillRect(0, 0, w, h);
  // 顶部标题栏 + 左侧文件树侧栏
  ctx.fillStyle = '#16233a';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillRect(0, 2, 4, h - 2);
  // 窗口三色小圆点
  ctx.fillStyle = '#fb7185';
  ctx.fillRect(1, 0.5, 1, 1);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(2.5, 0.5, 1, 1);
  ctx.fillStyle = '#34d399';
  ctx.fillRect(4, 0.5, 1, 1);
  // 文件树缩进线
  ctx.fillStyle = '#475569';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(1, 4 + i * 2.5, 2, 1);
  }
  // 动态滚动代码行
  const tick = Math.floor(now / 180 + seed * 3);
  const syntaxCols = [theme.primary, '#a7f3d0', theme.accent, '#fde68a', theme.primary];
  for (let row = 0; row < 5; row++) {
    const indent = (row + tick) % 3 === 0 ? 1 : 0;
    const len = 4 + ((tick + row * 5 + seed) % Math.max(4, w - 9));
    ctx.fillStyle = syntaxCols[(row + tick) % syntaxCols.length];
    ctx.fillRect(5 + indent, 3.5 + row * 2.1, Math.min(w - 6 - indent, len), 1.2);
  }
  // 闪烁终端光标
  if (Math.floor(now / 280) % 2 === 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(6 + ((tick * 2) % 8), h - 2.4, 2, 1.4);
  }
}

function paintWorkDispatchScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  ctx.fillStyle = '#0c1528';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, w, 2.2);
  ctx.fillStyle = '#f5b726';
  ctx.fillRect(1, 0.6, 5, 1);
  // 左栏路由指令流
  const tick = Math.floor(now / 200 + seed);
  for (let r = 0; r < 4; r++) {
    ctx.fillStyle = r === 0 ? '#fde047' : '#38bdf8';
    ctx.fillRect(1.2, 3.6 + r * 2.6, 4 + ((tick + r * 3) % 5), 1.3);
  }
  // 右栏 3x3 Agent 派单状态矩阵
  const blink = Math.floor(now / 240) % 9;
  for (let i = 0; i < 9; i++) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    ctx.fillStyle = i === blink ? '#f5b726' : i % 3 === 0 ? '#34d399' : '#38bdf8';
    ctx.fillRect(w - 8.5 + col * 2.5, 4 + row * 3, 1.8, 1.8);
  }
}

function paintWorkDesignScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 暗灰创作台底色
  ctx.fillStyle = '#1b1d28';
  ctx.fillRect(0, 0, w, h);
  // 左侧工具条 & 色板
  ctx.fillStyle = '#2b2f40';
  ctx.fillRect(0, 0, 3.8, h);
  const swatches = ['#f472b6', '#38bdf8', '#facc15', '#34d399', '#a78bfa'];
  swatches.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(1, 1.5 + i * 2.4, 1.8, 1.6);
  });
  // 中央像素艺术/UI画板卡片
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(5, 2, w - 7, h - 4);
  // 彩色构图元素
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(6, 3, w - 9, 3.5);
  ctx.fillStyle = '#f472b6';
  ctx.fillRect(6.2, 7.5, 4.5, 4);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(11.5, 7.5, Math.max(3, w - 14.5), 2);
  ctx.fillStyle = '#34d399';
  ctx.fillRect(11.5, 10, Math.max(3, w - 14.5), 1.6);
  // 动态移动画笔光标
  const phase = now * 0.0025 + seed;
  const cx = 6 + ((Math.sin(phase) * 0.5 + 0.5) * (w - 10));
  const cy = 3 + ((Math.cos(phase * 1.3) * 0.5 + 0.5) * (h - 7));
  ctx.fillStyle = '#111827';
  ctx.fillRect(cx - 0.5, cy - 0.5, 2.2, 2.2);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(cx, cy, 1.2, 1.2);
}

function paintWorkGameDevScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 引擎深蓝灰编辑器外框
  ctx.fillStyle = '#182030';
  ctx.fillRect(0, 0, w, h);
  // 顶部工具条 + 绿色运行按钮
  ctx.fillStyle = '#253147';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillStyle = '#4ade80';
  ctx.fillRect(w * 0.45, 0.4, 2, 1.2);
  // 左上实时游戏视口
  const vpW = w - 6.5;
  const vpH = h - 5.2;
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(1, 2.6, vpW, vpH);
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(1, 2.6 + vpH - 2.6, vpW, 2.6);
  // 测试中的像素精灵跳动 + 碰撞框线
  const jump = Math.abs(Math.sin(now * 0.005 + seed)) * 3;
  const px = 3 + ((now * 0.004 + seed * 3) % Math.max(4, vpW - 5));
  const py = 2.6 + vpH - 4.8 - jump;
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(px, py, 2.4, 2.4);
  // 右侧 Inspector 属性条
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(w - 5, 2.6, 4.2, vpH);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#60a5fa' : '#94a3b8';
    ctx.fillRect(w - 4.4, 3.6 + i * 2.2, 3, 1.1);
  }
  // 底部时间轴游标
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(1, h - 2.2, w - 2, 1.6);
  const playhead = 1 + ((now * 0.006 + seed * 4) % (w - 3));
  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(playhead, h - 2.2, 1.2, 1.6);
}

function paintReviewDocsScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 暖白纸面复盘文档
  ctx.fillStyle = '#fef9e7';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e2d4b0';
  ctx.fillRect(0, 0, w, 2.4);
  // 标题条 + 绿色审核通过章
  ctx.fillStyle = '#3b2618';
  ctx.fillRect(1.5, 3.4, w - 7, 1.5);
  ctx.fillStyle = '#10b981';
  ctx.fillRect(w - 4.2, 3.2, 2.6, 2.6);
  // 正文条目行
  const scroll = Math.floor(now / 900 + seed) % 2;
  for (let r = 0; r < 4; r++) {
    ctx.fillStyle = r === 1 ? '#2478e5' : '#6f533c';
    const lineW = r % 2 === scroll ? w - 4.5 : w - 7;
    ctx.fillRect(1.5, 6.4 + r * 2, Math.max(4, lineW), 1);
  }
}

function paintGamePlatformerScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 经典复古像素闯关：亮蓝天空 + 白云 + 绿草阶梯 + 跳动红帽角色 + 金币 + 红心血条
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, w, h);
  // 飘动像素云
  const cloudX = ((now * 0.003 + seed * 5) % (w + 4)) - 3;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cloudX, 2.2, 4, 1.6);
  // 左上红心血条
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(1.2, 1, 1.6, 1.4);
  ctx.fillRect(3.4, 1, 1.6, 1.4);
  // 棕土 + 绿草地面
  ctx.fillStyle = '#92400e';
  ctx.fillRect(0, h - 3, w, 3);
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(0, h - 4, w, 1.5);
  // 悬浮砖块平台 + 闪烁金币
  ctx.fillStyle = '#d97706';
  ctx.fillRect(w * 0.52, h * 0.48, 6, 1.6);
  const coinBob = Math.sin(now * 0.008 + seed) * 0.8;
  ctx.fillStyle = '#facc15';
  ctx.fillRect(w * 0.62, h * 0.3 + coinBob, 1.8, 2);
  // 奔跑跳跃的红帽像素小人
  const runX = 2 + ((now * 0.0055 + seed * 3) % Math.max(4, w - 5));
  const jump = Math.max(0, Math.sin(now * 0.009 + seed * 2)) * 4.2;
  const heroY = h - 7 - jump;
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(runX, heroY, 2.4, 1.4);
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(runX, heroY + 1.4, 2.4, 1.8);
}

function paintGameArcadeScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 深空黑底霓虹太空射击
  ctx.fillStyle = '#070417';
  ctx.fillRect(0, 0, w, h);
  // 霓虹外星方块阵型左右摆动
  const sway = Math.sin(now * 0.004 + seed) * 2.2;
  const alienCols = ['#f472b6', '#a855f7', '#4ade80'];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = alienCols[(row + col) % alienCols.length];
      ctx.fillRect(3.2 + col * 3.8 + sway, 2 + row * 3, 2.2, 1.6);
    }
  }
  // 底部飞船左右巡航
  const shipX = 2.5 + ((Math.sin(now * 0.0055 + seed * 1.7) * 0.5 + 0.5) * (w - 7.5));
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(shipX, h - 2.8, 3.4, 1.8);
  ctx.fillStyle = '#e0f2fe';
  ctx.fillRect(shipX + 1.1, h - 3.8, 1.2, 1.2);
  // 向上疾驰的亮黄激光弹
  const shotProgress = (now * 0.0032 + seed * 0.37) % 1;
  const shotY = h - 4 - shotProgress * (h - 6);
  ctx.fillStyle = '#fde047';
  ctx.fillRect(shipX + 1.2, shotY, 1.1, 2.4);
}

function paintGameTetrisScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 深蓝游戏井 + 右侧分数面板
  ctx.fillStyle = '#0c1430';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1e2b58';
  ctx.fillRect(w - 5.2, 0, 5.2, h);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(w - 4.2, 2, 3, 1.2);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(w - 4.2, 4.4, 2.4, 2.4);
  // 底部已堆叠彩色积木
  const blocks: ReadonlyArray<[number, number, number, number, string]> = [
    [1, h - 2.2, 4, 2, '#ef4444'],
    [5, h - 2.2, 4, 2, '#22c55e'],
    [9, h - 2.2, 4, 2, '#a855f7'],
    [1, h - 4.2, 2, 2, '#facc15'],
    [7, h - 4.2, 4, 2, '#38bdf8'],
  ];
  for (const [bx, by, bw, bh, col] of blocks) {
    ctx.fillStyle = col;
    ctx.fillRect(bx, by, bw, bh);
  }
  // 逐格下落的活跃积木块
  const stepY = Math.floor(((now * 0.002 + seed * 0.4) % 1) * (h - 7));
  const pieceCols = ['#fb923c', '#38bdf8', '#f472b6', '#4ade80'];
  const pCol = pieceCols[Math.floor(now / 1500 + seed) % pieceCols.length];
  ctx.fillStyle = pCol;
  ctx.fillRect(4.5, 1 + stepY, 4.2, 1.8);
  ctx.fillRect(6.5, 2.8 + stepY, 2.2, 1.8);
}

function paintSlackVideoScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 暖彩播放器画框 + 底部红色播放条 + 飘过白色像素弹幕
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, w, h);
  const hueShift = Math.floor(now / 900 + seed) % 3;
  const bgCols = ['#ec4899', '#3b82f6', '#f97316'];
  ctx.fillStyle = bgCols[hueShift];
  ctx.fillRect(1, 1, w - 2, h - 4.2);
  // 画面主体轮廓块
  ctx.fillStyle = '#fde047';
  ctx.fillRect(4, 3, 5, 4.5);
  // 飘动白色弹幕条
  for (let i = 0; i < 2; i++) {
    const dx = w - ((now * 0.007 + seed * 4 + i * 9) % (w + 6));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(dx, 2 + i * 3.5, 5, 1.1);
  }
  // 底部进度条（红条前进）
  ctx.fillStyle = '#3f3f46';
  ctx.fillRect(1, h - 2.2, w - 2, 1.2);
  const prog = ((now * 0.00025 + seed * 0.2) % 1) * (w - 2);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(1, h - 2.2, Math.max(2, prog), 1.2);
}

function paintScreensaverScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 深黑屏保底色 + 经典 DVD 风格弹跳变色像素方块
  ctx.fillStyle = '#050814';
  ctx.fillRect(0, 0, w, h);
  const bw = 4.2;
  const bh = 2.6;
  const tx = (now * 0.0045 + seed * 2.1) % ((w - bw) * 2);
  const ty = (now * 0.0033 + seed * 1.4) % ((h - bh) * 2);
  const px = tx > w - bw ? (w - bw) * 2 - tx : tx;
  const py = ty > h - bh ? (h - bh) * 2 - ty : ty;
  const palette = ['#38bdf8', '#f472b6', '#4ade80', '#facc15', '#a78bfa'];
  const col = palette[Math.floor(now / 1200 + seed) % palette.length];
  ctx.fillStyle = col;
  ctx.fillRect(px, py, bw, bh);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(px + 1, py + 0.8, 2, 1);
}

function paintBlackOffScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
  seed: number,
): void {
  // 真实息屏黑屏：深哑光炭黑 + 极细玻璃斜向冷反光 + 右下角缓慢呼吸的琥珀色休眠指示灯
  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.beginPath();
  ctx.moveTo(2, 0);
  ctx.lineTo(6.5, 0);
  ctx.lineTo(1.5, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  // 缓慢呼吸的休眠待机小指示灯
  const breath = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(now * 0.0024 + seed));
  ctx.fillStyle = `rgba(245, 158, 11, ${breath.toFixed(2)})`;
  ctx.fillRect(w - 2.4, h - 2.2, 1.4, 1.2);
}

function paintAlertCrashScreen(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
): void {
  const flash = Math.floor(now / 320) % 2 === 0;
  ctx.fillStyle = flash ? '#1d4ed8' : '#b91c1c';
  ctx.fillRect(0, 0, w, h);
  // 醒目警示图标与白色报错横条
  ctx.fillStyle = '#fde047';
  ctx.fillRect(2, 2.2, 3.2, 3.2);
  ctx.fillStyle = '#111827';
  ctx.fillRect(3.2, 2.8, 0.9, 1.4);
  ctx.fillRect(3.2, 4.5, 0.9, 0.6);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(6.5, 2.6, w - 8.5, 1.4);
  ctx.fillRect(2, 7.2, w - 4, 1.2);
  ctx.fillRect(2, 9.8, w - 7, 1.2);
  ctx.fillRect(2, 12.2, w - 5, 1.2);
}
