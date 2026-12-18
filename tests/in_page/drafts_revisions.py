# Compiled from drafts_revisions.ts by build/typescript.mjs; edit that file.
"""The functions drafts_revisions.ts exports, run in a page."""

from leaf_dev.in_page import InPage

reads_revision = InPage("tests/in_page/drafts_revisions.js", "readsRevision")
fail_caret_on_interface = InPage("tests/in_page/drafts_revisions.js", "failCaretOnInterface")
caret_failed_at = InPage("tests/in_page/drafts_revisions.js", "caretFailedAt")
