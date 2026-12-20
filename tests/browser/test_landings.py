"""A widget can use the result of a reveal in the same gesture."""

import pytest
from in_page import landings
from render_harness import leaf_page, open_page, scroll_settled

PAGE = leaf_page(
    "Widget reveal",
    """
<h1>Widget reveal</h1>
<button id="press" type="button" style="position:fixed;top:1rem;right:1rem">Reveal the result</button>
<div style="height: 3000px"></div>
<p id="result">The result</p>
<div style="height: 1000px"></div>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_reveal_uses_the_new_layout_and_lands_in_the_click(request, serve, engine):
    page = open_page(request.getfixturevalue(engine), serve(PAGE))
    press = page.locator("#press")
    landings.reveal_on_press(press)
    press.click()
    at = float(press.get_attribute("data-at"))
    assert at > 2000
    scroll_settled(page)
    assert page.evaluate("scrollY") == at
    assert float(press.get_attribute("data-bottom")) == pytest.approx(
        page.locator("#result").evaluate("node => node.getBoundingClientRect().bottom"),
        abs=1,
    )
    assert page.locator("#result").evaluate(
        "node => node.getBoundingClientRect().bottom <= innerHeight + 1"
    )
