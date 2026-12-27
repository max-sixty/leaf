"The floating panel: Leaf's one chrome, a box over the page's foot.\n\nEach test is one journey a user takes through the panel: writing a page comment and replying in the same field, settling the thread, finding\nthreads and taking in news, answering questions, travelling between versions, and\nfolding the panel to the icon in the window's corner and back."

import re
from datetime import datetime, timedelta

import pytest
from browser.threads import paste_image
from in_page import render_floating_panel
from leaf_support import claim_page, start_work
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION, panel_comment
from render_cases_layout import solid_png
from render_harness import (
    EDITOR_ROOTS,
    LONG_PAGE,
    PREVIEW,
    expect_preview_words,
    latest_press,
    open_page,
    panel_menu,
    panel_settled,
    panel_view,
    resized,
    stamp_page,
    told,
    wait_until_ready,
    write,
)
from render_harness import leaf_page as titled_page

from leaf_dev import browser as dev_browser
from leaf_dev.browser import panel_tab, ticked
from leaf_dev.in_page import threads_in_panel
from leaf_dev.panel_paint import settled


def floating(browser, url):
    page = open_page(browser, url)
    expect(page.locator(".lf-floating-panel")).to_be_visible()
    return page


def field(page):
    """The editor standing in the panel's field now: the page's, or a thread's."""
    return page.locator(".lf-fp-field leaf-text")


# Where an open thread's name starts, over its view, and where each of its presses
# stands, on the same head line.
SEATS = """() => {
  const seat = (selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && [box.left, box.top, box.right, box.bottom];
  };
  const title = seat('.lf-fp-head .lf-fp-title');
  return {
    name: [title[0], title[1]],
    back: seat('.lf-fp-head .lf-fp-back'),
    on: seat('.lf-fp-head .lf-fp-work-page'),
    settle: seat('.lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)'),
    close: seat('.lf-fp-head .lf-fp-close'),
  };
}"""


# The field's place is its words': while the caret is in it, its slot runs out to the
# panel's edges for its ring, and the words stay put (floating-panel.css).
GROWTH = """() => {
  const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
  const box = (node) => node.getBoundingClientRect();
  const msgs = [...view.querySelectorAll('.lf-msg')];
  const turn = msgs.findLast((msg) => msg.querySelector('.lf-msg-head')?.textContent.includes('Me'));
  const foot = view.querySelector('.lf-awaited');
  return {
    view: box(view).top,
    height: box(view).height,
    card: box(view.closest('.lf-fp-card')).height,
    cap: parseFloat(getComputedStyle(view.closest('.lf-fp-card')).maxHeight),
    bottom: box(view).bottom,
    field: box(document.querySelector('.lf-fp-field leaf-text')).top,
    turn: turn && [box(turn).top - box(view).top - parseFloat(getComputedStyle(view).paddingTop),
                   foot ? box(foot).top - box(turn).bottom : box(view).bottom - box(turn).bottom],
    foot: foot && box(foot).bottom,
  };
}"""


def risen(before, after, by):
    """Whether the thread's head line, its name and its presses (`SEATS`), stands moved
    `by` down the window, rising with a view that grows at its top."""

    def moved(name, seat):
        if name == "name":
            left, top = seat
            return [left, top + by]
        left, top, right, bottom = seat
        return [left, top + by, right, bottom + by]

    return all(
        (seat is None) == (after[name] is None)
        and (
            seat is None
            or all(
                abs(a - b) < 0.5
                for a, b in zip(after[name], moved(name, seat), strict=True)
            )
        )
        for name, seat in before.items()
    )


FOOT = """([parts, fromEnd]) => {
  const view = document.querySelector('.lf-fp-view');
  const part = [...view.querySelectorAll(parts)].at(-1 - fromEnd).getBoundingClientRect();
  const box = view.getBoundingClientRect();
  const press = view.querySelector('.lf-new-reply')?.getBoundingClientRect();
  return {
    below: box.bottom - part.bottom - parseFloat(getComputedStyle(view).paddingBottom),
    pad: parseFloat(getComputedStyle(view).paddingBottom),
    gap: parseFloat(getComputedStyle(view).getPropertyValue('--lf-msg-gap')),
    press: press && {over: press.top - part.bottom, under: box.bottom - press.bottom},
    said: [...document.querySelectorAll('.lf-fp-peek')]
      .filter((node) => node.checkVisibility())
      .map((node) => node.textContent),
  };
}"""


# A status longer than the panel's field holds on its one line at any width.
CUT_STATUS = (
    "Editing the README for your 17 comments: cuts, headings, the checks and data"
    " line; checking what Claude Code's idle compaction and cache lifetime do"
)


ROW_CENTRES = """() => {
  const centre = (selector) => {
    const node = document.querySelector(selector);
    if (!node || !node.getClientRects().length) return null;
    const box = node.getBoundingClientRect();
    return (box.top + box.bottom) / 2;
  };
  const text = document.querySelector('.lf-fp-field leaf-text').getBoundingClientRect();
  return {
    leaf: centre('.lf-fp-icon > svg[data-lf-symbol=leaf]'),
    line: text.bottom - 16,
    dictate: centre('.lf-fp-field .lf-compose-dictate svg'),
    send: centre('.lf-fp-field .lf-compose-submit svg'),
    field: text.right,
    press: document.querySelector('.lf-fp-field .lf-compose-submit')
      ?.getBoundingClientRect().toJSON(),
  };
}"""


def has_css_height_transition(page):
    """Whether `.lf-fp-card` currently has an active height animation."""
    return page.evaluate(
        "() => document.querySelector('.lf-fp-card').getAnimations()"
        ".some(a => a.effect?.getKeyframes?.().some(k => 'height' in k))"
    )


def hold_panel_height(page):
    """Intercept `Element.prototype.animate` so `.lf-fp-card`'s next height animation
    pauses deterministically at frame 0 (no race on slow CI runners)."""
    page.evaluate(
        "() => { if (!window.__lfAnimate) window.__lfAnimate = Element.prototype.animate;"
        + HOLD_MOTION
        + "}"
    )


def pause_panel_transitions(page):
    """Wait for `.lf-fp-card`'s height animation (held via `hold_panel_height`) and
    pause any concurrent CSS transitions on the panel at frame 0."""
    page.wait_for_function(
        "() => document.querySelector('.lf-fp-card').getAnimations()"
        ".some(a => a.effect?.getKeyframes?.().some(k => 'height' in k))"
    )
    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = 0; })"
    )


def finish_panel_transitions(page):
    """Restore `Element.prototype.animate`, finish held/paused panel animations, and
    wait for the panel to settle."""
    page.evaluate(
        """() => {
          if (window.__lfAnimate) {
            Element.prototype.animate = window.__lfAnimate;
            delete window.__lfAnimate;
          }
          (window.__lfHeld ?? []).splice(0).forEach(a => {
            if (a.playState !== 'idle') a.finish();
          });
          document.querySelector('.lf-floating-panel')
            .getAnimations({subtree: true}).forEach(a => a.finish());
        }"""
    )
    settled(page)


def test_a_long_draft_fades_where_words_run_past_the_field(browser, serve):
    """A draft taller than the field shows no scrollbar, whose overlay flashed with each
    line; its words fade at whichever edge they run past."""
    page = floating(browser, serve(LONG_PAGE))
    field(page).click()
    for line in range(30):
        page.keyboard.type(f"line {line}")
        page.keyboard.press("Shift+Enter")

    def shows(states):
        page.wait_for_function(
            f"() => document.querySelector('.lf-fp-field leaf-text').matches('{states}')"
        )

    expect(field(page)).to_have_css("scrollbar-width", "none")
    shows(":state(more-above):not(:state(more-below))")
    field(page).evaluate("box => box.scrollTop = 0")
    shows(":state(more-below):not(:state(more-above))")
    field(page).evaluate("box => box.scrollTop = 100")
    shows(":state(more-below):state(more-above)")


from interact_support import (
    append_carried_log_record,
)
from leaf_support import read_events
from render_harness import (
    expect_panel_says,
    open_threads,
    round_trip,
    sending,
    show_resolved,
    undo,
)


def test_nothing_lies_over_a_view_s_foot_but_new_reply(browser, serve):
    """An open view's foot keeps no room for anything but its padding, and nothing lies
    over it: not the line over the field, which would repeat where the words go, nor
    news arriving in it, which the view shows. At the view's end a long Threads list's
    last row stands just above its padding, and the last words of a long thread the user
    types at the end of stand half a message's gap above the field, filled by that
    message's ground band.
    New reply alone stands at its foot, on the panel's ground and inside the view, clear
    of the user's own last turn while the answer to it waits below."""
    url = serve(LONG_PAGE, comments=12)
    long_root = panel_comment(serve.page_dir, "Walk me through the whole rollout.")
    for step in range(8):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": long_root,
                "revision": 1,
                "text": f"Step {step}. "
                + "The cohort widens once the alarms hold. " * 4,
            },
        )
    page = floating(browser, url)

    def at_end(parts, *, gap=False):
        page.locator(".lf-fp-view").evaluate(
            "view => view.scrollTop = view.scrollHeight"
        )
        settled(page)
        foot = page.evaluate(FOOT, [parts, 0])
        assert foot["said"] == [], foot
        assert 0 <= foot["below"] < 10, foot
        if gap:
            # The message's own padding is its ground band's half-gap under its words.
            band = page.locator(f".lf-fp-view {parts}").last.evaluate(
                "node => parseFloat(getComputedStyle(node).paddingBottom)"
            )
            assert band == foot["gap"] / 2, (band, foot)

    field(page).click()
    page.keyboard.type("Could")
    expect(page.locator(".lf-fp-field .lf-compose-submit")).to_be_visible()
    page.keyboard.press("Escape")
    open_threads(page)
    inventory = page.locator(panel_view("threads"))
    expect(inventory.locator(".lf-fp-thread")).to_have_count(13)
    expect(page.locator(".lf-fp-field .lf-compose-submit")).to_be_visible()
    at_end(".lf-fp-thread")

    inventory.locator(".lf-fp-thread", has_text="Walk me through").click()
    reader = page.locator(panel_view("thread"))
    expect(reader.locator(".lf-msg")).to_have_count(9)
    field(page).click()
    page.keyboard.type("Could")
    expect(page.locator(".lf-fp-field .lf-compose-submit")).to_be_visible()
    at_end(".lf-msg", gap=True)

    # Once the user has pressed in the thread since they sent, the answer to their turn
    # waits below the fold behind New reply, and its arrival goes unsaid over the view
    # that holds it.
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("And the weekend?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(reader.locator(".lf-msg")).to_have_count(10)
    settled(page)
    reader.locator(".lf-msg-body").last.click()
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": long_root,
            "revision": 1,
            "text": "It would. "
            + "Someone stays on call through Sunday, and Monday too. " * 40,
        },
    )
    told(page)
    expect(reader.locator(".lf-new-reply")).to_have_text("New reply")
    settled(page)
    # The user's own turn, the last message but the answer below the fold.
    foot = page.evaluate(FOOT, [".lf-msg-text", 1])
    assert foot["said"] == [], foot
    assert foot["press"]["over"] >= 0, foot
    assert foot["press"]["under"] >= 0, foot


def test_a_long_draft_offers_more_room_at_a_press(browser, serve):
    """Past three lines the field offers more room, by a press rather than on its own:
    the box's top right corner shows a mark to a pointer over the box, and the line that
    brings the offer leaves the field its width. Pressing it widens the panel, keeps the
    field at least as tall as the draft stood, without standing a short draft half the
    window tall, and keeps the caret in the words; emptying the field folds it back. An
    open view takes the offer away, its corner being the view's."""
    page = floating(browser, serve(LONG_PAGE))
    panel = page.locator(".lf-floating-panel")
    expand = page.locator(".lf-fp-expand")
    field(page).click()
    page.keyboard.type("A line of words long enough to wrap in the panel's field, " * 2)
    expect(expand).to_be_hidden()
    narrow = panel.bounding_box()["width"]
    words = field(page).bounding_box()["width"]
    page.keyboard.type("A line of words long enough to wrap in the panel's field, " * 2)
    expect(expand).to_be_visible()
    assert field(page).bounding_box()["width"] == words
    page.mouse.move(5, 5)
    expect(expand).to_have_css("opacity", "0")
    field(page).hover()
    expect(expand).to_have_css("opacity", "1")
    card = page.locator(".lf-fp-card").bounding_box()
    mark = expand.bounding_box()
    overhang = page.evaluate(
        "parseFloat(getComputedStyle(document.documentElement)"
        ".getPropertyValue('--lf-mark-overhang'))"
    )
    assert mark["x"] + mark["width"] == pytest.approx(
        card["x"] + card["width"] + overhang, abs=1
    )
    assert mark["y"] == pytest.approx(card["y"] - overhang, abs=1)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    expect(expand).to_be_hidden()
    page.keyboard.press("Escape")
    field(page).click()
    expect(expand).to_have_attribute("aria-pressed", "false")
    before = field(page).bounding_box()["height"]
    expand.click()
    expect(expand).to_have_attribute("aria-pressed", "true")
    expect(field(page)).to_be_focused()
    settled(page)
    assert panel.bounding_box()["width"] > narrow + 100
    tall = field(page).bounding_box()["height"]
    assert before - 1 <= tall < page.viewport_size["height"] / 3, (before, tall)
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    expect(expand).to_be_hidden()
    settled(page)
    assert panel.bounding_box()["width"] == pytest.approx(narrow, abs=1)


def test_a_phone_gives_a_long_draft_its_room_without_a_press(browser, serve):
    """On a phone the panel already spans the window, so it offers no wider one, and a
    long draft grows to the height More room gives on a wider window."""
    context = browser.new_context(viewport={"width": 390, "height": 800})
    page = open_page(browser, serve(LONG_PAGE), context=context)
    field(page).click()
    page.keyboard.type(
        "A line of words long enough to wrap in the panel's field, " * 16
    )
    settled(page)
    expect(page.locator(".lf-fp-expand")).to_be_hidden()
    assert field(page).bounding_box()["height"] > 800 / 2


def test_an_answer_the_user_waits_for_grows_the_view_up_to_its_cap(browser, serve):
    """The agent's answer to the user's own last turn grows the thread's view to hold
    it: the field stays where it is, and the thread's head line, its name and presses,
    rises with the view's top. An answer to what the user just sent that runs on past the
    view's cap takes the view from its beginning. Once they have pressed in the thread
    since they sent, it waits below the fold behind New reply, with the user's turn wholly
    in sight, its head included, and nothing of the answer showing below the press; a
    press brings the answer's start into sight. A reply that follows the agent's own turn
    below that fold moves nothing the user sees, so it joins there at once behind New
    reply, as on a card; one that would move what is in sight is held behind the thread's
    notice (`test_held_news_reads_whole_among_the_thread_s_controls`)."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Walk me through the whole rollout: "
        + "which cohorts go first, and what holds the next wave back. " * 3,
    )
    page = floating(browser, url)

    def answer(text):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": text,
            },
        )
        told(page)

    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    messages = view.locator(".lf-msg")
    expect(messages).to_have_count(1)
    settled(page)
    seats = page.evaluate(SEATS)
    stood = page.evaluate(GROWTH)

    answer("Internal first. " + "The second wave waits for the alarms to hold. " * 3)
    expect(messages).to_have_count(2)
    settled(page)
    grown = page.evaluate(GROWTH)
    by = grown["view"] - stood["view"]
    assert by < -40, (stood, grown)
    assert grown["field"] == stood["field"]
    assert grown["bottom"] == stood["bottom"]
    assert risen(seats, page.evaluate(SEATS), by), (seats, by)
    assert grown["turn"][0] >= 0 and grown["turn"][1] >= 0, grown
    expect(view.locator(".lf-new-reply")).to_have_count(0)
    expect(page.locator(".lf-fp-head .lf-thread-news:visible")).to_have_count(0)

    write(field(page), "And the weekend?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(3)
    settled(page)

    answer("It would. " + "Someone stays on call through Sunday, and Monday too. " * 80)
    press = view.locator(".lf-new-reply")
    expect(messages).to_have_count(4)
    settled(page)
    capped = page.evaluate(GROWTH)
    # An open view's cap stands on the panel's card, which the view grows to fill.
    assert abs(capped["card"] - capped["cap"]) < 1, capped
    assert capped["field"] == stood["field"]
    head = messages.last.bounding_box()["y"] - view.bounding_box()["y"]
    assert 0 <= head < 24, head
    expect(press).to_have_count(0)

    write(field(page), "And the holiday?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(5)
    settled(page)
    messages.last.locator(".lf-msg-body").click()
    answer("That too. " + "The same person stays on call through the holiday. " * 80)
    expect(press).to_have_text("New reply")
    expect(messages).to_have_count(6)
    settled(page)
    capped = page.evaluate(GROWTH)
    # The user's turn stands wholly between the view's top and New reply's ground,
    # which reaches the view's foot, so nothing scrolls by under the press.
    assert capped["turn"][0] >= 0 and capped["turn"][1] >= 0, capped
    assert abs(capped["foot"] - capped["bottom"]) < 0.5, capped

    press.click()
    expect(press).to_have_count(0)
    settled(page)
    shown, box = messages.last.bounding_box(), view.bounding_box()
    assert box["y"] <= shown["y"] < box["y"] + box["height"] - 40, (shown, box)

    seats = page.evaluate(SEATS)
    read = page.evaluate(GROWTH)
    answer("One more thing: the alarms page the on-call too.")
    expect(messages).to_have_count(7)
    settled(page)
    expect(page.locator(".lf-fp-head .lf-thread-news:visible")).to_have_count(0)
    assert page.evaluate(SEATS) == seats
    expect(press).to_have_text("New reply")
    assert page.evaluate(GROWTH)["turn"][0] == read["turn"][0]


def test_a_folded_status_keeps_its_reading_until_the_next_exposure(
    browser, serve, request, _bun_leaf_host
):
    """A clock tick cannot move tooltip words, and reopening reads current status. A
    notice answering a gesture still shows immediately."""

    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Can we simplify the logging?")
    serve.claim_for_codex()
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press(".")
    progress = _bun_leaf_host.post_reply(
        serve.page_dir,
        {"responds": root},
        "Reading the diagnostic transport.",
        ephemeral=True,
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    told(page)
    # The status of the folded panel's icon is in its tooltip.
    peek = page.locator(PREVIEW)
    icon = page.locator(".lf-fp-icon")
    icon.hover()
    expect(peek).to_contain_text("Reading the diagnostic transport.")
    words = peek.inner_text()
    before = peek.bounding_box()
    now = datetime.fromisoformat(progress["ts"]) + timedelta(minutes=1)

    # The response uses the same advanced time, so later state reads cannot
    # recalibrate the browser back across the shared clock's age boundary.
    def aged_state(route):
        response = route.fetch()
        state = response.json()
        state["now"] = now.isoformat()
        route.fulfill(response=response, json=state)

    page.route("**/api/state*", aged_state)
    page.clock.set_fixed_time(now)
    ticked(page)
    assert peek.inner_text() == words
    assert peek.bounding_box() == before
    page.mouse.move(5, 5)
    expect(peek).to_be_hidden()
    icon.hover()
    expect(peek).to_contain_text("(1m ago)")
    _bun_leaf_host.post_reply(
        serve.page_dir,
        {"responds": root},
        "Tracing the reply acknowledgements.",
        ephemeral=True,
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    told(page)
    expect(peek).to_contain_text("(1m ago)")
    page.mouse.move(5, 5)
    expect(peek).to_be_hidden()
    icon.hover()
    expect(peek).to_contain_text("Tracing the reply acknowledgements.")
    ticked(page)
    words = peek.inner_text()
    now += timedelta(minutes=1)
    page.clock.set_fixed_time(now)
    ticked(page)
    assert peek.inner_text() == words
    render_floating_panel.notice(page, "Saved for later")
    expect(page.locator(".lf-fp-peek")).to_have_text("Saved for later")


@pytest.mark.parametrize("route", ["finger", "key"])
def test_versions_opens_beside_the_version_the_page_shows(browser, serve, route):
    """Reopened from an older version, a list too long for the panel opens with the
    version shown in view, whichever way it opens, so Showing doesn't start out of
    sight. A key lands on the version before it, the one Versions offers, and a
    finger's opening leaves focus on the list."""
    url = serve(LONG_PAGE)
    note = "Moved the rollout decision into its own section. " * 3
    for revision in range(12):
        stamp_page(
            serve.page_dir,
            LONG_PAGE.replace("Paragraph 0.", f"Paragraph {revision} revised."),
            note,
        )
    finger = route == "finger"
    # Under a mouse a row holds one line, so a shorter window makes the list too long.
    context = browser.new_context(
        viewport={"width": 390, "height": 844 if finger else 480},
        has_touch=finger,
        is_mobile=finger,
    )
    page = open_page(browser, url, context=context)
    view = page.locator(panel_view("versions"))
    panel_menu(page, "versions", touch=finger)
    older = view.locator(".lf-fp-version > .lf-fp-item").filter(
        has_text=re.compile(r"^\s*v2\b")
    )
    older.tap() if finger else older.click()
    expect(page).to_have_url(re.compile(r"/versions/v2\b"))
    wait_until_ready(page)

    if finger:
        panel_menu(page, "versions", touch=True)
    else:
        page.locator("body").focus()
        page.keyboard.press("g")
        page.keyboard.press("Shift+V")
    panel_settled(page, view="versions")
    assert view.evaluate("view => view.scrollHeight > view.clientHeight")
    shown = view.locator(".lf-fp-version[data-lf-current]")
    expect(shown).to_contain_text("Showing")
    assert shown.evaluate("""row => {
      const list = row.closest('.lf-fp-view').getBoundingClientRect();
      const box = row.getBoundingClientRect();
      return box.top >= list.top - 0.5 && box.bottom <= list.bottom + 0.5;
    }""")
    offered = view.locator(".lf-fp-version > .lf-fp-item").last
    expect(offered if not finger else view).to_be_focused()


def test_an_older_version_says_so_in_the_row_and_one_press_opens_the_latest(
    browser, serve
):
    """While the page shows a version older than the latest, the field's words say which
    before the status, and its end offers Open latest in Comment's place, so nothing in
    the row moves and the icon keeps its place; the press opens the latest, and the
    words and the press go with it: in place on a tab the agent has since revised, and
    from a version the user travelled back to, where the press wears its keys, Versions'
    `g V` and then its `l`, which make it too, leaving Versions."""
    url = serve(LONG_PAGE)
    page = floating(browser, url)
    latest = latest_press(page)
    marks = page.locator(".lf-fp-icon")
    settled(page)
    seats = marks.bounding_box()
    expect(latest).to_have_count(0)

    # The agent revises the page under the open tab, which keeps what it shows.
    stamp_page(
        serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two"
    )
    told(page)
    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^v1 of 2 · "))
    expect(latest).to_be_visible()
    settled(page)
    assert marks.bounding_box() == seats
    latest.click()
    expect(page.locator("main")).to_contain_text("Paragraph zero.")
    expect(latest).to_have_count(0)
    expect(field(page)).not_to_have_attribute("placeholder", re.compile(r"of 2"))

    panel_menu(page, "versions").locator(
        ".lf-fp-version:not([data-lf-current]) .lf-fp-label"
    ).click()
    expect(page).to_have_url(re.compile(r"/versions/v1\b"))
    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^v1 of 2 · "))
    expect(latest).to_be_visible()
    expect(latest.locator("kbd")).to_have_text(["g", "V", "l"])
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+v")
    panel_settled(page, view="versions")
    page.keyboard.press("l")
    expect(page).not_to_have_url(re.compile(r"/versions/"))
    expect(page.locator("main")).to_contain_text("Paragraph zero.")
    expect(latest).to_have_count(0)


def test_the_row_s_marks_and_presses_share_the_words_line(browser, serve):
    """Everything in the row stands on the one line the words are written on: the
    icon at rest, Dictate as the user opens the field, and Send while
    they type, each centred on the field's last line of words, however many lines it
    holds. Send floats in the field's end corner, as an anchored comment box's does,
    and under a mouse the words take its column (drafts/test_send_corner.py follows
    Send out of their way)."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    settled(page)
    seats = page.evaluate(ROW_CENTRES)
    assert abs(seats["leaf"] - seats["line"]) < 0.5, seats
    field(page).click()
    settled(page)
    seats = page.evaluate(ROW_CENTRES)
    for mark in ("leaf", "dictate"):
        assert abs(seats[mark] - seats["line"]) < 0.5, (mark, seats)
    page.keyboard.type(
        "Could the rollback cover the weekend, and the mobile cohort as well, and"
        " every one of the regions the first wave reaches?"
    )
    settled(page)
    seats = page.evaluate(ROW_CENTRES)
    assert field(page).bounding_box()["height"] > 40, "the words wrapped"
    for mark in ("leaf", "send"):
        assert abs(seats[mark] - seats["line"]) < 0.5, (mark, seats)
    assert seats["press"]["right"] == pytest.approx(seats["field"], abs=1), seats
    column = field(page).evaluate(
        """host => window.editorRoots.get(host).querySelector('.cm-content')
          .getBoundingClientRect().right"""
    )
    assert column > seats["press"]["left"], (column, seats)


def test_a_view_s_close_ends_its_controls_and_the_field_the_row(browser, serve):
    """With a view open, its Close ends its controls and the field reaches the icon
    at the row's end, at rest and widened alike, so widening the field leaves Close
    beside the controls."""
    page = floating(browser, serve(LONG_PAGE))
    field(page).click()
    page.keyboard.type("A line of words long enough to wrap in the panel's field, " * 4)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    close = page.locator(".lf-fp-close")
    expect(close).to_have_count(1)
    expect(page.locator(".lf-fp-controls .lf-fp-close")).to_be_visible()

    def reaches_the_leaf():
        settled(page)
        icon = page.locator(".lf-fp-icon").bounding_box()
        words = page.locator(".lf-fp-field").bounding_box()
        assert icon["x"] - (words["x"] + words["width"]) < 12, (icon, words)

    reaches_the_leaf()
    close.click()
    expect(page.locator(panel_view("threads"))).to_be_hidden()
    page.locator(".lf-fp-expand").click()
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(".lf-fp-controls .lf-fp-close")).to_be_visible()
    reaches_the_leaf()


def test_a_long_reply_takes_its_room_from_the_thread_s_top(
    browser, serve, _bun_leaf_host
):
    """Once the panel reaches the window's top, each line a reply gains takes its room
    from the open thread's view, which gives way at its top and keeps the message the
    user is answering beside the field; taking the lines away gives the room back the
    same way. A view that kept its scroll and gave way at its foot would let a long
    reply cover the agent's last line."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    _bun_leaf_host.post_reply(
        serve.page_dir, {"responds": root}, "The mounts come first. " * 120
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(2)
    view.hover()
    page.mouse.wheel(0, 10000)
    page.wait_for_function(
        "v => v.scrollTop > 0 && v.scrollTop + v.clientHeight >= v.scrollHeight - 1",
        arg=view.element_handle(),
    )
    settled(page)
    beside = """v => v.getBoundingClientRect().bottom
      - [...v.querySelectorAll('.lf-msg')].at(-1).getBoundingClientRect().bottom"""
    stood = view.evaluate(beside)
    room = view.evaluate("v => v.clientHeight")
    field(page).click()
    page.keyboard.type("Line 1")
    for n in range(2, 13):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"Line {n}")
        settled(page)
        assert view.evaluate(beside) == pytest.approx(stood, abs=1), n
    assert view.evaluate("v => v.clientHeight") < room - 60
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    settled(page)
    assert view.evaluate("v => v.clientHeight") == room
    assert view.evaluate(beside) == pytest.approx(stood, abs=1)


def test_a_sample_shows_its_threads_in_its_panel(browser, serve):
    """A live sample's host asking for the panel (`surface: "panel"`) shows the thread
    it names in the child's panel, or its Threads with none named. A narrow Full view
    keeps resolved threads, search and Close reachable inside the child's panel."""
    url = serve(
        titled_page(
            "A sample's threads",
            """
<style>#sample { height: 400px; }</style><h1>Containing page</h1>
<button id="show-thread" type="button" commandfor="sample" command="--show-thread" value="panel:question">Show the thread</button>
<button id="show-threads" type="button" commandfor="sample" command="--show-thread" value="panel">Show Threads</button>
<script id="history" type="application/json">
[{"id":"question","kind":"comment","author":"user","text":"Can we schedule lunch?"},
 {"id":"answered","kind":"comment","author":"user","text":"Is the room booked?"},
 {"id":"settled","kind":"resolve","author":"user","thread":"answered"}]
</script>
<lf-sample id="sample" window>
  <template id="sample-page" data-sample data-sample-events="history">
    <h1>Schedule</h1><p>Lunch is the remaining question.</p>
  </template>
</lf-sample>
    """,
        )
    )
    page = open_page(browser, url)
    expect(page.locator("#sample")).to_have_attribute("data-lf-load-state", "ready")
    child = page.frame_locator("#sample iframe")
    page.locator("#show-thread").click()
    reader = child.locator(panel_view("thread"))
    expect(reader.locator(".lf-msg")).to_contain_text("Can we schedule lunch?")
    # Seat the embedded panel above the containing page's floating controls.
    page.locator("#sample").evaluate(
        "element => element.scrollIntoView({block: 'start'})"
    )
    child.locator(".lf-fp-close").click()
    expect(reader).to_have_count(0)
    page.locator("#show-thread").click()
    expect(reader.locator(".lf-msg")).to_contain_text("Can we schedule lunch?")
    child.locator(".lf-fp-close").click()
    page.locator("#show-threads").click()
    expect(child.locator(panel_view("threads"))).to_be_visible()
    resized(page, 390, 844)
    page.get_by_role("button", name="Full view", exact=True).click()
    controls = child.locator(".lf-fp-controls")
    close = child.get_by_role("button", name="Close", exact=True)
    bounds = controls.bounding_box()
    button = close.bounding_box()
    assert bounds["x"] <= button["x"]
    assert button["x"] + button["width"] <= bounds["x"] + bounds["width"]
    threads = child.locator(panel_view("threads"))
    expect(threads.locator(".lf-fp-thread:not([data-lf-resolved])")).to_contain_text(
        "Can we schedule lunch?"
    )
    resolved = dev_browser.show_resolved(child)
    expect(resolved).to_contain_text("Is the room booked?")
    resolved.click()
    expect(reader.locator(".lf-msg")).to_contain_text("Is the room booked?")
    expect(child.get_by_role("button", name="Reopen", exact=True)).to_be_visible()
    child.get_by_role("button", name="Back to Threads").click()
    expect(threads).to_be_visible()
    child.get_by_role("button", name="Find a thread or message", exact=True).click()
    search = child.get_by_role("combobox", name="Search threads")
    assert search.bounding_box()["width"] > 0
    search.fill("schedule")
    expect(child.locator(".lf-fp-thread")).to_have_count(1)
    expect(child.locator(".lf-fp-thread")).to_contain_text("Can we schedule lunch?")
    search.fill("booked")
    expect(child.locator(".lf-fp-thread")).to_have_count(1)
    expect(child.locator(".lf-fp-thread")).to_contain_text("Is the room booked?")
    child.get_by_role("button", name="Close search", exact=True).click()
    expect(threads.locator(".lf-fp-thread")).to_have_count(2)
    close.click()
    expect(child.locator(panel_view("threads"))).to_have_count(0)


def test_more_room_over_a_scrolled_draft_animates_height_and_backspace_lands_at_once(
    browser, serve
):
    """A draft past the field's cap scrolls inside it. Clicking More room animates the
    panel card's height, the field riding it, so the draft stops scrolling once the
    motion lands, and pasting an image mid-motion completes cleanly. Less room keeps the
    draft's end in view as the card shrinks. Removing lines below the cap by Backspace
    lands in one frame with no tween, so active editing never drifts."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("Line 1")
    lines = 1
    while not field(page).evaluate("box => box.scrollTop > 40"):
        lines += 1
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"Line {lines}")
    for extra in range(lines + 1, lines + 3):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"Line {extra}")
    settled(page)
    hold_panel_height(page)
    page.locator(".lf-fp-expand").click()
    pause_panel_transitions(page)
    paste_image(field(page), solid_png(40, 30, (255, 128, 64)))
    finish_panel_transitions(page)
    assert field(page).evaluate("box => box.scrollHeight <= box.clientHeight")
    # Collapse back to the capped height and verify Backspace below cap starts no tween.
    page.locator(".lf-fp-expand").click()
    settled(page)
    field(page).click()
    page.keyboard.press("ControlOrMeta+End")
    settled(page)
    assert field(page).evaluate("box => box.scrollTop > 40")
    for _ in range(7):
        page.keyboard.press("Shift+ArrowUp")
    page.keyboard.press("Backspace")
    page.wait_for_function(
        "() => document.querySelector('.lf-fp-field leaf-text').scrollHeight"
        " <= document.querySelector('.lf-fp-field leaf-text').clientHeight"
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    assert not has_css_height_transition(page)


def test_a_thread_s_keys_answer_in_its_view(browser, serve):
    """The thread open in the panel answers the keys a card in Threads does, though its
    reply is the field and its Resolve stands on the view's head line: Enter on the
    view puts the caret back in the reply with its words, and so does `c`, from the
    view an Escape left the user on and from a message in it, the thread staying open.
    `r` resolves the thread from the view, a message in it or its Resolve and moves the
    user on, here back to Threads with no other thread open, ⌘Z takes the resolve back
    and opens the thread again, Enter on a resolved thread puts the caret in its reply,
    which a reply reopens, `r` there reopens it, and `e` on a message opens the agent's
    reactions."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "Forty-eight hours covers the first cohort.",
        },
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    expect(thread).to_be_visible()
    field(page).click()
    page.keyboard.type("Make it the weekend.")
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()

    page.keyboard.press("Enter")
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(field(page)).to_have_js_property("value", "Make it the weekend.")
    expect(thread).to_be_visible()

    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(field(page)).to_have_js_property("value", "Make it the weekend.")
    expect(thread).to_be_visible()

    thread.locator(".lf-msg").first.focus()
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(thread).to_be_visible()

    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    threads = page.locator(panel_view("threads"))
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    assert read_events(serve.page_dir)[-1]["kind"] == "resolve"
    expect(threads).to_be_visible()
    undo(page)
    expect(thread).to_be_focused()
    expect(settle).to_have_accessible_name("Resolve thread")

    # A click on a message's words stands on the thread drawing it.
    message = thread.locator(".lf-page-thread", has_text="Is the window long enough?")
    message.click()
    expect(message).to_be_focused()
    page.keyboard.press("e")
    strip = thread.locator(".lf-msg[data-lf-author=agent] > .lf-react-strip")
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(strip.locator(".lf-react-palette")).to_have_count(0)
    message.click()
    with sending(page, "the resolve from a message"):
        page.keyboard.press("r")
    assert read_events(serve.page_dir)[-1]["kind"] == "resolve"
    expect(threads).to_be_visible()

    # A resolved thread opened from under Threads' Resolved heading keeps its reply.
    show_resolved(page).first.click()
    expect(settle).to_have_accessible_name("Reopen")
    thread.focus()
    page.keyboard.press("Enter")
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(settle).to_have_accessible_name("Reopen")
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    with sending(page, "the reopen"):
        page.keyboard.press("Shift+r")
    assert read_events(serve.page_dir)[-1]["kind"] == "reopen"
    expect(settle).to_have_accessible_name("Resolve thread")


def test_the_field_reads_a_status_it_cuts_short_whole(browser, serve):
    """A pointer resting on the panel's field reads the status whole, as the field's
    title, where the field cuts it short. A status the field shows whole has none, so the
    row repeats no words over the page, and neither has a field whose draft hides the
    status."""
    page = floating(browser, serve(LONG_PAGE))

    def titled():
        page.mouse.move(5, 5)
        field(page).hover()
        return field(page).get_attribute("title")

    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^No agent\b"))
    assert titled() is None
    claim_page(serve.page_dir)
    task = None
    for status, says in ((CUT_STATUS, True), ("Drafting the rollout", False)):
        page.mouse.move(5, 5)
        task = start_work(serve.page_dir, status, task=task)
        expect(field(page)).to_have_attribute(
            "placeholder", re.compile(re.escape(status))
        )
        assert (status in (titled() or "")) is says, titled()

    page.mouse.move(5, 5)
    start_work(serve.page_dir, CUT_STATUS, task=task)
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile(re.escape(CUT_STATUS))
    )
    write(field(page), "Keep my unfinished question")
    page.mouse.click(5, 5)
    assert titled() is None


def test_saving_and_resuming_panel_drafts(browser, serve):
    """Mod+Shift+s in the main panel stashes a general comment into Drafts with no extra
    button or wrapping change, pops the latest saved panel draft back into an empty box,
    and survives reload while Threads -> Drafts swaps cleanly without losing panel words."""
    url = serve(LONG_PAGE)
    page = floating(browser, url)
    panel = page.locator(".lf-floating-panel")
    box = field(page)
    send = page.locator(".lf-fp-field .lf-compose-submit")
    mark = page.locator(".lf-fp-icon")
    dot = mark.locator(".lf-fp-news-dot")

    # Mod+Shift+s on an empty box with no saved panel drafts says so without leaving the box.
    box.click()
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "")
    expect(page.locator(".lf-live")).to_have_text("No saved page comment")

    # Mod+Shift+s with text parks the draft, clears and leaves the box so "Draft kept",
    # Resume writing, and the icon's draft dot show at once.
    first = "Check retry backoff in workers"
    page.keyboard.type(first)
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).not_to_be_focused()
    expect(box).to_have_js_property("value", "")
    expect_panel_says(page, "Draft kept")
    expect(dot).to_be_visible()
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))

    # Mod+Shift+s in the empty box pops the saved draft straight back with caret intact.
    box.click()
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", first)
    expect(box).to_have_js_property("selectionStart", len(first))
    expect(mark).not_to_have_accessible_name(re.compile("draft unsent"))

    # Stash first, type second, stash second, and verify both survive reload.
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).not_to_be_focused()
    second = "Audit cache invalidation"
    box.click()
    page.keyboard.type(second)
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).not_to_be_focused()
    expect(box).to_have_js_property("value", "")
    expect(mark).to_have_accessible_name(re.compile("2 drafts unsent"))

    page.reload()
    wait_until_ready(page)
    expect(mark).to_have_accessible_name(re.compile("2 drafts unsent"))

    # Mod+Shift+s in an empty box after reload pops the most recently saved panel draft
    # (second), and blurring keeps Send visible because it owns the restored words.
    box.click()
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).to_have_js_property("value", second)
    page.keyboard.press("Escape")
    expect(box).not_to_be_focused()
    expect(send).to_be_visible()

    # Clicking first in Threads -> Drafts auto-parks second instead of losing it.
    open_threads(page)
    rows = panel.locator(".lf-fp-draft")
    expect(rows).to_have_count(1)
    expect(rows.first.locator(".lf-row-main")).to_contain_text(first)
    expect(rows.first.locator(".lf-fp-note")).to_have_text("The page")
    expect(rows.first.locator(".lf-row-end")).to_have_text("Comment")

    rows.first.click()
    panel_settled(page, open=False)
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", first)

    # Sending first resolves it while keeping auto-parked second; closing the new thread
    # reveals the 1 unsent draft dot and Mod+Shift+s on the empty box pops second back out.
    with sending(page, "resumed general draft"):
        send.click()
    page.locator(".lf-fp-head .lf-fp-close").click()
    panel_settled(page, open=False)
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))
    box.click()
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).to_have_js_property("value", second)
    expect(mark).not_to_have_accessible_name(re.compile("draft unsent"))

    # Resume writing (g i) also restores a stashed panel draft after Mod+Shift+s leaves.
    page.keyboard.press("ControlOrMeta+Shift+s")
    expect(box).not_to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", second)


def test_a_thread_view_expands_from_its_head_without_growing_the_reply_box(
    browser, serve
):
    """A thread view's head carries Expand beside Resolve and Close on wide viewports:
    pressing it widens and collapses the panel without moving focus out of the reply box
    or forcing an empty reply box taller, keeps the row's duplicate expand mark hidden,
    stays wide across sending a reply and advancing to the next thread, resets whenever
    the panel closes (by Close or `c`), stays independent from a bare long draft's More
    room state, and hides on narrow viewports where the panel already spans the window."""
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir,
        "First thread with a comparison table to read.",
        anchor={"element": "p0"},
    )
    panel_comment(serve.page_dir, "Second thread in the queue.")
    page = floating(browser, url)
    page.set_viewport_size({"width": 1280, "height": 800})
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="First thread").click()
    view = page.locator(panel_view("thread"))
    expect(view).to_be_visible()
    settled(page)

    panel = page.locator(".lf-floating-panel")
    on_page = page.locator(".lf-fp-head .lf-fp-work-page")
    head_expand = page.locator(".lf-fp-head-expand")
    row_expand = page.locator(".lf-fp-expand")
    resolve = page.locator(".lf-fp-head").get_by_role("button", name="Resolve thread")
    close = page.locator(".lf-fp-head .lf-fp-close")
    expect(on_page).to_be_visible()
    expect(head_expand).to_be_visible()
    expect(head_expand).to_have_attribute("aria-label", "Expand")
    expect(head_expand).to_have_attribute("aria-pressed", "false")
    expect(row_expand).to_be_hidden()

    # Order: Show on page < Expand < Resolve < Close.
    on_page_box = on_page.bounding_box()
    exp_box = head_expand.bounding_box()
    res_box = resolve.bounding_box()
    cls_box = close.bounding_box()
    assert on_page_box["x"] + on_page_box["width"] <= exp_box["x"] + 0.5, (
        on_page_box,
        exp_box,
    )
    assert exp_box["x"] + exp_box["width"] <= res_box["x"] + 0.5, (exp_box, res_box)
    assert res_box["x"] + res_box["width"] <= cls_box["x"] + 0.5, (res_box, cls_box)

    narrow_width = panel.bounding_box()["width"]
    reply_height_before = field(page).bounding_box()["height"]

    # Clicking Expand widens the panel, keeps focus in the reply box, switches to the
    # collapse icon, and leaves the empty reply box at its one-line height.
    field(page).click()
    head_expand.click()
    settled(page)
    expect(field(page)).to_be_focused()
    expect(head_expand).to_have_attribute("aria-label", "Collapse")
    expect(head_expand).to_have_attribute("aria-pressed", "true")
    expect(head_expand.locator("svg")).to_have_attribute("data-lf-symbol", "collapse")
    wide_width = panel.bounding_box()["width"]
    assert wide_width > narrow_width + 200, (narrow_width, wide_width)
    assert field(page).bounding_box()["height"] == pytest.approx(
        reply_height_before, abs=1
    )

    # Pressing the head toggle a second time collapses back to narrow, then Expand widens
    # it again for the rest of the session.
    head_expand.click()
    settled(page)
    expect(head_expand).to_have_attribute("aria-label", "Expand")
    expect(head_expand).to_have_attribute("aria-pressed", "false")
    assert panel.bounding_box()["width"] == pytest.approx(narrow_width, abs=1)
    head_expand.click()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")

    # Typing a long reply draft does not reveal the duplicate row expand button, and
    # sending the reply keeps the thread wide.
    field(page).click()
    for line in ("one", "two", "three", "four", "five"):
        page.keyboard.type(line)
        page.keyboard.press("Shift+Enter")
    expect(row_expand).to_be_hidden()
    page.keyboard.press("Enter")
    round_trip(page)
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")
    assert panel.bounding_box()["width"] == pytest.approx(wide_width, abs=1)

    # Resolving to the next thread while open keeps it wide.
    resolve.click()
    round_trip(page)
    settled(page)
    expect(view).to_be_visible()
    expect(panel).to_have_attribute("data-lf-expanded", "")

    # Going back to Threads renders narrow, and focusing the page field closes Threads
    # without inheriting the thread's expansion; reopening a thread while still open
    # stays wide.
    page.locator(".lf-fp-back").click()
    expect(page.locator(panel_view("threads"))).to_be_visible()
    settled(page)
    expect(panel).not_to_have_attribute("data-lf-expanded", "")
    page.locator(".lf-fp-thread").first.click()
    expect(view).to_be_visible()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")

    # Going back to Threads and clicking the page field closes Threads and resets
    # thread expansion (as `c` does).
    page.locator(".lf-fp-back").click()
    expect(page.locator(panel_view("threads"))).to_be_visible()
    field(page).click()
    expect(page.locator(panel_view("threads"))).to_have_count(0)
    page.keyboard.type("x")
    expect(panel).not_to_have_attribute("data-lf-expanded", "")
    page.keyboard.press("Backspace")
    page.keyboard.press("Escape")

    # Reopening Threads and a thread starts narrow again, and Close also resets expansion.
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    page.locator(".lf-fp-thread").first.click()
    expect(view).to_be_visible()
    expect(panel).not_to_have_attribute("data-lf-expanded", "")
    head_expand.click()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")
    close.click()
    settled(page)
    expect(panel).not_to_have_attribute("data-lf-expanded", "")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    page.locator(".lf-fp-thread").first.click()
    expect(view).to_be_visible()
    settled(page)
    assert panel.bounding_box()["width"] == pytest.approx(narrow_width, abs=1)

    head_expand.click()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")
    page.locator(".lf-fp-back").click()
    expect(page.locator(panel_view("threads"))).to_be_visible()
    page.keyboard.press("c")
    settled(page)
    expect(page.locator(panel_view("threads"))).to_be_hidden()
    page.keyboard.press("Escape")
    page.keyboard.press("t")
    expect(view).to_be_visible()
    settled(page)
    assert panel.bounding_box()["width"] == pytest.approx(narrow_width, abs=1)

    # A bare long draft expanded via More room stays independent of thread views: opening
    # a thread does not inherit it or wipe it, and closing the thread restores it.
    close.click()
    settled(page)
    field(page).click()
    for line in ("a", "b", "c", "d", "e"):
        page.keyboard.type(line)
        page.keyboard.press("Shift+Enter")
    expect(row_expand).to_be_visible()
    row_expand.click()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")
    page.keyboard.press("Escape")
    page.keyboard.press("t")
    expect(view).to_be_visible()
    settled(page)
    expect(panel).not_to_have_attribute("data-lf-expanded", "")
    close.click()
    settled(page)
    expect(panel).to_have_attribute("data-lf-expanded", "")

    # On narrow viewports (<= 600px), the head Expand button hides.
    page.keyboard.press("Escape")
    page.keyboard.press("t")
    expect(view).to_be_visible()
    page.set_viewport_size({"width": 390, "height": 800})
    expect(head_expand).to_be_hidden()


def test_a_pointer_press_on_the_joined_notice_lands_the_walk_on_its_row(browser, serve):
    """A pointer's or a finger's press on the notice lands the list's walk on the first
    row it names, as Enter on it does. Where the user stood on a row of the list, or on
    the view itself, as Escape from Threads' search leaves them, focus goes with the
    walk, since the arrows walk from focus there. Where focus stands outside the list
    (such as on the tab strip), the walk moves and focus stays."""
    url = serve(LONG_PAGE, comments=3)
    page = floating(browser, url)
    dev_browser.go_to_threads(page)
    panel_settled(page, view="threads")
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    expect(rows).to_have_count(3)
    page.keyboard.press("ArrowDown")
    stood = rows.nth(1)
    expect(stood).to_be_focused()
    notice = page.locator(".lf-fp-joined .lf-thread-news")

    panel_comment(serve.page_dir, "Should the close name the rollout?", author="agent")
    told(page)
    expect_preview_words(notice, "1 new thread")
    notice.click()
    joined = rows.filter(has_text="Should the close name the rollout?")
    expect(joined).to_be_focused()
    expect(joined).to_have_attribute("tabindex", "0")
    expect(stood).to_have_attribute("tabindex", "-1")

    page.keyboard.press("/")
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("threads"))).to_be_focused()
    panel_comment(serve.page_dir, "Is the retry window documented?", author="agent")
    told(page)
    expect_preview_words(notice, "1 new thread")
    notice.click()
    searched = rows.filter(has_text="Is the retry window documented?")
    expect(searched).to_be_focused()
    expect(searched).to_have_attribute("tabindex", "0")

    threads_tab = panel_tab(page, "Threads")
    threads_tab.focus()
    panel_comment(serve.page_dir, "Does the summary need a date?", author="agent")
    told(page)
    expect_preview_words(notice, "1 new thread")
    notice.click()
    later = rows.filter(has_text="Does the summary need a date?")
    expect(later).to_have_attribute("tabindex", "0")
    expect(threads_tab).to_be_focused()
