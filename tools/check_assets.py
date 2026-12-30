"""校验 game_assets 下 PNG：存在性 / 尺寸 / 模式 / 透明底 / 重复。"""
import hashlib
import os
import sys

import numpy as np
from PIL import Image

root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "game_assets")
paths = []
for dp, dn, fn in os.walk(root):
    for f in sorted(fn):
        if f.lower().endswith(".png"):
            paths.append(os.path.join(dp, f))
paths.sort()

hashes = {}
rows = []
for p in paths:
    im = Image.open(p)
    arr = np.asarray(im.convert("RGBA"))
    alpha = arr[..., 3]
    tot = float(alpha.size)
    a0 = float((alpha == 0).sum()) / tot
    a255 = float((alpha == 255).sum()) / tot
    corners = [int(alpha[0, 0]), int(alpha[0, -1]), int(alpha[-1, 0]), int(alpha[-1, -1])]
    h = hashlib.md5(open(p, "rb").read()).hexdigest()[:10]
    hashes.setdefault(h, []).append(os.path.relpath(p, root))
    rows.append((os.path.relpath(p, root), im.size, im.mode, a0, a255, corners, h))

print("%-46s %-9s %-4s %-6s %-6s %-18s %s" % ("path", "size", "mode", "a0", "a255", "corners", "md5"))
for r in rows:
    print("%-46s %-9s %-4s %-6.3f %-6.3f %-18s %s" % (r[0], "%dx%d" % r[1], r[2], r[3], r[4], str(r[5]), r[6]))

print("\n--- duplicate check (same md5) ---")
dups = {k: v for k, v in hashes.items() if len(v) > 1}
if dups:
    for k, v in dups.items():
        print("DUP:", v)
else:
    print("none")
print("total files:", len(paths))
