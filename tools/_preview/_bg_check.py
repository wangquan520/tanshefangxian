import os
from PIL import Image
import numpy as np
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures"
for sub in ["maps","startup","ui"]:
    for dp, dn, fn in os.walk(os.path.join(base, sub)):
        for f in sorted(fn):
            if not f.lower().endswith(".png"): continue
            p = os.path.join(dp, f)
            im = Image.open(p)
            arr = np.asarray(im.convert("RGBA"))
            a = arr[...,3]
            c = [int(a[0,0]),int(a[0,-1]),int(a[-1,0]),int(a[-1,-1])]
            a0 = (a==0).mean()
            if any(x != 0 for x in c) or a0 < 0.02:
                print(f"{os.path.relpath(p,base)}\t{im.mode}\t{im.size}\tmode={im.mode}\tcorners={c}\ta0={a0:.2f}")
