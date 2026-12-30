"""重新设计的三种俯视角反射镜（蓝/金/紫）+ 独立底座。
所有图形严格以画布中心 (128,128) 为旋转中心，底座与镜面同心。
输出到 assets/mirrors/ ：
  mirror_normal.png  普通反射镜（蓝色镜面）
  mirror_strong.png  强化反射镜（金色镜面）
  mirror_split.png   分裂反射镜（紫色镜面）
  mirror_base.png    独立旋转底座（不含镜面）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asset_lib import (Painter, radial, linear, lighten, darken,
                       star_points, rot_pts, save_png)
from gen_batch1 import (OUTLINE, ICE_D, ICE_M, ICE, ICE_L, ICE_W,
                        PURPLE_D, PURPLE_M, PURPLE, PURPLE_L,
                        GOLD_D, GOLD, GOLD_L)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "mirrors")
SIZE = 256
CX = CY = 128


# ---------------------------------------------------------------- 几何辅助
def ellipse_chord(cx, cy, rx, ry, angle_deg, offset):
    """椭圆内平行于 angle_deg 的弦（偏移 offset），返回两端点。用于镜面斜向高光。"""
    a = math.radians(angle_deg)
    dx, dy = math.cos(a), math.sin(a)
    nx, ny = -dy, dx
    px, py = cx + nx * offset, cy + ny * offset
    ox, oy = px - cx, py - cy
    A = (dx / rx) ** 2 + (dy / ry) ** 2
    B = 2 * (ox * dx / rx ** 2 + oy * dy / ry ** 2)
    C = (ox / rx) ** 2 + (oy / ry) ** 2 - 1.0
    disc = B * B - 4 * A * C
    if disc <= 0:
        return None
    t = math.sqrt(disc) / (2 * A)
    return (px - t * dx, py - t * dy), (px + t * dx, py + t * dy)


# ---------------------------------------------------------------- 底座
def _draw_base_v2(p, cx, cy, accent, accent_l, glow):
    """中心对称的圆形旋转底座（俯视角云台），圆心 = (cx, cy)。"""
    p.glow_ellipse(cx, cy, 96, 96, glow, blur=13, strength=0.45)

    # 外圈重装甲盘
    p.ellipse(cx, cy, 106, 106, fill=OUTLINE)
    p.ellipse(cx, cy, 99, 99, fill=radial(cx - 30, cy - 32, 132, 132,
                                         [(0, (58, 112, 188)), (0.62, (22, 64, 132)), (1, (10, 28, 68))]))
    p.ring(cx, cy, 96, 96, 4, accent, opacity=0.9)
    p.ring(cx, cy, 103, 103, 2, lighten(accent_l, 0.2), opacity=0.55)

    # 8 个圆周卡齿（每 45° 对称）
    for i in range(8):
        deg = i * 45 + 22.5
        a = math.radians(deg)
        px, py = cx + 92 * math.cos(a), cy + 92 * math.sin(a)
        pts = rot_pts([(px - 8, py - 5), (px + 8, py - 5), (px + 11, py),
                       (px + 8, py + 5), (px - 8, py + 5), (px - 11, py)], px, py, deg)
        p.polygon(pts, fill=(16, 40, 86))
        p.polygon(pts, fill=None, outline=OUTLINE, width=2.5)

    # 4 个方向刻度灯（上下左右对称）
    for i in range(4):
        a = math.radians(i * 90)
        px, py = cx + 99 * math.cos(a), cy + 99 * math.sin(a)
        p.ellipse(px, py, 9, 9, fill=OUTLINE)
        p.ellipse(px, py, 6, 6, fill=accent_l)
        p.ellipse(px - 1.8, py - 1.8, 2.2, 2.2, fill=(255, 255, 255), opacity=0.9)

    # 中层云台环
    p.ellipse(cx, cy, 78, 78, fill=OUTLINE)
    p.ellipse(cx, cy, 72, 72, fill=radial(cx - 14, cy - 16, 92, 92,
                                         [(0, lighten(accent, 0.28)), (0.42, (34, 86, 160)), (1, (12, 32, 74))]))
    p.ring(cx, cy, 68, 68, 3.5, accent_l, opacity=0.92)
    # 云台内环 8 个刻度（45° 对称）
    for i in range(8):
        a = math.radians(i * 45)
        p.stroke([(cx + 52 * math.cos(a), cy + 52 * math.sin(a)),
                  (cx + 63 * math.cos(a), cy + 63 * math.sin(a))],
                 4 if i % 2 == 0 else 2.5, accent_l, opacity=0.8 if i % 2 == 0 else 0.5)

    # 中心轴座（底盘）
    p.ellipse(cx, cy, 32, 32, fill=OUTLINE)
    p.ellipse(cx, cy, 27, 27, fill=radial(cx - 7, cy - 8, 36, 36,
                                         [(0, (226, 248, 255)), (0.5, accent), (1, darken(accent, 0.55))]))
    p.ring(cx, cy, 21, 21, 2.5, accent_l, opacity=0.95)


def _draw_hub(p, cx, cy, accent, accent_l, accent_d):
    """镜面中心旋转轴盖：中心对称，标识旋转中心。"""
    # 十字刻度（在轴盖下层）
    for a in (0, 90, 45, 135):
        r = 21 if a in (0, 90) else 15
        d = math.radians(a)
        p.stroke([(cx - r * math.cos(d), cy - r * math.sin(d)),
                  (cx + r * math.cos(d), cy + r * math.sin(d))], 2, OUTLINE, opacity=0.55)
    p.ellipse(cx, cy, 24, 24, fill=OUTLINE)
    p.ellipse(cx, cy, 19, 19, fill=radial(cx - 5, cy - 6, 26, 26,
                                         [(0, (255, 255, 255)), (0.42, accent_l), (0.8, accent), (1, accent_d)]))
    p.ring(cx, cy, 15, 15, 2.2, OUTLINE, opacity=0.75)
    p.ellipse(cx, cy, 9, 9, fill=(10, 26, 58))
    p.ellipse(cx, cy, 5, 5, fill=(255, 255, 255), opacity=0.96)


# ---------------------------------------------------------------- 反射镜
def _palette(kind):
    if kind == "normal":
        return dict(c_hi=ICE_W, c_mid=ICE, c_lo=ICE_M, c_deep=ICE_D,
                    accent=ICE, accent_l=ICE_L, accent_d=ICE_M, glow=(80, 200, 255))
    if kind == "strong":
        return dict(c_hi=(255, 252, 222), c_mid=GOLD, c_lo=(216, 142, 30), c_deep=GOLD_D,
                    accent=GOLD, accent_l=GOLD_L, accent_d=GOLD_D, glow=(255, 200, 70))
    return dict(c_hi=PURPLE_L, c_mid=PURPLE, c_lo=PURPLE_M, c_deep=PURPLE_D,
                accent=PURPLE, accent_l=PURPLE_L, accent_d=PURPLE_M, glow=(170, 100, 255))


def draw_mirror_base():
    """独立底座（含中心轴座，不含镜面）。"""
    p = Painter(SIZE)
    cx, cy = CX, CY
    _draw_base_v2(p, cx, cy, ICE, ICE_L, (80, 200, 255))
    # 中心轴座顶盖
    p.ellipse(cx, cy, 16, 16, fill=OUTLINE)
    p.ellipse(cx, cy, 12, 12, fill=radial(cx - 3, cy - 4, 16, 16,
                                         [(0, (255, 255, 255)), (0.5, ICE_L), (1, ICE)]))
    p.ellipse(cx - 3, cy - 3, 3, 3, fill=(255, 255, 255), opacity=0.95)
    return p.render()


def draw_mirror_v2(kind="normal"):
    pal = _palette(kind)
    c_hi, c_mid, c_lo, c_deep = pal["c_hi"], pal["c_mid"], pal["c_lo"], pal["c_deep"]
    accent, accent_l, accent_d = pal["accent"], pal["accent_l"], pal["accent_d"]
    p = Painter(SIZE)
    cx, cy = CX, CY

    # 1) 底座（圆心 = 画布中心）
    _draw_base_v2(p, cx, cy, accent, accent_l, pal["glow"])

    # 2) 4 条中心对称的支撑臂（45° 斜向，连接轴座与镜框背面）
    for i in range(4):
        a = math.radians(i * 90 + 45)
        x0, y0 = cx + 24 * math.cos(a), cy + 24 * math.sin(a)
        x1, y1 = cx + 64 * math.cos(a), cy + 64 * math.sin(a)
        p.stroke([(x0, y0), (x1, y1)], 12, OUTLINE)
        p.stroke([(x0, y0), (x1, y1)], 7, (46, 92, 156))
        p.stroke([(x0, y0), (x1, y1)], 2.5, accent_l, opacity=0.8)

    # 3) 镜框 + 镜面（椭圆以画布中心为圆心）
    rx, ry = 88, 56
    p.glow_ellipse(cx, cy, rx + 12, ry + 12, pal["glow"], blur=11, strength=0.55)

    p.ellipse(cx, cy, rx + 12, ry + 12, fill=OUTLINE)
    p.ellipse(cx, cy, rx + 7, ry + 7, fill=linear(
        (cx - 74, cy - 52), (cx + 74, cy + 52),
        [(0, lighten(accent_l, 0.25)), (0.28, accent), (0.66, accent_d), (1, darken(accent_d, 0.42))]))
    p.ring(cx, cy, rx + 3, ry + 3, 3.2, OUTLINE, opacity=0.9)

    # 镜面本体
    p.ellipse(cx, cy, rx, ry, fill=linear(
        (cx - 70, cy - 54), (cx + 70, cy + 54),
        [(0, (255, 255, 255)), (0.13, lighten(c_hi, 0.45)), (0.36, c_hi),
         (0.62, c_mid), (0.86, c_lo), (1, c_deep)]))
    # 镜面内缘反光
    p.ring(cx, cy, rx - 4, ry - 4, 2.5, (255, 255, 255), opacity=0.6)
    p.ring(cx, cy, rx - 1.5, ry - 1.5, 1.5, darken(c_deep, 0.25), opacity=0.55)

    # 斜向高光带（裁剪在椭圆内）
    for off, wdt, op in ((-30, 10, 0.55), (-12, 4, 0.82), (22, 5, 0.45), (40, 3, 0.28)):
        ch = ellipse_chord(cx, cy, rx - 8, ry - 6, -34, off)
        if ch:
            (x0, y0), (x1, y1) = ch
            p.stroke([(x0, y0), (x1, y1)], wdt, (255, 255, 255), opacity=op)
    # 镜面水平中线（反射中线）
    p.stroke([(cx - rx + 16, cy), (cx + rx - 16, cy)], 2, (255, 255, 255), opacity=0.35)

    # 类型专属纹样
    if kind == "strong":
        for sx, sy, r in ((cx - 42, cy - 14, 13), (cx + 46, cy + 12, 10), (cx - 12, cy + 22, 7)):
            p.polygon(star_points(sx, sy, r + 3, (r + 3) * 0.24, 4, 0), fill=accent_d, opacity=0.55)
            p.polygon(star_points(sx, sy, r, r * 0.24, 4, 0), fill=(255, 255, 255), opacity=0.95)
    elif kind == "split":
        # 分裂中线 + 两端向外箭头
        p.stroke([(cx, cy - ry + 10), (cx, cy + ry - 10)], 5, PURPLE_D, opacity=0.75)
        p.stroke([(cx, cy - ry + 10), (cx, cy + ry - 10)], 2, PURPLE_L, opacity=0.95)
        for tipx, basex in ((cx - 52, cx - 38), (cx + 52, cx + 38)):
            pts = [(basex, cy - 12), (tipx, cy), (basex, cy + 12)]
            p.stroke(pts, 6, PURPLE_D, opacity=0.8)
            p.stroke(pts, 3, PURPLE_L, opacity=0.95)
    else:
        p.polygon(star_points(cx - 34, cy - 16, 12, 3, 4, 0), fill=(255, 255, 255), opacity=0.9)
        p.polygon(star_points(cx + 40, cy + 14, 8, 2, 4, 0), fill=(255, 255, 255), opacity=0.8)

    # 4) 四向固定卡扣（上下左右，中心对称，骑在镜框上）
    for sx in (-1, 1):
        x = cx + sx * (rx + 4)
        p.rrect(x - 8, cy - 13, x + 8, cy + 13, 4, fill=OUTLINE)
        p.rrect(x - 5, cy - 10, x + 5, cy + 10, 3, fill=linear(
            (x - 5, 0), (x + 5, 0), [(0, accent), (0.45, accent_l), (1, accent_d)]))
        p.ellipse(x, cy, 3, 3, fill=OUTLINE)
    for sy in (-1, 1):
        y = cy + sy * (ry + 4)
        p.rrect(cx - 12, y - 7, cx + 12, y + 7, 4, fill=OUTLINE)
        p.rrect(cx - 9, y - 4, cx + 9, y + 4, 3, fill=linear(
            (cx - 9, 0), (cx + 9, 0), [(0, accent), (0.5, accent_l), (1, accent_d)]))
        p.ellipse(cx, y, 3, 3, fill=OUTLINE)

    # 5) 中心旋转轴盖（明确旋转中心，位于画布正中）
    _draw_hub(p, cx, cy, accent, accent_l, accent_d)

    return p.render()


def main():
    os.makedirs(OUT, exist_ok=True)
    outs = [
        ("mirror_base.png", draw_mirror_base()),
        ("mirror_normal.png", draw_mirror_v2("normal")),
        ("mirror_strong.png", draw_mirror_v2("strong")),
        ("mirror_split.png", draw_mirror_v2("split")),
    ]
    for name, img in outs:
        path = os.path.join(OUT, name)
        save_png(img, path)
        print(os.path.relpath(path, ROOT), img.size)


if __name__ == "__main__":
    main()
