import numpy as np
from PIL import Image
p = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures\animations\mirror_placement\mirror_placement_03_valid.png"
im = Image.open(p).convert("RGB")
im.thumbnail((256,256))
a = np.asarray(im, dtype=np.int16)
mx = a.max(axis=2); mn = a.min(axis=2)
cand = (mx > 165) & ((mx - mn) < 65)
# 未做泛洪，直接看非候选像素颜色分布
fg = ~cand
print("size", a.shape, "noncand frac", fg.mean())
ys, xs = np.where(fg)
if len(xs):
    print("bbox", xs.min(), ys.min(), xs.max(), ys.max())
    cols = a[fg]
    print("fg mean rgb", cols.mean(axis=0).astype(int), "max", cols.max(axis=0), "min", cols.min(axis=0))
    # 采样一些前景像素
    idx = np.linspace(0, len(cols)-1, 10).astype(int)
    print("sample", [tuple(c) for c in cols[idx]])
# 边缘颜色统计
edge = np.concatenate([a[0].reshape(-1,3), a[-1].reshape(-1,3), a[:,0].reshape(-1,3), a[:,-1].reshape(-1,3)])
print("edge mean", edge.mean(axis=0).astype(int), "min", edge.min(axis=0), "max", edge.max(axis=0))
