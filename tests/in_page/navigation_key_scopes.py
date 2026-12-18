# Compiled from navigation_key_scopes.ts by build/typescript.mjs; edit that file.
"""The functions navigation_key_scopes.ts exports, run in a page."""

from leaf_dev.in_page import InPage

count_runs = InPage("tests/in_page/navigation_key_scopes.js", "countRuns")
give_outer_keys = InPage("tests/in_page/navigation_key_scopes.js", "giveOuterKeys")
give_dead_key = InPage("tests/in_page/navigation_key_scopes.js", "giveDeadKey")
set_by_arrow_down = InPage("tests/in_page/navigation_key_scopes.js", "setByArrowDown")
give_repeated_control = InPage("tests/in_page/navigation_key_scopes.js", "giveRepeatedControl")
give_one_step = InPage("tests/in_page/navigation_key_scopes.js", "giveOneStep")
give_two_meanings = InPage("tests/in_page/navigation_key_scopes.js", "giveTwoMeanings")
ran = InPage("tests/in_page/navigation_key_scopes.js", "ran")
