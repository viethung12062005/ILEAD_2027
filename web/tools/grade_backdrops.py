"""Turn real photographs into painterly scene backdrops in the Silk Roads palette.

Run from the web folder: python3 tools/grade_backdrops.py [photo-folder]
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps

# shadow, midtone, highlight
MOODS = {
    "dawn": ("#123f65", "#4f9fa8", "#fbeed6"),
    "day": ("#0f4a68", "#1686a3", "#f8e8d2"),
    "dusk": ("#2a2848", "#a85f45", "#ffd489"),
    "night": ("#071b2e", "#175272", "#f2c46d"),
}
# output name: (source photo, mood)
BACKDROPS = {
    "lake-dawn": ("s1a", "dawn"),
    "courtyard": ("tc2", "day"),
    "boat-dusk": ("s1b", "dusk"),
    "temple-night": ("tc3", "night"),
    "axis-dawn": ("tc1", "dawn"),
}


def grade(source: Path, mood: str, width: int = 2000) -> Image.Image:
    photo = Image.open(source).convert("RGB")
    photo = photo.resize((width, round(photo.height * width / photo.width)), Image.LANCZOS)
    # flatten fine detail into brush-like patches, then bring the edges back
    paint = photo.filter(ImageFilter.ModeFilter(7)).filter(ImageFilter.SMOOTH_MORE)
    paint = paint.filter(ImageFilter.UnsharpMask(radius=3, percent=70))
    shadow, middle, light = MOODS[mood]
    grey = ImageOps.autocontrast(ImageOps.grayscale(paint), cutoff=1)
    mapped = ImageOps.colorize(grey, black=shadow, mid=middle, white=light)
    mixed = Image.blend(ImageEnhance.Color(paint).enhance(0.8), mapped, 0.68)
    for cell, strength in ((60, 0.3), (3, 0.16)):
        size = mixed.size
        noise = Image.effect_noise((size[0] // cell, size[1] // cell), 60).resize(size, Image.BICUBIC)
        noise = noise.point(lambda v: int(128 + (v - 128) * strength))
        mixed = ImageChops.overlay(mixed, Image.merge("RGB", (noise, noise, noise)))
    return mixed


if __name__ == "__main__":
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "../design/vietnam-mock/img")
    out = Path("public/backdrops")
    out.mkdir(exist_ok=True)
    for name, (photo, mood) in BACKDROPS.items():
        grade(folder / f"{photo}.jpg", mood).save(out / f"{name}.webp", quality=74)
        print(name)
