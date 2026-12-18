# Compiled from thread_counts.ts by build/typescript.mjs; edit that file.
"""The functions thread_counts.ts exports, run in a page."""

from leaf_dev.in_page import bind

open_thread_count = bind("tests/in_page/thread_counts.js", "openThreadCount")
holds_open_threads = bind("tests/in_page/thread_counts.js", "holdsOpenThreads")
