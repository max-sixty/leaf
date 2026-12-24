"""A word with no place to break, such as an address, stays inside a widget on a phone."""

import pytest
from playwright.sync_api import expect
from render_harness import leaf_page, open_page, root_overflow

pytestmark = pytest.mark.shifts_unsurveyed

ADDRESS = "https://ci.example.com/builds/8f974a0d6d2b41c5a2f0/settlement/ledger.parquet"

# Each widget holding the address, what a finger presses to show it, and the box it
# stays in.
WIDGETS = {
    "a contents list": (
        f'<lf-toc id="contents" open></lf-toc><h2 id="long">{ADDRESS}</h2>',
        None,
        "#contents",
    ),
    "a side list's drawer": (
        f"""<lf-tabs id="queue" list="side">
<lf-tab id="one" label="{ADDRESS}" group="{ADDRESS}" summary="{ADDRESS}"><p>One.</p></lf-tab>
<lf-tab id="two" label="Two"><p>Two.</p></lf-tab></lf-tabs>""",
        "#queue .lf-tabbar-toggle",
        "#queue > .lf-tabstrip",
    ),
    "a deck's Summary": (
        f"""<lf-deck id="deck"><lf-group id="ask" label="{ADDRESS}"><h3>{ADDRESS}</h3>
<lf-options id="pick"><lf-option id="yes">Yes</lf-option>
<lf-option id="no">No</lf-option></lf-options></lf-group></lf-deck>""",
        "#deck .lf-deck-summary",
        "#deck .lf-deck-end",
    ),
    "a heading beside a tally": (
        f"""<div id="row" style="display: flex"><h3>{ADDRESS}</h3>
<lf-tally id="left" for="deck"></lf-tally></div>""",
        None,
        "#row",
    ),
}


def test_a_word_with_no_place_to_break_stays_in_its_widget(browser, serve, subtests):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Long words",
                "<h1>Long words</h1>"
                + "".join(markup for markup, _, _ in WIDGETS.values()),
            )
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True
        ),
    )
    for name, (_, press, box) in WIDGETS.items():
        with subtests.test(name):
            if press:
                page.locator(press).tap()
            held = page.locator(box)
            expect(held).to_be_visible()
            past = held.evaluate("box => box.scrollWidth - box.clientWidth")
            page.keyboard.press("Escape")
            assert past <= 0
    assert root_overflow(page) == 0


def test_words_a_person_can_type_stay_in_their_box_on_an_author_s_own_layout(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Typed words",
                f"""<h1>Typed words</h1><lf-draft id="note"><pre>See {ADDRESS}</pre></lf-draft>
<lf-group id="ask"><h2>Which build?</h2><lf-options id="pick">
<lf-option id="one">{ADDRESS}</lf-option><lf-option id="two">Neither</lf-option>
</lf-options></lf-group>""",
                layout=None,
            )
        ),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    for box in ("#note > .lf-markdown-body", "#one"):
        held = page.locator(box)
        expect(held).to_contain_text(ADDRESS)
        assert held.evaluate("box => box.scrollWidth - box.clientWidth") <= 0, box
