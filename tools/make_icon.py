#!/usr/bin/env python3
"""VeeDeck 图标生成器。

设计: 雷达 ping —— 中心信号点 + 同心扩散环 + 取景角标 (不是转盘)。
  - 中心实心圆点 = 一次 ping 的源
  - 内环整圈 + 两道外环(断开成弧) = 信号向外扩散
  - 四角取景框 = 截屏/看屏幕
  - 深紫底 + 荧光黄/洋红 霓虹色

用法:
  python tools/make_icon.py
输出:
  build/icon.png (512) / build/icon.ico (16..256) / tmp/icon_preview.png / tmp/icon_sizes.png
"""
import math
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
N = 2048
U = N / 1024.0
NEON = (255, 228, 70)
MAG = (255, 58, 140)
CREAM = (246, 238, 222)


def S(v):
    return int(round(v * U))


def rrect_mask(radius=224, inset=52):
    m = Image.new("L", (N, N), 0)
    ImageDraw.Draw(m).rounded_rectangle([S(inset), S(inset), S(1024 - inset), S(1024 - inset)], radius=S(radius), fill=255)
    return m


def vgrad(top, bot, mask):
    g = Image.new("RGB", (1, N))
    px = g.load()
    for y in range(N):
        t = y / (N - 1)
        px[0, y] = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3))
    g = g.resize((N, N))
    out = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    out.paste(g, (0, 0), mask)
    return out


def tinted(img, color, alpha):
    a = img.getchannel("A").point(lambda v: int(v * alpha))
    out = Image.new("RGBA", (N, N), color + (0,))
    out.putalpha(a)
    return out


def glow(layer, color, radius=40, alpha=0.8):
    return tinted(layer.filter(ImageFilter.GaussianBlur(S(radius))), color, alpha)


def bg_dots(bg):
    d = ImageDraw.Draw(bg)
    for gy in range(0, 1024, 56):
        for gx in range(0, 1024, 56):
            if (gx // 56 + gy // 56) % 2 == 0:
                d.ellipse([S(gx + 24), S(gy + 24), S(gx + 32), S(gy + 32)], fill=(255, 255, 255, 10))
    return bg


def ring_layer(cx, cy, rad, width, color, a0=0, a1=360, steps=90):
    l = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    d = ImageDraw.Draw(l)
    if a1 - a0 >= 360:
        d.ellipse([S(cx - rad), S(cy - rad), S(cx + rad), S(cy + rad)], outline=color + (255,), width=S(width))
    else:
        pts = [(cx + rad * math.cos(math.radians(a0 + (a1 - a0) * i / steps)),
                cy + rad * math.sin(math.radians(a0 + (a1 - a0) * i / steps))) for i in range(steps + 1)]
        d.line([(S(x), S(y)) for x, y in pts], fill=color + (255,), width=S(width), joint="curve")
    return l


def build():
    bg = bg_dots(vgrad((42, 16, 74), (9, 4, 22), rrect_mask()))
    cx, cy = 512.0, 512.0

    rings = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    rings = Image.alpha_composite(rings, ring_layer(cx, cy, 150, 34, NEON))
    rings = Image.alpha_composite(rings, ring_layer(cx, cy, 262, 30, NEON, -70, 70))
    rings = Image.alpha_composite(rings, ring_layer(cx, cy, 372, 26, MAG, -60, 60))
    rings = Image.alpha_composite(rings, ring_layer(cx, cy, 372, 26, MAG, 110, 250))

    dot = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    ImageDraw.Draw(dot).ellipse([S(cx - 62), S(cy - 62), S(cx + 62), S(cy + 62)], fill=NEON + (255,))

    # 取景角标
    bracket = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bracket)
    inset, arm, w = 150, 110, 26
    for sx, sy in [(1, 1), (-1, 1), (1, -1), (-1, -1)]:
        x0 = inset if sx > 0 else 1024 - inset
        y0 = inset if sy > 0 else 1024 - inset
        bd.line([(S(x0), S(y0)), (S(x0 + sx * arm), S(y0))], fill=CREAM + (170,), width=S(w))
        bd.line([(S(x0), S(y0)), (S(x0), S(y0 + sy * arm))], fill=CREAM + (170,), width=S(w))

    layer = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    layer = Image.alpha_composite(layer, glow(rings, NEON, 42, 0.6))
    layer = Image.alpha_composite(layer, glow(rings, (255, 246, 170), 12, 0.9))
    layer = Image.alpha_composite(layer, rings)
    layer = Image.alpha_composite(layer, glow(dot, NEON, 40, 0.9))
    layer = Image.alpha_composite(layer, dot)
    layer = Image.alpha_composite(layer, bracket)

    out = bg.copy()
    out.alpha_composite(layer)
    return Image.composite(out, Image.new("RGBA", (N, N), (0, 0, 0, 0)), rrect_mask())


def main():
    img = build()
    build_dir = os.path.join(ROOT, "build")
    os.makedirs(build_dir, exist_ok=True)
    os.makedirs(os.path.join(ROOT, "tmp"), exist_ok=True)
    img.resize((1024, 1024), Image.LANCZOS).save(os.path.join(ROOT, "tmp", "icon_preview.png"))
    img.resize((512, 512), Image.LANCZOS).save(os.path.join(build_dir, "icon.png"))

    sizes = [256, 128, 64, 48, 32, 24, 16]
    icos = [img.resize((s, s), Image.LANCZOS) for s in sizes]
    icos[0].save(os.path.join(build_dir, "icon.ico"), format="ICO", sizes=[(s, s) for s in sizes])

    sheet = Image.new("RGBA", (560, 240), (245, 246, 248, 255))
    for idx, bgc in enumerate([(245, 246, 248, 255), (28, 30, 36, 255)]):
        strip = Image.new("RGBA", (560, 120), bgc)
        x = 16
        for s in [16, 24, 32, 48, 64]:
            strip.alpha_composite(img.resize((s, s), Image.LANCZOS), (x, (120 - s) // 2))
            x += s + 22
        sheet.paste(strip, (0, idx * 120))
    sheet.save(os.path.join(ROOT, "tmp", "icon_sizes.png"))
    print("saved build/icon.png (512), build/icon.ico", sizes)


if __name__ == "__main__":
    main()
