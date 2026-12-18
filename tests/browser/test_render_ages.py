"""An age an author writes (`lf-age`) is drawn over the time they wrote, which stays
the page's words."""

from datetime import UTC, datetime, timedelta

import pytest
from in_page import comment_capture
from model_folds import leaf_page
from render_harness import open_page


def _ages_page():
    recent = (datetime.now(UTC) - timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    return leaf_page(
        "Ages",
        f'<h1>Runs</h1><p id="ran">The import last ran <lf-age datetime="{recent}"'
        ">recent run</lf-age>, and nothing has failed since.</p>",
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_age_is_quoted_by_the_time_its_author_wrote(engine, request, serve):
    """The reader sees how long ago, and the page's reading keeps the time the file
    holds: a double-click on the age's figure quotes that time, so a comment on an age
    keeps its passage when the age ticks. Firefox selects the figure because a
    zero-width no-break space leads the drawn words (age.js): with them flush against
    their host's start it selects nothing there."""
    page = open_page(request.getfixturevalue(engine), serve(_ages_page()))
    age = page.locator("#ran lf-age")
    drawn = age.evaluate("age => age.shadowRoot.textContent.trim()")
    assert drawn == "3d ago", drawn
    box = age.bounding_box()
    # Its first word, the figure.
    page.mouse.dblclick(box["x"] + 6, box["y"] + box["height"] / 2)
    anchor = comment_capture.selected_passage(page)
    assert anchor and anchor["quote"] == "recent run", anchor
