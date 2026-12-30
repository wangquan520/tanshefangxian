"""生成 assets/ 下素材的预览图（仅用于检查，不替代独立素材）。"""
import os
import sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = os.path.join(ROOT, "assets")
OUT = os.path.join(ROOT, "tools", "_preview")
os.makedirs(OUT, exist_ok=True)
BG = (14, 28, 58)


def sheet(paths, cell, cols, name, bg=BG):
    rows = (len(paths) + cols - 1) // cols
    img = Image.new("RGB", (cols * cell, rows * cell), bg)
    d = ImageDraw.Draw(img)
    for i, p in enumerate(paths):
        im = Image.open(p).convert("RGBA")
        im.thumbnail((cell - 16, cell - 16), Image.LANCZOS)
        x = (i % cols) * cell + (cell - im.width) // 2
        y = (i // cols) * cell + (cell - im.height) // 2
        img.paste(im, (x, y), im)
        label = os.path.basename(p).replace(".png", "")
        d.text(((i % cols) * cell + 6, (i // cols) * cell + cell - 14), label, fill=(200, 220, 255))
    out = os.path.join(OUT, name)
    img.save(out)
    print("saved", os.path.relpath(out, ROOT), img.size)


# 1) 新版反射镜（4 列，每格 320）
mirrors = [os.path.join(A, "mirrors", n) for n in
           ("mirror_normal.png", "mirror_strong.png", "mirror_split.png", "mirror_base.png")]
sheet(mirrors, 320, 4, "v2_mirrors.png")

# 2) 独立命中特效（5 列，每格 280）
effs = [os.path.join(A, "effects", n) for n in
        ("hit_normal.png", "hit_crit.png", "hit_reflect.png", "hit_chain.png", "hit_explosion.png")]
sheet(effs, 280, 5, "v2_effects.png")

# 3) 反射镜四向旋转一致性测试（normal 旋转 0/45/90/135°，中心应保持在 (128,128)）
import numpy as np
src = Image.open(os.path.join(A, "mirrors", "mirror_normal.png")).convert("RGBA")
tiles = []
for ang in (0, 45, 90, 135, 180):
    r = src.rotate(ang, resample=Image.BICUBIC, center=(128, 128))
    tiles.append(r)
rot = Image.new("RGB", (len(tiles) * 256, 256), BG)
for i, t in enumerate(tiles):
    rot.paste(t, (i * 256, 0), t)
# 画中心十字参考线
for i in range(len(tiles)):
    cx = i * 256 + 128
    ImageDraw.Draw(rot).line([(cx - 10, 128), (cx + 10, 128)], fill=(255, 80, 80))
    ImageDraw.Draw(rot).line([(cx, 118), (cx, 138)], fill=(255, 80, 80))
rot.save(os.path.join(OUT, "v2_mirror_rotation.png"))
print("saved tools/_preview/v2_mirror_rotation.png", rot.size)
