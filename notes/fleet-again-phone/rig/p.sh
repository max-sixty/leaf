#!/bin/sh
# p.sh <name> <json> [picture]: act, then paint the keyboard over the picture.
case $1 in phone) port=7801;; laptop) port=7802;; mainphone) port=7803;; *) port=7804;; esac
out=$(curl -s --noproxy '*' -d "$2" localhost:$port); echo "$out"
python3 - "$out" "$3" <<'P'
import json,sys,shutil
from PIL import Image,ImageDraw
d=json.loads(sys.argv[1])
if 'path' not in d: sys.exit()
i=Image.open(d['path']).convert('RGB')
if d['keyboard']:
    w,h=i.size; ImageDraw.Draw(i).rectangle([0,h-336,w,h],fill=(208,210,216)); ImageDraw.Draw(i).text((w//2-25,h-170),'keyboard',fill=(90,90,90))
i.save(d['path'],quality=82)
if sys.argv[2]: shutil.copy(d['path'],f'/root/day/pics/{sys.argv[2]}.jpg')
P
