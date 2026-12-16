"""Browser checks for `leaf_dev.eval_user.comment_on_passage`."""

import pytest
from render_cases_interaction import live_url
from render_harness import leaf_page

from leaf.log.event_log import read_events
from leaf_dev.browser import WINDOWS
from leaf_dev.eval_user import comment_on_passage


@pytest.mark.parametrize("window_name", ["desktop", "phone"])
@pytest.mark.parametrize(
    ("quotes", "expected_route", "expected_text"),
    [
        (("no such passage on page",), "page", "Page fallback note."),
        (("cache ttl stays at five minutes",), "selection", "Selection note."),
    ],
)
def test_comment_on_passage_unfolds_a_folded_page_with_obligations(
    serve, window_name, quotes, expected_route, expected_text
):
    """A custom-layout page (no `layout-column`) starts with the panel folded to the
    leaf, and an open obligation makes pressing the leaf open On Me as it unfolds.
    `comment_on_passage` unfolds and clears the open view so both selection comments
    and page-level fallback comments succeed on desktop and touch."""
    source = leaf_page(
        "Custom dashboard",
        """<h1 id="title">Rollout dashboard</h1>
        <p id="summary">The cache ttl stays at five minutes during canary.</p>
        <lf-group id="pick" label="Approve canary">
          <h2 id="pick-h">Approve canary</h2>
          <lf-options id="decision">
            <lf-option id="go">Proceed</lf-option>
            <lf-option id="hold">Hold</lf-option>
          </lf-options>
        </lf-group>""",
        layout=None,
    )
    url = live_url(serve(source))
    posted = comment_on_passage(
        url,
        quotes,
        "Selection note.",
        "Page fallback note.",
        window=WINDOWS[window_name],
    )
    assert posted["route"] == expected_route, posted
    matched = [
        event
        for event in read_events(serve.page_dir)
        if event.get("attempt") == posted["attempt"]
    ]
    assert len(matched) == 1, matched
    assert matched[0]["text"] == expected_text, matched[0]
