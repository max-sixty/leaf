# Compiled from package_reader.ts by build/typescript.mjs; edit that file.
"""The functions package_reader.ts exports, run in a page."""

from leaf_dev.in_page import InPage

expose_reader = InPage("tests/in_page/package_reader.js", "exposeReader")
redraw = InPage("tests/in_page/package_reader.js", "redraw")
holds_primary = InPage("tests/in_page/package_reader.js", "holdsPrimary")
fail_next_drawing = InPage("tests/in_page/package_reader.js", "failNextDrawing")
hold_next_reveal = InPage("tests/in_page/package_reader.js", "holdNextReveal")
reveal_asked = InPage("tests/in_page/package_reader.js", "revealAsked")
release_reveal = InPage("tests/in_page/package_reader.js", "releaseReveal")
note_held = InPage("tests/in_page/package_reader.js", "noteHeld")
told_of = InPage("tests/in_page/package_reader.js", "toldOf")
offer_reply_alone = InPage("tests/in_page/package_reader.js", "offerReplyAlone")
offer_messages = InPage("tests/in_page/package_reader.js", "offerMessages")
