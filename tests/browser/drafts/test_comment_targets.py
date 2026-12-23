"""Which passage an unsent comment belongs to as the user selects, retargets, revisits
or moves to another location, and where Threads lists it."""

import re

import pytest
from in_page import drafts_comment_targets
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_layout import token_colour
from render_cases_navigation import compose, go_to_address, pending_text
from render_harness import (
    LONG_PAGE,
    WORD_AT,
    draft_control,
    expect_panel_says,
    heard_draft,
    hold_selection,
    leaf_page,
    open_page,
    open_threads,
    resized,
    select,
    select_words,
    selection_field,
    sending,
    stored_drafts,
    told,
    write,
)

from browser.drafts import (
    choose_comment_target,
)
from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed


def test_completed_page_selection_opens_its_own_comment(browser, serve):
    """A real page selection opens Comment without focusing it or carrying earlier
    words, whether a mouse drag, a drag inside a bounded scroller, or the keyboard's
    select-all made it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Selection gestures",
                '<p id="earlier">Earlier subject.</p>'
                # Room for the earlier subject's box, which stands under it at the
                # full measure, so each drag lands on words a reader can see.
                '<div style="height: 6rem"></div>'
                '<p id="later">A later passage keeps native selection.</p>'
                '<p id="later-box" class="lf-scroll" style="height:72px;overflow:auto">'
                "A later boxed passage keeps native selection.<br>"
                + "Another line of evidence.<br>" * 40
                + "</p>",
            )
        ),
    )
    field = page.locator(".lf-response-control")
    for gesture, later in (
        ("mouse", "#later"),
        ("mouse-in-scroller", "#later-box"),
        ("keyboard", "#later"),
    ):
        page.locator("#earlier").click(modifiers=["Alt"])
        write(field, "Words about the earlier subject")
        if gesture.startswith("mouse"):
            line = page.locator(later).evaluate("""p => {
                const range = document.createRange();
                range.selectNodeContents(p);
                return range.getClientRects()[0].toJSON();
            }""")
            y = line["y"] + line["height"] / 2
            hold_selection(page, (line["x"] + 2, y), (line["x"] + line["width"] - 2, y))
            page.mouse.up()
            if gesture == "mouse-in-scroller":
                # A bounded reading region takes native focus as the drag begins.
                expect(page.locator(later)).to_be_focused()
        else:
            page.locator(later).click()
            page.keyboard.press("ControlOrMeta+a")
        rendered(page)
        assert page.evaluate("() => getSelection().toString()"), gesture
        expect(field).to_be_visible()
        expect(field).not_to_be_focused()
        expect(field).to_have_js_property("value", "")
        page.keyboard.press("c")
        expect(field).to_be_focused()
        page.keyboard.press("Escape")
        page.locator("#earlier").click(modifiers=["Alt"])
        expect(field).to_have_js_property("value", "Words about the earlier subject")
        page.keyboard.press("Escape")


def test_a_form_whose_fields_share_dom_property_names_takes_comments(browser, serve):
    """A form answers `form.children` with its field named `children`, so a page about a
    ticket's fields must still open, take comments and leave the form its own work."""
    fields = "".join(
        f'<label>{name} <input name="{name}"></label>'
        for name in ("id", "title", "children", "attributes", "name")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Ticket form",
                f'<form id="ticket"><h2>New ticket</h2>{fields}'
                '<button type="button" onclick="this.textContent = \'Added\'">Add'
                "</button></form>"
                '<p id="after">Tickets land in the triage queue.</p>',
            )
        ),
    )
    for target, position in (("ticket", {"x": 2, "y": 2}), ("after", None)):
        page.locator(f"#{target}").click(modifiers=["Alt"], position=position)
        with sending(page, f"the comment on {target}"):
            write(page.locator(".lf-response-control"), f"About {target}")
            page.keyboard.press("ControlOrMeta+Enter")
    assert [
        (event["anchor"]["element"], event["text"])
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ] == [("ticket", "About ticket"), ("after", "About after")]

    page.locator("#ticket button").click()
    expect(page.locator("#ticket button")).to_have_text("Added")


def test_words_selected_in_a_label_open_comment_after_another_control(browser, serve):
    """Words selected in a label open Comment on them while another control has focus,
    including where the label's click moves focus to the scroller around it."""
    option = '<label><input type="radio" name="plan"> List <small id="{}">One row for every file.</small></label>'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Words in a label",
                '<p><button id="elsewhere" type="button">Refresh</button></p>'
                f"<p>{option.format('plain')}</p>"
                '<div class="lf-scroll" style="height:72px;overflow:auto">'
                f"{option.format('boxed')}{'<br>Another line.' * 40}</div>",
            )
        ),
    )
    box = page.locator(".lf-anchored-comment-box")
    for label, gesture, words in (
        ("plain", "drag", "row for every"),
        ("plain", "double-click", "row"),
        ("boxed", "drag", "row for every"),
    ):
        page.locator("#elsewhere").click()
        expect(page.locator("#elsewhere")).to_be_focused()
        row = page.evaluate(WORD_AT, [label, "row"])
        every = page.evaluate(WORD_AT, [label, "every"])
        if gesture == "drag":
            select(page, (row["x"] + 1, row["y"]), (every["right"] - 1, every["y"]))
        else:
            page.mouse.dblclick((row["x"] + row["right"]) / 2, row["y"])
        expect(box).to_have_attribute("aria-label", f"Respond to “{words}”")
        page.keyboard.press("Escape")


@pytest.mark.parametrize(
    "touch, words",
    [(False, "An unfinished earlier comment"), (True, "")],
    ids=["browser-command-unfinished", "touch-handles-empty"],
)
def test_observed_selection_offers_comment_without_replacing_the_editor(
    browser, serve, touch, words
):
    """Browser-owned selection offers an explicit action while an existing editor stays.

    Chromium's native SelectAll command supplies desktop selection without a keyup.
    Touch emulation has no OS handles; Selection.extend exercises their endpoint
    notification without inventing a page pointer gesture.
    """
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, has_touch=touch
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Observed selection",
                '<p id="earlier">Earlier subject.</p>'
                '<p id="later">A later passage keeps native selection.</p>',
            )
        ),
        context=context,
    )
    page.locator("#earlier").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    write(field, words)
    field.evaluate("el => { window.heldSelectionEditor = el; }")
    action = selection_field(page)

    def select_in_browser():
        field.evaluate("el => el.blur()")
        if touch:
            page.locator("#later").evaluate("""async p => {
            const changed = new Promise(resolve => document.addEventListener(
              'selectionchange', resolve, {once: true}));
            getSelection().setBaseAndExtent(p.firstChild, 2, p.firstChild, 7);
            getSelection().extend(p.firstChild, 15);
            await changed;
        }""")
        else:
            devtools(page).send(
                "Input.dispatchKeyEvent", {"type": "keyDown", "commands": ["SelectAll"]}
            )
        expect(action).to_be_visible()

    select_in_browser()
    selected = page.evaluate("() => getSelection().toString()")
    assert selected
    # A modifier's release observes the passage; it does not select it for Comment.
    page.keyboard.press("Shift")
    rendered(page)
    assert field.evaluate("el => el === window.heldSelectionEditor")
    expect(field).to_be_visible()
    expect(field).to_have_js_property("value", words)
    assert page.evaluate("() => getSelection().toString()") == selected

    # Returning to this editor retires the browser-owned selection and its offer.
    if touch:
        field.tap()
    else:
        field.click()
    rendered(page)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", words)
    assert page.evaluate("() => getSelection().toString()") == ""
    expect(action).to_be_hidden()
    select_in_browser()

    # A tap or a click on the panel's field comments on the captured passage.
    if touch:
        action.tap()
    else:
        action.click()
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "")
    assert pending_text(page) == selected.replace("\n", "")
    assert page.evaluate("() => getSelection().toString()") == ""
    page.keyboard.press("Escape")
    page.locator("#earlier").click(modifiers=["Alt"])
    expect(field).to_have_js_property("value", words)


def test_a_passages_comment_box_undoes_only_its_own_draft(browser, serve):
    """The comment box moves from passage to passage, and its undo history belongs to
    the draft it stands on: words typed and deleted on one passage are not what ⌘Z
    brings into the next one's draft, even when both drafts read the same."""
    page = open_page(browser, serve(LONG_PAGE))
    field = page.locator(".lf-response-control")
    compose(page, "#p0")
    page.keyboard.type("x")
    page.keyboard.press("ArrowLeft")  # a caret move ends the typing's undo step
    page.keyboard.press("End")
    page.keyboard.press("Backspace")
    expect(field).to_have_js_property("value", "")
    compose(page, "#p1")
    page.keyboard.press("ControlOrMeta+z")
    page.keyboard.type("y")
    expect(field).to_have_js_property("value", "y")


def test_an_unsent_comment_stays_with_its_passage_when_another_is_selected(
    browser, serve
):
    """Opening fields is automatic, so selecting a new passage is not re-anchoring.

    Each passage keeps its own durable draft: the newly selected passage starts empty,
    and returning to the original passage restores the words written about it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Two passages",
                # Both selections have to reach words clear of the open comment card.
                '<h1>Noted</h1><p id="p1">The first passage under discussion.</p>'
                '<p id="p2" style="margin-top:180px">A second passage.</p>',
            )
        ),
    )
    field = page.locator(".lf-response-control")
    original = "These words belong to the first passage."

    select_words(page, "#p1")
    expect(field).to_be_visible()
    expect(field).not_to_be_focused()
    write(field, original)

    select_words(page, "#p2")
    expect(field).to_have_js_property("value", "")
    expect(field).not_to_be_focused()
    composed = [
        context for context in stored_drafts(page) if context.startswith("comment:")
    ]
    assert len(composed) == 1

    select_words(page, "#p1")
    expect(field).to_have_js_property("value", original)
    expect(field).not_to_be_focused()


def _draft_attachment_boxes(field, passage):
    """Read both moving boxes in one layout instant during native smooth travel.

    Separate driver calls can straddle scroll frames and invent relative movement.
    """
    return field.evaluate(
        """(node, selector) => [
          node.getBoundingClientRect().toJSON(),
          document.querySelector(selector).getBoundingClientRect().toJSON(),
        ]""",
        passage,
    )


def test_comment_follows_a_new_current_location_instead_of_an_earlier_draft(
    browser, serve
):
    """The earlier draft keeps its subject while a later keyboard landing names
    the next comment. Resume recovers the editor that followed its earlier passage."""
    source = LONG_PAGE.replace(
        "<p id='p40'>", '<p id="p40"><a id="later-link" href="#p41">Later item</a> '
    )
    page = open_page(browser, serve(source))
    # A window too narrow for the box beside the column, so it stands under its
    # passage and rides with it through every scroll (comment-placement.js).
    resized(page, 880, 900)
    words = "Unfinished words that stay with the paragraph they are about."
    choose_comment_target(page, "#p3")
    write(page.locator(".lf-response-control"), words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    rendered(page)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "data-lf-placement", re.compile("^bottom")
    )
    earlier = page.locator(".lf-response-control")
    before_field, before_target = _draft_attachment_boxes(earlier, "#p3")
    page.keyboard.press("Shift+Tab")
    page.locator("#later-link").scroll_into_view_if_needed()
    go_to_address(page, "Link", "later-link")
    expect(page.locator("#p3")).not_to_be_in_viewport()
    expect(earlier).not_to_be_in_viewport()
    expect(earlier).to_have_js_property("value", words)
    expect(earlier).to_have_attribute("aria-label", re.compile("Paragraph 3"))
    after_field, after_target = _draft_attachment_boxes(earlier, "#p3")
    for axis in ("x", "y"):
        assert after_field[axis] - before_field[axis] == pytest.approx(
            after_target[axis] - before_target[axis], abs=2
        )

    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(earlier).to_be_focused()
    expect(earlier).to_be_in_viewport()
    expect(page.locator("#p3")).to_be_in_viewport()
    expect(earlier).to_have_js_property("value", words)
    expect(earlier).to_have_js_property("selectionStart", 1)
    expect(earlier).to_have_js_property("selectionEnd", 1)
    # The words' undo history came back with them.
    page.keyboard.press("ControlOrMeta+z")
    expect(earlier).not_to_have_js_property("value", words)
    page.keyboard.press("ControlOrMeta+Shift+z")
    expect(earlier).to_have_js_property("value", words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Shift+Tab")
    page.locator("#later-link").scroll_into_view_if_needed()
    go_to_address(page, "Link", "later-link")
    expect(page.locator("#p41")).to_be_focused()
    expect(earlier).not_to_be_in_viewport()

    # Comment at the later item opens that item's own draft; the earlier words stay
    # with Paragraph 3, where Resume writing still leads.
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "")
    expect(field).to_have_attribute("aria-label", re.compile("Paragraph 41"))
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", words)
    expect(field).to_have_attribute("aria-label", re.compile("Paragraph 3"))
    expect(field).to_have_js_property("selectionStart", 1)
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    sent = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [(event["text"], event["anchor"]) for event in sent] == [
        (words, {"element": "p3"})
    ]


def test_an_explicit_target_does_not_overwrite_its_existing_draft(
    browser, serve, one_user
):
    """A deliberate retarget opens the destination's own draft.

    Two passages may already hold independent work. Choosing the second from the first
    tab should therefore reopen the draft at the chosen destination and leave the source
    draft where it was, rather than tombstoning the source and replacing the destination.
    Select mode is the real explicit gesture.
    """
    url = serve(
        leaf_page(
            "Neighbouring comment targets",
            "<h1>Independent notes</h1>"
            + "".join(
                f'<p id="p{i}" style="margin:0;line-height:16px">Paragraph {i}.</p>'
                for i in range(12)
            ),
        )
    )
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)

    source = "This paragraph buries the point."
    destination = "This later paragraph already has its own note."
    choose_comment_target(first, "#p3")
    expect(first.locator(".lf-response-control")).to_have_attribute(
        "aria-label", re.compile("Paragraph 3")
    )
    write(first.locator(".lf-response-control"), source)
    choose_comment_target(second, "#p9")
    expect(second.locator(".lf-response-control")).to_have_attribute(
        "aria-label", re.compile("Paragraph 9")
    )
    write(second.locator(".lf-response-control"), destination)

    first.keyboard.press("Escape")
    expect(first.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    choose_comment_target(first, "#p9")
    expect(first.locator(".lf-response-control")).to_have_js_property(
        "value", destination
    )

    first.keyboard.press("Escape")
    choose_comment_target(first, "#p3")
    expect(first.locator(".lf-response-control")).to_have_js_property("value", source)


def test_a_draft_stays_with_its_subject_where_threads_lists_it(browser, serve):
    """Unsent words stay with what they are about. Comment on another target opens
    that target's own empty draft and says the earlier one is kept, and `c` into a
    thread opens the thread's reply. Threads lists every such draft under Drafts, in the
    page's order, each reading its words, what it is about and what Send makes of it,
    and a press on one resumes it in its own box with the caret after its words."""
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p41", "Paragraph 41.")]))
    field = page.locator(".lf-response-control")
    ninth = "About the ninth paragraph."
    choose_comment_target(page, "#p9")
    write(field, ninth)
    page.locator("#p3").scroll_into_view_if_needed()
    page.locator("#p3").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "")
    expect(field).to_have_attribute("aria-label", re.compile("Paragraph 3"))
    expect_panel_says(page, "Draft kept")
    write(field, "About the third.")
    # On the anchored thread, which a press on its marker opens with the caret in its
    # reply, and Escape leaves the reply for.
    page.locator('[data-lf-margin-for="p41"] .lf-margin-marker').click()
    page.keyboard.press("Escape")
    page.keyboard.press("c")
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "")
    write(reply, "A reply to the anchored thread.")
    page.keyboard.press("Escape")

    open_threads(page)
    rows = page.locator(".lf-fp-draft")
    expect(rows).to_have_count(3)
    for row, (words, about, kind) in zip(
        rows.all(),
        [
            ("About the third.", "Paragraph 3", "Comment"),
            (ninth, "Paragraph 9", "Comment"),
            # A reply names its thread, which the fixture's comment names.
            ("A reply to the anchored thread.", "About this bit.", "Reply"),
        ],
        strict=True,
    ):
        expect(row.locator(".lf-row-main")).to_contain_text(words)
        expect(row.locator(".lf-fp-note")).to_contain_text(about)
        expect(row.locator(".lf-row-end")).to_have_text(kind)

    rows.nth(1).click()
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", ninth)
    expect(field).to_have_attribute("aria-label", re.compile("Paragraph 9"))
    expect(field).to_have_js_property("selectionStart", len(ninth))
    expect(page.locator(".lf-floating-panel")).not_to_have_attribute(
        "data-lf-open", "threads"
    )


def test_a_put_away_draft_dots_the_leaf_grey(browser, serve):
    """Where no thread has news, a draft the user put away dots the Leaf icon grey, and
    a press on the Leaf icon opens Threads, where Drafts lists it. A draft whose box
    stands open, a comment's or a reply's, is not put away, so writing in it dots
    nothing."""
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p41", "Paragraph 41.")]))
    field = page.locator(".lf-response-control")
    mark = page.locator(".lf-fp-leaf")
    dot = mark.locator(".lf-fp-news-dot")
    expect(dot).to_be_hidden()
    choose_comment_target(page, "#p9")
    write(field, "About the ninth paragraph.")
    expect(dot).to_be_hidden()
    page.keyboard.press("Escape")
    expect_panel_says(page, "Draft kept")
    expect(dot).to_be_visible()
    expect(dot).to_have_attribute("data-lf-drafts", "")
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))

    # A reply written in an open card counts only once the card puts it away.
    page.locator('[data-lf-margin-for="p41"] .lf-margin-marker').click()
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    write(reply, "A reply in an open card.")
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).not_to_be_visible()
    expect(mark).to_have_accessible_name(re.compile("2 drafts unsent"))

    # Opening a put-away draft's box takes it off the count again: the reply in the
    # panel's view of its thread, and the comment in its own box.
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    view = open_panel_thread(page, root)
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))
    page.locator(".lf-fp-exit").click()
    expect(view).not_to_be_visible()
    expect(mark).to_have_accessible_name(re.compile("2 drafts unsent"))
    page.locator('.lf-margin-face[data-lf-kinds="draft"]').click()
    expect(field).to_be_focused()
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))
    page.keyboard.press("Escape")
    expect(mark).to_have_accessible_name(re.compile("2 drafts unsent"))

    mark.click()
    expect(page.locator(".lf-floating-panel")).to_have_attribute(
        "data-lf-open", "threads"
    )
    expect(page.locator(".lf-fp-draft")).to_have_count(2)


def test_a_draft_stands_in_the_margin_where_it_is_about(browser, serve):
    """Once its box closes, a new comment draft stands as its own margin entry in
    draft ink, and a reply or rewrite draft on an open thread dots the thread's entry
    grey and keeps one Page Map row marked Draft. While the box is open, the box is the
    draft's only mark."""
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p41", "Paragraph 41.")]))
    field = page.locator(".lf-response-control")
    drafts = page.locator('.lf-margin-face[data-lf-kinds="draft"]')
    ninth = "About the ninth paragraph."
    choose_comment_target(page, "#p9")
    write(field, ninth)
    expect(drafts).to_have_count(0)
    page.keyboard.press("Escape")
    expect(drafts).to_have_count(1)
    expect(drafts).to_have_accessible_name(re.compile("^Draft.*Paragraph 9"))

    p41 = page.locator('[data-lf-margin-for="p41"]')
    thread = p41.locator(".lf-margin-marker")
    thread.click()
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    reply_words = "A reply with zirconium details."
    write(reply, reply_words)
    # A reply draft joins its thread's entry rather than standing apart, and marks it
    # only once the card closes.
    expect(drafts).to_have_count(1)
    expect(p41.locator(".lf-margin-face:visible")).to_have_count(1)
    expect(thread).to_have_attribute("data-lf-kinds", "comment")
    dot = thread.locator(".lf-unread-dot")
    expect(dot).to_have_count(0)
    expect(thread).not_to_have_accessible_name(re.compile(r"\bDraft\b"))

    # A rewrite draft alongside the reply draft keeps one face on the target.
    page.locator(".lf-margin-preview .lf-msg-text").first.dblclick()
    rewrite = page.locator(".lf-margin-preview .lf-msg-editor leaf-text")
    expect(rewrite).to_be_focused()
    write(rewrite, "Rewritten opening comment.")
    expect(drafts).to_have_count(1)
    expect(p41.locator(".lf-margin-face:visible")).to_have_count(1)
    page.locator(".lf-margin-preview").get_by_role("button", name="Discard").click()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).not_to_be_visible()
    expect(dot).to_have_attribute("data-lf-drafts", "")
    expect(dot).to_have_css("background-color", token_colour(page, "--lf-draft"))
    expect(thread).to_have_accessible_name(re.compile(r"\bDraft\b"))

    ink = "n => getComputedStyle(n.querySelector('.lf-margin-entry-icon')).color"
    assert thread.evaluate(ink) not in drafts.evaluate_all(f"ns => ns.map({ink})")

    # Page Map keeps one row for the thread, marked Draft.
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    search = page.locator(".lf-page-map-search input")
    expect(search).to_be_focused()
    search.fill("Paragraph 41")
    rows = page.locator(".lf-page-map-list .lf-page-map-action:visible")
    expect(rows).to_have_count(1)
    expect(rows.first).to_have_accessible_name(re.compile("^Open thread:"))
    expect(rows.first).to_contain_text("Draft")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-page-map-dialog")).not_to_be_visible()

    # Pressing the thread marker resumes the reply draft, whose open box takes the
    # dot; cleared, it leaves none when the card closes.
    thread.click()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", reply_words)
    expect(dot).to_have_count(0)
    reply.press("ControlOrMeta+a")
    reply.press("Backspace")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).not_to_be_visible()
    expect(dot).to_have_count(0)

    drafts.first.click()
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", ninth)


def test_unread_news_outranks_a_thread_draft_on_its_margin_entry(browser, serve):
    """While an agent's reply stands unread, its thread's margin dot wears the news
    colour rather than the draft's grey; once read, the put-away draft takes the dot
    again when the card closes, and both the marker and Page Map keep Draft alongside
    Your turn."""
    url = serve(LONG_PAGE, anchored=[("p9", "Paragraph 9.")])
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    page = open_page(browser, url)
    marker = page.locator('[data-lf-margin-for="p9"] .lf-margin-marker')
    marker.click()
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    write(reply, "Holding an unsent reply.")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    dot = marker.locator(".lf-unread-dot")
    expect(dot).to_have_attribute("data-lf-drafts", "")
    expect(dot).to_have_css("background-color", token_colour(page, "--lf-draft"))

    events_model.append_event(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "responds": root,
            "question": True,
            "revision": 1,
            "text": "Fresh question from the agent.",
        },
    )
    told(page)
    expect(dot).not_to_have_attribute("data-lf-drafts", "")
    expect(dot).to_have_css("background-color", token_colour(page, "--lf-ok"))
    expect(marker).to_have_accessible_name(re.compile(r"Your turn · Draft"))

    marker.click()
    expect(page.locator(".lf-margin-preview")).to_contain_text(
        "Fresh question from the agent."
    )
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).not_to_be_visible()
    expect(dot).to_have_attribute("data-lf-drafts", "")
    expect(dot).to_have_css("background-color", token_colour(page, "--lf-draft"))
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    row = page.locator(".lf-page-map-list .lf-page-map-action").first
    expect(row).to_contain_text("Your turn · Draft")


def test_page_map_reads_a_listed_draft_as_it_now_stands(browser, serve):
    """Words added to a draft already in the margin reach its Page Map row, though the
    drafts list publishes no keystroke."""
    page = open_page(browser, serve(LONG_PAGE))
    field = page.locator(".lf-response-control")
    draft = page.locator('.lf-margin-face[data-lf-kinds="draft"]')
    choose_comment_target(page, "#p9")
    write(field, "About the ninth paragraph.")
    page.keyboard.press("Escape")
    draft.click()
    expect(field).to_be_focused()
    field.press("End")
    page.keyboard.type(" More words added later.")
    page.keyboard.press("Escape")
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(page.locator(".lf-page-map-list")).to_contain_text("More words added later")


def test_drafts_stand_by_their_own_passage_and_outlast_a_resolved_thread(
    browser, serve
):
    """Drafts about two passages of one paragraph stand apart, each by its passage,
    and a reply draft keeps its entry when its thread is resolved."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Two passages",
                '<p id="two">The first passage stands here and the second passage'
                " stands there.</p>",
            ),
            anchored=[("two", "The first passage")],
        ),
    )
    field = page.locator(".lf-response-control")
    drafts = page.locator('.lf-margin-face[data-lf-kinds="draft"]')
    for words in ("first passage", "second passage"):
        page.evaluate(
            """words => {
              const text = document.getElementById('two').firstChild;
              const at = text.data.indexOf(words);
              const range = document.createRange();
              range.setStart(text, at);
              range.setEnd(text, at + words.length);
              getSelection().removeAllRanges();
              getSelection().addRange(range);
            }""",
            words,
        )
        page.keyboard.press("c")
        expect(field).to_be_focused()
        write(field, f"About the {words}.")
        page.keyboard.press("Escape")
    expect(drafts).to_have_count(2)
    tops = drafts.evaluate_all(
        "nodes => nodes.map(node => node.getBoundingClientRect().top)"
    )
    assert len(set(tops)) == 2

    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("t")
    page.keyboard.press("c")
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    write(reply, "A reply left unsent.")
    page.locator(".lf-margin-preview .lf-resolve").click()
    # Resolving a thread that holds an unsent reply keeps the thread's own margin
    # marker rather than turning it into a standalone draft marker, undotted while the
    # card still shows the reply and grey-dotted once the card closes.
    thread_marker = page.locator('.lf-margin-face[data-lf-kinds~="comment"]')
    expect(thread_marker).to_have_count(1)
    expect(thread_marker).to_have_accessible_name(re.compile(r"Resolved, "))
    expect(thread_marker.locator(".lf-unread-dot")).to_have_count(0)
    expect(drafts).to_have_count(2)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).not_to_be_visible()
    expect(thread_marker).to_have_count(1)
    expect(thread_marker).to_have_accessible_name(re.compile(r"Resolved · Draft"))
    expect(thread_marker.locator(".lf-unread-dot")).to_have_attribute(
        "data-lf-drafts", ""
    )
    expect(drafts).to_have_count(2)


def test_a_delayed_draft_close_yields_to_a_newer_page_selection(browser, serve):
    """Returning editor focus cannot overwrite a real gesture made before that handoff."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Close focus",
                '<p id="reading">Another passage for the reader to select.</p>'
                '<lf-draft id="local"><pre>Editable source.</pre></lf-draft>',
            )
        ),
        init_script="""(() => {
          const frame=requestAnimationFrame.bind(window);
          window.heldFrames=[];window.holdFrames=false;
          window.requestAnimationFrame=callback=>frame(now=>{
            if(window.holdFrames)heldFrames.push(callback);else callback(now);
          });
          window.releaseFrames=()=>{
            window.holdFrames=false;
            const callbacks=heldFrames.splice(0);
            frame(now=>callbacks.forEach(callback=>callback(now)));
          };
        })();""",
    )
    draft_control(page, "edit", "local").click()
    expect(page.locator("#local leaf-text")).to_be_focused()
    rendered(page)
    # The work Escape queues to close the draft, held behind the frames it waits on.
    drafts_comment_targets.capture_queued_work(page)
    page.evaluate("window.holdFrames=true")
    page.keyboard.press("Escape")
    drafts_comment_targets.end_capture(page)
    expect(page.locator("#local leaf-text")).to_have_count(0)
    page.wait_for_function("heldFrames.length>0", polling=20)
    assert drafts_comment_targets.work_waiting(page) > 0
    start, end = page.locator("#reading").evaluate("""p=>[2,24].map(at=>{
      const range=new Range();range.setStart(p.firstChild,at);range.setEnd(p.firstChild,at+1);
      const box=range.getBoundingClientRect();return [box.left+0.01,box.top+box.height/2];
    })""")
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=5)
    page.mouse.up()
    selected = page.evaluate("getSelection().toString()")
    assert selected
    assert page.evaluate("document.activeElement===document.body")
    page.evaluate("releaseFrames()")
    drafts_comment_targets.work_done.wait(page, polling=20)
    rendered(page)
    assert page.evaluate("document.activeElement===document.body")
    # The shared selection owner may expand partial words; the newer passage remains.
    assert selected in page.evaluate("getSelection().toString()")


@pytest.mark.parametrize("edited", [False, True], ids=["seed", "edited"])
def test_commenting_on_the_same_selection_preserves_the_existing_suggestion(
    browser, serve, edited
):
    """Activating an already captured passage focuses its existing draft and mode."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Selection mode",
                '<h1>Selection mode</h1><p id="words">The same selected passage.</p>',
            )
        ),
    )
    select_words(page, "#words")
    page.keyboard.press("c")
    editor = page.locator(".lf-response-control")
    expect(editor).to_be_focused()
    page.keyboard.press("Tab")
    page.locator(".lf-anchored-comment-box-suggest").click()
    expect(editor).to_have_attribute("placeholder", re.compile(r"^Replacement text"))
    words = "My replacement" if edited else "The same selected passage."
    if edited:
        write(editor, words)
    select_words(page, "#words")
    rendered(page)
    page.keyboard.press("c")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", words)
    expect(editor).to_have_attribute("placeholder", re.compile(r"^Replacement text"))


def datum_draft_url(serve, *, identified=False):
    """Serve a projected subject whose rendering can change independently of its identity."""
    return serve(
        leaf_page(
            "Datum draft",
            f'<lf-draft-subject id="subject"{" identified" if identified else ""}>'
            "</lf-draft-subject>",
        ),
        layer_registry={
            "lf-draft-subject": {
                "description": "A datum whose words can change.",
                "attributes": {
                    "properties": {
                        "source": {"type": "string"},
                        "identified": {"type": "boolean"},
                    },
                    "required": ["id"],
                },
                "content": "empty",
                "inputs": {
                    "words": {
                        "contract": "text-document",
                        "source": "source",
                        "property": "value",
                    }
                },
                "example": '<lf-draft-subject id="example"></lf-draft-subject>',
            }
        },
        layer_widgets={
            "lf-draft-subject.js": (WIDGET_FIXTURES / "draft-subject.js").read_text()
        },
    )


def test_changed_datum_words_keep_the_draft_on_that_datum(browser, serve):
    """The resolver's canonical datum fallback owns placement after its quote changes."""
    page = open_page(browser, datum_draft_url(serve))
    select_words(page, "#subject p:first-child")
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    write(field, "Keep this datum's original quotation.")
    page.locator("#subject").evaluate("el => el.show('Changed datum words.')")
    rendered(page)
    expect(field).to_be_focused()
    attachment = page.locator(".lf-anchored-comment-box").evaluate("""bar => {
      let frame = bar;
      while (getComputedStyle(frame).positionAnchor === 'auto') frame=frame.parentElement;
      return {name: getComputedStyle(frame).positionAnchor,
        datum: getComputedStyle(document.querySelector('#subject p')).anchorName};
    }""")
    assert attachment["name"] in attachment["datum"].split(", "), attachment


def test_a_mirrored_datum_retarget_does_not_reopen_a_dismissed_response(
    browser, serve, one_user
):
    url = datum_draft_url(serve, identified=True)
    first = open_page(browser, url, context=one_user)
    first.locator("#subject p:first-child").click(modifiers=["Alt"])
    write(first.locator(".lf-response-control"), "A shared identified subject.")
    first.keyboard.press("Escape")
    first.mouse.click(5, 600)
    expect(first.locator(".lf-anchored-comment-box")).not_to_be_visible()
    second = open_page(browser, url, context=one_user)
    second.keyboard.press("Escape")
    second.locator("#subject").evaluate(
        "el => el.show('Original datum words.', 'next')"
    )
    rendered(second)
    second.locator("#subject p:first-child").click(modifiers=["Alt"])
    words = "This rendering is now the shared draft's subject."
    write(second.locator(".lf-response-control"), words)
    # The second tab's words reach the first, whose box stays put away and opens on them.
    [context] = [ctx for ctx in stored_drafts(second) if ctx.startswith("comment:")]
    heard_draft(first, context, words)
    expect(first.locator(".lf-anchored-comment-box")).not_to_be_visible()
    first.keyboard.press("g")
    first.keyboard.press("i")
    expect(first.locator(".lf-response-control")).to_have_js_property("value", words)
