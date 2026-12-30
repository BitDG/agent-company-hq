// [真 3D 等距双井道电梯动画引擎 · 真实楼层标高与严格安全门锁时序]
// 铁律：
// 1) 1 层楼严格对齐左观光井道真实玻璃窗格高度 = 62px：
//    - 38F（本层）：轿厢底边严格踩稳在第一道 38F 地板斜横梁 (365, 540) -> (407, 561) 上沿，绝不半截掉进 37F；
//    - 37F（下层）：完整落于第二格玻璃窗格 (542..604)；
//    - 36F（更下层）：自下方 2:1 斜楼板顺滑爬出 / 沉入；
// 2) 严格电梯安全门锁状态机：
//    - 上行时门头用 floor 取整（36 ▲ → 37 ▲），未停稳到 38.0F 绝对不显示 38、绝对不开门；
//    - 抵达 38.0F 后先进入 520ms arrived_ding 停稳亮灯期（门依然 100% 闭合），随后才滑开门；
//    - 关门必须完全合拢 (doorOpenProgress === 0) 并停顿 280ms 锁门确认 (closed_lock) 后，轿厢才开始下行；
// 3) 1 号左梯与 2 号右梯独立状态机：点击左门/左井道呼叫 1 号梯，点击右门呼叫 2 号梯，绝不误开对侧门。

export type ElevatorPhase =
  | 'idle_closed'
  | 'ascending'
  | 'arrived_ding'
  | 'opening'
  | 'open'
  | 'closing'
  | 'closed_lock'
  | 'descending';

export interface ElevatorShaftGeometry {
  leftShaftX: number;
  leftShaftW: number;
  leftShaftTopY: number;
  leftShaftFloorY: number; // 38F 停靠时轿厢西顶角 W_top（西底 = leftShaftFloorY + 48，严密踩在 38F 地板斜梁 540 上！）
  pxPerFloor: number; // 精确匹配左玻璃幕墙相邻两道斜横梁间距 = 62px/层
  doorLeftX: number;
  doorLeftY: number;
  doorRightX: number;
  doorRightY: number;
  doorHalfW: number;
  doorH: number;
  doorSlopeY: number;
  depth: number;
}

export interface SingleCarState {
  phase: ElevatorPhase;
  phaseElapsedMs: number;
  carFloor: number; // 35.0 .. 38.0
  targetFloor: number;
  doorOpenProgress: number; // 0 = 完全闭合, 1 = 完全滑开
  dingGlow: number;
  nextAutoCycleMs: number;
}

export interface ElevatorState {
  left: SingleCarState;
  right: SingleCarState;
  hovered: boolean;
}

export function createInitialElevatorState(): ElevatorState {
  return {
    // 1 号左梯初始从 36.1F（清晰可见地处于下方玻璃窗格）平稳爬升至 38F
    left: {
      phase: 'ascending',
      phaseElapsedMs: 0,
      carFloor: 36.1,
      targetFloor: 38.0,
      doorOpenProgress: 0,
      dingGlow: 0,
      nextAutoCycleMs: 9500,
    },
    // 2 号右梯平时在 32F~36F 区间值勤（绝不误报 38 却不开门；用户点击右门时可召唤到 38F 停稳再开右门）
    right: {
      phase: 'idle_closed',
      phaseElapsedMs: 0,
      carFloor: 34.0,
      targetFloor: 34.0,
      doorOpenProgress: 0,
      dingGlow: 0,
      nextAutoCycleMs: 999999,
    },
    hovered: false,
  };
}

function triggerSingleCar(car: SingleCarState): void {
  if (car.phase === 'open' || car.phase === 'opening') {
    car.phase = 'closing';
    car.phaseElapsedMs = 0;
    return;
  }
  if (car.phase === 'idle_closed' || car.phase === 'closing' || car.phase === 'closed_lock' || car.phase === 'descending') {
    if (car.carFloor >= 37.98) {
      car.carFloor = 38.0;
      car.phase = 'arrived_ding';
      car.phaseElapsedMs = 0;
      car.dingGlow = 1;
    } else {
      car.targetFloor = 38.0;
      car.doorOpenProgress = 0;
      car.phase = 'ascending';
      car.phaseElapsedMs = 0;
    }
  }
}

// [手动呼叫 / 点击电梯开关] 精准区分点击左梯或右梯，只响应对应那部电梯
export function triggerElevatorInteract(state: ElevatorState, shaft: 'left' | 'right' = 'left'): void {
  triggerSingleCar(shaft === 'right' ? state.right : state.left);
}

function stepSingleCar(car: SingleCarState, dt: number, autoCycle: boolean, homeFloor: number): void {
  car.phaseElapsedMs += dt;
  const sec = dt / 1000;

  if (car.phase === 'ascending') {
    // 门必须保持 100% 紧闭，绝不允许在移动中开门
    car.doorOpenProgress = 0;
    const dist = Math.max(0.02, car.targetFloor - car.carFloor);
    // 匀加速后末端柔和减速精准平层停靠（约 2.1 秒从 36.1F 爬至 38.0F）
    const speed = Math.min(1.05, Math.max(0.38, dist * 1.15));
    car.carFloor = Math.min(car.targetFloor, car.carFloor + speed * sec);
    if (car.carFloor >= car.targetFloor - 0.002) {
      car.carFloor = car.targetFloor;
      car.phase = 'arrived_ding';
      car.phaseElapsedMs = 0;
      car.dingGlow = 1;
    }
  } else if (car.phase === 'arrived_ding') {
    // 严格先停稳平层并亮金灯 520ms（此时门仍 100% 紧闭），确认已到位再进入开门！
    car.doorOpenProgress = 0;
    car.dingGlow = Math.max(0.45, 1 - car.phaseElapsedMs / 750);
    if (car.phaseElapsedMs >= 520) {
      car.phase = 'opening';
      car.phaseElapsedMs = 0;
    }
  } else if (car.phase === 'opening') {
    car.carFloor = 38.0;
    car.doorOpenProgress = Math.min(1, car.doorOpenProgress + sec * 1.65);
    car.dingGlow = Math.max(0.3, car.dingGlow - sec * 0.35);
    if (car.doorOpenProgress >= 1) {
      car.doorOpenProgress = 1;
      car.phase = 'open';
      car.phaseElapsedMs = 0;
    }
  } else if (car.phase === 'open') {
    car.carFloor = 38.0;
    car.doorOpenProgress = 1;
    car.dingGlow = 0.3 + 0.12 * Math.sin(car.phaseElapsedMs * 0.006);
    if (car.phaseElapsedMs >= 3400) {
      car.phase = 'closing';
      car.phaseElapsedMs = 0;
    }
  } else if (car.phase === 'closing') {
    car.carFloor = 38.0;
    car.doorOpenProgress = Math.max(0, car.doorOpenProgress - sec * 1.55);
    car.dingGlow = Math.max(0, car.dingGlow - sec * 1.1);
    if (car.doorOpenProgress <= 0) {
      car.doorOpenProgress = 0;
      car.phase = 'closed_lock';
      car.phaseElapsedMs = 0;
    }
  } else if (car.phase === 'closed_lock') {
    // 严格门锁确认 280ms 后，轿厢才开始启动下行，彻底杜绝“边关门边溜车”
    car.carFloor = 38.0;
    car.doorOpenProgress = 0;
    if (car.phaseElapsedMs >= 280) {
      car.targetFloor = homeFloor;
      car.phase = 'descending';
      car.phaseElapsedMs = 0;
    }
  } else if (car.phase === 'descending') {
    car.doorOpenProgress = 0;
    const dist = Math.max(0.02, car.carFloor - car.targetFloor);
    const speed = Math.min(1.0, Math.max(0.36, dist * 1.05));
    car.carFloor = Math.max(car.targetFloor, car.carFloor - speed * sec);
    if (car.carFloor <= car.targetFloor + 0.002) {
      car.carFloor = car.targetFloor;
      car.phase = 'idle_closed';
      car.phaseElapsedMs = 0;
      car.nextAutoCycleMs = 6500;
    }
  } else {
    car.doorOpenProgress = 0;
    if (autoCycle) {
      car.nextAutoCycleMs -= dt;
      if (car.nextAutoCycleMs <= 0) {
        car.targetFloor = 38.0;
        car.phase = 'ascending';
        car.phaseElapsedMs = 0;
      }
    }
  }
}

export function stepElevatorState(state: ElevatorState, dt: number): void {
  stepSingleCar(state.left, dt, true, 35.8);

  // 2 号右梯：被用户点击召唤时完整走 38F 流程；空闲时在 33F~36F 平缓慢巡（绝不误显示 38）
  if (state.right.phase === 'idle_closed') {
    const rCycle = (performance.now() * 0.000035 + 0.25) % 2;
    const rTri = rCycle <= 1 ? rCycle : 2 - rCycle;
    state.right.carFloor = 33.0 + rTri * 3.0; // 33.0 .. 36.0
  } else {
    stepSingleCar(state.right, dt, false, 34.0);
  }
}

// [严格诚实楼层数字] 未真正平层到达 38.0F 前绝不提前跳变显示 38！
function resolveHonestDisplayFloor(car: SingleCarState): number {
  if (car.carFloor >= 37.98) return 38;
  if (car.phase === 'ascending') {
    return Math.max(32, Math.min(37, Math.floor(car.carFloor + 0.05)));
  }
  if (car.phase === 'descending') {
    return Math.max(32, Math.min(37, Math.floor(car.carFloor + 0.15)));
  }
  return Math.max(32, Math.min(37, Math.round(car.carFloor)));
}

// [锐利 3x5 微像素数字] 单字笔直无锯齿，十位与个位之间沿墙面 -0.5 斜率自然抬高 2px
const DIGIT_3X5: Record<string, string[]> = {
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
};

function drawCrispSlantedFloorDigits(
  ctx: CanvasRenderingContext2D,
  leftX: number,
  leftY: number,
  floorInt: number,
  color: string,
): void {
  const s = String(Math.max(32, Math.min(38, floorInt)));
  ctx.fillStyle = color;
  for (let d = 0; d < s.length; d++) {
    const glyph = DIGIT_3X5[s[d]] ?? DIGIT_3X5['8'];
    const ox = Math.round(leftX + d * 4);
    const oy = Math.round(leftY - d * 2);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 3; c++) {
        if (glyph[r][c] === '1') {
          ctx.fillRect(ox + c, oy + r, 1, 1);
        }
      }
    }
  }
}

function fillIsoQuad(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  h: number,
  fill: string | CanvasGradient,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1, y1 + h);
  ctx.lineTo(x0, y0 + h);
  ctx.closePath();
  ctx.fill();
}

// [精确楼层 -> 轿厢西顶角 Y 映射] 严格按 62px/层 与左观光井道三层真实玻璃横档 1:1 对齐！
function computeLeftCarWestTopY(geom: ElevatorShaftGeometry, carFloor: number): number {
  const floorsBelow38 = Math.max(0, 38.0 - carFloor);
  return geom.leftShaftFloorY + floorsBelow38 * geom.pxPerFloor;
}

export function getLeftShaftCarLightAnchor(
  geom: ElevatorShaftGeometry,
  state: ElevatorState,
  singleFloorOnly = false,
): { x: number; y: number; visible: number } {
  const wTopY = computeLeftCarWestTopY(geom, state.left.carFloor);
  const centerX = geom.leftShaftX + geom.leftShaftW * 0.5;
  const centerY = wTopY + geom.leftShaftW * 0.25 + 22;
  const cutoffY = singleFloorOnly ? 536 : 636;
  const fadeSpan = singleFloorOnly ? 18 : 28;
  const visible = centerY < cutoffY ? 1 : Math.max(0, 1 - (centerY - cutoffY) / fadeSpan);
  return { x: centerX, y: centerY, visible };
}

// [真 3D 双井道轿厢渲染器]
// 1 号左井道 38F 停靠时：轿厢西顶 = 492，西底 = 540（严丝合缝踩稳在 38F 地板斜横梁 542 上沿！）
// 37F 时：轿厢西顶 = 554，西底 = 602（严丝合缝落于第二格 37F 玻璃窗格正中！）
// 36F 时：轿厢西顶 = 616，底端沉入 2:1 斜混凝土楼板下方！
export function drawCutawayElevatorShaft(
  ctx: CanvasRenderingContext2D,
  geom: ElevatorShaftGeometry,
  state: ElevatorState,
  now: number,
  emissiveGlassOnly = false,
  singleFloorOnly = false,
): void {
  const carH = 48;

  // ========== 1) 1 号主井道（左观光井道 + 顶部俯视方腔）==========
  {
    const wTopX = 365;
    const wTopY = computeLeftCarWestTopY(geom, state.left.carFloor);

    // 1 号井道等距基底向量：W->N = (+46, -23)，W->S = (+54, +27)
    const nTopX = wTopX + 46;
    const nTopY = wTopY - 23;
    const eTopX = nTopX + 54;
    const eTopY = nTopY + 27;
    const sTopX = wTopX + 54;
    const sTopY = wTopY + 27;

    ctx.save();
    // 7 边形真 3D 井道可见内腔裁切（单层挂件态底沿严密止于 38F 钢门槛上沿，不伸出楼板底边）
    ctx.beginPath();
    ctx.moveTo(364.5, 469);
    ctx.lineTo(411, 446);
    ctx.lineTo(468, 474.5);
    ctx.lineTo(419, 499);
    ctx.lineTo(407, 493);
    ctx.lineTo(407, singleFloorOnly ? 555 : 653);
    ctx.lineTo(364.5, singleFloorOnly ? 534 : 632);
    ctx.closePath();
    ctx.clip();

    if (!emissiveGlassOnly) {
      // 1a) 3D 完整金属菱形顶盖（停在 38F 时优雅稳坐井道深处约 24px，一眼看出已升至顶层 38F！）
      const roofGrad = ctx.createLinearGradient(nTopX, nTopY, sTopX, sTopY);
      roofGrad.addColorStop(0, '#6b7280');
      roofGrad.addColorStop(0.55, '#525b68');
      roofGrad.addColorStop(1, '#3b434f');
      ctx.fillStyle = roofGrad;
      ctx.beginPath();
      ctx.moveTo(nTopX, nTopY);
      ctx.lineTo(eTopX, eTopY);
      ctx.lineTo(sTopX, sTopY);
      ctx.lineTo(wTopX, wTopY);
      ctx.closePath();
      ctx.fill();

      const inset = 0.14;
      const cx = (nTopX + sTopX) * 0.5;
      const cy = (nTopY + sTopY) * 0.5;
      const lerp = (ax: number, ay: number, t: number): [number, number] => [
        ax + (cx - ax) * t,
        ay + (cy - ay) * t,
      ];
      const [inN_x, inN_y] = lerp(nTopX, nTopY, inset);
      const [inE_x, inE_y] = lerp(eTopX, eTopY, inset);
      const [inS_x, inS_y] = lerp(sTopX, sTopY, inset);
      const [inW_x, inW_y] = lerp(wTopX, wTopY, inset);

      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(inN_x, inN_y);
      ctx.lineTo(inE_x, inE_y);
      ctx.lineTo(inS_x, inS_y);
      ctx.lineTo(inW_x, inW_y);
      ctx.closePath();
      ctx.stroke();

      // 顶盖检修舱盖
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy - 5);
      ctx.lineTo(cx + 16, cy + 2);
      ctx.lineTo(cx + 8, cy + 6);
      ctx.lineTo(cx - 6, cy - 1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // 顶盖工字钢曳引横梁
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cx - 14, cy + 7);
      ctx.lineTo(cx + 14, cy - 7);
      ctx.stroke();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx - 13, cy + 6.5);
      ctx.lineTo(cx + 13, cy - 6.5);
      ctx.stroke();

      // 顶盖前缘安全警示微边
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(wTopX + 2, wTopY + 1);
      ctx.lineTo(sTopX - 2, sTopY - 1);
      ctx.stroke();

      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(nTopX, nTopY);
      ctx.lineTo(eTopX, eTopY);
      ctx.lineTo(sTopX, sTopY);
      ctx.lineTo(wTopX, wTopY);
      ctx.closePath();
      ctx.stroke();

      // 1b) 中心曳引双钢索（严格在井道内渐隐延伸）
      const cableTopY = 446;
      if (cy - 4 > cableTopY) {
        const ropeGrad = ctx.createLinearGradient(cx, cableTopY, cx, cy);
        ropeGrad.addColorStop(0, 'rgba(148, 163, 184, 0.15)');
        ropeGrad.addColorStop(0.28, 'rgba(148, 163, 184, 0.85)');
        ropeGrad.addColorStop(1, 'rgba(203, 213, 225, 0.95)');
        ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
        ctx.fillRect(Math.round(cx - 3), cableTopY, 2, Math.max(0, Math.round(cy - cableTopY - 1)));
        ctx.fillRect(Math.round(cx + 2), cableTopY, 2, Math.max(0, Math.round(cy - cableTopY - 1)));
        ctx.fillStyle = ropeGrad;
        ctx.fillRect(Math.round(cx - 3), cableTopY, 1, Math.max(0, Math.round(cy - cableTopY - 1)));
        ctx.fillRect(Math.round(cx + 2), cableTopY, 1, Math.max(0, Math.round(cy - cableTopY - 1)));
      }

      // 1c) 前左观光立面金属外框
      fillIsoQuad(ctx, wTopX, wTopY, sTopX, sTopY, carH, '#374151');
      fillIsoQuad(ctx, wTopX + 1.5, wTopY + 1.5, sTopX - 1.5, sTopY + 1.5, carH - 3, '#64748b');
    }

    // 1d) 温暖发光观光玻璃内腔
    const glowPulse = 0.9 + 0.1 * Math.sin(now * 0.0045);
    const winGrad = ctx.createLinearGradient(wTopX + 4, wTopY + 5, wTopX + 4, wTopY + carH - 7);
    winGrad.addColorStop(0, `rgba(255, 248, 222, ${glowPulse.toFixed(2)})`);
    winGrad.addColorStop(0.35, `rgba(238, 206, 144, ${(glowPulse * 0.96).toFixed(2)})`);
    winGrad.addColorStop(0.78, `rgba(184, 134, 75, ${(glowPulse * 0.95).toFixed(2)})`);
    winGrad.addColorStop(1, `rgba(128, 84, 42, ${(glowPulse * 0.95).toFixed(2)})`);
    fillIsoQuad(ctx, wTopX + 4, wTopY + 5.5, sTopX - 4, sTopY + 5.5, carH - 12, winGrad);

    fillIsoQuad(ctx, wTopX + 5.5, wTopY + 6.5, sTopX - 5.5, sTopY + 6.5, 2.5, '#fffef2');
    fillIsoQuad(ctx, wTopX + 5, wTopY + 25, sTopX - 5, sTopY + 25, 2, '#78350f');
    fillIsoQuad(ctx, wTopX + 5, wTopY + 24.4, sTopX - 5, sTopY + 24.4, 1, '#fef3c7');

    if (!emissiveGlassOnly) {
      fillIsoQuad(ctx, wTopX + 1, wTopY + carH, sTopX - 1, sTopY + carH, 4.5, '#1e293b');
      fillIsoQuad(ctx, wTopX + 3, wTopY + carH + 1, sTopX - 3, sTopY + carH + 1, 2, '#475569');
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(wTopX, wTopY);
      ctx.lineTo(sTopX, sTopY);
      ctx.lineTo(sTopX, sTopY + carH);
      ctx.lineTo(wTopX, wTopY + carH);
      ctx.closePath();
      ctx.stroke();
    }

    ctx.restore();
  }

  // ========== 2) 2 号暗井道（右井道俯视方腔，严格按 62px/层 与 2 号右梯完全同步！）==========
  if (!emissiveGlassOnly) {
    const rBelow = Math.max(0, 38.0 - state.right.carFloor);
    // 2 号井道 38F 停靠时西顶角在 (419, 463)，按 62px/层 下沉入暗影
    const w2X = 419;
    const w2Y = 463 + rBelow * geom.pxPerFloor;
    const n2X = w2X + 45;
    const n2Y = w2Y - 22.5;
    const e2X = n2X + 56;
    const e2Y = n2Y + 28;
    const s2X = w2X + 56;
    const s2Y = w2Y + 28;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(419, 439);
    ctx.lineTo(464, 417);
    ctx.lineTo(520, 445);
    ctx.lineTo(475, 467);
    ctx.closePath();
    ctx.clip();

    const rGrad = ctx.createLinearGradient(n2X, n2Y, s2X, s2Y);
    rGrad.addColorStop(0, '#5a6370');
    rGrad.addColorStop(1, '#363e4a');
    ctx.fillStyle = rGrad;
    ctx.beginPath();
    ctx.moveTo(n2X, n2Y);
    ctx.lineTo(e2X, e2Y);
    ctx.lineTo(s2X, s2Y);
    ctx.lineTo(w2X, w2Y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const c2x = (n2X + s2X) * 0.5;
    const c2y = (n2Y + s2Y) * 0.5;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(c2x - 12, c2y + 6);
    ctx.lineTo(c2x + 12, c2y - 6);
    ctx.stroke();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(c2x - 11, c2y + 5.5);
    ctx.lineTo(c2x + 11, c2y - 5.5);
    ctx.stroke();

    const rTopY = 418;
    if (c2y - 3 > rTopY) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
      ctx.fillRect(Math.round(c2x - 2), rTopY, 2, Math.round(c2y - rTopY));
      ctx.fillRect(Math.round(c2x + 2), rTopY, 2, Math.round(c2y - rTopY));
      ctx.fillStyle = 'rgba(186, 198, 214, 0.78)';
      ctx.fillRect(Math.round(c2x - 2), rTopY, 1, Math.round(c2y - rTopY));
      ctx.fillRect(Math.round(c2x + 2), rTopY, 1, Math.round(c2y - rTopY));
    }

    ctx.restore();
  }
}

export interface ElevatorHitRegions {
  leftDoor: { x: number; y: number; w: number; h: number };
  rightDoor: { x: number; y: number; w: number; h: number };
}

// [双部暖银灰不锈钢电梯大厅门 + 诚实斜排门头 LED + 豪华胡桃木等距轿厢内景 + 呼叫微灯]
export function drawElevatorLobbyDoors(
  ctx: CanvasRenderingContext2D,
  geom: ElevatorShaftGeometry,
  state: ElevatorState,
  hoveredId: string | null,
): ElevatorHitRegions {
  const drawSingleDoor = (
    cx: number,
    cy: number,
    car: SingleCarState,
    isHovered: boolean,
    ledBoxLeftX: number,
    ledBoxTopLeftY: number,
  ): { x: number; y: number; w: number; h: number } => {
    const hw = geom.doorHalfW;
    const h = geom.doorH;
    const sy = geom.doorSlopeY;
    const xL = cx - hw;
    const xR = cx + hw;
    const yL = cy + sy;
    const yR = cy - sy;

    // 二次保险：物理未平层到达 38.0F 时强制门开度为 0，100% 杜绝未到层先开门！
    const openFrac = car.carFloor >= 37.98 ? car.doorOpenProgress : 0;
    const displayFloor = resolveHonestDisplayFloor(car);
    const isAt38 = car.carFloor >= 37.98;

    ctx.save();

    if (openFrac > 0.04) {
      const spillGrad = ctx.createLinearGradient(cx, cy, cx + 16, cy + 16);
      spillGrad.addColorStop(0, `rgba(255, 232, 168, ${(0.32 * openFrac).toFixed(3)})`);
      spillGrad.addColorStop(1, 'rgba(255, 232, 168, 0)');
      ctx.fillStyle = spillGrad;
      ctx.beginPath();
      ctx.moveTo(xL, yL);
      ctx.lineTo(xR, yR);
      ctx.lineTo(xR + 19, yR + 9.5);
      ctx.lineTo(xL + 19, yL + 9.5);
      ctx.closePath();
      ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(xL, yL - h);
    ctx.lineTo(xR, yR - h);
    ctx.lineTo(xR, yR);
    ctx.lineTo(xL, yL);
    ctx.closePath();
    ctx.clip();

    if (openFrac > 0.02) {
      const backGrad = ctx.createLinearGradient(xL, yL - h, xL, yL);
      backGrad.addColorStop(0, '#fff7dc');
      backGrad.addColorStop(0.24, '#e6c68a');
      backGrad.addColorStop(0.76, '#b48249');
      backGrad.addColorStop(1, '#785028');
      ctx.fillStyle = backGrad;
      ctx.fillRect(xL - 1, yR - h - 1, hw * 2 + 2, h + sy * 2 + 2);

      ctx.fillStyle = 'rgba(62, 40, 20, 0.38)';
      ctx.beginPath();
      ctx.moveTo(xL, yL - h);
      ctx.lineTo(xL + hw * 0.44, yL - h - sy * 0.44 + 4);
      ctx.lineTo(xL + hw * 0.44, yL - sy * 0.44 - 3);
      ctx.lineTo(xL, yL);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#dec9a4';
      ctx.beginPath();
      ctx.moveTo(xL, yL);
      ctx.lineTo(xL + hw * 0.44, yL - sy * 0.44 - 3);
      ctx.lineTo(xR, yR - 3);
      ctx.lineTo(xR, yR);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#fffef4';
      ctx.beginPath();
      ctx.moveTo(xL + 2.5, yL - h + 4);
      ctx.lineTo(xR - 2.5, yR - h + 4);
      ctx.lineTo(xR - 2.5, yR - h + 7);
      ctx.lineTo(xL + 2.5, yL - h + 7);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#6b4220';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xL + hw * 0.4, yL - h * 0.38 - sy * 0.4);
      ctx.lineTo(xR - 1, yR - h * 0.38);
      ctx.stroke();
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xL + hw * 0.4, yL - h * 0.38 - sy * 0.4 - 1);
      ctx.lineTo(xR - 1, yR - h * 0.38 - 1);
      ctx.stroke();

      const topShadow = ctx.createLinearGradient(cx, cy - h, cx, cy - h + 11);
      topShadow.addColorStop(0, 'rgba(30, 22, 16, 0.56)');
      topShadow.addColorStop(1, 'rgba(30, 22, 16, 0)');
      ctx.fillStyle = topShadow;
      ctx.fillRect(xL - 1, yR - h - 1, hw * 2 + 2, 18);
    }

    const leafW = Math.max(0, hw * (1 - openFrac * 0.94));
    const slopePerPx = sy / hw;

    if (leafW > 0.6) {
      const lGrad = ctx.createLinearGradient(xL, yL - h, xL + leafW, yL);
      lGrad.addColorStop(0, '#dad7d1');
      lGrad.addColorStop(0.5, '#c4c0b9');
      lGrad.addColorStop(1, '#a9a49c');
      ctx.fillStyle = lGrad;
      ctx.beginPath();
      ctx.moveTo(xL, yL - h);
      ctx.lineTo(xL + leafW, yL - h - leafW * slopePerPx);
      ctx.lineTo(xL + leafW, yL - leafW * slopePerPx);
      ctx.lineTo(xL, yL);
      ctx.closePath();
      ctx.fill();
      if (leafW > 4.5) {
        ctx.strokeStyle = 'rgba(255, 253, 248, 0.36)';
        ctx.lineWidth = 1;
        const hlX = xL + leafW * 0.38;
        const hlBotY = yL - leafW * 0.38 * slopePerPx;
        ctx.beginPath();
        ctx.moveTo(hlX, hlBotY - h + 3);
        ctx.lineTo(hlX, hlBotY - 3);
        ctx.stroke();
      }
      ctx.strokeStyle = '#5c5852';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(xL + leafW, yL - h - leafW * slopePerPx);
      ctx.lineTo(xL + leafW, yL - leafW * slopePerPx);
      ctx.stroke();

      const rGrad = ctx.createLinearGradient(xR - leafW, yR - h, xR, yR);
      rGrad.addColorStop(0, '#cfccc6');
      rGrad.addColorStop(0.55, '#b8b4ad');
      rGrad.addColorStop(1, '#9e9a92');
      ctx.fillStyle = rGrad;
      ctx.beginPath();
      ctx.moveTo(xR - leafW, yR - h + leafW * slopePerPx);
      ctx.lineTo(xR, yR - h);
      ctx.lineTo(xR, yR);
      ctx.lineTo(xR - leafW, yR + leafW * slopePerPx);
      ctx.closePath();
      ctx.fill();
      if (leafW > 4.5) {
        ctx.strokeStyle = 'rgba(255, 253, 248, 0.3)';
        ctx.lineWidth = 1;
        const hrX = xR - leafW * 0.42;
        const hrBotY = yR + leafW * 0.42 * slopePerPx;
        ctx.beginPath();
        ctx.moveTo(hrX, hrBotY - h + 3);
        ctx.lineTo(hrX, hrBotY - 3);
        ctx.stroke();
      }
      ctx.strokeStyle = '#5c5852';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(xR - leafW, yR - h + leafW * slopePerPx);
      ctx.lineTo(xR - leafW, yR + leafW * slopePerPx);
      ctx.stroke();
    }

    ctx.restore();

    ctx.save();
    ctx.strokeStyle = isHovered ? '#f5b726' : 'rgba(72, 66, 60, 0.72)';
    ctx.lineWidth = isHovered ? 1.8 : 1.0;
    ctx.beginPath();
    ctx.moveTo(xL, yL - h);
    ctx.lineTo(xR, yR - h);
    ctx.lineTo(xR, yR);
    ctx.lineTo(xL, yL);
    ctx.closePath();
    ctx.stroke();

    const boxW = 15.5;
    const boxH = 6;
    ctx.fillStyle = '#231b17';
    ctx.beginPath();
    ctx.moveTo(ledBoxLeftX, ledBoxTopLeftY);
    ctx.lineTo(ledBoxLeftX + boxW, ledBoxTopLeftY - boxW * 0.5);
    ctx.lineTo(ledBoxLeftX + boxW, ledBoxTopLeftY - boxW * 0.5 + boxH);
    ctx.lineTo(ledBoxLeftX, ledBoxTopLeftY + boxH);
    ctx.closePath();
    ctx.fill();

    if (isAt38 && car.dingGlow > 0.08) {
      ctx.fillStyle = `rgba(253, 224, 71, ${(car.dingGlow * 0.4).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ledBoxLeftX + 7.5, ledBoxTopLeftY - 1, 8.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const ledCol = isAt38
      ? car.dingGlow > 0.25
        ? '#fde047'
        : '#38bdf8'
      : car.phase === 'ascending' || car.phase === 'descending'
        ? '#38bdf8'
        : '#f59e0b';
    drawCrispSlantedFloorDigits(ctx, ledBoxLeftX + 2.5, ledBoxTopLeftY + 0.5, displayFloor, ledCol);

    if (car.phase === 'ascending' || car.phase === 'descending') {
      const ax = Math.round(ledBoxLeftX + 11.5);
      const ay = Math.round(ledBoxTopLeftY - 4.5);
      ctx.fillStyle = car.phase === 'ascending' ? '#4ade80' : '#fb7185';
      if (car.phase === 'ascending') {
        ctx.fillRect(ax + 1, ay, 1, 1);
        ctx.fillRect(ax, ay + 1, 3, 1);
        ctx.fillRect(ax + 1, ay + 2, 1, 1);
      } else {
        ctx.fillRect(ax + 1, ay, 1, 1);
        ctx.fillRect(ax, ay + 1, 3, 1);
        ctx.fillRect(ax + 1, ay + 2, 1, 1);
      }
    }
    ctx.restore();

    return {
      x: Math.round(xL - 3),
      y: Math.round(yR - h - 12),
      w: Math.round(hw * 2 + 6),
      h: Math.round(h + sy * 2 + 16),
    };
  };

  const leftRect = drawSingleDoor(
    geom.doorLeftX,
    geom.doorLeftY,
    state.left,
    hoveredId === 'elevator-left',
    450.5,
    501.5,
  );
  const rightRect = drawSingleDoor(
    geom.doorRightX,
    geom.doorRightY,
    state.right,
    hoveredId === 'elevator-right',
    498,
    478.5,
  );

  // 两梯中间原画呼叫按钮面板微灯点亮
  const anyAscending = state.left.phase === 'ascending' || state.right.phase === 'ascending';
  const anyArrived =
    state.left.phase === 'arrived_ding' ||
    state.left.phase === 'opening' ||
    state.right.phase === 'arrived_ding' ||
    state.right.phase === 'opening';
  if (anyAscending || anyArrived || hoveredId === 'elevator-left' || hoveredId === 'elevator-right') {
    ctx.save();
    ctx.fillStyle = anyArrived ? '#4ade80' : '#fbbf24';
    ctx.fillRect(481, 521, 2, 2);
    ctx.fillStyle = anyArrived ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 191, 36, 0.35)';
    ctx.fillRect(480, 520, 4, 4);
    ctx.restore();
  }

  return { leftDoor: leftRect, rightDoor: rightRect };
}
