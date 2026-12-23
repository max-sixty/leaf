"""Glosses: the widget that explains a phrase in place."""

import re

import pytest
from in_page import focus
from playwright.sync_api import expect
from render_harness import (
    leaf_page,
    open_page,
    select,
    word_point,
)

from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed


def test_another_auto_popover_can_dismiss_a_gloss_before_its_open_is_reported(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Gloss beside another popover",
                '<h1>Rollout</h1><p><lf-gloss id="term">cohort'
                "<span popover>A group of users.</span></lf-gloss></p>"
                '<div id="other" popover>Rollout options</div>',
            )
        ),
    )
    card = page.locator("#term [popover]")
    mark = page.get_by_role("button", name="Explain “cohort”")
    expect(mark).to_have_attribute("aria-expanded", "false")
    card.evaluate(
        """card => {
          window.glossToggle = null;
          card.addEventListener('toggle', event => {
            window.glossToggle = event.newState;
          }, {once: true});
          card.showPopover();
          document.querySelector('#other').showPopover();
        }"""
    )
    page.wait_for_function("window.glossToggle !== null")
    assert page.locator(":popover-open").evaluate_all(
        "popovers => popovers.map(popover => popover.id)"
    ) == ["other"]
    expect(mark).to_have_attribute("aria-expanded", "false")
    card.evaluate("card => card.showPopover()")
    expect(mark).to_have_attribute("aria-expanded", "true")
    card.evaluate("""card => {
      card.hidePopover();
      card.closest('lf-gloss').querySelector('button').click();
    }""")
    expect(card).to_be_visible()
    expect(mark).to_have_attribute("aria-expanded", "true")


def test_a_touch_does_not_change_a_held_mouse_press_on_a_gloss(browser, serve):
    context = browser.new_context(
        viewport={"width": 520, "height": 400}, has_touch=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Gloss press",
                '<h1>Rollout</h1><p><lf-gloss id="term" '
                'style="display:inline-block;touch-action:none;user-select:none">'
                "walking skeleton<span popover>A thin path.</span></lf-gloss></p>",
            )
        ),
        context=context,
    )
    # The touch held beside the mouse's press is Chromium's input protocol, and
    # Playwright's Firefox tap on these words gives no click, as a real tap does.
    cdp = devtools(page)
    phrase = page.locator("#term")
    card = phrase.locator("[popover]")
    phrase.tap(position={"x": 15, "y": 8})
    expect(card).to_be_visible()
    box = phrase.bounding_box()
    assert box is not None
    x, y = box["x"] + 15, box["y"] + 8
    page.mouse.move(x, y)
    page.mouse.down()
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": x + 25, "y": y}]},
    )
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchMove", "touchPoints": [{"x": x + 200, "y": y + 50}]},
    )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.mouse.up()
    expect(card).to_be_hidden()


def test_a_nested_platform_control_does_not_pin_its_gloss(browser, serve):
    """A nested control owns its click even when its platform contract is an ARIA role."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "gloss control",
                "<h1>Term</h1><p><lf-gloss>"
                'term <span role="button" tabindex="0">work it</span>'
                "<span popover>An explanation.</span></lf-gloss></p>",
            )
        ),
    )
    control = page.get_by_role("button", name="work it", exact=True)
    bubble = page.get_by_role("note")
    control.hover()
    # The nested control's face says its name, so the gloss around it previews.
    expect(page.locator(".lf-preview .lf-preview-detail")).to_have_text(
        "An explanation."
    )
    control.click()
    page.mouse.move(0, 0)
    focus.release_focus(page)
    expect(bubble).to_be_hidden()


# Enough reading to stand a gloss out of the window, below or above it.
GLOSS_FILLER = "".join(f"<p>Reading context {n}.</p>" for n in range(60))


def test_a_closed_gloss_s_explanation_is_no_part_of_its_sentence(browser, serve):
    """The explanation is a popover the reader opens beside the phrase, so the page
    says none of its words (readings/passages.js, `says`), and the sentence reads from
    the phrase straight on to the words after the gloss: search finds it while words
    only the explanation holds match nothing, and a drag across it quotes the words
    the user sees."""
    sentence = "static analysis of the orchestration file"
    source = leaf_page(
        "gloss sentence",
        '<h1>Call view</h1><p id="intro">The call view is a scoped <lf-gloss>static '
        "analysis<span popover>CallDiff is syntax-derived. Runtime scheduling can add "
        "edges the static tree cannot see.</span></lf-gloss> of the orchestration "
        "file. Its source coordinates open lines in the patch.</p>",
    )
    page = open_page(browser, serve(source))
    page.keyboard.press("/")
    search = page.get_by_role("searchbox", name="Search page text")
    status = page.locator(".lf-page-search-status")
    search.fill(sentence)
    expect(status).to_have_text("1 of 1")
    search.fill("runtime scheduling")
    expect(status).to_have_text("0 of 0")
    search.press("Escape")
    expect(status).to_be_hidden()

    intro = page.locator("#intro")
    start, end = word_point(intro, "static"), word_point(intro, "file")
    select(page, (start["x"], start["y"]), (end["x"], end["y"]))
    page.locator(".lf-response-control").click()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        re.compile(rf"^“{sentence}\.?”$")
    )


# Whether `card` takes a press in the window: the middle of what of it the window holds
# lands on it, whatever stands over it. Nothing on the card turns presses off, so a card
# that takes none isn't drawn there. A card its anchor's visibility hides takes none in
# every engine, though Chromium's computed `visibility` doesn't say so.
CARD_DRAWN = """(card) => {
  const box = card.getBoundingClientRect();
  const left = Math.max(box.left, 0), right = Math.min(box.right, innerWidth);
  const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
  return left < right && top < bottom && document
    .elementsFromPoint((left + right) / 2, (top + bottom) / 2)
    .some((hit) => card.contains(hit));
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_open_card_leaves_the_window_with_its_phrase(request, serve, engine):
    """A card the user opened stands at its phrase. Scrolled out of the window with the
    phrase, above it or below, the card draws nothing there, and it stands at the phrase
    again, still open, as the phrase comes back. Firefox before 163 would hold it pinned
    to the window's edge, over whatever the page shows there."""
    source = leaf_page(
        "gloss scrolled away",
        f"""
<h1>Rollout</h1>{GLOSS_FILLER}
<p>Start with a <lf-gloss id="gloss-path">walking skeleton<span popover>A thin,
end-to-end path through the real system.</span></lf-gloss>.</p>{GLOSS_FILLER}
""",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    phrase = page.locator("#gloss-path")
    card = page.locator("#gloss-path [popover]")
    phrase.scroll_into_view_if_needed()
    phrase.click(position={"x": 20, "y": 8})
    mark = page.get_by_role("button", name="Explain “walking skeleton”")
    expect(mark).to_have_attribute("aria-expanded", "true")
    held = card.element_handle()
    page.wait_for_function(CARD_DRAWN, arg=held)

    # Past the phrase, so it stands above the window, then back before it, so it stands
    # below.
    for away in (2000, -2000):
        page.mouse.move(5, 300)
        page.mouse.wheel(0, away)
        expect(phrase).not_to_be_in_viewport()
        page.wait_for_function(f"(card) => !({CARD_DRAWN})(card)", arg=held)
        page.mouse.wheel(0, -away)
        expect(phrase).to_be_in_viewport()
        page.wait_for_function(CARD_DRAWN, arg=held)
        apart = page.evaluate(
            """([phrase, card]) => {
              const p = phrase.getBoundingClientRect(), c = card.getBoundingClientRect();
              return Math.min(Math.abs(c.top - p.bottom), Math.abs(p.top - c.bottom));
            }""",
            [phrase.element_handle(), held],
        )
        assert apart < 16, f"the card stands {apart}px from its phrase"
    expect(mark).to_have_attribute("aria-expanded", "true")


def test_a_card_longer_than_the_window_scrolls_to_its_last_words(browser, serve):
    """An explanation longer than a phone's window stands inside the window and scrolls,
    so its last words can be read."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "long gloss",
                f"""
<h1>Rollout</h1>
<p>Start with a <lf-gloss id="long">walking skeleton<span popover>{"A thin, end-to-end path through the real system. " * 40}
<strong>The last words.</strong></span></lf-gloss>.</p>
""",
            )
        ),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    page.locator("#long").click(position={"x": 20, "y": 8})
    card = page.locator("#long [popover]")
    expect(card).to_be_visible()
    box = card.bounding_box()
    assert box["y"] >= 0 and box["y"] + box["height"] <= 844
    last = card.get_by_text("The last words.")
    last.scroll_into_view_if_needed()
    expect(last).to_be_in_viewport(ratio=1)
