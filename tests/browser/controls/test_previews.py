"""Pointing reads; pressing acts: what a control, a link, commented words or a time says
before a press acts on it, to a resting pointer and to a Tab (runtime/lib/tooltip.js,
runtime/annotations/previews.js). What a widget says of its own parts is held in that
widget's file."""

import hashlib
from datetime import UTC, datetime, timedelta

import pytest
from interact_support import append_carried_log_record, declare_work, record_claim
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, panel_comment
from render_cases_layout import solid_png
from render_cases_navigation import CHIPS
from render_harness import (
    PREVIEW,
    back_gesture,
    band_over,
    clocked,
    dwelt,
    leaf_page,
    open_page,
    panel_control,
    post_event,
    preview_parts,
    put_preview_away,
    tab_onto,
    told,
)

from browser.threads import open_panel_thread, thread_row
from leaf.source.render_checks import rendered
from leaf_dev.browser import PANEL_THREAD

NAME = f"{PREVIEW} .lf-preview-word"
# Every box a thread in the panel draws, where the page stands them.
BOXES = """() => [...document.querySelectorAll(
    '.lf-fp-view[data-lf-route=thread] *, .lf-fp-row *')]
  .filter((node) => node.checkVisibility() && !node.closest('.lf-preview'))
  .map((node) => {
    const box = node.getBoundingClientRect();
    return [box.x, box.y, box.width, box.height].map(Math.round).join(',');
  })"""
CARD = ".lf-margin-preview:not([hidden])"


IMAGE = solid_png(400, 300, (200, 210, 220))
IMAGE_PATH = f"/media/{hashlib.sha256(IMAGE).hexdigest()[:16]}.png"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_tooltip_in_a_modal_takes_escape_before_the_modal(engine, request, serve):
    """The image viewer is a modal dialog, and its Close says its name in a tooltip over
    it. While the tooltip stands, Escape puts it away and leaves the viewer open; the
    next Escape closes the viewer."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Image",
                f'<p><a href="{IMAGE_PATH}"><img src="{IMAGE_PATH}" alt="A chart"></a></p>',
            ),
            media={IMAGE_PATH: IMAGE},
        ),
    )
    page.get_by_role("link", name="A chart").click()
    viewer = page.get_by_role("dialog", name="Image preview")
    expect(viewer).to_be_visible()
    viewer.get_by_role("button", name="Close image preview").hover()
    expect(page.locator(NAME)).to_have_text("Close image preview")
    page.keyboard.press("Escape")
    expect(page.locator(PREVIEW)).to_have_count(0)
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_placed_focus_opens_no_tooltip_and_tab_does(engine, request, serve):
    """Focus a press placed opens no tooltip, since that place is what the user asked for
    and a tooltip would take their next Escape: pressing an image opens the viewer with
    focus on its Close, and moving the mouse and pressing Escape closes the viewer. A
    Tab onto the same control opens it, and so does resting the pointer on the control
    while it still has the focus the press placed."""
    page = open_page(
        clocked(request.getfixturevalue(engine)),
        serve(
            leaf_page(
                "Image",
                f'<p><a href="{IMAGE_PATH}"><img src="{IMAGE_PATH}" alt="A chart"></a></p>',
            ),
            media={IMAGE_PATH: IMAGE},
        ),
    )
    picture = page.get_by_role("link", name="A chart")
    viewer = page.get_by_role("dialog", name="Image preview")
    close = viewer.get_by_role("button", name="Close image preview")
    tip = page.locator(PREVIEW)

    def opened():
        picture.focus()
        page.keyboard.press("Enter")
        expect(viewer).to_be_visible()
        expect(viewer.locator(":focus")).to_have_count(1)
        page.mouse.move(40, 500)
        page.mouse.move(60, 520, steps=3)
        dwelt(page)
        expect(tip).to_have_count(0)

    opened()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()

    opened()
    close.focus()
    dwelt(page)
    expect(tip).to_have_count(0)
    close.hover()
    dwelt(page)
    expect(page.locator(NAME)).to_have_text("Close image preview")
    put_preview_away(page)
    expect(viewer).to_be_visible()
    page.mouse.move(60, 520)
    tab_onto(close)
    expect(page.locator(NAME)).to_have_text("Close image preview")


def test_a_walk_s_landing_opens_nothing_and_tab_reads_it(browser, serve):
    """`m` walks to the question waiting on the user and opens its card with focus in it,
    and opening Threads puts focus on its first row. Neither landing opens a tooltip, and
    the user's own Tab back onto the row does."""
    url = serve(PANEL_PAGE)
    panel_comment(
        serve.page_dir,
        "Which day suits the launch?",
        {"section": "lede"},
        author="agent",
        obligation=True,
    )
    page = open_page(clocked(browser), url)
    tip = page.locator(PREVIEW)
    page.locator("body").focus()
    page.keyboard.press("m")
    expect(page.locator(CARD)).to_be_visible()
    dwelt(page)
    expect(tip).to_have_count(0)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(CARD)).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    row = page.locator(".lf-fp-thread[data-lf-key]").first
    expect(row).to_be_focused()
    dwelt(page)
    expect(tip).to_have_count(0)
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(row).to_be_focused()
    expect(page.locator(NAME)).to_have_text("Which day suits the launch?")


def test_a_back_gesture_after_a_tooltip_put_away_closes_the_popover_under_it(
    browser, serve
):
    """A Tab into an open popover opens its control's tooltip, and Escape puts it away. A
    back gesture then takes the next step, closing the popover, as a second Escape
    would: the page holds no close watcher of its own once no step of Leaf's stands
    (dom/keyboard/keyboard.js, `CloseRequests`). Chromium alone, as the other back gestures are."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Popover",
                '<button id="open" popovertarget="pop">Open</button>'
                '<div id="pop" popover="auto"><p>Words to copy.</p>'
                '<lf-code id="code"><pre><code>x = 1</code></pre>'
                '<lf-note at="1">Sets it.</lf-note></lf-code></div>',
            )
        ),
    )
    page.locator("#open").click()
    popover = page.locator("#pop")
    expect(popover).to_be_visible()
    notes = popover.locator(".lf-code-notes-toggle")
    tab_onto(notes)
    tip = page.locator(PREVIEW)
    expect(tip).to_be_visible()
    page.keyboard.press("Escape")
    expect(tip).to_have_count(0)
    expect(popover).to_be_visible()
    back_gesture(page)
    expect(popover).to_be_hidden()


def test_escape_while_typing_puts_a_tooltip_away_and_keeps_the_words(browser, serve):
    """A pointer resting on a control while the user types in a box opens its tooltip,
    and Escape puts that away, leaving the caret and the words where they were."""
    url = serve(PANEL_PAGE)
    thread = panel_comment(serve.page_dir, "Could the mobile cohort wait a week?")
    page = open_page(browser, url)
    view = open_panel_thread(page, thread)
    page.keyboard.type("One week is")
    box = page.locator("leaf-text:focus")
    expect(box).to_have_js_property("value", "One week is")
    page.locator(".lf-fp-thread-controls .lf-resolve").hover()
    expect(page.locator(NAME)).to_have_text("Resolve thread")
    page.keyboard.press("Escape")
    expect(page.locator(PREVIEW)).to_have_count(0)
    expect(view).to_be_visible()
    page.keyboard.type(" fine")
    expect(box).to_have_js_property("value", "One week is fine")


def test_a_row_cut_short_says_its_words_whole(browser, serve):
    """A row of the panel cuts its words with an ellipsis where its width runs out, so the
    row's tooltip says them whole. A menu row that shows all its words says nothing."""
    url = serve(PANEL_PAGE)
    words = "Should the rollout wait for " + " and ".join(
        f"the {n} region's sign-off" for n in ("first", "second", "third", "fourth")
    )
    panel_comment(serve.page_dir, f"{words}?", {"section": "lede"})
    page = open_page(clocked(browser), url)
    page.locator(".lf-fp-leaf").click()
    page.locator(".lf-fp-tab[data-lf-tab=agent]").click()
    page.locator(".lf-fp-on-line").hover()
    dwelt(page)
    expect(page.locator(NAME)).to_have_text(f"{words}?")
    page.locator(".lf-fp-tab[data-lf-tab=menu]").click()
    row = page.locator(".lf-fp-item[data-lf-opens]").first
    row.hover()
    dwelt(page)
    expect(page.locator(PREVIEW)).to_have_count(0)


def test_a_title_stays_its_writer_s(browser, serve):
    """An author's `title` is the browser's to show: a pointer resting on it opens no
    tooltip of Leaf's, and neither does a Tab, and nothing takes the attribute off."""
    page = open_page(
        clocked(browser),
        serve(
            leaf_page(
                "Titles",
                '<p><button id="before">Before</button> '
                '<button id="titled" title="The author\'s words">⚙</button></p>',
            )
        ),
    )
    titled = page.locator("#titled")
    titled.hover()
    dwelt(page)
    expect(page.locator(PREVIEW)).to_have_count(0)
    page.mouse.move(2, 2)
    tab_onto(titled)
    dwelt(page)
    expect(page.locator(PREVIEW)).to_have_count(0)
    expect(titled).to_have_attribute("title", "The author's words")


PASSAGE = (
    "Nothing is lost, and the edits stay queued, but the user sees a spinner until "
    "they background the app: one reconnect in about 40."
)
MARKED = "one reconnect in about 40"
MARK_LINE = """(words) => {
  const text = document.getElementById('passage').firstChild;
  const at = text.data.indexOf(words);
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + words.length);
  return range.getClientRects()[0].toJSON();
}"""


def _thread_on_a_passage(serve, more=12):
    """A page whose passage holds a thread the agent answered three hours ago with a
    question back, and `more` lines after it, and the page's URL."""
    url = serve(
        leaf_page(
            "Passages", f'<p id="passage">{PASSAGE}</p>' + "<p>More words.</p>" * more
        )
    )
    then = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "ts": then,
            "text": "Why ship with that?",
            "anchor": {"section": "passage", "quote": MARKED},
        },
    )["id"]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "ts": then,
            "parent": root,
            "responds": root,
            "text": "No edits were lost in 8,412 sessions.\nWhich stall do I chase?",
            "obligation": True,
        },
    )
    return url


def _says_where_the_thread_stands(preview):
    """The thread's name, then who said its last message and when, that message's
    opening line, and where the thread stands, in the turn's colour."""
    expect(preview.locator(".lf-preview-word")).to_have_text("Why ship with that?")
    lines = preview.locator(".lf-preview-detail")
    expect(lines).to_have_text(
        [
            "Claude · 3h ago",
            "No edits were lost in 8,412 sessions.",
            "Your turn · 1 unread · 2 messages",
        ]
    )
    expect(lines.last.locator("[data-lf-turn]")).to_have_attribute(
        "data-lf-turn", "user"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_commented_words_say_their_thread_beside_the_line_pointed_at(
    engine, request, serve
):
    """Resting the pointer on a thread's words reads the thread: its name, who wrote its
    last message and when, that message's opening line, and the thread's word, what it
    holds unread and how many messages. It stands under the line pointed at, stays as the
    pointer moves onto it (WCAG 1.4.13), and Escape puts it away. A press on the words
    still opens the thread's card, after which the words say nothing, since the card
    says it all."""
    page = open_page(
        clocked(request.getfixturevalue(engine)), _thread_on_a_passage(serve)
    )
    tip = page.locator(PREVIEW)
    line = page.evaluate(MARK_LINE, MARKED)
    rendered(page)
    x, y = line["left"] + 10, line["top"] + line["height"] / 2
    page.mouse.move(line["left"] - 20, line["top"] - 20)
    page.mouse.move(x, y, steps=3)
    dwelt(page)
    _says_where_the_thread_stands(tip)
    box = tip.bounding_box()
    assert box["y"] >= line["bottom"] - 1, (box, line)
    assert box["x"] + box["width"] / 2 == pytest.approx(
        line["left"] + line["width"] / 2, abs=1
    ), (box, line)
    page.mouse.move(box["x"] + 10, box["y"] + box["height"] / 2, steps=3)
    dwelt(page)
    expect(tip).to_be_visible()
    page.keyboard.press("Escape")
    expect(tip).to_have_count(0)

    page.mouse.move(2, 2)
    dwelt(page)
    page.mouse.move(x, y, steps=3)
    dwelt(page)
    expect(tip).to_be_visible()
    page.mouse.click(x, y)
    expect(page.locator(CARD)).to_be_visible()
    expect(tip).to_have_count(0)
    page.mouse.move(x + 20, y, steps=3)
    dwelt(page)
    expect(tip).to_have_count(0)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_scroll_that_carries_the_words_away_puts_their_thread_away(
    engine, request, serve
):
    """The thread a resting pointer reads goes once a scroll carries its words from
    under the pointer, and the words the scroll brings there open nothing until the
    pointer moves."""
    page = open_page(
        clocked(request.getfixturevalue(engine)), _thread_on_a_passage(serve, more=80)
    )
    tip = page.locator(PREVIEW)
    line = page.evaluate(MARK_LINE, MARKED)
    rendered(page)
    x, y = line["left"] + 10, line["top"] + line["height"] / 2
    page.mouse.move(x, y, steps=3)
    dwelt(page)
    expect(tip).to_be_visible()
    page.mouse.wheel(0, 400)
    expect(tip).to_have_count(0)
    dwelt(page)
    expect(tip).to_have_count(0)


def test_a_finger_on_commented_words_opens_their_thread_and_no_preview(browser, serve):
    """A finger reads nothing by resting: a tap on commented words opens their thread."""
    url = _thread_on_a_passage(serve)
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    context.clock.install()
    page = open_page(browser, url, context=context)
    line = page.evaluate(MARK_LINE, MARKED)
    rendered(page)
    page.touchscreen.tap(line["left"] + 10, line["top"] + line["height"] / 2)
    expect(page.locator(".lf-page-thread, .lf-fp-view").first).to_be_visible()
    dwelt(page)
    expect(page.locator(PREVIEW)).to_have_count(0)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_thread_that_lands_under_a_still_pointer_previews_nothing(
    engine, request, serve
):
    """A thread whose mark comes to stand under a pointer the user stopped, on a page
    that marked nothing before, previews nothing: the user pointed at plain words. Their
    next move over the mark reads it."""
    url = serve(
        leaf_page(
            "Passages", f'<p id="passage">{PASSAGE}</p>' + "<p>More words.</p>" * 12
        )
    )
    page = open_page(clocked(request.getfixturevalue(engine)), url)
    preview = page.locator(PREVIEW)
    line = page.evaluate(MARK_LINE, MARKED)
    rendered(page)
    page.mouse.move(line["left"] - 20, line["top"] - 20)
    page.mouse.move(line["left"] + 10, line["top"] + line["height"] / 2, steps=3)
    dwelt(page)
    post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "comment",
            "revision": 1,
            "text": "Why ship with that?",
            "anchor": {"section": "passage", "quote": MARKED},
        },
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    dwelt(page)
    expect(preview).to_have_count(0)
    page.mouse.move(line["left"] + 30, line["top"] + line["height"] / 2, steps=3)
    dwelt(page)
    expect(preview.locator(".lf-preview-word")).to_have_text("Why ship with that?")


def test_overlapping_passages_list_their_threads_in_reading_order(browser, serve):
    """Words several threads are about say how many and a line for each, in the page's
    reading order, the passage that starts first first, whichever thread was started
    first, and a press opens the first of them."""
    url = serve(
        leaf_page(
            "Overlap",
            '<p id="passage">A short marked phrase near the end.</p>'
            + "<p>More.</p>" * 6,
        )
    )
    for text, quote in (
        ("About the phrase?", "marked phrase"),
        ("About the longer words?", "short marked phrase near"),
    ):
        panel_comment(serve.page_dir, text, {"section": "passage", "quote": quote})
    page = open_page(browser, url)
    line = page.evaluate(MARK_LINE, "marked")
    rendered(page)
    page.mouse.move(line["left"] - 20, line["top"] - 20)
    page.mouse.move(line["left"] + 6, line["top"] + line["height"] / 2, steps=3)
    expect(page.locator(NAME)).to_have_text("2 threads")
    lines = page.locator(f"{PREVIEW} .lf-preview-detail")
    expect(lines).to_have_count(2)
    expect(lines.first).to_contain_text("About the longer words?")
    expect(lines.nth(1)).to_contain_text("About the phrase?")
    page.mouse.click(line["left"] + 6, line["top"] + line["height"] / 2)
    expect(page.locator(f"{CARD} .lf-page-thread").first).to_contain_text(
        "About the longer words?"
    )


def test_a_threads_row_says_its_thread(browser, serve):
    """A row in Threads says its thread as the thread's words do, to the keyboard
    stepping onto it and to a pointer resting on it, less the word the row's end
    already shows."""
    url = serve(PANEL_PAGE)
    # Started last, question one leads Threads, which lists the newest first.
    for n in ("two", "one"):
        panel_comment(serve.page_dir, f"Question {n} on the lede?", {"section": "lede"})
    page = open_page(browser, url)
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    rows = page.locator(".lf-fp-thread[data-lf-key]")
    expect(rows.first).to_be_focused()
    stepped = preview_parts(rows.first, route="focus")
    put_preview_away(page)
    for parts, name in (
        (stepped, "Question one on the lede?"),
        (preview_parts(rows.nth(1)), "Question two on the lede?"),
    ):
        assert parts[0] == name, parts
        assert parts[1].startswith("Me · "), parts
        assert parts[-1] == "1 message", parts


def test_a_threads_row_on_it_leaves_its_age_to_the_row(browser, serve):
    """A row whose thread the agent is on ends in On it and its age, so the preview it
    opens leaves both out of where the thread stands, rather than opening that line
    with an age that says nothing of what it dates."""
    url = serve(PANEL_PAGE)
    asked = panel_comment(serve.page_dir, "Question on the lede?", {"section": "lede"})
    record_claim(serve.page_dir, id="s")
    declare_work(serve.page_dir, "Reading the lede", item=asked, session="s")
    page = open_page(browser, url)
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    row = page.locator(".lf-fp-thread[data-lf-key]").first
    expect(row).to_be_focused()
    expect(row).to_contain_text("On it")
    parts = preview_parts(row, route="focus")
    assert parts[-1] == "Reading the lede · 1 message", parts


AGE_IN_PROSE = leaf_page(
    "Ages",
    '<p id="ran">The import last ran <lf-age datetime="2026-11-20T02:10:00Z">'
    "20 Nov, 02:10 UTC</lf-age>, and nothing has failed since. "
    '<a id="notes-link" href="#notes">The <em>notes</em></a> say why.</p>'
    '<h2 id="notes">Notes</h2><p>Nothing has failed.</p>',
)


def _reader(browser):
    return browser.new_context(
        viewport={"width": 1200, "height": 900},
        timezone_id="America/Los_Angeles",
        locale="en-US",
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_age_says_its_clock_time_in_the_reader_s_zone(engine, request, serve):
    """An age says how long ago, and resting the pointer on it says when, in the reader's
    own zone and as their locale writes it, in the one face every tooltip wears: an age
    an author wrote, which draws in a shadow tree of its own, and a message's."""
    url = serve(AGE_IN_PROSE)
    listed = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "ts": "2026-08-15T21:02:00Z",
            "text": "Here are the stalls I found.",
        },
    )["id"]
    browser = request.getfixturevalue(engine)
    page = open_page(browser, url, context=_reader(browser))
    tip = page.locator(PREVIEW)
    face = """(face) => { const s = getComputedStyle(face);
      return [s.backgroundColor, s.padding, s.fontSize, s.fontWeight, s.borderRadius]; }"""
    age = page.locator("#ran lf-age")
    age.hover()
    expect(tip).to_have_text("Thu, Nov 19, 2026, 6:10 PM PT")
    in_shadow = tip.locator(".lf-preview-face").evaluate(face)
    expect(age).to_have_attribute("aria-description", "Thu, Nov 19, 2026, 6:10 PM PT")
    page.mouse.move(2, 2)
    expect(tip).to_have_count(0)
    expect(age).not_to_have_attribute("aria-description", "Thu")

    view = open_panel_thread(page, listed)
    view.locator(".lf-msg-head time").first.hover()
    expect(tip).to_have_text("Sat, Aug 15, 2026, 2:02 PM PT")
    assert tip.locator(".lf-preview-face").evaluate(face) == in_shadow


def test_an_age_that_comes_under_a_still_pointer_says_nothing(browser, serve):
    """An age a scroll brings under a pointer the user stopped, once the keyboard has
    taken over, opens no tooltip: the user pointed at nothing new, and one standing
    would take their next Escape. Moving the pointer off the age and back reads it."""
    url = serve(
        leaf_page(
            "Ages",
            "<p>Nothing had failed before.</p>"
            * 10
            + '<p id="ran" tabindex="-1">The import last ran '
            '<lf-age datetime="2026-11-20T02:10:00Z">20 Nov, 02:10 UTC</lf-age>.</p>'
            + "<p>Nothing has failed since.</p>"
            * 30,
        )
    )
    page = open_page(clocked(browser), url)
    tip = page.locator(PREVIEW)
    rendered(page)
    age = page.locator("#ran lf-age").bounding_box()
    x, y = age["x"] + age["width"] / 2, age["y"] + age["height"] / 2
    # The pointer stops where a scroll by 200px will bring the age.
    page.mouse.move(x, y - 200, steps=3)
    dwelt(page)
    page.locator("#ran").evaluate("(ran) => ran.focus({ preventScroll: true })")
    page.evaluate("() => window.scrollBy({ top: 200, behavior: 'instant' })")
    dwelt(page)
    expect(tip).to_have_count(0)

    page.mouse.move(x, y - 260, steps=3)
    page.mouse.move(x, y - 200, steps=3)
    dwelt(page)
    expect(tip).not_to_have_text("")


def test_go_to_reads_an_age_and_an_activity_row_says_its_time(browser, serve):
    """Without a caret, as in Safari, an age an author wrote in the page, or a message's
    time, takes a Go-to hint, which lands on it and shows its clock time at once, and
    leaving it puts the time away. An activity row's age takes none: the row's target
    says when the row happened."""
    url = serve(
        leaf_page(
            "Ages",
            '<p id="ran">The import last ran <lf-age datetime="2026-11-20T02:10:00Z">'
            "20 Nov, 02:10 UTC</lf-age>.</p>"
            '<section id="recent"><h2>Recent</h2>'
            '<lf-activity id="feed"></lf-activity></section>',
        )
    )
    thread = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "ts": "2026-11-21T17:05:00Z",
            "text": "What failed last week?",
            "anchor": {"section": "ran"},
        },
    )["id"]
    page = open_page(browser, url, context=_reader(browser))
    preview = page.locator(PREVIEW)
    page.locator("#feed .lf-activity-news").click()
    target = page.locator("#feed .lf-activity-target").first
    expect(target).to_be_visible()
    page.mouse.move(2, 2)
    page.locator("body").focus()

    page.keyboard.press("g")
    ages = page.locator(f'{CHIPS}[data-lf-go-to-kind="Time"]')
    expect(ages).to_have_count(1)
    page.keyboard.type(ages.get_attribute("data-lf-hint-code"))
    expect(page.locator("#ran lf-age")).to_be_focused()
    expect(preview).to_be_visible()
    expect(preview).to_have_text("Thu, Nov 19, 2026, 6:10 PM PT")
    page.locator("#ran lf-age").blur()
    expect(preview).to_have_count(0)

    # A message's time takes a hint too, as its head is the one place it says it.
    open_panel_thread(page, thread)
    message_time = page.locator(f"{PANEL_THREAD} .lf-msg-meta > time").first
    expect(message_time).to_be_visible()
    page.mouse.move(2, 2)
    page.locator("body").focus()
    page.keyboard.press("g")
    expect(ages).to_have_count(2)
    # The hint beside the message's time.
    page.keyboard.type(
        message_time.evaluate(
            """time => {
              const at = time.getBoundingClientRect();
              const far = (chip) => {
                const box = chip.getBoundingClientRect();
                return Math.hypot(box.x - at.x, box.y - at.y);
              };
              return [...document.querySelectorAll('[data-lf-go-to-kind="Time"]')]
                .sort((a, b) => far(a) - far(b))[0].dataset.lfHintCode;
            }"""
        )
    )
    expect(message_time).to_be_focused()
    expect(preview).to_have_text("Sat, Nov 21, 2026, 9:05 AM PT")

    assert preview_parts(target, route="focus")[-1] == "Sat, Nov 21, 2026, 9:05 AM PT"


LINKS_PAGE = leaf_page(
    "Links into the page",
    """
<p id="lede">The patch decision is <a id="to-decision" href="#decision">below</a>,
after <a id="to-stall" href="#stall">the reconnect stall</a>; the vendor's notes are
<a id="to-site" href="https://example.com/notes">on their site</a>; the group meets
at <a id="to-meeting" href="#meeting">the settled meeting point</a>, and support
has <a id="to-support" href="#support">its own heading</a>.</p>
<section id="stall"><hgroup><p>offline editing</p><h2>iOS reconnect stall</h2></hgroup>
<p id="stall-detail">One reconnect in about 40 stalls until the app is backgrounded.</p>
</section>
<lf-group id="decision" label="Patch decision"><h3 id="decision-h">Patch decision</h3>
<lf-options id="decision-options">
  <lf-option id="decision-ship" selected>Ship with the resend.</lf-option>
  <lf-option id="decision-hold">Hold the patch.</lf-option>
</lf-options></lf-group>
<section id="meeting"><h3>Where should the group meet?</h3>
<lf-options id="meeting-options" settled>
  <lf-option id="meeting-door">At the door</lf-option>
  <lf-option id="meeting-desk" selected>At reception</lf-option>
</lf-options></section>
<h2 id="support">Support</h2>
<p id="support-playbook">The playbook covers the spinner.</p>
<h2 id="first-sibling">First section</h2><p>First words.</p>
<h2 id="second-sibling">Second section</h2><p>Second words.</p>
<p><a id="to-first" href="#first-sibling">first</a>,
<a id="to-second" href="#second-sibling">second</a></p>
"""
    + "<p>More of the page.</p>" * 30,
)


# The links stand well above the places they lead to, so a preview below the last lines
# of links has room for its name and its first part clear of the first place's summary.
DRAWN_PAGE = leaf_page(
    "What a place draws",
    """
<p id="lede" style="margin-block-end: 5em"><a id="to-closed" href="#closed">a closed disclosure</a>,
<a id="to-held" href="#held">a block holding one</a>,
<a id="to-spans" href="#spans">a paragraph with hidden words</a>,
<a id="to-titled" href="#titled">a section with a hidden word in its title</a>,
<a id="to-skipped" href="#skipped">a block skipping its rest</a>,
<a id="to-shown" href="#shown">words shown inside hidden ones</a>,
<a id="to-contents" href="#contents">a block that makes no box</a>,
<a id="to-untitled" href="#untitled">a section whose title is hidden</a>,
<a id="to-code" href="#code">code with hidden words and a control</a>,
<a id="to-broken" href="#broken">a line broken before hidden words</a>,
<a id="to-skipping" href="#skipping">a block skipping its own words</a>,
<a id="to-folded" href="#folded">a folded panel</a>,
<a id="to-far" href="#far">words out of view</a> and
<a id="to-joined" href="#joined">code joined over a hidden break</a>.</p>
<details id="closed"><summary>Method</summary>Secret text<p>Hidden paragraph.</p></details>
<div id="held">Intro <details><summary>More</summary><p>Hidden words.</p></details></div>
<p id="spans">Before <span style="display: none">Gone</span> <span hidden>Attr</span>
After<script type="application/json">{"secret": 1}</script></p>
<section id="titled"><h2>Public <span hidden>SECRET</span></h2><p>Body words.</p></section>
<div id="skipped"><p>Shown words.</p>
<div style="content-visibility: hidden"><p>Skipped words.</p></div></div>
<p id="shown">Plain <span style="visibility: hidden">masked
<b style="visibility: visible">Shown</b> masked</span> words.</p>
<div id="contents" style="display: contents"><p>Boxed <span style="display: none">Gone</span>
words.</p></div>
<section id="untitled"><h2 style="display: none">SECRET TITLE</h2><p>Visible body.</p>
</section>
<pre id="code">one <span style="display: none">HIDDEN</span>
two
three
four
five</pre>
<p id="broken">first<br><span hidden>HIDDEN</span>second</p>
<div id="skipping"><p>Shown words.</p><div style="content-visibility: hidden">SECRET
CV</div><div hidden="until-found">SECRET FOUND</div></div>
<section id="folded" hidden="until-found"><h3>Folded title</h3><p>Folded body.</p>
</section>
<pre id="joined"><code>con<br hidden>st value = 1;</code></pre>
"""
    + "<p>More of the page.</p>" * 40
    + """<div style="content-visibility: auto; contain-intrinsic-size: auto 40px">
<p id="far">Far <span style="visibility: hidden">SECRET VISIBILITY</span>
<span style="display: none">SECRET DISPLAY</span> words.</p></div>""",
)


WORDS_AT = """([selector, words]) => {
  const walker = document.createTreeWalker(document.querySelector(selector),
    NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(words);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    const box = range.getClientRects()[0];
    return {x: box.left + box.width / 2, y: box.top + box.height / 2};
  }
}"""


def _comment_on(page_dir, anchors):
    """A thread on each of `anchors`, each named for the section it is in."""
    for anchor in anchors:
        append_carried_log_record(
            page_dir,
            {
                "kind": "comment",
                "author": "user",
                "text": f"On {anchor['section']}",
                "anchor": anchor,
            },
        )


def _reads(page, selector, words):
    """What the preview names once a resting pointer has come onto `words` in the element
    `selector` names and has stayed, or None where it shows nothing, on a page whose
    clock the test runs (`clocked`)."""
    tip = page.locator(PREVIEW)
    page.locator(selector).scroll_into_view_if_needed()
    page.mouse.move(2, 2)
    dwelt(page)
    expect(tip).to_have_count(0)
    at = page.evaluate(WORDS_AT, [selector, words])
    page.mouse.move(at["x"], at["y"], steps=3)
    dwelt(page)
    return tip.locator(".lf-preview-word").inner_text() if tip.is_visible() else None


# Threads on words in widgets: in code, which draws its content, and in what a widget
# holds of the author's markup: an option's chip beside its mark, a link in an option,
# a suggestion's old words and a playground's preview.
WIDGET_WORDS = (
    '<lf-code id="code"><pre><code class="language-python">marked_code = 1</code></pre></lf-code>'
    '<lf-group id="opts-q" label="How should the rollout start?"><lf-options id="opts"><lf-option id="o1" label="Start small"><small class="lf-tag">small cohort'
    "</small> <strong>Start small</strong> Then widen.</lf-option>"
    '<lf-option id="o2" label="Start wide"><strong>Start wide</strong> Then '
    '<a id="o2-link" href="#destination">trim the list</a>.</lf-option></lf-options></lf-group>'
    '<lf-suggestion id="sug"><lf-old><p id="old">Refill every feeder each morning.'
    "</p></lf-old><lf-new><p>Refill a feeder when its camera shows it half-empty.</p>"
    "</lf-new></lf-suggestion>"
    '<lf-group id="pg-q" label="Which tone?">'
    '<lf-playground id="pg"><aside><fieldset id="tone"><legend>Tone</legend>'
    '<label id="tone-quiet"><input type="radio" name="tone"'
    ' value="quiet" checked> Quiet</label><label id="tone-bold">'
    '<input type="radio" name="tone" value="bold"> Bold</label></fieldset></aside>'
    '<p id="pg-words">The candidate banner reads well.</p>'
    "<lf-playground-output>Use"
    ' <output for="tone"></output></lf-playground-output>'
    "</lf-playground></lf-group>"
    + "<p>More words.</p>"
    * 4
    + '<section id="destination"><h2>Destination details</h2>'
    "<p>The list once it is trimmed.</p></section>"
)
WIDGET_THREADS = {
    "code": {"section": "code", "quote": "marked_code"},
    "chip": {"section": "o1", "quote": "small cohort"},
    "link": {"section": "o2", "quote": "trim the list"},
    "old": {"section": "old", "quote": "every feeder"},
    "preview": {"section": "pg-words", "quote": "candidate banner"},
}


SECTION_PAGE = leaf_page(
    "A thread on a section",
    """
<h2>Link previews</h2>
<p><a id="to-stall" href="#stall">the reconnect stall</a></p>
<section id="stall"><h3>iOS reconnect stall</h3>
<p>One reconnect in about 40 stalls until the app is backgrounded.</p></section>
"""
    + "<p>More of the page.</p>" * 20,
)


def test_a_thread_on_a_whole_section_stands_where_the_section_stands(browser, serve):
    """A link to a section previews it by its own name, and On Me groups a thread on
    the whole section under the part the section stands in: the preview says what a
    place is, On Me where it is."""
    url = serve(SECTION_PAGE)
    panel_comment(
        serve.page_dir,
        "Should this wait for the vendor's release?",
        {"section": "stall"},
        author="agent",
        obligation=True,
    )
    page = open_page(browser, url)
    page.locator("#to-stall").hover()
    expect(page.locator(PREVIEW).locator(".lf-preview-name")).to_have_text(
        "iOS reconnect stall"
    )
    page.mouse.move(1, 1)
    page.evaluate(
        """async () => {
          const {documentRuntime, chosenGrouping} = await window.__lfCheckApi();
          documentRuntime.registry.set(chosenGrouping, 'place');
        }"""
    )
    page.locator(".lf-fp-leaf").click()
    card = page.locator(".lf-fp-on-item").filter(
        has_text="Should this wait for the vendor's release?"
    )
    expect(band_over(card).locator(".lf-row-main")).to_have_text("Link previews")


def test_a_message_s_parts_follow_an_edit_the_card_held_as_news(browser, serve):
    """An edit arriving while a card holds the message back as news outlines the
    message once the card shows it, not before: the old words stand under their old
    heading while held, and the new under the new once shown, which names them."""
    url = serve(LINKS_PAGE)
    thread = panel_comment(
        serve.page_dir,
        "## Original heading\n\nOriginal paragraph.",
        {"section": "stall"},
    )
    page = open_page(browser, url)
    page.locator('[data-lf-margin-for="stall"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card.locator(".lf-msg-body")).to_contain_text("Original paragraph.")
    part = """async (words) => {
      const {partOver} = await import('/runtime/records/thread/placement.js');
      const {readAtom} = await import('/runtime/base/state-atom.js');
      const said = [...document.querySelectorAll('.lf-margin-preview .lf-msg-body p')]
        .find((p) => p.textContent.includes(words));
      const over = partOver(readAtom, said);
      return over?.isConnected ? over.textContent.trim() : null;
    }"""
    assert page.evaluate(part, "Original paragraph.") == "Original heading"
    post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "edit",
            "message": thread,
            "base": thread,
            "text": "### Changed heading\n\nChanged paragraph.",
        },
    )
    told(page)
    news = card.locator(".lf-thread-news")
    expect(news).to_be_visible()
    assert page.evaluate(part, "Original paragraph.") == "Original heading"
    news.click()
    expect(card.locator(".lf-msg-body")).to_contain_text("Changed paragraph.")
    assert page.evaluate(part, "Changed paragraph.") == "Changed heading"
    # A place in the message's text is named as the message reads: by its heading.
    named = page.evaluate(
        """async () => {
          const {readPlace} = await import('/runtime/annotations/place-preview.js');
          const said = [...document.querySelectorAll('.lf-margin-preview .lf-msg-body p')]
            .find((p) => p.textContent.includes('Changed paragraph.'));
          return readPlace(said)?.name ?? null;
        }"""
    )
    assert named == "Changed heading"


@pytest.mark.parametrize("theme", ["reading", "ui"])
def test_echoed_inline_markup_matches_authored_styling_across_surfaces(
    browser, serve, theme
):
    """Echoed inline markup (`<code>`, emphasis) in the image viewer, link previews,
    contents outline, gloss tooltips, settled options, Threads, On Me, and Activity
    renders through `.lf-phrasing` with the same inline-code face as the authored page in
    every theme."""
    body = f"""
      <h1>Inline markup audit</h1>
      <lf-toc id="toc" open></lf-toc>
      <section id="sec-render">
        <h2>What <code>page check --render</code> shows</h2>
        <figure id="fig-render">
          <img id="img-render" src="{IMAGE_PATH}" alt="Render output">
          <figcaption>1280×720 (what <code>page check --render</code> shows — fits)</figcaption>
        </figure>
        <p>
          Jump to <a id="to-fig" href="#fig-render">the figure</a>, read
          <lf-gloss id="gloss-render"><code>--render</code><span popover>Runs <code>page check --render</code> in Chromium.</span></lf-gloss>,
          or check x<sup id="prose-sup">2</sup>.
        </p>
        <lf-options id="opt-render" settled>
          <lf-option id="opt-a" selected>Use <code>page check --render</code></lf-option>
          <lf-option id="opt-b">Skip render</lf-option>
        </lf-options>
        <lf-group id="q-build">
          <h3>Use <code>page check --render</code>?</h3>
          <lf-options id="opt-open">
            <lf-option id="opt-run">Run <code>page check --render</code></lf-option>
            <lf-option id="opt-skip">Skip</lf-option>
          </lf-options>
        </lf-group>
        <lf-activity id="act"></lf-activity>
      </section>
    """
    url = serve(
        leaf_page("Inline markup", body),
        media={IMAGE_PATH: IMAGE},
        packages=["default", theme],
        reading=(theme == "reading"),
    )
    thread_id = panel_comment(
        serve.page_dir,
        "Why does `page check --render` differ?",
        {"section": "fig-render"},
    )
    passage_thread_id = panel_comment(
        serve.page_dir,
        "Quoted inline code",
        {
            "section": "fig-render",
            "quote": "what page check --render shows",
        },
    )
    page = open_page(browser, url)

    style_of = """(selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        text: el.textContent,
        fontFamily: cs.fontFamily,
        backgroundColor: cs.backgroundColor,
        paddingTop: cs.paddingTop,
        paddingLeft: cs.paddingLeft,
        borderTopLeftRadius: cs.borderTopLeftRadius,
      };
    }"""

    authored = page.evaluate(style_of, "#fig-render figcaption code")
    assert authored is not None
    assert authored["text"] == "page check --render"
    assert "mono" in authored["fontFamily"].lower()
    if theme == "reading":
        assert authored["backgroundColor"] != "rgba(0, 0, 0, 0)"
    else:
        assert authored["backgroundColor"] == "rgba(0, 0, 0, 0)"

    # 1. Contents outline (`lf-toc`) and settled options row (`lf-options`)
    expect(page.locator('#toc a[href="#sec-render"] .lf-phrasing code')).to_have_text(
        "page check --render"
    )
    assert (
        page.evaluate(style_of, '#toc a[href="#sec-render"] .lf-phrasing code')
        == authored
    )

    expect(page.locator("#opt-render .lf-settled .lf-phrasing code")).to_have_text(
        "page check --render"
    )
    assert (
        page.evaluate(style_of, "#opt-render .lf-settled .lf-phrasing code") == authored
    )

    # 2. Image lightbox top bar + details popover (`MediaViewer`)
    page.locator("#img-render").click()
    viewer = page.get_by_role("dialog", name="Image preview")
    expect(viewer).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption .lf-phrasing code")).to_have_text(
        "page check --render"
    )
    assert (
        page.evaluate(style_of, ".lf-media-viewer-caption .lf-phrasing code")
        == authored
    )
    viewer.get_by_role("button", name="Image details").click()
    expect(
        viewer.locator(".lf-media-viewer-details-caption .lf-phrasing code")
    ).to_have_text("page check --render")
    assert (
        page.evaluate(style_of, ".lf-media-viewer-details-caption .lf-phrasing code")
        == authored
    )
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()

    # 3. Link hover preview (`place-preview`)
    page.locator("#to-fig").hover()
    expect(page.locator(f"{PREVIEW} .lf-phrasing code").first).to_have_text(
        "page check --render"
    )
    assert page.evaluate(style_of, f"{PREVIEW} .lf-phrasing code") == authored
    put_preview_away(page)

    # 4. Gloss hover tooltip (`lf-gloss`)
    page.locator("#gloss-render").hover()
    expect(
        page.locator(f"{PREVIEW} .lf-preview-detail .lf-phrasing code")
    ).to_have_text("page check --render")
    assert (
        page.evaluate(style_of, f"{PREVIEW} .lf-preview-detail .lf-phrasing code")
        == authored
    )
    put_preview_away(page)

    # 5. Floating panel Threads list + thread quote header & quoted passage
    row = thread_row(page, thread_id)
    expect(row.locator(".lf-phrasing code")).to_have_text("page check --render")
    assert (
        page.evaluate(
            style_of,
            f'.lf-fp-thread[data-lf-key="{thread_id}"] .lf-phrasing code',
        )
        == authored
    )
    open_panel_thread(page, thread_id)
    expect(
        page.locator(f"{PANEL_THREAD} .lf-quote-label .lf-phrasing code")
    ).to_have_text("page check --render")
    assert (
        page.evaluate(style_of, f"{PANEL_THREAD} .lf-quote-label .lf-phrasing code")
        == authored
    )
    open_panel_thread(page, passage_thread_id)
    expect(
        page.locator(f"{PANEL_THREAD} .lf-thread-quote .lf-phrasing code")
    ).to_have_text("page check --render")
    assert (
        page.evaluate(style_of, f"{PANEL_THREAD} .lf-thread-quote .lf-phrasing code")
        == authored
    )

    # 6. On Me open question title, offered choice button, and answered ending (`queueTitleWith`, `OfferAnswers`, `answerWords`)
    page.locator(".lf-fp-exit").click()
    panel_control(page, "queue").click()
    card = page.locator('.lf-fp-on-item[data-lf-key="widget:opt-open"]')
    expect(card.locator(".lf-fp-prompt .lf-phrasing code")).to_have_text(
        "page check --render"
    )
    assert (
        page.evaluate(
            style_of,
            '.lf-fp-on-item[data-lf-key="widget:opt-open"] .lf-fp-prompt .lf-phrasing code',
        )
        == authored
    )
    choice_btn = card.locator(".lf-fp-answer .lf-phrasing code")
    expect(choice_btn).to_have_text("page check --render")
    assert (
        page.evaluate(
            style_of,
            '.lf-fp-on-item[data-lf-key="widget:opt-open"] .lf-fp-answer .lf-phrasing code',
        )
        == authored
    )
    choice_btn.click()
    expect(card.locator(".lf-fp-said .lf-phrasing code")).to_have_text(
        "page check --render"
    )
    page.locator(".lf-fp-exit").click()

    # 7. Activity feed (`lf-activity` using upgraded `nameOf`/`anchorLabel`)
    page.locator("#act .lf-activity-news").click()
    expect(
        page.locator("#act .lf-activity-target .lf-phrasing code").first
    ).to_have_text("page check --render")
    assert (
        page.evaluate(style_of, "#act .lf-activity-target .lf-phrasing code")
        == authored
    )

    # 8. Authored prose `<sup>` keeps normal line-height (`sub, sup { line-height: 0 }` stays scoped to `.lf-phrasing`).
    assert (
        page.evaluate(
            "getComputedStyle(document.querySelector('#prose-sup')).lineHeight"
        )
        != "0px"
    )


def test_clicking_a_sticky_fragment_link_opens_no_preview_until_pointer_returns(
    browser, serve
):
    """Clicking a fragment link in a sticky bar while its hover delay is running jumps
    to the destination without popping a preview card over the jumped-to content while
    the pointer remains on the link. Moving the pointer off and back onto the link
    opens the preview normally, and Tab onto the link still opens it."""
    page = open_page(
        clocked(browser),
        serve(
            leaf_page(
                "Sticky nav",
                '<nav id="nav"><a id="nav-first" href="#first">First</a> '
                '<a id="nav-target" href="#target">Target</a></nav>'
                '<section id="first"><h2>First section</h2>'
                + "<p>Spacer words.</p>"
                * 40
                + '</section><section id="target"><h2>Target section</h2>'
                "<p>Details the reader jumped down to inspect.</p></section>"
                + "<p>Trailing words.</p>"
                * 30,
                head="<style>main { padding-block-start: 0; } "
                "#nav { position: sticky; top: 0; background: var(--lf-bg); "
                "padding: 8px 12px; z-index: 2; }</style>",
            )
        ),
    )
    preview = page.locator(PREVIEW)
    nav_target = page.locator("#nav-target")
    # Pin the sticky nav at the top before clicking so the link stays under the pointer
    # across the fragment jump.
    page.evaluate("() => window.scrollTo({ top: 120, behavior: 'instant' })")
    rendered(page)
    before = nav_target.bounding_box()

    # Click while the preview is closed; the sticky bar stays under the pointer.
    nav_target.click()
    expect(page.locator("#target")).to_be_focused()
    assert page.evaluate("scrollY") > 120
    assert nav_target.bounding_box() == before
    dwelt(page)
    assert preview.count() == 0, (
        "preview popped open over jumped-to content after press"
    )

    # Keyboard focus on the link still opens the preview while the pointer stays parked.
    tab_onto(nav_target)
    dwelt(page)
    expect(preview.locator(".lf-preview-word")).to_have_text("Target section")
    put_preview_away(page)
    expect(preview).to_have_count(0)

    # Moving the pointer off and back onto the link restores hover previews.
    page.mouse.move(2, 200)
    dwelt(page)
    nav_target.hover()
    dwelt(page)
    expect(preview.locator(".lf-preview-word")).to_have_text("Target section")

    # Clicking while the preview is open dismisses it and keeps it closed until leave.
    nav_target.click()
    expect(preview).to_have_count(0)
    dwelt(page)
    assert preview.count() == 0
