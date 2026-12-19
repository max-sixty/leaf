"""Leaf's glides: a landing's glide lands its destination where the page's layout puts
it once the glide ends, however that layout changes during the glide, and a later
landing takes the glide over."""

import pytest
from in_page import glides
from render_harness import held_frames, leaf_page, open_page, scroll_settled

FILLER = "".join(
    f"<p>Paragraph {i}. " + "Words to read. " * 20 + "</p>" for i in range(30)
)

PAGE = leaf_page(
    "Glides",
    f"""
<h1 id="top">Glides</h1>
<p><button id="press" type="button" style="position: fixed; bottom: 1rem; right: 1rem">
  Land</button></p>
<div id="above" style="height: 40px"></div>
<h2 id="up">Up</h2>
{FILLER}
<div id="between" style="height: 40px"></div>
{FILLER}
<p id="start">The press starts here.</p>
{FILLER}
<div id="below" style="height: 40px"></div>
<h2 id="down">Down</h2>
{FILLER}
<div id="end"><div id="taller"></div><p>End</p></div>
{FILLER}
""",
)


@pytest.mark.parametrize(
    ("to", "block", "changes"),
    [
        # Above the window and below the destination: scroll anchoring would move the
        # page and leave the destination.
        ("top", "start", [("between", 62)]),
        # Above the destination and the window.
        ("up", "start", [("above", 62)]),
        # Below the window and above the destination.
        ("down", "start", [("below", 62)]),
        # Above the window and below it, by as much: anchoring would move the page by
        # what the page's height doesn't change by.
        ("top", "start", [("between", 62), ("below", 18)]),
        # In the destination, above the end a landing at its end aligns.
        ("end", "end", [("taller", 80)]),
    ],
    ids=["below-destination", "above-destination", "below-window", "cancelling", "end"],
)
@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_landing_s_glide_lands_its_destination_where_layout_moves_it(
    request, serve, engine, to, block, changes
):
    """A press that lands a destination smoothly, and changes the heights of boxes as it
    does, glides to where an instant landing then would leave the destination, though
    the change moves the destination under the glide or would have scroll anchoring
    move the page."""
    page = open_page(request.getfixturevalue(engine), serve(PAGE))
    page.set_viewport_size({"width": 1000, "height": 700})
    # The press lands the destination smoothly, as a widget brings what it shows into
    # view, and changes boxes' heights in the same task, as a list it redraws changes.
    glides.land_on_press(page.locator("#press"), [[to, block]], changes)
    page.locator("#start").scroll_into_view_if_needed()
    scroll_settled(page)
    with held_frames(page) as step:
        page.locator("#press").click()
        step(12)
    scroll_settled(page)
    landed = glides.instant_landing(page.locator(f"#{to}"), block)
    assert landed["still"] == landed["at"], landed


# Two columns, with a heading in each, and a box above each heading.
SECOND = leaf_page(
    "Second landing",
    """
<h1>Second landing</h1>
<p><button id="press" type="button" style="position: fixed; bottom: 1rem; right: 1rem">
  Land</button></p>
<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem">
  <div>
    <div style="height: 2000px"></div>
    <div id="above" style="height: 10px"></div>
    <div style="height: 1000px"></div>
    <h2 id="first">First</h2>
    <div style="height: 3000px"></div>
  </div>
  <div>
    <div style="height: 3100px"></div>
    <div id="over-second" style="height: 10px"></div>
    <h2 id="second">Second</h2>
    <div style="height: 3000px"></div>
  </div>
</div>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_second_landing_takes_the_glide_the_first_set_off(request, serve, engine):
    """A landing on a heading the window shows, and will show where a glide under way
    lands, moves nothing at once, and takes that glide from the landing that set it off.
    Content that then grows above both headings, more above the first, leaves the page
    where it shows the second, rather than where the first's heading went, or where the
    first landing aimed, or where the glide stood."""
    page = open_page(request.getfixturevalue(engine), serve(SECOND))
    page.set_viewport_size({"width": 1000, "height": 700})
    page.locator("#first").evaluate(
        "first => scrollTo(0, first.getBoundingClientRect().top + scrollY - 300)"
    )
    glides.land_on_press(
        page.locator("#press"),
        [["first", "start"], ["second", "nearest"]],
        [["above", 1210], ["over-second", 810]],
    )
    scroll_settled(page)
    with held_frames(page) as step:
        page.locator("#press").click()
        step(12)
    scroll_settled(page)
    landed = glides.instant_landing(page.locator("#second"), "nearest")
    assert landed["still"] == landed["at"], landed


@pytest.mark.parametrize(
    ("grown", "style"),
    [
        ("below", "height: 190px"),
        ("down", "padding-bottom: 80px"),
        # Undrawn for the glide's first frames, as content grows above it.
        ("down", "display: none"),
    ],
    ids=["above-subject", "subject", "hidden"],
)
@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_card_s_room_made_past_a_landing_holds_as_layout_moves_its_subject(
    request, serve, engine, grown, style
):
    """A press that lands a heading at the window's centre and opens a card 420px tall
    under it glides to where the card fits under the heading, though content above the
    heading, or the heading itself, then grows as the page glides (comment-placement.js,
    `makeRoom`), or the heading is briefly not drawn."""
    page = open_page(request.getfixturevalue(engine), serve(PAGE))
    page.set_viewport_size({"width": 1000, "height": 700})
    glides.room_on_press(page.locator("#press"), "down", grown, style)
    page.locator("#start").scroll_into_view_if_needed()
    scroll_settled(page)
    with held_frames(page) as step:
        page.locator("#press").click()
        step(3)
        page.evaluate("document.getElementById('down').style.display = ''")
        step(9)
    scroll_settled(page)
    assert glides.room_left(page.locator("#down")) == pytest.approx(0, abs=1)
