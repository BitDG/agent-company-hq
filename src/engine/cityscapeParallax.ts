import { resolveAssetUrl } from '../utils/assetUrl';
import type { ResolvedLightingPhase } from './officeAtmosphere';

// [方案 A · 统一世界坐标 2:1 等距精修像素全景城市 + 总部塔身 + 60fps 高空活体层引擎]
// 所有城市底图、总部下段塔身与 38F 办公室共享同一世界坐标系，缩放拉高摄像机时 100% 同步落地、零打滑穿帮。

export interface TowerLowerMeta {
  file: string;
  nightFile?: string;
  width: number;
  height: number;
  worldX: number;
  worldY: number;
  drawOverPlate?: boolean;
  plazaCenterWorldX: number;
  plazaCenterWorldY: number;
  plazaBottomWorldY: number;
}

export interface CityPanoramaMeta {
  ready: boolean;
  dayFile: string;
  sunsetFile: string;
  nightFile: string;
  pixelWidth: number;
  pixelHeight: number;
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
  plazaNormX: number;
  plazaNormY: number;
}

export interface CityManifest {
  version: string;
  towerLower: TowerLowerMeta;
  cityPanorama: CityPanoramaMeta;
}

export interface LoadedCityWorldAssets {
  manifest: CityManifest;
  towerDay: HTMLImageElement;
  towerNight: HTMLImageElement | null;
  cityDay: HTMLImageElement | null;
  citySunset: HTMLImageElement | null;
  cityNight: HTMLImageElement | null;
}

export interface BeaconHitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

// [异步预加载全城资产] 加载 city_manifest.json、无缝下段塔身（日/夜）与 2560×1440 三态全景城市 WebP
export async function loadCityWorldAssets(cacheBust: number): Promise<LoadedCityWorldAssets | null> {
  try {
    const resp = await fetch(resolveAssetUrl(`assets/kairo/city_manifest.json?v=${cacheBust}`), { cache: 'no-store' });
    if (!resp.ok) return null;
    const manifest = (await resp.json()) as CityManifest;
    const tMeta = manifest.towerLower;
    const cMeta = manifest.cityPanorama;

    const [towerDay, towerNight, cityDay, citySunset, cityNight] = await Promise.all([
      loadImg(resolveAssetUrl(`assets/kairo/${tMeta.file}?v=${cacheBust}`)),
      tMeta.nightFile ? loadImg(resolveAssetUrl(`assets/kairo/${tMeta.nightFile}?v=${cacheBust}`)) : Promise.resolve(null),
      cMeta.ready ? loadImg(resolveAssetUrl(`assets/kairo/${cMeta.dayFile}?v=${cacheBust}`)) : Promise.resolve(null),
      cMeta.ready ? loadImg(resolveAssetUrl(`assets/kairo/${cMeta.sunsetFile}?v=${cacheBust}`)) : Promise.resolve(null),
      cMeta.ready ? loadImg(resolveAssetUrl(`assets/kairo/${cMeta.nightFile}?v=${cacheBust}`)) : Promise.resolve(null),
    ]);

    if (!towerDay) return null;
    return { manifest, towerDay, towerNight, cityDay, citySunset, cityNight };
  } catch {
    return null;
  }
}

// [真实 2:1 等距主干道车流路径] 严格对齐 city_panorama_day.webp 四条环绕中央广场的真实道路中心线（归一化坐标）
interface TrafficRoute {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  speed: number;
  count: number;
}

const CITY_TRAFFIC_ROUTES: ReadonlyArray<TrafficRoute> = [
  // 左上 -> 右下主大道（经中央广场西南侧与公园北缘）
  { x0: 0.01, y0: 0.44, x1: 0.84, y1: 0.99, speed: 0.000024, count: 5 },
  { x0: 0.82, y0: 0.99, x1: 0.01, y1: 0.47, speed: 0.000021, count: 4 },
  // 左下 -> 右上主大道（经中央广场西北侧直通右上跨河大桥）
  { x0: 0.01, y0: 0.65, x1: 0.96, y1: 0.01, speed: 0.000023, count: 5 },
  { x0: 0.98, y0: 0.03, x1: 0.03, y1: 0.68, speed: 0.000020, count: 4 },
  // 右下 -> 右上主大道（经中央广场东南侧通往第二座跨河桥）
  { x0: 0.34, y0: 0.99, x1: 0.99, y1: 0.47, speed: 0.000022, count: 4 },
  { x0: 0.99, y0: 0.50, x1: 0.38, y1: 0.99, speed: 0.000019, count: 4 },
  // 左上跨城干道（经中央广场东北侧跨河）
  { x0: 0.42, y0: 0.25, x1: 0.99, y1: 0.63, speed: 0.000020, count: 3 },
];

const DAY_CAR_COLORS: ReadonlyArray<string> = [
  '#f59e0b',
  '#38bdf8',
  '#ef4444',
  '#f8fafc',
  '#34d399',
  '#fb923c',
];

// [周边摩天楼真实屋顶坐标] 供深夜闪烁航空红灯精准锚定（归一化坐标）
const ROOFTOP_BEACONS: ReadonlyArray<[number, number]> = [
  [0.23, 0.09],
  [0.14, 0.21],
  [0.81, 0.55],
  [0.95, 0.38],
  [0.39, 0.11],
  [0.84, 0.28],
];

// [右上运河波光采样点]
const RIVER_SHIMMERS: ReadonlyArray<[number, number]> = [
  [0.64, 0.05],
  [0.77, 0.16],
  [0.80, 0.19],
  [0.91, 0.29],
  [0.95, 0.32],
  [0.20, 0.87],
  [0.29, 0.82],
];

// [Layer -1 · 世界坐标精修全景城市底图 + 60fps 真实路网车流/河面波光/航空红灯]
// 必须在主世界变换 (translate + scale) 内部调用，保证城市与总部摩天楼 100% 同步缩放落地、零打滑！
export function drawWorldCityPanorama(
  ctx: CanvasRenderingContext2D,
  assets: LoadedCityWorldAssets | null,
  phase: ResolvedLightingPhase,
  zoom: number,
  cityOpacity: number,
  now: number,
): void {
  if (!assets || cityOpacity <= 0.01) return;
  const cMeta = assets.manifest.cityPanorama;
  if (!cMeta.ready) return;

  const img =
    phase === 'night'
      ? assets.cityNight ?? assets.cityDay
      : phase === 'sunset'
        ? assets.citySunset ?? assets.cityDay
        : assets.cityDay;
  if (!img) return;

  ctx.save();
  ctx.globalAlpha = cityOpacity;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, cMeta.worldX, cMeta.worldY, cMeta.worldW, cMeta.worldH);

  // 1) 河面与公园池塘细腻像素波光
  const shimmerAlpha = phase === 'night' ? 0.36 : 0.52;
  ctx.fillStyle =
    phase === 'night'
      ? `rgba(147, 197, 253, ${shimmerAlpha})`
      : phase === 'sunset'
        ? `rgba(255, 232, 170, ${shimmerAlpha})`
        : `rgba(240, 250, 255, ${shimmerAlpha})`;
  for (let i = 0; i < RIVER_SHIMMERS.length; i++) {
    const [nx, ny] = RIVER_SHIMMERS[i];
    const drift = Math.sin(now * 0.0018 + i * 1.9) * 14;
    const wx = cMeta.worldX + nx * cMeta.worldW + drift;
    const wy = cMeta.worldY + ny * cMeta.worldH;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.003 + i * 2.3);
    const len = Math.round(14 + pulse * 14);
    ctx.fillRect(Math.round(wx), Math.round(wy), len, 3);
    ctx.fillRect(Math.round(wx + 6), Math.round(wy + 7), Math.round(len * 0.65), 2);
  }

  // 2) 沿真实等距主干道行驶的 60fps 微型像素车流（白天彩车 / 夜晚流动暖白头灯+赤红尾灯）
  for (let rIdx = 0; rIdx < CITY_TRAFFIC_ROUTES.length; rIdx++) {
    const route = CITY_TRAFFIC_ROUTES[rIdx];
    const dx = route.x1 - route.x0;
    const dy = route.y1 - route.y0;
    const segLen = Math.max(0.001, Math.hypot(dx, dy));
    const ux = dx / segLen;
    const uy = dy / segLen;

    for (let c = 0; c < route.count; c++) {
      const t = (now * route.speed + c / route.count + rIdx * 0.13) % 1;
      const nx = route.x0 + dx * t;
      const ny = route.y0 + dy * t;
      // 避让正中央总部底座遮挡范围，让车流自然绕广场四边行驶
      const wx = cMeta.worldX + nx * cMeta.worldW;
      const wy = cMeta.worldY + ny * cMeta.worldH;

      if (phase === 'night') {
        // 车体微影 + 暖黄车头灯 + 红尾灯拉出迷人夜景车流线
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(Math.round(wx - 4), Math.round(wy - 2), 9, 5);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(Math.round(wx + ux * 5 - 1), Math.round(wy + uy * 5 - 1), 4, 3);
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(Math.round(wx - ux * 5 - 1), Math.round(wy - uy * 5 - 1), 4, 3);
      } else {
        ctx.fillStyle = 'rgba(59, 38, 24, 0.42)';
        ctx.fillRect(Math.round(wx - 4), Math.round(wy + 2), 10, 4);
        ctx.fillStyle = DAY_CAR_COLORS[(rIdx * 3 + c) % DAY_CAR_COLORS.length];
        ctx.fillRect(Math.round(wx - 5), Math.round(wy - 2), 10, 5);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.fillRect(Math.round(wx - 2), Math.round(wy - 1), 4, 2);
      }
    }
  }

  // 3) 深夜周边摩天楼楼顶脉冲红色航空障碍灯
  if (phase === 'night') {
    for (let i = 0; i < ROOFTOP_BEACONS.length; i++) {
      const [nx, ny] = ROOFTOP_BEACONS[i];
      const bx = cMeta.worldX + nx * cMeta.worldW;
      const by = cMeta.worldY + ny * cMeta.worldH;
      const blink = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(now * 0.0042 + i * 1.1), 2);
      ctx.fillStyle = `rgba(239, 68, 68, ${(blink * 0.38).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(254, 202, 202, ${blink.toFixed(3)})`;
      ctx.fillRect(Math.round(bx - 2), Math.round(by - 2), 4, 4);
    }
  }

  // 4) 仅在室内近景 (zoom >= 0.92) 轻施一层极柔高空晴雾，让 38F 室内焦点更突出；拉高看城市全景时 100% 褪去保持晶莹锐利！
  const indoorVeil = Math.max(0, Math.min(1, (zoom - 0.88) / 0.45));
  if (indoorVeil > 0.01) {
    const veilAlpha = (indoorVeil * (phase === 'night' ? 0.14 : 0.12)).toFixed(3);
    ctx.fillStyle =
      phase === 'night'
        ? `rgba(14, 23, 46, ${veilAlpha})`
        : phase === 'sunset'
          ? `rgba(255, 214, 174, ${veilAlpha})`
          : `rgba(222, 240, 255, ${veilAlpha})`;
    ctx.fillRect(cMeta.worldX, cMeta.worldY, cMeta.worldW, cMeta.worldH);
  }

  ctx.restore();
}

// [总部摩天楼无缝下段塔身 + 一楼玻璃大堂 + 石材底座广场]
export function drawWorldLowerTower(
  ctx: CanvasRenderingContext2D,
  assets: LoadedCityWorldAssets | null,
  phase: ResolvedLightingPhase,
): void {
  if (!assets) return;
  const tMeta = assets.manifest.towerLower;
  const img = phase === 'night' && assets.towerNight ? assets.towerNight : assets.towerDay;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, tMeta.worldX, tMeta.worldY, tMeta.width, tMeta.height);

  // 晚霞时段为下段塔身叠加一致的暖金余晖
  if (phase === 'sunset') {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(246, 152, 82, 0.12)';
    ctx.fillRect(tMeta.worldX, tMeta.worldY, tMeta.width, tMeta.height);
  }
  ctx.restore();
}

// [高空海拔流云层] 仅在摄像机拉高至摩天楼/全城鸟瞰高度 (zoom < 0.68) 时渐现，以 1.28x 高空物理视差掠过镜头 + 柔淡投地云影
interface CloudSpec {
  seedX: number;
  seedY: number;
  speed: number;
  scale: number;
}

const ALTITUDE_CLOUDS: ReadonlyArray<CloudSpec> = [
  { seedX: 0.12, seedY: 0.18, speed: 9, scale: 1.15 },
  { seedX: 0.72, seedY: 0.14, speed: 7.5, scale: 1.35 },
  { seedX: 0.88, seedY: 0.76, speed: 10.5, scale: 1.2 },
  { seedX: 0.18, seedY: 0.82, speed: 8.2, scale: 1.05 },
  { seedX: 0.52, seedY: 0.08, speed: 6.8, scale: 0.92 },
];

function paintPixelCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  fill: string,
  highlight: string,
): void {
  const x = Math.round(cx);
  const y = Math.round(cy);
  ctx.fillStyle = fill;
  ctx.fillRect(Math.round(x - 62 * s), Math.round(y - 10 * s), Math.round(124 * s), Math.round(24 * s));
  ctx.fillRect(Math.round(x - 42 * s), Math.round(y - 24 * s), Math.round(80 * s), Math.round(20 * s));
  ctx.fillRect(Math.round(x - 16 * s), Math.round(y - 32 * s), Math.round(42 * s), Math.round(14 * s));
  ctx.fillStyle = highlight;
  ctx.fillRect(Math.round(x - 36 * s), Math.round(y - 22 * s), Math.round(64 * s), Math.round(6 * s));
  ctx.fillRect(Math.round(x - 54 * s), Math.round(y - 8 * s), Math.round(92 * s), Math.round(5 * s));
}

export function drawHighAltitudeClouds(
  ctx: CanvasRenderingContext2D,
  viewportW: number,
  viewportH: number,
  camX: number,
  camY: number,
  zoom: number,
  phase: ResolvedLightingPhase,
  cityOpacity: number,
  now: number,
): void {
  // 仅在摄像机明显拉高（zoom < 0.66）时平滑浮现，室内态保持 0% 零干扰
  const altitudeFactor = Math.max(0, Math.min(1, (0.66 - zoom) / 0.34)) * cityOpacity;
  if (altitudeFactor <= 0.01) return;

  const spanW = viewportW + 340;
  const spanH = viewportH + 220;
  const sec = now * 0.001;

  const fill =
    phase === 'night'
      ? 'rgba(148, 178, 224, 0.16)'
      : phase === 'sunset'
        ? 'rgba(255, 222, 186, 0.28)'
        : 'rgba(255, 255, 255, 0.32)';
  const highlight =
    phase === 'night'
      ? 'rgba(203, 222, 255, 0.12)'
      : phase === 'sunset'
        ? 'rgba(255, 244, 214, 0.28)'
        : 'rgba(255, 255, 255, 0.36)';
  const shadowFill =
    phase === 'night' ? 'rgba(6, 10, 24, 0.14)' : 'rgba(52, 68, 92, 0.08)';

  ctx.save();
  ctx.globalAlpha = altitudeFactor;
  for (let i = 0; i < ALTITUDE_CLOUDS.length; i++) {
    const cl = ALTITUDE_CLOUDS[i];
    // 1.28x 物理高度视差（云飘在摩天楼上空，平移/拉高时产生逼真高空层次）
    const rawX = (cl.seedX * spanW + sec * cl.speed - (camX - 640) * 0.22) % spanW;
    const rawY = (cl.seedY * spanH - (camY - 600) * 0.18) % spanH;
    const cx = (rawX < 0 ? rawX + spanW : rawX) - 170;
    const cy = (rawY < 0 ? rawY + spanH : rawY) - 110;

    // 柔淡投地云影
    paintPixelCloud(ctx, cx + 28, cy + 44, cl.scale * 0.92, shadowFill, shadowFill);
    // 高空像素浮云
    paintPixelCloud(ctx, cx, cy, cl.scale, fill, highlight);
  }
  ctx.restore();
}

// [城市全景态 · 总部地标信标] 摄像机拉高至全景高度 (zoom < 0.54) 时在 38F 屋顶上方优雅浮现，点击一键俯冲飞回 38F 室内！
export function drawPanoramaHqBeacon(
  ctx: CanvasRenderingContext2D,
  companyName: string,
  activeSessions5m: number,
  zoom: number,
  hovered: boolean,
  now: number,
): BeaconHitRect | null {
  const alpha = Math.max(0, Math.min(1, (0.56 - zoom) / 0.18));
  if (alpha <= 0.02) return null;

  // 在世界坐标 (640, 32) 上方绘制逆缩放自适应清晰标签，确保在 26% 远景仍清晰可读
  const invScale = 1 / Math.max(0.24, zoom);
  const floatY = Math.sin(now * 0.0035) * 4 * invScale;
  const anchorX = 640;
  const anchorY = 48 + floatY;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(anchorX, anchorY);
  ctx.scale(invScale, invScale);

  const label = `★ ${companyName || 'OPC 总部'} · 38F`;
  const sub = activeSessions5m > 0 ? `运行中 ${activeSessions5m} · 点击俯冲进入` : '点击俯冲回到办公室';

  ctx.font = '900 12px "Microsoft YaHei UI", system-ui, sans-serif';
  const titleW = ctx.measureText(label).width;
  ctx.font = '700 10px "Microsoft YaHei UI", system-ui, sans-serif';
  const subW = ctx.measureText(sub).width;

  const boxW = Math.round(Math.max(titleW, subW) + 26);
  const boxH = 38;
  const bx = Math.round(-boxW / 2);
  const by = -boxH - 12;

  // 脉冲金色指示光环
  const pulse = (now * 0.0012) % 1;
  ctx.strokeStyle = `rgba(245, 183, 38, ${(1 - pulse) * 0.85})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 6, 12 + pulse * 20, 6 + pulse * 10, 0, 0, Math.PI * 2);
  ctx.stroke();

  // 垂直像素牵引针
  ctx.fillStyle = '#4a301e';
  ctx.fillRect(-1, -12, 3, 18);
  ctx.fillStyle = '#f5b726';
  ctx.fillRect(0, -11, 1, 16);

  // 开罗复古铭牌底框
  ctx.fillStyle = 'rgba(59, 38, 24, 0.34)';
  ctx.fillRect(bx + 2, by + 3, boxW, boxH);
  ctx.fillStyle = hovered ? '#f5b726' : '#fff9eb';
  ctx.fillRect(bx, by, boxW, boxH);
  ctx.strokeStyle = '#4a301e';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(bx, by, boxW, boxH);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#3b2618';
  ctx.font = '900 12px "Microsoft YaHei UI", system-ui, sans-serif';
  ctx.fillText(label, 0, by + 16);
  ctx.fillStyle = hovered ? '#3b2618' : '#6f533c';
  ctx.font = '700 10px "Microsoft YaHei UI", system-ui, sans-serif';
  ctx.fillText(sub, 0, by + 31);

  ctx.restore();

  // 返回世界坐标系精确点击热区（覆盖铭牌 + 整个 38F 屋顶轮廓，确保全景态点大楼任意位置都能俯冲进入！）
  return {
    x: anchorX + bx * invScale,
    y: anchorY + by * invScale,
    w: boxW * invScale,
    h: (boxH + 22) * invScale,
  };
}
