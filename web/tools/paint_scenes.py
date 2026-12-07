"""Paint the extra Silk Roads scene layers as paper-cut watercolour artwork.

Run from the web folder: python3 tools/paint_scenes.py
Writes public/art/{pagoda,old-town,market,moon,stars,lantern}.webp
"""
import random

from PIL import Image, ImageChops, ImageDraw, ImageFilter

S = 2  # supersampling
IVORY, PEACH, CORAL, GOLD, AMBER = "#f8e8d2", "#f2b999", "#e8754f", "#f2b544", "#c98a3b"
TEAL, OCEAN, NIGHT, BRICK, OLIVE = "#1686a3", "#123f65", "#0b2640", "#9c4a38", "#8a7a45"


def rgb(c):
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def noise(size, cell, sigma=60):
    w, h = size
    small = Image.effect_noise((max(2, w // cell), max(2, h // cell)), sigma)
    return small.resize(size, Image.BICUBIC)


class Canvas:
    def __init__(self, w, h, seed=7):
        random.seed(seed)
        self.size = (w * S, h * S)
        self.im = Image.new("RGBA", self.size, (0, 0, 0, 0))

    def paint(self, mask, top, bottom=None, mottle=0.55, shadow=True):
        """Fill a mask with a mottled gradient, a lit edge and a soft paper shadow."""
        box = mask.getbbox()
        if not box:
            return
        x0, y0, x1, y1 = (max(0, box[0] - 30), max(0, box[1] - 30),
                          min(self.size[0], box[2] + 30), min(self.size[1], box[3] + 30))
        m = mask.crop((x0, y0, x1, y1))
        size = m.size
        ramp = Image.linear_gradient("L").resize(size)
        colour = Image.composite(Image.new("RGB", size, rgb(bottom or top)), Image.new("RGB", size, rgb(top)), ramp)
        for cell, strength in ((46 * S, 0.5), (13 * S, 0.3), (S, 0.22)):
            n = noise(size, cell).point(lambda v: int(128 + (v - 128) * strength * mottle))
            colour = ImageChops.overlay(colour, Image.merge("RGB", (n, n, n)))
        lit = ImageChops.subtract(m, ImageChops.offset(m, 3 * S, 4 * S))
        colour = Image.composite(Image.new("RGB", size, rgb(IVORY)), colour, lit.point(lambda v: int(v * 0.45)))
        shade = ImageChops.subtract(m, ImageChops.offset(m, -4 * S, -5 * S))
        colour = Image.composite(Image.new("RGB", size, rgb(NIGHT)), colour, shade.point(lambda v: int(v * 0.3)))
        if shadow:
            soft = ImageChops.offset(m, 3 * S, 6 * S).filter(ImageFilter.GaussianBlur(5 * S)).point(lambda v: int(v * 0.28))
            under = Image.new("RGBA", size, rgb(NIGHT) + (0,))
            under.putalpha(soft)
            self.im.alpha_composite(under, (x0, y0))
        layer = colour.convert("RGBA")
        layer.putalpha(m)
        self.im.alpha_composite(layer, (x0, y0))

    def mask(self, draw):
        m = Image.new("L", self.size, 0)
        draw(ImageDraw.Draw(m))
        return m

    def poly(self, points, top, bottom=None, **kw):
        self.paint(self.mask(lambda d: d.polygon([(x * S, y * S) for x, y in points], fill=255)), top, bottom, **kw)

    def rect(self, x, y, w, h, top, bottom=None, r=2, **kw):
        r = max(0, min(r, w / 2 - 1.5, h / 2 - 1.5))
        self.paint(self.mask(lambda d: d.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], r * S, fill=255)),
                   top, bottom, **kw)

    def oval(self, x, y, rx, ry, top, bottom=None, **kw):
        self.paint(self.mask(lambda d: d.ellipse([(x - rx) * S, (y - ry) * S, (x + rx) * S, (y + ry) * S], fill=255)),
                   top, bottom, **kw)

    def line(self, points, colour, width=2, alpha=255):
        layer = Image.new("RGBA", self.size, (0, 0, 0, 0))
        ImageDraw.Draw(layer).line([(x * S, y * S) for x, y in points], fill=rgb(colour) + (alpha,), width=width * S, joint="curve")
        self.im.alpha_composite(layer)

    def glow(self, x, y, r, colour=GOLD, alpha=150):
        m = self.mask(lambda d: d.ellipse([(x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S], fill=alpha))
        layer = Image.new("RGBA", self.size, rgb(colour) + (0,))
        layer.putalpha(m.filter(ImageFilter.GaussianBlur(r * S * 0.55)))
        self.im.alpha_composite(layer)

    def save(self, name):
        im = self.im.resize((self.size[0] // S, self.size[1] // S), Image.LANCZOS)
        box = im.getchannel("A").point(lambda v: 255 if v > 6 else 0).getbbox()
        im.crop(box).save(f"public/art/{name}.webp", quality=88)
        print(name, im.crop(box).size)


def bez(p0, p1, p2, n=18):
    return [tuple((1 - t) ** 2 * a + 2 * (1 - t) * t * b + t * t * c for a, b, c in zip(p0, p1, p2))
            for t in (i / n for i in range(n + 1))]


def roof(c, cx, y, half, h, top=BRICK, bottom="#5f2f2c", tiles=True):
    """A curved Vietnamese roof with upturned eaves; y is the eave line."""
    ridge = half * 0.5
    left, right = (cx - half, y - h * 0.34), (cx + half, y - h * 0.34)
    points = (bez((cx - ridge, y - h), (cx - half * 0.62, y - h * 0.2), left)
              + bez(left, (cx - half * 0.8, y + 4), (cx - half * 0.5, y))
              + bez((cx + half * 0.5, y), (cx + half * 0.8, y + 4), right)
              + bez(right, (cx + half * 0.62, y - h * 0.2), (cx + ridge, y - h)))
    c.poly(points, top, bottom)
    if tiles:
        for i in range(-9, 10):
            k = i / 10
            c.line([(cx + k * ridge, y - h + 4), (cx + k * half * 0.66, y - 3)], PEACH, 1, 90)
    c.line([(cx - ridge - 4, y - h), (cx + ridge + 4, y - h)], GOLD, 4)
    for side in (-1, 1):
        c.line(bez((cx + side * ridge, y - h), (cx + side * (ridge + 10), y - h - 4), (cx + side * (ridge + 12), y - h - 14), 8), GOLD, 3)


def bush(c, x, y, r, colour=TEAL):
    for _ in range(9):
        c.oval(x + random.uniform(-r, r), y + random.uniform(-r * 0.35, r * 0.35), r * random.uniform(0.35, 0.6),
               r * random.uniform(0.28, 0.45), colour, OCEAN, shadow=False)


def lantern(c, x, y, r, colour=CORAL):
    c.glow(x, y, r * 2.6, GOLD, 110)
    c.oval(x, y, r, r * 0.82, GOLD if colour == GOLD else "#f59a5f", colour if colour != GOLD else AMBER)
    for k in (-0.5, 0, 0.5):
        c.line(bez((x, y - r * 0.8), (x + k * r * 2, y), (x, y + r * 0.8)), IVORY, 1, 110)
    c.rect(x - r * 0.4, y - r * 1.02, r * 0.8, r * 0.24, AMBER)
    c.rect(x - r * 0.4, y + r * 0.76, r * 0.8, r * 0.24, AMBER)
    c.line([(x, y + r), (x, y + r * 1.7)], GOLD, 2)


def pagoda():
    c = Canvas(1300, 760, 3)
    for x, w, h, col in ((200, 330, 330, "#6f9ea3"), (1050, 380, 390, "#5f8f99"), (700, 420, 250, "#86aea9")):
        c.poly(bez((x - w, 700), (x - w * 0.45, 700 - h * 1.5), (x, 700 - h * 0.55))
               + bez((x, 700 - h * 0.55), (x + w * 0.35, 700 - h * 1.15), (x + w, 700)), col, "#cfe0d8", shadow=False)
    for i, (y, w, h) in enumerate(((680, 700, 40), (642, 590, 40), (604, 500, 36))):
        c.rect(650 - w / 2, y, w, h, IVORY, "#d9b98f", r=4)
    c.poly([(610, 604), (690, 604), (708, 720), (592, 720)], "#e9d3ae", AMBER)
    for y in range(612, 720, 14):
        c.line([(600, y), (700, y)], BRICK, 1, 110)
    # main hall, three roofs
    for base, w, wall_h, roof_h, half in ((604, 440, 90, 82, 300), (466, 300, 66, 72, 215), (350, 180, 52, 80, 150)):
        c.rect(650 - w / 2, base - wall_h, w, wall_h, "#a5503a", "#6d3430")
        for x in range(int(650 - w / 2) + 14, int(650 + w / 2) - 20, 46):
            c.rect(x, base - wall_h + 14, 22, wall_h - 16, GOLD, AMBER, r=10, shadow=False)
            c.rect(x + 28, base - wall_h, 9, wall_h, "#5f2f2c", shadow=False)
        roof(c, 650, base - wall_h + 8, half, roof_h)
    c.line([(650, 220), (650, 168)], GOLD, 5)
    c.oval(650, 168, 10, 10, GOLD, AMBER)
    for side in (-1, 1):
        x = 650 + side * 380
        for base, w, half in ((680, 120, 108), (604, 90, 84)):
            c.rect(x - w / 2, base - 60, w, 60, "#a5503a", "#6d3430")
            c.rect(x - 14, base - 44, 28, 44, GOLD, AMBER, r=12, shadow=False)
            roof(c, x, base - 52, half, 50)
    for x, r in ((130, 90), (300, 56), (1010, 60), (1180, 96)):
        bush(c, x, 712, r)
    c.save("pagoda")


def old_town():
    c = Canvas(1700, 640, 11)
    walls = (("#f2c46d", AMBER), ("#e7a183", "#b8624b"), ("#8fb9b2", "#3f7f8c"), (IVORY, "#d9b98f"), ("#f2b544", "#b9762f"))
    x = 20
    i = 0
    while x < 1640:
        w = random.randint(112, 176)
        h = random.randint(250, 430)
        y = 600 - h
        light, dark = walls[i % len(walls)]
        c.rect(x, y, w - 4, h, light, dark)
        roof(c, x + w / 2 - 2, y + 12, w / 2 + 18, random.randint(54, 74),
             *(("#b25a3f", "#6d3430") if i % 3 else ("#3f6f77", "#244a58")))
        floors = (h - 110) // 96
        for f in range(floors):
            fy = y + 40 + f * 96
            for k in (0.18, 0.58):
                wx = x + w * k
                c.rect(wx, fy, w * 0.22, 54, GOLD if random.random() < 0.65 else OCEAN, AMBER if random.random() < 0.65 else NIGHT, r=w * 0.1)
                c.rect(wx - w * 0.07, fy + 4, w * 0.06, 48, TEAL, OCEAN)
                c.rect(wx + w * 0.23, fy + 4, w * 0.06, 48, TEAL, OCEAN)
            c.rect(x + 6, fy + 62, w - 16, 7, "#5f2f2c")
            for bx in range(int(x) + 12, int(x + w) - 14, 13):
                c.line([(bx, fy + 46), (bx, fy + 64)], "#5f2f2c", 2, 170)
        c.rect(x + w * 0.2, 516, w * 0.58, 84, "#5f2f2c", NIGHT, r=6)
        c.rect(x + w * 0.27, 530, w * 0.44, 70, GOLD, AMBER, r=4, shadow=False)
        c.poly([(x + 4, 528), (x + 18, 496), (x + w - 22, 496), (x + w - 8, 528)], CORAL if i % 2 else TEAL, BRICK if i % 2 else OCEAN)
        x += w
        i += 1
    for start, end, sag in ((90, 560, 70), (520, 1120, 90), (1080, 1620, 76)):
        wire = bez((start, 250), ((start + end) / 2, 250 + sag * 2), (end, 262), 40)
        c.line(wire, NIGHT, 2, 180)
        for p in wire[4:-3:6]:
            lantern(c, p[0], p[1] + 22, 17, random.choice((CORAL, CORAL, GOLD)))
    for x_, r in ((40, 60), (470, 44), (1150, 50), (1660, 66)):
        bush(c, x_, 600, r)
    c.rect(0, 600, 1700, 30, "#7d4a3a", "#4a2c33")
    c.save("old-town")


def market():
    c = Canvas(1700, 520, 23)
    x = 40
    for i in range(6):
        w = random.randint(230, 270)
        top = random.randint(190, 235)
        c.glow(x + w / 2, 400, 130, GOLD, 130)
        for px in (x + 16, x + w - 24):
            c.rect(px, top + 40, 9, 460 - top - 40, "#5f2f2c")
        c.rect(x + 28, 330, w - 56, 70, "#f6cf7d", AMBER, shadow=False)
        peak = top - random.randint(30, 55)
        stripes = 7
        first, second = ((CORAL, BRICK), (TEAL, OCEAN), (GOLD, AMBER))[i % 3]
        for s in range(stripes):
            a, b = x - 8 + (w + 16) * s / stripes, x - 8 + (w + 16) * (s + 1) / stripes
            ta, tb = x + w * 0.2 + w * 0.6 * s / stripes, x + w * 0.2 + w * 0.6 * (s + 1) / stripes
            c.poly([(ta, peak), (tb, peak), (b, top + 46), (a, top + 46)], *((first, second) if s % 2 == 0 else (IVORY, "#d9b98f")), shadow=False)
            c.oval((a + b) / 2, top + 46, (b - a) / 2, 14, *((first, second) if s % 2 == 0 else (IVORY, "#d9b98f")), shadow=False)
        c.rect(x + 8, 398, w - 16, 62, "#7d4a3a", "#3f2631", r=6)
        for k in range(5):
            gx = x + 42 + k * (w - 84) / 4
            if i % 2:
                c.oval(gx, 390, 18, 13, random.choice((GOLD, CORAL, OLIVE)), BRICK)
            else:
                c.rect(gx - 11, 368, 22, 32, random.choice((TEAL, PEACH, GOLD)), OCEAN, r=8)
        lantern(c, x + w / 2, top + 98, 19, CORAL if i % 2 else GOLD)
        x += w + random.randint(16, 34)
    wire = []
    for a in range(0, 1700, 340):
        wire += bez((a, 56), (a + 170, 170), (a + 340, 56), 30)
    c.line(wire, PEACH, 2, 150)
    for p in wire[5::8]:
        lantern(c, p[0], p[1] + 20, 15, random.choice((CORAL, GOLD)))
    c.rect(0, 458, 1700, 26, "#4a2c33", NIGHT)
    c.save("market")


def moon():
    c = Canvas(600, 600, 5)
    c.glow(300, 300, 156, "#fdf3c4", 120)
    c.oval(300, 300, 150, 150, "#fff6d2", "#f1d489", shadow=False)
    for x, y, r in ((255, 250, 34), (345, 335, 46), (270, 370, 20), (352, 228, 16)):
        m = c.mask(lambda d: d.ellipse([(x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S], fill=70)).filter(ImageFilter.GaussianBlur(5 * S))
        layer = Image.new("RGBA", c.size, rgb("#d9ad62") + (0,))
        layer.putalpha(m)
        c.im.alpha_composite(layer)
    for y, x0, x1 in ((372, 80, 330), (396, 220, 520), (225, 330, 540)):
        c.poly(bez((x0, y), ((x0 + x1) / 2, y - 24), (x1, y)) + bez((x1, y), ((x0 + x1) / 2, y + 8), (x0, y)),
               "#2f6c8e", OCEAN, shadow=False)
    c.save("moon")


def stars():
    c = Canvas(1400, 600, 31)
    for _ in range(110):
        x, y, r = random.uniform(10, 1390), random.uniform(10, 590), random.choice((1.2, 1.6, 2, 2.6))
        c.oval(x, y, r, r, "#fff2c4", shadow=False, mottle=0.1)
    for _ in range(12):
        x, y, r = random.uniform(40, 1360), random.uniform(40, 560), random.uniform(8, 15)
        c.glow(x, y, r, GOLD, 90)
        c.poly([(x, y - r), (x + r * 0.2, y - r * 0.2), (x + r, y), (x + r * 0.2, y + r * 0.2), (x, y + r),
                (x - r * 0.2, y + r * 0.2), (x - r, y), (x - r * 0.2, y - r * 0.2)], "#fff2c4", GOLD, shadow=False)
    c.save("stars")


def single_lantern():
    c = Canvas(300, 420, 41)
    c.line([(150, 0), (150, 90)], PEACH, 3)
    lantern(c, 150, 170, 80)
    c.save("lantern")


if __name__ == "__main__":
    for paint in (pagoda, old_town, market, moon, stars, single_lantern):
        paint()
