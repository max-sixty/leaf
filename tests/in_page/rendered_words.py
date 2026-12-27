# Compiled from rendered_words.ts by build/typescript.mjs; edit that file.
"""The functions rendered_words.ts exports, run in a page."""

from leaf_dev.in_page import InPage

painted_words = InPage("tests/in_page/rendered_words.js", "paintedWords")
unread_syntax = InPage("tests/in_page/rendered_words.js", "unreadSyntax")
words_in_form_controls = InPage("tests/in_page/rendered_words.js", "wordsInFormControls")
