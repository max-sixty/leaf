#!/bin/bash
# sheet.sh <outdir> <page>: one sheet of a page's ⓘ pictures, each with its option's name
cd $1/$2 || exit 1
args=()
n=$(jq length all.json)
for i in $(seq 0 $((n-1))); do f=$i.pic.png; l=$(jq -r ".[$i]|\"\(.i) \(.set): \(.label)\(if .on then \" (ON)\" else \"\" end)\"" all.json | cut -c1-58); if [ -f $f ]; then args+=(-label "$l" $f); else args+=(-label "$l — NONE" -size 300x60 xc:gray); fi; done
magick montage -font /System/Library/Fonts/Helvetica.ttc "${args[@]}" -tile 4x -geometry 470x330+8+8 -background white $1/$2.sheet.png
