"""Tests scheduled by the measured cost of their boundary."""

import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from in_page import copy_outcomes, startup_hosting
from interact_support import PLUGIN_ROOT, running_http_server
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    allow_clipboard,
    consume_browser_errors,
    holding,
    leaf_page,
    open_page,
    watched,
)

from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import rendered, start_near_work, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed

SAMPLE_DOCUMENT = re.compile(r"/api/samples/([^/]+)/$")
SAMPLE_REGISTRY = re.compile(r"/api/samples/[^/]+/revisions/[^/]+/registry\.json$")
NOT_LEAF = {"status": 200, "content_type": "text/html", "body": "<p>Unavailable</p>"}


def live_sample(sample_id, attributes="", content="<p>Practice</p>"):
    return (
        f'<lf-sample id="{sample_id}"{attributes}><template id="{sample_id}-source"'
        f" data-sample>{content}</template></lf-sample>"
    )


NESTED = (
    '<h1>Containing page</h1><lf-sample id="outer" window>'
    '<template id="outer-source" data-sample><h1>Outer</h1>'
    '<a href="about:blank" id="leave">Leave</a>'
    '<lf-sample id="inner" window><template id="inner-source" data-sample>'
    "<p>Inner</p></template></lf-sample></template></lf-sample>"
)


def readiness(frame):
    stage = frame.evaluate(
        render_probes_model.OUTSTANDING, {"held": None, "through": None}
    )
    return None if stage == "ready" else stage


def held_sample_page(
    browser, serve, body, *, head="", hold_first=True, documents=1, **options
):
    page = browser.new_page(viewport={"width": 1200, "height": 900}, **options)
    watched(page)
    held, passing, allocations = [], [], []
    page.on(
        "response",
        lambda response: (
            response.request.method == "POST"
            and response.url.endswith("/api/samples")
            and allocations.append(response)
        ),
    )

    def route(request_route):
        match = SAMPLE_DOCUMENT.search(request_route.request.url)
        assert match is not None
        sample = match.group(1)
        if not hold_first and (not passing or sample in passing):
            passing.append(sample)
            request_route.continue_()
        else:
            held.append(request_route)

    page.route(SAMPLE_DOCUMENT, route)
    page.goto(serve(leaf_page("Sample arrival", body, head=head)), wait_until="commit")
    holding(page, held, documents, "the samples' documents")

    def release(failing=()):
        templates = {f"{sample}-source" for sample in failing}
        broken = {
            next(SAMPLE_DOCUMENT.finditer(allocation.json()["url"])).group(1)
            for allocation in allocations
            if allocation.request.post_data_json["template"] in templates
        }
        page.unroute(SAMPLE_DOCUMENT)
        for each in held:
            match_2 = SAMPLE_DOCUMENT.search(each.request.url)
            assert match_2 is not None
            if match_2.group(1) in broken:
                each.fulfill(**NOT_LEAF)
            else:
                each.continue_()

    return page, release


def test_a_sample_counts_each_document_its_frame_loads(browser, serve):
    """A sample's child counts as arrived only once its own samples have, so the page
    holding it reads as arriving until then. A departure to a page that is not Leaf's
    ends the count of the document that left, whose inner sample never comes. Reset
    begins a document the page counts as arriving until it, and the samples inside
    it, have arrived."""
    page, _ = held_sample_page(browser, serve, NESTED, hold_first=False)
    expect(page.locator("#outer")).to_have_attribute("data-lf-load-state", "ready")
    child = page.locator("#outer iframe").content_frame
    expect(child.locator("body")).to_have_attribute("data-lf-presented", "1")
    assert readiness(page) == "arrived"
    child.locator("#leave").click()
    wait_until_ready(page)

    # The departed document's inner sample is never answered; from here every sample
    # document waits until the step releases it. Each new document starts with its
    # admission.
    page.unroute(SAMPLE_DOCUMENT)
    admissions = []
    page.on(
        "request",
        lambda request: request.method == "HEAD" and admissions.append(request),
    )

    held = []
    page.route(SAMPLE_DOCUMENT, lambda route: held.append(route))
    page.locator("#outer").get_by_role("button", name="Reset").click()
    holding(page, admissions, 1, "the new document's sample admission")
    assert readiness(page) == "arrived"
    page.unroute(SAMPLE_DOCUMENT)
    for each in held:
        each.continue_()
    wait_until_ready(page)


def test_a_chart_in_a_sample_off_screen_waits_for_the_reader_and_a_check_shows_it(
    browser, serve
):
    """A chart in a sample out of view can draw only once its frame shows: a window
    sample in a box scrolled away from it waits to load, and Chromium gives a loaded
    frame's page no rendering while the frame is off screen, as the block sample's is
    below the window (Firefox renders it, so there that chart has drawn). The page
    reads as ready without it: at once for a window sample, and for a block sample
    once the deadline on its height passes (host/sample.js, `SIZING_MS`). A check that
    reads every document the page can show brings each such frame into view, a
    sample's own samples included, waits for its chart, and puts back every box it
    scrolled, leaving nothing to move after it returns. One a scroll can't show, as in
    a box clipped to nothing, stays as the page has it, still loading where its engine
    gives it no rendering."""
    chart = (
        '<lf-chart id="line" data-height="120"><pre>'
        '{ariaLabel: "A rising line", marks: [Plot.lineY([1, 3, 2, 4])]}'
        "</pre></lf-chart>"
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    page.goto(
        serve(
            leaf_page(
                "Charts",
                "<h1>Charts</h1>"
                + live_sample("shown", " window", chart)
                + '<div id="box" style="height: 200px; overflow: auto">'
                + '<div style="height: 1200px"></div>'
                + live_sample("boxed", " window", chart)
                + "</div>"
                + '<div style="max-height: 0; overflow: hidden">'
                + live_sample("clipped", " window", chart)
                + "</div>"
                + live_sample("block", "", chart)
                + '<div style="height: 900px"></div>'
                + live_sample(
                    "outer",
                    "",
                    '<div style="height: 1600px"></div>'
                    + live_sample("inner", " window", chart),
                ),
            )
        )
    )

    def drawn(*samples):
        frame = page
        for sample in samples:
            frame = frame.locator(f"#{sample} iframe").content_frame
        return frame.locator("lf-chart[data-lf-rendered]").count()

    wait_until_ready(page)
    assert (drawn("shown"), drawn("boxed")) == (1, 0)
    clipped = page.locator("#clipped")
    unshown = clipped.get_attribute("data-lf-load-state")
    start_near_work(page)
    assert (drawn("boxed"), drawn("block"), drawn("outer", "inner")) == (1, 1, 1)
    assert clipped.get_attribute("data-lf-load-state") == unshown
    places = """() => [scrollY, document.querySelector('#box').scrollTop,
        document.querySelector('#outer iframe').getBoundingClientRect().height]"""
    after = page.evaluate(places)
    assert after[:2] == [0, 0]
    rendered(page)
    assert page.evaluate(places) == after


def test_a_sample_reached_while_loading_holds_growth_the_reader_did_not_cause(
    browser, serve
):
    """A block sample below the window but near it starts loading before the reader
    reaches it, and the page presents and takes keys without it, reading as arriving
    until it has. A reader who scrolls
    to it while it loads sees its frame keep its loading height as the child arrives,
    so what follows stays put, until the frame leaves their sight or the tab is
    hidden. A wheel over the frame scrolls past it and claims nothing. Once they click
    inside it, its growth is theirs: a disclosure they open, and growth the child makes
    of its own accord afterwards, apply at once.

    The inner window sample, in view in the child, keeps the child arriving until the
    final step, which checks that completing arrival does not release later
    unsolicited growth."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    passing = set()

    def hold(request_route):
        match_3 = SAMPLE_DOCUMENT.search(request_route.request.url)
        assert match_3 is not None
        if match_3.group(1) in passing:
            request_route.continue_()
        else:
            held.append(request_route)

    page.route(SAMPLE_DOCUMENT, hold)
    page.goto(
        serve(
            leaf_page(
                "Sample gesture",
                # Half a window below the window's foot, within a window of it.
                '<h1>Containing page</h1><div style="height: 150vh"></div>'
                + live_sample(
                    "practice",
                    content='<p id="top">Practice</p>'
                    + live_sample("inner", " window", "<p>Inner</p>")
                    + '<details id="more"><summary>More</summary>'
                    '<div style="height: 400px"></div></details>'
                    '<div id="room" style="height: 1200px"></div>',
                )
                + "<p><button id=after>After the sample</button></p>"
                '<div style="height: 300vh"></div>',
            )
        ),
        wait_until="commit",
    )
    holding(page, held, 1, "the sample's document")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    assert readiness(page) == "arrived"
    frame = page.locator("#practice iframe")
    frame.scroll_into_view_if_needed()
    loading = frame.bounding_box()["height"]
    after = page.locator("#after").bounding_box()
    # The sample's document goes on; the inner sample's, once asked for, waits.
    first = held.pop(0)
    match_4 = SAMPLE_DOCUMENT.search(first.request.url)
    assert match_4 is not None
    passing.add(match_4.group(1))
    first.continue_()
    expect(page.locator("#practice .lf-sample-status")).to_have_text("")
    holding(page, held, 1, "the inner sample's document")
    assert frame.bounding_box()["height"] == loading
    assert page.locator("#after").bounding_box() == after

    child = frame.content_frame
    child_document = frame.element_handle().content_frame()
    height = "frame => frame.clientHeight"
    body = "body => Math.ceil(body.getBoundingClientRect().height)"

    def grows_to(expected):
        page.wait_for_function(
            "h => document.querySelector('#practice iframe').clientHeight === h",
            arg=expected,
        )

    def child_grows(room):
        child.locator("#room").evaluate(
            f"room => {{ room.style.height = '{room}px'; }}"
        )
        return child.locator("body").evaluate(body)

    def child_grows_unseen(room):
        before = frame.evaluate(height)
        child_grows(room)
        rendered(child_document)
        rendered(page)
        assert frame.evaluate(height) == before

    child_grows_unseen(1400)
    # Off the frame, so the wheel is the containing page's alone.
    assert page.evaluate("!document.elementFromPoint(5, 450).closest('lf-sample')")
    page.mouse.move(5, 450)
    page.mouse.wheel(0, -20000)
    grows_to(child.locator("body").evaluate(body))

    frame.scroll_into_view_if_needed()
    child_grows_unseen(1600)
    # Over the frame, so the child's document hears the wheel too.
    on_frame = frame.bounding_box()
    x, y = on_frame["x"] + 20, max(on_frame["y"], 0) + 20
    assert page.evaluate(
        "([x, y]) => document.elementFromPoint(x, y)?.localName === 'iframe'", [x, y]
    )
    page.mouse.move(x, y)
    before = frame.evaluate(height)
    page.mouse.wheel(0, 40)
    rendered(child_document)
    rendered(page)
    assert frame.evaluate(height) == before
    page.evaluate("""() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true, get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    grows_to(child.locator("body").evaluate(body))
    page.evaluate("""() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    # The reading resumes once the returning page's first refreshed reading lands.
    startup_hosting.reading_is_continuous.wait(page)

    page.unroute(SAMPLE_DOCUMENT)
    for each in held:
        each.continue_()
    wait_until_ready(page)
    child_grows_unseen(1800)
    child.locator("#more > summary").click()
    expect(child.locator("#more")).to_have_attribute("open", "")
    grows_to(child.locator("body").evaluate(body))
    grows_to(child_grows(2000))


def test_a_sample_starts_its_page_as_it_nears_the_window(browser, serve):
    """A live sample far below the window, or in a closed disclosure, loads nothing,
    and the page reads ready while the sample remains idle. Scrolled to within a
    window's height of the window, it starts before the reader sees it, so by the time
    they reach it the frame stands at its child's height. Opening the disclosure starts
    the sample in it."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    allocated = []
    page.on(
        "request",
        lambda request: (
            request.method == "POST"
            and request.url.endswith("/api/samples")
            and allocated.append(request.post_data_json["template"])
        ),
    )
    page.goto(
        serve(
            leaf_page(
                "Samples far down",
                '<h1>Containing page</h1><div style="height: 400vh"></div>'
                + live_sample(
                    "far", content='<p>Far</p><div style="height: 700px"></div>'
                )
                + '<details id="fold"><summary>More</summary>'
                + live_sample("folded")
                + '</details><div style="height: 400vh"></div>'
                + live_sample("last"),
            )
        )
    )
    wait_until_ready(page)
    assert allocated == []
    expect(page.locator("#last")).to_have_attribute("data-lf-load-state", "idle")

    far = page.locator("#far iframe")
    # Half a window below the window's foot.
    page.evaluate(
        """() => scrollBy(0, document.querySelector('#far iframe')
            .getBoundingClientRect().top - 1.5 * innerHeight)"""
    )
    expect(page.locator("#far")).to_have_attribute("data-lf-load-state", "ready")
    assert allocated == ["far-source"]
    drawn = far.content_frame.locator("body").evaluate(
        "body => Math.ceil(body.getBoundingClientRect().height)"
    )
    assert drawn > 700
    far.scroll_into_view_if_needed()
    assert far.evaluate("frame => frame.clientHeight") == drawn

    page.locator("#fold > summary").click()
    expect(page.locator("#folded")).to_have_attribute("data-lf-load-state", "ready")
    assert allocated == ["far-source", "folded-source"]


def test_a_reader_who_looks_away_from_a_sample_they_were_shown_lets_the_page_go_on(
    browser, serve
):
    """A sample the reader sees as it starts holds what showed it, the page's
    presentation or the jump that brought it into view, until the frame fits its page.
    Once the reader scrolls past the frame its fit moves nothing they see, so the page
    presents and settles while its page still loads, as it must in Chromium, where a
    chart's page gets no rendering while its frame is off screen."""
    chart = (
        '<lf-chart id="line" data-height="120"><pre>'
        '{ariaLabel: "A rising line", marks: [Plot.lineY([1, 3, 2, 4])]}'
        "</pre></lf-chart>"
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    page.route(SAMPLE_REGISTRY, lambda request_route: held.append(request_route))
    page.goto(
        serve(
            leaf_page(
                "Charts",
                "<h1>Charts</h1>"
                + live_sample("first", "", chart)
                + '<div id="middle" style="height: 400vh"></div>'
                + live_sample("jumped", "", chart)
                + '<div style="height: 400vh"></div>',
            )
        ),
        wait_until="commit",
    )
    holding(page, held, 1, "the first sample's registry")
    page.locator("#jumped").evaluate("sample => sample.scrollIntoView()")
    holding(page, held, 2, "the jumped-to sample's registry")
    page.locator("#middle").evaluate("middle => middle.scrollIntoView()")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    rendered(page)
    page.unroute(SAMPLE_REGISTRY)
    for each in held:
        each.continue_()


def test_a_reset_sample_has_drawn_its_new_page_once_the_page_reads_arrived(
    browser, serve
):
    """A sample the reader resets in view draws its new page's arrival, Reset
    available again and its status clear, before the page reads arrived."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Sample reset", "<h1>Containing page</h1>" + live_sample("practice")
            )
        ),
    )
    allocated = []
    page.on(
        "request",
        lambda request: (
            request.method == "POST"
            and request.url.endswith("/api/samples")
            and allocated.append(request)
        ),
    )
    sample = page.locator("#practice")
    sample.get_by_role("button", name="Reset").click()
    wait_until_ready(page)
    drawn = sample.evaluate("""sample => [
        sample.querySelector('.lf-sample-action').getAttribute('aria-disabled'),
        sample.querySelector('.lf-sample-status').textContent]""")
    assert len(allocated) == 1
    assert drawn == [None, ""]


@pytest.mark.parametrize("clipboard_allowed", [True, False], ids=["allowed", "denied"])
def test_antigravity_sidecar_delegates_clipboard_write_to_embedded_page_only(
    chromium_browser, serve, clipboard_allowed
):
    """The cross-origin sidecar delegates clipboard access to the page and a nested
    sample remains isolated. A code block's Copy reports the outcome
    of one write attempt, including when permissions policy denies the write.
    Antigravity's desktop app draws the sidecar in Chromium, and the delegation is
    Chromium's permissions policy, which Firefox implements no `clipboard-write` of, so
    this runs in Chromium alone."""
    source = leaf_page(
        "Sidecar clipboard",
        """<h1 id="h">Sidecar clipboard</h1>
<lf-group id="demo-group" label="Demo">
  <h2 id="demo-h">Demo</h2>
  <lf-code id="demo"><pre>mode: canary</pre></lf-code>
</lf-group>
<lf-sample id="nested" label="Nested sample">
  <template id="nested-source" data-sample>
    <h1>Sample</h1><p>No clipboard access here.</p>
  </template>
</lf-sample>""",
    )
    embedded_url = live_url(serve(source))
    sidecar_dir = PLUGIN_ROOT / "sidecars" / "leaf"
    snapshot = {
        "conversationId": "conv-1",
        "etag": "etag-1",
        "pages": [
            {
                "page": str(serve.page_dir),
                "title": "Sidecar clipboard",
                "url": embedded_url,
                "embed_url": embedded_url,
                "questions": 1,
                "threads": {"open": 0, "unread": 0},
                "harness": "antigravity",
                "claim_session": "conv-1",
                "session_name": "Test",
                "session_alive": True,
            }
        ],
        "otherPages": [],
    }
    static_types = {
        "/": ("index.html", "text/html; charset=utf-8"),
        "/app.js": ("app.js", "application/javascript; charset=utf-8"),
        "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    }

    class SidecarHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/api/pages":
                body = json.dumps(snapshot).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
                return
            entry = static_types.get(path)
            if entry is None:
                self.send_error(404)
                return
            filename, content_type = entry
            body = (sidecar_dir / filename).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            if path == "/" and not clipboard_allowed:
                self.send_header("Permissions-Policy", "clipboard-write=()")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), SidecarHandler)
    with running_http_server(httpd):
        sidecar_port = httpd.server_address[1]
        context = allow_clipboard(
            chromium_browser.new_context(
                viewport={"width": 1200, "height": 900},
            )
        )
        page = context.new_page()
        watched(page)
        # Load the sidecar on `localhost` while the embedded Leaf page runs on
        # `127.0.0.1:<other-port>`, matching Chromium's cross-origin iframe boundary.
        page.goto(f"http://localhost:{sidecar_port}/?conversationId=conv-1")
        frame_el = page.locator("#frame")
        expect(frame_el).to_be_visible()
        child = frame_el.element_handle().content_frame()
        wait_until_ready(child)

        child.evaluate("""() => {
          window.clipboardWrites = [];
          const writeText = Clipboard.prototype.writeText;
          Clipboard.prototype.writeText = function (value) {
            window.clipboardWrites.push(value);
            return writeText.call(this, value);
          };
        }""")
        copy = child.locator("#demo").get_by_role("button", name="Copy code")
        copy.focus()

        copy_outcomes.hear(copy)
        words = "mode: canary"
        if clipboard_allowed:
            page.keyboard.press("Enter")
            expect(
                child.get_by_role("region", name="Leaf").get_by_text(
                    "Code copied", exact=True
                )
            ).to_be_visible()
            assert page.evaluate("navigator.clipboard.readText()") == words
        else:
            copy.click()
            consume_browser_errors(
                page, "Permissions policy violation: The Clipboard API"
            )
        copy_outcomes.count.wait(child)
        assert copy_outcomes.labels(child) == [
            "Code copied" if clipboard_allowed else "Unable to copy code"
        ]
        assert child.evaluate("window.clipboardWrites") == [words]
        expect(copy).to_have_accessible_name("Copy code")

        # A nested `<lf-sample>` inside the embedded page keeps its own isolation.
        sample = child.locator("#nested")
        expect(sample).to_have_attribute("data-lf-load-state", "ready")
        grandchild = sample.locator("iframe").element_handle().content_frame()
        assert (
            grandchild.evaluate(
                "document.featurePolicy.allowsFeature('clipboard-write')"
            )
            is False
        )
        # Leave the sidecar before its server stops so its poll loop does not fire
        # during `chromium_browser` fixture teardown.
        page.goto("about:blank")
