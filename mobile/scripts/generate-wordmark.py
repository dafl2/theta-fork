#!/usr/bin/env python3
"""
assets/wordmark@3x.png — "Theta" as the web's login sets it
(next-app/app/login/page.tsx): Neureal at text-6xl (60px), tracking-tight,
`from-indigo-500 via-purple-500 to-pink-500` across the text box.

An image, not the font: Neureal is a licensed ECAL face (the web's copy is
next-app/public/fonts), and embedding it in an app is not ours to decide.

Needs fontTools, brotli and Pillow. Run from mobile/: python3 scripts/generate-wordmark.py
"""
import os
import sys
import tempfile

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

SCALE = 3
SIZE = 60 * SCALE
TRACK = -0.025 * SIZE
STOPS = [(0.0, (0x63, 0x66, 0xF1)), (0.5, (0xA8, 0x55, 0xF7)), (1.0, (0xEC, 0x48, 0x99))]

NEUREAL = "../next-app/public/fonts/neureal-regular.woff2"
if not os.path.exists(NEUREAL):
    sys.exit(f"{NEUREAL} is missing: Neureal is not in the public repo. Fetch it with "
             "scripts/fetch-private-fonts.sh (needs THETA_FONTS_TOKEN) first.")

with tempfile.NamedTemporaryFile(suffix=".ttf") as ttf:
    t = TTFont(NEUREAL)
    t.flavor = None
    t.save(ttf.name)
    font = ImageFont.truetype(ttf.name, SIZE)

text = "Theta"
widths = [font.getlength(c) for c in text]
ascent, descent = font.getmetrics()
height = ascent + descent
mask = Image.new("L", (int(sum(widths) + TRACK * (len(text) - 1)) + 4, height), 0)
draw = ImageDraw.Draw(mask)
x = 2.0
for c, w in zip(text, widths):
    draw.text((x, 0), c, font=font, fill=255)
    x += w + TRACK
left, _, right, _ = mask.getbbox()
mask = mask.crop((left, 0, right, height))

width = mask.width
gradient = Image.new("RGB", (width, height))
px = gradient.load()
for i in range(width):
    t = i / (width - 1)
    (t0, c0), (t1, c1) = (STOPS[0], STOPS[1]) if t <= 0.5 else (STOPS[1], STOPS[2])
    f = (t - t0) / (t1 - t0)
    col = tuple(round(a + (b - a) * f) for a, b in zip(c0, c1))
    for j in range(height):
        px[i, j] = col

out = gradient.convert("RGBA")
out.putalpha(mask)
out.save("assets/wordmark@3x.png")
print(f"assets/wordmark@3x.png {out.size} = {out.size[0] / SCALE:.0f}x{out.size[1] / SCALE:.0f}pt")
