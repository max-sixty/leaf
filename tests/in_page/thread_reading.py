# Compiled from thread_reading.ts by build/typescript.mjs; edit that file.
"""The functions thread_reading.ts exports, run in a page."""

from leaf_dev.in_page import InPage

open_thread_count = InPage("tests/in_page/thread_reading.js", "openThreadCount")
holds_open_threads = InPage("tests/in_page/thread_reading.js", "holdsOpenThreads")
thread_row = InPage("tests/in_page/thread_reading.js", "threadRow")
holds_thread = InPage("tests/in_page/thread_reading.js", "holdsThread")
thread_resolved = InPage("tests/in_page/thread_reading.js", "threadResolved")
thread_ids = InPage("tests/in_page/thread_reading.js", "threadIds")
