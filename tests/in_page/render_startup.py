# Compiled from render_startup.ts by build/typescript.mjs; edit that file.
"""The functions render_startup.ts exports, run in a page."""

from leaf_dev.in_page import InPage

draw_clock_paints = InPage("tests/in_page/render_startup.js", "drawClockPaints")
move_clock_shows = InPage("tests/in_page/render_startup.js", "moveClockShows")
healthy_drew = InPage("tests/in_page/render_startup.js", "healthyDrew")
read_bare_staged_words = InPage("tests/in_page/render_startup.js", "readBareStagedWords")
