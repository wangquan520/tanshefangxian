"""第三项：动画素材（独立连续 PNG 帧，透明背景）。
全部输出到 assets/animations/<anim>/<anim>_NN.png。

1. tower_idle          炮塔待机（8 帧，512x512，12 fps 循环）
2. tower_fire          炮塔发射（6 帧，512x512，16 fps 单次）
3. enemy_normal_move   普通怪移动（8 帧，256x256，10 fps 循环）
4. enemy_normal_death  普通怪死亡（8 帧，256x256，14 fps 单次）
5. bullet_trail        子弹飞行拖尾（8 帧，128x128，16 fps 循环）
6. bullet_bounce       子弹碰撞反弹（8 帧，128x128，16 fps 单次）
7. explosion           爆炸序列（8 帧，256x256，16 fps 单次）
8. chain_lightning     连锁闪电序列（8 帧，256x256，16 fps 单次）
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asset_lib import (Painter, radial, linear, mixc, lighten, darken,
                       star_points, star_ray, rot_pts, arc_pts, save_png)
from gen_batch1 import (OUTLINE, ICE_D, ICE_M, ICE, ICE_L, ICE_W,
                        PURPLE_D, PURPLE_M, PURPLE, PURPLE_L,
                        ORANGE_D, ORANGE_M, ORANGE, ORANGE_L,
                        GREEN_D, GREEN_M, GREEN, GREEN_L,
                        GOLD_D, GOLD, GOLD_L)
from gen_effects import jagged
from gen_mirrors_v2 import ellipse_chord
from gen_batch1 import draw_tower, draw_tower_glow, draw_enemy_normal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "animations")
PREF = os.path.join(ROOT, "tools", "_preview")

HDR = {
    "tower_idle": (8, 512, 12, "loop", "炮塔待机呼吸/能量脉冲"),
    "tower_fire": (6, 512, 16, "once", "炮塔发射：蓄能→炮口闪光→后坐→余辉"),
    "enemy_normal_move": (8, 256, 10, "loop", "普通怪移动：身体挤压起伏+小脚交替+触角摆动"),
    "enemy_normal_death": (8, 256, 14, "once", "普通怪死亡：受击→膨胀→碎裂消散"),
    "bullet_trail": (8, 128, 16, "loop", "子弹飞行拖尾：尾迹收缩闪烁"),
    "bullet_bounce": (8, 128, 16, "once", "子弹碰撞反弹：压扁→弹出→回弹"),
    "explosion": (8, 256, 16, "once", "爆炸序列：闪白→火球扩张→烟灰消散"),
    "chain_lightning": (8, 256, 16, "once", "连锁闪电序列：电弧跳跃→分叉→衰减"),
}


def _save_frames(anim, frames):
    d = os.path.join(OUT, anim)
    os.makedirs(d, exist_ok=True)
    paths = []
    for i, im in enumerate(frames):
        p = os.path.join(d, "%s_%02d.png" % (anim, i))
        save_png(im, p)
        paths.append(p)
    print("%-20s %d frames  %dx%d  -> %s" % (anim, len(frames), frames[0].width, frames[0].height,
                                             os.path.relpath(d, ROOT)))
    return paths


def _composite(base, over):
    return Image.alpha_composite(base.convert("RGBA"), over.convert("RGBA"))


# ================================================================ 1. 炮塔待机
def anim_tower_idle():
    base = draw_tower(idle=False)
    frames = []
    N = 8
    for i in range(N):
        t = i / N
        ph = 2 * math.pi * t
        pulse = 0.5 - 0.5 * math.cos(ph)          # 0..1
        frame = base.copy()
        # 1) 外圈能量光环（缩放呼吸）
        for k, (r0, r1, a_max) in enumerate(((150, 186, 0.55), (176, 204, 0.30))):
            r = r0 + (r1 - r0) * pulse
            a = a_max * (0.35 + 0.65 * pulse)
            ov = Painter(512)
            ov.glow_ring(256, 256, r, 5, (120, 215, 255), blur=10, strength=0.8 * a)
            ov.ring(256, 256, r, r, 3.2, (160, 232, 255), opacity=a)
            frame = _composite(frame, ov.render())
        # 2) 中心能量点呼吸
        ov = Painter(512)
        ov.glow_ellipse(256, 256, 30 + 18 * pulse, 30 + 18 * pulse, (140, 235, 255), blur=14, strength=0.55 + 0.4 * pulse)
        ov.ellipse(256, 256, 10 + 7 * pulse, 10 + 7 * pulse, fill=(230, 252, 255), opacity=0.35 + 0.5 * pulse)
        frame = _composite(frame, ov.render())
        # 3) 4 个能量槽交替明暗（相位平移）
        ov = Painter(512)
        for s in range(4):
            a0 = s * 90 + 20
            k = 0.5 + 0.5 * math.cos(ph - s * math.pi / 2)
            pts = arc_pts(256, 256, 63, a0 + 6, a0 + 44, 12) + arc_pts(256, 256, 51, a0 + 44, a0 + 6, 12)
            ov.polygon(pts, fill=(215, 248, 255), opacity=0.75 * k)
        frame = _composite(frame, ov.render())
        frames.append(frame)
    return frames


# ================================================================ 2. 炮塔发射
def anim_tower_fire():
    # 6 帧：蓄能 → 闪光最强 → 爆散 → 余辉 → 余辉衰减 → 恢复
    specs = [
        # (charge, flash, ring_r, ring_a, recoil_px, sparks)
        (0.35, 0.0, 0, 0.0, 0, 0),
        (0.70, 0.15, 0, 0.0, 0, 0),
        (1.0, 1.0, 30, 0.95, 8, 7),
        (0.55, 0.85, 58, 0.70, 5, 5),
        (0.25, 0.5, 82, 0.40, 2, 3),
        (0.08, 0.2, 104, 0.18, 0, 0),
    ]
    frames = []
    for f, (ch, fl, rr, ra, rec, sp) in enumerate(specs):
        # 炮管后坐：整机向左位移一点点，再补回（帧 5 恢复原位）
        if rec > 0:
            b = draw_tower(firing=False).crop((rec, 0, 512, 512))
            frame = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
            frame.paste(b, (0, 0), b)
        else:
            frame = draw_tower(firing=False)
        ov = Painter(512)
        gx, gy = 236 - rec, 256
        # 蓄能：炮口内部亮点
        if ch > 0.05 and fl < 0.5:
            ov.glow_ellipse(gx, gy, 30 * ch, 30 * ch, (150, 235, 255), blur=10, strength=0.85 * ch)
            ov.ellipse(gx - 2, gy, 12 * ch, 20 * ch, fill=(255, 255, 255), opacity=0.6 + 0.4 * ch)
        # 炮口闪光
        if fl > 0.05:
            ov.glow_ellipse(gx + 18, gy, 74 * fl, 50 * fl, (150, 235, 255), blur=18, strength=0.95 * fl)
            ov.ellipse(gx + 14, gy, 42 * fl, 30 * fl, fill=(190, 245, 255), opacity=0.9 * fl)
            ov.ellipse(gx + 14, gy, 22 * fl, 16 * fl, fill=(255, 255, 255), opacity=min(1.0, 1.1 * fl))
            for ang, ln, w in ((0, 96, 20), (90, 46, 12), (270, 46, 12), (180, 26, 9)):
                ov.polygon(star_ray(gx + 20, gy, ang, ln * fl, w * fl, back=0.2), fill=(255, 242, 180), opacity=0.95)
                ov.polygon(star_ray(gx + 20, gy, ang, ln * 0.6 * fl, w * 0.45 * fl, back=0.2), fill=(255, 255, 255))
            ov.glow_line([(gx + 30, gy), (gx + 30 + 120 * fl, gy)], 22 * fl + 6, (120, 225, 255), blur=12, strength=0.8 * fl)
            ov.polygon([(gx + 26, gy - 10 * fl), (gx + 26 + 140 * fl, gy - 22 * fl), (gx + 26 + 150 * fl, gy),
                        (gx + 26 + 140 * fl, gy + 22 * fl), (gx + 26, gy + 10 * fl)], fill=(170, 238, 255), opacity=0.55 * fl)
            ov.polygon([(gx + 30, gy - 4 * fl), (gx + 30 + 120 * fl, gy - 9 * fl), (gx + 30 + 130 * fl, gy),
                        (gx + 30 + 120 * fl, gy + 9 * fl), (gx + 30, gy + 4 * fl)], fill=(255, 255, 255), opacity=0.85 * fl)
        if rr > 0:
            ov.glow_ring(gx + 14, gy, rr, 5, (140, 230, 255), blur=8, strength=0.8 * ra)
            ov.ring(gx + 14, gy, rr, rr, 3.5, (190, 242, 255), opacity=ra)
        if sp > 0:
            rng = random.Random(100 + f)
            for k in range(sp):
                ang = rng.uniform(-50, 50)
                dist = 56 + rng.uniform(0, 40)
                a = math.radians(ang)
                px, py = gx + 20 + dist * math.cos(a), gy + dist * math.sin(a)
                r = rng.uniform(3, 5.5)
                ov.polygon(star_ray(px, py, ang, r * 2.6, r * 1.2), fill=(255, 238, 170), opacity=0.95)
        frames.append(_composite(frame, ov.render()))
    return frames


# ================================================================ 3. 普通怪移动
def anim_enemy_normal_move():
    """以现有普通怪为基准，整体位移/挤压拉伸形成软体行走循环（保持原画风）。"""
    base = draw_enemy_normal()
    arr = np.asarray(base, dtype=np.uint8)
    frames = []
    N = 8
    S = 256
    cx = cy = 128
    for i in range(N):
        ph = 2 * math.pi * i / N
        bob = -5 * abs(math.sin(ph))                      # 上下弹跳（幅度收小，触角不触边）
        lean = 4 * math.sin(ph)                            # 左右摇摆
        sy = 1.0 + 0.04 * math.sin(ph * 2)                 # 挤压拉伸（竖向）
        sx = 1.0 + 0.04 * math.sin(ph * 2 + math.pi)       # 反向横向
        # 以“脚底”为锚点做挤压拉伸：锚点 (128, 200)
        ax, ay = 128.0, 202.0
        # 仿射：x' = ax + (x-ax)*sx + lean ; y' = ay + (y-ay)*sy + bob
        a = 1.0 / sx
        c = 1.0 / sy
        e = ax - ax / sx + lean
        f = ay - ay / sy + bob
        im = base.transform((S, S), Image.AFFINE, (a, 0, e, 0, c, f), resample=Image.BICUBIC)
        frame = im
        # 小脚交替：在左右脚位置叠加/遮挡小阴影抬脚
        ov = Painter(S)
        for k, side in enumerate((-1, 1)):
            lift = max(0.0, math.sin(ph + (0 if side < 0 else math.pi)))
            fx = cx + side * 46 * sx + lean
            fy = cy + 70 + bob + (6 * sy)
            if lift > 0.01:
                # 抬起的脚：亮绿色小椭圆上移
                ov.ellipse(fx, fy - 10 * lift, 20 * sx, 12 * sy, fill=OUTLINE, opacity=0.9)
                ov.ellipse(fx, fy - 11 * lift, 15 * sx, 8 * sy, fill=GREEN_L, opacity=0.55)
            else:
                # 落地的脚：轻微压扁暗影
                ov.ellipse(fx, fy + 4, 24 * sx, 10 * sy, fill=GREEN_D, opacity=0.45)
        frame = _composite(frame, ov.render())
        # 触角摆动：顶部小球左右偏摆
        ov = Painter(S)
        sway = 9 * math.sin(ph + 0.9)
        tipx = cx + sway * 0.6 + lean * 0.5
        tipy = cy - 96 * sy + bob + 2
        ov.glow_ellipse(tipx, tipy, 16, 16, (120, 255, 140), blur=6, strength=0.55)
        ov.ellipse(tipx, tipy, 11, 11, fill=OUTLINE)
        ov.ellipse(tipx, tipy, 8, 8, fill=radial(tipx - 2, tipy - 2, 10, 10, [(0, (255, 255, 255)), (0.5, GREEN_L), (1, GREEN)]))
        frame = _composite(frame, ov.render())
        frames.append(frame)
    return frames


# ================================================================ 4. 普通怪死亡
def anim_enemy_normal_death():
    """8 帧：受击闪白 → 膨胀 → 出现裂纹 → 爆裂成碎片/烟尘 → 消散。"""
    base = draw_enemy_normal()
    frames = []
    S = 256
    cx = cy = 128
    N = 8
    rng = random.Random(2024)
    # 预生成碎片（角度、距离、尺寸、颜色）
    shards = []
    for k in range(16):
        ang = k * 22.5 + rng.uniform(-10, 10)
        shards.append((ang, rng.uniform(50, 105), rng.uniform(6, 12), rng.choice([GREEN, GREEN_L, GREEN_M, GREEN_L]), rng.uniform(0.7, 1.3)))
    for i in range(N):
        t = i / (N - 1)          # 0..1
        frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        if i <= 2:
            # 受击前段：闪白 + 膨胀
            scale = 1.0 + 0.08 * (i / 2.0)
            ax, ay = 128.0, 160.0
            im = base.transform((S, S), Image.AFFINE,
                                (1.0 / scale, 0, ax - ax / scale, 0, 1.0 / scale, ay - ay / scale),
                                resample=Image.BICUBIC)
            if i >= 1:
                # 闪白叠加
                white = Image.new("RGBA", (S, S), (255, 255, 255, int(200 * (i / 2.0) ** 1.5)))
                wa = np.asarray(im).astype(np.float32)
                white_a = np.asarray(white)[..., 3:4] / 255.0
                white_a = white_a * (wa[..., 3:4] / 255.0)
                wa[..., :3] = wa[..., :3] * (1 - white_a) + 255 * white_a
                wa[..., 3] = np.clip(wa[..., 3] * (1 + 0.25 * (i / 2.0)), 0, 255)
                im = Image.fromarray(wa.astype(np.uint8), "RGBA")
            frame = im
            # 裂纹（第 2 帧出现）
            if i == 2:
                ov = Painter(S)
                for k in range(6):
                    ang = math.radians(60 * k + 15)
                    a = (cx + 10 * math.cos(ang), cy - 6 + 10 * math.sin(ang))
                    b = (cx + 62 * math.cos(ang), cy - 6 + 62 * math.sin(ang))
                    pts = jagged(a, b, segs=4, amp=7, rng=rng)
                    ov.stroke(pts, 6, OUTLINE)
                    ov.stroke(pts, 3, (235, 255, 225))
                frame = _composite(frame, ov.render())
        else:
            # 后段：爆裂成碎片 + 冲击环 + 烟尘
            k = (i - 2) / float(N - 3)        # 0..1 (帧3..7)
            ease = 1 - (1 - k) ** 2.2
            fade = 1 - k
            ov = Painter(S)
            # 冲击环（半径上限 96 + 光晕，留在 256 画布内）
            rr = 26 + 68 * ease
            ov.glow_ring(cx, cy, rr, 6, (150, 255, 160), blur=8, strength=0.75 * fade)
            ov.ring(cx, cy, rr, rr, 4.0, (210, 255, 200), opacity=0.85 * fade)
            ov.ring(cx, cy, rr * 0.66, rr * 0.66, 2.5, (255, 255, 255), opacity=0.45 * fade)
            frame = _composite(frame, ov.render())
            # 碎片
            ov = Painter(S)
            for (ang, dist, size, col, spd) in shards:
                a = math.radians(ang)
                d = 0.52 * dist * ease * spd
                px, py = cx + d * math.cos(a), cy + 4 + d * math.sin(a) + 12 * k * k
                sz = size * (1 - 0.55 * k)
                op = min(1.0, fade * 1.6)
                pts = rot_pts([(px - sz, py - sz * 0.7), (px + sz * 0.8, py - sz), (px + sz, py + sz * 0.6), (px - sz * 0.6, py + sz * 0.8)],
                              px, py, ang * 2 + k * 140)
                ov.polygon(pts, fill=OUTLINE, opacity=op)
                pts2 = rot_pts([(px - sz * 0.62, py - sz * 0.45), (px + sz * 0.5, py - sz * 0.62), (px + sz * 0.62, py + sz * 0.38), (px - sz * 0.38, py + sz * 0.5)],
                               px, py, ang * 2 + k * 140)
                ov.polygon(pts2, fill=col, opacity=op)
            frame = _composite(frame, ov.render())
            # 烟尘（后几帧渐淡）
            if i >= 4:
                sk = (i - 3) / float(N - 4)
                ov = Painter(S)
                for q in range(7):
                    ang = q * 51.4 + 20
                    a = math.radians(ang)
                    d = 44 + 16 * sk
                    rr2 = 18 + 11 * sk
                    ov.glow_ellipse(cx + d * math.cos(a), cy + 4 + d * math.sin(a) - 8 * sk, rr2, rr2,
                                    (190, 230, 200), blur=8, strength=0.42 * (1 - sk))
                frame = _composite(frame, ov.render())
        frames.append(frame)
    return frames


# ================================================================ 5. 子弹飞行拖尾
def anim_bullet_trail():
    """8 帧循环：保持原子弹弹头（朝右）在固定位置，尾迹长度/透明度波动，尾端粒子闪烁。"""
    N = 8
    S = 128
    cx, cy = 68, 64
    frames = []
    for i in range(N):
        ph = 2 * math.pi * i / N
        tw = 0.5 + 0.5 * math.sin(ph)
        frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ov = Painter(S)
        # 外尾迹（外宽，长度随相位波动；整体收在 128 画布内）
        L = 36 + 12 * tw
        ov.glow_ellipse(cx - L * 0.45, cy, L * 0.62, 12, (80, 200, 255), blur=8, strength=0.7 + 0.2 * tw)
        pts = [(cx - L, cy), (cx - 10, cy - 13), (cx + 4, cy - 14), (cx + 4, cy + 14), (cx - 10, cy + 13)]
        ov.polygon(pts, fill=(90, 205, 255), opacity=0.45 + 0.25 * tw)
        pts2 = [(cx - L * 0.66, cy), (cx - 8, cy - 7), (cx + 4, cy - 7), (cx + 4, cy + 7), (cx - 8, cy + 7)]
        ov.polygon(pts2, fill=(220, 250, 255), opacity=0.65 + 0.25 * tw)
        # 尾端能量粒子（沿尾迹随机闪烁的 3 个小点）
        rng = random.Random(50 + i)
        for k in range(3):
            px = cx - L * rng.uniform(0.55, 1.0)
            py = cy + rng.uniform(-8, 8)
            r = rng.uniform(1.8, 3.2)
            ov.ellipse(px, py, r, r, fill=(230, 250, 255) if k % 2 == 0 else ICE_L, opacity=rng.uniform(0.55, 0.95))
        frame = _composite(frame, ov.render())
        # 弹头本体（与 bullet_normal.png 一致的造型，位置固定）
        hd = Painter(S)
        hd.glow_ellipse(cx + 4, cy, 34, 22, (80, 200, 255), blur=8, strength=0.75)
        hd.ellipse(cx + 4, cy, 24, 24, fill=OUTLINE)
        hd.ellipse(cx + 4, cy, 20, 20, fill=radial(cx + 10, cy, 26, 26, [(0, (255, 255, 255)), (0.4, ICE_L), (0.8, ICE), (1, ICE_M)]))
        hd.ellipse(cx + 10, cy - 3, 10, 8, fill=(255, 255, 255), opacity=0.95)
        hd.polygon([(cx + 22, cy), (cx + 8, cy - 9), (cx + 8, cy + 9)], fill=(255, 255, 255), opacity=0.92)
        # 尾部喷射口内的脉动光
        hd.ellipse(cx - 15, cy, 5 + 3 * tw, 9 + 2 * tw, fill=(190, 245, 255), opacity=0.5 + 0.4 * tw)
        frame = _composite(frame, hd.render())
        frames.append(frame)
    return frames


# ================================================================ 6. 子弹碰撞反弹
def anim_bullet_bounce():
    """8 帧：子弹向右飞行 → 撞到左侧镜面（x≈40 处）→ 压扁 → 弹回向左。"""
    N = 8
    S = 128
    cy = 64
    frames = []
    # 轨迹：x 从 42 到 64（撞击点 64）再弹回 38；shape：挤压系数
    specs = [
        # (x, scale_x, scale_y, flash, ring_r, ring_a, sparks)
        (42, 1.0, 1.0, 0.0, 0, 0.0, 0),
        (54, 1.0, 1.0, 0.15, 0, 0.0, 0),
        (64, 0.62, 1.32, 1.0, 14, 0.95, 6),
        (64, 0.55, 1.40, 0.85, 24, 0.80, 5),
        (60, 0.85, 1.15, 0.45, 36, 0.55, 3),
        (54, 1.05, 0.95, 0.22, 42, 0.32, 2),
        (46, 1.0, 1.0, 0.1, 46, 0.16, 0),
        (38, 1.0, 1.0, 0.0, 0, 0.0, 0),
    ]
    for f, (bx, scx, scy, fl, rr, ra, sp) in enumerate(specs):
        frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        direction = 1 if f <= 2 else -1     # 撞击前朝右，弹回朝左
        # 弹体（用与 bullet_normal 相同的造型，按方向翻转/挤压）
        b = Painter(S)
        ax, ay = 64, 64
        # 尾迹位于运动反方向（缩短到 22px，保证左右反弹时不超出 128 画布）
        tl = -direction
        b.glow_ellipse(ax - tl * 4, ay, 20, 20, (80, 200, 255), blur=6, strength=0.7)
        b.polygon([(ax + tl * 22, ay), (ax + tl * 6, ay - 13), (ax - tl * 4, ay - 14), (ax - tl * 4, ay + 14), (ax + tl * 6, ay + 13)], fill=(90, 205, 255), opacity=0.55)
        b.polygon([(ax + tl * 14, ay), (ax + tl * 5, ay - 7), (ax - tl * 4, ay - 7), (ax - tl * 4, ay + 7), (ax + tl * 5, ay + 7)], fill=(220, 250, 255), opacity=0.8)
        b.ellipse(ax - tl * 4, ay, 24, 24, fill=OUTLINE)
        b.ellipse(ax - tl * 4, ay, 20, 20, fill=radial(ax - tl * 10, ay, 26, 26, [(0, (255, 255, 255)), (0.4, ICE_L), (0.8, ICE), (1, ICE_M)]))
        b.ellipse(ax - tl * 10, ay - 3, 10, 8, fill=(255, 255, 255), opacity=0.95)
        b.polygon([(ax - tl * 22, ay), (ax - tl * 8, ay - 9), (ax - tl * 8, ay + 9)], fill=(255, 255, 255), opacity=0.92)
        body = b.render()
        # 挤压拉伸（以弹体中心 ax=64 为锚）
        if scx != 1.0 or scy != 1.0:
            body = body.transform((S, S), Image.AFFINE,
                                  (1.0 / scx, 0, ax - ax / scx, 0, 1.0 / scy, ay - ay / scy), resample=Image.BICUBIC)
        # 平移弹体到 bx
        shifted = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        shifted.paste(body, (int(round(bx - ax)), 0), body)
        frame = _composite(frame, shifted)

        ov = Painter(S)
        hx, hy = 64, cy          # 撞击点（居中，火花/冲击弧留在画布内）
        if fl > 0.02:
            ov.glow_ellipse(hx, hy, 28 * fl + 6, 34 * fl + 6, (255, 236, 150), blur=8, strength=0.95 * fl)
            ov.polygon(star_points(hx, hy, 30 * fl + 4, 8 * fl + 2, 4, 0), fill=OUTLINE, opacity=0.85 * fl)
            ov.polygon(star_points(hx, hy, 26 * fl + 2, 6 * fl + 1, 4, 0), fill=(255, 246, 190), opacity=fl)
            ov.polygon(star_points(hx, hy, 14 * fl + 1, 4 * fl + 1, 4, 0), fill=(255, 255, 255), opacity=fl)
        if rr > 0:
            # 向右扩散的冲击弧（只画右半弧）
            for k, (mul, op) in enumerate(((1.0, ra), (0.62, ra * 0.6))):
                for start, end in ((-66, 66),):
                    ov.arc(hx, hy, rr * mul, start, end, 5 * (1 - k * 0.35), (255, 246, 200), opacity=op, rx=rr * mul, ry=rr * mul * 1.12)
            ov.glow_ring(hx, hy, rr * 0.9, 5, (255, 220, 120), blur=8, strength=0.5 * ra)
        if sp > 0:
            rng = random.Random(300 + f)
            for k in range(sp):
                ang = rng.uniform(-70, 70)
                dist = 14 + rng.uniform(0, 22)
                a = math.radians(ang)
                px, py = hx + dist * math.cos(a), hy + dist * math.sin(a)
                r = rng.uniform(2.5, 4.2)
                ov.polygon(star_ray(px, py, ang, r * 2.6, r * 1.2), fill=(255, 226, 140), opacity=0.95)
        frame = _composite(frame, ov.render())
        frames.append(frame)
    return frames


# ================================================================ 7. 爆炸序列
def anim_explosion():
    """8 帧：闪白核心 → 火球扩张 → 多层火团 → 烟尘 → 残留火星。"""
    N = 8
    S = 256
    cx = cy = 128
    frames = []
    rng = random.Random(777)
    debris = []
    for k in range(18):
        ang = k * 20 + rng.uniform(-8, 8)
        debris.append((ang, rng.uniform(0.75, 1.15), rng.uniform(3, 6.5)))
    smoke_seed = [(rng.uniform(0, 360), rng.uniform(16, 48), rng.uniform(16, 30)) for _ in range(9)]
    for i in range(N):
        t = i / (N - 1)       # 0..1
        ov = Painter(S)
        frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        if i <= 4:
            # 主火球：先快速扩张后缓慢收缩（半径上限 70，光晕留在 256 画布内）
            r = 22 + 48 * (t / 0.57) ** 0.55 if i <= 4 else 70
            hot = 1.0 - t / 0.6                     # 热度 1→0
            # 外发光
            ov.glow_ellipse(cx, cy, r * 1.16, r * 1.16, (255, 130, 40), blur=12, strength=0.9 * (0.5 + 0.5 * hot))
            # 外层尖刺火球（12 角，随时间略微旋转）
            rot = i * 9
            spikes = 6 if i < 1 else 12
            pts_o = star_points(cx, cy, r * 1.06, r * 0.66, spikes, rot)
            pts_m = star_points(cx, cy, r * 0.92, r * 0.58, spikes, rot + 6)
            pts_i = star_points(cx, cy, r * 0.72, r * 0.46, spikes, rot + 12)
            ov.polygon(pts_o, fill=OUTLINE, opacity=0.95)
            ov.polygon(pts_m, fill=mixc(ORANGE_M, ORANGE, hot), opacity=0.98)
            ov.polygon(pts_i, fill=mixc(ORANGE, ORANGE_L, hot), opacity=0.98)
            ov.ellipse(cx, cy, r * 0.56, r * 0.56, fill=mixc(ORANGE_L, (255, 240, 190), hot))
            ov.ellipse(cx, cy, r * 0.40, r * 0.40, fill=mixc((255, 240, 190), (255, 255, 255), hot))
            if i <= 1:
                ov.ellipse(cx, cy, r * 0.30, r * 0.30, fill=(255, 255, 255))
            # 冲击环（2 帧；半径上限 88，留在 256 画布内）
            if i <= 3:
                rr = 30 + 64 * (t / 0.43) ** 0.7
                ov.glow_ring(cx, cy, rr, 6, (255, 190, 90), blur=8, strength=0.75 * (1 - t / 0.5))
                ov.ring(cx, cy, rr, rr, 4, (255, 220, 150), opacity=0.8 * (1 - t / 0.5))
        # 烟尘阶段（帧 3~7）
        if i >= 3:
            sk = (i - 3) / float(N - 4)       # 0..1
            for (ang, dist, rad) in smoke_seed:
                a = math.radians(ang + i * 4)
                d = dist * (0.5 + 0.65 * sk)
                sx_, sy_ = cx + d * math.cos(a), cy - 6 + d * math.sin(a) - 8 * sk
                rr = rad * (0.7 + 0.45 * sk)
                col = tuple(int(v) for v in mixc((150, 110, 90), (70, 76, 96), sk))
                ov.glow_ellipse(sx_, sy_, rr, rr, col, blur=8, strength=0.55 * (1 - 0.55 * sk))
                ov.ellipse(sx_, sy_, rr * 0.66, rr * 0.66, fill=lighten(col, 0.25), opacity=0.42 * (1 - 0.5 * sk))
        frame = _composite(frame, ov.render())
        # 火星碎片（贯穿全程，向外飞散并衰减）
        ov = Painter(S)
        for (ang, spd, sz) in debris:
            a = math.radians(ang)
            d = 16 + 70 * (t ** 0.6) * spd
            px, py = cx + d * math.cos(a), cy + d * math.sin(a) + 24 * t * t
            op = max(0.0, 1.0 - t * 1.15)
            if op <= 0.02:
                continue
            r2 = sz * (1 - 0.5 * t)
            ov.polygon(star_ray(px, py, ang, r2 * 2.8, r2 * 1.3), fill=ORANGE_L, opacity=op)
            ov.ellipse(px, py, r2 * 0.5, r2 * 0.5, fill=(255, 255, 240), opacity=op)
        frame = _composite(frame, ov.render())
        frames.append(frame)
    return frames


# ================================================================ 8. 连锁闪电序列
def anim_chain_lightning():
    """8 帧：主电弧从中心向目标跳动 → 分叉 → 闪烁 → 衰减消失。"""
    N = 8
    S = 256
    cx, cy = 128, 128
    rng = random.Random(9090)
    # 6 条主电弧的终点（每 60° 分布）
    targets = []
    for k in range(6):
        ang = k * 60 + rng.uniform(-10, 10)
        dist = 98 + rng.uniform(-10, 8)
        a = math.radians(ang)
        targets.append((ang, dist, (cx + dist * math.cos(a), cy + dist * math.sin(a))))
    frames = []
    for i in range(N):
        t = i / (N - 1)
        ov = Painter(S)
        # 中心光核：先强后弱
        core = max(0.0, 1.0 - t * 1.05)
        core_a = 0.35 + 0.65 * core
        ov.glow_ellipse(cx, cy, 60 * core_a + 14, 60 * core_a + 14, (170, 120, 255), blur=14, strength=0.85 * core_a)
        # 主电弧长度：前 5 帧逐步伸展到终点，后 3 帧衰减
        reach = min(1.0, (i + 1) / 4.0)
        fade = max(0.0, 1.0 - max(0.0, (i - 4) / 4.0) * 1.15)
        r2 = random.Random(1000 + i)         # 每帧重算抖动（电弧闪烁）
        for idx, (ang, dist, end) in enumerate(targets):
            # 主电弧是否在前几帧出现：逐条点亮，第 0 帧 2 条，之后全部
            if i == 0 and idx % 3 != 0:
                continue
            if i == 1 and idx % 3 == 2:
                continue
            ex = cx + (end[0] - cx) * reach
            ey = cy + (end[1] - cy) * reach
            pts = jagged((cx, cy), (ex, ey), segs=6, amp=10, rng=r2)
            w = 8.5 * (0.55 + 0.45 * fade)
            ov.glow_line(pts, w, (160, 130, 255), blur=7, strength=0.8 * fade)
            ov.stroke(pts, w + 1.5, PURPLE_D, opacity=0.95 * fade)
            ov.stroke(pts, w * 0.58, PURPLE_L, opacity=fade)
            ov.stroke(pts, w * 0.26, (255, 255, 255), opacity=fade)
            # 分叉（从中段分出一条短弧）
            if len(pts) > 3:
                bp = pts[3 + (idx % 2)]
                bang = math.radians(ang + (26 if idx % 2 == 0 else -26))
                be = (bp[0] + 26 * reach * math.cos(bang), bp[1] + 26 * reach * math.sin(bang))
                bpts = jagged(bp, be, segs=3, amp=5, rng=r2)
                ov.stroke(bpts, w * 0.6, PURPLE_D, opacity=0.9 * fade)
                ov.stroke(bpts, w * 0.34, PURPLE_L, opacity=0.95 * fade)
                ov.stroke(bpts, w * 0.16, (255, 255, 255), opacity=fade)
            # 命中端点闪电球
            if reach >= 0.95:
                er = 9 * (0.6 + 0.4 * fade)
                ov.glow_ellipse(ex, ey, er * 1.8, er * 1.8, (190, 160, 255), blur=6, strength=0.8 * fade)
                ov.ellipse(ex, ey, er, er, fill=OUTLINE, opacity=0.9 * fade)
                ov.ellipse(ex, ey, er * 0.72, er * 0.72, fill=PURPLE_L, opacity=fade)
                ov.ellipse(ex, ey, er * 0.4, er * 0.4, fill=(255, 255, 255), opacity=fade)
        # 中心环与星芒
        ov.ring(cx, cy, 30, 30, 4.5, PURPLE_L, opacity=0.95 * fade + 0.05)
        ov.ring(cx, cy, 46 + 14 * t, 46 + 14 * t, 2.5, (230, 210, 255), opacity=0.55 * fade)
        ov.polygon(star_points(cx, cy, 32 * (0.6 + 0.4 * core_a), 8 * core_a, 4, i * 12), fill=OUTLINE, opacity=core_a)
        ov.polygon(star_points(cx, cy, 26 * (0.6 + 0.4 * core_a), 6 * core_a, 4, i * 12), fill=(230, 210, 255), opacity=core_a)
        ov.ellipse(cx, cy, 13 * core_a + 3, 13 * core_a + 3, fill=(255, 255, 255), opacity=0.4 + 0.6 * core_a)
        frames.append(ov.render())
    return frames


# ================================================================ 预览图
def _sheet(grids, cell, cols, name, bg=(14, 28, 58)):
    """grids: [[PIL Image, ...], ...] 每个子列表一行（帧序列）。"""
    rows = len(grids)
    img = Image.new("RGB", (cols * cell, rows * cell), bg)
    d = ImageDraw.Draw(img)
    for r, row in enumerate(grids):
        for c, im in enumerate(row):
            im = im.convert("RGBA")
            th = im.copy()
            th.thumbnail((cell - 12, cell - 12), Image.LANCZOS)
            x = c * cell + (cell - th.width) // 2
            y = r * cell + (cell - th.height) // 2
            img.paste(th, (x, y), th)
            d.text((c * cell + 5, r * cell + cell - 13), "f%02d" % c, fill=(200, 220, 255))
    os.makedirs(PREF, exist_ok=True)
    out = os.path.join(PREF, name)
    img.save(out)
    print("saved preview", os.path.relpath(out, ROOT), img.size)


def main():
    os.makedirs(OUT, exist_ok=True)
    all_anims = [
        ("tower_idle", anim_tower_idle),
        ("tower_fire", anim_tower_fire),
        ("enemy_normal_move", anim_enemy_normal_move),
        ("enemy_normal_death", anim_enemy_normal_death),
        ("bullet_trail", anim_bullet_trail),
        ("bullet_bounce", anim_bullet_bounce),
        ("explosion", anim_explosion),
        ("chain_lightning", anim_chain_lightning),
    ]
    result = {}
    for name, fn in all_anims:
        frames = fn()
        assert len(frames) == HDR[name][0], (name, len(frames))
        result[name] = frames
        _save_frames(name, frames)

    # 预览图：分组两行网格（每行一个动画的 8 帧）
    def small(frames, size):
        return [f.resize((size, size), Image.LANCZOS) for f in frames]

    _sheet([small(result["tower_idle"], 256), small(result["tower_fire"], 256)], 256, 8, "anim_tower.png")
    _sheet([small(result["enemy_normal_move"], 160), small(result["enemy_normal_death"], 160)], 160, 8, "anim_enemy_normal.png")
    _sheet([small(result["bullet_trail"], 128), small(result["bullet_bounce"], 128)], 128, 8, "anim_bullets.png")
    _sheet([small(result["explosion"], 200), small(result["chain_lightning"], 200)], 200, 8, "anim_effects.png")

    # 动画元数据 json（帧顺序 / fps / 循环方式）
    import json
    meta = {}
    for name, (n, size, fps, mode, desc) in HDR.items():
        meta[name] = {
            "frames": ["%s/%s_%02d.png" % (name, name, i) for i in range(n)],
            "count": n, "size": [size, size], "fps": fps, "mode": mode,
            "loop": mode == "loop", "desc": desc,
        }
    mp = os.path.join(OUT, "animations.json")
    with open(mp, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
    print("saved", os.path.relpath(mp, ROOT))


if __name__ == "__main__":
    main()
