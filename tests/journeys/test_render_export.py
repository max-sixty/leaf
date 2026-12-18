"""Preview and offline export tests."""

import base64
import json
import re
import urllib.error
import urllib.request

import pytest
from click.testing import CliRunner
from interact_support import (
    PAGE,
    STATED_TIMEOUT,
    neighbour_page,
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
from leaf.serving.served_state.service import LivePage
from leaf.source.render_probes import wait_until_ready
from leaf_dev.example_data import named_source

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

OFFLINE_WIDGET = """\
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, RecordAction, TakeBack, widgetProps, drawRoot } from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Incremented: {},
  Chosen: {},
  ForceAttempt: {},
  Attempted: { kind: Schema.String, outcome: Schema.String },
});

const OfflineTest = Html.component({
  name: "lf-offline-test",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    local: Schema.Number,
    attempts: Schema.Record(Schema.String, Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ local: 0, attempts: {} }),
  update: {
    Incremented: ($) => $.evolve({ local: $.model.local + 1 }),
    Chosen: ($) =>
      $.props.state?.choose?.available
        ? $.run(
            RecordAction.make({
              verb: "choose",
              detail: { value: "chosen" },
            }).pipe(Command.asNoop),
          )
        : $.model,
    ForceAttempt: ($) =>
      $.run(
        RecordAction.make({
          verb: "choose",
          detail: { value: "other" },
        }).pipe(
          Command.map((outcome) => Message.Attempted({ kind: "choose", outcome })),
        ),
        TakeBack.make({ verb: "choose" }).pipe(
          Command.map((outcome) => Message.Attempted({ kind: "undo", outcome })),
        ),
      ),
    Attempted: ($, { kind, outcome }) =>
      $.evolve({ attempts: { ...$.model.attempts, [kind]: outcome } }),
  },
  view: (h, model) => {
    const action = h.props.state?.choose;
    const available = Boolean(action?.available);
    const choice = action?.value ?? h.props.attrs?.choice ?? "";
    const unavailable = action?.unavailable;
    return drawRoot(h, (root) => root.children(h.div.style({ display: "contents" }).children(
      h.button
        .attr("id", "local")
        .attr("type", "button")
        .style({ color: "rgb(12, 34, 56)" })
        .on("click", Message.Incremented())
        .children("Increment locally"),
      h.output.attr("id", "local-value").children(String(model.local)),
      h.button
        .attr("id", "choose")
        .attr("type", "button")
        .attr("disabled", available ? undefined : "")
        .on("click", Message.Chosen())
        .children("Choose on host"),
      h.button
        .attr("id", "force-attempt")
        .attr("type", "button")
        .on("click", Message.ForceAttempt())
        .children("Try offline write"),
      h.output
        .attr("id", "attempt-results")
        .children(
          `${model.attempts.choose ?? ""},${model.attempts.undo ?? ""}`,
        ),
      h.output.attr("id", "choice").children(String(choice)),
      h.el("lf-age")
        .attr("id", "chosen-at")
        .attr("datetime", "2026-11-20T02:10:00Z"),
      unavailable ? h.p.attr("id", "unavailable").children(String(unavailable)) : null,
    )));
  },
});

export default defineWidget("lf-offline-test", OfflineTest);
"""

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
            "media.js": "import { scopedMediaUrl } from '/runtime/widget-api.js'; document.querySelector('#from-api').src = scopedMediaUrl('/media/2930ad3df7819c50.mp4?ignored=1');"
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
    ["notification-playground", "data-explorer", "code-comparison"],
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
    elif stem == "data-explorer":
        live.locator('.query-row[data-filter-id="filter-2"] input').fill("80")
        submit = playground.get_by_role("button", name="Build query")
    else:
        width = playground.get_by_role("slider", name="Comparison viewport")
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
    expect(offline.locator(".lf-playground-submit")).to_be_disabled()
    expect(offline.locator(".lf-playground-unavailable")).to_have_text(
        "Submission unavailable: no agent or server is available."
    )
    if stem == "notification-playground":
        pressure = offline.get_by_role("slider", name="Concurrent release events")
        pressure.press("Home")
        pressure.press("ArrowRight")
        expect(offline.locator(".notification-demo-card-banner")).to_have_count(2)
    elif stem == "data-explorer":
        offline.get_by_role("button", name="Add filter").click()
        expect(offline.locator(".query-row")).to_have_count(3)
    else:
        width = offline.get_by_role("slider", name="Comparison viewport")
        width.press("Home")
        for _ in range(7):
            width.press("ArrowRight")
        expect(offline.locator('[data-candidate="A"]')).to_have_attribute(
            "style", re.compile(r"width: 420px")
        )
        expect(offline.locator('[data-candidate="B"]')).to_have_attribute(
            "style", re.compile(r"width: 420px")
        )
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
