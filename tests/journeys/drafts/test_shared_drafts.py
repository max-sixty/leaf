"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.drafts.test_shared_drafts import (
    SEAT_DRAFT,
    _land,
    _reload_while_writing,
    _send_cut_short,
    _type_on_arrival,
    seat_reply,
    seated_reply_page,
)
from playwright.sync_api import expect
from render_harness import (
    LONG_PAGE,
    _until,
    drafts_on_server,
    held_stale,
    holding,
    open_page,
    refuse,
    restarting,
    stored_draft_text,
    told,
    write,
)

from leaf.log import event_log as events_model
from leaf.serving.drafts import DRAFTS

pytestmark = pytest.mark.shifts_unsurveyed


def test_words_typed_on_a_reload_stand_over_the_send_it_cut_short(
    firefox_browser, serve
):
    """A reload that cuts short a send still out starts from the drafts it was served,
    since only the log can say whether those words were sent, and the page it replaced
    resends them as it goes. Each reload after counts that resend as its own write
    until the server takes one of its own, so the words typed after a second reload
    stand over the resend landing after them. Firefox's routes hold the resend, which
    Chromium's don't see."""
    page = open_page(firefox_browser, serve(LONG_PAGE))
    sends = []
    _, says, reads = _reload_while_writing(
        page, before_reload=lambda: sends.extend(_send_cut_short(page))
    )
    holding(page, says["resent Kept"], 1, "the resend")
    refuse(sends[0])
    with restarting(page):
        page.reload()
    # The send took the user out of the box; `c` puts them back in it.
    page.keyboard.press("c")
    field = _type_on_arrival(page, " words")
    holding(page, says["K words"], 1, "the second reload's write")

    refuse(says["Ke"][0])
    for resend in says["resent Kept"]:
        _land(resend)
    assert drafts_on_server(page)["general"]["text"] == "Kept"
    page.unroute("**/api/draft")
    page.unroute("**/api/drafts")
    _land(says["K words"][0])
    for route in reads:
        route.continue_()
    assert stored_draft_text(page, "general") == "K words"
    expect(field).to_have_js_property("value", "K words")


def test_words_typed_on_a_reload_stand_over_a_resend_landing_after_a_rewrite(
    firefox_browser, serve
):
    """A reload goes on counting the writes of the page it replaced as its own after
    the server takes a generation those writes can still land over, as when the page's
    drafts store is replaced and the reload writes the words it was served into the
    new one. Firefox's routes hold the resend, which Chromium's don't see."""
    page = open_page(firefox_browser, serve(LONG_PAGE))
    sends = []
    _, says, reads = _reload_while_writing(
        page, before_reload=lambda: sends.extend(_send_cut_short(page))
    )
    holding(page, says["resent Kept"], 1, "the resend")
    refuse(sends[0])
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()
    page.unroute("**/api/drafts")
    for route in reads:
        route.continue_()
    holding(page, says["K"], 1, "the reload giving back the words the server lost")
    _land(says["K"][0])
    # The send took the user out of the box; `c` puts them back in it.
    page.keyboard.press("c")
    field = _type_on_arrival(page, " words")
    holding(page, says["K words"], 1, "the reload's write of the words typed on it")

    refuse(says["Ke"][0])
    for resend in says["resent Kept"]:
        _land(resend)
    assert drafts_on_server(page)["general"]["text"] == "Kept"
    page.unroute("**/api/draft")
    _land(says["K words"][0])
    assert stored_draft_text(page, "general") == "K words"
    expect(field).to_have_js_property("value", "K words")


def test_a_closed_sender_cannot_append_its_accepted_attempt_twice(
    browser, serve, one_user
):
    """The log returns the accepted attempt when its first sender cannot settle it.

    Both tabs are held stale. The wrapper below closes the first tab's send path —
    the POST lands, the runtime never hears the answer — and the server settles the
    draft as it admits the send, which a tab hears through its drafts read: had the
    second tab heard it, its box would have emptied, and the send this test is about
    would have had nothing left to send. So the replacement must not learn the attempt
    is in the log before it sends, or it would correctly decline to. Both go through
    `held_stale` rather than a live `page.route`, which reaches no read already in the
    wire."""
    url = seated_reply_page(serve)
    first = open_page(browser, url, context=held_stale(one_user))
    raw = "One answer survives its sender closing."
    first_say = seat_reply(first)
    write(first_say.locator("leaf-text"), raw)
    assert stored_draft_text(first, SEAT_DRAFT) == raw
    # Held from its first read, the second tab has its words from the document.
    second_held = held_stale(one_user)
    second = open_page(browser, url, context=second_held)
    second_say = seat_reply(second)
    expect(second_say.locator("leaf-text")).to_have_js_property("value", raw)
    first.evaluate(
        """() => {
          const actualFetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            const sent = actualFetch(input, init);
            if (!String(input).endsWith('/api/event')) return sent;
            return sent.then(() => {
              window.lfAcceptedAttempt = true;
              return new Promise(() => {});
            });
          };
        }"""
    )
    first_say.get_by_role("button", name="Send", exact=True).click()
    _until(first, lambda t: t.sends == 1, "sent the first answer to the server")
    first.wait_for_function("() => window.lfAcceptedAttempt === true")
    second_say.get_by_role("button", name="Send", exact=True).click()
    _until(second, lambda t: t.acked == 1, "received the accepted attempt")

    first.close()
    second_held.restore()
    told(second)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert len(roots) == 1
    assert roots[0]["text"] == raw
    assert roots[0]["attempt"]


def test_words_typed_on_a_reload_stand_however_late_the_page_it_left_writes(
    firefox_browser, serve
):
    """The writes the page a reload replaced sent count as the reload's own past the
    server's first answer to the reload. Firefox's routes hold the resend that page
    sends as it goes, which Chromium's don't see, so this orders every write: the write
    that was out lands, the server turns the reload's first write away over it, and the
    resend lands before the reload's write of the words typed on arrival."""
    page = open_page(firefox_browser, serve(LONG_PAGE))
    _, says, reads = _reload_while_writing(page)
    holding(page, says["resent Kept"], 1, "the resend")
    holding(page, says["Kept"], 1, "the reload's first write")
    field = _type_on_arrival(page, " words")

    _land(says["Ke"][0])
    for first in says["Kept"]:
        _land(first)
    holding(page, says["Kept words"], 1, "the reload's write of the words typed on it")
    for resend in says["resent Kept"]:
        _land(resend)
    assert drafts_on_server(page)["general"]["text"] == "Kept"
    page.unroute("**/api/draft")
    page.unroute("**/api/drafts")
    _land(says["Kept words"][0])
    for route in reads:
        route.continue_()
    assert stored_draft_text(page, "general") == "Kept words"
    expect(field).to_have_js_property("value", "Kept words")
