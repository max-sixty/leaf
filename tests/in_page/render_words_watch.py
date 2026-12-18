# Compiled from render_words_watch.ts by build/typescript.mjs; edit that file.
"""The functions render_words_watch.ts exports, run in a page."""

from leaf_dev.in_page import InPage

coalesce_on_send = InPage("tests/in_page/render_words_watch.js", "coalesceOnSend")
both_removed = InPage("tests/in_page/render_words_watch.js", "bothRemoved")
tail_on_send = InPage("tests/in_page/render_words_watch.js", "tailOnSend")
tail_waits = InPage("tests/in_page/render_words_watch.js", "tailWaits")
finish = InPage("tests/in_page/render_words_watch.js", "finish")
tail_removed = InPage("tests/in_page/render_words_watch.js", "tailRemoved")
