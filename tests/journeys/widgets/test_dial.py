"""Tests scheduled by the measured cost of their boundary."""

import pytest
from playwright.sync_api import expect
from render_harness import leaf_page, open_page, preview_parts

pytestmark = pytest.mark.shifts_unsurveyed


def depth(page, label):
    """Press a depth with the pointer where it stands, as the reader does."""
    box = page.locator("lf-dial .lf-dial-depth", has_text=label).bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)


def test_a_section_without_a_gist_folds_whole(browser, serve):
    """Skim kept every heading, so a section the author gave no gist still showed its
    heading over nothing. A heading stands only for a lede or gist it heads, in a
    `section`, in flat markup or inside a `header`, so such a section folds whole. It
    joins the gap before it, under one ⋯ whose preview names the sections it holds:
    a gist-less section after a nested one drew a second ⋯ under the first."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<hgroup id="title"><h1>Report</h1></hgroup>'
                '<p class="lf-lede">What happened.</p><lf-dial id="dial">'
                '<section id="cause"><h2>Cause</h2>'
                '<p class="gist" id="cause-gist">The key changed '
                '(<a id="cause-link" href="#impact">see impact</a>).</p>'
                '<section id="detail"><h3 id="detail-heading">Detail</h3>'
                '<p id="detail-0">How the key changed.</p></section></section>'
                '<section id="method"><h2 id="method-heading">Method</h2>'
                '<p id="method-0">How we measured.</p></section>'
                '<section id="impact"><header><h2 id="impact-heading">Impact</h2>'
                '<p id="impact-byline">By the on-call team.</p></header>'
                '<p class="gist">Checkout slowed.</p></section>'
                '<h2 id="fix-heading">Fix</h2><p class="gist">Roll back.</p>'
                '<h3 id="steps-heading">Steps</h3><p id="steps-0">First this.</p>'
                '<h2 id="appendix-heading">Appendix</h2><p id="appendix-0">Raw.</p>'
                "</lf-dial>",
            )
        ),
    )
    depth(page, "Skim")
    for kept in (
        "#title h1",
        "#cause h2",
        "#cause-gist",
        "#impact-heading",
        "#fix-heading",
    ):
        expect(page.locator(kept)).to_be_visible()
    for folded in (
        "#detail-heading",
        "#method-heading",
        "#method-0",
        "#impact-byline",
        "#steps-heading",
        "#appendix-heading",
        "#appendix-0",
    ):
        expect(page.locator(folded)).to_be_hidden()
    # One ⋯ for each gap: Cause's rest with Method, the byline, and Fix's rest.
    expect(page.locator("main .lf-dial-more")).to_have_count(3)
    gap = page.locator("#cause .lf-dial-more button")
    assert preview_parts(gap) == ["Show the rest", "Detail", "Method"]
    assert preview_parts(page.locator("#impact .lf-dial-more button")) == [
        "Show the rest"
    ]
    # A top-level ⋯ sibling and authored link inside the flat dial keep Leaf's preview face.
    assert preview_parts(page.locator("lf-dial > .lf-dial-more button")) == [
        "Show the rest",
        "Steps",
        "Appendix",
    ]
    assert "Impact" in preview_parts(page.locator("#cause-link"))
    gap.click()
    expect(page.locator("#detail-heading")).to_be_visible()
    expect(page.locator("#method-heading")).to_be_visible()
    expect(page.locator("#appendix-heading")).to_be_hidden()
    depth(page, "Read")
    expect(page.locator("main [hidden]")).to_have_count(0)
