"""sheet.py <out> <name>... : puts the screenshots of these runs side by side."""
import json
import sys
from pathlib import Path
from PIL import Image

O = Path(__file__).parent / "out"
files = [f for n in sys.argv[2:] for f in json.load(open(f"{O}/{n}.json"))]
H = 800
ims = [Image.open(f).convert("RGB") for f in files]
ims = [m.resize((int(m.width * H / m.height), H), Image.LANCZOS) for m in ims]
o = Image.new("RGB", (sum(m.width + 10 for m in ims), H), "#888")
x = 0
for m in ims:
    o.paste(m, (x, 0))
    x += m.width + 10
o.save(f"{O}/{sys.argv[1]}.webp", quality=88)
print(o.size)
