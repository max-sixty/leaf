# Compiled from landing.ts by build/typescript.mjs; edit that file.
"""The functions landing.ts exports, run in a page."""

from leaf_dev.in_page import InPage

land_on = InPage("tests/in_page/landing.js", "landOn")
landing_top = InPage("tests/in_page/landing.js", "landingTop")
before_landing_frame = InPage("tests/in_page/landing.js", "beforeLandingFrame")
