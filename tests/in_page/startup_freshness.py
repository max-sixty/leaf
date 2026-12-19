# Compiled from startup_freshness.ts by build/typescript.mjs; edit that file.
"""The functions startup_freshness.ts exports, run in a page."""

from leaf_dev.in_page import InPage

listening = InPage("tests/in_page/startup_freshness.js", "listening")
stopped_listening = InPage("tests/in_page/startup_freshness.js", "stoppedListening")
choice_state = InPage("tests/in_page/startup_freshness.js", "choiceState")
draw_unfinished_paint = InPage("tests/in_page/startup_freshness.js", "drawUnfinishedPaint")
painted_times = InPage("tests/in_page/startup_freshness.js", "paintedTimes")
