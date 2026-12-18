# Compiled from gestures.ts by build/typescript.mjs; edit that file.
"""The functions gestures.ts exports, run in a page."""

from leaf_dev.in_page import InPage

drag_is_held = InPage("tests/in_page/gestures.js", "dragIsHeld")
drag_is_released = InPage("tests/in_page/gestures.js", "dragIsReleased")
