# Compiled from widget_preparation.ts by build/typescript.mjs; edit that file.
"""The functions widget_preparation.ts exports, run in a page."""

from leaf_dev.in_page import InPage

prepare = InPage("tests/in_page/widget_preparation.js", "prepare")
finish = InPage("tests/in_page/widget_preparation.js", "finish")
fail = InPage("tests/in_page/widget_preparation.js", "fail")
settled = InPage("tests/in_page/widget_preparation.js", "settled")
presentation_pending = InPage("tests/in_page/widget_preparation.js", "presentationPending")
drawings_pending = InPage("tests/in_page/widget_preparation.js", "drawingsPending")
rendering_settled = InPage("tests/in_page/widget_preparation.js", "renderingSettled")
preparations_settled = InPage("tests/in_page/widget_preparation.js", "preparationsSettled")
