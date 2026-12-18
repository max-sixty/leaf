# Compiled from anchors.ts by build/typescript.mjs; edit that file.
"""The functions anchors.ts exports, run in a page."""

from leaf_dev.in_page import InPage

resolved = InPage("tests/in_page/anchors.js", "resolved")
anchor_for_words = InPage("tests/in_page/anchors.js", "anchorForWords")
selected_anchor = InPage("tests/in_page/anchors.js", "selectedAnchor")
