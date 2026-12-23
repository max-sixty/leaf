"""Opaque samples use ordinary native delivery and reconnect after a reload."""

import json
import re
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
from in_page import render_sample_delivery, sample_loads
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    PANEL,
    consume_browser_errors,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    page_comment,
    said,
    scroll_settled,
    stamp_page,
    take_browser_errors,
    wait_for_revision,
    write,
)

from leaf.log import observation_log as observation_model
from leaf.source.render_probes import HANDOVER_DEADLINE_MS

# The records name each sample by its template, which only a full trace keeps.
pytestmark = pytest.mark.usefixtures("full_trace")


def test_a_sample_in_its_own_tab_keeps_its_frames_sandbox(browser, serve):
    """A sample's address opened by itself runs apart from the page, as its frame does."""
    source = leaf_page(
        "Sample in a tab",
        '<h1>Sample in a tab</h1><lf-sample id="practice" label="Practice">'
        '<template id="practice-source" data-sample><h1>Practice</h1></template>'
        "</lf-sample>",
    )
    context = browser.new_context()
    page = open_page(browser, serve(source), context=context)
    expect(page.locator("#practice")).to_have_attribute("data-lf-load-state", "ready")
    frame = page.locator("#practice iframe")
    tab = context.new_page()
    answer = tab.goto(frame.element_handle().content_frame().url)
    policy = answer.headers["content-security-policy"]
    assert policy == f"sandbox {frame.get_attribute('sandbox')}"
    assert tab.evaluate("self.origin") == "null"


@pytest.mark.parametrize("surface", ["panel", "page"])
@pytest.mark.parametrize("newer_input", [False, True])
def test_sample_upgrade_does_not_wait_for_child_saved_state(
    browser, serve, surface, newer_input
):
    """A saved-thread request waits for history and yields to a newer child draft, and
    in the panel to any draft in the field its view would take."""
    source = leaf_page(
        "Independent sample startup",
        '<h1>Independent sample startup</h1><p id="outer">Parent passage.</p>'
        # The child's window holds a rail, so its page surface is a margin card; a
        # narrower one opens every thread in its panel.
        '<lf-sample id="practice" label="Practice" window style="width: 1100px">'
        '<template id="practice-source" data-sample data-sample-events="history">'
        '<h1>Practice</h1><p id="inner">Child passage.</p>'
        "</template></lf-sample>",
        head="""<script id="history" type="application/json">
          [{"id":"saved-thread","kind":"comment","anchor":{"element":"inner"},
            "text":"A saved child conversation."}]
        </script>""",
    )
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    held = []
    route_pattern = re.compile(r"/api/samples/[^/]+/api/state")
    page.route(route_pattern, lambda route: held.append(route))
    page.goto(serve(source), wait_until="load")
    holding(page, held, 1, "the child's unanswered saved-state read")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    child = sample.locator("iframe").element_handle().content_frame()
    expect(child.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    expect(child.locator("html")).not_to_have_attribute("inert")
    expect(child.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    expect(child.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", "Unfold the panel · Loading comments and choices…"
    )
    # The page's own panel floats over the window's foot, where the sample's stands
    # too until the page is scrolled to its end, which the column's end padding keeps
    # above the page's panel.
    page.evaluate("scrollTo(0, document.scrollingElement.scrollHeight)")
    scroll_settled(page)
    outer_box = page_comment(page)
    write(outer_box, "Parent draft")
    page.keyboard.press("Escape")
    inner_box = page_comment(child)
    write(inner_box, "Child draft")
    page.keyboard.press("Escape")
    render_sample_delivery.watch_thread_request(child)
    sample.evaluate(
        """(sample, surface) => sample.dispatchEvent(new CommandEvent('command', {
          command: '--show-thread',
          source: Object.assign(document.createElement('button'), { value: `${surface}:saved-thread` }),
        }))""",
        surface,
    )
    # The child has received this command before newer input supersedes it.
    render_sample_delivery.thread_request_is.wait(child, "received")
    assert not render_sample_delivery.thread_request_is(child, "answered")
    child_words = "Child draft"
    if newer_input:
        inner_box = page_comment(child)
        child_words = "A newer child draft owns this view"
        write(inner_box, child_words)
    expect(outer_box).to_have_js_property("value", "Parent draft")
    expect(inner_box).to_have_js_property("value", child_words)
    page.unroute(route_pattern)
    for route in held:
        route.continue_()
    render_sample_delivery.thread_request_is.wait(child, "answered")
    # The panel's view of a thread would stand its reply in the field the child's words
    # stand in, so it yields to them as it does to newer input; the page's card doesn't.
    shown = not newer_input and surface == "page"
    expect(child.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(outer_box).to_have_js_property("value", "Parent draft")
    expect(inner_box).to_have_js_property("value", child_words)
    if newer_input:
        expect(inner_box).to_be_focused()
    if not shown:
        expect(child.locator(PANEL)).not_to_have_attribute(
            "data-lf-open", re.compile(".")
        )
        return
    expect(
        child.locator(".lf-page-thread").get_by_text(
            "A saved child conversation.", exact=True
        )
    ).to_be_visible()


def interaction_records(page, page_dir, *, document=None):
    """Read the persisted stream after this document's preceding records were sent."""
    checkpoint = uuid4().hex
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry.get("checkpoint") == checkpoint
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        render_sample_delivery.checkpoint(document or page, checkpoint)
    return [
        json.loads(line)
        for line in (page_dir / observation_model.OBSERVATIONS_FILE)
        .read_text()
        .splitlines()
    ]


def _expect_sample_ready(sample):
    expect(sample.frame_locator("iframe").locator("body")).to_have_attribute(
        "data-lf-presented", "1"
    )
    expect(sample.locator(".lf-sample-status")).to_have_text("")


def sample_records(page, serve, *, wait_phase=None):
    interaction_records(page, serve.page_dir)

    def read():
        return [
            row
            for line in (serve.page_dir / observation_model.OBSERVATIONS_FILE)
            .read_text()
            .splitlines()
            if (row := json.loads(line)).get("type") == "sample"
            and row["template"] == "practice-source"
        ]

    return (
        read()
        if wait_phase is None
        else wait_for(
            read,
            lambda records: any(row["phase"] == wait_phase for row in records),
            failure=f"the persisted sample {wait_phase} transition",
        )
    )


def test_samples_keep_native_loaders_forms_and_reload(browser, serve):
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Native sample delivery",
                    """
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1>
    <link rel="stylesheet" href="/page/native.css">
    <img src="/page/native.svg" alt="Native resource">
    <form id="form"><button id="submit">Submit</button></form>
    <button id="popup">Open window</button>
    <lf-sample id="nested" label="Nested practice" window>
      <template id="nested-source" data-sample><h1>Nested page</h1></template>
    </lf-sample>
    <script type="module" src="/page/native.js"></script>
  </template>
</lf-sample>
""",
                ),
                page_files={
                    "native.css": "h1 { color: rgb(12, 34, 56); }",
                    "native.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
                    "native.js": """
window.nativeModuleUrl = import.meta.url;
window.nativeXhr = () => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', new URL('native.css', import.meta.url));
  xhr.onload = () => resolve({status: xhr.status, text: xhr.responseText});
  xhr.onerror = reject;
  xhr.send();
});
window.nativeImage = () => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image.naturalWidth);
  image.onerror = reject;
  image.src = new URL('native.svg', import.meta.url);
});
document.querySelector('#form').addEventListener('submit', event => {
  event.preventDefault();
  window.submitted = true;
});
document.querySelector('#popup').addEventListener('click', () => {
  window.open('about:blank', '_blank');
});
""",
                },
            )
        ),
    )
    sample = page.locator("#practice")
    sample.locator("iframe").wait_for(state="attached")
    child = sample.locator("iframe").element_handle().content_frame()
    child.wait_for_function(
        "document.body?.hasAttribute('data-lf-presented')", timeout=HANDOVER_DEADLINE_MS
    )
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    initial = sample_records(page, serve, wait_phase="loaded")
    assert {row["phase"] for row in initial} == {
        "queued",
        "allocating",
        "allocated",
        "admission",
        "loading",
        "loaded",
        "connected",
        "upgraded",
    }
    assert {row["allocation"] for row in initial} == {1}
    child_records = interaction_records(page, serve.page_dir, document=child)
    child_page = [row for row in child_records if row.get("type") == "test-checkpoint"][
        -1
    ]["page"]
    assert {row["sample"] for row in initial if row["sample"] is not None} == {
        child_page
    }
    assert {row["revision"] for row in initial} == {1}
    assert len({row["host"] for row in initial}) == 1
    assert all(row["elapsed"] >= 0 for row in initial)
    assert [row["elapsed"] for row in initial] == sorted(
        row["elapsed"] for row in initial
    )
    assert (
        next(row for row in initial if row["phase"] == "admission")["leafDocument"]
        == "1"
    )
    child.wait_for_function("!!window.nativeXhr")
    assert child.evaluate("nativeModuleUrl").startswith("http:")
    assert child.evaluate("nativeXhr()") == {
        "status": 200,
        "text": "h1 { color: rgb(12, 34, 56); }",
    }
    assert child.evaluate("nativeImage()") == 20
    expect(child.locator("h1").first).to_have_css("color", "rgb(12, 34, 56)")
    child.locator("#submit").click()
    assert child.evaluate("submitted")
    with page.expect_popup() as popup:
        child.locator("#popup").click()
    popup.value.close()
    nested = child.locator("#nested")
    expect(nested).to_have_attribute("data-lf-load-state", "ready")
    grandchild = nested.locator("iframe").element_handle().content_frame()
    expect(grandchild.locator("h1")).to_have_text("Nested page")
    child_records = interaction_records(page, serve.page_dir, document=child)
    nested_identity = next(
        row["sample"]
        for row in child_records
        if row.get("type") == "sample"
        and row["template"] == "nested-source"
        and row["phase"] == "upgraded"
    )
    grandchild_records = interaction_records(page, serve.page_dir, document=grandchild)
    grandchild_page = [
        row for row in grandchild_records if row.get("type") == "test-checkpoint"
    ][-1]["page"]
    assert nested_identity == grandchild_page
    assert grandchild_page.startswith(child_page + "/api/samples/")
    render_sample_delivery.post_comment(
        child, "Keep through reload", "native-reload-comment"
    )
    # Reload again as soon as parsing finishes, before waiting for presentation.
    for _ in range(2):
        with child.expect_navigation(wait_until="domcontentloaded"):
            child.evaluate("location.reload()")
    child.wait_for_function("document.body?.hasAttribute('data-lf-presented')")
    expect(child.locator("h1").first).to_have_text("Practice page")
    child.wait_for_function("!!window.nativeXhr")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    assert child.evaluate("nativeXhr()")["status"] == 200
    assert render_sample_delivery.served_holds(child, "Keep through reload")
    reloaded = sample_records(page, serve)
    documents = [row for row in reloaded if row["phase"] == "connected"]
    assert documents[0]["reloading"] is False
    assert documents[-1]["reloading"] is True
    assert documents[0]["document"] != documents[-1]["document"]
    assert {row["allocation"] for row in reloaded} == {1}
    assert [row for row in reloaded if row["phase"] == "upgraded"][-1][
        "document"
    ] == documents[-1]["document"]
    render_sample_delivery.fail_thread_command(child)
    command_error = sample.evaluate("""sample => new Promise(resolve => {
      sample.addEventListener('error', ({error}) => resolve({
        name: error.name, message: error.message, stack: error.stack,
      }), {once: true});
      sample.dispatchEvent(new CommandEvent('command', {
        command: '--show-thread',
        source: Object.assign(document.createElement('button'), { value: 'fault' }),
      }));
    })""")
    assert command_error["name"] == "RangeError"
    assert command_error["message"] == "Sample command failed"
    assert "rejectSampleCommand" in command_error["stack"]
    consume_browser_errors(page, "Sample command failed")
    # A revision that takes the sample away ends its lifetime, which destroys its child.
    stamp_page(
        serve.page_dir,
        leaf_page("Native sample delivery", "<h1>Containing page</h1>"),
        "take the sample away",
    )
    wait_for_revision(page, 2)
    destroyed = wait_for(
        lambda: sample_records(page, serve),
        lambda records: records[-1]["phase"] == "retired",
        failure="the taken sample's retirement",
    )
    assert destroyed[-2]["phase"] == "destroyed"
    assert destroyed[-1]["phase"] == "retired"
    assert destroyed[-1]["reason"] == "destroyed"
    persisted = interaction_records(page, serve.page_dir)
    assert any(row.get("page") == grandchild_page for row in persisted)


def test_reload_swap_retires_pending_sample_faults(browser, serve):
    """A swap cancels old startup work without retiring the replacement allocation."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reload during startup",
                '<h1>Parent</h1><lf-sample id="practice" window>'
                '<template id="practice-source" data-sample><h1>Practice</h1></template>'
                "</lf-sample>",
            )
        ),
    )
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    child = sample.locator("iframe").element_handle().content_frame()
    document_url = child.url
    stylesheets = []
    stylesheet_pattern = re.compile(
        re.escape(urlsplit(document_url).path) + r"revisions/[^/]+/theme.css$"
    )
    page.route(stylesheet_pattern, lambda route: stylesheets.append(route))
    with child.expect_navigation(wait_until="commit"):
        child.evaluate("location.reload()")
    holding(page, stylesheets, 1, "the middle document's pending stylesheet")
    page.unroute(stylesheet_pattern)
    destination = []
    page.route(document_url, lambda route: destination.append(route))
    child.evaluate("location.reload()")
    holding(page, destination, 1, "the replacement before its document swap")
    # The old realm remains alive while the server holds the destination. A native
    # task checkpoint cannot be mistaken for the document's actual departure.
    assert child.evaluate(
        "() => new Promise(resolve => setTimeout(() => resolve(document.body.isConnected), 0))"
    )
    assert sample.evaluate("sample => sample.isConnected")
    assert not [row for row in sample_records(page, serve) if row["phase"] == "failed"]
    with child.expect_navigation(wait_until="domcontentloaded"):
        destination[0].continue_()
    page.unroute(document_url)
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    expect(child.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(child.get_by_role("heading", name="Practice", exact=True)).to_be_visible()
    records = sample_records(page, serve)
    assert {row["allocation"] for row in records} == {1}
    assert not [row for row in records if row["phase"] in {"failed", "retired"}]
    assert len([row for row in records if row["phase"] == "departed"]) == 2
    assert len([row for row in records if row["phase"] == "connected"]) == 3
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("status", [404, 200])
@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_sample_document_without_bootstrap_retires_and_can_reset(
    request, serve, status, engine
):
    """Initial admission rejects a non-Leaf response and permits immediate Reset."""
    url = serve(
        leaf_page(
            "Sample document failure",
            '<h1>Sample document failure</h1><lf-sample id="practice">'
            '<template id="practice-source" data-sample><h1>Practice</h1></template>'
            "</lf-sample>",
        )
    )
    page = request.getfixturevalue(engine).new_page()
    held = []
    navigation = re.compile(r"/api/samples/[^/]+/$")
    page.route(navigation, lambda route: held.append(route))
    page.goto(url, wait_until="domcontentloaded")
    sample = page.locator("#practice")
    holding(page, held, 1, "the failed sample document")
    failed_url = held[0].request.url
    held[0].fulfill(
        status=status,
        content_type="text/html",
        body="<html><body>Unavailable</body></html>",
    )
    expect(sample.locator(".lf-sample-status")).to_have_text(
        "The sample document did not start Leaf"
    )
    expect(sample).to_have_attribute("data-lf-load-state", "failed")
    reset = sample.get_by_role("button", name="Reset", exact=True)
    expect(reset).to_be_enabled()
    assert page.request.get(failed_url + "api/state").status == 404
    records = sample_records(page, serve)
    assert [row["phase"] for row in records] == [
        "queued",
        "allocating",
        "allocated",
        "admission",
        "failed",
        "retired",
    ]
    assert records[3]["status"] == status
    assert records[3]["leafDocument"] is None
    assert records[4]["error"]["message"] == "The sample document did not start Leaf"
    assert records[5]["reason"] == "failure"
    page.unroute(navigation)
    reset.click()
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    expect(sample.frame_locator("iframe").get_by_role("heading")).to_have_text(
        "Practice"
    )
    replacement = sample_records(page, serve)
    completed = [row for row in replacement if row["phase"] == "upgraded"][-1]
    assert completed["host"] != records[0]["host"]
    assert completed["allocation"] == 1
    assert completed["document"]
    if status == 404:
        consume_browser_errors(page, http_error_console(404))


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize("navigation", ["form", "script"])
def test_sample_native_departure_keeps_destination_and_reset(
    request, serve, engine, navigation
):
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Native departure",
                """
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1>
    <form action="https://docs.example.invalid/reference.html" method="get">
      <input name="q" value="term"><button>Search docs</button>
    </form>
  </template>
</lf-sample>
""",
            )
        ),
    )
    page.route(
        "https://docs.example.invalid/**",
        lambda route: route.fulfill(
            content_type="text/html", body="<!doctype html><h1>External reference</h1>"
        ),
    )
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    child = sample.locator("iframe").element_handle().content_frame()
    previous = child.url
    render_sample_delivery.hold_thread_command(child)
    sample.evaluate(
        """sample => sample.dispatchEvent(new CommandEvent('command', {
          command: '--show-thread',
          source: Object.assign(document.createElement('button'), { value: 'pending' }),
        }))"""
    )
    render_sample_delivery.thread_command_waits.wait(child)
    assert take_browser_errors(page) == []
    # Exercise departure while the departing document has a native request out: its
    # report of a click, which a sample sends to its own capability. WebKit stops the
    # old document's loads when navigation starts, before pagehide. Requests during
    # that interval are logged as access-control refusals.
    held = []
    page.route(previous + "api/interaction", lambda route: held.append(route))
    child.get_by_role("heading").click()
    holding(page, held, 1, "the departing document's report of a click")
    with page.expect_event(
        "requestfailed", predicate=lambda request: request == held[0].request
    ):
        if navigation == "form":
            child.get_by_role("button", name="Search docs").click()
        else:
            child.evaluate(
                "location.assign('https://docs.example.invalid/reference.html')"
            )
    # The native request has failed, but Playwright still owns its held route.
    # Resolve that route before the next interaction probe sends another request.
    held[0].abort()
    expect(child.get_by_role("heading")).to_have_text("External reference")
    departed_records = sample_records(page, serve)
    departed_record = next(
        row for row in departed_records if row["phase"] == "departed"
    )
    assert departed_record["document"] == next(
        row["document"] for row in departed_records if row["phase"] == "upgraded"
    )
    # The external document has no Leaf load state or thread target.
    expect(sample).to_have_attribute("data-lf-load-state", "idle")
    sample.evaluate(
        """sample => sample.dispatchEvent(new CommandEvent('command', {
          command: '--show-thread',
          source: Object.assign(document.createElement('button'), { value: '' }),
        }))"""
    )
    reset = sample.get_by_role("button", name="Reset", exact=True)
    expect(reset).to_be_enabled()
    sample.get_by_role("button", name="Full view", exact=True).click()
    expect(child.get_by_role("heading")).to_have_text("External reference")
    sample.get_by_role("button", name="Return to page", exact=True).click()
    reset.click()
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    expect(sample.frame_locator("iframe").get_by_role("heading")).to_have_text(
        "Practice page"
    )
    replacement = sample.locator("iframe").element_handle().content_frame()
    reset_records = sample_records(page, serve, wait_phase="retired")
    assert (
        next(row for row in reset_records if row["phase"] == "retired")["reason"]
        == "destroyed"
    )
    completed = [row for row in reset_records if row["phase"] == "upgraded"][-1]
    assert completed["host"] != departed_record["host"]
    assert completed["allocation"] == 1
    assert completed["document"] != departed_record["document"]
    # Only account for teardown refusals from the proven departing capability.
    # The replacement and the fresh revoked-capability probe below stay strict.
    departed = urlsplit(previous)
    cancellation_error = re.compile(
        rf".*{re.escape(departed.netloc + departed.path)}\S*"
        r" due to access control checks\."
    )
    departure_errors = take_browser_errors(page)
    assert all(
        cancellation_error.fullmatch(said(error)) for error in departure_errors
    ), departure_errors
    # A fresh header forces a new native preflight rather than reusing the old
    # document's cached one. Revocation must remain an HTTP refusal in both engines.
    assert (
        replacement.evaluate(
            """async previous => {
          const response = await fetch(new URL('api/state', previous), {
            headers: {'X-Leaf-Revocation-Probe': 'fresh'},
          });
          return response.status;
        }""",
            previous,
        )
        == 404
    )
    consume_browser_errors(page, http_error_console(404))


@pytest.mark.shifts_unsurveyed
def test_a_reload_reapplies_a_sample_thread_target(browser, serve):
    """The sample reapplies a requested view to the next document after a reload. No
    input owns a reload, so the shift watch would report the Leaf icon's move from its
    tab to the row as the view opens."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reloading sample",
                """
<h1>Containing page</h1>
<button id="show-panel" type="button" commandfor="practice" command="--show-thread" value="panel">Show panel</button>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
""",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    child = sample.locator("iframe").element_handle().content_frame()
    render_sample_delivery.hold_thread_command(child)
    page.locator("#show-panel").click()
    render_sample_delivery.thread_command_waits.wait(child)
    sample_loads.hear(page)
    before = sample.element_handle()
    with child.expect_navigation(wait_until="domcontentloaded"):
        child.evaluate("location.reload()")
    sample_loads.heard_ready.wait(page)
    # The sample that says its reloaded page is ready is the one that held it before.
    assert sample_loads.first_ready_from(page, before)
    _expect_sample_ready(sample)
    expect(child.locator(".lf-floating-panel")).to_have_attribute(
        "data-lf-open", "threads"
    )
    assert take_browser_errors(page) == []


def test_a_block_sample_switched_to_a_window_scrolls_inside(browser, serve):
    """A block sample hides its own scrollbar, since its frame takes its page's height;
    Full view makes it a window, which scrolls inside, and Return to page makes it a
    block again."""
    filler = "".join(f"<p>Line {i} of a long page.</p>" for i in range(80))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Block sample",
                f"""
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1>{filler}</template>
</lf-sample>""",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    root = sample.frame_locator("iframe").locator(":root")
    expect(root).to_have_css("overflow-y", "hidden")
    sample.get_by_role("button", name="Full view", exact=True).click()
    expect(root).not_to_have_css("overflow-y", "hidden")
    box = sample.locator("iframe").bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 300)
    expect(root).to_have_js_property("scrollTop", 300)
    sample.get_by_role("button", name="Return to page", exact=True).click()
    expect(root).to_have_css("overflow-y", "hidden")


@pytest.mark.parametrize("response_type", ["json", "html"])
def test_sample_release_failure_records_the_retired_allocation(
    browser, serve, response_type
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Release failure",
                '<lf-sample id="practice">'
                '<template id="practice-source" data-sample><h1>Practice</h1></template>'
                "</lf-sample>",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    response = (
        {"json": {"error": "Release unavailable"}}
        if response_type == "json"
        else {"content_type": "text/html", "body": "<h1>Proxy unavailable</h1>"}
    )
    page.route("**/api/release", lambda route: route.fulfill(status=503, **response))
    sample.get_by_role("button", name="Reset", exact=True).click()
    records = sample_records(page, serve, wait_phase="failed")
    failure = next(row for row in records if row["phase"] == "failed")
    assert failure["operation"] == "release"
    assert failure["error"]["name"] == "RequestError"
    assert failure["error"]["status"] == 503
    assert failure["error"]["message"] == (
        "Release unavailable" if response_type == "json" else "sample: HTTP 503"
    )
    assert failure["sample"] == next(
        row["sample"] for row in records if row["phase"] == "allocated"
    )
    body = failure["error"]["body"]
    if response_type == "json":
        assert json.loads(body) == response["json"]
    else:
        assert body == response["body"]
    assert failure["allocation"] == 1
    assert failure["document"] == next(
        row["document"] for row in records if row["phase"] == "connected"
    )
    page.unroute("**/api/release")
    consume_browser_errors(page, http_error_console(503))
