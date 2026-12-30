"""程序化 2D 游戏素材绘制基础库（Pillow + NumPy）。

坐标全部用「最终 1x 像素」定义，内部用 supersampling 超采样绘制后 LANCZOS 缩小，
从而得到边缘干净的透明底 RGBA PNG。发光通过单独的 glow 图层高斯模糊后叠加。
"""
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SS = 4  # 超采样倍数


# ---------------------------------------------------------------- 颜色工具
def hexc(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def mixc(c1, c2, t):
    t = max(0.0, min(1.0, float(t)))
    return tuple(c1[i] * (1 - t) + c2[i] * t for i in range(3))


def lighten(c, t):
    return mixc(c, (255, 255, 255), t)


def darken(c, t):
    return mixc(c, (0, 0, 0), t)


# ---------------------------------------------------------------- 渐变规格
def solid(c):
    return ("solid", tuple(c))


def radial(cx, cy, rx, ry, stops):
    return ("radial", cx, cy, rx, ry, stops)


def linear(p0, p1, stops):
    return ("linear", p0, p1, stops)


def _as_spec(v):
    if v is None:
        return solid((0, 0, 0))
    if isinstance(v, tuple) and v and v[0] in ("solid", "radial", "linear"):
        return v
    return solid(v)


def _interp_stops(t, stops):
    ts = np.array([s[0] for s in stops], dtype=np.float32)
    cs = np.array([s[1] for s in stops], dtype=np.float32)
    out = np.empty(t.shape + (3,), dtype=np.float32)
    for c in range(3):
        out[..., c] = np.interp(t, ts, cs[:, c])
    return out


# ---------------------------------------------------------------- 几何辅助
def star_points(cx, cy, r_out, r_in, n=4, rot=0.0):
    pts = []
    for i in range(n * 2):
        r = r_out if i % 2 == 0 else r_in
        a = math.radians(rot) + i * math.pi / n
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def star_ray(cx, cy, ang_deg, length, width, back=0.18):
    """指向 ang_deg 的细长菱形光芒。"""
    a = math.radians(ang_deg)
    dx, dy = math.cos(a), math.sin(a)
    px, py = -dy, dx
    w = width / 2.0
    return [
        (cx + dx * length, cy + dy * length),
        (cx + px * w, cy + py * w),
        (cx - dx * length * back, cy - dy * length * back),
        (cx - px * w, cy - py * w),
    ]


def rot_pts(pts, cx, cy, deg):
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    out = []
    for x, y in pts:
        dx, dy = x - cx, y - cy
        out.append((cx + dx * ca - dy * sa, cy + dx * sa + dy * ca))
    return out


def arc_pts(cx, cy, r, a0, a1, n=24):
    pts = []
    for i in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * i / n)
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


# ---------------------------------------------------------------- 画笔
class Painter:
    def __init__(self, size, ss=SS):
        self.size = size
        self.ss = ss
        self.W = size * ss
        self.a = np.zeros((self.W, self.W, 4), dtype=np.float32)
        self._glows = []

    # ---------- 底层合成 ----------
    def _apply(self, mask_img, spec, opacity=1.0):
        m = np.asarray(mask_img, dtype=np.float32) / 255.0
        ys, xs = np.nonzero(m > 0.003)
        if len(xs) == 0:
            return
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        y0, y1 = int(ys.min()), int(ys.max()) + 1
        mm = m[y0:y1, x0:x1]
        H, W = mm.shape
        spec = _as_spec(spec)
        if spec[0] == "solid":
            rgb = np.empty((H, W, 3), np.float32)
            rgb[...] = spec[1]
        else:
            gx = (np.arange(x0, x1, dtype=np.float32) + 0.5) / self.ss
            gy = (np.arange(y0, y1, dtype=np.float32) + 0.5) / self.ss
            X, Y = np.meshgrid(gx, gy)
            if spec[0] == "radial":
                _, cx, cy, rx, ry, stops = spec
                t = np.sqrt(((X - cx) / max(rx, 1e-3)) ** 2 + ((Y - cy) / max(ry, 1e-3)) ** 2)
            else:
                _, p0, p1, stops = spec
                dx, dy = p1[0] - p0[0], p1[1] - p0[1]
                t = ((X - p0[0]) * dx + (Y - p0[1]) * dy) / max(dx * dx + dy * dy, 1e-6)
            rgb = _interp_stops(np.clip(t, 0.0, 1.0), stops)
        sa = np.clip(mm * opacity, 0.0, 1.0)
        region = self.a[y0:y1, x0:x1]
        da = region[..., 3] / 255.0
        oa = sa + da * (1.0 - sa)
        w_src = sa[..., None]
        w_dst = (da * (1.0 - sa))[..., None]
        denom = np.maximum(oa[..., None], 1e-6)
        out_rgb = (rgb * w_src + region[..., :3] * w_dst) / denom
        region[..., :3] = np.where(oa[..., None] > 1e-6, out_rgb, 0.0)
        region[..., 3] = oa * 255.0

    # ---------- 基础形状（最终像素坐标） ----------
    def _new_mask(self):
        return Image.new("L", (self.W, self.W), 0)

    def ellipse(self, cx, cy, rx, ry, fill=None, opacity=1.0, outline=None, width=1.0):
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        box = [(cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s]
        if fill is not None:
            d.ellipse(box, fill=255)
        if outline is not None:
            d.ellipse(box, outline=255, width=max(1, int(round(width * s))))
        self._apply(mask, fill if fill is not None else outline, opacity)

    def ring(self, cx, cy, rx, ry, width, color, opacity=1.0):
        if ry is None:
            ry = rx
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        box = [(cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s]
        d.ellipse(box, outline=255, width=max(1, int(round(width * s))))
        self._apply(mask, color, opacity)

    def arc(self, cx, cy, r, start, end, width, color, opacity=1.0, rx=None, ry=None):
        rx = r if rx is None else rx
        ry = r if ry is None else ry
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        box = [(cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s]
        d.arc(box, start=start, end=end, fill=255, width=max(1, int(round(width * s))))
        self._apply(mask, color, opacity)

    def polygon(self, pts, fill=None, opacity=1.0, outline=None, width=0.0):
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        ppts = [(x * s, y * s) for x, y in pts]
        if fill is not None:
            d.polygon(ppts, fill=255)
        if outline is not None:
            d.line(ppts + [ppts[0]], fill=255, width=max(1, int(round(width * s))), joint="curve")
        self._apply(mask, fill if fill is not None else outline, opacity)

    def stroke(self, pts, width, color, opacity=1.0, closed=False):
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        ppts = [(x * s, y * s) for x, y in pts]
        if closed:
            ppts = ppts + [ppts[0]]
        w = max(1, int(round(width * s)))
        d.line(ppts, fill=255, width=w, joint="curve")
        # 圆头端点
        r = w / 2.0
        for x, y in (ppts[0], ppts[-1]):
            d.ellipse([x - r, y - r, x + r, y + r], fill=255)
        self._apply(mask, color, opacity)

    def rrect(self, x0, y0, x1, y1, radius, fill=None, opacity=1.0, outline=None, width=0.0):
        mask = self._new_mask()
        d = ImageDraw.Draw(mask)
        s = self.ss
        box = [x0 * s, y0 * s, x1 * s, y1 * s]
        if fill is not None:
            d.rounded_rectangle(box, radius=radius * s, fill=255)
        if outline is not None:
            d.rounded_rectangle(box, radius=radius * s, outline=255, width=max(1, int(round(width * s))))
        self._apply(mask, fill if fill is not None else outline, opacity)

    # ---------- 发光记录（渲染时在底图下方叠加） ----------
    def glow_ellipse(self, cx, cy, rx, ry, color, blur=10, strength=0.8):
        self._glows.append(("ellipse", (cx, cy, rx, ry), tuple(color), blur, strength))

    def glow_ring(self, cx, cy, r, width, color, blur=10, strength=0.8):
        self._glows.append(("ring", (cx, cy, r, width), tuple(color), blur, strength))

    def glow_poly(self, pts, color, blur=10, strength=0.8):
        self._glows.append(("polygon", list(pts), tuple(color), blur, strength))

    def glow_line(self, pts, width, color, blur=10, strength=0.8, closed=False):
        self._glows.append(("line", (list(pts), width, closed), tuple(color), blur, strength))

    # ---------- 输出 ----------
    def render(self):
        main = Image.fromarray(np.clip(self.a, 0, 255).astype(np.uint8), "RGBA")
        main = main.resize((self.size, self.size), Image.LANCZOS)
        if not self._glows:
            return main
        g = Image.new("RGBA", (self.size, self.size), (0, 0, 0, 0))
        for kind, geom, color, blur, strength in self._glows:
            m = Image.new("L", (self.size, self.size), 0)
            d = ImageDraw.Draw(m)
            if kind == "ellipse":
                cx, cy, rx, ry = geom
                d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)
            elif kind == "ring":
                cx, cy, r, w = geom
                d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=255, width=max(1, int(round(w))))
            elif kind == "polygon":
                d.polygon(geom, fill=255)
            elif kind == "line":
                pts, width, closed = geom
                pp = list(pts) + ([pts[0]] if closed else [])
                d.line(pp, fill=255, width=max(1, int(round(width))))
            layer = Image.new("RGBA", (self.size, self.size), color + (0,))
            layer.putalpha(m.point(lambda v, st=strength: int(min(255, v * st))))
            layer = layer.filter(ImageFilter.GaussianBlur(blur))
            g = Image.alpha_composite(g, layer)
        return Image.alpha_composite(g, main)


# ---------------------------------------------------------------- 通用绘制辅助
def outlined_poly(p, pts, fill, ow=8.0, color=None, opacity=1.0):
    """先用粗线描深色轮廓（外扩 ow），再填充内部。"""
    if ow > 0:
        p.stroke(pts, ow * 2.0, color, opacity=1.0, closed=True)
    p.polygon(pts, fill=fill, opacity=opacity)


def outlined_ellipse(p, cx, cy, rx, ry, fill, ow=8.0, color=None, opacity=1.0):
    if ow > 0:
        p.ellipse(cx, cy, rx + ow, ry + ow, fill=color)
    p.ellipse(cx, cy, rx, ry, fill=fill, opacity=opacity)


def save_png(img, path):
    import os
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if img.mode != "RGBA":
        img = img.convert("RGBA")
    img.save(path, "PNG", optimize=True)
