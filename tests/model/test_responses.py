"""Writing a response: the response reference an answer cites and the author API."""

import json
import os
import shutil
import subprocess
import sys
from typing import TypedDict

import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    PAGE,
    PAGE_GROUP,
    _codex_delivery,
    acknowledged_through,
    append_carried_log_record,
    append_command,
    command_notes,
    delivered_ref,
    delivery_through,
    last_deliverable_seq,
    owed_answers,
    page_state,
    publish,
    receive_through,
    record_claim,
    refused_on,
    response_reference,
    served_updates,
    state_json,
)

from leaf.agents import codex as codex_model
from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.base import files as files_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.refusals import Refused
from leaf.commands import cli as cli_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import tasks as tasks_model
from leaf.log import event_log as events_model
from leaf.log.events import build_threads, logged_fragment
from leaf.records import revisioning as revisioning_model
from leaf.records import todos as todos_model
from leaf.records import transaction as transaction_model
from leaf.source.revision_artifact import active_enclosing


class ResponseOptions(TypedDict, total=False):
    ephemeral: bool
    failure: str


QUESTION = (
    '<lf-options id="question"><lf-option id="question-a" label="A"><strong>A</strong> '
    "</lf-option></lf-options>"
)


def test_reply_is_fenced_to_the_exact_current_obligation(page_dir):
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "first", "author": "user", "text": "Use A."},
    )
    reference = response_reference(page_dir, first)
    second = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "correction",
            "author": "user",
            "parent": first["id"],
            "text": "Correction: use B.",
        },
    )

    stale = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            reference,
            "--text",
            "Used A.",
        ],
    )
    assert stale.exit_code != 0
    assert refused_on(stale.stdout).code == "superseded-reply"

    current = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, second["id"]),
            "--text",
            "Used B.",
        ],
    )
    assert current.exit_code == 0, current.output
    assert events_model.read_events(page_dir)[-1]["responds"] == second["id"]


def test_the_agents_reply_names_a_thread_nobody_titled(page_dir):
    """Every thread gets a title without asking the agent for `--title` on `thread
    reply`. Where nothing titled a user's thread earlier (as on an unclaimed page),
    an `--ephemeral` progress reply leaves it untitled, while a substantive answer
    stamps a deterministic fallback title from the opening comment or anchored quote
    fitted to `title_limit()`. Passing `--title` on `thread reply` is rejected, and
    failure receipts leave an untitled thread untitled."""

    def titles() -> dict:
        events = events_model.read_events(page_dir)
        threads = build_threads(events, active_enclosing(page_dir))
        return {thread: read["title"] for thread, read in threads.items()}

    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Which store?"}
    )
    reference = response_reference(page_dir, asked)
    rejected = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            reference,
            "--done",
            "--text",
            "SQLite",
            "--title",
            "Store",
        ],
    )
    assert rejected.exit_code == 2
    assert "No such option '--title'" in rejected.output

    assert (
        command_notes(
            "thread", "reply", reference, "--ephemeral", "--text", "Checking."
        )
        == []
    )
    assert titles() == {asked["id"]: None}

    assert (
        command_notes("thread", "reply", reference, "--done", "--text", "SQLite") == []
    )
    assert titles() == {asked["id"]: "Which store?"}

    # A reaction on a quoted passage falls back to the quote when answered.
    quoted = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "emoji": "🤔",
            "anchor": {"section": None, "quote": "Export runs nightly"},
        },
    )
    assert (
        command_notes(
            "thread",
            "reply",
            response_reference(page_dir, quoted),
            "--done",
            "--text",
            "Moved to hourly.",
        )
        == []
    )
    assert titles()[quoted["id"]] == "Export runs nightly"

    # Reopening a resolved untitled thread via `--obligation` stamps its fallback title.
    reopened = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Retry backoff?"}
    )
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": reopened["id"]}
    )
    assert (
        command_notes(
            "thread",
            "reply",
            response_reference(page_dir, reopened),
            "--obligation",
            "--text",
            "Should we cap at 30s?",
        )
        == []
    )
    assert titles()[reopened["id"]] == "Retry backoff?"

    other = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "And the cache?"}
    )
    thread_model.post_reply(
        page_dir,
        {"responds": other["id"]},
        "Could not reach harness.",
        failure="unavailable",
    )
    assert titles()[other["id"]] is None


def test_bare_obligation_beside_asking_widget_yields_to_the_widget(
    page_dir,
):
    """When a message carries an asking widget, bare `--obligation` yields to the
    widget rather than duplicating On Me with a lingering `message:<id>` obligation,
    and tells the agent with an `obligation-omitted-for-widget` advice note. Omitting
    `--obligation` or re-asking explicit prior question IDs (`--obligation message:<id>`)
    emits no note."""
    revisioning_model.activate_source(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which one?"},
    )
    for command, question in (
        (
            ["thread", "reply", response_reference(page_dir, asked)],
            QUESTION,
        ),
        (
            ["thread", "create", str(page_dir), "--title", "Agent thread"],
            QUESTION.replace("question", "again"),
        ),
    ):
        notes = command_notes(
            *command, "--obligation", "--text", f"Which?\n\n{question}"
        )
        assert [(f.code, f.severity) for f in notes] == [
            ("obligation-omitted-for-widget", "advice")
        ]
        posted = events_model.read_events(page_dir)[-1]
        assert "obligation" not in posted
        on_user_ids = [item["id"] for item in state_json(page_dir)["queues"]["on_user"]]
        assert f"message:{posted['id']}" not in on_user_ids

    # Asking widget without `--obligation` emits no note on create or reply.
    asked_clean = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "And this one?"},
    )
    for command, question in (
        (
            ["thread", "reply", response_reference(page_dir, asked_clean)],
            QUESTION.replace("question", "clean-reply"),
        ),
        (
            ["thread", "create", str(page_dir), "--title", "Clean widget thread"],
            QUESTION.replace("question", "clean-create"),
        ),
    ):
        assert command_notes(*command, "--text", f"Pick one:\n\n{question}") == []

    # Explicit prior-question re-ask alongside a new asking widget is preserved with no note.
    prior = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "title": "Budget",
            "text": "What is the budget cap?",
            "obligation": True,
        },
    )
    user_reply = append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": prior["id"],
            "text": "Still deciding on region.",
        },
    )
    reask_widget = QUESTION.replace("question", "region")
    assert (
        command_notes(
            "thread",
            "reply",
            response_reference(page_dir, user_reply),
            "--obligation",
            f"message:{prior['id']}",
            "--text",
            f"Still need the budget cap; also pick a region:\n\n{reask_widget}",
        )
        == []
    )
    assert events_model.read_events(page_dir)[-1].get("obligation") == [
        f"message:{prior['id']}"
    ]


def test_a_message_beside_an_owed_answer_names_a_ref_only_while_its_owner_holds_the_page(
    claimed, monkeypatch
):
    """A message posted into a thread that owes an answer answers nothing, and the
    command notes the exact `answer.ref` the owed message's receipt recorded. Once
    another session claims the page the reply writer refuses that reference, so the
    note stops naming it and names the `leaf wait` that hands the message to the new
    owner with a reference of its own."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "why B?"}
    )
    earlier = delivery_model.read_delivery(
        delivery_through(claimed, last_deliverable_seq(claimed))
    )
    delivery_ack_model.receive_delivery(earlier)
    ref = delivered_ref(claimed, asked["id"])
    reply = ["thread", "reply", str(claimed), asked["id"], "--text", "B"]

    def owed_note() -> str:
        posted = CliRunner().invoke(cli_model.cli, reply)
        assert posted.exit_code == 0, posted.output
        [owed] = json.loads(posted.stdout)["findings"]
        assert (owed["code"], owed["severity"]) == ("owed-response", "advice")
        assert asked["id"] in delivery_model.current_responses(
            claimed, events_model.read_events(claimed)
        )
        return owed["text"]

    assert f"`leaf thread reply {ref}` answers it" in owed_note()

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    assert transaction_model.claim_page(claimed)
    noted = owed_note()
    assert ref not in noted
    assert f"`leaf wait {claimed}` delivers for {asked['id']}" in noted

    # A delivery captured under the new claim gives it a ref of its own, which a
    # late receipt of the earlier owner's delivery neither hides nor records again.
    receive_through(claimed, last_deliverable_seq(claimed))
    successor = delivered_ref(claimed, asked["id"])
    assert successor != ref
    pickups = len(
        [e for e in events_model.read_events(claimed) if e["kind"] == "pickup"]
    )
    delivery_ack_model.receive_delivery(earlier)
    assert delivered_ref(claimed, asked["id"]) == successor
    assert pickups == len(
        [e for e in events_model.read_events(claimed) if e["kind"] == "pickup"]
    )


@pytest.mark.parametrize("earlier", [None, "progress", "failure-markup"])
def test_the_first_reply_on_a_revision_notes_what_page_check_advises(page_dir, earlier):
    """A revision that answers a message gets no `page check` before its reply, so
    the first successful reply notes the source advice `page check` gives on it, beside
    its result (package CSS/JS lint stays with `page check`). Progress and failure
    reports do not consume that advice; later successful replies on that revision repeat
    none of it."""

    def advised(comment):
        asked = append_carried_log_record(
            page_dir,
            {"kind": "comment", "id": comment, "author": "user", "text": "Tidy it"},
        )
        posted = CliRunner().invoke(
            cli_model.cli,
            [
                "thread",
                "reply",
                response_reference(page_dir, asked),
                "--done",
                "--text",
                "Tidied.",
            ],
        )
        assert posted.exit_code == 0, posted.output
        return json.loads(posted.stdout).get("findings", [])

    (page_dir / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>t</title></head>'
        "<body><main><h1>Title</h1><p>words</p></main></body></html>",
        encoding="utf-8",
    )
    revisioning_model.activate_source(page_dir)
    checked = CliRunner().invoke(cli_model.cli, ["page", "check", str(page_dir)])
    report = json.loads(checked.stdout)
    assert {finding["code"] for finding in report["findings"]} == {"unpointable"}
    if earlier:
        asked = append_carried_log_record(
            page_dir,
            {"kind": "comment", "author": "user", "text": "Can you check this?"},
        )
        reference = response_reference(page_dir, asked)
        if earlier == "progress":
            with pytest.raises(Refused) as refused:
                thread_model.post_response(
                    reference,
                    'Checking.\n\n<lf-options id="check">'
                    '<lf-option id="check-now">Now</lf-option></lf-options>',
                    ephemeral=True,
                )
            assert refused_on(refused.value).code == "ephemeral-content"
        options: ResponseOptions = (
            {"ephemeral": True} if earlier == "progress" else {"failure": "unavailable"}
        )
        thread_model.post_response(
            reference,
            "Checking."
            if earlier == "progress"
            else "Unavailable.\n\n<p>Unavailable.</p>",
            **options,
        )
    assert advised("first") == report["findings"]
    assert advised("second") == []


def test_response_reference_preserves_page_identity_and_retries(page_dir, tmp_path):
    other = tmp_path / "other-response"
    shutil.copytree(page_dir, other)
    batches = []
    for page in (page_dir, other):
        asked = append_carried_log_record(
            page, {"kind": "comment", "id": "same-id", "author": "user", "text": "Why?"}
        )
        with transaction_model.PageTransaction(page) as transaction:
            batches.append(delivery_model.batch_data(page, transaction, [asked]))
    payload = delivery_model.freeze_delivery(batches)
    refs = [batch["events"][0]["answer"]["ref"] for batch in payload["batches"]]
    assert refs[0] != refs[1]
    for page, reference in zip((page_dir, other), refs, strict=True):
        answer = ["thread", "reply", "--done", reference, "--text", str(page)]
        posted = CliRunner().invoke(cli_model.cli, answer)
        assert posted.exit_code == 0, posted.output
        retry = CliRunner().invoke(cli_model.cli, answer)
        assert retry.exit_code == 0, retry.output
        assert json.loads(posted.output) == json.loads(retry.output)
        # Reworded, it is another reply at the thread's newest input, which goes in
        # and answers nothing new.
        reworded = CliRunner().invoke(
            cli_model.cli, ["thread", "reply", "--done", reference, "--text", "Again"]
        )
        assert reworded.exit_code == 0, reworded.output
        replies = [
            event
            for event in events_model.read_events(page)
            if event["kind"] == "reply"
        ]
        assert [
            (reply["parent"], reply.get("responds"), reply["text"]) for reply in replies
        ] == [("same-id", "same-id", str(page)), ("same-id", None, "Again")]


def test_a_done_answer_after_a_todo_answer_on_one_ref_names_the_open_todo(page_dir):
    """An agent answers with `--todo` while the work runs, then with `--done` on the
    same reference once it finishes. Both go in: the second posts in the thread and
    answers nothing, and the command names the to-do the first opened, still open,
    with the command that ends it. Repeated word for word it adds nothing."""
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Rebuild the chart."}
    )
    reference = response_reference(page_dir, asked)

    def reply(*flags):
        posted = CliRunner().invoke(
            cli_model.cli,
            ["thread", "reply", reference, *flags],
        )
        assert posted.exit_code == 0, posted.output
        return json.loads(posted.stdout)

    promise = reply("--todo", "Rebuild the chart", "--text", "Rebuilding it.")
    delivered = reply("--done", "--text", "Rebuilt it.")
    assert delivered["parent"] == asked["id"]
    assert "responds" not in delivered
    [noted] = delivered.pop("findings")
    assert noted["code"] == "promised-todo"
    assert (
        f'`leaf task status {page_dir} {promise["id"]} done --text "<where the result'
        in noted["text"]
    )
    events = events_model.read_events(page_dir)
    assert events[-1] == delivered
    assert [todo["id"] for todo in todos_model.TodoReading(events).owed] == [
        promise["id"]
    ]
    assert thread_model.successful_replies(events, asked["id"]) == [promise]

    assert reply("--done", "--text", "Rebuilt it.") == delivered
    assert events_model.read_events(page_dir) == events
    # With the to-do ended, another reply at the reference still goes in, since the
    # comment is still the thread's newest input, and names no to-do.
    tasks_model.cmd_status(page_dir, promise["id"], "done", f"reply {delivered['id']}")
    again = reply("--done", "--text", "Rebuilt it again.")
    assert "responds" not in again and "findings" not in again


def test_response_author_api_covers_markup_question_title_progress_and_anchor(page_dir):
    revisioning_model.activate_source(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which option?"},
    )
    reference = response_reference(page_dir, asked)
    progress = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            reference,
            "--ephemeral",
            "--text",
            "Checking the options.",
        ],
    )
    assert progress.exit_code == 0, progress.output
    assert (
        delivery_model.current_responses(page_dir, events_model.read_events(page_dir))[
            asked["id"]
        ]["kind"]
        == "reply"
    )
    invalid = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            reference,
            "--text",
            'Choose\n\n<lf-unknown id="bad"></lf-unknown>',
        ],
    )
    assert invalid.exit_code != 0
    assert not any(
        event["kind"] == "thread_title" for event in events_model.read_events(page_dir)
    )
    markup = '<lf-options id="response-options"><lf-option id="response-yes" label="Yes"><strong>Yes</strong></lf-option></lf-options>'
    posted = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            reference,
            "--text",
            f"Choose here.\n\n{markup}",
            "--section",
            "plan",
        ],
    )
    assert posted.exit_code == 0, posted.output
    records = [json.loads(line) for line in posted.output.splitlines()]
    assert [event["kind"] for event in records] == ["reply"]
    assert markup in records[0]["text"]
    assert records[0]["anchor"]["section"] == "plan"
    threads = build_threads(
        events_model.read_events(page_dir), active_enclosing(page_dir)
    )
    assert threads[asked["id"]]["title"] == "Which option?"
    selected = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "response-options",
            "action": "choose",
            "detail": {"value": ["response-yes"]},
            "answered": True,
        },
    )
    # A widget input is answered on the message holding it, not on its own event id.
    selected_ref = response_reference(page_dir, selected)
    destination = delivery_model.response_address(selected_ref)
    assert destination["parent"] == asked["id"]
    questioned = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            selected_ref,
            "--text",
            f"Which store owns it?\n\n{QUESTION}",
            "--detach",
        ],
    )
    assert questioned.exit_code == 0, questioned.output
    record = json.loads(questioned.output)
    assert record["parent"] == asked["id"]
    assert record["responds"] == selected["id"]
    assert QUESTION in record["text"]
    assert record["anchor"] is None


def test_response_refuses_stale_replaced_and_foreign_inputs(page_dir, monkeypatch):
    def cli_refuses(reference, text, reason):
        args = ["thread", "reply", "--done", reference, "--text", text]
        refused = CliRunner().invoke(cli_model.cli, args)
        assert refused.exit_code == 1
        assert reason in json.loads(refused.stdout)["error"]
        assert isinstance(refused.exception, SystemExit)
        launched = subprocess.run(
            [*LEAF_COMMAND, *args], capture_output=True, text=True, check=False
        )
        assert launched.returncode == 1, (launched.stdout, launched.stderr)
        assert launched.stdout == refused.stdout

    revisioning_model.activate_source(page_dir)
    original = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "Use A."}
    )
    stale = response_reference(page_dir, original)
    corrected = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": original["id"], "text": "Use B."},
    )
    before = events_model.read_events(page_dir)
    refused = CliRunner().invoke(
        cli_model.cli, ["thread", "reply", "--done", stale, "--text", "Used A."]
    )
    assert refused.exit_code != 0
    assert events_model.read_events(page_dir) == before
    fresh = response_reference(page_dir, corrected)
    (page_dir / "events.jsonl").write_text("")
    append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Replacement"},
    )
    with pytest.raises(delivery_model.ReceiptRefused, match="matches its page log"):
        thread_model.post_response(fresh, "Old log")
    cli_refuses(fresh, "Old log", "matches its page log")
    # A new owned delivery cannot be answered by another session, even if the id fits.
    event = events_model.read_events(page_dir)[0]
    reference = response_reference(page_dir, event)
    record_claim(
        page_dir, id="owner", harness="embedded", app_server=os.getpid(), agent="Owner"
    )
    with pytest.raises(
        delivery_model.ReceiptRefused, match="claim no longer matches its delivery"
    ):
        thread_model.post_response(
            reference, "Foreign", identity={"session": "foreign"}
        )
    cli_refuses(
        reference, "Foreign", "response page claim no longer matches its delivery"
    )
    prepared = codex_model.prepare_codex_delivery(
        page_dir, harness_base_model.EmbeddedHarness("owner", "Owner", os.getpid())
    )
    owner_ref = prepared.payload["batches"][0]["events"][0]["answer"]["ref"]
    answer = thread_model.post_response(
        owner_ref, "The owner's answer", identity={"session": "owner"}
    )
    assert answer is not None
    assert answer["responds"] == event["id"]

    # CLI presentation adapts known refusals only; failures and numeric status
    # from another owner retain their identity and meaning.
    for failure in (RuntimeError("unexpected writer failure"), SystemExit(7)):

        def fail(*_args, _failure=failure, **_kwargs):
            raise _failure

        with monkeypatch.context() as patched:
            patched.setattr(thread_model, "post_response", fail)
            result = CliRunner().invoke(
                cli_model.cli,
                ["thread", "reply", "--done", reference, "--text", "Control"],
            )
        assert result.exception is failure
        assert result.exit_code == (7 if isinstance(failure, SystemExit) else 1)
        assert result.output == ""

    light_help = subprocess.run(
        [
            sys.executable,
            "-c",
            (
                "from click.testing import CliRunner; from leaf.commands.cli import cli; import sys; "
                "assert 'leaf.agents.delivery' not in sys.modules; "
                "result = CliRunner().invoke(cli, ['thread', 'reply', '--help']); "
                "assert result.exit_code == 0, result.output; "
                "assert 'leaf.agents.delivery' not in sys.modules"
            ),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert light_help.returncode == 0, (light_help.stdout, light_help.stderr)


def test_delegated_response_survives_its_coordinators_end_without_a_competing_claim(
    page_dir, monkeypatch
):
    revisioning_model.activate_source(page_dir)
    record_claim(
        page_dir,
        id="coordinator",
        harness="embedded",
        app_server=os.getpid(),
        agent="Coordinator",
    )
    comment = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Check reconnect.",
        },
    )
    reference = response_reference(page_dir, comment)
    sessions_model.end_session("coordinator")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "worker-1")
    monkeypatch.setenv("LEAF_AGENT", "Indexer")
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            reference,
            "--text",
            "The queue survives reconnect.",
        ],
    )
    assert result.exit_code == 0, result.output
    reply = json.loads(result.output)
    assert (reply["session"], reply["agent"], reply["responds"]) == (
        "worker-1",
        "Indexer",
        comment["id"],
    )
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))


def test_superseded_response_stays_refused_after_successor_ends(claimed):
    publish(claimed)
    comment = append_command(
        claimed,
        {
            "kind": "comment",
            "revision": 1,
            "author": "user",
            "text": "Check the parser",
        },
    )
    reference = response_reference(claimed, comment)
    with transaction_model.PageTransaction(claimed) as page:
        page.take_claim(
            harness_base_model.EmbeddedHarness("successor", "Successor", os.getpid())
        )
    sessions_model.end_session("successor")
    before = events_model.read_events(claimed)
    result = CliRunner().invoke(
        cli_model.cli,
        ["thread", "reply", "--done", reference, "--text", "Old worker"],
    )
    assert result.exit_code == 1
    assert "claim no longer matches its delivery" in result.stdout
    assert events_model.read_events(claimed) == before


def test_delegated_author_write_survives_same_owner_process_restart(claimed):
    publish(claimed)
    comment = append_command(
        claimed,
        {
            "kind": "comment",
            "revision": 1,
            "author": "user",
            "text": "Check the parser",
        },
    )
    reference = response_reference(claimed, comment)
    original = service_model.page_claim(claimed)
    assert original is not None
    sessions_model.ensure_session(original["id"], {"pid": os.getppid()})
    with transaction_model.PageTransaction(claimed) as page:
        assert original is not None
        page.take_claim(
            harness_base_model.EmbeddedHarness(
                original["id"], "Coordinator", os.getpid()
            )
        )
    claim_record = service_model.page_claim(claimed)
    assert claim_record is not None
    assert claim_record["generation"] != original["generation"]
    answer = thread_model.post_response(
        reference,
        "Parser checked",
        identity={"session": "worker-1", "agent": "Indexer"},
    )
    assert answer is not None
    assert (answer["responds"], answer["session"], answer["agent"]) == (
        comment["id"],
        "worker-1",
        "Indexer",
    )


def test_response_api_records_failure_without_reopening_thread(page_dir):
    revisioning_model.activate_source(page_dir)
    source = page_dir / "index.html"
    active = files_model.latest_revision(page_dir)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Please answer."}
    )
    reference = response_reference(page_dir, asked)
    progress = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            reference,
            "--ephemeral",
            "--text",
            "Looking into it.",
        ],
    )
    assert progress.exit_code == 0, progress.output
    saved = source.read_text()
    source.write_text("<lf-unknown>Unfinished draft</lf-unknown>")
    reply = thread_model.post_response(
        reference, "No answer is coming.", failure="unavailable"
    )
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == "<lf-unknown>Unfinished draft</lf-unknown>"
    assert reply is not None
    assert reply["failure"] == "unavailable"
    assert reply["responds"] == asked["id"]
    assert (
        delivery_model.current_responses(page_dir, events_model.read_events(page_dir))
        == {}
    )
    assert state_json(page_dir)["queues"]["on_user"][0]["id"] == f"update:{asked['id']}"
    # A turn that recovers answers at the same reference, the thread's newest input,
    # and the failure no longer waits on the user.
    source.write_text(saved)
    answered = CliRunner().invoke(
        cli_model.cli, ["thread", "reply", reference, "--done", "--text", "Here it is."]
    )
    assert answered.exit_code == 0, answered.output
    assert events_model.read_events(page_dir)[-1]["responds"] == asked["id"]
    assert state_json(page_dir)["queues"]["on_user"] == []
    # That answer is the input's, so a second reply there answers nothing new.
    again = CliRunner().invoke(
        cli_model.cli, ["thread", "reply", reference, "--done", "--text", "Also this."]
    )
    assert again.exit_code == 0, again.output
    assert "responds" not in events_model.read_events(page_dir)[-1]


def test_progress_draws_formatting_and_holds_no_widget(page_dir):
    """A progress line reads as any agent message does, so the HTML formatting its
    words carry draws, but the answer replaces the line, so it holds no widget."""
    publish(page_dir)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Can you check this?"}
    )
    reference = response_reference(page_dir, asked)
    with pytest.raises(Refused) as refused:
        thread_model.post_response(
            reference,
            'Checking.\n\n<lf-options id="check">'
            '<lf-option id="check-now">Now</lf-option></lf-options>',
            ephemeral=True,
        )
    assert refused_on(refused.value).code == "ephemeral-content"
    line = thread_model.post_response(
        reference, "Checking <em>this</em> now.", ephemeral=True
    )
    assert line is not None and line["ephemeral"] is True
    assert logged_fragment(line) is not None


def test_addressed_progress_uses_active_revision_and_starts_work_atomically(page_dir):
    revisioning_model.activate_source(page_dir)
    source = page_dir / "index.html"
    original = source.read_text()
    active = files_model.latest_revision(page_dir)
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Answer this"}
    )
    reference = response_reference(page_dir, comment)
    # Progress is the Working line, so the kernel schema holds it to one line.
    with pytest.raises(Refused) as refused:
        thread_model.post_response(reference, "Checking\nthe store.", ephemeral=True)
    assert refused_on(refused.value).values["field"] == "/text"
    source.write_text("<lf-unknown>Unfinished draft</lf-unknown>")
    progress = thread_model.post_response(
        reference, "Checking the store.\n", ephemeral=True
    )
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == "<lf-unknown>Unfinished draft</lf-unknown>"
    events = events_model.read_events(page_dir)
    assert [event["kind"] for event in events] == ["comment", "reply"]
    assert progress is not None
    assert progress["start"]["item"] == comment["id"]
    assert todos_model.item_starts(events)[comment["id"]]["id"] == progress["id"]
    assert comment["id"] in delivery_model.current_responses(page_dir, events)
    # Progress by message id names no pending input, so it posts taking nothing in
    # hand, and the update stays owed under the start the addressed progress wrote.
    proactive = thread_model.post_reply(
        page_dir, {"parent": comment["id"]}, "Proactive", ephemeral=True
    )
    assert proactive is not None
    assert "start" not in proactive
    events = events_model.read_events(page_dir)
    assert todos_model.item_starts(events)[comment["id"]]["id"] == progress["id"]
    assert comment["id"] in delivery_model.current_responses(page_dir, events)
    source.write_text(original + "<!-- pending edit -->")
    thread_model.post_response(reference, "Verifying the store.", ephemeral=True)
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == original + "<!-- pending edit -->"
    answer = thread_model.post_response(reference, "The durable answer.")
    assert files_model.latest_revision(page_dir) != active
    assert answer is not None
    assert answer["responds"] == comment["id"]
    assert comment["id"] not in delivery_model.current_responses(
        page_dir, events_model.read_events(page_dir)
    )


@pytest.mark.parametrize("obsolete", ["record", "envelope"])
def test_codex_ignores_obsolete_addressed_envelopes_and_recaptures_input(
    page_dir, obsolete
):
    prepared = _codex_delivery(page_dir)
    identity = prepared.payload["id"]
    path = codex_model.record_path("codex-thread", identity)
    record = files_model.read_json(codex_model.RECORD.file(path))
    record.update(state="queued", pending=[0])
    if obsolete == "record":
        # The record is one a Leaf of another shape wrote.
        file = path.with_name(f"{path.stem}@999{path.suffix}")
        codex_model.RECORD.remove(path)
        record["format"] = "leaf-codex-delivery/999"
    else:
        # The envelope this Leaf's record addresses is one a Leaf of another shape
        # froze.
        envelope = delivery_model.delivery_path(identity)
        delivery_model.DELIVERY.remove(envelope)
        cleanup_model.write_json(
            envelope.with_name(f"{envelope.stem}@999{envelope.suffix}"),
            dict(prepared.payload, format="leaf-delivery/999"),
        )
        file = codex_model.RECORD.file(path)
    cleanup_model.write_json(file, record)
    held = file.read_bytes()
    assert codex_model.read_record(path) is None
    assert not codex_model.recover_codex_receipt("codex-thread")
    assert acknowledged_through(page_dir) == 0
    fresh = codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("codex-thread", "Codex", os.getpid()),
    )
    assert fresh.payload["id"] != identity
    assert fresh.payload["format"] == delivery_model.DELIVERY.format
    assert fresh.payload["batches"][0]["events"][0]["answer"]["ref"].startswith(
        fresh.payload["id"]
    )
    # Another checkout's record is not ours to retire.
    assert file.read_bytes() == held


@pytest.mark.parametrize("invalid", ["source", "html", "resolve"])
def test_explicit_reply_refusal_reaches_its_author_before_commit(page_dir, invalid):
    revisioning_model.activate_source(page_dir)
    comment = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which option?"},
    )
    reference = response_reference(page_dir, comment)
    source = (page_dir / "index.html").read_text()
    before_revision = files_model.latest_revision(page_dir)
    (page_dir / "index.html").write_text(
        "<lf-unknown>Invalid</lf-unknown>"
        if invalid == "source"
        else source + "<!-- edited -->"
    )
    before = events_model.read_events(page_dir)
    with pytest.raises(Refused):
        thread_model.post_response(
            reference,
            'Invalid\n\n<lf-unknown id="bad"></lf-unknown>'
            if invalid == "html"
            else f"Choose?\n\n{QUESTION}"
            if invalid == "resolve"
            else "Invalid",
            resolve=invalid == "resolve",
        )
    assert events_model.read_events(page_dir) == before
    assert files_model.latest_revision(page_dir) == before_revision
    (page_dir / "index.html").write_text(source)
    answer = thread_model.post_response(reference, f"Corrected question?\n\n{QUESTION}")
    assert thread_model.successful_replies(
        events_model.read_events(page_dir), comment["id"]
    ) == [answer]
    assert answer is not None
    assert QUESTION in answer["text"]


def test_a_markup_reference_names_the_answer_owed_now(page_dir):
    """A reply to a pick's reference is refused with the markup the pick owes. Once
    the user picks again, the old reference owes nothing, so its refusal names none
    of the markup its delivery froze, which would undo the newer pick."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">', 1)
    )
    publish(page_dir)

    def pick(option):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "plan-choice",
                "action": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )

    reference = response_reference(page_dir, pick("flag-first"))
    with pytest.raises(Refused) as refused:
        thread_model.post_response(reference, "Flag first.")
    assert (
        "`selected` on exactly `flag-first` among `plan-choice`'s own members"
        in (refused_on(refused.value).values["answer"])
    )
    pick("backfill-first")
    with pytest.raises(Refused) as refused:
        thread_model.post_response(reference, "Flag first.")
    assert refused_on(refused.value).values["answer"] is None


def test_markup_obligation_cannot_be_discharged_by_reply_or_reply_failure(page_dir):
    source = PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    (page_dir / "index.html").write_text(source)
    publish(page_dir)
    action = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "action": "answer",
            "detail": {},
            "answered": True,
        },
    )
    reference = response_reference(page_dir, action)
    variants: tuple[ResponseOptions, ...] = (
        {},
        {"ephemeral": True},
        {"failure": "unavailable"},
    )
    for options in variants:
        before = events_model.read_events(page_dir)
        with pytest.raises(Refused) as refused:
            thread_model.post_response(reference, "This is not a revision.", **options)
        assert refused_on(refused.value).code == "not-a-reply"
        assert events_model.read_events(page_dir) == before
    started = tasks_model.cmd_status(
        page_dir, action["id"], "running", "Recording the selected plan."
    )
    assert started["item"] == action["id"]
    with transaction_model.PageTransaction(page_dir) as page:
        delivery_model.record_pickup(
            page, [action], phase="failed", failure="turn_failed"
        )
    state = page_state(page_dir)
    [workflow] = state["workflows"]
    [record] = served_updates(state["browser"])
    assert (workflow["obligation"], record["next_actor"]) == (record["id"], "user")
    assert (workflow["state"], workflow["reason"]) == ("waiting", "handed_back")
    assert owed_answers(page_dir) == []
    assert not any(
        event["kind"] == "reply" for event in events_model.read_events(page_dir)
    )


def test_thread_reply_resolve_closes_thread_atomically(page_dir):
    """`leaf thread reply --resolve` appends `reply` + `resolve` atomically with
    `--done`, `--no-reply`, or `PAGE MESSAGE`, suppresses `stays-closed`, stays
    idempotent on retry, and refuses open work (`--obligation`, `--todo`,
    `--ephemeral`, bare `<ref>`, or an asking widget) before mutating the log."""
    revisioning_model.activate_source(page_dir)

    # 1. `--done --resolve` atomically answers and closes, idempotent on retry.
    first = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Fix typo."},
    )
    first_ref = response_reference(page_dir, first)
    done_cmd = [
        "thread",
        "reply",
        first_ref,
        "--done",
        "--resolve",
        "--text",
        "Fixed.",
    ]
    posted = CliRunner().invoke(cli_model.cli, done_cmd)
    assert posted.exit_code == 0, posted.output
    reply_record = json.loads(posted.output)
    assert "findings" not in reply_record
    after_done = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_done[-2:]] == ["reply", "resolve"]
    assert after_done[-1]["parent"] == first["id"]
    [thread] = [
        t for t in state_json(page_dir, "--all")["threads"] if t["id"] == first["id"]
    ]
    assert thread["resolved"] == "agent"
    retry = CliRunner().invoke(cli_model.cli, done_cmd)
    assert retry.exit_code == 0, retry.output
    assert events_model.read_events(page_dir) == after_done

    # 2. `--no-reply --resolve` settles quietly and closes using the existing parent.
    second = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Thanks!"},
    )
    second_ref = response_reference(page_dir, second)
    quiet = CliRunner().invoke(
        cli_model.cli,
        ["thread", "reply", second_ref, "--no-reply", "--resolve"],
    )
    assert quiet.exit_code == 0, quiet.output
    after_quiet = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_quiet[-2:]] == ["reply", "resolve"]
    assert after_quiet[-2]["no_reply"] is True
    assert after_quiet[-1]["parent"] == second["id"]

    # 3. `PAGE MESSAGE --resolve` posts a follow-up and closes the thread atomically.
    third = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "title": "Status",
            "text": "Watching.",
        },
    )
    proactive = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            str(page_dir),
            third["id"],
            "--resolve",
            "--text",
            "All clear.",
        ],
    )
    assert proactive.exit_code == 0, proactive.output
    after_proactive = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_proactive[-2:]] == ["reply", "resolve"]
    assert after_proactive[-1]["parent"] == third["id"]

    # 4. Refusals: open work, bare `<ref>`, or asking widget leaves the log untouched.
    fourth = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which store?"},
    )
    fourth_ref = response_reference(page_dir, fourth)
    before_refusals = events_model.read_events(page_dir)
    for bad_args in (
        [fourth_ref, "--obligation", "--resolve", "--text", "A or B?"],
        [fourth_ref, "--todo", "Investigate", "--resolve", "--text", "On it."],
        [fourth_ref, "--ephemeral", "--resolve", "--text", "Checking."],
        [fourth_ref, "--resolve", "--text", "Missing declaration."],
        [fourth_ref, "--done", "--resolve", "--text", f"Pick:\n\n{QUESTION}"],
    ):
        refused = CliRunner().invoke(cli_model.cli, ["thread", "reply", *bad_args])
        assert refused.exit_code != 0, bad_args
    assert events_model.read_events(page_dir) == before_refusals
