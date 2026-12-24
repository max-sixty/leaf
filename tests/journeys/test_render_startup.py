"""Initial presentation, polling, presence, and projected-data tests."""

import json
from datetime import datetime, timedelta
from urllib.parse import urlparse

import pytest
from click.testing import CliRunner
from in_page import render_startup
from interact_support import (
    WIDGET_FIXTURES,
    wait_for,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    live_url,
)
from render_cases_navigation import (
    data_projection_page,
)
from render_harness import (
    FEATURE_GALLERY,
    LONG_PAGE,
    SHOW_AS,
    _traffic,
    allow_clipboard,
    consume_browser_errors,
    copied_text,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_control,
    panel_view,
    select_words,
    sending,
    told,
    write,
)

from leaf.base.state import kernel_protocol
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.serving import reader as reader_model
from leaf.serving.served_state import service as served_state_service
from leaf.source.layer import running_leaf
from leaf.source.page_inputs import page_reading, source_readings
from leaf.source.render_probes import wait_until_ready
from leaf.source.runtime_selection import serving_runtime
from leaf_dev.browser import ticked

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.watch_shifts
def test_the_gallery_embeds_an_ordinary_stamped_page(browser, serve):
    """Authored iframe markup opens a durable version rather than a practice copy."""
    url = live_url(serve(FEATURE_GALLERY))
    page = open_page(browser, url + "#bg-durable-embedding")
    expect(page.locator("#bg-durable-embedding")).to_be_in_viewport()
    page.locator("#bg-durable-frame-open").click()
    frame = page.locator("#bg-durable-frame").element_handle().content_frame()
    wait_until_ready(frame)
    assert urlparse(frame.url).path.endswith("/versions/v2.html")
    expect(frame.locator("#bg-choice-ask h3")).to_have_text(
        "Which map should the sample team carry?"
    )
    open_threads(frame)
    expect(frame.locator(panel_view("threads"))).to_be_visible()
    frame.goto(frame.url)
    wait_until_ready(frame)
    assert urlparse(frame.url).path.endswith("/versions/v2.html")
    expect(frame.locator("#bg-choice-ask h3")).to_have_text(
        "Which map should the sample team carry?"
    )


def test_a_preview_names_its_checkout_and_copies_diagnostics(
    browser, serve, monkeypatch
):
    preview = {
        "example": "triage-board",
        "checkout": "fb77",
        "interaction": "user",
        "started": "2026-08-31T12:00:00+00:00",
        "input": {"source": "triage-board", "authored": "test"},
    }
    context = allow_clipboard(
        browser.new_context(
            viewport={"width": 1200, "height": 900},
        )
    )
    producer = {
        "commit": "26499ea1abcd",
        "dirty": True,
        "committed": (datetime.now().astimezone() - timedelta(days=3)).isoformat(
            timespec="seconds"
        ),
    }

    # Every state answer names the Leaf that composed it, the one the document carries
    # included; this one names a checkout's commit as a preview's Leaf would.
    with monkeypatch.context() as patched:
        patched.setattr(served_state_service, "running_leaf", lambda: producer)
        page = open_page(
            browser,
            serve(leaf_page("Preview", "<h1>Preview</h1>"), preview=preview),
            context=context,
        )
        # About this page, a row of the Leaf menu, shows which preview serves the page,
        # which page it is and which Leaf serves it, and copies each.
        panel_control(page, "inspection").click()
        about = page.get_by_role("dialog", name="About this page", exact=True)
        details = about.get_by_role("region", name="Page details")
        expect(details.locator("dt", has_text="Checkout").locator("+ dd")).to_have_text(
            "fb77"
        )

        def copied(about, block):
            text = copied_text(
                about.get_by_role("button", name=f"Copy {block}", exact=True)
            )
            assert text.startswith(f"{block}\n")
            return text

        shown = copied(about, "Preview")
        assert "example: triage-board" in shown
        assert "checkout: fb77" in shown
        assert "interaction: user" in shown
        shown = copied(about, "Leaf version")
        assert "commit: 26499ea1abcd" in shown
        assert "dirty: true" in shown
        assert f"committed: {producer['committed']}" in shown
        shown = copied(about, "Page version")
        assert "revision: r1" in shown
        assert f"protocol: {kernel_protocol()}" in shown
        assert "?t=" not in shown
        page.close()

    ordinary = open_page(
        browser,
        serve(leaf_page("Ordinary", "<h1>Ordinary</h1>")),
        context=context,
    )
    panel_control(ordinary, "inspection").click()
    about = ordinary.get_by_role("dialog", name="About this page", exact=True)
    expect(about.get_by_label("Leaf version", exact=True)).to_be_visible()
    expect(about.get_by_label("Preview", exact=True)).to_have_count(0)
    shown = copied(about, "Leaf version")
    assert f"runtime: {serving_runtime().identity}" in shown
    for fact in ("commit", "committed"):
        if fact in running_leaf():
            assert f"{fact}: {running_leaf()[fact]}" in shown


def test_more_than_six_live_documents_share_an_origin_without_stalling(browser, serve):
    """Live feeds leave HTTP slots available for startup, gestures and revisions.

    Each visible document holds one news stream, so six visible documents fill an
    HTTP/1.1 origin's six connections, a cost `serving/news.py` accepts. Tabs of one
    window are hidden but for one, and a hidden tab holds no stream, so here every
    view but the one in front is hidden, as tabs the user opened one after another."""
    url = live_url(serve(LONG_PAGE))
    with browser.new_context() as context:
        pages = []
        for _ in range(8):
            if pages:
                pages[-1].evaluate(SHOW_AS, "hidden")
            pages.append(open_page(browser, url, context=context))
        last = pages[-1]
        write(page_comment(last), "All eight views are live.")
        with sending(last, "the eighth view's comment"):
            last.locator(".lf-fp-field .lf-compose-submit").click()
        assert any(
            event.get("text") == "All eight views are live."
            for event in events_model.read_events(serve.page_dir)
        )
        (serve.page_dir / "index.html").write_text(
            LONG_PAGE.replace(">Long<", ">Updated across tabs<")
        )
        for page in pages:
            # Bring each view to the front in turn, as the user switching tabs.
            last.evaluate(SHOW_AS, "hidden")
            page.evaluate(SHOW_AS, "visible")
            told(page)
            expect(page.locator("#t")).to_have_text("Updated across tabs")
            last = page


def test_an_idle_page_keeps_its_dom_and_data_subscriptions_at_rest(browser, serve):
    """An unchanged clock must not render state or redraw an unchanged source.

    Observe mutations over two actual timer ticks instead of imposing a machine-speed
    budget. Clock aging has its own rendered-word test in the projection suite.
    """
    page = open_page(browser, data_projection_page(serve))
    ticked(page)
    page.evaluate(
        """async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const feed = document.querySelector('lf-feed');
          const show = feed.show;
          window.idleDeliveries = 0;
          feed.show = function (snapshot) {
            window.idleDeliveries++;
            return show.call(this, snapshot);
          };
          window.idleMutations = 0;
          window.idleObserver = new MutationObserver(records => window.idleMutations += records.length);
          window.idleObserver.observe(document.documentElement,
            {subtree: true, childList: true, attributes: true, characterData: true});
        }"""
    )
    ticked(page)
    ticked(page)
    assert page.evaluate(
        """() => {
          window.idleObserver.disconnect();
          return {mutations: window.idleMutations, deliveries: window.idleDeliveries};
        }"""
    ) == {"mutations": 0, "deliveries": 0}


def test_failed_clock_paints_do_not_starve_other_widgets_or_restart_polling(
    browser, serve
):
    page = open_page(browser, serve(LONG_PAGE))
    render_startup.draw_clock_paints(page)
    ticked(page)
    assert render_startup.healthy_drew(page) == 1
    told(page)  # Error reports legitimately change the log and cause one state read.
    ticked(page)
    asked = _traffic(page).asked
    render_startup.move_clock_shows(page, 2)
    ticked(page)
    ticked(page)
    assert render_startup.healthy_drew(page) == 2
    assert _traffic(page).asked == asked
    consume_browser_errors(page, "read broke", "paint broke", "async broke")
    errors = [
        e["text"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "error"
    ]
    # Each failure is reported, through whichever route met it: the clock's tick, the
    # element's render boundary, or the page's error handler.
    assert {error.splitlines()[0].rsplit(": ", 1)[-1] for error in errors} == {
        "read broke",
        "paint broke",
        "async broke",
    }
    assert all("\n" in error for error in errors), errors


def test_reader_snapshot_follows_human_tabs_without_changing_the_page(browser, serve):
    """A human tab updates `reader.json` on open, resize, and color-scheme change
    without moving page freshness or triggering extra reads, and `page state` reads
    its `viewed` timestamp."""
    source = leaf_page(
        "View observation",
        '<h1 id="view-heading">Service capacity</h1><p id="body">Current reading.</p>',
    )
    url = serve(source)
    directory = serve.page_dir

    context = browser.new_context(viewport={"width": 1024, "height": 768})
    first = open_page(browser, url, context=context)
    seen = wait_for(
        lambda: reader_model.read_reader(directory),
        bool,
        failure="the human tab never reported its reader snapshot",
    )
    assert seen["viewport"] == {"width": 1024, "height": 768}
    assert seen["color_scheme"] == "light"
    assert seen["user_agent"]
    assert isinstance(seen["viewed"], float)
    file_reading = page_reading(directory)
    source_reading = source_readings(directory)
    asked = _traffic(first).asked

    first.set_viewport_size({"width": 600, "height": 720})
    first.emulate_media(color_scheme="dark")
    changed = wait_for(
        lambda: reader_model.read_reader(directory),
        lambda record: (
            record is not None
            and record["viewport"] == {"width": 600, "height": 720}
            and record["color_scheme"] == "dark"
        ),
        failure="resizing and changing scheme did not update reader.json",
    )
    assert changed["viewed"] >= seen["viewed"]
    assert page_reading(directory) == file_reading
    assert source_readings(directory) == source_reading
    assert _traffic(first).asked == asked

    state = CliRunner().invoke(cli_model.cli, ["page", "state", str(directory)])
    assert state.exit_code == 0, state.output
    assert json.loads(state.output)["viewed"] == changed["viewed"]


def test_bad_shadow_words_after_upgrade_keep_the_page_usable(browser, serve):
    entry = {
        "description": "Late shadow words.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
        "shadow": True,
        "example": '<lf-probe id="probe"></lf-probe>',
    }
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.goto(
        serve(
            leaf_page(
                "Late shadow", '<h1>Late shadow</h1><lf-probe id="probe"></lf-probe>'
            ),
            layer_registry={"lf-probe": entry},
            layer_widgets={
                "lf-probe.js": (WIDGET_FIXTURES / "inner-shadow-stage.js").read_text()
            },
        ),
        wait_until="load",
    )
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    render_startup.read_bare_staged_words(page.locator("lf-probe [data-stage]"))
    assert page.evaluate("document.documentElement.hasAttribute('data-lf-interactive')")
    expect(
        page.get_by_role("status").filter(has_text="Leaf couldn't start")
    ).to_have_count(0)
    consume_browser_errors(page, "staged bare text")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    select_words(page, "h1")
    page.keyboard.press("c")
    write(page_comment(page), "Still usable.")
    expect(page_comment(page)).to_have_js_property("value", "Still usable.")
