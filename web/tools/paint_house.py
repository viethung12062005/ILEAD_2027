"""Paint the home page's new layers: a red wave-tile eave and seamless water.

Run from the web folder: python3 tools/paint_house.py
Writes public/art/{eave,wave-far,wave-mid,wave-near}.webp, all repeatable sideways.
"""
import math
import random

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from paint_scenes import S, Canvas, noise, rgb

BLEND = 96  # painted past the right edge, then faded into the left one
CLAY = ["#ef8294", "#e5758a", "#f48ea0", "#dc6c84", "#ea7f93"]


def sketch(c, points, colour, width=2.2):
    """A hand-drawn contour: two light passes that wander and break."""
    layer = Image.new("RGBA", c.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    for alpha, wobble in ((215, 0.5), (120, 1.5)):
        for a, b in zip(points, points[1:]):
            if random.random() < 0.07:
                continue
            draw.line([((x + random.uniform(-wobble, wobble)) * S, (y + random.uniform(-wobble, wobble)) * S) for x, y in (a, b)],
                      fill=colour + (alpha,), width=int(width * S * random.uniform(0.6, 1.1)))
    c.im.alpha_composite(layer)


def pencil(im, ink):
    """Coloured-pencil finish: rough paper, broken outlines, hatching and stipple."""
    alpha = im.getchannel("A")
    colour = im.convert("RGB")
    grain = noise(im.size, 3, 70)
    emboss = ImageChops.subtract(grain, ImageChops.offset(grain, 1, 1), scale=2.2, offset=128)
    colour = ImageChops.overlay(colour, Image.merge("RGB", (emboss,) * 3))
    inked = Image.new("RGB", im.size, ink)
    # outlines that skip, as a pencil does on rough paper
    edges = colour.convert("L").filter(ImageFilter.SMOOTH_MORE).filter(ImageFilter.FIND_EDGES)
    edges = ImageChops.lighter(edges, alpha.filter(ImageFilter.FIND_EDGES))
    edges = edges.point(lambda v: min(255, max(0, v - 14) * 6))
    skips = noise(im.size, 2, 80).point(lambda v: 255 if v > 112 else 40)
    colour = Image.composite(inked, colour, ImageChops.multiply(edges, skips).point(lambda v: int(v * 0.8)))
    marks = Image.new("RGBA", im.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(marks)
    w, h = im.size
    for _ in range(w * h // 85):  # stipple
        x, y, r = random.uniform(0, w), random.uniform(0, h), random.choice((0.5, 0.7, 1.0))
        tone = ink if random.random() < 0.82 else (255, 236, 210)
        draw.ellipse([x - r, y - r, x + r, y + r], fill=tone + (random.randint(60, 160),))
    for _ in range(w * h // 70):  # short slanted strokes
        x, y, n = random.uniform(0, w), random.uniform(0, h), random.uniform(4, 11)
        tone = ink if random.random() < 0.65 else (255, 224, 190)
        draw.line([(x, y), (x + n * 0.45, y - n)], fill=tone + (random.randint(25, 80),), width=1)
    out = Image.alpha_composite(colour.convert("RGBA"), marks)
    out.putalpha(ImageChops.multiply(alpha, out.getchannel("A")))
    return out


def save_repeating(c, name, width, ink):
    im = pencil(c.im.resize((c.size[0] // S, c.size[1] // S), Image.LANCZOS), ink)
    out = im.crop((0, 0, width, im.height))
    ramp = Image.linear_gradient("L").rotate(90).resize((BLEND, im.height))
    seam = Image.composite(im.crop((0, 0, BLEND, im.height)), im.crop((width, 0, width + BLEND, im.height)), ramp)
    out.paste(seam, (0, 0))
    out.save(f"public/art/{name}.webp", quality=90)
    print(name, out.size)


def profile(u):
    """Cross-section of one tile: a round ridge, then a shallow channel."""
    if u < 0.6:
        return math.sin(math.pi * u / 0.6)
    return -0.28 * math.sin(math.pi * (u - 0.6) / 0.4)


def mix(a, b, t):
    return tuple(int(x + (y - x) * max(0, min(1, t))) for x, y in zip(a, b))


def eave():
    pitch, count, visible = 64, 20, 58
    width = pitch * count
    c = Canvas(width + BLEND, 206, seed=11)
    tones = [[random.choice(CLAY) for _ in range(count)] for _ in range(3)]
    dark, light = (88, 28, 20), (255, 190, 140)
    # lowest course first, so every upper course laps over the one below
    for row in (2, 1, 0):
        shade = Image.new("RGBA", c.size, (0, 0, 0, 0))
        tile = Image.new("RGBA", c.size, (0, 0, 0, 0))
        cast, draw = ImageDraw.Draw(shade), ImageDraw.Draw(tile)
        for px in range(c.size[0]):
            x = px / S
            u = (x % pitch) / pitch
            z = profile(u)
            slope = (profile((u + 0.02) % 1) - profile((u - 0.02) % 1)) / 0.04
            base = rgb(tones[row][int(x // pitch) % count])
            lum = 0.62 * (z - 0.35) + 0.13 * slope
            body = mix(base, light, lum * 1.05) if lum > 0 else mix(base, dark, -lum * 1.25)
            if u < 0.035 or u > 0.975:
                body = mix(body, dark, 0.55)  # the joint between neighbours
            edge = 40 + row * visible - 13 * z
            top = 0 if row == 0 else edge - visible - 22
            e, t = int(edge * S), int(top * S)
            for k in range(t, e, S):
                near = (k - t) / max(1, e - t)
                draw.line([(px, k), (px, k + S - 1)], fill=mix(body, dark, 0.3 * (1 - near) ** 2) + (255,))
            draw.line([(px, e - 2 * S), (px, e)], fill=mix(body, light, 0.45) + (255,))
            draw.line([(px, e), (px, e + 8 * S)], fill=mix(body, dark, 0.5) + (255,))
            cast.line([(px, e + 4 * S), (px, e + 17 * S)], fill=(40, 10, 8, 150))
        c.im.alpha_composite(shade.filter(ImageFilter.GaussianBlur(4 * S)))
        c.im.alpha_composite(tile)
    for row in (0, 1, 2):
        edge = [(x, 40 + row * visible - 13 * profile((x % pitch) / pitch)) for x in range(0, width + BLEND + 1, 4)]
        sketch(c, edge, (82, 24, 14), 2.4)
        sketch(c, [(x, y + 8) for x, y in edge], (82, 24, 14), 1.6)
        for x in range(0, width + BLEND, pitch):
            bottom = 40 + row * visible
            top = 0 if row == 0 else bottom - visible + 8
            sketch(c, [(x, y) for y in range(top, bottom + 1, 5)], (96, 32, 20), 1.6)
    # fired-clay grain
    alpha = c.im.getchannel("A")
    colour = c.im.convert("RGB")
    for cell, strength in ((40 * S, 0.12), (7 * S, 0.1), (S, 0.15)):
        n = noise(c.size, cell).point(lambda v: int(128 + (v - 128) * strength))
        colour = ImageChops.overlay(colour, Image.merge("RGB", (n, n, n)))
    c.im = colour.convert("RGBA")
    c.im.putalpha(alpha)
    save_repeating(c, "eave", width, (92, 30, 18))


def wave(name, top, bottom, base, height, cycles, phase, seed):
    width = 1200
    c = Canvas(width + BLEND, 200, seed=seed)

    def crest(x):
        a = math.tau * cycles * x / width + phase
        return base - height * math.sin(a) - height * 0.35 * math.sin(2 * a + 1.3)

    xs = range(-20, width + BLEND + 21, 8)
    c.poly([(x, crest(x)) for x in xs] + [(width + BLEND + 20, 230), (-20, 230)], top, bottom, mottle=0.9, shadow=False)
    for drop, alpha in ((5, 190), (22, 80), (44, 50)):
        for x in range(-20, width + BLEND + 21, 7):
            y = crest(x) + drop + 3 * math.sin(math.tau * 9 * x / width)
            c.oval(x, y + random.uniform(-1, 1), 1.9, 1.5, "#f8e8d2", shadow=False, mottle=0.2)
    sketch(c, [(x, crest(x)) for x in xs], (14, 54, 86), 2)
    save_repeating(c, name, width, (12, 48, 80))


if __name__ == "__main__":
    eave()
    wave("wave-far", "#8cc2c4", "#4f9fa8", 62, 17, 3, 0.4, 3)
    wave("wave-mid", "#3f9bae", "#1686a3", 90, 21, 2, 2.1, 5)
    wave("wave-near", "#1b7595", "#123f65", 122, 18, 3, 4.0, 9)
