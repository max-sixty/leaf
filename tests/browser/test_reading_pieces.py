"""The one walk of the page's words (readings/passages.js, `PageWalk`), where a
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
    page = open_page(browser, live_url(serve(PAGE)))
    assert reading_pieces.needles(page) == [
        "needle in the intro",
        "a needle in a",
        "needle between",
        "b needle in b",
        "needle again in b",
        "last needle",
    ]


# What the page says, how a person types it, and the words the search finds.
WRITTEN = [
    ("Überblick: vier Wochen", "uberblick", ["Überblick"]),
    ("Gro\u0308\u00dfe zählt", "Größe", ["Gro\u0308ße"]),
    ("Gro\u0308\u00dfe zählt", "grosse", ["Gro\u0308ße"]),
    ("Stop\u203c Look", "!", ["\u203c"]),
    ("Le Cafe\u0301 ferme", "café", ["Cafe\u0301"]),
    ("ثم وصُحّحت القائمة", "وصححت", ["وصُحّحت"]),
    ("زر إلغاء الطلب", "الغاء", ["إلغاء"]),
    ("send an SMS by 24 May", "ＳＭＳ", ["SMS"]),
    ("send an SMS by 24 May", "２４\u3000ｍａｙ", ["24 May"]),
    ("予約カード", "ｶｰﾄ", []),
    ("予約カード", "カート", []),
    ("한국어 문서", "하", []),
    ("हिन्दी की किताब", "का", []),
    ("na<em>i\u0308</em>ve reading", "naive", ["na|i\u0308|ve"]),
]


@pytest.mark.parametrize(
    "engine",
    ["browser", "firefox_browser", "webkit_browser"],
    ids=["chromium", "firefox", "webkit"],
)
def test_a_search_finds_a_word_however_its_letters_are_written(request, serve, engine):
    """Accents, vowel points, width and case don't matter, as in the browser's own find,
    and marks that make another letter do."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(PAGE)))
    # A page long enough that its letters are read in more than one piece.
    long = f"<p>{'zz ' * 5000}</p>"
    said = dict.fromkeys(w[0] for w in WRITTEN)
    markup = long + "".join(f"<p>{words}</p>" for words in said)
    found = reading_pieces.finds(page, markup, [typed for _, typed, _ in WRITTEN])
    assert found == [words for _, _, words in WRITTEN]
