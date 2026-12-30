"""生成第一批素材预览图（仅用于检查，不替代独立素材）。"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GA = os.path.join(ROOT, "game_assets")
OUT = os.path.join(ROOT, "tools", "_preview")
os.makedirs(OUT, exist_ok=True)

items = [
    ("towers/tower_basic.png", "tower_basic"),
    ("towers/tower_basic_idle.png", "tower_basic_idle"),
    ("towers/tower_basic_attack.png", "tower_basic_attack"),
    ("towers/tower_basic_upgraded.png", "tower_basic_upgraded"),
    ("towers/tower_basic_glow.png", "tower_basic_glow"),
    ("mirrors/mirror_base.png", "mirror_base"),
    ("mirrors/mirror_normal.png", "mirror_normal"),
    ("mirrors/mirror_strong.png", "mirror_strong"),
    ("mirrors/mirror_split.png", "mirror_split"),
    ("mirrors/mirror_active.png", "mirror_active"),
    ("mirrors/mirror_hit_effect.png", "mirror_hit_effect"),
    ("bullets/bullet_normal.png", "bullet_normal"),
    ("bullets/bullet_pierce.png", "bullet_pierce"),
    ("bullets/bullet_split.png", "bullet_split"),
    ("bullets/bullet_explosive.png", "bullet_explosive"),
    ("bullets/bullet_chain.png", "bullet_chain"),
    ("bullets/bullet_crit.png", "bullet_crit"),
    ("bullets/bullet_multi.png", "bullet_multi"),
    ("enemies/normal/enemy_normal_idle.png", "enemy_normal"),
    ("enemies/fast/enemy_fast_idle.png", "enemy_fast"),
    ("enemies/tank/enemy_tank_idle.png", "enemy_tank"),
    ("enemies/boss/enemy_boss_idle.png", "enemy_boss"),
]

# 6 列网格，每格 240px
cols = 6
cell = 240
rows = (len(items) + cols - 1) // cols
bg = Image.new("RGB", (cols * cell, rows * cell), (14, 28, 58))
for i, (rel, name) in enumerate(items):
    im = Image.open(os.path.join(GA, rel)).convert("RGBA")
    im.thumbnail((cell - 20, cell - 20), Image.LANCZOS)
    x = (i % cols) * cell + (cell - im.width) // 2
    y = (i // cols) * cell + (cell - im.height) // 2
    bg.paste(im, (x, y), im)
bg.save(os.path.join(OUT, "batch1_preview.png"))
print("saved", os.path.join(OUT, "batch1_preview.png"), bg.size)

# 新增/修改素材放大图
big_names = [
    "towers/tower_basic_glow.png",
    "mirrors/mirror_base.png",
    "mirrors/mirror_active.png",
    "mirrors/mirror_hit_effect.png",
]
sheet = Image.new("RGB", (4 * 400, 400), (14, 28, 58))
for i, rel in enumerate(big_names):
    im = Image.open(os.path.join(GA, rel)).convert("RGBA")
    im = im.resize((380, 380), Image.LANCZOS)
    sheet.paste(im, (i * 400 + 10, 10), im)
sheet.save(os.path.join(OUT, "batch1_new_big.png"))
print("saved", os.path.join(OUT, "batch1_new_big.png"), sheet.size)
