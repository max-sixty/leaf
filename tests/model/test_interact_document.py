"""Static document, version, and page-state tests."""

import copy
import gc
import hashlib
import json
import math
import os
import queue
import re
import shlex
import shutil
import signal
import subprocess
import threading
import traceback
import weakref
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    FLOW_PAGE,
    OPTIONS,
    PAGE,
    PAGE_GROUP,
    SHIPPED_PACKAGES,
    STATED_TIMEOUT,
    X,
    Y,
    _board,
    _decided,
    _report,
    _tasks_version,
    append_carried_log_record,
    append_command,
    before_choice,
    check,
    check_findings,
    claim_page,
    command_findings,
    command_notes,
    comment,
    declare_data_input,
    declare_on_page,
    found,
    fresh_process,
    lock_contention,
    model_layer,
    obligations_on_user,
    open_todos,
    publish,
    read_page_data,
    refused_on,
    response_reference,
    stamp,
    state_json,
    vendored_at_another_protocol,
    with_modules,
    write_revision,
)
from model_folds import leaf_page

from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.base import files as files_model
from leaf.base import leases as leases_model
from leaf.base import page_memory as page_memory_model
from leaf.base import schema as schema_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.refusals import Refused
from leaf.commands import agent_state as agent_state_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.log import projection as projection_model
from leaf.records import page_data as page_data_model
from leaf.records import publishing as publishing_model
from leaf.records import reports as reports_model
from leaf.records import revisioning as revisioning_model
from leaf.records import transaction as transaction_model
from leaf.records.authored_checks.documents import message_markup_findings
from leaf.records.authored_checks.source import check_source
from leaf.records.authored_checks.source_history import predecessor_reading
from leaf.serving import revision_delivery as revision_delivery_model
from leaf.serving import samples as samples_model
from leaf.serving.served_state.context import read_page
from leaf.serving.served_state.page import read_served_page
from leaf.source import capture_refusals as capture_refusals_model
from leaf.source import data as data_model
from leaf.source import data_contracts as data_contracts_model
from leaf.source import passages as passages_model
from leaf.source import reading as reading_model
from leaf.source import revision_artifact as artifact_model
from leaf.source import structure as structure_model
from leaf.source.registry.contract import (
    DECLARED_WORDS,
    RANK,
    detail_schema,
    stamp_words,
)
from leaf.source.registry.schema import schema_error
from leaf.source.registry.validation import incoming_registry
from leaf.source.runtime_selection import executing
from leaf.source.vocabulary import load_registry, read_page_registry
from leaf_dev.example_data import captured_value, patch_manifest

# PAGE's group asking, and the same group once the author settles it.
ASKING = '<lf-options id="choice">'
SETTLED = '<lf-options id="choice" settled>'


def test_stamp_installs_or_restores_complete_authored_inputs_before_activation(
    page_dir, tmp_path, monkeypatch
):
    """HTTP activation cannot capture a partially installed replacement.

    Hold a valid first module write while another reader reaches the actual page
    transaction. A later missing dependency refuses stamp; the reader must see the
    previous complete input set after rollback, with no intermediate revision.
    """
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "a.js").write_text("export const a = 1;")
    (authored / "b.js").write_text("export const b = 1;")
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>",
            '<script type="module" src="/page/a.js"></script>'
            '<script type="module" src="/page/b.js"></script></head>',
        )
    )
    publishing_model.cmd_stamp(page_dir, "Original")
    previous = publishing_model.authored_files(page_dir / "index.html", authored)
    expected = state_json(page_dir)["source"]["digest"]
    first = files_model.latest_revision(page_dir)
    log = (page_dir / "events.jsonl").read_bytes()
    candidate = tmp_path / "candidate"
    (candidate / "page").mkdir(parents=True)
    publishing_model.write_authored_files(candidate, previous, {})
    (candidate / "page/a.js").write_text("export const a = 2;")
    (candidate / "page/b.js").write_text("import './missing.js';")
    reached = threading.Event()
    release = threading.Event()
    original_write = Path.write_bytes

    def hold_first_write(path, data):
        result = original_write(path, data)
        if path == authored / "a.js" and data == b"export const a = 2;":
            reached.set()
            assert release.wait(timeout=STATED_TIMEOUT)
        return result

    monkeypatch.setattr(Path, "write_bytes", hold_first_write)
    blocked = lock_contention(monkeypatch, page_dir / "events.jsonl")
    with ThreadPoolExecutor(max_workers=2) as executor:
        replacing = executor.submit(
            publishing_model.cmd_stamp,
            page_dir,
            "Candidate",
            replace=(candidate, expected),
        )
        try:
            assert reached.wait(timeout=STATED_TIMEOUT)
            activating = executor.submit(revisioning_model.activate_source, page_dir)
            assert blocked.wait(timeout=STATED_TIMEOUT), (
                "source activation did not wait for the complete replacement"
            )
        finally:
            release.set()
        with pytest.raises(Refused, match=r"missing\.js"):
            replacing.result(timeout=STATED_TIMEOUT)
        activated = activating.result(timeout=STATED_TIMEOUT)
    assert activated.revision == first and not activated.created
    assert (
        publishing_model.authored_files(page_dir / "index.html", authored) == previous
    )
    assert (page_dir / "events.jsonl").read_bytes() == log

    (candidate / "page/b.js").write_text("export const b = 2;")
    publishing_model.cmd_stamp(page_dir, "Complete", replace=(candidate, expected))
    value_2 = files_model.latest_revision(page_dir)
    assert value_2 is not None
    assert first is not None
    assert value_2 > first
    assert first is not None
    assert artifact_model.read_artifact(page_dir, first).resources[
        "/page/a.js"
    ].data == (b"export const a = 1;")
    with pytest.raises(Refused, match="authored inputs changed"):
        publishing_model.cmd_stamp(page_dir, "Stale", replace=(candidate, expected))


def test_page_state_digest_guards_the_complete_authored_tree(page_dir, tmp_path):
    """CLI authors can publish a candidate without overwriting another file edit."""
    initial = state_json(page_dir)["source"]["digest"]
    companion = page_dir / "page" / "nested" / "notes.txt"
    companion.parent.mkdir(parents=True, exist_ok=True)
    companion.write_text("Original notes")
    added = state_json(page_dir)["source"]["digest"]
    assert added != initial

    candidate = tmp_path / "candidate"
    candidate.mkdir()
    shutil.copy2(page_dir / "index.html", candidate / "index.html")
    shutil.copytree(page_dir / "page", candidate / "page")
    source = candidate / "index.html"
    source.write_text(
        source.read_text().replace("<h2>Plan</h2>", "<h2>Updated plan</h2>")
    )
    command = [
        "page",
        "stamp",
        str(page_dir),
        "--replace",
        str(candidate),
        added,
        "--text",
        "Updated plan",
    ]

    companion.write_text("Another author's notes")
    edited = state_json(page_dir)["source"]["digest"]
    assert edited not in {initial, added}
    refused = CliRunner().invoke(cli_model.cli, command)
    assert refused.exit_code != 0 and "authored inputs changed" in refused.output
    assert companion.read_text() == "Another author's notes"

    companion.unlink()
    deleted = state_json(page_dir)["source"]["digest"]
    assert deleted == initial
    refused = CliRunner().invoke(cli_model.cli, command)
    assert refused.exit_code != 0 and "authored inputs changed" in refused.output
    assert not companion.exists()

    (candidate / "page" / "nested" / "notes.txt").unlink()
    command[command.index("--replace") + 2] = deleted
    stamped = CliRunner().invoke(cli_model.cli, command)
    assert stamped.exit_code == 0, stamped.output
    assert "Updated plan" in (page_dir / "index.html").read_text()
    assert state_json(page_dir)["source"]["digest"] != deleted


@pytest.mark.parametrize("invalid_source", [b"", None])
def test_page_state_digest_can_repair_invalid_or_missing_source(
    page_dir, tmp_path, invalid_source
):
    source = page_dir / "index.html"
    candidate = tmp_path / "candidate"
    candidate.mkdir()
    shutil.copy2(source, candidate / "index.html")
    valid = state_json(page_dir)["source"]["digest"]
    if invalid_source is None:
        source.unlink()
    else:
        source.write_bytes(invalid_source)
    invalid = state_json(page_dir)["source"]
    assert invalid["error"] and not invalid["live"]
    assert invalid["digest"] != valid
    repaired = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "stamp",
            str(page_dir),
            "--replace",
            str(candidate),
            invalid["digest"],
            "--text",
            "Repaired source",
        ],
    )
    assert repaired.exit_code == 0, repaired.output
    assert state_json(page_dir)["source"]["digest"] == valid


def test_a_revision_captures_the_complete_dependency_graph(page_dir):
    authored = page_dir / "page"
    (authored / "nested").mkdir(parents=True)
    (authored / "app.js").write_text(
        'import { value } from "./nested/value.js"; '
        'import "/runtime/widget-api.js"; import "/vendor/effect-ui.js"; window.result = value;'
    )
    (authored / "nested" / "value.js").write_text(
        'export { value } from "../value.js";'
    )
    (authored / "value.js").write_text("export const value = 1;")
    (authored / "style.css").write_text('@import "./nested/theme.css";')
    (authored / "nested" / "theme.css").write_text(
        'main { background-image: url("../image.svg"); }'
    )
    (authored / "image.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    (authored / "inline.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    html = PAGE.replace(
        "</head>",
        '<script type="module" src="/page/app.js"></script>'
        '<link rel="stylesheet" href="/page/style.css">'
        "<style>/*</style><style>main { background: url(/page/inline.svg) }</style></head>",
    )
    (page_dir / "index.html").write_text(html)

    first = revisioning_model.activate_source(page_dir)
    assert first.error is None, first.error
    assert first.created
    assert first.revision is not None
    artifact = artifact_model.read_artifact(page_dir, first.revision)
    assert artifact.html == html.encode()
    assert {
        "/page/app.js",
        "/page/nested/value.js",
        "/page/value.js",
        "/page/style.css",
        "/page/nested/theme.css",
        "/page/image.svg",
    } <= artifact.resources.keys()
    # The public module app.js imports is the runtime's, which the delivering Leaf
    # supplies, so the revision holds none of it.
    assert "/runtime/widget-api.js" not in artifact.resources
    assert "/vendor/effect-ui.js" not in artifact.resources
    assert "/vendor/effect-ui.js" in executing(artifact).resources
    assert artifact.resources["/page/image.svg"].mime == "image/svg+xml"
    assert artifact.resources["/page/inline.svg"].mime == "image/svg+xml"
    assert artifact.resources["/page/app.js"].mime == "application/javascript"
    assert artifact.registry == read_page_registry(page_dir).registry
    assert artifact.implementations["lf-options"]["path"] == "/widgets/lf-options.js"
    # The layer and the runtime are the delivering Leaf's, so the revision holds
    # neither, and a document runs with both.
    for supplied in ("/widgets/lf-options.js", "/vendor/plot.LICENSES.txt", "/leaf.js"):
        assert supplied not in artifact.resources
        assert supplied in executing(artifact).resources
    assert artifact_model.read_artifact(page_dir, first.revision) is artifact
    unchanged = revisioning_model.activate_source(page_dir)
    assert not unchanged.created and unchanged.revision == first.revision

    (authored / "value.js").write_text("export const value = 2;")
    second = revisioning_model.activate_source(page_dir)
    assert second.error is None, second.error
    assert second.created and second.revision == first.revision + 1
    assert second.revision is not None
    changed = artifact_model.read_artifact(page_dir, second.revision)
    assert changed.digest != artifact.digest
    assert changed.resources["/page/value.js"].data == b"export const value = 2;"
    historical = artifact_model.read_artifact(page_dir, first.revision)
    assert historical.resources["/page/value.js"].data == b"export const value = 1;"


def test_a_sample_child_stages_its_revision_without_fsync(page_dir, monkeypatch):
    """A sample's child lives only in this server, so nothing reads its revision
    after a crash and staging it pays for no fsync, while a page's own revision
    is still made durable."""
    template = (
        '<template id="practice" data-sample><h1>Practice</h1>'
        "<p>Child text.</p></template>"
    )
    (page_dir / "index.html").write_text(PAGE.replace("</main>", template + "</main>"))
    synced = []
    fsync = os.fsync

    def recording(descriptor):
        if any(
            frame.filename.endswith("revision_artifact.py")
            for frame in traceback.extract_stack()
        ):
            synced.append(descriptor)
        return fsync(descriptor)

    monkeypatch.setattr(os, "fsync", recording)
    parent = revisioning_model.activate_source(page_dir)
    assert parent.error is None, parent.error
    assert synced, "a page's own revision is made durable"

    synced.clear()
    assert parent.revision is not None
    artifact = artifact_model.read_artifact(page_dir, parent.revision)
    document = artifact_model.read_revision(page_dir, parent.revision).document
    samples = samples_model.Samples()
    identity = samples.create(
        page_dir, artifact, document, [], {"sources": {}}, "practice", None, None
    )
    child = samples.pages[identity].directory
    assert files_model.latest_revision(child) == 1
    assert synced == []


def test_a_revision_holds_every_page_file_with_its_served_type(page_dir):
    """Page code fetches files by URLs it computes, which no capture can read, so a
    revision holds all of `page/`, each typed as an ordinary site would serve it.
    Hidden files, such as Finder's, stay out, so they never make a revision."""
    authored = page_dir / "page"
    files = {
        "data.json": "application/json",
        "tables/rows.csv": "text/csv",
        "notes.txt": "text/plain",
        "engine.wasm": "application/wasm",
        "face.woff2": "font/woff2",
        "photo.PNG": "image/png",
        "fragment.html": "text/html",
        "blob.unknown-suffix": "application/octet-stream",
    }
    for name in files:
        (authored / name).parent.mkdir(parents=True, exist_ok=True)
        (authored / name).write_text(name)
    (authored / ".DS_Store").write_text("finder")
    (authored / ".cache").mkdir()
    (authored / ".cache" / "state.json").write_text("{}")

    first = revisioning_model.activate_source(page_dir)
    assert first.error is None, first.error
    assert first.revision is not None
    artifact = artifact_model.read_artifact(page_dir, first.revision)
    page = {
        path: resource.mime
        for path, resource in artifact.resources.items()
        if path.startswith("/page/")
    }
    assert page == {f"/page/{name}": mime for name, mime in files.items()}

    (authored / ".DS_Store").write_text("finder moved an icon")
    assert not revisioning_model.activate_source(page_dir).created
    (authored / "data.json").write_text('{"value": 2}')
    second = revisioning_model.activate_source(page_dir)
    assert second.created
    assert second.revision is not None
    changed = artifact_model.read_artifact(page_dir, second.revision)
    assert changed.resources["/page/data.json"].data == b'{"value": 2}'


def test_module_capture_reads_javascript_syntax_and_rewrites_only_imports(page_dir):
    authored = page_dir / "page"
    authored.mkdir()
    (authored / "value.js").write_text("export const value = 1;")
    (authored / "options.js").write_text("export const options = true;")
    module = """// import "https://outside.example/comment.js";
const text = 'import "./missing.js"';
const pattern = /import\\("missing"\\)/;
const template = `import "./missing.js" ${await import('./value.js')}`;
export { value } from "./value.js";
const options = await import(/* module */ './options.js', { /* preserved */ });
const computed = import(text, { with: { type: './missing.js' } });
"""
    (authored / "app.js").write_text(module)
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>", '<script type="module" src="/page/app.js"></script></head>'
        )
    )

    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    assert activated.revision is not None
    artifact = artifact_model.read_artifact(page_dir, activated.revision)
    resource = artifact.resources["/page/app.js"]
    rewritten = revision_delivery_model.rebase_module(
        resource.data, "/page/app.js", lambda path: "/revisions/captured" + path
    )
    assert rewritten.decode() == module.replace(
        "import('./value.js')", 'import("/revisions/captured/page/value.js")'
    ).replace('from "./value.js"', 'from "/revisions/captured/page/value.js"').replace(
        "'./options.js'", '"/revisions/captured/page/options.js"'
    )
    assert (
        artifact.resources["/page/options.js"].data == b"export const options = true;"
    )


def test_invalid_dependencies_leave_the_previous_revision_active(page_dir, tmp_path):
    authored = page_dir / "page"
    authored.mkdir()
    (authored / "data.json").write_text('{"value": 1}')
    (authored / "notes.txt").write_text("notes")
    outside = tmp_path / "outside.js"
    outside.write_text("export const value = 1;")
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    previous = files_model.latest_revision(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>", '<script type="module" src="/page/app.js"></script></head>'
        )
    )
    for source, code in [
        ('import "./missing.js";', "dependency-unreadable"),
        ('import "ftp://outside.example/module.js";', "dependency-not-local"),
        ('import "../../outside.js";', "module-outside-page"),
        ('import "./%2e%2e/%2e%2e/outside.js";', "module-outside-page"),
        ('import "%2Foutside.js";', "module-not-local"),
        ('import "page/app.js";', "module-not-local"),
        ('import " ./app.js";', "module-not-local"),
        ('import "/page/%2e%2e/outside.js";', "module-outside-page"),
        ('import "./data.json?variant";', "dependency-not-local"),
        ('import "./data.json#variant";', "dependency-not-local"),
        ('import "/runtime/events.js";', "module-outside-page"),
        ('import "./notes.txt";', "module-type"),
        ('import "./data\\u002ejson";', "dependency-not-local"),
        # A symlink out of page/ is refused whether or not anything names it, since
        # the revision would hold the outside file either way.
        ('import "./escape.js";', "dependency-symlink"),
        ("export {};", "dependency-symlink"),
    ]:
        if code == "dependency-symlink" and not (authored / "escape.js").is_symlink():
            (authored / "escape.js").symlink_to(outside)
        (authored / "app.js").write_text(source)
        refused = revisioning_model.activate_source(page_dir)
        assert refused.error, source
        assert refused.revision == previous and not refused.created
        assert files_model.latest_revision(page_dir) == previous
        _, findings = check_findings(page_dir)
        assert [finding.code for finding in findings] == [code], source


def test_an_interrupted_capture_never_publishes_a_partial_revision(
    page_dir, monkeypatch
):
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    previous = files_model.latest_revision(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Revised plan</h2>")
    )
    link = artifact_model.os.link

    def interrupt_commit(source, destination):
        raise OSError("interrupted before the activation marker")

    monkeypatch.setattr(artifact_model.os, "link", interrupt_commit)
    with pytest.raises(OSError, match="activation marker"):
        revisioning_model.activate_source(page_dir)
    assert files_model.latest_revision(page_dir) == previous
    assert previous is not None
    assert artifact_model.read_artifact(page_dir, previous).html == PAGE.encode()

    monkeypatch.setattr(artifact_model.os, "link", link)
    recovered = revisioning_model.activate_source(page_dir)
    assert recovered.error is None and recovered.revision == previous + 1
    assert recovered.revision is not None
    assert (
        artifact_model.read_artifact(page_dir, recovered.revision).html
        == (page_dir / "index.html").read_bytes()
    )


def _replace_manifest(page_dir, revision):
    manifest_path = (
        files_model.revision_path(page_dir, revision).with_suffix("") / "manifest.json"
    )
    manifest = json.loads(manifest_path.read_text())
    manifest["implementations"] = {}
    files_model.replace_files(
        [(manifest_path, json.dumps(manifest, sort_keys=True).encode(), False)]
    )


def test_artifact_read_refuses_a_replaced_immutable_manifest(page_dir):
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    revision = files_model.latest_revision(page_dir)
    _replace_manifest(page_dir, revision)

    with pytest.raises(capture_refusals_model.ArtifactError) as refused:
        assert revision is not None
        artifact_model.read_artifact(page_dir, revision)
    assert [finding.code for finding in refused.value.findings] == ["manifest-digest"]


def test_artifact_cache_holds_a_bundle_by_its_content_addressed_path(page_dir):
    """A revision's name carries its manifest's digest, so a held bundle is read
    once; a later change to its files is not reread."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    revision = files_model.latest_revision(page_dir)
    assert revision is not None
    first = artifact_model.read_artifact(page_dir, revision)
    _replace_manifest(page_dir, revision)

    assert artifact_model.read_artifact(page_dir, revision) is first


def test_stylesheet_dependencies_obey_the_same_capture_boundary(page_dir):
    authored = page_dir / "page"
    authored.mkdir()
    (authored / "data.json").write_text('{"value": 1}')
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    (page_dir / "index.html").write_text(
        PAGE.replace("</head>", '<link rel="stylesheet" href="/page/style.css"></head>')
    )
    previous = files_model.latest_revision(page_dir)
    # Each refusal names the file to repair: the sheet, or the file it loads.
    sheet = "/page/style.css"
    for css, code, file in [
        ('@import "ftp://outside.example/style.css";', "dependency-not-local", sheet),
        ('@import "./data.json";', "css-import", sheet),
        ('@import url("./data.json");', "css-import", sheet),
        # A refused import loads nothing, so what it names is neither read nor
        # refused again.
        ('@import url("./missing.json");', "css-import", sheet),
        ("@import url(a b);", "css-syntax", sheet),
        ("main { background: url(a b); }", "css-syntax", sheet),
        # A parse tinycss2 can't serialize is refused, not a crash of the check.
        ("main { color: red; } }", "css-syntax", sheet),
        # An unterminated string in url() is one syntax error, not a refused URL.
        ('main { background: url("x.svg }', "css-syntax", sheet),
        (
            'main { background: url("../../private.svg"); }',
            "dependency-outside-page",
            sheet,
        ),
        (
            'main { background: url("./missing.svg"); }',
            "dependency-unreadable",
            "/page/missing.svg",
        ),
    ]:
        (authored / "style.css").write_text(css)
        refused = revisioning_model.activate_source(page_dir)
        assert refused.error, css
        assert refused.revision == previous and not refused.created
        _, findings = check_findings(page_dir)
        assert [
            (f.code, f.values.get("file", f.values.get("sheet"))) for f in findings
        ] == [(code, file)], css


def test_one_check_reports_every_capture_problem(page_dir, tmp_path):
    """An author with several bad references fixes them all from one check, and a
    save names the same ones: capture goes on past each refused reference, in the
    same file, in other files, and in files nothing names."""
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "data.json").write_text('{"value": 1}')
    (authored / "app.js").write_text(
        'import "lodash";\nimport "../../outside.js";\nimport "./missing.js";\n'
    )
    (authored / "style.css").write_text(
        'main { background: url(a b); }\np { background: url("../../private.svg"); }'
    )
    (authored / "unnamed.js").write_text('import "react";')
    (authored / "escape.js").symlink_to(tmp_path / "outside.js")
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>",
            '<script type="module" src="/page/app.js"></script>'
            '<link rel="stylesheet" href="/page/style.css">'
            '<link rel="stylesheet" href="/page/data.json"></head>',
        )
    )

    status, findings = check_findings(page_dir)

    assert status == 1
    assert sorted(
        (
            f.code,
            f.values.get("file", f.values.get("sheet")),
            f.values.get("specifier"),
        )
        for f in findings
    ) == [
        ("css-syntax", "/page/style.css", None),
        ("dependency-outside-page", "/page/style.css", "../../private.svg"),
        ("dependency-symlink", "/page/escape.js", None),
        ("dependency-unreadable", "/page/missing.js", None),
        ("module-not-local", "/page/app.js", "lodash"),
        ("module-not-local", "/page/unnamed.js", "react"),
        ("module-outside-page", "/page/app.js", "../../outside.js"),
        ("stylesheet-type", "/page/data.json", None),
    ]
    refused = revisioning_model.activate_source(page_dir)
    assert refused.error == "; ".join(map(str, findings))


def test_one_check_reports_markup_and_capture_problems_each_once(page_dir):
    """A markup error doesn't hold back what the capture finds, so an author repairs
    both from one check. Where the two read the same thing, one of them reports it:
    the document's own CSS is the markup check's, and a /media/ file the page won't
    answer is the capture's, whether markup or a stylesheet names it."""
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "style.css").write_text(
        'p { background: url("/media/0000000000000002.png"); }'
    )
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>",
            '<style>p { color: "unterminated\n; }</style>'
            '<link rel="stylesheet" href="/page/style.css">'
            '<script type="module" src="/page/missing.js"></script></head>',
        ).replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><p id="twice">One</p><p id="twice">Two</p>'
            '<img id="missing-shot" src="/media/0000000000000001.png" alt="missing">'
            '<img id="unserved-shot" src="/media/shot.png" alt="unserved">',
        )
    )

    status, findings = check_findings(page_dir)

    assert status == 1
    assert sorted(
        (f.code, f.values.get("file") or f.values.get("ref") or f.values.get("sheet"))
        for f in findings
    ) == [
        ("css-syntax", "page <style> (line 5)"),
        ("dependency-unreadable", "/page/missing.js"),
        ("duplicate-ids", None),
        ("missing-media", "/media/0000000000000001.png"),
        ("missing-media", "/media/0000000000000002.png"),
        ("unserved-media", "/media/shot.png"),
    ]


@pytest.mark.parametrize(
    "authored, at",
    [
        ("<script>window.x = 1;</script>", "</main>"),
        ('<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>', "</main>"),
        ('<script type="module" async src="https://unpkg.com/d3"></script>', "</main>"),
        ("<script>window.x = 1;</script>", "</body>"),
    ],
    ids=["inline-classic", "blocking-classic", "async-module", "after-main"],
)
def test_a_page_runs_a_script_of_any_kind(page_dir, authored, at):
    """A page's scripts are its author's, classic or module, from any server; delivery
    holds each until the runtime mounts the page (`revision_delivery.wrap_source_template`)."""
    (page_dir / "index.html").write_text(PAGE.replace(at, f"{authored}{at}"))
    assert revisioning_model.activate_source(page_dir).error is None


def test_a_quote_crosses_an_upgraded_verbatim_wrapper(page_dir):
    quote = "jobs/backfill.py:88. Which plan should lead?"

    result = comment(page_dir, "--quote", quote, "--text", "compare these")

    assert result.exit_code == 0, result.output
    anchor = json.loads(result.output)["anchor"]
    assert anchor["quote"] == quote
    assert anchor["section"] == "plan"


def test_an_anchorless_comment_uses_the_last_good_revision_during_an_edit(page_dir):
    """A general comment captures no source, so an unfinished edit cannot block it."""
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    revision = files_model.latest_revision(page_dir)
    (page_dir / "index.html").write_text("<main>unfinished")

    result = comment(page_dir, "--text", "What should change?")

    assert result.exit_code == 0, result.output
    event: dict = json.loads(result.output)
    assert event["revision"] == revision
    assert "anchor" not in event

    [anchored] = command_findings(
        "thread",
        "create",
        page_dir,
        "--quote",
        "Plan",
        "--text",
        "Change this",
        "--title",
        "Agent thread",
    )
    assert (anchored.code, anchored.values["operation"]) == ("invalid-source", "anchor")


def test_file_readings_follow_browser_tree_recovery():
    html = (
        '<main id="page"><table id="grid"><p id="lead">Lead'
        '<tr><td>Cell</table><p id="tail">Tail</main>'
    )

    parsed = structure_model.SourceDocument(html)
    [main] = parsed.authoring.content
    assert [node["tag"] for node in main["content"]] == ["p", "table", "p"]
    assert [node["tag"] for node in main["content"][1]["content"]] == ["tr"]

    passages = passages_model.page_passages(parsed)
    assert passages.text == "Lead Cell Tail"
    assert passages.enclosing["lead"] == ("page", "lead")
    assert passages.enclosing["grid"] == ("page", "grid")


@pytest.mark.parametrize(
    ("fragment", "tags", "ids"),
    [
        (
            '<tr id="row"><td id="number">12</td></tr>',
            ["tr", "td"],
            {"row", "number"},
        ),
        (
            (
                '<option id="first">First</option><optgroup id="group">'
                '<option id="second">Second</option></optgroup>'
            ),
            ["option", "optgroup", "option"],
            {"first", "group", "second"},
        ),
    ],
    ids=["table", "select"],
)
def test_example_fragments_retain_context_sensitive_elements(fragment, tags, ids):
    parsed = structure_model.SourceDocument(fragment, fragment=True)
    assert [node["tag"] for node in parsed.authoring.nodes] == tags
    assert parsed.ids == ids
    assert parsed.authoring.errors == [] and parsed.authoring.unclosed == []


@pytest.mark.parametrize(
    "case",
    json.loads((Path(__file__).parents[1] / "option_markdown_cases.json").read_text()),
)
def test_added_option_file_words_match_browser_cases(case):
    """An option the user added reads its typed words as the browser draws them, as
    inline Markdown (body-text.test.mjs reads the same cases), while an authored
    option's words are its HTML's."""
    source = structure_model.SourceDocument(
        '<main><lf-options id="choices"><lf-option id="authored">'
        "Leave it to the _widget_</lf-option></lf-options></main>"
    )
    registry = json.loads((schema_model.DEFAULT_PACKAGE / "registry.json").read_text())
    added = {"tag": "lf-option", "id": "added", "text": case["source"]}
    passages = passages_model.page_passages(
        source, registry, additions={"choices": [added]}
    )
    assert passages.text == f"Leave it to the _widget_ {case['words']}"


def test_markdown_body_passages_preserve_source_state_and_read_visible_words():
    """Authored and replayed Markdown share anchors without losing their source value."""
    registry: dict[str, dict] = with_modules(
        {
            "lf-draft": {
                "content": "markdown",
                "verbatim": True,
            }
        },
        "lf-draft",
    )
    source = "**Keep** `--dry-run`.\n\n- First\n- [Second](https://example.com)"
    doc = structure_model.SourceDocument(
        f'<main><lf-draft id="note"><pre>{source}</pre></lf-draft></main>'
    )
    reading = reading_model.SourceReading(doc, registry)
    assert reading.spoken["note"].words == "Keep --dry-run. First Second"
    spec = {"record": {"kind": "body"}}
    assert (
        projection_model.markup_value(
            "note",
            spec,
            doc.by_id,
            projection_model.attribute_marks(doc.by_id, reading.spoken, registry),
        )
        == source
    )
    edited = "**Changed** `--dry-run`.\n\n- First\n- [Second](https://example.com)"
    projected = passages_model.page_passages(
        doc, registry, rewrites={"note": ("edit", edited)}
    )
    assert projected.text == "Changed --dry-run. First Second"


def test_structural_errors_distinguish_recovery_from_ambiguous_source():
    optional = structure_model.SourceDocument("<main><p>First<div>Second</div></main>")
    assert optional.authoring.errors == []
    assert optional.authoring.unclosed == []

    unclosed = structure_model.SourceDocument("<main><section>Text</main>")
    assert unclosed.authoring.unclosed == [("section", 1)]

    caption = structure_model.SourceDocument(
        "<main><table><caption>Title<tbody><tr><td>Cell</table></main>"
    )
    assert caption.authoring.unclosed == []

    svg = structure_model.SourceDocument(
        '<main><svg id="plot"><circle cx="5" cy="5" r="4"/></main>'
    )
    assert svg.authoring.unclosed == [("svg", 1)]

    duplicate_body = structure_model.SourceDocument(
        "<body><main>Text</main></body><body></body>"
    )
    assert duplicate_body.authoring.body_lines == [1, 1]


def construction_nodes(content):
    """Index a thread message's emitted construction by id."""
    nodes = {}
    for node in content:
        if isinstance(node, dict):
            if identity := node["attrs"].get("id"):
                nodes[identity] = node
            nodes.update(construction_nodes(node["content"]))
    return nodes


def folded(page_dir, board="b1"):
    """Each column of `board` in the order the page draws it, as `leaf page state`
    gives it on the board's element, so an agent rewriting a column copies the order
    rather than rebuilding it from the moves in force."""
    (element,) = (
        element
        for element in state_json(page_dir)["elements"]
        if element["id"] == board and element["thread"] is None
    )
    return element["order"]["move"]


def test_undoing_one_cards_move_leaves_the_other_cards_order(page_dir):
    """Card d goes to the top, card c right under it, then d's move is undone: c
    keeps its place above a, since the move that put it there still stands. An index
    re-read against the column d's undo left would put c under a."""
    cards = [(c, "", c.upper()) for c in ("a", "b", "c", "d")]
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", _board(cards, []) + "</main>")
    )
    publish(page_dir)
    moved = [
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "b1",
                "action": "move",
                "detail": {"unit": card, "value": "c-todo", "rank": rank},
            },
        )
        # The ranks lf-board sends: d before a's "1", then c between d and a.
        for card, rank in (("d", "0i"), ("c", "0r"))
    ]

    assert folded(page_dir)["c-todo"] == ["d", "c", "a", "b"]
    append_command(
        page_dir, {"kind": "undo", "author": "user", "undoes": moved[0]["id"]}
    )
    assert folded(page_dir)["c-todo"] == ["c", "a", "b", "d"]


RANK_CASES = json.loads((Path(__file__).parents[1] / "rank_cases.json").read_text())


def test_rank_rules_match_the_browser_cases():
    """`tests/runtime/board-order.test.mjs` reads the same cases against
    `lib/rank.js`, so the two runtimes rank authored units alike and the
    append door admits what a widget computes."""
    assert RANK == RANK_CASES["pattern"]
    for index, rank in RANK_CASES["authored"]:
        assert projection_model.authored_rank(index) == rank
        assert re.fullmatch(RANK, rank)
    assert all(re.fullmatch(RANK, r) for r in RANK_CASES["valid"])
    assert not any(re.fullmatch(RANK, r) for r in RANK_CASES["invalid"])
    # The append door reads the rank through the detail schema, whose `pattern`
    # searches rather than fully matches, so it must refuse the same cases.
    board = model_layer()["lf-board"]
    rank = detail_schema(board, board["verbs"]["move"])["properties"]["rank"]
    assert not any(schema_error(rank, r) is None for r in RANK_CASES["invalid"])
    assert all(schema_error(rank, r) is None for r in RANK_CASES["valid"])


@pytest.mark.parametrize(
    "case", RANK_CASES["folds"], ids=[case["name"] for case in RANK_CASES["folds"]]
)
def test_the_position_fold_matches_the_browser_cases(case):
    """`tests/runtime/board-order.test.mjs` folds the same authored containers and
    moves in force through `foldWidgetStates`, so the two runtimes leave every
    container in one order."""
    registry = model_layer()
    columns = "".join(
        f'<lf-column id="{column}" label="{column}">'
        + "".join(f'<lf-card id="{card}">{card}</lf-card>' for card in cards)
        + "</lf-column>"
        for column, cards in case["authored"].items()
    )
    document = structure_model.SourceDocument(
        f'<main><lf-board id="board">{columns}</lf-board></main>'
    )
    spec = registry["lf-board"]["verbs"]["move"]
    desired = {
        ("board", move["card"], "move"): (
            {
                "seq": seq,
                "id": f"move-{seq}",
                "detail": {
                    "unit": move["card"],
                    "value": move["to"],
                    "rank": move["rank"],
                },
                "widget": "board",
            },
            spec,
        )
        for seq, move in enumerate(case["moves"], start=1)
    }
    projection = projection_model.StateProjection(
        actions={},
        reports={},
        desired=desired,
        report_settlements={},
        classified={},
        in_force={},
        # A translated rank stands in place of the one the move names
        # (`StateProjection.ranks`).
        ranks={
            f"move-{seq}": move["translated"]
            for seq, move in enumerate(case["moves"], start=1)
            if "translated" in move
        },
    )
    order = projection_model.folded_positions(
        "board",
        "move",
        spec["record"],
        projection_model.AuthoredOrders(document.by_id, registry),
        projection,
    )
    assert order == case["order"]


def test_a_position_is_never_read_as_one_actions_markup_value():
    """A unit's place is read against the whole fold (`folded_positions`); reading it
    the way a pick or a value is read would fall through to the unit's words."""
    spec = {"record": {"kind": "position", "within": "lf-column"}}
    with pytest.raises(ValueError, match="folded_positions"):
        projection_model.markup_value("x", spec, {}, {})


def _todo_order(page_dir):
    return folded(page_dir)["c-todo"]


def _write_board(page_dir, todo, done=()):
    def cards(ids):
        return [(c, "", c.upper()) for c in ids]

    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", _board(cards(todo), cards(done)) + "</main>")
    )


def _move(page_dir, card, to, rank, revision=1):
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": revision,
            "widget": "b1",
            "action": "move",
            "detail": {"unit": card, "value": to, "rank": rank},
        },
    )


def _drop_x_between_a_and_b(page_dir):
    """v1 has todo `a b c` and x in done; the user drops x between a and b, at the
    rank lf-board computes between their authored ranks."""
    _write_board(page_dir, "abc", "x")
    publish(page_dir)
    move = _move(page_dir, "x", "c-todo", "1i")
    assert _todo_order(page_dir) == ["a", "x", "b", "c"]
    return move


def test_a_version_that_adds_cards_beside_a_move_leaves_it_in_force(page_dir):
    """A version that adds a card to the column the user moved a card into, without
    writing the moved card there, hasn't written the move: the card stays where the
    user put it, and the user can still take the move back."""
    _write_board(page_dir, "abc")
    publish(page_dir)
    move = _move(page_dir, "a", "c-done", "i")
    _write_board(page_dir, "abc", "n")
    assert check(page_dir).exit_code == 0, check(page_dir).output
    publish(page_dir)
    order = folded(page_dir)
    assert "a" in order["c-done"] and order["c-todo"] == ["b", "c"]
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": move["id"]})
    assert folded(page_dir) == {"c-todo": ["a", "b", "c"], "c-done": ["n"]}


def test_a_version_that_adds_cards_beside_a_reorder_leaves_it_in_force(page_dir):
    """A card moved up its own column stays there while a version only adds or
    removes other cards, keeping the order of those the move's revision listed."""
    _write_board(page_dir, "abc")
    publish(page_dir)
    _move(page_dir, "c", "c-todo", "0i")
    _write_board(page_dir, "abcn")
    publish(page_dir)
    assert _todo_order(page_dir) == ["c", "a", "b", "n"]
    _write_board(page_dir, "bcn")
    publish(page_dir)
    assert _todo_order(page_dir) == ["c", "b", "n"]


def _undo(page_dir, move):
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": move["id"]})


def test_a_moved_card_with_no_unmoved_card_above_it_stays_first(page_dir):
    """The user moved d to the top. A version that swaps a and b and leaves d last
    keeps d first, and the user can still take the move back."""
    _write_board(page_dir, "abcd")
    publish(page_dir)
    move = _move(page_dir, "d", "c-todo", "0i")
    _write_board(page_dir, "bacd")
    publish(page_dir)
    assert _todo_order(page_dir) == ["d", "b", "a", "c"]
    _undo(page_dir, move)
    assert _todo_order(page_dir) == ["b", "a", "c", "d"]


def test_a_moved_card_stays_right_after_the_card_above_it(page_dir):
    """The user dropped x right after a. A version that writes it there beside a card
    it adds above keeps it there, and so does a later version that moves x itself
    after c: x stays right after a, ahead of c."""
    _drop_x_between_a_and_b(page_dir)
    _write_board(page_dir, "naxbc")
    publish(page_dir)
    assert _todo_order(page_dir) == ["n", "a", "x", "b", "c"]
    _write_board(page_dir, "nacxb")
    publish(page_dir)
    assert _todo_order(page_dir) == ["n", "a", "x", "c", "b"]


def test_cards_moved_into_one_gap_keep_their_order(page_dir):
    """The user dropped e right after a, then d right after e. A version that writes
    e in and leaves d last keeps d right after e."""
    _write_board(page_dir, "abcde")
    publish(page_dir)
    _move(page_dir, "e", "c-todo", "1i")
    _move(page_dir, "d", "c-todo", "1r")
    assert _todo_order(page_dir) == ["a", "e", "d", "b", "c"]
    _write_board(page_dir, "aebcd")
    publish(page_dir)
    assert _todo_order(page_dir) == ["a", "e", "d", "b", "c"]


def test_undo_reveals_a_hidden_move_where_the_user_left_it(page_dir):
    """The user dropped x right after a, then moved it to the end. A version adds a
    card at the top. Undoing the second move puts x back right after a, since the
    version placed the hidden move too."""
    _drop_x_between_a_and_b(page_dir)
    move = _move(page_dir, "x", "c-todo", "4")
    _write_board(page_dir, "nabc", "x")
    publish(page_dir)
    assert _todo_order(page_dir) == ["n", "a", "b", "c", "x"]
    _undo(page_dir, move)
    assert _todo_order(page_dir) == ["n", "a", "x", "b", "c"]


def test_undo_withdraws_one_move_and_leaves_the_other_cards(page_dir):
    """The user moved a after b, then b back between a and c. A version writes the
    column as a c b. Undoing b's move withdraws it, and a stays above c."""
    _write_board(page_dir, "abc")
    publish(page_dir)
    _move(page_dir, "a", "c-todo", "2i")
    move = _move(page_dir, "b", "c-todo", "2r")
    _write_board(page_dir, "acb")
    publish(page_dir)
    _undo(page_dir, move)
    assert _todo_order(page_dir) == ["a", "c", "b"]


def test_a_version_that_leaves_the_column_alone_keeps_the_users_order(page_dir):
    """The user moved a between b and c, then c between b and a. A version that
    changes only the heading leaves the column as the user arranged it."""
    _write_board(page_dir, "abc")
    publish(page_dir)
    _move(page_dir, "a", "c-todo", "2i")
    _move(page_dir, "c", "c-todo", "29")
    assert _todo_order(page_dir) == ["b", "c", "a"]
    (page_dir / "index.html").write_text(
        (page_dir / "index.html").read_text().replace("<h2>Plan</h2>", "<h2>Plans</h2>")
    )
    publish(page_dir)
    assert _todo_order(page_dir) == ["b", "c", "a"]


def test_a_column_a_version_drops_and_restores_keeps_its_moves(page_dir):
    """The user dropped x right after a. A version that removes the column and the
    next that restores it as it was show x right after a again: a version without
    the column has no order to move x by."""
    _drop_x_between_a_and_b(page_dir)
    cards = "".join(
        f'<lf-card id="{c}" label="{c.upper()}"><strong>{c.upper()}</strong></lf-card>'
        for c in "abcx"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>",
            f'<lf-board id="b1"><lf-column id="c-done" label="Done">{cards}'
            "</lf-column></lf-board></main>",
        )
    )
    publish(page_dir)
    _write_board(page_dir, "abc", "x")
    publish(page_dir)
    assert _todo_order(page_dir) == ["a", "x", "b", "c"]


def test_a_drop_made_before_its_column_was_translated_is_refused(page_dir):
    """The user dropped x right after a on r1; r2 adds n above and r3 removes it, so
    r3 authors the column as r1 did, but x now stands at a rank r1 never showed. A
    drop an old tab makes on r1, between a and x there, would land after x, so the
    door refuses it."""
    _drop_x_between_a_and_b(page_dir)
    _write_board(page_dir, "nabc", "x")
    publish(page_dir)
    _write_board(page_dir, "abc", "x")
    publish(page_dir)
    assert _todo_order(page_dir) == ["a", "x", "b", "c"]
    with pytest.raises(events_model.EventRefused) as refused:
        _move(page_dir, "c", "c-todo", "19")
    assert refused_on(refused.value).code == "stale-move"


def test_a_render_check_shows_the_board_as_publishing_will(page_dir, monkeypatch):
    """The user dropped x right after a. `page check --render` on a source that
    adds n above shows x right after a, as publishing that source then does: the
    check serves the candidate with the ranks putting it live translates."""
    from leaf.pages.render_gate import command as render_command
    from leaf.pages.validation.command import check_page

    class Served(Exception):
        pass

    snapshots = []

    def served(_page_dir, snapshot, **_):
        snapshots.append(snapshot)
        raise Served

    _drop_x_between_a_and_b(page_dir)
    _write_board(page_dir, "naxbc")
    monkeypatch.setattr(render_command, "browser_check", served)
    with pytest.raises(Served):
        check_page(page_dir, render=True)
    page = snapshots[0].context.work.durable.page
    shown = projection_model.folded_positions(
        "b1",
        "move",
        {"within": "lf-column"},
        projection_model.AuthoredOrders.read(page.reading),
        page.projection,
    )["c-todo"]
    publish(page_dir)
    assert shown == _todo_order(page_dir) == ["n", "a", "x", "b", "c"]


def test_an_export_reads_the_board_as_the_live_page_does(page_dir):
    """The user dropped x right after a, and the agent's reply puts live a source that
    adds n above. The log an export folds keeps what that reply recorded of the
    version it replaced and none of its words, so the export shows x right after a,
    as the live page does."""
    from leaf.pages import exporting as exporting_model

    _drop_x_between_a_and_b(page_dir)
    root = json.loads(comment(page_dir, "--text", "Where should x go?").output)
    _write_board(page_dir, "naxbc")
    assert (
        command_notes(
            "thread", "reply", page_dir, root["id"], "--text", "REPLYWORD kept x."
        )
        == []
    )
    page_log = exporting_model._page_log(events_model.read_events(page_dir))
    assert "REPLYWORD" not in json.dumps(page_log)
    exported = projection_model.page_reading(
        artifact_model.read_revision(page_dir, 2), page_log, 2
    )
    shown = projection_model.folded_positions(
        "b1",
        "move",
        {"within": "lf-column"},
        projection_model.AuthoredOrders.read(exported.reading),
        exported.projection,
    )["c-todo"]
    assert shown == _todo_order(page_dir) == ["n", "a", "x", "b", "c"]


def test_a_version_that_copies_the_board_shows_it_unchanged(page_dir):
    """The user moved a between b and c, then b to the end, so the board reads
    a c b. A version that writes exactly that shows it unchanged."""
    _write_board(page_dir, "abc")
    publish(page_dir)
    _move(page_dir, "a", "c-todo", "2i")
    _move(page_dir, "b", "c-todo", "4")
    assert _todo_order(page_dir) == ["a", "c", "b"]
    _write_board(page_dir, "acb")
    publish(page_dir)
    assert _todo_order(page_dir) == ["a", "c", "b"]


@pytest.mark.parametrize(
    "todo",
    [
        "baxc",  # a and b swapped: x still right after a
        "naxbmc",  # cards added around the gap
        "xabc",  # x moved to the front
    ],
)
def test_authored_cards_can_move_to_any_gap_after_a_user_move(page_dir, todo):
    """The user put x between a and b: right after a, among the cards both versions
    list. A version that keeps that says what the user said however it arranges or
    adds cards elsewhere."""
    _drop_x_between_a_and_b(page_dir)
    _write_board(page_dir, todo)
    result = check(page_dir)
    assert result.exit_code == 0, result.output


def test_a_move_on_a_replaced_revision_lands_only_where_its_column_held(page_dir):
    """A rank read on r1 lands in another gap on r2 once r2 adds a card to the
    column, so the door refuses that move, with words for the user apart from the
    reason. A newer revision that left the column alone takes it."""
    _write_board(page_dir, "abc", "x")
    publish(page_dir)
    _write_board(page_dir, "nabc", "x")
    publish(page_dir)
    with pytest.raises(events_model.EventRefused) as refused:
        _move(page_dir, "x", "c-todo", "1i")
    stale = refused_on(refused.value)
    assert (stale.code, stale.values["container"]) == ("stale-move", "c-todo")
    assert refused.value.user == "The page changed while I moved this; move it again."
    _move(page_dir, "x", "c-todo", "2i", revision=2)
    assert _todo_order(page_dir) == ["n", "a", "x", "b", "c"]

    (page_dir / "index.html").write_text(
        (page_dir / "index.html").read_text().replace("<h2>Plan</h2>", "<h2>Plans</h2>")
    )
    publish(page_dir)
    _move(page_dir, "b", "c-done", "i", revision=2)
    assert _todo_order(page_dir) == ["n", "a", "x", "c"]


def test_page_init_reports_malformed_current_source_after_revendoring(page_dir):
    """A real layer repair, here taking the page to this Leaf's protocol, reports
    current declaration errors that block activation."""
    source = page_dir / "index.html"
    source.write_text(PAGE.replace("</main>", '<p id="plan">Duplicate.</p></main>'))
    vendored_at_another_protocol(page_dir)
    result = CliRunner().invoke(cli_model.cli, ["page", "init", str(page_dir)])
    assert result.exit_code == 0, result.output
    assert "index.html will not activate until" in result.output
    assert "duplicate id" in result.output


def test_page_state_lists_each_user_move_over_the_active_html(page_dir):
    """`page state` names the active revision's HTML and lists every move in force
    over it with the words, choice or place it carries, so a successor reads the page
    as the user sees it without a second copy of the document."""
    markup = PAGE.replace(
        "</main>",
        OPTIONS.format(a=" selected", b="", shim="Keep the shim.", stage="Stage it.")
        + '<lf-draft id="summary"><pre>Ship on Friday.</pre></lf-draft>'
        + _board([X, Y], [])
        + '<p id="explanation"><strong>Keep</strong> <em>spaces</em>.</p></main>',
    )
    (page_dir / "index.html").write_text(markup)
    publish(page_dir)
    actions = [
        ("g1", "add", {"option": "o-user", "text": "Try a canary."}),
        ("g1", "choose", {"value": ["o-user"]}),
        (
            "summary",
            "edit",
            {"value": "  Ship after migration.\n\nKeep  two spaces.\n"},
        ),
        ("b1", "move", {"unit": "card-y", "value": "c-done", "rank": "i"}),
        ("b1", "move", {"unit": "card-x", "value": "c-done", "rank": "9"}),
    ]
    # The group and the draft ask, so their gestures say whether they are answered;
    # the board asks nothing.
    words = {("g1", "add"): False, ("g1", "choose"): True, ("summary", "edit"): True}
    for widget, action, detail in actions:
        word = words.get((widget, action))
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "action": action,
                "detail": detail,
                **({} if word is None else {"answered": word}),
            },
        )
    state = state_json(page_dir)
    assert "content" not in state
    active = page_dir / state["active"]["file"]
    assert active.read_text() == markup
    assert sorted(
        (e["widget"], e["action"], json.dumps(e["detail"])) for e in state["state"]
    ) == sorted((w, a, json.dumps(d)) for w, a, d in actions)
    assert folded(page_dir)["c-done"] == ["card-x", "card-y"]

    # A successor edits unrelated wording in index.html and writes the moves where
    # the fold puts them; the other moves stay effective without transcription.
    path = page_dir / state["source"]["file"]
    path.write_text(
        path.read_text()
        .replace("<strong>Keep</strong>", "<strong>Preserve</strong>")
        .replace(_board([X, Y], []), _board([], [X, Y]))
    )
    revised = state_json(page_dir)
    assert revised["source"]["live"], revised["source"]["error"]
    assert (
        "<strong>Preserve</strong>"
        in (page_dir / revised["active"]["file"]).read_text()
    )
    assert {(e["widget"], e["action"]) for e in revised["state"]} >= {
        ("g1", "choose"),
        ("summary", "edit"),
    }

    # A rejected candidate leaves the active revision, and its HTML, as they were.
    path.write_text(
        "\n\n" + path.read_text().replace('id="explanation"', 'id="summary"')
    )
    rejected = state_json(page_dir)
    assert not rejected["source"]["live"] and rejected["source"]["error"]
    assert rejected["active"] == revised["active"]


def test_page_state_keeps_accepted_registry_while_source_is_invalid(page_dir):
    """An unfinished declaration remains author feedback, not a broken state read."""
    from leaf.source.revision_artifact import read_revision

    registry = page_dir / "page" / "registry.json"
    registry.parent.mkdir(exist_ok=True)
    invalid = {
        "lf-run-plan": {
            "space": "own",
        }
    }
    registry.write_text(json.dumps(invalid))
    initial = state_json(page_dir)
    assert initial["active"] is None
    assert initial["source"]["error"]
    assert not initial["source"]["live"]
    assert initial["data_bindings"] == {}
    assert check(page_dir).exit_code != 0

    declaration = {
        "description": "Initial plan",
        "example": "<lf-run-plan>Plan</lf-run-plan>",
    }
    registry.write_text(json.dumps({"lf-run-plan": declaration}))
    accepted = state_json(page_dir)
    assert accepted["source"]["error"] is None
    assert accepted["active"] is not None
    revision = accepted["active"]["revision"]
    accepted_entry = read_revision(page_dir, revision).registry["lf-run-plan"]
    assert accepted_entry["description"] == "Initial plan"

    registry.write_text(json.dumps(invalid))
    rejected = state_json(page_dir)
    assert rejected["active"] == accepted["active"]
    assert rejected["source"]["error"]
    assert not rejected["source"]["live"]
    assert rejected["obligations"] == accepted["obligations"]
    assert check(page_dir).exit_code != 0

    repaired = {**declaration, "description": "Revised plan"}
    registry.write_text(json.dumps({"lf-run-plan": repaired}))
    recovered = state_json(page_dir)
    assert recovered["source"]["error"] is None
    assert recovered["active"]["revision"] > revision
    recovered_entry = read_revision(page_dir, recovered["active"]["revision"]).registry[
        "lf-run-plan"
    ]
    assert recovered_entry["description"] == "Revised plan"


def test_page_state_names_each_bound_source_and_its_failures(page_dir):
    """`data_bindings` names each source and its consumers; corruption of a stored
    publication's value past its contract reads as that source's error."""
    declare_data_input(
        page_dir, "builds", {"type": "array", "items": {"type": "string"}}
    )
    runner = CliRunner()
    updated = runner.invoke(
        cli_model.cli, ["data", "set", str(page_dir), "builds"], input='["passing"]'
    )
    assert updated.exit_code == 0, updated.output
    stored = data_model.source_file(page_dir, "builds")
    state = state_json(page_dir)
    assert stored == page_dir / state["data"]["dir"] / "builds.json"
    file = data_model.PUBLICATION.file(stored)
    assert json.loads(file.read_text())["value"] == ["passing"]
    [consumer] = state["data_bindings"]["builds"]["consumers"]
    assert consumer["widget"] == "test-data"
    assert state["data"]["errors"] == []

    publication = json.loads(file.read_text())
    file.write_text(json.dumps({**publication, "value": ["passing", 3]}))
    [error] = state_json(page_dir)["data"]["errors"]
    assert "builds" in error
    _, findings = check_findings(page_dir)
    assert any(
        finding.code == "unreadable-data" and error in str(finding)
        for finding in findings
    )


def test_sample_templates_bind_the_parents_producer_sources(page_dir):
    """A disposable child's data consumers remain visible to its parent producer."""
    declare_data_input(page_dir, "builds", {"type": "array"}, activate=False)
    source = page_dir / "index.html"
    source.write_text(
        source.read_text().replace(
            '<lf-test-data id="test-data" source="builds"></lf-test-data>',
            '<lf-sample id="live-builds" window><template id="builds-page" data-sample>'
            '<lf-test-data id="child-builds" source="builds"></lf-test-data>'
            "</template></lf-sample>",
        )
    )
    publish(page_dir)
    page_data_model.cmd_data_set(page_dir, "builds", ["passing"])
    state = state_json(page_dir)
    assert read_page_data(page_dir)["sources"]["builds"]["value"] == ["passing"]
    binding = state["data_bindings"]["builds"]
    assert binding["contract"] == "test-data"
    assert binding["consumers"] == [
        {
            "widget": "child-builds",
            "input": "data",
            "document": "revision r1 sample 'builds-page'",
        }
    ]


def test_thread_read_reads_message_construction(page_dir):
    (page_dir / "index.html").write_text(PAGE)
    publish(page_dir)
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Choose a route.\n\n<lf-options id="route"><lf-option id="first">First</lf-option><lf-option id="second">Second</lf-option></lf-options>',
        },
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "route",
            "action": "choose",
            "detail": {"value": ["second"]},
            "answered": True,
        },
    )
    runner = CliRunner()
    result = runner.invoke(cli_model.cli, ["page", "state", str(page_dir), root["id"]])
    assert result.exit_code == 0, result.output
    reading = json.loads(result.output)
    assert reading["thread"]["id"] == root["id"]
    [message] = reading["content"]
    assert message["text"].startswith("Choose a route.\n\n<lf-options")
    assert message["content"][0]["content"] == ["Choose a route."]
    nodes = construction_nodes(message["content"])
    assert "selected" in nodes["second"]["attrs"]
    assert nodes["route"]["edit"] == {
        "kind": "thread",
        "thread": root["id"],
    }
    assert message["source"]["event"] == root["id"]
    drawing = {
        "strokes": [[[-20, 74], [50, 10], [120, 74]]],
        "box": [640.5, 96],
        "viewport": [1200, 900],
        "scheme": "light",
    }
    drawn = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "plan-choice-decision"},
            "drawing": drawing,
        },
    )
    result = runner.invoke(cli_model.cli, ["page", "state", str(page_dir), drawn["id"]])
    assert result.exit_code == 0, result.output
    [drawn_message] = json.loads(result.output)["content"]
    assert "text" not in drawn_message
    assert drawn_message["drawing"] == drawing
    refused = runner.invoke(cli_model.cli, ["page", "state", str(page_dir), "missing"])
    assert refused.exit_code != 0 and "names no thread or widget" in refused.output


def test_version_descriptors_select_only_available_stamped_revisions():
    """Public history orders stamps and excludes a note whose revision is absent."""
    events = [
        {"kind": "note", "version": revision, "revision": revision}
        for revision in (4, 2, 3, 1)
    ]
    assert files_model.version_descriptors(events, {1, 2, 3}) == [
        {
            "version": revision,
            "revision": revision,
            "url": f"/versions/v{revision}.html",
        }
        for revision in range(1, 4)
    ]


def test_check_advises_on_noscript_words_no_anchor_reaches(page_dir):
    """In a scripting browser noscript is hidden, so the check says the user never
    sees its words, and the file reader, like the browser, keeps them out of the
    page's words, so no comment anchors on text no user can see."""
    source = PAGE.replace(
        "<h2>Plan</h2>", "<h2>Plan</h2><noscript>Fallback words.</noscript>"
    )
    (page_dir / "index.html").write_text(source)
    status, findings = check_findings(page_dir)
    assert status == 0
    [advice] = found(findings, "noscript", "<noscript>")
    assert advice.severity == "advice"
    text = passages_model.page_passages(structure_model.SourceDocument(source), {}).text
    assert "Plan" in text
    assert "Fallback words." not in text


def test_check_admits_a_template_whose_words_no_anchor_reaches(page_dir):
    """A page module may clone a template, so check admits one. The browser and
    the file parser both keep its contents out of the tree, so no anchor reaches
    its words."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><template id="row"><p>Cloned words.</p></template>',
        )
    )
    result = check(page_dir)
    assert result.exit_code == 0, result.output
    text = passages_model.page_passages(
        structure_model.SourceDocument((page_dir / "index.html").read_text()), {}
    ).text
    assert "Plan" in text
    assert "Cloned words." not in text


def test_check_rejects_widget_violations(page_dir):
    link = '<a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>'
    (page_dir / "index.html").write_text(
        PAGE.replace(
            link, '<lf-gloss id="short-gloss"/><figure/><lf-bogus></lf-bogus>'
        ).replace(
            "</main>",
            '<lf-options id="loose"><lf-option id="loose-a">A</lf-option></lf-options>'
            "</main>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 1
    # Both the widget and the plain <figure/>: the slash misleads a browser on
    # any non-void tag, not only on the vocabulary's. The widget checks would read
    # the tree the parser repaired, and so would the page's own, such as whether a
    # question has words, so all of them wait for markup that parses as written.
    assert [f.at for f in found(findings, "self-closing")] == ["<lf-gloss>", "<figure>"]
    assert not found(findings, "unknown-widget")
    assert not found(findings, "unnamed-question")

    # Block widgets stand outside the paragraph, where a <pre> would close it.
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>",
            "<lf-bogus></lf-bogus>"
            '<lf-column id="bad-tone" label="S" tone="medium"></lf-column>'
            '<lf-option id="stray" label="S"><strong>S</strong></lf-option>'
            '<lf-diagram id="Bad_ID"><pre>graph LR</pre><em>x</em></lf-diagram>'
            '<lf-diagram id="bare-body">graph LR</lf-diagram></main>',
        ).replace('<lf-option id="flag-first"', "<lf-option")
    )
    status, findings = check_findings(page_dir)
    assert status == 1
    assert found(findings, "unknown-widget", "<lf-bogus>")
    assert found(
        findings, "attribute-schema", "<lf-column>", keyword="enum", path=["tone"]
    )
    assert found(findings, "not-member", "<lf-option>", owners=["lf-options"])
    assert found(findings, "attribute-schema", "<lf-option>", keyword="required")
    assert found(
        findings, "attribute-schema", "<lf-diagram>", keyword="pattern", path=["id"]
    )
    # A stray element beside the <pre>, and a body that never opened one: both are
    # the same rule, since the <pre> is what carries the whitespace the notation needs.
    assert [f.values["children"] for f in found(findings, "data-body")] == [
        ["pre", "em"],
        [],
    ]
    assert found(findings, "text-outside-pre", "<lf-diagram>")


def test_widget_check_findings_include_self_repairing_hints(tmp_path):
    """`page check` findings give the agent enough to fix markup in one step:
    `unknown-widget` names the selectable `--package` that declares the tag when one
    exists, and `attribute-schema`, `not-member`, `content-empty` and `data-body`
    carry required/allowed attributes and a concise example."""
    page = tmp_path / "hints"
    assert (
        CliRunner()
        .invoke(cli_model.cli, ["page", "init", "--package", "reading", str(page)])
        .exit_code
        == 0
    )
    (page / "index.html").write_text(
        leaf_page(
            "Hints",
            '<lf-diagram id="flow"><pre>flowchart TD\nA-->B</pre></lf-diagram>'
            "<lf-bogus></lf-bogus>"
            '<lf-pane id="p1" bogus="1"><p>Hi</p></lf-pane>'
            '<lf-option id="stray" label="S"><strong>S</strong></lf-option>'
            '<lf-toc id="toc">unexpected</lf-toc>'
            '<lf-chart id="c1">not-a-pre</lf-chart>',
        )
    )
    status, findings = check_findings(page)
    assert status == 1

    [diagram] = found(findings, "unknown-widget", "<lf-diagram>")
    assert diagram.values["packages"] == ["diagram"]
    assert "--package diagram" in str(diagram)

    [bogus] = found(findings, "unknown-widget", "<lf-bogus>")
    assert "packages" not in bogus.values
    assert "--package" not in str(bogus)

    [pane_extra] = found(
        findings, "attribute-schema", "<lf-pane>", keyword="additionalProperties"
    )
    assert pane_extra.values["required"] == ["id", "label"]
    assert "label" in pane_extra.values["allowed"]
    assert pane_extra.values["example"].startswith("<lf-pane ")
    assert "required: id, label" in str(pane_extra)
    assert "allowed:" in str(pane_extra)
    assert "example: <lf-pane " in str(pane_extra)

    [stray_option] = found(findings, "not-member", "<lf-option>")
    assert stray_option.values["example"].startswith("<lf-option ")
    assert "example: <lf-option " in str(stray_option)

    [non_empty_toc] = found(findings, "content-empty", "<lf-toc>")
    assert "<lf-toc " in non_empty_toc.values["example"]
    assert "example:" in str(non_empty_toc)

    [bad_chart] = found(findings, "data-body", "<lf-chart>")
    assert bad_chart.values["example"].startswith("<lf-chart ")
    assert "<pre>…</pre></lf-chart>" in bad_chart.values["example"]
    assert "example: <lf-chart " in str(bad_chart)


def test_check_takes_a_documents_text_from_its_pre_or_its_binding(page_dir):
    """A data widget's text is its <pre> or its bound `value` input, never both, so
    text written under a binding, which the widget would never show, is refused, and a
    widget binding nothing needs its <pre>. A widget with a `value` input that binds
    only others may hold its <pre> or not, since those may stand in its place, as a
    diff's two compared texts do; one without a `value` input always reads its <pre>,
    as a code block does beside its playhead. Written text names its origin with a
    label, as a bound document names its file, and a diff binds both texts it compares
    and no patch source beside them."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>"
            '<lf-text-document id="bound" source="notes"></lf-text-document>'
            '<lf-text-document id="written" label="CHANGELOG.md" preview="markdown">'
            "<pre>**Fixed** a crash.</pre></lf-text-document>"
            '<lf-text-document id="unnamed"><pre>Text</pre></lf-text-document>'
            '<lf-text-document id="both" source="notes"><pre>Unseen</pre>'
            "</lf-text-document>"
            '<lf-code id="bare-code"></lf-code>'
            '<lf-code id="following" for="written"><pre>x = 1</pre></lf-code>'
            '<lf-code id="following-bare" for="written"></lf-code>'
            '<lf-diff id="compared" before="committed" after="current"></lf-diff>'
            '<lf-diff id="half" before="committed"></lf-diff>'
            '<lf-diff id="unpaired" after="current"></lf-diff>'
            '<lf-diff id="patch-too" source="patch" before="committed" after="current">'
            "</lf-diff>",
        )
    )
    _, findings = check_findings(page_dir)
    assert [(f.at, f.values["bound"]) for f in found(findings, "data-body")] == [
        ("<lf-text-document>", True),
        ("<lf-code>", False),
        ("<lf-code>", False),
    ]
    assert [
        (f.at, f.values["keyword"]) for f in found(findings, "attribute-schema")
    ] == [
        ("<lf-text-document>", "required"),
        ("<lf-diff>", "anyOf"),
        ("<lf-diff>", "dependentRequired"),
        ("<lf-diff>", "not"),
    ]


def test_data_and_markdown_widgets_accept_plain_text_script_bodies(page_dir):
    """Data- and Markdown-bodied widgets accept `<script type="text/plain">` beside
    `<pre>` so authors can write unescaped `-->`, `<`, `>`, and `&`. Leading newline
    normalization matches HTML5 `<pre>`, while JS/JSON/external scripts, duplicate
    carriers, bound conflicts, and loose text beside the carrier are refused."""
    valid_html = PAGE.replace(
        "<h2>Plan</h2>",
        "<h2>Plan</h2>"
        '<lf-code id="code-raw" class="language-python"><script type="text/plain">\n'
        "if x < 10 and y > 0:\n    return a & b\n</script></lf-code>"
        '<lf-chart id="chart-raw"><script type="text/plain">\n'
        '{ ariaLabel: "A & B", marks: [Plot.ruleY([0])] }\n</script></lf-chart>'
        '<lf-diagram id="diag-raw"><script type="text/plain">\n'
        "flowchart LR\n  A[x < 1] --> B[y > 0]\n</script></lf-diagram>"
        '<lf-draft id="draft-raw"><script type="text/plain">\n'
        "**Bold** `a < b & c`</script></lf-draft>"
        '<lf-text-document id="doc-raw" label="NOTES.md" preview="markdown">'
        '<script type="text/plain">\n# Heading\n\n`a < b & c`</script></lf-text-document>'
        '<lf-diff id="diff-raw"><script type="text/plain">\n'
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-x < 1\n+x > 1\n"
        "</script></lf-diff>",
    )
    (page_dir / "index.html").write_text(valid_html)
    status, findings = check_findings(page_dir)
    assert status == 0, findings

    parsed = structure_model.SourceDocument(valid_html)
    assert (
        parsed.by_id["code-raw"]["body"] == "if x < 10 and y > 0:\n    return a & b\n"
    )
    assert parsed.by_id["draft-raw"]["body"] == "**Bold** `a < b & c`"
    # A second leading newline stays, matching <pre>\n\n…
    double_nl = structure_model.SourceDocument(
        '<lf-draft id="d"><script type="text/plain">\n\nLine 2</script></lf-draft>'
        '<lf-draft id="p"><pre>\n\nLine 2</pre></lf-draft>'
    )
    assert double_nl.by_id["d"]["body"] == "\nLine 2"
    assert double_nl.by_id["d"]["body"] == double_nl.by_id["p"]["body"]

    # Reject executable scripts, JSON scripts, external text/plain scripts, duplicate
    # carriers, bound conflicts, and loose text outside the carrier.
    invalid_html = PAGE.replace(
        "<h2>Plan</h2>",
        "<h2>Plan</h2>"
        '<lf-code id="js-body"><script>x = 1</script></lf-code>'
        '<lf-code id="json-body"><script type="application/json">{}</script></lf-code>'
        '<lf-code id="src-body"><script type="text/plain" src="/page/a.txt"></script></lf-code>'
        '<lf-code id="both-carriers"><pre>a</pre><script type="text/plain">b</script></lf-code>'
        '<lf-text-document id="bound-raw" source="notes">'
        '<script type="text/plain">unseen</script></lf-text-document>'
        '<lf-draft id="loose-raw">stray<script type="text/plain">ok</script></lf-draft>',
    )
    (page_dir / "index.html").write_text(invalid_html)
    status, findings = check_findings(page_dir)
    assert status == 1
    assert [(f.at, f.values["bound"]) for f in found(findings, "data-body")] == [
        ("<lf-code>", False),
        ("<lf-code>", False),
        ("<lf-code>", False),
        ("<lf-code>", False),
        ("<lf-text-document>", True),
    ]
    assert [f.at for f in found(findings, "text-outside-pre")] == ["<lf-draft>"]


def test_check_advises_on_markdown_the_page_shows_as_typed(page_dir):
    """HTML reads no Markdown, so a code span, `**` bold or link written in a page's
    text shows its syntax to the reader, as an issue title carried into a heading
    does. The check names each element holding one and refuses nothing. Text in
    <code>, <samp> or <pre> shows as written, and `_` or `*` emphasis is left alone,
    since paths and globs use those marks."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>\n"
            "<h3>Require `test` on `main` again</h3>\n"
            "<p>See [the issue](https://example.com/4045), <strong>**now**</strong>.</p>\n"
            "<p>Run <code>`x`</code>, <samp>`y`</samp> and leaf/__init__.py on *.py,"
            " or see https://example.com.</p>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    [finding] = found(findings, "literal-markdown")
    assert finding.severity == "advice"
    assert [e["tag"] for e in finding.values["elements"]] == ["h3", "p", "strong"]


def test_every_declared_attribute_and_enum_stands_in_an_example():
    """The corpus floor one level down from tags (examples/AGENTS.md): where an
    attribute or an enum value changes what a user sees, a page shows it. The
    batch that raised the corpus to this line surfaced five real defects on the
    day it landed, so the floor ratchets: the next declared attribute joins the
    corpus by being declared. The exemptions are the log-only names — restated,
    overruled and resolves each name something the log holds, which a one-version
    corpus cannot earn — and `id`, which composition gives every element and no
    declaration lists.

    Live samples are example pages too; their child documents contribute the
    attributes the reader can exercise there.

    The floor reads every package the examples select rather than a list written
    here, which is how it followed lf-diagram and lf-diff into their own packages.
    Widening it that way brought pr-review's two widgets under the floor for the
    first time and found one uncovered attribute, exempted below."""
    registry = incoming_registry(SHIPPED_PACKAGES)
    used = {}

    def read(document):
        for rec in document.lf_elements:
            for attr, value in rec["attrs"].items():
                used.setdefault(rec["tag"], {}).setdefault(attr, set()).add(value)
        for sample in document.samples:
            read(sample["document"])

    from leaf_dev.corpus import sources

    for path in sources():
        read(structure_model.SourceDocument(path.read_text()))
    missing = []
    for tag, entry in sorted(registry.items()):
        if not tag.startswith("lf-"):
            continue
        for attr, spec in entry["attributes"].get("properties", {}).items():
            if attr in {"id", "restated", "overruled", "resolves"}:
                continue
            seen = used.get(tag, {}).get(attr)
            # A declared word's enum is the layer's list, stamped in
            # (`registry.contract.stamp_words`), not values the widget draws apart.
            declared = {word for word, _ in DECLARED_WORDS}
            if seen is None:
                missing.append(f"{tag}[{attr}]")
            elif attr not in declared:
                missing.extend(
                    f'{tag}[{attr}="{value}"]'
                    for value in spec.get("enum", [])
                    if value not in seen
                )
    assert missing == [], missing


def test_pane_grammar_follows_the_declared_role_across_packages(page_dir):
    """A package can supply a pane under its own name without joining a built-in tag
    list: the role its registry entry declares is what the grammar reads, and the page
    arranges both panes in a workspace however it likes."""
    zone = {
        "description": "A project package's differently named pane.",
        "attributes": {
            "properties": {
                "label": {"type": "string"},
            },
            "required": ["id", "label"],
        },
        "content": "markup",
        "reading-role": "pane",
    }
    declare_on_page(page_dir, lambda registry: registry.update({"lf-zone": zone}))
    version = page_dir / "index.html"
    regions = """<header><h2>Plan</h2></header>
  <div id="regions" style="display: grid; grid-template-columns: 1fr 2fr">
    <lf-zone id="queue" label="Queue"><p>First</p></lf-zone>
    <lf-pane id="detail" label="Detail"><p>Second</p></lf-pane>
  </div>
  <footer><p>Finish</p></footer>"""
    version.write_text(
        PAGE.replace("<main>", '<main class="layout-workspace">').replace(
            PAGE[PAGE.index('<lf-group id="plan-questions"') : PAGE.index("</main>")],
            regions,
        )
    )
    assert check(page_dir).exit_code == 0, check(page_dir).output
    # The same grammar reaches the package's pane, as advice.
    version.write_text(
        version.read_text().replace(
            "<p>First</p></lf-zone>", "<p>First</p><p>Split</p></lf-zone>"
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    (pane,) = found(findings, "pane-body", "<lf-zone>", body=["p", "p"])
    assert pane.severity == "advice"


def test_pane_grammar_advises_on_misplaced_slots_and_split_content(page_dir):
    """A pane whose children aren't a header, one body and a footer, in that order,
    still passes, and `page check` says what its grid does with each. A message
    holding the same panes is admitted, and its command says the same beside its
    result."""
    panes = """<lf-pane id="queue" label="Queue"><p>Before.</p><header><h3>Queue</h3></header></lf-pane>
<lf-pane id="detail" label="Detail"><p>First</p><p>Split</p></lf-pane>
<lf-pane id="loose" label="Loose">Loose text</lf-pane>"""
    version = page_dir / "index.html"
    version.write_text(PAGE.replace("<h2>Plan</h2>", f"<h2>Plan</h2>\n{panes}"))
    status, findings = check_findings(page_dir)
    assert status == 0
    assert found(findings, "pane-header-first", "<lf-pane>", line=10)
    # The split body and the loose text, each named by its own line.
    assert [
        (f.values["line"], f.values["body"]) for f in found(findings, "pane-body")
    ] == [(11, ["p", "p"]), (12, ["#text"])]
    assert {f.severity for f in findings if f.code.startswith("pane-")} == {"advice"}

    version.write_text(PAGE)
    publish(page_dir)
    noted = command_notes(
        "thread",
        "create",
        page_dir,
        "--text",
        f"Panes:\n\n<div>\n{panes}\n</div>",
        "--title",
        "Agent thread",
    )
    assert [(f.code, f.values["line"]) for f in noted] == [
        ("pane-header-first", 3),
        ("pane-body", 4),
        ("pane-body", 5),
    ]


def test_sidebar_layout_advises_on_missing_aside_and_misplaced_track(page_dir):
    """`.layout-sidebar` sizes its sidebar from a direct `<aside>` child, and
    `.layout-track` sticks only as a direct child of that `<aside>`."""
    shell = '<!doctype html><html lang="en"><head><title>t</title></head><body>{body}</body></html>'
    good = (
        '<main class="layout-sidebar">'
        '<aside id="side"><div class="layout-track"><p>Nav</p></div></aside>'
        '<article class="layout-column"><p>Body</p></article></main>'
    )
    (page_dir / "index.html").write_text(shell.format(body=good))
    status, findings = check_findings(page_dir)
    assert status == 0
    assert not found(findings, "sidebar-without-aside")
    assert not found(findings, "misplaced-layout-track")

    bad_no_aside = (
        '<main class="layout-sidebar">'
        '<div id="side" class="layout-track"><p>Nav</p></div>'
        '<article class="layout-column"><p>Body</p></article></main>'
    )
    (page_dir / "index.html").write_text(shell.format(body=bad_no_aside))
    status, findings = check_findings(page_dir)
    assert status == 0
    assert found(findings, "sidebar-without-aside", "<main>")
    assert found(findings, "misplaced-layout-track", "<div id=side>")

    bad_on_aside = (
        '<main class="layout-sidebar">'
        '<aside id="side" class="layout-track"><p>Nav</p></aside>'
        '<article class="layout-column"><p>Body</p></article></main>'
    )
    (page_dir / "index.html").write_text(shell.format(body=bad_on_aside))
    status, findings = check_findings(page_dir)
    assert status == 0
    assert not found(findings, "sidebar-without-aside")
    assert found(findings, "misplaced-layout-track", "<aside id=side>")


def test_unlayered_universal_reset_advises_without_flagging_layered_or_box_sizing(
    page_dir,
):
    """An unlayered universal spacing/border reset clobbers Leaf's layered widgets and
    Layouts; `* { box-sizing: border-box; }` and `@layer reset { * { margin: 0; } }`
    produce no advice."""
    benign = PAGE.replace(
        "</head>",
        "<style>* { box-sizing: border-box; } "
        "@layer reset { * { margin: 0; padding: 0; } } "
        "@layer base { * { margin: 0; } }</style></head>",
    )
    (page_dir / "index.html").write_text(benign)
    status, findings = check_findings(page_dir)
    assert status == 0
    assert not found(findings, "unlayered-reset")

    unlayered = PAGE.replace(
        "</head>",
        "<style>*, *::before { margin: 0; padding: 0; }</style></head>",
    )
    (page_dir / "index.html").write_text(unlayered)
    status, findings = check_findings(page_dir)
    assert status == 0
    [advice] = found(findings, "unlayered-reset")
    assert advice.severity == "advice"
    assert "<style>" in advice.values["sheet"]

    # Named layers other than `reset` and `base`, and anonymous layers, also outrank
    # Leaf's own layered widget rules.
    custom_layer = PAGE.replace(
        "</head>",
        "<style>@layer utilities { * { margin: 0; } } @layer { * { padding: 0; } }</style></head>",
    )
    (page_dir / "index.html").write_text(custom_layer)
    status, findings = check_findings(page_dir)
    assert status == 0
    assert found(findings, "unlayered-reset")


def test_a_layer_naming_no_tones_refuses_every_word_rather_than_none():
    """A layer that names none paints none, so a page declaring one is asking for
    something it cannot get. The list is therefore read and indexed, never tested for
    emptiness: an empty list that stood the check down would be a check retiring itself
    the moment its list moved — and this is the check whose failures the user can't
    see either way, so silence is the one outcome it must not have.

    Read where the words become the schema (`registry.contract.stamp_words`): no page
    can compose such a layer over the shipped one, whose widget examples name
    tones."""
    registry = copy.deepcopy(model_layer())
    registry["$tones"]["names"] = []
    stamp_words(registry)
    assert registry["lf-column"]["attributes"]["properties"]["tone"]["enum"] == []


def test_check_rejects_loose_content_in_items_container(page_dir):
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, PAGE_GROUP + "\nloose text\n<p>stray</p>\n<br/>")
    )
    status, findings = check_findings(page_dir)
    assert status == 1
    # Self-closed strays count as children too.
    assert found(
        findings,
        "stray-members",
        "<lf-options>",
        admits=["lf-option"],
        found=["br", "p"],
    )
    assert found(findings, "loose-text", "<lf-options>")


def test_tabs_reject_structural_violations(page_dir):
    # A label-less panel, a stray panel outside lf-tabs, and loose text between
    # panels are each refused.
    bad = """<lf-tabs id="ws">
  loose text
  <lf-tab id="ws-a"><p>x</p></lf-tab>
</lf-tabs>
<lf-tab id="ws-stray" label="Stray"><p>y</p></lf-tab>
"""
    (page_dir / "index.html").write_text(PAGE.replace(PAGE_GROUP, bad + PAGE_GROUP))
    status, findings = check_findings(page_dir)
    assert status == 1
    assert found(findings, "attribute-schema", "<lf-tab>", keyword="required")
    assert found(findings, "not-member", "<lf-tab>", owners=["lf-tabs"])
    assert found(findings, "loose-text", "<lf-tabs>")


def test_suggestion_rejects_malformed_shapes(page_dir):
    for markup, expected in [
        (
            '<lf-suggestion id="sug-a"></lf-suggestion>' + PAGE_GROUP,
            ("empty-suggestion", "<lf-suggestion id=sug-a>"),
        ),
        (
            (
                '<lf-suggestion id="sug-a"><lf-new><p>x</p></lf-new>'
                "<lf-new><p>y</p></lf-new></lf-suggestion>" + PAGE_GROUP
            ),
            ("repeated-slot", "<lf-suggestion id=sug-a>"),
        ),
        (
            (
                '<lf-suggestion id="sug-a"><lf-new>'
                '<lf-suggestion id="sug-b"><lf-new>x</lf-new></lf-suggestion>'
                "</lf-new></lf-suggestion>" + PAGE_GROUP
            ),
            ("nested-suggestion", "<lf-suggestion id=sug-b>"),
        ),
        (
            "<lf-old><p>orphan</p></lf-old>" + PAGE_GROUP,
            ("not-member", "<lf-old>"),
        ),
    ]:
        (page_dir / "index.html").write_text(PAGE.replace(PAGE_GROUP, markup))
        status, findings = check_findings(page_dir)
        assert status == 1, markup
        assert expected in [(f.code, f.at) for f in findings], markup


@pytest.mark.parametrize("widget", ["lf-suggestion", "lf-options"])
def test_resolves_names_a_thread_for_every_declared_answering_widget(page_dir, widget):
    declare_on_page(
        page_dir,
        lambda registry: registry["lf-options"]["attributes"]["properties"].update(
            resolves={"type": "string"}
        ),
    )
    source = (
        PAGE.replace(
            PAGE_GROUP,
            '<lf-suggestion id="answer" resolves="plan"><lf-new><p>Proposed</p>'
            "</lf-new></lf-suggestion>" + PAGE_GROUP,
        )
        if widget == "lf-suggestion"
        else PAGE.replace(PAGE_GROUP, '<lf-options id="answer" resolves="plan">')
    )
    (page_dir / "index.html").write_text(source)
    status, findings = check_findings(page_dir)
    assert status == 0
    [advice] = found(
        findings, "unknown-thread", f"<{widget} id=answer>", resolves="plan"
    )
    assert advice.severity == "advice"

    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "Revise this"},
    )
    (page_dir / "index.html").write_text(
        source.replace('resolves="plan"', 'resolves="c1"')
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    assert not found(findings, "unknown-thread")


def test_message_widget_thread_references_use_the_same_namespace(page_dir):
    registry = copy.deepcopy(load_registry(page_dir))
    registry["lf-options"]["attributes"]["properties"]["resolves"] = {"type": "string"}
    markup = (
        '<lf-options id="answer" resolves="plan">'
        '<lf-option id="approve" label="Approve"><strong>Approve</strong></lf-option>'
        "</lf-options>"
    )
    page = structure_model.SourceDocument(PAGE)

    def errors(source):
        return message_markup_findings(
            page_dir,
            structure_model.SourceDocument(source),
            events_model.read_events(page_dir),
            registry,
            page,
            set(),
            {},
            None,
        )

    assert found(errors(markup), "unknown-thread", resolves="plan")
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "Revise this"},
    )
    assert errors(markup.replace('resolves="plan"', 'resolves="c1"')) == []


def test_an_invoker_names_an_element_and_a_command_it_handles(page_dir):
    """A wrong `commandfor` or `command` leaves a button doing nothing, with no error
    from the browser, so a dead button would reach the user. A message's button may
    name the page's widget, and a duplicate id, which the browser would resolve to
    whichever element comes first, is refused before it can misdirect one."""
    registry = load_registry(page_dir)
    page = structure_model.SourceDocument(
        PAGE.replace(
            "</main>",
            '<lf-code id="film"><pre>1</pre></lf-code><dialog id="more"></dialog></main>',
        )
    )

    def message(markup):
        return message_markup_findings(
            page_dir,
            structure_model.SourceDocument(markup),
            events_model.read_events(page_dir),
            registry,
            page,
            set(),
            {},
            None,
        )

    def errors(target, command):
        return message(f'<button commandfor="{target}" command="{command}">Go</button>')

    assert errors("film", "--seek") == []
    assert errors("more", "show-modal") == []
    assert errors("more", "SHOW-MODAL") == []
    assert found(
        errors("flim", "--seek"), "unknown-reference", attr="commandfor", target="flim"
    )
    assert found(errors("film", "seek"), "unknown-command", command="seek")
    assert found(
        message('<button commandfor="film">Go</button>'), "unknown-command", command=""
    )
    assert found(
        message(
            '<lf-code id="film"><pre>1</pre></lf-code>'
            '<button commandfor="film" command="--seek">Go</button>'
        ),
        "ids-taken",
        ids=["film"],
    )

    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>", '<button commandfor="nowhere" command="seek">Go</button></main>'
        )
    )
    assert found(
        check_findings(page_dir)[1],
        "unknown-reference",
        attr="commandfor",
        target="nowhere",
    )


def test_a_message_names_only_its_own_document_and_the_page(page_dir):
    """A reference reads the message's document and then the page, so one naming an id
    in another message would draw nothing; it is refused where the agent writes it."""
    registry = load_registry(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "c1",
            "author": "agent",
            "revision": 1,
            "text": 'Here\n\n<lf-code id="earlier"><pre>1</pre></lf-code>',
        },
    )

    assert found(
        message_markup_findings(
            page_dir,
            structure_model.SourceDocument(
                '<lf-tally id="count" for="earlier"></lf-tally>'
            ),
            events_model.read_events(page_dir),
            registry,
            structure_model.SourceDocument(PAGE),
            set(),
            {},
            None,
        ),
        "unknown-reference",
        attr="for",
        target="earlier",
    )


def test_a_reply_carrying_a_suggestion_posts_and_says_what_deciding_it_changes(
    page_dir,
):
    """A suggestion in a message decides only the message's words, since no version
    settles a message, so the reply posts and the agent hears that beside it."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "hm"}
    )
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c1"),
            "--text",
            'Fixed: read <lf-suggestion id="sug-x"><lf-old>daily</lf-old><lf-new>weekly</lf-new></lf-suggestion>.',
        ],
    )
    assert result.exit_code == 0, result.output
    assert "proposes a change inside a message" in result.output


@pytest.mark.parametrize("invalid", ["html", "dependency"])
def test_reply_refuses_an_invalid_current_source(page_dir, invalid):
    """Explicit source validation covers dependency edits and leaves the answer owed."""
    source = PAGE.replace(
        "</head>", '<script type="module" src="/page/app.js"></script></head>'
    )
    script = page_dir / "page" / "app.js"
    script.parent.mkdir(exist_ok=True)
    script.write_text("export const value = 1;")
    (page_dir / "index.html").write_text(source)
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "update it"},
    )
    claim_page(page_dir)
    with transaction_model.PageTransaction(page_dir) as page:
        claim = page.active_claim
        delivery_model.record_pickup(
            page,
            [comment],
            session=claim["id"],
            turn=claim["turn"],
        )
    if invalid == "html":
        (page_dir / "index.html").write_text("<main>unfinished")
    else:
        script.write_text('import "./missing.js";')
    reference = response_reference(page_dir, "c1")
    before = events_model.read_events(page_dir)
    revisions = files_model.list_revisions(page_dir)

    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            reference,
            "--text",
            "Updated.",
        ],
    )

    assert result.exit_code != 0
    assert refused_on(result.stdout).values["operation"] == "reply"
    assert events_model.read_events(page_dir) == before
    assert files_model.list_revisions(page_dir) == revisions
    assert "c1" in delivery_model.current_responses(page_dir, before)


def test_response_reference_selects_one_of_several_obligations(page_dir):
    initial = revisioning_model.activate_source(page_dir)
    assert initial.error is None and initial.revision == 1
    comments = []
    for event_id in ("c1", "c2"):
        comments.append(
            append_carried_log_record(
                page_dir,
                {
                    "kind": "comment",
                    "id": event_id,
                    "author": "user",
                    "text": f"question {event_id}",
                },
            )
        )
    claim_page(page_dir)
    with transaction_model.PageTransaction(page_dir) as page:
        claim = page.active_claim
        delivery_model.record_pickup(
            page,
            comments,
            session=claim["id"],
            turn=claim["turn"],
        )
    updated = PAGE.replace("<h2>Plan</h2>", "<h2>Updated plan</h2>")
    (page_dir / "index.html").write_text(updated)

    ambiguous = CliRunner().invoke(
        cli_model.cli,
        ["thread", "reply", "--done", "--text", "Updated."],
    )
    assert ambiguous.exit_code != 0
    assert "Missing argument" in ambiguous.output
    assert files_model.list_revisions(page_dir) == [1]

    selected = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c2"),
            "--text",
            "Updated.",
        ],
    )

    assert selected.exit_code == 0, selected.output
    assert files_model.list_revisions(page_dir) == [1, 2]
    reply = events_model.read_events(page_dir)[-1]
    assert reply["parent"] == "c2"
    assert reply["responds"] == "c2"


def test_response_address_survives_its_delivery_turn_closing(page_dir):
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "update it"},
    )
    claim_page(page_dir)
    with transaction_model.PageTransaction(page_dir) as page:
        claim = page.active_claim
        delivery_model.record_pickup(
            page,
            [comment],
            session=claim["id"],
            turn=claim["turn"],
        )
        sessions_model.close_session_turn(claim["id"], claim["turn"])

    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c1"),
            "--text",
            "Updated.",
        ],
    )

    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["responds"] == comment["id"]


def test_a_cli_write_is_admitted_through_the_browser_door(page_dir):
    """One door, so a rule is stated once and holds for whoever appends.

    A writer that appends with whatever contract it remembers, with nothing between it
    and the log reading the event's own record schema, lets a shape the browser door
    refuses land — and stay, because `page init` re-reads every stored record before it
    will replace a layer, and refuses the re-vendor rather than the event.

    Each arm below is a writer that reaches the log by a different route: a reply
    whose gate is the record contract alone, and a report whose gate belongs to
    `event_contracts`. Both are refused in the writer's own voice.
    """
    publish(page_dir)
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "agent", "revision": 1, "text": "?"},
    )
    with pytest.raises(Refused) as refused:
        thread_model.post_reply(page_dir, {"parent": "c1"}, "Answered.", attempt="r1")
    invalid = refused_on(refused.value)
    assert (invalid.code, invalid.values["field"]) == ("invalid-event", "/attempt")

    with pytest.raises(Refused) as unknown_widget:
        reports_model.cmd_report(page_dir, "no-such-widget", "status", ())
    assert refused_on(unknown_widget.value).values == {
        "kind": "report",
        "widget": "no-such-widget",
        "revision": 1,
    }

    assert [event["kind"] for event in events_model.read_events(page_dir)] == [
        "note",
        "comment",
    ]


@pytest.mark.parametrize(
    "asset, expected",
    [
        (
            '<script type="module" src="/leaf.js"></script>',
            (
                "module-outside-page",
                "",
                {"file": "/index.html", "specifier": "/leaf.js"},
            ),
        ),
        (
            '<link rel="stylesheet" href="/theme.css" media="print">',
            (
                "dependency-outside-page",
                "",
                {"file": "/index.html", "specifier": "/theme.css"},
            ),
        ),
        (
            '<base href="https://outside.example/">',
            ("document-declaration", "<base>", {}),
        ),
        (
            '<meta http-equiv="Content-Security-Policy" content="default-src none">',
            ("document-declaration", "<meta>", {}),
        ),
        (
            '<script type="importmap">{"imports": {}}</script>',
            ("document-declaration", "<script>", {}),
        ),
    ],
    ids=["runtime-module", "theme", "base", "policy", "import-map"],
)
def test_check_rejects_authored_delivery_assets(page_dir, asset, expected):
    """Capture refuses a delivery asset the page would load, for its own reason, and
    the markup check a declaration about the whole document."""
    (page_dir / "index.html").write_text(PAGE.replace("</head>", f"{asset}\n</head>"))

    status, findings = check_findings(page_dir)

    assert status == 1
    code, at, values = expected
    [finding] = findings
    assert found([finding], code, at, **values), finding


def test_check_accepts_authored_body_content_beside_main(page_dir):
    """Body siblings are ordinary page content, including passages and widgets."""
    source = PAGE.replace(
        "<main>",
        '<header id="banner">Banner words</header><nav id="nav">Navigation</nav><main>',
    ).replace(
        "</main>",
        '</main><footer id="footer">Footer words</footer>Authored tail'
        '<aside id="aside">Aside words</aside>'
        '<lf-group id="tail-q" label="Which tail?">'
        '<lf-options id="tail-choice"><lf-option id="tail">A sibling option</lf-option>'
        "</lf-options></lf-group>",
    )
    (page_dir / "index.html").write_text(source)

    status, findings = check_findings(page_dir)

    assert status == 0, findings
    passages = passages_model.page_passages(structure_model.SourceDocument(source))
    assert passages.text.startswith("Banner words Navigation")
    assert "Footer words Authored tail Aside words A sibling option" in passages.text
    assert passages.enclosing["banner"] == ("banner",)
    assert passages.enclosing["footer"] == ("footer",)


def test_check_advises_one_main_for_a_layout(page_dir):
    """A Layout arranges the one `main` directly under `body`. A page with a second
    `main`, or a `main` an authored wrapper holds, which `body > main` doesn't select,
    draws as the browser lays out its body, so `page check` passes it and says so."""
    for source, values in [
        (
            PAGE.replace("</main>", '</main><main><p id="tail">Second main</p></main>'),
            {"mains": 2},
        ),
        (
            PAGE.replace("<main>", "<div>\n<main>").replace(
                "</main>", "</main>\n</div>"
            ),
            {"direct": 0},
        ),
    ]:
        (page_dir / "index.html").write_text(source)
        status, findings = check_findings(page_dir)
        assert status == 0
        [advice] = [
            f
            for f in found(findings, "main-count")
            if all(f.values[key] == value for key, value in values.items())
        ]
        assert advice.severity == "advice"


def test_check_requires_an_explicit_body_for_delivery_and_export(page_dir):
    """Delivery and export insert into the page's one explicit `<body>`, so a page
    without one is refused before it activates."""
    source = PAGE.replace("<body>", "").replace("</body>", "")
    (page_dir / "index.html").write_text(source)

    status, findings = check_findings(page_dir)

    assert status == 1
    assert found(findings, "body-count", tags=0)


def test_check_requires_an_explicit_head_for_delivery(page_dir):
    """Delivery has one validated insertion point for its generated head."""
    source = PAGE.replace("<head>", "").replace("</head>", "")
    (page_dir / "index.html").write_text(source)

    status, findings = check_findings(page_dir)

    assert status == 1
    assert found(findings, "head-count", tags=0)


def test_check_rejects_an_extra_head_that_html_recovery_ignores(page_dir):
    """The source contract counts tags the recovered browser tree discards."""
    source = PAGE.replace("</html>", "<head></head></html>")
    (page_dir / "index.html").write_text(source)

    status, findings = check_findings(page_dir)

    assert status == 1
    assert found(findings, "head-count", tags=2)


def test_check_advises_on_an_id_containing_whitespace(page_dir):
    """An id generated from a label (`f"layout-{label}"`) can carry a space. The browser
    still resolves it, so a comment anchors on it and nothing looks wrong until the id
    has a thread to move; `page check` says so while renaming it costs nothing."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            '<section id="plan">',
            '<section id="plan"><svg viewBox="0 0 10 10">'
            '<g id="layout-no class"><rect width="4" height="4"/></g></svg>',
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    [advice] = found(findings, "spaced-ids", ids=["layout-no class"])
    assert advice.severity == "advice"


def test_any_id_names_one_subject_for_every_command(page_dir):
    """A page widget names itself, and a message, a widget in one, or any
    other event a thread holds names that thread, for `page state`, `status --on`
    and the thread commands alike. Narrowed to a widget, the reading holds what
    stands inside it: the obligation carries the pick on its choice."""
    live = OPTIONS.format(a="", b="", shim="Keep the old API.", stage="Two.")
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + live)
    )
    publish(page_dir)
    pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "answered": True,
        },
    )
    runner = CliRunner()

    def run(*args):
        return runner.invoke(
            cli_model.cli, [args[0], args[1], str(page_dir), *args[2:]]
        )

    for name, widget in (
        ("g1", "g1"),
        (pick["id"], "g1"),
    ):
        narrowed = run("page", "state", name)
        assert narrowed.exit_code == 0, narrowed.output
        reading = json.loads(narrowed.output)
        assert reading["widget"]["id"] == widget
        assert [(r["widget"], r["action"]) for r in reading["state"]] == [
            ("g1", "choose")
        ]
    paged = run("page", "state", "g1", "--after", "1")
    assert paged.exit_code != 0
    assert "is a widget; --after and --limit page a thread" in paged.output

    [opened] = [
        json.loads(line)
        for line in run(
            "thread",
            "create",
            "--text",
            'Which store?\n\n<lf-group id="t-ask" label="Store?">\n<h3 id="t-ask-h">Store?</h3>\n<lf-options id="t-store">'
            '<lf-option id="t-sqlite" label="sqlite"><strong>sqlite</strong></lf-option>'
            "</lf-options></lf-group>",
            "--title",
            "Agent thread",
        ).output.splitlines()
    ]
    [renamed] = json.loads(run("thread", "edit", "t-store", "--title", "Store").output)[
        "records"
    ]
    picked = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "t-store",
            "action": "choose",
            "detail": {"value": ["t-sqlite"]},
            "answered": True,
        },
    )
    undone = append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": picked["id"], "answered": False},
    )
    for name in ("t-store", opened["id"], renamed["id"], picked["id"], undone["id"]):
        read = run("page", "state", name)
        assert read.exit_code == 0, read.output
        assert json.loads(read.output)["thread"]["id"] == opened["id"]
    promised = run(
        "thread", "reply", "t-store", "--text", "Weighing it.", "--todo", "Weigh"
    )
    assert promised.exit_code == 0, promised.output
    [task] = open_todos(json.loads(run("page", "state").output))
    assert (task["id"], task["source"]["subject"]) == (
        json.loads(promised.output)["id"],
        {"kind": "thread", "id": opened["id"]},
    )

    not_a_thread = run("thread", "resolve", "g1")
    assert not_a_thread.exit_code != 0
    assert refused_on(not_a_thread.stdout).code == "widget-not-thread"
    [closed] = [
        json.loads(line)
        for line in run("thread", "resolve", "t-store").output.splitlines()
    ]
    assert (closed["kind"], closed["parent"]) == ("resolve", opened["id"])

    # So a page may not author an id the log already gives an event.
    (page_dir / "index.html").write_text(
        PAGE.replace('id="flag-first"', f'id="{opened["id"]}"')
    )
    refused = runner.invoke(cli_model.cli, ["page", "check", str(page_dir)])
    assert refused.exit_code != 0
    assert "ids the page's log already gives its events" in refused.output


def test_report_validates_at_the_door_and_stamps_identity(page_dir, monkeypatch):
    """`leaf page report` is the report event's one door, so the widget,
    verb, and detail are held to the widget's agent verb there — the CLI mirror of the
    POST door's action gate — and the event leaves stamped with the posting
    session's voice and the exact revision the user is looking at."""
    _tasks_version(page_dir, "active")
    version = page_dir / "index.html"
    version.write_text(version.read_text().replace(PAGE_GROUP, SETTLED))
    activation = revisioning_model.activate_source(page_dir)
    assert activation.error is None and activation.revision == 1
    draft_report = _report(page_dir, "t-parser", "status", "value=review")
    assert draft_report.exit_code == 0, draft_report.output

    publish(page_dir)
    reports_before = len(
        [
            event
            for event in events_model.read_events(page_dir)
            if event["kind"] == "report"
        ]
    )
    for args, message in [
        (("nope", "status", "value=review"), "unknown report widget"),
        (("tree", "status", "value=review"), "does not declare report verb"),
        (("t-parser", "finish", "value=done"), "does not declare report verb"),
        (
            ("choice", "choose", "option=flag-first"),
            "'choose' is a verb the user writes; this report came from the agent",
        ),
        (("t-parser", "status", "value=shipping"), "detail is invalid"),
        (("t-parser", "status", "status"), "name=value"),
        (("t-parser", "status"), "'value' is a required property"),
    ]:
        refused = _report(page_dir, *args)
        assert refused.exit_code == 1, args
        assert message in refused.output, args
    assert (
        len(
            [
                event
                for event in events_model.read_events(page_dir)
                if event["kind"] == "report"
            ]
        )
        == reports_before
    )

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "worker-1")
    monkeypatch.setenv("LEAF_AGENT", "Indexer")
    sent = _report(page_dir, "t-parser", "status", "value=review")
    assert sent.exit_code == 0, sent.output
    event: dict = events_model.read_events(page_dir)[-1]
    assert event["kind"] == "report" and event["author"] == "agent"
    assert (event["agent"], event["session"]) == ("Indexer", "worker-1")
    assert event["widget"] == "t-parser" and event["action"] == "status"
    assert event["detail"] == {"value": "review"} and event["revision"] == 1

    # A call prints the event it appended, whose coordinate is the one it moved.
    named = CliRunner().invoke(
        cli_model.cli,
        ["page", "report", str(page_dir), "t-parser", "status", "value=done"],
    )
    assert named.exit_code == 0, named.output
    printed = json.loads(named.output)
    assert (printed["widget"], printed["action"]) == ("t-parser", "status")
    assert printed == events_model.read_events(page_dir)[-1]


def test_stamp_and_report_choose_one_log_order(page_dir, monkeypatch):
    """Report revisioning and stamp-note calculation are one transaction each."""
    _tasks_version(page_dir, "active")
    publish(page_dir)
    _tasks_version(page_dir, "review")
    at_commit = threading.Event()
    resume = threading.Event()
    original_append_record = transaction_model.PageTransaction._append_record

    def held_append_record(page, event):
        if event.get("kind") == "note" and event.get("version") == 2:
            at_commit.set()
            assert resume.wait(timeout=STATED_TIMEOUT), (
                "the report did not enter the publish gap"
            )
        return original_append_record(page, event)

    monkeypatch.setattr(
        transaction_model.PageTransaction, "_append_record", held_append_record
    )
    with ThreadPoolExecutor(max_workers=2) as executor:
        publishing = executor.submit(publishing_model.cmd_stamp, page_dir, "absorb")
        assert at_commit.wait(timeout=STATED_TIMEOUT), (
            "publish never reached its note commit"
        )
        serialized = leases_model.lock_is_held(page_dir / "events.jsonl")
        reporting = executor.submit(
            reports_model.cmd_report,
            page_dir,
            "t-parser",
            "status",
            ("value=review",),
        )
        # This branch only prevents the test harness from deadlocking in the
        # correct implementation: a transaction-holding publish must finish
        # before the report can derive its version; the current unlocked publish
        # lets the report finish first and exposes the inconsistent order.
        if serialized:
            resume.set()
            publishing.result(timeout=STATED_TIMEOUT)
            reporting.result(timeout=STATED_TIMEOUT)
        else:
            reporting.result(timeout=STATED_TIMEOUT)
            resume.set()
            publishing.result(timeout=STATED_TIMEOUT)

    events = events_model.read_events(page_dir)
    report = [event for event in events if event["kind"] == "report"][-1]
    note = [event for event in events if event["kind"] == "note"][-1]
    assert serialized, "publish calculated mutable log state outside its transaction"
    assert note["version"] == 2 and "settles" not in note
    assert report["revision"] == 2


def test_a_save_goes_live_during_a_stamps_check_and_the_stamp_names_it(
    monkeypatch, page_dir
):
    """The tab's state read activates a save without waiting on a stamp's check of
    it, and a user's action can land meanwhile (`publishing` header). The stamp
    then checks again against the log and revisions it publishes onto: it names
    the revision the read activated rather than publishing the source twice."""
    html = PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')
    (page_dir / "index.html").write_text(html)
    publish(page_dir)
    (page_dir / "index.html").write_text(
        html.replace("<title>t</title>", "<title>next</title>")
    )
    entered = threading.Event()
    release = threading.Event()
    original = publishing_model.check_source

    def paused_check(*args, **kwargs):
        checked = original(*args, **kwargs)
        if not entered.is_set():
            entered.set()
            assert release.wait(STATED_TIMEOUT), "the stamp's check was never released"
        return checked

    monkeypatch.setattr(publishing_model, "check_source", paused_check)
    failures = []

    def run_stamp():
        try:
            publishing_model.cmd_stamp(page_dir, "next")
        except (AssertionError, Refused) as error:  # surface thread failures here
            failures.append(error)

    action = {
        "kind": "action",
        "author": "user",
        "revision": 1,
        "widget": "choice",
        "action": "choose",
        "detail": {"value": ["flag-first"]},
        "answered": True,
    }

    def tab():
        append_command(page_dir, action)
        assert revisioning_model.activate_source(page_dir).created

    publisher = threading.Thread(target=run_stamp)
    publisher.start()
    writer = threading.Thread(target=tab)
    try:
        assert entered.wait(STATED_TIMEOUT), "the stamp never reached its check"
        writer.start()
        writer.join(STATED_TIMEOUT)
        assert not writer.is_alive(), "the tab waited on the stamp's check"
    finally:
        release.set()
        publisher.join(STATED_TIMEOUT)
        writer.join(STATED_TIMEOUT)

    assert not failures
    assert not publisher.is_alive()
    assert files_model.list_revisions(page_dir) == [1, 2]
    ordered = [
        (event["kind"], event.get("version"), event.get("revision"))
        for event in events_model.read_events(page_dir)
        if event["kind"] in {"note", "action"}
    ]
    assert ordered == [
        ("note", 1, 1),
        ("action", None, 1),
        ("note", 2, 2),
    ]


def test_stamp_checks_events_that_arrive_as_it_reads_the_log(monkeypatch, page_dir):
    """The checked source cannot take an id a concurrently admitted message owns."""
    (page_dir / "index.html").write_text(PAGE)
    publish(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", '<p id="arriving-message">New paragraph.</p></main>')
    )
    original = publishing_model.read_events
    arrived = False

    def read_then_append(path):
        nonlocal arrived
        events = original(path)
        if not arrived:
            arrived = True
            append_command(
                page_dir,
                {
                    "kind": "comment",
                    "author": "agent",
                    "revision": 1,
                    "text": 'Keep this message address distinct.\n\n<p id="arriving-message">A concurrent reply.</p>',
                },
            )
        return events

    monkeypatch.setattr(publishing_model, "read_events", read_then_append)
    with pytest.raises(Refused, match="arriving-message"):
        publishing_model.cmd_stamp(page_dir, "next")
    assert len([event for event in original(page_dir) if event["kind"] == "note"]) == 1


def test_a_stamp_lands_on_a_page_that_moves_during_every_check(monkeypatch, page_dir):
    """A page written faster than the stamp checks it outside the transaction
    still gets its stamp: the last check runs under the transaction."""
    html = PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')
    (page_dir / "index.html").write_text(html)
    publish(page_dir)
    (page_dir / "index.html").write_text(
        html.replace("<title>t</title>", "<title>next</title>")
    )
    original = publishing_model.check_source
    moved = []

    def moving_check(*args, **kwargs):
        checked = original(*args, **kwargs)
        if len(moved) < publishing_model.UNLOCKED_CHECKS:
            moved.append(
                append_command(
                    page_dir,
                    {
                        "kind": "action",
                        "author": "user",
                        "revision": 1,
                        "widget": "choice",
                        "action": "choose",
                        "detail": {"value": ["flag-first"]},
                        "answered": True,
                    },
                )
            )
        return checked

    monkeypatch.setattr(publishing_model, "check_source", moving_check)
    note = publishing_model.cmd_stamp(page_dir, "next")

    assert (note["version"], note["revision"]) == (2, 2)
    assert note["seq"] > max(action["seq"] for action in moved)


def test_page_state_folds_the_log_onto_the_published_page(page_dir):
    """`page state` is /api/state folded for the agent: the On Me list,
    the current state replay paints, as one queryable
    object — the position a session picking up a persistent page would otherwise
    re-derive from the raw log."""
    opts = OPTIONS.format(a="", b="", shim="Fastest to ship.", stage="Table by table.")
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + opts)
    )
    publish(page_dir)
    state = state_json(page_dir)
    assert state["versions"] == [
        {"version": 1, "revision": 1, "url": "/versions/v1.html"}
    ]
    assert state["active"]["revision"] == 1 and state["active"]["version"] == 1
    assert state["active"]["file"].startswith("revisions/r1-")
    assert {
        "file": "index.html",
        "live": True,
        "error": None,
    }.items() <= state["source"].items()
    assert state["data"] == {"dir": "data", "errors": []}
    assert state["event_seq"] == events_model.read_events(page_dir)[-1]["seq"]
    # The one asking group: PAGE's own is settled. The obligation names the region the
    # user is sent to and the group that answers it.
    assert obligations_on_user(state) == [
        {
            "id": "widget:g1",
            "tag": "lf-options",
            "widget": "g1",
            "widget_tag": "lf-options",
            "thread": None,
        }
    ]
    assert {"g1", "o-shim", "o-stage"} <= {el["id"] for el in state["elements"]}
    assert state["state"] == []

    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "answered": True,
        },
    )
    state = state_json(page_dir)
    assert obligations_on_user(state) == []
    assert state["state"] == [
        {
            "widget": "g1",
            "unit": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "revision": 1,
            "seq": 2,
            # On every entry, and null for a page widget: the key names which of the
            # page's two documents the decision was made in, as each task's `thread`
            # does.
            "thread": None,
            # What the choice's delivery said about it, for a session that missed it.
            "subject": {"kind": "widget", "id": "g1"},
            "threads": [],
            "says": {"o-shim": "Shim it Fastest to ship."},
            "names": {"o-shim": "Shim it"},
        }
    ]
    assert state["pending"] == 1 and state["unacked"] == 1

    # Completion is an independent fact on the same widget. It stands beside
    # selection instead of superseding it, and both are visible to the agent.
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "answer",
            "detail": {},
            "answered": True,
        },
    )
    assert [item["action"] for item in state_json(page_dir)["state"]] == [
        "answer",
        "choose",
    ]


def test_package_data_is_validated_replaced_and_indexed_in_page_state(page_dir):
    """One CLI boundary writes complete source values. A rejected replacement leaves
    the accepted revision untouched. `page state` identifies the canonical store and
    its freshness without copying arbitrary package values into the semantic index."""
    declare_data_input(
        page_dir,
        "deployments",
        {
            "type": "array",
            "items": {"type": "string"},
        },
        contract="deployment-rows",
    )
    runner = CliRunner()

    written = runner.invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "deployments"],
        input='["api", "worker"]',
    )

    assert written.exit_code == 0, written.output
    served = state_json(page_dir)
    first = read_page_data(page_dir)
    stored = data_model.PUBLICATION.file(
        data_model.source_file(page_dir, "deployments")
    )
    assert first["sources"]["deployments"] == {
        "contract": "deployment-rows",
        "revision": hashlib.sha256(
            cleanup_model.json_bytes(["api", "worker"])
        ).hexdigest()[:16],
        "run": json.loads(written.output)["run"],
        "updated": first["sources"]["deployments"]["updated"],
        "value": ["api", "worker"],
    }
    assert data_model.read_contracts(page_dir) == {"deployments": "deployment-rows"}
    assert served["data"] == {"dir": "data", "errors": []}
    assert served["data_bindings"] == {
        "deployments": {
            "contract": "deployment-rows",
            "consumers": [
                {
                    "widget": "test-data",
                    "input": "data",
                    "document": "revision r1",
                }
            ],
        }
    }

    for invalid in [{"api": "ready"}, None, True, [False]]:
        encoded = json.dumps(invalid)
        rejected = runner.invoke(
            cli_model.cli,
            ["data", "set", str(page_dir), "deployments"],
            input=encoded,
        )
        assert rejected.exit_code != 0
        error = json.loads(rejected.stdout)["error"]
        assert "source 'deployments' value is invalid" in error
        assert repr(invalid[0] if isinstance(invalid, list) else invalid) in error
        assert read_page_data(page_dir) == first

    non_json = runner.invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "deployments"],
        input="NaN",
    )
    assert non_json.exit_code != 0
    assert "value is not JSON" in non_json.output
    assert read_page_data(page_dir) == first

    # Any process may rewrite the value file, so a reading judges what it finds.
    stored.write_bytes(
        data_model.PUBLICATION.encode(
            {
                "contract": "deployment-rows",
                "run": "2" * 32,
                "updated": cleanup_model.now_iso(),
                "value": "ready",
            }
        )
    )
    [error] = state_json(page_dir)["data"]["errors"]
    assert "deployments" in error
    broken = read_page_data(page_dir)["sources"]["deployments"]
    assert broken["error"] == error and "value" not in broken

    cleared = runner.invoke(
        cli_model.cli, ["data", "clear", str(page_dir), "deployments"]
    )
    assert cleared.exit_code == 0, cleared.output
    assert not stored.exists()
    # Clearing removes the source whole, the contract it was set under included.
    assert state_json(page_dir)["data"] == {"dir": "data", "errors": []}
    assert read_page_data(page_dir)["sources"] == {}
    assert data_model.read_contracts(page_dir) == {}

    unbound = runner.invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "package-guessed-name"],
        input="[]",
    )
    assert unbound.exit_code != 0
    assert (
        "not bound by the page source, a version, or a thread widget" in unbound.output
    )
    assert "pass --contract with one of" in unbound.output


def test_data_set_contract_publishes_unbound_source_and_checks_bound_contract(page_dir):
    """`--contract` publishes a source before markup binds it (giving `<lf-num>` its
    `run` receipt on the first HTML write) and refuses a mismatch once bound."""
    runner = CliRunner()

    def set_data(source, *args):
        return runner.invoke(
            cli_model.cli, ["data", "set", str(page_dir), source, *args]
        )

    published_num = set_data(
        "import-latency", "--contract", "measured-scalar", "--text", "184"
    )
    assert published_num.exit_code == 0, published_num.output
    receipt = json.loads(published_num.stdout)
    assert receipt["contract"] == "measured-scalar"
    assert read_page_data(page_dir)["sources"]["import-latency"]["value"] == 184

    # Writing `<lf-num>` once with the returned `run` passes `page check` with no lag.
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>",
            f'<p><lf-num source="import-latency" run="{receipt["run"]}">'
            "184 ms</lf-num></p></main>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0, findings
    assert not found(findings, "measurement-lag")

    matched = set_data(
        "import-latency", "--contract", "measured-scalar", "--text", "190"
    )
    assert matched.exit_code == 0, matched.output
    assert read_page_data(page_dir)["sources"]["import-latency"]["value"] == 190

    mismatch = set_data(
        "import-latency", "--contract", "text-document", "--text", '"nope"'
    )
    assert mismatch.exit_code != 0
    assert (
        "already bound to contract 'measured-scalar', not 'text-document'"
        in mismatch.output
    )
    assert read_page_data(page_dir)["sources"]["import-latency"]["value"] == 190

    undeclared = set_data(
        "other-metric", "--contract", "no-such-contract", "--text", "1"
    )
    assert undeclared.exit_code != 0
    assert "undeclared contract 'no-such-contract'" in undeclared.output
    assert "other-metric" not in read_page_data(page_dir)["sources"]

    invalid_payload = set_data(
        "other-metric", "--contract", "measured-scalar", "--text", "[]"
    )
    assert invalid_payload.exit_code != 0
    assert "source 'other-metric' value is invalid" in invalid_payload.output
    assert "other-metric" not in read_page_data(page_dir)["sources"]


def test_data_set_raw_stores_utf8_text_without_json_encoding(page_dir, tmp_path):
    """`--raw` stores raw UTF-8 text from stdin or `--file` without JSON decoding;
    without `--raw`, malformed JSON still fails loudly."""
    runner = CliRunner()
    sample_file = tmp_path / "README.md"
    raw_text = '# Heading\n\nLine with "quotes" and \\backslash\n'
    sample_file.write_text(raw_text)

    def set_doc(source, *args, input=None):
        return runner.invoke(
            cli_model.cli,
            [
                "data",
                "set",
                str(page_dir),
                source,
                "--contract",
                "text-document",
                *args,
            ],
            input=input,
        )

    from_file = set_doc("doc-file", "--raw", "--file", str(sample_file))
    assert from_file.exit_code == 0, from_file.output
    assert read_page_data(page_dir)["sources"]["doc-file"]["value"] == raw_text

    from_stdin = set_doc("doc-stdin", "--raw", input="line 1\nline 2\n")
    assert from_stdin.exit_code == 0, from_stdin.output
    assert (
        read_page_data(page_dir)["sources"]["doc-stdin"]["value"] == "line 1\nline 2\n"
    )

    malformed_json = set_doc("doc-file", "--text", "not valid json")
    assert malformed_json.exit_code != 0
    assert "invalid JSON" in malformed_json.output

    missing_raw = set_doc("doc-file", "--raw", input="")
    assert missing_raw.exit_code != 0
    assert "no text given" in missing_raw.output


def test_a_patch_piped_through_the_diff_script_sets_one_row_per_file(
    page_dir,
):
    """The diff package's producer script turns a Git patch into the contract's
    manifest on stdout, which `leaf data set` stores as it would any value."""
    declare_data_input(
        page_dir,
        "review-patch",
        {"type": "object"},
        contract="unified-diff",
    )
    patch = """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1,2 +1,2 @@
 def run():
-    return 1
+    return 2
diff --git a/old.py b/new.py
similarity index 78%
rename from old.py
rename to new.py
--- a/old.py
+++ b/new.py
@@ -1 +1 @@
-OLD = True
+NEW = True
diff --git a/docs/old.md b/docs/new.md
similarity index 100%
rename from docs/old.md
rename to docs/new.md
diff --git "a/caf\\303\\2512026 notes.py" "b/caf\\303\\2512026 notes.py"
--- "a/caf\\303\\2512026 notes.py"
+++ "b/caf\\303\\2512026 notes.py"
@@ -1 +1 @@
-OLD = True
+NEW = True
diff --git a/src/second file.py b/src/second file.py
--- a/src/second file.py\t
+++ b/src/second file.py\t
@@ -1 +1 @@
-OLD = True
+NEW = True
"""

    result = CliRunner().invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "review-patch"],
        input=json.dumps(patch_manifest(patch)),
    )

    assert result.exit_code == 0, result.output
    source = read_page_data(page_dir)["sources"]["review-patch"]
    assert [file["path"] for file in source["value"]["files"]] == [
        "app.py",
        "new.py",
        "docs/new.md",
        "café2026 notes.py",
        "src/second file.py",
    ]
    assert all(set(file) == {"path", "patch"} for file in source["value"]["files"])
    assert all(
        file["patch"].startswith("diff --git ") for file in source["value"]["files"]
    )


DIFF_PATCH_CASES = json.loads(
    (Path(__file__).parents[1] / "diff_patch_cases.json").read_text()
)["cases"]


@pytest.mark.parametrize(
    "case",
    [case for case in DIFF_PATCH_CASES if "files" in case],
    ids=lambda case: case["id"],
)
def test_the_manifest_reads_the_diff_patch_table(case):
    """A patch lf-diff accepts has two readers in two languages: the widget parses a
    patch text in the browser, and `patch_manifest.py` builds the file manifest from a
    Git patch. Both read the paths of each `files` row of `diff_patch_cases.json`
    alike; `test_render_anchors.py` reads it for the widget, which alone refuses the
    rest."""
    files = patch_manifest(case["patch"])["files"]
    assert [file["path"] for file in files] == case["files"]


def test_data_set_reads_a_structured_value_from_a_file(page_dir, tmp_path):
    declare_data_input(page_dir, "builds", {"type": "object"}, contract="build-map")
    payload = tmp_path / "builds.json"
    payload.write_text('{"main":"passing"}')

    result = CliRunner().invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "builds", "--file", str(payload)],
    )

    assert result.exit_code == 0, result.output
    source = read_page_data(page_dir)["sources"]["builds"]
    # The printed run receipt is the one an author pins, so it is the stored one;
    # the value is the writer's own, so it does not come back.
    assert json.loads(result.output) == {
        "source": "builds",
        **{key: source[key] for key in ("contract", "revision", "run", "updated")},
    }
    assert source["value"] == {"main": "passing"}
    assert json.loads(
        data_model.PUBLICATION.file(
            data_model.source_file(page_dir, "builds")
        ).read_text()
    )["value"] == {"main": "passing"}


def test_a_source_can_change_contract_without_an_immutable_document(page_dir):
    """The mutable-only bootstrap and a published page use the same write boundary."""
    declare_data_input(page_dir, "project-feed", {"type": "array"}, contract="rows")
    page_data_model.cmd_data_set(page_dir, "project-feed", [])
    page_data_model.cmd_data_clear(page_dir, "project-feed")
    for revision in files_model.list_revisions(page_dir):
        files_model.revision_path(page_dir, revision).unlink()

    def declare(registry):
        registry["$data"]["contracts"]["other-rows"] = {
            "description": "Another meaning.",
            "schema": {"type": "array"},
        }
        registry["lf-test-data"]["inputs"]["data"]["contract"] = "other-rows"

    declare_on_page(page_dir, declare)

    page_data_model.cmd_data_set(page_dir, "project-feed", [])
    assert data_model.read_contracts(page_dir) == {"project-feed": "other-rows"}
    assert data_model.PUBLICATION.file(
        data_model.source_file(page_dir, "project-feed")
    ).exists()


def test_a_source_bound_only_by_reply_html_can_be_set(page_dir):
    """A widget sent by an agent is still a data consumer. Its binding enters the
    page-lifetime index even though no authored version contains its seat."""
    declare_data_input(
        page_dir, "reply-feed", {"type": "array"}, contract="rows", activate=False
    )
    version = page_dir / "index.html"
    version.write_text(
        re.sub(r"<lf-test-data[^>]*></lf-test-data>\n?", "", version.read_text())
    )
    publish(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "data-question",
            "author": "user",
            "revision": 1,
            "text": "Show the feed here.",
        },
    )
    reply = thread_model.post_reply(
        page_dir,
        {"parent": "data-question", "responds": "data-question"},
        'Here it is.\n\n<lf-test-data id="reply-data" source="reply-feed"></lf-test-data>',
    )
    assert reply["revision"] == 1

    page_data_model.cmd_data_set(page_dir, "reply-feed", [])
    served = state_json(page_dir)
    assert served["data"] == {"dir": "data", "errors": []}
    reading = read_page_data(page_dir)["sources"]["reply-feed"]
    assert (reading["contract"], reading["value"]) == ("rows", [])
    assert served["data_bindings"]["reply-feed"]["consumers"] == [
        {
            "widget": "reply-data",
            "input": "data",
            "document": f"event {reply['id']!r} markup",
        }
    ]


def test_thread_html_can_use_a_different_binding_from_a_page_source(page_dir):
    """A later thread message does not redirect the active page's producer contract.
    Its incompatible reading cannot become the page's valid payload.
    """
    declare_data_input(
        page_dir, "project-feed", {"type": "array"}, contract="rows", activate=False
    )

    def declare(registry):
        registry["$data"]["contracts"]["other-rows"] = {
            "description": "Another meaning.",
            "schema": {"type": "object"},
        }
        registry["lf-other-data"] = {
            **registry["lf-test-data"],
            "description": "A differently typed test input.",
            "inputs": {"data": {"contract": "other-rows", "source": "source"}},
        }

    declare_on_page(page_dir, declare)
    publish(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "data-question",
            "author": "user",
            "revision": 1,
            "text": "Show another feed here.",
        },
    )

    reply = thread_model.post_reply(
        page_dir,
        {"parent": "data-question", "responds": "data-question"},
        'Here it is.\n\n<lf-other-data id="reply-data" source="project-feed"></lf-other-data>',
    )

    assert (
        '<lf-other-data id="reply-data" source="project-feed"></lf-other-data>'
        in reply["text"]
    )

    binding = state_json(page_dir)["data_bindings"]["project-feed"]
    assert binding == {
        "contract": "rows",
        "consumers": [
            {"widget": "test-data", "input": "data", "document": "revision r1"}
        ],
    }
    page_data_model.cmd_data_set(page_dir, "project-feed", ["active page"])
    assert data_model.read_contracts(page_dir)["project-feed"] == "rows"
    active = read_page_data(page_dir)["sources"]["project-feed"]
    assert active["contract"] == "rows" and active["value"] == ["active page"]
    captured = artifact_model.read_revision(page_dir, reply["revision"]).registry
    thread_bindings, errors = data_contracts_model.declared_data_bindings(
        structure_model.SourceDocument(
            passages_model.message_markup(reply["text"])
        ).lf_elements,
        captured,
    )
    assert errors == [] and thread_bindings == {"project-feed": "other-rows"}
    assert data_contracts_model.payload_error(
        "project-feed", thread_bindings["project-feed"], active["value"], captured
    )
    with pytest.raises(data_contracts_model.DataError, match="value is invalid"):
        page_data_model.cmd_data_set(
            page_dir, "project-feed", {"thread": "wrong producer"}
        )
    assert read_page_data(page_dir)["sources"]["project-feed"] == active


def test_data_set_validates_the_json_value_it_writes(page_dir):
    """The Python facade and CLI share one boundary. A caller may hand the facade a
    mapping key that json.dumps coerces, but the schema must judge the resulting JSON,
    not a Python-only shape that can never reach the browser."""
    declare_data_input(
        page_dir,
        "builds",
        {
            "type": "object",
            "propertyNames": {"pattern": "^[a-z]+$"},
        },
        contract="build-map",
    )

    with pytest.raises(data_contracts_model.DataError, match="value is invalid"):
        page_data_model.cmd_data_set(page_dir, "builds", {1: "passing"})

    assert read_page_data(page_dir)["sources"] == {}


def test_data_set_wraps_an_unproductive_recursive_schema(page_dir):
    """Recursive schemas can describe trees, but a reference cycle that never moves
    into a child instance cannot answer for any value. It is a package-contract error,
    not a recursion failure the producer or re-vendor should have to catch."""
    declare_data_input(
        page_dir,
        "loop",
        {
            "$id": "https://example.invalid/loop",
            "$ref": "https://example.invalid/loop",
        },
        contract="loop",
    )
    with pytest.raises(
        data_contracts_model.DataError, match="recursive reference did not terminate"
    ):
        page_data_model.cmd_data_set(page_dir, "loop", {})

    # A value another process wrote is judged on reading by the same validator.
    data_model.write_data(
        page_dir,
        {
            "loop": {
                "contract": "loop",
                "run": "1" * 32,
                "updated": "2026-01-01T00:00:00Z",
                "value": {},
            }
        },
    )
    assert read_page_data(page_dir)["sources"]["loop"]["error"] == (
        "source 'loop' contract 'loop' could not validate its value: "
        "a recursive reference did not terminate"
    )


def test_page_state_names_the_obligation_region_but_keeps_state_on_its_request(
    page_dir,
):
    """An obligation retains its source identity under an authored context wrapper.
    The nested widget remains the canonical answer owner."""
    opts = """<lf-options id="g1">
      <lf-option id="o-shim" label="Shim it"><strong>Shim it</strong> Fastest to ship.</lf-option>
      <lf-option id="o-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
    </lf-options>"""
    item = (
        '<section id="plan-decision"><h2>Plan</h2>'
        "<p>Choose after reading this framing.</p>"
        f"{opts}</section>"
    )
    (page_dir / "index.html").write_text(PAGE.replace("<h2>Plan</h2>", item))
    publish(page_dir)

    state = state_json(page_dir)
    assert obligations_on_user(state) == [
        {
            "id": "widget:g1",
            "tag": "lf-options",
            "widget": "g1",
            "widget_tag": "lf-options",
            "thread": None,
        },
    ]

    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "answered": True,
        },
    )
    state = state_json(page_dir)
    assert obligations_on_user(state) == []
    assert state["state"][0]["widget"] == "g1"


def test_page_state_asks_a_question_whose_pick_only_the_markup_holds(page_dir):
    """Only a gesture carries a widget's word that its question is answered, so a
    version that writes a pick into its markup still asks until the user acts, and a
    version that settles the question retires it."""
    opts = OPTIONS.format(a=" selected", b="", shim="s.", stage="t.")
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + opts)
    )
    publish(page_dir)
    assert [item["id"] for item in obligations_on_user(state_json(page_dir))] == [
        "widget:g1"
    ]
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>"
            + opts.replace('<lf-options id="g1"', '<lf-options id="g1" settled'),
        )
    )
    publish(page_dir)
    assert obligations_on_user(state_json(page_dir)) == []


def test_page_state_keeps_thread_history_out_of_its_current_reading(page_dir):
    """State stays flat as a thread grows; the exact-id event lookup owns its
    history while the append-only log remains the one copy of its prose."""
    (page_dir / "index.html").write_text(PAGE)
    publish(page_dir)
    opened = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "cameras are flaky",
            "anchor": {"section": "s-1", "quote": "Ship dark"},
        },
    )
    answered = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Indexer",
            "parent": opened["id"],
            "text": "two of them share a power rail",
        },
    )

    assert state_json(page_dir)["threads"] == [
        {
            "id": opened["id"],
            "anchor": {"section": "s-1", "quote": "Ship dark"},
            "title": None,
            "resolved": None,
            "unread": [answered["id"]],
            # The reply names no `responds`, so the comment is still owed an answer.
            "attention": f"update:{opened['id']}",
        }
    ]
    history = CliRunner().invoke(
        cli_model.cli, ["page", "state", str(page_dir), opened["id"]]
    )
    assert history.exit_code == 0, history.output
    assert [m["message"] for m in json.loads(history.output)["content"]] == [
        opened["id"],
        answered["id"],
    ]
    opening_seq = next(
        event["seq"]
        for event in events_model.read_events(page_dir)
        if event["id"] == opened["id"]
    )
    continued = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "state",
            str(page_dir),
            opened["id"],
            "--after",
            str(opening_seq),
        ],
    )
    assert continued.exit_code == 0, continued.output
    assert [m["message"] for m in json.loads(continued.output)["content"]] == [
        answered["id"]
    ]
    unknown = CliRunner().invoke(
        cli_model.cli, ["page", "state", str(page_dir), "not-a-thread"]
    )
    assert unknown.exit_code != 0
    assert "'not-a-thread' names no thread or widget" in unknown.output


def test_a_reader_that_closes_the_pipe_ends_page_events_quietly(page_dir):
    """`page events | head` is an ordinary way to stop reading, so the command exits
    0 and prints nothing past what the reader took. The log outgrows a pipe's buffer,
    or the write that finds the reader gone never happens."""
    record = {"kind": "comment", "author": "user", "text": "x" * 200}
    (page_dir / cleanup_model.EVENTS_FILE).write_text(
        "".join(json.dumps({**record, "id": f"e{n}"}) + "\n" for n in range(2000))
    )
    for follow in ([], ["--follow"]):
        piped = subprocess.run(
            " ".join(
                [
                    *map(shlex.quote, [*LEAF_COMMAND, "page", "events", str(page_dir)]),
                    *follow,
                    "| head -1",
                ]
            ),
            shell=True,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=True,
        )
        assert json.loads(piped.stdout)["seq"] == 1
        assert piped.stderr == ""


class Follower:
    """`leaf page events --follow` in its own process, its lines read as they arrive."""

    def __init__(self, spawn, page_dir, *args):
        self.process = spawn(
            [*LEAF_COMMAND, "page", "events", str(page_dir), "--follow", *args],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.lines = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.process.stdout:
            self.lines.put(line)

    def next(self) -> dict:
        return json.loads(self.lines.get(timeout=STATED_TIMEOUT))

    def stop(self, signum):
        self.process.send_signal(signum)
        _, stderr = self.process.communicate(timeout=STATED_TIMEOUT)
        return self.process.returncode, stderr


def test_events_follow_prints_each_admitted_event_as_it_lands(page_dir, spawn):
    """Another process follows the log: the stored records already there, then each
    one another writer admits through the append door, `meaning` included, one line
    each and each as it lands. A stop from its consumer is the ordinary end."""
    _tasks_version(page_dir, "active")
    publish(page_dir)
    follower = Follower(spawn, page_dir)
    before = events_model.read_events(page_dir)
    assert [follower.next() for _ in before] == before

    reported = _report(page_dir, "t-parser", "status", "value=review")
    assert reported.exit_code == 0, reported.output
    opened = comment(page_dir, "--text", "Is review the right stage?")
    assert opened.exit_code == 0, opened.output

    followed = [follower.next(), follower.next()]
    assert followed == events_model.read_events(page_dir)[len(before) :]
    assert followed[0]["id"] == json.loads(reported.output)["id"]
    assert followed[0]["meaning"]["unit"] == "t-parser"
    assert followed[1]["id"] == json.loads(opened.output)["id"]
    assert follower.stop(signal.SIGTERM) == (0, "")


def test_events_follow_resumes_after_the_last_seq_its_reader_saw(page_dir, spawn):
    """`seq` is the cursor: a follower restarted with `--after` the last seq it
    printed starts at the next event, whether that was admitted while it was away
    or after it came back."""
    _tasks_version(page_dir, "active")
    publish(page_dir)
    seen = events_model.read_events(page_dir)[-1]["seq"]
    missed = comment(page_dir, "--text", "Written while nobody followed.")
    assert missed.exit_code == 0, missed.output

    follower = Follower(spawn, page_dir, "--after", str(seen))
    assert follower.next()["id"] == json.loads(missed.output)["id"]
    later = comment(page_dir, "--text", "Written after the follower came back.")
    assert later.exit_code == 0, later.output
    resumed = follower.next()
    assert resumed["id"] == json.loads(later.output)["id"]
    assert resumed["seq"] == seen + 2
    assert follower.stop(signal.SIGINT) == (0, "")


def test_events_follow_ends_when_its_log_is_replaced(page_dir, spawn):
    """A follower's position is an offset into the file it opened. A log renamed
    into its place is another file, whose same offset is the middle of a different
    history under the wrong seqs, so the follower ends with the error a removed
    log gets rather than stalling or printing from there."""
    _tasks_version(page_dir, "active")
    publish(page_dir)
    follower = Follower(spawn, page_dir)
    for _ in events_model.read_events(page_dir):
        follower.next()

    log = page_dir / "events.jsonl"
    replacement = page_dir / "events.jsonl.new"
    replacement.write_bytes(log.read_bytes() + log.read_bytes())
    os.replace(replacement, log)

    follower.process.wait(timeout=STATED_TIMEOUT)
    status, stderr = follower.stop(signal.SIGTERM)
    assert (status, json.loads(stderr)["error"]) == (1, f"{log} is gone")


def test_page_state_marks_a_users_suggestion(page_dir):
    """`suggestion: true` is the user proposing exact replacement words rather
    than describing a change, and the loop owes that a different answer — taken
    verbatim, or declined with a reason. The delivery says so, and so does the
    thread's reading for a session that missed it, after a rewrite too."""
    (page_dir / "index.html").write_text(PAGE)
    publish(page_dir)
    suggestion = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Ship dark behind the importer flag.",
            "anchor": {"section": "plan", "quote": "Ship dark"},
            "suggestion": True,
        },
    )

    [thread] = state_json(page_dir)["threads"]

    def read():
        history = CliRunner().invoke(
            cli_model.cli, ["page", "state", str(page_dir), thread["id"]]
        )
        assert history.exit_code == 0, history.output
        [message] = json.loads(history.output)["content"]
        return message

    assert read()["message"] == suggestion["id"]
    assert read()["suggestion"] is True
    append_carried_log_record(
        page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": suggestion["id"],
            "text": "Ship dark behind the flag.",
        },
    )
    assert read()["suggestion"] is True


def test_page_state_holds_a_thread_obligation_open_until_its_verb(page_dir):
    """A widget in thread markup presents an obligation like one on the page; `until` holds a
    `multiple` group open across picks, and only the named verb closes it."""
    (page_dir / "index.html").write_text(PAGE)
    publish(page_dir)
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Which mitigations?\n\n<lf-group id="gm-decision" label="Which mitigations?">\n<h2 id="gm-decision-h">Which mitigations?</h2>\n'
            '<lf-options id="gm" multiple>'
            '<lf-option id="m-cap" label="Cap retries"><strong>Cap retries</strong></lf-option>'
            '<lf-option id="m-alert" label="Alert"><strong>Alert</strong></lf-option>'
            "</lf-options></lf-group>",
        },
    )
    assert obligations_on_user(state_json(page_dir)) == [
        {
            "id": "widget:gm",
            "tag": "lf-options",
            "widget": "gm",
            "widget_tag": "lf-options",
            "thread": root["id"],
        },
    ]
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "gm",
            "action": "choose",
            "detail": {"value": ["m-cap"]},
            "answered": False,
        },
    )
    assert obligations_on_user(state_json(page_dir)) == [
        {
            "id": "widget:gm",
            "tag": "lf-options",
            "widget": "gm",
            "widget_tag": "lf-options",
            "thread": root["id"],
        },
    ]
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "gm",
            "action": "answer",
            "detail": {},
            "answered": True,
        },
    )
    assert obligations_on_user(state_json(page_dir)) == []


def test_tasks_roll_up_explicit_requests_without_asking_themselves(page_dir):
    tasks = """<lf-test-tasks id="work">
      <lf-test-task id="vendor" status="blocked"><strong>Vendor fix</strong></lf-test-task>
      <lf-test-task id="copy" status="review"><strong>Copy review</strong></lf-test-task>
      <lf-test-task id="future" status="active"><strong>Future review</strong>
        <lf-group id="future-decision" label="Review it now?">
          <h3 id="future-decision-h">Review it now?</h3>
          <lf-options id="future-review">
            <lf-option id="future-yes">Yes</lf-option><lf-option id="future-no">No</lf-option>
          </lf-options>
        </lf-group>
      </lf-test-task>
      <lf-test-task id="decision" status="blocked"><strong>User decision</strong>
        <lf-group id="decision-decision" label="Which way out?">
          <h3 id="decision-decision-h">Which way out?</h3>
          <lf-options id="decision-options">
            <lf-option id="decision-a">A</lf-option><lf-option id="decision-b">B</lf-option>
          </lf-options>
        </lf-group>
      </lf-test-task>
      <lf-test-task id="release" status="review"><strong>Release review</strong>
        <lf-test-task id="release-build" status="done"><strong>Build release</strong></lf-test-task>
      </lf-test-task>
    </lf-test-tasks>"""
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + tasks)
    )
    publish(page_dir)

    assert obligations_on_user(state_json(page_dir)) == [
        {
            "id": "widget:future-review",
            "tag": "lf-options",
            "widget": "future-review",
            "widget_tag": "lf-options",
            "thread": None,
        },
        {
            "id": "widget:decision-options",
            "tag": "lf-options",
            "widget": "decision-options",
            "widget_tag": "lf-options",
            "thread": None,
        },
    ]


def test_page_state_carries_a_report_until_a_version_answers_it(page_dir):
    """An unsettled report changes task status without creating user work, appears
    in the canonical report feed, and remains there as settled history when a note
    absorbs it."""
    tasks = (
        '<lf-test-tasks id="work"><lf-test-task id="t-parser" status="review">'
        "<strong>Parser</strong> Ready for eyes.</lf-test-task></lf-test-tasks>"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + tasks)
    )
    publish(page_dir)
    assert obligations_on_user(state_json(page_dir)) == []
    rep = append_command(
        page_dir,
        {
            "kind": "report",
            "author": "agent",
            "agent": "worker",
            "revision": 1,
            "widget": "t-parser",
            "action": "status",
            "detail": {"value": "done"},
        },
    )
    state = state_json(page_dir)
    assert obligations_on_user(state) == []
    assert state["reports"] == [
        {
            "id": rep["id"],
            "target": {"kind": "widget", "id": "t-parser"},
            "source": "report",
            "action": "status",
            "detail": {"value": "done"},
            "text": None,
            "ts": rep["ts"],
            "revision": 1,
            "seq": 2,
            "agent": "worker",
            "session": None,
            "disposition": "effective",
        }
    ]
    # The absorbing version writes the status and its note names the report.
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>", "<h2>Plan</h2>" + tasks.replace('"review"', '"done"')
        )
    )
    write_revision(
        page_dir,
        2,
        (page_dir / "index.html").read_bytes(),
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "note",
            "author": "agent",
            "version": 2,
            "revision": 2,
            "text": "absorbed",
            "settles": [rep["id"]],
        },
    )
    state = state_json(page_dir)
    assert state["reports"] == [
        {
            "id": rep["id"],
            "target": {"kind": "widget", "id": "t-parser"},
            "source": "report",
            "action": "status",
            "detail": {"value": "done"},
            "text": None,
            "ts": rep["ts"],
            "revision": 1,
            "seq": 2,
            "agent": "worker",
            "session": None,
            "disposition": "settled",
        }
    ]
    assert obligations_on_user(state) == []


def test_report_feed_orders_clock_ties_by_log_causality(page_dir, monkeypatch):
    """Reports are ordered by the log, so equal second-precision timestamps cannot
    reverse their known causal order."""
    task = (
        '<lf-test-tasks id="work"><lf-test-task id="t-parser" status="review">'
        "<strong>Parser</strong></lf-test-task></lf-test-tasks>"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + task)
    )
    publish(page_dir)
    tied = "2026-08-24T12:00:00-07:00"
    monkeypatch.setattr(events_model, "now_iso", lambda: tied)
    first = append_command(
        page_dir,
        {
            "kind": "report",
            "author": "agent",
            "revision": 1,
            "widget": "t-parser",
            "action": "status",
            "detail": {"value": "done"},
        },
    )
    second = append_command(
        page_dir,
        {
            "kind": "report",
            "author": "agent",
            "revision": 1,
            "widget": "t-parser",
            "action": "status",
            "detail": {"value": "done"},
        },
    )

    reports = state_json(page_dir)["reports"]
    assert [(report["source"], report["id"]) for report in reports] == [
        ("report", first["id"]),
        ("report", second["id"]),
    ]


def test_page_state_before_first_stamp(page_dir):
    """An unstamped draft is still the live reading and has no public version."""
    state = state_json(page_dir)
    assert state["versions"] == []
    assert state["active"]["revision"] == 1
    assert state["active"]["version"] is None
    assert state["active"]["label"] == "Draft"
    assert state["elements"] and obligations_on_user(state) == []
    assert state["title"] == "t"


def test_a_quoted_obligation_does_not_hide_a_real_request_in_the_same_goal(page_dir):
    markup = (
        '<lf-test-plan id="hub">'
        '<lf-test-task id="goal" status="blocked"><strong>Blocked goal</strong>'
        '<lf-sample id="sample"><lf-options id="example">'
        '<lf-option id="example-a" label="Example only"><strong>Example only</strong></lf-option>'
        "</lf-options></lf-sample>"
        '<lf-group id="real-decision" label="What next?"><h3 id="real-decision-h">What next?</h3>'
        '<lf-options id="real"><lf-option id="real-a">A</lf-option>'
        '<lf-option id="real-b">B</lf-option></lf-options></lf-group>'
        "</lf-test-task></lf-test-plan>"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("</section>", markup + "</section>")
    )
    publish(page_dir)
    assert obligations_on_user(state_json(page_dir)) == [
        {
            "id": "widget:real",
            "tag": "lf-options",
            "widget": "real",
            "widget_tag": "lf-options",
            "thread": None,
        },
    ]


def test_an_interactive_sample_records_a_pick_without_asking_for_it(page_dir):
    """A page's On Me holds only what the page asks. A decision in an interactive
    sample takes the reader's pick into the page's log, as a demonstration: it asks
    for nothing, and the pick wakes no agent."""
    markup = (
        '<lf-sample id="practice" interactive>'
        '<lf-group id="practice-ask" label="Which queue policy?"><h3 id="practice-ask-h">Which queue policy?</h3>'
        '<lf-options id="practice-policy">'
        '<lf-option id="practice-a">A</lf-option>'
        '<lf-option id="practice-b">B</lf-option></lf-options></lf-group>'
        "</lf-sample>"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("</section>", markup + "</section>")
    )
    publish(page_dir)
    assert state_json(page_dir)["obligations"] == []
    pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "practice-policy",
            "action": "choose",
            "detail": {"value": ["practice-a"]},
            "answered": True,
        },
    )
    assert not pick["attention"]
    assert state_json(page_dir)["obligations"] == []


def test_page_state_and_browser_share_a_conditional_edit_decision(page_dir):
    """A draft uses the ordinary `awaits` fold: its edit discharges the decision,
    and an honoring version can clear the authored condition without reviving it."""

    def command(status, required, body):
        flag = " required" if required else ""
        return (
            '<lf-test-plan id="hub">'
            f'<lf-test-task id="goal" status="{status}"><strong>Import</strong>'
            f'<lf-draft id="cargo"{flag}><pre>\n{body}\n</pre></lf-draft>'
            "</lf-test-task></lf-test-plan>"
        )

    version = page_dir / "index.html"
    version.write_text(
        PAGE.replace("</section>", command("active", True, "paste") + "</section>")
    )
    publish(page_dir)
    assert obligations_on_user(state_json(page_dir)) == [
        {
            "id": "widget:cargo",
            "tag": "lf-draft",
            "widget": "cargo",
            "widget_tag": "lf-draft",
            "thread": None,
        },
    ]

    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "cargo",
            "action": "edit",
            "detail": {"value": "ledger_id,amount\n7,42"},
            "answered": True,
        },
    )
    assert obligations_on_user(state_json(page_dir)) == []

    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            command("active", False, "ledger_id,amount\n7,42") + "</section>",
        )
    )
    publish(page_dir)
    assert obligations_on_user(state_json(page_dir)) == []


# The colour-vision maths the series palette is stepped against, written out here because
# nothing else in the payload needs it. Machado, Oliveira & Fernandes (2009) at severity
# 1.0 in linear sRGB, and OKLab for the distance — the pair the field uses, so the numbers
# below are the ones a reader of the literature would expect.
_CVD = {
    "protan": (
        (0.152286, 1.052583, -0.204868),
        (0.114503, 0.786281, 0.099216),
        (-0.003882, -0.048116, 1.051998),
    ),
    "deutan": (
        (0.367322, 0.860646, -0.227968),
        (0.280085, 0.672501, 0.047413),
        (-0.011820, 0.042940, 0.968881),
    ),
}


def _linear(hex_colour):
    raw = [int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in raw]


def _oklab(rgb):
    r, g, b = rgb
    lms_l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    return (
        0.2104542553 * lms_l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * lms_l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * lms_l + 0.7827717662 * m - 0.8086757660 * s,
    )


def _contrast(a, b):
    def luminance(colour):
        r, g, bl = _linear(colour)
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl

    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _apart(a, b, vision=None):
    def seen(colour):
        rgb = _linear(colour)
        if vision is None:
            return _oklab(rgb)
        return _oklab(
            [sum(w * c for w, c in zip(row, rgb, strict=True)) for row in _CVD[vision]]
        )

    return math.dist(seen(a), seen(b)) * 100


def _palette(theme, look, half):
    """The series steps and the paper they sit on, which the reading look states:
    `half` 0 or 1 of each `light-dark()`."""
    pair = r"light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)"
    steps = {
        number: colours[half]
        for number, *colours in re.findall(rf"--lf-series-(\d+):\s*{pair}", theme)
    }
    match = re.search(rf"--lf-paper:\s*{pair}", look)
    assert match is not None
    paper = match[half + 1]
    assert steps, "no series tokens in the theme"
    return [steps[str(n)] for n in range(1, len(steps) + 1)], paper


def test_the_series_palette_clears_the_floors_it_claims_to():
    """The theme's comment beside these tokens tells the next editor to check them rather
    than look at them, and this test checks the series steps, as UNREAD_SYNTAX in the
    render gate checks the syntax roles. A line chosen by eye can put two steps, such as
    a blue and a plum, close enough under simulated deuteranopia to be one colour to a
    user who has no way to tell us.

    Every pair rather than the neighbours, because a stacked bar puts any two of them
    edge to edge, and both palettes, because the dark steps are stepped against a
    brown-black rather than lightened from the light ones. The registry's $series.steps
    is counted against the tokens in the same breath: it is how many series an author is
    told a chart can colour apart, and a palette one step longer than the number it
    publishes would hold a colour nobody is told to use."""
    theme = (schema_model.ASSETS / "styles/tokens.css").read_text()
    look = (schema_model.BUNDLED_PACKAGES / "reading/theme.css").read_text()
    declared = json.loads((schema_model.ASSETS / "registry.json").read_text())[
        "$series"
    ]["steps"]

    for scheme, half in (("light", 0), ("dark", 1)):
        steps, paper = _palette(theme, look, half)
        assert len(steps) == declared, (
            f"{scheme} paints {len(steps)} series and $series.steps says {declared}"
        )
        faint = [c for c in steps if _contrast(c, paper) < 3.0]
        assert not faint, f"{scheme}: {faint} under 3:1 against {paper}"
        pairs = [(a, b) for i, a in enumerate(steps) for b in steps[i + 1 :]]
        blind = min(
            (min(_apart(a, b, "protan"), _apart(a, b, "deutan")), a, b)
            for a, b in pairs
        )
        assert blind[0] >= 8.0, (
            f"{scheme}: {blind[1]} and {blind[2]} are {blind[0]:.1f} apart to a dichromat"
        )
        seen = min((_apart(a, b), a, b) for a, b in pairs)
        assert seen[0] >= 15.0, (
            f"{scheme}: {seen[1]} and {seen[2]} are {seen[0]:.1f} apart"
        )


def test_page_inspection_places_cards_among_identified_siblings(page_dir):
    """A layer can add idless column content without changing card indexes."""

    def declare(registry):
        registry["lf-label"] = {
            "description": "An inline label.",
            "attributes": {"properties": {}},
            "content": "markup",
            "owners": ["lf-column"],
        }

    declare_on_page(page_dir, declare)
    board = (
        '<lf-board id="reading-board">'
        '<lf-column id="reading-todo" label="To do">'
        '<lf-card id="reading-a">A</lf-card></lf-column>'
        '<lf-column id="reading-done" label="Done">'
        "<lf-label>Already reviewed</lf-label>"
        '<lf-card id="reading-b">B</lf-card></lf-column></lf-board>'
    )
    (page_dir / "index.html").write_text(before_choice(PAGE, board))
    initial = state_json(page_dir)
    assert initial["source"]["live"], initial["source"]["error"]
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": initial["active"]["revision"],
            "widget": "reading-board",
            "action": "move",
            "detail": {"unit": "reading-a", "value": "reading-done", "rank": "0i"},
        },
    )
    assert folded(page_dir, "reading-board")["reading-done"] == [
        "reading-a",
        "reading-b",
    ]


@pytest.mark.parametrize(
    ("files", "refusal"),
    [
        ([], "should be non-empty"),
        (
            [{"path": path} for path in ["a,b", "a", "b", "a,b", "a", "b"]],
            'record keys must be unique; repeated ["a", "a,b", "b"]',
        ),
    ],
)
def test_data_set_refuses_a_diff_manifest_the_widget_cannot_list(
    page_dir, files, refusal
):
    """A manifest needs a nonempty list of unique file keys, and a refusal names each
    repeated key once, whatever characters it holds."""
    (page_dir / "index.html").write_text(
        before_choice(
            PAGE,
            '<lf-diff id="reading-diff" source="reading-patch"></lf-diff>',
        )
    )
    patch = "--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-before\n+after\n"
    written = CliRunner().invoke(
        cli_model.cli,
        ["data", "set", str(page_dir), "reading-patch"],
        input=json.dumps({"files": [{**file, "patch": patch} for file in files]}),
    )
    assert written.exit_code == 1
    assert refusal in json.loads(written.output)["error"]


def test_a_state_read_walks_an_unchanged_revision_once(page_dir, monkeypatch):
    """A revision is immutable, so what its words say is read once while its page
    is held.

    Every state read folds the log against the active revision's words, and
    walking a large page for them was most of what a read cost. The first read
    after the revision is taken up is the control: it walks, so a counter that
    never saw a walk cannot pass the second assertion on its own."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    walks = []
    native = passages_model.page_passages

    def counted(*args, **kwargs):
        walks.append(args)
        return native(*args, **kwargs)

    monkeypatch.setattr(passages_model, "page_passages", counted)
    monkeypatch.setattr(reading_model, "page_passages", counted)
    with fresh_process():
        read_served_page(read_page(page_dir, events_model.read_events(page_dir)))
        assert walks
        walks.clear()
        read_served_page(read_page(page_dir, events_model.read_events(page_dir)))
    assert walks == []


def test_page_state_skips_historical_revision_reads_for_history(page_dir, monkeypatch):
    """`leaf page state` drops `browser.history`, so cold reads do not parse
    superseded revisions solely to word past actions for `browser.history`."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">')
    )
    first = revisioning_model.activate_source(page_dir)
    assert first.error is None and first.revision == 1
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "widget": "plan-choice",
            "action": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
            "revision": 1,
        },
    )
    # Revision 2 removes the widget, so the old action is no longer in force on
    # the active document — only `browser.history` would need revision 1's words.
    (page_dir / "index.html").write_text(
        leaf_page("Updated", "<h1>Done</h1><p>Retired.</p>")
    )
    second = revisioning_model.activate_source(page_dir)
    assert second.error is None and second.revision == 2

    read_revs: list[int] = []
    real_read_revision = artifact_model.read_revision

    def tracking(directory, revision):
        read_revs.append(revision)
        return real_read_revision(directory, revision)

    monkeypatch.setattr(artifact_model, "read_revision", tracking)
    monkeypatch.setattr("leaf.serving.served_state.context.read_revision", tracking)
    monkeypatch.setattr(agent_state_model, "read_revision", tracking)

    events = events_model.read_events(page_dir)
    with fresh_process():
        state = agent_state_model.page_state(page_dir, events, include_settled=False)
        assert state["active"]["revision"] == 2
        assert 1 not in read_revs

    read_revs.clear()
    with fresh_process():
        served = read_served_page(
            read_page(page_dir, events), include_history=True
        ).state
        assert any(row["kind"] == "action" for row in served["browser"]["history"])
        assert 1 in read_revs


def test_a_crlf_source_rechecked_unchanged_is_the_active_revision(page_dir):
    """A revision's document carries the exact bytes it captured, line endings
    included, so a CRLF source checked again unchanged is the active revision and
    no transition is judged for it."""
    (page_dir / "index.html").write_bytes(PAGE.replace("\n", "\r\n").encode())
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    events = events_model.read_events(page_dir)
    with fresh_process():
        checked = check_source(page_dir, events)
        data = (page_dir / "index.html").read_bytes()
        assert b"\r\n" in data
        assert activated.revision is not None
        reading = artifact_model.read_revision(page_dir, activated.revision)
        assert reading.document.data == data
        assert predecessor_reading(page_dir, data, events, checked.artifact).unchanged


def test_an_activated_revision_adopts_the_reading_its_check_took(page_dir, monkeypatch):
    """The revision activation writes is the candidate the check just read, so it
    holds that reading — the captured bytes, CRLF included, and the words the
    transition check walked — rather than parsing and walking the file it wrote."""
    source = PAGE.replace("</main>", "<p>A next version.</p></main>")
    (page_dir / "index.html").write_bytes(source.replace("\n", "\r\n").encode())
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.created, activated.error

    def no_parse(_source):
        raise AssertionError("the activated revision was parsed again")

    walks = []
    native = passages_model.page_passages

    def counted(*args, **kwargs):
        walks.append(args)
        return native(*args, **kwargs)

    monkeypatch.setattr(artifact_model, "SourceDocument", no_parse)
    monkeypatch.setattr(passages_model, "page_passages", counted)
    monkeypatch.setattr(reading_model, "page_passages", counted)
    assert activated.revision is not None
    reading = artifact_model.read_revision(page_dir, activated.revision)
    marker = files_model.revision_path(page_dir, activated.revision)
    assert reading.document.data == marker.read_bytes()
    assert b"\r\n" in reading.document.data
    assert reading.spoken
    assert len(walks) == 1
    assert reading.spoken
    assert len(walks) == 1


def test_held_revision_readings_stay_within_their_source_budget(page_dir, monkeypatch):
    """A reading is charged its source size once it parses its document, and the
    least recently read go first, so resident parses stay bounded however long a
    history grows; the reading just parsed is always kept."""
    for edit in range(4):
        (page_dir / "index.html").write_text(
            PAGE.replace("</main>", f"<p>edit {edit}</p></main>")
        )
        assert revisioning_model.activate_source(page_dir).error is None
    revisions = files_model.list_revisions(page_dir)
    size = files_model.revision_path(page_dir, revisions[-1]).stat().st_size
    monkeypatch.setattr(artifact_model._Readings, "BUDGET", 2 * size + size // 2)
    with fresh_process():
        readings = [artifact_model.read_revision(page_dir, r) for r in revisions]
        kept = page_memory_model.memo(page_dir, artifact_model._Readings)
        assert kept.size == 0
        for reading in readings:
            assert reading.document
        assert [held[1] for held in kept.held.values()] == readings[-2:]
        assert kept.size <= kept.BUDGET
        # Reading an evicted revision again takes a fresh reading, and one still
        # held answers with the same object.
        assert artifact_model.read_revision(page_dir, revisions[-1]) is readings[-1]
        assert artifact_model.read_revision(page_dir, revisions[0]) is not readings[0]


def test_a_cold_source_check_reads_no_revision_history(page_dir, monkeypatch):
    """Every new process checks the source before it reads state, and reading
    each earlier revision for data bindings was most of what that check cost on a
    long page. A conflicting binding lies within one document, and every revision
    and logged fragment was refused for one as it entered, so the check reads the
    candidate's bindings alone."""
    for edit in range(4):
        (page_dir / "index.html").write_text(
            PAGE.replace("</main>", f"<p>edit {edit}</p></main>")
        )
        assert revisioning_model.activate_source(page_dir).error is None
    revision_2 = files_model.latest_revision(page_dir)
    assert revision_2 is not None
    active = files_model.revision_path(page_dir, revision_2)
    parsed = []
    native = artifact_model.SourceDocument
    monkeypatch.setattr(
        artifact_model,
        "SourceDocument",
        lambda source: parsed.append(source) or native(source),
    )
    with fresh_process():
        activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and not activated.created, activated
    assert parsed == [active.read_text()]


def withdrawn_after_three_versions(page_dir) -> Path:
    """A page whose first version asks and whose three later ones settle the
    question, so its obligation is known only from the version that asked; the live
    revision's file."""
    source = PAGE.replace(PAGE_GROUP, ASKING)
    for edit in range(4):
        (page_dir / "index.html").write_text(
            (source if edit == 0 else source.replace(ASKING, SETTLED)).replace(
                "</main>", f"<p>edit {edit}</p></main>"
            )
        )
        activated = revisioning_model.activate_source(page_dir)
        assert activated.error is None, activated.error
    revision = files_model.latest_revision(page_dir)
    assert revision is not None
    return files_model.revision_path(page_dir, revision)


def test_a_stamp_that_publishes_a_version_records_what_it_replaced(page_dir):
    """A stamp that publishes the saved source names the new revision on its note,
    which records what the version it replaces held (`replaced_versions`), as an
    activation does. Here the question the first version asked, which the stamped
    version settles without restating, so the obligation stands withdrawn."""
    source = PAGE.replace(PAGE_GROUP, ASKING)
    (page_dir / "index.html").write_text(source)
    assert revisioning_model.activate_source(page_dir).error is None
    (page_dir / "index.html").write_text(source.replace(ASKING, SETTLED))
    publish(page_dir)
    [note] = [
        event for event in events_model.read_events(page_dir) if event["kind"] == "note"
    ]
    assert (note["revision"], note["replaced"]["asked"]) == (2, ["choice"])
    state = agent_state_model.cmd_page_state(page_dir, include_settled=True)
    assert [(item["state"], item["outcome"]) for item in state["obligations"]] == [
        ("done", "dropped")
    ]


def test_a_cold_work_reading_parses_the_live_version_alone(page_dir, monkeypatch):
    """What earlier versions asked comes from the log (`replaced_versions`), so a new
    process reads the page's obligations from the live version alone, however many
    versions came before. The withdrawn obligation is the control: only the first
    version asked."""
    from leaf.agents.presence import read_work

    active = withdrawn_after_three_versions(page_dir)
    parsed = []
    native = artifact_model.SourceDocument
    monkeypatch.setattr(
        artifact_model,
        "SourceDocument",
        lambda source: parsed.append(source) or native(source),
    )
    with fresh_process():
        work = read_work(page_dir, events_model.read_events(page_dir))
    assert [
        (item["state"], item["outcome"]) for item in work.durable.all_obligations["all"]
    ] == [("done", "dropped")]
    assert parsed == [active.read_text()]


def test_a_cold_page_state_reads_only_the_element_index_of_history(
    page_dir, monkeypatch
):
    """A new process scans every revision for the data bindings it declared, and
    building each one's authoring indexes, which that scan never reads, was most of
    what a command on a long page cost. A document builds its element index as it is
    read and the rest on first use, so here only the active revision is read
    whole."""
    active = withdrawn_after_three_versions(page_dir)
    authored = []
    native = structure_model.Authoring
    monkeypatch.setattr(
        structure_model,
        "Authoring",
        lambda document: authored.append(document.html) or native(document),
    )
    with fresh_process():
        state = agent_state_model.cmd_page_state(page_dir, include_settled=True)
    assert [(item["state"], item["outcome"]) for item in state["obligations"]] == [
        ("done", "dropped")
    ]
    assert set(authored) == {active.read_text()}


def test_data_bindings_read_replaced_versions_from_the_log(page_dir, monkeypatch):
    """A source only a replaced version bound keeps the contract that version bound
    it under, which the log records of it (`replaced_versions.replaced_bindings`).
    The live version owns the bindings it declares, nested samples in id spaces of
    their own, and a reading of them parses the live version alone."""
    declare_data_input(page_dir, "project-feed", {"type": "array"}, contract="rows")
    source = page_dir / "index.html"
    source.write_text(
        source.read_text().replace(
            '<lf-test-data id="test-data" source="project-feed"></lf-test-data>',
            '<lf-sample id="outer" window><template id="outer-page" data-sample>'
            '<lf-sample id="inner" window><template id="inner-page" data-sample>'
            '<lf-test-data id="test-data" source="fresh-feed"></lf-test-data>'
            "</template></lf-sample></template></lf-sample>",
        )
    )
    assert revisioning_model.activate_source(page_dir).error is None
    events = events_model.read_events(page_dir)
    assert [
        event["replaced"]["bindings"] for event in events if "replaced" in event
    ] == [{"project-feed": "rows"}]
    registry = read_page_registry(page_dir).registry
    parsed = []
    native = artifact_model.SourceDocument

    def counted(data):
        parsed.append(data)
        return native(data)

    monkeypatch.setattr(artifact_model, "SourceDocument", counted)
    with fresh_process():
        inventory = page_data_model.page_data_binding_inventory(
            page_dir, registry, events
        )
    assert inventory == {
        "fresh-feed": {
            "contract": "rows",
            "consumers": [
                {
                    "widget": "test-data",
                    "input": "data",
                    "document": "revision r2 sample 'outer-page' sample 'inner-page'",
                }
            ],
        },
        "project-feed": {"contract": "rows", "consumers": []},
    }
    assert len(parsed) == 1


def test_a_process_keeps_the_pages_it_read_most_recently(page_dir):
    """A process keeps what it read of the last few pages it read, so one that reads
    many, such as the website or a test worker, holds a bounded amount however many
    it has read. A page read again while kept answers with the same reading; one
    dropped is read afresh and its old reading is freed. A memory something still
    holds, as a sample holds its own, outlives being pushed out."""
    revision = revisioning_model.activate_source(page_dir).revision
    held_page = page_dir.parent / "held"
    shutil.copytree(page_dir, held_page)
    with fresh_process():
        assert revision is not None
        held = artifact_model.read_revision(page_dir, revision)
        assert artifact_model.read_revision(page_dir, revision) is held
        kept = weakref.ref(held)
        del held
        holder = page_memory_model.memory_of(held_page)
        sample_reading = artifact_model.read_revision(held_page, revision)
        for n in range(page_memory_model.PageMemories.LIMIT):
            other = page_dir.parent / f"other-{n}"
            shutil.copytree(page_dir, other)
            assert revision is not None
            artifact_model.read_revision(other, revision)
        gc.collect()
        assert kept() is None
        assert artifact_model.read_revision(page_dir, revision).document.authoring.title
        assert artifact_model.read_revision(held_page, revision) is sample_reading
        assert page_memory_model.memory_of(held_page) is holder


def test_a_reading_under_outcomes_is_the_walk_under_them():
    """`decided_passages` answers for `page_passages` with the same outcomes.

    Outcomes naming no element the document carries cannot move any field of the
    walk, so the authored reading answers for them; an outcome on an element it
    does carry retires that element's losing slot, or empties a widget it leaves
    showing nothing, exactly as the walk given it does."""
    registry = {
        "lf-old": {
            "retired-when": "accepted",
        },
        "lf-new": {
            "retired-when": "rejected",
        },
    }
    document = structure_model.SourceDocument(
        '<main><lf-suggestion id="edit"><lf-old><p>Old words.</p></lf-old>'
        "<lf-new><p>New words.</p></lf-new></lf-suggestion>"
        '<lf-suggestion id="cut"><lf-old><p>Cut words.</p></lf-old></lf-suggestion>'
        '<p id="after">After.</p></main>'
    )
    reading = reading_model.SourceReading(document, registry)

    elsewhere = {"not-here": "accepted"}
    assert reading.decided_passages(elsewhere) is reading.passages
    assert reading.passages == passages_model.page_passages(
        document, registry, elsewhere
    )

    decided = {"edit": "accepted", "cut": "accepted", "not-here": "rejected"}
    retired = reading.decided_passages(decided)
    assert retired == passages_model.page_passages(document, registry, decided)
    assert retired.text == "New words. After."
    assert retired.gone == {"cut": "accepted"}


def test_a_unified_diff_capture_refuses_a_line_range(tmp_path):
    """A patch is captured whole: a `lines` range beside `"format": "unified-diff"`
    is refused rather than silently dropped, and the same range on text applies."""
    source = tmp_path / "change.patch"
    source.write_text("one\ntwo\nthree\n")
    with pytest.raises(ValueError, match="takes the whole patch"):
        captured_value(source, {"format": "unified-diff", "lines": "1:2"})
    assert captured_value(source, {"lines": "2:3"}) == "two\nthree\n"


@pytest.mark.parametrize(
    "case",
    json.loads((Path(__file__).parents[1] / "markdown_body_cases.json").read_text()),
)
def test_markdown_body_file_words_match_the_shared_browser_dialect(case):
    from html import escape

    import turbohtml

    document = structure_model.SourceDocument(
        f'<main><lf-draft id="note"><pre>{escape(case["source"])}</pre></lf-draft></main>'
    )
    registry: dict[str, dict] = {
        "lf-draft": {
            "content": "markdown",
            "verbatim": True,
        }
    }
    assert passages_model.page_passages(document, registry).text == case["words"]
    markup = passages_model.markdown_markup(case["source"])
    blocks = turbohtml.parse_fragment(markup, context="div", positions=False).children
    assert [
        block.tag for block in blocks if isinstance(block, turbohtml.Element)
    ] == case["blocks"]
    rendered = turbohtml.parse(markup)
    assert [
        {"text": link.text, "href": link.attrs["href"]} for link in rendered.select("a")
    ] == case["links"]
    # The lines each block stands below what it follows, and after the last one, as
    # the browser counts them, so the first paint stands a draft where its module will.
    if "gaps" in case:
        assert (
            " ".join(
                f"{block.tag}:{block.attrs['data-lf-gap']}"
                + (
                    f"/{block.attrs['data-lf-trail']}"
                    if "data-lf-trail" in block.attrs
                    else ""
                )
                for block in rendered.select("[data-lf-gap]")
            )
            == case["gaps"]
        )


def test_markdown_bodied_element_without_a_pre_reads_as_written():
    """Once a layer change gives a tag a Markdown body, markup admitted before it,
    such as a logged message, can hold that tag without a `<pre>`. Its words read as
    written, as the browser's Markdown paint leaves it (page-markdown.ts), so the
    page's state stays readable."""
    document = structure_model.SourceDocument(
        '<main><p>Before.</p><lf-memo id="memo">Loose <em>words</em>.</lf-memo>'
        "<p>After.</p></main>"
    )
    registry = {"lf-memo": {"content": "markdown", "verbatim": True}}
    assert passages_model.page_passages(document, registry).text == (
        "Before. Loose words. After."
    )


@pytest.mark.parametrize(
    "case",
    json.loads((Path(__file__).parents[1] / "message_html_cases.json").read_text()),
)
def test_message_html_lands_where_the_browser_draws_it(case):
    """An agent's message holding HTML is checked as Python renders it and drawn as
    the browser does, so both place each HTML block and tag in the same element and
    show the same words (body-text.test.mjs reads the same cases), and only a message
    whose HTML changes what it draws holds HTML."""
    import turbohtml

    # A <br> parts the words around it, as Leaf reads them (lib/markdown.js,
    # `renderedWords`), whatever formatting text each parser writes after it.
    def words(node):
        if isinstance(node, turbohtml.Text):
            return node.data
        if getattr(node, "tag", None) == "br":
            return "\n"
        return "".join(map(words, getattr(node, "children", ())))

    def elements(node):
        for child in node.children:
            if isinstance(child, turbohtml.Element):
                classes = child.attrs.get("class") or []
                classes = classes.split() if isinstance(classes, str) else classes
                yield child.tag + (
                    f"#{child.attrs['id']}"
                    if child.attrs.get("id")
                    else f".{classes[0]}"
                    if classes
                    else ""
                )
                yield from elements(child)

    rendered = turbohtml.parse_fragment(
        passages_model.message_markup(case["source"]), context="div", positions=False
    )
    assert list(elements(rendered)) == case["elements"]
    assert " ".join(words(rendered).split()) == case["words"]
    assert bool(passages_model.drawn_markup(case["source"])) is case["html"]


@pytest.mark.parametrize("source", ["    code", "A ", "A\n", "A  \nB", "\nA"])
def test_exact_markdown_body_retains_saved_whitespace_across_revision(page_dir, source):
    """Pre indentation and edge whitespace are content, including code and hard breaks."""

    def write(words):
        # HTML pre removes one opening newline, so encode an intended first newline twice.
        encoded = ("\n" + words) if words.startswith("\n") else words
        (page_dir / "index.html").write_text(
            PAGE.replace(
                "<h2>Plan</h2>",
                f'<h2>Plan</h2><lf-draft id="exact"><pre>{encoded}</pre></lf-draft>',
            )
        )

    write("Original.")
    publish(page_dir)
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "exact",
            "action": "edit",
            "detail": {"value": source},
            "answered": bool(source),
        },
    )
    write(source)
    errors = check_source(page_dir, events_model.read_events(page_dir)).errors
    assert errors == []
    assert stamp(page_dir, "take in exact Markdown source").exit_code == 0
    [edit] = [
        item for item in state_json(page_dir)["state"] if item["action"] == "edit"
    ]
    assert edit["detail"] == {"value": source}


def test_revisions_change_decision_words_labels_and_defaults_without_retracting(
    page_dir,
):
    """Edits remain free while the original user action keeps its recorded meaning."""
    live = OPTIONS.format(a="", b="", shim="Fastest to ship.", stage="Two.")
    source = page_dir / "index.html"
    source.write_text(PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + live))
    publish(page_dir)
    picked = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "answered": True,
        },
    )
    edited = live.replace(
        "Fastest to ship.",
        'A revised recommendation. <small class="lf-tag">Recommended</small>',
    ).replace('id="o-stage"', 'id="o-stage" selected')
    source.write_text(PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + edited))
    assert stamp(page_dir, "revise recommendation").exit_code == 0
    [current] = [
        item for item in state_json(page_dir)["state"] if item["action"] == "choose"
    ]
    assert current["detail"] == {"value": ["o-shim"]}
    source.write_text(PAGE)
    assert stamp(page_dir, "retire answered obligation").exit_code == 0
    assert picked in events_model.read_events(page_dir)
    assert not any(
        event.get("restated") for event in events_model.read_events(page_dir)
    )


def test_a_decision_stands_when_an_earlier_leaf_recorded_its_operation(page_dir):
    """An action admitted by an earlier Leaf stays in force, and keeps its obligation
    answered, under a Leaf that records the same operation's definition with other
    fields. An earlier Leaf's definition carries `update` where this one names the
    verb flag `text`; matching every recorded field would drop each decision on a
    page that Leaf version served."""
    source = page_dir / "index.html"
    source.write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>" + OPTIONS.format(a="", b="", shim="Fast.", stage="Two."),
        )
    )
    publish(page_dir)
    picked = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "choose",
            "detail": {"value": ["o-shim"]},
            "answered": True,
        },
    )
    log = page_dir / "events.jsonl"
    earlier = []
    for line in log.read_text().splitlines():
        event: dict = json.loads(line)
        if event["id"] == picked["id"]:
            recorded = event["meaning"]["state"]
            recorded["update"] = False
        earlier.append(json.dumps(event))
    log.write_text("\n".join(earlier) + "\n")

    reading = state_json(page_dir, "--all")
    [current] = [item for item in reading["state"] if item["action"] == "choose"]
    assert current["detail"] == {"value": ["o-shim"]}
    [item] = [
        item for item in reading["obligations"] if item["source"]["kind"] == "widget"
    ]
    assert (item["state"], item["outcome"], item["end"]) == ("done", "done", None)
    assert item["answer"]["event"]["id"] == picked["id"]


def test_revisions_change_edited_drafts_without_retracting_the_user_edit(page_dir):
    v2 = _decided(page_dir, "Ship the flag dark, then backfill.")
    v2("A new authored draft.")
    assert stamp(page_dir, "revise draft").exit_code == 0
    [edit] = [
        item for item in state_json(page_dir)["state"] if item["action"] == "edit"
    ]
    assert edit["detail"] == {"value": "Cut the flag; backfill first."}
    v2("Another authored draft.", attrs=" restated")
    assert stamp(page_dir, "explicitly retract edit").exit_code == 0
    assert not [
        item for item in state_json(page_dir)["state"] if item["action"] == "edit"
    ]


def test_revisions_can_move_rewrite_or_remove_authored_generated_children(page_dir):
    added = "g1-option-user-route"
    live = OPTIONS.format(a="", b="", shim="Fastest to ship.", stage="Two.")
    source = page_dir / "index.html"
    source.write_text(PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + live))
    publish(page_dir)
    event: dict = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "g1",
            "action": "add",
            "detail": {"option": added, "text": "My route."},
            "answered": False,
        },
    )
    for authored in (
        live.replace(
            "</lf-options>",
            f'<lf-option id="{added}">Revised route.</lf-option></lf-options>',
        ),
        live + f'<p id="{added}">Relocated explanation.</p>',
        live,
    ):
        source.write_text(PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + authored))
        checked = check_source(page_dir, events_model.read_events(page_dir))
        assert checked.errors == []
        assert stamp(page_dir, "revise generated child").exit_code == 0
        assert event in events_model.read_events(page_dir)


def test_transition_attributes_do_not_require_earned_or_first_version_retractions(
    page_dir,
):
    source = page_dir / "index.html"
    source.write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-draft id="d1" restated><pre>Words.</pre></lf-draft>',
        )
    )
    for _ in range(2):
        checked = check_source(page_dir, events_model.read_events(page_dir))
        assert checked.errors == []
        assert stamp(page_dir, "explicit declaration").exit_code == 0
        source.write_text(source.read_text().replace("Words.", "New words."))
    _tasks_version(page_dir, "active", " overruled")
    checked = check_source(page_dir, events_model.read_events(page_dir))
    assert checked.errors == []


def test_revisions_drop_anchored_sections_and_relocate_lost_visual_parts(page_dir):
    source = page_dir / "index.html"
    source.write_text(FLOW_PAGE)
    publish(page_dir)
    root = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "flow", "visual": "node:A"},
            "text": "Explain this node.",
        },
    )
    # The drawing becomes one with no parts to name, under the same id.
    source.write_text(
        FLOW_PAGE.replace(
            '<lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>',
            '<figure id="flow"><figcaption>A, then B</figcaption></figure>',
        )
    )
    assert stamp(page_dir, "revise drawing").exit_code == 0
    [thread] = state_json(page_dir)["threads"]
    assert thread["anchor"] == {"section": "flow"}
    source.write_text(FLOW_PAGE.replace('id="flow"', 'id="new-flow"'))
    assert stamp(page_dir, "replace drawing").exit_code == 0
    [thread] = state_json(page_dir)["threads"]
    assert thread["anchor"] is None
    assert root in events_model.read_events(page_dir)


@pytest.mark.parametrize(
    "patch_text",
    [
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-old
+GIT binary patch
""",
        """diff --git a/old.py b/new.py
similarity index 100%
rename from old.py
rename to new.py
--- a/old.py
+++ b/new.py
-before
+after
""",
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-before
+after
+lost
""",
        """diff --git a/app.py b/app.py
@@ -1 +1 @@
--- bogus-old
+++ bogus-new
""",
        """diff --git a/app.py b/app.py
--- a/other.py
+++ b/other.py
@@ -1 +1 @@
-before
+after
""",
        """diff --git a/new.py b/new.py
new file mode 100644
--- /dev/null
+++ b/new.py
@@ -0,0 +3 @@
+partial
""",
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-before
+after
diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-before
+after
""",
    ],
)
def test_the_diff_script_preserves_evidence_for_the_widget_to_judge(patch_text):
    manifest = patch_manifest(patch_text)
    assert "".join(file["patch"] for file in manifest["files"]) == patch_text


def test_native_git_file_operations_survive_capture_without_invented_hunks(
    page_dir, tmp_path
):
    """Git owns operation evidence, including copies it can detect from unchanged files."""
    repository = tmp_path / "native"
    repository.mkdir()

    def git(*arguments):
        return subprocess.run(
            ["git", "-C", str(repository), *arguments],
            check=True,
            capture_output=True,
            text=True,
        ).stdout

    git("init", "-q")
    original = {
        "mode.sh": b"echo ready\n",
        "binary.dat": b"old\0blob\n",
        "deleted-empty": b"",
        "copy-source.txt": "".join(f"line {index}\n" for index in range(30)).encode(),
        "old name.txt": b"same text\n",
        "old-mode.txt": b"same mode\n",
        "changed-type": b"before\n",
        "same-type-content": b"target",
        "binary-type": b"old\0binary\n",
    }
    for name, content in original.items():
        (repository / name).write_bytes(content)
    (repository / "removed-link").symlink_to("old-target")
    git("add", ".")
    git(
        "-c",
        "user.name=Leaf test",
        "-c",
        "user.email=leaf@example.invalid",
        "commit",
        "-qm",
        "Original",
    )
    for name, target in [
        ("changed-type", "new-target"),
        ("same-type-content", "target"),
        ("binary-type", "binary-target"),
    ]:
        (repository / name).unlink()
        (repository / name).symlink_to(target)
    (repository / "removed-link").unlink()
    (repository / "removed-link").write_text("after\n")
    (repository / "mode.sh").chmod(0o755)
    (repository / "binary.dat").write_bytes(b"new\0blob\n")
    (repository / "deleted-empty").unlink()
    (repository / "added-empty").write_text("")
    (repository / "copy-pure.txt").write_bytes(original["copy-source.txt"])
    (repository / "copy-edited.txt").write_bytes(
        original["copy-source.txt"] + b"extra line\n"
    )
    (repository / "old name.txt").rename(repository / "new name.txt")
    (repository / "old-mode.txt").rename(repository / "new-mode.txt")
    (repository / "new-mode.txt").chmod(0o755)
    git("add", ".")
    patch = git("diff", "--cached", "-M", "-C", "--find-copies-harder")
    manifest = patch_manifest(patch)
    files = {file["path"]: file for file in manifest["files"]}
    assert set(files) == {
        "mode.sh",
        "binary.dat",
        "copy-pure.txt",
        "copy-edited.txt",
        "new name.txt",
        "new-mode.txt",
        "changed-type",
        "same-type-content",
        "binary-type",
        "removed-link",
        "added-empty",
    }
    assert all(set(file) == {"path", "patch"} for file in files.values())
    assert "".join(file["patch"] for file in files.values()) == patch
    for path in ("changed-type", "same-type-content", "binary-type", "removed-link"):
        assert files[path]["patch"].count("diff --git ") == 2
    opaque = patch_manifest(git("diff", "--cached", "--binary", "--", "binary-type"))[
        "files"
    ][0]
    assert "GIT binary patch" in opaque["patch"] and "literal " not in opaque["patch"]
    assert opaque["patch"].count("diff --git ") == 2
    binary = patch_manifest(git("diff", "--cached", "--binary", "--", "binary.dat"))
    assert binary["files"][0]["path"] == "binary.dat"
    assert "literal " not in binary["files"][0]["patch"]
    assert "GIT binary patch" in binary["files"][0]["patch"]
    empty = patch_manifest(
        git("diff", "--cached", "--no-renames", "--", "added-empty", "deleted-empty")
    )
    assert [file["path"] for file in empty["files"]] == ["added-empty", "deleted-empty"]
    declare_data_input(
        page_dir, "native-patch", {"type": "object"}, contract="unified-diff"
    )
    for value in (manifest, empty, binary):
        page_data_model.cmd_data_set(page_dir, "native-patch", value)
        assert read_page_data(page_dir)["sources"]["native-patch"]["value"] == value


def test_patch_manifest_attaches_before_only_for_small_utf8_textual_changes(
    page_dir, tmp_path
):
    """When run in the repository that produced a patch, `patch_manifest.py` attaches
    each modified, renamed-with-edits, or copied-with-edits textual file's preimage as
    `before`, and omits it for one-sided, metadata-only, binary, replacement, non-UTF-8,
    and oversized blobs, or when run outside the repo."""
    repository = tmp_path / "repo"
    repository.mkdir()

    def git(*args: str) -> str:
        return subprocess.run(
            ["git", "-C", str(repository), *args],
            check=True,
            text=True,
            capture_output=True,
        ).stdout

    git("init")
    git("config", "user.email", "test@example.com")
    git("config", "user.name", "Test")
    mod_before = "".join(f"line {n}\n" for n in range(1, 20))
    ren_before = "rename alpha\nrename beta\nrename gamma\n"
    copy_before = "copy one\ncopy two\ncopy three\ncopy four\n"
    large_before = "x" * (256 * 1024 + 16) + "\n"
    (repository / "mod.py").write_text(mod_before)
    (repository / "old.py").write_text(ren_before)
    (repository / "src.txt").write_text(copy_before)
    (repository / "deleted.py").write_text("gone\n")
    (repository / "mode.sh").write_text("#!/bin/sh\necho hi\n")
    (repository / "binary.dat").write_bytes(b"old\0blob\n")
    latin_before = b"latin-\xe9\n" + b"".join(
        f"row {n}\n".encode() for n in range(2, 12)
    )
    (repository / "latin.txt").write_bytes(latin_before)
    (repository / "large.txt").write_text(large_before)
    (repository / "replace").write_text("file\n")
    git("add", ".")
    git("commit", "-m", "base")

    (repository / "mod.py").write_text(mod_before.replace("line 10", "line ten"))
    (repository / "old.py").unlink()
    (repository / "new.py").write_text(ren_before.replace("beta", "BETA"))
    (repository / "copied.txt").write_text(copy_before + "copy five\n")
    (repository / "added.py").write_text("brand new\n")
    (repository / "deleted.py").unlink()
    (repository / "mode.sh").chmod(0o755)
    (repository / "binary.dat").write_bytes(b"new\0blob\n")
    (repository / "latin.txt").write_bytes(latin_before.replace(b"row 10", b"row ten"))
    (repository / "large.txt").write_text(large_before + "tail\n")
    (repository / "replace").unlink()
    (repository / "replace").symlink_to("mod.py")
    git("add", ".")
    patch = git("diff", "--cached", "-U3", "-M", "-C", "--find-copies-harder")

    def run_manifest(cwd):
        proc = subprocess.run(
            [*LEAF_COMMAND, "package", "run", "diff", "patch_manifest.py"],
            cwd=cwd,
            input=patch,
            text=True,
            capture_output=True,
            check=True,
        )
        return json.loads(proc.stdout)

    in_repo = run_manifest(repository)
    by_path = {entry["path"]: entry for entry in in_repo["files"]}
    assert by_path["mod.py"].get("before") == mod_before
    assert by_path["new.py"].get("before") == ren_before
    assert by_path["copied.txt"].get("before") == copy_before
    for path in (
        "added.py",
        "deleted.py",
        "mode.sh",
        "binary.dat",
        "latin.txt",
        "large.txt",
        "replace",
    ):
        assert "before" not in by_path[path], path

    outside = run_manifest(tmp_path)
    assert all("before" not in entry for entry in outside["files"])

    declare_data_input(
        page_dir, "hydrated-patch", {"type": "object"}, contract="unified-diff"
    )
    page_data_model.cmd_data_set(page_dir, "hydrated-patch", in_repo)
    assert read_page_data(page_dir)["sources"]["hydrated-patch"]["value"] == in_repo


def test_page_check_advises_when_a_whole_block_sits_under_an_inline_id(page_dir):
    """An inline wrapper such as `<a>` has only the box of a line of text, so an id on
    it leaves a comment aimed at the image or drawing inside it off target. Moving the
    id onto the block clears the advice."""
    wrapped = (
        '<section id="s1"><h2>Shot</h2>'
        '<a id="shot" href="https://example.com/a.png">'
        '<img src="https://example.com/a.png" alt="Comparison"></a></section>'
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("<main>", '<main class="layout-column">' + wrapped)
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    [advice] = found(findings, "unpointable-inline")
    assert advice.severity == "advice"
    assert [(e["tag"], e["enclosing"]) for e in advice.values["elements"]] == [
        ("img", "shot")
    ]
    direct = (
        '<section id="s1"><h2>Shot</h2>'
        '<a href="https://example.com/a.png">'
        '<img id="shot" src="https://example.com/a.png" alt="Comparison"></a></section>'
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("<main>", '<main class="layout-column">' + direct)
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    assert not found(findings, "unpointable-inline")
