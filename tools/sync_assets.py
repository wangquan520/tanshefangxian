"""旧版同步脚本（已废弃）。

历史用途：把第一批素材目录 game_assets/ 同步到交付目录 assets/。
该目录与旧 88 张素材已废弃，当前请使用新素材导入脚本：

    python tools/import_generated_assets.py   # 从 sucai/generated_assets/cocos_import/textures 导入（147 PNG × 3 处 + animations.json）
    python tools/check_assets_v2.py           # 校验 assets/ 下全部 PNG 与 animations.json 一致性

如只需要把仓库 assets/ 顶层已导入的素材重新复制到 resources/textures（不重新缩放/抠图），可参考
assets/resources/README.md 中的说明，或直接运行：

    python tools/import_generated_assets.py --src sucai/generated_assets/cocos_import/textures
"""
import sys


def main():
    print("sync_assets.py 已废弃：请运行 python tools/import_generated_assets.py（新素材包导入）")
    print("说明见 assets/resources/README.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
