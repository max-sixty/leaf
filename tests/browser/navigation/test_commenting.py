"""Commenting with `c`: what a comment lands on, where its box opens, and how its keys
type and send."""

import math
import re

import pytest
from in_page import focus, navigation_commenting
from interact_support import append_carried_log_record, append_command
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    SEATED_QUESTION_LAYER,
    SEATED_QUESTION_WIDGETS,
    panel_comment,
)
from render_cases_layout import serious_axe_violations
from render_cases_navigation import DISCLOSED_PAGE, NOTED_PAGE, TARGETS_PAGE, _publish
from render_cases_widgets import SQUEEZED_BOARD_PAGE, WHERE_I_STAND_PAGE
from render_harness import (
    INLINE_PAGE,
    LONG_PAGE,
    WORDS_RECTS,
    allow_clipboard,
    draft_control,
    expect_panel_says,
    expect_questions_answered,
    field_press,
    gesture_writes,
    hold_selection,
    leaf_page,
    open_page,
    open_versions,
    page_comment,
    panel_control,
    panel_field,
    panel_settled,
    panel_view,
    resized,
    round_trip,
    scroll_followers,
    scroll_settled,
    select,
    sending,
    show_done,
    stored_drafts,
    suggestion_control,
    told,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import open_questions
from leaf_dev.in_page import raised_errors
from leaf_dev.rings import ring_faults, rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed


def words_box(page, selector, words):
    """The first line box of `words` in `selector`'s text."""
    return page.locator(selector).evaluate(
        f"(root, words) => ({WORDS_RECTS})(root, words)[0].toJSON()", words
    )


def word_at(page, selector, word):
    """The middle of `word` in `selector`, for a real press on it."""
    box = words_box(page, selector, word)
    return {"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}


def test_reactionless_other_responses_can_turn_the_compact_field_into_a_suggestion(
    browser, serve
):
    """A reactionless layer keeps Suggest in the compact response fallback."""
    page = open_page(
        browser,
        serve(INLINE_PAGE, layer_registry={"$reactions": {"emoji": []}}),
    )
    page.locator("#p").click(click_count=3)
    box = page.locator(".lf-response-control")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(box).not_to_be_focused()
    expect(box).to_have_attribute("placeholder", "Comment… c")
    page.keyboard.press("c")
    expect(box).to_be_focused()
    expect(box).to_have_attribute("placeholder", re.compile(r"^Comment… .*⏎$"))
    send = page.locator(
        ".lf-anchored-comment-box-draft leaf-composition-field > .lf-compose-field > .lf-compose-submit"
    )
    expect(send.locator('svg[data-lf-icon="send"]')).to_have_count(1)
    field_box = box.bounding_box()
    action = page.locator(".lf-compose-field").get_by_role(
        "button", name="Other responses", exact=True
    )
    send_box = action.bounding_box()
    assert (
        field_box["x"]
        < send_box["x"]
        < send_box["x"] + send_box["width"]
        < (field_box["x"] + field_box["width"])
    )
    assert (
        field_box["y"]
        < send_box["y"]
        < send_box["y"] + send_box["height"]
        < (field_box["y"] + field_box["height"])
    )
    expect(send).to_have_attribute("aria-label", "Comment")

    page.keyboard.press("Tab")
    choices = page.locator(".lf-anchored-comment-box")
    suggest = choices.locator(".lf-anchored-comment-box-suggest")
    expect(choices).to_be_visible()
    expect(suggest).to_be_focused()

    page.keyboard.press("Enter")
    expect(box).to_be_focused()
    expect(box).to_have_attribute("placeholder", re.compile(r"^Replacement text .*⏎$"))
    expect(send).to_have_attribute("aria-label", "Suggest")
    assert "A paragraph carrying bold text and emphasis inside it" in box.evaluate(
        "box => box.value"
    )
    rendered(page)
    expect(box).to_have_attribute("placeholder", re.compile(r"^Replacement text .*⏎$"))

    # The option that turned the field to a suggestion now offers the way back.
    page.keyboard.press("Tab")
    expect(suggest).to_be_focused()
    expect(suggest.locator('svg[data-lf-icon="comment"]')).to_be_visible()
    expect(suggest).to_have_attribute("aria-label", "Comment")


def test_a_passage_selection_keeps_native_copy_and_context_menu(browser, serve):
    """Leaf may offer a response without taking the browser's selection gestures."""
    context = allow_clipboard(
        browser.new_context(
            viewport={"width": 1200, "height": 900},
        )
    )
    page = open_page(browser, serve(INLINE_PAGE), context=context)
    paragraph = page.locator("#p")
    paragraph.click(click_count=3)
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()

    selected = page.evaluate("() => getSelection().toString()")
    assert "A paragraph carrying" in selected
    is_mac = page.evaluate(
        "() => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)"
    )
    page.keyboard.press("Meta+c" if is_mac else "Control+c")
    assert page.evaluate("() => navigator.clipboard.readText()") == selected

    page.evaluate(
        """() => {
              window.lfContextMenu = null;
              document.addEventListener('contextmenu', event => {
                setTimeout(() => {
                  window.lfContextMenu = {
                    prevented: event.defaultPrevented,
                    selection: getSelection().toString(),
                  };
                });
              }, {capture: true, once: true});
            }"""
    )
    paragraph.click(button="right")
    page.wait_for_function("() => window.lfContextMenu !== null")
    assert page.evaluate("() => window.lfContextMenu") == {
        "prevented": False,
        "selection": selected,
    }


def test_comment_enters_the_selected_passage_s_field_and_takes_its_letters(
    browser, serve
):
    """Comment enters a selected passage's field, where letters and `?` are words; once
    the field closes, the page's own keys answer again. When search takes the selected
    words, their field goes too, so a field showing `c` is always where `c` goes."""
    url = serve(TARGETS_PAGE)
    _publish(serve.page_dir, 2, TARGETS_PAGE, "two")
    page = open_page(browser, url)
    help_el = page.locator(".lf-command-reference")

    # Nothing in hand: the reference names the page comment `c` enters directly.
    page.keyboard.press("?")
    expect(help_el).to_contain_text("Comment on the page")
    page.keyboard.press("Escape")

    # A real selection keeps the browser selection until Comment explicitly enters its
    # field. Once there, letters and `?` belong to the comment rather than falling through
    # to page shortcuts.
    box = page.locator("#prose").bounding_box()
    select(
        page,
        (box["x"] + 1, box["y"] + 4),
        (box["x"] + box["width"] - 1, box["y"] + box["height"] - 4),
        steps=12,
    )
    field = page.locator(".lf-response-control")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(field).not_to_be_focused()
    # Search takes the browser's selection into its box, and the passage's field goes
    # with it while search holds focus, so Escape brings the user back to no field.
    # `g v` restores the selection, and `c` enters its field.
    selected = page.evaluate("() => getSelection().toString()")
    page.keyboard.press("/")
    expect(page.get_by_role("searchbox", name="Search page text")).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "expected => getSelection().toString() === expected", arg=selected
    )
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.press("c")
    expect(field).to_have_js_property("value", "c")
    page.keyboard.type("?")
    expect(field).to_have_js_property("value", "c?")
    page.keyboard.press("Escape")
    focus.release_focus(page)

    open_versions(page)
    expect(page.locator(panel_view("versions"))).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("versions"))).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("menu"))).to_have_count(0)

    page.keyboard.press("?")
    expect(help_el).to_be_visible()
    page.keyboard.press("Escape")
    expect(help_el).to_be_hidden()

    # An explicit visual target follows the same contract, but its accessible field name
    # identifies the item rather than a quoted passage.
    page.locator("#fig svg").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile("figure"))
    page.keyboard.press("Escape")


def test_a_passage_s_field_left_for_another_target_shows_no_c(browser, serve):
    """`c` comments on the target the user stands on, so a passage's field they left for
    another target no longer shows `c`, and `c` opens the field on that target."""
    page = open_page(
        browser,
        serve(
            TARGETS_PAGE.replace(
                "</main>", '<p><a id="later" href="#t">Later</a></p></main>'
            )
        ),
    )
    box = page.locator("#prose").bounding_box()
    select(
        page,
        (box["x"] + 1, box["y"] + 4),
        (box["x"] + box["width"] - 1, box["y"] + box["height"] - 4),
        steps=12,
    )
    field = page.locator(".lf-response-control")
    expect(field).to_have_attribute("placeholder", "Comment… c")
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(page.locator("#later")).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile("A paragraph"))
    expect(field).to_have_attribute("placeholder", "Comment…")
    page.keyboard.press("c")
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile("Later"))


def test_a_press_that_drops_the_selected_words_takes_c_from_their_field(browser, serve):
    """A press elsewhere drops the selected words, so their field shows no `c` while the
    press is held. `c` then comments on the page while nothing is selected, and on the
    words a drag has reached once it reaches some. The press lands on the heading, which
    the box under the paragraph leaves clear."""
    page = open_page(browser, serve(TARGETS_PAGE))
    prose = page.locator("#prose").bounding_box()
    heading = page.locator("#t").bounding_box()
    field = page.locator(".lf-response-control")
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')
    y = heading["y"] + heading["height"] / 2

    def select_prose():
        select(
            page,
            (prose["x"] + 1, prose["y"] + 4),
            (prose["x"] + prose["width"] - 1, prose["y"] + prose["height"] - 4),
            steps=12,
        )
        expect(field).to_have_attribute("placeholder", "Comment… c")
        page.mouse.move(heading["x"] + 1, y)
        page.mouse.down()
        expect(field).to_have_attribute("placeholder", "Comment…")

    select_prose()
    page.keyboard.press("c")
    expect(comment).to_be_focused()
    page.mouse.up()
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    select_prose()
    page.mouse.move(heading["x"] + heading["width"] - 1, y, steps=8)
    page.wait_for_function("() => String(getSelection()).includes('Targets')")
    expect(field).to_have_attribute("placeholder", "Comment…")
    page.keyboard.press("c")
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile("Targets"))
    page.mouse.up()


def test_a_drag_still_selecting_words_shows_c_on_no_box(browser, serve):
    """A drag from the space before a selected word, straight back over the word, holds
    that word again, and its box still stands. `c` comments on whatever the drag then
    holds, so the box shows no `c` while the drag runs, however far it reaches, and `c`
    moves the box onto the words held."""
    page = open_page(browser, serve(TARGETS_PAGE))
    word = words_box(page, "#prose", "paragraph")
    y = math.floor(word["y"] + word["height"] / 2)
    page.mouse.dblclick(word["x"] + word["width"] / 2, y)
    box = page.locator(".lf-response-control")
    expect(box).to_have_attribute("placeholder", "Comment… c")
    spaced = words_box(page, "#prose", " paragraph")
    hold_selection(
        page,
        (spaced["x"] + 1, y),
        (word["right"] - 0.25, y),
        steps=1,
        frame_the_press=True,
    )
    page.wait_for_function("() => String(getSelection()) === ' paragraph'")
    rendered(page)
    expect(box).to_be_visible()
    expect(box).to_have_attribute("aria-label", re.compile(r"“paragraph”"))
    expect(box).to_have_attribute("placeholder", "Comment…")
    far = word_at(page, "#prose", "enough")
    page.mouse.move(far["x"], y, steps=4)
    page.wait_for_function("() => String(getSelection()).includes('with')")
    rendered(page)
    expect(box).to_be_visible()
    expect(box).to_have_attribute("placeholder", "Comment…")
    expect(panel_field(page)).not_to_have_attribute(
        "placeholder", re.compile("Comment… c")
    )
    page.keyboard.press("c")
    expect(box).to_be_focused()
    expect(box).to_have_attribute("aria-label", re.compile(r"“paragraph with en"))
    page.mouse.up()


def test_a_drag_from_a_lone_space_into_words_takes_c_from_the_page_s_field(
    browser, serve
):
    """A drag holding only the space before a word leaves `c` on the page's field,
    since `c` can't comment on a space. Once the drag reaches the word, `c` comments on
    what the drag holds, so the page's field shows no `c`."""
    page = open_page(browser, serve(TARGETS_PAGE))
    word = words_box(page, "#prose", "paragraph")
    y = math.floor(word["y"] + word["height"] / 2)
    spaced = words_box(page, "#prose", " paragraph")
    hold_selection(page, (spaced["x"] + 1, y), (word["x"] + 1, y), steps=2)
    page.wait_for_function("() => String(getSelection()) === ' '")
    rendered(page)
    expect_panel_says(page, "Comment… c")
    page.mouse.move(word["right"] + 1, y, steps=4)
    page.wait_for_function("() => String(getSelection()) === ' paragraph'")
    rendered(page)
    expect(panel_field(page)).not_to_have_attribute(
        "placeholder", re.compile("Comment… c")
    )
    page.keyboard.press("c")
    box = page.locator(".lf-response-control")
    expect(box).to_be_focused()
    expect(box).to_have_attribute("aria-label", re.compile(r"“paragraph”"))
    page.mouse.up()


def test_a_press_that_drops_restored_words_withdraws_the_panel_s_offer(browser, serve):
    """`g v` restores words the panel's field then quotes. A press elsewhere drops them,
    and the field stops quoting them as it does, so `c` comments on the page, which the
    field then says, rather than on words no longer selected."""
    page = open_page(browser, serve(TARGETS_PAGE))
    prose = page.locator("#prose").bounding_box()
    caption = page.locator("#fig figcaption").bounding_box()
    select(
        page,
        (prose["x"] + 1, prose["y"] + 4),
        (prose["x"] + prose["width"] - 1, prose["y"] + prose["height"] - 4),
        steps=12,
    )
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.keyboard.press("g")
    page.keyboard.press("v")
    expect_panel_says(page, "A paragraph")
    page.mouse.move(caption["x"] + 1, caption["y"] + caption["height"] / 2)
    page.mouse.down()
    expect_panel_says(page, "A paragraph", says=False)
    page.keyboard.press("c")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.mouse.up()


def test_a_press_still_selecting_words_offers_none_in_the_panel(browser, serve):
    """A Shift-press extending words `g v` restored, then dragging back over fewer, is
    still selecting: the panel's field quotes none of the words meanwhile, though Shift
    goes up mid-press, and `c` comments on the words selected when it is pressed."""
    page = open_page(browser, serve(TARGETS_PAGE))
    word = word_at(page, "#prose", "paragraph")
    page.mouse.dblclick(word["x"], word["y"])
    expect(page.locator(".lf-response-control")).to_have_attribute(
        "placeholder", "Comment… c"
    )
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.keyboard.press("g")
    page.keyboard.press("v")
    expect_panel_says(page, "paragraph")
    far = word_at(page, "#prose", "select")
    page.keyboard.down("Shift")
    page.mouse.move(far["x"], far["y"])
    page.mouse.down()
    page.keyboard.up("Shift")
    expect_panel_says(page, "paragraph", says=False)
    near = word_at(page, "#prose", "enough")
    page.mouse.move(near["x"], near["y"], steps=6)
    expect_panel_says(page, "words in it", says=False)
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile(r"“paragraph with en"))
    page.mouse.up()


def test_c_on_the_element_holding_a_drafted_passage_comments_on_the_element(
    browser, serve
):
    """A passage's draft stays with its words when the user stands on the element
    holding them: the element is a subject of its own, so the passage's field shows no
    `c`, and `c` comments on the element."""
    page = open_page(
        browser,
        serve(TARGETS_PAGE.replace('<p id="prose">', '<p id="prose" tabindex="0">')),
    )
    word = word_at(page, "#prose", "paragraph")
    page.mouse.dblclick(word["x"], word["y"])
    field = page.locator(".lf-response-control")
    expect(field).to_have_attribute("placeholder", "Comment… c")
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.type("Only this word")
    page.keyboard.press("Shift+Tab")
    expect(page.locator("#prose")).to_be_focused()
    passage = field.get_attribute("aria-label")
    page.keyboard.press("c")
    expect(field).to_be_focused()
    expect(field).not_to_have_attribute("aria-label", passage)


def test_submit_shortcuts_activate_the_controls_that_promise_the_action(browser, serve):
    """The anchored comment box sends with Enter, which its box advertises as its own keys, and the
    draft saves with its advertised Mod+Enter."""
    html = TARGETS_PAGE.replace(
        "</main>", '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft></main>'
    )
    page = open_page(browser, serve(html))

    box = page.locator("#prose").bounding_box()
    select(
        page,
        (box["x"] + 1, box["y"] + 4),
        (box["x"] + box["width"] - 1, box["y"] + box["height"] - 4),
        steps=12,
    )
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
    field = page.locator(".lf-response-control")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(field).not_to_be_focused()
    page.keyboard.press("c")
    expect(field).to_be_focused()
    write(field, "Send through the compact control.")
    page.keyboard.press("Shift+Enter")
    expect(field).to_have_js_property("value", "Send through the compact control.\n")
    expect(field).to_have_attribute(
        "aria-keyshortcuts", "Enter Meta+Enter Control+Enter"
    )
    with sending(page, "the anchored comment box shortcut"):
        page.keyboard.press("Enter")
    expect(anchored_comment_box).to_be_hidden()
    # The send left the user on the new thread's card. Leave it for its passage, then
    # let go of both before opening the draft below.
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).to_be_hidden()

    draft_control(page, "edit", "plan").click()
    editor = page.locator("#plan leaf-text")
    write(editor, "Save through the visible control.")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("Keep the second line.")
    expect(editor).to_have_js_property(
        "value", "Save through the visible control.\nKeep the second line."
    )
    expect(editor).to_have_attribute(
        "aria-keyshortcuts", "Meta+s Control+s Meta+Enter Control+Enter Escape"
    )
    with sending(page, "the draft shortcut"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator("#plan .lf-draft-body")).to_contain_text(
        "Keep the second line."
    )

    round_trip(page)


def test_touch_return_keeps_newlines_until_the_user_taps_submit(browser, serve):
    html = TARGETS_PAGE.replace(
        "</main>", '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft></main>'
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve(html), context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")

    field = page_comment(page)
    write(field, "First paragraph")
    field.press("Enter")
    field.type("Second paragraph")
    expect(field).to_have_js_property("value", "First paragraph\nSecond paragraph")
    expect(field).to_have_attribute(
        "aria-keyshortcuts", "Meta+Enter Control+Enter Meta+Shift+s Control+Shift+s"
    )
    expect(field).to_be_visible()
    with sending(page, "the touch comment"):
        field.locator("xpath=..").locator(".lf-compose-submit").click()

    draft_control(page, "edit", "plan").click()
    editor = page.locator("#plan leaf-text")
    write(editor, "First paragraph")
    editor.press("Enter")
    editor.type("Second paragraph")
    expect(editor).to_have_js_property("value", "First paragraph\nSecond paragraph")
    expect(editor).to_have_attribute(
        "aria-keyshortcuts", "Meta+s Control+s Meta+Enter Control+Enter Escape"
    )
    with sending(page, "the touch draft"):
        draft_control(page, "save", "plan").click()
    expect(page.locator("#plan .lf-draft-body")).to_contain_text("Second paragraph")


def test_c_comments_on_what_the_user_is_located_in(browser, serve):
    """Focus supplies an element anchor. A `c` that read the 💬 alone would give a user
    working from the keys two destinations where explicit pointer targeting has
    three: an item, a quote, or the whole page. A
    focused link would put them on an option and the box that opened would still say
    "Comment on the page" — the ⌥ aim's "the item under the pointer" with no twin for
    the cursor.

    Where they are located is the unanswered decision first, because that is what the page
    has already told them: Leaf rings the whole question when q/Q lands on its control.
    Below a decision it is the innermost item, which is the aim's own reading — so a focused
    link speaks for the paragraph holding it, no id of its own being what an anchor needs.

    One box either way: `commentOnTarget` writes `{section: item.id}`, which is the anchor a
    widget's own thread seat collects, so a remark made here lands in that seat's
    thread rather than beside it. Reaching for the seat directly instead would be five
    questions — escaping an author's id, whether the box can take focus, which box when
    the seat holds several, what design mode files, where the user already stood — for
    a focus landing.

    The control is the same press from the same page with the user located nowhere in
    it, where `c` opens the page-comment box rather than this item's anchored comment box. Without it a
    green here would follow just as well from an anchored comment box that opened on everything.

    Focus is dropped between the phases rather than backed out of, because each press
    lands the user in a box and the typing scope owns the letter there."""
    page = open_page(browser, serve(WHERE_I_STAND_PAGE))
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')

    def drop():
        if (
            page.locator(".lf-anchored-comment-box-draft").count()
            or page.locator('.lf-fp-field leaf-text[name="comment"]:focus').count()
        ):
            page.keyboard.press("Escape")
        page.evaluate("() => document.activeElement?.blur()")

    # Located nowhere in the page: the page itself is the contextual target.
    page.keyboard.press("c")
    expect(comment).to_be_focused()
    drop()

    # A decision: the anchored comment box opens on the question rather than on the option the
    # walk happens to stand the user on, and rather than on the page.
    page.keyboard.press("q")
    expect(page.locator("#shape-decision")).to_have_attribute("data-lf-question", "1")
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text(
        "group · Which material?"
    )
    drop()

    # A settled group: not a decision at all, and the thread seat it still holds is
    # inside `hidden="until-found"`, so a press that reached into the seat focused a box
    # that cannot take focus and did nothing at all. Named by the question holding it
    # rather than by "options", which the anchored comment box standing open from the phase above
    # already says — an assertion true before the press is no assertion about the press.
    page.locator("#settled .lf-settled").focus()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text(
        "Should we keep it?"
    )
    drop()

    # A decision with no seat: focus on its action names the rewrite, and the anchored comment box
    # anchors there rather than on the page.
    rendered(page)
    rewrite_action = suggestion_control(page, "sug-window", "accept")
    rewrite_action.focus()
    expect(rewrite_action).to_be_focused()
    expect(page.locator("#sug-window")).to_have_attribute("data-lf-question", "1")
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text("rewrite")
    drop()

    # A link inside a question, open and settled: the same markup, and the same answer.
    # Located in a decision is not working one — a user who focused a link has named
    # something more particular than the question around it, and answering the question
    # there would both override what they named and make the reply turn on whether that
    # question happened to be open. The settled one is the contrast that shows the
    # openness doing it: it says "option", where an open one answered as the question
    # would say "options".
    for expected_id in ("sh-steel", "st-keep"):
        drop()
        rendered(page)
        if expected_id == "st-keep":
            settled = page.locator("#settled .lf-settled")
            settled.click()
            expect(settled).to_have_attribute("aria-expanded", "true")
        link = page.locator(f"#{expected_id} a")
        link.focus()
        expect(link).to_be_focused()
        page.keyboard.press("c")
        expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
        assert page.evaluate(
            "() => document.querySelector('.lf-anchored-comment-box-draft blockquote')?.textContent ?? ''"
        ).startswith("§ option · "), "the box named the question, not the option"
        drop()

    # Below any item, the innermost item: the paragraph the focused link sits in.
    rendered(page)
    passage_link = page.locator("#p1 a")
    passage_link.focus()
    expect(passage_link).to_be_focused()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text("paragraph")


# A window whose reading column leaves a comment box's width beside it.
ROOM_IN_THE_MARGIN = (1440, 900)
AN_ASK_THEN_READING = leaf_page(
    "An ask, then reading",
    '<h1>An ask, then reading</h1><lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2>'
    '<lf-options id="routes">'
    '<lf-option id="left">Take the left route</lf-option>'
    '<lf-option id="right">Take the right route</lf-option>'
    '</lf-options></lf-group><div style="height:4000px">Reading on</div>',
)


def test_where_c_goes_shows_before_the_press(browser, serve):
    """On a target, the box stands beside it wearing `c`, in the field's own place, so
    the press moves nothing. It stands over the margin entry it covers, the target's own
    question entry included, though that entry rises at the user's location. Before
    that, with the ask waiting, the panel's row offers Next question and its `q` rather
    than Comment and `c`. The box at rest goes with the focus that raised it and takes
    no Escape step: the field's Escape returns to the target, and the target's lets go
    of everything."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    rest = page.locator(".lf-anchored-comment-box-rest")
    press = field_press(page)

    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    expect(press.locator("kbd")).to_have_text("q")
    expect(rest).to_be_hidden()

    page.keyboard.press("q")
    expect(rest).to_be_visible()
    expect(rest.locator("kbd")).to_have_text("c")
    expect(rest).to_have_accessible_name("Comment…")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    resting = rest.bounding_box()
    entry = page.locator('.lf-margin-entry[data-lf-kinds~="question"]').bounding_box()
    met = resting["y"], entry["y"] + entry["height"]
    assert met[0] < met[1], f"the box {resting} stands clear of the entry {entry}"
    assert page.evaluate(
        "([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.lf-anchored-comment-box-rest'))",
        [entry["x"] + entry["width"] / 2, sum(met) / 2],
    ), "the question entry stands over the box"

    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(rest).to_be_hidden()
    assert (
        page.locator(".lf-anchored-comment-box .lf-compose-field").bounding_box()
        == resting
    )

    page.keyboard.press("Escape")
    expect(page.locator("#route")).to_be_focused()
    expect(rest).to_be_visible()
    assert rest.bounding_box() == resting

    page.keyboard.press("Escape")
    expect(page.locator("#route")).not_to_be_focused()
    expect(rest).to_be_hidden()


def test_the_box_at_rest_shows_the_words_kept_on_its_target(browser, serve):
    """A comment put away on a target leaves its words where the empty box says
    Comment…, upright as the open box writes them and read as the margin reads a draft,
    before the `c` that opens the box on them. Words longer than the box are cut short
    before the key, and its title reads them whole."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    rest = page.locator(".lf-anchored-comment-box-rest")
    words = rest.locator(".lf-compose-placeholder-words")
    field = page.locator(".lf-response-control")
    typed = (
        "Take the **left** one, since the right one waits on a lock that the other "
        "write holds for the whole of its read."
    )
    said = typed.replace("**", "")
    page.keyboard.press("q")
    page.keyboard.press("c")
    page.keyboard.type(typed)
    page.keyboard.press("Escape")
    expect(page.locator("#route")).to_be_focused()
    expect(words).to_have_text(said)
    expect(rest.locator(".lf-compose-placeholder")).to_have_css("font-style", "normal")
    key = rest.locator("kbd")
    expect(key).to_have_text("c")
    assert key.bounding_box()["x"] + key.bounding_box()["width"] <= (
        rest.bounding_box()["x"] + rest.bounding_box()["width"]
    )
    assert words.evaluate("(words) => words.scrollWidth > words.clientWidth")

    rest.hover()
    expect(rest).to_have_attribute("title", said)
    violations, report = serious_axe_violations(page)
    assert violations == [], report

    page.keyboard.press("c")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", typed)


def test_a_press_on_the_box_at_rest_opens_it_beside_its_target(browser, serve):
    """The press leaves focus on the target until the field takes it, since that focus is
    what holds the box up."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    page.keyboard.press("q")
    page.locator(".lf-anchored-comment-box-rest").click()
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text(
        "Which route?"
    )


def test_a_comment_box_is_the_frame_of_the_card_it_becomes(browser, serve):
    """The box stands at the card Send opens, as wide, and inside its one-pixel edge as
    tall as that card's reply box, the height a box written in at a frame's edge takes
    (browser/AGENTS.md, "Shared containers determine control dimensions")."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    page.keyboard.press("q")
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("Take the left one")
    box = page.locator(".lf-anchored-comment-box .lf-compose-field").bounding_box()

    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    reply = card.locator(".lf-thread-reply .lf-compose-field")
    expect(reply).to_be_visible()
    frame = card.bounding_box()
    assert (box["x"], box["width"]) == pytest.approx(
        (frame["x"], frame["width"]), abs=0.5
    )
    assert box["height"] - 2 == pytest.approx(reply.bounding_box()["height"], abs=0.5)


def test_a_comment_box_s_ring_stands_over_an_error_about_it(browser, serve):
    """The ring the box wears while it holds the caret stands one band inside its edge,
    as its card's reply box's does, so an error about the box, which covers its words,
    leaves the ring whole."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    page.keyboard.press("q")
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    raised_errors.raise_about(field, "Draft kept; can't be edited here")
    expect(page.locator(".lf-anchored-comment-box .lf-compose-error")).to_be_visible()
    rendered(page)
    drawn = rings_drawn(page)
    assert any("lf-compose-field" in seen["who"] for seen in drawn), drawn
    assert not (faults := ring_faults(drawn, "under an error")), "\n".join(faults)


def test_the_box_waits_for_the_press_with_no_room_beside_its_target(browser, serve):
    """Without a margin the box at rest would lie on the page's own controls, where the
    next press would open it, so it waits for `c`, which opens it as ever."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, 700, 800)
    page.keyboard.press("q")
    expect(page.locator("#route")).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    expect(page.locator(".lf-anchored-comment-box-rest")).to_be_hidden()
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_focused()


def test_the_box_waits_beside_a_control_with_another_to_its_right(browser, serve):
    """A block wider than the prose holds controls past the column's edge. The box at
    rest beside one of them would lie on the next, so only the block's last one has the
    margin beside it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Versions",
                '<h1>Versions</h1><p id="words"><a href="#versions">Words</a></p>'
                '<fieldset id="versions" data-width="wide" style="display: grid;'
                ' grid-template-columns: repeat(5, 1fr); border: 0; margin: 0; padding: 0">'
                + "".join(
                    f'<label id="v{n}"><input type="radio" name="v"> Version {n}</label>'
                    for n in range(5)
                )
                + "</fieldset>",
            )
        ),
    )
    resized(page, 1900, 900)
    rest = page.locator(".lf-anchored-comment-box-rest")
    versions = page.locator("#versions label")
    column = page.locator("#words").bounding_box()
    fourth = versions.nth(3).bounding_box()
    assert fourth["x"] + fourth["width"] > column["x"] + column["width"]
    for n in range(4):
        versions.nth(n).click()
        rendered(page)
        expect(rest).to_be_hidden()
    versions.nth(4).click()
    expect(rest).to_be_visible()


A_PARAGRAPH = leaf_page(
    "A paragraph",
    '<h1>A paragraph</h1><p id="words">The words a comment is about.</p>',
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_open_box_left_too_little_room_stays_in_the_window_with_its_words_and_caret(
    engine, request, serve
):
    """An open comment box in a window shorter than its frame stays in the window,
    held in at its top, with its field in view and the user in it, so the next letter
    goes on where they were typing, there and once room comes back
    (floating-response.js)."""
    page = open_page(request.getfixturevalue(engine), serve(A_PARAGRAPH))
    resized(page, 1440, 800)
    page.locator("#words").click(modifiers=["Alt"], position={"x": 40, "y": 8})
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    page.keyboard.type("Keep these words")
    page.keyboard.press("ArrowLeft")
    box = page.locator(".lf-anchored-comment-box")
    # Shorter than the box's frame and its gaps, tall enough for its field.
    resized(page, 1440, 125)
    rendered(page)
    assert box.evaluate("box => box.offsetHeight > innerHeight - 16")
    assert page.locator(".lf-anchored-comment-box .lf-compose-field").evaluate(
        "frame => { const r = frame.getBoundingClientRect();"
        " return r.top >= 0 && r.bottom <= innerHeight; }"
    )
    expect(field).to_be_focused()
    page.keyboard.type("!")
    resized(page, 1440, 800)
    expect(field).to_be_focused()
    page.keyboard.type("?")
    expect(field).to_have_js_property("value", "Keep these word!?s")


A_TALL_ASK = AN_ASK_THEN_READING.replace(
    "</lf-options></lf-group>",
    '</lf-options><div style="height:3000px">Why each route</div></lf-group>',
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("box", ["resting", "open"])
def test_the_box_beside_a_tall_target_waits_at_the_window_s_top_through_a_scroll(
    engine, request, serve, box
):
    """Beside a target whose top has left the window, the comment box, at rest or open,
    stands at the window's top through the scroll rather than once it ends
    (placement-rules.json, `scroll-held-in`). Each scroll solves it again, as it does
    its card, and an answer writes the box only where an edge takes it in or lets it
    go, so no write follows the scroll. Scrolled past the target's foot and back, the
    box returns beside the foot while that scroll still moves, a box at rest included,
    since whether focus is in sight is read at each scroll (readings/user-place.js). A scroll's
    event comes after the frame that drew it, so the frame in which an edge crosses
    draws the box as the frame before left it, as it does the card."""
    page = open_page(request.getfixturevalue(engine), serve(A_TALL_ASK))
    resized(page, *ROOM_IN_THE_MARGIN)
    page.keyboard.press("q")
    expect(page.locator(".lf-anchored-comment-box-rest")).to_be_visible()
    if box == "open":
        page.keyboard.press("c")
        expect(page.locator(".lf-response-control")).to_be_focused()
        page.keyboard.type("Take the left one")
    # `q` brings the ask to the window's head, where the box's frame, which reserves a
    # card's head line above its field, already meets the window's top; scrolling back
    # stands the box clear of it, so the scroll below has a top to take it to.
    gesture_writes(page, -100)
    rendered(page)
    stood = page.locator(".lf-anchored-comment-box").bounding_box()["y"]
    writes, frames, samples = gesture_writes(
        page, 1500, gesture=navigation_commenting.box_above_route
    )
    held = samples[-1]["read"]["box"]
    assert 0 <= held < stood, (stood, samples)
    past = [sample["read"] for sample in samples if sample["read"]["target"] < held]
    assert len(past) >= frames - 2, samples
    carried = [read for read in past[1:] if abs(read["box"] - held) > 0.5]
    assert not carried, samples
    box_writes = [
        write
        for write in writes
        if any("lf-anchored-comment-box" in step for step in write["target"])
    ]
    assert not scroll_followers(box_writes, frames), box_writes
    foot = page.evaluate(
        "() => document.getElementById('route').getBoundingClientRect().bottom"
    )
    gesture_writes(page, round(foot) + 200)
    _, frames, back = gesture_writes(
        page, -400, gesture=navigation_commenting.box_beside_route_foot
    )
    # A foot in by less than half a pixel shows nothing yet, so it isn't the crossing.
    returned = [sample["read"] for sample in back if sample["read"]["foot"] > 0.5]
    assert len(returned) >= frames // 3, back
    beside = [
        read for read in returned[1:] if read["shown"] and read["box"] < read["foot"]
    ]
    assert len(beside) == len(returned) - 1, back
    if box == "open":
        expect(page.locator(".lf-response-control")).to_be_focused()
        expect(page.locator(".lf-response-control")).to_have_js_property(
            "value", "Take the left one"
        )


def test_a_live_sample_holding_the_keys_raises_no_box_around_it(browser, serve):
    """While focus is in a sample's frame, `c` goes to the sample's page, so that page
    raises the box and the page around it, with its margin, raises none."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A sample",
                '<h1>A sample</h1><lf-sample id="practice" label="Practice" window>'
                '<template id="practice-page" data-sample><h1>Practice</h1>'
                '<lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2><lf-options id="routes">'
                '<lf-option id="left">Take the left route</lf-option>'
                '<lf-option id="right">Take the right route</lf-option>'
                "</lf-options></lf-group></template></lf-sample>",
            )
        ),
    )
    resized(page, *ROOM_IN_THE_MARGIN)
    frame = page.frame_locator("#practice iframe")
    frame.locator("h1").click()
    page.keyboard.press("q")
    expect(frame.locator(".lf-anchored-comment-box[data-lf-rest]")).to_have_count(1)
    expect(page.locator(".lf-anchored-comment-box[data-lf-rest]")).to_have_count(0)


def test_c_writes_where_the_user_reads_once_they_scroll_away_from_focus(browser, serve):
    """Focus stays on the stop, but `c` no longer takes the reader back to it. Out of
    sight, the box goes and `c` enters the panel's field where the page stands, and
    backing out of the field leaves the page there. A scroll back to the stop, with
    focus still on it, returns the box."""
    page = open_page(browser, serve(AN_ASK_THEN_READING))
    resized(page, *ROOM_IN_THE_MARGIN)
    rest = page.locator(".lf-anchored-comment-box-rest")
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')

    def scroll(down):
        page.mouse.move(400, 400)
        page.mouse.wheel(0, 3000 if down else -3000)
        page.wait_for_function(
            "(down) => (down ? scrollY > 2000 : scrollY === 0)", arg=down
        )
        scroll_settled(page)

    page.keyboard.press("q")
    expect(rest).to_be_visible()
    scroll(down=True)
    expect(page.locator("#route")).not_to_be_in_viewport()
    expect(page.locator("#route")).to_be_focused()
    expect(rest).to_be_hidden()

    scroll(down=False)
    expect(rest).to_be_visible()

    scroll(down=True)
    away = page.evaluate("scrollY")
    page.keyboard.press("c")
    expect(comment).to_be_focused()
    assert page.evaluate("scrollY") == away
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()
    rendered(page)
    assert page.evaluate("scrollY") == away


def test_the_ring_holds_on_a_seat_the_agent_has_still_to_answer(browser, serve):
    """Where the user is located and what the user still owes are two facts, and a
    widget whose seat holds a thread waiting on the agent is where they part. Its seat
    holds the words the user just wrote, its answer is unmade and its controls are live,
    and it has left Questions because the next word there is the agent's — but the user
    is located in it all the same, and it is still the question they are working.

    Read off the user's list, both the ring and `c` would go with the count: the moment
    the remark was sent the ring would leave from under the user, and `c` would fall
    through from the thread they had started to whichever item their focus happened to
    rest in. That starts a second thread rather than continuing the first, so the next
    line of a remark would land somewhere the first line was not. The agent's reply
    would move both back, though nothing the user did had moved either; the reply
    phase here is what says the ring has stopped tracking the count rather than merely
    tracking it late. `c` names the user's own thread throughout, because its target,
    the widget, lies within the question the user holds (`commentDestination`), and the
    press lands in that thread's reply box.

    A picked group is the control on the other side. It is answered, so it is off both
    readings and must stay off: the switch is about a seat the user is mid-sentence in,
    not about reopening what a pick has closed.

    The seat and the question are the project widget SEATED_QUESTION_ENTRY declares, for the
    reason test_a_seat_thread_leaves_the_pick_it_is_about_live gives."""
    url = serve(
        leaf_page(
            "mid-sentence",
            """
<h1 id="t">Mid-sentence</h1>
<lf-group id="shape-decision" label="Galvanised steel for the frame?"><h2 id="shape-decision-h">Galvanised steel for the frame?</h2>
<lf-verdict id="shape" asks>Drop-in, and it needs no sealing.</lf-verdict></lf-group>
<lf-group id="picked-decision" label="Should we keep it?"><h2 id="picked-decision-h">Should we keep it?</h2>
<lf-options id="picked">
  <lf-option id="pk-keep" label="Keep it"><strong>Keep it</strong> Settled by a pick.</lf-option>
  <lf-option id="pk-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></lf-group>
<p id="p2">A passage carrying
<lf-suggestion id="sug-window">
  <lf-old>Refill every feeder each morning.</lf-old>
  <lf-new>Refill when the camera shows it half-empty.</lf-new>
</lf-suggestion></p>
""",
        ),
        layer_registry=SEATED_QUESTION_LAYER,
        layer_widgets=SEATED_QUESTION_WIDGETS,
    )
    d = serve.page_dir
    append_command(
        d,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picked",
            "verb": "choose",
            "detail": {"value": ["pk-keep"]},
            "answered": True,
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Steel, unless the sealing is quick?",
            "anchor": {"element": "shape"},
        },
    )

    page = open_page(browser, url)

    # The completion count includes every active question: the logged pick is complete;
    # the seated question and suggestion are not.
    expect_questions_answered(page, "1/3")
    # In Questions the seated question is the agent's: the comment in its seat is owed a
    # reply, which stands for it, so it is neither the user's question nor done.
    panel_control(page, "work-list").click()
    panel_settled(page, view="work-list")

    def card(source):
        return page.locator(f".lf-fp-work-item[data-lf-key='widget:{source}']")

    expect(card("shape")).to_have_count(0)
    expect(card("sug-window")).to_have_count(1)
    # The picked group has left the user's list for its Done.
    show_done(page)
    expect(card("picked")).to_have_attribute("data-lf-list", "done")
    page.locator(".lf-fp-filters button").nth(2).click()
    # The agent owes the comment a reply, beside the update the logged pick hands it.
    agent_rows = page.locator('.lf-fp-work-item[data-lf-list="agent"]')
    expect(
        agent_rows.filter(has_text="Steel, unless the sealing is quick?")
    ).to_have_count(1)
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    # And with it shut, which is every other reading below.
    page.locator("#shape .lf-settle").focus()
    expect(page.locator("#shape-decision")).to_have_attribute("data-lf-question", "1")
    # The count is completion, not the open walk's position, so focus leaves it stable.
    expect_questions_answered(page, "1/3")

    # Answering hands the question back, and the count moves while the ring does not.
    # Focus is not touched again from here, so the ring read below is the one painted
    # above: blurring and coming back would re-derive it and repeat the phase instead of
    # measuring that it stayed through the news.
    #
    # The source is the user's again once the thread in its answer control has
    # been answered.
    roots = [e["id"] for e in events_model.read_events(d) if e.get("kind") == "comment"]
    for root in roots:
        append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "revision": 1,
                "parent": root,
                "text": "Sealing is an afternoon.",
            },
        )
    told(page)
    # Back on the user's open list, the same question is still incomplete, so the
    # completion count remains stable.
    expect_questions_answered(page, "1/3")
    expect(page.locator("#shape .lf-settle")).to_be_focused()
    expect(page.locator("#shape-decision")).to_have_attribute("data-lf-question", "1")

    # And the press means that thread, so the next line joins the one the first line
    # opened rather than starting another on the question or the widget. Whichever surface
    # draws the thread is the destination's choice; which thread it is is this test's.
    page.keyboard.press("c")
    page.wait_for_function(
        """root => {
          let at = document.activeElement;
          while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
          return at?.matches('.lf-thread-reply leaf-text')
            && at.closest('.lf-page-thread')?.dataset.lfThread === root;
        }""",
        arg=roots[0],
    )
    expect(page.locator(".lf-response-control")).to_be_hidden()
    page.evaluate("() => document.activeElement?.blur()")

    # The picked group is the control on the other side: answered, so off both readings,
    # and the switch leaves it there. Read after the repaint, because the ring is
    # painted in the shared repaint frame — an absence read in the same round trip as
    # the focus is the frame before the paint, and stays green while a ring lands here a
    # frame later.
    page.locator("#picked .lf-pick").first.focus()
    rendered(page)
    assert page.locator("[data-lf-question]").count() == 0, (
        "an answered group wears the ring the switch was not about"
    )


def test_c_in_a_thread_reaches_that_threads_own_box(browser, serve):
    """Comment focuses the open panel thread's reply, live or resolved.

    Resolved panel threads keep a reply box: sending there reopens the thread.
    The shortcut must retain that recipient rather than start a page comment.
    """
    url = serve(PANEL_PAGE)
    d = serve.page_dir
    live = panel_comment(d, "Six weeks reads long.", {"element": "lede"})
    gone = panel_comment(d, "Settled already.", {"element": "how-cap"})
    append_carried_log_record(d, {"kind": "resolve", "author": "user", "thread": gone})

    page = open_page(browser, url)

    # Located in the thread open in the panel, it means that thread's reply box.
    view = open_panel_thread(page, live)
    view.focus()
    expect(view).to_be_focused()
    page.evaluate("scrollTo(0, document.scrollingElement.scrollHeight)")
    scroll_settled(page)
    before_scroll = page.evaluate("scrollY")
    assert before_scroll > 0, "the page must be away from the thread's passage"
    page.keyboard.press("c")
    expect(panel_field(page)).to_be_focused()
    expect(panel_field(page)).to_have_attribute("name", "reply")
    scroll_settled(page)
    assert page.evaluate("scrollY") == before_scroll

    # And Esc gives that press back: the thread, then the panel. In the panel the old
    # class-only reading and the new climb agree, so this is the consistency half rather
    # than the gate — test_c_in_a_seated_thread_reaches_the_thread_it_is_in is what
    # actually goes red if the climb regresses, the page being where they diverge.
    page.keyboard.press("Escape")
    expect(view).to_be_focused()
    page.evaluate("() => document.activeElement?.blur()")

    # A resolved panel thread still offers its own reply box.
    open_panel_thread(page, gone).focus()
    page.keyboard.press("c")
    expect(panel_field(page)).to_be_focused()
    expect(panel_field(page)).to_have_attribute("name", "reply")
    expect(panel_field(page)).to_have_attribute(
        "aria-label", "Reply to Settled already."
    )


def test_c_immediately_after_a_walk_replies_in_the_card(browser, serve):
    """A quick reply stays at the passage the walk reached."""
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p41", "Paragraph 41.")]))
    card = page.locator(".lf-margin-preview .lf-page-thread")
    page.keyboard.press("t")
    page.keyboard.press("c")
    expect(card.locator("leaf-text")).to_be_focused()
    scroll_settled(page)
    expect(card.locator("leaf-text")).to_be_in_viewport()


def test_keys_pressed_as_g_g_sets_off_act_where_g_g_lands(browser, serve):
    """After `g g`, both comment and Tab start at the top of the page."""
    page = open_page(
        browser,
        serve(
            LONG_PAGE.replace(
                "<p id='p1'>Paragraph 1.",
                "<p id='p1'>Paragraph 1. <a href='#p1'>The top link</a>",
            ).replace(
                "<p id='p41'>Paragraph 41.",
                "<p id='p41'>Paragraph 41. <a href='#p41'>A link</a>",
            )
        ),
    )
    link = page.locator("#p41 a")
    for key, lands in (
        ("c", page.locator('.lf-fp-field leaf-text[name="comment"]')),
        ("Tab", page.locator("#p1 a")),
    ):
        link.focus()
        scroll_settled(page)
        page.keyboard.press("g")
        page.keyboard.press("g")
        page.keyboard.press(key)
        expect(lands).to_be_focused()
        scroll_settled(page)
        assert page.evaluate("scrollY") == pytest.approx(0, abs=2)
        page.keyboard.press("Escape")


def test_c_in_a_seated_thread_reaches_the_thread_it_is_in(browser, serve):
    """The page side of the same question. A widget that seats its own threads
    (`ThreadSeat`) holds one thread per exchange, each with its own box, and the
    user can stand in any of them — so "say something about this" means the box of the
    thread they are in, exactly as it does in the panel. One reading answers both, because
    a rule for the panel and a different one for the page is two answers to one question:
    read off the panel's class alone, the page side sent every thread on a seat to the
    oldest one's box.

    Two threads, and the user in the second: with one there is no wrong answer to give,
    so the pair is what makes the assertion mean anything. The first phase is the control
    — a decision beside the seat, where focusing the widget opens the anchored comment box on that
    widget, so a green below is the current location being read and not every press landing in a
    thread.

    The agent has answered both remarks, so each thread here is a whole exchange. Nothing
    in this test turns on that: the press reads where the user is located rather than
    the user's list, so the seat answers the same way before a reply and after one."""
    url = serve(
        leaf_page(
            "seated",
            """
<h1 id="t">Seated</h1>
<lf-group id="shape-decision" label="Which material?"><h2 id="shape-decision-h">Which material?</h2>
<lf-options id="shape">
  <lf-option id="sh-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>
  <lf-option id="sh-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<lf-test-plan id="hub" label="The rail">
  <lf-test-task id="fitting" status="active" talk><strong>Who fits the rail?</strong>
  Either crew can take it, and neither has said which week.</lf-test-task>
</lf-test-plan>
""",
        )
    )
    d = serve.page_dir
    said = []
    for text in ("First remark.", "Second remark."):
        append_carried_log_record(
            d,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": {"element": "fitting"},
            },
        )
        said.append(events_model.read_events(d)[-1]["id"])
        append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "revision": 1,
                "parent": said[-1],
                "text": "Noted.",
            },
        )

    page = open_page(browser, url)
    threads = page.locator(".lf-page-thread")
    expect(threads).to_have_count(2)

    # The control: focusing a widget that seats nothing, so the press has no thread
    # to prefer and opens the anchored comment box on the widget itself.
    page.locator("#shape .lf-pick").first.focus()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    page.keyboard.press("Escape")
    page.evaluate("() => document.activeElement?.blur()")

    # Located in the second thread, the press means that thread's box.
    second = page.locator(f'.lf-page-thread[data-lf-thread="{said[1]}"]')
    second.focus()
    page.keyboard.press("c")
    expect(
        second.locator(
            "> .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
        )
    ).to_be_focused()

    # And Esc hands back the press that got them there, which is the keyboard-is-a-stack
    # rule read on the page rather than in the panel. A box asking for `.lf-thread` and
    # the panel alone would let the rung out here fall through to the page's own "let
    # go": one press in from the thread, one press out to body, with the thread they had
    # been located in two feet away and no key back to it. Both ends read one climb, so
    # the word going in ("comment on the thread") and the word coming out are about the
    # same element.
    page.keyboard.press("Escape")
    expect(second).to_be_focused()
    # One rung, not two: the page's own way out is the press after this one.
    page.keyboard.press("Escape")
    assert page.evaluate("() => document.activeElement === document.body")


def test_commenting_on_a_closed_disclosure_leaves_it_closed(browser, serve, subtests):
    """Comment on a visible summary preserves its place and keeps its contents closed.
    Each gesture closes the box it opened, so they share one page."""
    page = open_page(browser, serve(DISCLOSED_PAGE))
    disclosure = page.locator("#dsc")
    summary = page.locator("#dsc-head")
    expect(disclosure).not_to_have_attribute("open", "")

    def keyboard():
        summary.focus()
        page.keyboard.press("c")

    def pointer():
        summary.click(modifiers=["Alt"])

    for gesture in (keyboard, pointer):
        with subtests.test(gesture=gesture.__name__):
            gesture()
            expect(page.locator(".lf-response-control")).to_be_focused()
            expect(disclosure).not_to_have_attribute("open", "")
        page.keyboard.press("Escape")
        expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()


def test_opening_comment_preserves_the_visible_reading_position(
    browser, serve, subtests
):
    """Opening an overlay on a visible target is not a navigation gesture.

    A target need not fit the window: a section can extend beyond either edge,
    and a small target can be clipped. The page and a nested reading scroller
    both retain their position through placement and the field's focus handoff. Each
    target is a section of its own and each case closes its box, so they share one page.
    """

    def target(id_, height):
        return (
            f'<section id="{id_}" tabindex="0" style="height:{height}px">'
            "<h2>A section to comment on</h2><p>Keep these words where they are.</p>"
            '</section><div style="height:1400px"></div>'
        )

    gap = '<div style="height:1000px"></div>'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Comment without travel",
                f"{gap}{target('past-foot', 1400)}{target('clipped', 120)}"
                f'<div id="reading" style="height:820px;overflow:auto">{gap}'
                f"{target('past-head', 1400)}{target('clipped-nested', 120)}</div>{gap}",
            )
        ),
    )
    resized(page, 800, 900)
    # A section past the window's foot and past its head, and a small clipped target; the
    # nested scroller holds the one past the head and the clipped one.
    for id_, top in (
        ("past-foot", 320),
        ("past-head", -500),
        ("clipped", 780),
        ("clipped-nested", 780),
    ):
        with subtests.test(target=id_):
            page.evaluate(
                """({id, top}) => {
                  const target = document.getElementById(id);
                  target.focus({preventScroll: true});
                  const reading = document.querySelector('#reading');
                  const nested = reading.contains(target);
                  if (nested) document.scrollingElement.scrollTop +=
                    reading.getBoundingClientRect().top;
                  const box = nested ? reading : document.scrollingElement;
                  box.scrollTop += target.getBoundingClientRect().top - top;
                }""",
                {"id": id_, "top": top},
            )
            scroll_settled(page)
            reading = """id => ({
              page: document.scrollingElement.scrollTop,
              pane: document.querySelector('#reading').scrollTop,
              target: document.getElementById(id).getBoundingClientRect().top,
            })"""
            before = page.evaluate(reading, id_)
            page.keyboard.press("c")
            expect(page.locator(".lf-response-control")).to_be_focused()
            rendered(page)
            scroll_settled(page)
            assert page.evaluate(reading, id_) == before
        page.keyboard.press("Escape")
        expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()


def test_select_mode_comments_on_a_clipped_card_without_moving_the_board(
    browser, serve
):
    """A visible sliver is enough to target a card and place a comment overlay.

    Choosing either a whole card or a clipped card's visible sliver preserves the
    board's position; the response box fits the room already on screen.
    """
    # Narrow boards stack; this crowded, wider board still scrolls sideways, in its own
    # element.
    board = "#crowd"
    url = serve(SQUEEZED_BOARD_PAGE)
    context = browser.new_context(
        viewport={"width": 720, "height": 844}, has_touch=True
    )

    def choose(page, selector):
        page.keyboard.press("s")
        expect(page.locator(".lf-select-mode-hint")).not_to_have_count(0)
        code = page.evaluate(
            """selector => {
              const target = document.querySelector(selector).getBoundingClientRect();
              return [...document.querySelectorAll('.lf-select-mode-hint')]
                .sort((a, b) => {
                  const ar = a.getBoundingClientRect();
                  const br = b.getBoundingClientRect();
                  return Math.hypot(ar.left - target.left, ar.top - target.top)
                    - Math.hypot(br.left - target.left, br.top - target.top);
                })[0].dataset.lfHintCode;
            }""",
            selector,
        )
        page.keyboard.type(code)
        expect(page.locator(".lf-response-control")).to_be_focused()

    def board_reading(page, selector):
        return page.evaluate(
            """([board, selector]) => {
              board = document.querySelector(board);
              const view = board.getBoundingClientRect();
              const card = document.querySelector(selector).getBoundingClientRect();
              return {
                scrollLeft: board.scrollLeft,
                visible: Math.max(
                  0,
                  Math.min(card.right, view.right, innerWidth)
                    - Math.max(card.left, view.left, 0),
                ),
                width: card.width,
              };
            }""",
            [board, selector],
        )

    page = open_page(browser, url, context=context)
    before = board_reading(page, "#sq-card-0")
    assert before["visible"] == pytest.approx(before["width"], abs=1), before
    choose(page, "#sq-card-0")
    assert board_reading(page, "#sq-card-0")["scrollLeft"] == before["scrollLeft"]
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()

    page.evaluate(
        """board => {
          board = document.querySelector(board);
          const card = document.querySelector('#sq-card-3');
          board.scrollLeft += card.getBoundingClientRect().left
            - board.getBoundingClientRect().right + 24;
        }""",
        board,
    )
    scroll_settled(page)
    before = board_reading(page, "#sq-card-3")
    assert 0 < before["visible"] < before["width"] / 4, before
    choose(page, "#sq-card-3")
    after = board_reading(page, "#sq-card-3")
    assert after == before
    expect(page.locator(".lf-response-control")).to_have_attribute(
        "aria-label", re.compile("Perch 3")
    )


def test_c_enters_a_seated_reply_without_revealing_the_thread_heading(
    browser, serve, subtests
):
    """A visible reply keeps its place; a reply below the window, in a thread the user
    still sees, is revealed on entry. Each case leaves the reply it entered, so they
    share one page. A thread scrolled wholly away is no longer where `c` goes
    (`test_c_writes_where_the_user_reads_once_they_scroll_away_from_focus`)."""
    url = serve(
        leaf_page(
            "Reply without travel",
            '<div style="height:1000px"></div>'
            '<lf-test-plan id="hub" label="A task">'
            '<lf-test-task id="fitting" status="active" talk>A task to discuss.</lf-test-task>'
            '</lf-test-plan><div style="height:1400px"></div>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "A thread beside the task, whose head stands well above its reply. "
            * 12,
            "anchor": {"element": "fitting"},
        },
    )
    page = open_page(browser, url)
    resized(page, 800, 900)
    thread = page.locator(".lf-page-thread")
    reply = thread.locator("leaf-text")
    expect(reply).to_be_visible()
    for reply_visible in (True, False):
        with subtests.test(reply_visible=reply_visible):
            thread.evaluate(
                """(thread, visible) => {
                  thread.focus({preventScroll: true});
                  const reply = thread.querySelector('leaf-text').getBoundingClientRect();
                  scrollBy(0, reply.top - (visible ? 110 : 905));
                }""",
                reply_visible,
            )
            scroll_settled(page)
            before = page.evaluate("scrollY")
            if reply_visible:
                assert thread.bounding_box()["y"] < 42
                assert reply.bounding_box()["y"] >= 100
            else:
                assert reply.bounding_box()["y"] >= 900
                assert thread.bounding_box()["y"] < 900, "the thread left the window"
            page.keyboard.press("c")
            expect(reply).to_be_focused()
            scroll_settled(page)
            if reply_visible:
                assert page.evaluate("scrollY") == before
            else:
                box = reply.bounding_box()
                assert 42 <= box["y"] and box["y"] + box["height"] <= 900
        page.keyboard.press("Escape")


def test_c_comments_and_g_t_navigates_to_threads(browser, serve):
    """c is contextual comment; g T is the one route into the Threads list."""
    page = open_page(browser, serve(NOTED_PAGE))
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')
    page.keyboard.press("c")  # page: straight into the panel's page comment
    expect(comment).to_be_focused()
    # One level down, one press out, and Threads never opened.
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()
    panel_settled(page, open=False)

    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_focused()
    # An empty list holds nothing to comment on, so `c` opens the page comment.
    page.keyboard.press("c")
    expect(comment).to_be_focused()


def test_g_c_focuses_the_comment_field_from_every_context(browser, serve):
    """`g C` always focuses the panel's comment field — even where `c` is claimed by
    a focused question, selected text, an open panel view or thread, a folded panel, or
    a mode (Draw or Design mode) — leaving views and modes without losing typed words."""
    html = leaf_page(
        "Direct page comment",
        '<h1 id="t">Direct page comment</h1>'
        '<p id="prose">A paragraph with words to select before commenting on the page.</p>'
        '<lf-group id="pick-group" label="Direction"><h2 id="pick-h">Direction</h2>'
        '<lf-options id="pick">'
        '<lf-option id="a" label="Keep">Keep</lf-option>'
        '<lf-option id="b" label="Rewrite">Rewrite</lf-option>'
        "</lf-options></lf-group>",
    )
    url = serve(html)
    _publish(serve.page_dir, 2, html, "two")
    panel_comment(serve.page_dir, "A thread on the page.", None)
    page = open_page(browser, url)

    panel = page.locator(".lf-floating-panel")
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')

    def go_page_comment():
        page.keyboard.press("g")
        page.keyboard.press("Shift+c")
        expect(comment).to_be_focused()

    # From a focused question, where `c` would comment on the question instead.
    page.keyboard.press("q")
    expect(page.locator("#pick-group")).to_have_attribute("data-lf-question", "1")
    expect(
        page.locator(".lf-anchored-comment-box-rest")
    ).to_have_accessible_description("Comment on group · Direction")
    go_page_comment()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    # Inside the native editor, `g` types a letter rather than arming Go-to.
    page.keyboard.type("go")
    expect(comment).to_have_js_property("value", "go")
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()
    expect(comment).to_have_js_property("value", "go")

    # From a text selection, where `c` would comment on the selected words.
    prose = page.locator("#prose").bounding_box()
    select(
        page,
        (prose["x"] + 2, prose["y"] + 4),
        (prose["x"] + prose["width"] / 2, prose["y"] + 4),
        steps=8,
    )
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    go_page_comment()
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # From Versions, which claims single letters and blocks `c` while letting `g` through.
    page.keyboard.press("g")
    page.keyboard.press("Shift+v")
    expect(panel).to_have_attribute("data-lf-open", "versions")
    go_page_comment()
    panel_settled(page, open=False)
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # From an open panel thread (standing on the thread via `t`, where `c` would focus
    # that thread's reply box).
    page.keyboard.press("t")
    expect(panel).to_have_attribute("data-lf-open", "thread")
    go_page_comment()
    panel_settled(page, open=False)
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # From a folded panel.
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    go_page_comment()
    expect(panel).not_to_have_attribute("data-lf-rest", "mark")
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # From Draw mode with ink drawn and its anchored comment box open: exits Draw mode, stands down
    # the anchored comment box holding the drawing without losing its strokes or words, unlocks the comment field,
    # and preserves the page draft.
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.mouse.move(prose["x"] + 10, prose["y"] + 6)
    page.mouse.down()
    page.mouse.move(prose["x"] + prose["width"] * 0.4, prose["y"] + 12, steps=6)
    page.mouse.up()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("ink note")
    # Move off the text input while both the anchored comment box holding the drawing and Draw mode stay open.
    page.keyboard.press("Shift+Tab")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    go_page_comment()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    drafts = stored_drafts(page)
    assert any(
        (draft.get("payload") or {}).get("drawing") and draft.get("text") == "ink note"
        for draft in drafts.values()
    ), drafts
    page.keyboard.type(" draw")
    expect(comment).to_have_js_property("value", "go draw")
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # From Design mode: exits Design mode, unlocks the field, and sends an unanchored comment.
    page.keyboard.press("l")
    expect(page.locator(".lf-fp-mode")).to_have_text("Design")
    go_page_comment()
    expect(page.locator(".lf-fp-mode")).to_be_hidden()
    with sending(page, "page comment after g C"):
        page.keyboard.type(" design")
        expect(comment).to_have_js_property("value", "go draw design")
        page.keyboard.press("Enter")

    sent = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment" and event.get("text") == "go draw design"
    ]
    assert len(sent) == 1
    assert "anchor" not in sent[0]


def test_page_modes_and_reading_surfaces_transition_cleanly(browser, serve):
    """Reading and writing shortcuts (`g T`, `g i`, `g u`) exit active page modes and
    stand down floating comment boxes without losing drafts, so Escape acts on the newly
    opened view rather than being stolen by a background anchored comment box; view-state toggles
    (`g H`) and interrupts (`g P` + Escape) leave the active page mode intact."""
    html = leaf_page(
        "Page modes",
        '<h1 id="t">Page modes</h1>'
        '<p id="prose">A paragraph for drawing and reading-surface transitions.</p>',
    )
    url = serve(html)
    panel_comment(serve.page_dir, "Unread agent note.", None, author="agent")
    page = open_page(browser, url)
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')

    # Seed a page draft, leave the box, enter Draw mode, and verify `g i` exits Draw
    # mode and resumes the page draft instead of failing as unavailable.
    page.keyboard.press("c")
    expect(comment).to_be_focused()
    page.keyboard.type("kept page draft")
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(comment).to_be_focused()
    expect(comment).to_have_js_property("value", "kept page draft")
    page.keyboard.press("Escape")
    expect(comment).not_to_be_focused()

    # Open a floating anchored comment box with a draft, move focus off its input, then jump to
    # Threads via `g T`: the floating anchored comment box stands down (keeping its draft), so a
    # single Escape closes Threads instead of being stolen by the background anchored comment box.
    prose = page.locator("#prose").bounding_box()
    assert prose
    page.keyboard.press("w")
    page.mouse.move(prose["x"] + 10, prose["y"] + 6)
    page.mouse.down()
    page.mouse.move(prose["x"] + prose["width"] * 0.4, prose["y"] + 12, steps=6)
    page.mouse.up()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("kept ink note")
    page.keyboard.press("Shift+Tab")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("threads"))).to_have_count(0)
    drafts = stored_drafts(page)
    assert any(
        (draft.get("payload") or {}).get("drawing")
        and draft.get("text") == "kept ink note"
        for draft in drafts.values()
    ), drafts

    # View-state toggle (`g H`) and Interrupt (`g P` + Escape) leave Draw mode intact;
    # jumping to the first unread message (`g u`) exits Draw mode cleanly.
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("g")
    page.keyboard.press("Shift+h")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("g")
    page.keyboard.press("Shift+h")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(page.locator(".lf-page-map-dialog")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-page-map-dialog")).to_be_hidden()
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("g")
    page.keyboard.press("u")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(panel_view("thread"))).to_be_visible()


def test_each_reading_surface_stands_a_comment_box_down_with_no_mode(browser, serve):
    """Opening a reading or writing surface stands a floating comment box down with no
    page mode standing, each time one opens (dom/page-modes.js, `leavePageModes`): a
    box shown again after Threads closed gives way to Threads opening again, so Escape
    there closes Threads rather than the box."""
    page = open_page(browser, serve(TARGETS_PAGE))
    box = page.locator(".lf-anchored-comment-box")
    threads = page.locator(panel_view("threads"))
    for _ in range(2):
        prose = page.locator("#prose").bounding_box()
        select(
            page,
            (prose["x"] + 2, prose["y"] + 4),
            (prose["x"] + prose["width"] / 2, prose["y"] + 4),
            steps=8,
        )
        expect(box).to_be_visible()
        page.keyboard.press("g")
        page.keyboard.press("Shift+t")
        expect(threads).to_be_visible()
        expect(box).to_be_hidden()
        page.keyboard.press("Escape")
        expect(threads).to_have_count(0)


def test_reloading_with_a_design_draft_keeps_design_mode(browser, serve):
    """History draft restoration on reload does not call `leavePageModes()`, so Design
    mode and its draft survive reloading while writing a design comment in the anchored comment box."""
    url = serve(
        leaf_page(
            "Design reload",
            '<h1 id="t">Design reload</h1>'
            '<p id="prose">A paragraph for reloading in Design mode.</p>',
        )
    )
    page = open_page(browser, url)
    page.keyboard.press("l")
    expect(page.locator(".lf-fp-mode")).to_have_text("Design")
    page.locator("#prose").click()
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    write(field, "design reload draft")
    page.reload()
    page.wait_for_selector("body[data-lf-presented]")
    expect(page.locator(".lf-fp-mode")).to_have_text("Design")
    expect(page.locator(".lf-legend-box")).not_to_have_count(0)


def test_page_search_from_a_margin_thread_card_keeps_the_card_open(browser, serve):
    """Page search (`/`) sets `keepsView`, so opening and closing search from an open
    margin thread card keeps the card open."""
    url = serve(
        leaf_page(
            "Margin card search",
            '<h1 id="t">Margin card search</h1>'
            '<p id="prose">A paragraph with an anchored thread in the rail.</p>',
        ),
        events=[
            {
                "kind": "comment",
                "id": "m1",
                "author": "user",
                "revision": 1,
                "anchor": {"element": "prose"},
                "text": "Margin thread",
            }
        ],
    )
    page = open_page(
        browser,
        url,
        context=browser.new_context(viewport={"width": 1440, "height": 900}),
    )
    page.locator(".lf-margin-entry").first.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    # Clicking the margin entry focuses its reply box; Escape steps out to the card.
    page.keyboard.press("Escape")
    expect(card).to_be_visible()
    page.keyboard.press("/")
    expect(page.get_by_role("searchbox", name="Search page text")).to_be_focused()
    expect(card).to_be_visible()
    page.keyboard.press("Escape")
    expect(card).to_be_visible()


# A deck's slides, each a section the page shows one at a time: two of words, and one
# that is only a picture.
DECK_SLIDES = {
    "intro": "<h2>Where we started</h2><p>Three teams shared one build pipeline.</p>",
    "results": "<h2>What it bought</h2><p>Release lead time fell from nine days.</p>",
    "chart": (
        '<svg viewBox="0 0 200 100" width="400" height="200" role="img" '
        'aria-label="Lead time by quarter"><rect x="10" y="40" width="40" height="60">'
        "</rect></svg>"
    ),
}


@pytest.mark.parametrize("shown", ["results", "chart"])
def test_a_page_comment_records_the_sections_on_screen(browser, serve, shown):
    """A comment on the whole page has no passage, so on a deck that shows one slide at
    a time, "drop this one" would reach the agent without saying which slide. The
    panel's send records the sections whose words or pictures are on screen: the
    header's, read off the page, and the shown slide's, read in the workspace region
    that scrolls the slides, but none of the slides the page hides. A slide that is
    only a picture counts too, or the header alone would answer "this one"."""
    slides = "".join(
        f'<section id="{id}"{"" if id == shown else " hidden"}>{content}</section>'
        for id, content in DECK_SLIDES.items()
    )
    html = leaf_page(
        "Quarterly review",
        '<header id="deck-title"><h1>Quarterly review, third quarter</h1></header>'
        f'<div id="slides">{slides}</div>',
        layout="workspace",
    )
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    page = open_page(browser, serve(html), context=context)
    with sending(page, "the page comment"):
        write(page_comment(page), "Drop this one")
        page.keyboard.press("Enter")

    [comment] = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert "anchor" not in comment
    assert comment["viewing"] == ["deck-title", shown]


@pytest.mark.parametrize(
    "engine", ["browser", "webkit_browser"], ids=["chromium", "webkit"]
)
def test_other_responses_open_on_a_phone_without_moving_the_page(
    request, serve, engine
):
    """Beside a target taller than the window, the comment box's other responses open
    past the box, where the user sees them, so the page stays where it was."""
    html = leaf_page(
        "Opening hours",
        "<h1>Opening hours</h1><p>Two rooms, one kitchen.</p>"
        '<lf-group id="hours"><h2>When do we open?</h2>'
        '<div style="height: 1600px">Every day but Monday.</div></lf-group>',
    )
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(context.browser, serve(html), context=context)
    page.get_by_role("button", name="Comment", exact=True).first.tap()
    page.get_by_role("button", name="Other responses", exact=True).tap()
    expect(page.locator(".lf-response-options")).to_be_focused()
    rendered(page)
    assert page.evaluate("scrollY") == 0


@pytest.mark.parametrize(
    "engine", ["browser", "webkit_browser"], ids=["chromium", "webkit"]
)
def test_reply_in_questions_takes_words_at_once_on_a_phone(request, serve, engine):
    """A finger on Reply asks to write, so what the user types next is the reply."""
    url = serve(TARGETS_PAGE)
    panel_comment(
        serve.page_dir, "Which build should ship?", author="agent", question=True
    )
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(context.browser, url, context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")
    open_questions(page)
    page.locator(".lf-fp-work-head .lf-fp-reply").tap()
    reply = page.locator(".lf-fp-reply-outlet leaf-text")
    expect(reply).to_be_focused()
    page.keyboard.type("The second.")
    expect(reply).to_have_js_property("value", "The second.")
