"""HTTP event and service-address tests."""

import asyncio
import base64
import builtins
import errno
import gzip
import html
import http.client
import http.cookiejar
import http.cookies
import io
import json
import os
import re
import resource
import shutil
import socket
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import wait as wait_futures
from contextlib import contextmanager, nullcontext
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import anyio
import pytest
import tinycss2
from click.testing import CliRunner
from interact_support import (
    COMPOSITE_TIMEOUT,
    FLOW_PAGE,
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    TOKEN,
    acknowledged_through,
    activity_reading,
    append_carried_log_record,
    append_command,
    append_event,
    break_state,
    claim_page,
    declare,
    declare_data_input,
    declare_on_page,
    declare_work,
    entered_wait,
    fetch,
    fixture_service,
    fresh_process,
    leaf,
    live_versions,
    neighbour_page,
    news,
    news_stream,
    page_packages,
    page_publisher,
    read_page_data,
    read_record,
    record_claim,
    refused_on,
    response_reference,
    retire_test_services,
    revision_root,
    run_leaf,
    running_http_server,
    served_state_error,
    serving,
    stamp_version,
    state_json,
    stored_file,
    wait_for,
    working,
    write_record,
)
from model_folds import served_page_listing
from starlette.responses import FileResponse

from leaf.agents import page_listings as listings_model
from leaf.agents import presence as presence_model
from leaf.agents import thread_titles as thread_titles_model
from leaf.agents.inference import claude_code as claude_code_inference
from leaf.base import event_reader as event_reader_model
from leaf.base import files as files_model
from leaf.base import leases as leases_model
from leaf.base import machine as machine_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.detached import StillStarting
from leaf.base.refusals import Refused
from leaf.commands import cli as cli_model
from leaf.log import event_log as event_model
from leaf.log import events as event_folds_model
from leaf.log import observation_log as observation_model
from leaf.log import projection as projection_model
from leaf.pages import hosting as hosting_model
from leaf.pages import page_snapshot as page_snapshot_model
from leaf.pages import vendoring as vendoring_model
from leaf.pages.render_check.command import browser_check
from leaf.records import activity as activity_model
from leaf.records import document_reading as document_reading_model
from leaf.records import page_data as page_data_model
from leaf.records import revisioning as revisioning_model
from leaf.records import stamping as stamping_model
from leaf.records import transaction as transaction_model
from leaf.records import work_state as work_model
from leaf.serving import http as http_model
from leaf.serving import http_assets as http_assets_model
from leaf.serving import http_routes as http_routes_model
from leaf.serving import http_security as http_security_model
from leaf.serving import media as media_model
from leaf.serving import news as news_model
from leaf.serving import page_listing_publisher as publisher_model
from leaf.serving import samples as samples_model
from leaf.serving.served_state import browser as served_browser
from leaf.serving.served_state import context as served_context
from leaf.serving.served_state import document as served_document
from leaf.serving.served_state import page as served_page
from leaf.serving.served_state import service as served_service
from leaf.source import data_contracts as data_contracts_model
from leaf.source import page_inputs
from leaf.source import reading as reading_model
from leaf.source import revision_artifact as artifact_model
from leaf.source import structure as structure_model
from leaf.source import vocabulary as vocabulary_model
from leaf.source.runtime_selection import executing, execution_identity, serving_runtime
from leaf_dev.example_data import patch_manifest
from leaf_dev.page_fixtures import example_media


def browser_observation(kind, sequence=1, **fields):
    """A browser observation whose wall clock is deliberately ahead of the host."""
    return {
        "type": kind,
        "observed_at": "2099-01-01T00:00:00.000Z",
        "sequence": sequence,
        "monotonic_ms": sequence * 10,
        "visibility": "visible",
        **fields,
    }


def test_interaction_trace_records_browser_entries_and_every_request_outcome(
    server, page_dir
):
    tab = "1" * 32
    payload = {
        "tab": tab,
        "entries": [
            browser_observation(
                "click", target="#approve", source="forged", ts="forged"
            ),
            browser_observation("input", 2, value="draft"),
        ],
    }
    assert fetch(f"{server}/api/interaction", data=json.dumps(payload).encode()) == (
        204,
        b"",
    )
    assert (
        fetch(
            f"{server}/api/interaction",
            data=json.dumps({"tab": tab, "entries": []}).encode(),
        )[0]
        == 400
    )
    for invalid in (
        {"type": ""},
        {"observed_at": "2026-10-14T12:00:00.000"},
        {"sequence": True},
        {"monotonic_ms": -1},
        {"visibility": "unknown"},
    ):
        entry = browser_observation("keydown", **invalid)
        assert (
            fetch(
                f"{server}/api/interaction",
                data=json.dumps({"tab": tab, "entries": [entry]}).encode(),
            )[0]
            == 400
        )
    missing_time = browser_observation("click")
    del missing_time["observed_at"]
    assert (
        fetch(
            f"{server}/api/interaction",
            data=json.dumps({"tab": tab, "entries": [missing_time]}).encode(),
        )[0]
        == 400
    )
    # A clock past a double's range, which the browser and the Worker read as infinity.
    overflowing = json.dumps(
        {"tab": tab, "entries": [browser_observation("x")]}
    ).replace('"monotonic_ms": 10', '"monotonic_ms": 1e400')
    assert "1e400" in overflowing
    assert fetch(f"{server}/api/interaction", data=overflowing.encode())[0] == 400
    assert (
        fetch(
            f"{server}/api/interaction", data=json.dumps(payload).encode(), token=None
        )[0]
        == 401
    )
    from model.test_reader import snapshot as reader_snapshot

    assert news(server, pages=True)["pages"]
    assert (
        fetch(
            f"{server}/api/reader",
            data=json.dumps(reader_snapshot()).encode(),
        )[0]
        == 204
    )
    assert fetch(f"{server}/missing")[0] == 404

    rows = [
        json.loads(line)
        for line in (page_dir / observation_model.OBSERVATIONS_FILE)
        .read_text()
        .splitlines()
    ]
    client = [row for row in rows if row["source"] == "client"]
    assert len(client) == 2
    assert [(row["tab"], row["type"]) for row in client] == [
        (tab, "click"),
        (tab, "input"),
    ]
    assert client[0]["source"] == "client"
    assert all(row["observed_at"] == "2099-01-01T00:00:00.000Z" for row in client)
    assert all(datetime.fromisoformat(row["ts"]).year != 2099 for row in client)
    assert all("received" not in row for row in client)
    server_rows = [row for row in rows if row["source"] == "server"]
    server_triples = {
        (row["method"], row["path"], row["status"]) for row in server_rows
    }
    assert server_triples >= {
        ("POST", "/api/interaction", 400),
        ("POST", "/api/interaction", 401),
        ("GET", "/missing", 404),
    }
    assert ("POST", "/api/interaction", 204) not in server_triples
    assert ("POST", "/api/reader", 204) not in server_triples
    assert ("GET", "/api/news", 200) not in server_triples
    assert all("?" not in row["path"] and row["durationMs"] >= 0 for row in server_rows)
    assert fetch(f"{server}/observations.jsonl")[0] == 404


def test_the_full_trace_setting_applies_from_a_running_servers_next_batch(
    server, page_dir
):
    """Settings that can't be read keep no more of a batch than unset ones."""
    config = machine_model.settings_path()
    config.parent.mkdir(parents=True)
    trace = page_dir / observation_model.OBSERVATIONS_FILE
    held = []
    for sequence, stated in enumerate(
        ("", "full_trace = true", "full_trace = [", 'full_trace = "yes"'), 1
    ):
        config.write_text(stated)
        entry = browser_observation("input", sequence, value="draft", checked=True)
        batch = json.dumps({"tab": "1" * 32, "entries": [entry]}).encode()
        assert fetch(f"{server}/api/interaction", data=batch) == (204, b"")
        row = json.loads(trace.read_text().splitlines()[-1])
        assert (row["sequence"], row["checked"]) == (sequence, True)
        held.append(row.get("value"))
    assert held == [None, "draft", None, None]


def test_a_tab_following_the_other_pages_hears_the_next_listing(page_dir, monkeypatch):
    """A stream following the other pages says the next list once another page's
    listing is written, and ends once the server begins to stop, so a tab holding it
    never holds a stop open."""
    # Its looks outlast the test's wait for the list, so only the listing's write can
    # bring it.
    monkeypatch.setattr(news_model, "PRESENCE_CACHE_S", 2 * STATED_TIMEOUT)
    temporary = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    try:
        with news_stream(temporary.origin, pages=True) as events:
            listed = dict([next(events), next(events)])["pages"]
            assert listed["pages"] == []
            neighbour_page(cleanup_model.state_home() / "pages" / "arrived", "Arrived")
            name, arrived = next(events)
            assert name == "pages"
            assert [row["title"] for row in arrived["pages"]] == ["Arrived"]
            assert arrived["reading"] != listed["reading"]

            temporary.close()
            assert next(events, None) is None
    finally:
        temporary.close()


def test_diagnostic_write_failure_does_not_change_the_http_answer(
    page_dir, monkeypatch
):
    def failed_append(*_args):
        raise OSError("diagnostic disk unavailable")

    monkeypatch.setattr(http_model, "append_observations", failed_append)
    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as preview:
        status, body = fetch(f"{preview.origin}/api/state")
    assert status == 200
    assert "events" in json.loads(body)


def test_interaction_trace_is_writable_from_a_read_only_page_preview(page_dir):
    stamp_version(page_dir)
    active = served_context.active_descriptor(
        page_dir, event_model.read_events(page_dir)
    )
    assert active is not None
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, active["revision"]).document,
        active["revision"],
        url=active["url"],
    )
    before = event_model.read_events(page_dir)
    with hosting_model.TemporaryPageServer(
        page_dir, token=TOKEN, page_options={"page_snapshot": snapshot}
    ) as preview:
        status, body = fetch(
            f"{preview.origin}/api/interaction",
            data=json.dumps(
                {"tab": "2" * 32, "entries": [browser_observation("click")]}
            ).encode(),
        )
        assert (status, body) == (204, b"")
        assert fetch(f"{preview.origin}/api/event", data=b"{}")[0] == 403
    assert event_model.read_events(page_dir) == before
    assert any(
        row["source"] == "client" and row["tab"] == "2" * 32
        for row in map(
            json.loads,
            (page_dir / observation_model.OBSERVATIONS_FILE).read_text().splitlines(),
        )
    )


def test_interaction_trace_does_not_change_page_readings(page_dir):
    reading = page_inputs.page_reading(page_dir)
    sources = page_inputs.source_readings(page_dir)

    for sequence in range(1, 3):
        observation_model.append_observations(
            page_dir,
            observation_model.client_records(
                "tab-1", "/", [browser_observation("click", sequence)]
            ),
        )
        assert page_inputs.page_reading(page_dir) == reading
        assert page_inputs.source_readings(page_dir) == sources

    (page_dir / "index.html").write_text(PAGE + "\n<!-- revised -->")
    assert page_inputs.page_reading(page_dir) != reading
    assert page_inputs.source_readings(page_dir)[0] != sources[0]


@pytest.mark.parametrize(
    "name", [*schema_model.SESSION_FILES, schema_model.DRAFTS_FILE]
)
def test_a_session_write_does_not_revalidate_the_source(page_dir, monkeypatch, name):
    """Declaring status or taking a wait writes a session file, and a tab saving a
    draft writes the drafts, and the next state read holds the activation it had rather
    than validating the whole page again: on a large page that re-validation was most
    of the time a status took to reach the panel, and a draft is saved as it is typed."""
    assert revisioning_model.activate_source(page_dir).error is None

    def revalidated(*_args, **_kwargs):
        raise AssertionError(f"writing {name} re-validated the source")

    monkeypatch.setattr(revisioning_model, "check_source", revalidated)
    stored_file(page_dir / name).write_text("{}")
    assert revisioning_model.activate_source(page_dir).error is None


def test_a_staged_write_does_not_move_the_page_reading(page_dir):
    """An atomic write stages its bytes beside the target before the rename, and a
    look between the two sees a file the page never has. The page's reading looks
    past it, so the write moves it once, at the rename."""
    reading = page_inputs.page_reading(page_dir)

    (page_dir / ".leaf-01234567.tmp").write_text("{}")

    assert page_inputs.page_reading(page_dir) == reading


def test_a_served_page_keeps_browser_state_under_its_directory(server, page_dir):
    """Web storage is the origin's, and a local server's port passes to another page's
    server once it stops. The document names its page by its directory, so the drafts
    typed on one page never stand among the next page's at the same address."""
    _, document = fetch(f"{server}/")
    root = structure_model.SourceDocument(document.decode()).tree.find("html")
    assert root is not None
    assert (
        root.attrs["data-lf-page-scope"] == cleanup_model.page_key(page_dir)[:16] + "/"
    )


def carried_answer(document: bytes) -> dict | None:
    """The body of the state answer `document` carries for the page's first draw, in the
    element leaf.page's Worker finds by these bytes (`deliverDocumentAnswer`,
    `worker/src/storage.ts`)."""
    carried = re.search(
        rb'<script type="application/json" data-lf-first-answer data-lf-runtime>'
        rb'(.*?)</script>.*<template id="lf-source">',
        document,
        re.S,
    )
    return carried and json.loads(carried[1])["body"]


def test_a_document_and_the_answer_it_carries_show_one_revision_as_the_source_moves(
    server, page_dir, monkeypatch
):
    """An agent saves the page again just as each read of it ends. The document at the
    page's root and the state answer it carries still name one revision, so the page
    doesn't draw one and then the other."""
    activated = served_service.activated_page
    saves = iter(range(2, 99))

    @contextmanager
    def save_again(directory):
        with activated(directory) as answer:
            yield answer
        words = PAGE.replace("</main>", f"<p>Save {next(saves)}</p></main>")
        (page_dir / "index.html").write_text(words)

    monkeypatch.setattr(served_service, "activated_page", save_again)
    fetch(f"{server}/")
    status, document = fetch(f"{server}/")
    assert status == 200
    answer = carried_answer(document)
    assert answer is not None
    active = answer["active"]["url"]
    said = re.compile(rb"<p>Save \d+</p>")
    assert said.findall(document) == said.findall(fetch(server + active)[1]) != []


@pytest.mark.parametrize("path", ["", "versions/v1.html"])
def test_a_page_whose_state_cant_be_read_serves_its_document_with_the_fault(
    server, page_dir, monkeypatch, path
):
    """A fault in the page's reading is the answer its document carries, as the state
    route gives it, so the authored page opens and says it."""
    stamp_version(page_dir)
    break_state(monkeypatch)
    status, document = fetch(f"{server}/{path}")
    assert status == 200
    assert b"The cutoff lives in" in document
    failed, raw = fetch(f"{server}/api/state")
    assert failed == 500
    assert carried_answer(document) == json.loads(raw)
    assert "error" in json.loads(raw)


def test_a_document_fetched_for_its_markup_carries_no_state_answer(server, page_dir):
    """A page that compares versions or follows a revision fetches the document for its
    markup, naming itself as its requests do, and the server reads no state for it."""
    _, raw = fetch(f"{server}/api/state")
    url = json.loads(raw)["active"]["url"]
    assert carried_answer(fetch(server + url)[1]) is not None
    named = {"Leaf-Page": cleanup_model.page_key(page_dir)[:16] + "/"}
    status, document = fetch(server + url, headers=named)
    assert status == 200
    assert carried_answer(document) is None


def sample_log(child):
    """What a sample's log holds beside the event that put its one revision live."""
    status, raw = fetch(child.rstrip("/") + "/api/events")
    assert status == 200, raw
    return [event for event in json.loads(raw) if event["kind"] != "activation"]


@pytest.mark.parametrize("generated", [False, True])
def test_samples_use_captured_resources_and_independent_event_logs(
    server, page_dir, monkeypatch, generated
):
    template = '<template id="practice" data-sample><h1>Practice</h1><p id="child-copy">Child text.</p><img src="/page/pixel.png" alt="A pixel"><script type="module" src="/page/sample.js"></script></template>'
    (page_dir / "page").mkdir(exist_ok=True)
    module = b'document.getElementById("child-copy").dataset.module = "captured";'
    (page_dir / "page/sample.js").write_bytes(module)
    pixel = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
    )
    (page_dir / "page/pixel.png").write_bytes(pixel)
    (page_dir / "index.html").write_text(PAGE.replace("</main>", template + "</main>"))
    stamp_version(page_dir)
    layer_theme = (
        executing(artifact_model.read_artifact(page_dir, 1))
        .resources["/theme.css"]
        .data
    )
    (page_dir / "page/sample.js").write_text('throw Error("mutable code");')
    status, raw = fetch(
        f"{server}/api/samples",
        data=json.dumps(
            {
                "source": '<!doctype html><html lang="en"><head><title>Generated practice</title></head>'
                '<body><main><h1>Practice</h1><p id="child-copy">Child text.</p>'
                '<script type="module" src="/page/sample.js"></script></main></body></html>'
            }
            if generated
            else {"template": "practice"}
        ).encode(),
        headers={"Leaf-View-Revision": "1"},
    )
    assert status == 200, raw
    allocated = json.loads(raw)
    child = server + allocated["url"].rstrip("/")
    status, document = fetch(child + "/")
    assert status == 200, document
    assert b"Child text." in document
    assert b"data-lf-share-url" not in document
    served = structure_model.SourceDocument(document.decode()).tree
    assert f'data-lf-page-root="{child.removeprefix(server)}"'.encode() in document
    # The whole document is inert, Leaf's chrome included, until the sample presents.
    find_result = served.find("html")
    assert find_result is not None
    assert "inert" in find_result.attrs
    find_result_2 = served.find("script", attrs={"data-lf-entry": True})
    assert find_result_2 is not None
    entry = find_result_2.attrs["data-lf-entry"]
    assert isinstance(entry, str)
    child_assets = entry.removesuffix("leaf.js")
    assert child_assets.startswith(child.removeprefix(server) + "/revisions/")
    assert fetch(server + child_assets + "page/sample.js", token=None) == (200, module)
    assert fetch(server + child_assets + "theme.css", token=None) == (
        200,
        layer_theme,
    )
    trace = page_dir / observation_model.OBSERVATIONS_FILE
    before_housekeeping = trace.read_bytes()
    assert news(child, token=None)["news"]
    assert fetch(server + child_assets + "theme.css", token=None)[0] == 200
    assert trace.read_bytes() == before_housekeeping
    status, raw = fetch(child + "/api/state")
    assert status == 200, raw
    assert sample_log(child) == []
    assert fetch(
        child + "/api/interaction",
        data=json.dumps(
            {"tab": "c" * 32, "entries": [browser_observation("click")]}
        ).encode(),
    ) == (204, b"")
    # The parent's log as the child's comment finds it: recording the interaction in the
    # parent's trace took its changed module live as its second revision, which the
    # parent's own log records.
    parent_before = event_model.read_events(page_dir)
    status, answer = fetch(
        child + "/api/event",
        data=json.dumps(
            {
                "kind": "comment",
                "revision": 1,
                "text": "A child comment",
                "anchor": {"element": "child-copy"},
                "attempt": "child-sample-comment",
            }
        ).encode(),
    )
    assert status == 200, answer
    assert len(sample_log(child)) == 1
    assert event_model.read_events(page_dir) == parent_before
    if generated:
        # Invalid new output cannot replace an already working child, and receives
        # the ordinary authored-source validation result.
        status, answer = fetch(
            f"{server}/api/samples",
            headers={"Leaf-View-Revision": "1"},
            data=json.dumps(
                {"source": '<main><lf-unknown id="bad"></lf-unknown></main>'}
            ).encode(),
        )
        assert status == 400, answer
        assert "invalid sample" in json.loads(answer)["error"]
        assert fetch(child + "/api/state")[0] == 200

    status, answer = fetch(
        child + "/api/event",
        data=b'{"kind":"unknown","attempt":"refused"}',
    )
    assert status == 400, answer
    serve_file = FileResponse.__call__

    async def release_before_file_read(response, *args):
        if Path(response.path).suffix == ".png":
            released = await anyio.to_thread.run_sync(
                lambda: fetch(child + "/api/release", data=b"{}")
            )
            assert released[0] == 200
        await serve_file(response, *args)

    monkeypatch.setattr(FileResponse, "__call__", release_before_file_read)
    assert fetch(server + child_assets + "page/pixel.png", token=None) == (200, pixel)
    assert fetch(child + "/api/state")[0] == 404
    assert any(
        row["source"] == "client"
        and row["tab"] == "c" * 32
        and row["page"] == allocated["page"]
        for row in map(
            json.loads,
            (page_dir / observation_model.OBSERVATIONS_FILE).read_text().splitlines(),
        )
    )


def test_sample_allocations_share_no_parent_lock_and_keep_one_log_reading(
    server, page_dir, monkeypatch
):
    template = '<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Practice</h1></template>'
    (page_dir / "index.html").write_text(PAGE.replace("</main>", template + "</main>"))
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "aabb0011",
            "author": "user",
            "revision": 1,
            "text": "Before allocation",
        },
    )
    stamp_version(page_dir)
    allocating = threading.Barrier(3)
    release = threading.Event()
    original = samples_model.Samples.create

    def held_allocation(self, *args, **kwargs):
        allocating.wait(timeout=STATED_TIMEOUT)
        assert release.wait(STATED_TIMEOUT)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(samples_model.Samples, "create", held_allocation)
    with ThreadPoolExecutor(max_workers=2) as executor:
        allocations = [
            executor.submit(
                fetch, server + "/api/samples", data=b'{"template":"practice"}'
            )
            for _ in range(2)
        ]
        try:
            # Both allocations reach the expensive stage while neither holds the
            # parent's lease. A parent update can commit before they finish.
            allocating.wait(timeout=STATED_TIMEOUT)
            with transaction_model.PageTransaction(page_dir) as page:
                page._append_records(
                    [
                        {
                            "id": "aabb0012",
                            "ts": "2026-12-21T00:00:00Z",
                            "kind": "reply",
                            "author": "user",
                            "revision": 1,
                            "parent": "aabb0011",
                            "text": "After capture",
                        }
                    ]
                )
        finally:
            release.set()
        children = []
        for allocation in allocations:
            status, raw = allocation.result(timeout=STATED_TIMEOUT)
            assert status == 200, raw
            children.append(server + json.loads(raw)["url"])
    assert children[0] != children[1]
    for child in children:
        assert [event["text"] for event in sample_log(child)] == ["Before allocation"]


def test_a_sample_opens_beneath_a_proxy_s_prefix(server, page_dir):
    template = '<template id="practice" data-sample><h1>Practice</h1></template>'
    (page_dir / "index.html").write_text(PAGE.replace("</main>", template + "</main>"))
    stamp_version(page_dir)
    proxied = {"X-Forwarded-Prefix": "/triage"}
    status, raw = fetch(
        f"{server}/api/samples", data=b'{"template":"practice"}', headers=proxied
    )
    assert status == 200, raw
    child = json.loads(raw)["url"]
    assert child.startswith("/triage/")
    status, body = fetch(
        server + child.removeprefix("/triage"),
        headers=proxied | {"Accept": "text/html"},
    )
    assert status == 200
    assert "Practice" in body.decode()


def test_samples_seed_only_the_declared_threads_and_reset_by_recreation(
    server, page_dir
):
    template = '<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Practice</h1><p id="plan">The cutoff lives in the plan.</p><p><lf-suggestion id="revision" resolves="aabb0011"><lf-old>Friday</lf-old><lf-new>Monday</lf-new></lf-suggestion></p></template>'
    unseeded = '<template id="unseeded" data-sample data-sample-threads="aabb0011"><h1>Unseeded</h1><p id="note">Nothing here names the thread.</p></template>'
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", template + unseeded + "</main>")
    )
    stamp_version(page_dir)
    # The declaration selects from the current log rather than requiring it, so a
    # page whose log holds none of it yet — a first version, or a copy made from the
    # source alone — still opens its samples, one naming a thread it does not have
    # among them, which the ordinary child-document check advises on.
    for template in (b"unseeded", b"practice"):
        status, raw = fetch(
            f"{server}/api/samples", data=b'{"template":"' + template + b'"}'
        )
        assert status == 200, raw
        assert sample_log(server + json.loads(raw)["url"]) == []
    for identity, text in (
        ("aabb0011", "Selected thread"),
        ("aabb0022", "Outside thread"),
    ):
        append_carried_log_record(
            page_dir,
            {
                "kind": "comment",
                "author": "agent",
                "agent": "Example",
                "revision": 1,
                "anchor": {"element": "plan"},
                "text": text,
                "id": identity,
            },
        )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "aabb0011",
            "revision": 1,
            "text": 'Seeded reply\n\n<lf-code id="seed-code">\n<pre><code class="language-python">print("seed")</code></pre></lf-code>',
        },
    )
    before = event_model.read_events(page_dir)
    children = []
    for _ in range(2):
        status, raw = fetch(f"{server}/api/samples", data=b'{"template":"practice"}')
        assert status == 200, raw
        child = server + json.loads(raw)["url"].rstrip("/")
        children.append(child)
        assert [event["text"] for event in sample_log(child)] == [
            "Selected thread",
            'Seeded reply\n\n<lf-code id="seed-code">\n<pre><code class="language-python">print("seed")</code></pre></lf-code>',
        ]
    assert children[0] != children[1]
    assert event_model.read_events(page_dir) == before
    status, raw = fetch(f"{server}/api/samples", data=b'{"template":"missing"}')
    assert status == 400 and "unknown sample template" in json.loads(raw)["error"]
    assert fetch(children[0] + "/api/state", token=None)[0] == 200


def test_a_message_sample_starts_from_its_message_html(server, page_dir):
    """A template in a message's markup allocates like a page's, addressed by
    its message: a fixture script in that markup seeds one child, and a selection of
    the page's threads seeds another."""
    stamp_version(page_dir)
    for identity, text in (("aabb0011", "Asking thread"), ("aabb0022", "Other thread")):
        append_carried_log_record(
            page_dir,
            {
                "kind": "comment",
                "id": identity,
                "author": "user",
                "revision": 1,
                "text": text,
            },
        )
    history = json.dumps([{"kind": "comment", "text": "Fixture question"}])
    markup = (
        f'<script id="reply-fixture" type="application/json">{history}</script>'
        '<lf-sample id="fixture-sample"><template id="fixture-practice" data-sample'
        ' data-sample-events="reply-fixture"><h1>From the fixture</h1></template>'
        '</lf-sample><lf-sample id="thread-sample"><template id="thread-practice"'
        ' data-sample data-sample-threads="aabb0022"><h1>From the thread</h1>'
        "</template></lf-sample>"
    )
    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "aabb0011"),
            "--text",
            f"Try it:\n\n{markup}",
        ],
    )
    assert replied.exit_code == 0, replied.output
    message = event_model.read_events(page_dir)[-1]["id"]

    def allocate(body):
        status, raw = fetch(f"{server}/api/samples", data=json.dumps(body).encode())
        return status, json.loads(raw)

    for template, heading, texts in (
        ("fixture-practice", b"From the fixture", ["Fixture question"]),
        ("thread-practice", b"From the thread", ["Other thread"]),
    ):
        status, body = allocate({"template": template, "message": message})
        assert status == 200, body
        child = server + body["url"]
        assert heading in fetch(child)[1]
        assert [event["text"] for event in sample_log(child)] == texts
    status, body = allocate({"template": "fixture-practice"})
    assert status == 400 and "unknown sample template" in body["error"]
    status, body = allocate({"template": "fixture-practice", "message": "aabb0011"})
    assert status == 400 and "holds HTML" in body["error"]


def test_sample_template_lookup_stays_within_the_requesting_page(server, page_dir):
    templates = """<template id="outer" data-sample><h1>Outer page</h1>
      <template id="practice" data-sample><h1>Nested practice</h1></template>
      <template id="nested-only" data-sample><h1>Nested only</h1></template>
    </template>
    <template id="practice" data-sample><h1>Parent practice</h1></template>"""
    (page_dir / "index.html").write_text(PAGE.replace("</main>", templates + "</main>"))
    stamp_version(page_dir)

    def create(parent, template):
        status, body = fetch(
            parent + "/api/samples", data=json.dumps({"template": template}).encode()
        )
        assert status == 200, body
        return server + json.loads(body)["url"].rstrip("/")

    child = create(server, "practice")
    assert b"Parent practice" in fetch(child + "/")[1]
    outer = create(server, "outer")
    nested = create(outer, "practice")
    nested_document = fetch(nested + "/")[1]
    assert b"Nested practice" in nested_document
    match_2 = re.search(rb'data-lf-entry="([^"]+)"', nested_document)
    assert match_2 is not None
    entry = match_2[1].decode()
    assert entry.startswith(nested.removeprefix(server) + "/revisions/")
    assert fetch(server + entry, token=None)[0] == 200
    assert fetch(server + "/api/samples", data=b'{"template":"nested-only"}')[0] == 400
    assert fetch(outer + "/api/release", data=b"{}")[0] == 200
    assert fetch(nested + "/")[0] == 404


@pytest.mark.parametrize("explicit_revision", [False, True])
def test_frozen_preview_samples_use_snapshot_inputs_without_parent_writes(
    page_dir, explicit_revision
):
    declare_data_input(page_dir, "builds", {"type": "array"})
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "aabb0011",
            "author": "user",
            "revision": 1,
            "text": "Frozen seed",
        },
    )
    page_data_model.cmd_data_set(page_dir, "builds", ["checked"])
    template = '<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Frozen child</h1></template>'
    document = structure_model.SourceDocument(
        PAGE.replace("</main>", template + "</main>")
    )
    # The checked candidate is r2, absent from the mutable page's revision files.
    snapshot = page_snapshot_model.capture_page_snapshot(page_dir, document, 2, url="/")
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": "aabb0011",
            "text": "Later reply",
        },
    )
    page_data_model.cmd_data_set(page_dir, "builds", ["later"])
    parent_events = event_model.read_events(page_dir)
    with hosting_model.TemporaryPageServer(
        page_dir, token=TOKEN, page_options={"page_snapshot": snapshot}
    ) as preview:
        status, raw = fetch(
            preview.origin + "/api/samples",
            data=b'{"template":"practice"}',
            headers={"Leaf-View-Revision": "2"} if explicit_revision else {},
        )
        assert status == 200, raw
        child = preview.origin + json.loads(raw)["url"]
        body = fetch(child)[1]
        assert b"Frozen child" in body
        tree = structure_model.SourceDocument(body.decode()).tree
        find_result_3 = tree.find("script", attrs={"data-lf-entry": True})
        assert find_result_3 is not None
        entry = find_result_3.attrs["data-lf-entry"]
        assert isinstance(entry, str)
        assets = entry.removesuffix("leaf.js")
        assert assets.startswith(child.removeprefix(preview.origin) + "revisions/")
        assert fetch(preview.origin + assets + "leaf.js", token=None)[0] == 200
        state = json.loads(fetch(child + "api/state")[1])
        # The child reads the data the checked preview holds, as the preview does.
        assert (
            state["data"]["sources"]["builds"]
            == snapshot.context.stored_data()["sources"]["builds"]
        )
        assert state["data"]["sources"]["builds"]["value"] == ["checked"]
        assert [event["text"] for event in sample_log(child)] == ["Frozen seed"]
        for path in ("/api/event", "/api/media"):
            assert fetch(preview.origin + path, data=b"{}")[0] == 403
        assert (
            fetch(
                child + "api/event",
                data=b'{"kind":"comment","revision":1,"text":"Child only"}',
            )[0]
            == 200
        )
    assert event_model.read_events(page_dir) == parent_events
    assert read_page_data(page_dir)["sources"]["builds"]["value"] == ["later"]
    assert files_model.list_revisions(page_dir) == [1]


def test_a_tab_opened_before_a_package_changed_sends_what_the_new_one_takes(page_dir):
    """A package replaced under a running server leaves the page's open tabs on the
    older layer. The log takes such a tab's comment, once however often the tab sends
    it, and refuses an action whose verb the package no longer declares, for that
    reason. Every answer names the server's own layer and runtime, which has the tab
    reload."""
    package = page_dir.parent / "ui"
    selection = (*page_packages(), "./ui")
    run_leaf("package", "init", package, "--widget", "lf-signal")
    vendoring_model.cmd_init(page_dir, selection)
    signal = '<lf-signal id="signal"></lf-signal></main>'
    (page_dir / "index.html").write_text(PAGE.replace("</main>", signal))
    opened = revisioning_model.activate_source(page_dir)
    assert opened.error is None and opened.revision is not None
    older = vocabulary_model.page_layer(page_dir, opened.revision)["identity"]

    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as server:
        registry = package / "registry.json"
        registry.write_text(registry.read_text().replace('"choose"', '"pick"'))
        vendoring_model.cmd_init(page_dir, selection)
        newer = vocabulary_model.page_layer(page_dir, opened.revision)["identity"]
        assert newer != older

        def send(event):
            """The status and body of the server's answer to `event`, sent as the tab
            sends it."""
            request = urllib.request.Request(
                f"{server.origin}/api/event?t={TOKEN}",
                data=json.dumps({"revision": opened.revision, **event}).encode(),
                headers={
                    "Content-Type": "application/json",
                    "Leaf-View-Revision": str(opened.revision),
                },
            )
            try:
                response = urllib.request.urlopen(request)
            except urllib.error.HTTPError as refused:
                response = refused
            with response:
                assert response.headers["Leaf-Layer"] == newer
                assert response.headers["Leaf-Runtime"] == serving_runtime().identity
                return response.status, json.loads(response.read())

        comment = {"kind": "comment", "text": "Hi", "attempt": "older-tab-comment-1"}
        status, answer = send(comment)
        assert status == 200, answer
        logged = event_model.read_events(page_dir)
        assert logged[-1]["text"] == "Hi"
        assert answer["event"]["id"] == logged[-1]["id"]
        assert send(comment)[1]["event"]["id"] == logged[-1]["id"]

        press = {"kind": "action", "widget": "signal", "detail": {"value": "yes"}}
        status, answer = send(
            press | {"verb": "choose", "attempt": "older-tab-press-1"}
        )
        assert (status, answer["final"]) == (400, True)
        assert refused_on(answer).code == "undeclared-verb"
        assert event_model.read_events(page_dir) == logged


def test_a_tab_of_another_page_reads_and_writes_nothing(server, page_dir):
    """A page's document names it, and the tab's requests bring the name back, so a
    server whose port another page's server held before refuses that page's open tabs:
    neither a comment nor a draft typed there lands on this page."""
    stamp_version(page_dir)
    before = event_model.read_events(page_dir)
    comment = json.dumps({"kind": "comment", "revision": 1, "text": "Hi"}).encode()
    for path, posted in (
        ("/api/event", comment),
        ("/api/draft", b"{}"),
        ("/api/state", None),
        ("/api/news", None),
    ):
        status, body = fetch(
            f"{server}{path}", data=posted, headers={"Leaf-Page": "another-page"}
        )
        assert status == 409, (path, body)
        assert json.loads(body) == {"error": schema_model.ANOTHER_PAGE}
    assert event_model.read_events(page_dir) == before

    _, document = fetch(f"{server}/")
    (named,) = re.findall(rb'data-lf-page-scope="([^"]+)"', document)
    own = {"Leaf-Page": named.decode()}
    assert fetch(f"{server}/api/state", headers=own)[0] == 200
    assert fetch(f"{server}/api/event", data=comment, headers=own)[0] == 200
    assert event_model.read_events(page_dir)[-1]["text"] == "Hi"


def test_a_browser_image_becomes_content_addressed_page_media(server, page_dir):
    """A paste sends bytes once, while drafts and events carry only the stable path.

    Retrying the raw upload is safe before the Markdown reference exists: identical
    pixels return the same name and leave one file, whether the body declares its
    length or arrives in chunks, and that exact file is what the page serves back.
    """
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    headers = {"Content-Type": "image/png"}

    first = fetch(f"{server}/api/media", data=pixels, headers=headers)
    second = fetch(
        f"{server}/api/media", data=iter((pixels[:9], pixels[9:])), headers=headers
    )

    assert first == second
    status, body = first
    path = json.loads(body)["path"]
    assert (status, path) == (200, "/media/051bee487bfb5d13.png")
    assert (page_dir / path.lstrip("/")).read_bytes() == pixels
    assert len(list((page_dir / "media").iterdir())) == 1
    assert fetch(server + path) == (200, pixels)


def test_document_startup_and_media_ranges_do_not_read_whole_recordings(
    server, page_dir, tmp_path, monkeypatch
):
    """Observe actual file reads across cold document, HEAD and partial GET requests."""
    data = b"0123456789" * 200_000
    source = tmp_path / "large.mp4"
    source.write_bytes(data)
    path = media_model.cmd_media(page_dir, [source])[0]["path"]
    # A page file is captured whole and answers beside the runtime, where media never
    # does.
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "large.mp4").write_bytes(data)
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>", f'<video controls preload="none" src="{path}"></video></main>'
        )
    )
    stamp_version(page_dir)
    captured = revision_root(page_dir, 1)
    reads = []
    original_open = builtins.open

    class ObservedFile:
        def __init__(self, stream):
            self.stream = stream

        def __getattr__(self, name):
            return getattr(self.stream, name)

        def read(self, amount=-1):
            result = self.stream.read(amount)
            reads.append(len(result))
            return result

    # Starlette opens a served file with `os.open` and reads it through the
    # descriptor, so a descriptor counts as media when `os.open` gave it out for one.
    original_os_open = os.open
    media_descriptors = set()

    def is_media(file):
        return isinstance(file, (str, bytes, os.PathLike)) and (
            Path(os.fsdecode(file)).suffix == ".mp4"
        )

    def observe_descriptor(file, *args, **kwargs):
        descriptor = original_os_open(file, *args, **kwargs)
        if is_media(file):
            media_descriptors.add(descriptor)
        else:
            media_descriptors.discard(descriptor)
        return descriptor

    def observe(file, *args, **kwargs):
        stream = original_open(file, *args, **kwargs)
        return (
            ObservedFile(stream)
            if is_media(file) or (isinstance(file, int) and file in media_descriptors)
            else stream
        )

    monkeypatch.setattr(os, "open", observe_descriptor)
    monkeypatch.setattr(builtins, "open", observe)
    monkeypatch.setattr(io, "open", observe)
    assert fetch(server)[0] == 200
    assert reads == []
    for route in (path, captured + "/page/large.mp4"):
        conn = http.client.HTTPConnection(urllib.parse.urlsplit(server).netloc)
        try:
            conn.request("HEAD", route + f"?t={TOKEN}")
            response = conn.getresponse()
            assert response.getheader("Content-Length") == str(len(data))
            assert response.read() == b""
            assert reads == []
            conn.request(
                "GET", route + f"?t={TOKEN}", headers={"Range": "bytes=100-131"}
            )
            response = conn.getresponse()
            assert (response.status, response.read()) == (206, data[100:132])
            assert reads == [32]
            reads.clear()
            for requested, status in (("bytes=9999999-", 416), ("bytes=wrong", 400)):
                conn.request("GET", route + f"?t={TOKEN}", headers={"Range": requested})
                response = conn.getresponse()
                assert response.status == status
                assert response.getheader("X-Content-Type-Options") == "nosniff"
                assert response.getheader("Cache-Control")
                response.read()
                trace = (page_dir / observation_model.OBSERVATIONS_FILE).read_text()
                assert json.loads(trace.splitlines()[-1])["status"] == status
        finally:
            conn.close()


def test_the_browser_media_door_refuses_untrusted_or_unbounded_bytes(server, page_dir):
    """The browser door derives the file type and bounds allocation before reading.

    SVG retains its author-side file door but cannot enter from a user, a MIME label
    cannot disguise another raster format, and an oversized declared body is rejected
    without waiting for those bytes to arrive.
    """
    png = b"\x89PNG\r\n\x1a\n" + b"browser pixels"
    refusals = [
        ({"Content-Type": "image/png"}, b"", "image body is empty"),
        ({"Content-Type": "video/mp4"}, b"video", "image type must be one of:"),
        ({"Content-Type": "audio/mpeg"}, b"audio", "image type must be one of:"),
        (
            {"Content-Type": "image/jpeg"},
            png,
            "the file isn’t a JPEG image",
        ),
        (
            {"Content-Type": "image/svg+xml"},
            b"<svg></svg>",
            "image type must be one of:",
        ),
    ]
    for headers, body, message in refusals:
        status, answer = fetch(f"{server}/api/media", data=body, headers=headers)
        assert status == 400
        assert message in json.loads(answer)["error"]

    door = http.client.HTTPConnection(
        urllib.parse.urlsplit(server).netloc, timeout=STATED_TIMEOUT
    )
    try:
        door.putrequest("POST", f"/api/media?t={TOKEN}")
        door.putheader("Content-Length", str(http_security_model.MAX_POSTED_BYTES + 1))
        door.putheader("Content-Type", "image/png")
        door.endheaders()
        # The whole body, as a browser sends it: a door that refused it unread
        # would reset the connection under the sender instead of answering.
        door.send(bytes(http_security_model.MAX_POSTED_BYTES + 1))
        answer = door.getresponse()
        refusal = json.loads(answer.read())
    finally:
        door.close()
    assert (answer.status, refusal) == (
        400,
        {"error": "image exceeds the 10 MiB limit"},
    )
    assert not any(page_dir.glob("media/*"))


def test_a_visual_comment_requires_its_sections_inventory(server, page_dir):
    (page_dir / "index.html").write_text(FLOW_PAGE)
    stamp_version(page_dir)

    valid = {
        "kind": "comment",
        "revision": 1,
        "text": "where does this retry?",
        "anchor": {"element": "flow", "part": "node:A"},
    }
    assert fetch(f"{server}/api/event", data=json.dumps(valid).encode())[0] == 200

    for conflicting in ({"quote": "A"}, {"datum": "row-1"}):
        mixed = {
            **valid,
            "text": "conflicting target",
            "anchor": {**valid["anchor"], **conflicting},
        }
        status, body = fetch(f"{server}/api/event", data=json.dumps(mixed).encode())
        assert status == 400
        assert refused_on(body).code == "part-with-passage"

    invalid = {
        **valid,
        "text": "not a box",
        "anchor": {**valid["anchor"], "part": "edge:A"},
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(invalid).encode())
    assert status == 400
    undeclared = refused_on(body)
    assert undeclared.code == "undeclared-part"
    assert undeclared.values["prefixes"] == ["node:"]


def test_a_datum_comment_names_the_source_revision_its_section_displayed(
    server, page_dir
):
    """The browser's source provenance is admitted at the same transaction boundary
    as the comment. A replacement racing the POST makes the comment outdated, not
    invalid; a source the section never bound, or one never supplied, is forged."""
    version = page_dir / "index.html"
    version.write_text(
        PAGE.replace(
            "</section>",
            '<lf-diff id="patch" source="review-patch"></lf-diff>'
            '<lf-diff id="other" source="other-patch"></lf-diff>'
            "</section>",
        )
    )
    stamp_version(page_dir)
    page_data_model.cmd_data_set(page_dir, "review-patch", "first patch")
    first = read_page_data(page_dir)["sources"]["review-patch"]["revision"]
    event = {
        "kind": "comment",
        "revision": 1,
        "text": "This line needs a guard.",
        "anchor": {
            "element": "patch",
            "datum": '["app.py","new",2]',
            "source": "review-patch",
            "source_revision": first,
        },
        "attempt": "datum_revision_exact_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(event).encode())
    assert status == 200, body

    page_data_model.cmd_data_set(page_dir, "review-patch", "replacement patch")
    assert read_page_data(page_dir)["sources"]["review-patch"]["revision"] != first
    stale = {
        **event,
        "text": "This raced the replacement.",
        "attempt": "datum_revision_stale_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(stale).encode())
    assert status == 200, body

    counted = {
        **event,
        "anchor": {**event["anchor"], "source_revision": 1},
        "attempt": "datum_revision_counted_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(counted).encode())
    assert status == 400, body

    unsupplied = {
        **event,
        "anchor": {**event["anchor"], "element": "other", "source": "other-patch"},
        "attempt": "datum_revision_unsupplied_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(unsupplied).encode())
    assert status == 400
    assert refused_on(body).code == "datum-unsupplied-source"

    page_data_model.cmd_data_set(page_dir, "other-patch", "unrelated patch")
    wrong_source = {
        **event,
        "anchor": {**event["anchor"], "source": "other-patch"},
        "attempt": "datum_revision_source_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(wrong_source).encode())
    assert status == 400
    unbound = refused_on(body)
    assert (unbound.code, unbound.values["element"]) == (
        "datum-unbound-source",
        "patch",
    )


def test_every_state_answer_holds_the_served_state_schema(server, page_dir):
    """`/api/state`, the state an event's answer carries and `/api/view` hold
    `server/serving/state.schema.json`: before the page has a revision, whose `active`
    and `browser` are null, and once it has one, with a neighbor beside it, a claim
    on it, a thread and a published version."""
    index = page_dir / "index.html"
    source = index.read_text()
    index.write_text(
        source.replace("</main>", "<lf-unknown-tag></lf-unknown-tag></main>")
    )
    status, raw = fetch(f"{server}/api/state")
    assert status == 200, raw
    unrevised = json.loads(raw)
    assert unrevised["active"] is None and unrevised["browser"] is None
    assert unrevised["source_error"]
    assert served_state_error(unrevised, "answer") is None, served_state_error(
        unrevised, "answer"
    )

    index.write_text(source)
    stamp_version(page_dir)
    neighbor = cleanup_model.state_home() / "pages" / "schema-neighbor"
    neighbour_page(neighbor, title="Neighbor")
    page_publisher(neighbor, "fixture-server").refresh()
    record_claim(page_dir, id="schema-session", cwd="/work/page")
    sent = {"kind": "comment", "revision": 1, "text": "Is this right?"}
    status, raw = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
    assert status == 200, raw
    answered = json.loads(raw)["state"]
    status, raw = fetch(f"{server}/api/state")
    assert status == 200, raw
    served = json.loads(raw)
    assert served["browser"]["views"]
    # The list of other pages is an event of its own, held to its schema by `news`.
    assert news(server, pages=True)["pages"]["pages"]
    for state in (answered, served):
        assert served_state_error(state, "answer") is None, served_state_error(
            state, "answer"
        )
    latest = served["browser"]["basis"]["through_seq"]
    status, raw = fetch(f"{server}/api/view?revision=1&through_seq={latest}")
    assert status == 200, raw
    viewed = json.loads(raw)
    assert viewed["document"]["revision"] == 1
    assert served_state_error(viewed, "ViewResponse") is None, served_state_error(
        viewed, "ViewResponse"
    )


def test_the_door_takes_a_passage_anchor_the_runtime_already_resolved(server, page_dir):
    """The browser resolves its own anchor against the rendered page before it posts,
    and the page holds words this side cannot produce — a widget's label, whatever a
    module wrote — while an earlier runtime spells the same words in whitespace this
    side collapses away. So the door does not read a served page's anchor back off
    the file: a re-capture there refused a quote whose only sin was a line break, and
    every comment made on a tab's own name."""
    (page_dir / "index.html").write_text(FLOW_PAGE)
    stamp_version(page_dir)
    passage = "The cutoff lives in"
    for name, quote in {
        "as the file holds it": passage,
        "wrapped where a line ended": passage.replace(" lives", "\nlives"),
        "spaced out by a rendering": passage.replace(" ", "   "),
    }.items():
        sent = {
            "kind": "comment",
            "revision": 1,
            "text": name,
            "anchor": {"element": "plan", "quote": quote},
        }
        status, body = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
        assert status == 200, body

    kept = [
        event["anchor"]["quote"]
        for event in event_model.read_events(page_dir)
        if event["kind"] == "comment"
    ]
    assert kept == [
        passage,
        passage.replace(" lives", "\nlives"),
        passage.replace(" ", "   "),
    ], "the door rewrote an anchor the browser had already settled"

    # The refusal a re-capture here would bring back: a quote only the rendering holds.
    # The file reading places a widget's body in its source and turns it down outright,
    # while the spellings above
    # all collapse to text the file does hold, so none of them reaches it.
    source_quote = {
        "kind": "comment",
        "revision": 1,
        "text": "a passage only the rendering holds",
        "anchor": {"element": "flow", "quote": "graph LR A --> B"},
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(source_quote).encode())
    assert status == 200, body


def test_api_state_carries_each_sources_current_value(server, page_dir):
    """Each source arrives with its contract and the digest and instant of the file
    that holds it, and a file another process rewrote is read as it now stands."""
    declare_data_input(
        page_dir,
        "builds",
        {
            "type": "object",
            "additionalProperties": {"type": "string"},
        },
        contract="build-map",
    )
    page_data_model.cmd_data_set(page_dir, "builds", {"main": "green"})

    status, body = fetch(f"{server}/api/state")

    assert status == 200
    data = json.loads(body)["data"]
    assert data == {
        "version": data["version"],
        "sources": {"builds": read_page_data(page_dir)["sources"]["builds"]},
    }
    assert data["sources"]["builds"]["contract"] == "build-map"
    assert data["sources"]["builds"]["value"] == {"main": "green"}
    # A tab naming the version it holds is not sent that version's sources again.
    holding = {"Leaf-Data-Version": data["version"]}
    unmoved = json.loads(fetch(f"{server}/api/state", headers=holding)[1])["data"]
    assert unmoved == {"version": data["version"]}

    page_data_model.cmd_data_set(page_dir, "builds", {"main": "red"})
    rewritten = json.loads(fetch(f"{server}/api/state", headers=holding)[1])["data"]
    assert rewritten["sources"]["builds"]["value"] == {"main": "red"}
    assert rewritten["version"] != data["version"]
    assert (
        rewritten["sources"]["builds"]["revision"]
        != data["sources"]["builds"]["revision"]
    )


def test_a_tab_holding_a_reading_is_sent_only_the_source_a_write_changed(
    server, page_dir
):
    """A tab naming the reading it holds, and the data version it holds, is sent after
    one of the page's sources is rewritten that source alone, though the answer it
    holds left its sources out (`http.sent`, `served_state.tail`)."""
    declare_data_input(page_dir, "builds", {"type": "string"}, activate=False)
    source = page_dir / "index.html"
    source.write_text(
        source.read_text().replace(
            "</main>",
            '<lf-test-data id="notes-data" source="notes"></lf-test-data>\n</main>',
        )
    )
    assert revisioning_model.activate_source(page_dir).error is None
    page_data_model.cmd_data_set(page_dir, "builds", "green")
    page_data_model.cmd_data_set(page_dir, "notes", "Unmoved.\n" * 1000)
    version = json.loads(fetch(f"{server}/api/state")[1])["data"]["version"]
    holding = {"Leaf-Data-Version": version}
    held = json.loads(fetch(f"{server}/api/state", headers=holding)[1])
    assert held["data"] == {"version": version}

    page_data_model.cmd_data_set(page_dir, "builds", "red")
    holding["Leaf-Held-Basis"] = held["browser"]["basis"]["key"]
    tail = json.loads(fetch(f"{server}/api/state", headers=holding)[1])

    assert tail["since"] == {"key": holding["Leaf-Held-Basis"]}
    assert "data" not in tail
    data = {tuple(change["at"]): change for change in tail["patch"]}
    assert {at[:3] for at in data if at[0] == "data"} == {
        ("data", "version"),
        ("data", "sources", "builds"),
    }
    assert data[("data", "sources", "builds", "value")]["value"] == "red"


def test_a_historical_state_read_keeps_its_layer_and_reads_current_data(
    server, page_dir
):
    """A pinned document reads current data through its captured data contract."""
    source = PAGE.replace(
        "</section>",
        '<lf-diff id="patch" source="review-patch" collapsed></lf-diff></section>',
    )
    (page_dir / "index.html").write_text(source)
    first = revisioning_model.activate_source(page_dir)
    assert first.error is None
    append_carried_log_record(
        page_dir,
        {
            "kind": "version",
            "author": "agent",
            "version": 1,
            "revision": first.revision,
            "text": "first",
        },
    )
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "new"\n'
    )
    page_data_model.cmd_data_set(page_dir, "review-patch", patch_manifest(patch))
    assert first.revision is not None
    first_layer = vocabulary_model.page_layer(page_dir, first.revision)["identity"]

    # Re-selecting changes the active layer while preserving the data contract.
    _select_another_layer(page_dir)
    second = revisioning_model.activate_source(page_dir)
    assert second.error is None and second.revision != first.revision
    assert second.revision is not None
    second_layer = vocabulary_model.page_layer(page_dir, second.revision)["identity"]
    assert second_layer != first_layer

    status, body = fetch(
        f"{server}/api/state?revision={first.revision}",
        headers={"Leaf-View-Revision": str(first.revision)},
    )
    historical = json.loads(body)
    assert status == 200
    assert historical["layer"]["identity"] == first_layer
    assert historical["data"]["sources"]["review-patch"]["value"] == patch_manifest(
        patch
    )


def _select_another_layer(page_dir):
    """Re-initialize the page selecting one more package, which moves its layer to
    a new identity."""
    extra = page_dir.parent / "extra"
    extra.mkdir(exist_ok=True)
    (extra / "overrides.css").write_text("/* another selection */\n")
    vendoring_model.cmd_init(page_dir, (*page_packages(), "./extra"))


def news_layer(origin, **headers):
    """The layer the news stream answers a tab sending these headers in, read off the
    answer's head before the stream says anything."""
    address = urllib.parse.urlsplit(origin)
    connection = http.client.HTTPConnection(address.hostname, address.port)
    connection.request("GET", f"/api/news?t={TOKEN}", headers=headers)
    response = connection.getresponse()
    connection.close()
    assert response.status == 200
    return response.getheader("Leaf-Layer")


def test_a_tab_on_a_re_vendored_page_hears_news_in_its_own_layer(page_dir):
    """A re-vendor replaces the page's server, and a tab still open on the older layer
    keeps hearing news it can read, so it takes the newer layer as a revision once the
    user has finished what they are doing. Named in the newer layer, the token was
    refused and reloaded the tab mid-keystroke."""
    first = revisioning_model.activate_source(page_dir)
    assert first.revision is not None
    first_layer = vocabulary_model.page_layer(page_dir, first.revision)["identity"]
    _select_another_layer(page_dir)
    (page_dir / "index.html").write_text(PAGE.replace("Plan", "Revised plan"))
    second = revisioning_model.activate_source(page_dir)
    assert second.error is None and second.revision != first.revision

    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as replaced:
        stale = news_layer(
            replaced.origin,
            **{"Leaf-View-Revision": str(first.revision)},
        )
        current = news_layer(replaced.origin)
    assert stale == first_layer
    assert current != first_layer


@pytest.mark.parametrize("installed", [False, True])
def test_an_open_page_takes_the_users_words_once_its_package_is_gone(
    page_dir, installed
):
    """A package removed under a running server stops new documents, and the tab the
    user already has open goes on sending what they say."""
    _select_another_layer(page_dir)
    package = page_dir / schema_model.PACKAGES_DIR / "extra"
    if installed:
        run_leaf("package", "install", page_dir.parent / "extra")
        vendoring_model.cmd_init(page_dir, (*page_packages(), "extra"))
        package = (machine_model.package_store() / "names" / "extra").resolve()
    assert revisioning_model.activate_source(page_dir).error is None
    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as server:
        state = json.loads(fetch(f"{server.origin}/api/state")[1])
        shutil.rmtree(package)

        said = {
            "kind": "comment",
            "text": "Still here",
            "revision": state["active"]["revision"],
            "attempt": "3b8f0c1e-5d0a-4c55-9a53-0f2f6f4b7c11",
        }
        status, answer = fetch(
            f"{server.origin}/api/event",
            data=json.dumps(said).encode(),
        )
        assert (status, json.loads(answer)["ok"]) == (200, True)
        assert fetch(f"{server.origin}/api/state")[0] == 200
    assert event_model.read_events(page_dir)[-1]["text"] == "Still here"


def test_a_state_answer_speaks_the_layer_of_the_revision_it_read(page_dir):
    """Reading state activates the page's source, so a state answer naming no
    revision speaks the layer of the revision that activation left active, the one
    its body describes."""
    first = revisioning_model.activate_source(page_dir)
    assert first.revision is not None
    first_layer = vocabulary_model.page_layer(page_dir, first.revision)["identity"]
    # A source that fails to save keeps the re-vendor from activating it, leaving
    # the older layer's revision active until the repaired source is read.
    (page_dir / "index.html").write_text(PAGE.replace("</section>", ""))
    _select_another_layer(page_dir)
    (page_dir / "index.html").write_text(PAGE.replace("Plan", "Revised plan"))
    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as server:
        address = urllib.parse.urlsplit(server.origin)
        connection = http.client.HTTPConnection(address.hostname, address.port)
        connection.request("GET", f"/api/state?t={TOKEN}")
        response = connection.getresponse()
        state = json.loads(response.read())
        connection.close()
    assert state["active"]["revision"] != first.revision
    assert response.getheader("Leaf-Layer") == state["layer"]["identity"]
    assert state["layer"]["identity"] != first_layer


def test_a_bad_source_save_keeps_the_last_revision_live_and_reports_the_error(
    server, page_dir
):
    before = json.loads(fetch(f"{server}/api/state")[1])
    assert before["active"]["revision"] == 1
    logged = event_model.read_events(page_dir)

    (page_dir / "index.html").write_text(PAGE.replace("</section>", ""))
    rejected = json.loads(fetch(f"{server}/api/state")[1])
    assert rejected["active"]["revision"] == 1
    assert rejected["source_error"]
    assert "<title>t</title>" in fetch(f"{server}/")[1].decode()

    stamp = CliRunner().invoke(
        cli_model.cli,
        ["page", "stamp", str(page_dir), "--text", "must not fall back"],
    )
    assert stamp.exit_code != 0
    assert "refusing to stamp" in stamp.output
    assert files_model.list_revisions(page_dir) == [1]
    assert live_versions(page_dir) == []
    assert event_model.read_events(page_dir) == logged

    (page_dir / "index.html").write_text(
        PAGE.replace("<title>t</title>", "<title>Recovered</title>")
    )
    recovered = json.loads(fetch(f"{server}/api/state")[1])
    assert recovered["active"]["revision"] == 2
    assert recovered["source_error"] is None


def test_mid_turn_source_error_waits_for_handover_while_agent_state_sees_it(
    server, claimed
):
    """A live claimant's mid-turn invalid edit stays out of served `source_error`
    (while `leaf page state` still sees it and valid edits still go live), and
    handing over by closing the turn moves `/api/news` and surfaces the error."""
    sessions_model.prompt_turn("s1")
    before = json.loads(fetch(f"{server}/api/state")[1])
    assert before["active"]["revision"] == 1
    assert before["source_error"] is None

    # A failing save mid-turn keeps r1 live without flashing `source_error` to the
    # browser, while `leaf page state` still reports it to the agent immediately.
    (claimed / "index.html").write_text(PAGE.replace("</section>", ""))
    mid_turn = json.loads(fetch(f"{server}/api/state")[1])
    assert mid_turn["active"]["revision"] == 1
    assert mid_turn["source_error"] is None
    agent_view = state_json(claimed)
    assert agent_view["source"]["live"] is False
    assert agent_view["source"]["error"]

    # Fixing the edit before handover activates live without ever surfacing an error.
    (claimed / "index.html").write_text(
        PAGE.replace("<title>t</title>", "<title>Recovered</title>")
    )
    fixed = json.loads(fetch(f"{server}/api/state")[1])
    assert fixed["active"]["revision"] == 2
    assert fixed["source_error"] is None

    # A failing save left in place at turn close moves the news and surfaces in
    # both full and tail `/api/state` responses.
    (claimed / "index.html").write_text(PAGE.replace("</section>", ""))
    suppressed = json.loads(fetch(f"{server}/api/state")[1])
    assert suppressed["active"]["revision"] == 2
    assert suppressed["source_error"] is None
    before_news = news(server)["news"]["reading"]
    basis_key = suppressed["browser"]["basis"]["key"]

    sessions_model.close_session_turn("s1")
    after_news = news(server)["news"]["reading"]
    assert after_news != before_news
    tail = json.loads(
        fetch(f"{server}/api/state", headers={"Leaf-Held-Basis": basis_key})[1]
    )
    error_patches = [
        entry for entry in tail["patch"] if entry["at"] == ["source_error"]
    ]
    assert len(error_patches) == 1 and error_patches[0]["value"]
    handed_over = json.loads(fetch(f"{server}/api/state")[1])
    assert handed_over["active"]["revision"] == 2
    assert handed_over["source_error"] == error_patches[0]["value"]


def test_leaf_wait_hands_over_a_failing_save_mid_turn(server, claimed, monkeypatch):
    """Entering `leaf wait` writes a `handover` on the held page, handing over a
    prior failing save mid-turn (moving the news and surfacing `source_error`)
    and clearing lingering `Working` starts without waiting out `WORKING_GRACE`."""
    sessions_model.prompt_turn("s1")
    serving(claimed, 1)
    assert json.loads(fetch(f"{server}/api/state")[1])["active"]["revision"] == 1

    working(claimed, "editing draft")
    (claimed / "index.html").write_text(PAGE.replace("</section>", ""))
    suppressed = json.loads(fetch(f"{server}/api/state")[1])
    assert suppressed["source_error"] is None
    assert suppressed["activity"]["state"] == "running"
    before_news = news(server)["news"]["reading"]

    with entered_wait(monkeypatch, claimed):
        after_news = news(server)["news"]["reading"]
        assert after_news != before_news
        handed_over = json.loads(fetch(f"{server}/api/state")[1])
        assert handed_over["active"]["revision"] == 1
        assert handed_over["source_error"]
        assert handed_over["activity"]["state"] != "running"
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "done"}
        )


def test_state_validation_follows_css_edits_and_recovers_cached_readings(
    server, page_dir, monkeypatch
):
    """State reads reuse CSS work, while an edit still changes what the check says."""
    parsed = []
    parse_stylesheet = tinycss2.parse_stylesheet

    def counted(css, **options):
        parsed.append(css)
        return parse_stylesheet(css, **options)

    monkeypatch.setattr(tinycss2, "parse_stylesheet", counted)
    source = PAGE.replace(
        "</head>",
        "<style>:root { --probe-width: 700px } "
        ".probe { width: var(--probe-width) }</style></head>",
    )
    path = page_dir / "index.html"
    path.write_text(source)
    initial = json.loads(fetch(f"{server}/api/state")[1])
    assert initial["source_error"] is None
    parsed_count = len(parsed)
    assert parsed_count > 0, "the changed source never reached the CSS parser"
    comment = {
        "kind": "comment",
        "revision": initial["active"]["revision"],
        "text": "Keep the readable width.",
        "anchor": {"element": "plan"},
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(comment).encode())
    assert status == 200, body
    assert json.loads(body)["event"]["text"] == comment["text"]
    assert len(parsed) == parsed_count, "a new event reparsed unchanged CSS"

    path.write_text(source.replace("var(--probe-width)", "url(/private.svg)"))
    assert (
        "'/private.svg': a page's own files"
        in json.loads(fetch(f"{server}/api/state")[1])["source_error"]
    )
    path.write_text(source)
    assert json.loads(fetch(f"{server}/api/state")[1])["source_error"] is None


def test_a_stamped_restatement_remains_the_valid_live_source(server, page_dir):
    """A transition marker is spent by its stamp, not rejected on the next poll."""
    baseline = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><lf-draft id="decision"><pre>Ship dark.</pre></lf-draft>',
    )
    (page_dir / "index.html").write_text(baseline)
    first = CliRunner().invoke(
        cli_model.cli,
        ["page", "stamp", str(page_dir), "--text", "baseline"],
    )
    assert first.exit_code == 0, first.output
    first_revision = json.loads(first.output)["revision"]
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": first_revision,
            "widget": "decision",
            "verb": "edit",
            "detail": {"value": "Backfill first."},
            "answered": True,
        },
    )

    (page_dir / "index.html").write_text(
        baseline.replace(
            '<lf-draft id="decision">',
            '<lf-draft id="decision" restated>',
        ).replace("Ship dark.", "Ship dark, with rollback.")
    )
    second = CliRunner().invoke(
        cli_model.cli,
        ["page", "stamp", str(page_dir), "--text", "corrected"],
    )
    assert second.exit_code == 0, second.output
    stamped = json.loads(second.output)

    reading = json.loads(fetch(f"{server}/api/state")[1])
    assert reading["active"]["revision"] == stamped["revision"]
    assert reading["active"]["version"] == stamped["version"]
    assert reading["source_error"] is None


def test_a_page_loads_from_other_servers_as_written(server, page_dir):
    """A stylesheet, font, script or module on another server passes capture and
    delivery untouched, whichever server it is."""
    font = "https://fonts.googleapis.com/css2?family=Instrument+Sans&display=swap"
    chart = "https://esm.sh/chart.js@4"
    tailwind = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "app.js").write_text(f'import "{chart}";\n')
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>",
            f'<link rel="stylesheet" href="{html.escape(font)}">\n'
            f'<style>@import url("{font}"); main {{ font-family: "Instrument Sans"; }}'
            "</style>\n"
            f'<script defer src="{tailwind}"></script>\n'
            '<script type="module" src="/page/app.js"></script>\n</head>',
        )
    )
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    assert activated.revision is not None
    resources = artifact_model.read_artifact(page_dir, activated.revision).resources
    assert not any(path.startswith("http") for path in resources)

    status, body = fetch(f"{server}/")
    assert status == 200
    for url in (html.escape(font), font, tailwind):
        assert url.encode() in body
    match = re.search(rb'src="([^"]*/page/app\.js)"', body)
    assert match is not None
    module = match.group(1).decode()
    assert fetch(f"{server}{module}")[1].decode() == f'import "{chart}";\n'


def test_a_page_serves_one_document_at_each_of_its_three_addresses(server, page_dir):
    """The live root, a stamped version and a revision are all this page.

    The revision address doesn't fall through to the static file branch, which
    returns the authored bytes: the module that source names would still start a
    runtime, but without the layer's bootstrap or the revision identity that tells the
    runtime which document it is showing. Each
    address names the page root as canonical, which is how a user sent to one of
    them, and a crawler that finds all three, arrive at one page.
    """
    stamped = CliRunner().invoke(
        cli_model.cli, ["page", "stamp", str(page_dir), "--text", "cut"]
    )
    assert stamped.exit_code == 0, stamped.output
    revision = files_model.latest_revision(page_dir)
    marker = f'<meta name="lf-revision" content="{revision}" data-lf-runtime>'
    assert revision is not None
    own = server_model.page_root(page_dir, TOKEN)
    artifact_root = own + revision_root(page_dir, revision)
    for address in (
        "/",
        "/versions/v1.html",
        f"/revisions/{files_model.revision_name(page_dir, revision)}.html",
    ):
        status, body = fetch(server + address)
        assert status == 200, address
        canonical = f'<link rel="canonical" href="{own}/" data-lf-runtime>'
        assert canonical.encode() in body, address
        assert marker.encode() in body, address
        assert f'data-lf-entry="{artifact_root}/leaf.js"'.encode() in body, address
        assert fetch(server + artifact_root + "/leaf.js")[0] == 200, address


def test_state_and_delivery_agree_on_a_revisions_executable_identity(server, page_dir):
    """The document carries its executable identity; state carries the live one.

    A user holding an open document is told the active revision through state.
    Comparing that revision's executable digest with the one its own delivery
    stamped in the head is the whole decision, so both readings must come from the
    same capture and must be present at every address a document is served from.
    """
    stamp_version(page_dir)

    def served_state():
        return json.loads(fetch(f"{server}/api/state")[1])["active"]

    def delivered(address):
        return fetch(server + address)[1].decode()

    def meta(digest):
        return f'<meta name="lf-executable" content="{digest}" data-lf-runtime>'

    active = served_state()
    captured = artifact_model.read_artifact(page_dir, active["revision"])
    assert active["executable"] == captured.executable
    revision_address = (
        f"/revisions/{files_model.revision_name(page_dir, active['revision'])}.html"
    )
    for address in ("/", "/versions/v1.html", revision_address):
        assert meta(captured.executable) in delivered(address), address

    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>The plan, restated</h2>")
    )
    reworded = served_state()
    assert reworded["revision"] > active["revision"]
    assert reworded["executable"] == active["executable"]

    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>", '<script type="module">window.ran = 1;</script></head>'
        ).replace("<h2>Plan</h2>", "<h2>The plan, restated</h2>")
    )
    recoded = served_state()
    assert recoded["revision"] > reworded["revision"]
    assert recoded["executable"] != reworded["executable"]
    live = delivered("/")
    assert meta(recoded["executable"]) in live
    assert meta(reworded["executable"]) not in live


def test_a_revision_serves_reactions_in_their_declared_order(page_dir):
    expected = list(vocabulary_model.load_registry(page_dir)["$reactions"]["emoji"])
    # Declared out of code point order, so an order lost to sorting shows.
    assert expected != sorted(expected)
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Revised plan</h2>")
    )

    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    assert activated.created
    assert activated.revision is not None
    artifact = artifact_model.read_artifact(page_dir, activated.revision)
    assert list(artifact.registry["$reactions"]["emoji"]) == expected

    artifact_root = revision_root(page_dir, activated.revision)
    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as temporary:
        status, served = fetch(temporary.origin + artifact_root + "/registry.json")
    assert status == 200
    assert list(json.loads(served)["$reactions"]["emoji"]) == expected


def test_a_revision_s_resources_are_cached_and_its_document_is_asked_again(
    server, page_dir
):
    """A revision's resources are named by the identity of every byte served
    beneath them, and page media by a digest of its bytes, so the browser keeps them
    for every document that names them, a gallery's live samples and later revisions
    included. The document and the page's state may be stored, which lets the
    back/forward cache keep the page, but each reuse asks what the page is now, and so
    does a path under either namespace that names nothing, or names an identity no
    revision executes under here, such as one from another runtime. A cache ages what
    it holds from the one time each answer carries."""
    media = media_model.cmd_media(page_dir, [example_media() / "051bee487bfb5d13.png"])
    stamp_version(page_dir)
    revision = "/revisions/" + files_model.revision_name(page_dir, 1)
    root = revision_root(page_dir, 1)

    def cache_control(path):
        try:
            answer = urllib.request.urlopen(f"{server}{path}?t={TOKEN}")
        except urllib.error.HTTPError as error:
            answer = error
        with answer:
            assert len(answer.headers.get_all("Date", [])) == 1
            return answer.status, answer.headers["Cache-Control"]

    immutable = "private, max-age=31536000, immutable"
    assert cache_control(f"{root}/leaf.js") == (200, immutable)
    assert cache_control(f"{root}/theme.css") == (200, immutable)
    assert cache_control(media[0]["path"]) == (200, immutable)
    assert cache_control("/media/0123456789abcdef.png") == (404, "private, no-cache")
    assert cache_control("/") == (200, "private, no-cache")
    assert cache_control("/api/state") == (200, "private, no-cache")
    assert cache_control(f"{root}/no-such-module.js") == (404, "private, no-cache")
    # Media answers only at the page root, so the identity names none of it.
    assert cache_control(f"{root}{media[0]['path']}") == (404, "private, no-cache")
    assert cache_control("/revisions/0123456789abcdef/leaf.js") == (
        404,
        "private, no-cache",
    )
    assert cache_control(f"{revision}/leaf.js") == (404, "private, no-cache")


def test_revisions_that_change_only_their_document_share_their_resources(
    server, page_dir
):
    """An agent saves a revision at each edit, and a reload fetches again every
    resource whose address moved, which was the whole runtime, about 8 MB, while the
    address named the revision. Revisions that capture the same files share one
    address. A revision whose page module changed gets another, and the earlier
    address still answers with the bytes it named, for a tab still showing that
    revision, after a restart too."""
    module = page_dir / "page" / "app.js"
    module.parent.mkdir(exist_ok=True)
    module.write_text('document.title = "First";')
    page = PAGE.replace(
        "</head>", '<script type="module" src="./page/app.js"></script></head>'
    )
    (page_dir / "index.html").write_text(page)

    def served_root():
        body = fetch(server + "/")[1]
        match = re.search(rb'data-lf-entry="([^"]+)/leaf\.js"', body)
        assert match is not None
        return match[1].decode()

    first = served_root()
    revision = files_model.latest_revision(page_dir)
    assert revision is not None
    (page_dir / "index.html").write_text(
        page.replace("<h2>Plan</h2>", "<h2>The plan, restated</h2>")
    )
    assert served_root() == first
    assert files_model.latest_revision(page_dir) == revision + 1

    module.write_text('document.title = "Second";')
    second = served_root()
    assert second != first
    assert fetch(server + second + "/page/app.js")[1] == b'document.title = "Second";'
    with fresh_process():
        assert fetch(server + first + "/page/app.js")[1] == b'document.title = "First";'


def test_a_script_reads_the_page_files_of_the_revision_its_document_shows(
    server, page_dir
):
    """A page names its files as `/page/…`, and a script that fetches one asks the
    server for that path as written. The document at the page root follows the active
    revision, and one opened at a revision's or a version's own address, which the
    browser names as the referrer, stays with the files that revision captured."""
    data = page_dir / "page" / "data.json"
    data.parent.mkdir(exist_ok=True)
    data.write_text('"first"')
    (data.parent / ".notes").write_text("hidden")
    stamp_version(page_dir)
    data.write_text('"second"')
    assert fetch(server + "/")[0] == 200

    def read(document, path="/page/data.json"):
        return fetch(server + path, headers={"Referer": server + document})

    revision = f"/revisions/{files_model.revision_name(page_dir, 1)}.html"
    assert files_model.latest_revision(page_dir) == 2
    assert read("/") == (200, b'"second"')
    assert read("/versions/v1.html") == (200, b'"first"')
    assert read(revision) == (200, b'"first"')
    for unshipped in ("/page/.notes", "/page/missing.json", "/page/../events.jsonl"):
        assert read("/", unshipped)[0] == 404, unshipped


def test_a_path_from_the_document_finds_the_page_file_and_leaves_leaf_its_own(
    server, page_dir
):
    """A script written for a page beside its files asks for them by a path from the
    document, without `/page`. Leaf's own addresses go on answering for Leaf, or for
    nothing, whatever the page's files are named."""
    own = (
        "/versions/v1.html",
        "/api/state",
        "/api/missing",
        "/vendor/late.js",
        "/runtime/notes.txt",
        "/media/one.png",
    )
    stamp_version(page_dir)
    before = [fetch(server + path)[0] for path in own]
    for path in ("/data/one.json", *own):
        file = page_dir / "page" / path[1:]
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("mine")
    assert fetch(server + "/")[0] == 200
    assert files_model.latest_revision(page_dir) == 2

    assert fetch(server + "/data/one.json") == (200, b"mine")
    answers = [fetch(server + path) for path in own]
    assert [status for status, _ in answers] == before
    assert before == [200, 200, 404, 404, 404, 404]
    assert all(b"mine" not in body for _, body in answers)
    assert fetch(server + "/data/missing.json")[0] == 404
    assert fetch(server + "/events.jsonl")[0] == 404
    worker = {"Service-Worker": "script"}
    assert fetch(server + "/data/one.json", headers=worker)[0] == 404


def test_server_makes_attempt_identity_atomic_without_deduplicating_content(
    server, page_dir
):
    """One attempt returns one durable event; equal words under a new attempt are new."""
    stamp_version(page_dir)
    first = {
        "kind": "comment",
        "revision": 1,
        "text": "The same words can be intentional later.",
        "attempt": "attempt-00000001",
    }
    results = []

    def post_first():
        results.append(fetch(f"{server}/api/event", data=json.dumps(first).encode()))

    threads = [threading.Thread(target=post_first) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(results) == 8 and {status for status, _ in results} == {200}
    accepted_events = [
        next(
            event
            for event in json.loads(body)["state"]["events"]
            if event.get("attempt") == first["attempt"]
        )
        for _, body in results
    ]
    assert len({event["id"] for event in accepted_events}) == 1
    accepted = accepted_events[0]

    status, body = fetch(f"{server}/api/event", data=json.dumps(first).encode())
    assert status == 200
    assert (
        next(
            event
            for event in json.loads(body)["state"]["events"]
            if event.get("attempt") == first["attempt"]
        )["id"]
        == accepted["id"]
    )
    comments = [
        event
        for event in event_model.read_events(page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["id"] for event in comments] == [accepted["id"]]

    changed = {**first, "text": "Different payload under the same attempt."}
    status, body = fetch(f"{server}/api/event", data=json.dumps(changed).encode())
    assert status == 409
    assert refused_on(body).code == "attempt-conflict"

    later = {**first, "attempt": "attempt-00000002"}
    status, body = fetch(f"{server}/api/event", data=json.dumps(later).encode())
    assert status == 200
    comments = [
        event
        for event in event_model.read_events(page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in comments] == [first["text"], first["text"]]
    assert [event["attempt"] for event in comments] == [
        "attempt-00000001",
        "attempt-00000002",
    ]

    # Mutable validation may have changed before a replacement tab retries. The
    # accepted record is authoritative even after its version is no longer live.
    (page_dir / "index.html").write_text(
        PAGE.replace("<title>t</title>", "<title>Later draft</title>")
    )
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 2
    status, body = fetch(f"{server}/api/event", data=json.dumps(first).encode())
    assert status == 200
    assert (
        next(
            event
            for event in json.loads(body)["state"]["events"]
            if event.get("attempt") == first["attempt"]
        )["id"]
        == accepted["id"]
    )


def test_a_refused_attempt_is_re_read_against_the_page_that_refused_it(
    server, page_dir
):
    """A draft's attempt is stored with its words and reminted only on a keystroke,
    so the same attempt is what a user's second press sends. A refusal the server
    remembered would outlive the state that produced it, and leave the user's words
    unsendable until they typed. An edit of a message the log doesn't hold yet stands in
    for the refusals whose ground moves under them."""
    stamp_version(page_dir)
    draft = {
        "kind": "edit",
        "message": "note",
        "text": "The words a user typed before the message arrived.",
        "base": "note",
        "attempt": "attempt-draft-0001",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(draft).encode())
    assert status == 400
    assert refused_on(body).code == "unknown-message"
    refused_requests = [
        row["findingCodes"]
        for row in observation_model.read_observations(page_dir, types=("request",))
        if "findingCodes" in row
    ]
    assert refused_requests == [["unknown-message"]]

    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "id": "note", "text": "First words."},
    )

    # The same press, once the log holds the message.
    status, body = fetch(f"{server}/api/event", data=json.dumps(draft).encode())
    assert status == 200, body
    accepted = next(
        event
        for event in json.loads(body)["state"]["events"]
        if event.get("attempt") == draft["attempt"]
    )
    assert accepted["text"] == draft["text"]

    edits = [
        event for event in event_model.read_events(page_dir) if event["kind"] == "edit"
    ]
    assert [event["id"] for event in edits] == [accepted["id"]]


def test_a_draft_s_words_sent_again_from_another_revision_are_the_same_send(
    server, page_dir
):
    """A draft keeps its attempt in every tab that shows it and across a reload, so its
    words can be sent twice from different revisions, with different sections in view.
    The log holds them once and says so, rather than telling the user that saved words
    weren't. A pick and a `seen` are made on the revision they name, so the same attempt
    from another revision is another command, and is refused."""
    source = page_dir / "index.html"
    question = (
        '<lf-group id="ship" label="When should this ship?"><h3>When?</h3>'
        '<lf-options id="when"{asked}><lf-option id="now">Now</lf-option>'
        '<lf-option id="later">Later</lf-option></lf-options></lf-group></section>'
    )
    before = source.read_text()
    source.write_text(before.replace("</section>", question.format(asked="")))
    stamp_version(page_dir)

    def send(event):
        status, body = fetch(f"{server}/api/event", data=json.dumps(event).encode())
        return status, json.loads(body)

    comment = {
        "kind": "comment",
        "revision": 1,
        "text": "Which section?",
        "attempt": "attempt-comment-01",
    }
    message = send(comment)[1]["event"]["id"]
    sent = [
        comment,
        {
            "kind": "reply",
            "revision": 1,
            "parent": message,
            "text": "The plan.",
            "attempt": "attempt-reply-0001",
        },
    ]
    held = [send(event)[1]["event"]["id"] for event in sent]
    pick = {
        "kind": "action",
        "revision": 1,
        "widget": "when",
        "verb": "choose",
        "detail": {"value": ["now"]},
        "answered": True,
        "attempt": "attempt-pick-00001",
    }
    seen = {"kind": "seen", "revision": 1, "attempt": "attempt-seen-00001"}
    for event in (pick, seen):
        assert send(event)[0] == 200

    source.write_text(before.replace("</section>", question.format(asked=" restated")))
    stamp_version(page_dir)
    logged = event_model.read_events(page_dir)

    again = [{**event, "revision": 2} for event in sent]
    again[0]["viewing"] = ["plan"]
    assert [send(event)[1]["event"]["id"] for event in again] == held
    for event in (pick, seen):
        status, body = send({**event, "revision": 2})
        assert status == 409, body
    assert event_model.read_events(page_dir) == logged


def test_action_door_stamps_an_answer_in_the_users_own_words(server, page_dir):
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-group id="delivery-decision" label="When should this ship?"><h3 id="delivery-decision-h">When should this ship?</h3>'
            '<lf-options id="delivery">'
            '<lf-option id="delivery-now">Now</lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)
    command = {
        "kind": "action",
        "revision": 1,
        "widget": "delivery",
        "verb": "choose",
        "detail": {"value": [], "words": ["After the health check"]},
        "answered": True,
        "attempt": "attempt-in-own-words",
    }

    status, body = fetch(f"{server}/api/event", data=json.dumps(command).encode())
    assert status == 200, body
    accepted = json.loads(body)["event"]
    assert accepted["detail"] == command["detail"]
    assert accepted["meaning"]["depends"] == ["delivery"]
    # The server's enrichment does not alter retry identity.
    status, body = fetch(f"{server}/api/event", data=json.dumps(command).encode())
    assert status == 200, body
    assert json.loads(body)["event"]["id"] == accepted["id"]
    forged = {
        **command,
        "meaning": accepted["meaning"],
        "attempt": "attempt-forged-meaning",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(forged).encode())
    assert status == 400, body
    forging = refused_on(body)
    assert forging.code == "invalid-event" and "meaning" in forging.values["error"]


def test_browser_state_is_the_same_snapshot_as_an_accepted_action(server, page_dir):
    """The browser receives a reading, not a log it must interpret again.

    Its receipt, semantic coordinate, winner and undo offer all name the event
    accepted by this same POST response and the same sequence boundary, and a tab
    that names the reading it held is sent only what followed it.
    """
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-group id="delivery-decision" label="When should this ship?"><h3 id="delivery-decision-h">When should this ship?</h3>'
            '<lf-options id="delivery">'
            '<lf-option id="delivery-now">Now</lf-option>'
            '<lf-option id="delivery-later">Later</lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)
    sent = {
        "kind": "action",
        "revision": 1,
        "widget": "delivery",
        "verb": "choose",
        "detail": {"value": ["delivery-now"]},
        "attempt": "attempt-browser-view-1",
        "answered": True,
    }

    held = json.loads(fetch(f"{server}/api/state")[1])["browser"]["basis"]

    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(sent).encode(),
        headers={"Leaf-Held-Basis": held["key"]},
    )

    assert status == 200, body
    tail = json.loads(body)["state"]
    assert tail["since"] == {"key": held["key"]}
    [accepted] = tail["events"]
    assert accepted["attempt"] == sent["attempt"]
    assert ["browser", "views", "1", "undo"] in [
        change["at"] for change in tail["patch"]
    ]
    # The whole reading at the same position, as the tab completes it.
    state = json.loads(fetch(f"{server}/api/state")[1])
    browser = state["browser"]
    view = browser["views"]["1"]
    [entry] = view["document"]["projection"]["entries"]
    assert browser["basis"]["through_seq"] == accepted["seq"]
    assert view["basis"] == {"revision": 1, "through_seq": accepted["seq"]}
    assert entry["event"]["id"] == accepted["id"]
    assert entry["coordinate"] == ["delivery", "delivery", "choose"]
    assert entry["value"] == ["delivery-now"]
    assert view["document"]["projection"]["actions"] == [accepted["id"]]
    assert view["undo"][0]["event"]["id"] == accepted["id"]


def test_undo_candidate_names_the_prior_durable_winner(server, page_dir):
    """The DOM need not re-fold the log to know a prior action will reappear, and
    the head ⌘Z takes says what it did in its document's words, which no other
    entry pays for."""
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-group id="delivery-decision" label="When should this ship?"><h3 id="delivery-decision-h">When should this ship?</h3>'
            '<lf-options id="delivery">'
            '<lf-option id="delivery-now">Now</lf-option>'
            '<lf-option id="delivery-later">Later</lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)

    for option, attempt in (
        ("delivery-now", "attempt-prior-winner-1"),
        ("delivery-later", "attempt-prior-winner-2"),
    ):
        status, body = fetch(
            f"{server}/api/event",
            data=json.dumps(
                {
                    "kind": "action",
                    "revision": 1,
                    "widget": "delivery",
                    "verb": "choose",
                    "detail": {"value": [option]},
                    "attempt": attempt,
                    "answered": True,
                }
            ).encode(),
        )
        assert status == 200, body

    latest, prior = json.loads(body)["state"]["browser"]["views"]["1"]["undo"][:2]
    assert latest["event"]["id"] == json.loads(body)["event"]["id"]
    assert latest["event"]["detail"] == {"value": ["delivery-later"]}
    assert latest["action"] == {"form": "choice", "chosen": ["Later"]}
    assert prior["event"]["detail"] == {"value": ["delivery-now"]}
    assert "action" not in prior


def test_undo_candidates_keep_only_user_gestures_in_force():
    """The browser undo list follows the event fold for speech, marks, and closures."""
    events = [
        {"id": "c1", "kind": "comment", "author": "user", "text": "question"},
        {
            "id": "r1",
            "kind": "resolve",
            "author": "user",
            "thread": "c1",
        },
        {"id": "u1", "kind": "undo", "author": "user", "undoes": "r1"},
        {
            "id": "r2",
            "kind": "resolve",
            "author": "user",
            "thread": "c1",
        },
        {"id": "rx1", "kind": "comment", "author": "user", "emoji": "👍"},
        {
            "id": "rx2",
            "kind": "comment",
            "author": "user",
            "emoji": "👍",
        },
        {
            "id": "reply",
            "kind": "reply",
            "author": "agent",
            "parent": "rx2",
            "text": "answered",
        },
    ]
    empty = projection_model.StateProjection({}, {}, {}, {}, {}, {})
    source = structure_model.SourceDocument("")
    document = document_reading_model.DocumentReading(source, empty, [], {})
    undo_reading = event_folds_model.UndoReading(events)

    candidates = served_document.browser_undo_candidates(
        events,
        document,
        empty,
        undo_reading=undo_reading,
    )

    # An answered reaction is the user's to take back as an unanswered one is, so the
    # newest, rx2, heads the list for ⌘Z. The comment is no longer the newest gesture,
    # and no exact control names a message with words, so it isn't listed.
    assert [candidate["event"]["id"] for candidate in candidates] == [
        "rx2",
        "rx1",
        "r2",
    ]
    assert [candidate.get("newest", False) for candidate in candidates] == [
        True,
        False,
        False,
    ]


def test_undo_walk_ends_at_the_users_newest_gesture():
    """⌘Z takes the head only while it is the user's newest gesture. Bookkeeping
    and gestures already withdrawn do not end the walk, and a comment the user sent
    is taken as any gesture is, while it is the newest; an action this document does
    not paint ends the walk."""
    events = [
        {"id": "c1", "kind": "comment", "author": "user", "text": "question"},
        {"id": "r1", "kind": "resolve", "author": "user", "thread": "c1"},
        {"id": "read", "kind": "read", "author": "user", "messages": ["c1"]},
        {"id": "c2", "kind": "comment", "author": "user", "text": "another"},
        {"id": "r2", "kind": "resolve", "author": "user", "thread": "c2"},
        {"id": "u2", "kind": "undo", "author": "user", "undoes": "r2"},
        {"id": "a1", "kind": "action", "author": "user", "widget": "gone"},
    ]
    empty = projection_model.StateProjection({}, {}, {}, {}, {}, {})
    source = structure_model.SourceDocument("")
    document = document_reading_model.DocumentReading(source, empty, [], {})

    def walk(log):
        candidates = served_document.browser_undo_candidates(
            log,
            document,
            empty,
            undo_reading=event_folds_model.UndoReading(log),
        )
        return [(item["event"]["id"], item.get("newest", False)) for item in candidates]

    # a1 is the newest gesture, and this document paints nothing of it.
    assert walk(events) == [("r1", False)]
    # Without it, the withdrawn r2 leaves c2 the newest gesture in force.
    assert walk(events[:-1]) == [("c2", True), ("r1", False)]
    # Without c2, the read leaves r1 the newest gesture.
    assert walk([e for e in events[:-1] if e["id"] != "c2"]) == [("r1", True)]


def test_each_view_offers_only_the_gestures_it_paints(page_dir):
    """The view's undo list is final: ⌘Z takes its head and a widget filters it.

    A decision carried into a later revision stays undoable there, a pick on a group
    that revision restated included, since the version keeps every pick and asks
    again. One whose widget it dropped is offered only by the view that still paints
    it.
    """
    old_page = PAGE.replace(PAGE_GROUP, '<lf-options id="picks">').replace(
        "</section>",
        '<lf-group id="kept-decision" label="Kept"><h3 id="kept-decision-h">Kept</h3><lf-options id="kept">'
        '<lf-option id="kept-one">One</lf-option></lf-options></lf-group>'
        '<lf-group id="gone-decision" label="Gone"><h3 id="gone-decision-h">Gone</h3><lf-options id="gone">'
        '<lf-option id="gone-one">One</lf-option></lf-options></lf-group></section>',
    )
    new_page = re.sub(
        r'<lf-group id="gone-decision" label="Gone"><h3 id="gone-decision-h">Gone</h3>.*?</lf-group>',
        "",
        old_page,
        flags=re.DOTALL,
    )
    documents = {
        1: structure_model.SourceDocument(old_page),
        2: structure_model.SourceDocument(new_page),
    }
    (page_dir / "index.html").write_text(old_page)
    stamp_version(page_dir)

    def choose(widget, option):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "verb": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )

    kept = choose("kept", "kept-one")
    gone = choose("gone", "gone-one")
    restated = choose("picks", "flag-first")
    # The fold reads both documents directly; admission above captures the sending
    # revision's operation before the later document drops and restates widgets.
    append_carried_log_record(
        page_dir,
        {
            "kind": "version",
            "author": "agent",
            "version": 2,
            "revision": 2,
            "text": "Rewrote the plan choice.",
            "restated": ["picks"],
        },
    )
    events = event_model.read_events(page_dir)
    registry = vocabulary_model.require_registry(page_dir)
    readings = {
        revision: reading_model.SourceReading(document, registry)
        for revision, document in documents.items()
    }
    work = work_model.work_state(
        page_dir,
        events,
        readings[2],
        2,
        presence_model.presence(page_dir, events),
        cleanup_model.now_iso(),
    )
    views = served_browser.browser_state(readings, events, 2, {1, 2}, work)[0]["views"]

    def offered(revision):
        return [item["event"]["id"] for item in views[str(revision)]["undo"]]

    assert offered(1) == [restated["id"], gone["id"], kept["id"]]
    assert offered(2) == [restated["id"], kept["id"]]


def test_a_comparison_view_explains_an_unpublished_page(server, page_dir):
    (page_dir / "index.html").unlink()

    status, body = fetch(f"{server}/api/view?revision=1&through_seq=0")

    assert status == 400
    assert json.loads(body) == {
        "error": f"no active revision; write {page_dir / 'index.html'} first"
    }


def test_a_tab_of_a_page_since_made_again_reads_this_one(server, page_dir):
    """A tab names the revision it shows, and one still open on the page that stood here
    before names one this page never had. It reads the page as it now stands."""
    stamp_version(page_dir)

    status, body = fetch(f"{server}/api/state?revision=999")

    assert status == 200
    assert list(json.loads(body)["browser"]["views"]) == ["1"]


def test_words_from_a_page_since_made_again_stand_on_this_one(server, page_dir):
    """What the user sends from a tab of the page that stood here before is theirs
    whichever page they wrote it on, so a comment and a reply are both taken, the reply
    as a comment, since its thread was in the log left behind. A retry finds the event
    its attempt already made. A pick is refused, since its option may say something else
    here."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-group id="ship" label="When?"><h3>When?</h3><lf-options id="when">'
            '<lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option>'
            "</lf-options></lf-group></section>",
            1,
        )
    )
    stamp_version(page_dir)
    address = urllib.parse.urlsplit(server)

    def send(event):
        connection = http.client.HTTPConnection(address.hostname, address.port)
        connection.request(
            "POST",
            f"/api/event?t={TOKEN}",
            body=json.dumps({"revision": 7, **event}),
            headers={"Content-Type": "application/json", "Leaf-View-Revision": "7"},
        )
        response = connection.getresponse()
        answer = json.loads(response.read())
        connection.close()
        return response.status, answer

    comment = {
        "kind": "comment",
        "anchor": {"element": "before", "quote": "Words only the last page had"},
        "text": "Is this still right?",
        "attempt": "comment-from-before",
    }
    reply = {
        "kind": "reply",
        "parent": "0a1b2c3d",
        "text": "Yes, go on.",
        "attempt": "reply-from-before",
    }
    answers = [send(event) for event in (comment, reply, reply)]
    assert [status for status, _ in answers] == [200, 200, 200]
    assert answers[1][1]["event"]["id"] == answers[2][1]["event"]["id"]

    status, refused = send(
        {
            "kind": "action",
            "widget": "when",
            "verb": "pick",
            "detail": {"value": ["now"]},
            "answered": True,
            "attempt": "pick-from-before",
        }
    )
    assert (status, refused["final"]) == (400, True)
    assert refused["findings"][0]["code"] == "unknown-revision"

    said = [
        (event["kind"], event["revision"], event.get("parent"), event["text"])
        for event in event_model.read_events(page_dir)
        if event["author"] == "user"
    ]
    assert said == [
        ("comment", 1, None, comment["text"]),
        ("comment", 1, None, reply["text"]),
    ]


def test_a_comparison_view_uses_the_requested_log_boundary(server, page_dir):
    """A version diff compares with the state the live DOM has actually applied.

    Later writes may land while its immutable base document is loading. The on-demand
    view therefore names the already-observed sequence and projects no event beyond it.
    """
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-group id="delivery-decision" label="When should this ship?"><h3 id="delivery-decision-h">When should this ship?</h3>'
            '<lf-options id="delivery">'
            '<lf-option id="delivery-now">Now</lf-option>'
            '<lf-option id="delivery-later">Later</lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)

    def choose(option, attempt):
        status, body = fetch(
            f"{server}/api/event",
            data=json.dumps(
                {
                    "kind": "action",
                    "revision": 1,
                    "widget": "delivery",
                    "verb": "choose",
                    "detail": {"value": [option]},
                    "attempt": attempt,
                    "answered": True,
                }
            ).encode(),
        )
        assert status == 200, body
        return json.loads(body)["event"]

    first = choose("delivery-now", "attempt-comparison-first")
    choose("delivery-later", "attempt-comparison-later")

    status, body = fetch(f"{server}/api/view?revision=1&through_seq={first['seq']}")

    assert status == 200, body
    document = json.loads(body)["document"]
    assert document["revision"] == 1
    assert document["projection"]["desired"] == [first["id"]]


def test_a_comparison_view_refuses_a_future_log_boundary(server, page_dir):
    stamp_version(page_dir)
    latest = event_model.read_events(page_dir)[-1]["seq"]

    status, body = fetch(f"{server}/api/view?revision=1&through_seq={latest + 1}")

    assert status == 400
    assert json.loads(body) == {
        "error": f"view sequence {latest + 1} is newer than log sequence {latest}"
    }


def test_state_projects_only_the_shown_and_next_revisions(server, page_dir):
    stamp_version(page_dir)
    for version in (2, 3):
        (page_dir / "index.html").write_text(
            PAGE.replace("<title>t</title>", f"<title>v{version}</title>")
        )
        stamp_version(page_dir)

    status, body = fetch(f"{server}/api/state?revision=1")

    assert status == 200, body
    state = json.loads(body)
    assert state["active"]["revision"] == 3
    assert set(state["browser"]["views"]) == {"1", "3"}


def test_a_state_answer_reads_nothing_of_another_page(server, page_dir, monkeypatch):
    """A state answer is the page's own, whether a read asks for it or an accepted
    retry carries it: neither scans the machine's other pages, so a slow or faulty
    neighbour can neither hold this page's writers nor change what it reads."""
    stamp_version(page_dir)
    sent = {
        "kind": "comment",
        "revision": 1,
        "text": "The retry has already landed.",
        "attempt": "attempt-neighbours-1",
    }
    assert fetch(f"{server}/api/event", data=json.dumps(sent).encode())[0] == 200

    def neighbours(_directory):
        raise AssertionError("a state answer scanned the machine's other pages")

    monkeypatch.setattr(presence_model, "neighbor_reading", neighbours)
    status, body = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
    assert status == 200, body
    status, body = fetch(f"{server}/api/state")
    assert status == 200, body


def test_a_state_fault_after_append_leaves_the_attempt_retryable(
    server, page_dir, monkeypatch
):
    """The log receipt settles an uncertain POST when its state response failed."""
    stamp_version(page_dir)
    sent = {
        "kind": "comment",
        "revision": 1,
        "text": "The write landed before its response failed.",
        "attempt": "attempt-state-fault-001",
    }
    original_state = served_page.read_served_page

    def fail_state(*_args, **_kwargs):
        raise RuntimeError("state response failed")

    monkeypatch.setattr(served_page, "read_served_page", fail_state)
    status, body = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
    assert status == 500
    assert json.loads(body) == {
        "ok": False,
        "attempt": sent["attempt"],
        "error": "RuntimeError: state response failed",
    }
    accepted = [
        event
        for event in event_model.read_events(page_dir)
        if event.get("attempt") == sent["attempt"]
    ]
    assert len(accepted) == 1

    monkeypatch.setattr(served_page, "read_served_page", original_state)
    status, body = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
    assert status == 200
    receipt = next(
        event
        for event in json.loads(body)["state"]["events"]
        if event.get("attempt") == sent["attempt"]
    )
    assert receipt["id"] == accepted[0]["id"]
    assert (
        len(
            [
                event
                for event in event_model.read_events(page_dir)
                if event.get("attempt") == sent["attempt"]
            ]
        )
        == 1
    )


def test_a_fault_before_the_event_body_is_read_answers_in_the_doors_shape(
    server, page_dir, monkeypatch
):
    """A host's page selection runs before the body is read, and a fault there is
    still the door's 500, which names no attempt because none was read."""
    stamp_version(page_dir)

    def fail_selection(_endpoint):
        raise RuntimeError("selection failed")

    monkeypatch.setattr(http_model.PageEndpoint, "_select_page", fail_selection)
    sent = {"kind": "comment", "revision": 1, "text": "Hi", "attempt": "attempt-1"}
    status, body = fetch(f"{server}/api/event", data=json.dumps(sent).encode())
    assert status == 500
    assert json.loads(body) == {"ok": False, "error": "RuntimeError: selection failed"}


def test_a_refusal_from_corrupt_page_state_is_an_answered_fault(server, page_dir):
    """A helper the server shares with the command line refuses corrupt state
    rather than exiting, so the request boundary answers it like any fault."""
    stamp_version(page_dir)
    name = files_model.revision_name(page_dir, 1)
    shutil.rmtree(page_dir / "revisions")
    with fresh_process():
        status, body = fetch(f"{server}/api/state")
    assert status == 500
    assert f"it lacks the files of {name}" in json.loads(body)["error"]


def test_server_validates_an_action_against_its_version_and_widget(server, page_dir):
    board = vocabulary_model.load_registry(page_dir)["lf-board"]["example"]
    stamp_version(page_dir)
    (page_dir / "index.html").write_text(
        FLOW_PAGE.replace("</section>", board + "\n</section>")
    )
    stamp_version(page_dir)

    invalid = [
        (
            {
                "kind": "action",
                "revision": 1,
                "widget": "feeder-board",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "0i"},
            },
            ("unknown-sender", None),
        ),
        (
            {
                "kind": "action",
                "revision": 2,
                "widget": "flow",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "0i"},
            },
            ("undeclared-verb", None),
        ),
        (
            {
                "kind": "action",
                "revision": 2,
                "widget": "feeder-board",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-doing", "rank": 0},
            },
            ("invalid-detail", "/rank"),
        ),
        (
            {
                "kind": "action",
                "revision": 2,
                "widget": "feeder-board",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "10"},
            },
            ("invalid-detail", "/rank"),
        ),
    ]
    before = len(event_model.read_events(page_dir))
    for event, expected in invalid:
        status, body = fetch(f"{server}/api/event", data=json.dumps(event).encode())
        assert status == 400, event
        found = refused_on(body)
        assert (found.code, found.values.get("field")) == expected
    assert len(event_model.read_events(page_dir)) == before

    # The page may have advanced since the gesture, so resolve the sender from
    # the action's own published version rather than the newest document.
    valid = {
        "kind": "action",
        "revision": 2,
        "widget": "feeder-board",
        "verb": "move",
        "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "0i"},
    }
    assert fetch(f"{server}/api/event", data=json.dumps(valid).encode())[0] == 200


@pytest.mark.parametrize(
    ("declarations", "message"),
    [
        ("{broken", "must be a JSON object"),
        (
            json.dumps(
                {
                    "lf-board": {
                        "attributes": {},
                    }
                }
            ),
            "'description' is a required property",
        ),
    ],
)
def test_server_preserves_the_active_vocabulary_when_candidate_registry_is_broken(
    server, page_dir, declarations, message
):
    """A corrupt candidate cannot take away the active revision's event vocabulary."""
    stamp_version(page_dir)
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "registry.json").write_text(declarations)

    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {
                "kind": "action",
                "revision": 1,
                "widget": "feeder-board",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "0i"},
            }
        ).encode(),
    )
    assert status == 400, body
    assert refused_on(body).code == "unknown-sender"
    assert not [e for e in event_model.read_events(page_dir) if e["kind"] == "action"]
    status, state = fetch(f"{server}/api/state")
    assert status == 200
    assert message in json.loads(state)["source_error"]


def test_server_resolves_actions_from_agent_thread_widgets(server, page_dir):
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "c1",
            "author": "user",
            "revision": 1,
            "text": "pick one",
        },
    )
    reply = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c1"),
            "--text",
            (
                "Pick one:\n\n"
                '<lf-group id="thread-pick-decision" label="Which option?">\n<h3 id="thread-pick-decision-h">Which option?</h3>'
                '<lf-options id="thread-pick">'
                '<lf-option id="thread-a" label="A"><strong>A</strong></lf-option>'
                "</lf-options></lf-group>"
                '<lf-sample id="sample">'
                '<lf-options id="exhibited-pick">'
                '<lf-option id="exhibited-a" label="A"><strong>A</strong></lf-option>'
                "</lf-options></lf-sample>"
            ),
        ],
    )
    assert reply.exit_code == 0, reply.output
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": "c1",
            "revision": 1,
            "text": '<lf-options id="text-pick"></lf-options>',
        },
    )

    choose = {
        "kind": "action",
        "revision": 1,
        "verb": "choose",
        "detail": {"value": ["thread-a"]},
        "answered": True,
    }
    status, _ = fetch(
        f"{server}/api/event",
        data=json.dumps({**choose, "widget": "thread-pick"}).encode(),
    )
    assert status == 200
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {
                **choose,
                "widget": "exhibited-pick",
                "detail": {"value": ["exhibited-a"]},
            }
        ).encode(),
    )
    assert status == 400
    assert refused_on(body).code == "quoted-widget"
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps({**choose, "widget": "text-pick"}).encode(),
    )
    assert status == 400
    assert refused_on(body).code == "unknown-sender"


def test_every_kind_of_user_move_is_named_in_eight_characters(server, page_dir):
    """An id is something the agent reads back and retypes. One user comment
    shows the agent its id five times over and is answered with `leaf thread reply <answer.ref>
    <id>`, so an id is eight hex characters. No kind is carved out of that: an
    id a harness keys an operation on is unique within this page either way, so the
    harness pairs it with the page rather than being handed a wider id and left to
    assume it is distinctive on its own."""
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "</section>",
            '<lf-group id="worker-decision" label="What next?"><h3 id="worker-decision-h">What next?</h3>'
            '<lf-options id="worker">'
            '<lf-option id="worker-restart">Restart the worker</lf-option>'
            '<lf-option id="worker-park">Park it</lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)

    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {"kind": "comment", "revision": 1, "text": "Which worker restarts?"}
        ).encode(),
    )
    assert status == 200, body
    comment = event_model.read_events(page_dir)[-1]

    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {
                "kind": "action",
                "revision": 1,
                "widget": "worker",
                "verb": "choose",
                "detail": {"value": ["worker-restart"]},
                "answered": True,
            }
        ).encode(),
    )
    assert status == 200, body
    action = event_model.read_events(page_dir)[-1]

    assert comment["kind"] == "comment" and action["kind"] == "action"
    assert re.fullmatch(r"[0-9a-f]{8}", comment["id"]), comment["id"]
    assert re.fullmatch(r"[0-9a-f]{8}", action["id"]), action["id"]


def test_event_ids_are_unique_within_the_log_whatever_the_mint_returns(
    page_dir, monkeypatch
):
    """Width is not what makes an id unique here — the append lease is. The mint
    re-rolls a candidate this log already holds instead of raising or writing a
    second event under one identity, and a caller who supplies a used id is
    refused rather than letting one receipt settle two events."""
    minted = iter(["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"])
    widths = []

    def token_hex(width):
        widths.append(width)
        return next(minted)

    monkeypatch.setattr(event_model.secrets, "token_hex", token_hex)
    first = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "first"}
    )
    second = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "second"}
    )

    assert widths == [4, 4, 4]
    assert (first["id"], second["id"]) == ("aaaaaaaa", "bbbbbbbb")
    with pytest.raises(ValueError, match=r"event ids already exist"):
        append_carried_log_record(
            page_dir,
            {"id": first["id"], "kind": "comment", "author": "user", "text": "third"},
        )


def test_a_stated_host_restates_the_address_and_nothing_else(page_dir):
    """--host is the recovery for an unroutable name, and the record's other
    facts restate nothing: dropping them re-derived the exact port an open tab
    polls and demoted the persistent lifetime to the recovering session's."""
    write_record(
        page_dir / "service.json",
        {
            "host": "10.0.0.5",
            "bind": "10.0.0.5",
            "port": 41234,
            "enabled": False,
            "lifetime": "persistent",
        },
    )
    access = server_model.page_access(page_dir, "box.tailnet.example")
    assert access["host"] == "box.tailnet.example" and access["bind"] == "::"
    assert access.get("port") == 41234
    assert access.get("lifetime") == "persistent"


def test_the_page_reports_its_own_errors_to_the_watcher(server, page_dir, sessionless):
    """kind "error" through the browser door: the page's runtime reporting a
    live-session fault. Stamped author "page" (the machine speaking, not the
    user), heard by the watcher beside comments and reports, acknowledged
    through the same cursor — and never counted in the user's pending, since
    a broken page is the agent's debt."""
    stamp_version(page_dir)
    status, _ = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {"kind": "error", "revision": 1, "text": "widget lf-x failed to load"}
        ).encode(),
    )
    assert status == 200
    events = event_model.read_events(page_dir)
    error = events[-1]
    assert error["kind"] == "error" and error["author"] == "page"
    assert error in transaction_model.unacknowledged(events, 0)
    assert presence_model.presence(page_dir, events)["user_unacknowledged"] == 0
    delivered = CliRunner().invoke(cli_model.cli, ["wait", str(page_dir)])
    assert delivered.exit_code == 0, delivered.output
    delivery = json.loads(delivered.output)
    result = CliRunner().invoke(cli_model.cli, ["delivery", "ack", delivery["id"]])
    # The page error was an acknowledgeable target, so the cursor moved.
    assert result.exit_code == 0, result.output
    assert acknowledged_through(page_dir) == error["seq"]


def test_the_news_names_the_state_reading_and_says_each_change(server, page_dir):
    """The stream names the same view as state without carrying its log, and says each
    change to it as the page's server hears of it.

    A source save moves the reading before anything activates it. The state read that
    prompts makes the revision, and the stream then names that read's reading, so the
    tab reads once."""
    stamp_version(page_dir)
    with news_stream(server) as events:

        def said():
            return next(data for name, data in events if name == "news")["reading"]

        def says(reading):
            """Read the stream until it names `reading`. A look that lands in the
            middle of a write can name a reading in between (`LivePage.news`)."""
            while said() != reading:
                pass

        first = said()
        assert first == json.loads(fetch(f"{server}/api/state")[1])["reading"]
        append_carried_log_record(
            page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "News."},
        )
        commented = json.loads(fetch(f"{server}/api/state")[1])["reading"]
        assert commented != first
        says(commented)

        (page_dir / "index.html").write_text(PAGE.replace("<p>", "<p>Revised. ", 1))
        assert said() != commented
        revised = json.loads(fetch(f"{server}/api/state")[1])
        assert revised["active"]["revision"] == 2
        says(revised["reading"])


def test_the_news_says_a_change_while_the_page_s_transaction_is_held(server, page_dir):
    """A state read holds the page's transaction while it reads the whole log, for
    seconds on a large page. A stream that waited for it would hold back every tab's
    news of anything else meanwhile, so the stream names a source saved while the
    transaction is held."""
    stamp_version(page_dir)
    with news_stream(server) as events:
        before = next(events)[1]["reading"]
        with transaction_model.PageTransaction(page_dir):
            (page_dir / "index.html").write_text(PAGE.replace("<p>", "<p>Revised. ", 1))
            assert next(events)[1]["reading"] != before


def test_another_pages_change_moves_only_the_pages_reading(server, page_dir):
    """A page's reading is its own. Another page arriving, or its agent starting
    work, leaves this page's news reading and state as they were and moves only the
    list of other pages, so an open tab hears the new list and never reads its own
    state again."""
    stamp_version(page_dir)
    with news_stream(server, pages=True) as events:
        opened = dict([next(events), next(events)])
        reading = opened["news"]["reading"]
        alone = opened["pages"]
        assert alone["pages"] == []

        neighbor = cleanup_model.state_home() / "pages" / "neighbor"
        neighbour_page(neighbor, title="Neighbor")
        name, arrived = next(events)
        assert name == "pages"
        assert arrived["reading"] != alone["reading"]
        [row] = arrived["pages"]
        assert row["title"] == "Neighbor"

        record_claim(neighbor)
        declare_work(neighbor, "measuring")
        page_publisher(neighbor, "fixture-server").refresh()
        # A look between the claim and the listing can say the claimed page first.
        while True:
            name, working = next(events)
            assert name == "pages"
            if working["pages"][0]["activity"].get("detail") == "measuring":
                break
        assert working["reading"] not in (alone["reading"], arrived["reading"])
    assert news(server)["news"]["reading"] == reading
    assert json.loads(fetch(f"{server}/api/state")[1])["reading"] == reading


def test_sample_hides_other_live_pages(server, page_dir):
    """A live sample answers with wildcard CORS under a scoped capability URL, so its
    neighbor endpoints report no other live pages even when the host has some."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>",
            '<template id="practice" data-sample><h1>Practice</h1></template></main>',
        )
    )
    stamp_version(page_dir)
    neighbor = cleanup_model.state_home() / "pages" / "neighbor"
    neighbour_page(neighbor, title="Neighbor")
    assert news(server, pages=True)["pages"]["pages"]

    status, raw = fetch(
        f"{server}/api/samples",
        data=b'{"template":"practice"}',
        headers={"Leaf-View-Revision": "1"},
    )
    assert status == 200, raw
    child = server + json.loads(raw)["url"].rstrip("/")
    assert news(child, pages=True, token=None)["pages"]["pages"] == []


def test_admitted_event_nudges_page_listing_publisher_immediately(
    page_dir, monkeypatch
):
    """Admitting a browser event wakes `PageListingPublisher` immediately instead of
    waiting for the next presence-cache tick."""
    stamp_version(page_dir)
    monkeypatch.setattr(publisher_model, "PRESENCE_CACHE_S", threading.TIMEOUT_MAX)
    temporary = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    try:
        publisher = page_publisher(page_dir, temporary.httpd.server_id)
        temporary.httpd.on_admitted = publisher.nudge
        threading.Thread(target=publisher.run, daemon=True).start()
        wait_for(
            lambda: listings_model.read_page_listing(publisher.path),
            bool,
            failure="PageListingPublisher never wrote its initial page listing",
        )
        status, raw = fetch(
            f"{temporary.origin}/api/event",
            data=json.dumps(
                {"kind": "comment", "revision": 1, "text": "Flush now"}
            ).encode(),
        )
        assert status == 200, raw
        wait_for(
            lambda: listings_model.read_page_listing(publisher.path),
            lambda reading: reading and reading[2]["threads"]["open"] == 1,
            failure="PageListingPublisher did not wake after admitted browser event",
        )
    finally:
        temporary.close()


def test_unchanged_presence_observation_is_shared_and_file_changes_refresh_it(
    page_dir, monkeypatch
):
    """Several freshness reads share one presence observation until the page moves.

    The cache is a reading cache, not a second authority: rewriting a page-owned
    file invalidates it immediately, while a repeated quiet read takes no fresh
    observation of the processes and leases behind it.
    """
    # The cache's two-second age would expire it on a slow machine; age isn't the
    # subject here.
    monkeypatch.setattr(presence_model, "PRESENCE_CACHE_S", STATED_TIMEOUT)
    real_live_facts = presence_model.live_facts
    calls = 0

    def counted_live_facts(*args, **kwargs):
        nonlocal calls
        calls += 1
        return real_live_facts(*args, **kwargs)

    monkeypatch.setattr(presence_model, "live_facts", counted_live_facts)

    def reading():
        files = page_inputs.page_reading(page_dir)
        return presence_model.presence_reading(page_dir, files)

    first = reading()
    assert reading() == first
    assert calls == 1

    declare(page_dir)
    refreshed = reading()
    assert refreshed == first
    assert calls == 2


def test_neighbors_read_only_compact_canonical_output(page_dir, monkeypatch):
    """A neighbor scan costs a small listing read, never source or a fold.

    The publication carries real owed-move counts. Changing a declaration alone
    cannot change that delivered listing, and another server cannot inherit it.
    """
    neighbor = cleanup_model.state_home() / "pages" / "canonical"
    neighbour_page(neighbor, title="Canonical neighbor")
    record_claim(neighbor, id="neighbor", cwd="/work/neighbor")
    declare(neighbor)
    declare_work(neighbor, "measuring", ts=cleanup_model.now_iso())
    append_carried_log_record(
        neighbor, {"kind": "comment", "author": "user", "text": "why?"}
    )
    publisher = page_publisher(neighbor, "fixture-server")
    publisher.refresh()
    activity = activity_reading(neighbor)
    assert activity["detail_source"] is not None
    expected = listings_model.compact_activity(activity)

    def no_fold(*_args, **_kwargs):
        pytest.fail("a neighbor scan folded another page")

    monkeypatch.setattr(served_service.PageStateService, "page_listing", no_fold)
    monkeypatch.setattr(artifact_model, "read_revision", no_fold)
    monkeypatch.setattr(vocabulary_model, "read_revision", no_fold)
    monkeypatch.setattr(event_model, "read_events", no_fold)
    [row] = presence_model.other_pages(page_dir)
    assert row["activity"] == expected
    assert "detail_source" not in row["activity"]
    assert "answers" not in row["activity"]
    assert row["activity"]["counts"]["undelivered"] == 1
    assert row["session_cwd"] == "/work/neighbor"
    declare(neighbor)
    assert presence_model.other_pages(page_dir) == [row]
    # A listing of another server than the one holding the lease reads as none.
    record = files_model.read_json(publisher.path)
    cleanup_model.write_json(publisher.path, {**record, "server_id": "replaced"})
    assert presence_model.other_pages(page_dir) == []


def test_a_page_another_leaf_serves_is_listed_by_what_this_one_can_read(page_dir):
    """Any Leaf may have written a neighbour's listing and its service record. The page
    stays listed, a field this Leaf can't read taking its default and the rest keeping
    their values. A listing this Leaf reads no address from costs no other page its
    row."""

    def neighbour(title, change):
        neighbor = cleanup_model.state_home() / "pages" / title.replace(" ", "-")
        neighbour_page(neighbor, title=title)
        path = listings_model.page_listing_path(neighbor)
        record = files_model.read_json(path)
        path.write_text(json.dumps(change(record)))
        service = server_model.SERVICE.file(neighbor / "service.json")
        service.rename(service.with_name("service@999.json"))
        return record

    same = neighbour("A same", lambda record: record)
    neighbour(
        "B lacks",
        lambda record: {
            k: v for k, v in record.items() if k not in ("session_cwd", "activity")
        },
    )
    neighbour(
        "C retypes",
        lambda record: {
            **record,
            "agent": ["Claude"],
            "activity": {**record["activity"], "state": "dreaming"},
            "threads": {"open": 4, "unread": "some"},
        },
    )
    neighbour(
        "D adds",
        lambda record: {
            **record,
            "weather": "fair",
            "threads": {**record["threads"], "open": 4, "muted": 1},
        },
    )
    neighbour(
        "E has no address",
        lambda record: {k: v for k, v in record.items() if k != "url"},
    )
    neighbour("F has no object", lambda _record: ["a", "list"])
    junk = cleanup_model.state_home() / "pages" / "junk"
    neighbour_page(junk, title="G is no JSON")
    listings_model.page_listing_path(junk).write_text("{")

    rows = {row["title"]: row for row in presence_model.other_pages(page_dir)}
    assert [*rows] == ["A same", "B lacks", "C retypes", "D adds"]
    published = {k: v for k, v in same.items() if k not in ("page", "server_id")}
    key = cleanup_model.page_key(Path(same["page"]))
    assert rows["A same"] == {**published, "page_key": key}
    unread = listings_model.DEFAULTS
    assert rows["B lacks"]["session_cwd"] == unread["session_cwd"]
    assert rows["B lacks"]["activity"] == unread["activity"]
    assert rows["B lacks"]["questions"] == same["questions"]
    for name in ("agent", "activity", "threads"):
        assert rows["C retypes"][name] == unread[name]
    assert rows["C retypes"]["session_cwd"] == same["session_cwd"]
    assert rows["D adds"]["threads"]["open"] == 4


def test_a_pages_own_listing_publications_do_not_rescan_its_neighbors(
    page_dir, monkeypatch
):
    """A local writer publishes its listing, which is not this page's neighbor input.

    The real producer changes compact activity after status transitions. Twenty
    own publications must reuse the neighbor observation; another producer's
    changed listing must invalidate it immediately and preserve its new content.
    """
    neighbor = cleanup_model.state_home() / "pages" / "listing-neighbor"
    neighbour_page(neighbor, title="Neighbor")
    own = page_publisher(page_dir, "own-server")
    own.refresh()
    # Twenty rounds can outlast the cache's two-second age on a slow machine; age
    # isn't the subject here.
    monkeypatch.setattr(presence_model, "PRESENCE_CACHE_S", STATED_TIMEOUT)
    calls = []
    read = presence_model.other_pages

    def observe(page):
        calls.append(page)
        return read(page)

    monkeypatch.setattr(presence_model, "other_pages", observe)
    presence_model.neighbor_reading(page_dir)
    for n in range(20):
        declare(page_dir)
        own.refresh()
        row = own.path
        record = files_model.read_json(row)
        # Give every pass a concrete changed canonical producer publication.
        cleanup_model.write_json(row, {**record, "title": f"Own {n}"})
        presence_model.neighbor_reading(page_dir)
    assert len(calls) == 1
    changed = listings_model.page_listing_path(neighbor)
    record = files_model.read_json(changed)
    cleanup_model.write_json(
        changed,
        {**record, "title": "Changed neighbor"},
    )
    [row] = presence_model.neighbor_reading(page_dir)
    assert row["title"] == "Changed neighbor"
    assert len(calls) == 2


def _write_page_listing(path, page):
    cleanup_model.write_json(
        path,
        {
            "page": str(page),
            "server_id": "fixture-server",
            "url": "http://127.0.0.1:1/",
            **served_page_listing(PAGE),
        },
    )


def test_neighbor_discovery_needs_no_native_subscription(
    page_dir, tmp_path, monkeypatch
):
    """A short-lived reader sees new listings even when native watches cannot start."""
    from leaf.log import file_changes

    def no_watcher(*_args, **_kwargs):
        raise RuntimeError("native watch unavailable")

    monkeypatch.setattr(file_changes._Native, "schedule", no_watcher)
    rows = cleanup_model.state_home() / listings_model.PAGE_LISTINGS_DIR
    assert not rows.exists()
    assert presence_model.neighbor_candidates() == ()
    neighbor = tmp_path / "new-neighbor"
    neighbour_page(neighbor, title="New neighbor")
    assert presence_model.neighbor_candidates()
    second = tmp_path / "second"
    _write_page_listing(rows / "second.json", second)
    assert second in [page for page, *_ in presence_model.neighbor_candidates()]


def test_a_page_listing_ages_at_the_canonical_deadline_and_recovers_after_cache_loss(
    page_dir, monkeypatch
):
    """Clock-only aging uses the activity's own deadline, with no file or live change.

    Quiet checks retain the delivered listing without folding again; deleting this
    output regenerates it from the page, leaving the canonical inputs untouched.
    """
    now = datetime.now().astimezone().replace(microsecond=0)
    stamp = (now - activity_model.WORKING_GRACE + timedelta(seconds=1)).isoformat()
    record_claim(page_dir, ts=stamp, turn_opened=stamp)
    declare(page_dir, ts=stamp)
    declare_work(page_dir, "measuring", ts=stamp)
    lease_path = leases_model.waiter_lease_path(page_dir, "s1")
    assert lease_path is not None
    waiter = leases_model.take_wait_lease(lease_path)
    publisher = page_publisher(page_dir, "clock-server")
    monkeypatch.setattr(
        publisher_model,
        "time",
        SimpleNamespace(monotonic=time.monotonic, time=lambda: now.timestamp()),
    )
    monkeypatch.setattr(served_context, "now_iso", lambda: now.isoformat())
    row = publisher.path
    try:
        publisher.refresh()
        first = json.loads(row.read_text())
        assert first["activity"]["state"] == "running"
        assert (
            first["activity"]["next_transition_at"]
            == (now + timedelta(seconds=1)).isoformat()
        )
        stamp_before = row.stat().st_mtime_ns
        original_read = publisher.service.page_listing
        monkeypatch.setattr(
            publisher.service,
            "page_listing",
            lambda: pytest.fail("a quiet look refolded the page"),
        )
        publisher.refresh()
        assert row.stat().st_mtime_ns == stamp_before
        monkeypatch.setattr(publisher.service, "page_listing", original_read)
        now += timedelta(seconds=2)
        publisher.refresh()
        aged = json.loads(row.read_text())
        assert (
            aged["activity"]["presence"],
            aged["activity"]["state"],
            aged["activity"]["reason"],
        ) == ("here", "waiting", None)
        assert aged["activity"]["next_transition_at"] is None
        row.unlink()
        publisher.refresh()
        assert json.loads(row.read_text()) == aged
    finally:
        leases_model.release_lease(waiter)


def test_a_reader_on_another_device_is_sent_compressed_files(page_dir):
    """On a phone's line most of a page's wait is its weight. On this machine it would
    be the compression."""
    assert revisioning_model.activate_source(page_dir).revision is not None
    bound = http_model.page_endpoint(page_dir, TOKEN)

    def endpoint_for(address):
        def endpoint(request, server):
            request.scope["client"] = (address, 50000)
            return bound(request, server)

        return endpoint

    answers = {}
    for address in ("127.0.0.1", "192.0.2.7"):
        httpd = hosting_model.LeafHTTPServer(("127.0.0.1", 0), endpoint_for(address))
        with running_http_server(httpd):
            url = f"http://127.0.0.1:{httpd.server_address[1]}/registry.json?t={TOKEN}"
            request = urllib.request.Request(url, headers={"Accept-Encoding": "gzip"})
            with urllib.request.urlopen(request) as answer:
                answers[address] = answer.headers["Content-Encoding"], answer.read()
    here, away = answers.values()
    assert (here[0], away[0]) == (None, "gzip")
    assert gzip.decompress(away[1]) == here[1]


def test_server_shutdown_stops_an_idle_serving_loop(page_dir):
    """An idle server stops on request rather than outliving the call."""
    httpd = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0), http_model.page_endpoint(page_dir, TOKEN)
    )
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    try:
        thread.start()
        httpd.shutdown()
        thread.join(timeout=STATED_TIMEOUT)
        assert not thread.is_alive()
    finally:
        if thread.is_alive():
            httpd.shutdown()
            thread.join(timeout=STATED_TIMEOUT)
        httpd.server_close()


def test_temporary_server_close_waits_for_delayed_start(page_dir, monkeypatch):
    """Closing after start must join a serving loop that has not been scheduled yet."""
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN)
    release = threading.Event()
    entered = threading.Event()
    errors = []
    serve_forever = server.httpd.serve_forever
    shutdown = server.httpd.shutdown

    def delayed_serve():
        # The thread is alive but has not reached the loop, which is the window
        # close() has to survive.
        release.wait()
        entered.set()
        serve_forever()

    def release_at_shutdown():
        release.set()
        shutdown()

    monkeypatch.setattr(server.httpd, "serve_forever", delayed_serve)
    monkeypatch.setattr(server.httpd, "shutdown", release_at_shutdown)
    monkeypatch.setattr(threading, "excepthook", lambda error: errors.append(error))
    try:
        server.start()
        server.close()
    finally:
        release.set()
        server.close()
    # Reached the loop, and close() returned only once that loop had finished.
    assert entered.is_set()
    assert server._thread is not None
    assert not server._thread.is_alive()
    assert errors == []
    assert not server.running
    assert server.httpd.fileno() == -1


def test_temporary_server_close_waits_for_active_request(page_dir, monkeypatch):
    """A page cannot be reused until every request against it has finished."""
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN)
    entered = threading.Event()
    release = threading.Event()
    closed = threading.Event()
    joining = threading.Event()
    responses = []
    errors = []
    original_get = http_model.PageEndpoint._get

    def join_requests(*args, **kwargs):
        if not joining.is_set():
            assert server._thread is not None
            assert server._thread.is_alive()
            joining.set()
        # Expire any proposed wall deadline while the request is still held. A
        # completion join waits for the request whatever the scheduling speed.
        bounded = bool(args) or kwargs.get("timeout") is not None
        if bounded:
            native_join(timeout=0)
        else:
            native_join()
        assert server._thread is not None
        assert not server._thread.is_alive(), "close's join ended before its requests"

    def delayed_get(endpoint):
        entered.set()
        release.wait()
        cleanup_model.write_json(page_dir / "request-finished.json", {"done": True})
        return original_get(endpoint)

    def request():
        responses.append(fetch(f"{server.origin}/api/state"))

    def close():
        try:
            server.close()
            closed.set()
        except Exception as error:
            errors.append(error)

    monkeypatch.setattr(http_model.PageEndpoint, "_get", delayed_get)
    requester = threading.Thread(target=request, daemon=True)
    closer = threading.Thread(target=close, daemon=True)
    try:
        server.start()
        requester.start()
        assert entered.wait(STATED_TIMEOUT), "the server did not accept the request"
        assert server._thread is not None
        native_join = server._thread.join
        monkeypatch.setattr(server._thread, "join", join_requests)
        closer.start()
        assert joining.wait(STATED_TIMEOUT), "close never joined its active request"
        assert not closed.is_set(), "close returned with a request still active"
        release.set()
        closer.join(timeout=STATED_TIMEOUT)
        requester.join(timeout=STATED_TIMEOUT)
    finally:
        release.set()
        server.close()
    assert not closer.is_alive()
    assert not requester.is_alive()
    assert errors == []
    assert len(responses) == 1 and responses[0][0] == 200
    assert files_model.read_json(page_dir / "request-finished.json") == {"done": True}


def test_temporary_server_close_is_bounded_by_an_idle_connection(page_dir):
    """An accepted client that then says nothing cannot park a threaded server close.

    A keep-alive connection the server has already answered on is an accepted socket
    with nothing left to read, which is the shape a close has to be bounded against:
    the answered request proves the server holds it.
    """
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN)
    closed = threading.Event()

    def close():
        server.close()
        closed.set()

    closer = threading.Thread(target=close, daemon=True)
    client = None
    closer_started = False
    try:
        server.start()
        client = http.client.HTTPConnection(
            "127.0.0.1", server.port, timeout=STATED_TIMEOUT
        )
        client.request("GET", f"/api/state?t={TOKEN}")
        answered = client.getresponse()
        answered.read()
        assert answered.status == 200, "the server did not accept the connection"
        closer.start()
        closer_started = True
        assert closed.wait(timeout=STATED_TIMEOUT), (
            "an idle connection prevented server close"
        )
    finally:
        if client is not None:
            client.close()
        if closer_started:
            closer.join(timeout=STATED_TIMEOUT)
        else:
            server.close()
    assert not closer.is_alive()


def test_temporary_server_close_drops_a_client_that_stops_sending(
    page_dir, monkeypatch
):
    """A client that stops partway through its request cannot hold a close open.

    Its route waits for bytes that never come. Once the grace a stop gives its
    clients has passed, the server drops the connection, the route ends as
    disconnected, and close returns having waited for it. The grace is zero here, so
    the drop is due on the stop's first poll.
    """
    monkeypatch.setattr(hosting_model, "STOP_GRACE_SECONDS", 0)
    reading = threading.Event()
    read_body = http_model.PageEndpoint.read_body

    def reading_body(endpoint, limit):
        reading.set()
        return read_body(endpoint, limit)

    monkeypatch.setattr(http_model.PageEndpoint, "read_body", reading_body)
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    closer = threading.Thread(target=server.close, daemon=True)
    client = socket.create_connection(("127.0.0.1", server.port))
    try:
        client.sendall(
            (
                f"POST /api/event?t={TOKEN} HTTP/1.1\r\n"
                f"Host: 127.0.0.1:{server.port}\r\nOrigin: {server.origin}\r\n"
                "Content-Type: application/json\r\nContent-Length: 100\r\n\r\n{"
            ).encode()
        )
        assert reading.wait(STATED_TIMEOUT), "the route never began reading the body"
        closer.start()
        closer.join(timeout=STATED_TIMEOUT)
        assert not closer.is_alive(), "close waited on a client that stopped sending"
        client.settimeout(STATED_TIMEOUT)
        try:
            ended = client.recv(1) == b""
        except ConnectionResetError:
            ended = True
        assert ended, "the server kept the stalled client's connection"
    finally:
        client.close()
        if closer.is_alive():
            closer.join(timeout=STATED_TIMEOUT)
        server.close()


def test_temporary_server_close_asks_a_connection_made_as_it_stops(
    page_dir, monkeypatch
):
    """A connection the listener accepted before the stop, which asyncio makes only
    after the stop has asked the others to finish, is asked too.

    A browser's preconnect is such a connection: it says nothing, so nothing else
    would end it before the grace a stop gives its clients. Here its making is held
    until the stop has closed the listener, and the grace outlasts the test's wait,
    so close returns only if the stop asks it.
    """
    from uvicorn.protocols.http.h11_impl import H11Protocol

    monkeypatch.setattr(hosting_model, "STOP_GRACE_SECONDS", 2 * STATED_TIMEOUT)
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    connection_made = H11Protocol.connection_made
    made = threading.Event()

    def made_once_stopping(protocol, transport):
        loop = asyncio.get_running_loop()

        def make():
            if any(listener.is_serving() for listener in server.httpd._uvicorn.servers):
                loop.call_soon(make)
                return
            connection_made(protocol, transport)
            made.set()

        server.httpd.shutdown()
        make()

    monkeypatch.setattr(H11Protocol, "connection_made", made_once_stopping)
    closer = threading.Thread(target=server.close, daemon=True)
    client = socket.create_connection(("127.0.0.1", server.port))
    try:
        assert made.wait(STATED_TIMEOUT), "the server never made the connection"
        closer.start()
        closer.join(timeout=STATED_TIMEOUT)
        assert not closer.is_alive(), "a connection made during the stop held it open"
        client.settimeout(STATED_TIMEOUT)
        assert client.recv(1) == b"", "the server left the connection open"
    finally:
        client.close()
        if closer.is_alive():
            closer.join(timeout=STATED_TIMEOUT)
        server.close()


def test_temporary_server_answers_a_connection_opened_before_its_request(page_dir):
    """A connection that waits before speaking is a browser preconnecting, not a
    socket that will never speak.

    A one-second read deadline on every connection, bounding the close, cannot tell
    those two apart. Chromium opens sockets ahead of need
    and writes real requests onto them later, and a request written onto a connection
    the server had already closed is dropped with no response, no console entry and no
    error: in a page that reads as a subresource which never arrives and a load event
    which never fires.
    """
    server = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    client = socket.create_connection(("127.0.0.1", server.port))
    try:
        # Longer than a one-second per-connection read deadline, so a server still
        # carrying one has closed this already.
        time.sleep(2)
        client.sendall(f"GET /?t={TOKEN} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".encode())
        client.settimeout(STATED_TIMEOUT)
        answer = client.recv(15)
    finally:
        client.close()
        server.close()
    assert answer.startswith(b"HTTP/1.1 200"), answer


def test_an_answer_goes_out_without_waiting_for_the_one_before_it(page_dir):
    """Each answer is a head and a body in two writes. Unless the connection sends at
    once, the body waits for the browser to acknowledge the head, tens of milliseconds
    that a page's few hundred modules each pay."""
    with hosting_model.TemporaryPageServer(page_dir, token=TOKEN) as server:
        client = http.client.HTTPConnection("127.0.0.1", server.port)
        client.request("GET", f"/?t={TOKEN}")
        assert client.getresponse().read()
        [connection] = server.httpd._uvicorn.server_state.connections
        accepted = connection.transport.get_extra_info("socket")
        assert accepted.getsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY)
        client.close()


def test_a_comment_carrying_line_separators_survives_the_log(server, page_dir):
    """U+2028, U+2029 and U+0085 are legal raw in JSON strings and line breaks to
    splitlines(): unescaped, one pasted separator split an event across "lines",
    every later read of the log raised, and the page read as offline forever."""
    stamp_version(page_dir)
    text = "one\u2028two\u2029three\u0085four"
    status, _ = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "comment", "revision": 1, "text": text}).encode(),
    )
    assert status == 200
    events = [e for e in event_model.read_events(page_dir) if e["kind"] == "comment"]
    assert [e["text"] for e in events] == [text]
    # One physical line per event in `events.jsonl` under any line-splitting reader.
    raw = (page_dir / "events.jsonl").read_text()
    assert raw.splitlines() == raw.rstrip("\n").split("\n")


def test_a_torn_tail_is_isolated_and_the_log_keeps_reading(page_dir):
    """A crash tears an append mid-line. The next append restores the line
    discipline rather than gluing onto the fragment, the fragment's event is
    gone (its sender saw the failure), and the seqs around it hold."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "before"}
    )
    with open(page_dir / "events.jsonl", "a", encoding="utf-8") as f:
        f.write('{"kind": "comm')  # the tear: no trailing newline
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "after"}
    )
    events = event_model.read_events(page_dir)
    assert [e["text"] for e in events] == ["before", "after"]
    assert [e["seq"] for e in events] == [1, 3]  # the torn line keeps its number
    # A tear lands mid-character as easily as mid-line — ensure_ascii=False
    # writes multi-byte UTF-8 — and a strict whole-file decode would raise
    # before any line-level tolerance could reach it.
    with open(page_dir / "events.jsonl", "ab") as f:
        f.write('{"kind": "comment", "text": "café'.encode()[:-1])
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "again"}
    )
    assert [e["text"] for e in event_model.read_events(page_dir)] == [
        "before",
        "after",
        "again",
    ]


def test_a_page_opens_on_the_full_disk_that_refused_an_append(page_dir):
    """A full disk takes part of an append and refuses the rest, which leaves the log as
    it was. The page still opens while the disk is full, since reading it writes
    nothing, and the same words sent again once there is room land once. A limit on the file's size stands for the
    disk: it cuts a write short the same way."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "before"}
    )
    log = page_dir / "events.jsonl"
    sent = {
        "id": "aabb0011",
        "ts": "2026-12-21T00:00:00Z",
        "kind": "comment",
        "author": "user",
        "text": "words " * 40,
    }

    def send():
        with transaction_model.PageTransaction(page_dir) as page:
            page._append_records([sent])

    def texts():
        with transaction_model.PageTransaction(page_dir) as page:
            return [event["text"] for event in page.events]

    unlimited = resource.getrlimit(resource.RLIMIT_FSIZE)
    before = log.read_bytes()
    full = len(before) + 50
    resource.setrlimit(resource.RLIMIT_FSIZE, (full, unlimited[1]))
    try:
        with pytest.raises(OSError):
            send()
        assert log.read_bytes() == before
        assert texts() == ["before"]
        assert log.read_bytes() == before
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, unlimited)
    send()
    assert texts() == ["before", sent["text"]]


def test_a_record_torn_before_its_newline_still_answers_its_retry(page_dir):
    """A crash can tear an append after its record and before its newline. The
    sender saw its send fail and sends the same attempt again, which must find the
    record rather than append it a second time."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "before"}
    )
    torn = {
        "id": "0badc0de",
        "ts": "2026-11-18T12:00:00.000+00:00",
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "torn",
        "attempt": "retried",
    }
    with open(page_dir / "events.jsonl", "ab") as f:
        f.write(event_model.jsonl_line(torn).encode())
    with transaction_model.PageTransaction(page_dir) as page:
        assert event_model.matching_attempt(page.events, torn) == {**torn, "seq": 2}


def test_an_append_that_fails_as_it_syncs_leaves_nothing_in_the_log(
    page_dir, monkeypatch
):
    """The writer is told its records didn't land, so none stands for a retry to
    repeat, though the disk took every byte. Another process that read them before they
    were taken back reads the log as it then stands, however long the next event is."""
    append_event(page_dir, {"kind": "comment", "author": "user", "text": "first"})
    log = page_dir / "events.jsonl"
    before = log.read_bytes()
    reader = event_reader_model.Tail(log)
    reader.read_on()
    real_fsync = event_model.os.fsync

    def sync_then_fail(fd):
        real_fsync(fd)
        assert [event["text"] for event in reader.read_on()] == ["landed"]
        raise OSError("failed after syncing")

    with transaction_model.PageTransaction(page_dir) as page:
        assert len(page.events) == 1
        with monkeypatch.context() as patch:
            patch.setattr(event_model.os, "fsync", sync_then_fail)
            with pytest.raises(OSError, match="failed after syncing"):
                page._append_records(
                    [
                        {
                            "id": "aabb0011",
                            "ts": "2026-12-21T00:00:00Z",
                            "kind": "comment",
                            "author": "user",
                            "text": "landed",
                        }
                    ]
                )
        assert len(page.events) == 1
    assert log.read_bytes() == before
    append_event(page_dir, {"kind": "comment", "author": "user", "text": "next " * 99})
    with pytest.raises(FileNotFoundError):
        reader.read_on()


def test_a_user_without_the_key_reads_and_writes_nothing(server, page_dir):
    """The page is served wherever the SSH session reached this machine, so the
    port is open to whatever else is on that network. Reading is half of it: the
    log outranks the document and takes appends from anyone who can POST."""
    stamp_version(page_dir)

    assert fetch(f"{server}/versions/v1.html", token=None)[0] == 401
    assert fetch(f"{server}/api/state", token=None)[0] == 401
    # Browser document navigations get readable HTML naming `NO_KEY`, while API and
    # non-HTML requests keep the JSON error shape.
    bare_status, bare_body = fetch(f"{server}/", token=None)
    assert (bare_status, json.loads(bare_body)) == (401, {"error": schema_model.NO_KEY})
    html_status, html_body = fetch(
        f"{server}/",
        token=None,
        headers={"Accept": "text/html,application/xhtml+xml,*/*;q=0.8"},
    )
    assert html_status == 401
    assert b"<!doctype html>" in html_body
    assert schema_model.NO_KEY.encode() in html_body
    api_html_status, api_html_body = fetch(
        f"{server}/api/state",
        token=None,
        headers={"Accept": "text/html,*/*;q=0.8"},
    )
    assert (api_html_status, json.loads(api_html_body)) == (
        401,
        {"error": schema_model.NO_KEY},
    )
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {"kind": "comment", "revision": 1, "text": "not mine"}
        ).encode(),
        token=None,
    )
    # A refused key judges no event: it answers in the gate's own shape, without the
    # `final` that would have the browser drop the gesture it is still holding for the
    # moment the user opens the printed link.
    assert (status, json.loads(body)) == (401, {"error": schema_model.NO_KEY})

    # The key gate precedes the body read. A peer that cannot open the page must not
    # get to choose how much a handler allocates or park it waiting for bytes that never
    # arrive merely by declaring a large body before authentication.
    http11 = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0), http_model.page_endpoint(page_dir, TOKEN)
    )
    with running_http_server(http11):
        peer = http.client.HTTPConnection(
            f"127.0.0.1:{http11.server_address[1]}", timeout=STATED_TIMEOUT
        )
        try:
            peer.putrequest("POST", "/api/event")
            peer.putheader("Content-Length", str(1 << 30))
            peer.putheader("Content-Type", "application/json")
            peer.endheaders()
            refused = peer.getresponse()
            refusal = json.loads(refused.read())
        finally:
            peer.close()
    assert (refused.status, refusal) == (401, {"error": schema_model.NO_KEY})
    assert refused.version == 11
    assert refused.getheader("Connection") == "close"
    assert refused.will_close
    assert fetch(f"{server}/versions/v1.html", token="not-the-key")[0] == 401

    assert [
        e for e in event_model.read_events(page_dir) if e["kind"] == "comment"
    ] == []


def test_the_key_notice_gives_a_command_that_prints_a_working_link(
    persistent_server, server, page_dir
):
    """The command runs in the user's own shell, which has no `leaf`. Whoever reaches the
    port sees it, so it shows no address that opens the page with the cookie alone, and
    the host another site brought the request under never gets the key. A temporary
    server has a key of its own, which no command prints."""
    persistent_server(page_dir)
    running = server_model.running_server(page_dir)
    assert running is not None
    key = server_model.host_key()

    def notice_at(origin):
        status, body = fetch(
            f"{origin}/",
            token=None,
            headers={"Accept": "text/html", "Host": "evil.test"},
        )
        assert status == 401
        return body.decode()

    assert "<pre>" not in notice_at(server)
    notice = notice_at(server_model.page_origin(running["host"], running["port"]))
    assert key not in notice
    assert "evil.test" not in notice
    assert server_model.page_root(page_dir, key) not in notice
    shown = re.search("<code>(.*)</code>", notice)
    assert shown is not None
    printed = subprocess.run(
        ["sh", "-c", html.unescape(shown[1])],
        env={"PATH": os.environ["PATH"]},
        capture_output=True,
        text=True,
        check=True,
    )
    link = printed.stdout.strip()
    assert fetch(link, token=None, headers={"Accept": "text/html"})[0] == 200


def test_every_event_door_refusal_is_final_and_read_refusals_name_the_attempt(
    server, page_dir
):
    """`final` is the only word that ends a retry, so a refusal that leaves it out is
    not a refusal the browser can act on: the outbox reads it as an incomplete answer
    and re-posts the same attempt every poll for the life of the tab, with one notice as
    the user's whole explanation. Every one of these is deterministic, so the loop
    never ends.

    The state-dependent refusals are written through `event_rejection`, and this asserts
    the gates in front of them are too: the read-only preview server and each shape gate
    answer in the door's own shape rather than in the shape of whichever branch decided
    them, and each names the attempt it read. The key gate is not among them: it reads
    no event and lasts only until the printed link is opened
    (`test_a_user_without_the_key_reads_and_writes_nothing`). A page's runtime is
    vendored at `page init` and the layer around it moves, so the shape gates are
    reachable by an older page's honest event, not only by a hand-written POST."""
    stamp_version(page_dir)
    attempt = "attempt-for-the-door-x"
    comment = {"kind": "comment", "revision": 1, "text": "hello", "attempt": attempt}

    def nested(levels):
        """An array `levels` deep, so an event holding it is one deeper."""
        value = []
        for _ in range(levels - 1):
            value = [value]
        return value

    active = served_context.active_descriptor(
        page_dir, event_model.read_events(page_dir)
    )
    assert active is not None
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, active["revision"]).document,
        active["revision"],
        url=active["url"],
    )
    preview = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0),
        http_model.page_endpoint(
            page_dir,
            TOKEN,
            page_snapshot=snapshot,
        ),
    )
    with running_http_server(preview):
        refusals = [
            (
                "the preview server",
                403,
                comment,
                TOKEN,
                f"http://127.0.0.1:{preview.server_address[1]}",
            ),
            ("an unknown kind", 400, {**comment, "kind": "nope"}, TOKEN, server),
            ("an unexpected field", 400, {**comment, "widget": "x"}, TOKEN, server),
            ("a field of the wrong type", 400, {**comment, "text": 7}, TOKEN, server),
            (
                "a bad anchor",
                400,
                {**comment, "anchor": {"nothing": "here"}},
                TOKEN,
                server,
            ),
            (
                "a malformed attempt",
                400,
                {**comment, "attempt": "too-short"},
                TOKEN,
                server,
            ),
            # The deepest body the door reads: the field's schema refuses it rather than
            # recursing out of the validation.
            (
                "a field nested to the door's bound",
                400,
                {**comment, "text": nested(http_security_model.MAX_POSTED_DEPTH - 1)},
                TOKEN,
                server,
            ),
            # The one refusal that was always in this shape, here so the loop below is
            # read against a case that could never have failed it.
            (
                "a message the log lacks",
                400,
                {"kind": "resolve", "thread": "gone", "attempt": "resolve-gone"},
                TOKEN,
                server,
            ),
        ]
        for name, wanted, event, token, url in refusals:
            status, body = fetch(
                f"{url}/api/event", data=json.dumps(event).encode(), token=token
            )
            answer = json.loads(body)
            assert (status, answer.get("ok"), answer.get("final")) == (
                wanted,
                False,
                True,
            ), (name, status, answer)
            assert answer.get("attempt") == event["attempt"], (name, answer)
            assert answer.get("error"), (name, answer)
    # These refusals come before the door reads the body as an event, so none can
    # name an attempt. Invalid bytes and syntax earn "invalid JSON"; nesting beyond
    # either the door's bound or the parser's own stack earns the same depth refusal.
    # All are deterministic and final, so the outbox does not retry them forever.
    #
    # Request threads have more C stack than the main thread: Python 3.14 on macOS
    # parses 100,000 levels here but refuses 200,000. One million keeps valid JSON
    # past that stack while its 2 MB body stays below the door's 10 MiB size gate.
    nesting_depth = 1_000_000
    unreadable = [
        (
            "a body that is not UTF-8",
            b'{"kind": "comment", "text": "\xff"}',
            "invalid JSON",
        ),
        ("a body that is not JSON", b"{not json", "invalid JSON"),
        (
            "a body that is not an object",
            b"[1, 2]",
            "request body must be a JSON object",
        ),
        (
            "a body nested past the door's bound",
            json.dumps(
                {**comment, "text": nested(http_security_model.MAX_POSTED_DEPTH)}
            ).encode(),
            http_security_model.TOO_DEEP,
        ),
        (
            "a body nested past the parser's stack",
            b"[" * nesting_depth + b"]" * nesting_depth,
            http_security_model.TOO_DEEP,
        ),
    ]
    for name, body, refusal in unreadable:
        status, answered = fetch(f"{server}/api/event", data=body)
        answer = json.loads(answered)
        assert (status, answer.get("ok"), answer.get("final"), answer.get("error")) == (
            400,
            False,
            True,
            refusal,
        ), (name, status, answer)

    # A body past what the door takes is read to its end and refused, whether it
    # declares its length or arrives in chunks that declare none. A door that answered
    # with bytes still arriving would close on them, and the reset can discard the
    # answer before the sender reads it.
    host, _, port = urllib.parse.urlsplit(server).netloc.partition(":")
    chunk = b"x" * (1024 * 1024)
    filled, rest = divmod(http_security_model.MAX_POSTED_BYTES, len(chunk))
    pieces = [chunk] * filled + [b"x" * (rest + 1)]
    for framing, body in [
        (
            b"Content-Length: %d" % (http_security_model.MAX_POSTED_BYTES + 1),
            b"".join(pieces),
        ),
        (
            b"Transfer-Encoding: chunked",
            b"".join(b"%x\r\n" % len(piece) + piece + b"\r\n" for piece in pieces)
            + b"0\r\n\r\n",
        ),
    ]:
        door = socket.create_connection((host, int(port)), timeout=STATED_TIMEOUT)
        spoken = b""
        try:
            door.sendall(
                b"POST /api/event?t=%s HTTP/1.1\r\nHost: %s\r\n"
                b"Content-Type: application/json\r\n"
                b"Connection: close\r\n%s\r\n\r\n"
                % (
                    TOKEN.encode(),
                    urllib.parse.urlsplit(server).netloc.encode(),
                    framing,
                )
                + body
            )
            while heard := door.recv(65536):
                spoken += heard
        finally:
            door.close()
        head, _, answered = spoken.partition(b"\r\n\r\n")
        assert head.split(b"\r\n")[0].endswith(b"400 Bad Request"), spoken[:400]
        answer = json.loads(answered[answered.index(b"{") : answered.rindex(b"}") + 1])
        assert (answer.get("ok"), answer.get("final"), answer.get("error")) == (
            False,
            True,
            "request body exceeds the 10 MiB limit",
        ), (framing, answer)

    assert [
        e for e in event_model.read_events(page_dir) if e["kind"] == "comment"
    ] == []


def test_page_check_releases_the_page_while_its_frozen_browser_runs(
    page_dir, monkeypatch
):
    """A slow read-only check neither blocks writers nor incorporates their changes."""
    from leaf.agents import thread as thread_model
    from leaf.pages.render_check import command as browser_command
    from leaf.pages.validation.command import cmd_check

    started, release = threading.Event(), threading.Event()

    def held_run(payload):
        state_url = (
            urllib.parse.urlsplit(payload["url"])._replace(path="/api/state").geturl()
        )
        status, before = fetch(state_url, token=None)
        assert status == 200
        started.set()
        assert release.wait(COMPOSITE_TIMEOUT)
        assert fetch(state_url, token=None) == (200, before)
        return {
            "ok": True,
            "browser": "held browser",
            "page_code": [],
            "render": {
                "findings": [],
                "arrangement": [],
                "complete": True,
                "visuals": {},
                "has_questions": False,
            },
            "screens": None,
        }

    monkeypatch.setattr(browser_command, "browser_check", browser_check)
    monkeypatch.setattr(
        browser_command,
        "starting_render_check",
        lambda engine: nullcontext(held_run),
    )
    with ThreadPoolExecutor(2) as pool:
        checking = pool.submit(cmd_check, page_dir, render=True)
        try:
            wait_for(
                lambda: started.is_set() or checking.done(),
                bool,
                failure="Check did not reach browser",
            )
            assert started.is_set(), checking.result()
            updating = pool.submit(
                thread_model.cmd_comment,
                page_dir,
                "",
                "",
                "",
                "Arrived during the check",
            )
            updating.result(STATED_TIMEOUT)
            assert not checking.done()
        finally:
            release.set()
        assert checking.result()["status"] == 0


def test_a_page_snapshot_stays_on_one_page_reading(page_dir, monkeypatch):
    """A browser check cannot combine state written after its candidate was frozen."""
    now = datetime.now().astimezone().replace(microsecond=0)
    monkeypatch.setattr(served_context, "now_iso", lambda: now.isoformat())
    monkeypatch.setattr(page_snapshot_model, "now_iso", lambda: now.isoformat())
    schema = {
        "type": "object",
        "properties": {
            "files": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "key": {"type": "string"},
                        "patch": {"type": "string"},
                    },
                    "required": ["key", "patch"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["files"],
        "additionalProperties": False,
    }
    declare_data_input(
        page_dir, "patches", schema, contract="patch-list", activate=False
    )
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None
    page_data_model.cmd_data_set(
        page_dir, "patches", {"files": [{"key": "a.py", "patch": "old"}]}
    )
    stamp_version(page_dir)
    events = event_model.read_events(page_dir)
    active = served_context.active_descriptor(page_dir, events)
    assert active is not None
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": active["revision"],
            "text": "Waiting for pickup",
            "ts": now.isoformat(),
        },
    )
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, active["revision"]).document,
        active["revision"],
        url=active["url"],
    )
    projection = served_service.PageStateService(page_dir, source=snapshot).page_state()
    # Live input can age on its clock; a capture changes only when replaced.
    deadline = (now + activity_model.PICKUP_GRACE).isoformat()
    assert (
        served_service.PageStateService(page_dir).page_state()["activity"][
            "next_transition_at"
        ]
        == deadline
    )
    assert snapshot.context.work.activity["next_transition_at"] == deadline
    assert projection["activity"]["next_transition_at"] is None

    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": active["revision"],
            "text": "Arrived after the browser check began",
        },
    )
    page_data_model.cmd_data_set(
        page_dir, "patches", {"files": [{"key": "a.py", "patch": "new"}]}
    )
    (page_dir / "index.html").write_text(
        (page_dir / "index.html").read_text().replace("<h2>Plan</h2>", "<h2>Next</h2>")
    )
    stamp_version(page_dir)

    after = served_service.PageStateService(page_dir, source=snapshot).page_state()
    assert after["active"] == projection["active"]
    assert after["events"] == projection["events"]
    assert after["data"] == projection["data"]

    with hosting_model.TemporaryPageServer(
        page_dir,
        token=TOKEN,
        page_options={"page_snapshot": snapshot},
    ) as server:
        status, state = fetch(f"{server.origin}/api/state")
        assert status == 200
        served = json.loads(state)
        assert served["reading"] == snapshot.reading
        assert served["data"]["sources"]["patches"]["value"] == {
            "files": [{"key": "a.py", "patch": "old"}]
        }
        assert fetch(f"{server.origin}/")[0] == 200
        assert fetch(f"{server.origin}/versions/v1.html")[0] == 200
        assert active is not None
        revision_url = "/revisions/" + snapshot.revision_names[active["revision"]]
        assert fetch(f"{server.origin}{revision_url}")[0] == 200
        assert (
            json.loads(fetch(f"{server.origin}/registry.json")[1])
            == snapshot.context.registry
        )
        # A capture is no reading of what the user is writing, so it holds no drafts,
        # and its news never moves, so its stream says it once and ends.
        with news_stream(server.origin) as events:
            assert list(events) == [
                (
                    "news",
                    {
                        "reading": snapshot.reading,
                        "drafts": {"store": snapshot.drafts()["store"], "version": 0},
                    },
                )
            ]


def test_a_snapshot_tells_history_in_the_words_of_the_revision_it_names(page_dir):
    """A captured preview describes a gesture in the words of the revision it was
    made on, and goes on doing so once the page publishes another.

    The gesture was made on revision 1, whose words revision 2 renamed, so the
    history row quotes revision 1, which the snapshot reads when the state read asks
    for it (`PageSnapshot`).
    """
    source = PAGE.replace(PAGE_GROUP, '<lf-options id="picks">')
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    picked = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    (page_dir / "index.html").write_text(
        source.replace("Flag first", "A renamed plan")
        .replace('id="flag-first"', 'id="flag-first" restated')
        .replace("</main>", '<lf-activity id="recent"></lf-activity></main>')
    )
    stamp_version(page_dir)
    active = served_context.active_descriptor(
        page_dir, event_model.read_events(page_dir)
    )
    assert active is not None
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, active["revision"]).document,
        active["revision"],
        url=active["url"],
    )
    service = served_service.PageStateService(page_dir, source=snapshot)
    before = service.page_state()
    [shown] = [row for row in before["browser"]["history"] if row["id"] == picked["id"]]
    assert shown["action"] == {"form": "choice", "chosen": ["Flag first"]}
    comparison = service.page_comparison(2, picked["seq"])
    assert comparison["document"]["revision"] == 2
    assert [
        entry["event"]["id"]
        for entry in comparison["document"]["projection"]["entries"]
    ] == [picked["id"]]

    (page_dir / "index.html").write_text(source.replace("Flag first", "A third plan"))
    stamp_version(page_dir)

    assert service.page_state() == before
    assert service.page_comparison(2, picked["seq"]) == comparison
    # The page as it stood at the gesture, as `leaf page picture` serves one: the log
    # and the versions stamped by then.
    then = snapshot.through(picked["seq"]).context
    assert then.events[-1]["id"] == picked["id"]
    assert list(files_model.version_revisions(then.events)) == [1]
    assert then.active is not None
    assert then.active["version"] is None
    assert then.active is not None
    assert then.active["label"] == "Draft after v1"


def test_comparison_revision_reads_stay_inside_the_page_transaction(
    server, page_dir, monkeypatch
):
    """A lazy historical projection holds the log/claim boundary until it finishes."""
    from leaf.serving.served_state import context as read_context

    stamp_version(page_dir)
    (page_dir / "index.html").write_text(PAGE.replace("Plan", "A revised plan"))
    stamp_version(page_dir)
    latest = event_model.read_events(page_dir)[-1]["seq"]
    observed = []
    original = read_context.read_revision

    def held_revision(directory, revision):
        observed.append(revision)
        assert leases_model.lock_is_held(page_dir / "events.jsonl")
        return original(directory, revision)

    monkeypatch.setattr(read_context, "read_revision", held_revision)
    status, body = fetch(f"{server}/api/view?revision=1&through_seq={latest}")
    assert status == 200, body
    assert 1 in observed


def _coarse_write_clock(monkeypatch):
    """Stand in for a filesystem whose write clock ticks coarsely, as Linux's does: the
    clock holds one time until a reader waits on it, and every write made meanwhile
    carries that time, the way two writes a few milliseconds apart share one there.
    Returns what a write calls to take the clock's time."""
    now = [files_model.write_clock()]
    real_sleep = time.sleep

    def waited(seconds):
        now[0] += 1_000_000
        real_sleep(seconds)

    monkeypatch.setattr(files_model, "write_clock", lambda: now[0])
    monkeypatch.setattr(time, "sleep", waited)
    return lambda path: os.utime(path, ns=(now[0], now[0]))


def test_a_page_reading_moves_for_a_second_write_in_one_clock_tick(
    page_dir, monkeypatch
):
    """A data file rewritten in place, to the same size, after a reading taken in the
    write clock's tick of the write before it, still moves the page's reading:
    `leaf wait`, freshness reads, and source activation all key on that reading, and
    an unmoved one leaves the write unheard until some later write."""
    written = _coarse_write_clock(monkeypatch)
    value = page_dir / schema_model.DATA_DIR / "tick.json"
    value.parent.mkdir(exist_ok=True)
    cleanup_model.write_json(value, {"n": 1})
    written(value)
    before = page_inputs.page_reading(page_dir)
    with value.open("r+") as stream:
        stream.write('{"n": 2}')
    written(value)
    assert json.loads(value.read_text()) == {"n": 2}
    assert page_inputs.page_reading(page_dir) != before


def test_a_page_reading_waits_out_an_append_in_progress(page_dir):
    """`page_reading` names the log before an append or after it, never mid-write. A
    stat crossing an in-place append can pair its modification time with the size
    before it, a state the log was never at, so the reading waits for the log's
    lease, which every append holds, and then names the finished append as a state
    answer would."""
    absence_window = 0.2  # This duration is the subject of the absence assertion.
    with ThreadPoolExecutor(max_workers=1) as executor:
        with cleanup_model.flocked(page_dir / "events.jsonl") as log:
            log.seek(0, os.SEEK_END)
            log.write(b'{"kind": "comment", "author": "user", "text": "ha')
            log.flush()
            look = executor.submit(page_inputs.page_reading, page_dir)
            # The window is the subject of an absence assertion, not a deadline.
            assert not wait_futures([look], timeout=absence_window).done, (
                "the look named the log while an append held it"
            )
            log.write(b'lf"}\n')
            log.flush()
        named = look.result(timeout=STATED_TIMEOUT)
    assert named == page_inputs.page_reading(page_dir)
    assert event_model.read_events(page_dir)[-1]["text"] == "half"


def test_neighbour_discovery_sees_a_page_listing_made_in_one_clock_tick(
    page_dir, monkeypatch
):
    """A publication made in page-listings/ after a scan taken in the write clock's
    tick of the change before it, leaving the directory's size unchanged, is still
    discovered: the scan is keyed on the directory's stamp, and a stamp the second
    change left in place would hide the new page until some later write moved it."""
    written = _coarse_write_clock(monkeypatch)
    rows = cleanup_model.state_home() / listings_model.PAGE_LISTINGS_DIR
    rows.mkdir(parents=True, exist_ok=True)
    _write_page_listing(rows / "first.json", page_dir / "first")
    (rows / "placeholder").write_text("")
    written(rows)
    before = presence_model.neighbor_candidates()
    (rows / "placeholder").unlink()
    _write_page_listing(rows / "second.json", page_dir / "second")
    written(rows)
    assert page_dir / "second" not in [page for page, *_ in before]
    assert page_dir / "second" in [
        page for page, *_ in presence_model.neighbor_candidates()
    ]


def test_a_snapshot_holds_declared_data_media_with_the_current_value(
    page_dir, tmp_path
):
    """A replaced feed changes media without rewriting immutable revision inputs."""
    declare_data_input(page_dir, "images", {"type": "object"}, activate=False)

    def select_resources(*selectors):
        declare_on_page(
            page_dir,
            lambda registry: registry["$data"]["contracts"]["test-data"].update(
                resources=list(selectors)
            ),
        )

    select_resources("images[].url", "optional")
    stamp_version(page_dir)
    active = served_context.active_descriptor(
        page_dir, event_model.read_events(page_dir)
    )
    assert active is not None
    artifact = artifact_model.read_artifact(page_dir, active["revision"])
    before = artifact.manifest
    first = tmp_path / "first.svg"
    second = tmp_path / "second.svg"
    first.write_text('<svg xmlns="http://www.w3.org/2000/svg"><text>First</text></svg>')
    second.write_text(first.read_text().replace("First", "Second"))
    urls = [item["path"] for item in media_model.cmd_media(page_dir, [first, second])]
    page_data_model.cmd_data_set(page_dir, "images", {"images": [{"url": urls[0]}]})
    page_data_model.cmd_data_set(
        page_dir,
        "images",
        {
            "images": [{"url": urls[1]}, {"url": "https://outside.invalid/image.png"}],
            "prose": "/media/missing.png",
        },
    )
    with pytest.raises(data_contracts_model.DataError, match="canonical /media/"):
        page_data_model.cmd_data_set(
            page_dir, "images", {"images": [{"url": "/media/../secret"}]}
        )
    with pytest.raises(data_contracts_model.DataError, match="must select URL strings"):
        page_data_model.cmd_data_set(page_dir, "images", {"images": [{"url": 123}]})
    assert active is not None
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, active["revision"]).document,
        active["revision"],
        url=active["url"],
    )
    assert set(snapshot.data_resources) == {urls[1]}
    assert snapshot.data_resources[urls[1]].data == second.read_bytes()
    assert artifact_model.read_artifact(page_dir, active["revision"]).manifest == before
    assert urls[1] not in artifact.resources
    # The preview serves the bytes captured with its data, even after a later write.
    (page_dir / urls[1].lstrip("/")).write_text("Changed after capture")
    page_data_model.cmd_data_set(page_dir, "images", {"images": [{"url": urls[0]}]})
    with hosting_model.TemporaryPageServer(
        page_dir, token=TOKEN, page_options={"page_snapshot": snapshot}
    ) as preview:
        with urllib.request.urlopen(f"{preview.origin}{urls[1]}?t={TOKEN}") as answer:
            assert answer.read() == second.read_bytes()
            assert answer.headers["Content-Security-Policy"] == "sandbox"
        state = json.loads(fetch(preview.origin + "/api/state")[1])
        assert (
            state["data"]["sources"]["images"]["value"]["images"][0]["url"] == urls[1]
        )

    # Selection unions URLs, so order and duplicate selectors preserve meaning.
    select_resources("optional", "images[].url", "optional")
    reordered = revisioning_model.activate_source(page_dir)
    assert reordered.error is None and reordered.created

    # Revised selectors govern the current snapshot, while an earlier capture keeps
    # its selected bytes. A producer can supply media for the revised declaration.
    select_resources("other[].url")
    changed = revisioning_model.activate_source(page_dir)
    assert changed.error is None and changed.created
    assert changed.revision is not None
    current = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, changed.revision).document,
        changed.revision,
        url="/",
    )
    assert current.data_resources == {}
    assert snapshot.data_resources[urls[1]].data == second.read_bytes()
    page_data_model.cmd_data_set(page_dir, "images", {"other": [{"url": urls[0]}]})
    revised = page_snapshot_model.capture_page_snapshot(
        page_dir,
        artifact_model.read_revision(page_dir, changed.revision).document,
        changed.revision,
        url="/",
    )
    assert set(revised.data_resources) == {urls[0]}
    assert revised.data_resources[urls[0]].data == first.read_bytes()


def test_a_preview_uses_the_validated_module_graph_after_a_later_edit(page_dir):
    from leaf.records.authored_checks.source import check_source

    source = PAGE.replace(
        "</head>", '<script type="module" src="./page/app.js"></script></head>'
    )
    (page_dir / "index.html").write_text(source)
    module = page_dir / "page" / "app.js"
    module.parent.mkdir(exist_ok=True)
    module.write_text('document.title = "Checked";')
    checked = check_source(page_dir, event_model.read_events(page_dir))
    assert checked.errors == []
    module.write_text('document.title = "Changed after checking";')
    revision = (files_model.latest_revision(page_dir) or 0) + 1
    snapshot = page_snapshot_model.capture_page_snapshot(
        page_dir,
        checked.document,
        revision,
        url="/",
        artifact=checked.artifact,
    )
    with hosting_model.TemporaryPageServer(
        page_dir, token=TOKEN, page_options={"page_snapshot": snapshot}
    ) as preview:
        assert checked.artifact is not None
        root = server_model.page_root(page_dir, TOKEN) + http_assets_model.assets_path(
            execution_identity(checked.artifact)
        )
        status, document = fetch(preview.origin + "/")
        assert status == 200
        assert f'src="{root}/page/app.js"'.encode() in document
        assert (
            fetch(preview.origin + root + "/page/app.js")[1]
            == b'document.title = "Checked";'
        )
        for path in (
            "/revisions/no-such-resource",
            root + "/missing.js",
            "/revisions/r999-deadbeefdeadbeef.html",
        ):
            assert fetch(preview.origin + path)[0] == 404


def test_a_page_reads_json_only_from_a_body_that_says_so(server, subtests):
    """Every route that reads JSON refuses a form's types, which a browser lets a page of
    another origin send without asking this server first."""
    for pattern, route in http_routes_model.POST_ROUTES.items():
        if route.decode is not http_security_model.parse_posted_json:
            continue
        path = re.sub(r"\(\?P<\w+>[^)]*\)", "any", pattern)
        for form in (
            "text/plain;charset=UTF-8",
            "application/x-www-form-urlencoded",
            "multipart/form-data; boundary=application/json",
        ):
            with subtests.test(path=path, form=form):
                status, answer = fetch(
                    server + path, data=b"{}", headers={"Content-Type": form}
                )
                assert status == 400
                assert http_security_model.NOT_JSON in json.loads(answer)["error"]


def test_a_media_drawing_opens_as_a_picture_and_a_recording_plays(
    server, page_dir, tmp_path
):
    """The image viewer opens a picture in a tab of its own, where an SVG is a document. A
    recording's tab holds the browser's player, which fetches the file itself, so it
    answers under no policy."""
    drawing, recording = tmp_path / "logo.svg", tmp_path / "clip.webm"
    drawing.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="9"/></svg>'
    )
    recording.write_bytes(b"\x1a\x45\xdf\xa3")
    policies = []
    for added in media_model.cmd_media(page_dir, [drawing, recording]):
        with urllib.request.urlopen(f"{server}{added['path']}?t={TOKEN}") as answer:
            assert answer.read() == Path(added["source"]).read_bytes()
            policies.append(answer.headers["Content-Security-Policy"])
    assert policies == ["sandbox", None]


def test_the_key_arrives_in_the_query_and_stays_in_the_cookie(server, page_dir):
    """What makes the key invisible: it is in the link once, and the cookie carries
    it from there. The runtime's own fetches are relative and hold no query, and a
    user who reloads the page is the same user — so nothing has to
    thread it through the page, and `leaf.js` never learns there is one."""
    stamp_version(page_dir)
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    # Host is client input; the bound listener still owns this cookie's identity.
    arrival_url = urllib.request.Request(
        f"{server}/versions/v1.html?t={TOKEN}", headers={"Host": "127.0.0.1:1"}
    )
    with opener.open(arrival_url) as arrival:
        assert arrival.status == 200
        cookies = arrival.headers.get_all("Set-Cookie")
        identities = [
            identity
            for cookie in cookies
            for identity in http.cookies.SimpleCookie(cookie).values()
        ]
        assert [identity["samesite"] for identity in identities] == ["Lax", "Strict"]
        for identity in identities:
            assert identity["httponly"] and identity["path"] == "/"
            assert int(identity["max-age"]) == schema_model.KEY_COOKIE_MAX_AGE
    # Persistent rather than a session cookie: the tab holds the page's address without
    # the key, which has to open again after the browser restarts.
    assert [(c.value, c.discard) for c in jar] == [(TOKEN, False)] * 2

    # An old global cookie is not another way through the current admission door.
    assert (
        fetch(f"{server}/api/state", token=None, headers={"Cookie": f"lf_key={TOKEN}"})[
            0
        ]
        == 401
    )

    # No query this time: API polls carry the cookie without re-emitting Set-Cookie,
    # while loading the page renews it so active browsers stay authorized.
    with opener.open(f"{server}/api/state") as polled:
        assert polled.status == 200
        assert "Set-Cookie" not in polled.headers
    with opener.open(f"{server}/") as reloaded:
        assert reloaded.status == 200
        assert reloaded.headers.get_all("Set-Cookie") == cookies


def test_a_tab_opens_a_page_only_at_the_page_s_own_address(server, page_dir):
    """A browser sends the key's Lax cookie with a tab another site sends here, so that
    cookie opens a page only at the address made from the key, which that site can't
    know. The Strict cookie, which comes only with a tab the user opened, also opens it
    at an address that names no page. A link that carries the key opens the page at any
    address, and the tab takes the page's own. A tab of the page this port served before
    keeps its address when reloaded, and hears that another is served here now. What a
    page asks for itself is answered where it asked."""
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page/a b.html").write_text("<!doctype html><p>beside</p>")
    stamp_version(page_dir)
    own = server_model.page_root(page_dir, TOKEN)
    another = server_model.page_root(page_dir.parent, TOKEN)
    name = http_security_model.key_cookie_name(TOKEN)
    held = {"Cookie": f"{name}={TOKEN}"}
    typed = {"Cookie": f"{held['Cookie']}; {name}{http_security_model.STRICT}={TOKEN}"}
    tab = {"Accept": "text/html,application/xhtml+xml,*/*;q=0.8"}
    canonical = f'<link rel="canonical" href="{own}/" data-lf-runtime>'.encode()

    def answer(path, headers):
        status, document = fetch(f"{server}{path}", token=None, headers=headers)
        assert (canonical in document) == (status == 200)
        return status

    # A chat or a terminal can drop the last slash from a link.
    for page in ("", "/", "/versions/v1.html?pin", "/?view=reading&thread=a1"):
        assert answer(own + page, held | tab) == 200
        assert answer(own + page, tab) == 401
        for elsewhere in (another, own[:-1]) if page == "" else ("", another, own[:-1]):
            assert answer(elsewhere + page, held | tab) == 401
            opens = {"": 200, another: 401, own[:-1]: 404}[elsewhere]
            assert answer(elsewhere + page, typed | tab) == opens
        # Another Leaf page's script sends the Strict cookie too, from its own port.
        for site, opens in (("none", 200), ("same-site", 401)):
            assert answer(page, typed | tab | {"Sec-Fetch-Site": site}) == opens
    for page in (f"/?t={TOKEN}&thread=a1", f"/versions/v1.html?t={TOKEN}"):
        for elsewhere in ("", another):
            assert answer(elsewhere + page, tab) == 200
    request = urllib.request.Request(f"{server}/", headers=typed | tab)
    with urllib.request.urlopen(request) as shown:
        assert shown.headers["Content-Security-Policy"] == "frame-ancestors 'none'"
    # The page's own script can open one of its files by an address from the root.
    beside = "/page/a%20b.html?row=1"
    opened = urllib.request.Request(
        server + beside, headers=held | tab | {"Referer": f"{server}{own}/"}
    )
    with urllib.request.urlopen(opened) as shown:
        assert shown.url == server + own + beside
        assert b"beside" in shown.read()
    for sender in (f"{server}/", "http://another.example/"):
        assert (
            fetch(
                server + beside, token=None, headers=held | tab | {"Referer": sender}
            )[0]
            == 401
        )
    for root in (own, "", another):
        assert fetch(f"{server}{root}/api/state", token=None, headers=held)[0] == 200
        assert (
            fetch(
                f"{server}{root}/api/state",
                token=None,
                headers=held | {"Leaf-Page": "another/"},
            )[0]
            == 409
        )


def test_non_ascii_handover_key_refuses_with_401(server):
    """Non-ASCII query or cookie key values are refused as 401 rather than 500."""
    status, _ = fetch(f"{server}/api/state?t=%C3%A9", token=None)
    assert status == 401
    cookie = http_security_model.key_cookie_name(TOKEN)
    for query_token, cookies in (("é", {}), ("", {cookie: "é"})):
        assert http_security_model.check_key_authorization(
            TOKEN, query_token, cookies, cookie
        ) == (False, False)


def test_a_page_is_reached_where_the_ssh_session_reached_this_machine(
    page_dir, monkeypatch
):
    """SSH_CONNECTION is "client_ip client_port server_ip server_port" — the third
    field is the address that carried the session, so it is a route the user has
    already used rather than a hostname guessed from this end. The server binds that
    address alone: the open port faces only the network the session crossed."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    access = server_model.page_access(page_dir)
    assert (access["host"], access["bind"]) == ("10.20.30.40", "10.20.30.40")


def test_a_local_session_is_served_on_loopback(page_dir, monkeypatch):
    monkeypatch.delenv("SSH_CONNECTION", raising=False)
    access = server_model.page_access(page_dir)
    assert (access["host"], access["bind"]) == ("127.0.0.1", "127.0.0.1")


def test_a_session_whose_sshd_names_no_address_is_served_on_loopback(
    page_dir, monkeypatch
):
    """An sshd run over a pipe, as container tools run one, calls both ends UNKNOWN."""
    monkeypatch.setenv("SSH_CONNECTION", "UNKNOWN 65535 UNKNOWN 65535")
    access = server_model.page_access(page_dir)
    assert (access["host"], access["bind"]) == ("127.0.0.1", "127.0.0.1")


@pytest.mark.parametrize(
    "stated,bind",
    [
        ("127.0.0.1", "127.0.0.1"),
        ("localhost", "127.0.0.1"),
        ("::1", "::1"),
        ("::ffff:127.0.0.1", "::ffff:127.0.0.1"),
        ("0.0.0.0", "::"),
        ("10.20.30.40", "::"),
    ],
)
def test_a_host_stated_as_this_machine_is_open_to_no_network(
    page_dir, monkeypatch, stated, bind
):
    """A user who states loopback, such as one on a tunnel, wants a port no network
    reaches, whatever address their session came in on."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    access = server_model.page_access(page_dir, stated)
    assert (access["host"], access["bind"]) == (stated, bind)


def test_a_default_host_serves_a_new_page_as_a_stated_one(page_dir, monkeypatch):
    """The `host` setting names the host a user reaches every page by, so a page
    with no record takes it as `--host` would give it, over what SSH_CONNECTION
    derives. A record keeps its own address, since an open tab polls it. Unknown
    keys (including non-string ones) are ignored, while malformed TOML, a
    non-string `host`, or a value that is no hostname refuses naming the file."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    config = machine_model.settings_path()
    config.parent.mkdir(parents=True)
    config.write_text(
        'hots = "box.tailnet.example"\nfuture_list = ["a"]\n\n[future]\nx = 1\n'
    )
    assert machine_model.settings() == {}
    assert server_model.page_access(page_dir)["host"] == "10.20.30.40"
    config.write_text("host = [\n")
    with pytest.raises(Refused, match=r"config\.toml:"):
        server_model.page_access(page_dir)
    config.write_text("host = 123\n")
    with pytest.raises(Refused, match=r"config\.toml: host takes a string, not 123"):
        server_model.page_access(page_dir)
    config.write_text('host = "box:8443"\n')
    with pytest.raises(Refused, match=r"config\.toml: host box:8443: not a hostname"):
        server_model.page_access(page_dir)

    config.write_text('host = "localhost"\n')
    access = server_model.page_access(page_dir)
    assert (access["host"], access["bind"]) == ("localhost", "127.0.0.1")
    config.write_text('host = "box.tailnet.example"\nfuture_list = ["a"]\n')
    assert machine_model.settings() == {"host": "box.tailnet.example"}
    access = server_model.page_access(page_dir)
    assert (access["host"], access["bind"]) == ("box.tailnet.example", "::")

    recorded = {
        "host": "127.0.0.1",
        "bind": "127.0.0.1",
        "port": 41234,
        "enabled": False,
        "lifetime": "session",
    }
    write_record(page_dir / "service.json", recorded)
    assert server_model.page_access(page_dir).items() >= recorded.items()
    stated = server_model.page_access(page_dir, host="devbox.corp.example")
    restated = {**recorded, "host": "devbox.corp.example", "bind": "::"}
    assert stated.items() >= restated.items()


def test_a_stated_host_binds_every_interface_without_recording_before_serve(
    page_dir, monkeypatch
):
    """The name a user routes to need not resolve to an address this machine
    could bind — a jump host or NAT is the case `--host` exists for — nor say
    which family they reach it by, so a stated name binds the wildcard of both
    families and goes in the URL as given. Derivation stays in memory until the
    server-lease winner records it."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    stated = server_model.page_access(page_dir, host="devbox.corp.example")
    assert (stated["host"], stated["bind"]) == ("devbox.corp.example", "::")
    service = {
        **stated,
        "port": 41234,
        "enabled": False,
        "lifetime": "persistent",
    }
    write_record(page_dir / "service.json", service)
    assert server_model.page_access(page_dir).items() >= service.items()


def test_a_stop_during_a_start_ends_the_server_it_brings_up(page_dir):
    """A start left at its deadline is still a change to the page's server, so a stop
    waits for the server to stand and then ends it."""
    fixture_service(page_dir, 0, server_id="")
    stopped = []
    stopping = threading.Thread(
        target=lambda: stopped.append(hosting_model.cmd_stop(page_dir)), daemon=True
    )
    with (
        cleanup_model.flocked(page_dir / "server.lock"),
        pytest.raises(StillStarting),
    ):
        try:
            hosting_model.revive(page_dir, None, deadline=0)
        finally:
            stopping.start()
    stopping.join(timeout=STATED_TIMEOUT)
    assert stopped == [True]
    assert server_model.running_server(page_dir) is None
    assert read_record(page_dir / "service.json")["enabled"] is False


def test_an_upgrade_is_answered_by_the_key_gate_like_any_other_request(server):
    """A page speaks HTTP. An upgrade handshake is a request like any other, so it
    meets the key the same way; served as its own protocol it would arrive past the
    gate, and the refusal beneath it would be a stack trace rather than a sentence."""
    netloc = urllib.parse.urlsplit(server).netloc
    host, _, port = netloc.partition(":")
    speaker = socket.create_connection((host, int(port)), timeout=STATED_TIMEOUT)
    try:
        speaker.sendall(
            b"GET /api/state HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\n"
            b"Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
            b"Sec-WebSocket-Version: 13\r\n\r\n" % netloc.encode()
        )
        # The answer ends where it says it does. Reading to the peer's close instead
        # would wait out the keep-alive with the whole response already in hand.
        answered = http.client.HTTPResponse(speaker)
        answered.begin()
        body = answered.read()
    finally:
        speaker.close()
    assert answered.status == 401, (answered.status, body[:400])
    assert b"Traceback" not in body, body[:400]
    assert b"it carries the key" in body, body[:400]


def test_a_stated_host_is_a_hostname_or_ip_and_nothing_else(page_dir):
    """A scheme, a port, or a path pasted into --host would mint a URL no browser
    resolves, recorded permanently and handed to the one user who can't report
    it — so the record's one door refuses what was never a hostname. An IPv6
    literal is a name a user can route to, and it must not be mistaken for a
    host:port."""
    for junk in ("devbox:8443", "http://devbox", "devbox/page", "devbox one"):
        with pytest.raises(Refused):
            server_model.page_access(page_dir, host=junk)
    assert not stored_file(page_dir / "service.json").exists()

    assert server_model.page_access(page_dir, host="fd7a:115c:a1e0::1")["bind"] == "::"


def test_a_stated_port_preserves_recorded_access_and_refuses_occupied_port(
    page_dir, monkeypatch
):
    """`--port` updates only the port when a service record already exists
    (preserving recorded loopback or SSH bindings and lifetime), while `--host`
    preserves a recorded port; temporary serves also refuse an occupied port."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    recorded = {
        "host": "127.0.0.1",
        "bind": "127.0.0.1",
        "port": 41234,
        "enabled": True,
        "lifetime": "persistent",
    }
    write_record(page_dir / "service.json", recorded)
    re_ported = server_model.page_access(page_dir, port=41235)
    assert re_ported.items() >= {**recorded, "port": 41235}.items()

    re_hosted = server_model.page_access(page_dir, host="devbox.corp.example")
    assert re_hosted["port"] == 41234
    assert (re_hosted["host"], re_hosted["bind"]) == ("devbox.corp.example", "::")

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen()
        busy_port = occupied.getsockname()[1]
        with pytest.raises(Refused, match=r"can't serve"):
            hosting_model.cmd_serve_temporary(page_dir, port=busy_port)


def test_loopback_proxy_headers_scope_delivery_and_ignore_non_loopback_peers(page_dir):
    """A reverse proxy on loopback (including IPv4-mapped `::ffff:127.0.0.1` over a
    dual-stack `::` listener) may supply `X-Forwarded-Proto`, `X-Forwarded-Host`,
    and `X-Forwarded-Prefix` so one page server answers both direct `:port` traffic
    and proxied HTTPS path-mounted URLs; HTTPS issues a distinct `__Secure-` cookie
    so direct `http://host:port` pages on the same host keep working, and
    non-loopback peers are ignored. The page's data arrives as its author wrote it,
    beneath the prefix too, though a field holds what reads as an address of Leaf's."""
    declare_data_input(page_dir, "links", {"type": "array"})
    links = [{"name": "First version", "url": "/versions/v1.html"}]
    written = leaf("data", "set", page_dir, "links", input=json.dumps(links))
    assert written.exit_code == 0, written.output
    stamp_version(page_dir, PAGE)

    bind = "::" if socket.has_dualstack_ipv6() else "127.0.0.1"
    endpoint = http_model.page_endpoint(page_dir, TOKEN)
    with running_http_server(
        hosting_model.LeafHTTPServer((bind, 0), endpoint)
    ) as httpd:
        port = httpd.server_address[1]

        def request(method, path, headers=None, body=b""):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=STATED_TIMEOUT)
            try:
                conn.request(method, path, body=body, headers=headers or {})
                resp = conn.getresponse()
                return resp.status, resp.headers, resp.read()
            finally:
                conn.close()

        proxied = {
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "leaf.maxroos.com",
            "X-Forwarded-Prefix": "/triage/",
        }
        status, headers, body = request("GET", f"/?t={TOKEN}", headers=proxied)
        assert status == 200
        text = body.decode("utf-8")
        own = server_model.page_root(page_dir, TOKEN)
        assert f'<link rel="canonical" href="/triage{own}/" data-lf-runtime>' in text
        assert (
            f'data-lf-share-url="https://leaf.maxroos.com/triage{own}/?t={TOKEN}"'
            in text
        )
        lax, strict = headers.get_all("Set-Cookie")
        base_name = http_security_model.key_cookie_name(TOKEN)
        secure_name = f"__Secure-{base_name}"
        assert lax.startswith(f"{secure_name}={TOKEN};")
        assert lax.endswith("HttpOnly; SameSite=Lax; Secure")
        assert strict.startswith(f"{secure_name}{http_security_model.STRICT}={TOKEN};")
        assert strict.endswith("HttpOnly; SameSite=Strict; Secure")

        # The `__Secure-` cookie authorizes proxied requests without `?t=`.
        status, _, state_body = request(
            "GET",
            "/api/state",
            headers={**proxied, "Cookie": f"{secure_name}={TOKEN}"},
        )
        assert status == 200
        assert json.loads(state_body)["data"]["sources"]["links"]["value"] == links

        # Reload without a key behind a proxy that strips its prefix (`/triage`).
        status, _, _ = request(
            "GET",
            f"{own}/",
            headers={
                **proxied,
                "Accept": "text/html",
                "Cookie": f"{secure_name}={TOKEN}",
            },
        )
        assert status == 200
        status, _, _ = request(
            "GET",
            f"/triage{own}/",
            headers={
                **proxied,
                "Accept": "text/html",
                "Cookie": f"{secure_name}={TOKEN}",
            },
        )
        assert status == 401

        # Direct `:port` traffic on the same server stays unprefixed and uses the
        # non-Secure base cookie name so direct HTTP tabs on the same host keep working.
        status, direct_headers, direct_body = request("GET", f"/?t={TOKEN}")
        assert status == 200
        direct = f'<link rel="canonical" href="{own}/" data-lf-runtime>'
        assert direct in direct_body.decode("utf-8")
        lax, strict = direct_headers.get_all("Set-Cookie")
        assert lax.startswith(f"{base_name}={TOKEN};")
        assert "Secure" not in lax + strict
        status, _, _ = request(
            "GET", "/api/state", headers={"Cookie": f"{base_name}={TOKEN}"}
        )
        assert status == 200

        # Protocol-relative prefix is ignored rather than emitting `href="//evil.com/"`.
        status, _, proto_rel_body = request(
            "GET",
            f"/?t={TOKEN}",
            headers={"X-Forwarded-Prefix": "//evil.com"},
        )
        assert status == 200
        assert direct in proto_rel_body.decode("utf-8")

    # Non-loopback TCP peers cannot spoof forwarded scheme, host, or prefix.
    app = http_model.page_app(
        endpoint, SimpleNamespace(server_id="s1", on_admitted=None)
    )
    remote_scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/",
        "raw_path": b"/",
        "query_string": f"t={TOKEN}".encode(),
        "headers": [
            (b"host", b"127.0.0.1:8000"),
            (b"x-forwarded-proto", b"https"),
            (b"x-forwarded-host", b"spoof.example"),
            (b"x-forwarded-prefix", b"/spoof"),
        ],
        "client": ("10.0.0.5", 44444),
        "server": ("127.0.0.1", 8000),
    }
    sent: list[dict] = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    # A thread of its own runs the app's loop: the session's sync Playwright loop
    # can be current on this worker's main thread, where asyncio refuses a second.
    with ThreadPoolExecutor(1) as pool:
        pool.submit(anyio.run, app, remote_scope, receive, send).result()
    start = next(msg for msg in sent if msg["type"] == "http.response.start")
    response_headers = {k.decode().lower(): v.decode() for k, v in start["headers"]}
    remote_html = b"".join(
        msg.get("body", b"") for msg in sent if msg["type"] == "http.response.body"
    ).decode("utf-8")
    assert direct in remote_html
    share = f"http://127.0.0.1:8000{own}/?t={TOKEN}"
    assert f'data-lf-share-url="{share}"' in remote_html
    assert "Secure" not in response_headers.get("set-cookie", "")


@pytest.mark.parametrize("bind", ["127.0.0.1", "::"])
def test_server_bind_failure_preserves_the_real_socket_error(
    page_dir, monkeypatch, bind
):
    """An address another listener holds refuses at its first bind, retaining
    EADDRINUSE: the bind passes TIME_WAIT, so only a live listener refuses it, and
    waiting would not move that listener."""
    if bind == "::" and not socket.has_dualstack_ipv6():
        pytest.skip("the kernel has no dual-stack listener")
    attempts = []
    native_bind = socket.socket.bind

    def counted_bind(sock, address):
        attempts.append(address)
        return native_bind(sock, address)

    family = socket.AF_INET6 if ":" in bind else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as occupied:
        if family == socket.AF_INET6:
            occupied.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        occupied.bind((bind, 0))
        occupied.listen()
        address = (bind, occupied.getsockname()[1])
        monkeypatch.setattr(socket.socket, "bind", counted_bind)
        with pytest.raises(OSError) as refused:
            hosting_model.LeafHTTPServer(
                address, http_model.page_endpoint(page_dir, TOKEN)
            )
    assert refused.value.errno == errno.EADDRINUSE
    assert attempts == [address]


@pytest.mark.parametrize(
    ("bind", "client_closes"),
    [
        pytest.param("127.0.0.1", True, id="loopback-time-wait"),
        pytest.param("::", True, id="wildcard-time-wait"),
        pytest.param("::", False, id="wildcard-fin-wait-2"),
    ],
)
def test_a_restart_takes_its_address_back_from_the_connections_it_closed(
    page_dir, bind, client_closes
):
    """A restarted server binds its recorded address at once, under an open tab.

    A stopping server closes the tab's keep-alive connection first, leaving it in
    TIME_WAIT (if the tab also closes) or FIN_WAIT_2 (while the tab holds the
    idle socket open). Both loopback and `--host` wildcard restarts rebind over
    either state immediately and answer new requests.
    """
    if bind == "::" and not socket.has_dualstack_ipv6():
        pytest.skip("the kernel has no dual-stack listener")
    endpoint = http_model.page_endpoint(page_dir, TOKEN)
    httpd = hosting_model.LeafHTTPServer((bind, 0), endpoint)
    port = httpd.server_address[1]
    tab = http.client.HTTPConnection("127.0.0.1", port, timeout=STATED_TIMEOUT)
    try:
        with running_http_server(httpd):
            tab.request("GET", f"/api/state?t={TOKEN}")
            assert tab.getresponse().read()
        if client_closes:
            tab.close()
        restarted = hosting_model.LeafHTTPServer((bind, port), endpoint)
        with running_http_server(restarted):
            assert fetch(f"http://127.0.0.1:{port}/api/state?t={TOKEN}")[0] == 200
    finally:
        tab.close()


def test_the_stated_host_wildcard_accepts_an_ipv4_user(page_dir):
    """A stated host reaches IPv4 users, and IPv6 users where the kernel supports it.

    IPV6_V6ONLY is cleared before the bind; with it set, the address a `--host`
    serve records answers only the users who arrive over IPv6.
    """
    ipv6 = socket.has_dualstack_ipv6()
    httpd = hosting_model.LeafHTTPServer(
        ("::", 0), http_model.page_endpoint(page_dir, TOKEN)
    )
    with running_http_server(httpd):
        assert httpd.socket.family == (socket.AF_INET6 if ipv6 else socket.AF_INET)
        port = httpd.server_address[1]
        assert fetch(f"http://127.0.0.1:{port}/api/state")[0] == 200
        if ipv6:
            client = http.client.HTTPConnection("::1", port, timeout=STATED_TIMEOUT)
            try:
                client.request("GET", f"/api/state?t={TOKEN}")
                assert client.getresponse().status == 200
            finally:
                client.close()


def test_the_stated_host_wildcard_binds_what_a_kernel_without_ipv6_has(
    page_dir, monkeypatch
):
    """`::` falls back to IPv4; a literal IPv6 address keeps its refusal."""
    real_socket = socket.socket

    def kernel_without_ipv6(family=socket.AF_INET, *args, **kwargs):
        if family == socket.AF_INET6:
            raise OSError(
                errno.EAFNOSUPPORT, "Address family not supported by protocol"
            )
        return real_socket(family, *args, **kwargs)

    monkeypatch.setattr(socket, "socket", kernel_without_ipv6)
    with pytest.raises(OSError) as refused:
        hosting_model.LeafHTTPServer(
            ("fd7a:115c:a1e0::1", 0), http_model.page_endpoint(page_dir, TOKEN)
        )
    # Name the errno, or the assertion is satisfied on a v6-capable machine by
    # EADDRNOTAVAIL from an address that is local nowhere — a bare OSError says
    # nothing about whether the family refusal under test was ever reached.
    assert refused.value.errno == errno.EAFNOSUPPORT

    httpd = hosting_model.LeafHTTPServer(
        ("::", 0), http_model.page_endpoint(page_dir, TOKEN)
    )
    with running_http_server(httpd):
        assert httpd.socket.family == socket.AF_INET
        assert httpd.server_address[0] == "0.0.0.0"
        port = httpd.server_address[1]
        assert fetch(f"http://127.0.0.1:{port}/api/state")[0] == 200


def test_the_address_and_key_outlive_the_session_that_first_served(
    page_dir, monkeypatch
):
    """`hosting.revive` restarts a dead server through the detached service. The
    user's browser has been polling one URL since it died, so a fresh address or
    key there would leave the page it reopens talking to nothing."""
    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51234 10.20.30.40 22")
    recorded = server_model.page_access(page_dir)
    minted = server_model.host_key()
    service = {
        **recorded,
        "port": 41234,
        "enabled": False,
        "lifetime": "session",
    }
    write_record(page_dir / "service.json", service)

    monkeypatch.setenv("SSH_CONNECTION", "10.1.1.9 51235 172.16.0.1 22")
    assert server_model.page_access(page_dir).items() >= service.items()
    assert server_model.host_key() == minted


def test_the_state_home_and_its_key_stay_owner_only():
    """The host key is all that stands between another local user and every page
    this machine serves, so the state home stays 0700 and `access.json` 0600 even
    where something else, such as an earlier Leaf or a loose umask, made them
    wider. Any path into the home returns it to 0700, not only the key's."""
    home = cleanup_model.state_home()
    home.chmod(0o755)
    cleanup_model.session_file("widened", "lifecycle")
    assert stat.S_IMODE(home.stat().st_mode) == 0o700

    home.chmod(0o755)
    key = server_model.ACCESS.file(home / "access.json")
    server_model.ACCESS.write(home / "access.json", {"token": "minted-elsewhere"})
    key.chmod(0o644)
    assert server_model.host_key() == "minted-elsewhere"
    assert stat.S_IMODE(home.stat().st_mode) == 0o700
    assert stat.S_IMODE(key.stat().st_mode) == 0o600


def test_a_key_another_shape_wrote_leaves_this_leaf_minting_its_own_once():
    """A key a Leaf of another `ACCESS` shape wrote is none of this Leaf's: it
    mints a fresh key, which every later serve then reuses, and leaves the other
    Leaf's as it was."""
    other = cleanup_model.state_home() / "access@999.json"
    other.write_text(json.dumps({"format": "leaf-access/999", "token": "older"}))
    held = other.read_bytes()
    minted = server_model.host_key()
    assert minted != "older"
    assert server_model.host_key() == minted
    assert other.read_bytes() == held


# A lease held the way a server holds one: until the service is disabled, which
# is the exit `stop_when_service_ends` takes. A holder that slept instead would
# leave a sweep that reached it blocked on the lease, and the run with it. The
# deadline is for the sweep that never comes — the case
# `test_a_run_ends_only_the_servers_it_started` exists to catch — so a missing
# sweep fails a test instead of leaving a process behind.
HOLDER = """
import fcntl, json, sys, time
from pathlib import Path
page, service = Path(sys.argv[1]), Path(sys.argv[2])
lease = open(page / "server.lock", "a+b")
fcntl.flock(lease, fcntl.LOCK_EX)
print("held", flush=True)
deadline = time.monotonic() + 60
while json.loads(service.read_text())["enabled"]:
    if time.monotonic() > deadline:
        sys.exit("no sweep came")
    time.sleep(0.05)
"""


def hold_persistent(page: Path, start) -> subprocess.Popen:
    """A persistent page with its lease held, as `server run --lifetime persistent` leaves one."""
    page.mkdir(parents=True)
    write_record(
        page / "service.json",
        {
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": 1,
            "enabled": True,
            "lifetime": "persistent",
            "server_id": "fixture-persistent",
        },
    )
    holder = start(
        [
            sys.executable,
            "-c",
            HOLDER,
            str(page),
            str(stored_file(page / "service.json")),
        ],
        stdout=subprocess.PIPE,
        text=True,
    )
    assert holder.stdout.readline() == "held\n"
    return holder


def test_a_page_left_running_is_the_sweeps_to_stop():
    """The forgotten server, on purpose: a persistent page under the run's state
    home, its lease held, and nothing here to stop it. `_no_page_outlives_its_test`
    ends it, and `test_a_run_ends_only_the_servers_it_started` runs this test to
    watch that happen. Not `spawn`, whose teardown would end the holder before
    the sweep reached it."""
    hold_persistent(cleanup_model.state_home() / "pages" / "left", subprocess.Popen)


def test_a_run_ends_only_the_servers_it_started(tmp_path, spawn):
    """The sweep reads the run's own state home, and does read it.

    A persistent server under the machine's `~/.local/state/leaf/pages` looks to
    the sweep exactly like a page a test forgot: a held lease under an enabled
    service. A sweep that took its root from the environment before
    `isolated_session` had moved it would stop every such server on the
    machine after every test (tests/AGENTS.md, "Processes and servers").

    So a run is made against a home planted the way the developer's is, of the
    one test that leaves a page for the sweep. The planted page must come out as
    it went in, with nothing written beside it, and the page the run left under
    its own home must have been stopped — or the sweep proves nothing."""
    home = tmp_path / "state"
    review = home / "leaf" / "pages" / "review"
    holder = hold_persistent(review, spawn)
    planted = sorted(path.relative_to(home) for path in home.rglob("*"))
    nested = tmp_path / "nested"

    run = subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-n0",
            "-q",
            f"--basetemp={nested}",
            "-o",
            f"cache_dir={tmp_path / 'cache'}",
            f"{__file__}::test_a_page_left_running_is_the_sweeps_to_stop",
        ],
        env=os.environ | {"XDG_STATE_HOME": str(home)},
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )
    assert run.returncode == 0, run.stdout + run.stderr
    assert read_record(review / "service.json")["enabled"]
    assert holder.poll() is None
    assert sorted(path.relative_to(home) for path in home.rglob("*")) == planted
    (left,) = nested.rglob(
        stored_file(Path("left") / schema_model.SERVICE_FILE).as_posix()
    )
    assert not files_model.read_json(left)["enabled"]
    assert not leases_model.lock_is_held(left.parent / "server.lock")


def test_one_key_reads_every_page_this_machine_serves(page_dir, tmp_path):
    """One keyed arrival lets a plain link reach another page with the same key."""
    second = tmp_path / "second-page"
    assert (
        CliRunner().invoke(cli_model.cli, ["page", "init", str(second)]).exit_code == 0
    )
    key = server_model.host_key()

    servers = [
        hosting_model.LeafHTTPServer(
            ("127.0.0.1", 0), http_model.page_endpoint(directory, key)
        )
        for directory in (page_dir, second)
    ]
    with running_http_server(servers[0]), running_http_server(servers[1]):
        first, other = (f"http://127.0.0.1:{h.server_address[1]}" for h in servers)
        opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )
        with opener.open(f"{first}/api/state?t={key}") as arrival:
            assert arrival.status == 200
        with opener.open(f"{other}/api/state") as onward:
            assert onward.status == 200
        for origin in (first, other):
            with opener.open(f"{origin}/api/state") as polled:
                assert polled.status == 200


def test_a_different_key_does_not_replace_a_page_cookie(page_dir):
    """A preview with its own key leaves a machine page's requests authorized."""
    servers = [
        hosting_model.LeafHTTPServer(
            ("127.0.0.1", 0), http_model.page_endpoint(page_dir, key)
        )
        for key in ("machine-key", "preview-key")
    ]
    with running_http_server(servers[0]), running_http_server(servers[1]):
        first, preview = (f"http://127.0.0.1:{h.server_address[1]}" for h in servers)
        opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )
        for origin, key in ((first, "machine-key"), (preview, "preview-key")):
            with opener.open(f"{origin}/api/state?t={key}") as arrival:
                assert arrival.status == 200
        for origin in (first, preview):
            with opener.open(f"{origin}/api/state") as revisit:
                assert revisit.status == 200


def test_a_claimed_page_without_a_handover_serves_its_state(page_dir, server):
    """A claimed page whose agent has handed nothing over yet answers `/api/state` as
    a page waiting on its user."""
    stamp_version(page_dir)
    claim_page(page_dir)

    status, raw = fetch(f"{server}/api/state")

    assert status == 200, raw
    assert json.loads(raw)["handover"] == {}


def test_other_pages_ship_on_a_network_facing_bind_too(page_dir):
    """Neighbour discovery is independent of the server's network-facing bind."""
    neighbour_page(
        cleanup_model.state_home() / "pages" / "live", title="The other page"
    )
    httpd = hosting_model.LeafHTTPServer(
        ("0.0.0.0", 0), http_model.page_endpoint(page_dir, TOKEN)
    )
    with running_http_server(httpd):
        port = httpd.server_address[1]
        pages = news(f"http://127.0.0.1:{port}", pages=True)["pages"]["pages"]
    assert [entry["title"] for entry in pages] == ["The other page"]


def test_the_live_document_keeps_its_revision_and_version_in_one_transaction(
    page_dir, server, monkeypatch
):
    """A publication after the root read cannot pair a new revision with an old log."""
    stamp_version(page_dir)
    published = False

    class ConcurrentPublication(transaction_model.PageTransaction):
        def __exit__(self, exc_type, exc, traceback):
            nonlocal published
            answer = super().__exit__(exc_type, exc, traceback)
            if not published:
                published = True
                source = page_dir / "index.html"
                source.write_text(
                    source.read_text().replace(
                        "<title>t</title>", "<title>New title</title>"
                    )
                )
                stamping_model.cmd_stamp(page_dir, "Concurrent publication")
            return answer

    monkeypatch.setattr(revisioning_model, "PageTransaction", ConcurrentPublication)
    status, body = fetch(f"{server}/")
    assert status == 200
    document = body.decode()
    assert '<meta name="lf-revision" content="1" data-lf-runtime>' in document
    assert '<meta name="lf-version" content="1" data-lf-runtime>' in document
    assert "<title>t</title>" in document
    assert published

    status, body = fetch(f"{server}/")
    assert status == 200
    document = body.decode()
    assert '<meta name="lf-revision" content="2" data-lf-runtime>' in document
    assert '<meta name="lf-version" content="2" data-lf-runtime>' in document
    assert "<title>New title</title>" in document


def test_a_bare_ipv6_address_is_bracketed_in_the_url(page_dir):
    """A v6 address is colons all the way down, and the authority separates its port
    with one too."""
    own = server_model.page_root(page_dir, "k")
    assert (
        server_model.page_url(page_dir, "fd00::1", 41999, "k")
        == f"http://[fd00::1]:41999{own}/?t=k"
    )
    assert (
        server_model.page_url(page_dir, "10.20.30.40", 41999, "k")
        == f"http://10.20.30.40:41999{own}/?t=k"
    )


def test_a_hold_comment_can_only_hold_the_widget_it_is_about(server, page_dir):
    """The stronger send is one comment, not a comment followed by a pause action.
    Its target is therefore checked at the comment door: the widget the comment is
    anchored to and nothing inside it, or a forged field could pause another id on
    the page. Which widgets offer the send is their modules' to say."""
    version = page_dir / "index.html"
    version.write_text(
        PAGE.replace(
            "</section>",
            '<lf-test-tasks id="work"><lf-test-task id="goal" status="active" talk>'
            "<strong>Goal</strong></lf-test-task>"
            '<lf-test-task id="plain-goal" status="active"><strong>Plain</strong>'
            "</lf-test-task></lf-test-tasks></section>",
        )
    )
    stamp_version(page_dir)
    revision = files_model.latest_revision(page_dir)
    event = {
        "kind": "comment",
        "revision": revision,
        "text": "Finish the current pass, then pause here.",
        "anchor": {"element": "goal"},
        "holds": "goal",
        "attempt": "hold_comment_good_1",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(event).encode())
    assert status == 200, body
    assert event_model.read_events(page_dir)[-1]["holds"] == "goal"

    ambiguous = {
        **event,
        "anchor": {"element": "goal", "quote": "Goal"},
        "attempt": "hold_comment_bad_quote",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(ambiguous).encode())
    assert status == 400
    assert refused_on(body).code == "hold-target"

    # Another widget than the one the comment is on, and an element that is no widget,
    # held from a comment on the goal or on itself.
    for target, anchor in (
        ("plain-goal", "goal"),
        ("plan", "goal"),
        ("plan", "plan"),
    ):
        bad = {
            **event,
            "anchor": {"element": anchor},
            "holds": target,
            "attempt": f"hold_comment_bad_{target.replace('-', '_')}_{anchor}",
        }
        status, body = fetch(f"{server}/api/event", data=json.dumps(bad).encode())
        assert status == 400
        assert refused_on(body).code == "hold-target"

    # The door reads no declaration, so a comment on a widget whose entry says nothing
    # of threads or holds may hold it.
    undeclared = {
        **event,
        "anchor": {"element": "work"},
        "holds": "work",
        "attempt": "hold_comment_undeclared",
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(undeclared).encode())
    assert status == 200, body
    assert event_model.read_events(page_dir)[-1]["holds"] == "work"


def test_sample_fixtures_share_captured_history_but_isolate_child_gestures(
    server, page_dir
):
    history = [
        {
            "id": "aabb0011",
            "kind": "comment",
            "text": "Review the room",
            "anchor": {"element": "room"},
        },
        {
            "id": "aabb0012",
            "kind": "reply",
            "parent": "aabb0011",
            "author": "agent",
            "text": 'A sample answer\n\n<lf-code id="answer-code">\n<pre><code class="language-python">1</code></pre></lf-code>',
        },
        {
            "kind": "action",
            "widget": "route",
            "verb": "choose",
            "detail": {"value": ["fast"]},
            "revision": 27,
            "answered": True,
        },
    ]
    child_content = '<h1>Room</h1><p id="room">A projector faces the work tables.</p><lf-group id="route-ask" label="Route"><h2 id="route-ask-h">Route</h2><lf-options id="route"><lf-option id="fast">Fast</lf-option><lf-option id="slow">Slow</lf-option></lf-options></lf-group>'

    def template(identity):
        return f'<template id="{identity}" data-sample data-sample-events="fixture">{child_content}</template>'

    source = PAGE.replace(
        "</main>",
        '<script id="fixture" type="application/json">'
        + json.dumps(history)
        + "</script>"
        + template("first")
        + template("second")
        + "</main>",
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    parent_before = event_model.read_events(page_dir)
    # Allocations pinned to the reviewed revision read its fixture bytes, even
    # after the mutable source is edited to a different fixture.
    (page_dir / "index.html").write_text(
        source.replace("Review the room", "Changed fixture")
    )

    def allocate(identity):
        status, raw = fetch(
            server + "/api/samples",
            headers={"Leaf-View-Revision": "1"},
            data=json.dumps({"template": identity}).encode(),
        )
        assert status == 200, raw
        return server + json.loads(raw)["url"]

    def events(child):
        # Each fresh practice page stamps its omitted fixture times at setup.
        return [
            {key: value for key, value in event.items() if key != "ts"}
            for event in sample_log(child)
        ]

    first = allocate("first")
    second = allocate("second")
    initial = events(first)
    assert initial[0]["text"] == "Review the room"
    assert '<lf-code id="answer-code"' in initial[1]["text"]
    assert initial[2]["revision"] == 1
    assert initial[2]["meaning"]["scope"] == "page"
    assert events(second) == initial
    status, raw = fetch(
        first + "api/event",
        data=json.dumps(
            {
                "kind": "reply",
                "revision": 1,
                "parent": "aabb0011",
                "text": "Only the first child",
                "attempt": "fixture-child-reply",
            }
        ).encode(),
    )
    assert status == 200, raw
    assert len(events(first)) == 4
    assert events(second) == initial
    assert event_model.read_events(page_dir) == parent_before
    assert fetch(first + "api/release", data=b"{}")[0] == 200
    reset = allocate("first")
    assert events(reset) == initial


def test_nested_sample_fixtures_resolve_in_the_immediate_parent_document(
    server, page_dir
):
    template = """<script id="fixture" type="application/json">[{"kind":"comment","text":"Outer fixture"}]</script>
<template id="outer" data-sample data-sample-events="fixture">
<h1>Outer</h1>
<script id="fixture" type="application/json">[{"kind":"comment","text":"Nested fixture"}]</script>
<template id="inner" data-sample data-sample-events="fixture"><h1>Inner</h1></template>
</template>"""
    (page_dir / "index.html").write_text(PAGE.replace("</main>", template + "</main>"))
    stamp_version(page_dir)
    parent_before = event_model.read_events(page_dir)

    def allocate(parent, identity):
        status, raw = fetch(
            parent + "api/samples",
            data=json.dumps({"template": identity}).encode(),
        )
        assert status == 200, raw
        return server + json.loads(raw)["url"]

    outer = allocate(server + "/", "outer")
    inner = allocate(outer, "inner")
    assert [event["text"] for event in sample_log(outer)] == ["Outer fixture"]
    assert [event["text"] for event in sample_log(inner)] == ["Nested fixture"]
    assert event_model.read_events(page_dir) == parent_before


def test_teardown_joins_titles_before_restoring_the_environment(
    claimed, tmp_path, isolated_session, monkeypatch
):
    """A pending title cannot escape the test that owns its page.

    Hold the real title worker inside its generator. Teardown must wait for it
    before the worker can see the developer’s own state directory.
    """
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Why here?"}
    )
    started = threading.Event()
    answered = threading.Event()

    def generate(request, page_dir):
        started.set()
        assert answered.wait(timeout=STATED_TIMEOUT), "the title was never released"
        raise RuntimeError("the title stand-in failed")

    thread_titles_model.name_admitted_thread(
        generate, claimed, comment["id"], "s1", "claude-code"
    )
    assert started.wait(timeout=STATED_TIMEOUT), "the title generator did not start"
    [worker] = [
        thread for thread in threading.enumerate() if thread.name == "leaf-thread-title"
    ]
    joining = threading.Event()
    native_join = worker.join

    def observed_join(*args, **kwargs):
        joining.set()
        return native_join(*args, **kwargs)

    monkeypatch.setattr(worker, "join", observed_join)
    with ThreadPoolExecutor(max_workers=1) as pool:
        retirement = pool.submit(retire_test_services, tmp_path, isolated_session)
        try:
            wait_for(
                lambda: joining.is_set() or retirement.done(),
                bool,
                failure="teardown neither joined the pending title nor finished",
            )
            assert joining.is_set(), (
                "teardown returned while its title was still running"
            )
            assert not retirement.done(), "teardown did not wait for its title"
        finally:
            answered.set()
            retirement.result(timeout=STATED_TIMEOUT)
            native_join(timeout=STATED_TIMEOUT)
    assert not worker.is_alive(), "the title outlived its page fixture"


def test_test_teardown_answers_a_title_completion_asked_while_it_retires(
    claimed, tmp_path, isolated_session, monkeypatch
):
    """A title worker that asks its Claude Code session for a completion only once
    teardown has begun is still answered, rather than waiting out
    `inference.base.TIMEOUT` for a hooks module no test runs.

    Hold the real Claude Code generator just before it writes its request, and let
    it go once teardown joins the worker."""
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Why here?"}
    )
    started = threading.Event()
    released = threading.Event()
    ask = thread_titles_model.title_generator(
        claude_code_inference.claude_code_generator("s1")
    )

    def generate(request, page_dir):
        started.set()
        assert released.wait(timeout=STATED_TIMEOUT), "the title was never released"
        return ask(request, page_dir)

    thread_titles_model.name_admitted_thread(
        generate, claimed, comment["id"], "s1", "claude-code"
    )
    assert started.wait(timeout=STATED_TIMEOUT), "the title generator did not start"
    [worker] = [
        thread for thread in threading.enumerate() if thread.name == "leaf-thread-title"
    ]
    native_join = worker.join

    def observed_join(*args, **kwargs):
        released.set()
        return native_join(*args, **kwargs)

    monkeypatch.setattr(worker, "join", observed_join)
    retire_test_services(tmp_path, isolated_session)
    assert not worker.is_alive(), "the title outlived its page fixture"
    [failed] = [
        row
        for row in observation_model.read_observations(claimed)
        if row["source"] == "server" and row["type"] == "thread_title_failed"
    ]
    assert "test ended" in failed["detail"], failed
