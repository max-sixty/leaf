import sys
from PIL import Image, ImageChops
for name in ("answers-macbook", "answers-phone"):
    a, b = (Image.open(f".tmp/look/look-{arm}-{name}.png").convert("RGB") for arm in ("base", "head"))
    print(name, a.size, b.size, ImageChops.difference(a, b).getbbox())
