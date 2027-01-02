"""Lays a job's film out for the eye: sheet.py JOBDIR FROM_MS TO_MS OUT [COUNT] [x,y,w,h].
Times are the trace's (record.json's `t`), and COUNT frames are spread over them."""
import json, sys, glob, os
from PIL import Image, ImageDraw
d, a, b, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
n = int(sys.argv[5]) if len(sys.argv) > 5 else 6
crop = [int(v) for v in sys.argv[6].split(",")] if len(sys.argv) > 6 else None
part = int(os.environ.get("PART", 0))
epoch = json.load(open(f"{d}/trace.json"))[part]["epoch"]
fs = sorted((int(os.path.basename(f)[:-4]) - epoch, f) for f in glob.glob(f"{d}/film/*.jpg"))
pick = []
for i in range(n):
    t = a + (b - a) * i / max(1, n - 1)
    f = [x for x in fs if x[0] <= t]
    f = f[-1] if f else fs[0]
    if not pick or pick[-1][1] != f[1]: pick.append((t, f[1], f[0]))
ims = []
for t, f, at in pick:
    im = Image.open(f).convert("RGB")
    if crop: im = im.crop((crop[0], crop[1], crop[0] + crop[2], crop[1] + crop[3]))
    ImageDraw.Draw(im).text((6, 4), f"{int(at)}", fill=(200, 0, 0), font_size=22)
    ims.append(im)
cols = min(3 if ims[0].width > ims[0].height else 6, len(ims)); w = max(i.width for i in ims); h = ims[0].height
sheet = Image.new("RGB", (cols * (w + 6), -(-len(ims) // cols) * (h + 6)), "red")
for i, im in enumerate(ims): sheet.paste(im, ((i % cols) * (w + 6), (i // cols) * (h + 6)))
k = min(1, 2000 / sheet.width); sheet.resize((int(sheet.width * k), int(sheet.height * k))).save(out)
