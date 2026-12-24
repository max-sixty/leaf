"""A press of Send made while a pasted picture is still uploading: the box says it is
sending, the message goes once, the picture with it, as the upload lands, and what the
user does in between can take the press back."""

import pytest
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_layout import solid_png
from render_cases_navigation import compose
from render_harness import (
    LONG_PAGE,
    consume_browser_errors,
    holding,
    http_error_console,
    open_page,
    panel_field,
    round_trip,
    sending,
    stored_drafts,
)

from browser.drafts.test_reply_sessions import card_reply, narrowed
from browser.threads import paste_from_clipboard, paste_image
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered

WORDS = "The heading wraps here"


def comment_box(browser, serve):
    page = open_page(browser, serve(LONG_PAGE))
    compose(page, "#p3")
    return page, page.locator(".lf-response-control")


def card_box(browser, serve):
    page, _card, reply = card_reply(browser, serve)
    reply.click()
    return page, reply


def panel_box(browser, serve):
    page, _reply = card_box(browser, serve)
    page.keyboard.type("x")
    return page, narrowed(page)


def page_box(browser, serve):
    page = open_page(browser, serve(LONG_PAGE))
    page.keyboard.press("c")
    expect(panel_field(page)).to_be_focused()
    return page, panel_field(page)


BOXES = {
    "comment": comment_box,
    "card": card_box,
    "panel": panel_box,
    "page": page_box,
}


def uploading(page, box, words=WORDS):
    """Write `words` in `box` and paste a picture whose upload the route holds: the held
    requests, and the box's Send."""
    if words:
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type(words)
        expect(box).to_have_js_property("value", words)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    paste_from_clipboard(page, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    expect(box).to_have_attribute("aria-busy", "true")
    return held, box.locator("xpath=..").locator(".lf-compose-submit")


def land(page, held):
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    page.unroute("**/api/media")


def messages(serve):
    return [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] in ("comment", "reply") and event["author"] == "user"
    ]


def result_of_the_send(problem):
    """The words leaving their box, and the room their message takes, as the upload lands
    long after the press that asked for both."""
    return problem.code in ("words-left-screen", "moved-without-input")


@pytest.mark.parametrize(
    ("box", "press"),
    [
        ("comment", "key"),
        ("card", "button"),
        ("panel", "key"),
        ("page", "button"),
    ],
)
def test_a_send_pressed_while_a_picture_uploads_goes_once_with_the_picture(
    browser, serve, box, press
):
    """The user presses Send, twice, while their picture uploads: nothing goes yet, Send
    says it is under way, and one message with the words and the picture goes as the
    picture lands, leaving the box empty or gone."""
    page, field = BOXES[box](browser, serve)
    before = messages(serve)
    held, send = uploading(page, field)
    expect(send).to_have_attribute("aria-disabled", "false")
    for _ in range(2):
        if press == "key":
            page.keyboard.press("Enter")
        else:
            send.click()
        expect(send).to_have_attribute("aria-busy", "true")
        expect(field).to_be_focused()
    expect(field).to_have_js_property("value", WORDS)
    assert messages(serve) == before
    with sending(page, "the message"):
        land(page, held)
    [sent] = messages(serve)[len(before) :]
    assert sent.startswith(f"{WORDS}\n\n![Attached image](/media/"), sent
    expect(page.locator(".lf-compose-media-item")).to_have_count(0)
    assert not any(draft["text"] for draft in stored_drafts(page).values())
    consume_browser_errors(page, result_of_the_send)


def test_a_send_of_a_picture_alone_goes_as_the_picture_lands(browser, serve):
    """A pasted picture is a whole comment, so the box shows Send while it uploads and
    takes the press."""
    page, field = comment_box(browser, serve)
    held, send = uploading(page, field, words=None)
    send.click()
    expect(send).to_have_attribute("aria-busy", "true")
    with sending(page, "the picture"):
        land(page, held)
    [sent] = messages(serve)
    assert sent.startswith("![Attached image](/media/"), sent


def test_a_send_whose_picture_fails_to_upload_keeps_the_words_and_says_why(
    browser, serve
):
    """The upload the user's Send waits for fails: nothing is sent, the words stay under
    the error that says so, the picture goes, and Send no longer says it is under way. Sent again once the
    user has lifted the error, the words go alone."""
    page, field = comment_box(browser, serve)
    held, send = uploading(page, field)
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    picture = page.locator(".lf-compose-media-item")
    expect(picture).to_have_count(1)
    held.pop().fulfill(status=500, body="")
    expect(picture).to_have_count(0)
    cover = page.locator(".lf-anchored-comment-box .lf-compose-error")
    expect(cover).to_contain_text("Image not added")
    expect(send).not_to_have_attribute("aria-busy", "true")
    expect(field).to_have_js_property("value", WORDS)
    round_trip(page)
    assert messages(serve) == []
    page.keyboard.press("Enter")
    expect(cover).to_be_hidden()
    with sending(page, "the words alone"):
        page.keyboard.press("Enter")
    assert messages(serve) == [WORDS]
    consume_browser_errors(page, http_error_console(500))


@pytest.mark.parametrize("act", ["escape", "press away", "remove"])
def test_a_comment_put_away_or_changed_before_its_picture_lands_is_not_sent(
    browser, serve, act
):
    """Escape and a press elsewhere put the comment box away, and removing a picture the
    comment already holds changes it: each takes back a Send still waiting for its
    upload. The picture lands in the draft beside the words, and nothing is sent, though
    the user is back in the box by then."""
    page, field = comment_box(browser, serve)
    page.keyboard.type(WORDS)
    if act == "remove":
        paste_image(field, solid_png(30, 40, (64, 128, 255)))
        expect(page.locator(".lf-compose-media-item")).to_have_count(1)
    held, send = uploading(page, field, words=None)
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    if act == "remove":
        page.get_by_role("button", name="Remove image, 1 of 2").click()
    else:
        if act == "escape":
            page.keyboard.press("Escape")
        else:
            page.locator("h1").click()
        expect(field).to_have_count(0)
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(field).to_be_focused()
    expect(send).not_to_have_attribute("aria-busy", "true")
    land(page, held)
    rendered(page)
    round_trip(page)
    assert messages(serve) == []
    assert_drafted(page)


def assert_drafted(page):
    """The one draft kept holds the words and one picture."""
    [draft] = [draft["text"] for draft in stored_drafts(page).values()]
    assert draft.startswith(f"{WORDS}\n\n![Attached image](/media/"), draft
    assert draft.count("![") == 1, draft


@pytest.mark.parametrize("box", ["card", "panel"])
def test_a_reply_whose_thread_a_press_away_closes_is_not_sent(browser, serve, box):
    """A press on the page closes the margin card, or the thread open in the panel, which
    takes back a Send still waiting in its reply. The picture lands in the reply's
    draft."""
    page, field = BOXES[box](browser, serve)
    thread = page.get_by_text("Check whether these jobs can share one visit.")
    expect(thread).to_be_visible()
    before = messages(serve)
    held, _send = uploading(page, field)
    page.keyboard.press("Enter")
    page.locator("h1").click()
    expect(thread).to_be_hidden()
    land(page, held)
    rendered(page)
    round_trip(page)
    assert messages(serve) == before
    assert_drafted(page)
    if box == "panel":
        # The panel folds before the reply box goes, which takes the press back, so the
        # icon's peek draws the notice of the wait and clears it before any frame.
        consume_browser_errors(page, {"code": "unchanged-write"})


@pytest.mark.parametrize(
    ("box", "act"),
    [
        ("comment", "tab back"),
        ("card", "escape"),
        ("panel", "escape"),
        ("page", "escape"),
        ("page", "press away"),
        ("comment", "scroll"),
        ("card", "scroll"),
        ("page", "scroll"),
    ],
)
def test_a_send_goes_while_the_user_reads_on_beside_its_box(browser, serve, box, act):
    """The user presses Send and goes on reading while the picture uploads, where the box
    stays: the message goes as the picture lands, and leaves the user's focus, the page's
    scroll and the panel's view where they put them. A user who only scrolled is still in
    the box, which a comment's send takes down."""
    page, field = BOXES[box](browser, serve)
    before = messages(serve)
    held, send = uploading(page, field)
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    if act == "escape":
        page.keyboard.press("Escape")
    elif act == "tab back":
        page.keyboard.press("Shift+Tab")
    elif act == "scroll":
        # The wheel scrolls in one frame, for which Firefox sends no `scrollend`.
        page.mouse.move(8, 300)
        page.mouse.wheel(0, 900)
        page.wait_for_function("scrollY > 0")
    else:
        page.locator("h1").first.click()
    if act != "scroll":
        expect(field).not_to_be_focused()
    expect(send).to_have_attribute("aria-busy", "true")
    page.evaluate("window.readingAt = [document.activeElement, scrollY]")
    views = page.locator(".lf-fp-view").count()
    with sending(page, "the message"):
        land(page, held)
    rendered(page)
    [sent] = messages(serve)[len(before) :]
    assert sent.startswith(f"{WORDS}\n\n![Attached image](/media/"), sent
    now = page.evaluate(
        """() => [document.activeElement === window.readingAt[0],
          window.readingAt[1], scrollY, document.activeElement.className]"""
    )
    assert now[1] == now[2], now
    assert now[0] or (box, act) == ("comment", "scroll"), now
    expect(page.locator(".lf-fp-view")).to_have_count(views)
    # The page's box folds with the panel, so nothing the user sees moves.
    if not (box == "page" and act != "scroll"):
        consume_browser_errors(page, result_of_the_send)


def test_the_next_passage_sends_while_the_last_one_s_picture_uploads(browser, serve):
    """The user opens the comment box on another passage while a picture uploads for the
    last: the picture is no part of the new comment, which takes words and a Send at
    once."""
    page, field = comment_box(browser, serve)
    held, _send = uploading(page, field)
    picture = page.locator(".lf-compose-media-item")
    expect(picture).to_have_count(1)
    compose(page, "#p1", "The other passage")
    expect(picture).to_have_count(0)
    page.keyboard.press("Enter")
    # The held upload keeps the page's trips from ending, so the log is what is read.
    wait_for(
        lambda: messages(serve),
        lambda said: said == ["The other passage"],
        failure="the other passage's comment never went",
    )
    land(page, held)
    round_trip(page)
    assert messages(serve) == ["The other passage"]


def test_a_send_in_a_box_opened_again_goes_with_the_picture_still_uploading(
    browser, serve
):
    """The user closes the comment box while its picture uploads, opens it on another
    passage and then on its own again, and presses Send: one comment goes, with its
    words and its picture, as the picture lands."""
    page, field = comment_box(browser, serve)
    held, send = uploading(page, field)
    page.keyboard.press("Escape")
    compose(page, "#p1")
    compose(page, "#p3")
    expect(page.locator(".lf-compose-media-item")).to_have_count(1)
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    assert messages(serve) == []
    with sending(page, "the comment"):
        land(page, held)
    [sent] = messages(serve)
    assert sent.startswith(f"{WORDS}\n\n![Attached image](/media/"), sent
