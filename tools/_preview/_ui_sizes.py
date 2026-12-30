import os
from PIL import Image
import numpy as np
base = r"c:\Users\EDY\Desktop\wxgame-base\sucai\generated_assets\cocos_import\textures"
for sub in ["ui/panels","ui/feedback","ui/flow","ui/level","ui/rewards","ui/tutorial","ui/skills"]:
    for f in sorted(os.listdir(os.path.join(base, sub))):
        if not f.endswith(".png"): continue
        p = os.path.join(base, sub, f)
        im = Image.open(p)
        print(f"{sub}/{f}\t{im.mode}\t{im.size[0]}x{im.size[1]}\t{os.path.getsize(p)//1024}KB")
