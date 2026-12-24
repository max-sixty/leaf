"""The render pass on a real server and in a real browser. What a turn hands over is
read once it ends, a failure reaches the agent, and the agent's own check of its fix
leaves the reading the server would have taken."""

import json

from interact_support import STATED_TIMEOUT, wait_for
from leaf_support import latest_revision, read_events, run_leaf
from render_cases_layout import UNMARKABLE_PAGE
from render_harness import LONG_PAGE

from leaf.base import sessions as sessions_model
from leaf.serving import handover_pass as handover_pass_model


def test_a_turn_hands_a_failing_version_over_and_hears_about_it(
    claimed, headless_shell, monkeypatch
):
    monkeypatch.delenv(handover_pass_model.VARIABLE)
    sessions_model.prompt_turn("s1")
    (claimed / "index.html").write_text(UNMARKABLE_PAGE)
    started = run_leaf("server", "start", str(claimed), check=False)
    assert started.returncode == 0, started.stdout + started.stderr
    try:
        sessions_model.close_session_turn("s1")
        [told] = wait_for(
            lambda: [
                event for event in read_events(claimed) if event["kind"] == "render"
            ],
            bool,
            failure="the server told the agent nothing of the version it read",
            timeout=max(STATED_TIMEOUT, handover_pass_model.DEADLINE_S),
        )
        assert told["attention"] is True
        assert told["revision"] == latest_revision(claimed)
        # Words in no box, where no mark can land, fail the check.
        failed = [
            f
            for f in told["findings"]
            if f["severity"] == "error" and f.get("at") == "<div id=ghost>"
        ]
        assert failed, json.dumps(told)

        # The agent's own check of its fix leaves the reading the server would have
        # taken, so the turn that hands the fix over reads nothing again.
        (claimed / "index.html").write_text(LONG_PAGE)
        checked = run_leaf("page", "check", str(claimed), "--render", check=False)
        assert checked.returncode == 0, checked.stdout + checked.stderr
        reading = handover_pass_model.read_reading(claimed)
        assert reading is not None and reading["findings"] == []
    finally:
        run_leaf("server", "stop", str(claimed), check=False)
