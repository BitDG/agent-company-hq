"""[方案 A 精修资产构建管线 v3]
1. 绿幕精抠并沿 2:1 斜 V 形混凝土挑檐零平切缝、零空缺接驳 hq_tower_lower.png (+ night 发光版) 至 office_plate.png；
2. 精修 2560×1440 晴日 / 晚霞 / 深夜灯火三态全景城市 WebP（屋顶太阳能板防误亮 + 路灯光池精准对位）；
3. 导出 city_manifest.json 与日/夜全景合成校验图，保证屋顶上方天际线充裕、底部广场完美居中。
"""

from __future__ import annotations

import hashlib
import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets_raw"
OUT_DIR = ROOT / "public" / "assets" / "kairo"
VERIFY_DIR = ROOT / "verify"

OFFICE_PLATE = OUT_DIR / "office_plate.png"
TOWER_RAW = RAW_DIR / "hq_tower_lower_raw.jpg"
TOWER_DAY_OUT = OUT_DIR / "hq_tower_lower.png"
TOWER_NIGHT_OUT = OUT_DIR / "hq_tower_lower_night.png"

CITY_DAY_RAW = RAW_DIR / "city_panorama_day_raw.jpg"
CITY_DAY_OUT = OUT_DIR / "city_panorama_day.webp"
CITY_SUNSET_OUT = OUT_DIR / "city_panorama_sunset.webp"
CITY_NIGHT_OUT = OUT_DIR / "city_panorama_night.webp"
CITY_META_OUT = OUT_DIR / "city_manifest.json"


def _is_chroma_green(r: int, g: int, b: int) -> bool:
    green_dom = g - max(r, b)
    return (g > 145 and green_dom > 48) or (g > 185 and r < 125 and b < 125)


def _cell_hash(cx: int, cy: int, salt: int = 0) -> float:
    h = hashlib.md5(f"{cx}:{cy}:{salt}".encode("ascii")).digest()
    return int.from_bytes(h[:4], "little") / 0xFFFFFFFF


def chroma_key_outer_green(im_rgb: Image.Image) -> Image.Image:
    """[2-pass 外围泛洪绿幕精抠 + 3-pass 边缘去绿溢色] 保护入口盆栽绿叶不被误抠。"""
    rgba = im_rgb.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    outer = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def push(x: int, y: int) -> None:
        idx = y * w + x
        if outer[idx]:
            return
        r, g, b, _ = px[x, y]
        if _is_chroma_green(r, g, b):
            outer[idx] = 1
            q.append((x, y))

    for x in range(w):
        push(x, 0)
        push(x, h - 1)
    for y in range(h):
        push(0, y)
        push(w - 1, y)

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                push(nx, ny)

    for y in range(h):
        row = y * w
        for x in range(w):
            if outer[row + x]:
                px[x, y] = (0, 0, 0, 0)

    for _ in range(3):
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                touches_bg = (
                    px[x - 1, y][3] < 60
                    or px[x + 1, y][3] < 60
                    or px[x, y - 1][3] < 60
                    or px[x, y + 1][3] < 60
                )
                if not touches_bg:
                    continue
                green_dom = g - max(r, b)
                if green_dom > 32 and g > 125:
                    px[x, y] = (0, 0, 0, 0)
                elif green_dom > 6:
                    neutral = max(r, b)
                    px[x, y] = (r, neutral, b, a)

    return rgba


def make_tower_night_variant(day_rgba: Image.Image) -> Image.Image:
    """生成总部下段塔身深夜自发光版：压暗混凝土与石材广场，点亮 ~34% 幕墙办公窗并保留大堂温暖灯光。"""
    w, h = day_rgba.size
    out = day_rgba.copy()
    px = out.load()
    lit_palette = [
        (255, 224, 126),
        (255, 198, 104),
        (124, 212, 255),
        (255, 238, 182),
    ]

    for y in range(h):
        # 玻璃大堂位于垂直 62%..84% 区间（84% 以下为石材广场，严禁亮噪点）
        in_lobby = int(h * 0.60) < y < int(h * 0.86)
        in_podium = y >= int(h * 0.82)
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 10:
                continue
            sat = max(r, g, b) - min(r, g, b)
            # 保护一楼玻璃大堂内暖金室内光（有明确暖色饱和度，避免误伤灰石板）
            if in_lobby and (r - b) >= 18 and sat >= 20 and r > 125:
                px[x, y] = (min(255, int(r * 1.08 + 8)), min(255, int(g * 1.02 + 3)), int(b * 0.84), a)
                continue
            # 仅在上段蓝绿玻璃幕墙区间点亮办公窗，按严格 2:1 等距斜楼层网格对齐窗格（零正交马赛克锯齿！）
            is_glass = (not in_lobby) and (not in_podium) and (b > r + 14) and (g > r + 6) and (72 < (r + g + b) // 3 < 195)
            if is_glass:
                iso_floor_y = int((y + abs(x - 638) * 0.5) // 46)
                cell_x = x // 24
                if _cell_hash(cell_x, iso_floor_y, 77) < 0.34:
                    c = lit_palette[int(_cell_hash(cell_x, iso_floor_y, 99) * len(lit_palette)) % len(lit_palette)]
                    lum = ((r + g + b) / 3.0) / 142.0
                    k = max(0.56, min(1.04, lum))
                    px[x, y] = (min(255, int(c[0] * k)), min(255, int(c[1] * k)), min(255, int(c[2] * k)), a)
                    continue
            # 混凝土、暗玻璃与石材底座压入深邃暖夜靛蓝
            px[x, y] = (int(r * 0.34), int(g * 0.40), min(255, int(b * 0.56 + 10)), a)

    return out


def build_lower_tower() -> dict[str, object]:
    """裁剪并按 2:1 斜 V 形挑檐零空缺接驳至 office_plate.png：
    - 精简 1 层重复中间幕墙，整体塔高更挺拔协调且为 38F 屋顶上方留足城市天际线；
    - V 形混凝土挑檐顶尖精准对齐 (640, 718)，左右两翼覆盖在 37F 挑檐线下，电梯/楼梯切口 (x=360..540) 完整透出并在底沿以建筑混凝土地梁自然收口。
    """
    raw = Image.open(TOWER_RAW).convert("RGB")
    keyed = chroma_key_outer_green(raw)

    # 裁掉顶部平屋顶盖并精简 1 层重复幕墙（保留 4.5 层完整幕墙 + 2 层玻璃大堂 + 石材底座广场）
    crop_top = 418
    cropped = keyed.crop((0, crop_top, keyed.width, keyed.height))
    scale = 782.0 / 529.0
    new_w = int(round(cropped.width * scale))
    new_h = int(round(cropped.height * scale))
    scaled = cropped.resize((new_w, new_h), Image.Resampling.LANCZOS)

    tower_world_x = int(round(639.0 - 431.5 * scale))
    # 让 cropped 中的主 V 形混凝土挑檐顶尖落在 worldY = 716（刚好覆盖 office_plate y=719 平切线，零蓝三角空缺！）
    # 在原图 y_src=576 为中段主挑檐前角 => cropped y_c=158 => scaled y_s=233 => worldY = 716 - 233 = 483
    # 实测微调至 466 使挑檐梁正好严密压住 (640, 716) 与 (1030, 521) 的 37F 挑檐！
    tower_world_y = 466

    sp = scaled.load()
    v_apex_x = 640
    v_apex_y = 714  # 严密贴合 office_plate 37F 挑檐线 (640,712) -> (1030,517)

    # [2:1 斜向建筑楼板收口] 彻底取代旧版 y=714 2D 水平硬切线与水平灰横条！
    # 在电梯井道与楼梯间剖面区 (x=356..540) 采用与整栋摩天楼左立面 100% 平行的 2:1 斜线：
    # (356, 632) -> (540, 724)，完整保留 38F 电梯双门、观光井道两层及完整楼梯平台与 EXIT 标志。
    def cutaway_slope_y(wx_val: int) -> float:
        return 774.0 - (640.0 - wx_val) * 0.5

    for y in range(scaled.height):
        wy = tower_world_y + y
        for x in range(scaled.width):
            wx = tower_world_x + x
            v_line_y = v_apex_y - abs(wx - v_apex_x) * 0.5
            if 354 <= wx <= 540:
                cut_y = cutaway_slope_y(wx)
            else:
                cut_y = v_line_y

            if wy < cut_y - 3:
                sp[x, y] = (0, 0, 0, 0)
            elif wy < cut_y:
                r, g, b, a = sp[x, y]
                frac = max(0.0, (wy - (cut_y - 3)) / 3.0)
                sp[x, y] = (r, g, b, int(a * frac))

    # 沿 2:1 斜向剖面底沿 (354, 631) -> (540, 724) 与右立柱 (540, 664..724) 绘制与原楼一致的混凝土挑檐封边
    sdraw = ImageDraw.Draw(scaled, "RGBA")
    p0_x, p0_y = 354 - tower_world_x, int(round(cutaway_slope_y(354))) - tower_world_y
    p1_x, p1_y = 540 - tower_world_x, int(round(cutaway_slope_y(540))) - tower_world_y
    p_top_r_y = int(round(v_apex_y - abs(540 - v_apex_x) * 0.5)) - tower_world_y
    # 斜向混凝土地梁封边（外暗棕描边 + 暖灰混凝土面 + 下暗阴影，100% 符合 2:1 建筑透视）
    sdraw.line([(p0_x, p0_y - 1), (p1_x, p1_y - 1)], fill=(64, 52, 44, 240), width=2)
    sdraw.line([(p0_x, p0_y + 2), (p1_x, p1_y + 2)], fill=(176, 184, 192, 255), width=4)
    sdraw.line([(p0_x, p0_y + 5), (p1_x, p1_y + 5)], fill=(96, 106, 118, 245), width=2)
    sdraw.line([(p0_x, p0_y + 7), (p1_x, p1_y + 7)], fill=(54, 44, 38, 230), width=1)
    # 右侧垂直混凝土接缝立柱收口（从 37F 斜梁顺接到剖面斜梁）
    sdraw.line([(p1_x, p_top_r_y), (p1_x, p1_y + 5)], fill=(166, 174, 184, 245), width=3)
    sdraw.line([(p1_x - 2, p_top_r_y), (p1_x - 2, p1_y + 5)], fill=(68, 56, 48, 225), width=1)

    scaled.save(TOWER_DAY_OUT)
    night_tower = make_tower_night_variant(scaled)
    night_tower.save(TOWER_NIGHT_OUT)

    max_opaque_y = 0
    for y in range(scaled.height - 1, -1, -1):
        if any(sp[x, y][3] > 80 for x in range(0, scaled.width, 2)):
            max_opaque_y = y
            break
    plaza_bottom_world_y = tower_world_y + max_opaque_y
    plaza_center_world_y = plaza_bottom_world_y - int(round(146 * scale))

    # 生成晴日接缝校验图
    plate = Image.open(OFFICE_PLATE).convert("RGBA")
    canvas_h = max(plaza_bottom_world_y + 40, 1580)
    preview = Image.new("RGBA", (1280, canvas_h), (217, 236, 255, 255))
    preview.alpha_composite(plate, (0, 0))
    preview.alpha_composite(scaled, (tower_world_x, tower_world_y))
    VERIFY_DIR.mkdir(parents=True, exist_ok=True)
    preview.convert("RGB").save(VERIFY_DIR / "debug_tower_join.png")

    return {
        "file": TOWER_DAY_OUT.name,
        "nightFile": TOWER_NIGHT_OUT.name,
        "width": scaled.width,
        "height": scaled.height,
        "worldX": tower_world_x,
        "worldY": tower_world_y,
        "drawOverPlate": True,
        "plazaCenterWorldX": 639,
        "plazaCenterWorldY": plaza_center_world_y,
        "plazaBottomWorldY": plaza_bottom_world_y,
    }


def _in_upper_right_river(nx: float, ny: float) -> bool:
    return (nx > 0.54 and ny < 0.42 and (nx - 0.54) * 0.9 + (0.42 - ny) > 0.16)


def _in_lower_left_park(nx: float, ny: float) -> bool:
    return 0.03 < nx < 0.40 and 0.58 < ny < 0.98


def _in_solar_roof_exclusion(nx: float, ny: float) -> bool:
    """排除屋顶蓝色太阳能板区域，避免深夜被误当玻璃窗点亮。"""
    solar_boxes = [
        (0.08, 0.00, 0.17, 0.08),
        (0.08, 0.12, 0.19, 0.24),
        (0.35, 0.08, 0.44, 0.17),
        (0.81, 0.28, 0.90, 0.37),
        (0.73, 0.72, 0.82, 0.81),
        (0.84, 0.65, 0.93, 0.75),
        (0.55, 0.88, 0.64, 0.98),
    ]
    return any(x0 <= nx <= x1 and y0 <= ny <= y1 for x0, y0, x1, y1 in solar_boxes)


def grade_sunset_city(day_img: Image.Image) -> Image.Image:
    """派生 100% 像素对齐的暖金晚霞城市底图 + 初亮黄昏窗灯。"""
    w, h = day_img.size
    rgb = day_img.convert("RGB")
    r_ch, g_ch, b_ch = rgb.split()
    r_ch = r_ch.point(lambda v: min(255, int(v * 1.11 + 14)))
    g_ch = g_ch.point(lambda v: min(255, int(v * 0.95 + 4)))
    b_ch = b_ch.point(lambda v: max(0, int(v * 0.77 - 4)))
    warm = Image.merge("RGB", (r_ch, g_ch, b_ch))
    warm = ImageEnhance.Contrast(warm).enhance(1.05)
    warm = ImageEnhance.Color(warm).enhance(1.10)

    dpx = day_img.load()
    wpx = warm.load()
    for y in range(h):
        ny = y / h
        cy = y // 12
        for x in range(w):
            nx = x / w
            if _in_upper_right_river(nx, ny) or _in_lower_left_park(nx, ny) or _in_solar_roof_exclusion(nx, ny):
                continue
            r, g, b = dpx[x, y]
            if b > r + 15 and g > r + 5 and 85 < (r + g + b) // 3 < 205:
                cx = x // 9
                if _cell_hash(cx, cy, 31) < 0.14:
                    wr, wg, wb = wpx[x, y]
                    wpx[x, y] = (
                        min(255, int(wr * 0.48 + 255 * 0.52)),
                        min(255, int(wg * 0.48 + 216 * 0.52)),
                        min(255, int(wb * 0.48 + 122 * 0.52)),
                    )
    return warm


def grade_night_city(day_img: Image.Image) -> Image.Image:
    """基于晴日全景城市真实窗格像素生成 100% 像素对齐的深夜灯火城市底图（精准防太阳能板误亮）。"""
    w, h = day_img.size
    dpx = day_img.load()
    out = Image.new("RGB", (w, h))
    opx = out.load()

    lit_palette = [
        (255, 224, 118),
        (255, 192, 92),
        (114, 214, 255),
        (255, 240, 185),
        (255, 156, 118),
    ]

    glow_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gpx = glow_layer.load()

    for y in range(h):
        ny = y / h
        cy = y // 11
        for x in range(w):
            nx = x / w
            r, g, b = dpx[x, y]
            avg = (r + g + b) // 3

            in_river = _in_upper_right_river(nx, ny)
            in_park = _in_lower_left_park(nx, ny)
            in_solar = _in_solar_roof_exclusion(nx, ny)

            if (in_river or in_park) and b > r + 18 and g > r + 8:
                opx[x, y] = (int(r * 0.16), int(g * 0.30), min(255, int(b * 0.52 + 12)))
                continue

            is_blue_glass = (
                (not in_river)
                and (not in_park)
                and (not in_solar)
                and (b > r + 14)
                and (g > r + 4)
                and (82 < avg < 208)
            )
            is_shop_warm = (not in_park) and (not in_solar) and (r > 192 and g > 146 and b < 118)

            if is_blue_glass:
                cx = x // 8
                if _cell_hash(cx, cy, 17) < 0.36:
                    c = lit_palette[int(_cell_hash(cx, cy, 53) * len(lit_palette)) % len(lit_palette)]
                    k = max(0.60, min(1.04, avg / 148.0))
                    lr, lg, lb = min(255, int(c[0] * k)), min(255, int(c[1] * k)), min(255, int(c[2] * k))
                    opx[x, y] = (lr, lg, lb)
                    gpx[x, y] = (lr, lg, lb, 66)
                    continue
                opx[x, y] = (int(r * 0.18), int(g * 0.25), min(255, int(b * 0.44 + 8)))
                continue

            if is_shop_warm and _cell_hash(x // 12, y // 12, 83) < 0.42:
                opx[x, y] = (min(255, int(r * 0.94)), min(255, int(g * 0.78)), int(b * 0.50))
                gpx[x, y] = (255, 198, 108, 60)
                continue

            opx[x, y] = (int(r * 0.27), int(g * 0.33), min(255, int(b * 0.50 + 10)))

    soft_glow = glow_layer.filter(ImageFilter.GaussianBlur(radius=4))
    night_rgba = Image.alpha_composite(out.convert("RGBA"), soft_glow)

    # 精准路灯暖光池（对齐广场四周路灯、公园灯柱与两座跨河大桥桥面）
    lamp_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ldraw = ImageDraw.Draw(lamp_layer, "RGBA")
    lamp_norm_pts = [
        (0.40, 0.40), (0.60, 0.40), (0.37, 0.55), (0.63, 0.55),
        (0.50, 0.36), (0.50, 0.72), (0.28, 0.52), (0.72, 0.52),
        (0.18, 0.74), (0.26, 0.80), (0.14, 0.86), (0.33, 0.82),
        (0.73, 0.11), (0.87, 0.22), (0.45, 0.28), (0.56, 0.28),
    ]
    for nx, ny in lamp_norm_pts:
        lx, ly = int(nx * w), int(ny * h)
        rad = int(w * 0.024)
        ldraw.ellipse([lx - rad, ly - rad // 2, lx + rad, ly + rad // 2], fill=(255, 206, 112, 82))
    lamp_layer = lamp_layer.filter(ImageFilter.GaussianBlur(radius=14))
    night_rgba = Image.alpha_composite(night_rgba, lamp_layer)

    return ImageEnhance.Contrast(night_rgba.convert("RGB")).enhance(1.06)


def build_city_panoramas(tower_meta: dict[str, object]) -> dict[str, object]:
    if not CITY_DAY_RAW.is_file():
        return {"ready": False}

    day_raw = Image.open(CITY_DAY_RAW).convert("RGB")
    target_w = 2560
    target_h = int(round(target_w * day_raw.height / max(1, day_raw.width)))
    day_img = day_raw.resize((target_w, target_h), Image.Resampling.LANCZOS)
    day_img = ImageEnhance.Sharpness(day_img).enhance(1.08)
    day_img.save(CITY_DAY_OUT, format="WEBP", quality=88, method=5)

    sunset_img = grade_sunset_city(day_img)
    sunset_img.save(CITY_SUNSET_OUT, format="WEBP", quality=86, method=5)

    night_img = grade_night_city(day_img)
    night_img.save(CITY_NIGHT_OUT, format="WEBP", quality=86, method=5)

    # 城市世界宽 4800 (高 2700)，让 38F 屋顶上方保留 ~220 世界单位的高楼天际线，整体全景气势恢宏且广场居中
    city_world_w = 4800
    city_world_h = int(round(city_world_w * target_h / target_w))
    plaza_norm_x = 0.500
    plaza_norm_y = 0.548

    city_world_x = int(round(int(tower_meta["plazaCenterWorldX"]) - city_world_w * plaza_norm_x))
    city_world_y = int(round(int(tower_meta["plazaCenterWorldY"]) - city_world_h * plaza_norm_y))

    plate = Image.open(OFFICE_PLATE).convert("RGBA")
    tower_day = Image.open(TOWER_DAY_OUT).convert("RGBA")
    tower_night = Image.open(TOWER_NIGHT_OUT).convert("RGBA")

    def render_full_preview(city_im: Image.Image, tower_im: Image.Image, out_name: str, dim_plate: bool) -> None:
        pv_scale = 1440.0 / city_world_w
        pv_w = 1440
        pv_h = int(round(city_world_h * pv_scale))
        base = city_im.resize((pv_w, pv_h), Image.Resampling.LANCZOS).convert("RGBA")

        px_x = int(round((0 - city_world_x) * pv_scale))
        px_y = int(round((0 - city_world_y) * pv_scale))
        p_w = int(round(plate.width * pv_scale))
        p_h = int(round(plate.height * pv_scale))
        pl_scaled = plate.resize((p_w, p_h), Image.Resampling.LANCZOS)
        if dim_plate:
            r, g, b, a = pl_scaled.split()
            pl_scaled = Image.merge(
                "RGBA",
                (
                    r.point(lambda v: int(v * 0.62)),
                    g.point(lambda v: int(v * 0.68)),
                    b.point(lambda v: min(255, int(v * 0.85 + 12))),
                    a,
                ),
            )

        tx = int(round((int(tower_meta["worldX"]) - city_world_x) * pv_scale))
        ty = int(round((int(tower_meta["worldY"]) - city_world_y) * pv_scale))
        tw = int(round(tower_im.width * pv_scale))
        th = int(round(tower_im.height * pv_scale))
        tw_scaled = tower_im.resize((tw, th), Image.Resampling.LANCZOS)

        base.alpha_composite(pl_scaled, (px_x, px_y))
        base.alpha_composite(tw_scaled, (tx, ty))
        base.convert("RGB").save(VERIFY_DIR / out_name)

    render_full_preview(day_img, tower_day, "debug_city_hq_day.png", dim_plate=False)
    render_full_preview(night_img, tower_night, "debug_city_hq_night.png", dim_plate=True)

    return {
        "ready": True,
        "dayFile": CITY_DAY_OUT.name,
        "sunsetFile": CITY_SUNSET_OUT.name,
        "nightFile": CITY_NIGHT_OUT.name,
        "pixelWidth": target_w,
        "pixelHeight": target_h,
        "worldX": city_world_x,
        "worldY": city_world_y,
        "worldW": city_world_w,
        "worldH": city_world_h,
        "plazaNormX": plaza_norm_x,
        "plazaNormY": plaza_norm_y,
    }


def main() -> None:
    tower_meta = build_lower_tower()
    city_meta = build_city_panoramas(tower_meta)
    manifest = {
        "version": "3.0",
        "towerLower": tower_meta,
        "cityPanorama": city_meta,
    }
    CITY_META_OUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Built city/tower manifest v3:", json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
