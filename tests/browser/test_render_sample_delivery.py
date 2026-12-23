"""Opaque samples use ordinary native delivery and reconnect after a reload."""

import re

import pytest
from in_page import frame_visibility
from journeys.test_render_sample_delivery import _expect_sample_ready, sample_records
from playwright.sync_api import expect
from render_harness import (
    consume_browser_errors,
    failed_load,
    leaf_page,
    open_page,
    reported_browser_errors,
)


@pytest.mark.usefixtures("full_trace")
def test_sample_startup_exception_keeps_its_name_stack_and_document(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Child startup failure",
                """
<lf-sample id="practice">
  <template id="practice-source" data-sample>
    <h1>Practice</h1>
    <script defer crossorigin="anonymous" src="/page/startup-fault.js"></script>
  </template>
</lf-sample>
<p id="heard"></p>
<script>
  document.addEventListener("lf-sample-failed", ({ target, detail }) => {
    const heard = document.getElementById("heard");
    heard.dataset.sample = detail.sample === target ? target.id : "";
    heard.textContent = detail.failure;
  });
</script>""",
            ),
            page_files={
                "startup-fault.js": "function startPractice() { throw new TypeError('Sample startup failed'); } startPractice();"
            },
        ),
    )
    sample = page.locator("#practice")
    expect(sample.locator(".lf-sample-failure")).to_contain_text(
        "Sample startup failed"
    )
    expect(sample.locator("iframe")).not_to_have_attribute("src", re.compile(".*"))
    # The page's own script hears the failure from the sample's element, as an author's
    # would (skills/leaf/references/live-samples.md).
    heard = page.locator("#heard")
    expect(heard).to_have_text("Sample startup failed")
    expect(heard).to_have_attribute("data-sample", "practice")
    records = sample_records(page, serve, wait_phase="failed")
    failure = next(row for row in records if row["phase"] == "failed")
    assert failure["error"]["name"] == "TypeError"
    assert failure["error"]["message"] == "Sample startup failed"
    assert "startPractice" in failure["error"]["stack"]
    assert failure["sample"] in failure["error"]["stack"]
    assert records[-1]["sample"] == failure["sample"]
    consume_browser_errors(page, "Sample startup failed")


def test_a_sample_whose_entry_module_fails_to_load_reports_its_failure(browser, serve):
    """A sample whose entry module never loads has no runtime to say so: its bootstrap
    reports the fault across the port, so the host shows the failure rather than
    waiting on a document that never starts, and retires the frame that held it."""
    context = browser.new_context(viewport={"width": 1200, "height": 900})

    def entry(route):
        if route.request.frame.parent_frame is None:
            route.continue_()
        else:
            route.abort()

    context.route("**/leaf.js*", entry)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Failed sample entry",
                """
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>""",
            )
        ),
        context=context,
        upgraded=False,
    )
    sample = page.locator("#practice")
    expect(sample.locator(".lf-sample-failure")).to_contain_text(
        "entry module did not load"
    )
    expect(sample.locator("iframe")).not_to_have_attribute("src", re.compile(".*"))
    consume_browser_errors(
        page, lambda problem: (failed_load(problem) or "").endswith("/leaf.js")
    )


def test_a_sample_its_server_no_longer_holds_comes_back_at_the_next_touch(
    browser, serve
):
    """A server holds its samples in memory, so one that restarts has none, and a
    sample left open would take input that reaches nothing. Pointing at it draws a
    fresh one, which takes a choice."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Forgotten sample",
                """
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample>
    <h1 id="practice-h">Practice page</h1>
    <lf-group id="colour-ask"><h2 id="colour-h">Which colour?</h2>
      <lf-options id="colour">
        <lf-option id="red">Red</lf-option>
        <lf-option id="blue">Blue</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
""",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    frame = sample.locator("iframe")
    first = frame.evaluate("frame => frame.src")
    assert page.request.post(f"{first}api/release", data={}).ok
    child = page.frame_locator("#practice iframe")
    child.locator("#practice-h").hover()
    expect(frame).not_to_have_js_property("src", first)
    _expect_sample_ready(sample)
    with page.expect_response(lambda answer: "/api/event" in answer.url and answer.ok):
        child.locator("#red").click()
    consume_browser_errors(page, "404")


def test_a_sample_promises_to_keep_nothing(browser, serve):
    """A sample starts over when the page around it reloads, so it never says that an
    answer or a comment is saved."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Practice",
                """
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample>
    <h1 id="practice-h">Practice page</h1>
    <p id="words">Words to comment on.</p>
    <lf-group id="colour-ask"><h2 id="colour-h">Which colour?</h2>
      <lf-options id="colour">
        <lf-option id="red">Red</lf-option>
        <lf-option id="blue">Blue</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
""",
            )
        ),
    )
    _expect_sample_ready(page.locator("#practice"))
    child = page.frame_locator("#practice iframe")
    with page.expect_response(lambda answer: "/api/event" in answer.url and answer.ok):
        child.locator("#red").click()
    expect(child.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "placeholder", re.compile(r"^No agent\b(?!;)")
    )
    child.locator("#words").dblclick()
    page.keyboard.press("c")
    page.keyboard.type("A comment here")
    with page.expect_response(lambda answer: "/api/event" in answer.url and answer.ok):
        page.keyboard.press("ControlOrMeta+Enter")
    receipt = child.get_by_text("No agent", exact=True).first
    expect(receipt).to_be_visible()
    expect(child.get_by_text(re.compile("saved"))).to_have_count(0)


def test_full_view_keeps_the_sample_s_room_in_the_page(browser, serve):
    """Full view lifts the sample into a modal window and holds the height it stood at
    in the page, so what follows it doesn't move up beneath the window, and Return to
    page puts it back where it stood."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Held sample",
                """
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
<p id="after">The paragraph after the sample.</p>
""",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    after = page.locator("#after")
    top = after.bounding_box()["y"]
    sample.get_by_role("button", name="Full view", exact=True).click()
    expect(sample.locator("dialog.lf-sample-view")).to_have_js_property("open", True)
    page.wait_for_function(
        "() => document.querySelector('#practice > .lf-sample-view').matches(':modal')"
    )
    assert after.bounding_box()["y"] == pytest.approx(top, abs=1)
    sample.get_by_role("button", name="Return to page", exact=True).click()
    page.wait_for_function(
        "() => !document.querySelector('#practice > .lf-sample-view').matches(':modal')"
    )
    expect(sample.locator("dialog.lf-sample-view")).to_have_js_property("open", True)
    assert after.bounding_box()["y"] == pytest.approx(top, abs=1)


def test_a_page_cache_round_trip_keeps_the_sample_connected(browser, serve):
    """A persisted pagehide in the child is its containing page's, which the page cache
    brings back together with the child and their port: the host keeps the child's
    document and the child keeps watching where it stands. Playwright's browsers keep
    no page cache, so the child is handed the events a cached round trip delivers. The
    sample stands below the window but near it, so it starts unseen."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Cached sample",
                """
<h1>Containing page</h1>
<div style="height: 150vh"></div>
<lf-sample id="practice" label="Practice">
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>
""",
            )
        ),
    )
    sample = page.locator("#practice")
    _expect_sample_ready(sample)
    child = sample.locator("iframe").element_handle().content_frame()
    child.evaluate("""() => {
      for (const type of ['pagehide', 'pageshow'])
        window.dispatchEvent(new PageTransitionEvent(type, {persisted: true}));
    }""")
    _expect_sample_ready(sample)
    sample.scroll_into_view_if_needed()
    frame_visibility.visible_is.wait(child, True)


def test_canceled_native_departure_keeps_fault_reporting(browser, serve):
    """Canceling beforeunload leaves genuine faults owned by the live document."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Canceled departure",
                '<h1>Still here</h1><button id="activate">Activate</button>'
                '<button id="fail">Report a fault</button>',
            )
        ),
    )
    page.locator("#activate").click()
    page.evaluate("""() => {
      window.addEventListener('beforeunload', event => { event.preventDefault(); event.returnValue = ''; });
      document.querySelector('#fail').onclick = () => { throw new Error('live fault after canceled departure'); };
    }""")
    page.once("dialog", lambda dialog: dialog.dismiss())
    with page.expect_event("dialog") as dialog:
        page.evaluate("location.reload()")
    assert dialog.value.type == "beforeunload"
    expect(page.get_by_role("heading", name="Still here")).to_be_visible()
    page.locator("#fail").click()
    reported_browser_errors(
        page,
        "live fault after canceled departure",
        "live fault after canceled departure",
    )
