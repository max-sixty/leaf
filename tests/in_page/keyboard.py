# Compiled from keyboard.ts by build/typescript.mjs; edit that file.
"""The functions keyboard.ts exports, run in a page."""

from leaf_dev.in_page import bind

undo_offered = bind("tests/in_page/keyboard.js", "undoOffered")
available_commands = bind("tests/in_page/keyboard.js", "availableCommands")
ask_command = bind("tests/in_page/keyboard.js", "askCommand")
give_keys = bind("tests/in_page/keyboard.js", "giveKeys")
lend_to_window = bind("tests/in_page/keyboard.js", "lendToWindow")
