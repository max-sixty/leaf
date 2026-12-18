# Compiled from displacement.ts by build/typescript.mjs; edit that file.
"""The functions displacement.ts exports, run in a page."""

from leaf_dev.in_page import InPage

watch_neighbours = InPage("tests/in_page/displacement.js", "watchNeighbours")
watch_chrome = InPage("tests/in_page/displacement.js", "watchChrome")
boxes = InPage("tests/in_page/displacement.js", "boxes")
