from __future__ import annotations

import csv
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(r"C:\Users\EDY\Desktop\wxgame-base\assets\resources\textures")
OUT = Path(r"C:\Users\EDY\Desktop\wxgame-base\docs\art\contact_sheets")
REPORT = Path(r"C:\Users\EDY\Desktop\wxgame-base\docs\art\asset_quality_report.csv")
THUMB = 170
LABEL_H = 42
COLS = 5
BG = (24, 30, 44)
LABEL_BG = (12, 16, 26)

OUT.mkdir(parents=True, exist_ok=True)

def font(size: int = 14):
    for name in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/arial.ttf"):
        if Path(name).exists():
            return ImageFont.truetype(name, size)
    return ImageFont.load_default()

F = font(13)

def safe_text(draw, xy, text, fill=(230, 238, 255)):
    try:
        draw.text(xy, text, font=F, fill=fill)
    except Exception:
        pass

def alpha_bbox(im: Image.Image):
    if im.mode in ("RGBA", "LA"):
        return im.getchannel("A").getbbox()
    return None

def groups():
    files = sorted(p for p in ROOT.rglob("*") if p.suffix.lower() in {".png", ".jpg", ".jpeg"})
    result = {}
    for p in files:
        rel = p.relative_to(ROOT)
        # animations/<anim>；ui/<subdir>；其他一级分类
        parts = rel.parts
        if parts[0] in {"animations", "ui"} and len(parts) >= 3:
            key = "/".join(parts[:2])
        else:
            key = parts[0]
        result.setdefault(key, []).append(p)
    return result

def make_sheet(key: str, files: list[Path], index: int):
    rows = (len(files) + COLS - 1) // COLS
    cell_w, cell_h = THUMB + 16, THUMB + LABEL_H + 16
    sheet = Image.new("RGB", (COLS * cell_w, rows * cell_h), BG)
    draw = ImageDraw.Draw(sheet)
    for i, p in enumerate(files):
        r, c = divmod(i, COLS)
        x, y = c * cell_w + 8, r * cell_h + 8
        draw.rectangle([x, y, x + THUMB, y + THUMB], fill=(42, 50, 68))
        try:
            im = Image.open(p).convert("RGBA")
            im.thumbnail((THUMB - 8, THUMB - 8), Image.Resampling.LANCZOS)
            ix = x + (THUMB - im.width) // 2
            iy = y + (THUMB - im.height) // 2
            sheet.paste(im, (ix, iy), im)
        except Exception as e:
            safe_text(draw, (x + 4, y + 4), f"ERR {e}", (255, 120, 120))
        name = p.stem
        if len(name) > 24:
            name = name[:23] + "…"
        draw.rectangle([x, y + THUMB, x + THUMB, y + THUMB + LABEL_H], fill=LABEL_BG)
        safe_text(draw, (x + 4, y + THUMB + 4), name)
        try:
            with Image.open(p) as probe:
                safe_text(draw, (x + 4, y + THUMB + 22), f"{probe.width}x{probe.height}")
        except Exception:
            pass
    safe_name = key.replace("/", "__") + f"_{index:02d}.jpg"
    path = OUT / safe_name
    sheet.save(path, quality=88)
    return path

report = []
for key, files in groups().items():
    for idx, start in enumerate(range(0, len(files), 25)):
        batch = files[start:start + 25]
        make_sheet(key, batch, idx + 1)
    for p in files:
        try:
            with Image.open(p) as im:
                bbox = alpha_bbox(im)
                alpha_used = None
                if bbox:
                    alpha_used = round((bbox[2]-bbox[0]) * (bbox[3]-bbox[1]) / max(1, im.width*im.height), 4)
                report.append({
                    "group": key,
                    "file": str(p.relative_to(ROOT)),
                    "width": im.width,
                    "height": im.height,
                    "mode": im.mode,
                    "bytes": p.stat().st_size,
                    "alpha_coverage": alpha_used if alpha_used is not None else "",
                })
        except Exception as e:
            report.append({"group": key, "file": str(p.relative_to(ROOT)), "error": str(e)})

with REPORT.open("w", encoding="utf-8-sig", newline="") as f:
    writer = csv.DictWriter(f, fieldnames=["group","file","width","height","mode","bytes","alpha_coverage","error"])
    writer.writeheader()
    writer.writerows(report)

print(f"groups={len(groups())} images={len(report)}")
print(OUT)
