# Compiled from focus_rings.ts by build/typescript.mjs; edit that file.
"""The functions focus_rings.ts exports, run in a page."""

from leaf_dev.in_page import bind

ring_candidates = bind("dev/leaf_dev/in_page/focus_rings.js", "ringCandidates")
rings_drawn = bind("dev/leaf_dev/in_page/focus_rings.js", "ringsDrawn")
start_sweep = bind("dev/leaf_dev/in_page/focus_rings.js", "startSweep")
new_stop = bind("dev/leaf_dev/in_page/focus_rings.js", "newStop")
seen_stop = bind("dev/leaf_dev/in_page/focus_rings.js", "seenStop")
