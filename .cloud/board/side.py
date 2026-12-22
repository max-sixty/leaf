"""Put pictures side by side: side.py OUT A B [C...]"""
import sys
from PIL import Image
images = [Image.open(p).convert("RGB") for p in sys.argv[2:]]
gap = 24
sheet = Image.new("RGB", (sum(i.width for i in images) + gap * (len(images) - 1), max(i.height for i in images)), (90, 90, 90))
x = 0
for i in images:
    sheet.paste(i, (x, 0)); x += i.width + gap
sheet.save(sys.argv[1])
