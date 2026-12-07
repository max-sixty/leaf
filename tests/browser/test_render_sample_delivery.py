"""Opaque samples use ordinary native delivery and reconnect after a reload."""

import json

import pytest
from journeys.test_render_sample_delivery import sample_records
from playwright.sync_api import expect
from render_harness import (
    consume_browser_errors,
    http_error_console,
    leaf_page,
    open_page,
    reported_browser_errors,
    take_browser_errors,
)


def _expect_sample_ready(sample):
    expect(sample.frame_locator("iframe").locator("body")).to_have_attribute(
        "data-lf-presented", "1"
    )
    expect(sample.locator(".lf-sample-status")).to_have_text("")


def test_a_reload_reapplies_a_sample_thread_target(browser, serve):
    """The sample reapplies a requested view to the next document after a reload."""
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
    child.evaluate("""async () => {
      const {registerSampleCommand} = await window.__lfCheckApi();
      registerSampleCommand('thread', () => {
        window.waitingCommand = true;
        return new Promise(() => {});
      });
    }""")
    page.locator("#show-panel").click()
    child.wait_for_function("window.waitingCommand")
    sample.evaluate("""sample => {
      window.readyAgain = new Promise(resolve =>
        document.addEventListener('lf-sample-ready', event =>
          resolve(event.detail.sample === sample), {once: true}));
    }""")
    with child.expect_navigation(wait_until="domcontentloaded"):
        child.evaluate("location.reload()")
    assert page.evaluate("window.readyAgain") is True
    _expect_sample_ready(sample)
    expect(child.locator(".lf-floating-panel")).to_have_attribute(
        "data-lf-open", "threads"
    )
    assert take_browser_errors(page) == []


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
</lf-sample>""",
            ),
            page_files={
                "startup-fault.js": "function startPractice() { throw new TypeError('Sample startup failed'); } startPractice();"
            },
        ),
        init_script="""document.addEventListener('lf-sample-failed', event => {
          const {sample, failure} = event.detail;
          window.sampleFailure = {target: sample === event.target, failure};
        });""",
    )
    sample = page.locator("#practice")
    expect(sample.locator(".lf-sample-failure")).to_contain_text(
        "Sample startup failed"
    )
    assert page.evaluate("window.sampleFailure") == {
        "target": True,
        "failure": "Sample startup failed",
    }
    records = sample_records(page, serve, wait_phase="failed")
    failure = next(row for row in records if row["phase"] == "failed")
    assert failure["error"]["name"] == "TypeError"
    assert failure["error"]["message"] == "Sample startup failed"
    assert "startPractice" in failure["error"]["stack"]
    assert failure["sample"] in failure["error"]["stack"]
    assert records[-1]["sample"] == failure["sample"]
    consume_browser_errors(page, "Sample startup failed")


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
    child.evaluate("""async () => {
      const module = await window.__lfCheckApi();
      window.sampleIsVisible = () => module.frameVisibility().visible;
      for (const type of ['pagehide', 'pageshow'])
        window.dispatchEvent(new PageTransitionEvent(type, {persisted: true}));
    }""")
    _expect_sample_ready(sample)
    sample.scroll_into_view_if_needed()
    child.wait_for_function("sampleIsVisible()")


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
    assert failure["error"]["name"] == "Error"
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


def test_sample_methods_show_thread_and_reset(browser, serve):
    """`sample.showThread(...)` navigates to a thread on page or panel (including
    repeated calls with the same arguments) and `sample.reset()` allocates a fresh
    sample document without DOM clone-and-replace."""
    history = json.dumps(
        [
            {
                "kind": "comment",
                "id": "question",
                "author": "agent",
                "text": "Review this step.",
                "anchor": {"section": "step"},
            }
        ]
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Sample methods",
                f"""<h1>Sample methods</h1>
<script id="seed" type="application/json">{history}</script>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample data-sample-events="seed">
    <h1 id="title">Practice page</h1>
    <p id="step">Step details.</p>
  </template>
</lf-sample>""",
            )
        ),
    )
    sample = page.locator("#practice")
    expect(sample).to_have_js_property("loadState", "ready")
    child = sample.locator("iframe").element_handle().content_frame()

    # Open thread in the panel via method.
    sample.evaluate("s => s.showThread('question', { surface: 'panel' })")
    panel = child.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-open", "thread")

    # Close the panel and invoke showThread with identical arguments again: must re-open.
    child.locator(".lf-floating-panel .lf-fp-close").click()
    expect(panel).not_to_have_attribute("data-lf-open", "thread")
    sample.evaluate("s => s.showThread('question', { surface: 'panel' })")
    expect(panel).to_have_attribute("data-lf-open", "thread")

    # Clearing with null resets threadTarget cleanly.
    sample.evaluate("s => s.showThread(null)")
    expect(sample).to_have_js_property("threadTarget", None)

    # `sample.reset()` allocates a fresh sample document in place (same host node).
    page.evaluate("""() => {
      window.sampleBefore = document.getElementById('practice');
      window.readyCount = 0;
      document.addEventListener('lf-sample-ready', () => { window.readyCount++; });
    }""")
    sample.evaluate("s => s.reset()")
    page.wait_for_function("window.readyCount === 1")
    expect(sample).to_have_js_property("loadState", "ready")
    assert page.evaluate("window.sampleBefore === document.getElementById('practice')")
    assert take_browser_errors(page) == []
