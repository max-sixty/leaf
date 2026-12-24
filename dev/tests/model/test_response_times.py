"""Response-time queries keep exact inputs, edits, missing evidence and clock bounds."""

import json

from click.testing import CliRunner
from interact_support import append_event

from leaf.log import event_log
from leaf.log.observation_log import append_observations, client_records
from leaf_dev.cli import cli


def activation(revision, ts):
    """The event that put `revision` live."""
    return {
        "kind": "activation",
        "author": "page",
        "revision": revision,
        "activation": f"r{revision}-{revision:016x}",
        "ts": ts,
    }


def test_query_keeps_input_identity_and_missing_observations(tmp_path, monkeypatch):
    original_context = event_log.session_context

    def context(session, claim=None):
        if session == "session":
            return {
                "harness": "claude-code",
                "turn": "turn-one",
                "provider": False,
                "cwd": "/workspace/leaf",
                "transcript_path": "/logs/claude-session.jsonl",
            }
        if session == "successor":
            return {
                "harness": "codex",
                "turn": "native-codex-turn",
                "provider": True,
                "cwd": None,
                "transcript_path": None,
            }
        return original_context(session, claim)

    monkeypatch.setattr(event_log, "session_context", context)

    def event(kind, identity, second, **fields):
        return {
            "kind": kind,
            "id": identity,
            "ts": f"2026-10-14T12:00:{second:02d}+00:00",
            "author": "agent",
            "attention": False,
            **fields,
        }

    for row in [
        event("comment", "first", 0, author="user", attention=True, text="Measure it."),
        event("reply", "answer1", 2, parent="first", responds="first"),
        event(
            "reply",
            "second",
            3,
            author="user",
            attention=True,
            parent="answer1",
            text="Again.",
        ),
        event(
            "edit",
            "edited",
            4,
            author="user",
            attention=True,
            message="second",
            base="second",
            text="With the new version.",
        ),
        event(
            "pickup", "queued", 5, events=["edited"], phase="queued", session="session"
        ),
        event(
            "pickup",
            "opened",
            7,
            events=["edited"],
            phase="opened",
            session="session",
            turn="earlier-turn",
        ),
        event(
            "reply",
            "progress",
            9,
            parent="first",
            ephemeral=True,
            start={"item": "edited", "turn": "turn-one"},
            agent="Claude",
            session="session",
        ),
        event("reply", "unlinked", 10, parent="first", text="Other news."),
        event(
            "comment",
            "third",
            11,
            author="user",
            attention=True,
            text="One more.",
        ),
        event(
            "reply",
            "failed",
            12,
            parent="third",
            responds="third",
            failure="startup_failed",
        ),
        event("comment", "reaction", 13, author="user", emoji="👍"),
        event(
            "pickup",
            "delivery-failed",
            14,
            events=["second"],
            phase="failed",
            session="failed-session",
            failure="startup_failed",
        ),
        event(
            "reply",
            "answer2",
            20,
            parent="first",
            responds="edited",
            session="successor",
            turn="native-codex-turn",
        ),
        event(
            "edit",
            "quiet-edit",
            21,
            author="user",
            message="first",
            base="first",
            text="Reworded without another request.",
        ),
        event("reply", "outside", 40, parent="third", responds="third"),
    ]:
        append_event(tmp_path, row)
    append_observations(
        tmp_path,
        [
            {
                "ts": "2026-10-14T12:00:06+00:00",
                "source": "cli",
                "type": "fork_outcome",
                "session": "session",
                "thread": "first",
                "inputs": ["second"],
                "outcome": "posted",
                "text": "Measuring it again.",
                # A line whose event this log doesn't hold, so the agent's own
                # progress stays the edit's first reply.
                "line": "fork-line",
                "elapsedMs": 2100.0,
            }
        ],
    )
    args = [
        "logs",
        "response-times",
        str(tmp_path),
        "--since",
        "2026-10-14T12:00:00Z",
        "--until",
        "2026-10-14T12:00:30Z",
    ]
    result = CliRunner().invoke(cli, [*args, "--json"])
    assert result.exit_code == 0, result.output
    report = json.loads(result.output)
    rows = {row["input_id"]: row for row in report["samples"]}
    # The line fork run on the message is its edit's too, so `forked` times both,
    # and the update read Delivered from its opened pickup to the agent's first words.
    assert rows["edited"]["fork"] == {
        "outcome": "posted",
        "elapsed_s": 2.1,
        "why": None,
    }
    assert rows["first"]["fork"] is None
    assert report["summary"]["forked"]["inputs"] == 2
    assert report["summary"]["forked"]["p50_s"] == 11
    assert report["summary"]["delivered"]["p50_s"] == 2
    assert set(rows) == {"first", "second", "edited", "third"}
    assert rows["first"]["superseded_by_edit"] == "quiet-edit"
    assert rows["second"]["superseded_by_edit"] == "edited"
    assert set(rows["second"]["milestones"]) == {"failure", "answered", "first_reply"}
    assert rows["second"]["milestones"]["failure"]["elapsed_s"] == 11
    assert rows["second"]["milestones"]["answered"]["elapsed_s"] == 17
    assert report["summary"]["failure"]["observed"] == 2
    assert rows["edited"]["message_id"] == "second"
    assert {
        name: value["elapsed_s"] for name, value in rows["edited"]["milestones"].items()
    } == {
        "queued": 1,
        "opened": 3,
        "started": 5,
        "progress": 5,
        "first_reply": 5,
        "answered": 16,
    }
    assert rows["edited"]["first_reply_kind"] == "progress"
    agents = rows["edited"]["agent_sessions"]
    assert set(agents) == {"queued", "opened", "progress", "answer2"}
    assert agents["queued"] == {
        "session": "session",
        "turn": None,
        "harness": "claude-code",
        "turn_provider": None,
        "cwd": "/workspace/leaf",
        "transcript_path": "/logs/claude-session.jsonl",
    }
    assert rows["second"]["agent_sessions"]["delivery-failed"]["harness"] is None
    assert agents["progress"] == {
        "session": "session",
        "turn": "turn-one",
        "harness": "claude-code",
        "turn_provider": "leaf",
        "cwd": "/workspace/leaf",
        "transcript_path": "/logs/claude-session.jsonl",
    }
    assert agents["opened"] == {
        **agents["progress"],
        "turn": "earlier-turn",
        "turn_provider": None,
    }
    assert agents["answer2"] == {
        "session": "successor",
        "turn": "native-codex-turn",
        "harness": "codex",
        "turn_provider": "native",
        "cwd": None,
        "transcript_path": None,
    }
    assert rows["edited"]["milestones"]["progress"]["turn"] == "turn-one"
    assert rows["edited"]["milestones"]["answered"]["turn"] == "native-codex-turn"
    assert rows["edited"]["milestones"]["first_reply"]["turn_provider"] == "leaf"
    assert rows["third"]["milestones"]["failure"]["elapsed_s"] == 1
    assert "first_reply" not in rows["third"]["milestones"]
    assert rows["third"]["observed_for_s"] == 19
    assert report["pages"][0]["unlinked_agent_replies"] == ["unlinked"]
    assert report["summary"]["first_reply"] == {
        "inputs": 4,
        "observed": 3,
        "missing": 1,
        "clock_errors": 0,
        "p50_s": 5,
        "p90_s": 14.6,
        "p95_s": 15.8,
        "max_s": 17,
        "total_s": 24,
    }
    human = CliRunner().invoke(cli, args)
    assert human.exit_code == 0, human.output
    assert "4 user message versions" in human.output
    assert "Unlinked agent replies: 1" in human.output


def test_query_reports_clock_errors_and_requires_qualified_timestamps(tmp_path):
    for row in [
        {
            "id": "input",
            "kind": "comment",
            "author": "user",
            "attention": True,
            "ts": "2026-10-14T12:00:05Z",
            "attempt": "send-input",
        },
        {
            "id": "reply",
            "kind": "reply",
            "author": "agent",
            "parent": "input",
            "responds": "input",
            "ts": "2026-10-14T12:00:04Z",
        },
    ]:
        append_event(tmp_path, row)
    append_observations(
        tmp_path,
        [
            {
                **row,
                "source": "client",
                "tab": "origin",
                "page": "/",
                "ts": "2026-10-14T12:00:06Z",
                "visibility": "visible",
                "observed_at": "2026-10-14T12:00:06Z",
            }
            for row in [
                {
                    "type": "event_submit",
                    "sequence": 1,
                    "monotonic_ms": 10,
                    "attempt": "send-input",
                },
                {
                    "type": "reply_visible",
                    "sequence": 2,
                    "monotonic_ms": 5,
                    "reply_id": "reply",
                    "presentation_kind": "message_words",
                    "reply_kind": "answer",
                    "surface": "panel",
                },
            ]
        ],
    )
    result = CliRunner().invoke(
        cli,
        [
            "logs",
            "response-times",
            str(tmp_path),
            "--until",
            "2026-10-14T12:00:30Z",
            "--json",
        ],
    )
    assert result.exit_code == 0, result.output
    summary = json.loads(result.output)["summary"]
    assert summary["send_to_visible"] == summary["first_reply"]
    assert summary["first_reply"] == {
        "inputs": 1,
        "observed": 0,
        "missing": 0,
        "clock_errors": 1,
        "p50_s": None,
        "p90_s": None,
        "p95_s": None,
        "max_s": None,
        "total_s": 0,
    }
    invalid = CliRunner().invoke(
        cli, ["logs", "response-times", str(tmp_path), "--since", "2026-10-14T12:00:00"]
    )
    assert invalid.exit_code != 0
    assert "timezone" in invalid.output


def test_query_joins_one_browser_clock_and_selects_declared_purpose(
    tmp_path, monkeypatch
):
    """Unrelated tabs, hidden words and clock skew cannot shorten a response."""

    def at(second):
        return f"2026-10-14T12:00:{second:02d}Z"

    for row in [
        {
            "id": "one",
            "kind": "comment",
            "author": "user",
            "attention": True,
            "ts": at(1),
            "attempt": "send-one",
        },
        {
            "id": "two",
            "kind": "comment",
            "author": "user",
            "attention": True,
            "ts": at(5),
            "attempt": "send-two",
        },
        {
            "id": "three",
            "kind": "comment",
            "author": "user",
            "attention": True,
            "ts": at(15),
        },
        {
            "id": "progress",
            "kind": "reply",
            "author": "agent",
            "ephemeral": True,
            "parent": "one",
            "start": {"item": "one"},
            "ts": at(9),
        },
        {
            "id": "answer",
            "kind": "reply",
            "author": "agent",
            "parent": "one",
            "responds": "one",
            "attempt": "answer-attempt",
            "ts": at(25),
        },
    ]:
        append_event(tmp_path, row)
    append_observations(
        tmp_path,
        [
            {
                "source": "developer",
                "type": "run_context",
                "ts": at(2),
                "purpose": "user-review",
                "run": "preview-before-test",
            },
            {
                "source": "developer",
                "type": "run_context",
                "ts": at(2),
                "purpose": "test",
                "run": "test-run",
            },
            {
                "source": "developer",
                "type": "run_context",
                "ts": at(10),
                "purpose": "user-review",
                "run": "review-run",
            },
        ],
    )
    monkeypatch.setattr("leaf.log.observation_log.now_iso", lambda: at(20))

    def row(sequence, type, monotonic_ms, **fields):
        return {
            "type": type,
            "sequence": sequence,
            "monotonic_ms": monotonic_ms,
            "visibility": "visible",
            "observed_at": "2099-01-01T00:00:00Z",
            **fields,
        }

    visible = {
        "presentation_kind": "message_words",
        "reply_kind": "progress",
        "surface": "panel",
    }
    records = [
        row(1, "event_submit", 1000, attempt="send-one"),
        row(2, "event_submit", 1100, attempt="send-two"),
        row(
            3,
            "reply_visible",
            1300,
            input_id="two",
            reply_id=None,
            presentation_kind="status_words",
            reply_kind="work",
            surface="panel",
        ),
        row(
            4,
            "reply_visible",
            1400,
            reply_id="progress",
            **visible,
            visibility="hidden",
        ),
        row(
            5,
            "reply_visible",
            1500,
            reply_id="answer",
            presentation_kind="message_words",
            reply_kind="answer",
            surface="panel",
        ),
        row(6, "reply_visible", 1600, reply_id="progress", **visible),
        row(7, "event_submit", 1700, attempt="send-one"),
        row(
            8,
            "reply_visible",
            2000,
            input_id="two",
            reply_id=None,
            presentation_kind="working_words",
            reply_kind="work",
            surface="panel",
        ),
    ]
    append_observations(tmp_path, client_records("origin", "/", records[4:]))
    append_observations(tmp_path, client_records("origin", "/", records[:4]))
    append_observations(tmp_path, client_records("origin", "/", records[4:5]))
    # Another viewer has no matching submission on its own clock; sample paths
    # cannot collide with the containing page's event identities either.
    append_observations(
        tmp_path,
        client_records(
            "viewer",
            "/",
            [
                row(1, "reply_visible", 10, reply_id="progress", **visible),
            ],
        ),
    )
    append_observations(
        tmp_path,
        client_records(
            "origin",
            "/api/samples/child",
            [
                row(9, "reply_visible", 1200, reply_id="progress", **visible),
            ],
        ),
    )
    args = ["logs", "response-times", str(tmp_path), "--until", at(30), "--json"]
    result = CliRunner().invoke(cli, args)
    assert result.exit_code == 0, result.output
    report = json.loads(result.output)
    rows = {row["input_id"]: row for row in report["samples"]}
    assert rows["one"]["provenance"] is None
    assert rows["two"]["provenance"]["purpose"] == "test"
    assert rows["three"]["provenance"]["purpose"] == "user-review"
    assert rows["one"]["milestones"]["send_to_visible"]["elapsed_s"] == 0.5
    assert rows["two"]["milestones"]["send_to_visible"]["elapsed_s"] == 0.2
    assert rows["two"]["milestones"]["send_to_visible"]["surface"] == "panel"
    assert "send_to_visible" not in rows["three"]["milestones"]
    assert report["summary"]["send_to_visible"]["missing"] == 1
    selected = CliRunner().invoke(cli, [*args, "--exclude-purpose", "test"])
    assert selected.exit_code == 0, selected.output
    filtered = json.loads(selected.output)
    assert {row["input_id"] for row in filtered["samples"]} == {"one", "three"}
    assert filtered["selection"]["excluded_inputs"] == 1


def test_query_times_titles_and_activations_for_the_inputs_awaiting_them(tmp_path):
    """A thread's first title times each input admitted while it had none, whether
    the page server or the agent's own answer named it; one admitted later has none.
    An answer times the activation of the revision it stands on where the page
    activated that revision after the input."""

    def at(second):
        return f"2026-10-14T12:00:{second:02d}Z"

    def user(kind, identity, second, **fields):
        return {
            "kind": kind,
            "id": identity,
            "author": "user",
            "attention": True,
            "ts": at(second),
            "revision": 1,
            **fields,
        }

    def agent(kind, identity, second, **fields):
        return {
            "kind": kind,
            "id": identity,
            "author": "agent",
            "ts": at(second),
            **fields,
        }

    for row in [
        activation(1, "2026-10-14T11:59:00Z"),
        user("comment", "asked", 0, text="Is it recorded?"),
        agent("thread_title", "named", 2, thread="asked", title="Release record"),
        user("reply", "again", 3, parent="asked", text="And the notes?"),
        user("comment", "change", 4, text="Record it on the board."),
        activation(2, at(8)),
        agent(
            "reply",
            "changed",
            10,
            parent="change",
            responds="change",
            title="Board change",
            revision=2,
            text="Recorded.",
        ),
        agent("reply", "said", 11, parent="asked", responds="asked", revision=1),
    ]:
        append_event(tmp_path, row)
    result = CliRunner().invoke(
        cli, ["logs", "response-times", str(tmp_path), "--until", at(30), "--json"]
    )
    assert result.exit_code == 0, result.output
    report = json.loads(result.output)
    rows = {row["input_id"]: row for row in report["samples"]}
    milestones = {
        input_id: {
            name: rows[input_id]["milestones"][name]["elapsed_s"]
            for name in ("titled", "activated")
            if name in rows[input_id]["milestones"]
        }
        for input_id in rows
    }
    assert milestones == {
        "asked": {"titled": 2},
        "again": {},
        "change": {"titled": 6, "activated": 4},
    }
    assert rows["change"]["milestones"]["activated"]["revision"] == 2
    assert report["summary"]["titled"]["observed"] == 2
    assert report["summary"]["activated"]["observed"] == 1


def test_query_settles_thread_batches_reactions_and_undos(tmp_path, monkeypatch):
    """One agent answer or failure settles every earlier waiting input in its thread,
    giving each its answer, publication and visible-feedback timing, while undone inputs
    and quiet `--no-reply` settlements are not left owed."""

    def at(second):
        return f"2026-10-14T12:00:{second:02d}Z"

    def user(kind, identity, second, **fields):
        return {
            "kind": kind,
            "id": identity,
            "author": "user",
            "attention": True,
            "ts": at(second),
            "revision": 1,
            **fields,
        }

    def agent(kind, identity, second, **fields):
        return {
            "kind": kind,
            "id": identity,
            "author": "agent",
            "ts": at(second),
            **fields,
        }

    for row in [
        # Multi-input thread settled by a single reply naming only the second message.
        user("comment", "first", 0, text="First question.", attempt="send-first"),
        user(
            "reply",
            "second",
            3,
            parent="first",
            text="Follow-up.",
            attempt="send-second",
        ),
        agent(
            "reply",
            "batch_answer",
            10,
            parent="first",
            responds="second",
            revision=2,
            text="Answered both.",
        ),
        # Quiet --no-reply settlement of a user reaction.
        user("reply", "thumbs", 12, parent="batch_answer", emoji="👍"),
        agent(
            "reply",
            "quiet_ack",
            14,
            parent="batch_answer",
            responds="thumbs",
            no_reply=True,
        ),
        # Undone reaction and undone root comment are not owed.
        user("reply", "undone_rx", 15, parent="batch_answer", emoji="👍"),
        user("undo", "undo_rx", 16, undoes="undone_rx"),
        user("comment", "undone_root", 17, text="Mistake."),
        user("undo", "undo_root", 18, undoes="undone_root"),
        # Multi-input failure answer settles both waiting turns with failure.
        user("comment", "fail_a", 20, text="Try this."),
        user("reply", "fail_b", 22, parent="fail_a", text="And this."),
        agent(
            "reply",
            "fail_answer",
            25,
            parent="fail_a",
            responds="fail_b",
            failure="startup_failed",
        ),
        # Genuinely unanswered input remains owed.
        user("comment", "still_open", 26, text="Anyone there?"),
        # An agent reply naming a thread-widget action settles earlier waiting messages too.
        agent(
            "comment",
            "ask_pick",
            27,
            text='Pick one:\n\n<lf-options id="pick-1"><lf-option id="opt-a">A</lf-option></lf-options>',
        ),
        user("reply", "before_pick", 28, parent="ask_pick", text="Leaning A."),
        {
            "kind": "action",
            "id": "pick_action",
            "author": "user",
            "attention": True,
            "ts": at(29),
            "revision": 1,
            "widget": "pick-1",
            "facts": {},
            "verb": "select",
            "detail": {"value": ["opt-a"]},
            "answered": True,
            "meaning": {
                "scope": "thread",
                "unit": "pick-1",
                "depends": ["pick-1", "opt-a"],
                "state": {"record": {"kind": "attribute"}},
            },
        },
        agent(
            "reply",
            "pick_answer",
            30,
            parent="ask_pick",
            responds="pick_action",
            text="Noted A.",
        ),
    ]:
        append_event(tmp_path, row)

    append_event(tmp_path, activation(2, at(8)))

    monkeypatch.setattr("leaf.log.observation_log.now_iso", lambda: at(20))
    append_observations(
        tmp_path,
        client_records(
            "origin",
            "/",
            [
                {
                    "type": "event_submit",
                    "sequence": 1,
                    "monotonic_ms": 1000,
                    "visibility": "visible",
                    "observed_at": at(0),
                    "attempt": "send-first",
                },
                {
                    "type": "event_submit",
                    "sequence": 2,
                    "monotonic_ms": 4000,
                    "visibility": "visible",
                    "observed_at": at(3),
                    "attempt": "send-second",
                },
                {
                    "type": "reply_visible",
                    "sequence": 3,
                    "monotonic_ms": 10500,
                    "visibility": "visible",
                    "observed_at": at(10),
                    "reply_id": "batch_answer",
                    "presentation_kind": "message_words",
                    "reply_kind": "answer",
                    "surface": "panel",
                },
            ],
        ),
    )

    result = CliRunner().invoke(
        cli, ["logs", "response-times", str(tmp_path), "--until", at(35), "--json"]
    )
    assert result.exit_code == 0, result.output
    report = json.loads(result.output)
    rows = {row["input_id"]: row for row in report["samples"]}

    assert rows["first"]["owed"] is False
    assert rows["second"]["owed"] is False
    assert rows["first"]["milestones"]["answered"]["elapsed_s"] == 10
    assert rows["first"]["milestones"]["first_reply"]["elapsed_s"] == 10
    assert rows["first"]["milestones"]["activated"]["elapsed_s"] == 8
    assert rows["first"]["milestones"]["send_to_visible"]["elapsed_s"] == 9.5
    assert rows["second"]["milestones"]["answered"]["elapsed_s"] == 7
    assert rows["second"]["milestones"]["activated"]["elapsed_s"] == 5
    assert rows["second"]["milestones"]["send_to_visible"]["elapsed_s"] == 6.5

    assert rows["thumbs"]["owed"] is False
    assert rows["thumbs"]["milestones"]["answered"]["elapsed_s"] == 2
    assert rows["undone_rx"]["owed"] is False
    assert rows["undone_root"]["owed"] is False

    assert rows["fail_a"]["owed"] is False
    assert rows["fail_b"]["owed"] is False
    assert rows["fail_a"]["milestones"]["failure"]["elapsed_s"] == 5
    assert rows["fail_b"]["milestones"]["failure"]["elapsed_s"] == 3

    assert rows["still_open"]["owed"] is True
    assert "answered" not in rows["still_open"]["milestones"]

    assert "pick_action" not in rows
    assert rows["before_pick"]["owed"] is False
    assert rows["before_pick"]["milestones"]["answered"]["elapsed_s"] == 2


def test_query_leaves_out_a_pickup_recorded_after_the_agent_acted(tmp_path):
    """An input the agent answered or started before its pickup was recorded has no
    `opened` time, since that pickup doesn't say when the agent opened the input."""

    def at(second):
        return f"2026-10-14T10:{second // 60:02}:{second % 60:02}Z"

    def ask(identity, second):
        return {
            "kind": "comment",
            "id": identity,
            "author": "user",
            "attention": True,
            "revision": 1,
            "ts": at(second),
            "text": "Ask.",
        }

    def pickup(second, *events):
        return {
            "kind": "pickup",
            "author": "agent",
            "phase": "opened",
            "events": list(events),
            "ts": at(second),
        }

    def reply(parent, second, **fields):
        return {
            "kind": "reply",
            "id": f"{parent}-reply",
            "author": "agent",
            "parent": parent,
            "ts": at(second),
            "text": "Said.",
            **fields,
        }

    for row in [
        ask("answered", 0),
        reply("answered", 10, responds="answered"),
        ask("started", 60),
        reply("started", 65, ephemeral=True, start={"item": "started"}),
        pickup(1800, "answered", "started"),
        ask("usual", 1860),
        pickup(1875, "usual"),
        reply("usual", 1890, responds="usual"),
    ]:
        append_event(tmp_path, row)

    result = CliRunner().invoke(
        cli, ["logs", "response-times", str(tmp_path), "--until", at(3000), "--json"]
    )
    assert result.exit_code == 0, result.output
    opened = {
        row["input_id"]: row["milestones"]["opened"]["elapsed_s"]
        for row in json.loads(result.output)["samples"]
        if "opened" in row["milestones"]
    }
    assert opened == {"usual": 15}
