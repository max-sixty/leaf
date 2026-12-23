"""Writing an answer: the reference an answer cites and the author API."""

import json
import os
import shutil
import subprocess
import sys
from typing import TypedDict

import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    PAGE,
    PAGE_GROUP,
    append_carried_log_record,
    append_command,
    claim_page,
    command_notes,
    delivered_ref,
    delivery_through,
    heard_next,
    last_deliverable_seq,
    leaf,
    owed_answers,
    page_state,
    receive_through,
    record_claim,
    refused_on,
    response_reference,
    served_updates,
    stamp_version,
    state_json,
)

from leaf.agents import codex as codex_model
from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents.presence import read_work
from leaf.base import files as files_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.refusals import Refused
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import tasks as tasks_model
from leaf.log import event_log as events_model
from leaf.log.events import logged_fragment
from leaf.log.thread_context import active_threads
from leaf.records import revisioning as revisioning_model
from leaf.records import tasks as task_records
from leaf.records import transaction as transaction_model


class ResponseOptions(TypedDict, total=False):
    ephemeral: bool
    failure: str


QUESTION = (
    '<lf-options id="question"><lf-option id="question-a" label="A"><strong>A</strong> '
    "</lf-option></lf-options>"
)


def test_reply_is_fenced_to_the_exact_current_question(page_dir):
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

    stale = leaf("thread", "reply", "--done", reference, "--text", "Used A.")
    assert stale.exit_code != 0
    assert refused_on(stale.stdout).code == "superseded-reply"

    current = leaf(
        "thread",
        "reply",
        "--done",
        response_reference(page_dir, second["id"]),
        "--text",
        "Used B.",
    )
    assert current.exit_code == 0, current.output
    assert events_model.read_events(page_dir)[-1]["responds"] == second["id"]


def test_the_agents_reply_names_a_thread_nobody_titled(page_dir):
    """Every thread gets a title without asking the agent for `--title` on `thread
    reply`. Where nothing titled a user's thread earlier (as on an unclaimed page),
    an `--ephemeral` progress message leaves it untitled, while a substantive answer
    stamps a deterministic fallback title from the opening comment or anchored quote.
    Passing `--title` on `thread reply` is rejected, and
    failure answers leave an untitled thread untitled."""

    def titles() -> dict:
        events = events_model.read_events(page_dir)
        threads = active_threads(page_dir, events)
        return {thread: read["title"] for thread, read in threads.items()}

    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Which store?"}
    )
    reference = response_reference(page_dir, asked)
    rejected = leaf(
        "thread", "reply", reference, "--done", "--text", "SQLite", "--title", "Store"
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
            "anchor": {"element": None, "quote": "Export runs nightly"},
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

    # Reopening a resolved untitled thread via `--question` stamps its fallback title.
    reopened = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Retry backoff?"}
    )
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "thread": reopened["id"]}
    )
    assert (
        command_notes(
            "thread",
            "reply",
            response_reference(page_dir, reopened),
            "--question",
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


def test_question_unifies_widget_and_prose_asks_on_thread_reply(
    page_dir,
):
    """Under bare `--question`, an asking widget in the message owns the On Me item
    without duplicating `message:<id>`. On `thread reply <ref>`, an answer requires one
    of the four declaration flags (`--done`, `--no-reply`, `--task`, or `--question`),
    even when the body holds an asking widget. Re-asking explicit prior question IDs
    (`--question message:<id>`) alongside a new widget keeps the prior IDs."""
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
        result = leaf(*command, "--question", "--text", f"Which?\n\n{question}")
        assert result.exit_code == 0, result.output
        posted = events_model.read_events(page_dir)[-1]
        assert "question" not in posted
        on_user_ids = [
            item["id"] for item in state_json(page_dir)["on_lists"]["on_user"]
        ]
        assert f"message:{posted['id']}" not in on_user_ids

    # A reply with an asking widget requires a declaration flag.
    asked_flagless = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "And this one?"},
    )
    flagless_reply = leaf(
        "thread",
        "reply",
        response_reference(page_dir, asked_flagless),
        "--text",
        f"Pick one:\n\n{QUESTION.replace('question', 'flagless-reply')}",
    )
    assert flagless_reply.exit_code != 0
    assert "--question" in flagless_reply.output

    # Explicit prior-question re-ask alongside a new asking widget keeps its IDs.
    prior = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "title": "Budget",
            "text": "What is the budget cap?",
            "question": True,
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
    reasked = leaf(
        "thread",
        "reply",
        response_reference(page_dir, user_reply),
        "--question",
        f"message:{prior['id']}",
        "--text",
        f"Still need the budget cap; also pick a region:\n\n{reask_widget}",
    )
    assert reasked.exit_code == 0, reasked.output
    assert events_model.read_events(page_dir)[-1].get("question") == [
        f"message:{prior['id']}"
    ]


def test_a_message_beside_an_owed_answer_names_a_ref_only_while_its_owner_holds_the_page(
    claimed, monkeypatch
):
    """A message posted into a thread that owes an answer answers nothing, and the
    command notes the exact `answer.ref` the owed message's pickup recorded. Once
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
        posted = leaf(*reply)
        assert posted.exit_code == 0, posted.output
        assert "findings" not in json.loads(posted.stdout)
        [owed] = heard_next()
        assert owed.startswith(
            f"Leaf's note on `leaf thread reply` ({json.loads(posted.stdout)['id']}): "
            f"thread {asked['id']!r} still owes the user an answer"
        )
        assert (
            asked["id"]
            in read_work(claimed, events_model.read_events(claimed)).answer_by_input
        )
        return owed

    assert f"`leaf thread reply {ref}` answers it" in owed_note()

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    sessions_model.record_hook_seen("s2")
    claim_page(claimed)
    noted = owed_note()
    assert ref not in noted
    assert f"`leaf wait {claimed}` delivers for {asked['id']}" in noted

    # A delivery captured under the new claim gives it a ref of its own, which a
    # late ack of the earlier owner's delivery neither hides nor records again.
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


def test_an_answer_lists_what_the_page_has_come_to_say(page_dir):
    stamp_version(page_dir)
    source = page_dir / "index.html"
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Refund once."},
    )
    reference = response_reference(page_dir, asked)

    def lines_after(line):
        source.write_text(
            source.read_text().replace("</main>", f"<p>{line}</p></main>")
        )
        notes = command_notes("thread", "reply", reference, "--done", "--text", line)
        return [note.values["lines"] for note in notes if note.code == "new-words"]

    assert lines_after("A second refund fails.") == [["A second refund fails."]]
    assert lines_after("It returns nothing.") == []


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
        posted = leaf(
            "thread",
            "reply",
            response_reference(page_dir, asked),
            "--done",
            "--text",
            "Tidied.",
        )
        assert posted.exit_code == 0, posted.output
        return json.loads(posted.stdout).get("findings", [])

    (page_dir / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>t</title></head>'
        "<body><h1>Title</h1><pre>words</pre></body></html>",
        encoding="utf-8",
    )
    revisioning_model.activate_source(page_dir)
    checked = leaf("page", "check", page_dir)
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
                thread_model.post_answer(
                    reference,
                    'Checking.\n\n<lf-options id="check">'
                    '<lf-option id="check-now">Now</lf-option></lf-options>',
                    ephemeral=True,
                )
            assert refused_on(refused.value).code == "ephemeral-content"
        options: ResponseOptions = (
            {"ephemeral": True} if earlier == "progress" else {"failure": "unavailable"}
        )
        thread_model.post_answer(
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
        posted = leaf(*answer)
        assert posted.exit_code == 0, posted.output
        retry = leaf(*answer)
        assert retry.exit_code == 0, retry.output
        assert json.loads(posted.output) == json.loads(retry.output)
        # Reworded, it is another reply at the thread's newest input, which goes in
        # and answers nothing new.
        reworded = leaf("thread", "reply", "--done", reference, "--text", "Again")
        assert reworded.exit_code == 0, reworded.output
        replies = [
            event
            for event in events_model.read_events(page)
            if event["kind"] == "reply"
        ]
        assert [
            (reply["parent"], reply.get("responds"), reply["text"]) for reply in replies
        ] == [("same-id", "same-id", str(page)), ("same-id", None, "Again")]


def test_a_done_answer_after_a_todo_answer_on_one_ref_names_the_open_task(page_dir):
    """An agent answers with `--task` while the work runs, then with `--done` on the
    same reference once it finishes. Both go in: the second posts in the thread and
    answers nothing, and the command names the task the first opened, still open,
    with the command that ends it. Repeated word for word it adds nothing."""
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Rebuild the chart."}
    )
    reference = response_reference(page_dir, asked)

    def reply(*flags):
        posted = leaf("thread", "reply", reference, *flags)
        assert posted.exit_code == 0, posted.output
        return json.loads(posted.stdout)

    own_task = reply("--task", "Rebuild the chart", "--text", "Rebuilding it.")
    delivered = reply("--done", "--text", "Rebuilt it.")
    assert delivered["parent"] == asked["id"]
    assert "responds" not in delivered
    [noted] = delivered.pop("findings")
    assert noted["code"] == "open-own-task"
    assert (
        f'`leaf task status {page_dir} {own_task["id"]} done --text "<where the result'
        in noted["text"]
    )
    events = events_model.read_events(page_dir)
    assert events[-1] == delivered
    assert [
        own_task["id"] for own_task in task_records.TaskReading(events).open_own_tasks
    ] == [own_task["id"]]
    assert thread_model.successful_replies(events, asked["id"]) == [own_task]

    assert reply("--done", "--text", "Rebuilt it.") == delivered
    assert events_model.read_events(page_dir) == events
    # A `--done` posted at the task's own message, which answers no update, names the
    # task as well, and a plain message there doesn't.
    at_task = ("thread", "reply", page_dir, own_task["id"], "--text", "Rebuilt it.")
    assert command_notes(*at_task) == []
    [noted] = command_notes(*at_task, "--done")
    assert (noted.code, noted.values["task"]) == ("open-own-task", own_task["id"])
    # With the task ended, another reply at the reference still goes in, since the
    # comment is still the thread's newest input, and names no task.
    tasks_model.cmd_status(page_dir, own_task["id"], "done", f"reply {delivered['id']}")
    again = reply("--done", "--text", "Rebuilt it again.")
    assert "responds" not in again and "findings" not in again


def test_response_author_api_covers_markup_question_title_progress_and_anchor(page_dir):
    revisioning_model.activate_source(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which option?"},
    )
    reference = response_reference(page_dir, asked)
    progress = leaf(
        "thread", "reply", reference, "--ephemeral", "--text", "Checking the options."
    )
    assert progress.exit_code == 0, progress.output
    assert (
        read_work(page_dir, events_model.read_events(page_dir)).answer_by_input[
            asked["id"]
        ]["kind"]
        == "reply"
    )
    invalid = leaf(
        "thread",
        "reply",
        "--done",
        reference,
        "--text",
        'Choose\n\n<lf-unknown id="bad"></lf-unknown>',
    )
    assert invalid.exit_code != 0
    assert not any(
        event["kind"] == "thread_title" for event in events_model.read_events(page_dir)
    )
    markup = '<lf-options id="response-options"><lf-option id="response-yes" label="Yes"><strong>Yes</strong></lf-option></lf-options>'
    posted = leaf(
        "thread",
        "reply",
        "--done",
        reference,
        "--text",
        f"Choose here.\n\n{markup}",
        "--element",
        "plan",
    )
    assert posted.exit_code == 0, posted.output
    records = [json.loads(line) for line in posted.output.splitlines()]
    assert [event["kind"] for event in records] == ["reply"]
    assert markup in records[0]["text"]
    assert records[0]["anchor"]["element"] == "plan"
    threads = active_threads(page_dir, events_model.read_events(page_dir))
    assert threads[asked["id"]]["title"] == "Which option?"
    selected = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "response-options",
            "verb": "choose",
            "detail": {"value": ["response-yes"]},
            "answered": True,
        },
    )
    # A widget input is answered on the message holding it, not on its own event id.
    selected_ref = response_reference(page_dir, selected)
    destination = delivery_model.answer_address(selected_ref)
    assert destination["parent"] == asked["id"]
    questioned = leaf(
        "thread",
        "reply",
        selected_ref,
        "--question",
        "--text",
        f"Which store owns it?\n\n{QUESTION}",
        "--detach",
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
        refused = leaf(*args)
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
    refused = leaf("thread", "reply", "--done", stale, "--text", "Used A.")
    assert refused.exit_code != 0
    assert events_model.read_events(page_dir) == before
    fresh = response_reference(page_dir, corrected)
    (page_dir / "events.jsonl").write_text("")
    append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Replacement"},
    )
    with pytest.raises(delivery_model.DeliveryRefused, match="matches its page log"):
        thread_model.post_answer(fresh, "Old log")
    cli_refuses(fresh, "Old log", "matches its page log")
    # A new owned delivery cannot be answered by another session, even if the id fits.
    event = events_model.read_events(page_dir)[0]
    reference = response_reference(page_dir, event)
    record_claim(
        page_dir, id="owner", harness="embedded", app_server=os.getpid(), agent="Owner"
    )
    with pytest.raises(
        delivery_model.DeliveryRefused, match="claim no longer matches its delivery"
    ):
        thread_model.post_answer(reference, "Foreign", identity={"session": "foreign"})
    cli_refuses(
        reference, "Foreign", "response page claim no longer matches its delivery"
    )
    prepared = codex_model.prepare_codex_delivery(
        page_dir, harness_base_model.EmbeddedHarness("owner", "Owner", os.getpid())
    )
    owner_ref = prepared.payload["batches"][0]["events"][0]["answer"]["ref"]
    answer = thread_model.post_answer(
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
            patched.setattr(thread_model, "post_answer", fail)
            result = leaf("thread", "reply", "--done", reference, "--text", "Control")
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
    result = leaf(
        "thread",
        "reply",
        "--done",
        reference,
        "--text",
        "The queue survives reconnect.",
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
    stamp_version(claimed)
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
    result = leaf("thread", "reply", "--done", reference, "--text", "Old worker")
    assert result.exit_code == 1
    assert "claim no longer matches its delivery" in result.stdout
    assert events_model.read_events(claimed) == before


def test_delegated_author_write_survives_same_owner_process_restart(claimed):
    stamp_version(claimed)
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
    answer = thread_model.post_answer(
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
    progress = leaf(
        "thread", "reply", reference, "--ephemeral", "--text", "Looking into it."
    )
    assert progress.exit_code == 0, progress.output
    saved = source.read_text()
    source.write_text("<lf-unknown>Unfinished draft</lf-unknown>")
    reply = thread_model.post_answer(
        reference, "No answer is coming.", failure="unavailable"
    )
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == "<lf-unknown>Unfinished draft</lf-unknown>"
    assert reply is not None
    assert reply["failure"] == "unavailable"
    assert reply["responds"] == asked["id"]
    assert read_work(page_dir, events_model.read_events(page_dir)).answer_by_input == {}
    assert state_json(page_dir)["on_lists"]["on_user"][0]["id"] == asked["id"]
    # A turn that recovers answers at the same reference, the thread's newest input,
    # and the failure no longer waits on the user.
    source.write_text(saved)
    answered = leaf("thread", "reply", reference, "--done", "--text", "Here it is.")
    assert answered.exit_code == 0, answered.output
    assert events_model.read_events(page_dir)[-1]["responds"] == asked["id"]
    assert state_json(page_dir)["on_lists"]["on_user"] == []
    # That answer is the input's, so a second reply there answers nothing new.
    again = leaf("thread", "reply", reference, "--done", "--text", "Also this.")
    assert again.exit_code == 0, again.output
    assert "responds" not in events_model.read_events(page_dir)[-1]


@pytest.mark.parametrize("order", ["reference first", "page first"])
def test_an_answer_reference_beside_another_address_is_named(page_dir, order):
    stamp_version(page_dir)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Is this real?"}
    )
    reference = response_reference(page_dir, asked)
    pair, extra = {
        "reference first": ((reference, asked["id"]), asked["id"]),
        "page first": ((".", reference), "."),
    }[order]
    refused = leaf("thread", "reply", *pair, "--done", "--text", "It is an example.")
    assert refused.exit_code != 0
    assert f"{reference} is the whole address of an answer" in refused.output
    assert f"leave out {extra!r}" in refused.output


def test_progress_draws_formatting_and_holds_no_widget(page_dir):
    """A progress message reads as any agent message does, so the HTML formatting its
    words carry draws, but the answer replaces the line, so it holds no widget."""
    stamp_version(page_dir)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Can you check this?"}
    )
    reference = response_reference(page_dir, asked)
    with pytest.raises(Refused) as refused:
        thread_model.post_answer(
            reference,
            'Checking.\n\n<lf-options id="check">'
            '<lf-option id="check-now">Now</lf-option></lf-options>',
            ephemeral=True,
        )
    assert refused_on(refused.value).code == "ephemeral-content"
    line = thread_model.post_answer(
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
    # Progress is the status line, so the kernel schema holds it to one line.
    with pytest.raises(Refused) as refused:
        thread_model.post_answer(reference, "Checking\nthe store.", ephemeral=True)
    assert refused_on(refused.value).values["field"] == "/text"
    source.write_text("<lf-unknown>Unfinished draft</lf-unknown>")
    progress = thread_model.post_answer(
        reference, "Checking the store.\n", ephemeral=True
    )
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == "<lf-unknown>Unfinished draft</lf-unknown>"
    events = events_model.read_events(page_dir)
    assert [event["kind"] for event in events] == ["comment", "reply"]
    assert progress is not None
    assert progress["start"]["item"] == comment["id"]
    assert task_records.item_starts(events)[comment["id"]]["id"] == progress["id"]
    assert comment["id"] in read_work(page_dir, events).answer_by_input
    # Progress by message id names no pending input, so it posts taking nothing in
    # hand, and the update stays owed under the start the addressed progress wrote.
    proactive = thread_model.post_reply(
        page_dir, {"parent": comment["id"]}, "Proactive", ephemeral=True
    )
    assert proactive is not None
    assert "start" not in proactive
    events = events_model.read_events(page_dir)
    assert task_records.item_starts(events)[comment["id"]]["id"] == progress["id"]
    assert comment["id"] in read_work(page_dir, events).answer_by_input
    source.write_text(original + "<!-- pending edit -->")
    thread_model.post_answer(reference, "Verifying the store.", ephemeral=True)
    assert files_model.latest_revision(page_dir) == active
    assert source.read_text() == original + "<!-- pending edit -->"
    answer = thread_model.post_answer(reference, "The durable answer.")
    assert files_model.latest_revision(page_dir) != active
    assert answer is not None
    assert answer["responds"] == comment["id"]
    assert (
        comment["id"]
        not in read_work(page_dir, events_model.read_events(page_dir)).answer_by_input
    )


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
        thread_model.post_answer(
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
    answer = thread_model.post_answer(reference, f"Corrected question?\n\n{QUESTION}")
    assert thread_model.successful_replies(
        events_model.read_events(page_dir), comment["id"]
    ) == [answer]
    assert answer is not None
    assert QUESTION in answer["text"]


def test_a_task_reference_names_the_answer_owed_now(page_dir):
    """A reply to a page pick's reference is refused with the `task status` command the
    pick owes. Once the user picks again, the old reference owes nothing, so its refusal
    names none of the earlier pick's command."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">', 1)
    )
    stamp_version(page_dir)

    def pick(option):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "plan-choice",
                "verb": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )

    first = pick("flag-first")
    reference = response_reference(page_dir, first)
    with pytest.raises(Refused) as refused:
        thread_model.post_answer(reference, "Flag first.")
    assert (
        f"`leaf task status {page_dir} {first['id']} done`"
        == refused_on(refused.value).values["answer"]
    )
    pick("backfill-first")
    with pytest.raises(Refused) as refused:
        thread_model.post_answer(reference, "Flag first.")
    assert refused_on(refused.value).values["answer"] is None


def test_markup_question_cannot_be_discharged_by_reply_or_reply_failure(page_dir):
    source = PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    action = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "answer",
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
            thread_model.post_answer(reference, "This is not a revision.", **options)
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
    assert (workflow["task"], record["next_actor"]) == (record["id"], "user")
    assert (workflow["state"], workflow["reason"]) == ("waiting", "handed_back")
    assert owed_answers(page_dir) == []
    assert not any(
        event["kind"] == "reply" for event in events_model.read_events(page_dir)
    )


def test_a_pick_brought_back_waits_on_the_undos_delivery(page_dir):
    """A pick the user brings back waits until the agent takes in the undo, where its
    harness had given up on the pick or handed it the one the pick replaced. Where the
    agent never heard of that one, it has had the pick all along."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">', 1)
    )
    revisioning_model.activate_source(page_dir)
    record_claim(page_dir)

    def pick(option):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "plan-choice",
                "verb": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )

    def pickup(event, **phase):
        with transaction_model.PageTransaction(page_dir) as page:
            delivery_model.record_pickup(page, [event], **phase)

    def stands():
        [workflow] = page_state(page_dir)["workflows"]
        return workflow["id"], workflow["reason"], workflow["taken_in"]

    def take_back(event):
        return append_command(
            page_dir,
            {
                "kind": "undo",
                "author": "user",
                "undoes": event["id"],
                "answered": True,
            },
        )

    first = pick("backfill-first")
    pickup(first)
    take_back(pick("flag-first"))
    assert stands() == (first["id"], None, True)
    second = pick("flag-first")
    pickup(second)
    back = take_back(second)
    assert stands() == (first["id"], None, False)
    pickup(back)
    assert stands() == (first["id"], None, True)

    pickup(first, phase="failed", failure="turn_failed")
    assert stands() == (first["id"], "handed_back", True)
    back = take_back(pick("flag-first"))
    assert stands() == (first["id"], None, False)
    pickup(back)
    assert stands() == (first["id"], None, True)


def test_thread_reply_resolve_closes_thread_atomically(page_dir):
    """`leaf thread reply --resolve` appends `reply` + `resolve` atomically with
    `--done`, `--no-reply`, or `PAGE MESSAGE`, suppresses `stays-closed`, stays
    idempotent on retry, and refuses open work (`--question`, `--task`,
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
    posted = leaf(*done_cmd)
    assert posted.exit_code == 0, posted.output
    reply_record = json.loads(posted.output)
    assert "findings" not in reply_record
    after_done = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_done[-2:]] == ["reply", "resolve"]
    assert after_done[-1]["thread"] == first["id"]
    [thread] = [
        t for t in state_json(page_dir, "--all")["threads"] if t["id"] == first["id"]
    ]
    assert thread["resolved"] == "agent"
    retry = leaf(*done_cmd)
    assert retry.exit_code == 0, retry.output
    assert events_model.read_events(page_dir) == after_done

    # 2. `--no-reply --resolve` settles quietly and resolves the same thread, with
    # `--done` saying again that nothing more is owed.
    second = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Thanks!"},
    )
    second_ref = response_reference(page_dir, second)
    quiet = leaf("thread", "reply", second_ref, "--done", "--no-reply", "--resolve")
    assert quiet.exit_code == 0, quiet.output
    after_quiet = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_quiet[-2:]] == ["reply", "resolve"]
    assert after_quiet[-2]["no_reply"] is True
    assert after_quiet[-1]["thread"] == second["id"]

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
    proactive = leaf(
        "thread",
        "reply",
        page_dir,
        third["id"],
        "--resolve",
        "--text",
        "All clear.",
    )
    assert proactive.exit_code == 0, proactive.output
    after_proactive = events_model.read_events(page_dir)
    assert [e["kind"] for e in after_proactive[-2:]] == ["reply", "resolve"]
    assert after_proactive[-1]["thread"] == third["id"]

    # 4. Refusals: open work, bare `<ref>`, or asking widget leaves the log untouched.
    fourth = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which store?"},
    )
    fourth_ref = response_reference(page_dir, fourth)
    before_refusals = events_model.read_events(page_dir)
    for bad_args in (
        [fourth_ref, "--question", "--resolve", "--text", "A or B?"],
        [fourth_ref, "--task", "Investigate", "--resolve", "--text", "On it."],
        [fourth_ref, "--ephemeral", "--resolve", "--text", "Checking."],
        [fourth_ref, "--resolve", "--text", "Missing declaration."],
        [fourth_ref, "--done", "--resolve", "--text", f"Pick:\n\n{QUESTION}"],
    ):
        refused = leaf("thread", "reply", *bad_args)
        assert refused.exit_code != 0, bad_args
    assert events_model.read_events(page_dir) == before_refusals
