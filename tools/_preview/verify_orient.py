"""校验导入后战斗素材的朝向：PCA 主轴角度应接近 0°（长轴沿 +x），并生成目视拼图。"""
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(BASE, "assets")
PREVIEW = os.path.join(BASE, "tools", "_preview")

ITEMS = [
    "towers/tower_basic.png",
    "animations/tower_fire/tower_fire_01.png",
    "animations/tower_fire/tower_fire_02.png",
    "animations/tower_fire/tower_fire_03.png",
    "animations/tower_fire/tower_fire_04.png",
    "mirrors/mirror_normal.png",
    "mirrors/mirror_blue.png",
    "mirrors/mirror_purple.png",
    "bullets/bullet_normal.png",
    "bullets/bullet_critical.png",
    "bullets/bullet_split.png",
    "bullets/bullet_pierce.png",
    "bullets/bullet_explosion.png",
    "bullets/bullet_chain_lightning.png",
]


def stats(rel):
    im = Image.open(os.path.join(OUT_DIR, rel)).convert("RGBA")
    a = np.asarray(im)
    alpha = a[..., 3]
    mask = alpha > 32
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return rel + " EMPTY"
    h, w = mask.shape
    mx, my = xs.mean(), ys.mean()
    X = np.stack([xs - mx, -(ys - my)], axis=1).astype(float)
    cov = np.cov(X.T)
    evals, evecs = np.linalg.eigh(cov)
    v = evecs[:, -1]
    ang = math.degrees(math.atan2(v[1], v[0])) % 180.0
    ratio = math.sqrt(evals[-1] / max(evals[0], 1e-9))
    cx0, cy0 = w / 2.0, h / 2.0
    dx = xs - cx0
    dy = -(ys - cy0)
    r = np.sqrt(dx * dx + dy * dy)
    sel = r > 0.72 * r.max()
    prot = math.degrees(math.atan2(dy[sel].mean(), dx[sel].mean()))
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    edge = xs.min() == 0 or ys.min() == 0 or xs.max() == w - 1 or ys.max() == h - 1
    return "%-45s size=%dx%d pca=%6.1f ratio=%.2f prot=%6.1f bbox=%s edge_touch=%s" % (
        rel, w, h, ang, ratio, prot, bbox, edge
    )


def sheet(items, out_name, cell=360):
    cols = 2
    rows = (len(items) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * cell, rows * cell), (120, 120, 120))
    d = ImageDraw.Draw(canvas)
    for idx, rel in enumerate(items):
        im = Image.open(os.path.join(OUT_DIR, rel)).convert("RGBA")
        im.thumbnail((cell - 20, cell - 20), Image.Resampling.LANCZOS)
        cx = (idx % cols) * cell + cell // 2
        cy = (idx // cols) * cell + cell // 2
        d.rectangle([cx - cell // 2 + 2, cy - cell // 2 + 2, cx + cell // 2 - 2, cy + cell // 2 - 2],
                    outline=(60, 60, 60))
        canvas.paste(im, (cx - im.width // 2, cy - im.height // 2), im)
        d.line([(cx - 18, cy), (cx + 18, cy)], fill=(255, 0, 0), width=2)
        d.line([(cx, cy - 18), (cx, cy + 18)], fill=(255, 0, 0), width=2)
        d.line([(cx, cy), (cx + 90, cy)], fill=(255, 230, 0), width=3)
        d.polygon([(cx + 90, cy), (cx + 78, cy - 6), (cx + 78, cy + 6)], fill=(255, 230, 0))
        d.text((idx % cols * cell + 6, idx // cols * cell + 4), rel.split("/")[-1], fill=(255, 255, 255))
    canvas.save(os.path.join(PREVIEW, out_name))
    print("saved", out_name, canvas.size)


if __name__ == "__main__":
    for rel in ITEMS:
        print(stats(rel))
    sheet([
        "towers/tower_basic.png",
        "animations/tower_fire/tower_fire_01.png",
        "animations/tower_fire/tower_fire_02.png",
        "animations/tower_fire/tower_fire_04.png",
    ], "_fixed_tower.png")
    sheet([
        "mirrors/mirror_normal.png",
        "mirrors/mirror_blue.png",
        "mirrors/mirror_purple.png",
        "bullets/bullet_pierce.png",
    ], "_fixed_mirror_bullet.png")
    sheet([
        "bullets/bullet_normal.png",
        "bullets/bullet_split.png",
        "bullets/bullet_critical.png",
        "bullets/bullet_explosion.png",
    ], "_fixed_bullets.png")
