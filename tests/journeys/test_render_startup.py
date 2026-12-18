"""Initial presentation, polling, presence, and projected-data tests."""

import json
import re
from datetime import datetime, timedelta
from urllib.parse import urlparse

import pytest
from click.testing import CliRunner
from interact_support import (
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
    ChromiumSays,
    _traffic,
    allow_clipboard,
    consume_browser_errors,
    holding,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_control,
    panel_view,
    refuse,
    round_trip,
    select_words,
    sending,
    ticked,
    told,
    watched,
    write,
)

from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.serving import reader as reader_model
from leaf.source.layer import served_layer
from leaf.source.page_inputs import page_reading, source_readings
from leaf.source.render_probes import rendered, wait_until_ready
from leaf.source.vocabulary import load_registry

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
    assert urlparse(frame.url).path == "/versions/v2.html"
    expect(frame.locator("#bg-choice-ask h3")).to_have_text(
        "Which map should the sample team carry?"
    )
    open_threads(frame)
    expect(frame.locator(panel_view("threads"))).to_be_visible()
    frame.goto(frame.url)
    wait_until_ready(frame)
    assert urlparse(frame.url).path == "/versions/v2.html"
    expect(frame.locator("#bg-choice-ask h3")).to_have_text(
        "Which map should the sample team carry?"
    )


def test_a_preview_names_its_checkout_and_copies_diagnostics(browser, serve):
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

    def provenance(route):
        response = route.fetch()
        reading = response.json()
        reading["layer"]["producer"] = producer
        route.fulfill(response=response, json=reading)

    context.route("**/api/state*", provenance)
    page = open_page(
        browser,
        serve(leaf_page("Preview", "<h1>Preview</h1>"), preview=preview),
        context=context,
    )
    # About this page, a row of the leaf's menu, shows the preview's diagnostics and
    # copies them.
    panel_control(page, "inspection").click()
    about = page.get_by_role("dialog", name="About this page", exact=True)
    details = about.get_by_role("region", name="Page details")
    expect(details.locator("dt", has_text="Checkout").locator("+ dd")).to_have_text(
        "fb77"
    )
    about.get_by_role("button", name="Copy Preview diagnostics", exact=True).click()
    page.wait_for_function(
        "navigator.clipboard.readText().then(text => text.startsWith('Leaf preview'))"
    )
    diagnostics = page.evaluate("() => navigator.clipboard.readText()")
    assert "example: triage-board" in diagnostics
    assert "checkout: fb77" in diagnostics
    assert "interaction: user" in diagnostics
    assert "commit: 26499ea1abcd" in diagnostics
    assert "dirty: true" in diagnostics
    assert f"committed: {producer['committed']}" in diagnostics
    assert "layer generation:" in diagnostics
    assert "layer fingerprint: sha256:" in diagnostics
    assert "revision: 1" in diagnostics
    assert "event sequence: 1" in diagnostics
    assert "?t=" not in diagnostics
    page.close()

    context.unroute("**/api/state*", provenance)
    ordinary = open_page(
        browser,
        serve(leaf_page("Ordinary", "<h1>Ordinary</h1>")),
        context=context,
    )
    panel_control(ordinary, "inspection").click()
    about = ordinary.get_by_role("dialog", name="About this page", exact=True)
    version = about.get_by_label("Leaf version", exact=True)
    expect(version).to_be_visible()
    expect(about.get_by_label("Preview diagnostics", exact=True)).to_have_count(0)
    layer = served_layer(load_registry(serve.page_dir)["$layer"], serve.page_dir)
    producer = layer.get("producer", {})
    about.get_by_role("button", name="Copy Leaf version", exact=True).click()
    ordinary.wait_for_function(
        "navigator.clipboard.readText().then(text => text.startsWith('Leaf layer'))"
    )
    diagnostics = ordinary.evaluate("() => navigator.clipboard.readText()")
    assert f"fingerprint: {layer['fingerprint']}" in diagnostics
    if producer.get("commit"):
        assert f"commit: {producer['commit']}" in diagnostics
    if producer.get("committed"):
        assert f"committed: {producer['committed']}" in diagnostics


def test_more_than_six_live_documents_share_an_origin_without_stalling(browser, serve):
    """Live feeds leave HTTP slots available for startup, gestures and revisions."""
    url = live_url(serve(LONG_PAGE))
    with browser.new_context() as context:
        pages = [open_page(browser, url, context=context) for _ in range(8)]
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
            told(page)
            expect(page.locator("#t")).to_have_text("Updated across tabs")


@pytest.mark.parametrize("answer", ["ready", "offline"])
def test_slow_history_keeps_decisions_safe_and_status_honest(browser, serve, answer):
    """Presentation is not a state answer; every Decision route needs the same reading."""
    source = leaf_page(
        "Slow decision",
        '<h1>Slow decision</h1><lf-group id="decision" label="Proceed?"><h2 id="decision-h">Proceed?</h2>'
        '<lf-options id="pick"><lf-option id="yes">Proceed</lf-option>'
        '<lf-option id="no">Wait</lf-option></lf-options></lf-group>',
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    posts = []
    page.route("**/api/state*", lambda route: held.append(route))
    page.on(
        "request",
        lambda request: (
            posts.append(request.post_data_json)
            if request.url.endswith("/api/event")
            and request.post_data_json["kind"] == "action"
            else None
        ),
    )
    page.goto(serve(source), wait_until="load")
    holding(page, held, 1, "the unanswered private-state read")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    # Cross ten seconds with a read still in flight: a presentation deadline there
    # would invent an offline answer and release choices.
    page.wait_for_function("performance.now() > 11_000")
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", "Menu · Loading comments and choices…"
    )
    assert len(held) == 1
    if answer == "ready":
        # An ordinary error in a usable page must not start recovery that could
        # reload the document and discard an early comment while history waits.
        with page.expect_event("pageerror"):
            page.evaluate(
                "setTimeout(() => { throw new Error('post-upgrade fault'); })"
            )
        # The fault has met the page's error handlers, and what they decided is drawn.
        rendered(page)
        expect(page.locator("html")).not_to_have_attribute("data-lf-startup-error")
        expect(page.get_by_text("Leaf couldn't start", exact=False)).to_have_count(0)
        consume_browser_errors(page, "post-upgrade fault")
    first = page.locator("#pick .lf-pick").first
    second = page.locator("#pick .lf-pick").nth(1)
    expect(first).to_have_attribute("aria-disabled", "true")
    first.focus()
    page.keyboard.press("Space")
    second.dispatch_event("click")
    page.keyboard.press("1")
    expect(page.locator("#yes")).not_to_have_attribute("selected", "")
    expect(page.locator("#no")).not_to_have_attribute("selected", "")
    assert posts == []
    page.unroute("**/api/state*")
    if answer == "offline":
        page.route("**/api/state*", refuse)
        for route in held:
            refuse(route)
        expect(page.locator(".lf-fp-leaf")).to_have_attribute(
            "aria-label", re.compile("Lost the connection")
        )
        expect(first).to_have_attribute("aria-disabled", "true")
        first.focus()
        page.keyboard.press("1")
        page.keyboard.press("Space")
        second.dispatch_event("click")
        expect(page.locator("#yes")).not_to_have_attribute("selected", "")
        expect(page.locator("#no")).not_to_have_attribute("selected", "")
        assert posts == []
        page.unroute("**/api/state*")
        wait_until_ready(page)
        first.focus()
        page.keyboard.press("1")
    else:
        for route in held:
            route.continue_()
        wait_until_ready(page)
        first.focus()
        page.keyboard.press("1")
    expect(page.locator("#yes")).to_have_attribute("selected", "")
    round_trip(page)
    assert len(posts) == 1, "the digit should send exactly once"
    first.focus()
    page.keyboard.press("Space")
    round_trip(page)
    second.click()
    round_trip(page)
    assert [post["detail"] for post in posts] == [
        {"value": ["yes"]},
        {"value": []},
        {"value": ["no"]},
    ]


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
    page.evaluate(
        """async () => {
          const {failSoft} = await window.__lfLibImport('failure.js');
          const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
          window.clockVersion = 0;
          // Each draws as the page's clock ticks, where what it shows has moved; a read
          // that breaks reaches the page's error handler, a paint that breaks the
          // element's render boundary, and work that breaks later its pending task.
          const clockPaint = (paint) =>
            class extends HTMLElement {
              #drawn = null;
              #stop = null;
              #paint = () => {
                if (this.#drawn === window.clockVersion) return;
                this.#drawn = window.clockVersion;
                paint(this);
              };
              connectedCallback() {
                this.#paint();
                void window.__lfCheckApi().then(({ onClockTick }) => {
                  if (this.isConnected) this.#stop = onClockTick(this.#paint);
                });
              }
              disconnectedCallback() {
                this.#stop?.();
                this.#stop = null;
              }
            };
          customElements.define('lf-clock-read', clockPaint(() => {
            if (window.clockVersion) throw new Error('read broke');
          }));
          customElements.define('lf-clock-paint', clockPaint((element) => {
            if (window.clockVersion) failSoft(element, new Error('paint broke'));
          }));
          customElements.define('lf-clock-async', clockPaint((element) => {
            if (!window.clockVersion) return;
            const work = Promise.resolve().then(() => {
              throw new Error('async broke');
            });
            element.dispatchEvent(new PendingTaskEvent(
              work.then(() => undefined, (error) => failSoft(element, error)),
            ));
          }));
          customElements.define('lf-clock-healthy', clockPaint(() => {
            window.healthyClock = window.clockVersion;
          }));
          for (const stage of ['read', 'paint', 'async', 'healthy'])
            document.body.append(document.createElement(`lf-clock-${stage}`));
          window.clockVersion = 1;
        }"""
    )
    ticked(page)
    assert page.evaluate("window.healthyClock") == 1
    told(page)  # Error reports legitimately change the log and cause one state read.
    ticked(page)
    asked = _traffic(page).asked
    page.evaluate("window.clockVersion = 2")
    ticked(page)
    ticked(page)
    assert page.evaluate("window.healthyClock") == 2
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
    context.add_init_script(
        "Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false})"
    )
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
    widget = """import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';
const StageProbe = Mount.make('StageProbe', {}, (node) =>
  Effect.sync(() => {
    const p = document.createElement('p');
    p.textContent = 'Good words';
    shadowStage(node, [p]);
    return Component.noop;
  }),
);
const Probe = Html.component({
  name: 'lf-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.attr('data-stage', '').onMount(StageProbe()))),
});
export default defineWidget('lf-probe', Probe);"""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    held = []
    page.route("**/api/state*", lambda r: held.append(r))
    page.goto(
        serve(
            leaf_page(
                "Late shadow", '<h1>Late shadow</h1><lf-probe id="probe"></lf-probe>'
            ),
            layer_registry={"lf-probe": entry},
            layer_widgets={"lf-probe.js": widget},
        ),
        wait_until="load",
    )
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    page.evaluate(
        """async()=>{const stage=document.querySelector('lf-probe [data-stage]');stage.shadowRoot.append(document.createTextNode('Broken author words'));const {textNodesUnder}=await window.__lfCheckApi();[...textNodesUnder(document.body)];}"""
    )
    assert page.evaluate("document.documentElement.hasAttribute('data-lf-interactive')")
    expect(
        page.get_by_role("status").filter(has_text="Leaf couldn't start")
    ).to_have_count(0)
    consume_browser_errors(page, "staged bare text")
    page.unroute("**/api/state*")
    for r in held:
        r.continue_()
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    select_words(page, "h1")
    page.keyboard.press("c")
    write(page_comment(page), "Still usable.")
    expect(page_comment(page)).to_have_js_property("value", "Still usable.")


# Each answer and each focus once: which answer arrives and where focus stood are
# independent facts, and the anchored comment box's keeping its words is one decision over both.
@pytest.mark.parametrize("answer, focus", [("ready", "sample"), ("offline", "chrome")])
def test_first_history_answer_keeps_an_open_quote_draft(browser, serve, answer, focus):
    """Presentation applies saved facts without re-deciding the user's open anchored comment box."""
    source = leaf_page(
        "Uninterrupted draft",
        '<h1>Uninterrupted draft</h1><p id="passage">The prototype needs a mobile check.</p>'
        '<lf-sample id="practice" label="Practice" window>'
        '<template id="practice-source" data-sample>'
        '<h1>Practice</h1><button id="inspect">Inspect</button>'
        "</template></lf-sample>",
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(serve(source), wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    select_words(page, "#passage")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    write(field, "Keep these words.")
    field.evaluate("field => field.setSelectionRange(7, 7)")
    if focus == "sample":
        child = page.locator("#practice iframe").element_handle().content_frame()
        child.locator("#inspect").click()
    else:
        page.locator(".lf-fp-leaf").focus()
        page.evaluate("getSelection().removeAllRanges()")
    expect(field).to_be_visible()
    # The page's first state read and its sample's both wait for the answer, however
    # soon the sample asks.
    holding(page, held, 2, "the page's and its sample's first state reads")
    page.unroute("**/api/state*")
    for route in held:
        if answer == "ready":
            route.continue_()
        else:
            route.abort("internetdisconnected")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(field).to_be_visible()
    expect(field).to_have_js_property("value", "Keep these words.")
    assert field.evaluate("field => [field.selectionStart, field.selectionEnd]") == [
        7,
        7,
    ]
    expect(page.get_by_role("status").filter(has_text="Draft kept")).to_have_count(0)
    if answer == "offline":
        # Chromium says each read got no answer; Firefox says so only of the
        # sample's, which crosses origins.
        consume_browser_errors(
            page,
            ChromiumSays("net::ERR_INTERNET_DISCONNECTED"),
            "CORS request did not succeed",
        )


def test_offline_reaction_waits_for_its_saved_state(browser, serve):
    """An unknown saved state cannot invent an add; recovery toggles the actual saved event."""
    source = leaf_page(
        "Saved reaction", '<h1>Saved reaction</h1><button id="target">A target</button>'
    )
    saved = {
        "id": "saved-reaction",
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "emoji": "👍",
        "anchor": {"element": "target"},
    }
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    posts = []
    page.on(
        "request",
        lambda request: (
            posts.append(request.post_data_json)
            if request.url.endswith("/api/event")
            else None
        ),
    )
    page.route("**/api/state*", refuse)
    page.goto(serve(source, events=[saved]), wait_until="load")
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile("Lost the connection")
    )
    page.locator("#target").click()
    page.keyboard.press("e")
    page.keyboard.press("1")
    assert posts == []
    select_words(page, "#target")
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    chip = page.locator('.lf-response-options .lf-react[data-lf-emoji="👍"]')
    expect(chip).to_have_attribute("aria-disabled", "true")
    chip.dispatch_event("click")
    chip.focus()
    page.keyboard.press("Space")
    assert posts == []
    page.keyboard.press("Escape")
    page.unroute("**/api/state*")
    wait_until_ready(page)
    page.locator("#target").click()
    page.keyboard.press("e")
    page.keyboard.press("1")
    round_trip(page)
    assert [(post["kind"], post.get("undoes")) for post in posts] == [
        ("undo", "saved-reaction")
    ]
