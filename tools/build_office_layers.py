"""
方案 C++ 摩天楼 6 房底板与全场景真 2.5D 前景遮挡分层构建脚本（严格 1280×720 像素 1:1 对齐）：
1. 基于 skyscraper_plate_empty_raw.png (1344×756 -> 1280×720)：
   - 外围纯绿幕泛洪去除 -> 100% 真 Alpha 透明；
   - 室内全景落地幕墙窗格与木隔断玻璃内残余绿幕 -> 替换为柔和 16% 透光反光玻璃色 rgba(172, 214, 244, 42)；
   - 2-pass 边界去绿溢色 + 局部木隔断残绿清理；
2. 在同一 1280×720 坐标系内提取 15 组像素级精准前景 Z-Order 遮挡切片（零错位、真实半透明玻璃）：
   - 老板全景套间前左 / 前右木框玻璃隔断（boss_front_left, boss_front_right）；
   - 会议复盘室前排 3 段米白玻璃隔断（conf_front_seg0..2，根治会议桌穿墙）；
   - 游戏研发室左拐角短玻璃墙（game_left_wing）+ 前排 4 段米白玻璃隔断（game_front_seg0..3）；
   - 独立玻璃机房前侧左 / 右固定落地玻璃门扇（server_glass_seg0, server_glass_seg2；中扇由动态玻璃门接管）；
   - 电梯核心筒顶部水泥后墙左右两段（elevator_rim_left, elevator_rim_right，根治角色/猫踩墙头）；
   - 左剖面玻璃电梯井道外框幕墙横梁与混凝土柱前景罩（elevator_shaft_frame，让轿厢真正在玻璃井道内部运行）；
   - 安全楼梯间前景扶手栏杆（stair_railing_front，根治防火门穿模盖住楼梯栏杆）；
3. 生成可视化分层校验图 verify/debug_skyscraper_layers.png。
"""

from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RAW_PLATE = ROOT / "assets_raw" / "skyscraper_plate_empty_raw.png"
OUT_PLATE = ROOT / "public" / "assets" / "kairo" / "office_plate.png"
OUT_SINGLE_FLOOR_PLATE = ROOT / "public" / "assets" / "kairo" / "office_plate_single_floor.png"
OVERLAY_DIR = ROOT / "public" / "assets" / "kairo" / "overlays"
VERIFY_DIR = ROOT / "verify"

TARGET_W = 1280
TARGET_H = 720

# 与 src/engine/officeLayout.ts 保持完全一致的等距深度换算基准
ORIGIN_Y = 248.0
STEP_Y = 24.875


def _depth_from_screen_y(screen_y: float) -> float:
    return round((screen_y - ORIGIN_Y) / STEP_Y, 2)


def _poly_mask(size: tuple[int, int], points: list[tuple[int, int]]) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    return mask


def _is_chroma_green(r: int, g: int, b: int) -> bool:
    green_dom = g - max(r, b)
    return (g > 155 and green_dom > 55) or (g > 195 and r < 110 and b < 110)


# [核心去绿幕 + 幕墙透光玻璃化] 外围全透明 + 室内幕墙窗格变 16% 透光蓝玻 + 2-pass 去绿溢色 + 老板木隔断玻璃残绿清理
def key_skyscraper_plate(plate_1280: Image.Image) -> Image.Image:
    rgba = plate_1280.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    # Pass 1: 从画布四边泛洪标记外围天空
    outer_bg = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def try_push(x: int, y: int) -> None:
        idx = y * w + x
        if outer_bg[idx]:
            return
        r, g, b, _ = px[x, y]
        if _is_chroma_green(r, g, b):
            outer_bg[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_push(x, 0)
        try_push(x, h - 1)
    for y in range(h):
        try_push(0, y)
        try_push(w - 1, y)

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                try_push(nx, ny)

    # Pass 2: 外围天空设 alpha=0；室内封闭纯绿幕墙窗格（仅 y < 445，保护楼梯间绿色 EXIT 标 y>590！）设为透光反光玻璃
    for y in range(h):
        row = y * w
        for x in range(w):
            if outer_bg[row + x]:
                px[x, y] = (0, 0, 0, 0)
            elif y < 445:
                r, g, b, _ = px[x, y]
                green_dom = g - max(r, b)
                if g >= 165 and green_dom >= 58:
                    px[x, y] = (172, 214, 244, 42)
                # 清理老板右木隔断最右玻璃窗格 (x=730..770, y=245..295) 内的偏绿残点
                elif 730 <= x <= 770 and 245 <= y <= 295 and g > 125 and green_dom >= 24:
                    px[x, y] = (176, 206, 224, 255)

    # Pass 3: 2-pass 邻域去绿溢色（仅清洗紧贴透明/半透明窗格的窗框暗绿边）
    for _ in range(2):
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a < 200:
                    continue
                touches_key = (
                    px[x - 1, y][3] < 80
                    or px[x + 1, y][3] < 80
                    or px[x, y - 1][3] < 80
                    or px[x, y + 1][3] < 80
                )
                if not touches_key:
                    continue
                green_dom = g - max(r, b)
                if green_dom > 45 and g > 130:
                    is_near_outer = (
                        outer_bg[y * w + x - 1]
                        or outer_bg[y * w + x + 1]
                        or outer_bg[(y - 1) * w + x]
                        or outer_bg[(y + 1) * w + x]
                    )
                    px[x, y] = (0, 0, 0, 0) if is_near_outer else (172, 214, 244, 42)
                elif green_dom > 10:
                    px[x, y] = (r, max(r, b), b, a)

    return rgba


# [提取全场景真 2.5D 前景隔断与结构遮挡层] 全部基于同一 1280×720 底板像素级提取，0 像素接缝
def extract_partition_overlays(keyed_plate: Image.Image) -> dict[str, dict[str, object]]:
    OVERLAY_DIR.mkdir(parents=True, exist_ok=True)
    for old in OVERLAY_DIR.glob("*.png"):
        old.unlink(missing_ok=True)

    w, h = keyed_plate.size
    px = keyed_plate.load()

    def extract_poly(
        name: str,
        poly: list[tuple[int, int]],
        glass_mode: str,
        depth: float,
        layer_role: str = "scene",
    ) -> dict[str, object]:
        mask = _poly_mask((w, h), poly)
        mpx = mask.load()
        xs = [p[0] for p in poly]
        ys = [p[1] for p in poly]
        x0, y0 = max(0, min(xs) - 1), max(0, min(ys) - 1)
        x1, y1 = min(w, max(xs) + 2), min(h, max(ys) + 2)
        out = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
        opx = out.load()

        for y in range(y0, y1):
            for x in range(x0, x1):
                if mpx[x, y] == 0:
                    continue
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                out_a = a
                if glass_mode == "wood_glass" and a > 120:
                    if b >= 152 and g >= 152 and r >= 138 and (r - b) < 28:
                        out_a = 104
                elif glass_mode == "game_glass" and a > 120:
                    if b >= 166 and g >= 168 and r < 224 and (b - r) >= 2:
                        out_a = 96
                elif glass_mode == "server_glass" and a > 120:
                    # 落地玻璃机房门：保留深灰金属边框全不透明，透亮浅蓝玻璃降为半透明以便清晰透视机柜 LED
                    lum = (r + g + b) / 3.0
                    if lum >= 152 and b >= 162 and (b - r) >= -4:
                        out_a = 74
                elif glass_mode == "shaft_glass_frame" and a > 120:
                    # 左剖面玻璃电梯井道前景罩：
                    # 1) 左右混凝土外墙柱 + 铝窗左右边框 (x <= 365 或 x >= 404) 保持完全不透明；
                    # 2) 两道 2:1 斜向玻璃幕墙铝合金横档保持完全不透明；
                    # 3) 中间玻璃窗格绝不把后墙黑色导轨带到前景，统一转为轻透 18% 高空反光玻璃膜！
                    if x <= 365 or x >= 404:
                        out_a = a
                    else:
                        bar1_y = 544.0 + (x - 362.0) * 0.5
                        bar2_y = 607.0 + (x - 362.0) * 0.5
                        bar3_y = 670.0 + (x - 362.0) * 0.5
                        on_mullion = (
                            abs(y - bar1_y) <= 4.5
                            or abs(y - bar2_y) <= 4.5
                            or abs(y - bar3_y) <= 4.5
                        )
                        if on_mullion:
                            out_a = 245
                        elif y < bar1_y - 4.5:
                            # 顶口无玻璃区域（38F 剖面敞口），完全透明让井道顶部轿厢与钢索清晰可见
                            out_a = 0
                        else:
                            # 玻璃窗格本身：柔和淡蓝反光膜（彻底滤掉后墙导轨像素）
                            r, g, b, out_a = 178, 212, 236, 46
                elif glass_mode == "rim_concrete" and a > 120:
                    # 电梯核心筒水泥顶墙前景罩：剔除边缘沾到的暖棕色木地板像素 (r - b > 30 且 r > 120)，只保留纯混凝土灰墙与黑描边
                    if (r - b) > 28 and r > 115:
                        out_a = 0
                elif glass_mode == "stair_railing" and a > 120:
                    # 仅保留安全楼梯前景平台与金属斜栏杆，彻底剔除背后防火门板与绿色 EXIT 标志
                    is_exit_green = (g - max(r, b)) > 20
                    if is_exit_green:
                        out_a = 0
                    elif x >= 496:
                        # 前景斜扶手上沿精确从 (490, 678) 往右上斜至 (534, 656)，严密剔除扶手上方门板
                        rail_top_y = 678.0 - (x - 490.0) * 0.5
                        if y < rail_top_y:
                            out_a = 0
                opx[x - x0, y - y0] = (r, g, b, out_a)

        file_name = f"{name}.png"
        out.save(OVERLAY_DIR / file_name)
        return {
            "id": name,
            "file": file_name,
            "x": x0,
            "y": y0,
            "w": x1 - x0,
            "h": y1 - y0,
            "depth": depth,
            "role": layer_role,
        }

    meta: dict[str, dict[str, object]] = {}

    # 1) 老板全景套间前左 / 前右木框半透明玻璃隔断
    meta["boss_front_left"] = extract_poly(
        "boss_front_left",
        [(507, 241), (515, 241), (597, 283), (597, 366), (590, 366), (507, 323)],
        glass_mode="wood_glass",
        depth=3.25,
    )
    meta["boss_front_right"] = extract_poly(
        "boss_front_right",
        [(634, 307), (766, 240), (774, 240), (774, 319), (642, 386), (634, 383)],
        glass_mode="wood_glass",
        depth=3.35,
    )

    # 2) 新增：会议复盘室前排 3 段米白玻璃隔断 (721,358->863,287 顶；721,434->863,363 底)
    # 根治会议长桌压穿隔断墙的问题，同时让前方游戏室员工不被反遮
    conf_splits = [721, 768, 816, 864]
    for idx in range(3):
        sx0, sx1 = conf_splits[idx], conf_splits[idx + 1]
        t0 = (sx0 - 721) / (864 - 721)
        t1 = (sx1 - 721) / (864 - 721)
        top_y0 = int(round(357 + t0 * (286 - 357)))
        top_y1 = int(round(357 + t1 * (286 - 357)))
        bot_y0 = int(round(435 + t0 * (363 - 435)))
        bot_y1 = int(round(435 + t1 * (363 - 435)))
        mid_bot_y = (bot_y0 + bot_y1) / 2.0
        seg_depth = round(_depth_from_screen_y(mid_bot_y) + 0.08, 2)
        seg_name = f"conf_front_seg{idx}"
        meta[seg_name] = extract_poly(
            seg_name,
            [(sx0, top_y0), (sx1, top_y1), (sx1, bot_y1), (sx0, bot_y0)],
            glass_mode="game_glass",
            depth=seg_depth,
        )

    # 3) 新增：游戏研发室左拐角短玻璃墙 (612,412->676,380 顶；612,486->681,447 底)
    # 游戏室推拉门滑开时藏于该墙之后，且经过外侧走廊的员工受真实遮挡
    meta["game_left_wing"] = extract_poly(
        "game_left_wing",
        [(612, 412), (676, 380), (681, 383), (681, 447), (620, 478), (612, 474)],
        glass_mode="game_glass",
        depth=8.60,
    )

    # 4) 重校准：游戏研发室前排 4 段半透明玻璃隔断 (612,412->796,504 顶；612,491->796,583 底)
    x_splits = [612, 658, 704, 750, 796]
    for idx in range(4):
        sx0, sx1 = x_splits[idx], x_splits[idx + 1]
        t0 = (sx0 - 612) / (796 - 612)
        t1 = (sx1 - 612) / (796 - 612)
        top_y0 = int(round(411 + t0 * (503 - 411)))
        top_y1 = int(round(411 + t1 * (503 - 411)))
        bot_y0 = int(round(492 + t0 * (584 - 492)))
        bot_y1 = int(round(492 + t1 * (584 - 492)))
        mid_bot_y = (bot_y0 + bot_y1) / 2.0
        seg_depth = round(_depth_from_screen_y(mid_bot_y) + 0.05, 2)
        seg_name = f"game_front_seg{idx}"
        meta[seg_name] = extract_poly(
            seg_name,
            [(sx0, top_y0), (sx1, top_y1), (sx1, bot_y1), (sx0, bot_y0)],
            glass_mode="game_glass",
            depth=seg_depth,
        )

    # 5) 重拆：独立玻璃机房前侧左 / 右固定落地玻璃门扇 (中扇 x=647..680 由动态玻璃推拉门接管，实现真推拉零重影！)
    meta["server_glass_seg0"] = extract_poly(
        "server_glass_seg0",
        [(612, 500), (647, 518), (647, 588), (612, 570)],
        glass_mode="server_glass",
        depth=13.32,
    )
    meta["server_glass_seg2"] = extract_poly(
        "server_glass_seg2",
        [(680, 534), (712, 550), (712, 621), (680, 604)],
        glass_mode="server_glass",
        depth=14.62,
    )

    # 6) 新增：电梯核心筒后侧混凝土顶墙（左/右两段），彻底杜绝主大厅员工与银渐层猫“踩在水泥墙头上”的穿模！
    meta["elevator_rim_left"] = extract_poly(
        "elevator_rim_left",
        [(350, 466), (466, 408), (466, 434), (414, 460), (350, 494)],
        glass_mode="rim_concrete",
        depth=9.35,
    )
    meta["elevator_rim_right"] = extract_poly(
        "elevator_rim_right",
        [(466, 408), (547, 448), (614, 482), (614, 498), (544, 464), (466, 426)],
        glass_mode="rim_concrete",
        depth=9.60,
    )

    # 7) 左剖面玻璃电梯井道外框玻璃幕墙与混凝土柱前景罩（底沿严密止于 2:1 斜混凝土收口线上沿，零越界！）
    meta["elevator_shaft_frame"] = extract_poly(
        "elevator_shaft_frame",
        [(352, 462), (412, 492), (412, 654), (352, 624)],
        glass_mode="shaft_glass_frame",
        depth=12.50,
        layer_role="elevator_shaft_frame",
    )

    # 8) 新增：安全楼梯间前景护栏扶手（depth=16.0 > 防火门 15.60，彻底杜绝防火门穿模盖住楼梯栏杆！）
    meta["stair_railing_front"] = extract_poly(
        "stair_railing_front",
        [(472, 640), (534, 636), (534, 704), (472, 704)],
        glass_mode="stair_railing",
        depth=16.00,
    )

    return meta


# [全景幕墙外窗玻璃区域多边形] 供晴日/晚霞斜射阳光光束与玻璃高光条裁切使用
def build_curtain_wall_windows() -> list[dict[str, object]]:
    return [
        {
            "id": "curtain_left_wall",
            "side": "left",
            "poly": [[236, 266], [634, 67], [634, 240], [236, 439]],
        },
        {
            "id": "curtain_top_right",
            "side": "right",
            "poly": [[644, 67], [803, 146], [803, 250], [644, 171]],
        },
    ]


# [38F 单层精修底板派生] 专供缩小挂件态使用：精准裁除 38F 楼板下方所有楼层、楼梯间与下延电梯井道，
# 并无缝补全电梯厅地砖与连续 17px 暖棕色等距楼板厚边，保持 1280×720 坐标系 0 像素偏移
def _single_floor_bottom_y(x: float) -> float:
    if x <= 640.0:
        return 675.5 - (640.0 - x) * (205.0 / 413.0)
    return 675.5 - (x - 640.0) * (205.0 / 412.0)


def build_single_floor_plate(keyed_plate: Image.Image) -> Image.Image:
    out = keyed_plate.convert("RGBA").copy()
    w, h = out.size
    src = keyed_plate.load()
    px = out.load()

    # 1) 修补 38F 电梯厅向下楼梯开口与扶手（严格限定在 x <= 531，完整保留右侧白墙 x=532..533 的暗棕竖描边）
    repair_mask = Image.new("L", (w, h), 0)
    rdraw = ImageDraw.Draw(repair_mask)
    rdraw.polygon(
        [
            (446, 579),
            (478, 561),
            (493, 544),
            (502, 546),
            (502, 566),
            (531, 580),
            (531, 610),
            (446, 595),
        ],
        fill=255,
    )
    rdraw.polygon(
        [
            (474, 564),
            (494, 543),
            (502, 546),
            (502, 570),
            (474, 574),
        ],
        fill=255,
    )
    rmpx = repair_mask.load()

    # 以原画电梯厅等距暖黄方砖真实缝隙与光照梯度无缝铺满修补区
    for y in range(540, 612):
        for x in range(445, 532):
            if rmpx[x, y] == 0:
                continue
            if y > _single_floor_bottom_y(x) - 15.0:
                continue

            tx = max(0.0, min(1.0, (x - 445.0) / 86.0))
            ty = max(0.0, min(1.0, (y - 544.0) / 58.0))
            r = 240.0 + 11.0 * tx + 3.0 * (1.0 - ty)
            g = 204.0 + 19.0 * tx + 4.0 * (1.0 - ty)
            b = 152.0 + 18.0 * tx + 4.0 * (1.0 - ty)

            # 对齐原画电梯厅 2:1 方砖缝隙相位（周期 44px，匹配 22px 宽菱形地砖）
            u_coord = x + 2 * y - 1612
            v_coord = 2 * y - x - 602
            u_dist = min(u_coord % 44, (-u_coord) % 44)
            v_dist = min(v_coord % 44, (-v_coord) % 44)
            if u_dist <= 1.0 or v_dist <= 1.0:
                r -= 16.0
                g -= 19.0
                b -= 20.0
            elif u_dist <= 2.0 or v_dist <= 2.0:
                r -= 5.0
                g -= 6.0
                b -= 6.0

            tu = u_coord // 44
            tv = v_coord // 44
            if (tu + tv) % 2 == 0:
                r += 2.0
                g += 2.0
                b += 1.0
            else:
                r -= 2.0
                g -= 3.0
                b -= 2.0

            # 紧邻右侧灰白墙根柔光与微影过渡
            if x == 531:
                r += 4.0
                g += 5.0
                b += 6.0

            # 顶/左边 1px 羽化，与原画干净地砖无痕衔接
            if rmpx[x - 1, y] == 0 or rmpx[x, y - 1] == 0:
                sr, sg, sb, _ = src[x, y]
                if sr > 195 and sg > 155:
                    r = 0.55 * r + 0.45 * sr
                    g = 0.55 * g + 0.45 * sg
                    b = 0.55 * b + 0.45 * sb

            px[x, y] = (
                max(0, min(255, int(round(r)))),
                max(0, min(255, int(round(g)))),
                max(0, min(255, int(round(b)))),
                255,
            )

    # 2) 在电梯厅前缘 (x=421..534) 克隆真实暖棕色 17px 等距楼板厚边，与左右两翼 100% 贯通成一条直线
    for x in range(421, 535):
        yb = _single_floor_bottom_y(x)
        x_ref = 540 + ((x - 421) % 56)
        yb_ref = _single_floor_bottom_y(x_ref)
        for dy in range(-16, 2):
            yy = int(round(yb + dy))
            yy_ref = int(round(yb_ref + dy))
            if 0 <= yy < h and 0 <= yy_ref < h:
                px[x, yy] = src[x_ref, yy_ref]

    # 3) 电梯左井道底沿 (x=349..421)：用金属斜门槛与混凝土深棕描边利落封底
    for x in range(349, 422):
        yb = _single_floor_bottom_y(x)
        y_i = int(round(yb))
        if 364 <= x <= 407:
            px[x, y_i - 5] = (64, 66, 70, 255)
            px[x, y_i - 4] = (146, 152, 158, 255)
            px[x, y_i - 3] = (176, 180, 182, 255)
            px[x, y_i - 2] = (132, 136, 140, 255)
            px[x, y_i - 1] = (78, 76, 74, 255)
            px[x, y_i] = (46, 36, 30, 255)
        else:
            px[x, y_i - 2] = (128, 122, 112, 255)
            px[x, y_i - 1] = (76, 66, 58, 255)
            px[x, y_i] = (46, 34, 26, 255)

    # 4) 彻底清除 38F 楼板底沿下方的所有下层楼体像素为真透明
    for x in range(w):
        y_cut = int(round(_single_floor_bottom_y(x))) + 1
        for y in range(max(0, y_cut), h):
            px[x, y] = (0, 0, 0, 0)

    return out


def main() -> None:
    import sys

    VERIFY_DIR.mkdir(parents=True, exist_ok=True)
    if "--single-floor-only" in sys.argv:
        existing_plate = Image.open(OUT_PLATE).convert("RGBA")
        single_floor = build_single_floor_plate(existing_plate)
        single_floor.save(OUT_SINGLE_FLOOR_PLATE)
        print(
            f"Single-floor widget plate saved: {OUT_SINGLE_FLOOR_PLATE} "
            f"({single_floor.size}, {single_floor.mode})"
        )
        return

    raw_orig = Image.open(RAW_PLATE).convert("RGB")
    plate_1280 = raw_orig.resize((TARGET_W, TARGET_H), Image.Resampling.LANCZOS)
    keyed_rgba = key_skyscraper_plate(plate_1280)
    keyed_rgba.save(OUT_PLATE)
    print(f"Keyed panoramic skyscraper plate saved: {OUT_PLATE} ({keyed_rgba.size}, {keyed_rgba.mode})")

    single_floor = build_single_floor_plate(keyed_rgba)
    single_floor.save(OUT_SINGLE_FLOOR_PLATE)
    print(
        f"Single-floor widget plate saved: {OUT_SINGLE_FLOOR_PLATE} "
        f"({single_floor.size}, {single_floor.mode})"
    )

    overlays = extract_partition_overlays(keyed_rgba)
    windows = build_curtain_wall_windows()

    manifest_path = OVERLAY_DIR / "layers_manifest.json"
    manifest_path.write_text(
        json.dumps({"overlays": overlays, "windows": windows}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"Saved {len(overlays)} skyscraper overlays & {len(windows)} curtain wall masks to {manifest_path}")

    # 生成暖晚霞底合成校验图，确认全景幕墙透光、无绿边、全部 15 组隔断 0 像素误差
    debug = Image.new("RGBA", (TARGET_W, TARGET_H), (226, 152, 112, 255))
    debug = Image.alpha_composite(debug, keyed_rgba)
    ddraw = ImageDraw.Draw(debug, "RGBA")
    for info in overlays.values():
        bx, by, bw, bh = int(info["x"]), int(info["y"]), int(info["w"]), int(info["h"])
        col = (34, 197, 94, 230) if info.get("role") == "elevator_shaft_frame" else (239, 68, 68, 220)
        ddraw.rectangle([bx, by, bx + bw, by + bh], outline=col, width=1)
    debug.convert("RGB").save(VERIFY_DIR / "debug_skyscraper_layers.png")
    print("Saved debug preview:", VERIFY_DIR / "debug_skyscraper_layers.png")


if __name__ == "__main__":
    main()
