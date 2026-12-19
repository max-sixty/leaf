# Compiled from page_words.ts by build/typescript.mjs; edit that file.
"""The functions page_words.ts exports, run in a page."""

from leaf_dev.in_page import InPage

says = InPage("tests/in_page/page_words.js", "says")
named = InPage("tests/in_page/page_words.js", "named")
text_under = InPage("tests/in_page/page_words.js", "textUnder")
page_text = InPage("tests/in_page/page_words.js", "pageText")
