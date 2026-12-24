"""Where a thread opens from the margin, which card or panel shows it, and how each
press the user makes is taken off again."""

import re
from time import monotonic

import pytest
from click.testing import CliRunner
from in_page import focus, margin_opening_threads
from interact_support import append_carried_log_record, append_event
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    QUESTION_PAGE,
    SUGGESTION_PAGE,
    answered_comment,
    executable_revision,
    live_url,
)
from render_harness import (
    PANEL,
    comment_note,
    expect_design_mode,
    field_press,
    is_problem,
    leaf_page,
    margins_laid_out,
    open_page,
    open_threads,
    panel_field,
    panel_settled,
    press_visible,
    resized,
    scroll_settled,
    sending,
    stamp_page,
    take_browser_errors,
    told,
    undo,
    wait_for_revision,
    write,
)

from browser.margin import (
    ACTION_ON_QUESTION,
    ACTION_PAGE,
    CARD_AT_REST,
    CARD_OUTLINE,
    COMMENT_ON_QUESTION,
    COMMENT_ON_SUGGESTION,
    LONG_THREAD,
    LONG_THREAD_PAGE,
    LONG_THREAD_ROOT,
    ON_THE_PAGE,
    PARAGRAPH_ON_QUESTION,
    _comment_on,
    leave_card,
    put_card_away,
    seeded_thread,
)
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import (
    PANEL_THREAD,
    text_field,
    ticked,
)
from leaf_dev.rings import current_location_ring

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_spilled_thread_opens_the_full_thread_without_a_hidden_anchor(browser, serve):
    """Page Map reveals a spilled thread's reading control before anchoring its card."""
    page = open_page(browser, serve(SUGGESTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)
    margin_opening_threads.offer_details(page)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    expect(
        item.locator('.lf-margin-reading-option[data-lf-kinds="comment"]')
    ).to_be_visible()
    deadline = monotonic() + render_probes_model.SERVED_TIMEOUT_MS / 1000
    while not item.evaluate(
        """cluster => Boolean(cluster.querySelector('.lf-margin-spill')?.checkVisibility())
          && !cluster.querySelector('.lf-margin-reading-option[data-lf-kinds="comment"]')
            ?.checkVisibility()"""
    ):
        assert monotonic() < deadline, "the thread never spilled as peers were added"
        margin_opening_threads.grow_details(page)
        rendered(page)
    item.locator(".lf-margin-spill").click()
    dialog = page.locator(".lf-page-map-dialog")
    dialog.get_by_role("button", name=re.compile("^Open thread:")).click()
    expect(dialog).to_be_hidden()
    expect(
        item.locator('.lf-margin-reading-option[data-lf-kinds="comment"]')
    ).to_be_visible()
    thread_id = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == COMMENT_ON_SUGGESTION["text"]
    )
    thread = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{thread_id}"]'
    )
    # A press on its row opens it as a press on its marker does (records/thread/focus.js).
    expect(thread.locator("leaf-text")).to_be_focused()
    expect(thread).to_contain_text(COMMENT_ON_SUGGESTION["text"])
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile(""))


def test_page_map_opens_a_thread_anchored_to_a_drawn_zero_area_svg_line(
    chromium_browser, serve
):
    """A visible SVG stroke remains a usable comment target despite its zero-height box.
    Chromium gives a horizontal line that box; Firefox's box holds the stroke."""
    source = leaf_page(
        "Horizontal line comment",
        """
<h1>Review this diagram</h1>
<svg width="320" height="120" viewBox="0 0 320 120" role="img"
     aria-label="A horizontal line">
  <line id="hline" x1="10" y1="60" x2="310" y2="60"
        stroke="currentColor" stroke-width="8" />
</svg>
""",
    )
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Check this line.",
        "anchor": {"element": "hline"},
    }
    page = open_page(chromium_browser, serve(source, events=[comment]))
    margins_laid_out(page)

    line = page.locator("#hline")
    assert line.evaluate("node => node.getBoundingClientRect().height") == 0
    assert line.evaluate("node => node.checkVisibility()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    expect(dialog).to_be_visible()
    dialog.get_by_role(
        "button", name="Open thread: Check this line.", exact=True
    ).click()
    rendered(page)

    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    thread_id = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == comment["text"]
    )
    thread = preview.locator(f'.lf-page-thread[data-lf-thread="{thread_id}"]')
    expect(thread.locator("leaf-text")).to_be_focused()
    expect(thread).to_contain_text("Check this line.")


@pytest.mark.parametrize("how", ["press", "key"])
def test_a_page_map_row_opens_a_thread_where_every_opening_does(browser, serve, how):
    """A route that names no part lands where opening a thread does (records/thread/focus.js,
    `openingPart`): a press on a Page Map row in the thread's reply, and a key on the
    thread, where keys act."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Worth a look.",
        "anchor": {"element": "bracket"},
    }
    page = open_page(browser, serve(QUESTION_PAGE, events=[comment]))
    margins_laid_out(page)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    row = dialog.get_by_role("button", name="Open thread: Worth a look.", exact=True)
    if how == "press":
        row.click()
    else:
        row.focus()
        page.keyboard.press("Enter")
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    expect(thread).to_contain_text("Worth a look.")
    expect(thread.locator("leaf-text") if how == "press" else thread).to_be_focused()


def test_a_secondary_thread_keeps_card_ownership_through_membership_and_posture(
    browser, serve
):
    """The semantic thread margin entry owns its open card as a cluster reconfigures."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "First thread at this target.",
        "anchor": {"element": "how-cap"},
    }
    page = open_page(browser, serve(PANEL_PAGE, events=[comment]))
    resized(page, 1440, 900)
    margin_opening_threads.offer_action(page)
    item = page.locator('[data-lf-margin-for="how-cap"]')
    marker = item.locator(":scope > .lf-margin-marker")
    more = item.locator(":scope > .lf-margin-more")
    options = item.locator(":scope > .lf-margin-options")
    thread = options.locator('.lf-margin-reading-option[data-lf-kinds="comment"]')
    thread.evaluate("node => node.dataset.stableProof = 'same-thread-button'")
    thread.click()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(thread).to_have_attribute("aria-expanded", "true")
    # The card opens under the pointer, and a rest there opens its age's clock time,
    # which would take the Escape below meant for the card.
    page.mouse.move(0, 0)

    thread.focus()
    margin_opening_threads.show_primary(page, False)
    expect(marker).to_be_visible()
    expect(marker).to_be_focused()
    expect(marker).to_have_attribute("aria-controls", "lf-margin-preview")
    expect(marker).to_have_attribute("aria-expanded", "true")
    expect(page.locator(".lf-margin-preview")).to_be_visible()

    margin_opening_threads.show_primary(page, True)
    expect(options).to_be_visible()
    expect(thread).to_be_focused()
    expect(thread).to_have_attribute("aria-expanded", "true")
    # The thread's entry stood as the marker in between, so it comes back drawn anew;
    # from here it stays the same node through membership and posture.
    thread.evaluate("node => node.dataset.stableProof = 'same-thread-button'")

    second = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Second thread joined while the first card was open.",
            "anchor": {"element": "how-cap"},
        },
    )
    told(page)
    expect(thread).to_have_attribute("data-stable-proof", "same-thread-button")
    expect(thread.locator(".lf-badge-count")).to_have_text("2")
    expect(page.locator(".lf-margin-thread")).to_have_count(1)
    expect(page.locator(".lf-margin-preview-position")).to_have_text("1/2")
    expect(thread).to_have_attribute("aria-expanded", "true")

    resized(page, 1207, 900)
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile(""))
    expect(thread).to_have_attribute("aria-controls", "lf-margin-preview")
    expect(thread).to_have_attribute("aria-expanded", "true")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    # The pointer's press displaced the page, and Escape hands the page back; the card's
    # ownership is read off the control's aria state above, not off where focus lands.
    assert page.evaluate("() => document.activeElement === document.body")

    resized(page, 1440, 900)
    expect(thread).to_have_attribute("aria-controls", "lf-margin-preview")
    expect(thread).to_have_attribute("aria-expanded", "false")
    expect(options).to_be_visible()
    expect(more).to_be_hidden()
    expect(thread).to_have_attribute("data-stable-proof", "same-thread-button")
    thread.click()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(thread).to_have_attribute("aria-expanded", "true")
    page.mouse.move(0, 0)
    # A click leaves the caret in the reply, Escape stands the user on the thread,
    # and from there the card closes as a key's does: one press.
    expect(page.locator(".lf-margin-preview leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    leave_card(page)
    expect(thread).to_have_attribute("aria-expanded", "false")

    margin_opening_threads.add_peers(page)
    expect(options).to_be_hidden()
    comment_note(page, "#how-cap").press("Enter")
    expect(options).to_be_visible()
    assert margin_opening_threads.open_thread(page, second["id"], "travel") is True
    expect(options).to_be_visible()
    expect(thread).to_have_attribute("aria-expanded", "true")
    page.locator(".lf-margin-preview-close").click()
    expect(options).to_be_hidden()


HIDDEN_TAB_PAGE = leaf_page(
    "a thread in a closed tab",
    """
  <lf-tabs id="views">
    <lf-tab id="view-open" label="Open"><p>The tab the page opens on.</p></lf-tab>
    <lf-tab id="view-closed" label="Closed">
      <p id="closed-words">Words in the tab the page does not open on.</p>
    </lf-tab>
  </lf-tabs>""",
)


@pytest.mark.parametrize(
    "route", ["stay", "travel"], ids=["where-the-user-stands", "travelling"]
)
def test_opening_a_thread_reveals_its_closed_tab(browser, serve, route):
    """Opening a thread reveals its passage whether or not the page travels to it: its
    card stands beside the passage's margin row, which a closed tab hides. Opened where
    the user is located (`travel: false`), the card never placed and the opening never
    answered."""
    page = open_page(
        browser, serve(HIDDEN_TAB_PAGE, events=[_comment_on("closed-words")])
    )
    resized(page, 1440, 900)
    expect(page.locator("#view-closed")).to_be_hidden()
    assert margin_opening_threads.open_thread(page, "closed-words", route) is True
    expect(page.locator("#closed-words")).to_be_visible()
    expect(page.locator(".lf-margin-preview")).to_be_visible()


SEASONS_PAGE = leaf_page(
    "a thread in each of two tabs",
    """
  <lf-tabs id="seasons">
    <lf-tab id="summer" label="Summer">
      <p id="summer-words">Summer sailings leave from the north steps.</p>
    </lf-tab>
    <lf-tab id="winter" label="Winter">
      <h3 id="winter-head">The winter timetable</h3>
      <p id="winter-words">Winter sailings leave when the captain says so.</p>
      <lf-group id="boat" label="Which boat?"><h3>Which boat?</h3><lf-options id="boats">
        <lf-option id="ferry" label="Ferry">The ferry</lf-option>
        <lf-option id="launch" label="Launch">The launch</lf-option>
      </lf-options></lf-group>
    </lf-tab>
  </lf-tabs>""",
)

# Each thread the floating panel's view draws, as it comes to draw it.
WATCH_PANEL_THREADS = """() => {
  window.panelThreads = [];
  new MutationObserver(() => {
    const drawn = document.querySelector('.lf-fp-view[data-lf-route="thread"]');
    if (drawn) panelThreads.push(drawn.dataset.lfThread);
  }).observe(document, {subtree: true, childList: true, attributes: true});
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_going_on_from_a_card_into_another_tab_leaves_its_thread_behind(
    request, serve, engine, subtests
):
    """Going from an open thread to a place in another tab hides the passage of the
    thread the user leaves, whose card stands until they land: on a thread, whose card
    takes its place, or on a place with none. The floating panel, which takes a thread
    whose passage the page hides, never draws it on the way, and the user lands where
    they were going rather than back in the thread they left."""
    answer = {"kind": "reply", "author": "agent", "agent": "Claude", "revision": 1}
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            SEASONS_PAGE,
            events=[
                {**_comment_on("summer-words"), "id": "summer01"},
                {**answer, "parent": "summer01", "text": "Not [winter](#winter-head)."},
                {**_comment_on("winter-words"), "id": "winter01"},
                {
                    **answer,
                    "parent": "winter01",
                    "text": "Which captain?",
                    "question": True,
                },
            ],
        ),
    )
    page.evaluate(WATCH_PANEL_THREADS)
    card = page.locator(".lf-margin-preview")
    # Each thread's card with the user in it, whether on the thread or a message of it.
    summer, winter = (
        card.locator(f'.lf-page-thread[data-lf-thread="{name}"]:focus-within')
        for name in ("summer01", "winter01")
    )
    heading, question = page.locator("#winter-head:focus"), page.locator("#boat:focus")

    def press(*keys):
        for key in keys:
            page.keyboard.press(key)

    def follow_the_heading():
        summer.get_by_role("link", name="winter").focus()
        press("Enter")

    def pick_from_threads():
        press("g", "Shift+t")
        page.locator('.lf-fp-thread[data-lf-key="winter01"]').press("Enter")
        # The row opens the thread with the caret in its reply box.
        expect(text_field(winter)).to_be_focused()
        press("Escape")

    def type_a_reply():
        press("c")
        expect(text_field(summer)).to_be_focused()
        page.keyboard.type("On the hour")
        press("Escape", "t")

    def step_back():
        press("t")
        expect(winter).to_be_visible()
        page.go_back()

    # Each way there, where it lands, and the threads `Shift+t` walks back over.
    ways = {
        "t": (lambda: press("t"), winter, [summer]),
        "Shift+t": (lambda: press("Shift+t"), winter, [summer]),
        "q": (lambda: press("q"), winter, [summer]),
        "the Next press": (lambda: field_press(page).click(), winter, [summer]),
        "a link to the thread": (
            lambda: page.evaluate("location.hash = '#thread=winter01'"),
            winter,
            [summer],
        ),
        "a link to a heading": (follow_the_heading, heading, [summer]),
        "Shift+q to a question": (lambda: press("Shift+q"), question, [winter, summer]),
        "Shift+q to a question, from the page": (
            lambda: press("g", "p", "Shift+q"),
            question,
            [winter, summer],
        ),
        "a row of Threads": (pick_from_threads, winter, [summer]),
        "t, with a reply typed": (type_a_reply, winter, [summer]),
    }
    # WebKit puts focus on the tab's panel after the return, which closes the card.
    if engine != "webkit_browser":
        ways = {"Back from there": (step_back, summer, []), **ways}
    press("t")
    for way, (go, landing, back) in ways.items():
        with subtests.test(way=way):
            expect(summer).to_be_visible()
            go()
            expect(landing).to_be_in_viewport()
            assert page.evaluate("panelThreads") == []
            for thread in back:
                press("Shift+t")
                expect(thread).to_be_visible()
    expect(text_field(summer)).to_have_js_property("value", "On the hour")
    # The words left the screen for the thread `t` went on to, in a task after the key's.
    gone = {"code": "words-left-screen", "words": "On the hour"}
    assert all(is_problem(problem, gone) for problem in take_browser_errors(page))


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_search_into_another_tab_leaves_the_open_thread_behind(
    request, serve, engine
):
    """Page search steps from an open thread to a match in its own tab, whose card
    stands on, and then to one in another tab, which hides the thread's passage: the
    match shows and the card goes. The floating panel draws the thread at neither, and
    `t` goes on to the next one."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            SEASONS_PAGE,
            events=[
                {**_comment_on("summer-words"), "id": "summer01"},
                {**_comment_on("winter-words"), "id": "winter01"},
            ],
        ),
    )
    page.evaluate(WATCH_PANEL_THREADS)
    summer, winter = (
        page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{name}"]')
        for name in ("summer01", "winter01")
    )
    status = page.locator(".lf-page-search-status")
    page.keyboard.press("t")
    expect(summer).to_be_visible()
    page.keyboard.press("/")
    page.keyboard.type("sailings")
    expect(status).to_have_text("1 of 2")
    rendered(page)
    expect(summer).to_be_visible()
    page.keyboard.press("Tab")
    expect(status).to_have_text("2 of 2")
    expect(page.locator("#winter-words")).to_be_in_viewport()
    expect(summer).to_be_hidden()
    rendered(page)
    assert page.evaluate("panelThreads") == []
    page.keyboard.press("Enter")
    page.keyboard.press("t")
    expect(winter).to_be_visible()
    assert page.evaluate("panelThreads") == []


def test_a_search_into_another_tab_keeps_an_unsent_reply_at_hand(browser, serve):
    """A card holding a reply the user hasn't sent goes as a search shows another tab,
    and the floating panel takes its thread, with the words in its box once the search
    has given the box back."""
    page = open_page(browser, serve(SEASONS_PAGE, events=[_comment_on("summer-words")]))
    page.keyboard.press("t")
    page.keyboard.press("c")
    page.keyboard.type("On the hour")
    page.keyboard.press("Escape")
    page.keyboard.press("/")
    page.keyboard.type("captain")
    expect(page.locator("#winter-words")).to_be_in_viewport()
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    page.keyboard.press("Escape")
    expect(text_field(page.locator(PANEL), re.compile("^Reply"))).to_have_js_property(
        "value", "On the hour"
    )
    # The search's field stands over the panel's box until Escape.
    gone = {"code": "words-left-screen", "words": "On the hour"}
    assert all(is_problem(problem, gone) for problem in take_browser_errors(page))


LONG_STRIP_PAGE = leaf_page(
    "a thread in the closed tab of a long strip",
    """
  <lf-tabs id="views">
    <lf-tab id="view-open" label="The open tab"><p id="open-words">Words.</p></lf-tab>"""
    + "".join(
        f'<lf-tab id="view-{n}" label="Another long tab name {n}"><p>Tab {n}.</p></lf-tab>'
        for n in range(8)
    )
    + """
    <lf-tab id="view-last" label="The last tab"><p id="last-words">Words.</p></lf-tab>
  </lf-tabs>
  <p id="hidden-words" hidden>Words the page hides.</p>
  <p id="unseen-words" style="visibility: hidden">Words the page leaves unseen.</p>""",
)


def test_a_thread_whose_passage_stays_hidden_opens_in_the_panel(browser, serve):
    """Where the passage stays hidden, its card has no row to stand beside, so the
    floating panel shows the thread. A thread opened with `scroll: false` reveals no
    closed tab, and a passage the page hides, with `hidden` or `visibility: hidden`,
    can't be revealed at all."""
    page = open_page(
        browser,
        serve(
            LONG_STRIP_PAGE,
            events=[
                _comment_on("last-words"),
                _comment_on("hidden-words"),
                _comment_on("unseen-words"),
            ],
        ),
    )
    resized(page, 390, 844)
    assert (
        margin_opening_threads.open_thread(page, "last-words", "stay unscrolled")
        is True
    )
    expect(page.locator(PANEL)).to_have_attribute("data-lf-open", re.compile(".+"))
    expect(page.locator("#view-last")).to_be_hidden()
    for section in ("hidden-words", "unseen-words"):
        assert margin_opening_threads.open_thread(page, section, "stay") is True, (
            section
        )


def test_a_thread_in_view_opens_and_leaves_the_side_list(browser, serve):
    """A thread whose passage is in view opens without moving the list of tabs the user
    scrolled beside it."""
    page = open_page(
        browser,
        serve(
            LONG_STRIP_PAGE.replace('id="views"', 'id="views" list="side"'),
            events=[_comment_on("open-words")],
        ),
    )
    resized(page, 1000, 240)
    tabs = page.locator("#views").get_by_role("tab")
    tabs.last.scroll_into_view_if_needed()
    expect(tabs.first).not_to_be_in_viewport()
    stood = tabs.last.bounding_box()
    assert margin_opening_threads.open_thread(page, "open-words", "stay") is True
    expect(page.locator(".lf-page-thread").first).to_be_visible()
    assert tabs.last.bounding_box() == stood


def test_a_thread_on_a_phone_goes_to_the_panel_and_back(browser, serve):
    """On a phone a thread opens as a card by its words, as on a wide window. Open in
    panel moves it to the floating panel and Show on page brings it back, and neither
    scrolls the page."""
    page = open_page(
        browser, serve(LONG_STRIP_PAGE, events=[_comment_on("open-words")])
    )
    resized(page, 390, 844)
    marker = page.locator('[data-lf-margin-for="open-words"] .lf-margin-marker')
    marker.click()
    card = page.locator(".lf-margin-preview .lf-page-thread")
    view = page.locator(PANEL_THREAD)
    expect(card).to_be_visible()
    expect(view).to_have_count(0)
    scroll_settled(page)
    stood = page.evaluate("scrollY")
    page.get_by_role("button", name="Open in panel", exact=True).click()
    expect(view).to_be_visible()
    expect(card).to_be_hidden()
    page.get_by_role("button", name="Show on page", exact=True).click()
    expect(card).to_be_visible()
    expect(view).to_have_count(0)
    assert page.evaluate("scrollY") == stood


FRAMED_PAGE = leaf_page(
    "a commented frame",
    """
<p id="lead">Before the frame. <button id="before">Before</button></p>
<figure id="phone"><figcaption>Proposed</figcaption>
  <iframe title="The phone" srcdoc="<button>Basket</button>"></iframe></figure>""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_press_inside_a_commented_frame_opens_no_card(request, serve, engine):
    """A user working the page inside a frame meets none of the comments on it: their
    press goes to the framed page alone. Tab into the same frame shows the thread, as it
    does at anything else the page has comments on."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(FRAMED_PAGE, events=[_comment_on("phone")]),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    frame = page.locator("#phone iframe")
    page.frame_locator("#phone iframe").get_by_role("button").click()
    expect(frame).to_be_focused()
    rendered(page)
    assert card.is_hidden()

    page.locator("#before").click()
    page.keyboard.press("Tab")
    expect(frame).to_be_focused()
    expect(card).to_be_visible()


MOVED_PASSAGE_PAGE = leaf_page(
    "a passage a revision moves into a closed tab",
    """
  <lf-tabs id="views">
    <lf-tab id="view-open" label="Open"><p id="moved-words">Words a revision moves.</p></lf-tab>
    <lf-tab id="view-closed" label="Closed"><p id="other-words">Other words.</p></lf-tab>
  </lf-tabs>""",
)


@pytest.mark.parametrize("installation", ["in-place", "fresh"])
@pytest.mark.parametrize("passage", ["drawn", "in-a-closed-tab"])
def test_a_card_open_across_a_revision_opens_where_its_passage_stands(
    browser, serve, installation, passage
):
    """A revision keeps an open card's thread in front of the reader as any opening
    does: the card beside its passage where the revision still draws it, else the
    floating panel, leaving closed the tab the revision moved the passage into. A user
    who stood in the card stands in the thread wherever it opens. Otherwise an
    in-place revision would leave the card open and unseen, waiting for a passage
    nothing would draw, and a fresh document would reopen the card only for the margin
    to close it."""
    page = open_page(
        browser,
        live_url(serve(MOVED_PASSAGE_PAGE, events=[_comment_on("moved-words")])),
    )
    resized(page, 1440, 900)
    assert margin_opening_threads.open_thread(page, "moved-words", "stay") is True
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    page.locator(".lf-margin-preview-close").focus()
    moved = '<p id="moved-words">Words a revision moves.</p>'
    revised = (
        MOVED_PASSAGE_PAGE.replace(moved, "").replace(
            '<p id="other-words">Other words.</p>', f"<p>Other words.</p>{moved}"
        )
        if passage == "in-a-closed-tab"
        else MOVED_PASSAGE_PAGE.replace("Other words.", "Revised words.")
    )
    if installation == "fresh":
        revised = executable_revision(revised, "fresh")
    first_document = page.evaluate("performance.timeOrigin")
    stamp_page(serve.page_dir, revised, "Revise it")
    wait_for_revision(page, 2)
    assert (page.evaluate("performance.timeOrigin") != first_document) == (
        installation == "fresh"
    )
    if passage == "drawn":
        expect(card).to_be_visible()
        expect(page.locator(".lf-margin-preview-close")).to_be_focused()
        expect(page.locator(PANEL_THREAD)).to_have_count(0)
    else:
        expect(
            page.locator(PANEL).get_by_role("button", name="Close", exact=True)
        ).to_be_focused()
        expect(page.locator("#view-closed")).to_be_hidden()
        expect(card).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_revision_hiding_an_open_cards_passage_keeps_the_user_on_the_message_control_they_were_on(
    request, serve, engine
):
    """A user on a control inside one of a card's messages, as a walk or a Tab leaves
    them, goes on standing on the same control when a revision hides the card's passage
    and the thread moves to the floating panel, so the next key acts where they were
    rather than on the thread as a whole (features/thread-routes.js, passive moves)."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(MOVED_PASSAGE_PAGE, events=[_comment_on("moved-words")])),
    )
    resized(page, 1440, 900)
    assert margin_opening_threads.open_thread(page, "moved-words", "stay") is True
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    link = card.locator(".lf-msg .lf-msg-link").first
    link.focus()
    expect(link).to_be_focused()
    moved = '<p id="moved-words">Words a revision moves.</p>'
    stamp_page(
        serve.page_dir,
        MOVED_PASSAGE_PAGE.replace(moved, "").replace(
            '<p id="other-words">Other words.</p>', f"<p>Other words.</p>{moved}"
        ),
        "Revise it",
    )
    wait_for_revision(page, 2)
    expect(card).to_be_hidden()
    expect(page.locator(f"{PANEL_THREAD} .lf-msg .lf-msg-link").first).to_be_focused()


REWORDED_PAGE = leaf_page(
    "words a revision rewords",
    """
  <section id="plan">
    <h2>Plan</h2>
    <p>Manual review first. Then a staged rollout.</p>
  </section>
""",
)


@pytest.mark.parametrize("reader", ["beside", "in-card"])
def test_a_card_quotes_the_words_a_revision_rewrote_under_its_head_line(
    browser, serve, reader
):
    """A card's bracket marks the words its thread is about, so the card quotes none,
    until a revision rewrites them and leaves the thread on their section. The bracket
    then marks the whole section, so the card quotes the words, marked as changed,
    between its head line and its opening message, as the floating panel's view
    does. A user reading in the card stays on the thread in it as it moves."""
    comment = _comment_on("plan", quote="Manual review first.")
    page = open_page(browser, live_url(serve(REWORDED_PAGE, events=[comment])))
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    thread = card.locator(".lf-page-thread")
    if reader == "in-card":
        page.keyboard.press("t")
        expect(thread).to_be_focused()
    else:
        assert margin_opening_threads.open_thread(page, "plan", "stay") is True
    head = card.locator(".lf-thread-quote-head")
    expect(card.locator(".lf-msg").first).to_be_visible()
    expect(head).to_be_hidden()

    stamp_page(
        serve.page_dir,
        REWORDED_PAGE.replace("Manual review first.", "Automatic review first."),
        "Reword the plan",
    )
    wait_for_revision(page, 2)
    # The card keeps to its thread as the revision moves it to its section's row
    # (margin-projection.js, `followCard`).
    expect(card).to_be_visible()
    if reader == "in-card":
        # The card keeps the user on its thread as it moves with it, with the card's
        # ring on them.
        expect(thread).to_be_focused()
        ring = current_location_ring(page)
        assert ring and "lf-margin-preview-card" in ring["who"], ring
    # The bracket says where the words stood, so the label names no place.
    expect(head.locator(".lf-quote-label")).to_have_text("Changed")
    expect(head.locator(".lf-thread-quote")).to_have_text("Manual review first.")
    rendered(page)
    actions = card.locator(".lf-margin-thread-controls").bounding_box()
    quote = head.bounding_box()
    opening = card.locator(".lf-msg").first.locator(".lf-msg-head").bounding_box()
    assert actions and quote and opening
    assert actions["y"] + actions["height"] <= quote["y"]
    assert quote["y"] + quote["height"] <= opening["y"]


@pytest.mark.parametrize("posture", ["replying", "resolved-reply", "reading"])
def test_a_card_in_use_survives_a_bound_file_edit_detaching_its_anchor(
    browser, serve, posture
):
    """When a live edit to a bound Markdown document rewrites the quoted words a margin
    card stands on, Leaf hands the thread to the floating panel with focus and any reply
    in progress intact — including a reply whose thread was resolved first. Re-anchoring
    an open thread onto the replacement words leaves the user writing in the panel, and
    Show on page takes them to a card on Preview."""
    url = live_url(
        serve(
            leaf_page(
                "Live draft review",
                '<h1>Review</h1><lf-text-document id="essay" source="draft" '
                'preview="markdown" label="essay.md"></lf-text-document>',
            )
        )
    )
    original = (
        "Opening sentence.\n\n"
        "Keeping conversations shorter lowers cached token reads.\n\n"
        "Closing sentence lets reads climb.\n"
    )
    page_data_model.cmd_data_set(serve.page_dir, "draft", original)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    doc = page.locator("#essay")
    preview_tab = doc.get_by_role("tab", name="Preview", exact=True)
    expect(preview_tab).to_have_attribute("aria-selected", "true")

    # Select a sentence inside the Markdown preview and create a comment (recording a
    # preview datum anchor with prefix and suffix).
    paragraph = doc.locator(
        ".lf-text-document-preview p", has_text="Keeping conversations"
    )
    paragraph.click(click_count=3)
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Tighten this sentence.",
    )
    with sending(page, "the comment on the markdown preview"):
        page.keyboard.press("ControlOrMeta+Enter")

    comment = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ][-1]
    assert comment["anchor"]["datum"] == "preview"
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    reply_box = text_field(card, name="Reply", exact=True)
    press_visible(page, reply_box)
    expect(card.locator("leaf-text")).to_be_focused()
    if posture == "reading":
        page.keyboard.press("Escape")
        expect(card.locator(".lf-page-thread")).to_be_focused()
    else:
        page.keyboard.type("and then think of options for ")
        expect(card.locator("leaf-text")).to_have_js_property(
            "value", "and then think of options for "
        )
        if posture == "resolved-reply":
            append_event(
                serve.page_dir,
                {
                    "kind": "resolve",
                    "author": "agent",
                    "agent": "Codex",
                    "thread": comment["id"],
                },
            )
            told(page)
            expect(card).to_be_visible()
            expect(card.locator("leaf-text")).to_be_focused()

    # An external edit replaces the quoted sentence in the bound file, detaching the
    # thread from the margin while the user is in the card.
    updated = original.replace(
        "Keeping conversations shorter lowers cached token reads.",
        "Labs made large investments to train models at longer context windows.",
    )
    page_data_model.cmd_data_set(serve.page_dir, "draft", updated)
    told(page)

    panel_thread = page.locator(PANEL_THREAD)
    expect(panel_thread).to_be_visible()
    expect(preview_tab).to_have_attribute("aria-selected", "true")
    if posture == "reading":
        expect(panel_thread).to_be_focused()
        return

    panel_reply = panel_field(page)
    expect(panel_reply).to_be_focused()
    expect(panel_reply).to_have_js_property("value", "and then think of options for ")
    page.keyboard.type("the next sentence")
    expect(panel_reply).to_have_js_property(
        "value", "and then think of options for the next sentence"
    )
    if posture == "resolved-reply":
        return

    # Moving the thread onto the replacement sentence returns it to Preview, never Source.
    moved = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            str(serve.page_dir),
            comment["id"],
            "--element",
            "essay",
            "--quote",
            "Labs made large investments to train models at longer context windows.",
            "--text",
            "Updated the sentence.",
        ],
    )
    assert moved.exit_code == 0, moved.output
    told(page)
    show = page.locator(PANEL).get_by_role("button", name="Show on page", exact=True)
    expect(show).to_be_visible()
    expect(panel_reply).to_be_focused()
    show.click()
    expect(preview_tab).to_have_attribute("aria-selected", "true")
    expect(card).to_be_visible()
    expect(card.locator("leaf-text")).to_be_focused()
    expect(card.locator("leaf-text")).to_have_js_property(
        "value", "and then think of options for the next sentence"
    )


def test_one_information_margin_entry_does_not_raise_a_preview(browser, serve):
    """A single non-thread reading travels directly; cards are reserved for threads."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
    )
    resized(page, 1600, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds="question"]').first
    expect(marker).not_to_have_attribute("aria-controls", re.compile(".+"))
    expect(marker).not_to_have_attribute("aria-expanded", re.compile(".+"))
    marker.hover()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_hidden()
    marker.click()
    expect(preview).to_be_hidden()


def test_design_mode_retires_and_suppresses_the_top_layer_margin_preview(
    browser, serve
):
    """Ordinary design paint never promises to rise above the browser's top layer."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()

    preview.get_by_role("button", name="Close thread card").focus()
    page.keyboard.press("l")
    expect_design_mode(page)
    expect(preview).to_be_hidden()
    page.mouse.move(4, 200)
    focus.release_focus(page)
    marker.hover()
    expect(preview).to_be_hidden()
    focus.release_focus(page)
    marker.focus()
    expect(preview).to_be_hidden()
    page.keyboard.press("Enter")
    expect(preview).to_be_hidden()
    expect_design_mode(page)


def test_a_thread_can_be_answered_in_the_margin_without_opening_threads(browser, serve):
    """The anchored thread is a complete thread in its margin card: a click on its
    marker opens the card with the caret in its reply box, so typing answers at once,
    Escape stands the user on the thread, where `c` writes in the reply again, and Send
    answers the thread with Threads left shut. With Threads open in the panel, Enter on
    the marker opens the card on the thread, beside the passage: a key's opening stands
    the user where keys act (records/thread/focus.js, `openingPart`), and the panel shows a
    passage's thread only where the page draws it nowhere.

    Where the card stands belongs to the placement tests beside this one; what a send
    leaves in the card belongs to `test_card_reply.py`."""
    page = open_page(browser, serve(QUESTION_PAGE, events=[PARAGRAPH_ON_QUESTION]))
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]')
    preview = page.locator(".lf-margin-preview")
    thread = page.locator(".lf-margin-thread")
    reply = thread.locator("leaf-text")

    marker.click()
    expect(reply).to_be_focused()
    expect(thread.locator(".lf-msg-body")).to_have_text(PARAGRAPH_ON_QUESTION["text"])
    expect(preview.get_by_role("button", name=re.compile(r"Threads?"))).to_have_count(0)
    page.keyboard.press("Escape")
    expect(thread.locator(".lf-page-thread")).to_be_focused()
    expect(preview).to_be_visible()
    page.keyboard.press("c")
    expect(reply).to_be_focused()
    write(reply, "Yes. One visit can cover both jobs.")
    with sending(page, "the reply"):
        thread.get_by_role("button", name="Send").click()

    expect(thread.locator(".lf-page-thread")).to_contain_text(
        "Yes. One visit can cover both jobs."
    )
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile(""))
    expect(preview).to_be_visible()
    root_id = thread.locator(".lf-page-thread").get_attribute("data-lf-thread")
    replies = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("kind") == "reply" and event.get("parent") == root_id
    ]
    assert [event["text"] for event in replies] == [
        "Yes. One visit can cover both jobs."
    ]

    page.locator(".lf-margin-preview-close").click()
    expect(preview).to_be_hidden()
    open_threads(page)
    marker.focus()
    page.keyboard.press("Enter")
    expect(preview).to_be_visible()
    expect(
        preview.locator(f'.lf-page-thread[data-lf-thread="{root_id}"]')
    ).to_be_focused()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_a_finger_opens_a_card_on_its_thread(browser, serve):
    """A finger reads what it opened first, so its tap stands it on the thread, whose box
    raises no keyboard, on a window with room for a card as in the panel's view
    (records/thread/focus.js, `openingPart`)."""
    context = browser.new_context(
        viewport={"width": 1400, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[PARAGRAPH_ON_QUESTION]),
        context=context,
    )
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').tap()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(page.locator(".lf-margin-thread .lf-page-thread")).to_be_focused()


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_card_opens_on_its_first_unread_reply(browser, serve, direction):
    """A card opens where the replies the user hasn't read begin, so a long one is read
    from its head down and reads like the short one after it. Opened at its latest
    reply instead, the card showed that reply whole, which read it, beneath the end of a
    long one whose start stayed above the card and so stayed unread. In either writing
    direction each unread reply's dot stands whole before its name."""
    long_reply, short_reply = (
        LONG_THREAD[1],
        {
            **LONG_THREAD[1],
            "text": "Landed: the first two now close to the page.",
            "id": "d" * 32,
            "ts": "2026-09-18T19:34:26-07:00",
        },
    )
    page = open_page(
        browser,
        serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, long_reply, short_reply]),
    )
    resized(page, 1440, 700)
    page.evaluate("direction => document.documentElement.dir = direction", direction)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    first = transcript.locator(".lf-msg").nth(1)
    expect(first).to_be_visible()
    room = transcript.evaluate("list => list.scrollHeight - list.clientHeight")
    assert room > 300, f"the transcript scrolls {room}px, too little to need a landing"
    assert (
        abs(
            first.bounding_box()["y"]
            - transcript.evaluate(
                "list => list.getBoundingClientRect().top + list.clientTop"
                " + parseFloat(getComputedStyle(list).paddingTop)"
                " + parseFloat(getComputedStyle(list).getPropertyValue('--lf-top'))"
            )
        )
        <= 1
    )
    # Each unread reply says New in its head, which a screen reader reads with it.
    expect(transcript.locator(".lf-msg-new")).to_have_count(2)
    expect(first.locator(".lf-msg-head")).to_contain_text("New")
    # Its dot hangs in the gutter before the name, centred between the card's edge and
    # the name, so it touches neither, and nothing clips its edge nearer the card's:
    # a press there lands on it.
    gaps = """msg => {
      const new_ = msg.querySelector('.lf-msg-new');
      const dot = new_.getBoundingClientRect();
      const card = msg.closest('.lf-margin-preview-card');
      const box = card.getBoundingClientRect();
      const name = msg.querySelector('.lf-msg-head > b').getBoundingClientRect();
      const rtl = getComputedStyle(msg).direction === 'rtl';
      const outer = rtl ? dot.right - 1 : dot.left + 1;
      const whole = document
        .elementsFromPoint(outer, dot.top + dot.height / 2)
        .includes(new_);
      return rtl
        ? [box.right - card.clientLeft - dot.right, dot.left - name.right, whole]
        : [dot.left - box.left - card.clientLeft, name.left - dot.right, whole];
    }"""
    edge_gap, name_gap, whole = first.evaluate(gaps)
    assert edge_gap > 0 and abs(edge_gap - name_gap) <= 1, (edge_gap, name_gap)
    assert whole

    transcript.hover()
    for _ in range(40):
        if transcript.evaluate(
            "list => list.scrollTop + list.clientHeight >= list.scrollHeight - 1"
        ):
            break
        page.mouse.wheel(0, 120)
        page.wait_for_timeout(20)
    expect(transcript.locator(".lf-msg-new")).to_have_count(0)
    marked = {
        item["message"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "read"
        for item in event["messages"]
    }
    assert marked == {long_reply["id"], short_reply["id"]}


def test_a_link_to_a_message_a_summary_folds_shows_it_in_its_card(browser, serve):
    """A link naming a message a summary folds opens the thread's card on that message,
    in view in the card's transcript. Focus on the message rings the whole card, and
    the landing measured that ring's box, which showed, so it left the message where
    the card's opening had scrolled the transcript, at the long answer below it."""
    question = {
        "kind": "reply",
        "author": "agent",
        "agent": "Claude",
        "parent": LONG_THREAD_ROOT["id"],
        "responds": LONG_THREAD_ROOT["id"],
        "revision": 1,
        "text": "Which layer first, the menu or the dialog?",
        "id": "b" * 32,
    }
    answer = {**LONG_THREAD[1], "parent": question["id"], "id": "c" * 32}
    summary = {
        "kind": "summary",
        "author": "agent",
        "agent": "Claude",
        "session": "s",
        "thread": LONG_THREAD_ROOT["id"],
        "from": question["id"],
        "through": answer["id"],
        "text": "Both layers close to the page.",
    }
    url = serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, question, answer, summary])
    context = browser.new_context(
        viewport={"width": 1440, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, f"{url}&thread={question['id']}", context=context)
    message = page.locator(
        f'.lf-margin-preview .lf-msg[data-lf-event="{question["id"]}"]'
    )
    expect(message).to_be_focused()
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    shown = message.evaluate(
        """msg => {
          const list = msg.closest('.lf-thread-transcript').getBoundingClientRect();
          const at = msg.getBoundingClientRect();
          return { list: [list.top, list.bottom], message: [at.top, at.bottom] };
        }"""
    )
    assert shown["list"][0] - 1 <= shown["message"][0], shown
    assert shown["message"][1] <= shown["list"][1] + 1, shown


@pytest.mark.parametrize(
    ("width", "threads_open"), [(390, False), (760, True), (1440, False)]
)
def test_a_new_anchored_comment_keeps_the_users_thread_view(
    browser, serve, width, threads_open
):
    """A send continues beside the passage, keeping the page put, whether or not the
    panel's Threads view stood open."""
    page = open_page(browser, serve(QUESTION_PAGE))
    resized(page, width, 900)
    if threads_open:
        open_threads(page)
    page.locator("#mounts-p").click(click_count=3)
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Check the January failure mode.",
    )
    passage_before = page.locator("#mounts-p").bounding_box()
    with sending(page, "the anchored comment"):
        page.keyboard.press("ControlOrMeta+Enter")

    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["text"]) == (
        "comment",
        "Check the January failure mode.",
    )
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    thread = preview.locator(
        f'.lf-margin-thread .lf-page-thread[data-lf-thread="{sent["id"]}"]'
    )
    expect(thread.locator(".lf-msg-body")).to_have_text(sent["text"])
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    preview_box = preview.bounding_box()
    assert preview_box["x"] >= 0, preview_box
    assert preview_box["x"] + preview_box["width"] <= width, preview_box
    # The send leaves the user on its card.
    expect(thread).to_be_focused()
    press_visible(page, text_field(thread, name="Reply", exact=True))
    expect(thread.locator("leaf-text")).to_be_focused()
    page.keyboard.type("the next thought")
    expect(thread.locator("leaf-text")).to_have_js_property("value", "the next thought")
    passage_after = page.locator("#mounts-p").bounding_box()
    for coordinate in ("x", "y", "width", "height"):
        assert passage_after[coordinate] == pytest.approx(
            passage_before[coordinate], abs=1
        )
    # Reply opened the editor; Escape leaves the box for its thread and then takes
    # the card down beside the passage it is about. Neither step focuses the margin
    # entry the card hangs from, which the user never stood on and which says its
    # transient label as they arrive.
    page.keyboard.press("Escape")  # out of the reply box the user opened
    expect(thread).to_be_focused()
    leave_card(page)


def test_arriving_on_a_commented_element_shows_its_thread_beside_it(browser, serve):
    """A thread belongs to the element it is about, so both stand together.

    Arriving at the element by keyboard puts its card up without taking the user off
    the element; the element keeps its ring and the card stands clear of it. A press
    on the element leaves the card, since the user is still there, while a press
    anywhere else on the page, or letting go, takes it down.
    """
    page = open_page(browser, serve(QUESTION_PAGE))
    resized(page, 1201, 900)
    sent = seeded_thread(page, serve.page_dir, "#mounts-p")
    preview = page.locator(".lf-margin-preview")
    card = preview.locator(f'.lf-page-thread[data-lf-thread="{sent["id"]}"]')
    passage = page.locator("#mounts-p")

    # Keyboard modality, then the user lands on the element as a go-to hint puts them.
    page.keyboard.press("Tab")
    passage.evaluate("node => { node.tabIndex = -1; node.focus(); }")
    assert passage.evaluate("node => node.matches(':focus-visible')")
    expect(card).to_be_visible()
    expect(passage).to_be_focused()
    boxes = page.evaluate(
        """() => ({
          card: document.querySelector('.lf-margin-preview').getBoundingClientRect(),
          passage: document.querySelector('#mounts-p').getBoundingClientRect(),
        })"""
    )
    card_box, passage_box = boxes["card"], boxes["passage"]
    assert (
        card_box["left"] >= passage_box["right"]
        or card_box["top"] >= passage_box["bottom"]
        or card_box["bottom"] <= passage_box["top"]
    ), boxes

    # Letting go of the element takes its card.
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    assert page.evaluate("() => document.activeElement === document.body")

    # A pointer on the passage the card is about keeps the current location there too, holding
    # nothing, and Escape takes the card from there.
    passage.evaluate("node => node.removeAttribute('tabindex')")
    marker = page.locator('[data-lf-margin-for="mounts-p"] .lf-margin-marker')
    marker.click()
    expect(preview.locator("leaf-text")).to_be_focused()
    passage.click()
    expect(preview).to_be_visible()
    assert page.evaluate("() => document.activeElement === document.body")
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()

    # A press elsewhere on the page moves the current location elsewhere.
    marker.click()
    expect(preview.locator("leaf-text")).to_be_focused()
    page.locator("h1").click()
    expect(preview).to_be_hidden()


def test_a_card_is_one_press_to_leave_however_it_came_to_its_thread(
    browser, serve, subtests
):
    """The card a press put up adds no level whatever thread it shows, so its way out is
    one press, beside the target it is anchored to: neither a note, a marker nor the
    control `c` was pressed from is a place the user was located, and the margin entry
    the card hangs from is one they never stood on.

    `t` walks the card on to the next thread, and a second note or marker from outside
    replaces what it shows rather than stacking a level. `c` opens the box on whatever
    the user is located in without moving them off it, and the send leaves them on the
    card it puts up, whether or not the panel's Threads view stood open. The sends come
    last, since they write to the page's log, and the Threads view stands open for the
    last of them."""
    page = open_page(browser, serve(QUESTION_PAGE))
    resized(page, 1440, 900)
    seeded_thread(page, serve.page_dir, "#mounts-p")
    seeded_thread(page, serve.page_dir, "#heater-p")
    preview = page.locator(".lf-margin-preview")
    card = preview.locator(".lf-page-thread")

    def press_note_on_the_first_thread():
        put_card_away(page)
        comment_note(page, "#mounts-p").focus()
        page.keyboard.press("Enter")
        expect(card).to_be_focused()
        return card.get_attribute("data-lf-thread")

    def send_from_a_control(option, words):
        """Comment from an option. The comment is the option's whole ask's, where `c`
        would next enter its reply, so each send takes an ask with no thread yet."""
        put_card_away(page)
        stood = page.locator(f"#{option} .lf-pick")
        stood.focus()
        expect(stood).to_be_focused()
        page.keyboard.press("c")
        expect(page.locator(".lf-response-control")).to_be_focused()
        page.keyboard.type(words)
        with sending(page, "the comment on the chosen option"):
            page.keyboard.press("ControlOrMeta+Enter")
        sent = events_model.read_events(serve.page_dir)[-1]
        expect(
            preview.locator(f'.lf-page-thread[data-lf-thread="{sent["id"]}"]')
        ).to_be_focused()
        return sent["id"]

    with subtests.test("t walks the card on"):
        shown = press_note_on_the_first_thread()
        page.keyboard.press("t")
        expect(card).not_to_have_attribute("data-lf-thread", shown)
        expect(card).to_be_focused()
        leave_card(page)

    for second in ("note", "marker"):
        with subtests.test("a second press from outside", second=second):
            shown = press_note_on_the_first_thread()
            stood = (
                comment_note(page, "#heater-p")
                if second == "note"
                else page.locator('[data-lf-margin-for="heater-p"] .lf-margin-marker')
            )
            stood.focus()
            page.keyboard.press("Enter")
            expect(card).not_to_have_attribute("data-lf-thread", shown)
            expect(card).to_be_focused()
            leave_card(page)

    with subtests.test("a send from a control"):
        send_from_a_control("job-mounts", "Worth checking before the frost.")
        leave_card(page)

    with subtests.test("a send from a control, then t"):
        shown = send_from_a_control("br-steel", "A third thought.")
        page.keyboard.press("t")
        expect(card).not_to_have_attribute("data-lf-thread", shown)
        expect(card).to_be_focused()
        leave_card(page)

    with subtests.test("a send from a control with Threads open"):
        put_card_away(page)
        open_threads(page)
        send_from_a_control("tl-clamp", "A fourth thought.")
        leave_card(page)


def test_an_asks_card_closes_beside_its_options_and_comes_back_with_them(
    browser, serve
):
    """Escape takes an ask's thread card down beside the ask, so Tab goes on into its
    options and the card comes back with them: the user chooses with the discussion
    beside the question. The second ask has another below it on screen, which a landing
    at the top of the screen would Tab into instead."""
    page = open_page(
        browser,
        serve(
            QUESTION_PAGE,
            events=[
                COMMENT_ON_QUESTION,
                {
                    **COMMENT_ON_QUESTION,
                    "text": "Do we own a torque wrench already?",
                    "anchor": {"element": "tools"},
                },
            ],
        ),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview .lf-page-thread")
    page.keyboard.press("t")
    expect(card).to_contain_text(COMMENT_ON_QUESTION["text"])
    page.keyboard.press("t")
    expect(card).to_contain_text("torque wrench")
    # The walk brings the ask into view; the user reads the thread before leaving it.
    scroll_settled(page)
    leave_card(page)
    page.keyboard.press("Tab")
    expect(page.locator("#tl-clamp .lf-pick")).to_be_focused()
    expect(card).to_contain_text("torque wrench")


def test_escape_takes_down_the_card_tab_into_a_field_brought(browser, serve):
    """Tab into a native field selects what it holds, and those words are the field's,
    not a passage the user selected on the page. So one Escape there closes the card the
    Tab brought, with nothing to unselect first."""
    url = serve(
        leaf_page(
            "field",
            """
<h1 id="h">Empty state</h1>
<section id="tune"><p><label>Heading <input id="heading" value="24"></label></p></section>
""",
        )
    )
    answered_comment(serve.page_dir, "Let me type the number.", {"element": "tune"})
    page = open_page(browser, url)
    resized(page, 1201, 900)
    page.locator("#h").click()
    page.keyboard.press("Tab")
    expect(page.locator("#heading")).to_be_focused()
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_visible()
    leave_card(page)


FIELDS_PAGE = leaf_page(
    "fields",
    """
<h1 id="h">Empty state</h1>
<section id="tune">
  <h2>Tune it</h2>
  <p><label>Heading <input id="heading" type="number" value="24"></label></p>
  <p><label>Text <input id="text" type="number" value="15"></label></p>
  <p><label>Space <input id="space" type="number" value="80"></label></p>
</section>
<p><button id="after" type="button">After</button></p>
""",
)


def test_tabbing_between_a_blocks_fields_opens_no_thread_over_them(browser, serve):
    """A user filling in a block tabs from field to field, which arrives nowhere new, so
    the block's thread stays shut and covers none of the fields. Tabbing out of the
    block and back in opens it."""
    url = serve(FIELDS_PAGE)
    answered_comment(serve.page_dir, "Let me type the numbers.", {"element": "tune"})
    page = open_page(browser, url)
    resized(page, 1201, 900)
    expect(
        page.locator('[data-lf-margin-for="tune"] .lf-margin-marker')
    ).to_be_visible()
    card = page.locator(".lf-margin-preview .lf-page-thread")

    page.locator("#heading").click()
    page.keyboard.type("4")
    for key, field in (("Tab", "#text"), ("Tab", "#space"), ("Shift+Tab", "#text")):
        page.keyboard.press(key)
        expect(page.locator(field)).to_be_focused()
        rendered(page)
        expect(card).to_have_count(0)

    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#after")).to_be_focused()
    expect(card).to_have_count(0)
    page.keyboard.press("Shift+Tab")
    expect(page.locator("#space")).to_be_focused()
    expect(card).to_be_visible()


def test_a_card_open_on_an_option_follows_tab_to_its_questions_thread(browser, serve):
    """Tab from an option with a thread to one without moves the open card on to the
    thread about the question they share."""
    url = serve(QUESTION_PAGE)
    question = answered_comment(serve.page_dir, "Which lasts?", {"element": "tools"})
    option = answered_comment(serve.page_dir, "Is it strong?", {"element": "tl-clamp"})
    page = open_page(browser, url)
    resized(page, 1440, 900)
    margins_laid_out(page)
    card = page.locator(".lf-margin-preview .lf-page-thread")
    page.keyboard.press("Tab")
    for _ in range(40):
        if page.locator("#tl-clamp .lf-pick").evaluate("n => n.matches(':focus')"):
            break
        page.keyboard.press("Tab")
    expect(card).to_have_attribute("data-lf-thread", option)
    page.keyboard.press("Tab")
    expect(page.locator("#tl-clamp .lf-pick")).not_to_be_focused()
    expect(card).to_have_attribute("data-lf-thread", question)


def test_a_comment_raised_inside_a_card_s_target_takes_the_card_down(browser, serve):
    """A new comment box stands clear of the thread card the user moved on from.

    The card stays up while the user is located at its target, and an aimed comment inside
    that target keeps the same current location. The card is drawn above the page-level comment
    box and covers the margin beside the target, so leaving it up hid the field the
    user was typing into. The box on a new target takes the card down instead.
    """
    page = open_page(browser, serve(QUESTION_PAGE))
    resized(page, 1440, 900)
    seeded_thread(page, serve.page_dir, "#mounts-p")
    preview = page.locator(".lf-margin-preview")
    comment_note(page, "#mounts-p").focus()
    page.keyboard.press("Enter")
    expect(preview).to_be_visible()

    page.locator("#mounts-p").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(preview).to_be_hidden()
    assert page.evaluate(
        """() => {
          const box = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return Boolean(hit?.closest('.lf-anchored-comment-box'));
        }"""
    )


def test_a_card_walked_off_the_unfolded_cluster_lands_on_the_page(browser, serve):
    """A cluster unfolded on another entry stands beside the card, not under it.

    The card holds the margin's context while it is up, so a cluster the user unfolded
    stays open as `t` walks the card on to a thread on a different entry. Landing on the
    entry the card now hangs from would hand the next press a fold belonging to an entry
    somewhere else, so the card lets the user go beside its target and the cluster
    answers next, at the entry the user actually unfolded.
    """
    page = open_page(
        browser,
        serve(
            ACTION_PAGE,
            events=[
                COMMENT_ON_SUGGESTION,
                {
                    "kind": "comment",
                    "author": "agent",
                    "revision": 1,
                    "text": "The plain paragraph carries a thread of its own.",
                    "anchor": {"element": "insert"},
                },
            ],
        ),
    )
    resized(page, 1440, 900)
    unfolded = page.locator('[data-lf-margin-for="sug-refill"]')
    more = unfolded.locator(":scope > .lf-margin-more")
    options = unfolded.locator(":scope > .lf-margin-options")
    more.click()
    expect(options).to_be_visible()

    thread_margin_entry = options.locator(
        '.lf-margin-reading-option[data-lf-kinds="comment"]'
    )
    thread_margin_entry.click()
    preview = page.locator(".lf-margin-preview")
    card = preview.locator(".lf-page-thread")
    expect(preview.locator("leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(card).to_be_focused()
    shown = card.get_attribute("data-lf-thread")

    # The walk carries the card to a thread whose own margin entry is already shown,
    # so nothing unfolds to hang it from and nothing folds the cluster: the card holds
    # the margin's context, so the user's cluster is still open behind it.
    page.keyboard.press("t")
    expect(card).not_to_have_attribute("data-lf-thread", shown)
    expect(options).to_be_visible()

    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    expect(options).to_be_visible()

    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    expect(more).to_be_focused()


def test_going_to_a_side_surface_folds_the_cluster_the_user_left(browser, serve):
    """Unfolded options stay open while a layer over the page holds the user, since
    that layer hands them back to the cluster as it closes. The panel's tabbed view is
    somewhere else they went, so going to it folds the options, though the panel
    stands in the same native dialog as the chrome's layers."""
    page = open_page(browser, serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    item.locator(":scope > .lf-margin-more").click()
    expect(item).to_have_attribute("data-lf-options-open", "")
    option = item.locator(".lf-margin-options .lf-margin-entry:visible").first
    option.focus()

    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    expect(item).to_have_attribute("data-lf-options-open", "")
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    expect(option).to_be_focused()

    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    assert page.locator(PANEL).evaluate("panel => panel.matches(':focus-within')")
    expect(item).not_to_have_attribute("data-lf-options-open", "")


THREE_THREADS_PAGE = leaf_page(
    "Three threads on two passages",
    '<div style="height: 20vh"></div>'
    '<p id="gutters">Decide the gutters.</p>'
    '<div style="height: 160px"></div>'
    '<p id="lines">Review the open questions.<br><br><br><br><br><br><br><br>'
    "Settle the release date.</p>"
    '<div style="height: 200vh"></div>',
)


def test_a_card_open_on_one_thread_moves_to_another_the_user_clicks(browser, serve):
    """A click on another thread's margin entry while a card is open moves the card to
    that thread cleanly, whether the thread is on another passage or on the same one."""
    page = open_page(
        browser,
        serve(
            THREE_THREADS_PAGE,
            events=[
                _comment_on("gutters", "Can this wait?"),
                _comment_on("lines", "Can this wait?", "Review the open questions."),
                _comment_on("lines", "Can this wait?", "Settle the release date."),
            ],
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    preview = page.locator(".lf-margin-preview")
    page.locator('[data-lf-margin-for="gutters"] .lf-margin-marker').click()
    expect(preview).to_be_visible()
    rendered(page)
    page.wait_for_function(CARD_AT_REST)
    stood = preview.evaluate(CARD_OUTLINE)
    lines = page.locator('[data-lf-margin-for="lines"] .lf-margin-marker')
    expect(lines).to_have_count(2)
    for passage, marker in [("another", lines.first), ("the same", lines.last)]:
        marker.click()
        rendered(page)
        page.wait_for_function(CARD_AT_REST)
        rest = preview.evaluate(CARD_OUTLINE)
        assert rest[1] - rest[0] == pytest.approx(stood[1] - stood[0], abs=1), (
            f"a card of another size, on {passage} passage: {stood} -> {rest}"
        )
        assert rest[0] > stood[0] + 100, f"on {passage} passage: {stood} -> {rest}"
        stood = rest


def test_a_shared_passage_steps_between_single_thread_cards(browser, serve):
    """A shared target shows one unambiguous thread and local navigation."""
    second_comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Keep the second thread separate.",
        "anchor": {"element": "bracket"},
    }
    page = open_page(
        browser, serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION, second_comment])
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    preview = page.locator(".lf-margin-preview")
    reply = preview.locator(".lf-thread-reply leaf-text")

    expect(preview.locator(".lf-margin-thread")).to_have_count(1)
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("1/2")
    expect(reply).to_be_focused()
    previous = preview.get_by_role("button", name="Previous thread")
    next_thread = preview.get_by_role("button", name="Next thread")
    controls = preview.evaluate(
        """preview => Object.fromEntries(
          ['.lf-margin-preview-nav', '.lf-resolve', '.lf-margin-preview-close'].map(
            selector => {
              const box = preview.querySelector(selector).getBoundingClientRect();
              return [selector, {left: box.left, right: box.right,
                middle: box.top + box.height / 2}];
            }
          )
        )"""
    )
    assert controls[".lf-resolve"]["middle"] == pytest.approx(
        controls[".lf-margin-preview-close"]["middle"], abs=1
    ), controls
    assert controls[".lf-margin-preview-nav"]["middle"] == pytest.approx(
        controls[".lf-resolve"]["middle"], abs=1
    ), controls
    assert (
        controls[".lf-margin-preview-nav"]["right"] < controls[".lf-resolve"]["left"]
    ), controls
    assert (
        controls[".lf-resolve"]["right"] < controls[".lf-margin-preview-close"]["left"]
    ), controls
    expect(previous).to_be_disabled()
    expect(next_thread).to_be_enabled()
    disabled_style = previous.evaluate(
        "button => [getComputedStyle(button).backgroundColor, "
        "getComputedStyle(button).color]"
    )
    previous.hover()
    assert (
        previous.evaluate(
            "button => [getComputedStyle(button).backgroundColor, "
            "getComputedStyle(button).color]"
        )
        == disabled_style
    )
    expect(preview).to_contain_text(COMMENT_ON_QUESTION["text"])
    # From the caret in the first thread's reply, Next steps to the second, which a
    # press opens in its reply too.
    next_thread.click()
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("2/2")
    expect(preview).to_contain_text(second_comment["text"])
    expect(preview).not_to_contain_text(COMMENT_ON_QUESTION["text"])
    expect(previous).to_be_enabled()
    expect(next_thread).to_be_disabled()
    expect(reply).to_be_focused()
    # A step lands on its thread as every opening does, gliding the passage into the
    # reading band in the task that focuses the reply; the card rides the glide, so a
    # press before it ends falls on the page where the button stood.
    scroll_settled(page)
    previous.click()
    expect(next_thread).to_be_visible()
    expect(preview.get_by_role("button", name="Close thread card")).to_be_visible()
    expect(reply).to_be_focused()
    scroll_settled(page)
    next_thread.click()
    expect(reply).to_be_focused()
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    page.keyboard.press("r")
    told(page)
    expect(preview.locator(".lf-margin-preview-nav")).to_be_hidden()
    expect(preview).to_contain_text(COMMENT_ON_QUESTION["text"])
    expect(preview).not_to_contain_text(second_comment["text"])
    expect(preview.get_by_role("button", name=re.compile(r"Threads?"))).to_have_count(0)
    open_threads(page)
    expect(preview).to_be_hidden()


def test_a_step_that_goes_with_its_sibling_hands_the_user_to_close(browser, serve):
    """A card stepping between two threads on one target, the user on Next thread, loses
    its steps when the agent resolves the other thread. The user goes on to Close, the
    head line's next control, rather than dropping out of the card."""
    second = {
        "id": "b" * 32,
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Keep the second thread separate.",
        "anchor": {"element": "bracket"},
    }
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[{**COMMENT_ON_QUESTION, "id": "a" * 32}, second]),
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("1/2")
    next_thread = preview.get_by_role("button", name="Next thread")
    next_thread.focus()
    expect(next_thread).to_be_focused()

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "agent",
            "agent": "Claude",
            "thread": second["id"],
        },
    )
    told(page)
    expect(next_thread).to_have_count(0)
    expect(preview).to_contain_text(COMMENT_ON_QUESTION["text"])
    expect(preview.locator(".lf-margin-preview-close")).to_be_focused()


def test_an_open_thread_refresh_keeps_the_current_margin_entry_target_highlighted(
    browser, serve
):
    """An open card does not own the highlight after the user aims elsewhere."""
    page = open_page(browser, serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)
    suggestion = page.locator('[data-lf-margin-for="sug-refill"]')
    suggestion.locator(".lf-margin-more").click()
    suggestion.locator('.lf-margin-reading-option[data-lf-kinds="comment"]').click()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.locator(
        '[data-lf-margin-for="sug-thistle"] [data-lf-margin-entry-key=accept]'
    ).focus()
    # The focused entry traces its own target, not the one whose card stays open, and
    # a refresh while that card stands keeps the trace there.
    traced = page.locator("[data-lf-traced]")
    expect(traced).to_have_id("sug-thistle")
    ticked(page)
    expect(traced).to_have_id("sug-thistle")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_card_follows_the_margin_entry_it_hangs_from_in_the_tab_order(
    request, serve, engine
):
    """A card stands in the Tab order just after the margin entry that opened it, as a
    popover stands after its invoker, in each engine. Shift+Tab from the card's first
    stop goes back to the entry, keeping the card open and the page still, rather than
    to the page's last stop; Tab from the entry goes into the card; Tab from the card's
    last stop goes on past the entry, and Shift+Tab from there comes back to that stop;
    and Shift+Tab from the entry goes on to the page, over the card."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(PANEL_PAGE, events=[_comment_on("lede", "Check the schedule.")]),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    preview = page.locator(".lf-margin-preview")
    in_card = "() => document.querySelector('.lf-margin-preview').contains(document.activeElement)"
    marker.focus()
    page.keyboard.press("Enter")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    scrolled = page.evaluate("scrollY")

    page.keyboard.press("Shift+Tab")
    expect(marker).to_be_focused()
    expect(preview).to_be_visible()
    assert page.evaluate("scrollY") == scrolled
    page.keyboard.press("Tab")
    first = preview.get_by_role("button", name="Open in panel", exact=True)
    expect(first).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(marker).to_be_focused()

    # Through the card and out past its last stop, which the page notes as Tab leaves it,
    # then back to that stop.
    page.keyboard.press("Tab")
    for _ in range(10):
        page.evaluate("() => { window.lastInCard = document.activeElement; }")
        page.keyboard.press("Tab")
        if not page.evaluate(in_card):
            break
    assert not page.evaluate(in_card), "Tab never left the card"
    expect(marker).not_to_be_focused()
    page.keyboard.press("Shift+Tab")
    assert page.evaluate("() => document.activeElement === window.lastInCard")
    # Back through the card to the entry, and from the entry to the page, over the card.
    for _ in range(10):
        page.keyboard.press("Shift+Tab")
        if not page.evaluate(in_card):
            break
    expect(marker).to_be_focused()
    page.keyboard.press("Shift+Tab")
    assert page.evaluate(ON_THE_PAGE)


def test_an_open_desktop_preview_reconciles_arriving_meanings(browser, serve):
    """A pinned marker card stays current while its semantic location is retained."""
    page = open_page(
        browser,
        serve(
            QUESTION_PAGE,
            events=[
                ACTION_ON_QUESTION,
                {**COMMENT_ON_QUESTION, "id": "f" * 32},
            ],
        ),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    marker.click()
    expect(page.locator(".lf-margin-thread")).to_have_count(1)

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "A second reading arrived while the preview was pinned.",
            "id": "0" * 32,
            "anchor": {"element": "bracket"},
        },
    )
    told(page)
    expect(marker.locator(".lf-badge-count")).to_have_text("2")
    expect(page.locator(".lf-margin-thread")).to_have_count(1)
    expect(page.locator(".lf-margin-preview-position")).to_have_text("1/2")
    expect(page.locator(".lf-margin-thread")).not_to_contain_text(
        "A second reading arrived while the preview was pinned."
    )
    page.get_by_role("button", name="Next thread").click()
    expect(page.locator(".lf-margin-preview-position")).to_have_text("2/2")
    expect(page.locator(".lf-margin-thread")).to_contain_text(
        "A second reading arrived while the preview was pinned."
    )


CELL_TARGET_PAGE = leaf_page(
    "a comment in a table's last column",
    """
<h1 id="t">Phases</h1>
<p id="before">A paragraph above the table.</p>
<table id="phases">
<thead><tr><th>Phase</th><th>Contents</th><th>Choice</th></tr></thead>
<tbody>
<tr id="phase-1"><td>1</td><td>Maintainer instructions rewritten, with every section read again against the code it describes and each stale passage cut.</td><td>Committed</td></tr>
<tr id="phase-2"><td>2</td><td>Agent instructions rewritten.</td><td tabindex="0">Delivery depth</td></tr>
</tbody>
</table>
""",
)


def test_resolving_a_cells_thread_rings_the_whole_cell(browser, serve):
    """A user standing on a thread's target, here a cell in the table's last column,
    stays on it when `r` resolves the thread. The table clips to its own edges, and
    the long middle column stretches it so that cell stands flush with its right edge,
    so the ring the cell wears has to be whole inside the table. The author's tab stop
    puts the user on the cell, since the card's own Resolve lets the user go beside
    the target rather than onto it."""
    page = open_page(
        browser,
        serve(
            CELL_TARGET_PAGE,
            events=[_comment_on("phase-2", quote="Delivery depth")],
        ),
    )
    resized(page, 1440, 900)
    page.keyboard.press("Shift")  # keyboard modality, so the cell's ring is drawn
    cell = page.locator("#phase-2 > td").last
    cell.focus()
    preview = page.locator(".lf-margin-preview")
    expect(preview.locator(".lf-page-thread")).to_be_visible()

    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(preview).to_be_hidden()
    expect(cell).to_be_focused()
    ring = current_location_ring(page)
    assert ring, "the cell the user is located on wears no ring"
    assert ring["cuts"] == [], ring["cuts"]


def test_open_in_panel_moves_the_cards_thread_and_its_reply_to_the_panel(
    browser, serve
):
    """A card's Open in panel closes the card and opens its thread in the panel's view,
    the reply being written there along with it, and Show on page brings both back."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    reply = preview.locator(".lf-thread-reply leaf-text")
    reply.click()
    page.keyboard.type("Halfway through a reply")

    preview.get_by_role("button", name="Open in panel").click()
    expect(preview).to_be_hidden()
    panel_settled(page, view="thread")
    expect(page.locator(PANEL_THREAD)).to_contain_text("Start with the first two.")
    expect(panel_field(page)).to_have_js_property("value", "Halfway through a reply")

    page.locator(PANEL).get_by_role("button", name="Show on page").click()
    expect(preview).to_be_visible()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(reply).to_have_js_property("value", "Halfway through a reply")


def test_opening_a_margin_marker_by_keyboard_closes_a_standing_panel_thread(
    browser, serve
):
    """Activating a margin marker routes through `openPageThread`, so opening a margin
    card closes any thread standing open in the floating panel instead of leaving two
    threads open at once."""
    page_comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Whole-page question.",
    }
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[page_comment, LONG_THREAD_ROOT])
    )
    resized(page, 1440, 900)
    open_threads(page)
    page.locator(PANEL).get_by_text("Whole-page question.").click()
    panel_settled(page, view="thread")
    expect(page.locator(PANEL_THREAD)).to_contain_text("Whole-page question.")

    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.focus()
    page.keyboard.press("Enter")
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-page-thread")).to_contain_text(LONG_THREAD_ROOT["text"])
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_margin_card_place_lands_focus_once_across_card_transitions(browser, serve):
    """A single margin-place owner decides card thread transitions and focus landings, so
    `focusin` lands once on the final state across Resolve within a row, Resolve across
    target rows, withdrawal (⌘Z), an agent's resolve, and closing the last thread."""
    comment = {"kind": "comment", "author": "user", "revision": 1}
    page = open_page(
        browser,
        serve(
            QUESTION_PAGE,
            events=[
                {
                    **comment,
                    "text": "First on paragraph.",
                    "anchor": {"element": "mounts-p"},
                },
                {
                    **comment,
                    "text": "Second on paragraph.",
                    "anchor": {"element": "mounts-p"},
                },
                {
                    **comment,
                    "text": "Quoted phrase on same paragraph.",
                    "anchor": {"element": "mounts-p", "quote": "January"},
                },
            ],
        ),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    thread = card.locator(".lf-page-thread")
    marker = page.locator('[data-lf-margin-for="mounts-p"] .lf-margin-marker').first
    marker.focus()
    page.keyboard.press("Enter")
    expect(thread).to_be_focused()
    expect(card).to_contain_text("First on paragraph.")

    page.evaluate(
        """() => {
          window.__focusMoves = [];
          document.addEventListener("focusin", (event) => {
            const target = event.target;
            window.__focusMoves.push({
              tag: target?.tagName ?? null,
              thread: target?.closest?.(".lf-page-thread")?.getAttribute("data-lf-thread") ?? null,
              inCard: Boolean(target && document.getElementById("lf-margin-preview")?.contains(target)),
            });
          }, true);
        }"""
    )

    def reset_moves():
        page.evaluate("() => { window.__focusMoves = []; }")

    def read_moves():
        rendered(page)
        return page.evaluate("() => window.__focusMoves")

    # 1. Resolve within the same margin row advances to the second thread with one focusin.
    reset_moves()
    with sending(page, "resolve first in row"):
        page.keyboard.press("r")
    expect(card).to_contain_text("Second on paragraph.")
    expect(thread).to_be_focused()
    second_id = thread.get_attribute("data-lf-thread")
    moves = read_moves()
    assert len(moves) == 1 and moves[0]["thread"] == second_id, moves

    # 2. Resolve the last thread in the paragraph's row advances to the quoted row on the
    #    same paragraph with one focusin.
    reset_moves()
    with sending(page, "resolve across rows on target"):
        page.keyboard.press("r")
    expect(card).to_contain_text("Quoted phrase on same paragraph.")
    expect(thread).to_be_focused()
    third_id = thread.get_attribute("data-lf-thread")
    moves = read_moves()
    assert len(moves) == 1 and moves[0]["thread"] == third_id, moves

    # 3. Withdrawing that resolve (⌘Z) brings the second thread back with one focusin.
    reset_moves()
    undo(page)
    expect(card).to_contain_text("Second on paragraph.")
    expect(thread).to_be_focused()
    moves = read_moves()
    assert len(moves) == 1 and moves[0]["thread"] == second_id, moves

    # 4. An agent resolving the open thread while the user is in the card advances to the
    #    remaining thread on the target with one focusin.
    reset_moves()
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "agent",
            "agent": "Claude",
            "thread": second_id,
        },
    )
    told(page)
    expect(card).to_contain_text("Quoted phrase on same paragraph.")
    expect(thread).to_be_focused()
    moves = read_moves()
    assert len(moves) == 1 and moves[0]["thread"] == third_id, moves

    # 5. Resolving the last thread at the target closes the card cleanly without bouncing
    #    focus onto any stale card control.
    reset_moves()
    with sending(page, "resolve last thread at target"):
        page.keyboard.press("r")
    expect(card).to_be_hidden()
    moves = read_moves()
    assert not any(move["inCard"] for move in moves), moves


def test_revision_moving_a_quoted_thread_keeps_transcript_scroll_and_focus(
    browser, serve
):
    """When a revision rewrites a quoted passage and moves its thread to its section row,
    the margin card keeps the same session and thread view, preserves a scrolled-back
    transcript position with zero focus churn, and displays the revision's quote."""
    root = {
        "id": "a" * 32,
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Check the manual review step before automating.",
        "anchor": {"element": "plan", "quote": "Manual review first."},
    }
    replies = [
        {
            "kind": "reply",
            "author": "agent" if index % 2 else "user",
            "revision": 1,
            "parent": root["id"],
            "text": (
                f"Turn {index}: keep enough prose in each reply so the transcript "
                "overflows well past the card's height cap and can hold a scrolled-back "
                "reading position across the revision."
            ),
        }
        for index in range(1, 9)
    ]
    page = open_page(browser, live_url(serve(REWORDED_PAGE, events=[root, *replies])))
    resized(page, 1440, 700)
    card = page.locator(".lf-margin-preview")
    thread = card.locator(".lf-page-thread")
    transcript = card.locator(".lf-thread-transcript")
    page.keyboard.press("t")
    expect(thread).to_be_focused()
    expect(card.locator(".lf-thread-quote-head")).to_be_hidden()

    room = transcript.evaluate("list => list.scrollHeight - list.clientHeight")
    assert room > 150, f"transcript overflows only {room}px"
    target_scroll = round(room / 2)
    transcript.evaluate("(list, top) => { list.scrollTop = top; }", target_scroll)
    scrolled_before = transcript.evaluate("list => list.scrollTop")
    assert 40 < scrolled_before < room - 40, (scrolled_before, room)

    page.evaluate(
        """() => {
          window.__threadBefore = document.querySelector(".lf-margin-preview .lf-page-thread");
          window.__focusMoves = [];
          document.addEventListener("focusin", (event) => {
            window.__focusMoves.push(event.target?.tagName ?? null);
          }, true);
        }"""
    )

    stamp_page(
        serve.page_dir,
        REWORDED_PAGE.replace("Manual review first.", "Automatic review first."),
        "Reword the plan",
    )
    wait_for_revision(page, 2)
    rendered(page)

    expect(card).to_be_visible()
    expect(thread).to_be_focused()
    head = card.locator(".lf-thread-quote-head")
    expect(head).to_be_in_viewport()
    expect(head.locator(".lf-quote-label")).to_have_text("Changed")
    expect(head.locator(".lf-thread-quote")).to_have_text("Manual review first.")
    assert page.evaluate(
        "() => document.querySelector('.lf-margin-preview .lf-page-thread') === window.__threadBefore"
    )
    assert page.evaluate("() => window.__focusMoves") == []
    scrolled_after = transcript.evaluate("list => list.scrollTop")
    assert abs(scrolled_after - scrolled_before) <= 1, (scrolled_before, scrolled_after)


def test_closed_margin_card_with_draft_reply_stays_closed_on_agent_reply(
    browser, serve
):
    """Closing a margin card while typing a reply puts the card away without releasing
    the reply to another surface, so an arriving agent reply never reopens the card."""
    root = {
        "id": "b" * 32,
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Check this passage.",
        "anchor": {"element": "plan", "quote": "Manual review first."},
    }
    page = open_page(browser, live_url(serve(REWORDED_PAGE, events=[root])))
    card = page.locator(".lf-margin-preview")
    page.keyboard.press("t")
    expect(card).to_be_visible()
    reply = text_field(card.locator(".lf-thread-reply"))
    reply.click()
    write(reply, "Unsent draft words")
    # Closing via the card's Close button is a press inside `.lf-page-thread`, so the
    # reply session stays open while the card is put away.
    card.locator(".lf-margin-preview-close").click()
    expect(card).to_be_hidden()
    # Wait for the closing fade to finish and dispose the closed card's view before
    # the next reading arrives.
    page.wait_for_function(
        "() => !document.querySelector('.lf-margin-preview .lf-page-thread')"
    )

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": root["id"],
            "text": "Noted — updating shortly.",
        },
    )
    told(page)
    # Wait for any continuation pass and its
    # paint to finish before reading the absence once (`tests/AGENTS.md`, "Absences").
    rendered(page)
    assert card.is_hidden()


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_tap_on_a_long_section_s_pin_moves_the_page_only_from_under_the_thread(
    request, serve, engine, subtests
):
    """On a phone a tap on a pin in view opens its thread by the pin and leaves the page
    where it is, though the section the pin marks runs past the window."""
    source = leaf_page(
        "Long section",
        f"""<h1>Plan</h1>{"<p>Before the section.</p>" * 20}
<section id="work"><h2>Everyday work</h2>
{"<p>Words in the section.</p>" * 60}</section>""",
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(source, events=[_comment_on("work")]),
        context=request.getfixturevalue(engine).new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    margins_laid_out(page)
    marker = page.locator('[data-lf-margin-for="work"] .lf-margin-marker')
    thread = page.locator(".lf-margin-preview")

    def tap_at(top):
        page.evaluate(
            """top => scrollTo({behavior: 'instant',
              top: scrollY + document.getElementById('work').getBoundingClientRect().top - top})""",
            top,
        )
        margins_laid_out(page)
        before = page.evaluate("scrollY")
        press_visible(page, marker, touch=True)
        expect(thread).to_be_visible()
        scroll_settled(page)
        return page.evaluate("scrollY") - before

    for top in (150, 300):
        with subtests.test(top=top):
            assert tap_at(top) == 0
            page.keyboard.press("Escape")
            expect(thread).to_be_hidden()
    with subtests.test(case="near the foot"):
        tap_at(700)
        pin, card = marker.bounding_box(), thread.bounding_box()
        assert 0 <= card["y"] and card["y"] + card["height"] <= 844, card
        assert pin["y"] >= 0 and (
            pin["y"] + pin["height"] <= card["y"]
            or card["y"] + card["height"] <= pin["y"]
        ), (pin, card)


def test_a_tap_brings_a_wide_table_clear_of_its_thread(browser, serve):
    """A table that runs past the window only sideways still comes clear of the thread
    its pin opens, though the pin stands clear of it already."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Wide table",
                f"""<h1>Plan</h1>{"<p>Before the table.</p>" * 30}
<div style="overflow-x: auto"><table id="table" style="width: 900px; height: 200px">
<tr><td>One</td><td>Two</td></tr></table></div>{"<p>After it.</p>" * 40}""",
            ),
            events=[_comment_on("table")],
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    margins_laid_out(page)
    page.evaluate(
        """() => scrollTo({behavior: 'instant',
          top: scrollY + document.getElementById('table').getBoundingClientRect().top - 540})"""
    )
    margins_laid_out(page)
    marker = page.locator('[data-lf-margin-for="table"] .lf-margin-marker')
    press_visible(page, marker, touch=True)
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    scroll_settled(page)
    table = page.locator("#table").bounding_box()
    card = page.locator(".lf-margin-preview").bounding_box()
    assert (
        table["y"] + table["height"] <= card["y"]
        or card["y"] + card["height"] <= table["y"]
    )


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize("turns", [2, 16])
def test_a_reply_on_a_phone_keeps_its_words_and_its_box_in_view(
    request, serve, engine, turns
):
    """A thread on a phone stands clear of the words it is about, however long it is:
    as it opens at the page's end, once an on-screen keyboard has shortened the
    window, and as the user types over it."""
    quote = "the tomatoes come indoors"
    source = leaf_page(
        "Frost",
        f"""<h1>Frost</h1>{"<p>The greenhouse is single glazed.</p>" * 30}
<p id="last">If the air by the door still falls below four degrees on Monday,
{quote}.</p><p>The soil is slower to cool.</p>""",
    )
    root = {**_comment_on("last", quote=quote), "id": "a" * 32}
    replies = [
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "session": "pytest-summary",
            "parent": root["id"],
            "revision": 1,
            "text": f"Shelf {n} takes four trays, and the landing takes two more.",
        }
        for n in range(turns)
    ]
    url = serve(source, events=[root, *replies])
    page = open_page(
        request.getfixturevalue(engine),
        url,
        context=request.getfixturevalue(engine).new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    margins_laid_out(page)
    page.evaluate("scrollTo({top: 99999, behavior: 'instant'})")
    margins_laid_out(page)
    press_visible(
        page, page.locator('[data-lf-margin-for="last"] .lf-margin-marker'), touch=True
    )
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()

    def clear(height):
        scroll_settled(page)
        rendered(page)
        words = page.evaluate(
            """quote => {
              const text = document.getElementById("last").firstChild;
              const at = text.data.indexOf(quote);
              const range = document.createRange();
              range.setStart(text, at);
              range.setEnd(text, at + quote.length);
              const {top, bottom} = range.getBoundingClientRect();
              return {top, bottom};
            }""",
            quote,
        )
        box = card.bounding_box()
        assert words["top"] >= 0 and words["bottom"] <= height, words
        assert box["y"] >= 0 and box["y"] + box["height"] <= height, box
        assert (
            box["y"] + box["height"] <= words["top"] or words["bottom"] <= box["y"]
        ), (box, words)

    clear(844)
    field = card.locator("leaf-text")
    press_visible(page, field, touch=True)
    expect(field).to_be_focused()
    page.set_viewport_size({"width": 390, "height": 504})
    margins_laid_out(page)
    clear(504)
    page.keyboard.type("There is a shed as well, and the neighbour has room for ten")
    margins_laid_out(page)
    clear(504)
    box = field.bounding_box()
    assert box["y"] >= 0 and box["y"] + box["height"] <= 504, box


# A phone or tablet before iOS 27.3 with its keyboard up: the visible window is shorter than the one
# the page is laid out in, and says where it stands on the page only from the next frame.
KEYBOARD_OVER_PAGE = """height => {
  let top = scrollY;
  const follow = () => { top = scrollY; requestAnimationFrame(follow); };
  follow();
  Object.defineProperty(visualViewport, "height", { get: () => height });
  Object.defineProperty(visualViewport, "pageTop", { get: () => top });
  visualViewport.dispatchEvent(new Event("resize"));
}"""


@pytest.mark.parametrize("width", [390, 820])
def test_a_keyboard_over_the_page_leaves_a_long_thread_by_its_words(
    browser, serve, width
):
    """The keyboard rising over a reply on a long thread mid-page leaves the thread and the
    words it is about above it, rather than scrolling the page on to its end."""
    source = leaf_page(
        "Frost",
        f"""<h1>Frost</h1>{"<p>The greenhouse is single glazed.</p>" * 20}
<p id="mid">By breakfast the basil had blackened.</p>
{"<p>The soil fell more slowly than the air.</p>" * 40}""",
    )
    root = {**_comment_on("mid", quote="the basil had blackened"), "id": "a" * 32}
    replies = [
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "session": "pytest-summary",
            "parent": root["id"],
            "revision": 1,
            "text": f"Shelf {n} takes four trays, and the landing takes two more.",
        }
        for n in range(16)
    ]
    page = open_page(
        browser,
        serve(source, events=[root, *replies]),
        context=browser.new_context(
            viewport={"width": width, "height": 754}, has_touch=True, is_mobile=True
        ),
    )
    margins_laid_out(page)
    page.locator("#mid").evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    margins_laid_out(page)
    press_visible(
        page, page.locator('[data-lf-margin-for="mid"] .lf-margin-marker'), touch=True
    )
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    scroll_settled(page)
    field = card.locator("leaf-text")
    press_visible(page, field, touch=True)
    expect(field).to_be_focused()
    page.evaluate(KEYBOARD_OVER_PAGE, 404)
    # Safari scrolls the page a little of its own, and gives it four pixels less as its bar
    # settles over the keyboard.
    page.evaluate("scrollBy({top: -12, behavior: 'instant'})")
    page.set_viewport_size({"width": width, "height": 750})
    for words in ("", "Leave half bare"):
        page.keyboard.type(words)
        scroll_settled(page)
        rendered(page)
        passage, box, reply = (
            place.bounding_box() for place in (page.locator("#mid"), card, field)
        )
        assert 0 <= passage["y"] and passage["y"] + passage["height"] <= box["y"], (
            passage,
            box,
        )
        assert reply["y"] + reply["height"] <= 404, reply
