"""`pair.py OUT TODAY PROPOSED`: the phone today beside the phone as proposed."""

import sys

from PIL import Image, ImageDraw, ImageFont

out, *paths = sys.argv[1:]
shots = [Image.open(path).convert("RGB") for path in paths]
gap, head = 40, 70
width = sum(shot.width for shot in shots) + gap * (len(shots) + 1)
sheet = Image.new("RGB", (width, max(s.height for s in shots) + head + gap), "#555")
font = ImageFont.load_default(36)
x = gap
for shot, word in zip(shots, ["Today", "Proposed"]):
    ImageDraw.Draw(sheet).text((x, 14), word, "white", font)
    sheet.paste(shot, (x, head))
    x += shot.width + gap
sheet.save(out)
