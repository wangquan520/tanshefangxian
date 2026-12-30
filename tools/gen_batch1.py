"""第一批素材：炮塔、反射镜、子弹、怪物（独立透明 PNG）。"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asset_lib import (Painter, solid, radial, linear, mixc, lighten, darken,
                       star_points, star_ray, rot_pts, arc_pts,
                       outlined_poly, outlined_ellipse, save_png)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "game_assets")

# ---------------------------------------------------------------- 调色板
OUTLINE = (7, 16, 42)
ICE_D = (11, 40, 84)
ICE_M = (29, 111, 198)
ICE = (56, 182, 255)
ICE_L = (155, 232, 255)
ICE_W = (232, 251, 255)
PURPLE_D = (44, 18, 92)
PURPLE_M = (122, 62, 220)
PURPLE = (176, 107, 255)
PURPLE_L = (224, 196, 255)
ORANGE_D = (92, 28, 8)
ORANGE_M = (214, 98, 18)
ORANGE = (255, 138, 42)
ORANGE_L = (255, 210, 122)
GREEN_D = (12, 58, 28)
GREEN_M = (36, 150, 70)
GREEN = (88, 224, 106)
GREEN_L = (184, 255, 176)
GOLD_D = (110, 66, 6)
GOLD = (255, 204, 64)
GOLD_L = (255, 242, 176)


# ================================================================ 炮塔
def draw_tower(upgraded=False, firing=False, idle=False):
    p = Painter(512)
    s = 1.0
    cx, cy = 256, 256

    if upgraded:
        c_mid, c_hi, c_lo, c_glow = ICE_M, (90, 205, 255), ICE_D, (80, 200, 255)
        rim = GOLD
        rim_l = GOLD_L
    else:
        c_mid, c_hi, c_lo, c_glow = ICE_M, ICE, ICE_D, (60, 180, 255)
        rim = ICE_L
        rim_l = ICE_W

    p.glow_ellipse(cx, cy, 170, 170, c_glow, blur=26, strength=0.55)
    if firing:
        p.glow_ellipse(404, cy, 62, 44, (140, 230, 255), blur=16, strength=0.9)
    if idle:
        # 待机脉冲：底座外圈两层淡光环 + 中心能量点呼吸光
        p.glow_ring(cx, cy, 158, 5, (120, 215, 255), blur=9, strength=0.75)
        p.glow_ellipse(cx, cy, 42, 42, (150, 235, 255), blur=14, strength=0.6)
        p.ring(cx, cy, 160, 160, 3, (150, 228, 255), opacity=0.85)
        p.ring(cx, cy, 176, 176, 2, (120, 200, 255), opacity=0.45)

    # ---- 底座外环（深色重装甲盘 + 8 个支脚）
    p.ellipse(cx, cy, 168, 168, fill=OUTLINE)
    for i in range(8):
        a = math.radians(i * 45 + 22.5)
        px, py = cx + 150 * math.cos(a), cy + 150 * math.sin(a)
        pts = rot_pts([(px - 22, py - 14), (px + 22, py - 14), (px + 30, py), (px + 22, py + 14), (px - 22, py + 14), (px - 30, py)], px, py, i * 45 + 22.5)
        p.polygon(pts, fill=(18, 44, 92))
        p.polygon(pts, fill=None, outline=OUTLINE, width=5)

    p.ellipse(cx, cy, 152, 152, fill=radial(cx - 40, cy - 50, 190, 190, [(0, (42, 96, 172)), (0.65, (19, 54, 112)), (1, (10, 26, 60))]))
    p.ring(cx, cy, 151, 151, 7, OUTLINE)

    # ---- 环上 8 个铆钉灯
    for i in range(8):
        a = math.radians(i * 45)
        px, py = cx + 132 * math.cos(a), cy + 132 * math.sin(a)
        p.ellipse(px, py, 9, 9, fill=OUTLINE)
        p.ellipse(px, py, 6, 6, fill=c_hi)
        p.ellipse(px - 2, py - 2, 2.5, 2.5, fill=rim_l)

    # ---- 中层旋转平台（浅一圈，带切角）
    hex_mid = [(cx + 112 * math.cos(math.radians(i * 60 + 30)), cy + 112 * math.sin(math.radians(i * 60 + 30))) for i in range(6)]
    p.polygon(hex_mid, fill=OUTLINE)
    hex_in = [(cx + 104 * math.cos(math.radians(i * 60 + 30)), cy + 104 * math.sin(math.radians(i * 60 + 30))) for i in range(6)]
    p.polygon(hex_in, fill=linear((cx - 100, cy - 110), (cx + 100, cy + 110), [(0, (62, 130, 208)), (0.5, (26, 86, 164)), (1, (14, 42, 92))]))
    # 平台纹理线（六边形内圈）
    hex_in2 = [(cx + 88 * math.cos(math.radians(i * 60 + 30)), cy + 88 * math.sin(math.radians(i * 60 + 30))) for i in range(6)]
    p.polygon(hex_in2, fill=None, outline=(96, 170, 236), width=3)

    # ---- 圆盘主体
    p.ellipse(cx, cy, 92, 92, fill=OUTLINE)
    p.ellipse(cx, cy, 84, 84, fill=radial(cx - 26, cy - 30, 120, 120, [(0, lighten(c_hi, 0.35)), (0.55, c_mid), (1, c_lo)]))
    p.ring(cx, cy, 80, 80, 4, rim, opacity=0.9)

    # ---- 能量槽（4 个扇形口）
    for i in range(4):
        a0 = i * 90 + 20
        pts = arc_pts(cx, cy, 66, a0, a0 + 50, 12) + arc_pts(cx, cy, 48, a0 + 50, a0, 12)
        p.polygon(pts, fill=(9, 28, 62))
        pts2 = arc_pts(cx, cy, 64, a0 + 4, a0 + 46, 12) + arc_pts(cx, cy, 50, a0 + 46, a0 + 4, 12)
        p.polygon(pts2, fill=c_hi, opacity=0.95)
        if upgraded:
            pts3 = arc_pts(cx, cy, 60, a0 + 10, a0 + 40, 10) + arc_pts(cx, cy, 54, a0 + 40, a0 + 10, 10)
            p.polygon(pts3, fill=rim_l, opacity=0.9)

    # ---- 炮管（沿 +x），先画炮管再画中心轴承盖
    if upgraded:
        bar_y, bar_w, tip_x = 256, 30, 236
        # 双层炮管 + 能量副管
        p.polygon([(256, bar_y - 46), (tip_x, bar_y - 40), (tip_x, bar_y + 40), (256, bar_y + 46)], fill=OUTLINE)
        p.polygon([(256, bar_y - 38), (tip_x - 6, bar_y - 33), (tip_x - 6, bar_y - 14), (256, bar_y - 16)], fill=(70, 140, 214))
        p.polygon([(256, bar_y + 16), (tip_x - 6, bar_y + 14), (tip_x - 6, bar_y + 33), (256, bar_y + 38)], fill=(30, 80, 150))
        # 中心主管
        p.polygon([(256, bar_y - 14), (tip_x - 4, bar_y - 12), (tip_x - 4, bar_y + 12), (256, bar_y + 14)], fill=linear((0, bar_y - 12), (0, bar_y + 12), [(0, lighten(c_hi, 0.3)), (0.5, c_hi), (1, c_mid)]))
        # 炮管中线高光
        p.stroke([(270, bar_y - 6), (tip_x - 14, bar_y - 5)], 4, rim_l, opacity=0.8)
        # 金/亮色箍
        for x in (300, 372, 440):
            p.polygon([(x - 6, bar_y - 36), (x + 10, bar_y - 34), (x + 10, bar_y + 34), (x - 6, bar_y + 36)], fill=(96, 66, 18), opacity=0.0)
            p.rrect(x - 8, bar_y - 38, x + 8, bar_y + 38, 5, fill=GOLD_D)
            p.rrect(x - 6, bar_y - 34, x + 4, bar_y + 34, 4, fill=GOLD)
            p.rrect(x - 4, bar_y - 30, x, bar_y + 30, 2, fill=GOLD_L)
        # 炮口
        p.rrect(tip_x - 14, bar_y - 46, tip_x + 8, bar_y + 46, 10, fill=OUTLINE)
        p.rrect(tip_x - 10, bar_y - 40, tip_x + 4, bar_y + 40, 8, fill=linear((0, bar_y - 40), (0, bar_y + 40), [(0, GOLD_L), (0.5, GOLD), (1, GOLD_D)]))
        p.ellipse(tip_x - 2, bar_y, 11, 26, fill=(9, 22, 52))
        p.ellipse(tip_x - 2, bar_y, 6, 17, fill=c_hi)
        if firing:
            p.ellipse(tip_x + 10, bar_y, 26, 18, fill=(200, 245, 255))
            p.ellipse(tip_x + 10, bar_y, 12, 8, fill=(255, 255, 255))
            for a in (-34, 0, 34):
                p.polygon(star_ray(tip_x + 16, bar_y, a, 56, 13), fill=(255, 240, 170))
        # 副炮口（上下两个小管）
        for sy in (-1, 1):
            yy = bar_y + sy * 28
            p.ellipse(492 if False else 466, yy, 7, 7, fill=(9, 22, 52))
            p.ellipse(466, yy, 4, 4, fill=c_hi)
    else:
        bar_y, tip_x = 256, 238
        p.polygon([(256, bar_y - 38), (tip_x, bar_y - 32), (tip_x, bar_y + 32), (256, bar_y + 38)], fill=OUTLINE)
        p.polygon([(256, bar_y - 30), (tip_x - 6, bar_y - 26), (tip_x - 6, bar_y - 12), (256, bar_y - 14)], fill=(66, 134, 210))
        p.polygon([(256, bar_y + 14), (tip_x - 6, bar_y + 12), (tip_x - 6, bar_y + 26), (256, bar_y + 30)], fill=(28, 78, 148))
        p.polygon([(256, bar_y - 12), (tip_x - 4, bar_y - 10), (tip_x - 4, bar_y + 10), (256, bar_y + 12)], fill=linear((0, bar_y - 12), (0, bar_y + 12), [(0, lighten(ICE, 0.3)), (0.5, ICE), (1, ICE_M)]))
        p.stroke([(270, bar_y - 5), (tip_x - 14, bar_y - 4)], 4, ICE_W, opacity=0.8)
        for x in (318, 390):
            p.rrect(x - 7, bar_y - 32, x + 7, bar_y + 32, 5, fill=ICE_D)
            p.rrect(x - 5, bar_y - 28, x + 3, bar_y + 28, 4, fill=(74, 150, 220))
            p.rrect(x - 3, bar_y - 24, x, bar_y + 24, 2, fill=ICE_L)
        p.rrect(tip_x - 12, bar_y - 40, tip_x + 8, bar_y + 40, 9, fill=OUTLINE)
        p.rrect(tip_x - 8, bar_y - 34, tip_x + 4, bar_y + 34, 7, fill=linear((0, bar_y - 34), (0, bar_y + 34), [(0, ICE_L), (0.5, ICE), (1, ICE_M)]))
        p.ellipse(tip_x - 2, bar_y, 10, 22, fill=(9, 22, 52))
        p.ellipse(tip_x - 2, bar_y, 6, 14, fill=ICE_L)
        if firing:
            p.ellipse(tip_x + 10, bar_y, 24, 16, fill=(180, 240, 255))
            p.ellipse(tip_x + 10, bar_y, 11, 7, fill=(255, 255, 255))
            p.glow_ellipse(tip_x + 10, bar_y, 30, 22, (140, 230, 255), blur=10, strength=0.6)
            for a in (-30, 0, 30):
                p.polygon(star_ray(tip_x + 14, bar_y, a, 44, 11), fill=(255, 240, 170))

    # ---- 中心轴承盖
    p.ellipse(cx, cy, 54, 54, fill=OUTLINE)
    p.ellipse(cx, cy, 48, 48, fill=radial(cx - 14, cy - 16, 66, 66, [(0, lighten(c_hi, 0.4)), (0.6, c_mid), (1, c_lo)]))
    p.ring(cx, cy, 44, 44, 3.5, rim_l, opacity=0.95)
    p.ellipse(cx, cy, 30, 30, fill=(9, 24, 56))
    p.ellipse(cx, cy, 24, 24, fill=radial(cx - 6, cy - 8, 34, 34, [(0, (255, 255, 255)), (0.45, c_hi), (1, c_mid)]))
    p.ellipse(cx - 8, cy - 10, 8, 6, fill=(255, 255, 255), opacity=0.85)

    # 升级形态额外：顶部/底部能量天线 + 星标
    if upgraded:
        for sy in (-1, 1):
            yy = cy + sy * 150
            pts = [(cx, yy - sy * 34), (cx + 18, yy - sy * 8), (cx, yy + sy * 18), (cx - 18, yy - sy * 8)]
            p.polygon(pts, fill=OUTLINE)
            pts2 = [(cx, yy - sy * 26), (cx + 11, yy - sy * 6), (cx, yy + sy * 12), (cx - 11, yy - sy * 6)]
            p.polygon(pts2, fill=GOLD_L)
            p.polygon(star_ray(cx, yy, 0 if sy < 0 else 0, 4, 4), fill=GOLD, opacity=0.0)

    return p.render()


def draw_tower_glow():
    """炮塔攻击口发光特效（独立叠加层，透明底；炮口位于 (236, 256)）。"""
    p = Painter(512)
    gx, gy = 236, 256
    p.glow_ellipse(gx, gy, 64, 44, (140, 230, 255), blur=18, strength=0.95)
    # 多层光圈
    p.ellipse(gx, gy, 40, 30, fill=(90, 200, 255), opacity=0.35)
    p.ring(gx, gy, 36, 28, 4, (190, 240, 255), opacity=0.9)
    p.ring(gx, gy, 22, 17, 3, (255, 255, 255), opacity=0.95)
    p.ellipse(gx, gy, 12, 9, fill=(255, 255, 255), opacity=0.95)
    # 星芒
    for ang, ln, w in ((0, 74, 16), (90, 40, 10), (270, 40, 10), (180, 26, 8)):
        p.polygon(star_ray(gx, gy, ang, ln, w, back=0.22), fill=(255, 240, 170), opacity=0.9)
        p.polygon(star_ray(gx, gy, ang, ln * 0.62, w * 0.45, back=0.22), fill=(255, 255, 255))
    # 散射小光点
    for ang, dist, r in ((-40, 62, 5), (40, 62, 5), (-70, 52, 3.5), (70, 52, 3.5), (0, 88, 4)):
        a = math.radians(ang)
        px, py = gx + dist * math.cos(a), gy + dist * math.sin(a)
        p.ellipse(px, py, r, r, fill=(190, 245, 255), opacity=0.9)
    return p.render()


# ================================================================ 反射镜
def _draw_mirror_base(p, cx, cy):
    """反射镜底座（可被镜面覆盖或独立输出）。"""
    p.ellipse(cx, cy, 46, 46, fill=OUTLINE)
    p.ellipse(cx, cy, 39, 39, fill=radial(cx, cy, 40, 40, [(0, (54, 118, 194)), (0.7, (22, 68, 138)), (1, (12, 34, 78))]))
    p.ring(cx, cy, 34, 34, 4, ICE_L, opacity=0.95)
    p.ellipse(cx, cy, 20, 20, fill=(9, 24, 56))
    p.ellipse(cx, cy, 14, 14, fill=radial(cx, cy, 16, 16, [(0, (220, 248, 255)), (0.6, ICE), (1, ICE_M)]))
    # 底座 4 个方向刻度
    for i in range(4):
        a = math.radians(i * 90)
        p.stroke([(cx + 26 * math.cos(a), cy + 26 * math.sin(a)), (cx + 32 * math.cos(a), cy + 32 * math.sin(a))], 4, ICE_L, opacity=0.9)
    # 4 个固定螺栓
    for i in range(4):
        a = math.radians(i * 90 + 45)
        px, py = cx + 39 * math.cos(a), cy + 39 * math.sin(a)
        p.ellipse(px, py, 5, 5, fill=OUTLINE)
        p.ellipse(px, py, 3, 3, fill=ICE_L, opacity=0.9)


def draw_mirror_base():
    """只输出底座（不含镜面），用于镜面单独旋转/替换。"""
    p = Painter(256)
    cx, cy = 128, 128
    p.glow_ellipse(cx, cy, 52, 52, (70, 180, 255), blur=12, strength=0.55)
    _draw_mirror_base(p, cx, cy)
    # 底座上表面环形纹理
    p.ring(cx, cy, 27, 27, 2.5, (120, 190, 240), opacity=0.55)
    return p.render()


def draw_mirror_active():
    """反射镜激活状态：normal 镜面 + 能量光环与弧线。"""
    img = draw_mirror("normal")
    p = Painter(256)
    cx, cy = 128, 128
    # 镜面两端能量弧（不遮挡镜面主体）
    for sx, a0, a1 in ((cx - 104, 150, 210), (cx + 104, -30, 30)):
        p.arc(sx, cy, 44, a0 if sx < cx else -25, a1 if sx < cx else 25, 5, (150, 235, 255), opacity=0.9)
        p.arc(sx, cy, 54, (a0 + 12) if sx < cx else -17, (a1 - 12) if sx < cx else 17, 3, (255, 255, 255), opacity=0.7)
    # 上下反射光晕线
    p.stroke([(cx - 88, cy - 26), (cx + 88, cy - 26)], 3, (190, 240, 255), opacity=0.8)
    p.stroke([(cx - 88, cy + 26), (cx + 88, cy + 26)], 3, (190, 240, 255), opacity=0.8)
    # 高亮星点
    for px, py, r in ((cx, cy - 30, 12), (cx - 66, cy, 7), (cx + 66, cy, 7)):
        p.polygon(star_points(px, py, r, r * 0.28, 4, 0), fill=(255, 255, 255), opacity=0.95)
    # 底座激活光环
    p.glow_ring(cx, cy, 40, 6, (140, 230, 255), blur=8, strength=0.8)
    p.ring(cx, cy, 40, 40, 4, (200, 245, 255), opacity=0.9)
    layer = p.render()
    from PIL import Image
    return Image.alpha_composite(layer, img)


def draw_mirror_hit():
    """反射镜受击 / 反射特效：镜面位置上的冲击弧 + 火花（独立特效层）。"""
    p = Painter(256)
    cx, cy = 128, 128
    # 命中点位于镜面左侧（子弹从左射来）；整体内收，避免左侧火花被 256 画布裁切
    hx, hy = cx - 62, cy
    p.glow_ellipse(hx, hy, 38, 42, (255, 236, 150), blur=10, strength=0.95)
    # 冲击波弧（向右侧扩散）
    for r, w, op in ((34, 7, 0.95), (50, 5, 0.65), (66, 3.5, 0.4)):
        p.arc(hx, hy, r, -68, 68, w, (255, 246, 200), opacity=op, rx=r, ry=r * 1.15)
    # 反射光柱（从镜面向右）
    p.polygon([(hx + 26, hy - 12), (cx + 84, hy - 28), (cx + 92, hy), (cx + 84, hy + 28), (hx + 26, hy + 12)], fill=(150, 235, 255), opacity=0.5)
    p.polygon([(hx + 30, hy - 5), (cx + 80, hy - 11), (cx + 86, hy), (cx + 80, hy + 11), (hx + 30, hy + 5)], fill=(255, 255, 255), opacity=0.85)
    # 命中火花
    p.polygon(star_points(hx, hy, 30, 9, 4, 0), fill=OUTLINE)
    p.polygon(star_points(hx, hy, 24, 6, 4, 0), fill=(255, 246, 190))
    p.polygon(star_points(hx, hy, 13, 4, 4, 0), fill=(255, 255, 255))
    # 飞溅小火花
    for ang, dist, r in ((-140, 38, 5), (140, 38, 5), (-108, 48, 4), (108, 48, 4), (-170, 52, 3), (170, 52, 3)):
        a = math.radians(ang)
        px, py = hx + dist * math.cos(a), hy + dist * math.sin(a)
        p.polygon(star_ray(px, py, ang, r * 2.6, r * 1.2), fill=(255, 220, 130), opacity=0.95)
    return p.render()


def draw_mirror(kind="normal"):
    p = Painter(256)
    cx, cy = 128, 128

    if kind == "normal":
        c_hi, c_mid, c_lo, c_glow = ICE_W, ICE, ICE_M, (80, 200, 255)
        rim = ICE_L
    elif kind == "strong":
        c_hi, c_mid, c_lo, c_glow = (255, 255, 255), (120, 225, 255), (40, 140, 230), (140, 230, 255)
        rim = GOLD
    else:  # split
        c_hi, c_mid, c_lo, c_glow = PURPLE_L, PURPLE, PURPLE_M, (170, 100, 255)
        rim = PURPLE_L

    p.glow_ellipse(cx, cy, 118, 40, c_glow, blur=14, strength=0.6)

    # ---- 底座（中心对称圆环，旋转不偏移；使用独立底座函数）
    _draw_mirror_base(p, cx, cy)
    p.ring(cx, cy, 34, 34, 4, rim, opacity=0.95)
    p.ellipse(cx, cy, 14, 14, fill=radial(cx, cy, 16, 16, [(0, lighten(c_hi, 0.2)), (0.6, c_mid), (1, c_lo)]))

    # ---- 镜面主体（水平，居中，旋转中心=画布中心）
    half_l, half_t = 104, 15
    x0, x1 = cx - half_l, cx + half_l
    y0, y1 = cy - half_t, cy + half_t

    # 外轮廓（深色）
    p.rrect(x0 - 10, y0 - 10, x1 + 10, y1 + 10, 16, fill=OUTLINE)
    # 端帽
    for sx in (x0, x1):
        ex = sx - 14 if sx == x0 else sx + 14
        cap = [(ex, cy - 24), (ex + (16 if sx == x0 else -16), cy), (ex, cy + 24), (ex + (-24 if sx == x0 else 24), cy)]
        cap_o = [(ex + (-8 if sx == x0 else 8), cy - 32), (ex + (22 if sx == x0 else -22), cy), (ex + (-8 if sx == x0 else 8), cy + 32), (ex + (-30 if sx == x0 else 30), cy)]
        p.polygon(cap_o, fill=OUTLINE)
        p.polygon(cap, fill=rim if kind != "strong" else GOLD)
        p.polygon([(ex, cy - 14), (ex + (8 if sx == x0 else -8), cy), (ex, cy + 14), (ex + (-12 if sx == x0 else 12), cy)], fill=(255, 255, 255), opacity=0.9 if kind != "strong" else 0.95)
        if kind == "split":
            # 两端分叉小箭头
            for sy in (-1, 1):
                ax = ex + (-26 if sx == x0 else 26)
                ay = cy + sy * 26
                p.polygon([(ax, ay - sy * 10), (ax + (-9 if sx == x0 else 9), ay), (ax, ay + sy * 10), (ax + (9 if sx == x0 else -9), ay)], fill=OUTLINE)
                p.polygon([(ax, ay - sy * 5), (ax + (-4 if sx == x0 else 4), ay), (ax, ay + sy * 5), (ax + (4 if sx == x0 else -4), ay)], fill=PURPLE_L)

    # 镜面（亮色渐变：上亮下深）
    p.rrect(x0, y0, x1, y1, 9, fill=linear((0, y0), (0, y1), [(0, (255, 255, 255)), (0.22, lighten(c_mid, 0.55)), (0.55, c_mid), (1, c_lo)]))
    # 镜面内部高光条
    p.rrect(x0 + 10, y0 + 3, x1 - 10, y0 + 7, 3, fill=(255, 255, 255), opacity=0.9)
    p.rrect(x0 + 22, y1 - 8, x1 - 22, y1 - 5, 2, fill=(255, 255, 255), opacity=0.45)
    # 镜面中线（反射线）
    if kind == "split":
        p.stroke([(cx, y0 + 2), (cx, y1 - 2)], 4, PURPLE_D, opacity=0.85)
        p.stroke([(cx, y0 + 2), (cx, y1 - 2)], 2, PURPLE_L, opacity=0.9)
        for k in (-1, 1):
            px = cx + k * 34
            p.polygon([(px, y0 + 4), (px + 7, cy), (px, y1 - 4), (px - 7, cy)], fill=PURPLE_L, opacity=0.85)
    elif kind == "strong":
        # 强化：金色内嵌条 + 两处闪光
        p.rrect(x0 + 14, cy - 3, x1 - 14, cy + 3, 3, fill=GOLD, opacity=0.85)
        p.rrect(x0 + 18, cy - 1.5, x1 - 18, cy + 1.5, 2, fill=GOLD_L, opacity=0.9)
        for px in (cx - 52, cx + 52):
            p.polygon(star_points(px, cy - 4, 11, 3.2, 4, 0), fill=(255, 255, 255))
        p.polygon(star_points(cx, cy - 4, 14, 4, 4, 0), fill=(255, 255, 255))
    else:
        p.rrect(x0 + 14, cy - 2, x1 - 14, cy + 2, 2, fill=ICE_W, opacity=0.75)
        p.polygon(star_points(cx, cy - 4, 10, 3, 4, 0), fill=(255, 255, 255), opacity=0.9)

    # 镜面上下细描边
    p.stroke([(x0 + 6, y0), (x1 - 6, y0)], 3.5, OUTLINE, opacity=0.85)
    p.stroke([(x0 + 6, y1), (x1 - 6, y1)], 3.5, OUTLINE, opacity=0.85)

    return p.render()


# ================================================================ 子弹
def draw_bullet(kind="normal"):
    p = Painter(128)
    cx, cy = 64, 64

    if kind == "normal":
        p.glow_ellipse(cx - 4, cy, 34, 22, (80, 200, 255), blur=8, strength=0.75)
        # 拖尾
        p.polygon([(cx - 46, cy), (cx - 8, cy - 13), (cx + 4, cy - 14), (cx + 4, cy + 14), (cx - 8, cy + 13)], fill=(90, 205, 255), opacity=0.55)
        p.polygon([(cx - 30, cy), (cx - 6, cy - 7), (cx + 4, cy - 7), (cx + 4, cy + 7), (cx - 6, cy + 7)], fill=(220, 250, 255), opacity=0.8)
        p.ellipse(cx + 4, cy, 24, 24, fill=OUTLINE)
        p.ellipse(cx + 4, cy, 20, 20, fill=radial(cx + 10, cy, 26, 26, [(0, (255, 255, 255)), (0.4, ICE_L), (0.8, ICE), (1, ICE_M)]))
        p.ellipse(cx + 10, cy - 3, 10, 8, fill=(255, 255, 255), opacity=0.95)
        # 前向亮尖
        p.polygon([(cx + 22, cy), (cx + 8, cy - 9), (cx + 8, cy + 9)], fill=(255, 255, 255), opacity=0.92)

    elif kind == "pierce":
        p.glow_ellipse(cx - 8, cy, 40, 12, (140, 230, 255), blur=7, strength=0.7)
        # 速度线
        for dy, ln in ((-13, 24), (13, 24), (-6, 40), (6, 40)):
            p.stroke([(cx - 54 - (ln - 24) * 0.2, cy + dy), (cx - 54 + ln, cy + dy)], 4, ICE_L, opacity=0.8)
        # 梭形弹体（尖头向右）
        body = [(cx + 56, cy), (cx + 20, cy - 15), (cx - 20, cy - 15), (cx - 44, cy), (cx - 20, cy + 15), (cx + 20, cy + 15)]
        p.polygon(body, fill=OUTLINE)
        body2 = [(cx + 48, cy), (cx + 18, cy - 10), (cx - 18, cy - 10), (cx - 36, cy), (cx - 18, cy + 10), (cx + 18, cy + 10)]
        p.polygon(body2, fill=linear((0, cy - 10), (0, cy + 10), [(0, (255, 255, 255)), (0.45, ICE_L), (0.55, ICE), (1, ICE_M)]))
        p.polygon([(cx + 44, cy), (cx + 16, cy - 4), (cx - 10, cy - 4), (cx - 10, cy + 4), (cx + 16, cy + 4)], fill=(255, 255, 255), opacity=0.95)
        p.stroke([(cx - 14, cy - 10), (cx - 14, cy + 10)], 3, ICE_M, opacity=0.8)
        p.stroke([(cx + 10, cy - 10), (cx + 10, cy + 10)], 3, ICE_M, opacity=0.8)

    elif kind == "split":
        p.glow_ellipse(cx, cy, 36, 28, (170, 100, 255), blur=9, strength=0.65)
        # 三个小弹（前主弹 + 斜向分离弹）
        def mini(mx, my, r, ang=0):
            p.ellipse(mx, my, r + 3.5, r + 3.5, fill=OUTLINE)
            p.ellipse(mx, my, r, r, fill=radial(mx + 2, my - 2, r * 1.2, r * 1.2, [(0, (255, 255, 255)), (0.45, PURPLE_L), (0.85, PURPLE), (1, PURPLE_M)]))
            p.polygon(star_ray(mx, my, ang, r + 12, r * 0.8), fill=(230, 200, 255), opacity=0.9)
        mini(cx + 24, cy, 14, 0)
        mini(cx - 14, cy - 26, 10, -38)
        mini(cx - 14, cy + 26, 10, 38)
        # 分裂连接线
        p.stroke([(cx + 10, cy), (cx - 10, cy - 20)], 3, PURPLE_L, opacity=0.8)
        p.stroke([(cx + 10, cy), (cx - 10, cy + 20)], 3, PURPLE_L, opacity=0.8)

    elif kind == "explosive":
        p.glow_ellipse(cx + 6, cy, 36, 36, (255, 140, 50), blur=9, strength=0.8)
        # 尾焰
        p.polygon([(cx - 54, cy), (cx - 12, cy - 12), (cx, cy - 14), (cx, cy + 14), (cx - 12, cy + 12)], fill=(255, 170, 60), opacity=0.6)
        p.polygon([(cx - 34, cy), (cx - 8, cy - 6), (cx, cy - 7), (cx, cy + 7), (cx - 8, cy + 6)], fill=(255, 240, 180), opacity=0.85)
        p.ellipse(cx + 8, cy, 27, 27, fill=OUTLINE)
        p.ellipse(cx + 8, cy, 23, 23, fill=radial(cx + 14, cy - 4, 28, 28, [(0, (255, 250, 220)), (0.35, ORANGE_L), (0.75, ORANGE), (1, ORANGE_M)]))
        # 弹体上的引信圆环 / 十字纹
        p.ring(cx + 8, cy, 15, 15, 3.5, ORANGE_D, opacity=0.65)
        p.ellipse(cx + 14, cy - 4, 8, 6, fill=(255, 255, 255), opacity=0.9)
        p.polygon([(cx + 28, cy), (cx + 12, cy - 10), (cx + 12, cy + 10)], fill=(255, 255, 255), opacity=0.9)

    elif kind == "chain":
        p.glow_ellipse(cx + 14, cy, 30, 26, (150, 130, 255), blur=9, strength=0.8)
        # 锯齿闪电拖尾
        bolt = [(cx - 52, cy + 16), (cx - 38, cy - 8), (cx - 25, cy + 10), (cx - 12, cy - 12), (cx + 2, cy + 4)]
        p.stroke(bolt, 12, OUTLINE)
        p.stroke(bolt, 7, (190, 170, 255))
        p.stroke(bolt, 3, (255, 255, 255))
        bolt2 = [(cx - 46, cy - 18), (cx - 33, cy - 4), (cx - 20, cy - 20), (cx - 6, cy - 10)]
        p.stroke(bolt2, 8, OUTLINE)
        p.stroke(bolt2, 4.5, (190, 170, 255))
        p.stroke(bolt2, 2, (255, 255, 255))
        # 弹体（紫蓝）
        p.ellipse(cx + 18, cy, 24, 24, fill=OUTLINE)
        p.ellipse(cx + 18, cy, 20, 20, fill=radial(cx + 24, cy - 2, 26, 26, [(0, (255, 255, 255)), (0.4, PURPLE_L), (0.8, (128, 150, 255)), (1, PURPLE_M)]))
        p.ellipse(cx + 24, cy - 3, 9, 7, fill=(255, 255, 255), opacity=0.95)
        p.polygon([(cx + 38, cy), (cx + 22, cy - 9), (cx + 22, cy + 9)], fill=(255, 255, 255), opacity=0.9)

    elif kind == "crit":
        p.glow_ellipse(cx + 4, cy, 36, 40, (255, 190, 60), blur=10, strength=0.85)
        # 4 道锐芒（菱形星）；向右的箭芒收短 8px，避免超出 128 画布
        for ang, ln, w in ((0, 52, 16), (90, 44, 12), (180, 40, 12), (270, 44, 12)):
            p.polygon(star_ray(cx + 8, cy, ang, ln, w, back=0.28), fill=OUTLINE)
        for ang, ln, w in ((0, 46, 9), (90, 38, 7), (180, 34, 7), (270, 38, 7)):
            p.polygon(star_ray(cx + 8, cy, ang, ln, w, back=0.28), fill=GOLD)
        for ang, ln, w in ((0, 40, 4), (90, 32, 3), (180, 28, 3), (270, 32, 3)):
            p.polygon(star_ray(cx + 8, cy, ang, ln, w, back=0.28), fill=(255, 255, 255))
        p.ellipse(cx + 8, cy, 21, 21, fill=OUTLINE)
        p.ellipse(cx + 8, cy, 17, 17, fill=radial(cx + 12, cy - 2, 22, 22, [(0, (255, 255, 255)), (0.4, GOLD_L), (0.85, GOLD), (1, (214, 120, 30))]))
        p.ellipse(cx + 12, cy - 4, 7, 6, fill=(255, 255, 255), opacity=0.95)

    else:  # multi
        p.glow_ellipse(cx - 4, cy, 34, 34, (80, 200, 255), blur=9, strength=0.65)
        def one(mx, my, r, ang):
            p.polygon(star_ray(mx, my, 180, r + 22, r * 1.3), fill=(110, 210, 255), opacity=0.55)
            p.ellipse(mx, my, r + 4, r + 4, fill=OUTLINE)
            p.ellipse(mx, my, r, r, fill=radial(mx + 3, my - 2, r * 1.3, r * 1.3, [(0, (255, 255, 255)), (0.42, ICE_L), (0.85, ICE), (1, ICE_M)]))
            p.polygon(star_ray(mx, my, ang, r + 10, r * 0.85), fill=(255, 255, 255), opacity=0.95)
            p.ellipse(mx + 3, my - 2, r * 0.42, r * 0.36, fill=(255, 255, 255), opacity=0.95)
        one(cx + 14, cy, 15, 0)
        one(cx - 14, cy - 29, 13, 0)
        one(cx - 14, cy + 29, 13, 0)

    return p.render()


# ================================================================ 怪物
def draw_enemy_normal():
    p = Painter(256)
    cx, cy = 128, 128
    p.glow_ellipse(cx, cy + 6, 84, 78, (80, 230, 110), blur=16, strength=0.45)

    # 小脚
    for sx in (-1, 1):
        px = cx + sx * 46
        p.ellipse(px, cy + 70, 26, 18, fill=OUTLINE)
        p.ellipse(px, cy + 69, 21, 13, fill=GREEN_M)

    # 触角
    p.stroke([(cx, cy - 66), (cx, cy - 92)], 9, OUTLINE)
    p.stroke([(cx, cy - 66), (cx, cy - 92)], 4.5, GREEN_M)
    p.ellipse(cx, cy - 96, 13, 13, fill=OUTLINE)
    p.ellipse(cx, cy - 96, 9, 9, fill=radial(cx - 2, cy - 98, 11, 11, [(0, (255, 255, 255)), (0.5, GREEN_L), (1, GREEN)]))

    # 身体（圆润软体）
    p.ellipse(cx, cy + 4, 88, 80, fill=OUTLINE)
    p.ellipse(cx, cy + 4, 80, 72, fill=radial(cx - 26, cy - 28, 110, 110, [(0, lighten(GREEN, 0.45)), (0.45, GREEN), (0.82, GREEN_M), (1, GREEN_D)]))
    # 肚皮亮区
    p.ellipse(cx, cy + 36, 46, 30, fill=GREEN_L, opacity=0.4)
    # 顶部高光
    p.ellipse(cx - 30, cy - 34, 20, 10, fill=(255, 255, 255), opacity=0.55)

    # 眼睛（2 只大白眼）
    for sx in (-1, 1):
        ex = cx + sx * 32
        ey = cy - 6
        p.ellipse(ex, ey, 25, 27, fill=OUTLINE)
        p.ellipse(ex, ey, 20, 22, fill=(255, 255, 255))
        p.ellipse(ex + sx * 3, ey + 2, 11, 13, fill=(10, 26, 44))
        p.ellipse(ex + sx * 3 - 4, ey - 3, 4.5, 4, fill=(255, 255, 255))
    # 眉毛（坏笑感）
    p.stroke([(cx - 52, cy - 36), (cx - 20, cy - 30)], 7, OUTLINE)
    p.stroke([(cx + 52, cy - 36), (cx + 20, cy - 30)], 7, OUTLINE)

    # 嘴
    p.arc(cx, cy + 22, 22, 20, 160, 7, OUTLINE)
    p.arc(cx, cy + 24, 14, 25, 155, 5, (20, 80, 40))

    # 身上斑点
    for (dx, dy, r) in ((-56, 18, 8), (58, 24, 7), (46, -32, 6)):
        p.ellipse(cx + dx, cy + dy, r, r, fill=GREEN_L, opacity=0.65)

    return p.render()


def draw_enemy_fast():
    p = Painter(256)
    cx, cy = 128, 132
    p.glow_ellipse(cx, cy, 70, 84, (170, 100, 255), blur=14, strength=0.45)

    # 速度尾迹（向右下方/左下方？快速怪物朝下（向终点）—— 面朝上还是下？俯视从上方来、向下走。让它朝上，尾迹在下方）
    for sx in (-1, 1):
        p.polygon([(cx + sx * 22, cy + 40), (cx + sx * 58, cy + 108), (cx + sx * 6, cy + 74)], fill=OUTLINE)
        p.polygon([(cx + sx * 22, cy + 46), (cx + sx * 50, cy + 98), (cx + sx * 10, cy + 72)], fill=PURPLE, opacity=0.85)

    # 流线型身体（水滴，尖头朝上）
    body = [(cx, cy - 98), (cx + 56, cy - 24), (cx + 66, cy + 26), (cx + 40, cy + 76), (cx, cy + 90), (cx - 40, cy + 76), (cx - 66, cy + 26), (cx - 56, cy - 24)]
    p.polygon(body, fill=OUTLINE)
    body2 = [(cx, cy - 86), (cx + 47, cy - 22), (cx + 56, cy + 24), (cx + 33, cy + 66), (cx, cy + 78), (cx - 33, cy + 66), (cx - 56, cy + 24), (cx - 47, cy - 22)]
    p.polygon(body2, fill=radial(cx - 20, cy - 34, 90, 100, [(0, lighten(PURPLE, 0.45)), (0.42, PURPLE), (0.82, PURPLE_M), (1, PURPLE_D)]))
    # 侧面小翼
    for sx in (-1, 1):
        wing = [(cx + sx * 52, cy - 10), (cx + sx * 86, cy - 34), (cx + sx * 74, cy + 16)]
        p.polygon(wing, fill=OUTLINE)
        wing2 = [(cx + sx * 54, cy - 8), (cx + sx * 78, cy - 26), (cx + sx * 68, cy + 10)]
        p.polygon(wing2, fill=PURPLE_L if sx > 0 else PURPLE)
    # 高光
    p.ellipse(cx - 18, cy - 42, 12, 26, fill=(255, 255, 255), opacity=0.4)
    # 眼睛（尖斜）
    for sx in (-1, 1):
        ex, ey = cx + sx * 26, cy - 6
        p.polygon([(ex - sx * 16, ey - 16), (ex + sx * 18, ey - 4), (ex + sx * 12, ey + 14), (ex - sx * 14, ey + 8)], fill=OUTLINE)
        p.polygon([(ex - sx * 11, ey - 11), (ex + sx * 13, ey - 2), (ex + sx * 8, ey + 9), (ex - sx * 9, ey + 5)], fill=(255, 255, 255))
        p.ellipse(ex + sx * 4, ey, 5, 6.5, fill=(18, 8, 46))
        p.ellipse(ex + sx * 4 - 2, ey - 3, 2.2, 2, fill=(255, 255, 255))
    # 小尖牙
    p.polygon([(cx - 10, cy + 34), (cx, cy + 46), (cx + 10, cy + 34)], fill=OUTLINE)
    p.polygon([(cx - 5, cy + 36), (cx, cy + 42), (cx + 5, cy + 36)], fill=(255, 255, 255))

    return p.render()


def draw_enemy_tank():
    p = Painter(256)
    cx, cy = 128, 128
    p.glow_ellipse(cx, cy, 92, 84, (110, 150, 220), blur=14, strength=0.4)

    STEEL_D, STEEL_M, STEEL_L = (36, 48, 78), (104, 124, 160), (168, 184, 212)

    # 履带/大脚
    for sx in (-1, 1):
        p.rrect(cx + sx * 66 - 26, cy + 26, cx + sx * 66 + 26, cy + 86, 16, fill=OUTLINE)
        p.rrect(cx + sx * 66 - 20, cy + 32, cx + sx * 66 + 20, cy + 80, 12, fill=STEEL_D)
        for k in range(3):
            p.rrect(cx + sx * 66 - 16, cy + 40 + k * 13, cx + sx * 66 + 16, cy + 47 + k * 13, 3, fill=(22, 30, 52))

    # 主装甲块（带切角八边形）
    body = [(cx - 58, cy - 78), (cx + 58, cy - 78), (cx + 86, cy - 42), (cx + 86, cy + 44), (cx + 56, cy + 72), (cx - 56, cy + 72), (cx - 86, cy + 44), (cx - 86, cy - 42)]
    p.polygon(body, fill=OUTLINE)
    body2 = [(cx - 52, cy - 70), (cx + 52, cy - 70), (cx + 78, cy - 38), (cx + 78, cy + 40), (cx + 50, cy + 64), (cx - 50, cy + 64), (cx - 78, cy + 40), (cx - 78, cy - 38)]
    p.polygon(body2, fill=linear((cx - 60, cy - 70), (cx + 60, cy + 70), [(0, STEEL_L), (0.5, STEEL_M), (1, STEEL_D)]))
    # 装甲板分区线
    p.stroke([(cx - 78, cy - 12), (cx - 34, cy - 12), (cx - 34, cy + 64)], 6, OUTLINE, opacity=0.75)
    p.stroke([(cx + 78, cy - 12), (cx + 34, cy - 12), (cx + 34, cy + 64)], 6, OUTLINE, opacity=0.75)
    p.stroke([(cx - 34, cy - 24), (cx + 34, cy - 24)], 6, OUTLINE, opacity=0.75)
    # 高光边
    p.stroke([(cx - 50, cy - 64), (cx + 50, cy - 64)], 5, (230, 240, 255), opacity=0.7)

    # 顶部铆钉
    for (dx, dy) in ((-62, -30), (62, -30), (-62, 30), (62, 30), (0, 52), (-48, -50), (48, -50)):
        p.ellipse(cx + dx, cy + dy, 8, 8, fill=OUTLINE)
        p.ellipse(cx + dx, cy + dy, 5, 5, fill=STEEL_L)
        p.ellipse(cx + dx - 1.5, cy + dy - 1.5, 2, 2, fill=(255, 255, 255))

    # 观察缝（发光红橙眼睛条）
    p.rrect(cx - 44, cy - 18, cx + 44, cy + 12, 12, fill=OUTLINE)
    p.rrect(cx - 38, cy - 12, cx + 38, cy + 6, 8, fill=(40, 8, 8))
    for sx in (-1, 1):
        p.ellipse(cx + sx * 18, cy - 3, 11, 6, fill=(255, 120, 60))
        p.ellipse(cx + sx * 18 - 2, cy - 4, 5, 3, fill=(255, 240, 200))

    # 中央能量核心
    p.ellipse(cx, cy + 36, 16, 16, fill=OUTLINE)
    p.ellipse(cx, cy + 36, 11, 11, fill=radial(cx, cy + 36, 12, 12, [(0, (255, 255, 255)), (0.5, (120, 200, 255)), (1, (40, 100, 200))]))

    return p.render()


def draw_enemy_boss():
    p = Painter(512)
    cx, cy = 256, 268
    DEEP = (58, 14, 14)
    RED = (214, 66, 44)
    RED_L = (255, 128, 84)
    p.glow_ellipse(cx, cy, 200, 190, (255, 90, 40), blur=30, strength=0.6)

    # 双肩巨大尖角
    for sx in (-1, 1):
        horn = [(cx + sx * 150, cy - 80), (cx + sx * 226, cy - 216), (cx + sx * 214, cy - 96), (cx + sx * 110, cy - 20)]
        p.polygon(horn, fill=OUTLINE)
        horn2 = [(cx + sx * 152, cy - 78), (cx + sx * 208, cy - 186), (cx + sx * 198, cy - 94), (cx + sx * 118, cy - 28)]
        p.polygon(horn2, fill=linear((cx, cy - 70), (cx + sx * 210, cy - 190), [(0, (90, 24, 18)), (0.6, (236, 96, 52)), (1, (255, 214, 140))]))
        p.stroke([(cx + sx * 168, cy - 100), (cx + sx * 196, cy - 160)], 6, (255, 220, 160), opacity=0.75)

    # 头顶王冠尖刺（3 根）
    for i, (dx, h, w) in enumerate(((-56, 60, 30), (0, 86, 38), (56, 60, 30))):
        tip = (cx + dx, cy - 150 - h)
        base_l = (cx + dx - w, cy - 146)
        base_r = (cx + dx + w, cy - 146)
        p.polygon([base_l, tip, base_r], fill=OUTLINE)
        p.polygon([(cx + dx - w * 0.62, cy - 148), (cx + dx, cy - 150 - h * 0.86), (cx + dx + w * 0.62, cy - 148)], fill=ORANGE_L if i == 1 else ORANGE)
        p.polygon([(cx + dx, cy - 150 - h * 0.86), (cx + dx + w * 0.3, cy - 148), (cx + dx, cy - 132)], fill=ORANGE_L, opacity=0.0)

    # 身体主体
    body = [(cx, cy - 152), (cx + 96, cy - 112), (cx + 168, cy - 28), (cx + 152, cy + 92), (cx + 84, cy + 158), (cx, cy + 176), (cx - 84, cy + 158), (cx - 152, cy + 92), (cx - 168, cy - 28), (cx - 96, cy - 112)]
    p.polygon(body, fill=OUTLINE)
    body2 = [(cx, cy - 140), (cx + 86, cy - 104), (cx + 154, cy - 26), (cx + 140, cy + 84), (cx + 76, cy + 146), (cx, cy + 162), (cx - 76, cy + 146), (cx - 140, cy + 84), (cx - 154, cy - 26), (cx - 86, cy - 104)]
    p.polygon(body2, fill=radial(cx - 40, cy - 70, 250, 250, [(0, lighten(ORANGE, 0.35)), (0.35, RED), (0.75, (160, 40, 30)), (1, DEEP)]))

    # 胸甲中央能量核心（橙色发光圆）
    p.ellipse(cx, cy + 92, 44, 44, fill=OUTLINE)
    p.ellipse(cx, cy + 92, 36, 36, fill=radial(cx, cy + 92, 40, 40, [(0, (255, 255, 255)), (0.35, (255, 226, 150)), (0.7, ORANGE), (1, (180, 50, 16))]))
    p.ring(cx, cy + 92, 44, 44, 5, (255, 190, 100))

    # 甲片分割线
    p.stroke([(cx - 110, cy + 40), (cx - 46, cy + 70), (cx - 54, cy + 146)], 7, DEEP, opacity=0.85)
    p.stroke([(cx + 110, cy + 40), (cx + 46, cy + 70), (cx + 54, cy + 146)], 7, DEEP, opacity=0.85)

    # 主眼（两只大眼，带怒眉）
    for sx in (-1, 1):
        ex, ey = cx + sx * 58, cy - 42
        p.ellipse(ex, ey, 38, 36, fill=OUTLINE)
        p.ellipse(ex, ey, 31, 29, fill=(255, 244, 210))
        p.ellipse(ex + sx * 4, ey + 3, 17, 18, fill=(40, 8, 8))
        p.ellipse(ex + sx * 4, ey + 3, 9, 10, fill=(255, 190, 60))
        p.ellipse(ex + sx * 4 - 6, ey - 4, 6, 5, fill=(255, 255, 255))
        # 怒眉
        p.polygon([(ex - sx * 34, ey - 52), (ex + sx * 38, ey - 30), (ex + sx * 30, ey - 12), (ex - sx * 30, ey - 36)], fill=DEEP)
    # 额外 3 只小眼（额头中间）
    for dx, dy, r in ((0, -104, 15), (-22, -80, 10), (22, -80, 10)):
        p.ellipse(cx + dx, cy + dy, r + 4, r + 4, fill=OUTLINE)
        p.ellipse(cx + dx, cy + dy, r, r, fill=(255, 244, 210))
        p.ellipse(cx + dx, cy + dy + 1, r * 0.55, r * 0.6, fill=(40, 8, 8))
        p.ellipse(cx + dx - r * 0.28, cy + dy - r * 0.25, r * 0.22, r * 0.22, fill=(255, 255, 255))

    # 咧嘴獠牙
    mouth = [(cx - 74, cy + 16), (cx - 44, cy + 46), (cx, cy + 54), (cx + 44, cy + 46), (cx + 74, cy + 16), (cx + 46, cy + 12), (cx, cy + 30), (cx - 46, cy + 12)]
    p.polygon(mouth, fill=OUTLINE)
    m2 = [(cx - 62, cy + 20), (cx - 40, cy + 40), (cx, cy + 46), (cx + 40, cy + 40), (cx + 62, cy + 20), (cx + 40, cy + 20), (cx, cy + 34), (cx - 40, cy + 20)]
    p.polygon(m2, fill=(70, 10, 14))
    for k in (-1, 1):
        tx = cx + k * 30
        p.polygon([(tx - 9, cy + 36), (tx + k * 3, cy + 20), (tx + 9, cy + 36)], fill=(255, 250, 230))
        tx2 = cx + k * 58
        p.polygon([(tx2 - 8, cy + 30), (tx2 + k * 2, cy + 16), (tx2 + 8, cy + 30)], fill=(255, 250, 230))

    # 身体裂纹发光
    for (x0, y0, x1, y1) in ((cx - 120, cy + 60, cx - 86, cy + 96), (cx + 124, cy + 52, cx + 92, cy + 98), (cx - 70, cy - 110, cx - 96, cy - 80)):
        p.stroke([(x0, y0), ((x0 + x1) / 2 + 6, (y0 + y1) / 2 - 4), (x1, y1)], 5, (255, 190, 90), opacity=0.85)

    return p.render()


# ================================================================ 主流程
def main():
    files = []

    def emit(sub, name, img):
        path = os.path.join(OUT, sub, name)
        save_png(img, path)
        files.append((os.path.relpath(path, ROOT), img.size))

    emit("towers", "tower_basic.png", draw_tower(False, False, idle=True))
    emit("towers", "tower_basic_idle.png", draw_tower(False, False, idle=False))
    emit("towers", "tower_basic_attack.png", draw_tower(False, True, idle=False))
    emit("towers", "tower_basic_upgraded.png", draw_tower(True, False, idle=True))
    emit("towers", "tower_basic_glow.png", draw_tower_glow())

    emit("mirrors", "mirror_base.png", draw_mirror_base())
    emit("mirrors", "mirror_normal.png", draw_mirror("normal"))
    emit("mirrors", "mirror_strong.png", draw_mirror("strong"))
    emit("mirrors", "mirror_split.png", draw_mirror("split"))
    emit("mirrors", "mirror_active.png", draw_mirror_active())
    emit("mirrors", "mirror_hit_effect.png", draw_mirror_hit())

    for k in ("normal", "pierce", "split", "explosive", "chain", "crit", "multi"):
        emit("bullets", f"bullet_{k}.png", draw_bullet(k))

    emit("enemies/normal", "enemy_normal_idle.png", draw_enemy_normal())
    emit("enemies/fast", "enemy_fast_idle.png", draw_enemy_fast())
    emit("enemies/tank", "enemy_tank_idle.png", draw_enemy_tank())
    emit("enemies/boss", "enemy_boss_idle.png", draw_enemy_boss())

    for f, sz in files:
        print(f"{f}  {sz[0]}x{sz[1]}")


if __name__ == "__main__":
    main()
