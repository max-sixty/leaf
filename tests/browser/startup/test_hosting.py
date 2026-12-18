"""Where a page lives beyond its own tab: embedded at its own origin, embedded inside
the Antigravity sidecar, arriving as a live sample in a frame, and published on the
Leaf website."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    hold_routes,
    holding,
    http_error_console,
    is_problem,
    leaf_page,
    open_page,
    panel_control,
    panel_field,
    watched,
)

from leaf.log import event_log as events_model
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import (
    evaluate_probe,
    rendered,
    start_near_work,
    wait_until_ready,
)

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_live_page_embeds_at_its_own_origin_and_cannot_run_its_data(browser, serve):
    """A same-origin frame is an ordinary operable page; data never runs as code."""
    source = leaf_page(
        "Boundaries",
        """<h1 id="h">Boundaries</h1>
<lf-group id="decision" label="Proceed?"><h2 id="decision-h">Proceed?</h2><lf-options id="pick">
<lf-option id="yes">Proceed</lf-option><lf-option id="no">Wait</lf-option>
</lf-options></lf-group>""",
        head="""<script type="module">
window.authoredModuleRan = true;
</script>""",
    )
    page = open_page(browser, live_url(serve(source)))
    page.wait_for_function("() => window.authoredModuleRan === true")
    assert (
        page.evaluate(
            """async () => {
                  try {
                    await import('/api/state');
                    return 'executed';
                  } catch {
                    return 'blocked';
                  }
                }"""
        )
        == "blocked"
    )
    errors = consume_browser_errors(page, 'MIME type of "application/json"')
    assert any(
        is_problem(error, 'MIME type of "application/json"') for error in errors
    ), errors
    page.locator("body").evaluate(
        """(body, url) => {
              const frame = document.createElement('iframe');
              frame.id = 'framed-leaf';
              frame.src = url;
              body.append(frame);
            }""",
        page.url,
    )
    frame = page.frame_locator("#framed-leaf")
    expect(frame.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(frame.locator("#h")).to_have_text("Boundaries")
    frame.locator("#yes").click()
    page.wait_for_function(
        "() => document.querySelector('#yes')?.hasAttribute('selected')"
    )
    assert any(
        event.get("kind") == "action"
        and event.get("widget") == "pick"
        and event.get("detail") == {"value": ["yes"]}
        for event in events_model.read_events(serve.page_dir)
    )


def test_a_website_example_shows_its_public_session_reference(browser, serve):
    url = live_url(
        serve(
            leaf_page("Website reference", "<h1>Website reference</h1>"),
            website_publication={"agent": "Leaf guide"},
        )
    )
    context = browser.new_context(
        viewport={"width": 1200, "height": 900},
        permissions=["clipboard-read", "clipboard-write"],
    )
    page = context.new_page()
    watched(page)

    def identify(response_route):
        response = response_route.fetch()
        response_route.fulfill(
            response=response,
            headers={
                **response.headers,
                "Leaf-Session-Reference": "239383829012",
            },
        )

    page.route("**/api/state*", identify)
    page.goto(url, wait_until="load")
    wait_until_ready(page)
    # The reference is no part of the status the panel's field says; About this page
    # shows it and copies it in one press.
    expect(panel_field(page)).not_to_have_attribute(
        "placeholder", re.compile("239383829012")
    )
    about = about_this_page(page)
    expect(about.get_by_label("Session reference", exact=True)).to_have_text(
        "239383829012"
    )
    about.get_by_role("button", name="Copy Session reference", exact=True).click()
    page.wait_for_function(
        "navigator.clipboard.readText().then(text => text === '239383829012')"
    )


def about_this_page(page):
    """Open About this page from the leaf's menu and return the dialog; it alone shows
    the session reference (panel/page-about.js, the `about` group)."""
    panel_control(page, "inspection").click()
    about = page.get_by_role("dialog", name="About this page", exact=True)
    expect(about).to_be_visible()
    return about


@pytest.mark.parametrize(
    ("response", "status_words", "problem"),
    [
        (
            {"status": 503, "body": ""},
            "Lost the connection — reconnecting",
            http_error_console(503),
        ),
        (
            {"status": 200, "body": "{"},
            "Latest changes not shown",
            "read failed",
        ),
    ],
)
def test_a_website_session_reference_survives_a_failed_first_read(
    browser, serve, response, status_words, problem
):
    url = live_url(serve(leaf_page("Failed website read", "<h1>Still a page</h1>")))
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(
        "**/api/state*",
        lambda route: route.fulfill(
            **response,
            headers={"Leaf-Session-Reference": "239383829012"},
        ),
    )
    try:
        page.goto(url, wait_until="load")
        expect(panel_field(page)).to_have_attribute(
            "placeholder", re.compile(status_words)
        )
        expect(
            about_this_page(page).get_by_label("Session reference", exact=True)
        ).to_have_text("239383829012")
    finally:
        page.close()
    # The route stands for the whole test and the page asks again every two seconds,
    # so what it said is a complete list only once the page is gone.
    consume_browser_errors(page, problem)


SAMPLE_DOCUMENT = re.compile(r"/api/samples/([^/]+)/$")


# A page that does not start Leaf, answered for a sample document to make it fail.
NOT_LEAF = {"status": 200, "content_type": "text/html", "body": "<p>Unavailable</p>"}


def held_sample_page(
    browser, serve, body, *, head="", hold_first=True, documents=1, **options
):
    """A page whose live sample documents wait until `release()`: every sample's when
    `hold_first`, otherwise all but the first sample a page allocates, so an outer
    sample presents while the one inside it waits. `documents` is how many are held
    before this returns. `release(failing)` answers the documents of the samples whose
    element ids `failing` names with a page that does not start Leaf, and lets the
    rest through. `options` go to `new_page`. Returns the page and `release`."""
    page = browser.new_page(viewport={"width": 1200, "height": 900}, **options)
    watched(page)
    held = []
    passing = []
    # Each sample's allocation: its template, posted, and its document, answered.
    allocations = []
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


def readiness(frame):
    """The first stage of readiness the page has yet to state, as the render check reads
    it (`render_probes.OUTSTANDING`), or None once it is ready."""
    stage = frame.evaluate(
        render_probes_model.OUTSTANDING, {"held": None, "through": None}
    )
    return None if stage == "ready" else stage


def live_sample(sample_id, attributes="", content="<p>Practice</p>"):
    return (
        f'<lf-sample id="{sample_id}"{attributes}><template id="{sample_id}-source"'
        f" data-sample>{content}</template></lf-sample>"
    )


# A window sample whose child holds a window sample in view, which starts with the
# child but doesn't hold its presentation, so the child presents while the inner
# sample's document can wait, and a link out of Leaf.
NESTED = (
    '<h1>Containing page</h1><lf-sample id="outer" window>'
    '<template id="outer-source" data-sample><h1>Outer</h1>'
    '<a href="about:blank" id="leave">Leave</a>'
    '<lf-sample id="inner" window><template id="inner-source" data-sample>'
    "<p>Inner</p></template></lf-sample></template></lf-sample>"
)


def test_a_sample_the_reader_would_see_arrive_holds_presentation(browser, serve):
    """A block sample whose growth the reader would see presents with the page, so
    the page's first presented frame already holds it at its child's height. A sample
    whose arrival would not be seen does not hold it
    (`test_a_sample_reached_while_loading_holds_growth_the_reader_did_not_cause`)."""
    page, release = held_sample_page(
        browser, serve, "<h1>Containing page</h1>" + live_sample("practice")
    )
    page.evaluate("""() => {
        document.querySelector('#practice').addEventListener('lf-sample-ready', () => {
            window.presentedAtSampleReady = document.body.hasAttribute('data-lf-presented');
        }, {once: true});
    }""")
    release()
    wait_until_ready(page)
    assert page.evaluate("presentedAtSampleReady") is False


# A sample document's registry, which its upgrade reads after the document loads.
SAMPLE_REGISTRY = re.compile(r"/api/samples/[^/]+/revisions/[^/]+/registry\.json$")

# A board sample whose recorded moves, which its page applies after upgrading, take two
# of the four cards in its taller column to the other, so the page arrives shorter than
# it upgrades.
MOVED_BOARD = (
    '<script id="moves" type="application/json">['
    + ",".join(
        '{"kind": "action", "author": "user", "widget": "board", "verb": "move",'
        f' "detail": {{"unit": "card-{card}", "value": "done", "rank": "{rank}"}}}}'
        for card, rank in ((1, "a"), (2, "b"))
    )
    + "]</script>"
    + live_sample(
        "practice",
        content='<lf-board id="board"><lf-column id="ready" label="Ready">'
        + "".join(
            f'<lf-card id="card-{card}" label="Card {card}">Card {card}</lf-card>'
            for card in range(1, 5)
        )
        + '</lf-column><lf-column id="done" label="Done">'
        '<lf-card id="card-5" label="Card 5">Card 5</lf-card></lf-column></lf-board>',
    ).replace("data-sample>", 'data-sample data-sample-events="moves">')
)


def held_block_sample(browser, serve):
    """A page with `MOVED_BOARD` half a window below the window's foot, within a window
    of it, so it starts off screen, its page loaded and its registry held so that page
    doesn't upgrade. Returns the page, the frame, its page and the held requests."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    page.route(SAMPLE_REGISTRY, lambda request_route: held.append(request_route))
    page.goto(
        serve(
            leaf_page(
                "Sample below",
                '<h1>Containing page</h1><div style="height: 150vh"></div>'
                + MOVED_BOARD
                + "<p id=after>After the sample</p>",
            )
        ),
        wait_until="commit",
    )
    holding(page, held, 1, "the sample's registry")
    frame = page.locator("#practice iframe")
    child = frame.element_handle().content_frame()
    assert child is not None
    child.wait_for_load_state("load")
    rendered(page)
    return page, frame, child, held


def test_a_block_sample_out_of_view_keeps_the_page_arriving_until_it_has_its_height(
    browser, serve
):
    """A block sample that starts just below the window takes its page's height as that
    page arrives, moving what follows it, so the containing page reads as arriving
    until then though the frame is off screen, and a reader that waits for the page
    finds the frame at the height the page arrived at, not the one it upgraded at."""
    page, frame, child, held = held_block_sample(browser, serve)
    assert readiness(page) == "arrived"
    page.unroute(SAMPLE_REGISTRY)
    for each in held:
        each.continue_()
    wait_until_ready(page)
    body = "() => Math.ceil(document.body.getBoundingClientRect().height)"
    assert frame.evaluate("frame => frame.clientHeight") == child.evaluate(body)


def test_a_check_asking_for_near_work_takes_over_a_block_sample_s_wait(browser, serve):
    """A check that asks for all near work brings each frame whose page the containing
    page stopped counting into view itself (`start_near_work`), so once it asks, the
    page stops waiting for an off-screen block sample's height and marks its frame for
    the check."""
    page, frame, _, held = held_block_sample(browser, serve)
    evaluate_probe(page, "startNearWork")
    rendered(page)
    assert readiness(page) is None
    assert frame.evaluate("frame => frame.hasAttribute('data-lf-unseen')")
    page.unroute(SAMPLE_REGISTRY)
    for each in held:
        each.continue_()


@pytest.mark.parametrize(
    "holder",
    [
        '<lf-tabs id="tabs"><lf-tab id="first" label="First"><p>First</p></lf-tab>'
        '<lf-tab id="second" label="Second">{}</lf-tab></lf-tabs>',
        '<div style="max-height: 0; overflow: hidden">{}</div>',
    ],
    ids=["shut-tab", "clipped"],
)
def test_a_check_waits_for_the_page_of_a_sample_no_scroll_can_show(
    browser, serve, holder, monkeypatch
):
    """A check reads the containing page only once each sample page it started has
    arrived, including one that no scroll can show: in a shut tab, which gives its
    frame no box, or in a box clipped to nothing, which no scroll brings into view. The
    containing page stops counting such a sample's page once the browser reads its
    frame as out of sight, and that page's upgrade still redraws the sample's status,
    so a check that read the containing page before it read a page still changing.

    The sample's page can't upgrade until the check waits for that page itself: its
    registry is held until then."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    waited = []

    def waiting(target, *args, **kwargs):
        # The sample's page is a frame; the containing page is a page.
        if getattr(target, "parent_frame", None) is not None:
            waited.append(target)
            while held:
                held.pop().continue_()
        return wait_until_ready(target, *args, **kwargs)

    monkeypatch.setattr(render_probes_model, "wait_until_ready", waiting)
    with hold_routes(page, SAMPLE_REGISTRY) as held:
        page.goto(
            serve(
                leaf_page(
                    "Unshown sample",
                    "<h1>Containing page</h1>"
                    + holder.format(live_sample("practice", " window")),
                )
            )
        )
        start_near_work(page)
    assert waited, "the check never waited for the sample's page"
    assert page.locator("#practice").get_attribute("data-lf-load-state") == "ready"
    frame = page.locator("#practice iframe")
    assert not frame.evaluate("frame => frame.hasAttribute('data-lf-unseen')")


def test_a_narrow_window_samples_status_keeps_its_row_as_it_arrives_or_fails(
    browser, serve
):
    """A narrow window sample's status row keeps its size whatever it says, so
    neither the frame nor what follows moves when "Loading sample…" clears or a
    failure too long for the row replaces it, open or shut. The reader opens the
    failure to read it whole by Tab and Enter or by a press. At a mouse the row is a
    line high, so any growth of it shows."""
    page, release = held_sample_page(
        browser,
        serve,
        "<h1>Containing page</h1>"
        + live_sample("broken", " window")
        + live_sample("practice", " window")
        + "<p><button id=after>After the samples</button></p>",
        head="<style>#broken, #practice { width: 180px }</style>",
        documents=2,
    )
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator(".lf-sample-status")).to_have_text(["Loading sample…"] * 2)
    places = """() => ['#broken iframe', '#practice iframe', '#after'].map(selector => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return [box.left, box.top + scrollY, box.width, box.height];
    })"""
    before = page.evaluate(places)
    release(failing={"broken"})
    status = page.locator("#broken .lf-sample-status")
    summary = status.locator("details > summary")
    expect(summary).to_have_text("The sample document did not start Leaf")
    wait_until_ready(page)
    expect(page.locator("#practice .lf-sample-status")).to_have_text("")
    assert page.evaluate(places) == before
    clipped = "summary => summary.scrollWidth > summary.clientWidth"
    assert summary.evaluate(clipped)

    page.locator("#broken").get_by_role("button", name="Full view").focus()
    page.keyboard.press("Tab")
    expect(summary).to_be_focused()
    page.keyboard.press("Enter")
    expect(status.locator("details")).to_have_attribute("open", "")
    assert not summary.evaluate(clipped)
    assert page.evaluate(places) == before

    summary.click()
    expect(status.locator("details")).not_to_have_attribute("open", "")
    summary.click()
    expect(status.locator("details")).to_have_attribute("open", "")
    assert not summary.evaluate(clipped)
    assert page.evaluate(places) == before


# Hold each command the page sends a sample's document over the private port the
# host publishes on the entry script (host/sample.js, `connect`), so the document's own
# arrival lands before any answer: `heldCommands` sends them on.
HOLD_COMMANDS = """entry => {
  window.heldCommands = [];
  const binding = Object.getOwnPropertyDescriptor(
    HTMLScriptElement.prototype, 'lfDocumentPort');
  Object.defineProperty(entry, 'lfDocumentPort', {
    configurable: true,
    get() { return binding.get.call(this); },
    set(port) {
      binding.set.call(this, port);
      const post = port.postMessage;
      port.postMessage = function (message, ...rest) {
        if (message?.method === undefined) return post.call(this, message, ...rest);
        heldCommands.push(() => post.call(this, message, ...rest));
      };
    },
  });
}"""
