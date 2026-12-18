# Compiled from render_sample_delivery.ts by build/typescript.mjs; edit that file.
"""The functions render_sample_delivery.ts exports, run in a page."""

from leaf_dev.in_page import InPage

hold_thread_command = InPage("tests/in_page/render_sample_delivery.js", "holdThreadCommand")
thread_command_waits = InPage("tests/in_page/render_sample_delivery.js", "threadCommandWaits")
fail_thread_command = InPage("tests/in_page/render_sample_delivery.js", "failThreadCommand")
checkpoint = InPage("tests/in_page/render_sample_delivery.js", "checkpoint")
