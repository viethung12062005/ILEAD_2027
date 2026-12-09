"""Paint a Hoi An yin-yang tile roof in the Silk Roads palette and pencil finish.

Run from the web folder: python3 tools/paint_hoian.py
Writes public/art/hoian-roof.webp
"""
import math
import random

from PIL import Image

from paint_house import pencil, sketch
from paint_scenes import AMBER, CORAL, GOLD, IVORY, OCEAN, TEAL, S, Canvas, bez
from paint_temple import blob, dense, flame, shape, stroke

W, H = 1600, 600
INK = (22, 52, 78)
PALE, DEEP_TEAL, NIGHT = "#ffe9a8", "#17789c", "#0a2f52"
SHADE, WOOD = "#d9bfa0", "#c9607a"


def lift(x):
    """The roof line rises gently towards both ends."""
    return -34 * abs((x - 800) / 800) ** 3


def band(c, y0, y1, top, bottom=None, **kw):
    xs = range(-20, W + 21, 20)
    blob(c, [(x, y0 + lift(x)) for x in xs] + [(x, y1 + lift(x)) for x in reversed(xs)], top, bottom, **kw)


def scroll(c, x, y, r, side=1, colour=IVORY, deep=SHADE):
    """A curling cloud scroll."""
    spiral = [(x + side * r * (1 - t / 34) * math.cos(t / 4), y - r * (1 - t / 34) * math.sin(t / 4)) for t in range(30)]
    stroke(c, spiral, (r * 0.55, 3), colour, deep)


def dragon():
    """A ridge dragon facing right: teal scales, ivory belly, gold mane."""
    c = Canvas(500, 220, seed=31)
    body = dense(bez((46, 76), (40, 178), (112, 158)) + bez((112, 158), (190, 20), (258, 92))
                 + bez((258, 92), (306, 190), (358, 146)) + bez((358, 146), (392, 116), (386, 84)), 5)
    n = len(body) - 1
    width = lambda i: 12 + 30 * min(1, i / (n * 0.45))

    def frame(i):
        (x0, y0), (x1, y1) = body[max(0, i - 2)], body[min(n, i + 2)]
        d = math.hypot(x1 - x0, y1 - y0) or 1
        return body[i], ((x1 - x0) / d, (y1 - y0) / d), ((y1 - y0) / d, -(x1 - x0) / d)

    for x, r, side in ((82, 18, -1), (150, 22, 1), (228, 20, -1), (300, 18, 1), (428, 20, 1)):
        scroll(c, x, 192, r, side)
    for angle, length in ((100, 62), (135, 50), (68, 42)):
        flame(c, 46, 80, angle, length, 20)
    for i in range(6, n - 8, 5):  # crest along the back
        (x, y), t, up = frame(i)
        r = width(i) / 2
        flame(c, x + up[0] * r, y + up[1] * r, math.degrees(math.atan2(-up[1], up[0])) + 28, 15 + r * 0.4, 12)
    for hip, knee, foot in (((128, 128), (100, 160), (126, 182)), ((262, 104), (236, 138), (258, 160)), ((352, 142), (392, 164), (420, 150))):
        stroke(c, [hip, knee, foot], (18, 10), TEAL, DEEP_TEAL)
        for dx, dy in ((14, -4), (13, 8), (2, 13)):
            stroke(c, [foot, (foot[0] + dx, foot[1] + dy)], (6, 2), PALE, AMBER)
    stroke(c, body, (12, 12), TEAL, DEEP_TEAL, outline=False)
    for i in range(n):
        stroke(c, body[i:i + 2], (width(i), width(i + 1)), "#2597ad", DEEP_TEAL, outline=False, shadow=False, mottle=0.2)
    for i in range(3, n - 3, 3):  # overlapping scales and the belly plates
        (x, y), t, up = frame(i)
        r = width(i) / 2
        for k in (0.55, 0.0):
            cx, cy = x + up[0] * r * k + t[0] * (4 if k else 0), y + up[1] * r * k + t[1] * (4 if k else 0)
            a, b = (cx + up[0] * 6, cy + up[1] * 6), (cx - up[0] * 6, cy - up[1] * 6)
            c.line(bez(a, (cx - t[0] * 9, cy - t[1] * 9), b, 7), "#c4e4de", 1, 210)
        c.line([(x - up[0] * r * 0.45, y - up[1] * r * 0.45), (x - up[0] * r * 0.97, y - up[1] * r * 0.97)], IVORY, 4, 235)
    for side in (1, -1):
        edge = [(frame(i)[0][0] + side * frame(i)[2][0] * width(i) / 2, frame(i)[0][1] + side * frame(i)[2][1] * width(i) / 2) for i in range(0, n, 3)]
        sketch(c, edge, INK, 1.8)
    # head
    for angle, length in ((170, 66), (143, 76), (196, 56), (118, 54), (222, 40)):
        flame(c, 390, 80, angle, length, 22)
    blob(c, [(370, 66), (396, 44), (428, 50), (456, 46), (480, 60), (470, 74), (440, 76), (414, 78), (398, 96), (372, 92)], PALE, GOLD)
    blob(c, [(400, 90), (428, 86), (476, 104), (462, 116), (426, 114), (394, 106)], GOLD, AMBER)
    blob(c, [(414, 79), (470, 74), (466, 100), (428, 90)], "#8e3d34", "#5f2420")
    for x in (428, 442, 456):
        blob(c, [(x, 76), (x + 9, 76), (x + 4, 89)], IVORY)
    for horn in (bez((398, 50), (380, 16), (344, 14)), bez((420, 48), (414, 12), (386, 0 + 4))):
        stroke(c, horn, (11, 2), IVORY, SHADE)
    for tine in (((372, 20), (366, 4)), ((404, 14), (414, 2))):
        stroke(c, list(tine), (6, 2), IVORY, SHADE)
    c.oval(418, 62, 11, 9, IVORY, shadow=False)
    c.oval(421, 62, 4.5, 5.5, "#10324e", shadow=False, mottle=0)
    stroke(c, bez((406, 54), (420, 44), (440, 54), 8), (7, 3), CORAL, WOOD)
    c.oval(472, 58, 7, 6, PALE, AMBER)
    for whisker in (bez((476, 66), (500, 40), (482, 16)), bez((470, 80), (500, 96), (490, 128)), bez((396, 108), (410, 140), (444, 136))):
        stroke(c, whisker, (5, 1), IVORY, SHADE)
    return c.im.resize((500, 220), Image.LANCZOS)


def phoenix(c, cx, cy, side):
    stroke(c, bez((cx - side * 30, cy + 8), (cx, cy + 20), (cx + side * 30, cy - 12)), (8, 14), PALE, AMBER)
    c.oval(cx + side * 34, cy - 16, 8, 7, PALE, AMBER)
    stroke(c, [(cx + side * 40, cy - 16), (cx + side * 52, cy - 10)], (5, 1), GOLD, AMBER)
    for k in range(4):  # raised wing and trailing tail
        stroke(c, bez((cx, cy + 6), (cx - side * (6 + 12 * k), cy - 34 + 3 * k), (cx - side * (26 + 13 * k), cy - 24 + 9 * k)), (9, 2), GOLD, AMBER)
    for dy in (-4, 10, 22):
        stroke(c, bez((cx - side * 28, cy + 10), (cx - side * 52, cy + dy + 12), (cx - side * 80, cy + dy)), (6, 1), PALE, AMBER)


def blossom(c, x, y, r, colour=GOLD):
    for k in range(5):
        a = k * math.tau / 5 + x
        c.oval(x + r * math.cos(a), y + r * math.sin(a), r * 0.72, r * 0.72, PALE, colour, shadow=False)
    c.oval(x, y, r * 0.5, r * 0.5, CORAL, shadow=False)


def ridge(c):
    band(c, 204, 224, IVORY, SHADE)
    band(c, 224, 292, "#c9a679", AMBER)
    edges = [-14, 86, 236, 396, 566, 700, 900, 1034, 1204, 1364, 1514, 1614]
    for i, (a, b) in enumerate(zip(edges, edges[1:])):
        y = 233 + lift((a + b) / 2)
        mid = (a + b) / 2
        if i in (3, 7):  # phoenix panels
            c.rect(a + 7, y, b - a - 14, 50, OCEAN, NIGHT, r=4)
            phoenix(c, mid + (4 if i == 3 else -4), y + 26, 1 if i == 3 else -1)
        elif i == 5:  # the long centre panel
            c.rect(a + 7, y, b - a - 14, 50, TEAL, DEEP_TEAL, r=4)
            for k in range(-3, 4):
                blossom(c, mid + k * 24, y + 25 + 9 * math.sin(k * 2), 8)
        else:
            c.rect(a + 7, y, b - a - 14, 50, IVORY, "#ecd2b0", r=4)
            vine = [(x, y + 26 + 11 * math.sin((x - a) / 17)) for x in range(int(a) + 18, int(b) - 16, 6)]
            stroke(c, vine, (4, 4), TEAL, DEEP_TEAL, outline=False, shadow=False)
            for x, vy in vine[2::5]:
                blossom(c, x, vy, 6, CORAL if i % 2 else AMBER)
        sketch(c, [(a + 7, y), (b - 7, y), (b - 7, y + 50), (a + 7, y + 50), (a + 7, y)], INK, 1.6)
    band(c, 290, 304, IVORY, SHADE)
    for side, x in ((1, 18), (-1, W - 18)):  # curled ridge ends
        for dx, dy, r in ((0, 150, 34), (38, 176, 22), (4, 192, 20)):
            scroll(c, x + side * dx, dy, r, -side, AMBER, WOOD)


def tiles(c):
    band(c, 304, 470, OCEAN, NIGHT)
    for row in range(14):  # the hollow yin tiles stacked in the channels
        y = 312 + row * 12
        for k in range(-24, 25):
            x = 800 + (k + 0.5) * (35 + row * 0.42)
            c.line(bez((x - 13, y + lift(x)), (x, y + 10 + lift(x)), (x + 13, y + lift(x)), 7), "#4f9fa8", 2, 190)
    for k in range(-23, 24):
        top, bottom = 800 + k * 35, 800 + k * 41
        path = dense(bez((top, 306 + lift(top)), ((top + bottom) / 2, 400 + lift(bottom)), (bottom, 458 + lift(bottom)), 20), 6)
        stroke(c, path, (17, 23), IVORY, "#e9d4b4")
        c.line([(x + 5, y) for x, y in path], "#c0a486", 5, 150)
        c.line([(x - 5, y) for x, y in path], "#fffaf0", 3, 200)
        for i in range(6, len(path) - 3, 7):
            x, y = path[i]
            c.line([(x - 10, y - 2), (x, y + 1), (x + 10, y - 2)], "#a58a6e", 2, 210)
    for k in range(-23, 24):  # drip tiles, then the round end caps over them
        x = 800 + k * 41 + 20.5
        y = 456 + lift(x)
        blob(c, [(x - 19, y), (x + 19, y), (x + 16, y + 14), (x + 7, y + 18), (x, y + 29), (x - 7, y + 18), (x - 16, y + 14)], "#2a96a8", DEEP_TEAL)
        c.oval(x, y + 11, 5, 5, PALE, GOLD, shadow=False)
        x = 800 + k * 41
        y = 464 + lift(x)
        c.oval(x, y, 15, 15, "#38a5b4", DEEP_TEAL)
        c.oval(x, y, 9.5, 9.5, IVORY, SHADE, shadow=False)
        blossom(c, x, y, 4)


def eave_board(c):
    band(c, 492, 548, "#a64c3c", WOOD)
    vine = [(x, 520 + lift(x) + 12 * math.sin(x / 31)) for x in range(-10, W + 11, 8)]
    stroke(c, vine, (4, 4), GOLD, AMBER, outline=False, shadow=False)
    for i, (x, y) in enumerate(vine[2::5]):
        up = 1 if math.cos(x / 31) > 0 else -1
        for side in (-1, 1):
            blob(c, bez((x, y), (x + side * 8, y - up * 20), (x + side * 22, y - up * 11), 8) + bez((x + side * 22, y - up * 11), (x + side * 10, y - up * 2), (x, y), 8), GOLD, AMBER, shadow=False)
        if i % 2 == 0:
            blossom(c, x, y, 9)
    band(c, 486, 494, GOLD, AMBER)
    band(c, 546, 556, GOLD, AMBER)
    for i, x in enumerate(range(-12, W + 20, 30)):  # striped rafter ends
        y = 556 + lift(x)
        c.rect(x, y, 29, 30, IVORY if i % 2 else OCEAN, SHADE if i % 2 else NIGHT, r=3)
    for line in (204, 304, 492, 556):
        sketch(c, [(x, line + lift(x)) for x in range(0, W + 1, 12)], INK, 1.8)


def finial(c):
    for side in (-1, 1):
        for dx, y, r in ((108, 190, 22), (72, 176, 28), (40, 148, 22)):
            scroll(c, 800 + side * dx, y, r, side, TEAL, DEEP_TEAL)
    blob(c, [(744, 206), (752, 140), (800, 112), (848, 140), (856, 206)], AMBER, WOOD)
    c.rect(766, 150, 68, 48, OCEAN, NIGHT, r=22)
    blossom(c, 800, 176, 12)
    for angle in (35, 65, 90, 115, 145):
        flame(c, 800 + 22 * math.cos(math.radians(angle)), 106 - 22 * math.sin(math.radians(angle)) * 0.4, angle, 34, 18)
    c.oval(800, 112, 30, 12, PALE, AMBER)
    c.glow(800, 66, 58, CORAL, 110)
    c.oval(800, 66, 38, 38, "#2597ad", OCEAN)
    c.oval(787, 52, 11, 8, "#cfeae6", shadow=False)


def build():
    random.seed(8)
    c = Canvas(W, H, seed=8)
    finial(c)
    ridge(c)
    tiles(c)
    eave_board(c)
    im = c.im.resize((W, H), Image.LANCZOS)
    beast = dragon()
    im.alpha_composite(beast, (84, 2))
    im.alpha_composite(beast.transpose(Image.FLIP_LEFT_RIGHT), (W - 84 - 500, 2))
    return pencil(im, INK)


if __name__ == "__main__":
    out = build()
    out.save("public/art/hoian-roof.webp", quality=90)
    print("hoian-roof", out.size)
