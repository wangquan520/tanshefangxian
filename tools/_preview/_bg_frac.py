import os
from collections import deque
import numpy as np
from PIL import Image
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures\animations"
rgb_frames = []
for dp, dn, fn in os.walk(base):
    for f in sorted(fn):
        if f.endswith(".png"):
            p = os.path.join(dp, f)
            im = Image.open(p)
            if im.mode != "RGB":
                continue
            rgb_frames.append((p, im))

def cut(im):
    a = np.asarray(im.convert("RGB"), dtype=np.int16)
    mx = a.max(axis=2); mn = a.min(axis=2)
    cand = (mx > 165) & ((mx - mn) < 65)
    h, w = cand.shape
    bg = np.zeros((h, w), dtype=bool)
    dq = deque()
    for x in range(w):
        if cand[0, x]: bg[0, x] = True; dq.append((0, x))
        if cand[h-1, x] and not bg[h-1, x]: bg[h-1, x] = True; dq.append((h-1, x))
    for y in range(h):
        if cand[y, 0] and not bg[y, 0]: bg[y, 0] = True; dq.append((y, 0))
        if cand[y, w-1] and not bg[y, w-1]: bg[y, w-1] = True; dq.append((y, w-1))
    while dq:
        y, x = dq.popleft()
        if y > 0 and cand[y-1, x] and not bg[y-1, x]: bg[y-1, x] = True; dq.append((y-1, x))
        if y+1 < h and cand[y+1, x] and not bg[y+1, x]: bg[y+1, x] = True; dq.append((y+1, x))
        if x > 0 and cand[y, x-1] and not bg[y, x-1]: bg[y, x-1] = True; dq.append((y, x-1))
        if x+1 < w and cand[y, x+1] and not bg[y, x+1]: bg[y, x+1] = True; dq.append((y, x+1))
    fg = ~bg
    ys, xs = np.where(fg)
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())) if len(xs) else None
    return bg.mean(), fg.mean(), bbox

for p, im in rgb_frames:
    frac, fgfrac, bbox = cut(im)
    print(f"{os.path.relpath(p, base)}\tbg={frac:.3f}\tfg={fgfrac:.3f}\tbbox={bbox}")
