# Compiled from revealing.ts by build/typescript.mjs; edit that file.
"""The functions revealing.ts exports, run in a page."""

from leaf_dev.in_page import InPage

reveal_held = InPage("tests/in_page/revealing.js", "revealHeld")
hold_reveal_of = InPage("tests/in_page/revealing.js", "holdRevealOf")
reveal_started = InPage("tests/in_page/revealing.js", "revealStarted")
release_reveal = InPage("tests/in_page/revealing.js", "releaseReveal")
reveal_settled = InPage("tests/in_page/revealing.js", "revealSettled")
