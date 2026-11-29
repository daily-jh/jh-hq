#!/usr/bin/env python3
"""P7 — 홈 화면 아이콘 생성 (PWA).

기존 브랜드 마크(ㅍ, index.html 의 SVG 파비콘과 같은 모양)를 민트 그라데이션 위에 그린다.
  assets/icons/icon-192.png · icon-512.png · icon-maskable-512.png
  assets/apple-touch-icon.png (180×180, 불투명)
외부 폰트 없이 도형만 쓴다(한글 글꼴이 없는 환경에서도 같은 결과).
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets"
(OUT / "icons").mkdir(parents=True, exist_ok=True)


def gradient(size):
    img = Image.new("RGB", (size, size))
    top = (111, 240, 189)
    bottom = (63, 191, 148)
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        r = round(top[0] + (bottom[0] - top[0]) * t)
        g = round(top[1] + (bottom[1] - top[1]) * t)
        b = round(top[2] + (bottom[2] - top[2]) * t)
        for x in range(size):
            px[x, y] = (r, g, b)
    return img


def rounded_bar(draw, box, radius, fill):
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def draw_mark(img, scale=1.0, offset=(0, 0)):
    """ㅍ 마크 — 위/아래 가로획 + 두 세로획."""
    size = img.size[0]
    d = ImageDraw.Draw(img)
    ink = (8, 16, 24)
    u = size / 512.0 * scale
    ox, oy = offset
    def s(v):
        return v * u
    # 기준(512): 좌우 150~362, 위 148, 아래 364
    left = ox + (size - 362 * u - (1 - scale) * 0) if False else ox + s(150) + (size * (1 - scale)) / 2
    top = oy + s(148) + (size * (1 - scale)) / 2
    w = s(212)
    h = s(216)
    radius = s(26)
    # 위 가로획
    rounded_bar(d, [left, top, left + w, top + s(48)], radius, ink)
    # 아래 가로획
    rounded_bar(d, [left, top + h - s(48), left + w, top + h], radius, ink)
    # 두 세로획
    leg_w = s(46)
    rounded_bar(d, [left + s(36), top, left + s(36) + leg_w, top + h], s(18), ink)
    rounded_bar(d, [left + w - s(36) - leg_w, top, left + w - s(36), top + h], s(18), ink)


def make(size, path, scale=1.0, rounded=None):
    img = gradient(size)
    draw_mark(img, scale=scale)
    if rounded:
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * rounded), fill=255)
        base = Image.new("RGBA", (size, size), (11, 18, 32, 255))
        base.paste(img, (0, 0), mask)
        img = base.convert("RGB")
    img.save(path, "PNG", optimize=True)
    print("wrote", path.relative_to(ROOT), img.size)


make(192, OUT / "icons" / "icon-192.png")
make(512, OUT / "icons" / "icon-512.png")
make(512, OUT / "icons" / "icon-maskable-512.png", scale=0.78)
make(180, OUT / "apple-touch-icon.png", scale=0.92)
make(32, OUT / "icons" / "favicon-32.png", scale=1.0)
