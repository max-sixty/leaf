"""What `page init` lets a re-vendor change under a logged page, and how it serializes
with previews, browser actions and worker reports."""

import json

import pytest
from interact_support import (
    FLOW_PAGE,
    PAGE,
    _tasks_version,
    append_carried_log_record,
    append_command,
    assert_revendor_serializes_writer,
    comment,
    element_declaration,
    fetch,
    leaf,
    page_packages,
    page_state,
    stamp_version,
)

from leaf.agents import thread as thread_model
from leaf.base import files as files_model
from leaf.log import event_log as events_model
from leaf.pages import vendoring as vendoring_model
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.pages.render_check import preview as render_check_model
from leaf.records import reports as reports_model
from leaf.records import revisioning as revisioning_model
from leaf.source import structure as structure_model
from leaf.source import vocabulary as vocabulary_model
from leaf.source.registry import storage as registry_storage
from leaf_dev.page_fixtures import package_selection_args
from model.interact_contract import _stateful_page_declaration, vocabulary


def test_init_allows_a_log_the_incoming_layer_no_longer_speaks(page_dir):
    """Retiring a verb leaves its original events intact in the append-only log."""
    # This models a page made under an older registry where lf-draft declared
    # `decide`: the tag and widget id survive, but the incoming verb does not.
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-draft id="d1"><pre>A decision.</pre></lf-draft>',
        )
    )
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "d1",
            "verb": "decide",
            "detail": {"decision": "approved"},
            "meaning": {
                "scope": "page",
                "unit": "d1",
                "depends": ["d1"],
                "answer": None,
            },
        },
    )
    # A selection that changes the layer, since an unchanged one returns before reading.
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    (overlay / "registry.json").write_text("{}")
    result = leaf(
        "page",
        "init",
        *package_selection_args((*page_packages(), "./.leaf")),
        page_dir,
    )
    assert result.exit_code == 0, result.output

    assert events_model.read_events(page_dir)


def test_init_revendors_over_a_record_the_running_contract_would_not_admit(
    page_dir,
):
    """A record shape is not a gap re-vendoring creates, unlike the dropped token and
    retired verb above: admission is the schema's only reader, and the logged event
    replays the same either way."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Codex",
            "mood": "uncertain",
            "revision": 1,
            "text": "Does this still mean anything?",
        },
    )

    result = leaf("page", "init", page_dir)

    assert result.exit_code == 0, result.output
    after = leaf("page", "state", page_dir, comment["id"])
    assert after.exit_code == 0, after.output
    assert "Does this still mean anything?" in after.output


def test_init_allows_a_destination_schema_that_rejects_recorded_values(page_dir):
    """Re-vendoring allows a new payload domain without rewriting old events."""
    declaration = _stateful_page_declaration(page_dir)
    authored = page_dir / "page" / "registry.json"
    authored.write_text(json.dumps({"lf-local": declaration}))
    source = PAGE.replace(
        "</section>", '<lf-local id="local-choice" value="a">Local</lf-local></section>'
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "local-choice",
            "verb": "first",
            "detail": {"value": "first"},
        },
    )
    declaration["attributes"]["properties"]["value"]["maxLength"] = 1
    authored.write_text(json.dumps({"lf-local": declaration}))

    result = leaf("page", "init", page_dir)

    assert result.exit_code == 0, result.output

    assert events_model.read_events(page_dir)


def test_init_allows_a_logged_report_the_incoming_layer_no_longer_speaks(page_dir):
    """An agent verb can be retired while its original reports stay in the log."""
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-test-tasks id="tree"><lf-test-task id="t1" status="active">'
            "<strong>Parse</strong></lf-test-task></lf-test-tasks></section>",
        )
    )
    stamp_version(page_dir)
    assert leaf("page", "report", page_dir, "t1", "status", "value=done").exit_code == 0

    registry = vocabulary(page_dir)
    task = registry["lf-test-task"]
    task.pop("verbs")
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    retired = {"lf-test-task": task}
    (overlay / "registry.json").write_text(json.dumps(retired))

    result = leaf(
        "page",
        "init",
        *package_selection_args((*page_packages(), "./.leaf")),
        page_dir,
    )

    assert result.exit_code == 0, result.output

    assert events_model.read_events(page_dir)


def test_init_allows_to_orphan_a_logged_visual_anchor(page_dir):
    """A provider can remove a visual target without deleting its original comment."""
    (page_dir / "index.html").write_text(FLOW_PAGE)
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "flow", "visual": "node:A"},
            "text": "keep this target",
        },
    )

    registry = vocabulary(page_dir)
    diagram = registry["lf-diagram"]
    diagram.pop("visual")
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    (overlay / "registry.json").write_text(json.dumps({"lf-diagram": diagram}))

    result = leaf(
        "page",
        "init",
        *package_selection_args((*page_packages(), "./.leaf")),
        page_dir,
    )

    assert result.exit_code == 0, result.output

    assert events_model.read_events(page_dir)


def test_a_preview_keeps_its_contract_while_revendoring_completes(page_dir):
    before = registry_storage.layer_metadata(page_dir)["generation"]
    snapshot = capture_page_snapshot(
        page_dir,
        structure_model.SourceDocument((page_dir / "index.html").read_text()),
        1,
        url="/",
    )
    with render_check_model.preview_server(page_dir, snapshot) as url:
        status, captured = fetch(url, token=None)
        assert status == 200
        vendoring_model.cmd_init(page_dir, page_packages()[:-1])
        assert registry_storage.layer_metadata(page_dir)["generation"] != before
        assert fetch(url, token=None) == (200, captured)
    assert snapshot.context.registry is not None
    assert snapshot.context.registry["$layer"]["generation"] == before


def test_revendoring_serializes_with_a_worker_report_entering_the_log(
    page_dir, monkeypatch
):
    _tasks_version(page_dir, "active")
    stamp_version(page_dir)
    registry = vocabulary(page_dir)
    task = registry["lf-test-task"]
    task.pop("verbs")
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    retired = {"lf-test-task": task}
    (overlay / "registry.json").write_text(json.dumps(retired))
    _, refusal = assert_revendor_serializes_writer(
        page_dir,
        monkeypatch,
        "report",
        lambda: reports_model.cmd_report(
            page_dir, "t-parser", "status", ("value=review",)
        ),
    )

    assert refusal is None
    # The re-vendor's revision went live after the report it waited for.
    assert [event["kind"] for event in events_model.read_events(page_dir)][-2:] == [
        "report",
        "activation",
    ]
    assert "verbs" not in vocabulary_model.load_registry(page_dir)["lf-test-task"]


@pytest.mark.parametrize("in_sample", [False, True])
def test_message_markup_uses_the_current_layer(page_dir, in_sample):
    """Current markup admission does not inventory old document vocabularies."""
    stamp_version(page_dir)
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    local = element_declaration("lf-local-thread")
    (overlay / "registry.json").write_text(json.dumps({"lf-local-thread": local}))
    vendoring_model.cmd_init(page_dir, selected=(*page_packages(), "./.leaf"))
    stamp_version(page_dir)
    markup = '<lf-local-thread id="local">Choose locally.</lf-local-thread>'
    if in_sample:
        markup = f'<template id="practice" data-sample>{markup}</template>'
    result = comment(page_dir, "--text", f"Try it:\n\n{markup}")
    assert result.exit_code == 0, result.output
    event = events_model.read_events(page_dir)[-1]
    assert markup in event["text"]


def test_revendoring_can_change_thread_widget_vocabulary(
    page_dir,
):
    """Re-vendoring can change a thread widget's current declaration."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "choose"},
    )
    markup = (
        '<lf-group id="thread-choice-decision" label="Which option?">\n<h3 id="thread-choice-decision-h">Which option?</h3>'
        '<lf-options id="thread-choice">'
        '<lf-option id="thread-a">A</lf-option>'
        "</lf-options></lf-group>"
    )
    thread_model.post_reply(
        page_dir,
        {"parent": "c1", "responds": "c1"},
        f"Pick one:\n\n{markup}",
    )

    for action, detail in (
        ("add", {"option": "mine", "text": "**My** answer"}),
        ("choose", {"value": ["mine"]}),
    ):
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "thread-choice",
                "verb": action,
                "detail": detail,
                "answered": action == "choose",
            },
        )

    registry = vocabulary(page_dir)
    options = registry["lf-options"]
    add = options["verbs"]["add"]
    add["creates"]["words"] = "label"
    properties = add["detail"]["properties"]
    properties["label"] = properties.pop("text")
    add["detail"]["required"] = ["option", "label"]
    options["verbs"]["decide"] = {
        "decides": True,
        "detail": {
            "properties": {"outcome": {"enum": ["keep"]}},
            "required": ["outcome"],
        },
        "unit": "widget",
    }
    option = registry["lf-option"]
    option["retired-when"] = "keep"
    overlay = page_dir.parent / ".leaf"
    overlay.mkdir(parents=True)
    (overlay / "registry.json").write_text(
        json.dumps({"lf-options": options, "lf-option": option})
    )

    result = leaf(
        "page",
        "init",
        *package_selection_args((*page_packages(), "./.leaf")),
        page_dir,
    )

    assert result.exit_code == 0, result.output

    browser = page_state(page_dir)["browser"]
    choice = {"form": "choice", "chosen": ["My answer"]}
    [view] = browser["views"].values()
    assert view["undo"][0]["action"] == choice
    assert [r["action"] for r in browser["history"] if r["kind"] == "action"] == [
        choice,
        {"form": "add", "words": "My answer"},
    ]


def test_revendoring_checks_the_effective_page_owned_vocabulary(page_dir):
    """An unchanged page declaration remains part of the candidate after re-vendoring."""
    authored = page_dir / "page" / "registry.json"
    declaration = _stateful_page_declaration(page_dir)
    authored.write_text(json.dumps({"lf-local": declaration}))
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-local id="local-choice" value="author">Local</lf-local></section>',
        )
    )
    stamp_version(page_dir)
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "local-choice",
            "verb": "first",
            "detail": {"value": "user"},
        },
    )

    revendored = leaf("page", "init", page_dir)

    assert revendored.exit_code == 0, revendored.output
