# Compiled from notices.ts by build/typescript.mjs; edit that file.
"""The functions notices.ts exports, run in a page."""

from leaf_dev.in_page import InPage

say = InPage("tests/in_page/notices.js", "say")
say_in_background = InPage("tests/in_page/notices.js", "sayInBackground")
