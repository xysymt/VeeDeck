#!/usr/bin/env python3
"""生成自制占位素材（assets_fallback/）—— 不含任何第三方美术/音频。

用途：仓库本身不带 Riot 素材；没运行 fetch-assets 脚本时用这套占位素材，
保证 clone 下来就能跑。运行 `node scripts/fetch-assets.mjs` 后会改用原版素材。

用法：python tools/make_fallback_assets.py
"""
import math
import os
import struct
import wave
from hashlib import md5

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_T = os.path.join(ROOT, "assets_fallback", "textures")
OUT_S = os.path.join(ROOT, "assets_fallback", "sounds")

# 贴图文件名 -> 占位字形（全部由本脚本绘制）
GLYPHS = {
    "all_in": "全", "veedeck_allin_render_01": "全", "veedeck_allin_render_02": "全",
    "assist_me": "援",
    "caution": "危", "veedeck_cautionrender": "危",
    "enemy_missing": "?",
    "enemy_vision": "视", "veedeck_enemyvisionrender": "视",
    "generic_ping": "•", "genericping_cb_128x128": "•", "veedeck_basicpingrender": "•",
    "hold_ig": "按",
    "need_vision": "眼",
    "omw": "来", "veedeck_omw_cb": "来",
    "veedeck_baitrender": "诱",
    "veedeck_pushrender": "推", "push": "推", "push_cb_128x128": "推",
    "veedeck_retreatrender": "退", "retreat_cb_128x128": "退",
    "veedeck_targetrender": "标", "target": "标",
    "veedeck_visionclearedrender": "清", "vision_cleared": "清",
}

SOUND_NAMES = [
    "AreaIsWarded", "Attack", "Base", "button", "Click", "ComeHere", "Danger", "Defend",
    "GetBack", "MIA", "OnMyWay", "OnMyWay_caster", "OnMyWay_Close", "OnMyWay_Far",
    "OnMyWay_recipient", "SRP_4", "SRP_6", "SRP_7", "SRP_9", "SRP_11", "SRP_12", "SRP_13",
]


def font(size: int):
    for name in ("msyh.ttc", "simhei.ttf", "simsun.ttc", "segoeui.ttf"):
        path = os.path.join(r"C:\Windows\Fonts", name)
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def make_icon(glyph: str, path: str):
    size = 128
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 外圈 + 内圈（自制几何造型）
    d.ellipse((6, 6, size - 6, size - 6), outline=(255, 255, 255, 235), width=6)
    d.ellipse((16, 16, size - 16, size - 16), outline=(255, 255, 255, 70), width=2)
    f = font(64 if glyph != "•" else 72)
    bbox = d.textbbox((0, 0), glyph, font=f)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((size - w) / 2 - bbox[0], (size - h) / 2 - bbox[1]), glyph, font=f, fill=(255, 255, 255, 245))
    img.save(path)


def make_sound(name: str, path: str):
    """按名字派生频率/时长，生成短促提示音（两段正弦，带淡出）。"""
    h = int(md5(name.encode()).hexdigest()[:8], 16)
    base = 320 + (h % 560)             # 320..880 Hz
    dur = 0.14 + ((h >> 8) % 10) / 100  # 0.14..0.24 s
    rate = 44100
    n = int(rate * dur)
    frames = bytearray()
    for i in range(n):
        t = i / rate
        env = min(1.0, t / 0.008) * (1.0 - i / n) ** 1.6
        # 轻微上滑音，听感更像"提示"
        freq = base * (1.0 + 0.12 * i / n)
        v = int(11000 * env * math.sin(2 * math.pi * freq * t))
        frames += struct.pack("<h", max(-32768, min(32767, v)))
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(bytes(frames))


def main():
    os.makedirs(OUT_T, exist_ok=True)
    os.makedirs(OUT_S, exist_ok=True)
    for name, glyph in GLYPHS.items():
        make_icon(glyph, os.path.join(OUT_T, name + ".png"))
    for name in SOUND_NAMES:
        make_sound(name, os.path.join(OUT_S, name + ".wav"))
    print("fallback textures:", len(GLYPHS), "| sounds:", len(SOUND_NAMES))


if __name__ == "__main__":
    main()
