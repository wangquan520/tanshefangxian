"""校验新素材包导入后的 assets/ 全部 PNG：
存在性 / 尺寸 / RGBA 模式 / 透明底 / 四角透明 / animations.json 清单一致性 / 重复。

新素材规范（由 tools/import_generated_assets.py 生成）：
 - 战斗静态: towers 512, mirrors 256, enemies 普通/快速/重甲 256 + Boss 512, bullets 128, effects 256
 - 动画序列帧: 11 组动画，全部 256×256（帧名见 assets/animations/animations.json）
 - maps: 长边 ≤ 256；startup: 按规则尺寸；ui: icons 128 / skills 256 / 其余 max_edge ≤ 512
 - 满版不透明素材（splash_background / skill_card_selected_blue / skill_release_fullscreen_flash）保留不透明
"""
import hashlib
import json
import os

import numpy as np
from PIL import Image

root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")

OPAQUE_ASSETS = {
    "startup/splash_background.png",
    "ui/feedback/skill_card_selected_blue.png",
    "ui/feedback/skill_release_fullscreen_flash.png",
}

EXPECT_SQUARE = {
    "towers": 512,
    "mirrors": 256,
    "bullets": 128,
    "effects": 256,
}

paths = []
for dp, dn, fn in os.walk(root):
    for f in sorted(fn):
        if f.lower().endswith(".png"):
            paths.append(os.path.join(dp, f))
paths.sort()

anim_meta = None
meta_path = os.path.join(root, "animations", "animations.json")
if os.path.exists(meta_path):
    with open(meta_path, "r", encoding="utf-8") as fh:
        anim_meta = json.load(fh)

anim_expect = {}
if anim_meta:
    for anim_key, anim in anim_meta.items():
        for fr in anim.get("frames", []):
            anim_expect[os.path.join("animations", fr.replace("/", os.sep))] = (anim_key, tuple(anim["size"]), anim.get("fps", 0))

hashes = {}
rows = []
problems = []
seen_rel = set()
for p in paths:
    rel = os.path.relpath(p, root)
    rel_norm = rel.replace(os.sep, "/")
    seen_rel.add(rel_norm)
    im = Image.open(p)
    arr = np.asarray(im.convert("RGBA"))
    alpha = arr[..., 3]
    tot = float(alpha.size)
    a0 = float((alpha == 0).sum()) / tot
    a255 = float((alpha == 255).sum()) / tot
    corners = [int(alpha[0, 0]), int(alpha[0, -1]), int(alpha[-1, 0]), int(alpha[-1, -1])]
    border = np.concatenate([alpha[0], alpha[-1], alpha[:, 0], alpha[:, -1]])
    hard_border = int((border >= 64).sum())
    edge_max = int(border.max())
    h = hashlib.md5(open(p, "rb").read()).hexdigest()[:10]
    hashes.setdefault(h, []).append(rel_norm)
    rows.append((rel_norm, im.size, im.mode, a0, a255, corners, edge_max, hard_border, h))

    w, hgt = im.size
    # resources/textures 是交付目录的拷贝副本，满版不透明判断需同时匹配去掉 resources/textures/ 前缀后的路径
    canon_rel = rel_norm[len("resources/textures/"):] if rel_norm.startswith("resources/textures/") else rel_norm
    is_opaque = canon_rel in OPAQUE_ASSETS
    if im.mode != "RGBA":
        problems.append("%s: mode=%s (需要 RGBA)" % (rel_norm, im.mode))
    if is_opaque:
        if a255 < 0.999:
            problems.append("%s: 满版素材应全不透明 (a255=%.3f)" % (rel_norm, a255))
    else:
        if any(c != 0 for c in corners):
            problems.append("%s: corners=%s (四角应全透明)" % (rel_norm, corners))
        if a0 < 0.05:
            problems.append("%s: a0=%.3f (透明像素过少，可能残留底色)" % (rel_norm, a0))
        if hard_border > 0:
            problems.append("%s: 画布边缘存在 %d 个主体像素(alpha>=64, 最大 %d)，主体可能被裁切" % (rel_norm, hard_border, edge_max))

    parts = canon_rel.split("/")
    folder = parts[0]
    if folder == "scripts" or folder == "resources" or folder.startswith("."):
        continue
    if folder == "animations" and len(parts) == 3:
        exp = anim_expect.get(os.path.join("animations", parts[1], parts[2]))
        if exp is None:
            problems.append("%s: 未在 animations.json 中登记" % rel_norm)
        else:
            if (w, hgt) != exp[1]:
                problems.append("%s: 尺寸 %dx%d != 清单 %dx%d" % ((rel_norm, w, hgt) + exp[1]))
    elif folder == "enemies":
        exp = 512 if "boss" in parts[-1] else 256
        if (w, hgt) != (exp, exp):
            problems.append("%s: 尺寸 %dx%d != 规范 %dx%d" % ((rel_norm, w, hgt, exp, exp)))
    elif folder in EXPECT_SQUARE:
        exp = EXPECT_SQUARE[folder]
        if (w, hgt) != (exp, exp):
            problems.append("%s: 尺寸 %dx%d != 规范 %dx%d" % ((rel_norm, w, hgt, exp, exp)))
    elif folder == "maps":
        if max(w, hgt) > 256:
            problems.append("%s: 尺寸 %dx%d 长边超过 256" % (rel_norm, w, hgt))
    elif folder == "startup":
        limit = 960 if parts[-1] == "splash_background.png" else 512
        if max(w, hgt) > limit:
            problems.append("%s: 尺寸 %dx%d 长边超过 %d" % (rel_norm, w, hgt, limit))
    elif folder == "ui":
        sub = parts[1] if len(parts) > 2 else ""
        if sub == "icons":
            if (w, hgt) != (128, 128):
                problems.append("%s: 尺寸 %dx%d != 规范 128x128" % (rel_norm, w, hgt))
        elif sub == "skills":
            if (w, hgt) != (256, 256):
                problems.append("%s: 尺寸 %dx%d != 规范 256x256" % (rel_norm, w, hgt))
        else:
            if max(w, hgt) > 512:
                problems.append("%s: 尺寸 %dx%d 长边超过 512" % (rel_norm, w, hgt))

# 校验动画清单完整性
if anim_meta is not None:
    for anim_key, anim in anim_meta.items():
        frames = anim.get("frames", [])
        if len(frames) != anim.get("count"):
            problems.append("animations.json[%s]: count=%s 与 frames 数量 %d 不一致" % (anim_key, anim.get("count"), len(frames)))
        for fr in frames:
            fp = os.path.join(root, "animations", fr.replace("/", os.sep))
            if not os.path.exists(fp):
                problems.append("animations.json 登记的帧缺失: %s" % fr)
    # 检查目录中是否存在未登记的 PNG
    for rel_norm in sorted(seen_rel):
        parts = rel_norm.split("/")
        if parts[0] == "animations" and len(parts) == 3 and rel_norm not in [x.replace(os.sep, "/") for x in anim_expect]:
            problems.append("%s: 动画目录中存在未登记帧" % rel_norm)

print("%-52s %-9s %-4s %-6s %-6s %-20s %-5s %-5s %s" % ("path", "size", "mode", "a0", "a255", "corners", "edge", "hard", "md5"))
for r in rows:
    print("%-52s %-9s %-4s %-6.3f %-6.3f %-20s %-5d %-5d %s" % (r[0], "%dx%d" % r[1], r[2], r[3], r[4], str(r[5]), r[6], r[7], r[8]))

print("\n--- duplicate check (same md5) ---")
dups = {}
for k, v in hashes.items():
    if len(v) <= 1:
        continue
    # 交付目录 assets/<x> 与运行副本 assets/resources/textures/<x> 内容相同属预期，不算重复问题
    stripped = set(x[len("resources/textures/"):] if x.startswith("resources/textures/") else x for x in v)
    if len(stripped) == 1 and len(v) == 2:
        continue
    dups[k] = v
if dups:
    for k, v in dups.items():
        print("DUP:", v)
        problems.append("重复素材: %s" % v)
else:
    print("none (仅交付目录与 resources/textures 副本成对出现)")

print("\n--- animation manifest check ---")
if anim_meta:
    print("animations:", len(anim_meta), "frames:", len(anim_expect))
    keys = sorted(anim_meta.keys())
    print("keys:", ", ".join(keys))
else:
    print("animations.json not found")
    problems.append("缺少 assets/animations/animations.json")

print("\n--- category counts ---")
cats = {}
for r in rows:
    cat = r[0].split("/")[0]
    cats[cat] = cats.get(cat, 0) + 1
for k in sorted(cats):
    print("  %-12s %3d" % (k, cats[k]))

print("\n--- problems ---")
if problems:
    for p_ in problems:
        print("PROBLEM:", p_)
else:
    print("none")
print("total png files:", len(paths))
