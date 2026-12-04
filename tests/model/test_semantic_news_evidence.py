"""Response identities exposed by the canonical browser activity readings."""

from interact_support import (
    append_carried_log_record,
    page_state,
    publish,
)

from leaf.agents import thread


def test_terminal_failure_workflow_names_exact_reply_source(page_dir):
    publish(page_dir)
    source = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "user-input", "author": "user", "text": "A"},
    )
    failure = thread.post_reply(
        page_dir,
        {"parent": source["id"], "responds": source["id"]},
        "The agent turn ended.",
        failure="turn_failed",
        attempt="response-attempt",
    )

    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["state"], workflow["reason"]) == ("waiting", "handed_back")
    assert workflow["response"] == {"id": failure["id"], "attempt": "response-attempt"}
