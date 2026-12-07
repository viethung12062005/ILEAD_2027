import os, vtracer
from PIL import Image
cfg = vtracer.Config(clustering="color-cluster", hierarchical="stacked", mode="spline", filter_speckle=2, color_precision=7, layer_difference=8, corner_threshold=60, length_threshold=3.5, splice_threshold=45, path_precision=2)
for k, name in [("68", "wordmark"), ("64", "ribbon-a"), ("65", "ribbon-b")]:
    im = Image.open(f"ad/cover2/h3e98ff75a228a475_1_{k}.png").convert("RGBA")
    if im.width < 1000:
        im = im.resize((im.width * 2, im.height * 2), Image.LANCZOS)
    im.save(f"vec/{name}_in.png")
    cfg.convert_file(f"vec/{name}_in.png", f"vec/{name}.svg")
    print(name, im.size, os.path.getsize(f"vec/{name}.svg") // 1024, "KB")
