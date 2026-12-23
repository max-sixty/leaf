"""Where a thread about a passage opens: beside its passage as a card, or in the floating
panel once the user chose the panel with a card's Open in panel, until the panel's Show
on page chooses cards again (records/thread/threads-in-panel.js; the rule is
records/thread/destination.js's)."""

import pytest
from in_page import focus
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    SEAT,
    SEATED_QUESTION_PAGE,
    panel_comment,
)
from render_cases_navigation import compose
from render_harness import (
    comment_note,
    leaf_page,
    open_page,
    open_threads,
    rendered,
    resized,
    round_trip,
    scroll_settled,
    sending,
    told,
    undo,
    word_point,
    write,
)

from browser.navigation.test_reading_place import ITEMS_LAYER, ITEMS_WIDGETS
from browser.threads import (
    PANEL_NEWS,
    PANEL_REPLY,
    SEAT_WORDS,
    append_agent_reply,
    open_panel_thread,
    seated_page,
    summarize_thread,
)
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import (
    PANEL,
    PANEL_THREAD,
    panel_tab,
    panel_view,
)
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

FILLER = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(40))
SECTIONS = ("near", "mid", "far")


def threads_page(serve):
    """A page with a thread on the words of each of three sections far apart, and their
    ids."""
    url = serve(
        leaf_page(
            "Where threads open",
            "<h1>Where threads open</h1>"
            + FILLER.join(
                f"<section id={name}><p>The question about the {name} section.</p>"
                "</section>"
                for name in SECTIONS
            )
            + FILLER,
        )
    )
    roots = {
        name: panel_comment(
            serve.page_dir,
            f"About {name}?",
            {"element": name, "quote": f"question about the {name}"},
        )
        for name in SECTIONS
    }
    return url, roots


def test_open_in_panel_and_show_on_page_choose_where_threads_open(browser, serve):
    """A card's Open in panel chooses the panel for the threads the user opens after it,
    by `t`, a press on their words or a row of Threads, until the panel's Show on page
    chooses cards again, and `p` presses whichever of the two the thread shows. A walk
    into the panel brings the thread's passage into view clear of the panel, and a
    press on words the user sees leaves the page where it stands. The choice lasts for
    the tab, across a reload."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")

    def card(name):
        return cards.locator(f'.lf-page-thread[data-lf-thread="{roots[name]}"]')

    def view(name):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[name]}"]')

    page.keyboard.press("t")
    expect(card("near")).to_be_focused()
    cards.get_by_role("button", name="Open in panel", exact=True).click()
    # The click lands on the thread, where `t` walks on.
    expect(view("near")).to_be_focused()
    expect(cards).to_be_hidden()

    page.keyboard.press("t")
    expect(view("mid")).to_be_focused()
    expect(cards).to_be_hidden()
    scroll_settled(page)
    words = page.locator("#mid p")
    expect(words).to_be_in_viewport()
    said, stood = words.bounding_box(), page.locator(PANEL).bounding_box()
    assert (
        said["y"] + said["height"] <= stood["y"]
        or said["y"] >= stood["y"] + stood["height"]
    ), "the passage stands clear of the panel"

    page.locator("#far").scroll_into_view_if_needed()
    scroll_settled(page)
    before = page.evaluate("scrollY")
    point = word_point(page.locator("#far p"), "question")
    page.mouse.click(point["x"], point["y"])
    expect(view("far")).to_be_visible()
    expect(cards).to_be_hidden()
    scroll_settled(page)
    assert page.evaluate("scrollY") == before

    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    open_threads(page)
    page.locator(
        f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{roots["near"]}"]'
    ).click()
    expect(view("near")).to_be_visible()
    expect(cards).to_be_hidden()

    page.reload()
    wait_until_ready(page)
    # The reload returns the user to the reply the row's press put them in (records/history.js),
    # which Escape leaves for its thread, where `t` walks on.
    expect(page.locator(PANEL_REPLY)).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("t")
    expect(page.locator(PANEL_THREAD)).to_be_focused()
    expect(cards).to_be_hidden()

    shown = page.locator(PANEL_THREAD).get_attribute("data-lf-thread")
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(cards.locator(f'.lf-page-thread[data-lf-thread="{shown}"]')).to_be_visible()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    page.keyboard.press("t")
    expect(cards.locator(".lf-page-thread")).to_be_focused()
    walked = cards.locator(".lf-page-thread").get_attribute("data-lf-thread")
    assert walked != shown

    page.keyboard.press("p")
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{walked}"]')).to_be_focused()
    expect(cards).to_be_hidden()
    page.keyboard.press("p")
    expect(cards.locator(f'.lf-page-thread[data-lf-thread="{walked}"]')).to_be_focused()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_a_narrow_window_puts_threads_in_the_panel_and_keeps_the_choice(browser, serve):
    """On a window too narrow for cards every thread opens in the panel, whatever the
    user chose, and Show on page there goes to the passage and chooses nothing. A window
    widening leaves a thread in the panel under the panel's choice."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    cards = page.locator(".lf-margin-preview")

    def view(name):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[name]}"]')

    resized(page, 600, 900)
    page.keyboard.press("t")
    expect(view("near")).to_be_focused()
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    resized(page, 1440, 900)
    page.keyboard.press("t")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{roots["near"]}"]')
    expect(card).to_be_focused()

    cards.get_by_role("button", name="Open in panel", exact=True).click()
    expect(view("near")).to_be_visible()
    resized(page, 600, 900)
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    # Show on page left the user at the thread's place, so `t` arrives at it first.
    page.keyboard.press("t")
    expect(view("near")).to_be_focused()
    page.keyboard.press("t")
    expect(view("mid")).to_be_focused()
    resized(page, 1440, 900)
    expect(view("mid")).to_be_visible()
    expect(cards).to_be_hidden()


def test_resuming_a_reply_the_panel_holds_for_a_narrow_window_leaves_it_owed_back(
    browser, serve
):
    """Resume writing a reply in a thread the panel holds only because the window is
    too narrow for its card goes on in the panel, where the thread stands, and leaves
    the reason Leaf put it there: a window that widens once the user has left the panel
    gives the thread back to its card, the reply with it."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 600, 900)
    page.keyboard.press("t")
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["near"]}"]')
    expect(view).to_be_focused()
    reply = page.locator(PANEL_REPLY)
    write(reply, "Half a thought")
    page.keyboard.press("Escape")
    expect(reply).not_to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(reply).to_be_focused()
    focus.release_focus(page)
    resized(page, 1440, 900)
    card = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{roots["near"]}"]'
    )
    expect(card.locator(".lf-thread-reply leaf-text")).to_have_js_property(
        "value", "Half a thought"
    )
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_a_walk_into_the_panel_draws_the_widget_part_its_thread_is_on(browser, serve):
    """With the panel chosen, a walk to a thread about a part of a widget that the
    widget isn't drawing asks the widget to draw it (`WidgetReveal`), as a walk to the
    thread's card does, rather than bringing the widget into view with the part still
    undrawn."""
    url = serve(
        leaf_page(
            "Items",
            "<h1>Items</h1><div style='height:1200px'></div>"
            "<lf-items id='items'></lf-items><div style='height:1600px'></div>",
        ),
        layer_registry=ITEMS_LAYER,
        layer_widgets=ITEMS_WIDGETS,
    )
    root = panel_comment(
        serve.page_dir, "About item b?", {"element": "items", "datum": "b/2"}
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    page.keyboard.press("t")
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_focused()
    expect(page.locator('#items [data-item="b"][data-part="2"]')).to_have_count(1)


def test_undo_returns_a_seated_thread_where_the_user_chose(browser, serve):
    """With the panel chosen, taking back a Resolve made in the panel's view of a thread
    a widget also seats on the page opens the thread in the panel again, where the user
    reads threads, though its seat shows it too, rather than leaving the panel on the
    thread the Resolve moved on to."""
    filler = "".join(f"<p>Filler {n}. " + "Words. " * 30 + "</p>" for n in range(12))
    url = serve(SEATED_QUESTION_PAGE.replace("</main>", filler + "</main>"))
    seated = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "These jobs can share one visit.",
        },
    )["id"]
    panel_comment(serve.page_dir, "Is the plan ready?")
    page = open_page(browser, url)
    resized(page, 1920, 900)
    view = open_panel_thread(page, seated)
    expect(page.locator(f"#jobs {SEAT} .lf-page-thread")).to_be_visible()
    page.keyboard.press("Escape")
    expect(view).to_be_focused()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(view).to_have_count(0)
    undo(page)
    round_trip(page)
    expect(view).to_be_focused()


def test_a_click_on_either_switch_offers_its_way_back(browser, serve):
    """A click on Open in panel or Show on page lands on the thread, where the panel's
    field shows the notice saying the choice lasts, with the press that switches back.
    That press moves the thread the notice was raised for, though pressing it takes the
    user out of the thread, and makes the choice either way."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{roots["near"]}"]')
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["near"]}"]')
    back = page.locator(".lf-fp-field .lf-compose-press")

    page.keyboard.press("t")
    expect(card).to_be_focused()
    cards.get_by_role("button", name="Open in panel", exact=True).click()
    expect(view).to_be_focused()
    expect(back).to_contain_text("Show on page")
    back.click()
    expect(card).to_be_focused()
    expect(back).to_contain_text("Open in panel")
    back.click()
    expect(view).to_be_focused()

    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(card).to_be_focused()
    expect(back).to_contain_text("Open in panel")
    back.click()
    expect(view).to_be_focused()
    expect(cards).to_be_hidden()
    page.keyboard.press("t")
    expect(
        page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["mid"]}"]')
    ).to_be_focused()


def test_a_press_on_words_opens_the_panel_clear_of_them(browser, serve):
    """With the panel chosen, a press on a passage's words low in the window opens its
    thread clear of them, at the window's top, and leaves the page where it is."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    words = page.locator("#mid p")
    words.evaluate(
        "p => scrollBy({top: p.getBoundingClientRect().top - innerHeight + 90,"
        " behavior: 'instant'})"
    )
    scroll_settled(page)
    before = page.evaluate("scrollY")
    point = word_point(words, "question")
    page.mouse.click(point["x"], point["y"])
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["mid"]}"]')
    expect(view).to_be_visible()
    scroll_settled(page)
    assert page.evaluate("scrollY") == before
    card = page.locator(".lf-fp-card").bounding_box()
    assert card["y"] + card["height"] <= words.bounding_box()["y"], card


def test_a_thread_on_a_line_in_a_scroller_of_its_own_opens_clear_of_the_line(
    browser, serve
):
    """`t` to a line a pane has scrolled out of sight brings the line to the pane's foot,
    and the thread, taller than half the window, stands clear of it there."""
    lines = "".join(f"<p id='q{n}'>Entry {n} of the log.</p>" for n in range(40))
    url = serve(
        leaf_page("Log", f"<div style='height: 330px; overflow: auto'>{lines}</div>")
    )
    root = panel_comment(serve.page_dir, "About the log", {"element": "q30"})
    append_agent_reply(serve.page_dir, root, "The door opened twice. " * 200)
    page = open_page(browser, url)
    resized(page, 1280, 800)
    threads_in_panel.choose(page)
    page.keyboard.press("t")
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
    scroll_settled(page)
    line = page.locator("#q30").bounding_box()
    card = page.locator(".lf-fp-card").bounding_box()
    assert (
        line["y"] >= card["y"] + card["height"]
        or line["y"] + line["height"] <= card["y"]
    ), (line, card)


def test_p_moves_a_thread_whose_reply_holds_words_the_user_left(browser, serve):
    """`p` lands on the thread it moves, even where its reply holds words the user
    stopped writing, so a second `p` moves it back rather than typing a letter into
    them."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{roots["near"]}"]')
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["near"]}"]')
    page.keyboard.press("t")
    expect(card).to_be_focused()
    reply = card.locator(".lf-thread-reply leaf-text")
    reply.click()
    page.keyboard.type("Halfway through a reply")
    page.keyboard.press("Escape")
    expect(card).to_be_focused()

    page.keyboard.press("p")
    expect(view).to_be_focused()
    page.keyboard.press("p")
    expect(card).to_be_focused()
    expect(reply).to_have_js_property("value", "Halfway through a reply")


def test_a_move_while_writing_keeps_the_caret_in_the_reply(browser, serve):
    """A click on Open in panel while the user writes in the card's reply carries the
    reply to the panel with its words and selection, and the caret stays in it, so
    they go on writing."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{roots["near"]}"]')
    page.keyboard.press("t")
    expect(card).to_be_focused()
    card.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.type("Halfway through a reply")
    for _ in range(3):
        page.keyboard.press("Shift+ArrowLeft")
    cards.get_by_role("button", name="Open in panel", exact=True).click()
    field = page.locator('.lf-fp-field leaf-text[name="reply"]')
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Halfway through a reply")
    assert field.evaluate("f => [f.selectionStart, f.selectionEnd]") == [20, 23]


def test_reopening_a_thread_on_the_element_read_moves_nothing(browser, serve):
    """With the panel chosen, reopening from Threads the thread on an element taller
    than the window, while reading inside it, moves nothing, since the landing of its
    passage finds it already shown. The press is one Back step, as every Threads row's
    is, since it lands the user in a thread they weren't in."""
    paragraphs = "".join(
        f"<p>Tall paragraph {n}. " + "Words. " * 40 + "</p>" for n in range(30)
    )
    url = serve(
        leaf_page(
            "Tall section",
            f"<h1>Tall section</h1>{FILLER}<section id='tall'>{paragraphs}</section>{FILLER}",
        )
    )
    root = panel_comment(serve.page_dir, "About the tall section?", {"element": "tall"})
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    page.locator("#tall p").nth(15).evaluate(
        "p => p.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    scroll_settled(page)
    top, entries = page.evaluate("[scrollY, history.length]")
    open_threads(page)
    page.locator(f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{root}"]').click()
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
    scroll_settled(page)
    page.wait_for_function("navigation.transition === null")
    assert page.evaluate("[scrollY, history.length]") == [top, entries + 1]


def test_t_on_a_single_panel_thread_stays_put_without_remounting_or_pushing_history(
    browser, serve
):
    """On a narrow viewport where the only open anchored thread stands in the floating
    panel, pressing `t` stays put: the panel view is neither torn down nor re-animated,
    no duplicate history entry is pushed, and the panel's pips still show the one
    thread."""
    url = serve(
        leaf_page(
            "Single thread",
            f"<h1>Single thread</h1>{FILLER}"
            "<section id='only'><p>The single discussed passage.</p></section>"
            f"{FILLER}",
        )
    )
    root = panel_comment(
        serve.page_dir,
        "Only question?",
        {"element": "only", "quote": "single discussed passage"},
    )
    page = open_page(browser, url)
    resized(page, 600, 996)
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    page.keyboard.press("t")
    expect(view).to_be_focused()
    scroll_settled(page)
    page.wait_for_function("navigation.transition === null")

    page.evaluate(
        """() => {
        window.__beforeView = document.querySelector(".lf-fp-view");
        window.__beforeHistory = history.length;
        window.__historyCalls = [];
        window.__viewAnimations = [];
        for (const fn of ["pushState", "replaceState"]) {
          const orig = history[fn].bind(history);
          history[fn] = (...args) => {
            window.__historyCalls.push([fn, String(args[2] ?? "")]);
            return orig(...args);
          };
        }
        const origAnimate = Element.prototype.animate;
        Element.prototype.animate = function(kf, opts) {
          if (this.classList?.contains("lf-fp-view")) {
            window.__viewAnimations.push(kf);
          }
          return origAnimate.call(this, kf, opts);
        };
      }"""
    )

    page.keyboard.press("t")
    rendered(page)

    expect(view).to_be_focused()
    expect(page.locator(".lf-fp-field .lf-stops")).to_have_attribute(
        "aria-label", "Thread 1 of 1"
    )
    result = page.evaluate(
        """() => ({
        sameNode: document.querySelector(".lf-fp-view") === window.__beforeView,
        historyDelta: history.length - window.__beforeHistory,
        historyCalls: window.__historyCalls,
        viewAnimations: window.__viewAnimations,
      })"""
    )
    assert result["sameNode"] is True
    assert result["historyDelta"] == 0
    assert result["historyCalls"] == []
    assert result["viewAnimations"] == []


def test_t_on_narrow_viewport_switches_threads_directly_and_chains_rapid_presses(
    browser, serve
):
    """On a narrow viewport where anchored threads fall back to the floating panel,
    pressing `t` transitions directly to the next thread without closing the panel in
    between, and two rapid `t` presses step across two threads instead of dropping a
    press or bouncing back."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 600, 996)

    def view(name):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[name]}"]')

    page.keyboard.press("t")
    expect(view("near")).to_be_focused()
    scroll_settled(page)

    page.evaluate(
        """() => {
        window.__replacedUrls = [];
        const orig = history.replaceState.bind(history);
        history.replaceState = (...args) => {
          window.__replacedUrls.push(String(args[2] ?? ""));
          return orig(...args);
        };
      }"""
    )
    page.keyboard.press("t")
    expect(view("mid")).to_be_focused()
    scroll_settled(page)
    replaced = page.evaluate("window.__replacedUrls")
    assert all("thread=" in entry for entry in replaced), (
        f"panel closed to empty URL mid-transition: {replaced}"
    )

    page.keyboard.press("Shift+t")
    expect(view("near")).to_be_focused()
    scroll_settled(page)

    # Two back-to-back presses without waiting for the first arrival to settle.
    page.keyboard.press("t")
    page.keyboard.press("t")
    expect(view("far")).to_be_focused()


def leave_half_written(page):
    """Leave a comment half written, put away with Escape, between the first section and
    the second."""
    compose(page, "p:text-is('Filler paragraph 5.') >> nth=0", "Half a comment")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-response-control")).to_have_count(0)
    page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    page.locator("h1").click()


def test_t_onto_a_half_written_comment_leaves_the_panel_s_thread(browser, serve):
    """`t` from a thread in the panel, its reply half written, to a comment the user left
    half written takes the thread's view away as it stands them on the comment's box, so
    their typing has one place to go. Both keep their words, and the walk still opens
    the thread in the panel."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    leave_half_written(page)
    page.keyboard.press("t")
    page.locator(".lf-margin-preview").get_by_role(
        "button", name="Open in panel", exact=True
    ).click()
    near = page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots["near"]}"]')
    expect(near).to_be_focused()
    page.keyboard.press("c")
    write(page.locator(PANEL_REPLY), "Half a reply")
    page.keyboard.press("Escape")
    expect(near).to_be_focused()

    box = page.locator(".lf-anchored-comment-box .lf-compose-field")
    page.keyboard.press("t")
    expect(box).to_be_focused()
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    page.keyboard.press("c")
    page.keyboard.type(", finished")
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "Half a comment, finished"
    )

    # The page still stands at its top, so the walk starts there again.
    page.keyboard.press("Escape")
    page.keyboard.press("t")
    expect(near).to_be_focused()
    expect(page.locator(PANEL_REPLY)).to_have_js_property("value", "Half a reply")


@pytest.mark.parametrize("opened", ["from Threads", "from On Me", "by t"])
def test_resolve_in_the_panel_opens_the_thread_t_would(browser, serve, opened):
    """Each Resolve in the panel moves the user on to the next open thread in the walk's
    order, the page's: round from the last to the first, through both threads of one
    passage and past a half-written comment, whether they opened the thread from Threads
    or On Me or walked to it. With none left it goes back to Threads."""
    url = serve(
        leaf_page(
            "Resolving through the page",
            "<h1>Resolving through the page</h1>"
            + FILLER.join(
                f"<section id={name}><p>The question about the {name} section.</p>"
                "</section>"
                for name in SECTIONS
            ),
        )
    )
    # Neither the order these were written in nor its reverse is the page's.
    roots = {
        name: panel_comment(
            serve.page_dir,
            f"About {name}?",
            {
                "element": name.split()[0],
                "quote": f"question about the {name.split()[0]}",
            },
            author="agent" if name == "far" else "user",
            question=name == "far",
        )
        for name in ("near", "mid", "far", "near again")
    }
    page = open_page(browser, url)
    leave_half_written(page)

    def view(name):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[name]}"]')

    page.keyboard.press("t")
    page.locator(".lf-margin-preview").get_by_role(
        "button", name="Open in panel", exact=True
    ).click()
    expect(view("near")).to_be_focused()
    if opened == "by t":
        page.keyboard.press("Shift+t")
    else:
        page.keyboard.press("Escape")
        open_threads(page)
        if opened == "from On Me":
            panel_tab(page, "On Me").click()
            page.locator(".lf-fp-on-head .lf-fp-reply").click()
        else:
            page.locator(
                f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{roots["far"]}"]'
            ).click()
        expect(page.locator(PANEL_REPLY)).to_be_focused()
        page.keyboard.press("Escape")
    expect(view("far")).to_be_focused()

    for name in ("near", "near again", "mid"):
        with sending(page, "the resolve that moves on"):
            page.keyboard.press("r")
        expect(view(name)).to_be_focused()
    with sending(page, "the last resolve"):
        page.keyboard.press("r")
    expect(page.locator(panel_view("threads"))).to_be_visible()


def test_general_threads_chain_rapid_t_and_resume_after_escape(browser, serve):
    """Rapid `t` presses across general threads advance through every press instead of
    dropping steps, and pressing `Escape` then `t` returns to the general thread just
    left rather than jumping back to the first."""
    url = serve(leaf_page("General threads", f"<h1>General threads</h1>{FILLER}"))
    roots = [
        panel_comment(serve.page_dir, f"General question {i}?") for i in range(1, 4)
    ]
    page = open_page(browser, url)
    resized(page, 1440, 900)

    def view(index):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[index]}"]')

    page.keyboard.press("t")
    expect(view(0)).to_be_focused()

    # Rapid double-t from thread 1 advances directly to thread 3.
    page.keyboard.press("t")
    page.keyboard.press("t")
    expect(view(2)).to_be_focused()

    # Move to thread 2, close with Escape, then press t: returns to thread 2 even if
    # scroll anchoring shifts scrollY from content inserted above the viewport.
    page.evaluate("scrollTo({top: 600, behavior: 'instant'})")
    scroll_settled(page)
    page.keyboard.press("t")
    expect(view(0)).to_be_focused()
    page.keyboard.press("t")
    expect(view(1)).to_be_focused()
    page.keyboard.press("Escape")
    expect(view(1)).to_have_count(0)
    before_scroll = page.evaluate("scrollY")
    page.evaluate(
        """() => {
        const p = document.createElement("p");
        p.style.height = "60px";
        p.textContent = "Inserted above viewport.";
        document.querySelector("main").prepend(p);
      }"""
    )
    rendered(page)
    assert page.evaluate("scrollY") > before_scroll
    page.keyboard.press("t")
    expect(view(1)).to_be_focused()

    # Peeking into the Threads list after Escape and pressing Escape out of it still
    # preserves the parked thread so `t` resumes at thread 2 rather than thread 1.
    page.keyboard.press("Escape")
    expect(view(1)).to_have_count(0)
    open_threads(page)
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("threads"))).to_have_count(0)
    page.keyboard.press("t")
    expect(view(1)).to_be_focused()


def test_rapid_m_presses_chain_across_panel_threads_on_narrow_viewport(browser, serve):
    """On a narrow viewport where On Me's thread questions open in the floating panel,
    pressing `m` twice rapidly steps through both presses onto the third thread instead
    of dropping a step or bouncing back."""
    url, roots = threads_page(serve)
    for name in SECTIONS:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Agent",
                "parent": roots[name],
                "responds": roots[name],
                "revision": 1,
                "text": f"Follow-up question on {name}?",
                "question": True,
            },
        )
    page = open_page(browser, url)
    resized(page, 600, 996)

    def view(name):
        return page.locator(f'{PANEL_THREAD}[data-lf-thread="{roots[name]}"]')

    page.keyboard.press("m")
    expect(view("near")).to_be_visible()
    scroll_settled(page)

    page.keyboard.press("m")
    page.keyboard.press("m")
    expect(view("far")).to_be_visible()


def test_a_reply_carries_its_caret_and_undo_history_to_the_next_box(browser, serve):
    """A reply's words, caret and undo history go on in the next box its thread draws,
    as a margin card's thread opens in the panel."""
    url = serve(leaf_page("Carry", '<h1>Plan</h1><p id="para">Combine the jobs.</p>'))
    root = panel_comment(
        serve.page_dir, "Please combine the jobs.", {"element": "para"}
    )
    page = open_page(browser, url)
    comment_note(page, "#para").press("Enter")
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    box = card.locator("leaf-text")
    box.click()
    page.keyboard.type("Keep this")
    box.press("End")
    page.keyboard.type(" reply")
    for _ in range(6):
        page.keyboard.press("ArrowLeft")
    caret = box.evaluate("field => [field.selectionStart, field.selectionEnd]")
    assert caret == [9, 9]
    page.locator(".lf-margin-preview-expand").click()
    reply = page.locator(PANEL_REPLY)
    expect(reply).to_be_focused()
    assert reply.evaluate("field => field.value") == "Keep this reply"
    assert (
        reply.evaluate("field => [field.selectionStart, field.selectionEnd]") == caret
    )
    # The history came along: undo takes back what was typed in the card.
    page.keyboard.press("ControlOrMeta+z")
    assert reply.evaluate("field => field.value") != "Keep this reply"


def test_a_summary_the_user_opened_stays_open_across_moves(browser, serve):
    """A summary the user opened in a thread's card stands open in the panel once the
    thread moves there, and in the card again once it moves back: the fold is the
    thread's, not the surface's (records/thread/card.ts, the header)."""
    url, roots = threads_page(serve)
    root = roots["near"]
    folded = [
        append_agent_reply(serve.page_dir, root, f"Folded {n}.") for n in range(3)
    ]
    append_agent_reply(serve.page_dir, root, "Later.")
    summarize_thread(
        serve.page_dir, folded[0]["id"], folded[-1]["id"], "The first three, in short."
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    page.keyboard.press("t")
    expect(card).to_be_focused()
    fold = card.locator(".lf-summary-expand")
    expect(fold).to_have_attribute("aria-expanded", "false")
    fold.click()
    expect(fold).to_have_attribute("aria-expanded", "true")

    cards.get_by_role("button", name="Open in panel", exact=True).click()
    expect(view.locator(".lf-summary-expand")).to_have_attribute(
        "aria-expanded", "true"
    )
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(card.locator(".lf-summary-expand")).to_have_attribute(
        "aria-expanded", "true"
    )


def test_show_on_page_while_writing_carries_the_reply_back_whole(browser, serve):
    """Show on page while the user writes the panel's reply carries the reply back to
    the thread's card with its words, selection and undo history, and the user with
    it."""
    url, roots = threads_page(serve)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cards = page.locator(".lf-margin-preview")
    card = cards.locator(f'.lf-page-thread[data-lf-thread="{roots["near"]}"]')
    page.keyboard.press("t")
    expect(card).to_be_focused()
    cards.get_by_role("button", name="Open in panel", exact=True).click()
    field = page.locator(PANEL_REPLY)
    field.click()
    page.keyboard.type("Written in the panel")
    for _ in range(5):
        page.keyboard.press("Shift+ArrowLeft")

    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    reply = card.locator(".lf-thread-reply leaf-text")
    expect(reply).to_have_js_property("value", "Written in the panel")
    assert reply.evaluate("f => [f.selectionStart, f.selectionEnd]") == [15, 20]
    expect(reply).to_be_focused()
    page.keyboard.press("ControlOrMeta+z")
    assert reply.evaluate("f => f.value") != "Written in the panel"


@pytest.mark.parametrize("first", ["news", "scroll"])
def test_a_seat_scrolled_away_leaves_the_panel_holding_its_news(browser, serve, first):
    """A thread seated on the page and open in the panel, the user writing its reply
    there: an edit that would move the panel's messages waits behind the panel's notice,
    whether the seat scrolls off screen after the edit arrives or before. Each place
    drawing the thread holds for what its own reader sees, so the seat leaving the
    window shows the edit there and leaves the panel's hold standing
    (records/thread/held-news.ts, `placesAtom`)."""
    url, host = seated_page(serve, "task")
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Opening remark. " + SEAT_WORDS,
            "anchor": {"element": host[1:]},
        },
    )["id"]
    answer = append_agent_reply(serve.page_dir, root, "A short answer.")["id"]
    page = open_page(browser, url)
    resized(page, 1920, 900)
    seat = page.locator(f'{host} .lf-page-thread[data-lf-thread="{root}"]')
    view = open_panel_thread(page, root)
    seat.scroll_into_view_if_needed()
    scroll_settled(page)
    page.locator(PANEL_REPLY).click()
    page.keyboard.type("Half a thought")
    words = view.locator(f'[data-lf-event="{answer}"] .lf-msg-text')
    expect(words).to_have_text("A short answer.")
    before = words.evaluate("node => node.getBoundingClientRect().top")

    def scroll_seat_away():
        page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
        scroll_settled(page)
        assert seat.evaluate("node => node.getBoundingClientRect().top") > 900

    if first == "scroll":
        scroll_seat_away()
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "message": answer,
            "text": "A much longer edited answer. " * 25,
        },
    )
    told(page)
    if first == "news":
        rendered(page)
        expect(seat.locator(".lf-thread-news")).to_be_visible()
        scroll_seat_away()
    rendered(page)
    # The seat, out of sight, shows the edit; the panel keeps it behind its notice.
    expect(seat.locator(".lf-thread-news")).to_have_count(0)
    expect(page.locator(PANEL_NEWS)).to_be_visible()
    expect(words).to_have_text("A short answer.")
    assert words.evaluate("node => node.getBoundingClientRect().top") == before
    expect(page.locator(PANEL_REPLY)).to_be_focused()


def test_an_answer_a_seat_draws_out_of_sight_leaves_the_panel_s_new_reply(
    browser, serve
):
    """A thread seated on the page and open in the panel, the user writing a reply
    there after a turn they sent: the agent's answer to that turn, too long for the
    panel's view, waits below its fold behind New reply, and the seat, standing where
    its growth would be seen, holds it behind its notice. Scrolling the page takes the
    seat out of sight, so it draws the answer there; the reader still hasn't seen the
    answer, and the panel's New reply stays (records/thread/answers.ts,
    `answerWaitAtom`)."""
    url, host = seated_page(serve, "task")
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Which job first? " + SEAT_WORDS,
            "anchor": {"element": host[1:]},
        },
    )["id"]
    for step in range(6):
        append_agent_reply(serve.page_dir, root, f"Step {step}. " + SEAT_WORDS * 2)
    page = open_page(browser, url)
    resized(page, 1920, 900)
    seat = page.locator(f'{host} .lf-page-thread[data-lf-thread="{root}"]')
    view = open_panel_thread(page, root)
    write(page.locator(PANEL_REPLY), "And the frost?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    page.locator(PANEL_REPLY).click()
    page.keyboard.type("Half a thought")
    # The seat's end stands in the band of page the panel leaves seen above it, where
    # the answer's growth would move what the reader sees, so the seat holds it.
    page.evaluate(
        """(seat) => {
          const root = document.scrollingElement;
          const top = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
          const panel = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const foot = seat.querySelector('.lf-thread-transcript')
            .getBoundingClientRect().bottom;
          root.scrollBy({top: foot - (top + panel.top) / 2, behavior: 'instant'});
        }""",
        seat.element_handle(),
    )
    scroll_settled(page)
    answer = append_agent_reply(
        serve.page_dir,
        root,
        "The mounts come first. " + "They need the frost to lift. " * 80,
    )["id"]
    told(page)
    rendered(page)
    press = view.locator(".lf-new-reply")
    expect(press).to_have_text("New reply")
    expect(seat.locator(".lf-thread-news")).to_be_visible()

    page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    assert seat.evaluate("node => node.getBoundingClientRect().top") > 900
    # The seat, out of sight, draws the answer the panel still waits behind.
    expect(seat.locator(f'[data-lf-event="{answer}"]')).to_be_attached()
    expect(seat.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    expect(press).to_be_visible()
    expect(press).to_have_text("New reply")
    # The answer's first line stands below the top of New reply's ground, out of sight.
    start, ground = view.evaluate(
        """(view, id) => [
          view.querySelector(`[data-lf-event="${id}"]`).firstElementChild,
          view.querySelector('.lf-awaited'),
        ].map((node) => node.getBoundingClientRect().top)""",
        answer,
    )
    assert start >= ground, (start, ground)
    expect(page.locator(PANEL_REPLY)).to_be_focused()
