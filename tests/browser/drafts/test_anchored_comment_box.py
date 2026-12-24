"""The anchored comment box's contents and recovery: the smallest message, pasted pictures
and uploads, what Return and Shift+Return do, and Resume writing."""

import base64
import re

import pytest
from in_page import drafts_anchored_comment_box
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_interaction import (
    QUESTION_PAGE,
    SEATED_QUESTION_PAGE,
    live_url,
    open_seat_box,
)
from render_cases_layout import glyph_action_face, solid_png, token_colour
from render_cases_navigation import compose, pending_text
from render_harness import (
    LONG_PAGE,
    PANEL,
    PASTE_PNG,
    allow_clipboard,
    available_commands,
    draft_control,
    drafts_on_server,
    example_media,
    expect_panel_says,
    field_press,
    holding,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_control,
    panel_field,
    panel_settled,
    press_draft_control,
    primed,
    refuse,
    resized,
    scroll_settled,
    select_words,
    selection_field,
    sending,
    stamp_page,
    stored_draft_text,
    stored_drafts,
    write,
    write_draft_elsewhere,
)

from browser.drafts import choose_comment_target
from browser.margin import MARGIN_EDITOR_ROOTS, _comment_on
from browser.threads import clear_of_the_panel, dispatch_paste, paste_image
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.watch_shifts
def test_a_single_space_is_message_content_in_every_comment_box(browser, serve):
    """The shared field and both drawing-aware variants admit the smallest message,
    each box sending in turn on one page: an open thread's reply and the page comment,
    both in the panel's field, and the anchored comment box.

    The anchored comment box sends from the one press the shared field dresses, and that press paints
    nothing of its own: at rest the accent glyph is the whole of what a user sees, and
    the disc behind it stays clear until it takes the accent tint under the pointer.
    """
    page = open_page(browser, serve(LONG_PAGE, comments=True))
    for box in ("reply", "general", "anchored-comment-box"):
        if box == "anchored-comment-box":
            select_words(page, "#p0")
            expect(page.locator(".lf-response-control")).to_be_visible()
            page.keyboard.press("c")
            surface = page.locator(".lf-anchored-comment-box-draft")
        elif box == "general":
            page_comment(page)
            surface = page.locator(".lf-fp-field")
        else:
            open_threads(page)
            page.locator(".lf-fp-thread").first.click()
            panel_settled(page, view="thread")
            surface = page.locator(".lf-fp-field")
        field = surface.locator("leaf-text")
        send = surface.locator(".lf-compose-submit")
        write(field, " ")
        expect(send).to_have_attribute("aria-disabled", "false")
        if box != "anchored-comment-box":
            # The panel's field shows Send only once its words hold more than space
            # (records/comment-field.js), so its keys send the space.
            with sending(page, f"the {box} message"):
                field.press("ControlOrMeta+Enter")
        else:
            face = glyph_action_face(send)
            assert face["press"] == "rgba(0, 0, 0, 0)", face
            assert face["glyph"] == token_colour(page, "--lf-accent"), face
            assert face["disc"] == "rgba(0, 0, 0, 0)", face
            send.hover()
            hovered = glyph_action_face(send)
            assert hovered["press"] == "rgba(0, 0, 0, 0)", hovered
            assert hovered["disc"] == token_colour(page, "--lf-accent-tint"), hovered
            with sending(page, f"the {box} message"):
                send.click()

        message = [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] in {"comment", "reply"}
        ][-1]
        assert message["text"] == " ", box


def test_a_caret_moving_in_a_comment_field_moves_what_keys_read_of_it(browser, serve):
    """A caret moving inside a text field, whose closed root keeps it from the page's
    selection, still moves what a key's reading of the field follows, so a key that
    waits on the caret's place, as message editing's ↑ waits on the start, follows the
    caret with no key pressed."""
    page = open_page(
        browser,
        serve(leaf_page("Caret", '<h1>Caret</h1>\n<p id="first">A paragraph.</p>')),
    )
    field = page.locator(".lf-response-control")
    page.locator("#first").click(modifiers=["Alt"])
    write(field, "abc def")
    drafts_anchored_comment_box.count_caret_reads(field)
    typed = drafts_anchored_comment_box.caret_reads(page)
    page.keyboard.press("ArrowLeft")
    stepped = drafts_anchored_comment_box.caret_reads(page)
    page.keyboard.press("Home")
    assert typed < stepped < drafts_anchored_comment_box.caret_reads(page)


def test_words_typed_over_formatted_words_replace_them_in_firefox(
    firefox_browser, serve
):
    """Typing over a selection replaces it when the selection crosses formatting, and
    so do an input method's words. In a shadow root, Firefox inserted typed words beside
    such a selection and left it in place, and dropped a composition begun over it
    (field-editor.js, `beforeinput`). Playwright's `insert_text` reaches Firefox as a
    composition."""
    page = open_page(firefox_browser, serve(LONG_PAGE), init_script=MARGIN_EDITOR_ROOTS)
    box = page_comment(page)
    page.keyboard.type("aa **bold** zz")
    page.wait_for_function(
        "box => window.marginEditorRoots.get(box)?.querySelector('.cm-content strong')",
        arg=box.element_handle(),
    )
    for put in (page.keyboard.type, page.keyboard.insert_text):
        for select in (["ControlOrMeta+a"], ["End", *["Shift+ArrowLeft"] * 5]):
            for key in select:
                page.keyboard.press(key)
            put("Q")
            expect(box).to_have_js_property(
                "value", "Q" if len(select) == 1 else "aa **boldQ"
            )
            page.keyboard.press("ControlOrMeta+z")
            expect(box).to_have_js_property("value", "aa **bold** zz")


def test_a_draft_the_chrome_stands_down_says_so_and_keeps_an_address(browser, serve):
    """A press on the chrome takes the anchored comment box off screen and keeps the words, and for
    a long time that was the whole of it: the bar went, the mark went, no notice and no
    dialog said anything, and the only way back was returning to that version and
    reselecting that exact passage. Words a user cannot find again are words they have
    lost, whatever localStorage still holds.

    So the moment says what became of them, and the panel field's end offers the press
    that brings them back, Resume writing, with its keys — and only while there is a
    draft still there to go to, which is the half that keeps the notice honest. The
    press and its keys each bring the box back."""
    page = open_page(browser, serve(LONG_PAGE))
    kept = "Half a sentence, and then the panel."

    # Nothing written, nothing to return to: the address is not offered.
    assert "writing.resume" not in available_commands(page)

    compose(page, "#p3", kept)
    assert pending_text(page), "the open box left its own passage unmarked"

    def put_away(gesture):
        gesture()
        expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
        assert pending_text(page) == "", "a box off screen left its passage marked"
        expect_panel_says(page, "Draft kept")
        press = field_press(page)
        expect(press.locator(".lf-compose-press-word")).to_have_text("Resume writing")
        expect(press.locator("kbd")).to_have_text(["g", "i"])
        assert "writing.resume" in available_commands(page)
        return press

    def came_back():
        expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
        expect(page.locator(".lf-response-control")).to_be_focused()
        expect(page.locator(".lf-response-control")).to_have_js_property("value", kept)
        assert pending_text(page), "the box came back on nothing"

    put_away(lambda: open_threads(page)).click()
    came_back()
    put_away(lambda: page.keyboard.press("Escape"))
    page.keyboard.press("g")
    page.keyboard.press("i")
    came_back()


def test_picture_paste_belongs_to_the_anchored_comment_box_not_the_shared_text_field(
    browser, serve
):
    """A direct editor pastes text; an anchored comment box takes pictures before text insertion."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Paste ownership",
                '<h1>Paste ownership</h1><p id="passage">Comment on this passage.</p>'
                '<lf-draft id="text-only"><pre>Keep WORD tail</pre></lf-draft>',
            )
        ),
    )
    allow_clipboard(page.context)
    pixels = base64.b64encode(
        (example_media() / "051bee487bfb5d13.png").read_bytes()
    ).decode()
    page.evaluate(
        """async encoded => {
      window.clipboardBeforePasteTest = await navigator.clipboard.read();
      const bytes=Uint8Array.from(atob(encoded), char=>char.charCodeAt(0));
      window.pasteTestPicture=new Blob([bytes], {type:'image/png'});
    }""",
        pixels,
    )

    def paste(box, text, picture):
        box.focus()
        box.evaluate("el=>el.setSelectionRange(5,9)")
        page.evaluate(
            """async ([text,picture]) => {
          const payload={};
          if(text!==null)payload['text/plain']=new Blob([text],{type:'text/plain'});
          if(picture)payload['image/png']=window.pasteTestPicture;
          await navigator.clipboard.write([new ClipboardItem(payload)]);
        }""",
            [text, picture],
        )
        page.keyboard.press("ControlOrMeta+v")

    try:
        draft_control(page, "edit", "text-only").click()
        editor = page.locator("#text-only leaf-text")
        for text, picture, expected in [
            ("Pasted words", False, "Keep Pasted words tail"),
            ("Pasted words", True, "Keep Pasted words tail"),
            (None, True, "Keep  tail"),
        ]:
            write(editor, "Keep WORD tail")
            paste(editor, text, picture)
            expect(editor).to_have_js_property("value", expected)
        press_draft_control(page, "cancel", "text-only")

        compose(page, "#passage")
        anchored_comment_box = page.locator(".lf-response-control")
        write(anchored_comment_box, "Keep WORD tail")
        with page.expect_response(lambda response: response.url.endswith("/api/media")):
            paste(anchored_comment_box, "Pasted words", True)
        expect(page.locator(".lf-compose-media img")).to_have_count(1)
        expect(anchored_comment_box).to_have_js_property("value", "Keep WORD tail")
        # Editing another surface chooses it; attachment removal is an edit that
        # chooses this anchored comment box again even though focusing it alone did not.
        page.keyboard.press("Escape")
        draft_control(page, "edit", "text-only").click()
        write(editor, "A later document edit")
        press_draft_control(page, "cancel", "text-only")
        compose(page, "#passage")
        page.get_by_role("button", name="Remove image", exact=True).click()
        expect(page.locator(".lf-compose-media img")).to_have_count(0)
        page.locator("h1").click()
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(anchored_comment_box).to_be_focused()
        expect(anchored_comment_box).to_have_js_property("value", "Keep WORD tail")
    finally:
        page.evaluate("""async () => {
          const previous=window.clipboardBeforePasteTest;
          if(previous.length)await navigator.clipboard.write(previous);
          else await navigator.clipboard.writeText('');
        }""")


def _a_picture_uploading(browser, serve):
    """A comment box on #p3 holding a pasted picture whose upload the route holds: the
    page, the box and the held requests."""
    held = []
    controlled = primed(
        browser,
        lambda page: page.route("**/api/media", lambda route: held.append(route)),
    )
    page = open_page(controlled, serve(LONG_PAGE))
    compose(page, "#p3")
    box = page.locator(".lf-response-control")
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    box.evaluate(PASTE_PNG, {"encoded": base64.b64encode(pixels).decode()})
    holding(page, held, 1, "the pasted image")
    return page, box, held


@pytest.mark.parametrize("leave", [False, True])
def test_image_upload_completion_preserves_the_readers_focus_and_scroll(
    browser, serve, leave
):
    """Finishing a paste updates the draft without repeating the user's entry gesture."""
    page, box, held = _a_picture_uploading(browser, serve)
    expect(box).to_have_attribute("aria-busy", "true")
    expect(box).to_be_focused()
    if leave:
        page.keyboard.press("Tab")
        expect(box).not_to_be_focused()
        page.mouse.move(100, 500)
        page.mouse.wheel(0, 1000)
        page.wait_for_function("scrollY > 800")
        scroll_settled(page)
    before = page.evaluate("scrollY")
    page.evaluate("window.uploadFocus = document.activeElement")
    held.pop().continue_()
    expect(box).not_to_have_attribute("aria-busy", "true")
    expect(page.locator(".lf-compose-media img")).to_have_count(1)
    assert page.evaluate("scrollY") == before
    assert page.evaluate("document.activeElement === window.uploadFocus")


def test_the_page_settles_only_once_the_uploaded_picture_stands_in_the_shelf(
    browser, serve
):
    """A pasted picture's upload belongs to the rendering of the paste, so a reading of
    the settled page, as `page check --render` takes, finds the picture the draft
    holds rather than one whose upload has yet to end."""
    page, _box, held = _a_picture_uploading(browser, serve)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    rendered(page)
    picture = page.locator(".lf-compose-media img")
    assert "/media/" in picture.get_attribute("src")


def test_a_box_takes_no_words_while_its_picture_uploads(browser, serve):
    """The box holds its words still while a pasted picture uploads, so the draft the
    picture joins is the one the user pasted it into, and takes words again once the
    picture has arrived."""
    page, box, held = _a_picture_uploading(browser, serve)
    expect(box).to_be_focused()
    page.keyboard.type("Early")
    expect(box).to_have_js_property("value", "")
    held.pop().continue_()
    expect(box).not_to_have_attribute("aria-busy", "true")
    page.keyboard.type("Later")
    expect(box).to_have_js_property("value", "Later")


def test_a_picture_still_uploading_joins_a_draft_the_thread_walk_passed(browser, serve):
    """`t` on from a draft closes its box while the picture pasted into it uploads. The
    picture joins the draft, which `t` finds again with it."""
    held = []
    controlled = primed(
        browser,
        lambda page: page.route("**/api/media", lambda route: held.append(route)),
    )
    page = open_page(controlled, serve(LONG_PAGE, anchored=[("p1", "Paragraph 1.")]))
    compose(page, "#p3", "Kept")
    box = page.locator(".lf-response-control")
    dispatch_paste(box, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted image")
    draft = page.locator("#lf-anchored-comment-box-draft .lf-compose-field")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.locator("h1").click()
    page.keyboard.press("t")
    page.keyboard.press("t")
    expect(draft).to_be_focused()
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    expect(draft).to_have_count(0)
    held.pop().continue_()
    wait_for(
        lambda: [draft["text"] for draft in drafts_on_server(page).values()],
        lambda texts: any("![Attached image]" in text for text in texts),
        failure="the picture never reached its draft",
    )
    page.keyboard.press("t")
    expect(draft).to_be_focused()
    expect(page.locator(".lf-compose-media img")).to_have_count(1)


def test_pictures_uploading_for_two_passages_each_join_their_own_comment(
    browser, serve
):
    """The user pastes a picture for one passage and, while it uploads, another for the
    next. Each joins the comment it was pasted into."""
    page, box, held = _a_picture_uploading(browser, serve)
    compose(page, "#p1", "Instead")
    dispatch_paste(box, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 2, "the second passage's picture")
    shelf = page.locator(".lf-compose-media img")
    held.pop().continue_()
    expect(box).not_to_have_attribute("aria-busy", "true")
    expect(shelf).to_have_count(1)
    seconds = shelf.get_attribute("src")
    held.pop().continue_()
    stored = wait_for(
        lambda: [draft["text"] for draft in drafts_on_server(page).values()],
        lambda texts: sum("![Attached image]" in text for text in texts) == 2,
        failure="a picture never reached its draft",
    )
    assert sorted(text.partition("![")[0].strip() for text in stored) == ["", "Instead"]
    expect(shelf).to_have_count(1)
    expect(shelf).to_have_attribute("src", seconds)
    compose(page, "#p3")
    expect(shelf).to_have_count(1)
    expect(shelf).not_to_have_attribute("src", seconds)
    expect(box).to_have_js_property("value", "")


@pytest.mark.parametrize("through", [None, "#p1"], ids=["closed", "another-passage"])
def test_a_box_opened_again_while_its_picture_uploads_is_as_it_was(
    browser, serve, through
):
    """The user closes the box while a pasted picture uploads, or opens it on another
    passage, and comes back. In Firefox the triple-click that selects the paragraph
    again selects a word of it first, so the box shows that word's draft on the way. It
    holds its words still and shows Send waiting, and the picture joins them as it
    lands."""
    page = open_page(browser, serve(LONG_PAGE))
    compose(page, "#p3", "Kept")
    box = page.locator(".lf-response-control")
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(box, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    if through:
        compose(page, through)
    compose(page, "#p3")
    expect(box).to_have_js_property("value", "Kept")
    expect(box).to_have_attribute("aria-busy", "true")
    page.keyboard.type("Early")
    expect(box).to_have_js_property("value", "Kept")
    held.pop().continue_()
    shelf = page.locator(".lf-compose-media img")
    expect(shelf).to_have_count(1)
    expect(box).not_to_have_attribute("aria-busy", "true")
    page.keyboard.insert_text(" words")
    expect(box).to_have_js_property("value", "Kept words")
    page.keyboard.press("ControlOrMeta+z")
    expect(box).to_have_js_property("value", "Kept")
    page.keyboard.press("ControlOrMeta+z")
    expect(shelf).to_have_count(0)
    expect(box).to_have_js_property("value", "Kept")


def test_a_picture_landing_in_a_closed_box_is_a_draft_that_opens_again(browser, serve):
    """The user pastes a picture into an empty box and closes it before the picture has
    uploaded. The picture is a draft of that passage's comment: Drafts names the
    passage, Resume writing opens it, and a reload brings it back."""
    page, box, held = _a_picture_uploading(browser, serve)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    held.pop().continue_()
    expect(page.locator('.lf-margin-face[data-lf-kinds="draft"]')).to_have_count(1)
    open_threads(page)
    row = page.locator(".lf-fp-draft")
    expect(row).to_have_count(1)
    expect(row).not_to_contain_text("The page")
    row.click()
    shelf = page.locator(".lf-anchored-comment-box .lf-compose-media img")
    expect(shelf).to_have_count(1)
    expect(box).to_be_focused()
    page.keyboard.press("Escape")
    expect(shelf).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(shelf).to_have_count(1)
    stored_drafts(page)
    page.reload()
    expect(shelf).to_have_count(1)


def test_a_new_comment_on_a_passage_undoes_nothing_of_the_one_sent(browser, serve):
    """A comment sent takes its editing history with it. One sent as a picture alone
    leaves the box as empty as the next comment on the same passage opens, where undo
    still brings back nothing written for the first."""
    page = open_page(browser, serve(LONG_PAGE))
    box = page.locator(".lf-response-control")
    choose_comment_target(page, "#p3")
    write(box, "Taken out")
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    paste_image(box, solid_png(40, 30, (255, 128, 64)))
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    choose_comment_target(page, "#p3")
    for _ in range(2):
        page.keyboard.press("ControlOrMeta+z")
    page.keyboard.press("End")
    page.keyboard.type("x")
    expect(box).to_have_js_property("value", "x")
    expect(page.locator(".lf-compose-media img")).to_have_count(0)


def test_a_pasted_image_is_a_whole_draft_and_leaves_with_the_send_that_took_it(
    browser, serve
):
    """An image and no words is a draft, and the text box is the one place it does not
    show: the box keeps the Markdown and the shelf shows the thumbnail. So a reading
    that asks the text box whether anything is in here answers "empty" about a box the
    user can see holds a picture, and the two directions fail in opposite ways — the
    kept notice never appears for a picture put away, and it appears for a picture that
    has just been sent, over a box with nothing left in it.

    Both directions here, and the box the user opens next, because a shelf that
    outlived its send is an image that rides into the next passage's draft."""
    page = open_page(browser, serve(LONG_PAGE))
    image_markdown = "![Attached image](/media/051bee487bfb5d13.png)"
    compose(page, "#p3")
    paste_image(
        page.locator(".lf-response-control"),
        (example_media() / "051bee487bfb5d13.png").read_bytes(),
    )
    shelf = page.locator(".lf-anchored-comment-box-draft .lf-compose-media")
    expect(shelf.locator("img")).to_be_visible()

    # Put away: the picture is words enough to keep, and to be told about.
    open_threads(page)
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    expect_panel_says(page, "Draft kept")
    assert "writing.resume" in available_commands(page)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator(".lf-response-control")).to_have_js_property("value", "")
    expect(shelf.locator("img")).to_be_visible()

    # Sent: the box is empty because the send emptied it, and says nothing about drafts.
    # Every word a notice says through the send, not the one left standing at the end of
    # it: a wrong sentence four seconds long is one the user reads. The live region hears
    # every notice the panel shows, wherever it seats it.
    page.evaluate("""() => {
      const el = document.querySelector('.lf-live');
      window.__said = [];
      new MutationObserver(() => window.__said.push(el.textContent)).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }""")
    with sending(page, "the image-only comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    assert events_model.read_events(serve.page_dir)[-1]["text"] == image_markdown
    said = page.evaluate("window.__said")
    assert not [words for words in said if "Draft kept" in words], said

    # And the next passage's box opens on nothing, shelf included.
    typed = "A second comment, and no image with it."
    compose(page, "#p5", typed)
    expect(shelf).to_be_hidden()
    with sending(page, "the second comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    assert events_model.read_events(serve.page_dir)[-1]["text"] == typed


def suggest(page):
    """Turn the open comment box to a suggestion as a user does, by its ⋯."""
    box = page.locator(".lf-anchored-comment-box")
    box.get_by_role("button", name="Other responses", exact=True).click()
    box.get_by_role("button", name="Suggest", exact=True).click()
    expect(box.locator(".lf-response-control")).to_be_focused()


@pytest.mark.parametrize("leave", ["escape", "press away", "other words", "comment"])
def test_a_suggestion_nobody_changed_leaves_the_passage_free_for_a_comment(
    browser, serve, leave
):
    """The page's own words, which Suggest puts in the field, are no draft of the
    user's, however they leave them."""
    page = open_page(browser, serve(LONG_PAGE))
    field = page.locator(".lf-response-control")
    compose(page, "#p3")
    suggest(page)
    expect(field).to_have_js_property(
        "value", page.locator("#p3").text_content().strip()
    )

    if leave == "comment":
        page.keyboard.press("Tab")
        expect(page.locator(".lf-anchored-comment-box-suggest")).to_be_focused()
        page.keyboard.press("Enter")
        expect(field).to_have_attribute("placeholder", re.compile("^Comment"))
        assert field.evaluate("field => field.value") == ""
        expect(field).to_be_focused()
        page.keyboard.press("Escape")
    elif leave == "escape":
        page.keyboard.press("Escape")
    elif leave == "press away":
        page.locator("h1").first.click()
    else:
        select_words(page, "#p5")
        expect(field).to_have_attribute("placeholder", re.compile("^Comment"))
        page.keyboard.press("Escape")
    expect(field).to_be_hidden()

    compose(page, "#p3")
    assert field.evaluate("field => field.value") == ""
    expect(field).to_have_attribute("placeholder", re.compile("^Comment"))
    expect(
        page.locator(".lf-anchored-comment-box").get_by_role(
            "button", name="Other responses", exact=True
        )
    ).to_be_visible()
    assert "Draft kept" not in page.locator(".lf-live").text_content()


def test_a_suggestion_holding_the_users_words_is_kept(browser, serve):
    """A replacement the user changed, and a comment's words written before they chose
    Suggest, come back as they were left."""
    page = open_page(browser, serve(LONG_PAGE))
    field = page.locator(".lf-response-control")
    compose(page, "#p3")
    suggest(page)
    page.keyboard.press("End")
    page.keyboard.type(" And more.")
    changed = field.evaluate("field => field.value")
    page.keyboard.press("Escape")
    expect_panel_says(page, "Draft kept")

    compose(page, "#p5", "Written as a comment")
    page.keyboard.press("Tab")
    expect(page.locator(".lf-anchored-comment-box-suggest")).to_be_focused()
    page.keyboard.press("Enter")
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    expect(field).to_be_hidden()

    for passage, words in (("#p3", changed), ("#p5", "Written as a comment")):
        compose(page, passage)
        expect(field).to_have_js_property("value", words)
        expect(field).to_have_attribute("placeholder", re.compile("^Replacement text"))


def test_resume_writing_is_a_touch_action_and_does_not_steal_hint_addresses(
    browser, serve
):
    """A finger can resume the general box; gi never collides with generated hints."""
    source = leaf_page(
        "Resume targets",
        '<h1 id="heading">Resume targets</h1>'
        + "".join(
            f'<p><a id="link{index}" href="#heading">Jump {index}</a></p>'
            for index in range(30)
        ),
    )
    page = open_page(browser, serve(source))
    write(page_comment(page), "A page-wide draft")
    page.keyboard.press("Escape")
    expect(panel_field(page)).not_to_be_focused()
    page.keyboard.press("g")
    expect(page.locator(".lf-go-to-hint[data-lf-hint-code]").first).to_be_visible()
    labels = page.locator(".lf-go-to-hint[data-lf-hint-code]").evaluate_all(
        "els => els.map(el => el.dataset.lfHintCode)"
    )
    assert labels and all("i" not in label for label in labels)
    # The page's draft resumes in the panel's field.
    page.keyboard.press("i")
    box = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "A page-wide draft")
    page.keyboard.press("Escape")
    context = browser.new_context(
        is_mobile=True, has_touch=True, viewport={"width": 390, "height": 844}
    )
    touch = open_page(browser, serve(LONG_PAGE), context=context)
    general = page_comment(touch)
    write(general, "A touch draft")
    touch.keyboard.press("Escape")
    expect(general).not_to_be_focused()
    # A finger has no `g i`, so Resume writing stands under the menu's Navigate.
    panel_control(touch, "command:writing.resume", at="navigate").click()
    expect(general).to_be_focused()
    expect(general).to_have_js_property("value", "A touch draft")


def test_delete_on_an_iphone_takes_back_a_return(iphone, serve):
    """Delete after Return on an iPhone takes the new line back and no letter with it.
    Safari deletes the line itself before the field hears of the key."""
    page = open_page(None, serve(LONG_PAGE), context=iphone)
    field = page_comment(page)
    page.keyboard.type("Ask Tom first")
    page.keyboard.press("Enter")
    expect(field).to_have_js_property("value", "Ask Tom first\n")
    page.keyboard.press("Backspace")
    expect(field).to_have_js_property("value", "Ask Tom first")
    page.keyboard.type(".")
    expect(field).to_have_js_property("value", "Ask Tom first.")


@pytest.mark.parametrize("folded", [False, True], ids=["row", "folded"])
@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_typing_beside_the_panel_keeps_a_phones_page_still(
    request, serve, engine, folded
):
    """On a phone, a comment on words at the window's foot opens level with Leaf's panel.
    With the panel folded to its button the first letter moves nothing, since the user
    sees the caret. Where the panel's row covers the caret, the page comes up by what is
    covered, and no further."""
    words = "Leaf keeps the page still while a person reads and writes on it. " * 4
    source = leaf_page("Foot", "".join(f'<p id="p-{n}">{words}</p>' for n in range(30)))
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(None, serve(source), context=context)
    panel = page.locator(".lf-floating-panel")
    if folded:
        page.keyboard.press(".")
        expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.evaluate(
        """() => {
      const text = document.querySelector('#p-12').firstChild;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 14);
      scrollBy({
        top: range.getBoundingClientRect().bottom - innerHeight + 8,
        behavior: 'instant',
      });
    }"""
    )
    rendered(page)
    scroll_settled(page)
    page.evaluate(
        """() => {
      const text = document.querySelector('#p-12').firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 14);
    }"""
    )
    if folded:
        page.keyboard.press("c")
    else:
        selection_field(page).tap()
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_focused()
    rendered(page)
    expect(panel).to_have_attribute("data-lf-rest", "mark" if folded else "row")
    opened = page.evaluate("scrollY")
    page.keyboard.type("W")
    rendered(page)
    scroll_settled(page)
    moved = page.evaluate("scrollY") - opened
    assert moved == 0 if folded else 0 < moved <= 40
    page.keyboard.type("hy does this line hold so many words here")
    rendered(page)
    scroll_settled(page)
    assert 0 <= page.evaluate("scrollY") - opened <= 70
    if not folded:
        box = field.bounding_box()
        assert box["y"] + box["height"] <= panel.bounding_box()["y"] + 1
    expect(field).to_be_focused()


@pytest.mark.parametrize("hidden_tab", [False, True])
def test_resume_writing_reveals_page_editor_from_a_covering_panel_and_keeps_back(
    browser, serve, hidden_tab
):
    """Resume exposes a hidden editor's place immediately and keeps the outgoing reading.

    The user leaves the open draft by the keyboard and by scrolling: a press away from
    it would save it, leaving nothing to resume."""
    writing = (
        '<details id="fold" open><summary>Editable content</summary>'
        '<lf-draft id="editable"><pre>Initial words</pre></lf-draft></details>'
    )
    reading = (
        '<div style="height:2200px"></div><h2 id="elsewhere">Elsewhere</h2>'
        "<p>Keep this reading position.</p>"
    )
    body = writing + reading
    if hidden_tab:
        body = (
            '<lf-tabs id="views"><lf-tab id="writing-view" label="Writing">'
            + writing
            + '<div style="height:3300px"></div>'
            '</lf-tab><lf-tab id="reading-view" label="Reading">'
            + reading
            + "</lf-tab></lf-tabs>"
        )
    page = open_page(
        browser,
        serve(leaf_page("Resume travel", '<h1 id="top">Resume travel</h1>' + body)),
    )
    page.locator('#editable [data-lf-draft-action="edit"]').click()
    edit = page.locator("#editable .lf-draft-edit")
    write(edit, "Last edit")
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    page.locator("#fold > summary").focus()
    page.keyboard.press("Enter")
    if hidden_tab:
        page.get_by_role("tab", name="Reading", exact=True).focus()
        page.keyboard.press("Enter")
    resized(page, 390, 844)
    page.locator("#elsewhere").scroll_into_view_if_needed()
    scroll_settled(page)
    expect(page.locator("#elsewhere")).to_be_in_viewport()
    source_entry = page.evaluate("navigation.currentEntry.key")
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-open", "threads")
    page.keyboard.press("g")
    page.keyboard.press("i")
    if hidden_tab:
        expect(page.locator("#writing-view")).to_be_visible()
        first_view = drafts_anchored_comment_box.against_band(page.locator("#editable"))
        assert first_view["top"] >= first_view["low"], first_view
        assert first_view["bottom"] <= first_view["high"], first_view
    expect(edit).to_be_focused()
    # In sight: in the window, clear of the panel's open view where it covers the page.
    assert clear_of_the_panel(page, edit)
    expect(edit).to_have_js_property("value", "Last edit")
    assert edit.evaluate("el => el.selectionStart") == 1
    page.go_back()
    scroll_settled(page)
    expect(page.locator("#elsewhere")).to_be_in_viewport()
    assert page.evaluate("navigation.currentEntry.key") == source_entry
    # Clearing every word still records a real editor destination.
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(edit).to_be_focused()
    edit.press("ControlOrMeta+a")
    edit.press("Backspace")
    edit.blur()
    if hidden_tab:
        page.get_by_role("tab", name="Reading", exact=True).focus()
        page.keyboard.press("Enter")
    page.locator("#elsewhere").scroll_into_view_if_needed()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(edit).to_be_focused()
    expect(edit).to_have_js_property("value", "")


def test_resume_writing_beside_the_window_s_side_leaves_the_page_still(browser, serve):
    """A draft whose comment box its placement stands against the window's side,
    closer than the ring's room a focused box asks a landing for, reopens where the
    user left it, its paragraph in view, and the page stays where it stood. No landing
    would bring that room in: the page doesn't scroll toward that side, and a scroll of
    the page moves no fixed box."""
    prose = "".join(
        f"<p>Paragraph {index} of the page, long enough to wrap across the column so "
        "the page reads as prose and scrolls well past the window.</p>"
        for index in range(30)
    )
    source = leaf_page(
        "Resume beside the side",
        prose + '<h2 id="head">The part with the draft</h2>'
        '<p id="target">The paragraph the draft is about.</p>' + prose,
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    page.evaluate(
        """() => scrollBy({top: document.querySelector('#head').getBoundingClientRect().top
                           - 125, behavior: 'instant'})"""
    )
    page.keyboard.down("Alt")
    page.locator("#target").click()
    page.keyboard.up("Alt")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    # A line wider than the room beside the paragraph in any font, so the box widens
    # until its placement stands it at the side and wraps the rest.
    page.keyboard.type(
        "These work, so keep them and cut the options further from them, "
        "and the ones beside them too"
    )
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("but riff a bit more from here")
    page.keyboard.press("Escape")
    expect(field).to_be_hidden()
    rendered(page)
    before = page.evaluate("scrollY")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    rendered(page)
    reading = page.evaluate("""() => {
      const field = document.querySelector('.lf-response-control').getBoundingClientRect();
      const target = document.querySelector('#target').getBoundingClientRect();
      return {y: scrollY, gap: document.documentElement.clientWidth - field.right,
              room: parseFloat(getComputedStyle(document.querySelector('.lf-response-control'))
                .scrollMarginRight),
              target: target.top > 0 && target.bottom < innerHeight};
    }""")
    assert reading["gap"] < reading["room"], reading
    assert reading["target"], reading
    assert reading["y"] == before, reading


def test_resume_writing_opens_words_whose_box_is_gone_as_a_comment_on_the_page(
    browser, serve
):
    """Words whose box the page no longer has open, unsent, in Comment on the page.

    The agent's next version removes the content the user was editing. Their edit
    stays saved, and Resume writing moves it into the page's comment box after the
    words that box already held, so the words stand in one place and nothing is lost."""
    edited = (
        '<lf-draft id="editable"><pre>Initial words</pre></lf-draft>'
        "<p>The rest of the page.</p>"
    )
    source = leaf_page("Removed box", '<h1 id="top">Removed box</h1>' + edited)
    url = live_url(serve(source))
    context = browser.new_context()
    page = open_page(browser, url, context=context)
    write(page_comment(page), "A page-wide thought.")
    page.keyboard.press("Escape")
    page.locator('#editable [data-lf-draft-action="edit"]').click()
    write(page.locator("#editable .lf-draft-edit"), "An unsent edit.")
    stamp_page(
        serve.page_dir, source.replace(edited, "<p>The rest of the page.</p>"), "cut"
    )
    page = open_page(browser, url, context=context)
    expect(page.locator("#editable")).to_have_count(0)

    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    box = page.locator('.lf-fp-field leaf-text[name="comment"]')
    joined = "A page-wide thought.\n\nAn unsent edit."
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", joined)
    assert box.evaluate("el => [el.selectionStart, el.selectionEnd]") == [
        len(joined),
        len(joined),
    ]
    # The caret stands in the field, where nothing passing is said but to a listener.
    expect(page.locator(".lf-live")).to_have_text(
        "Draft moved to the page's comment box"
    )
    assert stored_draft_text(page, "widget:edit:editable") is None
    assert stored_draft_text(page, "general") == joined


def test_words_whose_box_is_gone_join_what_another_device_wrote_on_the_page(
    browser, serve
):
    """Moving words into Comment on the page settles the draft they came from only once
    the server holds them there. Where another device wrote the page's draft
    meanwhile, the words, with those the draft held as they moved, join that device's
    there before they leave where they were."""
    edited = (
        '<lf-draft id="editable"><pre>Initial words</pre></lf-draft>'
        "<p>The rest of the page.</p>"
    )
    source = leaf_page("Removed box", '<h1 id="top">Removed box</h1>' + edited)
    url = live_url(serve(source))
    context = browser.new_context()
    page = open_page(browser, url, context=context)
    write(page_comment(page), "A page-wide thought.")
    page.keyboard.press("Escape")
    page.locator('#editable [data-lf-draft-action="edit"]').click()
    write(page.locator("#editable .lf-draft-edit"), "An unsent edit.")
    stamp_page(
        serve.page_dir, source.replace(edited, "<p>The rest of the page.</p>"), "cut"
    )
    page = open_page(browser, url, context=context)
    expect(page.locator("#editable")).to_have_count(0)
    # Another device writes the page's draft, which this tab doesn't hear of.
    page.route("**/api/drafts", refuse)
    elsewhere = "Words another device wrote here."
    write_draft_elsewhere(page, "general", elsewhere)

    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    box = page.locator('.lf-fp-field leaf-text[name="comment"]')
    joined = f"{elsewhere}\n\nA page-wide thought.\n\nAn unsent edit."
    expect(box).to_have_js_property("value", joined)
    assert stored_draft_text(page, "general") == joined
    assert stored_draft_text(page, "widget:edit:editable") is None


def test_resume_writing_returns_to_an_answer_being_written(browser, serve):
    """The field for an answer the options don't hold is a writing place like any other:
    Resume writing comes back to it with its words, which stay its own."""
    page = open_page(browser, serve(QUESTION_PAGE))
    field = page.locator("#jobs .lf-options-write leaf-text")
    write(field, "An answer of mine.")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "An answer of mine.")
    assert stored_draft_text(page, "general") is None


def test_an_older_version_leaves_words_its_box_is_missing_from_where_they_are(
    browser, serve
):
    """A version behind the newest may lack a box the newest holds, so there Resume
    writing says the draft can't be edited there and the words stay in their own draft."""
    edited = '<lf-draft id="editable"><pre>Initial words</pre></lf-draft>'
    older = leaf_page("Added box", '<h1 id="top">Added box</h1><p>The page.</p>')
    first = serve(older)
    stamp_page(serve.page_dir, older.replace("<p>The page.</p>", edited), "add")
    context = browser.new_context()
    page = open_page(browser, live_url(first), context=context)
    page.locator('#editable [data-lf-draft-action="edit"]').click()
    write(page.locator("#editable .lf-draft-edit"), "An unsent edit.")
    page = open_page(browser, first, pin=True, context=context)
    expect(page.locator("#editable")).to_have_count(0)

    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect_panel_says(page, "Draft kept; can't be edited on this version")
    assert stored_draft_text(page, "widget:edit:editable") == "An unsent edit."
    assert stored_draft_text(page, "general") is None


def test_a_kept_comment_opens_from_a_pin_below_another_in_its_place(browser, serve):
    """A comment kept on a heading, in a section that has a thread, has the second pin on
    its line. A press on it opens the comment, however long the button is down, with no
    empty box coming up under the pointer meanwhile."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Work",
                '<h1>Work</h1><section id="work"><h2 id="everyday">Everyday work</h2>'
                "<p>What a day holds.</p></section>",
            ),
            events=[_comment_on("work")],
        ),
    )
    resized(page, 1440, 900)
    compose(page, "#everyday", "Which days?")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.reload()
    pin = page.locator('[data-lf-margin-for="everyday"] .lf-margin-marker')
    expect(pin).to_be_visible()
    rendered(page)
    pin.hover()
    page.mouse.down()
    rendered(page)
    rendered(page)
    page.mouse.up()
    editor = page.locator(".lf-anchored-comment-box leaf-text")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Which days?")


@pytest.mark.parametrize("keyboard", ["desktop", "touch", "android"])
def test_anchored_comment_box_return_edits_or_sends_according_to_its_keyboard(
    browser, serve, keyboard
):
    """Mobile Return keeps a source newline, including Android's EditContext path."""
    options = {
        "viewport": {"width": 360 if keyboard != "desktop" else 1280, "height": 732},
        "is_mobile": keyboard != "desktop",
        "has_touch": keyboard != "desktop",
    }
    if keyboard == "android":
        options["user_agent"] = (
            "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/155.0.8059.12 Mobile Safari/537.36"
        )
    context = browser.new_context(**options)
    page = open_page(browser, serve(LONG_PAGE), context=context)
    editor = page_comment(page)
    page.keyboard.type("First sentence.")
    editor.press("Shift+Enter" if keyboard == "desktop" else "Enter")
    expect(editor).to_have_js_property("value", "First sentence.\n")
    page.keyboard.type("Second sentence.")
    exact = "First sentence.\nSecond sentence."
    expect(editor).to_have_js_property("value", exact)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    with sending(page, "the complete multiline comment"):
        editor.press("Enter" if keyboard == "desktop" else "ControlOrMeta+Enter")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in comments] == [exact]


# What a box's placeholder shows on the one line it draws, part by part; whether its
# label is shortened; and which of the field's actions any shown part stands on.
PLACEHOLDER_SHOWN = """hint => {
  const box = hint.getBoundingClientRect();
  const parts = [...hint.children].filter(
    (part) => part.checkVisibility() && part.getBoundingClientRect().top < box.bottom,
  );
  const actions = [...hint.closest('.lf-compose-field').children].filter(
    (node) => node.matches('button') && node.checkVisibility({ opacityProperty: true }),
  );
  const overlaps = (a, b) =>
    a.left < b.right && Math.min(a.right, box.right) > b.left &&
    a.top < b.bottom && a.bottom > b.top;
  return {
    parts: parts.map((part) => part.textContent.replace(/\\s+/g, ' ').trim()),
    shortened: [...hint.querySelectorAll('.lf-compose-placeholder-words')].some(
      (words) => words.scrollWidth > words.clientWidth + 0.5,
    ),
    covers: parts.flatMap((part) =>
      actions
        .filter((action) =>
          overlaps(part.getBoundingClientRect(), action.getBoundingClientRect()),
        )
        .map((action) => action.getAttribute('aria-label')),
    ),
  };
}"""


def test_a_placeholder_keeps_its_label_whole_and_off_its_actions(browser, serve):
    """The comment box a widget seats, whose actions stand in its corner, leaves room at
    a phone's width for its whole label and its send key, since a label cut to keep a key
    names nothing, and nothing the placeholder shows stands on the field's actions."""
    context = browser.new_context(viewport={"width": 430, "height": 700})
    page = open_page(browser, serve(SEATED_QUESTION_PAGE), context=context)
    _seat, box = open_seat_box(page, "#jobs")
    shown = box.locator(".lf-compose-placeholder").evaluate(PLACEHOLDER_SHOWN)
    assert not shown["shortened"] and shown["parts"][-1] == "⏎", shown
    assert not shown["covers"], shown


def test_markdown_decoration_keeps_source_editable(browser, serve):
    """Headings and code follow the renderer; new bullets render before typing text."""
    page = open_page(browser, serve(LONG_PAGE))
    field = page_comment(page)
    source = "> - # Heading\n\n````\n```\nbody\n````\n\n**end**"
    write(field, source)
    expect(field).to_have_js_property("value", source)
    cdp = devtools(page)

    def reading():
        focused = cdp.send(
            "Runtime.evaluate", {"expression": "document.activeElement"}
        )["result"]["objectId"]
        node = cdp.send("DOM.describeNode", {"objectId": focused, "depth": 1})["node"]
        root = cdp.send(
            "DOM.resolveNode",
            {"backendNodeId": node["shadowRoots"][0]["backendNodeId"]},
        )["object"]["objectId"]
        return cdp.send(
            "Runtime.callFunctionOn",
            {
                "objectId": root,
                "returnByValue": True,
                "functionDeclaration": """function() {
              return [...this.querySelectorAll('.cm-line')].map(line => ({
                text: line.textContent, heading: line.classList.contains('lf-md-heading'),
                syntax: [...line.querySelectorAll('.lf-md-mark, .lf-md-unseen')].map(mark => mark.textContent),
                strong: line.querySelector('strong')?.textContent,
                listed: getComputedStyle(line.closest('.lf-md-item') ?? line).display === 'list-item',
                shownMarkers: [...line.querySelectorAll('.lf-md-marker:not(.lf-md-unseen)')].map(mark => mark.textContent),
                cells: [...line.querySelectorAll('.lf-md-cell')].map(cell => cell.textContent),
              }));
            }""",
            },
        )["result"]["value"]

    lines = reading()
    assert lines[0]["heading"] and "Heading" in lines[0]["text"], lines
    assert lines[3]["text"] == "```" and not lines[3]["syntax"], lines
    assert lines[2]["syntax"] == ["````"] and lines[5]["syntax"] == ["````"], lines
    assert lines[-1]["strong"] == "**end**", lines
    # Native caret movement and undo preserve the exact source, including the
    # delimiter the renderer reads as literal code.
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("ArrowRight")
    page.keyboard.insert_text("x")
    page.keyboard.press("ControlOrMeta+z")
    expect(field).to_have_js_property("value", source)
    assert reading()[0]["heading"]

    # Continuing a list already shows its bullet. Typing the first letter must not
    # be what changes the marker, and moving into its source must still expose it,
    # so a marker typed over it changes the item's.
    write(field, "- First")
    field.press("Shift+Enter")
    expect(field).to_have_js_property("value", "- First\n- ")
    lines = reading()
    assert len(lines) == 2, lines
    assert all(line["listed"] and not line["shownMarkers"] for line in lines), lines
    field.press("ArrowLeft")
    assert reading()[-1]["shownMarkers"] == ["- "]
    field.press("Shift+ArrowLeft")
    page.keyboard.type("*")
    expect(field).to_have_js_property("value", "- First\n* ")
    assert reading()[-1]["shownMarkers"] == ["* "]
    field.press("ArrowRight")
    assert reading()[-1]["listed"]
    page.keyboard.type("Carts")
    expect(field).to_have_js_property("value", "- First\n* Carts")
    assert reading()[-1]["listed"]
    field.press("ArrowLeft")
    field.press("Backspace")
    expect(field).to_have_js_property("value", "- First\n* Cars")
    field.press("ControlOrMeta+z")
    expect(field).to_have_js_property("value", "- First\n* Carts")

    # A table is its grid, a cell to each stretch of a row; the line begun after its
    # last row is the next row, drawn once its first word comes.
    write(field, "| a | b |\n| - | - |\n| x | y |")
    field.press("Shift+Enter")
    assert reading()[2]["cells"] == ["| x", "| y|"], reading()
    page.keyboard.type("z")
    assert reading()[-1]["cells"] == ["z"], reading()
    cdp.detach()


def test_a_long_draft_reopens_where_the_user_was_in_it(browser, serve):
    """The user puts a long draft away with the caret in view and comes back to it: the
    field shows the same lines, with the caret and the history they left."""
    page = open_page(browser, serve(LONG_PAGE, comments=True))
    resized(page, 1280, 700)
    select_words(page, "#p0")
    field = page.locator(".lf-anchored-comment-box .lf-response-control")
    expect(field).to_be_visible()
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.insert_text("\n".join(f"Line {n} of the draft." for n in range(60)))
    for _ in range(3):
        page.keyboard.press("ArrowUp")
    scroll_settled(page)
    rendered(page)
    stands = "field => [field.selectionStart, field.scrollTop, field.value]"
    left = field.evaluate(stands)
    assert left[1] > 0, "the draft is long enough to scroll its field"

    page.keyboard.press("Escape")
    expect(field).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    scroll_settled(page)
    rendered(page)
    assert field.evaluate(stands) == left
    page.keyboard.press("ControlOrMeta+z")
    expect(field).to_have_js_property("value", "")
