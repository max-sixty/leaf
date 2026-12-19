# Compiled from margin_status.ts by build/typescript.mjs; edit that file.
"""The functions margin_status.ts exports, run in a page."""

from leaf_dev.in_page import InPage

contribute_tones = InPage("tests/in_page/margin_status.js", "contributeTones")
set_tone_state = InPage("tests/in_page/margin_status.js", "setToneState")
set_tone_receipt_stage = InPage("tests/in_page/margin_status.js", "setToneReceiptStage")
contribute_shape_status = InPage("tests/in_page/margin_status.js", "contributeShapeStatus")
contribute_carrier = InPage("tests/in_page/margin_status.js", "contributeCarrier")
carry_running_receipt_on_cancel = InPage("tests/in_page/margin_status.js", "carryRunningReceiptOnCancel")
withdraw_carrier = InPage("tests/in_page/margin_status.js", "withdrawCarrier")
contribute_receipt_probe = InPage("tests/in_page/margin_status.js", "contributeReceiptProbe")
offer_approval = InPage("tests/in_page/margin_status.js", "offerApproval")
offer_edit_disclosure = InPage("tests/in_page/margin_status.js", "offerEditDisclosure")
