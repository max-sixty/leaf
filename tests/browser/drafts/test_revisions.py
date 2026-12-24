"""What a new version or an arriving edit leaves of each open editor: its words, caret,
focus and session, and the revision a draft aims at."""

import pytest
from in_page import drafts_revisions, tab_drafts, widget_preparation
from interact_support import append_carried_log_record, append_command, append_event
from playwright.sync_api import expect
from render_cases_interaction import live_url, open_seat_box, panel_comment
from render_cases_navigation import JOURNEY_V1, NOTED_PAGE, _publish
from render_harness import (
    REPLY_HOST_PAGE,
    ROW_STANDS,
    close_panel_menu,
    consume_browser_errors,
    holding,
    http_error_console,
    latest_press,
    leaf_page,
    open_latest,
    open_page,
    open_threads,
    panel_field,
    press_draft_control,
    refuse,
    reported_browser_errors,
    resized,
    round_trip,
    select,
    select_words,
    sending,
    stamp_page,
    stored_draft_text,
    told,
    wait_for_revision,
    write,
)

from browser.drafts import (
    choose_comment_target,
    editing_reply_page,
    editing_revision_source,
    replace_editing_document,
)
from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import one_frame, rendered, wait_until_ready
from leaf_dev.browser import (
    text_field,
    ticked,
)

pytestmark = pytest.mark.shifts_unsurveyed


def test_an_automatic_revision_keeps_the_empty_panel_reply_focused(browser, serve):
    """An in-place revision leaves the panel's empty reply box focused and empty, while
    a revision that needs a fresh document defers its reload until focus leaves the
    reply box."""
    url = live_url(serve(REPLY_HOST_PAGE))
    root = panel_comment(
        serve.page_dir, "Should reads fall back?", author="agent", question=True
    )
    page = open_page(browser, url)
    open_panel_thread(page, root)
    editor = panel_field(page)
    editor.click()
    expect(editor).to_be_focused()
    expect(editor).to_have_attribute("name", "reply")
    assert editor.evaluate("el => el.value") == ""
    birth = page.evaluate("performance.timeOrigin")
    revision = int(
        page.locator('meta[name="lf-revision"][data-lf-runtime]').get_attribute(
            "content"
        )
    )
    in_place = REPLY_HOST_PAGE.replace(
        "with a signed-cookie fallback", "with a session-cookie fallback"
    )
    stamp_page(serve.page_dir, in_place, "Revise the page beside its empty reply")
    wait_for_revision(page, revision + 1)
    assert page.evaluate("performance.timeOrigin") == birth
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.value") == ""

    fresh = in_place.replace(
        "</head>",
        '<script type="module">window.pageRevision = 3;</script></head>',
    )
    stamp_page(serve.page_dir, fresh, "Revise scripts beside its empty reply")
    told(page)
    one_frame(page)
    assert page.evaluate("performance.timeOrigin") == birth
    expect(page.locator('meta[name="lf-revision"][data-lf-runtime]')).to_have_attribute(
        "content", str(revision + 1)
    )
    expect(editor).to_be_focused()

    with page.expect_navigation(wait_until="commit"):
        page.evaluate("document.activeElement.blur()")
    wait_until_ready(page)
    wait_for_revision(page, revision + 2)
    assert page.evaluate("performance.timeOrigin") != birth


def test_foreign_edits_replay_in_order_under_a_live_draft(browser, serve):
    """Replay never replaces words while the user is typing them.

    The edits land in order under the open editor, so the later absolute value is
    the one the box shows once it closes. An unrelated board move proves the poll saw
    the same batch while the editor was open, without making the test depend on time.
    The draft leaving the page and coming back opens its editor again on the same
    unsent words, from the draft store, before semantic catchup.
    """
    page = open_page(browser, serve(JOURNEY_V1))
    draft = page.locator("#draft-ops")
    draft.locator('[data-lf-draft-action="edit"]').click()
    editor = draft.locator("leaf-text")
    write(editor, "Local unsent words.")

    draft.evaluate(
        """node => {
          window.__lfEditingDraft = {
            node, parent: node.parentNode, next: node.nextSibling,
          };
          node.remove();
        }"""
    )
    # The fixture deliberately removes the editor's subject. Consume that allowed
    # disappearance at the frame where the words watcher observes the removal.
    one_frame(page)
    consume_browser_errors(page, {"code": "words-left-screen"})
    page.evaluate(
        """() => {
          const {node, parent, next} = window.__lfEditingDraft;
          parent.insertBefore(node, next);
        }"""
    )
    expect(editor).to_have_js_property("value", "Local unsent words.")
    editor.focus()

    d = serve.page_dir
    for text in ("Foreign first edit.", "Foreign committed words."):
        append_command(
            d,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "draft-ops",
                "verb": "edit",
                "detail": {"value": text},
                "answered": True,
            },
        )
    append_command(
        d,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "board",
            "verb": "move",
            "detail": {"unit": "card-x", "value": "col-done", "rank": "0i"},
        },
    )

    told(page)
    expect(page.locator("#col-done #card-x")).to_have_count(1)
    expect(editor).to_have_js_property("value", "Local unsent words.")

    page.route("**/api/state*", refuse)
    press_draft_control(page, "cancel", "draft-ops")
    ticked(page)
    expect(draft.locator(".lf-draft-body")).to_have_text("Foreign committed words.")
    expect(page.locator("body")).to_have_attribute("data-lf-applied", "3")


def test_an_untouched_and_an_emptied_reply_follow_live_revisions(browser, serve):
    """Emptying a reply keeps its editing session while unrelated revisions arrive."""
    page = open_page(browser, live_url(serve(NOTED_PAGE)))
    resized(page, 1440, 900)
    select_words(page, "#p1")
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Follow this discussion.",
    )
    # The comment's own send in the wire before the log names it. Without that the read
    # below answers with the note the page opened on, and the reply this test is about is
    # looked for under an id no thread wears.
    with sending(page, "the comment the reply follows"):
        page.keyboard.press("ControlOrMeta+Enter")

    sent = events_model.read_events(serve.page_dir)[-1]
    thread = page.locator(
        f'.lf-margin-thread .lf-page-thread[data-lf-thread="{sent["id"]}"]'
    )
    reply = thread.locator("leaf-text")
    expect(thread).to_be_focused()
    text_field(thread, name="Reply", exact=True).click()
    expect(reply).to_be_focused()

    d = serve.page_dir
    v2 = NOTED_PAGE.replace(
        "A short second passage.", "A revised short second passage."
    )
    stamp_page(d, v2, "v2")
    wait_for_revision(page, 2)

    # The untouched reply remains disposable UI rather than becoming a draft merely
    # because the authored page advanced around it.
    expect(reply).to_be_visible()
    write(reply, "A thought I changed my mind about.")
    write(reply, "")
    # A thread's reply draft is keyed by the name the log's answer does not change —
    # the attempt the user's own comment opened it with (state/thread/model.js).
    assert stored_draft_text(page, f"reply:{sent['attempt']}") == ""
    v3 = v2.replace(
        "A revised short second passage.", "A twice-revised short second passage."
    )
    stamp_page(d, v3, "v3")
    wait_for_revision(page, 3)
    expect(reply).to_have_js_property("value", "")
    expect(reply).to_be_focused()


def editing_read(editor):
    return editor.evaluate(
        "el=>({value:el.value,focused:el.matches(':focus'),caret:[el.selectionStart,el.selectionEnd,el.selectionDirection]})"
    )


@pytest.mark.parametrize(
    "kind",
    [
        "authored",
        "anchored-comment-box",
        # The margin card's reply; the panel's open thread holds the same reply editor.
        "reply",
        # The comment box where a widget seats it, in an outlet of its own.
        "seated",
        "edit",
        # A document edit opened and selected in, with no words changed, so no draft.
        "edit-unchanged",
        "option",
    ],
)
def test_executable_revision_preserves_each_editor_identity(browser, serve, kind):
    """Words being written in any editor keep their focus and selection, its direction
    included, through a revision that reloads the page. A field's own scroll offset is
    a scroller's place, which a reload doesn't keep, whoever asks for it."""
    page = open_page(browser, live_url(serve(editing_revision_source("overlay"))))
    if kind == "authored":
        editor = page.locator("#authored-draft")
    elif kind == "seated":
        _seat, editor = open_seat_box(page, "#seat-root")
    elif kind in {"edit", "edit-unchanged"}:
        page.locator('#draft-root [data-lf-draft-action="edit"]').click()
        editor = page.locator("#draft-root leaf-text")
    elif kind == "option":
        editor = page.locator("#options-root .lf-options-write leaf-text")
    else:
        page.locator("#passage").click(click_count=3)
        page.keyboard.press("c")
        editor = page.locator(".lf-anchored-comment-box-draft leaf-text")
        expect(editor).to_be_focused()
        if kind == "reply":
            write(editor, "A canonical root comment.")
            page.keyboard.press("Control+Enter")
            round_trip(page)
            page.keyboard.press("c")
            editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
            expect(editor).to_be_focused()
    words = "Kept words with a selected span."
    if kind != "edit-unchanged":
        write(editor, words)
    editor.evaluate("el=>el.setSelectionRange(5,10,'backward')")
    before = editing_read(editor)
    first_document = page.evaluate("performance.timeOrigin")
    page.evaluate(
        "window.__oldRendererRealm=true;dispatchEvent(new Event('renderer-lifetime-probe'))"
    )
    before_digest = page.locator('meta[name="lf-executable"]').get_attribute("content")
    stamp_page(
        serve.page_dir, editing_revision_source("page"), "Change the page executable"
    )
    told(page)
    if page.evaluate("performance.timeOrigin") == first_document:
        open_latest(page)
    wait_for_revision(page, 2)
    after_digest = page.locator('meta[name="lf-executable"]').get_attribute("content")
    assert after_digest != before_digest
    assert page.evaluate("performance.timeOrigin") != first_document
    assert page.evaluate("window.__oldRendererRealm===undefined")
    page.evaluate("dispatchEvent(new Event('renderer-lifetime-probe'))")
    assert page.evaluate("window.__rendererLifetime.hits") == 1
    after = editing_read(editor) if editor.count() else None
    assert after == before


def test_a_revision_that_redraws_a_chosen_option_keeps_the_choice(browser, serve):
    """An option the user chose among radios stays chosen through a revision installed
    in place that replaces the radios, as one rewrapping them does: the choice carries
    to the replacements, which no input of the user's has touched since."""

    def page_with(wrapper):
        return leaf_page(
            "Pace",
            f'<h1 id="subject">Pace</h1><form id="f"><{wrapper} id="group">'
            '<label><input type="radio" name="pace" id="slow"> slow</label>'
            '<label><input type="radio" name="pace" id="steady" checked> steady</label>'
            f"</{wrapper}></form>",
        )

    page = open_page(browser, live_url(serve(page_with("p"))))
    page.locator("#slow").check()
    birth = page.evaluate("performance.timeOrigin")
    revision = int(
        page.locator('meta[name="lf-revision"][data-lf-runtime]').get_attribute(
            "content"
        )
    )
    stamp_page(serve.page_dir, page_with("div"), "Rewrap the options")
    wait_for_revision(page, revision + 1)
    assert page.evaluate("performance.timeOrigin") == birth
    expect(page.locator("div#group #slow")).to_be_checked()


def test_a_field_a_fresh_revision_makes_a_file_input_leaves_its_words_behind(
    browser, serve
):
    """A revision that needs a fresh document and turns a field the user typed into into
    a file input carries no words into it, since a file input takes none, and the words
    typed into the page's other fields still come back."""
    body = (
        '<h1 id="subject">Form</h1>'
        '<p><input id="who" aria-label="Name" autocomplete="off">'
        '<input id="where" aria-label="Place" autocomplete="off"></p>'
    )
    page = open_page(browser, live_url(serve(editing_revision_source("before", body))))
    page.locator("#who").fill("Ada")
    page.locator("#where").fill("Rome")
    birth = page.evaluate("performance.timeOrigin")
    stamp_page(
        serve.page_dir,
        editing_revision_source(
            "after", body.replace('id="who"', 'id="who" type="file"')
        ),
        "Make the name a file",
    )
    told(page)
    if page.evaluate("performance.timeOrigin") == birth:
        open_latest(page)
    wait_for_revision(page, 2)
    assert page.evaluate("performance.timeOrigin") != birth
    expect(page.locator("#where")).to_have_value("Rome")


def test_words_typed_in_a_closed_shadow_root_outlast_the_revision_that_redraws_it(
    browser, serve
):
    """A declared shadow root its author wrote closed draws on the first load, its field
    keeps every letter typed in it, and the words outlast a revision that redraws the
    root: it waits while the user types there, and as they leave, the words join the
    page's own draft, as words do from a field no revision keeps."""

    def page_with(words):
        return leaf_page(
            "Porch",
            '<h1 id="subject">Porch</h1><div id="porch">'
            '<template shadowrootmode="closed">'
            '<input id="shade" aria-label="Shade" autocomplete="off">'
            f"<p>{words}</p></template></div>",
        )

    page = open_page(browser, live_url(serve(page_with("Which shade?"))))
    expect(page.get_by_text("Which shade?")).to_be_visible()
    page.get_by_label("Shade").click()
    page.keyboard.type("awning")
    expect(page.get_by_label("Shade")).to_have_value("awning")
    stamp_page(serve.page_dir, page_with("Which shade, again?"), "Ask again")
    told(page)
    expect(page.get_by_text("Which shade?")).to_be_visible()
    expect(page.get_by_label("Shade")).to_have_value("awning")
    page.locator("#subject").click()
    wait_for_revision(page, 2)
    expect(page.get_by_text("Which shade, again?")).to_be_visible()
    expect(panel_field(page)).to_have_js_property("value", "Shade: awning")
    # The draft holds the words after their field's label, where the words watch
    # doesn't follow them.
    consume_browser_errors(page, {"code": "words-left-screen", "words": "awning"})


def test_a_reload_after_staying_at_a_revision_s_reload_keeps_the_words_typed_since(
    browser, serve
):
    """Words typed after the user stays at a page's own leave prompt that a revision's
    reload raised, and steps Back to an earlier entry of the page, come back after
    they reload the page."""
    body = (
        '<h1 id="subject">Form</h1>'
        '<p><input id="who" aria-label="Name" autocomplete="off"></p>'
        '<p id="later">Later.</p>'
    )
    page = open_page(browser, live_url(serve(editing_revision_source("before", body))))
    page.locator("#who").click()
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#later'")
    page.wait_for_function("navigation.transition === null")
    page.on("dialog", lambda dialog: dialog.dismiss())
    page.evaluate(
        """() => {
          window.ownPrompt = (event) => { event.preventDefault(); event.returnValue = ""; };
          addEventListener("beforeunload", window.ownPrompt);
        }"""
    )
    with page.expect_event("dialog"):
        stamp_page(
            serve.page_dir,
            editing_revision_source("after", body),
            "Change the page's module",
        )
    page.evaluate("history.back()")
    page.wait_for_function("location.hash === ''")
    page.locator("#who").fill("Grace")
    page.evaluate('() => removeEventListener("beforeunload", window.ownPrompt)')
    page.reload()
    wait_until_ready(page)
    expect(page.locator("#who")).to_have_value("Grace")


def test_executable_revision_preserves_non_editor_thread_current_location(
    browser, serve
):
    page = editing_reply_page(browser, serve)
    page.keyboard.press("Escape")
    assert tab_drafts.focused_draft(page) is None
    replace_editing_document(page, serve)
    expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).not_to_be_visible()
    assert tab_drafts.focused_draft(page) is None


@pytest.mark.parametrize("reader", ["panel", "card"])
def test_executable_revision_keeps_the_user_on_the_message_they_were_on(
    serve, browser, reader
):
    """A revision that reloads the page brings the user back to the message they were
    on in the thread it reopens, the panel's view or a card, rather than to the
    thread as a whole: the same place Back returns them to."""
    url = serve(editing_revision_source("before"))
    root = panel_comment(
        serve.page_dir,
        "What does this passage hold?",
        {"element": "passage", "quote": "A stable passage"}
        if reader == "card"
        else None,
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "It holds the words a revision keeps exact.",
        },
    )
    page = open_page(browser, live_url(url))
    page.keyboard.press("g")
    page.keyboard.press("u")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-msg[data-lf-message]')"
    )
    key = page.evaluate("document.activeElement.dataset.lfMessage")
    replace_editing_document(page, serve)
    expect(page.locator(f'.lf-msg[data-lf-message="{key}"]')).to_be_focused()


def test_executable_revision_leaves_a_put_away_comment_shut(serve, browser):
    """A comment the user put away with Escape stays put away through a revision that
    reloads the page, as through any reload: its words don't take focus."""
    page = open_page(
        browser,
        live_url(serve(editing_revision_source("before"))),
    )
    page.locator("#passage").click(click_count=3)
    page.keyboard.press("c")
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    write(anchored_comment_box, "Words put away for later.")
    page.keyboard.press("Escape")
    if anchored_comment_box.is_visible():
        page.keyboard.press("Escape")
    expect(anchored_comment_box).to_be_hidden()
    page.evaluate("document.activeElement?.blur?.(); getSelection().removeAllRanges()")
    replace_editing_document(page, serve)
    expect(anchored_comment_box).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_executable_revision_keeps_the_page_selection(request, serve, engine):
    """Words the user selected in prose a revision leaves as it was stay selected
    through the revision's reload, as through any reload."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(editing_revision_source("before"))),
    )
    page.evaluate("""() => {
      const text = document.getElementById('passage').firstChild;
      const at = text.data.indexOf('stable passage');
      getSelection().setBaseAndExtent(text, at, text, at + 'stable passage'.length);
    }""")
    replace_editing_document(page, serve)
    page.wait_for_function("() => getSelection().toString() === 'stable passage'")


def test_live_executable_replacement_keeps_a_resolved_reply_session(browser, serve):
    """A live replacement continues actual editing, with its selection; an ordinary
    reload returns the user to the reply with the selection's ends."""
    page = editing_reply_page(browser, serve)
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    # A passage thread's reply is its margin card's, where `c` left the user.
    editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    words = "Keep this actual editing session through the executable replacement."
    write(editor, words)
    editor.evaluate("el=>el.setSelectionRange(5,12,'backward')")
    append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    expect(editor).to_be_focused()
    before = editing_read(editor)
    context = tab_drafts.focused_draft(page)["context"]
    replace_editing_document(page, serve)
    expect(editor).to_be_focused()
    assert editing_read(editor) == before
    assert stored_draft_text(page, context) == words

    page.reload()
    wait_until_ready(page)
    # The entry's record names the reply focus was in, so the reload opens the thread
    # again with focus in its reply.
    reply = page.locator(".lf-thread-reply leaf-text:focus")
    expect(reply).to_have_count(1)
    expect(reply).to_have_js_property("value", words)
    assert reply.evaluate("el=>[el.selectionStart,el.selectionEnd]") == [5, 12]
    assert stored_draft_text(page, context) == words


# `seated` is the comment box in a widget's outlet.
@pytest.mark.parametrize("kind", ["edit", "seated", "option"])
def test_in_place_revision_restores_the_current_generated_editor(browser, serve, kind):
    """An editor a widget draws, which the user is writing in, keeps its words, focus
    and selection through an in-place revision that rewrites the widget's markup."""
    original = editing_revision_source("same-module")
    page = open_page(browser, live_url(serve(original)))
    if kind == "edit":
        page.locator('#draft-root [data-lf-draft-action="edit"]').click()
        editor = page.locator("#draft-root leaf-text")
        revised = original.replace(
            "Current editable text.", "A revised authored draft body."
        )
    elif kind == "seated":
        _seat, editor = open_seat_box(page, "#seat-root")
        revised = original.replace("What should we do?", "What should we do next?")
    else:
        editor = page.locator("#options-root .lf-options-write leaf-text")
        revised = original.replace("Initial choice", "A revised initial choice")
    write(editor, "An unsent edit keeps its exact selection.")
    editor.evaluate("el=>el.setSelectionRange(4,9,'backward')")
    before = editing_read(editor)
    birth = page.evaluate("performance.timeOrigin")
    stamp_page(serve.page_dir, revised, "Replace authored widget, retain executable")
    told(page)
    # Opens the latest where the revision waits for it, and is a no-op where it
    # installed by itself.
    open_latest(page)
    wait_for_revision(page, 2)
    assert page.evaluate("performance.timeOrigin") == birth
    expect(editor).to_be_visible()
    expect(editor).to_be_focused()
    assert editing_read(editor) == before


def test_a_mechanical_revision_failure_leaves_accepted_publication_ready(
    browser, serve
):
    original = editing_revision_source("same-module")
    page = open_page(browser, live_url(serve(original)))
    page.locator('#draft-root [data-lf-draft-action="edit"]').click()
    editor = page.locator("#draft-root leaf-text")
    write(editor, "The actual editor keeps these unsent words.")
    before = editing_read(editor)
    later_readings = []

    def hold_later_readings(route):
        later_readings.append(route)

    # The interface event can precede the editor's paint. Observe until that editor
    # exists so the mechanical caret failure is installed before landing.
    drafts_revisions.fail_caret_on_interface(page)
    before_reading = page.locator("body").get_attribute("data-lf-reading")
    page.route("**/api/state**", hold_later_readings)
    # The revision keeps the editor the user writes in, so nothing holds it back: the
    # reading its news asks for installs it.
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/event")
            and response.request.method == "POST"
            and response.request.post_data_json.get("kind") == "error"
        )
    ):
        with page.expect_request("**/api/state**") as requested:
            stamp_page(
                serve.page_dir,
                original.replace("Current editable text.", "New authored body."),
                "Install while generated editor has a failing caret",
            )
        holding(page, later_readings, 1, "the revision's reading")
        first = next(
            route for route in later_readings if route.request == requested.value
        )
        append_carried_log_record(
            serve.page_dir,
            {
                "id": "installation-evidence",
                "kind": "comment",
                "author": "agent",
                "revision": 2,
                "text": "This fact joins the first installed publication.",
                "anchor": {"element": "passage"},
            },
        )
        answer = first.fetch()
        # The tab names the reading it holds, so the answer patches it
        # (`served_state/tail.py`) and carries the new reading's name as a change.
        first_reading = next(
            change["value"]
            for change in answer.json()["patch"]
            if change["at"] == ["reading"]
        )
        assert first_reading != before_reading
        later_readings.remove(first)
        first.fulfill(response=answer)
    drafts_revisions.caret_failed_at.wait(page, 2)
    expect(editor).to_have_js_property("value", before["value"])
    expect(page.locator("body")).to_have_attribute("data-lf-reading", first_reading)
    widget_preparation.application_presented.wait(page)
    errors = consume_browser_errors(page, "mechanical caret fixture failed")
    assert len(errors) == 1, errors
    assert "Revision continuity failed" in errors[0].values["text"], errors
    drafts_revisions.reads_revision.wait(page, 2)
    reported = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "error"
    ]
    assert len(reported) == 1, reported
    assert reported[0]["text"].startswith(
        "Revision continuity failed: mechanical caret fixture failed\n"
    )

    # Error reporting may advance server freshness, but no later state answer may
    # rescue this reading: the first proved application must complete itself.
    page.unroute("**/api/state**", hold_later_readings)
    for route in later_readings:
        route.continue_()


def test_a_fresh_revision_caret_failure_does_not_strand_deferred_arrivals(
    browser, serve
):
    original = editing_revision_source("before")
    page = open_page(browser, live_url(serve(original)))
    page.locator('#draft-root [data-lf-draft-action="edit"]').click()
    editor = page.locator("#draft-root leaf-text")
    write(editor, "Fresh words preserve exact original draft attempt.")
    editor.evaluate("el=>el.setSelectionRange(4,9,'backward')")
    revised = editing_revision_source("after").replace(
        "window.__rendererLifetime=",
        "import {afterPresentation} from '/runtime/widget-api.js';afterPresentation(()=>window.__deferredArrivalRan=true);\nconst field=customElements.get('leaf-text').prototype;const setRange=field.setSelectionRange;\nfield.setSelectionRange=function(a,b,d){if(a===4&&b===9)throw new Error('fresh mechanical caret fixture failed');return setRange.call(this,a,b,d)};\nwindow.__rendererLifetime=",
    )
    stamp_page(serve.page_dir, revised, "Fresh executable with mechanical failure")
    told(page)
    open_latest(page)
    wait_for_revision(page, 2)
    errors = reported_browser_errors(page, "fresh mechanical caret fixture failed")
    assert page.evaluate("document.body.dataset.lfPresented === '1'")
    page.wait_for_function("window.__deferredArrivalRan===true")
    assert len(errors) == 1, errors
    assert "Revision continuity failed" in errors[0].values["text"], errors


@pytest.mark.parametrize(
    "change",
    [
        "widget",
        "revision",
        "dragged-revision",
        "hidden-revision",
        "window-revision",
        "reloaded-revision",
    ],
)
def test_saved_widget_words_cannot_dismiss_an_unfinished_comment(
    browser, serve, change
):
    """Changed words retain the editor and sending keeps its original semantic anchor."""
    source = editing_revision_source(
        "mutable",
        '<h1>Mutable words</h1><lf-draft id="mutable">'
        "<pre>The words first shown.</pre></lf-draft>",
    )
    source = source.replace(
        "</head>",
        "<style>@media(max-width:600px){#mutable{display:none}}</style></head>",
    )
    url = live_url(serve(source))

    def replace_words(value="Different saved words."):
        append_command(
            serve.page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "mutable",
                "verb": "edit",
                "detail": {"value": value},
                "answered": bool(value),
            },
        )

    page = open_page(browser, url)
    shown = page.locator("#mutable .lf-draft-body")
    expect(shown).to_have_text("The words first shown.")
    bounds = shown.evaluate(
        "e => { const r = document.createRange(); r.selectNodeContents(e); "
        "return r.getBoundingClientRect().toJSON(); }"
    )
    y = bounds["top"] + bounds["height"] / 2
    select(page, (bounds["left"] + 1, y), (bounds["right"] - 1, y))
    page.keyboard.press("c")
    editor = page.locator(".lf-response-control")
    words = "Keep this unfinished observation."
    write(editor, words)
    editor.press("Home")
    editor.press("Shift+ArrowRight")
    caret = editor.evaluate("e => [e.selectionStart, e.selectionEnd]")
    rendered(page)
    if change == "dragged-revision":
        before_drag = editor.bounding_box()
        grip = page.locator(
            ".lf-anchored-comment-box > .lf-surface-grip"
        ).bounding_box()
        x, y = grip["x"] + grip["width"] / 2, grip["y"] + 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - 60, y + 80, steps=8)
        page.mouse.up()
        page.wait_for_function(
            """before => {
              const box = document.querySelector('.lf-response-control').getBoundingClientRect();
              return Math.abs(box.x - before.x + 60) < 1 &&
                     Math.abs(box.y - before.y - 80) < 1;
            }""",
            arg=before_drag,
        )
        expect(editor).to_be_focused()
    if change == "window-revision":
        resized(page, 480, 900)
        # The hidden subject leaves the box at the window's corner, the user still in
        # the same native field, before the revision changes underneath it.
        expect(editor).to_be_visible()
        expect(editor).to_be_focused()
        rendered(page)
    editor_before = editor.bounding_box()
    if change in {"hidden-revision", "reloaded-revision"}:
        page.keyboard.press("Escape")
        page.mouse.click(5, 600)
    if change == "widget":
        replace_words()
    else:
        _publish(
            serve.page_dir,
            2,
            source.replace("The words first shown.", "Different saved words."),
            "Replace the quoted words",
        )
    told(page)
    if change != "widget":
        rendered(page)
        if change in {"revision", "dragged-revision", "window-revision"}:
            open_latest(page)
        wait_for_revision(page, 2)
    if change == "reloaded-revision":
        page.reload()
        wait_until_ready(page)
        # The reload leaves the box the user put away shut; Resume writing opens it.
        expect(editor).to_be_hidden()
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(editor).to_be_focused()
    elif change == "hidden-revision":
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(editor).to_be_focused()
    expect(shown).to_have_text("Different saved words.")
    rendered(page)
    editor_after = editor.bounding_box()
    if change not in {"hidden-revision", "reloaded-revision"}:
        assert abs(editor_after["x"] - editor_before["x"]) < 1
        assert abs(editor_after["y"] - editor_before["y"]) < 1
    expect(editor).to_be_visible()
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", words)
    if change != "reloaded-revision":
        assert editor.evaluate("e => [e.selectionStart, e.selectionEnd]") == caret
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == words
    ]
    assert len(comments) == 1
    assert comments[0]["revision"] == 1
    assert comments[0]["anchor"]["quote"] == "The words first shown."


def test_revisiting_a_passage_recaptures_its_revision_without_losing_words(
    browser, serve
):
    """A fresh aim keeps saved words but captures the document currently on screen."""
    source = editing_revision_source("revisit")
    page = open_page(browser, live_url(serve(source)))
    select_words(page, "#passage")
    page.keyboard.press("c")
    words = "An observation captured on the first revision."
    write(page.locator(".lf-response-control"), words)
    select_words(page, "#subject")
    rendered(page)
    _publish(
        serve.page_dir,
        2,
        source.replace(
            "<title>Editor continuity</title>", "<title>A newer revision</title>"
        ),
        "A new revision",
    )
    told(page)
    open_latest(page)
    wait_for_revision(page, 2)
    select_words(page, "#passage")
    page.keyboard.press("c")
    editor = page.locator(".lf-response-control")
    expect(editor).to_have_js_property("value", words)
    editor.press("ControlOrMeta+Enter")
    round_trip(page)
    sent = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == words
    ]
    assert len(sent) == 1
    assert sent[0]["revision"] == 2


def test_a_shared_anchored_comment_box_sends_the_revision_its_draft_last_aimed_at(
    browser, serve, one_user
):
    source = editing_revision_source("shared")
    url = live_url(serve(source))
    first = open_page(browser, url, context=one_user)
    choose_comment_target(first, "#passage")
    first.keyboard.press("c")
    editor = first.locator(".lf-response-control")
    write(editor, "First words.")
    _publish(
        serve.page_dir,
        2,
        source.replace("Editor continuity", "A newer heading"),
        "A new revision",
    )
    second = open_page(browser, url, context=one_user)
    wait_for_revision(second, 2)
    second.keyboard.press("Escape")
    choose_comment_target(second, "#passage")
    second.keyboard.press("c")
    words = "Both views now hold this revision's draft."
    write(second.locator(".lf-response-control"), words)
    expect(editor).to_have_js_property("value", words)
    second.keyboard.press("Escape")
    editor.press("ControlOrMeta+Enter")
    round_trip(first)
    sent = [
        e for e in events_model.read_events(serve.page_dir) if e.get("text") == words
    ]
    assert len(sent) == 1
    assert sent[0]["revision"] == 2


def test_what_arrives_mid_word_leaves_the_comment_box_as_the_user_has_it(
    browser, serve
):
    """While the user writes a long comment on a passage, an agent comments on the same
    passage, a revision rewrites another paragraph, and a revision puts a paragraph above
    the passage. After each the user is in the same field, at the same place in their
    words, and the next letter goes in at their caret."""
    source = leaf_page(
        "arrivals",
        """
<h1 id="title">Arrivals</h1>
<p id="about">The first words the user comments on stand in this paragraph.</p>
<p id="other">Another paragraph the agent rewrites.</p>
""",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1280, 600)
    select_words(page, "#about")
    field = page.locator(".lf-anchored-comment-box .lf-response-control")
    expect(field).to_be_visible()
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.insert_text("\n".join(f"Line {n} of the draft." for n in range(60)))
    for _ in range(8):
        page.keyboard.press("ArrowUp")
    rendered(page)
    node = field.element_handle()
    stands = """(field, node) => ({
        same: field === node, caret: field.selectionStart, end: field.selectionEnd,
        scroll: field.scrollTop, words: field.value,
    })"""
    was = field.evaluate(stands, node)
    assert was["scroll"] > 0, "the draft is long enough to scroll its field"

    def undisturbed():
        nonlocal was
        rendered(page)
        expect(field).to_be_focused()
        assert field.evaluate(stands, node) == was
        page.keyboard.type("x")
        rendered(page)
        now = field.evaluate(stands, node)
        at = was["caret"]
        assert now["words"] == was["words"][:at] + "x" + was["words"][at:]
        assert (now["same"], now["caret"]) == (True, at + 1)
        was = now

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "A note on the same words.",
            "anchor": {"element": "about"},
        },
    )
    told(page)
    undisturbed()

    source = source.replace("Another paragraph the agent rewrites.", "It is rewritten.")
    stamp_page(serve.page_dir, source, "Rewrite the other paragraph")
    expect(page.locator("#other")).to_have_text("It is rewritten.")
    undisturbed()

    source = source.replace(
        '<p id="about">', '<p id="above">New above.</p>\n<p id="about">'
    )
    stamp_page(serve.page_dir, source, "Put a paragraph above the passage")
    expect(page.locator("#above")).to_be_visible()
    undisturbed()


CREW = """<section id="crew"><h2>Crew</h2>
<lf-draft id="crew-note"><pre>Two on deck.</pre></lf-draft></section>"""
CREW_PAGE = leaf_page("Crew", f'<h1>Crew list</h1><p id="lede">Four boats.</p>{CREW}')


def drop_crew_while_editing(page, serve, words, revision):
    """Type `words` in the crew's draft, and open the version without its section."""
    page.locator("#crew-note").hover()
    press_draft_control(page, "edit", "crew-note")
    write(page.locator("#crew-note leaf-text"), words)
    round_trip(page)
    (serve.page_dir / "index.html").write_text(CREW_PAGE.replace(CREW, ""))
    latest_press(page).click()
    wait_for_revision(page, revision)
    consume_browser_errors(page, {"code": "words-left-screen", "words": words})
    open_threads(page)
    listed = page.locator(".lf-fp-draft")
    expect(listed).to_have_count(1)
    expect(listed).to_contain_text(words)
    return listed


def test_an_unsaved_draft_edit_is_under_drafts_while_its_section_is_gone(
    browser, serve
):
    """The user opens a version without the section whose draft they are editing. Their
    words are under Drafts until the section comes back, and its editor opens on them;
    saving or discarding them there leaves none under Drafts."""
    page = open_page(browser, live_url(serve(CREW_PAGE)), init_script=ROW_STANDS)
    editor = page.locator("#crew-note leaf-text")
    for revision, words, ending in (
        (2, "Three on deck in winter.", "save"),
        (4, "Nobody on deck at all.", "cancel"),
    ):
        listed = drop_crew_while_editing(page, serve, words, revision)
        expect(listed).to_contain_text("Not on the page")

        (serve.page_dir / "index.html").write_text(CREW_PAGE)
        wait_for_revision(page, revision + 1)
        expect(editor).to_have_js_property("value", words)
        expect(listed).to_have_count(0)
        press_draft_control(page, ending, "crew-note")
        expect(editor).to_have_count(0)
        open_threads(page)
        expect(listed).to_have_count(0)
        close_panel_menu(page)
    expect(page.locator("#crew-note")).to_contain_text("Three on deck in winter.")


def test_a_press_on_an_edit_whose_section_is_gone_puts_it_in_the_page_comment(
    browser, serve
):
    """Pressed under Drafts, the words move to the page's comment box, to read or copy."""
    page = open_page(browser, live_url(serve(CREW_PAGE)), init_script=ROW_STANDS)
    listed = drop_crew_while_editing(page, serve, "Four on deck.", 2)
    listed.click()
    expect(panel_field(page)).to_have_js_property("value", "Four on deck.")


def test_words_saved_into_a_section_that_has_gone_stay_the_users(browser, serve):
    """The agent's version without the section arrives as the user writes there, and they
    save. The page says the save didn't take, keeps their words in the editor, and once
    they open the new version has them under Drafts."""
    page = open_page(browser, live_url(serve(CREW_PAGE)), init_script=ROW_STANDS)
    page.locator("#crew-note").hover()
    press_draft_control(page, "edit", "crew-note")
    editor = page.locator("#crew-note leaf-text")
    write(editor, "Four on deck.")
    round_trip(page)
    (serve.page_dir / "index.html").write_text(CREW_PAGE.replace(CREW, ""))
    expect(latest_press(page)).to_be_visible()
    editor.press("ControlOrMeta+Enter")
    expect(page.locator("#crew-note")).to_contain_text("Not saved; edit kept")
    expect(editor).to_have_js_property("value", "Four on deck.")
    consume_browser_errors(page, http_error_console(400))

    latest_press(page).click()
    wait_for_revision(page, 2)
    open_threads(page)
    expect(page.locator(".lf-fp-draft")).to_contain_text("Four on deck.")
