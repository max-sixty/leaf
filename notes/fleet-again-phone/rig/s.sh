#!/bin/bash
# s.sh <window> <name> <json>...: act and take a picture after each, side by side.
w=$1; n=$2; shift 2; i=0; f=()
for j in "$@"; do i=$((i+1)); /root/day/rig/p.sh $w "$j" $n-$i | cut -c1-200; f+=(/root/day/pics/$n-$i.jpg); done
python3 - "${f[@]}" <<'P'
import sys
from PIL import Image
a=[Image.open(p) for p in sys.argv[1:]]
i=Image.new('RGB',(sum(x.width+8 for x in a),max(x.height for x in a)))
X=0
for x in a: i.paste(x,(X,0)); X+=x.width+8
i.save('/root/day/pics/m.jpg',quality=82)
P
