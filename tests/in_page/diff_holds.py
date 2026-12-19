# Compiled from diff_holds.ts by build/typescript.mjs; edit that file.
"""The functions diff_holds.ts exports, run in a page."""

from leaf_dev.in_page import InPage

hold_diffs = InPage("tests/in_page/diff_holds.js", "holdDiffs")
holds = InPage("tests/in_page/diff_holds.js", "holds")
release_diffs = InPage("tests/in_page/diff_holds.js", "releaseDiffs")
