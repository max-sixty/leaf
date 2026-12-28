# Compiled from raised_errors.ts by build/typescript.mjs; edit that file.
"""The functions raised_errors.ts exports, run in a page."""

from leaf_dev.in_page import InPage

raise_all = InPage("dev/leaf_dev/in_page/raised_errors.js", "raiseAll")
raise_passed = InPage("dev/leaf_dev/in_page/raised_errors.js", "raisePassed")
raise_about = InPage("dev/leaf_dev/in_page/raised_errors.js", "raiseAbout")
