"Control stability, browser shell, accessibility, and ring tests."

import pytest
from in_page import render_controls
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_cases_layout import token_colour
from render_harness import (
    ROW_STANDS,
    leaf_page,
    open_page,
    panel_menu,
    panel_settled,
    resized,
    told,
)

from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.example_data import named_source
from leaf_dev.in_page import raised_errors

pytestmark = pytest.mark.shifts_unsurveyed


def _whole_and_apart(*marks):
    """Whether each mark shows whole, a dot round and a count holding its digits, and
    no two marks' boxes overlap."""
    for mark in marks:
        assert mark.evaluate(
            """mark => {
              const box = mark.getBoundingClientRect();
              return mark.textContent
                ? mark.scrollWidth <= mark.clientWidth
                : Math.abs(box.width - box.height) < 0.1;
            }"""
        ), mark
    boxes = [mark.bounding_box() for mark in marks]
    return all(
        a["x"] + a["width"] <= b["x"]
        or b["x"] + b["width"] <= a["x"]
        or a["y"] + a["height"] <= b["y"]
        or b["y"] + b["height"] <= a["y"]
        for i, a in enumerate(boxes)
        for b in boxes[i + 1 :]
    )


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_control_s_badges_stand_apart_whichever_show(browser, serve, direction):
    """Every badge on a control stays whole beside the others, a two-digit count among
    them: a margin entry's count and unread dot, in the rail and as a pin, and the
    Leaf icon's count, news and error, which are wider together than the Leaf icon,
    clear inside the panel in its row and folded, in either
    direction (`.lf-badges`, controls.css)."""
    source = leaf_page(
        "Badges",
        '<p id="answered">Twelve answers wait here.</p><p id="asked">One question.</p>',
    )
    if direction == "rtl":
        source = source.replace('<html lang="en">', '<html lang="en" dir="rtl">')
    answer = {
        "kind": "comment",
        "author": "agent",
        "agent": "Claude",
        "revision": 1,
        "text": "One answer.",
        "anchor": {"element": "answered"},
    }
    asked = {**answer, "author": "user", "anchor": {"element": "asked"}}
    del asked["agent"]
    questions = [
        event
        for n in range(12)
        for event in (
            {**asked, "id": f"q{n}", "text": f"Which comes {n}th?"},
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "revision": 1,
                "parent": f"q{n}",
                "responds": f"q{n}",
                "question": True,
                "text": "The hatch or the window?",
            },
        )
    ]
    answers = [{**answer, "text": f"Answer {n}."} for n in range(12)]
    page = open_page(
        browser,
        serve(source, events=[*answers, *questions]),
        init_script=ROW_STANDS,
    )
    entry = page.locator('[data-lf-margin-for="answered"]')
    for width, place in ((1440, "rail"), (700, "pin")):
        resized(page, width, 900)
        expect(entry).to_have_attribute("data-lf-place", place)
        badges = entry.locator(".lf-margin-marker > .lf-badges")
        expect(badges.locator(".lf-badge-count")).to_have_text("12")
        expect(badges.locator(".lf-unread-dot")).to_be_visible()
        assert _whole_and_apart(
            badges.locator(".lf-badge-count"), badges.locator(".lf-unread-dot")
        )

    resized(page, 1440, 900)
    # Two errors, so one waits unseen in the menu while the row's field says the other.
    raised_errors.raise_all(page, ["Not saved", "Not sent"])
    leaf = page.locator(".lf-fp-leaf > .lf-badges")
    marks = [
        leaf.locator(name)
        for name in (".lf-fp-badge", ".lf-fp-news-dot", ".lf-fp-error-dot")
    ]
    for rest in ("row", "mark"):
        if rest == "mark":
            page.keyboard.press(".")
        expect(page.locator(".lf-floating-panel")).to_have_attribute(
            "data-lf-rest", rest
        )
        # The fold's motion starts in the frame after the press.
        rendered(page)
        panel_settled(page, open=False)
        for mark in marks:
            expect(mark).to_be_visible()
        assert _whole_and_apart(*marks)
        clears = page.evaluate(_BADGE_CLEARS, [m.element_handle() for m in marks])
        if rest == "row":
            # In the row the panel's card clips what crosses its edge, so each badge
            # stands clear inside it, whichever end of the row the Leaf icon stands at.
            assert all(clear >= 4 - 0.5 for clear in clears), clears
        else:
            # Folded, each stands inside the box a pointer draws round the leaf.
            assert all(clear >= 0 for clear in clears), clears


# How far each of the Leaf icon's badges stands inside the edges of the panel's card.
_BADGE_CLEARS = """marks => {
  const k = document.querySelector('.lf-fp-card').getBoundingClientRect();
  return marks.map(mark => {
    const b = mark.getBoundingClientRect();
    return Math.min(b.left - k.left, k.right - b.right, b.top - k.top, k.bottom - b.bottom);
  });
}"""


def _dot_places(browser, serve, events, counted):
    """How far each control's dot stands from the top left of what it marks, on a
    page whose controls show a count or none: the badges of the margin entry for
    `answered`, in the rail and as a pin, and the leaf of the folded panel. Each
    reading finds both in one call, since the runtime redraws an entry's badges."""
    source = leaf_page(
        "Dots", '<p id="answered">Answers wait here.</p><p id="asked">A question.</p>'
    )
    page = open_page(browser, serve(source, events=events))
    offset = """marks => {
      const [from, at] = marks.map(
        mark => document.querySelector(mark).getBoundingClientRect());
      return [Math.round(at.left - from.left), Math.round(at.top - from.top)];
    }"""
    entry = page.locator('[data-lf-margin-for="answered"]')
    row = '[data-lf-margin-for="answered"] .lf-margin-marker > .lf-badges'
    places = {}
    for width, place in ((1440, "rail"), (700, "pin")):
        resized(page, width, 900)
        expect(entry).to_have_attribute("data-lf-place", place)
        expect(entry.locator(".lf-badge-count")).to_have_count(int(counted))
        places[place] = page.evaluate(offset, [row, f"{row} .lf-unread-dot"])

    resized(page, 1440, 900)
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    panel_settled(page, open=False)
    expect(page.locator(".lf-fp-leaf .lf-fp-badge:visible")).to_have_count(int(counted))
    places["leaf"] = page.evaluate(
        offset, [".lf-fp-leaf > svg", ".lf-fp-leaf .lf-fp-news-dot"]
    )
    return places


def test_a_control_s_dot_keeps_its_corner_whether_a_count_shows(browser, serve):
    """A dot keeps its place on what it marks once a count shows beside it: a margin
    entry's unread dot beside its count of threads, in the rail and as a pin
    (`.lf-badges`, controls.css), and the news dot over the leaf of the
    folded panel, whose count of questions stands under it."""
    answer = {
        "kind": "comment",
        "author": "agent",
        "agent": "Claude",
        "revision": 1,
        "text": "One answer.",
        "anchor": {"element": "answered"},
    }
    asked = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": "q",
        "text": "Which comes first?",
        "anchor": {"element": "asked"},
    }
    owed = {
        "kind": "reply",
        "author": "agent",
        "agent": "Claude",
        "revision": 1,
        "parent": "q",
        "responds": "q",
        "question": True,
        "text": "The hatch or the window?",
    }
    alone = _dot_places(browser, serve, [answer], counted=False)
    beside = _dot_places(
        browser,
        serve,
        [answer, {**answer, "text": "Another answer."}, asked, owed],
        counted=True,
    )
    assert beside == alone


def test_the_folded_leaf_stands_still_as_its_marks_come_and_go(browser, serve):
    """The folded panel's leaf keeps its place as its count, news dot and error dot come
    and go, and none of the four lies over another (floating-panel.css, "folded to the
    Leaf icon")."""
    source = leaf_page("Marks", '<p id="told">Words.</p><p id="asked">More.</p>')
    page = open_page(browser, serve(source))
    page.emulate_media(reduced_motion="reduce")
    leaf = page.locator('.lf-fp-leaf > svg[data-lf-icon="leaf"]')
    count, news, error = (
        page.locator(f".lf-fp-leaf .lf-fp-{mark}")
        for mark in ("badge", "news-dot", "error-dot")
    )

    def centre():
        # The leaf turns in place with the agent's state.
        box = leaf.bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    stood = centre()

    def shows(*marks):
        for mark in (count, news, error):
            expect(mark).to_be_visible(visible=mark in marks)
        panel_settled(page, open=False)
        assert centre() == pytest.approx(stood, abs=0.1)
        assert _whole_and_apart(leaf, *marks)

    shows()
    raised_errors.raise_passed(page, "Not saved")
    shows(error)
    panel_comment(serve.page_dir, "One answer.", {"element": "told"}, author="agent")
    told(page)
    shows(error, news)
    ask = {"element": "asked"}
    asked = panel_comment(serve.page_dir, "Which?", ask, author="agent", question=True)
    told(page)
    shows(error, news, count)
    panel_menu(page).locator(".lf-fp-item", has_text="Errors").click()
    page.locator(".lf-fp-close").click()
    shows(news, count)
    reply = {"kind": "reply", "author": "user", "parent": asked, "revision": 1}
    append_carried_log_record(serve.page_dir, {**reply, "text": "The first."})
    told(page)
    shows(news)


def test_thread_count_badges_wear_their_turn_colour_on_the_same_corner(
    browser, serve, subtests
):
    """A margin entry's count badge wears accent blue for threads and agent workflows,
    user green (`--lf-ok-ink`, matching the Leaf icon's Questions count) when any item
    awaits the user, and neutral ink otherwise. It stands on the top-right corner in the
    rail and on a pin, keeping clear of the window's edge on a flush 390px block, and
    under the news dot on the folded Leaf icon."""
    source = leaf_page(
        "Count colours and corner",
        '<p id="fyi">Two non-question threads.</p>'
        '<p id="owed">Two threads, one waiting on me.</p>'
        '<p id="custom">A custom counted contribution.</p>'
        '<div id="flush" style="margin-inline: calc(50% - 50vw); padding: 8px">'
        "Edge-to-edge card.</div>",
    )
    events = [
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "FYI note 1.",
            "anchor": {"element": "fyi"},
        },
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "FYI note 2.",
            "anchor": {"element": "fyi"},
        },
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "ask-owed",
            "text": "Should we ship this now?",
            "anchor": {"element": "owed"},
        },
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": "ask-owed",
            "responds": "ask-owed",
            "question": True,
            "text": "Yes, once you pick the rollout target.",
        },
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Second note on the same paragraph.",
            "anchor": {"element": "owed"},
        },
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Edge note 1.",
            "anchor": {"element": "flush"},
        },
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Edge note 2.",
            "anchor": {"element": "flush"},
        },
    ]
    page = open_page(browser, serve(source, events=events))
    render_controls.contribute_counted_batch(page)

    leaf_count = page.locator(".lf-fp-leaf .lf-fp-badge")
    leaf_dot = page.locator(".lf-fp-leaf .lf-fp-news-dot")
    custom_face = page.locator(
        '[data-lf-margin-for="custom"] [data-lf-margin-entry-key="batch"]'
    )
    custom_count = custom_face.locator("> .lf-badges > .lf-badge-count")
    expect(leaf_count).to_be_visible()
    expect(leaf_dot).to_be_visible()
    expect(custom_count).to_have_text("2")

    # Geometry: count sits under the dot on the folded Leaf icon, and right of it in the
    # rail and on a pin, clear of the 390px right edge including its 2px paper ring.
    assert leaf_count.bounding_box()["y"] > leaf_dot.bounding_box()["y"]
    for width, place in ((1440, "rail"), (700, "pin")):
        resized(page, width, 900)
        for target_id in ("fyi", "owed"):
            cluster = page.locator(f'[data-lf-margin-for="{target_id}"]')
            expect(cluster).to_have_attribute("data-lf-place", place)
            count = cluster.locator(".lf-margin-marker > .lf-badges > .lf-badge-count")
            dot = cluster.locator(".lf-margin-marker > .lf-badges > .lf-unread-dot")
            expect(count).to_have_text("2")
            expect(dot).to_be_visible()
            assert count.bounding_box()["x"] > dot.bounding_box()["x"], (
                place,
                target_id,
            )

    resized(page, 390, 844)
    flush = page.locator('[data-lf-margin-for="flush"]')
    expect(flush).to_have_attribute("data-lf-place", "pin")
    flush_count = flush.locator(".lf-margin-marker > .lf-badges > .lf-badge-count")
    expect(flush_count).to_have_text("2")
    c_box = flush_count.bounding_box()
    assert c_box["x"] + c_box["width"] + 2 <= 390, c_box

    # Colours across both schemes: neutral ink, accent blue (threads and agent
    # workflow), and user green (a question overriding thread and workflow).
    resized(page, 1440, 900)
    for scheme in ("light", "dark"):
        with subtests.test(scheme=scheme):
            page.emulate_media(color_scheme=scheme)
            accent = token_colour(page, "--lf-accent")
            ok_ink = token_colour(page, "--lf-ok-ink")
            ink = token_colour(page, "--lf-ink")

            expect(leaf_count).to_have_css("color", ok_ink)
            expect(
                page.locator('[data-lf-margin-for="fyi"] .lf-badge-count')
            ).to_have_css("background-color", accent)
            expect(
                page.locator('[data-lf-margin-for="owed"] .lf-badge-count')
            ).to_have_css("background-color", ok_ink)

            custom_face.evaluate(
                "el => { delete el.dataset.lfAgentWorkflow; delete el.dataset.lfTurn; }"
            )
            expect(custom_count).to_have_css("background-color", ink)
            custom_face.evaluate("el => { el.dataset.lfAgentWorkflow = 'working'; }")
            expect(custom_count).to_have_css("background-color", accent)
            custom_face.evaluate("el => { el.dataset.lfTurn = 'user'; }")
            expect(custom_count).to_have_css("background-color", ok_ink)


@pytest.mark.parametrize("width", [390])
def test_merge_film_play_continues_from_the_displayed_moment(browser, serve, width):
    source = named_source("wt-merge")
    page = open_page(browser, serve(source))
    resized(page, width, 900)
    play = page.locator(".film-play")
    slider = page.locator(".film-scrub")
    # Read the first painted frame within the trusted click, before playback advances.
    play.evaluate(
        "button => button.addEventListener('click', () => {"
        "window.firstPlayPosition = document.querySelector('.film-scrub').value;"
        "})"
    )
    arrival = slider.input_value()
    assert float(arrival) > 0
    play.click()
    assert page.evaluate("window.firstPlayPosition") == arrival
    play.click()

    page.reload()
    wait_until_ready(page)
    if width < 560:
        page.locator(".film-settings summary").click()
    page.locator("input[name=film-flag-moved]").uncheck()
    play.evaluate(
        "button => button.addEventListener('click', () => {"
        "window.firstPlayPosition = document.querySelector('.film-scrub').value;"
        "})"
    )
    changed = slider.input_value()
    play.click()
    assert page.evaluate("window.firstPlayPosition") == changed
    play.click()
    slider.focus()
    page.keyboard.press("End")
    expect(play).to_have_text("Replay")
    play.click()
    assert page.evaluate("window.firstPlayPosition") == "0"
    play.click()


def test_a_search_field_shows_one_clear_mark_in_safari(webkit_browser, serve):
    page = open_page(
        webkit_browser,
        serve(leaf_page("Search", '<lf-filter id="rows"><p>One</p></lf-filter>')),
    )
    resized(page, 390, 844)
    field = page.locator("#rows input")
    field.fill("One")
    field.blur()
    shown = field.screenshot()
    field.evaluate("input => { input.type = 'text'; }")
    assert field.screenshot() == shown
