"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.startup.test_readiness import (
    SAYS_DRAFT_KEPT,
    answer_as_another_runtime,
    reload_in_a_row,
    reload_with_its_answers_held,
    reply_draft,
    restart_under_another_runtime,
    scroll_away,
    writing_a_reply,
)
from browser.threads import PANEL_REPLY, open_panel_thread
from interact_support import append_carried_log_record, wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import expect_panel_says, leaf_page, open_page, write

from leaf.log import event_log as events_model
from leaf.source.render_checks import wait_until_ready
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_words_typed_through_two_reloads_in_a_row_reach_the_reply(browser, serve):
    """Words the user types on as the tab reloads, into the reply box they were writing
    in, reach that box though a second reload Leaf asks for comes before the first
    document has put the box back, as typed words survive every path (SOUL.md)."""
    page, reply = writing_a_reply(browser, serve)
    reload_in_a_row(page, serve, [lambda: page.keyboard.type(" the resend")])
    expect(reply).to_have_js_property("value", "Hold the resend")


def test_a_key_held_through_a_reload_goes_with_a_scroll_across_another(browser, serve):
    """A key typed while a reload's arrival waits is a word for the reply it puts
    back, which the reply's draft takes as it is typed. Scrolling the page ends that
    arrival, so a second reload Leaf asks for, which hands back where the user has gone
    instead, a field of the page's own, brings the word there no more: a word typed
    there is the only one, and the reply keeps its own."""
    page, _ = writing_a_reply(
        browser, serve, '<p><input id="who" aria-label="Name" autocomplete="off"></p>'
    )

    release = reload_with_its_answers_held(page, serve)
    page.keyboard.type("x")
    scroll_away(page)
    page.focus("#who")

    release(True)
    who = page.locator("#who")
    expect(who).to_be_focused()
    page.keyboard.type("y")
    expect(who).to_have_value("y")
    wait_for(
        lambda: reply_draft(serve),
        lambda words: words == "Holdx",
        failure=lambda: f"the reply's draft reads {reply_draft(serve)!r}",
    )


@pytest.mark.parametrize(
    ("engine", "ending"),
    [
        *(
            ("browser", ending)
            for ending in ["scroll", "pointer", "Backspace", "Enter"]
        ),
        ("firefox_browser", "scroll"),
        ("firefox_browser", "Backspace"),
    ],
)
def test_words_typed_through_a_reload_stay_in_the_reply_when_the_user_moves_on(
    request, serve, engine, ending
):
    """Words the user types on as a reload Leaf asked for comes are words for the reply
    they were writing in. Moving on before the reload has put them back there, by
    scrolling, pressing the page or pressing a key that prints nothing, ends the
    return, not the user's wish for the words. They go into the reply's draft as they
    are typed, which the panel says beside them; the reply isn't on screen once the
    page has answered, so the panel says the draft is kept, and Resume writing takes
    the user back to their end (SOUL.md, "Preserve the user's attention and work")."""
    page, _ = writing_a_reply(request.getfixturevalue(engine), serve)
    release = reload_with_its_answers_held(page, serve)
    page.keyboard.type(" more")
    expect_panel_says(page, "kept in the draft")
    if ending == "scroll":
        scroll_away(page)
    elif ending == "pointer":
        page.locator("h1").click()
    else:
        page.keyboard.press(ending)
    release(False)
    expect_panel_says(page, "Draft kept")
    wait_for(
        lambda: reply_draft(serve),
        lambda words: words == "Hold more",
        failure=lambda: f"the reply's draft reads {reply_draft(serve)!r}",
    )
    page.keyboard.press("g")
    page.keyboard.press("i")
    resumed = page.locator("leaf-text:focus")
    expect(resumed).to_have_js_property("value", "Hold more")
    page.keyboard.type(" now")
    expect(resumed).to_have_js_property("value", "Hold more now")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_words_typed_through_a_reload_stay_in_the_reply_across_a_step_back(
    request, serve, engine
):
    """Words the user types on as a reload Leaf asked for comes are words for the reply
    they were writing in. A step Back before the reload has put them back there takes
    the user to another entry, and in Firefox, which says no step is the user's, the
    keys stay held there, but they are still the reply's words: they go into its draft
    rather than run there as the page's single-key commands, one of which resolves the
    thread. The entry the step reaches shows no reply, so the panel says the draft is
    kept, in Firefox as in Chromium."""
    page, reply = writing_a_reply(request.getfixturevalue(engine), serve)
    # The entry the step goes back to stands on the thread rather than in its reply.
    page.keyboard.press("Escape")
    expect(reply).not_to_be_focused()
    page.evaluate("location.hash = '#result'")
    page.wait_for_function("navigation.transition === null")
    reply.click()
    page.keyboard.press("End")
    page.add_init_script(SAYS_DRAFT_KEPT)
    release = reload_with_its_answers_held(page, serve)
    page.keyboard.type(" more")
    expect(page.locator(".lf-held-key").first).to_be_visible()
    page.go_back(wait_until="commit")
    page.wait_for_function("location.hash === ''")
    # Keys typed at the entry the step reached are the page's, not the reply's.
    page.keyboard.type("jj")
    release(False)
    expect(page.locator(".lf-held-key")).to_have_count(0)
    wait_for(
        lambda: reply_draft(serve),
        lambda words: words == "Hold more",
        failure=lambda: f"the reply's draft reads {reply_draft(serve)!r}",
    )
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "resolve"
    ]
    expect(reply).to_have_count(0)
    page.wait_for_function("window.saidDraftKept === true")


def test_words_typed_through_a_reload_reach_the_reply_when_the_page_opens_anew(
    browser, serve
):
    """Words the user types on as a reload Leaf asked for comes are words for the reply
    they were writing in. Leaving the page before the reload has put them back there,
    and opening it again at an entry of its own, which puts the user back nowhere,
    finds them in the reply's draft, where Resume writing takes the user to their
    end."""
    page, _ = writing_a_reply(browser, serve)
    url = page.url
    reload_with_its_answers_held(page, serve)
    page.keyboard.type(" more")
    expect(page.locator(".lf-held-key").first).to_be_visible()
    page.goto("about:blank")
    page.goto(url, wait_until="commit")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    wait_for(
        lambda: reply_draft(serve),
        lambda words: words == "Hold more",
        failure=lambda: f"the reply's draft reads {reply_draft(serve)!r}",
    )
    page.keyboard.press("g")
    page.keyboard.press("i")
    resumed = page.locator("leaf-text:focus")
    expect(resumed).to_have_js_property("value", "Hold more")
    page.keyboard.type(" now")
    expect(resumed).to_have_js_property("value", "Hold more now")


def test_words_kept_for_a_reply_join_its_draft_once_a_document_served_without_drafts_has_it(
    browser, serve
):
    """A document served without the drafts, as a release's is, hears them only at its
    first look. Words kept in the tab for a reply, as after the user left the page
    while a reload Leaf asked for was putting them back, wait for that look, then go in
    where the user's caret was, rather than starting the draft over and being joined
    to its words as another tab's."""
    page, _ = writing_a_reply(browser, serve)
    url = page.url
    reload_with_its_answers_held(page, serve)
    page.keyboard.type(" more")
    expect(page.locator(".lf-held-key").first).to_be_visible()
    page.goto("about:blank")

    def without_drafts(route):
        response = route.fetch()
        body = re.sub(
            r'<script[^>]*id="lf-drafts"[^>]*>.*?</script>',
            "",
            response.text(),
            flags=re.S,
        )
        route.fulfill(response=response, body=body)

    page.route(lambda address: address == url, without_drafts)
    page.goto(url, wait_until="commit")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    wait_for(
        lambda: reply_draft(serve),
        lambda words: words == "Hold more",
        failure=lambda: f"the reply's draft reads {reply_draft(serve)!r}",
    )


def test_a_reload_the_user_asks_for_keeps_words_typed_through_another(browser, serve):
    """Words the user types on as a reload Leaf asked for comes are the reply's draft
    as soon as they are typed, so a reload the user then asks for, before the first
    has put them back, puts the user back in the reply with the words there."""
    page, reply = writing_a_reply(browser, serve)
    reload_with_its_answers_held(page, serve)
    page.keyboard.type(" more")
    expect(page.locator(".lf-held-key").first).to_be_visible()
    page.reload(wait_until="commit")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Hold more")


def test_a_key_typed_during_an_arrival_reaches_the_reply_once_across_more_reloads(
    browser, serve
):
    """A key typed while a reload's arrival waits goes into the reply's draft as it is
    typed. Escape in the document a second reload brings, and a third reload coming
    before that document's anchoring is ready, leave it there once (bootstrap.js,
    `typeBack`)."""
    page, reply = writing_a_reply(browser, serve)
    reload_in_a_row(
        page,
        serve,
        [lambda: page.keyboard.type("x"), lambda: page.keyboard.press("Escape")],
        slow={2},
    )
    expect(reply).to_have_js_property("value", "Holdx")


def test_a_reload_the_user_asks_for_after_moving_on_returns_where_they_went(
    browser, serve
):
    """A reload Leaf asks for hands back the reply the user was writing and a value
    they typed into the page's form. Scrolling away while the server is slow to answer
    ends that return, so a reload the user then asks for comes back to where they
    went, as the entry's record says, rather than into the reply, and the value the
    handoff carried doesn't come back over the one they typed after the scroll: the
    tab keeps the handoff only while its arrival owes it. Focus back in a field of the
    page's own puts the card away, as any step to one does, and the reply's words come
    back when the user opens the thread's card again."""
    page, reply = writing_a_reply(
        browser,
        serve,
        '<p><input id="who" aria-label="Name"></p>',
        filled={"#who": "Ada"},
    )
    who = page.locator("#who")
    release = reload_with_its_answers_held(page, serve)
    scroll_away(page)
    who.fill("Grace")
    release(False, lambda: page.reload(wait_until="commit"))
    # A carried value lands as the arrival begins, long before readiness, so it would
    # stand by now. The browser keeps no value of its own on this reload.
    expect(who).not_to_have_value("Ada")
    expect(who).to_be_focused()
    # The reload's address names the thread until the card that opens there goes.
    expect(page).not_to_have_url(re.compile(r"thread="))
    expect(reply).to_have_count(0)
    page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
    expect(reply).to_have_js_property("value", "Hold")


# Where the user is writing a reply, and the page's address: its live root or a
# version's own.
@pytest.mark.parametrize(
    ("view", "address"),
    [("card", "live"), ("card", "version"), ("panel", "live")],
    ids=["card", "card-at-version", "panel"],
)
def test_a_reload_into_another_runtime_keeps_the_user_where_they_were(
    browser, serve, view, address
):
    """Leaf reloads the tab, not the user, so their place rides across the reload, as
    it does into a revision that needs a fresh document, in the entry's record
    (records/history.js) and the reload's handoff (features/version-continuity.js, `captureHandoff`): the thread they had
    open, in the margin card or the floating panel they had it in, its reply box with
    the words they had selected, and a disclosure they opened. The
    handoff is spent on that reload, so an ordinary one after it keeps only what a
    reload keeps, such as the thread its address names, and not the disclosure."""
    version_url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>'
            '<details id="why"><summary>Why</summary><p>No errors.</p></details>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"section": "result"},
        },
    )
    page = open_page(
        browser, live_url(version_url) if address == "live" else version_url
    )
    page.locator("#why > summary").click()
    if view == "card":
        page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
        thread = page.locator(
            '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"]'
        )
        reply = thread.locator(".lf-thread-reply leaf-text")
    else:
        thread = open_panel_thread(page, "rows")
        reply = page.locator(PANEL_REPLY)
    write(reply, "Hello there world")
    page.keyboard.press("Home")
    for _ in range(5):
        page.keyboard.press("ArrowRight")
    for _ in range(6):
        page.keyboard.press("Shift+ArrowRight")
    original_document = page.evaluate("performance.timeOrigin")

    restart_under_another_runtime(page, serve)

    assert page.evaluate("performance.timeOrigin") != original_document
    expect(thread).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Hello there world")
    assert reply.evaluate("box => [box.selectionStart, box.selectionEnd]") == [5, 11]
    expect(page.locator("#why")).to_have_js_property("open", True)

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#why")).to_have_js_property("open", False)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_key_typed_through_the_reload_acts_where_the_user_is_put_back(
    request, serve, engine
):
    """A key the user presses on as the tab reloads acts in the thread view the reload
    puts them back in, as the entry's record has it (records/history.js): `r` resolves the
    thread they were on in the panel, not another, though the new document hears it
    before it has opened the view (dom/keyboard/bindings.js, `placeHandedBack`), and the
    panel goes on to the next thread, as a resolve there does."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>'
            '<p id="cost">It cost four hours.</p>',
        )
    )
    for thread, section in [("rows", "result"), ("hours", "cost")]:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "id": thread,
                "text": f"Why {section}?",
                "anchor": {"section": section},
            },
        )
    page = open_page(request.getfixturevalue(engine), live_url(url))
    open_panel_thread(page, "rows").focus()
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="rows"]')).to_be_focused()
    replaced = {"document": False}
    answers = []

    def navigated(frame):
        if frame == page.main_frame:
            replaced["document"] = True

    def state_answer(route):
        if replaced["document"]:
            answers.append(route)
        else:
            route.fallback()

    # A key pressed before the replacement document has focus reaches no document of
    # the page, so nothing of Leaf hears it. Firefox gives that document focus after it
    # leaves `loading`, and loses a key pressed before its window's `focus` event,
    # which can come after `document.hasFocus()` already says true. Chromium sends no
    # such event, and its document takes the key from the start.
    page.add_init_script(
        "addEventListener('focus', () => { window.lfTestFocused = true; }, true)"
    )
    focused = (
        "window.lfTestFocused" if engine == "firefox_browser" else "document.hasFocus()"
    )
    answer_as_another_runtime(page)
    page.on("framenavigated", navigated)
    page.route("**/api/state*", state_answer)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    page.wait_for_function(f"() => document.readyState !== 'loading' && {focused}")
    page.keyboard.press("r")
    page.unroute("**/api/state*", state_answer)
    for route in answers:
        route.fallback()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    resolved = wait_for(
        lambda: [
            event["parent"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "resolve"
        ],
        bool,
        failure="the key typed through the reload resolved no thread",
    )
    assert resolved == ["rows"]
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="hours"]')).to_be_focused()
