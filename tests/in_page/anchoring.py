# Compiled from anchoring.ts by build/typescript.mjs; edit that file.
"""The functions anchoring.ts exports, run in a page."""

from leaf_dev.in_page import InPage

resolution = InPage("tests/in_page/anchoring.js", "resolution")
resolved_words = InPage("tests/in_page/anchoring.js", "resolvedWords")
selection_anchor = InPage("tests/in_page/anchoring.js", "selectionAnchor")
contents_anchor = InPage("tests/in_page/anchoring.js", "contentsAnchor")
design_offers = InPage("tests/in_page/anchoring.js", "designOffers")
design_target = InPage("tests/in_page/anchoring.js", "designTarget")
