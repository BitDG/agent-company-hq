import type { HostDisplayInfo, HostDisplayTopology } from '../types/hq';

// [老板办公桌动态屏幕定位框] 供画布渲染实时桌面缩略画面并生成独立点击/悬停热区
export interface BossMonitorHitRect {
  displayId: string;
  displayIndex: number;
  isPrimary: boolean;
  orientation: 'landscape' | 'portrait';
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DeskBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_DESK_MONITORS = 4;

// [动态屏幕排布算法] 严格沿老板胡桃木大班台左后缘 2:1 等距斜线排布（左起 x+11,y+21 -> 右至 x+59,y-3，绝不遮挡黄铜台灯与发光卷宗）
export function computeBossDeskMonitorLayout(
  deskRect: DeskBounds,
  displays: ReadonlyArray<HostDisplayInfo>,
): BossMonitorHitRect[] {
  const list = displays.slice(0, MAX_DESK_MONITORS);
  if (list.length === 0) return [];

  const count = list.length;

  // 检测物理拓扑是否存在明显上下堆叠（例如 2×2 或上下双屏）
  const minY = Math.min(...list.map((d) => d.y));
  const maxY = Math.max(...list.map((d) => d.y));
  const avgH = list.reduce((acc, d) => acc + d.height, 0) / count;
  const hasVerticalStack = count >= 2 && maxY - minY > avgH * 0.45;

  // 老板桌后缘 2:1 等距轨道（按 deskRect 比例自适应缩放，兼容 0.76/0.8/1.0 任意缩放，紧邻台灯左侧不重叠）
  const sx = deskRect.w / 92;
  const sy = deskRect.h / 83;
  const railStartX = deskRect.x + 12 * sx;
  const railStartY = deskRect.y + 36 * sy;
  const railSpanX = 48 * sx;

  // 按显示器数量动态缩放每块屏幕像素尺寸（兼顾横屏宽屏与竖屏副屏形态）
  const sizeFor = (disp: HostDisplayInfo): { w: number; h: number } => {
    const isPortrait = disp.orientation === 'portrait';
    const isUltrawide = !isPortrait && disp.width / Math.max(1, disp.height) >= 2.05;
    let rawW = 24;
    let rawH = 16;
    if (count === 1) {
      if (isPortrait) {
        rawW = 18;
        rawH = 25;
      } else if (isUltrawide) {
        rawW = 36;
        rawH = 17;
      } else {
        rawW = 30;
        rawH = 20;
      }
    } else if (count === 2) {
      if (isPortrait) {
        rawW = 15;
        rawH = 22;
      } else if (isUltrawide) {
        rawW = 26;
        rawH = 14;
      } else {
        rawW = 24;
        rawH = 16;
      }
    } else if (count === 3) {
      if (isPortrait) {
        rawW = 12;
        rawH = 18;
      } else {
        rawW = 17;
        rawH = 12;
      }
    } else if (isPortrait) {
      rawW = 11;
      rawH = 15;
    } else {
      rawW = 14;
      rawH = 11;
    }
    return {
      w: Math.max(10, Math.round(rawW * sx)),
      h: Math.max(9, Math.round(rawH * sy)),
    };
  };

  if (hasVerticalStack && count === 2) {
    // 物理上下双屏：沿中心垂直双层支架叠放
    const sortedByY = [...list].sort((a, b) => a.y - b.y);
    const topDisp = sortedByY[0];
    const bottomDisp = sortedByY[1];
    const topSize = sizeFor(topDisp);
    const botSize = sizeFor(bottomDisp);
    const centerX = Math.round(railStartX + railSpanX * 0.5);
    const baseBottomY = Math.round(railStartY - railSpanX * 0.5 * 0.45);
    return [
      {
        displayId: bottomDisp.id,
        displayIndex: bottomDisp.index,
        isPrimary: bottomDisp.isPrimary,
        orientation: bottomDisp.orientation,
        x: Math.round(centerX - botSize.w / 2),
        y: baseBottomY - botSize.h,
        w: botSize.w,
        h: botSize.h,
      },
      {
        displayId: topDisp.id,
        displayIndex: topDisp.index,
        isPrimary: topDisp.isPrimary,
        orientation: topDisp.orientation,
        x: Math.round(centerX - topSize.w / 2),
        y: baseBottomY - botSize.h - topSize.h - 2,
        w: topSize.w,
        h: topSize.h,
      },
    ];
  }

  // 默认横向 / 扇形多屏：均匀分布于后缘轨道，底座自然落在胡桃木桌面上
  const sizes = list.map(sizeFor);
  const results: BossMonitorHitRect[] = [];

  for (let i = 0; i < count; i++) {
    const disp = list[i];
    const { w, h } = sizes[i];
    const t = count === 1 ? 0.5 : i / (count - 1);
    const padFactor =
      count === 1
        ? 0.5
        : count === 2
          ? 0.23 + t * 0.55
          : count === 3
            ? 0.16 + t * 0.74
            : 0.08 + t * 0.84;
    const anchorX = railStartX + railSpanX * padFactor;
    const anchorY = railStartY - railSpanX * padFactor * 0.46;

    results.push({
      displayId: disp.id,
      displayIndex: disp.index,
      isPrimary: disp.isPrimary,
      orientation: disp.orientation,
      x: Math.round(anchorX - w / 2),
      y: Math.round(anchorY - h),
      w,
      h,
    });
  }

  return results;
}

function drawFallbackDesktopScreen(
  ctx: CanvasRenderingContext2D,
  ix: number,
  iy: number,
  iw: number,
  ih: number,
  isPrimary: boolean,
  now: number,
): void {
  // 精致微缩桌面壁纸 + 窗口剪影 + 底部任务栏（在首帧抓屏完成前占位，绝不黑屏）
  ctx.fillStyle = isPrimary ? '#16355e' : '#1b2b4a';
  ctx.fillRect(ix, iy, iw, ih);

  const taskH = Math.max(2, Math.round(ih * 0.18));
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(ix, iy + ih - taskH, iw, taskH);

  // 模拟活跃应用窗口色块
  const winW = Math.max(4, Math.round(iw * 0.55));
  const winH = Math.max(3, Math.round((ih - taskH) * 0.64));
  ctx.fillStyle = isPrimary ? '#38bdf8' : '#818cf8';
  ctx.fillRect(ix + 2, iy + 2, winW, winH);
  ctx.fillStyle = '#e0f2fe';
  ctx.fillRect(ix + 2, iy + 2, winW, 1);

  const blink = Math.floor(now / 420) % 2 === 0;
  ctx.fillStyle = blink ? '#4ade80' : '#f5b726';
  ctx.fillRect(ix + 1, iy + ih - taskH, 2, taskH);
}

// [绘制老板桌动态多屏 + 真实实时桌面缩略画 + 热气咖啡杯]
export function drawBossDynamicMonitors(
  ctx: CanvasRenderingContext2D,
  deskRect: DeskBounds,
  topology: HostDisplayTopology | null,
  thumbnailImages: Map<string, HTMLImageElement>,
  hoveredDisplayId: string | null,
  now: number,
  drawCoffeeCup = true,
): BossMonitorHitRect[] {
  const displays: ReadonlyArray<HostDisplayInfo> =
    topology && topology.displays.length > 0
      ? topology.displays
      : [
          {
            id: 'display-1',
            index: 1,
            deviceName: 'DISPLAY1',
            label: '主屏 1',
            isPrimary: true,
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scaleFactor: 1,
            orientation: 'landscape',
          },
        ];

  const rects = computeBossDeskMonitorLayout(deskRect, displays);

  for (const r of rects) {
    const isHovered = hoveredDisplayId === r.displayId;

    // 1. 悬停金色像素外发光描边
    if (isHovered) {
      ctx.fillStyle = 'rgba(245, 183, 38, 0.42)';
      ctx.fillRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
    }

    // 2. 显示器支架与底座
    const standCenterX = r.x + Math.floor(r.w / 2);
    ctx.fillStyle = '#334155';
    ctx.fillRect(standCenterX - 2, r.y + r.h, 4, 2);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(standCenterX - 4, r.y + r.h + 2, 8, 1);

    // 3. 开罗深棕像素外框 + 金属内边框
    ctx.fillStyle = isHovered ? '#c98512' : '#261810';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = isHovered ? '#f5b726' : '#475569';
    ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);

    // 4. 屏幕内框（优先绘制当前设备的真实实时桌面画面！）
    const ix = r.x + 2;
    const iy = r.y + 2;
    const iw = Math.max(4, r.w - 4);
    const ih = Math.max(4, r.h - 4);

    ctx.fillStyle = '#0b1628';
    ctx.fillRect(ix, iy, iw, ih);

    const liveImg = thumbnailImages.get(r.displayId);
    if (liveImg && liveImg.complete && liveImg.naturalWidth > 0) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(liveImg, ix, iy, iw, ih);
      ctx.restore();
      // 轻柔玻璃高光斜带，保持 2.5D 像素质感
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(ix, iy, iw, 1);
      ctx.fillRect(ix, iy + 1, Math.max(2, Math.floor(iw * 0.4)), 1);
    } else {
      drawFallbackDesktopScreen(ctx, ix, iy, iw, ih, r.isPrimary, now);
    }

    // 5. 底部电源指示微灯（主屏琥珀金 / 副屏翠绿）
    ctx.fillStyle = r.isPrimary ? '#fbbf24' : '#34d399';
    ctx.fillRect(r.x + r.w - 3, r.y + r.h - 2, 2, 1);
  }

  // 老板桌面右侧微型咖啡杯 + 袅袅热气（紧挨黄铜台灯前方桌角）
  if (drawCoffeeCup) {
    const cupX = Math.round(deskRect.x + 72);
    const cupY = Math.round(deskRect.y + 25);
    ctx.fillStyle = '#3b2618';
    ctx.fillRect(cupX - 1, cupY - 1, 6, 6);
    ctx.fillStyle = '#fff9eb';
    ctx.fillRect(cupX, cupY, 4, 4);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(cupX + 1, cupY, 2, 2);
    ctx.fillStyle = '#fff9eb';
    ctx.fillRect(cupX + 4, cupY + 1, 1, 2);
    const steamPhase = (now * 0.0018) % 1;
    ctx.fillStyle = `rgba(255, 255, 255, ${(1 - steamPhase) * 0.85})`;
    ctx.fillRect(cupX + 1, Math.round(cupY - 2 - steamPhase * 6), 2, 2);
  }

  return rects;
}
