import os
from PIL import Image
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures\animations"
for dp, dn, fn in os.walk(base):
    for f in sorted(fn):
        if not f.lower().endswith(".png"): continue
        p = os.path.join(dp, f)
        im = Image.open(p)
        rel = os.path.relpath(p, base).replace("\\","/")
        rgb = im.convert("RGB")
        w,h = rgb.size
        c = [rgb.getpixel(xy) for xy in [(0,0),(w-1,0),(0,h-1),(w-1,h-1)]]
        print(f"{rel}\t{im.mode}\t{im.size[0]}x{im.size[1]}\tcorners={c}")
