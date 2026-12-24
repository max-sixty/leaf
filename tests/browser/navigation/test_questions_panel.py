"""What waits on the user: the `q` walk, the panel's Questions count and its tabbed
view, and tallies."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import leaf_commands, navigation_questions_panel, revealing
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url, panel_comment
from render_cases_layout import token_colour
from render_harness import (
    PANEL,
    PREVIEW,
    clocked,
    expect_panel_says,
    expect_questions,
    expect_questions_answered,
    field_press,
    holding,
    leaf_page,
    open_page,
    panel_settled,
    panel_view,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from browser.navigation import expect_walk_position, walk_position
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import open_questions

pytestmark = pytest.mark.shifts_unsurveyed


QUEUE_PAGE = leaf_page(
    "What waits on you",
    '<h1 id="h">Release</h1><p id="cadence">We publish a build every week.</p>'
    '<lf-group id="channel-ask" label="Which channel first?"><h2 id="channel-ask-h">Which channel first?</h2>'
    '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option>'
    '<lf-option id="both">Both at once</lf-option></lf-options></lf-group>'
    '<p id="notes">Release notes come from merged titles.</p>',
)


def test_q_keeps_its_position_at_a_chrome_stop_without_a_page_target(browser, serve):
    source = leaf_page(
        "Chrome Questions stops",
        "<h1>Release</h1><p>Review the release.</p>",
    )
    url = serve(source)
    comment = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ready?"},
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": comment["id"],
            "responds": comment["id"],
            "revision": 1,
            "text": "Which channel?",
            "question": True,
        },
    )
    page = open_page(browser, url)
    page.evaluate("getSelection().removeAllRanges()")
    page.keyboard.press("q")
    rendered(page)
    assert page.evaluate(
        "id => document.activeElement.closest('[data-lf-thread]')?.dataset.lfThread === id",
        comment["id"],
    )
    assert walk_position(page) == "Question 1 of 1"


MOVED_SECTIONS = (
    '<section id="sec-a"><h2>Alpha</h2><p id="p1">Alpha words.</p></section>',
    '<section id="sec-b"><h2>Beta</h2><p id="p2">Beta words.</p></section>',
    '<section id="sec-c"><h2>Gamma</h2><p id="p3">Gamma words.</p></section>',
)


def test_q_walks_questions_in_the_order_a_live_revision_moved_them_to(browser, serve):
    """`q` steps through the questions waiting on the user in the page's order after a
    live revision, patched into the page in place, moves the sections holding them,
    though nothing the server says of the threads changed."""
    alpha, beta, gamma = MOVED_SECTIONS
    head = '<h1 id="top">Plan</h1>'
    url = serve(leaf_page("Moved questions", head + alpha + beta + gamma))
    d = serve.page_dir
    questions = {}
    for passage in ("p1", "p2", "p3"):
        asked = append_carried_log_record(
            d,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": f"About {passage}?",
                "anchor": {"element": passage},
            },
        )
        question = append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Agent",
                "parent": asked["id"],
                "responds": asked["id"],
                "revision": 1,
                "text": f"Which {passage}?",
                "question": True,
            },
        )
        questions[passage] = (
            f'.lf-page-thread[data-lf-thread="{asked["id"]}"] '
            f'.lf-msg[data-lf-event="{question["id"]}"]'
        )
    page = open_page(browser, live_url(url))
    page.locator("#top").click()
    page.keyboard.press("q")
    expect(page.locator(questions["p1"])).to_be_focused()

    (d / "index.html").write_text(
        leaf_page("Moved questions", head + alpha + gamma + beta)
    )
    told(page)
    page.wait_for_function(
        "() => document.getElementById('sec-c')"
        ".compareDocumentPosition(document.getElementById('sec-b')) & 4"
    )
    page.locator("#top").click()
    for passage in ("p1", "p3", "p2"):
        page.keyboard.press("q")
        expect(page.locator(questions[passage])).to_be_focused()


MOVED_PASSAGE = "<p>The first paragraph has words.</p>"


def test_a_discussed_paragraph_moved_to_another_section_moves_its_conversation(
    browser, serve
):
    """A paragraph with no id, and a thread on its words, moved into another section
    moves the conversation to that section's heading, whether a live revision makes the
    paragraph anew there or a script moves its element. Nothing a filing reads by id or
    name comes or goes: placement places the thread again as the words it held leave
    their place, either written anew or, for a moved element, as the browser collapses
    the live ranges over them to the section they left, and its readers follow."""
    alpha = '<section id="sec-a"><h2 id="h-a">Alpha</h2>{}</section>'
    beta = (
        '<section id="sec-b"><h2 id="h-b">Beta</h2>{}<p>Beta stands here.</p></section>'
    )
    url = serve(
        leaf_page("Moved passage", alpha.format(MOVED_PASSAGE) + beta.format(""))
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why these words?",
            "anchor": {"quote": "first paragraph has words"},
        },
    )
    page = open_page(browser, live_url(url))
    headings = ["h-a", "h-b"]
    navigation_questions_panel.conversations_are.wait(page, headings, [1, 0])

    (serve.page_dir / "index.html").write_text(
        leaf_page("Moved passage", alpha.format("") + beta.format(MOVED_PASSAGE))
    )
    told(page)
    page.wait_for_function(
        "() => document.getElementById('sec-b').textContent.includes('first paragraph')"
    )
    navigation_questions_panel.conversations_are.wait(page, headings, [0, 1])

    # The same element moved back by a script, as a widget may move it.
    page.evaluate(
        "() => document.getElementById('sec-a').append("
        "[...document.querySelectorAll('#sec-b p')]"
        ".find((p) => p.textContent.includes('first paragraph')))"
    )
    navigation_questions_panel.conversations_are.wait(page, headings, [1, 0])


def test_a_heading_a_live_revision_rewords_renames_its_section_wherever_it_is_named(
    browser, serve
):
    """The page's contents and the place a thread on the section's words stands in each
    name the section by its heading's words, so a live revision that rewords the
    heading, which the root writes into the heading's own text, renames the section in
    each of them."""
    section = (
        '<section id="sec-a"><h2 id="h-a">{}</h2>'
        "<p>The first paragraph has words.</p></section>"
        '<section id="sec-b"><h2 id="h-b">Beta</h2><p>Beta stands here.</p></section>'
    )
    url = serve(
        leaf_page("Renamed", '<lf-toc id="toc"></lf-toc>' + section.format("Alpha"))
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why these words?",
            "anchor": {"quote": "first paragraph has words"},
        },
    )
    page = open_page(browser, live_url(url))
    words = "#sec-a p"
    contents = page.locator("#toc a")
    navigation_questions_panel.part_is.wait(page, words, "Alpha")
    expect(contents).to_have_text(["Top", "Alpha", "Beta"])
    page.evaluate("window.heldHeading = document.getElementById('h-a')")

    (serve.page_dir / "index.html").write_text(
        leaf_page(
            "Renamed", '<lf-toc id="toc"></lf-toc>' + section.format("Alpha twice")
        )
    )
    told(page)
    navigation_questions_panel.part_is.wait(page, words, "Alpha twice")
    expect(contents).to_have_text(["Top", "Alpha twice", "Beta"])
    assert page.evaluate("window.heldHeading === document.getElementById('h-a')")


def test_q_walks_what_waits_on_you_and_questions_counts_it(browser, serve):
    """`q` stops, in page order, at a thread whose question waits on the user as well
    as at an open question, and passes a thread waiting on the agent; `t` still walks
    both threads. The Leaf icon counts what waits on the user. A reply the user sends
    takes its thread off that count and out of the walk once the server has read the
    reply."""
    url = serve(QUEUE_PAGE)
    d = serve.page_dir
    asked = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Weekly?",
            "anchor": {"element": "cadence"},
        },
    )
    question = append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "revision": 1,
            "text": "Weekly or daily?",
            "question": True,
        },
    )
    owed = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Tighten this.",
            "anchor": {"element": "notes"},
        },
    )
    page = open_page(browser, url)

    def counts(you):
        expect_questions(page, you)

    counts(2)

    thread = page.locator(f'.lf-page-thread[data-lf-thread="{asked["id"]}"]')
    message = thread.locator(f'.lf-msg[data-lf-event="{question["id"]}"]')
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    expect(message).to_be_focused()
    page.keyboard.press("q")
    expect_walk_position(page, "Question 2 of 2")
    expect(page.locator("#channel-ask")).to_be_focused()
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    expect(message).to_be_focused()
    page.keyboard.press("Shift+q")
    expect_walk_position(page, "Question 2 of 2")
    expect(page.locator("#channel-ask")).to_be_focused()
    page.keyboard.press("Shift+q")
    expect_walk_position(page, "Question 1 of 2")
    expect(message).to_be_focused()

    page.keyboard.press("Enter")
    box = thread.locator("leaf-text")
    write(box, "Weekly.")
    # The reply is the agent's to answer in the turn it is sent; which question it
    # answers is the server's reading, which takes the thread off the user's count.
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the reply")
    counts(2)
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    counts(1)
    page.locator("#h").click()
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 1")
    page.locator("#h").click()
    page.keyboard.press("t")
    expect_walk_position(page, "Thread 1 of 2")

    # A follow-up in a thread the agent already owes is still one answer owed: the
    # server owes a thread one answer, to its latest move, so the count holds while the
    # follow-up is in flight and after.
    page.keyboard.press("t")
    expect_walk_position(page, "Thread 2 of 2")
    notes = page.locator(f'.lf-page-thread[data-lf-thread="{owed["id"]}"]')
    expect(notes).to_be_focused()
    page.keyboard.press("Enter")
    write(notes.locator("leaf-text"), "And the second line.")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the follow-up")
    counts(1)
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    counts(1)


FILLER = "".join(
    f"<p>Step {i} of the release, written out long enough to wrap onto a second "
    "line at a desktop width.</p>"
    for i in range(14)
)
# Two choices waiting on the user: one the walk can land clear above an open view, and
# one at the page's foot, which no scroll brings above it.
UNDER_PANEL_PAGE = leaf_page(
    "Stops under the panel",
    '<h1 id="h">Release</h1>'
    + FILLER
    + '<lf-group id="mid-ask" label="Which channel first?"><h2 id="mid-ask-h">Which channel first?</h2>'
    '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option>'
    '<lf-option id="both">Both at once</lf-option></lf-options></lf-group>'
    + FILLER
    + '<lf-group id="foot-ask" label="Ship notes with it?"><h2 id="foot-ask-h">Ship notes with it?</h2>'
    '<lf-options id="notes"><lf-option id="yes">Yes</lf-option>'
    '<lf-option id="no">No</lf-option></lf-options></lf-group>'
    '<p id="tail">The notes go out with the build.</p>',
)


def test_the_field_s_end_offers_a_walk_s_press_while_it_would_move_the_user(
    browser, serve
):
    """While anything waits on the user, the panel field's end offers Next question with
    `q`, and still does once an answer leaves one item there, the send leaving the user
    on the thread, where `q` walks. With the caret back in the card's reply box, where
    `q` is a letter typed, Next question clears until Escape returns focus to the card.
    On the one item waiting, where `q` would leave the user where they are, and once
    Questions is empty, the resting field end offers no external press (returning
    to Comment… rather than falling through to Next thread)."""
    url = serve(QUEUE_PAGE)
    d = serve.page_dir
    asked = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Weekly?",
            "anchor": {"element": "cadence"},
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "revision": 1,
            "text": "Weekly or daily?",
            "question": True,
        },
    )
    page = open_page(browser, url)
    expect_questions(page, 2)
    press = field_press(page)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    expect(press.locator("kbd")).to_have_text("q")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    # Entering a mode over a standing walk offers Close rather than carrying the
    # pre-mode walk's press into the mode.
    page.keyboard.press("w")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Close")
    expect(press.locator("kbd")).to_have_text("esc")
    page.keyboard.press("Escape")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    expect(press.locator("kbd")).to_have_text("q")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    page.keyboard.press("Enter")
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{asked["id"]}"]')
    box = thread.locator("leaf-text")
    write(box, "Weekly.")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_questions(page, 1)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    expect(thread).to_be_focused()
    expect(press.locator("kbd")).to_have_text("q")
    page.keyboard.press("c")
    expect(box).to_be_focused()
    # While typing in a card's reply box on focused desktop, `q` is a letter typed, so
    # Next question clears; Escape returns focus to the thread card and restores Next
    # question [q].
    expect(press).to_have_count(0)
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    expect(press.locator("kbd")).to_have_text("q")
    press.click()
    expect(page.locator("#channel-ask")).to_be_focused()
    # On the sole remaining Questions item, `q` stays put and idle rest does not fall
    # through to Next thread.
    page.mouse.move(0, 0)
    expect(press).to_have_count(0)

    with sending(page, "the pick"):
        page.locator("#beta").click()
    expect_questions(page, 0)
    round_trip(page)
    # With Questions empty and an open thread remaining, idle rest stays on Comment… [c]
    # rather than offering Next thread.
    page.locator("h1").click()
    expect(press).to_have_count(0)


def test_travel_puts_away_a_panel_view_standing_over_where_it_lands(browser, serve):
    """Travel shows the place it takes the user to (panel/keys.ts, `clearFor`). `q`
    from a thread the panel opened to a place the landing brings clear above the view
    leaves the thread open, and the field names the stop rather than the thread's turn;
    to one at the page's foot, which the view would stand over, it puts the view
    away."""
    url = serve(UNDER_PANEL_PAGE)
    asked = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ready?"},
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "revision": 1,
            "text": "Which way should the rollout go first?",
            "question": True,
        },
    )
    page = open_page(browser, url)
    resized(page, 1280, 900)
    page.evaluate("getSelection().removeAllRanges()")
    thread = page.locator(panel_view("thread"))

    def lands_whole(selector):
        expect(page.locator(selector)).to_be_focused()
        scroll_settled(page)
        assert navigation_questions_panel.seen_share(page.locator(selector)) > 0.99

    for at in (1, 2, 3):
        page.keyboard.press("q")
        expect_walk_position(page, f"Question {at} of 3")
    panel_settled(page, view="thread")

    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 3")
    lands_whole("#mid-ask")
    expect(thread).to_have_count(1)
    expect(page.locator(".lf-fp-field .lf-stops")).to_have_attribute(
        "aria-label", "Question 1 of 3"
    )

    page.keyboard.press("q")
    expect_walk_position(page, "Question 2 of 3")
    panel_settled(page, open=False)
    lands_whole("#foot-ask")


# A choice at the end of a bounded block at the page's foot: landing on it scrolls the
# block and then the page, and no scroll brings it above an open view.
BOUNDED_FOOT_PAGE = leaf_page(
    "A choice in a bounded block",
    '<h1 id="h">Release</h1>'
    + FILLER
    + FILLER
    + '<section id="bounded" data-bound="start" style="height: 220px">'
    + "".join(f"<p>Log line {i} of the bounded block.</p>" for i in range(12))
    + '<lf-group id="bound-ask" label="Ship notes with it?"><h2 id="bound-ask-h">Ship notes with it?</h2>'
    '<lf-options id="bound"><lf-option id="yes">Yes</lf-option>'
    '<lf-option id="no">No</lf-option></lf-options></lf-group></section>'
    '<p id="end">The end.</p>',
)


def test_travel_reads_the_landing_through_every_region_it_scrolls(browser, serve):
    """Whether the open view would cover a destination is read where the whole landing
    leaves it, the page's scroll after its bounded block's included: `q` from a panel
    thread, with the page scrolled back to its top, to a choice at the end of a
    bounded block at the page's foot puts the view away."""
    url = serve(BOUNDED_FOOT_PAGE)
    asked = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ready?"},
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "revision": 1,
            "text": "Which way should the rollout go first?",
            "question": True,
        },
    )
    page = open_page(browser, url)
    resized(page, 1280, 900)
    page.evaluate("getSelection().removeAllRanges()")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 2 of 2")
    panel_settled(page, view="thread")
    page.evaluate("document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    expect(page.locator("#bound-ask")).to_be_focused()
    panel_settled(page, open=False)
    scroll_settled(page)
    assert navigation_questions_panel.seen_share(page.locator("#bound-ask")) > 0.99


def test_questions_stays_over_only_the_items_it_lists(browser, serve):
    """Questions stays open over a place `q` reaches, whose card it rings, and gives way
    to one it doesn't list: `t` to a thread at the page's foot, which Questions would
    stand over, puts it away (panel/keys.ts, `clearFor`). Opened by a key, Questions
    stands on its first row, the channel question, so `q` steps on from it to the
    second."""
    url = serve(UNDER_PANEL_PAGE, anchored=[("tail", "The notes go out")])
    page = open_page(browser, url)
    resized(page, 1280, 900)
    questions = page.locator(panel_view("work-list"))
    page.locator("#h").click()
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 2 of 2")
    expect(page.locator("#foot-ask")).to_be_focused()
    expect(questions).to_have_count(1)
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    panel_settled(page, open=False)
    scroll_settled(page)
    assert navigation_questions_panel.seen_share(page.locator("#tail")) > 0.99


FOOT_DRAFT_PAGE = UNDER_PANEL_PAGE.replace(
    "</main>",
    '<lf-group id="mail-ask" label="Right words?"><h2 id="mail-ask-h">Right words?</h2>'
    '<lf-draft id="mail" required><pre>The build is out.</pre></lf-draft></lf-group>'
    "</main>",
)
NO_FOOT_PAGE = re.sub(
    '<p id="tail">.*?</p>',
    "<style>body, main { padding-bottom: 0; margin-bottom: 0 }</style>",
    UNDER_PANEL_PAGE,
)


@pytest.mark.parametrize(
    "engine, html, offer, field, walked",
    [
        ("browser", UNDER_PANEL_PAGE, "Something else", "#notes leaf-text", False),
        ("iphone", NO_FOOT_PAGE, "Something else", "#notes leaf-text", True),
        ("browser", FOOT_DRAFT_PAGE, "Edit", "#mail leaf-text", True),
    ],
    ids=["computer", "phone", "draft"],
)
def test_words_typed_from_questions_are_never_under_its_list(
    request, serve, engine, html, offer, field, walked
):
    """Something else and Edit, on a question's Questions card, put the caret in the
    question's own field. At the page's foot Questions would cover that field, so it
    closes, though it stays open over the question itself, where `q` takes the user.
    Where the page ends at the field, the row would cover it too, so the panel folds."""
    lent = request.getfixturevalue(engine)
    phone = engine == "iphone"
    page = open_page(
        None if phone else lent, serve(html), context=lent if phone else None
    )
    if not phone:
        resized(page, 1280, 900)
    open_questions(page)
    panel_settled(page, view="work-list")
    items = page.locator(".lf-fp-work-item")
    if walked:
        for at in range(items.count()):
            page.keyboard.press("q")
            expect_walk_position(page, f"Question {at + 1} of {items.count()}")
        scroll_settled(page)
        panel_settled(page, view="work-list")
    button = items.last.get_by_role("button", name=offer, exact=True)
    button.tap() if phone else button.click()
    expect(page.locator(field)).to_be_focused()
    page.keyboard.type("Ask again")
    panel_settled(page, open=False)
    scroll_settled(page)
    if html is NO_FOOT_PAGE:
        expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    else:
        assert navigation_questions_panel.seen_share(page.locator(field)) > 0.99


def test_o_presses_the_leaf_and_the_arrows_turn_the_tabbed_view_s_tabs(browser, serve):
    """`o` presses the Leaf icon, which names it, so with a question waiting it still
    opens Threads, and a second `o` puts the view away, leaving the user on the page
    rather than on nothing. ← and → turn the view's tabs round from either end, landing
    on each list as a key opening it lands, or, from the tab strip, on the tab, stepping
    from the tab focus stands on. A tab the view doesn't show names the door that opens
    its list. `g A` opens the agent's list as
    `g Q` opens the user's, and closes it again."""
    page = open_page(browser, serve(QUEUE_PAGE))
    shown = page.locator(".lf-fp-view")
    tab = page.locator('.lf-fp-tab[aria-pressed="true"]')
    on_page = "() => document.activeElement?.closest('main') !== null"
    expect(page.locator(".lf-fp-leaf")).to_have_attribute("aria-keyshortcuts", "o")
    page.locator("#h").click()
    page.keyboard.press("o")
    expect(tab).to_contain_text("Threads")
    for name, route in (
        ("Menu", "menu"),
        ("Questions", "work-list"),
        ("Tasks", "work-list"),
        ("Threads", "threads"),
        ("Menu", "menu"),
        ("Questions", "work-list"),
    ):
        page.keyboard.press("ArrowRight")
        expect(tab).to_contain_text(name)
        expect(shown).to_have_attribute("data-lf-route", route)
        expect(page.locator(f"{PANEL} .lf-fp-tab:focus")).to_have_count(0)
    page.keyboard.press("ArrowLeft")
    expect(tab).to_contain_text("Menu")
    expect(page.get_by_role("combobox", name="Search menu")).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(tab).to_contain_text("Questions")
    page.keyboard.press("o")
    expect(shown).to_have_count(0)
    # Escape's landing, on the page, so Tab goes on from what is read there rather than
    # from the panel's row.
    page.keyboard.press("Tab")
    page.wait_for_function(on_page)
    # A tab pressed keeps the user on it; Tab moves to the next tab, Questions, without
    # turning to it, and → turns to the tab after the one focus stands on.
    page.keyboard.press("o")
    page.locator(".lf-fp-tab", has_text="Menu").click()
    expect(tab).to_contain_text("Menu")
    page.keyboard.press("Tab")
    expect(page.locator(".lf-fp-tab", has_text="Questions")).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(tab).to_contain_text("Tasks")
    expect(tab).to_be_focused()
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")
    expect(tab).to_contain_text("Menu")
    expect(tab).to_be_focused()
    # A tab the view doesn't show names the door that opens its list from anywhere,
    # after the list's name, which its count beside it is no part of.
    page.mouse.move(2, 2)
    page.locator(".lf-fp-tab", has_text="Tasks").hover()
    expect(page.locator(f"{PREVIEW} .lf-preview-keys kbd")).to_have_text(["g", "A"])
    expect(page.locator(f"{PREVIEW} .lf-preview-word")).to_have_text("Tasks")
    page.keyboard.press("g")
    page.keyboard.press("Shift+a")
    expect(tab).to_contain_text("Tasks")
    page.keyboard.press("g")
    page.keyboard.press("Shift+a")
    expect(shown).to_have_count(0)


def test_a_tally_counts_its_regions_questions_and_walks_them(browser, serve):
    """An `lf-tally` counts the questions its region holds, by the rule a queue row's
    mark reads, and leaves out one outside it. Its Next question is `q` within the
    region: a press keeps the user located where they are and steps on, coming round at
    the end, and the walk announces its place among the region's questions. Reached by
    Shift+Tab from a question, through the queue's own rows, Enter counts from that
    question, so the keyboard steps on too. An answer leaves the count once the log
    admits it; with none left the tally says so and hides Next question. One the user
    commented on is the agent's turn, which the tally names instead of calling it the
    user's to answer."""

    def item(key, label):
        return (
            f'<lf-tab id="t-{key}" label="{label}"><lf-group id="{key}-decision" label="Pick the {key}">'
            f'<h2 id="{key}-decision-h">Pick the {key}</h2><lf-options id="{key}">'
            f'<lf-option id="{key}-a">Alpha</lf-option>'
            f'<lf-option id="{key}-b">Beta</lf-option></lf-options></lf-group></lf-tab>'
        )

    page = open_page(
        browser,
        serve(
            leaf_page(
                "A tallied queue",
                '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next>'
                "</lf-tally></p></header>"
                '<lf-group id="outside-decision" label="Outside"><h2 id="outside-decision-h">Outside</h2>'
                '<lf-options id="outside"><lf-option id="outside-a">Out</lf-option>'
                "</lf-options></lf-group>"
                '<lf-tabs id="queue" list="side">'
                + item("first", "First")
                + item("second", "Second")
                + "</lf-tabs>",
            )
        ),
    )
    count = page.locator("#left .lf-tally-count")
    button = page.locator("#left").get_by_role("button", name="Next question")
    first, second = page.locator("#first-decision"), page.locator("#second-decision")
    expect(count).to_have_text("2 left to answer")
    user_color = token_colour(page, "--lf-ok-ink")
    agent_color = token_colour(page, "--lf-accent")
    settled_color = token_colour(page, "--lf-ink-2")
    expect(count).to_have_css("color", user_color)

    # The row opens the question the user reads. Enter its question before deciding: the
    # strip itself precedes every panel in DOM order, but is not the walk's origin.
    page.get_by_role("tab", name="Second", exact=True).click()
    page.keyboard.press("Shift+q")
    expect(second).to_be_focused()
    page.get_by_role("tab", name="Second", exact=True).click()
    page.keyboard.press("q")
    expect(second).to_be_focused()
    with sending(page, "the second item's answer by digit"):
        page.keyboard.press("1")
    round_trip(page)
    expect(count).to_have_text("1 left to answer")
    answer = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event["kind"] == "action"
    )
    assert answer["widget"] == "second"
    button.click()
    expect(first).to_be_focused()
    # Next put the answer out of view in its tab, so the press takes it back and then
    # shows it there.
    with sending(page, "undo the second item's answer after Next"):
        page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    expect(page.locator("#second")).to_be_focused()
    expect(count).to_have_text("2 left to answer")
    assert events_model.read_events(serve.page_dir)[-1]["undoes"] == answer["id"]
    # Leave the next press at the region's start, as on initial arrival.
    page.get_by_role("tab", name="First", exact=True).click()

    def back_to_the_tally():
        for _ in range(30):
            if button.evaluate(
                "button => button === button.getRootNode().activeElement"
            ):
                return
            page.keyboard.press("Shift+Tab")
        raise AssertionError("Shift+Tab never reached Next question")

    button.click()
    expect(first).to_be_focused()
    expect_walk_position(page, "Question 1 of 2 here")
    button.click()
    expect(second).to_be_focused()
    expect_walk_position(page, "Question 2 of 2 here")
    back_to_the_tally()
    page.keyboard.press("Enter")
    expect(first).to_be_focused()
    back_to_the_tally()
    page.keyboard.press("Enter")
    expect(second).to_be_focused()

    with sending(page, "the answer to the second decision"):
        page.locator("#second-decision .lf-pick").first.click()
    round_trip(page)
    expect(count).to_have_text("1 left to answer")
    button.click()
    expect(first).to_be_focused()
    with sending(page, "the answer to the first decision"):
        page.locator("#first-decision .lf-pick").first.click()
    round_trip(page)
    expect(count).to_have_text("All 2 answered")
    expect(count).to_have_css("color", settled_color)
    expect(button).to_have_count(0)
    with sending(page, "undo the first decision's answer"):
        page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    expect(count).to_have_text("1 left to answer")
    expect(count).to_have_css("color", user_color)
    expect(button).to_be_enabled()
    # A comment on the open question hands it to the agent until a reply: the tally and
    # the item's row say so rather than calling it the user's to answer, and Next
    # question hides while nothing waits on the user.
    panel_comment(serve.page_dir, "Why Alpha?", {"element": "first-decision"})
    expect(count).to_have_text("1 waiting on Claude")
    expect(count).to_have_css("color", agent_color)
    expect(page.get_by_role("tab", name="First")).to_have_accessible_description(
        "Waiting on Claude"
    )
    expect(button).to_have_count(0)


def test_repeated_presses_of_a_tally_s_next_question_move_on_one_each(browser, serve):
    """The user pressing Next question with the mouse again and again, without waiting,
    moves on one question a press and comes round at the end. A mouse press leaves no
    question focused, so each press goes on from the last question the walk reached."""
    keys = ("first", "second", "third")
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A tallied queue",
                '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next>'
                '</lf-tally></p></header><section id="queue">'
                + "".join(
                    f'<lf-group id="{key}-decision" label="Pick the {key}">'
                    f'<h2 id="{key}-decision-h">Pick the {key}</h2><lf-options id="{key}">'
                    f'<lf-option id="{key}-a">Alpha</lf-option></lf-options></lf-group>'
                    for key in keys
                )
                + "</section>",
            )
        ),
    )
    button = page.locator("#left").get_by_role("button", name="Next question")
    box = button.bounding_box()
    middle = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    for turn in range(5):
        page.mouse.click(*middle)
        expect(page.locator(f"#{keys[turn % 3]}-decision")).to_be_focused()
        expect_walk_position(page, f"Question {turn % 3 + 1} of 3")
    # Two presses in one task's time are two questions.
    page.mouse.click(*middle, click_count=2)
    expect(page.locator("#first-decision")).to_be_focused()


def test_a_tally_s_widening_count_leaves_next_question_in_place(browser, serve):
    """Next question leads its tally, so a count whose words widen while it shows, as
    when a comment passes one question to the agent, leaves it under the pointer. A
    tally without `next` shows the count alone."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A tallied queue",
                '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next>'
                '</lf-tally></p><p><lf-tally id="plain" for="queue"></lf-tally></p>'
                "</header>"
                '<section id="queue">'
                + "".join(
                    f'<lf-group id="{key}-decision" label="Pick the {key}">'
                    f'<h2 id="{key}-decision-h">Pick the {key}</h2><lf-options id="{key}">'
                    f'<lf-option id="{key}-a">Alpha</lf-option></lf-options></lf-group>'
                    for key in ("first", "second")
                )
                + "</section>",
            )
        ),
    )
    count = page.locator("#left .lf-tally-count")
    button = page.locator("#left").get_by_role("button", name="Next question")
    expect(count).to_have_text("2 left to answer")
    expect(page.locator("#plain .lf-tally-count")).to_have_text("2 left to answer")
    expect(page.locator("#plain").get_by_role("button")).to_have_count(0)
    before, width = button.bounding_box(), count.bounding_box()["width"]

    panel_comment(serve.page_dir, "Why Alpha?", {"element": "first-decision"})
    expect(count).to_have_text("1 left to answer · 1 waiting on Claude")
    assert count.bounding_box()["width"] > width
    assert button.bounding_box() == before


@pytest.mark.parametrize("idle_setup", ["at_rest", "layout_clamp"])
def test_an_idle_q_arrival_paints_in_its_first_frame(browser, serve, idle_setup):
    """`q` to a question already in view moves nothing, so the user is on it in the
    first frame after the press, also once a layout change has clamped the page's
    scroll back to where it stood."""
    page = open_page(browser, serve(QUEUE_PAGE))
    resized(page, 1280, 900)
    if idle_setup == "layout_clamp":
        page.evaluate("""() => {
          const tail = document.createElement('div');
          tail.id = 'temporary-tail';
          tail.style.height = '3000px';
          document.querySelector('main').append(tail);
          window.scrollTo({top: 1000, behavior: 'instant'});
        }""")
        scroll_settled(page)
        page.evaluate("document.querySelector('#temporary-tail').remove()")
        scroll_settled(page)
        assert page.evaluate("scrollY") == 0
    page.locator("#cadence").click()
    page.evaluate("""() => {
      document.addEventListener('keydown', function read(event) {
        if (event.key.toLowerCase() !== 'q') return;
        document.removeEventListener('keydown', read, true);
        requestAnimationFrame(() => {
          window.focusAtFirstFrame = document.activeElement.id;
        });
      }, true);
    }""")
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 1")
    expect(page.locator("#channel-ask")).to_be_focused()
    assert page.evaluate("focusAtFirstFrame") == "channel-ask"


def test_a_q_step_newer_focus_cancels_at_a_thread_claims_no_arrival(browser, serve):
    """`q` arriving at a thread with the panel shut opens it on the page, and the
    opening can wait on the page. Focus the user moves meanwhile cancels the arrival:
    focus stays where they put it and the walk says nothing about the thread."""
    url = serve(QUEUE_PAGE)
    asked = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Weekly?",
            "anchor": {"element": "cadence"},
        },
    )
    question = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "revision": 1,
            "text": "Weekly or daily?",
            "question": True,
        },
    )
    page = open_page(browser, url)
    # Revealing the thread's passage waits for its update, which the test holds.
    revealing.hold_reveal_of(page.locator("#cadence"))

    page.keyboard.press("q")
    revealing.reveal_started.wait(page)
    page.locator(".lf-fp-leaf").focus()
    expect(page.locator(".lf-fp-leaf")).to_be_focused()
    revealing.release_reveal(page)
    revealing.reveal_settled.wait(page)
    rendered(page)

    expect(page.locator(".lf-fp-leaf")).to_be_focused()
    assert walk_position(page) is None
    # The control: the same press left alone arrives and says where.
    page.locator("#h").click()
    page.keyboard.press("q")
    expect_walk_position(page, "Question 1 of 2")
    expect(page.locator(f'.lf-msg[data-lf-event="{question["id"]}"]')).to_be_focused()


def test_going_to_a_question_by_name_says_its_place_in_questions(browser, serve):
    """A press naming one question, as a Page Map row or a deck's arrival does, says
    where it stands in Questions as `q` landing there says it, counting the same list:
    with the first of three questions answered, the third is the second of three, beside
    the proposal still open. An answered question inside that proposal has no place in
    Questions, so it says how it ended rather than the proposal's place, and the
    proposal's place, said a moment before, stands no longer."""
    asks = "".join(
        f"""<lf-group id="ask-{index}" label="Question {index}"><h2>Question {index}</h2>
<lf-options id="pick-{index}">
  <lf-option id="pick-{index}-yes">Yes</lf-option>
  <lf-option id="pick-{index}-no">No</lf-option>
</lf-options></lf-group>"""
        for index in range(1, 4)
    )
    proposal = """<lf-suggestion id="plan"><lf-old><p>The old plan reads this way.</p></lf-old>
<lf-new><p>The new plan reads another way.</p>
<lf-group id="step-ask" label="Keep the new step?"><lf-options id="step">
  <lf-option id="step-keep">Keep it</lf-option>
  <lf-option id="step-drop">Drop it</lf-option>
</lf-options></lf-group></lf-new></lf-suggestion>"""
    page = open_page(
        browser,
        serve(leaf_page("three questions", f"<h1>Questions</h1>{asks}{proposal}")),
    )

    def open_question(id_):
        leaf_commands.go_to_work(page, id_)

    page.keyboard.press("q")
    expect(page.locator("#ask-1")).to_be_focused()
    page.keyboard.press("1")
    expect_questions_answered(page, "1/5")
    page.keyboard.press("Escape")
    open_question("widget:pick-3")
    expect(page.locator("#ask-3")).to_be_focused()
    expect_walk_position(page, "Question 2 of 4")

    page.locator("#step .lf-pick").first.click()
    expect_questions_answered(page, "2/5")
    page.keyboard.press("Escape")
    open_question("widget:plan")
    expect_walk_position(page, "Question 3 of 3")
    open_question("widget:step")
    expect(page.locator("#step-ask")).to_be_focused()
    expect(page.locator(".lf-live")).to_have_text("Answered: Keep it")
    expect_walk_position(page, None)


def test_the_page_s_press_holds_under_a_resting_pointer_until_a_key(browser, serve):
    """While the pointer rests on the panel, a revision that empties Questions leaves
    Next question where the user may be about to press it; their next key, here an arrow
    that scrolls the page and paints nothing in the panel, takes it away."""
    source = leaf_page(
        "One decision",
        '<h1>One decision</h1><lf-group id="only-decision" label="Pick one"><h2 id="only-decision-h">Pick one</h2>'
        '<lf-options id="only">'
        '<lf-option id="first">First</lf-option>'
        '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
    )
    url = serve(source)
    page = open_page(browser, live_url(url))
    press = field_press(page)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    box = page.locator(".lf-fp-field").bounding_box()
    assert box
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    stamp_page(
        serve.page_dir,
        leaf_page("No decisions", "<h1>No decisions remain</h1>"),
        "remove the last question",
    )
    wait_for_revision(page, 2)
    expect_questions(page, 0)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next question")
    page.keyboard.press("ArrowDown")
    expect(press).to_have_count(0)


def test_questions_says_when_a_revision_removes_its_last_question(browser, serve):
    """An empty Questions list says the panel rendered, rather than looking broken."""
    source = leaf_page(
        "One decision",
        '<h1>One decision</h1><lf-group id="only-decision" label="Pick one"><h2 id="only-decision-h">Pick one</h2>'
        '<lf-options id="only">'
        '<lf-option id="first">First</lf-option>'
        '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
    )
    url = serve(source)
    page = open_page(browser, live_url(url))
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    cards = page.locator('.lf-fp-work-item[data-lf-list="user"]')
    expect(cards).to_have_count(1)
    note = page.locator(f"{panel_view('work-list')} .lf-rows-empty")
    expect(note).to_have_count(0)

    stamp_page(
        serve.page_dir,
        leaf_page("No decisions", "<h1>No decisions remain</h1>"),
        "remove the last question",
    )
    wait_for_revision(page, 2)
    expect(cards).to_have_count(0)
    expect(page.locator(PANEL)).to_have_attribute("data-lf-open", "work-list")
    expect(note).to_be_visible()
    expect(note).to_have_text("No questions.")
    # The agent's tab says the same of its list.
    page.locator(".lf-fp-filters button").nth(2).click()
    expect(page.locator(".lf-fp-view .lf-rows-empty")).to_have_text("No tasks.")


# The motion the Leaf icon plays, named by the turn it reaches first
# (panel/leaf-gestures.ts, `MOTIONS`).
LEAF_MOTIONS = {
    "rotate(-12deg) scale(1.15)": "nod",
    "translateX(-3px) rotate(-5deg)": "shake",
    "translateY(-3px) scale(1.14)": "perk",
    "rotate(10deg)": "sway",
    "rotate(180deg) scale(1.15)": "twirl",
    "rotate(14deg) translateX(1px)": "beckon",
}


def test_the_leaf_answers_each_moment_with_its_gesture(browser, serve):
    """The Leaf icon nods at each step of `q`, a second over the one item waiting
    included, though nothing else moves, twirls when the user's answer empties
    Questions, and nods at `q` over the empty list, once each, however often the field
    leaves a notice's words and comes back to them."""
    source = leaf_page(
        "One decision",
        '<h1>One decision</h1><lf-group id="only-decision" label="Pick one"><h2 id="only-decision-h">Pick one</h2>'
        '<lf-options id="only">'
        '<lf-option id="first">First</lf-option>'
        '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
    )
    page = open_page(clocked(browser, native_frames=True), serve(source))
    page.evaluate(
        """() => {
          window.__lfLeaf = [];
          const animate = Element.prototype.animate;
          Element.prototype.animate = function (keyframes, options) {
            if (this.matches('.lf-fp-leaf > svg'))
              window.__lfLeaf.push(keyframes[1].transform);
            return animate.call(this, keyframes, options);
          };
        }"""
    )

    def gestures(count):
        page.wait_for_function(f"() => window.__lfLeaf.length >= {count}")
        return [LEAF_MOTIONS[turn] for turn in page.evaluate("() => window.__lfLeaf")]

    page.keyboard.press("q")
    expect(page.locator("#only-decision")).to_be_focused()
    assert gestures(1) == ["nod"]
    page.keyboard.press("q")
    assert gestures(2) == ["nod", "nod"]

    page.keyboard.press("Tab")
    expect(page.locator("#only .lf-pick").first).to_be_focused()
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("1")
    holding(page, held, 1, "the option answer")
    rendered(page)
    # Freeze the timer before the server answer lands so a slow host cannot expire the
    # 1.2 s dwell.
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    # Emptying Questions signals on the Leaf icon (green check-pulse + twirl)
    # rather than floating a peek pill or queueing a passing notice in the row.
    expect(page.locator(".lf-fp-peek")).to_be_hidden()
    expect(page.locator(".lf-fp-leaf")).to_have_attribute("data-lf-cleared", "")
    expect(page.locator('.lf-fp-badge > svg[data-lf-icon="check"]')).to_be_visible()
    assert gestures(3) == ["nod", "nod", "twirl"]
    page.clock.run_for(1200)
    expect(page.locator(".lf-fp-leaf")).not_to_have_attribute("data-lf-cleared", "")
    expect(page.locator(".lf-fp-badge")).to_be_hidden()
    # Advance past the answering-step hold (`NOTICE_MS = 4000`) so any queued
    # background "No questions" notice would have surfaced in the row.
    page.clock.run_for(4000)
    expect(page.locator(".lf-fp-field leaf-text")).not_to_have_attribute(
        "data-lf-says", "notice"
    )
    expect_panel_says(page, "No questions", says=False)
    page.clock.resume()

    page.keyboard.press("q")
    expect_panel_says(page, "No questions")
    assert gestures(4) == ["nod", "nod", "twirl", "nod"]

    # The field says the selected words, then the notice's again once they go.
    page.locator("h1").select_text()
    expect_panel_says(page, "One decision")
    page.evaluate("() => getSelection().removeAllRanges()")
    expect_panel_says(page, "One decision", says=False)
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    assert gestures(4) == ["nod", "nod", "twirl", "nod"]


def test_emptying_questions_pulses_seated_leaf_without_peek_and_clears_on_undo(
    browser, serve
):
    """On a page with a seated `<lf-leaf-icon>`, answering the last waiting item
    shows the brief green check-pulse on the Leaf icon without opening `.lf-fp-peek`,
    and undoing removes the cleared check immediately so it never sits beside the
    count."""
    source = leaf_page(
        "Seated Leaf icon",
        '<header><lf-leaf-icon id="seat"></lf-leaf-icon></header>'
        '<lf-group id="only-decision" label="Pick one">'
        '<h2 id="only-decision-h">Pick one</h2>'
        '<lf-options id="only" closed>'
        '<lf-option id="first">First</lf-option>'
        '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
    )
    page = open_page(clocked(browser, native_frames=True), serve(source))
    leaf = page.locator("#seat .lf-fp-leaf[data-lf-seated]")
    expect(leaf.locator(".lf-fp-badge")).to_have_text("1")
    page.evaluate(
        """() => {
          window.__lfSpoken = [];
          const live = document.querySelector('.lf-live');
          new MutationObserver(() => {
            const text = live.textContent.trim();
            if (text) window.__lfSpoken.push(text);
          }).observe(live, { childList: true, subtree: true });
        }"""
    )

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.locator("#first").click()
    holding(page, held, 1, "the option answer")
    rendered(page)
    # Freeze the timer before the server answer lands so a slow host cannot expire the
    # 1.2 s dwell before Undo runs.
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    expect(page.locator(".lf-fp-peek")).to_be_hidden()
    expect(leaf).to_have_attribute("data-lf-cleared", "")
    expect(leaf.locator('.lf-fp-badge > svg[data-lf-icon="check"]')).to_be_visible()
    expect(leaf.locator(".lf-fp-badge")).to_have_text("")
    page.clock.run_for(100)
    page.wait_for_function("() => window.__lfSpoken.includes('No questions')")

    # Undoing before the 1200 ms dwell expires brings the count back immediately and
    # drops the cleared check so it never sits beside the count.
    expect(leaf).to_have_attribute("data-lf-cleared", "")
    page.keyboard.press("ControlOrMeta+z")
    expect(leaf.locator(".lf-fp-badge")).to_have_text("1")
    expect(leaf).not_to_have_attribute("data-lf-cleared", "")
    expect(leaf.locator('.lf-fp-badge > svg[data-lf-icon="check"]')).to_have_count(0)
    page.clock.resume()


def test_q_lands_what_it_reaches_above_the_open_questions_view(browser, serve):
    """With Questions open, `q` lands a suggestion the view would cover above the view,
    since every landing clears the panel's whole box rather than its row alone
    (dom/geometry.js, `footCover`). The suggestion ends a paragraph whose start the
    arrival aligns, as the feature gallery's "A pencil is useful too." does; the asks
    after it fill the list, so the view stands most of the window tall. Opened by a
    key, Questions stands on its first row, the suggestion, so `q` steps on to the first
    ask and `Shift+q` walks back to the suggestion."""
    filler = "".join(f"<p>Paragraph {n} of the release notes.</p>" for n in range(30))
    asks = "".join(
        f'<lf-group id="ask-{n}" label="Question {n}"><h2 id="ask-{n}-h">Question {n}</h2><lf-options id="pick-{n}">'
        f'<lf-option id="yes-{n}">Yes</lf-option><lf-option id="no-{n}">No</lf-option>'
        "</lf-options></lf-group>"
        for n in range(10)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Suggestions",
                f"<h1>Suggestions</h1>{filler}"
                '<p id="forms">'
                + "".join(f"Line {n} of the packing list.<br>" for n in range(8))
                + 'Bring a notebook.<lf-suggestion id="insert"><lf-new> A pencil is '
                "useful too.</lf-new></lf-suggestion></p>"
                f"{filler}{asks}",
            )
        ),
    )
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    card = page.locator(".lf-fp-card")
    suggestion = page.locator("#insert")
    page.keyboard.press("q")
    expect(page.locator("#ask-0")).to_be_focused()
    page.keyboard.press("Shift+q")
    expect(suggestion).to_be_focused()
    scroll_settled(page)
    box = suggestion.bounding_box()
    assert box["y"] >= 0
    assert box["y"] + box["height"] <= card.bounding_box()["y"]
