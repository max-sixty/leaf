"""Tests scheduled by the measured cost of their boundary."""

from datetime import UTC, datetime, timedelta

import pytest
from in_page import leaf_commands, work_items
from playwright.sync_api import expect
from render_harness import (
    clocked,
    expect_panel_says,
    expect_questions,
    holding,
    leaf_page,
    open_page,
    panel_settled,
    resized,
    round_trip,
    show_done,
)

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("width", [1200, 390])
def test_a_completed_question_stays_reachable_through_questions(browser, serve, width):
    """An answered question stays in Questions under Done, which closes and reopens
    through its routes, and finishing the page preserves the route back through the
    answer. The answer that leaves nothing on the user confirms with the Leaf icon's
    brief green check."""
    page = open_page(
        clocked(browser, native_frames=True),
        serve(
            leaf_page(
                "One decision",
                '<h1>One decision</h1><lf-group id="only-decision" label="Pick one"><h2 id="only-decision-h">Pick one</h2>'
                '<lf-options id="only">'
                '<lf-option id="first">First</lf-option>'
                '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
            )
        ),
    )

    resized(page, width, 844)
    # `q` travels to the question and Tab steps onto a mark, whose digit answers it. Tab
    # rather than the digit straight off the arrival, because where an arrival lands is
    # not this test's subject and it should not go red when that moves.
    page.keyboard.press("q")
    expect(page.locator("#only-decision")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#only .lf-pick").first).to_be_focused()
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("1")
    holding(page, held, 1, "the option answer")
    pending = work_items.question(page, "widget:only")
    # The press answers the question in its own task, before the server's reading.
    assert (pending["answer"], pending["state"], pending["unanswered"]) == (
        {"value": ["first"]},
        "ended",
        False,
    )
    rendered(page)
    # Freeze the timer before the server answer lands so a slow host cannot expire the
    # 1.2 s dwell.
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    expect_questions(page, 0)
    expect(page.locator(".lf-fp-peek")).to_be_hidden()
    expect(page.locator(".lf-fp-leaf")).to_have_attribute("data-lf-cleared", "")
    expect(page.locator('.lf-fp-badge > svg[data-lf-icon="check"]')).to_be_visible()
    page.clock.run_for(1200)
    expect(page.locator(".lf-fp-leaf")).not_to_have_attribute("data-lf-cleared", "")
    # Advance past the answering-step hold so any queued empty notice would surface.
    page.clock.run_for(4000)
    expect(page.locator(".lf-fp-field leaf-text")).not_to_have_attribute(
        "data-lf-says", "notice"
    )
    expect_panel_says(page, "No questions", says=False)
    page.clock.resume()

    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    done = show_done(page)
    expect(done).to_have_count(1)
    expect(done).to_contain_text("Pick one")
    expect(done).to_contain_text("First")
    expect(page.locator('.lf-fp-work-item[data-lf-list="user"]')).to_have_count(0)

    reading = work_items.question(page, "widget:only")
    assert {
        key: reading[key] for key in ("widget", "prompt", "answer", "answered")
    } == {
        "widget": {"id": "only", "tag": "lf-options"},
        "prompt": {"text": "Pick one", "target": "only-decision"},
        "answer": {"value": ["first"]},
        "answered": True,
    }

    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, open=False)

    # With nothing left on the user, Questions opens on its folded Done.
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, view="work-list")
    expect(show_done(page)).to_have_count(1)
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    panel_settled(page, open=False)

    page.locator("h1").focus()
    leaf_commands.go_to_work(page, "widget:only")
    expect(page.locator("#only-decision")).to_be_focused()
