import { CAT_PATROL_WAYPOINTS, gridToScreen } from './officeLayout';

// [公司吉祥物 · 像素银渐层状态机] 合规巡游（绝不穿玻璃与家具）+ 坐下眨眼 + 蜷球呼吸打盹 + 点击原地撸猫冒爱心彩蛋
export interface CatPetHeart {
  x: number;
  y: number;
  dx: number;
  bornMs: number;
}

export interface SilverCatState {
  phase: 'stroll' | 'sit' | 'sleep';
  fromIdx: number;
  toIdx: number;
  progress: number;
  waitMs: number;
  gx: number;
  gy: number;
  facingLeft: boolean;
  walkingAway: boolean;
  petStartMs: number;
  petUntilMs: number;
  hearts: CatPetHeart[];
}

export function createInitialSilverCat(): SilverCatState {
  const start = CAT_PATROL_WAYPOINTS[0];
  return {
    phase: 'stroll',
    fromIdx: 0,
    toIdx: 1,
    progress: 0.28,
    waitMs: 0,
    gx: start.gx,
    gy: start.gy,
    facingLeft: false,
    walkingAway: false,
    petStartMs: 0,
    petUntilMs: 0,
    hearts: [],
  };
}

export function triggerSilverCatPet(state: SilverCatState, screenX: number, screenY: number, now: number): void {
  state.petStartMs = now;
  state.petUntilMs = now + 1500;
  // 冒出 2 颗极小像素粉爱心
  state.hearts.push(
    { x: Math.round(screenX - 6), y: Math.round(screenY - 26), dx: -7, bornMs: now },
    { x: Math.round(screenX + 7), y: Math.round(screenY - 30), dx: 8, bornMs: now + 160 },
  );
  if (state.hearts.length > 8) {
    state.hearts = state.hearts.slice(-8);
  }
}

export interface SilverCatRenderFrame {
  gx: number;
  gy: number;
  spriteId: 'cat_walk_1' | 'cat_walk_2' | 'cat_backwalk' | 'cat_sit_blink' | 'cat_sleep_loaf';
  facingLeft: boolean;
  bounceY: number;
  scaleYFactor: number;
  isSleeping: boolean;
  isPetted: boolean;
}

export function stepSilverCat(state: SilverCatState, dt: number, now: number): SilverCatRenderFrame {
  // 清理过期粉爱心
  state.hearts = state.hearts.filter((h) => now - h.bornMs < 1350);

  const isPetted = now < state.petUntilMs;
  if (isPetted) {
    const elapsed = Math.max(0, now - state.petStartMs);
    const hop = elapsed < 420 ? -Math.round(Math.sin((elapsed / 420) * Math.PI) * 7) : 0;
    return {
      gx: state.gx,
      gy: state.gy,
      spriteId: 'cat_sit_blink',
      facingLeft: state.facingLeft,
      bounceY: hop,
      scaleYFactor: hop < -2 ? 1.05 : 1.0,
      isSleeping: false,
      isPetted: true,
    };
  }

  const fromWp = CAT_PATROL_WAYPOINTS[state.fromIdx % CAT_PATROL_WAYPOINTS.length];
  const toWp = CAT_PATROL_WAYPOINTS[state.toIdx % CAT_PATROL_WAYPOINTS.length];

  if (state.phase === 'stroll') {
    state.progress += dt / 4600;
    if (state.progress >= 1) {
      state.progress = 1;
      state.gx = toWp.gx;
      state.gy = toWp.gy;
      state.fromIdx = state.toIdx;
      // 到点后按点位偏好决定蜷球打盹还是坐下眨眼张望
      const shouldSleep = toWp.preferSleep || state.toIdx % 2 === 0;
      state.phase = shouldSleep ? 'sleep' : 'sit';
      state.waitMs = shouldSleep ? 6200 : 4200;
    } else {
      // 跨主大厅与茶水间时经开放走廊拐点 (3.15, 5.95) 绕行，绝对避免碰玻璃隔断
      const crossesZone = (fromWp.gx > 3.6 && toWp.gy < 5.5) || (toWp.gx > 3.6 && fromWp.gy < 5.5);
      let s0 = gridToScreen(fromWp.gx, fromWp.gy);
      let s1 = gridToScreen(toWp.gx, toWp.gy);
      if (crossesZone) {
        const elbowGx = 3.15;
        const elbowGy = 5.95;
        if (state.progress < 0.5) {
          const seg = state.progress * 2;
          s0 = gridToScreen(fromWp.gx, fromWp.gy);
          s1 = gridToScreen(elbowGx, elbowGy);
          state.gx = fromWp.gx + (elbowGx - fromWp.gx) * seg;
          state.gy = fromWp.gy + (elbowGy - fromWp.gy) * seg;
        } else {
          const seg = (state.progress - 0.5) * 2;
          s0 = gridToScreen(elbowGx, elbowGy);
          s1 = gridToScreen(toWp.gx, toWp.gy);
          state.gx = elbowGx + (toWp.gx - elbowGx) * seg;
          state.gy = elbowGy + (toWp.gy - elbowGy) * seg;
        }
      } else {
        state.gx = fromWp.gx + (toWp.gx - fromWp.gx) * state.progress;
        state.gy = fromWp.gy + (toWp.gy - fromWp.gy) * state.progress;
      }
      // 严格四向等距判定：向上远离镜头 (vy < -2) 切背面猫图，向下朝向镜头用正面猫图
      const vx = s1.x - s0.x;
      const vy = s1.y - s0.y;
      state.walkingAway = vy < -2;
      state.facingLeft = state.walkingAway ? vx > 0 : vx < 0;
    }

    const stride = Math.floor(now / 260) % 2;
    return {
      gx: state.gx,
      gy: state.gy,
      spriteId: state.walkingAway ? 'cat_backwalk' : stride === 0 ? 'cat_walk_1' : 'cat_walk_2',
      facingLeft: state.facingLeft,
      bounceY: stride === 0 ? -2 : 0,
      scaleYFactor: state.walkingAway && stride === 1 ? 0.96 : 1.0,
      isSleeping: false,
      isPetted: false,
    };
  }

  // 坐下眨眼或蜷球睡觉
  state.waitMs -= dt;
  if (state.waitMs <= 0) {
    state.phase = 'stroll';
    state.progress = 0;
    state.toIdx = (state.fromIdx + 1) % CAT_PATROL_WAYPOINTS.length;
  }

  if (state.phase === 'sleep') {
    const breath = Math.sin(now * 0.003);
    return {
      gx: state.gx,
      gy: state.gy,
      spriteId: 'cat_sleep_loaf',
      facingLeft: state.facingLeft,
      bounceY: breath > 0.35 ? 1 : 0,
      scaleYFactor: breath > 0.35 ? 0.95 : 1.02,
      isSleeping: true,
      isPetted: false,
    };
  }

  const sway = Math.floor(now / 700) % 3;
  return {
    gx: state.gx,
    gy: state.gy,
    spriteId: 'cat_sit_blink',
    facingLeft: state.facingLeft,
    bounceY: sway === 1 ? -1 : 0,
    scaleYFactor: 1.0,
    isSleeping: false,
    isPetted: false,
  };
}

// [极小像素粉爱心] 撸猫彩蛋反馈（绝无文字）
export function drawCatPetHearts(ctx: CanvasRenderingContext2D, hearts: CatPetHeart[], now: number): void {
  for (const h of hearts) {
    const age = now - h.bornMs;
    if (age < 0 || age > 1300) continue;
    const t = age / 1300;
    const alpha = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
    const px = Math.round(h.x + h.dx * t + Math.sin(t * 7) * 2);
    const py = Math.round(h.y - t * 24);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    // 7x6 经典像素爱心（带深棕 1px 描边 + 粉红填充 + 白高光）
    ctx.fillStyle = '#3b2618';
    ctx.fillRect(px + 1, py, 2, 1);
    ctx.fillRect(px + 4, py, 2, 1);
    ctx.fillRect(px, py + 1, 7, 2);
    ctx.fillRect(px + 1, py + 3, 5, 1);
    ctx.fillRect(px + 2, py + 4, 3, 1);
    ctx.fillRect(px + 3, py + 5, 1, 1);

    ctx.fillStyle = '#fb7185';
    ctx.fillRect(px + 1, py + 1, 2, 2);
    ctx.fillRect(px + 4, py + 1, 2, 2);
    ctx.fillRect(px + 3, py + 2, 1, 1);
    ctx.fillRect(px + 2, py + 3, 3, 1);
    ctx.fillRect(px + 3, py + 4, 1, 1);

    ctx.fillStyle = '#fff1f2';
    ctx.fillRect(px + 1, py + 1, 1, 1);
    ctx.restore();
  }
}
