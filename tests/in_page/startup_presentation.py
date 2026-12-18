# Compiled from startup_presentation.ts by build/typescript.mjs; edit that file.
"""The functions startup_presentation.ts exports, run in a page."""

from leaf_dev.in_page import InPage

stands_over_panel = InPage("tests/in_page/startup_presentation.js", "standsOverPanel")
regions = InPage("tests/in_page/startup_presentation.js", "regions")
region_body = InPage("tests/in_page/startup_presentation.js", "regionBody")
holds_region = InPage("tests/in_page/startup_presentation.js", "holdsRegion")
region_transitions = InPage("tests/in_page/startup_presentation.js", "regionTransitions")
pane_moved = InPage("tests/in_page/startup_presentation.js", "paneMoved")
