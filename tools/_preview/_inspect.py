import os, glob
from PIL import Image
import numpy as np
root = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures"
for sub in ["mirrors","effects","bullets","enemies","towers"]:
    for p in sorted(glob.glob(os.path.join(root, sub, "*.png"))):
        im = Image.open(p)
        arr = np.asarray(im)
        mode = im.mode
        size = im.size
        a = arr[...,3] if arr.ndim==3 and arr.shape[2]==4 else None
        if a is not None:
            mask = a > 20
            rgb = arr[...,:3][mask]
            corners = [int(a[0,0]), int(a[0,-1]), int(a[-1,0]), int(a[-1,-1])]
        else:
            rgb = arr.reshape(-1,3)
            corners = None
        mean = rgb.mean(axis=0).astype(int) if len(rgb) else [0,0,0]
        # 计算主要色相
        import colorsys
        m = rgb[::max(1,len(rgb)//5000)]/255.0
        if len(m):
            hsv = np.array([colorsys.rgb_to_hsv(*c) for c in m])
            hue = hsv[:,0].mean()*360
            sat = hsv[:,1].mean()
            val = hsv[:,2].mean()
        else:
            hue=sat=val=0
        print(f"{sub}/{os.path.basename(p)} {mode} {size} corners={corners} mean={list(mean)} hue={hue:.0f} sat={sat:.2f} val={val:.2f} filesize={os.path.getsize(p)//1024}KB")
