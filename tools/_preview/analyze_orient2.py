"""更详细的战斗素材朝向/形状分析（临时排查脚本）。"""
import math
import os
import sys

import numpy as np
from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(BASE, "sucai", "generated_assets", "cocos_import", "textures")
sys.path.insert(0, os.path.join(BASE, "tools"))
import import_generated_assets as iga  # noqa: E402


def load(rel):
    im = Image.open(os.path.join(SRC, rel))
    if im.mode == "RGB":
        im, _ = iga._cut_background(im)
    else:
        im = im.convert("RGBA")
    return im


def stats(rel, alpha_thr=32):
    im = load(rel)
    a = np.asarray(im)
    alpha = a[..., 3]
    mask = alpha > alpha_thr
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return rel + " EMPTY"
    h, w = mask.shape
    cx0, cy0 = w / 2.0, h / 2.0
    mx, my = xs.mean(), ys.mean()
    # 数学坐标（y 向上）
    X = np.stack([xs - mx, -(ys - my)], axis=1).astype(float)
    cov = np.cov(X.T)
    evals, evecs = np.linalg.eigh(cov)
    v = evecs[:, -1]
    ang = math.degrees(math.atan2(v[1], v[0])) % 180.0
    ratio = math.sqrt(evals[-1] / max(evals[0], 1e-9))
    # 相对画布中心
    dx = xs - cx0
    dy = -(ys - cy0)
    r = np.sqrt(dx * dx + dy * dy)
    rmax = r.max()
    # 远端点（最远的前景像素）方向
    i_far = int(np.argmax(r))
    far_ang = math.degrees(math.atan2(dy[i_far], dx[i_far]))
    # 半径 > 0.72*rmax 的点的向量平均方向（突出部件方向）
    sel = r > 0.72 * rmax
    vx = dx[sel].mean()
    vy = dy[sel].mean()
    prot = math.degrees(math.atan2(vy, vx))
    prot_sel = int(sel.sum())
    # 相对质心的远端点
    Xc = xs - mx
    Yc = -(ys - my)
    rc = np.sqrt(Xc * Xc + Yc * Yc)
    ic = int(np.argmax(rc))
    c_far_ang = math.degrees(math.atan2(Yc[ic], Xc[ic]))
    # 沿主轴/次轴的投影宽度（相对质心）
    u = evecs[:, -1]
    n = evecs[:, 0]
    pu = X @ u
    pn = X @ n
    wu = pu.max() - pu.min()
    wn = pn.max() - pn.min()
    # 沿主轴两端谁伸得更远（相对质心）
    end_pos = pu.max()
    end_neg = -pu.min()
    # 连通域（最大前景块）用简单降采样分析：直接算总前景面积
    area = len(xs)
    fill = area / float(w * h)
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    return (
        "%-62s thr=%3d area=%.3f fill=%.3f bbox=%s "
        "pca=%6.1f ratio=%.2f len=%.0f/%.0f asy=%.2f "
        "far=%7.1f prot=%7.1f n=%5d cf=%7.1f ctr=(%.3f,%.3f)"
        % (
            rel, alpha_thr, area / 1e5, fill, bbox,
            ang, ratio, wu, wn, end_pos / max(end_neg, 1e-6),
            far_ang, prot, prot_sel, c_far_ang,
            mx / w, my / h,
        )
    )


ITEMS = [
    "towers/tower_basic.png",
    "mirrors/mirror_normal.png", "mirrors/mirror_blue.png", "mirrors/mirror_purple.png",
    "animations/tower_fire/tower_fire_01.png", "animations/tower_fire/tower_fire_02.png",
    "animations/tower_fire/tower_fire_03.png", "animations/tower_fire/tower_fire_04.png",
    "animations/mirror_bounce/mirror_bounce_01.png", "animations/mirror_bounce/mirror_bounce_02.png",
    "animations/mirror_bounce/mirror_bounce_03.png", "animations/mirror_bounce/mirror_bounce_04.png",
    "animations/mirror_invalid/mirror_invalid_01_red_outline.png",
    "animations/mirror_invalid/mirror_invalid_02_cross.png",
    "animations/mirror_invalid/mirror_invalid_03_shake.png",
    "animations/mirror_invalid/mirror_invalid_04_fade.png",
    "animations/mirror_placement/mirror_placement_01_selected.png",
    "animations/mirror_placement/mirror_placement_02_rotate.png",
    "animations/mirror_placement/mirror_placement_03_valid.png",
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
