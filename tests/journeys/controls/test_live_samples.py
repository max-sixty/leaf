"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.threads import open_panel_thread
from click.testing import CliRunner
from in_page import controls_live_samples
from interact_support import response_reference
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import (
    leaf_page,
    open_page,
    put_preview_away,
    rendered,
    resized,
    sending,
    take_browser_errors,
)

from journeys.controls import LIVE_SAMPLES_PAGE
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf_dev.rings import current_location_ring

pytestmark = pytest.mark.shifts_unsurveyed

RING_INK = """() => {
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = "var(--lf-ok)";
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}"""

REPLY_SAMPLE = """<lf-sample id="reply-practice" label="Practice in a reply">
  <template id="reply-practice-source" data-sample>
    <h1 id="reply-child-heading">Practice from a reply</h1>
    <lf-group id="reply-child-ask" label="Which approach?"><h2 id="reply-child-ask-h">Which approach?</h2>
      <lf-options id="reply-child-options">
        <lf-option id="reply-child-a">First approach</lf-option>
        <lf-option id="reply-child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>"""


def test_the_frame_shows_while_keys_go_to_the_sample(browser, serve):
    """A press into the sample's page takes the user's keys there as a Tab does, though
    the containing page hears no focus event, and the frame's edge says so until they leave.
    Only the Tab rings the frame, as it would any control."""
    page = open_page(browser, serve(LIVE_SAMPLES_PAGE))
    sample = page.locator("#first-practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    edge = sample.locator(".lf-sample-frame")
    resting = edge.evaluate("el => getComputedStyle(el).borderLeftColor")
    ring_ink = page.evaluate(RING_INK)
    assert resting != ring_ink
    frame = sample.locator("iframe")
    child = frame.element_handle().content_frame()

    child.locator("#child-heading").click()
    expect(edge).to_have_css("border-left-color", ring_ink)
    expect(edge).not_to_have_css("box-shadow", "none")
    rendered(page)
    assert current_location_ring(page) is None
    page.locator("#host-heading").click()
    expect(edge).to_have_css("border-left-color", resting)

    sample.get_by_role("button", name="Full view", exact=True).focus()
    page.keyboard.press("Tab")
    expect(edge).to_have_css("border-left-color", ring_ink)
    rendered(page)
    assert current_location_ring(page)
    child.locator("#child-heading").click()
    rendered(page)
    assert current_location_ring(page) is None
    expect(edge).to_have_css("border-left-color", ring_ink)
    page.keyboard.press("Tab")
    rendered(page)
    assert current_location_ring(page)
    page.keyboard.press("Shift+Tab")
    expect(sample.get_by_role("button", name="Full view", exact=True)).to_be_focused()
    expect(edge).to_have_css("border-left-color", resting)


def test_tab_walks_into_and_out_of_a_full_view_sample(browser, serve):
    """Full view is modal and holds its frame, and Tab is the browser's there: it walks
    into the child's controls, on out of the frame, and round to the view's own controls,
    never onto the page beneath."""
    page = open_page(browser, serve(LIVE_SAMPLES_PAGE))
    sample = page.locator("#first-practice")
    frame = sample.locator("iframe")
    child = frame.element_handle().content_frame()
    edge = sample.locator(".lf-sample-frame")
    ring_ink = page.evaluate(RING_INK)
    sample.get_by_role("button", name="Full view", exact=True).click()
    view = sample.locator("dialog.lf-sample-view")
    expect(
        sample.get_by_role("button", name="Return to page", exact=True)
    ).to_be_focused()

    # Where focus stands in the containing page: in the view, on its frame, or out at
    # the browser's own interface.
    current_location = """view => {
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      if (at === document.body) return "browser";
      if (!view.contains(at)) return "page";
      return at.localName === "iframe" ? "frame" : "view";
    }"""
    entered = left = False
    for _ in range(40):
        page.keyboard.press("Tab")
        at = view.evaluate(current_location)
        assert at != "page", "Tab left Full view for the page beneath"
        if at == "frame" and child.evaluate("() => document.hasFocus()"):
            expect(edge).to_have_css("border-left-color", ring_ink)
            rendered(page)
            assert current_location_ring(page)
        entered |= at == "frame" and child.evaluate("() => document.hasFocus()")
        if entered and at == "view":
            left = True
            break
    assert entered, "Tab never entered the sample's own page"
    assert left, "Tab never came back out of the sample to the view's controls"

    # Back on the page, Tab past the child's last stop goes on to the page's next stop.
    # The child's last stop is Leaf's own, whose root follows body. The Tab onto the
    # view's control showed its preview, which the first Escape puts away.
    put_preview_away(page)
    page.keyboard.press("Escape")
    expect(sample.get_by_role("button", name="Full view", exact=True)).to_be_focused()
    controls_live_samples.stand_on_last_stop(child)
    expect(frame).to_be_focused()
    page.keyboard.press("Tab")
    expect(frame).not_to_be_focused()


def test_reading_keys_page_on_from_a_sample_to_its_page(browser, serve):
    """d/u in a sample whose own page is spent move the containing page, as the
    wheel does; in Full view the modal keeps them inside."""
    filler = "".join(
        f'<p id="line-{i}">Line {i} of a long child page.</p>' for i in range(60)
    )
    source = leaf_page(
        "Sample reading keys",
        f"""
<h1>Sample reading keys</h1>
<div style="height: 300px"></div>
<lf-sample id="block" label="A block sample">
  <template id="block-page" data-sample>
    <p id="child-text">A short child page.</p>
  </template>
</lf-sample>
<lf-sample id="window" label="A window sample" window>
  <template id="window-page" data-sample>{filler}</template>
</lf-sample>
<div style="height: 2400px"></div>
""",
    )
    page = open_page(browser, serve(source))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1200, 800)
    block = page.locator("#block")
    expect(block).to_have_attribute("data-lf-load-state", "ready")
    child = block.locator("iframe").element_handle().content_frame()
    assert child.evaluate("() => document.scrollingElement.scrollHeight <= innerHeight")
    child.locator("#child-text").click()
    page.keyboard.press("d")
    expect(page.locator(":root")).not_to_have_js_property("scrollTop", 0)
    below = page.evaluate("scrollY")
    page.keyboard.press("u")
    page.wait_for_function("below => scrollY < below", arg=below)

    window = page.locator("#window")
    expect(window).to_have_attribute("data-lf-load-state", "ready")
    window.get_by_role("button", name="Full view", exact=True).click()
    inside = window.locator("iframe").element_handle().content_frame()
    inside.locator("#line-59").click()
    inside.evaluate("() => scrollTo(0, document.scrollingElement.scrollHeight)")
    at = page.evaluate("scrollY")
    page.keyboard.press("d")
    rendered(inside)
    rendered(page)
    assert page.evaluate("scrollY") == at


def test_an_agent_reply_runs_its_live_sample_in_the_thread(browser, serve):
    """A live sample an agent posts in a reply is a page the user operates in the
    thread: its template is the message's, and its gestures reach only its own log."""
    url = serve(leaf_page("Reply host", '<h1 id="host">Session store</h1>'))
    question = panel_comment(serve.page_dir, "What would the alternative look like?")
    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(serve.page_dir, question),
            "--text",
            "Try it here:" + "\n\n" + (REPLY_SAMPLE),
        ],
    )
    assert replied.exit_code == 0, replied.output
    page = open_page(browser, url)
    sample = open_panel_thread(page, question).locator("#reply-practice")
    expect(sample.frame_locator("iframe").locator("body")).to_have_attribute(
        "data-lf-presented", "1"
    )
    expect(sample.locator(".lf-sample-status")).to_have_text("")
    child = sample.locator("iframe").element_handle().content_frame()
    expect(child.locator("#reply-child-heading")).to_have_text("Practice from a reply")
    with sending(child, "the sample choice"):
        child.locator("#reply-child-b .lf-pick").click()
    expect(child.locator("#reply-child-b .lf-pick")).to_have_attribute(
        "aria-checked", "true"
    )
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ]
    assert take_browser_errors(page) == []
