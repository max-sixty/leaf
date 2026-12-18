# Compiled from focus_rings.ts by build/typescript.mjs; edit that file.
"""The functions focus_rings.ts exports, run in a page."""

from leaf_dev.in_page import InPage

ring_candidates = InPage("dev/leaf_dev/in_page/focus_rings.js", "ringCandidates")
rings_drawn = InPage("dev/leaf_dev/in_page/focus_rings.js", "ringsDrawn")
start_sweep = InPage("dev/leaf_dev/in_page/focus_rings.js", "startSweep")
new_stop = InPage("dev/leaf_dev/in_page/focus_rings.js", "newStop")
seen_stop = InPage("dev/leaf_dev/in_page/focus_rings.js", "seenStop")
