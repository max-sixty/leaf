# Compiled from focus.ts by build/typescript.mjs; edit that file.
"""The functions focus.ts exports, run in a page."""

from leaf_dev.in_page import InPage

release_focus = InPage("tests/in_page/focus.js", "releaseFocus")
focus_destination = InPage("tests/in_page/focus.js", "focusDestination")
