// [三段昼夜光影 + 实时像素挂钟 + 统一接地接触影引擎] 纯 Canvas 2D 原创开罗复古光影系统

export type LightingPreference = 'auto' | 'day' | 'sunset' | 'night';
export type ResolvedLightingPhase = 'day' | 'sunset' | 'night';

export interface WindowPolygon {
  id: string;
  side: 'left' | 'right';
  poly: Array<[number, number]>;
}

export interface PartitionOverlayMeta {
  id: string;
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
  role?: 'scene' | 'elevator_shaft_frame';
}

export interface OfficeLayersManifest {
  overlays: Record<string, PartitionOverlayMeta>;
  windows: WindowPolygon[];
}

export interface NightLightSource {
  x: number;
  y: number;
  radius: number;
  rgb: string; // e.g. '56, 189, 248'
  strength: number;
  cutoutAlpha: number;
}

export function resolveLightingPhase(pref: LightingPreference, nowDate: Date = new Date()): ResolvedLightingPhase {
  if (pref !== 'auto') return pref;
  const hour = nowDate.getHours();
  if (hour >= 6 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'sunset';
  return 'night';
}

export function getStageBackdropColor(phase: ResolvedLightingPhase): string {
  if (phase === 'sunset') return '#f4d3b8';
  if (phase === 'night') return '#162038';
  return '#d9ecff';
}

// [统一接地接触影] 为所有家具、工位、角色与银渐层铺设一致的暖深棕等距/椭圆贴地影，彻底消除“飘浮贴纸感”
export function drawGroundContactShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  strength = 1.0,
): void {
  const cx = Math.round(x);
  const cy = Math.round(y);
  ctx.save();
  ctx.fillStyle = `rgba(52, 33, 18, ${(0.22 * strength).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.round(rx), Math.round(ry), 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = `rgba(38, 22, 12, ${(0.18 * strength).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.round(rx * 0.72), Math.round(ry * 0.68), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// [三扇窗外景动态层] 裁切在精确窗框多边形内：晴日慢飘像素白云 / 晚霞橘金霞光 / 深夜星空+月牙+远处万家灯火
export function drawWindowSkyLayer(
  ctx: CanvasRenderingContext2D,
  windows: WindowPolygon[],
  phase: ResolvedLightingPhase,
  now: number,
): void {
  if (windows.length === 0) return;

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const win = windows[wIdx];
    const pts = win.poly;
    if (pts.length < 4) continue;

    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const winW = maxX - minX;
    const winH = maxY - minY;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
    ctx.clip();

    if (phase === 'day') {
      // 晴日：窗外上半空慢速飘过的 16-bit 像素白云
      for (let c = 0; c < 2; c++) {
        const travel = ((now * 0.008 + wIdx * 43 + c * 62) % (winW + 46)) - 23;
        const cx = Math.round(minX + travel);
        const slope = win.side === 'left' ? -0.5 : 0.5;
        const baseY = pts[0][1] + (cx - pts[0][0]) * slope;
        const cy = Math.round(baseY + 14 + c * 14);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.fillRect(cx, cy, 18, 5);
        ctx.fillRect(cx + 3, cy - 3, 12, 3);
        ctx.fillStyle = 'rgba(230, 245, 255, 0.55)';
        ctx.fillRect(cx + 2, cy + 5, 14, 2);
      }
    } else if (phase === 'sunset') {
      // 晚霞：暖橙紫霞光天空罩层 + 淡金霞云
      const grad = ctx.createLinearGradient(minX, minY, minX, maxY);
      grad.addColorStop(0, 'rgba(232, 118, 84, 0.62)');
      grad.addColorStop(0.55, 'rgba(251, 178, 102, 0.52)');
      grad.addColorStop(1, 'rgba(130, 74, 88, 0.36)');
      ctx.fillStyle = grad;
      ctx.fillRect(minX, minY, winW, winH);

      const cx = Math.round(minX + ((now * 0.006 + wIdx * 38) % (winW + 40)) - 20);
      const cy = Math.round((minY + maxY) * 0.45);
      ctx.fillStyle = 'rgba(255, 232, 182, 0.62)';
      ctx.fillRect(cx, cy, 20, 4);
      ctx.fillRect(cx + 4, cy - 2, 12, 2);
    } else {
      // 深夜加班：深靛夜空 + 闪烁像素繁星 + 弯月 + 远处楼宇暖黄灯火
      const grad = ctx.createLinearGradient(minX, minY, minX, maxY);
      grad.addColorStop(0, 'rgba(10, 18, 44, 0.90)');
      grad.addColorStop(0.65, 'rgba(20, 34, 68, 0.86)');
      grad.addColorStop(1, 'rgba(16, 24, 48, 0.90)');
      ctx.fillStyle = grad;
      ctx.fillRect(minX, minY, winW, winH);

      // 闪烁像素星点
      for (let s = 0; s < 9; s++) {
        const sx = Math.round(minX + ((s * 29 + wIdx * 17) % Math.max(20, winW - 12)) + 6);
        const slope = win.side === 'left' ? -0.5 : 0.5;
        const topLine = pts[0][1] + (sx - pts[0][0]) * slope;
        const sy = Math.round(topLine + 8 + ((s * 19 + wIdx * 7) % 34));
        const twinkle = 0.45 + 0.55 * Math.sin(now * 0.0032 + s * 1.7 + wIdx);
        ctx.fillStyle = s % 3 === 0 ? `rgba(254, 240, 138, ${twinkle})` : `rgba(224, 242, 254, ${twinkle})`;
        ctx.fillRect(sx, sy, 2, 2);
      }

      // 第三扇窗（老板右窗）挂一轮精致像素弯月
      if (wIdx === 2) {
        const mx = Math.round(minX + winW * 0.68);
        const my = Math.round(minY + 34);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(mx, my, 8, 8);
        ctx.fillRect(mx + 2, my - 1, 4, 10);
        ctx.fillStyle = '#111e44';
        ctx.fillRect(mx + 3, my - 1, 6, 7);
      }

      // 远处建筑剪影里的温暖黄灯
      for (let b = 0; b < 6; b++) {
        const bx = Math.round(minX + 10 + b * 16);
        const slope = win.side === 'left' ? -0.5 : 0.5;
        const botLine = pts[3][1] + (bx - pts[3][0]) * slope;
        const by = Math.round(botLine - 10 - (b % 3) * 7);
        const lit = (b + wIdx) % 4 !== 0;
        ctx.fillStyle = lit ? 'rgba(253, 224, 71, 0.85)' : 'rgba(251, 146, 60, 0.65)';
        ctx.fillRect(bx, by, 3, 3);
        ctx.fillRect(bx + 5, by + 2, 2, 3);
      }
    }

    // 保留中间竖向窗棂，让窗外天空与星空自然位于玻璃之后
    const midX = Math.round((minX + maxX) / 2);
    ctx.fillStyle = phase === 'night' ? 'rgba(42, 54, 82, 0.92)' : 'rgba(225, 220, 208, 0.45)';
    ctx.fillRect(midX - 2, minY, 4, winH);

    ctx.restore();
  }
}

// [摩天楼轮廓裁切路径] 完整态覆盖 38F + 下方 3 层立面；缩小挂件单层态严格裁切在 38F 当前层 6 边形底沿内
function traceIslandSilhouette(ctx: CanvasRenderingContext2D, singleFloorOnly = false): void {
  ctx.beginPath();
  if (singleFloorOnly) {
    ctx.moveTo(640, 61);
    ctx.lineTo(1052, 267);
    ctx.lineTo(1052, 470.5);
    ctx.lineTo(640, 675.5);
    ctx.lineTo(227, 470.5);
    ctx.lineTo(227, 267);
  } else {
    ctx.moveTo(640, 56);
    ctx.lineTo(1050, 260);
    ctx.lineTo(1050, 720);
    ctx.lineTo(228, 720);
    ctx.lineTo(228, 260);
  }
  ctx.closePath();
}

// [窗光斜射光束] 全景落地幕墙晴日暖阳光束 / 晚霞橘金拉长光影
export function drawWindowSunbeams(
  ctx: CanvasRenderingContext2D,
  windows: WindowPolygon[],
  phase: ResolvedLightingPhase,
  now: number,
  singleFloorOnly = false,
): void {
  if (phase === 'night' || windows.length === 0) return;

  ctx.save();
  traceIslandSilhouette(ctx, singleFloorOnly);
  ctx.clip();
  const isSunset = phase === 'sunset';
  for (const win of windows) {
    if (win.side !== 'left') continue;
    const pBotLeft = win.poly[3];
    const pBotRight = win.poly[2];
    const reachX = isSunset ? 185 : 132;
    const reachY = isSunset ? 96 : 70;
    const grad = ctx.createLinearGradient(pBotLeft[0], pBotLeft[1], pBotLeft[0] + reachX, pBotLeft[1] + reachY);
    if (isSunset) {
      grad.addColorStop(0, 'rgba(255, 178, 102, 0.28)');
      grad.addColorStop(1, 'rgba(255, 178, 102, 0.0)');
    } else {
      grad.addColorStop(0, 'rgba(255, 250, 214, 0.22)');
      grad.addColorStop(1, 'rgba(255, 250, 214, 0.0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(pBotLeft[0], pBotLeft[1]);
    ctx.lineTo(pBotRight[0], pBotRight[1]);
    ctx.lineTo(pBotRight[0] + reachX, pBotRight[1] + reachY);
    ctx.lineTo(pBotLeft[0] + reachX, pBotLeft[1] + reachY);
    ctx.closePath();
    ctx.fill();
  }

  // 晚霞整体柔暖橘金氛围层（仅罩住室内，绝不脏外围城景）
  if (isSunset) {
    ctx.fillStyle = 'rgba(226, 114, 52, 0.11)';
    ctx.fillRect(220, 50, 840, 670);
  }

  // 落地幕墙斜阳里的微光浮尘
  for (let i = 0; i < 9; i++) {
    const t = (now * 0.00024 + i * 0.13) % 1;
    const mx = Math.round(310 + i * 56 + Math.sin(now * 0.0011 + i) * 11);
    const my = Math.round(290 + (i % 3) * 28 + t * 24);
    ctx.fillStyle = isSunset
      ? `rgba(255, 224, 178, ${0.58 * Math.sin(t * Math.PI)})`
      : `rgba(255, 252, 224, ${0.52 * Math.sin(t * Math.PI)})`;
    ctx.fillRect(mx, my, 3, 3);
  }
  ctx.restore();
}

// [深夜加班离屏光罩] 整体压暗为深靛暖夜氛围，用 destination-out 精准抠出老板台灯与活跃工位屏幕光晕（摸鱼工位保持暗淡）
export function drawNightAtmosphereOverlay(
  ctx: CanvasRenderingContext2D,
  lightmapCanvas: HTMLCanvasElement,
  lights: NightLightSource[],
  singleFloorOnly = false,
): void {
  const lctx = lightmapCanvas.getContext('2d');
  if (!lctx) return;

  lctx.save();
  lctx.globalCompositeOperation = 'source-over';
  lctx.clearRect(0, 0, lightmapCanvas.width, lightmapCanvas.height);
  // 仅对立体沙盘建筑内部施加深靛夜晚暗罩，外部夜幕/透明桌面保持 100% 纯净无接缝
  traceIslandSilhouette(lctx, singleFloorOnly);
  lctx.clip();
  lctx.fillStyle = 'rgba(13, 21, 46, 0.50)';
  lctx.fillRect(0, 0, lightmapCanvas.width, lightmapCanvas.height);

  // 为每个活跃光源挖出柔和光池
  lctx.globalCompositeOperation = 'destination-out';
  for (const light of lights) {
    const lx = Math.round(light.x);
    const ly = Math.round(light.y);
    const g = lctx.createRadialGradient(lx, ly, 4, lx, ly, light.radius);
    g.addColorStop(0, `rgba(0, 0, 0, ${light.cutoutAlpha})`);
    g.addColorStop(0.55, `rgba(0, 0, 0, ${(light.cutoutAlpha * 0.45).toFixed(2)})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    lctx.fillStyle = g;
    lctx.beginPath();
    lctx.arc(lx, ly, light.radius, 0, Math.PI * 2);
    lctx.fill();
  }
  lctx.restore();

  // 叠加挖孔后的夜色暗罩
  ctx.drawImage(lightmapCanvas, 0, 0);

  // 再叠加暖黄/青蓝/紫色微光溢出（单层透明挂件态严格裁切在 38F 轮廓内，杜绝透明底边外溢光晕）
  ctx.save();
  if (singleFloorOnly) {
    traceIslandSilhouette(ctx, true);
    ctx.clip();
  }
  ctx.globalCompositeOperation = 'screen';
  for (const light of lights) {
    const lx = Math.round(light.x);
    const ly = Math.round(light.y);
    const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, light.radius * 0.92);
    g.addColorStop(0, `rgba(${light.rgb}, ${light.strength})`);
    g.addColorStop(0.5, `rgba(${light.rgb}, ${(light.strength * 0.35).toFixed(3)})`);
    g.addColorStop(1, `rgba(${light.rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(lx, ly, light.radius * 0.92, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// [实时本机同步像素挂钟] 挂在右上米白墙上，时针/分针/红秒针与系统当前时间精确同步
export function drawLivePixelWallClock(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  nowDate: Date,
  isNight: boolean,
): void {
  const x = Math.round(cx);
  const y = Math.round(cy);

  ctx.save();
  // 墙面柔和投影
  ctx.fillStyle = 'rgba(59, 38, 24, 0.24)';
  ctx.beginPath();
  ctx.ellipse(x + 2, y + 3, 12, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // 复古胡桃木表框 + 暗棕像素描边
  ctx.fillStyle = '#3b2618';
  ctx.beginPath();
  ctx.ellipse(x, y, 12, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#8b5a2b';
  ctx.beginPath();
  ctx.ellipse(x, y, 10.5, 11.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 奶白表盘（深夜带微弱夜光）
  ctx.fillStyle = isNight ? '#eef6ff' : '#fff9eb';
  ctx.beginPath();
  ctx.ellipse(x, y, 8.5, 9.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 12 / 3 / 6 / 9 像素刻度点
  ctx.fillStyle = '#3b2618';
  ctx.fillRect(x - 1, y - 8, 2, 2);
  ctx.fillRect(x - 1, y + 6, 2, 2);
  ctx.fillRect(x - 7, y - 1, 2, 2);
  ctx.fillRect(x + 5, y - 1, 2, 2);

  const sec = nowDate.getSeconds();
  const min = nowDate.getMinutes() + sec / 60;
  const hr = (nowDate.getHours() % 12) + min / 60;

  // 时针
  const hrAng = (hr / 12) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = '#3b2618';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(Math.round(x + Math.cos(hrAng) * 4.5), Math.round(y + Math.sin(hrAng) * 5.2));
  ctx.stroke();

  // 分针
  const minAng = (min / 60) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(Math.round(x + Math.cos(minAng) * 6.5), Math.round(y + Math.sin(minAng) * 7.4));
  ctx.stroke();

  // 红秒针
  const secAng = (sec / 60) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(Math.round(x + Math.cos(secAng) * 7), Math.round(y + Math.sin(secAng) * 7.8));
  ctx.stroke();

  // 中心铜轴点
  ctx.fillStyle = '#f5b726';
  ctx.fillRect(x - 1, y - 1, 2, 2);
  ctx.restore();
}
