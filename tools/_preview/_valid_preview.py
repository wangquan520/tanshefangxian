import os
from collections import deque
import numpy as np
from PIL import Image, ImageDraw
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures\animations\mirror_placement\mirror_placement_03_valid.png"
im = Image.open(base).convert("RGB")
im.thumbnail((400, 400))
im.save(r"c:\Users\EDY\Desktop\wxgame-base\tools\_preview\new_frames\valid_orig_small.png")
# 抠图后合成到棋盘背景查看
big = Image.open(base).convert("RGB")
big.thumbnail((512, 512))
a = np.asarray(big, dtype=np.int16)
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
rgba = np.dstack([a.astype(np.uint8), np.where(bg, 0, 255).astype(np.uint8)])
cut = Image.fromarray(rgba, "RGBA")
canvas = Image.new("RGBA", cut.size, (40, 40, 60, 255))
canvas.alpha_composite(cut)
canvas.convert("RGB").save(r"c:\Users\EDY\Desktop\wxgame-base\tools\_preview\new_frames\valid_cut_small.png")
print("ok", cut.size, "bg frac", bg.mean())
