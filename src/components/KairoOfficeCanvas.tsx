import { useEffect, useRef, useState, type RefObject } from 'react';
import type {
  AgentEmployee,
  CompanySnapshot,
  DrawerTabId,
  EmployeeMood,
  FacilityHotspot,
  HostDisplayTopology,
  KairoAtlasManifest,
} from '../types/hq';
import { resolveAssetUrl } from '../utils/assetUrl';
import { drawBossDynamicMonitors } from '../engine/bossDeskMonitors';
import {
  type DeskStatusBeaconItem,
  drawDeskStatusBeacons,
  getDeskBeaconFloorColors,
  resolveBeaconBrandId,
} from '../engine/statusBadges';
import {
  type DeskScreenMeta,
  deriveDeskScreenMeta,
  drawIsometricDeskScreen,
  getMonitorLightAnchor,
} from '../engine/deskScreens';
import {
  BOSS_OFFICE_DESK,
  COMPANY_FACILITIES,
  ELEVATOR_GEOMETRY,
  LIVE_WALL_CLOCK_POS,
  LOUNGE_WAYPOINTS,
  OFFICE_DECOR_ITEMS,
  OFFICE_DOORS,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  WALL_INTERACTIVE_SPECS,
  buildScenePeekPins,
  deriveBaseMood,
  gridToScreen,
  resolveAgentDeskMap,
  resolveSafeSpriteId,
  type ScenePeekPin,
} from '../engine/officeLayout';
import {
  type LightingPreference,
  type NightLightSource,
  type OfficeLayersManifest,
  type PartitionOverlayMeta,
  drawGroundContactShadow,
  drawLivePixelWallClock,
  drawNightAtmosphereOverlay,
  drawWindowSunbeams,
  getStageBackdropColor,
  resolveLightingPhase,
} from '../engine/officeAtmosphere';
import {
  type LoadedCityWorldAssets,
  drawHighAltitudeClouds,
  drawPanoramaHqBeacon,
  drawWorldCityPanorama,
  drawWorldLowerTower,
  loadCityWorldAssets,
} from '../engine/cityscapeParallax';
import {
  createInitialElevatorState,
  drawCutawayElevatorShaft,
  drawElevatorLobbyDoors,
  getLeftShaftCarLightAnchor,
  stepElevatorState,
  triggerElevatorInteract,
} from '../engine/officeElevator';
import {
  createDoorStateMap,
  drawInteractiveDoor,
  stepOfficeDoors,
  toggleDoorManual,
} from '../engine/officeDoors';
import {
  createInitialSilverCat,
  drawCatPetHearts,
  stepSilverCat,
  triggerSilverCatPet,
} from '../engine/officeMascotCat';

export interface CanvasHoverTarget {
  kind: 'agent' | 'boss' | 'boss_monitor' | 'facility' | 'window' | 'clock' | 'plaque' | 'decor_link';
  id: string;
  targetTab?: DrawerTabId;
  anchorClientX: number;
  anchorClientY: number;
  screenMeta?: DeskScreenMeta;
}

export interface CanvasFocusRequest {
  agentId: string;
  nonce: number;
}

interface KairoOfficeCanvasProps {
  snapshot: CompanySnapshot;
  selectedAgentId: string;
  popupOpen: boolean;
  focusRequest?: CanvasFocusRequest | null;
  hostTopology?: HostDisplayTopology | null;
  displayThumbnailsRef?: RefObject<Map<string, HTMLImageElement>>;
  widgetMode?: boolean;
  wallpaperMode?: boolean;
  lightingPref?: LightingPreference;
  pureIslandMode?: boolean;
  showHotspotHints?: boolean;
  resetViewNonce?: number;
  onLightingPrefChange?: (pref: LightingPreference) => void;
  onPureIslandModeChange?: (pure: boolean) => void;
  onCycleLighting?: () => void;
  onRefresh?: () => void;
  onResetViewToast?: () => void;
  onWidgetDoubleClick?: () => void;
  onWidgetDragStart?: () => void;
  onOpenBossDesktop?: (displayId?: string) => void;
  onSwitchToRealDesktop?: () => void;
  onSelectAgent: (agentId: string) => void;
  onOpenFacility: (tab: DrawerTabId) => void;
  onHoverTargetChange?: (target: CanvasHoverTarget | null) => void;
  onImmediateDismissHover?: () => void;
}

interface HitBox {
  kind:
    | 'agent'
    | 'facility'
    | 'boss_monitor'
    | 'hq_beacon'
    | 'cat'
    | 'door'
    | 'elevator'
    | 'coffee_brew'
    | 'window'
    | 'clock'
    | 'plaque'
    | 'decor_link';
  id: string;
  targetTab?: DrawerTabId;
  x: number;
  y: number;
  w: number;
  h: number;
  poly?: Array<[number, number]>;
  screenMeta?: DeskScreenMeta;
}

interface RenderItem {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

interface RoamState {
  phase: 'desk' | 'to_lounge' | 'at_lounge' | 'to_desk';
  progress: number;
  waitMs: number;
  targetIdx: number;
  facingLeft: boolean;
  walkingAway: boolean;
  velX: number;
  velY: number;
}

interface LoadedPartitionOverlay {
  meta: PartitionOverlayMeta;
  img: HTMLImageElement;
}

const DEFAULT_ZOOM = 1.0;
const DEFAULT_CAM_X = 640;
const DEFAULT_CAM_Y = 366;
const MAX_ZOOM = 1.75;
// [缩小挂件单层视角] 与 src-tauri/src/window_mode.rs 透明穿透坐标系保持 100% 数值同步
const WIDGET_CAM_X = 640;
const WIDGET_CAM_Y = 368;
const WIDGET_ZOOM = 1.06;

interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

type CameraAltitudeTier = 'panorama' | 'district' | 'office' | 'closeup';

function deriveAltitudeTier(zoom: number, minZoom: number): CameraAltitudeTier {
  if (zoom <= Math.max(minZoom + 0.08, 0.42)) return 'panorama';
  if (zoom < 0.78) return 'district';
  if (zoom <= 1.24) return 'office';
  return 'closeup';
}

function pointInPolygon(px: number, py: number, poly: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function hitBoxContains(h: HitBox, sx: number, sy: number): boolean {
  if (sx < h.x || sx > h.x + h.w || sy < h.y || sy > h.y + h.h) return false;
  if (h.poly && h.poly.length >= 3) {
    return pointInPolygon(sx, sy, h.poly);
  }
  return true;
}

function drawScenePeekPins(
  ctx: CanvasRenderingContext2D,
  pins: ReadonlyArray<ScenePeekPin>,
  now: number,
): void {
  const accentColor: Record<ScenePeekPin['accent'], string> = {
    gold: '#f5b726',
    blue: '#38bdf8',
    mint: '#34d399',
    coral: '#fb7185',
  };
  const bob = Math.round(Math.sin(now * 0.0045) * 2);

  ctx.save();
  ctx.font = '700 10.5px "Microsoft YaHei UI", "PingFang SC", sans-serif';
  ctx.textBaseline = 'middle';

  for (const pin of pins) {
    const px = Math.round(pin.screenX);
    const py = Math.round(pin.screenY + bob);
    const textW = Math.ceil(ctx.measureText(pin.label).width);
    const boxW = textW + 22;
    const boxH = 20;
    const bx = Math.round(px - boxW / 2);
    const by = Math.round(py - boxH - 7);

    ctx.strokeStyle = '#3b2618';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px, by + boxH);
    ctx.lineTo(px, py + 4);
    ctx.stroke();

    ctx.fillStyle = accentColor[pin.accent];
    ctx.beginPath();
    ctx.arc(px, py + 5, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(59, 38, 24, 0.28)';
    ctx.fillRect(bx + 2, by + 2, boxW, boxH);
    ctx.fillStyle = '#fff9eb';
    ctx.strokeStyle = '#4a301e';
    ctx.lineWidth = 1.8;
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeRect(bx, by, boxW, boxH);

    ctx.fillStyle = accentColor[pin.accent];
    ctx.fillRect(bx + 5, by + 6, 5, 8);
    ctx.fillStyle = '#3b2618';
    ctx.fillText(pin.label, bx + 13, by + boxH / 2 + 0.5);
  }
  ctx.restore();
}

function drawIsoTileHighlight(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  radius: number,
  fill: string,
  stroke: string,
): void {
  const top = gridToScreen(gx - radius, gy - radius);
  const right = gridToScreen(gx + radius, gy - radius);
  const bottom = gridToScreen(gx + radius, gy + radius);
  const left = gridToScreen(gx - radius, gy + radius);

  ctx.beginPath();
  ctx.moveTo(Math.round(top.x), Math.round(top.y));
  ctx.lineTo(Math.round(right.x), Math.round(right.y));
  ctx.lineTo(Math.round(bottom.x), Math.round(bottom.y));
  ctx.lineTo(Math.round(left.x), Math.round(left.y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function drawPixelZ(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
  const px = Math.round(x);
  const py = Math.round(y);
  const s = size;
  ctx.fillStyle = `rgba(59, 38, 24, ${alpha * 0.7})`;
  ctx.fillRect(px - 1, py - 1, Math.round(s * 4 + 2), Math.round(s + 2));
  ctx.fillRect(px - 1, Math.round(py + s * 3 - 1), Math.round(s * 4 + 2), Math.round(s + 2));
  ctx.fillStyle = `rgba(210, 234, 255, ${alpha})`;
  ctx.fillRect(px, py, Math.round(s * 4), Math.round(s));
  ctx.fillRect(Math.round(px + s * 2), Math.round(py + s), Math.round(s), Math.round(s));
  ctx.fillRect(Math.round(px + s), Math.round(py + s * 2), Math.round(s), Math.round(s));
  ctx.fillRect(px, Math.round(py + s * 3), Math.round(s * 4), Math.round(s));
}

function drawPixelBulb(ctx: CanvasRenderingContext2D, x: number, y: number, alpha: number): void {
  const px = Math.round(x);
  const py = Math.round(y);
  ctx.fillStyle = `rgba(74, 48, 30, ${alpha})`;
  ctx.fillRect(px - 1, py, 8, 6);
  ctx.fillRect(px + 1, py - 1, 4, 9);
  ctx.fillStyle = `rgba(255, 228, 77, ${alpha})`;
  ctx.fillRect(px, py + 1, 6, 4);
  ctx.fillRect(px + 1, py, 4, 6);
  ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.fillRect(px + 1, py + 1, 2, 2);
  ctx.fillStyle = `rgba(180, 140, 80, ${alpha})`;
  ctx.fillRect(px + 2, py + 6, 2, 2);
}

function drawPixelAlertMark(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const px = Math.round(x);
  const py = Math.round(y);
  ctx.fillStyle = '#3b2618';
  ctx.fillRect(px - 1, py - 1, 6, 12);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(px, py, 4, 6);
  ctx.fillStyle = '#fde047';
  ctx.fillRect(px + 1, py + 1, 2, 4);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(px, py + 8, 4, 2);
}

function drawBossDossier(ctx: CanvasRenderingContext2D, x: number, y: number, urgent: boolean, now: number): void {
  const px = Math.round(x);
  const py = Math.round(y);
  if (urgent) {
    const pulse = 0.28 + 0.22 * Math.sin(now * 0.006);
    ctx.fillStyle = `rgba(245, 183, 38, ${pulse})`;
    ctx.beginPath();
    ctx.ellipse(px + 6, py + 4, 15, 9, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#3b2618';
  ctx.fillRect(px - 1, py - 1, 14, 10);
  ctx.fillStyle = urgent ? '#f5b726' : '#e6d3a7';
  ctx.fillRect(px, py, 12, 8);
  ctx.fillStyle = '#fff9eb';
  ctx.fillRect(px + 2, py + 2, 8, 4);
  if (urgent) {
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(px + 9, py - 1, 3, 3);
  }
}

// [方案 C++ 2.5D 高空摩天楼 6 房全景互动舞台 · 隐藏场景交互 + 12 态动态电脑屏]
export function KairoOfficeCanvas({
  snapshot,
  selectedAgentId,
  popupOpen,
  focusRequest,
  hostTopology,
  displayThumbnailsRef,
  widgetMode = false,
  wallpaperMode = false,
  lightingPref: controlledLightingPref,
  pureIslandMode: controlledPureIslandMode,
  showHotspotHints = false,
  resetViewNonce = 0,
  onLightingPrefChange,
  onCycleLighting,
  onRefresh,
  onResetViewToast,
  onWidgetDoubleClick,
  onWidgetDragStart,
  onOpenBossDesktop,
  onSelectAgent,
  onOpenFacility,
  onHoverTargetChange,
  onImmediateDismissHover,
}: KairoOfficeCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightmapRef = useRef<HTMLCanvasElement | null>(null);

  const [assetsReady, setAssetsReady] = useState<boolean>(false);
  const [altitudeTier, setAltitudeTier] = useState<CameraAltitudeTier>('office');
  const [isPointerHover, setIsPointerHover] = useState<boolean>(false);
  const [internalLightingPref, setInternalLightingPref] = useState<LightingPreference>('auto');

  const lightingPref = controlledLightingPref ?? internalLightingPref;
  const pureIslandMode = controlledPureIslandMode ?? widgetMode;
  const pureIslandRef = useRef<boolean>(pureIslandMode);
  pureIslandRef.current = pureIslandMode;

  const viewportRef = useRef<{ w: number; h: number; dpr: number }>({
    w: STAGE_WIDTH,
    h: STAGE_HEIGHT,
    dpr: 1,
  });

  const camRef = useRef<CameraState>({
    x: widgetMode ? WIDGET_CAM_X : DEFAULT_CAM_X,
    y: widgetMode ? WIDGET_CAM_Y : DEFAULT_CAM_Y,
    zoom: widgetMode ? WIDGET_ZOOM : DEFAULT_ZOOM,
    targetX: widgetMode ? WIDGET_CAM_X : DEFAULT_CAM_X,
    targetY: widgetMode ? WIDGET_CAM_Y : DEFAULT_CAM_Y,
    targetZoom: widgetMode ? WIDGET_ZOOM : DEFAULT_ZOOM,
  });
  const altitudeTierRef = useRef<CameraAltitudeTier>('office');

  // [形态切换镜头复位] 切入缩小挂件态时立即锁准 38F 单层中心与缩放，切回完整态时恢复标准 38F 视角
  useEffect(() => {
    const cx = widgetMode ? WIDGET_CAM_X : DEFAULT_CAM_X;
    const cy = widgetMode ? WIDGET_CAM_Y : DEFAULT_CAM_Y;
    const cz = widgetMode ? WIDGET_ZOOM : DEFAULT_ZOOM;
    camRef.current = { x: cx, y: cy, zoom: cz, targetX: cx, targetY: cy, targetZoom: cz };
  }, [widgetMode]);

  const cycleLighting = (): void => {
    if (onCycleLighting) {
      onCycleLighting();
      return;
    }
    const order: ReadonlyArray<LightingPreference> = ['auto', 'day', 'sunset', 'night'];
    const next = order[(order.indexOf(lightingPref) + 1) % order.length];
    setInternalLightingPref(next);
    onLightingPrefChange?.(next);
  };

  const plateRef = useRef<HTMLImageElement | null>(null);
  const singleFloorPlateRef = useRef<HTMLImageElement | null>(null);
  const atlasImgRef = useRef<HTMLImageElement | null>(null);
  const manifestRef = useRef<KairoAtlasManifest | null>(null);
  const layersRef = useRef<OfficeLayersManifest | null>(null);
  const partitionOverlaysRef = useRef<LoadedPartitionOverlay[]>([]);
  const cityWorldRef = useRef<LoadedCityWorldAssets | null>(null);
  const hitBoxesRef = useRef<HitBox[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const focusPingRef = useRef<{ agentId: string; untilMs: number } | null>(null);
  const clockChimeUntilRef = useRef<number>(0);

  // 动态对象状态机（零 React 每帧重绘开销）
  const catStateRef = useRef(createInitialSilverCat());
  const elevatorRef = useRef(createInitialElevatorState());
  const doorsRef = useRef(createDoorStateMap(OFFICE_DOORS));
  const coffeeBrewUntilRef = useRef<number>(0);
  const cityOpacityRef = useRef<number>(1.0);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origCamX: number;
    origCamY: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origCamX: DEFAULT_CAM_X,
    origCamY: DEFAULT_CAM_Y,
  });

  const roamMapRef = useRef<Map<string, RoamState>>(new Map());

  const computeMinZoom = (): number => {
    if (widgetMode) return WIDGET_ZOOM;
    const vp = viewportRef.current;
    const baseScale = vp.h / STAGE_HEIGHT;
    const cMeta = cityWorldRef.current?.manifest.cityPanorama;
    if (cMeta?.ready && !pureIslandRef.current) {
      const minX = vp.w / (cMeta.worldW * baseScale);
      const minY = vp.h / (cMeta.worldH * baseScale);
      return Math.max(0.22, Math.max(minX, minY));
    }
    return 0.45;
  };

  const clampCameraTarget = (tx: number, ty: number, tz: number): { x: number; y: number; zoom: number } => {
    const minZ = computeMinZoom();
    const clampedZ = Math.max(minZ, Math.min(MAX_ZOOM, tz));
    const vp = viewportRef.current;
    const baseScale = widgetMode ? 1 : vp.h / STAGE_HEIGHT;
    const effScale = clampedZ * baseScale;
    const cMeta = cityWorldRef.current?.manifest.cityPanorama;

    if (cMeta?.ready && !widgetMode && !pureIslandRef.current) {
      const halfW = vp.w / (2 * effScale);
      const halfH = vp.h / (2 * effScale);
      const minX = cMeta.worldX + halfW;
      const maxX = cMeta.worldX + cMeta.worldW - halfW;
      const minY = cMeta.worldY + halfH;
      const maxY = cMeta.worldY + cMeta.worldH - halfH;
      const cx = minX <= maxX ? Math.max(minX, Math.min(maxX, tx)) : cMeta.worldX + cMeta.worldW * 0.5;
      const cy = minY <= maxY ? Math.max(minY, Math.min(maxY, ty)) : cMeta.worldY + cMeta.worldH * 0.5;
      return { x: cx, y: cy, zoom: clampedZ };
    }

    const cx = Math.max(-200, Math.min(STAGE_WIDTH + 200, tx));
    const cy = Math.max(-120, Math.min(STAGE_HEIGHT + 720, ty));
    return { x: cx, y: cy, zoom: clampedZ };
  };

  const flyCameraTo = (worldX: number, worldY: number, targetZoom: number): void => {
    const clamped = clampCameraTarget(worldX, worldY, targetZoom);
    camRef.current.targetX = clamped.x;
    camRef.current.targetY = clamped.y;
    camRef.current.targetZoom = clamped.zoom;
  };

  const applyCameraPreset = (preset: CameraAltitudeTier): void => {
    onImmediateDismissHover?.();
    const cMeta = cityWorldRef.current?.manifest.cityPanorama;
    const tMeta = cityWorldRef.current?.manifest.towerLower;
    if (preset === 'panorama') {
      const minZ = computeMinZoom();
      const cx = cMeta?.ready ? cMeta.worldX + cMeta.worldW * 0.5 : DEFAULT_CAM_X;
      const cy = cMeta?.ready ? cMeta.worldY + cMeta.worldH * 0.5 : 880;
      flyCameraTo(cx, cy, minZ);
      return;
    }
    if (preset === 'district') {
      const cy = tMeta ? Math.round((DEFAULT_CAM_Y + tMeta.plazaCenterWorldY) * 0.5) : 780;
      flyCameraTo(DEFAULT_CAM_X, cy, 0.54);
      return;
    }
    if (preset === 'closeup') {
      flyCameraTo(DEFAULT_CAM_X, DEFAULT_CAM_Y, 1.45);
      return;
    }
    flyCameraTo(DEFAULT_CAM_X, DEFAULT_CAM_Y, DEFAULT_ZOOM);
  };

  // [真全屏自适应画布分辨率监听] 彻底取代 1280×720 固定缓冲拉伸裁切，任意分辨率/超宽屏零黑边零裁切
  useEffect(() => {
    if (widgetMode) {
      viewportRef.current = { w: STAGE_WIDTH, h: STAGE_HEIGHT, dpr: 1 };
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const syncViewport = (): void => {
      const w = Math.max(320, Math.round(el.clientWidth || window.innerWidth || STAGE_WIDTH));
      const h = Math.max(240, Math.round(el.clientHeight || window.innerHeight || STAGE_HEIGHT));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      viewportRef.current = { w, h, dpr };
      const c = camRef.current;
      const clamped = clampCameraTarget(c.targetX, c.targetY, c.targetZoom);
      c.targetX = clamped.x;
      c.targetY = clamped.y;
      c.targetZoom = clamped.zoom;
    };
    syncViewport();
    const ro = new ResizeObserver(syncViewport);
    ro.observe(el);
    window.addEventListener('resize', syncViewport);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncViewport);
    };
  }, [widgetMode]);

  // [外部复位视角请求] 来自 Ctrl+K 指令
  useEffect(() => {
    if (resetViewNonce <= 0) return;
    flyCameraTo(DEFAULT_CAM_X, DEFAULT_CAM_Y, DEFAULT_ZOOM);
  }, [resetViewNonce]);

  // [Ctrl+K 定位工位响应] 平滑飞镜聚焦目标员工工位
  useEffect(() => {
    if (!focusRequest) return;
    const deskMap = resolveAgentDeskMap(snapshot.agents);
    const place = deskMap.get(focusRequest.agentId);
    if (!place) return;
    const pt = gridToScreen(place.deskX, place.deskY);
    flyCameraTo(pt.x, pt.y, 1.34);
    focusPingRef.current = {
      agentId: focusRequest.agentId,
      untilMs: performance.now() + 2800,
    };
  }, [focusRequest, snapshot.agents]);

  useEffect(() => {
    let cancelled = false;
    async function loadAssets(): Promise<void> {
      const bust = Date.now();
      const [manifestResp, layersResp, cityWorld] = await Promise.all([
        fetch(resolveAssetUrl(`assets/kairo/kairo_atlas.json?v=${bust}`), { cache: 'no-store' }),
        fetch(resolveAssetUrl(`assets/kairo/overlays/layers_manifest.json?v=${bust}`), { cache: 'no-store' }).catch(
          () => null,
        ),
        loadCityWorldAssets(bust),
      ]);
      const manifest = (await manifestResp.json()) as KairoAtlasManifest;
      const layers: OfficeLayersManifest | null =
        layersResp && layersResp.ok ? ((await layersResp.json()) as OfficeLayersManifest) : null;

      const loadImage = (src: string): Promise<HTMLImageElement> =>
        new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error(`加载失败: ${src}`));
          im.src = src;
        });

      const [plate, singleFloorPlate, atlas] = await Promise.all([
        loadImage(resolveAssetUrl(`assets/kairo/${manifest.plate.file}?v=${bust}`)),
        loadImage(resolveAssetUrl(`assets/kairo/office_plate_single_floor.png?v=${bust}`)).catch(() => null),
        loadImage(resolveAssetUrl(`assets/kairo/${manifest.atlas.file}?v=${bust}`)),
      ]);

      const loadedOverlays: LoadedPartitionOverlay[] = [];
      if (layers) {
        const entries = Object.values(layers.overlays);
        const imgs = await Promise.all(
          entries.map((meta) => loadImage(resolveAssetUrl(`assets/kairo/overlays/${meta.file}?v=${bust}`))),
        );
        entries.forEach((meta, i) => {
          loadedOverlays.push({ meta, img: imgs[i] });
        });
      }

      if (!cancelled) {
        plateRef.current = plate;
        singleFloorPlateRef.current = singleFloorPlate;
        atlasImgRef.current = atlas;
        manifestRef.current = manifest;
        layersRef.current = layers;
        partitionOverlaysRef.current = loadedOverlays;
        cityWorldRef.current = cityWorld;
        if (!lightmapRef.current) {
          const lm = document.createElement('canvas');
          lm.width = STAGE_WIDTH;
          lm.height = STAGE_HEIGHT;
          lightmapRef.current = lm;
        }
        setAssetsReady(true);
      }
    }
    void loadAssets();
    return () => {
      cancelled = true;
    };
  }, []);

  const toStageCoords = (clientX: number, clientY: number): { sx: number; sy: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const vp = viewportRef.current;
    const cam = camRef.current;
    if (widgetMode) {
      const rawX = ((clientX - rect.left) / Math.max(1, rect.width)) * STAGE_WIDTH;
      const rawY = ((clientY - rect.top) / Math.max(1, rect.height)) * STAGE_HEIGHT;
      const sx = (rawX - STAGE_WIDTH / 2) / cam.zoom + cam.x;
      const sy = (rawY - STAGE_HEIGHT / 2) / cam.zoom + cam.y;
      return { sx, sy };
    }
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const effScale = cam.zoom * (vp.h / STAGE_HEIGHT);
    const sx = (localX - vp.w / 2) / effScale + cam.x;
    const sy = (localY - vp.h / 2) / effScale + cam.y;
    return { sx, sy };
  };

  const worldToClientCoords = (wx: number, wy: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const vp = viewportRef.current;
    const cam = camRef.current;
    if (widgetMode) {
      const rawX = (wx - cam.x) * cam.zoom + STAGE_WIDTH / 2;
      const rawY = (wy - cam.y) * cam.zoom + STAGE_HEIGHT / 2;
      return {
        x: rect.left + (rawX / STAGE_WIDTH) * rect.width,
        y: rect.top + (rawY / STAGE_HEIGHT) * rect.height,
      };
    }
    const effScale = cam.zoom * (vp.h / STAGE_HEIGHT);
    return {
      x: rect.left + (wx - cam.x) * effScale + vp.w / 2,
      y: rect.top + (wy - cam.y) * effScale + vp.h / 2,
    };
  };

  useEffect(() => {
    if (!assetsReady) return;
    let rafId = 0;
    let lastTs = performance.now();

    const drawSlice = (
      ctx: CanvasRenderingContext2D,
      sliceId: string,
      anchorScreenX: number,
      anchorScreenY: number,
      scale = 1.0,
      bounceY = 0,
      flipX = false,
      scaleYFactor = 1.0,
    ): { x: number; y: number; w: number; h: number } | null => {
      const manifest = manifestRef.current;
      const atlas = atlasImgRef.current;
      if (!manifest || !atlas) return null;
      const s = manifest.slices[sliceId] ?? manifest.slices[sliceId.replace(/_(work|slack|typing|backwalk)$/, '')];
      if (!s) return null;
      const ax = Math.round(anchorScreenX);
      const ay = Math.round(anchorScreenY);
      const dw = Math.round(s.w * scale);
      const dh = Math.round(s.h * scale * scaleYFactor);
      const dx = Math.round(ax - dw * s.anchorX);
      const dy = Math.round(ay - dh * s.anchorY + Math.round(bounceY));

      if (flipX) {
        ctx.save();
        ctx.translate(ax, 0);
        ctx.scale(-1, 1);
        const mirroredDx = Math.round(-dw * (1 - s.anchorX));
        ctx.drawImage(atlas, s.x, s.y, s.w, s.h, mirroredDx, dy, dw, dh);
        ctx.restore();
      } else {
        ctx.drawImage(atlas, s.x, s.y, s.w, s.h, dx, dy, dw, dh);
      }
      return { x: dx, y: dy, w: dw, h: dh };
    };

    const render = (now: number): void => {
      const dt = Math.min(80, now - lastTs);
      lastTs = now;

      const canvas = canvasRef.current;
      const plate = plateRef.current;
      if (!canvas || !plate) {
        rafId = window.requestAnimationFrame(render);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1) 同步真全屏动态画布缓冲分辨率（挂件态保持 1280×720 对齐透明穿透六边形）
      const vp = viewportRef.current;
      const targetBufW = widgetMode ? STAGE_WIDTH : Math.round(vp.w * vp.dpr);
      const targetBufH = widgetMode ? STAGE_HEIGHT : Math.round(vp.h * vp.dpr);
      if (canvas.width !== targetBufW || canvas.height !== targetBufH) {
        canvas.width = targetBufW;
        canvas.height = targetBufH;
      }

      // 2) 帧率无关指数阻尼摄像机推进（如丝绸般平滑拉高至全城全景 / 俯冲回 38F 办公室）
      const cam = camRef.current;
      const smooth = 1 - Math.exp(-dt * 0.013);
      cam.zoom += (cam.targetZoom - cam.zoom) * smooth;
      cam.x += (cam.targetX - cam.x) * smooth;
      cam.y += (cam.targetY - cam.y) * smooth;
      if (Math.abs(cam.targetZoom - cam.zoom) < 0.0006) cam.zoom = cam.targetZoom;
      if (Math.abs(cam.targetX - cam.x) < 0.15) cam.x = cam.targetX;
      if (Math.abs(cam.targetY - cam.y) < 0.15) cam.y = cam.targetY;

      const minZNow = computeMinZoom();
      const nextTier = deriveAltitudeTier(cam.zoom, minZNow);
      if (nextTier !== altitudeTierRef.current) {
        altitudeTierRef.current = nextTier;
        setAltitudeTier(nextTier);
      }

      // 取消旧版「拉远变灰」反向衰减：只要非挂件/非纯浮岛，城市全景始终 100% 饱满清晰！
      const targetCityAlpha = widgetMode || pureIslandMode ? 0 : 1.0;
      cityOpacityRef.current += (targetCityAlpha - cityOpacityRef.current) * 0.14;

      // 导出当前相机高度与中心元数据（便于自动化视觉巡检精确核验）
      canvas.dataset.cameraZoom = cam.zoom.toFixed(3);
      canvas.dataset.cameraTier = nextTier;

      // 推进双电梯与银渐层状态
      stepElevatorState(elevatorRef.current, dt);
      const catFrame = stepSilverCat(catStateRef.current, dt, now);

      const nowDate = new Date();
      const phase = resolveLightingPhase(lightingPref, nowDate);
      const isNight = phase === 'night';

      const drawW = widgetMode ? STAGE_WIDTH : vp.w;
      const drawH = widgetMode ? STAGE_HEIGHT : vp.h;
      const baseScale = widgetMode ? 1 : vp.h / STAGE_HEIGHT;
      const effScale = cam.zoom * baseScale;

      ctx.setTransform(widgetMode ? 1 : vp.dpr, 0, 0, widgetMode ? 1 : vp.dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      if (widgetMode) {
        ctx.clearRect(0, 0, drawW, drawH);
      } else {
        ctx.fillStyle = getStageBackdropColor(phase);
        ctx.fillRect(0, 0, drawW, drawH);
      }

      // ===== 统一世界坐标摄像机变换（城市全景、总部塔身、38F 室内 100% 同一坐标系、零打滑！）=====
      ctx.save();
      ctx.translate(drawW / 2, drawH / 2);
      ctx.scale(effScale, effScale);
      ctx.translate(-cam.x, -cam.y);

      // ===== Layer -1: 2:1 等距精修全景城市 + 60fps 真实路网车流/河面波光/航空红灯 =====
      if (!widgetMode) {
        drawWorldCityPanorama(ctx, cityWorldRef.current, phase, cam.zoom, cityOpacityRef.current, now);
      }

      // ===== Layer 0: 摩天楼 38F 整层全景幕墙透明底板（缩小挂件态切用纯当前层精修底板，隐藏下方楼层与楼梯间）=====
      const activePlate = widgetMode && singleFloorPlateRef.current ? singleFloorPlateRef.current : plate;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(activePlate, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);

      // 左剖面观光电梯井道：3D 等距轿厢夹在「底板后墙导轨」与「外层玻璃幕墙横档/混凝土柱前景罩」之间，立体纵深零穿帮！
      drawCutawayElevatorShaft(ctx, ELEVATOR_GEOMETRY, elevatorRef.current, now, false, widgetMode);
      const shaftFrameOverlay = partitionOverlaysRef.current.find((ov) => ov.meta.role === 'elevator_shaft_frame');
      if (shaftFrameOverlay) {
        if (widgetMode) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(351, 461);
          ctx.lineTo(414, 492);
          ctx.lineTo(414, 562.5);
          ctx.lineTo(351, 531.5);
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(
            shaftFrameOverlay.img,
            Math.round(shaftFrameOverlay.meta.x),
            Math.round(shaftFrameOverlay.meta.y),
          );
          ctx.restore();
        } else {
          ctx.drawImage(
            shaftFrameOverlay.img,
            Math.round(shaftFrameOverlay.meta.x),
            Math.round(shaftFrameOverlay.meta.y),
          );
        }
      }

      // ===== Layer 0.2: 总部摩天楼无缝下段塔身 + 一楼玻璃大堂 + 石材底座广场（沿 2:1 斜 V 挑檐无痕压合落地）=====
      if (!widgetMode && !pureIslandMode) {
        drawWorldLowerTower(ctx, cityWorldRef.current, phase);
      }

      // Layer 0.4: 地面织纹地毯
      for (const dec of OFFICE_DECOR_ITEMS) {
        if (dec.layer !== 'rug' || dec.gridX === undefined || dec.gridY === undefined) continue;
        const pt = gridToScreen(dec.gridX, dec.gridY);
        drawSlice(ctx, dec.spriteId, pt.x, pt.y, dec.scale);
      }

      const items: RenderItem[] = [];
      const nextHits: HitBox[] = [];
      const agentPosMap = new Map<string, { x: number; y: number }>();
      const nightLights: NightLightSource[] = [];
      const emissiveDraws: Array<(c: CanvasRenderingContext2D) => void> = [];
      const liveEntities: Array<{ gx: number; gy: number }> = [{ gx: catFrame.gx, gy: catFrame.gy }];
      const windows = layersRef.current?.windows ?? [];

      // Layer 0.45: 全景落地玻璃幕墙隐式点击热区（先压入背景层，绝不抢占前景工位与人物点击；点击幕墙即切换昼夜天色）
      for (const win of windows) {
        if (win.poly.length < 4) continue;
        const xs = win.poly.map((p) => p[0]);
        const ys = win.poly.map((p) => p[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (hoveredIdRef.current === win.id) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(win.poly[0][0], win.poly[0][1]);
          for (let i = 1; i < win.poly.length; i++) {
            ctx.lineTo(win.poly[i][0], win.poly[i][1]);
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(245, 183, 38, 0.14)';
          ctx.fill();
          ctx.strokeStyle = '#f5b726';
          ctx.lineWidth = 2.4;
          ctx.stroke();
          ctx.restore();
        }
        nextHits.push({
          kind: 'window',
          id: win.id,
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
          poly: win.poly,
        });
      }

      // Layer 0.5: 墙面可交互软装（白板复盘 / 公司木纹铭牌接入配置 / 奖杯架演进 / 海报墙项目规范 + 实时走针挂钟刷新）
      for (const dec of OFFICE_DECOR_ITEMS) {
        if (dec.layer !== 'wall' || dec.screenX === undefined || dec.screenY === undefined) continue;
        const wRect = drawSlice(ctx, dec.spriteId, dec.screenX, dec.screenY, dec.scale);
        if (!wRect) continue;

        if (dec.id === 'wall-retro-whiteboard') {
          const isWbHover = hoveredIdRef.current === 'facility-conf-table';
          const hasRetros = snapshot.retroLogs.length > 0;
          if (hasRetros || isWbHover) {
            const wbPulse = isWbHover ? 0.36 : 0.14 + 0.08 * Math.sin(now * 0.004);
            ctx.fillStyle = `rgba(56, 189, 248, ${wbPulse})`;
            ctx.fillRect(wRect.x + 6, wRect.y + 8, wRect.w - 12, wRect.h - 16);
          }
          nightLights.push({
            x: wRect.x + wRect.w / 2,
            y: wRect.y + wRect.h / 2,
            radius: 56,
            rgb: '125, 211, 252',
            strength: 0.28,
            cutoutAlpha: 0.72,
          });
          nextHits.push({
            kind: 'facility',
            id: 'facility-conf-table',
            targetTab: 'retros',
            x: wRect.x - 4,
            y: wRect.y - 4,
            w: wRect.w + 8,
            h: wRect.h + 8,
          });
          continue;
        }

        const wallSpec = WALL_INTERACTIVE_SPECS[dec.id];
        if (wallSpec) {
          const isWallHover = hoveredIdRef.current === wallSpec.hitId;
          if (isWallHover) {
            ctx.save();
            ctx.fillStyle = 'rgba(245, 183, 38, 0.22)';
            ctx.strokeStyle = '#f5b726';
            ctx.lineWidth = 2;
            ctx.fillRect(wRect.x - 3, wRect.y - 3, wRect.w + 6, wRect.h + 6);
            ctx.strokeRect(wRect.x - 3, wRect.y - 3, wRect.w + 6, wRect.h + 6);
            ctx.restore();
          }
          nextHits.push({
            kind: wallSpec.kind,
            id: wallSpec.hitId,
            targetTab: wallSpec.targetTab,
            x: wRect.x - 5,
            y: wRect.y - 5,
            w: wRect.w + 10,
            h: wRect.h + 10,
          });
        }
      }

      // 墙上实时走针挂钟（点击即强制同步最新公司快照，带金色波纹反馈）
      const isClockHover = hoveredIdRef.current === 'scene-wall-clock';
      if (isClockHover) {
        ctx.save();
        ctx.fillStyle = 'rgba(245, 183, 38, 0.28)';
        ctx.strokeStyle = '#f5b726';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(LIVE_WALL_CLOCK_POS.x, LIVE_WALL_CLOCK_POS.y, 16, 17, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      drawLivePixelWallClock(ctx, LIVE_WALL_CLOCK_POS.x, LIVE_WALL_CLOCK_POS.y, nowDate, isNight);
      if (now < clockChimeUntilRef.current) {
        const prog = 1 - (clockChimeUntilRef.current - now) / 680;
        ctx.save();
        ctx.strokeStyle = `rgba(245, 183, 38, ${(1 - prog).toFixed(2)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(
          LIVE_WALL_CLOCK_POS.x,
          LIVE_WALL_CLOCK_POS.y,
          13 + prog * 18,
          14 + prog * 19,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        ctx.restore();
      }
      nextHits.push({
        kind: 'clock',
        id: 'scene-wall-clock',
        x: LIVE_WALL_CLOCK_POS.x - 16,
        y: LIVE_WALL_CLOCK_POS.y - 17,
        w: 32,
        h: 34,
      });

      // 全景幕墙斜射晴日/晚霞阳光光束（缩小态严格裁切在 38F 单层轮廓内）
      drawWindowSunbeams(ctx, windows, phase, now, widgetMode);

      // 0) 注入全场景真 2.5D 前排隔断与建筑结构遮挡层（缩小挂件态跳过属于下方 37F 的楼梯护栏）
      for (const ov of partitionOverlaysRef.current) {
        if (ov.meta.role === 'elevator_shaft_frame') continue;
        if (widgetMode && ov.meta.id === 'stair_railing_front') continue;
        items.push({
          depth: ov.meta.depth,
          draw: (c) => {
            c.drawImage(ov.img, Math.round(ov.meta.x), Math.round(ov.meta.y));
          },
        });
      }

      // 0.5) 双部不锈钢电梯大厅门 + 斜向门头实时楼层跳动灯 + 到层柔暖溢光（左右双梯各自独立响应与精准门锁）
      {
        const elev = elevatorRef.current;
        items.push({
          depth: ELEVATOR_GEOMETRY.depth,
          draw: (c) => {
            const eHits = drawElevatorLobbyDoors(c, ELEVATOR_GEOMETRY, elev, hoveredIdRef.current);
            // 左门 + 左观光井道 -> 1 号左梯；右门 -> 2 号右梯
            nextHits.push(
              { kind: 'elevator', id: 'elevator-left', ...eHits.leftDoor },
              {
                kind: 'elevator',
                id: 'elevator-left',
                x: ELEVATOR_GEOMETRY.leftShaftX - 4,
                y: ELEVATOR_GEOMETRY.leftShaftTopY,
                w: ELEVATOR_GEOMETRY.leftShaftW + 8,
                h: 175,
              },
              { kind: 'elevator', id: 'elevator-right', ...eHits.rightDoor },
            );
            // 导出实时电梯楼层/阶段/开门进度，便于自动化验收严格断言“未到 38F 绝不开门”
            canvas.dataset.elevatorLeft = `${elev.left.phase}:${elev.left.carFloor.toFixed(2)}:${elev.left.doorOpenProgress.toFixed(2)}`;
            canvas.dataset.elevatorRight = `${elev.right.phase}:${elev.right.carFloor.toFixed(2)}:${elev.right.doorOpenProgress.toFixed(2)}`;

            if (elev.left.doorOpenProgress > 0.1 || elev.left.dingGlow > 0.1) {
              nightLights.push({
                x: ELEVATOR_GEOMETRY.doorLeftX,
                y: ELEVATOR_GEOMETRY.doorLeftY - 18,
                radius: 64,
                rgb: '253, 224, 71',
                strength: 0.34 * Math.max(elev.left.doorOpenProgress, elev.left.dingGlow),
                cutoutAlpha: 0.75 * Math.max(elev.left.doorOpenProgress, elev.left.dingGlow),
              });
            }
            if (elev.right.doorOpenProgress > 0.1 || elev.right.dingGlow > 0.1) {
              nightLights.push({
                x: ELEVATOR_GEOMETRY.doorRightX,
                y: ELEVATOR_GEOMETRY.doorRightY - 18,
                radius: 64,
                rgb: '253, 224, 71',
                strength: 0.34 * Math.max(elev.right.doorOpenProgress, elev.right.dingGlow),
                cutoutAlpha: 0.75 * Math.max(elev.right.doorOpenProgress, elev.right.dingGlow),
              });
            }
            // 左观光电梯轿厢在深夜模式发出流动的暖金玻璃光晕并自发光穿透夜幕（缩小态严格止于 38F 底沿！）
            const carLight = getLeftShaftCarLightAnchor(ELEVATOR_GEOMETRY, elev, widgetMode);
            if (carLight.visible > 0.05) {
              nightLights.push({
                x: carLight.x,
                y: carLight.y,
                radius: 54,
                rgb: '255, 214, 130',
                strength: 0.34 * carLight.visible,
                cutoutAlpha: 0.76 * carLight.visible,
              });
              emissiveDraws.push((nc) => {
                nc.save();
                nc.beginPath();
                nc.moveTo(352, 462);
                nc.lineTo(412, 492);
                nc.lineTo(412, widgetMode ? 561 : 653);
                nc.lineTo(352, widgetMode ? 531 : 623);
                nc.closePath();
                nc.clip();
                drawCutawayElevatorShaft(nc, ELEVATOR_GEOMETRY, elev, now, true, widgetMode);
                if (shaftFrameOverlay) {
                  nc.drawImage(
                    shaftFrameOverlay.img,
                    Math.round(shaftFrameOverlay.meta.x),
                    Math.round(shaftFrameOverlay.meta.y),
                  );
                }
                nc.restore();
              });
            }
          },
        });
      }

      // 1) 房间 1 · 老板全景角套间空置老板大班台（按本机物理显示器动态多屏 + 实时桌面缩略画 + 黄铜台灯 + 发光卷宗）
      {
        const bossPt = gridToScreen(BOSS_OFFICE_DESK.gridX, BOSS_OFFICE_DESK.gridY);
        const hoveredKey = hoveredIdRef.current;
        const isBossHover = hoveredKey === BOSS_OFFICE_DESK.id;
        const isAnyBossMonitorHover = Boolean(hoveredKey && hoveredKey.startsWith('display-'));
        const hasUrgent = snapshot.bossDecisions.hasUrgent;
        items.push({
          depth: BOSS_OFFICE_DESK.gridX + BOSS_OFFICE_DESK.gridY,
          draw: (c) => {
            if (isBossHover || isAnyBossMonitorHover) {
              drawIsoTileHighlight(
                c,
                BOSS_OFFICE_DESK.gridX,
                BOSS_OFFICE_DESK.gridY,
                0.76,
                'rgba(245, 183, 38, 0.42)',
                '#c98512',
              );
            } else if (hasUrgent) {
              const wave = (now * 0.0006) % 1;
              drawIsoTileHighlight(
                c,
                BOSS_OFFICE_DESK.gridX,
                BOSS_OFFICE_DESK.gridY,
                0.55 + wave * 0.3,
                `rgba(245, 183, 38, ${(1 - wave) * 0.14})`,
                `rgba(201, 133, 18, ${(1 - wave) * 0.55})`,
              );
            }

            drawGroundContactShadow(c, bossPt.x + 2, bossPt.y + 4, 40, 17, 1.05);
            const rect = drawSlice(c, BOSS_OFFICE_DESK.spriteId, bossPt.x, bossPt.y, BOSS_OFFICE_DESK.scale);
            if (!rect) return;

            const thumbMap = displayThumbnailsRef?.current ?? new Map<string, HTMLImageElement>();
            const monRects = drawBossDynamicMonitors(
              c,
              rect,
              hostTopology ?? null,
              thumbMap,
              isAnyBossMonitorHover ? hoveredKey : null,
              now,
              true,
            );
            drawBossDossier(c, rect.x + 14, rect.y + rect.h * 0.48, hasUrgent, now);

            // 导出老板桌各块动态屏幕与卷宗的精准舞台坐标（供自动化巡检验证）
            canvas.dataset.bossMonitors = JSON.stringify(
              monRects.map((m) => ({
                id: m.displayId,
                cx: Math.round(m.x + m.w / 2),
                cy: Math.round(m.y + m.h / 2),
                w: m.w,
                h: m.h,
              })),
            );
            canvas.dataset.bossDossier = `${Math.round(rect.x + 20)},${Math.round(rect.y + rect.h * 0.48 + 4)}`;

            const monLightX =
              monRects.length > 0
                ? monRects.reduce((acc, m) => acc + m.x + m.w / 2, 0) / monRects.length
                : rect.x + 38;
            const monLightY =
              monRects.length > 0
                ? monRects.reduce((acc, m) => acc + m.y + m.h / 2, 0) / monRects.length
                : rect.y + 20;

            nightLights.push(
              {
                x: rect.x + rect.w * 0.78,
                y: rect.y + 18,
                radius: 92,
                rgb: '255, 206, 98',
                strength: 0.48,
                cutoutAlpha: 0.96,
              },
              {
                x: monLightX,
                y: monLightY,
                radius: 58,
                rgb: '96, 185, 255',
                strength: 0.3,
                cutoutAlpha: 0.86,
              },
            );
            emissiveDraws.push((nc) => {
              drawBossDynamicMonitors(
                nc,
                rect,
                hostTopology ?? null,
                thumbMap,
                isAnyBossMonitorHover ? hoveredKey : null,
                now,
                false,
              );
              if (hasUrgent) {
                drawBossDossier(nc, rect.x + 14, rect.y + rect.h * 0.48, true, now);
              }
            });

            // 分区点击热区：先压入大班台/卷宗（→ 老板待决策台），后压入每块动态屏幕（优先命中 → 实时桌面镜像）
            nextHits.push({
              kind: 'facility',
              id: BOSS_OFFICE_DESK.id,
              targetTab: 'boss',
              x: rect.x - 6,
              y: rect.y - 6,
              w: rect.w + 12,
              h: rect.h + 12,
            });
            for (const mr of monRects) {
              nextHits.push({
                kind: 'boss_monitor',
                id: mr.displayId,
                x: mr.x - 2,
                y: mr.y - 2,
                w: mr.w + 4,
                h: mr.h + 4,
              });
            }
          },
        });
      }

      // 2) 6 大空间功能设施（书架、玻璃会议复盘桌、公告栏、3 机柜独立玻璃机房、浓缩咖啡茶水吧）
      COMPANY_FACILITIES.forEach((fac: FacilityHotspot, fIdx: number) => {
        const pt = gridToScreen(fac.gridX, fac.gridY);
        const isHover = hoveredIdRef.current === fac.id;
        const isServerRack = fac.id.startsWith('facility-server');
        items.push({
          depth: fac.gridX + fac.gridY,
          draw: (c) => {
            if (isHover) {
              drawIsoTileHighlight(c, fac.gridX, fac.gridY, 0.62, 'rgba(245, 183, 38, 0.38)', '#c98512');
            }
            const rx = fac.id === 'facility-conf-table' ? 42 : fac.id === 'facility-coffee' ? 32 : isServerRack ? 18 : 26;
            const ry = fac.id === 'facility-conf-table' ? 19 : fac.id === 'facility-coffee' ? 14 : isServerRack ? 9 : 12;
            drawGroundContactShadow(c, pt.x, pt.y + 4, rx, ry, 1.1);

            const rect = drawSlice(c, fac.spriteId, pt.x, pt.y, fac.scale);
            if (!rect) return;

            if (isServerRack) {
              const paintLeds = (targetCtx: CanvasRenderingContext2D): void => {
                const speed = snapshot.summary.activeSessions5m > 0 ? 180 : 340;
                const step = Math.floor(now / speed + fIdx) % 4;
                const palette = ['#38e58d', '#38bdf8', '#fbbf24', '#a78bfa'];
                for (let row = 0; row < 4; row++) {
                  for (let col = 0; col < 3; col++) {
                    const lit = (step + row + col) % 3 !== 0;
                    targetCtx.fillStyle = lit ? palette[(row + col + step) % palette.length] : '#1e293b';
                    targetCtx.fillRect(Math.round(rect.x + 6.5 + col * 3.8), Math.round(rect.y + 15 + row * 6.2), 2, 2);
                  }
                }
              };
              paintLeds(c);
              emissiveDraws.push(paintLeds);
              if (fIdx % 2 === 1) {
                nightLights.push({
                  x: rect.x + rect.w * 0.5,
                  y: rect.y + 34,
                  radius: 56,
                  rgb: '56, 189, 248',
                  strength: 0.34,
                  cutoutAlpha: 0.78,
                });
              }
            }

            if (fac.id === 'facility-coffee') {
              const brewing = now < coffeeBrewUntilRef.current;
              const puffs = brewing ? 6 : 3;
              for (let s = 0; s < puffs; s++) {
                const spd = brewing ? 0.0028 : 0.0015;
                const ph = (now * spd + s / puffs) % 1;
                const sx = Math.round(rect.x + 20 + (s % 3) * 6 + Math.sin(ph * 7 + s) * 3);
                const sy = Math.round(rect.y + 14 - ph * (brewing ? 28 : 16));
                c.fillStyle = brewing
                  ? `rgba(255, 243, 196, ${(1 - ph) * 0.95})`
                  : `rgba(255, 255, 255, ${(1 - ph) * 0.85})`;
                c.fillRect(sx, sy, brewing ? 4 : 3, brewing ? 4 : 3);
              }
              nightLights.push({
                x: rect.x + 28,
                y: rect.y + 24,
                radius: 40,
                rgb: '251, 191, 36',
                strength: brewing ? 0.36 : 0.24,
                cutoutAlpha: 0.62,
              });
            }

            nextHits.push({
              kind: fac.id === 'facility-coffee' ? 'coffee_brew' : 'facility',
              id: fac.id,
              targetTab: fac.targetTab,
              x: rect.x - 4,
              y: rect.y - 4,
              w: rect.w + 8,
              h: rect.h + 8,
            });
          },
        });
      });

      // 3) 地面立体软装（老板真皮沙发、休闲双人沙发茶几、饮水机、绿植与立灯）
      for (const dec of OFFICE_DECOR_ITEMS) {
        if (dec.layer !== 'floor' || dec.gridX === undefined || dec.gridY === undefined) continue;
        const dPt = gridToScreen(dec.gridX, dec.gridY);
        items.push({
          depth: dec.gridX + dec.gridY,
          draw: (c) => {
            drawGroundContactShadow(c, dPt.x, dPt.y + 4, dec.shadowRx ?? 14, dec.shadowRy ?? 7, 1.05);
            const r = drawSlice(c, dec.spriteId, dPt.x, dPt.y, dec.scale);
            if (dec.id === 'floor-lounge-lamp' && r) {
              nightLights.push({
                x: r.x + r.w * 0.36,
                y: r.y + 16,
                radius: 68,
                rgb: '255, 212, 128',
                strength: 0.38,
                cutoutAlpha: 0.82,
              });
            }
          },
        });
      }

      // 4) 常驻/自定义员工工位 + 12 态动态等距电脑屏幕（工作/设计/引擎/复盘/打游戏/刷视频/屏保/黑屏/报错）+ 四向行走
      const hasSpawns = snapshot.spawnLinks.length > 0;
      const deskMap = resolveAgentDeskMap(snapshot.agents);
      const screenCategoryCounts: Record<string, number> = {};
      const statusBeacons: DeskStatusBeaconItem[] = [];
      const agentActiveModelMap = new Map<string, string>();
      for (const sess of snapshot.liveSessions) {
        if (!sess.mappedAgentId || !sess.model) continue;
        if (!agentActiveModelMap.has(sess.mappedAgentId)) {
          agentActiveModelMap.set(sess.mappedAgentId, sess.model);
        }
      }

      snapshot.agents.forEach((emp: AgentEmployee, idx: number) => {
        const place = deskMap.get(emp.id);
        if (!place) return;
        const safeSprite = resolveSafeSpriteId(emp.id, emp.spriteId);
        const empModel = agentActiveModelMap.get(emp.id) ?? null;

        const deskPt = gridToScreen(place.deskX, place.deskY);
        agentPosMap.set(emp.id, deskPt);
        const isSelected = popupOpen && selectedAgentId === emp.id;
        const isHover = hoveredIdRef.current === emp.id;
        const baseMood: EmployeeMood = deriveBaseMood(emp.id, emp.workState, emp.evidenceAt, hasSpawns);

        // 先计算在座时的屏幕语义，再决定是否落座干活 / 偷偷坐着打游戏 / 离席溜达（离席时屏幕自动黑屏或弹跳屏保）
        const presentScreenMeta = deriveDeskScreenMeta({
          agent: emp,
          baseMood,
          isAwayFromDesk: false,
          propKind: place.propKind,
        });
        const isSeatedWork = baseMood === 'working' || baseMood === 'dispatching' || baseMood === 'reviewing';
        const isSeatedSneak = !isSeatedWork && presentScreenMeta.sitsAtDeskToWatch;
        const isSeatedAtDesk = isSeatedWork || isSeatedSneak;

        const standHomeGx = place.deskX + place.standOffsetX;
        const standHomeGy = place.deskY + place.standOffsetY;

        let charGx = isSeatedAtDesk ? place.deskX + place.seatOffsetX : standHomeGx;
        let charGy = isSeatedAtDesk ? place.deskY + place.seatOffsetY : standHomeGy;
        let liveMood: EmployeeMood = baseMood;
        let isWalking = false;
        let walkingAway = false;
        let walkVelX = 1;
        let walkVelY = 0;
        let facingLeft = isSeatedAtDesk ? place.seatFlipX : place.propKind === 'gamedev';
        let isAwayFromDesk = false;

        const roomWaypoints = LOUNGE_WAYPOINTS.filter((w) => w.room === place.room);
        const canRoam =
          !isSeatedAtDesk &&
          roomWaypoints.length > 0 &&
          (baseMood === 'coffee' || baseMood === 'reading' || (baseMood === 'slacking' && idx % 3 === 0));

        if (canRoam) {
          let r = roamMapRef.current.get(emp.id);
          if (!r) {
            r = {
              phase: idx % 2 === 0 ? 'to_lounge' : 'desk',
              progress: idx % 2 === 0 ? 0.35 : 0,
              waitMs: 2500 + (idx % 3) * 1500,
              targetIdx: idx % roomWaypoints.length,
              facingLeft: false,
              walkingAway: false,
              velX: 1,
              velY: 0,
            };
            roamMapRef.current.set(emp.id, r);
          }
          const wp = roomWaypoints[r.targetIdx % roomWaypoints.length];

          const applyWalkSegment = (fromGx: number, fromGy: number, toGx: number, toGy: number, prog: number): void => {
            const segStart = gridToScreen(fromGx, fromGy);
            const segEnd = gridToScreen(toGx, toGy);
            charGx = fromGx + (toGx - fromGx) * prog;
            charGy = fromGy + (toGy - fromGy) * prog;
            const vx = segEnd.x - segStart.x;
            const vy = segEnd.y - segStart.y;
            const len = Math.max(1, Math.hypot(vx, vy));
            r!.velX = vx / len;
            r!.velY = vy / len;
            r!.walkingAway = vy < -2;
            r!.facingLeft = r!.walkingAway ? vx > 0 : vx < 0;
          };

          if (r.phase === 'desk') {
            r.waitMs -= dt;
            if (r.waitMs <= 0) {
              r.phase = 'to_lounge';
              r.progress = 0;
            }
          } else if (r.phase === 'to_lounge') {
            isWalking = true;
            isAwayFromDesk = true;
            r.progress += dt / 3400;
            if (r.progress >= 1) {
              r.progress = 1;
              r.phase = 'at_lounge';
              r.waitMs = 4600;
            }
            applyWalkSegment(standHomeGx, standHomeGy, wp.gx, wp.gy, r.progress);
            facingLeft = r.facingLeft;
            walkingAway = r.walkingAway;
            walkVelX = r.velX;
            walkVelY = r.velY;
          } else if (r.phase === 'at_lounge') {
            isAwayFromDesk = true;
            r.waitMs -= dt;
            charGx = wp.gx;
            charGy = wp.gy;
            liveMood = wp.mood;
            facingLeft = r.walkingAway ? !r.facingLeft : r.facingLeft;
            if (r.waitMs <= 0) {
              r.phase = 'to_desk';
              r.progress = 0;
            }
          } else if (r.phase === 'to_desk') {
            isWalking = true;
            isAwayFromDesk = true;
            r.progress += dt / 3400;
            if (r.progress >= 1) {
              r.progress = 1;
              r.phase = 'desk';
              r.waitMs = 3800 + (idx % 3) * 1400;
              r.targetIdx = (r.targetIdx + 1) % roomWaypoints.length;
            }
            applyWalkSegment(wp.gx, wp.gy, standHomeGx, standHomeGy, r.progress);
            facingLeft = r.facingLeft;
            walkingAway = r.walkingAway;
            walkVelX = r.velX;
            walkVelY = r.velY;
          }
        }

        const screenMeta: DeskScreenMeta = isAwayFromDesk
          ? deriveDeskScreenMeta({
              agent: emp,
              baseMood,
              isAwayFromDesk: true,
              propKind: place.propKind,
            })
          : presentScreenMeta;
        screenCategoryCounts[screenMeta.style] = (screenCategoryCounts[screenMeta.style] ?? 0) + 1;

        let deskSlice = 'prop_desk_idle';
        if (place.propKind === 'gamedev') {
          deskSlice = 'prop_game_station';
        } else if (screenMeta.style !== 'off_black' && screenMeta.style !== 'screensaver') {
          deskSlice = 'prop_desk_active';
        }

        items.push({
          depth: place.deskX + place.deskY,
          draw: (c) => {
            if (isSelected || isHover) {
              drawIsoTileHighlight(
                c,
                place.deskX,
                place.deskY,
                0.6,
                isSelected ? 'rgba(245, 183, 38, 0.42)' : 'rgba(36, 120, 229, 0.24)',
                isSelected ? '#c98512' : '#2478e5',
              );
            } else {
              const beaconRing = getDeskBeaconFloorColors(
                emp.workState,
                emp.activeEngine,
                now,
                idx,
                empModel,
                `${emp.name} ${emp.bubbleText}`,
              );
              if (beaconRing) {
                drawIsoTileHighlight(
                  c,
                  place.deskX,
                  place.deskY,
                  beaconRing.scale,
                  beaconRing.fill,
                  beaconRing.stroke,
                );
              }
            }

            const ping = focusPingRef.current;
            if (ping && ping.agentId === emp.id && now < ping.untilMs) {
              const wave = (now * 0.0022) % 1;
              drawIsoTileHighlight(
                c,
                place.deskX,
                place.deskY,
                0.48 + wave * 0.56,
                `rgba(245, 183, 38, ${(1 - wave) * 0.26})`,
                `rgba(201, 133, 18, ${(1 - wave) * 0.95})`,
              );
            }

            drawGroundContactShadow(c, deskPt.x, deskPt.y + 4, 28, 13, 0.95);
            const dRect = drawSlice(c, deskSlice, deskPt.x, deskPt.y, place.deskScale);
            if (!dRect) return;

            // 严格贴合等距玻璃内框绘制 12 态动态电脑屏幕（代码/派单/画布/游戏引擎/复盘文档/3款复古游戏/视频弹幕/屏保/黑屏/蓝屏告警）
            drawIsometricDeskScreen(c, dRect, place.propKind, screenMeta, emp.activeEngine, now, idx);

            const lightAnchor = getMonitorLightAnchor(dRect, place.propKind);
            if (screenMeta.emitsLight) {
              nightLights.push({
                x: lightAnchor.x,
                y: lightAnchor.y + 2,
                radius: screenMeta.category === 'work' || screenMeta.category === 'alert' ? 66 : 52,
                rgb: screenMeta.lightRgb,
                strength: screenMeta.lightStrength,
                cutoutAlpha: screenMeta.cutoutAlpha,
              });
              // 深夜模式下让亮屏像素画面穿透夜幕，黑屏工位保持真实熄屏仅露微弱休眠指示灯
              emissiveDraws.push((nc) => {
                drawIsometricDeskScreen(nc, dRect, place.propKind, screenMeta, emp.activeEngine, now, idx);
              });
            } else {
              // 纯黑息屏也在深夜重绘一次以露出微弱琥珀色呼吸待机灯
              emissiveDraws.push((nc) => {
                drawIsometricDeskScreen(nc, dRect, place.propKind, screenMeta, emp.activeEngine, now, idx);
              });
            }

            if (baseMood === 'reviewing') {
              const pagePhase = (now * 0.0016 + idx * 0.4) % 1;
              if (pagePhase < 0.65) {
                const px = Math.round(deskPt.x + 6 + pagePhase * 5);
                const py = Math.round(dRect.y + dRect.h * 0.4 - Math.sin(pagePhase * Math.PI) * 9);
                c.fillStyle = '#3b2618';
                c.fillRect(px - 1, py - 1, 6, 4);
                c.fillStyle = '#fff9eb';
                c.fillRect(px, py, 4, 2);
              }
            }

            nextHits.push({
              kind: 'agent',
              id: emp.id,
              x: dRect.x - 4,
              y: dRect.y - 8,
              w: dRect.w + 8,
              h: dRect.h + 12,
              screenMeta,
            });
          },
        });

        // 上报实时位置用于全屋 5 扇门体自动感应开合
        if (!isSeatedAtDesk) {
          liveEntities.push({ gx: charGx, gy: charGy });
        }

        const charPt = gridToScreen(charGx, charGy);

        let activeSpriteId = safeSprite;
        let bounce = 0;
        let scaleYFactor = 1.0;

        if (isWalking) {
          const stepFrame = Math.floor(now / 170 + idx) % 2;
          if (walkingAway) {
            activeSpriteId = `${safeSprite}_backwalk`;
            bounce = stepFrame === 0 ? -4 : 0;
            scaleYFactor = stepFrame === 0 ? 1.03 : 0.96;
          } else {
            activeSpriteId = stepFrame === 0 ? safeSprite : `${safeSprite}_work`;
            bounce = stepFrame === 0 ? -4 : 0;
            scaleYFactor = stepFrame === 0 ? 1.03 : 0.97;
          }
        } else if (liveMood === 'working' || liveMood === 'dispatching') {
          activeSpriteId = `${safeSprite}_typing`;
          const tap = Math.floor(now / 170 + idx) % 2;
          bounce = tap === 0 ? -2 : 0;
          scaleYFactor = tap === 0 ? 1.02 : 0.98;
        } else if (isSeatedSneak) {
          // 摸鱼打游戏/刷视频时偷偷伏案操作，节奏带点雀跃
          activeSpriteId = `${safeSprite}_typing`;
          const playTap = Math.floor(now / 220 + idx) % 3;
          bounce = playTap === 0 ? -2 : playTap === 2 ? -1 : 0;
          scaleYFactor = playTap === 0 ? 1.02 : 0.99;
        } else if (liveMood === 'reviewing') {
          activeSpriteId = `${safeSprite}_typing`;
          const rev = Math.floor(now / 650 + idx) % 2;
          bounce = rev === 0 ? 0 : -1;
        } else if (liveMood === 'coffee') {
          const sipStep = Math.floor(now / 780 + idx) % 4;
          activeSpriteId = sipStep === 3 ? safeSprite : `${safeSprite}_slack`;
          bounce = sipStep % 2 === 0 ? -1 : 0;
          scaleYFactor = sipStep === 1 ? 0.97 : 1.0;
        } else if (liveMood === 'slacking') {
          const cycle = Math.floor(now / 840 + idx) % 8;
          if (cycle === 6) {
            activeSpriteId = safeSprite;
            facingLeft = true;
            bounce = -2;
          } else if (cycle === 7) {
            activeSpriteId = safeSprite;
            facingLeft = false;
            bounce = -1;
          } else {
            activeSpriteId = `${safeSprite}_slack`;
            const nod = cycle % 2 === 0;
            bounce = nod ? 2 : 0;
            scaleYFactor = nod ? 0.95 : 1.0;
          }
        } else if (liveMood === 'reading') {
          const readStep = Math.floor(now / 820 + idx) % 3;
          activeSpriteId = readStep === 0 ? `${safeSprite}_slack` : safeSprite;
          bounce = readStep === 1 ? -1 : 0;
        } else if (liveMood === 'alert') {
          const alertStep = Math.floor(now / 130) % 2;
          activeSpriteId = alertStep === 0 ? `${safeSprite}_work` : safeSprite;
          bounce = alertStep === 0 ? -5 : 0;
          facingLeft = alertStep === 1;
        }

        const charDepth = isSeatedAtDesk ? place.deskX + place.deskY + 0.14 : charGx + charGy + 0.08;

        items.push({
          depth: charDepth,
          draw: (c) => {
            if (!isSeatedAtDesk) {
              drawGroundContactShadow(c, charPt.x, charPt.y - 1, 11, 5, 1.0);
            }

            if (isWalking) {
              const dustPhase = (now * 0.004 + idx) % 1;
              c.fillStyle = `rgba(240, 224, 190, ${(1 - dustPhase) * 0.85})`;
              c.fillRect(
                Math.round(charPt.x - walkVelX * (7 + dustPhase * 10)),
                Math.round(charPt.y - 3 - walkVelY * (5 + dustPhase * 6) - dustPhase * 3),
                4,
                4,
              );
            }

            const drawScale = isSeatedAtDesk ? 0.74 : 0.73;
            const cRect = drawSlice(
              c,
              activeSpriteId,
              charPt.x,
              charPt.y,
              drawScale,
              bounce,
              facingLeft,
              scaleYFactor,
            );
            if (!cRect) return;

            if (!isWalking && (liveMood === 'working' || liveMood === 'dispatching')) {
              const kbDir = facingLeft ? 1 : -1;
              const p1 = (now * 0.0036 + idx * 0.37) % 1;
              const p2 = (now * 0.0036 + idx * 0.37 + 0.5) % 1;
              const sparkCol = emp.activeEngine === 'antigravity' ? '#7e4ce0' : '#2478e5';
              c.fillStyle = sparkCol;
              c.fillRect(Math.round(charPt.x + kbDir * (14 + p1 * 5)), Math.round(cRect.y + 18 - p1 * 14), 3, 3);
              c.fillStyle = '#f5b726';
              c.fillRect(Math.round(charPt.x + kbDir * (10 + p2 * 6)), Math.round(cRect.y + 22 - p2 * 14), 3, 3);

              const bulbCycle = (now * 0.00055 + idx * 0.43) % 1;
              if (bulbCycle > 0.74) {
                const a = Math.sin(((bulbCycle - 0.74) / 0.26) * Math.PI);
                drawPixelBulb(c, charPt.x + 6, cRect.y - 8 - (bulbCycle - 0.74) * 14, a);
              }
            } else if (!isWalking && isSeatedSneak && screenMeta.category === 'game') {
              // 偷偷打游戏的彩色像素小火花（绿/粉/金跳动，一眼区分于蓝色敲代码）
              const kbDir = facingLeft ? 1 : -1;
              const gp = (now * 0.0028 + idx * 0.29) % 1;
              c.fillStyle = gp < 0.5 ? '#4ade80' : '#f472b6';
              c.fillRect(Math.round(charPt.x + kbDir * (12 + gp * 5)), Math.round(cRect.y + 16 - gp * 12), 3, 3);
              c.fillStyle = '#facc15';
              c.fillRect(Math.round(charPt.x + kbDir * (8 + (1 - gp) * 5)), Math.round(cRect.y + 12 - gp * 8), 2, 2);
            } else if (!isWalking && liveMood === 'coffee') {
              for (let k = 0; k < 2; k++) {
                const cp = (now * 0.0017 + idx * 0.25 + k * 0.5) % 1;
                c.fillStyle = `rgba(255, 252, 240, ${(1 - cp) * 0.92})`;
                c.fillRect(
                  Math.round(charPt.x + (facingLeft ? -9 : 9) + Math.sin(cp * 6) * 2),
                  Math.round(cRect.y + 18 - cp * 14),
                  3,
                  3,
                );
              }
            } else if (!isWalking && liveMood === 'slacking' && activeSpriteId.endsWith('_slack')) {
              const z1 = (now * 0.00085 + idx * 0.31) % 1;
              const z2 = (z1 + 0.5) % 1;
              drawPixelZ(c, charPt.x + 8 + z1 * 9, cRect.y + 2 - z1 * 18, 1.8, (1 - z1) * 0.92);
              drawPixelZ(c, charPt.x + 12 + z2 * 7, cRect.y + 6 - z2 * 16, 1.4, (1 - z2) * 0.8);
            } else if (!isWalking && liveMood === 'alert') {
              drawPixelAlertMark(c, charPt.x + 9, cRect.y - 8 + bounce);
            }

            if (emp.workState === 'active' || emp.workState === 'alert') {
              statusBeacons.push({
                agentId: emp.id,
                agentName: emp.name,
                anchorX: charPt.x,
                anchorY: cRect.y - 2,
                workState: emp.workState,
                engine: emp.activeEngine,
                model: empModel,
                bubbleText: emp.bubbleText,
                evidenceNote: emp.evidenceNote,
                index: idx,
              });
            }

            nextHits.push({
              kind: 'agent',
              id: emp.id,
              x: cRect.x - 5,
              y: cRect.y - 5,
              w: cRect.w + 10,
              h: cRect.h + 10,
              screenMeta,
            });
          },
        });
      });

      canvas.dataset.lightingPhase = phase;
      canvas.dataset.pureIsland = pureIslandMode ? '1' : '0';
      canvas.dataset.singleFloor = widgetMode ? '1' : '0';
      canvas.dataset.screenSummary = JSON.stringify(screenCategoryCounts);

      // 5) 公司吉祥物 · 像素银渐层（四向巡游 + 蜷球打盹 + 点击撸猫冒粉爱心）
      {
        const catPt = gridToScreen(catFrame.gx, catFrame.gy);
        canvas.dataset.catPos = `${Math.round(catPt.x)},${Math.round(catPt.y)}`;
        items.push({
          depth: catFrame.gx + catFrame.gy + 0.06,
          draw: (c) => {
            drawGroundContactShadow(
              c,
              catPt.x,
              catPt.y - 1,
              catFrame.isSleeping ? 12 : 10,
              catFrame.isSleeping ? 5 : 4.2,
              0.92,
            );
            const catRect = drawSlice(
              c,
              catFrame.spriteId,
              catPt.x,
              catPt.y,
              0.92,
              catFrame.bounceY,
              catFrame.facingLeft,
              catFrame.scaleYFactor,
            );
            if (!catRect) return;

            if (catFrame.isSleeping) {
              const cz = (now * 0.0008) % 1;
              drawPixelZ(c, catPt.x + 7 + cz * 7, catRect.y - 1 - cz * 13, 1.25, (1 - cz) * 0.88);
            }

            nextHits.push({
              kind: 'cat',
              id: 'mascot-silver-cat',
              x: catRect.x - 6,
              y: catRect.y - 6,
              w: catRect.w + 12,
              h: catRect.h + 12,
            });
          },
        });
      }

      // 6) 全屋独立门体（参与真实 depth = gx + gy 遮挡 + 自动感应经过开门；缩小挂件态跳过下层安全楼梯防火门）
      stepOfficeDoors(OFFICE_DOORS, doorsRef.current, liveEntities, dt, now);
      for (const doorSpec of OFFICE_DOORS) {
        if (widgetMode && doorSpec.id === 'door_stairwell_fire') continue;
        const st = doorsRef.current.get(doorSpec.id);
        if (!st) continue;
        const isDoorHover = hoveredIdRef.current === doorSpec.id;
        items.push({
          depth: doorSpec.depth,
          draw: (c) => {
            const dHit = drawInteractiveDoor(c, doorSpec, st, isDoorHover, now);
            nextHits.push({ kind: 'door', id: doorSpec.id, ...dHit });
          },
        });
      }

      // 执行深度排序绘制
      items.sort((a, b) => a.depth - b.depth);
      for (const item of items) {
        item.draw(ctx);
      }

      // Layer 2: 父子派单像素信号流
      const uniqueEdges = new Map<string, { from: string; to: string }>();
      for (const link of snapshot.spawnLinks.slice(0, 8)) {
        const key = `${link.fromAgentId}->${link.toAgentId}`;
        if (!uniqueEdges.has(key)) {
          uniqueEdges.set(key, { from: link.fromAgentId, to: link.toAgentId });
        }
      }
      let edgeIdx = 0;
      uniqueEdges.forEach((edge) => {
        const pFrom = agentPosMap.get(edge.from);
        const pTo = agentPosMap.get(edge.to);
        if (!pFrom || !pTo) return;
        ctx.save();
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = -(now * 0.028);
        ctx.strokeStyle = isNight ? 'rgba(96, 165, 250, 0.56)' : 'rgba(36, 120, 229, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        const midX = (pFrom.x + pTo.x) / 2;
        const midY = Math.min(pFrom.y, pTo.y) - 34;
        ctx.moveTo(Math.round(pFrom.x), Math.round(pFrom.y - 28));
        ctx.quadraticCurveTo(Math.round(midX), Math.round(midY), Math.round(pTo.x), Math.round(pTo.y - 28));
        ctx.stroke();

        const t = (now * 0.0006 + edgeIdx * 0.31) % 1;
        const inv = 1 - t;
        const px = inv * inv * pFrom.x + 2 * inv * t * midX + t * t * pTo.x;
        const py = inv * inv * (pFrom.y - 28) + 2 * inv * t * midY + t * t * (pTo.y - 28);
        ctx.setLineDash([]);
        ctx.fillStyle = '#f5b726';
        ctx.strokeStyle = '#3b2618';
        ctx.lineWidth = 1.4;
        ctx.fillRect(Math.round(px - 3.5), Math.round(py - 3.5), 7, 7);
        ctx.strokeRect(Math.round(px - 3.5), Math.round(py - 3.5), 7, 7);
        ctx.restore();
        edgeIdx += 1;
      });

      // Layer 3: 深夜高空加班光罩（精准裁切摩天楼轮廓；缩小挂件态严格裁切在 38F 单层内，不污染透明桌面！）
      if (isNight && lightmapRef.current) {
        drawNightAtmosphereOverlay(ctx, lightmapRef.current, nightLights, widgetMode);
        for (const paintEmissive of emissiveDraws) {
          paintEmissive(ctx);
        }
      }

      // Layer 3.5: 38F 活跃/阻塞工位高对比度 AI 品牌图标微标（绘制在夜幕之上，保证晴日/晚霞/深夜 0.3 秒扫屏清晰辨识）
      drawDeskStatusBeacons(ctx, statusBeacons, cam.zoom, now);
      canvas.dataset.statusBadges = JSON.stringify({
        active: statusBeacons.filter((b) => b.workState === 'active').map((b) => b.agentId),
        alert: statusBeacons.filter((b) => b.workState === 'alert').map((b) => b.agentId),
        brands: statusBeacons
          .filter((b) => b.workState === 'active')
          .map((b) => ({ agentId: b.agentId, brand: resolveBeaconBrandId(b) })),
      });

      // Layer 4: 银渐层撸猫小粉爱心
      if (catStateRef.current.hearts.length > 0) {
        drawCatPetHearts(ctx, catStateRef.current.hearts, now);
      }

      // Layer 5: 场景热点透视指引（仅在用户开启左上角「✦」且处于室内高度时浮出）
      if (showHotspotHints && !widgetMode && cam.zoom >= 0.56) {
        drawScenePeekPins(ctx, buildScenePeekPins(), now);
      }

      // Layer 5.5: 城市全景态 · 总部 38F 金色地标信标（摄像机拉高至全景高度时自动显现，点击一键俯冲回办公室！）
      if (!widgetMode && !pureIslandMode) {
        const beaconRect = drawPanoramaHqBeacon(
          ctx,
          snapshot.summary.companyName,
          snapshot.summary.activeSessions5m,
          cam.zoom,
          hoveredIdRef.current === 'hq-panorama-beacon',
          now,
        );
        if (beaconRect) {
          nextHits.push(
            {
              kind: 'hq_beacon',
              id: 'hq-panorama-beacon',
              x: beaconRect.x,
              y: beaconRect.y,
              w: beaconRect.w,
              h: beaconRect.h,
            },
            // 全景高度下点击整栋 HQ 塔楼主体同样触发丝滑俯冲回 38F 办公室
            {
              kind: 'hq_beacon',
              id: 'hq-panorama-beacon',
              x: 248,
              y: 65,
              w: 782,
              h: 1380,
            },
          );
        }
      }

      ctx.restore();

      // Layer 6 (屏幕高空空间): 500 米高空海拔流云 + 柔淡投地云影（仅在拉高至摩天楼/全城高度时渐现，1.28x 真实高度视差）
      if (!widgetMode && !pureIslandMode) {
        drawHighAltitudeClouds(ctx, drawW, drawH, cam.x, cam.y, cam.zoom, phase, cityOpacityRef.current, now);
      }

      hitBoxesRef.current = nextHits;
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    assetsReady,
    snapshot,
    selectedAgentId,
    popupOpen,
    lightingPref,
    pureIslandMode,
    showHotspotHints,
    widgetMode,
    hostTopology,
    displayThumbnailsRef,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    onImmediateDismissHover?.();
    if (widgetMode && onWidgetDragStart) {
      onWidgetDragStart();
      return;
    }
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origCamX: camRef.current.targetX,
      origCamY: camRef.current.targetY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略合成测试事件下无活动 pointerId 的异常
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        if (widgetMode) {
          dragRef.current.active = false;
          dragRef.current.moved = true;
          onWidgetDragStart?.();
          return;
        }
        dragRef.current.moved = true;
        onImmediateDismissHover?.();
        const vp = viewportRef.current;
        const effScale = camRef.current.zoom * (vp.h / STAGE_HEIGHT);
        const clamped = clampCameraTarget(
          dragRef.current.origCamX - dx / effScale,
          dragRef.current.origCamY - dy / effScale,
          camRef.current.targetZoom,
        );
        camRef.current.targetX = clamped.x;
        camRef.current.targetY = clamped.y;
      }
      return;
    }

    const pt = toStageCoords(e.clientX, e.clientY);
    if (!pt) return;
    const hits = hitBoxesRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (hitBoxContains(h, pt.sx, pt.sy)) {
        hoveredIdRef.current = widgetMode ? (h.kind === 'cat' ? h.id : null) : h.id;
        setIsPointerHover(widgetMode ? h.kind === 'cat' : true);
        // 全景总部信标、挂件态或猫咪/独立门体/电梯保持轻交互光标与微光，不弹冗长浮卡
        if (widgetMode || h.kind === 'hq_beacon' || h.kind === 'cat' || h.kind === 'door' || h.kind === 'elevator') {
          onHoverTargetChange?.(null);
          return;
        }
        if (canvas && onHoverTargetChange) {
          const boxCenterSx = h.kind === 'window' ? pt.sx : h.x + h.w / 2;
          const boxTopSy = h.kind === 'window' ? pt.sy : h.y;
          const anchor = worldToClientCoords(boxCenterSx, boxTopSy);
          if (!anchor) return;
          const targetKind: CanvasHoverTarget['kind'] =
            h.kind === 'agent'
              ? 'agent'
              : h.kind === 'boss_monitor'
                ? 'boss_monitor'
                : h.kind === 'window'
                  ? 'window'
                  : h.kind === 'clock'
                    ? 'clock'
                    : h.kind === 'plaque'
                      ? 'plaque'
                      : h.kind === 'decor_link'
                        ? 'decor_link'
                        : h.id === BOSS_OFFICE_DESK.id
                          ? 'boss'
                          : 'facility';
          onHoverTargetChange({
            kind: targetKind,
            id: h.id,
            targetTab: h.targetTab,
            anchorClientX: anchor.x,
            anchorClientY: anchor.y,
            screenMeta: h.screenMeta,
          });
        }
        return;
      }
    }
    hoveredIdRef.current = null;
    setIsPointerHover(false);
    onHoverTargetChange?.(null);
  };

  const handlePointerLeave = (): void => {
    hoveredIdRef.current = null;
    setIsPointerHover(false);
    onHoverTargetChange?.(null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) return;

    onImmediateDismissHover?.();
    const pt = toStageCoords(e.clientX, e.clientY);
    if (!pt) return;
    const hits = hitBoxesRef.current;

    // 0) 全景鸟瞰高度下点击总部金色地标或塔楼 -> 丝滑俯冲飞镜直降回 38F 办公室！
    const beaconHit = hits.find((h) => h.kind === 'hq_beacon' && hitBoxContains(h, pt.sx, pt.sy));
    if (beaconHit) {
      applyCameraPreset('office');
      return;
    }

    // 1) 优先响应撸猫（挂件态与完整态均支持）
    const catHit = hits.find((h) => h.kind === 'cat' && hitBoxContains(h, pt.sx, pt.sy));
    if (catHit) {
      const catPt = gridToScreen(catStateRef.current.gx, catStateRef.current.gy);
      triggerSilverCatPet(catStateRef.current, catPt.x, catPt.y, performance.now());
      return;
    }
    if (widgetMode) return;

    // 2) 全屋门体开关与双电梯呼叫
    const doorHit = hits.find((h) => h.kind === 'door' && hitBoxContains(h, pt.sx, pt.sy));
    if (doorHit) {
      toggleDoorManual(doorsRef.current, doorHit.id, performance.now());
      return;
    }

    const elevHit = hits.find((h) => h.kind === 'elevator' && hitBoxContains(h, pt.sx, pt.sy));
    if (elevHit) {
      triggerElevatorInteract(elevatorRef.current, elevHit.id === 'elevator-right' ? 'right' : 'left');
      return;
    }

    // 3) 从前景到背景依次命中：老板动态屏幕 / 员工 / 咖啡吧(萃取+技能屋) / 机房多引擎 / 书架 / 会议室 / 公告栏 / 铭牌 / 挂钟刷新 / 幕墙昼夜
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (!hitBoxContains(h, pt.sx, pt.sy)) continue;
      if (h.kind === 'boss_monitor') {
        onOpenBossDesktop?.(h.id);
        return;
      }
      if (h.kind === 'agent') {
        onSelectAgent(h.id);
        return;
      }
      if (h.kind === 'coffee_brew') {
        coffeeBrewUntilRef.current = performance.now() + 2800;
        if (h.targetTab) onOpenFacility(h.targetTab);
        return;
      }
      if (h.kind === 'clock') {
        clockChimeUntilRef.current = performance.now() + 680;
        onRefresh?.();
        return;
      }
      if (h.kind === 'window') {
        cycleLighting();
        return;
      }
      if (h.targetTab) {
        onOpenFacility(h.targetTab);
        return;
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const pt = toStageCoords(e.clientX, e.clientY);
    if (widgetMode) {
      if (pt && hitBoxesRef.current.some((h) => h.kind === 'cat' && hitBoxContains(h, pt.sx, pt.sy))) {
        return;
      }
      onWidgetDoubleClick?.();
      return;
    }
    // 全景态双击空白或大楼一键飞回 38F，室内态双击空白复位标准 38F 视角
    if (pt && hitBoxesRef.current.some((h) => h.kind !== 'hq_beacon' && hitBoxContains(h, pt.sx, pt.sy))) {
      return;
    }
    flyCameraTo(DEFAULT_CAM_X, DEFAULT_CAM_Y, DEFAULT_ZOOM);
    onResetViewToast?.();
  };

  // [原生非被动光标锚定丝滑滚轮缩放] 往下滚平滑拉高摄像机直至鸟瞰完整城市全景，往上滚平滑俯冲聚焦工位
  const dismissHoverRef = useRef(onImmediateDismissHover);
  dismissHoverRef.current = onImmediateDismissHover;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || widgetMode) return;
    const onNativeWheel = (e: WheelEvent): void => {
      e.preventDefault();
      dismissHoverRef.current?.();

      const cam = camRef.current;
      const vp = viewportRef.current;
      const rect = canvas.getBoundingClientRect();
      const baseScale = vp.h / STAGE_HEIGHT;
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      // 连续乘法缩放步进，兼容高精度触控板与普通鼠标滚轮
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const minZ = computeMinZoom();
      const nextZoom = Math.max(minZ, Math.min(MAX_ZOOM, cam.targetZoom * factor));

      // 光标世界锚点保持不动，拉高时额外柔顺向城市与塔楼中心引导，彻底呈现「拉高摄像机俯瞰全城」镜头感
      const oldEff = cam.targetZoom * baseScale;
      const newEff = nextZoom * baseScale;
      const anchorWorldX = (localX - vp.w / 2) / oldEff + cam.targetX;
      const anchorWorldY = (localY - vp.h / 2) / oldEff + cam.targetY;
      let nextX = anchorWorldX - (localX - vp.w / 2) / newEff;
      let nextY = anchorWorldY - (localY - vp.h / 2) / newEff;

      // 拉远（向上拉高摄像机）时，自然将镜头视线重心顺滑带向总部大楼与城市中央广场中心
      if (e.deltaY > 0 && cityWorldRef.current?.manifest.cityPanorama.ready && !pureIslandRef.current) {
        const cMeta = cityWorldRef.current.manifest.cityPanorama;
        const cityCx = cMeta.worldX + cMeta.worldW * 0.5;
        const cityCy = cMeta.worldY + cMeta.worldH * 0.5;
        const pull = 0.22;
        nextX += (cityCx - nextX) * pull;
        nextY += (cityCy - nextY) * pull;
      }

      const clamped = clampCameraTarget(nextX, nextY, nextZoom);
      cam.targetX = clamped.x;
      cam.targetY = clamped.y;
      cam.targetZoom = clamped.zoom;
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, [widgetMode]);

  const resolvedPhase = resolveLightingPhase(lightingPref);

  const altitudeButtons: ReadonlyArray<{ id: CameraAltitudeTier; label: string; title: string }> = [
    { id: 'panorama', label: '城市全景', title: '拉高摄像机至 500m 云端鸟瞰整座城市全景' },
    { id: 'district', label: '大楼街区', title: '俯瞰总部摩天楼全貌与中央广场周边街区' },
    { id: 'office', label: '38F 室内', title: '俯冲回到 38F 办公室标准视角' },
    { id: 'closeup', label: '工位特写', title: '拉近观察员工动态电脑屏与老板实时桌面' },
  ];

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden transition-colors duration-300"
      style={{ backgroundColor: widgetMode ? 'transparent' : getStageBackdropColor(resolvedPhase) }}
    >
      {!assetsReady && !widgetMode && (
        <div className="kairo-panel px-5 py-3 text-sm font-bold text-kairo-ink">
          正在加载 38F 摩天楼与 2:1 全景像素城市…
        </div>
      )}

      <canvas
        ref={canvasRef}
        width={STAGE_WIDTH}
        height={STAGE_HEIGHT}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className={`pixel-canvas block ${
          widgetMode ? 'max-h-full max-w-full' : 'h-full w-full'
        } ${isPointerHover ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
        aria-label="OPC 项目全屏 2.5D 摩天楼与全景像素城市舞台"
      />

      {/* 右下极简摄像机高度切换胶囊（壁纸态与挂件态隐藏，确保 100% 纯净壁纸观感） */}
      {!widgetMode && !wallpaperMode && (
        <div className="kairo-panel absolute right-3 bottom-3 z-20 flex items-center gap-1 px-1.5 py-1 text-[10.5px] font-bold">
          {altitudeButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              data-camera-preset={btn.id}
              onClick={() => applyCameraPreset(btn.id)}
              title={btn.title}
              className={`kairo-btn !px-2 !py-0.5 !text-[10px] ${
                altitudeTier === btn.id ? 'kairo-btn-active' : ''
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      )}

      {/* 仅在用户主动开启「✦ 场景热点」且非壁纸态时在底部居中展示极简手势提示条 */}
      {showHotspotHints && !widgetMode && !wallpaperMode && (
        <div className="kairo-panel pointer-events-none absolute bottom-12 left-1/2 z-20 -translate-x-1/2 px-3 py-1 text-[10.5px] font-bold text-kairo-ink">
          滚轮拉高看城市全景 · 拖拽漫游全城 · F 设为 Windows 壁纸 · Shift+1 切为我们的桌面 · 点全景楼标一键俯冲回 38F
        </div>
      )}
    </div>
  );
}
