"""Paint the pagoda roof that crowns the home page, in coloured-pencil style.

Run from the web folder: python3 tools/paint_temple.py
Writes public/art/temple-roof.webp
"""
import math

from PIL import Image, ImageChops, ImageFilter

from paint_house import pencil, sketch
from paint_scenes import S, Canvas, bez

W, H = 1600, 540
GOLD, DEEP, PALE = "#e8b43c", "#a8701c", "#f6e3a6"
TILE, TILE_DARK, MAROON, CREAM = "#d9697f", "#8a3350", "#7a2b4a", "#f3e2ae"
INK = (84, 36, 16)


def mirror(points):
    return points + [(W - x, y) for x, y in reversed(points)]


# left halves; the roof is symmetrical
TOP = mirror(bez((24, 190), (130, 330), (300, 292)) + bez((300, 292), (405, 262), (440, 176)) + [(800, 176)])
EAVE = mirror(bez((24, 212), (90, 392), (400, 436)) + bez((400, 436), (580, 462), (800, 464)))


def dense(line, step=4):
    out = []
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / step))
        out += [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n)]
    return out + [line[-1]]


TOP, EAVE = dense(TOP), dense(EAVE)


def at(line, x):
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        if x0 <= x <= x1 and x1 > x0:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return line[0][1]


def stroke(c, points, widths, top, bottom=None, outline=True, **kw):
    """A tapering painted stroke with a pencil contour."""
    def draw(d):
        n = len(points) - 1
        for i, ((x0, y0), (x1, y1)) in enumerate(zip(points, points[1:])):
            r = (widths[0] + (widths[1] - widths[0]) * i / n) / 2
            for k in range(9):
                x, y = x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8
                d.ellipse([(x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S], fill=255)
    shape(c, c.mask(draw), top, bottom, outline, **kw)


def shape(c, mask, top, bottom=None, outline=True, **kw):
    c.paint(mask, top, bottom, **kw)
    if outline and mask.getbbox():  # shapes may fall off the sheet
        box = mask.getbbox()
        part = mask.crop(box)
        rim = ImageChops.subtract(part.filter(ImageFilter.MaxFilter(3)), part.filter(ImageFilter.MinFilter(3)))
        layer = Image.new("RGBA", part.size, INK + (0,))
        layer.putalpha(rim.point(lambda v: int(v * 0.75)))
        c.im.alpha_composite(layer, box[:2])


def blob(c, points, top, bottom=None, **kw):
    shape(c, c.mask(lambda d: d.polygon([(x * S, y * S) for x, y in points], fill=255)), top, bottom, **kw)


def flame(c, x, y, angle, length, width=12):
    a = math.radians(angle)
    tip = (x + math.cos(a) * length, y - math.sin(a) * length)
    side = (math.sin(a) * width / 2, math.cos(a) * width / 2)
    mid = (x + math.cos(a + 0.5) * length * 0.6, y - math.sin(a + 0.5) * length * 0.6)
    blob(c, bez((x - side[0], y - side[1]), mid, tip, 8) + bez(tip, (x + side[0], y - side[1]), (x + side[0], y + side[1]), 8), PALE, DEEP)


def dragon():
    """A golden ridge dragon facing right, drawn on its own sheet."""
    c = Canvas(330, 250, seed=21)
    ox, oy = 160, 210
    p = lambda x, y: (ox + x, oy + y)
    body = (bez(p(-125, -34), p(-92, -92), p(-48, -38)) + bez(p(-48, -38), p(-4, 22), p(34, -34))
            + bez(p(34, -34), p(66, -78), p(52, -108)))
    for i in range(3, len(body) - 4, 4):  # crest along the back
        flame(c, body[i][0], body[i][1] - 8, 105 + 25 * math.sin(i), 30, 14)
    for angle, length in ((150, 58), (118, 44), (185, 40)):  # tail tuft
        flame(c, *p(-122, -34), angle, length, 18)
    for hip, knee, foot in ((p(-40, -26), p(-62, -2), p(-40, 14)), (p(26, -30), p(54, -14), p(46, 14))):
        stroke(c, [hip, knee, foot], (17, 9), GOLD, DEEP)
        for dx in (-13, 2, 16):
            stroke(c, [foot, (foot[0] + dx, foot[1] + 11)], (6, 2), PALE, DEEP)
    stroke(c, body, (16, 44), GOLD, DEEP)
    for i in range(4, len(body) - 3, 2):  # scales
        x, y = body[i]
        c.line(bez((x - 7, y - 5), (x + 4, y + 2), (x - 5, y + 9), 6), "#7c4a12", 1, 190)
    for angle, length in ((168, 56), (140, 62), (200, 44), (115, 40)):  # mane
        flame(c, *p(50, -118), angle, length, 18)
    blob(c, [p(34, -128), p(62, -146), p(92, -138), p(122, -142), p(134, -128), p(116, -118), p(86, -116), p(60, -100), p(36, -106)], PALE, GOLD)
    blob(c, [p(58, -108), p(86, -110), p(124, -94), p(108, -86), p(78, -90), p(52, -92)], GOLD, DEEP)
    for dx in (92, 103, 114):
        blob(c, [p(dx, -116), p(dx + 7, -116), p(dx + 3, -105)], "#fff6dc")
    for horn in (bez(p(62, -142), p(40, -176), p(6, -178)), bez(p(78, -142), p(66, -182), p(42, -200))):
        stroke(c, horn, (9, 2), PALE, DEEP)
    c.oval(*p(76, -130), 7, 6, "#fff6dc", shadow=False)
    c.oval(*p(78, -130), 3, 3.5, "#3a1408", shadow=False, mottle=0)
    for whisker in (bez(p(130, -134), p(164, -150), p(150, -182)), bez(p(126, -120), p(164, -112), p(160, -86))):
        c.line(whisker, "#b97c1c", 3)
    return c.im.resize((330, 250), Image.LANCZOS)


def wheel(c, cx, cy):
    for k in range(13):
        flame(c, cx + 40 * math.cos(math.radians(k * 15)), cy - 40 * math.sin(math.radians(k * 15)), k * 15, 24, 14)
    shape(c, c.mask(lambda d: d.ellipse([(cx - 42) * S, (cy - 42) * S, (cx + 42) * S, (cy + 42) * S], outline=255, width=10 * S)), PALE, DEEP)
    for k in range(8):
        a = k * math.tau / 8
        stroke(c, [(cx, cy), (cx + 44 * math.cos(a), cy + 44 * math.sin(a))], (6, 6), GOLD, DEEP)
        c.oval(cx + 48 * math.cos(a), cy + 48 * math.sin(a), 5, 5, PALE, DEEP)
    c.oval(cx, cy, 13, 13, PALE, DEEP)
    for side in (-1, 1):  # the cloud scrolls carrying it
        for dx, r, y in ((26, 24, 152), (62, 18, 160), (92, 12, 166)):
            c.oval(cx + side * dx, y, r, r * 0.72, GOLD, DEEP)
            c.line(bez((cx + side * (dx - r * 0.5), y), (cx + side * dx, y - r), (cx + side * (dx + r * 0.4), y + 2), 8), "#7c4a12", 2)
    c.oval(cx, 150, 24, 20, PALE, DEEP)


def roof():
    c = Canvas(W, H, seed=4)
    blob(c, TOP + EAVE[::-1], TILE_DARK, "#7e2c1a", mottle=1.0)
    # cream fascia, laid first so the tile ends sit on it
    under = [(x, y + 34) for x, y in EAVE]
    blob(c, EAVE + under[::-1], CREAM, "#d9bd78")
    sketch(c, under, INK, 2.2)
    sketch(c, [(x, y + 27) for x, y in EAVE], INK, 1.2)
    # barrel-tile ribs running down the slope, fanning slightly outwards
    for k in range(-22, 23):
        xt, xb = 800 + k * 31.5, 800 + k * 34.6
        yt, yb = at(TOP, max(40, min(W - 40, xt))) + 30, at(EAVE, max(40, min(W - 40, xb))) - 4
        if yb - yt < 14:
            continue
        path = bez((xt, yt), (xt + (xb - xt) * 0.2, (yt + yb) / 2 + 14), (xb, yb), 24)
        count = max(1, int((yb - yt) / 21))
        for j in range(count):
            piece = path[int(j * 24 / count): int((j + 1) * 24 / count) + 1]
            stroke(c, piece, (17, 19), "#d4703f", TILE)
            c.line([(x - 4, y) for x, y in piece], "#f2b999", 2, 150)
        c.oval(xb, yb + 5, 13, 13, "#c9602f", TILE_DARK)
        c.oval(xb, yb + 5, 7, 7, "#e08a4a", "#8c331d", shadow=False)
    # maroon shadow band and golden ridge
    stroke(c, [(x, y + 22) for x, y in TOP], (24, 24), MAROON, "#4c1214", outline=False)
    stroke(c, TOP, (30, 30), PALE, GOLD)
    stroke(c, [(x, y + 3) for x, y in TOP], (16, 16), GOLD, DEEP)
    run = 0
    for (x0, y0), (x1, y1) in zip(TOP, TOP[1:]):  # key fret along the ridge
        n = 1
        for i in range(n):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            run += 1
            if run % 5 == 0:
                c.line([(x - 6, y + 7), (x - 6, y - 3), (x + 5, y - 3), (x + 5, y + 4), (x, y + 4)], "#7c4a12", 2, 210)
    sketch(c, [(x, y - 15) for x, y in TOP[::3]], INK, 2.0)
    sketch(c, [(x, y + 15) for x, y in TOP[::3]], INK, 2.0)
    wheel(c, 800, 96)
    return c


def build():
    c = roof()
    im = c.im.resize((W, H), Image.LANCZOS)
    beast = dragon()
    left = beast.resize((270, 205), Image.LANCZOS)
    for sheet, at_xy in ((left, (425, 0)), (left.transpose(Image.FLIP_LEFT_RIGHT), (905, 0))):
        im.alpha_composite(sheet, at_xy)
    # the corner dragons ride the upturned tips
    tip = beast.resize((228, 173), Image.LANCZOS).rotate(-22, Image.BICUBIC, expand=True)
    im.alpha_composite(tip, (-8, 56))
    im.alpha_composite(tip.transpose(Image.FLIP_LEFT_RIGHT), (W + 8 - tip.width, 56))
    return pencil(im, INK)


if __name__ == "__main__":
    out = build()
    out.save("public/art/temple-roof.webp", quality=90)
    print("temple-roof", out.size)
