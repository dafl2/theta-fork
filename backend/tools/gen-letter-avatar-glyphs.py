#!/usr/bin/env python3
"""Emit backend/src/modules/uploads/letter-avatar-glyphs.ts from Inter.

See the header of the generated file for why it exists.
"""
import os
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "..", "..", "mobile", "assets", "fonts", "Inter-Regular.ttf")

FONT_SIZE = 42.0        # the app's LetterAvatar: fontSize = size * 0.42
BOX = 100.0             # viewBox is 0 0 100 100

font = TTFont(FONT)
upem = font["head"].unitsPerEm
gs = font.getGlyphSet()
cmap = font.getBestCmap()
scale = FONT_SIZE / upem

# The alphabet the avatars have always had: every uppercase letter and digit
# Neureal drew when it was the face (OSO-949), and "?" for the rest. Kept as a
# fixed list so moving to Inter (which has ~600) changes the shapes, not which
# names get a letter of their own; anything else decomposes or falls back to
# "?" in letter-avatar.ts exactly as before.
ALPHABET = sorted('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞĀĂĄĆĈĊČĎĐĒĔĖĘĚĜĞĠĢĤĦĨĪĬĮİĲĴĶĹĻĽĿŁŃŅŇŊŌŎŐŒŔŖŘŚŜŞŠŢŤŦŨŪŬŮŰŲŴŶŸŹŻŽǍǏǑǓȘȚΔΩẀẂẄỲ') + ["?"]
missing = [ch for ch in ALPHABET[:-1] if ord(ch) not in cmap]
if missing:
    sys.exit(f"{FONT} has no glyph for {''.join(missing)}")

# Where the clients put the letter. Both centre a one-line text box: the app's
# <Text> in a centred <View>, the web's flex item. The box is the hhea line
# (ascent + |descent|), so the baseline sits half the difference below the
# middle; horizontally it is the ADVANCE that is centred, side bearings and all.
hhea = font["hhea"]
baseline_y = BOX / 2 + ((hhea.ascent + hhea.descent) / 2) * scale

out = {}
for ch in ALPHABET:
    name = cmap[ord(ch)]
    advance = font["hmtx"][name][0]
    dx = BOX / 2 - (advance / 2) * scale
    t = Transform(scale, 0, 0, -scale, dx, baseline_y)
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
    gs[name].draw(TransformPen(pen, t))
    out[ch] = pen.getCommands()

header = '''/**
 * THE LETTER-AVATAR GLYPHS, AS OUTLINES — GENERATED, DO NOT HAND-EDIT
 *
 * WHY OUTLINES. `letter-avatar.ts` used to draw the initial with an SVG
 * `<text font-family="sans-serif">`. sharp renders that through
 * librsvg -> pango -> fontconfig, which resolves the family against the FONTS
 * INSTALLED ON THE HOST; where there are none the result is `.notdef`, a tofu
 * box on a coloured square, in every notification email and in the app
 * (OSO-453). A `<path>` is geometry and needs no font at all.
 *
 * WHY INTER. The server is the only thing that draws a letter avatar — the
 * web and the app show this PNG instead of drawing their own (OSO-949). It was
 * drawn in Neureal, the brand's display face, until the code went open source:
 * Neureal's licence does not allow redistributing it, and outlines generated
 * from it would be a copy of its glyphs. So it is Inter (SIL OFL), the body
 * face, from `mobile/assets/fonts/Inter-Regular.ttf`, at the app's
 * `fontSize = size * 0.42`, placed the way a centred text box places it.
 *
 * THE ALPHABET IS FIXED: the uppercase letters and digits Neureal had
 * ({n} glyphs with the "?" fallback), listed in the generator.
 * `letter-avatar.ts` reads the set off the keys below and nothing restates it.
 *
 * REGENERATE (needs python3 fontTools):
 *
 *   python3 tools/gen-letter-avatar-glyphs.py > src/modules/uploads/letter-avatar-glyphs.ts
 */

/** Outline path for every member of the closed alphabet, keyed by glyph. */
export const GLYPH_PATHS: Readonly<Record<string, string>> = {
'''

sys.stdout.write(header.replace("{n}", str(len(ALPHABET))))
for ch in ALPHABET:
    sys.stdout.write(f'  "{ch}": "{out[ch]}",\n')
sys.stdout.write("};\n")
