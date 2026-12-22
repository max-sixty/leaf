# Compiled from package_reader.ts by build/typescript.mjs; edit that file.
"""The functions package_reader.ts exports, run in a page."""

from leaf_dev.in_page import InPage

expose_reader = InPage("tests/in_page/package_reader.js", "exposeReader")
hold_next_reveal = InPage("tests/in_page/package_reader.js", "holdNextReveal")
reveal_asked = InPage("tests/in_page/package_reader.js", "revealAsked")
release_reveal = InPage("tests/in_page/package_reader.js", "releaseReveal")
told_of = InPage("tests/in_page/package_reader.js", "toldOf")
