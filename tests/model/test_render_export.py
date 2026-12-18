"""Preview and offline export tests."""

import base64
import gzip
import json

from click.testing import CliRunner
from interact_support import (
    PAGE,
    append_carried_log_record,
    append_command,
    served_state_error,
    stamp_version,
)
from render_harness import (
    leaf_page,
)

from leaf.commands import cli as cli_model
from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.serving import media as media_model
from leaf.serving.served_state.service import PageStateService
from leaf.source.structure import SourceDocument
from leaf_dev.example_data import patch_manifest


def test_export_refuses_an_unstamped_version_without_replacing_the_destination(
    page_dir, tmp_path
):
    (page_dir / "index.html").write_text(PAGE)
    stamp_version(page_dir)
    output = tmp_path / "offline.html"
    output.write_text("Keep the existing export")
    result = CliRunner().invoke(
        cli_model.cli,
        ["page", "export", str(page_dir), "--version", "9", "--out", str(output)],
    )
    assert result.exit_code != 0
    assert "v9 is not stamped" in result.output
    assert output.read_text() == "Keep the existing export"


def test_export_refuses_server_dependent_samples(serve, tmp_path):
    serve(
        leaf_page(
            "Live sample",
            '<lf-sample id="practice" label="practice">'
            '<template id="practice-source" data-sample><h1>Child</h1></template>'
            "</lf-sample>",
        )
    )
    output = tmp_path / "offline.html"
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "export",
            str(serve.page_dir),
            "--out",
            str(output),
        ],
    )
    assert result.exit_code != 0
    assert "Live samples need a server" in result.output
    assert not output.exists()


def test_export_draft_refuses_invalid_source_and_version_selection(page_dir, tmp_path):
    source = page_dir / "index.html"
    source.write_text(PAGE)
    stamp_version(page_dir)
    output = tmp_path / "offline.html"
    output.write_text("Keep the existing export")
    args = ["page", "export", str(page_dir), "--out", str(output), "--draft"]
    result = CliRunner().invoke(cli_model.cli, [*args, "--version", "1"])
    assert result.exit_code != 0
    assert "--draft" in result.output and "--version" in result.output
    source.write_text("<main><lf-no-such-widget></lf-no-such-widget></main>")
    result = CliRunner().invoke(cli_model.cli, args)
    assert result.exit_code != 0
    assert "lf-no-such-widget" in result.output
    assert output.read_text() == "Keep the existing export"


def test_an_export_holds_each_data_value_once_outside_its_documents(serve, tmp_path):
    """The sources' values are one gzipped body, so no value rides the composed
    document through its parsers or reaches the file twice."""
    serve(
        leaf_page(
            "Data once",
            '<lf-text-document id="notes" source="notes" label="notes.md">'
            '</lf-text-document><lf-diff id="patch" source="review-patch"></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "notes", "NOTES_SENTINEL\n")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch_manifest(
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
            "@@ -1 +1 @@\n-PATCH_SENTINEL_OLD\n+PATCH_SENTINEL_NEW\n"
        ),
    )
    out = tmp_path / "data.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    exported = out.read_text(encoding="utf-8")
    bundle = SourceDocument(exported).tree.select_one("script[data-lf-export]")
    assert bundle is not None
    [body] = [
        gzip.decompress(base64.b64decode(resource["base64"])).decode()
        for resource in json.loads(bundle.text)["resources"].values()
        if resource["mime"] == "application/gzip"
    ]
    for sentinel in ("NOTES_SENTINEL", "PATCH_SENTINEL_NEW"):
        # Counted, so a failure doesn't make pytest diff a file of megabytes.
        assert (exported.count(sentinel), body.count(sentinel)) == (0, 1)


def test_an_export_holds_the_page_and_nothing_of_the_conversation(claimed, tmp_path):
    """Whoever opens the file reads the page and the decisions on it, and no word of what
    the user and the agent said to each other, on screen or in its source.

    The passage a comment quotes is gone from the version exported, so it is in the file
    only if the conversation is. Everything planted stands in the page's live reading,
    which is what makes each absence mean something, and the attachment's bytes or a
    source only a message binds would be in an embedded body, so the search covers
    those decoded. A choice recorded on the page's widget stays, one the user took back
    stays taken back, and so does the data the page itself binds."""
    decisions = (
        '<lf-group id="decisions" label="Which ones?">'
        '<lf-options id="picks"><lf-option id="first">First</lf-option>'
        '<lf-option id="second">Second</lf-option></lf-options>'
        '<lf-options id="taken-back"><lf-option id="keep">Keep</lf-option>'
        '<lf-option id="drop">Drop</lf-option></lf-options></lf-group>'
    )
    page_notes = (
        '<lf-text-document id="notes" source="page-notes" label="notes.md">'
        "</lf-text-document>"
    )
    source = claimed / "index.html"
    source.write_text(
        leaf_page(
            "Decisions",
            f'<h1>Decisions</h1><p id="passage">Words QUOTEDWORD here.</p>{decisions}'
            f"{page_notes}",
        )
    )
    stamp_version(claimed, "FIRSTCHANGELOGWORD")

    attachment = tmp_path / "evidence.svg"
    attachment.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">'
        "<text>ATTACHMENTWORD</text></svg>"
    )
    attached = media_model.cmd_media(claimed, [attachment])[0]["path"]
    # Each single choice says its pick answers it.
    choice = {
        "kind": "action",
        "author": "user",
        "revision": 1,
        "verb": "choose",
        "answered": True,
    }
    chosen = append_command(
        claimed, {**choice, "widget": "picks", "detail": {"value": ["second"]}}
    )
    withdrawal = append_command(
        claimed, {**choice, "widget": "taken-back", "detail": {"value": ["drop"]}}
    )
    append_command(
        claimed,
        {
            "kind": "undo",
            "author": "user",
            "undoes": withdrawal["id"],
            "answered": False,
        },
    )
    comment = append_command(
        claimed,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": f"COMMENTWORD ![ALTWORD]({attached})",
            "anchor": {"element": "passage", "quote": "QUOTEDWORD"},
        },
    )
    said = {"author": "agent", "revision": 1, "parent": comment["id"]}
    append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            **said,
            "text": "REPLYWORD\n\n"
            + '<lf-options id="reply-choice"><lf-option id="yes">OPTIONWORD'
            '</lf-option><lf-option id="PICKWORD">No</lf-option></lf-options>'
            '<lf-text-document id="in-thread" source="thread-notes" label="notes.md">'
            "</lf-text-document>",
        },
    )
    page_data_model.cmd_data_set(claimed, "thread-notes", "BOUNDINTHREADWORD\n")
    page_data_model.cmd_data_set(claimed, "page-notes", "PAGEDATAWORD\n")
    append_command(
        claimed, {**choice, "widget": "reply-choice", "detail": {"value": ["PICKWORD"]}}
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": comment["id"],
            "title": "TITLEWORD",
        },
    )
    own_task = append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "TODOWORD",
        },
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "start",
            "author": "agent",
            "item": own_task["id"],
            "text": "STATUSWORD",
        },
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "plan",
            "author": "agent",
            "steps": [
                {"depth": 0, "title": "PLANWORD"},
                {"depth": 1, "item": own_task["id"]},
            ],
        },
    )
    source.write_text(
        leaf_page("Decisions", f"<h1>Decisions</h1>{decisions}{page_notes}")
    )
    stamp_version(claimed, "SECONDCHANGELOGWORD")

    words = [
        "QUOTEDWORD",
        "COMMENTWORD",
        "ALTWORD",
        "REPLYWORD",
        "OPTIONWORD",
        "PICKWORD",
        "BOUNDINTHREADWORD",
        "TITLEWORD",
        "TODOWORD",
        "STATUSWORD",
        "PLANWORD",
        "FIRSTCHANGELOGWORD",
        "SECONDCHANGELOGWORD",
        # Where the agent's session works.
        str(tmp_path),
        attached,
    ]
    served = json.dumps(PageStateService(claimed).page_state(2))
    assert [word for word in words if word not in served] == []

    out = tmp_path / "shared.html"
    exporting_model.cmd_export(claimed, out, None, runtime=True)
    exported = out.read_text(encoding="utf-8")
    bundle_script = SourceDocument(exported).tree.select_one("script[data-lf-export]")
    assert bundle_script is not None
    bundle = json.loads(bundle_script.text)
    bodies = [exported.encode()]
    for resource in bundle["resources"].values():
        body = base64.b64decode(resource["base64"])
        bodies.append(
            gzip.decompress(body) if resource["mime"] == "application/gzip" else body
        )
    held = b"\n".join(bodies)
    # Listed, so a failure doesn't make pytest diff a file of megabytes.
    assert [word for word in [*words, "ATTACHMENTWORD"] if word.encode() in held] == []
    assert b"PAGEDATAWORD" in held

    marker = SourceDocument(bundle["document"]).tree.select_one(
        "script[data-lf-offline]"
    )
    assert marker is not None
    state = json.loads(marker.text)["state"]
    assert {served_state_error(event, "Event") for event in state["events"]} == {None}
    projection = state["browser"]["views"]["2"]["document"]["projection"]
    assert projection["desired"] == [chosen["id"]]
    assert state["browser"]["views"]["2"]["thread"]["threads"] == []
