"""Shift orange and coral pixels of the art to the deck's warm pink, leaving every other hue as it is.
Run from the web folder: python3 tools/orange_to_pink.py
"""
import colorsys, glob, re, sys
import numpy as np
from PIL import Image

SKIP = {'star', 'logo-star'}  # official deck logo, already pink
LO, HI = 0.0, 34 / 360        # orange and coral band, gold (about 40 degrees) is left alone

def shift_hue(h):
    """h in 0..1; orange band maps to 345..355 degrees (warm pink)."""
    return ((345 + (h * 360) * 0.3) % 360) / 360

def recolor_image(path):
    im = Image.open(path); has_a = im.mode == 'RGBA'; im = im.convert('RGBA')
    a = np.asarray(im).astype(np.float32) / 255
    hsv = np.asarray(Image.fromarray((a[..., :3] * 255).astype('uint8')).convert('HSV')).astype(np.float32) / 255
    h, s = hsv[..., 0], hsv[..., 1]
    mask = ((h <= HI) | (h >= 0.985)) & (s > 0.28)
    hh = np.where(h >= 0.985, 0.0, h)
    new_h = np.vectorize(shift_hue, otypes=[np.float32])(hh[mask]) if mask.any() else hh[mask]
    hsv[..., 0][mask] = new_h
    hsv[..., 1][mask] = np.clip(s[mask] * 0.92, 0, 1)
    rgb = np.asarray(Image.fromarray((hsv * 255).astype('uint8'), 'HSV').convert('RGB')).astype(np.float32) / 255
    out = np.concatenate([rgb, a[..., 3:]], axis=2)
    Image.fromarray((out * 255).astype('uint8'), 'RGBA').save(path, quality=90, lossless=False)

def recolor_hex(m):
    r, g, b = (int(m.group(1)[i:i + 2], 16) / 255 for i in (0, 2, 4))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if h <= HI and s > 0.28:
        r, g, b = colorsys.hls_to_rgb(shift_hue(h), l, s * 0.92)
        return '#%02x%02x%02x' % (round(r * 255), round(g * 255), round(b * 255))
    return m.group(0)

for f in sorted(glob.glob('public/art/*.webp')):
    if f.split('/')[-1][:-5] in SKIP: continue
    recolor_image(f); print(f)
for f in glob.glob('public/art/*.svg'):
    s = open(f).read()
    s = re.sub(r'#([0-9a-fA-F]{6})\b', recolor_hex, s)
    open(f, 'w').write(s); print(f)
