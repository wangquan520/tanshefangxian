"""一次性修复：让当前 Cocos 工程（仓库根）能直接启动。

1. 把旧工程 Main.scene 复制到 assets/scenes/Main.scene，并把 Canvas 上 GameManager
   组件的 UUID 压缩编码替换为新工程 GameManager.ts.meta 的 UUID 对应值；
2. 为 resources/textures 下 147 张 PNG 的 .meta 补齐 sprite-frame 子资源
   （沿用旧工程同图 meta 的 trim 字段，只保留新工程贴图自身的 uuid）。
"""
import json
import os
import uuid as uuidlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OLD_PROJ = r"D:\games\tanshefangxian\NewProject_1"
NEW_TEX = os.path.join(ROOT, "assets", "resources", "textures")
OLD_TEX = os.path.join(OLD_PROJ, "assets", "resources", "textures")

B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def compress_uuid(u: str) -> str:
    h = u.replace("-", "")
    out = h[:5]
    rest = h[5:]
    for i in range(0, len(rest), 3):
        n = int(rest[i:i + 3], 16)
        out += B64[n >> 6] + B64[n & 63]
    return out


def fix_meta():
    changed = 0
    missing = 0
    for dp, _dn, fn in os.walk(NEW_TEX):
        for f in fn:
            if not f.endswith(".png.meta"):
                continue
            new_path = os.path.join(dp, f)
            rel = os.path.relpath(new_path, NEW_TEX)
            old_path = os.path.join(OLD_TEX, rel)
            if not os.path.exists(old_path):
                missing += 1
                print("  [skip] 旧 meta 不存在:", rel)
                continue
            with open(new_path, encoding="utf-8") as fh:
                new_meta = json.load(fh)
            with open(old_path, encoding="utf-8") as fh:
                old_meta = json.load(fh)
            new_uuid = new_meta.get("uuid")
            old_uuid = old_meta.get("uuid")
            if not new_uuid or not old_uuid:
                missing += 1
                continue
            text = json.dumps(old_meta, ensure_ascii=False, indent=2)
            text = text.replace(old_uuid, new_uuid)
            with open(new_path, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(text + "\n")
            changed += 1
    print("meta updated:", changed, "skipped:", missing)


def fix_scene():
    src = os.path.join(OLD_PROJ, "assets", "scenes", "Main.scene")
    dst_dir = os.path.join(ROOT, "assets", "scenes")
    os.makedirs(dst_dir, exist_ok=True)
    with open(os.path.join(ROOT, "assets", "scripts", "core", "GameManager.ts.meta"), encoding="utf-8") as fh:
        gm_uuid = json.load(fh)["uuid"]
    new_type = compress_uuid(gm_uuid)
    old_type = "e941fyTBqZPrImDNq1z5xV3"
    with open(src, encoding="utf-8") as fh:
        text = fh.read()
    assert old_type in text, "旧场景中未找到 GameManager 组件 type"
    text = text.replace(old_type, new_type)

    scene_uuid = str(uuidlib.uuid4())
    text = text.replace('"_id": "497a0cd5-c869-4bfe-81e9-5c60e48ce467"', '"_id": "%s"' % scene_uuid)
    dst = os.path.join(dst_dir, "Main.scene")
    with open(dst, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)

    with open(os.path.join(OLD_PROJ, "assets", "scenes", "Main.scene.meta"), encoding="utf-8") as fh:
        scene_meta = json.load(fh)
    scene_meta["uuid"] = scene_uuid
    with open(dst + ".meta", "w", encoding="utf-8", newline="\n") as fh:
        json.dump(scene_meta, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    with open(os.path.join(OLD_PROJ, "assets", "scenes.meta"), encoding="utf-8") as fh:
        dir_meta = json.load(fh)
    dir_meta["uuid"] = str(uuidlib.uuid4())
    with open(os.path.join(ROOT, "assets", "scenes.meta"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(dir_meta, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("scene written:", dst, "GameManager type:", new_type, "scene uuid:", scene_uuid)


def fix_project_settings():
    p = os.path.join(ROOT, "settings", "v2", "packages", "project.json")
    with open(p, encoding="utf-8") as fh:
        data = json.load(fh)
    dr = data.setdefault("general", {}).setdefault("designResolution", {})
    dr["width"] = 960
    dr["height"] = 640
    dr["fitWidth"] = True
    dr["fitHeight"] = True
    with open(p, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("project.json designResolution:", dr)


if __name__ == "__main__":
    fix_meta()
    fix_scene()
    fix_project_settings()
