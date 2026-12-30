"""生成方向排查拼图（临时脚本）。"""
import os
import sys

from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(BASE, "sucai", "generated_assets", "cocos_import", "textures")
OUT = os.path.join(BASE, "tools", "_preview")
sys.path.insert(0, os.path.join(BASE, "tools"))
import import_generated_assets as iga  # noqa: E402

CELL = 220
COLS = 4


def load(rel):
    im = Image.open(os.path.join(SRC, rel))
    if im.mode == "RGB":
        im, _ = iga._cut_background(im)
    else:
        im = im.convert("RGBA")
    return im


def sheet(items, out_name):
    rows = (len(items) + COLS - 1) // COLS
    canvas = Image.new("RGB", (COLS * CELL, rows * CELL), (40, 40, 40))
    d = ImageDraw.Draw(canvas)
    for idx, rel in enumerate(items):
        im = load(rel)
        im.thumbnail((CELL - 16, CELL - 16), Image.Resampling.LANCZOS)
        cx = (idx % COLS) * CELL + CELL // 2
        cy = (idx // COLS) * CELL + CELL // 2
        canvas.paste(im, (cx - im.width // 2, cy - im.height // 2), im)
        # 中心十字
        d.line([(cx - 10, cy), (cx + 10, cy)], fill=(255, 60, 60), width=2)
        d.line([(cx, cy - 10), (cx, cy + 10)], fill=(255, 60, 60), width=2)
        # 黄色 +x 箭头（从中心指向右，长 60）
        d.line([(cx, cy), (cx + 60, cy)], fill=(255, 230, 0), width=2)
        d.polygon([(cx + 60, cy), (cx + 52, cy - 5), (cx + 52, cy + 5)], fill=(255, 230, 0))
        # 绿色 +y 箭头（向上）
        d.line([(cx, cy), (cx, cy - 45)], fill=(80, 255, 120), width=2)
        d.polygon([(cx, cy - 45), (cx - 5, cy - 37), (cx + 5, cy - 37)], fill=(80, 255, 120))
        d.text((idx % COLS * CELL + 6, idx // COLS * CELL + 4), os.path.splitext(os.path.basename(rel))[0], fill=(255, 255, 255))
    canvas.save(os.path.join(OUT, out_name))
    print("saved", out_name, canvas.size)


if __name__ == "__main__":
    sheet([
        "towers/tower_basic.png",
        "animations/tower_fire/tower_fire_01.png",
        "animations/tower_fire/tower_fire_02.png",
        "animations/tower_fire/tower_fire_03.png",
        "animations/tower_fire/tower_fire_04.png",
        "mirrors/mirror_normal.png",
        "mirrors/mirror_blue.png",
        "mirrors/mirror_purple.png",
    ], "_orient_1.png")
    sheet([
        "animations/mirror_bounce/mirror_bounce_01.png",
        "animations/mirror_bounce/mirror_bounce_02.png",
        "animations/mirror_bounce/mirror_bounce_03.png",
        "animations/mirror_bounce/mirror_bounce_04.png",
        "animations/mirror_placement/mirror_placement_01_selected.png",
        "animations/mirror_placement/mirror_placement_02_rotate.png",
        "animations/mirror_invalid/mirror_invalid_01_red_outline.png",
        "animations/mirror_invalid/mirror_invalid_03_shake.png",
    ], "_orient_2.png")
    sheet([
        "bullets/bullet_normal.png",
        "bullets/bullet_critical.png",
        "bullets/bullet_split.png",
        "bullets/bullet_pierce.png",
        "bullets/bullet_explosion.png",
        "bullets/bullet_chain_lightning.png",
    ], "_orient_3.png")
