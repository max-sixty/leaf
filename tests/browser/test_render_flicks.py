"""A finger on a thread that scrolls: a flick as the agent's answer draws, and a tap
that slides a little (dom/scrolling.js, `fingerWheel`). Chromium alone takes a real
touch from a test."""

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_harness import open_page, scroll_settled

from browser.controls.test_press_away import centre
from browser.margin import LONG_THREAD, LONG_THREAD_PAGE, LONG_THREAD_ROOT
from leaf.source.render_probes import one_frame, rendered
from leaf_dev.browser import PANEL_THREAD, devtools

MARKER = '[data-lf-margin-for="open"] .lf-margin-marker'
CARD = ".lf-margin-preview .lf-thread-transcript"

# Hold each state the page asks for until a finger next moves, and stop the clock there
# until the answer has drawn, so a slow host's draw can't outlast the wait for a scroll
# that may never come (dom/arrivals.js, `SETTLE_MS`).
ANSWER_AT_THE_MOVE = """() => {
  const fetched = window.fetch;
  const moved = Promise.withResolvers();
  window.fetch = async (input, init) => {
    const answer = await fetched(input, init);
    if (!String(input.url ?? input).includes('/api/state')) return answer;
    window.answerWaits = true;
    await moved.promise;
    return answer;
  };
  addEventListener('touchmove', () => {
    const now = performance.now();
    performance.now = () => now;
    moved.resolve();
  }, {capture: true, passive: true, once: true});
}"""


def touch(cdp, kind, *points):
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in points]},
    )


def long_thread(browser, serve, surface):
    """The long thread standing at its end, in its margin card or on a phone in the
    panel, and the box that scrolls it."""
    phone = surface == "panel"
    context = browser.new_context(
        viewport={"width": 390 if phone else 1440, "height": 844},
        has_touch=True,
        is_mobile=phone,
    )
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD), context=context
    )
    if phone:
        page.locator("body").focus()
        page.keyboard.press("t")
    else:
        page.locator(MARKER).tap()
    selector = PANEL_THREAD if phone else CARD
    box = page.locator(selector)
    expect(box.locator(".lf-msg").last).to_be_in_viewport()
    rendered(page)
    scroll_settled(page, selector)
    assert box.evaluate("v => v.scrollHeight - v.clientHeight - v.scrollTop") <= 2
    return page, box, selector


@pytest.mark.parametrize("surface", ["card", "panel"])
def test_a_flick_up_a_thread_as_its_answer_draws_goes_where_it_takes_the_reader(
    browser, serve, surface
):
    """A reader at a thread's end who flicks up as the answer to their turn draws goes
    where the finger takes them, New reply standing for the answer. The answer draws
    after the finger's first move and before the page hears a scroll."""
    page, box, selector = long_thread(browser, serve, surface)
    stood = box.evaluate("v => v.scrollTop")
    page.evaluate(ANSWER_AT_THE_MOVE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": LONG_THREAD_ROOT["id"],
            "responds": LONG_THREAD[-1]["id"],
            "revision": 1,
            "text": "Done: both close to the page now.",
        },
    )
    page.wait_for_function("() => window.answerWaits")
    x, y = centre(box)
    cdp = devtools(page)
    touch(cdp, "touchStart", (x, y))
    touch(cdp, "touchMove", (x, y + 20))
    expect(box.locator(".lf-msg", has_text="Done: both close")).to_be_attached()
    # The thread places an answer in the frame it draws in and again as its box refits.
    for _ in range(4):
        one_frame(page)
    page.evaluate("() => { delete performance.now; }")
    for travel in range(40, 201, 20):
        touch(cdp, "touchMove", (x, y + travel))
    # Chromium keeps the finger's first 15px for telling a scroll from a tap. The finger
    # is still down, so the thread stands where it has taken it, with no glide on.
    scroll_settled(page, selector)
    assert box.evaluate("v => v.scrollTop") == pytest.approx(stood - 185, abs=5)
    touch(cdp, "touchEnd")
    cdp.detach()
    expect(page.locator(".lf-new-reply")).to_have_text("New reply")


def test_a_tap_that_slides_a_little_presses_what_it_landed_on(browser, serve):
    """A tap whose finger slides 4px opens the thread from its marker, and takes the
    thread to its start from the jump there. Chromium keeps so short a slide from the
    page; what Leaf makes of one an engine sends is `fingerWheel`'s test
    (tests/runtime/scrolling.test.mjs)."""
    page = open_page(
        browser,
        serve(LONG_THREAD_PAGE, events=LONG_THREAD),
        context=browser.new_context(
            viewport={"width": 1440, "height": 844}, has_touch=True
        ),
    )
    cdp = devtools(page)

    def tap(control):
        x, y = centre(control)
        touch(cdp, "touchStart", (x, y))
        touch(cdp, "touchMove", (x, y + 4))
        touch(cdp, "touchEnd")

    tap(page.locator(MARKER))
    box = page.locator(CARD)
    expect(box.locator(".lf-msg").last).to_be_in_viewport()
    rendered(page)
    scroll_settled(page, CARD)
    assert box.evaluate("v => v.scrollTop") > 100
    tap(page.locator('.lf-margin-preview [data-lf-jump="start"]'))
    expect(box).to_have_js_property("scrollTop", 0)
    cdp.detach()
