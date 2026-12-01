#!/usr/bin/env python3
"""Draws the app icons (a friendly robot) with Pillow."""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
os.makedirs(OUT, exist_ok=True)


def robot(size, pad_frac):
    S = size * 4
    img = Image.new("RGBA", (S, S))
    d = ImageDraw.Draw(img)
    for y in range(S):  # purple -> pink gradient background
        t = y / S
        c = (int(91 + (255 - 91) * t), int(75 + (95 - 75) * t), int(255 + (162 - 255) * t), 255)
        d.line([(0, y), (S, y)], fill=c)
    p = S * pad_frac
    u = (S - 2 * p) / 100.0
    X = lambda v: p + v * u
    d.line([X(50), X(14), X(50), X(28)], fill="white", width=int(4 * u))
    d.ellipse([X(43), X(6), X(57), X(20)], fill="#ffd93d")
    d.rounded_rectangle([X(16), X(28), X(84), X(84)], radius=int(16 * u), fill="white")
    d.rounded_rectangle([X(6), X(46), X(16), X(66)], radius=int(4 * u), fill="#ffd93d")
    d.rounded_rectangle([X(84), X(46), X(94), X(66)], radius=int(4 * u), fill="#ffd93d")
    for cx in (36, 64):
        d.ellipse([X(cx - 9), X(44), X(cx + 9), X(62)], fill="#2b2250")
        d.ellipse([X(cx - 3), X(47), X(cx + 3), X(53)], fill="white")
    d.arc([X(36), X(58), X(64), X(76)], start=20, end=160, fill="#ff5fa2", width=int(4 * u))
    return img.resize((size, size), Image.LANCZOS)


robot(192, 0.06).save(os.path.join(OUT, "icon-192.png"))
robot(512, 0.06).save(os.path.join(OUT, "icon-512.png"))
robot(512, 0.18).save(os.path.join(OUT, "icon-maskable-512.png"))
robot(180, 0.08).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
print("icons written to", OUT)
