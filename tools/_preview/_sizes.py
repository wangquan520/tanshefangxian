import os, glob
from PIL import Image
for sub in ["animations","maps","startup","ui"]:
    base = os.path.join(r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures", sub)
    for dp, dn, fn in os.walk(base):
        for f in sorted(fn):
            if not f.lower().endswith(".png"): continue
            p = os.path.join(dp, f)
            im = Image.open(p)
            rel = os.path.relpath(p, base).replace("\\","/")
            print(f"{rel}\t{im.mode}\t{im.size[0]}x{im.size[1]}\t{os.path.getsize(p)//1024}KB")
