# Compiled from site.ts by build/typescript.mjs; edit that file.
"""The functions site.ts exports, run in a page."""

from leaf_dev.in_page import InPage

workspace_regions_scroll_alone = InPage("tests/in_page/site.js", "workspaceRegionsScrollAlone")
loaded_widths = InPage("tests/in_page/site.js", "loadedWidths")
count_activations = InPage("tests/in_page/site.js", "countActivations")
session_activations = InPage("tests/in_page/site.js", "sessionActivations")
admit_active_session = InPage("tests/in_page/site.js", "admitActiveSession")
session_is_active = InPage("tests/in_page/site.js", "sessionIsActive")
sample_keeps = InPage("tests/in_page/site.js", "sampleKeeps")
sample_reset = InPage("tests/in_page/site.js", "sampleReset")
contained_store = InPage("tests/in_page/site.js", "containedStore")
served_versions = InPage("tests/in_page/site.js", "servedVersions")
served_claim = InPage("tests/in_page/site.js", "servedClaim")
view_answer = InPage("tests/in_page/site.js", "viewAnswer")
