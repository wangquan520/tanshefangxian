import os
from PIL import Image, ImageDraw
root = r"c:\Users\EDY\Desktop\wxgame-base\assets"
files = [
    "mirrors/mirror_normal.png", "mirrors/mirror_blue.png", "mirrors/mirror_purple.png",
    "towers/tower_basic.png", "enemies/enemy_normal_green.png", "enemies/enemy_boss_red.png",
    "animations/enemy_normal_hit/enemy_normal_hit_01.png", "animations/enemy_normal_hit/enemy_normal_hit_02.png",
    "animations/enemy_normal_idle/enemy_normal_idle_01.png", "animations/enemy_normal_walk/enemy_normal_walk_01.png",
    "animations/mirror_placement/mirror_placement_03_valid.png", "animations/mirror_bounce/mirror_bounce_01.png",
    "animations/hit_spark/hit_spark_03.png", "animations/shockwave_ring/shockwave_03.png",
    "animations/tower_fire/tower_fire_01.png", "effects/effect_ice_burst.png",
    "effects/effect_critical_star.png", "effects/effect_purple_ring.png",
]
cols = 6
cell = 160
rows = (len(files)+cols-1)//cols
sheet = Image.new("RGB", (cols*cell, rows*(cell+16)), (30, 36, 52))
d = ImageDraw.Draw(sheet)
for i, rel in enumerate(files):
    p = os.path.join(root, rel)
    im = Image.open(p).convert("RGBA")
    im.thumbnail((cell-8, cell-8))
    x = (i%cols)*cell + (cell-im.width)//2
    y = (i//cols)*(cell+16) + (cell-im.height)//2
    sheet.paste(im, (x, y), im)
    d.text(((i%cols)*cell+2, (i//cols)*(cell+16)+cell+1), os.path.basename(rel)[:24], fill=(220,230,245))
out = r"c:\Users\EDY\Desktop\wxgame-base\tools\_preview\new_frames\sheet_assets2.png"
sheet.save(out)
print("saved", out, sheet.size)
