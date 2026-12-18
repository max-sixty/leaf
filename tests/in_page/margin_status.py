# Compiled from margin_status.ts by build/typescript.mjs; edit that file.
"""The functions margin_status.ts exports, run in a page."""

from leaf_dev.in_page import bind

contribute_tones = bind("tests/in_page/margin_status.js", "contributeTones")
set_tone_state = bind("tests/in_page/margin_status.js", "setToneState")
set_tone_receipt_stage = bind("tests/in_page/margin_status.js", "setToneReceiptStage")
contribute_carrier = bind("tests/in_page/margin_status.js", "contributeCarrier")
carry_running_receipt_on_cancel = bind("tests/in_page/margin_status.js", "carryRunningReceiptOnCancel")
withdraw_carrier = bind("tests/in_page/margin_status.js", "withdrawCarrier")
contribute_receipt_probe = bind("tests/in_page/margin_status.js", "contributeReceiptProbe")
offer_approval = bind("tests/in_page/margin_status.js", "offerApproval")
