// [全屋独立门体开关引擎]
// 严格对齐建筑真实门洞的 4 扇独立交互门体（老板套间木框玻璃门、游戏研发室推拉门、独立玻璃机房中扇落地玻璃门、安全楼梯防火门）
// 全部支持：① 员工/猫咪经过自动感应开合 + ② 用户直接点击手动开关，参与真实 depth = gx + gy 遮挡（滑开时丝滑藏入相邻隔断背后！）

export type DoorVisualStyle = 'wood_glass' | 'frosted_glass' | 'server_glass' | 'fire_steel';

export interface DoorSpec {
  id: string;
  label: string;
  style: DoorVisualStyle;
  kind: 'slide' | 'swing';
  // 门洞中心等距网格坐标（用于自动感应距离计算与 Z-Order 深度排序）
  gridX: number;
  gridY: number;
  depth: number;
  // 门洞底边两端屏幕坐标 (x0, y0) -> (x1, y1) 及门高
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  height: number;
  // 推拉滑动方向 (+1 沿 p0->p1，-1 反向)
  slideDir: 1 | -1;
}

export interface DoorRuntimeState {
  openProgress: number; // 0 = 闭合, 1 = 全开
  manualTarget: boolean | null;
  manualUntilMs: number;
  sensorTriggered: boolean;
}

export function createDoorStateMap(specs: ReadonlyArray<DoorSpec>): Map<string, DoorRuntimeState> {
  const map = new Map<string, DoorRuntimeState>();
  for (const s of specs) {
    map.set(s.id, {
      openProgress: 0,
      manualTarget: null,
      manualUntilMs: 0,
      sensorTriggered: false,
    });
  }
  return map;
}

// [用户点击手动切换门体] 优先级高于自动感应，保持 7 秒后恢复自动感应态
export function toggleDoorManual(map: Map<string, DoorRuntimeState>, doorId: string, now: number): boolean {
  const st = map.get(doorId);
  if (!st) return false;
  const currentlyOpen = st.openProgress > 0.45;
  st.manualTarget = !currentlyOpen;
  st.manualUntilMs = now + 7000;
  return st.manualTarget;
}

// [每帧更新全屋门体] 结合角色/猫咪实时坐标自动感应 + 平滑开合插值
export function stepOfficeDoors(
  specs: ReadonlyArray<DoorSpec>,
  map: Map<string, DoorRuntimeState>,
  entities: ReadonlyArray<{ gx: number; gy: number }>,
  dt: number,
  now: number,
): void {
  const sec = dt / 1000;
  for (const spec of specs) {
    let st = map.get(spec.id);
    if (!st) {
      st = { openProgress: 0, manualTarget: null, manualUntilMs: 0, sensorTriggered: false };
      map.set(spec.id, st);
    }

    let near = false;
    for (const ent of entities) {
      if (Math.hypot(ent.gx - spec.gridX, ent.gy - spec.gridY) <= 1.05) {
        near = true;
        break;
      }
    }
    st.sensorTriggered = near;

    if (st.manualTarget !== null && now > st.manualUntilMs) {
      st.manualTarget = null;
    }

    const wantOpen = st.manualTarget !== null ? st.manualTarget : near;
    if (wantOpen) {
      st.openProgress = Math.min(1, st.openProgress + sec * 3.1);
    } else {
      st.openProgress = Math.max(0, st.openProgress - sec * 2.1);
    }
  }
}

// [绘制与底板原画质感 100% 融为一体的 2.5D 等距门扇]
export function drawInteractiveDoor(
  ctx: CanvasRenderingContext2D,
  spec: DoorSpec,
  st: DoorRuntimeState,
  isHovered: boolean,
  now: number,
): { x: number; y: number; w: number; h: number } {
  const open = st.openProgress;
  const dx = spec.x1 - spec.x0;
  const dy = spec.y1 - spec.y0;
  const h = spec.height;

  ctx.save();

  // 1) 开门时的细腻空间溢光
  if (open > 0.06) {
    if (spec.style === 'server_glass') {
      ctx.fillStyle = `rgba(56, 189, 248, ${(0.2 * open).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(spec.x0, spec.y0);
      ctx.lineTo(spec.x1, spec.y1);
      ctx.lineTo(spec.x1 - 12, spec.y1 + 10);
      ctx.lineTo(spec.x0 - 12, spec.y0 + 10);
      ctx.closePath();
      ctx.fill();
    } else if (spec.style === 'fire_steel') {
      ctx.fillStyle = `rgba(253, 224, 71, ${(0.3 * open).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(spec.x0, spec.y0 - h);
      ctx.lineTo(spec.x1, spec.y1 - h);
      ctx.lineTo(spec.x1, spec.y1);
      ctx.lineTo(spec.x0, spec.y0);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 2) 计算门扇当前绘制四顶点
  let ax0 = spec.x0;
  let ay0 = spec.y0;
  let ax1 = spec.x1;
  let ay1 = spec.y1;

  if (spec.kind === 'slide') {
    const shift = open * 0.88 * spec.slideDir;
    ax0 = spec.x0 + dx * shift;
    ay0 = spec.y0 + dy * shift;
    ax1 = spec.x1 + dx * shift;
    ay1 = spec.y1 + dy * shift;
  } else {
    // 安全楼梯防火门：绕左铰链 (x0, y0) 向内轻推旋转
    const ang = open * 1.05;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    ax1 = spec.x0 + dx * cosA - dy * sinA * 0.35;
    ay1 = spec.y0 + dy * cosA - Math.abs(dx) * sinA * 0.28;
  }

  // 精准匹配底板原建筑的材质色板
  const kickCol =
    spec.style === 'wood_glass'
      ? '#9b6438'
      : spec.style === 'frosted_glass'
        ? '#e8dec9'
        : '#5b697a';
  const glassCol =
    spec.style === 'wood_glass'
      ? 'rgba(196, 224, 240, 0.34)'
      : spec.style === 'server_glass'
        ? 'rgba(176, 218, 240, 0.28)'
        : spec.style === 'fire_steel'
          ? 'rgba(126, 140, 156, 0.94)'
          : 'rgba(182, 220, 236, 0.38)';
  const strokeCol =
    isHovered
      ? '#f5b726'
      : spec.style === 'wood_glass'
        ? '#5b361c'
        : spec.style === 'server_glass'
          ? '#4b5a6c'
          : spec.style === 'fire_steel'
            ? '#475569'
            : '#5c5346';

  // 门扇整体底板
  ctx.beginPath();
  ctx.moveTo(ax0, ay0 - h);
  ctx.lineTo(ax1, ay1 - h);
  ctx.lineTo(ax1, ay1);
  ctx.lineTo(ax0, ay0);
  ctx.closePath();
  ctx.fillStyle = glassCol;
  ctx.fill();

  // 下半实心踢脚板：仅木门和游戏室米白隔断门绘制（落地玻璃机房门保持全高通透落地玻璃！）
  if (spec.style === 'wood_glass' || spec.style === 'frosted_glass') {
    const kickH = Math.round(h * 0.44);
    ctx.beginPath();
    ctx.moveTo(ax0, ay0 - kickH);
    ctx.lineTo(ax1, ay1 - kickH);
    ctx.lineTo(ax1, ay1);
    ctx.lineTo(ax0, ay0);
    ctx.closePath();
    ctx.fillStyle = kickCol;
    ctx.fill();

    // 中腰横档线
    ctx.strokeStyle = spec.style === 'wood_glass' ? '#6d4121' : '#9c927f';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ax0, ay0 - kickH);
    ctx.lineTo(ax1, ay1 - kickH);
    ctx.stroke();

    // 底部深灰/深棕踢脚边
    if (spec.style === 'frosted_glass') {
      ctx.beginPath();
      ctx.moveTo(ax0, ay0 - 6);
      ctx.lineTo(ax1, ay1 - 6);
      ctx.lineTo(ax1, ay1);
      ctx.lineTo(ax0, ay0);
      ctx.closePath();
      ctx.fillStyle = '#5e6b78';
      ctx.fill();
    }
  }

  // 玻璃斜向高光条（与底板玻璃反光笔触保持同一斜度）
  if (spec.style !== 'fire_steel') {
    const mx = (ax0 + ax1) * 0.5;
    const my = (ay0 + ay1) * 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mx - 5, my - h * 0.78);
    ctx.lineTo(mx + 3, my - h * 0.54);
    ctx.stroke();
  }

  // 门扇外框描边（悬停时金色反馈，平时细腻融于建筑）
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = isHovered ? 2.1 : spec.style === 'server_glass' ? 2.0 : 1.4;
  ctx.beginPath();
  ctx.moveTo(ax0, ay0 - h);
  ctx.lineTo(ax1, ay1 - h);
  ctx.lineTo(ax1, ay1);
  ctx.lineTo(ax0, ay0);
  ctx.closePath();
  ctx.stroke();

  // 门把手像素点
  const handleFrac = spec.style === 'fire_steel' ? 0.78 : spec.slideDir > 0 ? 0.2 : 0.8;
  const hx = Math.round(ax0 + (ax1 - ax0) * handleFrac);
  const hy = Math.round(ay0 + (ay1 - ay0) * handleFrac - h * 0.44);
  ctx.fillStyle = spec.style === 'wood_glass' ? '#f5b726' : '#e2e8f0';
  ctx.fillRect(hx - 1, hy - 2, 2, 5);

  // 安全防火门上方：不重复绘制绿色牌（保留底板高清 EXIT 标），仅在原位 (515, 616) 轻施柔呼吸绿光晕
  if (spec.style === 'fire_steel') {
    const pulse = open > 0.2 ? 0.48 : 0.16 + 0.12 * Math.sin(now * 0.0045);
    ctx.fillStyle = `rgba(74, 222, 128, ${pulse.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(516, 616, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  const minX = Math.min(spec.x0, spec.x1, ax0, ax1) - 4;
  const maxX = Math.max(spec.x0, spec.x1, ax0, ax1) + 4;
  const minY = Math.min(spec.y0, spec.y1, ay0, ay1) - h - 4;
  const maxY = Math.max(spec.y0, spec.y1, ay0, ay1) + 4;
  return { x: Math.round(minX), y: Math.round(minY), w: Math.round(maxX - minX), h: Math.round(maxY - minY) };
}
