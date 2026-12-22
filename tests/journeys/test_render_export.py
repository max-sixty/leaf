"""Preview and offline export tests."""

import base64
import gzip
import json
import urllib.error
import urllib.request

import pytest
from click.testing import CliRunner
from interact_support import (
    PAGE,
    STATED_TIMEOUT,
    WIDGET_FIXTURES,
    append_carried_log_record,
    append_command,
    neighbour_page,
    served_state_error,
    stamp_version,
)
from playwright.sync_api import expect
from render_harness import (
    leaf_page,
    open_page,
    sending,
)

from leaf.base import server as server_model
from leaf.base import state as cleanup_model
from leaf.base.files import stamped_versions
from leaf.commands import cli as cli_model
from leaf.log.event_log import read_events
from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.serving import media as media_model
from leaf.serving.served_state.service import LivePage, PageStateService
from leaf.source.render_probes import wait_until_ready
from leaf.source.structure import SourceDocument
from leaf_dev.example_data import named_source, patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed


def test_export_omits_neighboring_pages_and_their_access_key(serve, tmp_path):
    """Sharing an offline record grants no access to the machine's other pages."""
    serve(leaf_page("Exported record", "<h1>Exported record</h1>"), packages=())
    neighbor = cleanup_model.state_home() / "pages" / "private-neighbor"
    url = neighbour_page(neighbor, title="Private neighboring page")
    assert any(row["url"] == url for row in LivePage(serve.page_dir).other_pages())

    output = tmp_path / "offline.html"
    result = CliRunner().invoke(
        cli_model.cli,
        ["page", "export", str(serve.page_dir), "--out", str(output), "--runtime"],
    )
    assert result.exit_code == 0, result.output
    exported = output.read_text(encoding="utf-8")
    assert server_model.host_key() not in exported
    assert "Private neighboring page" not in exported
    assert any(row["url"] == url for row in LivePage(serve.page_dir).other_pages())


def _reachable(url: str) -> bool:
    """Whether a preview's published address still answers."""
    try:
        with urllib.request.urlopen(url, timeout=STATED_TIMEOUT) as answer:
            return answer.status == 200
    except (urllib.error.URLError, OSError):
        return False


def requested_documents(page):
    """Record each document the page's main frame requests, in order.

    A reload is a document request. `framenavigated` would also count the address the
    bootstrap rewrites in place with `history.replaceState`, which loads nothing.
    """
    documents = []
    page.on(
        "request",
        lambda request: (
            documents.append(request.url)
            if request.is_navigation_request() and request.frame == page.main_frame
            else None
        ),
    )
    return documents


# ---------- export: the page as one file ----------

# A page-owned widget an offline export carries, which records on the host.
OFFLINE_WIDGET = (WIDGET_FIXTURES / "offline-choice.js").read_text()

OFFLINE_REGISTRY = {
    "lf-offline-test": {
        "description": "A page-owned offline export test widget.",
        "attributes": {
            "properties": {
                "choice": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "verbs": {
            "choose": {
                "unit": "widget",
                "record": {"kind": "value", "attr": "choice"},
            }
        },
        "example": '<lf-offline-test id="offline-example" choice="idle"></lf-offline-test>',
    },
}


def test_authored_video_and_audio_play_seek_and_export_offline(
    browser, serve, tmp_path
):
    """Actual MP4 and MP3 decoders cross capture, HTTP ranges, CSP and offline URLs."""
    content = leaf_page(
        "Recorded media",
        """
        <h1>Recorded media</h1>
        <video id="video" controls playsinline width="320" height="180"
          aria-label="Test pattern" poster="/media/d7cf2b4e22c063dd.png"
          src="/media/2930ad3df7819c50.mp4"></video>
        <audio id="audio" controls aria-label="Test tone">
          <source src="/media/b5eb956d4548b3b0.mp3" type="audio/mpeg">
        </audio>
    """,
    )
    content = content.replace(
        "</main>",
        '<video id="repeated" controls preload="none" aria-label="Repeated recording" src="/media/2930ad3df7819c50.mp4?ignored=1#t=2"></video><video id="from-api" controls preload="none" aria-label="API recording"></video></main>',
    ).replace("</head>", '<script type="module" src="/page/media.js"></script></head>')
    url = serve(
        content,
        page_files={
            "media.js": (WIDGET_FIXTURES / "scoped-media-source.js").read_text()
        },
    )
    # Heard from the first load: Firefox plays a later load of the same recording from
    # its media cache, which asks the server nothing.
    context = browser.new_context()
    media_responses = []
    context.on(
        "response",
        lambda response: (
            media_responses.append(response)
            if response.url.endswith((".mp4", ".mp3"))
            else None
        ),
    )
    page = open_page(browser, url, context=context)
    exported = tmp_path / "recordings.html"
    exporting_model.cmd_export(serve.page_dir, exported, None, runtime=True)
    exported_source = exported.read_text()
    for filename in ("2930ad3df7819c50.mp4", "b5eb956d4548b3b0.mp3"):
        encoded = base64.b64encode(
            (serve.page_dir / "media" / filename).read_bytes()
        ).decode()
        assert exported_source.count(encoded) == 1
    for location in (url, exported.as_uri()):
        page.goto(location, wait_until="load")
        wait_until_ready(page)
        for selector in ("#video", "#audio"):
            player = page.locator(selector)
            page.wait_for_function(
                "selector => document.querySelector(selector).readyState >= 2",
                arg=selector,
            )
            assert player.evaluate("el => el.duration") == pytest.approx(8, abs=0.2)
            # Reach the browser's player controls through ordinary sequential focus.
            for _ in range(20):
                page.keyboard.press("Tab")
                if player.evaluate("el => document.activeElement === el"):
                    break
            assert player.evaluate("el => document.activeElement === el")
            page.keyboard.press("Space")
            page.wait_for_function(
                "selector => document.querySelector(selector).currentTime > 0",
                arg=selector,
            )
            page.keyboard.press("Space")
            assert player.evaluate("el => el.paused")
            player.evaluate("el => { el.pause(); el.currentTime = 6; }")
            page.wait_for_function(
                "selector => { const el = document.querySelector(selector); return !el.seeking && Math.abs(el.currentTime - 6) < 0.1; }",
                arg=selector,
            )
            assert player.evaluate("el => el.error") is None
        touch = browser.new_page(has_touch=True, viewport={"width": 390, "height": 844})
        touch.goto(location, wait_until="load")
        wait_until_ready(touch)
        for selector in ("#video", "#audio"):
            player = touch.locator(selector)
            bounds = player.bounding_box()
            # A finger plays each by its player's own play button.
            spot = {"x": 24, "y": bounds["height"] - 48 if selector == "#video" else 27}
            player.tap(position=spot)
            touch.wait_for_function(
                "selector => !document.querySelector(selector).paused", arg=selector
            )
            player.tap(position=spot)
            assert player.evaluate("el => el.paused")
        touch.close()
    assert media_responses
    assert all(response.status == 206 for response in media_responses)
    assert all(
        response.headers["accept-ranges"] == "bytes" for response in media_responses
    )
    video_url = page.locator("#video").get_attribute("src")
    assert video_url.startswith("blob:")
    assert page.locator("#repeated").get_attribute("src") == video_url + "#t=2"
    assert page.locator("#from-api").get_attribute("src") == video_url
    assert page.locator("#audio source").get_attribute("src").startswith("blob:")


@pytest.mark.parametrize(
    "stem",
    ["notification-playground", "release-query", "code-comparison"],
)
def test_playground_examples_keep_their_offline_interaction_mode(
    browser, serve, tmp_path, stem
):
    source = named_source(stem)
    url = serve(source)
    live = open_page(browser, url)
    playground = live.locator("lf-playground")

    if stem == "notification-playground":
        playground.get_by_role("button", name="Needs attention").click()
        submit = playground.get_by_role("button", name="Create notification")
    elif stem == "release-query":
        live.locator('.query-row[data-filter-id="filter-2"] input').fill("80")
        submit = playground.get_by_role("button", name="Build query")
    else:
        width = playground.get_by_role("slider", name="Width, px")
        for _ in range(5):
            width.press("ArrowLeft")
        playground.get_by_role("radio", name="B", exact=True).click()
        submit = playground.get_by_role("button", name="Apply treatment")
    with sending(live, f"the {stem} configuration"):
        submit.click()
    live.close()

    interactive_path = tmp_path / f"{stem}-interactive.html"
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "export",
            str(serve.page_dir),
            "--out",
            str(interactive_path),
            "--runtime",
        ],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output

    offline = browser.new_page(viewport={"width": 900, "height": 700})
    external = []
    document_url = interactive_path.as_uri()
    offline.on(
        "request",
        lambda request: (
            external.append(request.url)
            if request.url != document_url
            and not request.url.startswith(("data:", "blob:"))
            else None
        ),
    )
    offline.goto(document_url, wait_until="load")
    expect(offline.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(offline.locator(".lf-floating-panel")).to_be_hidden()
    expect(offline.locator("[data-lf-playground-submit]")).to_be_disabled()
    said = offline.locator("lf-playground-output")
    expect(said).to_have_attribute("data-lf-playground-lead", "✓ Sent to Claude")
    if stem == "notification-playground":
        pressure = offline.get_by_role("slider", name="Concurrent release events")
        pressure.press("Home")
        pressure.press("ArrowRight")
        expect(offline.locator(".notification-demo-card-banner")).to_have_count(2)
        # The settings have moved on from the choice sent, which this copy can't send.
        expect(offline.locator("[data-lf-playground-submit]")).to_have_css(
            "opacity", "0.6"
        )
        expect(offline.locator(".lf-playground-note")).to_have_text(
            "Can’t send: this is a copy, so answer by replying to the message "
            "it came with"
        )
    elif stem == "release-query":
        offline.get_by_role("button", name="Add filter").click()
        expect(offline.locator(".query-row")).to_have_count(3)
    else:
        width = offline.get_by_role("slider", name="Width, px")
        width.press("Home")
        for _ in range(7):
            width.press("ArrowRight")
        field = "data-lf-playground-field-width"
        expect(offline.locator("lf-playground")).to_have_attribute(field, "420")
    assert external == []


# What a page's own module does, attempted in turn.
POLICY_ATTEMPTS = """\
const image = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve("ran");
  img.onerror = () => resolve("refused");
  img.src = src;
});
const attempts = {
  eval: () => eval("'ran'"),
  "blob worker": () => new Promise((resolve) => {
    const source = new Blob(["postMessage('ran')"], {type: "text/javascript"});
    const worker = new Worker(URL.createObjectURL(source));
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = () => resolve("refused");
  }),
  "classic script": () => window.classicRan,
  "remote image": () => image("https://outside.invalid/pixel.png"),
  "remote fetch": async () => (await fetch("https://outside.invalid/data.json")).text(),
};
window.policyOutcomes = (async () => {
  const outcomes = {};
  for (const [name, attempt] of Object.entries(attempts)) {
    try {
      outcomes[name] = await attempt();
    } catch (error) {
      outcomes[name] = error.name;
    }
  }
  return outcomes;
})();
"""
# One transparent pixel, what another server answers with.
PIXEL = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082"
)


def test_export_draft_captures_current_source_without_stamping(page_dir, tmp_path):
    source = page_dir / "index.html"
    source.write_text(
        PAGE.replace("</main>", '<h1 id="export-heading">First</h1></main>')
    )
    output = tmp_path / "offline.html"
    runner = CliRunner()
    args = ["page", "export", str(page_dir), "--out", str(output), "--runtime"]
    result = runner.invoke(cli_model.cli, [*args, "--draft"])
    assert result.exit_code == 0, result.output
    first = json.loads(result.output)
    assert first["version"] is None
    assert first["revision"] == 1
    assert '<h1 id="export-heading">First</h1>' in output.read_text()
    assert stamped_versions(page_dir, read_events(page_dir)) == []

    stamp_version(page_dir)
    source.write_text(source.read_text().replace(">First</h1>", ">Second</h1>"))
    result = runner.invoke(cli_model.cli, args)
    assert result.exit_code == 0, result.output
    stamped = json.loads(result.output)
    assert stamped["version"] == 1
    assert stamped["revision"] == first["revision"]
    assert '<h1 id="export-heading">First</h1>' in output.read_text()

    result = runner.invoke(cli_model.cli, [*args, "--draft"])
    assert result.exit_code == 0, result.output
    draft = json.loads(result.output)
    assert draft["version"] is None
    assert draft["revision"] > first["revision"]
    assert '<h1 id="export-heading">Second</h1>' in output.read_text()
    assert stamped_versions(page_dir, read_events(page_dir)) == [1]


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
