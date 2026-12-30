"""把用户新素材包 sucai/generated_assets/cocos_import/textures 导入为游戏可用素材。

处理内容：
 1. 战斗静态素材（towers/mirrors/enemies/bullets/effects）按规范尺寸等比缩放；
 2. 动画序列帧：RGB 无透明帧先按「浅色背景 + 从四边泛洪」去背景转 RGBA，再统一缩放到 256；
 3. UI / maps / startup 素材缩放到适合 960×640 逻辑分辨率的尺寸；
 4. 输出到仓库 assets/ 顶层（战斗素材交付路径）、仓库 assets/resources/textures/、Cocos 工程 assets/resources/textures/；
 5. 生成 assets/animations/animations.json（11 组动画清单）。
只读源目录；不修改 sucai/ 下任何文件。
"""
import argparse
import json
import math
import os
import shutil
from collections import deque

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_SRC = os.path.join(ROOT, "sucai", "generated_assets", "cocos_import", "textures")

# 战斗静态素材目标尺寸（正方形，等比缩放）
BATTLE_STATIC = {
    "towers": {"tower_basic": 512},
    "mirrors": {"mirror_normal": 256, "mirror_blue": 256, "mirror_purple": 256},
    "enemies": {"enemy_normal_green": 256, "enemy_fast_purple": 256, "enemy_tank_blue": 256, "enemy_boss_red": 512},
    "bullets": {
        "bullet_normal": 128,
        "bullet_critical": 128,
        "bullet_split": 128,
        "bullet_pierce": 128,
        "bullet_explosion": 128,
        "bullet_chain_lightning": 128,
    },
    "effects": {
        "effect_chain_lightning": 256,
        "effect_critical_star": 256,
        "effect_explosion": 256,
        "effect_ice_burst": 256,
        "effect_purple_ring": 256,
        "effect_smoke": 256,
    },
}

# 源素材朝向归一化：按像素 PCA 实测主轴方向（数学坐标逆时针角度，[0,180)），
# 导入时顺时针旋转同角度，使炮管 / 子弹头 / 镜面长轴对齐 +x（Tower / Mirror / Bullet 组件约定）。
# 未列出的素材保持原样（已对齐 +x 或近圆无方向）：tower_fire 四帧与 tower_basic 同向。
ORIENT_DEG = {
    "towers/tower_basic": 120.0,
    "mirrors/mirror_normal": 132.7,
    "mirrors/mirror_purple": 130.1,
    "bullets/bullet_pierce": 23.4,
    "bullets/bullet_split": 11.1,
}
ANIM_ORIENT_DEG = {
    "tower_fire": 120.0,
}

# 动画规格（与 BattleViewHelpers.ANIM_SPECS 一致）
# key: (帧数, fps, loop, 帧文件名列表; 为空表示按 `${key}_01..` 生成)
ANIM_SPECS = {
    "enemy_normal_death": (4, 10, False, []),
    "enemy_normal_hit": (2, 12, False, []),
    "enemy_normal_idle": (4, 8, True, []),
    "enemy_normal_walk": (4, 10, True, []),
    "explosion": (6, 12, False, []),
    "hit_spark": (6, 15, False, []),
    "mirror_bounce": (4, 12, False, []),
    "mirror_invalid": (
        4,
        8,
        False,
        [
            "mirror_invalid_01_red_outline",
            "mirror_invalid_02_cross",
            "mirror_invalid_03_shake",
            "mirror_invalid_04_fade",
        ],
    ),
    "mirror_placement": (
        4,
        8,
        False,
        [
            "mirror_placement_01_selected",
            "mirror_placement_02_rotate",
            "mirror_placement_03_valid",
            "mirror_placement_04_confirmed",
        ],
    ),
    "shockwave_ring": (6, 12, False, ["shockwave_01", "shockwave_02", "shockwave_03", "shockwave_04", "shockwave_05", "shockwave_06"]),
    "tower_fire": (4, 12, False, []),
}
ANIM_SIZE = 256

# UI / maps / startup 目标（max_edge 长边；square=True 时输出正方形）
UI_ICON_SIZE = 128
SKILL_ICON_SIZE = 256
UI_MAX_EDGE = 512
MAP_MAX_EDGE = 256
STARTUP_RULES = {
    "app_icon": {"max_edge": 256, "square": True},
    "loading_track": {"max_edge": 512},
    "splash_background": {"max_edge": 960},
    "startup_energy_burst": {"max_edge": 256, "square": True},
    "title_emblem_frame": {"max_edge": 384},
    "version_plate": {"max_edge": 512},
}

# 满版/不透明素材：保留全不透明，不做抠图
OPAQUE_ASSETS = {"startup/splash_background.png", "ui/feedback/skill_card_selected_blue.png", "ui/feedback/skill_release_fullscreen_flash.png"}


def _frame_names(key):
    count, _fps, _loop, frames = ANIM_SPECS[key]
    if frames:
        return list(frames)
    return ["%s_%02d" % (key, i + 1) for i in range(count)]


def find_rgb_frames(src):
    """返回所有需要抠图的 RGB 动画帧（相对路径 -> 绝对路径）。"""
    out = []
    anim_dir = os.path.join(src, "animations")
    for key in ANIM_SPECS:
        for name in _frame_names(key):
            p = os.path.join(anim_dir, key, name + ".png")
            if not os.path.exists(p):
                continue
            im = Image.open(p)
            if im.mode == "RGB":
                out.append(p)
    return out


def _cut_background(im):
    """RGB 帧去浅色背景：从画布四边对「浅色且低饱和」像素做 4 邻域泛洪，非背景像素保留为前景。"""
    arr = np.asarray(im.convert("RGB"), dtype=np.int16)
    mx = arr.max(axis=2)
    mn = arr.min(axis=2)
    cand = (mx > 165) & ((mx - mn) < 65)
    h, w = cand.shape
    bg = np.zeros((h, w), dtype=bool)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            if cand[y, x] and not bg[y, x]:
                bg[y, x] = True
                dq.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if cand[y, x] and not bg[y, x]:
                bg[y, x] = True
                dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        if y > 0 and cand[y - 1, x] and not bg[y - 1, x]:
            bg[y - 1, x] = True
            dq.append((y - 1, x))
        if y + 1 < h and cand[y + 1, x] and not bg[y + 1, x]:
            bg[y + 1, x] = True
            dq.append((y + 1, x))
        if x > 0 and cand[y, x - 1] and not bg[y, x - 1]:
            bg[y, x - 1] = True
            dq.append((y, x - 1))
        if x + 1 < w and cand[y, x + 1] and not bg[y, x + 1]:
            bg[y, x + 1] = True
            dq.append((y, x + 1))
    alpha = np.where(bg, 0, 255).astype(np.uint8)
    rgba = np.dstack([arr.astype(np.uint8), alpha])
    return Image.fromarray(rgba, "RGBA"), float(bg.mean())


def _rotate_to_plus_x(im, deg):
    """把素材中指向数学角 deg（屏幕视觉逆时针）的方向顺时针转到 +x（向右）。

    PIL.Image.rotate 角度为屏幕视觉逆时针为正，因此顺时针旋转 deg 传 -deg；
    去除低 alpha 噪点后，以中心为轴裁出刚好包住内容的正方形画布：
      - 内容仍在原尺寸内时裁回原尺寸（内容占比不变）；
      - 旋转后内容超出原尺寸边界时，把画布扩到包住内容（不裁切炮管 / 镜面 / 子弹）。
    """
    if not deg:
        return im
    w, h = im.size
    rot = im.rotate(-deg, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(0, 0, 0, 0))
    arr = np.asarray(rot)
    ys, xs = np.nonzero(arr[..., 3] > 8)
    if len(xs) == 0:
        return rot
    cx, cy = rot.size[0] / 2.0, rot.size[1] / 2.0
    half_span = int(math.ceil(max(float(np.abs(xs - cx).max()), float(np.abs(ys - cy).max()))))
    # 内容在原尺寸内时保留原画布尺寸（内容占比不变）；超出时扩到刚好包住内容并留 8px 安全边距，
    # 避免旋转后主体的发光像素贴到画布边缘（check_assets_v2 会判定为可能被裁切）
    side = max(half_span * 2 + 16, w, h)
    left = int(round(cx - side / 2.0))
    top = int(round(cy - side / 2.0))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(rot, (-left, -top))
    return canvas


def _resize_rgba(im, size=None, max_edge=None, square=False):
    """缩放 RGBA 图并清理缩放带来的低 alpha 噪声；透明素材保证四角 alpha=0。"""
    if size is not None:
        target = (size, size) if square or isinstance(size, int) else size
    else:
        w, h = im.size
        if square:
            scale = max_edge / float(max(w, h))
            target = (max_edge, max_edge)
        else:
            scale = min(1.0, max_edge / float(max(w, h)))
            target = (max(1, round(w * scale)), max(1, round(h * scale)))
        if scale == 1.0 and square and (w != h):
            target = (max(w, h), max(w, h))
    out = im.resize(target, Image.Resampling.LANCZOS)
    arr = np.asarray(out, dtype=np.uint8).copy()
    alpha = arr[..., 3]
    # 缩小后背景处可能残留 1~4 的 alpha 振铃；非满版素材统一清理低 alpha 并保证四角透明
    low = alpha < 8
    alpha[low] = 0
    for y, x in ((0, 0), (0, -1), (-1, 0), (-1, -1)):
        if not (alpha == 255).all():
            alpha[y, x] = 0
    arr[..., 3] = alpha
    return Image.fromarray(arr, "RGBA")


def process_anim_frame(src, key, name, size=ANIM_SIZE, report=None):
    p = os.path.join(src, "animations", key, name + ".png")
    im = Image.open(p)
    if im.mode == "RGB":
        im, frac = _cut_background(im)
        if report is not None:
            report.append((os.path.relpath(p, src), "RGB->RGBA cut bg=%.3f" % frac))
    else:
        im = im.convert("RGBA")
    im = _rotate_to_plus_x(im, ANIM_ORIENT_DEG.get(key, 0.0))
    out = _resize_rgba(im, size=size)
    return out


def process_static(src, rel, size=None, max_edge=None, square=False, report=None, cut_rgb=True):
    p = os.path.join(src, rel)
    im = Image.open(p)
    if im.mode == "RGB":
        is_opaque = rel.replace("\\", "/") in OPAQUE_ASSETS
        if is_opaque or not cut_rgb:
            im = im.convert("RGBA")
        else:
            im, frac = _cut_background(im)
            if report is not None:
                report.append((rel, "RGB->RGBA cut bg=%.3f" % frac))
    else:
        im = im.convert("RGBA")
    im = _rotate_to_plus_x(im, ORIENT_DEG.get(rel.replace("\\", "/").rsplit(".", 1)[0], 0.0))
    if size is not None:
        out = im.resize((size, size), Image.Resampling.LANCZOS)
        arr = np.asarray(out, dtype=np.uint8).copy()
        if rel.replace("\\", "/") not in OPAQUE_ASSETS:
            arr[..., 3][arr[..., 3] < 8] = 0
            for y, x in ((0, 0), (0, -1), (-1, 0), (-1, -1)):
                arr[y, x, 3] = 0
        return Image.fromarray(arr, "RGBA")
    return _resize_rgba(im, max_edge=max_edge, square=square)


def save_png(im, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, "PNG", optimize=True)


def build_manifest(src):
    manifest = {}
    for key, (count, fps, loop, frames) in ANIM_SPECS.items():
        names = _frame_names(key)
        manifest[key] = {
            "frames": ["%s/%s.png" % (key, n) for n in names],
            "count": count,
            "size": [ANIM_SIZE, ANIM_SIZE],
            "fps": fps,
            "mode": "loop" if loop else "once",
            "loop": loop,
        }
    return manifest


def clean_dir(path, keep=None):
    if not os.path.isdir(path):
        return
    for name in os.listdir(path):
        if keep and name in keep:
            continue
        p = os.path.join(path, name)
        if os.path.isdir(p):
            shutil.rmtree(p)
        else:
            os.remove(p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=DEFAULT_SRC)
    ap.add_argument("--out-battle", default=os.path.join(ROOT, "assets"), help="仓库 assets 顶层（战斗素材交付路径）")
    ap.add_argument("--out-repo-res", default=os.path.join(ROOT, "assets", "resources", "textures"))
    ap.add_argument("--out-cocos-res", default=os.path.join(r"D:\games\tanshefangxian\NewProject_1", "assets", "resources", "textures"))
    ap.add_argument("--preview-dir", default="")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    src = args.src
    report = []
    total_bytes = 0
    written = {}

    def emit(im, *paths):
        nonlocal total_bytes
        for p in paths:
            if args.dry_run:
                continue
            save_png(im, p)
        # 估算体积：写到临时内存统计（dry-run 时不落盘，用 BytesIO）
        import io
        buf = io.BytesIO()
        im.save(buf, "PNG", optimize=True)
        total_bytes += buf.tell()
        for p in paths:
            written[p] = buf.tell()

    # 1) 战斗静态素材
    for cat, items in BATTLE_STATIC.items():
        for name, size in items.items():
            rel = "%s/%s.png" % (cat, name)
            im = process_static(src, rel, size=size, report=report)
            emit(
                im,
                os.path.join(args.out_battle, cat, name + ".png"),
                os.path.join(args.out_repo_res, cat, name + ".png"),
                os.path.join(args.out_cocos_res, cat, name + ".png"),
            )

    # 2) 动画序列帧
    for key in ANIM_SPECS:
        for name in _frame_names(key):
            im = process_anim_frame(src, key, name, report=report)
            emit(
                im,
                os.path.join(args.out_battle, "animations", key, name + ".png"),
                os.path.join(args.out_repo_res, "animations", key, name + ".png"),
                os.path.join(args.out_cocos_res, "animations", key, name + ".png"),
            )

    # 3) maps
    maps_dir = os.path.join(src, "maps")
    for f in sorted(os.listdir(maps_dir)):
        if not f.lower().endswith(".png"):
            continue
        rel = "maps/" + f
        im = process_static(src, rel, max_edge=MAP_MAX_EDGE, report=report)
        emit(
            im,
            os.path.join(args.out_battle, "maps", f),
            os.path.join(args.out_repo_res, "maps", f),
            os.path.join(args.out_cocos_res, "maps", f),
        )

    # 4) startup
    startup_dir = os.path.join(src, "startup")
    for f in sorted(os.listdir(startup_dir)):
        if not f.lower().endswith(".png"):
            continue
        rel = "startup/" + f
        rule = STARTUP_RULES.get(os.path.splitext(f)[0], {"max_edge": 256})
        im = process_static(src, rel, max_edge=rule["max_edge"], square=rule.get("square", False), report=report)
        emit(
            im,
            os.path.join(args.out_battle, "startup", f),
            os.path.join(args.out_repo_res, "startup", f),
            os.path.join(args.out_cocos_res, "startup", f),
        )

    # 5) ui
    ui_dir = os.path.join(src, "ui")
    for dp, dn, fn in os.walk(ui_dir):
        for f in sorted(fn):
            if not f.lower().endswith(".png"):
                continue
            rel = os.path.relpath(os.path.join(dp, f), src).replace("\\", "/")
            sub = os.path.relpath(dp, ui_dir).replace("\\", "/")
            if sub == "icons":
                im = process_static(src, rel, size=UI_ICON_SIZE, report=report)
            elif sub == "skills":
                im = process_static(src, rel, size=SKILL_ICON_SIZE, report=report)
            else:
                im = process_static(src, rel, max_edge=UI_MAX_EDGE, report=report)
            out_rel = os.path.join("ui", sub, f)
            emit(
                im,
                os.path.join(args.out_battle, out_rel),
                os.path.join(args.out_repo_res, out_rel),
                os.path.join(args.out_cocos_res, out_rel),
            )

    # 6) animations.json 写到仓库 assets/animations/animations.json（资源目录不放 json）
    manifest = build_manifest(src)
    if not args.dry_run:
        mp = os.path.join(args.out_battle, "animations", "animations.json")
        os.makedirs(os.path.dirname(mp), exist_ok=True)
        with open(mp, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, ensure_ascii=False, indent=2)
            fh.write("\n")

    print("=== cut report (%d) ===" % len(report))
    for r in report:
        print("  %-55s %s" % r)
    print("=== summary ===")
    print("files written (unique targets):", len(written))
    print("total estimated bytes: %.2f MB" % (total_bytes / 1024.0 / 1024.0))
    # 分类统计（按写入的唯一路径）
    cats = {}
    for p, sz in written.items():
        key = None
        for marker in ("/animations/", "/towers/", "/mirrors/", "/enemies/", "/bullets/", "/effects/", "/maps/", "/startup/", "/ui/"):
            if marker in p.replace("\\", "/"):
                key = marker.strip("/")
                break
        cats.setdefault(key or "other", [0, 0])
        cats[key or "other"][0] += 1
        cats[key or "other"][1] += sz
    for k, (n, sz) in sorted(cats.items(), key=lambda kv: -kv[1][1]):
        print("  %-12s %3d files  %.2f MB" % (k, n, sz / 1024.0 / 1024.0))


if __name__ == "__main__":
    main()
