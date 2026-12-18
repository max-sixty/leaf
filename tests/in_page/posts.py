# Compiled from posts.ts by build/typescript.mjs; edit that file.
"""The functions posts.ts exports, run in a page."""

from leaf_dev.in_page import bind

hold_action = bind("tests/in_page/posts.js", "holdAction")
release_held_action = bind("tests/in_page/posts.js", "releaseHeldAction")
