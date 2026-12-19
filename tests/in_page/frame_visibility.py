# Compiled from frame_visibility.ts by build/typescript.mjs; edit that file.
"""The functions frame_visibility.ts exports, run in a page."""

from leaf_dev.in_page import InPage

visible_is = InPage("tests/in_page/frame_visibility.js", "visibleIs")
hear = InPage("tests/in_page/frame_visibility.js", "hear")
last_heard_is = InPage("tests/in_page/frame_visibility.js", "lastHeardIs")
sample_reading = InPage("tests/in_page/frame_visibility.js", "sampleReading")
settled_through_resize = InPage("tests/in_page/frame_visibility.js", "settledThroughResize")
