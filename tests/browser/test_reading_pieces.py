"""The page's reading kept in pieces (readings/passages.js, `readingPart`), where a
browser's answer decides it: which slot shows a host's child, since a browser assigns a
child to one slot where the runtime tests' DOM assigns it to every slot that would take
it, and which words a search can reach, which it reads off computed styles."""

import pytest
from in_page import reading_pieces
from render_cases_interaction import live_url
from render_harness import open_page

# The test stages content into the page by script, which moves what follows it.
pytestmark = pytest.mark.shifts_unsurveyed

PAGE = """<!doctype html>
<html lang="en"><head><title>Reading pieces</title></head>
<body><main><h1>Reading pieces</h1><p id="outro">The outro closes the page.</p></main>
</body></html>"""


@pytest.mark.parametrize(
    ("first", "change"),
    [("", "add"), ("<slot></slot>", "remove")],
    ids=["a slot put in one part", "a slot taken out of one part"],
)
def test_a_slot_moving_a_child_between_parts_changes_both(
    browser, serve, first, change
):
    page = open_page(browser, live_url(serve(PAGE)))
    words = reading_pieces.slot_move(page, first, change)
    assert words["kept"] == words["fresh"]


def test_a_search_finds_each_match_in_prose_and_every_part_in_reading_order(
    browser, serve
):
    """A search reads a part only once it reaches it, so whoever takes its matches a few at
    a time reads no part ahead of them."""
    page = open_page(browser, live_url(serve(PAGE)))
    assert reading_pieces.needles(page) == [
        ["needle in the intro", False],
        ["a needle in a", False],
        ["needle between", False],
        ["b needle in b", True],
        ["needle again in b", True],
        ["last needle", True],
    ]
