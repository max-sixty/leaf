"""Reading a thread: `leaf page state PAGE ID`, its summaries and the summary hint, and
the resolution events exact history and a wait share."""

import json

import pytest
from interact_support import (
    _interaction_prompt_evidence,
    answer_refs,
    append_carried_log_record,
    append_command,
    command_findings,
    consume_pending_input,
    delivered,
    last_deliverable_seq,
    leaf,
    owed,
    page_state,
    receive_through,
    served_thread,
    serving,
    stamp_version,
    yaml_document,
)

from leaf.agents import thread as thread_model
from leaf.agents.delivery import batch_data
from leaf.base.refusals import Refused
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import session as session_model
from leaf.records.transaction import PageTransaction


def _digest(page_dir, event, *, whole=False):
    with PageTransaction(page_dir) as page:
        [digest] = batch_data(page_dir, page, [event], whole=whole)["threads"]
        return digest


def test_thread_read_is_exact_and_paginated(page_dir):
    root = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "selected", "author": "user", "text": "one"},
    )
    parent = root["id"]
    messages = [root]
    for author, text in (("agent", "two"), ("user", "three")):
        message = append_carried_log_record(
            page_dir,
            {"kind": "reply", "author": author, "parent": parent, "text": text},
        )
        messages.append(message)
        parent = message["id"]
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "neighbor", "author": "user", "text": "else"},
    )

    first = leaf("page", "state", page_dir, root["id"], "--limit", "2")
    assert first.exit_code == 0, first.output
    reading = json.loads(first.output)
    assert reading["thread"]["id"] == root["id"]
    assert "threads" not in reading
    assert "neighbor" not in first.output
    assert [item["message"] for item in reading["content"]] == [
        messages[0]["id"],
        messages[1]["id"],
    ]
    assert [item["author"] for item in reading["content"]] == ["user", "agent"]
    # When each was said, as the thread shows it beside the message.
    assert [item["ts"] for item in reading["content"]] == [
        messages[0]["ts"],
        messages[1]["ts"],
    ]
    assert reading["content"][1]["parent"] == messages[0]["id"]
    [move] = owed(reading)
    assert move["answer"] == {
        "kind": "reply",
        "parent": messages[2]["id"],
        "responds": messages[2]["id"],
    }
    second_seq = reading["content"][1]["source"]["seq"]
    assert reading["history"]["next_after"] == second_seq

    second = leaf(
        "page",
        "state",
        page_dir,
        root["id"],
        "--after",
        second_seq,
        "--limit",
        "2",
    )
    assert second.exit_code == 0, second.output
    continued = json.loads(second.output)
    assert [item["message"] for item in continued["content"]] == [messages[2]["id"]]
    assert continued["content"][0]["author"] == "user"
    assert continued["content"][0]["parent"] == messages[1]["id"]
    assert continued["history"]["next_after"] is None


def test_a_page_threads_later_readings_keep_what_the_user_had_on_screen(page_dir):
    """A page comment's "this one" points into the sections it records as `viewing`
    (events.md, "Anchors"). The delivery that carries the comment shows the event
    whole; a later one shows it only as the thread's opening message, and so does
    `page state`, so both keep the field there."""
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Drop this one",
            "viewing": ["results"],
        },
    )
    answer = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "agent", "parent": root["id"], "text": "Gone."},
    )
    latest = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": answer["id"], "text": "Thanks"},
    )

    digest = _digest(page_dir, latest)
    reading = leaf("page", "state", page_dir, root["id"])
    assert reading.exit_code == 0, reading.output
    assert digest["anchor"] is None
    assert digest["messages"][0]["viewing"] == ["results"]
    assert json.loads(reading.output)["content"][0]["viewing"] == ["results"]


def test_thread_summary_is_admitted_as_one_ordered_thread_range(page_dir):
    root = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "one"},
    )
    internal_reaction = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": root["id"], "emoji": "👍"},
    )
    second = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": root["id"], "text": "two"},
    )
    third = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": second["id"], "text": "three"},
    )
    neighbor = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "elsewhere"},
    )

    def summarize(
        start: str,
        end: str,
        text: str = "The first exchange.",
    ):
        return leaf(
            "thread",
            "summarize",
            page_dir,
            "--from",
            start,
            "--through",
            end,
            "--text",
            text,
        )

    def refused(start: str, end: str) -> str:
        [finding] = command_findings(
            "thread",
            "summarize",
            page_dir,
            "--from",
            start,
            "--through",
            end,
            "--text",
            "The first exchange.",
        )
        return finding.code

    assert refused(second["id"], root["id"]) == "summary-order"
    assert refused(root["id"], neighbor["id"]) == "summary-endpoints"

    reaction = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": third["id"],
            "emoji": "👍",
        },
    )
    append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": reaction["id"]},
    )
    # A message taken back with nothing standing on it has left the thread.
    assert refused(third["id"], reaction["id"]) == "summary-endpoints"

    # One message is a range too; the next summary overlaps it and replaces it.
    alone = summarize(second["id"], second["id"])
    assert alone.exit_code == 0, alone.output

    described = summarize(second["id"], third["id"])
    assert described.exit_code == 0, described.output
    assert json.loads(described.output)["through"] == third["id"]

    accepted = summarize(root["id"], second["id"])
    assert accepted.exit_code == 0, accepted.output
    summary = json.loads(accepted.output)
    assert {
        key: summary[key] for key in ("kind", "thread", "from", "through", "text")
    } == {
        "kind": "summary",
        "thread": root["id"],
        "from": root["id"],
        "through": second["id"],
        "text": "The first exchange.",
    }

    read = leaf("page", "state", page_dir, root["id"])
    assert read.exit_code == 0, read.output
    [projected] = json.loads(read.output)["thread"]["summaries"]
    assert projected["id"] == summary["id"]
    assert projected["covers"] == [
        root["id"],
        internal_reaction["id"],
        second["id"],
    ]
    browser_thread = served_thread(page_state(page_dir)["browser"])["threads"][0]
    assert [message["id"] for message in browser_thread["msgs"]] == [
        root["id"],
        internal_reaction["id"],
        second["id"],
        third["id"],
    ]
    # The agent reads the summary the user is shown, which messages it leaves in view
    # included.
    assert browser_thread["summaries"] == [projected]


def test_the_agents_edit_leaves_its_summary_standing_and_names_it(page_dir):
    """Only the agent knows whether its edit changes what a summary reports, so the
    summary folding the message stands, and the edit names it and the range to
    summarize again."""
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Which cache?"}
    )
    reply = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "text": "LRU, capped at 100.",
        },
    )
    summary = thread_model.cmd_summarize(
        page_dir, root["id"], reply["id"], "Settled on LRU."
    )
    edited = leaf(
        "thread", "edit", page_dir, reply["id"], "--text", "LRU, capped at 1,000."
    )
    assert edited.exit_code == 0, edited.output
    [named] = json.loads(edited.output)["findings"]
    assert (named["code"], named["severity"]) == ("edit-under-summary", "advice")
    assert summary["id"] in named["text"] and "leaf thread summarize" in named["text"]
    read = leaf("page", "state", page_dir, root["id"])
    assert [s["text"] for s in json.loads(read.output)["thread"]["summaries"]] == [
        "Settled on LRU."
    ]


def test_only_overlapping_summaries_are_replaced_in_full(page_dir):
    """Folds stand in message order, even when written in reverse. A summary
    spanning two folds replaces both and leaves the uncovered ends visible."""
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Plan the rollout."}
    )
    first, second, third = (
        append_carried_log_record(
            page_dir,
            {"kind": "reply", "author": author, "parent": root["id"], "text": text},
        )
        for author, text in (
            ("agent", "Two regions first."),
            ("user", "Which two?"),
            ("agent", "East and west."),
        )
    )

    def fold(start, end):
        thread_model.cmd_summarize(page_dir, start["id"], end["id"], "Recap.")

    def ranges():
        read = leaf("page", "state", page_dir, root["id"])
        assert read.exit_code == 0, read.output
        return [s["covers"] for s in json.loads(read.output)["thread"]["summaries"]]

    fold(second, third)
    fold(root, first)
    assert ranges() == [[root["id"], first["id"]], [second["id"], third["id"]]]
    fold(first, second)
    assert ranges() == [[first["id"], second["id"]]]
    # Replacing the bridge must not bring either earlier fold back.
    fold(first, first)
    assert ranges() == [[first["id"]]]


@pytest.mark.parametrize("label", [None, "Previous progress messages"])
def test_summary_cli_can_fold_without_prose_only_when_explicit(page_dir, label):
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Fix the layout."}
    )
    reply = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "text": "Checking the label row.",
        },
    )
    command = [
        "thread",
        "summarize",
        str(page_dir),
        "--from",
        root["id"],
        "--through",
        reply["id"],
    ]
    if label is not None:
        command.extend(["--label", label])

    missing = leaf(*command)
    assert missing.exit_code != 0
    assert "empty text" in missing.output

    result = leaf(*command, "--text", "")
    assert result.exit_code == 0, result.output
    event = json.loads(result.output)
    assert event["text"] == ""
    if label is None:
        assert "label" not in event
    else:
        assert event["label"] == label
    read = leaf("page", "state", page_dir, root["id"])
    assert read.exit_code == 0, read.output
    [agent_fold] = json.loads(read.output)["thread"]["summaries"]
    [thread] = served_thread(page_state(page_dir)["browser"])["threads"]
    [fold] = thread["summaries"]
    assert fold == agent_fold
    assert (fold.get("label"), fold["text"], fold["covers"]) == (
        label,
        "",
        [root["id"], reply["id"]],
    )
    assert [message["text"] for message in thread["msgs"]] == [
        "Fix the layout.",
        "Checking the label row.",
    ]

    # Allowing an empty summary body must not admit an empty reply.
    with pytest.raises(Refused, match="empty text"):
        thread_model.post_reply(
            page_dir, {"parent": root["id"], "responds": root["id"]}, ""
        )


def test_summary_hint_passes_over_progress(page_dir):
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "x" * 1000}
    )
    progress = {
        "kind": "reply",
        "author": "agent",
        "parent": root["id"],
        "text": "Checking details.",
        "ephemeral": True,
    }
    append_carried_log_record(page_dir, progress)
    append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "agent", "parent": root["id"], "text": "y" * 1000},
    )
    # A user who keeps writing while the agent is mid-work leaves a step standing
    # among spoken turns old enough to suggest, which the run passes over too.
    append_carried_log_record(page_dir, progress)
    said = [
        append_carried_log_record(
            page_dir,
            {"kind": "reply", "author": "user", "parent": root["id"], "text": "Next?"},
        )
        for _ in range(4)
    ]
    digest = _digest(page_dir, said[-1])
    assert digest["summaries"] == []
    # The newest exchange stays whole.
    assert digest["summary_hint"] == {"from": root["id"], "through": said[1]["id"]}


def test_summary_hint_leaves_no_older_discussion_above_it(page_dir):
    """Were a step mid-thread to split the earlier discussion into runs, a hint that
    took the longest would leave the older run in full above the summary."""
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Plan the rollout."}
    )
    spoken = [root]

    def say(author, text, **extra):
        return append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": author,
                "parent": root["id"],
                "text": text,
                **extra,
            },
        )

    spoken.append(say("agent", "First pass."))
    say("agent", "Checking the config.", ephemeral=True)
    for number in range(8):
        spoken.append(say("user" if number % 2 else "agent", f"Detail {number}."))
    digest = _digest(page_dir, spoken[-1])
    assert digest["summary_hint"] == {
        "from": root["id"],
        "through": spoken[-3]["id"],
    }


def test_summary_hint_extends_only_the_adjacent_fold(page_dir):
    """Following repeated hints should keep one fold per stretch of discussion,
    leaving the question between two separately summarized stretches visible."""
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "The release."}
    )

    def say(author, text, **extra):
        return append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": author,
                "parent": root["id"],
                "text": text,
                **extra,
            },
        )

    question = say("agent", "Who should approve it?")
    decision = say("agent", "Launch on Friday.")
    thread_model.cmd_summarize(page_dir, root["id"], root["id"], "Release.")
    thread_model.cmd_summarize(page_dir, decision["id"], decision["id"], "Friday.")
    for _ in range(2):
        later = [say(author, "Next?") for author in ("user", "agent") * 3]
        digest = _digest(page_dir, later[-1])
        [opening, schedule] = digest["summaries"]
        assert opening["covers"] == [root["id"]]
        assert schedule["from"] == decision["id"]
        assert digest["messages"][0]["id"] == question["id"]
        hint = digest["summary_hint"]
        assert hint == {"from": decision["id"], "through": later[-3]["id"]}
        thread_model.cmd_summarize(page_dir, hint["from"], hint["through"], "Schedule.")


@pytest.mark.parametrize(
    ("older_texts", "suggested"),
    [
        pytest.param(["x" * 2000], False, id="one-message-is-too-few"),
        pytest.param(["x" * 1000, "x" * 999], False, id="below-character-threshold"),
        pytest.param(["x" * 1000, "x" * 1000], True, id="two-long-messages"),
        pytest.param(["Earlier detail."] * 3, False, id="three-short-messages"),
        pytest.param(["Earlier detail."] * 4, True, id="four-short-messages"),
    ],
)
def test_summary_suggestions_only_accompany_new_input(claimed, older_texts, suggested):
    stamp_version(claimed)
    root = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": older_texts[0]}
    )
    older = [root]
    for number, text in enumerate(older_texts[1:], start=1):
        older.append(
            append_carried_log_record(
                claimed,
                {
                    "kind": "reply",
                    "author": "agent" if number % 2 else "user",
                    "parent": root["id"],
                    "text": text,
                },
            )
        )
    updates = [
        append_carried_log_record(
            claimed,
            {
                "kind": "reply",
                "author": "agent",
                "parent": root["id"],
                "text": "Checking the rollout details." * 100,
                "ephemeral": True,
            },
        )
        for _ in range(2)
    ]
    previous = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "text": "The newest exchange stays readable." * 100,
        },
    )
    receive_through(claimed, last_deliverable_seq(claimed))
    assert not any(plan.batch for plan in hook_transport_model.read_plans("s1")[0])

    current = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "user",
            "parent": root["id"],
            "text": "What do you recommend now?" * 100,
        },
    )
    payload = consume_pending_input("s1")
    [batch] = payload["batches"]
    assert [event["id"] for event in batch["events"]] == [current["id"]]
    [thread] = batch["threads"]
    # Superseded ephemeral progress messages stay out of the delivery digest; the
    # summary hint still spans only spoken turns.
    assert not any(message.get("ephemeral") for message in thread["messages"])
    assert {update["id"] for update in updates}.isdisjoint(
        {message["id"] for message in thread["messages"]}
    )
    assert ("summary_hint" in thread) is suggested
    if suggested:
        assert thread["summary_hint"] == {
            "from": older[0]["id"],
            "through": older[-1]["id"],
        }
        assert previous["id"] != thread["summary_hint"]["through"]
    assert consume_pending_input("s1") is None

    # An answer clears the update's task even when the agent leaves the
    # optional suggestion alone. It produces no separate summary delivery.
    thread_model.post_reply(
        claimed,
        {"parent": current["id"], "responds": current["id"]},
        "Proceed with the rollout.",
    )
    assert not any(plan.batch for plan in hook_transport_model.read_plans("s1")[0])
    [plan] = hook_transport_model.read_plans("s1")[0]
    assert not plan.owed
    assert plan.state["activity"]["answers"] == []


def test_agent_sees_a_real_summary_suggestion(page_dir, capsys, snapshot):
    stamp_version(page_dir)
    serving(page_dir, 1)
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Which rollout?"}
    )
    for number in range(1, 5):
        append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": "agent" if number % 2 else "user",
                "parent": root["id"],
                "text": f"Rollout consideration {number}.",
            },
        )
    receive_through(page_dir, last_deliverable_seq(page_dir))
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root["id"],
            "text": "What do you recommend now?",
        },
    )
    assert session_model.cmd_wait(page_dir) == 0
    payload, _, _ = delivered(capsys)
    [ref] = answer_refs(payload)
    envelope = json.loads(
        json.dumps(payload)
        .replace(payload["id"], "<delivery>")
        .replace(ref.rpartition(":")[2], "<owner>")
    )
    [batch] = envelope["batches"]
    assert batch["threads"][0]["summary_hint"]
    # The event carries the answer it owes as well as the digest, so an agent that reads only
    # what is new can still choose whether to summarize the older discussion.
    [event] = batch["events"]
    assert any("summary_hint" in batch["handling"][h] for h in event["handling"])
    snapshot.check(
        yaml_document(
            "The summary hint from real thread events and the delivery an explicit wait prints.",
            _interaction_prompt_evidence(page_dir, {"delivery": envelope}),
        )
    )


def test_thread_digest_drops_superseded_progress_and_summarized_messages(page_dir):
    """A delivery's thread digest omits superseded ephemeral progress messages and
    messages already folded into `summaries`, keeping standing progress, pinned
    widget messages, and `whole=True` intact."""
    stamp_version(page_dir)
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Open question"}
    )

    def say(author, text, **extra):
        return append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": author,
                "parent": root["id"],
                "text": text,
                **extra,
            },
        )

    widget_msg = say(
        "agent",
        'Pick one:\n\n<lf-options id="pick">'
        '<lf-option id="a" label="A"><strong>A</strong></lf-option>'
        "</lf-options>",
    )
    superseded = say("agent", "Working on step 1.", ephemeral=True)
    answered = say("agent", "Step 1 done.")
    follow_up = say("user", "What about step 2?")
    standing = say("agent", "Working on step 2.", ephemeral=True)
    # Action on widget inside the summarized range pins `widget_msg`.
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "widget": "pick",
            "verb": "choose",
            "detail": {"value": ["a"]},
            "revision": 1,
            "answered": True,
        },
    )
    thread_model.cmd_summarize(
        page_dir, root["id"], answered["id"], "Initial discussion and pick."
    )
    newest = say("user", "Still going?")

    digest = _digest(page_dir, newest)
    shown_ids = [m["id"] for m in digest["messages"]]

    assert superseded["id"] not in shown_ids
    assert root["id"] not in shown_ids
    assert answered["id"] not in shown_ids
    # Widget-declaring message is pinned despite being covered by the summary.
    assert widget_msg["id"] in shown_ids
    # Unsummarized follow-up and unreplaced standing progress stay visible.
    assert follow_up["id"] in shown_ids
    assert standing["id"] in shown_ids
    # Folded non-progress messages (`root` and `answered`) count in `elided`
    # so a reply about a folded passage still signals `leaf page state`;
    # superseded progress messages do not.
    assert digest["elided"]["messages"] == 2

    # `whole=True` (used by summary_fork) still carries every prior message.
    whole = _digest(page_dir, newest, whole=True)
    whole_ids = {m["id"] for m in whole["messages"]}
    assert {root["id"], superseded["id"], answered["id"]} <= whole_ids


def test_cmd_summarize_hints_empty_fold_on_none_text(
    page_dir,
):
    """Calling `cmd_summarize` with `text=None` hints `--text ''`."""
    from leaf.base.refusals import Refused

    stamp_version(page_dir)
    m1 = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Point 1"}
    )
    m2 = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "agent", "parent": m1["id"], "text": "Answer 1"},
    )

    with pytest.raises(Refused, match="--text ''"):
        thread_model.cmd_summarize(page_dir, m1["id"], m2["id"], None)
