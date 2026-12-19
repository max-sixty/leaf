# Compiled from posts.ts by build/typescript.mjs; edit that file.
"""The functions posts.ts exports, run in a page."""

from leaf_dev.in_page import InPage

hold_action = InPage("tests/in_page/posts.js", "holdAction")
release_held_action = InPage("tests/in_page/posts.js", "releaseHeldAction")
fail_action = InPage("tests/in_page/posts.js", "failAction")
stop_failing = InPage("tests/in_page/posts.js", "stopFailing")
