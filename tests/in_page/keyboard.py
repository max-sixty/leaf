# Compiled from keyboard.ts by build/typescript.mjs; edit that file.
"""The functions keyboard.ts exports, run in a page."""

from leaf_dev.in_page import InPage

undo_offered = InPage("tests/in_page/keyboard.js", "undoOffered")
available_commands = InPage("tests/in_page/keyboard.js", "availableCommands")
ask_command = InPage("tests/in_page/keyboard.js", "askCommand")
give_keys = InPage("tests/in_page/keyboard.js", "giveKeys")
lend_to_window = InPage("tests/in_page/keyboard.js", "lendToWindow")
