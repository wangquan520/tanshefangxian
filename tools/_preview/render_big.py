"""生成放大方向检查拼图（2x2，每格 400px）。"""
import os
import sys

from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(BASE, "sucai", "generated_assets", "cocos_import", "textures")
OUT = os.path.join(BASE, "tools", "_preview")
sys.path.insert(0, os.path.join(BASE, "tools"))
import import_generated_assets as iga  # noqa: E402

CELL = 400


def load(rel):
    im = Image.open(os.path.join(SRC, rel))
    if im.mode == "RGB":
        im, _ = iga._cut_background(im)
    else:
        im = im.convert("RGBA")
    return im


def sheet(items, out_name):
    cols = 2
    rows = (len(items) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * CELL, rows * CELL), (120, 120, 120))
    d = ImageDraw.Draw(canvas)
    for idx, rel in enumerate(items):
        im = load(rel)
        im.thumbnail((CELL - 20, CELL - 20), Image.Resampling.LANCZOS)
        cx = (idx % cols) * CELL + CELL // 2
        cy = (idx // cols) * CELL + CELL // 2
        # 浅底网格更强对比
        d.rectangle([cx - CELL // 2 + 2, cy - CELL // 2 + 2, cx + CELL // 2 - 2, cy + CELL // 2 - 2],
                    outline=(60, 60, 60))
        canvas.paste(im, (cx - im.width // 2, cy - im.height // 2), im)
        # 中心十字
        d.line([(cx - 18, cy), (cx + 18, cy)], fill=(255, 0, 0), width=2)
        d.line([(cx, cy - 18), (cx, cy + 18)], fill=(255, 0, 0), width=2)
        # +x 箭头（右）
        d.line([(cx, cy), (cx + 90, cy)], fill=(255, 230, 0), width=3)
        d.polygon([(cx + 90, cy), (cx + 78, cy - 6), (cx + 78, cy + 6)], fill=(255, 230, 0))
        # +y 箭头（上）
        d.line([(cx, cy), (cx, cy - 70)], fill=(0, 220, 100), width=3)
        d.polygon([(cx, cy - 70), (cx - 6, cy - 58), (cx + 6, cy - 58)], fill=(0, 220, 100))
        d.text((idx % cols * CELL + 6, idx // cols * CELL + 4), rel.split("/")[-1], fill=(255, 255, 255))
        d.text((idx % cols * CELL + 6, idx // cols * CELL + 18), "yellow=+x  green=+y", fill=(255, 255, 255))
    canvas.save(os.path.join(OUT, out_name))
    print("saved", out_name, canvas.size)


if __name__ == "__main__":
    sheet([
        "towers/tower_basic.png",
        "animations/tower_fire/tower_fire_01.png",
        "animations/tower_fire/tower_fire_02.png",
        "animations/tower_fire/tower_fire_04.png",
    ], "_big_tower.png")
    sheet([
        "mirrors/mirror_normal.png",
        "mirrors/mirror_blue.png",
        "mirrors/mirror_purple.png",
        "animations/mirror_bounce/mirror_bounce_02.png",
    ], "_big_mirror.png")
    sheet([
        "bullets/bullet_normal.png",
        "bullets/bullet_pierce.png",
        "bullets/bullet_split.png",
        "bullets/bullet_explosion.png",
    ], "_big_bullets.png")
    sheet([
        "animations/mirror_invalid/mirror_invalid_01_red_outline.png",
        "animations/mirror_placement/mirror_placement_02_rotate.png",
        "animations/mirror_placement/mirror_placement_01_selected.png",
        "animations/mirror_bounce/mirror_bounce_03.png",
    ], "_big_mirror_anim.png")
