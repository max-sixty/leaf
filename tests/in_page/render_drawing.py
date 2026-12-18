# Compiled from render_drawing.ts by build/typescript.mjs; edit that file.
"""The functions render_drawing.ts exports, run in a page."""

from leaf_dev.in_page import InPage

frames = InPage("tests/in_page/render_drawing.js", "frames")
pan_to = InPage("tests/in_page/render_drawing.js", "panTo")
transform_to = InPage("tests/in_page/render_drawing.js", "transformTo")
