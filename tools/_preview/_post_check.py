import os
from PIL import Image
import numpy as np
root = r"c:\Users\EDY\Desktop\wxgame-base\assets"
for rel in ["animations/mirror_placement/mirror_placement_03_valid.png","animations/mirror_placement/mirror_placement_04_confirmed.png","animations/tower_fire/tower_fire_02.png","animations/enemy_normal_walk/enemy_normal_walk_01.png","animations/explosion/explosion_01.png","animations/hit_spark/hit_spark_03.png","animations/shockwave_ring/shockwave_01.png","towers/tower_basic.png","mirrors/mirror_normal.png","enemies/enemy_boss_red.png","ui/panels/panel_large_blue.png","ui/icons/icon_coin.png","startup/splash_background.png"]:
    p = os.path.join(root, rel)
    im = Image.open(p)
    a = np.asarray(im.convert("RGBA"))[...,3]
    print(f"{rel}\t{im.mode}\t{im.size}\ta0={(a==0).mean():.2f}\ta255={(a==255).mean():.2f}\tcorners={[int(a[0,0]),int(a[0,-1]),int(a[-1,0]),int(a[-1,-1])]}\t{os.path.getsize(p)//1024}KB")
