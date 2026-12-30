"""分析源素材前景朝向与主轴角度（临时排查脚本）。"""
import math
import os

import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                    "sucai", "generated_assets", "cocos_import", "textures")


def stats(rel):
    p = os.path.join(ROOT, rel)
    im = Image.open(p)
    mode = im.mode
    a = np.asarray(im.convert("RGBA"))
    alpha = a[..., 3]
    mask = alpha > 32
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return rel + " EMPTY"
    h, w = mask.shape
    cx0, cy0 = w / 2.0, h / 2.0
    mx, my = xs.mean(), ys.mean()
    # 图像坐标 y 向下 → 转数学坐标 y 向上
    X = np.stack([xs - mx, -(ys - my)], axis=1).astype(float)
    cov = np.cov(X.T)
    evals, evecs = np.linalg.eigh(cov)
    v = evecs[:, -1]
    ang = math.degrees(math.atan2(v[1], v[0])) % 180.0
    ratio = math.sqrt(evals[-1] / max(evals[0], 1e-9))
    dx = xs - cx0
    dy = -(ys - cy0)
    d = dx * dx + dy * dy
    i = int(np.argmax(d))
    far_ang = math.degrees(math.atan2(dy[i], dx[i]))
    far_r = math.sqrt(d[i])
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    return "%s mode=%s size=%dx%d bbox=%s centroid=(%.3f,%.3f) pca=%.1f ratio=%.2f far_ang=%.1f far_r=%.0f/%.0f" % (
        rel, mode, w, h, bbox, mx / w, my / h, ang, ratio, far_ang, far_r, min(w, h) / 2.0)


ITEMS = [
    "towers/tower_basic.png",
    "mirrors/mirror_normal.png", "mirrors/mirror_blue.png", "mirrors/mirror_purple.png",
    "animations/tower_fire/tower_fire_01.png", "animations/tower_fire/tower_fire_02.png",
    "animations/tower_fire/tower_fire_03.png", "animations/tower_fire/tower_fire_04.png",
    "animations/mirror_bounce/mirror_bounce_01.png", "animations/mirror_bounce/mirror_bounce_02.png",
    "animations/mirror_bounce/mirror_bounce_03.png", "animations/mirror_bounce/mirror_bounce_04.png",
    "animations/mirror_invalid/mirror_invalid_01_red_outline.png",
    "animations/mirror_invalid/mirror_invalid_03_shake.png",
    "animations/mirror_placement/mirror_placement_01_selected.png",
    "animations/mirror_placement/mirror_placement_02_rotate.png",
    "animations/mirror_placement/mirror_placement_04_confirmed.png",
    "bullets/bullet_normal.png", "bullets/bullet_critical.png", "bullets/bullet_split.png",
    "bullets/bullet_pierce.png", "bullets/bullet_explosion.png", "bullets/bullet_chain_lightning.png",
]

if __name__ == "__main__":
    for rel in ITEMS:
        try:
            print(stats(rel))
        except Exception as e:  # noqa: BLE001
            print(rel, "ERR", e)
