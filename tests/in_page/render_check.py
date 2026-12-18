# Compiled from render_check.ts by build/typescript.mjs; edit that file.
"""The functions render_check.ts exports, run in a page."""

from leaf_dev.in_page import InPage

scroll_to_start = InPage("tests/in_page/render_check.js", "scrollToStart")
scroll_positions = InPage("tests/in_page/render_check.js", "scrollPositions")
note_place = InPage("tests/in_page/render_check.js", "notePlace")
place_shown = InPage("tests/in_page/render_check.js", "placeShown")
place_words = InPage("tests/in_page/render_check.js", "placeWords")
