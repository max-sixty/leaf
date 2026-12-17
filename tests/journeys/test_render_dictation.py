"""The native dictation affordance shares the comment editor's normal send contract.

Recognition events are covered at their controller boundary under tests/runtime;
this browser journey checks the real comment boxes and their registered controls without
depending on a remote speech service or replacing a browser API.
"""

from playwright.sync_api import expect
from render_cases_interaction import (
    SEATED_OBLIGATION_LAYER,
    SEATED_OBLIGATION_WIDGETS,
    open_seat_box,
)
from render_harness import (
    leaf_page,
    open_page,
    page_comment,
    panel_field,
    sending,
    write,
)

from leaf_dev.browser import PANEL_THREAD


def test_every_comment_surface_shares_the_empty_microphone_and_typed_send(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Comment dictation",
                '<h1 id="title">Weekend service</h1>'
                '<p id="passage">The shuttle runs every hour on Sunday.</p>'
                '<lf-group id="proposal-q" label="Should the shuttle run earlier?">'
                '<lf-verdict id="proposal" asks>Should the shuttle run earlier?'
                "</lf-verdict></lf-group>",
            ),
            layer_registry=SEATED_OBLIGATION_LAYER,
            layer_widgets=SEATED_OBLIGATION_WIDGETS,
        ),
    )
    supported = page.evaluate(
        "!!(window.SpeechRecognition || window.webkitSpeechRecognition)"
    )

    def enter_words(box, words):
        field = box.locator("leaf-text")
        mic = box.locator(".lf-compose-dictate")
        send = box.locator(".lf-compose-submit:not(.lf-compose-dictate)")
        field.click()
        if supported:
            expect(mic).to_be_visible()
            expect(mic).to_have_attribute("aria-label", "Dictate")
            before = mic.bounding_box()
            before_field = box.locator(".lf-compose-field").bounding_box()
            expect(send).to_be_hidden()
        else:
            expect(mic).to_have_count(0)
        write(field, words)
        expect(mic).to_be_hidden()
        expect(send).to_be_visible()
        expect(send).to_have_attribute("aria-disabled", "false")
        if supported:
            after = send.bounding_box()
            after_field = box.locator(".lf-compose-field").bounding_box()
            assert (
                abs(
                    (before_field["x"] + before_field["width"] - before["x"])
                    - (after_field["x"] + after_field["width"] - after["x"])
                )
                < 1
            )
        return field

    # The panel's field takes a page comment, then the reply of the thread it opens
    # stands there, empty; that reply offers the microphone again once its send clears
    # it and the user is back in it, and so does the page comment the field returns to.
    # The panel offers it only while the user writes in its field.
    page_comment(page)
    panel = page.locator(".lf-fp-field")
    field = enter_words(panel, "Please add the Sunday timetable.")
    with sending(page, "page comment"):
        field.press("Enter")
    expect(panel_field(page)).to_have_attribute("name", "reply")
    field = enter_words(panel, "And the first departure time.")
    with sending(page, "panel reply"):
        field.press("Enter")
    expect(page.locator(PANEL_THREAD)).to_contain_text("And the first departure time.")
    if supported:
        panel_field(page).click()
        expect(panel.locator(".lf-compose-dictate")).to_be_visible()
    page_comment(page)
    if supported:
        expect(panel.locator(".lf-compose-dictate")).to_be_visible()
    panel_field(page).press("Escape")

    # A widget's first message and its continuing reply use the same comment box.
    seat, _box = open_seat_box(page, "#proposal")
    first = seat.locator(".lf-anchored-comment-box")
    field = enter_words(first, "An earlier shuttle would help.")
    with sending(page, "widget comment"):
        field.press("Enter")
    widget_reply = page.locator(
        "#proposal .lf-page-thread > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"
    )
    expect(widget_reply).to_be_visible()
    field = enter_words(widget_reply, "Especially on Sunday mornings.")
    with sending(page, "widget reply"):
        field.press("Enter")
    if supported:
        expect(widget_reply.locator(".lf-compose-dictate")).to_be_visible()

    # The floating anchored comment box uses the identical action position.
    page.locator("#passage").click(modifiers=["Alt"], position={"x": 30, "y": 8})
    anchored = page.locator(".lf-anchored-comment-box-draft")
    expect(anchored).to_be_visible()
    field = enter_words(anchored, "Could this run every half hour?")
    with sending(page, "anchored comment"):
        field.press("Enter")
