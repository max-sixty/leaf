# Compiled from drafts_revisions.ts by build/typescript.mjs; edit that file.
"""The functions drafts_revisions.ts exports, run in a page."""

from leaf_dev.in_page import bind

application_presented = bind("tests/in_page/drafts_revisions.js", "applicationPresented")
reads_revision = bind("tests/in_page/drafts_revisions.js", "readsRevision")
