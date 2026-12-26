"""Tests scheduled by the measured cost of their boundary."""

from in_page import controls_press_away
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_harness import (
    leaf_page,
    open_page,
    select,
)

from journeys.controls import centre, drag, tap


def select_paragraph(page, selector):
    """Drag across most of one paragraph."""
    box = page.locator(selector).bounding_box()
    select(
        page,
        (box["x"] + 4, box["y"] + 6),
        (box["x"] + box["width"] - 8, box["y"] + box["height"] - 6),
        steps=16,
    )


def test_a_press_away_puts_the_anchored_comment_box_away(browser, serve):
    page = open_page(browser, serve(PANEL_PAGE))
    # The empty box may rest beside the block focus lands on, where the margin has room
    # for it (`data-lf-rest`); the bar a selection opens is the one a press puts away.
    bar = page.locator(".lf-anchored-comment-box:not([data-lf-rest])")
    outside = centre(page.locator("h1"))
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    # Selecting the words typed in its field past its edge leaves it standing.
    drag(page, centre(bar.locator(".lf-response-control")), outside)
    expect(bar).to_be_visible()
    tap(page, outside)
    expect(bar).to_be_hidden()
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    page.mouse.click(*outside)
    expect(bar).to_be_hidden()
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    page.keyboard.press("Escape")
    expect(bar).to_be_hidden()


def test_a_press_survives_a_frame_return_but_ends_when_its_document_loses_input(
    webkit_browser, serve
):
    page = open_page(
        webkit_browser,
        serve(
            leaf_page(
                "A press across frame focus",
                """
<label>Parent editor<input id="parent-editor"></label>
<button id="handoff">Return to the preview</button>
<lf-sample id="preview" label="Preview">
  <template id="preview-document" data-sample>
    <input id="child-editor" value="Preview input">
  </template>
</lf-sample>
""",
            )
        ),
    )
    handoff = page.get_by_role("button", name="Return to the preview")
    controls_press_away.return_to_sample_on_press(handoff, "preview")
    controls_press_away.hear_presses_away(page)
    parent = page.get_by_role("textbox", name="Parent editor")
    child = page.frame_locator("#preview iframe").locator("#child-editor")
    child.click()
    parent.click()
    controls_press_away.count_from_now(page)
    handoff.click()
    heard = controls_press_away.presses_heard(page)
    # The window blurs as focus enters the frame, while the document keeps input, so
    # the page's input readers hear no blur and the press completes.
    assert True in heard["windowBlurs"], heard
    assert (heard["inputBlurs"], heard["completed"]) == ([], 1), heard

    # Losing the child document's input is a real departure, even while the parent
    # document stays active. Its held press must not complete when release arrives.
    preview = page.locator("#preview iframe").element_handle().content_frame()
    assert preview
    controls_press_away.hear_presses_away(preview)
    child.click()
    controls_press_away.count_from_now(preview)
    page.mouse.move(*centre(child))
    page.mouse.down()
    parent.focus()
    assert child.evaluate("document.hasFocus()") is False
    page.mouse.up()
    heard = controls_press_away.presses_heard(preview)
    assert (heard["completed"], heard["inputBlurs"]) == (0, [False]), heard
