# Compiled from startup_readiness.ts by build/typescript.mjs; edit that file.
"""The functions startup_readiness.ts exports, run in a page."""

from leaf_dev.in_page import InPage

anchoring_is_ready = InPage("tests/in_page/startup_readiness.js", "anchoringIsReady")
kept_for_the_tab = InPage("tests/in_page/startup_readiness.js", "keptForTheTab")
startup_fault = InPage("tests/in_page/startup_readiness.js", "startupFault")
