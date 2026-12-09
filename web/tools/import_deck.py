"""Rebuild web/public/art and assets/brand/logo from the extracted art-direction deck images.
Usage: python3 web/tools/import_deck.py <dir with p*_x*.png extracted from the deck PDF>
"""
import sys, glob, os
import numpy as np
from PIL import Image

SRC = sys.argv[1]
ART = os.path.join(os.path.dirname(__file__), '..', 'public', 'art')
LOGO = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'brand', 'logo')

def load(key):
    return Image.open(glob.glob(f'{SRC}/*_{key}.png')[0]).convert('RGBA')

def crop(im, pad=4):
    box = im.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    box = (max(box[0]-pad, 0), max(box[1]-pad, 0), min(box[2]+pad, im.width), min(box[3]+pad, im.height))
    return im.crop(box)

def save(im, name, width=None, folder=ART, ext='webp'):
    if width and im.width > width:
        im = im.resize((width, round(im.height*width/im.width)), Image.LANCZOS)
    im.save(os.path.join(folder, f'{name}.{ext}'), quality=88) if ext == 'webp' else im.save(os.path.join(folder, f'{name}.{ext}'))

def split_x(im, min_gap=12):
    a = np.array(im.getchannel('A')) > 8
    cols = a.any(axis=0); parts = []; start = None; gap = 0
    for x, on in enumerate(cols):
        if on:
            if start is None: start = x
            gap = 0; end = x
        elif start is not None:
            gap += 1
            if gap > min_gap: parts.append((start, end+1)); start = None
    if start is not None: parts.append((start, end+1))
    return [crop(im.crop((s, 0, e, im.height))) for s, e in parts]

def key_white(im):
    a = np.array(im).astype(float); mn = a[..., :3].min(axis=2)
    alpha = np.clip((250 - mn) * 6, 0, 255)
    a[..., 3] = np.minimum(a[..., 3], alpha)
    return Image.fromarray(a.astype('uint8'))

# logos
star_blue, star_pink = crop(load('x72')), crop(load('x73'))
word_pink, word_blue = crop(load('x74')), crop(load('x75'))
pave = crop(load('x19'))
for n, im in [('ilead-star-blue', star_blue), ('ilead-star-pink', star_pink), ('ilead-2027-pink', word_pink), ('ilead-2027-blue', word_blue), ('pave-the-way', pave)]:
    save(im, n, folder=LOGO, ext='png')
save(star_pink, 'logo-star', 640); save(star_pink, 'star', 160)
save(word_pink, 'logo-wordmark', 760); save(pave, 'pave-the-way', 900)

# elements
save(crop(load('x103')), 'caravan', 1600)
save(crop(load('x104')), 'sun', 700)
save(crop(load('x105')), 'map', 1200)
save(crop(load('x102')), 'clouds', 1200)
save(crop(load('x101')), 'mist', 1200)
save(crop(load('x100')), 'wave-far', 1800)
save(crop(load('x107')), 'terrace-left', 1200)
save(crop(load('x109')), 'terrace-right', 1200)
boat, rock_a, rock_b = (split_x(load('x108')) + [None]*3)[:3]
save(boat, 'boat', 800); save(rock_a, 'karst-a', 600); save(rock_b, 'karst-b', 600)
rib = key_white(load('x110')); rib = crop(rib)
save(rib, 'ribbon-a', 1200)
h = rib.height
save(crop(rib.crop((0, 0, rib.width, h//2))), 'ribbon-b', 1200)
save(crop(rib.crop((0, h//2, rib.width, h))), 'ribbon-c', 1200)
# backgrounds from the deck
for key, name in [('x49', 'bg-dawn'), ('x50', 'bg-ivory'), ('x51', 'bg-blue')]:
    save(load(key).convert('RGB'), name, 1600)
print('done')
