"""Pasting a formatted passage into a text field."""

import pytest
from playwright.sync_api import expect
from render_harness import draft_control, leaf_page, open_page, page_comment

pytestmark = pytest.mark.shifts_unsurveyed

PASSAGE = leaf_page(
    "Formatted paste",
    """<h1>Formatted paste</h1>
<section id="passage"><h2>The spring menu</h2>
<p>We open <strong>every day</strong>, as <a href="https://a.example/menu">the menu</a> says.</p>
<ul><li>Soup, <a href="#note">below</a></li><li>Bread</li></ul></section>
<lf-draft id="note"><pre>Saved words.</pre></lf-draft>""",
)
PASTED = """## The spring menu

We open **every day**, as [the menu](https://a.example/menu) says.

- Soup, [below](#note)
- Bread"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("field", ["draft", "comment"])
def test_a_formatted_passage_pastes_as_markdown(engine, field, request, serve):
    """A passage copied from a page keeps its links, emphasis and lists in the field it is
    pasted into, and one undo takes it out."""
    page = open_page(request.getfixturevalue(engine), serve(PASSAGE))
    page.evaluate(
        """() => getSelection().selectAllChildren(document.getElementById("passage"))"""
    )
    page.keyboard.press("ControlOrMeta+c")
    page.evaluate("getSelection().removeAllRanges()")
    if field == "draft":
        draft_control(page, "edit", "note").click()
        editor = page.locator("#note leaf-text")
    else:
        editor = page_comment(page)
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    page.keyboard.press("ControlOrMeta+v")
    expect(editor).to_have_js_property("value", PASTED)
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "")
