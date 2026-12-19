# Compiled from clock.ts by build/typescript.mjs; edit that file.
"""The functions clock.ts exports, run in a page."""

from leaf_dev.in_page import InPage

await_tick = InPage("dev/leaf_dev/in_page/clock.js", "awaitTick")
has_ticked = InPage("dev/leaf_dev/in_page/clock.js", "hasTicked")
drawn_by_the_clock = InPage("dev/leaf_dev/in_page/clock.js", "drawnByTheClock")
