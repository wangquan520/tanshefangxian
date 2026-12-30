"""独立命中特效（透明底 256x256）：普通命中 / 暴击命中 / 反射命中 / 闪电命中 / 爆炸命中。"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asset_lib import (Painter, radial, linear, lighten, darken,
                       star_points, star_ray, rot_pts, save_png)
from gen_batch1 import (OUTLINE, ICE_D, ICE_M, ICE, ICE_L, ICE_W,
                        PURPLE_D, PURPLE_M, PURPLE, PURPLE_L,
                        ORANGE_D, ORANGE_M, ORANGE, ORANGE_L,
                        GOLD_D, GOLD, GOLD_L)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "effects")
SIZE = 256
CX = CY = 128


def jagged(a, b, segs=7, amp=10, rng=None):
    rng = rng or random.Random(1)
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    L = max(math.hypot(dx, dy), 1e-3)
    nx, ny = -dy / L, dx / L
    pts = [(ax, ay)]
    for i in range(1, segs):
        t = i / segs
        off = rng.uniform(-amp, amp)
        if i % 2:
            off *= 0.6
        pts.append((ax + dx * t + nx * off, ay + dy * t + ny * off))
    pts.append((bx, by))
    return pts


# ---------------------------------------------------------------- 普通命中
def draw_hit_normal():
    p = Painter(SIZE)
    cx, cy = CX, CY
    p.glow_ellipse(cx, cy, 56, 56, (90, 205, 255), blur=12, strength=0.85)

    rays = list(range(0, 360, 45))
    for i, ang in enumerate(rays):
        L = 60 if i % 2 == 0 else 40
        w = 15 if i % 2 == 0 else 10
        p.polygon(star_ray(cx, cy, ang, L + 4, w + 5, back=0.16), fill=OUTLINE)
    for i, ang in enumerate(rays):
        L = 60 if i % 2 == 0 else 40
        w = 8 if i % 2 == 0 else 5.5
        p.polygon(star_ray(cx, cy, ang, L, w, back=0.16), fill=ICE_L)
    for i, ang in enumerate(rays):
        L = 48 if i % 2 == 0 else 30
        w = 3.5 if i % 2 == 0 else 2.2
        p.polygon(star_ray(cx, cy, ang, L, w, back=0.16), fill=(255, 255, 255))

    p.ring(cx, cy, 31, 31, 5, ICE_L, opacity=0.95)
    p.ring(cx, cy, 46, 46, 2.5, (255, 255, 255), opacity=0.55)
    p.ellipse(cx, cy, 17, 17, fill=OUTLINE)
    p.ellipse(cx, cy, 13, 13, fill=(255, 255, 255))
    p.ellipse(cx, cy, 22, 22, fill=None, outline=ICE_W, width=2)
    for ang, dist, r in ((22, 64, 4), (158, 62, 3.5), (250, 68, 4), (300, 56, 3), (112, 62, 3)):
        a = math.radians(ang)
        px, py = cx + dist * math.cos(a), cy + dist * math.sin(a)
        p.polygon(star_points(px, py, r + 2, r * 0.35, 4, 0), fill=ICE_L, opacity=0.9)
    return p.render()


# ---------------------------------------------------------------- 暴击命中
def draw_hit_crit():
    p = Painter(SIZE)
    cx, cy = CX, CY
    p.glow_ellipse(cx, cy, 74, 74, (255, 190, 60), blur=14, strength=0.9)

    # 大四角星芒
    p.polygon(star_points(cx, cy, 88, 20, 4, 0), fill=OUTLINE)
    p.polygon(star_points(cx, cy, 82, 15, 4, 0), fill=GOLD)
    p.polygon(star_points(cx, cy, 70, 9, 4, 0), fill=(255, 255, 255))
    # 斜向 8 角小星
    p.polygon(star_points(cx, cy, 58, 13, 4, 45), fill=OUTLINE)
    p.polygon(star_points(cx, cy, 53, 9, 4, 45), fill=GOLD_L)
    p.polygon(star_points(cx, cy, 44, 5, 4, 45), fill=(255, 255, 255))

    p.ring(cx, cy, 38, 38, 5, GOLD_L, opacity=0.95)
    p.ring(cx, cy, 56, 56, 3, (255, 240, 180), opacity=0.6)
    p.ring(cx, cy, 70, 70, 2, ORANGE, opacity=0.45)
    p.ellipse(cx, cy, 18, 18, fill=OUTLINE)
    p.ellipse(cx, cy, 14, 14, fill=radial(cx - 4, cy - 4, 20, 20,
                                         [(0, (255, 255, 255)), (0.5, GOLD_L), (1, GOLD)]))
    # 橙金火花
    rng = random.Random(7)
    for i in range(10):
        ang = i * 36 + rng.uniform(-10, 10)
        dist = rng.uniform(64, 96)
        r = rng.uniform(2.5, 4.5)
        a = math.radians(ang)
        px, py = cx + dist * math.cos(a), cy + dist * math.sin(a)
        p.polygon(star_ray(px, py, ang, r * 2.8, r * 1.3), fill=ORANGE_L, opacity=0.95)
    return p.render()


# ---------------------------------------------------------------- 反射命中
def draw_hit_reflect():
    """子弹从左射到镜面，产生冲击弧 + 向右反射光柱（独立特效层，不含镜面底图）。"""
    p = Painter(SIZE)
    cx, cy = CX, CY
    hx, hy = cx - 58, cy

    p.glow_ellipse(hx, hy, 46, 48, (255, 236, 150), blur=12, strength=0.95)
    # 冲击波弧（向右扩散）
    for r, w, op in ((34, 7, 0.95), (52, 5, 0.66), (70, 3.5, 0.4)):
        p.arc(hx, hy, r, -68, 68, w, (255, 246, 200), opacity=op, rx=r, ry=r * 1.15)
    # 反射光柱（向右，终点收在画布内，避免贴边裁切）
    p.glow_line([(cx - 20, cy), (cx + 98, cy)], 22, (120, 225, 255), blur=10, strength=0.8)
    p.polygon([(hx + 22, hy - 12), (cx + 96, hy - 28), (cx + 104, hy),
               (cx + 96, hy + 28), (hx + 22, hy + 12)], fill=(150, 235, 255), opacity=0.5)
    p.polygon([(hx + 26, hy - 5), (cx + 92, hy - 11), (cx + 98, hy),
               (cx + 92, hy + 11), (hx + 26, hy + 5)], fill=(255, 255, 255), opacity=0.88)
    # 命中星芒
    p.polygon(star_points(hx, hy, 34, 10, 4, 0), fill=OUTLINE)
    p.polygon(star_points(hx, hy, 28, 7, 4, 0), fill=(255, 246, 190))
    p.polygon(star_points(hx, hy, 15, 4.5, 4, 0), fill=(255, 255, 255))
    # 飞溅火花（向左反弹方向）
    for ang, dist, r in ((-140, 38, 5), (140, 38, 5), (-108, 48, 4), (108, 48, 4),
                         (-170, 52, 3), (170, 52, 3), (180, 54, 4)):
        a = math.radians(ang)
        px, py = hx + dist * math.cos(a), hy + dist * math.sin(a)
        p.polygon(star_ray(px, py, ang, r * 2.6, r * 1.2), fill=(255, 220, 130), opacity=0.95)
    return p.render()


# ---------------------------------------------------------------- 闪电命中
def draw_hit_chain():
    p = Painter(SIZE)
    cx, cy = CX, CY
    p.glow_ellipse(cx, cy, 62, 62, (170, 120, 255), blur=14, strength=0.9)
    rng = random.Random(42)
    for i in range(6):
        ang = i * 60 + rng.uniform(-8, 8)
        dist = rng.uniform(84, 102)
        a = math.radians(ang)
        end = (cx + dist * math.cos(a), cy + dist * math.sin(a))
        pts = jagged((cx, cy), end, segs=5, amp=9, rng=rng)
        p.glow_line(pts, 8, (160, 130, 255), blur=7, strength=0.8)
        p.stroke(pts, 9, PURPLE_D)
        p.stroke(pts, 5, PURPLE_L)
        p.stroke(pts, 2.2, (255, 255, 255))
        p.ellipse(end[0], end[1], 5, 5, fill=OUTLINE)
        p.ellipse(end[0], end[1], 3.5, 3.5, fill=PURPLE_L)
    p.ring(cx, cy, 30, 30, 4.5, PURPLE_L, opacity=0.95)
    p.ring(cx, cy, 46, 46, 2.5, (230, 210, 255), opacity=0.55)
    p.polygon(star_points(cx, cy, 32, 8, 4, 0), fill=OUTLINE)
    p.polygon(star_points(cx, cy, 26, 6, 4, 0), fill=(230, 210, 255))
    p.ellipse(cx, cy, 13, 13, fill=(255, 255, 255))
    return p.render()


# ---------------------------------------------------------------- 爆炸命中
def draw_hit_explosion():
    p = Painter(SIZE)
    cx, cy = CX, CY
    p.glow_ellipse(cx, cy, 80, 80, (255, 130, 40), blur=16, strength=0.9)

    # 外层尖刺火球
    p.polygon(star_points(cx, cy, 78, 52, 12, 12), fill=OUTLINE)
    p.polygon(star_points(cx, cy, 72, 46, 12, 12), fill=ORANGE_M)
    p.polygon(star_points(cx, cy, 60, 40, 12, 18), fill=ORANGE)
    p.ellipse(cx, cy, 44, 44, fill=ORANGE_L)
    p.ellipse(cx, cy, 30, 30, fill=(255, 240, 190))
    p.ellipse(cx, cy, 16, 16, fill=(255, 255, 255))

    p.ring(cx, cy, 70, 70, 3.5, ORANGE_L, opacity=0.75)
    p.ring(cx, cy, 86, 86, 2.5, ORANGE, opacity=0.45)
    # 溅射火星
    rng = random.Random(11)
    for i in range(12):
        ang = i * 30 + rng.uniform(-8, 8)
        dist = rng.uniform(76, 108)
        r = rng.uniform(2.5, 5)
        a = math.radians(ang)
        px, py = cx + dist * math.cos(a), cy + dist * math.sin(a)
        p.polygon(star_ray(px, py, ang, r * 2.8, r * 1.3), fill=ORANGE_L, opacity=0.95)
    return p.render()


def main():
    os.makedirs(OUT, exist_ok=True)
    outs = [
        ("hit_normal.png", draw_hit_normal()),
        ("hit_crit.png", draw_hit_crit()),
        ("hit_reflect.png", draw_hit_reflect()),
        ("hit_chain.png", draw_hit_chain()),
        ("hit_explosion.png", draw_hit_explosion()),
    ]
    for name, img in outs:
        path = os.path.join(OUT, name)
        save_png(img, path)
        print(os.path.relpath(path, ROOT), img.size)


if __name__ == "__main__":
    main()
