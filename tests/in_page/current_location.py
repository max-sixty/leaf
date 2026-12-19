# Compiled from current_location.ts by build/typescript.mjs; edit that file.
"""The functions current_location.ts exports, run in a page."""

from leaf_dev.in_page import InPage

listen = InPage("tests/in_page/current_location.js", "listen")
heard = InPage("tests/in_page/current_location.js", "heard")
last_heard_on = InPage("tests/in_page/current_location.js", "lastHeardOn")
heard_on = InPage("tests/in_page/current_location.js", "heardOn")
