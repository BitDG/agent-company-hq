import type { AgentEmployee, EmployeeMood, FacilityHotspot, RoomId } from '../types/hq';
import type { DoorSpec } from './officeDoors';
import type { ElevatorShaftGeometry } from './officeElevator';

// [2.5D 等距投影内核 · 方案 C++ 摩天楼 6 房整层版] 严格对齐 1280×720 全景落地幕墙底板（精确 2.000:1）
export const STAGE_WIDTH = 1280;
export const STAGE_HEIGHT = 720;

const ORIGIN_X = 640;
const ORIGIN_Y = 248;
const STEP_X = 49.75;
const STEP_Y = 24.875;

export interface ScreenPoint {
  x: number;
  y: number;
}

export function gridToScreen(gx: number, gy: number): ScreenPoint {
  return {
    x: ORIGIN_X + (gx - gy) * STEP_X,
    y: ORIGIN_Y + (gx + gy) * STEP_Y,
  };
}

// [房间 1 · 老板全景角套间空置老板位] 绝不放 AI 小人，点击弹出「老板待决策台」
export const BOSS_OFFICE_DESK = {
  id: 'facility-boss-desk',
  spriteId: 'prop_boss_desk',
  gridX: 0.94,
  gridY: 0.92,
  scale: 0.76,
};

// [房间 5 · 真 3D 双电梯核心筒几何] 10px 极细网格测绘 + 真实 62px/层 窗格行程：
// 38F 停靠时西顶角 y=492，西底角 y=540 严丝合缝踩稳在第一道 38F 地板斜横梁 (365,542)->(407,563) 上沿！
export const ELEVATOR_GEOMETRY: ElevatorShaftGeometry = {
  leftShaftX: 365,
  leftShaftW: 42,
  leftShaftTopY: 469,
  leftShaftFloorY: 492,
  pxPerFloor: 62,
  doorLeftX: 458.5,
  doorLeftY: 557,
  doorRightX: 506,
  doorRightY: 533,
  doorHalfW: 13,
  doorH: 49.5,
  doorSlopeY: 6.5,
  depth: 11.4,
};

// [全屋 4 扇真实建筑门洞交互门体] 全部严密对齐底板真实门洞，滑开时丝滑藏入相邻隔断墙背后（零幽灵门、零穿模）
export const OFFICE_DOORS: ReadonlyArray<DoorSpec> = [
  {
    id: 'door_boss_suite',
    label: '老板套间木框玻璃门',
    style: 'wood_glass',
    kind: 'slide',
    gridX: 2.02,
    gridY: 2.42,
    depth: 3.18, // 紧贴 boss_front_left (3.25) 与 boss_front_right (3.35) 背后，滑开丝滑缩进左木墙背面
    x0: 596,
    y0: 364,
    x1: 635,
    y1: 383.5,
    height: 68,
    slideDir: -1,
  },
  {
    id: 'door_game_studio',
    label: '游戏研发室玻璃推拉门',
    style: 'frosted_glass',
    kind: 'slide',
    gridX: 4.35,
    gridY: 2.95,
    depth: 7.95, // 紧贴 game_left_wing (8.60) 背后，往左下推拉藏入左拐角墙背面，零穿模
    x0: 677,
    y0: 445,
    x1: 722,
    y1: 422.5,
    height: 66,
    slideDir: -1,
  },
  {
    id: 'door_server_room',
    label: '独立玻璃机房落地推拉门',
    style: 'server_glass',
    kind: 'slide',
    gridX: 6.95,
    gridY: 6.95,
    depth: 13.92, // 精准嵌套于 server_glass_seg0 (13.32) 与 server_glass_seg2 (14.62) 之间，向右滑入右固定扇背后
    x0: 647,
    y0: 587,
    x1: 680,
    y1: 603.5,
    height: 68,
    slideDir: 1,
  },
  {
    id: 'door_stairwell_fire',
    label: '安全楼梯间防火门',
    style: 'fire_steel',
    kind: 'swing',
    gridX: 6.15,
    gridY: 8.95,
    depth: 15.55, // 严格小于前景楼梯栏杆 stair_railing_front (16.00)，绝不盖住楼梯扶手
    x0: 508,
    y0: 667,
    x1: 525,
    y1: 675.5,
    height: 41,
    slideDir: 1,
  },
];

export interface DeskPlacement {
  agentId: string;
  room: 'main_hall' | 'game_studio';
  deskX: number;
  deskY: number;
  seatOffsetX: number;
  seatOffsetY: number;
  seatFlipX: boolean;
  standOffsetX: number;
  standOffsetY: number;
  deskScale: number;
  propKind: 'standard' | 'gamedev';
}

// [13 常驻实干岗工位排布 · 方案 C++ 6 房整层版] 严格落在纯地板安全区，零侵占电梯核心筒与玻璃隔断
export const AGENT_DESK_LAYOUT: Record<string, DeskPlacement> = {
  // ===== 房间 2 · 主研发大厅（8 位，暖木地板 + 全景左落地幕墙，中轴留宽敞向阳猫通道）=====
  // 1. 总控秘书（守在老板全景套间玻璃门外）
  'chief-orchestrator': {
    agentId: 'chief-orchestrator',
    room: 'main_hall',
    deskX: 2.35,
    deskY: 2.95,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.4,
    standOffsetY: 0.34,
    deskScale: 0.74,
    propKind: 'standard',
  },
  // 2. 复盘沉淀官（紧靠老板套间外侧复盘经验书架）
  'retro-curator': {
    agentId: 'retro-curator',
    room: 'main_hall',
    deskX: 0.96,
    deskY: 3.18,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.4,
    standOffsetY: 0.32,
    deskScale: 0.74,
    propKind: 'standard',
  },
  // 3-6. 左全景落地窗一字排（4 岗，坐享高空城景）
  'liveops-config': {
    agentId: 'liveops-config',
    room: 'main_hall',
    deskX: 0.85,
    deskY: 4.28,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.4,
    standOffsetY: 0.32,
    deskScale: 0.74,
    propKind: 'standard',
  },
  'visual-art-3d': {
    agentId: 'visual-art-3d',
    room: 'main_hall',
    deskX: 0.85,
    deskY: 5.38,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.4,
    standOffsetY: 0.32,
    deskScale: 0.74,
    propKind: 'standard',
  },
  'infra-nas-ops': {
    agentId: 'infra-nas-ops',
    room: 'main_hall',
    deskX: 0.85,
    deskY: 6.45,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.4,
    standOffsetY: 0.32,
    deskScale: 0.74,
    propKind: 'standard',
  },
  'personal-strategy': {
    agentId: 'personal-strategy',
    room: 'main_hall',
    deskX: 0.86,
    deskY: 6.82,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.34,
    standOffsetY: 0.24,
    deskScale: 0.74,
    propKind: 'standard',
  },
  // 7-8. 主研发大厅中排（位于加厚电梯核心筒上方暖木安全区，与水泥顶墙保持优雅过道间距）
  'ui-ux-craft': {
    agentId: 'ui-ux-craft',
    room: 'main_hall',
    deskX: 2.34,
    deskY: 3.92,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.36,
    standOffsetY: 0.28,
    deskScale: 0.74,
    propKind: 'standard',
  },
  'qa-release-verifier': {
    agentId: 'qa-release-verifier',
    room: 'main_hall',
    deskX: 2.24,
    deskY: 4.58,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.32,
    standOffsetY: 0.22,
    deskScale: 0.74,
    propKind: 'standard',
  },

  // ===== 房间 4 · 独立游戏研发工作室（蓝绿地毯 A-E 5 条常驻执行线 1:1）=====
  'game-line-a': {
    agentId: 'game-line-a',
    room: 'game_studio',
    deskX: 5.08,
    deskY: 1.56,
    seatOffsetX: -0.14,
    seatOffsetY: 0.18,
    seatFlipX: true,
    standOffsetX: -0.34,
    standOffsetY: 0.32,
    deskScale: 0.72,
    propKind: 'gamedev',
  },
  'game-line-b': {
    agentId: 'game-line-b',
    room: 'game_studio',
    deskX: 6.85,
    deskY: 1.25,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.36,
    standOffsetY: 0.3,
    deskScale: 0.72,
    propKind: 'standard',
  },
  'game-line-c': {
    agentId: 'game-line-c',
    room: 'game_studio',
    deskX: 5.0,
    deskY: 2.9,
    seatOffsetX: -0.14,
    seatOffsetY: 0.18,
    seatFlipX: true,
    standOffsetX: -0.34,
    standOffsetY: 0.32,
    deskScale: 0.72,
    propKind: 'gamedev',
  },
  'game-line-d': {
    agentId: 'game-line-d',
    room: 'game_studio',
    deskX: 6.38,
    deskY: 2.48,
    seatOffsetX: -0.14,
    seatOffsetY: 0.18,
    seatFlipX: true,
    standOffsetX: -0.34,
    standOffsetY: 0.32,
    deskScale: 0.72,
    propKind: 'gamedev',
  },
  'game-line-e': {
    agentId: 'game-line-e',
    room: 'game_studio',
    deskX: 7.52,
    deskY: 3.15,
    seatOffsetX: 0.25,
    seatOffsetY: 0.1,
    seatFlipX: false,
    standOffsetX: 0.36,
    standOffsetY: 0.28,
    deskScale: 0.72,
    propKind: 'standard',
  },
};

// [6 大空间交互功能设施热区] 书架、会议复盘室长桌、项目公告栏、独立玻璃机房 3 机柜、前中咖啡茶水吧
export const COMPANY_FACILITIES: FacilityHotspot[] = [
  {
    id: 'facility-bookshelf',
    label: '复盘经验书架',
    subtitle: 'lessons.md · 22:00/22:30 复盘',
    spriteId: 'prop_bookshelf',
    gridX: 0.48,
    gridY: 2.92,
    scale: 0.76,
    targetTab: 'retros',
    badgeKey: 'retros',
  },
  {
    id: 'facility-conf-table',
    label: '玻璃会议复盘室',
    subtitle: '复盘白板 · 评审纪要',
    spriteId: 'prop_conf_table',
    gridX: 3.72,
    gridY: 1.12,
    scale: 0.72,
    targetTab: 'retros',
    badgeKey: 'retros',
  },
  {
    id: 'facility-notice',
    label: '项目规范公告栏',
    subtitle: 'P0-P2 · 冻结红绿灯',
    spriteId: 'prop_notice_plant',
    gridX: 5.9,
    gridY: 0.58,
    scale: 0.78,
    targetTab: 'projects',
    badgeKey: 'projects',
  },
  // 独立玻璃机房 3 连机柜：稳居三扇落地玻璃门后侧中央，高度与 68px 玻璃隔断严密协调、头顶绝不冒框！
  {
    id: 'facility-server',
    label: '玻璃机房 · 多引擎 & MCP',
    subtitle: 'Codex · 反重力 · Claude · MCP 机群',
    spriteId: 'prop_server_rack',
    gridX: 5.82,
    gridY: 6.08,
    scale: 0.52,
    targetTab: 'engines',
    badgeKey: 'engines',
  },
  {
    id: 'facility-server-2',
    label: '玻璃机房 · 多引擎 & MCP',
    subtitle: 'Codex · 反重力 · Claude · MCP 机群',
    spriteId: 'prop_server_rack',
    gridX: 6.42,
    gridY: 6.08,
    scale: 0.52,
    targetTab: 'engines',
    badgeKey: 'engines',
  },
  {
    id: 'facility-server-3',
    label: '玻璃机房 · 多引擎 & MCP',
    subtitle: 'Codex · 反重力 · Claude · MCP 机群',
    spriteId: 'prop_server_rack',
    gridX: 7.02,
    gridY: 6.08,
    scale: 0.52,
    targetTab: 'engines',
    badgeKey: 'engines',
  },
  // 前排开放休闲角：浓缩咖啡茶水吧紧贴左后灰白实墙（朝向 100% 平行墙体，面向沙发区）
  {
    id: 'facility-coffee',
    label: 'Skill 咖啡茶水吧',
    subtitle: '三端技能库 · 点击萃取热气并开启技能屋',
    spriteId: 'prop_coffee_bar',
    gridX: 5.94,
    gridY: 7.26,
    scale: 0.68,
    targetTab: 'skills_mcp',
    badgeKey: 'skills',
  },
];

// [全屋软装与新增 6 房专属陈设] 右上实墙软装 + 会议复盘室白板 + 老板访客真皮沙发 + 休闲双人沙发茶几 + 绿植
export interface WallDecorPlacement {
  id: string;
  spriteId: string;
  layer: 'wall' | 'rug' | 'floor';
  screenX?: number;
  screenY?: number;
  gridX?: number;
  gridY?: number;
  scale: number;
  shadowRx?: number;
  shadowRy?: number;
  clickTab?: 'retros' | 'boss' | 'skills_mcp';
}

export const OFFICE_DECOR_ITEMS: ReadonlyArray<WallDecorPlacement> = [
  // 老板全景套间门口迎宾织纹地毯
  { id: 'rug-boss-door', spriteId: 'decor_rug_lounge', layer: 'rug', gridX: 1.95, gridY: 2.0, scale: 0.82 },
  // 老板全景套间：真皮访客小沙发 + 顶角高盆栽
  { id: 'floor-boss-sofa', spriteId: 'prop_boss_sofa', layer: 'floor', gridX: 1.68, gridY: 0.56, scale: 0.62, shadowRx: 17, shadowRy: 7 },
  { id: 'floor-boss-plant', spriteId: 'decor_potted_monstera', layer: 'floor', gridX: 0.48, gridY: 0.56, scale: 0.56, shadowRx: 10, shadowRy: 5 },
  // 新增玻璃会议复盘室：可点击复盘图表白板（点击直达复盘墙，有活跃复盘时亮柔和微光）
  { id: 'wall-retro-whiteboard', spriteId: 'prop_retro_whiteboard', layer: 'wall', screenX: 814, screenY: 306, scale: 0.78, clickTab: 'retros' },
  // 右上半面米白实墙软装（完全保留：徽章 / 空调 / 奖杯架 / 复古双海报）
  { id: 'wall-company-plaque', spriteId: 'decor_company_plaque', layer: 'wall', screenX: 862, screenY: 214, scale: 0.88 },
  { id: 'wall-ac-unit', spriteId: 'decor_ac_unit', layer: 'wall', screenX: 926, screenY: 236, scale: 0.9 },
  { id: 'wall-trophy-shelf', spriteId: 'decor_trophy_shelf', layer: 'wall', screenX: 892, screenY: 294, scale: 0.92 },
  { id: 'wall-game-posters', spriteId: 'decor_game_posters', layer: 'wall', screenX: 966, screenY: 314, scale: 0.94 },
  // 游戏室与主厅全景角落大盆栽
  { id: 'floor-monstera-right', spriteId: 'decor_potted_monstera', layer: 'floor', gridX: 7.75, gridY: 0.65, scale: 0.8, shadowRx: 14, shadowRy: 7 },
  { id: 'floor-monstera-left', spriteId: 'decor_potted_monstera', layer: 'floor', gridX: 0.36, gridY: 7.82, scale: 0.72, shadowRx: 12, shadowRy: 6 },
  // 前排开放休闲角：双人沙发茶几（稳立玻璃门外前侧）+ 角落立灯盆栽 + 右侧通道饮水机（全零穿门框！）
  { id: 'floor-water-cooler', spriteId: 'decor_water_cooler', layer: 'floor', gridX: 8.06, gridY: 5.72, scale: 0.64, shadowRx: 9, shadowRy: 4.5 },
  { id: 'floor-lounge-sofa', spriteId: 'prop_lounge_sofa', layer: 'floor', gridX: 7.34, gridY: 7.46, scale: 0.72, shadowRx: 25, shadowRy: 11 },
  { id: 'floor-lounge-lamp', spriteId: 'prop_floor_lamp_plant', layer: 'floor', gridX: 6.46, gridY: 8.24, scale: 0.64, shadowRx: 11, shadowRy: 5.5 },
];

// [实时像素挂钟坐标] 挂在全景幕墙右端与公司徽章之间的米白实墙正中（点击触发快照强制同步）
export const LIVE_WALL_CLOCK_POS = { x: 824, y: 204 };

// [墙面可交互软装映射] 将接入配置、复盘墙、项目规范入口自然藏入墙面实体物件中，取代顶部冗余导航栏
export interface WallInteractiveSpec {
  decorId: string;
  hitId: string;
  kind: 'plaque' | 'decor_link';
  label: string;
  subtitle: string;
  targetTab: 'connectors' | 'retros' | 'projects';
}

export const WALL_INTERACTIVE_SPECS: Readonly<Record<string, WallInteractiveSpec>> = {
  'wall-company-plaque': {
    decorId: 'wall-company-plaque',
    hitId: 'scene-company-plaque',
    kind: 'plaque',
    label: '公司铭牌 · 接入配置',
    subtitle: '团队编制 · 多引擎开关 · Push / Feed / Pull',
    targetTab: 'connectors',
  },
  'wall-trophy-shelf': {
    decorId: 'wall-trophy-shelf',
    hitId: 'scene-trophy-shelf',
    kind: 'decor_link',
    label: '公司奖杯架 · 演进复盘',
    subtitle: '复盘编年史 · Git 演进记录',
    targetTab: 'retros',
  },
  'wall-game-posters': {
    decorId: 'wall-game-posters',
    hitId: 'scene-game-posters',
    kind: 'decor_link',
    label: '游戏海报墙 · 项目规范',
    subtitle: '游戏研发室项目 · 冻结红绿灯',
    targetTab: 'projects',
  },
};

// [场景热区透视锚点] 点击极简 HUD 的「✦」按钮时在 38F 办公室中浮出指引，平时 100% 保持纯净画布
export interface ScenePeekPin {
  id: string;
  label: string;
  screenX: number;
  screenY: number;
  accent: 'gold' | 'blue' | 'mint' | 'coral';
}

export function buildScenePeekPins(): ReadonlyArray<ScenePeekPin> {
  const boss = gridToScreen(BOSS_OFFICE_DESK.gridX, BOSS_OFFICE_DESK.gridY);
  const shelf = gridToScreen(0.48, 2.92);
  const conf = gridToScreen(3.72, 1.12);
  const notice = gridToScreen(5.9, 0.58);
  const server = gridToScreen(6.42, 6.08);
  const coffee = gridToScreen(5.94, 7.26);
  return [
    { id: 'boss', label: '老板桌·决策/实景屏', screenX: boss.x, screenY: boss.y - 52, accent: 'gold' },
    { id: 'window', label: '幕墙·昼夜/城景', screenX: 348, screenY: 222, accent: 'blue' },
    { id: 'clock', label: '挂钟·刷新', screenX: LIVE_WALL_CLOCK_POS.x - 16, screenY: LIVE_WALL_CLOCK_POS.y - 16, accent: 'mint' },
    { id: 'plaque', label: '铭牌·接入配置', screenX: 902, screenY: 162, accent: 'gold' },
    { id: 'conf', label: '会议室·复盘', screenX: conf.x, screenY: conf.y - 44, accent: 'blue' },
    { id: 'shelf', label: '书架·复盘', screenX: shelf.x, screenY: shelf.y - 62, accent: 'blue' },
    { id: 'notice', label: '公告·项目规范', screenX: notice.x, screenY: notice.y - 60, accent: 'coral' },
    { id: 'server', label: '机房·多引擎/MCP', screenX: server.x, screenY: server.y - 66, accent: 'blue' },
    { id: 'coffee', label: '咖啡吧·Skill库', screenX: coffee.x, screenY: coffee.y - 52, accent: 'mint' },
  ];
}

// [分房间安全漫游点] 主大厅员工在暖木走廊/会议室门前/书架边漫游（绝不踩进电梯核心筒水泥墙顶与玻璃壁！）
export interface RoamWaypoint {
  room: 'main_hall' | 'game_studio';
  gx: number;
  gy: number;
  mood: 'coffee' | 'reading' | 'slacking';
  label: string;
  shortIcon: string;
}

export const LOUNGE_WAYPOINTS: ReadonlyArray<RoamWaypoint> = [
  { room: 'main_hall', gx: 1.56, gy: 4.18, mood: 'coffee', label: '幕墙边喝咖啡看城景', shortIcon: '☕' },
  { room: 'main_hall', gx: 3.12, gy: 2.55, mood: 'reading', label: '路过玻璃会议复盘室', shortIcon: '📖' },
  { room: 'main_hall', gx: 1.48, gy: 5.12, mood: 'slacking', label: '窗边高空发呆中', shortIcon: '☁' },
  { room: 'main_hall', gx: 3.05, gy: 3.72, mood: 'coffee', label: '电梯厅口散步摸鱼', shortIcon: '☕' },
  { room: 'game_studio', gx: 4.68, gy: 2.68, mood: 'reading', label: '路过游戏室玻璃门', shortIcon: '📌' },
  { room: 'game_studio', gx: 5.85, gy: 1.18, mood: 'reading', label: '围观项目公告栏', shortIcon: '📌' },
  { room: 'game_studio', gx: 5.85, gy: 2.15, mood: 'coffee', label: '游戏室摸鱼喝咖啡', shortIcon: '☕' },
  { room: 'game_studio', gx: 7.05, gy: 2.15, mood: 'slacking', label: '游戏室伸懒腰', shortIcon: '☁' },
];

// [公司吉祥物 · 像素银渐层巡游路径点] 在主大厅暖木阳光过道与老板门前自由巡游，远离电梯水泥墙头！
export interface CatWaypoint {
  gx: number;
  gy: number;
  preferSleep: boolean;
}

export const CAT_PATROL_WAYPOINTS: ReadonlyArray<CatWaypoint> = [
  { gx: 1.54, gy: 4.35, preferSleep: true },  // 全景落地窗向阳木地板中轴（晒高空太阳蜷成毛球）
  { gx: 1.42, gy: 5.18, preferSleep: false }, // 窗边向阳木走廊
  { gx: 1.62, gy: 3.45, preferSleep: false }, // 复盘书架旁向阳处
  { gx: 2.12, gy: 2.52, preferSleep: false }, // 老板套间玻璃门外迎宾毯（触发老板门自动滑开！）
  { gx: 3.02, gy: 3.22, preferSleep: true },  // 会议室门前阳光空地
];

export interface MoodVisualSpec {
  label: string;
  shortIcon: string;
  bg: string;
  fg: string;
  badgeCls: string;
}

export const MOOD_VISUALS: Record<EmployeeMood, MoodVisualSpec> = {
  working: {
    label: '伏案爆肝敲码中',
    shortIcon: '⚡',
    bg: '#e3f0ff',
    fg: '#1652a6',
    badgeCls: 'bg-kairo-mint-soft text-kairo-mint',
  },
  dispatching: {
    label: '总控秘书派单中',
    shortIcon: '📡',
    bg: '#fff3c4',
    fg: '#8a5500',
    badgeCls: 'bg-kairo-gold/40 text-kairo-ink',
  },
  reviewing: {
    label: '伏案复盘整理中',
    shortIcon: '📝',
    bg: '#eef6ff',
    fg: '#2458a8',
    badgeCls: 'bg-kairo-codex-soft text-kairo-codex',
  },
  coffee: {
    label: '喝咖啡摸鱼中',
    shortIcon: '☕',
    bg: '#ffeed9',
    fg: '#8a4b14',
    badgeCls: 'bg-kairo-claude-soft text-kairo-claude',
  },
  slacking: {
    label: '工位打盹摸鱼中',
    shortIcon: '💤',
    bg: '#eef2f7',
    fg: '#4b617a',
    badgeCls: 'bg-kairo-slate-soft text-kairo-slate',
  },
  reading: {
    label: '溜达看规范摸鱼',
    shortIcon: '📖',
    bg: '#e6f7ef',
    fg: '#176e50',
    badgeCls: 'bg-kairo-mint-soft text-kairo-mint',
  },
  alert: {
    label: '预算告警救火中',
    shortIcon: '❗',
    bg: '#ffe5e5',
    fg: '#b52828',
    badgeCls: 'bg-kairo-coral-soft text-kairo-coral',
  },
};

export function deriveBaseMood(
  agentId: string,
  workState: string,
  evidenceAt: string | null,
  hasActiveSpawns: boolean,
): EmployeeMood {
  if (workState === 'alert') return 'alert';
  if (workState === 'active') {
    if (agentId === 'chief-orchestrator' && hasActiveSpawns) return 'dispatching';
    return 'working';
  }
  if (workState === 'recent' && evidenceAt) {
    const mins = Math.max(0, (Date.now() - Date.parse(evidenceAt)) / 60000);
    // 仅刚结束 15 分钟内呈现文档收尾态，之后自然转为喝咖啡/摸鱼，避免长时间假装伏案工作
    if (mins <= 15) return 'reviewing';
    if (mins <= 180) return 'coffee';
    return 'slacking';
  }
  const hash = agentId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  if (hash % 3 === 0) return 'coffee';
  if (hash % 3 === 1) return 'slacking';
  return 'reading';
}

export interface SpriteOption {
  id: string;
  label: string;
  defaultRoom: RoomId;
}

// [内置 13 套像素角色精灵库] 供任意自定义团队在「接入配置中心」挑选形象
export const AVAILABLE_SPRITE_OPTIONS: ReadonlyArray<SpriteOption> = [
  { id: 'char_chief', label: '总控经理', defaultRoom: 'main_hall' },
  { id: 'char_liveops', label: '商业运营', defaultRoom: 'main_hall' },
  { id: 'char_visual', label: '视觉画师', defaultRoom: 'main_hall' },
  { id: 'char_uiux', label: '前端设计', defaultRoom: 'main_hall' },
  { id: 'char_infra', label: '运维极客', defaultRoom: 'main_hall' },
  { id: 'char_qa', label: '质量验收', defaultRoom: 'main_hall' },
  { id: 'char_strategy', label: '战略顾问', defaultRoom: 'main_hall' },
  { id: 'char_curator', label: '知识馆员', defaultRoom: 'main_hall' },
  { id: 'char_gamedev', label: '制作主控', defaultRoom: 'game_studio' },
  { id: 'char_game_b', label: '策划叙事', defaultRoom: 'game_studio' },
  { id: 'char_game_c', label: '3D 美术', defaultRoom: 'game_studio' },
  { id: 'char_game_d', label: '引擎程序', defaultRoom: 'game_studio' },
  { id: 'char_game_e', label: '测试审查', defaultRoom: 'game_studio' },
];

const VALID_SPRITE_SET = new Set<string>(AVAILABLE_SPRITE_OPTIONS.map((s) => s.id));

export function resolveSafeSpriteId(agentId: string, preferred?: string | null): string {
  if (preferred && VALID_SPRITE_SET.has(preferred)) {
    return preferred;
  }
  const sum = agentId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return AVAILABLE_SPRITE_OPTIONS[sum % AVAILABLE_SPRITE_OPTIONS.length].id;
}

const MAIN_HALL_SLOT_IDS: ReadonlyArray<string> = [
  'chief-orchestrator',
  'retro-curator',
  'liveops-config',
  'visual-art-3d',
  'infra-nas-ops',
  'ui-ux-craft',
  'qa-release-verifier',
  'personal-strategy',
];

const GAME_STUDIO_SLOT_IDS: ReadonlyArray<string> = [
  'game-line-a',
  'game-line-b',
  'game-line-c',
  'game-line-d',
  'game-line-e',
];

// [动态工位分配器] 原版 13 岗精确落位；自定义 / 自动发现 / 外部推送的 Agent 自动分配所属房间空位
export function resolveAgentDeskMap(agents: ReadonlyArray<AgentEmployee>): Map<string, DeskPlacement> {
  const result = new Map<string, DeskPlacement>();
  const usedSlots = new Set<string>();
  const remaining: AgentEmployee[] = [];

  for (const emp of agents) {
    const exact = AGENT_DESK_LAYOUT[emp.id];
    if (exact && !usedSlots.has(emp.id)) {
      usedSlots.add(emp.id);
      result.set(emp.id, exact);
    } else {
      remaining.push(emp);
    }
  }

  const freeMain = MAIN_HALL_SLOT_IDS.filter((id) => !usedSlots.has(id));
  const freeStudio = GAME_STUDIO_SLOT_IDS.filter((id) => !usedSlots.has(id));

  for (const emp of remaining) {
    const primaryPool = emp.room === 'game_studio' ? freeStudio : freeMain;
    const secondaryPool = emp.room === 'game_studio' ? freeMain : freeStudio;
    const slotKey = primaryPool.shift() ?? secondaryPool.shift();
    if (!slotKey) break;
    const template = AGENT_DESK_LAYOUT[slotKey];
    if (template) {
      result.set(emp.id, {
        ...template,
        agentId: emp.id,
      });
    }
  }

  return result;
}

export interface EvidenceConfidenceSpec {
  label: string;
  detail: string;
  cls: string;
}

// [归属观测置信度徽章] 诚实标注数据来源可信级别：实时直采 / 显式角色 / 项目推断 / 待机
export function resolveEvidenceConfidence(agent: AgentEmployee): EvidenceConfidenceSpec {
  const note = agent.evidenceNote || '';
  if (agent.workState === 'alert') {
    return {
      label: '规则告警',
      detail: note || '触发 12KB 文档体积预算或异常规则',
      cls: 'bg-kairo-coral-soft text-kairo-coral',
    };
  }
  if (agent.workState === 'active') {
    if (note.includes('显式') || note.includes('心跳') || note.includes('直采')) {
      return {
        label: '实证直采',
        detail: note,
        cls: 'bg-kairo-mint-soft text-kairo-mint',
      };
    }
    return {
      label: '实时活跃',
      detail: note || '近 5 分钟内观测到活跃会话',
      cls: 'bg-kairo-mint-soft text-kairo-mint',
    };
  }
  if (agent.workState === 'recent') {
    return {
      label: note.includes('推断') ? '项目推断' : '近期记录',
      detail: note || '24 小时内存在真实会话证据',
      cls: 'bg-kairo-codex-soft text-kairo-codex',
    };
  }
  return {
    label: '待机巡检',
    detail: note || '近 24 小时暂无活跃会话记录',
    cls: 'bg-kairo-slate-soft text-kairo-slate',
  };
}
