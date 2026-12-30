"""[图标生成器] 生成开罗复古像素风格 Windows 桌面与应用托盘图标（icon.ico / PNG 套件）。"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src-tauri" / "icons"

# 16x16 开罗复古小公司屋顶 + 金色窗光像素画
# 调色板严格对齐 kairo.css 语义色：
#   . 透明
#   B 深棕描边 #3b2618
#   R 复古红瓦屋顶 #d94a4a
#   r 屋顶高光 #f07558
#   W 暖奶油墙体 #fff9eb
#   S 墙体阴影 #efe0bd
#   G 开罗暖金 #f5b726
#   g 金色高光 #fde047
#   C 蓝窗玻璃 #38bdf8
#   D 木门深棕 #8b5a2b
#   M 薄荷绿草坪底座 #1f9d74
PIXEL_ART_16 = [
    "................",
    "......BBBB......",
    "....BBRrRRBB....",
    "...BRrRRRRRRB...",
    "..BRRRRRRRRRRB..",
    ".BBRRRRRRRRRRBB.",
    ".BWWWWWWWWWWWWB.",
    ".BWBBWWBBWWBWSB.",
    ".BWCgBWGGWBGWSB.",
    ".BWCCBWggWBGWSB.",
    ".BWBBWWBBWWBWSB.",
    ".BWWWWBBBBWWWSB.",
    ".BWWWWBDDWWWWBB.",
    ".BMMMMBDDMMMMMB.",
    "..BBBBBBBBBBBB..",
    "................",
]

PALETTE: dict[str, tuple[int, int, int, int]] = {
    ".": (0, 0, 0, 0),
    "B": (59, 38, 24, 255),
    "R": (217, 74, 74, 255),
    "r": (244, 128, 96, 255),
    "W": (255, 249, 235, 255),
    "S": (239, 224, 189, 255),
    "G": (245, 183, 38, 255),
    "g": (254, 240, 138, 255),
    "C": (56, 189, 248, 255),
    "D": (139, 90, 43, 255),
    "M": (31, 157, 116, 255),
}


def build_base_icon() -> Image.Image:
    base = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = base.load()
    assert px is not None
    for y, row in enumerate(PIXEL_ART_16):
        for x, ch in enumerate(row):
            px[x, y] = PALETTE[ch]
    return base


def build_high_res_icon(size: int) -> Image.Image:
    """放大为 crisp 像素风图标，外加温暖圆角底徽增强在任务栏/深浅壁纸上的辨识度。"""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    pad = max(1, size // 16)
    radius = max(3, size // 5)
    border_w = max(1, size // 16)
    # 柔和底徽（深棕外框 + 暖金底）
    draw.rounded_rectangle(
        [pad, pad, size - pad - 1, size - pad - 1],
        radius=radius,
        fill=(245, 183, 38, 255),
        outline=(59, 38, 24, 255),
        width=border_w,
    )
    inner_margin = pad + border_w
    draw.rounded_rectangle(
        [inner_margin, inner_margin, size - inner_margin - 1, size - inner_margin - 1],
        radius=max(2, radius - border_w),
        fill=(217, 236, 255, 255),
    )

    art = build_base_icon()
    art_size = int(size * 0.78)
    art_scaled = art.resize((art_size, art_size), Image.Resampling.NEAREST)
    offset = (size - art_size) // 2
    canvas.alpha_composite(art_scaled, (offset, offset))
    return canvas


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    img_32 = build_high_res_icon(32)
    img_128 = build_high_res_icon(128)
    img_256 = build_high_res_icon(256)
    img_512 = build_high_res_icon(512)

    img_32.save(ICONS_DIR / "32x32.png")
    img_128.save(ICONS_DIR / "128x128.png")
    img_256.save(ICONS_DIR / "128x128@2x.png")
    img_512.save(ICONS_DIR / "icon.png")

    # 多尺寸 Windows .ico（16, 24, 32, 48, 64, 128, 256）
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    img_256.save(ICONS_DIR / "icon.ico", format="ICO", sizes=ico_sizes)
    print(f"[icons] generated in {ICONS_DIR}")


if __name__ == "__main__":
    main()
