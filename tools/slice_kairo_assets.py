"""[开罗 2.5D 像素切片打包管线 · 方案 A 13 岗多帧全量版]
支持 4×2 家具表、4×2 首批 8 人四态表（base / work / slack / typing）、5×2 新增 5 人四态表，
统一边界泛洪去绿幕 + 封闭纯绿孔洞净除 + 2px 去绿溢色 + 等高像素锐利打包，产出单张主图集 kairo_atlas.png 与质检拼图。
"""

from __future__ import annotations

import argparse
import json
from collections import deque
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets_raw"
OUT_DIR = ROOT / "public" / "assets" / "kairo"
SLICES_DIR = OUT_DIR / "slices"

PROP_SLOTS: list[tuple[str, int]] = [
    ("prop_desk_active", 88),
    ("prop_desk_idle", 88),
    ("prop_boss_desk", 104),
    ("prop_server_rack", 112),
    ("prop_bookshelf", 108),
    ("prop_coffee_bar", 92),
    ("prop_game_station", 102),
    ("prop_notice_plant", 102),
]

CHAR_SLOTS: list[tuple[str, int]] = [
    ("char_chief", 68),
    ("char_liveops", 68),
    ("char_visual", 68),
    ("char_uiux", 68),
    ("char_infra", 68),
    ("char_qa", 68),
    ("char_strategy", 68),
    ("char_gamedev", 68),
]

CHAR_WORK_SLOTS: list[tuple[str, int]] = [(f"{sid}_work", h) for sid, h in CHAR_SLOTS]
CHAR_SLACK_SLOTS: list[tuple[str, int]] = [(f"{sid}_slack", h) for sid, h in CHAR_SLOTS]
CHAR_TYPING_SLOTS: list[tuple[str, int]] = [(f"{sid}_typing", 64) for sid, _ in CHAR_SLOTS]

EXTRA5_IDS: list[str] = ["char_curator", "char_game_b", "char_game_c", "char_game_d", "char_game_e"]
EXTRA5_BASE_SLACK_SLOTS: list[tuple[str, int]] = (
    [(sid, 68) for sid in EXTRA5_IDS] + [(f"{sid}_slack", 68) for sid in EXTRA5_IDS]
)
EXTRA5_TYPING_WORK_SLOTS: list[tuple[str, int]] = (
    [(f"{sid}_typing", 64) for sid in EXTRA5_IDS] + [(f"{sid}_work", 68) for sid in EXTRA5_IDS]
)

# [朝向归一化] 原始 char_strategy 默认朝左、prop_boss_sofa 默认朝右下，切片阶段自动翻转统一朝向
FORCE_FLIP_IDS: set[str] = {
    "char_strategy",
    "char_strategy_work",
    "char_strategy_slack",
    "prop_boss_sofa",
}

FURNITURE_6ROOM_SLOTS: list[tuple[str, int]] = [
    ("prop_conf_table", 92),
    ("prop_retro_whiteboard", 68),
    ("prop_lounge_sofa", 82),
    ("prop_boss_sofa", 64),
    ("prop_snack_bar", 76),
    ("prop_floor_lamp_plant", 78),
]

CHAR_BACKWALK_SLOTS: list[tuple[str, int]] = [(f"{sid}_backwalk", 68) for sid, _ in CHAR_SLOTS]
EXTRA5_AND_CAT_BACKWALK_SLOTS: list[tuple[str, int]] = (
    [(f"{sid}_backwalk", 68) for sid in EXTRA5_IDS] + [("cat_backwalk", 34)]
)

CAT_SLOTS: list[tuple[str, int]] = [
    ("cat_walk_1", 34),
    ("cat_walk_2", 34),
    ("cat_sit_blink", 34),
    ("cat_sleep_loaf", 26),
]

DECOR_SLOTS: list[tuple[str, int]] = [
    ("decor_ac_unit", 46),
    ("decor_trophy_shelf", 54),
    ("decor_game_posters", 60),
    ("decor_potted_monstera", 76),
    ("decor_company_plaque", 48),
    ("decor_boss_art", 50),
    ("decor_rug_lounge", 74),
    ("decor_water_cooler", 76),
]


@dataclass(frozen=True)
class SliceEntry:
    id: str
    category: str
    x: int
    y: int
    w: int
    h: int
    anchorX: float
    anchorY: float
    srcFile: str


def _sample_border_key(img: Image.Image) -> tuple[int, int, int]:
    w, h = img.size
    pts = [
        (2, 2),
        (w - 3, 2),
        (2, h - 3),
        (w - 3, h - 3),
        (w // 2, 2),
        (w // 2, h - 3),
        (2, h // 2),
        (w - 3, h // 2),
    ]
    rgb = img.convert("RGB")
    rs, gs, bs = [], [], []
    for x, y in pts:
        r, g, b = rgb.getpixel((x, y))
        rs.append(r)
        gs.append(g)
        bs.append(b)
    rs.sort()
    gs.sort()
    bs.sort()
    mid = len(rs) // 2
    return (rs[mid], gs[mid], bs[mid])


def _is_chroma_green(r: int, g: int, b: int, key: tuple[int, int, int]) -> bool:
    kr, kg, kb = key
    dist = abs(r - kr) + abs(g - kg) + abs(b - kb)
    green_dom = g - max(r, b)
    return (dist < 135 and green_dom > 35) or (g > 165 and green_dom > 68)


def remove_chroma_floodfill(img: Image.Image) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    key = _sample_border_key(rgba)

    visited = bytearray(w * h)
    bg_mask = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def _try_push(x: int, y: int) -> None:
        idx = y * w + x
        if visited[idx]:
            return
        r, g, b, a = px[x, y]
        if a < 16 or _is_chroma_green(r, g, b, key):
            visited[idx] = 1
            bg_mask[idx] = 1
            q.append((x, y))

    for x in range(w):
        _try_push(x, 0)
        _try_push(x, h - 1)
    for y in range(h):
        _try_push(0, y)
        _try_push(w - 1, y)

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                _try_push(nx, ny)

    for y in range(h):
        row = y * w
        for x in range(w):
            if bg_mask[row + x]:
                px[x, y] = (0, 0, 0, 0)
            else:
                r, g, b, a = px[x, y]
                if a > 0 and g >= 215 and r <= 65 and b <= 65 and (g - max(r, b)) >= 155:
                    px[x, y] = (0, 0, 0, 0)

    for _pass in range(2):
        to_clear: list[tuple[int, int]] = []
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                touches_bg = (
                    px[x - 1, y][3] == 0
                    or px[x + 1, y][3] == 0
                    or px[x, y - 1][3] == 0
                    or px[x, y + 1][3] == 0
                )
                if not touches_bg:
                    continue
                green_excess = g - max(r, b)
                if green_excess > 28 and g > 110:
                    to_clear.append((x, y))
                elif green_excess > 8:
                    px[x, y] = (r, max(r, b), b, a)
        for cx, cy in to_clear:
            px[cx, cy] = (0, 0, 0, 0)

    return rgba


def _keep_major_components(crop: Image.Image, min_ratio: float = 0.015) -> Image.Image:
    w, h = crop.size
    px = crop.load()
    visited = bytearray(w * h)
    comps: list[list[tuple[int, int]]] = []

    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if visited[idx] or px[x, y][3] < 24:
                continue
            comp: list[tuple[int, int]] = []
            q: deque[tuple[int, int]] = deque([(x, y)])
            visited[idx] = 1
            while q:
                cx, cy = q.popleft()
                comp.append((cx, cy))
                for nx, ny in (
                    (cx - 1, cy),
                    (cx + 1, cy),
                    (cx, cy - 1),
                    (cx, cy + 1),
                    (cx - 1, cy - 1),
                    (cx + 1, cy - 1),
                    (cx - 1, cy + 1),
                    (cx + 1, cy + 1),
                ):
                    if 0 <= nx < w and 0 <= ny < h:
                        nidx = ny * w + nx
                        if not visited[nidx] and px[nx, ny][3] >= 24:
                            visited[nidx] = 1
                            q.append((nx, ny))
            comps.append(comp)

    if not comps:
        return crop
    largest = max(len(c) for c in comps)
    min_pixels = max(20, int(largest * min_ratio))
    cleaned = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cpx = cleaned.load()
    for comp in comps:
        if len(comp) >= min_pixels:
            for cx, cy in comp:
                cpx[cx, cy] = px[cx, cy]
    bbox = cleaned.getbbox()
    return cleaned.crop(bbox) if bbox else cleaned


def slice_grid_sheet(
    sheet_path: Path,
    slots: list[tuple[str, int]],
    category: str,
    cols: int = 4,
    rows: int = 2,
) -> list[tuple[str, str, Image.Image]]:
    src = Image.open(sheet_path)
    cutout = remove_chroma_floodfill(src)
    sw, sh = cutout.size
    cell_w = sw / cols
    cell_h = sh / rows

    results: list[tuple[str, str, Image.Image]] = []
    for idx, (slice_id, target_h) in enumerate(slots):
        r = idx // cols
        c = idx % cols
        x0 = int(round(c * cell_w + cell_w * 0.012))
        y0 = int(round(r * cell_h + cell_h * 0.012))
        x1 = int(round((c + 1) * cell_w - cell_w * 0.012))
        y1 = int(round((r + 1) * cell_h - cell_h * 0.012))

        cell = cutout.crop((x0, y0, x1, y1))
        cell = _keep_major_components(cell)
        if slice_id in FORCE_FLIP_IDS:
            cell = cell.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        cw, ch = cell.size
        if ch > 0:
            scale = target_h / float(ch)
            new_w = max(12, int(round(cw * scale)))
            resized = cell.resize((new_w, target_h), Image.Resampling.LANCZOS)
            rpx = resized.load()
            for yy in range(target_h):
                for xx in range(new_w):
                    rr, gg, bb, aa = rpx[xx, yy]
                    if aa < 110:
                        rpx[xx, yy] = (0, 0, 0, 0)
                    else:
                        rpx[xx, yy] = (rr, gg, bb, 255)
            bbox = resized.getbbox()
            cell = resized.crop(bbox) if bbox else resized

        SLICES_DIR.mkdir(parents=True, exist_ok=True)
        cell.save(SLICES_DIR / f"{slice_id}.png")
        results.append((slice_id, category, cell))
    return results


def pack_atlas(items: list[tuple[str, str, Image.Image]]) -> tuple[Image.Image, list[SliceEntry]]:
    pad = 8
    max_row_w = 880
    cur_x = pad
    cur_y = pad
    row_h = 0
    placements: list[tuple[str, str, Image.Image, int, int]] = []

    for slice_id, cat, im in items:
        w, h = im.size
        if cur_x + w + pad > max_row_w and cur_x > pad:
            cur_x = pad
            cur_y += row_h + pad
            row_h = 0
        placements.append((slice_id, cat, im, cur_x, cur_y))
        cur_x += w + pad
        row_h = max(row_h, h)

    total_h = cur_y + row_h + pad
    atlas = Image.new("RGBA", (max_row_w, total_h), (0, 0, 0, 0))
    entries: list[SliceEntry] = []

    for slice_id, cat, im, x, y in placements:
        atlas.paste(im, (x, y), im)
        w, h = im.size
        anchor_y = 0.88 if cat in ("character", "pet") else 0.78
        entries.append(
            SliceEntry(
                id=slice_id,
                category=cat,
                x=x,
                y=y,
                w=w,
                h=h,
                anchorX=0.5,
                anchorY=anchor_y,
                srcFile=f"slices/{slice_id}.png",
            )
        )
    return atlas, entries


def build_contact_sheet(items: list[tuple[str, str, Image.Image]], out_path: Path) -> None:
    cols = 5
    rows = (len(items) + cols - 1) // cols
    cell_w, cell_h = 172, 146
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (242, 239, 230, 255))
    draw = ImageDraw.Draw(sheet)

    for idx, (slice_id, _cat, im) in enumerate(items):
        r = idx // cols
        c = idx % cols
        ox, oy = c * cell_w, r * cell_h
        for by in range(oy + 6, oy + cell_h - 26, 12):
            for bx in range(ox + 6, ox + cell_w - 6, 12):
                is_dark = ((bx // 12) + (by // 12)) % 2 == 0
                col = (218, 224, 232, 255) if is_dark else (246, 248, 252, 255)
                draw.rectangle([bx, by, min(bx + 11, ox + cell_w - 7), min(by + 11, oy + cell_h - 27)], fill=col)
        iw, ih = im.size
        px = ox + (cell_w - iw) // 2
        py = oy + (cell_h - 26 - ih) // 2 + 4
        sheet.paste(im, (px, py), im)
        draw.rectangle([ox + 4, oy + cell_h - 24, ox + cell_w - 5, oy + cell_h - 4], fill=(58, 38, 24, 255))
        draw.text((ox + 8, oy + cell_h - 20), f"{slice_id} ({iw}x{ih})", fill=(255, 248, 224, 255))
        draw.rectangle([ox, oy, ox + cell_w - 1, oy + cell_h - 1], outline=(160, 145, 125, 255))

    sheet.save(out_path)


def prepare_office_plate(raw_plate: Path, out_plate: Path) -> tuple[int, int]:
    im = Image.open(raw_plate).convert("RGBA")
    target = (1280, 720)
    resized = im.resize(target, Image.Resampling.LANCZOS)
    resized.save(out_plate)
    return target


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="切分并打包开罗 2.5D 办公室 13 岗全量多帧像素图集")
    parser.add_argument("--raw-dir", default=str(RAW_DIR))
    parser.add_argument("--out-dir", default=str(OUT_DIR))
    args = parser.parse_args(list(argv) if argv is not None else None)

    raw_dir = Path(args.raw_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    global SLICES_DIR
    SLICES_DIR = out_dir / "slices"
    SLICES_DIR.mkdir(parents=True, exist_ok=True)

    plate_w, plate_h = prepare_office_plate(raw_dir / "office_diorama_plate.png", out_dir / "office_plate.png")

    all_items: list[tuple[str, str, Image.Image]] = []
    prop_items = slice_grid_sheet(raw_dir / "props_sheet_raw.png", PROP_SLOTS, "prop", 4, 2)
    clean_boss = raw_dir / "prop_boss_desk_clean.png"
    if clean_boss.exists():
        boss_im = Image.open(clean_boss).convert("RGBA")
        boss_im.save(SLICES_DIR / "prop_boss_desk.png")
        prop_items = [
            ("prop_boss_desk", "prop", boss_im) if sid == "prop_boss_desk" else (sid, cat, im)
            for sid, cat, im in prop_items
        ]
    all_items.extend(prop_items)
    all_items.extend(slice_grid_sheet(raw_dir / "characters_sheet_raw.png", CHAR_SLOTS, "character", 4, 2))
    for fname, slots, cols, rows, cat in [
        ("characters_work_raw.png", CHAR_WORK_SLOTS, 4, 2, "character"),
        ("characters_slack_raw.png", CHAR_SLACK_SLOTS, 4, 2, "character"),
        ("characters_typing_raw.png", CHAR_TYPING_SLOTS, 4, 2, "character"),
        ("extra5_base_slack_raw.png", EXTRA5_BASE_SLACK_SLOTS, 5, 2, "character"),
        ("extra5_typing_work_raw.png", EXTRA5_TYPING_WORK_SLOTS, 5, 2, "character"),
        ("characters_backwalk_raw.png", CHAR_BACKWALK_SLOTS, 4, 2, "character"),
        ("extra5_cat_backwalk_raw.png", EXTRA5_AND_CAT_BACKWALK_SLOTS, 3, 2, "character"),
        ("cat_silver_raw.png", CAT_SLOTS, 2, 2, "pet"),
        ("decor_sheet_raw.png", DECOR_SLOTS, 4, 2, "decor"),
        ("skyscraper_furniture_raw.png", FURNITURE_6ROOM_SLOTS, 3, 2, "prop"),
    ]:
        fpath = raw_dir / fname
        if fpath.exists():
            all_items.extend(slice_grid_sheet(fpath, slots, cat, cols, rows))

    atlas_img, entries = pack_atlas(all_items)
    atlas_img.save(out_dir / "kairo_atlas.png")
    build_contact_sheet(all_items, out_dir / "slices_contact_sheet.png")

    manifest = {
        "version": "2.0.0",
        "plate": {"file": "office_plate.png", "width": plate_w, "height": plate_h},
        "atlas": {"file": "kairo_atlas.png", "width": atlas_img.width, "height": atlas_img.height},
        "slices": {entry.id: asdict(entry) for entry in entries},
    }
    (out_dir / "kairo_atlas.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"status": "ok", "sliceCount": len(entries), "atlasSize": [atlas_img.width, atlas_img.height]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
