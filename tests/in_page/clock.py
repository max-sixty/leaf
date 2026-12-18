# Compiled from clock.ts by build/typescript.mjs; edit that file.
"""The functions clock.ts exports, run in a page."""

from leaf_dev.in_page import bind

await_tick = bind("tests/in_page/clock.js", "awaitTick")
has_ticked = bind("tests/in_page/clock.js", "hasTicked")
