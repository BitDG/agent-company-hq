// [38F 高对比度工位 AI 图标状态微标]
// 将原 AGY / Codex / Claude / PC 等文字标签优化为紧凑高辨识度的知名 AI 品牌图标徽章，
// 保持空闲工位纯粹开罗松弛感，同时保证晴日/晚霞/深夜与中远缩放 0.3 秒一眼认出所属 AI 品牌

import type { EngineId, WorkState } from '../types/hq';
import {
  getBrandCanvasImage,
  preloadCoreBrandIcons,
  resolvePrimaryAiBrand,
  type AiBrandId,
} from './aiBrandIcons';

export interface DeskStatusBeaconItem {
  agentId: string;
  agentName?: string;
  anchorX: number;
  anchorY: number;
  workState: WorkState;
  engine: EngineId | null;
  model?: string | null;
  bubbleText: string;
  evidenceNote: string;
  index: number;
}

let iconsPreloaded = false;

function ensureIconsPreloaded(): void {
  if (iconsPreloaded) return;
  iconsPreloaded = true;
  preloadCoreBrandIcons();
}

function resolveAlertShortTag(bubbleText: string, evidenceNote: string): string {
  const combo = `${bubbleText} ${evidenceNote}`.toLowerCase();
  if (combo.includes('阻塞') || combo.includes('blocked')) return '阻塞';
  if (combo.includes('12kb') || combo.includes('预算')) return '超预算';
  return '告警';
}

function drawRoundedPixelRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  ctx.beginPath();
  ctx.moveTo(rx + r, ry);
  ctx.lineTo(rx + rw - r, ry);
  ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
  ctx.lineTo(rx + rw, ry + rh - r);
  ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
  ctx.lineTo(rx + r, ry + rh);
  ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
  ctx.lineTo(rx, ry + r);
  ctx.quadraticCurveTo(rx, ry, rx + r, ry);
  ctx.closePath();
}

// [工位地面呼吸环颜色] 同步品牌主题色，让地面光晕与头顶 AI 品牌图标浑然一体
export function getDeskBeaconFloorColors(
  workState: WorkState,
  engine: EngineId | null,
  now: number,
  idx: number,
  model?: string | null,
  extraHint?: string | null,
): { fill: string; stroke: string; scale: number } | null {
  if (workState === 'alert') {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0085 + idx);
    return {
      fill: `rgba(239, 68, 68, ${(0.18 + pulse * 0.16).toFixed(3)})`,
      stroke: `rgba(254, 240, 138, ${(0.72 + pulse * 0.28).toFixed(3)})`,
      scale: 0.58 + pulse * 0.14,
    };
  }
  if (workState === 'active') {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0042 + idx * 0.7);
    const brand = resolvePrimaryAiBrand(engine, model, extraHint);
    return {
      fill: `rgba(${brand.floorRgb}, ${(0.13 + pulse * 0.11).toFixed(3)})`,
      stroke: `rgba(${brand.floorRgb}, ${(0.56 + pulse * 0.34).toFixed(3)})`,
      scale: 0.56 + pulse * 0.08,
    };
  }
  return null;
}

// [解析并输出活跃徽章品牌 ID] 便于画布 dataset 审计当前渲染的真实 AI 品牌图标
export function resolveBeaconBrandId(item: DeskStatusBeaconItem): AiBrandId {
  return resolvePrimaryAiBrand(item.engine, item.model, `${item.agentName ?? ''} ${item.bubbleText}`).id;
}

// [头顶高对比度 AI 品牌图标状态微标] 在夜幕遮罩之上独立渲染，保证晴日/晚霞/深夜与中远缩放都清晰可辨
export function drawDeskStatusBeacons(
  ctx: CanvasRenderingContext2D,
  beacons: ReadonlyArray<DeskStatusBeaconItem>,
  camZoom: number,
  now: number,
): void {
  if (beacons.length === 0 || camZoom < 0.42) return;
  ensureIconsPreloaded();

  // 在中景/大楼高度适当放大补偿，保证 0.3 秒扫屏仍一眼认出品牌图标
  const zoomComp = camZoom < 0.9 ? Math.min(1.42, 0.94 / Math.max(0.45, camZoom)) : 1.0;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  for (const item of beacons) {
    if (item.workState !== 'active' && item.workState !== 'alert') continue;

    const isAlert = item.workState === 'alert';
    const brand = resolvePrimaryAiBrand(item.engine, item.model, `${item.agentName ?? ''} ${item.bubbleText}`);
    const brandImg = getBrandCanvasImage(brand.id);

    const bob = isAlert
      ? Math.round(Math.sin(now * 0.011 + item.index) * 2.4)
      : Math.round(Math.sin(now * 0.004 + item.index * 1.1) * 1.2);

    ctx.save();
    ctx.translate(Math.round(item.anchorX), Math.round(item.anchorY + bob));
    ctx.scale(zoomComp, zoomComp);

    if (isAlert) {
      const label = resolveAlertShortTag(item.bubbleText, item.evidenceNote);
      ctx.font = '800 9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
      const textW = Math.ceil(ctx.measureText(label).width);
      const pillH = 18;
      const pillW = Math.max(46, textW + 24);
      const x0 = -Math.round(pillW / 2);
      const y0 = -pillH - 5;

      // 投影
      ctx.fillStyle = 'rgba(15, 23, 42, 0.44)';
      drawRoundedPixelRect(ctx, x0 + 1.5, y0 + 2, pillW, pillH, 5);
      ctx.fill();

      const flash = Math.floor(now / 360 + item.index) % 2 === 0;
      const bg = flash ? '#dc2626' : '#b91c1c';
      const border = flash ? '#fef08a' : '#fca5a5';

      drawRoundedPixelRect(ctx, x0, y0, pillW, pillH, 5);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = border;
      ctx.stroke();

      // 向下指向三角
      ctx.beginPath();
      ctx.moveTo(-3.5, y0 + pillH);
      ctx.lineTo(3.5, y0 + pillH);
      ctx.lineTo(0, y0 + pillH + 4.5);
      ctx.closePath();
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 左侧醒目感叹号方块
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(x0 + 5.5, y0 + 4, 2.5, 6);
      ctx.fillRect(x0 + 5.5, y0 + 11.5, 2.5, 2.2);

      ctx.fillStyle = '#fffbeb';
      ctx.fillText(label, x0 + 12.5, y0 + pillH / 2 + 0.5);
    } else {
      // ===== 活跃工位：纯净高辨识度 AI 品牌图标徽标（取代 AGY / Codex / PC 文字） =====
      const badgeSize = 23;
      const x0 = -Math.round(badgeSize / 2);
      const y0 = -badgeSize - 5;
      const pulse = 0.55 + 0.45 * Math.sin(now * 0.007 + item.index * 1.3);

      // 1. 强对比像素投影
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      drawRoundedPixelRect(ctx, x0 + 1.5, y0 + 2.2, badgeSize, badgeSize, 6);
      ctx.fill();

      // 2. 品牌深墨胶囊底 + 高亮品牌色描边
      drawRoundedPixelRect(ctx, x0, y0, badgeSize, badgeSize, 6);
      ctx.fillStyle = brand.badgeBg;
      ctx.fill();
      ctx.lineWidth = 1.55;
      ctx.strokeStyle = brand.accent;
      ctx.stroke();

      // 3. 向下指向小三角
      ctx.beginPath();
      ctx.moveTo(-3.2, y0 + badgeSize);
      ctx.lineTo(3.2, y0 + badgeSize);
      ctx.lineTo(0, y0 + badgeSize + 4.2);
      ctx.closePath();
      ctx.fillStyle = brand.badgeBg;
      ctx.fill();
      ctx.strokeStyle = brand.accent;
      ctx.lineWidth = 1.15;
      ctx.stroke();

      // 4. 内部居中绘制清晰矢量 AI 品牌图标（局部开启抗锯齿平滑缩放）
      if (brandImg) {
        const iconSize = 15.5;
        const ix = x0 + (badgeSize - iconSize) / 2;
        const iy = y0 + (badgeSize - iconSize) / 2;
        const prevSmooth = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(brandImg, ix, iy, iconSize, iconSize);
        ctx.imageSmoothingEnabled = prevSmooth;
      } else {
        ctx.beginPath();
        ctx.arc(0, y0 + badgeSize / 2, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = brand.accent;
        ctx.fill();
      }

      // 5. 右上角呼吸实时脉冲绿灯（一眼确认正在活体运行）
      const dotX = x0 + badgeSize - 1.2;
      const dotY = y0 + 1.4;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(56, 229, 141, ${(0.22 + pulse * 0.36).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dotX, dotY, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dotX, dotY, 1.85, 0, Math.PI * 2);
      ctx.fillStyle = brand.dot;
      ctx.fill();
    }

    ctx.restore();
  }

  ctx.restore();
}
