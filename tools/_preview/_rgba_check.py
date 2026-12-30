import os, glob
from PIL import Image
import numpy as np
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures\animations"
for dp, dn, fn in os.walk(base):
    for f in sorted(fn):
        if not f.lower().endswith(".png"): continue
        p = os.path.join(dp, f)
        im = Image.open(p)
        if im.mode != "RGBA": continue
        arr = np.asarray(im.convert("RGBA"))
        a = arr[...,3]
        w,h = a.shape
        corners = [int(a[0,0]), int(a[0,-1]), int(a[-1,0]), int(a[-1,-1])]
        a0 = (a==0).mean(); a255=(a==255).mean()
        border = np.concatenate([a[0], a[-1], a[:,0], a[:,-1]])
        hard = int((border>=64).sum())
        print(f"{os.path.relpath(p, base)}\tcorners={corners}\ta0={a0:.2f}\ta255={a255:.2f}\tborder_hard={hard}\tborder_max={int(border.max())}")
