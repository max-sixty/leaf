"""Tests scheduled by the measured cost of their boundary."""

import json
import os
import subprocess

import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    COMPOSITE_TIMEOUT,
    PLUGIN_ROOT,
    STATED_TIMEOUT,
    acknowledged_through,
    append_carried_log_record,
    inlined,
    record_claim,
)
from model.test_hook_registration import registered_hook_command

from leaf.base import claims as claims_model
from leaf.base import files as files_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model


def run_hook(event, payload):
    """Claude Code's registration for `event` (`hooks/hooks.json`), run as Claude Code
    runs it: through a shell, with the payload on stdin."""
    return subprocess.run(
        ["/bin/sh", "-c", registered_hook_command("claude-code", event)],
        input=json.dumps(payload),
        env=os.environ
        | {
            "CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT),
            "CLAUDE_CODE_SESSION_ID": payload["session_id"],
        },
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )


@pytest.mark.parametrize("event", ["PostToolBatch", "UserPromptSubmit"])
def test_the_registered_hook_delivers_or_says_nothing(claimed, event):
    """Claude Code's registration runs Leaf's launcher, and Leaf answers under uv with
    the context the turn reads; an unowned session has nothing to hand over."""
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "hi"}
    )
    payload = {"hook_event_name": event, "session_id": "s1"}
    claim_record = service_model.page_claim(claimed)
    assert claim_record is not None
    turn = claim_record["turn"]
    if event == "PostToolBatch":
        worker = run_hook(event, payload | {"agent_id": "worker"})
        assert (worker.returncode, worker.stdout, worker.stderr) == (0, "", "")
        assert acknowledged_through(claimed) == 0
    answered = run_hook(event, payload)
    assert answered.returncode == 0, answered.stderr
    assert answered.stdout, "nothing came back: the CLI never answered under uv"
    output = json.loads(answered.stdout)
    assert output["hookSpecificOutput"]["hookEventName"] == event
    context = output["hookSpecificOutput"]["additionalContext"]
    [batch] = inlined(context)["batches"]
    assert [event["text"] for event in batch["events"]] == ["hi"]
    if event == "PostToolBatch":
        claim_record_2 = service_model.page_claim(claimed)
        assert claim_record_2 is not None
        assert claim_record_2["turn"] == turn
        claim_record_3 = service_model.page_claim(claimed)
        assert claim_record_3 is not None
        assert claim_record_3["turn_closed"] is None
        # The next tool boundary adds no repeated response-debt reminders.
        again = run_hook(event, payload)
        assert (again.returncode, again.stdout, again.stderr) == (0, "", "")

    # The library answers an unowned session silently under uv as well.
    stranger = run_hook(event, payload | {"session_id": "s2"})
    assert (stranger.returncode, stranger.stdout, stranger.stderr) == (0, "", "")


def test_the_registered_session_end_releases_shared_claims(page_dir, tmp_path):
    """Claude Code's registration ends a session through `bin/leaf session-end`,
    releasing this session's claims and markers while leaving malformed claims,
    missing pages, and foreign claims untouched."""
    record_claim(page_dir, id="ended-session")
    sessions_model.record_hook_seen("ended-session")
    claims = claims_model.claim_path(page_dir).parent
    claims_model.CLAIM.file(claims / "malformed.json").write_text("{")
    claims_model.CLAIM.file(claims / "wrong-shape.json").write_text("[]")
    missing_page = tmp_path / "missing-page"
    missing_claim = claims_model.CLAIM.stored(
        {"id": "ended-session", "page": str(missing_page)}
    )
    missing_path = claims_model.CLAIM.file(claims_model.claim_path(missing_page))
    cleanup_model.write_json(missing_path, missing_claim)
    foreign = page_dir.parent / "foreign-page"
    foreign.mkdir()
    (foreign / cleanup_model.EVENTS_FILE).touch()
    record_claim(foreign, id="another-session")
    foreign_claim = service_model.page_claim(foreign)

    done = run_hook(
        "SessionEnd", {"hook_event_name": "SessionEnd", "session_id": "ended-session"}
    )
    assert (done.returncode, done.stdout, done.stderr) == (0, "", "")
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))
    assert not sessions_model.hooks_ran("ended-session")
    assert service_model.page_claim(foreign) == foreign_claim
    assert files_model.read_json(missing_path) == missing_claim
    assert not missing_page.exists()

    # An empty shutdown succeeds quietly without writing session files.
    done = run_hook(
        "SessionEnd", {"hook_event_name": "SessionEnd", "session_id": "empty"}
    )
    assert (done.returncode, done.stdout, done.stderr) == (0, "", "")

    # The console and module entry use the same cleanup.
    record_claim(page_dir, id="managed-session")
    done = subprocess.run(
        [*LEAF_COMMAND, "session-end"],
        input=json.dumps(
            {"hook_event_name": "SessionEnd", "session_id": "managed-session"}
        ),
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (done.returncode, done.stdout, done.stderr) == (0, "", "")
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))
